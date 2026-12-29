import { fireEvent, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { emulateApp } from '@/test/native-app';
import { apiError, makeUser, renderApp } from '@/test/render';
import { emulateWebauthn } from '@/test/webauthn';

const options = {
  challenge: 'Y2hhbGxlbmdl',
  rpId: 'localhost',
  timeout: 300_000,
  userVerification: 'required',
};
const csrfToken = 'csrf-token-after-login';

async function pressPasskey() {
  fireEvent.click(await screen.findByRole('button', { name: 'Sign in with a passkey' }));
}

describe('login with a passkey', () => {
  it('signs in without email, password or code', async () => {
    const { get } = emulateWebauthn();
    const { router, api } = renderApp({
      route: '/login?returnTo=%2Ftransfers',
      routes: {
        'POST /api/auth/passkey/options': options,
        'POST /api/auth/passkey/login': { user: makeUser(), csrfToken },
      },
    });
    await pressPasskey();
    await waitFor(() => expect(router.state.location.pathname).toBe('/transfers'));
    const [request] = get.mock.calls[0] as unknown as [CredentialRequestOptions];
    expect(new TextDecoder().decode(request.publicKey!.challenge as Uint8Array)).toBe('challenge');
    expect(api.callsTo('POST /api/auth/passkey/login')[0]?.body).toEqual({
      id: 'Y3JlZA',
      rawId: 'Y3JlZA',
      type: 'public-key',
      response: {
        clientDataJSON: 'Y2xpZW50',
        authenticatorData: 'ZGF0YQ',
        signature: 'c2lnbg',
        userHandle: 'dXNlci0x',
      },
    });
  });

  it('says nothing when the person closes the request, and explains the other failures', async () => {
    emulateWebauthn(['NotAllowedError', 'SecurityError']);
    const { api } = renderApp({
      route: '/login',
      routes: {
        'POST /api/auth/passkey/options': options,
        'POST /api/auth/passkey/login': apiError(401, 'PASSKEY_INVALID'),
      },
    });
    await pressPasskey();
    await screen.findByRole('button', { name: 'Sign in with a passkey' });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    await pressPasskey();
    expect(await screen.findByText(/only work at the public address/)).toBeInTheDocument();
    expect(api.callsTo('POST /api/auth/passkey/login')).toHaveLength(0);
    await pressPasskey();
    expect(await screen.findByText(/The passkey was not accepted/)).toBeInTheDocument();
  });

  it('is hidden without WebAuthn and in the Android app', async () => {
    const first = renderApp({ route: '/login' });
    await screen.findByRole('button', { name: 'Sign in' });
    expect(screen.queryByRole('button', { name: /passkey/ })).not.toBeInTheDocument();
    first.unmount();
    emulateWebauthn();
    emulateApp();
    renderApp({ route: '/login' });
    await screen.findByRole('button', { name: 'Sign in' });
    expect(screen.queryByRole('button', { name: /passkey/ })).not.toBeInTheDocument();
  });
});
