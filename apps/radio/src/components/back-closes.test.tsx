/** biome-ignore-all lint/performance/noJsxPropsBind: test harnesses pass inline handlers */
import { afterAll, afterEach, expect, mock, test } from "bun:test";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactElement, ReactNode } from "react";

import type { Radio } from "@/lib/audio";

import { installAnimationTestEnvironment } from "./radio/dj/shared/animation-test-utils";
import type { NodeActions } from "./radio/node/node-actions";

const environment = installAnimationTestEnvironment();
// React DOM checks for input events when it loads, so it loads after the DOM.
const { act, cleanup, fireEvent, render, waitFor } =
  await import("@testing-library/react");
const { EffectPicker } = await import("./audio/effect-picker");
const { ConfirmDeleteDialog } = await import("./radio/confirm-delete-dialog");
const { ConnectDialog } = await import("./radio/node/connect-dialog");
const { NodeActionsProvider } = await import("./radio/node/node-actions");
const { NodeInspector } = await import("./radio/node/node-inspector");
const { NodePalette } = await import("./radio/node/node-palette");
const { RewireDialog } = await import("./radio/node/rewire-dialog");
const { RadioNowPlaying, RadioNowPlayingDetailsButton } =
  await import("./radio/radio-now-playing");
const { RadioDialog } = await import("./settings/radio-dialog");
const { SettingsButton } = await import("./settings/settings-button");
const { createNodeStore } = await import("@/lib/node-graph/node-store");
const { buildNodeGraphFromTemplate } =
  await import("@/lib/node-graph/templates");

const radio: Radio = {
  enabled: true,
  id: "kexp",
  name: "KEXP",
  streamUrl: "https://radio.example/kexp.mp3",
};
const store = createNodeStore(
  buildNodeGraphFromTemplate("start-from-multiple", { saved: [radio] })
);
const nodeId =
  store.state.graph?.nodes.find((node) => node.type === "station")?.id ?? "";
const edgeId = store.state.graph?.edges[0]?.id ?? "";

const client = new QueryClient();
const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={client}>{children}</QueryClientProvider>
);

const nothing = () => undefined;
const nodeActions: NodeActions = {
  fillSource: async () => undefined,
  fillStation: async () => undefined,
  fillStationFromUrl: async () => null,
  handleDeleteRadio: nothing,
  handleEditRadio: nothing,
  handleSaveSessionRadio: nothing,
  handleToggleRadio: async () => undefined,
  inspectNode: nothing,
  radios: [],
  removeNode: nothing,
  revealNode: nothing,
  saveDiscoveredStation: nothing,
  selectDiscoveredForStation: nothing,
  swapEffect: nothing,
};

/** The step in the history is taken, or left, a moment later. */
const settled = () => act(() => Bun.sleep(40));

/** Once what is open has its step in the history, which kit marks there. */
async function goBack() {
  await waitFor(() =>
    expect(window.history.state).toMatchObject({ "avoid-quest:open": 1 })
  );
  window.history.back();
}

afterEach(async () => {
  cleanup();
  client.clear();
  await settled();
});
afterAll(() => environment.restore());

const dialogs: Record<string, (close: () => void) => ReactElement> = {
  "a cable's new end": (close) => (
    <RewireDialog edgeId={edgeId} onClose={close} store={store} />
  ),
  "a node's cables": (close) => (
    <ConnectDialog nodeId={nodeId} onClose={close} store={store} />
  ),
  "a node's settings on a phone": (close) => (
    <NodeActionsProvider value={nodeActions}>
      <NodeInspector isPhone nodeId={nodeId} onClose={close} store={store} />
    </NodeActionsProvider>
  ),
  "Node's palette": (close) => (
    <NodePalette
      onClose={close}
      onLoadTemplate={() => undefined}
      radios={[radio]}
      request={{}}
      store={store}
    />
  ),
  "the effect picker": (close) => (
    <EffectPicker onClose={close} onSelect={() => undefined} />
  ),
  "the question before a station goes": (close) => (
    <ConfirmDeleteDialog onCancel={close} onConfirm={close} radio={radio} />
  ),
  "the station form": (close) => (
    <RadioDialog mode="edit" onOpenChange={close} open radio={radio} />
  ),
};

test.each(Object.keys(dialogs))("Back closes %s", async (name) => {
  const close = mock();
  render(dialogs[name]?.(close) ?? null, { wrapper });
  await settled();
  expect(close).not.toHaveBeenCalled();
  await goBack();
  await waitFor(() => expect(close).toHaveBeenCalledTimes(1));
});

test.each([
  ["Details for KEXP", <RadioNowPlayingDetailsButton key="" radio={radio} />],
  ["Details for KEXP", <RadioNowPlaying key="" radio={radio} />],
  ["Open settings", <SettingsButton key="" />],
])("Back closes what %s opened: %#", async (name, ui) => {
  const view = render(ui, { wrapper });
  const [trigger] = view.getAllByRole("button", { name });
  fireEvent.click(trigger ?? view.container);
  await goBack();
  await waitFor(() =>
    expect(trigger?.getAttribute("aria-expanded")).toBe("false")
  );
});
