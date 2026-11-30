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

## Build order (each step verified before the next)
1. Room + 2.5D camera + movement + punch + lives + bots (offline, vs bots).
2. Daredevil Radar Sense + the bulb. Verify fully.
3. Loadout screen (budget, 4 slots, all free) + MOBA aiming.
4. The Hero Militia abilities above, **one at a time**, each tested before the next.
5. Online lobbies (host settings, join, ready, bots fill).
6. Entry points: /world Arena building + nav link.
7. New hero batches, one ability at a time, each bug-free before the next:
   Daredevil extras + street (Iron Fist, Luke Cage, Moon Knight) → Mutants (Storm, Cyclops, Magneto,
   Nightcrawler, Jean Grey, Iceman) → Cosmic/Guardians (Gamora, Drax, Rocket, Groot, Nebula, Silver Surfer)
   → Villains (Thanos, Ultron, Venom, Green Goblin, Doctor Doom, Mysterio).
8. Later: watched points unlock abilities (prices), more rooms.
