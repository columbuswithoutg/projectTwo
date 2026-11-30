/************************************************
 * Arena points + power shop (docs/ARENA-DESIGN.md step 8):
 * js/arena-shop-logic.js (rules), server/arena-shop.js (balance, atomic buy,
 * owned set) with fake models, and the online-lobby ownership check in
 * server/arena.js.
 * Run: npm test  (node --test)
 ************************************************/
const test = require('node:test');
const assert = require('node:assert/strict');
const EventEmitter = require('events');
const Shop = require('../js/arena-shop-logic');
const ArenaShop = require('../server/arena-shop');
const Arena = require('../server/arena');
const L = require('../js/arena-logic');

test('shop rules: 10 points per title, price = kit cost × 5, starters fill a 12-point kit, admin config is clamped', () => {
  const cfg = Shop.config();
  assert.deepEqual([cfg.pointsPerTitle, cfg.priceMul], [10, 5]);
  assert.equal(Shop.priceOf('hulk_rage'), L.ABILITY_BY_ID.hulk_rage.cost * 5);
  assert.equal(Shop.priceOf('nope'), null);
  assert.equal(Shop.earned(7), 70);
  assert.equal(Shop.balance(7, 50), 20);
  assert.equal(Shop.balance(2, 50), 0, 'never negative');
  // Starter set: all real, active ones fit the slots, total ≤ budget.
  const st = cfg.starters;
  assert.equal(st.length, 6);
  assert.equal(L.checkLoadout(st.filter((id) => id !== 'wolvie_heal').slice(0, 4).concat('wolvie_heal')).ok, true);
  assert.ok(st.reduce((s, id) => s + L.ABILITY_BY_ID[id].cost, 0) <= L.BUDGET + 1);
  // Owned = starters + bought (unknown ids ignored).
  const owned = Shop.ownedSet(['hulk_rage', 'bogus']);
  assert.ok(owned.has('hulk_rage') && owned.has('spidey_web') && !owned.has('bogus') && !owned.has('thor_mjolnir'));
  // canBuy: starters / owned refused, short balance tells you how many titles to watch.
  assert.equal(Shop.canBuy('spidey_web', { titles: 50 }).ok, false);
  assert.equal(Shop.canBuy('hulk_rage', { titles: 50, bought: ['hulk_rage'] }).error, 'You already have it');
  const short = Shop.canBuy('thor_mjolnir', { titles: 1, spent: 0 });   // 30 needed, 10 earned
  assert.equal(short.ok, false);
  assert.equal(short.error, 'Watch 2 more titles to unlock it');
  assert.deepEqual(Shop.canBuy('thor_mjolnir', { titles: 3, spent: 0 }), { ok: true, price: 30 });
  // Admin config: clamped / unknown starters dropped.
  const c2 = Shop.config({ pointsPerTitle: 999, priceMul: 0, starters: ['hulk_rage', 'x', 'hulk_rage'] });
  assert.deepEqual([c2.pointsPerTitle, c2.priceMul, c2.starters], [10, 5, ['hulk_rage']]);
  assert.equal(Shop.config({ pointsPerTitle: 20 }).pointsPerTitle, 20);
  // Lobby helpers.
  assert.equal(Shop.firstLocked(['spidey_web', 'hulk_rage'], Shop.ownedSet([])), 'hulk_rage');
  assert.match(Shop.lockedMessage('hulk_rage'), /Hulk: Rage/);
});

// Fake models: enough of Mongoose for server/arena-shop.js.
function fakeModels(users, arenaCfg) {
  const lean = (v) => ({ lean: async () => (v ? JSON.parse(JSON.stringify(v)) : v) });
  const User = {
    findById: (id) => lean(users[id]),
    async updateOne(filter, update) {
      const u = users[filter._id];
      if (!u) return { modifiedCount: 0 };
      const owned = (u.arena && u.arena.owned) || [];
      if (owned.includes(filter['arena.owned'].$ne)) return { modifiedCount: 0 };
      // Evaluate the $expr the module builds: titles × pointsPerTitle − spent ≥ price.
      const [lhs, price] = filter.$expr.$gte;
      const ppt = lhs.$subtract[0].$multiply[1];
      const have = (u.watchedProjects || []).length * ppt - ((u.arena && u.arena.spent) || 0);
      if (have < price) return { modifiedCount: 0 };
      u.arena = u.arena || { owned: [], spent: 0 };
      u.arena.owned.push(update.$addToSet['arena.owned']);
      u.arena.spent = (u.arena.spent || 0) + update.$inc['arena.spent'];
      return { modifiedCount: 1 };
    },
  };
  const AdminConfig = { findOne: () => lean(arenaCfg ? { arena: arenaCfg } : null) };
  return { User, AdminConfig };
}
const titles = (n) => Array.from({ length: n }, (_, i) => ({ projectId: 'p' + i }));

test('server shop: balance from titles watched (old watches count), buy is checked and spends once, owned set for lobbies', async () => {
  const users = { a: { watchedProjects: titles(8) }, b: { watchedProjects: titles(1), arena: { owned: [], spent: 0 } } };
  const s = ArenaShop.create(fakeModels(users));
  let r = await s.shop('a');
  assert.equal(r.shop.points, 80, '8 titles watched before the shop existed = 80');
  assert.equal(r.shop.prices.thor_mjolnir, 30);
  assert.ok(r.shop.owned.includes('spidey_web') && !r.shop.owned.includes('thor_mjolnir'));
  // Buy Thor (30): 50 left; buying again is refused; a starter can't be bought.
  r = await s.buy('a', 'thor_mjolnir');
  assert.equal(r.ok, true);
  assert.equal(r.shop.points, 50);
  assert.ok(r.shop.owned.includes('thor_mjolnir'));
  assert.equal(users.a.arena.spent, 30);
  r = await s.buy('a', 'thor_mjolnir');
  assert.equal(r.ok, false);
  assert.equal(r.error, 'You already have it');
  assert.equal((await s.buy('a', 'spidey_web')).ok, false);
  assert.equal((await s.buy('a', 'nope')).error, 'Unknown power');
  // Not enough points: refused with how many titles to watch, nothing spent.
  r = await s.buy('b', 'hulk_rage');   // 25 needed, 10 earned
  assert.equal(r.ok, false);
  assert.equal(r.error, 'Watch 2 more titles to unlock it');
  assert.equal(users.b.arena.spent, 0);
  // Two buys racing with points for only one: exactly one goes through.
  users.c = { watchedProjects: titles(3) };   // 30 points
  const [x, y] = await Promise.all([s.buy('c', 'thor_mjolnir'), s.buy('c', 'wanda_hex')]);
  assert.equal([x, y].filter((q) => q.ok).length, 1, 'only one of two 30-point buys');
  assert.equal(users.c.arena.spent, 30);
  // Owned set for lobbies.
  const owned = await s.ownedPowers('a');
  assert.ok(owned.has('thor_mjolnir') && owned.has('dd_club') && !owned.has('hulk_rage'));
  // Admin config applies: 20 per title, ×2 prices, Hulk as the only starter.
  const s2 = ArenaShop.create(fakeModels({ d: { watchedProjects: titles(2) } }, { pointsPerTitle: 20, priceMul: 2, starters: ['hulk_rage'] }));
  r = await s2.shop('d');
  assert.equal(r.shop.points, 40);
  assert.equal(r.shop.prices.thor_mjolnir, 12);
  assert.deepEqual(r.shop.starters, ['hulk_rage']);
  assert.equal((await s.shop('nobody')).ok, false);
});

test('online lobbies only take powers you own: unowned ones are dropped on join, refused on update', async () => {
  const owns = { u1: new Set(['spidey_web', 'dd_club', 'wolvie_heal']), u2: new Set(['spidey_web', 'hulk_rage']) };
  const arena = Arena.create({ setInterval: () => 1, clearInterval: () => {}, setTimeout: () => 1, clearTimeout: () => {}, log: () => {}, ownedPowers: (uid) => owns[uid] });
  arena.attach({ sockets: new Map(), to: () => ({ emit() {} }) });
  let n = 0;
  const sock = (uid) => { const s = new EventEmitter(); s.id = 's' + n++; s.data = { userId: uid, username: uid }; s.join = () => {}; s.leave = () => {}; s.emit = () => true; arena.register(s); return s; };
  const call = (s, ev, payload) => new Promise((res) => s.listeners(ev)[0](payload, res));
  const a = sock('u1');
  let r = await call(a, 'arena:create', { loadout: ['spidey_web', 'hulk_rage'], settings: {} });
  assert.equal(r.ok, true);
  const me = r.lobby.players.find((p) => p.userId === 'u1');
  assert.deepEqual(me.loadout, ['spidey_web'], 'the unowned Hulk was dropped');
  r = await call(a, 'arena:update', { loadout: ['dd_club', 'thor_mjolnir'] });
  assert.equal(r.ok, false);
  assert.match(r.error, /You don't own Thor: Mjolnir/);
  r = await call(a, 'arena:update', { loadout: ['dd_club', 'wolvie_heal'] });
  assert.equal(r.ok, true);
  // Someone who owns Hulk can bring it.
  const b = sock('u2');
  r = await call(b, 'arena:join', { code: arena._lobbies.values().next().value.code, loadout: ['hulk_rage'] });
  assert.equal(r.ok, true);
  assert.deepEqual(r.lobby.players.find((p) => p.userId === 'u2').loadout, ['hulk_rage']);
});

test('closing the tab while the owned-powers lookup runs leaves no ghost lobby; ready toggles skip the lookup', async () => {
  const pending = [];
  let lookups = 0;
  const arena = Arena.create({ setInterval: () => 1, clearInterval: () => {}, setTimeout: () => 1, clearTimeout: () => {}, log: () => {},
    ownedPowers: () => { lookups++; return new Promise((res) => pending.push(() => res(new Set(['spidey_web'])))); } });
  arena.attach({ sockets: new Map(), to: () => ({ emit() {} }) });
  let n = 0;
  const sock = (uid) => { const s = new EventEmitter(); s.id = 's' + n++; s.data = { userId: uid, username: uid }; s.join = () => {}; s.leave = () => {}; s.emit = () => true; arena.register(s); return s; };
  const a = sock('u1');
  let ack = null;
  a.listeners('arena:create')[0]({ settings: {} }, (r) => { ack = r; });
  a.listeners('disconnect')[0]();          // the tab closed before the database answered
  pending.shift()();
  await new Promise((r) => setImmediate(r));
  assert.equal(ack.ok, false);
  assert.equal(arena._lobbies.size, 0, 'no ghost lobby');
  // A new tab can make one at once.
  const b = sock('u1');
  const p = new Promise((res) => b.listeners('arena:create')[0]({ settings: {} }, res));
  pending.shift()();
  assert.equal((await p).ok, true);
  // Ready doesn't wait on the database; a kit change does.
  const before = lookups;
  const r = await new Promise((res) => b.listeners('arena:update')[0]({ ready: true }, res));
  assert.equal(r.ok, true);
  assert.equal(lookups, before, 'no lookup for ready');
});
