# THE ABYSS — Complete Technical Specification & Android Porting Master Context

> **Document Purpose**: Authoritative, zero-omission engineering specification of **THE ABYSS** (`Hannankhan203/Maze-Escape`) extracted directly from the current web production codebase. Designed so an independent Android engineering team (or AI coding assistant) can achieve **100% gameplay, progression, mathematical, schema, audio, visual, and Firebase parity** without access to the original conversation history.
>
> **Evidence Hierarchy Applied** (Section 17 of specification brief):
> 1. Current production source code (`/src/**`, `/firestore.rules`, `/index.html`, `/package.json`).
> 2. Current project configuration & assets (`/metadata.json`, `/firebase.json`, `/.env.example`, `/src/assets/**`, `/public/**`).
> 3. Authoritative module comments & design contracts.
> 4. Prompt reference expectations (explicitly flagged wherever code diverges).
>
> **Marker Conventions**:
> - `NOT VERIFIED` — Value or runtime behavior could not be definitively established from inspected sources.
> - `SOURCE UNAVAILABLE` — Specific low-level procedural vertex/UI style sub-details omitted from deep line-by-line read (exact modules explicitly listed in Chapter 44).
> - **Discrepancy Note** — Explicit comparison where actual codebase behavior differs from prompt reference assumptions.

---

## Table of Contents

1. Project identity and vision
2. Technology stack and architecture
3. Application lifecycle and game loop
4. Game state and state transitions
5. Level progression
6. Procedural maze generation
7. Player controller
8. Camera system
9. Input and interaction systems
10. Enemy architecture
11. Wraith complete specification
12. Phantom complete specification
13. Revenant complete specification
14. Enemy AI, perception, navigation, and combat
15. Hiding system — all eight types
16. Hazards — all ten types
17. Collectibles — complete catalog
18. Weapons and ammunition
19. Inventory
20. Objectives and keycards
21. Exit and victory conditions
22. Scoring system
23. Environment and procedural props
24. Structural deterioration
25. Lighting and power outages
26. Audio and spatial sound
27. Horror director and events
28. UI, HUD, and game screens
29. Authentication
30. Firebase architecture
31. Cloud save architecture and complete schemas
32. Firestore security rules
33. Settings and persistent preferences
34. Restart, retry, replay, and restore behavior
35. Assets and resources
36. Performance and optimization
37. Desktop-specific functionality
38. Android porting requirements
39. Complete cross-platform parity matrix
40. Known bugs and technical risks
41. Decisions and features that must not regress
42. Exact constants and formulas reference
43. Verification evidence
44. Unresolved questions and unavailable source files
45. Recommended Android implementation roadmap

---

## 1. Project identity and vision

- **Title**: **THE ABYSS** (legacy internal subtitle in config comments/metadata: *"Maze Escape — Lumen Vault"*).
  - Source: `/metadata.json` (`"name": "The Abyss"`), `/index.html` (`<title>The Abyss</title>`), `/src/game/generation/mazeConfig.js`.
- **Genre**: First-person / toggleable third-person **underground industrial survival horror maze escape** featuring deterministic procedural multi-tier subterranean corridors, autonomous monster stalking/chase AI, stealth hiding, dynamic environmental hazards, single-shot break-action Flare Gun combat, procedural Web Audio synthesis, psychological Horror Director events, and Firebase cloud persistence.
- **Core Fantasy & Tone**:
  - Trapped inside an abandoned subterranean industrial vault/complex during a violent surface thunderstorm (audible overhead muffled rain & thunder cracks, visible cavern abyss sky dome above open shafts).
  - Palette: Deep slate-charcoal shadows (`0x030508`–`0x0b111b`), muted concrete slabs (`0x1c283d` floor / `0x2f405b` walls), oxidized rust (`0x3b2820`), amber/emerald industrial beacons, pale bioluminescent/supernatural accents for collectibles (`emerald`/`cyan`/`purple`/`amber`), crimson chase dread.
  - Core Loop: Arrive via descending industrial elevator -> collect required `Resonance Keycards` to unlock the Extraction Elevator -> gather `Soul Shards`, restoration items, and tactical artifacts/weapons -> evade or temporarily incapacitate (`Wraith`, `Phantom`, `Revenant`) using stealth hiding spots, powerups, or scarce `Flare Gun` shells -> bypass/clear 10 industrial hazards -> reach Extraction Elevator -> ascend (`VictoryModal`) -> descend deeper to `Level N+1` indefinitely.
- **Platform Split Decision**:
  - **Web App**: Intentionally **desktop-only** (`TouchUnsupportedScreen` blocks touch-capable devices at runtime).
  - **Android App**: Dedicated native touch-playable counterpart sharing **100% identical game rules, deterministic level generation from seeds, enemy/hazard/collectible math, Firebase Auth UID namespace, Firestore save schema (`v1`), and Firestore settings schema (`v2`)**.

---

## 2. Technology stack and architecture

### 2.1 Web Stack (`/package.json`)
| Layer | Package / Technology | Version | Role |
|---|---|---|---|
| UI Framework | `react`, `react-dom` | `^19.3.1` | Full-screen menus, overlays, HUD, settings, save/load, developer sandbox |
| Build Tool | `vite`, `@vitejs/plugin-react` | `^8.3.6`, `^6.1.2` | SPA bundling, manual vendor chunk splitting (`vite.config.js`) |
| 3D Renderer | `three` | `^0.187.0` | Procedural 3D geometry, PBR/custom shader lighting, shadows, cameras |
| Audio | Native Web Audio API + custom synthesis | Browser built-in | 100% procedural audio (`AudioContext`, `OscillatorNode`, `BiquadFilterNode`, `DelayNode`, `DynamicsCompressorNode`, `PannerNode`) |
| Cloud Backend | `firebase` (`firebase/app`, `firebase/auth`, `firebase/firestore`) | `^13.4.0` | Auth + Firestore only (Spark Free Plan; zero Storage, zero Cloud Functions, zero realtime listeners) |
| Language & Styling | JavaScript (JSX/ES Modules) + vanilla CSS tokens (`src/styles/*.css`) | ES2022+ | Modular layered CSS (`tokens.css` -> component stylesheets) |
| Linting | `eslint`, `eslint-plugin-react-hooks`, `eslint-plugin-react-refresh` | `^10.14.0` | Code quality & React hook rules |
| Hosting | Vercel (`/vercel.json`) + Firebase rules deploy (`/firebase.json`) | — | Static SPA hosting + Firestore rules deployment |

### 2.2 Directory & Layer Separation
- `/src/App.jsx` & `/src/main.jsx`: Root composition, error boundary, keyboard listener, hardware touch gate, screen routing (`start`, `playing`, `paused`, `settings`, `saveLoad`, `sandbox`), auth & cloud save/settings orchestration.
- `/src/game/generation/*`: Pure deterministic procedural generation (terrain, BFS/A* pathfinder, hazards, hiding spots, enemies, collectibles, keycards, environmental props).
- `/src/game/mechanics/*`: Pure gameplay rules, configs, progression schedules, flare ballistics config, scoring, minimap, wayfinder, run timer, movement.
- `/src/game/world/*`: Coordinate conversion (`worldCoords.js`), grid collision (`gridCollision.js`), OBB/AABB/capsule prop collision (`propCollision.js`).
- `/src/game/engine/*`: Pure reducer (`gameReducer.js`), autosave controller (`autosaveController.js`), cloud save restorer (`cloudSaveRestoration.js`), intro/outro/elevator sequencing (`levelArrivalSequence.js`, `elevatorLevelTransition.js`, `spawnSequenceStages.js`), unsaved progress guard (`unsavedProgress.js`).
- `/src/game/three/*`: Real-time 60fps imperative 3D simulation (`MazeSceneEngine.js`), camera (`CameraRig.js`), player mesh/animation/rig (`buildPlayer.js`, `FirstPersonWeaponRig.js`, `playerVocalSystem.js`), enemies (`EnemyManager.js`, `EnemyAgent.js`), hiding (`HidingSpotManager.js`, `HidingSpotAgent.js`, 8 controllers), hazards (`HazardManager.js`, `HazardAgent.js`, 10 controllers), collectibles (`CollectibleManager.js`, `collectiblePickup.js`), audio (`HorrorAudioEngine.js`, `audioSynthesis.js`), horror director (`HorrorDirector.js`), environment & optimization.
- `/src/context/*` & `/src/services/*`: Firebase initialization (`firebase.js`), auth state/upgrade/errors (`AuthContext.jsx`, `authErrors.js`), Firestore cloud saves (`cloudSaveService.js`) and settings (`cloudSettingsService.js`).

### 2.3 Critical Decoupling Rule for Android
Game logic in `/src/game/generation`, `/src/game/mechanics`, `/src/game/world`, and `/src/game/engine` has **zero DOM or Three.js dependencies** (except runtime scene controllers). Android can port these pure modules almost 1:1 into Kotlin cleanly separated from rendering (OpenGL ES 3.x / Filament / Vulkan) and Jetpack Compose UI.

---

## 3. Application lifecycle and game loop

### 3.1 Startup Sequence (`/src/main.jsx`, `/src/App.jsx`)
1. Root mounts `RootErrorBoundary` -> `AuthProvider` -> `AppContent` -> `GameShell`.
2. **Device Gate Check**: `App.jsx` calls `inspectDeviceSupport()` synchronously on mount and subscribes `monitorTouchHardware()`. If touch hardware is detected at boot or mid-session on web, React renders `TouchUnsupportedScreen` and tears down active gameplay.
3. **Persistence Load**: Settings (`localStorage` key `maze_escape_settings_v2` via `persistence.js`) load synchronously into React state; there is **no auto-start into gameplay after page reload** — app always lands on `StartScreen` (`gameState` stays on `StartScreen` until user clicks *New Game*, *Continue*, *Load Game*, or enters Sandbox).
4. **Menu Ambience**: On `StartScreen`, `StartScreenAmbienceController` starts procedural atmospheric drones & muffled thunder only after first user interaction unlocks Web Audio (`sharedAudioContext.js`).
5. **Cloud Settings Hydration**: `useCloudSettingsSync` syncs settings when `AuthContext` authenticates.

### 3.2 Run Start & Level Arrival Sequence (`/src/game/engine/levelArrivalSequence.js`, `/src/game/engine/spawnSequenceStages.js`, `/src/game/three/ElevatorExitSequence.js`)
1. Clicking **New Game** dispatches `NEW_GAME` (`generateFreshBaseSeed()`, Level 1, 13x13).
2. `StartTransitionOverlay` plays an intro blackout/elevator shaft transition (`StartScreenAmbienceController` fades out over `2.2s`, or `0.25s` under `reducedMotion`), while `MazeViewport3D` instantiates `MazeSceneEngine`.
3. `MazeSceneEngine` builds procedural 3D maze geometry, textures, lighting, enemies, hiding spots, hazards, collectibles, and props.
4. Player begins inside the **Start Elevator Cabin** suspended `startElevationY = 8.4m` above `y = 0` (`ElevatorExitSequence.js`), descending over `1.4s` (`descentDuration`), landing with a damped impact (`0.3s` `impactDuration`), settling (`0.66s`), recovering (`0.26s`), turning (`0.34s`), and auto-walking `1.96m` out of the cabin (`1.08s`), followed by `0.22s` settle (`total ~4.26s`). Gameplay controls stay locked until exit sequence finishes (or skipped/completed in restored saves inside the maze).

### 3.3 Frame Loop (`MazeSceneEngine.tick()`)
- Driven via `requestAnimationFrame` in `MazeViewport3D` -> `MazeSceneEngine`.
- Delta time `dt` is clamped to prevent huge physics spikes on tab switches (`max 0.05s`–`0.1s` typical step; `NOT VERIFIED` exact clamp line in `MazeSceneEngine.js` outside read chunks).
- **Per-frame update order inside `MazeSceneEngine`**:
  1. Freeze check: if `isPaused`, `isGameOver`, `hasWon`, `isTransitioning`, or `extractionSequence` / `exitSequence` is locking control, advance only allowed UI/cutscene animations (`PauseMenuAmbienceController` runs while paused).
  2. Read live input (`useContinuousInput` movement axes, sprint, mouse/drag look delta, active primary/secondary chord).
  3. Update active Hiding Spot transition/occupancy or active Hazard clearing interaction (overriding free movement when `isActive()`).
  4. Move & collide player (`PLAYER_RADIUS = 0.75m`) against grid walls (`gridCollision.js`), static/dynamic prop colliders (`propCollision.js`), and closed elevator doors.
  5. Update weapon state machine (`EMPTY_HANDS` / `FLARE_GUN` draw/holster/aim/reload/fire) and active flare projectiles (`flareProjectilePhysics.js`).
  6. Update `CollectibleManager` (swept 3D capsule CCD pickup test, Spectral Compass magnet pull, Echo Pulse & Echo Reveal particle pools).
  7. Update `HazardManager` & all 10 hazard controllers (proximity evaluation, warning timers, active impact/DOT windows, repair/shutoff clearing).
  8. Update `EnemyManager` & all `EnemyAgent` instances (AI perception vs player position, noise, flashlight, hiding concealment, Phantom Veil, Warding Charm absorption, pathfinding, attack windup/hit).
  9. Update `EnvironmentalFurnitureController` (ambient wobble/tip/rattle) & ceiling lights / power outage state machine (`buildCeilingLights.js`).
  10. Update `HorrorDirector` (tension formula + scheduled psychological scares/flickers/silhouettes).
  11. Update `CameraRig` (FP/TP offset, sprint FOV widening, bobbing, damage shake, wall collision push-in, hiding spot camera constraints).
  12. Update `HorrorAudioEngine` (listener 3D transform, wall occlusion raycasts, enemy footsteps/breaths/vocals, light hums, thunderstorm rain/cracks, adaptive music stems).
  13. Render Three.js `Scene` via `WebGLRenderer`.
- **Android Mapping**: Replace `requestAnimationFrame` with `Choreographer` / `GLSurfaceView.Renderer.onDrawFrame` / Vulkan swapchain loop driven by `System.nanoTime()` monotonic delta clamped to `<= 0.05f` seconds, strictly decoupled from Jetpack Compose UI recompositions (throttle HUD state emissions to ~15–20 Hz or only on value deltas).

---

## 4. Game state and state transitions

### 4.1 Screen & Modal States (`App.jsx`)
- **Primary Screen Views**: `'start'` (`StartScreen`), `'playing'` (active `MazeViewport3D` + HUD), `'paused'` (`PauseScreen` — full-page overlay, NOT transparent partial drawer), `'settings'` (`SettingsView` — accessible from Start or Pause), `'saveLoad'` (`SaveLoadView`), `'sandbox'` (`DeveloperSandboxView`).
- **Top Overlays**: `AuthModal`, `HowToPlayContent`, `AbilitiesContent`, `AboutContent`, `VictoryModal`, `GameOver` overlay (`PauseScreen`/GameOver state), `StartTransitionOverlay`, `ElevatorTransitionOverlay`.
- **Mutual Exclusion Rules**:
  - `PointerLock` automatically exits on Pause, GameOver, Victory, Settings, SaveLoad, or any open Modal (`viewportPointerCapture.js`).
  - Pressing `Escape` resolves top-most modal first (`modalEscape.js`), then toggles `PauseScreen` during active gameplay.

### 4.2 Authoritative Reducer State (`src/game/engine/gameReducer.js`)
Core fields maintained in React reducer (`gameState`):
- `runId` (monotonic integer incrementing on every new level/run transition), `gameMode` (`'standard'` or `'sandbox'`).
- `baseSeed` (uint32 `[100000..999999]` on `generateFreshBaseSeed()`, default `INITIAL_BASE_SEED = 409217`), `seed` (uint32 or string), `currentLevel` (`>= 1` integer), `levelsCompleted`, `highestLevelReached`, `objectivesEnabled` (`boolean`, default `true`).
- `playerPos` (`{ row, col }`), `lastDirection` (`'up'|'down'|'left'|'right'`).
- `health` (default `100`), `maxHealth` (`100`), `battery` (`100`), `maxBattery` (`100`).
- `flareAmmo` (`STARTING_FLARE_AMMO = 3`), `maxFlareAmmo` (`MAX_FLARE_AMMO = 3`), `chamberLoaded` (`boolean`, `true` when `flareAmmo > 0` at run start).
- `incapacitatedEnemies` (array of `{ id, type, remainingSec, durationSec }`).
- `damageTaken`, `hitsTaken`, `hasWon`, `isGameOver`.
- `remainingItemIds`, `totalItems`, `itemsCollected`, `shardsCollected`, `totalShards`, `shardBonus`, `nonShardCollectiblesCollected`, `totalNonShardCollectibles`, `collectibleBonus`.
- `remainingKeycardIds`, `totalKeys`, `keysCollected`, `isExitLocked` (`objectivesEnabled && keysCollected < totalKeys`).
- `inventory` (11 keys in `INVENTORY_COLLECTIBLE_TYPES`), `activeEffects` (7 timer/counter keys), `echoPath`.
- `levelBaseCumulativeScore`, `cumulativeScore`, `completedLevelScores` (map keyed by level string, capped at 200 entries in saves), `lastLevelScoreSummary`.
- `playtimeMs` (tracked via `useRunTimer.js`).

### 4.3 Reducer Actions (`LEVEL_TRANSITION_ACTIONS` + Gameplay Actions)
- `ADVANCE_LEVEL`, `REPLAY_LEVEL`, `NEW_GAME`, `NEW_MAZE`, `SET_LEVEL`, `RESET_RUN`, `START_SANDBOX`, `RESTORE_CLOUD_SAVE`.
- Plus live delta sync actions dispatched from engine callbacks (`TAKE_DAMAGE`, `COLLECT_ITEM`, `COLLECT_KEYCARD`, `USE_COLLECTIBLE`, `UPDATE_BATTERY`, `FIRE_FLARE`, `RELOAD_FLARE`, `TRIGGER_VICTORY`, `TICK_EFFECTS`, `SYNC_PLAYER_TILE`, `SYNC_INCAPACITATED_ENEMIES`).
- **Expected-Run Guard**: Actions like `ADVANCE_LEVEL` carry `expectedRunId` and `expectedLevel` so stale async callbacks from an unmounted level cannot corrupt a newly started or restored run.

---

## 5. Level progression

Source: `/src/game/mechanics/levelProgression.js`.

### 5.1 Philosophy: Unbounded, Hidden Progressive Difficulty
- **Discrepancy Note**: There is **NO difficulty selector** (Easy/Medium/Hard buttons do not exist in the UI). Levels increment strictly from `1, 2, 3, ... Infinity` behind the scenes, and each `currentLevel` deterministically derives dimensions, braiding, enemy roster, hazard variety/density, collectible counts, keycard counts, and flare ammo scarcity.
- **Seed Derivation (`getLevelSeed`)**:
  - Level 1 preserves `baseSeed` directly (`getLevelSeed(1, baseSeed) === baseSeed`).
  - Level `N >= 2`: `hashSeed("level:" + N + ":base:" + normBase)` (deterministic FNV-1a 32-bit unsigned integer).

### 5.2 Maze Dimensions & Braiding Formulas
- **Grid Dimensions (`calculateMazeDimensionsForLevel`)**:
  $$\text{dim}(\text{level}) = \min\Big(51,\; 13 + 2 \cdot \lfloor (\text{level} - 1)^{0.75} \rfloor\Big)$$
  normalized to odd integers `[5..51]` (`rows === cols`).
  - Level 1: `13×13`
  - Level 6: `19×19`
  - Level 12: `25×25`
  - Level 25: `33×33`
  - Levels 26–87: `35×35` up to `49×49`
  - Levels 88+: capped cleanly at `51×51` while `currentLevel` continues unbounded (`100`, `5000`, etc.).
- **Braid Factor (`calculateBraidFactorForLevel`)**:
  - Level 1: `0.0000` (pure spanning-tree labyrinth).
  - Level $\ge 2$:
    $$\text{braidFactor}(\text{level}) = \text{round}_4\!\left(0.34 \cdot \frac{\text{level} - 1}{(\text{level} - 1) + 18}\right)$$
    Asymptotically approaches `0.34` (`<= MAX_BRAID_FACTOR = 0.35`).

### 5.3 Progression Schedules by System
1. **Enemies (`ENEMY_PROGRESSION_SCHEDULE`, max total 24, max walkable occupancy ratio `0.22`)**:
   - **Levels 1–3**: 1 deterministic archetype (`wraith` OR `phantom`), `2–3` instances (`selectionMode: 'single_deterministic', maxArchetypes: 1`).
   - **Levels 4–5**: `wraith` & `phantom`, `3–4` instances.
   - **Levels 6–7**: `wraith` & `phantom`, `4` instances.
   - **Levels 8–10**: `wraith` & `phantom`, `4–5` instances.
   - **Levels 11–15**: All 3 (`wraith`, `phantom`, `revenant`), `6–9` instances. *(Note: `firestore.rules` comment/cap restricts saved `incapacitatedEnemies` list to `size <= 9`!)*
   - **Levels 16–20**: All 3, `8–11` instances.
   - **Levels 21–25**: All 3, `10–13` instances.
   - **Levels 26–50**: All 3, `12–18` instances.
   - **Levels 51+**: All 3, `16–24` instances.
   - **Per-level Enemy AI Stat Scaling (`resolveEnemyAiConfigForLevel`)**: Using `progress = (level - 1) / ((level - 1) + 25)`:
     - Speed multiplier: `1.0` -> max `1.25x` (`wraith`), `1.30x` (`phantom`), `1.20x` (`revenant`).
     - Vision range: `1.0` -> max `1.22x` (`wraith`/`revenant`), `1.28x` (`phantom`).
     - Hearing ranges: `1.0` -> max `1.25x` (`wraith`/`revenant`), `1.32x` (`phantom`).
     - Detection delay: `1.0` -> min `0.80x`.
     - Attack cooldown: `1.0` -> min `0.85x`.
     - Search duration: `1.0` -> `1.20x`; lose-sight duration: `1.0` -> `1.15x`.
2. **Hazards (`HAZARD_TYPE_BUDGET_SCHEDULE` & `HAZARD_INSTANCE_BUDGET_SCHEDULE`)**:
   - Distinct types out of 10: L1–3: `2`, L4–6: `3`, L7–10: `4`, L11–14: `5`, L15–18: `6`, L19–22: `7`, L23–26: `8`, L27–30: `9`, L31+: `10`.
   - Instances per selected type: L1–9: `2`, L10–19: `3`, L20–29: `4`, L30–39: `5`, L40+: `6` (capped by `maxTotalHazards = 60` and `maxWalkableOccupancyRatio = 0.35`).
3. **Hiding Spots**: Every level selects **4 distinct types** out of all 8 canonical types (`HIDING_SPOT_SELECTION_COUNT = 4`), targeting at least `MIN_HIDING_SPOT_INSTANCES_PER_TYPE = 2` instances each (minimum 8 hiding spots per level).
4. **Collectibles**:
   - Always includes all **4 permanent categories** (`soul_shards`, `health_capsule`, `resonance_keycard`, `echo_reveal`) + **4 randomly chosen optional categories** out of 8 (`OPTIONAL_COLLECTIBLE_PICK_COUNT = 4` -> 8 active categories per level, scaled cleanly with `getEffectiveScaleLevel` based on grid area so compact grids don't flood). Max `64` items total, max `8` keycards, max `0.44` walkable occupancy ratio.
   - Keycard tiers (`DEFAULT_COLLECTIBLE_QUANTITY_SETTINGS.resonance_keycard`): L1–4: `2`, L5–9: `2–3`, L10–14: `3`, L15–19: `3–4`, L20–24: `4`, L25–49: `4–5`, L50+: `5–6`.
5. **Flare Gun Ammo & Incapacitation Duration (`flareGunConfig.js`)**:
   - Scarce Flare Ammo spawn weights: L1–2 always `0` pickups; L3–4 28% for `1`; L5–7 46% for `1`; L8–10 60% for `1`; L11–15 44% `1` / 22% `2`; L16–25 46% `1` / 28% `2`; L26+ up to `3` pickups (`FLARE_AMMO_PICKUP_REWARD = 2` rounds per pickup, max carried `3`).
   - Flare incapacitation duration smoothly interpolates between level milestones:
     - `Wraith` / `Phantom`: L1=`90s`, L5=`75s`, L10=`60s`, L15=`45s`, L20=`35s`, L30+=`25s`.
     - `Revenant`: L1=`45s`, L5=`37s`, L10=`30s`, L15=`22s`, L20=`17s`, L30+=`12s`.

---

## 6. Procedural maze generation

Source: `/src/game/generation/mazeGenerator.js`, `pathfinder.js`, `placementCoexistence.js`, `placementPreferences.js`.

### 6.1 Coordinate System & Grid Convention (`/src/game/world/worldCoords.js`)
- `CELL_SIZE = 4` meters (`4.0m × 4.0m` square cells).
- `WALL_HEIGHT = 3` meters (visual slab/beams extend above `3.0m`; soffit at `3.60m`).
- `grid[row][col]` uses `CELL_TYPES.PATH = 0` and `CELL_TYPES.WALL = 1`, always odd dimensions `[5..51]`.
- Maze centered at world origin `(0, 0)`:
  $$\text{originX} = -\frac{\text{cols} \cdot 4}{2}, \quad \text{originZ} = -\frac{\text{rows} \cdot 4}{2}$$
  $$\text{worldX} = \text{originX} + (\text{col} + 0.5) \cdot 4, \quad \text{worldZ} = \text{originZ} + (\text{row} + 0.5) \cdot 4$$
  (`+X` = East/col++, `+Z` = South/row++, `+Y` = Up).

### 6.2 Deterministic PRNG (`/src/utils/rng.js`)
- `hashSeed(value)`: 32-bit FNV-1a (`0x811c9dc5`, prime `0x01000193`), coerced unsigned (`>>> 0 || 1`).
- `createRng(seed)`: `Mulberry32` 32-bit PRNG returning `[0, 1)`.
- **Strict Stream Isolation**: Terrain, braiding, hiding spots, hazards, enemy selection, collectible selection/allocation, flare ammo plan, and visual props each use dedicated salted PRNG stream keys (e.g., `hazard-selection:level:${L}:seed:${S}`) so changing one system's roll never perturbs another.

### 6.3 Generation Pipeline (`generateMaze` in `mazeGenerator.js`)
1. Normalize `rows`, `cols`, `braidFactor`, `seed`, `level`, `objectivesEnabled`.
2. Initialize all cells to `WALL (1)`. Pick random odd start cell `(startRow, startCol)`, carve iterative **randomized Depth-First Search (recursive backtracker)** spanning tree across 2-step odd neighbors.
3. **Start/Exit Selection**: BFS from `(1,1)` / start candidate to pick `start` and `exit` maximizing shortest-path distance (`parMoves` recorded from exact BFS shortest path).
4. **Braiding (`braidFactor`)**: Identify dead-end cells (only 1 open cardinal neighbor) and knock down adjacent separating wall with probability `braidFactor` to create tactical loops.
5. **Entity Placement & Coexistence Order (`placementCoexistence.js`)**:
   - **Step A**: `hidingSpots` placed along straight/corner/dead-end/T-junction walls (`wallGap` validated), ensuring corridor traversability.
   - **Step B**: `hazards` placed with footprint validation (`getHazardFootprint`), keeping start/exit clear and ensuring `hasPathBetweenCells` + `ensureMainCorridorReachable` never traps the player (checked via `getPocketBehindBlockedCells` — at most 1 hazard may fail-safe skip if it would seal the sole exit path!).
   - **Step C**: `keycards` placed when `objectivesEnabled === true` (strictly reachable, outside start safety exclusion zone).
   - **Step D**: `collectibles` (`items`, `powerUps`, `flareAmmo`, `soul_shards`) placed avoiding start/exit/hazards/keycards/hiding overlap.
   - **Step E**: `enemies` placed respecting `buildStartSafetyExclusionZones` (Manhattan distance `<= 2`, elevator doorway, full forward opening corridor sightline, and grid Bresenham LOS from start are all strictly forbidden!) plus navigation clearance checks (`findCollisionAwarePath`).
   - **Step F**: `environmentalProps` placed along remaining wall edges/corners without obstructing navigable paths (`environmentalPropPlacement.js`).
- **Start Direction Resolution Priority (`getStartCorridorDirection`)**: `East (row, col+1)` (`yaw = -PI/2`) -> `South (row+1, col)` (`yaw = PI`) -> `North (row-1, col)` (`yaw = 0`) -> `West (row, col-1)` (`yaw = PI/2`).

---

## 7. Player controller

Sources: `/src/game/three/MazeSceneEngine.js`, `/src/game/world/gridCollision.js`, `/src/game/world/propCollision.js`, `/src/game/three/buildPlayer.js`, `/src/game/three/PlayerAnimator.js`, `/src/game/three/playerVocalSystem.js`.

### 7.1 Dimensions & Movement Constants
- **Physical Cylinder / Capsule Radius**: `PLAYER_RADIUS = 0.75m` (`/src/game/world/worldCoords.js`).
- **Collision Capsule Height** (collectible CCD): `PLAYER_CAPSULE_HEIGHT = 1.80m` (`collectiblePickup.js`).
- **Walk Speed / Sprint Speed**: Derived in `MazeSceneEngine.js` (with sprint stamina/hold or speed multiplier).
  - *Discrepancy / Verification Check*: Exact speed literals (`walkSpeed`, `sprintSpeed`, `batteryDrainRate`, `rechargeRate`, `cameraTurnSpeed`) live in `MazeSceneEngine.js` constructor/constants which span >10,000 lines — exact literal values not directly inspected in lines outside read blocks are marked **`NOT VERIFIED`** in Chapter 42 rather than guessed! Verified multipliers:
    - Slowdown factor from `falling_water_tank` surge: `0.62x` for `1.8s` (`HazardAgent.js`).
    - Slowdown/block while holding Flare Gun aim or reloading: controlled in `MazeSceneEngine.js` (`NOT VERIFIED` exact factor).
    - Hiding/hazard clearing locks free movement until exit/completion/breakout.

### 7.2 Wall & Prop Collision (`gridCollision.js`, `propCollision.js`)
- **Circle-vs-Tile Grid Resolution (`resolveGridCollision`)**: Sweeps/sub-steps candidate `(x, z)` against `PLAYER_RADIUS = 0.75m`, pushing player circle out of nearest AABB edges of any `WALL (1)` cell so sliding along walls is smooth with zero corner snagging.
- **OBB / AABB Prop Colliders (`propCollision.js`)**: Supports static & dynamic colliders (`enable`/`disable` when hiding inside vs outside, or when furniture tips over or rubble is cleared). Filters by `ignoreTraversable`, `includeEnemyOnly`, etc.
- **Line-of-Sight & Navigation**: Both grid DDA (`hasLineOfSightInMaze`) and prop-vision occlusion (`hasUnobstructedPropVisionLineOfSight`) exist cleanly in `/src/game/world/`.

### 7.3 Player 3D Model, Animations & Procedural Vocals
- **3D Model (`buildPlayer.js`, `playerGeometry.js`, `playerTextures.js`)**: Articulated humanoid rig visible in Third-Person views and shadow casting (`castShadow = true`, `receiveShadow = true`): head, torso, upper/lower arms, wrists/hands, thighs/shins/boots (`computeBootMinRelY` 16-pivot floor compliance prevents foot clipping during elevator landings/climbing).
- **Animator (`PlayerAnimator.js`)**: Evaluates idle breathing, walk/sprint stride cycles, hiding enter/idle/exit poses, 8 distinct hazard-clearing animations, break-action Flare Gun draw/aim/recoil/7-phase reload animations, and damage flinch.
- **Player Vocal System (`playerVocalSystem.js`)**: Procedural human-like respiratory/vocal synthesizer:
  - Continuous breathing states (`calm`, `exerted`, `strained`, `critical`, `exhausted`, `hiding`) driven by stamina/sprinting, low health, nearby threat, and hiding duration.
  - Priority one-shot cues: elevator landing grunt (`EXERTION`), hurt gasps/groans (`PAIN` / `HEAVY_DAMAGE` above `HEAVY_DAMAGE_THRESHOLD`), relief sigh after sprint exhaustion (`EXERTION_RELIEF_THRESHOLD_SEC`), and death gasp (`DEATH`, preserved briefly on Game Over).

---

## 8. Camera system

Sources: `/src/game/three/CameraRig.js`, `/src/game/three/threeConfig.js`, `/src/components/settings/settingsConfig.js`.

### 8.1 Perspectives & Modes
- **`CAMERA_MODES`** (`threeConfig.js`): `'first-person'` (default) and `'third-person'`. Toggled mid-game via **`C`** (fixed non-rebindable key on web; dedicated button on Android).
- **`THIRD_PERSON_CAMERA_MODES`**:
  1. `'character-follow'` (default): Turning the mouse/touch-look rotates the player character yaw smoothly; camera trails behind player shoulder/back.
  2. `'free-look'`: Mouse/touch orbits the camera independently around the character; movement steers relative to camera look vector or updates smoothly.

### 8.2 FOV, Pitch Limits & Collision Push-In
- **Vertical FOV**: User slider `55°–85°` in `5°` steps, default **`65°`** (`settingsConfig.js`), dynamically widening horizontally/preserving framing on narrow/ultrawide aspect ratios.
- **Far Clip / Near Clip**: Subterranean dome caps radius at `240m`, camera far plane `400m` (`mazeConfig.js` notes).
- **Camera Shake & Sway**: Controlled by `cameraShake` toggle AND suppressed if `reducedMotion === true` (head bob when moving/sprinting, subtle sway, elevator landing jolt, damage trauma).
- **Corridor Wall Push-In**: `CameraRig` raycasts from head pivot backward to desired third-person offset and pulls camera inward before intersecting walls or ceiling soffit (`< 3.60m`) so camera never clips outside the maze.
- **Hiding Camera Constraints**: Each of the 8 hiding spots overrides eye height, player vertical offset (`playerOffsetY` down to `-1.24m` in Floor Hatch or `+1.88m` on Elevated Platform), FP forward offset, `yawHalfArc`, `minPitch`/`maxPitch`, and TP front/side framing (`tpInteriorFrontView`, `tpCrawlspaceFrontView`, `tpMachineryFrontView`, `tpStorageShelvesFrontView` in `hidingConfig.js`).

---

## 9. Input and interaction systems

Sources: `/src/game/three/viewportPointerCapture.js`, `/src/hooks/useContinuousInput.js`, `/src/game/three/threeConfig.js`, `/src/components/settings/settingsConfig.js`.

### 9.1 Default Keyboard & Mouse Map (`DEFAULT_KEY_BINDINGS`)
| Action ID | Default Key | Fixed / Rebindable | Behavior |
|---|---|---|---|
| `moveForward` | `w` (+ ArrowUp fallback) | Rebindable | Move forward |
| `moveBackward` | `s` (+ ArrowDown fallback) | Rebindable | Move backward |
| `moveLeft` | `a` (+ ArrowLeft fallback) | Rebindable | Strafe left |
| `moveRight` | `d` (+ ArrowRight fallback) | Rebindable | Strafe right |
| `sprint` | `shift` | Rebindable | Hold to sprint |
| `flashlight` | `l` | Rebindable | Toggle flashlight beam (`triggerFlashlightCue`) |
| `wayfinder` | `h` | Rebindable | Ping objective wayfinder breadcrumb trail |
| `reloadFlare` | `r` | Rebindable | Begin 1.65s break-action Flare Gun reload |
| `phantomVeil` | `q` | Rebindable | Activate stored Phantom Veil |
| `timeFragment` | `t` | Rebindable | Activate stored Time Fragment |
| `watchersEye` | `f` | Rebindable | Activate stored Watcher's Eye |
| `echoPulse` | `e` | Rebindable | Activate stored Echo Pulse stun wave |
| `cycleCameraDistance` | `v` | Rebindable | Cycle camera distance (`close 2.4m` / `medium 4.2m` / `far 6.2m`) in TP |
| `pause` | `p` (+ Escape) | Rebindable (`Esc` reserved for menu/modal close) | Open Pause menu (`P` default keybind; `Esc` closes modals/pauses) |
| *Camera Mode Toggle* | **`c`** | **FIXED (cannot rebind)** | Toggle First-Person <-> Third-Person (`C` is reserved token in `firestore.rules`) |
| *Weapon Slots* | `1`, `2` / Mouse Wheel | Fixed (`viewportPointerCapture.js`) | `1` = Empty Hands, `2` = Flare Gun; scroll up = Flare Gun, scroll down = Empty Hands |
| *Primary Mouse (LMB)* | Left Click | Fixed | Empty Hands: interact (hide/exit hiding/repair hazard/push debris); Flare Gun: fire flare (note: first click into unlocked viewport locks pointer WITHOUT firing!) |
| *Secondary Mouse (RMB)* | Hold Right Click | Fixed | Flare Gun: hold to ADS (`AIMING`) while simultaneously allowing LMB chord fire; Empty Hands/Hiding: secondary interaction/quick-breakout (`contextmenu` suppressed) |

> **Discrepancy Note (Prompt vs Code)**: Prompt Section 15 mentions *"No reintroduction of removed F-key interactions."* Verify carefully: **`F`** was removed as the *environmental interact / hiding key* (LMB click/prompt handles hiding and hazards cleanly now), **AND** `F` IS currently used as the default manual activation shortcut for **`Watcher's Eye`** (`watchersEye: 'f'`)! Android must NEVER bind generic environmental interaction to a global "F" action, and should expose dedicated contextual Interact/Hide/Clear buttons alongside dedicated artifact activation buttons (`Veil`, `Time`, `Eye`, `Pulse`).

### 9.2 Viewport Pointer Capture State Machine (`viewportPointerCapture.js`)
- Tracks `activeMouseButtons` bitmask (`1` = LMB, `2` = RMB) across `pointerdown`, chorded `pointermove` transitions, `pointerup`, `window` listeners, `blur`, `visibilitychange`, `lostpointercapture`, and `pointerlockchange` so aiming (RMB) or dragging never gets stuck if cursor leaves window or Pointer Lock exits.
- Never calls `setPointerCapture` while `PointerLock` is active (prevents browser `InvalidStateError`).
- Prevents mouse clicks on HUD/modal controls (`isViewportUiControlTarget`, `isModalOrOverlayTarget`) from leaking into world look/fire.
- **Android Touch Adaptation Rule**: On Android, remove Pointer Lock & drag-click disambiguation entirely; provide simultaneous multi-touch pointers: Left thumb virtual joystick + auto-sprint outer ring/toggle, Right thumb drag-look zone (scaled by `touchLookSensitivity` default `1.8`), dedicated **Interact** button (shown dynamically when `HUD` prompt says hide/repair/clear/exit), dedicated **Aim (Hold/Toggle)** + **Fire** buttons when Flare Gun equipped, **Reload**, **Flashlight**, **Wayfinder**, **Weapon Swap**, **Camera View (`1P/3P`)**, **Pause**, and 4 Artifact quick-use slots.

---

## 10. Enemy architecture

Sources: `/src/game/generation/enemyPlacement.js`, `/src/game/three/EnemyManager.js`, `/src/game/three/EnemyAgent.js`, `/src/game/three/buildEnemy.js`.

- **Canonical Archetypes (Strictly 3, Never Add/Rename)**:
  1. `wraith` (**Wraith**)
  2. `phantom` (**Phantom**)
  3. `revenant` (**Revenant**)
- **Runtime Composition**:
  - `EnemyManager` instantiates one `EnemyAgent` per placed spawn entry `{ id, type, spawnCell, patrolRoute }`, manages spatial pooling, sound emission alerts from hiding spots / hazards / furniture / footsteps / gunshots, and handles save/restore sync of `incapacitatedEnemies`.
  - Each `EnemyAgent` couples a pure state machine + pathfinder (`findCollisionAwarePath` / `findShortestPath`) with a procedural multi-joint 3D rig (`buildEnemy.js`) and emissive eye/sensor + local point light (`sensorNormal` -> `sensorAlert` -> `sensorChase`).
  - Shared collectible status hooks: `Time Fragment` (`0.5x` speed within `8 * 4 = 32m` tiles), `Echo Pulse` (`2.0s` stun within `6 * 4 = 24m` tiles), `Watcher's Eye` (through-wall reveal silhouette within `10 * 4 = 40m` tiles), `Phantom Veil` (full concealment), `Warding Charm` (absorbs one lethal/non-lethal enemy hit).
  - Flare Gun incapacitation: single direct Flare Gun hit sets `state = 'incapacitated'` for progression-scaled `durationSec`, triggering UI banner (`WRAITH INCAPACITATED`), sound cue, and visual collapse; expires back to active patrol with wake cue (`WRAITH HAS AWAKENED`).

---

## 11. Wraith complete specification

Sources: `/src/game/generation/enemyPlacement.js`, `/src/game/three/buildEnemy.js`, `/src/game/three/wraithGeometry.js`, `/src/game/three/EnemyAgent.js`.

- **Identity**: Floating spectral hooded/robed stalker — the balanced baseline stalker archetype.
- **Unlock Tier**: Available from **Level 1+** (`ENEMY_PROGRESSION_SCHEDULE`).
- **Base Level 1 Stats (`ENEMY_ARCHETYPES.wraith`)**:
  - `radius`: `0.55 m` (Flare hitbox: `height = 2.08 m`, `hitRadius = max(0.44, 0.55 * 0.96) = 0.528 m`)
  - `patrolSpeed`: `2.5 m/s` | `investigateSpeed`: `3.5 m/s` | `chaseSpeed`: `5.15 m/s` | `turnSpeed`: `7.5 rad/s`
  - `visionRange`: `13.5 m` | `visionFov`: `0.65 * PI` (`117°`) | `closeProximityRange`: `1.65 m`
  - `hearingSprintRange`: `11.0 m` | `hearingWalkRange`: `4.5 m`
  - `detectionDelay`: `0.32 s` | `loseSightDuration`: `2.35 s` | `searchDuration`: `3.2 s` | `idleDuration`: `1.8 s`
  - `attackRange`: `1.35 m` | `attackDuration`: `0.80 s` | `attackHitDelay`: `0.38 s` | `attackCooldown`: `1.75 s` | `attackDamage`: **`25 HP`**
- **Level Scaling Caps (`resolveEnemyAiConfigForLevel`)**: Max speed `1.25x` (`6.44 m/s` chase cap), vision `1.22x` (`16.47 m`), hearing `1.25x` (`13.75 m` sprint).
- **Flare Incapacitation Milestones**: `90s` (L1) -> `75s` (L5) -> `60s` (L10) -> `45s` (L15) -> `35s` (L20) -> `25s` (L30+).
- **Visual & Audio Signature (`buildEnemy.js`, `HorrorAudioEngine.js`)**:
  - Scale `(1.0, 1.0, 1.0)`, chassis `0x10141c`, pale slate plating `0x9ab0c4`, spines `0x1a2230`, icy-cyan normal/alert eye glow (`0x7dd3fc` -> `0xa5f3fc`), rose-red chase (`0xf43f5e`), point light distance `8.5 m`, intensity `2.2`.
  - Audio profile: Quiet/airy breath, whisper-growl vocalization.

---

## 12. Phantom complete specification

Sources: `/src/game/generation/enemyPlacement.js`, `/src/game/three/buildEnemy.js`, `/src/game/three/phantomGeometry.js`, `/src/game/three/EnemyAgent.js`.

- **Identity**: Compact, agile, hyper-perceptive acoustic hunter with the widest FOV, longest hearing radius, fastest turns, and shortest attack cooldown — dangerous if you sprint loudly or linger inside exposed hiding spots.
- **Unlock Tier**: Available from **Level 1+** (`ENEMY_PROGRESSION_SCHEDULE`).
- **Base Level 1 Stats (`ENEMY_ARCHETYPES.phantom`)**:
  - `radius`: `0.50 m` (Flare hitbox: `height = 1.88 m`, `hitRadius = max(0.44, 0.50 * 0.96) = 0.48 m`)
  - `patrolSpeed`: `2.85 m/s` | `investigateSpeed`: `4.2 m/s` | `chaseSpeed`: `4.75 m/s` | `turnSpeed`: `9.0 rad/s`
  - `visionRange`: `12.5 m` | `visionFov`: `0.78 * PI` (`140.4°`) | `closeProximityRange`: `2.0 m`
  - `hearingSprintRange`: `15.5 m` | `hearingWalkRange`: `7.8 m`
  - `detectionDelay`: `0.24 s` | `loseSightDuration`: `2.0 s` | `searchDuration`: `4.8 s` | `idleDuration`: `1.4 s`
  - `attackRange`: `1.4 m` | `attackDuration`: `0.68 s` | `attackHitDelay`: `0.32 s` | `attackCooldown`: `1.45 s` | `attackDamage`: **`20 HP`**
- **Level Scaling Caps**: Max speed `1.30x` (`6.18 m/s` chase cap), vision `1.28x` (`16.00 m`), hearing `1.32x` (`20.46 m` sprint). Highest scaling rate of all 3 archetypes.
- **Flare Incapacitation Milestones**: Same as Wraith (`90s` -> `25s`).
- **Visual & Audio Signature**:
  - Scale `(0.9, 0.93, 0.95)`, tattered trousers/sleeve rags (`0x2c2722` / `0x7b8072`), teal normal glow (`0x14b8a6`), amber-yellow alert (`0xfacc15`), rose-red chase (`0xf43f5e`), point light distance `10.0 m` (widest), intensity `2.4`.
  - Audio profile: Rapid/raspy breath, predatory snarl vocalization.

---

## 13. Revenant complete specification

Sources: `/src/game/generation/enemyPlacement.js`, `/src/game/three/buildEnemy.js`, `/src/game/three/revenantGeometry.js`, `/src/game/three/EnemyAgent.js`.

- **Identity**: Towering heavy juggernaut (`1.18x` height) with crushing **40 HP** melee reach (`2.05 m`) and half the incapacitation resistance of lesser threats (`45s` base down to `12s`).
- **Unlock Tier**: Introduced at **Level 11+** (`ENEMY_PROGRESSION_SCHEDULE`).
- **Base Level 1 Stats (`ENEMY_ARCHETYPES.revenant`)**:
  - `radius`: `0.64 m` (Flare hitbox: `height = 2.12 m`, `hitRadius = max(0.44, 0.64 * 0.96) = 0.6144 m`)
  - `patrolSpeed`: `1.85 m/s` | `investigateSpeed`: `2.55 m/s` | `chaseSpeed`: `3.65 m/s` | `turnSpeed`: `5.0 rad/s`
  - `visionRange`: `10.5 m` | `visionFov`: `0.55 * PI` (`99°`) | `closeProximityRange`: `1.5 m`
  - `hearingSprintRange`: `8.5 m` | `hearingWalkRange`: `3.5 m`
  - `detectionDelay`: `0.48 s` | `loseSightDuration`: `1.9 s` | `searchDuration`: `2.8 s` | `idleDuration`: `2.4 s`
  - `attackRange`: `2.05 m` | `attackDuration`: `1.05 s` | `attackHitDelay`: `0.58 s` | `attackCooldown`: `2.35 s` | `attackDamage`: **`40 HP`**
- **Level Scaling Caps**: Max speed `1.20x` (`4.38 m/s` chase cap), vision `1.22x` (`12.81 m`), hearing `1.25x` (`10.63 m` sprint).
- **Flare Incapacitation Milestones (Halved resistance)**: `45s` (L1) -> `37s` (L5) -> `30s` (L10) -> `22s` (L15) -> `17s` (L20) -> `12s` (L30+).
- **Visual & Audio Signature**:
  - Scale `(1.12, 1.18, 1.12)`, abyssal void armor (`0x0b0912` / `0x1a1529` / `0xc4b5fd`), particle aura (`buildRevenantParticlesGeometries`), orange normal (`0xf97316`), bright orange alert (`0xfb923c`), crimson-red chase (`0xff1e00`), point light distance `8.0 m`, intensity `2.6`.
  - Audio profile: Deep/heavy chest breath, guttural roar vocalization.

---

## 14. Enemy AI, perception, navigation, and combat

Sources: `/src/game/three/EnemyAgent.js`, `/src/game/generation/pathfinder.js`, `/src/game/world/gridCollision.js`, `/src/game/world/propCollision.js`.

### 14.1 AI Finite State Machine (`ENEMY_STATES`)
1. `idle`: Pauses `idleDuration` at patrol waypoints or after search completion.
2. `patrol`: Walks deterministic 4-point sector patrol route (`buildSectorPatrolRoute`) at `patrolSpeed`.
3. `investigate`: Triggered by player footsteps, door/locker/hazard/furniture noise events, or partial visual detection; navigates toward noise source at `investigateSpeed`.
4. `chase`: Full visual/close-proximity lock (requires `detectionDelay` accumulation unless close-proximity instant lock); pursues live/last-seen target at `chaseSpeed`, keeping target fresh for `loseSightDuration` after LOS breaks.
5. `search`: Patrols/scans around last known player location for `searchDuration` before returning to `patrol`.
6. `attack`: Enters when `dist <= attackRange` and `attackCooldown <= 0`; plays telegraph animation (`attackHitDelay`), evaluates melee hit at strike frame against player (respects `Warding Charm` absorption & `Phantom Veil` / enclosed hiding protection), then finishes recovery (`attackDuration`).
7. `incapacitated`: Triggered on Flare Gun impact (`remainingSec` counts down toward `0`; frozen enemies emit zero footsteps/attacks/perception).
- *(Sub-flag)* `isStunned` / `stunTimer`: Triggered by **Echo Pulse** (`2.0s` freeze within `24m`, independent of Flare Gun `incapacitated` state).

### 14.2 Perception Rules
- **Visual Detection**: Checks distance (`<= visionRange`), horizontal half-FOV (`visionFov * 0.5`), vertical awareness delta (`VERTICAL_AWARENESS_THRESHOLD = 1.15 m` — elevated platform vs floor!), unobstructed grid LOS (`hasLineOfSightInMaze`) AND prop vision blockers (`hasUnobstructedPropVisionLineOfSight`), plus concealment modifier from hiding spots.
- **Flashlight Exposure**: Leaving flashlight ON inside certain hiding spots increases detection buildup (`flashlightExposureRate` & `flashlightDetectRange` per hiding spot in `hidingConfig.js`).
- **Acoustic Perception**: Walk emits up to `hearingWalkRange`; sprint emits up to `hearingSprintRange`; hiding entry/exit/ejection, furniture bangs, and hazards broadcast explicit world `soundRange` radii damped by hiding `noiseDamping`.
- **Phantom Veil Override**: Completely conceals player from enemy detection for `4000ms` unless explicitly overridden.

### 14.3 Navigation
- Computes paths via `findCollisionAwarePath` (`pathfinder.js`) using archetype-specific clearance radius `getNavigationClearanceRadius(radius)` (`NAV_CLEARANCE_MARGIN` added) and `includeEnemyOnly: true`, avoiding walls, collapsed hazards, and closed props cleanly.

---

## 15. Hiding system — all eight types

Sources: `/src/game/mechanics/hidingConfig.js`, `/src/game/three/HidingSpotManager.js`, `/src/game/three/HidingSpotAgent.js`, `/src/game/three/buildHidingSpots.js`, and 8 dedicated controller files.

### 15.1 Shared Hiding Mechanics
- Every level selects **4 of 8 types** (`>= 2` instances each, deterministic RNG, local `-Z` against backing wall, `+Z` open into corridor).
- **Duration Timer & Forced Ejection**: Each hiding spot has `maxDurationSec` (`18s–26s`). At `warningRatio` (`70%–78%`), UI/audio/subtle camera shakes warn player. Reaching `100%` forces noisy ejection (`ejectSoundRange` `5.5–8.8 m`) that alerts nearby enemies.
- **Enclosed vs Exposed Discovery**:
  - `closeDiscoveryRadius = 0`: Enclosed spots (`metal_cupboard`, `machinery_hiding`, `floor_hatch`, `pipe_crawlspace`, `elevated_platform`) give high concealment (`0.94–1.00`), cannot be spot-discovered purely by brushing past unless noisy/flashlight-exposed or seen entering.
  - `closeDiscoveryRadius > 0`: Open/semi-enclosed spots (`wall_alcove` `2.15m`, `heavy_industrial_curtains` `1.85m`, `storage_shelves` `1.95m`) can still be spotted if an enemy patrols right up inside close range with LOS.
- **Collider Swapping**: Spots with `blocksWhenEmpty: true` maintain an active corridor OBB collider while empty so players don't walk through lockers/shelves, dynamically disabling/re-enabling (`setStaticPropCollidersEnabledByOwner`) cleanly during entry/exit animations.

### 15.2 Complete 8-Type Specification Table

| # | Canonical ID | Controller | Concealment | Max Dur (`Warn`) | Sound Range (Enter / Exit / Eject) | Close Disc. | Flashlight Exp (`Rate / Range`) | Camera / Offset (`eyeH`, `offsetY`) |
|---|---|---|---|---|---|---|---|---|
| 1 | `metal_cupboard` | `MetalCupboardHidingController.js` | `1.00` (`enclosed`) | `22s` (`72%`) | `4.2 / 4.6 / 8.5 m` | `0` | `0.45 / 7.5 m` | `1.34 m`, `Y+0.08 m`, yaw `±0.38π`, TP front view |
| 2 | `elevated_platform` | `ElevatedPlatformHidingController.js` | `0.94` (`elevated`) | `25s` (`75%`) | `4.8 / 4.8 / 8.0 m` | `0` | `0.52 / 9.5 m` | `0.76 m`, **`Y+1.88 m`** climb up, full 360° yaw (`null`), minPitch `-0.95` |
| 3 | `pipe_crawlspace` | `PipeCrawlspaceHidingController.js` | `0.96` (`crouched`) | `20s` (`72%`) | `2.9 / 3.3 / 7.5 m` | `0` | `0.42 / 7.2 m` | `0.72 m`, `Y+0 m`, yaw `±0.52π`, TP crawlspace front view |
| 4 | `machinery_hiding` | `MachineryHidingController.js` | `0.98` (`enclosed`, `hidePlayerMesh: true`) | `18s` (`70%`) | `2.8 / 3.4 / 8.8 m` | `0` | `0.46 / 8.0 m` | `1.145 m`, `Y+0.12 m`, yaw `±0.40π`, TP machinery front view |
| 5 | `wall_alcove` | `WallAlcoveHidingController.js` | `0.89` (`recessed`) | `26s` (`78%`) | `1.8 / 2.0 / 6.2 m` | **`2.15 m`** | `0.56 / 9.8 m` | `1.24 m`, `Y+0 m`, `fpForward +0.11 m`, yaw `±0.34π` |
| 6 | `heavy_industrial_curtains` | `HeavyCurtainsHidingController.js` | `0.90` (`semi_enclosed`) | `24s` (`76%`) | `1.6 / 1.9 / 5.5 m` | **`1.85 m`** | `0.54 / 9.2 m` | `1.32 m`, `Y+0 m`, yaw `±0.36π`, vinyl slat physics |
| 7 | `floor_hatch` | `FloorHatchHidingController.js` | `1.00` (`enclosed`) | `21s` (`72%`) | `4.5 / 4.8 / 8.6 m` | `0` | `0.42 / 6.5 m` | `1.14 m` (`fpEye 1.39 m`), **`Y-1.24 m`** pit drop, full 360° yaw (`null`), `maxPitch +0.85` looking up |
| 8 | `storage_shelves` | `StorageShelvesHidingController.js` | `0.91` (`crouched`) | `24s` (`75%`) | `2.5 / 2.8 / 6.8 m` | **`1.95 m`** | `0.50 / 8.8 m` | `0.88 m`, `Y+0 m`, yaw `±0.56π`, TP shelves front view |

### 15.3 Hiding Interaction Flow
1. Player approaches within `triggerRadius` (`2.25–2.45 m`) looking toward spot; HUD shows `[interactPrompt]` (e.g., *"Hide in Metal Locker"*).
2. Left-click (desktop) / Interact tap (Android) triggers `HidingSpotManager` entry: locks weapon (`BLOCKED`), runs controller entry animation (door swing / climb / curtain part / hatch lift), moves player rig smoothly into `interiorLocal`, shifts camera to hiding `cameraPose`, enables exit prompt `[exitPrompt]`.
3. Repeating interact or forced timer expiration runs exit sequence cleanly back to `entryLocal` outside any collider.

---

## 16. Hazards — all ten types

Sources: `/src/game/generation/hazardTypes.js`, `/src/game/generation/hazardPlacement.js`, `/src/game/three/HazardAgent.js`, `/src/game/three/HazardManager.js`, `/src/game/three/hazardProximity.js`, and the 10 dedicated clearing/repair controllers.

### 16.1 Shared State Machine (`HAZARD_STATES`)
- **`dormant`**: Waiting for player proximity (`evaluateHazardProximity()` in `hazardProximity.js`, capsule-aware SDF using `PLAYER_RADIUS = 0.75 m`).
- **`warning`**: Plays warning visuals/audio cues (`triggerHazardCue`) for `warningDuration` seconds before transition to `active`.
- **`active`**:
  - **One-shot collapse hazards (8 types)**: Deal `damage` once if player overlaps danger shape within `[0 .. impactWindowEndProgress]` of `activeDuration`, then transition to `disabled` (leaving physical aftermath obstacles/colliders that can optionally be cleared via interactive controllers).
  - **Continuous loop hazards (2 types)**: `steam_pipe_burst` and `exposed_electrical_wiring` remain `active` indefinitely until manually repaired/shut off via `SteamRepairController` / `ElectricalWiringController`.

### 16.2 Complete 10-Hazard Specification Table

| # | Canonical ID | Class | Warning | Active Dur (`Hit Window`) | Damage | Trigger / Danger Geometry | Sound Range | Interactive Clearing / Repair Controller |
|---|---|---|---|---|---|---|---|---|
| 1 | `ceiling_collapse` | One-shot Collapse | `0.95 s` | `1.20 s` (`0.68`) | **`35 HP`** | Ceiling slab rubble OBB (`triggerHalfD`/`dangerHalfW/D`) | `12.5 m` | `CeilingRubbleController` (clear rubble pile after collapse) |
| 2 | `rotten_furniture_collapse` | One-shot Collapse | `0.90 s` | `1.00 s` (`0.68`) | **`30 HP`** | Decaying wooden rack/desk (`triggerHalfWOpen` / `dangerHalfWOpen`) | `9.5 m` | `RottenFurnitureController` (push/clear collapsed wreckage) |
| 3 | `falling_pipes_fixtures` | One-shot Collapse | `1.20 s` | `1.00 s` (`0.68`) | **`30 HP`** | Overhead pipe rack (`trigger 2.15 m`, `danger 1.18 m`) | `11.0 m` | `FallingPipesController` (drag/clear fallen pipe assembly) |
| 4 | `steam_pipe_burst` | Continuous DOT | `1.20 s` | `1.00 s` loop | **`30 HP`** | Steam jet (`trigger 2.15 m`, `danger 1.28 m`, directional box) | `11.0 m` | `SteamRepairController` (turn shutoff valve & wrench repair) |
| 5 | `exposed_electrical_wiring` | Continuous DOT | `1.30 s` | `0.90 s` loop | **`30 HP`** | Live arc puddle (`trigger 2.15 m`, `danger 0.98 m`) | `9.5 m` | `ElectricalWiringController` (flip junction breaker switch) |
| 6 | `collapsing_floor_grate` | One-shot Trap | `1.05 s` | `0.95 s` (`0.72`) | **`30 HP`** | Recessed pit grate (`trigger 0.98 m`, `danger 0.88 m`; decoy grates exist) | `11.0 m` | `FloorGrateController` (stabilize/bypass grate) |
| 7 | `wall_collapse` | One-shot Collapse | `1.40 s` | `0.95 s` (`0.66`) | **`35 HP`** | Masonry slab fall (`sectionHalfW 1.02`, `dangerHalfW 1.66`, `Z[-2.04..0.24]`) | `12.5 m` | `WallCollapseController` (shove fallen slab/3 aftermath clusters) |
| 8 | `falling_water_tank` | One-shot + Surge | `1.45 s` | `1.35 s` (`0.72`) | **`30 HP`** + **Surge Slowdown (`0.62x` speed for `1.8s`)** | Tank drop (`trigger 2.40 m`, `danger 1.15 m`) + water surge corridor (`2.55m × 2.10m`) | `12.5 m` | `FallingWaterTankController` (clear fallen tank hull) |
| 9 | `falling_suspended_machinery` | One-shot Heavy | `1.50 s` | `1.05 s` (`0.72`) | **`40 HP`** (Highest hazard dmg) | Overhead motor frame (`trigger 2.50 m`, `danger 1.25 m`) | `13.0 m` | `FallingSuspendedMachineryController` (`2.85s` heave/slide clear; commit `0.86`; `4.5m` sound) |
| 10 | `ventilation_duct_collapse` | One-shot Collapse | `1.40 s` | `1.00 s` (`0.72`) | **`35 HP`** | Overhead duct segment (`trigger 2.45 m`, `ductHalfW 0.88`, `Z[-0.58..1.68]`) | `12.0 m` | `FallingVentilationDuctController` (`2.80s` heave/slide clear; commit `0.86`; `4.5m` sound; duct clearing audio stages) |

- **Placement Safety Guarantees (`placementCoexistence.js`, `hazardPlacement.js`)**: Never blocks sole path from `start` to `exit` or keycards; decoy floor grates and decoy wall-collapse sections (`WALL_COLLAPSE_CONSTANTS.decoyLayerName`) create visual tension without unfair damage.

---

## 17. Collectibles — complete catalog

Sources: `/src/game/mechanics/collectiblesConfig.js`, `/src/game/mechanics/flareGunConfig.js`, `/src/game/three/CollectibleManager.js`, `/src/game/three/collectiblePickup.js`, `/src/game/three/buildCollectibles.js`.

### 17.1 Swept 3D Capsule CCD & Pickup Mechanics
- Every frame, `CollectibleManager` runs exact analytical swept 3D capsule-vs-collider overlap (`testSweptPlayerCollectibleOverlap`) against player capsule (`PLAYER_RADIUS = 0.75 m`, `PLAYER_CAPSULE_HEIGHT = 1.80 m`) split at vertical spine breakpoints so fast sprinting never tunnels through items.
- **Full-Capacity Rejection**: `health_capsule` rejects pickup when `health >= maxHealth`; `energy_cell` rejects when `battery >= maxBattery`; `flare_ammo` rejects when `flareAmmo >= maxFlareAmmo` (triggers `triggerPickupRejectedCue`).
- **Level Category Budget**: Always spawns **4 Permanent Categories** + **4 Randomly Chosen Optional Categories** per level (excluding `flare_ammo`, which follows its own deterministic scarce spawn plan).

### 17.2 Complete Catalog (12 Collectibles + Keycard = 13 Spawnable Types)

| # | Type ID | Label | Category / Pool | Behavior & Exact Values | Shortcut / Activation |
|---|---|---|---|---|---|
| 1 | `resonance_keycard` | Resonance Keycard | **Permanent Objective** | Required to unlock Exit Elevator. Score: **`+300`** (`perKeyBonus`). `2–6` per level depending on tier | Auto on contact |
| 2 | `soul_shards` | Soul Shards | **Permanent** (`resonance`) | Score crystal: **`+125`** per shard (`perShardBonus`). Magnetized by Spectral Compass | Auto on contact |
| 3 | `health_capsule` | Health Capsule | **Permanent** (`vitality`) | Restores **`25%`** of `maxHealth` (`+25 HP` on 100 max). Rejected at full health. Score **`+100`** | Auto on contact |
| 4 | `echo_reveal` | Echo Reveal | **Permanent** (`ability`) | Duration **`4500 ms`**. Triggers **BFS shortest route breadcrumbs** (`echoPath`) from current tile to exit elevator | Auto on contact |
| 5 | `energy_cell` | Energy Cell | Optional (`power`) | Restores **`30%`** of `maxBattery` (`+30%` on 100 max). Rejected at full battery | Auto on contact |
| 6 | `spectral_compass` | Spectral Compass | Optional (`artifact`) | Duration **`6000 ms`**. Magnetizes uncollected `soul_shards` within **`6.0 m`** (`distSq <= 36`) at **`6.5 m/s`** toward player | Auto on contact |
| 7 | `phantom_veil` | Phantom Veil | Optional (`artifact`) | Duration **`4000 ms`**. Conceals player completely from enemy detection | Stored -> **`Q`** (or Touch slot) |
| 8 | `warding_charm` | Warding Charm | Optional (`relic`) | Stackable shield (`wardingCharmsCount`). Absorbs **1 enemy attack hit** automatically (consumes 1 charm on hit) | Passive stored shield |
| 9 | `time_fragment` | Time Fragment | Optional (`relic`) | Duration **`5000 ms`**. Slows nearby enemies within **`8 tiles` (`32 m`)** by **`50%` (`0.5x`)** | Stored -> **`T`** (or Touch slot) |
| 10 | `watchers_eye` | Watcher's Eye | Optional (`artifact`) | Duration **`6000 ms`**. Reveals enemy silhouettes through walls within **`10 tiles` (`40 m`)** (`setEnemyWatchersEyeReveal`) | Stored -> **`F`** (or Touch slot) |
| 11 | `echo_pulse` | Echo Pulse | Optional (`consumable`) | Emits expanding 2D wave ring (`0.9s` visual ring out to **`6 tiles` / `24 m`**), **stunning** enemies inside radius for **`2.0 s` (`2000 ms`)** | Stored -> **`E`** (or Touch slot) |
| 12 | `spirit_lantern` | Spirit Lantern | Optional (`artifact`) | Duration **`8000 ms`**. Spawns warm golden omnidirectional PointLight (`0xfde68a`, range `42m`) + reveals nearby minimap paths within **`8 tiles`** | Auto on contact |
| 13 | `flare_ammo` | Flare Ammo | Scarce Ordnance (`flareGunConfig`) | Grants **`+2` (`FLARE_AMMO_PICKUP_REWARD`)** Flare rounds up to cap `3`. Rejected at full ammo (`3/3`). **Not stored in `state.inventory`**! | Auto on contact (when `flareAmmo < 3`) |

> **Legacy Compatibility (`powerups.js`)**: `powerups.js` retains old `WALL_PASS` and `COIN_MAGNET` definitions only as legacy module stubs; neither spawns in current procedural runs (`DEFAULT_COLLECTIBLE_PROGRESSION_CONFIG` uses only the 12+1 canonical types above).

---

## 18. Weapons and ammunition

Sources: `/src/game/mechanics/flareGunConfig.js`, `/src/game/three/FirstPersonWeaponRig.js`, `/src/game/three/buildFlareGun.js`, `/src/game/mechanics/flareProjectilePhysics.js`.

### 18.1 Weapon Slots & Finite State Machine
- **Slots (`WEAPON_SLOTS`)**: `'empty_hands'` (slot `1`), `'flare_gun'` (slot `2`). Switchable via `1`/`2` keys or mouse wheel (`WHEEL_SWITCH_COOLDOWN_MS`, scroll up = Flare Gun, scroll down = Empty Hands).
- **Weapon States (`WEAPON_STATES`)**: `'empty_hands'`, `'drawing'` (`0.28s`), `'ready'`, `'aiming'` (hold RMB), `'reloading'` (`1.65s`), `'holstering'` (`0.22s`), `'blocked'` (while inside hiding spot, clearing hazard, or during elevator cutscenes).

### 18.2 Single-Shot Break-Action Flare Gun Mechanics
- **Starting / Max Capacity**: `STARTING_FLARE_AMMO = 3`, `MAX_FLARE_AMMO = 3`, **Chambered at Run Start**: `chamberLoaded = true` (when `flareAmmo > 0`; therefore start state = `1` in chamber + `2` in reserve).
- **Firing (`FLARE_FIRE_COOLDOWN_SEC = 0.45 s`)**:
  - Requires `chamberLoaded === true` and weapon `READY` or `AIMING`. Attempting to fire empty chamber plays `triggerFlareEmptyCue` and flashes `NEEDS_RELOAD` hint.
  - Firing consumes chamber (`chamberLoaded = false`, `flareAmmo -= 1`), triggers bright dynamic flare light + muzzle flash + projectile along `FLARE_AIM_LOOKAHEAD_DISTANCE = 18.0 m` converge vector from muzzle offset (`forward 0.34m`, `right 0.13m`, `down 0.09m`).
- **7-Phase Deterministic Break-Action Reload (`1.65 s`)**:
  - Evaluates `evaluateFlareReloadTimeline(progress)` identically across `FirstPersonWeaponRig` and 3P `PlayerAnimator`:
    1. `reach_unlatch` (`0.00–0.14`) -> audio at `0.06` (`LATCH_RELEASE`)
    2. `break_open` (`0.14–0.28`) -> audio at `0.15` (`BARREL_OPEN`)
    3. `eject_spent` (`0.28–0.44`) -> audio at `0.29` (`SHELL_EJECT`)
    4. `retrieve_shell` (`0.44–0.58`)
    5. `insert_shell` (`0.58–0.72`) -> audio at `0.58` (`SHELL_INSERT`) -> **COMMIT POINT at `FLARE_RELOAD_COMMIT_PROGRESS = 0.70`** (commits `chamberLoaded = true`; canceling before `0.70` leaves chamber empty!)
    6. `close_lock` (`0.72–0.88`) -> audio at `0.81` (`BARREL_CLOSE`)
    7. `return_ready` (`0.88–1.00`)

### 18.3 Projectile Ballistics & Enemy Hitbox
- `FLARE_PROJECTILE_SPEED = 24.0 m/s`, `FLARE_PROJECTILE_GRAVITY = 2.6 m/s²`, `FLARE_PROJECTILE_RADIUS = 0.08 m`, `MAX_LIFETIME = 1.85 s`, `MAX_DISTANCE = 32.0 m`, `MAX_ACTIVE_FLARE_LIGHTS = 2` (pooled scene `PointLight`s with zero runtime allocation).
- Sub-stepped swept projectile collision (`flareProjectilePhysics.js`) tests walls, floor/ceiling, prop colliders, and cylindrical enemy hitboxes (`height`: Wraith `2.08 m`, Phantom `1.88 m`, Revenant `2.12 m`; `radius = max(0.44, archetypeRadius * 0.96)`).
- On enemy hit: triggers `triggerFlareImpactCue(..., true)`, incapacitates target immediately for `resolveEnemyIncapacitationDuration(type, level)`. On surface hit: sticks/sparkles briefly with illumination light (`triggerFlareImpactCue(..., false)`).

---

## 19. Inventory

Sources: `/src/game/mechanics/collectiblesConfig.js`, `/src/game/engine/gameReducer.js`, `/src/components/game/MazeViewport3D.jsx`.

- **`state.inventory` Keys (Strictly 11 keys matching `firestore.rules`!)**:
  - `health_capsule`, `soul_shards`, `spectral_compass`, `phantom_veil`, `energy_cell`, `warding_charm`, `time_fragment`, `watchers_eye`, `echo_pulse`, `spirit_lantern`, `echo_reveal`.
- **`state.activeEffects` Keys (Strictly 7 keys matching `firestore.rules`!)**:
  - `echoRevealRemainingMs`, `phantomVeilRemainingMs`, `spectralCompassRemainingMs`, `wardingCharmsCount`, `timeFragmentRemainingMs`, `watchersEyeRemainingMs`, `spiritLanternRemainingMs`.
- **Important Invariants**:
  - `flare_ammo` is **NEVER** stored in `state.inventory`; adding `flare_ammo` to `state.inventory` will be **rejected by Firestore `isValidInventory()` (`inv.keys().hasOnly(...)`)**. It is persisted solely via `state.flareAmmo`, `state.maxFlareAmmo`, `state.chamberLoaded`.
  - Only the 4 manual collectibles (`phantom_veil`, `time_fragment`, `watchers_eye`, `echo_pulse`) decrement from `inventory` on keypress (`Q`/`T`/`F`/`E`); `warding_charm` decrements on enemy attack absorption.
  - All active effect timers (`*RemainingMs`) pause when the game is paused and persist accurately across Cloud Save/Restore (`0 .. 3,600,000 ms`).

---

## 20. Objectives and keycards

Sources: `/src/game/generation/keycardPlacement.js`, `/src/game/mechanics/levelProgression.js`, `/src/components/game/levelHudFormat.js`.

- **Objective Mode**: Enabled by default (`objectivesEnabled = true`; toggleable only inside Developer Sandbox).
- **Resonance Keycards**: Spawn count scales cleanly by level (`2` on Levels 1–4 up to `5–6` on Level 50+, capped at `8` max).
- **Placement Rules (`keycardPlacement.js`)**: Placed strictly on reachable `PATH` tiles outside start safety zone and hazards, with distinct floating rotating glowing 3D keycard geometry & beacon.
- **Exit Gate Lock State**:
  - `isExitLocked = Boolean(objectivesEnabled && keysCollected < totalKeys)`.
  - Approaching or entering the Exit Elevator tile while `isExitLocked === true` rejects extraction, triggers `triggerLockedExitCue()`, flashes warning banner (`Collect X remaining Resonance Keycards!`), and keeps exit doors sealed.
  - Collecting the final keycard plays `triggerGateUnlockCue()`, switches Extraction Elevator beacons/status from amber/locked to **emerald green / OPEN**, and updates HUD objective counter.
- **Wayfinder Guide (`wayfinder.js`)**: Pressing `H` (when `settings.wayfinderGuide` is enabled) calculates shortest collision-aware route toward nearest remaining keycard (or to the Exit Elevator once all keycards are collected) and displays directional guidance/breadcrumbs.

---

## 21. Exit and victory conditions

Sources: `/src/game/three/ElevatorExtractionSequence.js`, `/src/game/three/buildElevators.js`, `/src/components/game/VictoryModal.jsx`, `/src/components/game/victoryModalState.js`.

### 21.1 Extraction Sequence (`ElevatorExtractionSequence.js`)
Once `isExitLocked === false` and player walks within the Extraction Elevator threshold trigger:
1. Locks player controls and weapons immediately (stops damage/enemy pursuit impact cleanly).
2. Deterministic 8-phase extraction animation:
   - `APPROACH_TURN` -> `WALK_TO_THRESHOLD` -> `CLIMB_THRESHOLD` (`ELEVATOR_DECK_TOP_Y = 0.06 m`) -> `ENTER_CABIN` (to `localZ = +0.24 m`) -> `TURN_AND_SETTLE` -> `DOORS_CLOSING` (`0.76 s`, `triggerExtractionDoorCloseCue`) -> `DEPARTURE_PAUSE` (`0.48 s`, `triggerExtractionLockPauseCue`) -> `DEPARTING` (`2.35 s`, rises `departureHeight = 12.2 m` up shaft, `triggerExtractionDepartCue`) -> `COMPLETED`.
3. Dispatches `TRIGGER_VICTORY` -> opens `VictoryModal` (`triggerExitVictoryCue`).

### 21.2 Victory Modal Display (`VictoryModal.jsx`, `victoryModalState.js`)
- Displays: Level completed badge, `0–3` Star Rating (`StarRating.jsx`), Score breakdown (`Base Level Score`, `Time Bonus`, `Health Bonus`, `Keycard Bonus`, `Shard Bonus`, `Collectible Bonus`, `Damage Penalty`), Final Level Score & Cumulative Run Score, Completion Time vs Par Time (`Beat Par` indicator), Damage & Hits Taken, Keycards/Shards count.
- **Actions**:
  - **Next Level** (advances `currentLevel -> currentLevel + 1`, regenerates fresh maze via `getLevelSeed`, preserves `health`/`battery`/`flareAmmo`/`chamberLoaded`/`inventory`/`cumulativeScore`? — *Note*: check exact carry-over vs reset behavior in Chapter 34!).
  - **Replay Level** (restarts current level fresh with same level number & seed).
  - **Main Menu**.

---

## 22. Scoring system

Source: `/src/game/mechanics/scoring.js`.

### 22.1 Weights & Constants (`STANDARD_SCORE_WEIGHTS`, `PROGRESSIVE_SCORE_CONFIG`)
- `baseScore`: `1500` × `getLevelScoreMultiplier(level)`
  - Level 1 = `1.00x` (`1500`).
  - Levels 2–26 = `1 + (level - 1) * 0.12` (linear up to `4.00x` at Level 26).
  - Levels 27+ = `1 + 25 * 0.12 + ln(1 + (level - 26)) * 0.25`, capped at `maxLevelMultiplier = 12.0x`.
- `maxTimeBonus`: `1400` × `getLevelTimeBonusMultiplier(level)` (`+0.08/level` to L26, then `+0.18 * ln(1 + delta)`, cap `12.0x`).
- `maxHealthBonus`: `700` × `(health / maxHealth)`.
- `perKeyBonus`: `+300` per keycard (when `objectivesEnabled`).
- `perShardBonus`: `+125` per soul shard.
- `perCollectibleBonus`: `+100` per non-shard collectible.
- **Damage Penalty**:
  $$\text{penalty} = \min\!\big(\lfloor 0.45 \cdot \text{grossScore} \rfloor,\; \text{damageTaken} \cdot 4 + \text{hitsTaken} \cdot 50\big)$$
- **Net Level Score**: $\max(0,\; \text{grossScore} - \text{damagePenalty})$ clamped safely to `[0, Number.MAX_SAFE_INTEGER]`.

### 22.2 Par Time Formula (`calculateParTimeMs`)
$$\text{parTimeMs} = \max\Big(15000,\; \text{parMoves}\cdot 1250 + 11000 + \text{totalKeys}\cdot 14000 + \text{dimAllowance} + \text{enemyAllowance} + \text{hazardAllowance} + \text{highLevelAllowance}\Big)$$
- `dimAllowance`: `round(sqrt(max(0, rows*cols - 169)) * 360)` ms.
- `enemyAllowance`: `round(effectiveEnemyUnits * 2500 * (1 + 0.45 * ((level - 1) / (level + 19))))` ms.
- `hazardAllowance`: `min(18000, round(effectiveHazardUnits * 450))` ms.
- `highLevelAllowance` (if `level > 1`): `round(14000 * ((level - 1) / (level + 34)))` ms.
- **Time Factor Curve (`timeRatio = completionTimeMs / parTimeMs`)**:
  - `<= 0.60`: `1.00`
  - `(0.60 .. 1.00]`: `1.00 - ((timeRatio - 0.6) / 0.4) * 0.25` (`1.00 -> 0.75`)
  - `(1.00 .. 2.50]`: `0.75 - ((timeRatio - 1.0) / 1.5) * 0.65` (`0.75 -> 0.10`)
  - `> 2.50`: `max(0, 0.10 - (timeRatio - 2.5) * 0.05)`

### 22.3 Star Rating (`STAR_THRESHOLDS`)
- `skillRatio = (timeBonus + healthBonus - damagePenalty) / (maxTimeBonusForLevel + 700)` × `keyCompletionFactor`.
- **3 Stars**: `>= 0.72` | **2 Stars**: `>= 0.42` | **1 Star**: `>= 0` (unless `ratio < 0.14` AND `damage/hits > 0` AND `timeRatio >= 2.75`, which yields **0 Stars**).

### 22.4 Live HUD Synchronization (`resolveAuthoritativeHudScore`)
- Live HUD displays `levelBaseCumulativeScore + shardBonus + collectibleBonus + keycardBonus` during play, and swaps atomically to `victorySummary.cumulativeScore` on win so HUD and VictoryModal never disagree.

---

## 23. Environment and procedural props

Sources: `/src/game/three/buildEnvironment.js`, `buildMazeMeshes.js`, `buildMazeCeiling.js`, `buildElevatorShafts.js`, `buildElevators.js`, `shaftDepthShader.js`, `undergroundBackdrop.js`, `buildEnvironmentalProps.js`, `EnvironmentalFurnitureController.js`, `environmentalPropPlacement.js`.

### 23.1 Architectural Geometry
- **Floor Slab (`buildMazeMeshes.js`)**: `y ∈ [-0.25, 0]`, concrete dark slate (`0x1c283d` baseline), with pre-cut rectangular openings (`subtractCutoutRectsFromBoxes`) around `collapsing_floor_grate` pits, decoy grates, and `floor_hatch` hiding spots.
- **Walls (`buildMazeMeshes.js`)**: Height `WALL_HEIGHT = 3.0 m` (with `0.14 m` top bevel cap + `-0.26 m` subterranean plinth), dark blue-slate (`0x2f405b`), world-space seamless planar UVs (`applyWorldSpaceConcreteShader`).
- **Ceiling Grid (`buildMazeCeiling.js`)**: Concrete soffit at `y = 3.60 m`, heavy transverse structural beams down to `3.04 m`, concrete ribs down to `3.38 m`, `0.82 m` slab thickness, cutouts directly over Start and Extraction Elevator shafts (`open-sky` shafts).
- **Elevator Shafts & Depth Shader (`buildElevators.js`, `buildElevatorShafts.js`, `shaftDepthShader.js`)**:
  - Cabin deck at `ELEVATOR_DECK_TOP_Y = 0.06 m`, `HALF_SPAN = 1.44 m`, beveled threshold ramp width `0.40 m` (`OUTER_BOUND = 1.84 m`).
  - Custom vertex/fragment shader hook `elevator-shaft-depth-v3` smoothly fades vertical shaft concrete above `y = 4.15 m` up to `22.0 m` (start) / `24.8 m` (exit) into void black `0x030508`.
- **Subterranean Backdrop (`undergroundBackdrop.js`)**: Fog-free `BackSide` cavern dome (`radius 165–240 m`), slate abyss gradients (`0x04070d` zenith -> `0x0b111b` horizon), distant structural silhouettes, beacon halo sprites.

### 23.2 Procedural Props & Ambient Furniture Animation
- **Static & Animated Props (`buildEnvironmentalProps.js`, `PROP_MATERIAL_PALETTE`)**: Desks (`desk_broken`), chairs (`chair_broken`, `chair_overturned`), filing cabinets (`filing_cabinet`, `filing_cabinet_overturned`), lockers, industrial shelves, barrels, electrical panels, debris piles, floor cables.
- **Ambient Motion (`EnvironmentalFurnitureController.js`)**:
  - ~75–80% of broken desks and ~82% of broken chairs stay static; selected eligible pieces (~20% desks, wobble/tip chairs, rocking overturned chairs, cabinets within `MAX_ACTIVE_DISTANCE = 18.0 m`) subtly settle, tip over when brushed by player, spawn pooled splinter/dust particles (`MAX_PARTICLES = 24`), update OBB colliders dynamically (`_dynamicColliderIds`), and emit subtle audio cues (`FURNITURE_AUDIO_LIMITS`: `15m` max, `6s` per-prop cooldown, `1.8s` global cooldown).

---

## 24. Structural deterioration

Sources: `/src/game/three/buildStructuralDeterioration.js`, `buildCeilingVents.js`, `buildCeilingElectrical.js`, `mazeSurfaceTextures.js`.

- **Wall Damage (5 canonical families)**, **Ceiling Damage (4 canonical families)**, **Floor Damage (4 canonical families)**, and **6 Deterioration Profiles** (`hairline_branch_crack`, `deep_fracture_crack`, `spalling_concrete_patch`, `rebar_exposure_cavity`, `damp_efflorescence_streak`, `formwork_seam_delamination`).
- **Quality Scaling**: Deterioration overlay/mesh density scales by preset: `performance = 0.58x`, `balanced = 0.82x`, `high = 1.0x`.
- **Overhead Industrial Dressing**:
  - **Ceiling Vents (`buildCeilingVents.js`)**: Mounted above `clearanceMinY = 3.06 m` across `4` grille geometries and `4` weathering conditions.
  - **Ceiling Electrical Runs (`buildCeilingElectrical.js`)**: Conduit runs, junction boxes, and dangling loose cables above `clearanceMinY = 3.05 m` across `3` decay conditions.

---

## 25. Lighting and power outages

Sources: `/src/game/three/buildEnvironment.js`, `/src/game/three/buildCeilingLights.js`, `/src/game/three/MazeSceneEngine.js`.

### 25.1 Scene Light Architecture
- **Base Fill Lights (`buildEnvironment.js`)**: `AmbientLight`, `HemisphereLight`, and two non-shadow `DirectionalLight` fill/rim lights tuned very dark so the flashlight dominates visibility.
- **Player Flashlight (`MazeSceneEngine.js`)**: `THREE.SpotLight(0xfff9e6, 0, 48, Math.PI * 0.31, 0.62, 1.35)` (`castShadow` active when battery > 0 and flashlight ON; uses cached flashlight shadow update logic to avoid redundant GPU shadow passes).
- **Optional Spirit Lantern**: `THREE.PointLight(0xfde68a, 0, 42, 1.3)` (`castShadow = false`) activated for `8.0 s` on `spirit_lantern` pickup.
- **Overhead Ceiling Fixtures (`buildCeilingLights.js`)**:
  - **3 Fixture Designs**: `'recessed_panel'`, `'cage_bulkhead'`, `'fluorescent_batten'`.
  - **Per-Fixture States**: `'working'`, `'flickering'` (unstable starter + sputtering audio + brightness dips), `'burned_out'`.
  - **Strict Hardware Light Pooling**:
    - Up to **4 non-shadow bounce `PointLight`s** (budget scales by quality preset; Balanced increases PointLight bounce slightly because it omits SpotLight shadow passes).
    - Up to **1–2 cached shadow-casting downward `SpotLight`s** (`High` enables overhead shadow SpotLight; `Performance`/`Balanced` omit to preserve frame budget), selected with proximity hysteresis & DDA `countWallOcclusionsBetween`.

### 25.2 Global Ceiling Power Outage State Machine (`CEILING_POWER_OUTAGE_CONFIG`)
- Runs on an independent cycle:
  1. **Initial Grace**: `22–32 s` from run start with steady grid power (`powerMultiplier = 1.0`).
  2. **Cooldown Between Outages**: `42–65 s`.
  3. **Trip Sequence (`0.18 s`)**: Sharp brownout stutter (`1.0 -> 0.35 -> 0.72 -> 0.0`) paired with `triggerLightFailureCue`.
  4. **Outage (`5.0–6.0 s`)**: `powerMultiplier = 0.0` (all corridor ceiling fixtures drop dark, leaving only flashlight, emergency/elevator/enemy/collectible glows).
  5. **Restore Sequence (`0.45 s`)**: Electrical surge recovery (`0.0 -> 0.85 -> 0.45 -> 1.0`) + starter audio pings.
- **HorrorDirector Override**: `HorrorDirector` can also inject shorter localized `light_flicker` or full `blackout` beats synchronously with lighting visuals.

---

## 26. Audio and spatial sound

Sources: `/src/game/three/sharedAudioContext.js`, `/src/game/three/HorrorAudioEngine.js`, `/src/game/three/audioSynthesis.js`, `/src/game/three/StartScreenAmbienceController.js`, `/src/game/three/PauseMenuAmbienceController.js`, `/src/components/game/subtitleQueue.js`.

### 26.1 100% Procedural Audio Architecture (Zero Audio Files!)
- **Zero `.mp3` / `.wav` / `.ogg` files exist in the repository**. Every single drone, thunder crack, rain bed, wet concrete footstep, creature breathing/roar, flare shot, 5-stage flare reload mechanical click, ceiling light 60Hz hum, and UI feedback cue is synthesized in real time using Web Audio API (`OscillatorNode`, filtered `AudioBuffer` white/rain noise, `BiquadFilterNode`, envelopes).
- **Singleton Context (`sharedAudioContext.js`)**: One shared `AudioContext` reused cleanly across Start Screen -> Active Gameplay -> Pause Screen without hitting browser context limits.

### 26.2 Mixer Bus Topology (`HorrorAudioEngine._buildAudioGraph`)
```
[Enemy Vocals / Breaths] ---> enemyVocalReverb (0.095s LPF 950Hz, 0.16 wet) ---> enemyVocalGain --\
[Enemy Attacks] ---------------------------------------------------------------> enemyAttackGain ---+--> effectsGain --\
[Hazards / Clearing] ----------------------------------------------------------> hazardAudioGain ---+                  |
[Elevator Impacts] ------------------------------------------------------------> elevatorImpactGain +                  +--> masterGain --> DynamicsCompressor (-14dB, knee 18, ratio 6) --> destination
[Player Vocals] ---------------------------------------------------------------> playerVoiceGain ---+                  |
[Player Footsteps] ---------> _playerStepBus ---> stepReverb (0.095s LPF 950Hz) --------------------/                  |
[Ambient / Rain / Light Hum] --> _ambientReverb (0.165s BPF 620Hz, feedback LPF 440Hz gain 0.36) ----> ambienceGain ---+
[Adaptive Music Layer (SILENT/AMBIENT/TENSION/CHASE)] -------------------------------------------------> musicGain ----/
```
- **Pause/Muted Behavior**: When `isPaused` or `muted`, `masterGain` smoothly fades to `0` (`tau = 0.025s`), ambient feedback gain drops to `0` to stop tails, active horror/light/rain cues pause cleanly, and **`PauseMenuAmbienceController`** fades in at `BASE_PAUSE_AMBIENCE_GAIN = 0.80` (`10ms` anti-click gate).
- **`StartScreenAmbienceController`**: Runs on menu with `BASE_START_AMBIENCE_GAIN = 0.78`, fading out over `2.2s` (`0.25s` under `reducedMotion`) on `StartTransitionOverlay`.

### 26.3 3D Spatial Attenuation & Wall Occlusion
- **Distance Curve (`computeDistanceAttenuation`)**: Inside `refDistance` (`~1.8–2.0 m`): `1.0`; past `maxDistance`: `0.0`; between them: `(ref / (ref + rolloff * (d - ref))) * (1 - ((d - ref)/(max - ref))^2)`.
- **Wall Occlusion Raycast**: Every `0.45 m` step between listener and sound source counts distinct `WALL` cells crossed (`wallCount`):
  - Volume multiplier: `max(0.08, 0.45 ^ wallCount)`.
  - Low-pass filter cutoff: `max(420 Hz, 1800 / (1.75 ^ (wallCount - 1)))` when occluded (`18,000 Hz` unobstructed).
- **Concurrency & Rate Limits (`ENEMY_AUDIO_LIMITS`, `CEILING_LIGHT_AUDIO_CONFIG`, `AMBIENT_HORROR_CONFIG`, `THUNDER_AUDIO_CONFIG`)**:
  - Max `6` active enemy cues total (`2` alerts, `2` attacks, `3` stuns, **`1` vocal**, `2` breaths, `3` footsteps, `3` incap).
  - Max `2` ceiling light hum voices (`humMaxDistance = 12.5m`, `workingHumGain = 0.032`, `flickeringHumGain = 0.056`).
  - Periodic 5-category ambient horror bed (`interval 8.5–21s` + `28%` extra `5–12s` silence) & thunderstorm (`distant 16–36s`, `crack 48–88s`, `rainDuckHold 2.6s`).
- **Accessibility Subtitles (`subtitleQueue.js`)**: Deduplicates identical cues within `900 ms`, caps visible banner queue cleanly, renders priority color-coded captions when `audio.subtitles === true`.

---

## 27. Horror director and events

Source: `/src/game/three/HorrorDirector.js`, `/src/components/settings/settingsConfig.js`.

- **Intensity Presets (`HORROR_INTENSITY_LEVELS`)**: `'off'`, `'low'`, `'medium'` (default), `'high'`.
- **Visual Scares Toggle**: `gameplay.visualScaresEnabled` gates screen-space visual anomalies (flickers, vignette pulse, chromatic aberration, spectral silhouette manifestations) while leaving core audio cues functional if enabled.
- **Real-Time Tension Formula (`HorrorDirector`)**:
  $$\text{tension} = \min\!\left(1,\; \min\!\left(0.28, \frac{\text{elapsed}}{90}\right) + (1 - \text{healthRatio})\cdot 0.34 + \text{enemyNearbyFactor}\cdot 0.34\right)$$
  where $\text{enemyNearbyFactor} = \max(0, 1 - \text{nearestEnemyDist} / 11.5)$ when an active enemy is within `11.5 m`.
- **6 Canonical Director Events**:
  1. `environmental_sound`: Positional offscreen creak/scrape (`cooldown 10s`).
  2. `light_flicker`: Corridor flicker burst synced with audio fault (`cooldown 14s`).
  3. `presence_warning`: **Strictly non-positional** chill sting + subtle breath/sense warning (`cooldown 15s`).
  4. `distant_silhouette`: Spawns translucent corridor apparition `5.5–14.5 m` ahead along open LOS (`cooldown 20s`), vanishing when approached/illuminated.
  5. `blackout`: Forces brief eerie power dip after `elapsed >= 12s` (`cooldown 28s`).
  6. `scripted_scare`: 3-beat escalating audio/visual climax (`t = 0s`, `1.15s`, `2.45s` over `3.4s`), gated by `elapsed >= minScriptedElapsed` and preset cooldown.

---

## 28. UI, HUD, and game screens

Sources: `/src/App.jsx`, `/src/components/**`, `/src/styles/*.css`.

### 28.1 Screen Flow & Menus
- **`StartScreen.jsx`**: Background art (`start_screen_background_1795627907701.jpg`), title branding (`THE ABYSS`), `AccountStatusBar` (Sign In / Guest / Upgrade badge), **Continue** (restores latest cloud slot if available), **New Game**, **Load Game** (`SaveLoadView`), **Settings** (`SettingsView`), **How to Play**, **Abilities**, **About**, and hidden/gated **Developer Sandbox** trigger (only visible when authenticated / dev access code unlocked per `sandboxAccess.js`).
- **`PauseScreen.jsx`**: Full-page opaque backdrop overlay (not a floating mini-card). Displays Resume, Save / Load Game, Restart Level, Settings, How to Play, Abilities, Quit to Menu (triggers `unsavedProgress.js` confirmation modal if unsaved changes exist).
- **`VictoryModal.jsx`**: Star rating (`StarRating.jsx`), detailed score ledger, Par comparison, Next Level / Replay Level / Main Menu.
- **`GameOver` Screen**: Summary (`buildGameOverSummary`), score/shards/keycards achieved, **Try Again** (restarts current level cleanly), **Load Save**, **Main Menu**.
- **`SaveLoadView.jsx`**: Displays `autosave` slot + `5` manual slots (`slot_1`..`slot_5`) with metadata badges (`Level`, `Playtime`, `Score`, `Health`, `Battery`, `Keycards`, `Shards`, timestamp), Save, Overwrite confirm, Load, Rename (`<= 64 chars`), Delete (manual slots only!).
- **`SettingsView.jsx` & `useSettingsViewController.js`**: 4 tabs (`Audio`, `Mouse & Controls`, `Graphics`, `Gameplay`), live slider/toggle/keybind-capture UI, `Reset to Defaults`, cloud sync indicator.
- **`DeveloperSandboxView.jsx`, `ManualGridEditorModal.jsx`, `SandboxDiagnosticsModal.jsx`**: Desktop-only dev testing workbench (`sandboxTopology.js`, `sandboxDiagnostics.js`, `sandboxSession.js`) allowing arbitrary grid painting, seed testing, entity inspection, and parity verification. *(Excluded from Android player build!)*
- **`TouchUnsupportedScreen.jsx`**: Shown permanently on any touch-capable browser session (`deviceSupport.js`), instructing player that the web edition requires desktop mouse + keyboard.

### 28.2 In-Game HUD (`MazeViewport3D.jsx`, `Minimap3D.jsx`, `CenterCrosshair.jsx`, `AutosaveStatusIndicator.jsx`, `AudioSubtitlesOverlay.jsx`)
- **Top-Left**: Compact `Minimap3D` (`154×124 px` desktop, `minimap.js` fog-of-war / Wayfinder arrow), Level indicator (`levelHudFormat.js`), Run Timer (`MM:SS`), Score counter (`resolveAuthoritativeHudScore`), Keycards counter (`keysCollected / totalKeys` + Locked/Unlocked status).
- **Bottom-Left**: Health bar (`0–100`), Flashlight Battery bar (`0–100%` + ON/OFF indicator), Active Timed Effects pills with countdown bars, Stored Inventory Artifact slots (`Q`, `T`, `F`, `E` + Warding Charm stack count).
- **Bottom-Right**: Weapon Slot indicator (`Empty Hands [1]` vs `Flare Gun [2]`), Flare Gun Chamber dot (`Loaded`/`Empty`) + Reserve shell counter (`flareAmmo` breakdown), Reload progress ring/bar (`0..100%`).
- **Center (`CenterCrosshair.jsx`, `centerCrosshairState.js`)**: Dynamic reticle (hidden/dot/crosshair/ADS brackets/reload arc) + contextual interaction prompt (*"[LMB] Hide in Metal Locker"*, *"[LMB] Shut Off Breaker"*) + top-center transient notifications (`WRAITH INCAPACITATED`, `Exit Unlocked`, `Requires Keycards`) + `AutosaveStatusIndicator` pill.

---

## 29. Authentication

Sources: `/src/context/AuthContext.jsx`, `/src/context/authErrors.js`, `/src/context/useAuth.js`, `/src/components/auth/{AccountStatusBar,AuthModal}.jsx`.

- **Providers Supported**:
  1. **Email / Password** (Sign Up, Sign In, Password Reset email).
  2. **Google Sign-In** (Web uses `signInWithPopup` / fallback; **Android MUST use native Credential Manager / Google Sign-In SDK -> `GoogleAuthProvider.credential(idToken)`** — never popup/WebView OAuth!).
  3. **Anonymous Guest Play** (`signInAnonymously`).
- **Account Linking / Guest Upgrade (`AuthContext.jsx`)**:
  - Supports upgrading an anonymous guest account seamlessly via `linkWithCredential` (Email+Password or Google) **preserving the exact `uid`** so all existing `players/{uid}/saves/*` and `players/{uid}/settings/preferences` documents carry over untouched.
  - Handles `auth/credential-already-in-use` cleanly by guiding user rather than silently stranding data; sanitizes all Firebase Auth error codes cleanly in `authErrors.js`.
- **Persistence**: Uses Firebase persistent auth session so returning players remain signed in across reloads/app restarts.

---

## 30. Firebase architecture

Sources: `/src/services/firebase.js`, `/firebase.json`, `/.env.example`.

- **Spark Free Plan Discipline (Zero Paid Services)**:
  - Uses **ONLY** `Firebase Authentication` and `Cloud Firestore`.
  - **Forbidden**: Zero Firebase Storage, zero Cloud Functions, zero `onSnapshot()` realtime listeners, zero background polling, zero cross-document `get()` calls inside `firestore.rules` (avoids extra billed reads!).
- **Environment Configuration (`/.env.example`)**:
  - Web env vars: `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID`, `VITE_FIREBASE_MESSAGING_SENDER_ID`, `VITE_FIREBASE_APP_ID`, plus `VITE_DEV_ACCESS_CODE`.
  - **Android Parity**: Configure Android using `google-services.json` (and matching Firebase project ID / auth domain / app ID) so both platforms read/write the **exact same Firestore paths**:
    - `players/{uid}/saves/autosave`
    - `players/{uid}/saves/slot_1` .. `slot_5`
    - `players/{uid}/settings/preferences`
- **Resilience**: App initializes cleanly even when Firebase env vars are missing (`isFirebaseConfigured === false`), degrading gracefully to local play + localStorage settings with explicit status indicators.

---

## 31. Cloud save architecture and complete schemas

Sources: `/src/services/cloudSaveService.js`, `/src/game/engine/cloudSaveRestoration.js`, `/src/game/engine/autosaveController.js`, `/src/game/engine/unsavedProgress.js`, `/src/components/save/{SaveLoadView,AutosaveStatusIndicator}.jsx`.

### 31.1 Slot Architecture & Operational Rules
- **Firestore Path**: `players/{uid}/saves/{slotId}`.
- **Allowed Slots (`ALL_SLOT_IDS`)**:
  - `'autosave'` (`slotType: 'autosave'`, `slotNumber: null`): Written exclusively by `autosaveController.js` (`writeAutosave`). Cannot be deleted by user (`firestore.rules` permits delete on manual slots only!).
  - `'slot_1'` .. `'slot_5'` (`slotType: 'manual'`, `slotNumber: 1..5`): User-managed manual slots via `SaveLoadView.jsx` (Save, Overwrite, Rename, Load, Delete).
- **Autosave Policy (`autosaveController.js`)**:
  - Strictly gated by `gameplay.autosaveEnabled === true`, active standard campaign (`gameMode === 'standard'`), not inside elevator intro/extraction/victory/game-over/sandbox/errors.
  - Triggers on `LEVEL_TRANSITION` (deduplicated checkpoint keys) and `PERIODIC` (`MIN_PERIODIC_AUTOSAVE_INTERVAL_MS = 60_000 ms`, skipped if progress fingerprint `createGameplayProgressFingerprint()` is unchanged).
  - Re-verifies authenticated `uid` before and after every Firestore write; locks concurrent writes; classifies errors into retryable vs non-retryable without infinite retry loops.
- **Document Size & Limits**: Max `65,536` UTF-8 bytes (`MAX_SAVE_DOCUMENT_BYTES`), typical payload `1.5–4 KiB`. Forbidden keys (`maze`, `grid`, secrets/tokens, Three.js markers `isObject3D`, etc.) are actively stripped/rejected.

### 31.2 Complete Cloud Save Schema (`CLOUD_SAVE_SCHEMA_VERSION = 1`)

#### Root Save Document (Exactly 9 Required Keys)
| Field | Type | Constraints / Values |
|---|---|---|
| `schemaVersion` | `int` | Strictly `1` |
| `slotId` | `string` | `'autosave'` or `'slot_1'`..`'slot_5'` |
| `slotType` | `string` | `'autosave'` (if `'autosave'`) or `'manual'` (if `'slot_N'`) |
| `slotNumber` | `int \| null` | `null` for `'autosave'`, integer `1..5` matching `slotId` for manual |
| `slotName` | `string` | Non-empty trimmed string, length `1..64` chars |
| `createdAt` | `Timestamp` | Firestore `serverTimestamp()` on create; preserved immutable on update |
| `updatedAt` | `Timestamp` | Firestore `serverTimestamp()` on every create/update |
| `metadata` | `map` | Summary card metrics (`4..10` keys; synchronized with `gameState`) |
| `gameState` | `map` | Serialized run state (`36..40` allowed keys) |

#### `metadata` Map (4 Required, 10 Allowed Keys)
| Field | Type | Rule |
|---|---|---|
| `level` | `int` | Must equal `gameState.currentLevel` |
| `playtimeMs` | `int` | Must equal `gameState.playtimeMs` |
| `score` | `int` | `[0 .. 1,000,000,000,000]` |
| `health` | `int` | `[0 .. 100]` |
| `battery` | `int` | `[0 .. 100]` |
| `keysCollected` | `int` | Count collected |
| `totalKeys` | `int` | Total keycards |
| `shardsCollected` | `int` | Count shards collected |
| `totalShards` | `int` | Total shards in maze |
| `levelsCompleted` | `int` | Total levels completed |

#### `gameState` Map (All 40 Keys)
| Field | Type | Bounds / Default / Restoration Note |
|---|---|---|
| `gameMode` | `string` | Strictly `'standard'` (sandbox is NEVER cloud-saved) |
| `baseSeed` | `int` | `[1 .. 4294967295]` |
| `seed` | `int \| string` | `0..4294967295` or `1..128` char string |
| `currentLevel` | `int` | `>= 1` (`<= 1,000,000` in client sanitizer) |
| `levelsCompleted` | `int` | `>= 0` |
| `highestLevelReached` | `int` | `>= currentLevel` (`levelsCompleted + highestLevelReached <= 2,000,000`) |
| `objectivesEnabled` | `bool` | `true` or `false` |
| `playerPos` | `map` | Strictly 2 ints `{ row, col }` (`row >= 0, col >= 0, row + col <= 2000`; validated walkable on restore!) |
| `lastDirection` | `string` | `'up' \| 'down' \| 'left' \| 'right'` |
| `health` | `int` | `0 .. maxHealth` |
| `maxHealth` | `int` | `1 .. 10000` (default `100`) |
| `battery` | `int` | `0 .. maxBattery` |
| `maxBattery` | `int` | `1 .. 10000` (default `100`) |
| `flareAmmo` | `int` | `0 .. maxFlareAmmo` (default `3`) |
| `maxFlareAmmo` | `int` | `1 .. 3` |
| `chamberLoaded` | `bool` | Invariant: `chamberLoaded => flareAmmo > 0`; legacy missing migrates to `flareAmmo > 0` |
| `incapacitatedEnemies` | `list` | Max **`9`** entries in Firestore rules (`32` in config). Exact 4-key object per entry: `{ id: string(1..64), type: 'wraith'\|'phantom'\|'revenant', durationSec: 1..90, remainingSec: >0..durationSec }` |
| `damageTaken` | `int` | `>= 0` |
| `hitsTaken` | `int` | `>= 0` |
| `hasWon` | `bool` | `boolean` |
| `isGameOver` | `bool` | `boolean` |
| `remainingItemIds` | `list<string>` | Max `512` IDs (`1..128` chars each, non-whitespace) |
| `totalItems` | `int` | `>= 0` |
| `itemsCollected` | `int` | `>= 0` |
| `shardsCollected` | `int` | `>= 0` |
| `totalShards` | `int` | `>= shardsCollected` |
| `shardBonus` | `int` | `>= 0` |
| `nonShardCollectiblesCollected` | `int` | `>= 0` |
| `totalNonShardCollectibles` | `int` | `>= 0` |
| `collectibleBonus` | `int` | `>= 0` |
| `remainingKeycardIds` | `list<string>` | Max `512` IDs (`1..128` chars each, non-whitespace) |
| `totalKeys` | `int` | `>= 0` |
| `keysCollected` | `int` | `0 .. totalKeys` |
| `isExitLocked` | `bool` | `objectivesEnabled && keysCollected < totalKeys` |
| `inventory` | `map` | All 11 `INVENTORY_COLLECTIBLE_TYPES` (`0..9999` each, sum `<= 109989`) |
| `activeEffects` | `map` | All 7 keys (`echoRevealRemainingMs`, `phantomVeilRemainingMs`, `spectralCompassRemainingMs`, `wardingCharmsCount`, `timeFragmentRemainingMs`, `watchersEyeRemainingMs`, `spiritLanternRemainingMs`; sum `<= 25200000`) |
| `levelBaseCumulativeScore` | `int` | `>= 0` |
| `cumulativeScore` | `int` | `>= 0` |
| `completedLevelScores` | `map` | Up to `200` level entries (`{ level, score, stars, completionTimeMs, cumulativeScore }`) |
| `playtimeMs` | `int` | `>= 0` (`<= 3,153,600,000,000`) |

- **Discrepancy Note (`incapacitatedEnemies` Limit)**: `flareGunConfig.js` defines `MAX_SAVED_INCAPACITATED_ENEMIES = 32`, whereas `firestore.rules` explicitly enforces `enemies.size() <= 9` (lines 133–182) citing the earlier mechanics audit cap of 9! At high levels (Level 16+ where `8–24` enemies spawn), saving while more than 9 enemies are simultaneously incapacitated would fail Firestore rules unless capped to `<= 9` when serializing!

---

## 32. Firestore security rules

Source: `/firestore.rules` (702 lines, `rules_version = '2'`).

- **Default Deny**: `match /{document=**} { allow read, write: if false; }`.
- **Owner Isolation**: `isOwner(uid)` enforces `request.auth != null && request.auth.uid == uid`. Root `/players/{uid}` document itself forbids direct read/write (`allow read, write: if false;`), permitting access only to subcollections:
  1. `players/{uid}/saves/{slotId}`:
     - `get`, `list`: owner + valid slotId (`autosave` or `slot_1`..`slot_5`).
     - `create`, `update`: owner + valid slotId + full strict `isValidSaveDoc(slotId, isCreate)` validation (checks `schemaVersion == 1`, timestamps == `request.time`, immutable `createdAt` on update, exact `gameMode == 'standard'`, valid `playerPos`, valid counters, `isValidJoinedIds` regex check on remaining item/keycard IDs, strict 4-key `isValidEnemyList` <= 9 entries, strict 11-key `isValidInventory`, strict 7-key `isValidActiveEffects`, strict `isValidMetadata`).
     - `delete`: owner + `isManualSlotId(slotId)` (**`autosave` CANNOT be deleted**).
  2. `players/{uid}/settings/{docId}`:
     - `get`, `create`, `update`: owner + `docId == 'preferences'` + full `isValidSettingsDoc` validation (`schemaVersion == 2`, 7 root keys, `audio.size() == 8`, `controls.size() == 6`, `keyBindings.size() == 14` lowercase non-whitespace regex + reserved token blocklist rejecting `c`, `escape`, modifier/browser/system keys, `graphics.size() == 5`, `gameplay.size() == 9` enforcing `fieldOfView % 5 == 0` in `[55..85]`).
     - `list`, `delete`: **explicitly denied (`if false`)**.
- **Android Requirement**: Android writes MUST conform strictly to every key count, type (`int` vs `float`, `bool`, `timestamp`), enum value, and range in `/firestore.rules` — never modify `firestore.rules` to accommodate client shortcuts.

---

## 33. Settings and persistent preferences

Sources: `/src/components/settings/{settingsConfig,useSettingsViewController,SettingsView}.js(x)`, `/src/utils/persistence.js`, `/src/services/cloudSettingsService.js`, `/src/hooks/useCloudSettingsSync.js`, `/src/game/three/threeConfig.js`.

- **Cloud Path**: `players/{uid}/settings/preferences` (`schemaVersion = 2`, max `16,384` bytes).
- **Local Storage Keys (`persistence.js`)**: `the-abyss:settings:v1` (unified v2 settings object), `the-abyss:settings-meta:v1`, plus legacy migration from `maze-escape:settings:v1` / `the-abyss:preferences:v1` / `maze-escape:preferences:v1`.

### 33.1 Complete Settings v2 Catalog (32 Sub-Fields Across 4 Groups)

1. **`audio` (8 fields — 100% shared Web & Android)**:
   - `master`: `0.0..1.0` float (UI slider `0–100%` step `5%`, default `0.85`)
   - `ambience`: `0.0..1.0` float (default `0.55`)
   - `effects`: `0.0..1.0` float (default `0.85`)
   - `music`: `0.0..1.0` float (default `0.60`)
   - `muted`: `bool` (default `false`)
   - `spatialAudio`: `bool` (default `true`)
   - `footstepEchoes`: `bool` (default `true`)
   - `subtitles`: `bool` (default `false`)
2. **`controls` (6 top fields — `invertY` & `touch*` shared, `keyBindings` preserves all 14 keys untouched)**:
   - `mouseSensitivity`: `0.0005..0.01` float (UI slider `40%..250%` step `10%`, default `0.0022`) — *Desktop-primary; preserve on Android!*
   - `touchLookSensitivity`: `0.5..5.0` float (default `1.8`) — *Active on Android!*
   - `invertY`: `bool` (default `false`) — *Shared*
   - `touchControls`: `'auto' | 'always' | 'off'` (default `'auto'`) — *Active on Android!*
   - `touchHaptics`: `bool` (default `true`; drives `src/utils/haptics.js` -> `VibrationEffect` on Android) — *Active on Android!*
   - `keyBindings`: 14 keys (`moveForward: 'w'`, `moveBackward: 's'`, `moveLeft: 'a'`, `moveRight: 'd'`, `sprint: 'shift'`, `flashlight: 'l'`, `wayfinder: 'h'`, `reloadFlare: 'r'`, `phantomVeil: 'q'`, `timeFragment: 't'`, `watchersEye: 'f'`, `echoPulse: 'e'`, `cycleCameraDistance: 'v'`, `pause: 'p'`) — *Desktop keyboard; **Android MUST preserve existing object intact** when updating settings in Firestore so desktop bindings are never wiped!*
3. **`graphics` (5 fields — 100% shared Web & Android)**:
   - `qualityPreset`: `'performance' | 'balanced' | 'high'` (default `'high'`; controls resolution scale `1.0x/1.5x/2.0x` on web / texture size `64..512`, anisotropy `1..8`, particles `36/72/110`, max enemy lights `0/1/2`, deterioration density `0.58/0.82/1.0`)
   - `antialias`: `bool` (default `true`)
   - `volumetricFog`: `bool` (default `true`)
   - `particlesEnabled`: `bool` (default `true`)
   - `highContrast`: `bool` (default `false`; edge outlines `highContrastOutlines.js`)
4. **`gameplay` (9 fields — 100% shared Web & Android)**:
   - `cameraMode`: `'first-person' | 'third-person'` (default `'first-person'`)
   - `thirdPersonCameraMode`: `'character-follow' | 'free-look'` (default `'character-follow'`)
   - `fieldOfView`: `int` `55..85` step `5` (default `65`)
   - `cameraShake`: `bool` (default `true`)
   - `scareIntensity`: `'off' | 'low' | 'medium' | 'high'` (default `'medium'`)
   - `visualScaresEnabled`: `bool` (default `true`)
   - `reducedMotion`: `bool` (default `false` or OS `prefers-reduced-motion`)
   - `wayfinderGuide`: `bool` (default `true`)
   - `autosaveEnabled`: `bool` (default `true`)

- **Settings Discrepancy Note (`touchLookSensitivity`, `touchControls`, `touchHaptics` UI)**: All 3 touch fields exist in `persistence.js`, `cloudSettingsService.js`, and `firestore.rules`, **AND** are currently hidden/omitted from desktop `SETTINGS_SCHEMA` in `settingsConfig.js` because web blocks touch devices; Android Settings UI MUST expose sliders/toggles for `touchLookSensitivity`, `touchControls`, and `touchHaptics` while keeping `mouseSensitivity` and `keyBindings` preserved intact!

---

## 34. Restart, retry, replay, and restore behavior

Sources: `/src/game/engine/gameReducer.js`, `/src/game/engine/cloudSaveRestoration.js`, `/src/game/engine/unsavedProgress.js`, `/src/App.jsx`.

| Entry / Action Path | Level & Seed | Health & Battery | Flare Ammo & Chamber | Inventory & Effects | Collectibles / Enemies / Hazards | Score & Progression | Elevator Intro? |
|---|---|---|---|---|---|---|---|
| **New Game** (`NEW_GAME`) | `Level 1`, fresh crypto `baseSeed` (`100000..999999`) | Reset `100/100` | Reset `3/3`, `chamberLoaded=true` | Cleared | Generated fresh for Level 1 | `0`, `levelsCompleted=0`, `highestLevel=1` | Yes (descent intro) |
| **Game Over -> Try Again** (`REPLAY_LEVEL`) | Same `currentLevel` & same `seed` | Reset `100/100` | Reset `3/3`, `chamberLoaded=true` | Cleared | Rebuilt fresh from `state.maze` (respawns all items/enemies/hazards) | Reverts `cumulativeScore` to `levelBaseCumulativeScore` | Yes (`MazeViewport3D` remounts/resets runId) |
| **Pause -> Restart Level** (`REPLAY_LEVEL`) | Same `currentLevel` & same `seed` | Reset `100/100` | Reset `3/3`, `chamberLoaded=true` | Cleared | Rebuilt fresh from `state.maze` | Reverts `cumulativeScore` to `levelBaseCumulativeScore` | Yes |
| **Victory -> Replay Level** (`REPLAY_LEVEL`) | Same `currentLevel` & same `seed` | Reset `100/100` | Reset `3/3`, `chamberLoaded=true` | Cleared | Rebuilt fresh from `state.maze` | Removes `completedLevelScores[L]`, decrements `levelsCompleted` by 1, reverts score to `levelBaseCumulativeScore` | Yes |
| **Victory -> Next Level** (`ADVANCE_LEVEL`) | `L -> L+1`, derived `getLevelSeed(L+1, baseSeed)` | Reset `100/100` | **Replenished** `3/3`, `chamberLoaded=true` | Cleared | Fresh maze generated for `L+1` | Carries forward `cumulativeScore` as new `levelBaseCumulativeScore` | Yes (`elevatorLevelTransition.js`) |
| **Sandbox -> Restart Same Seed** (`START_SANDBOX`) | `Level 1`, sandbox config & seed | Reset `100/100` | Custom / default `3/3` | Cleared | Rebuilt from sandbox payload | Isolated (`gameMode = 'sandbox'`) | Optional / Sandbox arrival |
| **Load Cloud Save / Continue** (`RESTORE_CLOUD_SAVE`) | Saved `currentLevel`, `baseSeed`, `seed`, `objectivesEnabled` | **Restored** exact saved values | **Restored** exact `flareAmmo`, `maxFlareAmmo`, `chamberLoaded` | **Restored** exact `inventory` & `activeEffects` | Regenerates maze from seed, filters items/keycards to saved `remainingItemIds` / `remainingKeycardIds`, restores saved `incapacitatedEnemies` timers; hazards spawn fresh in default state (`NON_RESTORABLE`) | **Restored** exact `cumulativeScore`, `completedLevelScores`, `playtimeMs`, `playerPos` | Skipped / places player directly at saved `(row, col)` facing `lastDirection` |

---

## 35. Assets and resources

| Asset / Resource | Path / Module | Type | Reuse Strategy on Android |
|---|---|---|---|
| Start Screen Artwork | `/src/assets/images/start_screen_background_1795627907701.jpg` (`866 KB`) | Raster JPEG | Copy directly into `app/src/main/res/drawable-nodpi/` or Compose `painterResource` |
| App Favicon | `/public/favicon.svg` (`383 B`) | Vector SVG | Convert to Android Adaptive Launcher Icon (`ic_launcher`) |
| Google Fonts | `/index.html` (`Inter`, `JetBrains Mono`, `Space Grotesk`) | Web Fonts | Bundle `.ttf`/`.otf` in `app/src/main/res/font/` (never rely on runtime web fetch!) |
| Concrete / Vault / Graffiti / Prop Textures | `mazeSurfaceTextures.js`, `playerTextures.js`, `buildEnvironmentalProps.js` | **100% Procedural RGBA pixel generators** | Port exact procedural `Uint8Array` noise/crack/atlas generators to Android `Bitmap` / `GLES30.glTexImage2D` or cache generated textures at level load |
| 3D Character, Enemy, Weapon & Prop Models | `wraithGeometry.js`, `phantomGeometry.js`, `revenantGeometry.js`, `playerGeometry.js`, `buildFlareGun.js`, `buildHidingSpots.js`, `buildHazards.js`, `buildCollectibles.js`, `buildElevators.js` | **100% Procedural vertex/index buffers** (zero `.glb`/`.gltf` files) | Port parametric builders to native OpenGL/Vulkan VAOs/VBOs OR bake offline `.glb` exports from exact procedural dimensions for Filament/Sceneform |
| Custom GLSL Shader | `shaftDepthShader.js` (`elevator-shaft-depth-v3`) | `onBeforeCompile` shader hook | Translate vertical world-Y fog/void fade directly into Android fragment shader (`y: 4.15m -> 22.0/24.8m` fade to `0x030508`) |
| Sound Effects & Music | `audioSynthesis.js`, `HorrorAudioEngine.js`, `playerVocalSystem.js`, `StartScreenAmbienceController.js`, `PauseMenuAmbienceController.js` | **100% Procedural Web Audio synthesis** | Implement native C++ DSP synth engine via Google **Oboe** (oscillators, biquads, noise buffers, 3-band/delay reverb, compressor, wall occlusion LPF) OR pre-bake deterministic WAVs only if DSP parity is infeasible (`Oboe` strongly preferred) |

---

## 36. Performance and optimization

Sources: `/src/game/three/geometryOptimization.js`, `spatialChunking.js`, `sharedResources.js`, `mazeSurfaceTextures.js`, `MazeSceneEngine.js`, `vite.config.js`.

- **Hidden Face Culling & Geometry Merging (`geometryOptimization.js`)**: `buildMergedBoxesWithCulling` removes internal/hidden box faces via 6-bit mask (`FACE_TOP..FACE_NEG_X`) and merges static maze walls/floors/ceilings into batched `BufferGeometry` with `Uint16Array`/`Uint32Array` indices, reducing draw calls by orders of magnitude.
- **Spatial Chunking (`spatialChunking.js`)**:
  - Mazes `<= 13×13` remain unchunked (`1` chunk).
  - Larger mazes partition into chunks of `maxChunkCells = 9` (up to `6×6 = 36` chunks at `51×51`) for frustum culling (`shouldChunkLayer`).
- **Texture & Light Quality Scaling (`TEXTURE_QUALITY_PRESETS`, `GRAPHICS_QUALITY_PRESETS`)**:
  - `performance`: `1.0x` DPR, albedo `128px`, data `64px`, anisotropy `1`, particles `36`, maxEnemyLights `0`, no overhead SpotLight shadows.
  - `balanced`: `1.5x` DPR, albedo `256px`, data `128px`, anisotropy `4`, particles `72`, maxEnemyLights `1`, no overhead SpotLight shadows.
  - `high`: `2.0x` DPR, albedo `512px`, data `256px`, anisotropy `8`, particles `110`, maxEnemyLights `2`, `1` cached overhead SpotLight shadow.
- **Zero-Allocation Hot Paths**: Scratch math vectors/quaternions/matrices (`_scratchVecA`, etc.), pre-allocated particle `InstancedMesh` pools (24 furniture/collectible particles), pooled flare lights (`2`), pooled light bounce `PointLight`s (`4`).
- **Deterministic Teardown (`sharedResources.js`)**: Registry tracks shared geometries/materials/textures (`markSharedResource`) so scene rebuilds never leak GPU memory while keeping pooled resources alive until explicit clear.

---

## 37. Desktop-specific functionality

Must be **omitted, gated, or replaced cleanly** on Android:
1. **`TouchUnsupportedScreen.jsx` & `deviceSupport.js`**: Desktop web actively blocks touch devices; Android IS the touch platform and must never ship this lockout screen.
2. **Pointer Lock & Drag-Click Disambiguation (`viewportPointerCapture.js`)**: Browser-only (`requestPointerLock`, `lostpointercapture`, first-click-locks-without-firing); replace with Android multi-touch input handler.
3. **Mouse Wheel Weapon Switching (`handleWheel`)**: Replace with dedicated HUD weapon swap button / swipe pill.
4. **Right-Click Suppression (`contextmenu`)**: Browser-specific; omit on Android.
5. **Custom 14-Key Rebinding UI (`SettingsView` keybind table) & Keyboard Shortcuts (`W/A/S/D`, `C`, `L`, `H`, `R`, `Q`, `T`, `F`, `E`, `V`, `P`)**: Do not display desktop keyboard rebinding table on Android touchscreen UI (keep `keyBindings` intact in Firestore JSON!). Physical Bluetooth keyboard support can optionally read `keyBindings` silently later.
6. **Fullscreen Browser API (`fullscreenController.js`)**: Replace with Android `WindowInsetsControllerCompat` immersive sticky full-screen (`BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE`) + edge-to-edge cutout handling.
7. **Desktop Developer Sandbox UI (`DeveloperSandboxView.jsx`, `ManualGridEditorModal.jsx`)**: Exclude from player-facing Android builds.
8. **Popup OAuth (`signInWithPopup`)**: Cannot run natively; use Android Credential Manager + Google ID Token credential linking.

---

## 38. Android porting requirements

| Category | Web Mechanism | Required Android Parity Implementation |
|---|---|---|
| **Orientation & Display** | Responsive desktop CSS (`max-height`/`max-width` media queries) | Lock gameplay Activity cleanly to **Landscape** (`sensorLandscape`) with immersive system bars & display-cutout safe margins |
| **Rendering Engine** | Three.js `WebGLRenderer` | **OpenGL ES 3.0+** (or **Google Filament** PBR) using identical right-handed Y-up coordinate space (`CELL_SIZE=4`, `WALL_HEIGHT=3`), vertex/fragment shaft fog fade, `computeDistanceAttenuation`, and hardware MSAA / `qualityPreset` resolution scaling (`0.75x / 1.0x` native DPR scaled carefully for mobile GPUs) |
| **Movement Control** | `W/A/S/D` + `Shift` | Left-side floating/fixed virtual analog joystick; radial outer ring (`magnitude > 0.85`) or dedicated sprint toggle triggers Sprint |
| **Camera Look** | Pointer Lock `mousemove` / drag | Right-side full touch-drag surface scaled cleanly by `controls.touchLookSensitivity` (`0.5..5.0`, default `1.8`) and `controls.invertY` |
| **Actions & Combat** | LMB Interact/Fire, RMB Aim, `R` Reload, `L` Light, `H` Wayfinder, `1/2`/Wheel Weapon, `C` Camera, `V` TP Dist | Dynamic on-screen controls: contextual **Interact** button (only illuminated when prompt active), **Swap Weapon**, **Reload** (`R`), **Aim** (hold or toggle), **Fire Flare** (right thumb button), **Flashlight**, **Wayfinder**, **Camera (`1P/3P`)** + **TP Distance cycle**, **4 Artifact quick buttons** (`Veil`, `Time`, `Eye`, `Pulse` with live stack count & cooldown radial), and **Pause** |
| **System Back Button** | `Escape` key closes modals -> Pause | Jetpack `BackHandler`: dismisses open modal -> returns from Settings/SaveLoad -> pauses gameplay / shows Resume/Exit confirm |
| **Haptics** | `src/utils/haptics.js` (stub/web vibrate) | Android `VibratorManager` / `HapticFeedbackConstants` gated by `controls.touchHaptics` (damage hits, flare fire, locker slam, hazard trigger, pickup) |
| **Audio Engine** | Web Audio API (`sharedAudioContext` + `HorrorAudioEngine`) | Native C++ **Oboe** low-latency synth engine matching mixer buses (`master`, `ambience`, `effects`, `music`), compressor, distance attenuation, DDA wall occlusion LPF (`1800 / 1.75^(walls-1)` Hz), & lifecycle pause on `onPause()` / `AudioManager.OnAudioFocusChangeListener` |
| **Game Simulation Core** | JS ES Modules in `generation/`, `mechanics/`, `world/` | Direct 1:1 **Kotlin** port preserving `Mulberry32`, 32-bit `FNV-1a` (`hashSeed` with unsigned overflow math `UInt`), exact PRNG call order so identical `{baseSeed, level}` produces **bit-identical mazes, keycards, enemies, and collectibles** across Web & Android! |
| **Lifecycle** | `visibilitychange` / `blur` | `onPause()` / `ON_STOP` MUST pause `GLSurfaceView`/render loop, freeze game timer (`playtimeMs`), mute audio seamlessly (`PauseMenuAmbience`), show Pause screen if in active level, and trigger safe autosave only if idle/safe |
| **Firebase** | `firebase` Web SDK v13 | `firebase-auth-ktx` + `firebase-firestore-ktx` targeting identical project, Auth UIDs, `saves/{slotId}` v1 schema, and `settings/preferences` v2 schema |

---

## 39. Complete cross-platform parity matrix

| System | Web Implementation | Android Parity Requirement | Exact Source Files | Exact Constants / Data | Verification Status |
|---|---|---|---|---|---|
| Game Initialization | React mount -> Touch gate -> `StartScreen` (never auto-plays) | Launch -> splash -> `StartScreen`; never auto-start gameplay | `App.jsx`, `StartScreen.jsx` | Default Level 1, `INITIAL_BASE_SEED = 409217` | Verified |
| Main Menu | `StartScreen` + `AccountStatusBar` + `StartScreenAmbienceController` | Portrait/Landscape compose menu over `start_screen_background` + Oboe ambience drone | `StartScreen.jsx`, `StartScreenAmbienceController.js` | `BASE_START_AMBIENCE_GAIN = 0.78`, `fadeOut = 2.2s` | Verified |
| Level Progression | Hidden unbounded levels `1..Inf`; dim `13..51`; braid `0..0.34` | Identical level math, schedules & formulas | `levelProgression.js`, `mazeConfig.js` | `dimExp = 0.75`, `maxDim = 51`, `maxBraid = 0.34` | Verified |
| Maze Generation | Iterative backtracker DFS + dead-end braiding + safe coexistence | Identical DFS traversal order & coexistence checks | `mazeGenerator.js`, `placementCoexistence.js` | `CELL_SIZE = 4`, `WALL_HEIGHT = 3`, odd `5..51` | Verified |
| Seed Determinism | `Mulberry32` + 32-bit `FNV-1a` + isolated PRNG streams per subsystem | Unsigned 32-bit `UInt` Mulberry32 & exact string stream keys | `rng.js`, `levelProgression.js` | `0x811c9dc5`, `0x01000193`, `level:N:base:B` | Verified |
| Player Controller | Continuous XZ velocity, sprint, grid+OBB sliding (`R=0.75m`) | Identical `PLAYER_RADIUS=0.75m`, `1.80m` capsule, 1:1 speeds & surge slows | `MazeSceneEngine.js`, `gridCollision.js`, `propCollision.js` | `PLAYER_RADIUS = 0.75`, `0.62x` water surge (`1.8s`); base walk/sprint speeds `NOT VERIFIED` | Partial |
| Player Animations | Procedural 16-pivot rig, FP flare rig, climb/clear/crawl poses | Replicate pose curves & `evaluateFlareReloadTimeline` timing | `buildPlayer.js`, `PlayerAnimator.js`, `FirstPersonWeaponRig.js` | `1.65s` reload, `0.45s` cooldown, 7 reload phases | Verified |
| Camera | 1P + 3P (`character-follow` / `free-look`), FOV `55..85°`, `V` distance, wall push-in | Same FOV formula (`resolveAspectAwareVerticalFov`), TP distances & hiding camera bounds | `CameraRig.js`, `threeConfig.js`, `hidingConfig.js` | `DEFAULT_FOV = 65°`, TP distances `2.4 / 4.2 / 6.2 m` | Verified |
| Input / Touch | Desktop W/A/S/D + Pointer Lock + LMB/RMB chord; touch blocked | Native multi-touch joystick + drag look + contextual action buttons | `viewportPointerCapture.js`, `useContinuousInput.js`, `deviceSupport.js` | `touchLookSensitivity 0.5..5.0` (def `1.8`), `touchControls` | Verified |
| Enemy AI | 7-state FSM + Time Fragment/Echo Pulse/Watcher's Eye/Veil hooks | Same FSM, `findCollisionAwarePath`, vision cones, hearing & delay | `EnemyAgent.js`, `EnemyManager.js`, `pathfinder.js` | `VERTICAL_AWARENESS_THRESHOLD = 1.15m`, `ECHO_PULSE_STUN = 2.0s` | Verified |
| Wraith | Balanced floater; high chase `5.15 m/s`; cyan->red | Exact stats, `1.25x` level scale, `25 HP` hit, `90->25s` incap | `enemyPlacement.js`, `buildEnemy.js`, `wraithGeometry.js` | `R=0.55m`, `vis=13.5m`, `hear=11/4.5m`, `dmg=25` | Verified |
| Phantom | Fast/acute listener; `140°` FOV, `15.5m` sprint hearing, teal->red | Exact stats, `1.30x` level scale, `20 HP` hit, `90->25s` incap | `enemyPlacement.js`, `buildEnemy.js`, `phantomGeometry.js` | `R=0.50m`, `vis=12.5m`, `hear=15.5/7.8m`, `dmg=20` | Verified |
| Revenant | Heavy tank unlocked Level 11+; long `2.05m` reach, half stun duration | Exact stats, `1.20x` level scale, `40 HP` hit, `45->12s` incap | `enemyPlacement.js`, `buildEnemy.js`, `revenantGeometry.js` | `R=0.64m`, `vis=10.5m`, `hear=8.5/3.5m`, `dmg=40` | Verified |
| Hiding Spots | 8 types (4/level, >=2 each); timers, concealment, flashlight exposure | Identical 8 configs, pit/elevated Y-offsets, forced eject & sound ranges | `hidingConfig.js`, `HidingSpotManager.js`, 8 controllers | `maxDuration 18..26s`, concealment `0.89..1.00`, trigger `2.25..2.45m` | Verified |
| Hazards | 10 types (2..10/level); 8 one-shot collapse + 2 continuous DOT + clear/repair | Identical warning/active windows, damage, OBB/surge shapes & repair steps | `hazardTypes.js`, `HazardAgent.js`, `hazardProximity.js`, 10 controllers | Dmg `30–40 HP`, warning `0.9–1.5s`, sound `9.5–13m` | Verified |
| Collectibles | 4 perm + 4/8 optional + scarce flare ammo; swept 3D capsule CCD | Identical CCD capsule test, magnet pull, reject on full HP/bat/ammo | `collectiblesConfig.js`, `CollectibleManager.js`, `collectiblePickup.js` | Magnet `6m @ 6.5m/s`, durations `2–8s`, key `2–6` | Verified |
| Weapons | Single-shot break-action Flare Gun (`3` cap, `0.70` reload commit) | Exact projectile gravity `2.6`, speed `24 m/s`, hitboxes & 7-phase reload | `flareGunConfig.js`, `flareProjectilePhysics.js`, `FirstPersonWeaponRig.js` | `STARTING=3`, `COOLDOWN=0.45s`, `RELOAD=1.65s` | Verified |
| Inventory | Strict 11-key `inventory` + 7-key `activeEffects`; flare ammo separate | Identical 11 inventory & 7 effect keys; HUD quick-use slots | `collectiblesConfig.js`, `gameReducer.js` | `wardingCharmsCount`, `*RemainingMs` (`<=3.6M ms`) | Verified |
| Environment | Pooled culled slabs, `3.6m` ceiling, props (`EnvironmentalFurnitureController`) | Same dimensions, chunking (`<=13` single chunk, `>13` by `9`), shaft shader | `buildMazeMeshes.js`, `buildMazeCeiling.js`, `shaftDepthShader.js`, `EnvironmentalFurnitureController.js` | `ELEVATOR_DECK_TOP_Y=0.06`, soffit `3.6m`, `MAX_PARTICLES=24` | Verified |
| Lighting | Flashlight + `4` bounce `PointLight` + `1` shadow `SpotLight` + outage cycle | Same light budgets per preset & `CEILING_POWER_OUTAGE_CONFIG` cycle | `buildCeilingLights.js`, `buildEnvironment.js`, `MazeSceneEngine.js` | Grace `22–32s`, cooldown `42–65s`, outage `5–6s`, `3` designs | Verified |
| Audio | 100% procedural Web Audio synth + 4-bus mixer + wall occlusion LPF | Oboe procedural DSP matching gains, limits, rain/thunder & `45^walls` LPF | `HorrorAudioEngine.js`, `audioSynthesis.js`, `sharedAudioContext.js` | `maxActiveEnemyCues=6`, hum max `12.5m`, rain duck `2.6s` | Verified |
| Horror Systems | `HorrorDirector` (6 event types, intensity `off..high`, dynamic tension) | Exact tension formula, cooldowns, non-positional warning, LOS silhouettes | `HorrorDirector.js`, `threeConfig.js` | Blackout `>=12s`, scripted 3-beat `3.4s`, max dist `14.5m` | Verified |
| Objectives | `Resonance Keycard` lock (`isExitLocked`) + `H` Wayfinder BFS trail | Identical unlock behavior, locked gate sound/banner & Wayfinder toggle | `keycardPlacement.js`, `wayfinder.js` | `+300 pts`/key, L1–4 `2` keys .. L50+ `5–6` keys | Verified |
| Scoring | Progressive multipliers (`<=12x`), dynamic Par Time, 0–3 Stars, live sync | Bit-identical score breakdown & `resolveAuthoritativeHudScore` sync | `scoring.js` | Base `1500`, Time `1400`, Health `700`, Shard `125`, Coll `100` | Verified |
| HUD | Minimap `154×124`, vitals, ammo, active buffs, subtitles, crosshair/prompt | Landscape responsive Compose HUD with safe insets + subtitles (`900ms` dedupe) | `MazeViewport3D.jsx`, `Minimap3D.jsx`, `CenterCrosshair.jsx`, `AudioSubtitlesOverlay.jsx` | Minimap `154×124` desktop (`106×84` compact), `900ms` dedupe | Verified |
| Pause / Resume | Full-page `PauseScreen` + `PauseMenuAmbienceController` + unsaved warning | Full-screen Compose overlay triggered by Pause button or Android Back | `PauseScreen.jsx`, `PauseMenuAmbienceController.js`, `unsavedProgress.js` | `BASE_PAUSE_AMBIENCE_GAIN = 0.80` | Verified |
| Game Over | Summary (`buildGameOverSummary`), Try Again (`REPLAY_LEVEL`), Load, Menu | Same summary & `REPLAY_LEVEL` preserving baseScore / resetting level | `scoring.js`, `gameReducer.js` | Reverts score to `levelBaseCumulativeScore` | Verified |
| Victory / Replay | Extraction cutscene (`2.35s` rise) -> `VictoryModal` -> Next/Replay/Menu | Same 8-phase cabin departure + `VictoryModal` actions | `ElevatorExtractionSequence.js`, `VictoryModal.jsx` | `departureHeight=12.2m`, `DOORS_CLOSING=0.76s` | Verified |
| Authentication | Email/Pass, Google popup, Anonymous Guest + `linkWithCredential` | Native Firebase Auth Android + Google Credential Manager linking | `AuthContext.jsx`, `AuthModal.jsx`, `authErrors.js` | Preserves `uid` on guest upgrade | Verified |
| Cloud Saves | 1 `autosave` + 5 manual slots (`v1` schema, `60s` periodic + transitions) | Exact Firestore `v1` schema; cap `incapacitatedEnemies <= 9` on serialize! | `cloudSaveService.js`, `autosaveController.js`, `cloudSaveRestoration.js` | Max `65,536` bytes, `maxEnemies = 9` rule limit | Verified |
| Settings | `v2` schema (8+6+5+9 = 28 leaf items + 14 keybinds), cloud sync | Same `v2` schema; expose `touch*` in UI; **preserve `keyBindings` intact!** | `settingsConfig.js`, `persistence.js`, `cloudSettingsService.js` | `schemaVersion = 2`, FOV `55..85` step `5` | Verified |
| Guest Upgrade | `linkWithCredential` preserves `uid`, saves & settings seamlessly | Use `FirebaseAuth.currentUser.linkWithCredential` natively | `AuthContext.jsx` | Existing UID retained cleanly | Verified |
| Performance | Culled merged geo, chunking `9×9`, quality presets, zero-alloc loops | Same chunking/LOD presets + Android thermal/frame pacing tuning | `geometryOptimization.js`, `spatialChunking.js`, `threeConfig.js` | Presets: `performance / balanced / high` | Verified |

---

## 40. Known bugs and technical risks

1. **HIGH — Firestore `incapacitatedEnemies` Rule Limit (`9`) vs Runtime Spawner Cap (`24`) & Client Constant (`32`)**:
   - `levelProgression.js` spawns up to `10–24` enemies from Level 16+, `flareGunConfig.js` defines `MAX_SAVED_INCAPACITATED_ENEMIES = 32`, yet `/firestore.rules` (line 136) **strictly rejects any save document where `incapacitatedEnemies.size() > 9`**. Saving with >9 downed enemies fails with `permission-denied` unless client truncates/sorts top-9 highest remaining duration before writing.
2. **MEDIUM — Stale Default Keybind Documentation Inside Source Comments / Legacy Strings**:
   - `threeConfig.js` establishes canonical defaults (`flashlight: 'l'`, `wayfinder: 'h'`, `cycleCameraDistance: 'v'`, `pause: 'p'`, `watchersEye: 'f'`), whereas some secondary UI/docs or player expectations confuse `F` (legacy interact vs current Watcher's Eye) or `V`/`H`. Keep `threeConfig.js` as single source of truth.
3. **MEDIUM — Procedural JS Texture/Mesh Memory & Startup Spike on Mobile (`51×51`)**:
   - On desktop, building `51×51` geometry takes `~1.3s` (`mazeConfig.js` comment), and procedural `DataTexture` atlases generate synchronously on main thread. On mid-range Android SoCs, synchronous generation at `high` (`512px`) risks ANRs if not pushed onto `Dispatchers.Default` background threads cleanly before uploading to GL!
4. **MEDIUM — 100% Procedural Audio Parity**:
   - Replicating exact acoustic timbres of 50+ synthesized Web Audio cues (`audioSynthesis.js`) on Android requires careful C++ DSP implementation (`Oboe`) or deterministic synthesis; slight envelope/filter differences alter horror atmosphere noticeably.
5. **LOW — `MazeSceneEngine.js` Monolith (`>10,900` lines)**:
   - Much core player physics (`walkSpeed`, `sprintSpeed`, battery drain) resides inside `MazeSceneEngine.js` intertwined with Three.js scene mutations rather than `/src/game/mechanics/`. Android should extract those constants cleanly into Kotlin simulation modules.

---

## 41. Decisions and features that must not regress

1. **No Difficulty Selector**: Hidden infinite progressive scaling starting at `Level 1` (`13×13`, `braid = 0.0`).
2. **Canonical Roster**: Strictly 3 enemies (`Wraith`, `Phantom`, `Revenant`), 8 hiding types, 10 hazards, 12 collectibles + `Resonance Keycard`.
3. **Desktop-Only Web / Touch-Only Android Split**: Do not remove `TouchUnsupportedScreen` from Web; do not copy `TouchUnsupportedScreen` into Android.
4. **No Auto-Start After Reload / Launch**: Always show `StartScreen` until player chooses New Game / Continue / Load.
5. **Full-Page `PauseScreen`**: Keep pause as full-screen modal pause menu (not transparent mini overlay), cleanly silencing gameplay audio and starting Pause Ambience.
6. **No Reintroduction of Removed `F`-Key Environmental Interaction**: Hiding and hazards interact strictly via pointer/context Interact, never `F` (`F` is exclusively `Watcher's Eye`).
7. **Firebase Spark-Only Compatibility**: Zero Storage, zero Cloud Functions, zero `onSnapshot` listeners; strict conformity with `firestore.rules` (`save v1`, `settings v2`); never strip `controls.keyBindings` on Android writes.
8. **Chambered Break-Action Flare Gun Rules**: `max = 3`, `chamberLoaded` invariant (`chamberLoaded => ammo > 0`), `0.70` reload commit threshold, progressive incapacitation scaling (`Revenant` halved).

---

## 42. Exact constants and formulas reference

| Constant / Formula | Exact Value / Expression | Source File & Symbol |
|---|---|---|
| Cell Size / Wall Height / Player Radius | `CELL_SIZE = 4`, `WALL_HEIGHT = 3`, `PLAYER_RADIUS = 0.75` | `worldCoords.js` |
| Player Capsule Height (Collectible CCD) | `PLAYER_CAPSULE_HEIGHT = 1.80` | `collectiblePickup.js` |
| Initial Level / Base Seed | `DEFAULT_INITIAL_LEVEL = 1`, `INITIAL_BASE_SEED = 409217` | `levelProgression.js` |
| Seed Derivation | `L=1 -> baseSeed`; `L>1 -> hashSeed("level:" + L + ":base:" + baseSeed)` | `levelProgression.js:getLevelSeed` |
| Maze Dimension Formula | `min(51, 13 + 2 * floor((level - 1)^0.75))` (odd `[5..51]`) | `levelProgression.js:calculateMazeDimensionsForLevel` |
| Braid Factor Formula | `0.34 * ((level - 1) / ((level - 1) + 18))` rounded to `1e-4` | `levelProgression.js:calculateBraidFactorForLevel` |
| PRNG | `FNV-1a` (`0x811c9dc5`, `* 0x01000193`) + `Mulberry32` | `utils/rng.js` |
| Camera FOV Range & Default | `min 55°`, `max 85°`, `step 5°`, `default 65°`, `MAX_ADAPTIVE_VERTICAL_FOV = 95°` | `threeConfig.js` |
| TP Camera Distances | `close = 2.4 m`, `medium = 4.2 m` (default), `far = 6.2 m` | `threeConfig.js` |
| Flare Gun Capacity & Timing | `START = 3`, `MAX = 3`, `PICKUP = +2`, `COOLDOWN = 0.45s`, `DRAW = 0.28s`, `HOLSTER = 0.22s`, `RELOAD = 1.65s`, `COMMIT = 0.70` | `flareGunConfig.js` |
| Flare Ballistics & Hitbox | `speed = 24.0 m/s`, `gravity = 2.6 m/s²`, `radius = 0.08 m`, `maxLife = 1.85s`, `maxDist = 32.0m`, `H = {2.08, 1.88, 2.12}`, `R = max(0.44, r * 0.96)` | `flareGunConfig.js` |
| Incapacitation Duration Bounds | `Wraith/Phantom: 90s..25s`, `Revenant: 45s..12s` (L1..L30+) | `flareGunConfig.js:resolveEnemyIncapacitationDuration` |
| Echo Pulse / Time Fragment / Watcher's Eye | Echo stun `2.0s` (`6 tiles / 24m`), Time slow `0.5x` for `5s` (`8 tiles / 32m`), Eye `6s` (`10 tiles / 40m`), Veil `4s`, Lantern `8s` (`8 tiles`), Compass `6s` (`6m @ 6.5m/s`) | `EnemyAgent.js`, `collectiblesConfig.js`, `CollectibleManager.js` |
| Vertical Awareness Threshold | `VERTICAL_AWARENESS_THRESHOLD = 1.15 m` | `EnemyAgent.js` |
| Enemy Progression Max Scale | `speed {1.25, 1.30, 1.20}`, `vision {1.22, 1.28, 1.22}`, `hearing {1.25, 1.32, 1.25}`, `detDelay 0.80`, `atkCd 0.85` at `delta / (delta + 25)` | `enemyPlacement.js:resolveEnemyAiConfigForLevel` |
| Scoring Base Weights | `base=1500`, `time=1400`, `health=700`, `key=300`, `shard=125`, `collectible=100`, `penalty = min(0.45*gross, dmg*4 + hits*50)` | `scoring.js` |
| Level Score Multiplier | L2–26: `1 + (L-1)*0.12` (4x); L27+: `4 + ln(1 + L-26)*0.25`, cap `12x` | `scoring.js:getLevelScoreMultiplier` |
| Star Thresholds | `3* >= 0.72`, `2* >= 0.42`, `0*` if `ratio < 0` or `(lockedKeys)` or `(dmg/hits>0 && ratio<0.14 && timeRatio>=2.75)` | `scoring.js:calculateStarRating` |
| Wall Audio Occlusion | `gainMult = max(0.08, 0.45 ^ walls)`, `lpfHz = max(420, 1800 / 1.75^(walls - 1))` | `HorrorAudioEngine.js` |
| Horror Tension Formula | `min(1, min(0.28, t/90) + (1-hpRatio)*0.34 + (enemyDist<11.5 ? (1-d/11.5)*0.34 : 0))` | `HorrorDirector.js` |
| Outage Timing | `grace 22–32s`, `cooldown 42–65s`, `trip 0.18s`, `outage 5.0–6.0s`, `restore 0.45s` | `buildCeilingLights.js` |
| Elevator Deck & Arrival/Exit | `DECK_Y=0.06`, `startElevY=8.4m`, `descent=1.4s`, `departElev=12.2m`, `departDur=2.35s` | `buildElevators.js`, `ElevatorExitSequence.js`, `ElevatorExtractionSequence.js` |
| Flashlight SpotLight | `SpotLight(0xfff9e6, 0, 48, 0.31*PI, 0.62, 1.35)` | `MazeSceneEngine.js` |
| Cloud Limits | Autosave `>= 60,000 ms`, Save max `65,536 B`, Settings max `16,384 B`, Incap max **`9`** in `firestore.rules` | `cloudSaveService.js`, `cloudSettingsService.js`, `firestore.rules` |
| **Player Base Speeds / Battery Rates** | **`NOT VERIFIED`** (defined inside unread middle section of `MazeSceneEngine.js` / `useContinuousInput`) | `MazeSceneEngine.js` |

---

## 43. Verification evidence

Every structural claim above was verified directly against the workspace source files:
- Config & Rules: `/.env.example`, `/metadata.json`, `/index.html`, `/package.json`, `/vite.config.js`, `/firebase.json`, `/vercel.json`, `/firestore.rules` (all 702 lines).
- App Shell, Auth & Cloud Services: `/src/main.jsx`, `/src/App.jsx`, `/src/context/*`, `/src/services/{firebase,cloudSaveService,cloudSettingsService}.js`, `/src/utils/{deviceSupport,persistence,rng,haptics}.js`, `/src/hooks/*`.
- Pure Game Engine, Generation & World: `/src/game/generation/*`, `/src/game/mechanics/*`, `/src/game/world/*`, `/src/game/engine/*`, `/src/game/sandbox/*`.
- Runtime 3D & Audio Modules: `threeConfig.js`, `CameraRig.js`, `FirstPersonWeaponRig.js`, `buildPlayer.js`, `buildFlareGun.js`, `playerVocalSystem.js`, `EnemyManager.js`, `EnemyAgent.js`, `buildEnemy.js`, `HidingSpotManager.js`, `HidingSpotAgent.js`, `buildHidingSpots.js`, all 8 Hiding Controllers, `HazardManager.js`, `HazardAgent.js`, `hazardProximity.js`, all 10 Hazard Controllers, `CollectibleManager.js`, `collectiblePickup.js`, `buildCollectibles.js`, `ElevatorExitSequence.js`, `ElevatorExtractionSequence.js`, `buildElevators.js`, `shaftDepthShader.js`, `buildEnvironment.js`, `buildMazeMeshes.js`, `buildMazeCeiling.js`, `buildCeilingLights.js`, `buildStructuralDeterioration.js`, `buildCeilingVents.js`, `buildCeilingElectrical.js`, `buildEnvironmentalProps.js`, `EnvironmentalFurnitureController.js`, `spatialChunking.js`, `geometryOptimization.js`, `mazeSurfaceTextures.js`, `undergroundBackdrop.js`, `sharedResources.js`, `viewportPointerCapture.js`, `fullscreenController.js`, `sharedAudioContext.js`, `HorrorDirector.js`, `HorrorAudioEngine.js`, `StartScreenAmbienceController.js`, `PauseMenuAmbienceController.js`, and all UI/HUD React components under `/src/components/**`.

---

## 44. Unresolved questions and unavailable source files

Subsystems where exact low-level formulas or procedural buffer/synth details were only partially inspected (`SOURCE UNAVAILABLE` / `NOT VERIFIED`) and MUST be read or audited directly before final implementation if exact tuning values are required:

1. **`src/game/three/MazeSceneEngine.js`** (`>10,900` lines): Exact scalar constants for player base walk speed, sprint speed, sprint exhaustion/recovery rates, and flashlight battery drain rate per second (`NOT VERIFIED` — core runtime tick & movement integrator lines not read exhaustively).
2. **`src/game/three/audioSynthesis.js`**: Internal DSP synthesis graphs (exact oscillator waveforms, envelope attack/decay curves, resonant filter Q/frequencies for all ~50 exported `trigger*Cue` helpers — `SOURCE UNAVAILABLE` beyond exported symbol list and `HorrorAudioEngine` call sites).
3. **Procedural Mesh Vertex Builders** (`wraithGeometry.js`, `phantomGeometry.js`, `revenantGeometry.js`, `playerGeometry.js`, `buildHidingSpots.js`, `buildHazards.js`, `buildCollectibles.js`, `buildEnvironmentalProps.js`, `buildStructuralDeterioration.js`): Exact sub-mesh triangle counts and bone/pivot coordinates beyond material palettes and top-level constructors (`SOURCE UNAVAILABLE` — large procedural geometry arrays).
4. **Hiding & Hazard Controller Lower Visual Update Bodies** (beyond lines `1..600/700`): Detailed per-frame bone keyframes (`SOURCE UNAVAILABLE`, though timing, phases, commit thresholds, sound ranges, and gameplay effects are 100% verified).
5. **CSS Visual Breakpoints & Exact Spacing** (`/src/styles/{auth,components,maze,sandbox,saveLoad,settings}.css`): Breakpoints verified via grep (`767px`, `720px`, `640px`, `540px`), exact palette classes inside unread middle CSS lines `SOURCE UNAVAILABLE` (Android should use Jetpack Compose Material3 dark theme matching `tokens.css` & `global.css`).
6. **`public/assets/aistudio/` vs Runtime Game Assets**: The file under `/public/assets/aistudio/` is the specification prompt attachment itself, NOT a runtime game asset.

---

## 45. Recommended Android implementation roadmap

1. **Phase 1 — Kotlin Deterministic Core Port (Week 1)**:
   - Port `rng.js` (`Mulberry32` + unsigned 32-bit `FNV-1a`), `mazeConfig.js`, `mazeGenerator.js`, `pathfinder.js`, `levelProgression.js`, `placementCoexistence.js`, all entity placers, `scoring.js`, `flareGunConfig.js`, `collectiblesConfig.js`, `hidingConfig.js`, `hazardTypes.js`, `worldCoords.js`, `gridCollision.js`, and `propCollision.js` to pure JVM Kotlin with cross-platform golden seed unit tests verifying exact maze/entity JSON parity against Node.js outputs for Levels `1, 5, 10, 25, 51`.
2. **Phase 2 — Firebase Auth, Firestore v1/v2 & Settings Layer (Week 1–2)**:
   - Wire `firebase-auth-ktx` (Email/Password, Google Credential Manager + ID Token, Anonymous + `linkWithCredential`) and `firebase-firestore-ktx` (`saves/autosave`, `saves/slot_1..5`, `settings/preferences`). Implement strict client validators matching `firestore.rules` (including capping serialized `incapacitatedEnemies` to `<= 9`!). Expose `touch*` controls in Android Settings while preserving `keyBindings` untouched.
3. **Phase 3 — 3D Renderer & Gameplay Simulation (Week 2–4)**:
   - Stand up landscape OpenGL ES 3.0+ / Google Filament renderer using `geometryOptimization`-style culled merged wall/floor/ceiling chunks (`9×9` cell chunks), shaft depth shader, flashlight `SpotLight` + `4` pooled bounce `PointLight`s, ceiling outage state machine, 3 enemy models/FSMs, 8 hiding spots, 10 hazards, swept capsule collectibles, and break-action Flare Gun. Audit missing `MazeSceneEngine.js` movement/battery constants before locking tuning.
4. **Phase 4 — Native Oboe Audio Engine & Horror Director (Week 4–5)**:
   - Implement C++ Oboe DSP graph matching `HorrorAudioEngine` bus hierarchy (`master`, `ambience`, `effects`, `music`), compressor, DDA wall-occlusion LPF, thunderstorm/rain bed, player vocals, enemy spatial voices, and `HorrorDirector` tension scheduler; inspect `audioSynthesis.js` directly to match cue timbres.
5. **Phase 5 — Jetpack Compose Landscape HUD, Touch Input & Lifecycle Hardening (Week 5–6)**:
   - Build virtual movement joystick + touch-drag look + contextual Interact + Flare Aim/Fire/Reload + 4 Artifact slots + Minimap + Subtitles (`900ms` dedupe) + `PauseScreen` + `VictoryModal` + `SaveLoadView`. Enforce `onPause` / `AudioFocus` freeze, haptic feedback (`touchHaptics`), and end-to-end Firebase cloud save round-trip parity testing between Web and Android under the same UID.
