import { z } from 'zod';
import { PASSKEY_NAME_MAX_LENGTH } from '../constants.js';
import { currentPasswordSchema, idSchema, unixSecondsSchema } from './common.js';
import { totpCodeSchema } from './users.js';

// The JSON forms of WebAuthn Level 3 (`PublicKeyCredential.toJSON()`, `parse…OptionsFromJSON()`),
// with the fields the server and the page use: anything not declared here is dropped.

/** Binary value as base64url. Credential ids can take 1023 bytes, attestations a few KB. */
const base64url = (maxLength: number) =>
  z
    .string()
    .max(maxLength)
    .regex(/^[A-Za-z0-9_-]*$/);
const credentialIdSchema = base64url(1400).min(1);
const transportsSchema = z.array(z.string().max(32)).max(16);

const credentialDescriptorSchema = z.object({
  id: credentialIdSchema,
  type: z.literal('public-key'),
  transports: transportsSchema.optional(),
});

/** Password, plus the current code when two-factor authentication is on. */
export const passkeyCreateOptionsRequestSchema = z.object({
  password: currentPasswordSchema,
  code: totpCodeSchema.optional(),
});
export type PasskeyCreateOptionsRequest = z.infer<typeof passkeyCreateOptionsRequestSchema>;

/** `PublicKeyCredentialCreationOptionsJSON`. */
export const passkeyCreateOptionsResponseSchema = z.object({
  challenge: base64url(128),
  rp: z.object({ id: z.string(), name: z.string() }),
  user: z.object({ id: base64url(128), name: z.string(), displayName: z.string() }),
  pubKeyCredParams: z.array(z.object({ alg: z.number().int(), type: z.literal('public-key') })),
  timeout: z.number().int().positive(),
  attestation: z.literal('none'),
  excludeCredentials: z.array(credentialDescriptorSchema),
  authenticatorSelection: z.object({
    residentKey: z.literal('required'),
    requireResidentKey: z.literal(true),
    userVerification: z.literal('required'),
  }),
});
export type PasskeyCreateOptionsResponse = z.infer<typeof passkeyCreateOptionsResponseSchema>;

export const createPasskeyRequestSchema = z.object({
  /** Shown in the list, to tell the devices apart. */
  name: z.string().trim().min(1).max(PASSKEY_NAME_MAX_LENGTH),
  /** `RegistrationResponseJSON`. */
  credential: z.object({
    id: credentialIdSchema,
    rawId: credentialIdSchema,
    type: z.literal('public-key'),
    response: z.object({
      clientDataJSON: base64url(4096),
      attestationObject: base64url(65_536),
      transports: transportsSchema.optional(),
    }),
  }),
});
export type CreatePasskeyRequest = z.infer<typeof createPasskeyRequestSchema>;

/** `PublicKeyCredentialRequestOptionsJSON`: no `allowCredentials`, the device lists its accounts. */
export const passkeyLoginOptionsResponseSchema = z.object({
  challenge: base64url(128),
  rpId: z.string(),
  timeout: z.number().int().positive(),
  userVerification: z.literal('required'),
});
export type PasskeyLoginOptionsResponse = z.infer<typeof passkeyLoginOptionsResponseSchema>;

/** `AuthenticationResponseJSON`. */
export const passkeyLoginRequestSchema = z.object({
  id: credentialIdSchema,
  rawId: credentialIdSchema,
  type: z.literal('public-key'),
  response: z.object({
    clientDataJSON: base64url(4096),
    authenticatorData: base64url(4096),
    signature: base64url(16_384),
    userHandle: base64url(128),
  }),
});
export type PasskeyLoginRequest = z.infer<typeof passkeyLoginRequestSchema>;

export const passkeySchema = z.object({
  id: idSchema,
  name: z.string(),
  createdAt: unixSecondsSchema,
  lastUsedAt: unixSecondsSchema.nullable(),
  /** False when it was created for another address of the instance: it cannot be used any more. */
  usable: z.boolean(),
  /** To tell the password manager that the passkey was removed. */
  credentialId: z.string(),
  rpId: z.string(),
});
export type Passkey = z.infer<typeof passkeySchema>;

export const listPasskeysResponseSchema = z.object({
  /** False when the public address cannot have passkeys (missing, or an IP address). */
  available: z.boolean(),
  items: z.array(passkeySchema),
});
export type ListPasskeysResponse = z.infer<typeof listPasskeysResponseSchema>;
