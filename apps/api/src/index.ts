import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { createAppWithContext } from './app.js';
import { ConfigError, loadConfig } from './config.js';
import { openDatabase } from './db/client.js';
import { resolveMigrationsFolder, runMigrations } from './db/migrate.js';
import { importStorageEnv } from './storage/env.js';
import { stopMigrationLoop, watchMigrations } from './storage/migrate.js';
import { scheduleCleanup } from './jobs/cleanup.js';
import { createLogger } from './logger.js';
import { MasterKeyError, resolveSecretsFor } from './master-key.js';

const SHUTDOWN_GRACE_MS = 10_000;

async function main(): Promise<void> {
  const config = loadConfig(process.env);
  const logger = createLogger(config);
  logger.info({ version: config.version, mode: config.mode }, 'starting easysend api');

  for (const dir of [
    path.dirname(config.dbPath),
    config.dbBackupDir,
    config.storageDir,
    config.tmpUploadDir,
    config.brandingDir,
  ]) {
    mkdirSync(dir, { recursive: true });
  }

  const db = openDatabase(config.dbPath);
  await runMigrations(db.sqlite, {
    migrationsFolder: resolveMigrationsFolder(),
    backupDir: config.dbBackupDir,
    logger,
  });

  // After the migrations: the key is checked against the encrypted data of the database.
  const secrets = resolveSecretsFor(db.sqlite, config.secretsDir, process.env);
  const { app, ctx } = createAppWithContext({ config, db, logger, secrets });
  // First start only: seeds the file storage setting from the environment (then the DB wins).
  importStorageEnv({ config, settings: ctx.settings, logger });
  if (!ctx.settings.isSetupCompleted()) {
    // Required by the spec (also in local mode): the code proves the visitor can read the logs.
    logger.warn(
      `Setup code: ${ctx.setupCode.issue()} (valid ${config.setupCodeTtlMinutes} minutes). Open the app to start the setup wizard.`,
    );
  }
  // Uploads interrupted by a restart while being encrypted are queued again.
  await ctx.uploadWorker.recover();
  // A storage migration interrupted by a restart, or by a killed CLI, continues where it stopped.
  const migrations = watchMigrations(ctx);
  const cleanup = scheduleCleanup(ctx);
  const server = app.listen(config.port, () => {
    logger.info({ port: config.port }, 'listening');
  });
  // Uploads and downloads can run for a long time: do not cut them off.
  server.requestTimeout = 0;
  server.keepAliveTimeout = 65_000;
  // Must exceed keepAliveTimeout, otherwise Node may drop an idle keep-alive socket early.
  server.headersTimeout = 66_000;

  let shuttingDown = false;
  const shutdown = (signal: string): void => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info({ signal }, 'shutting down');
    cleanup.stop();
    migrations.stop();
    // An encryption still running is redone at the next start (`recover`).
    ctx.uploadWorker.stop();
    // A running migration stops between two files and is resumed at the next start.
    void stopMigrationLoop(ctx);
    const force = setTimeout(() => {
      logger.warn('forcing open connections closed');
      server.closeAllConnections();
    }, SHUTDOWN_GRACE_MS);
    force.unref();
    server.close(() => {
      clearTimeout(force);
      db.sqlite.close();
      logger.info('shutdown complete');
      process.exit(0);
    });
    server.closeIdleConnections();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

try {
  await main();
} catch (error) {
  // Config errors carry variable names only. Other errors never contain secrets by construction.
  if (error instanceof ConfigError || error instanceof MasterKeyError) {
    console.error(error.message);
  } else {
    console.error(error);
  }
  process.exit(1);
}
