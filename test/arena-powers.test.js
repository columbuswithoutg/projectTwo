/************************************************
 * Arena powers (js/arena-logic.js), one test block per power, in the order
 * they were switched on (docs/ARENA-DESIGN.md step 4). Each block also
 * checks the power is `ready` (offered on the loadout screen).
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
function stepEv(m, inputs) { return A.step(m, inputs || {}, C.DT); }
function place(f, x, y) { f.x = x; f.y = y; f.vx = 0; f.vy = 0; f.onGround = y === 0; f.shield = 0; }
function castAt(m, f, id, ax, ay) { return stepEv(m, { [f.id]: { cast: { id, ax, ay } } }); }
function ready(id) { assert.equal(A.ABILITY_BY_ID[id].ready, true, id + ' is switched on'); assert.equal(A.checkLoadout([id]).ok, true); }

// A short bot brawl with these loadouts must run without throwing, keep
// everyone inside the room, and the bots must actually use the power.
function botsUse(id, extraLoadout, secs) {
  const players = Array.from({ length: 6 }, (_, i) => ({ id: 'b' + i, isBot: true, loadout: [id].concat(extraLoadout || []) }));
  const m = A.createMatch({ seed: 9, players, stocks: 3 });
  let casts = 0;
  for (let i = 0; i < (secs || 60) * 60 && !m.ended; i++) {
    for (const e of A.step(m, {}, C.DT)) if ((e.type === 'cast' || (e.type === 'toggle' && e.on)) && e.ability === id) casts++;
    for (const f of A.targets(m)) {
      if (!f.alive) continue;
      assert.ok(f.x >= -1e-6 && f.x <= ROOM.w + 1e-6 && f.y >= -1e-6 && f.y + A.hOf(f) <= ROOM.h + 1e-6, `${id}: ${f.id} left the room at (${f.x.toFixed(2)}, ${f.y.toFixed(2)})`);
      assert.ok(Number.isFinite(f.x) && Number.isFinite(f.y) && Number.isFinite(f.hp), `${id}: ${f.id} has a bad number`);
    }
  }
  return casts;
}

// ---- 1. Wolverine: Healing Factor ----
test('Wolverine Healing Factor: heals 3 HP/s up to full; others do not heal', () => {
  ready('wolvie_heal');
  const m = match([{ id: 'w', loadout: ['wolvie_heal'] }, { id: 'n' }]);
  const [w, n] = m.fighters;
  place(w, 4, 0); place(n, 20, 0);
  w.hp = 50; n.hp = 50;
  run(m, 2);
  assert.ok(Math.abs(w.hp - 56) < 0.2, 'healed ~6 in 2 s: ' + w.hp);
  assert.equal(n.hp, 50);
  w.hp = 99.5;
  run(m, 1);
  assert.equal(w.hp, C.MAX_HP, 'capped at full');
  botsUse('wolvie_heal', [], 20);
});

// ---- 2. Mr. Fantastic: Stretch Punch ----
test('Stretch Punch: hits the first enemy along the aim within 4.5 m (any direction), not beyond', () => {
  ready('reed_stretch');
  const m = match([{ id: 'r', loadout: ['reed_stretch'] }, { id: 'a' }, { id: 'b' }]);
  const [r, a, b] = m.fighters;
  place(r, 10, 0); place(a, 13.5, 0); place(b, 14.2, 0);
  castAt(m, r, 'reed_stretch', 1, -0.15);
  assert.equal(a.hp, C.MAX_HP - C.STRETCH.dmg, 'first in line hit');
  assert.equal(b.hp, C.MAX_HP, 'only the first');
  assert.ok(a.vx > 3, 'knocked away');
  // Upward, to someone on the low platform above.
  const m2 = match([{ id: 'r', loadout: ['reed_stretch'] }, { id: 'up' }]);
  place(m2.fighters[0], 4, 0); place(m2.fighters[1], 4.3, 3);
  castAt(m2, m2.fighters[0], 'reed_stretch', 0.05, 1);
  assert.ok(m2.fighters[1].hp < C.MAX_HP, 'reaches up through the platform');
  // Out of reach.
  const m3 = match([{ id: 'r', loadout: ['reed_stretch'] }, { id: 'far' }]);
  place(m3.fighters[0], 4, 0); place(m3.fighters[1], 9.5, 0);
  castAt(m3, m3.fighters[0], 'reed_stretch', 1, 0);
  assert.equal(m3.fighters[1].hp, C.MAX_HP);
  assert.ok(botsUse('reed_stretch') > 5, 'bots stretch-punch');
});

// ---- 3. Black Widow: Widow's Bite ----
test("Widow's Bite: a dart that does 5 and stuns 0.6 s (no moving, punching or casting)", () => {
  ready('widow_bite');
  const m = match([{ id: 'w', loadout: ['widow_bite'] }, { id: 't', loadout: ['reed_stretch'] }]);
  const [w, t] = m.fighters;
  place(w, 5, 0); place(t, 11, 0);
  castAt(m, w, 'widow_bite', 1, 0);
  let hit = false;
  for (let i = 0; i < 30 && !hit; i++) { stepEv(m); hit = t.hp < C.MAX_HP; }
  assert.ok(hit);
  assert.equal(t.hp, C.MAX_HP - C.BITE.dmg);
  assert.ok(t.hitstun > 0.4, 'stunned');
  const x0 = t.x;
  const ev = stepEv(m, { t: { mx: -1, punch: true, cast: { id: 'reed_stretch', ax: -1, ay: 0 } } });
  assert.ok(!ev.some((e) => e.type === 'punch' || e.type === 'cast'), 'no actions while stunned');
  run(m, 0.3, () => ({ t: { mx: -1 } }));
  assert.ok(Math.abs(t.x - x0) < 0.6, 'barely moves while stunned');
  assert.ok(botsUse('widow_bite') > 5);
});

// ---- 4. Black Widow: Grapple Line ----
test('Grapple Line: reels you to a platform underside or wall; misses into open air fizzle', () => {
  ready('widow_grapple');
  const m = match([{ id: 'w', loadout: ['widow_grapple'] }, { id: 'x' }]);
  const [w, x] = m.fighters;
  place(w, 13, 0); place(x, 24, 0);
  castAt(m, w, 'widow_grapple', 0, 1);        // straight up: the top-middle platform (y 6.5)
  assert.ok(w.grapple, 'line attached');
  run(m, 1.2);
  assert.ok(w.y > 3.5, 'reeled up: ' + w.y.toFixed(2));
  assert.equal(w.grapple, null, 'arrived and let go');
  // Sideways at the wall.
  const m2 = match([{ id: 'w', loadout: ['widow_grapple'] }, { id: 'x' }]);
  place(m2.fighters[0], 20, 0); place(m2.fighters[1], 2, 0);
  castAt(m2, m2.fighters[0], 'widow_grapple', 1, 0.15);
  run(m2, 1);
  assert.ok(m2.fighters[0].x > 23, 'pulled to the right wall');
  // Nothing within range: fizzles, short cooldown only.
  const m3 = match([{ id: 'w', loadout: ['widow_grapple'] }, { id: 'x' }]);
  place(m3.fighters[0], 13, 0); place(m3.fighters[1], 2, 0);
  const ev = castAt(m3, m3.fighters[0], 'widow_grapple', 1, 0);
  assert.ok(ev.some((e) => e.type === 'fizzle'));
  assert.equal(m3.fighters[0].grapple, null);
  assert.ok(m3.fighters[0].cds.widow_grapple <= 0.3);
  assert.ok(botsUse('widow_grapple') > 0, 'bots grapple up');
});

// ---- 5. Star-Lord: Rocket Boots ----
test('Rocket Boots: a burst along the aim that gives the double jump back', () => {
  ready('starlord_boots');
  const m = match([{ id: 's', loadout: ['starlord_boots'] }, { id: 'x' }]);
  const [s, x] = m.fighters;
  place(s, 6, 0); place(x, 24, 0);
  castAt(m, s, 'starlord_boots', 1, 1);
  assert.ok(s.vx > 9 && s.vy > 9, 'launched up-right');
  run(m, 0.25);
  assert.ok(s.x > 8 && s.y > 1.3, 'travelled: ' + s.x.toFixed(1) + ',' + s.y.toFixed(1));
  // After using the double jump, boots refill it.
  s.airJumps = 0;
  s.cds.starlord_boots = 0;
  castAt(m, s, 'starlord_boots', 0, 1);
  assert.equal(s.airJumps, 1);
  // Aiming down drops through the platform you stand on.
  const m2 = match([{ id: 's', loadout: ['starlord_boots'] }, { id: 'x' }]);
  place(m2.fighters[0], 4, 3); m2.fighters[0].onGround = true; place(m2.fighters[1], 24, 0);
  castAt(m2, m2.fighters[0], 'starlord_boots', 0, -1);
  run(m2, 0.6);
  assert.equal(m2.fighters[0].y, 0, 'down through the low platform to the floor');
  assert.ok(botsUse('starlord_boots') > 0, 'bots boost');
});

// ---- 6. Iron Man: Suit (repulsor + flight) ----
test('Iron Man Suit: repulsor blast hits for 8; holding jump in the air flies until the fuel runs out, refills on the ground', () => {
  ready('ironman_suit');
  const m = match([{ id: 'i', loadout: ['ironman_suit'] }, { id: 't' }]);
  const [im, t] = m.fighters;
  place(im, 5, 0); place(t, 12, 0);
  castAt(m, im, 'ironman_suit', 1, 0);
  run(m, 0.5);
  assert.equal(t.hp, C.MAX_HP - C.REPULSOR.dmg);
  // Flight: jump, double jump, then keep holding jump.
  const m2 = match([{ id: 'i', loadout: ['ironman_suit'] }, { id: 'p' }]);
  const f = m2.fighters[0];
  place(f, 13, 0); place(m2.fighters[1], 24, 0);
  const fuel0 = f.fuel;
  assert.equal(fuel0, C.FLY.ironman_suit.fuel);
  run(m2, 3.0, (i) => ({ i: { jump: i < 3 || (i > 6 && i < 9) || i > 12 } }));
  assert.ok(f.y > 9, 'flew high: ' + f.y.toFixed(2));
  assert.ok(f.fuel < 0.3, 'fuel spent: ' + f.fuel.toFixed(2));
  run(m2, 6);
  assert.ok(f.onGround);
  assert.ok(f.fuel > fuel0 - 0.01, 'refilled on the ground');
  // A plain fighter can't fly.
  const m3 = match([{ id: 'n' }, { id: 'p' }]);
  place(m3.fighters[0], 13, 0);
  run(m3, 2, (i) => ({ n: { jump: i < 3 || (i > 6 && i < 9) || i > 12 } }));
  assert.ok(m3.fighters[0].y < 0.5, 'no flight without a flying power');
  assert.ok(botsUse('ironman_suit') > 5);
});

// ---- 7. Human Torch: Flame On ----
test('Flame On: a fireball hits for 8 and bursts for 4 on anyone close; it bursts on walls too; long flight', () => {
  ready('torch_flame');
  const m = match([{ id: 'h', loadout: ['torch_flame'] }, { id: 't' }, { id: 'n' }, { id: 'far' }]);
  const [h, t, n, far] = m.fighters;
  place(h, 4, 0); place(t, 10, 0); place(n, 10.9, 0); place(far, 20, 0);
  castAt(m, h, 'torch_flame', 1, 0);
  run(m, 0.6);
  assert.equal(t.hp, C.MAX_HP - C.FIREBALL.dmg, 'direct hit');
  assert.equal(n.hp, C.MAX_HP - C.FIREBALL.blastDmg, 'caught in the burst');
  assert.equal(far.hp, C.MAX_HP, 'too far for the burst');
  assert.equal(h.hp, C.MAX_HP, 'the thrower is never burnt by their own burst');
  // Wall burst: someone hugging the right wall.
  const m2 = match([{ id: 'h', loadout: ['torch_flame'] }, { id: 'w' }]);
  place(m2.fighters[0], 18, 0); place(m2.fighters[1], 25.5, 3); m2.fighters[1].onGround = true;
  castAt(m2, m2.fighters[0], 'torch_flame', 1, 0.05);
  run(m2, 1);
  assert.ok(m2.fighters[1].hp <= C.MAX_HP - C.FIREBALL.blastDmg, 'wall burst reached them');
  assert.equal(A.flyStats(h).fuel, C.FLY.torch_flame.fuel);
  assert.ok(botsUse('torch_flame') > 5);
});

// ---- 8. Hawkeye: Homing Arrow ----
test('Homing Arrow: curves onto a target the straight shot would miss; ignores invisible targets', () => {
  ready('hawkeye_arrow');
  const m = match([{ id: 'h', loadout: ['hawkeye_arrow'] }, { id: 't' }]);
  const [h, t] = m.fighters;
  place(h, 4, 0); place(t, 13, 2.2);   // held in mid-air each tick below
  // Aim level: a straight shot would pass under the target's feet.
  castAt(m, h, 'hawkeye_arrow', 1, -0.05);
  let hit = false;
  for (let i = 0; i < 60 && !hit; i++) { t.y = 2.2; t.vy = 0; stepEv(m); hit = t.hp < C.MAX_HP; }
  assert.ok(hit, 'the arrow homed in');
  assert.equal(t.hp, C.MAX_HP - C.ARROW.dmg);
  // Invisible target: the same shot flies straight past.
  const m2 = match([{ id: 'h', loadout: ['hawkeye_arrow'] }, { id: 't' }]);
  place(m2.fighters[0], 4, 0); const t2 = m2.fighters[1]; place(t2, 13, 2.2);
  t2.invis = true;
  castAt(m2, m2.fighters[0], 'hawkeye_arrow', 1, -0.05);
  for (let i = 0; i < 60; i++) { t2.y = 2.2; t2.vy = 0; t2.invis = true; stepEv(m2); }
  assert.equal(t2.hp, C.MAX_HP, 'lost the invisible target');
  assert.ok(botsUse('hawkeye_arrow') > 5);
});

// ---- 9. Falcon: Wings + Redwing ----
test('Falcon: Redwing chases a target; holding jump while falling glides slowly; a short flight', () => {
  ready('falcon_wings');
  const m = match([{ id: 'f', loadout: ['falcon_wings'] }, { id: 't' }]);
  const [fa, t] = m.fighters;
  place(fa, 4, 0); place(t, 10, 0);
  castAt(m, fa, 'falcon_wings', 0.6, 0.8);    // aimed high: Redwing turns down onto the target
  let hit = false;
  for (let i = 0; i < 120 && !hit; i++) { stepEv(m); hit = t.hp < C.MAX_HP; }
  assert.ok(hit, 'Redwing found the target');
  assert.equal(t.hp, C.MAX_HP - C.REDWING.dmg);
  // Glide: drop from the high platform holding jump → slow fall.
  const m2 = match([{ id: 'f', loadout: ['falcon_wings'] }, { id: 'n' }]);
  const g = m2.fighters[0], n = m2.fighters[1];
  place(g, 5, 9.5); place(n, 21, 9.5); g.onGround = true; n.onGround = true;
  g.fuel = 0; // no flight, glide only
  run(m2, 0.1, () => ({ f: { my: -1, jump: true }, n: { my: -1, jump: true } }));
  run(m2, 1.0, () => ({ f: { jump: true } }));
  assert.ok(g.vy >= -C.FLY.falcon_wings.glide - 1e-6, 'gliding: ' + g.vy.toFixed(2));
  assert.ok(g.y > n.y + 2, 'falls slower than a plain fighter: ' + g.y.toFixed(1) + ' vs ' + n.y.toFixed(1));
  assert.ok(botsUse('falcon_wings') > 5);
});

// ---- 10. Thor: Mjolnir ----
test('Mjolnir: lightning hits the first enemy in line (14 + stun) and chains to up to 2 more within 4 m', () => {
  ready('thor_mjolnir');
  const m = match([{ id: 'th', loadout: ['thor_mjolnir'] }, { id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }, { id: 'far' }]);
  const [th, a, b, c, d, far] = m.fighters;
  place(th, 4, 0); place(a, 9, 0); place(b, 11.5, 0); place(c, 14, 0); place(d, 16.5, 0); place(far, 24, 0);
  const ev = castAt(m, th, 'thor_mjolnir', 1, 0);
  const bolt = ev.find((e) => e.type === 'lightning');
  assert.ok(bolt && bolt.pts.length === 4, 'origin + 3 targets');
  assert.equal(a.hp, C.MAX_HP - C.THOR.dmg);
  assert.ok(a.hitstun > 0.3, 'stunned');
  assert.equal(b.hp, C.MAX_HP - C.THOR.chainDmg);
  assert.equal(c.hp, C.MAX_HP - C.THOR.chainDmg);
  assert.equal(d.hp, C.MAX_HP, 'only 2 chains');
  assert.equal(far.hp, C.MAX_HP);
  // A miss still shows a bolt to the wall and uses the cooldown.
  const m2 = match([{ id: 'th', loadout: ['thor_mjolnir'] }, { id: 'x' }]);
  place(m2.fighters[0], 4, 0); place(m2.fighters[1], 20, 0);
  const ev2 = castAt(m2, m2.fighters[0], 'thor_mjolnir', 0, 1);
  assert.ok(ev2.some((e) => e.type === 'lightning'));
  assert.equal(m2.fighters[0].cds.thor_mjolnir, ABILITY('thor_mjolnir').cooldown);
  assert.equal(A.flyStats(th).fuel, C.FLY.thor_mjolnir.fuel, 'Thor can fly briefly');
  assert.ok(botsUse('thor_mjolnir') > 3);
});
function ABILITY(id) { return A.ABILITY_BY_ID[id]; }

// ---- 11. Captain Marvel: Photon Beam ----
test('Photon Beam: 1 s beam pierces everyone in line (5 per 0.2 s tick); caster stands still and cannot punch', () => {
  ready('cm_beam');
  const m = match([{ id: 'cm', loadout: ['cm_beam'] }, { id: 'a' }, { id: 'b' }, { id: 'off' }]);
  const [cm, a, b, off] = m.fighters;
  place(cm, 3, 0); place(a, 8, 0); place(b, 14, 0); place(off, 14, 6.5);
  castAt(m, cm, 'cm_beam', 1, 0);
  const x0 = cm.x;
  let punched = false, moved = 0;
  for (let i = 0; i < 70; i++) {
    a.x = 8; b.x = 14; a.vx = b.vx = 0; a.hitstun = b.hitstun = 0;   // hold them in the beam
    const firing = !!cm.beam;
    const ev = A.step(m, { cm: { mx: 1, punch: i % 2 === 0 } }, C.DT);
    if (firing && cm.beam) { punched = ev.some((e) => e.type === 'punch') || punched; moved = Math.max(moved, Math.abs(cm.x - x0)); }
  }
  const ticks = Math.round(C.BEAM.time / C.BEAM.tick);
  assert.equal(a.hp, C.MAX_HP - ticks * C.BEAM.dmg, 'a: ' + a.hp);
  assert.equal(b.hp, C.MAX_HP - ticks * C.BEAM.dmg, 'pierced to b');
  assert.equal(off.hp, C.MAX_HP, 'not in line');
  assert.ok(moved < 0.05, 'stood still while firing: ' + moved);
  assert.equal(cm.beam, null, 'beam over');
  assert.ok(!punched, 'no punching mid-beam');
  assert.ok(botsUse('cm_beam') > 3);
});

// ---- 12. Scarlet Witch: Hex Grab ----
test('Hex Grab: 12 on grab, the target is lifted (helpless), then flung along the aim; +10 for slamming a wall', () => {
  ready('wanda_hex');
  const m = match([{ id: 'w', loadout: ['wanda_hex'] }, { id: 't', loadout: ['reed_stretch'] }]);
  const [w, t] = m.fighters;
  place(w, 15, 0); place(t, 20, 0);
  castAt(m, w, 'wanda_hex', 1, 0);
  assert.equal(t.hp, C.MAX_HP - C.HEX.dmg);
  assert.ok(t.hex, 'held');
  const y0 = t.y;
  const ev = A.step(m, { t: { mx: -1, jump: true, punch: true, cast: { id: 'reed_stretch', ax: -1, ay: 0 } } }, C.DT);
  assert.ok(!ev.some((e) => e.id === 't' && (e.type === 'punch' || e.type === 'cast' || e.type === 'jump')), 'helpless while hexed');
  run(m, C.HEX.lift);
  assert.ok(t.y > y0 + 1, 'lifted');
  assert.equal(t.hex, null);
  let slam = false;
  for (let i = 0; i < 60 && !slam; i++) slam = stepEv(m).some((e) => e.type === 'slam');
  assert.ok(slam, 'flung into the right wall');
  assert.equal(t.hp, C.MAX_HP - C.HEX.dmg - C.HEX.slam);
  assert.equal(w.kills, 0);
  // Misses fly to the wall without hurting anyone.
  const m2 = match([{ id: 'w', loadout: ['wanda_hex'] }, { id: 'x' }]);
  place(m2.fighters[0], 5, 0); place(m2.fighters[1], 5, 9.5);
  castAt(m2, m2.fighters[0], 'wanda_hex', 1, 0);
  assert.equal(m2.fighters[1].hp, C.MAX_HP);
  assert.ok(botsUse('wanda_hex') > 3);
});

// ---- 13. Black Panther: Kinetic Dash ----
test('Kinetic Dash: dashes through every enemy in the way for 12 + stored damage (a quarter of what you took, up to 16)', () => {
  ready('panther_dash');
  const m = match([{ id: 'p', loadout: ['panther_dash'] }, { id: 'a' }, { id: 'b' }, { id: 'hit' }]);
  const [p, a, b, hitter] = m.fighters;
  place(p, 5, 0); place(a, 7.5, 0); place(b, 9.5, 0); place(hitter, 24, 0);
  // Take a punch first (12) → a quarter of it is stored.
  A.step(m, {}, C.DT);
  p.shield = 0;
  place(a, 4.2, 0); a.facing = 1;
  run(m, 0.3, (i) => ({ a: { punch: i === 0 } }));
  assert.equal(p.kinetic, C.PUNCH.dmg * C.DASH.kineticShare);
  place(p, 5, 0); place(a, 7.5, 0); place(b, 9.5, 0); p.hitstun = 0; p.cds = {};
  const hp0 = p.hp;
  castAt(m, p, 'panther_dash', 1, 0);
  run(m, 0.35);
  const expect = C.DASH.dmg + C.PUNCH.dmg * C.DASH.kineticShare;
  assert.equal(a.hp, C.MAX_HP - expect, 'a');
  assert.equal(b.hp, C.MAX_HP - expect, 'b, dashed through both');
  assert.equal(p.kinetic, 0, 'store spent');
  assert.ok(p.x > 10, 'travelled ~6 m: ' + p.x.toFixed(1));
  assert.equal(p.hp, hp0);
  assert.ok(botsUse('panther_dash') > 3);
});

// ---- 14. Captain America: Shield ----
test('Cap Shield: aimed throw hits, bounces off walls and comes back; a quick tap raises it — blocks the front and reflects shots; half speed; meter', () => {
  ready('cap_shield');
  // Throw: hits on the way out, returns to Cap's hand.
  const m = match([{ id: 'cap', loadout: ['cap_shield'] }, { id: 't' }]);
  const [cap, t] = m.fighters;
  place(cap, 10, 0); place(t, 16, 0);
  castAt(m, cap, 'cap_shield', 1, 0);
  assert.ok(cap.shieldOut);
  let caught = false, bounced = false;
  for (let i = 0; i < 240 && !caught; i++) {
    t.x = 16; t.vx = 0;
    for (const e of stepEv(m)) { if (e.type === 'shieldCatch') caught = true; if (e.type === 'shieldBounce') bounced = true; }
  }
  assert.equal(t.hp, C.MAX_HP - C.SHIELD.dmg, 'hit once on the way out');
  assert.ok(bounced, 'bounced off the wall');
  assert.ok(caught && !cap.shieldOut, 'came back to Cap');
  // Block: front punches and shots do nothing; shots come back as Cap's.
  const m2 = match([{ id: 'cap', loadout: ['cap_shield'] }, { id: 'im', loadout: ['ironman_suit'] }, { id: 'back' }]);
  const [c2, im, back] = m2.fighters;
  place(c2, 12, 0); c2.facing = 1; place(im, 18, 0); place(back, 11.2, 0); back.facing = 1;
  A.step(m2, { cap: { cast: { id: 'cap_shield', alt: true } } }, C.DT);
  assert.ok(c2.blocking, 'raised');
  A.step(m2, { im: { cast: { id: 'ironman_suit', ax: -1, ay: 0 } } }, C.DT);
  let reflected = false;
  for (let i = 0; i < 30; i++) reflected = stepEv(m2, { cap: { mx: 0 } }).some((e) => e.type === 'reflect') || reflected;
  assert.ok(reflected, 'repulsor bounced back');
  assert.equal(c2.hp, C.MAX_HP, 'blocked');
  assert.ok(im.hp < C.MAX_HP, 'Iron Man got his own shot back');
  // From behind it doesn't help.
  run(m2, 0.3, (i) => ({ back: { punch: i === 0 }, cap: {} }));
  assert.ok(c2.hp < C.MAX_HP, 'hit from behind');
  // Half speed, and the meter runs out.
  c2.hitstun = 0; c2.vx = 0;
  if (!c2.blocking) A.step(m2, { cap: { cast: { id: 'cap_shield', alt: true } } }, C.DT);
  run(m2, 0.5, () => ({ cap: { mx: 1 } }));
  assert.ok(Math.abs(c2.vx) <= C.RUN * C.SHIELD.blockSpeed + 1e-6, 'half speed');
  run(m2, C.METER.cap_shield.drain + 0.5, () => ({ cap: {} }));
  assert.equal(c2.blocking, false, 'meter ran out');
  // Can't raise while the shield is thrown.
  const m3 = match([{ id: 'cap', loadout: ['cap_shield'] }, { id: 'x' }]);
  place(m3.fighters[0], 5, 0); place(m3.fighters[1], 24, 0);
  castAt(m3, m3.fighters[0], 'cap_shield', 1, 0);
  m3.fighters[0].cds.cap_shield = 0;
  A.step(m3, { cap: { cast: { id: 'cap_shield', alt: true } } }, C.DT);
  assert.equal(m3.fighters[0].blocking, false);
  assert.ok(botsUse('cap_shield') > 3);
});

// ---- 15. Hulk: Rage ----
test('Hulk Rage: bigger, faster, punches for 21, takes 60% less damage, barely knocked back; meter; needs 30% to start; press again to calm', () => {
  ready('hulk_rage');
  const m = match([{ id: 'h', loadout: ['hulk_rage'] }, { id: 't' }]);
  const [h, t] = m.fighters;
  place(h, 10, 0); place(t, 11.3, 0); h.facing = 1;
  A.step(m, { h: { cast: { id: 'hulk_rage' } } }, C.DT);
  assert.ok(h.hulk);
  assert.ok(A.hOf(h) > C.H * 1.3, 'bigger');
  run(m, 0.3, (i) => ({ h: { punch: i === 0 } }));
  assert.equal(t.hp, C.MAX_HP - C.PUNCH.dmg * C.HULK.punchMul, 'smash');
  assert.ok(Math.abs(t.vx) > C.PUNCH.knockX * 1.3 || t.x > 13, 'huge knockback');
  // Taking a punch while Hulk.
  place(t, 11.4, 0); t.facing = -1; t.hitstun = 0; h.x = 10; h.vx = 0;
  run(m, 0.3, (i) => ({ t: { punch: i === 0 } }));
  assert.ok(Math.abs(h.hp - (C.MAX_HP - C.PUNCH.dmg * C.HULK.takeMul)) < 1e-6, 'takes 40%: ' + h.hp);
  assert.ok(Math.abs(h.vx) < 2, 'barely knocked back');
  // Faster.
  h.hitstun = 0;
  run(m, 0.6, () => ({ h: { mx: -1 } }));
  assert.ok(Math.abs(h.vx - (-C.RUN * C.HULK.speed)) < 1e-6, 'runs 15% faster');
  // Calm down by pressing again; can't restart below 30%.
  h.cds = {};
  A.step(m, { h: { cast: { id: 'hulk_rage' } } }, C.DT);
  assert.equal(h.hulk, false);
  h.meters.hulk_rage = 0.2; h.cds = {};
  A.step(m, { h: { cast: { id: 'hulk_rage' } } }, C.DT);
  assert.equal(h.hulk, false, 'needs 30%');
  // The meter runs out after ~8 s.
  h.meters.hulk_rage = 1; h.cds = {};
  A.step(m, { h: { cast: { id: 'hulk_rage' } } }, C.DT);
  run(m, C.METER.hulk_rage.drain + 0.3, () => ({}));
  assert.equal(h.hulk, false, 'changed back when empty');
  assert.ok(botsUse('hulk_rage') > 2);
});

// ---- 16. Invisible Woman: Invisibility ----
test('Invisibility: unseen beyond 1.2 m (radar still sees), bots lose you, attacking ends it, meter', () => {
  ready('sue_invis');
  const m = match([{ id: 's', loadout: ['sue_invis'] }, { id: 'bot', isBot: true }, { id: 'dd', loadout: ['dd_radar'] }]);
  const [s, bot, dd] = m.fighters;
  place(s, 8, 0); place(bot, 14, 0); place(dd, 20, 0);
  A.step(m, { s: { cast: { id: 'sue_invis' } } }, C.DT);
  assert.ok(s.invis);
  assert.equal(A.canSee(m, bot, s), false, 'bot cannot see her');
  assert.equal(A.canSee(m, dd, s), true, 'radar still senses her');
  place(bot, 8.8, 0);
  assert.equal(A.canSee(m, bot, s), true, 'seen up close');
  place(bot, 14, 0);
  // Bots don't chase what they can't see.
  bot.bot = null;
  for (let i = 0; i < 30; i++) A.step(m, { s: {}, dd: {} }, C.DT);
  assert.notEqual(bot.bot.targetId, 's');
  // Attacking ends it.
  run(m, 0.2, (i) => ({ s: { punch: i === 0 } }));
  assert.equal(s.invis, false, 'punching revealed her');
  // Meter runs out after ~5 s.
  s.cds = {};
  A.step(m, { s: { cast: { id: 'sue_invis' } } }, C.DT);
  assert.ok(s.invis);
  run(m, C.METER.sue_invis.drain + 0.3, () => ({ s: {}, dd: {} }));
  assert.equal(s.invis, false, 'meter emptied');
  assert.ok(botsUse('sue_invis', [], 90) > 0);
});

// ---- 17. Vision: Phase ----
test('Phase: float freely (up through platforms), immune to everything, cannot attack; stays in the room; meter', () => {
  ready('vision_phase');
  const m = match([{ id: 'v', loadout: ['vision_phase', 'reed_stretch'] }, { id: 'e', loadout: ['ironman_suit'] }]);
  const [v, e] = m.fighters;
  place(v, 10, 0); place(e, 11, 0); e.facing = -1;
  A.step(m, { v: { cast: { id: 'vision_phase' } } }, C.DT);
  assert.ok(v.phased);
  run(m, 0.3, (i) => ({ e: { punch: i === 0 } }));
  assert.equal(v.hp, C.MAX_HP, 'punch passes through');
  A.step(m, { e: { cast: { id: 'ironman_suit', ax: -1, ay: 0.1 } } }, C.DT);
  run(m, 0.3, () => ({}));
  assert.equal(v.hp, C.MAX_HP, 'shots pass through');
  // Can't attack while phased.
  const ev = A.step(m, { v: { punch: true, cast: { id: 'reed_stretch', ax: 1, ay: 0 } } }, C.DT);
  assert.ok(!ev.some((x) => x.id === 'v' && (x.type === 'punch' || x.type === 'cast')));
  // Float up through the low platform and on up; never out of the room.
  run(m, 2.4, () => ({ v: { my: 1, mx: -1 } }));
  assert.ok(v.y > 5, 'floated up: ' + v.y.toFixed(1));
  assert.ok(v.x >= A.hwOf(v) - 1e-6 && v.y + A.hOf(v) <= ROOM.h + 1e-6, 'inside the room');
  // Meter ends it (3 s); then gravity again.
  run(m, 1.0, () => ({}));
  assert.equal(v.phased, false, 'meter emptied');
  run(m, 2, () => ({}));
  assert.ok(v.onGround, 'landed after phasing');
  assert.ok(botsUse('vision_phase', [], 90) > 0);
});

// ---- 18. Ant-Man: Size Shift ----
test('Size Shift: normal → tiny (half size, faster, weaker punch) → giant (half damage taken, ground stomp, 6 s meter) → normal', () => {
  ready('antman_size');
  const m = match([{ id: 'a', loadout: ['antman_size'] }, { id: 't' }, { id: 'u' }]);
  const [a, t, u] = m.fighters;
  place(a, 10, 0); place(t, 11.3, 0); place(u, 24, 0); a.facing = 1;
  A.step(m, { a: { cast: { id: 'antman_size' } } }, C.DT);
  assert.equal(a.size, 'tiny');
  assert.ok(Math.abs(A.hOf(a) - C.H * C.ANT.tiny) < 1e-9);
  run(m, 0.6, () => ({ a: { mx: 1 } }));
  assert.ok(Math.abs(a.vx - C.RUN * C.ANT.tinySpeed) < 1e-6, 'faster');
  place(a, 10, 0); place(t, 10.8, 0); a.facing = 1; a.punchCd = 0;
  run(m, 0.3, (i) => ({ a: { punch: i === 0 } }));
  assert.ok(Math.abs(t.hp - (C.MAX_HP - C.PUNCH.dmg * C.ANT.tinyPunch)) < 1e-6, 'weaker tiny punch');
  // Giant: stomp hits both sides, takes half damage.
  a.cds = {};
  A.step(m, { a: { cast: { id: 'antman_size' } } }, C.DT);
  assert.equal(a.size, 'giant');
  assert.ok(A.hOf(a) > C.H * 1.5);
  place(a, 12, 0); place(t, 10.3, 0); place(u, 13.8, 0); a.punchCd = 0;
  const tHp = t.hp, uHp = u.hp;
  run(m, 0.3, (i) => ({ a: { punch: i === 0 } }));
  assert.equal(t.hp, tHp - C.ANT.stompDmg, 'stomp left');
  assert.equal(u.hp, uHp - C.ANT.stompDmg, 'stomp right');
  place(t, 13.5, 0); t.facing = -1; t.hitstun = 0; t.punchCd = 0;
  const aHp = a.hp;
  run(m, 0.3, (i) => ({ t: { punch: i === 0 } }));
  assert.ok(Math.abs(a.hp - (aHp - C.PUNCH.dmg * C.ANT.giantTake)) < 1e-6, 'takes half');
  // Meter shrinks you back.
  run(m, C.METER.antman_size.drain + 0.5, () => ({}));
  assert.equal(a.size, 'normal');
  // Growing under the ceiling never leaves you inside it.
  const m2 = match([{ id: 'a', loadout: ['antman_size'] }, { id: 'x' }]);
  const g = m2.fighters[0];
  place(g, 0.4, 13); g.size = 'tiny';
  A.step(m2, { a: { cast: { id: 'antman_size' } } }, C.DT);
  assert.equal(g.size, 'giant');
  assert.ok(g.y + A.hOf(g) <= ROOM.h + 1e-6 && g.x - A.hwOf(g) >= -1e-6, 'pushed back inside');
  assert.ok(botsUse('antman_size') > 2);
});

// ---- 19. Loki: Decoys ----
test('Decoys: two copies run off for 6 s, fool bots, pop on any hit, never count as fighters', () => {
  ready('loki_decoys');
  const m = match([{ id: 'l', loadout: ['loki_decoys'] }, { id: 'bot', isBot: true }, { id: 'p' }]);
  const [l, bot, p] = m.fighters;
  place(l, 4, 0); place(bot, 9, 0); place(p, 24, 9.5); p.onGround = true;
  const ev = A.step(m, { l: { cast: { id: 'loki_decoys' } } }, C.DT);
  assert.equal(ev.filter((e) => e.type === 'decoy').length, 2);
  assert.equal(m.decoys.length, 2);
  assert.equal(m.fighters.length, 3, 'not added to the fighters');
  // A decoy runs toward the bot side; the bot goes for it (nearest seen).
  run(m, 0.6, () => ({ l: {}, p: {} }));
  const spread = m.decoys.map((d) => Math.abs(d.x - l.x));
  assert.ok(Math.max(...spread) > 1, 'copies ran off');
  // One punch pops a copy, without credit or HP.
  assert.ok(m.decoys.length >= 1);
  const d0 = m.decoys[0];
  place(p, 12, 0); p.facing = 1; p.punchCd = 0;
  let popped = false;
  for (let i = 0; i < 20 && !popped; i++) {
    d0.x = 12.9; d0.y = 0; d0.vx = d0.vy = 0; d0.onGround = true; d0.wander = 12.9;   // hold the copy still
    popped = A.step(m, { p: { punch: i === 0 }, l: {} }, C.DT).some((e) => e.type === 'decoyPop');
  }
  assert.ok(popped);
  assert.equal(p.kills, 0);
  // The rest time out.
  run(m, C.DECOY.life, () => ({ l: {}, p: {} }));
  assert.equal(m.decoys.length, 0, 'gone after 6 s');
  // Decoys die with Loki.
  const m2 = match([{ id: 'l', loadout: ['loki_decoys'] }, { id: 'x' }]);
  place(m2.fighters[0], 10, 0); place(m2.fighters[1], 24, 0);
  A.step(m2, { l: { cast: { id: 'loki_decoys' } } }, C.DT);
  m2.fighters[0].hp = 0.5;
  m2.fighters[1].x = 11; m2.fighters[1].facing = -1;
  run(m2, 0.4, (i) => ({ x: { punch: i === 0 }, l: {} }));
  assert.equal(m2.fighters[0].alive, false);
  assert.equal(m2.decoys.length, 0, 'copies vanish when Loki falls');
  assert.ok(botsUse('loki_decoys') > 2);
});

// ---- 20. Doctor Strange: Portals ----
test('Portals: two linked portals at aimed spots; anyone stepping in comes out the other; third replaces the oldest; 15 s', () => {
  ready('strange_portals');
  const m = match([{ id: 's', loadout: ['strange_portals'] }, { id: 'w' }]);
  const [s, w] = m.fighters;
  place(s, 6, 0); place(w, 0.5, 0);
  const o = A.castOrigin(s);
  A.step(m, { s: { cast: { id: 'strange_portals', ax: 3 - o.x, ay: 1 - o.y } } }, C.DT);   // near the floor at x≈3
  s.cds = {};
  A.step(m, { s: { cast: { id: 'strange_portals', ax: 7, ay: 6 } } }, C.DT);                // up-right, 10 m max
  assert.equal(m.portals.length, 2);
  const [pa, pb] = m.portals;
  assert.ok(Math.abs(pa.x - 3) < 0.6 && pa.y < 2, 'first where aimed');
  assert.ok(Math.hypot(pb.x - o.x, pb.y - o.y) <= 10 + 1e-6, 'within range');
  // Walk the bystander into portal A → out of B.
  let tp = null;
  for (let i = 0; i < 90 && !tp; i++) tp = A.step(m, { w: { mx: 1 }, s: {} }, C.DT).find((e) => e.type === 'teleport' && e.id === 'w');
  assert.ok(tp, 'teleported');
  assert.ok(Math.hypot(w.x - pb.x, w.y + A.hOf(w) / 2 - pb.y) < 1.2, 'came out of B');
  // Not bounced straight back.
  const back = [];
  for (let i = 0; i < 20; i++) back.push(...A.step(m, { s: {} }, C.DT).filter((e) => e.type === 'teleport'));
  assert.equal(back.length, 0, 'immune right after');
  // A third portal replaces the oldest.
  s.cds = {};
  A.step(m, { s: { cast: { id: 'strange_portals', ax: -2, ay: 3 } } }, C.DT);
  assert.equal(m.portals.length, 2);
  assert.ok(!m.portals.includes(pa) && m.portals.includes(pb));
  // Portals fade after 15 s; a lone portal does nothing.
  run(m, C.PORTAL.life + 0.2, () => ({ s: {} }));
  assert.equal(m.portals.length, 0);
  // Portals stay inside the room even when aimed at a wall.
  const m2 = match([{ id: 's', loadout: ['strange_portals'] }, { id: 'x' }]);
  place(m2.fighters[0], 24, 0); place(m2.fighters[1], 2, 0);
  A.step(m2, { s: { cast: { id: 'strange_portals', ax: 10, ay: 0 } } }, C.DT);
  assert.ok(m2.portals[0].x <= ROOM.w - 0.8 + 1e-6);
  assert.ok(botsUse('strange_portals') > 2);
});

// ===== step 7, batch 1 (street) =====

// ---- 21. Daredevil: Billy Club ----
test('Billy Club: 8 per hit, flies through enemies, ricochets off one wall and can hit the same fighter again on the way back', () => {
  ready('dd_club');
  const m = match([{ id: 'd', loadout: ['dd_club'] }, { id: 'a' }, { id: 'b' }]);
  const [d, a, b] = m.fighters;
  place(d, 18, 0); place(a, 21, 0); place(b, 23, 0);
  castAt(m, d, 'dd_club', 1, 0);
  run(m, 0.6, () => ({ a: {}, b: {}, d: {} }));
  assert.equal(b.hp, C.MAX_HP - C.CLUB.dmg * 2, 'b hit going out and again after the ricochet: ' + b.hp);
  assert.ok(a.hp <= C.MAX_HP - C.CLUB.dmg, 'a hit too (it flies through)');
  // Only one ricochet: the club is gone after the second wall.
  const m2 = match([{ id: 'd', loadout: ['dd_club'] }, { id: 'x' }]);
  place(m2.fighters[0], 13, 0); place(m2.fighters[1], 13, 9.5);
  castAt(m2, m2.fighters[0], 'dd_club', 1, 0);
  let bounces = 0, walls = 0;
  for (let i = 0; i < 120; i++) for (const e of stepEv(m2, {})) { if (e.type === 'clubBounce') bounces++; if (e.type === 'projWall' && e.kind === 'club') walls++; }
  assert.equal(bounces, 1, 'one ricochet');
  assert.ok(walls <= 1, 'it breaks on the next wall (or drops out of the air first)');
  assert.equal(m2.projectiles.length, 0);
  assert.ok(botsUse('dd_club') > 5, 'bots throw it');
});

// ---- 22. Iron Fist: Chi Punch ----
test('Chi Punch: hold to charge (slowed), release for 10-30 by charge with knockback; breaks a raised shield; a hit cancels the charge', () => {
  ready('ironfist_chi');
  const mk = () => { const m = match([{ id: 'i', loadout: ['ironfist_chi'] }, { id: 't', loadout: ['cap_shield'] }]); place(m.fighters[0], 10, 0); place(m.fighters[1], 11.4, 0); m.fighters[0].facing = 1; return m; };
  // Quick (uncharged) release.
  let m = mk();
  let [i, t] = m.fighters;
  stepEv(m, { i: { cast: { id: 'ironfist_chi', charge: true } } });
  assert.ok(i.chi, 'charging');
  assert.equal(A.animOf(i), 'charge');
  stepEv(m, { i: { cast: { id: 'ironfist_chi', ax: 1, ay: 0 } } });
  assert.equal(i.chi, null);
  const low = C.MAX_HP - t.hp;
  assert.ok(low >= C.CHI.minDmg && low < C.CHI.minDmg + 1, 'about 10: ' + low);
  // Full charge: 30, much bigger knockback; charging slows you.
  m = mk(); [i, t] = m.fighters;
  stepEv(m, { i: { cast: { id: 'ironfist_chi', charge: true } } });
  run(m, 0.5, () => ({ i: { mx: 1 } }));
  assert.ok(Math.abs(i.vx) < C.RUN * 0.5, 'slowed while charging: ' + i.vx);
  place(i, 10, 0); i.facing = 1; place(t, 11.4, 0);
  run(m, C.CHI.maxT, () => ({ i: {} }));
  stepEv(m, { i: { cast: { id: 'ironfist_chi', ax: 1, ay: 0 } } });
  assert.ok(Math.abs((C.MAX_HP - t.hp) - C.CHI.maxDmg) < 0.01, 'full charge = 30: ' + (C.MAX_HP - t.hp));
  assert.ok(t.vx > 15, 'huge knockback: ' + t.vx);
  // Breaks Cap's raised shield (the hit lands anyway, the meter empties).
  m = mk(); [i, t] = m.fighters;
  t.facing = -1;
  stepEv(m, { t: { cast: { id: 'cap_shield', alt: true } } });
  assert.equal(t.blocking, true);
  stepEv(m, { i: { cast: { id: 'ironfist_chi', charge: true } } });
  run(m, 0.6, () => ({ i: {}, t: {} }));
  const ev = stepEv(m, { i: { cast: { id: 'ironfist_chi', ax: 1, ay: 0 } } });
  assert.ok(ev.some((e) => e.type === 'shieldBreak'), 'shield broken');
  assert.equal(t.blocking, false);
  assert.ok(t.meters.cap_shield < 0.01, 'meter emptied');
  assert.ok(t.hp < C.MAX_HP, 'the punch landed');
  // A punch while charging cancels it (and the power waits 1 s).
  m = mk(); [i, t] = m.fighters;
  place(t, 10.8, 0); t.facing = -1;
  stepEv(m, { i: { cast: { id: 'ironfist_chi', charge: true } } });
  run(m, 0.3, (k) => ({ t: { punch: k === 0 }, i: {} }));
  assert.equal(i.chi, null, 'charge lost');
  assert.ok(i.cds.ironfist_chi > 0);
  // Held forever, it lets go by itself.
  m = mk(); [i] = m.fighters;
  place(m.fighters[1], 20, 0);
  stepEv(m, { i: { cast: { id: 'ironfist_chi', charge: true } } });
  run(m, C.CHI.autoRelease + 0.1, () => ({ i: {} }));
  assert.equal(i.chi, null, 'auto release');
  assert.ok(botsUse('ironfist_chi', [], 60) > 3, 'bots charge and punch');
});

// ---- 23. Luke Cage: Unbreakable ----
test('Unbreakable: shots and blasts do half, no stun or web root; punches still hurt in full', () => {
  ready('cage_skin');
  const m = match([{ id: 'l', loadout: ['cage_skin'] }, { id: 's', loadout: ['spidey_web', 'widow_bite', 'ironman_suit'] }]);
  const [l, s] = m.fighters;
  place(l, 12, 0); place(s, 8, 0);
  castAt(m, s, 'spidey_web', 1, 0.1);
  run(m, 0.3, () => ({ l: {}, s: {} }));
  assert.ok(Math.abs((C.MAX_HP - l.hp) - C.WEB.dmg * 0.5) < 0.01, 'web for half: ' + (C.MAX_HP - l.hp));
  assert.equal(l.rootT, 0, 'not stuck');
  const hp = l.hp;
  castAt(m, s, 'widow_bite', 1, 0.1);
  run(m, 0.3, () => ({ l: {}, s: {} }));
  assert.ok(Math.abs((hp - l.hp) - C.BITE.dmg * 0.5) < 0.01, 'dart for half');
  assert.equal(l.hitstun, 0, 'not stunned');
  // Punches: full damage.
  place(l, 12, 0); place(s, 11.2, 0); s.facing = 1;
  const hp2 = l.hp;
  run(m, 0.3, (k) => ({ s: { punch: k === 0 }, l: {} }));
  assert.ok(Math.abs((hp2 - l.hp) - C.PUNCH.dmg) < 0.01, 'punch hurts in full: ' + (hp2 - l.hp));
  botsUse('cage_skin', ['spidey_web'], 20);
});

// ---- 24. Moon Knight: Switch ----
test('Moon Knight Switch: Moon Knight hits 40% harder and takes 20% less; Mr. Knight is 25% faster with an extra air jump; 1.5 s cooldown', () => {
  ready('moon_switch');
  const m = match([{ id: 'k', loadout: ['moon_switch'] }, { id: 'x' }]);
  const [k, x] = m.fighters;
  assert.equal(k.moon, 'moon', 'starts as Moon Knight');
  place(k, 10, 0); place(x, 10.8, 0); k.facing = 1; x.facing = -1;
  run(m, 0.3, (n) => ({ k: { punch: n === 0 }, x: {} }));
  assert.ok(Math.abs((C.MAX_HP - x.hp) - C.PUNCH.dmg * C.MOON.punchMul) < 0.01, 'punch x1.4');
  run(m, 0.6, () => ({ k: {}, x: {} }));
  place(k, 10, 0); place(x, 10.8, 0); k.facing = 1; x.facing = -1;
  run(m, 0.3, (n) => ({ x: { punch: n === 0 }, k: {} }));
  assert.ok(Math.abs((C.MAX_HP - k.hp) - C.PUNCH.dmg * C.MOON.takeMul) < 0.01, 'takes x0.8');
  // Switch to Mr. Knight; can't switch back for 1.5 s.
  run(m, 0.5, () => ({ k: {} }));
  const ev = stepEv(m, { k: { cast: { id: 'moon_switch' } } });
  assert.ok(ev.some((e) => e.type === 'moonSwitch' && e.form === 'knight'));
  assert.equal(k.moon, 'knight');
  stepEv(m, { k: { cast: { id: 'moon_switch' } } });
  assert.equal(k.moon, 'knight', 'cooldown');
  place(k, 4, 0); place(x, 24, 0);
  run(m, 1, () => ({ k: { mx: 1 } }));
  assert.ok(Math.abs(k.vx - C.RUN * C.MOON.knightSpeed) < 0.01, '25% faster: ' + k.vx);
  // Three jumps: ground + two air.
  place(k, 13, 0);
  let jumps = 0;
  for (let n = 0; n < 60; n++) for (const e of stepEv(m, { k: { jump: n % 12 === 0 } })) if (e.type === 'jump' && e.id === 'k') jumps++;
  assert.equal(jumps, 3, 'ground jump + 2 air jumps');
  run(m, 2, () => ({ k: {} }));
  stepEv(m, { k: { cast: { id: 'moon_switch' } } });
  assert.equal(k.moon, 'moon', 'back to Moon Knight');
  assert.ok(botsUse('moon_switch') > 3, 'bots switch');
});

// ===== step 7, batch 2 (mutants) =====
function aimTo(f, x, y) { const o = A.castOrigin(f); return { ax: x - o.x, ay: y - o.y }; }

// ---- 25. Storm: Weather ----
test('Storm: lightning lands at the aimed spot after 0.5 s (22 + stun, misses who left); a quick tap gusts enemies away and turns shots; flight', () => {
  ready('storm_weather');
  const m = match([{ id: 's', loadout: ['storm_weather'] }, { id: 'a' }, { id: 'b' }]);
  const [s, a, b] = m.fighters;
  place(s, 4, 0); place(a, 10, 0); place(b, 16, 0);
  const v = aimTo(s, 10, 1);
  const ev = castAt(m, s, 'storm_weather', v.ax, v.ay);
  assert.ok(ev.some((e) => e.type === 'strikeWarn'), 'a warning first');
  assert.equal(a.hp, C.MAX_HP, 'nothing yet');
  run(m, C.STORM.warn - 0.1, () => ({ s: {}, a: {}, b: {} }));
  assert.equal(a.hp, C.MAX_HP, 'still the warning');
  run(m, 0.2, () => ({ s: {}, a: {}, b: {} }));
  assert.equal(a.hp, C.MAX_HP - C.STORM.dmg, 'struck for 22');
  assert.ok(a.hitstun > 0.3, 'stunned');
  assert.equal(b.hp, C.MAX_HP, 'b far away');
  // Someone who runs out of the spot in time is missed.
  s.cds = {};
  place(b, 16, 0);
  const v2 = aimTo(s, 16, 1);
  castAt(m, s, 'storm_weather', v2.ax, v2.ay);
  run(m, 0.6, () => ({ b: { mx: 1 }, s: {}, a: {} }));
  assert.equal(b.hp, C.MAX_HP, 'dodged');
  // Gust: blows close enemies away and turns a shot round.
  const m2 = match([{ id: 's', loadout: ['storm_weather'] }, { id: 'n' }, { id: 'i', loadout: ['ironman_suit'] }]);
  const [s2, n, i] = m2.fighters;
  place(s2, 12, 0); place(n, 10.8, 0); place(i, 20, 0);
  castAt(m2, i, 'ironman_suit', -1, 0.02);
  run(m2, 0.2, () => ({ s: {}, n: {}, i: {} }));
  const shot = m2.projectiles[0];
  assert.ok(shot && Math.abs(shot.x - s2.x) < C.STORM.gustR, 'repulsor close: ' + (shot && shot.x));
  const g = stepEv(m2, { s: { cast: { id: 'storm_weather', alt: true } } });
  assert.ok(g.some((e) => e.type === 'gust'));
  assert.equal(n.hp, C.MAX_HP - C.STORM.gustDmg);
  assert.ok(n.vx < -8, 'thrown away: ' + n.vx);
  assert.equal(shot.owner, 's', 'the shot is hers now');
  assert.ok(shot.vx > 0, 'flying back');
  assert.ok(A.flyStats(s2), 'Storm flies');
  assert.ok(botsUse('storm_weather') > 5, 'bots use it');
});

// ---- 26. Cyclops: Optic Blast ----
test('Optic Blast: instant, first enemy only (15 + knockback), banks off one wall', () => {
  ready('cyclops_optic');
  const m = match([{ id: 'c', loadout: ['cyclops_optic'] }, { id: 'a' }, { id: 'b' }]);
  const [c, a, b] = m.fighters;
  place(c, 4, 0); place(a, 12, 0); place(b, 16, 0);
  const ev = castAt(m, c, 'cyclops_optic', 1, 0);
  assert.equal(a.hp, C.MAX_HP - C.OPTIC.dmg, 'hit at once');
  assert.equal(b.hp, C.MAX_HP, 'only the first');
  assert.ok(a.vx > 8, 'knockback');
  assert.ok(ev.some((e) => e.type === 'optic'));
  // Bank shot: fire right-down into the floor, it bounces up to someone the straight line misses.
  const m2 = match([{ id: 'c', loadout: ['cyclops_optic'] }, { id: 't' }]);
  const [c2, t] = m2.fighters;
  place(c2, 4, 3); c2.onGround = true;   // on the low left platform
  const o = A.castOrigin(c2);
  // Down to the floor at x=8, so it comes back up toward (12, ~4).
  place(t, 11.6, 3.2); t.onGround = false;
  const ev2 = castAt(m2, c2, 'cyclops_optic', 8 - o.x, 0 - o.y);
  assert.ok(ev2.some((e) => e.type === 'opticBounce'), 'bounced');
  assert.ok(t.hp < C.MAX_HP, 'the bank shot hit: ' + t.hp);
  assert.ok(botsUse('cyclops_optic') > 5);
});

// ---- 27. Magneto: Magnetism ----
test('Magnetism: 3 pieces of metal in a spread (6 each), and 3 s of flight', () => {
  ready('magneto_metal');
  const m = match([{ id: 'g', loadout: ['magneto_metal'] }, { id: 'a' }]);
  const [g, a] = m.fighters;
  place(g, 6, 0); place(a, 9, 0);
  castAt(m, g, 'magneto_metal', 1, 0.05);
  assert.equal(m.projectiles.filter((p) => p.kind === 'debris').length, 3, 'three pieces');
  run(m, 0.4, () => ({ g: {}, a: {} }));
  const dmg = C.MAX_HP - a.hp;
  assert.ok(dmg >= C.DEBRIS.dmg * 2 && dmg <= C.DEBRIS.dmg * 3, 'up close most pieces land: ' + dmg);
  assert.equal(A.flyStats(g).fuel, 3, 'levitates 3 s');
  // Fly up: hold jump after the double jump.
  place(g, 6, 0);
  run(m, 1.2, (k) => ({ g: { jump: k === 0 || k === 20 || k > 22 } }));
  assert.ok(g.y > 6, 'flew up: ' + g.y.toFixed(2));
  assert.ok(botsUse('magneto_metal') > 5);
});

// ---- 28. Nightcrawler: Teleport ----
test('Teleport: aimed = blink to the spot (8 m max, stays in the room); quick tap = behind the nearest enemy + 12', () => {
  ready('nightcrawler_bamf');
  const m = match([{ id: 'n', loadout: ['nightcrawler_bamf'] }, { id: 'e' }]);
  const [n, e] = m.fighters;
  place(n, 6, 0); place(e, 20, 0);
  const v = aimTo(n, 10, 7);
  const ev = castAt(m, n, 'nightcrawler_bamf', v.ax, v.ay);
  assert.ok(ev.some((x) => x.type === 'bamf'));
  const c = A.center(n);
  assert.ok(Math.abs(c.x - 10) < 0.2 && Math.abs(c.y - 7) < 0.2, 'at the spot: ' + c.x.toFixed(2) + ',' + c.y.toFixed(2));
  // Capped at 8 m.
  n.cds = {}; place(n, 6, 0);
  const o = A.castOrigin(n);
  castAt(m, n, 'nightcrawler_bamf', 50, 0);
  assert.ok(Math.abs(A.center(n).x - (o.x + 8)) < 0.3, '8 m max');
  // Aimed into a wall: stays inside.
  n.cds = {}; place(n, 24, 0);
  castAt(m, n, 'nightcrawler_bamf', 8, 0);
  assert.ok(n.x + A.hwOf(n) <= ROOM.w + 1e-6);
  // Quick tap: behind the enemy (who faces left, toward x<), and hits.
  n.cds = {}; place(n, 6, 0); place(e, 12, 0); e.facing = -1;
  stepEv(m, { n: { cast: { id: 'nightcrawler_bamf', alt: true } } });
  assert.ok(n.x > e.x, 'behind them (on the side they face away from)');
  assert.equal(n.facing, -1, 'facing them');
  assert.equal(e.hp, C.MAX_HP - C.BAMF.strike);
  assert.ok(e.hitstun > 0.3, 'stunned by the strike');
  assert.ok(n.shield > 0, 'untouchable for a moment in the smoke');
  run(m, C.BAMF.back + 0.05, () => ({ n: {}, e: {} }));
  assert.ok(Math.abs(n.x - 6) < 0.05, 'hit and run: back where he started: ' + n.x.toFixed(2));
  // No enemy in sight: fizzles.
  const m2 = match([{ id: 'n', loadout: ['nightcrawler_bamf'] }, { id: 'far' }]);
  place(m2.fighters[0], 2, 0); place(m2.fighters[1], 24, 9.5);
  const f2 = stepEv(m2, { n: { cast: { id: 'nightcrawler_bamf', alt: true } } });
  assert.ok(f2.some((x) => x.type === 'fizzle'));
  assert.ok(botsUse('nightcrawler_bamf') > 5);
});

// ---- 29. Jean Grey: Telekinetic Push ----
test('Telekinetic Push: everyone in the cone takes 10 and is thrown; not behind her; enemy shots in it vanish', () => {
  ready('jean_tk');
  const m = match([{ id: 'j', loadout: ['jean_tk'] }, { id: 'a' }, { id: 'b' }, { id: 'back' }, { id: 'i', loadout: ['ironman_suit'] }]);
  const [j, a, b, bk, i] = m.fighters;
  place(j, 10, 0); place(a, 12, 0); place(b, 14.5, 0); place(bk, 8, 0); place(i, 22, 3); i.onGround = true;
  castAt(m, i, 'ironman_suit', -1, -0.2);   // over a and b's heads, into the cone
  run(m, 0.2, () => ({ j: {}, a: {}, b: {}, back: {}, i: {} }));
  assert.equal(m.projectiles.length, 1);
  const p = m.projectiles[0];
  assert.ok(p.x - j.x < 6, 'shot is inside the cone range: ' + p.x);
  // a and b got shot? Re-place so they're fresh.
  a.hp = b.hp = bk.hp = C.MAX_HP;
  place(a, 12, 0); place(b, 14.5, 0); place(bk, 8, 0);
  const ev = castAt(m, j, 'jean_tk', 1, 0);
  assert.equal(a.hp, C.MAX_HP - C.TK.dmg);
  assert.equal(b.hp, C.MAX_HP - C.TK.dmg, 'everyone in the cone');
  assert.equal(bk.hp, C.MAX_HP, 'not behind her');
  assert.ok(a.vx > 8);
  assert.equal(m.projectiles.length, 0, 'the shot was wiped out');
  assert.ok(ev.some((e) => e.type === 'tkWave' && e.wiped === 1));
  assert.ok(botsUse('jean_tk') > 5);
});

// ---- 30. Iceman: Ice ----
test('Ice: a freeze blast (8, frozen 1 s: no moving / jumping / punching); quick tap makes a ledge you can stand on, gone after 6 s', () => {
  ready('iceman_ice');
  const m = match([{ id: 'i', loadout: ['iceman_ice'] }, { id: 'v' }, { id: 'l', loadout: ['cage_skin'] }]);
  const [ic, v, l] = m.fighters;
  place(ic, 6, 0); place(v, 10, 0); place(l, 20, 9.5);
  castAt(m, ic, 'iceman_ice', 1, 0.02);
  run(m, 0.25, () => ({ v: { mx: -1 }, i: {}, l: {} }));
  assert.equal(v.hp, C.MAX_HP - C.ICE.dmg);
  assert.ok(v.frozenT > 0.6, 'frozen');
  assert.equal(A.animOf(v), 'frozen');
  const x0 = v.x;
  run(m, 0.4, (k) => ({ v: { mx: -1, jump: k === 0, punch: k === 1 }, i: {}, l: {} }));
  assert.ok(Math.abs(v.x - x0) < 0.3 && v.y === 0 && v.punchT < 0, 'cannot move, jump or punch');
  run(m, 0.6, () => ({ v: {}, i: {}, l: {} }));
  assert.equal(v.frozenT, 0, 'thawed');
  // Luke Cage can't be frozen.
  place(l, 10, 0); place(v, 20, 9.5); place(ic, 6, 0); ic.cds = {};
  castAt(m, ic, 'iceman_ice', 1, 0.02);
  run(m, 0.25, () => ({ v: {}, i: {}, l: {} }));
  assert.ok(l.hp < C.MAX_HP && l.frozenT === 0, 'Cage: hurt (half) but not frozen');
  // The ledge.
  ic.cds = {}; place(ic, 6, 0); ic.facing = 1;
  const ev = stepEv(m, { i: { cast: { id: 'iceman_ice', alt: true } } });
  assert.ok(ev.some((e) => e.type === 'iceLedge'));
  assert.equal(m.ice.length, 1);
  const ledge = m.ice[0];
  assert.ok(ledge.x > ic.x && Math.abs(ledge.y - C.ICE.ledgeUp) < 1e-6, 'in front, up a jump');
  // Jump onto it.
  run(m, 1.2, (k) => ({ i: { mx: k > 5 && k < 30 ? 1 : 0, jump: k === 6 } }));
  assert.ok(ic.onGround && Math.abs(ic.y - ledge.y) < 1e-6, 'standing on the ice: y=' + ic.y.toFixed(2));
  run(m, C.ICE.ledgeLife, () => ({ i: {} }));
  assert.equal(m.ice.length, 0, 'melted');
  assert.ok(ic.y < ledge.y, 'fell when it melted');
  assert.ok(botsUse('iceman_ice') > 5);
});

// ===== step 7, batch 3 (cosmic) =====

// ---- 31. Drax: Stand Still ----
test('Stand Still: 2 s without moving turns Drax invisible; moving, jumping or punching shows him; bots lose him', () => {
  ready('drax_still');
  const m = match([{ id: 'd', loadout: ['drax_still'] }, { id: 'x' }]);
  const [d, x] = m.fighters;
  place(d, 5, 0); place(x, 20, 0);
  run(m, C.DRAX.still - 0.1, () => ({ d: {}, x: {} }));
  assert.equal(d.invis, false, 'not yet');
  run(m, 0.2, () => ({ d: {}, x: {} }));
  assert.equal(d.invis, true, 'invisible after 2 s');
  assert.equal(A.canSee(m, x, d), false, 'unseen from afar');
  // Moving shows him.
  run(m, 0.1, () => ({ d: { mx: 1 }, x: {} }));
  assert.equal(d.invis, false, 'moving reveals');
  // Hide again, then a punch reveals and the timer restarts.
  run(m, C.DRAX.still + 0.3, () => ({ d: {}, x: {} }));
  assert.equal(d.invis, true);
  run(m, 0.1, (k) => ({ d: { punch: k === 0 }, x: {} }));
  assert.equal(d.invis, false, 'punching reveals');
  run(m, 1, () => ({ d: {}, x: {} }));
  assert.equal(d.invis, false, 'the 2 s start again');
  run(m, 1.3, () => ({ d: {}, x: {} }));
  assert.equal(d.invis, true);
  // A jump reveals.
  run(m, 0.05, () => ({ d: { jump: true }, x: {} }));
  assert.equal(d.invis, false, 'jumping reveals');
  // Others standing still don't vanish.
  assert.equal(x.invis, false);
  botsUse('drax_still', ['spidey_web'], 20);
});

// ---- 32. Rocket: Big Gun ----
test('Big Gun: 10 on the target + 8 to others near it, a blast on walls too, recoil pushes Rocket back (a boost when shooting down in the air)', () => {
  ready('rocket_gun');
  const m = match([{ id: 'r', loadout: ['rocket_gun'] }, { id: 'a' }, { id: 'b' }]);
  const [r, a, b] = m.fighters;
  place(r, 8, 0); place(a, 14, 0); place(b, 15, 0);
  castAt(m, r, 'rocket_gun', 1, 0.02);
  assert.ok(r.vx < -3, 'recoil: ' + r.vx);
  run(m, 0.4, () => ({ r: {}, a: {}, b: {} }));
  assert.equal(a.hp, C.MAX_HP - C.ROCKET.dmg - 0, 'direct hit 10');
  assert.equal(b.hp, C.MAX_HP - C.ROCKET.blastDmg, 'splash 8');
  // Into a wall: still blasts.
  const m2 = match([{ id: 'r', loadout: ['rocket_gun'] }, { id: 'w' }]);
  place(m2.fighters[0], 20, 0); place(m2.fighters[1], 25.4, 3.5); m2.fighters[1].onGround = false;
  castAt(m2, m2.fighters[0], 'rocket_gun', 1, 0.5);
  let blasted = false;
  for (let i = 0; i < 40; i++) for (const e of stepEv(m2, {})) if (e.type === 'blast') blasted = true;
  assert.ok(blasted, 'blast on the wall');
  // Shooting down in the air lifts Rocket.
  const m3 = match([{ id: 'r', loadout: ['rocket_gun'] }, { id: 'z' }]);
  const r3 = m3.fighters[0];
  place(r3, 10, 5); r3.onGround = false; r3.vy = -4; place(m3.fighters[1], 22, 0);
  castAt(m3, r3, 'rocket_gun', 0, -1);
  assert.ok(r3.vy > 3, 'boosted up: ' + r3.vy);
  assert.ok(botsUse('rocket_gun') > 5);
});

// ---- 33. Groot: Root Grab ----
test('Root Grab: roots run left/right along the surface Groot stands on, hold the first enemy 1.5 s (4 damage); stop at the platform edge; not from the air', () => {
  ready('groot_roots');
  const m = match([{ id: 'g', loadout: ['groot_roots'] }, { id: 'a' }, { id: 'b' }, { id: 'up' }]);
  const [g, a, b, up] = m.fighters;
  place(g, 4, 0); place(a, 9, 0); place(b, 11, 0); place(up, 9, 3); up.onGround = true;
  castAt(m, g, 'groot_roots', 1, 0.6);   // aimed up-right: still runs along the floor
  run(m, 0.5, () => ({ g: {}, a: {}, b: {}, up: {} }));
  assert.equal(a.hp, C.MAX_HP - C.ROOTS.dmg, 'first in the path');
  assert.ok(a.rootT > 0.9, 'held');
  assert.equal(b.hp, C.MAX_HP, 'only the first');
  assert.equal(up.hp, C.MAX_HP, 'not the one on the platform above');
  const x0 = a.x;
  run(m, 0.8, () => ({ g: {}, a: { mx: 1, jump: true }, b: {}, up: {} }));
  assert.ok(Math.abs(a.x - x0) < 0.05 && a.y === 0, 'cannot move or jump while held');
  // On a platform the roots stop at its edge.
  const m2 = match([{ id: 'g', loadout: ['groot_roots'] }, { id: 'f' }]);
  const g2 = m2.fighters[0];
  place(g2, 6, 3); g2.onGround = true; place(m2.fighters[1], 12, 0);
  castAt(m2, g2, 'groot_roots', 1, 0);
  let gone = null;
  for (let i = 0; i < 60 && gone == null; i++) { stepEv(m2, {}); if (!m2.projectiles.length) gone = i; }
  assert.equal(m2.fighters[1].hp, C.MAX_HP, 'the floor fighter is not reached');
  assert.ok(gone != null && gone < 15, 'stopped at the edge (x=8)');
  // Jumping: fizzles.
  g2.cds = {}; g2.onGround = false; g2.y = 5;
  const ev = castAt(m2, g2, 'groot_roots', 1, 0);
  assert.ok(ev.some((e) => e.type === 'fizzle'));
  assert.ok(botsUse('groot_roots') > 3);
});

// ===== step 7, batch 4 (villains) =====

// ---- 34. Thanos: Snap ----
test('Snap: the gauntlet fills from damage dealt and taken; full → every enemy loses 50 (shields, Hulk, blocks do not help); those it finishes turn to dust', () => {
  ready('thanos_snap');
  const m = match([{ id: 't', loadout: ['thanos_snap'] }, { id: 'a' }, { id: 'h', loadout: ['hulk_rage'] }, { id: 'low' }]);
  const [t, a, h, low] = m.fighters;
  place(t, 4, 0); place(a, 10, 0); place(h, 14, 0); place(low, 20, 0);
  // Not full: fizzles.
  let ev = stepEv(m, { t: { cast: { id: 'thanos_snap' } } });
  assert.ok(ev.some((e) => e.type === 'fizzle'));
  assert.equal(a.hp, C.MAX_HP);
  // Fills from damage dealt and taken (120 in all).
  place(a, 4.8, 0); a.facing = -1; t.facing = 1;
  run(m, 0.3, (k) => ({ t: { punch: k === 0 }, a: {} }));
  assert.ok(Math.abs(t.snapM - C.PUNCH.dmg / C.SNAP.need) < 1e-6, 'dealt 12 → 10%: ' + t.snapM);
  run(m, 0.6, () => ({ t: {}, a: {} }));
  place(t, 4, 0); place(a, 4.8, 0); a.facing = -1;
  run(m, 0.3, (k) => ({ a: { punch: k === 0 }, t: {} }));
  assert.ok(Math.abs(t.snapM - 2 * C.PUNCH.dmg / C.SNAP.need) < 1e-6, 'taken counts too');
  // Full: snap.
  t.snapM = 1; t.cds = {}; t.hitstun = 0;   // (still flinching from that punch)
  a.hp = 80; place(a, 10, 0); h.shield = 1.5;   // a spawn shield doesn't help
  stepEv(m, { h: { cast: { id: 'hulk_rage' } } });
  low.hp = 30;
  const tHp = t.hp;
  ev = stepEv(m, { t: { cast: { id: 'thanos_snap' } } });
  assert.ok(ev.some((e) => e.type === 'snap'));
  assert.equal(a.hp, 30, '80 - 50');
  assert.equal(h.hp, C.MAX_HP - C.SNAP.dmg, 'Hulk and the shield do not soften it');
  assert.equal(low.alive, false, 'finished');
  assert.ok(ev.some((e) => e.type === 'dusted' && e.id === 'low' && e.by === 't'), 'turned to dust');
  assert.equal(t.kills, 1);
  assert.equal(t.snapM, 0, 'the gauntlet is empty again');
  assert.equal(t.hp, tHp, 'not himself');
  assert.ok(botsUse('thanos_snap', [], 120) >= 1, 'bots snap');
});

// ---- 35. Ultron: Upload ----
test('Upload: the first knock-out puts Ultron straight into a new body with the life kept (the KO still counts); the second is normal', () => {
  ready('ultron_upload');
  const m = match([{ id: 'u', loadout: ['ultron_upload'] }, { id: 'k' }], { stocks: 2 });
  const [u, k] = m.fighters;
  place(u, 10, 0); place(k, 10.8, 0); k.facing = -1;
  u.hp = 5;
  const ev = [];
  run(m, 0.3, (i) => { return { k: { punch: i === 0 }, u: {} }; });
  assert.equal(u.alive, true, 'back at once');
  assert.equal(u.stocks, 2, 'life kept');
  assert.equal(u.hp, C.UPLOAD.hp, 'new body on half health');
  assert.equal(u.uploaded, true);
  assert.equal(k.kills, 1, 'the KO still counts');
  // Second time: a normal knock-out.
  run(m, C.SPAWN_SHIELD + 0.1, () => ({ k: {}, u: {} }));
  place(u, 10, 0); place(k, 10.8, 0); k.facing = -1; u.hp = 5;
  k.punchCd = 0;
  run(m, 0.3, (i) => ({ k: { punch: i === 0 }, u: {} }));
  assert.equal(u.alive, false);
  assert.equal(u.stocks, 1);
  // Snap victims upload too (no dust).
  const m2 = match([{ id: 't', loadout: ['thanos_snap'] }, { id: 'u', loadout: ['ultron_upload'] }]);
  m2.fighters[1].hp = 20; m2.fighters[1].shield = 0; m2.fighters[0].snapM = 1;
  const e2 = stepEv(m2, { t: { cast: { id: 'thanos_snap' } } });
  assert.equal(m2.fighters[1].alive, true);
  assert.ok(e2.some((e) => e.type === 'upload') && !e2.some((e) => e.type === 'dusted'));
  botsUse('ultron_upload', ['spidey_web'], 30);
});

// ---- 36. Green Goblin: Pumpkin Bombs ----
test('Pumpkin Bombs: a lobbed bomb bounces once then explodes (16 to everyone near); goes off on contact; on a fuse in the air', () => {
  ready('goblin_bombs');
  const m = match([{ id: 'g', loadout: ['goblin_bombs'] }, { id: 'a' }, { id: 'b' }]);
  const [g, a, b] = m.fighters;
  place(g, 4, 0); place(a, 20, 9.5); place(b, 24, 9.5);
  castAt(m, g, 'goblin_bombs', 1, 0.3);
  const p = m.projectiles[0];
  assert.equal(p.kind, 'pumpkin');
  let bounce = 0, boom = null;
  for (let i = 0; i < 200 && !boom; i++) for (const e of stepEv(m, {})) { if (e.type === 'pumpkinBounce') bounce++; if (e.type === 'pumpkinBoom') boom = e; }
  assert.equal(bounce, 1, 'one bounce');
  assert.ok(boom, 'then it explodes');
  // Everyone near the blast takes 16 (and the thrower doesn't).
  const m2 = match([{ id: 'g', loadout: ['goblin_bombs'] }, { id: 'a' }, { id: 'b' }]);
  const [g2, a2, b2] = m2.fighters;
  place(g2, 4, 0); place(a2, 8, 0); place(b2, 9, 0);
  castAt(m2, g2, 'goblin_bombs', 1, 0);
  run(m2, 0.6, () => ({ g: {}, a: {}, b: {} }));
  assert.equal(a2.hp, C.MAX_HP - C.PUMPKIN.dmg, 'contact: 16');
  assert.equal(b2.hp, C.MAX_HP - C.PUMPKIN.dmg, 'neighbour in the blast: 16');
  assert.equal(g2.hp, C.MAX_HP);
  assert.ok(botsUse('goblin_bombs') > 5);
});

// ---- 37. Green Goblin: Glider ----
test('Glider: free flight on a 5 s meter (no gravity), ramming at speed does 10 once per 0.8 s per enemy, press again to hop off', () => {
  ready('goblin_glider');
  const m = match([{ id: 'g', loadout: ['goblin_glider'] }, { id: 'x' }]);
  const [g, x] = m.fighters;
  place(g, 4, 0); place(x, 24, 9.5);
  stepEv(m, { g: { cast: { id: 'goblin_glider' } } });
  assert.equal(g.glider, true);
  assert.equal(A.animOf(g), 'glide');
  run(m, 1, () => ({ g: { my: 1 }, x: {} }));
  assert.ok(g.y > 4, 'flew up: ' + g.y.toFixed(2));
  const y1 = g.y;
  run(m, 0.5, () => ({ g: {}, x: {} }));
  assert.ok(Math.abs(g.y - y1) < 1, 'hovers (no gravity): ' + (g.y - y1).toFixed(2));
  // Ram.
  place(x, g.x + 3, g.y); x.onGround = false;
  const hp0 = x.hp;
  run(m, 0.5, () => ({ g: { mx: 1 }, x: {} }));
  assert.equal(hp0 - x.hp, C.GLIDER.ram, 'rammed once for 10');
  // Holding down sinks through one-way platforms (it used to park you on top of them).
  place(g, 13, 6.5); g.onGround = true;
  run(m, 1, () => ({ g: { my: -1 }, x: {} }));
  assert.ok(g.y < 0.01 && g.glider, 'down through the top platform to the floor: y=' + g.y.toFixed(2));
  // Hop off: gravity again.
  g.cds = {};
  stepEv(m, { g: { cast: { id: 'goblin_glider' } } });
  assert.equal(g.glider, false);
  // Meter runs out after 5 s.
  run(m, 3, () => ({ g: {}, x: {} }));
  g.cds = {}; g.meters.goblin_glider = 1;
  stepEv(m, { g: { cast: { id: 'goblin_glider' } } });
  run(m, 5.1, () => ({ g: { my: 1 }, x: {} }));
  assert.equal(g.glider, false, 'meter ran out');
  assert.ok(botsUse('goblin_glider') > 2, 'bots ride it');
});

// ---- 38. Mysterio: Illusion Fog ----
test('Illusion Fog: a 6 s dome at the aimed spot; enemies inside cast off course, Mysterio and those outside do not', () => {
  ready('mysterio_fog');
  const m = match([{ id: 'my', loadout: ['mysterio_fog', 'reed_stretch'] }, { id: 'in', loadout: ['reed_stretch'] }, { id: 'out', loadout: ['reed_stretch'] }]);
  const [my, inn, out] = m.fighters;
  place(my, 4, 0); place(inn, 10, 0); place(out, 20, 0);
  const o = A.castOrigin(my);
  castAt(m, my, 'mysterio_fog', 10 - o.x, 1 - o.y);
  assert.equal(m.fogs.length, 1);
  assert.ok(Math.abs(m.fogs[0].x - 10) < 0.01);
  // Inside: the aim is scrambled (seeded rng; over several casts at least one goes far off).
  let off = 0;
  for (let i = 0; i < 6; i++) {
    inn.cds = {};
    const ev = stepEv(m, { in: { cast: { id: 'reed_stretch', ax: 1, ay: 0 } } });
    const c = ev.find((e) => e.type === 'cast' && e.id === 'in');
    assert.ok(ev.some((e) => e.type === 'scrambled' && e.id === 'in'));
    if (Math.abs(Math.atan2(c.ay, c.ax)) > 0.3) off++;
  }
  assert.ok(off >= 2, 'aim thrown off: ' + off);
  // Outside, and Mysterio himself (even inside his own fog): straight.
  out.cds = {};
  let ev = stepEv(m, { out: { cast: { id: 'reed_stretch', ax: -1, ay: 0 } } });
  assert.ok(!ev.some((e) => e.type === 'scrambled'));
  place(my, 10.5, 0); my.cds = {};
  ev = stepEv(m, { my: { cast: { id: 'reed_stretch', ax: 1, ay: 0 } } });
  assert.ok(!ev.some((e) => e.type === 'scrambled'), 'his own fog does not fool him');
  run(m, C.FOG.life, () => ({ my: {}, in: {}, out: {} }));
  assert.equal(m.fogs.length, 0, 'gone after 6 s');
  assert.ok(botsUse('mysterio_fog') > 2);
});

// ===== playtest fixes (2026-11-30) =====
test('playtest fix: the hit that knocks out an Ultron does not web / freeze / hex / root his new body, and lightning chains from where he fell', () => {
  for (const [id, aim] of [['spidey_web', [1, 0.05]], ['iceman_ice', [1, 0.05]], ['groot_roots', [1, 0]], ['wanda_hex', [1, 0.05]]]) {
    const m = match([{ id: 'a', loadout: [id] }, { id: 'u', loadout: ['ultron_upload'] }]);
    const [a, u] = m.fighters;
    place(a, 4, 0); place(u, 7, 0); u.hp = 1;
    castAt(m, a, id, aim[0], aim[1]);
    run(m, 0.4, () => ({ a: {}, u: {} }));
    assert.equal(u.uploaded, true, id + ': uploaded');
    assert.ok(u.rootT === 0 && u.frozenT === 0 && !u.hex, `${id}: new body is free (root ${u.rootT}, frozen ${u.frozenT}, hex ${!!u.hex})`);
  }
  const m = match([{ id: 't', loadout: ['thor_mjolnir'] }, { id: 'u', loadout: ['ultron_upload'] }, { id: 'b' }]);
  const [t, u, b] = m.fighters;
  place(t, 3, 0); place(u, 6, 0); place(b, 8, 0); u.hp = 1;
  castAt(m, t, 'thor_mjolnir', 1, -0.05);
  assert.equal(u.uploaded, true);
  assert.ok(b.hp < C.MAX_HP, 'the chain jumped from where Ultron fell to the fighter next to him');
});

test('playtest fix: the glider stops while rooted / frozen; a frozen Hulk cannot punch or cast', () => {
  const m = match([{ id: 'g', loadout: ['goblin_glider'] }, { id: 's', loadout: ['spidey_web'] }]);
  const [g, s] = m.fighters;
  place(g, 10, 3); place(s, 4, 3); s.onGround = true;
  stepEv(m, { g: { cast: { id: 'goblin_glider' } } });
  castAt(m, s, 'spidey_web', 1, 0.05);
  run(m, 0.3, () => ({ g: {}, s: {} }));
  assert.ok(g.rootT > 0, 'webbed on the glider');
  const p = [g.x, g.y];
  run(m, 0.5, () => ({ g: { mx: 1, my: 1 }, s: {} }));
  assert.ok(Math.hypot(g.x - p[0], g.y - p[1]) < 0.05, 'stuck in the web');
  // Frozen Hulk.
  const m2 = match([{ id: 'h', loadout: ['hulk_rage', 'ironman_suit'] }, { id: 'i', loadout: ['iceman_ice'] }]);
  const [h, i] = m2.fighters;
  place(h, 10, 0); place(i, 6, 0);
  stepEv(m2, { h: { cast: { id: 'hulk_rage' } } });
  castAt(m2, i, 'iceman_ice', 1, 0.05);
  run(m2, 0.6, () => ({ h: {}, i: {} }));
  assert.ok(h.frozenT > 0 && h.hitstun === 0, 'frozen but his stun already ran out');
  const ev = [];
  for (let k = 0; k < 10; k++) ev.push(...stepEv(m2, { h: { punch: k % 2 === 0, cast: { id: 'ironman_suit', ax: -1, ay: 0 } }, i: {} }));
  assert.ok(!ev.some((e) => (e.type === 'punch' || e.type === 'cast') && e.id === 'h'), 'no punch or cast while frozen');
});

test('playtest fix: Drax standing still does not drain or switch off Sue’s invisibility; Sue’s toggle takes over cleanly', () => {
  const m = match([{ id: 'd', loadout: ['drax_still', 'sue_invis'] }, { id: 'x' }]);
  const [d, x] = m.fighters;
  place(d, 5, 0); place(x, 22, 0);
  let toggles = 0;
  for (let k = 0; k < 12 * 60; k++) for (const e of stepEv(m, { d: {}, x: {} })) if (e.type === 'toggle') toggles++;
  assert.equal(toggles, 0, 'no surprise toggles');
  assert.equal(d.invis, true);
  assert.equal(d.meters.sue_invis, 1, 'Sue’s meter untouched');
  // Pressing Sue’s power now makes it hers: the meter drains and pressing again ends it.
  stepEv(m, { d: { cast: { id: 'sue_invis' } } });
  assert.equal(d.draxInvis, false);
  run(m, 1, () => ({ d: {}, x: {} }));
  assert.ok(d.meters.sue_invis < 0.9, 'Sue’s meter drains now');
});

test('playtest fix: Luke Cage is not stunned by a hex fling; bombs and blasts still go off on a spawn shield; no recoil slide while rooted', () => {
  const m = match([{ id: 'w', loadout: ['wanda_hex'] }, { id: 'l', loadout: ['cage_skin'] }]);
  const [w, l] = m.fighters;
  place(w, 6, 0); place(l, 9, 0);
  castAt(m, w, 'wanda_hex', 1, 0.05);
  let maxStun = 0;
  for (let k = 0; k < 120; k++) { stepEv(m, { w: {}, l: {} }); maxStun = Math.max(maxStun, l.hitstun); }
  assert.equal(maxStun, 0);
  // Pumpkin into a spawn shield: it still explodes on the people next to them.
  const m2 = match([{ id: 'g', loadout: ['goblin_bombs'] }, { id: 's' }, { id: 'n' }]);
  const [g, s, n] = m2.fighters;
  place(g, 4, 0); place(s, 7, 0); place(n, 7.7, 0); s.shield = 2;
  castAt(m2, g, 'goblin_bombs', 1, 0);
  run(m2, 0.5, () => ({ g: {}, s: {}, n: {} }));
  assert.equal(s.hp, C.MAX_HP, 'shielded one unhurt');
  assert.equal(n.hp, C.MAX_HP - C.PUMPKIN.dmg, 'neighbour caught in the blast');
  // Rooted Rocket doesn't slide from the recoil.
  const m3 = match([{ id: 'r', loadout: ['rocket_gun'] }, { id: 'z' }]);
  const r = m3.fighters[0];
  place(r, 10, 0); place(m3.fighters[1], 22, 9.5); r.rootT = 1;
  castAt(m3, r, 'rocket_gun', 1, 0);
  run(m3, 0.3, () => ({ r: {} }));
  assert.ok(Math.abs(r.x - 10) < 0.01, 'stayed put: ' + r.x);
});

// ---- all together ----
test('every power together: 12 bots on random loadouts across seeds — no crash, nobody leaves the room, matches finish, every power gets used', () => {
  assert.equal(A.ABILITIES.filter((a) => !a.ready).length, 0, 'all powers switched on');
  const used = new Set();
  for (const seed of [1, 2, 3, 4, 5, 6]) {
    const rng = A.makeRng(seed * 101);
    const players = Array.from({ length: 12 }, (_, i) => ({ id: 'b' + i, isBot: true, botSkill: ['easy', 'normal', 'hard'][i % 3], loadout: A.randomLoadout(rng) }));
    for (const p of players) assert.equal(A.checkLoadout(p.loadout).ok, true);
    const m = A.createMatch({ seed, players, stocks: 2, timeLimit: 300 });
    for (let i = 0; i < 300 * 60 && !m.ended; i++) {
      for (const e of A.step(m, {}, C.DT)) if ((e.type === 'cast' || (e.type === 'toggle' && e.on)) && e.ability) used.add(e.ability);
      if (i % 30 !== 0) continue;
      for (const f of A.targets(m)) {
        if (!f.alive) continue;
        assert.ok(Number.isFinite(f.x) && Number.isFinite(f.y) && Number.isFinite(f.hp), `seed ${seed}: ${f.id} bad numbers`);
        assert.ok(f.x >= -1e-6 && f.x <= ROOM.w + 1e-6 && f.y >= -1e-6 && f.y + A.hOf(f) <= ROOM.h + 1e-6, `seed ${seed}: ${f.id} out of the room (${f.x.toFixed(2)}, ${f.y.toFixed(2)})`);
      }
      for (const p of m.projectiles) assert.ok(Number.isFinite(p.x) && Number.isFinite(p.y), 'projectile bad numbers');
    }
    assert.equal(m.ended, true, `seed ${seed} finished`);
  }
  const actives = A.ABILITIES.filter((a) => a.kind === 'active').map((a) => a.id);
  // A power rare in the random kits gets its own short bot match (random kits can miss one).
  for (const id of actives.filter((x) => !used.has(x))) if (botsUse(id, [], 40) > 0) used.add(id);
  const unused = actives.filter((id) => !used.has(id));
  assert.deepEqual(unused, [], 'bots used every active power');
});

// ===== step 8: rooms =====
test('rooms: Classic / Avengers Tower / Sanctum are well formed (spawns on a surface, clear of walls, bulb inside), unknown → Classic', () => {
  assert.deepEqual(A.ROOM_IDS, ['classic', 'tower', 'sanctum']);
  assert.equal(A.createMatch({ seed: 1, players: [{ id: 'a' }], room: 'nope' }).roomId, 'classic');
  for (const id of A.ROOM_IDS) {
    const R = A.ROOMS[id];
    assert.ok(R.spawns.length >= 12, id + ' has 12 spawns');
    const m = A.createMatch({ seed: 1, players: R.spawns.map((_, i) => ({ id: 'p' + i })), room: id });
    assert.equal(m.roomId, id);
    for (const f of m.fighters) {
      const b = A.box(f);
      assert.ok(b.x >= 0 && b.x + b.w <= R.w && b.y >= 0 && b.y + b.h <= R.h, `${id}: ${f.id} spawns inside`);
      assert.ok(!R.solids.some((r) => b.x < r.x + r.w - 1e-6 && b.x + b.w > r.x + 1e-6 && b.y < r.y + r.h - 1e-6 && b.y + b.h > r.y + 1e-6), `${id}: ${f.id} spawns clear of walls`);
      const onSurface = f.y === 0 || R.thins.some((p) => Math.abs(p.y - f.y) < 1e-6 && f.x >= p.x && f.x <= p.x + p.w) || R.solids.some((r) => r.inner && Math.abs(r.y + r.h - f.y) < 1e-6);
      assert.ok(onSurface, `${id}: ${f.id} spawns on something`);
    }
    assert.ok(R.bulb.x > 0 && R.bulb.x < R.w && R.bulb.y > 0 && R.bulb.y < R.h, id + ': bulb inside');
    // A Radar Sense bot breaks the bulb in every room.
    const mb = A.createMatch({ seed: 3, players: [{ id: 'dd', isBot: true, botSkill: 'hard', loadout: ['dd_radar'] }, { id: 'x' }], room: id });
    place(mb.fighters[1], R.w - 1, 0);
    let broke = false;
    for (let i = 0; i < 40 * 60 && !broke; i++) for (const e of A.step(mb, { x: {} }, C.DT)) if (e.type === 'bulbBreak') broke = true;
    assert.ok(broke, id + ': the radar bot reached and broke the bulb');
  }
});

test('Sanctum pillars: solid from the side, standable on top, teleports never leave you inside one, roots run along the top', () => {
  const R = A.ROOMS.sanctum;
  const pillar = R.solids.find((r) => r.inner);
  const m = A.createMatch({ seed: 1, room: 'sanctum', players: [{ id: 'a', loadout: ['nightcrawler_bamf', 'groot_roots'] }, { id: 'z' }] });
  const [a, z] = m.fighters;
  place(a, pillar.x - 2, 0); place(z, 28, 0);
  run(m, 1.5, () => ({ a: { mx: 1 }, z: {} }));
  assert.ok(a.x + A.hwOf(a) <= pillar.x + 1e-6, 'stopped by the pillar: ' + a.x.toFixed(2));
  // Jump + double jump: lands on top.
  run(m, 1.5, (k) => ({ a: { mx: 1, jump: k === 0 || k === 22 }, z: {} }));
  // (keep walking on top or over; it must never be inside)
  const b = A.box(a);
  assert.ok(!(b.x < pillar.x + pillar.w && b.x + b.w > pillar.x && b.y < pillar.y + pillar.h && b.y + b.h > pillar.y), 'never inside');
  // Blink straight into the pillar → pushed out.
  place(a, 5, 0); a.cds = {};
  const o = A.castOrigin(a);
  castAt(m, a, 'nightcrawler_bamf', pillar.x + pillar.w / 2 - o.x, 1.5 - o.y);
  const b2 = A.box(a);
  assert.ok(!(b2.x < pillar.x + pillar.w - 1e-6 && b2.x + b2.w > pillar.x + 1e-6 && b2.y < pillar.y + pillar.h - 1e-6 && b2.y + b2.h > pillar.y + 1e-6), 'blink pushed out of the pillar: ' + a.x.toFixed(2) + ',' + a.y.toFixed(2));
  // Standing on the pillar top, Groot's roots run along it and stop at its edge.
  place(a, pillar.x + 0.4, pillar.y + pillar.h); a.onGround = true; a.cds = {};
  castAt(m, a, 'groot_roots', 1, 0);
  assert.equal(m.projectiles.filter((p) => p.kind === 'roots').length, 1, 'roots on the pillar top');
  run(m, 0.3, () => ({ a: {}, z: {} }));
  assert.equal(m.projectiles.filter((p) => p.kind === 'roots').length, 0, 'gone at the pillar edge');
});
