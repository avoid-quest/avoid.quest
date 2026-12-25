# openDAW effects implementation

## Architecture

All effects play on openDAW's official client-side engine:

```text
deck AudioNode
  -> openDAW monitoring input
  -> Tape audio unit
  -> Rust/WASM stock-effect graph
  -> openDAW monitoring return
  -> radio cue/fader/meter/output graph
```

An openDAW `Project` owns one Tape audio unit per monitored sound. That keeps deck-to-deck sidechains inside one graph and gives Delay and Tidal one persisted session tempo. The project never uploads deck audio or performs server-side audio processing.

Vite serves and emits the engine, realtime worklet, offline worker, openDAW's effect plugins with their catalogue (`/opendaw/plugins`, from `@opendaw/stock-plugins`), and the lazy NAM runtime below `/opendaw/`. A build puts them one folder deeper, named after their content, so they are cached for good and an open tab keeps its own engine over an update. Development and production builds use the same package-derived assets; generated WASM files are not copied into source control.

Disabled effects are retained in state. With no enabled effects or zero global wet mix, the sound bypasses the engine.

Where openDAW can't start, the sound plays on without effects and the deck or the node says why, in the words of `whyDry` in [`telling.ts`](src/lib/on-player/telling.ts). openDAW is asked for again when the effects are turned off and on. It needs a secure page, WebAssembly with SIMD and `Promise.withResolvers` (Chrome 119, Firefox 121, Safari 17.4); a station itself needs `URL.parse` (Chrome 126, Firefox 126, Safari 18). So what is left is mostly a file that doesn't load.

The live-radio project intentionally does not initialize openDAW soundfont or OPFS worker services. Stock effects and Tape monitoring do not need them. Project sample and soundfont managers therefore fail explicitly if a device tries to request those unavailable resources.

## Supported devices

The pickers list `OPENDAW_EFFECTS` of `@avoid.quest/media/opendaw`: every audio effect in openDAW's own catalogue, with its name, description and tags. A panel draws `describeEffect(type).parameters`, so an effect that comes with an update of openDAW is there with its knobs, and no file of Radio's names it. [`parameter-rows.ts`](src/components/audio/effect-params/parameter-rows.ts) groups controls by what openDAW calls them, and [`effect-constants.tsx`](src/components/audio/effect-constants.tsx) picks an icon by tag.

Radio names an effect only where it needs something of its own:

- **Werkstatt** has an editor for its script, **Tone3000** (`NeuralAmp`) a picker for its model.
- **Compressor** and **Revamp** have a curve over their knobs.
- **Containers** hold other effects. In Node they are the Split, Stereo Split, Mid/Side Split and Band Split.
- **Radio's own engine** plays the effects it has a processor for ([`effect-processor-factory.ts`](src/lib/audio/dsp/effect-processor-factory.ts)) and lets the sound through any other.

Kit leaves out what has no use yet, with the reasons in its `exceptions.ts`: the Convolver, whose room has to be loaded, the Tuner, whose reading has to be shown, and three that need more of openDAW's studio.

FX Composite supports parallel child chains with gain, pan, mute, solo, and editable names. Stereo Split has fixed Left and Right child chains, Mid/Side Split fixed Mid and Side. Frequency Split supports two, three, or four bands and ordered crossover frequencies. All containers accept recursive nested effects and containers. The current UI can add, edit, enable, and remove nested children; it does not expose nested-effect or branch drag reordering.

Pitch Shifter is a script of `@avoid.quest/media` on a Werkstatt device. Its sound comes out 0.15 seconds late, and the dry sound of its own mix is as late.

Compressor, Gate and Vocoder expose the other live deck as a sidechain input. A Vocoder with one listens to it, whatever its modulator is set to. openDAW has such an input on no other effect, so a stored one is dropped there. There is no separate sidechain-health status display.

Tone3000 reads a user-selected local `.nam` JSON model, persists its contents locally, and passes it to the official NAM WASM runtime. No model, external credential, or Tone3000 network request is bundled.

Werkstatt retains openDAW's `ScriptCompiler`, hot-swaps a stable device UUID, and derives typed/grouped controls from official source declarations. The playground includes Pass Through and all six official examples, while runtime messages surface compile and processor failures. The current official audio-effect bridge does not forward `@sample` data, so the UI explains that technical limit and only preserves legacy saved reference maps.

Playback-session parsing normalizes legacy flat chains and adds the default tempo without dropping effect IDs, ordering, or known parameter values. Stored Limiters become a Compressor and stored Distortions a Waveshaper, with settings matched on recordings, and a stored pitch factor becomes semitones ([`retired-effects.ts`](src/lib/audio/dsp/effects/retired-effects.ts)). Until December 2026, effects and their fields had names of kit's own: [`old-names.ts`](src/lib/audio/dsp/effects/old-names.ts) reads those, with the values and starts they had then, and MIDI mappings follow their knob. A Node patch with openDAW's names has version 3, which a tab with an older release opens read-only. Nested routing, crossover state, sidechain channel IDs, and tempo round-trip through the persisted session schema. DJ sessions persist locally; verify them by reload and focused schema tests. File backups include the Node graph, master volume and referenced NAM assets, as described in the [current Node contract](src/components/radio/NODE_MODE_PROPOSAL.md).

## Stream compatibility

Built-in NTS stations use the CORS-enabled canonical streams:

- `https://streams.radiomast.io/nts1`
- `https://streams.radiomast.io/nts2`

Playback also rewrites the two historical `https://stream-relay-geo.ntslive.net/stream*` URLs to those canonical endpoints before assigning the media element. Keep `HTMLMediaElement.crossOrigin = "anonymous"`: Web Audio processing requires a CORS-readable stream, and removing it would not make the legacy redirect safe for effects.

## Technical limits

- `@avoid.quest/media` puts up to four sounds and sidechain inputs on one openDAW engine, and opens another when they are taken.
- openDAW lines up what plays side by side: a mix or a branch with a Maximizer, a Compressor with lookahead, a Fold or an Autotune comes out as late as that effect.
- A Tone3000 device passes audio through until a valid local `.nam` model has loaded. A valid model is a user-provided manual-test prerequisite.
- Werkstatt custom sample declarations are unavailable because the radio does not provide openDAW project sample storage.
- The published openDAW `EffectBox` type omits Frequency Split even though its factory and engine support it. The adapter contains a narrow local type workaround pending an upstream declaration fix.
- PWA service-worker requests are network-only. The worker does not cache engine, worklet, plugin, WASM, or cross-origin stream responses.

Use [`OPENDAW_MANUAL_TEST_CHECKLIST.md`](./OPENDAW_MANUAL_TEST_CHECKLIST.md) for the practical browser verification pass.
