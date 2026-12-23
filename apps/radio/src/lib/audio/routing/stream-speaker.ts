/**
 * Stream Speaker
 *
 * What a second speaker needs in Chromium: a MediaStreamDestination that an
 * `<audio>` with its own `setSinkId` plays. The CUE sink and Node's Output
 * devices share it.
 */

/**
 * Keeps the stream that `element` already plays at the right speed. Returns
 * what ends it.
 *
 * Chromium guesses a stream's speed from when its blocks came and went. After a
 * pause, as when nothing feeds it for a while, it plays 10% too slow for about
 * ten seconds and then too fast for twenty. Lasting silence fills every pause
 * but a suspended context's. After that the element gets its stream anew, as a
 * new stream is exact at once. Don't pause and play it instead: that starts up
 * to 4% off, and at the first start a listener would hear it bend.
 */
export function keepSpeed(
  destination: MediaStreamAudioDestinationNode,
  element: HTMLAudioElement
): () => void {
  const { context } = destination;
  const silence = context.createConstantSource();
  silence.offset.value = 0;
  silence.connect(destination);
  silence.start();

  let paused = false;
  const onStateChange = () => {
    // The first "running" often comes after the element plays: that is no pause.
    if (context.state === "running" && paused) {
      element.srcObject = destination.stream;
      // Only the caller's own pause breaks it off.
      element.play().catch(() => undefined);
    }
    paused = context.state !== "running";
  };
  context.addEventListener("statechange", onStateChange);
  return () => {
    context.removeEventListener("statechange", onStateChange);
    silence.stop();
  };
}
