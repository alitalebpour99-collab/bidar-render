// fresh-1222 (22 Dec 2026): the owner refused Reel 48 as «the same video made twenty times». A new Reel is compared with
// every earlier one (first 3 s, and what its beats say) and refused when it repeats one.   node --test tests/
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { bitsApart, dhash, freshCheck, shotsOf, OPEN_NEAR } from "../fresh.mjs";

const seed = JSON.parse(fs.readFileSync(new URL("../data/reel-signatures.json", import.meta.url), "utf8"));

test("the kept signatures hold hashes only, never a word or a picture", () => {
  const raw = fs.readFileSync(new URL("../data/reel-signatures.json", import.meta.url), "utf8");
  assert.ok(!/[\u0600-\u06FF]/.test(raw), "no Persian text");
  for (const s of seed) {
    assert.ok(s.shots.every((h) => /^[0-9a-f]{12}$/.test(h)));
    assert.ok(s.opening === null || s.opening.every((h) => /^[0-9a-f]{16}$/.test(h)));
  }
});

test("PROOF: Reel 48 repeats the earlier frontier episodes (19, 29, 37): refused on its beats", () => {
  const r48 = seed.find((s) => s.id === 48);
  const earlier = seed.filter((s) => s.id < 48);
  const r = freshCheck({ id: 48, opening: r48.opening, shots: r48.shots }, earlier);
  assert.equal(r.ok, false);
  for (const id of [19, 29, 37]) assert.ok(r.rows.some((x) => x.id === id), `like Reel ${id}`);
});

test("each earlier frontier episode already repeated the one before it", () => {
  const f = seed.filter((s) => s.format === "frontier").sort((a, b) => a.id - b.id);
  for (let i = 1; i < f.length; i += 1) assert.equal(freshCheck({ id: f[i].id, opening: ["0".repeat(16)], shots: f[i].shots }, [f[i - 1]]).ok, false);
});

test("a Reel with its own words and its own opening passes; the same opening fails", () => {
  const shots = shotsOf([{ say: "یک جملهٔ تازه" }, { say: "و یک جملهٔ دیگر" }]);
  const opening = Array(6).fill("f0f0f0f0f0f0f0f0");
  const earlier = [{ id: 1, opening: Array(6).fill("0f0f0f0f0f0f0f0f"), shots: shotsOf([{ say: "چیزی دیگر" }]) }];
  assert.equal(freshCheck({ id: 2, opening, shots }, earlier).ok, true);
  assert.equal(freshCheck({ id: 2, opening, shots }, [{ id: 3, opening, shots: [] }]).ok, false);
  assert.equal(freshCheck({ id: 2, opening: null, shots }, earlier).ok, false, "an opening that cannot be read is a failure");
});

test("the hash: marks and spaces do not make a beat new; bits are counted right", () => {
  assert.deepEqual(shotsOf([{ say: "هَخامَنِشی." }]), shotsOf([{ say: "هخامنشی" }]));
  assert.equal(bitsApart("ffffffffffffffff", "0000000000000000"), 64);
  const px = Buffer.alloc(72, 0);
  assert.equal(dhash(px), "0000000000000000");
  assert.ok(OPEN_NEAR < 32);
});
