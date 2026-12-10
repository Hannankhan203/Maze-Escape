# 06 — Movement, Facing, Settings Persistence & Exact Game-Loop Execution Order

This document details camera-relative locomotion, FP stationary yaw deadzone, settings vs save persistence, and the exact per-frame execution order extracted from:
- `src/game/mechanics/movement.js`, `src/game/mechanics/gridBounds.js`, `src/game/mechanics/powerups.js`
- `src/game/world/worldCoords.js`, `src/game/world/gridCollision.js`, `src/game/world/propCollision.js`
- `src/game/three/MazeSceneEngine.js`
- `src/App.jsx`, `src/components/settings/settingsConfig.js`, `src/utils/persistence.js`, `src/services/cloudSettingsService.js`, `src/services/cloudSaveService.js`, `src/hooks/useCloudSettingsSync.js`

---

## 1. Movement & Player-Facing Behavior

### Core Movement Parameters (`movement.js`, `worldCoords.js`, `MazeSceneEngine.js`)
- **Speeds**: Walk `5.5 m/s`, Sprint `9.0 m/s` (identical in FP and TP).
- **Collision Footprint**: `PLAYER_RADIUS = 0.75m` (`worldCoords.js`), `CELL_SIZE = 4m`, `WALL_HEIGHT = 3m`.
- **Vertical Traversal**: No manual jump or manual crouch keys exist. Automatic step-up (`PLAYER_STEP_UP_SPEED = 6.0`, `PLAYER_TRAVERSAL_GRAVITY = 24.0`, `propCollision.js`) climbs over low pipes/debris; crouching occurs automatically inside hiding spots and hazard interactions.

### Camera-Relative Basis & Character Heading (`MazeSceneEngine.stepMovement`, lines 9529–9950)
| Perspective | Movement Forward/Right Vectors | Character Heading (`_playerGroup.rotation.y` / `cameraRig._yaw`) |
| --- | --- | --- |
| **First-Person** | `cameraRig.getForwardVector()` / `getRightVector()` (look yaw) | Governed by `_stepFirstPersonBodyFollow()` (see stationary deadzone below); moving reconciles body toward look yaw at `14.0/s`. |
| **Third-Person Character Follow** | `cameraRig.getForwardVector()` / `getRightVector()` (look yaw) | Immediately locked to `cameraRig.getLookDirection().yaw` (except during directional furniture pushing/dragging). |
| **Third-Person Free Look** | `cameraRig.getCameraForwardVector()` / `getCameraRightVector()` (`_orbitYaw`) | While moving (`!isHandlingFurniture`), computes target heading `atan2(-moveX, -moveZ)` and smoothly rotates character yaw via `cameraRig.setCharacterYaw(nextYaw)` at `freeLookTurnSpeed = 14/s`. When stationary, character keeps its last facing while the player orbits `360°` freely around them. |

### First-Person Stationary Yaw Deadzone (`MazeSceneEngine._stepFirstPersonBodyFollow`)
- Active only in steady `FP_EMBODIED` when player is stationary and not in a hiding/hazard lock:
  - Looking within `±FP_STATIONARY_YAW_DEADZONE_RAD` (`±40°`) leaves feet/legs planted while `PlayerAnimator` twists the upper spine smoothly (`fpLookYawTwist`, `0.3×`, max `0.28 rad`).
  - Turning past `40°` sets `catchingUp = true` and rotates `_playerGroup.rotation.y` toward camera yaw at `7.5/s` (hard-clamping max lag at `68°`), clearing catch-up once within `0.008 rad`.
  - Moving immediately exits stationary deadzone and reconciles body yaw at `14.0/s`.

---

## 2. Settings Ownership, Sync & Persistence

| Field | Valid Values | Default | Persisted in `localStorage`? | Persisted in Firestore Cloud Settings? | Persisted in Cloud Save Slots? |
| --- | --- | --- | :---: | :---: | :---: |
| `settings.gameplay.cameraMode` | `'first-person'`, `'third-person'` | `'first-person'` | **Yes** (`persistence.js`) | **Yes** (`cloudSettingsService.js`) | **No** (`cloudSaveService.js`) |
| `settings.gameplay.thirdPersonCameraMode` | `'character-follow'`, `'free-look'` | `'character-follow'` | **Yes** (`persistence.js`) | **Yes** (`cloudSettingsService.js`) | **No** (`cloudSaveService.js`) |
| `cameraDistancePreset` | `'close'` (`2.4m`), `'medium'` (`4.2m`), `'far'` (`6.2m`) | `'medium'` | **No** (session-only in `CameraRig`) | **No** | **No** |

### Synchronization Flow
- `settingsConfig.js` exposes `thirdPersonCameraMode` in the **Graphics & Gameplay** settings section (`Character Follow` vs `Free Look`), alongside `fieldOfView` (`55–85`, default `65`), `cameraShake`, `mouseSensitivity`, and `invertY`.
- `persistence.js` normalizes legacy keys (`rawGameplay.defaultCamera`, `rawGameplay.thirdPersonMode`) into canonical `gameplay.cameraMode` and `gameplay.thirdPersonCameraMode`.
- `cloudSettingsService.js` strictly validates both fields against `VALID_CAMERA_MODES` and `VALID_THIRD_PERSON_MODES`.
- `useCloudSettingsSync.js` debounces and merges changes between `localStorage` and Firestore whenever `recordUserSettingsChange()` fires (including live `C` key toggles in `App.jsx`).

---

## 3. Exact Game-Loop Execution Order (`MazeSceneEngine.stepFrame`, lines 11014–12077)

Preserving this exact ordering is **mandatory** to prevent 1-frame weapon lag, flashlight jitter, FP near-plane clipping, or body popping during switches:

```text
[1] Frame Delta & Shake Decay
    ├── Clamp safeDelta; decay damage immunity & cameraShakeIntensity
    └── cameraRig.setShakePitch(0), cameraRig.setShakeRoll(shakeZ)

[2] Scripted Sequence OR Active Gameplay Simulation
    ├── IF Spawn Sequence active (ElevatorExitSequence):
    │     └── Update spawn pose, cameraRig position/yaw, FP pitch/roll stagger
    ├── ELSE IF Extraction Sequence active (ElevatorExtractionSequence):
    │     └── Update extraction pose, fpEyeOffsetY, setCharacterYaw (Free Look) or setLookDirection
    └── ELSE (Normal Gameplay):
          ├── 2a. stepMovement(safeDelta, { updateAnimation: false })
          │        • Camera-relative input (orbit vectors in Free Look, look vectors otherwise)
          │        • Grid & dynamic prop collision (gridCollision.js, propCollision.js)
          │        • Free Look character turn (14/s)
          ├── 2b. Vertical grounding / automatic step-up & gravity
          ├── 2c. Update all 10 Hazard Controllers
          │        • Apply controller.getFirstPersonEyeOffsetY() to cameraRig ONLY if mode === FIRST_PERSON
          ├── 2d. Update all 8 Hiding Controllers
          │        • Advance enter/concealed/exit phases, door/curtain cutaways, setHidingState / updateHidingPoseHeights
          ├── 2e. Mid-entry Revenant hiding denial check
          ├── 2f. _updateWeaponStateMachine(safeDelta)
          ├── 2g. _syncPlayerMotionSample()
          ├── 2h. _stepFirstPersonBodyFollow(safeDelta)  [stationary ±40° deadzone / catch-up]
          ├── 2i. playerAnimator.update(safeDelta, motionSample)
          │        • Locomotion + FP lean scaling + FP look twist/pitch + TP weapon + 18 overlays
          ├── 2j. _syncFirstPersonHazardClearance(safeDelta)  [6-probe rear pivot + eye-Y guard]
          └── 2k. Sync carried rubble/pipe meshes to animated hand sockets

[3] Perspective-Invariant Gameplay Systems
    ├── Collectibles swept 3D capsule CCD (collectiblePickup.js)
    ├── Elevator dust & exit gate unlock animation
    ├── Stamina drain/regen & flashlight battery drain/flicker
    ├── HUD _onFrame callback (stamina, battery, minimap)
    ├── Sound emission decay & spotlight intensity/flicker
    ├── hidingSpotManager.update() (exposure, warning, forced ejection)
    ├── enemyManager.update() (AI perception/pathing/attacks on playerWorldPos)
    ├── _updateFlareProjectiles(safeDelta) (flareProjectilePhysics.js)
    ├── hazardManager.update()
    └── _notifyStealthChange()

[4] Camera & Perspective Presentation Pass  ◄── MUST RUN AFTER [2] & [3]
    ├── 4a. cameraRig.update(safeDelta)
    │        • Computes FP/TP/FreeLook/Hiding/Arrival transform, collision sweeps, 0.35s transitions
    ├── 4b. _stepCameraVisibilityHandoff(safeDelta) & _fpEmbodiedAwaitingSettle check
    │        • Evaluates camDistToEye vs 0.42m (FP hide), 0.40m (TP show), 0.14m (FP settle)
    │        • Triggers syncPlayerVisibility() when threshold met
    ├── 4c. _syncFirstPersonHeadVisibility()  [hysteresis >= 0.24m]
    ├── 4d. _syncCameraAimFov(safeDelta)      [FP -5.5° ADS zoom; TP 0°]
    ├── 4e. _syncWeaponPresentationVisibility() [FP rig vs tpFlareGun + hide world arms in FP]
    ├── 4f. _updateFirstPersonWeaponRig(safeDelta)
    ├── 4g. Post-visibility carried rubble/pipe mesh sync
    └── 4h. _syncFlashlightRig()              [camera parent in FP vs world flashlightRig in TP]

[5] World Visuals, Shadows, Audio & Render
    ├── horrorDirector.update()
    ├── Shaft darkness, spirit lantern, atmospheric particles, ceiling lights, water tank decoys
    ├── _updateFlashlightShadowCache()
    ├── Environmental furniture animation
    ├── audioEngine.update()
    └── renderFrame()  ──▶ renderer.render(scene, camera)
```
