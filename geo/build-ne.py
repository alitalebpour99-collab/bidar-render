"""Builds the Reels' base map from Natural Earth (public domain), Ali's rule of 13 Dec 2026: every border, sea,
lake, river and coast on a Bidar map must be accurate (the old base was 1:110m).

  python3 geo/build-ne.py <dir with the Natural Earth geojson files of github.com/nvkelso/natural-earth-vector>

src/data/ne-50m.json  wide shots, the whole world: land, lakes, admin-0 land borders, Iran.
src/data/ne-10m.json  close shots, the Bidar region (BOX): land + minor islands (Abu Musa, the Tunbs, Larak...),
                      lakes (Urmia...), rivers, admin-0 land borders, countries (name only), Iran.
Rings are written clockwise (d3-geo's spherical winding); points simplified (Douglas-Peucker) and rounded.
Modern borders come only from admin_0_boundary_lines_land; nothing here is a historical border."""
import json, math, os, sys

BOX = (18.0, 5.0, 80.0, 50.0)
TOL = {'10m': 0.004, '50m': 0.03}
ND = {'10m': 4, '50m': 2}


def dp(pts, tol):
    if len(pts) < 4: return pts
    keep = [False] * len(pts); keep[0] = keep[-1] = True; st = [(0, len(pts) - 1)]
    while st:
        a, b = st.pop(); ax, ay = pts[a]; bx, by = pts[b]; dx, dy = bx - ax, by - ay; L = math.hypot(dx, dy)
        best, bi = -1, -1
        for i in range(a + 1, b):
            px, py = pts[i]
            d = abs(dy * (px - ax) - dx * (py - ay)) / L if L > 1e-12 else math.hypot(px - ax, py - ay)
            if d > best: best, bi = d, i
        if best > tol: keep[bi] = True; st += [(a, bi), (bi, b)]
    return [p for p, k in zip(pts, keep) if k]


def clip_ring(ring, box):
    x0, y0, x1, y1 = box
    def cut(pts, inside, inter):
        out = []
        for i in range(len(pts)):
            c, p = pts[i], pts[i - 1]
            if inside(c):
                if not inside(p): out.append(inter(p, c))
                out.append(c)
            elif inside(p): out.append(inter(p, c))
        return out
    ix = lambda x: (lambda p, q: (x, p[1] + (q[1] - p[1]) * (x - p[0]) / ((q[0] - p[0]) or 1e-12)))
    iy = lambda y: (lambda p, q: (p[0] + (q[0] - p[0]) * (y - p[1]) / ((q[1] - p[1]) or 1e-12), y))
    pts = [tuple(p[:2]) for p in ring]
    for ins, it in ((lambda p: p[0] >= x0, ix(x0)), (lambda p: p[0] <= x1, ix(x1)), (lambda p: p[1] >= y0, iy(y0)), (lambda p: p[1] <= y1, iy(y1))):
        if not pts: break
        pts = cut(pts, ins, it)
    return pts


def area(r):
    return sum(r[i - 1][0] * r[i][1] - r[i][0] * r[i - 1][1] for i in range(len(r))) / 2


def ring_out(ring, res, box, hole):
    c = clip_ring(ring, box) if box else [tuple(p[:2]) for p in ring]
    if len(c) < 3: return None
    s = dp(c, TOL[res])
    if len(s) < 3: s = c
    if len(s) < 3: return None
    s = [[round(x, ND[res]), round(y, ND[res])] for x, y in s]
    a = area(s)
    if abs(a) < 1e-9: return None
    if (a > 0) != hole: s.reverse()          # exterior clockwise (a < 0), holes counter-clockwise, as d3-geo wants
    return s + [s[0]]


def polys(g):
    if not g: return []
    return [g['coordinates']] if g['type'] == 'Polygon' else (g['coordinates'] if g['type'] == 'MultiPolygon' else [])


def lines(g):
    if not g: return []
    return [g['coordinates']] if g['type'] == 'LineString' else (g['coordinates'] if g['type'] == 'MultiLineString' else [])


def mpoly(features, res, box, keep=lambda p: True):
    out = []
    for f in features:
        if not keep(f['properties']): continue
        for poly in polys(f['geometry']):
            ext = ring_out(poly[0], res, box, False)
            if not ext: continue
            out.append([ext] + [h for h in (ring_out(r, res, box, True) for r in poly[1:]) if h])
    return out


def mline(features, res, box, keep=lambda p: True):
    out = []
    x0, y0, x1, y1 = box or (-180, -90, 180, 90)
    for f in features:
        if not keep(f['properties']): continue
        for ln in lines(f['geometry']):
            cur = []
            for p in ln + [None]:
                if p is not None and x0 <= p[0] <= x1 and y0 <= p[1] <= y1: cur.append(tuple(p[:2])); continue
                if len(cur) > 1:
                    s = dp(cur, TOL[res]); out.append([[round(x, ND[res]), round(y, ND[res])] for x, y in s])
                cur = []
    return out


def feat(geom, **props):
    return {'type': 'Feature', 'properties': props, 'geometry': geom}


def main(src):
    rd = lambda n: json.load(open(os.path.join(src, n + '.geojson'), encoding='utf-8'))['features']
    here = os.path.dirname(os.path.abspath(__file__)); data = os.path.join(here, '..', 'src', 'data')
    for res, box in (('50m', None), ('10m', BOX)):
        land = mpoly(rd(f'ne_{res}_land'), res, box) + (mpoly(rd('ne_10m_minor_islands'), res, box) if res == '10m' else [])
        lakes = mpoly(rd(f'ne_{res}_lakes'), res, box, keep=lambda p: (9 if p.get('scalerank') is None else p['scalerank']) <= (9 if res == '10m' else 6))
        borders = mline(rd(f'ne_{res}_admin_0_boundary_lines_land'), res, box)
        cs = rd(f'ne_{res}_admin_0_countries')
        iran = mpoly(cs, res, None, keep=lambda p: p.get('ADM0_A3') == 'IRN')
        doc = {'source': f'Natural Earth 1:{res[:-1]}m, public domain, github.com/nvkelso/natural-earth-vector; built by geo/build-ne.py'
                         + (f', clipped to {list(BOX)}' if box else ''),
               'land': feat({'type': 'MultiPolygon', 'coordinates': land}),
               'lakes': feat({'type': 'MultiPolygon', 'coordinates': lakes}),
               'borders': feat({'type': 'MultiLineString', 'coordinates': borders}),
               'iran': feat({'type': 'MultiPolygon', 'coordinates': iran}, name='Iran')}
        if res == '10m':
            doc['rivers'] = feat({'type': 'MultiLineString', 'coordinates': mline(rd('ne_10m_rivers_lake_centerlines'), res, box, keep=lambda p: (12 if p.get('scalerank') is None else p['scalerank']) <= 7)})
            doc['countries'] = [feat({'type': 'MultiPolygon', 'coordinates': g}, name=c['properties'].get('NAME'))
                                for c in cs for g in [mpoly([c], res, box)] if g]
        p = os.path.join(data, f'ne-{res}.json')
        json.dump(doc, open(p, 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))
        print(res, os.path.getsize(p) // 1024, 'KB')


if __name__ == '__main__':
    main(sys.argv[1])
