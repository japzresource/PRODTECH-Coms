# LYVN wall for the PRODTECH Monitor Board

Additive module: `lyvn/` + `tests/`. The only change to the existing page is two lines in `index.html` (see `index.hook.diff`).

## Install
Copy `lyvn/` and `tests/` next to `index.html`, then apply `index.hook.diff` (or use the supplied `index.html`). Needs Chrome/Edge over HTTPS (GitHub Pages) or localhost.

## Connect and start
1. UMC202HD: XTUGA transmitter headphone out → interface Input 1 (L) and Input 2 (R). Phantom power off. Peaks around −12 to −6 dBFS.
2. Open Monitor Board → **WALL**. Press **Monitoring OFF** and allow microphone access (the browser needs this to list and open the interface).
3. Pick the UMC202HD in the device list, 48 kHz, then start again. Raw capture: echo cancellation, noise suppression and AGC are requested off.
4. On each tile choose its input (IN1 = IEM Mix L, IN2 = R). Tiles come from your Equipment list; performer and group come from Musicians (Part). Names, inputs and tags can be overridden per scene (A/B) and are stored in the browser's IndexedDB (`lyvn-wall`), on that PC only.

## Reading SNAP / CRACKLE / POP
The ⚡ slot on each tile (where Wavetool shows LOW RF) is an **AUDIO ARTIFACT** indicator, not RF.
- **SNAP**: very short, high-frequency-rich click (≤ 20 ms).
- **POP**: short low-frequency burst (8–150 ms).
- **CRACKLE**: ≥ 4 clicks within a 0.4 s gap, reported as ONE incident with a count.
- **UNKNOWN TRANSIENT**: 20–60 ms, ambiguous. Bursts longer than 60 ms are treated as music and ignored.
Warnings escalate to CRITICAL after 3 in 60 s (CRACKLE ≥ 8 is critical at once). Alerts latch until acknowledged. Muting sound never stops detection or logging.

## What audio-only monitoring cannot tell you
It sees the transmitter headphone output only. It cannot prove what the bodypack receives, cannot measure RF, and cannot tell whether a click came from the source, cable, interface or radio link. **The detector is not validated on real hardware.** Thresholds are fixed defaults; no calibration mode exists yet. Kick-like LF hits after silence can be flagged POP.

## Not built yet (cut for scope)
Calibration, per-event feedback labels, audio excerpt replay, frequency-response sweep/H1, real RF scanner input, history filters, L/R imbalance and TX-vs-RX comparison, device-pick persistence for hot-plug, chat toggle. RF Spectrum shows UNAVAILABLE.

## Tests
`node --test tests/lyvn.test.mjs`. Synthetic signals only; the 20 s "music-like" false-positive test is not real music.
