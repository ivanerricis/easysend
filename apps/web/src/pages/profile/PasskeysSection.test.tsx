import type { Passkey, PasskeyCreateOptionsResponse } from '@easysend/shared';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { makeUser, renderWithProviders, type RenderOptions } from '@/test/render';
import { emulateWebauthn } from '@/test/webauthn';
import { PasskeysSection } from './PasskeysSection';

const passkey: Passkey = {
  id: 'p1',
  name: 'Phone',
  createdAt: 1_760_000_000,
  lastUsedAt: null,
  usable: true,
  credentialId: 'Y3JlZA',
  rpId: 'send.example.com',
};
const options: PasskeyCreateOptionsResponse = {
  challenge: 'Y2hhbGxlbmdl',
  rp: { id: 'send.example.com', name: 'EasySend' },
  user: { id: 'dXNlci0x', name: 'ada@example.com', displayName: 'Ada' },
  pubKeyCredParams: [{ alg: -7, type: 'public-key' }],
  timeout: 300_000,
  attestation: 'none',
  excludeCredentials: [{ id: 'b2xk', type: 'public-key', transports: ['internal'] }],
  authenticatorSelection: {
    residentKey: 'required',
    requireResidentKey: true,
    userVerification: 'required',
  },
};

function renderSection(
  items: Passkey[],
  routes: NonNullable<RenderOptions['routes']> = {},
  totp = false,
) {
  return renderWithProviders(<PasskeysSection />, {
    session: makeUser({ totpEnabled: totp }),
    routes: { 'GET /api/me/passkeys': () => ({ available: true, items: [...items] }), ...routes },
  });
}

describe('PasskeysSection', () => {
  it('adds a passkey; the device can be asked again without the password', async () => {
    const { create } = emulateWebauthn(['NotAllowedError']);
    const items: Passkey[] = [];
    const { api } = renderSection(items, {
      'POST /api/me/passkeys/options': options,
      'POST /api/me/passkeys': () => {
        items.push(passkey);
        return passkey;
      },
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Add a passkey' }));
    await waitFor(() => expect(screen.getByLabelText(/^Name/)).toHaveFocus());
    fireEvent.change(screen.getByLabelText(/^Name/), { target: { value: ' Phone ' } });
    fireEvent.change(screen.getByLabelText(/^Your password/), { target: { value: 'secret' } });
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByText(/passkey was not created/)).toBeInTheDocument();
    expect(screen.queryByLabelText(/^Your password/)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('Phone')).toBeInTheDocument();
    expect(create).toHaveBeenCalledTimes(2);
    expect(api.callsTo('POST /api/me/passkeys/options').map((call) => call.body)).toEqual([
      { password: 'secret' },
    ]);
    expect(api.callsTo('POST /api/me/passkeys')[0]?.body).toEqual({
      name: 'Phone',
      credential: {
        id: 'Y3JlZA',
        rawId: 'Y3JlZA',
        type: 'public-key',
        response: {
          clientDataJSON: 'Y2xpZW50',
          attestationObject: 'YXR0ZXN0YXRpb24',
          transports: ['internal'],
        },
      },
    });
  });

  it('asks for the code too when 2FA is on', async () => {
    emulateWebauthn();
    const { api } = renderSection([], {}, true);
    fireEvent.click(await screen.findByRole('button', { name: 'Add a passkey' }));
    fireEvent.change(screen.getByLabelText(/^Name/), { target: { value: 'Phone' } });
    fireEvent.change(screen.getByLabelText(/^Your password/), { target: { value: 'secret' } });
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect((await screen.findAllByText('Enter the 6-digit code.')).length).toBeGreaterThan(0);
    expect(api.callsTo('POST /api/me/passkeys/options')).toHaveLength(0);
  });

  it('removes a passkey and tells the password manager', async () => {
    const { signalUnknownCredential } = emulateWebauthn();
    const old = { ...passkey, id: 'p2', name: 'Old', usable: false, rpId: 'old.example' };
    const items = [passkey, old];
    renderSection(items, {
      'DELETE /api/me/passkeys/p1': () => {
        items.shift();
        return null;
      },
    });
    expect(await screen.findByText(/Created for old\.example/)).toBeInTheDocument();
    const remove = screen.getByRole('button', { name: 'Remove the passkey Phone' });
    fireEvent.click(remove);
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(remove).toHaveFocus());
    fireEvent.click(remove);
    fireEvent.click(await screen.findByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(screen.queryByText('Phone')).not.toBeInTheDocument());
    await waitFor(() => expect(document.body).not.toHaveFocus());
    expect(signalUnknownCredential).toHaveBeenCalledWith({
      rpId: 'send.example.com',
      credentialId: 'Y3JlZA',
    });
  });

  it('explains why none can be added', async () => {
    renderSection([]);
    expect(await screen.findByText(/recent browser at its public address/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add a passkey' })).not.toBeInTheDocument();
  });
});
