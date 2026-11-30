const mongoose = require('mongoose');

const WatchEntrySchema = new mongoose.Schema({
  projectId: { type: String, required: true },
  count: { type: Number, default: 1 },
  watchedWith: [{ type: String, default: [] }], // stores usernames
  // When the latest watch finished (POST /api/progress/complete). Null on
  // entries from before it existed. Drives the board's "Last N watched".
  lastWatchedAt: { type: Date, default: null },
  memories: [{
    url: { type: String },
    type: { type: String, enum: ['image', 'video'] },
    caption: { type: String, default: '' },
    uploadedAt: { type: Date, default: Date.now }
  }]
}, { _id: false });

// A project the user has pressed "Start watching" on (the board's In
// progress column). For a series, `episode` is the 0-based episode being
// watched and `startedAt` is null between episodes (waiting for the next
// "Start episode N"). `rewatch` marks a session started from Done.
const WatchSessionSchema = new mongoose.Schema({
  projectId: { type: String, required: true },
  episode: { type: Number, default: 0 },
  startedAt: { type: Date, default: null },
  rewatch: { type: Boolean, default: false }
}, { _id: false });

const UserSchema = new mongoose.Schema({
  username: { type: String, required: true, unique: true },
  // Lower-cased copy of `username` so the case-insensitive lookups (login,
  // whispers, DMs, friend search) hit an index instead of a regex scan —
  // server/username.js. Filled for new accounts by the pre-validate hook
  // below; older accounts get it from scripts/backfill-username-lower.js (or
  // heal on their next lookup). No default on purpose: the index is sparse,
  // and a null default would be a duplicate key for every legacy account.
  // usernameLowerConflict marks the rare legacy pair that differs only by
  // case — the newer one keeps no usernameLower and is found by exact match.
  usernameLower: { type: String },
  usernameLowerConflict: { type: Boolean },
  password: { type: String, required: true },
  watchedProjects: { type: [WatchEntrySchema], default: [] },
  watchSessions: { type: [WatchSessionSchema], default: [] },
  profilePicture: { type: String, default: '' },
  walkers: { type: mongoose.Schema.Types.Mixed, default: [] },
  // Set by every POST /api/progress/walkers. No default on purpose: absent
  // means "never saved", so GET can tell that from "cleared" ([] saved) and
  // the client keeps its local picks instead of wiping them (MAP2-09b).
  walkersSavedAt: { type: Date },
  // Lifetime Infinity Stone snaps performed in the shared /world PvP contest.
  // Incremented server-side in routes/world-socket.js on a successful snap;
  // ranked in the /api/friends/stones leaderboard. (Replaced the old
  // per-player daily stoneHunt, which is gone with the shared redesign.)
  stoneSnaps: { type: Number, default: 0 },
  // Doomsday story share (routes/share.js). shareToken is the secret in the
  // public /s/<token> link — set when the user first shares, removed when
  // they turn the link off (a new share then mints a new one, so old stories
  // stay dead). No default: the index is sparse. shareJoins counts accounts
  // created from "Start your own" on that page.
  shareToken: { type: String },
  shareJoins: { type: Number, default: 0 },
  // Arena power shop (js/arena-shop-logic.js, routes/arena.js): powers bought
  // with Arena points, and the points spent on them. The balance itself is
  // worked out from watchedProjects (points per title × titles − spent).
  arena: {
    owned: { type: [String], default: [] },
    spent: { type: Number, default: 0, min: 0 }
  },
  // Admin-panel fields. isAdmin is set manually in MongoDB (no public path
  // to admin promotion). banned/bannedAt/banReason gate the user out of the
  // app; tokenVersion is bumped on ban so existing JWTs invalidate without
  // a per-request DB hit on the common path (compare claim vs stored).
  isAdmin: { type: Boolean, default: false, index: true },
  banned: { type: Boolean, default: false, index: true },
  bannedAt: { type: Date, default: null },
  banReason: { type: String, default: '', maxlength: 280 },
  tokenVersion: { type: Number, default: 0 },
  // True from sign-up until the first-run welcome is finished or skipped
  // (POST /api/progress/onboarding). While it is open the welcome may mark
  // titles the user says they've already seen as watched, ONCE — accounts
  // that predate the field never get it.
  onboardingOpen: { type: Boolean, default: false },
  // Last time this user made an authed request. Updated by the auth
  // middleware at most once per minute per user (throttled in-memory) so
  // the "online" badge in the admin Users tab doesn't 2x our DB writes.
  lastActiveAt: { type: Date, default: null, index: true },
  // /home playground character — the layered SVG / 3D rig built via the
  // in-app character builder. Each value is a small integer index into the
  // option arrays defined client-side in js/playground.js (palettes) and
  // both renderers (playground.js + playground3d.js for hair/face/hat/etc.).
  // Stays unset (null) until the user saves their first build, which is
  // also the cue that triggers the builder modal automatically on first
  // visit (the `character.skin == null` check in views/home.js).
  // Slots: skin, hair (style+color), shirt, pants, eyes (color+shape),
  // facial hair (style+color), glasses, hat, shoes.
  // `build` (body size/bulk) and `gear` (hero gear set) were added for the
  // Avengers presets; `skin` max bumped 11→12 for the Hulk green tone. Option
  // counts mirror js/playground.js + routes/profile.js — keep all three in sync.
  homeCharacter: {
    skin:            { type: Number, default: null, min: 0, max: 12 },
    hairStyle:       { type: Number, default: null, min: 0, max: 13 },
    hairColor:       { type: Number, default: null, min: 0, max: 13 },
    shirtColor:      { type: Number, default: null, min: 0, max: 16 },
    pantsColor:      { type: Number, default: null, min: 0, max: 15 },
    eyeColor:        { type: Number, default: null, min: 0, max: 7 },
    eyeShape:        { type: Number, default: null, min: 0, max: 4 },
    facialHairStyle: { type: Number, default: null, min: 0, max: 5 },
    facialHairColor: { type: Number, default: null, min: 0, max: 13 },
    glasses:         { type: Number, default: null, min: 0, max: 4 },
    hat:             { type: Number, default: null, min: 0, max: 4 },
    shoeColor:       { type: Number, default: null, min: 0, max: 7 },
    build:           { type: Number, default: null, min: 0, max: 3 },
    bodyType:        { type: Number, default: null, min: 0, max: 1 },   // 0 Realistic, 1 Box
    gear:            { type: Number, default: null, min: 0, max: 6 },   // DEPRECATED (round 2): ignored by renderer; kept for old docs
    // Clothing SHAPE slots — maxes mirror js/playground.js array lengths +
    // routes/profile.js HOME_CHARACTER_RANGES. Keep all three in sync. 0 =
    // legacy/plain for shirt/pants/shoe, 0 = None for the rest.
    shirtStyle:      { type: Number, default: null, min: 0, max: 8 },
    pantsStyle:      { type: Number, default: null, min: 0, max: 6 },
    shoeStyle:       { type: Number, default: null, min: 0, max: 6 },
    outerwear:       { type: Number, default: null, min: 0, max: 6 },
    outerwearColor:  { type: Number, default: null, min: 0, max: 16 },
    suit:            { type: Number, default: null, min: 0, max: 5 },
    suitColor:       { type: Number, default: null, min: 0, max: 7 },
    gloves:          { type: Number, default: null, min: 0, max: 3 },
    belt:            { type: Number, default: null, min: 0, max: 4 },
    mask:            { type: Number, default: null, min: 0, max: 4 },
    accessoryColor:  { type: Number, default: null, min: 0, max: 5 },
    // Round 2: gender, accent/secondary colors (max = palette.length due to the
    // "Auto" sentinel at index 0), reusable hero slots + their colors.
    gender:          { type: Number, default: null, min: 0, max: 2 },
    shirtColor2:     { type: Number, default: null, min: 0, max: 17 },
    pantsColor2:     { type: Number, default: null, min: 0, max: 16 },
    outerwearColor2: { type: Number, default: null, min: 0, max: 17 },
    shoeColor2:      { type: Number, default: null, min: 0, max: 8 },
    helmet:          { type: Number, default: null, min: 0, max: 6 },
    helmetColor:     { type: Number, default: null, min: 0, max: 16 },
    prop:            { type: Number, default: null, min: 0, max: 6 },
    propColor:       { type: Number, default: null, min: 0, max: 16 },
    emblem:          { type: Number, default: null, min: 0, max: 7 },
    emblemColor:     { type: Number, default: null, min: 0, max: 16 }
  },
  // Project-themed room layout for /home. Each room is a 1×1 grid cell;
  // world-space cell size + wall/doorway geometry are derived at render time
  // (see js/playground3d.js). The room count is gated server-side to
  // floor(watchedProjects.length / 2) — see routes/profile.js validation.
  homeLayout: {
    rooms: {
      type: [{
        projectId: { type: String, required: true },
        gx:        { type: Number, required: true },
        gy:        { type: Number, required: true },
        _id: false
      }],
      default: []
    }
  },
  // Decoration of each /home room, keyed by the room's projectId — the same
  // house shape as a /world house (models/WorldHouse.js). Always written
  // through WorldHouseLogic.validateHouse (routes/profile.js), so Mixed is
  // safe. Kept when a room leaves the layout, so putting it back restores it.
  homeHouses: { type: mongoose.Schema.Types.Mixed, default: {} },
  // The ONE roof over the whole home — { roofStyle, roofColor, roofDir,
  // chimney } — taken from the latest room save (server/house.js pickRoof).
  // null: derived from the first decorated room, else the plain roof.
  homeRoof: { type: mongoose.Schema.Types.Mixed, default: null }
}, { timestamps: true });

UserSchema.index({ usernameLower: 1 }, { unique: true, sparse: true });
UserSchema.index({ shareToken: 1 }, { unique: true, sparse: true });

// New accounts always carry usernameLower. Existing documents are left
// alone here (an unrelated save must never hit a duplicate key because of
// a legacy case-twin) — the backfill script handles those.
UserSchema.pre('validate', function () {
  if (this.isNew && typeof this.username === 'string' && !this.usernameLower) {
    this.usernameLower = this.username.trim().toLowerCase();
  }
});

module.exports = mongoose.model('User', UserSchema);