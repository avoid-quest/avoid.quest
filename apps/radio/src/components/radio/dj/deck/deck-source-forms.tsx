// biome-ignore-all lint/performance/noJsxPropsBind: React Compiler stabilizes component handlers
import { Button } from "@avoid.quest/ui";

import type { Radio } from "@/lib/audio";
import type { DeckId } from "@/lib/dj-deck";
import type { useDeckAState } from "@/lib/hooks/use-deck-state";
import type { Platform, PlatformMetadata } from "@/lib/platform-types";
import { showArrivalOn } from "@/lib/stores/deck-arrival-store";

import { BrowserAudioForm } from "../../browser-audio-form";
import { DeviceForm } from "../device-form";
import { DjRadioList } from "../dj-radio-list";
import { ExternalSearch } from "../external-search";
import { FileForm } from "../file-form";
import { getChangeSourceSearchPlatform } from "./deck-panel-helpers";
import type { DeckPanelContentKind } from "./deck-panel-helpers";

type LoadSource = ReturnType<typeof useDeckAState>["loadSource"];

/** What the forms put on a deck. A file tells why it failed, or null. */
export function deckLoads(loadSource: LoadSource) {
  const loadFile = async (
    intent: Extract<
      Parameters<LoadSource>[0],
      { type: "file" | "files" | "static-audio-url" }
    >
  ): Promise<string | null> => {
    const result = await loadSource(intent);
    return result.type === "failed" ? result.message : null;
  };
  return {
    browserTab: async (sourceUrl: string, deviceLabel: string) => {
      await loadSource({
        capture: "display",
        deviceId: "display",
        deviceLabel,
        sourceUrl,
        type: "device-input",
      });
    },
    device: async (deviceId: string, deviceLabel: string) => {
      await loadSource({ deviceId, deviceLabel, type: "device-input" });
    },
    file: (file: File) => loadFile({ file, type: "file" }),
    files: (files: readonly File[]) => loadFile({ files, type: "files" }),
    item: async (radio: Radio) => {
      await loadSource({ autoPlay: false, radio, type: "track" });
    },
    url: (url: string) => loadFile({ type: "static-audio-url", url }),
  };
}

type DeckLoads = ReturnType<typeof deckLoads>;

type FormProps = {
  deckId: DeckId;
  loads: DeckLoads;
  searchRadios: Radio[];
};

const SEARCHED = [
  "bandcamp",
  "mixcloud",
  "radio-shows",
  "soundcloud",
  "youtube",
  "radiogarden",
] as const;

/** The form for a kind of source that was picked for the deck, and has yet to say which. */
export function PendingSourceForm({
  deckId,
  kind,
  loads,
  onCancel,
  platform,
  searchRadios,
}: FormProps & {
  kind: Exclude<DeckPanelContentKind, "empty" | "loaded">;
  onCancel: () => void;
  platform: Platform | undefined;
}) {
  switch (kind) {
    case "pending-browser": {
      return <BrowserAudioForm onCancel={onCancel} onLoad={loads.browserTab} />;
    }
    case "pending-device": {
      return <DeviceForm onCancel={onCancel} onLoad={loads.device} />;
    }
    case "pending-file": {
      return (
        <FileForm
          onCancel={onCancel}
          onLoad={loads.file}
          onLoadFiles={loads.files}
          onLoadUrl={loads.url}
        />
      );
    }
    case "pending-external": {
      const searched = SEARCHED.find((known) => known === platform) ?? "all";
      return (
        <ExternalSearch
          initialPlatform={searched}
          key={searched}
          onArriving={showArrivalOn(deckId)}
          onCancel={onCancel}
          onLoad={loads.item}
          radios={searchRadios}
        />
      );
    }
    default: {
      return kind satisfies never;
    }
  }
}

/** The forms that change what is on a deck. */
export type SourceForm = "device" | "file" | "picker" | "url";

/** `form`, if it fits what is on the deck. */
export function fittingForm(
  form: SourceForm | null,
  metadata: PlatformMetadata | undefined,
  isFileSource: boolean
): SourceForm | null {
  const fits: Record<SourceForm, boolean> = {
    device: metadata?.platform === "device-input",
    file: isFileSource,
    picker: true,
    url: getChangeSourceSearchPlatform(metadata) !== null,
  };
  return form && fits[form] ? form : null;
}

export function SourceChangeForm({
  deckId,
  form,
  loads,
  metadata,
  onClose,
  radios,
  searchRadios,
}: FormProps & {
  form: SourceForm;
  metadata: PlatformMetadata | undefined;
  onClose: () => void;
  radios: Radio[];
}) {
  // The form stays open until the new file loads, so a failure shows in it with what was typed.
  const closeOnLoad = async (
    loading: Promise<string | null>
  ): Promise<string | null> => {
    const failure = await loading;
    if (!failure) {
      onClose();
    }
    return failure;
  };
  switch (form) {
    case "file": {
      return (
        <FileForm
          onCancel={onClose}
          onLoad={(file) => closeOnLoad(loads.file(file))}
          onLoadFiles={(files) => closeOnLoad(loads.files(files))}
          onLoadUrl={(url) => closeOnLoad(loads.url(url))}
        />
      );
    }
    case "picker": {
      return (
        <div className="flex h-full min-h-0 flex-col gap-2">
          <div className="flex min-h-0 flex-1 flex-col">
            <DjRadioList
              deckId={deckId}
              onSongLoaded={onClose}
              radios={radios}
            />
          </div>
          <div className="border-border-subtle flex justify-end border-t pt-2">
            <Button onClick={onClose} size="sm" variant="ghost">
              Cancel
            </Button>
          </div>
        </div>
      );
    }
    case "url": {
      const platform = getChangeSourceSearchPlatform(metadata) ?? "all";
      return (
        <ExternalSearch
          initialPlatform={platform}
          key={platform}
          onArriving={showArrivalOn(deckId)}
          onCancel={onClose}
          onLoad={async (radio) => {
            await loads.item(radio);
            onClose();
          }}
          radios={searchRadios}
        />
      );
    }
    case "device": {
      return (
        <DeviceForm
          onCancel={onClose}
          onLoad={async (deviceId, deviceLabel) => {
            await loads.device(deviceId, deviceLabel);
            onClose();
          }}
        />
      );
    }
    default: {
      return form satisfies never;
    }
  }
}
