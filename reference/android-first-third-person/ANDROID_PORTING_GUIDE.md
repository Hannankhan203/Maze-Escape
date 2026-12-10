# Android Porting Guide — First-Person & Third-Person Systems

This guide translates the extracted web source (`reference/android-first-third-person/src/`) into an actionable architecture and integration reference for the **THE ABYSS** Android Expo (`React Native` + `expo-gl` + `Three.js`) application.

> **Scope note**: This is a technical handoff specification only. Do not copy web `.jsx` components or browser DOM/Pointer Lock code into Android production files.

---

## 1. Porting Classification Matrix

### A. Port Directly / Algorithmically into Android Three.js (`expo-gl`)
These modules contain pure math, Three.js scene graph logic, and zero browser DOM dependencies. Port their exact constants, state machines, and math verbatim:
- **`CameraRig.js` & `threeConfig.js`**: All 3 perspective modes (`FIRST_PERSON`, `CHARACTER_FOLLOW`, `FREE_LOOK`), `THIRD_PERSON_CAMERA_DISTANCES` (`2.4 / 4.2 / 6.2m`), FP XZ-lock + bounded vertical lag (`±0.035m`) + `0.12s` settle, 2-stage binary-searched wall sweep (`radius = 0.35m`, shrink `24/s`, expand `12/s`), look-ahead sweep (`0.22m`), elevator shaft radial clamp (`1.13m`), `0.35s` smoothstep transition + interruption snapshot, `tpInteriorFrontView`, and arrival/hiding overrides.
- **`buildPlayer.js`, `playerGeometry.js`, `playerTextures.js`, `geometryOptimization.js`, `sharedResources.js`**: The 16-pivot explorer hierarchy, procedural lofted geometries, vertex-color AO, `PLAYER_PALETTE`, `PLAYER_MATERIAL_SPECS`, quality-tiered `DataTexture` pools (`64 / 128 / 256px`), and mesh visibility groups (`headNeckMeshes`, `backpackRearMeshes`, `armMeshes`, `baseCastShadow`).
- **`PlayerAnimator.js`**: All locomotion gaits, `fpPostureBlend` (`fpLeanScale = 0.35`), stationary FP upper-spine look twist/pitch, TP Flare Gun draw/aim/recoil/7-phase break-action reload layer, and all 18 hazard/hiding animation overlays with `isFirstPersonView` arm-lift calibration.
- **`FirstPersonWeaponRig.js`, `buildFlareGun.js`, `flareGunConfig.js`, `flareProjectilePhysics.js`**: Camera-mounted FP rig (`scale = 0.38`), `tpFlareGun` on `rightWeaponSocket`, 7-phase reload timeline (`1.65s`, commit `0.70`), center-screen convergence raycast (`rayLead` `0.12` FP / `0.45` TP), and `[eye → muzzle]` wall-tunneling guard.
- **Visibility Handoff & Embodied FP Logic (`MazeSceneEngine.js`)**: `_cameraVisibilityHandoff` (`0.42m` TP→FP hide, `0.40m` FP→TP reveal, `0.15s` fallback), `_fpEmbodiedAwaitingSettle` (`0.14m`), `FP_EMBODIED` (`presentationPivot.z = +0.075m`, `castShadow = false`, backpack hidden), separated-head hysteresis (`>= 0.24m`), `_stepFirstPersonBodyFollow` (`±40°` deadzone, `7.5/s` catch-up, `68°` max lag), 6-probe `_syncFirstPersonHazardClearance`, dual-arm hiding, and `_syncFlashlightRig` reparenting.
- **All 8 Hiding Controllers + `HidingSpotAgent`/`Manager`/`buildHidingSpots` cutaways**: Including per-instance cutaway materials (`0.26–0.35` TP opacity, opaque `1.0` FP, cutaway shadow suppression `< 0.995`) and `FloorHatchHidingController.syncCameraModeState()` live lid/yaw flip.
- **Hazard Raycast Compensations**: `RottenFurniture`/`FallingPipes` `+min(6.0, camToPlayerDist)` ray extension and `CeilingRubble` 10-step TP downward centerline probe (`-0.05..-0.50`, `pitch <= 0.12`, `dot >= 0.7`).
- **Sequences & Collision**: `levelArrivalSequence.js` (`computeInterLevelArrivalCameraPose`), `ElevatorExitSequence.js`, `ElevatorExtractionSequence.js`, `gridCollision.js`, `propCollision.js`, `collectiblePickup.js`.

### B. Must Be Rewritten for React Native & Mobile Input
Do **not** port these files verbatim; replace them with native React Native / Expo equivalents wired to the same engine API:
- `useContinuousInput.js` (browser `keydown`/`keyup`) → React Native virtual thumbstick + HUD action buttons.
- `viewportPointerCapture.js` & `MazeViewport3D.jsx` Pointer Lock `mousemove` → React Native `PanResponder` / `GestureHandler` touch-drag look region.
- `CenterCrosshair.jsx` (HTML/CSS) → Native React Native overlay view pinned to viewport center (`pointerEvents="none"`), driven by the pure logic ported from `centerCrosshairState.js`.
- `App.jsx` & `settingsConfig.js` (web JSX) → Android Settings screen & Gameplay HUD shell.
- `persistence.js` (`window.localStorage`) → `AsyncStorage` (retaining identical schema keys `gameplay.cameraMode` and `gameplay.thirdPersonCameraMode` for Firestore `cloudSettingsService` parity).

### C. Keep Integrated with Existing Android Player Controller & Scene Engine
- Keep a **single authoritative `_playerWorldPos`** (`PLAYER_RADIUS = 0.75m`, `CELL_SIZE = 4m`, `WALL_HEIGHT = 3m`) driving Android enemy AI/LOS, collectible capsule CCD, hiding spot proximity/exposure, stamina, and HorrorDirector.
- Wire the ported `CameraRig`, `PlayerAnimator`, `FirstPersonWeaponRig`, and visibility handoff pass directly into the Android scene engine's `stepFrame()` loop in the **exact Stage 1 → Stage 5 order** documented in `ARCHITECTURE/06_MOVEMENT_SETTINGS_AND_GAMELOOP.md`.

---

## 2. Mobile Control & UI Integration Specifications

### 1. Mobile Perspective-Toggle HUD Control (Replaces Hardcoded `C` Key)
- Place a compact, always-reachable perspective toggle button on the active gameplay HUD (showing current mode icon/label, e.g. `1P` / `3P`).
- **Exact Gating Rules**: Disable/ignore taps whenever gameplay is non-interactive: paused, won, game over, level transitioning, arrival locked, extraction sequence active, or modal open.
- **Allow Toggling During**: Walking, sprinting, active Flare Gun reload (preserve slot/ammo/chamber/reload progress; release active ADS on animated toggle), hazard clearing, and **all 8 hiding spots** (immediately updating cutaways and invoking `floorHatchController.syncCameraModeState()`).
- **State Ownership**: Tapping the HUD toggle must update the Android Settings store (`gameplay.cameraMode`), persist locally (`AsyncStorage`) and sync to Firestore cloud settings, then flow into `engine.setCameraMode(nextMode)` — mirroring `App.jsx` → `MazeViewport3D.jsx` so Settings and engine never drift.

### 2. Touch-Drag Camera Look (Replaces Pointer Lock `mousemove`)
- Dedicate the right-side (or full-canvas non-control) touch surface to single-finger look drag via `PanResponder` / `Gesture.Pan()`.
- Convert per-frame touch pixel deltas `(dx, dy)` using device density normalization (`dx / pixelRatio` or calibrated mobile sensitivity multiplier) and call `engine.applyLookDelta(dx, dy, { sensitivity, invertY })`.
- **Sign & Mode Consistency**:
  - Do **not** branch touch look math by perspective in the UI layer; pass raw `(dx, dy)` straight into `CameraRig.applyLookDelta()`, which already routes to `_yaw`/`_pitch` (FP & Character Follow) or `_orbitYaw`/`_orbitPitch` (Free Look) and enforces hiding yaw/pitch arcs automatically.
- **Multi-Touch Separation**: Ensure active left virtual-thumbstick touches and HUD button presses never feed deltas into the camera look responder.

### 3. Virtual Thumbstick Movement in Character Follow vs Free Look
- Feed normalized 2D thumbstick axes `(moveX, moveY)` into the engine's movement input source.
- Inside `stepMovement()`, verify the engine reads:
  - `cameraRig.getForwardVector()` / `getRightVector()` in **FP** and **TP Character Follow**.
  - `cameraRig.getCameraForwardVector()` / `getCameraRightVector()` in **TP Free Look**, turning the character smoothly toward the resulting world movement vector at `freeLookTurnSpeed = 14/s`.

### 4. Mobile Settings: Character Follow vs Free Look
- Expose **`Third-Person Camera Mode`** in the Android Settings screen (under Graphics & Gameplay or Mobile Controls) with the exact two options from `settingsConfig.js`:
  - `character-follow` (**Character Follow**, default)
  - `free-look` (**Free Look**)
- Persist to `AsyncStorage` and Firestore `cloudSettingsService` (`gameplay.thirdPersonCameraMode`), and sync live to `engine.setThirdPersonCameraMode(mode)` without requiring a level restart.

### 5. Third-Person Distance Selection (Replaces `V` Key)
- Provide either a compact TP-only HUD cycle button (visible only when `cameraMode === 'third-person'`) or a quick-toggle control calling `engine.cycleCameraDistance()`.
- Cycle order and distances must match web: `close (2.4m) → medium (4.2m, default) → far (6.2m) → close`.
- Keep distance preset session-ephemeral in `CameraRig` (resetting to `'medium'` on new engine mount), matching web persistence semantics.

---

## 3. Preserving Camera Handoffs & Gameplay Invariance

### Mandatory Handoff Preservation Checklist
1. Never toggle `_playerGroup.visible` or `FULL ↔ FP_EMBODIED` on frame 0 of an animated switch; preserve the `0.42m` (TP→FP), `0.40m` (FP→TP), `0.15s` fallback, and `0.14m` FP settle gate.
2. Preserve `FP_EMBODIED` (`presentationPivot.z = +0.075m`, `castShadow = false`, rear backpack hidden, head/neck hidden with `>= 0.24m` separated-head hysteresis, world arms hidden when `FirstPersonWeaponRig` is active).
3. Preserve `CameraRig.update()` running **after** movement, hazards, hiding, and `PlayerAnimator.update()`, followed immediately by visibility handoff → head visibility → FOV sync → weapon visibility → FP weapon rig → flashlight reparenting.
4. Preserve mid-transition interruption snapshotting in `CameraRig.setMode()` so rapid double-taps on the mobile perspective button smoothly reverse without snapping.

### Mandatory Gameplay-Invariance Checklist
- **Enemy AI/LOS**: Must never read `cameraMode` or `camera.position`; always use `_playerWorldPos` and hiding perception context.
- **Collectibles**: Must always use swept 3D player capsule CCD (`PLAYER_RADIUS = 0.75m`, `PLAYER_CAPSULE_HEIGHT = 1.80m`) from `_playerWorldPos`.
- **Hiding & Hazards**: Proximity prompts, stealth exposure, flashlight leak detection, Revenant denial, and physical edge-reach limits (`maxEdgeReachDistance`) must stay measured strictly from `_playerWorldPos`.
- **Flare Gun**: Firing must always converge from the active visible muzzle onto the center-crosshair ray target with the `[eyePos → muzzlePos]` wall-tunneling guard.

---

## 4. Mobile GPU & Performance Considerations (`expo-gl`)

1. **Player Texture Tiering**: `playerTextures.js` already provides `performance` (`64×64`, ~240 KB), `balanced` (`128×128`, ~960 KB), and `high` (`256×256`, ~3.75 MB) procedural `DataTexture` bundles. Default Android low/mid-tier devices to `performance` or `balanced` and wire Android graphics preset changes to `retainPlayerTexturePreset` / `pruneUnusedPlayerTexturePools`.
2. **Material Simplification Watch-Item**: `PLAYER_MATERIAL_SPECS` uses `MeshPhysicalMaterial` features (`sheen` on fabric/skin/hair, `clearcoat` on eyes). On budget Android GPUs where `MeshPhysicalMaterial` shader compilation stalls or drops FPS, preserve the exact `PLAYER_PALETTE` luminance and `DataTexture` maps while optionally degrading sheen/clearcoat on the `performance` graphics preset only.
3. **Cutaway Transparency & Overdraw**: Six hiding spots toggle `doorCutawayMaterials` / `curtainCutawayMaterials` to `0.26–0.35` opacity in TP. Always toggle `transparent = false` and `depthWrite = true` back when opacity returns to `1.0` (on FP switch or hiding exit), and keep cutaway shadow suppression (`< 0.995`) intact to avoid extra shadow-pass alpha cost.
4. **Shadow Casting in TP**: Switching FP → TP turns `castShadow = true` on the 16-pivot explorer + `tpFlareGun` and reparents the shadow-casting flashlight `SpotLight` to `flashlightRig`. Keep `_updateFlashlightShadowCache()` invoked on switches and gate player `castShadow` by the Android shadow quality preset if shadows are disabled on `performance`.
5. **Wide Mobile Aspect Ratios (19.5:9 / 20:9 Landscape)**: Verify `resolveAspectAwareVerticalFov()` on ultrawide Android phones so `FP_WEAPON_CAMERA_SCALE = 0.38` and `camera.near = 0.10m` keep the FP Flare Gun framed cleanly without edge clipping or near-plane slicing.
6. **Zero Per-Frame GC Pressure**: `PlayerAnimator.js`, `CameraRig.js`, and `MazeSceneEngine.js` reuse scratch vectors/quaternions/payloads per frame. Preserve zero-allocation updates when porting to Hermes/React Native to avoid GC frame drops during rapid camera orbit or hiding transitions.

---

## 5. Integration Risks & Preservation Constraints

| Risk | Why It Happens | Required Preservation Constraint |
| --- | --- | --- |
| **FP Chest/Collar Near-Plane Clipping** | Omitting any one of `presentationPivot.z (+0.075m)`, `fpLeanScale (0.35)`, or 6-probe `_syncFirstPersonHazardClearance` lets jacket geometry intersect `near = 0.10m`. | Port all three together and test during sprint, crouch-clearing hazards, and hiding transitions. |
| **TP Wall/Ceiling Clipping** | Replacing `_computeSafeCameraOffsets` with a single raycast breaks in `4m` corridors (`WALL_HEIGHT = 3m`) at `far = 6.2m` or inside the `1.48m` elevator shaft. | Preserve 2-stage binary-search sphere sweep (`0.35m`), look-ahead sweep (`0.22m`), `maxCameraHeight = 2.75m`, and shaft clamp `1.13m`. |
| **Floor Hatch Desync on Live Toggle** | Floor Hatch is the only spot where FP cracks the lid (`0.18`) facing the corridor while TP closes the lid (`0.0`, `0.28` cutaway) facing the hatch. | Always invoke `floorHatchController.syncCameraModeState()` inside `setCameraMode()` and `syncPlayerVisibility()`. |
| **Inverted Free-Look Thumbstick** | Reading character forward instead of `getCameraForwardVector()` makes movement veer off-axis once the user orbits the camera. | Check `cameraRig.isFreeLookActive()` on every movement tick before selecting the movement basis vectors. |
| **1-Frame Weapon or Flashlight Lag** | Updating `FirstPersonWeaponRig` or `_syncFlashlightRig()` before `cameraRig.update()` uses the previous frame's camera matrix. | Strictly enforce Stage 4 (`cameraRig.update` → handoff → head → FOV → weapon → flashlight) after simulation & animation. |
| **Duplicate Arms in FP** | Forgetting to hide `_getWorldBodyArmMeshes()` while `FirstPersonWeaponRig` is active renders four arms on screen. | Port `_syncWeaponPresentationVisibility()` arm-suppression logic verbatim. |
| **Unreachable Floor Rubble in TP** | Without `CeilingRubbleController`'s 10-step downward centerline probe, floor slabs right in front of the explorer's boots cannot be targeted at `NDC (0, 0)` in TP. | Port both the TP centerline rubble probe and the `+min(6.0, camToPlayerDist)` ray extension for furniture/pipes. |
