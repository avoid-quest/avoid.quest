import { useMutation } from "@tanstack/react-query";
import { useEffect, useRef } from "react";

import type { Radio } from "@/lib/audio";
import { loadPlatformItem } from "@/lib/platform-item-loader";

type PlatformLoadCallbacks = {
  onSuccess?: (radio: Radio) => void;
  onError?: (error: string, code?: string, cause?: unknown) => void;
};

/**
 * Resolve a platform link into a Radio.
 *
 * Callbacks go with each `load` call, not the hook: TanStack Query drops them
 * once the caller unmounts or starts a newer load, so a pick the user
 * cancelled never reaches a deck. That load is aborted too, so a Spotify
 * match stops searching YouTube for nobody.
 */
export function usePlatformLoad() {
  const controllerRef = useRef<AbortController | null>(null);
  useEffect(() => () => controllerRef.current?.abort(), []);
  const mutation = useMutation({
    mutationFn: ({ signal, url }: { signal: AbortSignal; url: string }) =>
      loadPlatformItem(url, { signal }),
  });

  const load = (url: string, callbacks: PlatformLoadCallbacks = {}) => {
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    mutation.mutate(
      { signal: controller.signal, url },
      {
        onError: (error) => {
          if (controller.signal.aborted) {
            return;
          }
          callbacks.onError?.(
            error instanceof Error
              ? error.message
              : "Failed to load platform item",
            undefined,
            error
          );
        },
        onSuccess: (result) => {
          if (controller.signal.aborted) {
            return;
          }
          if (result.success) {
            callbacks.onSuccess?.(result.radio);
          } else {
            callbacks.onError?.(result.error, result.code, result.cause);
          }
        },
      }
    );
  };

  return { isPending: mutation.isPending, load };
}
