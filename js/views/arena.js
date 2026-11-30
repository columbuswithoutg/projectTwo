/************************************************
 * ARENA VIEW — /arena
 *
 * The Arena's own look (the site's dark / red theme), with a bots-only match
 * playing behind the menus. Screens, one at a time over that backdrop:
 *   home    — your fighter (3D preview), your kit (+ Build your kit),
 *             Practice vs bots, and the lobbies: the list (public ones +
 *             friends' private ones), join with a room code, create a lobby
 *   powers  — "Build your kit": full-screen hero cards (12 points, 4 actives)
 *   lobby   — room code to share, players + ready, host settings, your kit,
 *             Start / Ready
 *   match   — the fight (js/arena.js); practice runs in the browser,
 *             online on the server (server/arena.js, namespace /arena)
 * Practice settings and How to play open as sheets over the home screen.
 *
 * The player fights as their own customised character
 * (GET /profile/home-character, same as /world). Bots get random looks.
 * Every power is free for now; the budget and slot rules still apply.
 ************************************************/
const ArenaView = (() => {
  let _root = null;
  let _game = null;          // the real match
  let _bg = null;            // the backdrop match behind the menus
  let _preview = null;       // the 3D character preview on the home screen
  let _mountSeq = 0;
  let _me = null;            // the player's character
  let _threeWait = null;
  let _screen = 'home';
  let _creating = false;     // the create-a-lobby form is open
  // Online state.
  let _sock = null;
  let _lobbies = [];
  let _lobby = null;         // the lobby I'm in (server state)
  let _inMatch = false;
  let _connErr = '';
  // Arena points shop (GET /api/arena/shop): points, owned powers, prices.
  // null until loaded (or if it fails): nothing shows as locked then — the
  // server still checks online kits.
  let _shop = null;
  const SETTINGS_KEY = 'arena:setup:v1';
  // A new player's kit: starter powers only (free, so it works online too).
  const DEFAULTS = { mode: 'ffa', bots: 3, skill: 'normal', stocks: 3, loadout: ['spidey_web', 'dd_club', 'wolvie_heal'], room: 'classic' };
  const DEF_ONLINE = { mode: 'ffa', max: 8, stocks: 3, bots: 3, botSkill: 'normal', timeLimit: 420, private: false, room: 'classic' };
  const ROOM_SEG = [['classic', 'Classic'], ['tower', 'Avengers Tower'], ['sanctum', 'Sanctum'], ['random', 'Random']];

  function loadSettings() {
    try {
      const s = JSON.parse(localStorage.getItem(SETTINGS_KEY) || 'null');
      if (s && typeof s === 'object') return { ...DEFAULTS, ...s };
    } catch (_) {}
    return { ...DEFAULTS };
  }
  function saveSettings(s) {
    try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(s)); } catch (_) {}
  }
  function readyLoadout(ids) {
    const A = window.ArenaLogic;
    return (ids || []).filter((id) => A.ABILITY_BY_ID[id] && A.ABILITY_BY_ID[id].ready);
  }
  function myLoadout() { return readyLoadout(loadSettings().loadout); }

  function randomLook(rng) {
    const base = Playground3D.defaultCharacter();
    const pick = (n) => Math.floor(rng() * n);
    return {
      ...base,
      skin: pick(12), hairStyle: pick(6), hairColor: pick(9), shirtColor: pick(16), pantsColor: pick(15),
      shoeColor: pick(4), facialHairStyle: rng() < 0.3 ? 1 + pick(3) : 0, gender: rng() < 0.4 ? 1 : 0,
    };
  }

  function mount(container) {
    if (!Auth.isLoggedIn()) { Router.go('/login'); return; }
    const seq = ++_mountSeq;
    _root = container;
    _screen = 'home';
    _creating = false;
    container.innerHTML = `
      <div class="arena-page">
        <div class="arena-bg" id="arena-bg" aria-hidden="true"></div>
        <div class="arena-screen" id="arena-screen"></div>
        <div class="arena-sheet-host" id="arena-sheet"></div>
        <div class="arena-body" id="arena-body"></div>
      </div>`;
    connect();
    loadShop(seq);
    show('home');
    startBackdrop();
    // The player's own look (best effort — the default character otherwise).
    fetch(`${API}/profile/home-character`, { headers: { Authorization: `Bearer ${Auth.getToken()}` } })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (seq !== _mountSeq) return;
        const saved = d && d.homeCharacter;
        _me = saved && saved.skin != null ? { ...Playground3D.defaultCharacter(), ...saved } : Playground3D.defaultCharacter();
        if (_preview) _preview.setCharacter(_me);
        if (_sock && _lobby) _sock.emit('arena:update', { look: _me });
      })
      .catch(() => { if (seq === _mountSeq) _me = Playground3D.defaultCharacter(); });
  }

  // ---------- Arena points + unlocks ----------
  function loadShop(seq) {
    fetch(`${API}/arena/shop`, { headers: { Authorization: `Bearer ${Auth.getToken()}` } })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (seq !== _mountSeq || !d) return;
        _shop = d;
        if (_screen === 'home' || _screen === 'powers' || _screen === 'lobby') show(_screen);
      })
      .catch(() => {});
  }
  const owns = (id) => !_shop || _shop.owned.includes(id);
  const lockedIn = (ids) => (ids || []).filter((id) => !owns(id));
  const powerName = (id) => { const a = window.ArenaLogic.ABILITY_BY_ID[id]; return a ? a.name : id; };
  const pointsChip = () => (_shop ? `<span class="arena-points" title="${_shop.pointsPerTitle} Arena points for every title you watch">⚡ <b>${_shop.points}</b> Arena points</span>` : '');
  // A note under a kit that has powers you're only trying.
  const trialNote = (ids) => {
    const locked = lockedIn(ids);
    if (!locked.length) return '';
    return `<p class="arena-hint arena-trial-note">On trial: ${locked.map((id) => esc(powerName(id))).join(', ')} — ${locked.length === 1 ? 'it works' : 'they work'} in Practice; buy ${locked.length === 1 ? 'it' : 'them'} in Build your kit to use online.</p>`;
  };
  function buyPower(id, done) {
    fetch(`${API}/arena/buy`, { method: 'POST', headers: { Authorization: `Bearer ${Auth.getToken()}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ id }) })
      .then((r) => r.json().then((d) => ({ ok: r.ok, d })))
      .then(({ ok, d }) => {
        if (d && d.shop) _shop = d.shop;
        if (!ok) { toast((d && d.error) || 'Could not buy that'); done(false); return; }
        const a = window.ArenaLogic.ABILITY_BY_ID[id];
        toast(`Unlocked ${a.hero}: ${a.name}! (−${d.price} points)`);
        done(true);
      })
      .catch(() => { toast('Could not buy that — check your connection'); done(false); });
  }

  const screenEl = () => _root && _root.querySelector('#arena-screen');
  const sheetEl = () => _root && _root.querySelector('#arena-sheet');
  function body() { return _root && _root.querySelector('#arena-body'); }
  function setPlaying(on) {
    const p = _root && _root.querySelector('.arena-page');
    if (p) p.classList.toggle('is-playing', on);
  }

  // ---------- the backdrop match (bots only, behind the menus) ----------
  function startBackdrop() {
    const host = _root && _root.querySelector('#arena-bg');
    if (!host || _bg || _inMatch) return;
    const go = () => {
      if (!host.isConnected || _bg || _inMatch) return;
      Playground3D.arenaKit.removeEngineMessage(host);
      const A = window.ArenaLogic;
      const seed = (Date.now() * 7) >>> 0;
      const rng = A.makeRng(seed);
      const players = Array.from({ length: 6 }, (_, i) => ({
        id: 'bg' + i, name: 'CPU ' + (i + 1), isBot: true,
        botSkill: 'hard', look: randomLook(rng), loadout: A.randomLoadout(rng),
      }));
      _bg = ArenaGame.start(host, {
        players, stocks: 5, seed, timeLimit: 600, attract: true,
        room: A.ROOM_IDS[Math.floor(rng() * A.ROOM_IDS.length)],   // the backdrop shows off every room
        onEnd: () => { stopBackdrop(); setTimeout(startBackdrop, 300); },
      });
    };
    if (window.THREE) go();
    else Playground3D.arenaKit.awaitThree(go, () => {});
  }
  function stopBackdrop() { if (_bg) { _bg.destroy(); _bg = null; } }

  // ---------- screens ----------
  function show(name) {
    _screen = name;
    const el = screenEl();
    if (!el) return;
    closeSheet();
    if (_preview && name !== 'home') { _preview.destroy(); _preview = null; }
    setPlaying(false);
    el.hidden = false;
    if (name === 'home') renderHome(el);
    else if (name === 'powers') renderPowers(el);
    else if (name === 'lobby') renderLobby(el);
  }

  const seg = (name, val, opts, disabled) => `<div class="arena-seg" role="radiogroup" data-name="${name}">${opts.map(([v, label]) =>
    `<button type="button" role="radio" aria-checked="${String(v) === String(val)}" data-v="${v}" ${disabled ? 'disabled' : ''}>${label}</button>`).join('')}</div>`;
  // Wire every .arena-seg in `el`; onChange(name, value) after a click.
  function wireSegs(el, onChange) {
    el.querySelectorAll('.arena-seg').forEach((g) => g.addEventListener('click', (e) => {
      const b = e.target.closest('button[data-v]');
      if (!b || b.disabled) return;
      g.querySelectorAll('button').forEach((x) => x.setAttribute('aria-checked', String(x === b)));
      const raw = b.dataset.v;
      const v = raw === 'true' ? true : raw === 'false' ? false : /^\d+$/.test(raw) ? +raw : raw;
      onChange(g.dataset.name, v);
    }));
  }

  // The kit: 4 numbered slots + passives (kept from the Hero Militia look).
  function kitHtml(ids) {
    const A = window.ArenaLogic;
    const chk = A.checkLoadout(ids);
    const actives = ids.filter((id) => A.ABILITY_BY_ID[id].kind === 'active');
    const passives = ids.filter((id) => A.ABILITY_BY_ID[id].kind !== 'active');
    const slot = (i) => {
      const a = A.ABILITY_BY_ID[actives[i]];
      return a ? `<div class="hm-slot${owns(a.id) ? '' : ' is-trial'}"><span class="hm-slot-k">${i + 1}</span><span class="hm-slot-h">${esc(a.hero)}${owns(a.id) ? '' : ' · Try'}</span><b>${esc(a.name)}</b></div>`
        : `<div class="hm-slot is-empty"><span class="hm-slot-k">${i + 1}</span><span>Empty</span></div>`;
    };
    return `<div class="hm-kit">
      <div class="hm-kit-row">${[0, 1, 2, 3].map(slot).join('')}</div>
      <div class="hm-kit-foot"><span class="hm-budget"><b>${chk.cost}</b>/${A.BUDGET} pts</span>${passives.map((id) => `<span class="chip${owns(id) ? '' : ' is-trial'}">${esc(A.ABILITY_BY_ID[id].name)}${owns(id) ? '' : ' · Try'}</span>`).join('')}</div>
    </div>`;
  }

  function headerHtml(title, backLabel) {
    return `<header class="arena-header">
      <button type="button" class="arena-back" data-act="back">← ${esc(backLabel || 'Back')}</button>
      <h1 class="arena-title">${esc(title)}</h1>
      <button type="button" class="arena-ghost arena-howto-btn" data-act="howto">How to play</button>
    </header>`;
  }

  // ----- home: fighter, kit, practice, lobbies -----
  function renderHome(el) {
    const kit = myLoadout();
    const connected = _sock && _sock.connected;
    el.className = 'arena-screen';
    el.innerHTML = `
      ${headerHtml('Arena', 'Back')}
      <div class="arena-home">
        <div class="arena-col">
          <section class="arena-card-box arena-fighter">
            <div class="hm-preview" id="hm-preview"></div>
            <div class="arena-fighter-side">
              <h2>${esc(Auth.getUsername() || 'You')}</h2>
              <button type="button" class="arena-ghost" id="ar-look">Edit look</button>
            </div>
          </section>
          <section class="arena-card-box">
            <div class="arena-box-head"><h2>Your kit</h2>${pointsChip()}<button type="button" class="arena-primary arena-small" id="ar-build">Build your kit</button></div>
            ${kitHtml(kit)}
            ${trialNote(kit)}
          </section>
          <section class="arena-card-box arena-practice">
            <div><h2>Practice</h2><p class="arena-hint">Fight bots on your own — try your kit out.</p></div>
            <button type="button" class="arena-primary" id="ar-practice">Practice vs bots</button>
          </section>
        </div>
        <div class="arena-col">
          <section class="arena-card-box arena-lobbies">
            <div class="arena-box-head"><h2>Lobbies</h2><button type="button" class="arena-ghost arena-small" id="ar-refresh">Refresh</button></div>
            ${_connErr ? `<p class="arena-hint arena-error">${esc(_connErr)}</p>` : !connected ? '<p class="arena-hint">Connecting…</p>' : ''}
            <div class="arena-lobby-list">${_lobbies.length ? _lobbies.map((l) => `
              <div class="arena-lobby-row">
                <div class="arena-lobby-main">
                  <b>${esc(l.name)}</b>
                  <span>${esc(l.host)} · ${l.mode === '1v1' ? '1 vs 1' : 'Free-for-all'}${l.friends && l.friends.length ? ` · friends: ${l.friends.map(esc).join(', ')}` : ''}</span>
                </div>
                ${l.private ? '<span class="arena-pill is-private" title="Private — you see it because a friend is in it">Friends</span>' : ''}
                <span class="arena-lobby-count">${l.players}/${l.max}</span>
                ${l.playing ? '<span class="arena-pill">In a match</span>' : l.players >= l.max ? '<span class="arena-pill">Full</span>' : `<button type="button" class="arena-primary arena-small" data-join="${l.id}">Join</button>`}
              </div>`).join('') : '<p class="arena-hint">No open lobbies right now. Create one, or join a friend’s with their room code.</p>'}</div>
            <div class="arena-code-row">
              <input class="arena-input" id="ar-code" maxlength="8" placeholder="Room code" autocomplete="off" spellcheck="false" aria-label="Room code">
              <button type="button" class="arena-primary" id="ar-code-join">Join with code</button>
            </div>
          </section>
          <section class="arena-card-box">
            <div class="arena-box-head"><h2>Create a lobby</h2>${_creating ? '' : '<button type="button" class="arena-primary arena-small" id="ar-create-open">Create</button>'}</div>
            ${_creating ? `
              <div class="arena-field"><span>Name</span><input class="arena-input" id="ar-lname" maxlength="32" placeholder="${esc((Auth.getUsername() || 'My') + '’s arena')}"></div>
              ${settingsFields(DEF_ONLINE, false)}
              <div class="arena-actions"><button type="button" class="arena-ghost" id="ar-create-cancel">Cancel</button><button type="button" class="arena-primary" id="ar-create">Create lobby</button></div>`
            : '<p class="arena-hint">Public lobbies show in everyone’s list. Private ones only show for your friends — anyone else joins with the room code.</p>'}
          </section>
        </div>
      </div>`;
    wireHeader(el, () => { if (history.length > 1) history.back(); else Router.go('/world'); });
    el.querySelector('#ar-look').addEventListener('click', () => Router.go('/customize'));
    el.querySelector('#ar-build').addEventListener('click', () => show('powers'));
    el.querySelector('#ar-practice').addEventListener('click', openPractice);
    el.querySelector('#ar-refresh').addEventListener('click', refreshList);
    el.querySelectorAll('[data-join]').forEach((b) => b.addEventListener('click', () => joinLobby({ lobbyId: +b.dataset.join })));
    const codeIn = el.querySelector('#ar-code');
    const joinCode = () => { const c = codeIn.value.trim(); if (c) joinLobby({ code: c }); else codeIn.focus(); };
    el.querySelector('#ar-code-join').addEventListener('click', joinCode);
    codeIn.addEventListener('keydown', (e) => { if (e.key === 'Enter') joinCode(); });
    const open = el.querySelector('#ar-create-open');
    if (open) open.addEventListener('click', () => { _creating = true; renderHome(el); });
    if (_creating) {
      const st = { ...DEF_ONLINE };
      wireSegs(el.querySelector('.arena-col:last-child .arena-card-box:last-child'), (k, v) => {
        st[k] = v;
        const hide = el.querySelector('[data-hide-1v1]');
        if (k === 'mode' && hide) hide.hidden = v === '1v1';
      });
      el.querySelector('#ar-create-cancel').addEventListener('click', () => { _creating = false; renderHome(el); });
      el.querySelector('#ar-create').addEventListener('click', () => {
        if (!_sock || !_sock.connected) { toast('Not connected yet'); return; }
        _sock.emit('arena:create', { name: el.querySelector('#ar-lname').value, settings: st, loadout: myLoadout(), look: _me }, (r) => {
          if (!r || !r.ok) { toast((r && r.error) || 'Could not create'); return; }
          leftBehind();
          _creating = false;
          _lobby = r.lobby; show('lobby');
        });
      });
    }
    // Your character, turning slowly.
    if (_preview) { _preview.destroy(); _preview = null; }
    const ph = el.querySelector('#hm-preview');
    const mk = () => { if (ph.isConnected && !_preview) _preview = Playground3D.createPreview(ph, _me || Playground3D.defaultCharacter()); };
    if (window.THREE) mk(); else Playground3D.arenaKit.awaitThree(mk, () => {});
  }

  function wireHeader(el, onBack) {
    el.querySelector('[data-act="back"]').addEventListener('click', onBack);
    el.querySelector('[data-act="howto"]').addEventListener('click', openHowto);
  }

  function settingsFields(st, readOnly) {
    return `
      <div class="arena-field"><span>Room</span>${seg('room', st.room || 'classic', ROOM_SEG, readOnly)}</div>
      <div class="arena-field"><span>Who can see it</span>${seg('private', st.private, [[false, 'Public'], [true, 'Private']], readOnly)}</div>
      <div class="arena-field"><span>Mode</span>${seg('mode', st.mode, [['ffa', 'Free-for-all'], ['1v1', '1 vs 1']], readOnly)}</div>
      <div class="arena-field" data-hide-1v1 ${st.mode === '1v1' ? 'hidden' : ''}><span>Max players</span>${seg('max', st.max, [[2, '2'], [4, '4'], [6, '6'], [8, '8'], [12, '12']], readOnly)}</div>
      <div class="arena-field"><span>Lives</span>${seg('stocks', st.stocks, [[1, '1'], [2, '2'], [3, '3'], [4, '4'], [5, '5']], readOnly)}</div>
      <div class="arena-field"><span>Bots fill empty seats</span>${seg('bots', st.bots, [[0, 'None'], [1, '1'], [3, '3'], [5, '5'], [11, 'All']], readOnly)}</div>
      <div class="arena-field"><span>Bot skill</span>${seg('botSkill', st.botSkill, [['easy', 'Easy'], ['normal', 'Normal'], ['hard', 'Hard']], readOnly)}</div>
      <div class="arena-field"><span>Time limit</span>${seg('timeLimit', st.timeLimit, [[180, '3 min'], [300, '5 min'], [420, '7 min'], [600, '10 min']], readOnly)}</div>`;
  }

  // ----- sheets over the home screen -----
  function openSheet(html, wire) {
    const host = sheetEl();
    if (!host) return;
    host.innerHTML = `<div class="arena-sheet-scrim" data-act="close"></div><div class="arena-sheet" role="dialog" aria-modal="true">${html}</div>`;
    host.hidden = false;
    host.querySelectorAll('[data-act="close"]').forEach((b) => b.addEventListener('click', closeSheet));
    wire(host.querySelector('.arena-sheet'));
  }
  function closeSheet() { const host = sheetEl(); if (host) { host.innerHTML = ''; host.hidden = true; } }

  function openPractice() {
    const s = loadSettings();
    openSheet(`
      <div class="arena-box-head"><h2>Practice vs bots</h2><button type="button" class="arena-ghost arena-small" data-act="close">Close</button></div>
      <div class="arena-field"><span>Room</span>${seg('room', s.room || 'classic', ROOM_SEG)}</div>
      <div class="arena-field"><span>Mode</span>${seg('mode', s.mode, [['ffa', 'Free-for-all'], ['1v1', '1 vs 1']])}</div>
      <div class="arena-field" data-hide-1v1 ${s.mode === '1v1' ? 'hidden' : ''}><span>Bots</span>${seg('bots', s.bots, [[1, '1'], [3, '3'], [5, '5'], [7, '7'], [11, '11']])}</div>
      <div class="arena-field"><span>Bot skill</span>${seg('skill', s.skill, [['easy', 'Easy'], ['normal', 'Normal'], ['hard', 'Hard']])}</div>
      <div class="arena-field"><span>Lives</span>${seg('stocks', s.stocks, [[1, '1'], [2, '2'], [3, '3'], [4, '4'], [5, '5']])}</div>
      <div class="arena-actions"><button type="button" class="arena-primary arena-start" id="ar-fight">Fight</button></div>`, (sh) => {
      wireSegs(sh, (k, v) => {
        s[k] = v;
        saveSettings(s);
        const hide = sh.querySelector('[data-hide-1v1]');
        if (k === 'mode' && hide) hide.hidden = v === '1v1';
      });
      sh.querySelector('#ar-fight').addEventListener('click', () => { closeSheet(); startPractice(loadSettings()); });
    });
  }

  function openHowto() {
    const A = window.ArenaLogic;
    openSheet(`
      <div class="arena-box-head"><h2>How to play</h2><button type="button" class="arena-ghost arena-small" data-act="close">Close</button></div>
      <div class="arena-howto">
        <p><b>Goal:</b> 100 HP per life. Lose all your lives and you’re out — the last fighter standing wins (or whoever has the most lives when time runs out).</p>
        <p><b>Keyboard:</b> A/D move · W or Space jumps (twice to double jump) · S + Space drops through a platform · J or left-click punches (hold W for an upward punch) · Esc opens the menu.</p>
        <p><b>Powers:</b> hold 1–4 and point with the mouse (an arrow shows the range), then let go. A quick tap aims at the nearest enemy; right-click cancels. Some powers do something else on a quick tap (Cap raises his shield, Storm’s gust, Nightcrawler jumps behind someone, Iceman’s ice ramp). Iron Fist charges while you hold and punches when you let go. Press powers (Hulk, Invisibility, Phase, Decoys, Size Shift, Moon Knight, Glider, Thanos’ Snap) work as soon as you press. Flying powers: hold jump in the air.</p>
        <p><b>Phone:</b> stick to move (down + Jump drops, up + Punch punches upward). Press a power button and drag to aim, let go to use it; drag back to the middle to cancel; a quick tap aims for you.</p>
        <p><b>The bulb:</b> with Radar Sense, up-punch the bulb over the top platform to black out the room. It comes back after ${A.C.BULB_DARK} s and can’t be broken again for ${A.C.BULB_LOCK} s.</p>
        <p><b>Rooms:</b> Classic; the Avengers Tower (tall, ledges all the way up — good for flyers); the Sanctum (a wide, low hall with two pillars to hide behind and stand on). Pick one in Practice or when you create a lobby, or Random.</p>
        <p><b>Arena points:</b> every title you watch earns ${(_shop && _shop.pointsPerTitle) || 10} points. Spend them in Build your kit to unlock powers for good; locked powers can still be tried in Practice.</p>
        <p><b>Lobbies:</b> public ones show for everyone; private ones only for friends of the players in them. Anyone can join any lobby with its room code.</p>
      </div>`, () => {});
  }

  // ----- Build your kit: picture tiles (Hero Militia style); a tile opens its full card -----
  // Pictures: assets/arena/powers/<id>.jpg (film / episode stills of the power in use).
  const COST_COLORS = { 1: '#7dd87a', 2: '#7dd87a', 3: '#6ec8ff', 4: '#ffb02e', 5: '#ff7a4a', 6: '#ffd24a' };
  const kindLabel = (a) => (a.kind !== 'active' ? 'Passive' : a.charge ? 'Hold to charge' : a.aim === 'self' ? 'Press'
    : (a.aim === 'point' ? 'Aim a spot' : 'Aimed') + (a.tap === 'alt' ? ' · tap for more' : ''));
  const powerImg = (id) => assetUrl('assets/arena/powers/' + id + '.jpg');
  function renderPowers(el) {
    const A = window.ArenaLogic;
    let loadout = myLoadout();
    const back = _lobby ? 'lobby' : 'home';
    const ready = A.ABILITIES.filter((a) => a.ready);
    el.className = 'arena-screen hm-kit-screen';
    el.innerHTML = `
      <div class="editor-shell">
        <div class="editor-top">
          <b class="hm-top-title">Build your kit</b>
          <div class="hm-top-budget" id="hm-budget"></div>
          <div id="hm-points">${pointsChip()}</div>
          <button type="button" class="hm-done" id="hm-done">Done</button>
        </div>
        <div class="hm-powers-kit" id="hm-kit"></div>
        <div class="help-body"><div class="power-tiles">${ready.map((a) => `
          <button type="button" class="power-tile" data-id="${a.id}" aria-pressed="false" aria-label="${esc(a.hero + ': ' + a.name + ', ' + a.cost + ' points — details')}" style="--cost:${COST_COLORS[a.cost] || '#ccc'}">
            <img src="${powerImg(a.id)}" alt="" loading="lazy" decoding="async">
            <span class="pt-badge">${a.cost}</span>
            <span class="pt-check" aria-hidden="true">✓</span>
            <span class="pt-lock" aria-hidden="true"></span>
            <span class="pt-text"><span class="pt-hero">${esc(a.hero)}</span><span class="pt-name">${esc(a.name)}</span></span>
          </button>`).join('')}</div></div>
        <div class="pt-modal" id="pt-modal" hidden></div>
      </div>`;
    const modal = el.querySelector('#pt-modal');
    // A missing picture just leaves the tile's colour (no broken-image icon).
    const dropBroken = (root) => root.querySelectorAll('img').forEach((img) => img.addEventListener('error', () => img.remove(), { once: true }));
    dropBroken(el.querySelector('.power-tiles'));
    const save = (next) => {
      loadout = next;
      const st = loadSettings(); st.loadout = loadout; saveSettings(st);
      // Online the kit only carries owned powers (trial ones stay for Practice).
      if (_sock && _lobby) _sock.emit('arena:update', { loadout: loadout.filter(owns) }, (r) => { if (!r || !r.ok) toast((r && r.error) || 'Could not save powers'); });
      update();
    };
    const update = () => {
      const chk = A.checkLoadout(loadout);
      el.querySelector('#hm-budget').innerHTML = `<b>${chk.cost}</b>/${A.BUDGET} pts · ${chk.actives}/${A.MAX_ACTIVE} active`;
      el.querySelector('#hm-kit').innerHTML = kitHtml(loadout) + trialNote(loadout) + '<p class="lobby-note">Tap a picture to see the power and add it. Active powers go on buttons 1–4 in the order you pick them.' + (_shop ? ' Locked powers can be tried in Practice; watch titles to earn Arena points and unlock them.' : '') + '</p>';
      el.querySelector('#hm-points').innerHTML = pointsChip();
      el.querySelectorAll('.power-tile').forEach((b) => {
        const id = b.dataset.id;
        b.setAttribute('aria-pressed', String(loadout.includes(id)));
        const locked = !owns(id);
        b.classList.toggle('is-locked', locked);
        b.querySelector('.pt-lock').textContent = locked ? '🔒 ' + _shop.prices[id] : '';
      });
    };
    // The full card for one power, with Add / Remove.
    const openCard = (id) => {
      const a = A.ABILITY_BY_ID[id];
      const inKit = loadout.includes(id);
      const would = inKit ? null : A.checkLoadout(loadout.concat(id));
      const locked = !owns(id);
      const SL = window.ArenaShopLogic;
      const buy = locked && _shop && SL ? SL.canBuy(id, { titles: _shop.titles, spent: _shop.spent, bought: _shop.bought }, _shop) : null;
      // In a lobby the kit is your online kit: only owned powers go in.
      const blockAdd = locked && !!_lobby && !inKit;
      modal.innerHTML = `
        <div class="pt-scrim" data-close></div>
        <article class="pt-card" role="dialog" aria-modal="true" aria-label="${esc(a.hero + ': ' + a.name)}" style="--cost:${COST_COLORS[a.cost] || '#ccc'}">
          <button type="button" class="pt-close" data-close aria-label="Close">✕</button>
          <div class="pt-art"><img src="${powerImg(id)}" alt="${esc(a.hero + ' using ' + a.name)}"><span class="pt-badge pt-badge-lg">${a.cost} pts</span>
            <div class="pt-art-text"><span class="pt-hero">${esc(a.hero)}</span><b class="pt-card-name">${esc(a.name)}</b></div></div>
          <div class="pt-info">
            <span class="pc-kind">${kindLabel(a)}</span>
            <p>${esc(a.blurb || '')}</p>
            ${locked ? `<div class="pt-shop">
              <p class="pt-price">🔒 Unlock for <b>${_shop.prices[id]}</b> Arena points <small>(you have ${_shop.points})</small></p>
              ${buy && !buy.ok ? `<p class="pt-warn">${esc(buy.error)}</p>` : ''}
              <button type="button" class="hm-done pt-buy" ${buy && buy.ok ? '' : 'disabled'}>Buy for ${_shop.prices[id]} points</button>
            </div>` : _shop && _shop.starters.includes(id) ? '<p class="pt-owned">Starter power — free for everyone.</p>' : _shop ? '<p class="pt-owned">✓ Yours</p>' : ''}
            ${would && !would.ok ? `<p class="pt-warn">${esc(would.error)}</p>` : ''}
            ${blockAdd ? '<p class="pt-warn">Buy it to use it in this lobby (you can try it in Practice).</p>' : ''}
            <button type="button" class="${inKit ? 'pt-remove' : locked ? 'pt-remove' : 'hm-done'} pt-act" ${(would && !would.ok) || blockAdd ? 'disabled' : ''}>${inKit ? 'Remove from kit' : locked ? 'Add to kit — try it in Practice' : 'Add to kit'}</button>
          </div>
        </article>`;
      modal.hidden = false;
      dropBroken(modal);
      modal.querySelectorAll('[data-close]').forEach((x) => x.addEventListener('click', closeCard));
      const buyBtn = modal.querySelector('.pt-buy');
      if (buyBtn) buyBtn.addEventListener('click', () => {
        buyBtn.disabled = true;
        buyPower(id, () => { update(); openCard(id); });
      });
      modal.querySelector('.pt-act').addEventListener('click', () => {
        const next = inKit ? loadout.filter((x) => x !== id) : loadout.concat(id);
        const chk = A.checkLoadout(next);
        if (!chk.ok) { toast(chk.error); return; }
        save(next);
        closeCard();
      });
      modal.querySelector('.pt-act').focus();
    };
    const closeCard = () => { modal.hidden = true; modal.innerHTML = ''; };
    el.querySelectorAll('.power-tile').forEach((b) => b.addEventListener('click', () => openCard(b.dataset.id)));
    el.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !modal.hidden) closeCard(); });
    el.querySelector('#hm-done').addEventListener('click', () => show(back));
    update();
  }

  // Online kits only take owned powers (the server drops the rest).
  function leftBehind() {
    const locked = lockedIn(myLoadout());
    if (locked.length) toast(`Left out online (not unlocked yet): ${locked.map(powerName).join(', ')}`);
  }

  // ---------- practice ----------
  function startPractice(s) {
    const A = window.ArenaLogic;
    const seed = (Date.now() ^ (Math.random() * 1e9)) >>> 0;
    const rng = A.makeRng(seed);
    const nBots = s.mode === '1v1' ? 1 : s.bots;
    const players = [{ id: 'me', name: Auth.getUsername() || 'You', look: _me || Playground3D.defaultCharacter(), loadout: readyLoadout(s.loadout) }];
    for (let i = 0; i < nBots; i++) {
      players.push({ id: 'bot' + i, name: 'CPU ' + (i + 1), isBot: true, botSkill: s.skill, look: randomLook(rng), loadout: A.randomLoadout(rng) });
    }
    const room = s.room === 'random' || !A.ROOMS[s.room] ? (s.room === 'random' ? A.ROOM_IDS[Math.floor(rng() * A.ROOM_IDS.length)] : 'classic') : s.room;
    launch({
      players, stocks: s.stocks, seed, localId: 'me', room,
      onQuit: () => backToMenus('home'),
      onAgain: () => { stopGame(); startPractice(loadSettings()); },
    });
  }

  // Put the 3D match on the stage; the backdrop and menus step aside.
  function launch(opts) {
    const el = body();
    if (!el) return;
    stopGame();
    stopBackdrop();
    closeSheet();
    if (_preview) { _preview.destroy(); _preview = null; }
    _inMatch = true;
    screenEl().hidden = true;
    setPlaying(true);
    el.innerHTML = '<div class="arena-stage" id="arena-stage"></div>';
    const stage = el.querySelector('#arena-stage');
    const begin = () => {
      _threeWait = null;
      if (!stage.isConnected) return;
      Playground3D.arenaKit.removeEngineMessage(stage);
      _game = ArenaGame.start(stage, opts);
    };
    const wait = () => {
      _threeWait = Playground3D.arenaKit.awaitThree(begin, (err) => {
        if (stage.isConnected) Playground3D.arenaKit.showThreeError(stage, err, wait);
      });
    };
    if (window.THREE) begin(); else wait();
  }
  function stopGame() {
    if (_threeWait) { _threeWait.cancel(); _threeWait = null; }
    if (_game) { _game.destroy(); _game = null; }
    const el = body();
    if (el) el.innerHTML = '';
  }
  function backToMenus(screen) {
    stopGame();
    _inMatch = false;
    show(screen);
    startBackdrop();
  }

  // ---------- online: connection ----------
  function connect() {
    if (_sock || typeof io !== 'function') return;
    _sock = io('/arena', { auth: { token: Auth.getToken() }, transports: ['websocket', 'polling'] });
    _sock.on('connect', () => {
      _connErr = '';
      // (Re)connected: back into my lobby / match if the server still has me.
      _sock.emit('arena:resume', {}, (r) => {
        if (r && r.ok) {
          _lobby = r.lobby;
          if (r.match) startOnline(r.match);
          else if (!_inMatch) show('lobby');
        } else refreshList();
      });
    });
    _sock.on('connect_error', (err) => {
      _connErr = String((err && err.message) || 'Could not connect');
      if (_screen === 'home' && !_inMatch) renderHome(screenEl());
    });
    _sock.on('arena:lobbies', (list) => {
      _lobbies = Array.isArray(list) ? list : [];
      if (_screen === 'home' && !_inMatch && !_creating) renderHome(screenEl());
    });
    _sock.on('arena:lobby', (st) => {
      if (!st || !_lobby || st.id !== _lobby.id) return;
      const wasPlaying = _lobby.playing;
      _lobby = st;
      if (_inMatch && wasPlaying && !st.playing) { backToMenus('lobby'); return; }
      if (_screen === 'lobby' && !_inMatch) renderLobby(screenEl());
    });
    _sock.on('arena:kicked', () => {
      toast('The host removed you from the lobby');
      _lobby = null;
      if (_inMatch) backToMenus('home'); else show('home');
      refreshList();
    });
    _sock.on('arena:match', (info) => { if (_lobby && info.lobbyId === _lobby.id) startOnline(info); });
  }
  function disconnect() {
    if (_sock) { try { _sock.disconnect(); } catch (_) {} _sock = null; }
    _lobby = null;
  }
  function refreshList() {
    if (!_sock) return;
    _sock.emit('arena:list', {}, (r) => {
      if (r && r.ok) { _lobbies = r.lobbies; if (_screen === 'home' && !_inMatch && !_creating) renderHome(screenEl()); }
    });
  }
  function joinLobby(by) {
    if (!_sock || !_sock.connected) { toast('Not connected yet'); return; }
    _sock.emit('arena:join', { ...by, loadout: myLoadout(), look: _me }, (r) => {
      if (!r || !r.ok) { toast((r && r.error) || 'Could not join'); refreshList(); return; }
      leftBehind();
      _lobby = r.lobby; show('lobby');
    });
  }
  function leaveLobby() {
    if (_sock) _sock.emit('arena:leave', {}, () => {});
    _lobby = null;
    if (_inMatch) backToMenus('home'); else show('home');
    refreshList();
  }

  // ---------- online: the lobby ----------
  function renderLobby(el) {
    if (!el || !_lobby) return;
    const A = window.ArenaLogic;
    const l = _lobby;
    const myId = myUserId();
    const host = l.hostId === myId;
    const me = l.players.find((p) => p.userId === myId) || { ready: false, loadout: [] };
    const notReady = l.players.filter((p) => !p.ready && p.userId !== l.hostId).length;
    el.className = 'arena-screen';
    el.innerHTML = `
      ${headerHtml(l.name, 'Leave')}
      <div class="arena-home">
        <div class="arena-col">
          <section class="arena-card-box arena-code-box">
            <div>
              <span class="arena-hint">Room code</span>
              <div class="arena-code" id="ar-code-show">${esc(l.code || '------')}</div>
              <span class="arena-pill ${l.settings.private ? 'is-private' : ''}">${l.settings.private ? 'Private — friends see it, others need the code' : 'Public — listed for everyone'}</span>
            </div>
            <div class="arena-actions arena-actions-col">
              <button type="button" class="arena-ghost arena-small" id="ar-copy">Copy code</button>
              ${navigator.share ? '<button type="button" class="arena-ghost arena-small" id="ar-share">Share</button>' : ''}
            </div>
          </section>
          <section class="arena-card-box">
            <div class="arena-box-head"><h2>Players <small>${l.players.length}/${l.settings.max}</small></h2></div>
            <div class="arena-player-list">${l.players.map((p) => `
              <div class="arena-player-row ${p.userId === myId ? 'is-me' : ''}">
                <span class="arena-ready-dot ${p.ready || p.userId === l.hostId ? 'on' : ''}" title="${p.ready ? 'Ready' : 'Not ready'}"></span>
                <b>${esc(p.username)}</b>
                ${p.userId === l.hostId ? '<span class="arena-pill">Host</span>' : p.ready ? '<span class="arena-pill is-ready">Ready</span>' : ''}
                ${!p.connected ? '<span class="arena-pill">Away</span>' : ''}
                ${host && p.userId !== myId ? `<button type="button" class="arena-ghost arena-small" data-kick="${esc(p.userId)}">Kick</button>` : ''}
                <span class="arena-player-kit">${p.loadout.map((id) => esc((A.ABILITY_BY_ID[id] || {}).name || id)).join(' · ') || 'no powers'}</span>
              </div>`).join('')}
            </div>
            ${l.settings.bots ? `<p class="arena-hint">Up to ${l.settings.bots} bot${l.settings.bots === 1 ? '' : 's'} fill empty seats.</p>` : ''}
          </section>
          <section class="arena-card-box">
            <div class="arena-box-head"><h2>Your kit</h2><button type="button" class="arena-primary arena-small" id="ar-build">Build your kit</button></div>
            ${kitHtml(readyLoadout(me.loadout.length ? me.loadout : myLoadout()))}
          </section>
        </div>
        <div class="arena-col">
          <section class="arena-card-box">
            <h2>Settings${host ? '' : ' <small>(the host decides)</small>'}</h2>
            ${settingsFields(l.settings, !host)}
          </section>
          <div class="arena-start-row">
            ${host
              ? `<button type="button" class="arena-primary arena-start" id="ar-start">Start${notReady ? ` (${notReady} not ready)` : ''}</button>`
              : `<button type="button" class="arena-primary arena-start ${me.ready ? 'is-ready' : ''}" id="ar-ready">${me.ready ? 'Ready ✓ (tap to undo)' : 'I’m ready'}</button>`}
          </div>
        </div>
      </div>`;
    wireHeader(el, leaveLobby);
    el.querySelector('#ar-build').addEventListener('click', () => show('powers'));
    el.querySelector('#ar-copy').addEventListener('click', () => {
      const text = l.code || '';
      const done = () => toast('Room code copied: ' + text);
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(done, () => toast('Code: ' + text));
      else toast('Code: ' + text);
    });
    const sh = el.querySelector('#ar-share');
    if (sh) sh.addEventListener('click', () => navigator.share({ title: 'Join my Arena lobby', text: `Join my Arena lobby "${l.name}" — room code ${l.code}`, url: location.origin + '/arena' }).catch(() => {}));
    el.querySelectorAll('[data-kick]').forEach((b) => b.addEventListener('click', () => _sock.emit('arena:kick', { userId: b.dataset.kick }, (r) => { if (!r || !r.ok) toast((r && r.error) || 'Could not kick'); })));
    const go = el.querySelector('#ar-start');
    if (go) go.addEventListener('click', () => _sock.emit('arena:start', {}, (r) => { if (!r || !r.ok) toast((r && r.error) || 'Could not start'); }));
    const rd = el.querySelector('#ar-ready');
    if (rd) rd.addEventListener('click', () => _sock.emit('arena:update', { ready: !me.ready }, () => {}));
    if (host) {
      const st = { ...l.settings };
      wireSegs(el, (k, v) => {
        st[k] = v;
        _sock.emit('arena:settings', { settings: st }, (r) => { if (!r || !r.ok) { toast((r && r.error) || 'Could not change that'); renderLobby(el); } });
      });
    }
    // First time in: tell the server the powers picked last time.
    if (!me.loadout.length && myLoadout().length) _sock.emit('arena:update', { loadout: myLoadout() }, () => {});
  }

  function myUserId() {
    try {
      const t = Auth.getToken();
      const p = JSON.parse(atob(t.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
      return String(p.id);
    } catch (_) { return null; }
  }

  // ---------- online: the match ----------
  function startOnline(info) {
    const myId = myUserId();
    const players = info.players.map((p) => ({
      id: p.id, name: p.name, isBot: p.isBot, loadout: p.loadout || [],
      look: p.look || (p.isBot ? randomLook(window.ArenaLogic.makeRng(p.botLook || 1)) : Playground3D.defaultCharacter()),
    }));
    launch({
      players, stocks: info.stocks, seed: info.seed, timeLimit: info.timeLimit, localId: myId, room: info.room,
      online: { socket: _sock },
      onQuit: () => leaveLobby(),
      onAgain: () => { /* the server brings everyone back to the lobby */ },
    });
  }

  function unmount() {
    _mountSeq++;
    stopGame();
    stopBackdrop();
    closeSheet();
    if (_preview) { _preview.destroy(); _preview = null; }
    disconnect();
    _inMatch = false;
    _root = null;
  }

  return { mount, unmount, title: 'Arena — MCU Tracker' };
})();
