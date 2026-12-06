// LYVN wall for the PRODTECH Monitor Board. Additive: reads S.eq / S.mu / addLog from the page, stores its own data in IndexedDB.
import { AlertManager, db } from './lyvn-dsp.js';
const $ = (id) => document.getElementById(id);
const E = (t, a = {}, ...k) => { const e = document.createElement(t); for (const [x, v] of Object.entries(a)) { if (x === 'class') e.className = v; else if (x.startsWith('on')) e.addEventListener(x.slice(2), v); else if (x === 'html') e.innerHTML = v; else if (x === 'style') e.style.cssText = v; else if (v != null && v !== false) e.setAttribute(x, v === true ? '' : v); } k.flat().forEach((c) => c != null && e.append(c.nodeType ? c : document.createTextNode(c))); return e; };
document.head.append(Object.assign(document.createElement('link'), { rel: 'stylesheet', href: new URL('./lyvn.css', import.meta.url).href }));
const root = $('lyvn-root'); if (!root) throw new Error('lyvn-root missing');
const PAL = ['#f5c400', '#3ddc84', '#6aa8ff', '#ff7b86', '#b6a6ff', '#ff9f43', '#2ad4f5', '#e0e0e0'];
const colorOf = (t) => PAL[[...t].reduce((a, c) => a + c.charCodeAt(0), 0) % PAL.length];
const HONEST = 'Detected in the audio at the capture point; indicates a symptom, not a confirmed RF cause.';

/* ---------- IndexedDB (own database, never touches PRODTECH data) ---------- */
const idb = () => new Promise((res, rej) => { const r = indexedDB.open('lyvn-wall', 1); r.onupgradeneeded = () => { r.result.createObjectStore('cfg'); r.result.createObjectStore('events', { keyPath: 'uid' }); }; r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
const put = async (s, v, k) => { try { (await idb()).transaction(s, 'readwrite').objectStore(s).put(v, k); } catch (e) { /* storage blocked */ } };
const get = async (s, k) => { try { const d = await idb(); return await new Promise((r) => { const q = d.transaction(s).objectStore(s).get(k); q.onsuccess = () => r(q.result); q.onerror = () => r(); }); } catch (e) { return undefined; } };

/* ---------- state ---------- */
const W = { cfg: { scene: 'A', scenes: { A: {}, B: {} }, fs: 48000, dev: '', logCrit: false }, live: [], running: false, nIn: 0, sel: null, filter: '', solo: null, stat: { load: 0, dropped: 0, fs: 0 }, sp: null, t0: 0, hold: {}, seen: {} };
const am = new AlertManager({ beep: (sev) => beep(sev) });
let actx = null; const beep = (sev) => { try { actx ||= new AudioContext(); const o = actx.createOscillator(), g = actx.createGain(); o.frequency.value = sev === 'critical' ? 880 : 520; g.gain.value = 0.05; o.connect(g); g.connect(actx.destination); o.start(); o.stop(actx.currentTime + (sev === 'critical' ? 0.35 : 0.15)); } catch (e) { /* no sound */ } };
const save = () => put('cfg', W.cfg, 'main');

/* ---------- data from the PRODTECH page ---------- */
const leg = () => { const a = S.ch.find((c) => c.id === 'seed-aud') || [...S.ch].sort((a, b) => (a.o || 0) - (b.o || 0))[0]; return a ? a.id : ''; };
const tiles = () => { try { const sel = $('mchSel'), d = sel ? sel.value : '', L = leg();
  return S.eq.filter((e) => !d || (e.ch || L) === d).sort((a, b) => (a.o || 0) - (b.o || 0)).map((e, i) => {
    const m = S.mu.find((x) => x.id === e.to), o = (W.cfg.scenes[W.cfg.scene] || {})[e.id] || {};
    return { e, n: i + 1, name: o.name || e.label, perf: m ? m.name : '', tag: (o.tag || (m && m.part) || ({ iem: 'IEM', wmic: 'MIC', wired: 'MIC' }[e.kind]) || 'OTHER').toUpperCase(), input: o.input ?? null, down: e.status === 'offline' || S.ou.some((u) => u.eq === e.id), mon: !!e.mon };
  }); } catch (er) { return []; } };
const setO = (id, patch) => { const sc = W.cfg.scenes[W.cfg.scene] ||= {}; sc[id] = { ...(sc[id] || {}), ...patch }; save(); draw(); };
const status = (t) => !W.running ? 'OFFLINE' : t.down ? 'OFFLINE' : t.input == null || t.input >= W.nIn ? 'NO INPUT' : (W.live[t.input] && W.live[t.input].st === 'SIGNAL LOSS' ? 'SIGNAL LOSS' : 'MONITORING');
const chKey = (t) => t.input == null ? -2 : t.input;

/* ---------- audio ---------- */
let worker, ctx, stream, wake, retry;
async function start() {
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { deviceId: W.cfg.dev ? { exact: W.cfg.dev } : undefined, channelCount: { ideal: 2 }, sampleRate: { ideal: W.cfg.fs }, echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
    const tr = stream.getAudioTracks()[0], n = tr.getSettings().channelCount || 1;
    ctx = new AudioContext({ sampleRate: W.cfg.fs }); await ctx.audioWorklet.addModule(new URL('./lyvn-worklet.js', import.meta.url));
    const src = ctx.createMediaStreamSource(stream), node = new AudioWorkletNode(ctx, 'lyvn-cap', { numberOfInputs: 1, numberOfOutputs: 1, channelCount: n, channelCountMode: 'explicit', channelInterpretation: 'discrete', outputChannelCount: [1], processorOptions: { n } }), g = ctx.createGain(); g.gain.value = 0;
    src.connect(node); node.connect(g); g.connect(ctx.destination);
    worker = new Worker(new URL('./lyvn-worker.js', import.meta.url), { type: 'module' }); const mc = new MessageChannel();
    W.t0 = Date.now(); worker.postMessage({ type: 'init', fs: ctx.sampleRate, n, base: W.t0, port: mc.port1 }, [mc.port1]); node.port.postMessage({ port: mc.port2 }, [mc.port2]);
    worker.onmessage = onW; tr.onended = lost; W.nIn = n; W.stat.fs = ctx.sampleRate; W.running = true; W.live = [];
    try { wake = await navigator.wakeLock.request('screen'); } catch (e) { /* optional */ }
    if (W.sel != null) worker.postMessage({ type: 'sel', c: W.sel }); navigator.mediaDevices.enumerateDevices().then(devs);
  } catch (e) { W.running = false; alert('LYVN could not open the audio input: ' + (e.message || e.name) + '\nNeeds HTTPS or localhost and microphone permission.'); }
  draw();
}
function halt() { clearTimeout(retry); try { worker && worker.terminate(); stream && stream.getTracks().forEach((t) => t.stop()); ctx && ctx.close(); wake && wake.release(); } catch (e) { /* closing */ } W.running = false; W.live = []; draw(); }
function lost() { ingest({ type: 'DEVICE_LOST', ch: -1, tMs: Date.now(), detail: 'input track ended' }); halt(); retry = setTimeout(start, 3000); }
function onW(e) { const m = e.data; if (m.type === 'lv') W.live = m.ch; else if (m.type === 'ev') ingest(m.ev); else if (m.type === 'sp') W.sp = m; else if (m.type === 'stat') Object.assign(W.stat, m); }
function ingest(ev) {
  ev.ts = ev.tMs; ev.uid = ev.tMs + '-' + Math.random().toString(36).slice(2, 6); am.ingest(ev); put('events', ev);
  if (ev.severity === 'critical' && W.cfg.logCrit && typeof addLog === 'function' && ev.ch >= 0) { const t = tiles().find((x) => x.input === ev.ch); if (t) addLog({ mu: t.e.to || '', note: `LYVN audio artifact: ${ev.type} on ${t.name} (${Math.round((ev.confidence || 0) * 100)}%)`, st: 'reported' }); }
  feed();
}
const devs = async (l) => { const s = $('lyDev'); if (!s) return; s.innerHTML = ''; s.append(E('option', { value: '' }, 'Default input')); l.filter((d) => d.kind === 'audioinput').forEach((d) => s.append(E('option', { value: d.deviceId, selected: d.deviceId === W.cfg.dev }, d.label || 'input'))); };

/* ---------- UI ---------- */
const meter = (pk, rm, hold) => { const p = (v) => Math.max(0, Math.min(100, (v + 60) / 60 * 100)); return E('div', { class: 'm' }, E('u', { style: `width:${p(rm)}%` }), E('i', { style: `width:${p(pk)}%;opacity:.85` }), E('i', { class: 'p', style: `left:${p(hold)}%` })); };
const top = E('div', { class: 'lt' }); const wall = E('div', { class: 'wall' }); const drawer = E('div'); const strip = E('div', { class: 'pnl' }); const feedBox = E('div', { class: 'feed' });
root.append(top, E('div', { class: 'pnl' }, E('span', { class: 'nv' }, 'AUDIO-ONLY · DETECTOR NOT VALIDATED ON REAL HARDWARE · RUN CALIBRATION ON YOUR OWN RIG'), ' ', E('span', { class: 'hint' }, 'Capture point is the transmitter headphone output. It cannot prove RF quality.')), wall, drawer, strip,
  E('div', { class: 'pnl' }, E('b', {}, 'Event feed'), feedBox),
  E('details', { class: 'pnl' }, E('summary', {}, 'RF Spectrum'), E('div', { class: 'hint', style: 'padding:8px' }, 'UNAVAILABLE — no RF scanner connected. LYVN never draws fake RF data. (RTL-SDR bridge or rtl_power CSV import is not part of this module yet.)')),
  E('details', { class: 'pnl' }, E('summary', {}, 'History & export'), E('div', { class: 'lt' }, E('button', { class: 'b g', onclick: () => dl('lyvn-events.csv', csv(), 'text/csv') }, 'Export CSV'), E('button', { class: 'b g', onclick: () => dl('lyvn-events.json', JSON.stringify(am.log.r, null, 2), 'application/json') }, 'Export JSON'), E('button', { class: 'b g', onclick: () => dl('lyvn-summary.txt', summary(), 'text/plain') }, 'Session summary'))));
const dl = (n, d, t) => { const a = E('a', { href: URL.createObjectURL(new Blob([d], { type: t })), download: n }); document.body.append(a); a.click(); a.remove(); };
const csv = () => 'id,time,channel,type,severity,confidence,peakDb,count,ack\n' + am.log.r.map((e) => [e.id, new Date(e.ts).toISOString(), e.ch, e.type, e.severity, e.confidence?.toFixed(2) ?? '', e.peakDb?.toFixed(1) ?? '', e.count ?? '', e.ack].join(',')).join('\n');
const summary = () => `LYVN session summary\nGenerated ${new Date().toLocaleString()}\nSample rate ${W.stat.fs || '—'} Hz · dropped blocks ${W.stat.dropped}\nEvents: ${am.log.r.length} (${am.log.r.filter((e) => e.severity === 'critical').length} critical)\n\nLIMITS: audio-only monitoring at the transmitter headphone output. It is not proof of RF quality, and the detector is not validated on real hardware until calibrated on your own rig.\n\n` + am.log.r.map((e) => `${new Date(e.ts).toLocaleTimeString()}  ch${e.ch + 1}  ${e.type}  ${e.severity}`).join('\n');
const feed = () => { feedBox.replaceChildren(...am.log.r.slice(-60).reverse().map((e) => E('div', { class: e.severity }, `${new Date(e.ts).toLocaleTimeString()} · ${e.ch >= 0 ? 'IN' + (e.ch + 1) : 'SYSTEM'} · ${e.type.replace('_', ' ')} · ${e.severity.toUpperCase()}${e.confidence != null ? ' · ' + Math.round(e.confidence * 100) + '%' : ''}${e.count ? ' ×' + e.count : ''}${e.detail ? ' · ' + e.detail : ''}`))); draw(); };

function drawTop(T) {
  const un = am.log.unacked().length;
  top.replaceChildren(
    E('button', { class: 'b ' + (W.running ? 'r' : ''), onclick: () => (W.running ? halt() : start()) }, W.running ? '■ Monitoring ON' : '▶ Monitoring OFF'),
    E('select', { id: 'lyDev', onchange: (e) => { W.cfg.dev = e.target.value; save(); } }, E('option', { value: '' }, 'Default input')),
    E('select', { onchange: (e) => { W.cfg.fs = +e.target.value; save(); } }, [48000, 44100].map((r) => E('option', { value: r, selected: r === W.cfg.fs }, r / 1000 + ' kHz'))),
    E('span', { class: 'st' }, 'rate ', E('b', {}, W.stat.fs || '—'), ' · load ', E('b', {}, W.running ? Math.round(W.stat.load * 100) + '%' : '—'), ' · dropped ', E('b', {}, W.stat.dropped), ' · alerts ', E('b', { style: un ? 'color:var(--bad)' : '' }, un)),
    E('span', { class: 'sp' }),
    ...['A', 'B'].map((s) => E('button', { class: 'b g' + (W.cfg.scene === s ? ' on' : ''), title: 'Scene ' + s + ' (key ' + (s === 'A' ? 1 : 2) + ')', onclick: () => scene(s) }, 'Scene ' + s)),
    E('button', { class: 'b', onclick: () => { am.log.ackAll(); feed(); } }, 'ALERT RESET'),
    E('button', { class: 'b g' + (W.solo ? ' on' : ''), title: 'Solo selected tile', onclick: () => { W.solo = W.solo ? null : W.sel; draw(); } }, W.solo ? 'CLEAR SOLO' : 'SOLO'),
    E('button', { class: 'b g' + (am.silenced ? ' on' : ''), title: 'Mutes the beep only. Detection and logging continue.', onclick: () => { am.silence(!am.silenced); draw(); } }, am.silenced ? 'SOUND MUTED' : 'MUTE ALERT SOUND'),
    E('label', { class: 'hint', title: 'Writes CRITICAL incidents into the PRODTECH Status Log' }, E('input', { type: 'checkbox', checked: W.cfg.logCrit, onchange: (e) => { W.cfg.logCrit = e.target.checked; save(); } }), ' log CRITICAL to Status Log'),
    E('button', { class: 'b g', onclick: () => { document.body.classList.toggle('lw'); if (document.body.classList.contains('lw')) document.documentElement.requestFullscreen?.().catch(() => {}); else document.fullscreenElement && document.exitFullscreen(); } }, '⛶ Wall'));
  const tags = [...new Set(T.map((t) => t.tag))];
  top.append(E('div', { style: 'flex-basis:100%;display:flex;gap:6px;flex-wrap:wrap' }, ...tags.map((g) => E('button', { class: 'gb' + (W.filter && W.filter !== g ? ' dim' : ''), style: 'background:' + colorOf(g), onclick: () => { W.filter = W.filter === g ? '' : g; draw(); } }, g))));
  if (W.running) navigator.mediaDevices.enumerateDevices().then(devs);
}
const scene = (s) => { W.cfg.scene = s; save(); draw(); };
function draw() {
  const T = tiles(); drawTop(T);
  const groups = {}; T.forEach((t) => (groups[t.tag] ||= []).push(t));
  wall.replaceChildren(...Object.keys(groups).flatMap((g) => [E('div', { class: 'gh' }, g), ...groups[g].map((t) => tile(t))]));
  strip.replaceChildren(E('b', {}, 'Compact view'), E('div', { class: 'strip' }, ...T.map((t) => { const l = W.live[t.input]; return E('i', { title: t.name, style: `height:${l ? Math.max(3, (l.pk + 60) / 60 * 100) : 3}%;background:${am.level(chKey(t)) === 2 ? 'var(--bad)' : am.level(chKey(t)) === 1 ? 'var(--ac)' : 'var(--ok)'}` }); })));
  drawDrawer(T);
}
function tile(t) {
  const st = status(t), l = W.live[t.input], lvl = am.level(chKey(t)), k = t.e.id, hold = Math.max(W.hold[k] ?? -120, l ? l.pk : -120); W.hold[k] = l ? hold : -120;
  const recent = am.log.r.filter((e) => e.ch === chKey(t) && e.severity !== 'info' && Date.now() - e.ts < 300000), last = recent[recent.length - 1], scp = last && ['SNAP', 'CRACKLE', 'POP', 'UNKNOWN_TRANSIENT'].includes(last.type);
  const hide = (W.filter && W.filter !== t.tag) || (W.solo && W.solo !== k);
  return E('div', { class: `tl ${st === 'MONITORING' ? '' : 'off'} ${lvl === 2 ? 'crit' : lvl === 1 ? 'warn' : ''} ${W.sel === k ? 'sel' : ''} ${hide ? 'mute' : ''}`, style: '--gc:' + colorOf(t.tag), onclick: () => { W.sel = k; if (worker && t.input != null) worker.postMessage({ type: 'sel', c: t.input }); draw(); } },
    E('div', { class: 'r' }, E('span', { class: 'db' }, 'CH' + t.n), E('span', { class: 'tag', style: 'background:' + colorOf(t.tag) }, t.tag)),
    E('input', { class: 'nm', value: t.name, 'aria-label': 'Channel name', onclick: (e) => e.stopPropagation(), onchange: (e) => setO(k, { name: e.target.value.trim() || t.e.label }) }),
    E('div', { class: 'db' }, t.perf || 'unassigned', t.mon ? E('span', { title: 'Fixed, still being monitored', style: 'color:var(--ac)' }, ' ⚠') : null),
    meter(l ? l.pk : -120, l ? l.rm : -120, hold),
    E('div', { class: 'r db' }, E('span', {}, l ? `pk ${l.pk <= -119 ? '−∞' : l.pk.toFixed(1)} · rms ${l.rm <= -119 ? '−∞' : l.rm.toFixed(1)} dBFS` : '— dBFS'), E('span', { class: 'clip' + (l && l.clip ? ' on' : ''), title: 'Clip' })),
    E('div', { class: 'r' }, E('span', { class: 'db', style: st === 'MONITORING' ? 'color:var(--ok)' : st === 'SIGNAL LOSS' ? 'color:var(--bad)' : '' }, st),
      E('select', { onclick: (e) => e.stopPropagation(), onchange: (e) => setO(k, { input: e.target.value === '' ? null : +e.target.value }), title: 'Audio-interface input for this channel' }, E('option', { value: '' }, 'no input'), ...Array.from({ length: Math.max(2, W.nIn) }, (_, i) => E('option', { value: i, selected: t.input === i }, 'IN' + (i + 1))))),
    E('div', { class: 'scp', title: HONEST }, scp ? [E('b', { class: last.severity === 'critical' ? 'crit' : 'warn' }, '⚡ ' + last.type.replace('_', ' ')), `${Math.round((last.confidence || 0) * 100)}% · ${new Date(last.ts).toLocaleTimeString()} · ×${recent.length}`] : E('span', { class: 'hint' }, 'AUDIO ARTIFACT: none')),
    E('div', { class: 'r' }, lvl ? E('button', { class: 'b', style: 'padding:2px 10px', onclick: (e) => { e.stopPropagation(); am.log.ackAll(chKey(t)); feed(); } }, 'Ack') : E('span'), t.down ? E('span', { class: 'tag', style: 'background:#555;color:#fff' }, 'EQUIP OFFLINE') : E('span')));
}
function drawDrawer(T) {
  const t = T.find((x) => x.e.id === W.sel); if (!t) return drawer.replaceChildren();
  const cv = E('canvas', { width: 900, height: 150 }), wf = E('canvas', { width: 900, height: 120 }), sp = W.sp && W.sp.c === t.input ? W.sp : null;
  drawer.replaceChildren(E('div', { class: 'pnl' }, E('b', {}, `${t.name} — spectrum & waterfall`), ' ', E('span', { class: 'hint' }, sp ? `peak ${sp.peakHz.toFixed(0)} Hz @ ${sp.peakDb.toFixed(1)} dBFS · ${sp.binHz.toFixed(1)} Hz/bin` : 'NO INPUT / not monitoring'), cv, wf,
    E('div', { class: 'feed' }, ...am.log.r.filter((e) => e.ch === chKey(t)).slice(-8).reverse().map((e) => E('div', { class: e.severity }, `${new Date(e.ts).toLocaleTimeString()} ${e.type} ${e.severity}`)))));
  if (!sp) return; const g = cv.getContext('2d'); g.strokeStyle = '#f5c400'; g.beginPath(); const nb = sp.db.length;
  for (let x = 0; x < 900; x++) { const f = 20 * Math.pow(1000, x / 900), k = Math.min(nb - 1, Math.round(f / sp.binHz)), y = 150 - Math.max(0, Math.min(1, (sp.db[k] + 120) / 120)) * 150; x ? g.lineTo(x, y) : g.moveTo(x, y); } g.stroke();
  const h = (WF[t.e.id] ||= []); h.push(Float32Array.from({ length: 900 }, (_, x) => sp.db[Math.min(nb - 1, Math.round(20 * Math.pow(1000, x / 900) / sp.binHz))])); if (h.length > 120) h.shift();
  const w = wf.getContext('2d'); h.forEach((row, y) => row.forEach((v, x) => { const a = Math.max(0, Math.min(1, (v + 110) / 90)); w.fillStyle = `rgb(${a * 255},${a * a * 200},${(1 - a) * 90})`; w.fillRect(x, 119 - y, 1, 1); }));
}
const WF = {};
/* header tab + keyboard */
const mbh = document.querySelector('#monv .mbh'), mbg = document.querySelector('#monv .mbg');
const tab = E('button', { class: 'b g', id: 'lyTab', onclick: () => { const on = !root.classList.contains('on'); root.classList.toggle('on', on); if (mbg) mbg.style.display = on ? 'none' : ''; tab.classList.toggle('on', on); draw(); } }, 'WALL');
if (mbh) mbh.insertBefore(tab, mbh.children[1] || null);
addEventListener('keydown', (e) => { if (!root.classList.contains('on') || /INPUT|SELECT|TEXTAREA/.test(e.target.tagName) || e.ctrlKey || e.metaKey) return;
  if (e.key === 'f' || e.key === 'F') document.body.classList.toggle('lw'); else if (e.key === 'm' || e.key === 'M') { am.silence(!am.silenced); draw(); } else if (e.key === 'A') { am.log.ackAll(); feed(); } else if (e.key === '1') scene('A'); else if (e.key === '2') scene('B'); });
(async () => { const c = await get('cfg', 'main'); if (c) Object.assign(W.cfg, c); draw(); setInterval(() => { const a = document.activeElement; if (root.classList.contains('on') && !(a && root.contains(a) && /INPUT|SELECT/.test(a.tagName))) draw(); }, 250); })();
