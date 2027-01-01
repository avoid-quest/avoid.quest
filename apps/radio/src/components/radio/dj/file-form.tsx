// biome-ignore-all lint/performance/noJsxPropsBind: React Compiler stabilizes component handlers
import {
  Button,
  Input,
  Spinner,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@avoid.quest/ui";
import { FileAudioIcon, FolderOpenIcon, GlobeIcon } from "lucide-react";
import { useRef, useState } from "react";

import { isAudioFile } from "@/lib/audio/file-metadata";
import { isStaticAudioUrl } from "@/lib/audio/remote-url";

import { InlineError } from "../inline-error";
import { describeFileLoadFailure } from "./file-load-failure";

/** Resolves to why the load failed, or null once the source is on the deck. */
type LoadFile<T> = (source: T) => Promise<string | null>;

type FileFormProps = {
  onLoad: LoadFile<File>;
  onLoadUrl?: LoadFile<string>;
  onLoadFiles?: LoadFile<readonly File[]>;
  onCancel?: () => void;
};

export function FileForm({
  onLoad,
  onLoadUrl,
  onLoadFiles,
  onCancel,
}: FileFormProps) {
  const [activeTab, setActiveTab] = useState<"file" | "url">("file");
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [urlInput, setUrlInput] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const folderRef = useRef<HTMLInputElement>(null);

  // The form stays up while the deck loads; a failure lands here, next to
  // what the user picked or typed.
  const load = (loading: Promise<string | null>) => {
    setError(null);
    setIsLoading(true);
    loading
      .then((failure) => {
        if (failure) {
          setError(describeFileLoadFailure(failure));
        }
      })
      .catch((cause: unknown) => {
        setError(
          describeFileLoadFailure(
            cause instanceof Error ? cause.message : String(cause)
          )
        );
      })
      .finally(() => setIsLoading(false));
  };

  const handleFileChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const files = [...(event.target.files ?? [])];
    const [file] = files;
    // Let the same file be picked again after a failed load.
    event.target.value = "";
    if (!file) {
      return;
    }

    // A playlist load filters the selection itself, so an unsupported first
    // file must not reject the playable ones after it.
    if (files.length > 1 && onLoadFiles) {
      load(onLoadFiles(files));
      return;
    }

    if (!isAudioFile(file)) {
      setError("Unsupported audio format");
      return;
    }

    load(onLoad(file));
  };

  const handleBrowse = () => {
    inputRef.current?.click();
  };

  const handleUrlSubmit = () => {
    const trimmed = urlInput.trim();

    if (!trimmed) {
      setError("Enter a URL");
      return;
    }

    if (!URL.canParse(trimmed)) {
      setError("Enter a full URL, starting with https://");
      return;
    }
    const { protocol } = new URL(trimmed);
    if (protocol !== "http:" && protocol !== "https:") {
      setError("URL must start with http:// or https://");
      return;
    }

    // Validate it's an audio URL
    if (!isStaticAudioUrl(trimmed)) {
      setError(
        "Link to an audio file (.mp3, .wav…) or a playlist (.m3u, .pls)"
      );
      return;
    }

    if (onLoadUrl) {
      load(onLoadUrl(trimmed));
    }
  };

  const handleKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === "Enter" && !isLoading) {
      handleUrlSubmit();
    }
  };
  const handleTabChange = (value: string) => {
    setActiveTab(value === "url" ? "url" : "file");
    setError(null);
  };
  const handleUrlChange = (event: React.ChangeEvent<HTMLInputElement>) =>
    setUrlInput(event.target.value);

  return (
    <div className="-mx-1 flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-1 py-2">
      {error ? <InlineError>{error}</InlineError> : null}

      <Tabs onValueChange={handleTabChange} value={activeTab}>
        <TabsList className="data-horizontal:h-control w-full" size="xs">
          <TabsTrigger value="file">
            <FileAudioIcon />
            Local file
          </TabsTrigger>
          <TabsTrigger value="url">
            <GlobeIcon />
            Remote URL
          </TabsTrigger>
        </TabsList>

        <TabsContent tabIndex={-1} value="file">
          <div className="space-y-2">
            <input
              accept="audio/*"
              className="hidden"
              multiple={!!onLoadFiles}
              onChange={handleFileChange}
              ref={inputRef}
              type="file"
            />
            <Button
              className="w-full"
              disabled={isLoading}
              onClick={handleBrowse}
              size="sm"
              variant="outline"
            >
              {isLoading ? <Spinner /> : <FileAudioIcon />}
              {isLoading ? "Loading…" : "Browse files"}
            </Button>
            {onLoadFiles ? (
              <>
                <input
                  className="hidden"
                  multiple
                  onChange={(event) => {
                    const files = [...(event.target.files ?? [])];
                    event.target.value = "";
                    if (files.length) {
                      load(onLoadFiles(files));
                    }
                  }}
                  ref={(element) => {
                    folderRef.current = element;
                    if (element) {
                      element.webkitdirectory = true;
                    }
                  }}
                  type="file"
                />
                <Button
                  className="w-full"
                  disabled={isLoading}
                  onClick={() => folderRef.current?.click()}
                  size="sm"
                  variant="outline"
                >
                  <FolderOpenIcon /> Browse folder
                </Button>
                <p className="text-muted-foreground text-center text-xs">
                  Includes subfolders. Playable files become a playlist in
                  filename order. Pick again after reloading.
                </p>
              </>
            ) : null}
            <p className="text-muted-foreground text-center text-xs">
              MP3, WAV, FLAC, OGG, AAC, M4A, WebM
            </p>
          </div>
        </TabsContent>

        <TabsContent tabIndex={-1} value="url">
          <div className="space-y-2">
            <Input
              aria-label="Audio file URL"
              className="h-8"
              disabled={isLoading}
              onChange={handleUrlChange}
              onKeyDown={handleKeyDown}
              placeholder="https://example.com/track.mp3"
              value={urlInput}
            />
            <Button
              className="w-full"
              disabled={isLoading || !urlInput.trim()}
              onClick={handleUrlSubmit}
              size="sm"
              variant="outline"
            >
              {isLoading ? <Spinner /> : <GlobeIcon />}
              {isLoading ? "Loading…" : "Load URL"}
            </Button>
            <p className="text-muted-foreground text-center text-xs">
              MP3, WAV, OGG, FLAC, M4A + M3U/PLS playlists
            </p>
          </div>
        </TabsContent>
      </Tabs>

      {onCancel ? (
        <div className="border-border-subtle mt-auto flex justify-end border-t pt-2">
          <Button
            disabled={isLoading}
            onClick={onCancel}
            size="sm"
            variant="ghost"
          >
            Cancel
          </Button>
        </div>
      ) : null}
    </div>
  );
}
