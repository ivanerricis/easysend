import { MAX_FILES_PER_TRANSFER_CAP } from '@easysend/shared';
import type { LimitPolicy } from '../auth/policy.js';

const MINUTE = 60;
const HOUR = 3600;

/**
 * An upload of a guest reserves the space of the request owner from its creation, so it is dropped
 * sooner than the owner's own: after an hour if nothing arrives, then after six without activity
 * (never later than INCOMPLETE_UPLOAD_TTL_HOURS from its creation).
 */
export const GUEST_UPLOAD_START_SECONDS = HOUR;
export const GUEST_UPLOAD_IDLE_SECONDS = 6 * HOUR;

/** Rate limits and fixed durations of transfers and public downloads. */
export const TRANSFER_POLICY = {
  limits: {
    /** Creating a draft or resending the notification emails, per user. */
    transferCreate: { points: 30, durationSeconds: HOUR, blockSeconds: HOUR },
    /** Every public download request (info, file, zip), per client IP. */
    download: { points: 600, durationSeconds: 10 * MINUTE, blockSeconds: 10 * MINUTE },
    /** Wrong link passwords, per `${token}:${ipHash}`. */
    downloadPasswordIp: { points: 10, durationSeconds: 15 * MINUTE, blockSeconds: 15 * MINUTE },
    /** Wrong link passwords from anywhere, per token. */
    downloadPasswordToken: { points: 50, durationSeconds: HOUR, blockSeconds: HOUR },
    /** Creating upload requests, per user. */
    requestCreate: { points: 30, durationSeconds: HOUR, blockSeconds: HOUR },
    /** Public view of an upload request, per client IP. */
    requestView: { points: 600, durationSeconds: 10 * MINUTE, blockSeconds: 10 * MINUTE },
    /** New submissions, per client IP. */
    submissionCreateIp: { points: 20, durationSeconds: HOUR, blockSeconds: HOUR },
    /** New submissions, per upload request. */
    submissionCreateRequest: { points: 100, durationSeconds: HOUR, blockSeconds: HOUR },
    /** Wrong request passwords, per `${token}:${ipHash}`. */
    requestPasswordIp: { points: 10, durationSeconds: 15 * MINUTE, blockSeconds: 15 * MINUTE },
    /** Wrong request passwords from anywhere, per token. */
    requestPasswordToken: { points: 50, durationSeconds: HOUR, blockSeconds: HOUR },
    /**
     * tus upload creations authorized by a submission token (no session), per client IP. Each
     * creation costs `anonymousUploadCost` points, so the real limit follows the admin setting.
     */
    anonymousUploadCreate: {
      points: 2 * MAX_FILES_PER_TRANSFER_CAP,
      durationSeconds: HOUR,
      blockSeconds: HOUR,
    },
  } satisfies Record<string, LimitPolicy>,
  /** Validity of the `es_dl` cookie that unlocks a password-protected link. */
  unlockCookieSeconds: HOUR,
  /** Validity of the `es_ru` cookie that unlocks a password-protected upload request. */
  requestUnlockCookieSeconds: HOUR,
  /** Validity of the `X-Submission-Token` handed out when a submission starts. */
  submissionTokenSeconds: 12 * HOUR,
  /** Validity of the `es_dlr` cookie that makes later Range requests of a counted download free. */
  resumeCookieSeconds: 24 * HOUR,
  /** Random bytes of a download token (43 base64url characters). */
  tokenBytes: 32,
} as const;

/** Anonymous upload creations per hour that are always allowed, however low the file limit is. */
const MIN_ANONYMOUS_UPLOADS = 200;

/**
 * Points of one anonymous upload creation: an IP can send at least two full submissions of
 * `maxFiles` files per hour (room for retries), and never fewer than `MIN_ANONYMOUS_UPLOADS` files.
 */
export function anonymousUploadCost(maxFiles: number): number {
  const allowed = Math.max(MIN_ANONYMOUS_UPLOADS, 2 * maxFiles);
  return Math.max(1, Math.floor(TRANSFER_POLICY.limits.anonymousUploadCreate.points / allowed));
}
