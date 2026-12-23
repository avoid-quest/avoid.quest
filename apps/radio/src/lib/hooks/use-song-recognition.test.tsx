import { afterAll, beforeAll, expect, test } from "bun:test";

import { cleanup, renderHook } from "@testing-library/react";
// @ts-expect-error jsdom types are not installed in this workspace.
import { JSDOM } from "jsdom";

import { useSongRecognition } from "./use-song-recognition";

const originals = new Map<string, PropertyDescriptor | undefined>();

beforeAll(() => {
  const { window } = new JSDOM("<!doctype html>", {
    url: "https://radio.test",
  });
  for (const [key, value] of Object.entries({
    document: window.document,
    HTMLElement: window.HTMLElement,
    IS_REACT_ACT_ENVIRONMENT: true,
    navigator: window.navigator,
    window,
  })) {
    originals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, {
      configurable: true,
      value,
      writable: true,
    });
  }
});

afterAll(() => {
  cleanup();
  for (const [key, descriptor] of originals) {
    if (descriptor) {
      Object.defineProperty(globalThis, key, descriptor);
    } else {
      Reflect.deleteProperty(globalThis, key);
    }
  }
});

const outputs = (mainOutputId: string, mainDelayMs: number) => ({
  cueOutputId: null,
  delay: { cueDelayMs: 0, mainDelayMs },
  mainOutputId,
});

test("offers song identification only while Single plays through Web Audio", () => {
  const { rerender, result } = renderHook(
    (audio) => useSongRecognition("sound-1", audio),
    { initialProps: outputs("default", 0) }
  );
  expect(result.current).toBeNull();

  rerender(outputs("default", 20));
  expect(result.current).toMatchObject({ phase: "idle", soundId: "sound-1" });

  rerender(outputs("headphones", 0));
  expect(result.current).toMatchObject({ phase: "idle", soundId: "sound-1" });

  rerender(outputs("default", 0));
  expect(result.current).toBeNull();
});
