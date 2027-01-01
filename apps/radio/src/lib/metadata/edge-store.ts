import type { Session } from "@avoid.quest/sources";
import { waitUntil } from "cloudflare:workers";
import { Effect } from "effect";

/** Cache API keys are URLs; a digest keeps any station address short in one. */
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

/**
 * What kit remembers, shared by a data center's Workers. Entries can be
 * evicted any time, and unlike KV they don't count against a write quota.
 */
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
      // The write goes on after the response has left.
      waitUntil(write);
      await write;
    }),
};
