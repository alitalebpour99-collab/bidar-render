// The renderer of Bidar's Reels. It asks the site for work, renders what it is
// given, and hands the files back; the site then shows each Reel to the owner
// and posts it at its hour. The contract is docs/contract.md (Divan's, renamed).
//
// It runs on GitHub's machines (.github/workflows/render.yml), one pass every
// quarter of an hour, and by hand on any machine with Node and room for a
// headless Chrome. It never runs on Ahura's shared server.
//
//   BIDAR_RENDER_SECRET=… node worker.mjs            one pass: take what waits, render, hand back, end
//   BIDAR_RENDER_SECRET=… node worker.mjs --loop     stays up: looks every two minutes
//   BIDAR_URL=http://localhost:3000                  another address (default https://bidar.ahura.cloud)
//
// Nothing of a Reel's content is printed: a Reel is the owner's to see first.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { bundle } from "@remotion/bundler";
import { makeCancelSignal, renderMedia, renderStill, selectComposition } from "@remotion/renderer";
import { finish, level } from "./finish.mjs";
import { burnCover, coverToBurn } from "./burn.mjs";
import { enforce, likeness, preflight, syncPreflight } from "./gate.mjs";
import { enforceFresh, remember } from "./fresh.mjs";
import { bookVoice, dropVoice, duckOf, voiceFiles } from "./voice.mjs";
import { hasBed, score } from "./music.mjs";

const SITE = (process.env.BIDAR_URL ?? "https://bidar.ahura.cloud").replace(/\/+$/, "");
const SECRET = process.env.BIDAR_RENDER_SECRET ?? "";
const LOOP = process.argv.includes("--loop");
const POLL_MS = Math.max(30, Number(process.env.POLL_SECONDS) || 120) * 1000;
const CONCURRENCY = Math.max(1, Math.min(4, Number(process.env.RENDER_CONCURRENCY) || Math.min(4, os.cpus().length)));
const GL = process.env.RENDER_GL || undefined;
// what this bundle can draw beyond the Reels (docs/contract.md, `can`): the Story (src/Story.tsx), the carousel (src/Cards.tsx) and the seamless loop (src/set/loop.ts)
const CAN = process.env.RENDER_CAN ?? "story,cards,loop";
// the machine must have this much memory free before a Reel is started, and this much while it renders (Linux only)
const START_FREE_MB = Number(process.env.START_FREE_MB) || 2200;
const ABORT_FREE_MB = Number(process.env.ABORT_FREE_MB) || 450;
const HOLD_UNTIL = Date.parse(process.env.HOLD_UNTIL ?? "") || 0;
// the set style's switches (README «The set style»): the old look, the badge
const SWITCHES = { ...(process.env.BIDAR_STYLE ? { style: process.env.BIDAR_STYLE } : {}), ...(process.env.BIDAR_BADGE === "off" ? { badge: false } : {}) };

/**
 * The renderer's version (the commit it runs), sent with a final failure: the site parks a refused episode until its
 * input or this version changes, so the same input is never made again for nothing (bidar lib/social/parked.ts).
 */
const VERSION = (() => {
  const given = String(process.env.RENDER_VERSION ?? process.env.SOURCE_COMMIT ?? "").trim();
  if (given) return given.slice(0, 40);
  try {
    const head = fs.readFileSync(".git/HEAD", "utf8").trim();
    const ref = /^ref: (.+)$/.exec(head)?.[1];
    return (ref ? fs.readFileSync(path.join(".git", ref), "utf8").trim() : head).slice(0, 40);
  } catch {
    return "";
  }
})();

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const state = { rendered: 0, failed: 0 };
/**
 * A Reel that has not been drawn in this long is given up and tried again
 * later, with what it had reached in the log (ported from Divan's worker): on
 * 1 and 2 November the «مرزها» map Reel hung six runs of 90 minutes each, and
 * nothing else of the day was drawn. A Reel of 30 to 40 seconds takes a few
 * minutes.
 */
const RENDER_MAX_MS = Number(process.env.RENDER_MAX_MS) || 15 * 60_000;

async function call(query, init = {}, tries = 3) {
  let last = "";
  for (let n = 1; n <= tries; n += 1) {
    try {
      const res = await fetch(`${SITE}/api/social/work${query}`, { ...init, headers: { authorization: `Bearer ${SECRET}`, ...(init.headers ?? {}) }, signal: AbortSignal.timeout(180_000) });
      const body = await res.json().catch(() => null);
      if (res.ok && body?.ok) return body;
      last = `HTTP ${res.status} ${body?.error ?? ""}`.trim();
      // a refusal will not change by asking again
      if (res.status >= 400 && res.status < 500) break;
    } catch (e) {
      last = e instanceof Error ? e.name : "error";
    }
    if (n < tries) await sleep(4000 * n);
  }
  throw new Error(`the site did not accept the call (${last})`);
}

/** Memory that can still be had (Linux), or null on a machine that does not say. */
function freeMb() {
  try {
    const mem = fs.readFileSync("/proc/meminfo", "utf8");
    const mb = Number(/^MemAvailable: *([0-9]+)/m.exec(mem)?.[1]) / 1024;
    return Number.isFinite(mb) ? mb : null;
  } catch {
    return null;
  }
}

let serveUrl = "";
async function site() {
  if (serveUrl) return serveUrl;
  serveUrl = fs.existsSync("bundle/index.html") ? path.resolve("bundle") : await bundle({ entryPoint: path.resolve("src/index.ts"), outDir: path.resolve("bundle"), publicDir: path.resolve("public") });
  fs.mkdirSync(path.join(serveUrl, "public"), { recursive: true });
  fs.mkdirSync("out", { recursive: true });
  return serveUrl;
}

/** A carousel: every card a JPEG of 1080 by 1350, in order (ported from Divan's worker). Returns the files. */
async function renderCards(job, serve, chromiumOptions, timeoutInMilliseconds, out) {
  const composition = await selectComposition({ serveUrl: serve, id: "cards", inputProps: job.props, chromiumOptions, timeoutInMilliseconds });
  for (let frame = 0; frame < composition.durationInFrames; frame += 1) {
    const output = path.resolve("out", `${job.name}-${frame + 1}.jpg`);
    out.push(output);
    await renderStill({ composition, serveUrl: serve, output, frame, inputProps: job.props, imageFormat: "jpeg", jpegQuality: 92, chromiumOptions, timeoutInMilliseconds });
  }
  return out;
}

/** A carousel from claim to hand-back: the pictures (slide1, slide2, …), the first one again as the cover, then done. */
async function renderPictures(job, serve, t0) {
  const chromiumOptions = { gl: GL };
  const timeoutInMilliseconds = 120_000;
  const files = [];
  try {
    await renderCards(job, serve, chromiumOptions, timeoutInMilliseconds, files);
    for (const [i, file] of files.entries()) await call(`?id=${job.id}&file=slide${i + 1}`, { method: "POST", headers: { "content-type": "image/jpeg" }, body: fs.readFileSync(file) });
    await call(`?id=${job.id}&file=cover`, { method: "POST", headers: { "content-type": "image/jpeg" }, body: fs.readFileSync(files[0]) });
    await call(`?id=${job.id}&done=1`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ pictures: files.length }) });
    if (fresh?.sig) {
      try {
        remember(fresh.sig);
      } catch (err) {
        console.log(`Reel ${job.id}: its signature could not be kept (${err instanceof Error ? err.message : err})`);
      }
    }
    state.rendered += 1;
    console.log(`post ${job.id} (cards): ${files.length} pictures, rendered and handed back in ${Math.round((Date.now() - t0) / 1000)} s`);
    return true;
  } catch (e) {
    state.failed += 1;
    // only the error's first line, cut short, goes to the site, and none of it to the log
    const reason = String(e instanceof Error ? e.message : e).split("\n")[0].slice(0, 240);
    console.log(`post ${job.id} (cards): failed after ${Math.round((Date.now() - t0) / 1000)} s`);
    await call(`?id=${job.id}&failed=1`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ error: reason }) }).catch(() => undefined);
    return false;
  } finally {
    for (const file of files) fs.rmSync(file, { force: true });
  }
}

async function render(job) {
  const t0 = Date.now();
  const serve = await site();
  // a carousel is pictures, not a video; a Story is a short video like a Reel (src/Story.tsx), with its bed and no narrator
  if (job.format === "cards") return renderPictures(job, serve, t0);
  const publicDir = path.join(serve, "public");
  const video = path.resolve("out", `${job.name}.mp4`);
  const cover = path.resolve("out", `${job.name}.jpg`);
  const designed = path.resolve("out", `${job.name}.designed.jpg`);
  const music = hasBed(job.format) ? `music-${job.name}.wav` : null;
  const chromiumOptions = { gl: GL };
  const timeoutInMilliseconds = 120_000;
  const { cancelSignal, cancel } = makeCancelSignal();
  let tight = 0;
  let gaveUp = false;
  let slow = false;
  // where the render is, for the log: each stage, then every tenth of the frames with the time it took
  let reached = "start";
  const step = (what) => {
    reached = what;
    console.log(`Reel ${job.id} (${job.format}): ${what} after ${Math.round((Date.now() - t0) / 1000)} s`);
  };
  const tooLong = setTimeout(() => {
    slow = true;
    console.log(`Reel ${job.id}: still drawing after ${Math.round(RENDER_MAX_MS / 60_000)} min (${reached}); giving this render up`);
    cancel();
  }, RENDER_MAX_MS);
  const watch = setInterval(() => {
    const mb = freeMb();
    tight = mb !== null && mb < ABORT_FREE_MB ? tight + 1 : 0;
    if (tight >= 2 && !gaveUp) {
      gaveUp = true;
      console.log(`Reel ${job.id}: the machine has almost no memory left; giving this render up`);
      cancel();
    }
  }, 20_000);
  try {
    // the tile for the profile grid
    const tileProps = { ...job.cover, ...SWITCHES };
    const tile = await selectComposition({ serveUrl: serve, id: "cover", inputProps: tileProps, chromiumOptions, timeoutInMilliseconds });
    await renderStill({ composition: tile, serveUrl: serve, output: cover, inputProps: tile.props, imageFormat: "jpeg", jpegQuality: 92, chromiumOptions, timeoutInMilliseconds, cancelSignal });
    step("tile drawn");
    // the narrator first: its alignment sets every beat and the Reel's length (src/timeline.ts);
    // a book Reel has none: the book's own recording is cut instead (voice.mjs bookVoice)
    const voiceIn = job.format === "book" ? await bookVoice(job.props, publicDir, job.name) : voiceFiles(job.voice, publicDir, job.name, { format: job.format });
    const first = await selectComposition({ serveUrl: serve, id: job.format, inputProps: { ...job.props, ...SWITCHES, voiceIn }, chromiumOptions, timeoutInMilliseconds });
    const seconds = first.durationInFrames / first.fps;
    if (music) fs.writeFileSync(path.join(publicDir, music), score({ id: job.format, seconds, duck: duckOf(first), deep: Boolean(first.props.plan), loop: Boolean(first.props.plan?.cycle) }));
    const inputProps = { ...job.props, ...SWITCHES, voiceIn, ...(music ? { music } : {}) };
    const composition = await selectComposition({ serveUrl: serve, id: job.format, inputProps, chromiumOptions, timeoutInMilliseconds });
    step(`${composition.durationInFrames} frames`);
    // the gate's checks that need only the plan, BEFORE the render (gate.mjs preflight): a Reel that would be refused
    // anyway is refused now, without minutes of drawing
    if (composition.props.plan) {
      preflight({ plan: composition.props.plan, cover: String(job.cover?.big ?? job.cover?.title ?? "") });
      step("preflight passed");
    }
    // sync-1222: every card within ±0.3 s of its word, measured on the final take (sync.mjs); refused before drawing
    if (composition.props.tl) syncPreflight({ beats: composition.props.beats, tl: composition.props.tl, voiceIn, format: job.format });
    let tenth = 0;
    const onProgress = ({ renderedFrames }) => {
      const now = Math.floor((renderedFrames / composition.durationInFrames) * 10);
      if (now > tenth) {
        tenth = now;
        step(`frame ${renderedFrames} of ${composition.durationInFrames}`);
      }
    };
    await renderMedia({ composition, serveUrl: serve, codec: "h264", videoBitrate: process.env.RENDER_VBR ?? "2300k", pixelFormat: "yuv420p", audioCodec: "aac", audioBitrate: "160k", inputProps, outputLocation: video, concurrency: CONCURRENCY, chromiumOptions, cancelSignal, timeoutInMilliseconds, onProgress });
    // the site's designed cover over the first half second (burn.mjs): Instagram's cover is then this frame, not 1.8 s in
    const { cover: burn, why } = coverToBurn(job, { loop: Boolean(composition.props.plan?.cycle) });
    let coverAtMs = null;
    // the film's own loop, read before the cover hides its first frames (gate.mjs «loop»)
    const filmLoop = burn && composition.props.plan ? likeness(video, 0, "last") : null;
    if (burn) {
      const still = await selectComposition({ serveUrl: serve, id: "designed-cover", inputProps: { svg: burn.svg }, chromiumOptions, timeoutInMilliseconds });
      await renderStill({ composition: still, serveUrl: serve, output: designed, inputProps: { svg: burn.svg }, imageFormat: "jpeg", jpegQuality: 95, chromiumOptions, timeoutInMilliseconds, cancelSignal });
      burnCover(video, designed, burn.frames);
      // the bot's preview and the direct route's cover_url show the same picture Instagram will
      fs.copyFileSync(designed, cover);
      coverAtMs = burn.atMs;
      step(`designed cover burned in (${burn.frames} frames)`);
    } else step(`no designed cover burned: ${why}`);
    console.log(`Reel ${job.id}: ${finish(video, seconds, { loop: Boolean(composition.props.plan?.cycle) })}`);
    // the set style's gate: a Reel that fails it is not handed back (a FinalCheck: it would fail the same way again)
    if (composition.props.plan) {
      const loop = Boolean(composition.props.plan?.cycle);
      const result = enforce({ plan: composition.props.plan, file: video, cover: String(job.cover?.big ?? job.cover?.title ?? ""), loop: filmLoop, repair: () => level(video, loop ? { exact: seconds } : {}) });
      step(result?.ok ? "gate passed" : "gate reported");
    }
    // fresh-1222: not the same opening or the same run of beats as an earlier Reel (fresh.mjs); a Story repeats its Reel by design
    const fresh = job.name.startsWith("story") ? null : enforceFresh({ id: job.id, format: job.format, file: video, beats: composition.props.beats });
    for (const [kind, file, type] of [
      ["video", video, "video/mp4"],
      ["cover", cover, "image/jpeg"],
    ]) {
      await call(`?id=${job.id}&file=${kind}`, { method: "POST", headers: { "content-type": type }, body: fs.readFileSync(file) });
    }
    await call(`?id=${job.id}&done=1`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(coverAtMs === null ? { seconds } : { seconds, coverAtMs }) });
    state.rendered += 1;
    console.log(`Reel ${job.id} (${job.format}): ${seconds.toFixed(1)} s of video, ${(fs.statSync(video).size / 1e6).toFixed(1)} MB, rendered and handed back in ${Math.round((Date.now() - t0) / 1000)} s`);
    return true;
  } catch (e) {
    state.failed += 1;
    // the message of a render error may quote the content: only its first line, cut short, goes to the site, and none of it to the log
    const reason = gaveUp ? "the machine ran short of memory; the render was given up and will be tried again" : slow ? `drawing took longer than ${Math.round(RENDER_MAX_MS / 60_000)} minutes (${reached}); it will be tried again` : String(e instanceof Error ? e.message : e).split("\n")[0].slice(0, 240);
    // a check of the finished file (finish.mjs FinalCheck) would fail the same way again: it says so (docs/contract.md, `final`), and its reason holds no content
    const final = !gaveUp && !slow && Boolean(e?.final);
    console.log(`Reel ${job.id} (${job.format}): failed after ${Math.round((Date.now() - t0) / 1000)} s${final ? `, for good: ${reason}` : ""}`);
    await call(`?id=${job.id}&failed=1`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ error: reason, ...(final ? { final: true, ...(VERSION ? { ver: VERSION } : {}), ...(e?.stage ? { stage: e.stage } : {}) } : {}) }) }).catch(() => undefined);
    return false;
  } finally {
    clearInterval(watch);
    clearTimeout(tooLong);
    for (const file of [video, cover, designed, ...(music ? [path.join(publicDir, music)] : [])]) fs.rmSync(file, { force: true });
    dropVoice(publicDir, job.name);
  }
}

/** One pass: the waiting Reels, one after another. Returns how many it took. */
async function pass() {
  let taken = 0;
  if (Date.now() < HOLD_UNTIL) return taken;
  for (;;) {
    // a look first: it costs the site nothing and claims nothing
    const { waiting } = await call(`?peek=1&can=${encodeURIComponent(CAN)}${VERSION ? `&ver=${encodeURIComponent(VERSION)}` : ""}`);
    if (!waiting) return taken;
    const mb = freeMb();
    if (mb !== null && mb < START_FREE_MB) {
      console.log(`only ${Math.round(mb)} MB of memory is free; the Reel waits for the next look`);
      return taken;
    }
    const { jobs } = await call(`?max=1&can=${encodeURIComponent(CAN)}${VERSION ? `&ver=${encodeURIComponent(VERSION)}` : ""}`);
    if (!jobs?.length) return taken;
    const ok = await render(jobs[0]);
    taken += 1;
    // a failure ends the pass: the site puts the Reel back in the queue (three tries in all), and making it again
    // at once, in the same pass, would only fail again; the next look tries it, or the Reels behind it
    if (!ok) return taken;
    // never more than a handful in one pass: something that fails for ever must not spin
    if (taken >= 6) return taken;
  }
}

if (!SECRET) {
  console.error("BIDAR_RENDER_SECRET is not set");
  process.exitCode = 2;
} else if (!LOOP) {
  const taken = await pass();
  console.log(taken ? `${taken} Reel(s) taken` : "nothing to render");
  if (state.failed) process.exitCode = 1;
} else {
  console.log(`bidar video worker: looking at ${SITE} every ${POLL_MS / 1000} s, ${CONCURRENCY} tab(s)`);
  await site();
  for (;;) {
    try {
      await pass();
    } catch (e) {
      console.log("no pass:", e instanceof Error ? e.message.slice(0, 120) : "error");
    }
    await sleep(POLL_MS);
  }
}
