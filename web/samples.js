// Przykłady liczone na miejscu: za każdym razem inny model i trochę inne wymiary.
import { measure } from './engine.js';

const { PI, sin, cos } = Math, TAU = 2 * PI;
const rnd = (a, b) => a + Math.random() * (b - a), int = (a, b) => Math.floor(rnd(a, b + 1)), pick = a => a[int(0, a.length - 1)];

const out = () => { const p = []; return { p, tri: (a, b, c) => p.push(...a, ...b, ...c) }; };
// powierzchnia z siatki punktów f(i, j)
function surface(o, N, M, f) {
  const P = []; for (let i = 0; i <= N; i++) { P.push([]); for (let j = 0; j <= M; j++) P[i].push(f(i / N, j / M)); }
  for (let i = 0; i < N; i++) for (let j = 0; j < M; j++) { o.tri(P[i][j], P[i + 1][j], P[i + 1][j + 1]); o.tri(P[i][j], P[i + 1][j + 1], P[i][j + 1]); }
}
// bryła obrotowa z profilu [promień, wysokość], wygładzonego
function lathe(o, prof, N = 120) {
  const pts = [];
  for (let k = 0; k < prof.length - 1; k++) {
    const a = prof[Math.max(0, k - 1)], b = prof[k], c = prof[k + 1], d = prof[Math.min(prof.length - 1, k + 2)];
    for (let s = 0; s < 10; s++) { const t = s / 10; pts.push([0, 1].map(i => .5 * (2 * b[i] + (c[i] - a[i]) * t + (2 * a[i] - 5 * b[i] + 4 * c[i] - d[i]) * t * t + (3 * b[i] - a[i] - 3 * c[i] + d[i]) * t ** 3))); }
  }
  pts.push(prof.at(-1));
  surface(o, N, pts.length - 1, (u, v) => { const [r, z] = pts[Math.round(v * (pts.length - 1))], R = Math.max(0, r); return [R * cos(u * TAU), R * sin(u * TAU), z]; });
}
// płaski kształt (promień od kąta) wyciągnięty w górę, z otworem
function prism(o, ring, z0, z1, hole = 0) {
  const n = ring.length, inn = ring.map(([x, y]) => { const l = Math.hypot(x, y) || 1; return [x / l * hole, y / l * hole]; }), at = (p, z) => [p[0], p[1], z];
  for (let k = 0; k < n; k++) {
    const m = (k + 1) % n, a = ring[k], b = ring[m], c = inn[k], d = inn[m];
    o.tri(at(a, z0), at(b, z0), at(b, z1)); o.tri(at(a, z0), at(b, z1), at(a, z1));
    o.tri(at(a, z1), at(b, z1), at(d, z1)); o.tri(at(b, z0), at(a, z0), at(c, z0));
    if (hole) { o.tri(at(a, z1), at(d, z1), at(c, z1)); o.tri(at(b, z0), at(c, z0), at(d, z0)); o.tri(at(d, z0), at(c, z0), at(c, z1)); o.tri(at(d, z0), at(c, z1), at(d, z1)); }
  }
}
const polar = (n, f) => Array.from({ length: n }, (_, i) => { const a = i / n * TAU, r = f(a, i); return [r * cos(a), r * sin(a)]; });
const star = (k, r, R) => polar(k * 2, (_, i) => (i % 2 ? r : R));
const gearRing = (teeth, r, R) => { const ring = []; for (let k = 0; k < teeth; k++) for (const [d, q] of [[0, r], [.24, r], [.37, R], [.63, R], [.76, r]]) { const a = (k + d) / teeth * TAU; ring.push([q * cos(a), q * sin(a)]); } return ring; };

const one = o => ({ list: [[null, o.p]] });
const MAKERS = {
  'Wazon'() {
    const o = out(), h = rnd(80, 120), k = int(6, 12), tw = rnd(2, 7) * pick([-1, 1]), w = rnd(3, 4.2);
    const f = (a, t) => { const r = (24 + 9 * sin(t * w + .5)) * (1 + .075 * cos(k * a + t * tw)); return [r * cos(a), r * sin(a), t * h]; };
    surface(o, 180, 80, (u, v) => f(u * TAU, v));
    for (let i = 0; i < 180; i++) { const a = i / 180 * TAU, b = (i + 1) / 180 * TAU; o.tri([0, 0, 0], f(b, 0), f(a, 0)); o.tri([0, 0, h], f(a, 1), f(b, 1)); }
    return one(o);
  },
  'Koło zębate'() { const o = out(), t = int(14, 30), r = t * 1.1; prism(o, gearRing(t, r, r + 4.5), 0, rnd(6, 14), rnd(3, 7)); return one(o); },
  'Pionek szachowy'() {
    const o = out(), s = rnd(.8, 1.4);
    lathe(o, [[0, 0], [15, 0], [16, 2], [15, 5], [11, 7], [10, 9], [7, 14], [5.5, 22], [5.5, 28], [9.5, 30], [9.5, 31.5], [6, 33], [8.8, 38], [9.6, 42], [8, 47], [4.5, 50], [0, 51]].map(q => q.map(x => x * s)));
    return one(o);
  },
  'Węzeł'() {
    const o = out(), [p, q] = pick([[2, 3], [3, 2], [2, 5], [3, 4]]), w = rnd(3, 4.4);
    const c = t => { const r = 20 + 8 * cos(q * t); return [r * cos(p * t), r * sin(p * t), 9 * sin(q * t)]; };
    const norm = v => { const l = Math.hypot(...v); return v.map(x => x / l); }, cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
    surface(o, 420, 28, (u, v) => { const t = u * TAU, a = c(t), b = c(t + 1e-3), T = norm(b.map((x, i) => x - a[i])), n = norm(cross(T, [0, 0, 1])), m = cross(T, n); return a.map((x, i) => x + w * (cos(v * TAU) * n[i] + sin(v * TAU) * m[i])); });
    return one(o);
  },
  'Miska'() {
    const o = out(), k = int(5, 16), R = rnd(38, 55), h = rnd(24, 38), a = rnd(.03, .09), wall = 2.4;
    const f = (u, v, d) => { const r = Math.max(0, (R - d) * sin(v * PI / 2) ** .8 * (1 + a * v * v * cos(k * u * TAU))); return [r * cos(u * TAU), r * sin(u * TAU), d + (h - d) * (1 - cos(v * PI / 2))]; };
    surface(o, 200, 40, (u, v) => f(u, v, 0)); surface(o, 200, 40, (u, v) => f(1 - u, v, wall));
    surface(o, 200, 1, (u, v) => { const A = f(u, 1, 0), B = f(u, 1, wall); return A.map((x, i) => x + (B[i] - x) * v); });
    return one(o);
  },
  'Medalion dwukolorowy'() {
    const a = out(), b = out(), n = int(5, 8), [c1, c2] = pick([['#22262B', '#FFC21A'], ['#2B5BD7', '#F1F1ED'], ['#C62828', '#FFD54A'], ['#18807C', '#FF6B2B']]);
    prism(a, polar(n * 24, t => 26 + 1.6 * cos(n * 2 * t)), 0, 3); prism(b, polar(120, () => 24), 3, 4.4, 21.5); prism(b, star(n, 8, 18), 3, 5);
    return { list: [[c1, a.p], [c2, b.p]] };
  },
  'Szyld'() {
    const n = int(5, 9), pts = star(n, 9, 20).map(([x, y]) => `${(30 + y).toFixed(2)},${(30 - x).toFixed(2)}`).join(' '), c = pick(['#FF6B2B', '#2B5BD7', '#C62828', '#18807C']);
    return { svg: `<svg xmlns="http://www.w3.org/2000/svg" width="120mm" height="60mm" viewBox="0 0 120 60"><rect x="1.5" y="1.5" width="117" height="57" rx="9" fill="none" stroke="#111" stroke-width="3"/><polygon points="${pts}" fill="${c}"/><g fill="#111"><rect x="60" y="16" width="46" height="7" rx="3.5"/><rect x="60" y="28" width="34" height="7" rx="3.5"/><rect x="60" y="40" width="${int(14, 40)}" height="7" rx="3.5"/></g></svg>` };
  },
};

let last = '';
export function randomSample() {
  const name = pick(Object.keys(MAKERS).filter(n => n !== last)); last = name;
  const r = MAKERS[name](), f = { id: 'sample', sample: true, size: 0, name: name + ' (przykład)' };
  if (r.svg) return { ...f, ext: 'svg', data: new TextEncoder().encode(r.svg).buffer };
  const positions = new Float32Array(r.list.reduce((s, x) => s + x[1].length, 0)), groups = []; let at = 0;
  for (const [color, p] of r.list) { positions.set(p, at); groups.push({ color, start: at / 3, count: p.length / 3 }); at += p.length; }
  return { ...f, ext: r.list.length > 1 ? '3mf' : 'stl', model: { positions, groups, objects: [], plates: [], meta: {}, ...measure(positions) } };
}
export const SAMPLES = MAKERS;
