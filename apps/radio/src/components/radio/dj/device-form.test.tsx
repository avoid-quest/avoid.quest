import { afterAll, afterEach, expect, mock, test } from "bun:test";

import { act, cleanup, fireEvent, render } from "@testing-library/react";

import { installAnimationTestEnvironment } from "./shared/animation-test-utils";

const environment = installAnimationTestEnvironment();
const { DeviceForm } = await import("./device-form");

afterEach(cleanup);
afterAll(() => environment.restore());

const input = (deviceId: string) => ({
  deviceId,
  groupId: "",
  kind: "audioinput",
  label: `${deviceId} in`,
});

test("the first input is chosen, and stays when another is plugged in before it", async () => {
  let plugged = [input("mic")];
  const devices = Object.assign(new window.EventTarget(), {
    enumerateDevices: () => Promise.resolve(plugged),
  });
  Object.defineProperty(navigator, "mediaDevices", {
    configurable: true,
    value: devices,
  });
  const onLoad = mock();
  const view = render(<DeviceForm onLoad={onLoad} />);
  const load = async () =>
    fireEvent.click(await view.findByRole("button", { name: "Load input" }));

  await load();
  expect(onLoad).toHaveBeenLastCalledWith("mic", "mic in");

  plugged = [input("line"), input("mic")];
  await act(() => {
    devices.dispatchEvent(new Event("devicechange"));
    return Promise.resolve();
  });
  await load();
  expect(onLoad).toHaveBeenLastCalledWith("mic", "mic in");
});
