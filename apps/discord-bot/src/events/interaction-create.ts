import { MessageFlags } from "discord.js";
import type { Interaction, InteractionReplyOptions } from "discord.js";

import { commands, handleSearchSelection } from "../commands/index.js";
import { logError } from "../log.js";

export async function handleInteractionCreate(
  interaction: Interaction
): Promise<void> {
  if (interaction.isChatInputCommand()) {
    const command = commands.get(interaction.commandName);
    if (!command) {
      return;
    }

    try {
      await command.execute(interaction);
    } catch (error) {
      logError(`[Command] Error executing /${interaction.commandName}:`, error);
      const reply = {
        content: "An error occurred while executing this command.",
        flags: MessageFlags.Ephemeral,
      } satisfies InteractionReplyOptions;
      const answer =
        interaction.replied || interaction.deferred
          ? interaction.followUp(reply)
          : interaction.reply(reply);
      // Discord takes no first answer after three seconds. Thrown from here, that ends the bot.
      await answer.catch(() => undefined);
    }
    return;
  }

  if (
    interaction.isStringSelectMenu() &&
    interaction.customId.startsWith("search:")
  ) {
    try {
      await handleSearchSelection(interaction);
    } catch (error) {
      logError("[Search] Error handling selection:", error);
    }
  }
}
