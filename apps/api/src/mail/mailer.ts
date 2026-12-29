import nodemailer from 'nodemailer';
import type { Locale, SmtpSettings } from '@easysend/shared';
import { AUTH_POLICY } from '../auth/policy.js';
import type { AppConfig } from '../config.js';
import type { Logger } from '../logger.js';
import type { SettingsRepo } from '../settings/repo.js';
import { opaqueEmailLogo } from '../branding/images.js';
import { readEmailLogo } from '../branding/store.js';
import { LOGO_CID } from './components.js';
import {
  expiringEmail,
  firstDownloadEmail,
  lowSpaceEmail,
  submissionReceivedEmail,
  passwordResetEmail,
  smtpTestEmail,
  transferLinkEmail,
  welcomeEmail,
} from './content.js';
import { DEFAULT_EMAIL_LOGO } from './default-logo.js';

export interface MailAttachment {
  filename: string;
  content: Buffer;
  contentType: string;
  /** Content-ID for inline images referenced as `cid:` in the HTML. */
  cid?: string;
}

export interface MailMessage {
  from: string;
  to: string;
  subject: string;
  text: string;
  html?: string;
  attachments?: MailAttachment[];
}

/** Minimal transport contract: nodemailer's transporter fits, tests inject a recorder. */
export interface MailTransport {
  sendMail(message: MailMessage): Promise<unknown>;
  close?(): void;
}

export interface OutgoingMail {
  to: string;
  subject: string;
  text: string;
  html?: string;
  attachments?: MailAttachment[];
}

/** Result of a test email: a safe error code (never a message) when it fails. */
export type MailTestResult = { ok: true } | { ok: false; code: string };

/** What the notification email to a recipient says about a transfer. */
export interface TransferNotice {
  /** The download token: the link is `PUBLIC_URL/d/<token>`. */
  token: string;
  title: string | null;
  message: string | null;
  /** Display name of the sender, null to use the instance name. */
  senderName: string | null;
  /** Unix seconds; `null` when the link never expires. */
  expiresAt: number | null;
  fileCount: number;
  totalBytes: number;
}

export interface Mailer {
  /** Sends an email. Resolves true when sent, false otherwise; never throws. */
  send(mail: OutgoingMail): Promise<boolean>;
  /** Link `PUBLIC_URL/reset-password?token=...`. `locale` null falls back to the instance default. */
  sendPasswordReset(input: { to: string; locale: Locale | null; token: string }): Promise<boolean>;
  /** Link `PUBLIC_URL/welcome?token=...`, valid `AUTH_POLICY.welcomeTokenSeconds`. */
  sendWelcome(input: { to: string; locale: Locale | null; token: string }): Promise<boolean>;
  /** Link `PUBLIC_URL/d/<token>` to a recipient, in the instance default language. */
  sendTransferLink(input: { to: string; transfer: TransferNotice }): Promise<boolean>;
  /** Tells the owner (in their language, null = instance default) that the transfer was downloaded. */
  sendFirstDownload(input: {
    to: string;
    locale: Locale | null;
    transferId: string;
    title: string | null;
    /** Unix seconds. */
    downloadedAt: number;
  }): Promise<boolean>;
  /** Tells the owner (in their language) that the transfer expires soon and nobody downloaded it. */
  sendExpiring(input: {
    to: string;
    locale: Locale | null;
    transferId: string;
    title: string | null;
    /** Unix seconds. */
    expiresAt: number;
  }): Promise<boolean>;
  /** Tells an admin (in their language) that the disk is almost full. */
  sendLowSpace(input: {
    to: string;
    locale: Locale | null;
    availableBytes: number;
    totalBytes: number;
  }): Promise<boolean>;
  /** Tells the owner (in their language, null = instance default) that an upload request received files. */
  sendSubmissionReceived(input: {
    to: string;
    locale: Locale | null;
    transferId: string;
    requestTitle: string;
    submitterName: string | null;
    submitterEmail: string | null;
    fileCount: number;
    totalBytes: number;
  }): Promise<boolean>;
  /**
   * Sends a test message through the GIVEN settings (never the stored ones) and reports the outcome.
   * `code` is a nodemailer error code from a fixed allowlist, else `UNKNOWN`. Never throws.
   */
  sendTest(settings: SmtpSettings, to: string, locale: Locale | null): Promise<MailTestResult>;
  /**
   * Runs `task` with a mailer that shares ONE SMTP connection for all its sends (a batch of
   * emails), closed when the task ends. Sends outside a batch each open their own.
   */
  batch<T>(task: (mailer: Mailer) => Promise<T>): Promise<T>;
}

const LOCAL_FROM = 'EasySend <no-reply@localhost>';
const TIMEOUT_MS = 15_000;
const TEST_TIMEOUT_MS = 10_000;

/** Error codes of a failed test send that are safe to show to the admin. */
const SAFE_TEST_ERROR_CODES = new Set([
  'EAUTH',
  'ECONNECTION',
  'ECONNREFUSED',
  'ETIMEDOUT',
  'ESOCKET',
  'EDNS',
  'ETLS',
  'EENVELOPE',
  'EMESSAGE',
  'EPROTOCOL',
]);

interface ResolvedSmtp {
  transport: MailTransport;
  from: string;
  /** True when this module created the transport and must close it after use. */
  owned: boolean;
}

function formatFrom(smtp: SmtpSettings): string {
  return smtp.fromName
    ? `"${smtp.fromName.replace(/["\\\r\n]/g, '')}" <${smtp.fromEmail}>`
    : smtp.fromEmail;
}

function createSmtpTransport(
  smtp: SmtpSettings,
  password: string | undefined,
  options: { timeoutMs?: number; pool?: boolean } = {},
): MailTransport {
  const { timeoutMs = TIMEOUT_MS, pool = false } = options;
  const transporter = nodemailer.createTransport({
    // Pooled: one connection, reused by every message until `close()`.
    ...(pool ? { pool: true as const, maxConnections: 1 } : {}),
    host: smtp.host,
    port: smtp.port,
    secure: smtp.security === 'tls',
    requireTLS: smtp.security === 'starttls',
    ignoreTLS: smtp.security === 'none',
    ...(smtp.username ? { auth: { user: smtp.username, pass: password ?? '' } } : {}),
    connectionTimeout: timeoutMs,
    greetingTimeout: timeoutMs,
    socketTimeout: timeoutMs,
  });
  return {
    sendMail: (message) => transporter.sendMail(message),
    close: () => transporter.close(),
  };
}

/** Error summary that is safe to log: never the message (it may echo server replies or credentials). */
function safeError(error: unknown): Record<string, unknown> {
  if (typeof error !== 'object' || error === null) return { name: 'UnknownError' };
  const { name, code, responseCode, command } = error as Record<string, unknown>;
  return { name, code, responseCode, command };
}

/**
 * Builds the mailer. SMTP comes from the `smtp` setting (password encrypted at rest). In local
 * mode without it, `SMTP_DEV_HOST`/`SMTP_DEV_PORT` (Mailpit) are used. A `transport` override
 * wins over both (tests). Without any SMTP the send fails: logged, never thrown.
 */
export function createMailer(deps: {
  config: Pick<
    AppConfig,
    | 'mode'
    | 'publicUrl'
    | 'smtpDevHost'
    | 'smtpDevPort'
    | 'passwordResetTtlMinutes'
    | 'timezone'
    | 'brandingDir'
  >;
  /** Current public URL (env, setting or local default). Default: `config.publicUrl`. */
  publicUrl?: () => string | undefined;
  settingsRepo: Pick<SettingsRepo, 'get' | 'getDefaultLocale' | 'getAppearance'>;
  logger: Logger;
  transport?: MailTransport;
}): Mailer {
  const { config, settingsRepo, logger } = deps;
  const publicUrl = deps.publicUrl ?? (() => config.publicUrl);

  function resolve(options: { pool?: boolean } = {}): ResolvedSmtp | undefined {
    const smtp = settingsRepo.get('smtp');
    const from = smtp ? formatFrom(smtp) : LOCAL_FROM;
    if (deps.transport) return { transport: deps.transport, from, owned: false };
    if (smtp) {
      return { transport: createSmtpTransport(smtp, smtp.password, options), from, owned: true };
    }
    if (config.mode === 'local' && config.smtpDevHost && config.smtpDevPort) {
      const dev: SmtpSettings = {
        host: config.smtpDevHost,
        port: config.smtpDevPort,
        security: 'none',
        fromEmail: 'no-reply@localhost',
      };
      return {
        transport: createSmtpTransport(dev, undefined, options),
        from: LOCAL_FROM,
        owned: true,
      };
    }
    return undefined;
  }

  /** Logo buffer by content hash, so the file is read once per upload (not once per email). */
  let logoCache: { key: string; content: Buffer } | undefined;

  /** The uploaded logo, ready to embed; null when there is none or it cannot be read. */
  async function customLogoContent(): Promise<Buffer | null> {
    const entry = settingsRepo.get('branding_assets')?.emailLogo;
    if (!entry) return null;
    const key = `${entry.etag}:${entry.fileName}`;
    if (logoCache?.key === key) return logoCache.content;
    const custom = await readEmailLogo({ settings: settingsRepo, config });
    if (!custom) return null; // unreadable: not cached, retried next time
    logoCache = { key, content: await opaqueEmailLogo(custom.content) };
    return logoCache.content;
  }

  /** The look of an email; the logo markup must match the attached image. */
  const brandInput = async (locale: Locale) => ({
    locale,
    appearance: settingsRepo.getAppearance(),
    customLogo: (await customLogoContent()) !== null,
  });

  const localeOf = (locale: Locale | null): Locale => locale ?? settingsRepo.getDefaultLocale();

  function buildLink(pathname: string, token: string): string | undefined {
    const base = publicUrl();
    if (!base) {
      logger.error('email not sent: PUBLIC_URL is not set, cannot build the link');
      return undefined;
    }
    const url = new URL(pathname, base);
    url.searchParams.set('token', token);
    return url.toString();
  }

  function buildUrl(pathname: string): string | undefined {
    const base = publicUrl();
    if (!base) {
      logger.error('email not sent: PUBLIC_URL is not set, cannot build the link');
      return undefined;
    }
    return new URL(pathname, base).toString();
  }

  /** The logo of every email: the uploaded PNG, else the built-in one. Inline (`cid:logo`). */
  async function logoAttachment(): Promise<MailAttachment> {
    return {
      filename: 'logo.png',
      content: (await customLogoContent()) ?? DEFAULT_EMAIL_LOGO.content,
      contentType: 'image/png',
      cid: LOGO_CID,
    };
  }

  /** The mailer API over a source of SMTP transports (one per send, or one shared by a batch). */
  function mailerOver(source: () => ResolvedSmtp | undefined): Mailer {
    async function send(mail: OutgoingMail): Promise<boolean> {
      let resolved: ResolvedSmtp | undefined;
      try {
        resolved = source();
        if (!resolved) {
          logger.error('email not sent: SMTP is not configured');
          return false;
        }
        await resolved.transport.sendMail({ from: resolved.from, ...mail });
        return true;
      } catch (error) {
        logger.error({ err: safeError(error) }, 'email not sent');
        return false;
      } finally {
        if (resolved?.owned) resolved.transport.close?.();
      }
    }

    /** Sends a built email with its HTML part and the inline logo. */
    async function sendContent(
      to: string,
      content: { subject: string; text: string; html: string },
    ): Promise<boolean> {
      const { subject, text, html } = content;
      return send({ to, subject, text, html, attachments: [await logoAttachment()] });
    }

    return {
      send,

      async sendPasswordReset({ to, locale, token }) {
        const link = buildLink('/reset-password', token);
        if (!link) return false;
        return sendContent(
          to,
          passwordResetEmail({
            ...(await brandInput(localeOf(locale))),
            link,
            ttlMinutes: config.passwordResetTtlMinutes,
          }),
        );
      },

      async sendWelcome({ to, locale, token }) {
        const link = buildLink('/welcome', token);
        if (!link) return false;
        return sendContent(
          to,
          welcomeEmail({
            ...(await brandInput(localeOf(locale))),
            link,
            ttlHours: Math.round(AUTH_POLICY.welcomeTokenSeconds / 3600),
          }),
        );
      },

      async sendTransferLink({ to, transfer }) {
        const link = buildUrl(`/d/${transfer.token}`);
        if (!link) return false;
        return sendContent(
          to,
          transferLinkEmail({
            ...(await brandInput(settingsRepo.getDefaultLocale())),
            link,
            senderName: transfer.senderName,
            title: transfer.title,
            message: transfer.message,
            expiresAt: transfer.expiresAt,
            fileCount: transfer.fileCount,
            totalBytes: transfer.totalBytes,
            timezone: config.timezone,
          }),
        );
      },

      async sendFirstDownload({ to, locale, transferId, title, downloadedAt }) {
        const link = buildUrl(`/transfers/${transferId}`);
        if (!link) return false;
        return sendContent(
          to,
          firstDownloadEmail({
            ...(await brandInput(localeOf(locale))),
            title,
            link,
            downloadedAt,
            timezone: config.timezone,
          }),
        );
      },

      async sendExpiring({ to, locale, transferId, title, expiresAt }) {
        const link = buildUrl(`/transfers/${transferId}`);
        if (!link) return false;
        return sendContent(
          to,
          expiringEmail({
            ...(await brandInput(localeOf(locale))),
            title,
            link,
            expiresAt,
            timezone: config.timezone,
          }),
        );
      },

      async sendLowSpace({ to, locale, availableBytes, totalBytes }) {
        const link = buildUrl('/admin/storage');
        if (!link) return false;
        return sendContent(
          to,
          lowSpaceEmail({
            ...(await brandInput(localeOf(locale))),
            link,
            availableBytes,
            totalBytes,
          }),
        );
      },

      async sendSubmissionReceived({ to, locale, transferId, ...rest }) {
        const link = buildUrl(`/transfers/${transferId}`);
        if (!link) return false;
        return sendContent(
          to,
          submissionReceivedEmail({
            ...(await brandInput(localeOf(locale))),
            link,
            ...rest,
          }),
        );
      },

      async sendTest(smtp, to, locale) {
        const transport =
          deps.transport ??
          createSmtpTransport(smtp, smtp.password, { timeoutMs: TEST_TIMEOUT_MS });
        try {
          const { subject, text, html } = smtpTestEmail({
            ...(await brandInput(localeOf(locale))),
          });
          await transport.sendMail({
            from: formatFrom(smtp),
            to,
            subject,
            text,
            html,
            attachments: [await logoAttachment()],
          });
          return { ok: true };
        } catch (error) {
          // Never the message: it may echo server replies or credentials.
          const code = (error as { code?: unknown } | null)?.code;
          logger.warn({ err: safeError(error) }, 'test email not sent');
          return {
            ok: false,
            code: typeof code === 'string' && SAFE_TEST_ERROR_CODES.has(code) ? code : 'UNKNOWN',
          };
        } finally {
          if (!deps.transport) transport.close?.();
        }
      },

      async batch(task) {
        // Already inside a batch (or no transport to share): reuse this mailer.
        return task(this);
      },
    };
  }

  const root = mailerOver(() => resolve());
  return {
    ...root,
    async batch(task) {
      const resolved = resolve({ pool: true });
      try {
        const shared = mailerOver(() => (resolved ? { ...resolved, owned: false } : undefined));
        return await task(shared);
      } finally {
        if (resolved?.owned) resolved.transport.close?.();
      }
    },
  };
}
