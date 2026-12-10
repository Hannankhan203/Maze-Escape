# 03 — Player Model, Geometry, Textures & Procedural Animation Architecture

This document covers the complete 3D explorer construction, procedural geometry/PBR materials, presentation modes (`FULL` vs `FP_EMBODIED`), and zero-allocation procedural animation system extracted from:
- `src/game/three/buildPlayer.js`
- `src/game/three/playerGeometry.js`
- `src/game/three/playerTextures.js`
- `src/game/three/geometryOptimization.js`
- `src/game/three/sharedResources.js`
- `src/game/three/PlayerAnimator.js`
- `src/game/three/MazeSceneEngine.js`

---

## 1. 16-Pivot Articulated Explorer Hierarchy (`buildPlayer.js`)

The explorer is a ~1.78–1.80m tall procedural male character grounded at `y = 0` facing local `-Z` (`eyeHeight = 1.65m`, `DEFAULT_PLAYER_MODEL_CONFIG.height = 1.80`, visual `radius = 0.34`).

```text
playerGroup (world position = _playerWorldPos, rotation.y = body yaw)
└── presentationPivot (local z = 0 in FULL; z = +0.075m [+ up to +0.065m hazard offset] in FP_EMBODIED)
    └── pelvisPivot (rest y = THIGH_LENGTH + SHIN_LENGTH + BOOT_SOLE_HEIGHT = 0.92m)
        ├── spinePivot (upper torso: jacket, front chest harness/straps, rear backpack, backpack hardware)
        │   ├── neckPivot (neck mesh)
        │   │   └── headPivot (head skin, lips, hair, eyesSclera, eyesIris)
        │   ├── leftShoulderPivot (x = -0.205, y = 0.36)
        │   │   └── leftElbowPivot
        │   │       └── leftWristPivot ──▶ leftWeaponSupportSocket
        │   └── rightShoulderPivot (x = +0.205, y = 0.36)
        │       └── rightElbowPivot
        │           └── rightWristPivot ──▶ rightWeaponSocket ──▶ tpFlareGun (castShadow: true)
        ├── leftHipPivot (x = -0.094)
        │   └── leftKneePivot
        │       └── leftAnklePivot (left boot)
        └── rightHipPivot (x = +0.094)
            └── rightKneePivot
                └── rightAnklePivot (right boot)
```

### Tagged Mesh Visibility & Shadow Groups (`playerGroup.userData`)
- `headNeckMeshes`: Head, hair, eyes, lips, and neck meshes (hidden in `FP_EMBODIED` unless separated-head hysteresis passes).
- `backpackRearMeshes`: `backpackRearMesh`, `backpackRearHardwareMesh` (hidden in `FP_EMBODIED` so looking back/down never clips rear pack straps).
- `armMeshes` (queried via `MazeSceneEngine._getWorldBodyArmMeshes()`): Left/right upper arm, forearm, and gloved hand meshes (hidden in `FP_EMBODIED` while `FirstPersonWeaponRig` is active so duplicate arms never render).
- `baseCastShadow`: Stored per mesh on `userData.baseCastShadow` (generally `true`); `FULL` restores `baseCastShadow`, whereas `FP_EMBODIED` forces `castShadow = false` on all player body meshes to prevent headless/floating shadow artifacts in FP.

---

## 2. Procedural Geometry & Materials (`playerGeometry.js`, `playerTextures.js`)

### Geometry Builders (`playerGeometry.js` + `geometryOptimization.js`)
- `buildLoftedPartGeometry(rings, options)`: Generates smooth anatomical/garment lofted `BufferGeometry` tubes across parametric cross-section rings with welded UV-seam normals (`weldSeamNormals`), safe fallback normals (`recomputeNormalsSafe`), dome end-caps, and baked RGB per-vertex ambient occlusion (`ensureVertexColors`, `applyColorGradientY`).
- Exported body-part assemblers (each merges sub-parts via `mergeIndexedGeometries(valid, { stripTangent: true })` from `geometryOptimization.js` and disposes intermediates):
  - `buildHeadSegmentGeometries()` — sculpted cranium/jaw/brow/nose/ears, hair cap/strands, lips, sclera & iris spheres.
  - `buildNeckGeometry()` — lofted collar-to-skull neck cylinder.
  - `buildPelvisGeometries()` — waist/belt/trouser hip block.
  - `buildTorsoAndBackpackGeometries()` — separates front jacket/chest harness from rear backpack/hardware meshes so FP mode can cull rear backpack independently.
  - `buildArmSegmentGeometries(sign)` — upper sleeve, forearm cuff, and sculpted gloved hand/thumb/fingers.
  - `buildLegSegmentGeometries(sign)` — trouser thigh, shin/knee folds, and laced industrial boot (`BOOT_SOLE_HEIGHT = 0.10`, `BOOT_TOE_EXTENT = 0.18`, `BOOT_HEEL_EXTENT = 0.065`).

### Procedural PBR Materials & Pooled Textures (`playerTextures.js` + `sharedResources.js`)
- `PLAYER_PALETTE`: Calibrated hex colors keeping `coat: 0x263347` strictly above `MAZE_MESH_PALETTE.floor` luminance so the explorer reads cleanly against dark corridors in TP.
- `PLAYER_MATERIAL_SPECS`: 11 PBR material presets (`skin`, `lips`, `hair`, `eyesSclera`, `eyesIris`, `jacket`, `trousers`, `boots`, `gloves`, `backpack`, `hardware`) using `MeshPhysicalMaterial` / `MeshStandardMaterial` parameters (sheen on fabric/skin/hair, clearcoat `0.9–0.95` on eyes, metalness `0.82` on hardware).
- `PLAYER_TEXTURE_QUALITY_PRESETS` (5 procedural `DataTexture` trios: `skin`, `hair`, `jacket`, `trousers`, `leather`):
  - `performance`: `64×64`, anisotropy cap `1` (~240 KB total)
  - `balanced`: `128×128`, anisotropy cap `4` (~960 KB total)
  - `high`: `256×256`, anisotropy cap `8` (~3.75 MB total)
- Ref-counted via `retainPlayerTexturePreset()` / `releasePlayerTexturePreset()` and registered with `sharedResources.js` (`markSharedResource`, `registerSharedPoolClearer`, `registerTextureAnisotropySyncer`).

---

## 3. Presentation Modes (`PLAYER_PRESENTATION_MODES` in `MazeSceneEngine.js`)

| Mode | Active When | `presentationPivot.position.z` | Shadows (`castShadow`) | Head / Neck | Rear Backpack | World Arms |
| --- | --- | ---: | --- | --- | --- | --- |
| `FULL` | Steady TP & TP→FP handoff (prior to `0.42m`) | `0.0` | `baseCastShadow` (`true`) | Visible | Visible | Visible |
| `FP_EMBODIED` | Steady FP & FP hiding transitions | `+0.075m` (+ up to `+0.065m` FP hazard clearance) | `false` on all body meshes | Hidden unless separated-head hysteresis passes | Hidden | Visible when hands empty/hazards; **hidden** when `FirstPersonWeaponRig` is active |
| `FP_INTERACTION_ARMS` | Legacy enum value (defined, never selected at runtime) | — | — | — | — | — |

### Separated Head Visibility Hysteresis (`_syncFirstPersonHeadVisibility`)
- In `FP_EMBODIED`, head/neck stay hidden unless camera separates forward/away from head beyond clearance thresholds:
  - **Show** when `forwardProj >= 0.24m && dist >= 0.24m` (and `>= camera.near + 0.105m`).
  - **Hide** hysteresis reduces threshold by `0.04m` / `0.03m` to prevent frame-to-frame flicker.

### FP Hazard Near-Plane Clearance (`_syncFirstPersonHazardClearance`)
- Samples 6 live world-space probes on the animated player rig (head, front collar, rear collar, chest, left shoulder, right shoulder) relative to camera eye.
- When crouching/reaching during hazard interactions threatens `camera.near (0.10m)`, computes a wall-swept (`radius = 0.24m`) additional rear shift on `presentationPivot.position.z` up to `+0.065m` and bounded eye-Y clearance. Restored cleanly on TP switch via `_resetFirstPersonHazardClearance({ restorePivot: true })`.

---

## 4. Procedural Humanoid Animator (`PlayerAnimator.js`)

`PlayerAnimator` is completely **zero-allocation per frame** and drives all 16 pivots in a strict priority hierarchy:

### Layer 1: Base Locomotion (`PLAYER_ANIM_STATES`: `idle`, `walk`, `sprint`)
- **Idle**: Breathing chest lift (`idleFrequency = 2.1`, `idleBobAmplitude = 0.008`, `idleChestBreathLift = 0.0032`), independent wrapped secondary phases (`_idleWeightPhase`, `_idleScanPhase`, `_idleMicroPhase`) to avoid harmonic wrap seams.
- **Walk**: `walkFrequency = 8.6`, `walkLegSwing = 0.48`, `walkArmSwing = 0.37`, `walkTorsoLean = -0.046`, phase-lagged pelvic roll/twist & thoracic counter-rotation (`-0.16 rad` lag), analytical boot-sole ground contact (`computeBootMinRelY`).
- **Sprint**: `sprintFrequency = 13.6`, `sprintLegSwing = 0.82`, `sprintArmSwing = 0.78`, `sprintTorsoLean = -0.14`, `sprintPelvisLean = -0.055`, `sprintFlightLift = 0.038`.
- Smooth blending: `stateBlendRate = 11.0/s`, `stopDampRate = 24.0/s`.

### Layer 2: First-Person Embodied Posture & Look Calibration
- **`_fpPostureBlend`** (`fpPostureBlendRate = 14.0/s`): Smoothly tracks `motion.isFirstPersonConnectedBody` (`1` in FP embodied, `0` in TP).
- **Forward Lean Damping**: Scales pelvis/spine forward lean by `fpLeanFactor = lerp(1, fpLeanScale (0.35), _fpPostureBlend)` so sprinting and crouching never pitch the collar into the FP camera near plane while keeping TP posture 100% full-lean.
- **Stationary FP Upper-Spine Look Response** (`PlayerAnimator.js:7483–7557`):
  - Active only when `motion.isFirstPersonEmbodied && activeBlend < 0.999` (blended at `fpLookBlendRate = 12.0/s`, damped by `1 - 0.55 * loco` during movement).
  - Horizontal twist: `clamp(fpLookYawDelta * 0.3, -0.28, +0.28)`.
  - Vertical pitch offset: `clamp(pitch < 0 ? pitch * 0.032 : pitch * 0.055, -0.045, +0.08)`.

### Layer 3: Third-Person Flare Gun Pose Layer (`PlayerAnimator.js:7123–7477`)
- Strictly beneath hiding & hazards (`weaponAuthority = clamp(_weaponBlend * (1 - activeBlend), 0, 1)`), suppressed when `motion.weapon.suppressThirdPersonPose` is true (i.e. in FP).
- Smoothly interpolates right arm between **Holster → Low-Ready Carry → Raised ADS** (plus instantaneous recoil kick), splits horizontal Free-Look `aimYawOffset` across spine (`46%`) + arms (`54%`) + head gaze (`55%`), sweeps left arm up for two-handed ADS support, drives the **7-phase break-action reload** (`evaluateFlareReloadTimeline`), and calls `tpGun.applyReloadVisuals()` / `tpGun.setActionState(hammer, trigger)`.

### Layer 4: 10 Hazard & 8 Hiding Procedural Overlays (`activeBlend`)
- Highest authority (`activeBlend = max(all 18 channel blends)`).
- Covers all 10 hazard controllers (`rubble`, `furniture`, `pipes`, `steamRepair`, `electrical`, `floorGrate`, `wallCollapse`, `waterTank`, `suspendedMachinery`, `ventilationDuct`) and all 8 hiding controllers (`metalCupboard`, `elevatedPlatform`, `pipeCrawlspace`, `machinery`, `wallAlcove`, `heavyCurtains`, `floorHatch`, `storageShelves`).
- Each overlay checks `isFirstPersonView` (`motion.isFirstPerson`) to add calibrated arm-lift pitch offsets (`+0.08` to `+0.38 rad`) and shoulder tuck (`cbShoulderTuckInX`/`FwdZ`) so hands stay framed in FP without altering TP silhouettes.
