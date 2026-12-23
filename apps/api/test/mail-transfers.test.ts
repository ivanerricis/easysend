import { createServer, type AddressInfo, type Socket } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_APPEARANCE } from '@easysend/shared';
import { firstDownloadEmail, transferLinkEmail } from '../src/mail/content.js';
import { createMailer } from '../src/mail/mailer.js';
import { createTestApp, silentLogger } from './helpers.js';

const EXPIRES_AT = Date.UTC(2030, 0, 15, 22, 30) / 1000; // 23:30 in Europe/Rome

const notice = {
  token: 'tok_ABCdef-123',
  title: 'Holiday\r\nBcc: evil@example.com',
  message: 'See you soon!',
  senderName: 'Anna Rossi',
  expiresAt: EXPIRES_AT,
  fileCount: 3,
  totalBytes: 5 * 1024 * 1024 + 300_000,
};

describe('transfer emails', () => {
  it('sends the link to a recipient in Italian (the instance default)', async () => {
    const app = await createTestApp();
    expect(await app.ctx.mailer.sendTransferLink({ to: 'r@example.com', transfer: notice })).toBe(
      true,
    );

    const mail = app.mailbox.last('r@example.com')!;
    expect(mail.subject).toBe('Anna Rossi ti ha inviato dei file: Holiday Bcc: evil@example.com');
    expect(mail.subject).not.toMatch(/[\r\n]/);
    expect(mail.text).toContain('http://localhost:8080/d/tok_ABCdef-123');
    expect(mail.text).toContain('3 file');
    expect(mail.text).toContain('5,3 MiB');
    expect(mail.text).toContain('See you soon!');
    expect(mail.text).toContain('15 gennaio 2030');
    expect(mail.text).toContain('23:30');
    expect(mail.text).toContain('password');
  });

  it('follows the instance language and falls back to the instance name', async () => {
    const app = await createTestApp();
    app.ctx.settings.set('general', { defaultLocale: 'en', diskReserveMb: 1, chunkSizeMb: 25 });
    app.ctx.settings.set('appearance', {
      instanceName: 'Acme Drop',
      footer: '',
      primaryColor: '#047857',
      accentColor: '#047857',
      radius: 0,
      font: 'system',
      defaultTheme: 'system',
    });
    await app.ctx.mailer.sendTransferLink({
      to: 'r@example.com',
      transfer: { ...notice, title: null, message: null, senderName: null, fileCount: 1 },
    });

    const mail = app.mailbox.last('r@example.com')!;
    expect(mail.subject).toBe('Acme Drop sent you files via Acme Drop');
    expect(mail.text).toContain('sent you 1 file (5.3 MiB)');
    expect(mail.text).toContain('January 15, 2030');
    expect(mail.text).not.toContain('Message:');
    expect(mail.text).not.toContain('Title:');
  });

  it('never contains the sender email or a password', () => {
    const { text, subject, html } = transferLinkEmail({
      locale: 'en',
      link: 'https://x.test/d/abc',
      appearance: DEFAULT_APPEARANCE,
      senderName: null,
      title: null,
      message: null,
      expiresAt: EXPIRES_AT,
      fileCount: 2,
      totalBytes: 10,
      timezone: 'Europe/Rome',
    });
    expect([subject, text, html].join('|')).not.toMatch(/@/);
  });

  it('is not sent when PUBLIC_URL is missing', async () => {
    const app = await createTestApp({ env: { APP_MODE: 'production' } });
    expect(await app.ctx.mailer.sendTransferLink({ to: 'r@example.com', transfer: notice })).toBe(
      false,
    );
    expect(app.mailbox.sent).toHaveLength(0);
  });

  it('notifies the owner in their language with a link to the transfer page', async () => {
    const app = await createTestApp();
    const base = {
      to: 'o@example.com',
      transferId: 'tr-1',
      title: 'Rep\r\nort',
      downloadedAt: EXPIRES_AT,
    };

    await app.ctx.mailer.sendFirstDownload({ ...base, locale: 'en' });
    const en = app.mailbox.last('o@example.com')!;
    expect(en.subject).toBe('EasySend: "Rep ort" was downloaded');
    expect(en.text).toContain('http://localhost:8080/transfers/tr-1');
    expect(en.text).toContain('first time on January 15, 2030');

    await app.ctx.mailer.sendFirstDownload({ ...base, locale: null, title: null });
    const it = app.mailbox.last('o@example.com')!;
    expect(it.subject).toBe('EasySend: il tuo trasferimento è stato scaricato');
    expect(it.text).toContain('prima volta il 15 gennaio 2030');
  });

  it('firstDownloadEmail strips line breaks from the title in both languages', () => {
    for (const locale of ['it', 'en'] as const) {
      const { subject } = firstDownloadEmail({
        locale,
        appearance: DEFAULT_APPEARANCE,
        title: 'a\nb\r\nc',
        link: 'https://x.test/transfers/1',
        downloadedAt: EXPIRES_AT,
        timezone: 'Europe/Rome',
      });
      expect(subject).not.toMatch(/[\r\n]/);
      expect(subject).toContain('a b c');
    }
  });
});

describe('batch of emails over SMTP', () => {
  const sockets = new Set<Socket>();
  const servers: ReturnType<typeof createServer>[] = [];
  afterEach(() => {
    for (const socket of sockets) socket.destroy();
    for (const server of servers.splice(0)) server.close();
  });

  /** Minimal SMTP server: counts connections and accepted messages. */
  async function smtpServer() {
    const stats = { connections: 0, messages: 0 };
    const server = createServer((socket) => {
      stats.connections += 1;
      sockets.add(socket);
      let inData = false;
      let buffer = '';
      socket.write('220 test\r\n');
      socket.on('error', () => undefined);
      socket.on('data', (chunk) => {
        buffer += chunk.toString('latin1');
        for (let end = buffer.indexOf('\r\n'); end >= 0; end = buffer.indexOf('\r\n')) {
          const line = buffer.slice(0, end);
          buffer = buffer.slice(end + 2);
          if (inData) {
            if (line !== '.') continue;
            inData = false;
            stats.messages += 1;
            socket.write('250 ok\r\n');
          } else if (line === 'DATA') {
            inData = true;
            socket.write('354 go\r\n');
          } else {
            socket.write(line === 'QUIT' ? '221 bye\r\n' : '250 ok\r\n');
          }
        }
      });
    });
    servers.push(server);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    return { stats, port: (server.address() as AddressInfo).port };
  }

  it('sends every message of a batch over one connection, and closes it', async () => {
    const app = await createTestApp();
    const { stats, port } = await smtpServer();
    app.ctx.settings.set('smtp', {
      host: '127.0.0.1',
      port,
      security: 'none',
      fromEmail: 'from@example.com',
    });
    const mailer = createMailer({
      config: app.config,
      settingsRepo: app.ctx.settings,
      logger: silentLogger,
    });
    const send = (m: typeof mailer) => m.send({ to: 'r@example.com', subject: 's', text: 't' });
    const results = await mailer.batch(async (shared) => [
      await send(shared),
      await send(shared),
      await send(shared),
    ]);
    expect(results).toEqual([true, true, true]);
    expect(stats).toEqual({ connections: 1, messages: 3 });
    const [socket] = sockets;
    await expect.poll(() => socket!.destroyed).toBe(true);
  });

  it('reports a failure when the server refuses the connection', async () => {
    const app = await createTestApp();
    const { port } = await smtpServer();
    await new Promise((resolve) => servers.pop()!.close(resolve));
    app.ctx.settings.set('smtp', {
      host: '127.0.0.1',
      port,
      security: 'none',
      fromEmail: 'from@example.com',
    });
    const mailer = createMailer({
      config: app.config,
      settingsRepo: app.ctx.settings,
      logger: silentLogger,
    });
    const send = () =>
      mailer.batch((shared) => shared.send({ to: 'r@example.com', subject: 's', text: 't' }));
    expect(await send()).toBe(false);
  });
});
