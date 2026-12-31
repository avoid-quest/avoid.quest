import { Client, Events, GatewayIntentBits } from "discord.js";

import { config } from "./config.js";
import { handleInteractionCreate } from "./events/interaction-create.js";
import { handleReady } from "./events/ready.js";
import { handleVoiceStateUpdate } from "./events/voice-state-update.js";
import { logInfo } from "./log.js";

const client = new Client({
  intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildVoiceStates],
});

client.once(Events.ClientReady, (ready) => {
  void handleReady(ready);
});
client.on(Events.InteractionCreate, (interaction) => {
  void handleInteractionCreate(interaction);
});
client.on(Events.VoiceStateUpdate, handleVoiceStateUpdate);

void client.login(config.discordToken());

function shutdown() {
  logInfo("Shutting down...");
  void client.destroy();
  process.exit(0);
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
