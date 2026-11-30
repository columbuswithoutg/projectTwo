/************************************************
 * ARENA SHOP LOGIC — Arena points and power unlocks (docs/ARENA-DESIGN.md
 * step 8). Pure rules, shared by the server (routes/arena.js, the lobby
 * check in server/arena.js) and the page (js/views/arena.js).
 *
 *   points earned = pointsPerTitle × titles watched (first watches only;
 *                   titles watched before this shipped count too)
 *   balance       = earned − spent
 *   price         = a power's kit cost × priceMul
 *   owned         = the starter set + what was bought (bought = for good)
 *
 * The admin can change pointsPerTitle, priceMul and the starter set
 * (AdminConfig.arena); `cfg` below is that config, or DEFAULTS.
 ************************************************/
(function (root, factory) {
  const api = factory(root);
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.ArenaShopLogic = api;
})(typeof self !== 'undefined' ? self : typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  const Logic = (typeof module !== 'undefined' && module.exports) ? require('./arena-logic.js') : root.ArenaLogic;

  const DEFAULTS = {
    pointsPerTitle: 10,
    priceMul: 5,
    // Cheap, simple powers: together 11 kit points, so a full kit on day one.
    starters: ['spidey_web', 'dd_club', 'wolvie_heal', 'widow_bite', 'widow_grapple', 'starlord_boots'],
  };
  const LIMITS = { pointsPerTitle: [1, 100], priceMul: [1, 50] };

  // A config with every field present and in range (unknown starter ids dropped).
  function config(raw) {
    const r = raw && typeof raw === 'object' ? raw : {};
    const num = (v, [lo, hi], d) => { const n = Math.round(Number(v)); return Number.isFinite(n) && n >= lo && n <= hi ? n : d; };
    const starters = Array.isArray(r.starters)
      ? [...new Set(r.starters.filter((id) => typeof id === 'string' && Logic.ABILITY_BY_ID[id]))]
      : DEFAULTS.starters.slice();
    return {
      pointsPerTitle: num(r.pointsPerTitle, LIMITS.pointsPerTitle, DEFAULTS.pointsPerTitle),
      priceMul: num(r.priceMul, LIMITS.priceMul, DEFAULTS.priceMul),
      starters,
    };
  }

  function priceOf(id, cfg) {
    const a = Logic.ABILITY_BY_ID[id];
    return a ? a.cost * config(cfg).priceMul : null;
  }
  function earned(titlesWatched, cfg) { return Math.max(0, Math.floor(+titlesWatched || 0)) * config(cfg).pointsPerTitle; }
  function balance(titlesWatched, spent, cfg) { return Math.max(0, earned(titlesWatched, cfg) - Math.max(0, +spent || 0)); }

  function isStarter(id, cfg) { return config(cfg).starters.includes(id); }
  // Every power this player may use online: starters + bought.
  function ownedSet(bought, cfg) {
    const s = new Set(config(cfg).starters);
    for (const id of bought || []) if (Logic.ABILITY_BY_ID[id]) s.add(id);
    return s;
  }

  // Can this player buy `id` now? → { ok, price, error }
  function canBuy(id, state, cfg) {
    const a = Logic.ABILITY_BY_ID[id];
    if (!a || !a.ready) return { ok: false, error: 'Unknown power' };
    const st = state || {};
    if (ownedSet(st.bought, cfg).has(id)) return { ok: false, error: 'You already have it' };
    const price = priceOf(id, cfg);
    const bal = balance(st.titles, st.spent, cfg);
    if (bal < price) {
      const short = price - bal;
      const titles = Math.ceil(short / config(cfg).pointsPerTitle);
      return { ok: false, price, error: `Watch ${titles} more title${titles === 1 ? '' : 's'} to unlock it` };
    }
    return { ok: true, price };
  }

  // The first power in a loadout this player doesn't own, or null.
  function firstLocked(loadout, owned) {
    for (const id of loadout || []) if (!owned.has(id)) return id;
    return null;
  }
  function lockedMessage(id) {
    const a = Logic.ABILITY_BY_ID[id];
    const name = a ? `${a.hero}: ${a.name}` : 'That power';
    return `You don't own ${name} yet — buy it in Build your kit, or try it in Practice`;
  }

  return { DEFAULTS, LIMITS, config, priceOf, earned, balance, isStarter, ownedSet, canBuy, firstLocked, lockedMessage };
});
