# THE ABYSS — Deep Technical Porting Specification (Desktop React + Three.js to React Native + Expo Android)

**Document ID:** `THE-ABYSS-DESKTOP-TO-ANDROID-DEEP-TECHNICAL-CONTEXT-EXTRACTION-002`  
**Authoritative Codebase:** Desktop React `^19.3.1` + Vite `^8.3.6` + Three.js `^0.187.0` + Firebase `^13.4.0` (`package.json` name: `the-abyss`, `metadata.json` name: `The Abyss`)  
**First-Level Companion Reference:** `/MOBILE_PORTING_CONTEXT.md` (`THE-ABYSS-DESKTOP-TO-ANDROID-COMPLETE-CONTEXT-EXTRACTION-001`)  
**Target Platform:** Separate React Native + Expo Android Application (APK / AAB)  
**Verification Standard:** Every file path, exported symbol, signature, numeric constant, Firestore rule constraint, and dependency claim in this specification is verified directly against the desktop source tree. Proposed mobile-only additions are tagged `[PROPOSED]`. Platform runtime assumptions requiring physical Android hardware verification are categorized explicitly in Sections 18 and 22.

---

## 1. Source Inspection Verification & Discrepancies vs `MOBILE_PORTING_CONTEXT.md`

Deep line-by-line inspection across all 167 `src/` files, `firestore.rules`, `package.json`, `index.html`, `metadata.json`, `firebase.json`, `vite.config.js`, and `public/favicon.svg` identified **10 factual discrepancies or overstatements** in `/MOBILE_PORTING_CONTEXT.md` that must be corrected before Android engineering begins:

| # | Topic | Claim in `MOBILE_PORTING_CONTEXT.md` | Verified Source Reality | Source Proof & Line Range |
|---|---|---|---|---|
| **D1** | **Authentication Providers** | Lines 36 & 343 claim Desktop implements **Google OAuth (`signInWithPopup` / `GoogleAuthProvider`)** and **password reset (`sendPasswordResetEmail`)**. | **FALSE.** Zero occurrences of `GoogleAuthProvider`, `signInWithPopup`, or `sendPasswordResetEmail` exist anywhere in `src/`. Desktop Firebase Auth implements **only** Email/Password (`signInWithEmailAndPassword`, `createUserWithEmailAndPassword`), Anonymous Guest (`signInAnonymously`), Guest-to-Email Upgrade (`linkWithCredential` + `EmailAuthProvider.credential`), `onAuthStateChanged`, and `signOut`. Android does **not** require `@react-native-google-signin/google-signin` for desktop parity. | `src/context/AuthContext.jsx` (lines 6–15, 98–215), `src/components/auth/AuthModal.jsx`, `src/context/authErrors.js` |
| **D2** | **Canonical Settings Schema v2 Field Names & Removed Phantom Keys** | Lines 326–332 list `brightness`, `gamma`, `fov`, `showMinimap`, `showCrosshair`, `showTimer`, `showDebugHud`, `masterVolume`, `audioSubtitles`, and `thirdPersonCameraDistance` inside `DEFAULT_SETTINGS`. | **INACCURATE.** `SETTINGS_SCHEMA_VERSION = 2` (`extractCanonicalSettings` + `firestore.rules`) defines exact 4-category schema: `audio` (`master`, `ambience`, `effects`, `music`, `muted`, `spatialAudio`, `footstepEchoes`, `subtitles`), `controls` (`mouseSensitivity`, `touchLookSensitivity`, `invertY`, `touchControls`, `touchHaptics`, `keyBindings`), `graphics` (`qualityPreset`, `antialias`, `volumetricFog`, `particlesEnabled`, `highContrast`), `gameplay` (`cameraMode`, `thirdPersonCameraMode`, `fieldOfView`, `cameraShake`, `scareIntensity`, `visualScaresEnabled`, `reducedMotion`, `wayfinderGuide`, `autosaveEnabled`). `brightness`, `gamma`, `showMinimap`, `showCrosshair`, `showTimer`, and `showDebugHud` do **not** exist in persisted settings (`Minimap3D`, `CenterCrosshair`, and run timer are always-active HUD elements). `thirdPersonCameraDistance` is an in-session camera preset cycled via `V` (`close`/`medium`/`far`), not stored in `preferences`. | `src/utils/persistence.js` (lines 16–51, 258–495, 570–616), `src/services/cloudSettingsService.js` (lines 46–105), `firestore.rules` (lines 380–629), `src/game/three/threeConfig.js` (lines 118–167, 639–696) |
| **D3** | **Touch Haptics Setting Presence** | Line 332 notes `touchHaptics` under touch-ready fields. | Confirmed present inside canonical `controls.touchHaptics` (`boolean`, default `true`) in `persistence.js`, `cloudSettingsService.js`, and `firestore.rules` line 521/536 (`SettingsView` / `useSettingsViewController` expose touch UI controls). | `src/utils/persistence.js` (line 267, 405–410, 594), `firestore.rules` (lines 521, 536) |
| **D4** | **Web Audio API `AudioWorklet` Reference** | Line 394 lists `AudioWorklet` among Web Audio API nodes used. | **UNFOUND.** Zero `AudioWorklet` or `ScriptProcessorNode` calls exist anywhere in `src/game/three/`. Audio synthesis uses strictly standard Web Audio nodes (`AudioContext`, `OscillatorNode`, `AudioBufferSourceNode`, `BiquadFilterNode`, `GainNode`, `DelayNode`, `ConvolverNode`, `PannerNode`, `DynamicsCompressorNode`, `WaveShaperNode`). | `src/game/three/audioSynthesis.js`, `src/game/three/HorrorAudioEngine.js` (lines 1–6056) |
| **D5** | **Hiding Spot Flashlight Metrics & Labels** | Lines 198–205 list approximate `flashlightExposureRate` and `flashlightDetectRadius` values (`elevated_platform: 0.50`, `pipe_crawlspace: 0.50/7.2`, `machinery_hiding: 0.55/7.5`, `wall_alcove: 0.60/8.0`, `heavy_industrial_curtains: 0.55/8.0`, `storage_shelves: 0.55/8.0`) and omits subtle damping differences. | Exact verified `HIDING_SPOT_CONFIG` values differ: `elevated_platform` (`0.52 / 9.5 m`, `noiseDamping: 0.85`), `pipe_crawlspace` (`0.42 / 7.2 m`, `noiseDamping: 0.65`), `machinery_hiding` (`0.46 / 8.0 m`, `noiseDamping: 0.52`), `wall_alcove` (`0.56 / 9.8 m`, `noiseDamping: 0.88`), `heavy_industrial_curtains` (`0.54 / 9.2 m`, `noiseDamping: 0.72`), `storage_shelves` (`0.50 / 8.8 m`, `noiseDamping: 0.80`). Also `HowToPlayContent.jsx` refers to `'Metal Lockers'`, whereas `hidingConfig.js` defines `label: 'Metal Cupboard'` (`shortLabel: 'Locker'`). | `src/game/mechanics/hidingConfig.js` (lines 37–514) |
| **D6** | **Developer Sandbox Capabilities** | Line 362 states sandbox allows *"custom grid sizes... god-mode / visibility / spawn toggles, and jumping to arbitrary level parameters"*. | **OVERSTATED.** `createStartSandboxAction` hardcodes `level = DEFAULT_INITIAL_LEVEL` (`1`). There are **no** custom grid-size sliders, **no** god-mode/invulnerability toggle, and **no** level-jump UI. Sandbox provides: seed (`1..2147483647` or `null`), presets, per-category toggles/quantities/placement modes (`Auto`/`Preference`/`Manual`/`Hybrid`) + `allowPreferenceFallback`, 2D manual grid coordinate placement (`ManualGridEditorModal`), JSON config export/import, live telemetry (`SandboxDiagnosticsModal`, `F1`/`Shift+D`), and a dev brightness toggle (`L` vs dev light override). | `src/game/engine/gameReducer.js` (lines 329–372), `src/game/sandbox/sandboxConfig.js`, `src/game/sandbox/sandboxSession.js`, `src/components/sandbox/DeveloperSandboxView.jsx` |
| **D7** | **Star Rating `0★` Threshold Rule** | Line 271 simplifies stars to `>= 0.14 -> 1★, < 0.14 or missing keycards -> 0★`. | **NUANCED.** In `calculateRunScore()`, `0★` is awarded only if: (a) missing required keycards (`objectivesEnabled && keysCollected < totalKeys`), OR (b) signed score ratio `< 0`, OR (c) `options.allowZeroStars === true` when `< 0.14`, OR (d) heavy damage slump (`(damageTaken > 0 \|\| hitsTaken > 0) && performanceRatio < 0.14 && timeRatio >= 2.75`). Otherwise, any valid completion in `[0, 0.42)` grants **1★** (`minFloorStars`). | `src/game/mechanics/scoring.js` (lines 28–35, complete star calculation logic) |
| **D8** | **Collectible Score Value Nuance** | Line 240 notes `+100` base / `+125` per shard. | Confirmed two distinct constants: `COLLECTIBLE_CONFIG.soul_shards.scoreValue = 100` in `collectiblesConfig.js` (used if an isolated helper reads item config), whereas runtime scoring (`gameReducer.js` via `getShardBonusValue`) uses `STANDARD_SCORE_WEIGHTS.perShardBonus = 125` and `STANDARD_SCORE_WEIGHTS.perCollectibleBonus = 100` for non-shard collectibles. | `src/game/mechanics/collectiblesConfig.js` (line 62), `src/game/mechanics/scoring.js` (lines 21–22, 79–95) |
| **D9** | **Muted Text Token Hex** | Line 16 lists `--color-text-muted` as `#64748B`. | **INCORRECT.** `src/styles/tokens.css` line 26 sets `--color-text-muted: #90A3B5;` (lightened slate for WCAG contrast on `#0C121C`/`#182334`). | `src/styles/tokens.css` (line 26) |
| **D10** | **Repository File Count** | Line 53 states "Total tracked project source files: 144 files". | Verified workspace count is **167 files under `src/`** plus **12 root/public files** (`179` files excluding `node_modules` and the generated markdown docs). | Filesystem audit (`find src -type f` = 167) |

---

## 2. Complete Game Engine Architecture & Integration Contracts

The imperative 3D engine lives in `src/game/three/MazeSceneEngine.js` (9,032 lines) and is hosted by `src/components/game/MazeViewport3D.jsx` (2,787 lines). React state transitions live in `src/App.jsx` (2,858 lines) + `src/game/engine/gameReducer.js` (2,586 lines).

### 2.1 `MazeSceneEngine` Constructor & Initialization Sequence

**Signature (`MazeSceneEngine.js:401`):**
```js
constructor(canvasHost, config = {})
```
- **DOM Requirement (Browser Blocker):** Asserts `canvasHost && typeof canvasHost.appendChild === 'function'`. Calls `canvasHost.getBoundingClientRect()` / `.clientWidth` / `.clientHeight` and appends `this.renderer.domElement`.
- **Execution Order inside Constructor (`lines 401–985`):**
  1. **Hardware & Profile Detection (`lines 415–435`):** Calls `detectSoftwareWebGL()` (creates offscreen `<canvas>`, checks `WEBGL_debug_renderer_info` for `SwiftShader|llvmpipe|softpipe|Software|Basic Render`) and `detectLowPerformanceDevice()` (inspects `navigator.hardwareConcurrency`, `navigator.deviceMemory <= 4`, mobile UA, `(pointer: coarse)`). Resolves `performanceProfile` (`pixelRatioCap`, `particleCount`, `maxEnemyLights`, `antialias`, `particlesEnabled`, `shadowsEnabled`, `shadowMapSize`).
  2. **Shared Pool Acquisition (`line 436`):** `acquireSharedPools(this)` (`src/game/three/sharedResources.js`) registers engine reference count for pooled geometries/textures.
  3. **Subsystem Controllers & Sequences (`lines 532–555`):** Instantiates `PlayerAnimator`, 10 hazard aftermath/clearing controllers (`CeilingRubbleController`, `RottenFurnitureController`, `FallingPipesController`, `SteamRepairController`, `ElectricalWiringController`, `FloorGrateController`, `WallCollapseController`, `FallingWaterTankController`, `FallingSuspendedMachineryController`, `FallingVentilationDuctController`), `EnvironmentalFurnitureController`, 8 hiding controllers (`MetalCupboardHidingController`, `ElevatedPlatformHidingController`, `PipeCrawlspaceHidingController`, `MachineryHidingController`, `WallAlcoveHidingController`, `HeavyCurtainsHidingController`, `FloorHatchHidingController`, `StorageShelvesHidingController`), `ElevatorExitSequence`, and `ElevatorExtractionSequence`.
  4. **State & Callback Wiring (`lines 586–765`):** Stores callbacks (`onFrame`, `onStealthChange`, `onHorrorEvent`, `onPlayerDamage`, `onCollectItem`, `onCollectKeycard`, `onGameOver`, `onFlashlightChange`, `onCameraDistanceChange`, `onSpawnSequenceChange`, `onExtractionSequenceChange`, `onExtractionComplete`, `onHidingDenied`) and allocates zero-GC scratch structs (`_framePayload`, `_stealthSnapshot`, `_motionSample`, `_audioUpdateContext`, `_flashlightShadowCache`).
  5. **Scene & Core Managers (`lines 820–841`):** Creates `THREE.Scene()`, `CollectibleManager`, `EnemyManager`, `HazardManager`, `HidingSpotManager` (wires `_tryHandleHidingDenial` validator), and `HorrorAudioEngine`.
  6. **PerspectiveCamera & `CameraRig` (`lines 843–885`):** Computes aspect-aware vertical FOV (`resolveAspectAwareVerticalFov`), constructs `PerspectiveCamera(fov, aspect, near=0.1, far=400)` with `rotation.order = 'YXZ'`, wraps in `CameraRig`.
  7. **Vitals, Flashlight & Spirit Lantern Light (`lines 887–920`):** Initializes stamina (`max=100`, drain `32/s`, regen `42/s`, exhaustion recovery threshold `35`, delay `0.7s`), flashlight (`battery=100`, drain `4.0/s`, recharge `12.0/s`, `SpotLight(0xfff9e6, 0, 48, Math.PI*0.31, 0.62, 1.35)` on `flashlightRig`), and `_spiritLanternLight = PointLight(0xfde68a, 0, 42, 1.3)`.
  8. **Environment & Atmosphere (`lines 922–932`):** Calls `this.setEnvironment(initialEnvConfig)` -> `buildEnvironment()` + `applyEnvironmentToScene()`.
  9. **`HorrorDirector` (`lines 934–961`):** Instantiates psychological scare scheduler wired to `scene`, `audioEngine`, and `_environment`.
  10. **`WebGLRenderer` & Initial Resize (`lines 963–980`):** Creates `THREE.WebGLRenderer({ antialias, powerPreference: 'high-performance' })`, calls `this.resize(initialWidth, initialHeight)`, appends canvas to `canvasHost`. Note: `_syncEnvironmentMap(renderer)` uses `PMREMGenerator` + `RoomEnvironment` (`scene.environmentIntensity = 0.13`).

### 2.2 Per-Frame Execution Sequence (`stepFrame(delta, options)` — `lines 7611–8668`)

Frame pacing (`start()`, `lines 8670–8726`) uses `requestAnimationFrame` on hardware GPUs (or adaptive `setTimeout` when `isSoftwareGl === true`) and clamps raw frame delta:
```js
const delta = Math.min(0.05, Math.max(0, (now - this._lastTimestamp) / 1000)) // Max 50ms / >=20 FPS physics step
```
If `isDisposed || isPaused`, `stepFrame` clears per-tick motion flags and returns `false` without advancing simulation or rendering.

**Strict Per-Frame Ordering Dependencies inside `stepFrame`:**
1. **Combat & Status Timers (`lines 7631–7656`):**
   - Decrements `damageImmunityTimer` (post-hit `1.2s` i-frames), `damageFeedbackTimer` (`0.55s` vignette flash), `_hazardSlowdownTimer` (`waterTank` surge recovery).
   - Decays `cameraShakeIntensity` at `0.95/s`; applies sinusoidal/random `shakeZ` roll unless `!cameraShakeEnabled || reducedMotion`.
2. **Branch A — Spawn Elevator Descent (`if spawnActive`, `lines 7662–7791`):**
   - Advances `_elevatorExitSequence.update(safeDelta)`, updates start elevator cab Y/vibration/landing dust, triggers `onStartElevatorDescent` & `onStartElevatorImpact` SFX, positions player/camera, updates `PlayerAnimator`, locks player input.
3. **Branch B — Extraction Elevator Departure (`else if extractionActive`, `lines 7792–7916`):**
   - Advances `_elevatorExtractionSequence.update(safeDelta)`, plays door close / lock pause / depart SFX + vibration shake, updates `PlayerAnimator` inside ascending cab, fires pending cell-change + `onExtractionComplete` when `extState.completed`.
4. **Branch C — Normal Live Gameplay (`else`, `lines 7918–8238`):**
   - Reads `_inputSource()` -> executes **`this.stepMovement(inputState, safeDelta, { updateAnimation: false })`**: resolves planar movement, sprinting stamina drain, wall/prop swept sub-step collisions (`moveWithSubsteps`), C1 pipe step-over height sampling, footsteps, sound emission (`emitSound`), and cell change dispatch.
   - Runs `_updatePlayerVerticalGrounding(safeDelta)` if off-ground (`gravity = 24.0 m/s²`, `maxFallSpeed = 12.0 m/s`, `stepUp/Down = 6.0 m/s`).
   - Updates all **10 hazard aftermath/clearing controllers** (`rubbleController` ... `ventilationDuctController`) and applies any controller-driven first-person eye offsets (`furnitureController`, `pipesController`, `floorGrateController`, `wallCollapseController`, `waterTankController`, `suspendedMachineryController`, `ventilationDuctController`).
   - Updates all **8 hiding spot controllers** (`metalCupboardController` ... `storageShelvesController`).
   - Calls `_enforceMidEntryRevenantThreatCancellation()` to abort hiding entry if a Revenant/Phantom gains sight mid-animation.
   - Populates `_motionSample` payload from all 18 controllers and steps `this._playerAnimator.update(safeDelta, this._motionSample)`.
   - Syncs carried debris/pipe meshes (`rubbleController.syncCarriedMeshToHands()`, `pipesController.syncCarriedMeshToHands()`).
5. **Collectibles & Physical Pickups (`lines 8248–8285`):**
   - Computes `sequenceProtected = spawnActive || extractionActive || levelTransitionActive || arrivalActive`.
   - Calls `collectibleManager.update(...)` with swept capsule segment (`prevPickupPos` -> `_playerWorldPos`, `radius=0.75`, `height=1.78`) to trigger `_handlePhysicalCollectibleContact` (`item` or `keycard`) and Spectral Compass magnetic shard attraction.
6. **Elevator Idle Visuals, Stamina Regen & Battery (`lines 8287–8317`):**
   - Updates start elevator dust decay & exit gate pulse.
   - If not sprinting: counts down `recoveryDelayTimer` (`0.7s`) then regenerates `stamina += 42 * safeDelta`; clears `isExhausted` once `stamina >= 35`.
   - Drains `battery` (`4.0/s`) if flashlight lit (auto-offs at `0` with click SFX + callback) or recharges (`12.0/s`) while off.
7. **React HUD Frame Callback (`lines 8327–8356`):**
   - Invokes `this._onFrame(payload)` with zero-alloc reused `_framePayload` (drives direct DOM ref bars + `Minimap3D.syncFrame` in `MazeViewport3D.jsx` without React re-render).
8. **Flashlight Visuals & Low-Battery Flicker (`lines 8358–8377`):**
   - Decays `_soundEvent` timer; applies `ACTIVE_FLASHLIGHT_INTENSITY` (`11.5`) or low-battery flicker when `battery < 25`.
9. **Hiding Spot Manager Update (`lines 8379–8456`):**
   - Advances stay-duration timer, flashlight leak exposure, warning threshold (`0.70–0.78`), auto-ejection when `>= 1.0`, and syncs dynamic colliders when occupancy changes. Builds `hidingPerception` snapshot for enemy AI.
10. **Enemy AI Update (`lines 8458–8505`):**
    - Skipped when `sequenceProtected`. Calls `enemyManager.update(...)` with player pose, motion, `hidingPerception`, `activeEffects`, and `_soundEvent`. Processes `attackHits` (`_abortAnyEnteringHidingController` + `this.applyDamage`) and mid-entry threat cancellation.
11. **Hazard Manager Update (`lines 8507–8550`):**
    - Advances `dormant -> warning -> active -> disabled` hazard FSM; syncs dynamic hazard colliders (`allowPushOut: !sequenceProtected`); emits noise on triggered hazards; applies `damage` and `movementEffects` (`0.62x` slowdown on water tank surge).
12. **Stealth Snapshot, CameraRig Final Update & Carried Mesh Sync (`lines 8552–8563`):**
    - Calls `_notifyStealthChange(false)` (only pushes to React when interaction/hiding fields change!).
    - Steps `this.cameraRig.update(safeDelta)` (smooth follow, wall collision sweep, hiding cutaway camera, arrival blending), re-syncs carried objects in hand space, updates `_syncFlashlightRig()`.
13. **HorrorDirector & Lighting Atmosphere (`lines 8565–8614`):**
    - Steps `horrorDirector.update(...)`, updates extraction shaft darkness / Spirit Lantern glow / fog density, `stepEnvironmentAtmosphere()`, `_syncCeilingLights()` (top-4 proximity lights + 0–1 overhead shadow light), `stepWaterTankDecoys()`, and `_updateFlashlightShadowCache()`.
14. **Ambient Furniture (`lines 8616–8626`):**
    - Steps `environmentalFurnitureController.update(safeDelta, _playerWorldPos)` (creaking lockers/chairs/valves).
15. **Audio Engine Update (`lines 8628–8649`):**
    - Steps `audioEngine.update(safeDelta, audioCtx)` (3D listener pose, footsteps, vocals, adaptive music, enemy cues, hazard sounds, ceiling hums).
16. **Scene Culling & WebGL Render (`lines 8651–8653`):**
    - `renderFrame()` -> `_applyFogDistanceCulling()` (hides spatial chunks & entities beyond 48–68m fog wall) -> `renderer.render(scene, camera)` -> `_restoreFogDistanceCulling()`.

### 2.3 Dependency Map

```
App.jsx (useReducer: gameReducer.js)
  └─ MazeViewport3D.jsx (DOM canvasHost, Keyboard/Mouse/PointerLock listeners, 2D Minimap, Audio Subtitle queue)
       └─ MazeSceneEngine.js (Orchestrator)
            ├── Pure World / Mechanics (Port-Ready JS):
            │     ├── worldCoords.js, gridCollision.js, propCollision.js
            │     └── pathfinder.js, movement.js, collectiblesConfig.js, hidingConfig.js, levelProgression.js
            ├── Scene & Lighting Builders:
            │     ├── threeConfig.js, sharedResources.js, spatialChunking.js, geometryOptimization.js
            │     ├── buildEnvironment.js, undergroundBackdrop.js, mazeSurfaceTextures.js, shaftDepthShader.js
            │     ├── buildMazeMeshes.js, buildMazeCeiling.js, buildCeilingLights.js, buildCeilingElectrical.js, buildCeilingVents.js
            │     ├── buildElevators.js, buildElevatorShafts.js, buildEnvironmentalProps.js, buildStructuralDeterioration.js
            │     └── highContrastOutlines.js
            ├── Player & Camera:
            │     └── CameraRig.js, buildPlayer.js, playerGeometry.js, playerTextures.js, PlayerAnimator.js
            ├── Simulation Managers & Interactive Controllers:
            │     ├── CollectibleManager.js (+ buildCollectibles.js, collectiblePickup.js)
            │     ├── EnemyManager.js (+ EnemyAgent.js, buildEnemy.js, wraith/phantom/revenantGeometry.js)
            │     ├── HidingSpotManager.js (+ HidingSpotAgent.js, buildHidingSpots.js, 8 HidingControllers)
            │     ├── HazardManager.js (+ HazardAgent.js, buildHazards.js, hazardProximity.js, 10 HazardControllers, EnvironmentalFurnitureController.js)
            │     └── ElevatorExitSequence.js, ElevatorExtractionSequence.js
            ├── Psychological Horror:
            │     └── HorrorDirector.js (depends on Scene, AudioEngine, Environment)
            └── Procedural Web Audio (Browser-Only):
                  └── HorrorAudioEngine.js -> audioSynthesis.js, playerVocalSystem.js, sharedAudioContext.js
```

### 2.4 Browser-Specific Blockers Preventing Direct React Native Execution

| Blocker Category | Desktop Source Modules | Specific Browser API / Dependency | Required Android / Expo Replacement |
|---|---|---|---|
| **DOM Canvas Host & Resize** | `MazeSceneEngine.js`, `MazeViewport3D.jsx` | `canvasHost.appendChild`, `document.createElement('canvas')`, `ResizeObserver`, `window.devicePixelRatio` | `GLView` (`expo-gl`) providing WebGL context via `onContextCreate(gl)`; RN `onLayout` + `PixelRatio.get()` |
| **WebGL Renderer Construction** | `MazeSceneEngine.js:1289` | `new THREE.WebGLRenderer({ canvas, antialias })` | `expo-three` `Renderer({ gl })` or direct `WebGLRenderer({ context: gl, canvas: mockCanvas })` + `gl.endFrameEXP()` |
| **Pointer Lock & Mouse Look** | `viewportPointerCapture.js`, `fullscreenController.js`, `MazeViewport3D.jsx` | `requestPointerLock()`, `document.pointerLockElement`, `movementX/Y`, `requestFullscreen()` | Remove completely; use RN `PanResponder` / `react-native-gesture-handler` right-half touch-drag look + `expo-status-bar` / `expo-navigation-bar` |
| **Keyboard & Click Input** | `useContinuousInput.js`, `MazeViewport3D.jsx` | `window.addEventListener('keydown'/'keyup'/'blur')`, `button === 0 / 2` | Virtual dual-thumb controls + touch interact/ability HUD buttons; Android hardware back via `BackHandler` |
| **Web Audio API Synthesis** | `sharedAudioContext.js`, `HorrorAudioEngine.js`, `audioSynthesis.js`, `*AmbienceController.js` | `window.AudioContext`, `ConvolverNode`, `PannerNode`, `OscillatorNode`, `DynamicsCompressorNode` | Unavailable natively in Hermes. Use `react-native-audio-api` (requires RN compatibility validation) OR offline-baked WAV/OGG/M4A asset banks played via `expo-audio` / native C++ Oboe |
| **HTML5 2D Canvas Radar** | `Minimap3D.jsx` | `<canvas>` + `getContext('2d')` (`fillRect`, `arc`, `stroke`, `createRadialGradient`) | `@shopify/react-native-skia` (`Canvas`) or `react-native-svg` |
| **Viewport & Storage / Haptics** | `persistence.js`, `haptics.js`, `deviceSupport.js`, `useCloudSettingsSync.js` | `window.localStorage`, `window.matchMedia`, `navigator.vibrate`, `navigator.onLine`, `PointerEvent` coarse gate | `react-native-mmkv` (sync) or `@react-native-async-storage/async-storage`; `expo-haptics`; `AccessibilityInfo.isReduceMotionEnabled()`; delete `TouchUnsupportedScreen` gate |

---

## 3. Complete Game State & Reducer Contracts

`src/game/engine/gameReducer.js` is the authoritative React-side progression, inventory, scoring, and objective state machine. Real-time continuous transforms (`x, y, z, yaw, pitch`, stamina, flashlight active state, AI positions, hiding exposure) deliberately bypass the reducer to prevent 60Hz React re-renders.

### 3.1 Complete `gameReducer` State Shape (`buildStateFromMaze`, lines 484–535)

| Field | Type | Default / Initial Value | Owner (Engine vs React Reducer) | Persisted in Cloud Save v1? |
|---|---|---|---|---|
| `gameMode` | `'standard' \| 'sandbox'` | `'standard'` | Reducer | Yes (`'standard'` only) |
| `isSandbox` | `boolean` | `false` | Reducer | No (sandbox saves blocked) |
| `sandboxConfig`, `sandboxPayload` | `object \| null` | `null` | Reducer | No |
| `currentLevel` | `number` (`>= 1`) | `1` | Reducer | Yes |
| `completedLevel`, `completedRunId` | `number \| null` | `null` | Reducer | No |
| `levelsCompleted` | `number` (`>= 0`) | `0` | Reducer | Yes |
| `highestLevelReached` | `number` (`>= 1`) | `1` | Reducer | Yes |
| `baseSeed` | `number` (`100000..999999`) | `409217` (`INITIAL_SEED`) | Reducer | Yes |
| `seed` | `number \| string` | `getLevelSeed(level, baseSeed)` | Reducer | Yes |
| `maze` | `object` (`{ grid, start, exit, rows, cols, braidFactor, pathCells, collectibles, keycards, hazards, hidingSpots, enemies, props, placementReport }`) | Generated 11×11 maze | Reducer + read by Engine | **NO** (regenerated deterministically) |
| `playerPos` | `{ row: number, col: number }` | `maze.start` | Synced from Engine on cell crossing | Yes |
| `hasWon` | `boolean` | `false` | Reducer | Yes |
| `isGameOver` | `boolean` | `false` | Reducer | Yes |
| `health` / `maxHealth` | `number` | `100` / `100` | Mutated in Engine -> pushed via `DAMAGE_PLAYER`/`SET_HEALTH` | Yes |
| `damageTaken` / `hitsTaken` | `number` | `0` / `0` | Reducer (on `DAMAGE_PLAYER`) | Yes |
| `battery` / `maxBattery` | `number` | `100` / `100` | Drained/recharged in Engine -> synced via `SET_BATTERY` (~throttled / exit / save capture) | Yes |
| `lastDirection` | `'up'\|'down'\|'left'\|'right'` | `'down'` | Reducer | Yes |
| `blockedBump` | `{ direction, reason, at } \| null` | `null` | Reducer | No |
| `items` | `Array<Collectible>` | `[...initialItems]` | Reducer (`COLLECT_ITEM` filters out) | `remainingItemIds[]` |
| `totalItems`, `itemsCollected`, `shardsCollected`, `totalShards`, `shardBonus`, `nonShardCollectiblesCollected`, `totalNonShardCollectibles`, `collectibleBonus` | `number` | Derived from `maze.collectibles` | Reducer | Yes |
| `levelBaseCumulativeScore`, `cumulativeScore`, `completedLevelScores` | `number`, `number`, `Record<level, ScoreSummary>` | `0`, `0`, `{}` | Reducer | Yes |
| `lastLevelScoreSummary` | `object \| null` | `null` | Reducer | No |
| `objectivesEnabled` | `boolean` | `true` | Reducer | Yes |
| `keycards` | `Array<Keycard>` | `[...initialKeycards]` | Reducer (`COLLECT_KEYCARD` filters out) | `remainingKeycardIds[]` |
| `totalKeys`, `keysCollected`, `isExitLocked` | `number`, `number`, `boolean` | Derived (`initialKeycards.length > 0`) | Reducer | Yes |
| `inventory` | `Record<CollectibleType, number>` | All 11 `COLLECTIBLE_TYPES` initialized to `0` | Reducer (`COLLECT_ITEM` / `ACTIVATE_ABILITY`) | Yes |
| `activeEffects` | `{ echoRevealRemainingMs, phantomVeilRemainingMs, spectralCompassRemainingMs, wardingCharmsCount, timeFragmentRemainingMs, watchersEyeRemainingMs, spiritLanternRemainingMs }` | All `0` | Reducer (`TICK_ABILITIES` every `200ms`) -> pushed to Engine | Yes |
| `echoPath` | `Array<{ row, col }>` | `[]` | Reducer (BFS when `echo_reveal` active) | No |
| `effects` | `Array<VisualEffect>` (capped at `8`) | `[]` | Reducer | No |
| `runId` | `number` (monotonically incremented on level transitions) | `1` | Reducer | No |
| `eventCounter`, `recentActivationEventIds`, `lastEvent` | `number`, `string[]`, `object \| null` | `0`, `[]`, `null` | Reducer | No |

### 3.2 Complete `gameReducer` Action Reference (`lines 1988–2586`)

| Action Type | Payload / Builder | State Transition & Side Effects |
|---|---|---|
| `MOVE` | `{ direction, wallPassArmed? }` | Grid step move (legacy/discrete fallback); updates `playerPos`, `hasWon` if exit unlocked, or sets `blockedBump`. |
| `SYNC_PLAYER_CELL` | `{ position: { row, col }, meta? }` | Updates `playerPos` & `lastDirection` from 3D continuous movement; sets `hasWon = true` if `isAtExit(maze, pos) && !isExitLocked`. |
| `COLLECT_ITEM` | `{ itemId, itemType?, at? }` | Removes item from `items`; handles heal rejection (`health >= maxHealth` -> emits `'item_pickup_rejected'`), battery rejection (`battery >= maxBattery` -> `'item_pickup_rejected'`), Soul Shard (+125 bonus), Echo Reveal (`4500ms` + BFS `echoPath`), Warding Charm (`+1` stack), Spectral Compass (`6000ms`), Spirit Lantern (`8000ms`), or manual slot (`+1` inventory). Recalculates `cumulativeScore` and fires audio/haptic `lastEvent`. |
| `COLLECT_KEYCARD` | `{ keycardId?, row?, col? }` | Removes keycard; increments `keysCollected`; unlocks exit (`isExitLocked = false`) when `keysCollected >= totalKeys`; emits `'keycard_collected'` or `'gate_unlocked'`. |
| `COMPLETE_EXIT_EXTRACTION` | `{ completionTimeMs?, expectedRunId? }` | Atomically sets `hasWon = true`, computes `buildCompletedLevelScoreSummary()`, writes `completedLevelScores[currentLevel]`, increments `levelsCompleted`. |
| `FINALIZE_LEVEL_SCORE` | `{ completionTimeMs?, expectedRunId? }` | Computes/updates `lastLevelScoreSummary`, `completedLevelScores`, `cumulativeScore` without altering `hasWon`. |
| `ACTIVATE_ABILITY` | `{ abilityType, completionTimeMs?, eventId? }` (Aliases: `ACTIVATE_PHANTOM_VEIL`, `ACTIVATE_TIME_FRAGMENT`, `ACTIVATE_WATCHERS_EYE`, `ACTIVATE_ECHO_PULSE`) | Deduplicates via `recentActivationEventIds` (ring buffer 24), consumes 1 charge from `inventory[abilityType]`, starts timed effect (`phantomVeilRemainingMs=4000`, `timeFragmentRemainingMs=5000`, `watchersEyeRemainingMs=6000`) or triggers instantaneous `echo_pulse` (`stuns enemies <= 6 tiles` via `lastEvent.type = 'ability_activated'`). |
| `TICK_ABILITIES` | `{ deltaMs }` | Decrements all active millisecond timers every `200ms` (clamped `<= 250ms` per tick in `App.jsx`). Clears `echoPath` when `echoRevealRemainingMs` hits `0`. |
| `ADVANCE_LEVEL` | `createAdvanceLevelAction(state)` | Advances to `currentLevel + 1`, deterministically derives next `seed`, assigns freshly generated `maze`, updates `levelBaseCumulativeScore` & `highestLevelReached`, increments `runId`, **retains carried health/battery/inventory across levels**. |
| `REPLAY_LEVEL` | `createReplayLevelAction(state)` | Rebuilds current level with identical `seed`, `baseSeed`, and `maze` layout; resets vitals and collectibles for fresh attempt; preserves `levelBaseCumulativeScore` and `completedLevelScores`. |
| `NEW_GAME` / `NEW_MAZE` / `RESET_RUN` | `createNewGameAction()` | Resets to Level 1 with fresh cryptographic `baseSeed` (`100000..999999`), score `0`, `runId += 1`. |
| `SET_LEVEL` | `createSetLevelAction(state, level)` | Jumps to specified positive integer level; regenerates maze cleanly. |
| `START_SANDBOX` | `createStartSandboxAction(sandboxConfig)` | Builds isolated sandbox Level 1 run (`isSandbox: true`, excluded from cloud saves). |
| `RESTORE_CLOUD_SAVE` | `createRestoreCloudSaveAction(restoredState)` | Atomically swaps entire reducer state from `reconstructGameStateFromCloudSave()`, increments `runId`. |
| `SET_OBJECTIVES_ENABLED` | `{ enabled }` | Re-syncs keycards and exit lock flag. |
| `DAMAGE_PLAYER` | `{ amount, enemyType?, hazardType? }` | If `wardingCharmsCount > 0` and damage is enemy-sourced: consumes 1 Warding Charm, deals `0` HP damage, emits `'warding_charm_absorbed'`. Else subtracts `amount` from `health`, tracks `damageTaken` & `hitsTaken`, sets `isGameOver = (nextHealth <= 0)`, emits `'player_damaged'` or `'game_over'`. |
| `SET_HEALTH` / `RESET_HEALTH` / `SET_BATTERY` | `{ health }` / `{ battery }` | Synchronizes health / battery clamped in `[0, max]`. |

---

## 4. Complete Event, Callback & Communication Map

| Source | Target | Event / Callback | Trigger Condition | Payload / Rate |
|---|---|---|---|---|
| `MazeSceneEngine` | `MazeViewport3D` | `onFrame(payload)` | Every non-paused `stepFrame` | `{ delta, elapsed, health, stamina, isExhausted, flashlightActive, battery, isImmune, isSpawnSequenceActive, isExtractionSequenceActive, isLevelTransitionActive, damageFeedbackAlpha, isGameOver, playerGridCell, playerWorldPos, yaw, enemyManager, hazardManager }` (~60Hz; consumed directly by DOM/Canvas refs, zero React `setState`) |
| `MazeSceneEngine` | `MazeViewport3D` | `onStealthChange(snapshot)` | Only when interaction prompt, hiding spot state, exposure tier, or hazard controller state actually changes (dirty-checked) | 40+ flat fields covering `canInteract`, `nearbyInteractable*`, `isHiding`, `hidingExposure`, `rubble*`, `furniture*`, `steamRepair*`, `electricalWiring*`, `floorGrate*`, `wallCollapse*`, `waterTank*`, `suspendedMachinery*`, `ventilationDuct*` |
| `MazeSceneEngine` | `MazeViewport3D` -> `App` | `onPlayerCellChange(cell, meta)` | Player moves into a different `(row, col)` cell | `{ row, col }` + `{ usedWallPass? }` -> dispatches `SYNC_PLAYER_CELL` |
| `MazeSceneEngine` | `MazeViewport3D` -> `App` | `onCollectItem(entry)` / `onCollectKeycard(entry)` | Capsule collision in `collectibleManager` or Spectral Compass magnetic pull completion | `{ id, type, row, col }` -> dispatches `COLLECT_ITEM` / `COLLECT_KEYCARD` |
| `MazeSceneEngine` | `MazeViewport3D` -> `App` | `onPlayerDamage(info)` | Enemy hit window or Hazard active hit window passes immunity check | `{ amount, remainingHealth, enemyId?, enemyType?, hazardId?, hazardType?, absorberShield? }` -> dispatches `DAMAGE_PLAYER` |
| `MazeSceneEngine` | `MazeViewport3D` -> `App` | `onGameOver()` | Health reaches `0` inside `applyDamage()` | Fires once per run -> triggers `Game Over` overlay & pause |
| `MazeSceneEngine` | `App` | `onSpawnSequenceChange(info)` | Spawn elevator stage transitions (`ELEVATOR_DESCEND` -> `IMPACT` -> `SETTLE` -> `WALK_OUT` -> `IDLE`) | `{ active, stage }` |
| `MazeSceneEngine` | `MazeViewport3D` -> `App` | `onExtractionSequenceChange(info)` / `onExtractionComplete(info)` | Player activates unlocked exit elevator -> doors close -> shaft ascent finishes | `{ active, stage, completed }` -> triggers `COMPLETE_EXIT_EXTRACTION` -> `VictoryModal` |
| `MazeSceneEngine` | `MazeViewport3D` | `onFlashlightChange(active)` | Flashlight toggle (`L`) or automatic battery depletion shutdown | `boolean` |
| `MazeSceneEngine` | `MazeViewport3D` | `onCameraDistanceChange(preset)` | Cycle camera distance (`V`) in Third-Person | `'close' \| 'medium' \| 'far'` |
| `MazeSceneEngine` | `MazeViewport3D` | `onHorrorEvent(evt)` / `onHidingDenied(msg)` | `HorrorDirector` scare triggers or hiding entry blocked by nearby stalker | `{ type, duration, ... }` / denial banner string (`"WRAITH IS NEARBY — YOU CAN'T HIDE!"`, etc.) |
| `HorrorAudioEngine` | `AudioSubtitlesOverlay` | `subscribeSubtitleEvents(cb)` | Any procedural SFX or vocal cue fires while `audio.subtitles === true` | `{ text, category, priority, durationMs, sourceType }` -> `subtitleQueue.js` stack |
| `App.jsx` (`state.lastEvent`) | `MazeSceneEngine` | `engine.handleGameEvent(lastEvent)` | `useEffect([state.lastEvent, state.eventCounter])` | Plays audio cues (`item_collected`, `item_pickup_rejected`, `keycard_collected`, `gate_unlocked`, `warding_charm_absorbed`, `ability_activated`), triggers `echo_pulse` shockwave, updates `isExitLocked` |
| `App.jsx` (`state.lastEvent`) | `haptics.js` | `triggerHapticForGameEvent(lastEvent, { enabled: controls.touchHaptics })` | Same effect as above | Vibrates `[40,30,60]` dmg, `18ms` collision, `[32,20,44]` Echo Pulse, `10ms` rejected |

---

## 5. Player Movement, Collision & Camera Contracts

### 5.1 Coordinate System & Grid Mapping (`src/game/world/worldCoords.js`, `lines 1–140`)

- `CELL_SIZE = 4` meters; `WALL_HEIGHT = 3` meters; `PLAYER_RADIUS = 0.75` meters.
- `CELL_TYPES = { PATH: 0, WALL: 1 }`.
- Grid origin centered around `(0, 0)`:
  - `originX = -(cols * 4) / 2`, `originZ = -(rows * 4) / 2`.
  - `gridToWorld(row, col, maze)` -> `{ x: originX + (col + 0.5) * 4, z: originZ + (row + 0.5) * 4 }`.
  - `worldToGrid(x, z, maze)` -> `{ row: Math.floor((z - originZ) / 4), col: Math.floor((x - originX) / 4) }`.
  - Cardinal axis orientation (`CameraRig.js:68-70`): `yaw = 0` looks `-Z` (North / `row - 1`), `yaw = -Math.PI/2` looks `+X` (East / `col + 1`), `yaw = Math.PI` looks `+Z` (South / `row + 1`).

### 5.2 Locomotion, Stamina, Collision & C1 Pipe Step-Over (`MazeSceneEngine.js`, `gridCollision.js`, `propCollision.js`)

- **Base Speeds:** `walkSpeed = 5.5` m/s, `sprintSpeed = 9.0` m/s, scaled by:
  - Carried hazard penalty (e.g., carrying ceiling rubble or pipes reduces speed).
  - Flood surge penalty (`_hazardSlowdownMultiplier = 0.62` for `1.8s` from `falling_water_tank`).
- **Stamina (`lines 888–895, 8295–8306`):**
  - `maxStamina = 100`. Sprinting drains `32/s`. Reaching `0` sets `isExhausted = true` and locks sprint until regeneration reaches `35`.
  - Stop sprinting triggers `recoveryDelay = 0.7s` before regenerating at `42/s`.
- **Swept Multi-Pass Collision (`moveWithSubsteps` in `gridCollision.js`):**
  - Integrates velocity across substeps `<= radius * 0.45` (`0.3375m`) so fast sprinting never tunnels thin props or corners.
  - Resolves circle-vs-AABB against solid wall cells (`CELL_TYPES.WALL`), dynamic `propColliders` (`propCollision.js` OBB/circle spatial index built from structural props, hiding spots, elevators, and fallen hazard debris), and exit elevator boundary rails (`getElevatorColliderDescriptors()`).
  - **C1 Pipe Step-Over (`DEFAULT_MAX_STEP_HEIGHT = 0.38` m):** `sampleTraversableObstacleHeight()` detects low fallen pipes (`falling_pipes_fixtures` lying flat) and smoothly steps player `Y` upward (`6.0 m/s`) over the pipe rather than blocking corridor passage completely, then smoothly snaps/falls down (`gravity = 24.0 m/s²`, `maxFallSpeed = 12.0 m/s`, `PLAYER_RAMP_SNAP_DROP = 0.18 m`).

### 5.3 CameraRig (`src/game/three/CameraRig.js`, lines 1–1869) & `PlayerAnimator` (`src/game/three/PlayerAnimator.js`, 6,711 lines)

- **First-Person (`CAMERA_MODES.FIRST_PERSON`):** Camera sits at `(playerPos.x, playerPos.y + eyeHeight (1.65m) + activeControllerEyeOffset, playerPos.z)`. Pitch clamped to `[-Math.PI / 2.2, Math.PI / 2.2]` (`±81.8°`). Player avatar head/torso hidden via layer/visibility toggle to prevent near-plane clipping while preserving handheld flashlight shadow/arm offsets if configured.
- **Third-Person (`CAMERA_MODES.THIRD_PERSON`):**
  - Distances (`threeConfig.js:130-134`): `close = 2.4 m`, `medium = 4.2 m` (default), `far = 6.2 m`.
  - Sub-modes: `'character-follow'` (shoulder offset `0.45m`, follow height `2.2m` capped at `MAX_THIRD_PERSON_HEIGHT = 2.75m`, camera follows look yaw) and `'free-look'` (`orbitYaw` / `orbitPitch` orbit independently while character turns smoothly at `freeLookTurnSpeed = 14 rad/s`).
  - Anti-clipping ray/sphere sweep (`cameraCollisionRadius = 0.35m`) shrinks spring-arm distance dynamically against maze walls, soffits (`< 2.75m`), and hiding enclosure geometry.
  - Smooth mode/distance transitions interpolate position/rotation over `0.35s` (`positionSmoothing = 14`, `rotationSmoothing = 18`).
- **Aspect-Aware FOV (`resolveAspectAwareVerticalFov` in `threeConfig.js:50–90`):**
  - Base `fieldOfView` ∈ `[55°, 85°]` (default `65°`, step `5°`).
  - Inside `aspect ∈ [1.5, 1.8]`: uses exact `baseVerticalFov`.
  - Portrait / narrow aspect `< 1.5`: expands vertical FOV smoothly up to `min(95°, baseVerticalFov + 28°)`.
  - Ultrawide aspect `> 1.8` (including `20:9` Android landscape phones = `2.22`): dampens horizontal widening (`pow(1.8 / aspect, 0.55)`) and enforces horizontal ceiling `refMaxHorizontal + 8°` with floor `max(45°, base * 0.72)`.
- **`PlayerAnimator` (`PlayerAnimator.js`):** Procedural skeletal hierarchy (no `.glb`/`.fbx` clips!) driving idle breathing, walk/sprint cycle, turn lean, crouched/hiding poses (locker sit, platform climb/crouch, crawlspace prone-crouch, floor hatch descend), carried debris two-hand hold, and breaker/valve/grate/tank clearing animations from `_motionSample`.

---

## 6. Complete Enemy AI Technical Specification

There is **no player weapon or offensive combat**. Enemies (`src/game/three/EnemyAgent.js`, `EnemyManager.js`, `src/game/generation/enemyPlacement.js`) act as autonomous stalkers built atop grid + 9×9 sub-cell collision-aware A* navigation.

### 6.1 Canonical Archetype Specifications (`ENEMY_ARCHETYPES`, `enemyPlacement.js:15–85`)

| Field | `wraith` (L1+) | `phantom` (L1+) | `revenant` (L11+ / Sandbox) | Notes / Behavior |
|---|---|---|---|---|
| `patrolSpeed` | `2.5` m/s | `2.85` m/s | `1.85` m/s | Scaled asymptotically per level |
| `investigateSpeed` | `3.5` m/s | `4.2` m/s | `2.55` m/s | Moving toward noise / last known location |
| `chaseSpeed` | `5.15` m/s | `4.75` m/s | `3.65` m/s | Active pursuit (near-walk `5.5` m/s) |
| `turnSpeed` | `7.5` rad/s | `9.0` rad/s | `5.0` rad/s | Angular slew toward movement / gaze |
| `radius` | `0.55` m | `0.50` m | `0.64` m | Physical collision capsule radius |
| `visionRange` | `13.5` m | `12.5` m | `10.5` m | Raycasted cone max length |
| `visionFov` | `0.65 * Math.PI` (`117°`) | `0.78 * Math.PI` (`140.4°`) | `0.55 * Math.PI` (`99°`) | Horizontal cone width |
| `closeProximityRange` | `1.65` m | `2.0` m | `1.5` m | 360° immediate proximity detection |
| `hearingSprintRange` | `11.0` m | `15.5` m | `8.5` m | Sprint footstep alert radius |
| `hearingWalkRange` | `4.5` m | `7.8` m | `3.5` m | Walk footstep alert radius |
| `detectionDelay` | `0.32` s | `0.24` s | `0.48` s | Reaction windup before `CHASE` lock |
| `loseSightDuration` | `2.35` s | `2.0` s | `1.9` s | Persistence chasing lost LOS |
| `searchDuration` | `3.2` s | `4.8` s | `2.8` s | Local sweep duration before returning |
| `idleDuration` | `1.8` s | `1.4` s | `2.4` s | Dwell at patrol nodes |
| `attackRange` | `1.35` m | `1.4` m | `2.05` m | Revenant has long sweeping reach |
| `attackDuration` | `0.80` s | `0.68` s | `1.05` s | Full melee animation cycle |
| `attackHitDelay` | `0.38` s | `0.32` s | `0.58` s | Frame time where damage actually lands |
| `attackCooldown` | `1.75` s | `1.45` s | `2.35` s | Minimum wait between attacks |
| `attackDamage` | `25` HP | `20` HP | `40` HP | Absorbed in full by 1 Warding Charm |

### 6.2 AI Finite State Machine, Perception & Modifiers (`EnemyAgent.js`, `EnemyManager.js`)

- **6 States (`ENEMY_STATES`):** `'idle'`, `'patrol'`, `'investigate'`, `'chase'`, `'search'`, `'attack'`.
- **Perception Pipeline:**
  1. **Phantom Veil Immunity:** If `activeEffects.phantomVeilRemainingMs > 0`, enemy vision/close detection returns negative unless physically colliding mid-attack.
  2. **Echo Pulse Stun:** `triggerEchoPulse()` within `ECHO_PULSE_RADIUS_TILES = 6` (`24m`) freezes enemy movement and AI transitions for `ECHO_PULSE_STUN_DURATION_SEC = 2.0` s.
  3. **Time Fragment Slow:** `activeEffects.timeFragmentRemainingMs > 0` within `TIME_FRAGMENT_RADIUS_TILES = 8` (`32m`) multiplies enemy speed by `TIME_FRAGMENT_SPEED_MULTIPLIER = 0.5`.
  4. **Watcher's Eye Reveal:** `watchersEyeRemainingMs > 0` within `10` tiles (`40m`) enables wall-penetrating mesh highlight (`setEnemyWatchersEyeReveal`) + minimap enemy radar coordinates.
  5. **Vertical Awareness Gate:** `VERTICAL_AWARENESS_THRESHOLD = 1.15` m prevents floor enemies from spotting/striking players concealed inside `-1.24m` Floor Hatches or elevated `+1.88m` Platforms unless hiding is compromised via flashlight leak.
  6. **Wall + Prop LOS:** `checkLineOfSight()` samples grid every `0.35m`; `hasUnobstructedPropVisionLineOfSight()` blocks vision behind tall/opaque props (`filing_cabinet`, `storage_locker`, `machinery_hiding`).
- **Level Difficulty Scaling (`resolveEnemyAiConfigForLevel`, `enemyPlacement.js:140`):**
  - `progress = (level - 1) / ((level - 1) + 25)` (asymptotic curve approaching `1.0`).
  - Speed multiplier reaches `1.25x` (Wraith), `1.30x` (Phantom), `1.20x` (Revenant).
  - Vision multiplier reaches `1.22x` (Wraith/Revenant), `1.28x` (Phantom).
  - Hearing multiplier reaches `1.25x` (Wraith/Revenant), `1.32x` (Phantom).
  - `detectionDelay` scales down to `0.80x`; `attackCooldown` scales down to `0.85x`.
- **Spawn Count & Roster Schedule (`levelProgression.js`):**
  - Unlocking: Wraith (`L1+`), Phantom (`L1+`), Revenant (`L11+`).
  - Counts: L1–5 (`2–5`), L6–10 (`5–7`), L11–15 (`6–9`), L16–20 (`8–11`), L21–25 (`10–13`), L26–50 (`12–18`), L51+ (`16–24`), hard ceiling `24` enemies and `<= 22%` walkable cell occupancy.
  - **Start Safety Exclusion (`buildStartSafetyExclusionZones`):** Excludes start cell, Manhattan distance `<= 2`, elevator exit doorway, and cells with direct Bresenham LOS to start.
- **Navigation & Staggered Repathing (`EnemyManager.js`, `pathfinder.js`):**
  - Uses `findCollisionAwarePath()` (9×9 sub-cell A* around prop colliders with `getEnemyNavigationClearanceRadius()`).
  - Active `chase` paths re-solve every `0.29s–0.41s` under a per-frame `repathBudget` inside `EnemyManager.js` to prevent CPU frame spikes when 15+ enemies exist on L26+.

---

## 7. Complete Hiding-System Contracts

Each standard level picks **`HIDING_SPOT_SELECTION_COUNT = 4` of 8 categories** (minimum `2` instances per chosen type; `DEFAULT_HIDING_INTERACT_RANGE = 2.35 m`; `src/game/mechanics/hidingConfig.js:1–536`, `HidingSpotAgent.js`, `HidingSpotManager.js`, `buildHidingSpots.js`).

### 7.1 Exact Config Table (`HIDING_SPOT_CONFIG`, `hidingConfig.js:37–514`)

| Type ID | Enclosure / Flags | Concealment | Max Safe Hold | Warning Ratio | Noise Damp | Close Discovery (m) | Flashlight Leak Rate & Range | Camera Pose & Special Controller |
|---|---|---|---|---|---|---|---|---|
| `metal_cupboard` | `enclosed`, `blocksWhenEmpty: true`, `hidePlayerMesh: false` | `1.00` | `22 s` | `0.72` | `0.75` | `0` | `0.45/s` / `7.5 m` | `eyeY: 1.34`, `offsetY: 0.08`, `yawHalfArc: 0.38π`, `tpInteriorFrontView: true`, `tpViewDist: 1.52`, `MetalCupboardHidingController.js` |
| `elevated_platform` | `elevated`, `blocksWhenEmpty: true`, `verticalElevation: 1.88` | `0.94` | `25 s` | `0.75` | `0.85` | `0` | `0.52/s` / `9.5 m` | `eyeY: 0.76`, `offsetY: +1.88`, `yawHalfArc: null` (360°), `minPitch: -0.95`, `ElevatedPlatformHidingController.js` |
| `pipe_crawlspace` | `crouched`, `blocksWhenEmpty: true` | `0.96` | `20 s` | `0.72` | `0.65` | `0` | `0.42/s` / `7.2 m` | `eyeY: 0.72`, `tpCrawlspaceFrontView: true`, `tpViewDist: 1.56`, vinyl strip curtain cutaway, `PipeCrawlspaceHidingController.js` |
| `machinery_hiding` | `enclosed`, `blocksWhenEmpty: true`, `hidePlayerMesh: true` | `0.98` | `18 s` | `0.70` | `0.52` | `0` | `0.46/s` / `8.0 m` | `eyeY: 1.145`, `offsetY: 0.12`, `tpMachineryFrontView: true`, hatch latch swing, `MachineryHidingController.js` |
| `wall_alcove` | `recessed`, `blocksWhenEmpty: false` | `0.89` | `26 s` | `0.78` | `0.88` | `2.15` | `0.56/s` / `9.8 m` | `eyeY: 1.24`, `yawHalfArc: 0.58π`, walk-in recess, `WallAlcoveHidingController.js` |
| `heavy_industrial_curtains` | `semi_enclosed`, `blocksWhenEmpty: false` | `0.90` | `24 s` | `0.76` | `0.72` | `1.85` | `0.54/s` / `9.2 m` | `eyeY: 1.32`, `yawHalfArc: null`, animated curtain parting, `HeavyCurtainsHidingController.js` |
| `floor_hatch` | `enclosed`, `blocksWhenEmpty: false`, sub-floor pit (`-1.24m`) | `1.00` | `21 s` | `0.72` | `0.65` | `0` | `0.42/s` / `6.5 m` | `eyeY: 1.14`, `offsetY: -1.24`, `maxPitch: +0.85` (look up through grate), `FloorHatchHidingController.js` |
| `storage_shelves` | `crouched`, `blocksWhenEmpty: true` | `0.91` | `24 s` | `0.75` | `0.80` | `1.95` | `0.50/s` / `8.8 m` | `eyeY: 0.88`, `tpStorageShelvesFrontView: true`, `tpViewDist: 1.66`, `StorageShelvesHidingController.js` |

### 7.2 Hiding Entry/Exit, Exposure & Denial Mechanics

- **Collider Swap:** While occupied, solid hiding spots switch collider mode to `'enemyOnly'` (`_syncHidingSpotColliders()`) so pursuing enemies collide cleanly outside the enclosure instead of overlapping the concealed player.
- **Enemy Denial & Mid-Entry Cancellation (`MazeSceneEngine.js:3229–3371, 8490–8505`):**
  - `_tryHandleHidingDenial(spot, options)` blocks entry if an enemy actively chases/has direct close sight (`WRAITH_HIDING_DENIAL_MESSAGE`, `PHANTOM_HIDING_DENIAL_MESSAGE`, `REVENANT_HIDING_DENIAL_MESSAGE`).
  - `_enforceMidEntryRevenantThreatCancellation()` aborts entry mid-animation if a Revenant or Phantom locks attack or sight onto the player before the door/hatch seals.
- **Cutaway Opacity in Third-Person:** Controllers fade obstructing enclosure doors/curtains/hatches (`METAL_CUPBOARD_TP_DOOR_CUTAWAY_OPACITY`, `PIPE_CRAWLSPACE_TP_CURTAIN_CUTAWAY_OPACITY`, `MACHINERY_TP_DOOR_CUTAWAY_OPACITY`, `HEAVY_CURTAINS_TP_CUTAWAY_OPACITY`, `FLOOR_HATCH_TP_CUTAWAY_OPACITY`, `STORAGE_SHELVES_TP_CUTAWAY_OPACITY`) so the player avatar stays visible in Third-Person cutaway view.
- **Forced Ejection:** Exceeding `maxDurationSec` or filling `flashlightExposure >= 1.0` marks `compromised = true`, triggers `ejectSoundRange` noise alert, and runs controller `startExit({ forced: true })`.

---

## 8. Complete Hazard & Environmental Interaction Contracts

### 8.1 All 10 Canonical Environmental Hazards (`hazardTypes.js`, `HazardAgent.js`, `HazardManager.js`)

Level distinct hazard budgets (`HAZARD_TYPE_BUDGET_SCHEDULE`): L1–5 (`5`), L6–10 (`6`), L11–15 (`7`), L16–20 (`8`), L21–25 (`9`), L26+ (`10`). Instances per type: `2..4`; hard cap `40` per maze (`<= 35%` walkable occupancy). All hazards run `DORMANT -> WARNING -> ACTIVE -> DISABLED` (`HazardAgent.js:53–180`):

| # | Type ID | Warn (s) | Active (s) | Damage (HP) | Trigger & Clearing / Aftermath Controller & Secondary Mechanics |
|---|---|---|---|---|---|
| 1 | `ceiling_collapse` | `0.95` | `1.20` | `35` | `CeilingRubbleController.js` (**Dual-Action L/R Click**): individual masonry boulders can be **picked up, carried in two hands (movement slowed), and dropped/placed** cleanly aside on open floor tiles (`rubbleCanPickup`, `rubbleCanPlace`, `rubblePlacementValid`). |
| 2 | `rotten_furniture_collapse` | `0.90` | `1.00` | `30` | `RottenFurnitureController.js`: decayed cabinet collapses; player grips cabinet (`furnitureCanGrip`), performs **coupled push/drag movement** (`furnitureGripAttached`) across floor to unblock lane, then releases. |
| 3 | `falling_pipes_fixtures` | `1.20` | `1.00` | `30` | `FallingPipesController.js`: overhead conduit drops; **low pipes allow automatic C1 step-over traversal (`<= 0.38m`)**, OR player **picks up, carries, and places pipe bundles aside** to clear collider. |
| 4 | `steam_pipe_burst` | `1.20` | `1.00` | `30` | `SteamRepairController.js`: bursts scalding jet along danger zone; interact with upstream red shutoff valve wheel (`hold/turn progress`) to permanently seal & disable hazard. |
| 5 | `exposed_electrical_wiring` | `1.30` | `0.90` | `30` | `ElectricalWiringController.js`: mounted on wall (`WALL_DISCHARGE_LOCAL_*`) or ceiling intersection (`CEILING_DISCHARGE_LOCAL_*`); player throws upstream wall breaker lever (`wallBreaker`) to de-energize arc permanently. |
| 6 | `collapsing_floor_grate` | `1.05` | `0.95` | `30` | `FloorGrateController.js`: weakened grate gives way (`triggerRadius: 0.98m`); player repairs/secures grate latch (`floorGrateProgress`) with lowered FP camera offset. |
| 7 | `wall_collapse` | `1.40` | `0.95` | `35` | `WallCollapseController.js`: bulkhead fractures into 3 aftermath rubble clusters (`WALL_COLLAPSE_CONSTANTS.aftermathClusters`); player executes staged clear interactions to remove blocking slabs. |
| 8 | `falling_water_tank` | `1.45` | `1.35` | `30` | `FallingWaterTankController.js`: tank drops & floods corridor (`0.62x` player speed slowdown for `1.8s`); player grips/slides ruptured tank clear (`waterTankProgress`). |
| 9 | `falling_suspended_machinery` | `1.50` | `1.05` | `40` | `FallingSuspendedMachineryController.js`: highest single-hit hazard (`40 HP`); player slides fallen hoist/motor aside via progress-driven clear animation. |
| 10 | `ventilation_duct_collapse` | `1.40` | `1.00` | `35` | `FallingVentilationDuctController.js`: ceiling HVAC duct falls; multi-stage clear interaction (`triggerDuctClearingStageCue` audio) slides/rotates duct sections out of path. |

### 8.2 Safe Decoys & 12 Environmental Props (`environmentalPropPlacement.js`, `EnvironmentalFurnitureController.js`)

- **Safe Hazard Decoys (`placeSandboxHazardDecoysWithReport` / `stepWaterTankDecoys`):** Non-lethal ceiling electrical junctions, leaky water tanks, and cracked masonry provide false-positive atmospheric tension without dealing damage.
- **All 12 Structural Prop Types (`PROP_TYPES`, `environmentalPropPlacement.js:8–21`):**
  `desk_broken`, `chair_broken`, `chair_overturned`, `filing_cabinet`, `filing_cabinet_overturned`, `storage_locker`, `storage_shelf`, `industrial_barrel`, `wooden_crate`, `toolbox`, `electrical_panel`, `debris_pile`.
- **Ambient Prop Reactivity (`EnvironmentalFurnitureController.js`):** Proximity-triggered non-lethal creaks, swaying doors, and subtle settling vibrations synchronized with `triggerEnvironmentalFurnitureCue` (cooldown: `6.0s` per prop, `1.8s` global, `maxDistance: 15.0m`).
- **Minimum Corridor Clearance Guarantee:** Static props enforce `MIN_CORRIDOR_PASSAGE_WIDTH = PLAYER_RADIUS * 2 + 0.4 = 1.90 m` so non-hazard furniture never traps or softlocks player movement or enemy A*.

---

## 9. Complete Collectibles, Inventory & Abilities

### 9.1 Canonical 12 Collectibles (`src/game/mechanics/collectiblesConfig.js:1–195`)

Every standard level spawns **all 4 Permanent Categories** + **`OPTIONAL_COLLECTIBLE_PICK_COUNT = 4` of 8 Optional Categories** (`ACTIVE_COLLECTIBLE_CATEGORY_COUNT = 8`):

| Group | Type ID | HUD Label (`shortLabel`) | Desktop Shortcut | Duration / Amount | Activation & Mechanics |
|---|---|---|---|---|---|
| Permanent | `soul_shards` | `Shards` | Auto | `+125` score (`perShardBonus`) | Stackable score collectibles; pulled magnetically by Spectral Compass |
| Permanent | `health_capsule` | `Health` | Auto | `+25%` HP | Instant heal; rejected (`item_pickup_rejected` cue + cooldown tracking) when `health >= maxHealth` |
| Permanent | `resonance_keycard` | Keycard | Auto | Objective (`1..6` per level) | Collecting all unlocks Exit Elevator (`isExitLocked = false`, `+300` pts each on completion) |
| Permanent | `echo_reveal` | `Echo` | Auto | `4500 ms` | Instant activation; highlights BFS shortest route (`echoPath`) to Exit Elevator in 3D & minimap |
| Optional Pool | `energy_cell` | `Battery` | Auto | `+30%` Battery | Instant recharge; rejected when `battery >= maxBattery` |
| Optional Pool | `spectral_compass` | `Compass` | Auto | `6000 ms` | Magnetically attracts nearby `soul_shards` toward player capsule |
| Optional Pool | `warding_charm` | `Warden` | Auto | Stack (`+1`) | Consumed automatically on next enemy hit inside `DAMAGE_PLAYER` reducer -> `0` HP lost |
| Optional Pool | `spirit_lantern` | `Lantern` | Auto | `8000 ms` | Enables `_spiritLanternLight` warm halo (`8`-tile reveal, subtly widens fog culling radius) |
| Manual Slot 1 | `phantom_veil` | `Veil` | `Q` | `4000 ms` | Stored in `inventory.phantom_veil`; renders player undetected by enemies |
| Manual Slot 2 | `time_fragment` | `Time` | `T` | `5000 ms` | Stored charge; slows enemies within `8` tiles (`32m`) by `50%` |
| Manual Slot 3 | `watchers_eye` | `Eye` | `R` | `6000 ms` | Stored charge; wall-hack enemy highlights (`10` tiles) + minimap red blips |
| Manual Slot 4 | `echo_pulse` | `Pulse` | `E` | `2000 ms` stun | Stored charge; radial shockwave stuns enemies within `6` tiles (`24m`) for `2.0s` |

### 9.2 Swept Capsule Pickup & Legacy Artifacts

- **Physical Contact (`collectiblePickup.js`):** `CollectibleManager.update()` sweeps the player segment `[prevPickupPos -> playerWorldPos]` with radius `0.75m` and height `PLAYER_CAPSULE_HEIGHT` (`1.78m`), preventing fast sprinting from skipping items between frames.
- **Legacy Artifact Warning (`src/game/mechanics/powerups.js:1–96`):** Defines obsolete 2D-era `WALL_PASS` (`Space`) and `COIN_MAGNET` (`Q`) + `magnetRemainingMs`. **Do NOT expose `Wall Pass` in Android HUD or touch controls.** Keep `resolveWallPassStep` / initial reducer keys only if maintaining unit test backwards compatibility.

---

## 10. Procedural Generation & Deterministic Reproducibility

### 10.1 Deterministic Seed & PRNG Chain (`src/utils/rng.js`, `levelProgression.js`)

- **PRNG Algorithm:** `createRng(seed)` uses **FNV-1a 32-bit string hash** (`hashSeed`: basis `2166136261`, prime `16777619`) feeding **Mulberry32** (`0x6d2b79f5`), guaranteeing identical sequences across V8 (Chrome/Node) and Hermes (React Native Android).
- **Seed Derivation:**
  - `baseSeed`: 6-digit integer `[100000, 999999]` (`INITIAL_BASE_SEED = 409217`). Fresh games sample `crypto.getRandomValues` when available.
  - `getLevelSeed(level, baseSeed)`: deterministically derives per-level seed without mutating `baseSeed`.
  - Cloud saves store `{ baseSeed, seed, currentLevel, remainingItemIds, remainingKeycardIds }`—never maze grids—so mobile and desktop clients regenerate bit-identical layouts for any cloud save!

### 10.2 Maze Topology, Placement & Scoring Formulas (`mazeConfig.js`, `mazeGenerator.js`, `scoring.js`)

- **Maze Grid Formula (`DEFAULT_MAZE_PROGRESSION_CONFIG`):**
  $$\text{dim}(\text{level}) = \text{normalizeDimension}\Big(11 + 2 \cdot \lfloor (\text{level} - 1)^{0.75} \rfloor\Big),\quad \text{clamped to odd integers } [5, 51]$$
  - L1: `11×11` | L6: `17×17` | L12: `23×23` | L25: `31×31` | L100+: `51×51` (`204m × 204m`).
- **Braiding (Dead-End Loop Injection):**
  $$\text{braidFactor}(\text{level}) = 0.34 \cdot \frac{\text{level} - 1}{(\text{level} - 1) + 18}$$
  - L1 = `0.0000` (perfect spanning tree), rising asymptotically toward `0.34`.
- **Coexistence & Guaranteed Solvability (`mazeGenerator.js`, `placementCoexistence.js`, `pathfinder.js`):**
  1. Recursive backtracker carves odd grid; `applyControlledBraiding()` adds loops.
  2. Start cell `(1, 1)` & farthest reachable BFS exit cell selected.
  3. **Sequence:** Keycards -> Hiding Spots -> Hazards (`coordinateHazardAndHidingCapacity` balances corridor budgets) -> Collectibles -> Environmental Props -> Enemies (`isSpawnCellNavigableForArchetype` verifies clear 9×9 sub-cell pathing).
  4. `validateMaze()` proves reachability from Start to every Keycard and Exit before returning.
- **Scoring & Star Rating (`scoring.js:3–250`):**
  - `Base Completion = 1500 * levelMultiplier` (`1.0x` L1 -> `4.0x` L26 linear `+0.12/lvl` -> logarithmic `+0.25*ln(1+logSteps)` capped at `12.0x`).
  - `Time Bonus = 1400 * timeBonusMultiplier` decaying cleanly beyond `calculateParTimeMs()`.
  - `Health Bonus = 700 * (health / maxHealth)`.
  - `Keycards = +300 each`, `Soul Shards = +125 each`, `Optional Collectibles = +100 each`.
  - `Damage Penalty = (4 * damageTaken) + (50 * hitsTaken)`, capped at `45%` of gross subtotal.
  - **Star Calculation:** Missing keycards or negative signed ratio -> `0★`; heavy slump `(damage > 0 || hits > 0) && perfRatio < 0.14 && timeRatio >= 2.75` -> `0★`; else `>= 0.72` -> `3★`, `>= 0.42` -> `2★`, `< 0.42` -> `1★`.

---

## 11. Rendering, Scene Graph & Shader Contracts

### 11.1 Scene Graph, Textures & Environment (`MazeSceneEngine.js`, `buildEnvironment.js`, `undergroundBackdrop.js`)

- **Zero `<canvas>` 3D Textures:** Every procedural 3D texture in `mazeSurfaceTextures.js`, `playerTextures.js`, `undergroundBackdrop.js`, `buildElevators.js`, and `buildCeilingLights.js` synthesizes raw RGBA/luminance buffers via `Uint8Array` -> `THREE.DataTexture`. Zero `THREE.CanvasTexture` instances exist in the 3D scene graph.
- **Image-Based Lighting:** `MazeSceneEngine._syncEnvironmentMap(renderer)` generates an offline cube/PMREM map using `THREE.PMREMGenerator` + `RoomEnvironment` (`scene.environmentIntensity = 0.13`) — must be tested carefully on `expo-gl` OpenGL ES 3.0 mobile FBOs (`WebGLCubeRenderTarget` / float texture support).
- **Atmospheric Fog & Distance Culling (`MazeSceneEngine.js:7373–7493`):**
  - Exponential squared distance fog (`THREE.FogExp2`, toggled by `graphics.volumetricFog`).
  - `_applyFogDistanceCulling()` hides spatial chunks and entities beyond `baseDist` (`48m` if `fogDensity >= 0.02`, else `60m`) + Spirit Lantern extension (`+2m` SoftwareGL, `+4m` perf, `+6m` balanced, `+8m` high) immediately prior to `renderer.render()`, then restores `visible = true` in `finally`.

### 11.2 Lighting Budget & Shadow Caching (`buildCeilingLights.js`, `MazeSceneEngine.js`, `threeConfig.js`)

| Light Source | Type & Count | Shadow Casting & Caching Contract | Preset / Toggle |
|---|---|---|---|
| **Player Flashlight** | 1× `THREE.SpotLight` (`0xfff9e6`, intensity `11.5`, distance `48`, angle `0.31π`, penumbra `0.62`, decay `1.35`) | Dynamic shadow-map cache (`_updateFlashlightShadowCache`) suppresses re-rendering when pose (`lightDeltaSq < 1e-6`), target pose, FOV, and nearby caster hash (`relevantCount` + quantized pose hash) are unchanged. | All presets (`castShadow` disabled on SoftwareGL/low-perf) |
| **Overhead Ceiling Pool** | Emissive merged tubes/panels + pooled up to **4 non-shadow `THREE.PointLight`s** | Reassigned smoothly to nearest active ceiling fixtures around player camera. Zero allocation per frame. | Active across presets |
| **Overhead Shadow Light** | **0–1 downward `THREE.SpotLight`** (`radius 5.4m..11.5m`) | Hysteresis selection + static shadow-map invalidation (`invalidateOverheadShadowCache`) to prevent shadow-map thrashing. | `'high'` preset only |
| **Enemy Aura Lights** | Pooled `PointLight` per nearby enemy | `maxEnemyLights`: `0` (`performance`), `1` (`balanced`), `2` (`high`). | `GRAPHICS_QUALITY_PRESETS` |
| **Spirit Lantern** | 1× `THREE.PointLight` (`0xfde68a`, distance `42`, decay `1.3`, `castShadow: false`) | Driven smoothly by `_spiritLanternBlend` while `spiritLanternRemainingMs <= 0 -> > 0`. | Active ability |
| **Subterranean Ambient / Fill** | `AmbientLight`, `HemisphereLight`, 2× non-shadow `DirectionalLight` fill | Steady facility baseline modulated during `HorrorDirector` flickers / `CEILING_POWER_OUTAGE_CONFIG` blackouts (`5.0s–6.0s` outages). | Global |

### 11.3 Spatial Chunking (`spatialChunking.js:10–80`)

- `smallMazeMaxDim = 13`: mazes `<= 13×13` (Level 1–3) stay in a single unsplit batch (`1×1`).
- Larger mazes (`15×15` up to `51×51`) slice walls, floors, ceilings, and lights into rectangular world chunks bounded by `maxChunkCells = 9` (max `6 × 6 = 36` chunks at `51×51`) whenever `triangleCount >= minTrianglesToChunk (900)`.

### 11.4 Custom GLSL Shaders (`onBeforeCompile` Hooks)

1. **World-Space Concrete Weathering (`applyWorldSpaceConcreteShader`, `mazeSurfaceTextures.js:1373–1435`):**
   - Modes: `'wall'`, `'floor'`, `'ceiling'`. Uniforms: `uWeatherSeed`, `uConcreteDetail`. Cache key: `maze-concrete-world-v7:${mode}`.
   - Modifies vertex (`#include <project_vertex>`) to export `vConcreteWorldPos` & `vConcreteWorldNormal`.
   - Modifies fragment (`#include <color_fragment>`, `#include <roughnessmap_fragment>`, `#include <normal_fragment_maps>`) using **`dFdx` / `dFdy` screen-space derivatives** (`perturbNormalArb`) under `#ifdef USE_BUMPMAP`. *(Note: requires WebGL2 or `OES_standard_derivatives` in OpenGL ES 2.0/3.0; verify shader precision qualifiers on Adreno/Mali GPUs.)*
2. **Elevator Shaft Depth Darkness (`applyShaftDepthDarknessShader`, `shaftDepthShader.js:77–160`):**
   - Uniforms: `uShaftFadeStartY (4.15)`, `uShaftFadeEndY (22.0 / 24.8)`, `uShaftMinVis (0.012)`, `uShaftDarkTint (0x030508)`, `uShaftBaseBrightness`, `uShaftCurvePower (1.15)`. Cache key: `elevator-shaft-depth-v3`.
   - Injects `vShaftWorldY` in vertex `#include <project_vertex>`, then dims `gl_FragColor.rgb` before `#include <tonemapping_fragment>` and crowns dark fade after `#include <fog_fragment>`. Supports instancing/batching (`USE_INSTANCING` / `USE_BATCHING`).
3. **Enemy Spectral Shaders (`buildEnemy.js`):** Procedural `onBeforeCompile` pulses for emissive veins/auras and Watcher's Eye reveal highlights.
4. **High-Contrast Outlines (`highContrastOutlines.js:12–100`):** When `graphics.highContrast === true`, toggles `[data-high-contrast='true']` UI tokens and activates pooled `LineBasicMaterial` (`fog: false`) `EdgesGeometry` outlines (`HIGH_CONTRAST_COLORS`: cyan-blue walls `0x7dd3fc`, crimson enemies `0xff3b5c`, teal hiding `0x2dd4bf`, emerald/rose exit).

---

## 12. Complete Procedural Audio Technical Specification

### 12.1 Audio Inventory & Engine Architecture

There are **zero binary audio files** in the project. 100% of SFX, room tones, thunderstorm ambience, adaptive horror stems, and vocals are generated programmatically in real time using browser Web Audio API (`src/game/three/sharedAudioContext.js`, `audioSynthesis.js`, `HorrorAudioEngine.js` [6,056 lines], `playerVocalSystem.js`, `StartScreenAmbienceController.js`, `PauseMenuAmbienceController.js`).

- **Node Types Verified in Source:** `AudioContext`, `GainNode`, `OscillatorNode` (sine/triangle/sawtooth/square), `AudioBufferSourceNode` (synthesized white/pink/rain/impulse buffers via `createBuffer`), `BiquadFilterNode` (lowpass/highpass/bandpass/peaking), `DelayNode`, `ConvolverNode` (procedural subterranean impulse response), `DynamicsCompressorNode`, `WaveShaperNode`, `PannerNode` (`distanceModel: 'inverse'`, configurable `spatialAudio`). **Zero `AudioWorklet` or `ScriptProcessorNode` nodes exist.**
- **Lifecycle (`sharedAudioContext.js:69–172`):** Singleton `sharedContext` unlocked synchronously on user gesture (`unlockSharedAudioContextSync()`), shared seamlessly between `StartScreenAmbienceController`, `PauseMenuAmbienceController`, and gameplay `HorrorAudioEngine`. Suspended (`suspendSharedAudioContext()`) only when muted/unmounted or backgrounded.

### 12.2 Buses, Limits & Subsystems (`HorrorAudioEngine.js:90–202`)

- **Volume Buses (`DEFAULT_AUDIO_VOLUMES`):** `master: 0.85`, `ambience: 0.55`, `effects: 0.85`, `music: 0.60`, `muted: false`.
- **Subterranean Impulse Bus (`audioSynthesis.js:7042–7170`):** Dual filtered feedback `DelayNode`s (`echoDelayA/B` with HP/LP damping) + procedural `ConvolverNode` shaft reverb.
- **Strict Polyphony Guardrails (`ENEMY_AUDIO_LIMITS`):**
  - `chaseAlertCooldownSec: 2.0`, `investigateAlertCooldownSec: 2.4`, `attackWindupCooldownSec: 0.4`, `stunCooldownSec: 0.25`, `vocalCooldownSec: 5.5`, `breathCooldownSec: 3.5`.
  - Concurrency caps: `maxConcurrentAlerts: 2`, `maxConcurrentAttacks: 2`, `maxConcurrentStuns: 3`, `maxConcurrentVocals: 1`, `maxConcurrentBreaths: 2`, `maxConcurrentFootsteps: 3`, **`maxActiveEnemyCues: 6`**.
- **Adaptive Music State Machine (`MUSIC_MOODS`):** Crossfades procedural harmonic/dissonant synth stems across `'silent'`, `'ambient'`, `'tension'`, `'chase'`.
- **Ceiling Light Audio (`CEILING_LIGHT_AUDIO_CONFIG`):** Max `2` active 60Hz hum voices (`humMaxDistance: 12.5m`), flicker arc sputters (`globalSputterCooldownSec: 0.45s`), and voltage fault power-downs.
- **Player Vocals (`playerVocalSystem.js`):** Dynamic stamina-driven breathing FSM (`resolvePlayerBreathingState`), relief sighs after prolonged sprint (`EXERTION_RELIEF_THRESHOLD_SEC`), hurt gasps (`HEAVY_DAMAGE_THRESHOLD`), exhaustion/death vocals.
- **Subtitles Queue (`subtitleQueue.js:1–151` + `AudioSubtitlesOverlay.jsx`):** Priority-eviction FIFO queue (`SUBTITLE_MAX_ENTRIES = 6`, `SUBTITLE_LIFETIME_MS = 4500ms`) preserves critical hazard/attack captions over ambient hum captions.

### 12.3 React Native Audio Porting Viability Analysis

Because Hermes/JSC on Android lacks `window.AudioContext`, three engineering paths exist (feasibility rigorously classified in Section 18):
1. **Option A — `react-native-audio-api` (Software Mansion Web-Audio C++ spec):** Provides Web Audio node APIs (`OscillatorNode`, `BiquadFilterNode`, `GainNode`, `AudioBufferSourceNode`) over native C++ `Oboe` on Android. *Caveat:* `PannerNode` / `ConvolverNode` / `DynamicsCompressorNode` feature parity at 60Hz procedural parameter automation is **unverified without device benchmarking** in this codebase.
2. **Option B (Recommended Lowest-Risk Fallback) — Offline-Baked Soundbank + `expo-audio` / Native Mixer:** Render each deterministic synthesis recipe (footsteps, lockers, 10 hazards, 3 enemies, thunderstorm beds, 4 music loops, vocals) offline using desktop Node/Headless Web Audio into crisp `.ogg`/`.wav` stems (~8–15 MB compressed), then trigger/pitch/pan via `expo-audio` or a lightweight native Android `SoundPool`/`Oboe` player mapped by identical `HorrorAudioEngine` triggers, preserving 100% of cooldowns, polyphony caps, music mood logic, and `subtitleQueue`.
3. **Option C — Custom JSI C++ Oboe Synthesizer:** Port DSP math to C++. High native NDK maintenance cost.

---

## 13. Complete React UI, Navigation & Screen Contracts

### 13.1 Navigation & Screen State Machine (`src/App.jsx`, `GameShell.jsx`)

- **Primary States:**
  - `gameLaunchState`: `'start' | 'transitioning' | 'playing'` (`isPlaying` active viewport mount).
  - Overlays on `'playing'`: `PauseScreen` (`isPauseOpen`), `SettingsView` (`isSettingsOpen`), `SaveLoadView`, `VictoryModal` (`state.hasWon` + extraction complete), `GameOver` overlay (`state.isGameOver`), `ElevatorTransitionOverlay` (`levelTransitionPhase`: `'idle' | 'closing' | 'traveling' | 'opening'`).
- **Desktop Touch-Block Gate (`src/utils/deviceSupport.js:62–250` + `TouchUnsupportedScreen.jsx`):**
  - Currently detects coarse pointers / `maxTouchPoints > 0` / Android UA and blocks gameplay behind `"APP COMING SOON"`.
  - **Android Port Requirement:** **Remove / bypass `isTouchCapableDevice()` and `monitorTouchHardware()` completely** in the Android build.
- **Developer Sandbox Exclusion Boundary (`src/game/sandbox/sandboxAccess.js`, `src/components/sandbox/*`):**
  - Strictly gated to non-production builds (`isProductionEnvironment()` fails closed) via `?sandbox=1` or `VITE_DEV_ACCESS_CODE`.
  - Excluded from Android release builds (Phase 1+ targets standard progression gameplay, auth, settings, and cloud/local saves).

### 13.2 Viewport HUD Architecture & 60fps Optimization (`MazeViewport3D.jsx`, `Minimap3D.jsx`, `CenterCrosshair.jsx`)

To preserve 60fps without React reconciliation overhead, `MazeViewport3D` intentionally **bypasses React state** for high-frequency HUD telemetry:
- **`staminaHudRef` / `staminaNumericRef` & `batteryHudRef` / `batteryNumericRef`:** Mutated imperatively inside `onFrame(payload)` callbacks directly on DOM element widths/colors/text. On React Native, replace with **`react-native-reanimated` `SharedValue`s** (`useAnimatedStyle`) updated inside the frame callback!
- **`Minimap3D` (`Minimap3D.jsx:33–728`):** Uses an imperative `syncFrame({ cell, worldPos, yaw, enemies, haz, ... })` ref method (`DEFAULT_MINIMAP_CANVAS_WIDTH = 154`, `HEIGHT = 124`, mobile landscape `106×84` in `mazeConfig.js:10`) drawing directly to HTML5 2D `<canvas>` (`minimap.js` fog-of-war exploration mask, wall rasterization, player vision cone, keycards, exit pin, Watcher's Eye enemy blips, blackout scanline distortion, Wayfinder arrow). Replace HTML5 Canvas with **`@shopify/react-native-skia`** or throttled (10–15Hz) **`react-native-svg`**.
- **Center Reticle (`CenterCrosshair.jsx` / `centerCrosshairState.js`):** Displays contextual target states (`normal`, `valid_target`, `carrying`, `invalid_placement`) and L/R action prompts driven by dirty-checked `onStealthChange` snapshots.
- **Settings Architecture (`SettingsView.jsx`, `useSettingsViewController.js`):** Identical stateful controller mounted in both `StartScreen` and `PauseScreen`; supports instant live updates to `MazeSceneEngine`, `HorrorAudioEngine`, and `useCloudSettingsSync`.

---

## 14. Android Touch Interaction Specification

### 14.1 Verified Existing Touch-Ready Schema Fields (`persistence.js` + `firestore.rules`)

Even though desktop blocks touchscreens, canonical `controls` settings already persist and validate:
- `controls.touchLookSensitivity`: `number` in `[0.5, 5.0]` (default `1.8`).
- `controls.touchControls`: `'auto' | 'always' | 'off'` (default `'auto'`).
- `controls.touchHaptics`: `boolean` (default `true`; mapped cleanly to `haptics.js` patterns).

### 14.2 `[PROPOSED]` Android Landscape Dual-Thumb & Action Control Layout

Android runs locked in **landscape orientation** (`screenOrientation: "landscape"` via `expo-screen-orientation` / `app.json`) matching the game's wide aspect ratio (`resolveAspectAwareVerticalFov`).

1. **Left Thumb Zone (Movement Virtual Joystick — lower-left safe zone):**
   - Floating or anchored analog pad (`opacity: 0.45` idle, `0.85` active).
   - Radial normalization converts thumb displacement `(dx, dy)` to continuous camera-relative `moveX`, `moveZ` vector in `[-1, 1]` instead of discrete digital WASD keys.
   - **Auto-Sprint Ring:** Pushing stick past `85%` radial threshold + dedicated Sprint toggle/hold button engages sprint (`_isSprintingThisTick`), draining stamina cleanly (`controls.touchHaptics` pulses gently on exhaustion).
2. **Right Thumb Zone (Touch-Drag Camera Look — upper/mid right viewport):**
   - Multi-touch `Gesture.Pan()` tracking independent `pointerId` so simultaneous walking + looking never drops touches.
   - Maps pixel delta `(Δx, Δy)` scaled by `(controls.touchLookSensitivity / 1.8) * baseTouchScale` (respecting `controls.invertY`) to `cameraRig.rotate(yawDelta, pitchDelta)`. No Pointer Lock required.
3. **Contextual Action Cluster (Lower-Right Thumb Arc — `[PROPOSED]`):**
   - **Primary Interact (`[PROPOSED]` replaces Mouse Left-Click):** Dynamic button visible or highlighted when `stealthState.canInteract` or hazard clearing (`Valve`, `Breaker`, `Clear Tank`, `Hide`, `Exit Lift`), showing contextual short label (`"Hide"`, `"Turn Valve"`, `"Enter Lift"`).
   - **Secondary Grip / Carry / Place (`[PROPOSED]` replaces Mouse Right-Click):** Contextually shown when targeting rubble boulders, fallen pipes, or rotten furniture (`"Pick Up"`, `"Grip"`, `"Place"`), toggling to `"Drop"`/`"Release"` while `carrying` (`CROSSHAIR_TARGET_STATES.CARRYING`).
   - **Flashlight Toggle (`L`):** Persistent icon button with live battery arc ring.
   - **Quick Camera Toggle (`C`) & 3P Distance (`V`):** Compact top-center/right utility pill when outside active menus (`3P` cycles `close`/`medium`/`far` only in Third-Person mode).
   - **Wayfinder Pulse (`H`):** Embedded directly on/beside `Minimap3D` radar corner (tap minimap or adjacent beacon icon to trigger `computeWayfinderHint`, displaying `remaining` charges).
4. **Manual Inventory Slots `1–4` (`Q`, `T`, `R`, `E`):** Vertical or horizontal compact 4-slot dock near lower-right/bottom edge showing live badge count (`inventory[type]`) and active radial cooldown sweep (`activeEffects[*RemainingMs]`). Tapping dispatches `ACTIVATE_ABILITY`.
5. **Android Hardware Back Button (`BackHandler`):** Maps hardware back during `'playing'` to Pause toggle (never exits app mid-run); closes top modal if `Settings`/`SaveLoad`/`AuthModal` is open; shows quit confirmation on `StartScreen`.

---

## 15. Firebase, Authentication, Cloud Saves & Settings Contracts

### 15.1 Plan, Config & Auth Providers (`src/services/firebase.js`, `src/context/AuthContext.jsx`)

- **Spark Plan Strict Surface:** Only **Firebase Authentication** and **Cloud Firestore** (point `getDoc`, `getDocs`, `setDoc`, `updateDoc`, `deleteDoc`). **Zero `onSnapshot` listeners, zero Cloud Functions, zero Firebase Storage.**
- **Verified Desktop Auth Methods (`AuthContext.jsx:95–215`):**
  1. `signIn(email, password)` -> `signInWithEmailAndPassword`
  2. `createAccount(email, password)` -> `createUserWithEmailAndPassword`
  3. `signInAsGuest()` -> `signInAnonymously`
  4. `convertGuestToAccount(email, password)` -> `linkWithCredential(auth.currentUser, EmailAuthProvider.credential(email, password))` (upgrades anonymous UID preserving all saves!)
  5. `signOut()` -> `firebaseSignOut(auth)`
  - *Note:* Google OAuth (`signInWithPopup`) and `sendPasswordResetEmail` do **not** exist in Desktop source.
- **React Native Auth Persistence Requirement:** Replace default browser `getAuth(app)` (`firebase.js:55`) with `initializeAuth(app, { persistence: getReactNativePersistence(AsyncStorage) })` so authenticated UIDs survive Android app kills. Migrate env keys from `import.meta.env.VITE_FIREBASE_*` to `process.env.EXPO_PUBLIC_FIREBASE_*`.

### 15.2 Firestore Security Rules & Document Contracts (`firestore.rules:1–697`)

#### A. Cloud Save Document v1 (`/players/{uid}/saves/{slotId}`)
Allowed `slotId` ∈ `['autosave', 'slot_1', 'slot_2', 'slot_3', 'slot_4', 'slot_5']`. Max UTF-8 payload enforced by client (`MAX_SAVE_DOCUMENT_BYTES = 65536` bytes; typical document ~1.5–4 KB). Rules enforce:
- `slotType == (slotId == 'autosave' ? 'autosave' : 'manual')`, `slotNumber == (null | 1..5)`.
- `slotId`, `slotType`, `slotNumber` immutable on update; `autosave` **cannot be deleted** (`allow delete: if isOwner(uid) && isManualSlotId(slotId)`).
- `updatedAt == request.time`; `createdAt` immutable after creation.
- **Standard Campaign Only (`gameMode == 'standard'`)**: sandbox saves strictly rejected (`isValidGameState`).
- **Forbidden Keys (`cloudSaveService.js:142–173`):** `maze`, `grid`, secrets/tokens, Three.js runtime markers (`isObject3D`, etc.).

**Representative Validated Cloud Save v1 JSON Document (`cloudSaveService.js` + `firestore.rules:153–355`):**
```json
{
  "schemaVersion": 1,
  "slotId": "autosave",
  "slotType": "autosave",
  "slotNumber": null,
  "slotName": "Level 4 Autosave",
  "createdAt": "<Firestore ServerTimestamp>",
  "updatedAt": "<Firestore ServerTimestamp>",
  "metadata": {
    "level": 4,
    "playtimeMs": 418250,
    "score": 8450,
    "health": 75,
    "battery": 64,
    "keysCollected": 1,
    "totalKeys": 2,
    "shardsCollected": 7,
    "totalShards": 9,
    "levelsCompleted": 3
  },
  "gameState": {
    "gameMode": "standard",
    "baseSeed": 409217,
    "seed": 287194031,
    "currentLevel": 4,
    "levelsCompleted": 3,
    "highestLevelReached": 4,
    "objectivesEnabled": true,
    "playerPos": { "row": 7, "col": 5 },
    "lastDirection": "right",
    "health": 75,
    "maxHealth": 100,
    "battery": 64,
    "maxBattery": 100,
    "damageTaken": 25,
    "hitsTaken": 1,
    "hasWon": false,
    "isGameOver": false,
    "remainingItemIds": ["item-4-shard-3", "item-4-veil-1"],
    "totalItems": 14,
    "itemsCollected": 12,
    "shardsCollected": 7,
    "totalShards": 9,
    "shardBonus": 875,
    "nonShardCollectiblesCollected": 5,
    "totalNonShardCollectibles": 5,
    "collectibleBonus": 500,
    "remainingKeycardIds": ["keycard-4-2"],
    "totalKeys": 2,
    "keysCollected": 1,
    "isExitLocked": true,
    "inventory": {
      "health_capsule": 0,
      "soul_shards": 7,
      "spectral_compass": 0,
      "phantom_veil": 1,
      "energy_cell": 0,
      "warding_charm": 0,
      "time_fragment": 1,
      "watchers_eye": 0,
      "echo_pulse": 1,
      "spirit_lantern": 0,
      "echo_reveal": 0
    },
    "activeEffects": {
      "echoRevealRemainingMs": 0,
      "phantomVeilRemainingMs": 0,
      "spectralCompassRemainingMs": 0,
      "wardingCharmsCount": 1,
      "timeFragmentRemainingMs": 0,
      "watchersEyeRemainingMs": 0,
      "spiritLanternRemainingMs": 0
    },
    "levelBaseCumulativeScore": 6920,
    "cumulativeScore": 8450,
    "completedLevelScores": {
      "1": { "level": 1, "score": 2150, "stars": 3, "completionTimeMs": 58400, "cumulativeScore": 2150 },
      "2": { "level": 2, "score": 2310, "stars": 2, "completionTimeMs": 92100, "cumulativeScore": 4460 },
      "3": { "level": 3, "score": 2460, "stars": 2, "completionTimeMs": 128300, "cumulativeScore": 6920 }
    },
    "playtimeMs": 418250
  }
}
```
- **Deterministic Restoration (`cloudSaveRestoration.js`):** On load, `reconstructGameStateFromCloudSave(saveDoc)` regenerates `generateMaze({ seed, baseSeed, level, objectivesEnabled })`, validates `playerPos` walkability, filters `maze.collectibles.items` and `maze.keycards` down to `remainingItemIds` / `remainingKeycardIds`, restores inventory/effects/scores, and dispatches `RESTORE_CLOUD_SAVE`.
- **Autosave Guardrails (`autosaveController.js:32–120`):** Never writes to `slot_1..5`; aborts if sandbox, paused in transition/elevator sequence, `hasWon`, `isGameOver`, or UID mismatch mid-async call; throttles periodic saves (`MIN_PERIODIC_AUTOSAVE_INTERVAL_MS = 60_000`) and deduplicates level-transition checkpoints.

#### B. Cloud Settings Document v2 (`/players/{uid}/settings/preferences`)
Max UTF-8 payload: `MAX_SETTINGS_DOCUMENT_BYTES = 16384` bytes (`cloudSettingsService.js:54`). List/delete denied by `firestore.rules:678–693`.

**Representative Validated Cloud Settings v2 JSON Document (`cloudSettingsService.js` + `firestore.rules:380–629`):**
```json
{
  "schemaVersion": 2,
  "audio": {
    "master": 0.85,
    "ambience": 0.55,
    "effects": 0.85,
    "music": 0.6,
    "muted": false,
    "spatialAudio": true,
    "footstepEchoes": true,
    "subtitles": false
  },
  "controls": {
    "mouseSensitivity": 0.0022,
    "touchLookSensitivity": 1.8,
    "invertY": false,
    "touchControls": "auto",
    "touchHaptics": true,
    "keyBindings": {
      "moveForward": "w",
      "moveBackward": "s",
      "moveLeft": "a",
      "moveRight": "d",
      "sprint": "shift",
      "flashlight": "l",
      "wayfinder": "h",
      "phantomVeil": "q",
      "timeFragment": "t",
      "watchersEye": "r",
      "echoPulse": "e",
      "cycleCameraDistance": "v",
      "pause": "p"
    }
  },
  "graphics": {
    "qualityPreset": "high",
    "antialias": true,
    "volumetricFog": true,
    "particlesEnabled": true,
    "highContrast": false
  },
  "gameplay": {
    "cameraMode": "first-person",
    "thirdPersonCameraMode": "character-follow",
    "fieldOfView": 65,
    "cameraShake": true,
    "scareIntensity": "medium",
    "visualScaresEnabled": true,
    "reducedMotion": false,
    "wayfinderGuide": true,
    "autosaveEnabled": true
  },
  "createdAt": "<Firestore ServerTimestamp>",
  "updatedAt": "<Firestore ServerTimestamp>"
}
```
*(Strict `firestore.rules` enforcement: `fieldOfView` integer `[55..85]` divisible by `5`; `mouseSensitivity` `[0.0005..0.01]`; `touchLookSensitivity` `[0.5..5.0]`; `keyBindings` all 13 keys lowercase, non-reserved tokens excluding `'c'`, `'escape'`, `'f1'`, etc.)*

---

## 16. Local Storage & Application Lifecycle

### 16.1 Local Persistence & Sync Meta (`src/utils/persistence.js`, `src/hooks/useCloudSettingsSync.js`)

- **Verified Storage Keys (`STORAGE_KEYS`, `persistence.js:18–24`):**
  - `'the-abyss:preferences:v1'` (legacy fallback `'maze-escape:preferences:v1'`)
  - `'the-abyss:settings:v1'` (legacy fallback `'maze-escape:settings:v1'`)
  - `'the-abyss:settings-meta:v1'` -> `{ dirtyGuestEdits, lastSyncedUid, pendingSyncUid, lastSyncedDigest, guestSnapshot, updatedAtMs }`
- **Cloud Sync State Machine (`CLOUD_SETTINGS_SYNC_STATES`, `useCloudSettingsSync.js:16–27`):**
  - States: `'LOCAL_ONLY' | 'HYDRATING_CLOUD' | 'HYDRATE_ERROR_LOCAL_FALLBACK' | 'SYNCED' | 'DIRTY_PENDING' | 'SAVING' | 'OFFLINE_PENDING'`.
  - Debounce window: `CLOUD_SETTINGS_DEBOUNCE_MS = 700 ms`; retry ceiling: `MAX_OFFLINE_SYNC_RETRIES = 3`.
  - Uses `computeSettingsDigest()` (`JSON.stringify` of canonical sorted v2 structure) + `dirtyGuestEdits` + `authEpochRef` race-guards to prevent slow network responses from overwriting newer edits or leaking across account switches.
- **React Native Storage Migration Contract:**
  - `loadAllSettings()` on Desktop is **synchronous** (`useState(() => loadAllSettings())` inside `App.jsx:182`).
  - **Recommended RN Adapter (`react-native-mmkv`):** Preserves 100% synchronous initialization parity (`storage.getString(key)` / `storage.set(key, val)`) inside `resolveStorage()` with zero splash-screen flash.
  - **Alternative Expo Go Adapter (`@react-native-async-storage/async-storage`):** Requires adding an async hydration splash gate before mounting `DesktopMazeApp` / `useCloudSettingsSync`.
  - Replace `window.addEventListener('online', ...)` / `navigator.onLine` checks (`cloudSaveService.js:246`, `cloudSettingsService.js:156`) with `@react-native-community/netinfo`.

### 16.2 Android `AppState`, Screen Pause & Audio Suspension Lifecycle

Desktop listens to `window.blur` and `document.visibilitychange` (`useContinuousInput.js`, `MazeViewport3D.jsx`). On Android:
1. **`AppState` transitions (`'active'` -> `'background'` / `'inactive'`):**
   - Immediately clear virtual joystick / touch-look gesture state (anti-stuck-movement).
   - Call `engine.setPaused(true)` and open `PauseScreen` if `gameLaunchState === 'playing'` and not already paused/game-over/won.
   - Suspend audio output (`suspendSharedAudioContext()` / native mixer pause) and stop `GLView` `requestAnimationFrame` scheduling.
   - Do **not** trigger synchronous Firestore writes inside `'background'` tear-down if network is suspended; flush local MMKV/AsyncStorage settings immediately (`saveAllSettings`) and rely on existing `autosaveController` checkpoints.
2. **Return to `'active'`:**
   - Re-enable immersive fullscreen (`expo-navigation-bar` + `expo-status-bar`) and wait for explicit player tap on Pause `"Resume"` before resuming engine physics and audio.
3. **Reduced Motion Accessibility:** Replace `window.matchMedia('(prefers-reduced-motion: reduce)')` (`App.jsx:123`, `threeConfig.js:617`) with React Native `AccessibilityInfo.isReduceMotionEnabled()` + listener.

---

## 17. Asset & Font Porting Inventory

**Critical Baseline:** Desktop relies almost exclusively on procedural code generation. There are zero external `.glb`/`.fbx` 3D models, zero `.png`/`.jpg` 3D surface textures, and zero `.mp3`/`.wav`/`.ogg` audio files.

| Asset / Resource | Desktop Path / Source | Format & Size | Android Bundling / Replacement Plan |
|---|---|---|---|
| **Start Screen Backdrop** | `src/assets/images/start_screen_background_1795627907701.jpg` | JPEG (`866 KB`) | Copy verbatim to Expo `assets/images/`; render with `<Image>` or `expo-image` behind `StartScreen` & `StartTransitionOverlay`. |
| **App Icon / Adaptive Icon** | `public/favicon.svg` | SVG (`383 B`) | Rasterize to `1024×1024` icon & Android foreground adaptive PNG (`assets/icon.png`, `assets/adaptive-icon.png`) for `app.json`. |
| **Typography: Display** | `index.html:22` CDN (`Space Grotesk` weights `500, 700`) | Google Font (SIL OFL) | Bundle static `.ttf` files (`SpaceGrotesk-Medium.ttf`, `SpaceGrotesk-Bold.ttf`) offline via `expo-font` (`useFonts`). |
| **Typography: Body** | `index.html:22` CDN (`Inter` weights `400, 500, 600, 700`) | Google Font (SIL OFL) | Bundle static `.ttf` files offline via `expo-font`. |
| **Typography: Monospace** | `index.html:22` CDN (`JetBrains Mono` weights `400, 600, 700`) | Google Font (SIL OFL) | Bundle static `.ttf` files offline via `expo-font` (used with `fontVariant: ['tabular-nums']` for HUD timers/coordinates). |
| **UI Vector Icons** | Inline JSX `<svg>` across `src/components/**` | JSX SVG | Port directly to `react-native-svg` `<Svg>/<Path>` components or `lucide-react-native` where stylistically identical. |
| **3D Textures** | `mazeSurfaceTextures.js`, `playerTextures.js`, `undergroundBackdrop.js`, `buildElevators.js` | Procedural `Uint8Array` -> `THREE.DataTexture` | Keep pure JS typed-array synthesis intact; verify `THREE.DataTexture` `texImage2D` upload under `expo-gl` ES 3.0. |
| **3D Meshes & Animations** | `src/game/three/build*.js`, `*Geometry.js`, `PlayerAnimator.js` | Procedural `BufferGeometry` + `InstancedMesh` | Reuse directly in JS once `Canvas`/DOM references are stripped from engine bootstrap. |
| **Audio / SFX / Music** | `HorrorAudioEngine.js`, `audioSynthesis.js`, `playerVocalSystem.js` | Runtime Web Audio API | **Zero binary files exist** — either run via `react-native-audio-api` (unverified parity) OR pre-bake offline `.ogg`/`.wav` soundbank assets in `assets/audio/`. |

---

## 18. Expo & Native Dependency Feasibility Assessment

All feasibility claims below are strictly classified across verification confidence tiers. **No unverified runtime compatibility is presented as confirmed working.**

### 18.1 Verification Classification Legend
- **Verified Compatibility:** Pure standard ECMAScript/React logic already inspected in source with zero DOM/browser APIs, OR official Firebase JS/React Native persistence path matching source SDK.
- **Documented Support:** Officially supported by Expo SDK / React Native documentation for Android target APIs.
- **Theoretical:** Architectural viability inferred from API specifications, not tested in this codebase.
- **Untested Assumptions:** Claims depending on Three.js `0.187.0` / `expo-gl` / custom GLSL / Web Audio behavior not yet compiled on Android.
- **Physical Android Device Validation Required:** Behaviors sensitive to Adreno vs Mali OpenGL ES 3.0 drivers, audio latency, thermal throttling, or GC jitter.

### 18.2 Subsystem & Package Matrix

| Domain / Package | Verification Classification | Evidence, Risks & Required Validation |
|---|---|---|
| **Simulation, Procedural Gen, PRNG, AI Math, Scoring (`src/game/generation/*`, `mechanics/*`, `world/*`, `engine/*`, `utils/rng.js`)** | **Verified Compatibility** | Pure ES modules using standard `Math`, `Uint32Array`, `Map`, `Set`, `Array`. Zero DOM/Window/Canvas calls. |
| **Cloud Firestore Saves v1 & Settings v2 (`firebase` `^13.4.0` + `@react-native-async-storage/async-storage`)** | **Verified Compatibility / Documented Support** | Uses point `getDoc`/`getDocs`/`setDoc`/`updateDoc`/`deleteDoc`. Must swap `getAuth()` to `initializeAuth(app, { persistence: getReactNativePersistence(AsyncStorage) })`; replace `navigator.onLine` with `NetInfo`. |
| **Core Rendering (`expo-gl`, `expo-three`, `three ^0.187.0`)** | **Untested Assumptions + Physical Android Device Validation Required** | `expo-gl` implements a WebGL/OpenGL ES translation layer with non-standard `gl.endFrameEXP()` flush semantics. **Critical Risks to Test Early on Hardware:** (1) `THREE.PMREMGenerator` + `RoomEnvironment` float/half-float render targets in `MazeSceneEngine._syncEnvironmentMap`; (2) `onBeforeCompile` `dFdx`/`dFdy` screen-space derivatives in `applyWorldSpaceConcreteShader` & `USE_INSTANCING` in `applyShaftDepthDarknessShader` on Adreno/Mali GPUs; (3) `THREE.DataTexture` row alignment & `anisotropy`; (4) Three.js `0.187.0` compatibility with current `expo-three` version (or direct `WebGLRenderer({ context: gl })` shim). |
| **Procedural Web Audio (`react-native-audio-api` vs Offline Soundbank + `expo-audio`)** | **Theoretical + Physical Android Device Validation Required** | Desktop runs 30+ simultaneous procedural Web Audio synthesis graphs (`ConvolverNode` shaft IR, `PannerNode` HRTF/equalpower, `DynamicsCompressorNode`, multi-oscillator horror drones). `react-native-audio-api` theoretically supports a subset of Web Audio nodes over C++ Oboe, but **`ConvolverNode` IR upload + `PannerNode` 3D listener churn + 60Hz param automation CPU cost are UNTESTED**. **Safer Fallback:** Pre-bake procedural synthesis recipes offline to compressed `.ogg` stems and mix cleanly via native Android audio (`expo-audio` / Oboe). |
| **Minimap 2D HUD (`@shopify/react-native-skia` or `react-native-svg`)** | **Documented Support** | Skia `Canvas` offers imperative draw parity with `minimap.js` `ctx.fillRect`/`arc`/line primitives. Verify 15–30Hz throttled redraw frame cost on mid-tier Android. |
| **Gestures & 60fps HUD Animation (`react-native-gesture-handler`, `react-native-reanimated`)** | **Documented Support** | `Gesture.Pan` (multi-pointer simultaneous left joystick + right camera drag) and `SharedValue` bars avoid JS-bridge saturation. |
| **Local Storage (`react-native-mmkv` vs `AsyncStorage`)** | **Documented Support** | `react-native-mmkv` provides synchronous read/write parity with `persistence.js` (requires custom Expo Dev Client / Prebuild; not Expo Go). `AsyncStorage` works in Expo Go with startup splash gate. |
| **Haptics, Orientation & Immersive UI (`expo-haptics`, `expo-screen-orientation`, `expo-navigation-bar`, `expo-status-bar`, `expo-font`)** | **Documented Support** | Standard Expo modules for Android landscape lock, hidden status/nav bar, offline font loading, and `haptics.js` vibration patterns. |
| **React 19 Compatibility (`react ^19.3.1` vs Expo SDK React Native version)** | **Physical Android Device Validation Required** | Verify Expo SDK release installed matches React version requirements (Expo SDK 53+ / RN 0.79+ targets React 19). Reconcile `src/` pure JS imports cleanly. |

---

## 19. Performance & Resource Budget

All Android runtime budgets below are explicitly labeled **`[PROPOSED]`** baselines derived from desktop constraints (`mazeConfig.js:6–17`, `threeConfig.js:639–658`, `spatialChunking.js`) and require benchmarking on physical Android devices before shipping.

| Metric / Budget | Desktop Verified Baseline | `[PROPOSED]` Android Tier 1 (Low-End: 3–4GB RAM, Mali-G52 / Adreno 610) | `[PROPOSED]` Android Tier 2 (Mid: 6GB RAM, Adreno 650 / Mali-G77) | `[PROPOSED]` Android Tier 3 (High: 8GB+ RAM, Snapdragon 8 Gen+) |
|---|---|---|---|---|
| **Target Frame Rate** | 60 FPS (`rAF`, clamped `50ms`) | **30 FPS locked** (`min` target; `33.3ms` budget) | **60 FPS target** (`16.6ms` frame budget; adaptive dip to `45 FPS` in L26+) | **60 FPS sustained** (`16.6ms`) |
| **Quality Preset Mapping** | `performance` / `balanced` / `high` | Default `'performance'` (DPR cap **`1.0`**, antialias **`false`**) | Default `'balanced'` (DPR cap **`1.25`**, antialias **`false`** or MSAA off) | Default `'high'` (DPR cap **`1.5`** — cap below `2.0` for thermal/fill-rate control) |
| **Dynamic Shadows** | Flashlight `SpotLight` shadow + optional L `high` overhead spot | **Disabled** (`castShadow = false`) | Flashlight shadow **optional / `512px`** map with static cache | Flashlight shadow **`1024px`** cached; **disable overhead shadow spot (`0`)** initially until thermal tested |
| **Max Active Enemy PointLights** | `0` (`perf`), `1` (`bal`), `2` (`high`) | **`0`** | **`1`** | **`1`–`2`** |
| **Particle Budget (`threeConfig.js`)** | `36` / `72` / `110` | **`24–36`** | **`56–72`** | **`90–110`** |
| **PMREM `RoomEnvironment`** | Enabled (`0.13` intensity) | **Disable or bake static tiny LUT** if FBO overhead > 2ms | Conditional based on GPU bench | Enabled if verified on `expo-gl` |
| **Fog Distance Culling** | `48m–68m` (`6×6 = 36` chunks max) | **`38m–44m`** | **`48m–56m`** | **`56m–64m`** |
| **Audio Polyphony Ceiling** | Max `6` concurrent enemy cues + ambient/music beds | Max **`4` enemy cues**, pre-baked soundbank (recommended) | Max **`6` enemy cues** | Max **`6` enemy cues** |
| **Total JS + Native GL + Audio RAM** | Browser tab | **`<= 280 MB`** PSS ceiling | **`<= 400 MB`** PSS ceiling | **`<= 550 MB`** PSS ceiling |

---

## 20. Exact Desktop-to-Android Parity & Migration Matrix

| Feature / Subsystem | Desktop Source Module(s) | Parity Strategy | Android Implementation Action |
|---|---|---|---|
| **Maze Gen, Seeds, Progression, Scoring, Pathfinding** | `mazeGenerator.js`, `levelProgression.js`, `scoring.js`, `pathfinder.js`, `rng.js`, `gameReducer.js` | **100% Exact Parity (Shared JS Core)** | Port verbatim with zero algorithm edits so saves and seeds match Desktop 1:1. |
| **Collision, World Coords & C1 Pipe Step-Over (`<= 0.38m`)** | `worldCoords.js`, `gridCollision.js`, `propCollision.js` | **100% Exact Parity (Shared JS Core)** | Port verbatim; keep swept `moveWithSubsteps`, `sampleTraversableObstacleHeight`, and dynamic collider toggles. |
| **3 Enemies (`Wraith`, `Phantom`, `Revenant`)** | `EnemyAgent.js`, `EnemyManager.js`, `enemyPlacement.js`, `buildEnemy.js`, `*Geometry.js` | **100% Exact Parity** | Port AI, staggered chase repathing, vertical awareness gate, and procedural 3D meshes. |
| **8 Hiding Spots & Cutaway Controllers** | `hidingConfig.js`, `HidingSpotAgent.js`, `HidingSpotManager.js`, 8× `*HidingController.js` | **100% Exact Parity** | Port all 8 configurations (`hidePlayerMesh`, `playerOffsetY`, cutaway opacity, flashlight exposure leak, enemy denial). Replace Left-Click entry/exit with contextual Touch Interact button. |
| **10 Environmental Hazards & Clearing Mechanics** | `hazardTypes.js`, `HazardAgent.js`, `HazardManager.js`, 10× Clearing Controllers | **100% Exact Parity** | Port all 10 hazard triggers, damage, water flood `0.62x` slow, and repair/slide/clear progress interactions. |
| **Secondary Mechanics: Rubble & Pipes Carry / Drop / Place** | `CeilingRubbleController.js`, `FallingPipesController.js`, `WallCollapseController.js` | **100% Exact Parity** | Expose contextual secondary Grip/Drop/Place touch button (`CROSSHAIR_TARGET_STATES.CARRYING` / `INVALID_PLACEMENT`) mirroring Desktop Right-Click. |
| **Secondary Mechanic: Coupled Rotten Furniture Dragging** | `RottenFurnitureController.js` | **100% Exact Parity** | Attach/release cabinet drag via secondary grip button while steering with left virtual thumbstick. |
| **Ambient Environmental Furniture Animations** | `EnvironmentalFurnitureController.js`, `buildEnvironmentalProps.js` | **100% Exact Parity** | Keep proximity creak/sway updates and `MIN_CORRIDOR_PASSAGE_WIDTH = 1.90m`. |
| **12 Collectibles & 4 Manual Slots (`Q`/`T`/`R`/`E`)** | `collectiblesConfig.js`, `CollectibleManager.js`, `collectiblePickup.js` | **100% Exact Parity** | Swept capsule pickups + 4 touchable bottom-right HUD ability slots with live charge badges & radial timers. |
| **Legacy `powerups.js` (`Wall Pass` / `Coin Magnet`)** | `powerups.js` | **Exclude from UI** | Do **not** expose `Wall Pass` touch controls or HUD slots; retain reducer keys only if maintaining state serialization shape. |
| **Elevator Spawn & Extraction Sequences** | `ElevatorExitSequence.js`, `ElevatorExtractionSequence.js`, `elevatorLevelTransition.js`, `levelArrivalSequence.js`, `spawnSequenceStages.js`, `ElevatorTransitionOverlay.jsx`, `StartTransitionOverlay.jsx` | **100% Exact Parity** | Port 3D elevator descent/ascent animations and RN Reanimated door overlay transitions verbatim. |
| **Aspect-Aware Vertical FOV (`55°–85°` -> `<= 95°`)** | `threeConfig.js` (`resolveAspectAwareVerticalFov`), `CameraRig.js` | **100% Exact Parity** | Essential for ultra-wide `20:9` Android phones (`aspect ~ 2.22`) and tablets (`~1.6`). Keep damping/clamping math untouched. |
| **First-Person & Third-Person Camera (`C` / `V`)** | `CameraRig.js`, `PlayerAnimator.js`, `buildPlayer.js` | **100% Exact Parity** | Touch buttons toggle `1P/3P` and cycle `close (2.4m) / medium (4.2m) / far (6.2m)` presets. Replace mouse look with right-half multi-touch pan. |
| **High-Contrast Outlines & Theme Toggle** | `highContrastOutlines.js`, `tokens.css` (`[data-high-contrast='true']`) | **100% Exact Parity** | Wire `graphics.highContrast` to RN UI theme tokens and Three.js `EdgesGeometry` batch/unit pools. |
| **Subtitles Queue & Caption Stack** | `subtitleQueue.js`, `AudioSubtitlesOverlay.jsx` | **100% Exact Parity** | Keep 6-entry priority FIFO (`4500ms`) rendered cleanly in safe-area top/bottom caption overlay. |
| **Procedural 3D Textures & Shaders** | `mazeSurfaceTextures.js`, `playerTextures.js`, `shaftDepthShader.js`, `spatialChunking.js` | **Port + Verify on GL** | Keep `Uint8Array` -> `DataTexture`; validate `dFdx`/`dFdy` + `PMREMGenerator` on physical Adreno/Mali GPUs. |
| **Procedural Web Audio Engine** | `HorrorAudioEngine.js`, `audioSynthesis.js`, `playerVocalSystem.js`, `*AmbienceController.js` | **Adapt for Android Audio** | Keep cue/cooldown/mood/vocal FSMs identical; synthesize via `react-native-audio-api` (if validated) OR offline-baked soundbanks over native Oboe/`expo-audio`. |
| **Minimap Radar & Wayfinder (`H`)** | `minimap.js`, `wayfinder.js`, `Minimap3D.jsx` | **Rebuild Renderer, Keep Logic** | Reuse `buildMinimapSnapshot` + `createExplorationState`; render in `@shopify/react-native-skia` (`106×84+` scaled dp) at 15–30Hz. |
| **HUD Vitals & Telemetry Bars** | `MazeViewport3D.jsx`, `CenterCrosshair.jsx`, `levelHudFormat.js` | **Rebuild in RN + Reanimated** | Bind stamina/battery/exposure/fade directly to Reanimated `SharedValue`s at 60Hz with zero React state thrash. |
| **Desktop Touch Gate (`TouchUnsupportedScreen`)** | `deviceSupport.js`, `TouchUnsupportedScreen.jsx` | **Remove Completely** | Must not exist in Android runtime. |
| **Developer Sandbox & Audio Debug** | `sandbox/*`, `components/sandbox/*`, `?audioDebug=1` | **Exclude from Release Port** | Intentionally omitted from Android campaign APK scope; strip sandbox route/UI in initial Android build. |
| **Firebase Auth, Cloud Saves v1 & Settings v2** | `firebase.js`, `AuthContext.jsx`, `cloudSaveService.js`, `cloudSettingsService.js`, `cloudSaveRestoration.js`, `autosaveController.js`, `useCloudSettingsSync.js` | **100% Schema Parity** | Same `firestore.rules` schemas; swap `getAuth()` -> `initializeAuth(..., getReactNativePersistence(AsyncStorage))`; migrate `VITE_*` -> `EXPO_PUBLIC_*`. |

---

## 21. Android Implementation Dependency Graph & Development Sequence

Build phases are strictly ordered by dependency closure so high-risk native `expo-gl`/Audio unknowns fail fast before full UI/gameplay integration:

```
Phase 0: Repo & Shared Core Extraction
  └─> Phase 1: Expo GL / Three.js / Shaders / Texture Spike (DEVICE BENCHMARK GATE)
        ├─> Phase 2A: Native Audio Spike (react-native-audio-api vs Baked Soundbank)
        └─> Phase 2B: Engine Decoupling & Touch Input Rig (CameraRig + Dual-Thumb)
              └─> Phase 3: Full Simulation Managers (AI, 8 Hiding, 10 Hazards, Collectibles, Elevators)
                    └─> Phase 4: Native UI, Reanimated HUD, Skia Minimap & Lumen Vault Screens
                          └─> Phase 5: Firebase RN Auth Persistence, MMKV/AsyncStorage, Cloud Saves v1 & Settings v2
                                └─> Phase 6: AppState Lifecycle, Tiered Thermal Profiling & Physical Android QA
```

1. **Phase 0 — Extract Pure Game Core Package:** Copy pure ES modules (`src/game/engine/`, `generation/`, `mechanics/`, `world/`, `utils/rng.js`, `scoring.js`) untouched into a shared workspace/directory. Configure Jest/Node determinism unit tests comparing generated `maze.grid`, entity IDs, and scores against Desktop snapshots.
2. **Phase 1 — `expo-gl` + Three.js `0.187.0` Technical Spike (Critical Gate):** Boot a single minimal `GLView` rendering a `11×11` procedural maze using `DataTexture`, `applyWorldSpaceConcreteShader`, `applyShaftDepthDarknessShader`, `PMREMGenerator` (`RoomEnvironment`), and `SpotLight` shadow caching on physical low/mid/high Android phones. Establish fallback flags (`disablePMREM`, shader precision fixes, shadow toggle) right away.
3. **Phase 2 — Audio Architecture Lock & Dual-Thumb Input:**
   - Benchmark `react-native-audio-api` polyphony (`HorrorAudioEngine` drone + 6 enemy cues + `ConvolverNode`) vs pre-baked `.ogg` stems on Android hardware; finalize the audio driver behind `HorrorAudioEngine`'s existing public method interface (`onFlashlightToggle`, `onStartElevatorDescent`, `update(delta, ctx)`).
   - Remove DOM dependencies from `MazeSceneEngine.js` constructor (`canvasHost.appendChild`, `document.createElement`, `ResizeObserver`) by injecting an abstract `{ width, height, pixelRatio, gl, renderer }` host adapter. Wire `Gesture.Pan` multi-touch left virtual stick + right look pad.
4. **Phase 3 — Full 3D Simulation Parity:** Enable `EnemyManager`, `HidingSpotManager` + 8 controllers, `HazardManager` + 10 clearing controllers (incl. secondary rubble/pipe carry & rotten furniture drag), `CollectibleManager`, `HorrorDirector`, and both Elevator cutscenes.
5. **Phase 4 — Native Lumen Vault UI, HUD & Skia Minimap:** Implement `StartScreen` (`866 KB` hero JPEG), `SettingsView`, `PauseScreen`, `VictoryModal`, `SaveLoadView`, `AuthModal`, `AudioSubtitlesOverlay` (`subtitleQueue.js`), `CenterCrosshair`, Reanimated 60fps vital bars, and Skia `Minimap3D`.
6. **Phase 5 — Storage, Cloud Saves v1 & Settings v2:** Integrate `@react-native-async-storage/async-storage` / `react-native-mmkv`, `initializeAuth` RN persistence, NetInfo offline detection, `autosaveController`, `cloudSaveRestoration`, and `useCloudSettingsSync`. Validate against live `firestore.rules`.
7. **Phase 6 — Android Lifecycle & QA:** Wire `AppState` auto-pause, `BackHandler`, `expo-haptics`, `expo-screen-orientation` landscape lock, immersive bars, and extended thermal soak tests across Levels 1, 11 (Revenant unlock), and 26+ (`51×51` max chunk grid + 10/10 hazards).

---

## 22. Contradictions, Unknowns & Verification Register

| ID | Description | Evidence / Source | Affected Systems | Impact | Required Decision / Validation |
|---|---|---|---|---|---|
| **V1** | **`MOBILE_PORTING_CONTEXT.md` falsely specifies Google OAuth & password reset** (`signInWithPopup`, `sendPasswordResetEmail`) | `MOBILE_PORTING_CONTEXT.md:36,343` vs `src/context/AuthContext.jsx:6–160` (Email/Password + Anonymous + `linkWithCredential` only) | Auth flow, dependencies | Avoids unnecessary native Google Sign-In SDK configuration & play-services SHA-1 setup | Confirm Email/Password + Guest + Upgrade matches Android product scope (no OAuth). |
| **V2** | **`MOBILE_PORTING_CONTEXT.md` lists non-existent settings keys** (`brightness`, `gamma`, `showMinimap`, `showCrosshair`, `showTimer`, `showDebugHud`) & slightly stale hiding metrics | `MOBILE_PORTING_CONTEXT.md:198–205, 326–332` vs `persistence.js:570–616`, `firestore.rules:380–629`, `hidingConfig.js` | Cloud Settings v2, `SettingsView`, Hiding | Writing unknown keys violates `firestore.rules` `.keys().hasOnly(...)` and throws `permission-denied` | Enforce exact `extractCanonicalSettings` v2 keys and exact `hidingConfig.js` constants. |
| **V3** | **`expo-gl` + Three.js `0.187.0` shader, `PMREMGenerator` & `dFdx/dFdy` GPU stability** | `MazeSceneEngine.js:999–1008`, `mazeSurfaceTextures.js:1422`, `shaftDepthShader.js` | 3D Rendering, Shadows, Maze Concrete | Potential shader compile error, black screen, or FBO crash on Mali/Adreno ES 3.0 drivers | Run **Phase 1 hardware spike** on >= 2 physical Android GPUs (Adreno + Mali) before full port. |
| **V4** | **Web Audio synthesis engine (`6,056` lines) has zero binary assets & unverified RN Web Audio parity** | `HorrorAudioEngine.js`, `audioSynthesis.js`, zero `.mp3/.wav/.ogg` files | All Audio, Subtitles, Adaptive Music | `react-native-audio-api` may drop frames, clip, or miss `ConvolverNode`/`PannerNode` behaviors | Benchmark `react-native-audio-api` in Phase 2A; maintain pre-baked `.ogg` soundbank fallback trigger parity. |
| **V5** | **Constructor tightly couples DOM `canvasHost` (`appendChild`, `getBoundingClientRect`, `detectSoftwareWebGL` `<canvas>`)** | `MazeSceneEngine.js:219, 401–404, 806–817, 976–980, 1289` | Engine Bootstrap, Resize | Cannot execute `new MazeSceneEngine()` in React Native without refactoring host DOM access | Refactor constructor to accept an injected platform adapter `{ width, height, pixelRatio, createRenderer }`. |
| **V6** | **`thirdPersonCameraDistance` is cycled (`V`) in-session but absent from Settings v2 Firestore schema** | `threeConfig.js:118–167`, `cloudSettingsService.js:94–104` | Camera UX | Cycling `V` resets to `'medium'` on app restart unless cached locally outside Settings v2 | Decide whether to persist `thirdPersonCameraDistance` locally in MMKV (separate from Firestore `preferences` doc so `firestore.rules` stays intact). |
| **V7** | **`soul_shards` `scoreValue: 100` in config vs `perShardBonus: 125` in scoring module** | `collectiblesConfig.js:62` vs `scoring.js:21, 82` | HUD Score, Cloud Save Score | Any UI displaying `100` will disagree with `gameReducer`'s actual `+125` award | Keep runtime calculation at `125` (`scoring.js`) for Firestore save compatibility. |
| **V8** | **Touch Action Button Overlap / Ergonomics (`[PROPOSED]` 2-thumb vs Secondary Carry/Drag)** | `MazeViewport3D.jsx` uses L/R mouse clicks simultaneously while moving/looking | Hiding, Rubble/Pipes Carry, Rotten Furniture Drag | Carrying boulders or dragging furniture requires holding/steering left thumb while tapping/releasing action | Prototype `[PROPOSED]` right-thumb contextual buttons on physical phone screens in Phase 2B. |
| **V9** | **Expo Go vs Custom Dev Client (`react-native-mmkv` / `react-native-audio-api` / `expo-gl`)** | Native JSI C++ modules do not ship in stock Expo Go | Build Toolchain, Local Sync Storage | Choosing `react-native-mmkv` or native audio requires Expo Prebuild / EAS Build Dev Client | Lock Expo SDK version + decide between Dev Client (`mmkv` sync) vs `AsyncStorage` splash hydration. |

---

## 23. Source Traceability & Completeness Audit

### 23.1 Exhaustive Workspace Inspection Inventory

- **Top-Level Configs & Root Files Inspected (12 files + companion doc):**
  `package.json`, `index.html`, `metadata.json`, `vite.config.js`, `eslint.config.js`, `firebase.json`, `firestore.rules`, `.env.example`, `.gitignore`, `README.md`, `bun.lock`, `public/favicon.svg`, `MOBILE_PORTING_CONTEXT.md`.
- **`src/` Subdirectories Inspected (167 files total across all 19 folders):**
  - Entry & Assets (`3`): `src/main.jsx`, `src/App.jsx`, `src/assets/images/start_screen_background_1795627907701.jpg`
  - Context (`3`): `AuthContext.jsx`, `authErrors.js`, `useAuth.js`
  - UI Components (`34`): `auth/` (2), `common/` (7), `game/` (16), `gate/` (1), `layout/` (1), `sandbox/` (3), `save/` (2), `settings/` (3)
  - Simulation Engine (`7`): `src/game/engine/*` (`gameReducer.js`, `autosaveController.js`, `cloudSaveRestoration.js`, `elevatorLevelTransition.js`, `levelArrivalSequence.js`, `spawnSequenceStages.js`, `unsavedProgress.js`)
  - Procedural Generation (`12`): `src/game/generation/*` (`mazeConfig.js`, `mazeGenerator.js`, `pathfinder.js`, `keycardPlacement.js`, `collectiblePlacement.js`, `enemyPlacement.js`, `hazardPlacement.js`, `hazardTypes.js`, `hidingSpotPlacement.js`, `environmentalPropPlacement.js`, `placementCoexistence.js`, `placementPreferences.js`)
  - Mechanics (`10`): `src/game/mechanics/*` (`collectiblesConfig.js`, `hidingConfig.js`, `scoring.js`, `levelProgression.js`, `movement.js`, `minimap.js`, `wayfinder.js`, `runTimer.js`, `gridBounds.js`, `powerups.js`)
  - Sandbox Logic (`5`): `src/game/sandbox/*` (`sandboxAccess.js`, `sandboxConfig.js`, `sandboxDiagnostics.js`, `sandboxSession.js`, `sandboxTopology.js`)
  - Three.js Engine, Builders, Controllers, Shaders & Web Audio (`70`): `src/game/three/*` (all 70 files including `MazeSceneEngine.js`, `CameraRig.js`, `threeConfig.js`, `HorrorDirector.js`, `HorrorAudioEngine.js`, `audioSynthesis.js`, `playerVocalSystem.js`, `sharedAudioContext.js`, `PlayerAnimator.js`, all 8 Hiding Controllers, all 10 Hazard Clearing Controllers + `EnvironmentalFurnitureController.js`, all procedural geometry/texture/shader/elevator modules)
  - World & Collision (`3`): `src/game/world/*` (`worldCoords.js`, `gridCollision.js`, `propCollision.js`)
  - Hooks, Services, Utils & CSS (`19`): `src/hooks/*` (3), `src/services/*` (3), `src/utils/*` (4), `src/styles/*` (9)
- **Omitted Directories:** `node_modules/` and `dist/` (excluded third-party dependency trees and build outputs).

### 23.2 Companion Cross-Reference & Read-Only Integrity Guarantee

- **Companion Reference:** High-level product identity, theme palette, and gameplay overview remain documented in `/MOBILE_PORTING_CONTEXT.md` (`THE-ABYSS-DESKTOP-TO-ANDROID-COMPLETE-CONTEXT-EXTRACTION-001`), with verified corrections enumerated in **Section 1** of this specification.
- **Strictly Read-Only Confirmation:** Zero existing workspace files, dependencies, package configs, Vite/Firebase configs, `firestore.rules`, assets, or `/MOBILE_PORTING_CONTEXT.md` were modified, renamed, or deleted. Only `/MOBILE_PORTING_TECHNICAL_SPECIFICATION.md` was created.
