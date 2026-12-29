import { createHash, generateKeyPairSync, randomBytes, sign, type KeyObject } from 'node:crypto';
import type {
  PasskeyCreateOptionsResponse,
  PasskeyLoginOptionsResponse,
  PasskeyLoginRequest,
} from '@easysend/shared';

const sha256 = (data: Buffer | string) => createHash('sha256').update(data).digest();
const b64 = (data: Buffer | string) => Buffer.from(data).toString('base64url');

/** What a wrong or hostile browser or device could answer. */
export interface PasskeyTampering {
  origin?: string;
  rpId?: string;
  /** False: the device did not ask for the fingerprint, face or PIN. */
  userVerified?: boolean;
  counter?: number;
}

/** An authenticator in software (ES256, no attestation), as a browser would drive it. */
export class SoftwarePasskey {
  readonly id = randomBytes(32);
  readonly publicKey: KeyObject;
  private readonly privateKey: KeyObject;
  userHandle = '';

  readonly origin: string;

  constructor(origin = 'http://localhost:8080') {
    this.origin = origin;
    const pair = generateKeyPairSync('ec', { namedCurve: 'P-256' });
    this.publicKey = pair.publicKey;
    this.privateKey = pair.privateKey;
  }

  private clientData(type: string, challenge: string, tampering: PasskeyTampering): Buffer {
    const origin = tampering.origin ?? this.origin;
    return Buffer.from(JSON.stringify({ type, challenge, origin, crossOrigin: false }));
  }

  /** `flags`: user present, user verified, attested credential data. */
  private authData(rpId: string, attested: Buffer, tampering: PasskeyTampering): Buffer {
    const flags =
      0x01 | (tampering.userVerified === false ? 0 : 0x04) | (attested.length > 0 ? 0x40 : 0);
    const counter = Buffer.alloc(4);
    counter.writeUInt32BE(tampering.counter ?? 0);
    return Buffer.concat([sha256(tampering.rpId ?? rpId), Buffer.from([flags]), counter, attested]);
  }

  /** `navigator.credentials.create()`. */
  create(options: PasskeyCreateOptionsResponse, tampering: PasskeyTampering = {}) {
    this.userHandle = options.user.id;
    const { x, y } = this.publicKey.export({ format: 'jwk' });
    const cose = Buffer.concat([
      Buffer.from([0xa5, 0x01, 0x02, 0x03, 0x26, 0x20, 0x01, 0x21, 0x58, 0x20]),
      Buffer.from(x!, 'base64url'),
      Buffer.from([0x22, 0x58, 0x20]),
      Buffer.from(y!, 'base64url'),
    ]);
    const attested = Buffer.concat([
      Buffer.alloc(16),
      Buffer.from([0, this.id.length]),
      this.id,
      cose,
    ]);
    const authData = this.authData(options.rp.id, attested, tampering);
    const attestation = Buffer.concat([
      Buffer.from([0xa3, 0x63]),
      Buffer.from('fmt'),
      Buffer.from([0x64]),
      Buffer.from('none'),
      Buffer.from([0x67]),
      Buffer.from('attStmt'),
      Buffer.from([0xa0, 0x68]),
      Buffer.from('authData'),
      Buffer.from([0x59, authData.length >> 8, authData.length & 0xff]),
      authData,
    ]);
    return {
      id: b64(this.id),
      rawId: b64(this.id),
      type: 'public-key' as const,
      response: {
        clientDataJSON: b64(this.clientData('webauthn.create', options.challenge, tampering)),
        attestationObject: b64(attestation),
        transports: ['internal'],
      },
    };
  }

  /** `navigator.credentials.get()`. */
  get(options: PasskeyLoginOptionsResponse, tampering: PasskeyTampering = {}): PasskeyLoginRequest {
    const clientData = this.clientData('webauthn.get', options.challenge, tampering);
    const authData = this.authData(options.rpId, Buffer.alloc(0), tampering);
    const signed = Buffer.concat([authData, sha256(clientData)]);
    return {
      id: b64(this.id),
      rawId: b64(this.id),
      type: 'public-key',
      response: {
        clientDataJSON: b64(clientData),
        authenticatorData: b64(authData),
        signature: b64(sign('sha256', signed, this.privateKey)),
        userHandle: this.userHandle,
      },
    };
  }
}
