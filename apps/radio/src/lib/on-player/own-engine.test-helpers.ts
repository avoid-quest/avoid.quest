import { afterEach, beforeEach, spyOn } from "bun:test";

import * as playerSwitch from "./switch";

/** What follows tests Radio's own engine, which a tab has with `?engine=radio`. */
export function onOwnEngine(): void {
  let isOn: ReturnType<typeof spyOn<typeof playerSwitch, "isOnPlayer">>;
  beforeEach(() => {
    isOn = spyOn(playerSwitch, "isOnPlayer").mockReturnValue(false);
  });
  afterEach(() => isOn.mockRestore());
}
