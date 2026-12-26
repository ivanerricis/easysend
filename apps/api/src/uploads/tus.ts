import { randomUUID } from 'node:crypto';
import { createWriteStream, mkdirSync } from 'node:fs';
import { stat } from 'node:fs/promises';
import path from 'node:path';
import type { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { FileStore } from '@tus/file-store';
import { ERRORS, EVENTS, Server, type ServerOptions } from '@tus/server';
import { and, count, eq, gt, inArray, or, sql } from 'drizzle-orm';
import {
  Router,
  type NextFunction,
  type Request,
  type RequestHandler,
  type Response,
} from 'express';
import {
  sanitizeFileName,
  tusUploadMetadataSchema,
  tusUploadParamsSchema,
  type ErrorCode,
  type TusUploadMetadata,
} from '@easysend/shared';
import { TUS_BASE_PATH, TUS_VERSION } from '@easysend/shared/contract';
import { requireAuth } from '../auth/guards.js';
import { nowSeconds } from '../clock.js';
import type { AppContext } from '../context.js';
import { transferFiles, transfers, uploadRequests, uploads, users } from '../db/schema/index.js';
import { cookieParser } from '../http/cookies.js';
import { AppError } from '../http/errors.js';
import { assertNotLimited } from '../http/rate-limit.js';
import { getRequestId } from '../http/request-id.js';
import {
  requestBlockedError,
  SUBMISSION_TOKEN_HEADER,
  verifySubmissionToken,
} from '../requests/service.js';
import {
  anonymousUploadCost,
  GUEST_UPLOAD_IDLE_SECONDS,
  GUEST_UPLOAD_START_SECONDS,
} from '../transfers/policy.js';
import { createByteCounter } from '../storage/byte-counter.js';
import { uploadFits, uploadRoom, type UploadRoom } from '../storage/disk.js';
import { maxFilesPerTransfer } from './limits.js';
import { sanitizeRelativeDir } from '../storage/filenames.js';
import { tusFilePaths } from '../storage/paths.js';

const TUS_METHODS = new Set(['POST', 'HEAD', 'PATCH', 'DELETE', 'OPTIONS']);

type TusRequest = Parameters<NonNullable<ServerOptions['onIncomingRequest']>>[0];
type ResponseMapping = { status_code: number; body: string };

const UNSAFE_METHODS = new Set(['POST', 'PATCH', 'DELETE']);
/** Upload statuses that still hold space (counted against the quota and the file limit). */
const ACTIVE_UPLOAD_STATUSES = ['in_progress', 'processing'] as const;
/**
 * An upload of another transfer holds disk space while it had activity (its creation or the start
 * of a chunk) in this time: the largest chunk, 50 MB, over a line of about 0.5 Mbit/s.
 */
const ACTIVITY_WINDOW_SECONDS = 15 * 60;

/**
 * `FileStore` limited to the extensions the contract advertises (no deferred length) whose
 * `write` reports a full disk as `INSUFFICIENT_DISK_SPACE`: the stock one turns every failure
 * into a generic 500 and the bytes already written stay valid for the next resume.
 */
class DiskAwareFileStore extends FileStore {
  constructor(options: ConstructorParameters<typeof FileStore>[0]) {
    super(options);
    this.extensions = ['creation', 'termination', 'expiration'];
  }

  override async write(readable: Readable, fileId: string, offset: number): Promise<number> {
    const writable = createWriteStream(path.join(this.directory, fileId), {
      flags: 'r+',
      start: offset,
    });
    const counter = createByteCounter();
    try {
      await pipeline(readable, counter.stream, writable);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOSPC') {
        throw new AppError('INSUFFICIENT_DISK_SPACE', 'Not enough free disk space');
      }
      // tus errors are plain `{ status_code, body }` objects by design.
      // eslint-disable-next-line @typescript-eslint/only-throw-error
      throw ERRORS.FILE_WRITE_ERROR;
    }
    return offset + counter.bytes();
  }
}

// The stock constructor creates the directory with an async `fs.mkdir` whose callback throws:
// a failure (e.g. the directory removed meanwhile) becomes an uncaught exception. Create it
// synchronously instead, so an error surfaces where the store is built. The method is private in
// the typings, hence the prototype assignment.
Object.defineProperty(DiskAwareFileStore.prototype, 'checkOrCreateDirectory', {
  value(this: FileStore) {
    mkdirSync(this.directory, { recursive: true });
  },
});

/** The Express request behind a tus (srvx) request: it carries `auth` and the request id. */
function expressRequest(req: TusRequest): Request {
  const node = (req as unknown as { runtime?: { node?: { req?: Request } } }).runtime?.node;
  if (!node?.req) throw new Error('tus request without a Node request');
  return node.req;
}

/**
 * Who is uploading: a logged-in user, or the holder of a submission token (then the effective
 * user is the owner of the upload request and `requestId` is set).
 */
interface UploaderScope {
  userId: string;
  requestId: string | null;
}

/** Standard error code for an error raised by tus itself, from its HTTP status. */
function codeForStatus(status: number): ErrorCode {
  return STATUS_CODES[status as keyof typeof STATUS_CODES] ?? 'INTERNAL_ERROR';
}
const STATUS_CODES = {
  400: 'VALIDATION_ERROR',
  404: 'NOT_FOUND',
  409: 'CONFLICT',
  410: 'NOT_FOUND',
  412: 'VALIDATION_ERROR',
  413: 'PAYLOAD_TOO_LARGE',
  415: 'UNSUPPORTED_MEDIA_TYPE',
} as const;

const errorBody = (
  req: TusRequest,
  code: string,
  message: string,
  details?: Record<string, unknown>,
): string =>
  JSON.stringify({
    error: {
      code,
      message,
      requestId: getRequestId(expressRequest(req)),
      ...(details ? { details } : {}),
    },
  });

function uploadIdOf(req: Request): string | undefined {
  const last = req.path.split('/').filter(Boolean).pop();
  if (!last || last === 'uploads') return undefined;
  try {
    return decodeURIComponent(last);
  } catch {
    return undefined;
  }
}

/**
 * Makes error responses of tus (plain text by default) declare `application/json`: our
 * `onResponseError` sets `res.locals.tusJsonError` for every error it turns into the standard
 * body. srvx writes the head with `writeHead(status, statusText, [name, value, ...])`.
 */
function declareJsonErrors(res: Response): void {
  const original = res.writeHead.bind(res) as (...args: unknown[]) => Response;
  res.writeHead = ((...args: unknown[]) => {
    const headers = args[args.length - 1];
    if (res.locals.tusJsonError === true && Array.isArray(headers)) {
      for (let i = 0; i < headers.length - 1; i += 2) {
        if (String(headers[i]).toLowerCase() === 'content-type') {
          headers[i + 1] = 'application/json; charset=utf-8';
        }
      }
    }
    return original(...args);
  }) as Response['writeHead'];
}

export function uploadsRouter(ctx: AppContext): Router {
  const { config, db } = ctx;
  const ttlSeconds = config.incompleteUploadTtlHours * 3600;

  // ---- Hook helpers ------------------------------------------------------------------------

  /**
   * Uploader of this request for `transferId`: the session user, or, when `X-Submission-Token`
   * is sent, the owner of the request the signed draft belongs to. A token that does not match
   * the transfer reads as "not found".
   */
  function scopeFor(req: Request, transferId: string | null): UploaderScope {
    const token = req.get(SUBMISSION_TOKEN_HEADER);
    if (token !== undefined && transferId === null) {
      throw new AppError('TRANSFER_NOT_FOUND', 'Transfer not found');
    }
    if (token !== undefined && transferId !== null) {
      const row = db
        .select({
          ownerId: transfers.ownerId,
          source: transfers.source,
          uploadRequestId: transfers.uploadRequestId,
        })
        .from(transfers)
        .where(eq(transfers.id, transferId))
        .get();
      if (
        !row ||
        row.source !== 'received' ||
        row.uploadRequestId === null ||
        !verifySubmissionToken(ctx, token, transferId, nowSeconds(ctx.clock))
      ) {
        throw new AppError('TRANSFER_NOT_FOUND', 'Transfer not found');
      }
      return { userId: row.ownerId, requestId: row.uploadRequestId };
    }
    const auth = req.auth;
    if (!auth || auth.level !== 'session') {
      throw new AppError('UNAUTHENTICATED', 'Authentication required');
    }
    return { userId: auth.user.id, requestId: null };
  }

  /** The upload request of a submission, which must still accept files. */
  function openRequestOf(
    reader: Pick<typeof db, 'select'>,
    requestId: string,
  ): typeof uploadRequests.$inferSelect {
    const request = reader
      .select()
      .from(uploadRequests)
      .where(eq(uploadRequests.id, requestId))
      .get();
    if (!request) throw new AppError('REQUEST_NOT_FOUND', 'Upload request not found');
    const blocked = requestBlockedError(reader, request, nowSeconds(ctx.clock));
    if (blocked) throw blocked;
    return request;
  }

  /** Whether the scope may see this upload: a received one belongs to the guest who sends it. */
  function canAccess(scope: UploaderScope, row: typeof uploads.$inferSelect): boolean {
    if (row.ownerId !== scope.userId) return false;
    if (scope.requestId !== null || row.transferId === null) return true;
    const transfer = db
      .select({ source: transfers.source })
      .from(transfers)
      .where(eq(transfers.id, row.transferId))
      .get();
    return transfer?.source !== 'received';
  }

  /** Draft owned by the scope's user (admins do not upload into other people's drafts). */
  function uploadableDraft(
    reader: Pick<typeof db, 'select'>,
    scope: UploaderScope,
    transferId: string,
  ): typeof transfers.$inferSelect {
    const row = reader.select().from(transfers).where(eq(transfers.id, transferId)).get();
    if (!row || row.ownerId !== scope.userId) {
      throw new AppError('TRANSFER_NOT_FOUND', 'Transfer not found');
    }
    if (row.status !== 'uploading') {
      throw new AppError('TRANSFER_NOT_UPLOADABLE', 'The transfer no longer accepts files');
    }
    // A received draft is filled by the person who started it, not through the owner's session.
    if (scope.requestId === null && row.source === 'received') {
      throw new AppError('TRANSFER_NOT_UPLOADABLE', 'The transfer no longer accepts files');
    }
    if (scope.requestId !== null) openRequestOf(reader, scope.requestId);
    return row;
  }

  function parseMetadata(upload: { metadata?: Record<string, string | null | undefined> }) {
    // A key sent without a value (tus allows it, e.g. `filetype` for a file of unknown type) is
    // decoded as null: treat it as absent.
    const present = Object.entries(upload.metadata ?? {}).filter(([, value]) => value != null);
    const parsed = tusUploadMetadataSchema.safeParse(Object.fromEntries(present));
    if (!parsed.success) {
      throw new AppError('INVALID_UPLOAD_METADATA', 'Invalid upload metadata', {
        issues: parsed.error.issues.map((issue) => ({
          path: issue.path.map(String).join('.'),
          message: issue.message,
        })),
      });
    }
    return parsed.data;
  }

  /**
   * Uploads that still have to write on the disk: the ones of this transfer and, of the others,
   * those being encrypted or received right now. Abandoned drafts do not hold space until they
   * expire.
   */
  const holdsSpace = (transferId: string) =>
    or(
      eq(uploads.status, 'processing'),
      and(
        eq(uploads.status, 'in_progress'),
        or(
          eq(uploads.transferId, transferId),
          gt(uploads.lastActivityAt, nowSeconds(ctx.clock) - ACTIVITY_WINDOW_SECONDS),
        ),
      ),
    );

  /** Bytes on disk of the uploads that hold space and are still being received, by upload id. */
  async function receivedBytesFor(transferId: string): Promise<Map<string, number>> {
    const rows = db
      .select({ id: uploads.id })
      .from(uploads)
      .where(and(holdsSpace(transferId), eq(uploads.status, 'in_progress')))
      .all();
    const sizes = await Promise.all(
      rows.map(async ({ id }): Promise<[string, number]> => {
        try {
          return [id, (await stat(tusFilePaths(config, id).data)).size];
        } catch {
          return [id, 0]; // Not created yet.
        }
      }),
    );
    return new Map(sizes);
  }

  /**
   * Checks the disk space, the file limit and the quota and inserts the `uploads` row,
   * synchronously in one transaction: two creations racing each other cannot both pass the checks.
   */
  function registerUpload(
    scope: UploaderScope,
    uploadId: string,
    size: number,
    metadata: TusUploadMetadata,
    space: { room: UploadRoom; received: Map<string, number> },
  ): void {
    const now = nowSeconds(ctx.clock);
    const userId = scope.userId;
    db.transaction((tx) => {
      uploadableDraft(tx, scope, metadata.transferId);
      const files = tx
        .select({ n: count() })
        .from(transferFiles)
        .where(eq(transferFiles.transferId, metadata.transferId))
        .get()!.n;
      const pending = tx
        .select({
          id: uploads.id,
          transferId: uploads.transferId,
          status: uploads.status,
          totalSize: uploads.totalSize,
        })
        .from(uploads)
        .where(holdsSpace(metadata.transferId))
        .all();
      // Files arrive in parallel: count what the others still have to write.
      const unfinished = pending.map((upload) => ({
        totalSize: upload.totalSize,
        receivedBytes:
          upload.status === 'processing' ? upload.totalSize : (space.received.get(upload.id) ?? 0),
      }));
      if (!uploadFits(space.room, size, unfinished)) {
        throw new AppError('INSUFFICIENT_DISK_SPACE', 'Not enough free disk space');
      }
      const maxFiles = maxFilesPerTransfer(ctx);
      const ofTransfer = pending.filter((upload) => upload.transferId === metadata.transferId);
      if (files + ofTransfer.length >= maxFiles) {
        throw new AppError('VALIDATION_ERROR', 'Too many files in this transfer', {
          limit: maxFiles,
        });
      }

      const user = tx.select().from(users).where(eq(users.id, userId)).get();
      if (!user) throw new AppError('UNAUTHENTICATED', 'Authentication required');
      if (user.quotaBytes !== null) {
        const inFlight =
          tx
            .select({ total: sql<number>`coalesce(sum(${uploads.totalSize}), 0)` })
            .from(uploads)
            .where(
              and(eq(uploads.ownerId, userId), inArray(uploads.status, ACTIVE_UPLOAD_STATUSES)),
            )
            .get()?.total ?? 0;
        if (user.usedBytes + inFlight + size > user.quotaBytes) {
          throw new AppError('QUOTA_EXCEEDED', 'Storage quota exceeded', {
            quotaBytes: user.quotaBytes,
            usedBytes: user.usedBytes,
          });
        }
      }

      if (scope.requestId !== null) {
        const request = openRequestOf(tx, scope.requestId);
        if (request.maxTotalBytes !== null) {
          // Finalized bytes + completed files of unfinished submissions + uploads in flight.
          const stored =
            tx
              .select({ total: sql<number>`coalesce(sum(${transferFiles.sizeBytes}), 0)` })
              .from(transferFiles)
              .innerJoin(transfers, eq(transfers.id, transferFiles.transferId))
              .where(
                and(eq(transfers.uploadRequestId, request.id), eq(transfers.status, 'uploading')),
              )
              .get()?.total ?? 0;
          const flying =
            tx
              .select({ total: sql<number>`coalesce(sum(${uploads.totalSize}), 0)` })
              .from(uploads)
              .innerJoin(transfers, eq(transfers.id, uploads.transferId))
              .where(
                and(
                  eq(transfers.uploadRequestId, request.id),
                  inArray(uploads.status, ACTIVE_UPLOAD_STATUSES),
                ),
              )
              .get()?.total ?? 0;
          if (
            request.receivedBytes + Number(stored) + Number(flying) + size >
            request.maxTotalBytes
          ) {
            throw new AppError('REQUEST_SIZE_LIMIT', 'Upload request size limit exceeded', {
              maxTotalBytes: request.maxTotalBytes,
            });
          }
        }
      }

      const fileName = sanitizeFileName(metadata.filename);
      const filePath = sanitizeRelativeDir(metadata.relativePath ?? '');
      // Sending a file again replaces its failed attempt, which would block `finalize`.
      const failed = tx
        .select({ id: uploads.id })
        .from(uploads)
        .where(
          and(
            eq(uploads.transferId, metadata.transferId),
            eq(uploads.status, 'aborted'),
            eq(uploads.fileName, fileName),
            eq(uploads.path, filePath),
            eq(uploads.totalSize, size),
          ),
        )
        .get();
      if (failed) tx.delete(uploads).where(eq(uploads.id, failed.id)).run();

      tx.insert(uploads)
        .values({
          id: uploadId,
          ownerId: userId,
          transferId: metadata.transferId,
          fileName,
          path: filePath,
          totalSize: size,
          status: 'in_progress',
          createdAt: now,
          lastActivityAt: now,
          expiresAt:
            now +
            (scope.requestId === null
              ? ttlSeconds
              : Math.min(ttlSeconds, GUEST_UPLOAD_START_SECONDS)),
        })
        .run();
    });
  }

  // ---- tus server --------------------------------------------------------------------------

  const tus = new Server({
    path: TUS_BASE_PATH,
    datastore: new DiskAwareFileStore({
      directory: config.tmpUploadDir,
      expirationPeriodInMilliseconds: ttlSeconds * 1000,
    }),
    relativeLocation: true,
    namingFunction: () => randomUUID(),
    disableTerminationForFinishedUploads: true,
    // Same-origin app: no wildcard CORS header (an empty list never allows an origin).
    allowedOrigins: [],

    onIncomingRequest(req, uploadId) {
      // A creation has no row yet: `onUploadCreate` checks and inserts it.
      if (req.method === 'POST') return Promise.resolve();
      const node = expressRequest(req);
      // Validate the id (contract schema) before any DB access; invalid reads as "not found".
      if (!tusUploadParamsSchema.safeParse({ id: uploadId }).success) {
        throw new AppError('NOT_FOUND', 'Upload not found');
      }
      const row = db.select().from(uploads).where(eq(uploads.id, uploadId)).get();
      if (!row || row.status === 'aborted') throw new AppError('NOT_FOUND', 'Upload not found');
      const scope = scopeFor(node, row.transferId);
      if (!canAccess(scope, row)) throw new AppError('NOT_FOUND', 'Upload not found');
      // A revoked or expired request refuses the next chunk (but still lets a submission cancel).
      if (scope.requestId !== null && req.method !== 'DELETE') openRequestOf(db, scope.requestId);
      if (req.method === 'PATCH' || req.method === 'DELETE') {
        if (row.status !== 'in_progress') {
          throw new AppError('CONFLICT', 'The upload is already complete');
        }
      }
      if (req.method === 'PATCH') {
        const now = nowSeconds(ctx.clock);
        db.update(uploads)
          .set({
            lastActivityAt: now,
            ...(scope.requestId === null
              ? {}
              : {
                  expiresAt: Math.min(row.createdAt + ttlSeconds, now + GUEST_UPLOAD_IDLE_SECONDS),
                }),
          })
          .where(eq(uploads.id, uploadId))
          .run();
      }
      return Promise.resolve();
    },

    async onUploadCreate(req, upload) {
      const node = expressRequest(req);
      const metadata = parseMetadata(upload);
      if (upload.size === undefined) {
        throw new AppError('VALIDATION_ERROR', 'Upload-Length is required');
      }
      const scope = scopeFor(node, metadata.transferId);
      if (scope.requestId !== null) {
        const cost = anonymousUploadCost(maxFilesPerTransfer(ctx));
        assertNotLimited(
          node.res!,
          await ctx.transferLimiters.anonymousUploadCreate.consume(ctx.limitKeyOf(node), cost),
        );
      }
      uploadableDraft(db, scope, metadata.transferId);

      // Sizes first: bytes written in between then count twice, never zero times.
      const received = await receivedBytesFor(metadata.transferId);
      const room = await uploadRoom(ctx);
      registerUpload(scope, upload.id, upload.size, metadata, { room, received });
      return {};
    },

    onUploadFinish(_req, upload) {
      const now = nowSeconds(ctx.clock);
      const changed = db
        .update(uploads)
        .set({ status: 'processing', lastActivityAt: now })
        .where(and(eq(uploads.id, upload.id), eq(uploads.status, 'in_progress')))
        .run().changes;
      if (changed > 0) ctx.uploadWorker.enqueue(upload.id);
      return Promise.resolve({});
    },

    onResponseError(req, error): ResponseMapping {
      const failure = error as Partial<ResponseMapping> & Error;
      let status: number;
      let body: string;
      if (error instanceof AppError) {
        status = error.status;
        body = errorBody(req, error.code, error.message, error.details);
      } else if (
        typeof failure.status_code === 'number' &&
        (failure.status_code < 500 || failure.status_code === 501)
      ) {
        // 501: an unsupported tus extension (deferred length) is a client error for us.
        status = failure.status_code === 501 ? 400 : failure.status_code;
        const message = String(failure.body ?? '').trim() || 'Upload error';
        body = errorBody(req, codeForStatus(status), message);
      } else {
        // 5xx from tus or a bug: the log keeps the cause, the client gets a generic message.
        ctx.logger.error({ err: error, requestId: getRequestId(expressRequest(req)) }, 'tus error');
        status = 500;
        body = errorBody(req, 'INTERNAL_ERROR', 'Internal server error');
      }
      expressRequest(req).res!.locals.tusJsonError = true;
      return { status_code: status, body };
    },
  });

  // Termination: tus removed the files, now the row goes too.
  tus.on(EVENTS.POST_TERMINATE, (_req: unknown, _res: unknown, id: string) => {
    db.delete(uploads).where(eq(uploads.id, id)).run();
  });

  // ---- Express chain -----------------------------------------------------------------------

  /** A session or a submission token (validated against the transfer by the hooks). */
  const requireUploader: RequestHandler = (req, res, next) =>
    req.get(SUBMISSION_TOKEN_HEADER) !== undefined
      ? next()
      : requireAuth('session')(req, res, next);

  const requireCsrfWhenUnsafe: RequestHandler = (req, res, next) =>
    UNSAFE_METHODS.has(req.method) ? ctx.csrf.requireCsrf(req, res, next) : next();

  /**
   * `HEAD` of an upload that tus no longer has (the worker removes its files) but whose row is
   * `processing` or `completed`: answer "complete" so clients do not start it again.
   */
  const headShortcut: RequestHandler = (req, res, next) => {
    if (req.method !== 'HEAD') return next();
    const id = uploadIdOf(req);
    // An invalid id never reaches the DB: tus rejects it in `onIncomingRequest`.
    const row =
      id && tusUploadParamsSchema.safeParse({ id }).success
        ? db.select().from(uploads).where(eq(uploads.id, id)).get()
        : undefined;
    if (!row || (row.status !== 'processing' && row.status !== 'completed')) return next();
    try {
      const scope = scopeFor(req, row.transferId);
      if (!canAccess(scope, row)) return next();
      if (scope.requestId !== null) openRequestOf(db, scope.requestId);
    } catch {
      // The tus hooks raise the proper error for this request.
      return next();
    }
    res
      .status(200)
      .set({
        'Tus-Resumable': TUS_VERSION,
        'Cache-Control': 'no-store',
        'Upload-Offset': String(row.totalSize),
        'Upload-Length': String(row.totalSize),
      })
      .end();
  };

  const handleTus = (req: Request, res: Response, next: NextFunction): void => {
    declareJsonErrors(res);
    tus.handle(req, res).catch(next);
  };

  /** tus would also serve `GET`, which reads back a file that is not encrypted yet. */
  const onlyTusMethods: RequestHandler = (req, _res, next) =>
    next(TUS_METHODS.has(req.method) ? undefined : 'route');

  const router = Router();
  // Absolute paths: `handle()` reads the raw URL, so the router is mounted at the root.
  router.all(
    [TUS_BASE_PATH, `${TUS_BASE_PATH}/*splat`],
    onlyTusMethods,
    cookieParser,
    ctx.csrf.rejectCrossSite,
    ctx.sessions.loadSession,
    requireUploader,
    requireCsrfWhenUnsafe,
    headShortcut,
    handleTus,
  );
  return router;
}
