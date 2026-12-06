import test from 'node:test';
import assert from 'node:assert/strict';
import { Detector, spectrumDb, AlertManager, EventLog, db } from '../lyvn/lyvn-dsp.js';
const FS = 48000, sec = (s) => Math.round(s * FS);
let seed = 12345; const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296) * 2 - 1;
const sine = (f, a, s) => Float32Array.from({ length: sec(s) }, (_, n) => a * Math.sin(2 * Math.PI * f * n / FS));
const bed = (s) => { const x = sine(1000, 0.2, s); for (let i = 0; i < x.length; i++) x[i] += 0.002 * rnd(); return x; };
const run = (x, ch = 0) => { const d = new Detector(FS), o = []; for (let i = 0; i < x.length; i += 512) o.push(...d.process(x.subarray(i, i + 512))); o.push(...d.end()); return o.map((e) => ({ ...e, ch, tMs: e.t * 1000 })); };
const am = () => new AlertManager({ beep: () => {} });

test('spectrum: 1 kHz at -6.02 dBFS reads -6 dBFS (flat-top)', () => { const s = spectrumDb(sine(1000, 0.5, 1), FS, { N: 8192 }); assert.ok(Math.abs(s.peakDb + 6.02) < 0.1, s.peakDb); assert.ok(Math.abs(s.peakHz - 1000) < 10); });
test('steady signals raise zero alerts', () => { const a = am(); for (const x of [bed(10), sine(440, 0.5, 10), Float32Array.from({ length: sec(10) }, () => 0.05 * rnd())]) run(x).forEach((e) => a.ingest(e)); assert.equal(a.log.r.length, 0); });
test('click -> SNAP at the right time on the right channel only', () => {
  const x0 = bed(6), x1 = bed(6); x1[sec(3)] += 0.6;
  const a = am(); [x0, x1].forEach((x, c) => run(x, c).forEach((e) => a.ingest(e)));
  assert.equal(a.log.r.length, 1); const e = a.log.r[0]; assert.equal(e.type, 'SNAP'); assert.equal(e.ch, 1); assert.ok(Math.abs(e.t - 3) < 0.01, e.t);
});
test('LF thump -> POP', () => { const x = bed(6); for (let n = 0; n < sec(0.04); n++) x[sec(3) + n] += 0.8 * Math.sin(2 * Math.PI * 60 * n / FS) * Math.sin(Math.PI * n / sec(0.04)); const o = run(x); assert.equal(o.length, 1); assert.equal(o[0].type, 'POP'); });
test('irregular ticks -> ONE CRACKLE incident', () => { const x = bed(6); [3, 3.11, 3.19, 3.34, 3.41, 3.62, 3.7, 3.93].forEach((t) => { x[sec(t)] += 0.6; }); const o = run(x); assert.deepEqual(o.map((e) => e.type), ['CRACKLE']); assert.equal(o[0].count, 8); });
test('music-like signal: no false positives (synthetic only)', () => {
  const N = sec(20), x = new Float32Array(N);
  for (let n = 0; n < N; n++) { const t = n / FS; let v = 0; for (const f of [220, 277, 330, 440, 660]) v += 0.06 * Math.sin(2 * Math.PI * f * t) * (0.7 + 0.3 * Math.sin(2 * Math.PI * 4 * t));
    const tk = t % 0.5, th = t % 0.125; v += 0.5 * Math.sin(2 * Math.PI * 55 * tk) * Math.exp(-tk / 0.05) + (th < 0.06 ? 0.08 * rnd() * Math.exp(-th / 0.03) : 0); x[n] = v; }
  const ev = run(x).filter((e) => e.t > 1.5); assert.equal(ev.length, 0, JSON.stringify(ev.slice(0, 4).map((e) => [e.type, +e.t.toFixed(2), +e.durMs.toFixed(0)])));
});
test('silencing sound does not stop detection or logging', () => { let beeps = 0; const a = new AlertManager({ beep: () => beeps++ }); a.silence(true); const x = bed(6); x[sec(3)] += 0.6; run(x).forEach((e) => a.ingest(e)); assert.equal(a.log.r.length, 1); assert.equal(beeps, 0); assert.equal(a.level(0), 1); a.silence(false); a.ingest({ type: 'POP', ch: 0, tMs: 9e9 }); assert.equal(beeps, 1); });
test('alerts latch until acknowledged', () => { const a = am(); a.ingest({ type: 'POP', ch: 0, tMs: 1 }); assert.equal(a.level(0), 1); a.log.ackAll(); assert.equal(a.level(0), 0); });
