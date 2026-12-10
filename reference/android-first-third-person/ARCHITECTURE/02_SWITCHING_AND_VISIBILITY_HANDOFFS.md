# 02 — Perspective-Switch State Machine & Visibility Handoffs

This document traces the complete perspective-switching pipeline, distance-gated visibility handoffs, settle gating, interruption handling, and engine lifecycle from:
- `src/hooks/useContinuousInput.js`
- `src/App.jsx`
- `src/components/game/MazeViewport3D.jsx`
- `src/game/three/MazeSceneEngine.js`
- `src/game/three/CameraRig.js`

---

## 1. End-to-End Switch Trigger Path

1. **Input Capture (`src/hooks/useContinuousInput.js:304–309`)**:
   - `'c'` is locked in `RESERVED_FIXED_KEY_TOKENS` (`threeConfig.js`) and cannot be rebound.
   - On non-repeating `keydown` for `'c'` while `enabled` (`isInteractive`) is true, `event.preventDefault()` runs and invokes `onToggleCameraMode?.()`.
   - `isInteractive` in `MazeViewport3D.jsx` requires: `controlsEnabled && !showDiagnosticsModal && !hasWon && !isGameOver && !isLevelTransitioning && !isArrivalLocked && !isExtractionSequenceActive`.
2. **Settings State Mutation (`src/App.jsx:2283–2303`)**:
   - `handleToggleCameraMode()` flips `prev.gameplay.cameraMode` between `CAMERA_MODES.FIRST_PERSON` and `CAMERA_MODES.THIRD_PERSON`.
   - Runs `sanitizeAllSettings()`, writes to `localStorage` via `saveAllSettings(canonical)`, updates React `settings` state, and queues cloud sync via `recordUserSettingsChange(canonical, { category: 'gameplay', key: 'cameraMode' })`.
3. **Engine Synchronization (`src/components/game/MazeViewport3D.jsx:1926–1932`)**:
   - `useEffect(() => engineRef.current?.setCameraMode(resolvedCameraMode), [resolvedCameraMode])`.
   - `useEffect(() => engineRef.current?.setThirdPersonCameraMode(resolvedThirdPersonMode), [resolvedThirdPersonMode])`.
4. **Direct Engine Toggle API (`MazeSceneEngine.js:9066–9075`)**:
   - `toggleCameraMode(options)` guards `isDisposed || !cameraRig || isGameOver || hasWon` and delegates to `setCameraMode(nextMode, options)`.

---

## 2. `MazeSceneEngine.setCameraMode(mode, options)` Sequence (`MazeSceneEngine.js:9012–9064`)

When `setCameraMode(mode, { immediate = false })` executes:
1. **Hazard Eye-Offset Pre-Sync**: If `isAnyHazardInteractionActive()`, updates `cameraRig.setPlayerPosition(px, py + fpEyeOffset, pz)` so the transition start/end anchor accounts for crouching hazard eye offsets (`fpEyeOffset` in FP, `0` in TP).
2. **CameraRig Transition Start**: Calls `nextMode = this.cameraRig.setMode(mode, options)`:
   - **Duplicate switch guard**: If `nextMode === this._mode && !immediate`, `CameraRig.setMode` returns immediately (no restart, no jitter).
   - **Interruption handling**: If already mid-transition (`_transitioning === true`) and toggled back, `CameraRig` snapshots the live `camera.position` and `camera.quaternion` into `_transitionStartPos` / `_transitionStartQuat`, resets `_transitionElapsed = 0`, and interpolates smoothly back over `0.35s` using cubic smoothstep `t * t * (3 - 2 * t)`.
   - **Mode-switch Free-Look sync**: Leaving `FREE_LOOK` for FP reconciles look yaw cleanly; entering `FREE_LOOK` initializes `_orbitYaw`/`_orbitPitch` from current look direction.
3. **Mode-Change Side Effects (when `prevMode !== nextMode`)**:
   - Switching **to TP**: Resets FP hazard clearance (`_resetFirstPersonHazardClearance({ restorePivot: true })`) and aligns player body to camera (`_resetFirstPersonBodyFollowState({ alignBodyToCamera: true })`).
   - Switching **to FP**: Resets FP body follow state (`alignBodyToCamera: false`).
   - **Weapon State Preservation**: Preserves equipped slot (`EMPTY_HANDS` / `FLARE_GUN`), ammo, chamber loaded flag, and active `1.65s` reload progress across switches. If animated (`!options.immediate`) and currently `WEAPON_STATES.AIMING`, safely releases active ADS via `setWeaponAiming(false)`.
4. **Visibility Handoff Arming**: Calls `_beginCameraVisibilityHandoff(prevMode, nextMode, Boolean(options.immediate))`.
5. **Floor Hatch Live Sync**: If `floorHatchController.isActive()`, invokes `floorHatchController.syncCameraModeState({ immediate })` so the underground pit lid peep-crack (`0.18` FP ↔ `0.0` TP) and `centerYaw` flip immediately.
6. **Immediate Presentation Refresh**: Calls `syncPlayerVisibility()`, re-syncs carried rubble/pipes meshes to hands, calls `_syncFlashlightRig()` and `_updateFlashlightShadowCache()`.

---

## 3. Visibility Handoff State Machine & Thresholds

Why distance-gated handoffs exist:
- During **FP → TP**, revealing the full 3D head/body on frame 0 would cause the camera (starting inside the eye socket) to clip through the inside of the skull as it pulls backward.
- During **TP → FP**, hiding or switching to `FP_EMBODIED` on frame 0 would make the character pop out of existence while the camera is still `4.2m` away.

### Exact Constants (`MazeSceneEngine.js`)
| Constant | Value | Meaning |
| --- | ---: | --- |
| `CAMERA_TRANSITION_FP_HIDE_DISTANCE` | `0.42` m | During TP → FP, distance from camera to player eye at which full TP player switches to FP presentation |
| `CAMERA_TRANSITION_TP_SHOW_DISTANCE` | `0.40` m | During FP → TP, distance from camera to player eye at which hidden player reveals as `FULL` |
| `CAMERA_TRANSITION_SETTLE_FALLBACK_SEC` | `0.15` s | Safety timeout after `cameraRig.isTransitioning()` finishes so handoff always resolves even if wall collision pins camera close |
| `FP_EMBODIED_SETTLE_MAX_DISTANCE` | `0.14` m | Maximum camera-to-eye distance allowed before revealing `FP_EMBODIED` torso during FP settle |

### State Transitions (`_beginCameraVisibilityHandoff`, `_stepCameraVisibilityHandoff`, `syncPlayerVisibility`)

1. **Immediate Mode (`immediate === true` or `prevMode === nextMode`)**:
   - `_cameraVisibilityHandoff.active = false`, `_fpEmbodiedAwaitingSettle = false`.
   - Applies target presentation (`FULL` or `FP_EMBODIED`) immediately on the same frame.

2. **TP → FP Animated Handoff (`targetMode === FIRST_PERSON`)**:
   - Armed with `{ active: true, targetMode: FIRST_PERSON, playerVisible: true, settleElapsed: 0 }`.
   - While active: `_isShowingFullPlayerDuringFpHandoff()` returns `true` → `_getEffectiveThirdPersonPresentation()` stays `true` → player stays in `FULL` mode with `tpFlareGun` and world `flashlightRig`.
   - Each frame after `cameraRig.update()`: `_stepCameraVisibilityHandoff(delta)` computes 3D distance `camDistToEye` between `camera.position` and player eye `(px, py + eyeHeight, pz)`.
   - Completes when `camDistToEye <= 0.42m` OR (`!cameraRig.isTransitioning()` && `settleElapsed >= 0.15s`).
   - On completion: calls `syncPlayerVisibility()`, `_syncFlashlightRig()`, `_updateFlashlightShadowCache()`.

3. **FP Settle Gate (`_fpEmbodiedAwaitingSettle`)**:
   - Even after the TP → FP handoff completes, if `cameraRig.isTransitioning()` is still true OR (`cameraRig.isFirstPersonSettling()` && `camDistToEye > 0.14m`), `syncPlayerVisibility()` sets `_fpEmbodiedAwaitingSettle = true` and temporarily sets `_playerGroup.visible = false` so the torso cannot clip the near plane during the final `0.14–0.42m` settle.
   - As soon as `camDistToEye <= 0.14m` or the `0.12s` settle timer finishes, `_fpEmbodiedAwaitingSettle` clears and `FP_EMBODIED` activates cleanly.

4. **FP → TP Animated Handoff (`targetMode === THIRD_PERSON`)**:
   - Armed with `{ active: true, targetMode: THIRD_PERSON, playerVisible: false, settleElapsed: 0 }`.
   - While active: `_isHidingPlayerDuringTpHandoff()` returns `true` → `_playerGroup.visible = false` while camera pulls backward out of the head.
   - Completes when `camDistToEye >= 0.40m` OR (`!cameraRig.isTransitioning()` && `settleElapsed >= 0.15s`).
   - On completion: reveals `PLAYER_PRESENTATION_MODES.FULL`, switches to `tpFlareGun`, reparents spotlight to world `flashlightRig`.

---

## 4. Initialization, Reset & Disposal Lifecycle

- **Initialization (`MazeSceneEngine` constructor & `MazeViewport3D` mount)**:
  - `MazeViewport3D` passes `cameraMode` and `thirdPersonCameraMode` into `new MazeSceneEngine(canvasHost, initialConfig)` so `CameraRig` initializes directly in the user's saved perspective without an unwanted opening transition.
  - `setMaze()` / `setPlayerGridPosition(..., { immediate: true })` snaps `CameraRig` via `cameraRig.snap()` and sets initial yaw facing the corridor exit.
- **Level / Run Reset (`resetCombat`, `setMaze`)**:
  - Clears active hiding/hazard controllers, clears arrival camera pose (`cameraRig.clearArrivalCameraPose()`), resets `_cameraVisibilityHandoff`, `_fpEmbodiedAwaitingSettle`, FP body follow, and FP hazard clearance, while preserving user's `cameraMode` and `thirdPersonCameraMode`.
- **Disposal (`MazeSceneEngine.dispose()`)**:
  - Disposes `FirstPersonWeaponRig`, `PlayerAnimator`, `_playerGroup` (releasing ref-counted `playerTextures` via `releasePlayerTexturePreset()`), `cameraRig.dispose()`, all 8 hiding controllers and 10 hazard controllers, and clears shared pools when the last owner releases (`sharedResources.js`).
