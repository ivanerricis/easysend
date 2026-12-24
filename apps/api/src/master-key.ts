import { decryptSecret } from './crypto/aead.js';
import { deriveKey, type AppKeyPurpose } from './crypto/keys.js';
import { unwrapDataKey } from './crypto/segments.js';
import type { SqliteDatabase } from './db/client.js';
import { readAppKey, resolveSecrets, type Secrets } from './secrets.js';
import { ENCRYPTED_KEYS, type SettingKey } from './settings/repo.js';

/** The database holds data encrypted with another master key. The message is for the operator. */
export class MasterKeyError extends Error {}

/** Rows tried per kind: enough to survive a damaged one, constant time on large databases. */
const SAMPLES = 20;

const HELP =
  'Put back the key that belongs to this data: APP_SECRET_KEY in .env, or secrets/app.key ' +
  '(from the backup archive). After a key rotation the new key may still be in ' +
  'secrets/app.key.new and the old one is in secrets/app.key.previous.';

/** Encrypted values of the database, each with a check that throws when `master` cannot open it. */
function* encryptedSamples(sqlite: SqliteDatabase): Generator<(master: Buffer) => void> {
  const rows = (sql: string): { k: string; v: string }[] => {
    try {
      return sqlite.prepare(sql).all() as { k: string; v: string }[];
    } catch (error) {
      // Backups can be older than a table or column.
      if (/no such (table|column)/.test((error as Error).message)) return [];
      throw error;
    }
  };
  const secret = (purpose: AppKeyPurpose, value: string) => (master: Buffer) => {
    decryptSecret(deriveKey(master, purpose), purpose, value);
  };

  for (const row of rows('SELECT key AS k, value AS v FROM settings WHERE is_encrypted = 1')) {
    const purpose = ENCRYPTED_KEYS[row.k as SettingKey] as AppKeyPurpose | undefined;
    if (purpose) yield (master) => secret(purpose, JSON.parse(row.v) as string)(master);
  }
  for (const row of rows(
    `SELECT id AS k, totp_secret_enc AS v FROM users WHERE totp_secret_enc IS NOT NULL LIMIT ${SAMPLES}`,
  )) {
    yield secret('totp', row.v);
  }
  for (const row of rows(
    `SELECT id AS k, enc_key_wrapped AS v FROM transfer_files ORDER BY created_at DESC LIMIT ${SAMPLES}`,
  )) {
    yield (master) => void unwrapDataKey(deriveKey(master, 'file'), row.v);
  }
}

export type MasterKeyMatch = 'match' | 'mismatch' | 'nothing-encrypted';

/**
 * Tells whether `master` opens the encrypted data of a database. Nothing is stored for this: the
 * data itself is the proof, so it stays right after rotations, restores and downgrades. One value
 * that opens is enough (a single damaged row must not stop the api).
 */
export function matchMasterKey(sqlite: SqliteDatabase, master: Buffer): MasterKeyMatch {
  let found = false;
  for (const open of encryptedSamples(sqlite)) {
    found = true;
    try {
      open(master);
      return 'match';
    } catch {
      // Try the next one.
    }
  }
  return found ? 'mismatch' : 'nothing-encrypted';
}

/**
 * Secrets for a process that will use the database. Unlike `resolveSecrets` it never generates a
 * master key for a database that already has encrypted data, and refuses a key that opens none of
 * it: starting anyway would write new data with the wrong key.
 */
export function resolveSecretsFor(
  sqlite: SqliteDatabase,
  secretsDir: string,
  env: Record<string, string | undefined>,
): Secrets {
  const hasData = !encryptedSamples(sqlite).next().done;
  if (hasData && !readAppKey(secretsDir, env)) {
    throw new MasterKeyError(
      `The master key is missing but the database has encrypted data. ${HELP}`,
    );
  }
  const secrets = resolveSecrets(secretsDir, env);
  if (matchMasterKey(sqlite, secrets.appSecretKey) === 'mismatch') {
    throw new MasterKeyError(`The master key does not match the database. ${HELP}`);
  }
  return secrets;
}
