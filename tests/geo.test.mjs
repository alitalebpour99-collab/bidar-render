import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

/* Ali, 13 Dec 2026: every border, sea, lake, river and coast on a Bidar map must be accurate.
   The base map is Natural Earth 1:10m (close) / 1:50m (wide); historical extents need a cited source. */
const read = (f) => JSON.parse(fs.readFileSync(new URL(`../src/data/${f}`, import.meta.url), "utf8"));
const ne10 = read("ne-10m.json"), ne50 = read("ne-50m.json"), eras = read("iran-eras.json");

const inRing = ([x, y], r) => { let c = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) { const [xi, yi] = r[i], [xj, yj] = r[j]; if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c; } return c; };
const inMP = (pt, mp) => mp.coordinates.some((p) => inRing(pt, p[0]) && !p.slice(1).some((h) => inRing(pt, h)));
/** on land, or within km of it (coastal towns: the 1:10m coast is simplified to ~0.4 km) */
const nearLand = (pt, mp, km = 1.5) => { const d = km / 111; for (const [a, b] of [[0, 0], [d, 0], [-d, 0], [0, d], [0, -d]]) if (inMP([pt[0] + a / Math.cos((pt[1] * Math.PI) / 180), pt[1] + b], mp)) return true; return false; };
const signed = (r) => r.reduce((s, p, i) => s + (r[i ? i - 1 : r.length - 1][0] * p[1] - p[0] * r[i ? i - 1 : r.length - 1][1]), 0) / 2;

const CHECK = { tehran: [51.389, 35.689], konya: [32.505, 37.871], balkh: [66.898, 36.758], hormuz: [56.459, 27.063], "bandar-abbas": [56.283, 27.183], baku: [49.867, 40.409], basra: [47.783, 30.508], kish: [53.98, 26.53], "abu-musa": [55.03, 25.88], "greater-tunb": [55.3, 26.26] };
const WATER = { "persian-gulf": [52.2, 27.15], caspian: [51.0, 41.6], "gulf-of-oman": [58.6, 24.4], "strait-of-hormuz": [56.55, 26.45] };

test("both base maps are Natural Earth, and 110m is gone", () => {
  for (const d of [ne10, ne50]) assert.match(d.source, /Natural Earth/);
  assert.ok(!fs.existsSync(new URL("../src/data/countries-110m.json", import.meta.url)));
});

test("checkpoints and Gulf islands are on land at 1:10m; seas are water", () => {
  for (const [id, pt] of Object.entries(CHECK)) assert.ok(nearLand(pt, ne10.land.geometry), `${id} not on land`);
  for (const [id, pt] of Object.entries(WATER)) assert.ok(!inMP(pt, ne10.land.geometry), `${id} is not water`);
  assert.ok(inMP([45.42, 37.75], ne10.lakes.geometry), "Lake Urmia missing at 1:10m");
  assert.ok(inMP([45.42, 37.75], ne50.lakes.geometry), "Lake Urmia missing at 1:50m");
  assert.ok(inMP([51.389, 35.689], ne10.iran.geometry), "Tehran outside Iran");
});

test("rings wind clockwise (d3-geo), holes the other way", () => {
  for (const d of [ne10, ne50]) for (const p of d.land.geometry.coordinates) {
    assert.ok(signed(p[0]) < 0, "exterior ring not clockwise");
    for (const h of p.slice(1)) assert.ok(signed(h) > 0, "hole not counter-clockwise");
  }
});

test("every historical extent cites its source", () => {
  for (const [k, v] of Object.entries(eras)) assert.ok(v.source && v.source.length > 10, `${k} has no source`);
});
