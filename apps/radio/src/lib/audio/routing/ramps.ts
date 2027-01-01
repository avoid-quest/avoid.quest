const LANE_LEVEL_TIME_CONSTANT_S = 0.005;
export const LANE_DUCK_MS = 20;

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

export function rampGain(gain: GainNode, level: number): void {
  const now = gain.context.currentTime;
  holdParam(gain.gain, now);
  gain.gain.linearRampToValueAtTime(level, now + LANE_DUCK_MS / 1000);
}
