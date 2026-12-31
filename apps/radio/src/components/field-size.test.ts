import { expect, test } from "bun:test";

const FIELD =
  /<(?:Control|Input|InputGroupInput|Textarea|input|textarea)\b[^>]*?className=(?:"(?<quoted>[^"]*)"|\{(?<braced>[^}]*)\})/gsu;
const SMALL = /(?<![\w:-])text-(?:2xs|xs|sm|\[)/u;

// Safari zooms into a field with smaller text when somebody taps it, and stays there.
test("no field has less than 16 px on a phone", async () => {
  const small: string[] = [];
  for await (const file of new Bun.Glob("**/*.tsx").scan(import.meta.dir)) {
    const source = await Bun.file(`${import.meta.dir}/${file}`).text();
    for (const match of source.matchAll(FIELD)) {
      const { braced: code = "", quoted: text } = match.groups ?? {};
      const named = new RegExp(`const ${code.trim()} = "([^"]*)"`, "u");
      if (SMALL.test(text ?? named.exec(source)?.[1] ?? code)) {
        small.push(`${file}: ${text ?? code}`);
      }
    }
  }
  expect(small).toEqual([]);
});
