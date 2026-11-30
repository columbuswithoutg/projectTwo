# Arena — design (Q&A 2026-11-30, waiting for approval)

A hero fighting arena inside projectTwo, built from Hero Militia's fighting ideas
(`Desktop\Project\hero-militia`), but in one closed room with Smash-style platforms.
Players pick their powers BEFORE the match instead of grabbing drops.

## Where it lives
- Inside projectTwo. Two ways in: an Arena building on the /world map (walk in → opens the
  Arena page) and an **Arena** link in the site's nav (`/arena`).
- Players are logged-in projectTwo users and appear as their own customised 3D character.

## Look and camera
- 3D on a 2D plane (2.5D): fighters are the projectTwo 3D avatars, moving only left/right/up/down,
  camera from the side, like Smash.
- Every equipped ability adds a costume piece over the player's own avatar
  (Cap's shield on the arm, Mjolnir in hand, Daredevil's red mask, Falcon's wings…).

## The room
- One room to start: closed on all sides (no falling out), a main floor plus floating platforms
  you can jump up through and drop down through.
- **The Daredevil bulb** hangs in the room:
  - Only a player with **Daredevil: Radar Sense** can break it.
  - The room goes dark for ~10 s. Daredevil players see everyone as radar outlines; everyone else
    sees only a few metres around themselves.
  - The bulb then relights and is unbreakable for ~25 s, so the room can't stay dark.
  - Numbers are starting values, tuned after playtests.

## Base fighter (no power)
- Smash-style movement: run, double jump, drop through thin platforms, wall slide.
  Flying only comes from powers.
- **No guns or grenades.** Punch is always available; everything else is powers.
- 100 HP per life, **3 lives (stocks)** by default. At 0 HP you lose a life and respawn after ~3 s
  with a short spawn shield. Last one standing wins.

## Loadout (pick before the match)
- Fixed budget: **12 points per match** for everyone. Abilities cost 1–6 by strength.
- Up to **4 active abilities** (4 buttons) plus any number of passives, all under the budget.
- Watched points will UNLOCK abilities later; **for now every ability is free** so everyone can try all.
- Costs live in one table so they can be tuned (later from the admin page).
- Only the unique and useful moves from Hero Militia carry over, not every skill.
  A hero item can be an **accessory** that does more than one thing (Cap's shield).

### Starting ability list (costs are proposals)
| Ability | Type | What it does | Cost |
|---|---|---|---|
| **Daredevil: Radar Sense** (new) | passive + bulb | Can break the bulb; sees in the dark as radar outlines | 3 |
| Thor: Mjolnir | active | Chain lightning; hold to fly short bursts | 6 |
| Captain Marvel: Photon Beam | active | Held piercing beam | 5 |
| Scarlet Witch: Hex Grab | active | Lift then fling (wall slam bonus) | 6 |
| Hulk: Rage | active | Turn into Hulk on a meter (big smash, takes far less damage) | 5 |
| Iron Man: Suit | active | Repulsor blast + flight | 5 |
| Doctor Strange: Portals | active | Place two linked portals | 3 |
| Spider-Man: Web Shooters | active | Web shot roots the target 1.5 s | 2 |
| Black Panther: Kinetic Dash | active | Dash through enemies; stores damage taken | 3 |
| Loki: Decoys | active | Spawn 2 decoys | 2 |
| Captain America: Shield (accessory) | active | Tap = bouncing throw, hold = raise shield (blocks the front, reflects shots) | 3 |
| Wolverine: Healing Factor | passive | Regenerate HP | 2 |
| Hawkeye: Homing Arrow | active | Arrows that home in, small blast | 2 |
| Human Torch: Flame On | active | Fireballs + flame flight | 4 |
| Invisible Woman: Invisibility | active | Hold to turn invisible (faint shimmer) | 3 |
| Mr. Fantastic: Stretch Punch | active | Long-reach punch | 2 |
| Vision: Phase | active | Float through walls, immune, can't attack | 4 |
| Black Widow: Widow's Bite | active | Stun darts 0.6 s | 2 |
| Black Widow: Grapple Line | active | Reel to the wall you aim at | 1 |
| Star-Lord: Rocket Boots | active | Burst along the aim | 2 |
| Ant-Man: Size Shift | active | Tiny (fast) → giant (half damage, stomp) → normal | 3 |
| Falcon: Wings + Redwing | passive + active | Glide; drone shots that chase enemies | 3 |

Dropped as "just a projectile": Strange's bolts, Star-Lord's guns, Iron Man/Loki/Ant-Man basic shots, Wolverine's claws.

## Controls (MOBA-style aiming)
- **Phone:** left stick moves, jump button, punch button, 4 ability buttons.
  Press an ability button and drag to aim — a skill-shot arrow/circle shows the range; release to cast,
  drag back to the centre to cancel. A quick tap casts at the nearest enemy.
- **Desktop:** WASD/Space to move and jump, J to punch, hold 1–4 to show the aim indicator at the mouse,
  release to cast; a quick tap casts at the nearest enemy.

## Lobbies
- Online, real projectTwo users over the site's live connection; the server runs the match.
- Host picks 1v1 or free-for-all, **up to 12 players**, lives 1–5 (default 3), bots on/off.
- **Bots** fill empty slots, roll random legal loadouts under the same budget, and a bot with
  Radar Sense breaks the bulb when it can.

## Progress
- 2026-11-30: steps 1 and 2 built and verified (uncommitted). `/arena` is reachable by URL only (no nav link until step 6).
  Rules: `js/arena-logic.js` (+ `test/arena-logic.test.js`); 3D page: `js/arena.js`, `js/views/arena.js`,
  `styles/pages/arena.css`.
- 2026-11-30 (later): step 3 done + the first aimed power (Spider-Man Web Shooters) to prove the aiming.
  Loadout kit strip (4 numbered active slots + passives, budget bar); MOBA aiming (hold 1–4 + mouse / drag a
  power button, quick tap = nearest visible enemy, right-click / drag back to cancel); cooldown sweeps; costume
  pieces (Daredevil cowl, spider emblem). Fixed from the user's first play: bodies faced backwards (characters
  face +Z), W/Up now jumps, box bodies animate, right-click menu blocked, Radar Sense bots were drawn tiny.
  Next: the remaining Hero Militia powers one at a time (step 4).
- 2026-11-30 (step 4): all 22 powers built and switched on one at a time, each with its own test in
  `test/arena-powers.test.js` (plus a 12-bot all-powers stress test). Each power's exact numbers are in its
  `blurb` / `C` in `js/arena-logic.js`. Changes from the table above while building:
  Cap's shield: quick tap raises it, aimed release throws it (one hit per fighter per throw, then it returns).
  Hulk takes 60% less damage (not 92%: lives make that too strong). Wolverine is 3 HP/s. Vision's Phase =
  float freely + immune (the room has no inner walls to phase through). Radar Sense also senses invisible fighters.
  Bugs found and fixed: a float-rounding overlap lifted a giant onto the wall top; grapple to a platform
  underside now climbs onto it; Ant-Man's giant punch is the stomp only. Next: online lobbies (step 5).
- 2026-11-30 (step 5): online lobbies. `/arena` has Practice / Online tabs. Server: `server/arena.js`
  (lobbies + 60 Hz server-run matches, 30 Hz snapshots) on its own Socket.IO namespace `/arena`
  (`routes/arena-socket.js`, same token check + ban hook as /world). Host settings: name, 1v1 / FFA,
  max players 2–12, lives 1–5, bots filling empty seats (0–11) + skill, time limit 3/5/7/10 min.
  Join / ready / kick / start whenever; full or running lobbies turn joiners away; a drop mid-match = a
  bot plays the seat until the player comes back (refresh resumes straight into the match); held controls
  expire after 250 ms; after the results everyone is back in the lobby. Client draws ~70 ms behind the
  newest snapshot, smoothing between two (no prediction yet — fine on good connections; revisit if laggy).
  Known limit: snapshots include invisible fighters (a modded client could show them). Tests:
  `test/arena-server.test.js`. Verified with two real logged-in players in two browser tabs.
  Next: step 6 (the /world Arena building + nav link).
- 2026-11-30 (step 6 + restyle): /arena now looks like the owner's Hero Militia game (its style.css palette,
  glass panels, chunky ink-edged buttons, tilted outlined logo): a bots-only match plays behind the menus;
  main menu (3D character preview, FIGHT vs bots, Play online, Powers, How to play, practice settings);
  full-screen hero-card power picker; Hero Militia online/lobby layouts; in-match HUD (rank chip,
  health/lives/flight panel, timer + bulb, powers panel, kill feed, KO / respawn message, outlined name
  tags with mini health bars) and Hero Militia-style touch rings. Entry points: "Arena" in the side
  drawer (both variants) and a red-and-gold Arena hall in /world beside the start island (spot picked from
  the map data; walkway + floor join the walkable area; "Enter the Arena (E)" → /arena). Help guide has
  an Arena section (GUIDE_VERSION 3). Next: step 7 (new heroes, batch by batch).
- 2026-11-30 (identity): the user meant only the hero-card picker to copy Hero Militia, so the Arena got
  its own look back (site dark / red theme, Bebas headings; Smash-style fighter cards + name pills in the
  match). Kept from the Hero Militia look: "Build your kit" hero cards, the 4-slot kit, the character card;
  the bots match still plays behind the menus. Home = your fighter + kit + Practice vs bots + lobbies
  (list, Join with code, Create). Lobbies now have 6-character room codes (anyone with the code joins) and
  Public / Private: private lobbies are listed only for friends of someone in them (server/friendship.js
  getFriendIds, refreshed per minute), everyone else needs the code.
- 2026-11-30 (step 7, batch 1): Billy Club, Chi Punch, Unbreakable and Moon Knight Switch built one at a time,
  each with its own test (powers 21–24 in `test/arena-powers.test.js`), bot use, costume piece, effects and a
  picture card. Details settled while building: the club flies through enemies and its ricochet can hit the
  same fighter again; Chi Punch starts charging on press (`cast: { id, charge: true }`, sent online too) and
  lets go on release, a quick tap = an uncharged punch at the nearest enemy, cancelling still lets it go, a
  hit while charging loses it (1 s wait), it lets go by itself after 3 s; Luke Cage's "can't be stunned"
  covers every non-punch hit (punches still make him flinch). Next: batch 2 (mutants).
- 2026-11-30 (step 7, batch 2): Storm, Cyclops, Magneto, Nightcrawler, Jean Grey and Iceman built one at a
  time (powers 25–30 in `test/arena-powers.test.js`), with bots, costume pieces, effects, online snapshot
  fields (`strikes`, `ice`, `frozenT`) and picture cards (Fox X-Men films, X-Men Movies Wiki). Details settled
  while building: Storm's gust also turns enemy shots round (they become hers); Storm flies 2 s, Magneto 3 s;
  Cyclops' beam is blocked by a raised Cap shield (not reflected); Nightcrawler's tap picks the nearest enemy
  he can see within 10 m and lands on the side they face away from; Jean's wave also sends a thrown Cap
  shield home; Iceman's "ramp" is a 3.2 m ice ledge a jump up in front of him (one at a time, melts after
  6 s; anyone can stand on it); frozen = can't move, jump, punch or cast for 1 s, and Luke Cage can't be
  frozen. Next: batch 3 (Drax, Rocket, Groot).
- 2026-11-30 (step 7, batch 3): Drax, Rocket and Groot built one at a time (powers 31–33), with bots, costume
  pieces, effects and picture cards. Details settled while building: Drax's stand-still invisibility is the same
  invisibility as Sue's (seen up close or by radar; homing shots and bots lose him) and moving, jumping or
  attacking ends it, restarting the 2 s; Rocket's recoil is a 6 m/s shove, and shooting down while airborne
  gives a lift; Groot's roots always run left or right along the floor / platform he stands on (aiming up or
  down only picks the side), stop at the platform's edge, can't be cast in the air, and a held fighter shows a
  bark-coloured cage (Luke Cage can't be held). Next: batch 4 (villains).
- 2026-11-30 (step 7, batch 4): Thanos, Ultron, Green Goblin (two powers) and Mysterio built one at a time
  (powers 34–38), with bots, costume pieces, effects, online fields (`snapM`, `glider`, `uploaded`, `fogs`) and
  picture cards. Step 7 is done: 40 powers in all. Details settled while building: the gauntlet fills from
  120 damage dealt + taken and is kept through knock-outs; the snap takes a flat 50 HP from every enemy
  (spawn shields, raised shields, Hulk / giant toughness and phase don't help) and whoever it finishes
  crumbles into drifting dust (head first, blown away from where they faced) instead of lying down; Ultron's
  upload also saves him from a snap (no dust); pumpkin bombs bounce off floors, walls and platform tops
  once, burst on contact, and burst on a 2.5 s fuse in the air; the glider is a toggle on a 5 s meter
  (free flight, jump = up too), a ram needs speed and hits each enemy at most every 0.8 s; Mysterio's fog
  turns enemies' aimed and quick casts up to ±80° off course (punches are not affected), only one dome per
  Mysterio, and only enemies standing inside see the fake Mysterios. Next: step 8 (watched points unlock
  powers, more rooms).
- 2026-11-30 (playtest): bot fuzzing (40 matches, every power, per-tick checks), real keyboard / mouse play,
  an online match and an independent code review. Fixed: the hit that KOs an Ultron no longer webs /
  freezes / roots / hexes his new body, and Thor's chain jumps from where he fell; the glider stops while
  rooted or frozen and sinks through one-way platforms when you fly down; a frozen Hulk can't punch or
  cast; Drax's stand-still no longer drains or switches off Sue's invisibility; Luke Cage isn't stunned by a
  hex fling; pumpkin bombs and Rocket's blast still go off on a spawn-shielded fighter; no recoil slide
  while rooted; a charge reads as "charging" online from its first moment; the How to play text and Help
  guide describe the new controls and the lobby screen. Balance notes (not changed, owner's call): Ultron's
  Upload is the strongest power for its 3 points (it is a 4th life), Nightcrawler the weakest; bots-only
  matches take ~35 s, same as before step 7.
- 2026-11-30 (step 8a, points): Arena points + power shop built. Rules: js/arena-shop-logic.js (shared);
  server: server/arena-shop.js + routes/arena.js (GET /api/arena/shop, POST /api/arena/buy, one atomic update),
  user.arena { owned, spent }; online lobbies drop / refuse powers you don't own (server/arena.js, ownedPowers
  dep); page: points chip, locked tiles with prices, Buy / "Watch N more titles", trial powers marked "Try"
  and left out online with a note; admin: Minigames → Arena (points per title, price ×, starter checklist,
  live total). Tests: test/arena-shop.test.js. Not exercised: a real purchase on the live database (needs a
  QA user with watched titles; the success path is covered by the tests with fake models).
- 2026-11-30 (step 8b, rooms): the rules read each match's room (js/arena-logic.js ROOMS; `R` is set by
  step(), the renderer calls useRoom(match) before drawing). Avengers Tower (16 × 21, eight stacked ledges,
  bulb over the middle one) and Sanctum (30 × 10, two 3.6 m solid pillars with tops you stand on, bulb over
  the middle platform). New for pillars: teleports / growing / phase end push a body out the short way,
  pillar tops count as ground for Groot's roots, bots hop over a pillar in their way. Looks: Tower = steel,
  glowing cyan edges, glass with a night skyline and the Avengers "A"; Sanctum = wood, brass caps, the
  round window and two slowly turning orange glyphs; Classic unchanged. Host picks Classic / Avengers Tower /
  Sanctum / Random in the lobby (server resolves Random, `arena:match` carries the room); Practice has the
  same picker; the menu backdrop cycles rooms. Checked: 40-match bot fuzz per room (no walls, pillars or stuck
  bots), radar bots break the bulb in every room, bots reach the Tower top and cross / stand on the pillars,
  online Tower match in the browser. Help guide card "Arena points and rooms" (GUIDE_VERSION 4). Step 8 done.
- 2026-11-30 (step 8 playtest): independent code review + phone / dark / online browser checks. Fixed: a tab
  closed while create / join waited on the owned-powers lookup left a ghost lobby (now refused, test added);
  ready / look toggles no longer wait on the database; the admin Arena page kept its starter list after Save /
  Reset; a new player's default kit is all starters (was Radar Sense, which isn't free); on phones the camera
  keeps the room's top ledges below the fighter cards (the Tower's top was hidden), and the Build your kit
  header wraps instead of squashing; the fake Mysterios stand on pillar caps. Not a code bug but worth
  knowing: a `npm run dev` watcher started before scripts/build.mjs changed keeps building without the new
  js/arena-shop-logic.js (power cards then won't open) — restart it. Confirmed fine: buying can't overspend or
  double-charge, rooms never leave anyone in a pillar, bots cross the pillars.
- 2026-11-30 (tuning, owner approved): Ultron's Upload now costs 4 and the new body starts on 50 HP (a price
  change alone barely moved it: the value is the extra life). Nightcrawler costs 4; the behind-strike does 15
  + a 0.5 s stun, he is untouchable for 0.4 s in the smoke after any teleport, and 0.35 s after the strike he
  teleports back where he came from (hit and run) — bots had been landing next to the enemy and taking ~20
  straight back. 400-match bot check (average finishing place, 0 = first out, 1 = winner; median 0.48):
  Ultron 0.66 (was 0.73), Nightcrawler 0.45 (was 0.36). The fake Mysterios inside the fog are now copies of
  the Mysterio player's own body and costume, jogging round the dome (plain stand-ins only before the bodies
  load).

## Step 7 — new heroes (Q&A 2026-11-30, all decided up front)
Built batch by batch, one power at a time: rules + its own test → switched on → costume/effects →
bots use it → picture card (film/episode still, same wiki method; mutants from the MCU where possible,
otherwise the Fox films). Numbers are starting values, tuned after playtests.

**Batch 1 — street**
| Power | Type | What it does | Cost |
|---|---|---|---|
| Daredevil: Billy Club | active, aimed | Thrown club ricochets off a wall once, 8 dmg per hit | 2 |
| Iron Fist: Chi Punch | active, hold | Hold to charge up to 1.5 s (fist glows gold), release for 10–30 dmg + huge knockback; breaks Cap's raised shield | 4 |
| Luke Cage: Unbreakable | passive | Projectiles do half damage; can't be stunned, webbed or rooted (punches still hurt) | 4 |
| Moon Knight: Switch | active, press | Swap form (1.5 s cooldown, no meter). Moon Knight: punches +40%, takes 20% less damage. Mr. Knight: 25% faster + an extra air jump | 3 |

**Batch 2 — mutants**
| Power | Type | What it does | Cost |
|---|---|---|---|
| Storm: Weather | active, both | Aimed = lightning strikes a spot after a 0.5 s warning (22 dmg + stun); quick tap = wind gust around her; hold jump to fly | 6 |
| Cyclops: Optic Blast | active, aimed | Instant red beam, first enemy 15 dmg + big knockback, bounces once off a wall | 4 |
| Magneto: Magnetism | active | Flight on a meter; aimed = 3 pieces of metal debris, 6 dmg each | 5 |
| Nightcrawler: Teleport | active, both | Aimed = blink to a spot within 8 m; quick tap = appear behind the nearest enemy, strike (15 dmg + stun) and teleport back (tuned) | 4 |
| Jean Grey: Telekinetic Push | active, aimed | Cone wave throws enemies back (10 dmg) and cancels shots inside it | 4 |
| Iceman: Ice | active, both | Aimed = freeze blast (8 dmg + frozen 1 s); quick tap = ice ramp in front of him for 6 s | 5 |

**Batch 3 — cosmic** (Gamora, Nebula and Silver Surfer dropped)
| Power | Type | What it does | Cost |
|---|---|---|---|
| Drax: Stand Still | passive | After 2 s without moving he turns invisible until he moves | 2 |
| Rocket: Big Gun | active, aimed | Heavy blaster, 10 dmg + 8 splash; recoil pushes Rocket back | 4 |
| Groot: Root Grab | active, aimed | Roots run along the ground and hold the first enemy for 1.5 s | 3 |

**Batch 4 — villains** (Venom and Doctor Doom dropped; Green Goblin is two separate powers)
| Power | Type | What it does | Cost |
|---|---|---|---|
| Thanos: Snap | active, meter | Meter fills from damage he deals and takes (~40 s of fighting). Full → snap: every enemy loses 50 HP (half a full bar), so anyone under 50 is KO'd. Anyone KO'd by the snap turns to dust: their body breaks apart into drifting ash flakes (Infinity War style) instead of the normal KO | 6 |
| Ultron: Upload | passive | Once per match, when KO'd he comes straight back in a new body (50 HP) and keeps the life (tuned) | 4 |
| Green Goblin: Pumpkin Bombs | active, aimed | Lobbed bomb bounces once, then explodes (16 dmg in a radius) | 3 |
| Green Goblin: Glider | active, press | Ride the glider: flight on a meter; ramming someone does 10 | 4 |
| Mysterio: Illusion Fog | active, point | Green fog dome at a spot for 6 s; enemies inside see fake Mysterios and their aim is scrambled | 4 |

## Step 8 — Arena points + more rooms (Q&A 2026-11-30, approved)
The site has no points system today, so this adds one just for the Arena.

**Points**
- You earn **10 Arena points per title watched** (first watch only, rewatches earn nothing). Titles watched
  before this ships count too. Balance = 10 × titles watched − points spent (worked out on the server from
  `watchedProjects`; only what you spent is stored).
- **Price of a power = its kit cost × 5** (a 2-pt power = 10 points, a 6-pt power = 30). Buying everything
  ≈ 655 points (~66 of ~92 titles).
- **Starter set, free for everyone:** Web Shooters, Billy Club, Healing Factor, Widow's Bite, Grapple Line,
  Rocket Boots (11 kit points, so a full kit works on day one).
- Bought powers are yours for good. **No refunds.**
- **Locked powers can be tried in Practice vs bots** (marked "Try"); **online lobbies only accept powers you
  own** (checked on the server). Bots can use any power.
- Where it shows: a points chip on the Arena home kit and in Build your kit; locked tiles show a lock and the
  price; the power card has **Buy (N points)** (greyed out with "Watch N more titles" when short) and
  **Try in practice**.
- **Admin page → Arena:** points per title, the price multiplier and the starter set, applied right away.
- Server: `user.arena = { owned: [powerId], spent }`; `GET /api/arena/shop` (balance, owned, prices,
  starters) and `POST /api/arena/buy` (one atomic update that refuses when the balance is short or the power
  is already owned); lobby loadouts are checked against what the player owns.

**Rooms** (the host picks Classic, Avengers Tower, Sanctum or Random in the lobby settings; Practice too)
- **Avengers Tower:** tall and narrow with many stacked ledges, for vertical fights where flyers shine.
  Glass-and-steel look with a city skyline.
- **Sanctum:** wide hall, low ceiling, two solid pillars to hide behind and climb, for ground fights.
  Wood, the round window and orange glyphs.
- Each room has its own bulb spot and spawn points. The rules engine stops assuming one room: every
  collision, spawn, camera and bot-climb check reads the match's room. Solid pillars are new (inner walls), so
  wall-slide, grapple, ricochets, roots, ice and Nightcrawler's blink all get re-tested against them.

**Build order:** points on the server (+ tests) → shop UI (locks, Buy, Try) → online lobby check → admin
section → room refactor (Classic unchanged, all tests still green) → Avengers Tower → Sanctum → lobby /
practice room picker. Each verified before the next.

## Build order (each step verified before the next)
1. Room + 2.5D camera + movement + punch + lives + bots (offline, vs bots).
2. Daredevil Radar Sense + the bulb. Verify fully.
3. Loadout screen (budget, 4 slots, all free) + MOBA aiming.
4. The Hero Militia abilities above, **one at a time**, each tested before the next.
5. Online lobbies (host settings, join, ready, bots fill).
6. Entry points: /world Arena building + nav link.
7. New hero batches, one ability at a time, each bug-free before the next (decided below).
8. Later: watched points unlock abilities (prices), more rooms.
