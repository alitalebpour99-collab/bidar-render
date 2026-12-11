// The site's designed cover burned into the first frames (burn.mjs): which jobs
// get it, and that exactly those frames show it, on a film made here with
// ffmpeg: no network, no render.   node --test tests/
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { burnCover, coverToBurn } from "../burn.mjs";

const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1920" viewBox="0 0 1080 1920"><rect width="1080" height="1920" fill="#0b1a2e"/><text x="540" y="900" font-family="Vazirmatn">بیدار</text></svg>';
const job = (designedCover) => ({ id: 1, format: "frontier", designedCover });
const site = { svg: SVG, holdMs: 500, atMs: 250 };

test("the site's design (500 ms, frame at 250 ms) is burned over 15 frames and reported at 250 ms", () => {
  const { cover } = coverToBurn(job(site));
  assert.deepEqual({ ...cover, svg: undefined }, { svg: undefined, holdMs: 500, atMs: 250, frames: 15 });
});

test("no design, a seamless loop, or a bad design: nothing is burned and nothing is reported", () => {
  assert.equal(coverToBurn(job(null)).cover, null);
  assert.equal(coverToBurn({ id: 1, format: "five" }).cover, null);
  assert.equal(coverToBurn(job(site), { loop: true }).cover, null);
  assert.equal(coverToBurn(job({ ...site, svg: "<div/>" })).cover, null);
  assert.equal(coverToBurn(job({ ...site, holdMs: 0 })).cover, null);
  assert.equal(coverToBurn(job({ ...site, holdMs: 9000 })).cover, null);
  assert.equal(coverToBurn(job({ ...site, atMs: 500 })).cover, null);
});

test("an SVG that would run or load something is refused", () => {
  for (const bad of ['<script>x()</script>', '<image href="https://example.com/a.png"/>', '<g onload="x()"/>', '<foreignObject><div/></foreignObject>']) {
    assert.equal(coverToBurn(job({ ...site, svg: SVG.replace("</svg>", `${bad}</svg>`) })).cover, null, bad);
  }
  // a reference inside the picture (a gradient, a filter) is fine
  assert.ok(coverToBurn(job({ ...site, svg: SVG.replace("</svg>", '<use href="#a"/></svg>') })).cover);
});

test("the still stands on exactly the first frames; the sound and the length are kept", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bidar-burn-"));
  try {
    const ff = (...args) => execFileSync("ffmpeg", ["-v", "error", "-y", ...args]);
    const video = path.join(dir, "reel.mp4");
    const still = path.join(dir, "cover.jpg");
    // a black film of 2 s with a tone, and a white cover
    ff("-f", "lavfi", "-i", "color=c=black:s=1080x1920:r=30:d=2", "-f", "lavfi", "-i", "sine=frequency=220:sample_rate=48000:duration=2", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", video);
    ff("-f", "lavfi", "-i", "color=c=white:s=1080x1920", "-frames:v", "1", still);
    burnCover(video, still, 15, { bitrate: "800k" });
    // the mean luma of every frame, in order
    const log = execFileSync("ffmpeg", ["-v", "error", "-i", video, "-vf", "scale=54:96,signalstats,metadata=print:key=lavfi.signalstats.YAVG:file=-", "-f", "null", "-"]).toString();
    const luma = [...log.matchAll(/YAVG=([\d.]+)/g)].map((m) => Number(m[1]));
    assert.ok(luma.length >= 59 && luma.length <= 61, `${luma.length} frames`);
    assert.ok(luma.slice(0, 15).every((y) => y > 200), `the first 15 frames are the cover: ${luma.slice(0, 15).map(Math.round)}`);
    assert.ok(luma.slice(15).every((y) => y < 40), `frame 16 on is the film again: ${luma.slice(15, 20).map(Math.round)}`);
    const probe = JSON.parse(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration:stream=codec_type", "-of", "json", video]).toString());
    assert.ok(probe.streams.some((s) => s.codec_type === "audio"), "the sound is still there");
    assert.ok(Math.abs(Number(probe.format.duration) - 2) < 0.1, `${probe.format.duration} s`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("the worker burns before levelling, uploads the same picture as cover.jpg, and reports coverAtMs only when burned", () => {
  const worker = fs.readFileSync(new URL("../worker.mjs", import.meta.url), "utf8");
  const burnAt = worker.indexOf("burnCover(video, designed, burn.frames)");
  const finishAt = worker.indexOf("finish(video, seconds");
  assert.ok(burnAt > 0 && burnAt < finishAt, "burned before the sound is levelled and the gate measures the file");
  assert.match(worker, /fs\.copyFileSync\(designed, cover\)/);
  assert.match(worker, /JSON\.stringify\(coverAtMs === null \? \{ seconds \} : \{ seconds, coverAtMs \}\)/);
  assert.match(worker, /coverToBurn\(job, \{ loop: Boolean\(composition\.props\.plan\?\.cycle\) \}\)/);
});
