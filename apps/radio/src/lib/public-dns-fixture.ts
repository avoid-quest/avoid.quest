type Answer = readonly string[] | "stall";

/**
 * Answers Kit's `PublicDns` lookups, which are DNS over HTTPS, in tests: a
 * host `answer` names resolves to its addresses or never answers, as a real
 * `fetch` waits until aborted; any other resolves to one public address.
 * Answers carry `ttlSeconds` only when given, so by default none is cached.
 */
export function answerDns(
  input: string,
  init?: RequestInit,
  answer: (host: string) => Answer | undefined = () => undefined,
  ttlSeconds?: number
): Promise<Response> | undefined {
  const url = new URL(input);
  if (url.origin !== "https://cloudflare-dns.com") {
    return undefined;
  }
  const addresses = answer(url.searchParams.get("name") ?? "") ?? [
    "93.184.216.34",
  ];
  if (addresses === "stall") {
    return new Promise((_resolve, reject) => {
      init?.signal?.addEventListener(
        "abort",
        () => reject(init.signal?.reason),
        { once: true }
      );
    });
  }
  const type = url.searchParams.get("type") === "AAAA" ? 28 : 1;
  return Promise.resolve(
    Response.json({
      Answer: addresses
        .filter((address) => address.includes(":") === (type === 28))
        .map((data) => ({
          data,
          type,
          ...(ttlSeconds ? { TTL: ttlSeconds } : {}),
        })),
      Status: 0,
    })
  );
}
