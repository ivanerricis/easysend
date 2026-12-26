import { asc, count, eq } from 'drizzle-orm';
import { Router } from 'express';
import type {
  SetupAdminRequest,
  SetupAdminVerifyRequest,
  SetupCodeRequest,
  SetupGeneralRequest,
  SmtpSettings,
  SmtpSettingsPublic,
  StorageTestRequest,
  StorageUpdateRequest,
} from '@easysend/shared';
import { auditRequest } from '../audit.js';
import { tunnelHandler } from '../cloudflare/handler.js';
import { generateTotpEnrollment, verifyTotp } from '../auth/totp.js';
import { nowSeconds } from '../clock.js';
import type { AppContext } from '../context.js';
import { encryptSecret } from '../crypto/aead.js';
import { users } from '../db/schema/index.js';
import { endpointGuards } from '../http/endpoint-guards.js';
import { AppError } from '../http/errors.js';
import { assertNotLimited, limitedError } from '../http/rate-limit.js';
import { sendJson, validBody } from '../http/validate.js';
import { saveVerifiedSmtpSettings, testSmtpSettings, toSmtpPublic } from '../settings/smtp.js';
import {
  saveStorageSettings,
  storageSettingsView,
  testStorageConfig,
} from '../storage/settings.js';
import { clearSetupCookie, hasValidSetupCookie, setSetupCookie } from '../setup/cookie.js';
import { setupEndpointGuards } from '../setup/guard.js';
import { normalizeEmail, replaceRecoveryCodes, toUser } from '../users/service.js';

/** First-run wizard endpoints (`setup.*`); the Cloudflare step shares its handler with `admin.tunnelSet`. */
export function setupRouter(ctx: AppContext): Router {
  const router = Router();
  const { db, clock, settings } = ctx;
  const guards = (id: string) => setupEndpointGuards(ctx, id);
  const isLocal = ctx.config.mode === 'local';

  const adminExists = (): boolean =>
    (db.select({ n: count() }).from(users).where(eq(users.role, 'admin')).get()?.n ?? 0) > 0;

  const storageStepDone = (): boolean => {
    const stored = settings.get('storage');
    return !stored || stored.driver === 'local' || stored.s3 !== undefined;
  };

  const steps = () => ({
    admin: adminExists(),
    smtp: settings.has('smtp'),
    // `configuredAt` 0 marks a tunnel created by an attempt that did not finish.
    cloudflare: isLocal || (settings.get('tunnel')?.configuredAt ?? 0) > 0,
    general: settings.get('general') !== undefined,
    // Optional step: done with the local disk (default) or a saved S3 configuration.
    storage: storageStepDone(),
  });

  router.get('/setup/status', (req, res) => {
    sendJson(res, 'setup.status', 200, {
      setupCompleted: settings.isSetupCompleted(),
      appMode: ctx.config.mode,
      codeVerified: hasValidSetupCookie(ctx, req),
      steps: steps(),
    });
  });

  router.post('/setup/code', ...endpointGuards(ctx.csrf, 'setup.code'), async (req, res) => {
    if (settings.isSetupCompleted()) {
      throw new AppError('SETUP_ALREADY_COMPLETED', 'The setup is already completed');
    }
    const ipKey = ctx.limitKeyOf(req);
    const { setupCodeIp, setupCodeGlobal } = ctx.setupLimiters;
    assertNotLimited(res, await setupCodeIp.attempt(ipKey));
    const global = await setupCodeGlobal.attempt('global');
    if (global.limited) {
      await setupCodeIp.reward(ipKey); // nothing was guessed
      throw limitedError(res, global.retryAfterSeconds);
    }

    const result = ctx.setupCode.verify(validBody<SetupCodeRequest>(req).code);
    const refund = async () => {
      await setupCodeIp.reward(ipKey);
      await setupCodeGlobal.reward('global');
    };
    if (result === 'expired') {
      await refund();
      throw new AppError('SETUP_CODE_EXPIRED', 'The setup code expired: a new one is in the logs');
    }
    if (result === 'invalid') {
      const ip = await setupCodeIp.failed(ipKey);
      const all = await setupCodeGlobal.failed('global');
      assertNotLimited(res, ip);
      assertNotLimited(res, all);
      throw new AppError('SETUP_CODE_INVALID', 'Wrong setup code');
    }
    await refund();
    setSetupCookie(ctx, res);
    sendJson(res, 'setup.code', 200, { ok: true });
  });

  router.post('/setup/admin', ...guards('setup.admin'), async (req, res) => {
    const body = validBody<SetupAdminRequest>(req);
    if (adminExists()) throw new AppError('CONFLICT', 'An admin already exists');
    const email = normalizeEmail(body.email);
    const enrollment = generateTotpEnrollment({ email, issuer: settings.getInstanceName() });
    const displayName = body.displayName?.trim();
    settings.set('setup_admin_pending', {
      email,
      displayName: displayName ? displayName : null,
      passwordHash: await ctx.passwordHasher.hash(body.password),
      totpSecret: enrollment.secret,
      createdAt: nowSeconds(clock),
    });
    sendJson(res, 'setup.admin', 200, enrollment);
  });

  router.post('/setup/admin/verify', ...guards('setup.adminVerify'), async (req, res) => {
    const { code } = validBody<SetupAdminVerifyRequest>(req);
    const pending = settings.get('setup_admin_pending');
    if (!pending) throw new AppError('CONFLICT', 'Start the admin creation first');
    if (adminExists()) throw new AppError('CONFLICT', 'An admin already exists');
    if (db.select({ id: users.id }).from(users).where(eq(users.email, pending.email)).get()) {
      throw new AppError('CONFLICT', 'The email is already in use');
    }

    const ipKey = ctx.limitKeyOf(req);
    assertNotLimited(res, await ctx.setupLimiters.setupCodeIp.attempt(ipKey));
    const match = verifyTotp({
      secret: pending.totpSecret,
      code,
      nowMs: clock(),
      lastCounter: null,
    });
    if (!match) {
      assertNotLimited(res, await ctx.setupLimiters.setupCodeIp.failed(ipKey));
      throw new AppError('INVALID_TOTP_CODE', 'Wrong or expired code');
    }
    await ctx.setupLimiters.setupCodeIp.reward(ipKey);

    const { row, recoveryCodes } = db.transaction((tx) => {
      const created = tx
        .insert(users)
        .values({
          email: pending.email,
          displayName: pending.displayName,
          passwordHash: pending.passwordHash,
          role: 'admin',
          totpSecretEnc: encryptSecret(ctx.keys.totp, 'totp', pending.totpSecret),
          totpEnabled: true,
          totpLastCounter: match.counter,
          locale: null,
          createdAt: nowSeconds(clock),
        })
        .returning()
        .get();
      const codes = replaceRecoveryCodes(ctx, tx, created.id);
      settings.delete('setup_admin_pending');
      auditRequest(
        ctx,
        req,
        'setup.admin_created',
        { actorId: created.id, targetType: 'user', targetId: created.id },
        tx,
      );
      return { row: created, recoveryCodes: codes };
    });

    const { session } = ctx.sessions.start(req, res, { userId: row.id, mfaVerified: true });
    sendJson(res, 'setup.adminVerify', 201, {
      user: toUser(ctx, row),
      csrfToken: ctx.csrf.sessionToken(session.id),
      recoveryCodes,
    });
  });

  router.get('/setup/smtp', ...guards('setup.smtpGet'), (_req, res) => {
    const stored = settings.get('smtp');
    if (stored) {
      sendJson(res, 'setup.smtpGet', 200, { smtp: toSmtpPublic(stored), verified: true });
      return;
    }
    const suggestion: SmtpSettingsPublic = isLocal
      ? {
          host: ctx.config.smtpDevHost ?? 'mailpit',
          port: ctx.config.smtpDevPort ?? 1025,
          security: 'none',
          fromEmail: 'no-reply@localhost.localdomain',
          fromName: settings.getInstanceName(),
          hasPassword: false,
        }
      : {
          host: 'smtp.example.com',
          port: 587,
          security: 'starttls',
          fromEmail: 'no-reply@example.com',
          fromName: settings.getInstanceName(),
          hasPassword: false,
        };
    sendJson(res, 'setup.smtpGet', 200, { smtp: suggestion, verified: false });
  });

  router.post('/setup/smtp/test', ...guards('setup.smtpTest'), async (req, res) => {
    const admin = db
      .select()
      .from(users)
      .where(eq(users.role, 'admin'))
      .orderBy(asc(users.createdAt))
      .get();
    if (!admin) throw new AppError('CONFLICT', 'Create the admin first');
    assertNotLimited(res, await ctx.setupLimiters.smtpTest.consume('setup'));
    await testSmtpSettings(ctx, validBody<SmtpSettings>(req), admin.email, admin.locale);
    sendJson(res, 'setup.smtpTest', 200, { ok: true, sentTo: admin.email });
  });

  router.put('/setup/smtp', ...guards('setup.smtpSave'), (req, res) => {
    const saved = saveVerifiedSmtpSettings(ctx, validBody<SmtpSettings>(req));
    auditRequest(ctx, req, 'setup.smtp_saved', { targetType: 'settings' });
    sendJson(res, 'setup.smtpSave', 200, saved);
  });

  router.get('/setup/storage', ...guards('setup.storage'), (_req, res) => {
    sendJson(res, 'setup.storage', 200, storageSettingsView(ctx));
  });

  router.post('/setup/storage/test', ...guards('setup.storageTest'), async (req, res) => {
    assertNotLimited(res, await ctx.setupLimiters.storageTest.consume('setup'));
    await testStorageConfig(ctx, validBody<StorageTestRequest>(req).s3);
    sendJson(res, 'setup.storageTest', 200, { ok: true });
  });

  router.put('/setup/storage', ...guards('setup.storageSave'), (req, res) => {
    const view = saveStorageSettings(ctx, validBody<StorageUpdateRequest>(req));
    auditRequest(ctx, req, 'setup.storage_saved', {
      targetType: 'settings',
      metadata: { driver: view.driver },
    });
    sendJson(res, 'setup.storageSave', 200, view);
  });

  router.put('/setup/general', ...guards('setup.general'), (req, res) => {
    const { instanceName, defaultTheme, ...general } = validBody<SetupGeneralRequest>(req);
    settings.set('general', general);
    settings.set('appearance', { ...settings.getAppearance(), instanceName, defaultTheme });
    auditRequest(ctx, req, 'setup.general_saved', { targetType: 'settings' });
    sendJson(res, 'setup.general', 200, { ok: true });
  });

  router.post(
    '/setup/cloudflare',
    ...guards('setup.cloudflare'),
    tunnelHandler(ctx, 'setup.cloudflare'),
  );

  router.post('/setup/complete', ...guards('setup.complete'), (req, res) => {
    const done = steps();
    const missing = (['admin', 'smtp', 'cloudflare', 'general'] as const).filter((s) => !done[s]);
    if (missing.length > 0) {
      throw new AppError('CONFLICT', 'Some setup steps are not done', { missing });
    }
    settings.set('setup_completed', true);
    settings.delete('setup_admin_pending');
    clearSetupCookie(res);
    auditRequest(ctx, req, 'setup.completed', { targetType: 'settings' });
    sendJson(res, 'setup.complete', 200, { ok: true });
  });

  return router;
}
