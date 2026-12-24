import { isIP } from 'node:net';
import type { Request } from 'express';
import type { AppConfig } from '../config.js';
import { hmacBase64url } from '../crypto/hash.js';

export type ClientIpResolver = (req: Request) => string;

/**
 * Client address of a request.
 * - local: always `req.ip`.
 * - production: the `CF-Connecting-IP` header (set by Cloudflare), but only when it is a valid
 *   address and the request crossed the whole trusted proxy chain (`req.ips` holds one entry per
 *   trusted hop). Otherwise `req.ip`, so a client talking to the stack directly cannot choose
 *   its own address.
 */
export function createClientIpResolver(
  config: Pick<AppConfig, 'mode' | 'trustProxy'>,
): ClientIpResolver {
  return (req) => {
    const fallback = req.ip ?? req.socket.remoteAddress ?? 'unknown';
    if (config.mode !== 'production') return fallback;
    const header = req.headers['cf-connecting-ip'];
    if (typeof header !== 'string') return fallback;
    const candidate = header.trim();
    if (isIP(candidate) === 0) return fallback;
    return req.ips.length >= config.trustProxy ? candidate : fallback;
  };
}

/**
 * Address to count attempts by: the /64 network of an IPv6 address, since one connection owns all of
 * it and could use a new address for every attempt; an IPv4 address (also IPv4-mapped) as it is.
 */
export function ipNetwork(ip: string): string {
  const address = ip.split('%', 1)[0] ?? ip;
  if (isIP(address) !== 6) return ip;
  // The URL parser gives the canonical form: lowercase hex groups, a mapped IPv4 as two of them.
  const canonical = new URL(`http://[${address}]`).hostname.slice(1, -1);
  const [head = '', tail] = canonical.split('::');
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const zeros = tail === undefined ? 0 : 8 - left.length - right.length;
  const groups = [...left, ...Array<string>(zeros).fill('0'), ...right];
  if (groups.slice(0, 5).every((group) => group === '0') && groups[5] === 'ffff') {
    const [high = 0, low = 0] = groups.slice(6).map((group) => parseInt(group, 16));
    return [high >> 8, high & 255, low >> 8, low & 255].join('.');
  }
  return `${groups.slice(0, 4).join(':')}::/64`;
}

/** IPs reach the logs and the database only as this keyed hash. */
export function ipHash(key: Uint8Array, ip: string): string {
  return hmacBase64url(key, ip);
}
