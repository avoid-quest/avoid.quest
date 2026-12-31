import { afterEach, beforeEach, expect, jest, mock, test } from "bun:test";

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
  let permissionState = "granted";
  void mock.module("@/lib/audio/audio-diagnostic", () => ({
    captureAudioDiagnostic: () => Promise.resolve({}),
  }));
  void mock.module("@/lib/audio/utils", () => ({
    isSinkIdSupported: () => true,
  }));
  void mock.module("@/lib/audio", () => ({
    useAudioDevices: () => ({
      isLoading: false,
      outputDevices: speakers,
      permissionState,
      refreshDevices: () => undefined,
      requestPermission: () => undefined,
    }),
  }));
  let chosen = { cueOutputId: "phones", mainOutputId: "hall" };
  void mock.module("@/lib/collections", () => ({
    getAudioSettings: () => chosen,
    getDelaySettings: () => ({ cueDelayMs: 0, mainDelayMs: 0 }),
  }));
  const choose = mock((mainOutputId: string) => {
    chosen = { ...chosen, mainOutputId };
    return Promise.resolve();
  });
  void mock.module("@/lib/dj-actions", () => ({
    applyMainOutputDevice: choose,
  }));
  const { act, cleanup, fireEvent, render } =
    await import("@testing-library/react");
  const { modes } = await import("@/lib/player/current");
  const { AudioSettings } = await import("./audio-settings");

  beforeEach(() => {
    jest.useFakeTimers();
  });
  afterEach(() => {
    cleanup();
    jest.runOnlyPendingTimers();
    jest.useRealTimers();
    speakers = [hall];
    permissionState = "granted";
    modes.player = undefined;
  });

  test("a speaker that is chosen and isn't there has a name, not a number", () => {
    modes.player = {} as NonNullable<typeof modes.player>;
    const shows = () => {
      const view = render(<AudioSettings />);
      const texts = ["Main output", "CUE output"].map((name) =>
        view.getByRole("combobox", { name }).textContent?.replace("▼", "")
      );
      view.unmount();
      return texts;
    };
    expect(shows()).toEqual(["Hall", "Unplugged"]);
    chosen = { cueOutputId: "hall", mainOutputId: "phones" };
    expect(shows()).toEqual(["Unplugged", "Hall"]);
    chosen = { cueOutputId: "hall", mainOutputId: "default" };
    expect(shows()).toEqual(["System default", "Hall"]);
  });

  test("nothing is called unplugged while no mode is on, from an incomplete list, or by default", async () => {
    const options = async () => {
      const view = render(<AudioSettings />);
      fireEvent.click(view.getByRole("combobox", { name: "Main output" }));
      await act(() => jest.advanceTimersByTimeAsync(50));
      const texts = view
        .getAllByRole("option")
        .map(({ textContent }) => textContent);
      view.unmount();
      return texts;
    };
    const plain = ["System default", "Hall"];
    chosen = { cueOutputId: "hall", mainOutputId: "phones" };
    expect(await options()).toEqual(plain);
    modes.player = {} as NonNullable<typeof modes.player>;
    expect(await options()).toEqual([...plain, "Unplugged"]);
    permissionState = "prompt";
    expect(await options()).toEqual(plain);
    permissionState = "granted";
    chosen = { cueOutputId: "hall", mainOutputId: "default" };
    expect(await options()).toEqual(plain);
  });

  test("a letter on the closed list picks a speaker, as the mouse does", async () => {
    modes.player = {} as NonNullable<typeof modes.player>;
    chosen = { cueOutputId: "hall", mainOutputId: "default" };
    speakers = [hall, speakerOf("phones", "Phones")];
    choose.mockClear();
    const view = render(<AudioSettings />);
    const picker = view.getByRole("combobox", { name: "Main output" });
    act(() => picker.focus());
    await act(() => jest.advanceTimersByTimeAsync(50));
    fireEvent.keyDown(picker, { key: "P" });
    await act(() => jest.advanceTimersByTimeAsync(50));
    expect(choose.mock.calls).toEqual([["phones"]]);
    choose.mockClear();
  });

  test("one that is unplugged right after it was picked stays chosen, as the player goes back to it", async () => {
    modes.player = {} as NonNullable<typeof modes.player>;
    chosen = { cueOutputId: "hall", mainOutputId: "default" };
    speakers = [hall, speakerOf("phones", "Phones")];
    const view = render(<AudioSettings />);
    const picker = view.getByRole("combobox", { name: "Main output" });
    const settle = () => act(() => jest.advanceTimersByTimeAsync(50));
    fireEvent.click(picker);
    await settle();
    const phones = view.getByRole("option", { name: "Phones" });
    fireEvent.pointerDown(phones);
    fireEvent.click(phones);
    await settle();
    expect(choose.mock.calls).toEqual([["phones"]]);
    speakers = [hall];
    view.rerender(<AudioSettings />);
    await settle();
    expect(choose).toHaveBeenCalledTimes(1);
    expect(picker.textContent).toContain("Unplugged");
  });
} else {
  test("the speakers in the settings (isolated module mocks)", async () => {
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
