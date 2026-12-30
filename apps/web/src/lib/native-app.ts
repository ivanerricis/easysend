/**
 * The bridge with the Android app, which shows these pages in a WebView and injects `easysendApp`
 * before any script runs. The contract is `apps/android/PROTOCOL.md`; in a browser there is no app.
 */
import {
  errorCodeSchema,
  finalizeSubmissionResponseSchema,
  transferDetailSchema,
} from '@easysend/shared';
import { z } from 'zod';
import { ApiError } from '@/lib/api/client';

interface AppBridge {
  postMessage: (message: string) => void;
  addEventListener: (type: 'message', listener: (event: { data: unknown }) => void) => void;
  removeEventListener: (type: 'message', listener: (event: { data: unknown }) => void) => void;
}

declare global {
  var easysendApp: AppBridge | undefined;
}

/** The app may write a missing value as null or leave it out. */
const optional = <T extends z.ZodType>(schema: T) =>
  schema.nullish().transform((value) => value ?? undefined);

/** Keeps the valid items: one bad item must not lose the others. */
const listOf = <T>(schema: z.ZodType<T>) =>
  z.array(z.unknown()).transform((items) =>
    items.flatMap((item) => {
      const parsed = schema.safeParse(item);
      return parsed.success ? [parsed.data] : [];
    }),
  );

const count = z.number().int().nonnegative();

const appFileSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  size: count,
  type: z.string(),
  lastModified: z.number(),
  path: z.string(),
});

const appErrorSchema = z.object({
  status: z.number(),
  // A code this page does not know must still stop the upload on screen.
  code: errorCodeSchema.catch('INTERNAL_ERROR'),
  message: z.string(),
  requestId: optional(z.string()),
  details: optional(z.record(z.string(), z.unknown())),
});

const phaseSchema = z.enum([
  'idle',
  'creating',
  'uploading',
  'paused',
  'processing',
  'finalizing',
  'done',
  'error',
]);

const flag = z
  .boolean()
  .nullish()
  .transform((value) => value === true);

const runnerEventSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('phase'), phase: phaseSchema }),
  z.object({ type: z.literal('transfer'), transferId: z.string().min(1) }),
  z.object({
    type: z.literal('files'),
    // Not `listOf`: the other events refer to the files by index.
    files: z.array(
      z.object({
        name: z.string(),
        size: count,
        path: z.string(),
        uploaded: flag,
        needsPick: flag,
      }),
    ),
  }),
  z.object({
    type: z.literal('fileStatus'),
    index: count,
    status: z.enum(['queued', 'uploading', 'uploaded', 'ready', 'error']),
  }),
  z.object({ type: z.literal('progress'), index: count, sent: count, speed: z.number() }),
  z.object({
    type: z.literal('done'),
    result: z.union([transferDetailSchema, finalizeSubmissionResponseSchema]),
  }),
  z.object({ type: z.literal('error'), error: appErrorSchema, index: optional(count) }),
  z.object({ type: z.literal('reset') }),
]);

/** `request`: the upload request the current upload is for, null for a transfer of the account. */
const busySchema = z.object({ request: optional(z.string()).transform((value) => value ?? null) });

/** Why the app has no passkey to answer with. */
const passkeyErrorSchema = z
  .enum(['cancelled', 'duplicate', 'address', 'none', 'unavailable', 'other'])
  .catch('other');

const updateStateSchema = z
  .enum([
    'downloading',
    'confirming',
    'cancelled',
    'busy',
    'permission',
    'current',
    'network',
    'failed',
  ])
  .catch('failed');

const appMessageSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('state'),
    v: z.literal(1),
    events: listOf(runnerEventSchema),
    shared: listOf(appFileSchema),
    busy: optional(busySchema),
  }),
  z.object({ type: z.literal('event'), event: runnerEventSchema }),
  z.object({
    type: z.literal('picked'),
    request: z.string(),
    files: listOf(appFileSchema),
    unreadable: z.array(z.string()),
  }),
  z.object({ type: z.literal('shared'), files: listOf(appFileSchema) }),
  z.object({
    type: z.literal('passkey'),
    request: z.string(),
    credential: optional(z.unknown()),
    error: optional(passkeyErrorSchema),
  }),
  z.object({ type: z.literal('wifi'), enabled: z.boolean(), waiting: z.boolean() }),
  z.object({ type: z.literal('update'), state: updateStateSchema }),
  z.object({ type: z.literal('lock'), available: z.boolean(), enabled: z.boolean() }),
]);

export type AppFile = z.infer<typeof appFileSchema>;
export type AppError = z.infer<typeof appErrorSchema>;
export type AppMessage = z.infer<typeof appMessageSchema>;
export type AppRunnerEvent = z.infer<typeof runnerEventSchema>;
export type AppBusy = z.infer<typeof busySchema>;
export type AppLockState = Pick<Extract<AppMessage, { type: 'lock' }>, 'available' | 'enabled'>;
/** `waiting`: the network is metered, so an upload would wait. */
export type AppWifiState = Pick<Extract<AppMessage, { type: 'wifi' }>, 'enabled' | 'waiting'>;
export type AppUpdateState = z.infer<typeof updateStateSchema>;
export type PickKind = 'files' | 'folder';

export type PageMessage =
  | { type: 'hello'; v: 1; user: string }
  | { type: 'hello'; v: 2; request: string }
  | { type: 'bye' | 'pause' | 'resume' | 'cancel' | 'dismiss' | 'logout' | 'changeServer' }
  | { type: 'pick'; request: string; kind: PickKind }
  | { type: 'start'; create: unknown; files: string[]; chunkSize: number }
  | {
      type: 'start';
      submission: { request: string; body: unknown };
      files: string[];
      chunkSize: number;
    }
  | { type: 'retry'; files?: string[] | undefined }
  | { type: 'share'; url: string; title?: string | undefined }
  | { type: 'saveText'; name: string; text: string }
  | { type: 'passkeyCreate'; request: string; options: unknown }
  | { type: 'passkeyGet'; request: string; options: unknown }
  | { type: 'passkeyForget'; credentialId: string }
  | { type: 'lock' | 'wifi'; enable?: boolean }
  | { type: 'update' }
  | { type: 'theme'; background: string; dark: boolean };

/** The message the app sent, or null when it is malformed or unknown. */
export function parseAppMessage(data: unknown): AppMessage | null {
  if (typeof data !== 'string') return null;
  let json: unknown;
  try {
    json = JSON.parse(data);
  } catch {
    return null;
  }
  const parsed = appMessageSchema.safeParse(json);
  return parsed.success ? parsed.data : null;
}

export function toApiError({ status, code, message, requestId, details }: AppError): ApiError {
  return new ApiError({ status, code, message, requestId, details });
}

/**
 * A file of the phone: the page knows its name and size only. It is a `File` with an empty body, so
 * that selection, limits and matching work as usual; its content must never be read.
 */
export class NativeFile extends File {
  /** Given by the app, opaque. */
  readonly nativeId: string;

  constructor({ id, name, size, type, lastModified }: AppFile) {
    super([], name, { type, lastModified });
    this.nativeId = id;
    Object.defineProperty(this, 'size', { value: size });
  }
}

export interface NativeApp {
  send: (message: PageMessage) => void;
  /** Calls `listener` for every valid message, until the returned function is called. */
  subscribe: (listener: (message: AppMessage) => void) => () => void;
  /** Opens the system picker. */
  pick: (kind: PickKind) => Promise<{ files: AppFile[]; unreadable: string[] }>;
  /** Asks for a passkey of this phone, with the options of WebAuthn in their JSON form. */
  passkey: (
    type: 'passkeyCreate' | 'passkeyGet',
    options: unknown,
  ) => Promise<Extract<AppMessage, { type: 'passkey' }>>;
}

let requests = 0;
// Not `randomUUID`: a server can be reached over plain HTTP. The time tells reloads apart.
const nextRequest = () => `${Date.now()}-${(requests += 1)}`;

/** The app that shows this page, or null in a browser. */
export function nativeApp(): NativeApp | null {
  const bridge = globalThis.easysendApp;
  if (!bridge) return null;

  const send: NativeApp['send'] = (message) => bridge.postMessage(JSON.stringify(message));
  const subscribe: NativeApp['subscribe'] = (listener) => {
    const handler = (event: { data: unknown }) => {
      const message = parseAppMessage(event.data);
      if (message) listener(message);
    };
    bridge.addEventListener('message', handler);
    return () => bridge.removeEventListener('message', handler);
  };
  const pick: NativeApp['pick'] = (kind) =>
    new Promise((resolve) => {
      const request = nextRequest();
      const unsubscribe = subscribe((message) => {
        if (message.type !== 'picked' || message.request !== request) return;
        unsubscribe();
        resolve({ files: message.files, unreadable: message.unreadable });
      });
      send({ type: 'pick', request, kind });
    });
  const passkey: NativeApp['passkey'] = (type, options) =>
    new Promise((resolve) => {
      const request = nextRequest();
      const unsubscribe = subscribe((message) => {
        if (message.type !== 'passkey' || message.request !== request) return;
        unsubscribe();
        resolve(message);
      });
      send({ type, request, options });
    });
  return { send, subscribe, pick, passkey };
}

/**
 * The last version whose Android app differs from the one before: older apps are told to update.
 * Raise it to the next release together with every change to the app that people should get.
 */
export const APP_CHANGED_IN = '0.12.0';
export const APP_DOWNLOAD_URL = 'https://github.com/ivanerricis/easysend/releases/latest';

/** Version of the app that shows this page. 0.9.0 was the only one that did not say it. */
function appVersion(): string | undefined {
  return /\bEasySendApp\/(\d+\.\d+\.\d+)/.exec(navigator.userAgent)?.[1];
}

/** The app, when it can also send the files of an upload request: every one that says its version. */
export function nativeAppForRequests(): NativeApp | null {
  return appVersion() ? nativeApp() : null;
}

const olderThan = (version: string) =>
  (appVersion() ?? '0.9.0').localeCompare(version, 'en', { numeric: true }) < 0;

/** The app, unless it is older than `version`, which brought what the caller needs. */
export function nativeAppSince(version: string): NativeApp | null {
  return olderThan(version) ? null : nativeApp();
}

/** The app, when it has its own passkeys and can lock itself. */
export const nativeAppForPasskeys = () => nativeAppSince('0.11.0');

/** True inside an app older than `APP_CHANGED_IN`. */
export function appUpdateAvailable(): boolean {
  return nativeApp() !== null && olderThan(APP_CHANGED_IN);
}

/** The page background as `#rrggbb`, or null when it cannot be read. */
function pageBackground(): string | null {
  const color = getComputedStyle(document.body).backgroundColor;
  if (!color) return null;
  // Painted on a pixel: the computed value can be `oklch()`, which only the browser can convert.
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1;
  const context = canvas.getContext('2d');
  if (!context) return null;
  context.fillStyle = color;
  context.fillRect(0, 0, 1, 1);
  const [red = 0, green = 0, blue = 0, alpha = 0] = context.getImageData(0, 0, 1, 1).data;
  if (alpha === 0) return null;
  return `#${[red, green, blue].map((part) => part.toString(16).padStart(2, '0')).join('')}`;
}

/** Colours the system bars of the app like the page. */
export function sendTheme(dark: boolean): void {
  const app = nativeApp();
  if (!app) return;
  const background = pageBackground();
  if (background) app.send({ type: 'theme', background, dark });
}
