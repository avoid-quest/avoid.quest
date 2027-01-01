import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef } from "react";

import type { Radio } from "@/lib/audio";
import { loadPlatformItem } from "@/lib/platform-item-loader";

export const platformKeys = {
  all: ["platform"] as const,
  item: (url: string) => [...platformKeys.all, "item", url] as const,
};

export type PlatformLoadCallbacks = {
  onSuccess?: (radio: Radio) => void;
  onError?: (error: string, code?: string, cause?: unknown) => void;
};

export function usePlatformLoad() {
  const queryClient = useQueryClient();
  const controllerRef = useRef<AbortController | null>(null);
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- the link that loads, which nobody waits for once this is gone
  useEffect(() => () => controllerRef.current?.abort(), []);
  const mutation = useMutation({
    mutationFn: ({ signal, url }: { signal: AbortSignal; url: string }) =>
      loadPlatformItem(url, { signal }),
    onSuccess: (result) => {
      const url = result.success ? result.radio.platformMetadata?.url : null;
      if (result.success && url) {
        queryClient.setQueryData(platformKeys.item(url), result.radio);
      }
    },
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

  const cancel = () => {
    controllerRef.current?.abort();
    mutation.reset();
  };

  return { cancel, isPending: mutation.isPending, load };
}

export function usePlatformItem(url: string | null) {
  return useQuery({
    enabled: !!url,
    gcTime: 1000 * 60 * 30,
    queryFn: async () => {
      if (!url) {
        return null;
      }
      const result = await loadPlatformItem(url);
      if (!result.success) {
        throw new Error(result.error, { cause: result.cause });
      }
      return result.radio;
    },
    queryKey: platformKeys.item(url ?? ""),
    retry: 2,
    staleTime: 1000 * 60 * 5,
  });
}
