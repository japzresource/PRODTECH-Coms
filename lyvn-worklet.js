// Raw capture only: batches 128-frame quanta into 512-frame blocks and posts them straight to the DSP worker's port.
class LyvnCap extends AudioWorkletProcessor {
  constructor(o) { super(); this.n = o.processorOptions.n; this.B = 512; this.k = 0; this.bufs = null; this.out = null; this.port.onmessage = (e) => { this.out = e.data.port; }; }
  process(inputs) {
    const i = inputs[0]; if (!i || !i.length || !this.out) return true;
    if (!this.bufs) { this.bufs = Array.from({ length: this.n }, () => new Float32Array(this.B)); this.f0 = currentFrame; }
    for (let c = 0; c < this.n; c++) if (i[c]) this.bufs[c].set(i[c], this.k);
    this.k += 128;
    if (this.k >= this.B) { const b = this.bufs; this.out.postMessage({ f: this.f0, b }, b.map((x) => x.buffer)); this.bufs = null; this.k = 0; }
    return true;
  }
}
registerProcessor('lyvn-cap', LyvnCap);
