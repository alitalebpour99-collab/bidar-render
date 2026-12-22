// sync-1222 (22 Dec 2026): picture and voice measured, not assumed.
//
// Bidar's Reel 48 was refused by the owner («صدا ناهماهنگ»): its era cards came
// 1.8 to 2.5 s after their names were said. The take's timing (voice.json) was
// an estimate, not an alignment (one name got 0.01 s, another 2 s), and the
// picture followed the estimate. Here the timing is measured on the FINAL take,
// after its pauses were cut and its tempo raised (voice.mjs tighten): every
// sentence or line starts where the take's own sound starts after a pause, and
// the letters in between are spread over what was measured. A sentence whose
// start cannot be heard on its own (no pause before it) stays unmeasured.
//
// The gate (syncCheck) then asks of every card: does it appear from 0.3 s before
// to 0.3 s after its word is heard? Outside that, or a word that could not be
// measured, is a failure: a gate that cannot measure does not pass.
import { spawnSync } from "node:child_process";

/** how far (seconds) a card may come before or after its word */
export const SYNC_TOLERANCE = 0.3;
/** a pause this long, at this level, separates two sentences of a take that was tightened (voice.mjs keeps 0.12 s) */
const GAP = { noise: "-35dB", min: 0.06 };
/** a measured sentence whose length is this far from what its letters predict is not trusted (relative) */
const TRUST = 0.65;

/** Where the take's sound starts after each pause, and the take's length (seconds). */
export function onsets(file, { noise = GAP.noise, min = GAP.min } = {}) {
  const log = spawnSync("ffmpeg", ["-hide_banner", "-i", file, "-af", `silencedetect=noise=${noise}:d=${min}`, "-f", "null", "-"], { encoding: "utf8" }).stderr ?? "";
  const dur = /Duration: (\d+):(\d+):([\d.]+)/.exec(log);
  const length = dur ? Number(dur[1]) * 3600 + Number(dur[2]) * 60 + Number(dur[3]) : 0;
  const starts = [...log.matchAll(/silence_start: (-?[\d.]+)/g)].map((m) => Math.max(0, Number(m[1])));
  const ends = [...log.matchAll(/silence_end: ([\d.]+)/g)].map((m) => Number(m[1]));
  const gaps = starts.map((s, i) => [s, ends[i] ?? length]);
  // the sound starts at 0 unless the take opens on a pause; after that, at the end of every pause that does not reach the end
  const first = gaps.length && gaps[0][0] <= 0.02 ? gaps[0][1] : 0;
  const out = [first, ...gaps.filter(([a, b]) => a > 0.02 && b < length - 0.02).map(([, b]) => b)];
  return { length, onsets: [...new Set(out.map((t) => Math.round(t * 1000) / 1000))].sort((a, b) => a - b) };
}

/** The first letter of every sentence or line of a text: index 0, after a line break, and after «. ؟ ! ?» and a space. */
export function sentenceStarts(text) {
  const out = [];
  const letter = /[\p{L}\p{N}]/u;
  let want = true;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (want && letter.test(c)) {
      out.push(i);
      want = false;
    }
    if (c === "\n" || (/[.؟!?]/.test(c) && /\s/.test(text[i + 1] ?? "\n"))) want = true;
  }
  return out;
}

/** the letters a sentence says (marks and spaces aside) */
const lettersOf = (t) => (t.match(/[\p{L}\p{N}]/gu) ?? []).length;

/**
 * The take's real timing. The take's onsets (after each pause) are more than its sentences (a comma also pauses), so
 * each sentence is given one onset, in order, the first sentence the first onset, so that every sentence lasts about
 * what its letters predict at the take's own pace (least squares, dynamic programming; the estimate's times are not
 * used for this, they may be wrong by seconds). A sentence whose measured length is more than TRUST off its
 * prediction is not trusted (measured: null). The letters of each sentence are spread over its measured span in the
 * estimate's proportions. Returns the new alignment and every sentence with its estimate and its measured start.
 */
export function realign(alignment, found) {
  const chars = alignment?.characters ?? [];
  if (!chars.length || !found?.onsets?.length) return null;
  const text = chars.join("");
  const s0 = alignment.character_start_times_seconds;
  const e0 = alignment.character_end_times_seconds;
  const starts = sentenceStarts(text);
  const N = starts.length;
  const T = found.onsets.filter((t) => t < found.length - 0.15);
  const M = T.length;
  const said = starts.map((c, k) => text.slice(c, starts[k + 1] ?? text.length));
  const L = said.map((t) => Math.max(1, lettersOf(t)));
  const end = found.length;
  const rate = (end - T[0]) / L.reduce((a, b) => a + b, 0);
  // a short name is said slower than its letters: every sentence takes at least half a second
  const pred = L.map((l) => Math.max(0.5, l * rate));
  const cost = (d, p) => ((d - p) * (d - p)) / (p + 0.3);
  let units;
  if (M < N) units = null;
  else {
    // best[i][j]: sentence i starts at onset j, sentences 0..i placed; sentence 0 at onset 0
    const best = Array.from({ length: N }, () => new Float64Array(M).fill(Infinity));
    const from = Array.from({ length: N }, () => new Int32Array(M).fill(-1));
    best[0][0] = 0;
    for (let i = 1; i < N; i += 1)
      for (let j = i; j < M; j += 1)
        for (let k = i - 1; k < j; k += 1) {
          if (best[i - 1][k] === Infinity) continue;
          const c = best[i - 1][k] + cost(T[j] - T[k], pred[i - 1]);
          if (c < best[i][j]) (best[i][j] = c), (from[i][j] = k);
        }
    let j = -1, top = Infinity;
    for (let x = N - 1; x < M; x += 1) {
      const c = best[N - 1][x] + cost(end - T[x], pred[N - 1]);
      if (c < top) (top = c), (j = x);
    }
    const pick = new Array(N);
    for (let i = N - 1; i >= 0; i -= 1) (pick[i] = j), (j = from[i][j]);
    units = starts.map((c, i) => {
      const at = T[pick[i]];
      const next = i + 1 < N ? T[pick[i + 1]] : end;
      const trusted = Math.abs(next - at - pred[i]) <= TRUST * pred[i] + 0.15;
      return { char: c, text: said[i].trim(), expected: s0[c] ?? 0, measured: trusted ? at : null, start: at };
    });
  }
  if (!units) units = starts.map((c, i) => ({ char: c, text: said[i].trim(), expected: s0[c] ?? 0, measured: null, start: null }));
  // anchors: every placed sentence start (trusted or not: the captions follow the sound either way), and the take's end
  const anchors = units.filter((u) => u.start !== null).map((u) => ({ old: u.expected, now: u.start }));
  const lastOld = e0[e0.length - 1] ?? 0;
  anchors.push({ old: Math.max(lastOld, (anchors[anchors.length - 1]?.old ?? 0) + 0.01), now: Math.max(end - 0.02, (anchors[anchors.length - 1]?.now ?? 0) + 0.01) });
  // estimates may tie (two sentences at one moment): spread such letters evenly over the measured span
  const map = (t, c) => {
    const k = units.findLastIndex((u) => u.char <= c);
    const u = units[k], v = units[k + 1];
    if (!u || u.start === null) return t;
    const a0 = u.expected, b0 = v ? v.expected : lastOld, a1 = u.start, b1 = v ? v.start ?? end : end - 0.02;
    if (b0 - a0 > 0.02) return a1 + ((t - a0) * (b1 - a1)) / (b0 - a0);
    const span = (v ? v.char : chars.length) - u.char;
    return a1 + ((c - u.char) / Math.max(1, span)) * (b1 - a1);
  };
  return {
    alignment: { characters: chars, character_start_times_seconds: s0.map((t, c) => map(t, c)), character_end_times_seconds: e0.map((t, c) => map(t, c + 1 - 1e-6)) },
    units,
  };
}

/**
 * Where a moment of the take (seconds into its file) is heard on the film (seconds): the timeline plays the take in
 * pieces (src/timeline.ts `voice`: a hold cuts it and plays the rest later), each from `trim` frames into the file.
 */
export function filmTime(pieces, t, fps = 30) {
  const f = t * fps;
  const list = (pieces ?? []).map((p) => ({ from: p.from, trim: p.trim ?? 0 })).sort((a, b) => a.trim - b.trim);
  const p = list.filter((x) => x.trim <= f + 1e-6).pop() ?? list[0];
  return p ? (p.from + f - p.trim) / fps : t;
}

/**
 * The gate. `cues`: when each card or object appears on the film (seconds) and the letter of the take its word starts
 * at. `units`: realign's sentences; `toFilm`: a moment of the take on the film's clock. A cue fails when its word is
 * not the start of a measured sentence, or when it appears more than SYNC_TOLERANCE s before or after it.
 */
export function syncCheck({ cues, units, toFilm, tolerance = SYNC_TOLERANCE }) {
  const rows = cues.map((c) => {
    const u = units?.find((x) => x.char === c.char) ?? null;
    if (!u || u.measured === null) return { id: c.id, at: c.at, word: null, ok: false, why: "its word could not be measured" };
    const word = toFilm(u.measured);
    const off = c.at - word;
    const ok = Math.abs(off) <= tolerance + 1e-9;
    return { id: c.id, at: c.at, word, off, ok, why: ok ? "" : `${off > 0 ? "late" : "early"} by ${Math.abs(off).toFixed(2)} s` };
  });
  const bad = rows.filter((r) => !r.ok);
  return {
    id: "sync",
    ok: rows.length > 0 && !bad.length,
    detail: !rows.length ? "no cue to measure" : bad.length ? bad.map((r) => `${r.id}: ${r.why}`).join("; ") : `${rows.length} cues within ±${tolerance} s of their words`,
    rows,
  };
}

/** The cues of a timeline: every beat after the hook, at its first frame, with the letter of the take it starts at. */
export function beatCues(beats, tl, text, fps = 30) {
  const out = [];
  let cursor = 0;
  beats.forEach((b, k) => {
    const say = String(b.say ?? "");
    if (!say.trim()) return;
    let i = text.indexOf(say, cursor);
    if (i < 0) i = text.indexOf(say.trim().split(/\s+/)[0] ?? "", cursor);
    if (i < 0) return;
    cursor = i + Math.max(1, say.length);
    // the letter where the beat's first word begins (a beat may open on a mark or a space)
    while (i < text.length && !/[\p{L}\p{N}]/u.test(text[i])) i += 1;
    if (k > 0 && tl.beats[b.id]) out.push({ id: b.id, at: tl.beats[b.id].from / fps, char: i });
  });
  return out;
}
