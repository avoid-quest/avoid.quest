import type { Plugin } from "vite";

const OLD_NAMES = [
  "dsp-processor-bundle.js",
  "opendaw/nam.wasm",
  "opendaw/plugins/catalogue.json",
  "opendaw/plugins/opendaw.autotune/device_autotune.wasm",
  "opendaw/plugins/opendaw.compressor/device_compressor.wasm",
  "opendaw/plugins/opendaw.convolver/device_convolver.wasm",
  "opendaw/plugins/opendaw.corrode/device_corrode.wasm",
  "opendaw/plugins/opendaw.crusher/device_crusher.wasm",
  "opendaw/plugins/opendaw.dattorro-reverb/device_dattorro_reverb.wasm",
  "opendaw/plugins/opendaw.delay/device_delay.wasm",
  "opendaw/plugins/opendaw.delay/migrate.js",
  "opendaw/plugins/opendaw.fold/device_fold.wasm",
  "opendaw/plugins/opendaw.gate/device_gate.wasm",
  "opendaw/plugins/opendaw.maximizer/device_maximizer.wasm",
  "opendaw/plugins/opendaw.neural-amp/device_neural_amp.wasm",
  "opendaw/plugins/opendaw.revamp/device_revamp.wasm",
  "opendaw/plugins/opendaw.revamp/migrate.js",
  "opendaw/plugins/opendaw.reverb/device_reverb.wasm",
  "opendaw/plugins/opendaw.stereo-tool/device_stereo_tool.wasm",
  "opendaw/plugins/opendaw.tidal/device_tidal.wasm",
  "opendaw/plugins/opendaw.tidal/migrate.js",
  "opendaw/plugins/opendaw.tuner/device_tuner.wasm",
  "opendaw/plugins/opendaw.vocoder/device_vocoder.wasm",
  "opendaw/plugins/opendaw.waveshaper/device_waveshaper.wasm",
  "opendaw/processors.js",
  "opendaw/wasm-offline-worker.js",
  "opendaw/wasm-processor.js",
  "opendaw/wasm/engine.wasm",
  "opendaw/wasm/plugins/device_apparat.wasm",
  "opendaw/wasm/plugins/device_playfield_sample.wasm",
  "opendaw/wasm/plugins/device_spielwerk.wasm",
  "opendaw/wasm/plugins/device_wclap.wasm",
  "opendaw/wasm/plugins/device_wclap_instrument.wasm",
  "opendaw/wasm/plugins/device_wclap_midi.wasm",
  "opendaw/wasm/plugins/device_werkstatt.wasm",
  "opendaw/wasm/stretch_wasm.wasm",
];

export function oldNamesPlugin(site: string): Plugin {
  return {
    applyToEnvironment: ({ name }) => name === "client",
    async generateBundle() {
      if (!process.env.CI) {
        return;
      }
      await Promise.all(
        OLD_NAMES.map(async (fileName) => {
          const get = async () => {
            const answer = await fetch(new URL(fileName, site), {
              signal: AbortSignal.timeout(10_000),
            });
            if (!answer.ok) {
              throw new Error(`it answered ${answer.status}`);
            }
            return new Uint8Array(await answer.arrayBuffer());
          };
          try {
            const source = await get().catch(get);
            this.emitFile({ fileName, source, type: "asset" });
          } catch (error) {
            this.warn(`Lost the old name ${fileName}: ${String(error)}`);
          }
        })
      );
    },
    name: "old-names",
  };
}
