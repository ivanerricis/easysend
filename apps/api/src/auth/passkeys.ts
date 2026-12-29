import { isIP } from 'node:net';
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from '@simplewebauthn/server';
import { and, desc, eq } from 'drizzle-orm';
import type { Request, Response } from 'express';
import {
  MAX_PASSKEYS_PER_USER,
  type CreatePasskeyRequest,
  type ListPasskeysResponse,
  type Passkey,
  type PasskeyCreateOptionsResponse,
  type PasskeyLoginOptionsResponse,
  type PasskeyLoginRequest,
} from '@easysend/shared';
import { nowSeconds } from '../clock.js';
import type { AppContext } from '../context.js';
import { hmacBase64url, randomToken } from '../crypto/hash.js';
import type { Db } from '../db/client.js';
import { passkeys, users } from '../db/schema/index.js';
import { clearCookie, readCookie, setCookie } from '../http/cookies.js';
import { AppError } from '../http/errors.js';
import { AUTH_POLICY } from './policy.js';
import type { UserRow } from './session.js';

export const PASSKEY_COOKIE = 'es_passkey';
const COOKIE_VALUE = /^(\d{1,12})\.([A-Za-z0-9_-]{32})$/;

type PasskeyRow = typeof passkeys.$inferSelect;
type Transports = NonNullable<
  Parameters<typeof verifyAuthenticationResponse>[0]['credential']['transports']
>;

const invalid = () => new AppError('PASSKEY_INVALID', 'Passkey not accepted');
const userHandleOf = (userId: string) => Buffer.from(userId, 'utf8');
/** What a challenge is good for: one made to log in must not register a passkey, or the reverse. */
const LOGIN = 'login';
const registration = (sessionId: string) => `register:${sessionId}`;

/** Removes every passkey of the user. */
export function removePasskeys(db: Pick<Db, 'delete'>, userId: string): void {
  db.delete(passkeys).where(eq(passkeys.userId, userId)).run();
}

/** WebAuthn: options and verification of passkeys. One instance per app (it knows the used challenges). */
export function createPasskeyService(
  ctx: Pick<AppContext, 'db' | 'clock' | 'keys' | 'settings' | 'publicUrl'>,
) {
  const { db, clock } = ctx;

  /**
   * Domain and origin the passkeys belong to: always the public address, never the Host header.
   * Undefined without one, or when it is an IP address (WebAuthn wants a domain).
   */
  function relyingParty(): { id: string; origin: string } | undefined {
    const configured = ctx.publicUrl();
    if (!configured) return undefined;
    const { hostname, origin } = new URL(configured);
    return isIP(hostname.replace(/^\[|\]$/g, '')) ? undefined : { id: hostname, origin };
  }

  function requireRelyingParty() {
    const rp = relyingParty();
    if (!rp) throw new AppError('PASSKEY_UNAVAILABLE', 'No public domain configured');
    return rp;
  }

  // Challenges are not stored: anyone can ask for one before the login. The cookie of the browser
  // holds a random nonce and the expiry, the challenge is their HMAC together with the purpose.
  const challengeFor = (purpose: string, nonce: string, exp: number) =>
    Buffer.from(hmacBase64url(ctx.keys.passkey, `${purpose}:${nonce}:${exp}`), 'base64url');

  function issueChallenge(res: Response, purpose: string) {
    const seconds = AUTH_POLICY.passkeyChallengeSeconds;
    const exp = nowSeconds(clock) + seconds;
    const nonce = randomToken(24);
    setCookie(res, PASSKEY_COOKIE, `${exp}.${nonce}`, seconds, {
      path: '/api',
      sameSite: 'strict',
    });
    return new Uint8Array(challengeFor(purpose, nonce, exp));
  }

  /** Nonces of the challenges already used, until they expire. Only valid passkeys get here. */
  const used = new Map<string, number>();

  /** The challenge this browser was given; `consume` is false when it was used already. */
  function expectedChallenge(req: Request, purpose: string) {
    const match = COOKIE_VALUE.exec(readCookie(req, PASSKEY_COOKIE) ?? '');
    const now = nowSeconds(clock);
    const exp = Number(match?.[1]);
    const nonce = match?.[2];
    if (!nonce || exp <= now || exp > now + AUTH_POLICY.passkeyChallengeSeconds) throw invalid();
    return {
      value: challengeFor(purpose, nonce, exp).toString('base64url'),
      consume(): boolean {
        for (const [key, expiry] of used) if (expiry <= now) used.delete(key);
        if (used.has(nonce)) return false;
        used.set(nonce, exp);
        return true;
      },
    };
  }

  const rowsOf = (userId: string): PasskeyRow[] =>
    db
      .select()
      .from(passkeys)
      .where(eq(passkeys.userId, userId))
      .orderBy(desc(passkeys.createdAt), passkeys.id)
      .all();

  const toPasskey = (row: PasskeyRow): Passkey => ({
    id: row.id,
    name: row.name,
    createdAt: row.createdAt,
    lastUsedAt: row.lastUsedAt,
    usable: row.rpId === relyingParty()?.id,
    credentialId: row.credentialId,
    rpId: row.rpId,
  });

  const assertRoom = (userId: string) => {
    if (rowsOf(userId).length >= MAX_PASSKEYS_PER_USER) {
      throw new AppError('CONFLICT', 'Too many passkeys');
    }
  };

  return {
    list(userId: string): ListPasskeysResponse {
      return { available: relyingParty() !== undefined, items: rowsOf(userId).map(toPasskey) };
    },

    /** The caller has already checked the password (and the code). */
    async createOptions(
      res: Response,
      user: UserRow,
      sessionId: string,
    ): Promise<PasskeyCreateOptionsResponse> {
      const rp = requireRelyingParty();
      assertRoom(user.id);
      const options = await generateRegistrationOptions({
        rpID: rp.id,
        rpName: ctx.settings.getInstanceName(),
        userID: new Uint8Array(userHandleOf(user.id)),
        userName: user.email,
        userDisplayName: user.displayName ?? user.email,
        challenge: issueChallenge(res, registration(sessionId)),
        timeout: AUTH_POLICY.passkeyChallengeSeconds * 1000,
        attestationType: 'none',
        excludeCredentials: rowsOf(user.id)
          .filter((row) => row.rpId === rp.id)
          .map((row) => ({ id: row.credentialId, transports: row.transports as Transports })),
        authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
      });
      return options as PasskeyCreateOptionsResponse;
    },

    async create(
      req: Request,
      res: Response,
      userId: string,
      sessionId: string,
      { name, credential }: CreatePasskeyRequest,
    ): Promise<Passkey> {
      const rp = requireRelyingParty();
      const challenge = expectedChallenge(req, registration(sessionId));
      const { response } = credential;
      const verified = await verifyRegistrationResponse({
        response: {
          ...credential,
          clientExtensionResults: {},
          response: {
            clientDataJSON: response.clientDataJSON,
            attestationObject: response.attestationObject,
          },
        },
        expectedChallenge: challenge.value,
        expectedOrigin: rp.origin,
        expectedRPID: rp.id,
        requireUserVerification: true,
      }).catch(() => null);
      if (!verified?.verified || !challenge.consume()) throw invalid();
      clearPasskeyCookie(res);

      const { id, publicKey, counter } = verified.registrationInfo.credential;
      assertRoom(userId);
      const row = db
        .insert(passkeys)
        .values({
          userId,
          credentialId: id,
          publicKey: Buffer.from(publicKey).toString('base64url'),
          counter,
          transports: response.transports ?? [],
          rpId: rp.id,
          name,
          createdAt: nowSeconds(clock),
        })
        .onConflictDoNothing()
        .returning()
        .get();
      if (!row) throw new AppError('CONFLICT', 'Passkey already registered');
      return toPasskey(row);
    },

    /** False when the user has no such passkey. */
    remove(userId: string, id: string): boolean {
      return (
        db
          .delete(passkeys)
          .where(and(eq(passkeys.id, id), eq(passkeys.userId, userId)))
          .run().changes === 1
      );
    },

    async loginOptions(res: Response): Promise<PasskeyLoginOptionsResponse> {
      const rp = requireRelyingParty();
      const options = await generateAuthenticationOptions({
        rpID: rp.id,
        challenge: issueChallenge(res, LOGIN),
        timeout: AUTH_POLICY.passkeyChallengeSeconds * 1000,
        userVerification: 'required',
      });
      return options as PasskeyLoginOptionsResponse;
    },

    /** The user the passkey belongs to. Throws `PASSKEY_INVALID`, whatever is wrong. */
    async verifyLogin(
      req: Request,
      res: Response,
      credential: PasskeyLoginRequest,
    ): Promise<UserRow> {
      const rp = requireRelyingParty();
      const challenge = expectedChallenge(req, LOGIN);
      const found = db
        .select({ passkey: passkeys, user: users })
        .from(passkeys)
        .innerJoin(users, eq(users.id, passkeys.userId))
        .where(and(eq(passkeys.credentialId, credential.id), eq(passkeys.rpId, rp.id)))
        .get();
      if (!found) throw invalid();
      const { passkey, user } = found;
      if (credential.response.userHandle !== userHandleOf(user.id).toString('base64url')) {
        throw invalid();
      }
      const verified = await verifyAuthenticationResponse({
        response: { ...credential, clientExtensionResults: {} },
        expectedChallenge: challenge.value,
        expectedOrigin: rp.origin,
        expectedRPID: rp.id,
        requireUserVerification: true,
        credential: {
          id: passkey.credentialId,
          publicKey: new Uint8Array(Buffer.from(passkey.publicKey, 'base64url')),
          counter: passkey.counter,
          transports: passkey.transports as Transports,
        },
      }).catch(() => null);
      if (!verified?.verified || !challenge.consume()) throw invalid();
      clearPasskeyCookie(res);
      // The passkey or the user may have gone while the signature was being checked.
      const current = db
        .update(passkeys)
        .set({ counter: verified.authenticationInfo.newCounter, lastUsedAt: nowSeconds(clock) })
        .where(eq(passkeys.id, passkey.id))
        .run().changes;
      const fresh = db.select().from(users).where(eq(users.id, user.id)).get();
      if (current === 0 || !fresh) throw invalid();
      return fresh;
    },
  };
}

const clearPasskeyCookie = (res: Response): void =>
  clearCookie(res, PASSKEY_COOKIE, { path: '/api', sameSite: 'strict' });

export type PasskeyService = ReturnType<typeof createPasskeyService>;
