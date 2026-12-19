import { searchAll } from "@avoid.quest/sources";
import type {
  SearchableSource,
  SourceItem,
  SourceServices,
} from "@avoid.quest/sources";
import { Bandcamp } from "@avoid.quest/sources/bandcamp";
import { RadioGarden } from "@avoid.quest/sources/radio-garden";
import { SoundCloud } from "@avoid.quest/sources/soundcloud";
import { YouTube } from "@avoid.quest/sources/youtube";
import type {
  ChatInputCommandInteraction,
  StringSelectMenuInteraction,
} from "discord.js";
import {
  ActionRowBuilder,
  SlashCommandBuilder,
  StringSelectMenuBuilder,
  StringSelectMenuOptionBuilder,
} from "discord.js";
import { Effect } from "effect";

import { runtime } from "../runtime.js";
import { requestPlayback } from "../voice/playback-request.js";
import {
  getBotYouTubeServers,
  resolveTrack,
} from "../voice/stream-resolver.js";

type DiscordSearchResult = {
  artist: string;
  platform: string;
  title: string;
  url: string;
};

export const data = new SlashCommandBuilder()
  .setName("search")
  .setDescription("Search for music across platforms")
  .addStringOption((option) =>
    option
      .setName("query")
      .setDescription("What to search for")
      .setRequired(true)
  )
  .addStringOption((option) =>
    option
      .setName("platform")
      .setDescription("Platform to search (default: all)")
      .setRequired(false)
      .addChoices(
        { name: "All", value: "all" },
        { name: "YouTube", value: "youtube" },
        { name: "SoundCloud", value: "soundcloud" },
        { name: "Bandcamp", value: "bandcamp" },
        { name: "Radio Garden", value: "radiogarden" }
      )
  );

const pendingSearches = new Map<string, DiscordSearchResult[]>();

function selectSources(
  platform: string
): readonly SearchableSource<SourceServices>[] {
  switch (platform) {
    case "youtube": {
      return [YouTube];
    }
    case "soundcloud": {
      return [SoundCloud];
    }
    case "bandcamp": {
      return [Bandcamp];
    }
    case "radiogarden": {
      return [RadioGarden];
    }
    default: {
      return [YouTube, SoundCloud, Bandcamp, RadioGarden];
    }
  }
}

/** Round-robin by source so the 25-option cut includes every provider. */
export function interleaveBySource<T extends { source: string }>(
  items: readonly T[]
): T[] {
  const groups = [...Map.groupBy(items, (item) => item.source).values()];
  const longest = Math.max(0, ...groups.map((group) => group.length));
  return Array.from({ length: longest }, (_, rank) =>
    groups.flatMap((group) => group.slice(rank, rank + 1))
  ).flat();
}

function toSearchResult(item: SourceItem): DiscordSearchResult {
  return {
    artist: item.creator?.name ?? item.subtitle ?? "",
    platform: item.source === "radio-garden" ? "radiogarden" : item.source,
    title: item.title,
    url: item.url,
  };
}

export async function execute(
  interaction: ChatInputCommandInteraction
): Promise<void> {
  const query = interaction.options.getString("query", true);
  const platform = interaction.options.getString("platform") ?? "all";

  await interaction.deferReply();

  try {
    const results = await searchPlatforms(query, platform);

    if (results.length === 0) {
      await interaction.editReply({ content: "No results found." });
      return;
    }

    const displayed = results.slice(0, 25);
    pendingSearches.set(interaction.id, displayed);

    const options = displayed.map((r, i) => {
      const label = r.title.slice(0, 100);
      const description = `${r.artist} [${r.platform}]`.slice(0, 100);
      return new StringSelectMenuOptionBuilder()
        .setLabel(label)
        .setDescription(description)
        .setValue(String(i));
    });

    const select = new StringSelectMenuBuilder()
      .setCustomId(`search:${interaction.id}`)
      .setPlaceholder("Select a track to play")
      .addOptions(options);

    const row = new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
      select
    );

    await interaction.editReply({
      components: [row],
      content: `Found ${results.length} results for "${query}":`,
    });

    setTimeout(() => pendingSearches.delete(interaction.id), 60_000);
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "An unknown error occurred";
    await interaction.editReply({ content: `Search failed: ${message}` });
  }
}

export async function handleSelection(
  interaction: StringSelectMenuInteraction
): Promise<void> {
  const [, interactionId] = interaction.customId.split(":");
  if (!interactionId) {
    return;
  }

  const results = pendingSearches.get(interactionId);
  if (!results) {
    await interaction.reply({
      content: "This search has expired. Please search again.",
      ephemeral: true,
    });
    return;
  }

  const index = Number.parseInt(interaction.values[0] ?? "0", 10);
  const selected = results[index];
  if (!selected) {
    await interaction.reply({
      content: "Invalid selection.",
      ephemeral: true,
    });
    return;
  }

  const playback = await requestPlayback(interaction, {
    loadTracks: (requestedBy) => resolveTrack(selected.url, requestedBy),
    messages: {
      failurePrefix: "Failed to play",
      serverRequired: "This selection can only be used in a server.",
      voiceChannelRequired: "You need to be in a voice channel.",
    },
  });

  if (playback.status === "played") {
    pendingSearches.delete(interactionId);
  }
}

async function searchPlatforms(
  query: string,
  platform: string
): Promise<DiscordSearchResult[]> {
  try {
    const sources = selectSources(platform);
    const program = searchAll(query, sources, {
      limit: 10,
      timeoutMs: 10_000,
    }).pipe(Effect.provideService(YouTube.Servers, getBotYouTubeServers()));

    const { items } = await runtime.runPromise(program);
    return interleaveBySource(items).map(toSearchResult);
  } catch {
    return [];
  }
}
