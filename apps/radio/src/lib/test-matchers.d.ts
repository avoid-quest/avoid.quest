import "bun:test";
import "jsdom";

/** Bun has them as `any`. They stand where a value does, whatever its type. */
type Matcher = never;

declare module "bun:test" {
  interface AsymmetricMatchers {
    any: (kind: abstract new (...input: never[]) => unknown) => Matcher;
    arrayContaining: (part: readonly unknown[]) => Matcher;
    closeTo: (value: number, digits?: number) => Matcher;
    objectContaining: (part: object) => Matcher;
    stringContaining: (part: string) => Matcher;
  }
}

declare module "jsdom" {
  /** It has these too, and its types don't say so. */
  interface DOMWindow {
    DOMRect: typeof DOMRect;
    PointerEvent: typeof PointerEvent;
  }
}
