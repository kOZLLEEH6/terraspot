/* Würfelohr · Ton
   detectHits: findet einzelne Aufpralle (kurze, helle Klicks) in einer Tonspur.
   synth: erzeugt für die Demo einen glaubhaften Ton aus simulierten Kontakten.
   peaks: verdichtet die Tonspur für die Wellenform. */
function audioFactory() {
  'use strict';

  function detectHits(x, sr) {
    const blk = Math.max(1, Math.round(sr / 1000)), nb = Math.floor(x.length / blk);
    if (nb < 50) return [];
    // Hochpass ~1,5 kHz: Würfelklicks sind hell, Rumpeln und Stimmen eher tief
    const env = new Float32Array(nb), rc = 1 / (2 * Math.PI * 1500), a = rc / (rc + 1 / sr);
    let yp = 0, xp = x[0];
    for (let b = 0; b < nb; b++) {
      let m = 0;
      for (let j = b * blk, e = j + blk; j < e; j++) {
        const xi = x[j], y = a * (yp + xi - xp);
        yp = y; xp = xi;
        const v = y < 0 ? -y : y;
        if (v > m) m = v;
      }
      env[b] = m;
    }
    const sorted = Float32Array.from(env).sort();
    const floor = Math.max(1e-5, sorted[Math.floor(nb * 0.25)]), top = sorted[nb - 1];
    // gleitender Median über 200 ms, alle 25 ms berechnet
    const step = 25, half = 100, med = new Float32Array(Math.ceil(nb / step) + 1);
    for (let s = 0; s < med.length; s++) {
      const lo = Math.max(0, s * step - half), hi = Math.min(nb, s * step + half);
      const w = env.slice(lo, hi).sort();
      med[s] = w.length ? w[w.length >> 1] : 0;
    }
    const hits = [];
    let last = -1e9;
    for (let k = 12; k < nb - 3; k++) {
      const v = env[k];
      const thr = Math.max(floor * 4, med[Math.round(k / step)] * 1.8, top * 0.04);
      if (v < thr) continue;
      let ok = true;
      for (let d = -3; d <= 3 && ok; d++) if (d && (env[k + d] > v || (d < 0 && env[k + d] === v))) ok = false;
      if (!ok) continue;
      let pre = Infinity;
      for (let j = k - 12; j <= k - 3; j++) if (env[j] < pre) pre = env[j];
      if (v < pre * 2) continue;
      if (k - last < 12) continue;
      hits.push({ t: (k * blk + blk / 2) / sr, a: v });
      last = k;
    }
    let mx = 0;
    for (const h of hits) if (h.a > mx) mx = h.a;
    for (const h of hits) h.a = mx ? h.a / mx : 0;
    return hits;
  }

  /* ev: [{t, v, s}] Zeit in s, Aufprallgeschwindigkeit in m/s, Fläche 0 Boden, 1 Decke, 2 Wand
     o: {dur, sr, seed, cupSpeed(t) -> m/s, thudAt} */
  function synth(ev, o) {
    const sr = o.sr, n = Math.ceil(o.dur * sr), x = new Float32Array(n);
    let s = (o.seed >>> 0) || 1;
    const rnd = () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
    const noise = () => rnd() + rnd() + rnd() - 1.5;
    // Raum und Becher, der über den Teppich schabt
    let lp = 0;
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      const sc = o.cupSpeed ? o.cupSpeed(t) : 0;
      lp += 0.08 * (noise() - lp);
      x[i] = noise() * 0.0025 + lp * (0.002 + 0.05 * sc);
    }
    const add = (t0, len, f) => {
      const i0 = Math.floor(t0 * sr), m = Math.min(n, i0 + Math.ceil(len * sr));
      for (let i = Math.max(0, i0); i < m; i++) x[i] += f((i - i0) / sr);
    };
    if (o.thudAt != null) {
      add(o.thudAt, 0.12, t => 0.35 * Math.sin(2 * Math.PI * 170 * t) * Math.exp(-t / 0.03) + 0.12 * noise() * Math.exp(-t / 0.006));
    }
    for (const e of ev) {
      const glass = e.s !== 0;
      const A = Math.min(0.9, 0.04 + 0.55 * e.v) * (glass ? 1 : 0.7);
      const f = glass ? 3200 + 2600 * rnd() : 1300 + 900 * rnd(), f2 = f * (1.6 + 0.5 * rnd());
      const tau = glass ? 0.006 + 0.006 * rnd() : 0.0025 + 0.002 * rnd(), ph = rnd() * 6.28;
      add(e.t, tau * 6, t => A * (0.55 * noise() * Math.exp(-t / 0.0012) +
        0.6 * Math.sin(2 * Math.PI * f * t + ph) * Math.exp(-t / tau) +
        0.25 * Math.sin(2 * Math.PI * f2 * t) * Math.exp(-t / (tau * 0.6))));
    }
    let mx = 0;
    for (let i = 0; i < n; i++) { const v = Math.abs(x[i]); if (v > mx) mx = v; }
    if (mx > 0.9) for (let i = 0; i < n; i++) x[i] *= 0.9 / mx;
    return x;
  }

  function peaks(x, cols) {
    const out = new Float32Array(cols * 2), per = x.length / cols;
    let mx = 1e-6;
    for (let c = 0; c < cols; c++) {
      let lo = 0, hi = 0;
      for (let i = Math.floor(c * per), e = Math.min(x.length, Math.floor((c + 1) * per)); i < e; i++) {
        const v = x[i];
        if (v < lo) lo = v;
        if (v > hi) hi = v;
      }
      out[2 * c] = lo; out[2 * c + 1] = hi;
      if (-lo > mx) mx = -lo;
      if (hi > mx) mx = hi;
    }
    for (let i = 0; i < out.length; i++) out[i] /= mx;
    return out;
  }

  return { detectHits, synth, peaks };
}
var WAudio = audioFactory();
if (typeof module !== 'undefined') module.exports = WAudio;
