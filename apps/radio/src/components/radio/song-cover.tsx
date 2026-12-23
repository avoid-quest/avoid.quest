import { Music2Icon } from "lucide-react";
import { useState } from "react";

/** A song's small cover, or a quiet note where there is none. */
export function SongCover({ url }: { url: string | undefined }) {
  const [failedUrl, setFailedUrl] = useState<string>();
  if (!url || url === failedUrl) {
    return (
      <span className="bg-muted flex size-9 shrink-0 items-center justify-center rounded-md">
        <Music2Icon
          aria-hidden="true"
          className="text-muted-foreground/40 size-4"
        />
      </span>
    );
  }
  return (
    // biome-ignore lint/a11y/noNoninteractiveElementInteractions: onError shows the empty cover
    <img
      alt=""
      className="bg-muted size-9 shrink-0 rounded-md object-cover"
      height={36}
      key={url}
      loading="lazy"
      onError={() => setFailedUrl(url)}
      src={url}
      width={36}
    />
  );
}
