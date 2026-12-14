import { isPublicHost } from "@avoid.quest/sources";

import { normalizePlatformHostname as normalizeHostname } from "./hostname.js";

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

const MAX_PUBLIC_HTTP_URL_LENGTH = 4096;
const DEFAULT_MAX_REDIRECTS = 5;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const IPV4_LITERAL_PATTERN = /^\d{1,3}(?:\.\d{1,3}){3}$/;
const PUBLIC_DNS_JSON_ENDPOINT = "https://cloudflare-dns.com/dns-query";
const DNS_RECORD_TYPES = {
  A: 1,
  AAAA: 28,
} as const;
const DNS_SUCCESS_STATUS = 0;
const DNS_NAME_NOT_FOUND_STATUS = 3;
const MAX_DNS_CACHE_TTL_SECONDS = 300;
const MAX_DNS_CACHE_ENTRIES = 256;

export type PublicHttpUrlFailure =
  | "invalid-url"
  | "invalid-protocol"
  | "internal-address"
  | "hostname-resolution-failed";

export type PublicHttpUrlValidationFailure = "required" | PublicHttpUrlFailure;

type PublicHttpUrlSuccess = { ok: true; url: string; parsed: URL };

export type PublicHttpUrlResult =
  | PublicHttpUrlSuccess
  | { ok: false; reason: PublicHttpUrlFailure };

export type PublicHttpUrlValidationResult =
  | PublicHttpUrlSuccess
  | { ok: false; reason: PublicHttpUrlValidationFailure };

export type PublicHttpRedirectFailure =
  | PublicHttpUrlFailure
  | "missing-location"
  | "too-many-redirects";

type PublicHttpFetchResult =
  | { ok: true; resolvedUrl: string; response: Response }
  | { failure: { reason: PublicHttpRedirectFailure; url: string }; ok: false };

type FetchPublicHttpUrlOptions = {
  fetchImpl: FetchLike;
  init?: RequestInit;
  maxRedirects?: number;
  resolveHostname?: PublicHostnameResolver | false;
  url: string;
};

export type PublicHostnameResolver = (
  hostname: string,
  options?: PublicHostnameResolutionOptions
) => Promise<readonly string[]>;

export function cachePublicHostnameResolver(
  resolveHostname: PublicHostnameResolver
): PublicHostnameResolver {
  const resolutions = new Map<string, Promise<readonly string[]>>();
  return (hostname, options) => {
    const cached = resolutions.get(hostname);
    if (cached) {
      return cached;
    }
    const pending = resolveHostname(hostname, options);
    resolutions.set(hostname, pending);
    pending.catch(() => resolutions.delete(hostname));
    return pending;
  };
}

type PublicHostnameResolutionOptions = {
  signal?: AbortSignal;
};

type ValidateResolvedPublicHttpUrlOptions = {
  resolveHostname?: PublicHostnameResolver | false;
  signal?: AbortSignal;
};

type DnsJsonRecordType = keyof typeof DNS_RECORD_TYPES;

type DnsJsonAnswer = {
  data?: unknown;
  TTL?: unknown;
  type?: unknown;
};

type DnsJsonResponse = {
  Answer?: DnsJsonAnswer[];
  Authority?: DnsJsonAnswer[];
  Status?: unknown;
};

function parseUrl(value: string): URL | null {
  if (value.length > MAX_PUBLIC_HTTP_URL_LENGTH) {
    return null;
  }

  try {
    return new URL(value);
  } catch {
    return null;
  }
}

function isIpAddress(hostname: string): boolean {
  const normalized = normalizeHostname(hostname);
  if (normalized.includes(":")) {
    return URL.parse(`http://[${normalized}]`) !== null;
  }
  return (
    IPV4_LITERAL_PATTERN.test(normalized) &&
    URL.parse(`http://${normalized}`) !== null
  );
}

function getResolvedAddressFailure(
  addresses: readonly string[]
): PublicHttpUrlFailure | null {
  if (addresses.length === 0) {
    return "hostname-resolution-failed";
  }

  for (const address of addresses) {
    if (!isIpAddress(address)) {
      return "hostname-resolution-failed";
    }
    if (!isPublicHost(address)) {
      return "internal-address";
    }
  }

  return null;
}

type DnsJsonAddresses = {
  addresses: readonly string[];
  /** Smallest answer or authority TTL in seconds, or null when there is none. */
  ttlSeconds: number | null;
};

type CachedHostnameResolution = {
  addresses: readonly string[];
  expiresAt: number;
};

// Settled results only: an in-flight lookup belongs to one request, and
// Cloudflare Workers forbids awaiting another request's I/O.
const resolvedHostnames = new Map<string, CachedHostnameResolution>();

function isDnsJsonResponse(value: unknown): value is DnsJsonResponse {
  return typeof value === "object" && value !== null;
}

function minRecordTtlSeconds(records: DnsJsonAnswer[]): number | null {
  let min: number | null = null;
  for (const answer of records) {
    if (
      typeof answer.TTL === "number" &&
      Number.isFinite(answer.TTL) &&
      (min === null || answer.TTL < min)
    ) {
      min = answer.TTL;
    }
  }
  return min;
}

async function queryDnsJsonAddresses(
  hostname: string,
  recordType: DnsJsonRecordType,
  signal?: AbortSignal
): Promise<DnsJsonAddresses | null> {
  const endpoint = new URL(PUBLIC_DNS_JSON_ENDPOINT);
  endpoint.searchParams.set("name", hostname);
  endpoint.searchParams.set("type", recordType);

  let response: Response;
  try {
    // @effect-diagnostics-next-line globalFetch:off -- a plain Promise DNS-over-HTTPS lookup, outside any Effect.
    response = await globalThis.fetch(endpoint.toString(), {
      headers: { accept: "application/dns-json" },
      signal,
    });
  } catch {
    return null;
  }

  if (!response.ok) {
    return null;
  }

  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    return null;
  }

  if (!isDnsJsonResponse(payload)) {
    return null;
  }

  if (
    payload.Status !== DNS_SUCCESS_STATUS &&
    payload.Status !== DNS_NAME_NOT_FOUND_STATUS
  ) {
    return null;
  }

  const answers = Array.isArray(payload.Answer) ? payload.Answer : [];

  const result: string[] = [];
  for (const answer of answers) {
    if (
      answer.type === DNS_RECORD_TYPES[recordType] &&
      typeof answer.data === "string"
    ) {
      result.push(answer.data);
    }
  }
  // A family with no address answers is NODATA: its SOA in Authority carries
  // the negative TTL, which bounds how long "no addresses" may be trusted.
  const authority = Array.isArray(payload.Authority) ? payload.Authority : [];
  return {
    addresses: result,
    ttlSeconds: minRecordTtlSeconds([...answers, ...authority]),
  };
}

function getCachedHostnameResolution(
  hostname: string,
  now: number
): readonly string[] | null {
  const cached = resolvedHostnames.get(hostname);
  if (!cached) {
    return null;
  }
  if (cached.expiresAt <= now) {
    resolvedHostnames.delete(hostname);
    return null;
  }
  return cached.addresses;
}

function setCachedHostnameResolution(
  hostname: string,
  addresses: readonly string[],
  ttlSeconds: number,
  now: number
): void {
  resolvedHostnames.delete(hostname);
  if (resolvedHostnames.size >= MAX_DNS_CACHE_ENTRIES) {
    const oldest = resolvedHostnames.keys().next().value;
    if (oldest !== undefined) {
      resolvedHostnames.delete(oldest);
    }
  }
  resolvedHostnames.set(hostname, {
    addresses,
    expiresAt: now + Math.min(ttlSeconds, MAX_DNS_CACHE_TTL_SECONDS) * 1000,
  });
}

/** Test hook: forget every cached DNS-over-HTTPS resolution. */
export function clearPublicHostnameResolutionCache(): void {
  resolvedHostnames.clear();
}

export async function resolvePublicHostnameWithDoh(
  hostname: string,
  { signal }: PublicHostnameResolutionOptions = {}
): Promise<readonly string[]> {
  const normalized = normalizeHostname(hostname);
  // An answer's TTL runs from when it was asked for, not when both arrived.
  // @effect-diagnostics-next-line globalDate:off -- the plain Promise lookup's cache clock, outside any Effect.
  const startedAt = Date.now();
  const cached = getCachedHostnameResolution(normalized, startedAt);
  if (cached) {
    return cached;
  }

  const [ipv4, ipv6] = await Promise.all([
    queryDnsJsonAddresses(normalized, "A", signal),
    queryDnsJsonAddresses(normalized, "AAAA", signal),
  ]);

  if (!(ipv4 && ipv6)) {
    throw new Error("Failed to resolve public hostname");
  }

  const addresses = Object.freeze([...ipv4.addresses, ...ipv6.addresses]);
  // Both families must say how long they hold, or the pair isn't cached.
  const ttlSeconds =
    ipv4.ttlSeconds === null || ipv6.ttlSeconds === null
      ? 0
      : Math.min(ipv4.ttlSeconds, ipv6.ttlSeconds);
  if (addresses.length > 0 && ttlSeconds > 0) {
    setCachedHostnameResolution(normalized, addresses, ttlSeconds, startedAt);
  }
  return addresses;
}

export function validatePublicHttpUrl(url: string): PublicHttpUrlResult {
  const parsed = parseUrl(url);
  if (!parsed) {
    return { ok: false, reason: "invalid-url" };
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { ok: false, reason: "invalid-protocol" };
  }

  if (!isPublicHost(parsed.hostname)) {
    return { ok: false, reason: "internal-address" };
  }

  return { ok: true, parsed, url };
}

export async function validateResolvedPublicHttpUrl(
  url: string,
  {
    resolveHostname = resolvePublicHostnameWithDoh,
    signal,
  }: ValidateResolvedPublicHttpUrlOptions = {}
): Promise<PublicHttpUrlResult> {
  const validation = validatePublicHttpUrl(url);
  if (!validation.ok || resolveHostname === false) {
    return validation;
  }

  if (isIpAddress(validation.parsed.hostname)) {
    return validation;
  }

  let addresses: readonly string[];
  try {
    addresses = await resolveHostname(validation.parsed.hostname, { signal });
  } catch {
    return { ok: false, reason: "hostname-resolution-failed" };
  }

  const failure = getResolvedAddressFailure(addresses);
  if (failure) {
    return { ok: false, reason: failure };
  }

  return validation;
}

export function validatePublicHttpUrlParam(
  urlParam: string | null
): PublicHttpUrlValidationResult {
  if (!urlParam) {
    return { ok: false, reason: "required" };
  }

  return validatePublicHttpUrl(urlParam);
}

export function isPublicHttpUrl(value: string): boolean {
  const validation = validatePublicHttpUrl(value);
  return validation.ok;
}

/** Fetches `url` by hand, validating every redirect target before it is requested. */
export async function fetchPublicHttpUrlWithValidatedRedirects({
  fetchImpl,
  init,
  maxRedirects = DEFAULT_MAX_REDIRECTS,
  resolveHostname = fetchImpl === globalThis.fetch
    ? resolvePublicHostnameWithDoh
    : false,
  url,
}: FetchPublicHttpUrlOptions): Promise<PublicHttpFetchResult> {
  const fail = (reason: PublicHttpRedirectFailure, failedUrl: string) =>
    ({ failure: { reason, url: failedUrl }, ok: false }) as const;
  const validate = (candidateUrl: string) =>
    validateResolvedPublicHttpUrl(candidateUrl, {
      resolveHostname,
      signal: init?.signal ?? undefined,
    });

  let validation = await validate(url);
  if (!validation.ok) {
    return fail(validation.reason, url);
  }
  for (let redirects = 0; ; redirects += 1) {
    const currentUrl = validation.url;
    const response = await fetchImpl(currentUrl, {
      ...init,
      redirect: "manual",
    });
    if (!REDIRECT_STATUSES.has(response.status)) {
      return { ok: true, resolvedUrl: currentUrl, response };
    }
    // Some runtimes lock the body stream once headers are available.
    await response.body?.cancel().catch(() => undefined);
    if (redirects >= maxRedirects) {
      return fail("too-many-redirects", currentUrl);
    }
    const location = response.headers.get("Location");
    if (!location) {
      return fail("missing-location", currentUrl);
    }
    const nextUrl = URL.parse(location, currentUrl)?.toString();
    if (!nextUrl) {
      return fail("invalid-url", location);
    }
    validation = await validate(nextUrl);
    if (!validation.ok) {
      return fail(validation.reason, nextUrl);
    }
  }
}
