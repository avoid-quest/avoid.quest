import { afterEach, expect, mock, test } from "bun:test";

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
  mock.module("@/lib/audio", () => ({
    captureMobileAudioDiagnostic: () => Promise.resolve({}),
    useAudioDevices: () => ({
      isLoading: false,
      outputDevices: speakers,
      permissionState,
      refreshDevices: () => undefined,
      requestPermission: () => undefined,
    }),
  }));
  let chosen = { cueOutputId: "phones", mainOutputId: "hall" };
  mock.module("@/lib/collections", () => ({
    getAudioSettings: () => chosen,
    getDelaySettings: () => ({ cueDelayMs: 0, mainDelayMs: 0 }),
  }));
  mock.module("@/lib/output-routing.js", () => ({
    getOutputRouting: () => ({
      getSnapshot: () => ({ sinkSelectionSupported: true }),
    }),
  }));
  const choose = mock((mainOutputId: string) => {
    chosen = { ...chosen, mainOutputId };
    return Promise.resolve();
  });
  mock.module("@/lib/dj-actions", () => ({ applyMainOutputDevice: choose }));
  const { act, cleanup, fireEvent, render } =
    await import("@testing-library/react");
  const { onPlayer } = await import("@/lib/on-player/current");
  const { AudioSettings } = await import("./audio-settings");

  afterEach(() => {
    cleanup();
    speakers = [hall];
    permissionState = "granted";
    onPlayer.player = undefined;
  });

  test("a speaker that is chosen and isn't there has a name, not a number", () => {
    onPlayer.player = {} as NonNullable<typeof onPlayer.player>;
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

  test("nothing is called unplugged without the new player, from an incomplete list, or by default", async () => {
    const options = async () => {
      const view = render(<AudioSettings />);
      fireEvent.click(view.getByRole("combobox", { name: "Main output" }));
      await act(() => Bun.sleep(50));
      const texts = view
        .getAllByRole("option")
        .map(({ textContent }) => textContent);
      view.unmount();
      return texts;
    };
    const plain = ["System default", "Hall"];
    chosen = { cueOutputId: "hall", mainOutputId: "phones" };
    expect(await options()).toEqual(plain);
    onPlayer.player = {} as NonNullable<typeof onPlayer.player>;
    expect(await options()).toEqual([...plain, "Unplugged"]);
    permissionState = "prompt";
    expect(await options()).toEqual(plain);
    permissionState = "granted";
    chosen = { cueOutputId: "hall", mainOutputId: "default" };
    expect(await options()).toEqual(plain);
  });

  test("a letter on the closed list picks a speaker, as the mouse does", async () => {
    onPlayer.player = {} as NonNullable<typeof onPlayer.player>;
    chosen = { cueOutputId: "hall", mainOutputId: "default" };
    speakers = [hall, speakerOf("phones", "Phones")];
    choose.mockClear();
    const view = render(<AudioSettings />);
    const picker = view.getByRole("combobox", { name: "Main output" });
    act(() => picker.focus());
    await act(() => Bun.sleep(50));
    fireEvent.keyDown(picker, { key: "P" });
    await act(() => Bun.sleep(50));
    expect(choose.mock.calls).toEqual([["phones"]]);
    choose.mockClear();
  });

  test("one that is unplugged right after it was picked stays chosen, as the player goes back to it", async () => {
    onPlayer.player = {} as NonNullable<typeof onPlayer.player>;
    chosen = { cueOutputId: "hall", mainOutputId: "default" };
    speakers = [hall, speakerOf("phones", "Phones")];
    const view = render(<AudioSettings />);
    const picker = view.getByRole("combobox", { name: "Main output" });
    const settle = () => act(() => Bun.sleep(50));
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
      timeout: 20_000,
    });
    const [stderr, exitCode] = await Promise.all([
      new Response(child.stderr).text(),
      child.exited,
    ]);
    expect({ errors: exitCode ? stderr : "", exitCode }).toEqual({
      errors: "",
      exitCode: 0,
    });
  }, 25_000);
}
