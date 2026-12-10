# Excluded Dependencies & Scope Boundaries

To keep `reference/web-rendering-parity/` strictly focused on **3D environment rendering, textures, shaders, lighting, and Level 1 lift-exit geometry**, unrelated gameplay, UI, backend, and audio modules were intentionally **not** copied.

If inspecting `MazeSceneEngine.js`, `buildMazeMeshes.js`, or `mazeGenerator.js` within this package, the imports listed below resolve to those excluded subsystems in the full web codebase.

---

## 1. Gameplay Hazard, Prop, Collectible & Entity Builders (`src/game/three/`)

| Excluded File | Imported By | Why Excluded |
| --- | --- | --- |
| `src/game/three/buildHazards.js` (12,565 lines) | `buildMazeMeshes.js`, `HazardManager.js` | Builds interactive hazard entities & decoy geometry (`stepWaterTankDecoys`, `buildFloorGrateDecoys`, etc.); cutout & placement exclusion bounds are already preserved in `hazardPlacement.js` and `buildStructuralDeterioration.js`. |
| `src/game/three/buildHidingSpots.js` | `HidingSpotManager.js`, `MazeSceneEngine.js` | Interactive hiding locker/hatch/curtain meshes; floor hatch cutout rects are preserved in `hidingSpotPlacement.js` and `hidingConfig.js`. |
| `src/game/three/buildCollectibles.js` & `collectiblePickup.js` | `CollectibleManager.js` | Keycards, energy cells, flares, and pickup animations. |
| `src/game/three/buildPlayer.js`, `playerGeometry.js`, `playerTextures.js`, `PlayerAnimator.js`, `FirstPersonWeaponRig.js`, `buildFlareGun.js` | `MazeSceneEngine.js` | Third-person player character rig, first-person viewmodel hands/flare gun, and character textures. |
| `src/game/three/buildEnemy.js`, `EnemyAgent.js`, `EnemyManager.js`, `phantomGeometry.js`, `revenantGeometry.js`, `wraithGeometry.js` | `MazeSceneEngine.js` | Enemy AI state machines, pathfinding, and creature geometry. |
| `src/game/three/CameraRig.js`, `ElevatorExtractionSequence.js` | `MazeSceneEngine.js` | Full runtime camera controller & end-of-level extraction cutscene; Level 1 start camera/FOV/yaw & lift exit trajectory are captured directly in `MazeSceneEngine.js`, `threeConfig.js`, and `ElevatorExitSequence.js`. |

## 2. Gameplay Hazard / Hiding / AI Managers & Controllers (`src/game/three/`)

Excluded runtime state machines and interactive hazard controllers imported by `MazeSceneEngine.js`:
- `HazardManager.js`, `HazardAgent.js`, `HidingSpotManager.js`, `HidingSpotAgent.js`, `CollectibleManager.js`, `HorrorDirector.js`
- `CeilingRubbleController.js`, `RottenFurnitureController.js`, `EnvironmentalFurnitureController.js`, `FallingPipesController.js`, `SteamRepairController.js`, `ElectricalWiringController.js`, `FloorGrateController.js`, `WallCollapseController.js`, `FallingWaterTankController.js`, `FallingSuspendedMachineryController.js`, `FallingVentilationDuctController.js`
- `MetalCupboardHidingController.js`, `ElevatedPlatformHidingController.js`, `PipeCrawlspaceHidingController.js`, `MachineryHidingController.js`, `WallAlcoveHidingController.js`, `HeavyCurtainsHidingController.js`, `FloorHatchHidingController.js`, `StorageShelvesHidingController.js`
- `StartScreenAmbienceController.js`, `PauseMenuAmbienceController.js`, `fullscreenController.js`, `viewportPointerCapture.js`, `hazardProximity.js`

## 3. Procedural Audio & Vocals (`src/game/three/`)

- `HorrorAudioEngine.js`, `audioSynthesis.js`, `playerVocalSystem.js`, `sharedAudioContext.js` (Web Audio API synthesis, footsteps, ambience).

## 4. Non-Architectural Generation, Physics, Sandbox & Progression (`src/game/`)

| Excluded File / Folder | Imported By | Why Excluded |
| --- | --- | --- |
| `src/game/generation/collectiblePlacement.js`, `keycardPlacement.js`, `enemyPlacement.js` | `mazeGenerator.js` | Entity spawn rules for items, keycards, and monsters (only grid topology, `maze.start`, cutouts, and environmental prop exclusions affect rendered architectural surfaces). |
| `src/game/sandbox/sandboxSession.js`, `sandboxAccess.js` | `mazeGenerator.js`, `MazeSceneEngine.js` | Developer testing sandbox overrides & gating (disabled in standard Level 1 gameplay). |
| `src/game/mechanics/powerups.js`, `flareProjectilePhysics.js`, collision/movement physics | `MazeSceneEngine.js` | Runtime movement, stamina, wall-pass powerup, and flare ballistics. |
| `src/game/engine/levelArrivalSequence.js` | `MazeSceneEngine.js` | Inter-level arrival transition camera helper (Level 1 initial arrival uses `ElevatorExitSequence.js`). |

## 5. React UI, Auth, Firebase, Saves & Build Config (`src/components/`, `src/firebase/`, `src/hooks/`, `src/styles/`, etc.)

- All React components (`StartScreen`, `PauseMenu`, `Settings`, `HUD`, `LoadingScreen`, `LoadGame`, etc.), CSS modules, `src/App.jsx`, `src/main.jsx`.
- Firebase SDK config, authentication, Firestore save/load persistence, analytics, `localStorage` settings hooks.
- Vite build config (`vite.config.js`), `package.json`, `index.html`, and test suites.
