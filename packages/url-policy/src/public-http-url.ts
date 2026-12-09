import { isPublicHost } from "@avoid.quest/sources";

import { fetchWithValidatedRedirectResult } from "./validated-redirects.js";
import type {
  FetchLike,
  ValidatedRedirectFailure,
  ValidatedRedirectResult,
} from "./validated-redirects.js";

const MAX_PUBLIC_HTTP_URL_LENGTH = 4096;
const BRACKETED_HOSTNAME_PATTERN = /^\[(.*)\]$/;
const TRAILING_DOTS_PATTERN = /\.+$/;
const IPV4_LITERAL_PATTERN = /^\d{1,3}(?:\.\d{1,3}){3}$/;
const PUBLIC_DNS_JSON_ENDPOINT = "https://cloudflare-dns.com/dns-query";
const DNS_RECORD_TYPES = {
  A: 1,
  AAAA: 28,
} as const;
const DNS_SUCCESS_STATUS = 0;
const DNS_NAME_NOT_FOUND_STATUS = 3;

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
  ValidatedRedirectFailure<PublicHttpUrlFailure>;

export type PublicHttpFetchResult =
  ValidatedRedirectResult<PublicHttpUrlFailure>;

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
  type?: unknown;
};

type DnsJsonResponse = {
  Answer?: DnsJsonAnswer[];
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

function normalizeHostname(hostname: string): string {
  return hostname
    .toLowerCase()
    .replace(BRACKETED_HOSTNAME_PATTERN, "$1")
    .replace(TRAILING_DOTS_PATTERN, "");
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

export function isBlockedPublicHttpHostname(hostname: string): boolean {
  return !isPublicHost(hostname);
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

function isDnsJsonResponse(value: unknown): value is DnsJsonResponse {
  return typeof value === "object" && value !== null;
}

async function queryDnsJsonAddresses(
  hostname: string,
  recordType: DnsJsonRecordType,
  signal?: AbortSignal
): Promise<readonly string[] | null> {
  const endpoint = new URL(PUBLIC_DNS_JSON_ENDPOINT);
  endpoint.searchParams.set("name", hostname);
  endpoint.searchParams.set("type", recordType);

  let response: Response;
  try {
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
  return result;
}

export async function resolvePublicHostnameWithDoh(
  hostname: string,
  { signal }: PublicHostnameResolutionOptions = {}
): Promise<readonly string[]> {
  const normalized = normalizeHostname(hostname);
  const [ipv4Addresses, ipv6Addresses] = await Promise.all([
    queryDnsJsonAddresses(normalized, "A", signal),
    queryDnsJsonAddresses(normalized, "AAAA", signal),
  ]);

  if (!(ipv4Addresses && ipv6Addresses)) {
    throw new Error("Failed to resolve public hostname");
  }

  return [...ipv4Addresses, ...ipv6Addresses];
}

export function validatePublicHttpUrl(url: string): PublicHttpUrlResult {
  const parsed = parseUrl(url);
  if (!parsed) {
    return { ok: false, reason: "invalid-url" };
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { ok: false, reason: "invalid-protocol" };
  }

  if (isBlockedPublicHttpHostname(parsed.hostname)) {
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

export function fetchPublicHttpUrlWithValidatedRedirects({
  fetchImpl,
  init,
  maxRedirects,
  resolveHostname = fetchImpl === globalThis.fetch
    ? resolvePublicHostnameWithDoh
    : false,
  url,
}: FetchPublicHttpUrlOptions): Promise<PublicHttpFetchResult> {
  return fetchWithValidatedRedirectResult({
    fetchImpl,
    init,
    invalidUrlReason: "invalid-url",
    maxRedirects,
    url,
    validateUrl: (candidateUrl) =>
      validateResolvedPublicHttpUrl(candidateUrl, {
        resolveHostname,
        signal: init?.signal ?? undefined,
      }),
  });
}
