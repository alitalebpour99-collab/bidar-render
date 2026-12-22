// The gate of the set style: the checks a Reel must pass before it is handed to
// the site, and so before the owner sees it (the hub's social audit of
// 2026-11-13 and the owner's rules). Each check fails, it does not warn:
//
//   hook-words  the words on screen in the first 1.5 s: at most 7, there from the first frame
//   hook-motion the picture moves in the first 1.5 s (measured on the file) and the camera has an event there
//   length      the Reel's length is inside its format's range
//   moves       a camera event at least every 3 s, and no 2.5 s of frozen picture (measured)
//   loop        the camera ends where it began, and the last frame looks like the first (measured)
//   safe        every text inside the frame and outside the apps' header, rail and caption rows
//   text-size   no text under 40 px on screen, and no answer or explanation under 44 px (the review of 2026-11-14)
//   clip        no line wider than the room it is drawn in (a source is never cut)
//   empty       outside a whip, every frame has a text a viewer can read
//   fill-y      on almost every frame the readable text reaches the lower part of the frame (row 1250)
//   source      every claim carries its source on screen, and the source line shows at the close
//   persian     no «·» and no «|» beside Persian in any text
//   badge       the channel badge: in the bottom safe area, never in the middle, 1.5 to 2.5 s, at the close
//   sound       at most two effects in any second; −14 LUFS within 1 LU; true peak −1 dBTP or lower (measured)
//   cover       the tile shows three or four big words
//   stamp       «باور یا سند؟» and «مرز ایران»: the confidence stamp of the data is on screen, one of قطعی, محتمل, مورد اختلاف
//   cta         «باور یا سند؟» and «مرز ایران»: the call to comment is on screen at the close
//   source-lines «باور یا سند؟» and «مرز ایران»: every source line is whole, on two lines at most
//   seam-video  a seamless loop («یک دوره، یک نشان», plan.cycle): the first and the last frame alike, SSIM 0.97 or more (measured)
//   seam-audio  a seamless loop: at the wrap the sound keeps its level (the last and the first 50 ms within 3 dB) and has no
//               click (the last and the first sample no further apart than a tenth of the peak, or twice the largest step
//               between neighbouring samples there); a loop's sound as long as its picture (measured)
//
// The plan is the composition's own (src/set/space.ts, carried in its props),
// so the gate checks exactly what was drawn. The plan's checks are pure and
// tested (tests/gate.test.mjs); the measured ones need ffmpeg.
//   BIDAR_GATE=warn   report and go on      BIDAR_GATE=off   no gate at all
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { FinalCheck, TARGET, loudness } from "./finish.mjs";
import { badgeCueCheck } from "./src/set/badge-sound.js";
import { beatCues, filmTime, syncCheck } from "./sync.mjs";

const FPS = 30;
const W = 1080;
const H = 1920;
// the same numbers as src/set/space.ts ZONES (measured on the owner's screenshots of 2026-11-13)
const K = 2617 / H;
const CUT = (W * K - 1320) / 2;
export const ZONES = { top: Math.ceil((0.11 * 2868) / K), right: Math.floor((0.86 * 1320 + CUT) / K), left: Math.ceil(CUT / K), bottom: Math.floor(2158 / K) };
export const MIDDLE = { top: Math.round(H / 3), bottom: Math.round((2 * H) / 3) };
// the same numbers as src/set/space.ts MIN_TEXT, ANSWER_TEXT, FILL_Y
export const MIN_TEXT = 40;
export const ANSWER_TEXT = 44;
export const FILL_Y = 1250;
/** the share of the frames (outside whips) whose readable text must reach FILL_Y */
export const FILL_SHARE = 0.85;
const HOOK_FRAMES = Math.round(1.5 * FPS);
/** the formats of the owner's stars of 2026-11-15 (src/set/doc.ts) and their stamps (STAMP_OF there) */
export const DOC_FORMATS = new Set(["belief", "frontier"]);
export const STAMP_WORDS = ["قطعی", "مورد اختلاف", "محتمل"];

export const wordsOf = (s) => String(s).replace(/[؟?!.،,؛:«»"()]/g, " ").split(/\s+/).filter(Boolean);
const inZones = (b) => b.x >= ZONES.left - 0.5 && b.y >= ZONES.top - 0.5 && b.x + b.w <= ZONES.right + 0.5 && b.y + b.h <= ZONES.bottom + 0.5;
const PERSIAN = /[؀-ۿ]/;
/** a «·» or «|» with Persian beside it (spaces between allowed) */
export const dotBeside = (s) => /[؀-ۿ]\s*[·|]|[·|]\s*[؀-ۿ]/.test(String(s));
const fa = (n) => String(n).replace(/\d/g, (d) => "۰۱۲۳۴۵۶۷۸۹"[Number(d)]);
const sec = (f) => (f / FPS).toFixed(1);

function textsOf(plan) {
  const out = [];
  for (const o of plan.objects) for (const t of [...(o.lines ?? []).map((l) => l.text), o.tag, ...(o.chip ?? []).map((l) => l.text), o.word?.text]) if (t) out.push(t);
  for (const h of plan.hud) for (const l of h.lines ?? []) out.push(l.text);
  out.push(plan.hook.text);
  return out;
}

/** The checks that need only the plan (and the tile's words). Each: {id, ok, detail, fa}. */
export function planChecks(plan, cover) {
  const out = [];
  const add = (id, ok, detail, faText) => out.push({ id, ok, detail, fa: faText });
  const OBJECT_SHARE = 0.5;
  const total = plan.total;

  const hw = wordsOf(plan.hook.text).length;
  add("hook-words", hw >= 1 && hw <= 7 && plan.hook.from === 0, `${hw} words from frame ${plan.hook.from}`, `جملهٔ قلابِ اول ${fa(hw)} واژه است (حداکثر ۷)`);

  const events = [...plan.shots.map((s) => s.at), ...plan.punches.map((p) => p.at)].filter((f) => f >= 0).sort((a, b) => a - b);
  const early = events.some((f) => f < HOOK_FRAMES) || (plan.shots[0]?.push ?? 0) > 0;
  add("hook-camera", early, early ? "the camera moves from the first frame" : "no camera event in the first 1.5 s", "تصویر در ثانیهٔ اول حرکت ندارد");

  const s = total / FPS;
  add("length", s >= plan.length[0] && s <= plan.length[1], `${s.toFixed(1)} s, allowed ${plan.length[0]}–${plan.length[1]} s`, `طولِ ویدیو ${fa(Math.round(s))} ثانیه است، بیرون از بازهٔ ${fa(plan.length[0])} تا ${fa(plan.length[1])}`);

  const marks = [0, ...events, total];
  let gap = 0;
  let at = 0;
  for (let i = 1; i < marks.length; i += 1) if (marks[i] - marks[i - 1] > gap) [gap, at] = [marks[i] - marks[i - 1], marks[i - 1]];
  add("moves", gap <= 3 * FPS, `longest stretch without a camera event: ${sec(gap)} s from ${sec(at)} s`, `از ثانیهٔ ${fa(Math.round(at / FPS))} بیش از ۳ ثانیه دوربین تکان نمی‌خورد`);

  const first = plan.shots[0]?.pose;
  const last = plan.shots[plan.shots.length - 1];
  const back = last && first && last.at + 18 <= total - 1 && ["x", "y", "z", "yaw"].every((k) => Math.abs(last.pose[k] - first[k]) < 0.01) && !(last.push ?? 0) && !(last.sway ?? 0);
  const stays = plan.objects.filter((o) => o.from === 0).every((o) => o.to >= total - 1);
  const gone = plan.objects.filter((o) => o.from > 0).every((o) => o.to <= total - 8);
  add("loop-plan", Boolean(back && stays && gone), `camera home: ${Boolean(back)}, first picture kept: ${stays}, the rest gone: ${gone}`, "پایانِ ویدیو به تصویرِ اولش برنمی‌گردد");

  const bad = plan.boxes.filter((b) => !inZones(b.box)).map((b) => `${b.id} ${Math.round(b.box.x)},${Math.round(b.box.y)} ${Math.round(b.box.w)}×${Math.round(b.box.h)}`);
  const hudBad = plan.hud.filter((h) => !inZones(h.box)).map((h) => h.id);
  add("safe", !bad.length && !hudBad.length, bad.length || hudBad.length ? `outside the zones: ${[...bad, ...hudBad].join("; ")}` : `${plan.boxes.length + plan.hud.length} text boxes inside x ${ZONES.left}–${ZONES.right}, y ${ZONES.top}–${ZONES.bottom}`, "متنی بیرون از قابِ امن است (زیرِ نوار یا دکمه‌های اینستاگرام)");

  const small = plan.boxes.filter((b) => b.minSize < MIN_TEXT - 0.5).map((b) => `${b.id} ${b.minSize.toFixed(1)} px`);
  const smallAnswer = plan.boxes.filter((b) => b.minAnswer !== undefined && b.minAnswer < ANSWER_TEXT - 0.5).map((b) => `${b.id} answer ${b.minAnswer.toFixed(1)} px`);
  const hudSmall = plan.hud.flatMap((h) => (h.lines ?? []).filter((l) => l.size < MIN_TEXT).map(() => h.id));
  const smallest = plan.boxes.length ? Math.min(...plan.boxes.map((b) => b.minSize)) : 0;
  const answers = plan.boxes.filter((b) => b.minAnswer !== undefined);
  const smallestAnswer = answers.length ? Math.min(...answers.map((b) => b.minAnswer)) : 0;
  const tooSmall = [...small, ...smallAnswer, ...hudSmall];
  add("text-size", !tooSmall.length, tooSmall.length ? `too small: ${tooSmall.join(", ")}` : `every text ${MIN_TEXT} px or more (smallest ${smallest.toFixed(1)}), every answer ${ANSWER_TEXT} px or more (smallest ${smallestAnswer.toFixed(1)})`, "متنی ریزتر از حدِ خواندن است (کف ۴۰ پیکسل، پاسخ و توضیح ۴۴)");

  const lines = [];
  for (const o of plan.objects) for (const l of [...(o.lines ?? []), ...(o.chip ?? []), ...(o.word ? [o.word] : [])]) lines.push([o.id, l]);
  for (const h of plan.hud) for (const l of h.lines ?? []) lines.push([h.id, l]);
  const clipped = lines.filter(([, l]) => l.w !== undefined && l.max !== undefined && l.w > l.max + 1).map(([id, l]) => `${id} «${l.text}» ${l.w}/${l.max}`);
  const measured = lines.filter(([, l]) => l.w !== undefined).length;
  add("clip", !clipped.length, clipped.length ? `wider than their room: ${clipped.join("; ")}` : `${measured} measured lines, none wider than its room`, "متنی از جایش بیرون زده و بریده می‌شود");

  if (plan.frames?.length) {
    const read = plan.frames.filter((x) => !x.whip);
    const empty = read.filter((x) => x.n === 0).map((x) => sec(x.f));
    add("empty", !empty.length, empty.length ? `no readable text at ${empty.join(", ")} s` : `${read.length} frames looked at, every one with readable text`, "فریمی بی‌متن و خالی در ویدیو هست");
    const low = read.filter((x) => x.bottom < FILL_Y);
    const share = read.length ? 1 - low.length / read.length : 0;
    add("fill-y", share >= FILL_SHARE, `${Math.round(share * 100)} % of the frames reach row ${FILL_Y} (${Math.round(FILL_SHARE * 100)} % needed)${low.length ? `; short at ${low.slice(0, 8).map((x) => `${sec(x.f)} s (${x.bottom})`).join(", ")}${low.length > 8 ? " …" : ""}` : ""}`, "پایینِ قاب خالی مانده است");
  } else {
    add("empty", false, "the plan has no frame list", "فریمی بی‌متن و خالی در ویدیو هست");
    add("fill-y", false, "the plan has no frame list", "پایینِ قاب خالی مانده است");
  }

  const claims = plan.objects.filter((o) => o.claim);
  const sourceHuds = plan.hud.filter((h) => h.kind === "source");
  // a claim is sourced by its own chip, or by a source line across the screen for most of the time it is up
  const covered = (o) => {
    const life = Math.max(1, Math.min(o.to, total) - o.from);
    const seen = sourceHuds.reduce((n, h) => n + Math.max(0, Math.min(h.to, o.to, total) - Math.max(h.from, o.from)), 0);
    return seen / life >= 0.7;
  };
  const unsourced = claims.filter((o) => !o.chip?.length && !covered(o));
  // the source line of the close: the last one
  const src = [...sourceHuds].sort((a, b) => a.from - b.from).pop();
  const srcShown = src && src.to - src.from >= 2 * FPS && (src.lines ?? []).some((l) => /منبع/.test(l.text));
  const pointer = src && (src.lines ?? []).some((l) => /زیرِ هر/.test(l.text));
  add("source", Boolean(srcShown) && (DOC_FORMATS.has(plan.format) ? !unsourced.length : !unsourced.length || !pointer), `${claims.length} claims, ${unsourced.length} without a chip or a source line across the screen; source line ${srcShown ? `${sec(src.to - src.from)} s` : "missing"}`, "منبعِ یک ادعا روی ویدیو نیست");

  const dots = textsOf(plan).filter(dotBeside);
  // a real thing, not only words (the owner's review of 2026-11-16): an object of the set or the map board is on the screen for at
  // least half the film; the hall's numbered medallions and the countdown ring do not count
  {
    const things = (plan.objects ?? []).filter((o) => o.kind === "artifact" || o.kind === "map");
    let seen = 0;
    for (let f = 0; f < total; f += 1) if (things.some((o) => f >= o.from && f < o.to)) seen += 1;
    const share = total ? seen / total : 0;
    add("object", share >= OBJECT_SHARE, `a real thing (an object of the set or the map) on the screen ${Math.round(share * 100)} % of the film (${Math.round(OBJECT_SHARE * 100)} % needed)`, "بیشترِ ویدیو فقط نوشته است و هیچ چیزِ واقعی‌ای در تصویر نیست");
  }
  add("persian", !dots.length, dots.length ? `«·» or «|» beside Persian: ${dots.length}` : "no «·» or «|» beside Persian", "کنارِ متنِ فارسی «·» یا «|» آمده است");

  const badge = plan.hud.find((h) => h.kind === "badge");
  if (plan.badge) {
    const len = badge ? badge.to - badge.from : 0;
    const middle = badge && badge.box.y < MIDDLE.bottom && badge.box.y + badge.box.h > MIDDLE.top;
    const closeAt = src?.from ?? total;
    const ok = badge && inZones(badge.box) && !middle && len >= 1.5 * FPS && len <= 2.5 * FPS && badge.from >= closeAt && badge.to <= total - 15;
    add("badge", Boolean(ok), badge ? `${sec(len)} s from ${sec(badge.from)} s at y ${badge.box.y}–${badge.box.y + badge.box.h}` : "no badge", "نشانِ کانال سرِ جایش نیست");
  } else add("badge", true, "switched off (BIDAR_BADGE=off)", "");

  // the badge's bell (owner 2026-11-16, src/set/badge-sound.js): once near the badge, off the narrator, at its level
  const bell = badgeCueCheck(plan);
  add("badge-sound", bell.ok, bell.detail, "صدای نشانِ کانال جای درستی ندارد");

  let dense = 0;
  for (const a of plan.sfx) dense = Math.max(dense, plan.sfx.filter((b) => b.at >= a.at && b.at < a.at + FPS).length);
  add("sound-effects", dense <= 2, `at most ${dense} effects in a second, ${plan.sfx.length} in all`, "صداها بیش از اندازه پشتِ هم‌اند");

  // the formats of the owner's stars of 2026-11-15 must carry the data's stamp, the call to comment, and whole sources on two lines
  if (DOC_FORMATS.has(plan.format) || plan.stamps || plan.cta) {
    const stamps = plan.stamps ?? [];
    const wrongStamp = stamps.filter((st) => !STAMP_WORDS.includes(st.word) || plan.objects.find((o) => o.id === st.id)?.word?.text !== st.word);
    add("stamp", stamps.length > 0 && !wrongStamp.length, stamps.length ? `${stamps.length} stamps: ${[...new Set(stamps.map((st) => st.word))].join(", ")}${wrongStamp.length ? `; wrong: ${wrongStamp.map((st) => st.id).join(", ")}` : ""}` : "no stamp", "مُهرِ اطمینان (قطعی، محتمل یا مورد اختلاف) روی ویدیو نیست");
    const cta = plan.objects.find((o) => o.id === plan.cta);
    const closeAt = src?.from ?? total;
    const ctaOk = cta && (cta.lines ?? []).some((l) => /کامنت/.test(l.text)) && cta.from <= closeAt + 10 && cta.to >= total - 20;
    add("cta", Boolean(ctaOk), cta ? `«${(cta.lines ?? []).map((l) => l.text).join(" ")}» from ${sec(cta.from)} s` : "no call to comment", "دعوت به کامنت در پایانِ ویدیو نیست");
    const long = sourceHuds.filter((h) => (h.lines ?? []).length > 2 || (h.lines ?? []).some((l) => l.w !== undefined && l.max !== undefined && l.w > l.max + 1)).map((h) => h.id);
    add("source-lines", sourceHuds.length > 0 && !long.length, long.length ? `more than two lines or cut: ${long.join(", ")}` : `${sourceHuds.length} source lines, each whole on two lines at most`, "منبعی کامل در دو خط نیامده است");
  }

  if (cover !== undefined) {
    const cw = wordsOf(cover).length;
    add("cover", cw >= 3 && cw <= 4, `${cw} words on the tile`, `کاورِ ویدیو ${fa(cw)} واژه دارد (باید ۳ یا ۴ باشد)`);
  }
  return out;
}

function ff(args) {
  return spawnSync("ffmpeg", ["-hide_banner", "-nostats", ...args], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }).stderr ?? "";
}
/** Frozen stretches of the picture (ffmpeg freezedetect on a small copy): [[start, duration]]. */
export function freezes(file, { noise = 0.002, min = 2.5, until } = {}) {
  const log = ff([...(until ? ["-t", String(until)] : []), "-i", file, "-an", "-vf", `scale=270:-2,freezedetect=n=${noise}:d=${min}`, "-f", "null", "-"]);
  const starts = [...log.matchAll(/freeze_start: ([\d.]+)/g)].map((m) => Number(m[1]));
  const durs = [...log.matchAll(/freeze_duration: ([\d.]+)/g)].map((m) => Number(m[1]));
  return starts.map((s, i) => [s, durs[i] ?? Infinity]);
}
/** How alike two frames of a file are (SSIM, 1 = the same). */
export function likeness(file, a, b) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bidar-gate-"));
  const one = path.join(dir, "a.png");
  const two = path.join(dir, "b.png");
  const grab = (t, out) => (t === "last" ? ff(["-sseof", "-0.3", "-i", file, "-vf", "scale=540:-2", "-update", "1", "-y", out]) : ff(["-ss", String(t), "-i", file, "-vf", "scale=540:-2", "-frames:v", "1", "-y", out]));
  grab(a, one);
  grab(b, two);
  // compared small and a little soft: the picture, not the encoder's grain in the dark gradients or a mote of dust
  const log = ff(["-i", one, "-i", two, "-lavfi", "[0]scale=180:-2,gblur=sigma=1[a];[1]scale=180:-2,gblur=sigma=1[b];[a][b]ssim", "-f", "null", "-"]);
  fs.rmSync(dir, { recursive: true, force: true });
  return Number(/All:([\d.]+)/.exec(log)?.[1] ?? NaN);
}

// ---------- the seam of a loop (the Ahura round of 2026-11-20; the thresholds of the round's brief) ----------
/** The seam's limits: the first and the last frame's SSIM, the level step at the wrap (dB), the click (share of the peak), the window (s). */
export const SEAM = { ssim: 0.97, db: 3, click: 0.1, window: 0.05, length: 0.05 };

const rmsOf = (a) => {
  let s = 0;
  for (let i = 0; i < a.length; i += 1) s += a[i] * a[i];
  return a.length ? Math.sqrt(s / a.length) : 0;
};
const QUIET = 1e-4;

/**
 * The sound at the wrap of a loop, from its decoded samples (one array per channel, −1 to 1, the whole track): the
 * level of the last and of the first `window` seconds, and the step from the last sample to the first against the
 * peak there and the largest step between neighbouring samples there. Pure, so it is tested on made-up sound.
 * Silence on both sides is a seam too (a silent format), and says so.
 */
export function audioSeam(channels, rate, { window = SEAM.window, db: maxDb = SEAM.db, click = SEAM.click } = {}) {
  const n = Math.max(2, Math.round(window * rate));
  let worstDb = 0;
  let jump = 0;
  let step = 0;
  let peak = 0;
  let quiet = true;
  for (const x of channels) {
    if (!x || x.length < 2 * n) return { ok: false, silent: false, db: Infinity, jump: Infinity, step: 0, peak: 0, why: "the sound is shorter than the windows" };
    const head = x.subarray(0, n);
    const tail = x.subarray(x.length - n);
    const rh = rmsOf(head);
    const rt = rmsOf(tail);
    if (rh > QUIET || rt > QUIET) quiet = false;
    worstDb = Math.max(worstDb, Math.abs(20 * Math.log10(Math.max(rh, QUIET) / Math.max(rt, QUIET))));
    for (const a of [head, tail]) for (let i = 0; i < a.length; i += 1) {
      peak = Math.max(peak, Math.abs(a[i]));
      if (i) step = Math.max(step, Math.abs(a[i] - a[i - 1]));
    }
    jump = Math.max(jump, Math.abs(x[0] - x[x.length - 1]));
  }
  if (quiet) return { ok: true, silent: true, db: 0, jump, step, peak, why: "silence on both sides of the wrap" };
  const clickOk = jump <= Math.max(click * peak, 2 * step);
  const levelOk = worstDb <= maxDb;
  return { ok: clickOk && levelOk, silent: false, db: worstDb, jump, step, peak, why: `${levelOk ? "" : "the level steps at the wrap; "}${clickOk ? "" : "a click at the wrap"}`.replace(/; $/, "") };
}

/** A file's sound, decoded to 48 kHz float samples, one array per channel (ffmpeg). Null without sound. */
export function decodeSound(file, rate = 48000) {
  let raw;
  try {
    raw = execFileSync("ffmpeg", ["-v", "error", "-i", file, "-vn", "-ac", "2", "-ar", String(rate), "-f", "f32le", "-"], { maxBuffer: 256 * 1024 * 1024 });
  } catch {
    return null;
  }
  const all = new Float32Array(raw.buffer, raw.byteOffset, Math.floor(raw.byteLength / 4));
  const frames = Math.floor(all.length / 2);
  if (!frames) return null;
  const L = new Float32Array(frames);
  const R = new Float32Array(frames);
  for (let i = 0; i < frames; i += 1) {
    L[i] = all[2 * i];
    R[i] = all[2 * i + 1];
  }
  return { channels: [L, R], rate, seconds: frames / rate };
}

/** The seam of a finished loop: the picture (SSIM of the first and the last frame) and the sound at the wrap. */
export function seamChecks(file, { seconds } = {}) {
  const out = [];
  const add = (id, ok, detail, faText) => out.push({ id, ok, detail, fa: faText });
  const v = likeness(file, 0, "last");
  add("seam-video", v >= SEAM.ssim, `first and last frame SSIM ${v.toFixed(3)} (${SEAM.ssim} or more for a loop)`, "فریمِ آخرِ حلقه به فریمِ اولش نمی‌چسبد");
  const sound = decodeSound(file);
  if (!sound) {
    add("seam-audio", false, "no sound to measure", "صدای حلقه خوانده نشد");
    return out;
  }
  // the wrap is where the picture wraps: the encoder's padding after the last frame (a few ms of near silence) is not the loop's
  const n = seconds ? Math.min(sound.channels[0].length, Math.round(seconds * sound.rate)) : sound.channels[0].length;
  const a = audioSeam(sound.channels.map((c) => c.subarray(0, n)), sound.rate);
  const long = seconds ? Math.abs(sound.seconds - seconds) : 0;
  const lengthOk = long <= SEAM.length;
  add("seam-audio", a.ok && lengthOk, `${a.silent ? "silent at the wrap" : `level step ${a.db.toFixed(2)} dB (≤ ${SEAM.db}), wrap jump ${a.jump.toFixed(4)} against peak ${a.peak.toFixed(3)} and largest step ${a.step.toFixed(4)}`}; sound ${sound.seconds.toFixed(3)} s${seconds ? ` for ${seconds.toFixed(3)} s of picture` : ""}`, lengthOk ? "صدای حلقه در نقطهٔ اتصال می‌پرد یا تق می‌زند" : "صدای حلقه هم‌اندازهٔ تصویرش نیست");
  return out;
}

/** The checks measured on the finished file (and, for a loop, its seam). */
export function fileChecks(file, plan, { loop: filmLoop = null } = {}) {
  const out = [];
  const add = (id, ok, detail, faText) => out.push({ id, ok, detail, fa: faText });
  const early = freezes(file, { min: 0.8, until: 1.6 });
  const moved = likeness(file, 0, 1.2);
  add("hook-motion", !early.length && moved < 0.985, `first 1.5 s: ${early.length} frozen stretch(es); frame 0 against 1.2 s SSIM ${moved.toFixed(3)}`, "تصویر در ثانیهٔ اول ثابت است");
  const frozen = freezes(file);
  add("still", !frozen.length, frozen.length ? `frozen: ${frozen.map(([s, d]) => `${s.toFixed(1)} s for ${Number.isFinite(d) ? d.toFixed(1) : "to the end"}`).join(", ")}` : "no 2.5 s of frozen picture", "بیش از ۲٫۵ ثانیه تصویر ثابت مانده است");
  // A designed cover burned over the first frames (burn.mjs) is not the film's first frame: the worker measures the
  // loop on the film before the burn and hands the figure in. Measured on the burned file, every Reel with a cover
  // failed here (Reels 44, 45 and 46, 15–18 Dec 2026: the cover against the last frame, SSIM 0.42).
  const measured = Number.isFinite(filmLoop);
  const loop = measured ? filmLoop : likeness(file, 0, "last");
  add("loop", loop >= 0.9, `first and last frame SSIM ${loop.toFixed(3)} (0.90 or more)${measured ? ", measured before the cover was burned in" : ""}`, "فریمِ آخر به فریمِ اول نمی‌خورد");
  const loud = loudness(file);
  add("loudness", Math.abs(loud.lufs - TARGET.lufs) <= TARGET.tolerance && loud.tp <= TARGET.tp, `${loud.lufs.toFixed(1)} LUFS, true peak ${loud.tp.toFixed(1)} dBTP`, "بلندیِ صدا اندازه نیست");
  if (plan?.cycle) out.push(...seamChecks(file, { seconds: plan.total / FPS }));
  return out;
}

/** The whole gate for a set Reel. Returns {ok, checks}; writes nothing. */
export function gate({ plan, file, cover, loop = null }) {
  const checks = [...planChecks(plan, cover), ...(file ? fileChecks(file, plan, { loop }) : [])];
  return { ok: checks.every((c) => c.ok), checks };
}

/** The gate's verdict as the owner reads it, and as the worker hands it to the site. */
export function verdict(result) {
  const failed = result.checks.filter((c) => !c.ok);
  return failed.length ? `این ویدیو از بازبینیِ پیش از ارسال رد شد: ${failed.map((c) => c.fa).join("؛ ")}.` : "";
}

/**
 * The gate's pre-flight (the owner's rule of 2026-12-11, «check before you make»): every check that is judged on
 * the plan alone (the texts, their sizes and places, the camera's events, the length, the sources, the badge, the
 * tile's words) runs on the composition's plan BEFORE a single frame is drawn. A Reel that fails here is failed
 * for good without the render (minutes of a headless Chrome on the shared server). Throws a FinalCheck when it
 * fails and the switch is on; the same Persian verdict as the whole gate.
 */
/**
 * sync-1222: before the render, every beat's card against its word as measured on the final take (sync.mjs): from
 * 0.3 s before to 0.3 s after, or the Reel is refused. A word that could not be measured refuses it too. A Reel told
 * in one take per beat starts each beat with its own file (nothing to drift); a Reel without a voice has nothing to
 * keep in step; a book Reel is timed by the book's own words file.
 */
export function syncPreflight({ beats, tl, voiceIn, format = "", mode = process.env.BIDAR_GATE ?? "on", log = console.log }) {
  if (mode === "off") return null;
  const one = (voiceIn ?? []).find((l) => l.cue === "all" && l.alignment?.characters?.length);
  let result;
  if (format === "book" || !one) result = { id: "sync", ok: true, detail: format === "book" ? "a book reading: its own words file" : (voiceIn ?? []).length ? "one take per beat" : "no voice" };
  else if (!one.units) result = { id: "sync", ok: false, detail: "the take could not be measured (no ffmpeg or no pause found)" };
  else {
    const text = one.text && one.text === one.alignment.characters.join("") ? one.text : one.alignment.characters.join("");
    result = syncCheck({ cues: beatCues(beats ?? [], tl, text), units: one.units, toFilm: (t) => filmTime(tl.voice, t) });
  }
  log(`sync ${result.ok ? "passed" : "FAIL"}: ${result.detail}`);
  if (!result.ok && mode !== "warn") {
    const e = new FinalCheck(`این ویدیو از بازبینیِ پیش از ارسال رد شد: تصویر و صدا هم‌گام نیستند (${result.detail}).`);
    e.stage = "plan";
    throw e;
  }
  return result;
}

export function preflight({ plan, cover, mode = process.env.BIDAR_GATE ?? "on", log = console.log }) {
  if (mode === "off" || !plan) return null;
  const checks = planChecks(plan, cover);
  const result = { ok: checks.every((c) => c.ok), checks };
  for (const c of checks) if (!c.ok) log(`preflight FAIL ${c.id}: ${c.detail}`);
  log(`preflight ${result.ok ? "passed" : "failed"}: ${checks.length} plan checks before the render`);
  if (!result.ok && mode !== "warn") {
    const e = new FinalCheck(verdict(result));
    e.stage = "plan";
    throw e;
  }
  return result;
}

/**
 * The near-misses of the measured checks that are mended on the finished file, without drawing it again and never
 * by loosening a rule: the loudness (levelled once more; a two-pass loudnorm can land a little off on a short or
 * quiet mix). Only when it is the sole failure and within REPAIR.lu of the target, and at most REPAIR.tries times.
 */
export const REPAIR = { ids: new Set(["loudness"]), lu: 2.5, tries: 1 };
export function repairable(result, file, measure = loudness) {
  const failed = result.checks.filter((c) => !c.ok);
  if (!failed.length || !failed.every((c) => REPAIR.ids.has(c.id))) return false;
  const loud = measure(file);
  return Number.isFinite(loud.lufs) && Math.abs(loud.lufs - TARGET.lufs) <= REPAIR.lu;
}

/**
 * Runs the gate as the switch says; throws a FinalCheck when it fails and the switch is on. `repair` (optional) mends
 * a near-miss on the file (see REPAIR); the gate is then judged again on the mended file, a bounded number of times.
 */
export function enforce({ plan, file, cover, loop = null, mode = process.env.BIDAR_GATE ?? "on", log = console.log, repair = null, judge = gate, measure = loudness }) {
  if (mode === "off" || !plan) return null;
  let result = judge({ plan, file, cover, loop });
  for (let n = 0; repair && file && n < REPAIR.tries && !result.ok && repairable(result, file, measure); n += 1) {
    log(`gate near-miss (${result.checks.filter((c) => !c.ok).map((c) => `${c.id}: ${c.detail}`).join("; ")}): mended on the file, judged again`);
    repair();
    result = judge({ plan, file, cover, loop });
  }
  for (const c of result.checks) log(`gate ${c.ok ? "pass" : "FAIL"} ${c.id}: ${c.detail}`);
  if (!result.ok && mode !== "warn") throw new FinalCheck(verdict(result));
  return result;
}
