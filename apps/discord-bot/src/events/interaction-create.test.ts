import { expect, spyOn, test } from "bun:test";

import { commands } from "../commands/index.js";
import { handleInteractionCreate } from "./interaction-create.js";

test("a command whose failure can't be answered doesn't end the bot", async () => {
  const errors = spyOn(console, "error").mockImplementation(() => undefined);
  const tooLate = new Error("Unknown interaction");
  commands.set("late", {
    data: { name: "late", toJSON: () => ({}) },
    execute: () => Promise.reject(tooLate),
  });
  try {
    await Reflect.apply(handleInteractionCreate, undefined, [
      {
        commandName: "late",
        isChatInputCommand: () => true,
        reply: () => Promise.reject(tooLate),
      },
    ]);
    expect(errors).toHaveBeenLastCalledWith(
      "[Command] Error executing /late:",
      tooLate
    );
  } finally {
    commands.delete("late");
    errors.mockRestore();
  }
});
