import type { Response } from 'express';
import type { PasswordHasher } from '../auth/password.js';
import { AppError } from './errors.js';
import { assertNotLimited, limitedError, type Limiter } from './rate-limit.js';

/**
 * Checks the password of a public link (download or upload request) with two failure counters:
 * one per `ipKey` and one per `tokenKey`, both counted before the slow verification so that
 * parallel guesses cannot exceed them. Throws `RATE_LIMITED` while either is exhausted and
 * `PASSWORD_INCORRECT` for a wrong password; a right one clears the per-IP counter.
 */
export async function verifyLinkPassword(
  res: Response,
  hasher: Pick<PasswordHasher, 'verify'>,
  input: {
    passwordHash: string;
    password: string;
    ipKey: string;
    tokenKey: string;
    byIp: Limiter;
    byToken: Limiter;
  },
): Promise<void> {
  const { byIp, byToken, ipKey, tokenKey } = input;
  // The per-IP limit first: a client over its own limit must not use up the attempts of the link.
  assertNotLimited(res, await byIp.attempt(ipKey));
  const link = await byToken.attempt(tokenKey);
  if (link.limited) {
    await byIp.reward(ipKey); // nothing was guessed
    throw limitedError(res, link.retryAfterSeconds);
  }

  if (!(await hasher.verify(input.passwordHash, input.password))) {
    const [token, ip] = await Promise.all([byToken.failed(tokenKey), byIp.failed(ipKey)]);
    const limited = [token, ip].filter((s) => s.limited);
    if (limited.length > 0) {
      throw limitedError(res, Math.max(...limited.map((s) => s.retryAfterSeconds)));
    }
    throw new AppError('PASSWORD_INCORRECT', 'Incorrect password');
  }
  await byToken.reward(tokenKey);
  await byIp.reset(ipKey);
}
