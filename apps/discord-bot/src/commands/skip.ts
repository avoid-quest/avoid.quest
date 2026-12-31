import type { ChatInputCommandInteraction } from "discord.js";
import { MessageFlags, SlashCommandBuilder } from "discord.js";

import { nowPlayingEmbed } from "../lib/embeds.js";
import { skipGuildPlayback } from "../voice/guild-player.js";

export const data = new SlashCommandBuilder()
  .setName("skip")
  .setDescription("Skip the current track");

export async function execute(
  interaction: ChatInputCommandInteraction
): Promise<void> {
  if (!interaction.guildId) {
    await interaction.reply({
      content: "This command can only be used in a server.",
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  const result = skipGuildPlayback(interaction.guildId);

  if (result.status === "not-playing") {
    await interaction.reply({ content: "Nothing is playing." });
    return;
  }

  if (result.status === "playing-next") {
    await interaction.reply({
      content: "Skipped. Now playing:",
      embeds: [nowPlayingEmbed(result.track)],
    });
  } else {
    await interaction.reply({ content: "Skipped. Queue is now empty." });
  }
}
