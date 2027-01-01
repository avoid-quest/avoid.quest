import type { Session } from "@avoid.quest/sources";
import { waitUntil } from "cloudflare:workers";
import { Effect } from "effect";

async function cacheUrl(key: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(key)
  );
  return `https://radio.avoid.quest/__sources/${new Uint8Array(digest).toHex()}`;
}

function edgeCache(): Cache {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- the browser's type of `caches` doesn't know the one that Cloudflare adds
  return (caches as CacheStorage & { default: Cache }).default;
}

export const edgeStore: Session.StoreShape = {
  get: (key) =>
    Effect.promise(async () => {
      const response = await edgeCache().match(await cacheUrl(key));
      return response?.text();
    }),
  set: (key, value, ttlMs) =>
    Effect.promise(async () => {
      const write = edgeCache().put(
        await cacheUrl(key),
        new Response(value, {
          headers: {
            "Cache-Control": `public, max-age=${Math.max(60, Math.ceil(ttlMs / 1000))}`,
          },
        })
      );
      waitUntil(write);
      await write;
    }),
};
