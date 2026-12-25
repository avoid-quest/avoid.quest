import { describe, expect, spyOn, test } from "bun:test";

import { AudioPlaybackError } from "@avoid.quest/media";

import * as collections from "@/lib/collections/settings";
import { onPlayer } from "@/lib/on-player/current";
import { openFake } from "@/lib/on-player/fake-player";

import { captureAudioDiagnostic } from "./audio-diagnostic";

describe("the audio diagnostic", () => {
  test("tells what the player does, and neither names, addresses nor devices", async () => {
    const { player, say, sayOutputs } = openFake();
    player.change({
      channels: { "deck-a": {}, "deck-b": {}, "n:src-secret-station": {} },
    });
    sayOutputs({ "sink:out-secret": { state: "running" } });
    say("deck-a", {
      effects: "failed",
      effectsProblem: "too-slow",
      status: "playing",
      url: "https://secret.example/live.mp3",
    });
    say("deck-b", {
      error: new AudioPlaybackError({
        code: "MEDIA_ERR_NETWORK",
        message: "https://secret.example is gone",
      }),
      status: "failed",
    });
    say("n:src-secret-station", { status: "playing" });
    onPlayer.player = player;
    try {
      const report = await captureAudioDiagnostic(0);
      expect(report).toMatchObject({
        end: {
          channels: [
            {
              effects: "failed",
              effectsProblem: "too-slow",
              error: null,
              id: "deck-a",
              status: "playing",
            },
            { error: "MEDIA_ERR_NETWORK", id: "deck-b", status: "failed" },
            { id: "n", status: "playing" },
          ],
          latencyMs: 0,
          outputs: [{ id: "sink", state: "running" }],
        },
        engine: "kit",
        output: { mainOutputId: "default" },
      });
      expect(JSON.stringify(report)).not.toContain("secret");
    } finally {
      onPlayer.player = undefined;
    }
  });

  test("hides a chosen speaker, and says of nothing that it is nothing", async () => {
    const settings = spyOn(collections, "getAudioSettings").mockReturnValue({
      cueOutputId: "secret-headphones",
      mainOutputId: "secret-speakers",
    });
    try {
      const report = await captureAudioDiagnostic(0);
      expect(report).toMatchObject({
        end: { channels: [], latencyMs: null, outputs: [] },
        output: { cueOutputId: "<redacted>", mainOutputId: "<redacted>" },
      });
      expect(JSON.stringify(report)).not.toContain("secret");
    } finally {
      settings.mockRestore();
    }
  });
});
