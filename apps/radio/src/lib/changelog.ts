export type ChangelogEntry = {
  id: string;
  date: string;
  text: string;
};

export type ChangelogSeenAt = string | null | undefined;

const listeners = new Set<() => void>();

export function getChangelogSeenAt(storageKey: string): ChangelogSeenAt {
  try {
    return localStorage.getItem(storageKey);
  } catch {
    return undefined;
  }
}

export function markChangelogSeen(
  storageKey: string,
  at = new Date().toISOString()
): void {
  try {
    localStorage.setItem(storageKey, at);
  } catch {}
  for (const listener of listeners) {
    listener();
  }
}

export function subscribeChangelogSeen(listener: () => void): () => void {
  listeners.add(listener);
  window.addEventListener("storage", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
}

export function isChangelogEntryUnseen(
  entry: ChangelogEntry,
  seenAt: ChangelogSeenAt
): boolean {
  if (seenAt === undefined) {
    return false;
  }
  return seenAt === null || Date.parse(entry.date) > Date.parse(seenAt);
}
