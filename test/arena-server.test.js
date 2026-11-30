/************************************************
 * server/arena.js — online lobbies and server-run matches, driven through
 * the socket handlers with a fake namespace, fake sockets and a hand-run
 * clock (no network, no Mongo): create / browse / join / ready / settings /
 * kick / start → inputs move a fighter → snapshots → a drop turns into a bot
 * and comes back on resume → the end → everyone back in the lobby.
 * Run: npm test  (node --test)
 ************************************************/
const test = require('node:test');
const assert = require('node:assert/strict');
const EventEmitter = require('events');
const Arena = require('../server/arena');
const L = require('../js/arena-logic');

// ---- fakes ----
function fakeWorld(extra) {
  let t = 1000;
  const intervals = new Map();
  const timeouts = new Map();
  let id = 1;
  const rooms = new Map();   // room → Set(socket)
  const sockets = new Map(); // id → socket
  const nsp = {
    sockets,
    to(room) { return { emit(ev, payload) { for (const s of rooms.get(room) || []) s.got(ev, payload); } }; },
  };
  class Sock extends EventEmitter {
    constructor(userId, username) {
      super();
      this.id = 'sock' + id++;
      this.data = { userId, username };
      this.rooms = new Set();
      this.inbox = [];
      sockets.set(this.id, this);
    }
    join(r) { this.rooms.add(r); if (!rooms.has(r)) rooms.set(r, new Set()); rooms.get(r).add(this); }
    leave(r) { this.rooms.delete(r); if (rooms.has(r)) rooms.get(r).delete(this); }
    got(ev, payload) { this.inbox.push({ ev, payload }); }
    emit(ev, payload) { this.got(ev, payload); return true; }
    call(ev, payload) { let res; this.listeners(ev)[0](payload, (r) => { res = r; }); return res; }
    last(ev) { for (let i = this.inbox.length - 1; i >= 0; i--) if (this.inbox[i].ev === ev) return this.inbox[i].payload; return null; }
    count(ev) { return this.inbox.filter((m) => m.ev === ev).length; }
    drop() { for (const r of [...this.rooms]) this.leave(r); sockets.delete(this.id); this.listeners('disconnect')[0](); }
  }
  const arena = Arena.create({
    now: () => t,
    setInterval: (fn, ms) => { const k = id++; intervals.set(k, { fn, ms }); return k; },
    clearInterval: (k) => intervals.delete(k),
    setTimeout: (fn, ms) => { const k = id++; timeouts.set(k, { fn, at: t + ms }); return k; },
    clearTimeout: (k) => timeouts.delete(k),
    log: () => {},
    ...(extra || {}),
  });
  arena.attach(nsp);
  function connect(userId, username) { const s = new Sock(userId, username); arena.register(s); return s; }
  // Advance the clock: run interval ticks (one per TICK_MS) and due timeouts.
  function advance(ms) {
    const step = Arena.LIMITS.TICK_MS;
    for (let done = 0; done < ms; done += step) {
      t += step;
      for (const it of [...intervals.values()]) it.fn();
      for (const [k, to] of [...timeouts]) if (to.at <= t) { timeouts.delete(k); to.fn(); }
    }
  }
  return { arena, connect, advance, intervals, now: () => t };
}

test('create → listed; join; full and running lobbies turn joiners away; one lobby per user', () => {
  const w = fakeWorld();
  const host = w.connect('u1', 'Ana');
  const b = w.connect('u2', 'Ben');
  const c = w.connect('u3', 'Cy');
  assert.equal(b.call('arena:list').lobbies.length, 0);
  const r = host.call('arena:create', { name: '  Friday <b>fights</b> ', settings: { mode: 'ffa', max: 2, bots: 0 }, loadout: ['dd_radar'] });
  assert.equal(r.ok, true);
  assert.equal(r.lobby.name, 'Friday bfights/b', 'tags stripped');
  assert.equal(b.last('arena:lobbies').length, 1, 'browsers got the new list');
  assert.equal(host.call('arena:create', {}).ok, false, 'one lobby per user');
  assert.equal(b.call('arena:join', { lobbyId: r.lobby.id, loadout: ['thor_mjolnir', 'wanda_hex', 'dd_radar'] }).ok, true);
  const st = host.last('arena:lobby');
  assert.equal(st.players.length, 2);
  assert.deepEqual(st.players[1].loadout, [], 'an over-budget loadout is dropped');
  const full = c.call('arena:join', { lobbyId: r.lobby.id });
  assert.equal(full.ok, false);
  assert.match(full.error, /full/);
});

test('ready, loadout updates, host-only settings and kick; 1v1 caps at 2', () => {
  const w = fakeWorld();
  const host = w.connect('u1', 'Ana');
  const b = w.connect('u2', 'Ben');
  const { lobby } = host.call('arena:create', { settings: { max: 6 } });
  b.call('arena:join', { lobbyId: lobby.id });
  assert.equal(b.call('arena:update', { ready: true, loadout: ['spidey_web', 'cap_shield'] }).ok, true);
  assert.equal(b.call('arena:update', { loadout: ['thor_mjolnir', 'wanda_hex', 'spidey_web'] }).ok, false, 'over budget (14 > 12) refused');
  let st = host.last('arena:lobby');
  assert.equal(st.players[1].ready, true);
  assert.deepEqual(st.players[1].loadout, ['spidey_web', 'cap_shield']);
  assert.equal(b.call('arena:settings', { settings: { stocks: 5 } }).ok, false, 'not the host');
  assert.equal(host.call('arena:settings', { settings: { mode: '1v1', stocks: 9, bots: 40 } }).ok, true);
  st = host.last('arena:lobby');
  assert.deepEqual([st.settings.mode, st.settings.max, st.settings.stocks, st.settings.bots], ['1v1', 2, 5, 11], 'clamped');
  assert.equal(b.call('arena:kick', { userId: 'u1' }).ok, false, 'only the host kicks');
  assert.equal(host.call('arena:kick', { userId: 'u2' }).ok, true);
  assert.ok(b.last('arena:kicked'));
  assert.equal(host.last('arena:lobby').players.length, 1);
});

test('host leaving passes the lobby on; the last one out closes it', () => {
  const w = fakeWorld();
  const host = w.connect('u1', 'Ana');
  const b = w.connect('u2', 'Ben');
  const { lobby } = host.call('arena:create', {});
  b.call('arena:join', { lobbyId: lobby.id });
  host.call('arena:leave');
  assert.equal(b.last('arena:lobby').hostId, 'u2');
  b.call('arena:leave');
  assert.equal(w.arena._lobbies.size, 0);
});

test('a match: start needs 2 fighters, inputs move my fighter, snapshots stream, a drop becomes a bot and resume takes it back', () => {
  const w = fakeWorld();
  const host = w.connect('u1', 'Ana');
  const { lobby } = host.call('arena:create', { settings: { bots: 0, max: 4 } });
  assert.equal(host.call('arena:start').ok, false, 'alone, no bots');
  const b = w.connect('u2', 'Ben');
  b.call('arena:join', { lobbyId: lobby.id, loadout: ['spidey_web'] });
  assert.equal(b.call('arena:start').ok, false, 'only the host starts');
  assert.equal(host.call('arena:start').ok, true);
  const info = b.last('arena:match');
  assert.equal(info.players.length, 2);
  assert.equal(w.connect('u3', 'Cy').call('arena:join', { lobbyId: lobby.id }).ok, false, 'running: no joiners');

  w.advance(500);
  assert.ok(host.count('arena:snap') >= 14, 'about 30 snapshots a second: ' + host.count('arena:snap'));
  const m = w.arena._lobbies.get(lobby.id).match;
  const me = L.fighterById(m, 'u1');
  const x0 = me.x;
  for (let i = 0; i < 20; i++) { host.call('arena:input', { mx: 1, my: 0, jump: false, punch: false }); w.advance(34); }
  assert.ok(me.x > x0 + 2, 'moved right: ' + (me.x - x0).toFixed(2));
  // A client that stops sending stops moving (held controls expire).
  host.call('arena:input', { mx: 1 });
  w.advance(400);
  const xs = me.x;
  w.advance(300);
  assert.ok(Math.abs(me.x - xs) < 0.05, 'stopped after the input went stale: ' + (me.x - xs).toFixed(3));
  // A tap between packets still jumps.
  me.onGround = true; me.vy = 0;
  host.call('arena:input', { mx: 0, jt: true });
  w.advance(34);
  assert.ok(me.vy > 0 || me.y > 0, 'tap jumped');
  // A cast rides along once.
  const ben = L.fighterById(m, 'u2');
  b.call('arena:input', { cast: { id: 'spidey_web', ax: 1, ay: 0 } });
  w.advance(20);
  assert.ok(ben.cds.spidey_web > 0, 'web fired');
  // Junk input is cleaned, not trusted.
  b.call('arena:input', { mx: 99, cast: { id: 'nope' }, punch: 'yes' });
  const clean = w.arena.cleanInput({ mx: 99, cast: { id: 'nope' }, punch: 'yes' });
  assert.deepEqual([clean.mx, clean.cast, clean.punch], [1, undefined, false]);
  // Iron Fist's charge start passes through as just { id, charge }.
  assert.deepEqual(w.arena.cleanInput({ cast: { id: 'ironfist_chi', charge: true, ax: 5 } }).cast, { id: 'ironfist_chi', charge: true });
  // Snapshots carry Storm's pending lightning, Iceman's ledges and frozen fighters.
  const pm = L.createMatch({ seed: 1, players: [{ id: 's', loadout: ['storm_weather', 'iceman_ice'] }, { id: 'v' }] });
  L.step(pm, { s: { cast: { id: 'storm_weather', ax: 3, ay: 0 } } }, L.C.DT);
  pm.fighters[0].cds = {};
  L.step(pm, { s: { cast: { id: 'iceman_ice', alt: true } } }, L.C.DT);
  pm.fighters[1].frozenT = 0.5;
  const pk = w.arena.packMatch(pm);
  assert.equal(pk.strikes.length, 1);
  assert.equal(pk.ice.length, 1);
  assert.equal(pk.fighters[1].frozenT, 0.5);
  // …and Mysterio's fog, Thanos' gauntlet charge and the glider.
  pm.fogs.push({ id: 99, owner: 's', x: 5, y: 2, r: 2.6, life: 3 });
  pm.fighters[0].snapM = 0.25; pm.fighters[0].glider = true;
  const pk2 = w.arena.packMatch(pm);
  assert.equal(pk2.fogs.length, 1);
  assert.deepEqual([pk2.fighters[0].snapM, pk2.fighters[0].glider], [0.25, true]);
  // Drop → bot; resume → back.
  b.drop();
  assert.equal(ben.isBot, true);
  const b2 = w.connect('u2', 'Ben');
  const res = b2.call('arena:resume');
  assert.equal(res.ok, true);
  assert.ok(res.match, 'match info for the returning player');
  assert.equal(ben.isBot, false);
  // Snapshots carry what the client needs.
  w.advance(40);
  const snap = b2.last('arena:snap');
  assert.ok(snap && snap.fighters.length === 2 && 'bulb' in snap && Array.isArray(snap.events));
  assert.ok(JSON.stringify(snap).length < 12000, 'compact: ' + JSON.stringify(snap).length);
});

test('bots fill the empty seats; the match ends, everyone is back in the lobby with ready reset', () => {
  const w = fakeWorld();
  const host = w.connect('u1', 'Ana');
  const { lobby } = host.call('arena:create', { settings: { bots: 3, max: 4, stocks: 1 } });
  host.call('arena:update', { ready: true });
  host.call('arena:start');
  const l = w.arena._lobbies.get(lobby.id);
  assert.equal(l.match.fighters.length, 4, 'host + 3 bots');
  // Hand the host's seat to a bot too so the match finishes on its own.
  L.fighterById(l.match, 'u1').isBot = true;
  for (let i = 0; i < 400 && l.match && !l.match.ended; i++) w.advance(1000);
  assert.ok(host.last('arena:end'), 'end sent');
  w.advance(Arena.LIMITS.END_PAUSE_MS + 100);
  assert.equal(l.match, null, 'back in the lobby');
  assert.equal(host.last('arena:lobby').players[0].ready, false);
  assert.equal(w.intervals.size, 0, 'no loop left running');
});

test('leaving mid-match hands the fighter to a bot; disconnect outside a match leaves the lobby; input flood is capped', () => {
  const w = fakeWorld();
  const host = w.connect('u1', 'Ana');
  const b = w.connect('u2', 'Ben');
  const { lobby } = host.call('arena:create', { settings: { bots: 0 } });
  b.call('arena:join', { lobbyId: lobby.id });
  host.call('arena:start');
  const l = w.arena._lobbies.get(lobby.id);
  b.call('arena:leave');
  assert.equal(L.fighterById(l.match, 'u2').isBot, true);
  assert.equal(l.players.size, 1);
  // Flood: only INPUT_PER_SEC a second get through.
  let applied = 0;
  for (let i = 0; i < 200; i++) {
    const mx = (i + 1) / 1000;   // every packet different, so a stored one is identifiable
    host.call('arena:input', { mx });
    if (l.inputs.get('u1') && l.inputs.get('u1').mx === mx) applied++;
  }
  assert.ok(applied <= Arena.LIMITS.INPUT_PER_SEC + 1, 'capped: ' + applied);
  const c = w.connect('u3', 'Cy');
  const l2 = c.call('arena:create', {}).lobby;
  c.drop();
  assert.equal(w.arena._lobbies.has(l2.id), false, 'lobby closed when its only player disconnects');
});

test('room codes join any lobby; private lobbies are listed only for friends of someone in them', async () => {
  // Friendships: Ana ↔ Ben. Cy knows nobody.
  const FR = { u1: ['u2'], u2: ['u1'], u3: [] };
  const w = fakeWorld({ friendIds: (id) => Promise.resolve(new Set([id, ...(FR[id] || [])])) });
  const ana = w.connect('u1', 'Ana');
  const ben = w.connect('u2', 'Ben');
  const cy = w.connect('u3', 'Cy');
  const listOf = (s) => new Promise((res) => s.listeners('arena:list')[0]({}, res));
  await listOf(ben); await listOf(cy);
  const pub = ana.call('arena:create', { name: 'Open', settings: { private: false } });
  assert.match(pub.lobby.code, /^[A-HJ-NP-Z2-9]{6}$/, 'a readable 6-character code: ' + pub.lobby.code);
  // Cy hosts a private lobby; Ben can't see it, nor join it by id.
  const dan = w.connect('u4', 'Dan');
  await listOf(dan);
  const priv = dan.call('arena:create', { name: 'Secret', settings: { private: true } });
  let benList = (await listOf(ben)).lobbies.map((l) => l.name);
  assert.deepEqual(benList.sort(), ['Open']);
  assert.match(ben.call('arena:join', { lobbyId: priv.lobby.id }).error, /private/);
  // …but anyone can join it with the code (any case, spaces ignored).
  const code = priv.lobby.code;
  assert.equal(cy.call('arena:join', { code: ' ' + code.toLowerCase().slice(0, 3) + ' ' + code.slice(3) }).ok, true);
  assert.equal(w.connect('u5', 'Eve').call('arena:join', { code: 'ZZZZZZ' }).ok, false, 'unknown code');
  // A friend's private lobby shows up: Ana leaves 'Open' and hosts a private one.
  ana.call('arena:leave');
  const anaPriv = ana.call('arena:create', { name: 'Ana only', settings: { private: true } });
  ben.data.friendsAt = 0;   // force a fresh friends lookup
  const seen = (await listOf(ben)).lobbies;
  const row = seen.find((l) => l.id === anaPriv.lobby.id);
  assert.ok(row && row.private, 'Ben sees his friend Ana’s private lobby');
  assert.deepEqual(row.friends, ['Ana']);
  assert.ok(!(await listOf(w.connect('u6', 'Fay'))).lobbies.some((l) => l.id === anaPriv.lobby.id), 'strangers do not');
  assert.equal(ben.call('arena:join', { lobbyId: anaPriv.lobby.id }).ok, true, 'and Ben can join it from his list');
  // Codes are freed when a lobby closes.
  const before = w.arena._codes.size;
  ana.call('arena:leave'); ben.call('arena:leave');
  assert.equal(w.arena._codes.size, before - 1);
  // The host can flip a lobby private / public.
  const g = w.connect('u7', 'Gil');
  const gl = g.call('arena:create', { settings: { private: false } });
  g.call('arena:settings', { settings: { private: true } });
  assert.equal(g.last('arena:lobby').settings.private, true);
  assert.ok(gl.lobby.code);
});

test('rooms: the host picks Classic / Avengers Tower / Sanctum / Random; the match and the start message carry the room', () => {
  const w = fakeWorld();
  const host = w.connect('u1', 'Ana');
  const { lobby } = host.call('arena:create', { settings: { bots: 1, max: 4, room: 'tower' } });
  assert.equal(lobby.settings.room, 'tower');
  assert.equal(w.arena.cleanSettings({ room: 'moon' }).room, 'classic', 'unknown → Classic');
  assert.equal(host.call('arena:settings', { settings: { room: 'sanctum' } }).ok, true);
  assert.equal(host.call('arena:start').ok, true);
  assert.equal(host.last('arena:match').room, 'sanctum');
  assert.equal(w.arena._lobbies.get(lobby.id).match.roomId, 'sanctum');
  // Random picks one of the real rooms.
  const w2 = fakeWorld();
  const h2 = w2.connect('u9', 'Rae');
  h2.call('arena:create', { settings: { bots: 1, room: 'random' } });
  h2.call('arena:start');
  assert.ok(L.ROOM_IDS.includes(h2.last('arena:match').room));
});
