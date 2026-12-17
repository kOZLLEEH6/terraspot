/* Würfelohr · 3D-Ansichten (three.js r128)
   simView: Drahtgitter-Becher, Würfel, Bahnspur, Kontakt-Ringe (rechtes Feld)
   camView: "Kamerabild" der Demo mit undurchsichtigem Becher auf Teppich (linkes Feld) */
function viewFactory(THREE, Phys) {
  'use strict';
  const A = Phys.A, H = Phys.CUP_H;

  function dieTextures(red) {
    const spots = {
      1: [[2, 2]], 2: [[1, 3], [3, 1]], 3: [[1, 3], [2, 2], [3, 1]], 4: [[1, 1], [1, 3], [3, 1], [3, 3]],
      5: [[1, 1], [1, 3], [2, 2], [3, 1], [3, 3]], 6: [[1, 1], [1, 2], [1, 3], [3, 1], [3, 2], [3, 3]],
    };
    // Reihenfolge der BoxGeometry-Flächen: +x, -x, +y, -y, +z, -z
    return [2, 5, 1, 6, 3, 4].map(v => {
      const c = document.createElement('canvas');
      c.width = c.height = 128;
      const g = c.getContext('2d');
      g.fillStyle = '#f4f1ea';
      g.fillRect(0, 0, 128, 128);
      const gr = g.createRadialGradient(64, 64, 30, 64, 64, 95);
      gr.addColorStop(0, 'rgba(0,0,0,0)');
      gr.addColorStop(1, 'rgba(0,0,0,0.10)');
      g.fillStyle = gr;
      g.fillRect(0, 0, 128, 128);
      g.fillStyle = red && (v === 1 || v === 4) ? '#c8242c' : '#222';
      for (const [i, j] of spots[v]) {
        g.beginPath();
        g.arc(i * 32, j * 32, v === 1 && red ? 15 : 11, 0, Math.PI * 2);
        g.fill();
      }
      const t = new THREE.CanvasTexture(c);
      t.anisotropy = 4;
      return new THREE.MeshStandardMaterial({ map: t, roughness: 0.45, metalness: 0 });
    });
  }

  function blob(size, alpha) {
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const g = c.getContext('2d'), gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    gr.addColorStop(0, `rgba(0,0,0,${alpha})`);
    gr.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = gr;
    g.fillRect(0, 0, 64, 64);
    const m = new THREE.Mesh(new THREE.PlaneGeometry(size, size),
      new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthWrite: false }));
    m.rotation.x = -Math.PI / 2;
    return m;
  }

  function profile(wall) {
    const pts = [];
    for (let i = 0; i <= 24; i++) {
      const y = i / 24 * H;
      pts.push(new THREE.Vector2(Phys.cupR(y) + wall, y));
    }
    pts.push(new THREE.Vector2(Phys.cupR(H) * 0.6 + wall, H + wall));
    pts.push(new THREE.Vector2(0.0001, H + wall));
    return pts;
  }

  function fitCamera(cam, aspect, target, dir, halfW, halfH) {
    const tv = Math.tan(cam.fov * Math.PI / 360);
    const d = Math.max(halfH / tv, halfW / (tv * aspect));
    cam.aspect = aspect;
    cam.position.set(target[0] + dir[0] * d, target[1] + dir[1] * d, target[2] + dir[2] * d);
    cam.lookAt(target[0], target[1], target[2]);
    cam.updateProjectionMatrix();
  }

  function simView(canvas) {
    const r = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
    r.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    const scene = new THREE.Scene(), cam = new THREE.PerspectiveCamera(32, 1, 0.005, 3);
    scene.add(new THREE.HemisphereLight(0xffffff, 0xcfc8bb, 0.95));
    const sun = new THREE.DirectionalLight(0xffffff, 0.55);
    sun.position.set(0.2, 0.5, 0.35);
    scene.add(sun);

    const ink = new THREE.Color('#1c1c1a');
    // Bodenraster
    const gp = [];
    for (let i = -12; i <= 12; i++) {
      const v = i * 0.02;
      gp.push(-0.24, 0, v, 0.24, 0, v, v, 0, -0.24, v, 0, 0.24);
    }
    const gg = new THREE.BufferGeometry();
    gg.setAttribute('position', new THREE.Float32BufferAttribute(gp, 3));
    const gridMat = new THREE.LineBasicMaterial({ color: ink, transparent: true, opacity: 0.07 });
    scene.add(new THREE.LineSegments(gg, gridMat));

    // Drahtgitter-Becher
    const cup = new THREE.Group();
    const prof = profile(0.0025), seg = 28, wp = [];
    for (let s = 0; s < seg; s++) {
      const a = s / seg * Math.PI * 2, c = Math.cos(a), sn = Math.sin(a);
      for (let i = 0; i < prof.length - 2; i++) {
        const p = prof[i], q = prof[i + 1];
        wp.push(p.x * c, p.y, p.x * sn, q.x * c, q.y, q.x * sn);
      }
    }
    for (const i of [0, 3, 6, 9, 12, 15, 18, 21, 24]) {
      const p = prof[i];
      for (let s = 0; s < 48; s++) {
        const a0 = s / 48 * Math.PI * 2, a1 = (s + 1) / 48 * Math.PI * 2;
        wp.push(p.x * Math.cos(a0), p.y, p.x * Math.sin(a0), p.x * Math.cos(a1), p.y, p.x * Math.sin(a1));
      }
    }
    const wg = new THREE.BufferGeometry();
    wg.setAttribute('position', new THREE.Float32BufferAttribute(wp, 3));
    const wireMat = new THREE.LineBasicMaterial({ color: new THREE.Color('#4f8f89'), transparent: true, opacity: 0.38 });
    cup.add(new THREE.LineSegments(wg, wireMat));
    const glass = new THREE.Mesh(new THREE.LatheGeometry(prof, 48),
      new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.12, side: THREE.DoubleSide, depthWrite: false }));
    cup.add(glass);
    const rimPts = [];
    for (let s = 0; s <= 64; s++) {
      const a = s / 64 * Math.PI * 2;
      rimPts.push(new THREE.Vector3(Math.cos(a) * (Phys.CUP_R + 0.0025), 0.0004, Math.sin(a) * (Phys.CUP_R + 0.0025)));
    }
    const rimMat = new THREE.LineBasicMaterial({ color: new THREE.Color('#e5892a'), transparent: true, opacity: 0 });
    cup.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(rimPts), rimMat));
    scene.add(cup);

    const die = new THREE.Mesh(new THREE.BoxGeometry(A, A, A), dieTextures(false));
    scene.add(die);
    const shadow = blob(A * 2.4, 0.35);
    scene.add(shadow);

    // Bahnspur
    const TR = 110, trPos = new Float32Array(TR * 3), trCol = new Float32Array(TR * 3);
    const tg = new THREE.BufferGeometry();
    tg.setAttribute('position', new THREE.BufferAttribute(trPos, 3));
    tg.setAttribute('color', new THREE.BufferAttribute(trCol, 3));
    const trail = new THREE.Line(tg, new THREE.LineBasicMaterial({ vertexColors: true }));
    trail.frustumCulled = false;
    scene.add(trail);

    // Kontakt-Ringe
    const ringGeo = new THREE.RingGeometry(0.85, 1, 40);
    const rings = [];
    for (let i = 0; i < 16; i++) {
      const m = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color: new THREE.Color('#e5892a'), transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false }));
      m.rotation.x = -Math.PI / 2;
      m.visible = false;
      scene.add(m);
      rings.push({ m, t: -1 });
    }
    let ringI = 0;
    const bg = new THREE.Color(), orange = new THREE.Color('#e5892a'), tmp = new THREE.Color();
    const v3 = new THREE.Vector3();

    return {
      resize(w, h) {
        r.setSize(w, h, false);
        fitCamera(cam, w / h, [0, 0.03, 0], [0, 0.55, 0.835], 0.085, 0.07);
      },
      theme(dark, bgHex, inkHex) {
        bg.set(bgHex);
        gridMat.color.set(inkHex);
        gridMat.opacity = dark ? 0.12 : 0.07;
        wireMat.color.set(dark ? '#7cc3bb' : '#4f8f89');
        wireMat.opacity = dark ? 0.45 : 0.38;
        glass.material.opacity = dark ? 0.05 : 0.12;
        orange.set(dark ? '#f0a04a' : '#e5892a');
        rimMat.color.copy(orange);
        for (const g of rings) g.m.material.color.copy(orange);
      },
      // rec: Float32Array je Bild [px,py,pz,qw,qx,qy,qz,cx,cz,v]; k: Bildindex
      pose(rec, k, now) {
        const frames = rec.length / 10;
        k = Math.max(0, Math.min(frames - 1, k));
        const o = k * 10;
        die.position.set(rec[o], rec[o + 1], rec[o + 2]);
        die.quaternion.set(rec[o + 4], rec[o + 5], rec[o + 6], rec[o + 3]);
        cup.position.set(rec[o + 7], 0, rec[o + 8]);
        shadow.position.set(rec[o], 0.0003, rec[o + 2]);
        const lift = Math.max(0, rec[o + 1] - A / 2);
        shadow.material.opacity = Math.max(0.15, 1 - lift * 40);
        for (let i = 0; i < TR; i++) {
          const kk = Math.max(0, k - (TR - 1 - i)), oo = kk * 10;
          trPos[i * 3] = rec[oo]; trPos[i * 3 + 1] = rec[oo + 1]; trPos[i * 3 + 2] = rec[oo + 2];
          tmp.copy(bg).lerp(orange, Math.pow(i / (TR - 1), 1.4));
          trCol[i * 3] = tmp.r; trCol[i * 3 + 1] = tmp.g; trCol[i * 3 + 2] = tmp.b;
        }
        tg.attributes.position.needsUpdate = true;
        tg.attributes.color.needsUpdate = true;
        for (const g of rings) {
          if (g.t < 0) continue;
          const a = (now - g.t) / 0.28;
          if (a > 1 || a < 0) { g.m.visible = false; g.t = -1; continue; }
          g.m.visible = true;
          g.m.scale.setScalar(0.003 + 0.01 * a);
          g.m.material.opacity = 0.9 * (1 - a);
        }
        rimMat.opacity = Math.max(0, rimMat.opacity - 0.06);
        return rec[o + 9];
      },
      flash(x, z, wall, now) {
        const g = rings[ringI++ % rings.length];
        g.t = now;
        g.m.position.set(x, 0.0006, z);
        if (wall) rimMat.opacity = 0.9;
      },
      clearFx() { for (const g of rings) { g.t = -1; g.m.visible = false; } rimMat.opacity = 0; },
      project(el) {
        v3.copy(die.position).project(cam);
        return [(v3.x + 1) / 2 * el.clientWidth, (1 - v3.y) / 2 * el.clientHeight];
      },
      render() { r.render(scene, cam); },
    };
  }

  function camView(canvas) {
    const r = new THREE.WebGLRenderer({ canvas, antialias: true });
    r.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFSoftShadowMap;
    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#a89f92');
    const cam = new THREE.PerspectiveCamera(42, 1, 0.005, 3);
    scene.add(new THREE.HemisphereLight(0xfff6e6, 0x6f6658, 0.55));
    const sun = new THREE.DirectionalLight(0xfff1dc, 0.62);
    sun.position.set(-0.15, 0.45, 0.2);
    sun.castShadow = true;
    sun.shadow.mapSize.set(1024, 1024);
    Object.assign(sun.shadow.camera, { left: -0.15, right: 0.15, top: 0.15, bottom: -0.15, near: 0.1, far: 1 });
    sun.shadow.radius = 6;
    scene.add(sun);

    // Teppich
    const c = document.createElement('canvas');
    c.width = c.height = 256;
    const g = c.getContext('2d'), img = g.createImageData(256, 256);
    let s = 12345;
    const rnd = () => { s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff; };
    for (let i = 0; i < 256 * 256; i++) {
      const v = 150 + rnd() * 46 - (rnd() < 0.1 ? 38 : 0);
      img.data[i * 4] = v + 6; img.data[i * 4 + 1] = v + 1; img.data[i * 4 + 2] = v - 10; img.data[i * 4 + 3] = 255;
    }
    g.putImageData(img, 0, 0);
    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(5, 5);
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshStandardMaterial({ map: tex, roughness: 1, color: new THREE.Color('#d6cfc2') }));
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    scene.add(floor);

    const cup = new THREE.Mesh(new THREE.LatheGeometry(profile(0.003), 56),
      new THREE.MeshStandardMaterial({ color: new THREE.Color('#c9ad6e'), roughness: 0.42, metalness: 0.02 }));
    cup.castShadow = true;
    scene.add(cup);
    const die = new THREE.Mesh(new THREE.BoxGeometry(A, A, A), dieTextures(true));
    die.castShadow = true;
    scene.add(die);
    let w = 1, h = 1;
    return {
      resize(W, Hh) { w = W; h = Hh; r.setSize(W, Hh, false); },
      // pose: Würfel aus Aufzeichnung, Becher dazu; lift 0..1 hebt den Becher ab
      pose(rec, k, lift, t) {
        const frames = rec.length / 10;
        k = Math.max(0, Math.min(frames - 1, k));
        const o = k * 10;
        die.position.set(rec[o], rec[o + 1], rec[o + 2]);
        die.quaternion.set(rec[o + 4], rec[o + 5], rec[o + 6], rec[o + 3]);
        const e = lift * lift * (3 - 2 * lift);
        cup.position.set(rec[o + 7] + e * 0.03, e * 0.16, rec[o + 8] - e * 0.02);
        cup.rotation.z = -e * 0.5;
        cup.visible = e < 0.999;
        // Handkamera
        const wob = 0.0016;
        fitCamera(cam, w / h, [Math.sin(t * 1.3) * wob, 0.03 + Math.sin(t * 1.9) * wob, Math.cos(t * 1.1) * wob],
          [0.06, 0.66, 0.75], 0.1, 0.085);
      },
      render() { r.render(scene, cam); },
    };
  }

  return { simView, camView };
}
