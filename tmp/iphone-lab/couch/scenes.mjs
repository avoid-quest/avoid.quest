// What a person does with Couch on an iPhone, in Safari itself.
import { nap, say, ok, keep } from "./lib.mjs";
const zoom = (page) => page.js("const v = visualViewport; return { scale: Math.round(v.scale * 100) / 100, top: Math.round(v.offsetTop), height: Math.round(v.height), of: innerHeight }");
/** Whether the field that has the focus is above the keyboard, and the page wasn't zoomed. */
const typing = async ({ page, phone }, what, picture) => { await nap(900); const v = await zoom(page), f = await page.js("const e = document.activeElement, r = e.getBoundingClientRect(); return { is: e.localName, name: e.getAttribute('aria-label') || e.id || e.placeholder, top: Math.round(r.top - visualViewport.offsetTop), bottom: Math.round(r.bottom - visualViewport.offsetTop), size: getComputedStyle(e).fontSize }"); if (picture) await phone.shot(picture); ok(`${what}: no zoom, the field is in sight`, v.scale === 1 && f.is !== "body" && f.top >= 0 && f.bottom <= v.height + 1, { ...v, ...f }); };

/** First visit: Safari's warning, the pairing page, Home. */
export async function join(lab) {
  const { phone, page, core, remote, url } = lab; say("   open:", (await phone.open(url)).trim()); await nap(6000); await phone.shot("join-1-warning"); keep("join-warning.txt", await phone.finger("/tree?app=safari"));
  if (!(await page.pages()).length) { for (const label of ["Show Details", "visit this website", "Visit Website"]) { const r = await phone.ask("/press", { app: "safari", label, part: 1, wait: 6 }); say(`   ${label}:`, r); await nap(1200); if (label !== "Visit Website") await phone.shot(`join-2-${label.split(" ")[0]}`); } }
  await page.until("Couch", "document.querySelector('.pair-form') ? true : false", 25000); await nap(800); await phone.shot("join-3-pair"); say("   page:", await phone.texts()); say("   screen:", await page.js("return { inner: [innerWidth, innerHeight], screen: [screen.width, screen.height], secure: isSecureContext, sw: 'serviceWorker' in navigator, dpr: devicePixelRatio, agent: navigator.userAgent }"));
  const t0 = Date.now(); await phone.press("css:#device-name"); await typing(lab, "naming the phone", "join-4-name"); say("   typed:", await phone.type("iPhone")); await nap(300); if ((await page.js("return document.querySelector('#device-name').value")) !== "iPhone") { say("   (typed by script: the keyboard gave", await page.js("return document.querySelector('#device-name').value"), ")"); await page.js("const i = document.querySelector('#device-name'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, 'iPhone'); i.dispatchEvent(new Event('input', { bubbles: true }))"); }
  await phone.press("css:#pairing-code"); await typing(lab, "typing the code", "join-5-code"); await phone.type(core.code()); await nap(700); await phone.shot("join-6-typed"); if (await phone.there("Pair")) await phone.press("Pair"); await page.until("Home", "document.querySelector('.pair-form') ? false : true"); say(`   paired after ${Date.now() - t0} ms`); await nap(2500); await phone.shot("join-7-home"); await remote.until("the phone", (s) => s.devices?.some((d) => d.name === "iPhone" && d.online)); keep("home-tree.txt", await phone.finger("/tree?app=safari"));
  // From here on the phone lends its speaker and its screen, as the switches in Settings do.
  await page.js("localStorage.setItem('couch.device-sharing', JSON.stringify({ audio: true, video: true }))"); await fresh(lab);
}
/** The page as after a visit without a tap. */
async function fresh({ page, phone, remote }) { const before = (await page.pages()).at(-1)?.id; await page.js("setTimeout(() => location.reload(), 50)").catch(() => {}); for (let i = 0; i < 80 && (await page.pages()).at(-1)?.id === before; i++) await nap(150); await page.until("Home", "document.querySelector('[data-now-playing],[data-media-tile],main') ? true : false", 15000); await remote.until("the phone", (s) => s.devices?.some((d) => d.name === "iPhone" && d.online)); await nap(1500); }
/** A tap where nothing happens: beside the page's title. */
const tapNowhere = async ({ phone, page }) => { const p = await page.js("for (const [x, y] of [[innerWidth - 6, innerHeight * 0.5], [6, innerHeight * 0.5], [6, innerHeight * 0.65], [innerWidth / 2, 8], [6, innerHeight * 0.3]]) { const e = document.elementFromPoint(x, y); if (e && !e.closest('button,a,input,[role]')) return { x, y }; } return { x: 4, y: 200 }"); return phone.tapAt(p.x, p.y); };

/** Nobody ever tapped: Couch says so, one tap is enough, and it counts for what comes next. */
export async function untouched(lab) {
  const { phone, page, ears, remote } = lab;
  await fresh(lab); const from = Date.now(); await lab.give("song-a.mp3", "Song A"); await nap(3000); await phone.shot("untouched-song"); const toasts = await phone.toasts(); ok("a song on a page nobody touched asks for a tap", toasts.some((t) => /tap/i.test(t)), toasts, ears.story(from), lab.status());
  const at = Date.now(); await phone.press("/^Tap to hear/"); await lab.hear("the tap on Tap to hear", "song-a", 5000, at); await nap(500); let t = Date.now(); await lab.give("film.mp4", "Film"); await lab.hear("a film right after it", "film", 8000, t); await lab.stop();
  await fresh(lab); t = Date.now(); await lab.give("film.mp4", "Film"); await nap(3500); await phone.shot("untouched-film"); say("   film without a tap:", await phone.toasts(), lab.status(), await page.js("return __lab.sounding()")); const tap = Date.now(); await tapNowhere(lab); await lab.hear("a tap anywhere, for the film", "film", 5000, tap); await lab.stop();
  await fresh(lab); await lab.give("apart-picture.mp4", "Apart"); await nap(3500); say("   apart without a tap:", await phone.toasts(), lab.status()); const tap2 = Date.now(); await tapNowhere(lab); await lab.hear("a tap anywhere, for picture and sound apart", "apart", 6000, tap2); await lab.stop();
}
/** One tap, then nothing: what another device chooses later has to sound. */
export async function later(lab) {
  const { phone, page, remote, M } = lab; const each = async (what, file, note, wait, more) => { await fresh(lab); await tapNowhere(lab); await nap(wait * 1000); const t = Date.now(); await lab.give(file, what, more); await lab.hear(`${what}, chosen elsewhere ${wait} s after the only tap`, note, 9000, t); };
  await each("a song", "song-a.mp3", "song-a", 10); let t = Date.now();
  // The same tap still has to count for these.
  for (const [what, file, note, wait] of [["then a film", "film.mp4", "film", 8], ["then picture and sound apart", "apart-picture.mp4", "apart", 8], ["then HLS", "hls/f.m3u8", "tv", 8], ["then live television", "tv/live.m3u8", "tv", 3], ["then a song again", "song-b.mp3", "song-b", 8]]) { await nap(wait * 1000); t = Date.now(); await lab.give(file, what); await lab.hear(what, note, 12000, t); if (/apart/.test(what)) await phone.shot("later-apart"); }
  await lab.stop(); await nap(12000); t = Date.now(); await lab.give("film-b.mp4", "Film B"); await lab.hear("a film 12 s after Stop", "film-b", 9000, t); await lab.stop();
  await each("a film", "film.mp4", "film", 10); await lab.stop(); await each("picture and sound apart", "apart-picture.mp4", "apart", 10); await lab.stop(); await each("HLS", "hls/f.m3u8", "tv", 10); await lab.stop();
}
/** What follows by itself. */
export async function next(lab) {
  const { phone, page, remote, ears } = lab; await fresh(lab); await tapNowhere(lab); await nap(300); const from = Date.now(); await lab.give("short-a.mp3", "Short A"); for (const [f, t] of [["short-film.mp4", "Short film"], ["short-b.mp3", "Short B"], ["apart-picture.mp4", "Apart"]]) await lab.give(f, t, { playNow: false });
  for (const [note, ms] of [["short-a", 8000], ["short-film", 16000], ["short-b", 16000], ["apart", 16000]]) await lab.hear(`by itself: ${note}`, note, ms, note === "short-a" ? from : Date.now()); say("   heard:", ears.story(from)); await phone.shot("next-apart");
  const t = Date.now(); await phone.press("Next", { wait: 2000, quiet: true }); await nap(800); await lab.stop();
}
/** Away from the page: the home screen, the lock, and back. */
export async function away(lab) {
  const { phone, page, remote, ears } = lab; await fresh(lab); await tapNowhere(lab); let t = Date.now(); await lab.give("long.mp3", "Long song"); await lab.hear("a long song", "long", 8000, t);
  await phone.home(); await nap(1500); t = Date.now(); await nap(6000); ok("it plays on under the home screen", /^long [3-9]/.test(ears.story(t)), ears.story(t)); await phone.shot("away-home");
  await remote.run({ type: "pause", playbackId: remote.state.player.playbackId, paused: true }).catch((e) => say(String(e))); await nap(1500); t = Date.now(); await nap(1500); ok("another device pauses it there", !/long/.test(ears.story(t)), ears.story(t)); await nap(20000); t = Date.now(); await remote.run({ type: "pause", playbackId: remote.state.player.playbackId, paused: false }).catch((e) => say("   ", String(e))); const heard = await ears.hears("long", 6000, t); say(`   Play from another device 20 s later, still under the home screen: ${heard === undefined ? "not heard" : `heard after ${heard} ms`}; ${lab.status()}`);
  await phone.front(); await nap(2500); await phone.shot("away-back"); say("   back:", await phone.toasts(), lab.status(), ears.story(Date.now() - 2000)); if (heard === undefined) { t = Date.now(); await lab.hear("and back in Safari it goes on", "long", 5000, t - 2500); }
  // Paused, away for a minute, back, and one tap on Play.
  await remote.run({ type: "pause", playbackId: remote.state.player.playbackId, paused: true }).catch(() => {}); await nap(500); await phone.home(); await nap(65000); await phone.front(); await nap(1500); t = Date.now(); const pressed = await phone.press("Play", { wait: 6000 }); await phone.shot("away-play"); await lab.hear("a tap on Play after a minute away", "long", 8000, t); if (!pressed) say("   page:", await phone.texts());
  // The next item by itself while the phone is locked.
  await lab.stop(); await lab.give("short-a.mp3", "Short A"); await lab.give("short-b.mp3", "Short B", { playNow: false }); await lab.give("short-film.mp4", "Short film", { playNow: false }); await nap(2500); t = Date.now(); await phone.lock(); await nap(2000); await phone.shot("away-locked"); keep("locked-tree.txt", await phone.finger("/tree?app=springboard")); await nap(26000); say("   heard while locked:", ears.story(t), "|", lab.status()); ok("the next song by itself on a locked phone", /short-b/.test(ears.story(t))); ok("and the film after it", /short-film/.test(ears.story(t)));
  await phone.home(); await nap(1200); await phone.home(); await nap(1500); await phone.front(); await nap(1500); await phone.shot("away-unlocked"); await lab.stop();
}
/** Held sideways, and the player page. */
export async function player(lab) {
  const { phone, page, remote } = lab; await fresh(lab); await tapNowhere(lab); let t = Date.now(); await lab.give("film.mp4", "A film with a rather long title that says a lot"); await lab.hear("a film", "film", 9000, t); await nap(800); await phone.shot("player-home"); await phone.press("/^Open player/", { wait: 4000 }); await nap(1800); await phone.shot("player-film"); keep("player-tree.txt", await phone.finger("/tree?app=safari")); say("   page:", await phone.texts());
  await phone.tapAt(200, 300); await nap(700); await phone.shot("player-film-tapped"); await phone.turn("left"); await nap(1500); await phone.shot("player-side"); await lab.hear("still heard sideways", "film", 3000); await phone.turn("up"); await nap(1000); await phone.shot("player-up-again"); await lab.stop();
}
