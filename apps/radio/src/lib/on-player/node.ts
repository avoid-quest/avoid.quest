import { onPlayer } from "./current";
import { nodeEffects } from "./node-effects";
import { createNodeEngineOnPlayer } from "./node-engine";
import { lendPlayer, places } from "./player";

onPlayer.nodeEffects = nodeEffects;
onPlayer.createNodeEngine = createNodeEngineOnPlayer(lendPlayer, places);
