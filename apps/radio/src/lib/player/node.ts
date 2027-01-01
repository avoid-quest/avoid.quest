import { modes } from "./current";
import { nodeEffects } from "./node-effects";
import { createNodeEngineOn } from "./node-engine";
import { lendPlayer, places } from "./player";

modes.nodeEffects = nodeEffects;
modes.createNodeEngine = createNodeEngineOn(lendPlayer, places);

export { getNodePlayback } from "@/lib/node-playback";
