// ready.mjs <build folder> <lab|plain>: lets Core read the lab's media from 127.0.0.1, gives it an item whose picture and sound are apart, and the page the lab's script.
import { readFileSync, writeFileSync } from "node:fs";
const [at, kind = "lab"] = process.argv.slice(2);
for (const name of ["core", "audio-worker"]) {
  const file = `${at}/build/${name}.mjs`; let text = readFileSync(file, "utf8"); if (text.includes("/* lab */")) continue; const was = text;
  text = text.replace("function isPublicIp(ip) {", 'function isPublicIp(ip) { /* lab */ if (ip === "127.0.0.1") return true;');
  if (name === "core") { if (text === was) throw new Error("Core's address check has moved"); const before = text;
    text = text.replace(/(async function resolveOtherSite\(source, options\) \{)([\s\S]*?)\n  return media;\n\}/, (_, head, body) => `${head}${body}\n  if (source.includes("apart-picture")) media.audioSource = source.replace("apart-picture.mp4", "apart-sound.m4a");\n  return media;\n}`); if (text === before) throw new Error("resolveOtherSite has moved"); }
  writeFileSync(file, text);
}
if (kind === "lab") { const file = `${at}/dist/index.html`, text = readFileSync(file, "utf8"); if (!text.includes("/__lab/")) writeFileSync(file, text.replace("<head>", '<head><script src="/__lab/lab.js"></script>')); }
console.log("ready", at, kind);
