// sync-1222 (22 Dec 2026): the owner refused Bidar's Reel 48 («صدا ناهماهنگ»). The take's timing was an estimate; the
// picture followed it. Now the timing is measured on the final take (sync.mjs) and every card must appear within
// ±0.3 s of its word, or the Reel is refused before it is drawn.   node --test tests/
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { filmTime, realign, sentenceStarts, syncCheck, SYNC_TOLERANCE } from "../sync.mjs";
import { syncPreflight } from "../gate.mjs";

const fx = JSON.parse(fs.readFileSync(new URL("./fixtures/reel48-sync.json", import.meta.url), "utf8"));
const text = fx.alignment.characters.join("");
const cuesOf = (cards) => cards.map((c) => ({ id: c.id, at: c.at, char: text.indexOf(c.word) }));

test("the estimate Reel 48 came with is not an alignment: one era name lasts 0.01 s", () => {
  const i = text.indexOf("ساسانی");
  const s = fx.alignment.character_start_times_seconds;
  assert.ok(s[i + 5] - s[i] < 0.05);
});

test("realign measures every sentence of Reel 48 on its final take, in order, from the sound alone", () => {
  const r = realign(fx.alignment, fx.found);
  const at = (w) => r.units.find((u) => u.text.startsWith(w)).measured;
  // read by ear and by correlation with the delivered mix (22 Dec): هخامنشی 3.15, اشکانی 4.13, ساسانی 4.94, صفویان 5.95 s into the take
  assert.equal(r.units.length, sentenceStarts(text).length);
  assert.ok(Math.abs(at("هَخامَنِشی") - 3.148) < 0.01);
  assert.ok(Math.abs(at("اَشکانی") - 4.135) < 0.01);
  assert.ok(Math.abs(at("ساسانی") - 4.937) < 0.01);
  assert.ok(Math.abs(at("صَفَویان") - 5.952) < 0.01);
  assert.ok(Math.abs(at("قاجار") - 15.144) < 0.01);
  assert.ok(r.units.every((u, k) => k === 0 || u.measured === null || u.measured > r.units[k - 1].start), "in order");
  // the new alignment puts each era name where it is heard
  const i = text.indexOf("ساسانی");
  assert.ok(Math.abs(r.alignment.character_start_times_seconds[i] - 4.937) < 0.01);
  assert.ok(r.alignment.character_end_times_seconds[i + 5] - r.alignment.character_start_times_seconds[i] > 0.4, "ساسانی now lasts as long as it is said");
});

test("PROOF: Reel 48 as delivered fails the sync gate (cards up to 2.6 s late)", () => {
  const r = realign(fx.alignment, fx.found);
  const g = syncCheck({ cues: cuesOf(fx.cards), units: r.units, toFilm: (t) => filmTime(fx.pieces, t) });
  assert.equal(g.ok, false);
  const bad = Object.fromEntries(g.rows.filter((x) => !x.ok).map((x) => [x.id, x.off]));
  assert.deepEqual(Object.keys(bad).sort(), ["pahlavi", "parthian", "safavid", "sasanian", "today"].sort());
  assert.ok(bad.sasanian > 2.5 && bad.parthian > 1.8 && bad.safavid > 2.0);
  assert.ok(g.rows.find((x) => x.id === "achaemenid").ok && g.rows.find((x) => x.id === "qajar").ok, "the two cards that did land are passed");
});

test("cards placed on the measured words pass; 0.31 s off fails; an unmeasured word fails", () => {
  const r = realign(fx.alignment, fx.found);
  const toFilm = (t) => filmTime(fx.pieces, t);
  const on = fx.cards.map((c) => ({ ...c, at: toFilm(r.units.find((u) => u.char === text.indexOf(c.word)).measured) - 0.17 }));
  assert.equal(syncCheck({ cues: cuesOf(on), units: r.units, toFilm }).ok, true);
  const late = on.map((c, k) => (k === 2 ? { ...c, at: c.at + 0.17 + SYNC_TOLERANCE + 0.01 } : c));
  assert.equal(syncCheck({ cues: cuesOf(late), units: r.units, toFilm }).ok, false);
  const units = r.units.map((u) => (u.text.startsWith("ساسانی") ? { ...u, measured: null } : u));
  const g = syncCheck({ cues: cuesOf(on), units, toFilm });
  assert.equal(g.ok, false);
  assert.match(g.detail, /sasanian: its word could not be measured/);
});

test("a take with fewer pauses than sentences cannot be measured, and that is a failure", () => {
  const r = realign(fx.alignment, { length: fx.found.length, onsets: fx.found.onsets.slice(0, 4) });
  assert.ok(r.units.every((u) => u.measured === null));
  assert.equal(syncCheck({ cues: cuesOf(fx.cards), units: r.units, toFilm: (t) => t }).ok, false);
});

test("the preflight refuses a one-take Reel without measured units, and lets per-beat takes and silent Reels through", () => {
  const voiceIn = [{ cue: "all", file: "v.mp3", frames: 690, alignment: fx.alignment }];
  assert.throws(() => syncPreflight({ beats: [], tl: { beats: {}, voice: fx.pieces }, voiceIn, log: () => {} }), /هم‌گام نیستند/);
  assert.equal(syncPreflight({ beats: [], tl: { beats: {}, voice: [] }, voiceIn: [], log: () => {} }).ok, true);
  assert.equal(syncPreflight({ beats: [], tl: { beats: {}, voice: [] }, voiceIn: [{ cue: "a", file: "a.mp3", frames: 30 }, { cue: "b", file: "b.mp3", frames: 30 }], log: () => {} }).ok, true);
});
