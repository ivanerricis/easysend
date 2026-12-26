import type { Server } from 'node:http';
import type { Express } from 'express';
import type { Logger } from './logger.js';

/** Starts listening. Rejects when it cannot (e.g. the port is taken): Express reports it here. */
export function listen(app: Express, port: number): Promise<Server> {
  return new Promise((resolve, reject) => {
    const server = app.listen(port, (error?: Error) => {
      if (error) reject(error);
      else resolve(server);
    });
  });
}

export interface DrainOptions {
  server: Server;
  /** Background work that still writes to the database. */
  work: Promise<unknown>;
  /** After this long the open connections are cut and the work is left behind. */
  graceMs: number;
  logger: Logger;
}

/** Waits for the open connections and the background work, at most `graceMs`. Never rejects. */
export async function drain({ server, work, graceMs, logger }: DrainOptions): Promise<void> {
  const closed = new Promise<void>((resolve) => server.close(() => resolve()));
  server.closeIdleConnections();
  const finished = Promise.allSettled([closed, work]);
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<'timeout'>((resolve) => {
    timer = setTimeout(() => resolve('timeout'), graceMs);
  });
  if ((await Promise.race([finished, timeout])) === 'timeout') {
    logger.warn('shutdown grace period over: closing what is still running');
    server.closeAllConnections();
    await closed;
  }
  clearTimeout(timer);
}
