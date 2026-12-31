// biome-ignore-all lint/performance/noJsxPropsBind: React Compiler stabilizes component handlers

import { validatePublicHttpUrl } from "@avoid.quest/sources";
import { Button, buttonVariants, cn, Input, Spinner } from "@avoid.quest/ui";
import { ExternalLinkIcon, MonitorIcon } from "lucide-react";
import { useState } from "react";

import {
  BROWSER_AUDIO_NAME,
  isDisplayAudioCancel,
} from "@/lib/audio/playback/display-audio";

import { InlineError } from "./inline-error";

export function BrowserAudioHelp({
  url = "",
  onUrlChange,
}: {
  url?: string;
  onUrlChange?: (url: string) => void;
}) {
  const [link, setLink] = useState(url);
  const valid =
    validatePublicHttpUrl(link.trim()).ok &&
    !new URL(link.trim()).username &&
    !new URL(link.trim()).password;
  return (
    <div className="space-y-2 text-xs">
      <p className="text-muted-foreground">
        Play the source in another tab. Choose that tab and enable Share tab
        audio. Control tracks, shows and seeking in the source tab.
      </p>
      <Input
        aria-label="Source page URL"
        className="h-8"
        onChange={(event) => {
          setLink(event.target.value);
          onUrlChange?.(event.target.value.trim());
        }}
        placeholder="Paste a page link"
        value={link}
      />
      <a
        aria-disabled={!valid}
        className={cn(
          buttonVariants({ size: "sm", variant: "outline" }),
          "w-full",
          !valid && "pointer-events-none opacity-50"
        )}
        href={valid ? link.trim() : undefined}
        onClick={(event) => {
          if (!valid) {
            event.preventDefault();
            return;
          }
          onUrlChange?.(link.trim());
        }}
        rel="noopener noreferrer"
        target="_blank"
      >
        <ExternalLinkIcon />
        Open source tab
      </a>
      <p className="text-muted-foreground">
        Desktop Chrome / Edge recommended. Only a tab&apos;s audio can be
        shared, so the mixer never captures itself; route desktop apps through a
        virtual audio input instead. Protected content may be silent.
      </p>
    </div>
  );
}

export function BrowserAudioForm({
  onLoad,
  onCancel,
}: {
  onLoad: (sourceUrl: string, label: string) => Promise<void>;
  onCancel?: () => void;
}) {
  const [url, setUrl] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="-mx-1 space-y-3 overflow-y-auto px-1 py-2">
      <p className="text-sm font-medium">{BROWSER_AUDIO_NAME}</p>
      <BrowserAudioHelp onUrlChange={setUrl} url={url} />
      {error ? <InlineError>{error}</InlineError> : null}
      <Button
        className="w-full"
        disabled={loading}
        onClick={() => {
          setError(null);
          setLoading(true);
          onLoad(url, BROWSER_AUDIO_NAME)
            .catch((cause: unknown) => {
              // Closing the picker keeps the form as it was.
              if (isDisplayAudioCancel(cause)) {
                return;
              }
              setError(
                cause instanceof Error ? cause.message : "Could not share audio"
              );
            })
            .finally(() => setLoading(false));
        }}
      >
        {loading ? <Spinner /> : <MonitorIcon />}Share tab audio
      </Button>
      {onCancel ? (
        // A share already underway would still land after a Cancel.
        <Button disabled={loading} onClick={onCancel} size="sm" variant="ghost">
          Cancel
        </Button>
      ) : null}
    </div>
  );
}
