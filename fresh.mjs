// fresh-1222 (22 Dec 2026): a new Reel must not look or run like an earlier one.
//
// The owner refused Reel 48 as «the same video made twenty times»: every
// «مرز ایران، دوره به دوره» episode opened on the same card and rolled the same
// six eras. Before a Reel is handed back it is compared with every earlier Bidar
// Reel on two things:
//   opening: the first 3 s, six frames (0.5 s apart), each as a 64-bit difference
//            hash; an average distance of OPEN_NEAR bits or less is the same opening.
//   shots:   what each beat says, its letters only, hashed; when half or more of the
//            new Reel's said beats were said in one earlier Reel, it runs like it.
// Only hashes are kept (data/reel-signatures.json, then the worker's own file), never
// a word or a picture of a Reel. A Reel that fails is refused for good (FinalCheck).
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { FinalCheck } from "./finish.mjs";

export const OPEN_AT = [0.5, 1, 1.5, 2, 2.5, 3];
/** average bits (of 64) by which two openings may differ and still be the same opening */
export const OPEN_NEAR = 10;
/** the share of said beats two Reels may have in common */
export const SHOTS_SAME = 0.5;
const SEED = new URL("./data/reel-signatures.json", import.meta.url);
export const STORE = () => process.env.BIDAR_SIGNATURES || path.join(os.homedir(), ".bidar-reel-signatures.json");

/** A 64-bit difference hash of a 9×8 grey picture (72 bytes), as 16 hex letters. */
export function dhash(px) {
  let bits = 0n;
  for (let y = 0; y < 8; y += 1) for (let x = 0; x < 8; x += 1) bits = (bits << 1n) | (px[y * 9 + x] > px[y * 9 + x + 1] ? 1n : 0n);
  return bits.toString(16).padStart(16, "0");
}
export const bitsApart = (a, b) => {
  let v = BigInt(`0x${a}`) ^ BigInt(`0x${b}`), n = 0;
  while (v) (n += Number(v & 1n)), (v >>= 1n);
  return n;
};

/** The opening of a file (local path or URL): one hash per moment of OPEN_AT, or null when it cannot be read. */
export function openingOf(file) {
  const out = [];
  for (const t of OPEN_AT) {
    const r = spawnSync("ffmpeg", ["-v", "error", "-ss", String(t), "-i", file, "-frames:v", "1", "-vf", "scale=9:8:flags=area,format=gray", "-f", "rawvideo", "-"], { maxBuffer: 1 << 20, timeout: 60_000 });
    if (r.status !== 0 || !r.stdout || r.stdout.length < 72) return null;
    out.push(dhash(r.stdout.subarray(0, 72)));
  }
  return out;
}

/** What each beat says, its letters only (marks, digits' script and spaces aside), hashed; empty beats left out. */
export function shotsOf(beats) {
  return (beats ?? [])
    .map((b) => String(b?.say ?? "").replace(/[\u064B-\u0652\u0670\u200c\u200d]/g, "").replace(/[^\p{L}\p{N}]+/gu, ""))
    .filter(Boolean)
    .map((s) => crypto.createHash("sha1").update(s).digest("hex").slice(0, 12));
}

export function loadSignatures() {
  const read = (f) => {
    try {
      return JSON.parse(fs.readFileSync(f, "utf8"));
    } catch {
      return [];
    }
  };
  return [...read(SEED), ...read(STORE())];
}

export function remember(sig) {
  const f = STORE();
  let all = [];
  try {
    all = JSON.parse(fs.readFileSync(f, "utf8"));
  } catch {}
  all = all.filter((s) => s.id !== sig.id);
  all.push(sig);
  fs.writeFileSync(f, JSON.stringify(all));
}

/** Compares a new Reel with the earlier ones (not itself: the same post id is left out). */
export function freshCheck({ id, opening, shots }, earlier) {
  const rows = [];
  for (const e of earlier) {
    if (e.id === id) continue;
    if (opening && e.opening?.length === opening.length) {
      const avg = opening.reduce((s, h, i) => s + bitsApart(h, e.opening[i]), 0) / opening.length;
      if (avg <= OPEN_NEAR) rows.push({ id: e.id, why: `opens like Reel ${e.id} (${avg.toFixed(1)} bits apart)` });
    }
    if (shots?.length && e.shots?.length) {
      const had = new Set(e.shots);
      const same = shots.filter((s) => had.has(s)).length / shots.length;
      if (same >= SHOTS_SAME) rows.push({ id: e.id, why: `${Math.round(same * 100)} % of its beats were said in Reel ${e.id}` });
    }
  }
  const couldNot = !opening ? "its opening could not be read" : null;
  return { id: "fresh", ok: !rows.length && !couldNot, detail: couldNot ?? (rows.length ? rows.slice(0, 3).map((r) => r.why).join("; ") : `unlike ${earlier.length} earlier Reels`), rows };
}

/** The gate on a finished file; throws a FinalCheck when the Reel repeats an earlier one (or cannot be compared). */
export function enforceFresh({ id, format, file, beats, mode = process.env.BIDAR_GATE ?? "on", log = console.log, earlier = loadSignatures() }) {
  if (mode === "off") return null;
  const sig = { id, format, at: new Date().toISOString(), opening: openingOf(file), shots: shotsOf(beats) };
  const result = freshCheck(sig, earlier);
  log(`fresh ${result.ok ? "passed" : "FAIL"}: ${result.detail}`);
  if (!result.ok && mode !== "warn") {
    const e = new FinalCheck(`این ویدیو از بازبینیِ پیش از ارسال رد شد: تکراری است (${result.detail}).`);
    e.stage = "file";
    throw e;
  }
  return { result, sig };
}
