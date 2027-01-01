import {
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
  useIsMobile,
} from "@avoid.quest/ui";

import type { ChannelSelection } from "@/lib/audio";
import { useDjError } from "@/lib/stores/dj-runtime-store";

import { useDeckContext } from "./deck-context";

/** Shows what a press opened below the edge. Fits it all, nothing moves. */
function revealSection(event: React.AnimationEvent<HTMLElement>) {
  // An animation inside the section says so here, too.
  if (event.target === event.currentTarget) {
    event.currentTarget.parentElement?.scrollIntoView({ block: "nearest" });
  }
}

export function AccordionSection({
  value,
  title,
  note,
  children,
}: {
  value: string;
  title: string;
  /** Stands beside the title, where it moves nothing. There is room for two lines. */
  note?: string | null;
  children: React.ReactNode;
}) {
  // On a computer the deck would jump away under the mouse.
  const isMobile = useIsMobile(1024);
  return (
    <AccordionItem
      // oxlint-disable-next-line shadcn/no-restyle -- kit: an Accordion is a list of lines; a deck's sections are boxes, like its channel strip above them. An Accordion of boxes would replace this and the trigger's.
      className="border-border-subtle bg-muted/30 rounded-md border not-first:mt-1"
      value={value}
    >
      <div className="relative">
        {/* oxlint-disable-next-line shadcn/no-restyle -- kit: a trigger reaches from edge to edge and is underlined under the pointer; in a box its words stand clear of the edge. */}
        <AccordionTrigger className="px-2 py-2 text-xs hover:no-underline">
          {title}
        </AccordionTrigger>
        {note ? (
          <div className="text-destructive pointer-events-none absolute inset-y-0 right-8 left-20 flex items-center justify-end text-right text-xs leading-tight text-balance">
            <p role="alert">{note}</p>
          </div>
        ) : null}
      </div>
      <AccordionContent onAnimationEnd={isMobile ? revealSection : undefined}>
        <div className="-mb-0.5 px-2">{children}</div>
      </AccordionContent>
    </AccordionItem>
  );
}

/** A deck's effects, and why nobody hears them, unless the deck has something worse to say. */
export function EffectsSection({ children }: { children: React.ReactNode }) {
  const { deckId, effects, isArriving } = useDeckContext();
  const trouble = useDjError(deckId);
  const why = useDjError(`${deckId}:effects`);
  return (
    <AccordionSection
      note={isArriving || trouble ? null : why}
      title={`Effects${effects.length > 0 ? ` (${effects.length})` : ""}`}
      value="effects"
    >
      {children}
    </AccordionSection>
  );
}

type ChannelOption = {
  key: string;
  label: string;
  selection: ChannelSelection;
};

export function serializeSelection(s: ChannelSelection): string {
  return `${s.left}:${s.right}`;
}

export function deserializeSelection(key: string): ChannelSelection {
  const [left, right] = key.split(":").map(Number);
  return { left: left ?? 0, right: right ?? 1 };
}

export function buildChannelOptions(channelCount: number): ChannelOption[] {
  const options: ChannelOption[] = [];
  for (let index = 0; index + 1 < channelCount; index += 2) {
    const selection = { left: index, right: index + 1 };
    options.push({
      key: serializeSelection(selection),
      label: `Ch ${index + 1}+${index + 2} (Stereo)`,
      selection,
    });
  }
  for (let index = 0; index < channelCount; index += 1) {
    const selection = { left: index, right: index };
    options.push({
      key: serializeSelection(selection),
      label: `Ch ${index + 1} (Mono)`,
      selection,
    });
  }
  return options;
}
