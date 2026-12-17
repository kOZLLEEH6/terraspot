/* Würfelohr · App
   Demo erzeugen, eigenes Video analysieren (Ton -> Hits, Bild -> Becherbewegung), Partikelfilter in Workern,
   synchrone Wiedergabe von Video/Kamerabild, Simulation und Zeitleiste, Vorhersage und Bilanz. */
{
  const $ = id => document.getElementById(id);
  const Ph = window.WPhys, Au = window.WAudio, DT = Ph.DT;
  const SR = 44100, M_TOTAL = 1500;
  const vid = $('vid'), camCv = $('cam'), right = $('right'), tlBox = $('tlBox'), tl = $('tl'), tctx = tl.getContext('2d');
  const S = {
    mode: 'demo', clip: null, res: null, idle: null, busy: false, playing: false, t: 0, tStart: 0, wallStart: 0,
    lastT: -1, dirty: true, userFace: 0, truth: 0, revealed: false, counted: null, ac: null, src: null, file: null,
  };

  /* ---------- Farben aus dem CSS (light-dark aufgelöst) ---------- */
  const probe = document.createElement('span');
  probe.style.display = 'none';
  document.body.appendChild(probe);
  const col = v => { probe.style.color = `var(${v})`; return getComputedStyle(probe).color; };
  let C = {};
  function readTheme() {
    C = { ink: col('--ink'), mute: col('--mute'), line: col('--line'), teal: col('--teal'), violet: col('--violet'), orange: col('--orange'), card: col('--card') };
    const m = C.card.match(/\d+(\.\d+)?/g) || [255, 255, 255];
    const dark = (+m[0] + +m[1] + +m[2]) / 3 < 128;
    if (views) views.sim.theme(dark, C.card, C.ink);
    S.dirty = true;
  }

  /* ---------- 3D ---------- */
  let views = null;
  try {
    if (window.THREE) {
      const VF = viewFactory(window.THREE, Ph);
      views = { sim: VF.simView($('sim')), cam: VF.camView(camCv) };
    }
  } catch (e) { views = null; }
  readTheme();
  new MutationObserver(readTheme).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'class', 'style'] });
  if (window.matchMedia) window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', readTheme);

  let tlW = 0, tlH = 0, dpr = 1;
  const resizeObs = new ResizeObserver(() => {
    dpr = Math.min(2, window.devicePixelRatio || 1);
    tlW = tlBox.clientWidth; tlH = tlBox.clientHeight;
    tl.width = Math.round(tlW * dpr); tl.height = Math.round(tlH * dpr);
    if (views) {
      views.sim.resize(right.clientWidth, right.clientHeight);
      views.cam.resize($('left').clientWidth, $('left').clientHeight);
    }
    S.dirty = true;
  });
  resizeObs.observe(tlBox);
  resizeObs.observe(right);
  resizeObs.observe($('left'));

  /* ---------- kleine Helfer ---------- */
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const sgn = v => (v >= 0 ? '+' : '−') + Math.abs(v).toFixed(2);
  function status(txt) { $('status').textContent = txt || ''; }
  function busy(on, txt, f) {
    $('busy').hidden = !on;
    if (txt) $('busyText').textContent = txt;
    if (f != null) $('busyBar').style.width = (clamp(f, 0, 1) * 100).toFixed(1) + '%';
  }
  const PIPS = {
    1: [[50, 50]], 2: [[29, 71], [71, 29]], 3: [[29, 71], [50, 50], [71, 29]], 4: [[29, 29], [29, 71], [71, 29], [71, 71]],
    5: [[29, 29], [29, 71], [50, 50], [71, 29], [71, 71]], 6: [[29, 27], [29, 50], [29, 73], [71, 27], [71, 50], [71, 73]],
  };
  function dieSVG(v) {
    const box = '<rect x="5" y="5" width="90" height="90" rx="18" fill="var(--card)" stroke="var(--ink)" stroke-width="3"/>';
    if (!PIPS[v]) return box + '<text x="50" y="64" text-anchor="middle" font-size="42" font-weight="700" fill="var(--mute)">?</text>';
    return box + PIPS[v].map(([x, y]) => `<circle cx="${x}" cy="${y}" r="8.5" fill="var(--ink)"/>`).join('');
  }
  function idleRec(face) {
    const q = Ph.startQuat(face || 1, 0.55);
    return Float32Array.of(0, Ph.HALF, 0, q[0], q[1], q[2], q[3], 0, 0, 0);
  }

  /* ---------- Bilanz ---------- */
  const KEY = 'wuerfelohr-bilanz-v1';
  let stats = { real: [0, 0], demo: [0, 0] };
  try { const s = JSON.parse(localStorage.getItem(KEY)); if (s && s.real && s.demo) stats = s; } catch (e) { /* ohne Speicher */ }
  function saveStats() { try { localStorage.setItem(KEY, JSON.stringify(stats)); } catch (e) { /* egal */ } }
  function showStats() {
    const fmt = (s, name) => s[1] ? `${name}: ${s[0]} von ${s[1]} richtig · ${Math.round(s[0] / s[1] * 100)} %` : `${name}: noch keine`;
    $('statReal').textContent = fmt(stats.real, 'Echte Würfe');
    $('statDemo').textContent = fmt(stats.demo, 'Demo');
    $('barReal').style.width = (stats.real[1] ? stats.real[0] / stats.real[1] * 100 : 0) + '%';
    $('barDemo').style.width = (stats.demo[1] ? stats.demo[0] / stats.demo[1] * 100 : 0) + '%';
  }

  /* ---------- Bedienelemente ---------- */
  function renderStartFace() {
    const demo = S.mode === 'demo', cur = demo ? (S.clip ? S.clip.face : 0) : S.userFace;
    $('faceLbl').textContent = demo ? 'Demo: diese Zahl lag vor dem Schütteln oben' : 'Welche Zahl lag vor dem Schütteln oben?';
    $('startFace').innerHTML = [0, 1, 2, 3, 4, 5, 6].map(v =>
      `<button type="button" data-v="${v}" aria-pressed="${v === cur}" ${demo ? 'disabled' : ''} aria-label="${v ? 'oben ' + v : 'unbekannt'}">${v || '?'}</button>`).join('');
  }
  $('startFace').addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b || S.mode !== 'real') return;
    S.userFace = +b.dataset.v;
    renderStartFace();
    if (S.clip && S.clip.cup && !S.busy) $('redo').disabled = false;
  });
  $('faces').innerHTML = [1, 2, 3, 4, 5, 6].map(v =>
    `<button type="button" data-v="${v}" aria-pressed="false" aria-label="oben ${v}"><svg viewBox="0 0 100 100">${dieSVG(v)}</svg></button>`).join('');
  $('faces').addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b || !S.res || S.mode !== 'real') return;
    setTruth(+b.dataset.v);
  });

  function setPred(res) {
    if (!res) {
      $('predDie').innerHTML = dieSVG(0);
      $('predNum').textContent = '–';
      $('predSub').textContent = S.busy ? 'wird berechnet' : 'noch kein Wurf';
      $('dist').innerHTML = '';
      $('revealBox').hidden = true;
      $('verdict').textContent = '';
      $('verdict').className = '';
      return;
    }
    $('predDie').innerHTML = dieSVG(res.pred);
    $('predNum').textContent = res.pred;
    $('predSub').textContent = `Sicherheit ${Math.round(res.conf * 100)} %`;
    $('dist').innerHTML = [1, 2, 3, 4, 5, 6].map(f =>
      `<div class="${f === res.pred ? 'on' : ''}"><span>${f}</span><span class="b"><i style="width:${(res.dist[f] * 100).toFixed(1)}%"></i></span><em>${Math.round(res.dist[f] * 100)} %</em></div>`).join('');
    $('revealBox').hidden = S.mode !== 'real';
  }

  function setTruth(v) {
    S.truth = v;
    const hit = v === S.res.pred;
    const bucket = S.mode === 'real' ? stats.real : stats.demo;
    if (S.counted) { bucket[0] -= S.counted.hit ? 1 : 0; bucket[1] -= 1; }
    bucket[0] += hit ? 1 : 0; bucket[1] += 1;
    S.counted = { hit };
    saveStats();
    showStats();
    for (const b of $('faces').querySelectorAll('button')) b.setAttribute('aria-pressed', String(+b.dataset.v === v));
    const vd = $('verdict');
    vd.textContent = hit ? `Treffer. Die ${v} lag oben.` : `Daneben. Oben lag die ${v}, vorhergesagt war die ${S.res.pred}.`;
    vd.className = hit ? 'good' : 'bad';
    S.dirty = true;
  }

  /* ---------- Wiedergabe ---------- */
  function ensureCtx() {
    try {
      if (!S.ac) { const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return null; S.ac = new AC(); }
      if (S.ac.state === 'suspended') S.ac.resume();
    } catch (e) { return null; }
    return S.ac;
  }
  function stopAudio() { if (S.src) { try { S.src.stop(); } catch (e) { /* schon gestoppt */ } S.src = null; } }
  function startAudio(t) {
    const ac = ensureCtx(), c = S.clip;
    if (!ac || !c) return;
    stopAudio();
    try {
      if (!c.abuf) { c.abuf = ac.createBuffer(1, c.audio.length, c.sr); c.abuf.getChannelData(0).set(c.audio); }
      const s = ac.createBufferSource();
      s.buffer = c.abuf;
      s.connect(ac.destination);
      s.start(0, Math.max(0, t));
      S.src = s;
    } catch (e) { S.src = null; }
  }
  function now() {
    if (!S.clip) return 0;
    if (S.mode === 'real') return vid.currentTime || 0;
    if (!S.playing) return S.t;
    const t = S.tStart + (performance.now() - S.wallStart) / 1000;
    if (t >= S.clip.dur) { S.playing = false; S.t = S.clip.dur; stopAudio(); playLabel(); return S.t; }
    return t;
  }
  function play(silent) {
    if (!S.clip || S.busy) return;
    if (S.mode === 'real') {
      if (vid.ended || vid.currentTime >= (vid.duration || 0) - 0.05) vid.currentTime = 0;
      vid.muted = !!silent;
      vid.play().catch(() => {});
      return;
    }
    if (S.t >= S.clip.dur - 0.05) S.t = 0;
    S.playing = true; S.tStart = S.t; S.wallStart = performance.now();
    if (!silent) startAudio(S.t); else stopAudio();
    playLabel();
  }
  function pause() {
    if (S.mode === 'real') { vid.pause(); return; }
    S.t = now(); S.playing = false; stopAudio(); playLabel();
  }
  function isPlaying() { return S.mode === 'real' ? !vid.paused && !vid.ended : S.playing; }
  function playLabel() { $('play').textContent = isPlaying() ? 'Pause' : 'Abspielen mit Ton'; }
  function seek(t) {
    if (!S.clip) return;
    t = clamp(t, 0, S.clip.dur);
    if (views) views.sim.clearFx();
    if (S.mode === 'real') { vid.currentTime = t; return; }
    S.t = t;
    if (S.playing) { S.tStart = t; S.wallStart = performance.now(); if (S.src) startAudio(t); }
    S.dirty = true;
  }
  $('play').addEventListener('click', () => { ensureCtx(); if (isPlaying()) pause(); else play(false); });
  for (const ev of ['play', 'pause', 'ended', 'seeked']) vid.addEventListener(ev, () => { playLabel(); S.dirty = true; });

  /* ---------- Zeitleiste ---------- */
  function tlGeom() {
    const L = tlW < 520 ? 62 : 104, R = tlW - 12, top = 26, axis = 18, lane = tlH - top - axis - 4;
    return { L, R, PW: Math.max(10, R - L), top, axis, lane, aC: top + lane * 0.2, aH: lane * 0.19, hC: top + lane * 0.57, hH: lane * 0.12, sC: top + lane * 0.85, sH: lane * 0.12 };
  }
  function drawTL(t) {
    const g = tctx, c = S.clip;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, tlW, tlH);
    if (!c || tlW < 40) return;
    const G = tlGeom(), X = s => G.L + s / c.dur * G.PW, narrow = tlW < 520;
    g.font = '11px "JetBrains Mono", ui-monospace, monospace';
    g.textBaseline = 'middle';
    g.fillStyle = C.mute;
    g.fillText(narrow ? 'Audio' : 'Echtes Audio', 10, G.aC);
    g.fillText(narrow ? 'Hits' : 'Erkannte Hits', 10, G.hC);
    g.fillText(narrow ? 'Sim' : 'Sim-Kontakte', 10, G.sC);
    // Simulationsfenster
    const w0 = X(c.t0), w1 = X(c.t0 + (c.n + c.settle) * DT);
    g.fillStyle = C.orange;
    g.globalAlpha = 0.07;
    g.fillRect(w0, G.top - 6, w1 - w0, G.lane + 6);
    g.globalAlpha = 1;
    g.strokeStyle = C.line;
    g.lineWidth = 1;
    g.beginPath();
    for (const y of [G.aC, G.hC, G.sC]) { g.moveTo(G.L, y + 0.5); g.lineTo(G.R, y + 0.5); }
    g.stroke();
    const cx = X(t);
    const data = () => {
      const pk = c.peaks, cols = pk.length / 2;
      g.strokeStyle = C.teal;
      g.beginPath();
      for (let px = 0; px < G.PW; px++) {
        const c0 = Math.floor(px / G.PW * cols), c1 = Math.max(c0 + 1, Math.floor((px + 1) / G.PW * cols));
        let lo = 0, hi = 0;
        for (let k = c0; k < c1 && k < cols; k++) { if (pk[2 * k] < lo) lo = pk[2 * k]; if (pk[2 * k + 1] > hi) hi = pk[2 * k + 1]; }
        g.moveTo(G.L + px + 0.5, G.aC - Math.max(0.5, hi * G.aH));
        g.lineTo(G.L + px + 0.5, G.aC - Math.min(-0.5, lo * G.aH));
      }
      g.stroke();
      g.lineWidth = 1.5;
      g.strokeStyle = C.violet;
      g.beginPath();
      for (const h of c.hits) {
        const x = Math.round(X(h.t)) + 0.5, hh = (0.3 + 0.7 * Math.sqrt(h.a)) * G.hH;
        g.moveTo(x, G.hC - hh); g.lineTo(x, G.hC + hh);
      }
      g.stroke();
      if (S.res) {
        g.strokeStyle = C.orange;
        g.beginPath();
        for (const e of S.res.ev) {
          const x = Math.round(X(e.t)) + 0.5, hh = (0.3 + 0.7 * Math.sqrt(Math.min(1, e.v / 1.0))) * G.sH;
          g.moveTo(x, G.sC - hh); g.lineTo(x, G.sC + hh);
        }
        g.stroke();
      }
      g.lineWidth = 1;
    };
    g.globalAlpha = 0.28;
    data();
    g.globalAlpha = 1;
    g.save();
    g.beginPath();
    g.rect(G.L, 0, Math.max(0, cx - G.L), tlH);
    g.clip();
    data();
    g.restore();
    // Achse
    g.fillStyle = C.mute;
    g.textAlign = 'center';
    const stepS = [1, 2, 5, 10, 20].find(s => G.PW / (c.dur / s) >= 46) || 30;
    for (let s = 0; s <= c.dur + 1e-6; s += stepS) g.fillText(`${s} s`, X(s), tlH - 10);
    // Cursor und Zähler
    g.strokeStyle = C.ink;
    g.beginPath();
    g.moveTo(Math.round(cx) + 0.5, G.top - 8);
    g.lineTo(Math.round(cx) + 0.5, tlH - G.axis);
    g.stroke();
    g.fillStyle = C.ink;
    g.beginPath();
    g.moveTo(cx - 5, G.top - 11); g.lineTo(cx + 5, G.top - 11); g.lineTo(cx, G.top - 4);
    g.fill();
    let k = 0;
    for (const h of c.hits) if (h.t <= t) k++;
    g.textAlign = 'right';
    g.fillText(`Hits ${k} / ${c.hits.length}`, G.R, 8);
    g.textAlign = 'left';
  }
  let dragging = false;
  const tlSeek = e => {
    if (!S.clip) return;
    const r = tl.getBoundingClientRect(), G = tlGeom();
    seek((e.clientX - r.left - G.L) / G.PW * S.clip.dur);
  };
  tlBox.addEventListener('pointerdown', e => { dragging = true; tlBox.setPointerCapture(e.pointerId); tlSeek(e); });
  tlBox.addEventListener('pointermove', e => { if (dragging) tlSeek(e); });
  tlBox.addEventListener('pointerup', () => { dragging = false; });
  tlBox.addEventListener('pointercancel', () => { dragging = false; });

  /* ---------- Bild pro Frame ---------- */
  const chipL = $('chipL'), chipR = $('chipR'), vlab = $('vlab'), lead = $('leadLine');
  function chip(el, txt, cls) {
    if (el.textContent !== txt) el.textContent = txt;
    el.className = 'chip' + (cls ? ' ' + cls : '');
  }
  function render(t, tPrev) {
    const c = S.clip;
    if (!c) return;
    const tEnd = c.t0 + c.n * DT;
    // Demo: Aufdecken, sobald der Becher oben ist
    if (S.mode === 'demo' && S.res && !S.revealed && t >= c.liftAt + 0.3) { S.revealed = true; setTruth(c.gt.top); }
    const shown = S.mode === 'demo' ? S.revealed && t >= c.liftAt + 0.3 : S.truth && t >= tEnd;
    const hitCls = S.res && S.truth && shown ? (S.truth === S.res.pred ? 'good' : 'bad') : '';

    if (S.mode === 'demo') {
      chip(chipL, t < c.downAt ? `Start · oben ${c.face}` : t < c.liftAt + 0.3 ? 'Becher schütteln' : `echt oben: ${c.gt.top}`);
    } else {
      chip(chipL, t < c.t0 ? (S.userFace ? `Start · oben ${S.userFace}` : 'Start') : t < tEnd ? 'Becher schütteln' : S.truth ? `echt oben: ${S.truth}` : 'Becher abheben');
    }
    let rtxt = t < c.t0 ? 'Sim-Start' : 'Becherbewegung';
    if (S.res && t >= tEnd) rtxt = `Sim oben: ${S.res.pred}` + (shown ? (S.truth === S.res.pred ? ' · Treffer' : ' · daneben') : '');
    chip(chipR, rtxt, t >= tEnd ? hitCls : '');

    if (views) {
      const rec = S.res ? S.res.rec : S.idle, k = Math.round((t - c.t0) / (2 * DT));
      if (S.res && t > tPrev && t - tPrev < 0.25) {
        for (const e of S.res.ev) if (e.t > tPrev && e.t <= t) views.sim.flash(e.x, e.z, e.s === 2, t);
      }
      const v = views.sim.pose(rec, k, t);
      views.sim.render();
      const o = clamp(k, 0, rec.length / 10 - 1) * 10;
      $('rimv').textContent = `${sgn(rec[o + 7] * 100)}, ${sgn(rec[o + 8] * 100)}`;
      vlab.textContent = `Würfel · v ${(S.res ? v : 0).toFixed(2)} m/s`;
      const [x, y] = views.sim.project(right), rw = right.clientWidth;
      if (isFinite(x) && isFinite(y)) {
      const lx = clamp(x + 32, 6, rw - vlab.offsetWidth - 6), ly = clamp(y - 58, 26, right.clientHeight - 60);
      vlab.style.transform = `translate(${lx.toFixed(1)}px,${ly.toFixed(1)}px)`;
      lead.setAttribute('points', `${x.toFixed(1)},${y.toFixed(1)} ${(x + 16).toFixed(1)},${(ly + 10).toFixed(1)} ${lx.toFixed(1)},${(ly + 10).toFixed(1)}`);
      }
      if (S.mode === 'demo') {
        const lift = t < c.downAt ? 1 - clamp((t - c.downAt + 0.5) / 0.5, 0, 1) : clamp((t - c.liftAt) / 0.6, 0, 1);
        views.cam.pose(c.gt.rec, k, lift, t);
        views.cam.render();
      }
    }
    drawTL(t);
  }
  function frame() {
    requestAnimationFrame(frame);
    const t = now();
    if (t === S.lastT && !S.dirty) return;
    S.dirty = false;
    render(t, S.lastT);
    S.lastT = t;
  }

  /* ---------- Rechnen: Partikelfilter in Workern ---------- */
  let workersP = null;
  function getWorkers() {
    if (workersP) return workersP;
    workersP = (async () => {
      const n = clamp((navigator.hardwareConcurrency || 2) - 1, 1, 4);
      let url;
      try { url = URL.createObjectURL(new Blob(['(' + physicsFactory.toString() + ')(self);'], { type: 'text/javascript' })); } catch (e) { return []; }
      const ws = [];
      for (let i = 0; i < n; i++) { try { ws.push(new Worker(url)); } catch (e) { break; } }
      const ok = await Promise.all(ws.map(w => new Promise(res => {
        const tm = setTimeout(() => res(false), 3000);
        w.onmessage = e => { if (e.data && e.data.type === 'pong') { clearTimeout(tm); w.onmessage = null; res(true); } };
        w.onerror = () => { clearTimeout(tm); res(false); };
        w.postMessage({ type: 'ping' });
      })));
      return ws.filter((w, i) => { if (!ok[i]) w.terminate(); return ok[i]; });
    })();
    return workersP;
  }
  async function runFilter(o, prog) {
    const ws = await getWorkers();
    if (!ws.length) {
      prog(0.05);
      await sleep(40);
      const r = Ph.filter(Object.assign({}, o, { M: 500, seed: (Math.random() * 1e9) | 0 }), null);
      return { dist: r.dist, paths: r.paths };
    }
    const per = Math.ceil(M_TOTAL / ws.length), fs = ws.map(() => 0);
    const results = await Promise.all(ws.map((w, i) => new Promise(res => {
      const id = Math.random();
      const on = e => {
        const d = e.data;
        if (!d || d.id !== id) return;
        if (d.type === 'prog') { fs[i] = d.f; prog(fs.reduce((a, b) => a + b, 0) / ws.length); }
        else if (d.type === 'done') { w.removeEventListener('message', on); res(d.res); }
      };
      w.addEventListener('message', on);
      w.postMessage({ type: 'filter', id, o: Object.assign({}, o, { M: per, seed: (Math.random() * 1e9) | 0 }) });
    })));
    const dist = [0, 0, 0, 0, 0, 0, 0], paths = {};
    for (const r of results) {
      for (let f = 1; f <= 6; f++) dist[f] += r.dist[f] / results.length;
      for (const f in r.paths) if (!paths[f] || r.paths[f].sc > paths[f].sc) paths[f] = r.paths[f];
    }
    return { dist, paths };
  }

  let job = 0;
  async function analyze(c) {
    const my = ++job, tol = c.kind === 'demo' ? 0.012 : 0.016;
    S.busy = true; S.res = null; S.truth = 0; S.revealed = false; S.counted = null; S.dirty = true;
    $('redo').disabled = true;
    setPred(null);
    busy(true, `Simuliere 0 / ${M_TOTAL} Würfel`, 0);
    const tw = c.t0 + (c.n + c.settle) * DT;
    const hits = Float64Array.from(c.hits.filter(h => h.t >= c.t0 - 0.02 && h.t <= tw).map(h => h.t - c.t0));
    const o = { cup: c.cup, n: c.n, settle: c.settle, hits, tol, face: c.face, fixScale: c.kind === 'demo', jitter: c.kind === 'demo' ? 0.15 : 0.3 };
    const out = await runFilter(o, f => { if (my === job) busy(true, `Simuliere ${Math.round(f * M_TOTAL)} / ${M_TOTAL} Würfel`, f); });
    if (my !== job) return false;
    let pred = 1;
    for (let f = 2; f <= 6; f++) if (out.dist[f] > out.dist[pred]) pred = f;
    if (!out.paths[pred]) pred = +Object.keys(out.paths)[0];
    const rp = Ph.replay(out.paths[pred], c.cup, c.n, c.settle);
    const ev = [];
    for (let j = 0; j < rp.ev.length; j += 5) ev.push({ t: c.t0 + rp.ev[j], v: rp.ev[j + 1], s: rp.ev[j + 2], x: rp.ev[j + 3], z: rp.ev[j + 4] });
    const m = Ph.match(hits, rp.ev, 0, tol);
    S.res = { dist: out.dist, pred: rp.top, conf: out.dist[rp.top], rec: rp.rec, ev, m: m.m, S: m.S, H: hits.length };
    S.busy = false;
    busy(false);
    setPred(S.res);
    $('foot').textContent = `${c.hits.length} Hits im Ton erkannt · ${m.m} von ${m.S} Sim-Kontakten liegen auf einem echten Hit (±${Math.round(tol * 1000)} ms)` +
      (c.kind === 'real' && !c.tracked ? ' · Becherbewegung aus dem Ton geschätzt' : '');
    if (S.mode === 'real') $('redo').disabled = false;
    S.dirty = true;
    return true;
  }

  /* ---------- Demo ---------- */
  function makeDemo(seed) {
    const r = Ph.rng(seed), pre = 1.2, T = 5.4, settleS = 1.0;
    const n = Math.round(T / DT), settle = Math.round(settleS / DT), cup = new Float32Array(2 * n);
    const f1 = 4 + 2 * r(), f2 = 4 + 2 * r(), p1 = r() * 6, p2 = r() * 6, A = 0.02 + 0.012 * r(), ell = 0.5 + 0.4 * r();
    const burst = (t, a, b) => (t > a && t < b ? Math.pow(Math.sin(Math.PI * (t - a) / (b - a)), 0.7) : 0);
    for (let i = 0; i < n; i++) {
      const t = i * DT, env = burst(t, 0.25, 2.35) + burst(t, 2.9, 5.0);
      cup[2 * i] = A * env * Math.sin(2 * Math.PI * f1 * t + p1);
      cup[2 * i + 1] = ell * A * env * Math.sin(2 * Math.PI * f2 * t + p2);
    }
    const face = 1 + Math.floor(r() * 6);
    const gp = Ph.randomParams(r, { face, fixScale: true });
    gp.off = 0;
    const gt = Ph.simulate(gp, cup, n, settle, true);
    const downAt = 1.0, liftAt = pre + T + settleS + 0.3, dur = liftAt + 0.6 + 1.8;
    const evs = [];
    for (let j = 0; j < gt.ev.length; j += 5) evs.push({ t: pre + gt.ev[j], v: gt.ev[j + 1], s: gt.ev[j + 2] });
    const cupSpeed = t => {
      const i = Math.round((t - pre) / DT);
      return i < 1 || i >= n ? 0 : Math.hypot(cup[2 * i] - cup[2 * i - 2], cup[2 * i + 1] - cup[2 * i - 1]) / DT;
    };
    const audio = Au.synth(evs, { dur, sr: SR, seed: seed * 7 + 1, thudAt: downAt, cupSpeed });
    return {
      kind: 'demo', dur, audio, sr: SR, peaks: Au.peaks(audio, 1600), hits: Au.detectHits(audio, SR),
      t0: pre, n, settle, cup, face, gt: { rec: gt.rec, top: gt.top }, downAt, liftAt,
    };
  }
  async function newDemo(withSound) {
    if (withSound) ensureCtx();
    pause();
    vid.pause();
    S.mode = 'demo';
    vid.hidden = true;
    camCv.hidden = false;
    $('redo').disabled = true;
    const c = makeDemo((Math.random() * 1e9) | 0);
    S.clip = c; S.t = 0; S.idle = idleRec(c.face);
    renderStartFace();
    status('Demo: Physik und Ton sind simuliert, die Vorhersage kennt nur Ton und Becherbewegung.');
    if (views) views.sim.clearFx();
    const ok = await analyze(c);
    if (ok && S.clip === c) play(!withSound);
  }
  $('demo').addEventListener('click', () => newDemo(true));

  /* ---------- Eigenes Video ---------- */
  async function decode(file) {
    const buf = await file.arrayBuffer();
    const OAC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    const ctx = new OAC(1, 2, SR);
    const ab = await new Promise((res, rej) => {
      const p = ctx.decodeAudioData(buf, res, rej);
      if (p && p.then) p.then(res, rej);
    });
    const x = new Float32Array(ab.length);
    for (let ch = 0; ch < ab.numberOfChannels; ch++) {
      const d = ab.getChannelData(ch);
      for (let i = 0; i < x.length; i++) x[i] += d[i] / ab.numberOfChannels;
    }
    return { x, sr: ab.sampleRate };
  }
  function waitEvent(el, names, ms) {
    return new Promise(res => {
      const done = ok => { clearTimeout(tm); for (const n of names) el.removeEventListener(n, h); res(ok); };
      const h = e => done(e.type !== 'error');
      const tm = setTimeout(() => done(false), ms);
      for (const n of names) el.addEventListener(n, h);
    });
  }
  async function seekTo(v, t) {
    if (Math.abs(v.currentTime - t) < 0.01) return;
    const p = waitEvent(v, ['seeked', 'error'], 3000);
    v.currentTime = t;
    await p;
  }

  // Becher im Bild verfolgen: Blockvergleich Bild zu Bild in 160 px Breite
  async function trackCup(v, t0, t1, n, prog) {
    if (!v.videoWidth || !v.videoHeight) return null;
    const W = 160, H = Math.max(48, Math.round(W * v.videoHeight / v.videoWidth));
    const cv = document.createElement('canvas');
    cv.width = W; cv.height = H;
    const g = cv.getContext('2d', { willReadFrequently: true });
    const F = [], T = [];
    let lastMt = -1;
    const grab = mt => {
      if (mt === lastMt) return;
      lastMt = mt;
      g.drawImage(v, 0, 0, W, H);
      const d = g.getImageData(0, 0, W, H).data, f = new Uint8Array(W * H);
      for (let i = 0; i < f.length; i++) f[i] = (d[4 * i] * 77 + d[4 * i + 1] * 150 + d[4 * i + 2] * 29) >> 8;
      F.push(f); T.push(mt);
    };
    v.muted = true;
    v.pause();
    await seekTo(v, Math.max(0, t0 - 0.1));
    try { v.playbackRate = 2; } catch (e) { /* nicht unterstützt */ }
    let done = false;
    const finished = new Promise(res => {
      const stop = () => { if (!done) { done = true; res(); } };
      const onFrame = (_, meta) => {
        if (done) return;
        const mt = meta && meta.mediaTime != null ? meta.mediaTime : v.currentTime;
        try { grab(mt); } catch (e) { stop(); return; }
        prog(clamp((mt - t0) / (t1 - t0), 0, 1));
        if (mt >= t1 || v.ended) { stop(); return; }
        schedule();
      };
      const schedule = () => (v.requestVideoFrameCallback ? v.requestVideoFrameCallback(onFrame) : requestAnimationFrame(() => onFrame(0, null)));
      v.addEventListener('ended', stop, { once: true });
      setTimeout(stop, ((t1 - t0) + 10) * 1000);
      schedule();
    });
    try { await v.play(); } catch (e) { try { v.playbackRate = 1; } catch (er) { /* egal */ } return null; }
    await finished;
    v.pause();
    try { v.playbackRate = 1; } catch (e) { /* egal */ }
    if (F.length < 6) return null;
    return motionToCup(F, T, W, H, t0, n);
  }
  function motionToCup(F, T, W, H, t0, n) {
    const K = F.length, E = new Float32Array(W * H);
    for (let k = 1; k < K; k++) { const a = F[k - 1], b = F[k]; for (let i = 0; i < E.length; i++) E[i] += Math.abs(a[i] - b[i]); }
    // Kastenunschärfe, dann Ort der stärksten Bewegung
    const tmp = new Float32Array(E.length), rad = 6;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { let s = 0; for (let d = -rad; d <= rad; d++) s += E[y * W + clamp(x + d, 0, W - 1)]; tmp[y * W + x] = s; }
    let mx = W / 2, my = H / 2, best = -1;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      let s = 0;
      for (let d = -rad; d <= rad; d++) s += tmp[clamp(y + d, 0, H - 1) * W + x];
      if (s > best) { best = s; mx = x; my = y; }
    }
    const B = clamp(Math.round(Math.min(W, H) * 0.3), 20, 60) & ~1, RS = 14;
    if (W < B + 2 * RS + 4 || H < B + 2 * RS + 4) return null;
    let cx = mx, cy = my;
    const px = [0], py = [0];
    for (let k = 1; k < K; k++) {
      const a = F[k - 1], b = F[k];
      const x0 = clamp(Math.round(cx - B / 2), RS + 1, W - B - RS - 2), y0 = clamp(Math.round(cy - B / 2), RS + 1, H - B - RS - 2);
      const sad = (dx, dy) => {
        let s = 0;
        for (let y = 0; y < B; y += 2) {
          const ra = (y0 + y) * W + x0, rb = (y0 + y + dy) * W + x0 + dx;
          for (let x = 0; x < B; x += 2) { const d = a[ra + x] - b[rb + x]; s += d < 0 ? -d : d; }
        }
        return s;
      };
      let bs = Infinity, bx = 0, by = 0;
      for (let dy = -RS; dy <= RS; dy += 2) for (let dx = -RS; dx <= RS; dx += 2) { const s = sad(dx, dy); if (s < bs) { bs = s; bx = dx; by = dy; } }
      const cx0 = bx, cy0 = by;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const X = cx0 + dx, Y = cy0 + dy;
        if (Math.abs(X) > RS || Math.abs(Y) > RS) continue;
        const s = sad(X, Y);
        if (s < bs) { bs = s; bx = X; by = Y; }
      }
      let sx = 0, sy = 0;
      if (Math.abs(bx) < RS) { const l = sad(bx - 1, by), r = sad(bx + 1, by), d = l - 2 * bs + r; if (d > 0) sx = clamp(0.5 * (l - r) / d, -0.5, 0.5); }
      if (Math.abs(by) < RS) { const u = sad(bx, by - 1), w = sad(bx, by + 1), d = u - 2 * bs + w; if (d > 0) sy = clamp(0.5 * (u - w) / d, -0.5, 0.5); }
      px.push(px[k - 1] + bx + sx);
      py.push(py[k - 1] + by + sy);
      cx = clamp(cx + bx, B / 2, W - B / 2);
      cy = clamp(cy + by, B / 2, H - B / 2);
    }
    // glätten, langsame Drift entfernen
    const smooth = a => a.map((v, i) => 0.25 * a[Math.max(0, i - 1)] + 0.5 * v + 0.25 * a[Math.min(a.length - 1, i + 1)]);
    const fps = (K - 1) / Math.max(0.01, T[K - 1] - T[0]), win = Math.max(3, Math.round(fps * 1.2));
    const hp = a => a.map((v, i) => {
      let s = 0, c = 0;
      for (let j = Math.max(0, i - win); j <= Math.min(a.length - 1, i + win); j++) { s += a[j]; c++; }
      return v - s / c;
    });
    const X = hp(smooth(px)), Y = hp(smooth(py));
    const mpp = 0.085 / (0.45 * W); // Becher ≈ 45 % der Bildbreite ≈ 8,5 cm
    const cup = new Float32Array(2 * n);
    let j = 0, x0 = null, z0 = null;
    for (let i = 0; i < n; i++) {
      const t = t0 + i * DT;
      while (j < K - 2 && T[j + 1] < t) j++;
      const f = clamp((t - T[j]) / Math.max(1e-6, T[j + 1] - T[j]), 0, 1);
      const x = (X[j] + (X[j + 1] - X[j]) * f) * mpp, z = (Y[j] + (Y[j + 1] - Y[j]) * f) * mpp;
      if (x0 === null) { x0 = x; z0 = z; }
      cup[2 * i] = clamp(x - x0, -0.08, 0.08);
      cup[2 * i + 1] = clamp(z - z0, -0.08, 0.08);
    }
    return cup;
  }
  // Notlösung ohne lesbares Bild: Schüttelbewegung aus der Lautstärke
  function audioCup(x, sr, t0, n) {
    const env = new Float32Array(n), half = Math.round(0.02 * sr);
    let mx = 1e-9;
    for (let i = 0; i < n; i++) {
      const c = Math.round((t0 + i * DT) * sr);
      let s = 0, k = 0;
      for (let j = Math.max(0, c - half); j < Math.min(x.length, c + half); j += 8) { s += x[j] * x[j]; k++; }
      env[i] = k ? Math.sqrt(s / k) : 0;
      if (env[i] > mx) mx = env[i];
    }
    const cup = new Float32Array(2 * n), w = Math.round(0.15 / DT);
    let acc = 0;
    for (let i = 0; i < n; i++) {
      acc += env[i] - (i >= w ? env[i - w] : 0);
      const a = 0.028 * Math.min(1, acc / Math.min(i + 1, w) / mx * 1.3), t = i * DT;
      cup[2 * i] = a * Math.sin(2 * Math.PI * 4.6 * t);
      cup[2 * i + 1] = 0.6 * a * Math.sin(2 * Math.PI * 4.1 * t + 1.1);
    }
    return cup;
  }

  async function loadFile(file) {
    if (!file) return;
    if (!/^video\//.test(file.type) && !/\.(mp4|mov|m4v|webm|3gp|mkv)$/i.test(file.name || '')) { status('Das ist kein Video.'); return; }
    ensureCtx();
    pause();
    job++;
    S.mode = 'real'; S.file = file; S.clip = null; S.res = null; S.truth = 0; S.counted = null; S.busy = true;
    camCv.hidden = true;
    vid.hidden = false;
    if (vid.src) URL.revokeObjectURL(vid.src);
    vid.src = URL.createObjectURL(file);
    vid.muted = true;
    renderStartFace();
    setPred(null);
    $('redo').disabled = true;
    $('foot').textContent = file.name || 'Video';
    busy(true, 'Ton wird gelesen …', 0.02);
    status('Ton wird gelesen …');
    let au = null;
    try { au = await decode(file); } catch (e) { au = null; }
    await (vid.readyState >= 1 ? Promise.resolve(true) : waitEvent(vid, ['loadedmetadata', 'error'], 8000));
    if (!au || !au.x.length) {
      S.busy = false; busy(false);
      status('Die Tonspur ließ sich nicht lesen. Versuch eine MP4-Datei oder nimm direkt über „Video aufnehmen“ auf.');
      return;
    }
    let x = au.x;
    const sr = au.sr;
    if (x.length > 30 * sr) x = x.subarray(0, 30 * sr);
    const dur = Math.min(x.length / sr, isFinite(vid.duration) && vid.duration > 0 ? vid.duration : Infinity);
    const hits = Au.detectHits(x, sr).filter(h => h.t <= dur);
    const c = { kind: 'real', dur, audio: x, sr, peaks: Au.peaks(x, 1600), hits, t0: 0, n: 1, settle: 0, face: S.userFace, cup: null, tracked: false };
    if (hits.length < 4) {
      S.clip = c; S.idle = idleRec(S.userFace); S.busy = false; busy(false); S.dirty = true;
      status(`Nur ${hits.length} Aufpralle hörbar. Kräftiger schütteln, Handy näher ran, leiser Raum.`);
      vid.muted = false;
      return;
    }
    c.t0 = Math.max(0, hits[0].t - 0.25);
    const tEnd = Math.min(dur, hits[hits.length - 1].t + 0.25, c.t0 + 25);
    c.n = Math.max(24, Math.round((tEnd - c.t0) / DT));
    c.settle = Math.round(0.8 / DT);
    S.clip = c; S.idle = idleRec(S.userFace || 1); S.dirty = true;
    status(`${hits.length} Aufpralle erkannt. Becher wird verfolgt …`);
    const my = job;
    const cup = await trackCup(vid, c.t0, tEnd, c.n, f => busy(true, `Becher wird verfolgt · ${Math.round(f * 100)} %`, f));
    if (my !== job) return;
    c.cup = cup || audioCup(x, sr, c.t0, c.n);
    c.tracked = !!cup;
    status(`${hits.length} Aufpralle erkannt. ${cup ? 'Becher im Bild verfolgt.' : 'Becher im Bild nicht lesbar, Bewegung aus dem Ton geschätzt.'}`);
    const ok = await analyze(c);
    vid.muted = false;
    if (ok && S.clip === c) { await seekTo(vid, 0); S.dirty = true; status('Fertig. Abspielen, dann Becher heben und unten eintragen, was oben lag.'); }
  }
  for (const id of ['fileCap', 'filePick']) {
    $(id).addEventListener('change', e => { const f = e.target.files && e.target.files[0]; e.target.value = ''; loadFile(f); });
  }
  $('redo').addEventListener('click', async () => {
    const c = S.clip;
    if (!c || !c.cup || S.mode !== 'real' || S.busy) return;
    c.face = S.userFace;
    S.idle = idleRec(S.userFace || 1);
    vid.pause();
    const ok = await analyze(c);
    if (ok) status('Neu berechnet.');
  });
  const stage = $('stage');
  stage.addEventListener('dragover', e => { e.preventDefault(); stage.classList.add('drop'); });
  stage.addEventListener('dragleave', () => stage.classList.remove('drop'));
  stage.addEventListener('drop', e => {
    e.preventDefault();
    stage.classList.remove('drop');
    const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (f) loadFile(f);
  });

  /* ---------- Start ---------- */
  if (!views) {
    vlab.hidden = true;
    $('lead').style.display = 'none';
    for (const id of ['left', 'right']) {
      const p = document.createElement('p');
      p.textContent = '3D-Ansicht konnte nicht laden. Ton, Hits und Vorhersage laufen trotzdem.';
      p.style.cssText = 'position:absolute;inset:40% 16px auto;margin:0;text-align:center;font-size:14px;color:var(--mute)';
      $(id).appendChild(p);
    }
  }
  showStats();
  setPred(null);
  playLabel();
  const hot = window.claude && window.claude.hot;
  if (hot && hot.snapshot) hot.snapshot(() => ({ face: S.userFace }));
  const start = d => {
    if (d && d.face >= 0 && d.face <= 6) S.userFace = d.face | 0;
    requestAnimationFrame(frame);
    newDemo(false);
  };
  if (hot && hot.ready) hot.ready(start); else start((hot && hot.data) || {});
}
