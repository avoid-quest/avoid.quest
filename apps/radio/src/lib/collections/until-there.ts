type Watched = {
  subscribeChanges: (onChange: () => void) => { unsubscribe: () => void };
};

/** Waits for the change of `collection` that makes `isThere` true. */
export async function untilThere(
  collection: Watched,
  isThere: () => boolean
): Promise<void> {
  if (isThere()) {
    return;
  }
  // oxlint-disable-next-line promise/avoid-new -- a collection tells its changes by calls
  await new Promise<void>((resolve) => {
    const subscription = collection.subscribeChanges(() => {
      if (isThere()) {
        subscription.unsubscribe();
        resolve();
      }
    });
  });
}
