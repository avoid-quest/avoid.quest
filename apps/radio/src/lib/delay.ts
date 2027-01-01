export function delay(ms: number): Promise<void> {
  // oxlint-disable-next-line promise/avoid-new -- a timer tells by a call, and browsers have no other
  return new Promise((resolve) => setTimeout(resolve, ms));
}
