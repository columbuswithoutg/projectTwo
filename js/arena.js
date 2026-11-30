/************************************************
 * ARENA GAME — the 3D side-view fight on /arena (offline vs bots for now)
 *
 * Rules live in js/arena-logic.js (ArenaLogic); this file draws them:
 * the room, the fighters (the players' own 3D avatars from Playground3D),
 * the Daredevil bulb and the dark, a Smash-style camera that frames
 * everyone, name tags, the HUD, and keyboard / touch controls.
 *
 *   const game = ArenaGame.start(container, { players, stocks, localId, onEnd })
 *   game.destroy()
 *
 * The darkness: when the bulb is broken, the room lights drop to near zero.
 * A viewer WITHOUT Radar Sense only sees fighters within C.DARK_SIGHT
 * (the rest are hidden) through a vignette round their own fighter. A viewer
 * WITH Radar Sense gets a second render pass that draws every fighter and the
 * platform edges as red radar outlines, plus pulses from their fighter.
 *
 * window.__arena (set while a game runs) exposes { match, step(n) } for
 * browser checks (rAF doesn't run inside the preview's javascript tool).
 ************************************************/
const ArenaGame = (() => {
  const L = () => window.ArenaLogic;
  const KIT = () => Playground3D.arenaKit;

  // Smash-style player colours (tags, HUD cards).
  const SLOT_COLORS = ['#ef3b3b', '#3b82f6', '#f5c518', '#22c55e', '#f97316', '#a855f7', '#ec4899', '#14b8a6', '#eab308', '#64748b', '#84cc16', '#06b6d4'];
  const ROOM_DEPTH = 4;          // how deep the floor/platforms are (z)
  const PLAT_T = 0.35;           // platform thickness
  const FACE_TURN = 0.38;        // 3/4 turn toward the camera (rad)
  // Characters face +Z (yaw 0), so yaw +π/2 faces +X. Turning back by
  // FACE_TURN shows a 3/4 view toward the camera (which sits at +Z).
  const yawFor = (facing) => (facing > 0 ? Math.PI / 2 - FACE_TURN : -Math.PI / 2 + FACE_TURN);

  function start(container, opts) {
    const THREE = window.THREE;
    const A = L();
    const { C } = A;
    const kit = KIT();
    const o = opts || {};
    const localId = o.localId;
    const match = A.createMatch({ players: o.players, stocks: o.stocks, seed: o.seed, timeLimit: o.timeLimit, room: o.room });
    const ROOM = A.roomOf(match);   // Classic, Avengers Tower or Sanctum (docs/ARENA-DESIGN.md step 8)
    // Online: the server runs the match (server/arena.js); this page only
    // sends controls and draws the snapshots it gets back.
    const online = o.online || null;

    let alive = true;
    let paused = false;
    let rafId = null;
    let ended = false;

    // ---------- DOM ----------
    container.innerHTML = `
      <div class="arena-canvas-host"></div>
      <div class="arena-vignette" hidden></div>
      <div class="arena-tags"></div>
      <button type="button" class="arena-pause-btn" aria-label="Pause">II</button>
      <div class="arena-top">
        <div class="arena-timer" aria-label="Time left">7:00</div>
        <div class="arena-bulb-chip" aria-live="polite"></div>
      </div>
      <div class="arena-cards"></div>
      <div class="arena-touch" aria-hidden="true">
        <div class="arena-stick"><div class="arena-stick-knob"></div></div>
        <button class="arena-btn arena-btn-punch" type="button">Punch</button>
        <button class="arena-btn arena-btn-jump" type="button">Jump</button>
      </div>
      <div class="arena-abilities"></div>
      <div class="arena-banner" hidden></div>
      <div class="arena-overlay" hidden></div>`;
    const host = container.querySelector('.arena-canvas-host');
    const vignette = container.querySelector('.arena-vignette');
    const tagsEl = container.querySelector('.arena-tags');
    const timerEl = container.querySelector('.arena-timer');
    const bulbChip = container.querySelector('.arena-bulb-chip');
    const cardsEl = container.querySelector('.arena-cards');
    const feed = [];   // recent KOs (kept for the results; no on-screen feed)
    if (o.attract) container.classList.add('arena-attract');
    const bannerEl = container.querySelector('.arena-banner');
    const overlayEl = container.querySelector('.arena-overlay');
    container.querySelector('.arena-pause-btn').addEventListener('click', () => togglePause());

    // ---------- renderer / scene ----------
    const renderer = new THREE.WebGLRenderer({ antialias: true });
    kit.trackRenderer(renderer);
    renderer.setPixelRatio(o.attract ? 1 : Math.min(window.devicePixelRatio || 1, 2));   // the menu's backdrop match can be softer
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.domElement.className = 'arena-canvas';
    host.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    // Each room's colours (Classic is the original look).
    const THEMES = {
      classic: { bg: 0x2a3350, wall: 0x6d5a78, floor: 0xb07a48, plat: 0xc98f4e, trim: 0xf2c14e, back: 0x8a4e45 },
      tower:   { bg: 0x1b2640, wall: 0x56606e, floor: 0x3b424d, plat: 0x8f9bab, trim: 0x9fe6ff, back: 0x1c2a40 },
      sanctum: { bg: 0x24170f, wall: 0x5a3b26, floor: 0x7a4e2e, plat: 0x8b5a34, trim: 0xd9a441, back: 0x40281a },
    };
    const TH = THEMES[ROOM.id] || THEMES.classic;
    const LIGHT_BG = new THREE.Color(TH.bg);
    const DARK_BG = new THREE.Color(0x020203);
    scene.background = LIGHT_BG.clone();
    const fogExtra = Math.max(0, ROOM.h - 14) * 3;   // the tall Tower frames from further away
    scene.fog = new THREE.Fog(TH.bg, 40 + fogExtra, 90 + fogExtra);

    const camera = new THREE.PerspectiveCamera(30, 1, 0.5, 200);
    const camState = { x: ROOM.w / 2, y: ROOM.h / 2, dist: 40 };

    // Lights. The bulb is the room's main light, so it really goes out.
    const hemi = new THREE.HemisphereLight(0xe8eeff, 0x6a4a30, 1.25);
    scene.add(hemi);
    const key = new THREE.DirectionalLight(0xfff1dc, 1.5);
    key.position.set(ROOM.w / 2 + 6, ROOM.h + 8, 14);
    key.target.position.set(ROOM.w / 2, ROOM.h / 2, 0);
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    Object.assign(key.shadow.camera, { left: -(ROOM.w / 2 + 3), right: ROOM.w / 2 + 3, top: ROOM.h / 2 + 5, bottom: -(ROOM.h / 2 + 5), near: 1, far: 60 + fogExtra });
    scene.add(key, key.target);
    const bulbLight = new THREE.PointLight(0xffd59a, 3.0, 30, 1.0);
    bulbLight.position.set(ROOM.bulb.x, ROOM.bulb.y - 0.2, 0.6);
    scene.add(bulbLight);
    // The local fighter's own little light — all a non-radar player has in the dark.
    const selfLight = new THREE.PointLight(0xbcd2ff, 0, C.DARK_SIGHT + 1.5, 1.6);
    scene.add(selfLight);

    // ---------- the room ----------
    const roomGroup = new THREE.Group();
    scene.add(roomGroup);
    const radarEdges = new THREE.Group();   // red outlines of the room, radar pass only
    radarEdges.visible = false;
    scene.add(radarEdges);
    const radarLineMat = new THREE.LineBasicMaterial({ color: 0xff2a2a, transparent: true, opacity: 0.55 });

    const wallMat = new THREE.MeshStandardMaterial({ color: TH.wall, roughness: ROOM.id === 'tower' ? 0.45 : 0.9, metalness: ROOM.id === 'tower' ? 0.5 : 0 });
    const floorMat = new THREE.MeshStandardMaterial({ color: TH.floor, roughness: ROOM.id === 'tower' ? 0.35 : 0.8, metalness: ROOM.id === 'tower' ? 0.4 : 0 });
    const platMat = new THREE.MeshStandardMaterial({ color: TH.plat, roughness: ROOM.id === 'tower' ? 0.3 : 0.6, metalness: ROOM.id === 'tower' ? 0.6 : 0 });
    const trimMat = new THREE.MeshStandardMaterial({ color: TH.trim, roughness: 0.35, metalness: 0.4, emissive: ROOM.id === 'tower' ? 0x2a6f8a : 0x000000 });
    const backMat = new THREE.MeshStandardMaterial({ color: TH.back, roughness: 1 });

    function addBox(w, h, d, x, y, z, mat, edges) {
      const g = new THREE.BoxGeometry(w, h, d);
      const m = new THREE.Mesh(g, mat);
      m.position.set(x, y, z);
      m.castShadow = true;
      m.receiveShadow = true;
      roomGroup.add(m);
      if (edges) {
        const e = new THREE.LineSegments(new THREE.EdgesGeometry(g), radarLineMat);
        e.position.copy(m.position);
        e.layers.set(2);   // EDGE_LAYER (declared further down)
        radarEdges.add(e);
      }
      return m;
    }
    // Back wall with brick-ish panels, floor, side walls, ceiling.
    addBox(ROOM.w + 12, ROOM.h + 12, 0.4, ROOM.w / 2, ROOM.h / 2, -ROOM_DEPTH / 2 - 0.2, backMat);
    // Back-wall decoration (its faint glow goes out with the bulb, see glowMats).
    const backZ = -ROOM_DEPTH / 2 + 0.02;
    const glowMats = [];
    const glyphs = [];
    if (ROOM.id === 'tower') {
      // Floor-to-ceiling glass with a night skyline behind it and an "A" up top.
      const glass = new THREE.MeshStandardMaterial({ color: 0x2b4a74, roughness: 0.2, metalness: 0.3, emissive: 0x16304f });
      glowMats.push(glass);
      for (let i = 0; i < 4; i++) addBox(3.5, ROOM.h - 1, 0.08, 2 + i * 4, ROOM.h / 2, backZ, glass).castShadow = false;
      const city = new THREE.MeshStandardMaterial({ color: 0x0d1626, roughness: 1 });
      const lit = new THREE.MeshStandardMaterial({ color: 0xffe9a8, emissive: 0xffc860, emissiveIntensity: 0.9 });
      glowMats.push(lit);
      let seed = 7;
      const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
      for (let x = 0.5; x < ROOM.w; x += 1.1 + rnd() * 0.8) {
        const h = 2 + rnd() * 6;
        addBox(1 + rnd() * 0.6, h, 0.05, x, h / 2, backZ + 0.03, city).castShadow = false;
        for (let k = 0; k < 3; k++) if (rnd() < 0.6) addBox(0.12, 0.16, 0.04, x - 0.2 + rnd() * 0.4, 0.5 + rnd() * (h - 1), backZ + 0.06, lit).castShadow = false;
      }
      for (let i = 1; i < 4; i++) addBox(0.18, ROOM.h, 0.12, i * 4, ROOM.h / 2, backZ + 0.05, wallMat).castShadow = false;
      // The Avengers "A" in a ring, high on the glass.
      const logo = new THREE.Group();
      const ring = new THREE.Mesh(new THREE.TorusGeometry(1.2, 0.12, 8, 40), trimMat);
      const legL = new THREE.Mesh(new THREE.BoxGeometry(0.22, 2.3, 0.08), trimMat); legL.rotation.z = -0.36; legL.position.x = -0.38;
      const legR = legL.clone(); legR.rotation.z = 0.36; legR.position.x = 0.38;
      const bar = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.18, 0.08), trimMat); bar.position.y = -0.2;
      logo.add(ring, legL, legR, bar);
      logo.position.set(ROOM.w / 2, ROOM.h - 1.6, backZ + 0.1);
      roomGroup.add(logo);
    } else if (ROOM.id === 'sanctum') {
      // The Sanctum's round window (the seal of Vishanti panes) and glowing orange glyphs.
      const pane = new THREE.MeshStandardMaterial({ color: 0xbfd6ff, roughness: 0.6, emissive: 0x4a6a9a });
      glowMats.push(pane);
      const win = new THREE.Group();
      win.add(new THREE.Mesh(new THREE.CircleGeometry(3.1, 48), pane));
      const frame = new THREE.Mesh(new THREE.TorusGeometry(3.15, 0.22, 10, 48), trimMat);
      win.add(frame);
      for (let i = 0; i < 3; i++) { const m = new THREE.Mesh(new THREE.BoxGeometry(6.2, 0.14, 0.06), trimMat); m.rotation.z = (i * Math.PI) / 3; m.position.z = 0.03; win.add(m); }
      const inner = new THREE.Mesh(new THREE.TorusGeometry(1.4, 0.1, 8, 40), trimMat); inner.position.z = 0.03; win.add(inner);
      win.position.set(ROOM.w / 2, ROOM.h - 3.4, backZ + 0.02);
      roomGroup.add(win);
      const glyph = new THREE.MeshBasicMaterial({ color: 0xff8a1a, transparent: true, opacity: 0.75 });
      for (const gx of [4.5, ROOM.w - 4.5]) {
        const g = new THREE.Group();
        g.add(new THREE.Mesh(new THREE.TorusGeometry(1.1, 0.05, 6, 40), glyph));
        g.add(new THREE.Mesh(new THREE.TorusGeometry(0.75, 0.04, 6, 40), glyph));
        for (let i = 0; i < 2; i++) { const sq = new THREE.Mesh(new THREE.TorusGeometry(0.9, 0.035, 4, 4), glyph); sq.rotation.z = i * Math.PI / 4; g.add(sq); }
        g.position.set(gx, 6.6, backZ + 0.05);
        g.userData.spin = gx < ROOM.w / 2 ? 0.25 : -0.25;
        roomGroup.add(g);
        glyphs.push(g);
      }
      // Wood panelling strips.
      for (let x = 1.5; x < ROOM.w; x += 3) addBox(0.12, ROOM.h, 0.08, x, ROOM.h / 2, backZ + 0.01, wallMat).castShadow = false;
    } else {
      // Classic: tall window-like panels so the back wall isn't flat.
      const panelMat = new THREE.MeshStandardMaterial({ color: 0x9fc4ff, roughness: 1, emissive: 0x3a5f9a });
      glowMats.push(panelMat);
      for (let i = 0; i < 6; i++) {
        const panel = addBox(2.6, 6.5, 0.1, 2.5 + i * 4.2, 6.2, backZ, panelMat);
        panel.castShadow = false;
      }
    }
    addBox(ROOM.w + 12, 6, ROOM_DEPTH + 2, ROOM.w / 2, -3, 0, floorMat, true);
    addBox(5, ROOM.h + 12, ROOM_DEPTH + 2, -2.5, ROOM.h / 2, 0, wallMat, true);
    addBox(5, ROOM.h + 12, ROOM_DEPTH + 2, ROOM.w + 2.5, ROOM.h / 2, 0, wallMat, true);
    addBox(ROOM.w + 12, 5, ROOM_DEPTH + 2, ROOM.w / 2, ROOM.h + 2.5, 0, wallMat, false);
    // Pillars (the Sanctum's two columns): solid, with a brass cap you can stand on.
    for (const r of ROOM.solids) {
      if (!r.inner) continue;
      addBox(r.w, r.h, ROOM_DEPTH * 0.8, r.x + r.w / 2, r.y + r.h / 2, 0, wallMat, true);
      addBox(r.w + 0.3, 0.25, ROOM_DEPTH * 0.84, r.x + r.w / 2, r.y + r.h - 0.12, 0, trimMat);
      addBox(r.w + 0.3, 0.3, ROOM_DEPTH * 0.84, r.x + r.w / 2, r.y + 0.15, 0, trimMat);
    }
    for (const p of ROOM.thins) {
      addBox(p.w, PLAT_T, ROOM_DEPTH * 0.7, p.x + p.w / 2, p.y - PLAT_T / 2, 0, platMat, true);
      // Gold end caps, like the screenshot's platforms.
      addBox(0.25, PLAT_T + 0.08, ROOM_DEPTH * 0.72, p.x + 0.125, p.y - PLAT_T / 2, 0, trimMat);
      addBox(0.25, PLAT_T + 0.08, ROOM_DEPTH * 0.72, p.x + p.w - 0.125, p.y - PLAT_T / 2, 0, trimMat);
    }

    // The bulb: cord + glass + cage. `bulbPivot` swings when punched.
    const bulbPivot = new THREE.Group();
    bulbPivot.position.set(ROOM.bulb.x, ROOM.h, 0.6);
    scene.add(bulbPivot);
    const cordLen = ROOM.h - ROOM.bulb.y;
    const cord = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, cordLen, 6), new THREE.MeshBasicMaterial({ color: 0x111111 }));
    cord.position.y = -cordLen / 2;
    bulbPivot.add(cord);
    const glassMat = new THREE.MeshStandardMaterial({ color: 0xfff4d6, emissive: 0xffc870, emissiveIntensity: 2.2, roughness: 0.2 });
    const glass = new THREE.Mesh(new THREE.SphereGeometry(ROOM.bulb.r, 20, 14), glassMat);
    glass.position.y = -cordLen;
    bulbPivot.add(glass);
    const cage = new THREE.Mesh(new THREE.SphereGeometry(ROOM.bulb.r * 1.25, 8, 6), new THREE.MeshBasicMaterial({ color: 0x222222, wireframe: true }));
    cage.position.y = -cordLen;
    bulbPivot.add(cage);
    // Glow halo while the bulb is locked (can't be broken).
    const halo = new THREE.Mesh(new THREE.RingGeometry(ROOM.bulb.r * 1.6, ROOM.bulb.r * 2.1, 32), new THREE.MeshBasicMaterial({ color: 0x7fd3ff, transparent: true, opacity: 0.6, side: THREE.DoubleSide }));
    halo.position.y = -cordLen;
    bulbPivot.add(halo);

    // ---------- fighters ----------
    const views = new Map();   // id → { root, rig, f, color, tag, card, overlayUntil, ... }
    const fightersGroup = new THREE.Group();
    scene.add(fightersGroup);
    const RADAR_LAYER = 1;   // fighters drawn as radar silhouettes
    const EDGE_LAYER = 2;    // room outlines in the radar view
    const radarMat = new THREE.MeshBasicMaterial({ color: 0xff3030, wireframe: true, transparent: true, opacity: 0.7 });

    // One view per fighter (with a HUD card) and per Loki decoy (no card; it
    // copies its owner's look, colour and name tag — that's the trick).
    const bubbleGeo = new THREE.SphereGeometry(1.15, 20, 14);
    function createView(f, color, tagName, isYou) {
      const root = new THREE.Group();
      root.position.set(f.x, f.y, 0);
      fightersGroup.add(root);
      // Shield bubble (spawn shield); also the shimmer for invisibility / phasing.
      const bubble = new THREE.Mesh(bubbleGeo, new THREE.MeshBasicMaterial({ color: 0x9ad8ff, transparent: true, opacity: 0.18, depthWrite: false }));
      bubble.position.y = C.H / 2;
      root.add(bubble);
      const tag = document.createElement('div');
      tag.className = 'arena-tag' + (isYou ? ' is-you' : '');
      tag.style.setProperty('--tag', color);
      tag.innerHTML = `<span class="arena-tag-name">${esc(tagName)}</span><span class="arena-tag-arrow"></span>`;
      tagsEl.appendChild(tag);
      return { f, root, rig: null, color, tag, card: null, bubble, overlayUntil: 0, base: null, scaleAt: 0, yaw: yawFor(f.facing), punchAlt: false, wasGround: true, downAt: 0 };
    }
    match.fighters.forEach((f, i) => {
      const color = SLOT_COLORS[i % SLOT_COLORS.length];
      const view = createView(f, color, f.id === localId ? 'You' : f.name, f.id === localId);
      const card = document.createElement('div');
      card.className = 'arena-card' + (f.id === localId ? ' is-you' : '');
      card.style.setProperty('--tag', color);
      card.innerHTML = `<div class="arena-card-name">${esc(f.id === localId ? 'You' : f.name)}</div>
        <div class="arena-card-hp"><span class="arena-card-hp-num">100</span><small>HP</small></div>
        <div class="arena-card-bar"><i></i></div>
        <div class="arena-card-stocks"></div>
        ${A.has(f, 'dd_radar') ? '<div class="arena-card-power" title="Radar Sense">DD</div>' : ''}`;
      cardsEl.appendChild(card);
      view.card = card;
      views.set(f.id, view);
    });
    function buildBody(v) {
      v.rig = kit.buildPlayer(v.f.look || Playground3D.defaultCharacter());
      v.root.add(v.rig);
      try { addCostume(v); } catch (err) { console.warn('[arena] costume failed', err); }
    }
    // Decoys come and go during the match.
    function syncDecoys() {
      for (const d of match.decoys) {
        if (views.has(d.id)) continue;
        const ov = views.get(d.owner);
        const v = createView(d, ov ? ov.color : '#fff', d.owner === localId ? 'You' : d.name, d.owner === localId);
        v.isDecoy = true;
        views.set(d.id, v);
        if (bodiesBuilt) buildBody(v);
      }
      for (const [id, v] of views) {
        if (!v.isDecoy || match.decoys.includes(v.f)) continue;
        if (v.rig) kit.disposeActor(v.rig);
        fightersGroup.remove(v.root);
        v.tag.remove();
        views.delete(id);
      }
    }

    // Bodies appear once the realistic models are ready (spinner until then).
    // (The callback can run synchronously when the models are already loaded,
    // so `gate` is declared first and only cleared through `settled`.)
    // The gate can call back synchronously (models already loaded), before
    // the helpers further down exist, so the bodies are built by
    // buildBodies() once setup is complete (see the end of start()).
    let gate = null;
    let settled = false;
    let setupDone = false;
    let bodiesBuilt = false;
    function buildBodies() {
      if (bodiesBuilt || !alive) return;
      bodiesBuilt = true;
      for (const v of views.values()) buildBody(v);
    }
    gate = kit.gateCharacters(container, 'Loading fighters…', () => {
      settled = true;
      if (setupDone) buildBodies();
    });
    if (settled) gate = null;

    // ---------- costume pieces (one per power) ----------
    // Built for a 0.55 m head / chest centred on the anchor, facing +Z.
    // Rigged bodies hang them on the humanoid's slots; box bodies on the
    // biggest mesh of the head / torso bone, measured in that bone's space.
    const _cbox = new THREE.Box3();
    const _cv = new THREE.Vector3();
    const _cs = new THREE.Vector3();
    function biggestMesh(obj) {
      let best = null, bestV = 0;
      obj.traverse((m) => {
        if (!m.isMesh || !m.geometry) return;
        if (!m.geometry.boundingBox) m.geometry.computeBoundingBox();
        m.geometry.boundingBox.getSize(_cs);
        const vol = _cs.x * _cs.y * _cs.z;
        if (vol > bestV) { bestV = vol; best = m; }
      });
      return best;
    }
    // A group centred on `bone`'s main mesh, scaled so 0.55 = that mesh's height.
    function boneAnchor(bone) {
      const mesh = bone && biggestMesh(bone);
      if (!mesh) return null;
      v_updateWorld(bone);
      _cbox.setFromObject(mesh);
      _cbox.getCenter(_cv);
      _cbox.getSize(_cs);
      const g = new THREE.Group();
      bone.add(g);
      g.position.copy(bone.worldToLocal(_cv.clone()));
      const ws = new THREE.Vector3();
      bone.getWorldScale(ws);
      g.scale.setScalar((_cs.y / 0.55) / (ws.y || 1));
      return { g, w: _cs.x / _cs.y, d: _cs.z / _cs.y };
    }
    function v_updateWorld(o) { let r = o; while (r.parent) r = r.parent; r.updateMatrixWorld(true); }
    const COSTUME_RED = 0x8e0f1b;
    function ddCowl(rigged) {
      const g = new THREE.Group();
      const red = new THREE.MeshStandardMaterial({ color: COSTUME_RED, roughness: 0.45 });
      const lens = new THREE.MeshStandardMaterial({ color: 0x2a0004, roughness: 0.2, metalness: 0.3 });
      if (rigged) {
        const cap = new THREE.Mesh(new THREE.SphereGeometry(0.315, 24, 14, 0, Math.PI * 2, 0, Math.PI * 0.6), red);
        cap.scale.set(1, 1.05, 1.08);
        cap.position.y = 0.03;
        g.add(cap);
      } else {
        const cap = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.36, 0.6), red);
        cap.position.y = 0.11;
        g.add(cap);
      }
      for (const sx of [-1, 1]) {
        const horn = new THREE.Mesh(new THREE.ConeGeometry(0.045, 0.16, 10), red);
        horn.position.set(sx * 0.13, rigged ? 0.3 : 0.33, 0.1);
        horn.rotation.z = -sx * 0.35;
        g.add(horn);
        const eye = new THREE.Mesh(new THREE.PlaneGeometry(0.13, 0.065), lens);
        eye.position.set(sx * 0.1, rigged ? 0.04 : 0.03, rigged ? 0.305 : 0.302);
        eye.rotation.z = sx * 0.15;
        g.add(eye);
      }
      return g;
    }
    function spiderEmblem() {
      const g = new THREE.Group();
      const black = new THREE.MeshBasicMaterial({ color: 0x111111 });
      const body = new THREE.Mesh(new THREE.SphereGeometry(0.045, 10, 8), black);
      body.scale.set(0.8, 1.5, 0.4);
      g.add(body);
      for (const sx of [-1, 1]) for (let i = 0; i < 4; i++) {
        const leg = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.014, 0.01), black);
        const a = (-0.6 + i * 0.4) * sx;
        leg.position.set(sx * 0.07, 0.05 - i * 0.035, 0);
        leg.rotation.z = a;
        g.add(leg);
      }
      return g;
    }
    // Small pieces for the other heroes.
    const mat = (color, extra) => new THREE.MeshStandardMaterial(Object.assign({ color, roughness: 0.45 }, extra || {}));
    function disc(r, color, extra) { const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, 0.03, 24), mat(color, extra)); m.rotation.x = Math.PI / 2; return m; }
    const PIECES = {
      // chest front (z +), chest back (z −) and head pieces, built for a 0.55 m part
      thor_mjolnir: { back: () => { const g = new THREE.Group(); const cape = new THREE.Mesh(new THREE.PlaneGeometry(0.62, 1.15), mat(0xb3121b, { side: THREE.DoubleSide })); cape.position.y = -0.45; cape.rotation.x = 0.12; g.add(cape); return g; } },
      cm_beam: { front: () => { const g = new THREE.Group(); const star = new THREE.Mesh(new THREE.CircleGeometry(0.11, 5), mat(0xf5c518, { emissive: 0x6a4a00 })); star.rotation.z = Math.PI / 2; g.add(star); return g; } },
      wanda_hex: { head: () => { const g = new THREE.Group(); const t = new THREE.Mesh(new THREE.ConeGeometry(0.09, 0.2, 4), mat(0xc2112b, { metalness: 0.4 })); t.position.set(0, 0.25, 0.27); g.add(t); for (const sx of [-1, 1]) { const w = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.04, 0.03), mat(0xc2112b)); w.position.set(sx * 0.15, 0.2, 0.27); w.rotation.z = sx * 0.5; g.add(w); } return g; } },
      ironman_suit: { front: () => { const g = new THREE.Group(); g.add(disc(0.07, 0x9ff4ff, { emissive: 0x38d8ff, emissiveIntensity: 2 })); const rim = new THREE.Mesh(new THREE.TorusGeometry(0.085, 0.015, 8, 24), mat(0x888888, { metalness: 0.8 })); g.add(rim); return g; } },
      strange_portals: { front: () => { const g = new THREE.Group(); g.add(disc(0.07, 0xd4a52a, { metalness: 0.7 })); const eye = disc(0.035, 0x2fd06a, { emissive: 0x0d6a2a }); eye.position.z = 0.02; g.add(eye); return g; }, back: () => { const cape = new THREE.Mesh(new THREE.PlaneGeometry(0.7, 1.2), mat(0xa3121a, { side: THREE.DoubleSide })); cape.position.y = -0.45; cape.rotation.x = 0.1; const g = new THREE.Group(); g.add(cape); return g; } },
      panther_dash: { front: () => { const g = new THREE.Group(); for (let i = 0; i < 7; i++) { const t = new THREE.Mesh(new THREE.ConeGeometry(0.018, 0.06, 6), mat(0xd8d8e8, { metalness: 0.9 })); const a = Math.PI * (0.15 + i * 0.7 / 6); t.position.set(Math.cos(a) * 0.17, 0.24 - Math.sin(a) * 0.08, 0); t.rotation.z = Math.PI; g.add(t); } return g; } },
      loki_decoys: { head: () => { const g = new THREE.Group(); for (const sx of [-1, 1]) { const horn = new THREE.Mesh(new THREE.TorusGeometry(0.12, 0.025, 8, 16, Math.PI * 0.9), mat(0xd9a521, { metalness: 0.7 })); horn.position.set(sx * 0.12, 0.28, 0.2); horn.rotation.set(0, sx > 0 ? 0 : Math.PI, Math.PI * 0.35); g.add(horn); } return g; } },
      cap_shield: { back: () => capShieldMesh() },
      wolvie_heal: { front: () => { const g = new THREE.Group(); const x1 = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.035, 0.02), mat(0xf2c200)); x1.rotation.z = 0.7; const x2 = x1.clone(); x2.rotation.z = -0.7; g.add(x1, x2); return g; } },
      hawkeye_arrow: { back: () => { const g = new THREE.Group(); const q = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.06, 0.5, 12), mat(0x5b2a7a)); q.rotation.z = 0.5; g.add(q); for (let i = 0; i < 3; i++) { const a = new THREE.Mesh(new THREE.ConeGeometry(0.025, 0.08, 6), mat(0x7a3fb0)); a.position.set(-0.13 + i * 0.03, 0.27, 0); a.rotation.z = 0.5; g.add(a); } return g; } },
      torch_flame: { front: () => fourBadge(0xff6a1a) },
      sue_invis: { front: () => fourBadge(0x2f7bff) },
      reed_stretch: { front: () => fourBadge(0x2f7bff) },
      vision_phase: { head: () => { const g = new THREE.Group(); const gem = new THREE.Mesh(new THREE.OctahedronGeometry(0.05), mat(0xf2d33a, { emissive: 0x8a7a00, emissiveIntensity: 1.5 })); gem.position.set(0, 0.17, 0.29); g.add(gem); return g; } },
      widow_bite: { front: () => hourglass() },
      widow_grapple: { front: () => hourglass() },
      starlord_boots: { head: () => { const g = new THREE.Group(); for (const sx of [-1, 1]) { const eye = new THREE.Mesh(new THREE.SphereGeometry(0.06, 12, 8), mat(0xd01818, { emissive: 0x6a0000 })); eye.scale.set(1.2, 0.8, 0.5); eye.position.set(sx * 0.1, 0.05, 0.29); g.add(eye); } return g; } },
      antman_size: { front: () => { const g = new THREE.Group(); g.add(disc(0.08, 0xc81d1d)); const a = disc(0.045, 0x111111); a.position.z = 0.02; g.add(a); return g; } },
      // step 7, batch 1
      dd_club: { back: () => { const g = new THREE.Group(); for (const a of [0.35, -0.35]) { const c = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.03, 0.62, 10), mat(0x8a0f14, { roughness: 0.35 })); c.rotation.z = a; g.add(c); } return g; } },
      ironfist_chi: { front: () => { const g = new THREE.Group(); g.add(disc(0.09, 0x111111)); const d = new THREE.Mesh(new THREE.TorusGeometry(0.06, 0.016, 8, 20, Math.PI * 1.5), mat(0xf2c200, { emissive: 0x6a4a00 })); d.position.z = 0.02; g.add(d); return g; } },
      cage_skin: { head: () => { const g = new THREE.Group(); const band = new THREE.Mesh(new THREE.TorusGeometry(0.29, 0.03, 8, 28, Math.PI), mat(0xc9ccd4, { metalness: 0.85, roughness: 0.25 })); band.rotation.set(-Math.PI / 2, 0, 0); band.position.set(0, 0.16, 0.02); g.add(band); return g; } },
      moon_switch: { front: () => { const g = new THREE.Group(); g.add(disc(0.085, 0xf4f4f4)); const cut = disc(0.07, 0x1a1a22); cut.position.set(0.035, 0.01, 0.012); g.add(cut); return g; },
        back: () => { const g = new THREE.Group(); const cape = new THREE.Mesh(new THREE.PlaneGeometry(0.75, 1.25), mat(0xf2f2ee, { side: THREE.DoubleSide })); cape.position.y = -0.45; cape.rotation.x = 0.12; g.add(cape); return g; } },
      // step 7, batch 2
      storm_weather: { head: () => { const g = new THREE.Group(); const band = new THREE.Mesh(new THREE.TorusGeometry(0.29, 0.022, 8, 28, Math.PI), mat(0xe8eaf0, { metalness: 0.9, roughness: 0.2 })); band.rotation.set(-Math.PI / 2, 0, 0); band.position.set(0, 0.2, 0.02); g.add(band); const gem = new THREE.Mesh(new THREE.OctahedronGeometry(0.045), mat(0xe8eaf0, { metalness: 0.9 })); gem.scale.y = 1.6; gem.position.set(0, 0.22, 0.29); g.add(gem); return g; } },
      cyclops_optic: { head: () => { const g = new THREE.Group(); const visor = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.08, 0.06), mat(0xff1a1a, { emissive: 0xc00000, emissiveIntensity: 1.4 })); visor.position.set(0, 0.06, 0.27); g.add(visor); const strap = new THREE.Mesh(new THREE.TorusGeometry(0.29, 0.025, 6, 28), mat(0xd6b400, { metalness: 0.6 })); strap.rotation.x = Math.PI / 2; strap.position.y = 0.06; g.add(strap); return g; } },
      magneto_metal: { head: () => { const g = new THREE.Group(); const dome = new THREE.Mesh(new THREE.SphereGeometry(0.31, 20, 12, 0, Math.PI * 2, 0, Math.PI / 2), mat(0x9c1020, { metalness: 0.5, roughness: 0.35 })); dome.position.y = 0.06; g.add(dome); for (const sx of [-1, 1]) { const fin = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.16, 0.12), mat(0x9c1020, { metalness: 0.5 })); fin.position.set(sx * 0.3, 0.02, 0); g.add(fin); } return g; } },
      nightcrawler_bamf: { back: () => { const g = new THREE.Group(); const tail = new THREE.Mesh(new THREE.TorusGeometry(0.32, 0.025, 6, 24, Math.PI * 1.2), mat(0x1d2a6e)); tail.position.set(0.18, -0.75, 0); tail.rotation.z = -0.4; g.add(tail); const tip = new THREE.Mesh(new THREE.ConeGeometry(0.06, 0.12, 3), mat(0x1d2a6e)); tip.position.set(0.48, -0.55, 0); g.add(tip); return g; } },
      jean_tk: { front: () => { const g = new THREE.Group(); for (const sx of [-1, 1]) { const w = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.025, 0.02), mat(0xf2b200, { emissive: 0x6a4a00 })); w.position.set(sx * 0.045, 0.02, 0); w.rotation.z = sx * 0.6; g.add(w); } const body = new THREE.Mesh(new THREE.ConeGeometry(0.03, 0.12, 6), mat(0xf2b200, { emissive: 0x6a4a00 })); body.rotation.z = Math.PI; body.position.y = -0.03; g.add(body); return g; } },
      iceman_ice: { front: () => { const g = new THREE.Group(); const c = new THREE.Mesh(new THREE.OctahedronGeometry(0.07), mat(0xbfe9ff, { emissive: 0x3a8ab8, transparent: true, opacity: 0.9 })); c.scale.y = 1.5; g.add(c); return g; } },
      // step 7, batch 3
      drax_still: { front: () => { const g = new THREE.Group(); for (const [x, y, r] of [[-0.09, 0.03, 0.5], [0.09, 0.03, -0.5], [0, -0.07, 0]]) { const t = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.022, 0.015), mat(0xa8231c)); t.position.set(x, y, 0); t.rotation.z = r; g.add(t); } return g; } },
      rocket_gun: { back: () => { const g = new THREE.Group(); const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.07, 0.75, 12), mat(0x5a5f66, { metalness: 0.8, roughness: 0.35 })); barrel.rotation.z = 0.6; g.add(barrel); const box = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.16, 0.14), mat(0xd86a1a, { metalness: 0.4 })); box.position.set(0.06, -0.05, 0); box.rotation.z = 0.6; g.add(box); return g; } },
      groot_roots: { head: () => { const g = new THREE.Group(); for (const [x, r] of [[-0.12, 0.5], [0.1, -0.4], [0.02, 0.05]]) { const tw = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.025, 0.22, 6), mat(0x6b4a2b)); tw.position.set(x, 0.33, 0); tw.rotation.z = r; g.add(tw); const leaf = new THREE.Mesh(new THREE.SphereGeometry(0.04, 8, 6), mat(0x4caf3c)); leaf.scale.set(1, 0.5, 0.7); leaf.position.set(x - Math.sin(r) * 0.11, 0.44, 0); g.add(leaf); } return g; } },
      // step 7, batch 4
      thanos_snap: { front: () => { const g = new THREE.Group(); g.add(disc(0.1, 0xd4a52a, { metalness: 0.8, roughness: 0.3 })); const gems = [0x9b30ff, 0x2f6bff, 0xff2a2a, 0xffd400, 0x33d16a, 0xff8a1a]; gems.forEach((c, i) => { const a = (i / 6) * Math.PI * 2; const s = new THREE.Mesh(new THREE.SphereGeometry(0.018, 8, 6), mat(c, { emissive: c, emissiveIntensity: 0.8 })); s.position.set(Math.cos(a) * 0.06, Math.sin(a) * 0.06, 0.02); g.add(s); }); return g; } },
      ultron_upload: { head: () => { const g = new THREE.Group(); for (const sx of [-1, 1]) { const eye = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.035, 0.03), mat(0xff2020, { emissive: 0xff0000, emissiveIntensity: 2 })); eye.position.set(sx * 0.1, 0.06, 0.29); eye.rotation.z = sx * -0.25; g.add(eye); } const mouth = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.02, 0.03), mat(0xff2020, { emissive: 0xc00000 })); mouth.position.set(0, -0.1, 0.28); g.add(mouth); return g; } },
      goblin_bombs: { front: () => { const g = new THREE.Group(); const p = new THREE.Mesh(new THREE.SphereGeometry(0.06, 12, 8), mat(0xe8761a)); p.scale.y = 0.85; g.add(p); const st = new THREE.Mesh(new THREE.CylinderGeometry(0.01, 0.012, 0.04, 6), mat(0x3a5a1a)); st.position.y = 0.06; g.add(st); return g; } },
      goblin_glider: { head: () => { const g = new THREE.Group(); for (const sx of [-1, 1]) { const ear = new THREE.Mesh(new THREE.ConeGeometry(0.05, 0.16, 6), mat(0x3a8a2a)); ear.position.set(sx * 0.2, 0.27, 0); ear.rotation.z = sx * -0.5; g.add(ear); } return g; } },
      mysterio_fog: { head: () => { const g = new THREE.Group(); const bowl = new THREE.Mesh(new THREE.SphereGeometry(0.38, 20, 14), new THREE.MeshStandardMaterial({ color: 0xd8f0ff, transparent: true, opacity: 0.25, roughness: 0.05, metalness: 0.3, depthWrite: false })); bowl.position.y = 0.04; g.add(bowl); return g; },
        back: () => { const g = new THREE.Group(); const cape = new THREE.Mesh(new THREE.PlaneGeometry(0.72, 1.2), mat(0x7a2a8a, { side: THREE.DoubleSide })); cape.position.y = -0.45; cape.rotation.x = 0.12; g.add(cape); return g; } },
      falcon_wings: { back: () => { const g = new THREE.Group(); for (const sx of [-1, 1]) { const w = new THREE.Mesh(new THREE.PlaneGeometry(0.9, 0.28), mat(0x8a8f99, { metalness: 0.6, side: THREE.DoubleSide })); w.position.set(sx * 0.5, 0.05, -0.05); w.rotation.z = sx * -0.35; g.add(w); } return g; } },
    };
    function fourBadge(color) {
      const g = new THREE.Group();
      g.add(disc(0.09, 0xf4f4f4));
      const v = new THREE.Mesh(new THREE.BoxGeometry(0.025, 0.11, 0.02), mat(color)); v.position.set(0.02, 0, 0.02);
      const h = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.025, 0.02), mat(color)); h.position.set(0, -0.01, 0.02);
      const d = new THREE.Mesh(new THREE.BoxGeometry(0.025, 0.09, 0.02), mat(color)); d.position.set(-0.015, 0.02, 0.02); d.rotation.z = -0.6;
      g.add(v, h, d);
      return g;
    }
    function hourglass() {
      const g = new THREE.Group();
      for (const sy of [-1, 1]) { const t = new THREE.Mesh(new THREE.CircleGeometry(0.05, 3), mat(0xd01818)); t.position.y = sy * 0.035; t.rotation.z = sy > 0 ? -Math.PI / 2 : Math.PI / 2; g.add(t); }
      return g;
    }
    function capShieldMesh() {
      const g = new THREE.Group();
      const rings = [[0.26, 0xc0141c], [0.2, 0xf4f4f4], [0.14, 0xc0141c], [0.09, 0x1d3d9a]];
      rings.forEach(([r, c], i) => { const d = disc(r, c, { metalness: 0.5 }); d.position.z = i * 0.006; g.add(d); });
      const star = new THREE.Mesh(new THREE.CircleGeometry(0.07, 5), mat(0xf4f4f4)); star.position.z = 0.03; star.rotation.z = Math.PI / 2; g.add(star);
      return g;
    }
    // Where front / back / head pieces hang: chest and head anchors (scaled so 0.55 = that part).
    function anchorFor(v, part) {
      const inst = v.rig.userData.humanoid;
      const bones = v.rig.userData.bones;
      if (inst && inst.attachSlot) {
        const slot = inst.attachSlot(part === 'head' ? 'head' : 'chest', { center: true, fit: 0.55 });
        if (slot) slot.userData.arenaCostume = true;
        return slot ? { g: slot, d: part === 'head' ? 1 : 0.73 } : null;
      }
      const bone = part === 'head' ? bones && bones.head : bones && (bones.torso || bones.body);
      const a = bone ? boneAnchor(bone) : null;
      if (a) a.g.userData.arenaCostume = true;
      return a;
    }
    function addCostume(v) {
      const f = v.f;
      const inst = v.rig.userData.humanoid;
      const bones = v.rig.userData.bones;
      let frontN = A.has(f, 'spidey_web') ? 1 : 0;   // the spider emblem takes the middle
      const anchors = {};
      const anchor = (part) => (anchors[part] !== undefined ? anchors[part] : (anchors[part] = anchorFor(v, part)));
      for (const id of f.loadout) {
        const pc = PIECES[id];
        if (!pc) continue;
        if (pc.head) { const a = anchor('head'); if (a) a.g.add(pc.head()); }
        if (pc.front) {
          const a = anchor('chest');
          if (a) {
            const e = pc.front();
            // Badges side by side across the chest when there are several.
            const slots = [[0, 0.06], [-0.13, 0.12], [0.13, 0.12], [0, -0.08]];
            const [x, y] = slots[frontN++ % slots.length];
            e.position.set(x, y, inst ? 0.2 : a.d * 0.275 + 0.012);
            if (!inst) e.scale.setScalar(1.3);
            a.g.add(e);
          }
        }
        if (pc.back) {
          const a = anchor('chest');
          if (a) {
            const e = pc.back();
            e.position.z += inst ? -0.2 : -(a.d * 0.275 + 0.03);
            e.rotation.y += Math.PI;
            if (id === 'cap_shield') v.capBack = e;
            if (id === 'moon_switch') v.moonCape = e;
            a.g.add(e);
          }
        }
      }
      if (A.has(f, 'dd_radar') || A.has(f, 'dd_club')) {
        if (inst && inst.attachSlot) {
          const slot = inst.attachSlot('head', { center: true, fit: 0.55 });
          if (slot) { slot.userData.arenaCostume = true; slot.add(ddCowl(true)); }
        } else if (bones && bones.head) {
          const a = boneAnchor(bones.head);
          if (a) { a.g.userData.arenaCostume = true; a.g.add(ddCowl(false)); }
        }
      }
      if (A.has(f, 'spidey_web')) {
        if (inst && inst.attachSlot) {
          const slot = inst.attachSlot('chest', { center: true, fit: 0.55 });
          if (slot) { slot.userData.arenaCostume = true; const e = spiderEmblem(); e.position.set(0, 0.04, 0.2); slot.add(e); }
        } else if (bones && (bones.torso || bones.body)) {
          const a = boneAnchor(bones.torso || bones.body);
          if (a) { a.g.userData.arenaCostume = true; const e = spiderEmblem(); e.scale.setScalar(1.4); e.position.set(0, 0.05, a.d * 0.275 + 0.01); a.g.add(e); }
        }
      }
    }

    // Fit the avatar to the fighter's height (bodies differ by build).
    const _box = new THREE.Box3();
    const _size = new THREE.Vector3();
    // Measured once, standing, from the body's own meshes only: costume
    // pieces are skipped (a rigged body's head slot reports a huge box, which
    // used to shrink every Radar Sense fighter), and re-measuring every
    // second made bodies pulse as their poses changed.
    const _mb = new THREE.Box3();
    function bodyBox(rig) {
      rig.updateMatrixWorld(true);
      _box.makeEmpty();
      (function walk(o) {
        if (o.userData && o.userData.arenaCostume) return;
        if (o.isMesh && o.geometry && o.visible) {
          if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
          _mb.copy(o.geometry.boundingBox).applyMatrix4(o.matrixWorld);
          _box.union(_mb);
        }
        for (const c of o.children) walk(c);
      })(rig);
      return _box;
    }
    function fitRig(v) {
      if (!v.rig || v.fitted) return;
      const f = v.f;
      if (!f.alive || !f.onGround) return;
      const rs = v.root.scale.x;
      v.root.scale.setScalar(1);       // measure at normal size (Hulk / Ant-Man scale the root)
      v.rig.scale.setScalar(1);
      bodyBox(v.rig).getSize(_size);
      v.root.scale.setScalar(rs);
      if (_size.y > 0.3 && _size.y < 5) { v.rig.scale.setScalar(C.H / _size.y); v.fitted = true; }
    }

    function setRadarLayer(obj, on) {
      obj.traverse((m) => { if (on) m.layers.enable(RADAR_LAYER); else m.layers.disable(RADAR_LAYER); });
    }

    // Drive the rigged body from the sim's animation name.
    const STATE_FOR = { idle: 'idle', run: 'run', jump: 'jumpUp', fall: 'fall', wallslide: 'fall', hurt: 'fall', down: 'down' };
    function animate(v, dt, now) {
      const inst = v.rig && v.rig.userData.humanoid;
      const f = v.f;
      if (!inst) { animateBones(v, dt, now); return; }
      const anim = A.animOf(f);
      if (anim === 'frozen') return;   // frozen solid: the pose stops where it was
      if (now < v.overlayUntil) { inst.update(dt); return; }
      let base = STATE_FOR[anim] || 'idle';
      if (anim === 'punch' || anim === 'uppunch') base = f.onGround ? 'idle' : 'fall';
      let ts = 1;
      if (base === 'run') ts = Math.max(0.6, Math.abs(f.vx) / C.RUN * 1.15);
      if (base !== v.base || v.forceBase) {
        inst.setState(base, ts, true);
        v.base = base;
        v.forceBase = false;
      } else inst.setState(base, ts);
      inst.update(dt);
    }
    // Box / procedural bodies (root.userData.bones): the same hand poses
    // /world uses for walking and the jab, plus jump, up-punch, aiming,
    // hurt and knocked-down poses.
    function animateBones(v, dt, now) {
      const b = v.rig && v.rig.userData.bones;
      if (!b || !b.leftLeg || !b.rightArm) return;
      const f = v.f;
      const anim = A.animOf(f);
      // Knocked down: tip over onto the back; stand back up on respawn.
      const lie = anim === 'down' ? 1 : 0;
      v.lieW = (v.lieW || 0) + (lie - (v.lieW || 0)) * Math.min(1, dt * 10);
      v.rig.rotation.order = 'YXZ';
      v.rig.rotation.x = -Math.PI / 2 * v.lieW;
      if (anim === 'run' && f.onGround) {
        v.walkClock = (v.walkClock || 0) + dt * Math.max(0.6, Math.abs(f.vx) / C.RUN) * 1.6;
        kit.walkPose(b, v.walkClock * Math.PI * 2, false);
      } else {
        kit.dampPose(b, Math.min(1, dt * 10));
        b.body.rotation.z = 0;
        if (anim === 'jump' || anim === 'fall' || anim === 'wallslide') {
          // Tucked legs, arms out for balance.
          b.leftLeg.rotation.x += (-0.7 - b.leftLeg.rotation.x) * Math.min(1, dt * 14);
          b.rightLeg.rotation.x += (0.35 - b.rightLeg.rotation.x) * Math.min(1, dt * 14);
          b.leftArm.rotation.x += (-0.9 - b.leftArm.rotation.x) * Math.min(1, dt * 14);
          b.rightArm.rotation.x += (-0.5 - b.rightArm.rotation.x) * Math.min(1, dt * 14);
        } else if (anim === 'hurt') {
          b.body.rotation.x += (-0.3 - b.body.rotation.x) * Math.min(1, dt * 16);
        }
      }
      // Arm overrides: aimed power, then punches.
      if (now < (v.castUntil || 0)) {
        const up = Math.atan2(v.castAy || 0, Math.abs(v.castAx || 1));
        b.rightArm.rotation.x = -(Math.PI / 2 + up);
        b.rightArm.rotation.z = 0;
      } else if (now < (v.jabUntil || 0)) {
        if (v.jabUp) {
          const t = 1 - (v.jabUntil - now) / kit.jabMs;
          b.rightArm.rotation.x = -Math.PI * (0.55 + 0.4 * Math.sin(Math.min(1, t) * Math.PI));
        } else kit.jabPose(b, v.jabUntil, now);
      } else if (anim === 'charge') {
        // Iron Fist winding up: fist pulled back by the hip, trembling.
        b.rightArm.rotation.x = 0.85 + 0.05 * Math.sin(now / 25);
        b.rightArm.rotation.z = 0;
      }
    }

    function playOverlay(v, clip, ms, ts) {
      const inst = v.rig && v.rig.userData.humanoid;
      if (!inst) return;
      inst.play(clip, { restart: true, once: true, fade: 0.05, timeScale: ts || 1.6 });
      v.overlayUntil = performance.now() + ms;
      v.forceBase = true;
    }

    // ---------- effects ----------
    const fx = [];   // { mesh, life, max, grow }
    const sparkGeo = new THREE.SphereGeometry(0.18, 10, 8);
    const ringGeo = new THREE.RingGeometry(0.85, 1, 40);
    function spark(x, y, color, size) {
      const m = new THREE.Mesh(sparkGeo, new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 1, depthWrite: false }));
      m.position.set(x, y, 0.8);
      m.scale.setScalar(size || 1);
      scene.add(m);
      fx.push({ mesh: m, life: 0.25, max: 0.25, grow: 6 });
    }
    function ring(x, y, color, life, grow, radar) {
      const m = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.9, side: THREE.DoubleSide, depthWrite: false }));
      m.position.set(x, y, 0.9);
      m.scale.setScalar(0.3);
      if (radar) m.layers.set(EDGE_LAYER);   // radar pulses: outline pass, no wireframe override
      scene.add(m);
      fx.push({ mesh: m, life, max: life, grow });
    }
    function tickFx(dt) {
      for (let i = fx.length - 1; i >= 0; i--) {
        const e = fx[i];
        e.life -= dt;
        const k = e.life / e.max;
        e.mesh.scale.multiplyScalar(1 + e.grow * dt);
        e.mesh.material.opacity = Math.max(0, k);
        if (e.life <= 0) {
          scene.remove(e.mesh);
          e.mesh.material.dispose();
          fx.splice(i, 1);
        }
      }
    }

    // Short synthesised sounds (no assets).
    let actx = null;
    function beep(freq, dur, type, vol, slide) {
      if (o.attract) return;   // the menu's background match is silent
      try {
        if (!actx) actx = new (window.AudioContext || window.webkitAudioContext)();
        const t = actx.currentTime;
        const osc = actx.createOscillator();
        const g = actx.createGain();
        osc.type = type || 'square';
        osc.frequency.setValueAtTime(freq, t);
        if (slide) osc.frequency.exponentialRampToValueAtTime(Math.max(30, freq * slide), t + dur);
        g.gain.setValueAtTime(vol || 0.06, t);
        g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
        osc.connect(g).connect(actx.destination);
        osc.start(t);
        osc.stop(t + dur + 0.02);
      } catch (_) {}
    }

    let killedBy = null;   // who knocked you out last (for the KO banner)

    // ---------- events from the sim ----------
    function showBanner(text, ms) {
      bannerEl.textContent = text;
      bannerEl.hidden = false;
      bannerEl.classList.remove('show');
      void bannerEl.offsetWidth;
      bannerEl.classList.add('show');
      clearTimeout(showBanner._t);
      showBanner._t = setTimeout(() => { bannerEl.hidden = true; }, ms || 1600);
    }
    function handleEvents(events) {
      const local = A.fighterById(match, localId);
      for (const e of events) {
        const v = e.id ? views.get(e.id) : null;
        switch (e.type) {
          case 'punch':
            if (v) {
              playOverlay(v, e.up ? 'Punch_Cross' : (v.punchAlt ? 'Punch_Cross' : 'Punch_Jab'), 260, 2.2);
              v.punchAlt = !v.punchAlt;
              v.jabUntil = performance.now() + kit.jabMs;
              v.jabUp = !!e.up;
            }
            if (e.id === localId) beep(180, 0.06, 'triangle', 0.04);
            break;
          case 'hit': {
            const seen = !local || A.canSee(match, local, A.fighterById(match, e.id));
            if (seen) spark(e.x, e.y, 0xfff2a8, 1);
            if (v) playOverlay(v, 'Hit_Chest', 280, 1.5);
            if (e.id === localId || e.by === localId) beep(e.id === localId ? 120 : 320, 0.09, 'square', 0.05, 0.5);
            break;
          }
          case 'ko': {
            ring(e.x, e.y, 0xffffff, 0.6, 5);
            if (v) { v.downAt = performance.now(); playOverlay(v, 'Death01', 900, 1.4); }
            {
              const vName = (A.fighterById(match, e.id) || {}).name || '?';
              const kName = e.by ? (A.fighterById(match, e.by) || {}).name || '?' : null;
              feed.push({ text: kName ? `${kName} \u25B8 ${vName}${e.out ? '  OUT' : ''}` : `${vName} fell${e.out ? '  OUT' : ''}`, mine: e.id === localId || e.by === localId, at: performance.now() });
              if (feed.length > 6) feed.shift();
              if (e.id === localId) killedBy = kName;
            }
            const who = e.id === localId ? 'You' : (A.fighterById(match, e.id) || {}).name;
            const by = e.by ? (e.by === localId ? 'you' : (A.fighterById(match, e.by) || {}).name) : null;
            if (e.id === localId || e.by === localId || e.out) showBanner(e.out ? `${who} ${e.id === localId ? 'are' : 'is'} out!` : by ? `${who} KO'd by ${by}` : `${who} KO'd`, 1400);
            beep(90, 0.35, 'sawtooth', 0.06, 0.3);
            break;
          }
          case 'respawn':
            if (v) { v.forceBase = true; v.overlayUntil = 0; }
            ring(e.x, e.y + C.H / 2, 0x9ad8ff, 0.5, 3);
            break;
          case 'jump':
            if (e.id === localId) beep(e.air ? 520 : 420, 0.07, 'sine', 0.03, 1.6);
            break;
          case 'bulbBreak':
            ring(ROOM.bulb.x, ROOM.bulb.y, 0xffe0a0, 0.5, 8);
            for (let i = 0; i < 6; i++) spark(ROOM.bulb.x + (Math.random() - 0.5), ROOM.bulb.y + (Math.random() - 0.5), 0xfff2c0, 0.5);
            beep(1400, 0.25, 'square', 0.05, 0.2);
            showBanner(e.id === localId ? 'Lights out — your radar is on' : 'Lights out!', 1800);
            break;
          case 'cast':
            if (v) {
              playOverlay(v, 'Spell_Simple_Shoot', 320, 1.8);
              v.castUntil = performance.now() + 320;
              v.castAx = e.ax; v.castAy = e.ay;
            }
            if (e.id === localId) beep(700, 0.08, 'sawtooth', 0.03, 0.6);
            break;
          case 'lightning':
            lightning(e.pts);
            lightning(e.pts, 0x7fb8ff);
            beep(1200, 0.18, 'sawtooth', 0.04, 0.3);
            break;
          case 'hexBolt':
            lightning([{ x: e.x0, y: e.y0 }, { x: e.x1, y: e.y1 }], 0xff2a4a);
            beep(500, 0.2, 'triangle', 0.04, 1.8);
            break;
          case 'hexed': case 'fling':
            if (e.type === 'fling') beep(220, 0.2, 'sawtooth', 0.04, 0.5);
            break;
          case 'slam': case 'stomp':
            ring(e.x, e.type === 'stomp' ? e.y + 0.2 : e.y, e.type === 'stomp' ? 0xc8a070 : 0xff2a4a, 0.5, 6);
            beep(70, 0.3, 'square', 0.06, 0.4);
            break;
          case 'blast':
            ring(e.x, e.y, 0xff8a20, 0.35, 7);
            spark(e.x, e.y, 0xffb040, 1.6);
            beep(110, 0.2, 'sawtooth', 0.05, 0.4);
            break;
          case 'blocked': case 'reflect': case 'shieldBounce':
            spark(e.x, e.y, 0xffffff, 1.1);
            beep(1500, 0.07, 'square', 0.04, 0.8);
            break;
          case 'strikeWarn':
            if (e.id === localId) beep(1800, 0.06, 'triangle', 0.03);
            break;
          case 'strike':
            lightning([{ x: e.x + (Math.random() - 0.5), y: ROOM.h }, { x: e.x + (Math.random() - 0.5) * 0.6, y: (ROOM.h + e.y) / 2 }, { x: e.x, y: e.y - 0.4 }], 0xe8f4ff);
            lightning([{ x: e.x, y: ROOM.h }, { x: e.x, y: e.y - 0.4 }], 0x9fc8ff);
            ring(e.x, e.y, 0xdff3ff, 0.4, 6);
            spark(e.x, e.y, 0xffffff, 1.8);
            beep(900, 0.3, 'sawtooth', 0.06, 0.15);
            break;
          case 'gust':
            ring(e.x, e.y, 0xe6eef8, 0.45, 5);
            ring(e.x, e.y, 0xb8c8dc, 0.6, 3.5);
            beep(300, 0.35, 'sine', 0.04, 0.4);
            break;
          case 'optic':
            flashBeam(e.pts, 0xff2020, 0.34, C.OPTIC.show);
            spark(e.pts[e.pts.length - 1].x, e.pts[e.pts.length - 1].y, 0xff5a5a, 1.1);
            if (v) { v.castUntil = performance.now() + 260; const a = e.pts[0], b = e.pts[1]; v.castAx = b.x - a.x; v.castAy = b.y - a.y; }
            beep(520, 0.18, 'sawtooth', 0.05, 0.6);
            break;
          case 'opticBounce':
            spark(e.x, e.y, 0xff8080, 0.7);
            break;
          case 'bamf':
            for (const [x, y] of [[e.x0, e.y0], [e.x1, e.y1]]) {
              ring(x, y, 0x3a1f5a, 0.45, 3);
              for (let i = 0; i < 4; i++) spark(x + (Math.random() - 0.5) * 0.8, y + (Math.random() - 0.5) * 1.2, i % 2 ? 0x2a1a3a : 0x5a3a7a, 0.9);
            }
            beep(220, 0.12, 'square', 0.04, 2.2);
            break;
          case 'tkWave': {
            const base = Math.atan2(e.uy, e.ux);
            for (let i = -3; i <= 3; i++) {
              const a = base + (i / 3) * e.half;
              for (const d of [e.range * 0.45, e.range * 0.85]) spark(e.x + Math.cos(a) * d, e.y + Math.sin(a) * d, 0xff5ab4, 0.7);
            }
            ring(e.x + e.ux * 1.2, e.y + e.uy * 1.2, 0xff7ac4, 0.4, 5);
            beep(260, 0.3, 'sine', 0.05, 2.5);
            break;
          }
          case 'frozen':
            spark(A.fighterById(match, e.id) ? A.fighterById(match, e.id).x : 0, (A.fighterById(match, e.id) || { y: 0 }).y + 1, 0xcfefff, 1.4);
            if (e.id === localId || e.by === localId) beep(1500, 0.2, 'triangle', 0.04, 0.5);
            break;
          case 'iceLedge':
            ring(e.x + e.w / 2, e.y, 0xbfe9ff, 0.35, 4);
            beep(1200, 0.12, 'triangle', 0.03, 1.5);
            break;
          case 'iceMelt':
            spark(e.x, e.y, 0xbfe9ff, 1);
            break;
          case 'draxHide':
            if (e.id === localId) { beep(200, 0.25, 'sine', 0.03, 0.6); showBanner('Invisible — stay still', 900); }
            break;
          case 'draxShow':
            if (e.id === localId) beep(330, 0.1, 'triangle', 0.03, 1.4);
            break;
          case 'rootGrab':
            for (let i = 0; i < 4; i++) spark(e.x + (Math.random() - 0.5) * 0.7, e.y + Math.random() * 0.6, i % 2 ? 0x4caf3c : 0x6b4a2b, 0.7);
            if (e.id === localId || e.by === localId) beep(160, 0.2, 'square', 0.04, 0.7);
            break;
          case 'snap': {
            ring(e.x, e.y, 0xd4a52a, 0.7, 9);
            ring(e.x, e.y, 0x9b30ff, 0.9, 6);
            spark(e.x, e.y, 0xfff2a8, 2.2);
            showBanner(e.id === localId ? 'You snapped' : `${(A.fighterById(match, e.id) || {}).name || 'Thanos'} snapped`, 1600);
            beep(1600, 0.08, 'square', 0.06, 0.9);
            setTimeout(() => beep(60, 0.9, 'sine', 0.06, 0.6), 90);
            break;
          }
          case 'dusted':
            dustBody(e.x, e.y, e.scale, e.facing);
            if (v) v.downAt = performance.now() - 900;   // the body is gone, not lying there
            if (e.id === localId) showBanner('I don\u2019t feel so good\u2026', 1800);
            break;
          case 'upload':
            for (let i = 0; i < 6; i++) spark(e.x0 + (Math.random() - 0.5) * 0.6, e.y0 + (Math.random() - 0.5) * 1.2, 0xff3030, 0.6);
            ring(e.x1, e.y1, 0xff3030, 0.5, 4);
            if (e.id === localId) showBanner('Uploaded into a new body', 1500);
            beep(400, 0.3, 'sawtooth', 0.04, 2.2);
            break;
          case 'pumpkinBounce':
            beep(260, 0.05, 'triangle', 0.03);
            break;
          case 'pumpkinBoom':
            ring(e.x, e.y, 0x7dff5a, 0.4, 7);
            ring(e.x, e.y, 0xe8761a, 0.35, 5);
            spark(e.x, e.y, 0xffd27a, 1.8);
            beep(90, 0.3, 'sawtooth', 0.06, 0.3);
            break;
          case 'ram':
            spark(e.x, e.y, 0x9cff7a, 1.2);
            beep(140, 0.15, 'square', 0.05, 0.6);
            break;
          case 'fog':
            ring(e.x, e.y, 0x9cff9c, 0.5, 3);
            beep(200, 0.5, 'sine', 0.04, 1.6);
            break;
          case 'scrambled':
            if (e.id === localId) showBanner('Illusion! Your aim is off', 900);
            break;
          case 'clubBounce':
            spark(e.x, e.y, 0xff5050, 0.8);
            beep(1100, 0.05, 'square', 0.03, 0.7);
            break;
          case 'chiCharge':
            if (e.id === localId) beep(220, 0.25, 'sine', 0.03, 2);
            break;
          case 'chiLost': {
            const t = A.fighterById(match, e.id);
            if (t) spark(t.x + t.facing * 0.4, t.y + 1.1, 0xb08a20, 0.7);
            if (e.id === localId) beep(140, 0.12, 'square', 0.03, 0.5);
            break;
          }
          case 'chi': {
            // A golden streak along the punch, a flash where it lands.
            const n = Math.max(2, Math.round(e.len / 0.35));
            for (let i = 1; i <= n; i++) spark(e.x + e.ux * e.len * (i / n), e.y + e.uy * e.len * (i / n), 0xffd24a, 0.45 + 0.6 * e.k * (i / n));
            if (e.hit) ring(e.x + e.ux * e.len, e.y + e.uy * e.len, 0xffc21a, 0.45, 5 + 6 * e.k);
            if (v) { v.castUntil = performance.now() + 260; v.castAx = e.ux; v.castAy = e.uy; playOverlay(v, 'Punch_Cross', 300, 2); }
            beep(160 + 300 * e.k, 0.22, 'sawtooth', 0.05, 0.4);
            break;
          }
          case 'shieldBreak':
            ring(e.x, e.y, 0xffffff, 0.4, 6);
            for (let i = 0; i < 5; i++) spark(e.x + (Math.random() - 0.5) * 0.6, e.y + (Math.random() - 0.5) * 0.6, 0xc0141c, 0.6);
            beep(600, 0.25, 'square', 0.05, 0.3);
            break;
          case 'moonSwitch': {
            const t = A.fighterById(match, e.id);
            if (t) ring(t.x, t.y + 0.9, e.form === 'knight' ? 0xf4f4f4 : 0x9fb4ff, 0.35, 4);
            if (e.id === localId) { beep(e.form === 'knight' ? 760 : 380, 0.12, 'triangle', 0.04, 1.3); showBanner(e.form === 'knight' ? 'Mr. Knight' : 'Moon Knight', 700); }
            break;
          }
          case 'shieldCatch':
            if (e.id === localId) beep(900, 0.05, 'triangle', 0.03);
            break;
          case 'portal':
            ring(e.x, e.y, 0xff9b1a, 0.4, 4);
            beep(380, 0.25, 'sine', 0.04, 1.6);
            break;
          case 'teleport':
            ring(e.x, e.y + C.H / 2, 0xff9b1a, 0.4, 4);
            beep(640, 0.15, 'sine', 0.04, 0.5);
            break;
          case 'decoy':
            if (e.owner === localId) beep(520, 0.1, 'triangle', 0.03, 1.5);
            break;
          case 'decoyPop':
            ring(e.x, e.y, 0x3cbf5a, 0.4, 5);
            spark(e.x, e.y, 0x7dff9a, 1.2);
            beep(300, 0.12, 'triangle', 0.04, 2);
            break;
          case 'toggle':
            if (e.id === localId) beep(e.on ? 420 : 260, 0.12, 'sine', 0.04, e.on ? 1.8 : 0.6);
            if (e.ability === 'goblin_glider' && e.on) beep(180, 0.3, 'sawtooth', 0.04, 2.5);
            if (e.on && e.ability === 'hulk_rage') { const t = A.fighterById(match, e.id); if (t) ring(t.x, t.y + 1, 0x3cff3c, 0.5, 5); beep(80, 0.4, 'sawtooth', 0.06, 0.5); }
            break;
          case 'size': {
            const t = A.fighterById(match, e.id);
            if (t) ring(t.x, t.y + 0.8, 0xc81d1d, 0.35, 4);
            if (e.id === localId) beep(e.size === 'tiny' ? 900 : e.size === 'giant' ? 120 : 400, 0.15, 'sine', 0.04);
            break;
          }
          case 'fizzle':
            if (e.id === localId) beep(160, 0.08, 'square', 0.03);
            break;
          case 'webbed':
            spark(e.x, e.y, 0xffffff, 1.2);
            if (e.id === localId || e.by === localId) beep(300, 0.15, 'triangle', 0.05, 0.6);
            break;
          case 'projWall':
            spark(e.x, e.y, 0xe8ecff, 0.6);
            break;
          case 'bulbClink':
            beep(900, 0.05, 'triangle', 0.03);
            break;
          case 'bulbRelight':
            showBanner('The light is back', 1200);
            beep(660, 0.2, 'sine', 0.04, 1.5);
            break;
          case 'end':
            onEnd();
            break;
          default:
        }
      }
    }

    // ---------- input ----------
    const keys = new Set();
    let mousePunch = false;
    const touch = { mx: 0, my: 0, jump: false, punch: false, stickId: null, cx: 0, cy: 0 };
    const keyMap = (k) => k.toLowerCase();
    function onKeyDown(e) {
      if (o.attract) return;
      if (e.target && /input|textarea|select/i.test(e.target.tagName)) return;
      const k = keyMap(e.key);
      if (k === 'escape' && aim) { finishAim(true); e.preventDefault(); return; }
      if (k === 'escape' || k === 'p') { togglePause(); e.preventDefault(); return; }
      if (k >= '1' && k <= '4' && k.length === 1) { if (!e.repeat) keyAimStart(k); e.preventDefault(); return; }
      if ([' ', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright'].includes(k)) e.preventDefault();
      keys.add(k);
    }
    function onKeyUp(e) {
      const k = keyMap(e.key);
      keys.delete(k);
      if (k >= '1' && k <= '4' && k.length === 1) keyAimEnd(k);
    }
    function onBlur() {
      keys.clear(); mousePunch = false; if (aim) finishAim(true);
      // Online: say "let go" right away (a hidden tab stops sending).
      if (online && online.socket) online.socket.emit('arena:input', { mx: 0, my: 0, jump: false, punch: false });
    }
    function onVisibility() { if (document.hidden) onBlur(); }
    document.addEventListener('visibilitychange', onVisibility);
    function onMouseDown(e) { if (e.button === 0) mousePunch = true; }
    function onMouseUp(e) { if (e.button === 0) mousePunch = false; }
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    renderer.domElement.addEventListener('mousedown', onMouseDown);
    window.addEventListener('mouseup', onMouseUp);

    // Touch: left stick + jump / punch buttons.
    const stick = container.querySelector('.arena-stick');
    const knob = container.querySelector('.arena-stick-knob');
    const R = 46;
    function stickMove(x, y) {
      let dx = x - touch.cx;
      let dy = y - touch.cy;
      const d = Math.hypot(dx, dy);
      if (d > R) { dx *= R / d; dy *= R / d; }
      knob.style.transform = `translate(${dx}px, ${dy}px)`;
      touch.mx = Math.abs(dx) > 8 ? dx / R : 0;
      touch.my = Math.abs(dy) > 8 ? -dy / R : 0;
    }
    stick.addEventListener('pointerdown', (e) => {
      touch.stickId = e.pointerId;
      const r = stick.getBoundingClientRect();
      touch.cx = r.left + r.width / 2;
      touch.cy = r.top + r.height / 2;
      try { stick.setPointerCapture(e.pointerId); } catch (_) {}
      stickMove(e.clientX, e.clientY);
      e.preventDefault();
    });
    stick.addEventListener('pointermove', (e) => { if (e.pointerId === touch.stickId) stickMove(e.clientX, e.clientY); });
    const stickEnd = (e) => {
      if (e.pointerId !== touch.stickId) return;
      touch.stickId = null; touch.mx = 0; touch.my = 0;
      knob.style.transform = '';
    };
    stick.addEventListener('pointerup', stickEnd);
    stick.addEventListener('pointercancel', stickEnd);
    function holdButton(sel, field) {
      const b = container.querySelector(sel);
      const on = (e) => { touch[field] = true; b.classList.add('down'); try { b.setPointerCapture(e.pointerId); } catch (_) {} e.preventDefault(); };
      const off = () => { touch[field] = false; b.classList.remove('down'); };
      b.addEventListener('pointerdown', on);
      b.addEventListener('pointerup', off);
      b.addEventListener('pointercancel', off);
      b.addEventListener('lostpointercapture', off);
    }
    holdButton('.arena-btn-jump', 'jump');
    holdButton('.arena-btn-punch', 'punch');
    const isTouch = !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches);
    if (isTouch) container.classList.add('arena-is-touch');

    function localInput() {
      const left = keys.has('a') || keys.has('arrowleft');
      const right = keys.has('d') || keys.has('arrowright');
      const up = keys.has('w') || keys.has('arrowup');
      const down = keys.has('s') || keys.has('arrowdown');
      let mx = (right ? 1 : 0) - (left ? 1 : 0);
      let my = (up ? 1 : 0) - (down ? 1 : 0);
      if (touch.mx || touch.my) { mx = touch.mx; my = touch.my; }
      return {
        mx, my,
        jump: keys.has(' ') || keys.has('k') || keys.has('w') || keys.has('arrowup') || touch.jump,
        punch: keys.has('j') || mousePunch || touch.punch,
        cast: takeCast(),
      };
    }

    // ---------- powers: MOBA-style aiming ----------
    // Desktop: hold 1-4 to aim at the mouse, release to cast; a quick tap
    // casts at the nearest enemy; right-click (or Esc) while aiming cancels.
    // Touch: press a power button and drag to aim (the arrow shows the range),
    // release to cast; drag back to the middle to cancel; a quick tap casts
    // at the nearest enemy.
    const localF = A.fighterById(match, localId);
    const actives = localF ? A.activesOf(localF) : [];
    const QUICK_MS = 220;
    const DEAD_PX = 16;
    let aim = null;            // { id, source, key|pid, t0, cx, cy, dir, moved }
    let pendingCast = null;
    function takeCast() { const c = pendingCast; pendingCast = null; return c || undefined; }
    const mouseWorld = { x: ROOM.w / 2, y: 2, valid: false };
    const _ray = new THREE.Raycaster();
    const _plane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);
    const _hit = new THREE.Vector3();
    const _ndc = new THREE.Vector2();
    function onMouseMove(e) {
      const r = renderer.domElement.getBoundingClientRect();
      _ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
      _ray.setFromCamera(_ndc, camera);
      if (_ray.ray.intersectPlane(_plane, _hit)) { mouseWorld.x = _hit.x; mouseWorld.y = _hit.y; mouseWorld.valid = true; }
    }
    renderer.domElement.addEventListener('mousemove', onMouseMove);
    function aimDirToMouse() {
      if (!localF || !mouseWorld.valid) return null;
      const o = A.castOrigin(localF);
      const dx = mouseWorld.x - o.x;
      const dy = mouseWorld.y - o.y;
      return Math.hypot(dx, dy) > 0.2 ? { x: dx, y: dy } : null;
    }
    function readyToCast(id) { return !!(localF && localF.alive && !ended && !paused && (localF.cds[id] || 0) <= 0); }
    // Aimed vector → what the rules get. 'point' powers send the distance
    // too: the mouse's distance, or the drag's share of the knob's reach.
    function aimVector(a) {
      const ab = A.ABILITY_BY_ID[a.id];
      if (!a.dir) return null;
      if (ab.aim !== 'point') return { x: a.dir.x, y: a.dir.y };
      const len = Math.hypot(a.dir.x, a.dir.y) || 1;
      const dist = a.source === 'touch' ? Math.min(1, len / 34) * ab.range : Math.min(ab.range, len);
      return { x: (a.dir.x / len) * dist, y: (a.dir.y / len) * dist };
    }
    function finishAim(cancel) {
      const a = aim;
      aim = null;
      setAimingButton(null);
      if (!a || !readyToCast(a.id)) return;
      const ab = A.ABILITY_BY_ID[a.id];
      // A charge can't be put back: cancelling lets it go the way you face.
      if (cancel && ab.charge) { pendingCast = { id: a.id, ax: localF.facing, ay: 0 }; return; }
      if (cancel) return;
      const quick = !a.moved && performance.now() - a.t0 < QUICK_MS;
      if (ab.aim === 'self') pendingCast = { id: a.id };
      else if (quick) pendingCast = ab.tap === 'alt' ? { id: a.id, alt: true } : { id: a.id, auto: true };
      else {
        const v = aimVector(a);
        if (v) pendingCast = { id: a.id, ax: v.x, ay: v.y };
        else if (ab.charge) pendingCast = { id: a.id, auto: true };   // a charge always lets go
      }
    }
    // Self powers fire on press (no aiming needed).
    function isSelf(id) { return A.ABILITY_BY_ID[id].aim === 'self'; }
    // Charge powers (Iron Fist) start charging on press and let go on release.
    function isCharge(id) { return !!A.ABILITY_BY_ID[id].charge; }
    // Right-click never opens the browser menu in a match; while aiming it cancels.
    function onContextMenu(e) {
      e.preventDefault();
      if (aim) finishAim(true);
    }
    container.addEventListener('contextmenu', onContextMenu);

    // Ability buttons (desktop shows the key; touch drags to aim).
    const abilitiesEl = container.querySelector('.arena-abilities');
    abilitiesEl.innerHTML = actives.map((id, i) => {
      const a = A.ABILITY_BY_ID[id];
      return `<button type="button" class="arena-ability" data-id="${id}" data-slot="${i}" style="--slot:${i}" title="${esc(a.hero + ': ' + a.name)}">
        <span class="arena-ability-key">${i + 1}</span>
        <span class="arena-ability-name">${esc(a.name)}</span>
        <span class="arena-ability-hero">${esc(a.hero)}</span>
        <span class="arena-ability-knob"></span>
        ${localF && (localF.meters[id] != null || id === 'thanos_snap') ? '<span class="arena-ability-meter"><i></i></span>' : ''}
        <span class="arena-ability-cd"></span></button>`;
    }).join('');
    const abilityBtns = [...abilitiesEl.querySelectorAll('.arena-ability')];
    function setAimingButton(id, cancelZone) {
      for (const b of abilityBtns) {
        b.classList.toggle('is-aiming', b.dataset.id === id);
        b.classList.toggle('is-cancel', b.dataset.id === id && !!cancelZone);
        if (b.dataset.id !== id) b.querySelector('.arena-ability-knob').style.transform = '';
      }
    }
    for (const b of abilityBtns) {
      const id = b.dataset.id;
      b.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        if (aim || !readyToCast(id)) return;
        if (isSelf(id)) { pendingCast = { id }; b.classList.add('is-pressed'); setTimeout(() => b.classList.remove('is-pressed'), 150); return; }
        const r = b.getBoundingClientRect();
        aim = { id, source: 'touch', pid: e.pointerId, t0: performance.now(), cx: r.left + r.width / 2, cy: r.top + r.height / 2, dir: null, moved: false };
        try { b.setPointerCapture(e.pointerId); } catch (_) {}
        setAimingButton(id, true);
        if (isCharge(id)) pendingCast = { id, charge: true };
      });
      b.addEventListener('pointermove', (e) => {
        if (!aim || aim.pid !== e.pointerId) return;
        let dx = e.clientX - aim.cx;
        let dy = e.clientY - aim.cy;
        const d = Math.hypot(dx, dy);
        if (d > DEAD_PX) { aim.moved = true; aim.dir = { x: dx, y: -dy }; } else aim.dir = null;
        const R = 34;
        if (d > R) { dx *= R / d; dy *= R / d; }
        b.querySelector('.arena-ability-knob').style.transform = `translate(${dx}px, ${dy}px)`;
        setAimingButton(id, !aim.dir);
      });
      // Released in the middle after dragging = cancel.
      b.addEventListener('pointerup', (e) => { if (aim && aim.pid === e.pointerId) finishAim(aim.moved && !aim.dir); });
      b.addEventListener('pointercancel', (e) => { if (aim && aim.pid === e.pointerId) finishAim(true); });
    }
    function keyAimStart(k) {
      const id = actives[+k - 1];
      if (!id || aim || !readyToCast(id)) return;
      if (isSelf(id)) { pendingCast = { id }; return; }
      aim = { id, source: 'key', key: k, t0: performance.now(), dir: aimDirToMouse(), moved: false };
      setAimingButton(id, false);
      if (isCharge(id)) pendingCast = { id, charge: true };
    }
    function keyAimEnd(k) {
      if (aim && aim.source === 'key' && aim.key === k) {
        aim.dir = aimDirToMouse() || aim.dir;
        finishAim(false);
      }
    }

    // The aim indicator: a range ring plus an arrow along the aim.
    const aimGroup = new THREE.Group();
    aimGroup.visible = false;
    scene.add(aimGroup);
    const aimMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.5, depthWrite: false, depthTest: false });
    const aimRingMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.3, side: THREE.DoubleSide, depthWrite: false, depthTest: false });
    const aimRing = new THREE.Mesh(new THREE.RingGeometry(0.96, 1, 64), aimRingMat);
    const aimArrow = new THREE.Group();
    const shaft = new THREE.Mesh(new THREE.PlaneGeometry(1, 0.22), aimMat);
    const arrowHead = new THREE.Mesh(new THREE.CircleGeometry(0.42, 3), aimMat);
    aimArrow.add(shaft, arrowHead);
    const aimSpot = new THREE.Mesh(new THREE.RingGeometry(0.55, 0.75, 32), aimRingMat);
    aimSpot.renderOrder = 10;
    aimGroup.add(aimRing, aimArrow, aimSpot);
    aimRing.renderOrder = 10; shaft.renderOrder = 10; arrowHead.renderOrder = 10;
    function updateAim() {
      if (!aim || !localF || !localF.alive) { aimGroup.visible = false; return; }
      if (aim.source === 'key') {
        const d = aimDirToMouse();
        if (d) aim.dir = d;
        if (performance.now() - aim.t0 > QUICK_MS) aim.moved = true;
      }
      const range = A.ABILITY_BY_ID[aim.id].range || 6;
      const o = A.castOrigin(localF);
      aimGroup.visible = true;
      aimGroup.position.set(o.x, o.y, 1.2);
      aimRing.scale.setScalar(range);
      const cancel = !aim.dir;
      aimRingMat.color.setHex(cancel ? 0xff4040 : 0xffffff);
      aimArrow.visible = !cancel;
      const ab = A.ABILITY_BY_ID[aim.id];
      aimSpot.visible = !cancel && ab.aim === 'point';
      if (!cancel) {
        let len = range - 0.4;
        if (ab.aim === 'point') {
          const v = aimVector(aim);
          len = Math.max(0.6, Math.hypot(v.x, v.y));
          aimSpot.position.set(Math.cos(Math.atan2(v.y, v.x)) * len, Math.sin(Math.atan2(v.y, v.x)) * len, 0);
          len = Math.max(0.3, len - 0.6);
        }
        aimArrow.rotation.z = Math.atan2(aim.dir.y, aim.dir.x);
        shaft.scale.x = len;
        shaft.position.x = len / 2;
        arrowHead.position.x = len;
      }
    }

    // Cooldown sweep on each power button.
    function updateAbilityBar() {
      if (!localF) return;
      for (const b of abilityBtns) {
        const a = A.ABILITY_BY_ID[b.dataset.id];
        const left = localF.cds[a.id] || 0;
        const frac = a.cooldown ? Math.min(1, left / a.cooldown) : 0;
        b.style.setProperty('--cd', frac.toFixed(3));
        b.classList.toggle('is-cooling', left > 0);
        // Toggle meters (Hulk, Cap's raised shield, invisibility, phase, giant).
        const meter = a.id === 'thanos_snap' ? (localF.snapM || 0) : localF.meters[a.id];
        if (meter != null) b.style.setProperty('--meter', meter.toFixed(3));
        const on = (a.id === 'hulk_rage' && localF.hulk) || (a.id === 'cap_shield' && localF.blocking) ||
          (a.id === 'sue_invis' && localF.invis) || (a.id === 'vision_phase' && localF.phased) ||
          (a.id === 'antman_size' && localF.size !== 'normal') ||
          (a.id === 'moon_switch' && localF.moon === 'knight') || (a.id === 'ironfist_chi' && !!localF.chi) ||
          (a.id === 'goblin_glider' && !!localF.glider) || (a.id === 'thanos_snap' && (localF.snapM || 0) >= 1);
        b.classList.toggle('is-on', !!on);
        b.classList.toggle('is-away', a.id === 'cap_shield' && localF.shieldOut);
        const cd = b.querySelector('.arena-ability-cd');
        const txt = left > 0 ? Math.ceil(left).toString() : '';
        if (cd.textContent !== txt) cd.textContent = txt;
      }
    }

    // ---------- projectiles + web nets ----------
    const projViews = new Map();
    const webMat = new THREE.MeshBasicMaterial({ color: 0xf4f6ff });
    const webTrailMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.55, depthWrite: false });
    const webBallGeo = new THREE.IcosahedronGeometry(0.2, 1);
    const webTrailGeo = new THREE.PlaneGeometry(1, 0.06);
    function updateProjectiles(local) {
      const seen = new Set();
      for (const p of match.projectiles) {
        seen.add(p.id);
        let pv = projViews.get(p.id);
        if (!pv) {
          pv = makeProjectile(p.kind);
          scene.add(pv);
          projViews.set(p.id, pv);
        }
        pv.position.set(p.rx != null ? p.rx : p.x, p.ry != null ? p.ry : p.y, 0.6);
        if (p.kind === 'pumpkin') pv.rotation.z += 0.15;
        else if (p.kind === 'shield' || p.kind === 'club' || p.kind === 'debris') pv.rotation.z += p.kind === 'shield' ? 0.4 : p.kind === 'debris' ? 0.3 : 0.5;   // spins
        else pv.rotation.z = Math.atan2(p.vy, p.vx);
        // In the dark, a non-radar viewer only sees webs close to them.
        const radar = local && A.has(local, 'dd_radar');
        pv.visible = !A.isDark(match) || radar || !local || Math.hypot(p.x - local.x, p.y - local.y - C.H / 2) < C.DARK_SIGHT;
      }
      for (const [id, pv] of projViews) {
        if (seen.has(id)) continue;
        scene.remove(pv);
        projViews.delete(id);
      }
    }
    const glow = (color) => new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.45, depthWrite: false });
    const PROJ_STYLE = {
      repulsor: { color: 0xbff8ff, glow: 0x38d8ff, r: 0.22 },
      fireball: { color: 0xffd27a, glow: 0xff5a10, r: 0.3 },
      dart: { color: 0xfff27a, glow: 0x2f9bff, r: 0.12 },
      blaster: { color: 0xffe0a0, glow: 0xff4a1a, r: 0.3 },
    };
    function makeProjectile(kind) {
      const g = new THREE.Group();
      if (kind === 'web') {
        const trail = new THREE.Mesh(webTrailGeo, webTrailMat);
        trail.position.x = -0.6; trail.scale.x = 1.2;
        g.add(new THREE.Mesh(webBallGeo, webMat), trail);
      } else if (kind === 'shield') {
        const sh = capShieldMesh();
        sh.scale.setScalar(1.6);
        g.add(sh);
      } else if (kind === 'arrow') {
        const shaft = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.04, 0.04), new THREE.MeshBasicMaterial({ color: 0x3b2a1a }));
        const tip = new THREE.Mesh(new THREE.ConeGeometry(0.07, 0.18, 8), new THREE.MeshBasicMaterial({ color: 0x9b59ff }));
        tip.rotation.z = -Math.PI / 2; tip.position.x = 0.5;
        const fl = new THREE.Mesh(new THREE.PlaneGeometry(0.2, 0.12), new THREE.MeshBasicMaterial({ color: 0x7a3fb0, side: THREE.DoubleSide }));
        fl.position.x = -0.4;
        g.add(shaft, tip, fl);
      } else if (kind === 'club') {
        const c = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.04, 0.7, 10), new THREE.MeshStandardMaterial({ color: 0x9a1016, roughness: 0.35 }));
        c.rotation.z = Math.PI / 2;
        g.add(c);
      } else if (kind === 'pumpkin') {
        const p = new THREE.Mesh(new THREE.SphereGeometry(0.26, 14, 10), new THREE.MeshStandardMaterial({ color: 0xe8761a, roughness: 0.6, emissive: 0x4a1a00 }));
        p.scale.y = 0.85;
        const face = new THREE.Mesh(new THREE.CircleGeometry(0.12, 3), new THREE.MeshBasicMaterial({ color: 0xffe066 }));
        face.position.z = 0.24;
        g.add(p, face);
      } else if (kind === 'roots') {
        // A tangle of roots trailing behind the growing tip.
        const bark = new THREE.MeshStandardMaterial({ color: 0x6b4a2b, roughness: 0.9 });
        for (let i = 0; i < 4; i++) {
          const r = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.09, 1.4, 6), bark);
          r.rotation.z = Math.PI / 2 + (i - 1.5) * 0.12;
          r.position.set(-0.6, -0.25 + i * 0.05, (i - 1.5) * 0.12);
          g.add(r);
        }
        const tip = new THREE.Mesh(new THREE.ConeGeometry(0.12, 0.4, 6), bark);
        tip.rotation.z = -Math.PI / 2; tip.position.set(0.15, -0.2, 0);
        g.add(tip);
      } else if (kind === 'debris') {
        const mm = new THREE.MeshStandardMaterial({ color: 0x8d939c, metalness: 0.85, roughness: 0.35 });
        const a = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.14, 0.2), mm);
        const b = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.3, 0.12), mm);
        b.position.x = 0.1;
        g.add(a, b);
      } else if (kind === 'ice') {
        const core = new THREE.Mesh(new THREE.OctahedronGeometry(0.22), new THREE.MeshBasicMaterial({ color: 0xe8f8ff }));
        core.scale.x = 1.8;
        const halo = new THREE.Mesh(new THREE.SphereGeometry(0.36, 12, 8), glow(0x7fd4ff));
        const tail = new THREE.Mesh(new THREE.PlaneGeometry(1, 0.26), glow(0xbfeaff));
        tail.position.x = -0.55;
        g.add(core, halo, tail);
      } else if (kind === 'redwing') {
        const body = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.1, 0.16), new THREE.MeshStandardMaterial({ color: 0x9a1a1a, metalness: 0.6, roughness: 0.4 }));
        const wing = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.02, 0.6), new THREE.MeshStandardMaterial({ color: 0x777777, metalness: 0.7 }));
        const eye = new THREE.Mesh(new THREE.SphereGeometry(0.04, 8, 6), new THREE.MeshBasicMaterial({ color: 0xff3030 }));
        eye.position.x = 0.16;
        g.add(body, wing, eye);
      } else {
        const st = PROJ_STYLE[kind] || PROJ_STYLE.repulsor;
        const core = new THREE.Mesh(new THREE.SphereGeometry(st.r, 14, 10), new THREE.MeshBasicMaterial({ color: st.color }));
        const halo = new THREE.Mesh(new THREE.SphereGeometry(st.r * 1.9, 14, 10), glow(st.glow));
        const tail = new THREE.Mesh(new THREE.PlaneGeometry(1, st.r * 1.4), glow(st.glow));
        tail.position.x = -0.55;
        g.add(core, halo, tail);
      }
      return g;
    }

    // ---------- power effects (beams, lines, portals, auras) ----------
    const lightningMat = new THREE.LineBasicMaterial({ color: 0xcfe8ff, transparent: true, opacity: 1 });
    const bolts = [];   // { line, life }
    function lightning(pts, color) {
      const v3 = [];
      for (let i = 0; i < pts.length - 1; i++) {
        const a = pts[i], b = pts[i + 1];
        const n = Math.max(3, Math.round(Math.hypot(b.x - a.x, b.y - a.y) * 2.5));
        for (let k = 0; k < n; k++) {
          const t = k / n;
          const j = k === 0 ? 0 : 0.28;
          v3.push(new THREE.Vector3(a.x + (b.x - a.x) * t + (Math.random() - 0.5) * j, a.y + (b.y - a.y) * t + (Math.random() - 0.5) * j, 0.9));
        }
      }
      const last = pts[pts.length - 1];
      v3.push(new THREE.Vector3(last.x, last.y, 0.9));
      const m = lightningMat.clone();
      if (color) m.color.setHex(color);
      const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(v3), m);
      scene.add(line);
      bolts.push({ line, life: 0.28, max: 0.28 });
    }
    function tickBolts(dt) {
      for (let i = bolts.length - 1; i >= 0; i--) {
        const b = bolts[i];
        b.life -= dt;
        b.line.material.opacity = Math.max(0, b.life / b.max);
        if (b.life <= 0) { scene.remove(b.line); b.line.geometry.dispose(); b.line.material.dispose(); bolts.splice(i, 1); }
      }
    }
    const beamGeo = new THREE.CylinderGeometry(0.22, 0.22, 1, 12, 1, true);
    const beamCoreGeo = new THREE.CylinderGeometry(0.09, 0.09, 1, 8, 1, true);
    const beamMat = new THREE.MeshBasicMaterial({ color: 0xffc93c, transparent: true, opacity: 0.55, depthWrite: false });
    const beamCoreMat = new THREE.MeshBasicMaterial({ color: 0xfffbe8 });
    const lineMat = new THREE.MeshBasicMaterial({ color: 0x1a1a1a });
    const armMat = new THREE.MeshStandardMaterial({ color: 0x2f6fd8, roughness: 0.6 });
    const unitCyl = new THREE.CylinderGeometry(0.5, 0.5, 1, 8);
    function stretchMesh(mesh, x0, y0, x1, y1, thick) {
      const dx = x1 - x0, dy = y1 - y0;
      const len = Math.hypot(dx, dy);
      mesh.position.set((x0 + x1) / 2, (y0 + y1) / 2, 0.7);
      mesh.rotation.set(0, 0, Math.atan2(dy, dx) - Math.PI / 2);
      mesh.scale.set(thick, len, thick);
    }
    const hexRingMat = new THREE.MeshBasicMaterial({ color: 0xff2a4a, transparent: true, opacity: 0.6, side: THREE.DoubleSide, depthWrite: false });
    const auraMat = { hulk: glow(0x3cff3c), phase: glow(0xffe066), invis: glow(0x9ad8ff), flame: glow(0xff6a10) };
    const jetMat = new THREE.MeshBasicMaterial({ color: 0xffb347, transparent: true, opacity: 0.85, depthWrite: false });
    const jetGeo = new THREE.ConeGeometry(0.12, 0.5, 10);
    // Short-lived straight beams (Cyclops), faded out.
    const flashes = [];
    function flashBeam(pts, color, thick, life) {
      for (let i = 0; i < pts.length - 1; i++) {
        for (const [w, c, op] of [[thick, color, 0.55], [thick * 0.4, 0xffffff, 0.95]]) {
          const mm = new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: op, depthWrite: false });
          const mesh = new THREE.Mesh(unitCyl, mm);
          stretchMesh(mesh, pts[i].x, pts[i].y, pts[i + 1].x, pts[i + 1].y, w);
          scene.add(mesh);
          flashes.push({ mesh, life, max: life, op });
        }
      }
    }
    function tickFlashes(dt) {
      for (let i = flashes.length - 1; i >= 0; i--) {
        const f = flashes[i];
        f.life -= dt;
        f.mesh.material.opacity = Math.max(0, f.op * f.life / f.max);
        if (f.life <= 0) { scene.remove(f.mesh); f.mesh.material.dispose(); flashes.splice(i, 1); }
      }
    }
    // Storm's warning circles and Iceman's ledges (both come from the match state).
    const strikeViews = new Map();
    const strikeMat = new THREE.MeshBasicMaterial({ color: 0xdff3ff, transparent: true, opacity: 0.7, side: THREE.DoubleSide, depthWrite: false });
    const iceViews = new Map();
    const iceMat = new THREE.MeshStandardMaterial({ color: 0xbfe9ff, emissive: 0x2a6f98, emissiveIntensity: 0.5, transparent: true, opacity: 0.85, roughness: 0.15, metalness: 0.1 });
    function syncMap(map, list, make, update, dispose) {
      const live = new Set();
      for (const it of list || []) {
        live.add(it.id);
        let v = map.get(it.id);
        if (!v) { v = make(it); scene.add(v); map.set(it.id, v); }
        update(v, it);
      }
      for (const [id, v] of map) if (!live.has(id)) { scene.remove(v); if (dispose) dispose(v); map.delete(id); }
    }
    function updateStrikesAndIce(now) {
      syncMap(strikeViews, match.strikes, () => new THREE.Mesh(new THREE.RingGeometry(C.STORM.r * 0.9, C.STORM.r, 40), strikeMat), (v, s) => {
        v.position.set(s.x, s.y, 0.95);
        const k = Math.max(0, Math.min(1, 1 - s.t / C.STORM.warn));
        v.scale.setScalar(1.6 - 0.6 * k);
        v.material.opacity = 0.35 + 0.5 * Math.abs(Math.sin(now / 50));
      });
      syncMap(iceViews, match.ice, (l) => {
        const g = new THREE.Group();
        const slab = new THREE.Mesh(new THREE.BoxGeometry(l.w, ROOM.THIN_T, 1.6), iceMat);
        slab.position.y = -ROOM.THIN_T / 2;
        // A slope of ice down to the floor at the back end (looks like a ramp).
        g.add(slab);
        return g;
      }, (v, l) => {
        v.position.set(l.x + l.w / 2, l.y, 0);
        const melt = Math.min(1, l.life / 1);
        v.scale.set(1, 0.4 + 0.6 * melt, 0.4 + 0.6 * melt);
      });
    }
    // Thanos' snap: the body breaks into drifting flakes of dust.
    const dust = [];
    const dustGeo = new THREE.PlaneGeometry(0.07, 0.07);
    const DUST_COLORS = [0x3a2a20, 0x5a4232, 0x7a5a40, 0x2a2420, 0x8a6a4a];
    function dustBody(x, y, scale, facing) {
      const h = C.H * (scale || 1);
      for (let i = 0; i < 140; i++) {
        const mm = new THREE.MeshBasicMaterial({ color: DUST_COLORS[i % DUST_COLORS.length], transparent: true, opacity: 1, side: THREE.DoubleSide, depthWrite: false });
        const p = new THREE.Mesh(dustGeo, mm);
        const hy = Math.random();
        p.position.set(x + (Math.random() - 0.5) * 0.6 * (scale || 1), y + hy * h, 0.3 + (Math.random() - 0.5) * 0.4);
        p.rotation.set(Math.random() * 3, Math.random() * 3, Math.random() * 3);
        scene.add(p);
        // Top first: the head goes, then down the body, blown sideways.
        const delay = (1 - hy) * 0.6 + Math.random() * 0.25;
        dust.push({ mesh: p, delay, life: 2.2 + Math.random() * 0.8, vx: (0.6 + Math.random()) * -(facing || 1) * 0.9, vy: 0.3 + Math.random() * 0.6, spin: (Math.random() - 0.5) * 6 });
      }
    }
    function tickDust(dt) {
      for (let i = dust.length - 1; i >= 0; i--) {
        const d = dust[i];
        if (d.delay > 0) { d.delay -= dt; continue; }
        d.life -= dt;
        d.mesh.position.x += d.vx * dt; d.mesh.position.y += d.vy * dt;
        d.vx *= 1 + dt * 0.4; d.vy += dt * 0.25;
        d.mesh.rotation.x += d.spin * dt; d.mesh.rotation.y += d.spin * dt * 0.7;
        d.mesh.material.opacity = Math.max(0, Math.min(1, d.life / 1.2));
        if (d.life <= 0) { scene.remove(d.mesh); d.mesh.material.dispose(); dust.splice(i, 1); }
      }
    }
    // Mysterio's fog domes, and the fake Mysterios an enemy inside one sees.
    const fogViews = new Map();
    const fogMat = new THREE.MeshBasicMaterial({ color: 0x5fd06a, transparent: true, opacity: 0.22, side: THREE.DoubleSide, depthWrite: false });
    const fogRimMat = new THREE.MeshBasicMaterial({ color: 0x9cff9c, transparent: true, opacity: 0.5, side: THREE.DoubleSide, depthWrite: false });
    function fakeMysterio() {
      const g = new THREE.Group();
      const body = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.28, 1.2, 10), new THREE.MeshStandardMaterial({ color: 0x3a8a3a, roughness: 0.6, transparent: true, opacity: 0.85 }));
      body.position.y = 0.65;
      const cape = new THREE.Mesh(new THREE.PlaneGeometry(0.6, 1.1), new THREE.MeshStandardMaterial({ color: 0x7a2a8a, side: THREE.DoubleSide, transparent: true, opacity: 0.85 }));
      cape.position.set(0, 0.7, -0.2);
      const bowl = new THREE.Mesh(new THREE.SphereGeometry(0.3, 16, 12), new THREE.MeshStandardMaterial({ color: 0xd8f0ff, transparent: true, opacity: 0.4, roughness: 0.05 }));
      bowl.position.y = 1.55;
      const mist = new THREE.Mesh(new THREE.SphereGeometry(0.2, 10, 8), new THREE.MeshBasicMaterial({ color: 0x9cff9c, transparent: true, opacity: 0.6 }));
      mist.position.y = 1.55;
      g.add(body, cape, bowl, mist);
      return g;
    }
    // A fake is the Mysterio player's own body and costume (so it really fools
    // you); before the bodies load it falls back to the simple stand-in.
    function fakeBody(owner) {
      if (!bodiesBuilt || !owner) return fakeMysterio();
      try {
        const fv = { f: owner, rig: kit.buildPlayer(owner.look || Playground3D.defaultCharacter()) };
        try { addCostume(fv); } catch (_) {}
        bodyBox(fv.rig).getSize(_size);
        if (_size.y > 0.3 && _size.y < 5) fv.rig.scale.setScalar(C.H / _size.y);
        const g = new THREE.Group();
        g.add(fv.rig);
        g.userData.rig = fv.rig;
        const inst = fv.rig.userData.humanoid;
        if (inst) inst.setState('run', 0.45, true);
        return g;
      } catch (err) {
        console.warn('[arena] fake Mysterio failed', err);
        return fakeMysterio();
      }
    }
    // Where a fake stands: the floor or a platform under it, inside the dome.
    function fakeGround(x, gq) {
      let y = gq.y <= gq.r ? 0 : null;
      for (const p of ROOM.thins) if (x >= p.x && x <= p.x + p.w && p.y <= gq.y + 0.3 && p.y >= gq.y - gq.r && (y == null || p.y > y)) y = p.y;
      for (const r of ROOM.solids) {
        const top = r.y + r.h;
        if (r.inner && x >= r.x && x <= r.x + r.w && top <= gq.y + 0.3 && top >= gq.y - gq.r && (y == null || top > y)) y = top;
      }
      return y == null ? gq.y - C.H / 2 : y;
    }
    function updateFogs(now, dt, local) {
      syncMap(fogViews, match.fogs, (gq) => {
        const g = new THREE.Group();
        const dome = new THREE.Mesh(new THREE.CircleGeometry(gq.r, 48), fogMat);
        const rim = new THREE.Mesh(new THREE.RingGeometry(gq.r * 0.96, gq.r, 48), fogRimMat);
        dome.position.z = 1.0; rim.position.z = 1.01;
        g.add(dome, rim);
        const owner = A.fighterById(match, gq.owner);
        g.userData.fakes = [fakeBody(owner), fakeBody(owner), fakeBody(owner)];
        for (const fk of g.userData.fakes) g.add(fk);
        return g;
      }, (v, gq) => {
        v.position.set(gq.x, gq.y, 0);
        const fade = Math.min(1, gq.life / 0.8);
        v.children[0].material.opacity = 0.22 * fade + 0.05 * Math.sin(now / 300);
        // Fakes only for an enemy standing inside it.
        const lc = local && local.alive ? A.center(local) : null;
        const inside = !!(lc && local.id !== gq.owner && Math.hypot(lc.x - gq.x, lc.y - gq.y) <= gq.r);
        v.userData.fakes.forEach((fk, i) => {
          fk.visible = inside;
          if (!inside) return;
          // Pace back and forth across the dome, each at its own phase.
          const a = now / 1100 + i * 2.1;
          const lx = Math.cos(a) * gq.r * 0.65;
          const dir = -Math.sin(a) >= 0 ? 1 : -1;
          fk.position.set(lx, fakeGround(gq.x + lx, gq) - gq.y, 0.15 * (i - 1));
          fk.rotation.y = yawFor(dir);
          const inst = fk.userData.rig && fk.userData.rig.userData.humanoid;
          if (inst) inst.update(dt);
        });
      }, (v) => { for (const fk of v.userData.fakes || []) if (fk.userData.rig) kit.disposeActor(fk.userData.rig); });
    }
    const gliderMat = new THREE.MeshStandardMaterial({ color: 0x3a7a2a, metalness: 0.5, roughness: 0.4 });
    const portalViews = new Map();
    const portalMat = new THREE.MeshBasicMaterial({ color: 0xff9b1a, transparent: true, opacity: 0.9, side: THREE.DoubleSide, depthWrite: false });
    const portalInnerMat = new THREE.MeshBasicMaterial({ color: 0x2a0a00, transparent: true, opacity: 0.55, side: THREE.DoubleSide, depthWrite: false });
    function updatePortals(dt) {
      const live = new Set();
      for (const p of match.portals) {
        live.add(p.id);
        let pv = portalViews.get(p.id);
        if (!pv) {
          pv = new THREE.Group();
          const ring = new THREE.Mesh(new THREE.TorusGeometry(C.PORTAL.r, 0.07, 8, 40), portalMat);
          const ring2 = new THREE.Mesh(new THREE.TorusGeometry(C.PORTAL.r * 0.8, 0.03, 6, 32), portalMat);
          const inner = new THREE.Mesh(new THREE.CircleGeometry(C.PORTAL.r * 0.95, 32), portalInnerMat);
          pv.add(inner, ring, ring2);
          pv.userData.rings = [ring, ring2];
          scene.add(pv);
          portalViews.set(p.id, pv);
        }
        pv.position.set(p.x, p.y, 0.5);
        pv.userData.rings[0].rotation.z += dt * 2.2;
        pv.userData.rings[1].rotation.z -= dt * 3.1;
        const fade = Math.min(1, p.life / 1.5);
        pv.scale.setScalar(0.6 + 0.4 * fade);
      }
      for (const [id, pv] of portalViews) {
        if (live.has(id)) continue;
        scene.remove(pv);
        portalViews.delete(id);
      }
    }
    // Per-fighter power visuals: beam, grapple line, stretch arm, hex swirl, auras, jets, Cap's shield on the arm.
    function updatePowerVisuals(v, dt, now, seen) {
      const f = v.f;
      const show = seen && f.alive;
      // Photon beam.
      if (show && f.beam) {
        if (!v.beamMesh) { v.beamMesh = new THREE.Mesh(beamGeo, beamMat); v.beamCore = new THREE.Mesh(beamCoreGeo, beamCoreMat); scene.add(v.beamMesh, v.beamCore); }
        const o = A.castOrigin(f);
        const len = f.beam.len || 1;
        const x1 = o.x + f.beam.ux * len, y1 = o.y + f.beam.uy * len;
        const w = 1 + 0.25 * Math.sin(now / 40);
        stretchMesh(v.beamMesh, o.x, o.y, x1, y1, w);
        stretchMesh(v.beamCore, o.x, o.y, x1, y1, w);
        v.beamMesh.visible = v.beamCore.visible = true;
      } else if (v.beamMesh) v.beamMesh.visible = v.beamCore.visible = false;
      // Grapple line.
      if (show && f.grapple) {
        if (!v.gline) { v.gline = new THREE.Mesh(unitCyl, lineMat); scene.add(v.gline); }
        const o = A.castOrigin(f);
        stretchMesh(v.gline, o.x, o.y, f.grapple.x, f.grapple.y, 0.04);
        v.gline.visible = true;
      } else if (v.gline) v.gline.visible = false;
      // Reed's stretched arm.
      if (show && f.stretchT > 0) {
        if (!v.arm) { v.arm = new THREE.Mesh(unitCyl, armMat); scene.add(v.arm); }
        const o = A.castOrigin(f);
        const k = Math.sin((1 - f.stretchT / C.STRETCH.show) * Math.PI);
        stretchMesh(v.arm, o.x, o.y, o.x + f.stretchUx * f.stretchLen * k, o.y + f.stretchUy * f.stretchLen * k, 0.22);
        v.arm.visible = true;
      } else if (v.arm) v.arm.visible = false;
      // Hex swirl round a lifted fighter.
      if (show && f.hex) {
        if (!v.hexRing) { v.hexRing = new THREE.Mesh(new THREE.TorusGeometry(0.75, 0.05, 6, 30), hexRingMat); v.root.add(v.hexRing); }
        v.hexRing.visible = true;
        v.hexRing.position.y = C.H / 2;
        v.hexRing.rotation.set(Math.PI / 2 + Math.sin(now / 120) * 0.4, 0, now / 150);
      } else if (v.hexRing) v.hexRing.visible = false;
      // Auras: Hulk green, phase gold, invisible (seen only by you / up close) blue, flame on.
      let aura = null;
      if (f.hulk) aura = 'hulk';
      else if (f.phased) aura = 'phase';
      else if (f.invis) aura = 'invis';
      else if (f.flying && A.has(f, 'torch_flame')) aura = 'flame';
      if (show && aura) {
        if (!v.aura) { v.aura = new THREE.Mesh(bubbleGeo, auraMat.hulk); v.aura.position.y = C.H / 2; v.root.add(v.aura); }
        v.aura.material = auraMat[aura];
        v.aura.visible = true;
        v.aura.scale.setScalar(aura === 'invis' ? 0.95 : 1 + 0.05 * Math.sin(now / 90));
        auraMat[aura].opacity = aura === 'invis' ? 0.25 + 0.1 * Math.sin(now / 60) : aura === 'phase' ? 0.3 : 0.22;
      } else if (v.aura) v.aura.visible = false;
      // Invisible / phased: the body itself goes see-through (rigged bodies fade).
      const inst = v.rig && v.rig.userData.humanoid;
      const fade = f.invis ? 0.3 : f.phased ? 0.55 : 1;
      if (inst && inst.setOpacity && v.fade !== fade) { inst.setOpacity(fade); v.fade = fade; }
      // Flight jets (Iron Man / Thor / Torch / Falcon) and rocket boots.
      const jets = show && (f.flying || f.momentumT > 0);
      if (jets) {
        if (!v.jets) {
          v.jets = new THREE.Group();
          for (const sx of [-1, 1]) { const j = new THREE.Mesh(jetGeo, jetMat); j.rotation.x = Math.PI; j.position.set(sx * 0.13, -0.15, 0); v.jets.add(j); }
          v.root.add(v.jets);
        }
        v.jets.visible = true;
        v.jets.children.forEach((j, i) => { j.scale.y = 0.7 + 0.5 * Math.abs(Math.sin(now / 35 + i)); });
      } else if (v.jets) v.jets.visible = false;
      // Iron Fist: a gold glow on the fist while charging (grows with the charge).
      const chiT = typeof f.chi === 'number' ? f.chi : f.chi ? f.chi.t : 0;
      if (show && chiT > 0) {
        if (!v.chiGlow) { v.chiGlow = new THREE.Mesh(sparkGeo, new THREE.MeshBasicMaterial({ color: 0xffd24a, transparent: true, opacity: 0.8, depthWrite: false })); scene.add(v.chiGlow); }
        const k = Math.min(1, chiT / C.CHI.maxT);
        const o = A.castOrigin(f);
        v.chiGlow.position.set(o.x + f.facing * 0.3, o.y - 0.1, 0.8);
        v.chiGlow.scale.setScalar((0.8 + 1.6 * k) * (1 + 0.12 * Math.sin(now / (k >= 1 ? 30 : 70))));
        v.chiGlow.material.color.setHex(k >= 1 ? 0xfff0a0 : 0xffc21a);
        v.chiGlow.visible = true;
      } else if (v.chiGlow) v.chiGlow.visible = false;
      // Frozen solid (Iceman): a block of ice round the body.
      if (show && f.frozenT > 0) {
        if (!v.iceBlock) { v.iceBlock = new THREE.Mesh(new THREE.BoxGeometry(0.95, C.H * 1.08, 0.9), new THREE.MeshStandardMaterial({ color: 0xcfefff, emissive: 0x3a8ab8, emissiveIntensity: 0.4, transparent: true, opacity: 0.55, roughness: 0.1 })); v.iceBlock.position.y = C.H * 0.52; v.root.add(v.iceBlock); }
        v.iceBlock.visible = true;
      } else if (v.iceBlock) v.iceBlock.visible = false;
      // Green Goblin's glider under his feet.
      if (show && f.glider) {
        if (!v.glider) {
          v.glider = new THREE.Group();
          const deck = new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.08, 0.5), gliderMat);
          v.glider.add(deck);
          for (const sx of [-1, 1]) { const wing = new THREE.Mesh(new THREE.ConeGeometry(0.22, 0.6, 3), gliderMat); wing.rotation.z = sx * Math.PI / 2; wing.position.set(sx * 0.7, 0.02, 0); v.glider.add(wing); }
          const jet = new THREE.Mesh(jetGeo, jetMat); jet.rotation.z = Math.PI / 2; jet.position.set(-0.6, 0, 0); v.glider.add(jet);
          v.glider.userData.jet = jet;
          v.root.add(v.glider);
        }
        v.glider.visible = true;
        v.glider.position.y = -0.05;
        v.glider.userData.jet.scale.y = 0.7 + 0.4 * Math.abs(Math.sin(now / 40));
      } else if (v.glider) v.glider.visible = false;
      // Moon Knight's white cape only in Moon Knight form (Mr. Knight is the suit).
      if (v.moonCape) v.moonCape.visible = f.moon !== 'knight';
      // Cap: the shield moves from the back to the front while raised, and is gone while thrown.
      if (v.capBack) {
        v.capBack.visible = !f.shieldOut;
        const front = f.blocking;
        v.capBack.rotation.y = front ? 0 : Math.PI;
        v.capBack.position.z = (front ? 1 : -1) * Math.abs(v.capBack.position.z);
        v.capBack.scale.setScalar(front ? 1.7 : 1);
      }
    }
    function disposePowerVisuals(v) {
      for (const k of ['beamMesh', 'beamCore', 'gline', 'arm', 'chiGlow']) if (v[k]) scene.remove(v[k]);
    }

    const netGeo = new THREE.CylinderGeometry(0.55, 0.7, 1.1, 10, 3, true);
    const netMat = new THREE.MeshBasicMaterial({ color: 0xf4f6ff, wireframe: true, transparent: true, opacity: 0.8 });
    const rootNetMat = new THREE.MeshBasicMaterial({ color: 0x7a5530, wireframe: true, transparent: true, opacity: 0.95 });

    // ---------- camera ----------
    function frameCamera(dt, snap) {
      const local = A.fighterById(match, localId);
      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
      for (const f of match.fighters) {
        if (!f.alive) continue;
        if (local && !A.canSee(match, local, f)) continue;
        minX = Math.min(minX, f.x); maxX = Math.max(maxX, f.x);
        minY = Math.min(minY, f.y); maxY = Math.max(maxY, f.y + C.H);
      }
      if (minX === Infinity) { minX = 0; maxX = ROOM.w; minY = 0; maxY = ROOM.h; }
      const aspect = camera.aspect;
      const halfV = Math.tan((camera.fov * Math.PI) / 360);
      // Width/height to show, with margins; never tighter than ~12 m wide.
      const needW = Math.max(12, maxX - minX + 6 + (isTouch ? 6 : 0));
      // The fighter cards sit over the top of the screen on phones: keep that
      // strip as extra sky so the room's top ledges stay visible below it.
      const keep = 1 - hudTop;
      const needH = Math.max(8, maxY - minY + 6.5 + (isTouch ? 2.6 : 0)) / keep;
      const fullH = Math.max((ROOM.h + 2.8 + (isTouch ? 2.6 : 0)) / keep, (ROOM.w + 1.6) / aspect);
      const viewH = Math.min(fullH, Math.max(needH, needW / aspect));
      const viewW = viewH * aspect;
      let cx = (minX + maxX) / 2;
      let cy = (minY + maxY) / 2 + 0.6 - (isTouch ? 1.3 : 0);
      // Keep the view inside the room where possible.
      // Room bounds plus a little wall on each side and ~2 m of floor below
      // the fighters' feet, so the HUD cards cover floor, not fighters.
      // Touch screens get more room: the stick and buttons sit over the edges.
      const touchPad = isTouch ? 2.6 : 0;
      const loX = -0.8 - touchPad, hiX = ROOM.w + 0.8 + touchPad, loY = -2.2 - touchPad, hiY = ROOM.h + 0.6 + viewH * hudTop;
      cx = viewW >= hiX - loX ? (loX + hiX) / 2 : Math.min(hiX - viewW / 2, Math.max(loX + viewW / 2, cx));
      cy = viewH >= hiY - loY ? (loY + hiY) / 2 : Math.min(hiY - viewH / 2, Math.max(loY + viewH / 2, cy));
      const dist = viewH / 2 / halfV;
      const k = snap ? 1 : 1 - Math.exp(-4 * dt);
      camState.x += (cx - camState.x) * k;
      camState.y += (cy - camState.y) * k;
      camState.dist += (dist - camState.dist) * k;
      camera.position.set(camState.x, camState.y + 1.2, camState.dist);
      camera.lookAt(camState.x, camState.y, 0);
    }

    // How much of the screen (0..0.4) the fighter cards cover at the top.
    let hudTop = 0;
    function measureHud() {
      const c = container.getBoundingClientRect();
      const r = cardsEl.getBoundingClientRect();
      hudTop = r.height > 0 && c.height > 0 && r.top - c.top < c.height / 3 ? Math.min(0.4, Math.max(0, (r.bottom - c.top) / c.height)) : 0;
    }
    function resize() {
      const w = Math.max(1, container.clientWidth);
      const h = Math.max(1, container.clientHeight);
      measureHud();
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    }
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(resize) : null;
    if (ro) ro.observe(container);
    resize();
    frameCamera(0, true);

    // ---------- per-frame drawing ----------
    const _v3 = new THREE.Vector3();
    function toScreen(x, y, z) {
      _v3.set(x, y, z).project(camera);
      return { x: (_v3.x + 1) / 2 * container.clientWidth, y: (1 - _v3.y) / 2 * container.clientHeight, on: _v3.z < 1 };
    }
    let darkMix = 0;   // 0 = lit, 1 = fully dark (eased)
    function draw(dt, now) {
      A.useRoom(match);   // room-reading helpers (canSee, autoAim…) answer for this match
      if ((draw._hudN = (draw._hudN || 0) + 1) % 60 === 1) measureHud();   // cards can wrap / change
      const local = A.fighterById(match, localId);
      const radar = !!(local && A.has(local, 'dd_radar'));
      const dark = A.isDark(match);
      darkMix += ((dark ? 1 : 0) - darkMix) * Math.min(1, dt * (dark ? 10 : 3));

      // Lights and the bulb.
      hemi.intensity = 1.25 * (1 - darkMix) + 0.015 * darkMix;
      key.intensity = 1.5 * (1 - darkMix);
      bulbLight.intensity = 3.0 * (1 - darkMix);
      scene.background.copy(LIGHT_BG).lerp(DARK_BG, darkMix);
      scene.fog.color.copy(scene.background);
      glassMat.emissiveIntensity = dark ? 0 : 2.2;
      glassMat.color.setHex(dark ? 0x333333 : 0xfff4d6);
      halo.visible = !dark && match.bulb.lockT > 0;
      halo.rotation.z += dt;
      bulbPivot.rotation.z = Math.sin(now / 160) * match.bulb.swing * 0.35;

      if (local && local.alive) {
        selfLight.position.set(local.x, local.y + 1.4, 1.6);
        selfLight.intensity = darkMix * (radar ? 0.6 : 2.4);
      } else selfLight.intensity = 0;

      // Fighters (and Loki's decoys).
      syncDecoys();
      for (const v of views.values()) {
        const f = v.f;
        fitRig(v);
        v.root.position.set(f.x, f.y, 0);
        const sc = A.scaleOf(f);
        v.scale = (v.scale || 1) + (sc - (v.scale || 1)) * Math.min(1, dt * 10);
        v.root.scale.setScalar(v.scale);
        const targetYaw = yawFor(f.facing);
        v.yaw += (targetYaw - v.yaw) * Math.min(1, dt * 14);
        v.root.rotation.y = v.yaw;
        // Dead fighters fade after the fall; out-of-sight ones are hidden in the dark.
        const seen = !local || A.canSee(match, local, f);
        const downFor = f.alive ? 0 : (now - v.downAt);
        v.root.visible = !f.out && (f.alive || downFor < 1100) && seen;
        v.bubble.visible = f.alive && f.shield > 0;
        if (v.bubble.visible) v.bubble.material.opacity = 0.12 + 0.08 * Math.sin(now / 80);
        if (v.rig) setRadarLayer(v.rig, radar && dark && f.alive);
        animate(v, dt, now);
        updatePowerVisuals(v, dt, now, seen);
        // Web net round the legs while rooted.
        if (f.alive && f.rootT > 0) {
          if (!v.net) { v.net = new THREE.Mesh(netGeo, netMat); v.net.position.y = 0.55; v.root.add(v.net); }
          v.net.material = f.rootKind === 'roots' ? rootNetMat : netMat;
          v.net.visible = true;
          v.net.rotation.y += dt * 0.5;
        } else if (v.net) v.net.visible = false;

        // Name tag.
        const show = v.root.visible && f.alive;
        if (show) {
          const p = toScreen(f.x, f.y + A.hOf(f) + 0.45, 0);
          v.tag.style.transform = `translate(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px) translate(-50%, -100%)`;
        }
        v.tag.hidden = !show;
        // HUD card (fighters only).
        if (!v.card) continue;
        const hp = f.alive ? Math.max(0, Math.ceil(f.hp)) : 0;
        v.card.querySelector('.arena-card-hp-num').textContent = f.out ? 'OUT' : String(hp);
        v.card.querySelector('.arena-card-bar > i').style.width = (f.out ? 0 : hp) + '%';
        v.card.classList.toggle('is-out', f.out);
        v.card.classList.toggle('is-low', !f.out && hp <= 30);
        const st = v.card.querySelector('.arena-card-stocks');
        if (st.dataset.n !== String(f.stocks)) {
          st.dataset.n = String(f.stocks);
          st.innerHTML = '<i></i>'.repeat(Math.max(0, f.stocks));
        }
      }

      // Radar pulses from a Daredevil viewer in the dark.
      if (radar && dark && local && local.alive) {
        draw._pulse = (draw._pulse || 0) - dt;
        if (draw._pulse <= 0) { draw._pulse = 1.1; ring(local.x, local.y + C.H / 2, 0xff3030, 1.1, 2.0, true); }
      }
      radarEdges.visible = radar && darkMix > 0.5;
      for (const gm of glowMats) gm.emissiveIntensity = 1 - darkMix;
      for (const g of glyphs) g.rotation.z += dt * g.userData.spin;

      // Vignette for a non-radar viewer in the dark.
      if (local && !radar && darkMix > 0.05 && local.alive) {
        const p = toScreen(local.x, local.y + C.H / 2, 0);
        const edge = toScreen(local.x + C.DARK_SIGHT, local.y + C.H / 2, 0);
        const r = Math.max(40, edge.x - p.x);
        vignette.hidden = false;
        vignette.style.opacity = darkMix.toFixed(2);
        vignette.style.background = `radial-gradient(circle ${r.toFixed(0)}px at ${p.x.toFixed(0)}px ${p.y.toFixed(0)}px, rgba(0,0,0,0) 0%, rgba(0,0,0,0) 55%, rgba(0,0,0,0.97) 100%)`;
      } else if (local && !radar && darkMix > 0.05) {
        vignette.hidden = false;
        vignette.style.opacity = darkMix.toFixed(2);
        vignette.style.background = 'rgba(0,0,0,0.95)';
      } else vignette.hidden = true;
      container.classList.toggle('arena-radar', radar && dark);

      // Timer + bulb chip.
      const left = Math.max(0, match.timeLimit - match.t);
      timerEl.textContent = `${Math.floor(left / 60)}:${String(Math.floor(left % 60)).padStart(2, '0')}`;
      let chip;
      if (dark) chip = `Dark · ${Math.ceil(match.bulb.darkT)}s`;
      else if (match.bulb.lockT > 0) chip = `Bulb locked · ${Math.ceil(match.bulb.lockT)}s`;
      else chip = radar ? 'Bulb ready — up-punch it' : 'Bulb lit';
      if (bulbChip.textContent !== chip) bulbChip.textContent = chip;
      bulbChip.className = 'arena-bulb-chip' + (dark ? ' is-dark' : match.bulb.lockT > 0 ? ' is-locked' : radar ? ' is-ready' : '');

      tickFx(dt);
      tickBolts(dt);
      tickFlashes(dt);
      updatePortals(dt);
      updateStrikesAndIce(now);
      updateFogs(now, dt, local);
      tickDust(dt);
      updateProjectiles(local);
      updateAim();
      updateAbilityBar();
      frameCamera(dt, false);

      // Render: normal pass, then the radar outlines on top.
      renderer.autoClear = true;
      camera.layers.set(0);
      renderer.render(scene, camera);
      if (radar && darkMix > 0.3) {
        renderer.autoClear = false;
        renderer.clearDepth();
        const oldBg = scene.background;
        const oldFog = scene.fog;
        scene.background = null;
        scene.fog = null;
        // Room outlines with their own line material…
        camera.layers.set(EDGE_LAYER);
        renderer.render(scene, camera);
        // …then the fighters (and radar pulses) as pulsing red silhouettes.
        camera.layers.set(RADAR_LAYER);
        scene.overrideMaterial = radarMat;
        radarMat.opacity = 0.45 + 0.3 * Math.abs(Math.sin(now / 300));
        renderer.render(scene, camera);
        scene.overrideMaterial = null;
        scene.background = oldBg;
        scene.fog = oldFog;
        camera.layers.set(0);
        renderer.autoClear = true;
      }
    }

    // ---------- loop ----------
    let acc = 0;
    let last = performance.now();
    // ----- online: controls up, snapshots down -----
    const SEND_MS = 1000 / 30;
    const RENDER_DELAY = 70;        // draw ~70 ms behind the newest snapshot, smoothing between two
    let lastSend = 0;
    let tapJ = false, tapP = false, prevJ = false, prevP = false;
    let queuedCast = null;
    const snaps = [];               // { at, pos: Map(id → [x, y]) }
    const decoyObjs = new Map();
    function applyFighter(f, pk) {
      for (const k in pk) {
        if (k === 'x' || k === 'y' || k === 'id') continue;
        f[k] = pk[k];
      }
      for (const k of ['beam', 'hex', 'dash', 'grapple']) if (!(k in pk)) f[k] = null;
      if (!('stretchUx' in pk)) f.stretchT = 0;
      f.netX = pk.x; f.netY = pk.y;
      if (f.x == null || !Number.isFinite(f.x) || Math.abs(f.x - pk.x) > 6 || Math.abs(f.y - pk.y) > 6) { f.x = pk.x; f.y = pk.y; }
    }
    function onSnap(snap) {
      if (!alive || !snap || !Array.isArray(snap.fighters)) return;
      const at = performance.now();
      const pos = new Map();
      for (const pk of snap.fighters) {
        const f = A.fighterById(match, pk.id);
        if (!f) continue;
        applyFighter(f, pk);
        pos.set(pk.id, [pk.x, pk.y]);
      }
      // Decoys keep stable objects (the renderer keys views on them).
      const live = new Set();
      for (const pk of snap.decoys || []) {
        live.add(pk.id);
        let d = decoyObjs.get(pk.id);
        if (!d) {
          const owner = A.fighterById(match, pk.owner);
          d = { id: pk.id, isDecoy: true, owner: pk.owner, name: pk.name, look: owner ? owner.look : null, loadout: [], cds: {}, meters: {}, x: pk.x, y: pk.y };
          decoyObjs.set(pk.id, d);
        }
        applyFighter(d, pk);
        pos.set(pk.id, [pk.x, pk.y]);
      }
      for (const id of [...decoyObjs.keys()]) if (!live.has(id)) decoyObjs.delete(id);
      match.decoys = [...decoyObjs.values()];
      match.projectiles = (snap.projectiles || []).map((p) => Object.assign(p, { at }));
      match.portals = snap.portals || [];
      match.strikes = snap.strikes || [];
      match.ice = snap.ice || [];
      match.fogs = snap.fogs || [];
      Object.assign(match.bulb, snap.bulb || {});
      match.t = snap.t;
      snaps.push({ at, pos });
      while (snaps.length > 8) snaps.shift();
      if (snap.events && snap.events.length) handleEvents(snap.events);
    }
    if (online) online.socket.on('arena:snap', onSnap);
    // Positions between the two snapshots around (now - RENDER_DELAY).
    function interpolate(now) {
      const t = now - RENDER_DELAY;
      let a = null, b = null;
      for (let i = snaps.length - 1; i > 0; i--) {
        if (snaps[i - 1].at <= t) { a = snaps[i - 1]; b = snaps[i]; break; }
      }
      if (!a) { a = b = snaps[snaps.length - 1]; }
      if (!a) return;
      const k = b.at > a.at ? Math.max(0, Math.min(1, (t - a.at) / (b.at - a.at))) : 1;
      for (const f of A.targets(match)) {
        const pa = a.pos.get(f.id), pb = b.pos.get(f.id);
        if (!pa || !pb) continue;
        f.x = pa[0] + (pb[0] - pa[0]) * k;
        f.y = pa[1] + (pb[1] - pa[1]) * k;
      }
      // Shots fly on from their last known spot.
      for (const p of match.projectiles) {
        const age = Math.min(0.12, (now - p.at) / 1000);
        p.rx = p.x + p.vx * age; p.ry = p.y + p.vy * age;
      }
    }
    function onlineTick(now) {
      const inp = localInput();
      // Remember taps between packets so a quick press is never lost.
      if (inp.jump && !prevJ) tapJ = true;
      if (inp.punch && !prevP) tapP = true;
      prevJ = inp.jump; prevP = inp.punch;
      if (inp.cast) queuedCast = inp.cast;
      if (now - lastSend >= SEND_MS) {
        lastSend = now;
        const packet = { mx: inp.mx, my: inp.my, jump: inp.jump, punch: inp.punch, jt: tapJ, pt: tapP };
        if (queuedCast) packet.cast = queuedCast;
        online.socket.emit('arena:input', packet);
        tapJ = tapP = false;
        queuedCast = null;
      }
      interpolate(now);
    }

    function tick(dt) {
      acc += dt;
      let steps = 0;
      while (acc >= C.DT && steps < 5) {
        const inputs = {};
        if (localId) inputs[localId] = localInput();
        handleEvents(A.step(match, inputs, C.DT));
        acc -= C.DT;
        steps++;
      }
      if (steps === 5) acc = 0;
    }
    function loop(now) {
      if (!alive) return;
      const dt = Math.min(0.1, Math.max(0, (now - last) / 1000));
      last = now;
      if (online) { if (!ended) onlineTick(now); }
      else if (!paused && !ended) tick(dt);
      draw(paused && !online ? 0 : dt, now);
      rafId = requestAnimationFrame(loop);
    }
    setupDone = true;
    if (settled) buildBodies();
    rafId = requestAnimationFrame(loop);

    // ---------- pause / end ----------
    function togglePause() {
      if (ended || o.attract) return;
      paused = !paused;
      if (paused) {
        keys.clear();
        overlayEl.hidden = false;
        overlayEl.innerHTML = `<div class="arena-panel">
          <h2>${online ? 'Menu' : 'Paused'}</h2>
          ${online ? '<p class="arena-hint">The match keeps going while this is open.</p>' : ''}
          <div class="arena-panel-actions">
            <button type="button" class="arena-primary" data-act="resume">${online ? 'Back to the fight' : 'Resume'}</button>
            <button type="button" data-act="quit">${online ? 'Leave lobby' : 'Leave match'}</button>
          </div></div>`;
      } else overlayEl.hidden = true;
    }
    overlayEl.addEventListener('click', (e) => {
      const b = e.target.closest('button[data-act]');
      if (!b) return;
      if (b.dataset.act === 'resume') togglePause();
      else if (b.dataset.act === 'quit' && o.onQuit) o.onQuit();
      else if (b.dataset.act === 'again' && o.onAgain) o.onAgain();
    });

    function onEnd() {
      if (ended) return;
      ended = true;
      paused = false;
      if (o.attract) { if (o.onEnd) o.onEnd(match); return; }
      const ranked = A.rank(match);
      const winner = match.winner ? A.fighterById(match, match.winner) : null;
      const title = !winner ? 'Draw' : winner.id === localId ? 'You win!' : `${esc(winner.name)} wins`;
      const rows = ranked.map((f, i) => {
        const v = views.get(f.id);
        return `<tr class="${f.id === localId ? 'is-you' : ''}"><td>${i + 1}</td>
          <td><span class="arena-dot" style="background:${v.color}"></span>${esc(f.id === localId ? 'You' : f.name)}</td>
          <td>${f.kills}</td><td>${f.deaths}</td><td>${Math.round(f.dmgDealt)}</td></tr>`;
      }).join('');
      setTimeout(() => {
        if (!alive) return;
        overlayEl.hidden = false;
        overlayEl.innerHTML = `<div class="arena-panel">
          <h2>${title}</h2>
          <table class="arena-results"><thead><tr><th>#</th><th>Fighter</th><th>KOs</th><th>Falls</th><th>Damage</th></tr></thead><tbody>${rows}</tbody></table>
          ${online ? '<p class="arena-hint">Back to the lobby in a moment…</p>' : ''}
          <div class="arena-panel-actions">
            ${online ? '' : '<button type="button" class="arena-primary" data-act="again">Play again</button>'}
            <button type="button" data-act="quit">${online ? 'Leave lobby' : 'Back to setup'}</button>
          </div></div>`;
        if (o.onEnd) o.onEnd(match);
      }, 1200);
    }

    // Debug hook for browser checks.
    window.__arena = {
      match,
      online: !!online,
      step(n, inp) {
        if (online) { for (let i = 0; i < (n || 1); i++) onlineTick(performance.now()); draw(C.DT, performance.now()); return match; }
        for (let i = 0; i < (n || 1); i++) {
          const inputs = {};
          if (localId) inputs[localId] = inp || localInput();
          handleEvents(A.step(match, inputs, C.DT));
          tickFx(C.DT);
        }
        draw(C.DT, performance.now());
        return match;
      },
      render() { draw(0, performance.now()); },
      views,      // id → render state (rig, root) for inspection
    };

    function destroy() {
      alive = false;
      if (online) { try { online.socket.off('arena:snap', onSnap); } catch (_) {} }
      if (rafId) cancelAnimationFrame(rafId);
      if (gate && !settled) gate.cancel();
      gate = null;
      if (ro) ro.disconnect();
      clearTimeout(showBanner._t);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('mouseup', onMouseUp);
      container.removeEventListener('contextmenu', onContextMenu);
      for (const v of views.values()) { if (v.rig) kit.disposeActor(v.rig); disposePowerVisuals(v); }
      kit.disposeRig(scene);
      kit.releaseRenderer(renderer);
      try { renderer.dispose(); } catch (_) {}
      try { if (renderer.forceContextLoss) renderer.forceContextLoss(); } catch (_) {}
      try { if (actx) actx.close(); } catch (_) {}
      if (window.__arena && window.__arena.match === match) window.__arena = null;
      container.innerHTML = '';
    }

    return { destroy, match, togglePause };
  }

  return { start, SLOT_COLORS };
})();
