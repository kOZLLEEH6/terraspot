/* Würfelohr · Physik
   Ein starrer Würfel (16 mm) in einem umgedrehten Becher, der über den Tisch geschoben wird.
   Kleiner eigener Impuls-Löser: die 8 Ecken des Würfels gegen Boden, Becherwand und Becherdecke.
   Dieselbe Funktion läuft im Hauptthread (Demo, Wiedergabe) und als Web Worker (Suche). */
function physicsFactory(root) {
  'use strict';
  const G = 9.81, DT = 1 / 240, ITER = 5;
  const A = 0.016, HALF = A / 2, MASS = 0.0045;
  const INV_M = 1 / MASS, INV_I = 6 / (MASS * A * A);
  // Becherprofil (innen): enger Rand am Tisch, bauchig in der Mitte, oben wieder enger
  const CUP_R = 0.031, CUP_RB = 0.037, CUP_RT = 0.033, CUP_YB = 0.028, CUP_YT = 0.06, CUP_H = 0.085;
  function cupR(y) {
    if (y <= 0) return CUP_R;
    if (y < CUP_YB) return CUP_R + (CUP_RB - CUP_R) * Math.sin(Math.PI / 2 * y / CUP_YB);
    if (y < CUP_YT) return CUP_RB;
    if (y >= CUP_H) return CUP_RT;
    return CUP_RB - (CUP_RB - CUP_RT) * Math.sin(Math.PI / 2 * (y - CUP_YT) / (CUP_H - CUP_YT));
  }
  const LUT = 256, LR = new Float64Array(LUT + 1), LP = new Float64Array(LUT + 1);
  for (let i = 0; i <= LUT; i++) {
    const y = i / LUT * CUP_H, h = 1e-5;
    LR[i] = cupR(y); LP[i] = (cupR(y + h) - cupR(Math.max(0, y - h))) / (y + h - Math.max(0, y - h));
  }
  const V_EVENT = 0.12;  // m/s: ab hier hörbarer Aufprall
  const V_BOUNCE = 0.18; // m/s: darunter keine Restitution
  const MERGE = 0.008;   // s: gleichzeitige Ecken ergeben einen Klick
  const MARGIN = [0.003, 0.008, 0.008]; // Boden, Decke, Wand
  const E_FACT = [0.55, 1, 1];          // Teppich dämpft stärker als Glas
  const MU_FACT = [1, 0.5, 0.5];

  // lokale Flächennormale -> Augenzahl (Gegenseiten ergeben 7)
  const FACES = [[0, 1, 0, 1], [0, -1, 0, 6], [1, 0, 0, 2], [-1, 0, 0, 5], [0, 0, 1, 3], [0, 0, -1, 4]];

  function qmul(a, b) {
    return [a[0] * b[0] - a[1] * b[1] - a[2] * b[2] - a[3] * b[3],
      a[0] * b[1] + a[1] * b[0] + a[2] * b[3] - a[3] * b[2],
      a[0] * b[2] - a[1] * b[3] + a[2] * b[0] + a[3] * b[1],
      a[0] * b[3] + a[1] * b[2] - a[2] * b[1] + a[3] * b[0]];
  }
  function qaxis(x, y, z, ang) { const s = Math.sin(ang / 2); return [Math.cos(ang / 2), x * s, y * s, z * s]; }
  function startQuat(face, yaw) {
    const f = FACES.find(f => f[3] === face) || FACES[0];
    let q;
    if (f[1] === 1) q = [1, 0, 0, 0];
    else if (f[1] === -1) q = qaxis(1, 0, 0, Math.PI);
    else q = qaxis(-f[2], 0, f[0], Math.PI / 2);
    return qmul(qaxis(0, 1, 0, yaw), q);
  }
  function topFace(qw, qx, qy, qz) {
    const m3 = 2 * (qx * qy + qw * qz), m4 = 1 - 2 * (qx * qx + qz * qz), m5 = 2 * (qy * qz - qw * qx);
    const c = [[m4, 1], [-m4, 6], [m3, 2], [-m3, 5], [m5, 3], [-m5, 4]];
    let b = c[0];
    for (const x of c) if (x[0] > b[0]) b = x;
    return b[1];
  }

  function rng(seed) {
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  /* Zustand eines Würfels: b = [px,py,pz, qw,qx,qy,qz, vx,vy,vz, wx,wy,wz, lastT], touch = Kontaktflags je Ecke+Fläche */
  function makeState(P) {
    const q = startQuat(P.face, P.yaw);
    return { b: Float64Array.of(P.x0, HALF + 1e-5, P.z0, q[0], q[1], q[2], q[3], 0, 0, 0, 0, 0, 0, -1), touch: new Uint8Array(24) };
  }
  function cloneState(st) { return { b: st.b.slice(), touch: st.touch.slice() }; }
  function stateTop(st) { return topFace(st.b[3], st.b[4], st.b[5], st.b[6]); }

  /* P: {x0,z0,yaw,face,e,mu,s,sz,off}
     cup: Float32Array [x,z, x,z, ...] Becherposition je Schritt in m, n Schritte; danach ruht der Becher
     Schritte i0..i1-1 rechnen; Ereignisse als [t, Tempo, Fläche, x, z] an ev anhängen; R: Aufzeichnung alle 2 Schritte */
  function run(st, P, cup, n, i0, i1, ev, R) {
    const sx = P.s, sz = P.s * P.sz, e = P.e, mu = P.mu;
    const B = st.b, touch = st.touch;
    let px = B[0], py = B[1], pz = B[2], qw = B[3], qx = B[4], qy = B[5], qz = B[6];
    let vx = B[7], vy = B[8], vz = B[9], wx = B[10], wy = B[11], wz = B[12], lastT = B[13];
    const N = 24;
    const crx = new Float64Array(N), cry = new Float64Array(N), crz = new Float64Array(N);
    const cnx = new Float64Array(N), cny = new Float64Array(N), cnz = new Float64Array(N);
    const t1x = new Float64Array(N), t1y = new Float64Array(N), t1z = new Float64Array(N);
    const t2x = new Float64Array(N), t2y = new Float64Array(N), t2z = new Float64Array(N);
    const csx = new Float64Array(N), csz = new Float64Array(N), ctg = new Float64Array(N);
    const ckn = new Float64Array(N), ck1 = new Float64Array(N), ck2 = new Float64Array(N), cmu = new Float64Array(N);
    const an = new Float64Array(N), a1 = new Float64Array(N), a2 = new Float64Array(N);
    const rX = new Float64Array(8), rY = new Float64Array(8), rZ = new Float64Array(8);
    let nc = 0, onFloor = false, t = 0;

    function add(k, s, rx, ry, rz, nx, ny, nz, gap, svx, svz, hx, hz) {
      const idx = k * 3 + s;
      if (gap > 0.0015) touch[idx] = 0;
      if (gap > MARGIN[s]) return;
      const rvx = vx + wy * rz - wz * ry - svx, rvy = vy + wz * rx - wx * rz, rvz = vz + wx * ry - wy * rx - svz;
      const vn = rvx * nx + rvy * ny + rvz * nz;
      let tg = gap > 0 ? -gap / DT : 0;
      if (vn * DT + gap < 0) {
        if (vn < -V_BOUNCE) tg = -e * E_FACT[s] * vn;
        if (vn < -V_EVENT && !touch[idx]) {
          if (t - lastT < MERGE) {
            const j = ev.length - 5;
            if (j >= 0 && ev[j] === lastT && -vn > ev[j + 1]) ev[j + 1] = -vn;
          } else {
            ev.push(t, -vn, s, px, pz);
            lastT = t;
          }
        }
        touch[idx] = 1;
      }
      if (s === 0) onFloor = true;
      let ax, ay, az, bx, by, bz;
      if (s < 2) { ax = 1; ay = 0; az = 0; bx = 0; by = 0; bz = 1; }
      else { // Umfangsrichtung und n x Umfang
        ax = hx; ay = 0; az = hz;
        bx = ny * az; by = nz * ax - nx * az; bz = -ny * ax;
        const bl = 1 / Math.sqrt(bx * bx + by * by + bz * bz); bx *= bl; by *= bl; bz *= bl;
      }
      const r2 = rx * rx + ry * ry + rz * rz;
      const rn = rx * nx + ry * ny + rz * nz, ra = rx * ax + ry * ay + rz * az, rb = rx * bx + ry * by + rz * bz;
      const c = nc++;
      crx[c] = rx; cry[c] = ry; crz[c] = rz; cnx[c] = nx; cny[c] = ny; cnz[c] = nz;
      t1x[c] = ax; t1y[c] = ay; t1z[c] = az; t2x[c] = bx; t2y[c] = by; t2z[c] = bz;
      csx[c] = svx; csz[c] = svz; ctg[c] = tg;
      ckn[c] = 1 / (INV_M + INV_I * (r2 - rn * rn));
      ck1[c] = 1 / (INV_M + INV_I * (r2 - ra * ra));
      ck2[c] = 1 / (INV_M + INV_I * (r2 - rb * rb));
      cmu[c] = mu * MU_FACT[s];
      an[c] = 0; a1[c] = 0; a2[c] = 0;
    }

    for (let i = i0; i < i1; i++) {
      t = i * DT;
      const j = i < n ? i : n - 1;
      const cx = cup[2 * j] * sx, cz = cup[2 * j + 1] * sz;
      let cvx = 0, cvz = 0;
      if (i < n - 1) { cvx = (cup[2 * j + 2] * sx - cx) / DT; cvz = (cup[2 * j + 3] * sz - cz) / DT; }

      const m0 = 1 - 2 * (qy * qy + qz * qz), m1 = 2 * (qx * qy - qw * qz), m2 = 2 * (qx * qz + qw * qy);
      const m3 = 2 * (qx * qy + qw * qz), m4 = 1 - 2 * (qx * qx + qz * qz), m5 = 2 * (qy * qz - qw * qx);
      const m6 = 2 * (qx * qz - qw * qy), m7 = 2 * (qy * qz + qw * qx), m8 = 1 - 2 * (qx * qx + qy * qy);
      let minY = 1, maxY = -1, wex = 0, wdx = 0, wdz = 0;
      for (let k = 0; k < 8; k++) {
        const lx = k & 1 ? HALF : -HALF, ly = k & 2 ? HALF : -HALF, lz = k & 4 ? HALF : -HALF;
        const x = m0 * lx + m1 * ly + m2 * lz, y = m3 * lx + m4 * ly + m5 * lz, z = m6 * lx + m7 * ly + m8 * lz;
        rX[k] = x; rY[k] = y; rZ[k] = z;
        const Y = py + y;
        if (Y < minY) minY = Y;
        if (Y > maxY) maxY = Y;
        const dx = px + x - cx, dz = pz + z - cz, d = Math.sqrt(dx * dx + dz * dz);
        const li = Y <= 0 ? 0 : Y >= CUP_H ? LUT : Math.round(Y / CUP_H * LUT);
        if (d - LR[li] > wex) { wex = d - LR[li]; wdx = dx / d; wdz = dz / d; }
      }
      // Durchdringung direkt auflösen (stabil, billig)
      if (minY < 0) py -= minY; else if (maxY > CUP_H) py -= maxY - CUP_H;
      if (wex > 0) { px -= wdx * wex; pz -= wdz * wex; }

      vy -= G * DT;
      nc = 0; onFloor = false;
      for (let k = 0; k < 8; k++) {
        const x = rX[k], y = rY[k], z = rZ[k];
        const Y = py + y;
        add(k, 0, x, y, z, 0, 1, 0, Y, 0, 0);
        add(k, 1, x, y, z, 0, -1, 0, CUP_H - Y, 0, 0);
        const dx = px + x - cx, dz = pz + z - cz, d = Math.sqrt(dx * dx + dz * dz) || 1e-9;
        const u = Y <= 0 ? 0 : Y >= CUP_H ? LUT : Y / CUP_H * LUT, i0 = Math.min(LUT - 1, u | 0), fr = u - i0;
        const rr = LR[i0] + (LR[i0 + 1] - LR[i0]) * fr, rp = LP[i0] + (LP[i0 + 1] - LP[i0]) * fr;
        const cc = 1 / Math.sqrt(1 + rp * rp), ux = dx / d, uz = dz / d;
        add(k, 2, x, y, z, -ux * cc, rp * cc, -uz * cc, (rr - d) * cc, cvx, cvz, -uz, ux);
      }

      for (let it = 0; it < ITER; it++) {
        for (let c = 0; c < nc; c++) {
          const rx = crx[c], ry = cry[c], rz = crz[c], nx = cnx[c], ny = cny[c], nz = cnz[c];
          let rvx = vx + wy * rz - wz * ry - csx[c], rvy = vy + wz * rx - wx * rz, rvz = vz + wx * ry - wy * rx - csz[c];
          const vn = rvx * nx + rvy * ny + rvz * nz;
          let dl = (ctg[c] - vn) * ckn[c];
          const na = an[c] + dl > 0 ? an[c] + dl : 0;
          dl = na - an[c]; an[c] = na;
          if (dl !== 0) {
            const jx = nx * dl, jy = ny * dl, jz = nz * dl;
            vx += jx * INV_M; vy += jy * INV_M; vz += jz * INV_M;
            wx += INV_I * (ry * jz - rz * jy); wy += INV_I * (rz * jx - rx * jz); wz += INV_I * (rx * jy - ry * jx);
            rvx = vx + wy * rz - wz * ry - csx[c]; rvy = vy + wz * rx - wx * rz; rvz = vz + wx * ry - wy * rx - csz[c];
          }
          if (na <= 0 && a1[c] === 0 && a2[c] === 0) continue;
          const v1 = rvx * t1x[c] + rvy * t1y[c] + rvz * t1z[c], v2 = rvx * t2x[c] + rvy * t2y[c] + rvz * t2z[c];
          let b1 = a1[c] - v1 * ck1[c], b2 = a2[c] - v2 * ck2[c];
          const lim = cmu[c] * na, mag = Math.sqrt(b1 * b1 + b2 * b2);
          if (mag > lim) { const f = mag > 0 ? lim / mag : 0; b1 *= f; b2 *= f; }
          const d1 = b1 - a1[c], d2 = b2 - a2[c];
          a1[c] = b1; a2[c] = b2;
          if (d1 !== 0 || d2 !== 0) {
            const jx = t1x[c] * d1 + t2x[c] * d2, jy = t1y[c] * d1 + t2y[c] * d2, jz = t1z[c] * d1 + t2z[c] * d2;
            vx += jx * INV_M; vy += jy * INV_M; vz += jz * INV_M;
            wx += INV_I * (ry * jz - rz * jy); wy += INV_I * (rz * jx - rx * jz); wz += INV_I * (rx * jy - ry * jx);
          }
        }
      }

      // Rollwiderstand auf Teppich, etwas Luftwiderstand
      const damp = onFloor ? 1 - 3.5 * DT : 1 - 0.3 * DT;
      wx *= damp; wy *= damp; wz *= damp;
      if (onFloor) { const lin = 1 - 0.8 * DT; vx *= lin; vz *= lin; }

      px += vx * DT; py += vy * DT; pz += vz * DT;
      const dw = -(wx * qx + wy * qy + wz * qz), dx = wx * qw + wy * qz - wz * qy,
        dy = wy * qw + wz * qx - wx * qz, dz = wz * qw + wx * qy - wy * qx;
      qw += 0.5 * DT * dw; qx += 0.5 * DT * dx; qy += 0.5 * DT * dy; qz += 0.5 * DT * dz;
      const ql = 1 / Math.sqrt(qw * qw + qx * qx + qy * qy + qz * qz);
      qw *= ql; qx *= ql; qy *= ql; qz *= ql;

      if (R && !(i & 1)) {
        const o = (i >> 1) * 10;
        R[o] = px; R[o + 1] = py; R[o + 2] = pz; R[o + 3] = qw; R[o + 4] = qx; R[o + 5] = qy; R[o + 6] = qz;
        R[o + 7] = cx; R[o + 8] = cz; R[o + 9] = Math.sqrt(vx * vx + vy * vy + vz * vz);
      }
    }
    B[0] = px; B[1] = py; B[2] = pz; B[3] = qw; B[4] = qx; B[5] = qy; B[6] = qz;
    B[7] = vx; B[8] = vy; B[9] = vz; B[10] = wx; B[11] = wy; B[12] = wz; B[13] = lastT;
  }

  function simulate(P, cup, n, settle, rec) {
    const st = makeState(P), total = n + settle, ev = [];
    const R = rec ? new Float32Array(Math.ceil(total / 2) * 10) : null;
    run(st, P, cup, n, 0, total, ev, R);
    return { ev, top: stateTop(st), rec: R };
  }

  // Zahl der Paare (Sim-Kontakt, echter Hit) mit |Δt| <= tol; beide Listen aufsteigend
  function match(hits, ev, off, tol) {
    let i = 0, j = 0, m = 0;
    const H = hits.length, S = ev.length / 5;
    while (i < H && j < S) {
      const d = ev[j * 5] + off - hits[i];
      if (d < -tol) j++;
      else if (d > tol) i++;
      else { m++; i++; j++; }
    }
    return { m, f1: H + S ? 2 * m / (H + S) : 0, S };
  }

  function randomParams(r, o) {
    const rr = Math.sqrt(r()) * (CUP_R - HALF * 1.45 - 0.0005), a = r() * Math.PI * 2;
    return {
      x0: rr * Math.cos(a), z0: rr * Math.sin(a), yaw: r() * Math.PI * 2,
      face: o.face || 1 + Math.floor(r() * 6),
      e: 0.25 + 0.4 * r(), mu: 0.2 + 0.5 * r(),
      s: o.fixScale ? 1 : 0.65 + 0.9 * r(), sz: o.fixScale ? 1 : 1 + 0.7 * r(),
      off: (r() - 0.5) * (o.fixScale ? 0.01 : 0.05),
    };
  }
  function mutate(r, p, k, o) {
    const g = () => (r() + r() + r() - 1.5) * 1.15;
    const lim = CUP_R - HALF * 1.45 - 0.0005;
    let x0 = p.x0 + g() * 0.003 * k, z0 = p.z0 + g() * 0.003 * k;
    const d = Math.hypot(x0, z0);
    if (d > lim) { x0 *= lim / d; z0 *= lim / d; }
    const cl = (v, a, b) => Math.min(b, Math.max(a, v));
    return {
      x0, z0, yaw: p.yaw + g() * 0.25 * k, face: p.face,
      e: cl(p.e + g() * 0.04 * k, 0.2, 0.7), mu: cl(p.mu + g() * 0.05 * k, 0.15, 0.75),
      s: o.fixScale ? 1 : cl(p.s + g() * 0.06 * k, 0.5, 1.8), sz: o.fixScale ? 1 : cl(p.sz + g() * 0.06 * k, 1, 1.9),
      off: cl(p.off + g() * 0.004 * k, -0.04, 0.04),
    };
  }


  /* Partikelfilter: viele Würfel laufen parallel. Nach jedem Abschnitt (0,15 s) zählt, wie viele ihrer
     Kontakte auf echten Hits liegen. Gute Bahnen werden vervielfacht und leicht gestört, schlechte fallen weg.
     o: {cup, n, settle, hits (s, aufsteigend), tol, M, seed, face, fixScale} */
  const KAPPA = 1.0, SEG = 36;
  function jitterState(r, st, k) {
    const g = () => (r() + r() + r() - 1.5) * 1.15 * k, b = st.b;
    b[0] += g() * 0.0003; b[2] += g() * 0.0003;
    b[7] += g() * 0.03; b[8] += b[1] > HALF * 1.05 ? g() * 0.03 : 0; b[9] += g() * 0.03;
    b[10] += g() * 3; b[11] += g() * 3; b[12] += g() * 3;
  }
  function jitterP(r, P, o, k) {
    const g = () => (r() + r() + r() - 1.5) * 1.15 * k, cl = (v, a, b) => Math.min(b, Math.max(a, v));
    return {
      x0: P.x0, z0: P.z0, yaw: P.yaw, face: P.face,
      e: cl(P.e + g() * 0.02, 0.2, 0.7), mu: cl(P.mu + g() * 0.02, 0.15, 0.75),
      s: o.fixScale ? 1 : cl(P.s + g() * 0.02, 0.5, 1.8), sz: o.fixScale ? 1 : cl(P.sz + g() * 0.02, 1, 1.9),
      off: cl(P.off + g() * 0.002, -0.04, 0.04),
    };
  }
  function filter(o, progress) {
    const r = rng(o.seed), total = o.n + o.settle, M = o.M, hits = o.hits, H = hits.length, tol = o.tol;
    const jit = o.jitter == null ? 1 : o.jitter;
    let parts = [];
    for (let k = 0; k < M; k++) {
      const P = randomParams(r, o), st = makeState(P);
      parts.push({ P, st, h: 0, lw: 0, sc: 0, node: { i: 0, b: st.b.slice(), touch: st.touch.slice(), P, prev: null } });
    }
    const ev = [];
    let resamples = 0;
    for (let i0 = 0; i0 < total; i0 += SEG) {
      const i1 = Math.min(total, i0 + SEG), tb = i1 * DT;
      let maxlw = -Infinity;
      for (const p of parts) {
        ev.length = 0;
        run(p.st, p.P, o.cup, o.n, i0, i1, ev, null);
        let dm = 0, df = 0, dmiss = 0, h = p.h;
        const off = p.P.off;
        for (let j = 0; j < ev.length; j += 5) {
          const te = ev[j] + off;
          while (h < H && hits[h] < te - tol) { dmiss++; h++; }
          if (h < H && Math.abs(hits[h] - te) <= tol) { dm++; h++; } else df++;
        }
        while (h < H && hits[h] < tb + off - tol) { dmiss++; h++; }
        p.h = h;
        const sc = dm - 0.6 * (df + dmiss);
        p.sc += sc; p.lw += KAPPA * sc;
        if (p.lw > maxlw) maxlw = p.lw;
      }
      let sw = 0, sw2 = 0;
      for (const p of parts) { p.w = Math.exp(p.lw - maxlw); sw += p.w; sw2 += p.w * p.w; }
      if (sw * sw / sw2 < M * 0.5 && i1 < total) {
        resamples++;
        const stp = sw / M, u = r() * stp, np = [];
        let c = 0, acc = parts[0].w;
        for (let k = 0; k < M; k++) {
          const tg = u + k * stp;
          while (acc < tg && c < M - 1) { c++; acc += parts[c].w; }
          np.push(parts[c]);
        }
        const seen = new Set();
        parts = np.map(src => {
          const dup = seen.has(src);
          seen.add(src);
          const st = cloneState(src.st);
          if (!dup) return { P: src.P, st, h: src.h, lw: 0, sc: src.sc, node: src.node };
          const P = jitterP(r, src.P, o, jit);
          jitterState(r, st, jit);
          return { P, st, h: src.h, lw: 0, sc: src.sc, node: { i: i1, b: st.b.slice(), touch: st.touch.slice(), P, prev: src.node } };
        });
      }
      if (progress) progress(i1 / total);
    }
    let maxlw = -Infinity;
    for (const p of parts) if (p.lw > maxlw) maxlw = p.lw;
    const dist = [0, 0, 0, 0, 0, 0, 0];
    let sw = 0;
    for (const p of parts) { p.top = stateTop(p.st); p.w = Math.exp(p.lw - maxlw); dist[p.top] += p.w; sw += p.w; }
    for (let f = 1; f <= 6; f++) dist[f] /= sw;
    // beste Bahn je Augenzahl (höchste Gesamtpunktzahl) mit ihrer Abstammung
    const best = {};
    for (const p of parts) if (!best[p.top] || p.sc > best[p.top].sc) best[p.top] = p;
    const paths = {};
    for (const f in best) {
      const nodes = [];
      for (let nd = best[f].node; nd; nd = nd.prev) nodes.push({ i: nd.i, b: nd.b, touch: nd.touch, P: nd.P });
      paths[f] = { sc: best[f].sc, nodes: nodes.reverse() };
    }
    return { dist, paths, resamples };
  }

  // Eine Abstammungslinie aus dem Filter nachrechnen und aufzeichnen
  function replay(path, cup, n, settle) {
    const total = n + settle, ev = [], R = new Float32Array(Math.ceil(total / 2) * 10);
    let st = null;
    const nodes = path.nodes;
    for (let k = 0; k < nodes.length; k++) {
      const nd = nodes[k], end = k + 1 < nodes.length ? nodes[k + 1].i : total;
      st = { b: Float64Array.from(nd.b), touch: Uint8Array.from(nd.touch) };
      const evk = [];
      run(st, nd.P, cup, n, nd.i, end, evk, R);
      for (let j = 0; j < evk.length; j += 5) ev.push(evk[j] + nd.P.off, evk[j + 1], evk[j + 2], evk[j + 3], evk[j + 4]);
    }
    return { ev, rec: R, top: stateTop(st), P: nodes[nodes.length - 1].P };
  }

  const api = { DT, A, HALF, CUP_R, CUP_H, cupR, FACES, simulate, match, topFace, startQuat, rng, randomParams, mutate, filter, replay, makeState, run };

  // Als Worker: Kandidaten simulieren und bewerten
  if (typeof root.document === 'undefined' && typeof root.postMessage === 'function') {
    let job = null;
    root.onmessage = (msg) => {
      const d = msg.data;
      if (d.type === 'ping') root.postMessage({ type: 'pong' });
      else if (d.type === 'init') job = d;
      else if (d.type === 'filter') {
        let last = 0;
        const res = filter(d.o, f => { if (f - last > 0.02) { last = f; root.postMessage({ type: 'prog', id: d.id, f }); } });
        root.postMessage({ type: 'done', id: d.id, res });
      }
      else if (d.type === 'run') {
        const out = d.params.map(p => {
          const r = simulate(p, job.cup, job.n, job.settle, false);
          const s = match(job.hits, r.ev, p.off, job.tol);
          return { p, f1: s.f1, m: s.m, S: s.S, top: r.top };
        });
        root.postMessage({ type: 'res', id: d.id, out });
      }
    };
  }
  return api;
}
if (typeof window !== 'undefined') window.WPhys = physicsFactory(window);
else if (typeof self !== 'undefined' && typeof module === 'undefined') physicsFactory(self);
if (typeof module !== 'undefined') module.exports = physicsFactory({});
