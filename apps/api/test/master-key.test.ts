import { randomBytes } from 'node:crypto';
import { existsSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { encryptSecret } from '../src/crypto/aead.js';
import { deriveKey } from '../src/crypto/keys.js';
import { wrapDataKey } from '../src/crypto/segments.js';
import { MasterKeyError, matchMasterKey, resolveSecretsFor } from '../src/master-key.js';
import { makeTempDir, migratedMemoryDb } from './helpers.js';

async function database(key?: Buffer) {
  const { sqlite } = await migratedMemoryDb();
  const add = (master: Buffer, id: string) =>
    sqlite
      .prepare(
        'INSERT INTO users (id, email, password_hash, totp_secret_enc, created_at) VALUES (?, ?, ?, ?, 1)',
      )
      .run(id, `${id}@example.com`, 'x', encryptSecret(deriveKey(master, 'totp'), 'totp', 'JBSW'));
  if (key) add(key, 'a');
  return { sqlite, add };
}

describe('master key check', () => {
  it('generates a key for a new database and accepts it afterwards', async () => {
    const dir = makeTempDir();
    const { sqlite, add } = await database();
    const { appSecretKey } = resolveSecretsFor(sqlite, dir, {});
    add(appSecretKey, 'a');
    expect(resolveSecretsFor(sqlite, dir, {}).appSecretKey.equals(appSecretKey)).toBe(true);
  });

  it('never replaces a missing key when the database has encrypted data', async () => {
    const dir = makeTempDir();
    const { sqlite } = await database(randomBytes(32));
    expect(() => resolveSecretsFor(sqlite, dir, {})).toThrow(MasterKeyError);
    expect(existsSync(path.join(dir, 'app.key'))).toBe(false);
  });

  it('refuses another key, from the file or the environment, without printing it', async () => {
    const dir = makeTempDir();
    const right = randomBytes(32);
    const wrong = randomBytes(32).toString('hex');
    const { sqlite } = await database(right);
    writeFileSync(path.join(dir, 'app.key'), right.toString('hex'), { mode: 0o600 });
    expect(() => resolveSecretsFor(sqlite, dir, {})).not.toThrow();
    let message = '';
    try {
      resolveSecretsFor(sqlite, dir, { APP_SECRET_KEY: wrong });
    } catch (error) {
      expect(error).toBeInstanceOf(MasterKeyError);
      message = (error as Error).message;
    }
    expect(message).toMatch(/does not match/);
    expect(message).not.toContain(wrong);
  });

  it('is not stopped by one damaged value, and also checks settings and file keys', async () => {
    const key = randomBytes(32);
    const { sqlite, add } = await database();
    expect(matchMasterKey(sqlite, key)).toBe('nothing-encrypted');
    add(randomBytes(32), 'damaged');
    expect(matchMasterKey(sqlite, key)).toBe('mismatch');
    sqlite
      .prepare(
        "INSERT INTO settings (key, value, is_encrypted, updated_at) VALUES ('smtp', ?, 1, 1)",
      )
      .run(JSON.stringify(encryptSecret(deriveKey(key, 'smtp'), 'smtp', '{}')));
    expect(matchMasterKey(sqlite, key)).toBe('match');

    sqlite.exec('DELETE FROM settings; DELETE FROM users; PRAGMA foreign_keys = OFF');
    sqlite
      .prepare(
        `INSERT INTO transfer_files (id, transfer_id, original_name, storage_name, size_bytes, stored_size_bytes, enc_key_wrapped, enc_nonce_prefix, enc_segment_size, created_at)
         VALUES ('f', 't', 'a', 'a', 1, 1, ?, 'n', 1, 1)`,
      )
      .run(wrapDataKey(deriveKey(key, 'file'), randomBytes(32)));
    expect(matchMasterKey(sqlite, key)).toBe('match');
    expect(matchMasterKey(sqlite, randomBytes(32))).toBe('mismatch');
  });
});
