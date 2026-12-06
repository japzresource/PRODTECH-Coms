// LYVN pure DSP / detector / alert / event-log code. No DOM, runs in browser workers and `node --test`.
export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const db = (v) => (v > 1e-6 ? 20 * Math.log10(v) : -120);
export function levels(x) { let p = 0, s = 0; for (let i = 0; i < x.length; i++) { const a = Math.abs(x[i]); if (a > p) p = a; s += x[i] * x[i]; } return { peak: p, rms: Math.sqrt(s / (x.length || 1)) }; }

const WIN = {
  hann: (n, N) => 0.5 - 0.5 * Math.cos(2 * Math.PI * n / N),
  blackman: (n, N) => 0.42 - 0.5 * Math.cos(2 * Math.PI * n / N) + 0.08 * Math.cos(4 * Math.PI * n / N),
  flattop: (n, N) => { const t = 2 * Math.PI * n / N; return 0.21557895 - 0.41663158 * Math.cos(t) + 0.277263158 * Math.cos(2 * t) - 0.083578947 * Math.cos(3 * t) + 0.006947368 * Math.cos(4 * t); },
};
export function fft(re, im) {
  const N = re.length;
  for (let i = 1, j = 0; i < N; i++) { let b = N >> 1; for (; j & b; b >>= 1) j ^= b; j ^= b; if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; } }
  for (let len = 2; len <= N; len <<= 1) {
    const a = -2 * Math.PI / len, wr = Math.cos(a), wi = Math.sin(a);
    for (let i = 0; i < N; i += len) { let cr = 1, ci = 0; for (let k = 0; k < len / 2; k++) {
      const u = i + k, v = u + len / 2, tr = re[v] * cr - im[v] * ci, ti = re[v] * ci + im[v] * cr;
      re[v] = re[u] - tr; im[v] = im[u] - ti; re[u] += tr; im[u] += ti; const t = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = t; } }
  }
}
/** Amplitude-calibrated spectrum of the last N samples, in dBFS (a full-scale sine reads 0 dBFS). */
export function spectrumDb(x, fs, { N = 4096, win = 'flattop' } = {}) {
  const re = new Float64Array(N), im = new Float64Array(N), f = WIN[win] || WIN.hann; let sw = 0;
  const off = x.length - N;
  for (let n = 0; n < N; n++) { const w = f(n, N), s = off + n >= 0 ? x[off + n] : 0; re[n] = s * w; sw += w; }
  fft(re, im);
  const out = new Float32Array(N / 2 + 1); let pk = 1, pi = 1;
  for (let k = 0; k <= N / 2; k++) { const m = 2 * Math.hypot(re[k], im[k]) / sw; out[k] = db(m); if (k > 0 && m > pk * 0 && out[k] > out[pi]) pi = k; }
  return { db: out, binHz: fs / N, peakHz: pi * fs / N, peakDb: out[pi] };
}

export const DEF = { blk: 128, thrHF: 10, thrLF: 10, absHF: 2e-4, absLF: 0.01, snapMs: 20, musicalMs: 60, popMs: 150, popMinMs: 8, warm: 0.5, cluster: 0.4, crackleMin: 4, tau: 0.5, gapBlocks: 3 };
/** Adaptive per-channel transient detector. Block statistics: HF = RMS of the 2nd difference, LF = RMS of a 120 Hz one-pole low-pass. */
export class Detector {
  constructor(fs, cfg = {}) {
    this.fs = fs; this.c = { ...DEF, ...cfg }; this.n = 0; this.bi = 0; this.x1 = 0; this.x2 = 0; this.lp = 0;
    this.sh = 0; this.sl = 0; this.cnt = 0; this.bh = null; this.bl = null; this.pend = []; this.out = [];
    this.a = 1 - Math.exp(-this.c.blk / fs / this.c.tau); this.la = 1 - Math.exp(-2 * Math.PI * 120 / fs);
    this.hf = { on: false }; this.lf = { on: false }; this.stats = { candidates: 0, musical: 0 };
  }
  process(x) {
    const c = this.c;
    for (let i = 0; i < x.length; i++) {
      const s = x[i], d2 = s - 2 * this.x1 + this.x2; this.x2 = this.x1; this.x1 = s;
      this.lp += (s - this.lp) * this.la; this.sh += d2 * d2; this.sl += this.lp * this.lp; this.n++;
      if (++this.cnt === c.blk) { this._blk(Math.sqrt(this.sh / c.blk), Math.sqrt(this.sl / c.blk), (this.n - c.blk) / this.fs); this.sh = this.sl = 0; this.cnt = 0; }
    }
    const o = this.out; this.out = []; return o;
  }
  _blk(hf, lf, t) {
    const c = this.c; if (this.bh === null) { this.bh = hf; this.bl = lf; }
    const hr = hf / Math.max(this.bh, 1e-9), lr = lf / Math.max(this.bl, 1e-9), warm = t < c.warm;
    const hh = !warm && hf > c.absHF && hr > c.thrHF, lh = !warm && !hh && lf > c.absLF && lr > c.thrLF;
    this.bh += (hf - this.bh) * this.a; this.bl += (lf - this.bl) * this.a;
    this._track(this.hf, hh, t, hr, hf); this._track(this.lf, lh, t, lr, lf);
    if (this.pend.length && t - this.pend[this.pend.length - 1].t > c.cluster) this._flush();
  }
  _track(s, hit, t, r, lvl) {
    const c = this.c, ms = c.blk / this.fs * 1000;
    if (hit) { if (!s.on) Object.assign(s, { on: true, t0: t, last: t, r: 0, lvl: 0, gap: 0 }); s.last = t; s.gap = 0; s.r = Math.max(s.r, r); s.lvl = Math.max(s.lvl, lvl); }
    else if (s.on && ++s.gap >= c.gapBlocks) {
      s.on = false; const dur = (s.last - s.t0) * 1000 + ms, conf = clamp(0.5 + (20 * Math.log10(s.r) - 20) / 40, 0.5, 0.99);
      if (s === this.hf) {
        this.stats.candidates++;
        if (dur <= c.snapMs) this.pend.push({ t: s.t0, dur, conf, peak: s.lvl });
        else if (dur <= c.musicalMs) this.out.push({ type: 'UNKNOWN_TRANSIENT', t: s.t0, durMs: dur, confidence: 0.4, peakDb: db(s.lvl) });
        else this.stats.musical++;
      } else if (dur >= c.popMinMs && dur <= c.popMs) this.out.push({ type: 'POP', t: s.t0, durMs: dur, confidence: conf, peakDb: db(s.lvl) });
      else this.stats.musical++;
    }
  }
  _flush() {
    const p = this.pend; this.pend = []; if (!p.length) return;
    if (p.length >= this.c.crackleMin) this.out.push({ type: 'CRACKLE', t: p[0].t, durMs: (p[p.length - 1].t - p[0].t) * 1000 + p[p.length - 1].dur, count: p.length, confidence: clamp(0.5 + p.length / 20, 0.5, 0.95), peakDb: db(Math.max(...p.map((q) => q.peak))) });
    else for (const q of p) this.out.push({ type: 'SNAP', t: q.t, durMs: q.dur, confidence: q.conf, peakDb: db(q.peak) });
  }
  /** Flush pending clusters (end of stream / tests). */
  end() { this._flush(); const o = this.out; this.out = []; return o; }
}

export class Integrity { constructor() { this.sil = 0; this.seen = false; }
  push(rmsDb, dt) { if (rmsDb > -60) this.seen = true; this.sil = rmsDb < -85 ? this.sil + dt : 0; return this.sil > 1 && this.seen ? 'SIGNAL LOSS' : 'PRESENT'; } }

export class EventLog {
  constructor() { this.r = []; this.n = 0; }
  add(e) { e.id = ++this.n; e.ack = false; this.r.push(e); return e; }
  ack(id) { const e = this.r.find((x) => x.id === id); if (e) e.ack = true; }
  ackAll(ch) { let k = 0; for (const e of this.r) if (!e.ack && (ch == null || e.ch === ch)) { e.ack = true; k++; } return k; }
  unacked(ch) { return this.r.filter((e) => !e.ack && e.severity !== 'info' && (ch == null || e.ch === ch)); }
}
/** Severity, escalation, latching. Silencing only mutes the beep: detection and logging are never affected. */
export class AlertManager {
  constructor({ log = new EventLog(), beep = () => {}, escalate = { n: 3, ms: 60000 }, crackleCrit = 8 } = {}) { Object.assign(this, { log, beep, escalate, crackleCrit, silenced: false }); }
  silence(on) { this.silenced = !!on; }
  ingest(ev) {
    let sev = ev.type === 'CRACKLE' ? (ev.count >= this.crackleCrit ? 'critical' : 'warning') : ['SIGNAL_LOSS', 'DEVICE_LOST'].includes(ev.type) ? 'critical' : 'warning';
    if (sev === 'warning') { const k = this.log.r.filter((r) => r.ch === ev.ch && r.severity !== 'info' && ev.tMs - r.tMs < this.escalate.ms).length + 1; if (k >= this.escalate.n) sev = 'critical'; }
    ev.severity = sev; this.log.add(ev); if (!this.silenced) this.beep(sev); return ev;
  }
  level(ch) { const u = this.log.unacked(ch); return u.some((e) => e.severity === 'critical') ? 2 : u.length ? 1 : 0; }
}
