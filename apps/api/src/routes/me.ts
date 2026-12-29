import { and, eq } from 'drizzle-orm';
import { Router, type Request, type Response } from 'express';
import {
  staticConfig,
  type CreatePasskeyRequest,
  type ForgetRecipientRequest,
  type PasskeyCreateOptionsRequest,
  type ReauthRequest,
  type TwoFactorSetupRequest,
  type UpdateMeRequest,
} from '@easysend/shared';
import { generateTotpEnrollment, verifyTotp } from '../auth/totp.js';
import { auditRequest } from '../audit.js';
import { nowSeconds } from '../clock.js';
import type { AppContext } from '../context.js';
import { decryptSecret, encryptSecret } from '../crypto/aead.js';
import { users } from '../db/schema/index.js';
import { endpointGuards } from '../http/endpoint-guards.js';
import { AppError } from '../http/errors.js';
import { assertNotLimited, limitedError, type Limiter } from '../http/rate-limit.js';
import { sendJson, validBody, validParams } from '../http/validate.js';
import { chunkSizeBytes } from '../uploads/chunk-size.js';
import { maxFilesPerTransfer } from '../uploads/limits.js';
import { forgetRecipient, listRecentRecipients } from '../users/recipients.js';
import {
  normalizeEmail,
  cancelResetTokens,
  clearTwoFactor,
  consumeTotpCounter,
  replaceRecoveryCodes,
  toMe,
} from '../users/service.js';

export function meRouter(ctx: AppContext): Router {
  const router = Router();
  const { db, limiters } = ctx;

  /** The user loaded with the session of this request (no query). Use it before any write. */
  const sessionUser = (req: Request) => req.auth!.user;

  /** The user re-read from the database, for responses that follow a write. */
  const reloadUser = (req: Request) => {
    const row = db.select().from(users).where(eq(users.id, req.auth!.user.id)).get();
    if (!row) throw new AppError('UNAUTHENTICATED', 'Authentication required');
    return row;
  };

  /** Wrong password or code on a sensitive operation: locks at the threshold. */
  async function reauthFailure(
    res: Response,
    limiter: Limiter,
    userId: string,
    error: AppError,
  ): Promise<AppError> {
    const status = await limiter.failed(userId);
    return status.limited ? limitedError(res, status.retryAfterSeconds, 'ACCOUNT_LOCKED') : error;
  }

  /** Behind the `reauthPassword` limiter: throws when the account is locked or the password is wrong. */
  async function checkCurrentPassword(
    res: Response,
    user: { id: string; passwordHash: string },
    password: string,
  ): Promise<void> {
    assertNotLimited(res, await limiters.reauthPassword.attempt(user.id), 'ACCOUNT_LOCKED');
    if (!(await ctx.passwordHasher.verify(user.passwordHash, password))) {
      throw await reauthFailure(
        res,
        limiters.reauthPassword,
        user.id,
        new AppError('PASSWORD_INCORRECT'),
      );
    }
    await limiters.reauthPassword.reset(user.id);
  }

  /**
   * Password + current TOTP code (when 2FA is on) of the logged-in user, behind the `reauth*`
   * limiters. A code that was already used is refused (replay). Stores the accepted counter.
   * Throws on any failure.
   */
  async function reauthenticate(
    req: Request,
    res: Response,
    input: PasskeyCreateOptionsRequest,
  ): Promise<void> {
    const user = sessionUser(req);
    await checkCurrentPassword(res, user, input.password);
    if (!user.totpEnabled) return;
    assertNotLimited(res, await limiters.reauthCode.attempt(user.id), 'ACCOUNT_LOCKED');
    const verified =
      user.totpSecretEnc === null || input.code === undefined
        ? null
        : verifyTotp({
            secret: decryptSecret(ctx.keys.totp, 'totp', user.totpSecretEnc),
            code: input.code,
            nowMs: ctx.clock(),
            lastCounter: user.totpLastCounter,
          });
    // Only one of two parallel requests with the same code can store its counter.
    if (!verified || !consumeTotpCounter(db, user.id, verified.counter)) {
      throw await reauthFailure(
        res,
        limiters.reauthCode,
        user.id,
        new AppError('INVALID_TOTP_CODE'),
      );
    }
    await limiters.reauthCode.reset(user.id);
  }

  router.get('/me', ...endpointGuards(ctx.csrf, 'me.get'), (req, res) => {
    sendJson(res, 'me.get', 200, toMe(ctx, sessionUser(req)));
  });

  router.patch('/me', ...endpointGuards(ctx.csrf, 'me.update'), (req, res) => {
    const body = validBody<UpdateMeRequest>(req);
    const changes: Partial<typeof users.$inferInsert> = {};
    if (body.locale !== undefined) changes.locale = body.locale;
    if (body.displayName !== undefined) changes.displayName = body.displayName;
    if (body.themePreference !== undefined) changes.themePreference = body.themePreference;
    db.update(users).set(changes).where(eq(users.id, req.auth!.user.id)).run();
    sendJson(res, 'me.update', 200, toMe(ctx, reloadUser(req)));
  });

  router.post('/me/password', ...endpointGuards(ctx.csrf, 'me.password'), async (req, res) => {
    const body = validBody<{ currentPassword: string; newPassword: string }>(req);
    const user = sessionUser(req);
    await checkCurrentPassword(res, user, body.currentPassword);

    const passwordHash = await ctx.passwordHasher.hash(body.newPassword);
    db.transaction((tx) => {
      tx.update(users).set({ passwordHash }).where(eq(users.id, user.id)).run();
      // A reset link sent before must not undo the change.
      cancelResetTokens(tx, user.id, nowSeconds(ctx.clock));
    });
    // Every other device is logged out; the current one gets a fresh session id.
    ctx.sessions.revokeAllForUser(user.id, req.auth!.session.id);
    ctx.sessions.start(req, res, { userId: user.id, mfaVerified: true });
    auditRequest(ctx, req, 'auth.password_changed', {
      actorId: user.id,
      targetType: 'user',
      targetId: user.id,
    });
    res.status(204).end();
  });

  router.post('/me/2fa/setup', ...endpointGuards(ctx.csrf, 'me.2faSetup'), async (req, res) => {
    const user = sessionUser(req);
    if (user.totpEnabled) throw new AppError('CONFLICT', '2FA is already enabled');
    await checkCurrentPassword(res, user, validBody<TwoFactorSetupRequest>(req).password);
    const enrollment = generateTotpEnrollment({
      email: user.email,
      issuer: ctx.settings.getInstanceName(),
    });
    // The pending secret stays inactive (totp_enabled = 0) until `enable`; a new setup replaces it.
    const { changes } = db
      .update(users)
      .set({
        totpSecretEnc: encryptSecret(ctx.keys.totp, 'totp', enrollment.secret),
        totpLastCounter: null,
      })
      // Checked again: another request may have enabled 2FA while the password was being verified.
      .where(and(eq(users.id, user.id), eq(users.totpEnabled, false)))
      .run();
    if (changes === 0) throw new AppError('CONFLICT', '2FA is already enabled');
    sendJson(res, 'me.2faSetup', 200, enrollment);
  });

  router.post('/me/2fa/enable', ...endpointGuards(ctx.csrf, 'me.2faEnable'), (req, res) => {
    const { code } = validBody<{ code: string }>(req);
    const user = sessionUser(req);
    if (user.totpEnabled || user.totpSecretEnc === null) {
      throw new AppError('CONFLICT', 'No pending 2FA enrolment');
    }
    const verified = verifyTotp({
      secret: decryptSecret(ctx.keys.totp, 'totp', user.totpSecretEnc),
      code,
      nowMs: ctx.clock(),
      lastCounter: user.totpLastCounter,
    });
    if (!verified) throw new AppError('INVALID_TOTP_CODE');

    const codes = db.transaction((tx) => {
      tx.update(users)
        .set({ totpEnabled: true, totpLastCounter: verified.counter })
        .where(eq(users.id, user.id))
        .run();
      const created = replaceRecoveryCodes(ctx, tx, user.id);
      auditRequest(
        ctx,
        req,
        'auth.2fa_enabled',
        { actorId: user.id, targetType: 'user', targetId: user.id },
        tx,
      );
      return created;
    });
    sendJson(res, 'me.2faEnable', 200, { recoveryCodes: codes });
  });

  router.post('/me/2fa/disable', ...endpointGuards(ctx.csrf, 'me.2faDisable'), async (req, res) => {
    const user = sessionUser(req);
    if (user.role === 'admin') {
      throw new AppError('TWO_FACTOR_REQUIRED', '2FA is mandatory for admins');
    }
    if (!user.totpEnabled) throw new AppError('CONFLICT', '2FA is not enabled');
    await reauthenticate(req, res, validBody<ReauthRequest>(req));

    db.transaction((tx) => {
      clearTwoFactor(tx, user.id);
      auditRequest(
        ctx,
        req,
        'auth.2fa_disabled',
        { actorId: user.id, targetType: 'user', targetId: user.id },
        tx,
      );
    });
    res.status(204).end();
  });

  router.post(
    '/me/2fa/recovery-codes',
    ...endpointGuards(ctx.csrf, 'me.recoveryCodes'),
    async (req, res) => {
      if (!sessionUser(req).totpEnabled) throw new AppError('CONFLICT', '2FA is not enabled');
      await reauthenticate(req, res, validBody<ReauthRequest>(req));

      const userId = req.auth!.user.id;
      const codes = db.transaction((tx) => {
        const created = replaceRecoveryCodes(ctx, tx, userId);
        auditRequest(
          ctx,
          req,
          'auth.recovery_regenerated',
          { actorId: userId, targetType: 'user', targetId: userId },
          tx,
        );
        return created;
      });
      sendJson(res, 'me.recoveryCodes', 200, { recoveryCodes: codes });
    },
  );

  // ---- Passkeys --------------------------------------------------------------------------

  router.get('/me/passkeys', ...endpointGuards(ctx.csrf, 'me.passkeys'), (req, res) => {
    sendJson(res, 'me.passkeys', 200, ctx.passkeys.list(sessionUser(req).id));
  });

  router.post(
    '/me/passkeys/options',
    ...endpointGuards(ctx.csrf, 'me.passkeyOptions'),
    async (req, res) => {
      // A passkey opens the account without the code: adding one takes everything a login takes.
      await reauthenticate(req, res, validBody<PasskeyCreateOptionsRequest>(req));
      const { user, session } = req.auth!;
      sendJson(
        res,
        'me.passkeyOptions',
        200,
        await ctx.passkeys.createOptions(res, user, session.id),
      );
    },
  );

  router.post('/me/passkeys', ...endpointGuards(ctx.csrf, 'me.createPasskey'), async (req, res) => {
    const { user, session } = req.auth!;
    const body = validBody<CreatePasskeyRequest>(req);
    const created = await ctx.passkeys.create(req, res, user.id, session.id, body);
    auditRequest(ctx, req, 'auth.passkey_added', {
      actorId: user.id,
      targetType: 'user',
      targetId: user.id,
    });
    sendJson(res, 'me.createPasskey', 201, created);
  });

  router.delete('/me/passkeys/:id', ...endpointGuards(ctx.csrf, 'me.deletePasskey'), (req, res) => {
    const userId = sessionUser(req).id;
    if (!ctx.passkeys.remove(userId, validParams<{ id: string }>(req).id)) {
      throw new AppError('NOT_FOUND', 'No such passkey');
    }
    auditRequest(ctx, req, 'auth.passkey_removed', {
      actorId: userId,
      targetType: 'user',
      targetId: userId,
    });
    res.status(204).end();
  });

  router.get('/me/recipients', ...endpointGuards(ctx.csrf, 'me.recipients'), (req, res) => {
    sendJson(res, 'me.recipients', 200, { items: listRecentRecipients(db, sessionUser(req).id) });
  });

  router.post(
    '/me/recipients/forget',
    ...endpointGuards(ctx.csrf, 'me.forgetRecipient'),
    (req, res) => {
      const { email } = validBody<ForgetRecipientRequest>(req);
      forgetRecipient(db, sessionUser(req).id, normalizeEmail(email));
      res.status(204).end();
    },
  );

  router.get('/config', ...endpointGuards(ctx.csrf, 'me.config'), (_req, res) => {
    sendJson(res, 'me.config', 200, {
      chunkSizeBytes: chunkSizeBytes(ctx),
      ...staticConfig,
      limits: { ...staticConfig.limits, maxFilesPerTransfer: maxFilesPerTransfer(ctx) },
    });
  });

  return router;
}
