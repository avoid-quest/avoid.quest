// biome-ignore-all lint/performance/noJsxPropsBind: React Compiler stabilizes component handlers

import { captureError } from "@avoid.quest/error";
import {
  Button,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Spinner,
} from "@avoid.quest/ui";
import { CheckCircleIcon, LinkIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { stationIntake } from "@/lib/stations/external-station-workflow";
import type { StationPage } from "@/lib/stations/station-page";
import { notifyStationSave } from "@/lib/stations/station-save-notification";
import { stationPage } from "@/utils/station-page.functions";

import { InlineError } from "../radio/inline-error";
import { RadioFieldPreview } from "./radio-field-preview";
import { StationField } from "./station-field";

type RadioFromUrlTabProps = {
  onSuccess: () => void;
};

const firstStreamUrl = ({ streams }: StationPage) => streams[0]?.url ?? "";

function missingFields({ description, logoUrl, name, streams }: StationPage) {
  return [
    !name && "Name",
    streams.length === 0 && "Stream URL",
    !logoUrl && "Logo URL",
    !description && "Description",
  ].filter((label) => label !== false);
}

type ScrapedStationEditorProps = {
  data: StationPage;
  description: string;
  isAdding: boolean;
  logoUrl: string;
  name: string;
  onAdd: () => void;

  onDescriptionChange: (event: React.ChangeEvent<HTMLInputElement>) => void;
  onLogoUrlChange: (event: React.ChangeEvent<HTMLInputElement>) => void;
  onNameChange: (event: React.ChangeEvent<HTMLInputElement>) => void;
  onStreamUrlChange: (event: React.ChangeEvent<HTMLInputElement>) => void;
  setStreamUrl: (value: string) => void;
  streamUrl: string;
};

/** The page said so itself, in one or more ways. */
function Found({ options = 1 }: { options?: number }) {
  return (
    <span className="text-primary flex items-center gap-1 text-xs">
      <CheckCircleIcon className="size-3" />
      Found {options > 1 ? `(${options} options)` : ""}
    </span>
  );
}

function ScrapedStationEditor({
  data,
  description,
  isAdding,
  logoUrl,
  name,
  onAdd,
  onDescriptionChange,
  onLogoUrlChange,
  onNameChange,
  onStreamUrlChange,
  setStreamUrl,
  streamUrl,
}: ScrapedStationEditorProps) {
  const { streams } = data;
  const missing = missingFields(data);

  return (
    <div className="space-y-4 rounded-md border p-4">
      <div className="space-y-3">
        <StationField
          controlId="url-name"
          label={
            <>
              Name
              {data.name ? <Found /> : null}
            </>
          }
        >
          <Input
            id="url-name"
            onChange={onNameChange}
            placeholder="Radio station name"
            value={name}
          />
        </StationField>

        <StationField
          controlId="url-stream"
          label={
            <>
              Stream URL
              {streams.length > 0 ? <Found options={streams.length} /> : null}
            </>
          }
        >
          {streams.length > 1 ? (
            <Select
              onValueChange={(value) => {
                if (value !== null) {
                  setStreamUrl(value);
                }
              }}
              value={streamUrl || null}
            >
              <SelectTrigger className="w-full" id="url-stream">
                <SelectValue placeholder="Select a stream URL" />
              </SelectTrigger>
              <SelectContent>
                {streams.map((stream) => (
                  <SelectItem key={stream.url} value={stream.url}>
                    {stream.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : (
            <Input
              id="url-stream"
              onChange={onStreamUrlChange}
              placeholder="https://stream.example.com/live.mp3"
              value={streamUrl}
            />
          )}
        </StationField>

        <StationField controlId="url-logo" label="Logo URL">
          <Input
            id="url-logo"
            onChange={onLogoUrlChange}
            placeholder="https://example.com/logo.png"
            value={logoUrl}
          />
        </StationField>

        <StationField controlId="url-description" label="Description">
          <Input
            id="url-description"
            onChange={onDescriptionChange}
            placeholder="Radio station description"
            value={description}
          />
        </StationField>
      </div>

      <div className="grid gap-3 border-t pt-3 sm:grid-cols-2">
        {logoUrl ? (
          <div className="space-y-1">
            <div className="text-muted-foreground text-xs font-medium">
              Logo
            </div>
            <RadioFieldPreview
              field="logoUrl"
              radioName={name || "Radio"}
              value={logoUrl}
            />
          </div>
        ) : null}
        {streamUrl ? (
          <div className="space-y-1">
            <div className="text-muted-foreground text-xs font-medium">
              Stream
            </div>
            <RadioFieldPreview
              field="streamUrl"
              radioName={name || "Radio"}
              value={streamUrl}
            />
          </div>
        ) : null}
      </div>

      {missing.length > 0 ? (
        <div className="border-t pt-3">
          <p className="text-muted-foreground text-xs">
            Couldn&apos;t detect: {missing.join(", ")}
          </p>
        </div>
      ) : null}

      <Button
        className="w-full"
        disabled={isAdding || !name.trim() || !streamUrl.trim()}
        onClick={onAdd}
      >
        {isAdding ? "Adding…" : "Add station"}
      </Button>
    </div>
  );
}

export function RadioFromUrlTab({ onSuccess }: RadioFromUrlTabProps) {
  const [url, setUrl] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [scrapedData, setScrapedData] = useState<StationPage | null>(null);

  const [fetchedSource, setFetchedSource] = useState<string | null>(null);

  // Editable fields after scrape
  const [name, setName] = useState("");
  const [streamUrl, setStreamUrl] = useState("");
  const [logoUrl, setLogoUrl] = useState("");
  const [description, setDescription] = useState("");
  const [isAdding, setIsAdding] = useState(false);

  const handleFetch = async () => {
    setScrapedData(null);
    setFetchedSource(null);
    if (!URL.canParse(url)) {
      setError("Enter a valid URL");
      return;
    }

    setIsLoading(true);
    setError(null);
    setScrapedData(null);

    try {
      const result = await stationPage({ data: { url: url.trim() } });
      if (result.ok) {
        setFetchedSource(url);
        setScrapedData(result.data);
        setName(result.data.name);
        setStreamUrl(firstStreamUrl(result.data));
        setLogoUrl(result.data.logoUrl);
        setDescription(result.data.description);
      } else {
        setError("Couldn't reach that site");
      }
    } catch {
      setError("Couldn't reach that site");
    }
    setIsLoading(false);
  };

  const handleAdd = async () => {
    if (!scrapedData || fetchedSource !== url) {
      return;
    }
    if (!(name.trim() && streamUrl.trim())) {
      toast.error("Name and Stream URL are required");
      return;
    }

    setIsAdding(true);
    try {
      const result = await stationIntake.save({
        fields: {
          description,
          logoUrl,
          name,
          streamUrl,
          websiteUrl: url,
        },
        origin: "website",
      });

      if (result.ok) {
        notifyStationSave(result.data, `Added "${name.trim()}"`);
        onSuccess();
      } else {
        toast.error(result.error.message);
      }
    } catch (saveError) {
      captureError(saveError, {
        operation: "radio-from-url.add",
        surface: "ui",
      });
      toast.error("Couldn't add station");
    }
    setIsAdding(false);
  };

  const handleUrlChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    setUrl(event.target.value);
    setScrapedData(null);
    setFetchedSource(null);
    setError(null);
  };
  const handleNameChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    setName(event.target.value);
  };
  const handleStreamUrlChange = (
    event: React.ChangeEvent<HTMLInputElement>
  ) => {
    setStreamUrl(event.target.value);
  };
  const handleLogoUrlChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    setLogoUrl(event.target.value);
  };
  const handleDescriptionChange = (
    event: React.ChangeEvent<HTMLInputElement>
  ) => {
    setDescription(event.target.value);
  };

  const handleSubmit = (event: React.SubmitEvent) => {
    event.preventDefault();
    if (!isLoading && url.trim()) {
      void handleFetch();
    }
  };

  return (
    <div className="space-y-4">
      {/* URL Input */}
      <form className="flex gap-2" onSubmit={handleSubmit}>
        <div className="relative flex-1">
          <LinkIcon className="text-muted-foreground absolute top-1/2 left-3 size-4 -translate-y-1/2" />
          <Input
            // oxlint-disable-next-line shadcn/no-restyle -- kit: an Input has no place for a sign, and in an InputGroup both would fade twice while it loads. An InputGroup that fades once would replace this.
            className="pl-9"
            disabled={isLoading}
            onChange={handleUrlChange}
            placeholder="https://example-radio.com"
            value={url}
          />
        </div>
        <Button disabled={isLoading || !url.trim()} type="submit">
          {isLoading ? (
            <>
              <Spinner />
              Fetching…
            </>
          ) : (
            "Fetch"
          )}
        </Button>
      </form>

      {error ? <InlineError>{error}</InlineError> : null}

      {/* Scraped Results */}
      {scrapedData ? (
        <ScrapedStationEditor
          data={scrapedData}
          description={description}
          isAdding={isAdding}
          logoUrl={logoUrl}
          name={name}
          onAdd={handleAdd}
          onDescriptionChange={handleDescriptionChange}
          onLogoUrlChange={handleLogoUrlChange}
          onNameChange={handleNameChange}
          onStreamUrlChange={handleStreamUrlChange}
          setStreamUrl={setStreamUrl}
          streamUrl={streamUrl}
        />
      ) : null}
    </div>
  );
}
