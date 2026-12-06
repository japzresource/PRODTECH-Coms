// All DSP happens here; the UI thread only draws.
import { Detector, Integrity, levels, db, spectrumDb } from './lyvn-dsp.js';
let fs = 48000, base = 0, chs = [], sel = 0, last = null, dropped = 0, load = 0, tl = 0;
onmessage = (e) => {
  const m = e.data;
  if (m.type === 'init') { fs = m.fs; base = m.base; chs = Array.from({ length: m.n }, () => ({ det: new Detector(fs), ig: new Integrity(), ring: new Float32Array(16384), pk: -120, rm: -120, clip: false })); m.port.onmessage = onBuf; }
  else if (m.type === 'sel') sel = m.c;
};
function onBuf(e) {
  const t0 = performance.now(), { f, b } = e.data, len = b[0].length;
  if (last !== null && f !== last) { const gap = (f - last) / fs * 1000; dropped++; postMessage({ type: 'ev', ev: { type: 'STREAM_GAP', ch: -1, tMs: base + f / fs * 1000, detail: `${gap.toFixed(1)} ms` } }); }
  last = f + len;
  b.forEach((x, c) => {
    const s = chs[c], lv = levels(x), pk = db(lv.peak), rm = db(lv.rms);
    s.pk = pk; s.rm = rm; s.clip = lv.peak >= 0.999; s.ring.copyWithin(0, len); s.ring.set(x, s.ring.length - len);
    const st = s.ig.push(rm, len / fs);
    for (const ev of s.det.process(x)) postMessage({ type: 'ev', ev: { ...ev, ch: c, tMs: base + ev.t * 1000 } });
    s.st = st;
  });
  tl += len; if (tl >= fs * 0.05) { tl = 0; postMessage({ type: 'lv', ch: chs.map((s) => ({ pk: s.pk, rm: s.rm, clip: s.clip, st: s.st })) }); const s = chs[sel]; if (s) postMessage({ type: 'sp', c: sel, ...spectrumDb(s.ring, fs, { N: 4096, win: 'flattop' }), fs }); }
  const used = performance.now() - t0; load = load * 0.95 + (used / (len / fs * 1000)) * 0.05;
  if (Math.random() < 0.02) postMessage({ type: 'stat', load, dropped });
}
