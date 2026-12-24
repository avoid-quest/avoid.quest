// Safari itself in the simulator, by WebDriver: node safari.mjs <simulator's id>
const driver = "http://127.0.0.1:4723";
const ask = async (method, path, body) => {
  const answer = await (await fetch(driver + path, { method, body: body && JSON.stringify(body), headers: { "content-type": "application/json" } })).json();
  if (answer.value?.error) throw new Error(answer.value.error + ": " + answer.value.message);
  return answer.value;
};
const session = await ask("POST", "/session", { capabilities: { alwaysMatch: { browserName: "safari", platformName: "iOS", "safari:useSimulator": true, "safari:deviceUDID": process.argv[2] } } });
console.log("session", JSON.stringify(session.capabilities));
const at = "/session/" + session.sessionId;
await ask("POST", at + "/timeouts", { script: 60000 });
const run = async (label, body) => {
  try { console.log(label + ":", JSON.stringify(await ask("POST", at + "/execute/async", { script: `const done = arguments[arguments.length - 1]; (async () => { ${body} })().then(done, (e) => done(String(e)));`, args: [] }))); }
  catch (error) { console.log(label + ":", String(error)); }
};
const tap = async () => { const button = await ask("POST", at + "/element", { using: "css selector", value: "#tap" }); await ask("POST", `${at}/element/${Object.values(button)[0]}/click`, {}); };
await ask("POST", at + "/url", { url: "http://localhost:8770/?isolate=credentialless" });
await run("credentialless", "return { isolated: crossOriginIsolated, sab: typeof SharedArrayBuffer }");
await ask("POST", at + "/url", { url: "http://localhost:8770/?isolate=require-corp" });
await run("support", "return probe.support()");
await run("context without a tap", "return probe.context()");
await run("ready", "probe.onTap = () => { probe.onTap = null; probe.tapped = probe.context(); }; return 1");
await tap();
await run("context after a tap", "return { taps: probe.taps, context: await probe.tapped }");
await run("decode mp3", 'return probe.decode("sine-44100.mp3", "mp3")');
await run("decode he-aac", 'return probe.upperBand("noise-44100-he.aac", "mp4a.40.5")');
for (const [label, path] of [["file", "/audio/two-tones.mp3"], ["live", "/live/two-tones.mp3"], ["live with a length", "/live/two-tones.mp3?length=1073741823&range=1"]]) {
  await run("ready", `probe.onTap = () => { probe.onTap = null; probe.heard = probe.series(location.origin + "${path}", 12); }; return 1`);
  await tap();
  await run(label, "return probe.heard");
}
await run("ready", 'probe.onTap = () => { probe.onTap = null; probe.heard = probe.live(location.origin + "/live/two-tones.mp3", 20); }; return 1');
await tap();
await run("fetch, AudioDecoder, worklet", "return probe.heard");
await ask("DELETE", at);
