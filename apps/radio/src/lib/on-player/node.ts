import { onPlayer } from "./current";
import { createNodeEngineOnPlayer } from "./node-engine";
import { lendPlayer, places } from "./player";

onPlayer.createNodeEngine = createNodeEngineOnPlayer(lendPlayer, places);
