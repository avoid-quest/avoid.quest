import type {
  MainOutputRoutingSnapshot,
  OutputRoutingSettings,
} from "./output-routing.js";

type DjOutputDeviceActionOptions = {
  disableCueDecks: () => void;
  reconcileSingleRouting: () => Promise<void>;
  routing: {
    applyMainSettings: (
      patch: Pick<OutputRoutingSettings, "mainOutputId">
    ) => Promise<Pick<MainOutputRoutingSnapshot, "cueOutputCleared">>;
    applySettings: (
      patch: Pick<OutputRoutingSettings, "cueOutputId">
    ) => Promise<Pick<MainOutputRoutingSnapshot, "settings">>;
  };
};

export function createDjOutputDeviceActions({
  disableCueDecks,
  reconcileSingleRouting,
  routing,
}: DjOutputDeviceActionOptions) {
  return {
    async applyCueOutputDevice(deviceId: string | null): Promise<void> {
      const state = await routing.applySettings({ cueOutputId: deviceId });
      if (state.settings.cueOutputId === null) {
        disableCueDecks();
      }
    },
    async applyMainOutputDevice(deviceId: string): Promise<void> {
      const state = await routing.applyMainSettings({
        mainOutputId: deviceId,
      });
      if (state.cueOutputCleared) {
        disableCueDecks();
      }
      await reconcileSingleRouting();
    },
  };
}
