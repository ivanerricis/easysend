import { and, asc, eq } from 'drizzle-orm';
import { Router, type Response } from 'express';
import { pipeline, type Readable, type Transform } from 'node:stream';
import { ZipFile } from 'yazl';
import {
  sanitizeFileName,
  decodeFileSelection,
  publicExpiresAt,
  type DownloadInfoResponse,
  type ZipQuery,
} from '@easysend/shared';
import type { AppContext } from '../context.js';
import { sha256Hex } from '../crypto/hash.js';
import { createDecryptStream } from '../crypto/segments.js';
import { transferFiles, users } from '../db/schema/index.js';
import {
  assertUnlocked,
  hasResumeCookie,
  isUnlocked,
  resolveTransfer,
  setResumeCookie,
  setUnlockCookie,
} from '../downloads/access.js';
import { parseRange } from '../downloads/range.js';
import { claimDownload, logDownloadOnClose } from '../downloads/record.js';
import { endpointGuards } from '../http/endpoint-guards.js';
import { AppError } from '../http/errors.js';
import { verifyLinkPassword } from '../http/link-password.js';
import { sendJson, validBody, validParams, validQuery } from '../http/validate.js';
import { contentDisposition, dedupeZipEntries } from '../storage/filenames.js';
import type { TransferRow } from '../transfers/service.js';

type FileRow = typeof transferFiles.$inferSelect;

/**
 * Public download API: `/downloads/:token` (info, unlock, file, zip). These endpoints
 * never need a session. Mounted under `/api` by `app.ts`.
 */
export function downloadsRouter(ctx: AppContext): Router {
  const router = Router();
  const { db, transferLimiters } = ctx;

  const filesOf = (transferId: string): FileRow[] =>
    db
      .select()
      .from(transferFiles)
      .where(eq(transferFiles.transferId, transferId))
      .orderBy(
        asc(transferFiles.path),
        asc(transferFiles.originalName),
        asc(transferFiles.createdAt),
        asc(transferFiles.id), // a zip selection refers to files by position
      )
      .all();

  /**
   * Opens the stored object of a file and returns the plaintext stream. Anything that stops the
   * object from opening (a missing object, S3 unreachable) is `STORAGE_UNAVAILABLE` (503); callers
   * open before counting the download and before sending headers.
   */
  async function decryptStream(
    file: FileRow,
    range?: { start: number; end: number },
  ): Promise<Readable> {
    let reader;
    try {
      reader = await ctx.storage.forFile(file.storage).openReader(file.storageName);
    } catch (error) {
      ctx.logger.error(
        { fileId: file.id, storage: file.storage, errorName: (error as Error).name },
        'unable to open a stored file',
      );
      if (error instanceof AppError) throw error;
      throw new AppError('STORAGE_UNAVAILABLE', 'The file storage is not available');
    }
    return createDecryptStream({
      reader,
      size: file.sizeBytes,
      wrappedKey: file.encKeyWrapped,
      fileKey: ctx.keys.file,
      noncePrefix: file.encNoncePrefix,
      segmentSize: file.encSegmentSize,
      ...range,
    });
  }

  /** Sends `source` through the byte counter to `res`; a failure after the headers drops the connection. */
  function stream(
    source: Readable,
    res: Response,
    counter: Transform,
    ids: { transferId: string; fileId: string | null },
  ): void {
    pipeline(source, counter, res, (error) => {
      if (!error) return;
      const aborted = error.code === 'ERR_STREAM_PREMATURE_CLOSE';
      // Ids and the error name only: never paths or content.
      ctx.logger[aborted ? 'debug' : 'error'](
        { ...ids, errorName: error.name },
        aborted ? 'download aborted by the client' : 'download stream failed',
      );
      res.destroy();
    });
  }

  router.get(
    '/downloads/:token',
    ...endpointGuards(ctx.csrf, 'downloads.info'),
    async (req, res) => {
      const { token } = validParams<{ token: string }>(req);
      const { transfer, nowSec } = await resolveTransfer(ctx, req, res, token);
      if (!isUnlocked(ctx, req, transfer, nowSec)) {
        sendJson(res, 'downloads.info', 200, {
          locked: true,
          expiresAt: publicExpiresAt(transfer.expiresAt),
        });
        return;
      }
      const owner = db
        .select({ displayName: users.displayName })
        .from(users)
        .where(eq(users.id, transfer.ownerId))
        .get();
      const files = filesOf(transfer.id);
      const info: DownloadInfoResponse = {
        locked: false,
        title: transfer.title,
        message: transfer.message,
        senderName: owner?.displayName ?? null,
        files: files.map((f) => ({
          id: f.id,
          name: f.originalName,
          path: f.path,
          sizeBytes: f.sizeBytes,
        })),
        totalBytes: files.reduce((sum, f) => sum + f.sizeBytes, 0),
        expiresAt: publicExpiresAt(transfer.expiresAt),
        downloadCount: transfer.downloadCount,
        maxDownloads: transfer.maxDownloads,
      };
      sendJson(res, 'downloads.info', 200, info);
    },
  );

  router.post(
    '/downloads/:token/unlock',
    ...endpointGuards(ctx.csrf, 'downloads.unlock'),
    async (req, res) => {
      const { token } = validParams<{ token: string }>(req);
      const { transfer, nowSec } = await resolveTransfer(ctx, req, res, token);
      if (transfer.passwordHash === null) {
        res.status(204).end();
        return;
      }
      await verifyLinkPassword(res, ctx.passwordHasher, {
        passwordHash: transfer.passwordHash,
        password: validBody<{ password: string }>(req).password,
        ipKey: `${token}:${ctx.limitKeyOf(req)}`,
        tokenKey: token,
        byIp: transferLimiters.downloadPasswordIp,
        byToken: transferLimiters.downloadPasswordToken,
      });
      setUnlockCookie(ctx, res, transfer, nowSec);
      res.status(204).end();
    },
  );

  router.get(
    '/downloads/:token/files/:fileId',
    ...endpointGuards(ctx.csrf, 'downloads.file'),
    async (req, res) => {
      const { token, fileId } = validParams<{ token: string; fileId: string }>(req);
      const { transfer, ipHash, nowSec } = await resolveTransfer(ctx, req, res, token);
      assertUnlocked(ctx, req, transfer, nowSec);
      const file = db
        .select()
        .from(transferFiles)
        .where(and(eq(transferFiles.id, fileId), eq(transferFiles.transferId, transfer.id)))
        .get();
      if (!file) throw new AppError('FILE_NOT_FOUND', 'File not found');

      const etag = `"${(file.sha256 ?? sha256Hex(file.id)).slice(0, 32)}"`;
      const ifRange = req.get('if-range')?.trim();
      const parsed =
        ifRange !== undefined && ifRange !== etag
          ? ({ kind: 'ignore' } as const)
          : parseRange(req.get('range'), file.sizeBytes);
      if (parsed.kind === 'unsatisfiable') {
        res.setHeader('Content-Range', `bytes */${file.sizeBytes}`);
        throw new AppError('RANGE_NOT_SATISFIABLE', 'Range not satisfiable');
      }

      const partial = parsed.kind === 'range' ? parsed.range : undefined;
      // Opened before any header is set and before the download is counted: a storage failure
      // is a clean 503 that does not cost the recipient a download.
      const source = req.method === 'HEAD' ? undefined : await decryptStream(file, partial);
      const length = partial ? partial.end - partial.start + 1 : file.sizeBytes;
      res.setHeader('Content-Type', 'application/octet-stream');
      res.setHeader('Content-Disposition', contentDisposition(file.originalName));
      res.setHeader('Accept-Ranges', 'bytes');
      res.setHeader('ETag', etag);
      res.setHeader('Cache-Control', 'private, no-store');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Content-Length', String(length));
      if (partial) {
        res.setHeader('Content-Range', `bytes ${partial.start}-${partial.end}/${file.sizeBytes}`);
        res.status(206);
      }
      if (!source) {
        res.end();
        return;
      }

      // A request from byte 0 always counts; a later range is a free resume only with the resume
      // cookie of a counted download of this file, otherwise `bytes=1-` would bypass the limit.
      const counted =
        !partial || partial.start === 0 || !hasResumeCookie(ctx, req, transfer, file.id, nowSec);
      try {
        if (counted) claimDownload(ctx, transfer);
      } catch (error) {
        source.destroy();
        throw error;
      }
      if (counted) setResumeCookie(ctx, res, transfer, file.id, nowSec);
      const counter = logDownloadOnClose(ctx, req, res, {
        transferId: transfer.id,
        fileId: file.id,
        ipHash,
      });
      stream(source, res, counter, { transferId: transfer.id, fileId: file.id });
    },
  );

  /** Files chosen by the query (all by default); a choice that does not fit the transfer is a 404. */
  function selectFiles(transfer: TransferRow, query: ZipQuery): FileRow[] {
    const all = filesOf(transfer.id);
    if (query.selection !== undefined) {
      const flags = decodeFileSelection(query.selection, all.length);
      if (!flags?.includes(true)) throw new AppError('FILE_NOT_FOUND', 'File not found');
      return all.filter((_, index) => flags[index]);
    }
    if (query.fileIds === undefined) return all;
    const wanted = new Set(
      query.fileIds
        .split(',')
        .map((id) => id.trim())
        .filter((id) => id !== ''),
    );
    const known = new Set(all.map((f) => f.id));
    if (wanted.size === 0 || [...wanted].some((id) => !known.has(id))) {
      throw new AppError('FILE_NOT_FOUND', 'File not found');
    }
    return all.filter((f) => wanted.has(f.id));
  }

  /** Total zip size when every entry is stored with a known size (yazl calls back during `end`). */
  const zipSize = (zip: ZipFile): Promise<number> =>
    new Promise((resolve) => {
      // The @types/yazl signature omits the size argument of the callback and marks both options required.
      const callback = resolve as unknown as () => void;
      zip.end({ forceZip64Format: false, comment: '' }, callback);
    });

  router.get(
    '/downloads/:token/zip',
    ...endpointGuards(ctx.csrf, 'downloads.zip'),
    async (req, res) => {
      const { token } = validParams<{ token: string }>(req);
      const { transfer, ipHash, nowSec } = await resolveTransfer(ctx, req, res, token);
      assertUnlocked(ctx, req, transfer, nowSec);
      const files = selectFiles(transfer, validQuery<ZipQuery>(req));

      // Opened before any header is set and before the download is counted, as for a single file:
      // an unreachable storage is a clean 503 that does not cost the recipient a download.
      let first = req.method === 'HEAD' || !files[0] ? undefined : await decryptStream(files[0]);
      if (res.destroyed) {
        first?.destroy();
        return;
      }
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader(
        'Content-Disposition',
        contentDisposition(`${transfer.title?.trim() || 'easysend'}.zip`),
      );
      res.setHeader('Cache-Control', 'private, no-store');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      if (req.method === 'HEAD') {
        // The size would need the zip to be assembled: left out for HEAD.
        res.end();
        return;
      }

      try {
        claimDownload(ctx, transfer);
      } catch (error) {
        first?.destroy();
        throw error;
      }
      const counter = logDownloadOnClose(ctx, req, res, {
        transferId: transfer.id,
        fileId: null,
        ipHash,
      });
      const zip = new ZipFile();
      // @types/yazl declares the legacy stream type; at runtime it is a PassThrough.
      const zipOutput = zip.outputStream as Readable;
      // yazl does not forward errors of the entry streams: they all end up here and drop the response.
      zip.on('error', (error) => zipOutput.destroy(error as Error));
      let current = first;
      res.once('close', () => current?.destroy());

      const names = dedupeZipEntries(
        files.map((f) => ({ path: f.path, name: sanitizeFileName(f.originalName) })),
      );
      files.forEach((file, index) => {
        // Lazy: a file is opened only when yazl reaches its entry, so one is open at a time.
        zip.addReadStreamLazy(
          names[index]!,
          { compress: false, size: file.sizeBytes, mtime: new Date(file.createdAt * 1000) },
          (callback) => {
            const opening = index === 0 && first ? Promise.resolve(first) : decryptStream(file);
            first = undefined;
            opening.then(
              (opened) => {
                current = opened;
                opened.on('error', (error) => zip.emit('error', error));
                if (res.destroyed) opened.destroy();
                callback(null, opened);
              },
              (error: unknown) => zip.emit('error', error),
            );
          },
        );
      });
      const total = await zipSize(zip);
      if (total >= 0) res.setHeader('Content-Length', String(total));
      stream(zipOutput, res, counter, { transferId: transfer.id, fileId: null });
    },
  );

  return router;
}
