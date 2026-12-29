import type { PasskeyCreateOptionsResponse, PasskeyLoginOptionsResponse } from '@easysend/shared';
import { describe, expect, it } from 'vitest';
import { emulateApp } from '@/test/native-app';
import {
  createPasskeyOnDevice,
  deviceName,
  forgetPasskeyOnDevice,
  getPasskeyFromDevice,
  passkeysSupported,
} from './webauthn';

const login: PasskeyLoginOptionsResponse = {
  challenge: 'YQ',
  rpId: 'localhost',
  timeout: 1000,
  userVerification: 'required',
};
const answer = {
  id: 'aWQ',
  rawId: 'aWQ',
  type: 'public-key',
  response: { clientDataJSON: 'YQ', authenticatorData: 'YQ', signature: 'YQ', userHandle: 'dQ' },
};

describe('passkeys of the Android app', () => {
  it('asks the app and gives back its answer', async () => {
    const app = emulateApp({ version: '0.11.0' });
    expect(passkeysSupported()).toBe(true);
    const result = getPasskeyFromDevice(login);
    const [sent] = app.sentOf('passkeyGet');
    expect(sent!.options).toEqual(login);
    app.emit({ type: 'passkey', request: 'another', error: 'other' });
    app.emit({ type: 'passkey', request: sent!.request, credential: answer });
    expect(await result).toEqual(answer);
  });

  it('tells why there is none', async () => {
    const app = emulateApp({ version: '0.11.0' });
    for (const [error, failure] of [
      ['none', 'none'],
      ['cancelled', 'cancelled'],
      ['something-new', 'other'],
    ]) {
      const result = createPasskeyOnDevice({} as PasskeyCreateOptionsResponse);
      app.emit({ type: 'passkey', request: app.sentOf('passkeyCreate').at(-1)!.request, error });
      await expect(result).rejects.toMatchObject({ failure });
    }
    const malformed = getPasskeyFromDevice(login);
    const { request } = app.sentOf('passkeyGet')[0]!;
    app.emit({ type: 'passkey', request, credential: { id: 'aWQ' } });
    await expect(malformed).rejects.toMatchObject({ failure: 'other' });
  });

  it('forgets a removed one, and says where it is', () => {
    const app = emulateApp({ version: '0.11.0' });
    forgetPasskeyOnDevice({ rpId: 'localhost', credentialId: 'aWQ' });
    expect(app.sentOf('passkeyForget')).toEqual([{ type: 'passkeyForget', credentialId: 'aWQ' }]);
    expect(deviceName()).toBe('EasySend (Android)');
  });

  it('is not there in an older app', () => {
    emulateApp({ version: '0.10.0' });
    expect(passkeysSupported()).toBe(false);
  });
});
