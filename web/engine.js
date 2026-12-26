// Silnik: czyta STL i 3MF, liczy wymiary oraz rysuje miniatury.
// Działa tak samo w oknie, w workerze i w Node (testy). Bez zależności.

/* ---------- liczby z bajtów ---------- */
const POW10 = Array.from({ length: 39 }, (_, i) => 10 ** i);
function num(b, i, e) {
  while (i < e && b[i] <= 32) i++;
  let neg = false, m = 0, dig = 0, dec = 0, seen = false;
  if (b[i] === 45) { neg = true; i++; } else if (b[i] === 43) i++;
  for (; i < e; i++) {
    const c = b[i] - 48;
    if (c < 0 || c > 9) break;
    seen = true;
    if (dig < 17) { m = m * 10 + c; if (m) dig++; } else dec++;
  }
  if (b[i] === 46) {
    for (i++; i < e; i++) {
      const c = b[i] - 48;
      if (c < 0 || c > 9) break;
      seen = true;
      if (dig < 17) { m = m * 10 + c; dec--; if (m) dig++; }
    }
  }
  if (!seen) return NaN;
  if (b[i] === 101 || b[i] === 69) {
    let en = false, x = 0; i++;
    if (b[i] === 45) { en = true; i++; } else if (b[i] === 43) i++;
    for (; i < e; i++) { const c = b[i] - 48; if (c < 0 || c > 9) break; x = x * 10 + c; }
    dec += en ? -x : x;
  }
  if (dec < 0) m = dec < -38 ? m * 10 ** dec : m / POW10[-dec];
  else if (dec > 0) m *= 10 ** dec;
  return neg ? -m : m;
}
const td = new TextDecoder();
const str = (b, s, e) => td.decode(b.subarray(s, e));
const unesc = s => s.replace(/&(#x?[0-9a-f]+|lt|gt|amp|quot|apos);/gi, (_, k) =>
  k[0] === '#' ? String.fromCodePoint(k[1] === 'x' || k[1] === 'X' ? parseInt(k.slice(2), 16) : +k.slice(1))
    : { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" }[k.toLowerCase()]);

class Grow {
  constructor(T, n = 3072) { this.a = new T(n); this.n = 0; }
  push3(x, y, z) {
    if (this.n + 3 > this.a.length) { const b = new this.a.constructor(this.a.length * 2); b.set(this.a); this.a = b; }
    this.a[this.n++] = x; this.a[this.n++] = y; this.a[this.n++] = z;
  }
}

/* ---------- STL ---------- */
function parseSTL(buf) {
  const u8 = new Uint8Array(buf), len = u8.length;
  if (len < 15) throw new Error('Plik jest pusty albo urwany.');
  const dv = new DataView(buf);
  const n = len >= 84 ? dv.getUint32(80, true) : 0;
  const exact = len >= 84 && len === 84 + n * 50;
  const head = str(u8, 0, Math.min(len, 2048)).trimStart().toLowerCase();
  if (!exact && head.startsWith('solid') && (head.includes('facet') || head.includes('endsolid'))) return asciiSTL(u8);
  if (len < 84) throw new Error('To nie wygląda na plik STL.');
  const cnt = Math.min(n, Math.floor((len - 84) / 50));
  if (!cnt) throw new Error('W pliku nie ma żadnej geometrii.');
  const out = new Float32Array(cnt * 9);
  for (let t = 0, o = 84, k = 0; t < cnt; t++, o += 50)
    for (let j = 12; j < 48; j += 4) out[k++] = dv.getFloat32(o + j, true);
  return out;
}
function asciiSTL(b) {
  const g = new Grow(Float32Array, 90000), L = b.length;
  // szukamy słowa „vertex”, dalej trzy liczby
  for (let i = 0; i < L - 6; i++) {
    if ((b[i] | 32) !== 118 || (b[i + 1] | 32) !== 101 || (b[i + 2] | 32) !== 114 || (b[i + 3] | 32) !== 116 || (b[i + 4] | 32) !== 101 || (b[i + 5] | 32) !== 120) continue;
    i += 6;
    const v = [0, 0, 0];
    for (let k = 0; k < 3; k++) {
      while (i < L && b[i] <= 32) i++;
      const s = i;
      while (i < L && b[i] > 32) i++;
      v[k] = num(b, s, i);
    }
    g.push3(v[0], v[1], v[2]);
  }
  const n = g.n - g.n % 9;
  if (!n) throw new Error('W pliku nie ma żadnej geometrii.');
  return g.a.slice(0, n);
}

/* ---------- ZIP ---------- */
export function readZip(buf) {
  const dv = new DataView(buf), u8 = new Uint8Array(buf);
  let e = buf.byteLength - 22;
  const stop = Math.max(0, e - 65536);
  while (e >= stop && dv.getUint32(e, true) !== 0x06054b50) e--;
  if (e < stop || e < 0) throw new Error('Archiwum jest uszkodzone albo urwane.');
  let count = dv.getUint16(e + 10, true), off = dv.getUint32(e + 16, true);
  if ((off === 0xffffffff || count === 0xffff) && e >= 20 && dv.getUint32(e - 20, true) === 0x07064b50) {
    const z = Number(dv.getBigUint64(e - 12, true));
    count = Number(dv.getBigUint64(z + 32, true)); off = Number(dv.getBigUint64(z + 48, true));
  }
  const files = new Map();
  for (let i = 0; i < count && off + 46 <= buf.byteLength; i++) {
    if (dv.getUint32(off, true) !== 0x02014b50) break;
    const flags = dv.getUint16(off + 8, true), method = dv.getUint16(off + 10, true);
    let csize = dv.getUint32(off + 20, true), size = dv.getUint32(off + 24, true), lho = dv.getUint32(off + 42, true);
    const nl = dv.getUint16(off + 28, true), xl = dv.getUint16(off + 30, true), cl = dv.getUint16(off + 32, true);
    const name = str(u8, off + 46, off + 46 + nl).replace(/\\/g, '/').replace(/^\//, '');
    for (let x = off + 46 + nl, xe = x + xl; x + 4 <= xe;) {
      const id = dv.getUint16(x, true), sz = dv.getUint16(x + 2, true);
      if (id === 1) {
        let p = x + 4;
        if (size === 0xffffffff) { size = Number(dv.getBigUint64(p, true)); p += 8; }
        if (csize === 0xffffffff) { csize = Number(dv.getBigUint64(p, true)); p += 8; }
        if (lho === 0xffffffff) lho = Number(dv.getBigUint64(p, true));
      }
      x += 4 + sz;
    }
    if (!name.endsWith('/')) files.set(name.toLowerCase(), { name, method, csize, size, lho, enc: flags & 1 });
    off += 46 + nl + xl + cl;
  }
  const raw = f => {
    if (f.enc) throw new Error('Plik jest zabezpieczony hasłem.');
    const s = f.lho + 30 + dv.getUint16(f.lho + 26, true) + dv.getUint16(f.lho + 28, true);
    return u8.subarray(s, s + f.csize);
  };
  const stream = f => {
    const src = raw(f);
    if (f.method === 0) return new Response(src).body;
    if (f.method !== 8) throw new Error('Nieobsługiwana kompresja w archiwum.');
    return new Response(src).body.pipeThrough(new DecompressionStream('deflate-raw'));
  };
  const get = n => files.get(n.toLowerCase().replace(/^\//, ''));
  return {
    names: [...files.values()].map(f => f.name),
    has: n => !!get(n),
    size: n => get(n)?.size ?? 0,
    stream: n => stream(get(n)),
    bytes: async n => new Uint8Array(await new Response(stream(get(n))).arrayBuffer()),
    text: async n => (get(n) ? td.decode(await new Response(stream(get(n))).arrayBuffer()) : ''),
  };
}

/* ---------- XML strumieniowo ---------- */
// Woła onTag(buf, s, e, closing) dla każdego znacznika; s..e to wnętrze <...>.
async function eachTag(stream, onTag) {
  const rd = stream.getReader();
  let rest = null;
  for (;;) {
    const { done, value } = await rd.read();
    if (done) break;
    let b = value;
    if (rest && rest.length) { b = new Uint8Array(rest.length + value.length); b.set(rest); b.set(value, rest.length); }
    let p = 0;
    for (;;) {
      const s = b.indexOf(60, p);
      if (s < 0) break;
      if (b[s + 1] === 33 && b[s + 2] === 45) { // komentarz
        let q = s + 4, found = -1;
        for (; (q = b.indexOf(62, q)) >= 0; q++) if (b[q - 1] === 45 && b[q - 2] === 45) { found = q; break; }
        if (found < 0) break;
        p = found + 1; continue;
      }
      const e = b.indexOf(62, s);
      if (e < 0) break;
      const closing = b[s + 1] === 47;
      onTag(b, closing ? s + 2 : s + 1, b[e - 1] === 47 ? e - 1 : e, closing, p, s);
      p = e + 1;
    }
    rest = b.subarray(p);
  }
}
// iterator atrybutów bez tworzenia obiektów
let aS = 0, aE = 0, vS = 0, vE = 0, aP = 0;
function nextAttr(b, e) {
  let i = aP;
  while (i < e && b[i] <= 32) i++;
  if (i >= e) return false;
  aS = i;
  while (i < e && b[i] !== 61 && b[i] > 32) i++;
  aE = i;
  while (i < e && b[i] !== 34 && b[i] !== 39) i++;
  if (i >= e) return false;
  const q = b[i++];
  vS = i;
  while (i < e && b[i] !== q) i++;
  vE = i; aP = i + 1;
  return true;
}
function tagName(b, s, e) {
  let i = s, c = s;
  while (i < e && b[i] > 32) { if (b[i] === 58) c = i + 1; i++; }
  aP = i;
  return [c, i];
}
function attrs(b, e) {
  const o = {};
  while (nextAttr(b, e)) o[str(b, aS, aE).replace(/^.*:/, '')] = unesc(str(b, vS, vE));
  return o;
}

/* ---------- malowanie z Bambu / Orca / Creality / Prusa ---------- */
// Trójkąt bywa pocięty na mniejsze pola; bierzemy kolor, który zajmuje najwięcej.
const paintCache = new Map();
function paintState(s) {
  let r = paintCache.get(s);
  if (r !== undefined) return r;
  let i = s.length - 1;
  const area = {};
  const nib = () => (i >= 0 ? parseInt(s[i--], 16) || 0 : 0);
  const walk = (w, d) => {
    const c = nib(), split = c & 3;
    if (split && d < 12) { for (let k = 0; k <= split; k++) walk(w / (split + 1), d + 1); return; }
    let st = c >> 2;
    if (st === 3) { let x = nib(), add = 0; while (x === 15 && i >= 0) { add += 15; x = nib(); } st = 3 + add + x; }
    area[st] = (area[st] || 0) + w;
  };
  walk(1, 0);
  r = 0; let best = -1;
  for (const k in area) if (area[k] > best) { best = area[k]; r = +k; }
  if (paintCache.size < 50000) paintCache.set(s, r);
  return r;
}

/* ---------- 3MF ---------- */
const UNIT = { micron: .001, millimeter: 1, centimeter: 10, inch: 25.4, foot: 304.8, meter: 1000 };
const hex = c => (/^#[0-9a-f]{6}/i.test(c || '') ? c.slice(0, 7).toUpperCase() : null);
const IDENT = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];
const mat = s => { const m = (s || '').trim().split(/\s+/).map(Number); return m.length === 12 && m.every(isFinite) ? m : IDENT; };
// punkt jest wierszem: p' = p · A, więc najpierw A, potem B
function mul(A, B) {
  const r = new Array(12);
  for (let i = 0; i < 4; i++) for (let j = 0; j < 3; j++)
    r[i * 3 + j] = A[i * 3] * B[j] + A[i * 3 + 1] * B[3 + j] + A[i * 3 + 2] * B[6 + j] + (i === 3 ? B[9 + j] : 0);
  return r;
}

async function parseModelPart(zip, path, colorIndex) {
  const objects = new Map(), items = [], meta = {}, res = {};
  let unit = 1, obj = null, resId = null, metaKey = null;
  await eachTag(zip.stream(path), (b, s, e, closing, tS, tE) => {
    const c0 = b[s];
    if (metaKey !== null) { meta[metaKey] = unesc(str(b, tS, tE)).trim(); metaKey = null; }
    if (closing) return;
    if (c0 === 63 || c0 === 33) return;
    const [ns, ne] = tagName(b, s, e), L = ne - ns;
    if (L === 6 && b[ns] === 118 && b[ns + 5] === 120) { // vertex
      let x = 0, y = 0, z = 0;
      while (nextAttr(b, e)) {
        if (aE - aS !== 1) continue;
        const v = num(b, vS, vE);
        if (b[aS] === 120) x = v; else if (b[aS] === 121) y = v; else if (b[aS] === 122) z = v;
      }
      obj?.v.push3(x, y, z);
      return;
    }
    if (L === 8 && b[ns] === 116 && b[ns + 7] === 101) { // triangle
      if (!obj) return;
      let v1 = 0, v2 = 0, v3 = 0, pid = null, p1 = 0, paint = 0;
      while (nextAttr(b, e)) {
        const al = aE - aS;
        if (al === 2) {
          const k = b[aS + 1], v = num(b, vS, vE);
          if (b[aS] === 118) { if (k === 49) v1 = v; else if (k === 50) v2 = v; else if (k === 51) v3 = v; }
          else if (b[aS] === 112 && k === 49) p1 = v;
        } else if (al === 3 && b[aS] === 112) pid = str(b, vS, vE);
        else if (al === 11 || al === 25) {
          const an = str(b, aS, aE);
          if ((an === 'paint_color' || an === 'slic3rpe:mmu_segmentation') && vE > vS) paint = paintState(str(b, vS, vE));
        }
      }
      const t = obj.t.n / 3;
      obj.t.push3(v1, v2, v3);
      if (paint) (obj.paint ||= new Map()).set(t, paint);
      if (pid !== null) { const ci = res[pid]?.[p1]; if (ci) (obj.tc ||= new Map()).set(t, ci); }
      return;
    }
    const name = str(b, ns, ne);
    switch (name) {
      case 'model': unit = UNIT[attrs(b, e).unit] || 1; break;
      case 'metadata': { const a = attrs(b, e); if (a.name && b[e] === 62) metaKey = a.name; break; }
      case 'basematerials': case 'colorgroup': resId = attrs(b, e).id; res[resId] = []; break;
      case 'base': { const c = hex(attrs(b, e).displaycolor); if (resId) res[resId].push(c ? colorIndex(c) : 0); break; }
      case 'color': { const c = hex(attrs(b, e).color); if (resId) res[resId].push(c ? colorIndex(c) : 0); break; }
      case 'object': {
        const a = attrs(b, e);
        obj = { id: a.id, type: a.type || 'model', name: a.name || '', v: new Grow(Float32Array), t: new Grow(Uint32Array), comps: [], paint: null, tc: null,
          color: a.pid !== undefined ? res[a.pid]?.[+(a.pindex || 0)] || 0 : 0 };
        objects.set(a.id, obj); break;
      }
      case 'beam': if (obj) obj.beams = true; break;
      case 'component': { const a = attrs(b, e); obj?.comps.push({ id: a.objectid, path: a.path, m: mat(a.transform) }); break; }
      case 'item': { const a = attrs(b, e); items.push({ id: a.objectid, path: a.path, m: mat(a.transform) }); break; }
    }
  });
  return { objects, items, meta, unit };
}

// Ustawienia slicera: które części to modyfikatory, jaki filament ma która część.
async function slicerSettings(zip) {
  const cfg = { obj: {}, part: {}, ranges: {}, colors: [], types: [] };
  const scan = async (path, fn) => { if (zip.has(path)) await eachTag(zip.stream(path), (b, s, e, closing) => { const [a, z] = tagName(b, s, e); fn(str(b, a, z), closing ? null : attrs(b, e), closing); }); };
  let o = null, p = null, r = null;
  await scan('Metadata/model_settings.config', (n, a, closing) => {
    if (n === 'object') { o = closing ? null : a.id; p = null; if (o) cfg.obj[o] = {}; }
    else if (n === 'part') { p = closing ? null : a.id; if (p) cfg.part[o + '/' + p] = { sub: a.subtype }; }
    else if (n === 'metadata' && a && o) {
      const t = p ? cfg.part[o + '/' + p] : cfg.obj[o];
      if (a.key === 'extruder') t.ext = +a.value; else if (a.key === 'name') t.name = a.value;
    }
  });
  o = null;
  await scan('Metadata/Slic3r_PE_model.config', (n, a, closing) => {
    if (n === 'object') { o = closing ? null : a.id; r = null; if (o) { cfg.obj[o] = {}; cfg.ranges[o] = []; } }
    else if (n === 'volume') { r = closing ? null : { a: +a.firstid, z: +a.lastid }; if (r && o) cfg.ranges[o].push(r); }
    else if (n === 'metadata' && a && o) {
      const t = r || cfg.obj[o];
      if (a.key === 'extruder') t.ext = +a.value; else if (a.key === 'name') t.name = a.value;
      else if (a.key === 'volume_type') t.sub = a.value; else if (a.key === 'modifier' && a.value === '1') t.sub = 'modifier';
    }
  });
  try {
    const j = JSON.parse(await zip.text('Metadata/project_settings.config') || '{}');
    if (Array.isArray(j.filament_colour)) cfg.colors = j.filament_colour.map(hex);
    if (Array.isArray(j.filament_type)) cfg.types = j.filament_type;
  } catch { /* brak ustawień projektu */ }
  if (!cfg.colors.length && zip.has('Metadata/Slic3r_PE.config')) {
    const t = await zip.text('Metadata/Slic3r_PE.config');
    const g = k => (t.match(new RegExp('^; ' + k + ' = (.*)$', 'm'))?.[1] || '').split(';').map(x => x.replace(/"/g, '').trim());
    const ex = g('extruder_colour'), fi = g('filament_colour');
    cfg.colors = fi.map((c, i) => hex(ex[i]) || hex(c));
    cfg.types = g('filament_type');
  }
  return cfg;
}
async function sliceInfo(zip) {
  const plates = []; let cur = null;
  if (!zip.has('Metadata/slice_info.config')) return plates;
  await eachTag(zip.stream('Metadata/slice_info.config'), (b, s, e, closing) => {
    const [a, z] = tagName(b, s, e), n = str(b, a, z);
    if (n === 'plate') { cur = closing ? null : { filaments: [] }; if (cur) plates.push(cur); }
    else if (!closing && cur && n === 'metadata') { const t = attrs(b, e); if (t.key === 'prediction') cur.seconds = +t.value; if (t.key === 'weight') cur.grams = +t.value; }
    else if (!closing && cur && n === 'filament') { const t = attrs(b, e); cur.filaments.push({ type: t.type, color: hex(t.color), grams: +t.used_g || 0 }); }
  });
  return plates.filter(p => p.seconds || p.grams);
}

export async function embeddedImage(zip) {
  const pick = ['Metadata/plate_1.png', 'Metadata/thumbnail.png'].find(n => zip.has(n))
    || zip.names.find(n => /^metadata\/plate_\d+\.png$/i.test(n))
    || zip.names.find(n => /thumbnail/i.test(n) && /\.(png|jpe?g)$/i.test(n));
  if (!pick) return null;
  const bytes = await zip.bytes(pick);
  return bytes.length > 200 ? new Blob([bytes], { type: /png$/i.test(pick) ? 'image/png' : 'image/jpeg' }) : null;
}

const isPart = s => !s || /^(normal_part|ModelPart)$/i.test(s);

async function parse3MF(buf) {
  const zip = readZip(buf);
  let root = '3D/3dmodel.model';
  const rels = await zip.text('_rels/.rels');
  for (const m of rels.matchAll(/<Relationship\b[^>]*>/g))
    if (/3dmodel"/.test(m[0])) root = m[0].match(/Target="([^"]+)"/)?.[1] || root;
  if (!zip.has(root)) root = zip.names.find(n => /\.model$/i.test(n)) || root;
  const image = await embeddedImage(zip), plates = await sliceInfo(zip);
  if (!zip.has(root)) { if (image) return { empty: true, image, plates, meta: {} }; throw new Error('W pliku 3MF nie ma modelu.'); }

  const colors = [null], idx = new Map();
  const colorIndex = c => { let i = idx.get(c); if (!i) { i = colors.push(c) - 1; idx.set(c, i); } return i; };
  const cfg = await slicerSettings(zip);
  const filIdx = cfg.colors.map(c => (c ? colorIndex(c) : 0));
  const parts = new Map();
  const load = async p => {
    const k = p.toLowerCase().replace(/^\//, '');
    if (!parts.has(k)) parts.set(k, zip.has(k) ? await parseModelPart(zip, k, colorIndex) : null);
    return parts.get(k);
  };
  const main = await load(root);
  const inst = [];
  // rozwija złożenia do listy siatek z macierzami
  const walk = async (path, id, m, top, partId, item, depth) => {
    const f = await load(path), o = f?.objects.get(id);
    if (!o || depth > 12 || o.type === 'support' || o.type === 'other' && !o.comps.length) return;
    if (o.t.n) {
      const ps = cfg.part[top + '/' + partId] || {};
      if (isPart(ps.sub)) inst.push({ o, m, item, ext: ps.ext || cfg.obj[top]?.ext || 0, ranges: cfg.ranges[top] });
    }
    for (const c of o.comps) await walk(c.path || path, c.id, mul(c.m, m), top, depth === 0 ? c.id : partId, item, depth + 1);
  };
  let list = main.items;
  if (!list.length) list = [...main.objects.values()].map(o => ({ id: o.id, m: IDENT }));
  const items = [];
  for (const it of list) {
    const o = main.objects.get(it.id);
    items.push({ name: cfg.obj[it.id]?.name || o?.name || '', box: [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity] });
    await walk(it.path || root, it.id, it.m, it.id, it.id, items.length - 1, 0);
  }
  const hasFil = filIdx.some(Boolean);
  const skip = 0xffffffff;
  const count = new Uint32Array(colors.length);
  let total = 0;
  for (const n of inst) {
    const T = n.o.t.n / 3, ci = n.ci = new Uint32Array(T);
    let base = n.o.color;
    if (hasFil) base = filIdx[Math.max(0, n.ext - 1)] || 0;
    ci.fill(base);
    for (const r of n.ranges || []) {
      const v = !isPart(r.sub) ? skip : hasFil && r.ext ? filIdx[r.ext - 1] || base : base;
      if (v !== base) ci.fill(v, r.a, r.z + 1);
    }
    if (n.o.tc && !hasFil) for (const [t, c] of n.o.tc) ci[t] = c;
    if (n.o.paint && hasFil) for (const [t, s] of n.o.paint) if (ci[t] !== skip && filIdx[s - 1]) ci[t] = filIdx[s - 1];
    for (let t = 0; t < T; t++) if (ci[t] !== skip) { count[ci[t]]++; total++; }
  }
  if (!total) { if (image) return { empty: true, image, plates, meta: main.meta }; throw new Error([...parts.values()].some(f => f && [...f.objects.values()].some(o => o.beams)) ? 'Ten 3MF to kratownica z belek (beam lattice). Takich jeszcze nie rysuję.' : 'W pliku 3MF nie ma żadnej geometrii.'); }
  const pos = new Float32Array(total * 9), at = new Uint32Array(colors.length), groups = [];
  for (let c = 0, s = 0; c < colors.length; c++) { at[c] = s * 9; if (count[c]) groups.push({ color: colors[c], start: s * 3, count: count[c] * 3 }); s += count[c]; }
  for (const n of inst) {
    const V = n.o.v.a, T = n.o.t.a, k = main.unit, nv = n.o.v.n / 3, m = n.m, box = items[n.item].box;
    const flip = m[0] * (m[4] * m[8] - m[5] * m[7]) - m[1] * (m[3] * m[8] - m[5] * m[6]) + m[2] * (m[3] * m[7] - m[4] * m[6]) < 0;
    for (let t = 0, N = n.ci.length; t < N; t++) {
      const c = n.ci[t]; if (c === skip) continue;
      let w = at[c];
      for (let j = 0; j < 3; j++) {
        let q = T[t * 3 + (flip ? 2 - j : j)]; if (q >= nv) q = 0;
        const x = V[q * 3], y = V[q * 3 + 1], z = V[q * 3 + 2];
        for (let d = 0; d < 3; d++) {
          const p = (x * m[d] + y * m[3 + d] + z * m[6 + d] + m[9 + d]) * k;
          pos[w++] = p;
          if (p < box[d]) box[d] = p; if (p > box[3 + d]) box[3 + d] = p;
        }
      }
      at[c] = w;
    }
  }
  const objects = items.filter(i => i.box[0] !== Infinity).map(i => ({ name: i.name, size: [0, 1, 2].map(d => i.box[3 + d] - i.box[d]) }));
  return { positions: pos, groups, objects, plates, meta: main.meta, image };
}

/* ---------- wspólne ---------- */
export function measure(p) {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  let vol = 0, area = 0;
  for (let i = 0; i < p.length; i += 9) {
    for (let j = 0; j < 9; j++) {
      const v = p[i + j], d = j % 3;
      if (v < min[d]) min[d] = v; if (v > max[d]) max[d] = v;
    }
  }
  const cx = min[0], cy = min[1], cz = min[2]; // liczone od rogu, żeby nie gubić dokładności
  for (let i = 0; i < p.length; i += 9) {
    const ax = p[i] - cx, ay = p[i + 1] - cy, az = p[i + 2] - cz, bx = p[i + 3] - cx, by = p[i + 4] - cy, bz = p[i + 5] - cz, dx = p[i + 6] - cx, dy = p[i + 7] - cy, dz = p[i + 8] - cz;
    vol += ax * (by * dz - bz * dy) + ay * (bz * dx - bx * dz) + az * (bx * dy - by * dx);
    const ux = bx - ax, uy = by - ay, uz = bz - az, wx = dx - ax, wy = dy - ay, wz = dz - az;
    area += Math.hypot(uy * wz - uz * wy, uz * wx - ux * wz, ux * wy - uy * wx);
  }
  return { min, max, size: max.map((v, i) => v - min[i]), volume: Math.abs(vol) / 6, area: area / 2, triangles: p.length / 9 };
}
function clean(p) { // wyrzuca trójkąty z NaN/Inf
  let w = 0, bad = false;
  for (let i = 0; i < p.length; i++) if (!Number.isFinite(p[i])) { bad = true; break; }
  if (!bad) return p;
  for (let i = 0; i < p.length; i += 9) {
    let ok = true;
    for (let j = 0; j < 9; j++) if (!Number.isFinite(p[i + j])) { ok = false; break; }
    if (ok) { if (w !== i) p.copyWithin(w, i, i + 9); w += 9; }
  }
  if (!w) throw new Error('Geometria w pliku jest uszkodzona.');
  return p.slice(0, w);
}

export async function loadModel(buf, ext) {
  if (ext === 'stl') {
    const positions = clean(parseSTL(buf));
    return { positions, groups: [{ color: null, start: 0, count: positions.length / 3 }], objects: [], plates: [], meta: {}, ...measure(positions) };
  }
  const m = await parse3MF(buf);
  return m.empty ? m : { ...m, ...measure(m.positions) };
}

/* ---------- miniatura: mały rasteryzator ---------- */
export function rasterize(model, S = 320) {
  const N = S * 2, p = model.positions, z = new Float32Array(N * N).fill(-1e30), lum = new Uint8Array(N * N), own = new Uint32Array(N * N);
  const c = [.52, -.70, .49], L = Math.hypot(...c); for (let i = 0; i < 3; i++) c[i] /= L;
  const rl = Math.hypot(c[0], c[1]), r = [-c[1] / rl, c[0] / rl, 0];
  const u = [c[1] * r[2] - c[2] * r[1], c[2] * r[0] - c[0] * r[2], c[0] * r[1] - c[1] * r[0]];
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (let i = 0; i < p.length; i += 3) {
    const X = p[i] * r[0] + p[i + 1] * r[1], Y = p[i] * u[0] + p[i + 1] * u[1] + p[i + 2] * u[2];
    if (X < x0) x0 = X; if (X > x1) x1 = X; if (Y < y0) y0 = Y; if (Y > y1) y1 = Y;
  }
  const k = N * .88 / Math.max(x1 - x0, y1 - y0, 1e-6), ox = N / 2 - (x0 + x1) / 2 * k, oy = N / 2 + (y0 + y1) / 2 * k;
  const li = [.25, -.45, .86];
  const pal = model.groups.map(g => (g.color ? [1, 3, 5].map(i => parseInt(g.color.slice(i, i + 2), 16)) : null));
  const tint = model.groups.filter(g => g.color).length < 2;
  model.groups.forEach((g, gi) => {
    for (let i = g.start * 3, end = (g.start + g.count) * 3; i < end; i += 9) {
      const ax = p[i], ay = p[i + 1], az = p[i + 2], bx = p[i + 3], by = p[i + 4], bz = p[i + 5], dx = p[i + 6], dy = p[i + 7], dz = p[i + 8];
      const X1 = (ax * r[0] + ay * r[1]) * k + ox, Y1 = oy - (ax * u[0] + ay * u[1] + az * u[2]) * k, Z1 = ax * c[0] + ay * c[1] + az * c[2];
      const X2 = (bx * r[0] + by * r[1]) * k + ox, Y2 = oy - (bx * u[0] + by * u[1] + bz * u[2]) * k, Z2 = bx * c[0] + by * c[1] + bz * c[2];
      const X3 = (dx * r[0] + dy * r[1]) * k + ox, Y3 = oy - (dx * u[0] + dy * u[1] + dz * u[2]) * k, Z3 = dx * c[0] + dy * c[1] + dz * c[2];
      const A = (X2 - X1) * (Y3 - Y1) - (X3 - X1) * (Y2 - Y1);
      if (!A) continue;
      const mx0 = Math.max(0, Math.ceil(Math.min(X1, X2, X3) - .5)), mx1 = Math.min(N - 1, Math.floor(Math.max(X1, X2, X3) - .5));
      const my0 = Math.max(0, Math.ceil(Math.min(Y1, Y2, Y3) - .5)), my1 = Math.min(N - 1, Math.floor(Math.max(Y1, Y2, Y3) - .5));
      if (mx0 > mx1 || my0 > my1) continue;
      let nx = (by - ay) * (dz - az) - (bz - az) * (dy - ay), ny = (bz - az) * (dx - ax) - (bx - ax) * (dz - az), nz = (bx - ax) * (dy - ay) - (by - ay) * (dx - ax);
      const nl = Math.hypot(nx, ny, nz) || 1, f = (nx * c[0] + ny * c[1] + nz * c[2] < 0 ? -1 : 1) / nl; nx *= f; ny *= f; nz *= f;
      const sh = 255 * Math.min(1, .34 + .16 * (nx * c[0] + ny * c[1] + nz * c[2]) + .56 * Math.max(0, nx * li[0] + ny * li[1] + nz * li[2]));
      for (let y = my0; y <= my1; y++) for (let x = mx0; x <= mx1; x++) {
        const px = x + .5, py = y + .5;
        const w2 = ((px - X1) * (Y3 - Y1) - (X3 - X1) * (py - Y1)) / A, w3 = ((X2 - X1) * (py - Y1) - (px - X1) * (Y2 - Y1)) / A, w1 = 1 - w2 - w3;
        if (w1 < -1e-5 || w2 < -1e-5 || w3 < -1e-5) continue;
        const Z = w1 * Z1 + w2 * Z2 + w3 * Z3, q = y * N + x;
        if (Z > z[q]) { z[q] = Z; lum[q] = sh; own[q] = gi + 1; }
      }
    }
  });
  // delikatna kreska tam, gdzie głębia skacze
  const gap = N * .02 / k, out = new Uint8ClampedArray(S * S * 4);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    let R = 0, G = 0, B = 0, a = 0;
    for (let s = 0; s < 4; s++) {
      const X = x * 2 + (s & 1), Y = y * 2 + (s >> 1), q = Y * N + X;
      if (!own[q]) continue;
      let l = lum[q];
      if ((X + 1 < N && own[q + 1] && z[q + 1] - z[q] > gap) || (Y + 1 < N && own[q + N] && z[q + N] - z[q] > gap) || (X && own[q - 1] && z[q - 1] - z[q] > gap) || (Y && own[q - N] && z[q - N] - z[q] > gap)) l *= .72;
      const col = tint ? null : pal[own[q] - 1];
      if (col) { R += col[0] * l / 255; G += col[1] * l / 255; B += col[2] * l / 255; } else { R += l; G += l; B += l; }
      a++;
    }
    if (a) { const o = (y * S + x) * 4; out[o] = R / a; out[o + 1] = G / a; out[o + 2] = B / a; out[o + 3] = a * 63.75; }
  }
  return { pixels: out, size: S, tint };
}

export async function makeThumb(buf, ext, S) {
  if (ext === '3mf') { try { const im = await embeddedImage(readZip(buf)); if (im) return { image: im, tint: false }; } catch { /* rysujemy sami */ } }
  const m = await loadModel(buf, ext);
  return m.empty ? { image: m.image, tint: false } : rasterize(m, S);
}
