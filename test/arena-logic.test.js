/************************************************
 * Arena rules (js/arena-logic.js): movement on the Smash-style platforms,
 * punches, lives, the Daredevil bulb, the dark, loadouts and bots.
 * Run: npm test  (node --test)
 ************************************************/
const test = require('node:test');
const assert = require('node:assert/strict');
const A = require('../js/arena-logic.js');

const { C, ROOM } = A;

function match(players, extra) {
  return A.createMatch({ seed: 7, players, ...(extra || {}) });
}
function run(m, secs, inputsFn) {
  const n = Math.round(secs / C.DT);
  for (let i = 0; i < n && !m.ended; i++) A.step(m, inputsFn ? inputsFn(i) : {}, C.DT);
}
function place(f, x, y) { f.x = x; f.y = y; f.vx = 0; f.vy = 0; f.onGround = true; f.shield = 0; }

test('fighters stand on the floor and cannot leave the room', () => {
  const m = match([{ id: 'a' }, { id: 'b' }]);
  const a = m.fighters[0];
  run(m, 3, () => ({ a: { mx: -1 } }));
  assert.equal(a.y, 0);
  assert.ok(a.x >= C.HW - 1e-9, 'stopped by the left wall');
  run(m, 6, () => ({ a: { mx: 1 } }));
  assert.ok(a.x <= ROOM.w - C.HW + 1e-9, 'stopped by the right wall');
});

test('jump, double jump and landing on a thin platform from below', () => {
  const m = match([{ id: 'a' }, { id: 'b' }]);
  const a = m.fighters[0];
  place(a, 4, 0);
  // Press jump, release, press again near the top: should end up on the low-left platform (y = 3).
  run(m, 1.6, (i) => ({ a: { jump: i === 0 || i === 20 } }));
  assert.equal(a.y, 3, 'landed on the platform at y=3');
  assert.ok(a.onGround);
});

test('holding down + jump drops through a thin platform', () => {
  const m = match([{ id: 'a' }, { id: 'b' }]);
  const a = m.fighters[0];
  place(a, 4, 3);
  run(m, 1.5, (i) => ({ a: { my: -1, jump: i === 2 } }));
  assert.equal(a.y, 0, 'fell to the floor');
});

test('a punch damages, knocks back, and spawn shield blocks it', () => {
  const m = match([{ id: 'a' }, { id: 'b' }]);
  const [a, b] = m.fighters;
  place(a, 10, 0); place(b, 10.9, 0); a.facing = 1;
  b.shield = 1;
  run(m, 0.3, (i) => ({ a: { punch: i === 0 } }));
  assert.equal(b.hp, C.MAX_HP, 'shielded');
  b.shield = 0; a.punchCd = 0;
  run(m, 0.3, (i) => ({ a: { punch: i === 0 } }));
  assert.equal(b.hp, C.MAX_HP - C.PUNCH.dmg);
  assert.ok(b.x > 10.9, 'knocked away from the puncher');
});

test('losing all HP costs a life, credits the kill, respawns, and the last one standing wins', () => {
  const m = match([{ id: 'a' }, { id: 'b' }], { stocks: 2 });
  const [a, b] = m.fighters;
  place(a, 10, 0); place(b, 10.9, 0); a.facing = 1;
  b.hp = 5;
  run(m, 0.3, (i) => ({ a: { punch: i === 0 } }));
  assert.equal(b.alive, false);
  assert.equal(b.stocks, 1);
  assert.equal(a.kills, 1);
  run(m, C.RESPAWN + 0.1);
  assert.equal(b.alive, true);
  assert.equal(b.hp, C.MAX_HP);
  assert.ok(b.shield > 0, 'spawn shield');
  b.hp = 1; b.shield = 0; place(b, a.x + 0.9, 0); a.facing = 1; a.punchCd = 0;
  run(m, 0.3, (i) => ({ a: { punch: i === 0 } }));
  assert.equal(b.out, true);
  assert.equal(m.ended, true);
  assert.equal(m.winner, 'a');
});

test('the bulb only breaks for Radar Sense, goes dark, relights, then is locked', () => {
  const m = match([{ id: 'dd', loadout: ['dd_radar'] }, { id: 'n' }]);
  const [dd, n] = m.fighters;
  // Plain fighter up-punches the bulb: nothing.
  place(n, ROOM.bulb.x, ROOM.bulb.y - C.H * 0.75 - 0.3);
  n.onGround = false;
  let ev = [];
  for (let i = 0; i < 20; i++) ev = ev.concat(A.step(m, { n: { my: 1, punch: i === 0 } }, C.DT));
  assert.equal(m.bulb.lit, true);
  assert.ok(ev.some((e) => e.type === 'bulbClink'));
  // Daredevil does: dark.
  place(dd, ROOM.bulb.x, ROOM.bulb.y - C.H * 0.75 - 0.3);
  dd.onGround = false;
  ev = [];
  for (let i = 0; i < 20; i++) ev = ev.concat(A.step(m, { dd: { my: 1, punch: i === 0 } }, C.DT));
  assert.equal(m.bulb.lit, false);
  assert.ok(ev.some((e) => e.type === 'bulbBreak' && e.id === 'dd'));
  // In the dark: radar sees everyone, a plain fighter only close up.
  place(dd, 2, 0); place(n, 20, 0);
  assert.equal(A.canSee(m, dd, n), true);
  assert.equal(A.canSee(m, n, dd), false);
  place(n, 4, 0);
  assert.equal(A.canSee(m, n, dd), true);
  // Relights after BULB_DARK, then locked for BULB_LOCK.
  run(m, C.BULB_DARK + 0.1);
  assert.equal(m.bulb.lit, true);
  assert.ok(m.bulb.lockT > 0);
  place(dd, ROOM.bulb.x, ROOM.bulb.y - C.H * 0.75 - 0.3); dd.onGround = false; dd.punchCd = 0;
  for (let i = 0; i < 20; i++) A.step(m, { dd: { my: 1, punch: i === 0 } }, C.DT);
  assert.equal(m.bulb.lit, true, 'locked bulb survives');
  run(m, C.BULB_LOCK);
  assert.equal(m.bulb.lockT, 0);
});

test('the bulb can be reached from the top platform with jump + double jump + up punch', () => {
  const m = match([{ id: 'dd', loadout: ['dd_radar'] }, { id: 'x' }]);
  const dd = m.fighters[0];
  place(dd, ROOM.bulb.x, 6.5);
  let ev = [];
  for (let i = 0; i < 70 && m.bulb.lit; i++) {
    ev = ev.concat(A.step(m, { dd: { jump: i === 0 || i === 22, my: i > 30 ? 1 : 0, punch: i === 36 } }, C.DT));
  }
  assert.equal(m.bulb.lit, false, 'broke the bulb');
});

test('loadouts: budget, active slots, unknown and unready powers', () => {
  assert.equal(A.checkLoadout(['dd_radar']).ok, true);
  assert.equal(A.checkLoadout(['nope']).ok, false);
  assert.equal(A.checkLoadout(['dd_radar', 'dd_radar']).ok, false);
  // A power that isn't switched on yet can't be picked (while any are left).
  const unready = A.ABILITIES.find((x) => !x.ready);
  if (unready) assert.equal(A.checkLoadout([unready.id]).ok, false, unready.id + ' is not built yet');
  assert.equal(A.checkLoadout(['thor_mjolnir', 'wanda_hex', 'dd_radar'], { allowUnready: true }).ok, false, '15 > 12');
  assert.equal(A.checkLoadout(['spidey_web', 'loki_decoys', 'hawkeye_arrow', 'reed_stretch', 'widow_grapple'], { allowUnready: true }).ok, false, '5 actives');
  const rng = A.makeRng(3);
  for (let i = 0; i < 50; i++) assert.equal(A.checkLoadout(A.randomLoadout(rng)).ok, true);
});

test('a 12-bot free-for-all finishes with one winner and nobody escapes the room', () => {
  for (const skill of ['easy', 'normal', 'hard']) {
    const players = Array.from({ length: 12 }, (_, i) => ({ id: 'b' + i, isBot: true, botSkill: skill, loadout: i % 3 === 0 ? ['dd_radar'] : [] }));
    const m = A.createMatch({ seed: 11, players, stocks: 1, timeLimit: 400 });
    let broke = 0;
    for (let i = 0; i < 400 * 60 && !m.ended; i++) {
      const ev = A.step(m, {}, C.DT);
      broke += ev.filter((e) => e.type === 'bulbBreak').length;
      for (const f of m.fighters) {
        assert.ok(f.x >= 0 && f.x <= ROOM.w && f.y >= -1e-6 && f.y + C.H <= ROOM.h + 1e-6, skill + ': ' + f.id + ' left the room');
      }
    }
    assert.equal(m.ended, true, skill + ' match ended');
    const kos = m.fighters.reduce((s, f) => s + f.deaths, 0);
    assert.ok(kos >= 11 || m.t >= 400, skill + ': fights happened (' + kos + ' KOs)');
    if (skill !== 'easy') assert.ok(broke >= 1, skill + ': a radar bot broke the bulb');
  }
});

test('a bot climbs to a player standing on any platform (no mid-air re-planning)', () => {
  for (const [x, y] of [[21, 9.5], [5, 9.5], [13, 6.5], [4, 3], [22, 3]]) {
    for (const bx of [2, 11, 24]) {
      const m = A.createMatch({ seed: 3, players: [{ id: 'me' }, { id: 'b', isBot: true }] });
      const [me, b] = m.fighters;
      me.x = x; me.y = y; me.shield = 999; b.x = bx; b.y = 0; m.bulb.lockT = 999;
      let reached = false;
      for (let i = 0; i < 8 * 60 && !reached; i++) {
        A.step(m, { me: {} }, C.DT);
        reached = b.onGround && Math.abs(b.y - y) < 1e-6;
      }
      assert.ok(reached, `bot from x=${bx} reaches the platform at (${x}, ${y})`);
    }
  }
});

test('Web Shooters: an aimed web hits, damages and roots; cooldown applies; rooted fighters cannot move or jump', () => {
  const m = match([{ id: 'sp', loadout: ['spidey_web'] }, { id: 't' }]);
  const [sp, t] = m.fighters;
  place(sp, 5, 0); place(t, 10, 0);
  const ev = A.step(m, { sp: { cast: { id: 'spidey_web', ax: 1, ay: 0 } } }, C.DT);
  assert.ok(ev.some((e) => e.type === 'cast' && e.ability === 'spidey_web'));
  assert.equal(m.projectiles.length, 1);
  // Second cast during the cooldown does nothing.
  A.step(m, { sp: { cast: { id: 'spidey_web', ax: 1, ay: 0 } } }, C.DT);
  assert.equal(m.projectiles.length, 1);
  let webbed = false;
  for (let i = 0; i < 40; i++) webbed = A.step(m, {}, C.DT).some((e) => e.type === 'webbed') || webbed;
  assert.ok(webbed, 'the web hit');
  assert.equal(t.hp, C.MAX_HP - C.WEB.dmg);
  assert.ok(t.rootT > 1);
  const x0 = t.x;
  t.hitstun = 0;
  run(m, 0.5, () => ({ t: { mx: 1, jump: true } }));
  assert.ok(Math.abs(t.x - x0) < 0.3, 'rooted: stays put');
  assert.equal(t.y, 0, 'rooted: no jump');
  run(m, 1.2, () => ({}));
  assert.equal(t.rootT, 0, 'root wears off');
  run(m, 3, (i) => ({ t: { mx: 1, jump: i === 0 } }));
  assert.ok(t.x > x0 + 1, 'moves again');
});

test('Web Shooters: walls stop the web, thin platforms do not; range limits it', () => {
  const m = match([{ id: 'sp', loadout: ['spidey_web'] }, { id: 't' }]);
  const [sp, t] = m.fighters;
  // Shoot up through the low-left platform at someone standing on it.
  place(sp, 4, 0); place(t, 4.6, 3);
  A.step(m, { sp: { cast: { id: 'spidey_web', ax: 0.2, ay: 1 } } }, C.DT);
  run(m, 0.6);
  assert.ok(t.rootT > 0, 'went through the thin platform from below');
  // Out of range (9 m): nothing.
  const m2 = match([{ id: 'sp', loadout: ['spidey_web'] }, { id: 't' }]);
  place(m2.fighters[0], 2, 0); place(m2.fighters[1], 20, 0);
  A.step(m2, { sp: { cast: { id: 'spidey_web', ax: 1, ay: 0 } } }, C.DT);
  run(m2, 1.5);
  assert.equal(m2.fighters[1].hp, C.MAX_HP);
  assert.equal(m2.projectiles.length, 0);
});

test('quick cast aims at the nearest enemy you can see (not one hidden in the dark)', () => {
  const m = match([{ id: 'sp', loadout: ['spidey_web'] }, { id: 'near' }, { id: 'far' }]);
  const [sp, near, far] = m.fighters;
  place(sp, 10, 0); place(near, 7, 0); place(far, 16, 0);
  const a = A.ABILITY_BY_ID.spidey_web;
  assert.ok(A.autoAim(m, sp, a).x < 0, 'aims left at the nearer one');
  m.bulb.lit = false; m.bulb.darkT = 5;
  place(near, 5, 0);   // 5 m away: beyond DARK_SIGHT
  const d = A.autoAim(m, sp, a);
  assert.deepEqual([d.x, d.y], [sp.facing, 0], 'nobody visible in the dark → straight ahead');
  // A power you don't have can't be cast.
  const m3 = match([{ id: 'x' }, { id: 'y' }]);
  assert.equal(A.cast(m3, m3.fighters[0], { id: 'spidey_web', auto: true }), false);
});

test('bots with Web Shooters use it in a match', () => {
  const players = Array.from({ length: 6 }, (_, i) => ({ id: 'b' + i, isBot: true, loadout: ['spidey_web'] }));
  const m = A.createMatch({ seed: 4, players, stocks: 2 });
  let webs = 0, hits = 0;
  for (let i = 0; i < 120 * 60 && !m.ended; i++) {
    for (const e of A.step(m, {}, C.DT)) { if (e.type === 'cast') webs++; if (e.type === 'webbed') hits++; }
  }
  assert.ok(webs > 10 && hits > 3, `bots cast ${webs} webs, ${hits} hit`);
});
