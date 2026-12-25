import { beforeEach, describe, expect, test } from "bun:test";

import {
  getAudioSettings,
  getDelaySettings,
  initializeSettings,
  settingsCollection,
} from "./collections/settings";
import { saveOutputSettings } from "./output-routing";

const NONE = {
  cueDelayMs: 0,
  cueOutputId: null,
  mainDelayMs: 0,
  mainOutputId: "default",
};

describe("how the speakers are set", () => {
  beforeEach(async () => {
    await settingsCollection.stateWhenReady();
    await initializeSettings();
    saveOutputSettings(NONE);
  });

  test("is saved, each field by itself", () => {
    saveOutputSettings({ mainOutputId: "speakers" });
    saveOutputSettings({ cueOutputId: "phones" });
    saveOutputSettings({ mainDelayMs: 40 });
    expect(getAudioSettings()).toMatchObject({
      cueOutputId: "phones",
      mainOutputId: "speakers",
    });
    expect(getDelaySettings()).toEqual({ cueDelayMs: 0, mainDelayMs: 40 });
  });

  test("a delay stays between 0 and 500 ms", () => {
    saveOutputSettings({ cueDelayMs: -5, mainDelayMs: 900 });
    expect(getDelaySettings()).toEqual({ cueDelayMs: 0, mainDelayMs: 500 });
  });

  test("the speaker of the cue as the main one takes the cue away", () => {
    saveOutputSettings({ cueOutputId: "phones" });
    saveOutputSettings({ mainOutputId: "phones" });
    expect(getAudioSettings()).toMatchObject({
      cueOutputId: null,
      mainOutputId: "phones",
    });
  });
});
