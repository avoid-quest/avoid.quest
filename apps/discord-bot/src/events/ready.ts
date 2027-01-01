import { generateDependencyReport } from "@discordjs/voice";
import { ActivityType, REST, Routes } from "discord.js";
import type { Client } from "discord.js";

import { commands } from "../commands/index.js";
import { config } from "../config.js";
import { logError, logInfo } from "../log.js";

async function deployCommands(clientId: string): Promise<void> {
  const rest = new REST().setToken(config.discordToken());
  const body = [...commands.values()].map((cmd) => cmd.data.toJSON());
  const guildId = config.discordGuildId();

  if (guildId) {
    await rest.put(Routes.applicationGuildCommands(clientId, guildId), {
      body,
    });
    logInfo(`Registered ${body.length} commands to guild ${guildId}`);
  } else {
    await rest.put(Routes.applicationCommands(clientId), { body });
    logInfo(`Registered ${body.length} global commands`);
  }
}

export async function handleReady(client: Client<true>): Promise<void> {
  logInfo(`Logged in as ${client.user.tag}`);
  logInfo(generateDependencyReport());

  try {
    await deployCommands(client.user.id);
  } catch (error) {
    logError("Failed to register commands:", error);
  }

  client.user.setActivity("music", { type: ActivityType.Listening });
}
