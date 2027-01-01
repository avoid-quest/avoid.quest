export function numberOf(effect: object, key: string): number {
  const value: unknown = Reflect.get(effect, key);
  return typeof value === "number" ? value : 0;
}
