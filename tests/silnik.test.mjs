// node --test tests/
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadModel, makeThumb, readZip } from '../web/engine.js';

const T = [[0, 2, 1], [1, 2, 3], [4, 5, 6], [5, 7, 6], [0, 1, 4], [1, 5, 4], [2, 6, 3], [3, 6, 7], [0, 4, 2], [2, 4, 6], [1, 3, 5], [3, 7, 5]];
const V = (w, d, h) => [0, 1, 2, 3, 4, 5, 6, 7].map(i => [i & 1 ? w : 0, i & 2 ? d : 0, i & 4 ? h : 0]);
const mesh = (w, d, h, extra = {}) => `<mesh><vertices>${V(w, d, h).map(([x, y, z]) => `<vertex x="${x}" y="${y}" z="${z}"/>`).join('')}</vertices><triangles>${T.map((t, i) => `<triangle v1="${t[0]}" v2="${t[1]}" v3="${t[2]}" ${extra[i] || ''}/>`).join('')}</triangles></mesh>`;

function stl(w, d, h) {
  const b = new DataView(new ArrayBuffer(84 + 50 * 12)), v = V(w, d, h);
  b.setUint32(80, 12, true);
  T.forEach((t, i) => t.forEach((k, j) => v[k].forEach((x, a) => b.setFloat32(84 + i * 50 + 12 + j * 12 + a * 4, x, true))));
  return b.buffer;
}
function zip(files) { // najprostszy ZIP, bez kompresji
  const e = new TextEncoder(), parts = [], dir = []; let off = 0;
  for (const [n, t] of Object.entries(files)) {
    const name = e.encode(n), data = e.encode(t), h = new DataView(new ArrayBuffer(30)), c = new DataView(new ArrayBuffer(46));
    h.setUint32(0, 0x04034b50, true); h.setUint32(18, data.length, true); h.setUint32(22, data.length, true); h.setUint16(26, name.length, true);
    c.setUint32(0, 0x02014b50, true); c.setUint32(20, data.length, true); c.setUint32(24, data.length, true); c.setUint16(28, name.length, true); c.setUint32(42, off, true);
    parts.push(new Uint8Array(h.buffer), name, data); dir.push(new Uint8Array(c.buffer), name);
    off += 30 + name.length + data.length;
  }
  const end = new DataView(new ArrayBuffer(22)), size = dir.reduce((s, x) => s + x.length, 0);
  end.setUint32(0, 0x06054b50, true); end.setUint16(10, Object.keys(files).length, true); end.setUint32(12, size, true); end.setUint32(16, off, true);
  return new Blob([...parts, ...dir, end.buffer]).arrayBuffer();
}
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-3, `${a} ≠ ${b}`);

test('STL binarny: wymiary i objętość', async () => {
  const m = await loadModel(stl(10, 20, 30), 'stl');
  assert.deepEqual(m.size, [10, 20, 30]); near(m.volume, 6000); assert.equal(m.triangles, 12);
});
test('STL tekstowy', async () => {
  const v = V(10, 20, 30), t = 'solid a\n' + T.map(t => 'facet normal 0 0 0\nouter loop\n' + t.map(k => `vertex ${v[k].map(x => x.toExponential(3)).join(' ')}\n`).join('') + 'endloop\nendfacet\n').join('') + 'endsolid a';
  const m = await loadModel(new TextEncoder().encode(t).buffer, 'stl');
  assert.deepEqual(m.size, [10, 20, 30]); near(m.volume, 6000);
});
test('Śmieci dają zrozumiały błąd', async () => {
  await assert.rejects(loadModel(new Uint8Array(200).buffer, 'stl'), /geometrii/);
  await assert.rejects(loadModel(new Uint8Array(200).buffer, '3mf'), /uszkodzone/);
});
test('3MF w calach z przesunięciem', async () => {
  const m = await loadModel(await zip({ '3D/3dmodel.model': `<model unit="inch"><resources><object id="1">${mesh(1, 1, 1)}</object></resources><build><item objectid="1" transform="1 0 0 0 1 0 0 0 1 5 0 0"/></build></model>` }), '3mf');
  near(m.size[0], 25.4); near(m.min[0], 127);
});
const bambu = () => zip({
  '3D/3dmodel.model': '<model unit="millimeter" xmlns:p="x"><resources><object id="4"><components><component p:path="/3D/Objects/a.model" objectid="1"/><component p:path="/3D/Objects/a.model" objectid="2" transform="1 0 0 0 1 0 0 0 1 0 0 500"/></components></object></resources><build><item objectid="4"/></build></model>',
  '3D/Objects/a.model': `<model><resources><object id="1">${mesh(10, 10, 10, { 2: 'paint_color="8"' })}</object><object id="2">${mesh(5, 5, 5)}</object></resources></model>`,
  'Metadata/model_settings.config': '<config><object id="4"><metadata key="extruder" value="1"/><part id="1" subtype="normal_part"/><part id="2" subtype="modifier_part"/></object></config>',
  'Metadata/project_settings.config': '{"filament_colour":["#FFCC00","#CC0000"]}',
  'Metadata/slice_info.config': '<config><plate><metadata key="prediction" value="3600"/><metadata key="weight" value="12.5"/></plate></config>',
});
test('3MF z Bambu/Orca: malowanie, modyfikator pominięty, dane po pocięciu', async () => {
  const m = await loadModel(await bambu(), '3mf');
  assert.deepEqual(m.size, [10, 10, 10]);
  assert.deepEqual(m.groups.map(g => [g.color, g.count / 3]), [['#FFCC00', 11], ['#CC0000', 1]]);
  assert.deepEqual([m.plates[0].seconds, m.plates[0].grams], [3600, 12.5]);
});
test('Miniatura ma kolory z pliku i przezroczyste tło', async () => {
  const t = await makeThumb(await bambu(), '3mf', 64);
  assert.equal(t.tint, false); assert.equal(t.pixels[3], 0); assert.ok(t.pixels.some((v, i) => i % 4 === 3 && v > 0));
});
test('ZIP czyta polskie nazwy', async () => assert.deepEqual(readZip(await zip({ 'Żółte pudełko.stl': 'x' })).names, ['Żółte pudełko.stl']));
test('Przykłady: nigdy dwa razy ten sam pod rząd, każdy ma sensowną geometrię', async () => {
  const { randomSample } = await import('../web/samples.js'); const seen = new Set(); let last = '';
  for (let i = 0; i < 80; i++) {
    const s = randomSample(); assert.notEqual(s.name, last); last = s.name; seen.add(s.name);
    if (s.ext === 'svg') continue;
    assert.ok(s.model.positions.every(Number.isFinite), s.name); assert.ok(s.model.volume > 500 && s.model.size.every(v => v > 2 && v < 200), s.name);
  }
  assert.equal(seen.size, 7);
});
