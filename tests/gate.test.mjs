// The gate of the set style (gate.mjs): the plan's checks on a made-up plan
// that passes, and on one fault of each kind; the measured checks on a few
// seconds of picture and sound made here with ffmpeg.   node --test tests/
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { MIDDLE, MIN_TEXT, ZONES, dotBeside, fileChecks, likeness, planChecks, verdict, wordsOf } from "../gate.mjs";
import { FinalCheck } from "../finish.mjs";
import { enforce } from "../gate.mjs";

const home = { x: -66, y: 0, z: -110, yaw: -3 };
/** A plan as src/set/plans.ts makes one: 24 s, a camera event every two seconds, home at the end. */
function goodPlan() {
  const total = 24 * 30;
  return {
    style: "set",
    format: "quiz",
    total,
    shots: [{ at: 0, pose: home, move: "cut", push: 40, sway: 0.5 }, ...Array.from({ length: 11 }, (_, i) => ({ at: 60 * (i + 1), pose: { ...home, yaw: i % 2 ? 3 : -3 }, move: "glide", push: 20 })), { at: total - 19, pose: home, move: "glide", push: 0, sway: 0 }],
    punches: [{ at: 20, depth: 24 }],
    objects: [
      { id: "question", kind: "slab", from: 0, to: total, lines: [{ text: "سمرقند امروز در کدام کشور است؟", size: 76, weight: 900 }] },
      { id: "answer", kind: "slab", from: 400, to: 600, claim: true, lines: [{ text: "پاسخ: ازبکستان", size: 52, weight: 900, role: "answer", w: 380, max: 624 }], chip: [{ text: "منبع: اطلسِ تاریخیِ بیدار", size: 46, weight: 600, w: 420, max: 568 }] },
      { id: "mark", kind: "artifact", model: "dome", from: 0, to: total + 60, at: [-66, 300, 980], w: 300, h: 360 },
    ],
    hud: [
      { id: "badge", kind: "badge", box: { x: 82, y: 1483, w: 300, h: 80 }, from: 620, to: 680, cue: { at: 620, frame: 620, level: -9, shift: 0, speech: [] } },
      { id: "source", kind: "source", box: { x: 402, y: 1470, w: 464, h: 99 }, from: 600, to: total - 12, lines: [{ text: "منبع: اطلسِ تاریخیِ بیدار", size: 40, weight: 600 }, { text: "bidar.ahura.cloud", size: 42, weight: 700 }] },
    ],
    sfx: [{ at: 2, name: "rise" }, { at: 60, name: "swish" }, { at: 400, name: "chime" }, { at: 401, name: "hit" }, { at: 620, name: "badge" }],
    hook: { text: "سمرقند امروز در کدام کشور است؟", from: 0 },
    boxes: [
      { id: "question", box: { x: 144, y: 300, w: 660, h: 380 }, minSize: 70, from: 0, to: total },
      { id: "answer", box: { x: 144, y: 1100, w: 660, h: 300 }, minSize: 46, minAnswer: 48, from: 404, to: 600 },
    ],
    frames: Array.from({ length: total / 3 }, (_, i) => ({ f: i * 3, n: 2, bottom: 1300, whip: false })),
    length: [14, 30],
    badge: true,
  };
}
const failed = (plan, cover = "سمرقند امروز کجاست؟") => planChecks(plan, cover).filter((c) => !c.ok).map((c) => c.id);

test("the zones are the measured ones: header 11 %, rail 14 %, caption rows", () => {
  assert.deepEqual(ZONES, { top: 232, right: 888, left: 56, bottom: 1583 });
  assert.equal(MIN_TEXT, 40);
  assert.deepEqual(MIDDLE, { top: 640, bottom: 1280 });
});

test("a plan made by the rules passes every check", () => {
  assert.deepEqual(failed(goodPlan()), []);
});

test("each fault fails its own check, and only that one", () => {
  const cases = [
    ["hook-words", (p) => (p.hook.text = "این جمله برای قلابِ اول بیش از هفت واژهٔ کامل دارد")],
    ["length", (p) => (p.length = [14, 20])],
    ["moves", (p) => (p.shots = [p.shots[0], ...p.shots.slice(1).filter((s) => s.at < 300 || s.at > 500)])],
    ["loop-plan", (p) => (p.shots[p.shots.length - 1].pose = { ...home, z: 0 })],
    ["safe", (p) => (p.boxes[1].box.y = 1400)],
    ["safe", (p) => (p.boxes[0].box.x = 40)],
    ["text-size", (p) => (p.boxes[1].minSize = 36)],
    ["text-size", (p) => (p.boxes[1].minAnswer = 41)],
    ["text-size", (p) => (p.hud[1].lines[0].size = 32)],
    ["clip", (p) => (p.objects[1].chip[0].w = 700)],
    ["empty", (p) => (p.frames[40].n = 0)],
    ["fill-y", (p) => p.frames.slice(0, 50).forEach((x) => (x.bottom = 900))],
    ["source", (p) => (p.hud[1].to = p.hud[1].from + 30)],
    ["persian", (p) => (p.objects[0].lines[0].text = "بیدار · حقیقت")],
    ["badge", (p) => (p.hud[0].box.y = 900)],
    ["badge", (p) => (p.hud[0].to = p.hud[0].from + 20)],
    ["badge", (p) => (p.hud[0].from = 300)],
    ["sound-effects", (p) => p.sfx.push({ at: 400, name: "pop" }, { at: 402, name: "tick" })],
  ];
  for (const [id, spoil] of cases) {
    const p = goodPlan();
    spoil(p);
    assert.deepEqual(failed(p), [id], id);
  }
  assert.deepEqual(failed(goodPlan(), "کدام شهر پایتختِ ساسانیان بود؟"), ["cover"]);
  assert.deepEqual(failed(goodPlan(), "پایتخت؟"), ["cover"]);
});

/** A plan as src/set/doc.ts makes one for «باور یا سند؟»: the proof sourced by a line across the screen, the data's stamp, the call to comment. */
function docPlan() {
  const p = goodPlan();
  p.format = "belief";
  p.length = [20, 30];
  const answer = p.objects[1];
  delete answer.chip;
  p.objects.push(
    { id: "verdict", kind: "stamp", from: 600, to: 640, word: { text: "مورد اختلاف", size: 104, weight: 900, role: "answer" } },
    { id: "cta", kind: "slab", from: 640, to: p.total - 12, lines: [{ text: "تو هم این را شنیده بودی؟", size: 68, weight: 900 }, { text: "باور بعدی را در کامنت بنویس.", size: 60, weight: 800 }] },
  );
  const line = (text) => ({ text, size: 40, weight: 600, w: 700, max: 784 });
  p.hud = [
    { id: "source1", kind: "source", box: { x: 82, y: 1453, w: 784, h: 116 }, from: 398, to: 598, lines: [line("منبع: Britannica, \"Cyrus Cylinder\";"), line("Encyclopaedia Iranica")] },
    { id: "source", kind: "source", box: { x: 82, y: 1507, w: 784, h: 62 }, from: 640, to: p.total - 12, lines: [line("منبع: Britannica, \"Cyrus Cylinder\"; Encyclopaedia Iranica")] },
    { id: "badge", kind: "badge", box: { x: 82, y: 1415, w: 300, h: 80 }, from: 645, to: 705, cue: { at: 645, frame: 645, level: -9, shift: 0, speech: [] } },
    { id: "address", kind: "address", box: { x: 412, y: 1415, w: 454, h: 80 }, from: 640, to: p.total - 12, lines: [{ text: "bidar.ahura.cloud", size: 42, weight: 700 }] },
  ];
  p.sfx = [...p.sfx.filter((x) => x.name !== "badge"), { at: 645, name: "badge" }];
  p.stamps = [{ id: "verdict", word: "مورد اختلاف" }];
  p.cta = "cta";
  return p;
}

test("«باور یا سند؟» and «مرز ایران»: the data's stamp, the call to comment, whole sources on two lines", () => {
  assert.deepEqual(failed(docPlan()), [], "a claim sourced by the line across the screen passes");
  const cases = [
    ["stamp", (p) => (p.stamps = [])],
    ["stamp", (p) => (p.stamps = [{ id: "verdict", word: "شاید" }])],
    ["stamp", (p) => (p.objects.find((o) => o.id === "verdict").word.text = "قطعی")],
    ["cta", (p) => (p.cta = "nothing")],
    ["cta", (p) => (p.objects.find((o) => o.id === "cta").lines[1].text = "باور بعدی را بنویس.")],
    ["source-lines", (p) => p.hud[0].lines.push({ text: "و یک خطِ سوم", size: 40, weight: 600, w: 300, max: 784 })],
    ["source", (p) => (p.hud[0].to = p.hud[0].from + 40)],
  ];
  for (const [id, spoil] of cases) {
    const p = docPlan();
    spoil(p);
    assert.deepEqual(failed(p), [id], id);
  }
  // a source cut on its line fails its clip too
  const p = docPlan();
  p.hud[0].lines[1].w = 900;
  assert.deepEqual(failed(p), ["clip", "source-lines"]);
});

test("the badge switched off is no fault", () => {
  const p = goodPlan();
  p.badge = false;
  p.hud = p.hud.filter((h) => h.kind !== "badge");
  p.sfx = p.sfx.filter((x) => x.name !== "badge");
  assert.deepEqual(failed(p), []);
});

test("words are counted as a reader counts them; «·» and «|» only beside Persian", () => {
  assert.equal(wordsOf("درست یا غلط؟").length, 3);
  assert.equal(wordsOf("پنج دانشمندِ ایرانی").length, 3);
  assert.equal(dotBeside("بیدار | حقیقت"), true);
  assert.equal(dotBeside("Britannica · Iranica"), false);
});

test("a failing gate throws the owner's Persian reason as a FinalCheck; warn goes on", () => {
  const p = goodPlan();
  p.hook.text = "این جمله برای قلابِ اول بیش از هفت واژهٔ کامل دارد";
  assert.throws(() => enforce({ plan: p, log: () => {} }), (e) => e instanceof FinalCheck && /قلابِ اول/.test(e.message) && e.final === true);
  const r = enforce({ plan: p, mode: "warn", log: () => {} });
  assert.equal(r.ok, false);
  assert.match(verdict(r), /^این ویدیو از بازبینیِ پیش از ارسال رد شد/);
  assert.equal(enforce({ plan: p, mode: "off" }), null);
});

test("the measured checks: a still picture fails, a moving one that loops passes; the loudness is read", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bidar-gate-test-"));
  const ff = (...a) => execFileSync("ffmpeg", ["-v", "error", "-y", ...a]);
  const still = path.join(dir, "still.mp4");
  ff("-f", "lavfi", "-i", "color=c=0x0a1433:s=270x480:d=6:r=30", "-f", "lavfi", "-i", "sine=frequency=220:duration=6", "-shortest", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", still);
  const ids = (file) => fileChecks(file).filter((c) => !c.ok).map((c) => c.id);
  assert.ok(ids(still).includes("hook-motion"));
  assert.ok(ids(still).includes("still"));
  // a bar that runs right and comes back: it moves all the time and ends where it began
  const moving = path.join(dir, "moving.mp4");
  ff("-f", "lavfi", "-i", "color=c=0x0a1433:s=270x480:d=6:r=30", "-f", "lavfi", "-i", "color=c=0x17d4a4:s=60x60:d=6:r=30", "-f", "lavfi", "-i", "sine=frequency=220:duration=6", "-filter_complex", "[0:v][1:v]overlay=x='100+90*sin(2*PI*t/6)':y=200[v]", "-map", "[v]", "-map", "2:a", "-shortest", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", moving);
  const m = fileChecks(moving);
  assert.equal(m.find((c) => c.id === "hook-motion").ok, true, m.find((c) => c.id === "hook-motion").detail);
  assert.equal(m.find((c) => c.id === "still").ok, true);
  assert.equal(m.find((c) => c.id === "loop").ok, true, m.find((c) => c.id === "loop").detail);
  assert.match(m.find((c) => c.id === "loudness").detail, /LUFS, true peak/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("a designed cover burned over the first frames does not fail «loop»: the film's own figure, read before the burn, is judged", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bidar-gate-cover-"));
  const ff = (...a) => execFileSync("ffmpeg", ["-v", "error", "-y", ...a]);
  // the same bar that runs right and comes back: the film ends where it began
  const film = path.join(dir, "film.mp4");
  ff("-f", "lavfi", "-i", "color=c=0x0a1433:s=270x480:d=6:r=30", "-f", "lavfi", "-i", "color=c=0x17d4a4:s=60x60:d=6:r=30", "-f", "lavfi", "-i", "sine=frequency=220:duration=6", "-filter_complex", "[0:v][1:v]overlay=x='105+90*sin(2*PI*t/6)':y=210[v]", "-map", "[v]", "-map", "2:a", "-shortest", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", film);
  const before = likeness(film, 0, "last");
  assert.ok(before >= 0.9, `the film loops: ${before}`);
  // a cover of another picture over its first 15 frames, as burn.mjs lays it
  const burned = path.join(dir, "burned.mp4");
  ff("-i", film, "-f", "lavfi", "-i", "testsrc2=s=270x480:d=1:r=30", "-filter_complex", "[0:v][1:v]overlay=0:0:enable='lt(t\\,0.4833)':eof_action=repeat,format=yuv420p[v]", "-map", "[v]", "-map", "0:a", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "copy", burned);
  const blind = fileChecks(burned).find((c) => c.id === "loop");
  assert.equal(blind.ok, false, "measured on the burned file, the cover is taken for the first frame");
  const told = fileChecks(burned, null, { loop: before }).find((c) => c.id === "loop");
  assert.equal(told.ok, true, told.detail);
  assert.match(told.detail, /before the cover was burned in/);
  // a film that does not loop still fails, cover or no cover
  assert.equal(fileChecks(burned, null, { loop: 0.42 }).find((c) => c.id === "loop").ok, false);
  // the worker reads the figure before it burns, and hands it to the gate
  const worker = fs.readFileSync(new URL("../worker.mjs", import.meta.url), "utf8");
  assert.ok(worker.indexOf('likeness(video, 0, "last")') > 0 && worker.indexOf('likeness(video, 0, "last")') < worker.indexOf("burnCover(video, designed, burn.frames)"));
  assert.match(worker, /loop: filmLoop/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("a set Reel of words alone fails «object»; one with its thing on the screen half the film passes", () => {
  const plan = goodPlan();
  plan.objects = plan.objects.filter((o) => o.kind !== "artifact");
  assert.ok(planChecks(plan, "سمرقند امروز کجاست؟").find((c) => c.id === "object")?.ok === false);
  plan.objects.push({ id: "mark", kind: "artifact", model: "dome", from: 0, to: plan.total / 2 + 30, at: [0, 0, 1000], w: 300, h: 360 });
  assert.ok(planChecks(plan, "سمرقند امروز کجاست؟").find((c) => c.id === "object")?.ok === true);
});

test("pre-flight (2026-12-11): the plan's checks run before the render, and a failing plan is refused for good there", async () => {
  const { preflight } = await import("../gate.mjs");
  assert.equal(preflight({ plan: goodPlan(), cover: "سمرقند امروز کجاست؟", log: () => {} }).ok, true);
  const p = goodPlan();
  p.boxes[1].minSize = 36;
  assert.throws(
    () => preflight({ plan: p, cover: "سمرقند امروز کجاست؟", log: () => {} }),
    (e) => e instanceof FinalCheck && e.final === true && e.stage === "plan" && /ریزتر از حدِ خواندن/.test(e.message),
  );
  assert.equal(preflight({ plan: p, mode: "warn", log: () => {} }).ok, false);
  assert.equal(preflight({ plan: p, mode: "off" }), null);
  // the worker calls it between the composition and the render
  const worker = fs.readFileSync(new URL("../worker.mjs", import.meta.url), "utf8");
  assert.ok(worker.indexOf("preflight({") > 0 && worker.indexOf("preflight({") < worker.indexOf("await renderMedia("), "preflight before renderMedia");
});

test("a near-miss on the loudness is mended on the file once and judged again; any other failure is not mended", async () => {
  const { REPAIR } = await import("../gate.mjs");
  const ok = (id) => ({ id, ok: true, detail: "", fa: "" });
  const bad = (id) => ({ id, ok: false, detail: "off", fa: "بلندیِ صدا اندازه نیست" });
  let mended = 0;
  let calls = 0;
  const judge = () => (calls++ === 0 || mended === 0 ? { ok: false, checks: [ok("hook-words"), bad("loudness")] } : { ok: true, checks: [ok("hook-words"), ok("loudness")] });
  const r = enforce({ plan: goodPlan(), file: "x.mp4", log: () => {}, judge, measure: () => ({ lufs: -15.6, tp: -1.4 }), repair: () => (mended += 1) });
  assert.equal(r.ok, true);
  assert.equal(mended, 1);
  // far off: not a near-miss, not mended
  mended = 0;
  calls = 0;
  assert.throws(() => enforce({ plan: goodPlan(), file: "x.mp4", log: () => {}, judge, measure: () => ({ lufs: -14 - REPAIR.lu - 1, tp: -1.4 }), repair: () => (mended += 1) }), FinalCheck);
  assert.equal(mended, 0);
  // a failure that is not the loudness: never mended, refused
  const other = () => ({ ok: false, checks: [bad("loop"), bad("loudness")] });
  assert.throws(() => enforce({ plan: goodPlan(), file: "x.mp4", log: () => {}, judge: other, measure: () => ({ lufs: -14.9, tp: -1.4 }), repair: () => (mended += 1) }), FinalCheck);
  assert.equal(mended, 0);
  // bounded: a mend that does not help is tried REPAIR.tries times, then refused
  let n = 0;
  const stubborn = () => ({ ok: false, checks: [bad("loudness")] });
  assert.throws(() => enforce({ plan: goodPlan(), file: "x.mp4", log: () => {}, judge: stubborn, measure: () => ({ lufs: -15.5, tp: -1.4 }), repair: () => (n += 1) }), FinalCheck);
  assert.equal(n, REPAIR.tries);
});

test("a final failure carries the renderer's version and the stage, so the site can park the episode until something changes", () => {
  const worker = fs.readFileSync(new URL("../worker.mjs", import.meta.url), "utf8");
  assert.match(worker, /final: true, \.\.\.\(VERSION \? \{ ver: VERSION \}/);
  assert.match(worker, /stage: e\.stage/);
});
