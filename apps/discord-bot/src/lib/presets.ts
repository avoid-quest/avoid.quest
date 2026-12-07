import { CURATED_STATIONS } from "@avoid.quest/sources/radio";

export type PresetRadio = {
  name: string;
  description: string;
  websiteUrl: string;
  streamUrl: string;
  logoUrl: string;
};

const EXTRA_PRESETS: readonly PresetRadio[] = [
  {
    description: "",
    logoUrl: "",
    name: "Gatto Misterioso",
    streamUrl:
      "https://azuracast.gattomisterioso.top/listen/gatto_misterioso/radio.mp3",
    websiteUrl: "",
  },
];

export const presets: PresetRadio[] = [
  ...CURATED_STATIONS.map((station) => ({
    description: station.description,
    logoUrl: station.logoUrl,
    name: station.shortName ?? station.name,
    streamUrl: station.streamUrl,
    websiteUrl: station.websiteUrl,
  })),
  ...EXTRA_PRESETS,
];
