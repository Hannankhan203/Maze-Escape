# 04 — First-Person & Third-Person Weapon Presentation & Flashlight Rig

This document details dual-rig Flare Gun presentation, shared weapon state/reload timing, aim convergence raycasting, dual-arm anti-duplication, and single-spotlight flashlight reparenting extracted from:
- `src/game/three/FirstPersonWeaponRig.js`
- `src/game/three/buildFlareGun.js`
- `src/game/mechanics/flareGunConfig.js`
- `src/game/mechanics/flareProjectilePhysics.js`
- `src/game/three/PlayerAnimator.js`
- `src/game/three/MazeSceneEngine.js`
- `src/components/game/CenterCrosshair.jsx` & `src/components/game/centerCrosshairState.js`

---

## 1. Shared Weapon State Machine (`flareGunConfig.js`, `MazeSceneEngine.js`)

Both perspectives share **one authoritative weapon state machine** in `MazeSceneEngine`:
- **Slots (`WEAPON_SLOTS`)**: `EMPTY_HANDS`, `FLARE_GUN`
- **States (`WEAPON_STATES`)**: `HOLSTERED`, `DRAWING`, `READY`, `AIMING`, `RELOADING`, `HOLSTERING`
- **Timings**:
  - `drawDurationSec = 0.28s`
  - `holsterDurationSec = 0.22s`
  - `fireCooldownSec = 0.45s`
  - `reloadDurationSec = 1.65s` (7-phase break-action sequence evaluated by `evaluateFlareReloadTimeline(progress, out)`)
  - `reloadCommitProgress = 0.70` (chamber commits new flare round at 70% progress so interrupting late doesn't lose a completed load)
- **Perspective Switching Invariance**:
  - Switching FP ↔ TP preserves equipped slot, ammo count, `chamberLoaded`, fire cooldown, and live reload progress.
  - On animated mode switch (`!options.immediate`), active ADS (`WEAPON_STATES.AIMING`) is released cleanly via `setWeaponAiming(false)`.

---

## 2. Dual Physical Flare Gun Instances

The game mounts **two separate instances** of `buildFlareGun()` (`~0.236m` length, `~0.132m` height, `~0.034m` barrel OD, with articulated barrel break-action pivot, hammer, trigger, spent/fresh shell meshes, and `muzzleAnchor`):

| Aspect | First-Person Rig (`FirstPersonWeaponRig.js`) | Third-Person World Weapon (`buildPlayer.js` + `PlayerAnimator.js`) |
| --- | --- | --- |
| **Scene Parent** | `this.camera` (`fp-weapon-root`) | `_playerGroup` → `rightWristPivot` → `rightWeaponSocket` (`tp-flare-gun`) |
| **Scale** | `FP_WEAPON_CAMERA_SCALE = 0.38` (fits cleanly beyond `camera.near = 0.10m` and inside visual player radius `0.34m` so walls never clip the gun) | `1.0` (world scale calibrated to 1.78m explorer hand) |
| **Shadows** | `castShadow = false`, `receiveShadow = true` | `castShadow = true`, `receiveShadow = true` |
| **Hands / Arms** | Dedicated camera-space gloved forearms & hands built inside `FirstPersonWeaponRig` | Explorer's world-rig arms driven by `PlayerAnimator` Layer 3 |
| **Animation Driver** | `MazeSceneEngine._updateFirstPersonWeaponRig(delta)` → `fpWeaponRig.update()` (mouse sway, walk/sprint bob, hip→ADS interpolation, recoil impulse, 7-phase break-action reload) | `PlayerAnimator.update()` (holster → low-ready → two-handed ADS + Free-Look yaw split + 7-phase reload + `tpGun.applyReloadVisuals()` & `setActionState()`) |

### Dual-Arm Anti-Duplication (`MazeSceneEngine._syncWeaponPresentationVisibility`)
- Whenever `FirstPersonWeaponRig` is visible in `FP_EMBODIED`, `MazeSceneEngine` sets `visible = false` on every mesh returned by `_getWorldBodyArmMeshes()` on `_playerGroup`.
- When the Flare Gun is holstered (`EMPTY_HANDS`), during hazard/hiding interactions (which hide the weapon rig), or in `FULL` (TP) presentation, world-body arm visibility is restored so the explorer's world arms perform empty-hand locomotion, hazard clearing, and hiding animations.

---

## 3. Aim Convergence & Wall-Tunneling Guard (`MazeSceneEngine.fireFlare`)

Because the visible muzzle sits off-axis from the camera center (especially in over-shoulder TP), firing uses **center-screen convergence**:
1. **Center-Screen Aim Ray**: Traces forward from `camera.position` along camera forward direction via `resolveSweptFlareStep()` (`flareProjectilePhysics.js`):
   - `rayLead`: `0.45m` in TP vs `0.12m` in FP
   - `lookaheadSpan`: `18 + 8 = 26m` in TP vs `18 + 2 = 20m` in FP
   - Sweep radius: `0.03m`
   - Produces world-space `aimTarget` (enemy hit, wall/prop hit, or far point along center ray).
2. **Physical Muzzle Origin**:
   - **FP**: `fpWeaponRig.getMuzzleWorldPosition(out)` (when visible).
   - **TP**: `tpFlareGun.getMuzzleWorldPosition(out)` (when visible).
   - **Fallback**: Eye-relative forward offset if neither weapon mesh is currently active.
3. **Point-Blank Wall-Tunneling Guard**:
   - Sweeps the segment `[eyePos → muzzlePos]` against walls/props. If blocked (e.g., player pressed nose-first against a wall), clamps spawn point back to the pre-wall contact point so flares can never tunnel through corridor walls.
4. **Converged Trajectory**: Launches the projectile from the guarded muzzle origin directly toward `aimTarget`, matching `CenterCrosshair` (`NDC 0, 0`) in both FP and TP.

---

## 4. Center Crosshair (`CenterCrosshair.jsx`, `centerCrosshairState.js`)

- Always positioned at exact viewport center (`NDC (0, 0)`) in both FP and TP.
- `resolveCrosshairVisibility()` controls visibility based on gameplay state (`isInteractive` / arrival lock, not paused/won/game-over/transitioning/extracting/diagnostics), **independent of `cameraMode`**.
- Receives `cameraMode` and `thirdPersonCameraMode` primarily for DOM inspection attributes (`data-camera-mode`, `data-third-person-camera-mode`); reticle expansion/feedback responds identically to weapon state (`AIMING`, `RELOADING`, `READY`) and nearby interactables across perspectives.

---

## 5. Single-Spotlight Flashlight Reparenting (`MazeSceneEngine._syncFlashlightRig`)

A **single `THREE.SpotLight`** (`color: 0xfff9e6`, peak intensity `11.5`, `distance: 48`, `angle: Math.PI * 0.31`, `penumbra: 0.62`, `decay: 1.35`) serves both perspectives by reparenting based on `_getEffectiveThirdPersonPresentation()`:

| Mode | Parent Object | Light Local Position | Light Target Local Position | Orientation Source |
| --- | --- | --- | --- | --- |
| **First-Person** (`!effectiveTP`) | `this.camera` | `(0, -0.05, 0)` | `(0, -0.05, -12)` | Inherits camera world transform directly |
| **Third-Person** (`effectiveTP`) | `this.flashlightRig` (scene root) | `(0, 0, -0.45)` | `(0, 0, -12.45)` | `flashlightRig.position = (px, py + rigHeight, pz)` where `rigHeight = activeSpot ? max(0.68, eyeHeight) : 1.35`; `flashlightRig.rotation.set(look.pitch, look.yaw, 0, 'YXZ')` |

### Update & Shadow-Cache Rules
- `_syncFlashlightRig()` runs **after** `cameraRig.update()` and visibility handoff every frame in `stepFrame()`, as well as immediately inside `setCameraMode()`, `setThirdPersonCameraMode()`, and hiding state commits.
- `_updateFlashlightShadowCache()` is called immediately on perspective switches, TP distance cycling, and every frame before render so shadow frustum/caching tracks the reparented spotlight cleanly.
