import type { Session } from "@avoid.quest/sources";
import { Effect } from "effect";

import { abortReason } from "@/lib/abort";

type Answer = (url: string, init?: RequestInit) => Promise<Response> | Response;

export const urlOf = (input: RequestInfo | URL): string =>
  input instanceof Request ? input.url : String(input);

export const asFetch = <A extends (...input: never[]) => Promise<Response>>(
  answer: A
) => Object.assign(answer, { preconnect: () => undefined });

export function unanswered(signal?: AbortSignal | null): Promise<never> {
  const { promise, reject } = Promise.withResolvers<never>();
  const stop = () => signal && reject(abortReason(signal));
  if (signal?.aborted) {
    stop();
  } else {
    signal?.addEventListener("abort", stop, { once: true });
  }
  return promise;
}

export function testNetwork(
  answer: Answer,
  {
    addressOf = () => "93.184.216.34",
  }: {
    addressOf?: (host: string) => string | null;
  } = {}
) {
  const calls: string[] = [];
  const fetchImpl = asFetch(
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
    }
  );
  return { calls, fetchImpl };
}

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
