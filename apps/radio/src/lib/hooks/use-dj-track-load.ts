import { capturePlaybackError } from "@avoid.quest/error";

import type { Radio } from "@/lib/audio";
import { usePlatformLoad } from "@/lib/hooks/use-platform-query";

type UseDjTrackLoadOptions = {
  mode?: "dj" | "node";
  onLoad: (radio: Radio) => void | Promise<void>;
  onError?: (message: string, code: string) => void;
  onSettled?: () => void;
};

export function useDjTrackLoad(options: UseDjTrackLoadOptions) {
  const { cancel, isPending, load } = usePlatformLoad();
  const mutate = (url: string) =>
    load(url, {
      onError: (message, code, cause) => {
        const errorCode = code ?? "DJ_TRACK_RESOLUTION_FAILED";
        capturePlaybackError(cause ?? new Error(message), {
          errorCode,
          errorMessage: message,
          mode: options.mode ?? "dj",
          streamUrl: url,
        });
        options.onError?.(message, errorCode);
        options.onSettled?.();
      },
      onSuccess: (radio) => {
        void options.onLoad(radio);
        options.onSettled?.();
      },
    });
  return { cancel, isPending, mutate };
}
