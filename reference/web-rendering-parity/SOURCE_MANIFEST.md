# Source Manifest — Original Web Rendering Extraction

Every `.js` source file listed below is a **100% complete, unmodified byte-for-byte copy** of the original file in `/app/applet/src/`. No partial excerpts or rewritten code were used.

- **Original Project**: THE ABYSS (React + Vite + Three.js `^0.187.0`)
- **Total Extracted Source Files**: **36** complete JavaScript modules (**90,296 lines total**)
- **Total Authored Reference Docs**: **6** Markdown specifications (`README.md`, `SOURCE_MANIFEST.md`, `SURFACE_MATERIAL_MAPPING.md`, `LEVEL1_LIFT_EXIT_BREAKDOWN.md`, `GRAPHICS_PRESET_COMPARISON.md`, `EXCLUDED_DEPENDENCIES.md`)

---

## 1. Core 3D Environment Rendering Modules (`src/game/three/`)

| Package Path | Original Path | Lines | Status | Primary Role in Rendering Pipeline |
| --- | --- | ---: | --- | --- |
| `src/game/three/mazeSurfaceTextures.js` | `src/game/three/mazeSurfaceTextures.js` | 4,129 | Complete | Procedural `DataTexture` generators (`floor`, `wall`, `cap`, `ceiling`), 4×4 wall/floor imperfection atlases, 3×3 graffiti atlas, `applyWorldSpaceConcreteShader` (`onBeforeCompile`), `applyFloorGeometrySurfaceDetails` (UVs + contact AO), and decal layer builders. |
| `src/game/three/buildMazeMeshes.js` | `src/game/three/buildMazeMeshes.js` | 984 | Complete | Top-level maze architectural builder: coordinates placement cutouts, builds `maze-floor`, instanced `maze-walls` & `maze-wall-caps`, surface decals, start/exit elevators, ceiling group, shafts, structural deterioration, props, and decoys. |
| `src/game/three/buildMazeCeiling.js` | `src/game/three/buildMazeCeiling.js` | 828 | Complete | Builds roof slab soffit (`y = 3.60m`), perimeter parapet/eaves/spandrels, primary X/Z girders (`y = 3.04m`), transverse ribs (`y = 3.38m`), interior corner pilasters (plinth/shaft/capital), exterior buttresses, ceiling decals, and invokes vents/lights/electrical builders. |
| `src/game/three/buildEnvironment.js` | `src/game/three/buildEnvironment.js` | 650 | Complete | Atmospheric environment bundle: `backgroundColor` (`0x0b111b`), `THREE.FogExp2`, ambient/hemisphere/directional/fill lights, vault dust particles, recessed outer plinth (`createOuterPlinth` with grate/hatch cutouts), and `undergroundBackdrop` integration. |
| `src/game/three/buildCeilingLights.js` | `src/game/three/buildCeilingLights.js` | 1,997 | Complete | Overhead industrial lighting (`recessed_panel`, `cage_bulkhead`, `fluorescent_batten`), guarantees working fixture near `maze.start`, pooled `PointLight`s (`0/2/4`), hysteresis-cached downward `SpotLight` shadow (`0/0/1`), flicker & facility power-outage state machine. |
| `src/game/three/buildCeilingVents.js` | `src/game/three/buildCeilingVents.js` | 2,099 | Complete | Procedural galvanized zinc spangle/crimp textures (`getGalvanizedMetalTextureSet`, `64/128/256`), X/Z main HVAC trunks, Unistrut hangers, branch takeoffs, ceiling diffusers/grilles (`double_louver`, `square_diffuser`, `linear_slot`, `damper_hatch`), and soot plenum cavities. |
| `src/game/three/buildCeilingElectrical.js` | `src/game/three/buildCeilingElectrical.js` | 2,160 | Complete | Overhead perforated cable trays, EMT conduit runs connecting junction boxes to lights/vents, mounting clamps, damaged conduit breaks, and sagging `CatmullRomCurve3` insulated wires. |
| `src/game/three/buildStructuralDeterioration.js` | `src/game/three/buildStructuralDeterioration.js` | 8,146 | Complete | 3D physical deterioration across walls, ceiling soffits/beams/ribs, and floors: terraced spall rims, darkened aggregate cavities, fracture crevices, and exposed bent rebar — with full exclusion zones around props, hazards, hiding spots, pilasters, and start/exit cells. |
| `src/game/three/buildElevators.js` | `src/game/three/buildElevators.js` | 2,763 | Complete | Broken Start Elevator (`createBrokenStartElevator`, `ELEVATOR_DECK_TOP_Y = 0.06m`, ramp `±1.84m`) & Emergency Extraction Elevator, procedural rusted diamond plate/steel/hazard stripe textures, portal orientation (`resolveElevatorLayout`), dead/broken portal hardware, and dust bursts. |
| `src/game/three/buildElevatorShafts.js` | `src/game/three/buildElevatorShafts.js` | 5,332 | Complete | Full `22.8m` damaged start elevator shaft & `24.0m` extraction shaft above `y = 3.60m` ceiling cutout (`3.08m × 3.08m`), slab-edge broken curb & rebar framing, guide rails, hoist cables, counterweight, practical shaft service lights, and vertical depth attenuation. |
| `src/game/three/shaftDepthShader.js` | `src/game/three/shaftDepthShader.js` | 160 | Complete | `onBeforeCompile` vertical attenuation hook (`shaft-depth-darkness-v2`) fading upper shaft walls, cables, steel, and concrete seamlessly into darkness above the ceiling opening, plus start cabin vertical depth fade. |
| `src/game/three/undergroundBackdrop.js` | `src/game/three/undergroundBackdrop.js` | 1,336 | Complete | Subterranean cavern sky dome (`THREE.BackSide`), extended dark concrete apron (`y = -0.72m`), distant retaining walls, catwalks, structural trusses, graffiti silhouettes, and animated distant service beacon halos. |
| `src/game/three/highContrastOutlines.js` | `src/game/three/highContrastOutlines.js` | 795 | Complete | Accessibility high-contrast mode (`highContrast = true`): darkens matte surfaces/ambient slightly and overlays `BackSide` outlines or crisp contrast highlights across maze geometry and props. |
| `src/game/three/geometryOptimization.js` | `src/game/three/geometryOptimization.js` | 824 | Complete | Face-culled box builder (`buildMergedBoxesWithCulling` with `FACE_*` bitmasks and world-tile UVs) and `buildOptimizedFloorGeometry` supporting rectangular pit cutouts (floor grates, hatches, elevator shafts). |
| `src/game/three/spatialChunking.js` | `src/game/three/spatialChunking.js` | 583 | Complete | `createMazeChunkLayout` (`smallMazeMaxDim = 13`, `chunkCells = 6`), chunked `Mesh` / `InstancedMesh` builders, and per-chunk bounding boxes used for fog-distance culling (`13×13` Level 1 stays unchunked `1×1`). |
| `src/game/three/sharedResources.js` | `src/game/three/sharedResources.js` | 62 | Complete | Shared GPU resource tagging (`isSharedResource` / `markSharedResource`), centralized pool disposers, and renderer anisotropy sync hook registry. |
| `src/game/three/threeConfig.js` | `src/game/three/threeConfig.js` | 770 | Complete | Camera FOV constants (`DEFAULT_CAMERA_FOV = 65`), `resolveAspectAwareVerticalFov`, `GRAPHICS_QUALITY_PRESETS` (`performance` / `balanced` / `high`), and `normalizeGraphicsSettings`. |
| `src/game/three/MazeSceneEngine.js` | `src/game/three/MazeSceneEngine.js` | 12,474 | Complete | Central Three.js orchestrator: renderer initialization, ACES exposure (`1.26`), `RoomEnvironment` PMREM IBL (`0.13`), flashlight `SpotLight` + shadow cache, `setMaze` start spawn orientation, fog-distance chunk culling, and live quality preset synchronization. |
| `src/game/three/buildEnvironmentalProps.js` | `src/game/three/buildEnvironmentalProps.js` | 13,745 | Complete | Procedural facility props (desks, chairs, cabinets, lockers, shelves, barrels, crates, toolboxes, wall electrical panels, debris piles) plus `getEnvironmentalPropTextureSet` (directly imported by `buildStructuralDeterioration.js` for cavity & rebar maps). |
| `src/game/three/ElevatorExitSequence.js` | `src/game/three/ElevatorExitSequence.js` | 882 | Complete | Deterministic lift-descent and ramp step-off sequence (`resolveElevatorExitTrajectory`, `exitDistance = 1.96m`) tracing exact camera/player pose when exiting the start lift. |

---

## 2. Supporting World, PRNG, Level 1 Layout & Architecture Exclusion Dependencies

| Package Path | Original Path | Lines | Status | Primary Role |
| --- | --- | ---: | --- | --- |
| `src/utils/rng.js` | `src/utils/rng.js` | 51 | Complete | Deterministic FNV-1a `hashSeed`, Mulberry32 `createRng`, and `shuffleWithRng`. |
| `src/game/world/worldCoords.js` | `src/game/world/worldCoords.js` | 139 | Complete | Canonical grid-to-world coordinate system (`CELL_SIZE = 4`, `WALL_HEIGHT = 3`, `PLAYER_RADIUS = 0.75`, centered `(0, 0)` origin). |
| `src/game/engine/spawnSequenceStages.js` | `src/game/engine/spawnSequenceStages.js` | 11 | Complete | `SPAWN_SEQUENCE_STAGES` constants shared by `MazeSceneEngine.js`, `buildElevators.js`, and `ElevatorExitSequence.js`. |
| `src/game/generation/mazeConfig.js` | `src/game/generation/mazeConfig.js` | 98 | Complete | `CELL_TYPES` (`WALL = 0`, `PATH = 1`), `DEFAULT_BASE_MAZE_DIMENSION = 13`, odd-dimension enforcement. |
| `src/game/generation/mazeGenerator.js` | `src/game/generation/mazeGenerator.js` | 974 | Complete | Recursive-backtracker / Iterative DFS maze generator (`start = { row: 1, col: 1 }`, braiding, Level 1 generation flow). |
| `src/game/generation/pathfinder.js` | `src/game/generation/pathfinder.js` | 1,550 | Complete | BFS reachability & topological graph helpers used by maze generation and placement cutout checks. |
| `src/game/generation/hazardTypes.js` | `src/game/generation/hazardTypes.js` | 71 | Complete | Canonical `HAZARD_TYPES` constants used to filter wall/floor deterioration & floor cutouts. |
| `src/game/generation/hazardPlacement.js` | `src/game/generation/hazardPlacement.js` | 5,190 | Complete | `resolveFloorGrateCutouts` + hazard placement & wall exclusion bounds (`start` exclusion rules). |
| `src/game/generation/hidingSpotPlacement.js` | `src/game/generation/hidingSpotPlacement.js` | 1,091 | Complete | `resolveFloorHatchCutouts` + hiding spot exclusion geometry preventing wall/floor deterioration overlap. |
| `src/game/generation/environmentalPropPlacement.js` | `src/game/generation/environmentalPropPlacement.js` | 12,182 | Complete | Wall-anchored prop placement, start-cell protection, and exact footprint specifications (`getDebrisPileFootprintSpec`, `getElectricalPanelFootprintSpec`). |
| `src/game/generation/placementCoexistence.js` | `src/game/generation/placementCoexistence.js` | 1,852 | Complete | Spatial conflict resolution between hazards, hiding spots, and props. |
| `src/game/generation/placementPreferences.js` | `src/game/generation/placementPreferences.js` | 947 | Complete | Deterministic preference sorting for corridor placement. |
| `src/game/mechanics/levelProgression.js` | `src/game/mechanics/levelProgression.js` | 2,189 | Complete | Defines Level 1 grid (`13×13`, `braidFactor = 0.0`, `INITIAL_BASE_SEED = 409217`) and progressive level configs. |
| `src/game/mechanics/hidingConfig.js` | `src/game/mechanics/hidingConfig.js` | 554 | Complete | Geometry/footprint constants for wall alcoves, hatches, and industrial hiding spots. |
| `src/game/mechanics/collectiblesConfig.js` | `src/game/mechanics/collectiblesConfig.js` | 226 | Complete | Collectible type metadata referenced by `sandboxConfig.js`, `highContrastOutlines.js`, and `levelProgression.js`. |
| `src/game/sandbox/sandboxConfig.js` | `src/game/sandbox/sandboxConfig.js` | 2,452 | Complete | `ENVIRONMENTAL_OBJECT_TYPES` toggle constants (all environment layers default to enabled in standard gameplay). |
