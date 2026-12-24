# openDAW effects implementation

## Architecture

The radio routes active effect trees supported by openDAW through its official client-side engine:

```text
deck AudioNode
  -> openDAW monitoring input
  -> Tape audio unit
  -> Rust/WASM stock-effect graph
  -> openDAW monitoring return
  -> radio cue/fader/meter/output graph
```

One shared openDAW `Project` owns one Tape audio unit per monitored live source. That keeps deck-to-deck sidechains inside one graph and gives Delay and Tidal one persisted session tempo. The project never uploads deck audio or performs server-side audio processing.

Vite serves and emits the engine, realtime worklet, offline worker, openDAW's effect plugins with their catalogue (`/opendaw/plugins`, from `@opendaw/stock-plugins`), and the lazy NAM runtime below `/opendaw/`. A build puts them one folder deeper, named after their content, so they are cached for good and an open tab keeps its own engine over an update. Development and production builds use the same package-derived assets; generated WASM files are not copied into source control.

Runtime selection applies to the whole sound's active effect tree, including nested containers. The radio AudioWorklet compatibility runtime plays a tree with a sidechain on an effect other than Compressor, Gate or Vocoder, and every tree where openDAW can't run, as in Safari. Disabled effects are retained in state but excluded from official adapter input. With no enabled effects or zero global wet mix, the effects route bypasses processing. The whole mixed tree stays ordered on compatibility. See the selection rules in `openDawFallback` from `@avoid.quest/media/opendaw` and [`effects-controller.ts`](src/lib/audio/manager/effects-controller.ts). If the official engine cannot initialize, all live graphs reconnect through this compatibility runtime and the app displays a warning.

The live-radio project intentionally does not initialize openDAW soundfont or OPFS worker services. Stock effects and Tape monitoring do not need them. Project sample and soundfont managers therefore fail explicitly if a device tries to request those unavailable resources.

## Supported devices

The picker exposes these exact 20 devices and containers:

| Kind      | Radio label     | openDAW device         |
| --------- | --------------- | ---------------------- |
| Effect    | Dattorro Reverb | `DattorroReverb`       |
| Effect    | Crusher         | `Crusher`              |
| Effect    | Fold            | `Fold`                 |
| Effect    | 7-Band EQ       | `Revamp`               |
| Effect    | Delay           | `Delay`                |
| Effect    | Compressor      | `Compressor`           |
| Effect    | Stereo Tool     | `StereoTool`           |
| Effect    | Tidal           | `Tidal`                |
| Effect    | Free Reverb     | `Reverb`               |
| Effect    | Gate            | `Gate`                 |
| Effect    | Waveshaper      | `Waveshaper`           |
| Effect    | Maximizer       | `Maximizer`            |
| Effect    | Vocoder         | `Vocoder`              |
| Effect    | Tone3000        | `NeuralAmp`            |
| Effect    | Werkstatt       | `Werkstatt`            |
| Effect    | Autotune        | `Autotune`             |
| Effect    | Pitch Shifter   | `Werkstatt`            |
| Container | FX Composite    | `AudioEffectComposite` |
| Container | Stereo Split    | `StereoComposite`      |
| Container | Frequency Split | `FrequencySplit`       |

FX Composite supports parallel child chains with gain, pan, mute, solo, and editable names. Stereo Split has fixed Left and Right child chains. Frequency Split supports two, three, or four bands and ordered crossover frequencies. All three containers accept recursive nested effects and containers. The current UI can add, edit, enable, and remove nested children; it does not expose nested-effect or branch drag reordering.

Pitch Shifter is a script of `@avoid.quest/media` on a Werkstatt device. The compatibility runtime plays it, and Autotune, with the same class. Its sound comes out 0.15 seconds late on both, and the dry sound of its own mix is as late.

Compressor and Gate always expose the other live deck as a sidechain input. Vocoder exposes it when its modulator is set to External sidechain. There is no separate sidechain-health status display.

Tone3000 reads a user-selected local `.nam` JSON model, persists its contents locally, and passes it to the official NAM WASM runtime. No model, external credential, or Tone3000 network request is bundled.

Werkstatt retains openDAW's `ScriptCompiler`, hot-swaps a stable device UUID, and derives typed/grouped controls from official source declarations. The playground includes Pass Through and all six official examples, while runtime messages surface compile and processor failures. The current official audio-effect bridge does not forward `@sample` data, so the UI explains that technical limit and only preserves legacy saved reference maps.

Playback-session parsing normalizes legacy flat chains and adds the default tempo without dropping effect IDs, ordering, or known parameter values. Stored Limiters become a Compressor and stored Distortions a Waveshaper, with settings matched on recordings, and a stored pitch factor becomes semitones, which are written back as a factor too for the release before ([`retired-effects.ts`](src/lib/audio/dsp/effects/retired-effects.ts)). Nested routing, crossover state, sidechain channel IDs, and tempo round-trip through the persisted session schema. DJ sessions persist locally; verify them by reload and focused schema tests. File backups include the Node graph, master volume and referenced NAM assets, as described in the [current Node contract](src/components/radio/NODE_MODE_PROPOSAL.md).

## Stream compatibility

Built-in NTS stations use the CORS-enabled canonical streams:

- `https://streams.radiomast.io/nts1`
- `https://streams.radiomast.io/nts2`

Playback also rewrites the two historical `https://stream-relay-geo.ntslive.net/stream*` URLs to those canonical endpoints before assigning the media element. Keep `HTMLMediaElement.crossOrigin = "anonymous"`: Web Audio processing requires a CORS-readable stream, and removing it would not make the legacy redirect safe for effects.

## Technical limits

- openDAW monitoring has 16 input channels and gives every source two of them, so the shared runtime supports at most eight simultaneous sources in one `AudioContext`. A ninth plays in compatibility mode until channels come free.
- openDAW lines up what plays side by side: a mix or a branch with a Maximizer, a Compressor with lookahead, a Fold or an Autotune comes out as late as that effect.
- A Tone3000 device passes audio through until a valid local `.nam` model has loaded. A valid model is a user-provided manual-test prerequisite.
- Werkstatt custom sample declarations are unavailable because the radio does not provide openDAW project sample storage.
- The published openDAW `EffectBox` type omits Frequency Split even though its factory and engine support it. The adapter contains a narrow local type workaround pending an upstream declaration fix.
- PWA service-worker requests are network-only. The worker does not cache engine, worklet, plugin, WASM, or cross-origin stream responses.

Use [`OPENDAW_MANUAL_TEST_CHECKLIST.md`](./OPENDAW_MANUAL_TEST_CHECKLIST.md) for the practical browser verification pass.
