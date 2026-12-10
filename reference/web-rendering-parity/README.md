# THE ABYSS — Original Web Environment Rendering Reference Package

This directory is an unmodified, source-to-source extraction of the **THE ABYSS** original React + Vite + Three.js (`0.187.0`) 3D environment rendering pipeline. It serves as the authoritative visual and technical reference for reproducing the dark underground concrete facility aesthetic in the separate Android application, anchored specifically around the **Level 1 starting corridor immediately after exiting the start lift**.

> **Strict Package Rules**
> - All `.js` source files inside `reference/web-rendering-parity/src/` are **complete, byte-for-byte identical copies** of the originals in `/src/`.
> - Relative directory structure under `src/` is preserved verbatim so import paths remain readable and traceable.
> - Zero existing web project files outside `reference/web-rendering-parity/` were modified or deleted.
> - Unrelated gameplay systems, combat/AI, Firebase, saves, UI, and audio synthesis were intentionally excluded (see `EXCLUDED_DEPENDENCIES.md`).

---

## Package Contents & Navigation

| Document | Purpose |
| --- | --- |
| `README.md` | High-level rendering architecture, module dependency flow, lighting/renderer baseline, and runtime sync lifecycle. |
| `SOURCE_MANIFEST.md` | Complete file-by-file inventory with exact original project paths, line counts, complete/excerpt status, and roles. |
| `SURFACE_MATERIAL_MAPPING.md` | Surface-by-surface breakdown of textures, procedural maps, PBR scalars, UV tiling, vertex colors, decals, and GLSL `onBeforeCompile` shaders. |
| `LEVEL1_LIFT_EXIT_BREAKDOWN.md` | End-to-end trace of Level 1 maze generation (`13×13`, `start = (1,1)`), lift spawn yaw, exit ramp trajectory, overhead architecture, and first-corridor lighting. |
| `GRAPHICS_PRESET_COMPARISON.md` | Exact `performance` vs `balanced` vs `high` matrix across textures, shaders, shadow maps, lighting budgets, particles, and software-GL fallbacks. |
| `EXCLUDED_DEPENDENCIES.md` | Inventory of imported gameplay/audio/UI/backend modules intentionally excluded from this package and why. |

---

## Core Rendering Architecture Overview

The web 3D environment is built around a **zero-external-image, 100% procedural WebGL pipeline** orchestrated by `MazeSceneEngine.js`:

1. **WebGL Renderer & Color/Tone Pipeline (`MazeSceneEngine.js`)**:
   - `THREE.WebGLRenderer({ antialias, powerPreference })`
   - `outputColorSpace = THREE.SRGBColorSpace`
   - `toneMapping = THREE.ACESFilmicToneMapping`
   - `toneMappingExposure = 1.26`
   - `shadowMap.enabled = !isSoftwareGl && qualityPreset !== 'performance'`
   - `shadowMap.type = THREE.PCFShadowMap`
   - IBL: `PMREMGenerator` + `three/addons/environments/RoomEnvironment.js`, `scene.environmentIntensity = 0.13`
   - Camera: `PerspectiveCamera(fov = 65, aspect, near = 0.1, far = 400)` with aspect-aware FOV adaptation (`resolveAspectAwareVerticalFov` in `threeConfig.js`).

2. **Atmosphere, Fog & Base Illumination (`buildEnvironment.js`)**:
   - Background & Fog: `backgroundColor = 0x0b111b`, `THREE.FogExp2(0x0b111b, 0.0072)` (`fogEnabled` governed by `volumetricFog`).
   - Global Lights (dark subterranean baseline that preserves shadow contrast):
     - `AmbientLight(0x33445e, 0.26)`
     - `HemisphereLight(0x3b5170, 0x0f1521, 0.76)`
     - `DirectionalLight(0xcfe0f5, 0.56)` at `(24, 48, 32)` (`castShadow = false`)
     - Fill `DirectionalLight(0x4c6588, 0.28)` at `(-28, 34, -26)`
   - Exterior Ground & Subterranean Cavern Backdrop (`undergroundBackdrop.js` + `createOuterPlinth`):
     - `maze-env-sky-dome`: inverted vertex-colored sphere (`BackSide`, `fog: false`) blending `#0b111b` horizon -> `#101a2a`/`#152439` mid-vault -> `#04070d` zenith.
     - `maze-env-plinth` (`y = -0.26 - 0.2 = -0.46m`) + `maze-env-apron` (`y = -0.72m`) + perimeter retaining walls, trusses, silhouettes, and distant service towers.
     - Dust particles: `THREE.Points` (`particleCount`: `36 / 72 / 110`, `size: 0.11`, `opacity: 0.28`).

3. **Architectural Surfaces & World-Space Weathering (`buildMazeMeshes.js`, `mazeSurfaceTextures.js`, `buildMazeCeiling.js`)**:
   - **Scale**: `CELL_SIZE = 4m`, `WALL_HEIGHT = 3m` (`worldCoords.js`). Walls = `2.86m` body + `0.14m` inset precast coping bevel (`3.76m × 0.14m × 3.76m`); ceiling soffit sits at **`y = 3.60m`**, with reinforced concrete girders down to **`y = 3.04m`** and ribs down to **`y = 3.38m`**, supported by corner pilasters (`0.48m` shafts + `0.54m` plinths + `0.66m` flared capitals).
   - **Procedural Substrate Maps (`mazeSurfaceTextures.js`)**: `THREE.DataTexture` RGBA maps for `floor`, `wall`, `cap`, and `ceiling` (`512px` albedo sRGB + `256px` roughness/bump linear on `high`, mipmapped with `LinearMipmapLinearFilter` and anisotropy up to `8` on `high` / renderer max).
   - **Non-Repeating World-Space Concrete Shader (`applyWorldSpaceConcreteShader`)**: `onBeforeCompile` (`maze-concrete-world-v7:{mode}`) adds world-coordinate-locked (`vConcreteWorldPos` / `vConcreteWorldNormal`) batch shifts, aggregate spalls, cracks, dampness streaks, dado paint remnants, roughness deltas, and `dFdx`/`dFdy` `perturbNormalArb` relief on `high`/`balanced`.
   - **Texture-Atlas Decal Layers**: Merged `BufferGeometry` layers for floor (`y = 0.0045m`, 4×4 16-variant atlas), walls (`+0.006m`, 4×4 16-variant atlas), ceiling (`-Y`, reuses wall detail atlas), and facility graffiti (`+0.014m`, 3×3 9-variant atlas).

4. **Structural Deterioration, Overhead Utilities & Elevator Shafts**:
   - **3D Structural Deterioration (`buildStructuralDeterioration.js`)**: Layered 3D spalled rims, darkened recessed concrete aggregate cavities, fracture crevices, and bent `TubeGeometry` rusted rebar on walls, floors, ceiling soffits, beams, and ribs — strictly excluded from props, hazards, hiding spots, wall pilasters, and `maze.start`/`maze.exit`.
   - **Overhead Infrastructure (`buildCeilingVents.js`, `buildCeilingElectrical.js`, `buildCeilingLights.js`)**: Galvanized HVAC trunking + branch takeoffs + grilles (`CEILING_VENT_CLEARANCE_MIN_Y = 3.06m`), EMT conduit runs + cable trays + junction boxes + exposed wires, and recessed/caged/fluorescent light fixtures (`working`, `flickering`, `burned_out`) driving pooled `PointLight` bounce fills (`0/2/4`) and a hysteresis-cached downward `SpotLight` shadow pass (`0/0/1`).
   - **Start & Extraction Elevators + Deep Vertical Shafts (`buildElevators.js`, `buildElevatorShafts.js`, `shaftDepthShader.js`)**: Detailed broken freight lift at `maze.start` (`ELEVATOR_DECK_TOP_Y = 0.06m`, ramp out to `±1.84m`) beneath an `~22.8m` damaged vertical shaft shaded by `applyShaftDepthDarknessShader` (`shaft-depth-darkness-v2`), plus practical shaft service point lights.

5. **Player Flashlight & Shadow Cache (`MazeSceneEngine.js`)**:
   - `THREE.SpotLight(0xfff9e6, intensity = 0 -> 11.5, distance = 48, angle = Math.PI * 0.31, penumbra = 0.62, decay = 1.35)`.
   - Static-geometry shadow cache (`autoUpdate = false`, only invalidated when light/target moves > thresholds or nearby dynamic casters move).

---

## Module Dependency Hierarchy (Extracted Core)

```text
MazeSceneEngine.js
├── threeConfig.js                      (FOV adaptation, graphics quality presets)
├── sharedResources.js                  (shared pools & anisotropy sync registry)
├── highContrastOutlines.js             (accessibility edge/emissive overlays)
├── buildEnvironment.js                 (fog, global lights, dust, plinth, scene env)
│   └── undergroundBackdrop.js          (sky dome, apron, retaining walls, trusses)
├── ElevatorExitSequence.js             (spawn elevator descent & ramp step-off trajectory)
│   └── Engine: spawnSequenceStages.js
└── buildMazeMeshes.js                  (root architectural assembly)
    ├── spatialChunking.js              (spatial chunk grid; 13x13 Level 1 is unchunked 1x1)
    ├── geometryOptimization.js         (face-culled merged boxes, cutout floor/slab builder)
    ├── mazeSurfaceTextures.js          (procedural concrete maps, 4x4 & 3x3 atlases, GLSL shader)
    ├── buildElevators.js               (broken start lift, extraction lift, floor height queries)
    │   └── shaftDepthShader.js         (vertical depth fade onBeforeCompile hook)
    ├── buildMazeCeiling.js             (soffit slab, girders, ribs, pilasters, buttresses)
    │   ├── buildCeilingVents.js        (galvanized zinc textures, HVAC ducts, grilles)
    │   ├── buildCeilingLights.js       (fixtures, diffusers, PointLight/SpotLight pools)
    │   └── buildCeilingElectrical.js   (EMT conduits, cable trays, junction boxes, wires)
    ├── buildElevatorShafts.js          (22.8m start & extraction shafts, guide rails, service lights)
    ├── buildEnvironmentalProps.js      (prop textures reused by spall/rebar + corridor props)
    └── buildStructuralDeterioration.js (3D concrete spalls, cracks, exposed rebar)
```
