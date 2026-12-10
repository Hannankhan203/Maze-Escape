# Surface, Material, Texture & Shader Mapping

This specification traces every visible 3D surface inside THE ABYSS's environment to its exact geometry builder, `MeshStandardMaterial` properties, procedural `DataTexture` maps, UV mapping, vertex color attributes, and GLSL `onBeforeCompile` shader modifications.

---

## 1. Renderer, Tone Mapping, Color Spaces & Image-Based Lighting (`MazeSceneEngine.js`)

| Property | Exact Web Value / Configuration | Source Reference |
| --- | --- | --- |
| Three.js Version | `0.187.0` | `/package.json` (`^0.187.0`) |
| Output Color Space | `THREE.SRGBColorSpace` | `MazeSceneEngine.js:1512` |
| Tone Mapping | `THREE.ACESFilmicToneMapping` | `MazeSceneEngine.js:1513` |
| Exposure | `1.26` (`DEFAULT_ENGINE_CONFIG.toneMappingExposure`) | `MazeSceneEngine.js` |
| Shadow Map | `THREE.PCFShadowMap` (`enabled = !isSoftwareGl && qualityPreset !== 'performance'`) | `MazeSceneEngine.js:1516–1518` |
| Environment IBL | `PMREMGenerator.fromScene(new RoomEnvironment(), 0.04)`, `scene.environmentIntensity = 0.13` | `MazeSceneEngine.js:1261–1267` |
| Texture Filtering | `magFilter = LinearFilter`, `minFilter = LinearMipmapLinearFilter`, `generateMipmaps = true` | `mazeSurfaceTextures.js:184–186` |
| Texture Color Spaces | Albedo/diffuse/decal/atlas maps: `THREE.SRGBColorSpace`; Roughness & Bump maps: `THREE.NoColorSpace` | `mazeSurfaceTextures.js:181` |
| Max Anisotropy | Runtime clamped by `renderer.capabilities.getMaxAnisotropy()` and preset cap (`1 / 4 / 8`) | `mazeSurfaceTextures.js:2826–2858` |

---

## 2. Primary Architectural Concrete Surfaces

### 2.1 Ground / Floor (`maze-floor`)
- **Builder**: `buildOptimizedFloorGeometry` (`geometryOptimization.js`) + `applyFloorGeometrySurfaceDetails` (`mazeSurfaceTextures.js:2886`) inside `buildMazeMeshes.js:355–437`.
- **Dimensions**: Spans entire grid (`cols * 4m` × `rows * 4m`), `FLOOR_THICKNESS = 0.25m` (`y = -0.25m .. 0.0m`), subdivided `segX = cols * 2`, `segZ = rows * 2` (`2m × 2m` vertex lattice) with rectangular pit cutouts for `floorGrate` and `floorHatch` (note: **no** floor cutout at `maze.start`; the start lift steel pan sits cleanly over the floor at `y = 0..0.06m`).
- **UV Mapping**: Top/bottom faces `(vx + floorWidth/2) / 8.0`, `(vz + floorDepth/2) / 8.0` -> **1 full texture repeat per 2×2 maze cells (`8m × 8m`)** (`tileCells = 2`).
- **Vertex Colors (`color` attribute)**: Per-vertex wall-perimeter contact AO + macro FBM slab variation (`shade = clamp(1.0 - aoDrop + macroVar, 0.74, 1.07)` where orthogonal wall proximity within `0.08 * 4m = 0.32m` drops brightness up to `0.24`), plus subtle warm/cool micro shift (`±0.03`).
- **Material (`floorMat`)**:
  - `color: 0x1c283d`, `roughness: 0.96`, `metalness: 0.015`, `envMapIntensity: 0.48`, `bumpScale: 0.048`, `vertexColors: true`
  - Maps: `surfaceSet.floor.{map, roughnessMap, bumpMap}` (`512px` albedo / `256px` roughness & bump on `high`)
  - Shader Hook: `applyWorldSpaceConcreteShader(floorMat, { mode: 'floor', seed: worldSeed, qualityPreset })`
  - Shadows: `castShadow = false`, `receiveShadow = true`
- **Procedural Texture Details (`buildFloorTextures`)**: 4-octave macro FBM + mid/fine FBM + cellular pinholes (`airVoid`, `microVoid`, `silicaFleck`, `basaltFleck`) + power-trowel circular arcs + architectural slab score joints every `1 cell` (`0.5 UV`) and `0.5 cell` (`0.25 UV`). Roughness sits strictly matte in `0.84 .. 0.99`.

### 2.2 Maze Walls & Precast Coping Caps (`maze-walls`, `maze-wall-caps`)
- **Builder**: `buildMergedBoxesWithCulling` + `InstancedMesh` chunks via `buildChunkedInstancedLayerNode` (`buildMazeMeshes.js:478–620`).
- **Geometry**:
  - **Wall Body**: Box `4.0m × 2.86m × 4.0m` (`bodyHeight = WALL_HEIGHT - WALL_CAP_HEIGHT = 3.0 - 0.14 = 2.86m`), `cullFaces: FACE_BOT`, `tileUnits: 4.0` (`worldTileUVs: false`).
  - **Top Coping Cap**: Box `3.76m × 0.14m × 3.76m` (`0.94 * CELL_SIZE`), sitting on `y = 2.86m .. 3.00m`, `cullFaces: FACE_BOT`.
- **Instance Color (`instanceColor`)**:
  - Wall: `wallTone = 0.89 + hashA * 0.16`, subtle warm/cool `chromaShift = (hashB - 0.5) * 0.045`, set in `THREE.SRGBColorSpace` (`buildMazeMeshes.js:568–577`).
  - Cap: neutral `capTone = 0.9 + hashA * 0.14`.
- **Materials**:
  - `wallMat`: `color: 0x2f405b`, `roughness: 0.95`, `metalness: 0.015`, `envMapIntensity: 0.48`, `bumpScale: 0.056`, maps `surfaceSet.wall.{map, roughnessMap, bumpMap}`, shader `mode: 'wall'`, `castShadow: true`, `receiveShadow: true`.
  - `capMat`: `color: 0x485f82`, `roughness: 0.88`, `metalness: 0.03`, `envMapIntensity: 0.55`, `bumpScale: 0.032`, maps `surfaceSet.cap.{map, bumpMap}` (`256px` on `high`, no roughnessMap), shader `mode: 'cap'`, `castShadow: true`, `receiveShadow: true`.
- **Procedural Wall Texture (`buildWallTextures`)**: Horizontally periodic (`wrapS = RepeatWrapping`, `periodicY = false`), board-formed grain, 3 vertical lift tiers (`v < 0.34`, `0.34..0.72`, `> 0.72`), horizontal pour joints with drip lips, vertical panel seam every `2m` (`0.5 UV`), top-cap ambient occlusion gradient (`smoothstep(0.94, 1.0, v)`).

### 2.3 Ceiling Soffit, Structural Girders, Ribs, Pilasters & Buttresses (`buildMazeCeiling.js`)
- **Elevation Hierarchy (`MAZE_CEILING_CONFIG`)**:
  - Roof soffit deck underside: **`y = 3.60m`** (`slabThickness = 0.82m`, top at `4.42m`), overhanging `1.15m` beyond perimeter walls + `0.24m` parapet rim.
  - Perimeter spandrel drop-beam: `y = 2.94m .. 3.60m`.
  - Primary cast girders (`beamWidth = 0.78m`): **`y = 3.04m .. 3.60m`** running along every interior **even row/column wall centerline** (`r = 2, 4, ...` and `c = 2, 4, ...`).
  - Secondary transverse ribs (`ribWidth = 0.42m`): **`y = 3.38m .. 3.60m`** running along every **odd row** (`r = 1, 3, ...`).
  - Interior wall-engaged corner pilasters: located at exposed corners of **even-row/even-col `(r, c)` wall pillars**, consisting of plinth (`y = 0..0.22m`, `0.54m`), main shaft (`y = 0.22..2.79m`, `0.48m`), and flared corbel capital (`y = 2.79..3.05m`, `0.66m`) bridging walls into girders.
- **Materials & Colors (`MAZE_CEILING_PALETTE`)**:
  - `ceilingMat` (soffit + roof): `color: 0x26354b`, `roughness: 0.96`, `metalness: 0.02`, `envMapIntensity: 0.44`, `bumpScale: 0.052`, `vertexColors: true`, `side: THREE.FrontSide`, shader `mode: 'ceiling'`.
  - `beamMat` (girders/ribs/spandrels): `color: 0x2c3d56`, `roughness: 0.94`, `metalness: 0.025`, `envMapIntensity: 0.46`, `bumpScale: 0.05`, `vertexColors: true`, shader `mode: 'ceiling'`.
  - `pillarMat` (pilasters & exterior buttresses): `color: 0x334662`, `roughness: 0.94`, `metalness: 0.02`, `envMapIntensity: 0.45`, `bumpScale: 0.048`, `vertexColors: true`, shader `mode: 'ceiling'`.
  - All three share `surfaceSet.ceiling.{map, roughnessMap, bumpMap}` (`tileUnits: 8.0m` on deck/beams, `4.0m` on pilasters/details) and triplanar GLSL weathering `mode: 'ceiling'`.

---

## 3. World-Space Concrete `onBeforeCompile` Shader (`maze-concrete-world-v7:{mode}`)

Implemented in `mazeSurfaceTextures.js:889–1435`. Supports dynamic quality switching via uniforms without shader recompilation:
- Uniforms: `uWeatherSeed` (`[0..97)` from FNV-1a hash of `maze.seed ?? maze.id`) and `uConcreteDetail` (`0.0` performance, `0.5` balanced, `1.0` high).
- Vertex shader injects `vConcreteWorldPos` (`worldMatrix * instanceMatrix * transformed`) and `vConcreteWorldNormal`.
- Fragment shader modes:
  - `wall`: Uses wall tangent `along` and `vConcreteWorldPos.y`; adds poured concrete lift variation (`liftTier` at `1.04m` and `2.20m`), macro cool/warm shifts, sand grain, troweled repair patches (`step(0.76, ...)`), exposed aggregate spalls, faded dado wainscot paint (`1.02–1.12m`), shrinkage fissure cracks, floor-line moisture tide (`0.11–0.30m`), and (`high` only) micro-pores + vertical seepage streaks from `3.04m`, `2.20m`, and `1.04m`.
  - `floor`: Uses `vConcreteWorldPos.xz` + infers wall-junction mask from baked `vColor` AO (`wallEdgeMask = clamp((0.94 - min(vColor.r, vColor.g)) * 4.5, 0.0, 1.0)`); adds `4m` slab batch variation, repairs, chipped concrete, hairline/structural cracks, walkway boot/traffic polish vs scratches, faded floor coating near walls, and (`high` only) edge mineral/oil stains & micro-pores.
  - `ceiling`: Triplanar projection (`xz` for soffit underside, `zy`/`xy` for vertical beam/pilaster faces) grouped by `8m` pour bays (`0.125m⁻¹`); adds repair patches, aggregate pockets, shrinkage cracks, and (`high` only) dried seam seepage & micro-pores.
  - `cap`: Subtle soot/weather mottling & roughness delta across `xz`.
- Injects `concreteRoughDelta` into `#include <roughnessmap_fragment>` (clamped `0.74 .. 0.99`) and derivative world height `dFdx`/`dFdy(concreteWorldHeightDelta)` into `#include <normal_fragment_maps>` via `perturbNormalArb`.

---

## 4. Decal Atlas Layers & 3D Deterioration

| Mesh Layer | Texture Atlas & Variants | Material Properties | Placement Offset & Exclusion Rules |
| --- | --- | --- | --- |
| `maze-walls-imperfections` | 4×4 Atlas (16 archetypes: cracks, spalls, mortar patches, peeling dado paint, scrapes, bolt scars, rust bleed, efflorescence, hazard trim, utility IDs, honeycombs, crazing, scorch, coping seepage) | `wallDetailMaterial`: `bumpScale: 0.052`, `roughness: 1.0`, `metalness: 0.015`, `vertexColors: true`, `transparent: true`, `alphaTest: 0.02`, `depthWrite: false`, `polygonOffset (-1, -1)` | Wall face `+0.006m` (`CELL_SIZE/2 + 0.006`). 2-cell anti-neighbor repetition. |
| `maze-walls-graffiti` | 3×3 Atlas (9 stencil/directional/hash markings; non-repeating bag) | `graffitiMaterial`: `roughness: 0.95`, `metalness: 0.01`, `envMapIntensity: 0.32`, `alphaTest: 0.02`, `depthWrite: false`, `polygonOffset (-2, -2)` | Wall face `+0.014m` (`targetCount = clamp(round(cands * 0.032), 2, 12)`), strictly **excludes `maze.start` and `maze.exit` neighbor walls** (`buildSelectiveGraffitiMesh:3174–3187`). |
| `maze-floor-imperfections` | 4×4 Floor Atlas (16 floor archetypes: cracks, aggregate spalls, cement repairs, boot scuffs, drag gouges, oil stains, rust rings, water rings, safety lines, bay stencils, peeling paint, stars, crazing) | `floorDetailMaterial`: `bumpScale: 0.05`, `roughness: 1.0`, `metalness: 0.015`, `alphaTest: 0.02`, `depthWrite: false`, `polygonOffset (-1, -1)` | `y = 0.0045m`, excludes cutouts and **`maze.start` & `maze.exit` cells** (`buildFloorImperfectionMesh:3668–3687`). |
| `maze-ceiling-imperfections` | Subset of 4×4 Wall Atlas (`[0, 2, 3, 7, 9, 12, 13, 14]`, zero floor/drip marks) | Reuses `wallDetailMaterial` (`buildMazeCeiling.js:706`) | Soffit `y = 3.594m`, downward `-Y` normal, excludes shaft cutouts. |
| `maze-structural-deterioration` (`buildStructuralDeterioration.js`) | Pooled concrete (`surfaceSet.wall`), aggregate cavities (`propTexSet.debrisConcrete`), dark fractures (`0x0f1520`), rusted rebar (`0x452b20`, `propTexSet.rustyMetal`) | Spall concrete `0x2f405b` (wall) / `0x28384f` (ceiling) / `0x1f2d43` (floor); Cavity `0x182130` / `0x151e2c` / `0x101724`; `roughness: 0.95–0.98` | 3D spall rims (`≤ 0.042m` wall protrusion, `≤ 0.135m` floor reach), crevices, bent `TubeGeometry` rebar. Strictly excludes `maze.start`, `maze.exit`, elevator bulkheads, pilasters, props, hazards, hiding spots. |

---

## 5. Overhead Infrastructure, Elevators & Underground Backdrop

- **Ceiling Vents (`buildCeilingVents.js`)**: `getGalvanizedMetalTextureSet` (`256/128/64` Voronoi spangled zinc crystals, crimp seams, rust streaks). `ductSteel: 0x4b596a`, `hardwareIron: 0x252e3a`, `cavityVoid: 0x05070b`. `minY >= 3.06m`.
- **Ceiling Electrical (`buildCeilingElectrical.js`)**: Conduit `0x5d6d7e`, cable trays `0x344152`, dark hardware `0x202733`, copper wire `0x7c4328`, red/blue/yellow/black insulation; connects ceiling fixtures and vents to trunk runs.
- **Ceiling Lights (`buildCeilingLights.js`)**: Three industrial types (`recessed_panel`, `cage_bulkhead`, `fluorescent_batten`), states (`working`, `flickering`, `burned_out`), `housingMetal: 0x303945`, `pointLightColor: 0xc6dff5`, `spotLightColor: 0xd2e6f7`, `burnedOutGlass: 0x10151d`. Pooled diffuse `PointLight`s (`0/2/4`) + cached downward `SpotLight` (`0/0/1`, `OVERHEAD_SPOT_DISTANCE = 8.2m`).
- **Start & Exit Elevators (`buildElevators.js`)**: `ELEVATOR_DECK_TOP_Y = 0.06m`, `ELEVATOR_OUTER_BOUND = 1.84m`. Procedural `DataTexture` generators (`rustedDiamondPlate` `256/128/64`, `rustedSteel` `256/128/64`, `weatheredHazard` `128/64/64`). Uses `applyShaftDepthDarknessShader` on upper start-cab walls.
- **Vertical Elevator Shafts (`buildElevatorShafts.js`, `shaftDepthShader.js`)**: Above ceiling cutout (`3.08m × 3.08m` centered on `maze.start`/`maze.exit`). Start shaft (`topY = 22.8m`) features fractured slab-edge concrete framing, bent exposed rebar, T-section guide rails, jammed tilted counterweight (`y = 8.45m`), wire ropes, blind hoistway landings, and `start-lamp-*` practical service `PointLight`s (`y = 5.4..17.4m`). All shaft materials (except opaque `darkCrown` cap) attach `shaft-depth-darkness-v2` fading vertically between `fadeStartY = 5.6m` and `fadeEndStartY = 17.5m` down to `minVis = 0.014`.
- **Underground Backdrop & Plinth (`buildEnvironment.js`, `undergroundBackdrop.js`)**: `plinthColor: 0x0e1522` at `y = -0.46m`, `apron` at `y = -0.72m` (`0x0e1623`), peripheral concrete bunker retaining walls, exterior trusses, beacon towers, and fog-free cavern sky dome.

---

## 6. Lighting, Fog & Flashlight Rig Baseline

- **Fog (`buildEnvironment.js`)**: `THREE.FogExp2(0x0b111b, 0.0072)` when `volumetricFog = true`.
- **Ambient / Environment**: `AmbientLight(0x33445e, 0.26)`, `HemisphereLight(0x3b5170, 0x0f1521, 0.76)`, `DirectionalLight(0xcfe0f5, 0.56)` at `(24, 48, 32)`, Fill `DirectionalLight(0x4c6588, 0.28)` at `(-28, 34, -26)`, PMREM `RoomEnvironment` at intensity `0.13`.
- **Player Flashlight (`MazeSceneEngine.js:1151–1165, 1451–1508`)**:
  - `THREE.SpotLight(0xfff9e6, intensity, distance = 48, angle = Math.PI * 0.31, penumbra = 0.62, decay = 1.35)`
  - Intensity: `0` when off (`flashlightActive = false` at initial start), `ACTIVE_FLASHLIGHT_INTENSITY = 11.5` when switched on.
  - Shadow Settings: `autoUpdate = false` (cached, invalidated on movement/caster change), `mapSize = 1024×1024` (`high`) / `512×512` (`balanced`), `focus = 0.54`, `camera.near = 0.25`, `camera.far = 28`, `camera.fov = 60`, `bias = -0.0006`, `normalBias = 0.025`, `radius = 1.6`.
