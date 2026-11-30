/************************************************
 * ARENA ROUTES — /api/arena (the power shop; lobbies and matches are on the
 * /arena Socket.IO namespace, routes/arena-socket.js)
 *
 *   GET  /shop   your Arena points, owned powers, prices, starter set
 *   POST /buy    { id } buy a power with Arena points (no refunds)
 ************************************************/
const express = require('express');
const router = express.Router();
const auth = require('../middleware/auth');
const ArenaShop = require('../server/arena-shop');

const userIdOf = (req) => String((req.user && (req.user.id || req.user.userId)) || '');

router.get('/shop', auth, async (req, res) => {
  try {
    const r = await ArenaShop.shop(userIdOf(req));
    if (!r.ok) return res.status(r.status || 400).json({ error: r.error });
    res.json(r.shop);
  } catch (e) {
    console.error('[arena] shop failed', e && e.message);
    res.status(500).json({ error: 'Server error' });
  }
});

router.post('/buy', auth, async (req, res) => {
  const id = req.body && typeof req.body.id === 'string' ? req.body.id.slice(0, 40) : '';
  if (!id) return res.status(400).json({ error: 'Which power?' });
  try {
    const r = await ArenaShop.buy(userIdOf(req), id);
    if (!r.ok) return res.status(r.status || 400).json({ error: r.error, shop: r.shop });
    res.json({ ok: true, bought: r.bought, price: r.price, shop: r.shop });
  } catch (e) {
    console.error('[arena] buy failed', e && e.message);
    res.status(500).json({ error: 'Server error' });
  }
});

module.exports = router;
