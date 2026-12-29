import { z } from 'zod';
import {
  BYTES_PER_MB,
  CHUNK_SIZE_MB,
  DISPLAY_NAME_MAX_LENGTH,
  EXPIRY_KEYS,
  EXPIRY_OPTIONS,
  FILENAME_MAX_LENGTH,
  LOCALES,
  MAX_DOWNLOADS_LIMIT,
  MAX_FILES_PER_TRANSFER_DEFAULT,
  MAX_RECIPIENTS,
  MESSAGE_MAX_LENGTH,
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  SEARCH_MAX_LENGTH,
  THEME_PREFERENCES,
  TOTP_CODE_LENGTH,
  TITLE_MAX_LENGTH,
  USER_ROLES,
} from '../constants.js';
import {
  atLeastOneField,
  byteSizeSchema,
  currentPasswordSchema,
  emailSchema,
  idSchema,
  paginatedSchema,
  paginationQuerySchema,
  unixSecondsSchema,
} from './common.js';

// ---- Shared building blocks -------------------------------------------------
export const userRoleSchema = z.enum(USER_ROLES);
export const localeSchema = z.enum(LOCALES);
export const themePreferenceSchema = z.enum(THEME_PREFERENCES);

/** Optional name shown to download recipients instead of the email; surrounding spaces are trimmed. */
export const displayNameSchema = z.string().trim().min(1).max(DISPLAY_NAME_MAX_LENGTH);

/** New password: length bounds only (no composition rules). */
export const passwordSchema = z.string().min(PASSWORD_MIN_LENGTH).max(PASSWORD_MAX_LENGTH);

/** TOTP code of `TOTP_CODE_LENGTH` digits. */
export const TOTP_CODE_REGEX = new RegExp(`^[0-9]{${TOTP_CODE_LENGTH}}$`);
export const totpCodeSchema = z.string().regex(TOTP_CODE_REGEX);

/** One-time recovery code as shown to the user (the server ignores dashes and case). */
export const recoveryCodeSchema = z.string().min(8).max(32);

/** Public representation of a user, as seen by the user themselves. */
export const userSchema = z.object({
  id: idSchema,
  email: emailSchema,
  /** Shown on the public download page; `null` when not set. */
  displayName: displayNameSchema.nullable(),
  role: userRoleSchema,
  locale: localeSchema,
  themePreference: themePreferenceSchema.nullable(),
  totpEnabled: z.boolean(),
  createdAt: unixSecondsSchema,
  lastLoginAt: unixSecondsSchema.nullable(),
});
export type User = z.infer<typeof userSchema>;

// ---- /me ---------------------------------------------------------------------
export const recentRecipientsResponseSchema = z.object({ items: z.array(z.string()) });
export type RecentRecipientsResponse = z.infer<typeof recentRecipientsResponseSchema>;

export const forgetRecipientRequestSchema = z.object({ email: emailSchema });
export type ForgetRecipientRequest = z.infer<typeof forgetRecipientRequestSchema>;

export const meResponseSchema = z.object({
  user: userSchema,
  usedBytes: byteSizeSchema,
  /** `null` means no quota: only the free disk space limits uploads. */
  quotaBytes: byteSizeSchema.nullable(),
});
export type MeResponse = z.infer<typeof meResponseSchema>;

export const updateMeRequestSchema = atLeastOneField(
  z.object({
    locale: localeSchema.optional(),
    /** `null` clears the display name. */
    displayName: displayNameSchema.nullable().optional(),
    /** `null` clears the personal override and falls back to the instance default. */
    themePreference: themePreferenceSchema.nullable().optional(),
  }),
);
export type UpdateMeRequest = z.infer<typeof updateMeRequestSchema>;

export const changePasswordRequestSchema = z.object({
  currentPassword: currentPasswordSchema,
  newPassword: passwordSchema,
});
export type ChangePasswordRequest = z.infer<typeof changePasswordRequestSchema>;

/** Re-authentication for sensitive 2FA operations. */
export const reauthRequestSchema = z.object({
  password: currentPasswordSchema,
  code: totpCodeSchema,
});
export type ReauthRequest = z.infer<typeof reauthRequestSchema>;

/** Starting 2FA from an open session: a stolen session must not lock the owner out. */
export const twoFactorSetupRequestSchema = z.object({ password: currentPasswordSchema });
export type TwoFactorSetupRequest = z.infer<typeof twoFactorSetupRequestSchema>;

/** Pending TOTP enrolment: the secret is also shown as text next to the QR code. */
export const twoFactorSetupResponseSchema = z.object({
  secret: z.string().min(16).max(128),
  /** Holds the percent-encoded instance name twice: up to 9 characters for each one of it. */
  otpauthUri: z.string().max(4096),
});
export type TwoFactorSetupResponse = z.infer<typeof twoFactorSetupResponseSchema>;

export const twoFactorEnableRequestSchema = z.object({ code: totpCodeSchema });
export type TwoFactorEnableRequest = z.infer<typeof twoFactorEnableRequestSchema>;

export const recoveryCodesResponseSchema = z.object({
  recoveryCodes: z.array(recoveryCodeSchema),
});
export type RecoveryCodesResponse = z.infer<typeof recoveryCodesResponseSchema>;

/** Client configuration: limits and options the upload form needs. */
export const configResponseSchema = z.object({
  chunkSizeBytes: z.number().int().min(1),
  maxChunkSizeBytes: z.number().int().min(1),
  /** `seconds` is `null` for "never expires". */
  expiryOptions: z.array(
    z.object({ key: z.enum(EXPIRY_KEYS), seconds: z.number().int().min(1).nullable() }),
  ),
  limits: z.object({
    maxRecipients: z.number().int(),
    maxFilesPerTransfer: z.number().int(),
    maxTitleLength: z.number().int(),
    maxMessageLength: z.number().int(),
    maxFilenameLength: z.number().int(),
    maxDownloadsLimit: z.number().int(),
    passwordMinLength: z.number().int(),
  }),
});
export type ConfigResponse = z.infer<typeof configResponseSchema>;

/**
 * Values for the static parts of `GET /api/config`, taken from the shared constants.
 * `limits.maxFilesPerTransfer` is only the default: the API overrides it with the general setting.
 */
export const staticConfig = {
  maxChunkSizeBytes: CHUNK_SIZE_MB.max * BYTES_PER_MB,
  expiryOptions: EXPIRY_KEYS.map((key) => ({ key, seconds: EXPIRY_OPTIONS[key] })),
  limits: {
    maxRecipients: MAX_RECIPIENTS,
    maxFilesPerTransfer: MAX_FILES_PER_TRANSFER_DEFAULT,
    maxTitleLength: TITLE_MAX_LENGTH,
    maxMessageLength: MESSAGE_MAX_LENGTH,
    maxFilenameLength: FILENAME_MAX_LENGTH,
    maxDownloadsLimit: MAX_DOWNLOADS_LIMIT,
    passwordMinLength: PASSWORD_MIN_LENGTH,
  },
} as const;

// ---- Admin: users --------------------------------------------------------------
export const adminUserSchema = userSchema.extend({
  disabled: z.boolean(),
  usedBytes: byteSizeSchema,
  quotaBytes: byteSizeSchema.nullable(),
  transferCount: z.number().int().nonnegative(),
});
export type AdminUser = z.infer<typeof adminUserSchema>;

export const listUsersQuerySchema = paginationQuerySchema.extend({
  q: z.string().min(1).max(SEARCH_MAX_LENGTH).optional(),
  role: userRoleSchema.optional(),
});
export type ListUsersQuery = z.infer<typeof listUsersQuerySchema>;

export const listUsersResponseSchema = paginatedSchema(adminUserSchema);
export type ListUsersResponse = z.infer<typeof listUsersResponseSchema>;

export const createUserRequestSchema = z.object({
  email: emailSchema,
  displayName: displayNameSchema.optional(),
  role: userRoleSchema.default('user'),
  /** When omitted, the user receives a welcome email with a link to set their password. */
  password: passwordSchema.optional(),
  locale: localeSchema.optional(),
  quotaBytes: byteSizeSchema.nullable().optional(),
});
export type CreateUserRequest = z.infer<typeof createUserRequestSchema>;

export const updateUserRequestSchema = atLeastOneField(
  z.object({
    role: userRoleSchema.optional(),
    /** `null` removes the quota. */
    quotaBytes: byteSizeSchema.nullable().optional(),
    disabled: z.boolean().optional(),
    locale: localeSchema.optional(),
    /** `null` clears the display name. */
    displayName: displayNameSchema.nullable().optional(),
  }),
);
export type UpdateUserRequest = z.infer<typeof updateUserRequestSchema>;

export const deleteUserQuerySchema = z
  .object({
    /** What happens to the transfers owned by the deleted user. */
    transfers: z.enum(['delete', 'reassign']),
    /** Required when `transfers=reassign`: id of the receiving user. */
    reassignTo: idSchema.optional(),
  })
  .refine((v) => v.transfers !== 'reassign' || v.reassignTo !== undefined, {
    message: 'reassignTo is required when transfers=reassign',
    path: ['reassignTo'],
  });
export type DeleteUserQuery = z.infer<typeof deleteUserQuerySchema>;
