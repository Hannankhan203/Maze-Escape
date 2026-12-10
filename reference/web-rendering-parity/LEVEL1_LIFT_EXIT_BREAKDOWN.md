# Level 1 Start Lift Exit & Initial Corridor — Exact Breakdown

This document traces every coordinate, geometry layer, material, exclusion rule, light source, and camera trajectory that determines what the player sees in **Level 1 immediately after exiting the starting freight lift**.

---

## 1. Level 1 Grid & World Coordinates

Traced from `src/game/mechanics/levelProgression.js`, `src/game/generation/mazeConfig.js`, `src/game/generation/mazeGenerator.js`, and `src/game/world/worldCoords.js`:

- **Grid Dimensions (`levelProgression.js`)**: Level 1 uses `DEFAULT_BASE_MAZE_DIMENSION = 13` → **`13 rows × 13 columns`** (`0..12` × `0..12`).
- **World Span (`worldCoords.js`)**: `CELL_SIZE = 4.0m`, `WALL_HEIGHT = 3.0m`.
  - Total width = `13 × 4.0 = 52.0m` (`x ∈ [-26.0, +26.0]`)
  - Total depth = `13 × 4.0 = 52.0m` (`z ∈ [-26.0, +26.0]`)
  - Origin `(0, 0)` sits at cell `(6, 6)` center.
  - Chunking check (`spatialChunking.js`): `smallMazeMaxDim = 13` → because `rows <= 13 && cols <= 13`, `chunkLayout.isChunked === false` (**Level 1 renders unchunked as `1×1` layer per mesh**).
- **Seed & Maze Topology (`mazeGenerator.js`, `levelProgression.js`)**:
  - Default Level 1 base seed constant: `INITIAL_BASE_SEED = 409217`.
  - Level 1 braid factor: `0.0` (no dead-end walls removed after DFS carving, so wall pillars follow a clean alternating odd-walkable / even-wall lattice).
  - **Fixed Start Cell**: `maze.start = { row: 1, col: 1 }` (`mazeGenerator.js:215`).
  - **World Center of Start Cell `(1, 1)`**: `originX = -26, originZ = -26` → `x = -26 + 1.5 × 4 = -20.0m`, `z = -26 + 1.5 × 4 = -20.0m`.

---

## 2. Lift Orientation & Opening Corridor Selection

Because row `0` (North) and col `0` (West) are solid outer perimeter `WALL` cells, cell `(1, 1)` can only open to the **East `(1, 2)`** (`+X`) and/or **South `(2, 1)`** (`+Z`). Both `buildElevators.js` (`resolveElevatorLayout`) and `MazeSceneEngine.js` (`setMaze`) resolve orientation identically with strict axis priority:

| Adjacent `PATH` Check (in exact priority order) | Resolved Yaw (`rotation.y`) | Forward Exit Direction (`-sin(yaw), -cos(yaw)`) | Immediate Exit Cell | First Open Corridor Intersection |
| --- | --- | --- | --- | --- |
| 1. `grid[1][2] === PATH` (East open) | `-Math.PI / 2` (`-90°`) | `+X` (East) | `(1, 2)` at `x = -16.0, z = -20.0` | `(1, 3)` at `x = -12.0, z = -20.0` |
| 2. Else `grid[2][1] === PATH` (South open) | `Math.PI` (`+180°`) | `+Z` (South) | `(2, 1)` at `x = -20.0, z = -16.0` | `(3, 1)` at `x = -20.0, z = -12.0` |

> **Architectural Symmetry**: Regardless of whether the Level 1 RNG opens East first or South first, the outer perimeter corners `(0, 0)`, `(0, 2)`/`(2, 0)`, and interior pillar `(2, 2)` form an identical `4.0m`-wide orthogonal concrete corridor right outside the lift portal (`localSides.front = true`, `localSides.left = false` facing outer wall, `localSides.rear = false` facing outer wall, and `localSides.right` open or closed depending on whether both East & South carved).

---

## 3. Start Elevator Arrival & Exit Trajectory (`ElevatorExitSequence.js`, `buildElevators.js`)

1. **Broken Start Elevator Cabin (`createBrokenStartElevator`)**:
   - Centered at `(1, 1)` (`x = -20.0, z = -20.0`).
   - Cabin deck top surface (`ELEVATOR_DECK_TOP_Y`): **`y = +0.06m`** above the `0x1c283d` concrete floor slab (pit apron & deck footprint `±1.44m`, beveled entry threshold ramp spanning `1.44m .. 1.84m` = `ELEVATOR_OUTER_BOUND` cleanly down to `y = 0.0m` concrete floor).
   - Materials: Procedural `rustedDiamondPlate`, `rustedSteel`, and `weatheredHazard` chevrons along threshold edges, plus upper cab framing shaded with `applyShaftDepthDarknessShader`.
2. **Spawn Descent & Step-Off Timeline (`DEFAULT_SPAWN_SEQUENCE_CONFIG`)**:
   - Begins elevated at `startElevationY = 8.4m` inside the vertical shaft (`maze-start-elevator-shaft`), descends for `1.4s`, impacts (`0.3s`), settles (`0.66s`), recovers (`0.26s`), turns to align with `exitYaw` (`0.34s`), then walks **`exitDistance = 1.96m`** (`ELEVATOR_OUTER_BOUND + 0.12m`) in `1.08s` plus `0.22s` final settle (`ElevatorExitSequence.js:12–24`).
   - At completion (`1.96m` along `exitYaw` from `(1, 1)` center): player lands **just `0.04m` shy of the `(1, 1)` -> `(1, 2)` / `(2, 1)` cell boundary (`2.00m`)**, on the main `0x1c283d` concrete corridor floor (`y = 0.0m`), directly in front of the lift ramp looking straight down the `4.0m`-wide concrete hallway!
3. **Initial Flashlight State**:
   - `this.flashlightActive = false` at initialization and reset (`MazeSceneEngine.js:1152, 6652`) → `spotlight.intensity = 0` until the player manually toggles the flashlight (`L` key / UI action). Therefore, the un-toggled Level 1 corridor illumination relies cleanly on **ambient + hemisphere + directional/fill + RoomEnvironment IBL + the nearby guaranteed working ceiling light + start shaft service lamps**.

---

## 4. Visual Composition of the Level 1 Corridor Directly Ahead

Standing at `1.96m` off the lift ramp looking down `(1, 2) -> (1, 3)...` (East) or `(2, 1) -> (3, 1)...` (South):

### A. Floor (`y = 0.0m`)
- Behind (`0.12m..0.52m` behind feet): Weathered lift ramp steel (`ELEVATOR_OUTER_BOUND = 1.84m`) with faded hazard stripes dropping from `y = 0.06m` onto dark slate concrete (`0x1c283d`).
- Beneath feet & ahead: Continuous dark matte poured concrete (`roughness ~0.96`, `8m × 8m` tile = `2×2` cells per texture repeat) with subtle expansion joints every `4m` (`0.5 UV`) and `2m` (`0.25 UV`), world-space concrete batch & micro-sand variation (`mode: 'floor'`), and soft `0.32m` wall-base baked contact AO (`colors` vertex attribute).
- **Exclusions at `(1, 1)`**: `maze.start` has **no** floor cutout and **zero** floor imperfection decals (`buildFloorImperfectionMesh`) or 3D floor spalls (`buildStructuralDeterioration`). Floor decals and joint-anchored spalls may begin naturally inside `(1, 2)`/`(1, 3)` (outside `maze.start` and excluding grates/hatches).

### B. Flanking Concrete Walls (`y = 0..3.00m`, `width = 4.0m`)
- Left and right side walls sit at **`±2.0m`** from the corridor centerline.
- Each wall column renders `2.86m` body (`0x2f405b`) topped by an inset `0.14m` precast bevel coping cap (`0x485f82`, `3.76m` width, spanning `2.86m .. 3.00m`). Note: because the ceiling beams drop to `3.04m` and spandrels drop to `2.94m`, the recessed bevel gap at `y = 2.86..3.00m` remains subtly readable under light grazing!
- **Wall-Engaged Pilasters**: At even wall intersections (e.g., `(0, 2)` and `(2, 2)` when facing East, or `(2, 0)` and `(2, 2)` when facing South), reinforced concrete pilasters (`0.48m` shaft at `y = 0.22..2.79m`, `0.54m` stepped plinth foot at `y = 0..0.22m`, `0.66m` flared corbel capital at `y = 2.79..3.05m`) step out along the corner edges and carry vertical overhead girders across the corridor.
- **Wall Decals & 3D Deterioration**:
  - `buildSelectiveGraffitiMesh` strictly **skips** any wall face bordering `maze.start = (1, 1)`, though walls bordering `(1, 2)` / `(1, 3)` onward are eligible.
  - `buildWallImperfectionMesh` & `buildStructuralDeterioration` exclude the start lift bulkhead/column collider footprint (`1.76m`), protected `maze.start` zone, pilasters, and any placed props/hazards; starting at the first full wall faces ahead (`(0, 2)` / `(2, 2)` / `(0, 3)` / `(2, 3)`), deterministic cracks, mortar repairs, dado paint remnants, or shallow spalls can appear cleanly along the corridor.

### C. Overhead Architecture, Utilities & Illumination (`y = 2.94m .. 3.60m` + Shaft)
1. **Shaft Opening Behind Player (over `(1, 1)`)**:
   - The `3.08m × 3.08m` elevator shaft opening punctures the `3.60m` ceiling slab directly above the start lift, bordered by broken steel angle-curb/fractured concrete & bent rebar (`appendStartSlabEdgeFraming`), rising `22.8m` up with faded concrete pour tiers (`shaft-depth-darkness-v2`), guide rails, cables, jammed counterweight (`y = 8.45m`), and practical warm/amber shaft service `PointLight`s (`start-lamp-lower` etc. inside the shaft).
2. **Ceiling Soffit, Girders & Ribs Ahead**:
   - Above the exit cell `(1, 2)` (even column `c = 2` if East, or even row `r = 2` if South): you walk directly **under the first primary `0.78m`-wide structural concrete girder (`beamBottomY = 3.04m`)**, framed between flanking corner pilasters!
   - Across odd row `r = 1` / odd cells, narrower `0.42m`-wide transverse concrete ribs (`ribBottomY = 3.38m`) divide the `3.60m` ceiling soffit (`0x26354b`) into recessed concrete sub-coffers (`±1.04m` offsets).
3. **Guaranteed First Working Ceiling Light Near Exit**:
   - `buildCeilingLights.js:858–872` explicitly sorts candidate odd cells by distance from `maze.start = (1, 1)` and forces the **closest valid odd corridor cell outside the start shaft cutout** (`forceWorking = true`) to receive a **`WORKING`** industrial fixture (`recessed_panel`, `cage_bulkhead`, or `fluorescent_batten`).
   - Because `(1, 1)` is blocked by the `±1.54m` shaft cutout, this guaranteed working fixture lands in `(1, 3)` (East exit) or `(3, 1)` (South exit) (`8.0m` center-to-center ahead of the lift center, i.e., **~6m directly down the corridor in view as the player steps off the ramp**!), casting cool-white pooled illumination (`0xc6dff5` / `0xcbe2f5`) and (on `High` quality) a downward shadow-casting cone (`SpotLight`, `OVERHEAD_SPOT_DISTANCE = 8.2m`).
4. **HVAC Ducts & Electrical Conduits (`minY >= 3.06m`)**:
   - Primary galvanized zinc-steel HVAC trunks run along clear corridor axes anchored to soffit via Unistrut hangers; branch takeoffs terminate in soffit grilles clearing beams/lights.
   - Dark steel cable trays and EMT conduits route along girders/soffit seams into junction boxes connected to ceiling light housings and vent motors.

### D. Gameplay Entities & Prop Safety Buffers Outside the Lift
Guaranteed clear sightline right off the ramp (`mazeGenerator.js`, `environmentalPropPlacement.js`, `hazardPlacement.js`, `hidingSpotPlacement.js`):
- **Hiding Spots**: Excluded from `(1, 1)` AND immediate cardinal neighbors `(1, 2)` & `(2, 1)`.
- **Environmental Props**: Strictly excluded from `(1, 1)` and **softly deprioritized** on immediate threshold neighbors `(1, 2)` / `(2, 1)` so the exit ramp feels unobstructed.
- **Hazards**: Excluded from `maze.start`, with safety reachability checks preventing Level 1 start entrapment (note Level 1 only spawns 2 hazard types × 2 instances = 4 total hazards across the entire `13×13` maze).
- **Enemies (`enemyPlacement.js`)**: Strictly excluded within **Manhattan distance `<= 2`**, **path distance `< 3`**, doorway exit cell, and **direct grid line-of-sight from `maze.start`** across unobstructed corridors!
