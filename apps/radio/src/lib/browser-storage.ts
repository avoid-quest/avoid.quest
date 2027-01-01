type StorageArea = "localStorage" | "sessionStorage";

export function getBrowserStorage(
  area: StorageArea,
  scope: Partial<Record<StorageArea, Storage>> = globalThis
): Storage | undefined {
  try {
    return scope[area];
  } catch {
    return undefined;
  }
}

export function whyNotSaved(error: unknown, otherwise: string): string {
  return error instanceof Error && error.name === "QuotaExceededError"
    ? "This browser's storage is full"
    : otherwise;
}
