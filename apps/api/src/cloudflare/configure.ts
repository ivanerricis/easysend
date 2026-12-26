import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import type { CloudflareResponse } from '@easysend/shared';
import { nowSeconds } from '../clock.js';
import type { AppContext } from '../context.js';
import { AppError } from '../http/errors.js';
import { writeFileAtomic } from '../shared-dir.js';
import { RECORD_EXISTS_CODES, createCloudflareClient, type CloudflareClient } from './client.js';

/** The web container, as seen from cloudflared inside the compose network. */
const INGRESS_SERVICE = 'http://web:8080';
const TOKEN_FILE_NAME = 'tunnel-token';

const zonesSchema = z.array(
  z.object({ id: z.string(), name: z.string().optional(), account: z.object({ id: z.string() }) }),
);
const dnsRecordsSchema = z.array(
  z.object({ id: z.string(), type: z.string(), content: z.string().optional() }),
);
const tunnelSchema = z.object({ id: z.string(), deleted_at: z.string().nullish() });
const anySchema = z.unknown();
const tokenSchema = z.string().min(1);

export interface ConfigureTunnelInput {
  domain: string;
  subdomain?: string | undefined;
  apiToken: string;
}

/** The configuration in progress, if any: two at once would overwrite each other's steps. */
let running: Promise<unknown> = Promise.resolve();

/** Configures the tunnel, after any configuration already in progress. */
export function configureTunnel(
  ctx: AppContext,
  input: ConfigureTunnelInput,
): Promise<CloudflareResponse> {
  const result = running.then(() => configure(ctx, input));
  running = result.catch(() => undefined);
  return result;
}

/**
 * Creates (or reuses) the tunnel of this instance, points its ingress to the web container,
 * creates the proxied CNAME and hands the tunnel token to cloudflared through `SHARED_DIR`.
 * The API token is used for this call only. Every step is safe to repeat after a failure; a DNS
 * conflict is detected before the tunnel is created, so it never leaves an orphan. The previous
 * hostname is served until everything else succeeded: a failure half way leaves it working.
 */
async function configure(
  ctx: AppContext,
  input: ConfigureTunnelInput,
): Promise<CloudflareResponse> {
  if (ctx.config.mode === 'local') {
    throw new AppError(
      'NOT_APPLICABLE_IN_LOCAL_MODE',
      'The tunnel can only be configured with APP_MODE=production',
    );
  }
  const domain = input.domain.toLowerCase();
  const hostname = (input.subdomain ? `${input.subdomain}.${domain}` : domain).toLowerCase();
  const client = createCloudflareClient(
    ctx.cloudflareFetch,
    input.apiToken,
    ctx.logger,
    ctx.config.cloudflareApiBase,
  );
  const stored = ctx.settings.get('tunnel');
  /** The last configuration that was completed. */
  const live = stored && stored.configuredAt > 0 ? stored : stored?.previous;

  // Zone of the domain (gives the account too).
  const zones = await client.request('GET', `/zones?name=${encodeURIComponent(domain)}`, {
    schema: zonesSchema,
    permission: 'Zone:Read',
  });
  const zone = zones.find((z) => (z.name ?? domain).toLowerCase() === domain);
  if (!zone) {
    throw new AppError('CLOUDFLARE_ZONE_NOT_FOUND', 'The domain is not managed by this account', {
      domain,
    });
  }
  const zoneId = zone.id;
  const accountId = zone.account.id;

  // DNS conflicts, checked before any tunnel is created.
  const records = await client.request(
    'GET',
    `/zones/${zoneId}/dns_records?name=${encodeURIComponent(hostname)}`,
    { schema: dnsRecordsSchema, permission: 'DNS:Edit' },
  );
  const target = (id: string) => `${id}.cfargotunnel.com`;
  const pointsTo = (r: (typeof records)[number], tunnelId: string) =>
    r.type === 'CNAME' && r.content?.toLowerCase() === target(tunnelId);
  const ownTunnels = [stored?.tunnelId, live?.tunnelId].filter((id) => id !== undefined);
  const foreign = records.find((r) => !ownTunnels.some((id) => pointsTo(r, id)));
  if (foreign) {
    throw new AppError('CLOUDFLARE_RECORD_EXISTS', 'A DNS record already exists for the hostname', {
      hostname,
      type: foreign.type,
    });
  }

  // One tunnel per instance: reuse it so the tunnel token does not change with the domain.
  let tunnelId: string | undefined;
  if (stored && stored.accountId === accountId) {
    const existing = await client.requestOrNull(
      'GET',
      `/accounts/${accountId}/cfd_tunnel/${stored.tunnelId}`,
      { schema: tunnelSchema, permission: 'Cloudflare Tunnel:Edit' },
    );
    if (existing && !existing.deleted_at) tunnelId = existing.id;
  }
  if (!tunnelId) {
    const created = await client.request('POST', `/accounts/${accountId}/cfd_tunnel`, {
      body: { name: `easysend-${randomBytes(4).toString('hex')}`, config_src: 'cloudflare' },
      schema: tunnelSchema,
      permission: 'Cloudflare Tunnel:Edit',
    });
    tunnelId = created.id;
    // Remember the new tunnel right away (`configuredAt: 0` = not finished): if a later step
    // fails, the retry reuses it instead of leaving an orphan behind.
    ctx.settings.set('tunnel', {
      hostname,
      tunnelId,
      accountId,
      zoneId,
      configuredAt: 0,
      ...(live
        ? { previous: { hostname: live.hostname, tunnelId: live.tunnelId, zoneId: live.zoneId } }
        : {}),
    });
  }

  const configurations = `/accounts/${accountId}/cfd_tunnel/${tunnelId}/configurations`;
  const serve = (hostnames: readonly string[]) =>
    client.request('PUT', configurations, {
      body: {
        config: {
          ingress: [
            ...hostnames.map((name) => ({ hostname: name, service: INGRESS_SERVICE })),
            { service: 'http_status:404' },
          ],
        },
      },
      schema: anySchema,
      permission: 'Cloudflare Tunnel:Edit',
    });
  const oldHostname =
    live && live.tunnelId === tunnelId && live.hostname.toLowerCase() !== hostname
      ? live.hostname
      : undefined;
  await serve(oldHostname === undefined ? [hostname] : [hostname, oldHostname]);

  // Before the DNS, so that a failure here does not point the hostname to a tunnel without a token.
  const tunnelToken = await client.request(
    'GET',
    `/accounts/${accountId}/cfd_tunnel/${tunnelId}/token`,
    { schema: tokenSchema, permission: 'Cloudflare Tunnel:Edit' },
  );

  // The CNAME is skipped when the correct one is already there (retry or same hostname). One that
  // points to an older tunnel of this instance is updated: a second one would be refused.
  if (!records.some((r) => pointsTo(r, tunnelId))) {
    const outdated = records[0];
    const dnsRecords = `/zones/${zoneId}/dns_records`;
    try {
      await client.request(
        outdated ? 'PATCH' : 'POST',
        outdated ? `${dnsRecords}/${outdated.id}` : dnsRecords,
        {
          body: {
            type: 'CNAME',
            name: hostname,
            content: target(tunnelId),
            proxied: true,
            comment: 'EasySend tunnel',
          },
          schema: anySchema,
          permission: 'DNS:Edit',
        },
      );
    } catch (error) {
      const codes = error instanceof AppError ? error.details?.codes : undefined;
      if (
        error instanceof AppError &&
        error.code === 'CLOUDFLARE_API_ERROR' &&
        Array.isArray(codes) &&
        codes.some((c) => RECORD_EXISTS_CODES.has(c as number))
      ) {
        throw new AppError(
          'CLOUDFLARE_RECORD_EXISTS',
          'A DNS record already exists for the hostname',
          { hostname, type: 'CNAME' },
        );
      }
      throw error;
    }
  }

  await writeFileAtomic(ctx.config.sharedDir, TOKEN_FILE_NAME, tunnelToken, 0o600);

  ctx.settings.set('tunnel', {
    hostname,
    tunnelId,
    accountId,
    zoneId,
    configuredAt: nowSeconds(ctx.clock),
  });
  const publicUrl = `https://${hostname}`;
  ctx.settings.set('public_url', publicUrl);

  const response: CloudflareResponse = { hostname, publicUrl, tunnelId };
  if (live && live.hostname.toLowerCase() !== hostname) {
    response.previousHostname = live.hostname;
    response.previousRecord = await removeOldRecord(ctx, client, live);
  }
  if (oldHostname !== undefined) {
    // Best effort: a hostname without a DNS record is never asked for.
    await serve([hostname]).catch(() => {
      ctx.logger.warn({ hostname: oldHostname }, 'the tunnel still accepts the previous hostname');
    });
  }
  return response;
}

/**
 * Best-effort cleanup after a domain change: deletes the CNAME of the previous hostname, but only
 * a CNAME that points to our own tunnel. Any failure (permissions on the old zone, network, ...)
 * is logged without secrets and reported, never thrown: the new configuration already succeeded.
 */
async function removeOldRecord(
  ctx: AppContext,
  client: CloudflareClient,
  old: { hostname: string; tunnelId: string; zoneId: string },
): Promise<NonNullable<CloudflareResponse['previousRecord']>> {
  try {
    const records = await client.request(
      'GET',
      `/zones/${old.zoneId}/dns_records?name=${encodeURIComponent(old.hostname)}`,
      { schema: dnsRecordsSchema, permission: 'DNS:Edit' },
    );
    const content = `${old.tunnelId}.cfargotunnel.com`.toLowerCase();
    const ours = records.filter((r) => r.type === 'CNAME' && r.content?.toLowerCase() === content);
    if (ours.length === 0) return 'not_found';
    for (const record of ours) {
      await client.requestOrNull('DELETE', `/zones/${old.zoneId}/dns_records/${record.id}`, {
        schema: anySchema,
        permission: 'DNS:Edit',
      });
    }
    return 'removed';
  } catch (error) {
    ctx.logger.warn(
      { hostname: old.hostname, code: error instanceof AppError ? error.code : 'unknown' },
      'could not remove the DNS record of the previous hostname',
    );
    return 'failed';
  }
}
