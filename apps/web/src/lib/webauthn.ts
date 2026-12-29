import type {
  CreatePasskeyRequest,
  Passkey,
  PasskeyCreateOptionsResponse,
  PasskeyLoginOptionsResponse,
  PasskeyLoginRequest,
} from '@easysend/shared';
import { nativeApp } from './native-app';

// `parseCreationOptionsFromJSON()` and `toJSON()` do the same, but Safari has them only from 18.4.

function toBytes(value: string): Uint8Array<ArrayBuffer> {
  const binary = atob(value.replaceAll('-', '+').replaceAll('_', '/'));
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

function toBase64url(value: ArrayBuffer | null): string {
  const binary = Array.from(new Uint8Array(value ?? new ArrayBuffer(0)), (byte) =>
    String.fromCharCode(byte),
  ).join('');
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
}

/** False without WebAuthn (or over plain HTTP) and in the Android app, whose web view lacks it. */
export function passkeysSupported(): boolean {
  return 'PublicKeyCredential' in window && nativeApp() === null;
}

/**
 * What went wrong in the browser: `cancelled` also when the time is over or no passkey was chosen
 * (the browser does not say which), `duplicate` when the device has one for this account already,
 * `address` when the page is not open at the public address of the instance.
 */
export type PasskeyFailure = 'cancelled' | 'duplicate' | 'address' | 'other';

export class PasskeyError extends Error {
  readonly failure: PasskeyFailure;
  constructor(failure: PasskeyFailure) {
    super(`passkey: ${failure}`);
    this.name = 'PasskeyError';
    this.failure = failure;
  }
}

const FAILURES: Partial<Record<string, PasskeyFailure>> = {
  NotAllowedError: 'cancelled',
  AbortError: 'cancelled',
  InvalidStateError: 'duplicate',
  SecurityError: 'address',
};

async function ask<R extends AuthenticatorResponse>(
  request: () => Promise<Credential | null>,
): Promise<{ credential: PublicKeyCredential; response: R }> {
  let credential: Credential | null;
  try {
    credential = await request();
  } catch (error) {
    throw new PasskeyError((error instanceof Error && FAILURES[error.name]) || 'other');
  }
  if (!credential) throw new PasskeyError('cancelled');
  const key = credential as PublicKeyCredential;
  return { credential: key, response: key.response as R };
}

/** Asks the browser for a new passkey. */
export async function createPasskeyOnDevice(
  options: PasskeyCreateOptionsResponse,
): Promise<CreatePasskeyRequest['credential']> {
  const { credential, response } = await ask<AuthenticatorAttestationResponse>(() =>
    navigator.credentials.create({
      publicKey: {
        ...options,
        challenge: toBytes(options.challenge),
        user: { ...options.user, id: toBytes(options.user.id) },
        excludeCredentials: options.excludeCredentials.map(({ id, type, transports }) => ({
          id: toBytes(id),
          type,
          ...(transports ? { transports: transports as AuthenticatorTransport[] } : {}),
        })),
      },
    }),
  );
  return {
    id: credential.id,
    rawId: toBase64url(credential.rawId),
    type: 'public-key',
    response: {
      clientDataJSON: toBase64url(response.clientDataJSON),
      attestationObject: toBase64url(response.attestationObject),
      transports: response.getTransports(),
    },
  };
}

/** Asks the browser for one of the passkeys of this site. */
export async function getPasskeyFromDevice(
  options: PasskeyLoginOptionsResponse,
): Promise<PasskeyLoginRequest> {
  const { credential, response } = await ask<AuthenticatorAssertionResponse>(() =>
    navigator.credentials.get({
      publicKey: { ...options, challenge: toBytes(options.challenge) },
    }),
  );
  return {
    id: credential.id,
    rawId: toBase64url(credential.rawId),
    type: 'public-key',
    response: {
      clientDataJSON: toBase64url(response.clientDataJSON),
      authenticatorData: toBase64url(response.authenticatorData),
      signature: toBase64url(response.signature),
      userHandle: toBase64url(response.userHandle),
    },
  };
}

/**
 * Tells the password manager that the server does not know this passkey, so that it stops offering
 * it. Only some browsers have it, and nothing depends on the outcome.
 */
export function forgetPasskeyOnDevice({
  rpId,
  credentialId,
}: Pick<Passkey, 'rpId' | 'credentialId'>) {
  const api = window.PublicKeyCredential as unknown as {
    signalUnknownCredential?: (options: { rpId: string; credentialId: string }) => Promise<void>;
  };
  void api?.signalUnknownCredential?.({ rpId, credentialId }).catch(() => undefined);
}

/** Name proposed for a passkey made on this device. */
export function deviceName(): string {
  const agent = navigator.userAgent;
  const names = ['iPhone', 'iPad', 'Android', 'Windows', 'Mac', 'Linux'];
  return names.find((name) => agent.includes(name)) ?? '';
}
