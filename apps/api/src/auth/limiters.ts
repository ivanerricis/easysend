import { createLimiter, type Limiter } from '../http/rate-limit.js';
import { AUTH_POLICY } from './policy.js';

/** Rate limiters of the auth flows, built per app instance from `AUTH_POLICY.limits`. */
export interface AuthLimiters {
  /** Wrong passwords per account and IP (key: `accountIpKey`). Use `attempt`. */
  loginAccountIp: Limiter;
  /** Wrong passwords per account, from anywhere. Use `attempt`. */
  loginAccount: Limiter;
  /** Wrong second factors per account, from anywhere. Use `attempt`. */
  loginSecondFactor: Limiter;
  /** Failed logins per client IP. Use `attempt`. */
  loginIp: Limiter;
  /** Password reset requests per IP. Use `consume`. */
  resetRequestIp: Limiter;
  /** Password reset requests per email and IP (key: `accountIpKey`). Use `consume`. */
  resetRequestEmailIp: Limiter;
  /** Password reset requests per email. Use `consume`. */
  resetRequestEmail: Limiter;
  /** Password reset confirmations per IP. Use `consume`. */
  resetConfirmIp: Limiter;
  /**
   * Failed re-authentications on sensitive operations, per user id. Password and code are counted
   * apart: a known password must not clear the counter of the code guesses. Use `attempt`.
   */
  reauthPassword: Limiter;
  reauthCode: Limiter;
}

/** Key of the limits counted per account and `ipNetwork` (an email holds no spaces). */
export const accountIpKey = (email: string, ip: string): string => `${email} ${ip}`;

export function createAuthLimiters(): AuthLimiters {
  const { limits } = AUTH_POLICY;
  return {
    loginAccountIp: createLimiter(limits.loginAccountIp),
    loginAccount: createLimiter(limits.loginAccount),
    loginSecondFactor: createLimiter(limits.loginSecondFactor),
    loginIp: createLimiter(limits.loginIp),
    resetRequestIp: createLimiter(limits.resetRequestIp),
    resetRequestEmailIp: createLimiter(limits.resetRequestEmailIp),
    resetRequestEmail: createLimiter(limits.resetRequestEmail),
    resetConfirmIp: createLimiter(limits.resetConfirmIp),
    reauthPassword: createLimiter(limits.reauth),
    reauthCode: createLimiter(limits.reauth),
  };
}
