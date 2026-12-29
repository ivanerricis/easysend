import {
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';
import { LOCALES, THEME_PREFERENCES, USER_ROLES } from '@easysend/shared';
import { createdAtColumn, idColumn } from './_helpers.js';

export const users = sqliteTable(
  'users',
  {
    id: idColumn(),
    email: text('email').notNull(),
    /** Optional name shown on the public download page; null falls back to the instance name. */
    displayName: text('display_name'),
    passwordHash: text('password_hash').notNull(),
    role: text('role', { enum: USER_ROLES }).notNull().default('user'),
    totpSecretEnc: text('totp_secret_enc'),
    totpEnabled: integer('totp_enabled', { mode: 'boolean' }).notNull().default(false),
    /** Time-step counter of the last accepted TOTP code; a code at or below it is a replay. */
    totpLastCounter: integer('totp_last_counter'),
    /** Null means unlimited. */
    quotaBytes: integer('quota_bytes'),
    usedBytes: integer('used_bytes').notNull().default(0),
    locale: text('locale', { enum: LOCALES }),
    /** Null means follow the instance default. */
    themePreference: text('theme_preference', { enum: THEME_PREFERENCES }),
    disabled: integer('disabled', { mode: 'boolean' }).notNull().default(false),
    createdAt: createdAtColumn(),
    lastLoginAt: integer('last_login_at'),
  },
  (table) => [uniqueIndex('users_email_unique').on(table.email)],
);

/** Addresses a user sent files to, suggested in the send form. Capped: see `users/recipients.ts`. */
export const recentRecipients = sqliteTable(
  'recent_recipients',
  {
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    email: text('email').notNull(),
    lastUsedAt: integer('last_used_at').notNull(),
  },
  (table) => [primaryKey({ columns: [table.userId, table.email] })],
);

export const passkeys = sqliteTable(
  'passkeys',
  {
    id: idColumn(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** Chosen by the authenticator, base64url. */
    credentialId: text('credential_id').notNull(),
    /** COSE key, base64url. */
    publicKey: text('public_key').notNull(),
    /** Signature counter; always 0 for passkeys synced by a password manager. */
    counter: integer('counter').notNull().default(0),
    transports: text('transports', { mode: 'json' }).$type<string[]>().notNull(),
    /** Domain it was created for: it works only there. */
    rpId: text('rp_id').notNull(),
    name: text('name').notNull(),
    createdAt: createdAtColumn(),
    lastUsedAt: integer('last_used_at'),
  },
  (table) => [
    uniqueIndex('passkeys_credential_id_unique').on(table.credentialId),
    index('passkeys_user_id_idx').on(table.userId),
  ],
);

export const recoveryCodes = sqliteTable(
  'recovery_codes',
  {
    id: idColumn(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    codeHash: text('code_hash').notNull(),
    usedAt: integer('used_at'),
  },
  (table) => [index('recovery_codes_user_id_idx').on(table.userId)],
);

export const passwordResetTokens = sqliteTable(
  'password_reset_tokens',
  {
    id: idColumn(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    tokenHash: text('token_hash').notNull(),
    expiresAt: integer('expires_at').notNull(),
    usedAt: integer('used_at'),
    createdAt: createdAtColumn(),
  },
  (table) => [
    uniqueIndex('password_reset_tokens_token_hash_unique').on(table.tokenHash),
    index('password_reset_tokens_user_id_idx').on(table.userId),
    index('password_reset_tokens_expires_at_idx').on(table.expiresAt),
  ],
);

export const sessions = sqliteTable(
  'sessions',
  {
    /** SHA-256 hash of the session token. */
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** Idle expiry: moves forward while the session is used, never past `absoluteExpiresAt`. */
    expiresAt: integer('expires_at').notNull(),
    /** Hard limit, fixed at creation. The SQL default only lets the migration add the column. */
    absoluteExpiresAt: integer('absolute_expires_at').notNull().default(0),
    createdAt: createdAtColumn(),
    /** Last time `expiresAt` was refreshed (throttled to every few minutes). */
    lastSeenAt: integer('last_seen_at').notNull().default(0),
    ipHash: text('ip_hash'),
    userAgent: text('user_agent'),
    mfaVerified: integer('mfa_verified', { mode: 'boolean' }).notNull().default(false),
  },
  (table) => [
    index('sessions_user_id_idx').on(table.userId),
    index('sessions_expires_at_idx').on(table.expiresAt),
  ],
);
