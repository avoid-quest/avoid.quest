import { describe, expect, mock, test } from "bun:test";

import { FakeSpeakerContext } from "./fake-audio-nodes";
import { keepSpeed } from "./stream-speaker";

function setUp(state: AudioContextState = "running") {
  const context = new FakeSpeakerContext();
  context.state = state;
  const destination = context.createMediaStreamDestination();
  const calls: string[] = [];
  const element = {
    play: mock(() => {
      calls.push("play");
      return Promise.resolve();
    }),
    get srcObject(): unknown {
      return destination.stream;
    },
    set srcObject(stream: unknown) {
      calls.push(stream === destination.stream ? "stream" : "something else");
    },
  };
  const release = keepSpeed(
    destination,
    element as unknown as HTMLAudioElement
  );
  const [silence] = context.constantSources;
  return { calls, context, destination, element, release, silence };
}

describe("keepSpeed", () => {
  test("feeds the stream with silence, and leaves the element alone", () => {
    const { calls, destination, silence } = setUp();
    expect(silence?.offset.value).toBe(0);
    expect(silence?.connections).toEqual(new Set([destination]));
    expect(silence?.playing).toBe(true);
    expect(calls).toEqual([]);
  });

  test.each(["suspended", "running"] as const)(
    "the context's first start is no pause, seen while %s",
    (state) => {
      const { calls, context } = setUp(state);
      context.become("running");
      expect(calls).toEqual([]);
    }
  );

  test("starts over after each time the context was suspended", () => {
    const { calls, context } = setUp();
    for (let i = 0; i < 2; i += 1) {
      context.become("suspended");
      context.become("suspended");
      expect(calls).toEqual([]);
      context.become("running");
      expect(calls.splice(0)).toEqual(["stream", "play"]);
      context.become("running");
      expect(calls).toEqual([]);
    }
  });

  test("a play that is broken off is no error", async () => {
    const { context, element } = setUp();
    element.play = mock(() =>
      Promise.reject(new DOMException("", "AbortError"))
    );
    const unhandled = mock(() => undefined);
    process.on("unhandledRejection", unhandled);
    context.become("suspended");
    context.become("running");
    await new Promise((resolve) => setTimeout(resolve, 0));
    process.off("unhandledRejection", unhandled);
    expect(element.play).toHaveBeenCalledTimes(1);
    expect(unhandled).not.toHaveBeenCalled();
  });

  test("leaves nothing behind", () => {
    const { calls, context, release, silence } = setUp();
    release();
    expect(silence?.playing).toBe(false);
    context.become("suspended");
    context.become("running");
    expect(calls).toEqual([]);
  });
});
