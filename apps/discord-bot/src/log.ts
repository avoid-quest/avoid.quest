/** What the bot prints is its log, which its host keeps. */
export const logInfo = (...what: unknown[]): void => {
  // oxlint-disable-next-line no-console -- the bot's log, as said above
  console.log(...what);
};

export const logError = (...what: unknown[]): void => {
  // oxlint-disable-next-line no-console -- the bot's log, as said above
  console.error(...what);
};
