/** How a gain moves without a click. */

/** Cable level and mute changes: `setTargetAtTime` with τ = 5 ms. */
const LANE_LEVEL_TIME_CONSTANT_S = 0.005;
/** The layout duck ramps out, and back, over 20 ms. */
export const LANE_DUCK_MS = 20;

/**
 * Pins the param where it is now, mid-ramp included, so a new ramp starts
 * without a jump. Without cancelAndHoldAtTime, the value is read before the
 * cancel drops the ramp it sits on.
 */
function holdParam(param: AudioParam, now: number): void {
  const cancelAndHoldAtTime = param.cancelAndHoldAtTime?.bind(param);
  if (cancelAndHoldAtTime) {
    cancelAndHoldAtTime(now);
    return;
  }
  const held = param.value;
  param.cancelScheduledValues(now);
  param.setValueAtTime(held, now);
}

/** Ramps a level change from wherever the param is now, τ = 5 ms. */
function settleParam(
  param: AudioParam,
  context: BaseAudioContext,
  value: number
): void {
  const now = context.currentTime;
  holdParam(param, now);
  param.setTargetAtTime(value, now, LANE_LEVEL_TIME_CONSTANT_S);
}

export function settleGain(gain: GainNode, level: number): void {
  settleParam(gain.gain, gain.context, level);
}

/** The layout duck's linear ramp, over `LANE_DUCK_MS`. */
export function rampGain(gain: GainNode, level: number): void {
  const now = gain.context.currentTime;
  holdParam(gain.gain, now);
  gain.gain.linearRampToValueAtTime(level, now + LANE_DUCK_MS / 1000);
}

export function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
