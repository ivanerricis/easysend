import { vi } from 'vitest';

const bytes = (text: string) => new TextEncoder().encode(text).buffer;
const named = (name: string) => Object.assign(new Error(name), { name });

/** A browser with WebAuthn, which jsdom lacks. `fail` holds the names of the next errors. */
export function emulateWebauthn(fail: string[] = []) {
  const answer = (credential: object) => () => {
    const error = fail.shift();
    return error ? Promise.reject(named(error)) : Promise.resolve(credential);
  };
  const base = { id: 'Y3JlZA', rawId: bytes('cred'), type: 'public-key' };
  const create = vi.fn(
    answer({
      ...base,
      response: {
        clientDataJSON: bytes('client'),
        attestationObject: bytes('attestation'),
        getTransports: () => ['internal'],
      },
    }),
  );
  const get = vi.fn(
    answer({
      ...base,
      response: {
        clientDataJSON: bytes('client'),
        authenticatorData: bytes('data'),
        signature: bytes('sign'),
        userHandle: bytes('user-1'),
      },
    }),
  );
  const signalUnknownCredential = vi.fn(() => Promise.resolve());
  vi.stubGlobal('PublicKeyCredential', { signalUnknownCredential });
  Object.defineProperty(navigator, 'credentials', { configurable: true, value: { create, get } });
  return { create, get, signalUnknownCredential };
}
