/************************************************
 * ARENA SOCKET — the /arena Socket.IO namespace
 *
 * Its own namespace so the arena never touches /world's connection logic.
 * Handshake auth is the same as /world's (auth.validateToken: signature,
 * bans, forced log-outs) and resolves the authoritative username; a user
 * may hold a few arena sockets at once (tabs), no more. A ban / forced
 * log-out drops their arena sockets too (chained onto auth.onInvalidate,
 * which routes/world-socket.js sets first).
 *
 * The lobbies and matches themselves live in server/arena.js.
 ************************************************/
const auth = require('../middleware/auth');
const { sanitizeCharacter } = require('../server/character');
const Arena = require('../server/arena');
const { getFriendIds } = require('../server/friendship');
const ArenaShop = require('../server/arena-shop');

const MAX_SOCKETS_PER_USER = 3;

let instance = null;

module.exports = (io) => {
  const nsp = io.of('/arena');
  // Private lobbies show up for friends of their players (accepted friendships).
  // Online lobbies only take powers the player owns (starters + bought).
  instance = Arena.create({ sanitizeLook: sanitizeCharacter, friendIds: (userId) => getFriendIds(userId), ownedPowers: (userId) => ArenaShop.ownedPowers(userId) });
  instance.attach(nsp);

  nsp.use(async (socket, next) => {
    try {
      const token = socket.handshake.auth && socket.handshake.auth.token;
      const result = await auth.validateToken(token);
      if (!result.ok) return next(new Error(result.error || 'Unauthorized'));
      const userId = String(result.payload.id);
      let mine = 0;
      for (const [, s] of nsp.sockets) if (s.data && s.data.userId === userId) mine++;
      if (mine >= MAX_SOCKETS_PER_USER) return next(new Error('Too many connections'));
      socket.data.userId = userId;
      socket.data.username = result.username || null;
      next();
    } catch (e) {
      console.error('[arena-socket] handshake error', e && e.message);
      next(new Error('Server error'));
    }
  });

  nsp.on('connection', (socket) => instance.register(socket));

  const prev = auth.onInvalidate;
  auth.onInvalidate = (userId) => {
    if (typeof prev === 'function') { try { prev(userId); } catch (_) {} }
    for (const [, s] of nsp.sockets) {
      if (s.data && String(s.data.userId) === String(userId)) { try { s.disconnect(true); } catch (_) {} }
    }
  };
  return instance;
};

module.exports.endAll = () => (instance ? instance.endAll() : 0);
