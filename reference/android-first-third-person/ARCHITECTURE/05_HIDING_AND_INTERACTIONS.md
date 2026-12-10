# 05 — Hiding Spots (All 8), Hazard Raycasting & Gameplay Invariance

This document details perspective integration across all 8 hiding spot types, all 10 hazard interaction controllers, and perspective-invariant core gameplay systems extracted from:
- `src/game/mechanics/hidingConfig.js`
- `src/game/three/HidingSpotAgent.js`, `src/game/three/HidingSpotManager.js`, `src/game/three/buildHidingSpots.js`
- All 8 `*HidingController.js` modules
- All 10 hazard controllers (`CeilingRubble`, `RottenFurniture`, `FallingPipes`, `SteamRepair`, `ElectricalWiring`, `FloorGrate`, `WallCollapse`, `FallingWaterTank`, `FallingSuspendedMachinery`, `FallingVentilationDuct`) + `HazardManager.js`
- `src/game/three/collectiblePickup.js`, `src/game/three/EnemyAgent.js`, `src/game/three/EnemyManager.js`, `src/game/three/HorrorDirector.js`

---

## 1. Hiding System Perspective Integration (All 8 Spot Types)

Every hiding spot defines a `cameraPose` in `src/game/mechanics/hidingConfig.js`, packaged by `HidingSpotAgent.getCameraPose()` and pushed to `CameraRig.setHidingState()` / `updateHidingPoseHeights()` by its dedicated controller.

### Complete 8-Spot Perspective Matrix

| # | Spot Type (`HIDING_SPOT_TYPES`) | Controller File | `tpInteriorFrontView` | TP Cutaway Constant & Opacity | FP View Behavior | Special FP ↔ TP Logic |
| --- | --- | --- | :---: | --- | --- | --- |
| 1 | `metal_cupboard` | `MetalCupboardHidingController.js` | **Yes** | `METAL_CUPBOARD_TP_DOOR_CUTAWAY_OPACITY = 0.28` | Door opaque (`1.0`); camera inside peering out louvers via `fpEyeHeight`/`fpForwardOffset` | `syncPlayerVisibility()` clamps door opacity to `0.28` (TP) or `1.0` (FP) on live switch |
| 2 | `elevated_platform` | `ElevatedPlatformHidingController.js` | No | _None_ (open overhead platform) | Elevated `playerY`; initial pitch `-0.18` looking down | TP initial pitch `-0.09`; dynamic `updateHidingPoseHeights()` during climb-up/down; Free Look sets `setCharacterYaw(_concealedBodyYaw)` |
| 3 | `pipe_crawlspace` | `PipeCrawlspaceHidingController.js` | **Yes** | `PIPE_CRAWLSPACE_TP_CURTAIN_CUTAWAY_OPACITY = 0.28` | Vinyl curtain strips opaque (`1.0`); crouched low eye height | Dynamic `updateHidingPoseHeights()`; `syncPlayerVisibility()` toggles `setCurtainCutawayOpacity()` live |
| 4 | `machinery_hiding` | `MachineryHidingController.js` | **Yes** | `MACHINERY_TP_DOOR_CUTAWAY_OPACITY = 0.26` | Cramped industrial bay door opaque (`1.0`) | Dynamic `updateHidingPoseHeights()`; `syncPlayerVisibility()` toggles `setDoorCutawayOpacity()` live |
| 5 | `wall_alcove` | `WallAlcoveHidingController.js` | **Yes** | `WALL_ALCOVE_TP_CUTAWAY_OPACITY = 0.35` | Recessed wall niche with explicit `fpEyeHeight`/`fpForwardOffset` updates | `tpInteriorFrontView` pulls TP camera into corridor looking back into alcove |
| 6 | `heavy_industrial_curtains` | `HeavyCurtainsHidingController.js` | **Yes** | `HEAVY_CURTAINS_TP_CUTAWAY_OPACITY = 0.35` | Hanging vinyl strips opaque (`1.0`) | Smoothly lerps cutaway `1.0 → 0.35` during entry sweep and `0.35 → 1.0` during step-out in TP |
| 7 | `floor_hatch` | `FloorHatchHidingController.js` | No | `FLOOR_HATCH_TP_CUTAWAY_OPACITY = 0.28` | Underground pit (`PIT_FLOOR_Y = -1.24`); cracks hatch lid open to `FLOOR_HATCH_FP_PEEP_OPEN_PROGRESS = 0.18` facing `_facingCorridorYaw` | **Unique `syncCameraModeState()`**: Called directly by `MazeSceneEngine.setCameraMode()` and `syncPlayerVisibility()`. Live toggle swaps lid crack (`0.18` FP ↔ `0.0` TP + `0.28` cutaway) AND flips `rig._hidingState.centerYaw` (`_facingCorridorYaw` ↔ `_facingHatchYaw`) |
| 8 | `storage_shelves` | `StorageShelvesHidingController.js` | **Yes** | `STORAGE_SHELVES_TP_CUTAWAY_OPACITY = 0.28` | Tarp/shelving opaque (`1.0`); concealed body yaw offset `0.16 rad` | Smoothly lerps tarp cutaway during tuck/emerge (`rate = 16/s` while concealed) |

### Cutaway Material & Shadow Suppression (`buildHidingSpots.js`)
- Each hiding spot with cutaway support allocates **dedicated per-instance materials** (`userData.doorCutawayMaterials` / `userData.curtainCutawayMaterials`) and mesh lists (`doorCutawayMeshes` / `curtainCutawayMeshes`) so fading one occupied spot never fades other spots in the maze.
- `updateHidingSpotMesh()` clamps opacity to `[0.18, 1.0]`. Whenever opacity `< 0.995` (`isDoorCutawayTranslucent` / `isCurtainCutawayTranslucent`), `buildHidingSpots.js:1350–1368` **suppresses shadow casting** on the cutaway meshes so translucent doors/curtains do not cast opaque dark rectangles over the player character in TP.

### Hiding Rules That Are Strictly Perspective-Invariant
- `HidingSpotManager.findNearestInteractable()` measures distance purely from `playerWorldPos` (5.0m broadphase, spot-specific interact radius).
- Exposure buildup, warning threshold, flashlight leak detection, Revenant mid-entry threat denial, and enemy perception context (`getEnemyPerceptionContext`) never read `cameraMode`.
- Flare Gun firing is blocked identically in both perspectives while hiding (`FLARE_FEEDBACK_TYPES.BLOCKED_HIDING`).

---

## 2. Hazard & World Interaction Raycasting Differences (All 10 Controllers)

### A. Raycast-Targeted Interactive Hazards
1. **`CeilingRubbleController.js` (`raycastTarget`, lines 540–619)**:
   - Primary raycast always shoots from `camera` at exact center crosshair `NDC (0, 0)` with `near = 0.05`, `far = 14`, full maze/prop occlusion, and player reach validation.
   - **TP-Only Vertical Centerline Fallback Probe (lines 571–606)**: Because TP's look-ahead point sits `~6.0m` forward with a floor clamp, low floor rubble slabs immediately at the player's feet project slightly below `NDC (0, 0)`. When the `(0, 0)` ray returns `null` AND `cameraMode === THIRD_PERSON` AND `look.pitch <= 0.12`, it probes `10` downward centerline points `probeYs = [-0.05, -0.10, -0.15, -0.20, -0.25, -0.30, -0.35, -0.40, -0.45, -0.50]` (at `ndcX = 0`), accepting the first occluded hit whose horizontal direction from `playerPos` has `dot >= 0.7` with look forward.
2. **`RottenFurnitureController.js` (lines 323–375) & `FallingPipesController.js` (lines 469–520)**:
   - Both compute `camToPlayerDist = hypot(cam.x - px, cam.y - (py + 1.0), cam.z - pz)` and extend ray length:
     `effectiveMaxRayDistance = config.maxRayDistance + Math.min(6.0, camToPlayerDist)` (with `raycaster.far = effectiveMaxRayDistance + 2.5`).
   - **Crucial invariance**: Physical interaction reach (`maxEdgeReachDistance`) and maze line-of-sight (`hasLineOfSightInMaze`) are still strictly measured from `playerPos`, so TP grants **zero extra interaction reach**.
3. **`ElectricalWiringController.js` (lines 706–725)**:
   - Projects breaker handle world points into screen NDC via `_tmpProjVec.project(camera)` so crosshair targeting works identically regardless of where the camera sits; updates character yaw when `cameraRig.isFreeLookActive()`.

### B. First-Person Crouch Eye-Offset Controllers (7 + 2 Controllers)
- During active crouch/clearing/manipulation sequences, `MazeSceneEngine.stepFrame()` queries `controller.getFirstPersonEyeOffsetY()` **only when `cameraRig.getMode() === FIRST_PERSON`** for:
  - `furnitureController`, `pipesController`, `floorGrateController`, `wallCollapseController`, `waterTankController`, `suspendedMachineryController`, `ventilationDuctController` (plus `rubbleController` crouch offset).
- `SteamRepairController` and `ElectricalWiringController` update `cameraRig.setPlayerPosition()` and rotate character yaw smoothly via `setCharacterYaw()` during approach/Free Look.
- All 10 controllers feed `PlayerAnimator` with `isFirstPersonView` arm-lift calibration while keeping player world collision/clearing timings identical between FP and TP.

---

## 3. Perspective-Invariant Core Gameplay Systems

Verified directly from source:
- **Collectibles (`collectiblePickup.js`)**: Uses analytical continuous collision detection (`testSweptPlayerCollectibleOverlap`) between the player's 3D vertical capsule (`PLAYER_RADIUS = 0.75m`, `PLAYER_CAPSULE_HEIGHT = 1.80m`, anchored at `_playerWorldPos`) and each collectible's compact 3D capsule (`radius: 0.24–0.32m`). Never queries camera position or `cameraMode`.
- **Enemies (`EnemyAgent.js`, `EnemyManager.js`)**: Zero references to `cameraMode`, `CAMERA_MODES`, or `cameraRig`. Vision cones, maze LOS, sound hearing, chase pathing, melee strike LOS, and flare incapacitation operate purely on `playerContext.playerWorldPos` and hiding perception context.
- **Horror Director (`HorrorDirector.js`)**: Corridor scare selection, blackout timing, and silhouette spawns operate on `snapshot.playerWorldPos` and `playerForward` (falling back to `context.camera.quaternion` at line 849 only if `playerForward` is omitted).
