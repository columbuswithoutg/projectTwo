/************************************************
 * ARENA LOGIC — the rules of the /arena hero fight (pure, no DOM, no THREE)
 *
 * One closed room with Smash-style platforms. Fighters run, double jump,
 * wall slide, drop through thin platforms and punch; powers are picked
 * before the match (docs/ARENA-DESIGN.md). Each fighter has 100 HP per life
 * and a number of lives (stocks); the last one with lives left wins.
 *
 * The Daredevil bulb hangs over the top platform. A fighter with Radar Sense
 * who punches it puts the room in the dark for C.BULB_DARK seconds; it then
 * relights and can't be broken for C.BULB_LOCK seconds.
 *
 * POWERS. Every power is a row in ABILITIES (cost, aim type, cooldown…) plus
 * its behaviour below (`cast…` for what pressing it does, the per-tick
 * status code in stepFighter for what it keeps doing). Aim types:
 *   line   — a direction (skill shot / dash / beam); a quick tap aims at the
 *            nearest enemy you can see
 *   point  — a spot within range (Strange's portals)
 *   self   — no aim, pressing it is the whole thing (toggles, decoys…)
 * `tap: 'alt'` gives a quick tap its own meaning instead of auto-aim
 * (Cap: tap raises / lowers the shield, aimed release throws it).
 * Toggles run on a meter (C.METER) that drains while on and refills while
 * off. A power is only offered once `ready` — each is switched on with its
 * own test (test/arena-logic.test.js), one at a time.
 *
 * Shared by:
 *   js/arena.js      — the /arena page (runs the match locally against bots)
 *   (later) the server, which will run online matches with the same rules.
 *
 * Units are metres and seconds, y points UP, a fighter's (x, y) is the
 * middle of its feet. step() mutates the match in place (it's a game loop)
 * and returns the events of that tick for sounds/effects.
 *
 * UMD-ish: window.ArenaLogic in the browser, module.exports under Node
 * (same pattern as scene-guess-logic.js).
 ************************************************/
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.ArenaLogic = api;
})(typeof self !== 'undefined' ? self : typeof globalThis !== 'undefined' ? globalThis : this, function () {

  // Every tunable number in one place.
  const C = {
    DT: 1 / 60,
    GRAVITY: 30,
    MAX_FALL: 17,
    FAST_FALL: 24,           // fall speed while holding down in the air
    RUN: 7.5,
    GROUND_ACCEL: 70,
    AIR_ACCEL: 38,
    JUMP_V: 11.5,
    DOUBLE_JUMP_V: 10.5,
    COYOTE: 0.1,             // seconds after leaving a ledge you can still ground-jump
    JUMP_BUFFER: 0.12,       // a jump pressed this early before landing still fires
    WALL_SLIDE: 2.6,         // max fall speed while sliding down a wall
    WALL_JUMP_VX: 7.5,
    WALL_JUMP_VY: 10.5,
    DROP_TIME: 0.25,         // thin platforms are ignored this long after dropping
    HW: 0.35,                // fighter half width (normal size)
    H: 1.8,                  // fighter height (normal size)
    MAX_HP: 100,
    STOCKS: 3,
    RESPAWN: 3,
    SPAWN_SHIELD: 2,
    KILL_CREDIT: 5,          // a hit this recent still earns the knock-out
    TIME_LIMIT: 420,
    PUNCH: { dmg: 12, cooldown: 0.42, active: 0.08, length: 0.22, reach: 1.15, knockX: 6.5, knockY: 4.5, hitstun: 0.3 },
    UPPUNCH: { dmg: 11, reach: 1.2, knockX: 1.5, knockY: 9.5 },
    BULB_DARK: 10,
    BULB_LOCK: 25,
    DARK_SIGHT: 3.5,         // how far a fighter WITHOUT Radar Sense sees in the dark
    AUTO_AIM_RANGE: 1.4,     // a quick tap targets enemies up to range × this

    // ----- powers -----
    WEB: { speed: 20, dmg: 9, root: 1.5, r: 0.28 },
    // Toggles: seconds to drain a full meter while on / refill it while off;
    // `min` = how full it must be to switch on.
    METER: {
      hulk_rage:    { drain: 8, fill: 12, min: 0.3 },
      cap_shield:   { drain: 3, fill: 4, min: 0.2 },
      sue_invis:    { drain: 5, fill: 6, min: 0.3 },
      vision_phase: { drain: 3, fill: 6, min: 0.4 },
      goblin_glider: { drain: 5, fill: 6, min: 0.3 },
      antman_size:  { drain: 6, fill: 6, min: 0.3 },   // only the giant size drains
    },
    // Flight while holding jump in the air (after the double jump, or falling).
    FLY: {
      thor_mjolnir:  { fuel: 1.2, accel: 46, maxUp: 8 },
      ironman_suit:  { fuel: 2.5, accel: 52, maxUp: 9 },
      torch_flame:   { fuel: 3.0, accel: 46, maxUp: 8 },
      falcon_wings:  { fuel: 1.0, accel: 42, maxUp: 7, glide: 2.2 },
      storm_weather: { fuel: 2.0, accel: 44, maxUp: 8 },
      magneto_metal: { fuel: 3.0, accel: 40, maxUp: 7 },
      refill: 1.5,           // seconds on the ground to refill a full tank
    },
    THOR: { dmg: 14, chainDmg: 8, chains: 2, chainRange: 4, stun: 0.45, width: 0.7 },
    BEAM: { time: 1.0, tick: 0.2, dmg: 5, width: 0.6, knock: 2.5 },
    HEX: { dmg: 12, lift: 0.8, liftSpeed: 2.2, fling: 16, slam: 10, width: 0.7 },
    HULK: { scale: 1.35, punchMul: 1.75, knockMul: 1.8, takeMul: 0.4, knockTakeMul: 0.15, speed: 1.15 },
    REPULSOR: { speed: 28, dmg: 8, knock: 4.5, r: 0.25 },
    PORTAL: { life: 15, r: 0.75, immune: 0.8 },
    DASH: { speed: 22, dmg: 12, kineticMax: 16, kineticShare: 0.25 },
    DECOY: { count: 2, life: 6 },
    SHIELD: { speed: 18, dmg: 12, bounces: 2, returnSpeed: 20, maxLife: 3, r: 0.45, blockSpeed: 0.5 },
    WOLVIE: { regen: 3 },
    ARROW: { speed: 24, dmg: 7, blastR: 1.2, blastDmg: 5, turn: 4, cone: 1.05, r: 0.2 },
    FIREBALL: { speed: 16, dmg: 8, blastR: 1.2, blastDmg: 4, r: 0.32 },
    INVIS_SEEN: 1.2,         // an invisible fighter is still seen this close
    STRETCH: { dmg: 11, knock: 7.5, width: 0.7, show: 0.25 },
    PHASE: { speed: 5.5 },
    BITE: { speed: 26, dmg: 5, stun: 0.6, r: 0.18 },
    GRAPPLE: { speed: 16, maxTime: 0.9, arrive: 0.6 },
    BOOTS: { speed: 14, momentum: 0.35 },
    ANT: { tiny: 0.5, giant: 1.6, tinySpeed: 1.35, tinyPunch: 0.7, giantSpeed: 0.85, giantTake: 0.5, stompR: 2.2, stompDmg: 16 },
    REDWING: { speed: 12, dmg: 7, turn: 3, cone: 1.6, r: 0.25 },
    // ----- step 7, batch 1 (street) -----
    CLUB: { speed: 19, dmg: 8, bounces: 1, r: 0.22, life: 1.4 },
    // Iron Fist: charge while the button is held (slowed), release to punch.
    CHI: { maxT: 1.5, minDmg: 10, maxDmg: 30, minKnock: 6, maxKnock: 18, reach: 1.9, width: 0.8, slow: 0.45, autoRelease: 3, lunge: 5, hitstun: 0.35, cancelCd: 1 },
    CAGE: { projMul: 0.5 },
    MOON: { punchMul: 1.4, takeMul: 0.8, knightSpeed: 1.25 },
    // ----- step 7, batch 2 (mutants) -----
    STORM: { warn: 0.5, r: 1.3, dmg: 22, stun: 0.6, gustR: 2.8, gustDmg: 4, gustKnock: 11 },
    OPTIC: { dmg: 15, knock: 11, width: 0.5, show: 0.18 },
    DEBRIS: { speed: 18, dmg: 6, count: 3, spread: 0.16, r: 0.22 },
    BAMF: { strike: 15, knock: 6, behind: 0.8, immune: 0.4, stun: 0.5, guard: 0.4, back: 0.35 },   // back: hit-and-run return   // guard: untouchable in the smoke
    UPLOAD: { hp: 50 },      // Ultron's new body starts half built
    TK: { half: 0.62, dmg: 10, knock: 12 },
    ICE: { speed: 20, dmg: 8, freeze: 1, r: 0.24, ledgeW: 3.2, ledgeUp: 1.8, ledgeLife: 6, ledgeAhead: 0.6 },
    // ----- step 7, batch 3 (cosmic) -----
    DRAX: { still: 2 },
    ROCKET: { speed: 22, dmg: 10, blastR: 1.5, blastDmg: 8, recoil: 6, r: 0.3 },
    ROOTS: { speed: 14, dmg: 4, hold: 1.5, r: 0.3, up: 0.4 },
    // ----- step 7, batch 4 (villains) -----
    SNAP: { need: 120, dmg: 50 },          // damage dealt + taken to fill the meter; HP every enemy loses
    PUMPKIN: { speed: 13, lift: 3, gravity: 22, r: 0.26, blastR: 1.9, dmg: 16, fuse: 2.5, bounce: 0.55 },
    GLIDER: { speed: 9, accel: 40, ramSpeed: 5, ram: 10, ramKnock: 9, ramEvery: 0.8 },
    FOG: { r: 2.6, life: 6, scramble: 1.4 },   // up > r: the hitbox must clear the floor
  };

  // The rooms. Rects are { x, y, w, h } with (x, y) the bottom-left corner.
  // `solids` block from every side (`inner: true` = a pillar inside the room,
  // the rest are the floor, walls and ceiling); `thins` are one-way platforms
  // (land on top, jump up through, hold down + jump to drop through).
  // Every rule reads the room of the match being stepped (R, set by step()).
  const CLASSIC = {
    id: 'classic', name: 'Classic',
    w: 26,
    h: 14,
    solids: [
      { x: -1, y: -2, w: 28, h: 2 },   // floor (top at y = 0)
      { x: -1, y: -2, w: 1, h: 17 },   // left wall
      { x: 26, y: -2, w: 1, h: 17 },   // right wall
      { x: -1, y: 14, w: 28, h: 1 },   // ceiling
    ],
    thins: [
      { x: 1.5, y: 3, w: 6.5 },        // low left
      { x: 18, y: 3, w: 6.5 },         // low right
      { x: 8.5, y: 6.5, w: 9 },        // top middle (the bulb hangs over it)
      { x: 2.5, y: 9.5, w: 5 },        // high left
      { x: 18.5, y: 9.5, w: 5 },       // high right
    ],
    spawns: [
      { x: 4, y: 0 }, { x: 22, y: 0 }, { x: 13, y: 6.5 }, { x: 4.5, y: 3 },
      { x: 21.5, y: 3 }, { x: 5, y: 9.5 }, { x: 21, y: 9.5 }, { x: 9, y: 0 },
      { x: 17, y: 0 }, { x: 10.5, y: 6.5 }, { x: 15.5, y: 6.5 }, { x: 13, y: 0 },
    ],
    bulb: { x: 13, y: 11.3, r: 0.35 },
    THIN_T: 0.35,            // how thick thin platforms are drawn (grapple lines catch the underside)
  };

  // Avengers Tower: tall and narrow, ledges stacked all the way up (flyers shine).
  const TOWER = {
    id: 'tower', name: 'Avengers Tower',
    w: 16,
    h: 21,
    solids: [
      { x: -1, y: -2, w: 18, h: 2 },
      { x: -1, y: -2, w: 1, h: 24 },
      { x: 16, y: -2, w: 1, h: 24 },
      { x: -1, y: 21, w: 18, h: 1 },
    ],
    thins: [
      { x: 1.2, y: 3.2, w: 5 },  { x: 9.8, y: 3.2, w: 5 },
      { x: 5, y: 6.5, w: 6 },
      { x: 1, y: 9.8, w: 4.6 },  { x: 10.4, y: 9.8, w: 4.6 },
      { x: 5, y: 13.1, w: 6 },   // the bulb hangs over this one
      { x: 1, y: 16.4, w: 4.6 }, { x: 10.4, y: 16.4, w: 4.6 },
    ],
    spawns: [
      { x: 3, y: 0 }, { x: 13, y: 0 }, { x: 8, y: 6.5 }, { x: 3.5, y: 3.2 },
      { x: 12.5, y: 3.2 }, { x: 3, y: 9.8 }, { x: 13, y: 9.8 }, { x: 8, y: 13.1 },
      { x: 3, y: 16.4 }, { x: 13, y: 16.4 }, { x: 8, y: 0 }, { x: 5.5, y: 0 },
    ],
    bulb: { x: 8, y: 17.9, r: 0.35 },
    THIN_T: 0.35,
  };
  // Sanctum: a wide, low hall with two pillars to hide behind and stand on.
  const SANCTUM = {
    id: 'sanctum', name: 'Sanctum',
    w: 30,
    h: 10,
    solids: [
      { x: -1, y: -2, w: 32, h: 2 },
      { x: -1, y: -2, w: 1, h: 13 },
      { x: 30, y: -2, w: 1, h: 13 },
      { x: -1, y: 10, w: 32, h: 1 },
      { x: 9, y: 0, w: 1.6, h: 3.6, inner: true },     // left pillar
      { x: 19.4, y: 0, w: 1.6, h: 3.6, inner: true },  // right pillar
    ],
    thins: [
      { x: 1.5, y: 3, w: 5.5 },  { x: 23, y: 3, w: 5.5 },
      { x: 11.5, y: 5.5, w: 7 },   // the bulb hangs over this one
    ],
    spawns: [
      { x: 3, y: 0 }, { x: 27, y: 0 }, { x: 15, y: 0 }, { x: 4, y: 3 },
      { x: 26, y: 3 }, { x: 15, y: 5.5 }, { x: 9.8, y: 3.6 }, { x: 20.2, y: 3.6 },
      { x: 6, y: 0 }, { x: 24, y: 0 }, { x: 12.8, y: 5.5 }, { x: 17.2, y: 5.5 },
    ],
    bulb: { x: 15, y: 9.1, r: 0.35 },
    THIN_T: 0.35,
  };
  const ROOMS = { classic: CLASSIC, tower: TOWER, sanctum: SANCTUM };
  const ROOM_IDS = Object.keys(ROOMS);
  let R = CLASSIC;   // the room of the match being stepped
  function roomOf(m) { return (m && ROOMS[m.roomId]) || CLASSIC; }
  // The renderer calls this before using room-reading helpers on its match.
  function useRoom(m) { R = roomOf(m); return R; }

  // Every planned power (docs/ARENA-DESIGN.md). Actives take one of
  // MAX_ACTIVE slots; passives don't. `ready` = built and offered.
  const BUDGET = 12;
  const MAX_ACTIVE = 4;
  const ABILITIES = [
    { id: 'dd_radar', hero: 'Daredevil', name: 'Radar Sense', kind: 'passive', cost: 3, ready: true,
      blurb: 'Punch the bulb to black out the room; you see everyone as radar outlines in the dark (invisible fighters too).' },
    { id: 'spidey_web', hero: 'Spider-Man', name: 'Web Shooters', kind: 'active', cost: 2, ready: true,
      aim: 'line', range: 9, cooldown: 3.5,
      blurb: 'Aimed web shot: 9 damage and the target is stuck in place for 1.5 s.' },
    { id: 'thor_mjolnir', hero: 'Thor', name: 'Mjolnir', kind: 'active', cost: 6, ready: true,
      aim: 'line', range: 8, cooldown: 5,
      blurb: 'Aimed chain lightning: 14 damage and a short stun, jumping to 2 more enemies nearby. Hold jump in the air to fly briefly.' },
    { id: 'cm_beam', hero: 'Captain Marvel', name: 'Photon Beam', kind: 'active', cost: 5, ready: true,
      aim: 'line', range: 14, cooldown: 6,
      blurb: 'A 1-second beam that pierces everyone in its line (5 damage every 0.2 s). You stand still while firing.' },
    { id: 'wanda_hex', hero: 'Scarlet Witch', name: 'Hex Grab', kind: 'active', cost: 6, ready: true,
      aim: 'line', range: 9, cooldown: 7,
      blurb: 'Grabs the first enemy in line (12 damage), lifts them, then flings them the way you aimed; +10 if they slam into a wall.' },
    { id: 'hulk_rage', hero: 'Hulk', name: 'Rage', kind: 'active', cost: 5, ready: true,
      aim: 'self', cooldown: 0.5, toggle: true,
      blurb: 'Turn into the Hulk while the meter lasts (8 s): bigger, faster, punches for 21 with huge knockback, takes 60% less damage, barely knocked back. Press again to calm down.' },
    { id: 'ironman_suit', hero: 'Iron Man', name: 'Suit', kind: 'active', cost: 5, ready: true,
      aim: 'line', range: 12, cooldown: 1.2,
      blurb: 'Fast repulsor blasts (8 damage), and the best flight: hold jump in the air.' },
    { id: 'strange_portals', hero: 'Doctor Strange', name: 'Portals', kind: 'active', cost: 3, ready: true,
      aim: 'point', range: 10, cooldown: 1,
      blurb: 'Place two linked portals (aim where); anyone who steps into one comes out of the other. They last 15 s; a third replaces the oldest.' },
    { id: 'panther_dash', hero: 'Black Panther', name: 'Kinetic Dash', kind: 'active', cost: 3, ready: true,
      aim: 'line', range: 6, cooldown: 3.5,
      blurb: 'Dash through enemies for 12 damage, plus a quarter of the damage you took since your last dash (up to +16).' },
    { id: 'loki_decoys', hero: 'Loki', name: 'Decoys', kind: 'active', cost: 2, ready: true,
      aim: 'self', cooldown: 9,
      blurb: 'Two copies of you run off for 6 s. Bots chase them; one hit pops a copy.' },
    { id: 'cap_shield', hero: 'Captain America', name: 'Shield', kind: 'active', cost: 3, ready: true,
      aim: 'line', range: 10, cooldown: 3, tap: 'alt',
      blurb: 'Aim and release to throw it (12 damage, bounces off walls, comes back). Quick tap raises it: blocks everything from the front and bounces shots back, at half speed.' },
    { id: 'wolvie_heal', hero: 'Wolverine', name: 'Healing Factor', kind: 'passive', cost: 2, ready: true,
      blurb: 'Heal 3 HP every second.' },
    { id: 'hawkeye_arrow', hero: 'Hawkeye', name: 'Homing Arrow', kind: 'active', cost: 2, ready: true,
      aim: 'line', range: 12, cooldown: 2.5,
      blurb: 'An arrow that curves toward enemies (7 damage) and bursts for 5 more around them.' },
    { id: 'torch_flame', hero: 'Human Torch', name: 'Flame On', kind: 'active', cost: 4, ready: true,
      aim: 'line', range: 10, cooldown: 1.5,
      blurb: 'Fireballs (8 damage + a small burst) and long flame flight: hold jump in the air.' },
    { id: 'sue_invis', hero: 'Invisible Woman', name: 'Invisibility', kind: 'active', cost: 3, ready: true,
      aim: 'self', cooldown: 0.5, toggle: true,
      blurb: 'Turn invisible while the meter lasts (5 s): only seen up close or by radar; bots and homing shots lose you. Attacking ends it.' },
    { id: 'reed_stretch', hero: 'Mr. Fantastic', name: 'Stretch Punch', kind: 'active', cost: 2, ready: true,
      aim: 'line', range: 4.5, cooldown: 1.2,
      blurb: 'A punch that reaches 4.5 m in any direction: 11 damage and big knockback.' },
    { id: 'vision_phase', hero: 'Vision', name: 'Phase', kind: 'active', cost: 4, ready: true,
      aim: 'self', cooldown: 0.5, toggle: true,
      blurb: 'Phase while the meter lasts (3 s): float freely through platforms, nothing can hurt you, but you can’t attack.' },
    { id: 'widow_bite', hero: 'Black Widow', name: "Widow's Bite", kind: 'active', cost: 2, ready: true,
      aim: 'line', range: 9, cooldown: 2.5,
      blurb: 'A fast dart: 5 damage and a 0.6 s stun.' },
    { id: 'widow_grapple', hero: 'Black Widow', name: 'Grapple Line', kind: 'active', cost: 1, ready: true,
      aim: 'line', range: 10, cooldown: 3,
      blurb: 'Fire a line at a wall, ceiling or platform and get reeled to it.' },
    { id: 'starlord_boots', hero: 'Star-Lord', name: 'Rocket Boots', kind: 'active', cost: 2, ready: true,
      aim: 'line', range: 5, cooldown: 2.5,
      blurb: 'A rocket burst the way you aim (gives your double jump back).' },
    { id: 'antman_size', hero: 'Ant-Man', name: 'Size Shift', kind: 'active', cost: 3, ready: true,
      aim: 'self', cooldown: 0.6,
      blurb: 'Cycle tiny (half size, 35% faster, weaker punches) → giant (takes half damage, punches stomp the ground around you; 6 s meter) → normal.' },
    { id: 'falcon_wings', hero: 'Falcon', name: 'Wings + Redwing', kind: 'active', cost: 3, ready: true,
      aim: 'line', range: 9, cooldown: 3,
      blurb: 'Redwing drone shots that chase enemies (7 damage). Wings: hold jump while falling to glide, plus a short flight.' },
    // ----- step 7, batch 1: street -----
    { id: 'dd_club', hero: 'Daredevil', name: 'Billy Club', kind: 'active', cost: 2, ready: true,
      aim: 'line', range: 11, cooldown: 2.5,
      blurb: 'Throw the club: 8 damage per hit. It flies through enemies and ricochets off one wall, so it can hit the same fighter on the way back.' },
    { id: 'ironfist_chi', hero: 'Iron Fist', name: 'Chi Punch', kind: 'active', cost: 4, ready: true,
      aim: 'line', range: 1.9, cooldown: 3, charge: true,
      blurb: 'Hold to charge (up to 1.5 s, your fist glows gold, you move slower), release to punch the way you aim: 10 to 30 damage and huge knockback. Breaks a raised shield. A hit while charging stops it.' },
    { id: 'cage_skin', hero: 'Luke Cage', name: 'Unbreakable', kind: 'passive', cost: 4, ready: true,
      blurb: 'Shots and blasts do half damage, and nothing can stun, web or root you. Punches still hurt.' },
    { id: 'moon_switch', hero: 'Moon Knight', name: 'Switch', kind: 'active', cost: 3, ready: true,
      aim: 'self', cooldown: 1.5,
      blurb: 'Swap between two forms. Moon Knight: punches 40% harder and takes 20% less damage. Mr. Knight: 25% faster with an extra air jump.' },
    // ----- step 7, batch 2: mutants -----
    { id: 'storm_weather', hero: 'Storm', name: 'Weather', kind: 'active', cost: 6, ready: true,
      aim: 'point', range: 10, cooldown: 4, tap: 'alt',
      blurb: 'Aim at a spot: half a second later lightning strikes there (22 damage + a stun). Quick tap: a wind gust blows everyone near you away (4 damage) and turns shots back. Hold jump in the air to fly.' },
    { id: 'cyclops_optic', hero: 'Cyclops', name: 'Optic Blast', kind: 'active', cost: 4, ready: true,
      aim: 'line', range: 14, cooldown: 3.5,
      blurb: 'An instant red beam: the first enemy it touches takes 15 damage and big knockback. It bounces once off a wall, so you can bank it.' },
    { id: 'magneto_metal', hero: 'Magneto', name: 'Magnetism', kind: 'active', cost: 5, ready: true,
      aim: 'line', range: 10, cooldown: 3,
      blurb: 'Hurl 3 pieces of metal in a spread (6 damage each). Levitate: hold jump in the air to fly for 3 s.' },
    { id: 'nightcrawler_bamf', hero: 'Nightcrawler', name: 'Teleport', kind: 'active', cost: 4, ready: true,
      aim: 'point', range: 8, cooldown: 4, tap: 'alt',
      blurb: 'Aim at a spot to teleport there (up to 8 m). Quick tap: appear behind the nearest enemy, strike (15 damage and a short stun) and teleport straight back. Nothing can hurt you for a moment in the smoke.' },
    { id: 'jean_tk', hero: 'Jean Grey', name: 'Telekinetic Push', kind: 'active', cost: 4, ready: true,
      aim: 'line', range: 6, cooldown: 4,
      blurb: 'A wave of telekinesis in a cone: every enemy in it takes 10 damage and is thrown back, and enemy shots in it are wiped out.' },
    { id: 'iceman_ice', hero: 'Iceman', name: 'Ice', kind: 'active', cost: 5, ready: true,
      aim: 'line', range: 10, cooldown: 3, tap: 'alt',
      blurb: 'Aimed: a freeze blast (8 damage, frozen solid for 1 s). Quick tap: an ice ramp in front of you that you can jump up onto; it melts after 6 s.' },
    // ----- step 7, batch 3: cosmic -----
    { id: 'drax_still', hero: 'Drax', name: 'Stand Still', kind: 'passive', cost: 2, ready: true,
      blurb: 'Stand completely still for 2 s and you turn invisible (seen only up close or by radar) until you move, jump or attack.' },
    { id: 'rocket_gun', hero: 'Rocket', name: 'Big Gun', kind: 'active', cost: 4, ready: true,
      aim: 'line', range: 12, cooldown: 2.5,
      blurb: 'A heavy blaster shot: 10 damage plus an 8-damage blast around where it lands. The recoil shoves you back (shoot down in the air for a boost).' },
    { id: 'groot_roots', hero: 'Groot', name: 'Root Grab', kind: 'active', cost: 3, ready: true,
      aim: 'line', range: 9, cooldown: 4,
      blurb: 'Roots race along the floor or platform you stand on, left or right the way you aim: the first enemy standing in their path takes 4 damage and is held in place for 1.5 s.' },
    // ----- step 7, batch 4: villains -----
    { id: 'thanos_snap', hero: 'Thanos', name: 'Snap', kind: 'active', cost: 6, ready: true,
      aim: 'self', cooldown: 1,
      blurb: 'The gauntlet fills as you deal and take damage (about 40 s of fighting). When it is full, snap: every enemy loses 50 HP, and anyone it finishes turns to dust.' },
    { id: 'ultron_upload', hero: 'Ultron', name: 'Upload', kind: 'passive', cost: 4, ready: true,
      blurb: 'Once per match, when you are knocked out you upload into a new body straight away and keep the life; the new body starts on half health.' },
    { id: 'goblin_bombs', hero: 'Green Goblin', name: 'Pumpkin Bombs', kind: 'active', cost: 3, ready: true,
      aim: 'line', range: 9, cooldown: 3,
      blurb: 'Lob a pumpkin bomb: it bounces once, then explodes (16 damage to everyone near it). It also goes off on anyone it touches.' },
    { id: 'goblin_glider', hero: 'Green Goblin', name: 'Glider', kind: 'active', cost: 4, ready: true,
      aim: 'self', cooldown: 0.5, toggle: true,
      blurb: 'Ride the glider while the meter lasts (5 s): fly freely in any direction, and ramming someone at speed does 10 damage. Press again to hop off.' },
    { id: 'mysterio_fog', hero: 'Mysterio', name: 'Illusion Fog', kind: 'active', cost: 4, ready: true,
      aim: 'point', range: 9, cooldown: 8,
      blurb: 'A dome of green fog at a spot for 6 s. Enemies inside see fake Mysterios, and their aimed powers fly off in the wrong direction.' },
  ];
  const ABILITY_BY_ID = Object.fromEntries(ABILITIES.map((a) => [a.id, a]));

  // ---------- small helpers ----------
  function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
  function approach(v, t, d) { return v < t ? Math.min(v + d, t) : Math.max(v - d, t); }
  // Overlaps thinner than EPS don't count: a body pushed out of a wall sits at
  // r.x - hw, and float rounding can leave it 4e-15 "inside", which the
  // vertical pass then "resolved" by lifting a giant onto the wall's top.
  const EPS = 1e-9;
  // The room's one-way platforms plus any ice ledges in the match being stepped
  // (set at the top of step(); every collision runs inside a step).
  let curThins = null;
  function thins() { return curThins || R.thins; }
  function rectsOverlap(a, b) {
    return a.x < b.x + b.w - EPS && a.x + a.w > b.x + EPS && a.y < b.y + b.h - EPS && a.y + a.h > b.y + EPS;
  }
  // mulberry32: small seeded RNG so tests (and later the server) are repeatable.
  function makeRng(seed) {
    let s = seed >>> 0;
    return function () {
      s = (s + 0x6d2b79f5) >>> 0;
      let t = s;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  // Segment (x0,y0)+(dx,dy)·t, t∈[0,1], against a rect → entry t or null
  // (a segment that starts inside gives 0).
  function segRect(x0, y0, dx, dy, r) {
    let t0 = 0, t1 = 1;
    const ax = [[dx, x0, r.x, r.x + r.w], [dy, y0, r.y, r.y + r.h]];
    for (const [d, p, lo, hi] of ax) {
      if (Math.abs(d) < 1e-9) { if (p < lo || p > hi) return null; continue; }
      let a = (lo - p) / d, b = (hi - p) / d;
      if (a > b) { const s = a; a = b; b = s; }
      if (a > t0) t0 = a;
      if (b < t1) t1 = b;
      if (t0 > t1) return null;
    }
    return t0;
  }
  // How far along a ray (unit dir) the first solid is, up to `range`.
  function wallDist(x, y, ux, uy, range) {
    let best = range;
    for (const r of R.solids) {
      const t = segRect(x, y, ux * range, uy * range, r);
      if (t !== null && t * range < best) best = t * range;
    }
    return best;
  }

  // ---------- loadouts ----------
  // Returns { ok, cost, actives, error } for a list of ability ids.
  function checkLoadout(ids, opts) {
    const allowUnready = opts && opts.allowUnready;
    const seen = new Set();
    let cost = 0;
    let actives = 0;
    for (const id of ids || []) {
      const a = ABILITY_BY_ID[id];
      if (!a) return { ok: false, cost, actives, error: 'Unknown power: ' + id };
      if (!a.ready && !allowUnready) return { ok: false, cost, actives, error: a.name + ' is not ready yet' };
      if (seen.has(id)) return { ok: false, cost, actives, error: a.name + ' is picked twice' };
      seen.add(id);
      cost += a.cost;
      if (a.kind === 'active') actives++;
    }
    if (cost > BUDGET) return { ok: false, cost, actives, error: 'Over budget (' + cost + '/' + BUDGET + ')' };
    if (actives > MAX_ACTIVE) return { ok: false, cost, actives, error: 'Only ' + MAX_ACTIVE + ' active powers fit' };
    return { ok: true, cost, actives, error: null };
  }

  // A random legal loadout from the ready powers (bots use this).
  function randomLoadout(rng) {
    const pool = ABILITIES.filter((a) => a.ready).slice();
    const out = [];
    let cost = 0;
    let actives = 0;
    while (pool.length) {
      const i = Math.floor(rng() * pool.length);
      const a = pool.splice(i, 1)[0];
      if (rng() < 0.35) continue; // not every bot fills its budget
      if (cost + a.cost > BUDGET) continue;
      if (a.kind === 'active' && actives >= MAX_ACTIVE) continue;
      out.push(a.id);
      cost += a.cost;
      if (a.kind === 'active') actives++;
    }
    return out;
  }

  function has(f, id) { return f.loadout.indexOf(id) !== -1; }

  // ---------- match setup ----------
  function makeFighter(p, spawn) {
    const f = {
      id: p.id,
      name: p.name || p.id,
      look: p.look || null,
      isBot: !!p.isBot,
      botSkill: p.botSkill || 'normal',
      loadout: (p.loadout || []).slice(),
      x: spawn.x, y: spawn.y, vx: 0, vy: 0,
      facing: spawn.x < R.w / 2 ? 1 : -1,
      hp: C.MAX_HP,
      stocks: 0,
      onGround: true,
      groundT: 0,            // time since last on the ground (coyote time)
      jumpBuf: 0,
      airJumps: 1,
      wall: 0,               // -1 / 1 while sliding down a wall on that side
      wallHit: 0,
      dropT: 0,
      punchCd: 0,
      punchT: -1,            // time since the punch started, -1 when not punching
      punchUp: false,
      punchHit: null,        // ids already hit by this punch
      hitstun: 0,
      shield: C.SPAWN_SHIELD,
      respawnT: 0,
      alive: true,
      out: false,
      lastHitBy: null,
      lastHitT: -99,
      kills: 0,
      deaths: 0,
      dmgDealt: 0,
      prevJump: false,
      prevPunch: false,
      prevDown: false,
      cds: {},               // ability id → seconds until it can be used again
      meters: {},            // toggle id → 0..1
      fuel: 0,               // flight fuel (seconds)
      rootT: 0,              // stuck in place (Spider-Man's web)
      // statuses
      hulk: false,
      blocking: false,
      invis: false,
      phased: false,
      size: 'normal',        // Ant-Man: 'tiny' | 'normal' | 'giant'
      beam: null,            // { ux, uy, t, tickT } while firing the photon beam
      hex: null,             // { by, ux, uy, t } while lifted by a hex
      flingT: 0, flingBy: null, flingSlammed: false,
      dash: null,            // { vx, vy, t, dmg, hit: [] }
      grapple: null,         // { x, y, t }
      kinetic: 0,            // Black Panther's stored damage
      shieldOut: false,      // Cap's shield is thrown
      portalT: 0,            // immune to portals for this long
      stretchT: 0, stretchUx: 0, stretchUy: 0, stretchLen: 0,   // for drawing Reed's arm
      momentumT: 0,          // after a rocket burst: air steering can't cancel it yet
      chi: null,             // { t } while Iron Fist charges
      frozenT: 0,            // frozen solid (Iceman)
      stillT: 0, draxInvis: false,   // Drax: time standing still; invisible because of it
      snapM: 0,              // Thanos: gauntlet charge 0..1 (kept through knock-outs)
      uploaded: false,       // Ultron: the one upload is used
      glider: false, ramT: {},   // Green Goblin riding; id → match time of the last ram
      moon: has({ loadout: p.loadout || [] }, 'moon_switch') ? 'moon' : null,   // 'moon' | 'knight'
      bot: null,
    };
    for (const id in C.METER) if (has(f, id)) f.meters[id] = 1;
    f.fuel = flyStats(f) ? flyStats(f).fuel : 0;
    return f;
  }

  // players: [{ id, name, look, loadout, isBot, botSkill }]
  function createMatch(opts) {
    const o = opts || {};
    const seed = o.seed == null ? (Date.now() & 0x7fffffff) : o.seed;
    const rng = makeRng(seed);
    const stocks = clamp(Math.round(o.stocks || C.STOCKS), 1, 5);
    const roomId = ROOMS[o.room] ? o.room : 'classic';
    R = ROOMS[roomId];
    const fighters = (o.players || []).slice(0, 12).map((p, i) => {
      const f = makeFighter(p, R.spawns[i % R.spawns.length]);
      f.stocks = stocks;
      return f;
    });
    return {
      seed,
      rng,
      roomId,
      t: 0,
      timeLimit: o.timeLimit || C.TIME_LIMIT,
      mode: o.mode || 'ffa',
      stocks,
      fighters,
      decoys: [],            // Loki's copies (fighter-shaped, not in the standings)
      portals: [],           // { id, owner, x, y, life, pair }
      strikes: [],           // Storm's lightning: { id, owner, x, y, t }
      ice: [],               // Iceman's ledges (one-way platforms): { id, owner, x, y, w, life }
      fogs: [],              // Mysterio's domes: { id, owner, x, y, r, life }
      bulb: { lit: true, darkT: 0, lockT: 0, swing: 0 },
      projectiles: [],
      nextId: 1,
      ended: false,
      winner: null,
      events: [],
    };
  }

  function fighterById(m, id) {
    for (const f of m.fighters) if (f.id === id) return f;
    for (const d of m.decoys) if (d.id === id) return d;
    return null;
  }
  // Everything punches / shots can hit: the fighters and Loki's decoys.
  function targets(m) { return m.decoys.length ? m.fighters.concat(m.decoys) : m.fighters; }

  // ---------- size ----------
  function scaleOf(f) {
    if (f.hulk) return C.HULK.scale;
    if (f.size === 'tiny') return C.ANT.tiny;
    if (f.size === 'giant') return C.ANT.giant;
    return 1;
  }
  function hwOf(f) { return C.HW * scaleOf(f); }
  function hOf(f) { return C.H * scaleOf(f); }
  function speedMul(f) {
    let s = 1;
    if (f.hulk) s *= C.HULK.speed;
    if (f.size === 'tiny') s *= C.ANT.tinySpeed;
    if (f.size === 'giant') s *= C.ANT.giantSpeed;
    if (f.blocking) s *= C.SHIELD.blockSpeed;
    if (f.moon === 'knight') s *= C.MOON.knightSpeed;
    if (f.chi) s *= C.CHI.slow;
    return s;
  }
  // Air jumps a fighter gets back on landing (Mr. Knight has an extra one).
  function airJumpsOf(f) { return f.moon === 'knight' ? 2 : 1; }
  // Luke Cage can't be stunned, webbed or rooted (punches still make him flinch).
  function unbreakable(f) { return !f.isDecoy && has(f, 'cage_skin') && ABILITY_BY_ID.cage_skin.ready; }
  function flyStats(f) {
    let best = null;
    for (const id in C.FLY) {
      if (id === 'refill' || !has(f, id) || !ABILITY_BY_ID[id].ready) continue;
      const s = C.FLY[id];
      if (!best || s.fuel > best.fuel) best = Object.assign({}, s, best && best.glide ? { glide: best.glide } : {});
      else if (s.glide) best.glide = s.glide;
    }
    return best;
  }

  // ---------- visibility (the dark, invisibility) ----------
  function isDark(m) { return !m.bulb.lit; }

  // Can `viewer` see `target`? Radar Sense sees everything; otherwise an
  // invisible fighter is only seen up close, and in the dark only fighters
  // within C.DARK_SIGHT.
  function canSee(m, viewer, target) {
    if (!viewer || viewer === target) return true;
    if (has(viewer, 'dd_radar')) return true;
    const dx = target.x - viewer.x;
    const dy = (target.y + hOf(target) / 2) - (viewer.y + hOf(viewer) / 2);
    const d2 = dx * dx + dy * dy;
    if (target.invis && d2 > C.INVIS_SEEN * C.INVIS_SEEN) return false;
    if (!isDark(m)) return true;
    return d2 <= C.DARK_SIGHT * C.DARK_SIGHT;
  }

  // ---------- movement + collision ----------
  function box(f) { const hw = hwOf(f); return { x: f.x - hw, y: f.y, w: hw * 2, h: hOf(f) }; }
  function center(f) { return { x: f.x, y: f.y + hOf(f) / 2 }; }

  function moveX(f, dx) {
    f.x += dx;
    f.wallHit = 0;
    const hw = hwOf(f);
    const b = box(f);
    for (const r of R.solids) {
      if (!rectsOverlap(b, r)) continue;
      if (dx > 0) { f.x = r.x - hw; f.wallHit = 1; } else if (dx < 0) { f.x = r.x + r.w + hw; f.wallHit = -1; }
      if (f.vx * dx > 0) f.vx = 0;
      b.x = f.x - hw;
    }
  }

  function moveY(f, dy, noThins) {
    const oldY = f.y;
    const before = box(f);
    f.y += dy;
    f.onGround = false;
    const h = hOf(f);
    const b = box(f);
    for (const r of R.solids) {
      if (!rectsOverlap(b, r)) continue;
      // Already inside it before moving (a side overlap): not a floor or
      // ceiling hit — the sideways pass / clampInRoom deal with that.
      if (rectsOverlap(before, r)) continue;
      if (dy < 0) { f.y = r.y + r.h; f.onGround = true; } else if (dy > 0) { f.y = r.y - h; f.wallHit = 2; }
      f.vy = 0;
      b.y = f.y;
    }
    // One-way platforms: only catch a fighter falling onto the top from above.
    if (!noThins && dy <= 0 && f.dropT <= 0 && !f.onGround) {
      const hw = hwOf(f);
      for (const p of thins()) {
        if (f.x + hw <= p.x || f.x - hw >= p.x + p.w) continue;
        if (oldY >= p.y - 1e-6 && f.y <= p.y) {
          f.y = p.y;
          f.vy = 0;
          f.onGround = true;
          break;
        }
      }
    }
  }

  // Keep a body inside the room (growing, phasing and portals can push it into a wall).
  function clampInRoom(f) {
    const hw = hwOf(f);
    f.x = clamp(f.x, hw, R.w - hw);
    f.y = clamp(f.y, 0, R.h - hOf(f));
    if (!f.phased) outOfPillars(f);
  }
  // Teleports, growing and phasing can leave a body inside a pillar: push it
  // out the shortest way (onto the top, or to the nearer side).
  function outOfPillars(f) {
    for (const r of R.solids) {
      if (!r.inner) continue;
      const b = box(f);
      if (!rectsOverlap(b, r)) continue;
      const up = r.y + r.h - b.y;
      const left = b.x + b.w - r.x;
      const right = r.x + r.w - b.x;
      const fitsUp = r.y + r.h + b.h <= R.h;
      if (fitsUp && up <= Math.min(left, right) + 0.6) { f.y = r.y + r.h; f.vy = Math.max(0, f.vy); f.onGround = true; }
      else if (left < right && b.x - left >= 0) f.x -= left + 1e-6;
      else f.x += right + 1e-6;
    }
  }

  // Is the fighter standing on a thin platform (so it can drop through)?
  function onThin(f) {
    if (!f.onGround) return false;
    const hw = hwOf(f);
    for (const p of thins()) {
      if (Math.abs(f.y - p.y) < 1e-3 && f.x + hw > p.x && f.x - hw < p.x + p.w) return true;
    }
    return false;
  }

  // ---------- combat ----------
  function punchBox(f) {
    const s = scaleOf(f);
    const h = hOf(f);
    if (f.punchUp) {
      const r = C.UPPUNCH.reach * s;
      return { x: f.x - 0.6 * s, y: f.y + h * 0.75, w: 1.2 * s, h: r };
    }
    const r = C.PUNCH.reach * s;
    const x0 = f.facing > 0 ? f.x + 0.1 * s : f.x - 0.1 * s - r;
    return { x: x0, y: f.y + 0.33 * h, w: r, h: 0.61 * h };
  }

  // Is `src` (a point or fighter) in front of a blocking Cap?
  function blockedFrom(t, sx, vx) {
    if (!t.blocking) return false;
    if (vx != null && Math.abs(vx) > 0.01) return vx * t.facing < 0;   // a shot flying at the front
    return (sx - t.x) * t.facing > 0;
  }

  // Deal damage. o: { srcX, vx (projectile velocity), noBlock }. Returns
  // true if it landed, 'blocked' if a raised shield stopped it.
  function damage(m, target, attacker, dmg, kx, ky, stun, o) {
    o = o || {};
    if (!target.alive || target.shield > 0 || target.phased) return false;
    if (!o.noBlock && blockedFrom(target, o.srcX != null ? o.srcX : (attacker ? attacker.x : target.x), o.vx)) {
      m.events.push({ type: 'blocked', id: target.id, by: attacker ? attacker.id : null, x: target.x + target.facing * 0.5, y: target.y + hOf(target) * 0.6 });
      return 'blocked';
    }
    if (target.isDecoy) { popDecoy(m, target, attacker); return true; }
    let mul = 1, kmul = 1;
    if (target.hulk) { mul *= C.HULK.takeMul; kmul *= C.HULK.knockTakeMul; }
    if (target.size === 'giant') { mul *= C.ANT.giantTake; kmul *= 0.4; }
    if (target.moon === 'moon') mul *= C.MOON.takeMul;
    const cage = unbreakable(target);
    if (cage && o.proj) mul *= C.CAGE.projMul;
    if (cage && !o.punch) stun = 0;
    const d = dmg * mul;
    target.hp -= d;
    target.vx = kx * kmul;
    target.vy = ky * kmul;
    if (Math.abs(ky * kmul) > 0.5) target.onGround = false;
    target.hitstun = Math.max(target.hitstun, stun * (target.hulk ? 0.3 : 1));
    target.punchT = -1;
    target.beam = null;
    target.grapple = null;
    if (target.chi) { target.chi = null; target.cds.ironfist_chi = Math.max(target.cds.ironfist_chi || 0, C.CHI.cancelCd); m.events.push({ type: 'chiLost', id: target.id }); }
    if (has(target, 'thanos_snap')) target.snapM = Math.min(1, target.snapM + d / C.SNAP.need);
    if (attacker && has(attacker, 'thanos_snap')) attacker.snapM = Math.min(1, attacker.snapM + d / C.SNAP.need);
    if (has(target, 'panther_dash')) target.kinetic = Math.min(C.DASH.kineticMax, target.kinetic + d * C.DASH.kineticShare);
    if (attacker) {
      target.lastHitBy = attacker.id;
      target.lastHitT = m.t;
      attacker.dmgDealt += d;
    }
    m.events.push({ type: 'hit', id: target.id, by: attacker ? attacker.id : null, dmg: d, x: target.x, y: target.y + hOf(target) * 0.6 });
    if (target.hp <= 0) knockOut(m, target);
    return true;
  }

  // Was f knocked out during this tick? (A hit that KOs an Ultron must not
  // carry its web / freeze / hex over to his new body.)
  function koNow(m, f) { return f.koAt === m.t; }

  function clearStatuses(f) {
    f.hulk = false; f.blocking = false; f.invis = false; f.phased = false;
    f.size = 'normal'; f.beam = null; f.hex = null; f.dash = null; f.grapple = null; f.chi = null;
    f.flingT = 0; f.rootT = 0; f.hitstun = 0; f.kinetic = 0; f.frozenT = 0; f.stillT = 0; f.draxInvis = false; f.glider = false; f.bamfBack = null;
  }

  function knockOut(m, f) {
    if (!f.isDecoy && !f.uploaded && has(f, 'ultron_upload') && ABILITY_BY_ID.ultron_upload.ready) {
      // A new body right away; the life is kept (the knock-out still counts for whoever did it).
      f.uploaded = true;
      f.koAt = m.t;
      f.deaths += 1;
      let by = null;
      if (f.lastHitBy && m.t - f.lastHitT <= C.KILL_CREDIT) {
        const k = fighterById(m, f.lastHitBy);
        if (k && k !== f && !k.isDecoy) { k.kills += 1; by = k.id; }
      }
      const x0 = f.x, y0 = f.y + hOf(f) / 2;
      m.events.push({ type: 'ko', id: f.id, by, out: false, upload: true, x: x0, y: y0 });
      clearStatuses(f);
      respawn(m, f);
      f.hp = C.UPLOAD.hp;
      m.events.push({ type: 'upload', id: f.id, x0, y0, x1: f.x, y1: f.y + C.H / 2 });
      return;
    }
    f.hp = 0;
    f.koAt = m.t;
    f.alive = false;
    f.stocks -= 1;
    f.deaths += 1;
    f.respawnT = C.RESPAWN;
    f.vx = 0; f.vy = 0;
    f.punchT = -1;
    clearStatuses(f);
    let by = null;
    if (f.lastHitBy && m.t - f.lastHitT <= C.KILL_CREDIT) {
      const k = fighterById(m, f.lastHitBy);
      if (k && k !== f && !k.isDecoy) { k.kills += 1; by = k.id; }
    }
    if (f.stocks <= 0) f.out = true;
    m.events.push({ type: 'ko', id: f.id, by, out: f.out, x: f.x, y: f.y + C.H / 2 });
  }

  // Spawn point furthest from the nearest living enemy.
  function pickSpawn(m, f) {
    let best = R.spawns[0];
    let bestD = -1;
    for (const s of R.spawns) {
      let near = Infinity;
      for (const o of m.fighters) {
        if (o === f || !o.alive) continue;
        const d = Math.hypot(o.x - s.x, o.y - s.y);
        if (d < near) near = d;
      }
      const score = near + m.rng() * 2; // a little randomness so it isn't always the same corner
      if (score > bestD) { bestD = score; best = s; }
    }
    return best;
  }

  function respawn(m, f) {
    const s = pickSpawn(m, f);
    f.x = s.x; f.y = s.y; f.vx = 0; f.vy = 0;
    f.hp = C.MAX_HP;
    f.alive = true;
    f.shield = C.SPAWN_SHIELD;
    clearStatuses(f);
    f.airJumps = airJumpsOf(f);
    f.onGround = true;
    f.lastHitBy = null;
    for (const id in f.meters) f.meters[id] = 1;
    const fs = flyStats(f);
    f.fuel = fs ? fs.fuel : 0;
    m.events.push({ type: 'respawn', id: f.id, x: f.x, y: f.y });
  }

  function hitBulb(m, f) {
    m.bulb.swing = f.facing * 1;
    if (m.bulb.lit && m.bulb.lockT <= 0 && has(f, 'dd_radar')) {
      m.bulb.lit = false;
      m.bulb.darkT = C.BULB_DARK;
      m.events.push({ type: 'bulbBreak', id: f.id });
    } else {
      m.events.push({ type: 'bulbClink', id: f.id, locked: m.bulb.lockT > 0 });
    }
  }

  // ---------- one fighter tick ----------
  function stepFighter(m, f, inp, dt) {
    if (f.out) return;
    if (!f.alive) {
      f.respawnT -= dt;
      if (f.respawnT <= 0) respawn(m, f);
      return;
    }
    const i = inp || {};
    const mx = clamp(+i.mx || 0, -1, 1);
    const my = clamp(+i.my || 0, -1, 1);
    const jumpHeld = !!i.jump;
    const punchHeld = !!i.punch;
    const down = my < -0.5;
    const jumpPressed = jumpHeld && !f.prevJump;
    const punchPressed = punchHeld && !f.prevPunch;
    f.prevJump = jumpHeld;
    f.prevPunch = punchHeld;
    f.prevDown = down;

    f.shield = Math.max(0, f.shield - dt);
    f.punchCd = Math.max(0, f.punchCd - dt);
    f.dropT = Math.max(0, f.dropT - dt);
    f.jumpBuf = Math.max(0, f.jumpBuf - dt);
    f.portalT = Math.max(0, f.portalT - dt);
    f.stretchT = Math.max(0, f.stretchT - dt);
    f.momentumT = Math.max(0, f.momentumT - dt);
    for (const k in f.cds) if (f.cds[k] > 0) f.cds[k] = Math.max(0, f.cds[k] - dt);
    tickMeters(m, f, dt);
    if (f.bamfBack) {
      f.bamfBack.t -= dt;
      if (f.bamfBack.t <= 0) {
        const b = f.bamfBack;
        f.bamfBack = null;
        if (!f.hex && !f.grapple && f.frozenT <= 0 && f.rootT <= 0) blinkTo(m, f, b.x, b.y);
      }
    }
    if (has(f, 'wolvie_heal') && ABILITY_BY_ID.wolvie_heal.ready) f.hp = Math.min(C.MAX_HP, f.hp + C.WOLVIE.regen * dt);

    // ----- statuses that take over movement -----
    if (f.hex) { stepHex(m, f, dt); return; }
    if (f.dash) { stepDash(m, f, dt); return; }
    if (f.grapple) { stepGrapple(m, f, dt); return; }
    if (f.phased) {
      if (i.cast && i.cast.id === 'vision_phase') cast(m, f, i.cast);
      if (!f.phased) return;
      f.vx = mx * C.PHASE.speed;
      f.vy = my * C.PHASE.speed;
      f.x += f.vx * dt;
      f.y += f.vy * dt;
      clampInRoom(f);
      f.onGround = f.y <= 1e-6;
      f.wall = 0;
      if (!f.isDecoy) checkPortals(m, f);
      return;
    }

    const stunned = f.hitstun > 0;
    if (stunned) f.hitstun = Math.max(0, f.hitstun - dt);
    const rooted = f.rootT > 0 || !!f.beam || f.frozenT > 0;
    if (f.rootT > 0) f.rootT = Math.max(0, f.rootT - dt);
    if (f.frozenT > 0) f.frozenT = Math.max(0, f.frozenT - dt);

    // --- horizontal ---
    const control = stunned ? 0 : 1;
    const target = rooted ? 0 : mx * C.RUN * speedMul(f) * control;
    const accel = (f.onGround ? C.GROUND_ACCEL : C.AIR_ACCEL) * (stunned ? 0.15 : f.momentumT > 0 ? 0.12 : 1);
    f.vx = approach(f.vx, stunned ? f.vx : target, accel * dt);
    if (stunned) f.vx = approach(f.vx, 0, 4 * dt); // knockback bleeds off slowly
    if (!stunned && !f.beam && Math.abs(mx) > 0.2 && f.punchT < 0) f.facing = mx > 0 ? 1 : -1;

    // --- jumps ---
    if (jumpPressed && !stunned && !rooted) f.jumpBuf = C.JUMP_BUFFER;
    if (f.onGround) { f.groundT = 0; f.airJumps = airJumpsOf(f); } else f.groundT += dt;
    let jumpedNow = false;
    if (f.jumpBuf > 0 && !stunned && !rooted) {
      if (down && onThin(f)) {
        f.dropT = C.DROP_TIME;      // drop through the platform
        f.onGround = false;
        f.y -= 0.05;
        f.jumpBuf = 0;
        m.events.push({ type: 'drop', id: f.id });
      } else if (f.onGround || f.groundT < C.COYOTE) {
        f.vy = C.JUMP_V; f.onGround = false; f.groundT = C.COYOTE; f.jumpBuf = 0; jumpedNow = true;
        m.events.push({ type: 'jump', id: f.id, air: false });
      } else if (f.wall !== 0) {
        f.vy = C.WALL_JUMP_VY; f.vx = -f.wall * C.WALL_JUMP_VX; f.facing = -f.wall;
        f.wall = 0; f.airJumps = airJumpsOf(f); f.jumpBuf = 0; jumpedNow = true;
        m.events.push({ type: 'jump', id: f.id, air: true, wall: true });
      } else if (f.airJumps > 0 && jumpPressed) {
        f.vy = C.DOUBLE_JUMP_V; f.airJumps -= 1; f.jumpBuf = 0; jumpedNow = true;
        m.events.push({ type: 'jump', id: f.id, air: true });
      }
    }

    // --- gravity, flight, glide, fast fall, wall slide ---
    if (f.glider) {
      // Free flight on the glider (no gravity); jump also means up.
      const gy = jumpHeld && my <= 0.5 ? 1 : my;
      if (rooted) { f.vx = 0; f.vy = 0; }
      else if (stunned) { f.vx = approach(f.vx, 0, 4 * dt); f.vy = approach(f.vy, 0, 4 * dt); }   // knocked about, then hangs
      else {
        const acc = C.GLIDER.accel * dt;
        f.vx = approach(f.vx, mx * C.GLIDER.speed, acc);
        f.vy = approach(f.vy, gy * C.GLIDER.speed, acc);
        if (gy < -0.5) f.dropT = Math.max(f.dropT, 0.1);   // flying down sinks through one-way platforms
      }
    } else f.vy -= C.GRAVITY * dt;
    const fs = flyStats(f);
    f.flying = false;
    if (fs && !f.glider) {
      if (f.onGround) f.fuel = Math.min(fs.fuel, f.fuel + (fs.fuel / C.FLY.refill) * dt);
      else if (jumpHeld && !jumpedNow && !stunned && !rooted && f.fuel > 0 && (f.airJumps === 0 || f.vy < 0)) {
        f.vy = Math.min(fs.maxUp, f.vy + fs.accel * dt);
        f.fuel = Math.max(0, f.fuel - dt);
        f.flying = true;
      } else if (fs.glide && jumpHeld && f.vy < -fs.glide && !stunned) {
        f.vy = -fs.glide;
        f.gliding = true;
      }
    }
    if (!(fs && fs.glide && jumpHeld && !f.onGround)) f.gliding = false;
    const maxFall = (!f.onGround && down && f.vy < 0 && !stunned) ? C.FAST_FALL : C.MAX_FALL;
    if (f.vy < -maxFall) f.vy = -maxFall;
    if (f.wall !== 0 && f.vy < -C.WALL_SLIDE) f.vy = -C.WALL_SLIDE;

    // --- move ---
    moveX(f, f.vx * dt);
    moveY(f, f.vy * dt);
    if (f.flingT > 0) stepFling(m, f, dt);
    // Wall slide while airborne, falling, pressing into a wall.
    f.wall = 0;
    if (!f.onGround && f.vy <= 0 && !stunned && Math.abs(mx) > 0.3) {
      const side = mx > 0 ? 1 : -1;
      const hw = hwOf(f);
      const probe = { x: f.x - hw + side * 0.05, y: f.y + 0.2, w: hw * 2, h: hOf(f) - 0.4 };
      for (const r of R.solids) if (rectsOverlap(probe, r)) { f.wall = side; break; }
    }
    if (!f.isDecoy) checkPortals(m, f);
    clampInRoom(f);   // safety net: nothing ever ends a tick outside the room
    if (f.glider && Math.hypot(f.vx, f.vy) >= C.GLIDER.ramSpeed) ramGlider(m, f);

    // --- powers (aimed casts) ---
    if (f.chi) {
      f.chi.t += dt;
      if (f.chi.t >= C.CHI.autoRelease) cast(m, f, { id: 'ironfist_chi', ax: f.facing, ay: 0 });
    }
    if (i.cast && !stunned) cast(m, f, i.cast);
    if (f.beam) stepBeam(m, f, dt);

    // --- punch ---
    if (punchPressed && !stunned && !f.beam && !f.chi && f.frozenT <= 0 && f.punchCd <= 0 && f.punchT < 0) {
      f.punchT = 0;
      f.punchUp = my > 0.5;
      f.punchHit = [];
      f.punchCd = C.PUNCH.cooldown;
      f.shield = 0;      // attacking drops the spawn shield…
      f.invis = false;   // …and invisibility
      f.blocking = false;
      f.punchStomp = f.size === 'giant' && f.onGround && !f.punchUp;
      m.events.push({ type: 'punch', id: f.id, up: f.punchUp, stomp: f.punchStomp });
      if (f.punchStomp) stomp(m, f);   // a giant's ground punch IS the stomp (no fist hitbox)
    }
    if (f.punchT >= 0) {
      f.punchT += dt;
      if (f.punchT >= C.PUNCH.active && f.punchT <= C.PUNCH.length && !f.isDecoy && !f.punchStomp) {
        const pb = punchBox(f);
        let dmgMul = 1, kMul = 1;
        if (f.hulk) { dmgMul = C.HULK.punchMul; kMul = C.HULK.knockMul; }
        if (f.size === 'tiny') dmgMul *= C.ANT.tinyPunch;
        if (f.moon === 'moon') dmgMul *= C.MOON.punchMul;
        for (const o of targets(m)) {
          if (o === f || o.owner === f.id || !o.alive || f.punchHit.indexOf(o.id) !== -1) continue;
          if (!rectsOverlap(pb, box(o))) continue;
          f.punchHit.push(o.id);
          if (f.punchUp) damage(m, o, f, C.UPPUNCH.dmg * dmgMul, f.facing * C.UPPUNCH.knockX * kMul, C.UPPUNCH.knockY * kMul, C.PUNCH.hitstun, { punch: true });
          else damage(m, o, f, C.PUNCH.dmg * dmgMul, f.facing * C.PUNCH.knockX * kMul, C.PUNCH.knockY * kMul, C.PUNCH.hitstun, { punch: true });
        }
        if (f.punchHit.indexOf('bulb') === -1) {
          const b = R.bulb;
          const bulbBox = { x: b.x - b.r, y: b.y - b.r, w: b.r * 2, h: b.r * 2 };
          if (rectsOverlap(pb, bulbBox)) { f.punchHit.push('bulb'); hitBulb(m, f); }
        }
      }
      if (f.punchT > C.PUNCH.length) f.punchT = -1;
    }
    if (has(f, 'drax_still') && !f.isDecoy) stepDrax(m, f, mx, jumpHeld, dt);
  }

  // Green Goblin's glider: running into an enemy at speed hurts (once per 0.8 s each).
  function ramGlider(m, f) {
    const fb = box(f);
    for (const t of targets(m)) {
      if (t === f || t.owner === f.id || !t.alive) continue;
      if ((f.ramT[t.id] || -99) > m.t - C.GLIDER.ramEvery) continue;
      if (!rectsOverlap(fb, box(t))) continue;
      f.ramT[t.id] = m.t;
      const sp = Math.hypot(f.vx, f.vy) || 1;
      const r = damage(m, t, f, C.GLIDER.ram, (f.vx / sp) * C.GLIDER.ramKnock, Math.max((f.vy / sp) * C.GLIDER.ramKnock, 4), 0.3, { srcX: f.x, vx: f.vx });
      if (r) { f.shield = 0; f.invis = false; m.events.push({ type: 'ram', id: f.id, x: t.x, y: t.y + hOf(t) * 0.5 }); }
    }
  }

  // Drax: still long enough → invisible; moving, jumping or attacking shows him.
  function stepDrax(m, f, mx, jumpHeld, dt) {
    if (f.draxInvis && !f.invis) { f.draxInvis = false; f.stillT = 0; }   // an attack ended it
    const still = f.onGround && Math.abs(f.vx) < 0.05 && Math.abs(f.vy) < 0.05 && Math.abs(mx) < 0.2 &&
      !jumpHeld && f.punchT < 0 && !f.beam && !f.chi;
    if (!still) {
      f.stillT = 0;
      if (f.draxInvis) { f.invis = false; f.draxInvis = false; m.events.push({ type: 'draxShow', id: f.id }); }
      return;
    }
    f.stillT += dt;
    if (f.stillT >= C.DRAX.still && !f.invis) {
      f.invis = true; f.draxInvis = true;
      m.events.push({ type: 'draxHide', id: f.id, x: f.x, y: f.y + hOf(f) / 2 });
    }
  }

  // ---------- toggles & meters ----------
  function toggleOn(f, id) {
    return (id === 'hulk_rage' && f.hulk) || (id === 'cap_shield' && f.blocking) ||
      (id === 'sue_invis' && f.invis && !f.draxInvis) || (id === 'vision_phase' && f.phased) ||
      (id === 'goblin_glider' && f.glider);
  }
  function tickMeters(m, f, dt) {
    for (const id in f.meters) {
      const spec = C.METER[id];
      const on = toggleOn(f, id) || (id === 'antman_size' && f.size === 'giant');
      if (on) {
        f.meters[id] = Math.max(0, f.meters[id] - dt / spec.drain);
        if (f.meters[id] <= 0) setToggle(m, f, id, false);
      } else f.meters[id] = Math.min(1, f.meters[id] + dt / spec.fill);
    }
  }

  function setToggle(m, f, id, on) {
    const was = toggleOn(f, id);
    if (id === 'hulk_rage') f.hulk = on;
    else if (id === 'goblin_glider') { f.glider = on; if (on) { f.onGround = false; f.vy = Math.max(f.vy, 2); } }
    else if (id === 'cap_shield') f.blocking = on;
    else if (id === 'sue_invis') { f.invis = on; f.draxInvis = false; }   // switching it on makes it Sue's (with its meter)
    else if (id === 'vision_phase') {
      f.phased = on;
      if (!on) { f.vy = 0; f.dropT = 0.05; }
    } else if (id === 'antman_size' && !on && f.size === 'giant') {
      f.size = 'normal';
      clampInRoom(f);
      m.events.push({ type: 'size', id: f.id, size: f.size });
      return;
    }
    if (was !== on) {
      if (on) clampInRoom(f);
      m.events.push({ type: 'toggle', id: f.id, ability: id, on });
    }
  }

  // ---------- powers ----------
  // A fighter's active powers in slot order (slot 1 = first picked).
  function activesOf(f) {
    return f.loadout.filter((id) => ABILITY_BY_ID[id] && ABILITY_BY_ID[id].kind === 'active');
  }

  // Where a power is cast from (the chest).
  function castOrigin(f) { return { x: f.x + f.facing * 0.25 * scaleOf(f), y: f.y + hOf(f) * 0.62 }; }

  // Quick-cast target: the nearest enemy this fighter can see within the
  // power's range × AUTO_AIM_RANGE. Returns a unit vector, or the facing.
  function autoAim(m, f, a) {
    const o = castOrigin(f);
    let best = null;
    let bestD = (a.range || 8) * C.AUTO_AIM_RANGE;
    for (const t of targets(m)) {
      if (t === f || t.owner === f.id || !t.alive || !canSee(m, f, t)) continue;
      const dx = t.x - o.x;
      const dy = t.y + hOf(t) * 0.55 - o.y;
      const d = Math.hypot(dx, dy);
      if (d < bestD) { bestD = d; best = { x: dx / d, y: dy / d, d }; }
    }
    return best || { x: f.facing, y: 0, d: a.range || 8 };
  }

  // The first enemy whose box (grown by width/2) a ray from (x, y) along the
  // unit (ux, uy) meets within `range`, before any wall. → { t, d } or null.
  function rayHit(m, f, x, y, ux, uy, range, width, skip) {
    const wall = wallDist(x, y, ux, uy, range);
    let best = null;
    for (const t of targets(m)) {
      if (t === f || t.owner === f.id || !t.alive || (skip && skip.indexOf(t.id) !== -1)) continue;
      const b = box(t);
      const g = (width || 0) / 2;
      const r = { x: b.x - g, y: b.y - g, w: b.w + 2 * g, h: b.h + 2 * g };
      const tt = segRect(x, y, ux * wall, uy * wall, r);
      if (tt !== null && (!best || tt * wall < best.d)) best = { t, d: tt * wall };
    }
    return best;
  }
  function allOnRay(m, f, x, y, ux, uy, len, width) {
    const out = [];
    for (const t of targets(m)) {
      if (t === f || t.owner === f.id || !t.alive) continue;
      const b = box(t);
      const g = width / 2;
      const r = { x: b.x - g, y: b.y - g, w: b.w + 2 * g, h: b.h + 2 * g };
      if (segRect(x, y, ux * len, uy * len, r) !== null) out.push(t);
    }
    return out;
  }

  function newProjectile(m, f, kind, o, ux, uy, extra) {
    const p = Object.assign({ id: m.nextId++, kind, owner: f.id, x: o.x, y: o.y, vx: ux, vy: uy, life: 1, r: 0.25 }, extra);
    m.projectiles.push(p);
    return p;
  }

  // c: { id, ax, ay } (aimed: a direction, any length — for 'point' powers
  // its length is the distance), { id, auto: true } (quick tap) or
  // { id, alt: true } (a quick tap on a `tap: 'alt'` power).
  function cast(m, f, c) {
    const a = ABILITY_BY_ID[c && c.id];
    if (!a || a.kind !== 'active' || !a.ready || !has(f, a.id)) return false;
    if (f.hex || f.dash || f.grapple || f.hitstun > 0 || f.frozenT > 0) return false;
    if (f.phased && a.id !== 'vision_phase') return false;
    if (f.beam) return false;
    if ((f.cds[a.id] || 0) > 0) return false;
    // Charge powers (Iron Fist): { charge: true } starts charging; the aimed /
    // quick release then lets it go with whatever was stored.
    if (a.charge && c.charge) {
      if (f.chi) return false;
      f.chi = { t: 0 };
      f.punchT = -1;
      f.blocking = false;
      m.events.push({ type: 'chiCharge', id: f.id });
      return true;
    }

    // Quick-tap moves of the batch 2 heroes.
    if (a.tap === 'alt' && c.alt && a.id !== 'cap_shield') return castAlt(m, f, a);
    // Toggles and self powers.
    if (a.aim === 'self' || (a.tap === 'alt' && c.alt)) return castSelf(m, f, a);

    let dir, dist;
    if (c.auto) { dir = autoAim(m, f, a); dist = Math.min(a.range || 8, dir.d); }
    else {
      const len = Math.hypot(+c.ax || 0, +c.ay || 0);
      dir = len > 1e-6 ? { x: c.ax / len, y: c.ay / len } : { x: f.facing, y: 0 };
      dist = a.aim === 'point' ? Math.min(a.range, len > 1e-6 ? len : a.range) : a.range;
    }
    let ux = dir.x, uy = dir.y;
    if (inEnemyFog(m, f)) {
      const ang = Math.atan2(uy, ux) + (m.rng() - 0.5) * 2 * C.FOG.scramble;
      ux = Math.cos(ang); uy = Math.sin(ang);
      m.events.push({ type: 'scrambled', id: f.id });
    }
    if (Math.abs(ux) > 0.15) f.facing = ux > 0 ? 1 : -1;
    const o = castOrigin(f);
    let ok = true;
    switch (a.id) {
      case 'spidey_web':
        newProjectile(m, f, 'web', o, ux * C.WEB.speed, uy * C.WEB.speed, { life: a.range / C.WEB.speed, r: C.WEB.r });
        break;
      case 'thor_mjolnir': ok = castLightning(m, f, o, ux, uy, a.range); break;
      case 'cm_beam': f.beam = { ux, uy, t: C.BEAM.time, tickT: 0 }; f.vx = 0; break;
      case 'wanda_hex': castHex(m, f, o, ux, uy, a.range); break;
      case 'ironman_suit':
        newProjectile(m, f, 'repulsor', o, ux * C.REPULSOR.speed, uy * C.REPULSOR.speed, { life: a.range / C.REPULSOR.speed, r: C.REPULSOR.r, reflectable: true });
        break;
      case 'strange_portals': castPortal(m, f, o, ux, uy, dist); break;
      case 'panther_dash': {
        const t = a.range / C.DASH.speed;
        f.dash = { vx: ux * C.DASH.speed, vy: uy * C.DASH.speed, t, dmg: C.DASH.dmg + f.kinetic, hit: [] };
        f.kinetic = 0;
        f.punchT = -1;
        break;
      }
      case 'cap_shield':
        if (f.shieldOut) return false;
        f.blocking = false;
        f.shieldOut = true;
        newProjectile(m, f, 'shield', o, ux * C.SHIELD.speed, uy * C.SHIELD.speed, { life: C.SHIELD.maxLife, r: C.SHIELD.r, bounces: C.SHIELD.bounces, returning: false, hit: [] });
        break;
      case 'hawkeye_arrow':
        newProjectile(m, f, 'arrow', o, ux * C.ARROW.speed, uy * C.ARROW.speed, { life: (a.range * 1.3) / C.ARROW.speed, r: C.ARROW.r, homing: { turn: C.ARROW.turn, cone: C.ARROW.cone, speed: C.ARROW.speed }, reflectable: true });
        break;
      case 'torch_flame':
        newProjectile(m, f, 'fireball', o, ux * C.FIREBALL.speed, uy * C.FIREBALL.speed, { life: a.range / C.FIREBALL.speed, r: C.FIREBALL.r, reflectable: true });
        break;
      case 'reed_stretch': castStretch(m, f, o, ux, uy, a.range); break;
      case 'widow_bite':
        newProjectile(m, f, 'dart', o, ux * C.BITE.speed, uy * C.BITE.speed, { life: a.range / C.BITE.speed, r: C.BITE.r, reflectable: true });
        break;
      case 'widow_grapple': ok = castGrapple(m, f, o, ux, uy, a.range); break;
      case 'starlord_boots':
        f.vx = ux * C.BOOTS.speed;
        f.vy = uy * C.BOOTS.speed;
        f.onGround = false;
        f.airJumps = airJumpsOf(f);
        f.momentumT = C.BOOTS.momentum;
        f.dropT = uy < -0.5 ? C.DROP_TIME : f.dropT;
        break;
      case 'dd_club':
        newProjectile(m, f, 'club', o, ux * C.CLUB.speed, uy * C.CLUB.speed, { life: C.CLUB.life, r: C.CLUB.r, bounces: C.CLUB.bounces, hit: [], reflectable: true });
        break;
      case 'ironfist_chi': chiPunch(m, f, o, ux, uy); break;
      case 'storm_weather': {
        const sp = clampPoint(o.x + ux * dist, o.y + uy * dist, 0.3);
        m.strikes.push({ id: m.nextId++, owner: f.id, x: sp.x, y: sp.y, t: C.STORM.warn });
        m.events.push({ type: 'strikeWarn', id: f.id, x: sp.x, y: sp.y });
        break;
      }
      case 'cyclops_optic': opticBlast(m, f, o, ux, uy, a.range); break;
      case 'magneto_metal':
        for (let k = -1; k <= 1; k++) {
          const ang = Math.atan2(uy, ux) + k * C.DEBRIS.spread;
          newProjectile(m, f, 'debris', o, Math.cos(ang) * C.DEBRIS.speed, Math.sin(ang) * C.DEBRIS.speed, { life: a.range / C.DEBRIS.speed, r: C.DEBRIS.r, reflectable: true, spin: k });
        }
        break;
      case 'nightcrawler_bamf': {
        const sp = clampPoint(o.x + ux * dist, o.y + uy * dist, 0);
        ok = blinkTo(m, f, sp.x, sp.y - hOf(f) / 2);
        break;
      }
      case 'jean_tk': tkPush(m, f, o, ux, uy, a.range); break;
      case 'rocket_gun':
        newProjectile(m, f, 'blaster', o, ux * C.ROCKET.speed, uy * C.ROCKET.speed, { life: a.range / C.ROCKET.speed, r: C.ROCKET.r, reflectable: true });
        if (f.rootT <= 0 && f.frozenT <= 0) f.vx -= ux * C.ROCKET.recoil;
        if (uy < -0.3 && !f.onGround) f.vy = Math.max(f.vy, 0) - uy * C.ROCKET.recoil;   // shoot down in the air = a boost
        f.momentumT = Math.max(f.momentumT, 0.15);
        break;
      case 'goblin_bombs':
        newProjectile(m, f, 'pumpkin', o, ux * C.PUMPKIN.speed, uy * C.PUMPKIN.speed + C.PUMPKIN.lift, { life: C.PUMPKIN.fuse, r: C.PUMPKIN.r, bounces: 1, gravity: C.PUMPKIN.gravity });
        break;
      case 'mysterio_fog': {
        const sp = clampPoint(o.x + ux * dist, o.y + uy * dist, 0.5);
        m.fogs = m.fogs.filter((g) => g.owner !== f.id);   // one dome at a time
        m.fogs.push({ id: m.nextId++, owner: f.id, x: sp.x, y: sp.y, r: C.FOG.r, life: C.FOG.life });
        m.events.push({ type: 'fog', id: f.id, x: sp.x, y: sp.y, r: C.FOG.r });
        break;
      }
      case 'groot_roots': {
        if (!f.onGround) { ok = false; break; }
        const dir = Math.abs(ux) > 0.05 ? Math.sign(ux) : f.facing;
        f.facing = dir;
        newProjectile(m, f, 'roots', { x: f.x + dir * 0.3, y: f.y + C.ROOTS.up }, dir * C.ROOTS.speed, 0, { life: a.range / C.ROOTS.speed, r: C.ROOTS.r, surfY: f.y });
        break;
      }
      case 'iceman_ice':
        newProjectile(m, f, 'ice', o, ux * C.ICE.speed, uy * C.ICE.speed, { life: a.range / C.ICE.speed, r: C.ICE.r, reflectable: true });
        break;
      case 'falcon_wings':
        newProjectile(m, f, 'redwing', o, ux * C.REDWING.speed, uy * C.REDWING.speed, { life: (a.range * 1.5) / C.REDWING.speed, r: C.REDWING.r, homing: { turn: C.REDWING.turn, cone: C.REDWING.cone, speed: C.REDWING.speed }, reflectable: true });
        break;
      default: ok = false;
    }
    if (!ok) { m.events.push({ type: 'fizzle', id: f.id, ability: a.id }); f.cds[a.id] = 0.3; return false; }
    f.cds[a.id] = a.cooldown;
    f.shield = a.id === 'nightcrawler_bamf' ? C.BAMF.guard : 0;      // attacking drops the spawn shield (Nightcrawler: a moment in the smoke)…
    f.invis = false;   // …and invisibility
    if (a.id !== 'cap_shield') f.blocking = false;
    m.events.push({ type: 'cast', id: f.id, ability: a.id, ax: ux, ay: uy, auto: !!c.auto });
    return true;
  }

  function castSelf(m, f, a) {
    const id = a.id;
    if (a.toggle || id === 'cap_shield') {
      const on = toggleOn(f, id);
      if (!on) {
        if (id === 'cap_shield' && f.shieldOut) return false;
        if ((f.meters[id] || 0) < C.METER[id].min) { m.events.push({ type: 'fizzle', id: f.id, ability: id }); return false; }
        if (id === 'vision_phase') { f.punchT = -1; f.rootT = 0; }
        if (id === 'cap_shield') f.punchT = -1;
      }
      setToggle(m, f, id, !on);
      f.cds[id] = id === 'cap_shield' ? 0.25 : a.cooldown;
      if (!on && id !== 'sue_invis' && id !== 'cap_shield') f.invis = false;
      return true;
    }
    if (id === 'loki_decoys') {
      for (let k = 0; k < C.DECOY.count; k++) spawnDecoy(m, f, k);
      f.invis = false;
    } else if (id === 'thanos_snap') {
      if (f.snapM < 1) { m.events.push({ type: 'fizzle', id: f.id, ability: id }); return false; }
      f.snapM = 0;
      snap(m, f);
    } else if (id === 'moon_switch') {
      f.moon = f.moon === 'knight' ? 'moon' : 'knight';
      if (f.moon === 'moon') f.airJumps = Math.min(f.airJumps, 1);
      else if (!f.onGround) f.airJumps += 1;
      m.events.push({ type: 'moonSwitch', id: f.id, form: f.moon });
    } else if (id === 'antman_size') {
      const next = f.size === 'normal' ? 'tiny' : f.size === 'tiny' ? 'giant' : 'normal';
      if (next === 'giant' && (f.meters.antman_size || 0) < C.METER.antman_size.min) {
        f.size = 'normal';
      } else f.size = next;
      clampInRoom(f);
      m.events.push({ type: 'size', id: f.id, size: f.size });
    } else return false;
    f.cds[id] = a.cooldown;
    m.events.push({ type: 'cast', id: f.id, ability: id, ax: f.facing, ay: 0 });
    return true;
  }

  // Thanos: every enemy loses 50 HP (no shield, block or toughness stops it);
  // anyone it finishes turns to dust.
  function snap(m, f) {
    m.events.push({ type: 'snap', id: f.id, x: f.x, y: f.y + hOf(f) * 0.7 });
    for (const t of targets(m)) {
      if (t === f || t.owner === f.id || !t.alive) continue;
      if (t.isDecoy) { popDecoy(m, t, f); continue; }
      const d = Math.min(t.hp, C.SNAP.dmg);
      t.hp -= C.SNAP.dmg;
      t.lastHitBy = f.id; t.lastHitT = m.t;
      f.dmgDealt += d;
      m.events.push({ type: 'hit', id: t.id, by: f.id, dmg: d, x: t.x, y: t.y + hOf(t) * 0.6, snap: true });
      if (t.hp <= 0) {
        const x = t.x, y = t.y, sc = scaleOf(t), facing = t.facing;
        knockOut(m, t);
        if (!t.alive) m.events.push({ type: 'dusted', id: t.id, by: f.id, x, y, scale: sc, facing });
      }
    }
  }
  // Is f standing in a fog dome someone else made?
  function inEnemyFog(m, f) {
    if (!m.fogs || !m.fogs.length) return false;
    const c = center(f);
    return m.fogs.some((g) => g.owner !== f.id && Math.hypot(c.x - g.x, c.y - g.y) <= g.r);
  }

  // Is there floor or a platform top at (x, y)?
  function surfaceAt(x, y) {
    if (y <= 1e-6) return x > 0 && x < R.w && !R.solids.some((r) => r.inner && r.y <= 1e-6 && x > r.x && x < r.x + r.w);
    return thins().some((p) => Math.abs(p.y - y) < 1e-3 && x >= p.x && x <= p.x + p.w) ||
      R.solids.some((r) => r.inner && Math.abs(r.y + r.h - y) < 1e-3 && x >= r.x && x <= r.x + r.w);
  }

  // A point kept inside the room, `pad` from the walls / floor / ceiling.
  function clampPoint(x, y, pad) {
    return { x: clamp(x, pad + 0.4, R.w - pad - 0.4), y: clamp(y, pad, R.h - pad - 0.2) };
  }

  // Quick-tap moves (tap: 'alt') of Storm, Nightcrawler and Iceman.
  function castAlt(m, f, a) {
    let ok = true;
    if (a.id === 'storm_weather') {
      const c0 = center(f);
      for (const t of targets(m)) {
        if (t === f || t.owner === f.id || !t.alive) continue;
        const c = center(t);
        const dx = c.x - c0.x, dy = c.y - c0.y;
        const d = Math.hypot(dx, dy);
        if (d > C.STORM.gustR + hwOf(t)) continue;
        const ux = d > 1e-6 ? dx / d : f.facing, uy = d > 1e-6 ? dy / d : 0;
        damage(m, t, f, C.STORM.gustDmg, ux * C.STORM.gustKnock, Math.max(uy * C.STORM.gustKnock, 4), 0.25, { noBlock: true });
      }
      // Shots caught in the gust turn round (they're hers now).
      for (const p of m.projectiles) {
        if (p.owner === f.id || p.kind === 'shield' || Math.hypot(p.x - c0.x, p.y - c0.y) > C.STORM.gustR) continue;
        p.vx = -p.vx; p.vy = -p.vy; p.owner = f.id; p.reflected = true; p.life = Math.max(p.life, 0.8);
      }
      m.events.push({ type: 'gust', id: f.id, x: c0.x, y: c0.y, r: C.STORM.gustR });
    } else if (a.id === 'nightcrawler_bamf') {
      // Behind the nearest enemy he can see (within twice the blink range), then strike.
      let best = null, bd = a.range * 1.25;
      for (const t of targets(m)) {
        if (t === f || t.owner === f.id || !t.alive || t.phased || !canSee(m, f, t)) continue;
        const d = Math.hypot(t.x - f.x, t.y - f.y);
        if (d < bd) { bd = d; best = t; }
      }
      if (!best) ok = false;
      else {
        const side = -best.facing || 1;
        const home = { x: f.x, y: f.y };
        ok = blinkTo(m, f, best.x + side * (C.BAMF.behind * scaleOf(best) + hwOf(f)), best.y);
        if (ok) {
          f.bamfBack = { x: home.x, y: home.y, t: C.BAMF.back };   // hit and run: back where he came from
          f.facing = best.x > f.x ? 1 : -1;
          damage(m, best, f, C.BAMF.strike, f.facing * C.BAMF.knock, 4, C.BAMF.stun, { srcX: f.x });
        }
      }
    } else if (a.id === 'iceman_ice') {
      // A ledge just in front, up where a jump lands; replaces his last one.
      const w = C.ICE.ledgeW;
      const x0 = f.facing > 0 ? f.x + C.ICE.ledgeAhead : f.x - C.ICE.ledgeAhead - w;
      const x = clamp(x0, 0, R.w - w);
      const y = Math.min(f.y + C.ICE.ledgeUp, R.h - 3);
      m.ice = m.ice.filter((l) => l.owner !== f.id);
      const l = { id: m.nextId++, owner: f.id, x, y, w, life: C.ICE.ledgeLife };
      m.ice.push(l);
      m.events.push({ type: 'iceLedge', id: f.id, x, y, w });
    } else ok = false;
    if (!ok) { m.events.push({ type: 'fizzle', id: f.id, ability: a.id }); f.cds[a.id] = 0.3; return false; }
    f.cds[a.id] = a.cooldown;
    f.shield = a.id === 'nightcrawler_bamf' ? C.BAMF.guard : 0; f.invis = false; f.blocking = false;
    m.events.push({ type: 'cast', id: f.id, ability: a.id, ax: f.facing, ay: 0, alt: true });
    return true;
  }

  // Nightcrawler: appear with the feet at (x, y), inside the room.
  function blinkTo(m, f, x, y) {
    const fx0 = f.x, fy0 = f.y;
    f.x = x; f.y = Math.max(0, y);
    clampInRoom(f);
    f.vx = 0; f.vy = 0;
    f.onGround = f.y <= 1e-6;
    f.portalT = C.BAMF.immune;
    f.punchT = -1; f.rootT = 0; f.grapple = null;
    m.events.push({ type: 'bamf', id: f.id, x0: fx0, y0: fy0 + hOf(f) / 2, x1: f.x, y1: f.y + hOf(f) / 2 });
    return true;
  }

  // Cyclops: instant beam to the first enemy; it bounces once off a wall.
  function opticBlast(m, f, o, ux, uy, range) {
    const pts = [{ x: o.x, y: o.y }];
    let x = o.x, y = o.y, left = range, hitT = null;
    for (let leg = 0; leg < 2 && left > 0.1; leg++) {
      const hit = rayHit(m, f, x, y, ux, uy, left, C.OPTIC.width);
      const wall = wallDist(x, y, ux, uy, left);
      if (hit && hit.d <= wall) { pts.push({ x: x + ux * hit.d, y: y + uy * hit.d }); hitT = hit.t; break; }
      x += ux * wall; y += uy * wall;
      pts.push({ x, y });
      left -= wall;
      if (left <= 0.1) break;
      // Which face did it meet? Flip that component.
      const probeX = { x: x + ux * 0.05 - 0.01, y: y - 0.01, w: 0.02, h: 0.02 };
      const inX = R.solids.some((r) => rectsOverlap(probeX, r)) && !R.solids.some((r) => rectsOverlap({ x: x - 0.01, y: y + uy * 0.05 - 0.01, w: 0.02, h: 0.02 }, r));
      if (inX) ux = -ux; else uy = -uy;
      x += ux * 0.02; y += uy * 0.02;
      if (leg === 0) m.events.push({ type: 'opticBounce', x, y });
    }
    m.events.push({ type: 'optic', id: f.id, pts });
    if (hitT) {
      const last = pts[pts.length - 2];
      damage(m, hitT, f, C.OPTIC.dmg, ux * C.OPTIC.knock, Math.max(uy * C.OPTIC.knock, 3), 0.3, { srcX: last.x, vx: ux });
    }
  }

  // Jean Grey: a cone of force. Enemies in it are hit and thrown; enemy
  // shots in it are wiped out.
  function tkPush(m, f, o, ux, uy, range) {
    const cosH = Math.cos(C.TK.half);
    const inCone = (x, y, pad) => {
      const dx = x - o.x, dy = y - o.y;
      const d = Math.hypot(dx, dy);
      if (d > range + pad) return false;
      return d < 0.5 + pad || (dx * ux + dy * uy) / d >= cosH;
    };
    for (const t of targets(m)) {
      if (t === f || t.owner === f.id || !t.alive) continue;
      const c = center(t);
      if (!inCone(c.x, c.y, hwOf(t))) continue;
      const dx = c.x - o.x, dy = c.y - o.y;
      const d = Math.hypot(dx, dy) || 1;
      damage(m, t, f, C.TK.dmg, (dx / d) * C.TK.knock, Math.max((dy / d) * C.TK.knock, 4), 0.3, { srcX: o.x });
    }
    const before = m.projectiles.length;
    m.projectiles = m.projectiles.filter((p) => {
      if (p.owner === f.id || !inCone(p.x, p.y, p.r)) return true;
      if (p.kind === 'shield') { p.returning = true; return true; }
      return false;
    });
    m.events.push({ type: 'tkWave', id: f.id, x: o.x, y: o.y, ux, uy, range, half: C.TK.half, wiped: before - m.projectiles.length });
  }

  // Iron Fist: let the stored chi go along the aim. Damage and knockback grow
  // with the charge; a raised shield breaks (and the hit lands anyway).
  function chiPunch(m, f, o, ux, uy) {
    const k = clamp((f.chi ? f.chi.t : 0) / C.CHI.maxT, 0, 1);
    f.chi = null;
    const s = scaleOf(f);
    const reach = C.CHI.reach * s;
    const hit = rayHit(m, f, o.x, o.y, ux, uy, reach, C.CHI.width * s);
    f.vx += ux * C.CHI.lunge * k;
    m.events.push({ type: 'chi', id: f.id, x: o.x, y: o.y, ux, uy, k, len: hit ? hit.d : reach, hit: !!hit });
    if (!hit) return;
    const t = hit.t;
    if (t.blocking && blockedFrom(t, f.x)) {
      t.blocking = false;
      if (t.meters.cap_shield != null) t.meters.cap_shield = 0;
      m.events.push({ type: 'shieldBreak', id: t.id, by: f.id, x: t.x + t.facing * 0.5, y: t.y + hOf(t) * 0.6 });
    }
    const dmg = C.CHI.minDmg + (C.CHI.maxDmg - C.CHI.minDmg) * k;
    const kb = C.CHI.minKnock + (C.CHI.maxKnock - C.CHI.minKnock) * k;
    damage(m, t, f, dmg, ux * kb, Math.max(uy * kb, 3 + 4 * k), C.CHI.hitstun, { noBlock: true, punch: true });
  }

  // Thor: lightning to the first enemy along the aim, then chains.
  function castLightning(m, f, o, ux, uy, range) {
    const hit = rayHit(m, f, o.x, o.y, ux, uy, range, C.THOR.width);
    const pts = [{ x: o.x, y: o.y }];
    if (!hit) {
      const d = wallDist(o.x, o.y, ux, uy, range);
      pts.push({ x: o.x + ux * d, y: o.y + uy * d });
      m.events.push({ type: 'lightning', id: f.id, pts });
      return true;
    }
    let cur = hit.t;
    const done = [cur.id];
    const c0 = center(cur);
    pts.push(c0);
    damage(m, cur, f, C.THOR.dmg, ux * 3, 3, C.THOR.stun, { srcX: o.x });
    let cc = c0;
    for (let k = 0; k < C.THOR.chains; k++) {
      let next = null, nd = C.THOR.chainRange;
      for (const t of targets(m)) {
        if (t === f || t.owner === f.id || !t.alive || done.indexOf(t.id) !== -1) continue;
        const tc = center(t);
        const d = Math.hypot(tc.x - cc.x, tc.y - cc.y);
        if (d < nd) { nd = d; next = t; }
      }
      if (!next) break;
      done.push(next.id);
      const nc = center(next);
      pts.push(nc);
      damage(m, next, f, C.THOR.chainDmg, Math.sign(nc.x - cc.x) * 2, 2, C.THOR.stun * 0.6, { srcX: cc.x });
      cur = next;
      cc = nc;
    }
    m.events.push({ type: 'lightning', id: f.id, pts });
    return true;
  }

  function stepBeam(m, f, dt) {
    const b = f.beam;
    b.t -= dt;
    b.tickT -= dt;
    f.vx = 0;
    const o = castOrigin(f);
    const len = wallDist(o.x, o.y, b.ux, b.uy, ABILITY_BY_ID.cm_beam.range);
    b.len = len;
    if (b.tickT <= 0) {
      b.tickT += C.BEAM.tick;
      for (const t of allOnRay(m, f, o.x, o.y, b.ux, b.uy, len, C.BEAM.width)) {
        damage(m, t, f, C.BEAM.dmg, b.ux * C.BEAM.knock, 1 + b.uy * C.BEAM.knock, 0.1, { srcX: o.x });
      }
    }
    if (b.t <= 0) { f.beam = null; m.events.push({ type: 'beamEnd', id: f.id }); }
  }

  // Scarlet Witch: grab the first enemy in line, lift, then fling.
  function castHex(m, f, o, ux, uy, range) {
    const hit = rayHit(m, f, o.x, o.y, ux, uy, range, C.HEX.width);
    const end = hit ? center(hit.t) : (() => { const d = wallDist(o.x, o.y, ux, uy, range); return { x: o.x + ux * d, y: o.y + uy * d }; })();
    m.events.push({ type: 'hexBolt', id: f.id, x0: o.x, y0: o.y, x1: end.x, y1: end.y });
    if (!hit) return;
    const t = hit.t;
    const r = damage(m, t, f, C.HEX.dmg, 0, 0, 0, { srcX: o.x });
    if (r === true && t.alive && !t.isDecoy && !koNow(m, t)) {
      t.hex = { by: f.id, ux, uy, t: C.HEX.lift };
      t.beam = null; t.dash = null; t.grapple = null; t.blocking = false;
      m.events.push({ type: 'hexed', id: t.id, by: f.id });
    }
  }
  function stepHex(m, f, dt) {
    const h = f.hex;
    h.t -= dt;
    f.vx = 0;
    f.vy = C.HEX.liftSpeed;
    moveY(f, f.vy * dt, true);
    if (h.t <= 0) {
      f.hex = null;
      f.vx = h.ux * C.HEX.fling;
      f.vy = h.uy * C.HEX.fling + 4;
      f.hitstun = unbreakable(f) ? 0 : 0.6;
      f.flingT = 0.6;
      f.flingBy = h.by;
      f.flingSlammed = false;
      m.events.push({ type: 'fling', id: f.id, by: h.by });
    }
  }
  function stepFling(m, f, dt) {
    f.flingT = Math.max(0, f.flingT - dt);
    if (!f.flingSlammed && f.wallHit) {
      f.flingSlammed = true;
      f.flingT = 0;
      const by = fighterById(m, f.flingBy);
      damage(m, f, by, C.HEX.slam, -Math.sign(f.vx || 1) * 2, 2, 0.3, { noBlock: true });
      m.events.push({ type: 'slam', id: f.id, x: f.x, y: f.y + hOf(f) / 2 });
    }
  }

  // Strange: place a portal (pairs per caster; a third replaces the oldest).
  function castPortal(m, f, o, ux, uy, dist) {
    const d = Math.min(dist, wallDist(o.x, o.y, ux, uy, dist) - 0.4);
    const x = clamp(o.x + ux * Math.max(0, d), 0.8, R.w - 0.8);
    const y = clamp(o.y + uy * Math.max(0, d), 0.95, R.h - 1.0);
    const mine = m.portals.filter((p) => p.owner === f.id);
    if (mine.length >= 2) {
      const oldest = mine[0];
      m.portals = m.portals.filter((p) => p !== oldest);
    }
    m.portals.push({ id: m.nextId++, owner: f.id, x, y, life: C.PORTAL.life });
    m.events.push({ type: 'portal', id: f.id, x, y });
  }
  function checkPortals(m, f) {
    if (f.portalT > 0 || !m.portals.length) return;
    const c = center(f);
    for (const p of m.portals) {
      if (Math.hypot(c.x - p.x, c.y - p.y) > C.PORTAL.r + hwOf(f)) continue;
      const other = m.portals.find((q) => q.owner === p.owner && q !== p);
      if (!other) continue;
      const h = hOf(f);
      f.x = other.x;
      f.y = other.y - h / 2;
      clampInRoom(f);
      f.portalT = C.PORTAL.immune;
      f.onGround = false;
      f.dropT = 0.1;
      m.events.push({ type: 'teleport', id: f.id, from: p.id, to: other.id, x: f.x, y: f.y });
      return;
    }
  }

  // Panther: dash through enemies.
  function stepDash(m, f, dt) {
    const d = f.dash;
    d.t -= dt;
    f.vx = d.vx; f.vy = d.vy;
    moveX(f, f.vx * dt);
    moveY(f, f.vy * dt, d.vy > 0);
    for (const t of targets(m)) {
      if (t === f || t.owner === f.id || !t.alive || d.hit.indexOf(t.id) !== -1) continue;
      if (!rectsOverlap(box(f), box(t))) continue;
      d.hit.push(t.id);
      damage(m, t, f, d.dmg, Math.sign(d.vx || f.facing) * 5, 4, 0.35, { srcX: f.x - Math.sign(d.vx || f.facing) });
    }
    if (d.t <= 0 || f.wallHit) {
      f.dash = null;
      f.vx *= 0.3; f.vy = Math.min(f.vy * 0.3, 4);
      m.events.push({ type: 'dashEnd', id: f.id });
    }
  }

  // Cap: a thrown shield flies, bounces off walls, then comes home.
  // Loki: copies of the caster that run around and pop on any hit.
  function spawnDecoy(m, f, k) {
    const d = makeFighter({ id: 'decoy' + m.nextId++, name: f.name, look: f.look, loadout: [] }, { x: f.x, y: f.y });
    d.isDecoy = true;
    d.owner = f.id;
    d.life = C.DECOY.life;
    d.hp = 1;
    d.shield = 0;
    d.facing = k % 2 === 0 ? -f.facing : f.facing;
    d.vx = d.facing * C.RUN;
    d.vy = f.onGround ? 0 : f.vy;
    d.onGround = f.onGround;
    d.wander = clamp(f.x + d.facing * (4 + m.rng() * 6), 1, R.w - 1);
    m.decoys.push(d);
    m.events.push({ type: 'decoy', id: d.id, owner: f.id, x: d.x, y: d.y });
  }
  function popDecoy(m, d, by) {
    d.alive = false;
    m.decoys = m.decoys.filter((x) => x !== d);
    m.events.push({ type: 'decoyPop', id: d.id, owner: d.owner, by: by ? by.id : null, x: d.x, y: d.y + C.H / 2 });
  }
  function decoyInput(m, d) {
    if (Math.abs(d.wander - d.x) < 0.6) d.wander = clamp(d.x + (m.rng() < 0.5 ? -1 : 1) * (3 + m.rng() * 6), 1, R.w - 1);
    return { mx: Math.sign(d.wander - d.x), jump: d.onGround && m.rng() < 0.02 };
  }

  // Reed: a long punch along the aim.
  function castStretch(m, f, o, ux, uy, range) {
    const len = wallDist(o.x, o.y, ux, uy, range);
    f.stretchT = C.STRETCH.show;
    f.stretchUx = ux; f.stretchUy = uy; f.stretchLen = len;
    for (const t of allOnRay(m, f, o.x, o.y, ux, uy, len, C.STRETCH.width)) {
      damage(m, t, f, C.STRETCH.dmg, ux * C.STRETCH.knock, 3 + Math.max(0, uy) * C.STRETCH.knock, 0.35, { srcX: o.x });
      break;   // first in line only
    }
  }

  // Widow: a line to the nearest wall / ceiling / platform along the aim.
  function castGrapple(m, f, o, ux, uy, range) {
    let best = wallDist(o.x, o.y, ux, uy, range);
    let hitWall = best < range;
    let thin = null;
    for (const p of thins()) {
      const r = { x: p.x, y: p.y - R.THIN_T, w: p.w, h: R.THIN_T };
      const t = segRect(o.x, o.y, ux * range, uy * range, r);
      if (t !== null && t > 0 && t * range < best) { best = t * range; hitWall = true; thin = p; }
    }
    if (!hitWall || best < 0.8) return false;
    const x = o.x + ux * best, y = o.y + uy * best;
    f.grapple = { x, y, t: 0, thin };
    f.punchT = -1;
    m.events.push({ type: 'grapple', id: f.id, x, y });
    return true;
  }
  function stepGrapple(m, f, dt) {
    const g = f.grapple;
    g.t += dt;
    const c = { x: f.x, y: f.y + hOf(f) * 0.62 };
    const dx = g.x - c.x, dy = g.y - c.y;
    const d = Math.hypot(dx, dy);
    if (d < C.GRAPPLE.arrive || g.t > C.GRAPPLE.maxTime) {
      f.grapple = null;
      if (g.thin && d < 1.5) {
        // Hooked a platform's underside: pull up and over onto it.
        const hw = hwOf(f);
        f.x = clamp(f.x, g.thin.x + hw, g.thin.x + g.thin.w - hw);
        f.y = g.thin.y;
        f.vx = 0; f.vy = 0;
        f.onGround = true;
        f.airJumps = airJumpsOf(f);
        m.events.push({ type: 'grappleEnd', id: f.id, climbed: true });
        return;
      }
      f.vx *= 0.4; f.vy = Math.max(f.vy * 0.4, 2);
      f.airJumps = airJumpsOf(f);
      m.events.push({ type: 'grappleEnd', id: f.id });
      return;
    }
    f.vx = (dx / d) * C.GRAPPLE.speed;
    f.vy = (dy / d) * C.GRAPPLE.speed;
    moveX(f, f.vx * dt);
    moveY(f, f.vy * dt, f.vy > 0);
    if (f.wallHit && d < 1.5) { f.grapple = null; f.vx = 0; f.vy = 2; f.airJumps = airJumpsOf(f); m.events.push({ type: 'grappleEnd', id: f.id }); }
  }

  // Giant Ant-Man: a punch on the ground is a stomp round the feet.
  function stomp(m, f) {
    for (const t of targets(m)) {
      if (t === f || t.owner === f.id || !t.alive) continue;
      const dx = t.x - f.x;
      if (Math.abs(dx) > C.ANT.stompR + hwOf(t) || Math.abs(t.y - f.y) > 1.2) continue;
      damage(m, t, f, C.ANT.stompDmg, Math.sign(dx || 1) * 6, 7, 0.4, { srcX: f.x, noBlock: false });
    }
    m.events.push({ type: 'stomp', id: f.id, x: f.x, y: f.y });
  }

  // ---------- projectiles ----------
  function steerToward(p, m, owner, dt) {
    const h = p.homing;
    let best = null, bestA = h.cone;
    const ang = Math.atan2(p.vy, p.vx);
    for (const t of targets(m)) {
      if (t.id === p.owner || t.owner === p.owner || !t.alive || t.phased) continue;
      if (owner && !canSee(m, owner, t)) continue;
      if (t.invis) continue;   // homing shots lose invisible fighters
      const c = center(t);
      let da = Math.atan2(c.y - p.y, c.x - p.x) - ang;
      while (da > Math.PI) da -= Math.PI * 2;
      while (da < -Math.PI) da += Math.PI * 2;
      if (Math.abs(da) < bestA) { bestA = Math.abs(da); best = da; }
    }
    if (best === null) return;
    const turn = clamp(best, -h.turn * dt, h.turn * dt);
    const na = ang + turn;
    p.vx = Math.cos(na) * h.speed;
    p.vy = Math.sin(na) * h.speed;
  }

  function blast(m, owner, x, y, r, dmg, skipId) {
    for (const t of targets(m)) {
      if (!t.alive || (owner && (t === owner || t.owner === owner.id)) || t.id === skipId) continue;
      const c = center(t);
      const d = Math.hypot(c.x - x, c.y - y);
      if (d > r + hwOf(t)) continue;
      damage(m, t, owner, dmg, Math.sign(c.x - x || 1) * 3, 3, 0.15, { srcX: x, proj: true });
    }
    m.events.push({ type: 'blast', x, y, r });
  }

  function projHit(m, p, t, owner) {
    const vx = p.vx;
    const res = (dmg, kx, ky, stun) => damage(m, t, owner, dmg, kx, ky, stun, { vx, srcX: p.x, proj: true });
    switch (p.kind) {
      case 'web': {
        const r = res(C.WEB.dmg, Math.sign(vx) * 1.2, 0.5, 0.12);
        if (r === true && t.alive && !t.isDecoy && !unbreakable(t) && !koNow(m, t)) { t.rootT = C.WEB.root; t.rootKind = 'web'; m.events.push({ type: 'webbed', id: t.id, by: p.owner, x: t.x, y: t.y + hOf(t) * 0.5 }); }
        return r;
      }
      case 'repulsor': return res(C.REPULSOR.dmg, Math.sign(vx) * C.REPULSOR.knock, 2.5, 0.2);
      case 'arrow': {
        const r = res(C.ARROW.dmg, Math.sign(vx) * 2, 1.5, 0.15);
        if (r === true) blast(m, owner, p.x, p.y, C.ARROW.blastR, C.ARROW.blastDmg, t.id);
        return r;
      }
      case 'fireball': {
        const r = res(C.FIREBALL.dmg, Math.sign(vx) * 3, 2, 0.2);
        if (r === true) blast(m, owner, p.x, p.y, C.FIREBALL.blastR, C.FIREBALL.blastDmg, t.id);
        return r;
      }
      case 'dart': return res(C.BITE.dmg, Math.sign(vx) * 0.5, 0.5, C.BITE.stun);
      case 'redwing': return res(C.REDWING.dmg, Math.sign(vx) * 2, 1.5, 0.15);
      case 'shield': return res(C.SHIELD.dmg, Math.sign(vx) * 5, 3, 0.3);
      case 'club': return res(C.CLUB.dmg, Math.sign(vx) * 3.5, 2.5, 0.2);
      case 'debris': return res(C.DEBRIS.dmg, Math.sign(vx) * 3, 2, 0.15);
      case 'pumpkin':
        blast(m, owner, p.x, p.y, C.PUMPKIN.blastR, C.PUMPKIN.dmg);   // goes off on contact (the target is in the blast)
        m.events.push({ type: 'pumpkinBoom', x: p.x, y: p.y, r: C.PUMPKIN.blastR });
        return true;
      case 'blaster': {
        const r = res(C.ROCKET.dmg, Math.sign(vx) * 4, 2.5, 0.2);
        if (r === true) blast(m, owner, p.x, p.y, C.ROCKET.blastR, C.ROCKET.blastDmg, t.id);
        return r;
      }
      case 'roots': {
        const r = res(C.ROOTS.dmg, 0, 0, 0.1);
        if (r === true && t.alive && !t.isDecoy && !unbreakable(t) && !koNow(m, t)) { t.rootT = Math.max(t.rootT, C.ROOTS.hold); t.rootKind = 'roots'; t.vx = 0; m.events.push({ type: 'rootGrab', id: t.id, by: p.owner, x: t.x, y: t.y }); }
        return r;
      }
      case 'ice': {
        const r = res(C.ICE.dmg, Math.sign(vx) * 1, 0.5, C.ICE.freeze);
        if (r === true && t.alive && !t.isDecoy && !unbreakable(t) && !koNow(m, t)) { t.frozenT = C.ICE.freeze; t.vx = 0; m.events.push({ type: 'frozen', id: t.id, by: p.owner }); }
        return r;
      }
      default: return false;
    }
  }

  function stepProjectiles(m, dt) {
    const keep = [];
    for (const p of m.projectiles) {
      const owner = fighterById(m, p.owner);
      p.life -= dt;
      if (p.homing && !p.reflected) steerToward(p, m, owner, dt);
      if (p.gravity) p.vy -= p.gravity * dt;
      if (p.kind === 'pumpkin' && p.life <= 0) {
        blast(m, owner, p.x, p.y, C.PUMPKIN.blastR, C.PUMPKIN.dmg);
        m.events.push({ type: 'pumpkinBoom', x: p.x, y: p.y, r: C.PUMPKIN.blastR });
        continue;
      }
      // Cap's shield: home to its owner once it's on its way back.
      if (p.kind === 'shield' && p.returning) {
        if (!owner || !owner.alive) { if (owner) owner.shieldOut = false; continue; }
        const c = center(owner);
        const dx = c.x - p.x, dy = c.y - p.y;
        const d = Math.hypot(dx, dy);
        if (d < 0.8) { owner.shieldOut = false; m.events.push({ type: 'shieldCatch', id: owner.id }); continue; }
        p.vx = (dx / d) * C.SHIELD.returnSpeed;
        p.vy = (dy / d) * C.SHIELD.returnSpeed;
        p.x += p.vx * dt; p.y += p.vy * dt;
        keep.push(p);
        continue;
      }
      let nx = p.x + p.vx * dt;
      let ny = p.y + p.vy * dt;
      let done = p.life <= 0;
      if (done && p.kind === 'shield') { p.returning = true; keep.push(p); continue; }
      if (!done && p.kind === 'pumpkin' && p.vy < 0) {
        const top = thins().find((t) => nx >= t.x && nx <= t.x + t.w && p.y - p.r >= t.y - 1e-6 && ny - p.r < t.y);
        if (top) {
          if (p.bounces > 0) { p.bounces -= 1; p.vy = -p.vy * C.PUMPKIN.bounce; p.vx *= 0.8; ny = top.y + p.r; m.events.push({ type: 'pumpkinBounce', x: nx, y: ny }); }
          else { p.x = nx; p.y = top.y + p.r; blast(m, owner, p.x, p.y, C.PUMPKIN.blastR, C.PUMPKIN.dmg); m.events.push({ type: 'pumpkinBoom', x: p.x, y: p.y, r: C.PUMPKIN.blastR }); continue; }
        }
      }
      if (!done && p.kind === 'roots' && !surfaceAt(nx, p.surfY)) { done = true; m.events.push({ type: 'projWall', kind: p.kind, x: p.x, y: p.y }); }
      // Walls, floor and ceiling (thin platforms don't stop shots).
      const pr = { x: nx - p.r, y: ny - p.r, w: p.r * 2, h: p.r * 2 };
      if (!done) for (const r of R.solids) {
        if (!rectsOverlap(pr, r)) continue;
        if (p.kind === 'pumpkin') {
          if (p.bounces > 0) {
            p.bounces -= 1;
            const fromX = p.x + p.r <= r.x || p.x - p.r >= r.x + r.w;
            if (fromX) { p.vx = -p.vx * C.PUMPKIN.bounce; } else { p.vy = -p.vy * C.PUMPKIN.bounce; p.vx *= 0.8; }
            nx = p.x; ny = p.y;
            m.events.push({ type: 'pumpkinBounce', x: p.x, y: p.y });
          } else {
            done = true;
            blast(m, owner, p.x, p.y, C.PUMPKIN.blastR, C.PUMPKIN.dmg);
            m.events.push({ type: 'pumpkinBoom', x: p.x, y: p.y, r: C.PUMPKIN.blastR });
          }
          break;
        }
        if ((p.kind === 'shield' || p.kind === 'club') && p.bounces > 0) {
          p.bounces -= 1;
          if (p.kind === 'club') p.hit = [];   // the ricochet can hit the same fighter again
          // Reflect off the face it came through.
          const fromX = p.x + p.r <= r.x || p.x - p.r >= r.x + r.w;
          if (fromX) p.vx = -p.vx; else p.vy = -p.vy;
          nx = p.x; ny = p.y;
          // (p.hit is kept: one throw hits each fighter once, bounce or not.)
          m.events.push({ type: p.kind === 'club' ? 'clubBounce' : 'shieldBounce', x: p.x, y: p.y });
        } else if (p.kind === 'shield') {
          p.returning = true; nx = p.x; ny = p.y;
        } else {
          done = true;
          if (p.kind === 'arrow' || p.kind === 'fireball') blast(m, owner, nx, ny, p.kind === 'arrow' ? C.ARROW.blastR : C.FIREBALL.blastR, p.kind === 'arrow' ? C.ARROW.blastDmg : C.FIREBALL.blastDmg);
          if (p.kind === 'blaster') blast(m, owner, nx, ny, C.ROCKET.blastR, C.ROCKET.blastDmg);
          m.events.push({ type: 'projWall', kind: p.kind, x: nx, y: ny });
        }
        break;
      }
      if (!done) {
        for (const t of targets(m)) {
          if (t.id === p.owner || t.owner === p.owner || !t.alive || t.phased) continue;
          if (p.hit && p.hit.indexOf(t.id) !== -1) continue;
          if (!rectsOverlap({ x: nx - p.r, y: ny - p.r, w: p.r * 2, h: p.r * 2 }, box(t))) continue;
          if (t.shield > 0 && !t.isDecoy) {
            done = true;
            // Explosives still go off (the shielded one is unhurt; others nearby aren't).
            if (p.kind === 'pumpkin') { blast(m, owner, nx, ny, C.PUMPKIN.blastR, C.PUMPKIN.dmg); m.events.push({ type: 'pumpkinBoom', x: nx, y: ny, r: C.PUMPKIN.blastR }); }
            else if (p.kind === 'blaster') blast(m, owner, nx, ny, C.ROCKET.blastR, C.ROCKET.blastDmg);
            break;
          }
          p.x = nx; p.y = ny;
          const r = projHit(m, p, t, owner);
          if (r === 'blocked' && p.kind !== 'web' && p.kind !== 'shield' && p.reflectable) {
            // Cap's raised shield sends it back: it's the blocker's shot now.
            p.vx = -p.vx; p.vy = -p.vy;
            p.owner = t.id;
            p.life = Math.max(p.life, 0.8);
            p.reflected = true;
            m.events.push({ type: 'reflect', id: t.id, x: p.x, y: p.y });
            nx = p.x + p.vx * dt; ny = p.y + p.vy * dt;
            break;
          }
          if (p.kind === 'shield' || p.kind === 'club') { p.hit.push(t.id); continue; }   // the shield / club flies on through
          done = true;
          break;
        }
      }
      p.x = nx; p.y = ny;
      if (!done) keep.push(p);
      else if (p.kind === 'shield' && owner) owner.shieldOut = false;
    }
    m.projectiles = keep;
  }

  // Animation name for the renderer.
  function animOf(f) {
    if (!f.alive) return 'down';
    if (f.hex) return 'hexed';
    if (f.dash) return 'dash';
    if (f.grapple) return 'grapple';
    if (f.phased) return 'phase';
    if (f.beam) return 'beam';
    if (f.chi) return 'charge';
    if (f.frozenT > 0) return 'frozen';
    if (f.glider) return 'glide';
    if (f.hitstun > 0) return 'hurt';
    if (f.punchT >= 0) return f.punchUp ? 'uppunch' : 'punch';
    if (f.wall !== 0) return 'wallslide';
    if (!f.onGround) return f.flying ? 'fly' : f.vy > 0 ? 'jump' : 'fall';
    if (Math.abs(f.vx) > 0.5) return 'run';
    return 'idle';
  }

  // ---------- match tick ----------
  // inputs: { [fighterId]: { mx, my, jump, punch, cast } }. Bots' inputs are
  // computed here when not supplied.
  function step(m, inputs, dt) {
    const d = dt || C.DT;
    m.events = [];
    if (m.ended) return m.events;
    m.t += d;
    if (!m.ice) m.ice = [];
    if (!m.strikes) m.strikes = [];
    if (!m.fogs) m.fogs = [];
    R = roomOf(m);
    curThins = m.ice.length ? R.thins.concat(m.ice) : R.thins;

    // Bulb timers.
    const b = m.bulb;
    b.swing = approach(b.swing, 0, d * 0.8);
    if (!b.lit) {
      b.darkT -= d;
      if (b.darkT <= 0) {
        b.lit = true; b.darkT = 0; b.lockT = C.BULB_LOCK;
        m.events.push({ type: 'bulbRelight' });
      }
    } else if (b.lockT > 0) {
      b.lockT = Math.max(0, b.lockT - d);
      if (b.lockT === 0) m.events.push({ type: 'bulbReady' });
    }

    // Portals fade.
    if (m.portals.length) {
      for (const p of m.portals) p.life -= d;
      const gone = m.portals.filter((p) => p.life <= 0);
      if (gone.length) {
        m.portals = m.portals.filter((p) => p.life > 0);
        for (const p of gone) m.events.push({ type: 'portalGone', id: p.owner, portal: p.id });
      }
    }

    for (const f of m.fighters) {
      let inp = inputs && inputs[f.id];
      if (!inp && f.isBot) inp = botInput(m, f, d);
      stepFighter(m, f, inp, d);
    }
    // Decoys run around until they time out or get hit.
    if (m.decoys.length) {
      for (const dc of m.decoys.slice()) {
        dc.life -= d;
        const owner = fighterById(m, dc.owner);
        if (dc.life <= 0 || !owner || !owner.alive) { popDecoy(m, dc, null); continue; }
        stepFighter(m, dc, decoyInput(m, dc), d);
      }
    }
    stepProjectiles(m, d);

    // Storm's lightning lands after its warning.
    if (m.strikes.length) {
      for (const s of m.strikes) {
        s.t -= d;
        if (s.t > 0) continue;
        const owner = fighterById(m, s.owner);
        for (const t of targets(m)) {
          if (!t.alive || t.id === s.owner || t.owner === s.owner) continue;
          const b = box(t);
          const nx = clamp(s.x, b.x, b.x + b.w), ny = clamp(s.y, b.y, b.y + b.h);
          if (Math.hypot(nx - s.x, ny - s.y) > C.STORM.r) continue;
          damage(m, t, owner && owner.alive ? owner : null, C.STORM.dmg, Math.sign(t.x - s.x || 1) * 3, 5, C.STORM.stun, { noBlock: true, proj: true });
        }
        m.events.push({ type: 'strike', id: s.owner, x: s.x, y: s.y, r: C.STORM.r });
      }
      m.strikes = m.strikes.filter((s) => s.t > 0);
    }
    // Fog domes fade.
    if (m.fogs.length) {
      for (const g of m.fogs) g.life -= d;
      m.fogs = m.fogs.filter((g) => g.life > 0);
    }
    // Ice ledges melt.
    if (m.ice.length) {
      for (const l of m.ice) l.life -= d;
      const melted = m.ice.filter((l) => l.life <= 0);
      if (melted.length) {
        m.ice = m.ice.filter((l) => l.life > 0);
        for (const l of melted) m.events.push({ type: 'iceMelt', x: l.x + l.w / 2, y: l.y });
      }
    }
    curThins = null;

    // End of match: one (or no) fighter with lives left, or the clock ran out.
    const left = m.fighters.filter((f) => !f.out);
    if (m.fighters.length > 1 && left.length <= 1) finish(m, left[0] || null);
    else if (m.t >= m.timeLimit) {
      const ranked = rank(m);
      const top = ranked[0];
      const tie = ranked[1] && ranked[1].stocks === top.stocks && ranked[1].hp === top.hp;
      finish(m, tie ? null : top);
    }
    return m.events;
  }

  function finish(m, winner) {
    m.ended = true;
    m.winner = winner ? winner.id : null;
    m.events.push({ type: 'end', winner: m.winner });
  }

  // Standings: most lives left, then HP, then knock-outs.
  function rank(m) {
    return m.fighters.slice().sort((a, b) =>
      (b.stocks - a.stocks) || ((b.alive ? b.hp : 0) - (a.alive ? a.hp : 0)) || (b.kills - a.kills));
  }

  // ---------- bots ----------
  const BOT_SKILL = {
    easy:   { think: 0.4, punchChance: 0.35, aimSlop: 0.6, bulbChance: 0.3 },
    normal: { think: 0.22, punchChance: 0.65, aimSlop: 0.3, bulbChance: 0.6 },
    hard:   { think: 0.1, punchChance: 0.9, aimSlop: 0.1, bulbChance: 0.9 },
  };

  // Powers a bot fires at an enemy in range (the rest have their own rules below).
  const BOT_ATTACKS = ['spidey_web', 'thor_mjolnir', 'cm_beam', 'wanda_hex', 'ironman_suit', 'panther_dash',
    'cap_shield', 'hawkeye_arrow', 'torch_flame', 'reed_stretch', 'widow_bite', 'falcon_wings', 'dd_club', 'cyclops_optic', 'magneto_metal', 'jean_tk', 'iceman_ice', 'rocket_gun', 'goblin_bombs'];

  function botPower(m, f, sk, bs, dt, out) {
    if (bs.goalBulb) return;
    const near = (r) => {
      const o = castOrigin(f);
      let best = null;
      for (const t of targets(m)) {
        if (t === f || t.owner === f.id || !t.alive || t.shield > 0 || t.phased || !canSee(m, f, t)) continue;
        const c = center(t);
        const dx = c.x - o.x, dy = c.y - o.y;
        const d = Math.hypot(dx, dy);
        if (d <= r && (!best || d < best.d)) best = { dx, dy, d, t };
      }
      return best;
    };
    // Iron Fist: once charging, let go when someone is in reach or the
    // planned charge is full (this skips the random gate below).
    if (f.chi) {
      const tg = near(C.CHI.reach * scaleOf(f) + 0.4);
      if (tg && (f.chi.t >= bs.chiHold || tg.d < 1.2)) {
        const ang = Math.atan2(tg.dy, tg.dx) + (m.rng() - 0.5) * sk.aimSlop * 0.3;
        out.cast = { id: 'ironfist_chi', ax: Math.cos(ang), ay: Math.sin(ang) };
      } else if (f.chi.t >= C.CHI.maxT + 0.6) out.cast = { id: 'ironfist_chi', ax: f.facing, ay: 0 };
      if (out.cast) return;
    }
    for (const id of activesOf(f)) {
      const a = ABILITY_BY_ID[id];
      if (!a.ready || (f.cds[id] || 0) > 0) continue;
      // Movement powers get a looser gate: the moments they help are short.
      const mobility = id === 'widow_grapple' || id === 'starlord_boots';
      if (m.rng() > sk.punchChance * dt * (mobility ? 15 : 4)) continue;
      const aimAt = (tg) => {
        const ang = Math.atan2(tg.dy, tg.dx) + (m.rng() - 0.5) * sk.aimSlop * 0.5;
        return { id, ax: Math.cos(ang), ay: Math.sin(ang) };
      };
      if (id === 'iceman_ice' && f.onGround && bs.goalY - f.y > 1.5 && m.rng() < 0.25) { out.cast = { id, alt: true }; return; }
      if (BOT_ATTACKS.indexOf(id) !== -1) {
        if (id === 'cap_shield') {
          // Raise the shield against an incoming shot, otherwise throw it.
          const threat = m.projectiles.some((p) => p.owner !== f.id && Math.hypot(p.x - f.x, p.y - f.y - 1) < 3.5 && (f.x - p.x) * p.vx > 0);
          if (threat && !f.blocking && !f.shieldOut) { out.cast = { id, alt: true }; return; }
          if (f.blocking && !threat) { out.cast = { id, alt: true }; return; }
        }
        const tg = near((a.range || 8) * 0.95);
        if (tg) { out.cast = aimAt(tg); return; }
        continue;
      }
      if (id === 'hulk_rage') {
        const tg = near(4.5);
        if ((!f.hulk && tg && f.meters.hulk_rage > 0.6) || (f.hulk && !near(9))) { out.cast = { id }; return; }
      } else if (id === 'sue_invis') {
        if (!f.invis && f.hp < 45 && near(6) && f.meters.sue_invis > 0.6) { out.cast = { id }; return; }
      } else if (id === 'vision_phase') {
        if (!f.phased && f.hp < 35 && near(4) && f.meters.vision_phase > 0.6) { out.cast = { id }; return; }
        if (f.phased && !near(4)) { out.cast = { id }; return; }
      } else if (id === 'loki_decoys') {
        if (near(6)) { out.cast = { id }; return; }
      } else if (id === 'storm_weather') {
        // Gust when crowded, otherwise lightning where the target stands (leading a runner a little).
        if (near(2.2)) { out.cast = { id, alt: true }; return; }
        const tg = near(a.range);
        if (tg) {
          const lead = tg.t.vx * C.STORM.warn * 0.6;
          const o = castOrigin(f);
          out.cast = { id, ax: tg.t.x + lead - o.x, ay: tg.t.y + 0.9 - o.y };
          return;
        }
      } else if (id === 'nightcrawler_bamf') {
        const tg = near(a.range * 1.2);
        if (tg && tg.d > 2) { out.cast = { id, alt: true }; return; }
        const dx = bs.goalX - f.x, dy = bs.goalY - f.y;
        if (!tg && Math.hypot(dx, dy) > 7 && m.rng() < 0.3) { out.cast = { id, ax: dx, ay: dy + 1 }; return; }
      } else if (id === 'thanos_snap') {
        // Snap when full, sooner if it would finish someone.
        if (f.snapM >= 1 && (near(30) || m.rng() < 0.1)) {
          const kills = targets(m).some((t) => t !== f && t.owner !== f.id && t.alive && !t.isDecoy && t.hp <= C.SNAP.dmg);
          if (kills || m.rng() < 0.3) { out.cast = { id }; return; }
        }
      } else if (id === 'goblin_glider') {
        const far = Math.hypot(bs.goalX - f.x, bs.goalY - f.y) > 5;
        if (!f.glider && far && f.meters.goblin_glider > 0.6) { out.cast = { id }; return; }
      } else if (id === 'mysterio_fog') {
        const tg = near(a.range);
        if (tg) { out.cast = { id, ax: tg.dx, ay: tg.dy }; return; }
      } else if (id === 'groot_roots') {
        const tg = near(a.range);
        if (tg && f.onGround && tg.t.onGround && Math.abs(tg.t.y - f.y) < 0.05) { out.cast = { id, ax: Math.sign(tg.dx) || f.facing, ay: 0 }; return; }
      } else if (id === 'ironfist_chi') {
        if (!f.chi && near(4.5)) { bs.chiHold = 0.3 + m.rng() * 1.2; out.cast = { id, charge: true }; return; }
      } else if (id === 'moon_switch') {
        // Moon Knight up close (harder punches), Mr. Knight to chase or climb.
        const want = near(3) ? 'moon' : 'knight';
        if (f.moon !== want && m.rng() < 0.4) { out.cast = { id }; return; }
      } else if (id === 'antman_size') {
        const tg = near(3);
        const want = tg ? 'giant' : 'tiny';
        if (f.size !== want && m.rng() < 0.3) { out.cast = { id }; return; }
      } else if (id === 'strange_portals') {
        if (m.rng() < 0.05) { const ang = m.rng() * Math.PI * 2; out.cast = { id, ax: Math.cos(ang) * 8, ay: Math.sin(ang) * 8 }; return; }
      } else if (id === 'widow_grapple') {
        if (bs.goalY - f.y > 2) { out.cast = { id, ax: (bs.goalX - f.x) * 0.3, ay: 1 }; return; }
      } else if (id === 'starlord_boots') {
        const dx = bs.goalX - f.x, dy = bs.goalY - f.y;
        if (Math.hypot(dx, dy) > 6) { out.cast = { id, ax: dx, ay: Math.max(dy, 2) }; return; }
      }
    }
  }

  function botInput(m, f, dt) {
    if (!f.alive || f.out) return {};
    const sk = BOT_SKILL[f.botSkill] || BOT_SKILL.normal;
    const bs = f.bot || (f.bot = { thinkT: 0, goalX: f.x, goalY: f.y, targetId: null, lastSeen: null, wander: f.x, mx: 0 });
    const out = { mx: 0, my: 0, jump: false, punch: false };
    bs.thinkT -= dt;

    if (bs.thinkT <= 0) {
      bs.thinkT = sk.think * (0.7 + m.rng() * 0.6);
      bs.goalBulb = false;
      // Radar bots go for the bulb when it can be broken.
      if (has(f, 'dd_radar') && m.bulb.lit && m.bulb.lockT <= 0 && m.rng() < sk.bulbChance) {
        bs.goalBulb = true;
        bs.goalX = R.bulb.x;
        bs.goalY = R.bulb.y;
      } else {
        // Nearest enemy it can see (decoys fool it); remember where it last saw them.
        let tgt = null;
        let td = Infinity;
        for (const o of targets(m)) {
          if (o === f || o.owner === f.id || !o.alive) continue;
          if (!canSee(m, f, o)) continue;
          const dd = Math.abs(o.x - f.x) + Math.abs(o.y - f.y) * 1.5;
          if (dd < td) { td = dd; tgt = o; }
        }
        if (tgt) {
          bs.targetId = tgt.id;
          bs.lastSeen = { x: tgt.x, y: tgt.y };
          bs.goalX = tgt.x + (m.rng() - 0.5) * sk.aimSlop;
          bs.goalY = tgt.y;
        } else if (bs.lastSeen && Math.abs(bs.lastSeen.x - f.x) > 0.8) {
          bs.goalX = bs.lastSeen.x; bs.goalY = bs.lastSeen.y;
        } else {
          bs.lastSeen = null;
          if (Math.abs(bs.wander - f.x) < 0.8) bs.wander = 1 + m.rng() * (R.w - 2);
          bs.goalX = bs.wander; bs.goalY = f.y;
        }
      }
    }

    const dx = bs.goalX - f.x;
    const dy = bs.goalY - f.y;
    if (f.phased || f.glider) {
      out.mx = Math.abs(dx) > 0.5 ? Math.sign(dx) : 0;
      out.my = Math.abs(dy) > 0.5 ? Math.sign(dy) : 0;
      botPower(m, f, sk, bs, dt, out);
      return out;
    }
    // Going up: one-way platforms can be jumped through from below, so stand
    // under the next platform up and jump (double jump at the top of the arc).
    if (f.onGround) bs.climb = null;          // re-plan only from solid footing
    if (dy > 1.2 || bs.goalBulb) {
      // The platform to climb to is chosen while standing and kept for the
      // whole jump: re-planning in mid-air (from the jump's height) used to
      // swap targets half way and drop the bot back down every time.
      let next = bs.climb;
      if (!next) {
        for (const p of thins()) {
          if (p.y <= f.y + 0.2 || p.y > f.y + 3.9) continue;
          const cx = clamp(bs.goalX, p.x + 0.6, p.x + p.w - 0.6);
          // Near me, but also toward the goal (so it climbs the right side).
          const score = Math.abs(cx - f.x) * 0.5 + Math.abs(bs.goalX - cx) * 0.5 + Math.abs(p.y - bs.goalY) * 0.6;
          if (!next || score < next.score) next = { p, cx, score };
        }
        if (next && f.onGround) bs.climb = next;
      }
      const wantX = next ? next.cx : bs.goalX;
      out.mx = Math.abs(wantX - f.x) > 0.25 ? Math.sign(wantX - f.x) : 0;
      const under = next && f.x > next.p.x + 0.2 && f.x < next.p.x + next.p.w - 0.2;
      // A platform off to the side (no overlap): jump from the ground just
      // before reaching it, so the double jump lands on top instead of
      // being spent after walking off an edge.
      const gap = next ? Math.max(next.p.x - f.x, f.x - (next.p.x + next.p.w), 0) : 99;
      const leadJump = next && !under && f.onGround && gap > 0 && gap < 1.6;
      const reachNow = bs.goalBulb && Math.abs(dx) < 0.9 && f.y >= 6.4;
      if (reachNow) {
        out.mx = Math.abs(dx) > 0.2 ? Math.sign(dx) : 0;
        if (f.onGround) out.jump = true;
        else if (f.vy < 1 && f.airJumps > 0) out.jump = true;
        if (f.y + hOf(f) > R.bulb.y - 1.6) { out.my = 1; out.punch = true; }
      } else if (leadJump) {
        out.jump = true;
      } else if (under || (!next && dy > 1.2)) {
        if (f.onGround) out.jump = true;
        else if (f.vy < 1.5 && f.airJumps > 0) out.jump = true;
      }
    } else if (dy < -1.2 && f.onGround && onThin(f)) {
      // Going down: drop through.
      out.my = -1;
      out.jump = !f.prevJump;
    } else {
      out.mx = Math.abs(dx) > 0.7 ? Math.sign(dx) : 0;
    }

    // A pillar in the way: jump, and double-jump near the top of the arc.
    if (out.mx && !bs.goalBulb) {
      const hw = hwOf(f);
      const probe = { x: out.mx > 0 ? f.x + hw : f.x - hw - 0.7, y: f.y + 0.1, w: 0.7, h: hOf(f) - 0.2 };
      if (R.solids.some((r) => r.inner && rectsOverlap(probe, r))) {
        if (f.onGround) out.jump = true;
        else if (f.vy < 1 && f.airJumps > 0) out.jump = true;
      }
    }

    botPower(m, f, sk, bs, dt, out);

    // Punch an enemy in reach.
    if (!bs.goalBulb && !out.cast) {
      const reach = C.PUNCH.reach * scaleOf(f);
      for (const o of targets(m)) {
        if (o === f || o.owner === f.id || !o.alive || o.shield > 0) continue;
        if (!canSee(m, f, o)) continue;
        const ox = o.x - f.x;
        const oy = o.y - f.y;
        const front = Math.abs(ox) < reach + 0.4 + hwOf(o) && Math.abs(oy) < 1.0 * scaleOf(f);
        const above = Math.abs(ox) < 0.8 && oy > 0.8 && oy < 2.6;
        if ((front || above) && f.punchCd <= 0 && m.rng() < sk.punchChance * dt * 12) {
          if (front) out.mx = Math.sign(ox) || f.facing;
          out.my = above && !front ? 1 : out.my;
          out.punch = true;
          break;
        }
      }
    }
    // Jump inputs are edges: release between presses — except while flying,
    // when a bot keeps holding jump to climb.
    if (out.jump && f.prevJump && !(flyStats(f) && !f.onGround && dy > 1.2)) out.jump = false;
    if (out.punch && f.prevPunch) out.punch = false;
    return out;
  }

  return {
    C, ROOM: CLASSIC, ROOMS, ROOM_IDS, roomOf, useRoom, BUDGET, MAX_ACTIVE, ABILITIES, ABILITY_BY_ID, BOT_SKILL,
    makeRng, checkLoadout, randomLoadout, createMatch, step, rank, animOf,
    canSee, isDark, fighterById, has, botInput, punchBox, activesOf, autoAim, castOrigin, cast,
    targets, scaleOf, hOf, hwOf, box, center, flyStats, wallDist,
  };
});
