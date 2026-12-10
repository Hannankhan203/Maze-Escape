# THE ABYSS — First-Person & Third-Person Reference Package

## Purpose

This directory (`reference/android-first-third-person/`) is a **permanent, hash-verified source-reference and architecture handoff package** extracted from the authoritative **THE ABYSS** web application (React, Vite, Three.js 0.187.0, Firebase).

It provides everything an Android / Expo React Native engineer needs to reproduce the complete **First-Person (`first-person`)**, **Third-Person Character Follow (`character-follow`)**, and **Third-Person Free Look (`free-look`)** camera, player presentation, procedural animation, weapon, flashlight, hiding, hazard raycasting, and settings systems without guessing or reverse-engineering from summaries.

---

## ⚠️ Reference-Only & Boundary Warnings

1. **REFERENCE-ONLY SOURCE CODE**: Every file under `src/` in this package is a **byte-for-byte copy** of the original web source code preserved strictly for engineering inspection, algorithmic translation, and parity verification.
2. **DO NOT IMPORT WEB MODULES IN ANDROID**: Android production code must **never** directly import web React components (`.jsx`), DOM/Pointer Lock hooks (`useContinuousInput.js`, `viewportPointerCapture.js`), browser `localStorage` helpers (`persistence.js`), or web-only runtime modules from this reference folder.
3. **AUTHORITATIVE SOURCE OF TRUTH**: Where behavior, constants, collision sweeps, visibility thresholds, or frame-ordering rules are ambiguous, the exact source files in `src/` and their breakdowns in `ARCHITECTURE/` are the authoritative truth.
4. **SEPARATE FROM RENDERING PARITY**: This package complements—and does not modify—`reference/web-rendering-parity/`, which covers maze surface textures, walls, floors, ceilings, and corridor lighting.

---

## Package Directory Overview

```text
reference/android-first-third-person/
├── README.md                                       # Package overview, usage rules, and warnings (this file)
├── SOURCE_MANIFEST.md                              # Complete 65-file inventory, byte sizes, SHA-256 hashes & dependency map
├── ANDROID_PORTING_GUIDE.md                        # Android / Expo GL integration blueprint, mobile control mapping & risks
├── ARCHITECTURE/                                   # Deep source-referenced technical documentation (10 core topics)
│   ├── 01_CAMERA_AND_PERSPECTIVES.md               # CameraRig, FP / TP Character Follow / TP Free Look, sweeps, FOV, sequences
│   ├── 02_SWITCHING_AND_VISIBILITY_HANDOFFS.md     # Perspective-switch state machine, distance handoffs, settle gate, lifecycle
│   ├── 03_PLAYER_MODEL_AND_ANIMATION.md            # 16-pivot rig, playerGeometry, playerTextures, FULL vs FP_EMBODIED, PlayerAnimator
│   ├── 04_WEAPON_AND_FLASHLIGHT.md                 # FP & TP Flare Gun rigs, aim convergence, dual-arm guard, Flashlight reparenting
│   ├── 05_HIDING_AND_INTERACTIONS.md               # All 8 hiding spots & cutaways, 10 hazard controllers & raycasting, gameplay invariance
│   └── 06_MOVEMENT_SETTINGS_AND_GAMELOOP.md        # Camera-relative movement, FP yaw deadzone, settings/persistence, exact stepFrame() order
└── src/                                            # 65 byte-for-byte verified original web source files (original relative paths)
    ├── App.jsx
    ├── components/
    │   ├── game/                                   # MazeViewport3D.jsx, CenterCrosshair.jsx, centerCrosshairState.js
    │   └── settings/                               # settingsConfig.js
    ├── game/
    │   ├── engine/                                 # levelArrivalSequence.js, spawnSequenceStages.js, elevatorLevelTransition.js
    │   ├── generation/                             # mazeConfig.js
    │   ├── mechanics/                              # flareGunConfig.js, flareProjectilePhysics.js, hidingConfig.js, movement.js, ...
    │   ├── three/                                  # CameraRig.js, MazeSceneEngine.js, buildPlayer.js, playerGeometry.js, playerTextures.js,
    │   │                                           # PlayerAnimator.js, FirstPersonWeaponRig.js, buildFlareGun.js, all 8 *HidingController.js,
    │   │                                           # all 10 hazard controllers, HidingSpotAgent/Manager, buildHidingSpots.js, EnemyAgent/Manager, ...
    │   └── world/                                  # worldCoords.js, gridCollision.js, propCollision.js
    ├── hooks/                                      # useContinuousInput.js, useCloudSettingsSync.js
    ├── services/                                   # cloudSettingsService.js, cloudSaveService.js
    └── utils/                                      # persistence.js, rng.js
```

---

## How to Use This Package in the Android Project

1. **Start with `ARCHITECTURE/`**: Read documents `01` through `06` in order to understand every camera mode, state machine, visibility threshold, procedural rig, hiding cutaway, and `stepFrame()` ordering constraint.
2. **Consult `ANDROID_PORTING_GUIDE.md`**: Use the porting matrix to separate pure Three.js/math logic (portable verbatim to Expo GL + Three.js) from React Native UI, touch-drag look, virtual joystick, and mobile settings integration.
3. **Cross-reference exact code under `src/`**: Inspect the byte-identical web source files directly for exact math formulas, bone keyframe curves, collision sweeps, and material definitions.
4. **Track dependencies via `SOURCE_MANIFEST.md`**: Verify which first-party modules are included in-package versus external web subsystems intentionally omitted.
