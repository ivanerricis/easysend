import { and, eq, isNull } from 'drizzle-orm';
import type { Request, Response } from 'express';
import type { PasskeyLoginRequest } from '@easysend/shared';
import { auditRequest, type AuditRequestOptions } from '../audit.js';
import { nowSeconds } from '../clock.js';
import type { AppContext } from '../context.js';
import { decryptSecret, encryptSecret } from '../crypto/aead.js';
import { recoveryCodes, users } from '../db/schema/index.js';
import {
  consumeTotpCounter,
  normalizeEmail,
  replaceRecoveryCodes,
  toUser,
} from '../users/service.js';
import { AppError } from '../http/errors.js';
import { ipNetwork } from '../http/client-ip.js';
import {
  assertNotLimited,
  limitedError,
  type LimitedCode,
  type Limiter,
} from '../http/rate-limit.js';
import { accountIpKey } from './limiters.js';
import { findUnusedRecoveryCode } from './recovery-codes.js';
import type { UserRow } from './session.js';
import { generateTotpEnrollment, verifyTotp } from './totp.js';

/** Login flows: password step, second factor, recovery codes and forced 2FA enrolment. */
export function createLoginService(ctx: AppContext) {
  const { db, clock, limiters } = ctx;

  /** Actor and target of a login audit row: the user, or nobody when the email is unknown. */
  const userTarget = (userId: string | undefined): AuditRequestOptions =>
    userId ? { actorId: userId, targetType: 'user', targetId: userId } : { actorId: null };

  const findByEmail = (email: string): UserRow | undefined =>
    db
      .select()
      .from(users)
      .where(eq(users.email, normalizeEmail(email)))
      .get();

  const clientNetwork = (req: Request): string => ipNetwork(ctx.clientIp(req));

  type Step = 'password' | 'second-factor';

  /** Counters of the wrong guesses against the account at a login step. */
  const accountLimits = (req: Request, email: string, step: Step): [Limiter, string][] => {
    const account = normalizeEmail(email);
    return step === 'second-factor'
      ? [[limiters.loginSecondFactor, account]]
      : [
          [limiters.loginAccountIp, accountIpKey(account, clientNetwork(req))],
          [limiters.loginAccount, account],
        ];
  };

  /**
   * Counts the attempt before anything is verified (parallel guesses must not all pass) and refuses
   * it while the IP or the account is blocked. Never reveals if the account exists. Ends with
   * `failure` or `refundAttempt`.
   */
  async function startAttempt(
    req: Request,
    res: Response,
    email: string,
    step: Step,
  ): Promise<void> {
    const taken: [Limiter, string][] = [];
    const take = async (limiter: Limiter, key: string, code: LimitedCode): Promise<void> => {
      const status = await limiter.attempt(key);
      if (!status.limited) {
        taken.push([limiter, key]);
        return;
      }
      // Nothing was guessed: a refused attempt must not use up the other limits.
      for (const [other, otherKey] of taken) await other.reward(otherKey);
      throw limitedError(res, status.retryAfterSeconds, code);
    };
    await take(limiters.loginIp, clientNetwork(req), 'RATE_LIMITED');
    for (const [limiter, key] of accountLimits(req, email, step)) {
      await take(limiter, key, 'ACCOUNT_LOCKED');
    }
  }

  /** The guess was right: only failures count. */
  async function refundAttempt(req: Request, email: string, step: Step): Promise<void> {
    await limiters.loginIp.reward(clientNetwork(req));
    for (const [limiter, key] of accountLimits(req, email, step)) await limiter.reward(key);
  }

  /** Confirms the failure on every limiter, audits it and throws the right error. */
  async function failure(
    req: Request,
    res: Response,
    user: UserRow | undefined,
    email: string,
    error: AppError,
    reason: 'password' | 'totp' | 'recovery',
  ): Promise<never> {
    const ip = await limiters.loginIp.failed(clientNetwork(req));
    const step = reason === 'password' ? 'password' : 'second-factor';
    let lockedSeconds = 0;
    for (const [limiter, key] of accountLimits(req, email, step)) {
      lockedSeconds = Math.max(lockedSeconds, (await limiter.failed(key)).retryAfterSeconds);
    }
    // Metadata never holds the typed email: it may belong to nobody.
    auditRequest(ctx, req, 'auth.login_failed', { ...userTarget(user?.id), metadata: { reason } });
    if (lockedSeconds > 0) {
      auditRequest(ctx, req, 'auth.lockout', userTarget(user?.id));
      throw limitedError(res, lockedSeconds, 'ACCOUNT_LOCKED');
    }
    if (ip.limited) throw limitedError(res, ip.retryAfterSeconds, 'RATE_LIMITED');
    throw error;
  }

  /** Opens the full session (rotating the current one) and records the login. */
  async function completeLogin(
    req: Request,
    res: Response,
    user: UserRow,
    metadata?: Record<string, unknown>,
  ) {
    db.update(users)
      .set({ lastLoginAt: nowSeconds(clock) })
      .where(eq(users.id, user.id))
      .run();
    const fresh = db.select().from(users).where(eq(users.id, user.id)).get() ?? user;
    const { session } = ctx.sessions.start(req, res, { userId: user.id, mfaVerified: true });
    // Reset only here: a correct password alone must not clear the counter of second-factor guesses.
    for (const step of ['password', 'second-factor'] as const) {
      for (const [limiter, key] of accountLimits(req, user.email, step)) await limiter.reset(key);
    }
    auditRequest(ctx, req, 'auth.login', {
      ...userTarget(user.id),
      ...(metadata ? { metadata } : {}),
    });
    return { user: toUser(ctx, fresh), csrfToken: ctx.csrf.sessionToken(session.id) };
  }

  /** User of the pending session (guards guarantee there is one). */
  const pendingUser = (req: Request): UserRow => {
    if (!req.auth) throw new AppError('UNAUTHENTICATED', 'No login in progress');
    return req.auth.user;
  };

  const requireTotpEnabled = (user: UserRow): void => {
    if (!user.totpEnabled) {
      throw new AppError('CONFLICT', 'Two-factor authentication is not enabled');
    }
  };

  async function verifyCode(
    req: Request,
    res: Response,
    user: UserRow,
    secretEnc: string | null,
    code: string,
  ): Promise<void> {
    await startAttempt(req, res, user.email, 'second-factor');
    let counter: number | null = null;
    if (secretEnc) {
      const secret = decryptSecret(ctx.keys.totp, 'totp', secretEnc);
      counter =
        verifyTotp({ secret, code, nowMs: clock(), lastCounter: user.totpLastCounter })?.counter ??
        null;
    }
    if (counter === null || !consumeTotpCounter(db, user.id, counter)) {
      await failure(
        req,
        res,
        user,
        user.email,
        new AppError('INVALID_TOTP_CODE', 'Wrong or expired code'),
        'totp',
      );
    }
    await refundAttempt(req, user.email, 'second-factor');
  }

  return {
    async login(req: Request, res: Response, input: { email: string; password: string }) {
      const { email, password } = input;
      await startAttempt(req, res, email, 'password');

      const user = findByEmail(email);
      let passwordOk = false;
      if (user) passwordOk = await ctx.passwordHasher.verify(user.passwordHash, password);
      else await ctx.passwordHasher.verifyDummy(password);
      if (!user || !passwordOk) {
        return failure(
          req,
          res,
          user,
          email,
          new AppError('INVALID_CREDENTIALS', 'Wrong email or password'),
          'password',
        );
      }
      await refundAttempt(req, email, 'password');
      // Only after a correct password, so the disabled state is not visible to guessers.
      if (user.disabled) throw new AppError('ACCOUNT_DISABLED', 'Account disabled');

      if (user.totpEnabled) {
        ctx.sessions.start(req, res, { userId: user.id, mfaVerified: false });
        return { status: 'mfa_required' as const };
      }
      if (user.role === 'admin') {
        ctx.sessions.start(req, res, { userId: user.id, mfaVerified: false });
        return { status: 'mfa_setup_required' as const };
      }
      return { status: 'ok' as const, ...(await completeLogin(req, res, user)) };
    },

    async login2fa(req: Request, res: Response, input: { code: string }) {
      const user = pendingUser(req);
      requireTotpEnabled(user);
      await verifyCode(req, res, user, user.totpSecretEnc, input.code);
      return completeLogin(req, res, user);
    },

    async loginRecovery(req: Request, res: Response, input: { recoveryCode: string }) {
      const user = pendingUser(req);
      requireTotpEnabled(user);
      await startAttempt(req, res, user.email, 'second-factor');

      const rows = db.select().from(recoveryCodes).where(eq(recoveryCodes.userId, user.id)).all();
      const match = findUnusedRecoveryCode(ctx.keys.recoveryCode, input.recoveryCode, rows);
      const used =
        match !== undefined &&
        db
          .update(recoveryCodes)
          .set({ usedAt: nowSeconds(clock) })
          .where(and(eq(recoveryCodes.id, match.id), isNull(recoveryCodes.usedAt)))
          .run().changes === 1;
      if (!match || !used) {
        return failure(
          req,
          res,
          user,
          user.email,
          new AppError('INVALID_RECOVERY_CODE', 'Wrong or already used recovery code'),
          'recovery',
        );
      }
      await refundAttempt(req, user.email, 'second-factor');
      auditRequest(ctx, req, 'auth.recovery_used', userTarget(user.id));
      const left = rows.filter((row) => row.usedAt === null && row.id !== match.id).length;
      return { ...(await completeLogin(req, res, user)), recoveryCodesLeft: left };
    },

    /**
     * A passkey is the possession of a device plus the fingerprint, face or PIN it asked for: no
     * password and no code. It cannot be guessed, so only the IP has a limit, and a lockout of the
     * password step does not stop it.
     */
    async loginPasskey(req: Request, res: Response, input: PasskeyLoginRequest) {
      const network = clientNetwork(req);
      assertNotLimited(res, await limiters.loginIp.attempt(network));
      let user: UserRow;
      try {
        user = await ctx.passkeys.verifyLogin(req, res, input);
      } catch (error) {
        if (!(error instanceof AppError) || error.code !== 'PASSKEY_INVALID') {
          await limiters.loginIp.reward(network);
          throw error;
        }
        const ip = await limiters.loginIp.failed(network);
        auditRequest(ctx, req, 'auth.login_failed', {
          ...userTarget(undefined),
          metadata: { reason: 'passkey' },
        });
        if (ip.limited) throw limitedError(res, ip.retryAfterSeconds, 'RATE_LIMITED');
        throw error;
      }
      await limiters.loginIp.reward(network);
      if (user.disabled) throw new AppError('ACCOUNT_DISABLED', 'Account disabled');
      // Added before becoming an admin: the password login makes them set up 2FA first.
      if (user.role === 'admin' && !user.totpEnabled) {
        throw new AppError('PASSKEY_INVALID', 'Admin without 2FA');
      }
      return completeLogin(req, res, user, { method: 'passkey' });
    },

    /** Forced enrolment, step 1: a pending secret (2FA stays disabled until it is confirmed). */
    login2faSetup(req: Request) {
      const user = pendingUser(req);
      if (user.totpEnabled) {
        throw new AppError('CONFLICT', 'Two-factor authentication is already enabled');
      }
      const enrollment = generateTotpEnrollment({
        email: user.email,
        issuer: ctx.settings.getInstanceName(),
      });
      db.update(users)
        .set({ totpSecretEnc: encryptSecret(ctx.keys.totp, 'totp', enrollment.secret) })
        .where(eq(users.id, user.id))
        .run();
      return enrollment;
    },

    /** Forced enrolment, step 2: confirm the first code, enable 2FA, issue the recovery codes. */
    async login2faSetupVerify(req: Request, res: Response, input: { code: string }) {
      const user = pendingUser(req);
      if (user.totpEnabled) {
        throw new AppError('CONFLICT', 'Two-factor authentication is already enabled');
      }
      if (!user.totpSecretEnc) throw new AppError('CONFLICT', 'Start the enrolment first');
      await verifyCode(req, res, user, user.totpSecretEnc, input.code);

      const codes = db.transaction((tx) => {
        tx.update(users).set({ totpEnabled: true }).where(eq(users.id, user.id)).run();
        return replaceRecoveryCodes(ctx, tx, user.id);
      });
      auditRequest(ctx, req, 'auth.2fa_enabled', userTarget(user.id));
      const completed = await completeLogin(req, res, user);
      return { ...completed, recoveryCodes: codes };
    },

    logout(req: Request, res: Response): void {
      if (req.auth) auditRequest(ctx, req, 'auth.logout', userTarget(req.auth.user.id));
      ctx.sessions.end(req, res);
    },
  };
}

export type LoginService = ReturnType<typeof createLoginService>;
