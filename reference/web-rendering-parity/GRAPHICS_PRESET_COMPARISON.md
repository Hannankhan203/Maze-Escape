# Graphics Quality Presets — Complete Comparison Matrix

The web engine defines three normalized quality presets (`performance`, `balanced`, `high`) in `src/game/three/threeConfig.js` and `src/game/three/mazeSurfaceTextures.js`, plus automatic `isSoftwareGl` overrides in `MazeSceneEngine.js`. Live transitions are handled in-place via `updateGraphicsConfig()` without rebuilding maze geometry.

---

## 1. Core Preset Matrix (`performance` / `balanced` / `high`)

| System / Parameter | `performance` | `balanced` | `high` (Default) | Source Reference |
| --- | --- | --- | --- | --- |
| **Pixel Ratio Cap** | `1.0` | `1.5` | `2.0` | `threeConfig.js:713–732` |
| **Dust Particle Count** (`particlesEnabled = true`) | `36` | `72` | `110` | `threeConfig.js:713–732`, `buildEnvironment.js` |
| **Max Dynamic Enemy Lights** | `0` | `1` | `2` | `threeConfig.js:713–732` |
| **Renderer `shadowMap.enabled`** | `false` | `true` | `true` | `MazeSceneEngine.js:1516, 1790` |
| **Flashlight Shadow Map (`SpotLight`)** | Off (`castShadow = false`) | `512 × 512` (cached) | `1024 × 1024` (cached) | `MazeSceneEngine.js:1453–1460` |
| **Overhead `PointLight` Budget** (`buildCeilingLights.js`) | `0` | `2` | `4` | `buildCeilingLights.js:603–614` |
| **Overhead Shadow `SpotLight` Budget** (`buildCeilingLights.js`) | `0` | `0` (relies on PointLights + flashlight) | `1` (cached, hysteresis-locked nearest working fixture) | `buildCeilingLights.js:629–641` |
| **Shaft Practical `PointLight` Filtering** (`buildElevatorShafts.js`) | Only `priority <= 1` fixtures lit | All working/flickering shaft lamps active | All working/flickering shaft lamps active | `buildElevatorShafts.js:5167, 5201` |
| **Surface Albedo Textures (`floor`, `wall`, `ceiling`)** | `128 × 128` | `256 × 256` | `512 × 512` | `mazeSurfaceTextures.js:23–57` |
| **Surface Data Maps (`roughnessMap`, `bumpMap`)** | `64 × 64` | `128 × 128` | `256 × 256` | `mazeSurfaceTextures.js:23–57` |
| **Coping Cap Textures (`cap`)** | `64 × 64` | `128 × 128` | `256 × 256` | `mazeSurfaceTextures.js:23–57` |
| **Decal & Graffiti Atlas Albedo (`4×4` & `3×3`)** | `128 × 128` | `256 × 256` | `512 × 512` | `mazeSurfaceTextures.js:23–57` |
| **Decal Detail Atlas Data (`roughnessMap`, `bumpMap`)** | `64 × 64` | `128 × 128` | `256 × 256` | `mazeSurfaceTextures.js:23–57` |
| **Prop & Elevator Diamond-Plate Textures (`propSize`)** | `64 × 64` | `128 × 128` | `256 × 256` | `mazeSurfaceTextures.js:23–57`, `buildElevators.js`, `buildEnvironmentalProps.js` |
| **Galvanized HVAC Duct & Shaft Steel Maps (`ventSize`)** | `64 × 64` | `128 × 128` | `256 × 256` | `mazeSurfaceTextures.js:23–57`, `buildCeilingVents.js:121` |
| **Texture Max Anisotropy Cap** (`anisotropyCap`) | `1` | `min(maxAniso, 4)` | `maxAniso` (renderer max clamped `1..16`, `cap: 8`) | `mazeSurfaceTextures.js:33, 44, 55, 2837` |
| **GLSL Concrete Shader Detail Uniform (`uConcreteDetail`)** | `0.0` (skips all shader weathering) | `0.5` (batch variation, sand grain, repair patches, spalls, dado paint, hairline cracks, base damp) | `1.0` (full `balanced` + micro-pores, coarse grit, trowel sweep, vertical leak streaks, floor structural fractures & stains, ceiling seepage) | `mazeSurfaceTextures.js:841–845, 958–1351` |
| **3D Structural Deterioration Density (`QUALITY_DENSITY_SCALE`)** | `0.58` (reduced spall/crack site density) | `0.82` | `1.0` | `buildStructuralDeterioration.js:116–120` |
| **Shaft Weathering Sub-Layers (`minQuality`)** | Primary cracks & primary stains only | + `cracks-fine` enabled | + `cracks-fine` + `stains-fine` enabled | `buildElevatorShafts.js:4029, 4957–4968` |

---

## 2. Independent Graphics Toggles (`DEFAULT_GRAPHICS_SETTINGS`)

In addition to `qualityPreset`, `threeConfig.js:734–770` exposes four independent settings:

- `antialias` (default `true`): Controls `WebGLRenderer({ antialias })`; toggling live triggers `_recreateRenderer(effectiveAntialias)`.
- `volumetricFog` (default `true`): Enables/disables `THREE.FogExp2(0x0b111b, 0.0072)` in `buildEnvironment.js`.
- `particlesEnabled` (default `true`): Enables/disables floating dust `THREE.Points` (`0` vs `36 / 72 / 110`).
- `highContrast` (default `false`): Triggers `applyHighContrastToScene()` (`highContrastOutlines.js`), which adds readable outline shells and tunes emissive contrast (also scales down overhead light intensity by `0.72` during ceiling light stepping to preserve readability).

---

## 3. Software WebGL (`isSoftwareGl = true`) Runtime Overrides

When `MazeSceneEngine` detects a software/SwiftShader rasterizer (`isSoftwareGl === true`):
- `pixelRatioCap` locked to `1`
- `antialias` forced `false`
- `renderer.shadowMap.enabled` forced `false` (both flashlight `castShadow` and overhead `resolveOverheadShadowLightBudget` become `0`)
- `resolveOverheadPointLightBudget` forced to `0`
- `maxEnemyLights` forced to `0`
- `syncElevatorShaftsLighting` uses `perfCap = true` (lights only `priority <= 1` shaft fixtures)
- Adaptive frame pacing used instead of unconstrained `requestAnimationFrame`.
