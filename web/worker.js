import { loadModel, makeThumb } from './engine.js';
onmessage = async ({ data: { id, op, src, ext } }) => {
  try {
    let buf = src;
    if (typeof src === 'string') { const r = await fetch(src); if (!r.ok) throw new Error('Nie da się odczytać pliku.'); buf = await r.arrayBuffer(); }
    else if (src instanceof Blob) buf = await src.arrayBuffer();
    const out = op === 'thumb' ? await makeThumb(buf, ext, 320) : await loadModel(buf, ext);
    postMessage({ id, out }, [out.positions?.buffer, out.pixels?.buffer].filter(Boolean));
  } catch (e) {
    postMessage({ id, err: e instanceof RangeError ? 'Ten plik jest za duży na pamięć tego urządzenia.' : e.message || String(e) });
  }
};
