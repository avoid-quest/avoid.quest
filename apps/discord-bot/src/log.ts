import { formatWithOptions } from "node:util";

/** What `console.log` prints, on stdout. */
export function logInfo(...args: unknown[]): void {
  writeLine(process.stdout, args);
}

/** What `console.error` prints, on stderr. */
export function logError(...args: unknown[]): void {
  writeLine(process.stderr, args);
}

// Like `console`, inspected values are colored only on a color terminal.
function writeLine(stream: NodeJS.WriteStream, args: unknown[]): void {
  const colors = stream.isTTY && stream.hasColors();
  stream.write(`${formatWithOptions({ colors }, ...args)}\n`);
}
