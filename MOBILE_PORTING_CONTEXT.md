# THE ABYSS — Desktop-to-Android Complete Porting & Context Reference

**Document ID:** `THE-ABYSS-DESKTOP-TO-ANDROID-COMPLETE-CONTEXT-EXTRACTION-001`  
**Authoritative Source:** Desktop React + Vite + Three.js codebase (`package.json` name: `the-abyss`, metadata title: `THE ABYSS`)  
**Target Platform:** Separate React Native Android application using Expo  
**Scope & Verification Rule:** All architecture, mechanics, symbols, file paths, constants, and constraints below are verified directly against the desktop source code. Platform unknowns for React Native / Expo / Android GL are explicitly flagged (`INVESTIGATE`) rather than assumed.

---

## 1. Executive Project Identity

**THE ABYSS** (design theme: *Lumen Vault*; metadata/package identity: `the-abyss`, `THE ABYSS`, *Maze Escape — 3D Horror Survival*) is a first-person and third-person 3D procedural survival-horror maze escape game set inside a subterranean industrial facility undergoing progressive structural collapse.

- **Core Fantasy & Tone:** Psychological and survival horror rather than combat-driven action. Players cannot shoot or kill enemies; survival relies on flashlight/battery discipline, stamina management, acoustic/line-of-sight stealth, using 8 types of industrial hiding spots, surviving or clearing 10 types of environmental hazards, collecting Resonance Keycards to unlock the extraction elevator, and descending deeper across unbounded procedural levels (`Level 1+`).
- **Visual Direction:** Tactile dark subterranean stone & concrete theme (*Lumen Vault*):
  - Surface tokens (`src/styles/tokens.css`): Void `#0C121C`, Chamber `#182334`, Elevated `#1F2D40`, Recessed `#0E131D`, Text `#F1F5F9` / `#94A3B8` / `#64748B`.
  - Semantic accent palette: Player Amber `#F59E0B`, Exit Emerald `#10B981`, Shard Cyan `#38BDF8`, Start Indigo `#818CF8`, Danger Rose `#F43F5E`.
  - Typography (`index.html`): `Space Grotesk` (display), `Inter` (UI/body), `JetBrains Mono` (HUD readouts, coordinates, timers).
- **Gameplay Loop:**
  1. **Start & Spawn Arrival:** Launch from `StartScreen` (hero background + procedural rain/thunder ambience) into the Start Elevator Shaft (`StartTransitionOverlay` + `levelArrivalSequence.js` / `spawnSequenceStages.js`), descending into a freshly generated maze floor.
  2. **Exploration & Objective:** Navigate corridors using a flashlight (`L`, consumes battery 0–100%), sprint (`Shift`, consumes stamina 0–100%), Wayfinder beam (`H`), and corner radar minimap (`Minimap3D.jsx`). Collect all **Resonance Keycards** (`resonance_keycard`) plus optional **Soul Shards**, Health Capsules, Energy Cells, passive/instant pickups, and 4 manual tactical abilities.
  3. **Survival & Deterioration:** Evade 3 distinct AI horror stalkers (**Wraith**, **Phantom**, **Revenant**), take shelter inside procedural **Hiding Spots** (4 selected per level), trigger or disarm/clear **Environmental Hazards** (5–10 types per level depending on depth), and endure **HorrorDirector** psychological light flickers and facility blackouts.
  4. **Extraction & Progression:** Reach the unlocked Exit Elevator (`ElevatorExitSequence.js` / `ElevatorExtractionSequence.js`), trigger extraction (`VictoryModal.jsx` + 0–3 star rating + `scoring.js`), autosave or manually save to Firestore/local storage, and descend to `Level N + 1` via `ElevatorTransitionOverlay`.

---

## 2. Verified Technology Stack

| Layer | Verified Desktop Dependency / Implementation | Source Reference |
|---|---|---|
| **Language & Module System** | JavaScript (ESM `"type": "module"`), JSX | `package.json` |
| **UI Framework** | React `^19.3.1`, React DOM `^19.3.1` | `package.json`, `src/main.jsx`, `src/App.jsx` |
| **Bundler / Dev Server** | Vite `^8.3.6`, `@vitejs/plugin-react ^6.1.2` | `package.json`, `vite.config.js` |
| **3D Engine** | Three.js `^0.187.0` (`WebGLRenderer`, `PerspectiveCamera`, `PMREMGenerator`, `RoomEnvironment`, custom `onBeforeCompile` GLSL) | `package.json`, `src/game/three/MazeSceneEngine.js` |
| **Audio Engine** | 100% Procedural Browser Web Audio API (`AudioContext`, `ConvolverNode`, `PannerNode`, `DynamicsCompressorNode`, oscillators, filtered noise) | `src/game/three/HorrorAudioEngine.js`, `src/game/three/audioSynthesis.js`, `src/game/three/sharedAudioContext.js` |
| **Authentication & Cloud DB** | Firebase JS SDK `^13.4.0` (Email/Password Auth + Google Popup Auth + Cloud Firestore; Spark plan only — no Functions/Storage/`onSnapshot`) | `package.json`, `src/services/firebase.js`, `firestore.rules` |
| **Local Persistence** | Browser `window.localStorage` + `navigator.vibrate` haptics | `src/utils/persistence.js`, `src/utils/haptics.js` |
| **Styling** | Modular vanilla CSS with CSS custom properties (9 stylesheets; no Tailwind/CSS-in-JS runtime) | `src/styles/*.css` |
| **Linting & Tooling** | ESLint `^10.14.0`, `@types/react ^19.3.0`, `@types/react-dom ^19.3.0`, `globals ^17.13.0`, Bun lockfile (`bun.lock`) | `package.json`, `eslint.config.js` |

**Environment Variables (`.env.example` / `src/services/firebase.js` / `src/game/sandbox/sandboxAccess.js`):**
- `VITE_FIREBASE_API_KEY`
- `VITE_FIREBASE_AUTH_DOMAIN`
- `VITE_FIREBASE_PROJECT_ID`
- `VITE_FIREBASE_APP_ID`
- `VITE_FIREBASE_MESSAGING_SENDER_ID` (optional)
- `VITE_DEV_ACCESS_CODE` (used for Developer Sandbox access gating in dev builds)

---

## 3. Source Architecture and File Map

The repository is cleanly stratified into **UI/React components**, **Framework-agnostic game simulation & generation**, **Three.js / Web Audio engine adapters**, **Firebase/Persistence services**, **Hooks/Utils**, and **CSS**. Total tracked project source files: **144 files** (plus lockfile/configs).

### Top-Level & Configuration
- `index.html`, `package.json`, `vite.config.js`, `eslint.config.js`, `metadata.json`, `.env.example`, `firebase.json`, `firestore.rules`, `README.md`, `public/favicon.svg`.

### React UI, Context & Styling (`src/`)
- **Entry & Root:** `src/main.jsx`, `src/App.jsx`
- **Auth UI & Context (`src/context/`, `src/components/auth/`):** `AuthContext.jsx`, `authErrors.js`, `useAuth.js`, `AccountStatusBar.jsx`, `AuthModal.jsx`
- **Common UI (`src/components/common/`):** `Button.jsx`, `LazyChunkBoundary.jsx`, `Modal.jsx`, `StarRating.jsx`, `ToggleSwitch.jsx`, `modalEscape.js`, `modalFocus.js`
- **Layout & Gate (`src/components/layout/`, `src/components/gate/`):** `GameShell.jsx`, `TouchUnsupportedScreen.jsx`
- **Gameplay & Menus (`src/components/game/`):** `StartScreen.jsx`, `StartTransitionOverlay.jsx`, `PauseScreen.jsx`, `MazeViewport3D.jsx`, `Minimap3D.jsx`, `CenterCrosshair.jsx`, `centerCrosshairState.js`, `AudioSubtitlesOverlay.jsx`, `subtitleQueue.js`, `ElevatorTransitionOverlay.jsx`, `VictoryModal.jsx`, `victoryModalState.js`, `levelHudFormat.js`, `HowToPlayContent.jsx`, `AbilitiesContent.jsx`, `AboutContent.jsx`
- **Settings (`src/components/settings/`):** `SettingsView.jsx`, `settingsConfig.js`, `useSettingsViewController.js`
- **Save/Load (`src/components/save/`):** `SaveLoadView.jsx`, `AutosaveStatusIndicator.jsx`
- **Sandbox UI (`src/components/sandbox/`):** `DeveloperSandboxView.jsx`, `ManualGridEditorModal.jsx`, `SandboxDiagnosticsModal.jsx`
- **Styles (`src/styles/`):** `tokens.css`, `global.css`, `components.css`, `maze.css`, `settings.css`, `saveLoad.css`, `auth.css`, `sandbox.css`, `touch-block.css`

### Pure / Engine-Agnostic Simulation & Generation (`src/game/`)
- **State Machine & Flow (`src/game/engine/`):** `gameReducer.js`, `autosaveController.js`, `cloudSaveRestoration.js`, `elevatorLevelTransition.js`, `levelArrivalSequence.js`, `spawnSequenceStages.js`, `unsavedProgress.js`
- **World Coordinates & Collision (`src/game/world/`):** `worldCoords.js`, `gridCollision.js`, `propCollision.js`
- **Procedural Generation (`src/game/generation/`):** `mazeConfig.js`, `mazeGenerator.js`, `pathfinder.js`, `keycardPlacement.js`, `collectiblePlacement.js`, `enemyPlacement.js`, `hazardPlacement.js`, `hazardTypes.js`, `hidingSpotPlacement.js`, `environmentalPropPlacement.js`, `placementCoexistence.js`, `placementPreferences.js`
- **Mechanics & Rules (`src/game/mechanics/`):** `movement.js`, `levelProgression.js`, `scoring.js`, `collectiblesConfig.js`, `hidingConfig.js`, `minimap.js`, `runTimer.js`, `wayfinder.js`, `gridBounds.js`, `powerups.js` *(legacy artifact — see Section 8)*
- **Sandbox Logic (`src/game/sandbox/`):** `sandboxAccess.js`, `sandboxConfig.js`, `sandboxDiagnostics.js`, `sandboxSession.js`, `sandboxTopology.js`

### Three.js 3D Engine & Web Audio Subsystem (`src/game/three/`)
- **Core Scene & Config:** `threeConfig.js`, `MazeSceneEngine.js`, `CameraRig.js`, `HorrorDirector.js`, `sharedResources.js`, `geometryOptimization.js`, `spatialChunking.js`, `highContrastOutlines.js`, `shaftDepthShader.js`, `undergroundBackdrop.js`, `viewportPointerCapture.js`, `fullscreenController.js`
- **Procedural Mesh & Texture Builders:** `mazeSurfaceTextures.js`, `playerTextures.js`, `playerGeometry.js`, `buildPlayer.js`, `PlayerAnimator.js`, `buildMazeMeshes.js`, `buildMazeCeiling.js`, `buildCeilingLights.js`, `buildCeilingElectrical.js`, `buildCeilingVents.js`, `buildEnvironment.js`, `buildEnvironmentalProps.js`, `buildStructuralDeterioration.js`, `buildElevators.js`, `buildElevatorShafts.js`, `buildCollectibles.js`, `CollectibleManager.js`, `collectiblePickup.js`
- **Elevator Cutscenes:** `ElevatorExitSequence.js`, `ElevatorExtractionSequence.js`
- **Enemies:** `EnemyManager.js`, `EnemyAgent.js`, `buildEnemy.js`, `wraithGeometry.js`, `phantomGeometry.js`, `revenantGeometry.js`
- **Hiding Spots & Controllers:** `HidingSpotManager.js`, `HidingSpotAgent.js`, `buildHidingSpots.js`, `MetalCupboardHidingController.js`, `ElevatedPlatformHidingController.js`, `PipeCrawlspaceHidingController.js`, `MachineryHidingController.js`, `WallAlcoveHidingController.js`, `HeavyCurtainsHidingController.js`, `FloorHatchHidingController.js`, `StorageShelvesHidingController.js`
- **Hazards, Props & Interactive Clearing Controllers:** `HazardManager.js`, `HazardAgent.js`, `buildHazards.js`, `hazardProximity.js`, `CeilingRubbleController.js`, `RottenFurnitureController.js`, `FallingPipesController.js`, `SteamRepairController.js`, `ElectricalWiringController.js`, `FloorGrateController.js`, `WallCollapseController.js`, `FallingWaterTankController.js`, `FallingSuspendedMachineryController.js`, `FallingVentilationDuctController.js`, `EnvironmentalFurnitureController.js`
- **Procedural Audio & Ambience:** `sharedAudioContext.js`, `audioSynthesis.js`, `HorrorAudioEngine.js`, `playerVocalSystem.js`, `StartScreenAmbienceController.js`, `PauseMenuAmbienceController.js`

### Services, Hooks & Utilities
- `src/services/firebase.js`, `src/services/cloudSaveService.js`, `src/services/cloudSettingsService.js`
- `src/hooks/useCloudSettingsSync.js`, `src/hooks/useContinuousInput.js`, `src/hooks/useRunTimer.js`
- `src/utils/persistence.js`, `src/utils/rng.js`, `src/utils/deviceSupport.js`, `src/utils/haptics.js`

---

## 4. Complete Gameplay Feature Inventory

### Implemented Canonical Features (`src/App.jsx`, `gameReducer.js`, `MazeSceneEngine.js`)
- **Screens & Views:** `start`, `playing`, `paused`, `won` (VictoryModal / ElevatorTransitionOverlay), `game_over` (Death overlay with quick retry/load/menu), `settings`, `save_load`, `sandbox`.
- **Player Survival Vitals:** Health (`0–100`), Stamina (`0–100`), Flashlight Battery (`0–100`), flashlight on/off state, crouching/hiding state, flooding slowdown state (`waterTank` surge), Warding Charm stack count (`wardingCharmsCount`).
- **HUD Elements (`MazeViewport3D.jsx`, `Minimap3D.jsx`, `CenterCrosshair.jsx`, `AudioSubtitlesOverlay.jsx`):**
  - Top-left: Level indicator (`levelHudFormat.js`), Keycard progress (`collected / total`), Soul Shards / Score / Run timer (`runTimer.js`).
  - Bottom-left: Health bar, Stamina %, Flashlight Battery %, active status effects (`Phantom Veil`, `Time Fragment`, `Watcher's Eye`, `Echo Reveal`, `Spectral Compass`, `Spirit Lantern`, Warding Charms).
  - Top-right: Procedural 2D Canvas `Minimap3D` radar with wall/path reveal fog-of-war, directional player cone, keycards, exit elevator marker, temporary `Watcher's Eye` enemy blips, blackout/flicker signal distortion, and Wayfinder compass pulse (`wayfinder.js`).
  - Bottom-right / Bottom-center: Manual Inventory Slots `1–4` (`phantom_veil`, `time_fragment`, `watchers_eye`, `echo_pulse`), interaction prompts (`CenterCrosshair.jsx` / `centerCrosshairState.js`), subtitle caption stack (`AudioSubtitlesOverlay.jsx`, `subtitleQueue.js`).
- **World Interactions:**
  - Instant/Auto Pickup: Soul Shards, Keycards (unlocked exit triggers when all collected), Health Capsules, Energy Cells, Echo Reveal, Spectral Compass, Warding Charm, Spirit Lantern, and Manual Ability charges.
  - Primary Action (Desktop Left-Click): Enter/Exit Hiding Spot, Pull/Toggle Breaker/Valve/Lever, Tip/Clear Rubble/Furniture/Grate/Machinery/Duct/Tank, Trigger Exit Elevator button.
  - Secondary Action (Desktop Right-Click): Pick up / Carry / Place fallen pipes, slabs, or rubble clusters (`CeilingRubbleController.js`, `FallingPipesController.js`, `WallCollapseController.js`).
- **Pause, Victory & Game Over:**
  - `PauseScreen`: Resume, Save & Load (`SaveLoadView`), Settings (`SettingsView`), How To Play (`HowToPlayContent`), Abilities (`AbilitiesContent`), About (`AboutContent`), Restart Level, Exit to Start Screen (with `unsavedProgress.js` confirmation guard).
  - `VictoryModal`: Level score breakdown (`scoring.js`), 0–3 `StarRating`, Next Level (via `ElevatorTransitionOverlay`), Save Progress, Return to Menu.
  - `PauseMenuAmbienceController` / `StartScreenAmbienceController`: Menu-specific background atmospheric audio.

### Legacy / Unused Artifacts (Do NOT Port as Active Gameplay)
- **`src/game/mechanics/powerups.js`**: Defines legacy 2D-era `POWERUPS` (`wall_pass` on `Space`, `coin_magnet` on `Q`) and `INITIAL_INVENTORY`.
- **Related leftover hooks:** `movement.js` exports `resolveWallPassStep`, and `gameReducer.js` initializes `activeEffects.magnetRemainingMs`. Actual 3D collectible spawning, inventory slots, and active effects come exclusively from `src/game/mechanics/collectiblesConfig.js` and `CollectibleManager.js`. Do **not** build a `Wall Pass` mobile button unless preserving legacy reducer shape only.

---

## 5. Player and Camera Systems

### Coordinate System & Movement (`worldCoords.js`, `movement.js`, `MazeSceneEngine.js`, `gridCollision.js`, `propCollision.js`)
- **World Scale (`worldCoords.js`):**
  - `CELL_SIZE = 4` meters, `WALL_HEIGHT = 3` meters, `PLAYER_RADIUS = 0.75` meters.
  - `CELL_TYPES = { PATH: 0, WALL: 1 }`.
  - Grid `(row, col)` maps symmetrically around world origin `(0, 0)`: `+X` = East (`col`), `+Z` = South (`row`), `+Y` = Up.
  - Vertical bounds: Floor `y = 0`, ceiling soffit `y = 3.6` m (`ELEVATOR_SHAFT_CONFIG.soffitY`), ceiling slab top `y = 4.42` m.
- **Locomotion Constants (`DEFAULT_MOVEMENT_CONFIG` in `movement.js` + `MazeSceneEngine.js`):**
  - `walkSpeed = 5.5` m/s, `sprintSpeed = 9.0` m/s, collision `radius = 0.75` m.
  - `stepHeight` / vertical traversal: step-up/down speed `6.0` m/s, traversal gravity `24.0` m/s², max fall speed `12.0` m/s, ramp snap drop `0.18` m.
  - Flashlight: `ACTIVE_FLASHLIGHT_INTENSITY = 11.5`; `maxHealth = 100`, `maxBattery = 100`. Battery warning threshold `<= 45%`, critical `<= 20%`. Stamina `0–100%` drains while sprinting and triggers exhausted breathing penalties (`playerVocalSystem.js`) when depleted.
- **Procedural 3D Player Avatar & Animation (`buildPlayer.js`, `playerGeometry.js`, `playerTextures.js`, `PlayerAnimator.js`):**
  - Articulated low-poly humanoid explorer (helmet/headlamp, torso/backpack, limbs, handheld flashlight arm) driven by `PlayerAnimator.js` (idle, walk, sprint, crouched/hiding, carry object, elevator extraction poses).
  - Visible in **Third-Person** mode (`THIRD_PERSON`) and cutaway hiding views (`tpInteriorFrontView`); hidden or selectively damped in **First-Person** (`FIRST_PERSON`).

### Camera Modes, FOV & Smoothing (`CameraRig.js`, `threeConfig.js`)
- **Primary Modes (`CAMERA_MODES`):**
  - `'first-person'` (`FIRST_PERSON`)
  - `'third-person'` (`THIRD_PERSON`)
  - Desktop toggle key: `'c'` (fixed/non-rebindable).
- **Third-Person Sub-Modes & Distances (`threeConfig.js`):**
  - Sub-modes (`THIRD_PERSON_CAMERA_MODES`): `'character-follow'` and `'free-look'`.
  - Distance presets (`THIRD_PERSON_CAMERA_DISTANCE_VALUES`):
    - `close`: `2.4` m
    - `medium`: `4.2` m (default)
    - `far`: `6.2` m
    - Desktop cycle key: `'v'` (`cycleCameraDistance`).
- **Camera Tuning (`DEFAULT_CAMERA_CONFIG`):**
  - `eyeHeight`: `1.65` m
  - `followHeight`: `2.2` m
  - `maxCameraHeight`: `2.75` m
  - `shoulderOffset`: `0.45` m
  - `lookAheadDistance`: `6.0` m
  - `cameraCollisionRadius`: `0.35` m (wall & ceiling anti-clipping sweep)
  - `sensitivity`: `0.0022` rad/px
  - `positionSmoothing`: `14`, `rotationSmoothing`: `18`
- **Aspect-Aware Adaptive FOV (`resolveAspectAwareVerticalFov` in `threeConfig.js`):**
  - `DEFAULT_CAMERA_FOV = 65°` (`MIN_CAMERA_FOV = 55°`, `MAX_CAMERA_FOV = 85°`, step `5°`).
  - Within desktop reference ratios `[1.5, 1.8]`, exact user FOV is preserved.
  - Below `aspect = 1.5` (crucial if an Android screen switches/supports narrow aspect or split view), vertical FOV expands smoothly up to `MAX_ADAPTIVE_VERTICAL_FOV = 95°` to prevent claustrophobic horizontal cropping. Above `1.8` (wide Android phones ~20:9 = `2.22`), horizontal stretch is damped.
- **Desktop Controls (`useContinuousInput.js`, `settingsConfig.js`, `viewportPointerCapture.js`):**
  - 13 rebindable actions (`DEFAULT_KEY_BINDINGS`): `moveForward:'w'`, `moveBackward:'s'`, `moveLeft:'a'`, `moveRight:'d'`, `sprint:'shift'`, `flashlight:'l'`, `wayfinder:'h'`, `phantomVeil:'q'`, `timeFragment:'t'`, `watchersEye:'r'`, `echoPulse:'e'`, `cycleCameraDistance:'v'`, `pause:'p'`. Plus secondary arrow keys, fixed `C` (camera mode), `Esc` (release pointer/close modal), Mouse Left (interact), Mouse Right (grab/carry/drop).
  - Sticky-key prevention listens for `window.blur` and `document.visibilitychange`.

---

## 6. Enemy AI and Combat

### Canonical Stalkers (`EnemyAgent.js`, `enemyPlacement.js`, `buildEnemy.js`, `*Geometry.js`)
There is **no player weapon combat**. Enemies deal direct HP damage (absorbed only by stackable **Warding Charms**) and trigger screen/audio feedback.

| Enemy Type | Key | Unlock Level | Patrol / Inv / Chase (m/s) | Radius (m) | Vision Range & FOV | Close Sense (m) | Hearing Sprint / Walk (m) | Detect Delay / Lose Sight / Search (s) | Attack Range / Dur / HitDelay / CD (m / s) | Base Damage | Special Navigation / Behavior |
|---|---|---|---|---|---|---|---|---|---|---|---|
| **Wraith** | `'wraith'` | L1+ | `2.5` / `3.5` / `5.15` | `0.55` | `13.5` m / `0.65π` (`117°`) | `1.65` | `11.0` / `4.5` | `0.32` / `2.35` / `3.2` | `1.35` / `0.80` / `0.38` / `1.75` | `25` HP | Fast relentless purser; blocks nearby hiding; sharp rush attacks |
| **Phantom** | `'phantom'` | L1+ | `2.85` / `4.2` / `4.75` | `0.50` | `12.5` m / `0.78π` (`140.4°`) | `2.00` | `15.5` / `7.8` | `0.24` / `2.00` / `4.8` | `1.40` / `0.68` / `0.32` / `1.45` | `20` HP | Acute acoustic hearing & long search persistence; collision-aware 9×9 sub-cell A* |
| **Revenant** | `'revenant'` | L11+ (or Sandbox) | `1.85` / `2.55` / `3.65` | `0.64` | `10.5` m / `0.55π` (`99°`) | `1.50` | `8.5` / `3.5` | `0.48` / `1.90` / `2.8` | `2.05` / `1.05` / `0.58` / `2.35` | `40` HP | Heavy brute; longest reach & lethal 40 dmg; prop-aware LOS + 9×9 sub-cell A* |

### AI Finite State Machine, Senses & Scaling (`EnemyAgent.js`, `EnemyManager.js`, `levelProgression.js`)
- **6 AI States (`ENEMY_STATES`):** `idle`, `patrol`, `investigate`, `chase`, `search`, `attack`.
- **Vertical Awareness Gate:** `VERTICAL_AWARENESS_THRESHOLD = 1.15` m in `EnemyAgent.js` prevents enemies from detecting/hitting players standing atop Elevated Platforms (`+1.88` m) or sunk inside Floor Hatch pits (`-1.24` m) unless line-of-sight/flashlight exposure overrides apply.
- **Line-of-Sight & Flashlight Exposure:** Raycasts against maze walls (`gridCollision`) and large solid environmental props (`propCollision`, especially for Revenant). Hiding player flashlight beam (`flashlightDetectRadius` 6.5–9.5m) fills hiding exposure bar (`compromised = true`) and pulls enemies directly to the hiding spot.
- **Asymptotic Difficulty Scaling (`levelProgression.js`):** Curve `(L - 1) / ((L - 1) + 25)` scales per level:
  - Movement speeds scale up to `1.20x–1.30x`
  - Vision range scales up to `1.22x–1.28x`
  - Hearing range scales up to `1.25x–1.32x`
  - Detection delay compresses down to `0.80x`
  - Attack cooldown compresses down to `0.85x`
- **Enemy Spawn Counts (`ENEMY_PROGRESSION_SCHEDULE`):**
  - L1–5: `2–5` | L6–10: `5–7` | L11–15: `6–9` | L16–20: `8–11` | L21–25: `10–13` | L26–50: `12–18` | L51+: `16–24` (hard cap `24`, max `22%` cell occupancy).
- **Start Safety Exclusion (`buildStartSafetyExclusionZones` in `enemyPlacement.js`):** Excludes start cell, Manhattan distance `<= 2`, elevator doorway, forward sightline corridor, and direct Bresenham grid LOS from start.
- **Staggered Repathing (`EnemyManager.js`):** Distributes A* pathfinding across frames using `repathBudget` and `_getChaseRepathInterval` (`0.29s–0.41s`) to protect frame budgets.

---

## 7. Hiding Systems

Each standard procedural level selects **4 of 8 hiding spot categories** (minimum 2 instances per selected type; `DEFAULT_HIDING_INTERACT_RANGE = 2.35` m; `src/game/mechanics/hidingConfig.js`, `HidingSpotAgent.js`, `HidingSpotManager.js`).

| # | Type ID (`type`) | Category / Form | Concealment | Max Safe Hold (s) | Noise Damp | Close Discovery Radius (m) | Flashlight Exposure Rate & Detect Radius | Special Mechanics / Controllers |
|---|---|---|---|---|---|---|---|---|
| 1 | `metal_cupboard` | Enclosed Locker | `1.00` | `22` | `0.75` | `0` | `0.45` / `7.5` m | Door swing; `tpInteriorFrontView` cutaway in 3P; `MetalCupboardHidingController.js` |
| 2 | `elevated_platform` | Vertical Catwalk / Platform | `0.94` | `25` | `0.85` | `0` | `0.50` / `9.5` m | Elevates player `Y = +1.88` m above floor; full 360° camera yaw; triggers vertical awareness exclusion; `ElevatedPlatformHidingController.js` |
| 3 | `pipe_crawlspace` | Crouched Under-Pipe Cavity | `0.96` | `20` | `0.65` | `0` | `0.50` / `7.2` m | Crouched camera `eyeY = 0.72` m; vinyl strip curtain cutaway; `PipeCrawlspaceHidingController.js` |
| 4 | `machinery_hiding` | Compressor Housing | `0.98` | `18` | `0.52` | `0` | `0.55` / `7.5` m | `hidePlayerMesh: true`; articulated hatch latch & door animation; `MachineryHidingController.js` |
| 5 | `wall_alcove` | Recessed Wall Shadow | `0.89` | `26` | `0.45` | `2.15` | `0.60` / `8.0` m | `blocksWhenEmpty: false` (walk-in recess); high close-range discovery risk; `WallAlcoveHidingController.js` |
| 6 | `heavy_industrial_curtains` | Heavy PVC/Canvas Curtains | `0.90` | `24` | `0.48` | `1.85` | `0.55` / `8.0` m | `blocksWhenEmpty: false`; cloth sway animation; `HeavyCurtainsHidingController.js` |
| 7 | `floor_hatch` | Sub-Floor Drainage Pit | `1.00` | `21` | `0.80` | `0` | `0.42` / `6.5` m | Sinks player `playerOffsetY = -1.24` m; hinged floor grate cutaway; `FloorHatchHidingController.js` |
| 8 | `storage_shelves` | Industrial Shelving Racks | `0.91` | `24` | `0.50` | `1.95` | `0.55` / `8.0` m | Crouched shelter between crate racks; `StorageShelvesHidingController.js` |

### Key Hiding Rules
- **Flashlight Leak & Compromise:** Leaving the flashlight on inside a spot builds exposure via `flashlightExposureRate` and alerts enemies within `flashlightDetectRadius`. Reaching `warningRatio` (`0.70–0.78`) shows a HUD warning; reaching `1.0` sets `compromised = true`, ejecting or exposing the player.
- **Enemy Denial:** Attempting to enter a spot while spotted by an enemy in active chase/close proximity is blocked with enemy-specific feedback (e.g., `WRAITH_HIDING_DENIAL_MESSAGE` when a Wraith is immediately nearby, or Phantom/Revenant active-sight denial).
- **Dynamic Collision Toggle:** Solid spots swap their collider mode to `'enemyOnly'` while occupied so pursuing AI cannot walk into the player's shelter.

---

## 8. Hazards and Collectibles

### All 10 Canonical Environmental Hazards (`src/game/generation/hazardTypes.js`, `HazardAgent.js`, `HazardManager.js`)
- **Level Budget (`levelProgression.js`):** L1–5 (`5/10` types), L6–10 (`6/10`), L11–15 (`7/10`), L16–20 (`8/10`), L21–25 (`9/10`), L26+ (`10/10` all active). Min `2`, max `4` per type, hard cap `40` hazards per maze.
- **FSM:** `dormant -> warning -> active -> disabled` (plus interactive physical aftermath clearing controllers so fallen debris doesn't permanently softlock corridors).

| # | Hazard ID | Warn (s) | Active (s) | Damage (HP) | Trigger & Physical Aftermath / Clearing Interaction | Controller |
|---|---|---|---|---|---|---|
| 1 | `ceiling_collapse` | `0.95` | `1.20` | `35` | Falling masonry chunks; aftermath boulders can be lifted/carried/dropped out of paths | `CeilingRubbleController.js` |
| 2 | `rotten_furniture_collapse` | `0.90` | `1.00` | `30` | Decayed industrial cabinets topple; tip/slide clear interaction | `RottenFurnitureController.js` |
| 3 | `falling_pipes_fixtures` | `1.20` | `1.00` | `30` | Overhead conduit drops across lane; pick up, carry, and place pipes aside | `FallingPipesController.js` |
| 4 | `steam_pipe_burst` | `1.20` | `1.00` | `30` | Scalding high-pressure jet; turn red shutoff valve to permanently disarm | `SteamRepairController.js` |
| 5 | `exposed_electrical_wiring` | `1.30` | `0.90` | `30` | Arcing live cable hazards; throw wall breaker lever to de-energize | `ElectricalWiringController.js` |
| 6 | `collapsing_floor_grate` | `1.05` | `0.95` | `30` | Weakened floor grate drops; inspect/secure grate hinge | `FloorGrateController.js` |
| 7 | `wall_collapse` | `1.40` | `0.95` | `35` | Structural bulkhead fractures into blocks; clear slab/rubble clusters | `WallCollapseController.js` |
| 8 | `falling_water_tank` | `1.45` | `1.35` | `30` | Tank ruptures + creates flood surge (`0.62x` player speed slowdown for `1.8s`); slide tank clear | `FallingWaterTankController.js` |
| 9 | `falling_suspended_machinery` | `1.50` | `1.05` | `40` | Heavy crane/motor drop (highest hazard dmg); slide machinery unit clear | `FallingSuspendedMachineryController.js` |
| 10 | `ventilation_duct_collapse` | `1.40` | `1.00` | `35` | Overhead HVAC duct crashes down; staged slide/clear duct segments | `FallingVentilationDuctController.js` |

- **Non-Hazard Props & Decoys (`buildEnvironmentalProps.js`, `EnvironmentalFurnitureController.js`, `environmentalPropPlacement.js`):** 12 non-lethal structural prop types + safe hazard decoys provide visual red herrings and cover without damage.

### All 12 Canonical Collectibles (`src/game/mechanics/collectiblesConfig.js`, `CollectibleManager.js`, `collectiblePickup.js`)
Every standard level spawns **all 4 Permanent Categories** + **4 Randomly Selected Optional Categories** (from the pool of 8, chosen via isolated level PRNG).

| Group | Type ID | Effect / Value | Trigger & Storage |
|---|---|---|---|
| **Permanent (1/4)** | `soul_shards` | `+100` base / `+125` `STANDARD_SCORE_WEIGHTS.perShardBonus` | Auto-pickup; score & progression |
| **Permanent (2/4)** | `health_capsule` | `+25%` HP (rejected if `health >= 100`) | Auto-pickup instant heal |
| **Permanent (3/4)** | `resonance_keycard` | Objective key; collecting all unlocks Exit Elevator | Auto-pickup objective counter |
| **Permanent (4/4)** | `echo_reveal` | Highlights BFS shortest path to Exit for `4500` ms | Auto-pickup instant duration buff |
| **Optional Pool (1/8)** | `energy_cell` | `+30%` Flashlight Battery (rejected if `battery >= 100`) | Auto-pickup instant recharge |
| **Optional Pool (2/8)** | `spectral_compass` | Magnetically attracts nearby Soul Shards for `6000` ms | Auto-pickup instant duration buff |
| **Optional Pool (3/8)** | `warding_charm` | Absorbs 1 full enemy attack hit (stackable `wardingCharmsCount`) | Auto-pickup passive stack |
| **Optional Pool (4/8)** | `spirit_lantern` | Ambient illumination within `8`-tile radius for `8000` ms | Auto-pickup instant light buff |
| **Manual Slot 1 (`Q`)** | `phantom_veil` | Renders player invisible/concealed to enemies for `4000` ms | Stored manual charge |
| **Manual Slot 2 (`T`)** | `time_fragment` | Slows enemies within `8` tiles by `50%` for `5000` ms | Stored manual charge |
| **Manual Slot 3 (`R`)** | `watchers_eye` | Reveals enemies through walls + minimap within `10` tiles for `6000` ms | Stored manual charge |
| **Manual Slot 4 (`E`)** | `echo_pulse` | Concussive shockwave stuns enemies within `6` tiles for `2000` ms | Stored manual charge |

---

## 9. Procedural Generation and Progression

- **Maze Grid & Dimensions (`mazeConfig.js`, `mazeGenerator.js`, `levelProgression.js`):**
  - Formula: `size = 11 + 2 * Math.floor((level - 1) ** 0.75)` clamped to odd integers up to **`51 × 51`**.
  - World span at max size: `51 * 4m = 204m` square, fitting safely inside the `240m` underground sky dome and `400m` far clip plane.
  - **Deterministic Seed Chain:** `getLevelSeed(level, baseSeed)` hashes `baseSeed` and `level` via FNV-1a (`src/utils/rng.js` Mulberry32 PRNG). Unbounded integer levels (`Level 1, 2, ... N`).
  - **Braid Factor (Loop Connectivity):** `0.0` at Level 1 (pure dead-end tree), ramping asymptotically (`halfSat = 18`) up to `0.34` on deeper floors to create terrifying flanking loops.
- **Placement Architecture (`placementCoexistence.js`, `placementPreferences.js`, `pathfinder.js`):**
  - Guarantees walkable BFS/A* paths between Start Elevator, all Resonance Keycards (`keycardPlacement.js`), and Exit Elevator (`buildElevators.js`).
  - Coordinates `collectiblePlacement.js`, `enemyPlacement.js`, `hazardPlacement.js`, `hidingSpotPlacement.js`, and `environmentalPropPlacement.js` using corridor/dead-end/junction preference weights and minimum spacing constraints so props never seal critical routes.
- **Scoring & Star Rating (`src/game/mechanics/scoring.js`):**
  - `Base Completion = 1500 × levelMultiplier` (`1.0x` at L1, `4.0x` at L26, logarithmic cap `12.0x`).
  - `Time Bonus = 1400 × timeMultiplier` (par time scales with grid area/complexity).
  - `Health Bonus = 700 × (remainingHealth / 100)`.
  - `Keycard Bonus = +300` each; `Soul Shard Bonus = +125` each; `Optional Collectible = +100` each.
  - `Damage Penalty = (4 × hpLost) + (50 × hitCount)`, capped at `45%` of gross score.
  - **Star Thresholds:** `scoreRatio >= 0.72` -> **3★**, `>= 0.42` -> **2★**, `>= 0.14` -> **1★**, `< 0.14` or missing keycards -> **0★**.

---

## 10. Environment, Lighting, and Atmosphere

- **Spatial Chunking & Geometry Pooling (`spatialChunking.js`, `sharedResources.js`, `geometryOptimization.js`):**
  - Large mazes (up to `51×51`) partition static walls/floors/ceilings into **spatial chunks up to `6 × 6 = 36` chunks** for view culling and batch draw optimization.
  - Geometry and PBR material instances are cached/disposed via `sharedResources.js`.
- **100% Procedural Surface Textures (`mazeSurfaceTextures.js`, `playerTextures.js`):**
  - **Zero `THREE.CanvasTexture` usage** in the 3D scene (`MazeSceneEngine.js` relies on raw CPU `Uint8Array` pixel synthesis -> `THREE.DataTexture` for concrete albedo, roughness, normal maps, grime, hazard decals, and wall graffiti).
  - *Crucial for React Native / Expo:* Avoids DOM `<canvas>` dependencies inside texture generation (`DataTexture` uses pure JS typed arrays).
- **Lighting & Environment Maps (`MazeSceneEngine.js`, `buildCeilingLights.js`, `buildCeilingElectrical.js`, `buildCeilingVents.js`, `undergroundBackdrop.js`):**
  - Uses Three.js `PMREMGenerator` + `RoomEnvironment` for subtle subterranean PBR reflections.
  - Dynamic player flashlight (`SpotLight` at `ACTIVE_FLASHLIGHT_INTENSITY = 11.5`), ceiling fixture point/emissive lights, elevator shaft spotlights, Spirit Lantern glow, and enemy aura lights (`QUALITY_PRESETS` caps enemy point lights at `0` / `1` / `2`).
- **Custom GLSL Shaders (`onBeforeCompile`):**
  - `applyWorldSpaceConcreteShader` (`mazeSurfaceTextures.js` / `buildMazeMeshes.js`): world-space triplanar/concrete perturbation using GLSL screen-space derivatives `dFdx`/`dFdy` and `perturbNormalArb`.
  - `buildEnemy.js`: enemy spectral/material pulsing shader hooks.
  - `shaftDepthShader.js` (`applyShaftDepthDarknessShader`): vertex world-Y tracking + fragment depth darkness fade down deep `22.8m` start / `25.4m` exit elevator shafts.
  - `highContrastOutlines.js`: accessibility outline pass built as a single merged `LineSegments` batch + pooled unit outlines for high-contrast enemy/interactable visibility.
- **Quality Presets (`QUALITY_PRESETS` in `threeConfig.js`):**
  - `performance`: DPR `1.0`, `36` particles, `0` enemy lights
  - `balanced`: DPR `1.5`, `72` particles, `1` enemy light
  - `high`: DPR `2.0`, `110` particles, `2` enemy lights
  - Includes GPU capability heuristics (`detectSoftwareWebGL`, `detectLowPerformanceDevice`).
- **Horror Director (`HorrorDirector.js`):**
  - Schedules non-lethal psychological scares across **6 event categories**: `light_flicker`, `blackout`, `distant_silhouette`, `environmental_sound`, `presence_warning`, `scripted_scare`.
  - Governed by `HORROR_INTENSITY_PRESETS` (`off`, `low`, `medium`, `high`), `visualScaresEnabled`, `reducedMotion`, and `Minimap3D` interference distortion.

---

## 11. Audio Architecture

**Critical Architectural Fact:** There are **zero external audio asset files** (`.mp3`, `.wav`, `.ogg`, `.m4a`) anywhere in the repository. **100% of audio is synthesized in real time via the Browser Web Audio API** (`src/game/three/sharedAudioContext.js`, `audioSynthesis.js`, `HorrorAudioEngine.js`, `playerVocalSystem.js`, `StartScreenAmbienceController.js`, `PauseMenuAmbienceController.js`).

- **Audio Graph & Mixing (`HorrorAudioEngine.js`):**
  - Master `DynamicsCompressorNode` + limiter feeding **4 independently persistent buses**: `master` (`0.85`), `ambience` (`0.55`), `effects` (`0.85`), `music` (`0.60`), plus global `muted` (`false`).
  - **Subterranean Acoustics:** Programmatically generated `ConvolverNode` impulse response + stereo corridor feedback delay network + `PannerNode` (`HRTF` / `equalpower`) 3D spatialization around the camera listener.
- **Audio Systems Implemented:**
  1. **Start & Pause Ambience:** Procedural thunderstorm, rain bed, distant thunder rumbles, subterranean air draft (`StartScreenAmbienceController.js`, `PauseMenuAmbienceController.js`).
  2. **Adaptive Horror Music:** Procedural dynamic stems shifting smoothly across `SILENT`, `AMBIENT`, `TENSION`, and `CHASE` states based on enemy proximity and alert state.
  3. **Ceiling Light & Facility Audio (`CEILING_LIGHT_AUDIO_CONFIG`):** 60Hz ballast hum, sputtering arc crackles synchronized with `HorrorDirector` flickers and blackout power-down sweeps.
  4. **Enemy Audio & Polyphony Guard (`ENEMY_AUDIO_LIMITS`):** Distinct spectral hums, metallic scrapes, heavy Revenant footsteps, phantom whispers, search/chase stingers, strictly capped at **6 concurrent active enemy audio cues** with distance culling.
  5. **Player Vocal & Foley System (`playerVocalSystem.js`):** Breathing intensity modulated by stamina exhaustion, panic/enemy proximity heartbeat, footsteps (concrete vs flooded water), hurt grunts, pickup chimes, hiding creaks/latches, and all 10 hazard mechanical warning/collapse/repair audio signatures.
  6. **Audio Subtitles (`AudioSubtitlesOverlay.jsx`, `subtitleQueue.js`):** Event-driven accessibility captions displaying spatial/source-tagged cues (`[Wraith]`, `[Steam Valve]`, `[Thunder]`, etc.).
  7. **Dev Audition Utility:** `AUDITION_PRESETS` accessible via `?audioDebug=1` URL query param in dev.

---

## 12. UI, Settings, and Accessibility

### Screens & Shared Settings Architecture (`SettingsView.jsx`, `settingsConfig.js`, `useSettingsViewController.js`)
Both `StartScreen` and `PauseScreen` mount the exact same settings controller (`useSettingsViewController.js`) so live changes apply immediately across menus and active 3D gameplay.

### Persisted Settings Schema (`DEFAULT_SETTINGS` in `persistence.js` + `firestore.rules` v2)
- **Graphics & Display:** `qualityPreset` (`performance`/`balanced`/`high`), `brightness`, `gamma`, `fov` (`55–85`), `cameraMode` (`first-person`/`third-person`), `thirdPersonCameraMode` (`character-follow`/`free-look`), `thirdPersonCameraDistance` (`close`/`medium`/`far`).
- **Audio:** `masterVolume`, `ambienceVolume`, `effectsVolume`, `musicVolume`, `muted`, `audioSubtitles`.
- **Gameplay & Horror:** `horrorIntensity` (`off`/`low`/`medium`/`high`), `visualScaresEnabled`, `showMinimap`, `showCrosshair`, `showTimer`, `showDebugHud`.
- **Accessibility:** `reducedMotion`, `highContrast` (drives `highContrastOutlines.js` + CSS high-contrast styles), `audioSubtitles`.
- **Input & Touch-Ready Fields (Already Present in Schema!):**
  - Desktop fields: `mouseSensitivity`, `invertMouseY`, `keyBindings` (13 actions).
  - **Pre-wired Touch Fields (`persistence.js` & `firestore.rules`):** `touchLookSensitivity`, `touchControls`, `touchHaptics`! These exist in both local persistence defaults and Firestore security validation rules even though desktop blocks touch devices.
- **Desktop Touch-Block Gate (`src/utils/deviceSupport.js` + `TouchUnsupportedScreen.jsx`):**
  - Desktop currently blocks touch-capable devices (`pointer: coarse`, `maxTouchPoints > 0`, narrow viewport) behind an `"APP COMING SOON"` gate.
  - **Android Port Rule:** This gate must be **completely disabled/removed** on the Expo Android build so mobile gameplay runs natively, while retaining responsive layout adaptation across phone/tablet aspect ratios.

---

## 13. Authentication, Cloud Saves, and Persistent Settings

- **Firebase Setup (`src/services/firebase.js`, `firebase.json`, `firestore.rules`):**
  - **Plan Constraint:** Designed strictly for Firebase **Spark (free) tier** — uses Firebase Authentication + Cloud Firestore client SDK only (`getDoc`, `setDoc`, `deleteDoc`, `getDocs`; **no `onSnapshot` listeners**, **no Cloud Functions**, **no Cloud Storage**).
  - **Desktop Auth Providers (`AuthContext.jsx`, `authErrors.js`):** Email/Password (`signInWithEmailAndPassword`, `createUserWithEmailAndPassword`, `sendPasswordResetEmail`) and Google OAuth (`signInWithPopup` / `GoogleAuthProvider`).
- **Cloud Save Schema v1 (`src/services/cloudSaveService.js`, `firestore.rules` lines 1–420):**
  - Path: `/players/{uid}/saves/{slotId}` where `slotId` ∈ `{'autosave', 'slot_1', 'slot_2', 'slot_3', 'slot_4', 'slot_5'}`.
  - Max document size: **`65,536` bytes** (`autosave` cannot be deleted via Firestore rules; manual `slot_1..slot_5` can be overwritten/deleted).
  - **Mode Restriction:** Standard progression runs only (`sandbox` saves are explicitly rejected by rules).
  - **Compact Deterministic Snapshot:** Stores `schemaVersion: 1`, `level`, `baseSeed`, player world transform (`x, y, z, yaw, pitch`), `health`, `stamina`, `battery`, flashlight state, `score`, `elapsedMs`, remaining uncollected IDs (keycards, collectibles, shards), enemy alert/positions, disabled hazard states, and manual inventory charges — **never serializes the raw maze grid**, keeping documents tiny (`< 10 KB` typically).
  - Restoration handled cleanly by `src/game/engine/cloudSaveRestoration.js` and `autosaveController.js`.
- **Cloud Settings Schema v2 (`src/services/cloudSettingsService.js`, `useCloudSettingsSync.js`, `firestore.rules`):**
  - Path: `/players/{uid}/settings/preferences` (`schemaVersion: 2`, max **`16,384` bytes**).
  - `useCloudSettingsSync.js` uses dirty-edit tracking and LWW (Last-Write-Wins) digest comparison so offline edits merge cleanly upon sign-in without clobbering freshly changed local preferences.
- **Local Storage (`src/utils/persistence.js`):** Uses synchronous `window.localStorage` with scoped guest vs UID keys; must be wrapped behind an async-capable or synchronous MMKV/`AsyncStorage` adapter for React Native.

---

## 14. Developer Sandbox and Tools

- **Access Control (`src/game/sandbox/sandboxAccess.js`):** Enabled via `VITE_DEV_ACCESS_CODE` / dev-mode access check; hidden from standard players without unlock.
- **Sandbox Session (`sandboxConfig.js`, `sandboxSession.js`, `DeveloperSandboxView.jsx`):**
  - Isolated from standard campaign scoring and Firestore cloud saves.
  - Allows custom grid sizes, direct seed injection, forcing any combination of **Wraith / Phantom / Revenant**, selecting exact **hiding spot types**, **hazard types**, **collectibles**, god-mode / visibility / spawn toggles, and jumping to arbitrary level parameters.
- **Manual Grid Editor (`ManualGridEditorModal.jsx`, `sandboxTopology.js`):**
  - Interactive 2D tile painter for walls/paths, start/exit elevator placement, keycards, enemies, hiding spots, and hazards with live solvability validation.
- **Live Telemetry & Diagnostics (`SandboxDiagnosticsModal.jsx`, `sandboxDiagnostics.js`):**
  - Inspects generation timings, entity budgets, placement failure reasons, FPS/chunk draw metrics, and pathfinding validation.
  - Note: `?audioDebug=1` also exposes `AUDITION_PRESETS` for synthesizing/auditioning enemy and hazard cues directly.

---

## 15. Asset Inventory

| Asset | Path / Location | Type & Size | Usage | License / Provenance |
|---|---|---|---|---|
| **Start Screen Backdrop** | `src/assets/images/start_screen_background_1795627907701.jpg` | Static JPEG bitmap | Hero background on `StartScreen.jsx` and `StartTransitionOverlay.jsx` | Repository bundled asset (no third-party attribution file present) |
| **App Icon / Favicon** | `public/favicon.svg` | Static SVG vector | Browser tab icon (`index.html`) | Repository bundled asset |
| **Web Fonts** | External Google Fonts CDN (`index.html`) | `Space Grotesk`, `Inter`, `JetBrains Mono` | Display, body, monospace UI typography | Google Fonts (SIL OFL) — bundle `.ttf`/`.otf` locally via `expo-font` for offline Android |
| **3D Textures** | `src/game/three/mazeSurfaceTextures.js`, `playerTextures.js` | **100% Procedural (`Uint8Array` -> `DataTexture`)** | Walls, floors, ceilings, grime, graffiti, player suit/helmet | Synthesized at runtime |
| **3D Meshes & Props** | `src/game/three/build*.js`, `*Geometry.js` | **100% Procedural Three.js Geometry** | Maze, shafts, elevators, player, 3 enemies, 8 hiding spots, 10 hazards, 12 props, 12 collectibles | Synthesized at runtime |
| **UI Icons** | Inline JSX `<svg>` across `src/components/**` | Vector SVG markup | HUD icons, minimap overlays, buttons, lock/eye/keycard icons | Authored inline JSX |
| **Audio / SFX / Music** | `src/game/three/audioSynthesis.js`, `HorrorAudioEngine.js` | **100% Procedural Web Audio API** | Ambience, thunder, adaptive music, footsteps, enemy/player vocals, hazards | Synthesized at runtime (**zero `.mp3`/`.wav`/`.ogg` files exist**) |

---

## 16. Browser and Desktop Dependencies

| Web / Desktop API | Source Location | Usage | Android / Expo Impact |
|---|---|---|---|
| **DOM & CSS Engine** | `src/components/**`, `src/styles/*.css` | Flex/Grid CSS, CSS variables, `:hover`, modals, keyframe animations | Complete rebuild in React Native `View`/`Text`/`StyleSheet` + `Reanimated` |
| **WebGL Canvas & ResizeObserver** | `MazeViewport3D.jsx`, `MazeSceneEngine.js` | `THREE.WebGLRenderer({ canvas })`, `devicePixelRatio`, `ResizeObserver` | Replace with `expo-gl` (`GLView`) + `expo-three` (or direct `WebGLRenderingContext` adapter) |
| **Pointer Lock API** | `viewportPointerCapture.js`, `CameraRig.js` | `requestPointerLock()`, `movementX`/`movementY` mouse look | Does not exist on Android; replace with touch-drag look zone (`PanResponder` / `react-native-gesture-handler`) |
| **Keyboard & Mouse Events** | `useContinuousInput.js`, `MazeViewport3D.jsx`, `modalEscape.js` | `keydown`/`keyup`, left/right click, `Esc`, `window.blur` | Replace with dual virtual thumbstick/look controls + HUD action buttons + Android hardware BackHandler |
| **Fullscreen API** | `fullscreenController.js` | `requestFullscreen()`, `exitFullscreen()` | Replace with `expo-status-bar` (`hidden`) + `expo-navigation-bar` immersive mode |
| **Web Audio API** | `HorrorAudioEngine.js`, `audioSynthesis.js`, `sharedAudioContext.js` | `AudioContext`, `PannerNode`, `ConvolverNode`, `DynamicsCompressorNode`, `AudioWorklet`/nodes | **Not available in Hermes/JSC**. Must use `react-native-audio-api`, custom native Oboe/AudioTrack, or offline-baked soundbanks |
| **HTML5 2D Canvas** | `Minimap3D.jsx` | Imperative `ctx.fillRect`, `ctx.arc`, radar sweep, noise lines | Replace with `react-native-svg`, `@shopify/react-native-skia`, or `expo-2d-context` |
| **`window.localStorage`** | `persistence.js`, `useCloudSettingsSync.js` | Synchronous JSON persistence | Replace with `react-native-mmkv` (sync) or `@react-native-async-storage/async-storage` (async hydration) |
| **`navigator.vibrate`** | `src/utils/haptics.js` | Vibration pulses for hits/warnings | Replace with `expo-haptics` / React Native `Vibration` |
| **Firebase Web Auth Persistence & Popup** | `src/services/firebase.js`, `AuthContext.jsx` | `getAuth()` default IndexedDB/localStorage + `signInWithPopup` Google OAuth | Use `initializeAuth(app, { persistence: getReactNativePersistence(AsyncStorage) })`; replace `signInWithPopup` with `@react-native-google-signin/google-signin` or `expo-auth-session` |
| **Desktop Touch Gate** | `src/utils/deviceSupport.js`, `TouchUnsupportedScreen.jsx` | Blocks coarse pointer / touch screens | **Must remove/bypass** on Android |
| **Bundler Env Vars** | `firebase.js`, `sandboxAccess.js` | `import.meta.env.VITE_*` | Migrate to `process.env.EXPO_PUBLIC_*` |

---

## 17. Android Compatibility Assessment

- **What Works Cleanly in JS/Hermes (`~45–50%` of codebase):**
  - Almost the entire `src/game/generation/`, `src/game/mechanics/`, `src/game/world/`, `src/game/engine/`, and `src/game/sandbox/` folders are pure standard ES modules with **zero DOM/Window imports**.
  - Pure procedural texture synthesis (`mazeSurfaceTextures.js`, `playerTextures.js`) builds `Uint8Array` buffers directly for `THREE.DataTexture` without HTML5 `<canvas>`, making it **immediately portable** into an `expo-gl` Three.js context.
  - Firebase Firestore data schemas (`cloudSaveService.js`, `cloudSettingsService.js`) and `firestore.rules` **already support touch fields** (`touchLookSensitivity`, `touchControls`, `touchHaptics`) without requiring server rule migration.
- **High-Friction / Heavy Adaptation Areas:**
  1. **3D Rendering (`expo-gl` + Three.js r187):** `MazeSceneEngine.js` relies on `THREE.WebGLRenderer`, `PMREMGenerator`/`RoomEnvironment`, and `onBeforeCompile` shaders using `dFdx`/`dFdy` (`mazeSurfaceTextures.js`) and vertex/fragment modifications (`shaftDepthShader.js`, `buildEnemy.js`). On Android `GLView`, GLSL ES 1.00 vs 3.00 derivative support (`OES_standard_derivatives`), `DataTexture` upload flags, and `PMREMGenerator` texture memory must be verified on real Adreno/Mali GPUs.
  2. **Procedural Audio Synthesis:** Because Hermes has no `AudioContext`, porting `HorrorAudioEngine.js` + `audioSynthesis.js` + `playerVocalSystem.js` requires choosing between an emerging RN Web Audio polyfill (`react-native-audio-api`) or pre-baking the synth recipes offline into looped/one-shot `.ogg` assets driven by `expo-audio` / `react-native-sound` + manual distance/stereo panning in JS.
  3. **Touch Ergonomics for Horror Survival:** Simultaneously sprinting, turning the camera smoothly, shining/toggling flashlight, triggering 4 manual abilities, pressing Primary Interact, and holding/carrying fallen rubble (`Right-Click` equivalent) requires careful two-thumb HUD choreography plus optional floating interact prompts (`CenterCrosshair` target tap).
  4. **Thermal & Memory Ceilings:** `51×51` mazes with 24 enemies, 40 hazards, 36 chunks, and `RoomEnvironment` PBR lighting can cause thermal throttling on mid-range Android devices unless `QUALITY_PRESETS` targets mobile DPR (`1.0–1.5`), caps shadows/dynamic lights, and uses `AppState` lifecycle pause/resource freeze on backgrounding.

---

## 18. Desktop-to-Android Feature Parity Matrix

| Feature / System | Classification | Source Modules | Rationale & Mobile Implementation Requirements |
|---|---|---|---|
| **Maze Generator, PRNG & Pathfinder** | `REUSE` | `mazeGenerator.js`, `mazeConfig.js`, `pathfinder.js`, `rng.js`, `*Placement.js`, `placementCoexistence.js`, `placementPreferences.js` | 100% pure JS; zero browser dependencies. Copy directly into shared domain package. |
| **World Coordinates, Collision & Movement Math** | `REUSE` | `worldCoords.js`, `gridCollision.js`, `propCollision.js`, `movement.js`, `gridBounds.js` | Pure math and grid/AABB/circle sweeps; directly reusable across touch velocity vectors. |
| **Game Reducer, Scoring, Timers & Progression** | `REUSE` | `gameReducer.js`, `scoring.js`, `levelProgression.js`, `collectiblesConfig.js`, `hidingConfig.js`, `wayfinder.js`, `runTimer.js`, `autosaveController.js`, `cloudSaveRestoration.js`, `elevatorLevelTransition.js`, `levelArrivalSequence.js`, `spawnSequenceStages.js`, `unsavedProgress.js` | Pure state and progression formulas. Retain exact constants for leaderboard/cloud-save parity. |
| **Enemy AI, Hiding & Hazard State Machines** | `REUSE` / `ADAPT` | `EnemyAgent.js`, `EnemyManager.js`, `HidingSpotAgent.js`, `HidingSpotManager.js`, `HazardAgent.js`, `HazardManager.js`, `HorrorDirector.js` | AI logic and timers are pure; decouple direct DOM/Web Audio callbacks into an event/bridge interface. |
| **Three.js Scene Graph, Builders & DataTextures** | `ADAPT` | `MazeSceneEngine.js`, `CameraRig.js`, `build*.js`, `*Controller.js`, `mazeSurfaceTextures.js`, `playerTextures.js`, `sharedResources.js`, `spatialChunking.js`, `highContrastOutlines.js` | Keep procedural geometry/animations/DataTextures; adapt `WebGLRenderer` canvas initialization to `expo-gl` (`GLView`), tune DPR/quality presets, and strip DOM `window`/`document` listeners. |
| **Custom Shaders & `RoomEnvironment` PBR** | `INVESTIGATE` | `shaftDepthShader.js`, `mazeSurfaceTextures.js` (`dFdx`/`dFdy`), `buildEnemy.js`, `MazeSceneEngine.js` (`PMREMGenerator`) | Test `three@0.187.0` inside `expo-gl` on physical Android (Adreno + Mali) for WebGL2 / `OES_standard_derivatives` and shader compile latency; provide non-derivative fallback if needed. |
| **Procedural Audio Engine & Vocals** | `INVESTIGATE` / `REBUILD` | `HorrorAudioEngine.js`, `audioSynthesis.js`, `playerVocalSystem.js`, `StartScreenAmbienceController.js`, `PauseMenuAmbienceController.js`, `sharedAudioContext.js` | Web Audio API is absent in Hermes. Spike `react-native-audio-api` first; fallback plan is pre-rendering procedural stems/SFX to `.ogg` banks + `expo-audio`/native mixer with JS stereo-pan attenuation. |
| **Player Input (Touch Controls vs Mouse/Keyboard)** | `REBUILD` | `useContinuousInput.js`, `viewportPointerCapture.js`, `MazeViewport3D.jsx` | Replace Pointer Lock + WASD with virtual left move/sprint thumbstick, right touch-look surface (`touchLookSensitivity`), contextual Interact / Carry / Drop / Flashlight / Ability buttons, and `BackHandler`. |
| **Desktop Touch-Block Gate** | **REMOVE** (`REBUILD` bypass) | `deviceSupport.js`, `TouchUnsupportedScreen.jsx` | Gate intentionally blocks touch devices on web. Exclude on Android and replace with responsive mobile viewport framing. |
| **UI Screens, Menus, HUD, Crosshair & Subtitles** | `REBUILD` | `App.jsx`, `StartScreen.jsx`, `PauseScreen.jsx`, `MazeViewport3D.jsx`, `CenterCrosshair.jsx`, `AudioSubtitlesOverlay.jsx`, `VictoryModal.jsx`, `SettingsView.jsx`, `SaveLoadView.jsx`, `AuthModal.jsx`, `src/styles/*.css` | Rewrite DOM/CSS into React Native `StyleSheet` + `SafeAreaView` + `Reanimated` overlays preserving *Lumen Vault* palette and fonts (`expo-font`). |
| **2D Corner Minimap (`Minimap3D`)** | `REBUILD` | `Minimap3D.jsx`, `src/game/mechanics/minimap.js` | Reuse fog-of-war/coordinate math from `minimap.js`; rebuild `<canvas>` drawing via `@shopify/react-native-skia` or `react-native-svg`. |
| **Firebase Auth, Cloud Saves & Settings Sync** | `ADAPT` | `firebase.js`, `AuthContext.jsx`, `cloudSaveService.js`, `cloudSettingsService.js`, `useCloudSettingsSync.js`, `persistence.js` | Reuse Firestore services/schemas verbatim; adapt Firebase Auth persistence (`AsyncStorage`), switch `signInWithPopup` to native Google Sign-In, swap `localStorage` for `MMKV`/`AsyncStorage`, and use `EXPO_PUBLIC_*` env vars. |
| **Haptics & Fullscreen / App Lifecycle** | `ADAPT` | `haptics.js`, `fullscreenController.js` | Swap `navigator.vibrate` -> `expo-haptics` (honoring `touchHaptics`); swap DOM fullscreen -> `expo-status-bar` / `expo-navigation-bar` + RN `AppState` pause/audio suspend. |
| **Developer Sandbox & Manual Grid Editor** | `DEFER` (Phase 7+) | `DeveloperSandboxView.jsx`, `ManualGridEditorModal.jsx`, `SandboxDiagnosticsModal.jsx`, `src/game/sandbox/*.js` | Keep pure sandbox logic (`sandboxConfig.js`, `sandboxDiagnostics.js`); defer touch UI port until core game loop and performance pass QA on Android. |
| **Legacy Powerups (`powerups.js`)** | `DEFER` / Ignore | `src/game/mechanics/powerups.js` | Obsolete 2D-era artifact (`wall_pass`/`coin_magnet`); keep only `magnetRemainingMs` reducer compatibility if needed, do not expose UI. |

---

## 19. Unresolved Technical Questions and Risks

1. **Three.js `0.187.0` + `expo-gl` Shader Compatibility (`HIGH RISK`):**
   - `mazeSurfaceTextures.js` uses `dFdx`/`dFdy` (`applyWorldSpaceConcreteShader`), and `MazeSceneEngine.js` initializes `RoomEnvironment` via `PMREMGenerator`. Does `expo-gl`'s current Android GLES3/WebGL2 shim compile `three@0.187.0`'s standard PBR + `onBeforeCompile` hooks cleanly without black textures or `OES_standard_derivatives` errors on mid-tier Adreno/Mali chipsets?
2. **Audio Synthesis Strategy (`HIGH RISK`):**
   - Should the Android port adopt `react-native-audio-api` (to preserve 100% of `audioSynthesis.js`'s dynamic generative horror curves, HRTF panning, and zero-asset footprint) OR extract/render `audioSynthesis.js` & `playerVocalSystem.js` offline via headless Chromium into compressed `.ogg` SFX/stems played by a lightweight native player? Needs an early audio spike benchmarking CPU cost and latency alongside `GLView`.
3. **Frame-Time & Thermal Budget on `51×51` Mazes (`MEDIUM-HIGH RISK`):**
   - Even with `spatialChunking.js` (36 chunks), high-density floors (24 enemies + 40 hazards + flashlight shadows + `60fps` RN bridge updates) could drop below 30 FPS on budget Android phones. Needs profiling of `MazeSceneEngine` HUD state emit frequency (throttle React HUD updates to 10–15 Hz while keeping 3D at 60 Hz) and testing whether `high` quality shadows/enemy lights should be locked or scaled down on mobile GPUs.
4. **Google OAuth Flow in Expo Android (`MEDIUM RISK`):**
   - Desktop uses `signInWithPopup`. Expo Go vs Development Build (EAS/prebuild) dictates whether `@react-native-google-signin/google-signin` or `expo-auth-session` + `GoogleAuthProvider.credential(idToken)` is required for Firebase Auth.
5. **Touch Carry / Hold / Clear Ergonomics (`MEDIUM RISK`):**
   - Desktop distinguishes Left-Click (Interact/Use) vs Right-Click (Grab/Carry/Drop rubble/pipes) while freely steering mouse look. Mobile UX must define clean contextual single-tap vs secondary Carry/Drop floating buttons + optional auto-aim assist (`centerCrosshairState.js`) for small valves/breakers.
6. **Minimap Rendering Overhead (`LOW-MEDIUM RISK`):**
   - Re-rendering `51×51` explored cells + blackout static + player/enemy blips in SVG every frame can bottleneck the RN JS thread; `@shopify/react-native-skia` or throttled `10 Hz` updates should be evaluated early.

---

## 20. Recommended Android Development Sequence

1. **Phase 0 — Architecture & Spikes (Before Feature Porting):**
   - Scaffold Expo Android project (prefer Expo Development Build / CNG over Expo Go due to native GL, Audio, MMKV, and Google Sign-In needs).
   - **Spike A (`expo-gl` + `three@0.187.0`):** Render a test `3×3` maze chunk using `MazeSceneEngine` builders, `DataTexture`, `RoomEnvironment`, and `shaftDepthShader.js`/`applyWorldSpaceConcreteShader` on a real Android device; log compile times and FPS.
   - **Spike B (Audio):** Benchmark `react-native-audio-api` vs pre-rendered `.ogg` bank playback for simultaneous thunderstorm bed + footsteps + enemy spatial cues.
2. **Phase 1 — Shared Pure-JS Domain Extraction:**
   - Port pure modules from `src/game/generation/`, `src/game/mechanics/`, `src/game/world/`, `src/game/engine/`, and `src/utils/rng.js` cleanly with zero DOM globals; run parity unit checks against desktop seed outputs (`getLevelSeed`).
3. **Phase 2 — Core Storage, Auth & Settings Foundation:**
   - Implement `MMKV`/`AsyncStorage` adapter for `persistence.js`, configure Firebase (`initializeAuth` + `AsyncStorage` + `EXPO_PUBLIC_*`), wire `cloudSettingsService.js` / `useCloudSettingsSync.js` (exposing existing `touchLookSensitivity`, `touchControls`, `touchHaptics`), and integrate native Google Sign-In + Email Auth.
4. **Phase 3 — 3D Viewport, Camera & Touch Input Loop:**
   - Mount `GLView` (`MazeViewport3D` equivalent) with `CameraRig` (both `1P` and `3P`, adaptive vertical FOV), left virtual thumbstick + sprint threshold, right touch-drag camera look, `expo-haptics` feedback, and `AppState` pause/suspend handling. Keep HUD polling throttled (`~10–15 Hz`).
5. **Phase 4 — Full Gameplay Systems Integration:**
   - Enable `EnemyManager` (Wraith, Phantom, Revenant), all 8 `HidingSpotManager` controllers, all 10 `HazardManager` clearing/carry workflows (binding contextual Primary/Secondary touch buttons), all 12 collectibles + slots `1–4`, `HorrorDirector`, and elevator start/exit cutscenes.
6. **Phase 5 — Audio, Minimap, Subtitles & Complete UI:**
   - Implement chosen audio backend with 4-bus mixer (`master`, `ambience`, `effects`, `music`), `Minimap3D` via Skia/SVG, `AudioSubtitlesOverlay`, `StartScreen` (bundled backdrop + local `Space Grotesk`/`Inter`/`JetBrains Mono` via `expo-font`), `PauseScreen`, `SaveLoadView`, `VictoryModal`, and full Accessibility (`reducedMotion`, `highContrast`).
7. **Phase 6 — Performance Tuning, QA & Optional Sandbox:**
   - Profile Adreno/Mali thermals on `51×51` Level 26+ runs (`24` enemies, `40` hazards), validate Firestore cloud save round-trip interoperability between Desktop and Android builds, and optionally expose `DeveloperSandboxView` behind a dev build flag.

---

## 21. Verified Source References

- **Build, Metadata & Rules:** `package.json`, `index.html`, `metadata.json`, `.env.example`, `firebase.json`, `firestore.rules`, `vite.config.js`, `eslint.config.js`, `README.md`
- **Engine, World & Progression:** `src/App.jsx`, `src/game/engine/gameReducer.js`, `src/game/engine/autosaveController.js`, `src/game/engine/cloudSaveRestoration.js`, `src/game/engine/elevatorLevelTransition.js`, `src/game/engine/levelArrivalSequence.js`, `src/game/engine/spawnSequenceStages.js`, `src/game/engine/unsavedProgress.js`, `src/game/world/worldCoords.js`, `src/game/world/gridCollision.js`, `src/game/world/propCollision.js`
- **Mechanics & Generation:** `src/game/mechanics/movement.js`, `src/game/mechanics/levelProgression.js`, `src/game/mechanics/scoring.js`, `src/game/mechanics/collectiblesConfig.js`, `src/game/mechanics/hidingConfig.js`, `src/game/mechanics/minimap.js`, `src/game/mechanics/runTimer.js`, `src/game/mechanics/wayfinder.js`, `src/game/mechanics/gridBounds.js`, `src/game/mechanics/powerups.js`, `src/game/generation/mazeConfig.js`, `src/game/generation/mazeGenerator.js`, `src/game/generation/pathfinder.js`, `src/game/generation/hazardTypes.js`, `src/game/generation/enemyPlacement.js`, `src/game/generation/hazardPlacement.js`, `src/game/generation/hidingSpotPlacement.js`, `src/game/generation/collectiblePlacement.js`, `src/game/generation/keycardPlacement.js`, `src/game/generation/environmentalPropPlacement.js`, `src/game/generation/placementCoexistence.js`, `src/game/generation/placementPreferences.js`
- **3D Scene, Shaders, AI & Audio:** `src/game/three/threeConfig.js`, `src/game/three/MazeSceneEngine.js`, `src/game/three/CameraRig.js`, `src/game/three/EnemyAgent.js`, `src/game/three/EnemyManager.js`, `src/game/three/HidingSpotAgent.js`, `src/game/three/HidingSpotManager.js`, `src/game/three/HazardAgent.js`, `src/game/three/HazardManager.js`, `src/game/three/HorrorDirector.js`, `src/game/three/HorrorAudioEngine.js`, `src/game/three/audioSynthesis.js`, `src/game/three/playerVocalSystem.js`, `src/game/three/sharedAudioContext.js`, `src/game/three/StartScreenAmbienceController.js`, `src/game/three/PauseMenuAmbienceController.js`, `src/game/three/shaftDepthShader.js`, `src/game/three/highContrastOutlines.js`, `src/game/three/mazeSurfaceTextures.js`, `src/game/three/playerTextures.js`, `src/game/three/spatialChunking.js`, `src/game/three/sharedResources.js`, `src/game/three/viewportPointerCapture.js`, `src/game/three/fullscreenController.js`
- **UI, Services, Hooks & Sandbox:** `src/components/game/MazeViewport3D.jsx`, `src/components/game/Minimap3D.jsx`, `src/components/game/StartScreen.jsx`, `src/components/game/PauseScreen.jsx`, `src/components/game/VictoryModal.jsx`, `src/components/game/CenterCrosshair.jsx`, `src/components/game/AudioSubtitlesOverlay.jsx`, `src/components/gate/TouchUnsupportedScreen.jsx`, `src/components/settings/SettingsView.jsx`, `src/components/settings/settingsConfig.js`, `src/components/settings/useSettingsViewController.js`, `src/components/save/SaveLoadView.jsx`, `src/components/auth/AuthModal.jsx`, `src/components/sandbox/DeveloperSandboxView.jsx`, `src/components/sandbox/ManualGridEditorModal.jsx`, `src/components/sandbox/SandboxDiagnosticsModal.jsx`, `src/game/sandbox/sandboxConfig.js`, `src/game/sandbox/sandboxAccess.js`, `src/game/sandbox/sandboxDiagnostics.js`, `src/game/sandbox/sandboxSession.js`, `src/game/sandbox/sandboxTopology.js`, `src/services/firebase.js`, `src/services/cloudSaveService.js`, `src/services/cloudSettingsService.js`, `src/context/AuthContext.jsx`, `src/hooks/useCloudSettingsSync.js`, `src/hooks/useContinuousInput.js`, `src/utils/persistence.js`, `src/utils/deviceSupport.js`, `src/utils/haptics.js`, `src/styles/tokens.css`, `src/styles/global.css`
