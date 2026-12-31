import type { Session } from "@avoid.quest/sources";
import { Effect } from "effect";

type Answer = (url: string, init?: RequestInit) => Promise<Response> | Response;

/** Where a request goes, in any of the forms that `fetch` takes. */
export const urlOf = (input: RequestInfo | URL): string =>
  input instanceof Request ? input.url : String(input);

/** `answer` as a `fetch`, which has one more part. */
export const asFetch = <A extends (...input: never[]) => Promise<Response>>(
  answer: A
) => Object.assign(answer, { preconnect: () => undefined });

/** A network that answers what the test says, and every DNS question with a public address. */
export function testNetwork(
  answer: Answer,
  {
    addressOf = () => "93.184.216.34",
  }: {
    addressOf?: (host: string) => string | null;
  } = {}
) {
  const calls: string[] = [];
  const fetchImpl = Object.assign(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = urlOf(input);
      const { hostname, searchParams } = new URL(url);
      if (hostname !== "cloudflare-dns.com") {
        calls.push(url);
        return await answer(url, init);
      }
      const address = addressOf(searchParams.get("name") ?? "");
      return Response.json(
        searchParams.get("type") === "A" && address
          ? { Answer: [{ TTL: 300, data: address, type: 1 }], Status: 0 }
          : { Authority: [{ TTL: 300, type: 6 }], Status: 0 }
      );
    },
    { preconnect: () => undefined }
  );
  return { calls, fetchImpl };
}

/** A store in memory, with how long each entry was to be kept. */
export function testStore() {
  const entries = new Map<string, string>();
  const ttls: number[] = [];
  const store: Session.StoreShape = {
    get: (key) => Effect.sync(() => entries.get(key)),
    set: (key, value, ttlMs) =>
      Effect.sync(() => {
        entries.set(key, value);
        ttls.push(ttlMs);
      }),
  };
  return { entries, store, ttls };
}
