import dns from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import zlib from 'node:zlib';

const ALLOWED_PROTOCOLS = new Set(['https:', 'http:']);
const REDIRECT_STATUS_CODES = new Set([301, 302, 303, 307, 308]);
const DEFAULT_DNS_TIMEOUT_MS = 5000;

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number, message: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeoutPromise = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error(message)), timeoutMs);
  });
  try {
    return await Promise.race([promise, timeoutPromise]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export interface DnsRecord {
  address: string;
  family: number;
}

export type DnsResolverFn = (hostname: string) => Promise<DnsRecord[]>;

export interface ResolvedOutboundTarget {
  url: URL;
  hostname: string;
  address: string;
  family: 4 | 6;
}

function stripIpv6Brackets(hostname: string): string {
  const trimmed = hostname.trim();
  if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

function isPrivateOrReservedIpv4(ip: string): boolean {
  const parts = ip.split('.').map((n) => Number(n));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b, c] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT 100.64.0.0/10
  if (a === 169 && b === 254) return true; // link-local / cloud metadata 169.254.0.0/16
  if (a === 172 && b >= 16 && b <= 31) return true; // RFC1918
  if (a === 192 && b === 0 && c === 0) return true; // IETF protocol assignments
  if (a === 192 && b === 0 && c === 2) return true; // TEST-NET-1
  if (a === 192 && b === 168) return true; // RFC1918
  if (a === 198 && (b === 18 || b === 19)) return true; // benchmarking 198.18.0.0/15
  if (a === 198 && b === 51 && c === 100) return true; // TEST-NET-2
  if (a === 203 && b === 0 && c === 113) return true; // TEST-NET-3
  if (a >= 224) return true; // multicast / reserved
  return false;
}

function expandIpv6ToHextets(ip: string): number[] | null {
  const normalized = ip.toLowerCase().split('%')[0];
  let work = normalized;

  // Handle trailing dotted-quad IPv4 (e.g., ::ffff:127.0.0.1)
  const lastColon = work.lastIndexOf(':');
  if (lastColon !== -1 && work.includes('.')) {
    const ipv4Part = work.slice(lastColon + 1);
    if (!net.isIPv4(ipv4Part)) return null;
    const octets = ipv4Part.split('.').map(Number);
    const high = ((octets[0] << 8) | octets[1]).toString(16);
    const low = ((octets[2] << 8) | octets[3]).toString(16);
    work = `${work.slice(0, lastColon + 1)}${high}:${low}`;
  }

  const sides = work.split('::');
  if (sides.length > 2) return null;

  const left = sides[0] ? sides[0].split(':').filter(Boolean) : [];
  const right = sides.length === 2 && sides[1] ? sides[1].split(':').filter(Boolean) : [];
  const missing = 8 - (left.length + right.length);
  if (sides.length === 2 ? missing < 0 : left.length !== 8) return null;

  const full = sides.length === 2 ? [...left, ...Array(missing).fill('0'), ...right] : left;
  if (full.length !== 8) return null;

  const nums = full.map((h) => parseInt(h, 16));
  if (nums.some((n) => Number.isNaN(n) || n < 0 || n > 0xffff)) return null;
  return nums;
}

function isPrivateOrReservedIpv6(ip: string): boolean {
  const hextets = expandIpv6ToHextets(ip);
  if (!hextets) return true;

  const isAllZeroPrefix = (count: number) => hextets.slice(0, count).every((h) => h === 0);

  // Unspecified :: and loopback ::1
  if (isAllZeroPrefix(7) && (hextets[7] === 0 || hextets[7] === 1)) return true;

  // IPv4-mapped ::ffff:a.b.c.d (also catches hex form ::ffff:7f00:1)
  if (isAllZeroPrefix(5) && hextets[5] === 0xffff) {
    const a = (hextets[6] >> 8) & 0xff;
    const b = hextets[6] & 0xff;
    const c = (hextets[7] >> 8) & 0xff;
    const d = hextets[7] & 0xff;
    return isPrivateOrReservedIpv4(`${a}.${b}.${c}.${d}`);
  }

  // NAT64 well-known prefix 64:ff9b::/96
  if (hextets[0] === 0x0064 && hextets[1] === 0xff9b && hextets.slice(2, 6).every((h) => h === 0)) {
    const a = (hextets[6] >> 8) & 0xff;
    const b = hextets[6] & 0xff;
    const c = (hextets[7] >> 8) & 0xff;
    const d = hextets[7] & 0xff;
    return isPrivateOrReservedIpv4(`${a}.${b}.${c}.${d}`);
  }

  // Discard prefix 100::/64
  if (hextets[0] === 0x0100 && hextets.slice(1, 4).every((h) => h === 0)) return true;

  // Documentation 2001:db8::/32
  if (hextets[0] === 0x2001 && hextets[1] === 0x0db8) return true;

  // Unique local fc00::/7
  if ((hextets[0] & 0xfe00) === 0xfc00) return true;

  // Link-local fe80::/10 and deprecated site-local fec0::/10
  if ((hextets[0] & 0xffc0) === 0xfe80 || (hextets[0] & 0xffc0) === 0xfec0) return true;

  // Multicast ff00::/8
  if ((hextets[0] & 0xff00) === 0xff00) return true;

  return false;
}

export function isBlockedIpAddress(ip: string): boolean {
  const cleaned = stripIpv6Brackets(ip).split('%')[0];
  const version = net.isIP(cleaned);
  if (version === 4) return isPrivateOrReservedIpv4(cleaned);
  if (version === 6) return isPrivateOrReservedIpv6(cleaned);
  return true;
}

export function validateExternalFeedUrl(
  rawUrl: string,
  options: { requireHttps?: boolean } = {}
): { valid: boolean; normalizedUrl?: string; error?: string } {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) {
    return { valid: false, error: 'Endpoint URL is required.' };
  }
  if (trimmed.length > 2048) {
    return { valid: false, error: 'Endpoint URL exceeds maximum length.' };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { valid: false, error: 'Invalid URL syntax.' };
  }

  if (options.requireHttps && parsed.protocol !== 'https:') {
    return { valid: false, error: 'Custom feed endpoints must use HTTPS.' };
  }

  if (!ALLOWED_PROTOCOLS.has(parsed.protocol)) {
    return { valid: false, error: 'Only HTTP/HTTPS endpoints are permitted.' };
  }

  const host = stripIpv6Brackets(parsed.hostname).toLowerCase();
  if (
    !host ||
    host === 'localhost' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.localhost') ||
    host === 'metadata.google.internal' ||
    host === 'metadata'
  ) {
    return { valid: false, error: 'Localhost and internal hostnames are not permitted.' };
  }

  if (net.isIP(host) && isBlockedIpAddress(host)) {
    return { valid: false, error: 'Private, loopback, or link-local IP addresses are not permitted.' };
  }

  if (parsed.username || parsed.password) {
    return { valid: false, error: 'Embedded credentials in URLs are not permitted.' };
  }

  return { valid: true, normalizedUrl: parsed.toString() };
}

const defaultDnsResolver: DnsResolverFn = async (hostname: string) => {
  const records = await dns.lookup(hostname, { all: true, verbatim: true });
  return records;
};

export async function resolveAndValidateOutboundUrl(
  rawUrl: string,
  options: { requireHttps?: boolean; dnsResolver?: DnsResolverFn; dnsTimeoutMs?: number } = {}
): Promise<ResolvedOutboundTarget> {
  const check = validateExternalFeedUrl(rawUrl, { requireHttps: options.requireHttps });
  if (!check.valid || !check.normalizedUrl) {
    throw new Error(check.error || 'Blocked outbound URL.');
  }

  const parsed = new URL(check.normalizedUrl);
  const host = stripIpv6Brackets(parsed.hostname);
  const ipVersion = net.isIP(host);

  if (ipVersion === 4 || ipVersion === 6) {
    if (isBlockedIpAddress(host)) {
      throw new Error('Blocked private or reserved IP target.');
    }
    return {
      url: parsed,
      hostname: host,
      address: host,
      family: ipVersion,
    };
  }

  const resolver = options.dnsResolver || defaultDnsResolver;
  const dnsTimeoutMs = options.dnsTimeoutMs ?? DEFAULT_DNS_TIMEOUT_MS;
  const records = await withTimeout(
    resolver(host),
    dnsTimeoutMs,
    `DNS resolution timed out after ${dnsTimeoutMs}ms for host ${host}.`
  );
  if (!records || records.length === 0) {
    throw new Error(`DNS resolution failed for host ${host}.`);
  }

  for (const record of records) {
    if (isBlockedIpAddress(record.address)) {
      throw new Error(`Resolved address for ${host} is in a restricted range.`);
    }
  }

  const preferred = records.find((r) => net.isIP(r.address) === 4) || records[0];
  const family = net.isIP(preferred.address) === 6 ? 6 : 4;
  return {
    url: parsed,
    hostname: host,
    address: preferred.address,
    family,
  };
}

export async function assertSafeOutboundHost(rawUrl: string): Promise<URL> {
  const resolved = await resolveAndValidateOutboundUrl(rawUrl);
  return resolved.url;
}

export interface PinnedFetchOptions {
  timeoutMs?: number;
  dnsTimeoutMs?: number;
  maxBytes?: number;
  maxRedirects?: number;
  headers?: Record<string, string>;
  requireHttps?: boolean;
  allowHttpDowngrade?: boolean;
  dnsResolver?: DnsResolverFn;
}

export interface PinnedFetchResult {
  status: number;
  finalUrl: string;
  body: string;
  headers: http.IncomingHttpHeaders;
  redirectChain: string[];
}

function readSingleHopWithPinnedIp(
  target: ResolvedOutboundTarget,
  timeoutMs: number,
  maxBytes: number,
  headers: Record<string, string>
): Promise<{
  status: number;
  location?: string;
  headers: http.IncomingHttpHeaders;
  body: string;
}> {
  return new Promise((resolve, reject) => {
    const isHttps = target.url.protocol === 'https:';
    const transport = isHttps ? https : http;
    const port = target.url.port ? Number(target.url.port) : isHttps ? 443 : 80;
    const pathWithQuery = `${target.url.pathname}${target.url.search}`;

    const pinnedLookup: Parameters<typeof http.request>[1]['lookup'] = (
      _hostname,
      _opts,
      callback
    ) => {
      if (typeof _opts === 'object' && _opts !== null && _opts.all) {
        callback(null, [{ address: target.address, family: target.family }] as unknown as string, target.family);
      } else {
        callback(null, target.address, target.family);
      }
    };

    const reqOptions: https.RequestOptions = {
      protocol: target.url.protocol,
      hostname: target.hostname,
      port,
      path: pathWithQuery,
      method: 'GET',
      headers: {
        Host: target.url.host,
        'Accept-Encoding': 'gzip, deflate, br',
        ...headers,
      },
      lookup: pinnedLookup,
      timeout: timeoutMs,
      ...(isHttps ? { servername: net.isIP(target.hostname) ? undefined : target.hostname } : {}),
    };

    let settled = false;
    const finishError = (err: Error) => {
      if (settled) return;
      settled = true;
      reject(err);
    };

    const req = transport.request(reqOptions, (res) => {
      const status = res.statusCode || 0;
      const locationHeader = res.headers.location;
      const location = Array.isArray(locationHeader) ? locationHeader[0] : locationHeader;

      if (REDIRECT_STATUS_CODES.has(status) && location) {
        res.resume();
        settled = true;
        resolve({ status, location, headers: res.headers, body: '' });
        return;
      }

      const encoding = String(res.headers['content-encoding'] || '').toLowerCase();
      let stream: NodeJS.ReadableStream = res;
      if (encoding === 'gzip') {
        stream = res.pipe(zlib.createGunzip());
      } else if (encoding === 'deflate') {
        stream = res.pipe(zlib.createInflate());
      } else if (encoding === 'br') {
        stream = res.pipe(zlib.createBrotliDecompress());
      }

      const chunks: Buffer[] = [];
      let total = 0;

      stream.on('data', (chunk: Buffer) => {
        total += chunk.byteLength;
        if (total > maxBytes) {
          req.destroy();
          finishError(new Error(`Feed response exceeded ${(maxBytes / (1024 * 1024)).toFixed(1)} MB limit.`));
          return;
        }
        chunks.push(chunk);
      });

      stream.on('end', () => {
        if (settled) return;
        settled = true;
        resolve({
          status,
          headers: res.headers,
          body: Buffer.concat(chunks).toString('utf-8'),
        });
      });

      stream.on('error', (err) => {
        req.destroy();
        finishError(err instanceof Error ? err : new Error('Stream read error.'));
      });
    });

    req.on('timeout', () => {
      req.destroy(new Error(`Feed request timed out after ${timeoutMs}ms.`));
    });

    req.on('error', (err) => {
      finishError(err instanceof Error ? err : new Error('Network error fetching feed.'));
    });

    req.end();
  });
}

/**
 * Fetches an external URL while validating DNS before every hop, pinning the
 * socket to the exact validated IP address (preventing DNS rebinding), and
 * manually following redirects only after re-validating each target URL.
 */
export async function safeFetchWithPinnedDns(
  rawUrl: string,
  options: PinnedFetchOptions = {}
): Promise<PinnedFetchResult> {
  const timeoutMs = options.timeoutMs ?? 10000;
  const dnsTimeoutMs = options.dnsTimeoutMs ?? DEFAULT_DNS_TIMEOUT_MS;
  const maxBytes = options.maxBytes ?? 2.5 * 1024 * 1024;
  const maxRedirects = options.maxRedirects ?? 5;
  const allowHttpDowngrade = options.allowHttpDowngrade ?? false;
  const headers = options.headers ?? {};

  let currentUrl = rawUrl;
  const redirectChain: string[] = [];

  for (let hop = 0; hop <= maxRedirects; hop += 1) {
    const target = await resolveAndValidateOutboundUrl(currentUrl, {
      requireHttps: hop === 0 ? options.requireHttps : false,
      dnsResolver: options.dnsResolver,
      dnsTimeoutMs,
    });

    const response = await readSingleHopWithPinnedIp(target, timeoutMs, maxBytes, headers);
    if (REDIRECT_STATUS_CODES.has(response.status) && response.location) {
      if (hop >= maxRedirects) {
        throw new Error(`Exceeded maximum redirect limit (${maxRedirects}).`);
      }
      let nextUrl: string;
      try {
        nextUrl = new URL(response.location, target.url.toString()).toString();
      } catch {
        throw new Error('Feed returned an invalid redirect Location URL.');
      }
      const parsedNext = new URL(nextUrl);
      if (
        !allowHttpDowngrade &&
        target.url.protocol === 'https:' &&
        parsedNext.protocol === 'http:'
      ) {
        throw new Error('Blocked insecure HTTPS-to-HTTP redirect downgrade.');
      }
      redirectChain.push(target.url.toString());
      currentUrl = nextUrl;
      continue;
    }

    return {
      status: response.status,
      finalUrl: target.url.toString(),
      body: response.body,
      headers: response.headers,
      redirectChain,
    };
  }

  throw new Error('Exceeded maximum redirect limit.');
}

export function sanitizePlainText(input: string, maxLength = 800): string {
  if (!input) return '';
  const withoutTags = input
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, num) => {
      const code = Number(num);
      return Number.isFinite(code) && code >= 32 && code <= 126 ? String.fromCharCode(code) : ' ';
    })
    .replace(/\s+/g, ' ')
    .trim();

  if (withoutTags.length <= maxLength) return withoutTags;
  return `${withoutTags.slice(0, maxLength - 1).trimEnd()}…`;
}

export function sanitizeArticleLink(rawUrl: string): string {
  const trimmed = (rawUrl || '').trim();
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
  } catch {
    // ignore
  }
  return '';
}

export function sanitizeHeaderValue(value: string): string {
  return String(value || '').replace(/[\r\n]+/g, ' ').trim();
}

export function isValidEmail(email: string): boolean {
  const trimmed = (email || '').trim();
  if (!trimmed || trimmed.length > 254) return false;
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(trimmed);
}

export function isValidTimezone(tz: string): boolean {
  try {
    Intl.DateTimeFormat(undefined, { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export function escapeHtml(value: string): string {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export class AppUrlConfigError extends Error {
  statusCode = 503;
  constructor(message: string) {
    super(message);
    this.name = 'AppUrlConfigError';
  }
}

/**
 * Resolves the trusted application base URL for links in emails, password resets,
 * and digests. In production, APP_URL is mandatory so untrusted Host headers can
 * never influence outbound links.
 */
export function resolveSafeAppBaseUrl(options: {
  configuredAppUrl?: string;
  nodeEnv?: string;
  reqHost?: string;
  reqProtocol?: string;
} = {}): string {
  const configured = (options.configuredAppUrl ?? process.env.APP_URL ?? '').trim();
  const nodeEnv = options.nodeEnv ?? process.env.NODE_ENV;
  const isProd = nodeEnv === 'production';

  if (configured) {
    try {
      const parsed = new URL(configured);
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        return parsed.origin;
      }
    } catch {
      // fall through to validation error
    }
    if (isProd) {
      throw new AppUrlConfigError(
        'APP_URL must be configured as a valid HTTP or HTTPS origin in production.'
      );
    }
  } else if (isProd) {
    throw new AppUrlConfigError(
      'APP_URL must be configured in production before generating application links.'
    );
  }

  const rawHost = String(options.reqHost || 'localhost:3000').trim();
  const safeHost = /^[a-zA-Z0-9.-]+(:\d{1,5})?$/.test(rawHost) ? rawHost : 'localhost:3000';
  const proto = options.reqProtocol === 'https' ? 'https' : 'http';
  return `${proto}://${safeHost}`;
}

