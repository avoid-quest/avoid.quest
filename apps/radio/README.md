# radio

PWA internet radio player with advanced audio mixing, effects chain, and MIDI support.

## Features

- **3 Playback Modes**
  - **Single**: focused single-station player; switching releases the old sound before loading its replacement
  - **Node**: a patch canvas (React Flow) where Station nodes are cabled into a Speakers node with master volume and mute; Space plays or pauses every source, `/` opens the node palette, and edits are undoable. Phones open directly on the patch, with Fit view, templates and undo/redo in its actions menu. Node replaced Multiple: a stored Multiple session, mode or backup becomes a Node patch with the same stations, order and levels
  - **DJ**: two-deck mixer with crossfader, channel strip, effects chain, CUE monitoring, MIDI control
- **Audio DSP**: openDAW's official effects engine; see [how it runs](OPENDAW_EFFECTS_IMPLEMENTATION.md#architecture)
- **Platform support**: Bandcamp albums/tracks, SoundCloud playlists/tracks, YouTube playlists/videos, and Radio Browser/Radio Garden stations
- **External inputs**: device audio input (mic/line-in), local files and folder playlists, shared browser tab audio in Node and DJ
- **PWA**: installable with a network-only service worker; no offline shell cache
- **Persistence**: TanStack DB collections backed by localStorage — radios, settings, playback sessions
- **Visualizations**: level meters, EQ and compressor curves
- **Media Session API**: lock screen controls, AVRCP Bluetooth metadata
- **MIDI**: configurable controller mappings for all DJ actions
- **Import/Export**: JSON config, shareable URL (lz-string compressed)
- **Theme**: dark/light mode

## Local folders and shared audio

In Node, add **File**; in DJ, choose **Audio file**. **Browse folder** imports playable files from every subfolder into a playlist in natural filename order. Unsupported files are skipped. Enable autoplay to continue through the list; DJ enables it when loading a folder. Files stay on the device and must be picked again after a reload.

Both modes offer **Browser tab audio** as a shared-tab source. Open the source in another tab, play it there, then use **Go live** (Node) or **Share tab audio** (DJ), choose that tab and enable **Share tab audio** in the browser picker. Direct audio-file and playlist URLs retain the normal seekable player. Tracks, shows and seeking are controlled in the source tab. Sharing is never restored automatically. Spotify, Mixcloud and stations' past shows are not shared tabs: they play as tracks (see [Past shows and lists](#past-shows-and-lists) and [Mixcloud and Spotify tracks](#mixcloud-and-spotify-tracks)). One of these saved as a tab by an earlier release still loads as Browser tab audio under its name.

This uses the browser's `getDisplayMedia`, with desktop Chrome/Edge recommended. Only another browser tab can be shared: window, screen and system audio can contain the mixer's own output and feed it back, so they are excluded from the picker and refused if chosen. For desktop software, use a virtual audio input device instead. Protected playback may be silent. Only the selected tab's audio reaches the mixer; the picker requires a video track, but the app does not render, record or upload it. See Chrome's [screen-sharing controls](https://developer.chrome.com/docs/web-platform/screen-sharing-controls) for browser capture capabilities.

## Past shows and lists

A search, or a pasted link, finds the past shows and episodes of the curated stations; `@avoid.quest/sources` reads their archives. An episode plays in a deck, in a Node Track and in Single, with seeking.

- **A list opens:** a show, an album, a set, a playlist, a user, a label or a fan's collection shows what is in it. One of it loads, or all of it (**Load all**, or **Load 500** of a longer one; Single takes one at a time).
- **All of a list:** the page reads it in steps, and the lists in it five at a time, as Cloudflare's free plan allows the server 50 requests for each one that it answers. A message says when some of it couldn't be read.
- **Addresses:** a track of a list is saved as its page (`page:<url>`) and asked for its address when it plays. An episode, like every platform track, gets a new address when the old one has expired, so saved sessions and backups keep working.
- **Saved data:** an older release refuses a source it doesn't know and drops it, so new ones are saved as an audio file and read back (`src/lib/collections/stored-sources.ts`). A tab that is still open, or a step back to an older release, then costs nobody a deck.
- **`GET /api/episode?url=<page>`** passes on the recordings of stations whose servers let no other site read them (LYL, Radio Sygma, HKCR), with ranges, so that seeking works. It takes only pages that kit knows as episodes. No other website can embed it. The others play straight from their host.

## Mixcloud and Spotify tracks

Mixcloud shows play like SoundCloud tracks: search Mixcloud or paste a show link. The server resolves the show and the browser plays its HLS stream directly. Spotify has no search: paste a link to a track, album, playlist or artist. The server reads Spotify's public metadata and the browser plays the matching YouTube upload, matching album and playlist tracks as they play. Spotify's podcasts and Mixcloud's own pages, such as its charts, don't play. See the [Mixcloud](../../packages/platforms/src/mixcloud/RESEARCH.md) and [Spotify](../../packages/platforms/src/spotify/RESEARCH.md) research.

## Tech Stack

- **Routing**: TanStack Start + TanStack Router (file-based, SSR disabled for UI routes)
- **State**: TanStack DB (persisted), TanStack Store (runtime), TanStack Query (platform metadata)
- **Throttling**: `@tanstack/react-pacer` (`useThrottledCallback`)
- **DSP**: openDAW's official Rust/WASM engine for effects; a worklet with `@opendaw/lib-dsp` for Node's modulators
- **Audio**: Web Audio API, AudioWorklet, HLS.js, HTML5 Audio
- **UI**: React 19, Tailwind CSS v4, shadcn/ui, Radix UI, dnd-kit
- **Deploy**: Cloudflare Workers (Wrangler)
- **Monitoring**: Sentry (browser via `/tunnel`, Worker via its SDK)

## Routes

| Route | Description |
| --- | --- |
| `/` | Main player — switches between Single / Node / DJ mode |
| `/import` | Batch import radios from a URL or JSON |
| `/api/feedback` | GitHub issue feedback endpoint |
| `/api/episode` | Relay for past shows that only their station's own site may read |
| `/api/radio-metadata` | Metadata lookup for configured radio streams |
| `/api/radio-blackout-stream` | Dedicated BlackOut audio relay |
| `/api/stations.json` | Default station catalog |
| `/playlist.m3u` | Default stations as an M3U playlist |
| `/guide.xml` | Public XMLTV programme guide for the default stations |
| `/legal` | Source and license information |
| `/manifest` | PWA web app manifest (dynamic) |
| `/tunnel` | Sentry envelope tunnel |
| `/u/script.js` | First-party Umami tracker (GET/HEAD) |
| `/u/api/send` | First-party Umami event collection (POST) |

Server functions (TanStack Start `createServerFn`; paths relative to `src/`):

| Function file | Description |
| --- | --- |
| `utils/platform.functions.ts` | Bandcamp, SoundCloud, Mixcloud and Radio Garden resolution; Spotify metadata |
| `utils/search.functions.ts` | Bandcamp, SoundCloud and Mixcloud search |
| `utils/radio-garden.functions.ts` | Radio Garden search and suggestions |
| `utils/radio-browser.functions.ts` | Shared Radio Browser directory search |

Most playback streams go directly to the browser. BlackOut is an intentional exception: [`/api/radio-blackout-stream`](src/routes/api/radio-blackout-stream.ts) relays its fixed upstream audio streams. Metadata retrieval can also briefly read stream bytes to extract ICY metadata, including BlackOut's fallback when its listening API has no usable result; the bounded probe closes the stream and returns metadata, not playback audio (see [`retrieval.ts`](src/lib/metadata/retrieval.ts)). Static audio URLs and M3U/PLS playlists are resolved directly in the browser. Bandcamp's fresh, validated `bcbits.com` media URLs use the curated, release-tested public relay `seep.eu.org` (`proxy.cors.sh` and `cors.zme.ink` no longer resolve); the browser range-probes it under one deadline before playback. For playback and video search, YouTube tries kit's default providers (`YouTube.DEFAULT_SERVERS` in `@avoid.quest/sources`), the slowest last: `invidious.nikkosphere.com`, `yt.chocolatemoo53.com`, `y.com.sb`, `invidious.ducks.party`, `pipedapi.ducks.party`, then `api.piped.private.coffee` (the default Songs search tries the two Piped providers first), with a five-second deadline per provider and a thirty-second deadline for the pool. Chocolatemoo opts in to browser media redirects: the starting and final URLs must pass public-URL/DNS validation and match its curated origins. Browser Fetch controls the intermediate hops, which JavaScript cannot inspect through manual redirects; this policy trusts the operator's routing. Successful verification returns the final companion URL to the player. Other providers and all API requests keep rejecting redirects. See `BANDCAMP_RELAY_RESEARCH.md` and `YOUTUBE_PROVIDER_RESEARCH.md` for the release probes and caveats.

## Analytics

The root shell loads Umami once with website ID `3c1fb87b-fc98-4b89-b359-59f386c01ad3`. Tracking runs only on `radio.avoid.quest`, honors Do Not Track and Umami's `umami.disabled` localStorage opt-out, and excludes URL query strings and hashes. Umami handles client-side navigation automatically.

Following Umami's [proxy guide](https://docs.umami.is/docs/bypass-ad-blockers) and [tracker configuration](https://docs.umami.is/docs/tracker-configuration), the script uses `/u/script.js` and `data-host-url="/u"`, so event requests stay on `/u/api/send`. The Worker proxies only these two paths to `https://umami.net-work.studio`; no credentials or additional bindings are needed. Event bodies are limited to 64 KiB, including streamed requests without a reliable Content-Length. Successful scripts are cached for an hour, while collection responses and failures are never cached. First-party proxying reduces domain-based blocking; it does not guarantee that every blocker will allow tracking.

The proxy forwards the browser's user agent, Umami session headers, and available [Cloudflare location headers](https://docs.umami.is/docs/enable-cloudflare-headers). It sets Umami's built-in `payload.ip` from Cloudflare's incoming `CF-Connecting-IP`, replacing any browser-supplied IP. This avoids [Cloudflare's cross-zone IP-header rewrite](https://developers.cloudflare.com/fundamentals/reference/http-headers/#cf-connecting-ip-in-worker-subrequests). [Umami prioritizes `payload.ip` over headers and uses its geo database for that IP](https://github.com/umami-software/umami/blob/master/src/lib/detect.ts). No `CLIENT_IP_HEADER` setting or custom header is required on the Umami server. When Cloudflare's visitor header is unavailable, the proxy removes any client-supplied `payload.ip` and leaves Umami's standard header fallback intact. Event fields and session headers are otherwise preserved; malformed JSON and invalid payload shapes are rejected before forwarding. Confirm visitor/session attribution in the dashboard after deployment. The Astro site's analytics setup is independent.

Umami uses IPs transiently for location metrics and anonymous session hashes; [it does not store the IP address](https://docs.umami.is/docs/metric-definitions). The proxy keeps Umami's standard visitor attribution instead of replacing IPs with a shared placeholder. Security logs omit visitor IPs, and the existing Cloudflare rate limiting remains in place.

Sentry's shared configuration follows its documented [`dataCollection` controls](https://docs.sentry.io/platforms/javascript/guides/tanstackstart-react/data-management/data-collected/): `userInfo: false`, cookies and bodies disabled, and IP-bearing headers/query parameters excluded. The app does not explicitly set a Sentry user/IP. Sentry's **Prevent Storing of IP Addresses** setting under **Security & Privacy** is an additional server-side safeguard. Provider access logs and historical data are managed outside this repository and are not verified by these SDK settings.

Error messages can quote what a visitor typed, saved or named, so [`packages/error`](../../packages/error/src/index.ts) leaves them out. From a page, `captureError` sends the kind of an error, where it happened and which operation failed. Playback, a file of Radio's own that doesn't load and a screen that breaks also send the error's words. Every event, also of an error that nobody caught, goes out without foreign addresses and hosts, and without the words of errors that quote data, such as `SyntaxError`. What runs into the same failure at each start or with each change is told once per browser and release ([`report-failure.ts`](src/lib/report-failure.ts)).

## Architecture

When changing Node Mode graph rules, playback, persistence or editing, read the [current v1 contract and source map](src/components/radio/NODE_MODE_PROPOSAL.md). It links to historical design and future roadmap material only when those are needed.

In Single the last station plays on until the next one does, and stays when that one can't play ([`player/single.ts`](src/lib/player/single.ts)).

### State layers

```
┌─────────────────────────────────────────────┐
│  TanStack DB (localStorage)                  │
│  radiosCollection · settingsCollection       │
│  playbackSessionsCollection                 │
├─────────────────────────────────────────────┤
│  TanStack Store (in-memory runtime)          │
│  playbackRuntimeStore — per-channel         │
│  transport, soundId, peaks; djUiStore — UI   │
├─────────────────────────────────────────────┤
│  TanStack Query (server state cache)         │
│  platform metadata, search results          │
└─────────────────────────────────────────────┘
```

### Sound

All of it is `createPlayer` of `@avoid.quest/media`, which has its own README. [`src/lib/player/`](src/lib/player/) says what should sound:

- `mix.ts` turns the DJ session into the player's mix, and `node-mix.ts` a compiled patch. `single.ts` has one channel.
- `decks.ts`, `node-engine.ts` and `single.ts` take what the screens ask, and tell them what became of it.
- `address.ts` finds the address of a platform's track, again once it has run out.
- openDAW runs the effects ([architecture and limits](OPENDAW_EFFECTS_IMPLEMENTATION.md)). Where it can't start, the sound plays on without them.

## Environment variables

### Development (optional)

```
GIT_FEEDBACK_GITHUB_TOKEN= # Fine-grained token with Issues read/write
```

No secret manager or custom variable is required to start the radio app. Set `GIT_FEEDBACK_GITHUB_TOKEN` through the standard Cloudflare local environment only when exercising feedback submission locally.

### Build-time (Sentry client and sourcemap upload)

```
VITE_RADIO_SENTRY_DSN # Optional browser DSN override; also used by /tunnel fallback validation
SENTRY_AUTH_TOKEN   # Required for sourcemap upload
SENTRY_ORG          # Sentry organization slug
SENTRY_PROJECT      # Sentry project slug
SENTRY_RELEASE      # Optional browser/Worker/upload release override
```

Production builds use the committed public radio DSN only when served on `radio.avoid.quest` and the override is absent. An explicitly empty or whitespace-only override disables browser reporting. Development, previews, forks and self-hosted deployments stay disabled unless a DSN override is provided. The `/tunnel` fallback applies the same hostname policy to the request URL; an explicit runtime DSN still takes precedence.

If any required Sentry build vars are missing, production builds print one warning and skip the upload step. The app still builds with hidden source maps; set all three required vars in release/deploy environments to upload them.

### Runtime (Sentry)

```
RADIO_SENTRY_DSN    # Optional server DSN and primary /tunnel validation target
SENTRY_DSN          # Optional fallback server DSN name
```

The Worker reads these bindings per request in [`src/server.ts`](src/server.ts). `withSentry` isolates request scopes and delivers events through `waitUntil`; [`src/start.ts`](src/start.ts) catches TanStack middleware failures. Node `--import` initialization does not instrument the deployed Worker.

Local development works without Sentry variables. Browser reporting is disabled, the Worker has no active transport, and `/tunnel` returns 503 until a DSN is configured. Browser, Worker and source-map upload share the build-time release. Tracing, Replay, logs and metrics are disabled; error sampling is 100%.

## Cloudflare exposure

Committed Wrangler config uses Worker Previews through `wrangler preview` and an explicit `previews` block with observability and the `proxy-rate-limit` and `recognize-rate-limit` bindings. The Preview bindings keep production's namespaces (`1` and `2`) and policies, so rate-limit counters are shared with production. Preview secrets and variables are separate from production; optional feedback/admin/Sentry integrations need Preview credentials if they are to be tested. `preview_urls` stays enabled for Preview Workers URLs. `workers_dev` is off: production answers only at its own domain, where the firewall rules hold. Custom production hostnames remain in Cloudflare account settings.

From the repository root, `bun run --filter @avoid.quest/radio cf-preview` builds and publishes a Preview for the current Git branch; append `--name <preview-name>` to override it. `cf-upload` is a deprecated alias for `cf-preview`. The local `preview` command still serves a build locally. Do not publish a Preview unless deployment is explicitly requested.

Existing Workers Builds require the [one-time dashboard switch](../../DEVELOPMENT.md#switch-existing-workers-builds). That switch is irreversible. Afterward, branch builds should post the Preview URL in PR comments. See the linked setup for compatibility dates and validation.

### M3U and XMLTV for Kodi and other players

The standard integration is the extended M3U at `https://radio.avoid.quest/playlist.m3u` and the XMLTV guide at `https://radio.avoid.quest/guide.xml`. In Kodi's **PVR IPTV Simple Client**, configure the remote M3U URL under its playlist settings, then enable the client and open Kodi's Radio section. The M3U header advertises the absolute guide URL with `x-tvg-url`; if guide discovery is disabled or unsupported, enter the same `/guide.xml` URL manually in the client's XMLTV/EPG settings. Use the guide's timezone information without a manual EPG time shift. Compatible M3U/XMLTV players can use the same two URLs. Stock Kodi does not read the optional JSON metadata API described below.

Both exports contain configured default stations, not a listener's saved library. The immutable `publicId` on each default is the complete `avoid-radio-*` identity shared by M3U `tvg-id`, XMLTV channel IDs and JSON station lookup. Keep it unchanged when editing display names. It is separate from the app's generated local-storage `id`; this export does not migrate saved stations. Names, order, logos and original playback URLs are retained. The playlist performs no upstream schedule requests and contains no player directives, catch-up declarations or archive playback URLs.

The guide always lists every exported channel. Programmes require a real title and trustworthy start **and** end times; missing/invalid entries are omitted. Description, artwork and categories appear only when available. Times are XMLTV UTC (`YYYYMMDDhhmmss +0000`); clients display them in their own timezone. Airtime local times use the feed's IANA timezone, HKCR uses Hong Kong's UTC+08:00, and Resonance's explicit BST/GMT/UTC designation is respected. Ambiguous/missing Airtime times during DST transitions are omitted. Metadata `sampledAt` and `expiresAt` are never programme boundaries.

| Source | Guide coverage and limits |
| --- | --- |
| NTS 1 and 2 | Current and upcoming dated slots in the live API; embedded descriptions, artwork and genres. |
| LYL | Trusted current calendar entry with cached episode/show details, plus upcoming SHOW/EPISODE entries from the queried UTC calendar day. Upcoming details are limited to the calendar's fields. |
| HKCR | Non-cancelled dated schedule entries, including overnight slots; current show enrichment and a uniquely matched current replay slot when available. Upcoming entries use schedule fields without fetching every show's details. |
| Cashmere, Sygma, Internet Public Radio | Airtime's explicit current/next **show blocks**. A block may be labelled “Rotation,” “Archive” or “Programming”; individual track titles and durations remain in JSON now-playing and are not promoted into shows. |
| Resonance Extra | Current and next entry when its date, timezone and both times parse successfully; description/artwork when supplied. |
| Radio Alhara, Radio BlackOut | Channel information only. Alhara exposes a track start/duration; BlackOut's current adapter exposes an undated weekly slot. Neither establishes a reliable dated programme window for this export. Existing JSON now-playing remains available. |

The guide includes ongoing broadcasts and starts within the next 24 hours, at most 48 slots per channel, with broadcasts longer than 24 hours omitted. It preserves actual boundaries rather than truncating a show at the horizon. It is a partial guide, not a promise of continuous or multi-day coverage. Upstream failures leave channels and already parsed programmes intact.

Guide retrieval allows three concurrent providers, five seconds per provider, and ten seconds for the whole retrieval, plus at most 500 ms per shared-cache operation. Each response is limited to 1 MiB, including bodies without a Content-Length, and redirects stop after five hops; programme text is also bounded. The export shares the metadata route's fetch, so it reuses the feeds and show details already cached by `@avoid.quest/sources`, with the same public-URL/DNS/redirect protections. Its five-minute cache and concurrent-request coalescing include partial results. Cache eviction or a different Worker/data center can cause another bounded retrieval. The route accepts no provider/URL parameters and requires no session cookie, so ordinary native guide downloads work. This does not change the JSON API's session, rate-limit or origin rules.

### Shared radio metadata

External players can request `GET /api/radio-metadata?stationId=<id>` using an ID from `/playlist.m3u` or `/api/stations.json`. The Worker resolves the current stream and metadata configuration from the same default station list as those exports. When `stationId` is supplied, caller `url`, `kind`, and provider-specific parameters do not override it. Unknown or disabled IDs return HTTP 404 with `ok: false`; stations without a metadata source return the existing unsupported response. The configured `url` and `kind` lookup remains supported for the radio app's editable stations.

Both forms use the same retrieval and cache. Success returns `{ ok: true, data, refreshAfterMs }` with the existing `RadioNowPlaying` fields, including `streamUrl`, nullable `title`/`artworkUrl`, `sampledAt`, and `expiresAt`. `refreshAfterMs` is the remaining snapshot lifetime calculated when the Worker sends the response. Clients must match `streamUrl` to their playing catalog entry and discard expired snapshots. Keep the service's anonymous session cookie on the requesting client and honor HTTP 429 retries. The existing session, rate-limit, URL validation and origin policies apply. Keep each default's `publicId` unchanged; its full value includes the `avoid-radio-` prefix. The JSON response envelope and existing fields remain unchanged. Schedules are exported separately through XMLTV, keeping this optional current-metadata interface small for existing consumers.

The radio Worker stores expiring metadata in Cloudflare's Cache API. It no longer uses Workers KV. Live snapshots expire within 15 minutes; Radio Garden station attributes after 24 hours; and Radio Browser/Radio Garden searches after ten minutes. Airtime, LYL, NTS, and HKCR snapshots expire at the known track or show end when sooner; Radio Alhara checks at least every five minutes and at its predicted track end. Within a Worker isolate, every metadata and guide request shares one fetch and one kit `Session`, so `@avoid.quest/sources` reuses its in-memory HTTP cache: 25 seconds for live feeds, such as the NTS feed both channels read, and up to one hour for live-show details that match the show on air; a lookup that finds no match is retried sooner. Status URLs from a listener's own stations are never kept there. Upstream response headers and cookies are not copied into these cached metadata entries.

Unscheduled changes can lag the snapshot lifetime, up to 15 minutes for most sources. Playing stations request metadata when `refreshAfterMs` elapses, instead of every 30 seconds. At a full 15-minute lifetime this reduces one listener's metadata requests from 120 to about four per hour. Expired snapshots retry after at least 30 seconds, upstream errors after one minute, and temporarily unsupported sources after one minute. Cache hits preserve the original `sampledAt` and `expiresAt`. The Cache API stores entries only in the data center handling the request and may evict them. Requests in another data center or after eviction may repeat provider calls. Each cache operation waits at most 500 ms before the response continues; Cloudflare's `waitUntil` lets a slow write finish after the response. Provider failures, including directory DNS failures and incomplete enrichment, are not stored as successful results. The existing local now-playing cache and in-flight deduplication remain, capped by the snapshot's expiry.

Episode enrichment stores descriptive fields. Radio Garden resolves playback URLs on each request, outside the station cache. Radio Browser caches a search whole, with its validated playback URLs, and a cache hit needs no provider lookup. Asking again within those ten minutes would bring no fresher URL, not even a signed one: the directory renews it when it checks the station, about once a day. Browser playback probes and player state stay local.

The production Worker runs on the `radio.avoid.quest` custom domain, where Cloudflare supports Cache API operations. `workers.dev`, Dashboard editor, and Playground previews do not persist Cache API entries. See [Cache API behavior](https://developers.cloudflare.com/workers/runtime-apis/cache/) and [Radio Browser's provider requirements](https://api.radio-browser.info/).

## Development

Run from the repository root; radio needs no Doppler setup:

```bash
bun run --filter @avoid.quest/radio dev       # Port 3000
bun run --filter @avoid.quest/radio build
bun run --filter @avoid.quest/radio typecheck
bun run --filter @avoid.quest/radio test
bun run --filter @avoid.quest/radio cf-typegen # Regenerate bindings
```

For explicitly requested deployments, see the [repository deployment commands](../../DEVELOPMENT.md#cloudflare-deployment).
