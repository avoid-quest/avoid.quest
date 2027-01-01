import "bun:test";
import "jsdom";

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
  interface DOMWindow {
    DOMRect: typeof DOMRect;
    PointerEvent: typeof PointerEvent;
  }
}
