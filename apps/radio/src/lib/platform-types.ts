import type { ChannelSelection } from "@/lib/audio";

export type PlatformStreamFormat = "hls" | "progressive";

/** As many as a deck can hold without the saved session growing out of hand. */
export const MAX_LIST_TRACKS = 500;

/**
 * How many lists one request to Radio's server opens. Each takes it up to
 * about eight requests of its own, and Cloudflare allows 50 in all.
 */
export const LISTS_AT_ONCE = 5;

/** The error code for a link that leads to a list, which the page reads itself. */
export const PLATFORM_ITEM_IS_LIST = "PLATFORM_ITEM_IS_LIST";

/**
 * One of a long list, known by its page. `streamUrl` is `page:<url>` until it
 * plays: only then is its address asked for.
 */
export type PageTrackInfo = {
  artist?: string;
  duration?: number;
  format?: PlatformStreamFormat;
  name: string;
  streamUrl: string;
  thumbnail?: string;
  url: string;
};

export type BandcampItemType =
  | "album"
  | "track"
  | "artist"
  | "label"
  | "collection";

export type BandcampTrackInfo = {
  format?: PlatformStreamFormat;
  name: string;
  streamUrl: string;
  duration?: number;
  trackNumber?: number;
};

export type BandcampMetadata = {
  platform: "bandcamp";
  itemType: BandcampItemType;
  url: string;
  name?: string;
  artist?: string;
  artwork?: string;
  /** The same cover in a row's size, which a deck shows too. */
  thumbnail?: string;
  albumName?: string;
  trackNumber?: number;
  duration?: number;
  trackCount?: number;
  tracks?: (BandcampTrackInfo | PageTrackInfo)[];
  currentTrackIndex?: number;
  streamUrl?: string;
};

export type BandcampSearchFilter = "" | "t" | "a" | "b";

export type BandcampSearchResult = {
  id: string;
  type: "track" | "album" | "artist";
  title: string;
  artist: string;
  thumbnail?: string;
  url: string;
  albumTitle?: string;
};

export type MixcloudItemType = "playlist" | "show" | "user";

export type MixcloudMetadata = {
  platform: "mixcloud";
  itemType: MixcloudItemType;
  url: string;
  name?: string;
  artist?: string;
  artwork?: string;
  thumbnail?: string;
  duration?: number;
  trackCount?: number;
  tracks?: PageTrackInfo[];
  currentTrackIndex?: number;
  streamUrl?: string;
};

export type RadioShowsItemType = "episode" | "show";

/** A past episode of one of kit's stations, or a whole show. */
export type RadioShowsMetadata = {
  platform: "radio-shows";
  itemType: RadioShowsItemType;
  url: string;
  name?: string;
  /** The show it is from, or whoever plays. */
  artist?: string;
  artwork?: string;
  thumbnail?: string;
  duration?: number;
  trackCount?: number;
  tracks?: PageTrackInfo[];
  currentTrackIndex?: number;
  streamUrl?: string;
};

export type MixcloudSearchResult = {
  id: string;
  title: string;
  artist: string;
  thumbnail?: string;
  url: string;
  duration?: number;
};

export type RadioGardenMetadata = {
  platform: "radiogarden";
  itemType: "channel";
  url: string;
  channelId: string;
  name?: string;
  subtitle?: string;
  website?: string;
  placeId?: string;
  placeTitle?: string;
  countryTitle?: string;
};

export type RadioGardenSearchResult = {
  channelId: string;
  title: string;
  subtitle: string;
  url: string;
  website?: string;
  placeTitle: string;
  countryTitle: string;
};

export type RadioBrowserStation = {
  stationUuid: string;
  name: string;
  url: string;
  urlResolved: string;
  homepage: string;
  favicon: string;
  country: string;
  state: string;
  tags: string[];
  codec: string;
  bitrate: number;
  hls: boolean;
  lastCheckOk: boolean;
  lastCheckTime: string;
};

export type SoundCloudItemType = "track" | "playlist" | "user";

export type SoundCloudTrackInfo = {
  format?: PlatformStreamFormat;
  name: string;
  streamUrl: string;
  duration?: number;
};

export type SoundCloudMetadata = {
  platform: "soundcloud";
  itemType: SoundCloudItemType;
  url: string;
  name?: string;
  artist?: string;
  artwork?: string;
  thumbnail?: string;
  albumName?: string;
  duration?: number;
  trackCount?: number;
  tracks?: (PageTrackInfo | SoundCloudTrackInfo)[];
  currentTrackIndex?: number;
  streamUrl?: string;
};

export type SoundCloudSearchResult = {
  id: string;
  title: string;
  artist: string;
  thumbnail?: string;
  url: string;
  duration: number;
  /** `false` when it is encrypted: it is there, but doesn't play here. */
  streamable?: boolean;
};

export type SpotifyItemType = "track" | "album" | "playlist";

export type SpotifyTrackInfo = {
  name: string;
  artist: string;
  album?: string;
  duration?: number;
  spotifyId: string;
  url: string;
  streamUrl: string;
  thumbnail?: string;
  youtubeVideoId?: string;
};

export type SpotifyMetadata = {
  platform: "spotify";
  itemType: SpotifyItemType;
  url: string;
  spotifyId: string;
  name?: string;
  artist?: string;
  artists?: string[];
  album?: string;
  artwork?: string;
  thumbnail?: string;
  duration?: number;
  trackCount?: number;
  tracks?: SpotifyTrackInfo[];
  currentTrackIndex?: number;
  streamUrl?: string;
  youtubeVideoId?: string;
};

export type SpotifyYouTubeCandidate = Pick<
  YouTubeSearchResult,
  "author" | "duration" | "title" | "videoId"
>;

export type SpotifyYouTubeSource = {
  search: (
    query: string,
    filter?: "songs" | "videos",
    signal?: AbortSignal
  ) => Promise<readonly SpotifyYouTubeCandidate[]>;
  resolveStream: (videoId: string, signal?: AbortSignal) => Promise<string>;
};

export type YouTubeItemType = "video" | "playlist";

export type YouTubeTrackInfo = {
  name: string;
  streamUrl: string;
  duration?: number;
  videoId: string;
  thumbnail?: string;
};

export type YouTubeMetadata = {
  platform: "youtube";
  itemType: YouTubeItemType;
  url: string;
  name?: string;
  artist?: string;
  artwork?: string;
  thumbnail?: string;
  videoId?: string;
  playlistId?: string;
  duration?: number;
  trackCount?: number;
  tracks?: YouTubeTrackInfo[];
  currentTrackIndex?: number;
  streamUrl?: string;
};

export type YouTubeSearchResult = {
  videoId: string;
  title: string;
  author: string;
  duration?: number;
  thumbnail?: string;
  views?: string;
};

export type SearchPlatform =
  | "all"
  | "bandcamp"
  | "mixcloud"
  | "radio-shows"
  | "radiogarden"
  | "soundcloud"
  | "youtube";

export type SearchResultType =
  | "track"
  | "album"
  | "video"
  | "playlist"
  | "artist"
  | "collection"
  | "episode"
  | "station"
  | "show"
  | "user";

export type UnifiedSearchResult = {
  id: string;
  platform:
    | "bandcamp"
    | "mixcloud"
    | "radio-shows"
    | "radiogarden"
    | "soundcloud"
    | "spotify"
    | "youtube";
  type: SearchResultType;
  /** It holds others, so a pick opens it. */
  isList?: true;
  /** An ISO date. */
  publishedAt?: string;
  title: string;
  artist: string;
  thumbnail?: string;
  duration?: number;
  url: string;
  albumTitle?: string;
  streamable?: boolean;
};

export type SearchablePlatform = Exclude<SearchPlatform, "all">;

export type YouTubeSearchFilter = "songs" | "videos";

export type ExternalPlatformSearchParams = {
  query: string;
  platform: SearchPlatform;
  bandcampFilter?: BandcampSearchFilter;
  youtubeFilter?: YouTubeSearchFilter;
};

/** What is in a list, a page at a time. */
export type SourceListPage = {
  items: UnifiedSearchResult[];
  nextCursor?: string;
  /** How many there are in all, where the source says so. */
  total?: number;
};

/** A list by its name, with the first page of what is in it. */
export type OpenedList = {
  artist?: string;
  artwork?: string;
  thumbnail?: string;
  page: SourceListPage;
  title: string;
  type: SearchResultType;
  url: string;
};

// Device input metadata
export type DeviceInputMetadata = {
  capture?: "display";
  sourceUrl?: string;
  platform: "device-input";
  itemType: "track";
  url: "";
  deviceId: string;
  deviceLabel: string;
  channelSelection: ChannelSelection;
  channelCount: number;
  // deprecated, backward compat
  channelMode?: string;
};

export function isDeviceInputMetadata(
  metadata: PlatformMetadata | undefined | null
): metadata is DeviceInputMetadata {
  return metadata?.platform === "device-input";
}

// Static audio track (for playlists)
export type StaticAudioTrack = {
  format?: "hls" | "progressive";
  title: string;
  streamUrl: string;
  duration?: number;
  mimeType?: string;
};

// Static audio metadata (local files and remote URLs)
export type StaticAudioMetadata = {
  platform: "static-audio";
  itemType: "track" | "playlist";
  // Original URL (empty for local files)
  url: string;

  // Track info
  fileName: string;
  displayName: string;
  duration: number;
  fileSize: number;
  mimeType: string;

  // Stream handling
  // Blob URL (local) or HTTP URL (remote)
  streamUrl: string;
  isLocal: boolean;

  // Playlist only
  tracks?: StaticAudioTrack[];
  currentTrackIndex?: number;
  playlistName?: string;
  playlistFormat?: "m3u" | "pls";
};

export function isStaticAudioMetadata(
  metadata: PlatformMetadata | undefined | null
): metadata is StaticAudioMetadata {
  return metadata?.platform === "static-audio";
}

// Legacy alias for backward compatibility
/** @deprecated Use StaticAudioMetadata instead */
export type FileMetadata = {
  platform: "local-file";
  itemType: "track";
  url: "";
  fileName: string;
  displayName: string;
  duration: number;
  fileSize: number;
  mimeType: string;
  objectUrl: string;
};

/** @deprecated Use isStaticAudioMetadata instead */
export function isFileMetadata(
  metadata: PlatformMetadata | undefined | null
): metadata is FileMetadata {
  return metadata?.platform === "local-file";
}

export type RadioBrowserMetadata = {
  platform: "radio-browser";
  itemType: "station";
  url: string;
  stationUuid: string;
  hls: boolean;
  /** As Radio Browser listed it at discovery, e.g. "MP3"; the media element can't tell. */
  codec?: string;
  /** kbps, as Radio Browser listed it at discovery. */
  bitrate?: number;
};

export function isRadioBrowserMetadata(
  metadata: PlatformMetadata | undefined | null
): metadata is RadioBrowserMetadata {
  return metadata?.platform === "radio-browser";
}

export function isYouTubeMetadata(
  metadata: PlatformMetadata | undefined | null
): metadata is YouTubeMetadata {
  return metadata?.platform === "youtube";
}

export function isSpotifyMetadata(
  metadata: PlatformMetadata | undefined | null
): metadata is SpotifyMetadata {
  return metadata?.platform === "spotify";
}

// Unified platform types (app-level, includes device-input/static-audio/local-file)
export type Platform =
  | "bandcamp"
  | "radio-browser"
  | "radiogarden"
  | "soundcloud"
  | "youtube"
  | "device-input"
  | "static-audio"
  | "browser-audio"
  | "spotify"
  | "mixcloud"
  | "radio-shows"
  | "external"
  // deprecated, use "static-audio"
  | "local-file";

export type PlatformMetadata =
  | BandcampMetadata
  | MixcloudMetadata
  | RadioBrowserMetadata
  | RadioGardenMetadata
  | RadioShowsMetadata
  | SoundCloudMetadata
  | SpotifyMetadata
  | YouTubeMetadata
  | DeviceInputMetadata
  | StaticAudioMetadata
  | FileMetadata;

export type PlatformTrack =
  | BandcampTrackInfo
  | PageTrackInfo
  | SoundCloudTrackInfo
  | SpotifyTrackInfo
  | YouTubeTrackInfo
  | StaticAudioTrack;
