import { Viewer } from './viewer.js';
import { readZip } from './engine.js';
import { randomSample } from './samples.js';

const $ = id => document.getElementById(id), root = document.documentElement, body = document.body;
const desktop = root.hasAttribute('data-desktop');
const EXT = ['stl', '3mf', 'svg'];
const extOf = n => (n.match(/\.([a-z0-9]+)$/i)?.[1] || '').toLowerCase();
const fmt = (v, d = 1) => v.toLocaleString('pl-PL', { maximumFractionDigits: d });
const bytes = n => (n < 1024 ? n + ' B' : n < 1048576 ? fmt(n / 1024, 0) + ' KB' : n < 1073741824 ? fmt(n / 1048576) + ' MB' : fmt(n / 1073741824, 2) + ' GB');
const plural = (n, a, b, c) => n.toLocaleString('pl-PL') + ' ' + (n === 1 ? a : n % 10 > 1 && n % 10 < 5 && (n % 100 < 12 || n % 100 > 14) ? b : c);
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
const svg = d => { const t = document.createElement('template'); t.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>`; return t.content.firstChild; };
let toastT;
const toast = (t, ms = 4500) => { $('toast').textContent = t; $('toast').hidden = false; clearTimeout(toastT); toastT = setTimeout(() => ($('toast').hidden = true), ms); };
const ask = (text, yes = 'Usuń') => new Promise(ok => { const d = $('ask'); d.querySelector('p').textContent = text; d.querySelector('.danger').textContent = yes; d.returnValue = ''; d.onclose = () => ok(d.returnValue === 'yes'); d.showModal(); });

/* ---------- skąd biorą się pliki ---------- */
const api = async (path, opt) => {
  const r = await fetch('api/' + path, opt);
  if (!r.ok) throw new Error((await r.text()).trim() || 'Coś poszło nie tak.');
  return r;
};
const q = o => new URLSearchParams(o).toString();

function deskStore() {
  return {
    init: async () => (await api('init')).json(),
    list: async (dir, sub) => (await api('list?' + q({ dir, sub: sub ? 1 : 0 }))).json(),
    src: f => new URL('api/file?' + q({ path: f.path, t: f.time }), location.href).href,
    thumb: async f => { const r = await fetch('api/thumb?' + q({ path: f.path })); return r.status === 200 ? { blob: await r.blob(), tint: r.headers.get('X-Tint') === '1' } : null; },
    saveThumb: (f, blob, tint) => fetch('api/thumb?' + q({ path: f.path, tint: tint ? 1 : 0 }), { method: 'PUT', body: blob }).catch(() => {}),
    prefs: p => fetch('api/prefs', { method: 'POST', body: JSON.stringify(p) }).catch(() => {}),
    act: (what, f) => api('do', { method: 'POST', body: JSON.stringify({ what, path: f.path }) }),
  };
}

function webStore() {
  let db = null; const mem = new Map(); // mem: gdy przeglądarka nie daje zapisywać
  const tx = (stores, mode, fn) => new Promise((ok, no) => {
    const t = db.transaction(stores, mode); let out;
    fn(t, r => (out = r)); t.oncomplete = () => ok(out); t.onerror = t.onabort = () => no(t.error || new Error('Brak miejsca.'));
  });
  return {
    async init() {
      try {
        db = await new Promise((ok, no) => {
          const r = indexedDB.open('zerknij', 1); // stara nazwa apki, zostaje, żeby nie zgubić zapisanych plików
          r.onupgradeneeded = () => { r.result.createObjectStore('meta', { keyPath: 'id' }); r.result.createObjectStore('data'); };
          r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); r.onblocked = () => no(new Error('blocked'));
          setTimeout(() => no(new Error('timeout')), 6000);
        });
      } catch { db = null; }
      let prefs = {};
      try { prefs = JSON.parse(localStorage.getItem('zerknij') || '{}'); } catch { /* bez zapisanych ustawień */ }
      return { prefs };
    },
    get lasting() { return !!db; },
    async list() {
      const files = db ? await tx(['meta'], 'readonly', (t, set) => { t.objectStore('meta').getAll().onsuccess = e => set(e.target.result); }) : [...mem.values()].map(x => x.meta);
      return { files, folders: [] };
    },
    async src(f) {
      if (!db || mem.has(f.id)) return mem.get(f.id).data.slice(0);
      return tx(['data'], 'readonly', (t, set) => { t.objectStore('data').get(f.id).onsuccess = e => set(e.target.result); });
    },
    async add(name, data) {
      const meta = { id: name.toLowerCase() + '|' + data.byteLength, name, size: data.byteLength, time: Date.now(), ext: extOf(name) };
      if (db) await tx(['meta', 'data'], 'readwrite', t => { t.objectStore('meta').put(meta); t.objectStore('data').put(data, meta.id); });
      else mem.set(meta.id, { meta, data });
      return meta;
    },
    async del(ids) {
      if (db) await tx(['meta', 'data'], 'readwrite', t => ids.forEach(i => { t.objectStore('meta').delete(i); t.objectStore('data').delete(i); }));
      ids.forEach(i => mem.delete(i));
    },
    thumb: async f => (f.thumb ? { blob: new Blob([f.thumb], { type: 'image/png' }), tint: f.tint } : null),
    async saveThumb(f, blob, tint) {
      f.thumb = await blob.arrayBuffer(); f.tint = tint;
      if (db) await tx(['meta'], 'readwrite', t => { const s = t.objectStore('meta'); s.get(f.id).onsuccess = e => { if (e.target.result) s.put({ ...e.target.result, thumb: f.thumb, tint }); }; }).catch(() => {});
    },
    prefs: p => { try { localStorage.setItem('zerknij', JSON.stringify(p)); } catch { /* trudno */ } },
  };
}
const store = desktop ? deskStore() : webStore();

/* ---------- robotnicy: czytanie plików poza głównym wątkiem ---------- */
class Crew {
  constructor(n) { this.free = []; this.wait = []; this.jobs = new Map(); this.id = 0; for (let i = 0; i < n; i++) this.free.push(null); }
  spawn() {
    const w = new Worker(new URL('worker.js', import.meta.url), { type: 'module' });
    w.onmessage = ({ data }) => { const j = this.jobs.get(data.id); this.jobs.delete(data.id); if (!j) return; this.free.push(w); data.err ? j.no(new Error(data.err)) : j.ok(data.out); this.next(); };
    w.onerror = () => { for (const [id, j] of this.jobs) if (j.w === w) { this.jobs.delete(id); this.free.push(null); j.no(new Error('Nie udało się wczytać tego pliku. Może być za duży na pamięć urządzenia.')); } w.terminate(); this.next(); };
    return w;
  }
  run(op, getSrc, ext, alive = () => true) { return new Promise((ok, no) => { this.wait.push({ op, getSrc, ext, ok, no, alive }); this.next(); }); }
  async next() {
    if (!this.free.length || !this.wait.length) return;
    const j = this.wait.pop(); // najnowsze zlecenie ma pierwszeństwo
    if (!j.alive()) { j.no(null); return this.next(); }
    const w = this.free.pop() || this.spawn(); j.w = w;
    const id = ++this.id; this.jobs.set(id, j);
    try { const src = await j.getSrc(); w.postMessage({ id, op: j.op, src, ext: j.ext }, src instanceof ArrayBuffer ? [src] : []); }
    catch (e) { this.jobs.delete(id); this.free.push(w); j.no(e); }
    this.next();
  }
}
const cores = navigator.hardwareConcurrency || 2;
const painters = new Crew(desktop ? Math.max(1, Math.min(4, cores - 2)) : 1), loader = new Crew(1);

/* ---------- stan ---------- */
const SPOOLS = [['Czarny', '#44474D'], ['Szary', '#9AA1A6'], ['Biały', '#F1F1ED'], ['Czerwony', '#D2342B'], ['Pomarańczowy', '#FF6B2B'], ['Żółty', '#F5C518'], ['Zielony', '#2F9E57'], ['Turkusowy', '#18A7A7'], ['Niebieski', '#2B5BD7'], ['Fioletowy', '#7A4BC8'], ['Różowy', '#E86A9A']];
const prefs = { color: '#FF6B2B', look: 'dark', v: 2, sort: 'name', type: '', sub: false, dir: '', pins: [], details: false };
const save = () => store.prefs(prefs);
let files = [], folders = [], shown = [], current = null, parent = null, more = false, model = null, places = [], drives = [], token = 0;
const viewer = new Viewer($('stage'));

/* ---------- lista ---------- */
const urls = new Map(); // miniatury w pamięci: id → {url, tint}
const seen = new IntersectionObserver(es => { for (const e of es) if (e.isIntersecting) { seen.unobserve(e.target); fillThumb(e.target.f, e.target.pic); } }, { root: $('scroll'), rootMargin: '300px' });

function putThumb(pic, t) {
  pic.replaceChildren(el('img', { src: t.url, alt: '', decoding: 'async' }));
  if (t.tint) { pic.style.setProperty('--m', `url("${t.url}")`); pic.append(el('i')); }
}
async function fillThumb(f, pic) {
  try {
    let t = urls.get(f.id);
    if (!t) {
      if (f.ext === 'svg') { const s = await store.src(f); t = { url: typeof s === 'string' ? s : URL.createObjectURL(new Blob([s], { type: 'image/svg+xml' })) }; }
      else {
        let r = await store.thumb(f);
        if (!r) {
          if (f.size > (desktop ? 600e6 : 200e6)) { pic.replaceChildren(el('b', { textContent: 'Za duży na miniaturę' })); return; }
          const o = await painters.run('thumb', () => store.src(f), f.ext, () => pic.isConnected);
          r = o.image ? { blob: o.image, tint: false } : { blob: await toPng(o), tint: o.tint };
          store.saveThumb(f, r.blob, r.tint);
        }
        t = { url: URL.createObjectURL(r.blob), tint: r.tint };
      }
      urls.set(f.id, t);
    }
    putThumb(pic, t);
  } catch (e) { if (e) pic.replaceChildren(el('b', { textContent: 'Nie da się odczytać' })); else if (pic.isConnected) seen.observe(pic.closest('.card')); }
}
function toPng({ pixels, size }) {
  const c = el('canvas', { width: size, height: size });
  c.getContext('2d').putImageData(new ImageData(pixels, size, size), 0, 0);
  return new Promise(ok => c.toBlob(ok, 'image/png'));
}

function render() {
  const s = $('search').value.trim().toLowerCase().split(/\s+/).filter(Boolean);
  shown = files.filter(f => (!prefs.type || f.ext === prefs.type) && s.every(w => f.name.toLowerCase().includes(w)));
  const by = { name: (a, b) => a.name.localeCompare(b.name, 'pl', { numeric: true }), time: (a, b) => b.time - a.time, size: (a, b) => b.size - a.size }[prefs.sort];
  shown.sort(by);
  seen.disconnect();
  $('grid').replaceChildren(...shown.map(f => {
    const pic = el('span', { className: 'pic ' + f.ext }), b = el('button', { title: f.path || f.name }, pic, el('strong', { textContent: f.name.replace(/([_-])/g, '$1\u200b').replace(/\.(\w+)$/, '\u200b.$1') }), el('small', { textContent: bytes(f.size) }));
    b.setAttribute('role', 'option'); b.setAttribute('aria-selected', String(f.id === current?.id));
    b.onclick = () => open(f);
    b.ondblclick = () => setBig(true);
    const c = el('div', { className: 'card' }, b); c.f = f; c.pic = pic;
    if (!desktop) { const d = el('button', { className: 'del', title: 'Usuń z listy' }, svg('M6 6l12 12M18 6L6 18')); d.setAttribute('aria-label', 'Usuń ' + f.name); d.onclick = () => remove(f); c.append(d); }
    const t = urls.get(f.id); if (t) putThumb(pic, t); else seen.observe(c);
    return c;
  }));
  $('folders').replaceChildren(...(s.length ? [] : folders).map(d => { const b = el('button', { title: d.path }, svg('M3 6h6l2 3h10v10H3z'), d.name); b.onclick = () => go(d.path); return b; }));
  for (const b of $('types').children) b.setAttribute('aria-pressed', String(b.dataset.t === prefs.type));
  empty(s.length || prefs.type);
  foot();
}
// program na Windows: automat od strony buduje go i kładzie obok niej
const EXE = 'https://banimun.github.io/MeshPeek/MeshPeek.exe';
const getExe = text => el('a', { className: 'get', href: EXE, target: '_blank', rel: 'noopener', textContent: text });
const onWindows = /Windows/.test(navigator.userAgent);
function empty(filtered) {
  const e = $('empty'); e.hidden = shown.length > 0 || (folders.length > 0 && !files.length && !filtered);
  if (e.hidden) return;
  if (files.length) e.replaceChildren(el('h2', { textContent: 'Nic nie pasuje' }), el('p', { textContent: 'Zmień szukane słowo albo rodzaj pliku.' }));
  else if (desktop) e.replaceChildren(el('h2', { textContent: 'Tu nie ma plików STL, 3MF ani SVG' }), el('p', { textContent: prefs.sub ? 'Wybierz inny folder po lewej.' : 'Wybierz inny folder albo zaznacz „z podfolderami”.' }));
  else {
    const l = el('label', { className: 'primary', htmlFor: 'pick', textContent: 'Wybierz pliki' }), b = el('button', { textContent: 'Pokaż przykład' });
    b.onclick = () => sample(true);
    e.replaceChildren(el('h2', { textContent: 'Wrzuć pliki STL, 3MF albo SVG' }), el('p', { textContent: 'Może być też ZIP z modelami. Pliki zostają w tej przeglądarce i nigdzie nie są wysyłane.' }), l, ' ', b,
      el('p', { className: 'win' }, 'Masz Windows 11? ', getExe('Pobierz program (.exe)'), el('br'), 'Gdy Windows ostrzeże, kliknij „Więcej informacji”, potem „Uruchom mimo to”.'));
  }
}
function foot() {
  const sum = files.reduce((s, f) => s + f.size, 0), t = plural(shown.length, 'plik', 'pliki', 'plików') + (shown.length !== files.length ? ` z ${files.length}` : '');
  const kids = [el('span', { textContent: more ? `Pokazuję pierwsze ${files.length.toLocaleString('pl-PL')} plików. Wejdź głębiej, żeby zobaczyć resztę.` : files.length ? `${t}, ${bytes(sum)}` : '' })];
  if (!desktop && files.length) {
    if (!store.lasting) kids[0].textContent += '. Ta przeglądarka nie pozwala ich zapisać, znikną po zamknięciu.';
    const b = el('button', { textContent: 'Usuń wszystkie' }); b.onclick = removeAll; if (onWindows) kids.push(getExe('Pobierz na Windows')); kids.push(b);
  }
  if (!desktop && !files.length) kids.push(document.querySelector('.places .by').cloneNode(true));
  $('foot').replaceChildren(...kids);
}

/* ---------- otwieranie ---------- */
function mark() { for (const c of $('grid').children) c.firstChild.setAttribute('aria-selected', String(c.f.id === current?.id)); }
// ile miejsca zabierają paski i szczegóły: góra, dół, prawa strona
function pad() {
  const b = $('bottom').offsetHeight, d = $('details'), side = d.offsetWidth && $('stage').clientWidth >= 640;
  $('stage').style.setProperty('--bh', b + 'px');
  viewer.pad = [document.querySelector('.top').offsetHeight, b + (side ? 0 : d.offsetHeight), side ? d.offsetWidth : 0];
}
async function open(f, move = true) {
  const me = ++token;
  current = f; model = null; mark();
  if (move) body.classList.add('open');
  viewer.clear();
  $('name').textContent = f.name; $('dims').textContent = ''; $('msg').textContent = '';
  document.title = f.name + ' – MeshPeek';
  const wait = setTimeout(() => me === token && ($('msg').textContent = `Wczytuję ${bytes(f.size)}…`), 250);
  try {
    if (f.ext === 'svg') await openSvg(f, me);
    else {
      const m = f.model || await loader.run('model', () => f.data ? f.data.slice(0) : store.src(f), f.ext, () => me === token);
      if (me !== token) return;
      if (m.empty) {
        const url = URL.createObjectURL(m.image), im = new Image(); im.src = url; await im.decode();
        if (me !== token) return;
        $('dims').textContent = 'Plik pocięty, bez modelu. To obrazek ze slicera.';
        ready(m, f); viewer.showFlat(url, im.naturalWidth, im.naturalHeight);
      } else {
        $('dims').textContent = m.size.map(v => fmt(v, v < 10 ? 2 : 1)).join(' × ') + ' mm';
        viewer.host.dataset.mode = '3d'; ready(m, f); viewer.showModel(m); syncTools();
      }
    }
    $('msg').textContent = '';
  } catch (e) { if (e && me === token) { viewer.clear(); $('msg').textContent = e.message; } }
  finally { clearTimeout(wait); }
}
function ready(m, f) { model = m; $('next').hidden = !f.sample; details(m, f); pad(); }

const MM = { mm: 1, cm: 10, in: 25.4, pt: 25.4 / 72, pc: 25.4 / 6, px: 25.4 / 96, '': 25.4 / 96, q: .25, m: 1000 };
async function openSvg(f, me) {
  const src = f.data || await store.src(f);
  const text = typeof src === 'string' ? await (await fetch(src)).text() : new TextDecoder().decode(src);
  if (me !== token) return;
  const doc = new DOMParser().parseFromString(text, 'image/svg+xml'), s = doc.documentElement;
  if (s.localName !== 'svg') throw new Error('Ten plik SVG jest uszkodzony.');
  const len = a => { const m = (s.getAttribute(a) || '').trim().match(/^([\d.]+(?:e[+-]?\d+)?)\s*([a-z%]*)$/i); return m && m[2] !== '%' && +m[1] > 0 ? +m[1] * (MM[m[2].toLowerCase()] || MM.px) : 0; };
  const vb = (s.getAttribute('viewBox') || '').trim().split(/[\s,]+/).map(Number), ok = vb.length === 4 && vb[2] > 0 && vb[3] > 0;
  let w = len('width'), h = len('height');
  if (!w && !h) { w = ok ? vb[2] * MM.px : 100; h = ok ? vb[3] * MM.px : 100; }
  else if (!w) w = ok ? h * vb[2] / vb[3] : h; else if (!h) h = ok ? w * vb[3] / vb[2] : w;
  const count = sel => s.querySelectorAll(sel).length;
  const m = { svg: true, w, h, shapes: count('path,rect,circle,ellipse,line,polyline,polygon'), texts: count('text'), images: count('image'), sized: !!(len('width') || len('height')) };
  $('dims').textContent = `${fmt(w)} × ${fmt(h)} mm`;
  let url = typeof src === 'string' ? src : URL.createObjectURL(new Blob([src], { type: 'image/svg+xml' }));
  viewer.host.dataset.mode = 'flat'; ready(m, f); viewer.showFlat(url, w, h); syncTools();
}

function details(m, f) {
  const rows = [];
  const add = (k, ...v) => rows.push(el('dt', { textContent: k }), el('dd', {}, ...v));
  const time = s => (s >= 3600 ? Math.floor(s / 3600) + ' h ' : '') + Math.round(s % 3600 / 60) + ' min';
  if (m.svg) {
    add('Kształty', fmt(m.shapes, 0));
    if (m.texts) add('Tekst', `${plural(m.texts, 'napis', 'napisy', 'napisów')} jako tekst. Slicer może ich nie pokazać, zamień je na krzywe.`);
    if (m.images) add('Obrazki', `${plural(m.images, 'wklejona bitmapa', 'wklejone bitmapy', 'wklejonych bitmap')}, z tego bryły nie zrobisz`);
    if (!m.sized) add('Rozmiar', 'Plik nie podaje jednostek, liczę 96 px na cal');
  } else {
    const meta = m.meta || {};
    if (meta.Title && meta.Title !== f.name) add('Tytuł', meta.Title);
    if (meta.Designer) add('Autor', meta.Designer);
    (m.plates || []).forEach((p, i) => {
      add(m.plates.length > 1 ? `Płyta ${i + 1}` : 'Po pocięciu', [p.seconds && time(p.seconds), p.grams && fmt(p.grams) + ' g'].filter(Boolean).join(', '),
        ...p.filaments.flatMap(x => [el('br'), Object.assign(el('span', { className: 'dot' }), { style: `background:${x.color || '#888'}` }), `${x.type || 'filament'} ${fmt(x.grams)} g`]));
    });
    if (m.triangles) {
      add('Objętość', fmt(m.volume / 1000, m.volume < 10000 ? 2 : 1) + ' cm³');
      add('Pełny wydruk', `ok. ${fmt(m.volume / 1000 * 1.24, m.volume < 10000 ? 1 : 0)} g z PLA (100% wypełnienia)`);
      add('Trójkąty', fmt(m.triangles, 0));
      if (m.objects.length > 1) add('Obiekty', plural(m.objects.length, 'obiekt', 'obiekty', 'obiektów'),
        ...m.objects.slice(0, 40).flatMap(o => [el('br'), `${o.name || 'bez nazwy'}: ${o.size.map(v => fmt(v)).join(' × ')} mm`]), ...(m.objects.length > 40 ? [el('br'), `i jeszcze ${m.objects.length - 40}`] : []));
    }
    if (meta.Application) add('Zapisany w', meta.Application);
  }
  if (!f.sample) add('Plik', [f.ext.toUpperCase(), bytes(f.size), f.time && desktop && new Date(f.time).toLocaleDateString('pl-PL')].filter(Boolean).join(', '));
  const box = $('details'); box.replaceChildren(el('dl', {}, ...rows));
  if (f.path) {
    const act = (t, fn) => { const b = el('button', { textContent: t }); b.onclick = () => Promise.resolve(fn()).catch(e => toast(e.message)); return b; };
    box.append(el('div', { className: 'acts' }, act('Otwórz', () => store.act('open', f)), act('Otwórz za pomocą…', () => store.act('openwith', f)), act('Pokaż w folderze', () => store.act('reveal', f)),
      act('Kopiuj ścieżkę', async () => { await navigator.clipboard.writeText(f.path); toast('Ścieżka skopiowana'); })));
  }
}

/* ---------- narzędzia podglądu ---------- */
function syncTools() {
  $('info').setAttribute('aria-expanded', String(!$('details').hidden)); $('info').setAttribute('aria-pressed', String(!$('details').hidden));
  $('spin').setAttribute('aria-pressed', String(viewer.spin)); $('wire').setAttribute('aria-pressed', String(viewer.wire));
  $('wire').hidden = !!model && !model.svg && !viewer.canWire();
  const fileOn = viewer.multi && viewer.useFile;
  $('spools').querySelector('.file').hidden = !viewer.multi;
  for (const b of $('spools').children) b.setAttribute('aria-checked', String(b.classList.contains('file') ? fileOn : !fileOn && b.dataset.c === prefs.color));
}
const file = el('button', { className: 'file', textContent: 'Kolory z pliku', hidden: true }); file.setAttribute('role', 'radio');
file.onclick = () => { viewer.setFileColors(true); syncTools(); };
$('spools').append(file, ...SPOOLS.map(([n, c]) => { const b = el('button', { title: n }); b.dataset.c = c; b.style.setProperty('--c', c); b.setAttribute('role', 'radio'); b.setAttribute('aria-label', n); b.onclick = () => { viewer.setFileColors(false); setColor(c); save(); }; return b; }));
function setColor(c) { prefs.color = c; root.style.setProperty('--f', c); viewer.setColor(c); syncTools(); }
$('views').onclick = e => { const v = e.target.dataset?.v; if (v) { pad(); viewer.view(v); } };
$('fit').onclick = () => viewer.fitFlat();
$('next').onclick = () => sample(true);
$('spin').onclick = () => { viewer.setSpin(!viewer.spin); syncTools(); };
$('wire').onclick = () => { viewer.setWire(!viewer.wire); syncTools(); };
$('info').onclick = () => { prefs.details = $('details').hidden; $('details').hidden = !prefs.details; save(); syncTools(); pad(); viewer.refit(); };
// po kliknięciu myszą spacja ma powiększać podgląd, a nie wciskać ostatni przycisk
$('stage').addEventListener('click', e => { if (e.detail) document.activeElement?.blur(); });
$('back').onclick = () => { body.classList.remove('open'); setBig(false); };
$('max').onclick = () => setBig(!body.classList.contains('big'));
function setBig(v) { if (v && !current) return; body.classList.toggle('big', v); }

addEventListener('resize', () => current && pad());
addEventListener('keydown', e => {
  if (e.target.matches('input:not([type=checkbox]),select') || $('ask').open) { if (e.key === 'Escape') e.target.blur(); return; }
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.key === ' ') {
    if (e.target.matches('button:focus-visible,label,summary') && !e.target.closest('#grid')) return;
    e.preventDefault(); if (!e.repeat) setBig(!body.classList.contains('big'));
    return;
  }
  if (e.key === 'Escape') { if (body.classList.contains('big')) setBig(false); else body.classList.remove('open'); return; }
  const dir = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: 'd', ArrowUp: 'u', Home: 'h', End: 'e' }[e.key];
  if (!dir || !shown.length) return;
  e.preventDefault();
  const g = $('grid'), cols = body.classList.contains('big') ? 1 : getComputedStyle(g).gridTemplateColumns.split(' ').length;
  const i = shown.findIndex(f => f.id === current?.id);
  let n = i < 0 ? 0 : dir === 'h' ? 0 : dir === 'e' ? shown.length - 1 : i + (dir === 'd' ? cols : dir === 'u' ? -cols : dir);
  n = Math.max(0, Math.min(shown.length - 1, n));
  if (n === i) return;
  const c = g.children[n]; c.scrollIntoView({ block: 'nearest' }); c.firstChild.focus({ preventScroll: true });
  clearTimeout(open.t); current = shown[n]; mark(); open.t = setTimeout(() => open(shown[n]), 90);
}, true);

/* ---------- jasny i ciemny wygląd ---------- */
function look() {
  const light = prefs.look === 'light';
  root.dataset.look = light ? 'light' : 'dark';
  for (const b of document.querySelectorAll('.look')) b.textContent = light ? 'Ciemny' : 'Jasny';
}
for (const b of document.querySelectorAll('.look')) b.onclick = () => { prefs.look = prefs.look === 'light' ? 'dark' : 'light'; look(); save(); };
if (desktop) document.querySelector('.places .by').onclick = e => { e.preventDefault(); store.act('site', { path: '' }); };

/* ---------- filtry ---------- */
$('search').oninput = render;
$('types').onclick = e => { if (e.target.dataset.t !== undefined) { prefs.type = e.target.dataset.t; save(); render(); } };
$('sort').onchange = e => { prefs.sort = e.target.value; save(); render(); };
$('sub').onchange = e => { prefs.sub = e.target.checked; save(); go(prefs.dir); };

/* ---------- Windows: foldery ---------- */
let going = 0;
async function go(dir, quiet = false) {
  const me = ++going;
  const slow = setTimeout(() => ($('foot').textContent = 'Przeglądam folder…'), 300);
  try {
    const r = await store.list(dir, prefs.sub);
    if (me !== going) return;
    clearTimeout(slow);
    const next = r.files.map(f => ({ ...f, id: f.path + '|' + f.time + '|' + f.size, ext: extOf(f.name) }));
    const same = quiet && next.length === files.length && next.every((f, i) => f.id === filesRaw[i]?.id) && r.folders.length === folders.length;
    if (same) return foot();
    if (!quiet) { $('search').value = ''; $('scroll').scrollTop = 0; }
    filesRaw = next; files = [...next]; folders = r.folders; parent = r.parent; more = r.more;
    if (prefs.dir !== r.dir) { prefs.dir = r.dir; save(); }
    $('path').value = r.dir; $('up').disabled = !parent;
    drawPlaces(); render();
  } catch (e) { clearTimeout(slow); if (!quiet) { toast(e.message); $('path').value = prefs.dir; foot(); } }
}
let filesRaw = [];
function drawPlaces() {
  const list = (title, arr) => (arr.length ? [el('h2', { textContent: title }), ...arr.map(p => { const b = el('button', { textContent: p.name, title: p.path }); b.setAttribute('aria-current', String(p.path.toLowerCase() === prefs.dir.toLowerCase())); b.onclick = () => go(p.path); return b; })] : []);
  const pins = prefs.pins.map(p => ({ path: p, name: p.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || p }));
  $('places').replaceChildren(...list('Przypięte', pins), ...list('Miejsca', places), ...list('Dyski', drives));
  const on = prefs.pins.includes(prefs.dir), t = on ? 'Odepnij ten folder' : 'Przypnij ten folder';
  $('pin').setAttribute('aria-pressed', String(on)); $('pin').title = t; $('pin').setAttribute('aria-label', t);
}
$('up').onclick = () => parent && go(parent);
$('path').onkeydown = e => { if (e.key === 'Enter') { go(e.target.value.trim().replace(/^"|"$/g, '')); e.target.blur(); } };
$('path').onfocus = e => e.target.select();
$('pin').onclick = () => { prefs.pins = prefs.pins.includes(prefs.dir) ? prefs.pins.filter(p => p !== prefs.dir) : [...prefs.pins, prefs.dir]; save(); drawPlaces(); };
if (desktop) addEventListener('focus', () => prefs.dir && !prefs.sub && go(prefs.dir, true));

/* ---------- przeglądarka: wrzucanie plików ---------- */
async function take(list) {
  const got = [], bad = [];
  for (const f of list) {
    try {
      const x = extOf(f.name);
      if (EXT.includes(x)) got.push([f.name, await f.arrayBuffer()]);
      else if (x === 'zip') {
        const z = readZip(await f.arrayBuffer()), inside = z.names.filter(n => EXT.includes(extOf(n)) && !/(^|\/)(__MACOSX|\.)/.test(n));
        for (const n of inside) got.push([n.split('/').pop(), (await z.bytes(n)).buffer]);
        if (!inside.length) bad.push(`${f.name}: w środku nie ma STL, 3MF ani SVG`);
      } else bad.push(`${f.name}: to nie jest STL, 3MF, SVG ani ZIP`);
    } catch (e) { bad.push(`${f.name}: ${e.message}`); }
  }
  if (desktop) { // upuszczony plik tylko oglądamy
    if (got[0]) open({ id: 'drop' + Date.now(), name: got[0][0], ext: extOf(got[0][0]), size: got[0][1].byteLength, data: got[0][1] });
  } else if (got.length) {
    let last;
    for (const [n, d] of got) {
      try { const size = d.byteLength; last = await store.add(n, d); if (!size) bad.push(`${n}: plik jest pusty`); }
      catch { bad.push(`${n}: zabrakło miejsca w pamięci przeglądarki`); }
    }
    navigator.storage?.persist?.().catch(() => {});
    await reload();
    if (last && (got.length === 1 || !current || current.sample)) open(files.find(f => f.id === last.id), got.length === 1);
  }
  if (bad.length) toast(bad.slice(0, 3).join('. ') + (bad.length > 3 ? ` i jeszcze ${bad.length - 3}` : ''), 8000);
}
async function reload() { files = (await store.list()).files; render(); }
async function remove(f) {
  if (!await ask(`Usunąć „${f.name}” z tej przeglądarki?`)) return;
  await store.del([f.id]); drop(f.id); await reload();
  if (current?.id === f.id) close();
}
async function removeAll() {
  if (!await ask(`Usunąć ${plural(files.length, 'plik', 'pliki', 'plików')} z tej przeglądarki?`)) return;
  await store.del(files.map(f => f.id)); files.forEach(f => drop(f.id)); await reload(); close();
}
const drop = id => { const t = urls.get(id); if (t) { URL.revokeObjectURL(t.url); urls.delete(id); } };
function close() { token++; current = null; model = null; body.classList.remove('open', 'big'); idle(); }
$('pick').onchange = async e => { const l = [...e.target.files]; e.target.value = ''; await take(l); };
let depth = 0;
const hasFiles = e => [...(e.dataTransfer?.types || [])].includes('Files');
addEventListener('dragenter', e => { if (hasFiles(e)) { e.preventDefault(); depth++; $('drop').hidden = false; } });
addEventListener('dragover', e => { if (hasFiles(e)) e.preventDefault(); });
addEventListener('dragleave', e => { if (hasFiles(e) && --depth <= 0) { depth = 0; $('drop').hidden = true; } });
addEventListener('drop', e => { if (!hasFiles(e)) return; e.preventDefault(); depth = 0; $('drop').hidden = true; take([...e.dataTransfer.files]); });

// losowy przykład po kliknięciu
function sample(move) { open(randomSample(), move); }
// nic nie jest wybrane: podpowiedź zamiast modelu
function idle() {
  viewer.clear(); $('name').textContent = $('dims').textContent = ''; document.title = 'MeshPeek';
  if (!desktop) { $('msg').textContent = files.length ? 'Kliknij plik, żeby na niego zerknąć.' : 'Tu pojawi się podgląd.'; return; }
  const b = el('button', { textContent: 'Pokaż przykład' }); b.onclick = () => sample(true);
  $('msg').replaceChildren(el('span', { textContent: 'Kliknij plik, żeby na niego zerknąć.\nSpacja powiększa, strzałki przeskakują dalej.' }), b);
}

/* ---------- strona sama się odświeża, gdy wyjdzie nowa wersja ---------- */
const VERSION = document.querySelector('meta[name=wersja]')?.content;
async function refresh() {
  if (!VERSION || (!store.lasting && files.length)) return;
  try {
    const v = (await (await fetch('wersja.txt?' + Date.now(), { cache: 'no-store' })).text()).trim();
    if (!/^[0-9a-f]{7,40}$/.test(v) || v === VERSION || sessionStorage.getItem('wersja') === v) return;
    sessionStorage.setItem('wersja', v); // tylko jedna próba na wersję
    location.replace(location.pathname + '?v=' + v);
  } catch { /* bez internetu działamy dalej */ }
}
document.addEventListener('visibilitychange', () => { if (!document.hidden && !body.classList.contains('open')) refresh(); });

/* ---------- start ---------- */
(async () => {
  const s = await store.init();
  const old = s.prefs || {};
  if (!old.v) delete old.color; // wersja 1 miała niebieski na start
  Object.assign(prefs, old, { v: 2 });
  look();
  if (!Array.isArray(prefs.pins)) prefs.pins = [];
  $('sort').value = prefs.sort; $('sub').checked = prefs.sub; $('details').hidden = !prefs.details;
  setColor(SPOOLS.some(x => x[1] === prefs.color) ? prefs.color : '#FF6B2B');
  if (desktop) {
    new EventSource('api/live'); // dzięki temu program wie, że okno jeszcze żyje
    places = s.places; drives = s.drives;
    idle();
    if (s.open) { await go(s.dir); const f = files.find(x => x.path.toLowerCase() === s.open.toLowerCase()); if (f) { open(f); document.querySelector('#grid [aria-selected=true]')?.scrollIntoView({ block: 'center' }); } }
    else { await go(prefs.dir || places[0]?.path || '', false); if (!prefs.dir && places[0]) await go(places[0].path); }
  } else { await reload(); if (files.length && innerWidth > 720) open(shown[0], false); else idle(); }
  if (!desktop) refresh();
})().catch(e => ($('msg').textContent = e.message));
