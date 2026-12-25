/** A number of an effect's, by openDAW's name for it. Kit fills in what an effect lacks when it reads it. */
export function numberOf(effect: object, key: string): number {
  const value: unknown = Reflect.get(effect, key);
  return typeof value === "number" ? value : 0;
}
