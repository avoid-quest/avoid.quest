import { afterEach, beforeEach, expect, jest, mock, test } from "bun:test";

import { standIn } from "@/lib/test-values";

import { installSettingsTestDom } from "./settings-test-dom";

if (process.env.AVOID_QUEST_AUDIO_SETTINGS) {
  installSettingsTestDom();
  const speakerOf = (deviceId: string, label: string) => ({
    deviceId,
    kind: "audiooutput",
    label,
  });
  const hall = speakerOf("hall", "Hall");
  let speakers = [hall];
  let isAllowed = true;
  // Before it is allowed to, a browser gives no names.
  const mediaDevices = Object.assign(new window.EventTarget(), {
    enumerateDevices: () =>
      Promise.resolve(
        speakers.map((speaker) =>
          isAllowed ? speaker : { ...speaker, label: "" }
        )
      ),
  });
  class SpeakerContext {
    setSinkId() {
      return Promise.resolve();
    }
  }
  Object.defineProperty(navigator, "mediaDevices", { value: mediaDevices });
  Object.assign(globalThis, { AudioContext: SpeakerContext });
  Object.assign(window, { AudioContext: SpeakerContext });
  const { act, cleanup, fireEvent, render } =
    await import("@testing-library/react");
  const { modes } = await import("@/lib/player/current");
  const { initializeSettings } = await import("@/lib/collections/settings");
  const { saveOutputSettings } = await import("@/lib/output-routing");
  const { AudioSettings } = await import("./audio-settings");
  const choose = mock((patch: Parameters<typeof saveOutputSettings>[0]) => {
    saveOutputSettings(patch);
    return Promise.resolve();
  });
  const settle = () => act(() => jest.advanceTimersByTimeAsync(50));

  beforeEach(async () => {
    await initializeSettings();
    modes.setSpeakers = choose;
    choose.mockClear();
    jest.useFakeTimers();
  });
  afterEach(() => {
    cleanup();
    jest.runOnlyPendingTimers();
    jest.useRealTimers();
    speakers = [hall];
    isAllowed = true;
    modes.player = undefined;
    modes.setSpeakers = undefined;
  });

  test("a speaker that is chosen and isn't there has a name, not a number", async () => {
    modes.player = standIn<NonNullable<typeof modes.player>>({});
    const shows = async () => {
      const view = render(<AudioSettings />);
      await settle();
      const texts = ["Main output", "CUE output"].map((name) =>
        view.getByRole("combobox", { name }).textContent?.replace("▼", "")
      );
      view.unmount();
      return texts;
    };
    saveOutputSettings({ cueOutputId: "phones", mainOutputId: "hall" });
    expect(await shows()).toEqual(["Hall", "Unplugged"]);
    saveOutputSettings({ cueOutputId: "hall", mainOutputId: "phones" });
    expect(await shows()).toEqual(["Unplugged", "Hall"]);
    saveOutputSettings({ cueOutputId: "hall", mainOutputId: "default" });
    expect(await shows()).toEqual(["System default", "Hall"]);
  });

  test("nothing is called unplugged while no mode is on, from an incomplete list, or by default", async () => {
    const options = async () => {
      const view = render(<AudioSettings />);
      await settle();
      fireEvent.click(view.getByRole("combobox", { name: "Main output" }));
      await settle();
      const texts = view
        .getAllByRole("option")
        .map(({ textContent }) => textContent);
      view.unmount();
      return texts;
    };
    const plain = ["System default", "Hall"];
    saveOutputSettings({ cueOutputId: "hall", mainOutputId: "phones" });
    expect(await options()).toEqual(plain);
    modes.player = standIn<NonNullable<typeof modes.player>>({});
    expect(await options()).toEqual([...plain, "Unplugged"]);
    isAllowed = false;
    expect(await options()).toEqual(["System default", "Output hall"]);
    isAllowed = true;
    saveOutputSettings({ cueOutputId: "hall", mainOutputId: "default" });
    expect(await options()).toEqual(plain);
  });

  test("one that is gone gets its name once a mode is on, with the settings open since before", async () => {
    saveOutputSettings({ cueOutputId: "phones", mainOutputId: "hall" });
    const view = render(<AudioSettings />);
    await settle();
    const cue = view.getByRole("combobox", { name: "CUE output" });
    expect(cue.textContent).not.toContain("Unplugged");
    act(() => {
      modes.player = {} as NonNullable<typeof modes.player>;
    });
    expect(cue.textContent).toContain("Unplugged");
    act(() => {
      modes.player = undefined;
    });
    expect(cue.textContent).not.toContain("Unplugged");
  });

  test("a letter on the closed list picks a speaker, as the mouse does", async () => {
    modes.player = standIn<NonNullable<typeof modes.player>>({});
    saveOutputSettings({ cueOutputId: "hall", mainOutputId: "default" });
    speakers = [hall, speakerOf("phones", "Phones")];
    const view = render(<AudioSettings />);
    const picker = view.getByRole("combobox", { name: "Main output" });
    act(() => picker.focus());
    await settle();
    fireEvent.keyDown(picker, { key: "P" });
    await settle();
    expect(choose.mock.calls).toEqual([[{ mainOutputId: "phones" }]]);
  });

  test("one that is unplugged right after it was picked stays chosen, as the player goes back to it", async () => {
    modes.player = standIn<NonNullable<typeof modes.player>>({});
    saveOutputSettings({ cueOutputId: "hall", mainOutputId: "default" });
    speakers = [hall, speakerOf("phones", "Phones")];
    const view = render(<AudioSettings />);
    const picker = view.getByRole("combobox", { name: "Main output" });
    await settle();
    fireEvent.click(picker);
    await settle();
    const phones = view.getByRole("option", { name: "Phones" });
    fireEvent.pointerDown(phones);
    fireEvent.click(phones);
    await settle();
    expect(choose.mock.calls).toEqual([[{ mainOutputId: "phones" }]]);
    speakers = [hall];
    mediaDevices.dispatchEvent(new Event("devicechange"));
    await settle();
    expect(choose).toHaveBeenCalledTimes(1);
    expect(picker.textContent).toContain("Unplugged");
  });
} else {
  test("the speakers in the settings (isolated browser globals)", async () => {
    const child = Bun.spawn([process.execPath, "test", import.meta.path], {
      env: { ...process.env, AVOID_QUEST_AUDIO_SETTINGS: "1" },
      stderr: "pipe",
      stdout: "pipe",
      timeout: 5000,
    });
    const [stderr, exitCode] = await Promise.all([
      new Response(child.stderr).text(),
      child.exited,
    ]);
    expect({ errors: exitCode ? stderr : "", exitCode }).toEqual({
      errors: "",
      exitCode: 0,
    });
  });
}
