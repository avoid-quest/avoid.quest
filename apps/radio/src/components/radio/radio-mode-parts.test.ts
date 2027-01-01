import { expect, mock, test } from "bun:test";

import { loadedModes, loadMode } from "./radio-mode-loader";

const Screen = () => null;

test.each([
  ["the screen", 0],
  ["its player", 1],
  ["what starts it", 2],
])(
  "a mode without %s fails as a whole, and is asked for again",
  async (_, missing) => {
    delete loadedModes.node;
    let isOffline = true;
    const part = (index: number) =>
      mock(() =>
        isOffline && index === missing
          ? Promise.reject(new TypeError("Failed to fetch"))
          : Promise.resolve(Screen)
      );
    const parts = [part(0), part(1), part(2)] as const;
    const load = loadMode("node", ...parts);

    await expect(load()).rejects.toThrow("Failed to fetch");
    expect(loadedModes).not.toHaveProperty("node");

    isOffline = false;
    await load();
    expect(loadedModes).toHaveProperty("node", Screen);
    for (const each of parts) {
      expect(each).toHaveBeenCalledTimes(2);
    }
  }
);
