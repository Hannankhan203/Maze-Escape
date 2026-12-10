# 01 — Camera Architecture & All Three Perspective Configurations

This document details the exact camera math, mode configurations, collision sweeps, FOV/ADS adjustments, and sequence overrides extracted from:
- `src/game/three/threeConfig.js`
- `src/game/three/CameraRig.js`
- `src/game/three/MazeSceneEngine.js`
- `src/game/engine/levelArrivalSequence.js`
- `src/game/three/ElevatorExitSequence.js`
- `src/game/three/ElevatorExtractionSequence.js`

---

## 1. Authoritative Enums & Defaults (`threeConfig.js`)

```js
CAMERA_MODES = {
  FIRST_PERSON: 'first-person',
  THIRD_PERSON: 'third-person',
}

THIRD_PERSON_CAMERA_MODES = {
  CHARACTER_FOLLOW: 'character-follow', // DEFAULT_THIRD_PERSON_CAMERA_MODE
  FREE_LOOK: 'free-look',
}

THIRD_PERSON_CAMERA_DISTANCES = {
  close: 2.4,
  medium: 4.2, // DEFAULT_THIRD_PERSON_CAMERA_DISTANCE
  far: 6.2,
}
// Order cycled by `cycleCameraDistance` (default key 'v'): ['close', 'medium', 'far']
```

### `DEFAULT_CAMERA_CONFIG` (`threeConfig.js` / `CameraRig.js`)
| Parameter | Value | Role |
| --- | ---: | --- |
| `eyeHeight` | `1.65` m | Standing FP camera eye height above player feet `y` |
| `firstPersonForwardOffset` | `0.095` m | Forward nose offset along look yaw during standing FP |
| `firstPersonSettleDuration` | `0.12` s | Exponential settle duration after leaving TP or special poses |
| `firstPersonVerticalSmoothing` | `24` /s | Vertical smoothing rate in normal FP |
| `firstPersonMaxVerticalLag` | `0.035` m | Hard vertical lag cap in normal FP |
| `followDistance` | `4.2` m | Default TP follow arm distance (`medium` preset) |
| `followHeight` | `2.2` m | TP Character Follow camera height above player feet |
| `maxCameraHeight` (`MAX_THIRD_PERSON_HEIGHT`) | `2.75` m | Hard ceiling clearance clamp (walls are `WALL_HEIGHT = 3.0m`) |
| `shoulderOffset` | `0.45` m | Right-shoulder lateral offset in Character Follow |
| `lookAheadDistance` | `6.0` m | Forward look-at distance in Character Follow |
| `cameraCollisionRadius` | `0.35` m | Swept sphere radius for TP camera wall collision |
| `freeLookTargetHeight` | `1.05` m | Orbit pivot height in TP Free Look |
| `freeLookMinY` | `0.16` m | Floor clamp for TP Free Look |
| `freeLookMinPitch` / `freeLookMaxPitch` | `±(π/2 - 0.015)` rad | Pole-safe vertical orbit limits (`±89.1°`) |
| `minPitch` / `maxPitch` | `±(π/2.2)` rad | Standard look pitch clamp (`±81.8°`) |
| `sensitivity` | `0.0022` rad/px | Default look sensitivity |
| `positionSmoothing` | `14` /s | TP position lerp rate |
| `rotationSmoothing` | `18` /s | TP quaternion slerp rate |
| `freeLookTurnSpeed` | `14` /s | Character yaw turn rate toward movement direction in Free Look |
| `_transitionDuration` | `0.35` s | Smoothstep mode transition duration (`CameraRig`) |

---

## 2. Perspective 1 — First-Person (`CAMERA_MODES.FIRST_PERSON`)

Implemented in `CameraRig.update()` and `CameraRig._computeFirstPersonPose()`:
- **Target Eye Position**:
  - Horizontal: `px - sin(yaw) * forwardOffset`, `pz - cos(yaw) * forwardOffset` where `forwardOffset` is `0.095m` when standing upright (or `hidingState.fpForwardOffset` while hiding, or `0` during arrival/hazard overrides).
  - Vertical: `py + activeEyeHeight` (`1.65m` default, or `hidingState.fpEyeHeight`/`eyeHeight`, plus hazard `getFirstPersonEyeOffsetY()` / `_fpHazardClearance.eyeOffsetY`, or arrival `eyeOffsetY`).
- **Orientation**: Pure Euler `YXZ` with `(pitch + shakePitch + arrivalPitchOffset, yaw, shakeRoll)`.
- **Zero Horizontal Lag + Bounded Vertical Smoothing**:
  - During steady FP (not transitioning and not in the `0.12s` settle window), `camera.position.x` and `camera.position.z` are **locked directly** to `_targetPos.x` and `_targetPos.z` so walking/sprinting never exhibits camera drift.
  - `camera.position.y` smooths at `firstPersonVerticalSmoothing = 24/s` and is hard-clamped within `±firstPersonMaxVerticalLag (±0.035m)` of `_targetPos.y`.
  - Immediately after transitioning from TP or leaving a hiding/arrival pose, `_firstPersonSettleTimer` runs for `0.12s` to eliminate snap jitter before engaging direct XZ lock.

---

## 3. Perspective 2 — Third-Person Character Follow (`third-person` + `character-follow`)

Implemented in `CameraRig._computeThirdPersonFollowPose()`:
- **Unified Look & Facing**: `_yaw` and `_pitch` drive both camera look direction and character heading (`getLookDirection()` === `getCharacterDirection()`).
- **Over-Right-Shoulder Framing**:
  - Base arm starts from player pivot `(px, tpBaseY, pz)` with lateral `shoulderOffset = +0.45m` right, height `followHeight = 2.2m` (clamped `<= 2.75m`), and trailing arm `followDistance` (`2.4 / 4.2 / 6.2m`, lerped smoothly at rate `11/s` when cycling presets).
  - **ADS Pull-In** (`setAimWeight(weight)`): TP does **not** zoom camera FOV. Instead, aiming pulls `followDistance` inward by `max(0.72, 1 - 0.18 * effectiveAds)` and pushes `shoulderOffset` further right by `+0.14 * effectiveAds` (`effectiveAds` is scaled by `0.35` when `reducedMotion` is enabled).
- **2-Stage Swept Wall Collision (`_computeSafeCameraOffsets` & `_sweepClearFraction`)**:
  - Stage 1 sweeps the lateral shoulder offset from player center using `cameraCollisionRadius = 0.35m` (6-iteration binary search against maze grid walls and solid colliders).
  - Stage 2 sweeps backward from the safe shoulder anchor along the arm vector to desired camera position using `cameraCollisionRadius = 0.35m`.
  - Asymmetric smoothing prevents wall-bounce jitter: collision retraction shrinks fast (`rate = 24/s`), while clearance recovery expands slower (`rate = 12/s`).
- **Look-Ahead Sweep**:
  - Computes look-at target `lookAheadDistance = 6.0m` ahead of player along `(yaw, pitch)`, then sweeps it forward with `radius = 0.22m` so looking near a wall never places the look-at target behind geometry.
- **Post-Lerp Hard Clamps**:
  - After exponential position/quaternion smoothing (`positionSmoothing = 14`, `rotationSmoothing = 18`), `CameraRig` applies hard clamps against `minFollowFloorY`, `maxCameraHeight = 2.75m`, `_sweepClearFraction`, and the **elevator shaft cylindrical bound** (`1.48 - cameraCollisionRadius = 1.13m`) when inside a lift cab.

---

## 4. Perspective 3 — Third-Person Free Look (`third-person` + `free-look`)

Implemented in `CameraRig._computeFreeLookPose()` and `CameraRig.applyLookDelta()`:
- **Decoupled Orbit vs Character Heading**:
  - Mouse/touch look deltas mutate `_orbitYaw` and `_orbitPitch` (clamped to `±(π/2 - 0.015)` rad for pole-safe vertical orbit), leaving character `_yaw` untouched.
  - `getLookDirection()` returns `{ yaw: _orbitYaw, pitch: _orbitPitch }` (or camera look), `getCharacterDirection()` returns `{ yaw: _yaw, pitch: 0 }`.
  - `getCameraForwardVector()` and `getCameraRightVector()` project `_orbitYaw` onto the XZ plane for camera-relative locomotion.
- **Centered Orbit Framing**:
  - Orbits around `(px, tpBaseY + freeLookTargetHeight (1.05m), pz)` with `shoulderOffset = 0` (no lateral shoulder bias).
  - Applies the same 2-stage wall collision sweep (`radius = 0.35m`), floor clamp (`freeLookMinY = 0.16m`), and ceiling clamp (`2.75m`).
  - Orientation is computed directly as YXZ Euler `(_orbitPitch, _orbitYaw, shakeRoll)` to avoid `lookAt` gimbal flip near the zenith/nadir poles.

---

## 5. FOV & Aspect-Ratio Calibration (`threeConfig.js`, `MazeSceneEngine.js`)

- Base user FOV setting: `DEFAULT_CAMERA_FOV = 65°` (`MIN_CAMERA_FOV = 55°`, `MAX_CAMERA_FOV = 85°`).
- `resolveAspectAwareVerticalFov(baseFov, aspect)` preserves horizontal feel across aspect ratios outside the desktop reference band (`1.5–1.8`).
- `MazeSceneEngine._syncCameraAimFov(delta)`:
  - In **First-Person**, ADS zooms vertical FOV downward by `-5.5°` (or `-1.5°` under `reducedMotion`), smoothed continuously with weapon `_weaponAimWeight`.
  - In **Third-Person**, `fovDelta = 0` (no FOV zoom; ADS uses `CameraRig` follow-distance pull-in and shoulder shift).
  - `camera.updateProjectionMatrix()` is called only when `Math.abs(nextFov - camera.fov) > 1e-4`.

---

## 6. Special Camera Overrides (Hiding, Arrival, Spawn & Extraction)

### Hiding Overrides (`CameraRig.setHidingState`, `updateHidingPoseHeights`)
- Stores `_hidingState` with `eyeHeight`, `fpEyeHeight`, `fpForwardOffset`, `playerOffsetY`, `followDistance`, `followHeight`, `freeLookTargetHeight`, `centerYaw`, `yawHalfArc`, `minPitch`, `maxPitch`, and `tpInteriorFrontView` parameters.
- **Yaw/Pitch Arc Enforcement**: Clamps horizontal look to `centerYaw ± yawHalfArc` and vertical look to `[minPitch, maxPitch]` while concealed.
- **`tpInteriorFrontView`** (used by 6 of 8 hiding spots in TP): Moves camera out into the open corridor along the outward normal `(+sin(wallYaw), +cos(wallYaw))` at `tpViewDistance`/`tpViewHeight`/`tpViewSideOffset`, sweeping from `doorOrigin = max(0.34, playerOutDot)` so the spot's own back wall never falsely triggers wall-collision pull-in, and looking back into the hiding spot at `tpViewTargetHeight`.

### Inter-Level Arrival Override (`levelArrivalSequence.js`, `CameraRig.setArrivalCameraPose`)
- `computeInterLevelArrivalCameraPose()` computes cabin-framed camera offsets while elevator doors open (`handoffProgress = smoothstep01(0.12, 1.0, 1 - doorProgress)`):
  - **FP**: `backOffset = 0.26 * cabinWeight`, `eyeOffsetY = -0.05 * cabinWeight`, `pitchOffset = -0.032 * cabinWeight` (all zeroed when `reducedMotion` is true).
  - **TP**: `followDistanceCap` ramps from `interLevelThirdPersonDistanceCap = 0.92m` up to `5.5m`, and `shoulderWeight` ramps `0 → 1` so the TP camera stays safely inside the closed lift cab and expands smoothly as doors part.

### Spawn & Extraction Overrides (`ElevatorExitSequence.js`, `ElevatorExtractionSequence.js`)
- `ElevatorExitSequence`: Outputs `fpCameraPitch` and `fpCameraRoll` vibration/stagger cues applied via `cameraRig.setShakePitch()` / `setShakeRoll()` in FP.
- `ElevatorExtractionSequence`: Outputs `fpEyeOffsetY` subtle bob/turn cues; in TP Free Look, `MazeSceneEngine` calls `cameraRig.setCharacterYaw(extState.yaw)` instead of overriding orbit look.
