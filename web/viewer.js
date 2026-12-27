// Podgląd: modele 3D na stole drukarki oraz płaskie SVG i obrazki.
import * as T from './vendor/three.module.js';
import { OrbitControls } from './vendor/OrbitControls.js';

const VIEWS = { skos: [.52, -.70, .49], przod: [0, -1, .02], bok: [1, 0, .02], gora: [0, -.001, 1], spod: [0, -.001, -1] };

export class Viewer {
  constructor(host) {
    this.host = host;
    this.color = '#FF6B2B'; this.useFile = true; this.wire = false; this.spin = false;
    this.flat = host.querySelector('.flat');
    this.initFlat();
    try { this.init3d(); } catch { this.broken = true; }
    new ResizeObserver(() => this.resize()).observe(host);
  }
  init3d() {
    const r = this.r = new T.WebGLRenderer({ antialias: true, alpha: true });
    r.setPixelRatio(Math.min(devicePixelRatio, 2));
    r.shadowMap.enabled = true; r.shadowMap.type = T.PCFShadowMap; r.shadowMap.autoUpdate = false;
    r.domElement.className = 'gl';
    r.domElement.setAttribute('aria-label', 'Model 3D, przeciągnij, żeby obrócić');
    this.host.prepend(r.domElement);
    this.scene = new T.Scene();
    this.cam = new T.PerspectiveCamera(32, 1, .1, 1000);
    this.cam.up.set(0, 0, 1);
    this.scene.add(new T.HemisphereLight(0xffffff, 0x4a3a34, 1.35));
    this.sun = new T.DirectionalLight(0xffffff, 2.4);
    this.sun.castShadow = true; this.sun.shadow.mapSize.set(2048, 2048); this.sun.shadow.radius = 4;
    this.fill = new T.DirectionalLight(0xffffff, .55);
    this.scene.add(this.sun, this.sun.target, this.fill, this.fill.target);
    this.ctl = new OrbitControls(this.cam, r.domElement);
    this.ctl.addEventListener('change', () => this.draw());
    this.ctl.addEventListener('start', () => (this.moved = true));
    this.ctl.zoomToCursor = true;
    r.domElement.addEventListener('webglcontextrestored', () => { r.shadowMap.needsUpdate = true; this.draw(); });
  }
  clear() {
    for (const o of [this.mesh, this.wires, this.bed]) if (o) { this.scene.remove(o); o.traverse(x => { x.geometry?.dispose(); x.material?.map?.dispose(); x.material?.dispose(); }); }
    this.mesh = this.wires = this.bed = this.model = null;
    this.flat.hidden = true; this.flatImg.removeAttribute('src');
    this.host.dataset.mode = '';
    this.draw();
  }
  showModel(m) {
    this.clear();
    if (this.broken) throw new Error('Ta przeglądarka nie obsługuje grafiki 3D (WebGL).');
    this.host.dataset.mode = '3d';
    this.model = m;
    const p = m.positions, dx = (m.min[0] + m.max[0]) / 2, dy = (m.min[1] + m.max[1]) / 2, dz = m.min[2];
    if (!m.centered) { for (let i = 0; i < p.length; i += 3) { p[i] -= dx; p[i + 1] -= dy; p[i + 2] -= dz; } m.centered = true; }
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.BufferAttribute(p, 3));
    this.multi = m.groups.length > 1 && m.groups.some(x => x.color);
    const mat = new T.MeshStandardMaterial({ flatShading: true, roughness: .62, metalness: .02, side: T.DoubleSide, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
    this.mesh = new T.Mesh(g, mat);
    const big = m.triangles > 1500000;
    this.mesh.castShadow = this.mesh.receiveShadow = !big;
    this.scene.add(this.mesh);
    const s = m.size, R = this.radius = Math.max(Math.hypot(...s) / 2, .01);
    // stół: siatka co 10 mm (przy maleństwach co 1 mm, przy olbrzymach co 100 mm)
    const w = Math.max(s[0], s[1], .5), step = this.step = w > 1500 ? 100 : w > 12 ? 10 : w > 1.2 ? 1 : .1;
    const n = Math.ceil(w * 1.35 / step / 2) * 2 + 2, B = n * step;
    this.bed = new T.Group();
    const plate = new T.Mesh(new T.PlaneGeometry(B, B), new T.MeshStandardMaterial({ map: plateTexture(), roughness: .8, metalness: .1 }));
    plate.receiveShadow = true; plate.position.z = -R * .002;
    const lines = [];
    for (let i = 0; i <= n; i++) { const v = i * step - B / 2; lines.push(v, -B / 2, 0, v, B / 2, 0, -B / 2, v, 0, B / 2, v, 0); }
    const lg = new T.BufferGeometry(); lg.setAttribute('position', new T.Float32BufferAttribute(lines, 3));
    const grid = new T.LineSegments(lg, new T.LineBasicMaterial({ color: 0xff6b2b, transparent: true, opacity: .42 }));
    grid.position.z = -R * .001;
    this.bed.add(plate, grid);
    this.scene.add(this.bed);
    const c = this.sun.shadow.camera, q = R * 1.7;
    c.left = c.bottom = -q; c.right = c.top = q; c.near = R * .1; c.far = R * 8; c.updateProjectionMatrix();
    this.sun.shadow.bias = -.0016; // siatka nie ma normalnych, więc pomaga tylko przesunięcie głębi
    this.sun.position.set(-R * 1.2, -R * 1.8, R * 3.4); this.sun.target.position.set(0, 0, s[2] / 2);
    this.fill.position.set(R * 2, R * 2, R); this.fill.target.position.set(0, 0, s[2] / 2);
    this.paint(); this.setWire(this.wire);
    this.view('skos');
    this.r.shadowMap.needsUpdate = true;
  }
  paint() {
    if (!this.mesh) return;
    const mat = this.mesh.material, g = this.mesh.geometry, multi = this.multi && this.useFile;
    if (multi) {
      const a = new Uint8Array(this.model.triangles * 9), c = new T.Color();
      for (const gr of this.model.groups) {
        c.set(gr.color || this.color); // three trzyma kolor liniowo, tak samo czyta atrybut
        const r = c.r * 255, gg = c.g * 255, b = c.b * 255;
        for (let i = gr.start * 3, e = (gr.start + gr.count) * 3; i < e; i += 3) { a[i] = r; a[i + 1] = gg; a[i + 2] = b; }
      }
      g.setAttribute('color', new T.BufferAttribute(a, 3, true));
      mat.color.set('#fff');
    } else { g.deleteAttribute('color'); mat.color.set(this.color); }
    if (mat.vertexColors !== multi) { mat.vertexColors = multi; mat.needsUpdate = true; }
    this.draw();
  }
  setColor(c) { this.color = c; this.paint(); }
  setFileColors(v) { this.useFile = v; this.paint(); }
  canWire() { return !!this.model && this.model.triangles <= 700000; }
  setWire(v) {
    this.wire = v;
    if (!this.mesh) return;
    if (v && !this.wires && this.canWire()) {
      const p = this.model.positions, n = p.length / 9, ix = new Uint32Array(n * 6);
      for (let t = 0, k = 0; t < n; t++) { const a = t * 3; ix[k++] = a; ix[k++] = a + 1; ix[k++] = a + 1; ix[k++] = a + 2; ix[k++] = a + 2; ix[k++] = a; }
      const g = new T.BufferGeometry(); g.setAttribute('position', new T.BufferAttribute(p, 3)); g.setIndex(new T.BufferAttribute(ix, 1));
      this.wires = new T.LineSegments(g, new T.LineBasicMaterial({ color: 0x0d0f10, transparent: true, opacity: .45 }));
      this.scene.add(this.wires);
    }
    if (this.wires) this.wires.visible = v;
    this.draw();
  }
  view(k) {
    if (this.host.dataset.mode === 'flat') return this.fitFlat();
    if (!this.model) return;
    const d = new T.Vector3(...VIEWS[k]).normalize(), s = this.model.size, box = [];
    const c = new T.Vector3(0, 0, s[2] / 2);
    this.cam.position.copy(c).add(d); this.cam.lookAt(c); this.cam.updateMatrixWorld();
    // odległość tak dobrana, żeby cały prostopadłościan zmieścił się w kadrze
    const inv = this.cam.matrixWorldInverse.clone(), tan = Math.tan(this.cam.fov * Math.PI / 360), asp = Math.max(this.cam.aspect, .1);
    const pad = this.pad || [0, 0, 0], H = this.host.clientHeight || 1, usable = Math.max(.3, 1 - (pad[0] + pad[1]) / H), wide = Math.max(.3, 1 - pad[2] / (this.host.clientWidth || 1));
    let dist = 0;
    for (let i = 0; i < 8; i++) {
      const v = new T.Vector3((i & 1 ? .5 : -.5) * s[0], (i & 2 ? .5 : -.5) * s[1], i & 4 ? s[2] : 0).applyMatrix4(inv);
      dist = Math.max(dist, Math.abs(v.x) / (tan * asp * wide) + v.z + 1, Math.abs(v.y) / (tan * usable) + v.z + 1);
    }
    dist = dist * 1.12;
    this.cam.position.copy(c).addScaledVector(d, dist);
    this.cam.near = Math.max(dist - this.radius * 6, dist / 500); this.cam.far = dist + this.radius * 60;
    this.ctl.minDistance = this.radius * .05; this.ctl.maxDistance = this.radius * 40;
    // kadr przesunięty tak, żeby paski u góry i na dole nie zasłaniały modelu
    this.off = (pad[1] - pad[0]) / 2; this.offX = pad[2] / 2; this.last = k; this.moved = false;
    this.lens();
    this.ctl.target.copy(c); this.ctl.update();
    this.draw();
  }
  // po otwarciu szczegółów: jeszcze raz w kadr, chyba że ktoś już obrócił model po swojemu
  refit() { if (this.host.dataset.mode === 'flat') return this.flatMoved || this.fitFlat(); if (this.model && !this.moved) this.view(this.last); }
  lens() {
    const w = this.host.clientWidth || 1, h = this.host.clientHeight || 1;
    this.cam.aspect = w / h;
    this.cam.setViewOffset(w, h, this.offX || 0, this.off || 0, w, h);
    this.cam.updateProjectionMatrix();
  }
  setSpin(v) {
    this.spin = v; this.ctl.autoRotate = v; this.ctl.autoRotateSpeed = 3;
    const tick = () => { if (!this.spin) return; if (this.model && !document.hidden && this.host.offsetParent) { this.near(); this.ctl.update(); } requestAnimationFrame(tick); };
    if (v) requestAnimationFrame(tick);
  }
  near() {
    if (!this.model) return;
    const d = this.cam.position.distanceTo(new T.Vector3(0, 0, this.model.size[2] / 2));
    const n = Math.max(d - this.radius * 5, this.radius * .01, d / 2000);
    if (Math.abs(n - this.cam.near) > n * .2) { this.cam.near = n; this.cam.far = d + this.radius * 60; this.cam.updateProjectionMatrix(); }
  }
  draw() {
    if (this.q || this.broken) return;
    this.q = requestAnimationFrame(() => { this.q = 0; this.near(); this.r.render(this.scene, this.cam); });
  }
  resize() {
    const w = this.host.clientWidth, h = this.host.clientHeight;
    if (!w || !h) return;
    if (!this.broken) { this.r.setSize(w, h, false); if (this.model && !this.moved) this.view(this.last); else { this.lens(); this.draw(); } }
    if (this.host.dataset.mode === 'flat' && !this.flatMoved) this.fitFlat();
  }

  /* ---------- SVG i obrazki: przesuwanie i zoom ---------- */
  initFlat() {
    this.flatImg = this.flat.querySelector('img');
    const pts = new Map(); let last = null;
    const f = this.flat;
    f.addEventListener('pointerdown', e => { f.setPointerCapture(e.pointerId); pts.set(e.pointerId, [e.clientX, e.clientY]); last = null; });
    const up = e => { pts.delete(e.pointerId); last = null; };
    f.addEventListener('pointerup', up); f.addEventListener('pointercancel', up);
    f.addEventListener('pointermove', e => {
      if (!pts.has(e.pointerId)) return;
      pts.set(e.pointerId, [e.clientX, e.clientY]);
      const a = [...pts.values()], x = a.reduce((s, p) => s + p[0], 0) / a.length, y = a.reduce((s, p) => s + p[1], 0) / a.length;
      const d = a.length > 1 ? Math.hypot(a[0][0] - a[1][0], a[0][1] - a[1][1]) : 0;
      if (last) { this.fx += x - last[0]; this.fy += y - last[1]; if (d && last[2]) this.zoomFlat(d / last[2], x, y); this.flatMoved = true; this.placeFlat(); }
      last = [x, y, d];
    });
    f.addEventListener('wheel', e => { e.preventDefault(); this.zoomFlat(Math.exp(-e.deltaY * .0015), e.clientX, e.clientY); this.flatMoved = true; this.placeFlat(); }, { passive: false });
    f.addEventListener('dblclick', () => this.fitFlat());
  }
  showFlat(url, w, h) {
    this.clear();
    this.host.dataset.mode = 'flat';
    this.flat.hidden = false;
    this.fw = w; this.fh = h;
    this.flatImg.src = url;
    this.fitFlat();
  }
  fitFlat() {
    const W = this.host.clientWidth, H = this.host.clientHeight, [t, b, r] = this.pad || [0, 0, 0];
    const s = Math.min((W - r - 48) / this.fw, (H - t - b - 48) / this.fh);
    this.fs = Math.max(s, 1e-6);
    this.fx = (W - r - this.fw * this.fs) / 2; this.fy = t + (H - t - b - this.fh * this.fs) / 2;
    this.flatMoved = false; this.placeFlat();
  }
  zoomFlat(k, cx, cy) {
    const r = this.host.getBoundingClientRect(), x = cx - r.left, y = cy - r.top;
    k = Math.min(Math.max(k, 40 / (Math.max(this.fw, this.fh) * this.fs)), 12000 / (Math.max(this.fw, this.fh) * this.fs));
    this.fx = x - (x - this.fx) * k; this.fy = y - (y - this.fy) * k; this.fs *= k;
  }
  placeFlat() {
    const s = this.flatImg.style;
    s.width = this.fw * this.fs + 'px'; s.height = this.fh * this.fs + 'px';
    s.transform = `translate(${this.fx}px,${this.fy}px)`;
  }
}

// czarna, lekko ziarnista płyta z pomarańczową siatką, jak tło na stronie Forged In Layers
function plateTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 512;
  const x = c.getContext('2d'), d = x.createImageData(512, 512);
  let s = 7;
  for (let i = 0; i < d.data.length; i += 4) {
    s = (s * 16807) % 2147483647;
    const n = (s / 2147483647 - .5) * 30;
    d.data[i] = 46 + n * .5; d.data[i + 1] = 44 + n * .5; d.data[i + 2] = 54 + n * .5; d.data[i + 3] = 255;
  }
  x.putImageData(d, 0, 0);
  const t = new T.CanvasTexture(c); t.colorSpace = T.SRGBColorSpace; t.anisotropy = 4;
  return t;
}
