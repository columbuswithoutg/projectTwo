/************************************************
 * server/arena-shop.js — Arena points + power unlocks on the server
 * (rules: js/arena-shop-logic.js; design: docs/ARENA-DESIGN.md step 8).
 *
 *   shop(userId)      → what the page shows: points, owned, prices, starters
 *   buy(userId, id)   → one atomic update: refuses when already owned or the
 *                       balance is short (so a double click can't spend twice)
 *   ownedPowers(id)   → Set of powers usable online (starters + bought); the
 *                       lobby check in server/arena.js uses it
 *   invalidateConfig()→ the admin changed AdminConfig.arena
 *
 * The balance is never stored: points per title × watchedProjects.length −
 * arena.spent, so titles watched before the shop existed count too.
 * create(deps) takes { User, AdminConfig } for tests; the default export
 * uses the real models.
 ************************************************/
const Shop = require('../js/arena-shop-logic');
const { ttlCache } = require('./ttl-cache');

function create(deps) {
  const d = deps || {};
  const User = d.User || require('../models/user');
  const AdminConfig = d.AdminConfig || require('../models/AdminConfig');

  const cfgCache = ttlCache(async () => {
    const doc = await AdminConfig.findOne({}, 'arena').lean();
    return Shop.config(doc && doc.arena);
  }, 15000);
  const getConfig = () => cfgCache.get();

  async function stateOf(userId) {
    const u = await User.findById(userId, 'watchedProjects.projectId arena').lean();
    if (!u) return null;
    const a = u.arena || {};
    return { titles: (u.watchedProjects || []).length, spent: Math.max(0, +a.spent || 0), bought: Array.isArray(a.owned) ? a.owned : [] };
  }

  function view(st, cfg) {
    const prices = {};
    for (const id of Object.keys(require('../js/arena-logic').ABILITY_BY_ID)) prices[id] = Shop.priceOf(id, cfg);
    return {
      points: Shop.balance(st.titles, st.spent, cfg),
      earned: Shop.earned(st.titles, cfg),
      spent: st.spent,
      titles: st.titles,
      pointsPerTitle: cfg.pointsPerTitle,
      priceMul: cfg.priceMul,
      starters: cfg.starters.slice(),
      bought: st.bought.slice(),
      owned: [...Shop.ownedSet(st.bought, cfg)],
      prices,
    };
  }

  async function shop(userId) {
    const [cfg, st] = await Promise.all([getConfig(), stateOf(userId)]);
    if (!st) return { ok: false, status: 404, error: 'User not found' };
    return { ok: true, shop: view(st, cfg) };
  }

  async function buy(userId, id) {
    const cfg = await getConfig();
    const st = await stateOf(userId);
    if (!st) return { ok: false, status: 404, error: 'User not found' };
    const check = Shop.canBuy(id, st, cfg);
    if (!check.ok) return { ok: false, status: 400, error: check.error, shop: view(st, cfg) };
    const price = check.price;
    // Atomic: still not owned, and (titles × points − spent) still covers the price.
    const res = await User.updateOne(
      {
        _id: userId,
        'arena.owned': { $ne: id },
        $expr: {
          $gte: [
            { $subtract: [
              { $multiply: [{ $size: { $ifNull: ['$watchedProjects', []] } }, cfg.pointsPerTitle] },
              { $ifNull: ['$arena.spent', 0] },
            ] },
            price,
          ],
        },
      },
      { $addToSet: { 'arena.owned': id }, $inc: { 'arena.spent': price } }
    );
    const after = await stateOf(userId);
    if (!res || !(res.modifiedCount || res.nModified)) {
      const again = Shop.canBuy(id, after || st, cfg);
      return { ok: false, status: 409, error: again.ok ? 'Try again' : again.error, shop: view(after || st, cfg) };
    }
    return { ok: true, bought: id, price, shop: view(after, cfg) };
  }

  async function ownedPowers(userId) {
    const [cfg, st] = await Promise.all([getConfig(), stateOf(userId)]);
    return Shop.ownedSet(st ? st.bought : [], cfg);
  }

  return { shop, buy, ownedPowers, getConfig, invalidateConfig: () => cfgCache.invalidate() };
}

let instance = null;
function get() { return instance || (instance = create()); }

module.exports = {
  create,
  shop: (...a) => get().shop(...a),
  buy: (...a) => get().buy(...a),
  ownedPowers: (...a) => get().ownedPowers(...a),
  invalidateConfig: () => { if (instance) instance.invalidateConfig(); },
};
