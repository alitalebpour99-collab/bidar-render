// The maps: Bidar's accurate base map (Ali, 13 Dec 2026): Natural Earth 1:50m for wide shots (whole world,
// src/data/ne-50m.json) and 1:10m for close ones (the region 18–80E 5–50N with every Gulf island, Lake Urmia,
// the rivers, src/data/ne-10m.json), both public domain, built by geo/build-ne.py; modern borders only from NE
// admin-0. Period extents: public/data/iran-eras.json (Cliopatria, Seshat, CC BY 4.0, simplified) — drawn as soft
// areas with their source on screen, never as a modern hard line. A view is a Mercator camera: a centre and a scale.
import { geoArea, geoGraticule, geoMercator, geoPath, type GeoPermissibleObjects } from "d3-geo";
import ne50Json from "./data/ne-50m.json";
import ne10Json from "./data/ne-10m.json";
import erasJson from "./data/iran-eras.json";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const ERAS = erasJson as any as Record<string, { year: string; names: string[]; geometry: any }>;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const NE50 = ne50Json as any;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const NE10 = ne10Json as any;
/** The wide (1:50m) layers; kept under the old names for wide views. */
export const LAND = NE50.land;
export const BORDERS = NE50.borders;
export const IRAN = NE10.iran;
export const GRATICULE = geoGraticule().step([5, 5])();
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const COUNTRIES = NE10.countries as any[];

/** Detail by zoom: 1:10m once a degree is 60 px or more on screen (and the view is inside the 10m box), else 1:50m. */
export const CLOSE_PX_PER_DEG = 60;
export function baseFor(v: { lon: number; lat: number; scale: number }) {
  const pxPerDeg = (v.scale * Math.PI) / 180;
  const inside = v.lon > 26 && v.lon < 72 && v.lat > 12 && v.lat < 44;
  const close = pxPerDeg >= CLOSE_PX_PER_DEG && inside;
  const ne = close ? NE10 : NE50;
  return { res: close ? "10m" : "50m", land: ne.land, lakes: ne.lakes, borders: ne.borders, rivers: close ? NE10.rivers : null };
}

export type View = { lon: number; lat: number; scale: number };

/** The projection of a view, centred on the screen point (cx, cy). */
export const projection = (v: View, cx: number, cy: number) => geoMercator().center([v.lon, v.lat]).scale(v.scale).translate([cx, cy]);

/** The view that fits a shape into a box of w × h pixels around the screen point (cx, cy). */
export function fit(shape: GeoPermissibleObjects, w: number, h: number): View {
  const p = geoMercator().fitSize([w, h], shape);
  const [lon, lat] = p.invert!([w / 2, h / 2]) as [number, number];
  return { lon, lat, scale: p.scale() };
}

/** The view of a box of longitudes and latitudes. */
export const fitBox = (lon0: number, lat0: number, lon1: number, lat1: number, w: number, h: number) =>
  fit({ type: "MultiPoint", coordinates: [[lon0, lat0], [lon1, lat1], [lon0, lat1], [lon1, lat0]] } as GeoPermissibleObjects, w, h);

/** Between two views: the centre straight, the scale on a log scale (so a zoom feels even). */
export const mix = (a: View, b: View, t: number): View => ({ lon: a.lon + (b.lon - a.lon) * t, lat: a.lat + (b.lat - a.lat) * t, scale: Math.exp(Math.log(a.scale) + (Math.log(b.scale) - Math.log(a.scale)) * t) });

/** A view pushed in by a factor (the slow drift inside a beat). */
export const push = (v: View, k: number): View => ({ ...v, scale: v.scale * k });

/** An era's outline, or today's Iran. */
export const shapeOf = (era: string) => (era === "today" ? IRAN : ERAS[era] ? { type: "Feature", properties: {}, geometry: ERAS[era].geometry } : IRAN);

export function draw(v: View, cx: number, cy: number) {
  const p = projection(v, cx, cy);
  const path = geoPath(p);
  return { d: (o: GeoPermissibleObjects) => path(o as GeoPermissibleObjects) ?? "", at: (lon: number, lat: number) => (p([lon, lat]) as [number, number]) ?? [0, 0], p, base: baseFor(v) };
}

/** The area of a shape in square kilometres (for checks; the Reels do not print it). */
export const areaKm2 = (shape: GeoPermissibleObjects) => geoArea(shape) * 6371.0088 ** 2;
