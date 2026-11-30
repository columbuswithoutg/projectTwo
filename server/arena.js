/************************************************
 * ARENA — online lobbies + server-run matches for /arena
 *
 * A player creates a lobby (name + settings), others browse and join it,
 * everyone picks powers and marks ready, and the host starts the match
 * whenever they like. The server runs the match with the same rules the
 * browser uses for practice (js/arena-logic.js) at 60 ticks/s and sends a
 * snapshot to the lobby 30 times a second. Players send their controls;
 * the server never trusts anything else from them.
 *
 *   - Every lobby has a 6-character room code; anyone with the code can join.
 *   - Public lobbies are listed for everyone. Private ones are listed only for
 *     friends of someone in them (accepted projectTwo friendships); everyone
 *     else needs the code.
 *   - A full lobby, or one whose match is running, turns new joiners away.
 *   - Empty slots can be filled with bots (host setting).
 *   - A player who drops mid-match is replaced by a bot; coming back within
 *     the match hands their fighter back (arena:resume).
 *   - After a match everyone returns to the same lobby.
 *   - The host leaving passes the lobby to the next player; the last player
 *     leaving closes it.
 *
 * Events (client → server are acked { ok, error, ... } except arena:input):
 *   C→S  arena:list · arena:create · arena:join ({ lobbyId } or { code }) · arena:leave · arena:update
 *        (loadout / look / ready) · arena:settings (host) · arena:kick (host)
 *        · arena:start (host) · arena:resume · arena:input (no ack)
 *   S→C  arena:lobbies (to browsers) · arena:lobby (lobby state) ·
 *        arena:kicked · arena:match (match start) · arena:snap · arena:end
 *
 * create(deps) builds an instance (test/arena-server.test.js passes a fake
 * clock, timers and namespace); routes/arena-socket.js wires the real one.
 ************************************************/
const Logic = require('../js/arena-logic');
const ShopLogic = require('../js/arena-shop-logic');

const LIMITS = {
  MAX_LOBBIES: 60,
  NAME_MAX: 32,
  TICK_MS: 1000 / 60,
  SNAP_EVERY: 2,          // ticks per snapshot (30 Hz)
  INPUT_PER_SEC: 45,      // inputs a socket may send per second (30 Hz client + slack)
  END_PAUSE_MS: 4000,     // results on screen before everyone is back in the lobby
  INPUT_STALE_MS: 250,    // controls older than this count as "let go" (a hidden tab stops sending)
};

const DEFAULT_SETTINGS = { mode: 'ffa', max: 8, stocks: 3, bots: 3, botSkill: 'normal', timeLimit: 420, private: false, room: 'classic' };
const ROOM_CHOICES = Logic.ROOM_IDS.concat('random');
// Room codes: no 0/O, 1/I/L — easy to read out and type.
const CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const CODE_LEN = 6;
const FRIENDS_TTL_MS = 60000;

function clampInt(v, lo, hi, d) {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : d;
}
function cleanName(s, fallback) {
  const t = String(s == null ? '' : s).replace(/[\u0000-\u001f\u007f<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, LIMITS.NAME_MAX);
  return t || fallback;
}
function cleanSettings(raw, base) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const b = base || DEFAULT_SETTINGS;
  const mode = r.mode === '1v1' || r.mode === 'ffa' ? r.mode : b.mode;
  const max = mode === '1v1' ? 2 : clampInt(r.max != null ? r.max : b.max, 2, 12, b.max);
  return {
    mode,
    max,
    stocks: clampInt(r.stocks != null ? r.stocks : b.stocks, 1, 5, b.stocks),
    bots: clampInt(r.bots != null ? r.bots : b.bots, 0, 11, b.bots),
    botSkill: ['easy', 'normal', 'hard'].includes(r.botSkill) ? r.botSkill : b.botSkill,
    timeLimit: [180, 300, 420, 600].includes(Number(r.timeLimit)) ? Number(r.timeLimit) : b.timeLimit,
    private: r.private != null ? r.private === true : !!b.private,
    room: ROOM_CHOICES.includes(r.room) ? r.room : (ROOM_CHOICES.includes(b.room) ? b.room : 'classic'),
  };
}
function cleanCode(v) { return String(v == null ? '' : v).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, CODE_LEN); }
// owned: a Set of the powers this player may use online (null = any).
// Powers they don't own are dropped (they can still try them in Practice).
function cleanLoadout(raw, owned) {
  let ids = Array.isArray(raw) ? raw.filter((x) => typeof x === 'string').slice(0, 12) : [];
  if (owned) ids = ids.filter((id) => owned.has(id));
  return Logic.checkLoadout(ids).ok ? ids : [];
}
function num(v, lo, hi) { const n = Number(v); return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : 0; }
// Controls from a client: only these fields, only these shapes.
function cleanInput(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const out = { mx: num(r.mx, -1, 1), my: num(r.my, -1, 1), jump: r.jump === true, punch: r.punch === true, jt: r.jt === true, pt: r.pt === true };
  const c = r.cast;
  if (c && typeof c === 'object' && typeof c.id === 'string' && Logic.ABILITY_BY_ID[c.id]) {
    out.cast = { id: c.id };
    if (c.charge === true) out.cast.charge = true;
    else if (c.auto === true) out.cast.auto = true;
    else if (c.alt === true) out.cast.alt = true;
    else { out.cast.ax = num(c.ax, -50, 50); out.cast.ay = num(c.ay, -50, 50); }
  }
  return out;
}

// What goes over the wire about a fighter (rounded; the client mirrors it).
const R = (v) => Math.round(v * 1000) / 1000;
function packFighter(f) {
  const o = {
    id: f.id, x: R(f.x), y: R(f.y), vx: R(f.vx), vy: R(f.vy), facing: f.facing,
    hp: R(f.hp), stocks: f.stocks, alive: f.alive, out: f.out, shield: R(f.shield),
    hitstun: R(f.hitstun), rootT: R(f.rootT), punchT: R(f.punchT), punchUp: f.punchUp,
    onGround: f.onGround, wall: f.wall, flying: !!f.flying, momentumT: R(f.momentumT),
    hulk: f.hulk, blocking: f.blocking, invis: f.invis, phased: f.phased, size: f.size,
    shieldOut: f.shieldOut, stretchT: R(f.stretchT), fuel: R(f.fuel),
    chi: f.chi ? Math.max(0.001, R(f.chi.t)) : 0, moon: f.moon, frozenT: R(f.frozenT || 0), rootKind: f.rootKind || null,
    snapM: R(f.snapM || 0), glider: !!f.glider, uploaded: !!f.uploaded,
    kills: f.kills, deaths: f.deaths, dmgDealt: Math.round(f.dmgDealt), isBot: f.isBot,
    cds: {}, meters: {},
  };
  for (const k in f.cds) if (f.cds[k] > 0) o.cds[k] = R(f.cds[k]);
  for (const k in f.meters) o.meters[k] = R(f.meters[k]);
  if (f.beam) o.beam = { ux: R(f.beam.ux), uy: R(f.beam.uy), len: R(f.beam.len || 0) };
  if (f.hex) o.hex = 1;
  if (f.dash) o.dash = 1;
  if (f.grapple) o.grapple = { x: R(f.grapple.x), y: R(f.grapple.y) };
  if (f.stretchT > 0) { o.stretchUx = R(f.stretchUx); o.stretchUy = R(f.stretchUy); o.stretchLen = R(f.stretchLen); }
  if (f.isDecoy) { o.owner = f.owner; o.name = f.name; }
  return o;
}
function packMatch(m) {
  return {
    t: R(m.t),
    fighters: m.fighters.map(packFighter),
    decoys: m.decoys.map(packFighter),
    projectiles: m.projectiles.map((p) => ({ id: p.id, kind: p.kind, x: R(p.x), y: R(p.y), vx: R(p.vx), vy: R(p.vy) })),
    portals: m.portals.map((p) => ({ id: p.id, owner: p.owner, x: R(p.x), y: R(p.y), life: R(p.life) })),
    strikes: (m.strikes || []).map((x) => ({ id: x.id, owner: x.owner, x: R(x.x), y: R(x.y), t: R(x.t) })),
    fogs: (m.fogs || []).map((g) => ({ id: g.id, owner: g.owner, x: R(g.x), y: R(g.y), r: R(g.r), life: R(g.life) })),
    ice: (m.ice || []).map((l) => ({ id: l.id, owner: l.owner, x: R(l.x), y: R(l.y), w: R(l.w), life: R(l.life) })),
    bulb: { lit: m.bulb.lit, darkT: R(m.bulb.darkT), lockT: R(m.bulb.lockT), swing: R(m.bulb.swing) },
  };
}

function create(deps) {
  const d = deps || {};
  const now = d.now || (() => Date.now());
  const setI = d.setInterval || setInterval;
  const clearI = d.clearInterval || clearInterval;
  const setT = d.setTimeout || setTimeout;
  const clearT = d.clearTimeout || clearTimeout;
  const log = d.log || ((...a) => console.error(...a));
  const sanitizeLook = d.sanitizeLook || ((x) => (x && typeof x === 'object' ? x : null));
  // userId → Set of friend ids (Promise or Set); null = no friend lookups.
  const friendIds = d.friendIds || null;
  // userId → Set of powers usable online (Promise or Set); null = every power.
  const ownedPowers = d.ownedPowers || null;
  function withOwned(socket, fn) {
    if (!ownedPowers) { socket.data.owned = null; return fn(); }
    return Promise.resolve(ownedPowers(socket.data.userId)).then((set) => {
      socket.data.owned = set instanceof Set ? set : new Set(set || []);
      return fn();
    });
  }
  const random = d.random || Math.random;

  let nsp = null;
  let nextLobby = 1;
  const lobbies = new Map();       // lobbyId → lobby
  const userLobby = new Map();     // userId → lobbyId
  const inputBudget = new Map();   // socketId → { t, n }
  const browsers = new Set();      // sockets looking at the lobby list
  const codes = new Map();         // room code → lobbyId

  function newCode() {
    for (let tries = 0; tries < 50; tries++) {
      let c = '';
      for (let i = 0; i < CODE_LEN; i++) c += CODE_CHARS[Math.floor(random() * CODE_CHARS.length)];
      if (!codes.has(c)) return c;
    }
    return null;
  }

  // Friends of a socket's user, refreshed at most once a minute.
  // → null when nothing needs loading (callers answer straight away).
  function loadFriends(socket) {
    if (!friendIds) return null;
    const fresh = socket.data.friendsAt && now() - socket.data.friendsAt < FRIENDS_TTL_MS;
    if (fresh) return null;
    return Promise.resolve(friendIds(socket.data.userId)).then((set) => {
      socket.data.friends = new Set([...(set || [])].map(String));
      socket.data.friendsAt = now();
    }).catch((e) => { log('[arena] friends lookup failed', e); socket.data.friends = socket.data.friends || new Set(); });
  }
  // Can this socket see the lobby in its list? Public: yes. Private: only if
  // a friend of theirs is in it.
  function visibleTo(l, socket) {
    if (!l.settings.private) return true;
    const fr = socket.data.friends;
    if (!fr) return false;
    for (const uid of l.players.keys()) if (uid !== socket.data.userId && fr.has(uid)) return true;
    return false;
  }

  // ── views ──
  function summary(l, socket) {
    const friend = socket && l.settings.private;
    const names = [...l.players.values()].filter((p) => socket && socket.data.friends && socket.data.friends.has(p.userId) && p.userId !== socket.data.userId).map((p) => p.username);
    return {
      id: l.id, name: l.name, host: l.players.get(l.hostId) ? l.players.get(l.hostId).username : '?',
      players: l.players.size, max: l.settings.max, mode: l.settings.mode, playing: !!l.match,
      private: !!l.settings.private, friends: names.slice(0, 3), viaFriend: !!friend,
    };
  }
  function lobbyState(l) {
    return {
      id: l.id, name: l.name, code: l.code, hostId: l.hostId, settings: l.settings, playing: !!l.match,
      players: [...l.players.values()].map((p) => ({ userId: p.userId, username: p.username, ready: p.ready, loadout: p.loadout, connected: !!p.socketId })),
    };
  }
  function listFor(socket) { return [...lobbies.values()].filter((l) => visibleTo(l, socket)).map((l) => summary(l, socket)); }
  // Every browser gets its own list (private lobbies depend on who's looking).
  function pushList() { for (const s of browsers) s.emit('arena:lobbies', listFor(s)); }
  function pushLobby(l) { if (nsp) nsp.to(room(l)).emit('arena:lobby', lobbyState(l)); }
  const room = (l) => 'arena:lobby:' + l.id;

  function socketOf(sid) { return nsp && nsp.sockets && nsp.sockets.get ? nsp.sockets.get(sid) : null; }

  // ── lobby membership ──
  function addPlayer(l, socket, raw) {
    const userId = socket.data.userId;
    l.players.set(userId, {
      userId,
      username: String(socket.data.username || 'Player').slice(0, 40),
      socketId: socket.id,
      ready: false,
      loadout: cleanLoadout(raw && raw.loadout, socket.data.owned || null),
      look: sanitizeLook(raw && raw.look),
    });
    userLobby.set(userId, l.id);
    socket.join(room(l));
    browsers.delete(socket);
  }

  function removePlayer(l, userId, why) {
    const p = l.players.get(userId);
    if (!p) return;
    l.players.delete(userId);
    userLobby.delete(userId);
    const s = p.socketId && socketOf(p.socketId);
    if (s) { s.leave(room(l)); browsers.add(s); }
    if (l.match) {
      // Mid-match: their fighter plays on as a bot.
      const f = Logic.fighterById(l.match, userId);
      if (f) f.isBot = true;
      l.inputs.delete(userId);
    }
    if (why === 'kick' && s) s.emit('arena:kicked', { lobbyId: l.id });
    if (l.players.size === 0) { closeLobby(l); return; }
    if (l.hostId === userId) l.hostId = l.players.keys().next().value;   // the next player hosts
    pushLobby(l);
    pushList();
  }

  function closeLobby(l) {
    stopMatch(l);
    if (l.code) codes.delete(l.code);
    for (const uid of l.players.keys()) userLobby.delete(uid);
    lobbies.delete(l.id);
    pushList();
  }

  function lobbyOf(socket) {
    const id = userLobby.get(socket.data.userId);
    return id != null ? lobbies.get(id) : null;
  }

  // ── matches ──
  function startMatch(l) {
    const humans = [...l.players.values()];
    const slots = Math.max(0, l.settings.max - humans.length);
    const nBots = Math.min(slots, l.settings.bots);
    const seed = (now() ^ (l.id * 2654435761)) >>> 0;
    const rng = Logic.makeRng(seed);
    const players = humans.map((p) => ({ id: p.userId, name: p.username, look: p.look, loadout: p.loadout }));
    for (let i = 0; i < nBots; i++) players.push({ id: 'bot' + i, name: 'CPU ' + (i + 1), isBot: true, botSkill: l.settings.botSkill, loadout: Logic.randomLoadout(rng), look: null, botLook: (seed + i * 7919) >>> 0 });
    const roomId = l.settings.room === 'random' ? Logic.ROOM_IDS[Math.floor(rng() * Logic.ROOM_IDS.length)] : l.settings.room;
    const m = Logic.createMatch({ players, stocks: l.settings.stocks, seed, timeLimit: l.settings.timeLimit, mode: l.settings.mode, room: roomId });
    // A player whose socket is gone already plays as a bot.
    for (const p of humans) if (!p.socketId) { const f = Logic.fighterById(m, p.userId); if (f) f.isBot = true; }
    l.match = m;
    l.inputs = new Map();
    l.ticks = 0;
    l.pendingEvents = [];
    l.endTimer = null;
    l.startInfo = {
      lobbyId: l.id, seed, stocks: m.stocks, timeLimit: m.timeLimit, room: m.roomId,
      players: players.map((p) => ({ id: p.id, name: p.name, look: p.look, loadout: p.loadout, isBot: !!p.isBot, botLook: p.botLook })),
    };
    if (nsp) nsp.to(room(l)).emit('arena:match', l.startInfo);
    l.loop = setI(() => tick(l), LIMITS.TICK_MS);
    pushLobby(l);
    pushList();
  }

  function tick(l) {
    const m = l.match;
    if (!m) return;
    try {
      const inputs = {};
      for (const [uid, inp] of l.inputs) {
        const f = Logic.fighterById(m, uid);
        if (!f || f.isBot) continue;
        // A tap that started and ended between two input packets still
        // counts: jt / pt hold the button down for one tick. Held controls
        // expire: a client that stops sending must not keep running.
        const stale = now() - (inp.at || 0) > LIMITS.INPUT_STALE_MS;
        const use = stale
          ? { mx: 0, my: 0, jump: inp.jt, punch: inp.pt, cast: inp.cast }
          : { mx: inp.mx, my: inp.my, jump: inp.jump || inp.jt, punch: inp.punch || inp.pt, cast: inp.cast };
        inp.jt = false; inp.pt = false; inp.cast = undefined;
        inputs[uid] = use;
      }
      const ev = Logic.step(m, inputs, Logic.C.DT);
      if (ev.length) l.pendingEvents.push(...ev);
      l.ticks++;
      if (l.ticks % LIMITS.SNAP_EVERY === 0 || m.ended) {
        const snap = packMatch(m);
        snap.events = l.pendingEvents;
        l.pendingEvents = [];
        if (nsp) nsp.to(room(l)).emit('arena:snap', snap);
      }
      if (m.ended && !l.endTimer) {
        clearI(l.loop);
        l.loop = null;
        const result = { winner: m.winner, ranking: Logic.rank(m).map((f) => ({ id: f.id, name: f.name, kills: f.kills, deaths: f.deaths, damage: Math.round(f.dmgDealt), stocks: f.stocks })) };
        if (nsp) nsp.to(room(l)).emit('arena:end', result);
        l.endTimer = setT(() => backToLobby(l), LIMITS.END_PAUSE_MS);
      }
    } catch (e) {
      log('[arena] tick failed', e);
      stopMatch(l);
      if (nsp) nsp.to(room(l)).emit('arena:end', { winner: null, ranking: [], error: 'server' });
      pushLobby(l);
    }
  }

  function backToLobby(l) {
    l.endTimer = null;
    l.match = null;
    l.inputs = null;
    for (const p of l.players.values()) p.ready = false;
    pushLobby(l);
    pushList();
  }

  function stopMatch(l) {
    if (l.loop) { clearI(l.loop); l.loop = null; }
    if (l.endTimer) { clearT(l.endTimer); l.endTimer = null; }
    l.match = null;
    l.inputs = null;
  }

  // ── handlers ──
  const H = {
    list(socket, _raw, ack) {
      if (!lobbyOf(socket)) browsers.add(socket);
      const reply = () => ack({ ok: true, lobbies: listFor(socket), mine: (lobbyOf(socket) || {}).id || null });
      const pending = loadFriends(socket);
      if (!pending) return reply();
      return pending.then(reply);
    },
    create(socket, raw, ack) {
      if (lobbyOf(socket)) return ack({ ok: false, error: 'You are already in a lobby' });
      if (lobbies.size >= LIMITS.MAX_LOBBIES) return ack({ ok: false, error: 'Too many lobbies right now' });
      const r = raw || {};
      const code = newCode();
      if (!code) return ack({ ok: false, error: 'Try again' });
      const l = {
        id: nextLobby++,
        code,
        name: cleanName(r.name, (socket.data.username || 'Player') + "'s arena"),
        hostId: socket.data.userId,
        settings: cleanSettings(r.settings),
        players: new Map(),
        match: null, loop: null, inputs: null,
      };
      lobbies.set(l.id, l);
      codes.set(code, l.id);
      addPlayer(l, socket, r);
      pushLobby(l);
      pushList();
      ack({ ok: true, lobby: lobbyState(l) });
    },
    join(socket, raw, ack) {
      const r = raw || {};
      if (lobbyOf(socket)) return ack({ ok: false, error: 'You are already in a lobby' });
      // By room code (works for any lobby), or by id from your list (a
      // private one only if you can see it there).
      let l = null;
      if (r.code != null) {
        const id = codes.get(cleanCode(r.code));
        l = id != null ? lobbies.get(id) : null;
        if (!l) return ack({ ok: false, error: 'No lobby with that code' });
      } else {
        l = lobbies.get(Number(r.lobbyId));
        if (!l) return ack({ ok: false, error: 'That lobby is gone' });
        if (!visibleTo(l, socket)) return ack({ ok: false, error: 'That lobby is private — ask for its code' });
      }
      if (l.match) return ack({ ok: false, error: 'That match is already running' });
      if (l.players.size >= l.settings.max) return ack({ ok: false, error: 'That lobby is full' });
      addPlayer(l, socket, r);
      pushLobby(l);
      pushList();
      ack({ ok: true, lobby: lobbyState(l) });
    },
    leave(socket, _raw, ack) {
      const l = lobbyOf(socket);
      if (l) removePlayer(l, socket.data.userId, 'leave');
      ack({ ok: true });
    },
    update(socket, raw, ack) {
      const l = lobbyOf(socket);
      if (!l) return ack({ ok: false, error: 'Not in a lobby' });
      if (l.match) return ack({ ok: false, error: 'Match running' });
      const p = l.players.get(socket.data.userId);
      const r = raw || {};
      if (r.loadout !== undefined) {
        const ids = Array.isArray(r.loadout) ? r.loadout : [];
        if (!Logic.checkLoadout(ids).ok) return ack({ ok: false, error: Logic.checkLoadout(ids).error || 'Bad loadout' });
        const locked = socket.data.owned ? ShopLogic.firstLocked(ids, socket.data.owned) : null;
        if (locked) return ack({ ok: false, error: ShopLogic.lockedMessage(locked), locked });
        p.loadout = ids.slice();
      }
      if (r.look !== undefined) p.look = sanitizeLook(r.look);
      if (r.ready !== undefined) p.ready = r.ready === true;
      pushLobby(l);
      ack({ ok: true });
    },
    settings(socket, raw, ack) {
      const l = lobbyOf(socket);
      if (!l) return ack({ ok: false, error: 'Not in a lobby' });
      if (l.hostId !== socket.data.userId) return ack({ ok: false, error: 'Only the host can change settings' });
      if (l.match) return ack({ ok: false, error: 'Match running' });
      const r = raw || {};
      const next = cleanSettings(r.settings, l.settings);
      if (next.max < l.players.size) next.max = Math.min(12, l.players.size);
      if (next.mode === '1v1' && l.players.size > 2) return ack({ ok: false, error: 'Too many players for 1 vs 1' });
      l.settings = next;
      if (r.name !== undefined) l.name = cleanName(r.name, l.name);
      pushLobby(l);
      pushList();
      ack({ ok: true });
    },
    kick(socket, raw, ack) {
      const l = lobbyOf(socket);
      if (!l || l.hostId !== socket.data.userId) return ack({ ok: false, error: 'Only the host can kick' });
      const target = String((raw && raw.userId) || '');
      if (!l.players.has(target) || target === socket.data.userId) return ack({ ok: false, error: 'No such player' });
      removePlayer(l, target, 'kick');
      ack({ ok: true });
    },
    start(socket, _raw, ack) {
      const l = lobbyOf(socket);
      if (!l) return ack({ ok: false, error: 'Not in a lobby' });
      if (l.hostId !== socket.data.userId) return ack({ ok: false, error: 'Only the host can start' });
      if (l.match) return ack({ ok: false, error: 'Already running' });
      const fighters = Math.min(l.settings.max, l.players.size + l.settings.bots);
      if (fighters < 2) return ack({ ok: false, error: 'Need at least 2 fighters (add bots or wait for players)' });
      startMatch(l);
      ack({ ok: true });
    },
    resume(socket, _raw, ack) {
      // Back after a refresh / dropped connection: re-attach the socket and,
      // mid-match, hand the fighter back from the bot.
      const l = lobbyOf(socket);
      if (!l) return ack({ ok: false, error: 'Not in a lobby' });
      const p = l.players.get(socket.data.userId);
      p.socketId = socket.id;
      socket.join(room(l));
      if (l.match) {
        const f = Logic.fighterById(l.match, p.userId);
        if (f) { f.isBot = false; f.bot = null; }
      }
      pushLobby(l);
      ack({ ok: true, lobby: lobbyState(l), match: l.match ? l.startInfo : null });
    },
    input(socket, raw) {
      // Floor: a few dozen packets a second per socket; the rest are dropped.
      const t = now();
      const b = inputBudget.get(socket.id) || { t, n: 0 };
      if (t - b.t >= 1000) { b.t = t; b.n = 0; }
      if (++b.n > LIMITS.INPUT_PER_SEC) { inputBudget.set(socket.id, b); return; }
      inputBudget.set(socket.id, b);
      const l = lobbyOf(socket);
      if (!l || !l.match) return;
      const inp = cleanInput(raw);
      inp.at = t;
      const prev = l.inputs.get(socket.data.userId);
      // Taps and casts accumulate until the next tick uses them.
      if (prev) { inp.jt = inp.jt || prev.jt; inp.pt = inp.pt || prev.pt; if (!inp.cast) inp.cast = prev.cast; }
      l.inputs.set(socket.data.userId, inp);
    },
  };

  function disconnected(socket) {
    if (socket.data) socket.data.gone = true;   // a create / join still waiting on the shop must not land
    inputBudget.delete(socket.id);
    browsers.delete(socket);
    const l = lobbyOf(socket);
    if (!l) return;
    const p = l.players.get(socket.data.userId);
    if (!p || p.socketId !== socket.id) return;   // an older tab
    if (l.match) {
      // Keep the seat for the rest of the match; a bot plays it meanwhile.
      p.socketId = null;
      const f = Logic.fighterById(l.match, p.userId);
      if (f) f.isBot = true;
      pushLobby(l);
    } else removePlayer(l, p.userId, 'disconnect');
  }

  function register(socket) {
    const wrap = (name, fn) => (raw, ack) => {
      const reply = typeof ack === 'function' ? ack : () => {};
      try {
        const r = fn(socket, raw, reply);
        if (r && typeof r.catch === 'function') r.catch((e) => { log('[arena] ' + name + ' failed', e); reply({ ok: false, error: 'Server error' }); });
      } catch (e) { log('[arena] ' + name + ' failed', e); reply({ ok: false, error: 'Server error' }); }
    };
    socket.on('arena:list', wrap('list', H.list));
    // Joining or changing your kit first loads which powers you own (the shop).
    // (If the socket left while the lookup ran, nothing happens: no ghost lobby or seat.)
    const owned = (fn) => (s, r, a) => withOwned(s, () => (s.data.gone ? a({ ok: false, error: 'Disconnected' }) : fn(s, r, a)));
    socket.on('arena:create', wrap('create', owned(H.create)));
    socket.on('arena:join', wrap('join', owned(H.join)));
    socket.on('arena:leave', wrap('leave', H.leave));
    // Only a kit change needs the lookup (ready / look toggles don't wait on the database).
    const updateOwned = owned(H.update);
    socket.on('arena:update', wrap('update', (s, r, a) => (r && r.loadout !== undefined ? updateOwned(s, r, a) : H.update(s, r, a))));
    socket.on('arena:settings', wrap('settings', H.settings));
    socket.on('arena:kick', wrap('kick', H.kick));
    socket.on('arena:start', wrap('start', H.start));
    socket.on('arena:resume', wrap('resume', H.resume));
    socket.on('arena:input', (raw) => { try { H.input(socket, raw); } catch (e) { log('[arena] input failed', e); } });
    socket.on('disconnect', () => { try { disconnected(socket); } catch (e) { log('[arena] disconnect failed', e); } });
  }

  function attach(namespace) { nsp = namespace; }

  function endAll() {
    let n = 0;
    for (const l of [...lobbies.values()]) { if (l.match) n++; closeLobby(l); }
    return n;
  }

  return { attach, register, endAll, _lobbies: lobbies, _userLobby: userLobby, _codes: codes, LIMITS, cleanInput, cleanSettings, packMatch };
}

module.exports = { create, LIMITS, DEFAULT_SETTINGS, CODE_CHARS };
