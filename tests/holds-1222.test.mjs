// 22 Dec 2026: «مرز ایران» was refused at 30.3 s, and for an empty moment at a swap of two slabs, every time the same.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { HOLD_FLOOR, shorterHolds } from "../src/set/holds.ts";

const beats = [{ id: "start", say: "؟" }, { id: "a", say: "هخامنشی" }, { id: "a-h", say: "", min: 1 }, { id: "b", say: "اشکانی" }, { id: "b-h", say: "", min: 1.4 }, { id: "end", say: "", min: 2.4 }];
const sum = (l) => l.reduce((s, b) => s + (b.min ?? 0), 0);

test("a take over its length takes the time back from the silent holds, never from the close or a spoken beat", () => {
  const out = shorterHolds(beats, 0.4);
  assert.ok(Math.abs(sum(beats) - sum(out) - 0.4) < 1e-9);
  assert.equal(out.at(-1).min, 2.4);
  assert.deepEqual(out.map((b) => b.say), beats.map((b) => b.say));
});

test("a hold keeps its floor: a far too long take is left for the gate to refuse", () => {
  const out = shorterHolds(beats, 20);
  assert.deepEqual(out.filter((b) => b.id.endsWith("-h")).map((b) => b.min), [HOLD_FLOOR, HOLD_FLOOR]);
  assert.equal(shorterHolds(beats, 0), beats);
});

test("the frontier's slabs overlap at every swap, and the gate's limit is unchanged", () => {
  const doc = fs.readFileSync(new URL("../src/set/doc.ts", import.meta.url), "utf8");
  const f = doc.slice(doc.indexOf("export function planFrontier"));
  assert.equal(f.match(/\.from - IN\b/g).length, 3, "each period, its reach, and today");
  assert.match(fs.readFileSync(new URL("../src/set/plans.ts", import.meta.url), "utf8"), /frontier: \[20, 30\]/);
});
