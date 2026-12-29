import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import {
  MAX_PASSKEYS_PER_USER,
  type ListPasskeysResponse,
  type Passkey,
  type PasskeyCreateOptionsResponse,
  type PasskeyLoginOptionsResponse,
} from '@easysend/shared';
import { PASSKEY_COOKIE } from '../src/auth/passkeys.js';
import { AUTH_POLICY } from '../src/auth/policy.js';
import { generateTotpCode } from '../src/auth/totp.js';
import { auditLog, passkeys, users } from '../src/db/schema/index.js';
import { csrfClient } from './auth-flow.js';
import {
  bodyAs,
  createTestApp,
  errorCode,
  type TestApp,
  type TestClient,
  type TestUser,
} from './helpers.js';
import { loginAs } from './session-helpers.js';
import { SoftwarePasskey, type PasskeyTampering } from './software-passkey.js';

const reauth = (t: TestApp, user: TestUser) => ({
  password: user.password,
  ...(user.totpSecret ? { code: generateTotpCode(user.totpSecret, t.clock()) } : {}),
});

async function creationOptions(t: TestApp, client: TestClient, user: TestUser) {
  const res = await client.post('/api/me/passkeys/options', { body: reauth(t, user) });
  expect(res.status).toBe(200);
  return bodyAs<PasskeyCreateOptionsResponse>(res);
}

/** A user with a passkey, added from the profile. */
async function withPasskey(t: TestApp, input: Parameters<TestApp['createUser']>[0] = {}) {
  const user = await t.createUser(input);
  const client = loginAs(t, user);
  const key = new SoftwarePasskey();
  const options = await creationOptions(t, client, user);
  const res = await client.post('/api/me/passkeys', {
    body: { name: 'Phone', credential: key.create(options) },
  });
  expect(res.status).toBe(201);
  return { user, client, key, passkey: bodyAs<Passkey>(res) };
}

async function loginOptions(client: TestClient): Promise<PasskeyLoginOptionsResponse> {
  const res = await client.post('/api/auth/passkey/options');
  expect(res.status).toBe(200);
  return bodyAs(res);
}

async function passkeyLogin(
  client: TestClient,
  key: SoftwarePasskey,
  tampering?: PasskeyTampering,
) {
  const options = await loginOptions(client);
  return client.post('/api/auth/passkey/login', { body: key.get(options, tampering) });
}

describe('login with a passkey', () => {
  it('replaces password and code, admins included', async () => {
    const t = await createTestApp();
    const { user, key } = await withPasskey(t, { role: 'admin', totp: true });
    const client = await csrfClient(t);
    const options = await loginOptions(client);
    expect(options).toEqual({
      challenge: expect.any(String) as string,
      rpId: 'localhost',
      timeout: 300_000,
      userVerification: 'required',
    });

    const res = await client.post('/api/auth/passkey/login', { body: key.get(options) });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ user: { id: user.id, email: user.email } });
    client.csrfToken = bodyAs<{ csrfToken: string }>(res).csrfToken;
    expect((await client.get('/api/admin/users')).status).toBe(200);
    expect(client.cookie(PASSKEY_COOKIE)).toBeUndefined();

    const list = bodyAs<ListPasskeysResponse>(await client.get('/api/me/passkeys'));
    expect(list).toMatchObject({ available: true, items: [{ name: 'Phone', usable: true }] });
    expect(list.items[0]!.lastUsedAt).not.toBeNull();
    const logins = t.db.db.select().from(auditLog).where(eq(auditLog.action, 'auth.login')).all();
    expect(logins.at(-1)).toMatchObject({ actorId: user.id });
    expect(JSON.stringify(logins.at(-1)!.metadata)).toContain('passkey');
  });

  it.each<[string, PasskeyTampering]>([
    ['another origin', { origin: 'https://evil.example' }],
    ['another domain', { rpId: 'evil.example' }],
    ['a device that did not verify the person', { userVerified: false }],
  ])('refuses %s', async (_name, tampering) => {
    const t = await createTestApp();
    const { key } = await withPasskey(t);
    const client = await csrfClient(t);
    const res = await passkeyLogin(client, key, tampering);
    expect(res.status).toBe(401);
    expect(errorCode(res)).toBe('PASSKEY_INVALID');
    expect((await client.get('/api/me')).status).toBe(401);
  });

  it('refuses a signature of another key, an unknown passkey and the handle of another user', async () => {
    const t = await createTestApp();
    const { key } = await withPasskey(t);
    const other = await withPasskey(t);
    const client = await csrfClient(t);
    const send = async (change: (body: ReturnType<SoftwarePasskey['get']>) => void) => {
      const body = key.get(await loginOptions(client));
      change(body);
      return errorCode(await client.post('/api/auth/passkey/login', { body }));
    };
    const signature = other.key.get(await loginOptions(client)).response.signature;
    expect(await send((b) => (b.response.signature = signature))).toBe('PASSKEY_INVALID');
    expect(await send((b) => (b.id = b.rawId = 'AAAA'))).toBe('PASSKEY_INVALID');
    expect(await send((b) => (b.response.userHandle = other.key.userHandle))).toBe(
      'PASSKEY_INVALID',
    );
  });

  it('accepts an answer once, in the browser that asked and within five minutes', async () => {
    const t = await createTestApp();
    const { key } = await withPasskey(t);
    const client = await csrfClient(t);
    const options = await loginOptions(client);
    const cookie = client.cookie(PASSKEY_COOKIE)!;
    const body = key.get(options);

    const thief = await csrfClient(t);
    expect(errorCode(await thief.post('/api/auth/passkey/login', { body }))).toBe(
      'PASSKEY_INVALID',
    );
    expect((await client.post('/api/auth/passkey/login', { body })).status).toBe(200);
    thief.setCookie(PASSKEY_COOKIE, cookie);
    expect(errorCode(await thief.post('/api/auth/passkey/login', { body }))).toBe(
      'PASSKEY_INVALID',
    );

    const late = await csrfClient(t);
    const lateBody = key.get(await loginOptions(late));
    const lateCookie = late.cookie(PASSKEY_COOKIE)!;
    t.clock.advance(AUTH_POLICY.passkeyChallengeSeconds + 1);
    late.setCookie(PASSKEY_COOKIE, lateCookie);
    expect(errorCode(await late.post('/api/auth/passkey/login', { body: lateBody }))).toBe(
      'PASSKEY_INVALID',
    );
  });

  it('refuses a copied device whose counter goes back', async () => {
    const t = await createTestApp();
    const { key } = await withPasskey(t);
    expect((await passkeyLogin(await csrfClient(t), key, { counter: 5 })).status).toBe(200);
    expect((await passkeyLogin(await csrfClient(t), key, { counter: 5 })).status).toBe(401);
    expect((await passkeyLogin(await csrfClient(t), key, { counter: 6 })).status).toBe(200);
  });

  it('works while the password is locked, not for a disabled account', async () => {
    const t = await createTestApp();
    const { user, key } = await withPasskey(t);
    const client = await csrfClient(t);
    for (let i = 0; i < AUTH_POLICY.limits.loginAccountIp.points; i++) {
      await client.post('/api/auth/login', { body: { email: user.email, password: 'wrong' } });
    }
    const locked = await client.post('/api/auth/login', {
      body: { email: user.email, password: user.password },
    });
    expect(errorCode(locked)).toBe('ACCOUNT_LOCKED');
    expect((await passkeyLogin(client, key)).status).toBe(200);

    t.db.db.update(users).set({ disabled: true }).where(eq(users.id, user.id)).run();
    const refused = await passkeyLogin(await csrfClient(t), key);
    expect(errorCode(refused)).toBe('ACCOUNT_DISABLED');
  });

  it('does not let a new admin skip the setup of the 2FA', async () => {
    const t = await createTestApp();
    const { user, key } = await withPasskey(t);
    const promote = { role: 'admin' as const };
    t.db.db.update(users).set(promote).where(eq(users.id, user.id)).run();
    expect(errorCode(await passkeyLogin(await csrfClient(t), key))).toBe('PASSKEY_INVALID');

    const client = await csrfClient(t);
    const { email, password } = user;
    const login = await client.post('/api/auth/login', { body: { email, password } });
    expect(login.body).toMatchObject({ status: 'mfa_setup_required' });
    t.db.db.update(users).set({ totpEnabled: true }).where(eq(users.id, user.id)).run();
    expect((await passkeyLogin(await csrfClient(t), key)).status).toBe(200);
  });

  it('limits the wrong answers of an IP', async () => {
    const t = await createTestApp();
    const { key } = await withPasskey(t);
    const client = await csrfClient(t);
    let last = '';
    for (let i = 0; i <= AUTH_POLICY.limits.loginIp.points; i++) {
      last = errorCode(await passkeyLogin(client, key, { userVerified: false }));
    }
    expect(last).toBe('RATE_LIMITED');
  });

  it('is not available without a domain, and stops with the domain it was made for', async () => {
    const byIp = await createTestApp({ env: { PUBLIC_URL: 'http://192.168.1.10:8080' } });
    const res = await (await csrfClient(byIp)).post('/api/auth/passkey/options');
    expect(res.status).toBe(409);
    expect(errorCode(res)).toBe('PASSKEY_UNAVAILABLE');

    const t = await createTestApp();
    const { key, client } = await withPasskey(t);
    t.db.db.update(passkeys).set({ rpId: 'old.example' }).run();
    expect((await passkeyLogin(await csrfClient(t), key)).status).toBe(401);
    const list = bodyAs<ListPasskeysResponse>(await client.get('/api/me/passkeys'));
    expect(list.items[0]).toMatchObject({ usable: false });
  });
});

describe('passkeys of the profile', () => {
  it('asks for the password, and for the code when 2FA is on', async () => {
    const t = await createTestApp();
    const user = await t.createUser({ totp: true });
    const client = loginAs(t, user);
    const ask = async (body: object) => client.post('/api/me/passkeys/options', { body });
    expect(errorCode(await ask({ password: 'wrong' }))).toBe('PASSWORD_INCORRECT');
    expect(errorCode(await ask({ password: user.password }))).toBe('INVALID_TOTP_CODE');
    expect(errorCode(await ask({ password: user.password, code: '000000' }))).toBe(
      'INVALID_TOTP_CODE',
    );
    const options = await ask(reauth(t, user));
    expect(options.status).toBe(200);
    expect(options.body).toMatchObject({
      rp: { id: 'localhost' },
      user: { name: user.email },
      attestation: 'none',
      authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
    });
  });

  it('refuses a registration of another session, without verification or with a login challenge', async () => {
    const t = await createTestApp();
    const user = await t.createUser();
    const client = loginAs(t, user);
    const add = (c: TestClient, credential: object) =>
      c.post('/api/me/passkeys', { body: { name: 'x', credential } });

    const options = await creationOptions(t, client, user);
    const cookie = client.cookie(PASSKEY_COOKIE)!;
    const other = loginAs(t, user);
    other.setCookie(PASSKEY_COOKIE, cookie);
    const key = new SoftwarePasskey();
    expect(errorCode(await add(other, key.create(options)))).toBe('PASSKEY_INVALID');
    expect(errorCode(await add(client, key.create(options, { userVerified: false })))).toBe(
      'PASSKEY_INVALID',
    );
    // The login challenge is given to anybody: it must not skip the password.
    const { challenge } = await loginOptions(client);
    expect(errorCode(await add(client, key.create({ ...options, challenge })))).toBe(
      'PASSKEY_INVALID',
    );
    expect(t.db.db.select().from(passkeys).all()).toEqual([]);
  });

  it('does not add the same passkey twice nor more than the maximum', async () => {
    const t = await createTestApp();
    const { user, client, key } = await withPasskey(t);
    const options = await creationOptions(t, client, user);
    expect(options.excludeCredentials).toHaveLength(1);
    const again = await client.post('/api/me/passkeys', {
      body: { name: 'x', credential: key.create(options) },
    });
    expect(errorCode(again)).toBe('CONFLICT');

    const row = t.db.db.select().from(passkeys).get()!;
    for (let i = 1; i < MAX_PASSKEYS_PER_USER; i++) {
      t.db.db
        .insert(passkeys)
        .values({ ...row, id: `p${i}`, credentialId: `c${i}` })
        .run();
    }
    const full = await client.post('/api/me/passkeys/options', { body: reauth(t, user) });
    expect(errorCode(full)).toBe('CONFLICT');
  });

  it('shows and removes only the own ones', async () => {
    const t = await createTestApp();
    const mine = await withPasskey(t);
    const other = await withPasskey(t);
    expect((await other.client.delete(`/api/me/passkeys/${mine.passkey.id}`)).status).toBe(404);
    expect((await mine.client.delete(`/api/me/passkeys/${mine.passkey.id}`)).status).toBe(204);
    expect((await passkeyLogin(await csrfClient(t), mine.key)).status).toBe(401);
    const list = bodyAs<ListPasskeysResponse>(await other.client.get('/api/me/passkeys'));
    expect(list.items.map((item) => item.id)).toEqual([other.passkey.id]);
  });

  it('go away when an admin resets the 2FA', async () => {
    const t = await createTestApp();
    const admin = await t.createUser({ role: 'admin', totp: true });
    const { user, key } = await withPasskey(t, { totp: true });
    const res = await loginAs(t, admin).post(`/api/admin/users/${user.id}/reset-2fa`);
    expect(res.status).toBe(204);
    expect((await passkeyLogin(await csrfClient(t), key)).status).toBe(401);
  });

  it('go away when the password is reset by email, not when it is changed', async () => {
    const t = await createTestApp();
    const { user, client, key } = await withPasskey(t);
    const changed = await client.post('/api/me/password', {
      body: { currentPassword: user.password, newPassword: 'another-long-password' },
    });
    expect(changed.status).toBe(204);
    expect((await passkeyLogin(await csrfClient(t), key)).status).toBe(200);

    const guest = await csrfClient(t);
    await guest.post('/api/auth/password-reset/request', { body: { email: user.email } });
    const token = /token=([A-Za-z0-9_-]+)/.exec(t.mailbox.last(user.email)!.text)![1]!;
    const reset = await guest.post('/api/auth/password-reset/confirm', {
      body: { token, newPassword: 'yet-another-password' },
    });
    expect(reset.status).toBe(200);
    expect((await passkeyLogin(await csrfClient(t), key)).status).toBe(401);
  });
});
