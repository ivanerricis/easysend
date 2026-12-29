import type {
  ChangePasswordRequest,
  ConfigResponse,
  CreatePasskeyRequest,
  ListPasskeysResponse,
  MeResponse,
  Passkey,
  PasskeyCreateOptionsRequest,
  PasskeyCreateOptionsResponse,
  ReauthRequest,
  RecentRecipientsResponse,
  RecoveryCodesResponse,
  TwoFactorEnableRequest,
  TwoFactorSetupRequest,
  TwoFactorSetupResponse,
  UpdateMeRequest,
} from '@easysend/shared';
import { createApi } from './endpoint';

const api = createApi([
  'me.get',
  'me.update',
  'me.password',
  'me.2faSetup',
  'me.2faEnable',
  'me.2faDisable',
  'me.recoveryCodes',
  'me.passkeys',
  'me.passkeyOptions',
  'me.createPasskey',
  'me.deletePasskey',
  'me.recipients',
  'me.forgetRecipient',
  'me.config',
] as const);

export const USED_ENDPOINTS = api.ids;

/** Current user with storage usage and quota. */
export function getMe(): Promise<MeResponse> {
  return api.call('me.get');
}

export function updateMe(body: UpdateMeRequest): Promise<MeResponse> {
  return api.call('me.update', { body });
}

/** Changes the password. Other sessions are revoked, the current one is rotated. */
export function changePassword(body: ChangePasswordRequest): Promise<void> {
  return api.call('me.password', { body });
}

/** Starts the enrolment; needs the password of the logged-in user. */
export function start2faSetup(body: TwoFactorSetupRequest): Promise<TwoFactorSetupResponse> {
  return api.call('me.2faSetup', { body });
}

/** Confirms the TOTP code and returns the recovery codes (shown once). */
export function enable2fa(body: TwoFactorEnableRequest): Promise<RecoveryCodesResponse> {
  return api.call('me.2faEnable', { body });
}

export function disable2fa(body: ReauthRequest): Promise<void> {
  return api.call('me.2faDisable', { body });
}

/** Regenerates the recovery codes (the old ones stop working). */
export function regenerateRecoveryCodes(body: ReauthRequest): Promise<RecoveryCodesResponse> {
  return api.call('me.recoveryCodes', { body });
}

export function getPasskeys(): Promise<ListPasskeysResponse> {
  return api.call('me.passkeys');
}

/** Password (and code) accepted: the options to create the passkey on the device. */
export function startPasskey(
  body: PasskeyCreateOptionsRequest,
): Promise<PasskeyCreateOptionsResponse> {
  return api.call('me.passkeyOptions', { body });
}

export function createPasskey(body: CreatePasskeyRequest): Promise<Passkey> {
  return api.call('me.createPasskey', { body });
}

export function deletePasskey(id: string): Promise<void> {
  return api.call('me.deletePasskey', { params: { id } });
}

/** Addresses the user sent files to, most recent first. */
export function getRecentRecipients(): Promise<RecentRecipientsResponse> {
  return api.call('me.recipients');
}

export function forgetRecipient(email: string): Promise<void> {
  return api.call('me.forgetRecipient', { body: { email } });
}

/** Upload limits, chunk size and expiry options. */
export function getConfig(): Promise<ConfigResponse> {
  return api.call('me.config');
}
