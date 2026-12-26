import type { AddressInfo } from 'node:net';
import express from 'express';
import { describe, expect, it } from 'vitest';
import { drain, listen } from '../src/server.js';
import { memoryLogger, silentLogger } from './helpers.js';

const portOf = (server: { address(): unknown }) => (server.address() as AddressInfo).port;

describe('listen', () => {
  it('rejects when the port is already taken', async () => {
    const first = await listen(express(), 0);
    try {
      await expect(listen(express(), portOf(first))).rejects.toMatchObject({ code: 'EADDRINUSE' });
    } finally {
      first.close();
    }
  });
});

describe('drain', () => {
  it('waits for the background work before it resolves', async () => {
    const server = await listen(express(), 0);
    let finish!: () => void;
    const work = new Promise<void>((resolve) => (finish = resolve));
    let drained = false;
    const done = drain({ server, work, graceMs: 60_000, logger: silentLogger }).then(() => {
      drained = true;
    });
    await new Promise((resolve) => server.once('close', resolve));
    await new Promise((resolve) => setImmediate(resolve));
    expect(drained).toBe(false);
    finish();
    await done;
    expect(server.listening).toBe(false);
  });

  it('gives up after the grace period and cuts the open connections', async () => {
    const app = express();
    app.get('/slow', (_req, res) => {
      res.write('started'); // never ends
    });
    const server = await listen(app, 0);
    const response = await fetch(`http://127.0.0.1:${portOf(server)}/slow`);
    const body = response.text().catch(() => 'cut');
    const { lines, logger } = memoryLogger();
    await drain({ server, work: new Promise(() => undefined), graceMs: 50, logger });
    expect(await body).toBe('cut');
    expect(lines.join('')).toContain('grace period over');
  });
});
