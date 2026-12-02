import * as THREE from 'three'
import { gridToWorld } from '../world/worldCoords.js'
import {
  getDebrisPileFootprintSpec,
  getElectricalPanelFootprintSpec,
  placeEnvironmentalProps,
  PROP_TYPES,
} from '../generation/environmentalPropPlacement.js'
import { mergeIndexedGeometries } from './geometryOptimization.js'
import {
  TEXTURE_QUALITY_PRESETS,
  getMazeSurfaceTextureSet,
  resolveTextureQualityPreset,
} from './mazeSurfaceTextures.js'
import {
  markSharedResource,
  registerSharedPoolClearer,
  registerTextureAnisotropySyncer,
} from './sharedResources.js'
import { createMazeChunkLayout } from './spatialChunking.js'

const propTexturePool = new Map()
const propMaterialPool = new Map()
const propGeometryPool = new Map()
const propPrototypeCache = new Map()

/**
 * Calibrated abandoned-facility PBR palette & material parameters.
 * Albedo values stay subdued to harmonize with the dark slate vault
 * (`0x1c283d` floor / `0x2f405b` walls) and react naturally to the flashlight.
 */
export const PROP_MATERIAL_PALETTE = {
  rustyMetal: {
    color: 0x3b2820, // Dark oxidized matte iron-oxide
    roughness: 0.95,
    metalness: 0.14,
    envMapIntensity: 0.22,
    bumpScale: 0.032,
  },
  darkSteel: {
    color: 0x262f3b, // Aged, dusty structural steel
    roughness: 0.89,
    metalness: 0.32,
    envMapIntensity: 0.28,
    bumpScale: 0.022,
  },
  weatheredWood: {
    color: 0x45352a, // Dark damp-stained timber
    roughness: 0.94,
    metalness: 0.02,
    envMapIntensity: 0.22,
    bumpScale: 0.036,
  },
  cabinetGreen: {
    color: 0x2a3731, // Faded, dusty institutional olive-grey
    roughness: 0.91,
    metalness: 0.12,
    envMapIntensity: 0.25,
    bumpScale: 0.024,
  },
  lockerBlue: {
    color: 0x222d3a, // Muted, desaturated cold slate
    roughness: 0.91,
    metalness: 0.15,
    envMapIntensity: 0.25,
    bumpScale: 0.024,
  },
  warningYellow: {
    color: 0x56462b, // Heavily faded industrial ochre (never bright gold/yellow)
    roughness: 0.92,
    metalness: 0.1,
    envMapIntensity: 0.24,
    bumpScale: 0.028,
  },
  paperWhite: {
    color: 0x777060, // Dirty, yellowed, moisture-stained file paper
    roughness: 0.96,
    metalness: 0.0,
    envMapIntensity: 0.18,
    bumpScale: 0.015,
  },
  debrisConcrete: {
    color: 0x2b394e, // Dark rubble consistent with maze walls/floors
    roughness: 0.95,
    metalness: 0.02,
    envMapIntensity: 0.34,
    bumpScale: 0.048,
  },
  cableBlack: {
    color: 0x1a1f27, // Matte aged dark rubber cable
    roughness: 0.9,
    metalness: 0.04,
    envMapIntensity: 0.22,
    bumpScale: 0.02,
  },
}

function clamp(v, min, max) {
  return v < min ? min : v > max ? max : v
}

function lerp(a, b, t) {
  return a + (b - a) * t
}

function smoothstep(edge0, edge1, x) {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1)
  return t * t * (3 - 2 * t)
}

function hash2i(ix, iy, seed = 6131) {
  let h = (ix * 374761393 + iy * 668265263 + seed * 1442695041) | 0
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  h = h ^ (h >>> 16)
  return (h >>> 0) / 4294967295
}

function samplePeriodicNoise(u, v, periodX, periodY, seed) {
  const uWrap = u >= 0 && u < 1 ? u : ((u % 1) + 1) % 1
  const vWrap = v >= 0 && v < 1 ? v : ((v % 1) + 1) % 1
  const fx = uWrap * periodX
  const fy = vWrap * periodY
  const x0 = Math.floor(fx)
  const y0 = Math.floor(fy)
  const tx = fx - x0
  const ty = fy - y0
  const sx = tx * tx * (3 - 2 * tx)
  const sy = ty * ty * (3 - 2 * ty)

  const ix0 = x0 < periodX ? x0 : x0 % periodX
  const ix1 = ix0 + 1 < periodX ? ix0 + 1 : 0
  const iy0 = y0 < periodY ? y0 : y0 % periodY
  const iy1 = iy0 + 1 < periodY ? iy0 + 1 : 0

  const n00 = hash2i(ix0, iy0, seed)
  const n10 = hash2i(ix1, iy0, seed)
  const n01 = hash2i(ix0, iy1, seed)
  const n11 = hash2i(ix1, iy1, seed)
  return lerp(lerp(n00, n10, sx), lerp(n01, n11, sx), sy)
}

function samplePeriodicFbm(u, v, basePeriod, octaves, seed, periodYScale = 1) {
  let sum = 0
  let amp = 0.5
  let norm = 0
  let freq = basePeriod
  for (let o = 0; o < octaves; o += 1) {
    const py = Math.max(1, Math.round(freq * periodYScale))
    sum += amp * samplePeriodicNoise(u, v, freq, py, seed + o * 89)
    norm += amp
    amp *= 0.5
    freq *= 2
  }
  return norm > 0 ? sum / norm : 0.5
}

function createPropDataTexture(bytes, size, colorSpace, presetSpec = TEXTURE_QUALITY_PRESETS.high) {
  const tex = new THREE.DataTexture(bytes, size, size, THREE.RGBAFormat)
  tex.colorSpace = colorSpace
  tex.wrapS = THREE.RepeatWrapping
  tex.wrapT = THREE.RepeatWrapping
  tex.magFilter = THREE.LinearFilter
  tex.minFilter = THREE.LinearMipmapLinearFilter
  tex.generateMipmaps = true
  tex.anisotropy = presetSpec.anisotropyCap
  tex.userData.qualityPreset = presetSpec.id
  tex.needsUpdate = true
  return markSharedResource(tex)
}

function writeRgbTexel(buf, offset, r, g, b) {
  buf[offset] = Math.round(clamp(r, 0.04, 0.98) * 255)
  buf[offset + 1] = Math.round(clamp(g, 0.04, 0.98) * 255)
  buf[offset + 2] = Math.round(clamp(b, 0.04, 0.98) * 255)
  buf[offset + 3] = 255
}

function writeScalarTexel(buf, offset, val) {
  const byte = Math.round(clamp(val, 0.04, 0.99) * 255)
  buf[offset] = byte
  buf[offset + 1] = byte
  buf[offset + 2] = byte
  buf[offset + 3] = 255
}

/**
 * Builds 5 lightweight preset-scaled (256/128/64) seamless procedural texture trios
 * (albedo, roughness, bump) shared across prop materials. Concrete debris reuses
 * the architectural wall concrete maps.
 */
function buildProceduralPropTextures(presetSpec = TEXTURE_QUALITY_PRESETS.high) {
  const size = presetSpec.propSize
  const plankSeamBand = Math.max(0.028, 1.8 / size)
  const creaseBand = Math.max(0.02, 1.3 / size)
  const pxCount = size * size

  const allocTrio = () => ({
    albedo: new Uint8Array(pxCount * 4),
    rough: new Uint8Array(pxCount * 4),
    bump: new Uint8Array(pxCount * 4),
  })

  const rustSet = allocTrio()
  const steelSet = allocTrio()
  const paintSet = allocTrio()
  const woodSet = allocTrio()
  const paperSet = allocTrio()

  for (let py = 0; py < size; py += 1) {
    const v = py / size
    for (let px = 0; px < size; px += 1) {
      const u = px / size
      const off = (py * size + px) * 4
      const micro = hash2i(px, py, 9101) - 0.5

      // 1. Oxidized rusty metal: rust mottling, flaky pitting, dust & scratches
      {
        const mottle = samplePeriodicFbm(u, v, 4, 3, 1201)
        const scalePatch = samplePeriodicFbm(u + 0.17, v + 0.31, 8, 3, 1259)
        const pit = smoothstep(0.68, 0.92, scalePatch)
        const scratch = smoothstep(
          0.83,
          0.95,
          samplePeriodicNoise(u * 1.4 + v * 0.45, v * 0.25, 22, 22, 1297)
        )
        const dust = smoothstep(0.52, 0.86, mottle) * 0.36

        let lum = 0.85 + (mottle - 0.5) * 0.2 - pit * 0.14 + scratch * 0.07 + micro * 0.04
        lum = lerp(lum, 0.78, dust)
        const r = lum * (1.03 + pit * 0.05)
        const g = lum * (0.98 - pit * 0.04)
        const b = lum * (0.93 - pit * 0.08)
        writeRgbTexel(rustSet.albedo, off, r, g, b)

        const roughVal = clamp(0.92 + mottle * 0.05 + pit * 0.04 - scratch * 0.06 + micro * 0.02, 0.86, 0.99)
        const bumpVal = clamp(0.54 - pit * 0.32 - scratch * 0.12 + (mottle - 0.5) * 0.1 + micro * 0.06, 0.08, 0.92)
        writeScalarTexel(rustSet.rough, off, roughVal)
        writeScalarTexel(rustSet.bump, off, bumpVal)
      }

      // 2. Aged dusty steel & matte rubber cable: brushed grain, dust mottling, fine scuffs
      {
        const dustFbm = samplePeriodicFbm(u, v, 3, 3, 2111)
        const grain = (samplePeriodicNoise(u * 0.5, v * 5.0, 16, 16, 2143) - 0.5) * 0.05
        const scratch = smoothstep(
          0.84,
          0.96,
          samplePeriodicNoise(u * 1.2 - v * 0.3, v * 0.3, 24, 24, 2179)
        )
        const smudge = smoothstep(0.5, 0.85, dustFbm)

        const lum = 0.86 + grain + (dustFbm - 0.5) * 0.14 + scratch * 0.07 - smudge * 0.05 + micro * 0.03
        writeRgbTexel(steelSet.albedo, off, lum * 0.98, lum * 0.99, lum * 1.02)

        const roughVal = clamp(0.91 + smudge * 0.06 - scratch * 0.06 + micro * 0.02, 0.85, 0.99)
        const bumpVal = clamp(0.5 + grain * 0.8 - scratch * 0.14 + (dustFbm - 0.5) * 0.08 + micro * 0.04, 0.15, 0.85)
        writeScalarTexel(steelSet.rough, off, roughVal)
        writeScalarTexel(steelSet.bump, off, bumpVal)
      }

      // 3. Uneven aged institutional paint: faded chalking, grime streaks, chipped oxide specks
      {
        const chalkFbm = samplePeriodicFbm(u, v, 4, 3, 3109)
        const streak = samplePeriodicFbm(u, v * 0.35, 8, 2, 3163)
        const chipMask = smoothstep(0.76, 0.92, samplePeriodicFbm(u + 0.29, v + 0.13, 7, 3, 3203))
        const grime = smoothstep(0.55, 0.88, streak) * 0.32

        const lum = 0.87 + (chalkFbm - 0.5) * 0.16 - grime * 0.14 - chipMask * 0.18 + micro * 0.03
        const r = lerp(lum, lum * 0.94, chipMask * 0.4)
        const g = lerp(lum, lum * 0.86, chipMask * 0.55)
        const b = lerp(lum, lum * 0.78, chipMask * 0.65)
        writeRgbTexel(paintSet.albedo, off, r, g, b)

        const roughVal = clamp(0.91 + chalkFbm * 0.05 + chipMask * 0.05 + micro * 0.02, 0.86, 0.99)
        const bumpVal = clamp(0.54 - chipMask * 0.28 + (chalkFbm - 0.5) * 0.1 + micro * 0.04, 0.12, 0.88)
        writeScalarTexel(paintSet.rough, off, roughVal)
        writeScalarTexel(paintSet.bump, off, bumpVal)
      }

      // 4. Weathered water-stained wood: longitudinal fiber grain, plank seams, damp blotches
      {
        const fiberWarp = samplePeriodicFbm(u, v, 3, 2, 4111) * 0.12
        const grainWave = Math.sin((u * 14 + fiberWarp * 8) * Math.PI * 2) * 0.5 + 0.5
        const fineFiber = samplePeriodicNoise(u * 4.0, v * 0.35, 24, 12, 4153)
        const plankSeam = 1 - smoothstep(0.0, plankSeamBand, Math.min((u * 3) % 1, 1 - ((u * 3) % 1)))
        const waterStain = smoothstep(0.56, 0.84, samplePeriodicFbm(u + 0.33, v + 0.41, 3, 3, 4199))

        let lum = 0.84 + (grainWave - 0.5) * 0.12 + (fineFiber - 0.5) * 0.12 - plankSeam * 0.22 + micro * 0.03
        lum = lerp(lum, lum * 0.72, waterStain * 0.58)
        writeRgbTexel(woodSet.albedo, off, lum * 1.02, lum * 0.97, lum * 0.91)

        const roughVal = clamp(0.92 + waterStain * 0.05 + plankSeam * 0.04 + micro * 0.02, 0.88, 0.99)
        const bumpVal = clamp(0.52 + (grainWave - 0.5) * 0.16 + (fineFiber - 0.5) * 0.12 - plankSeam * 0.32 + micro * 0.04, 0.1, 0.9)
        writeScalarTexel(woodSet.rough, off, roughVal)
        writeScalarTexel(woodSet.bump, off, bumpVal)
      }

      // 5. Dirty moisture-stained paper: fiber mottling, damp tide rings, crease/soot smudges
      {
        const pulp = samplePeriodicFbm(u, v, 5, 3, 5107)
        const ringNoise = samplePeriodicFbm(u + 0.11, v + 0.23, 3, 3, 5147)
        const tideRing = Math.exp(-Math.pow((ringNoise - 0.62) / 0.06, 2))
        const soot = smoothstep(0.58, 0.88, samplePeriodicFbm(u + 0.47, v + 0.09, 4, 2, 5189))
        const crease = 1 - smoothstep(0.0, creaseBand, Math.abs(((u + v * 0.6) % 1) - 0.5))

        const lum = 0.86 + (pulp - 0.5) * 0.12 - tideRing * 0.16 - soot * 0.18 - crease * 0.08 + micro * 0.025
        writeRgbTexel(
          paperSet.albedo,
          off,
          lum * (1.03 - soot * 0.04),
          lum * (0.99 - tideRing * 0.05),
          lum * (0.9 - tideRing * 0.09)
        )

        const roughVal = clamp(0.95 + pulp * 0.03 + soot * 0.02, 0.92, 0.99)
        const bumpVal = clamp(0.5 + (pulp - 0.5) * 0.1 - crease * 0.18 + micro * 0.03, 0.2, 0.8)
        writeScalarTexel(paperSet.rough, off, roughVal)
        writeScalarTexel(paperSet.bump, off, bumpVal)
      }
    }
  }

  const preset = presetSpec.id
  const finalizeSet = (key, trio) => {
    const bundle = {
      map: createPropDataTexture(trio.albedo, size, THREE.SRGBColorSpace, presetSpec),
      roughnessMap: createPropDataTexture(trio.rough, size, THREE.NoColorSpace, presetSpec),
      bumpMap: createPropDataTexture(trio.bump, size, THREE.NoColorSpace, presetSpec),
    }
    propTexturePool.set(`${preset}:${key}`, bundle)
    return bundle
  }

  return {
    rustMetal: finalizeSet('tex:rustMetal', rustSet),
    steelGrime: finalizeSet('tex:steelGrime', steelSet),
    agedPaint: finalizeSet('tex:agedPaint', paintSet),
    weatheredWood: finalizeSet('tex:weatheredWood', woodSet),
    stainedPaper: finalizeSet('tex:stainedPaper', paperSet),
  }
}

export function getEnvironmentalPropTextureSet(options = {}) {
  const preset = resolveTextureQualityPreset(options?.qualityPreset)
  const presetSpec = TEXTURE_QUALITY_PRESETS[preset]
  if (!propTexturePool.has(`${preset}:tex:rustMetal`)) {
    return buildProceduralPropTextures(presetSpec)
  }
  return {
    rustMetal: propTexturePool.get(`${preset}:tex:rustMetal`),
    steelGrime: propTexturePool.get(`${preset}:tex:steelGrime`),
    agedPaint: propTexturePool.get(`${preset}:tex:agedPaint`),
    weatheredWood: propTexturePool.get(`${preset}:tex:weatheredWood`),
    stainedPaper: propTexturePool.get(`${preset}:tex:stainedPaper`),
  }
}

function getPooledPropMaterial(key, spec, textures) {
  let mat = propMaterialPool.get(key)
  if (!mat) {
    mat = markSharedResource(
      new THREE.MeshStandardMaterial({
        color: spec.color,
        map: textures.map,
        roughnessMap: textures.roughnessMap,
        bumpMap: textures.bumpMap,
        bumpScale: spec.bumpScale,
        roughness: spec.roughness,
        metalness: spec.metalness,
        envMapIntensity: spec.envMapIntensity,
        ...(spec.vertexColors ? { vertexColors: true } : null),
      })
    )
    propMaterialPool.set(key, mat)
  }
  return mat
}

/**
 * Returns a shared, pooled BufferGeometry for prop silhouettes so instances reuse
 * geometries across props and maze resets without disposal leaks.
 */
function getPooledPropGeometry(key, factory) {
  let geo = propGeometryPool.get(key)
  if (!geo) {
    geo = markSharedResource(factory())
    geo.computeBoundingBox()
    geo.computeBoundingSphere()
    propGeometryPool.set(key, geo)
  }
  return geo
}

/**
 * Returns the shared, calibrated MeshStandardMaterial dictionary for all environmental props.
 * Materials and textures are lazily pooled per quality preset and marked as shared resources so
 * `disposeMazeGroup()` never invalidates them between maze resets or retries.
 */
export function getEnvironmentalPropMaterials(options = {}) {
  const preset = resolveTextureQualityPreset(options?.qualityPreset)
  const texSet = getEnvironmentalPropTextureSet({ qualityPreset: preset })
  const archSurfaceSet = getMazeSurfaceTextureSet({ qualityPreset: preset })

  const debrisMat = getPooledPropMaterial(
    `${preset}:mat:debrisConcrete`,
    PROP_MATERIAL_PALETTE.debrisConcrete,
    archSurfaceSet.wall
  )
  if (
    debrisMat.map !== archSurfaceSet.wall.map ||
    debrisMat.roughnessMap !== archSurfaceSet.wall.roughnessMap ||
    debrisMat.bumpMap !== archSurfaceSet.wall.bumpMap
  ) {
    debrisMat.map = archSurfaceSet.wall.map
    debrisMat.roughnessMap = archSurfaceSet.wall.roughnessMap
    debrisMat.bumpMap = archSurfaceSet.wall.bumpMap
    debrisMat.needsUpdate = true
  }

  const debrisMasonryMat = getPooledPropMaterial(
    `${preset}:mat:debrisMasonry`,
    {
      ...PROP_MATERIAL_PALETTE.debrisConcrete,
      color: 0xffffff,
      vertexColors: true,
    },
    archSurfaceSet.wall
  )
  if (
    debrisMasonryMat.map !== archSurfaceSet.wall.map ||
    debrisMasonryMat.roughnessMap !== archSurfaceSet.wall.roughnessMap ||
    debrisMasonryMat.bumpMap !== archSurfaceSet.wall.bumpMap
  ) {
    debrisMasonryMat.map = archSurfaceSet.wall.map
    debrisMasonryMat.roughnessMap = archSurfaceSet.wall.roughnessMap
    debrisMasonryMat.bumpMap = archSurfaceSet.wall.bumpMap
    debrisMasonryMat.needsUpdate = true
  }

  return {
    rustyMetal: getPooledPropMaterial(`${preset}:mat:rustyMetal`, PROP_MATERIAL_PALETTE.rustyMetal, texSet.rustMetal),
    darkSteel: getPooledPropMaterial(`${preset}:mat:darkSteel`, PROP_MATERIAL_PALETTE.darkSteel, texSet.steelGrime),
    weatheredWood: getPooledPropMaterial(`${preset}:mat:weatheredWood`, PROP_MATERIAL_PALETTE.weatheredWood, texSet.weatheredWood),
    crateWood: getPooledPropMaterial(
      `${preset}:mat:crateWood`,
      {
        ...PROP_MATERIAL_PALETTE.weatheredWood,
        color: 0xffffff,
        vertexColors: true,
      },
      texSet.weatheredWood
    ),
    deskWood: getPooledPropMaterial(
      `${preset}:mat:deskWood`,
      { ...PROP_MATERIAL_PALETTE.weatheredWood, vertexColors: true },
      texSet.weatheredWood
    ),
    chairWood: getPooledPropMaterial(
      `${preset}:mat:chairWood`,
      { ...PROP_MATERIAL_PALETTE.weatheredWood, vertexColors: true },
      texSet.weatheredWood
    ),
    cabinetGreen: getPooledPropMaterial(`${preset}:mat:cabinetGreen`, PROP_MATERIAL_PALETTE.cabinetGreen, texSet.agedPaint),
    cabinetPaint: getPooledPropMaterial(
      `${preset}:mat:cabinetPaint`,
      { ...PROP_MATERIAL_PALETTE.cabinetGreen, vertexColors: true },
      texSet.agedPaint
    ),
    lockerBlue: getPooledPropMaterial(`${preset}:mat:lockerBlue`, PROP_MATERIAL_PALETTE.lockerBlue, texSet.agedPaint),
    lockerPaint: getPooledPropMaterial(
      `${preset}:mat:lockerPaint`,
      { ...PROP_MATERIAL_PALETTE.lockerBlue, vertexColors: true },
      texSet.agedPaint
    ),
    shelfSteel: getPooledPropMaterial(
      `${preset}:mat:shelfSteel`,
      { ...PROP_MATERIAL_PALETTE.darkSteel, vertexColors: true },
      texSet.steelGrime
    ),
    barrelPaint: getPooledPropMaterial(
      `${preset}:mat:barrelPaint`,
      {
        color: 0xffffff,
        roughness: 0.89,
        metalness: 0.22,
        envMapIntensity: 0.28,
        bumpScale: 0.026,
        vertexColors: true,
      },
      texSet.agedPaint
    ),
    barrelSludge: getPooledPropMaterial(
      `${preset}:mat:barrelSludge`,
      {
        color: 0x171513,
        roughness: 0.44,
        metalness: 0.05,
        envMapIntensity: 0.3,
        bumpScale: 0.012,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
      },
      texSet.steelGrime
    ),
    warningYellow: getPooledPropMaterial(`${preset}:mat:warningYellow`, PROP_MATERIAL_PALETTE.warningYellow, texSet.agedPaint),
    toolboxPaint: getPooledPropMaterial(
      `${preset}:mat:toolboxPaint`,
      {
        color: 0xffffff,
        roughness: 0.78,
        metalness: 0.34,
        envMapIntensity: 0.36,
        bumpScale: 0.02,
        vertexColors: true,
      },
      texSet.agedPaint
    ),
    panelPaint: getPooledPropMaterial(
      `${preset}:mat:panelPaint`,
      {
        color: 0xffffff,
        roughness: 0.86,
        metalness: 0.28,
        envMapIntensity: 0.28,
        bumpScale: 0.022,
        vertexColors: true,
      },
      texSet.agedPaint
    ),
    paperWhite: getPooledPropMaterial(`${preset}:mat:paperWhite`, PROP_MATERIAL_PALETTE.paperWhite, texSet.stainedPaper),
    debrisConcrete: debrisMat,
    debrisMasonry: debrisMasonryMat,
    cableBlack: getPooledPropMaterial(`${preset}:mat:cableBlack`, PROP_MATERIAL_PALETTE.cableBlack, texSet.steelGrime),
  }
}

export function disposeEnvironmentalPropPools() {
  propPrototypeCache.clear()
  chairPoseTransformCache.clear()
  chairTipSequenceCache.clear()
  cabinetPoseTransformCache.clear()
  cabinetDetachedDrawerPoseCache.clear()
  lockerPoseTransformCache.clear()
  lockerDetachedDoorPoseCache.clear()
  shelfPoseTransformCache.clear()
  shelfDetachedPlatformPoseCache.clear()
  barrelPoseTransformCache.clear()
  barrelDetachedLidPoseCache.clear()
  cratePoseTransformCache.clear()
  crateDetachedPartPoseCache.clear()
  toolboxPoseTransformCache.clear()
  toolboxDetachedPartPoseCache.clear()
  electricalPanelPoseTransformCache.clear()
  electricalPanelDetachedDoorCache.clear()
  debrisPileLayoutCache.clear()

  for (const geo of propGeometryPool.values()) {
    geo?.dispose?.()
  }
  propGeometryPool.clear()

  for (const mat of propMaterialPool.values()) {
    mat?.dispose?.()
  }
  propMaterialPool.clear()

  for (const texBundle of propTexturePool.values()) {
    if (!texBundle) continue
    texBundle.map?.dispose?.()
    texBundle.roughnessMap?.dispose?.()
    texBundle.bumpMap?.dispose?.()
  }
  propTexturePool.clear()
}

export function getEnvironmentalPropPoolStats() {
  return {
    materials: propMaterialPool.size,
    textureSets: propTexturePool.size,
    geometries: propGeometryPool.size,
    prototypes: propPrototypeCache.size,
    chairPoseCache: chairPoseTransformCache.size,
    chairTipCache: chairTipSequenceCache.size,
    cabinetPoseCache: cabinetPoseTransformCache.size,
    cabinetDetachedPoseCache: cabinetDetachedDrawerPoseCache.size,
    lockerPoseCache: lockerPoseTransformCache.size,
    lockerDetachedDoorCache: lockerDetachedDoorPoseCache.size,
    shelfPoseCache: shelfPoseTransformCache.size,
    shelfDetachedPlatformCache: shelfDetachedPlatformPoseCache.size,
    barrelPoseCache: barrelPoseTransformCache.size,
    barrelDetachedLidCache: barrelDetachedLidPoseCache.size,
    cratePoseCache: cratePoseTransformCache.size,
    crateDetachedPartCache: crateDetachedPartPoseCache.size,
    toolboxPoseCache: toolboxPoseTransformCache.size,
    toolboxDetachedPartCache: toolboxDetachedPartPoseCache.size,
    electricalPanelPoseCache: electricalPanelPoseTransformCache.size,
    electricalPanelDetachedDoorCache: electricalPanelDetachedDoorCache.size,
    debrisPileLayoutCache: debrisPileLayoutCache.size,
  }
}

registerSharedPoolClearer(disposeEnvironmentalPropPools)
registerTextureAnisotropySyncer((updateTex) => {
  for (const texBundle of propTexturePool.values()) {
    if (!texBundle) continue
    updateTex(texBundle.map)
    updateTex(texBundle.roughnessMap)
    updateTex(texBundle.bumpMap)
  }
})

// ---------------------------------------------------------------------------
// Reusable Geometry Assembly Helpers
// ---------------------------------------------------------------------------

const _partPos = new THREE.Vector3()
const _partEuler = new THREE.Euler()
const _partQuat = new THREE.Quaternion()
const _partScale = new THREE.Vector3()
const _partMat4 = new THREE.Matrix4()

function preparePartGeometry(srcGeo, opts = {}) {
  const geo = srcGeo.clone()
  srcGeo.dispose()
  if (!geo.attributes.normal) {
    geo.computeVertexNormals()
  }
  if (!geo.attributes.uv) {
    const count = geo.attributes.position.count
    geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2))
  }
  if (geo.attributes.tangent) {
    geo.deleteAttribute('tangent')
  }

  const {
    x = 0,
    y = 0,
    z = 0,
    rx = 0,
    ry = 0,
    rz = 0,
    sx = 1,
    sy = 1,
    sz = 1,
  } = opts

  if (x !== 0 || y !== 0 || z !== 0 || rx !== 0 || ry !== 0 || rz !== 0 || sx !== 1 || sy !== 1 || sz !== 1) {
    _partPos.set(x, y, z)
    _partEuler.set(rx, ry, rz, 'XYZ')
    _partQuat.setFromEuler(_partEuler)
    _partScale.set(sx, sy, sz)
    _partMat4.compose(_partPos, _partQuat, _partScale)
    geo.applyMatrix4(_partMat4)
  }

  return geo
}

function mergePartGeometries(partSpecs) {
  const prepared = partSpecs.map(([srcGeo, opts]) => preparePartGeometry(srcGeo, opts))
  const merged = mergeIndexedGeometries(prepared)
  for (let i = 0; i < prepared.length; i += 1) {
    prepared[i].dispose()
  }
  return merged
}

function createBoxPart(w, h, d, opts) {
  return [new THREE.BoxGeometry(w, h, d), opts]
}

function createCylPart(rTop, rBot, h, segs, opts) {
  return [new THREE.CylinderGeometry(rTop, rBot, h, segs), opts]
}

function createTorusPart(radius, tube, radialSegs, tubularSegs, opts) {
  return [new THREE.TorusGeometry(radius, tube, radialSegs, tubularSegs), opts]
}

/**
 * Generates an irregular faceted concrete rubble chunk whose bottom rests cleanly at y = 0.
 * Uses a displaced octagonal prism with beveled upper fracture planes, shared bottom cap
 * vertices, and an explicit index buffer with crisp planar normals.
 */
function createIrregularConcreteGeometry(seed, rx, ry, rz) {
  const sides = 8
  const baseRing = []
  const topRing = []

  for (let i = 0; i < sides; i += 1) {
    const angle = (i / sides) * Math.PI * 2 + (hash2i(i, 1, seed) - 0.5) * 0.28
    const radialScaleBot = 0.72 + hash2i(i, 2, seed) * 0.36
    const radialScaleTop = 0.42 + hash2i(i, 3, seed) * 0.42
    const topHeight = 0.62 + hash2i(i, 4, seed) * 0.38
    const cos = Math.cos(angle)
    const sin = Math.sin(angle)

    baseRing.push([cos * rx * radialScaleBot, 0, sin * rz * radialScaleBot])
    topRing.push([cos * rx * radialScaleTop, ry * topHeight, sin * rz * radialScaleTop])
  }

  const centerBot = [0, 0, 0]
  const centerTop = [
    (hash2i(11, 5, seed) - 0.5) * rx * 0.25,
    ry * (0.94 + hash2i(12, 6, seed) * 0.12),
    (hash2i(13, 7, seed) - 0.5) * rz * 0.25,
  ]

  const positions = []
  const normals = []
  const uvs = []
  const indices = []

  const pushVertex = (pt, nx, ny, nz) => {
    const idx = positions.length / 3
    positions.push(pt[0], pt[1], pt[2])
    normals.push(nx, ny, nz)
    uvs.push(pt[0] * 1.6 + 0.5, pt[2] * 1.6 + pt[1] * 1.1 + 0.5)
    return idx
  }

  // Planar bottom cap (-Y): shares center + ring vertices cleanly
  const botCenterIdx = pushVertex(centerBot, 0, -1, 0)
  const botRingIndices = []
  for (let i = 0; i < sides; i += 1) {
    botRingIndices.push(pushVertex(baseRing[i], 0, -1, 0))
  }
  for (let i = 0; i < sides; i += 1) {
    const next = (i + 1) % sides
    indices.push(botCenterIdx, botRingIndices[i], botRingIndices[next])
  }

  const pushFlatTri = (a, b, c) => {
    const ux = b[0] - a[0]
    const uy = b[1] - a[1]
    const uz = b[2] - a[2]
    const vx = c[0] - a[0]
    const vy = c[1] - a[1]
    const vz = c[2] - a[2]
    let nx = uy * vz - uz * vy
    let ny = uz * vx - ux * vz
    let nz = ux * vy - uy * vx
    const len = Math.hypot(nx, ny, nz) || 1
    nx /= len
    ny /= len
    nz /= len

    const ia = pushVertex(a, nx, ny, nz)
    const ib = pushVertex(b, nx, ny, nz)
    const ic = pushVertex(c, nx, ny, nz)
    indices.push(ia, ib, ic)
  }

  for (let i = 0; i < sides; i += 1) {
    const next = (i + 1) % sides
    // Top fractured cap (+Y)
    pushFlatTri(centerTop, topRing[next], topRing[i])
    // Side bevel quad split into two crisp triangles
    pushFlatTri(baseRing[i], topRing[i], topRing[next])
    pushFlatTri(baseRing[i], topRing[next], baseRing[next])
  }

  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3))
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2))
  geo.setIndex(indices)
  geo.computeBoundingBox()
  return geo
}

/**
 * Generates a subtle creased/curled paper sheet whose lowest edge sits cleanly at y = 0.
 * Preserves indexed vertex sharing while keeping the curled corner silhouette.
 */
function createCreasedPaperGeometry(width, depth, thickness = 0.004, curlHeight = 0.008) {
  const geo = new THREE.BoxGeometry(width, thickness, depth, 3, 1, 2)

  const pos = geo.attributes.position
  const halfW = width * 0.5
  const halfD = depth * 0.5
  let minY = Infinity
  for (let i = 0; i < pos.count; i += 1) {
    const x = pos.getX(i)
    const y = pos.getY(i)
    const z = pos.getZ(i)
    const nx = x / halfW
    const nz = z / halfD
    const cornerCurl = Math.max(0, nx) * Math.max(0, nz) * curlHeight
    const foldWave = Math.sin(nx * Math.PI * 0.9) * (curlHeight * 0.25)
    const ny = y + cornerCurl + foldWave
    pos.setY(i, ny)
    if (ny < minY) minY = ny
  }
  geo.translate(0, -minY, 0)
  geo.computeVertexNormals()
  return geo
}

export const NON_SHADOW_CASTING_PROP_PARTS = new Set([
  'desk-paper',
  'desk-folder',
  'desk-nails',
  'chair-nails',
  'chair-scattered-paper',
  'cabinet-handles',
  'cabinet-papers',
  'cabinet-folders',
  'cabinet-spilled-paper',
  'locker-hardware',
  'locker-contents',
  'shelf-brackets',
  'shelf-cargo-papers',
  'shelf-cargo-detail',
  'shelf-spill-papers',
  'shelf-spill-debris',
  'barrel-hoops',
  'barrel-interior',
  'barrel-contents',
  'barrel-leakage',
  'crate-brackets',
  'toolbox-latches',
  'toolbox-handle',
  'panel-wall-cavity',
  'panel-wall-recess',
  'panel-wall-hardware',
  'panel-interior',
  'panel-breakers',
  'panel-busbars',
  'panel-service-loops',
  'panel-hardware',
  'panel-door-hardware',
  'panel-warning',
  'panel-cables',
  'debris-slabs',
  'debris-scree',
  'debris-rebar',
  'debris-cable',
])

function makePropMesh(geo, material, name) {
  const mesh = new THREE.Mesh(geo, material)
  mesh.name = name
  mesh.castShadow = !NON_SHADOW_CASTING_PROP_PARTS.has(name)
  mesh.receiveShadow = true
  return mesh
}

// ---------------------------------------------------------------------------
// Phase 4 Detailed Silhouette Builders (all 12 PROP_TYPES)
// ---------------------------------------------------------------------------

const _propHelperEuler = new THREE.Euler()
const _propHelperQuat = new THREE.Quaternion()
const _propHelperVec = new THREE.Vector3()
const _propUpAxis = new THREE.Vector3(0, 1, 0)

function createAlignedCylinderBetween(rTop, rBot, segs, topPt, botPt, radForFloor = 0.012) {
  const dir = new THREE.Vector3().subVectors(topPt, botPt)
  const dirNorm = dir.clone().normalize()
  const tiltAngle = Math.acos(clamp(dirNorm.y, -1, 1))
  const floorLift = Math.sin(tiltAngle) * radForFloor
  const adjBot = new THREE.Vector3(botPt.x, botPt.y + floorLift, botPt.z)
  const adjDir = new THREE.Vector3().subVectors(topPt, adjBot)
  const adjLen = adjDir.length()
  const mid = new THREE.Vector3().addVectors(adjBot, topPt).multiplyScalar(0.5)
  const geo = new THREE.CylinderGeometry(rTop, rBot, adjLen, segs)
  const quat = new THREE.Quaternion().setFromUnitVectors(_propUpAxis, adjDir.normalize())
  const mat4 = new THREE.Matrix4().compose(mid, quat, new THREE.Vector3(1, 1, 1))
  geo.applyMatrix4(mat4)
  return [geo, {}]
}

// ---------------------------------------------------------------------------
// Broken Desk Modular Variant Assembly (DESK-01..DESK-06 geometry & detail)
// ---------------------------------------------------------------------------

const DESK_TOP_HALF_HEIGHT = 0.023
const DESK_CORNER_LEG_COORDS = {
  BL: { lx: -0.51, lz: -0.25 },
  BR: { lx: 0.51, lz: -0.25 },
  FL: { lx: -0.51, lz: 0.25 },
  FR: { lx: 0.51, lz: 0.25 },
}

const DESK_PAPER_LAYOUTS = [
  {
    p1: { x: -0.22, z: 0.09, ry: 0.34, rx: 0, rz: 0 },
    p2: { x: 0.24, z: -0.08, ry: -0.56, rx: 0, rz: 0 },
    folder: { x: 0.02, z: 0.01, ry: 0.14, rx: 0, rz: 0 },
  },
  {
    p1: { x: -0.34, z: -0.06, ry: -0.42, rx: 0, rz: 0 },
    p2: { x: 0.14, z: 0.13, ry: 0.78, rx: 0, rz: 0 },
    folder: { x: -0.04, z: -0.04, ry: -0.28, rx: 0, rz: 0 },
  },
  {
    p1: { x: 0.08, z: 0.11, ry: 0.19, rx: 0, rz: 0 },
    p2: { x: 0.33, z: 0.05, ry: -1.12, rx: 0, rz: 0 },
    folder: { x: -0.11, z: -0.01, ry: 0.48, rx: 0, rz: 0 },
  },
  {
    p1: { x: -0.28, z: 0.14, ry: 0.92, rx: 0, rz: 0 },
    p2: { x: -0.05, z: -0.14, ry: 0.21, rx: 0, rz: 0 },
    folder: { x: 0.07, z: 0.03, ry: -0.16, rx: 0, rz: 0 },
  },
  {
    p1: { x: 0.19, z: -0.11, ry: 1.24, rx: 0, rz: 0 },
    p2: { x: -0.19, z: -0.09, ry: -0.25, rx: 0, rz: 0 },
    folder: { x: 0.01, z: 0.06, ry: 0.65, rx: 0, rz: 0 },
  },
  {
    p1: { x: -0.14, z: 0.07, ry: -0.84, rx: 0, rz: 0 },
    p2: { x: 0.29, z: 0.11, ry: 0.41, rx: 0, rz: 0 },
    folder: { x: 0.04, z: -0.03, ry: -0.44, rx: 0, rz: 0 },
  },
]

function createWoodVertexColorBoxPart(w, h, d, opts = {}, colorFn = null) {
  const segX = Math.max(1, opts.segX || 1)
  const segZ = Math.max(1, opts.segZ || 1)
  const geo = new THREE.BoxGeometry(w, h, d, segX, 1, segZ)
  const prepared = preparePartGeometry(geo, opts)
  const pos = prepared.attributes.position
  const count = pos.count
  const colors = new Float32Array(count * 3)
  for (let i = 0; i < count; i += 1) {
    const vx = pos.getX(i)
    const vy = pos.getY(i)
    const vz = pos.getZ(i)
    let r = 1.0
    let g = 1.0
    let b = 1.0
    if (typeof colorFn === 'function') {
      const c = colorFn(vx, vy, vz, i)
      if (c) {
        r = c[0]
        g = c[1]
        b = c[2]
      }
    }
    colors[i * 3] = r
    colors[i * 3 + 1] = g
    colors[i * 3 + 2] = b
  }
  prepared.setAttribute('color', new THREE.BufferAttribute(colors, 3))
  return [prepared, {}]
}

function resolveDeskFrameConfig(variant = 'front_right_broken', damagedCorner = 'FR') {
  const v = variant || 'front_right_broken'
  let topTiltX = 0.032
  let topTiltZ = -0.055
  let topPivotY = 0.735
  let standingKeys = ['BL', 'BR', 'FL']
  let stubCorners = ['FR']
  let brokenLegPose = 'fr_floor'
  let bentLegKey = null

  if (v === 'intact_4leg') {
    topTiltX = 0.008
    topTiltZ = -0.012
    topPivotY = 0.742
    standingKeys = ['BL', 'BR', 'FL', 'FR']
    stubCorners = []
    brokenLegPose = 'none'
  } else if (v === 'front_left_broken') {
    topTiltX = 0.036
    topTiltZ = 0.054
    topPivotY = 0.735
    standingKeys = ['BL', 'BR', 'FR']
    stubCorners = ['FL']
    brokenLegPose = 'fl_floor'
  } else if (v === 'front_right_broken') {
    topTiltX = 0.034
    topTiltZ = -0.055
    topPivotY = 0.735
    standingKeys = ['BL', 'BR', 'FL']
    stubCorners = ['FR']
    brokenLegPose = 'fr_floor'
  } else if (v === 'rear_corner_damaged') {
    if (damagedCorner === 'BR') {
      topTiltX = -0.034
      topTiltZ = -0.054
      topPivotY = 0.736
      standingKeys = ['BL', 'FL', 'FR']
      stubCorners = ['BR']
      brokenLegPose = 'rear_right_floor'
    } else {
      topTiltX = -0.035
      topTiltZ = 0.052
      topPivotY = 0.736
      standingKeys = ['BR', 'FL', 'FR']
      stubCorners = ['BL']
      brokenLegPose = 'rear_left_floor'
    }
  } else if (v === 'two_leg_collapsed') {
    if (damagedCorner === 'left_side') {
      topTiltX = 0.016
      topTiltZ = 0.52
      standingKeys = ['BR', 'FR']
      stubCorners = ['BL', 'FL']
      brokenLegPose = 'double_left_floor'
    } else {
      topTiltX = 0.016
      topTiltZ = -0.66
      standingKeys = ['BL', 'FL']
      stubCorners = ['BR', 'FR']
      brokenLegPose = 'double_right_floor'
    }
    // Solve topPivotY analytically from collapsed tabletop/apron/modesty-panel/pedestal/stub points so min.y >= 0.002
    _propHelperEuler.set(topTiltX, 0, topTiltZ, 'XYZ')
    const groundProbePts = [
      // Tabletop bottom corners (width 1.16, depth 0.65)
      [-0.58, -0.023, -0.325],
      [0.58, -0.023, -0.325],
      [-0.58, -0.023, 0.325],
      [0.58, -0.023, 0.325],
      // Underside framing lip
      [-0.55, -0.039, -0.295],
      [0.55, -0.039, -0.295],
      [-0.55, -0.039, 0.295],
      [0.55, -0.039, 0.295],
      // Upper side & front aprons
      [-0.511, -0.083, -0.24],
      [0.511, -0.083, -0.24],
      [-0.511, -0.083, 0.255],
      [0.511, -0.083, 0.255],
      // Rear modesty panel lower corners (height 0.18 centered at y=-0.115 -> bottom -0.205)
      [-0.51, -0.205, -0.254],
      [0.51, -0.205, -0.254],
      // Left drawer pedestal bottom corners
      [-0.48, -0.235, -0.235],
      [-0.48, -0.235, 0.245],
      [-0.16, -0.235, -0.235],
      [-0.16, -0.235, 0.245],
      // Snapped corner leg stub tips
      [-0.53, -0.165, -0.27],
      [0.53, -0.165, -0.27],
      [-0.53, -0.165, 0.27],
      [0.53, -0.165, 0.27],
    ]
    let minRelY = Infinity
    for (let i = 0; i < groundProbePts.length; i += 1) {
      const p = groundProbePts[i]
      _propHelperVec.set(p[0], p[1], p[2]).applyEuler(_propHelperEuler)
      if (_propHelperVec.y < minRelY) minRelY = _propHelperVec.y
    }
    topPivotY = -minRelY + 0.002
  } else if (v === 'warped_split_top') {
    if (damagedCorner === 'FL') {
      topTiltX = 0.028
      topTiltZ = 0.044
      topPivotY = 0.737
      standingKeys = ['BL', 'BR', 'FR']
      stubCorners = ['FL']
      brokenLegPose = 'fl_floor'
      bentLegKey = 'BR'
    } else if (damagedCorner === 'FR') {
      topTiltX = 0.028
      topTiltZ = -0.046
      topPivotY = 0.737
      standingKeys = ['BL', 'BR', 'FL']
      stubCorners = ['FR']
      brokenLegPose = 'fr_floor'
      bentLegKey = 'BL'
    } else {
      topTiltX = -0.026
      topTiltZ = -0.042
      topPivotY = 0.738
      standingKeys = ['BL', 'FL', 'FR']
      stubCorners = ['BR']
      brokenLegPose = 'rear_right_floor'
      bentLegKey = 'FL'
    }
  }

  return {
    variant: v,
    damagedCorner,
    topTiltX,
    topTiltZ,
    topPivotY,
    standingKeys,
    stubCorners,
    brokenLegPose,
    bentLegKey,
  }
}

function evalDeskFramePoint(frameCfg, lx, ly, lz) {
  _propHelperEuler.set(frameCfg.topTiltX, 0, frameCfg.topTiltZ, 'XYZ')
  _propHelperVec.set(lx, ly, lz).applyEuler(_propHelperEuler)
  _propHelperVec.y += frameCfg.topPivotY
  return { x: _propHelperVec.x, y: _propHelperVec.y, z: _propHelperVec.z }
}

function resolveDeskTopStyleKey(variant, damagedCorner, damageStyle) {
  if (variant === 'warped_split_top') return 'warped_split'
  if (variant === 'two_leg_collapsed') {
    return damagedCorner === 'left_side' ? 'collapsed_left' : 'collapsed_right'
  }
  if (damageStyle === 'pre_cracked') {
    return damagedCorner === 'FL' || damagedCorner === 'BL'
      ? 'cracked_left'
      : 'cracked_right'
  }
  if (damageStyle === 'termite_rot') return 'termite_rot'
  if (damageStyle === 'water_stained') return 'water_stained'
  if (damageStyle === 'weakened') return 'weakened'
  return 'aged_clean'
}

function getPooledDeskTopGeometry(topStyleKey) {
  return getPooledPropGeometry(`desk_broken:top:${topStyleKey}`, () => {
    const shadeWood = (vx, vy, vz, variantTag) => {
      const edgeProx = Math.max(Math.abs(vx) / 0.59, Math.abs(vz) / 0.33)
      const edgeWear = smoothstep(0.72, 1.0, edgeProx)
      const plankBand = 0.96 + 0.06 * Math.sin(vz * 34.0 + vx * 2.1)
      let tone = plankBand - edgeWear * 0.14
      if (vy < -0.015) tone *= 0.78

      if (variantTag === 'water_stained' || variantTag === 'termite_rot' || variantTag === 'warped_split') {
        const ring1 = Math.hypot(vx - 0.24, vz - 0.11)
        const stain1 = 1 - smoothstep(0.06, 0.24, ring1)
        const ring2 = Math.hypot(vx + 0.31, vz + 0.12)
        const stain2 = 1 - smoothstep(0.05, 0.2, ring2)
        tone *= 1 - stain1 * 0.28 - stain2 * 0.22
      } else {
        const spot = 1 - smoothstep(0.05, 0.22, Math.hypot(vx - 0.18, vz + 0.08))
        tone *= 1 - spot * 0.16
      }

      if (variantTag === 'cracked_left' && vx < -0.15 && vz > 0.02) {
        tone *= 0.84
      } else if (variantTag === 'cracked_right' && vx > 0.15 && vz > 0.02) {
        tone *= 0.84
      } else if (variantTag === 'weakened') {
        const seamDist = Math.abs(vx * 0.45 + vz - 0.18)
        tone *= 1 - (1 - smoothstep(0.0, 0.05, seamDist)) * 0.18
      }

      const clampT = clamp(tone, 0.52, 1.05)
      return [clampT, clampT * 0.98, clampT * 0.95]
    }

    const colorAt = (vx, vy, vz) => shadeWood(vx, vy, vz, topStyleKey)
    const darkTint = () => [0.54, 0.52, 0.49]
    const splinterTint = () => [0.88, 0.83, 0.76]

    if (topStyleKey === 'warped_split') {
      return mergePartGeometries([
        createWoodVertexColorBoxPart(1.18, 0.044, 0.31, { z: -0.175, rx: -0.022, rz: 0.014, segX: 6, segZ: 2 }, colorAt),
        createWoodVertexColorBoxPart(1.06, 0.044, 0.31, { x: -0.06, z: 0.175, rx: 0.026, rz: -0.022, segX: 6, segZ: 2 }, colorAt),
        // Broken missing corner remnant & ragged split teeth along seam
        createWoodVertexColorBoxPart(0.14, 0.022, 0.06, { x: 0.42, y: 0.01, z: 0.008, ry: 0.26, rz: -0.14 }, splinterTint),
        createWoodVertexColorBoxPart(0.16, 0.016, 0.032, { x: -0.18, y: 0.014, z: 0.002, ry: -0.12, rx: 0.18 }, splinterTint),
        createWoodVertexColorBoxPart(0.11, 0.018, 0.045, { x: 0.51, y: 0.008, z: 0.22, ry: -0.45, rz: -0.22 }, splinterTint),
        // Darkened underside framing lip
        createWoodVertexColorBoxPart(1.1, 0.018, 0.58, { y: -0.03, segX: 4, segZ: 2 }, darkTint),
      ])
    }

    if (topStyleKey === 'cracked_left' || topStyleKey === 'cracked_right') {
      const side = topStyleKey === 'cracked_right' ? 1 : -1
      return mergePartGeometries([
        // Main rear/core board section
        createWoodVertexColorBoxPart(1.18, 0.046, 0.44, { z: -0.11, segX: 6, segZ: 2 }, colorAt),
        // Front intact stretch (leaving missing corner fragment on damaged side)
        createWoodVertexColorBoxPart(0.88, 0.046, 0.215, { x: -side * 0.15, z: 0.222, segX: 4, segZ: 1 }, colorAt),
        // Broken drooped corner fragment still hung on front edge
        createWoodVertexColorBoxPart(0.18, 0.04, 0.19, { x: side * 0.41, y: -0.006, z: 0.21, ry: side * 0.09, rz: -side * 0.08, segX: 2, segZ: 1 }, colorAt),
        // Darkened fracture trough liner & protruding jagged splinters
        createWoodVertexColorBoxPart(0.32, 0.026, 0.022, { x: side * 0.34, y: 0.011, z: 0.105, ry: -side * 0.32 }, darkTint),
        createWoodVertexColorBoxPart(0.12, 0.014, 0.028, { x: side * 0.29, y: 0.022, z: 0.12, ry: side * 0.4, rx: 0.15 }, splinterTint),
        createWoodVertexColorBoxPart(0.09, 0.012, 0.024, { x: side * 0.48, y: 0.016, z: 0.16, ry: -side * 0.55, rz: -side * 0.2 }, splinterTint),
        createWoodVertexColorBoxPart(1.12, 0.018, 0.6, { y: -0.03, segX: 4, segZ: 2 }, darkTint),
      ])
    }

    if (topStyleKey === 'termite_rot') {
      return mergePartGeometries([
        // Slightly shortened front-right / front-left eaten slab sections + bore pockets
        createWoodVertexColorBoxPart(1.18, 0.046, 0.52, { z: -0.07, segX: 6, segZ: 3 }, colorAt),
        createWoodVertexColorBoxPart(0.96, 0.046, 0.135, { x: 0.06, z: 0.26, segX: 5, segZ: 1 }, colorAt),
        createWoodVertexColorBoxPart(0.12, 0.032, 0.1, { x: -0.52, y: -0.004, z: 0.24, ry: 0.24 }, darkTint),
        // Termite bore pit inlays & worn corner splinters
        createWoodVertexColorBoxPart(0.034, 0.008, 0.026, { x: -0.44, y: 0.021, z: 0.21 }, darkTint),
        createWoodVertexColorBoxPart(0.026, 0.008, 0.024, { x: -0.37, y: 0.021, z: 0.25 }, darkTint),
        createWoodVertexColorBoxPart(0.028, 0.008, 0.022, { x: 0.42, y: 0.021, z: -0.19 }, darkTint),
        createWoodVertexColorBoxPart(0.11, 0.012, 0.022, { x: -0.49, y: 0.018, z: 0.29, ry: -0.38 }, splinterTint),
        createWoodVertexColorBoxPart(1.12, 0.018, 0.58, { y: -0.03, segX: 4, segZ: 2 }, darkTint),
      ])
    }

    if (topStyleKey === 'collapsed_left' || topStyleKey === 'collapsed_right') {
      const side = topStyleKey === 'collapsed_right' ? 1 : -1
      return mergePartGeometries([
        createWoodVertexColorBoxPart(1.16, 0.046, 0.65, { segX: 6, segZ: 3 }, colorAt),
        createWoodVertexColorBoxPart(0.24, 0.014, 0.024, { x: side * 0.44, y: 0.019, z: 0.18, ry: side * 0.28 }, darkTint),
        createWoodVertexColorBoxPart(0.1, 0.014, 0.03, { x: side * 0.57, y: 0.009, z: -0.22, ry: -side * 0.3, rz: -side * 0.18 }, splinterTint),
        createWoodVertexColorBoxPart(1.1, 0.018, 0.59, { y: -0.03, segX: 4, segZ: 2 }, darkTint),
      ])
    }

    // 'aged_clean', 'weakened', 'water_stained'
    const parts = [
      createWoodVertexColorBoxPart(1.18, 0.046, 0.66, { segX: 6, segZ: 3 }, colorAt),
      createWoodVertexColorBoxPart(1.12, 0.018, 0.6, { y: -0.03, segX: 4, segZ: 2 }, darkTint),
    ]
    if (topStyleKey === 'weakened') {
      // Hairline recessed dark stress crack + corner splinter waiting for future stress fracture
      parts.push(
        createWoodVertexColorBoxPart(0.38, 0.008, 0.016, { x: 0.26, y: 0.022, z: 0.14, ry: -0.44 }, darkTint),
        createWoodVertexColorBoxPart(0.18, 0.008, 0.012, { x: -0.31, y: 0.022, z: -0.15, ry: 0.36 }, darkTint),
        createWoodVertexColorBoxPart(0.08, 0.012, 0.02, { x: 0.54, y: 0.016, z: 0.29, ry: 0.4 }, splinterTint)
      )
    } else {
      // Subtle bore pit & worn edge flake
      parts.push(
        createWoodVertexColorBoxPart(0.026, 0.007, 0.022, { x: 0.38, y: 0.022, z: 0.21 }, darkTint),
        createWoodVertexColorBoxPart(0.022, 0.007, 0.02, { x: -0.45, y: 0.022, z: -0.2 }, darkTint)
      )
    }
    return mergePartGeometries(parts)
  })
}

function getPooledDeskNailsGeometry(variant, damagedCorner) {
  const key =
    variant === 'warped_split_top'
      ? 'split'
      : variant === 'two_leg_collapsed'
        ? 'collapsed'
        : damagedCorner === 'FL' || damagedCorner === 'BL'
          ? 'left'
          : 'right'
  return getPooledPropGeometry(`desk_broken:nails:${key}`, () => {
    const parts = [
      // Corner fastener nails under top lip
      createCylPart(0.004, 0.003, 0.036, 4, { x: -0.5, y: -0.016, z: 0.27, rx: 0.32, rz: 0.25 }),
      createCylPart(0.004, 0.003, 0.032, 4, { x: 0.5, y: -0.016, z: -0.27, rx: -0.28, rz: -0.2 }),
    ]
    if (key === 'split') {
      parts.push(
        createCylPart(0.0045, 0.003, 0.042, 4, { x: 0.12, y: 0.024, z: 0.004, rx: 0.72, rz: 0.4 }),
        createCylPart(0.004, 0.003, 0.038, 4, { x: -0.24, y: 0.022, z: -0.004, rx: -0.64, rz: -0.35 }),
        createCylPart(0.0045, 0.003, 0.036, 4, { x: 0.46, y: 0.019, z: 0.21, rx: 0.42, rz: -0.5 })
      )
    } else if (key === 'left') {
      parts.push(
        createCylPart(0.0045, 0.003, 0.04, 4, { x: -0.48, y: 0.014, z: 0.26, rx: 0.55, rz: 0.45 }),
        createCylPart(0.004, 0.003, 0.034, 4, { x: -0.52, y: -0.035, z: 0.21, rz: 0.9 })
      )
    } else {
      parts.push(
        createCylPart(0.0045, 0.003, 0.04, 4, { x: 0.48, y: 0.014, z: 0.26, rx: 0.55, rz: -0.45 }),
        createCylPart(0.004, 0.003, 0.034, 4, { x: 0.52, y: -0.035, z: 0.21, rz: -0.9 })
      )
    }
    return mergePartGeometries(parts)
  })
}

function getPooledDeskApronGeometry(variant) {
  const apronStyle = variant === 'warped_split_top' ? 'warped' : 'standard'
  return getPooledPropGeometry(`desk_broken:apron:${apronStyle}`, () => {
    const twist = apronStyle === 'warped' ? 0.045 : 0
    return mergePartGeometries([
      // Rear modesty panel
      createBoxPart(1.02, 0.18, 0.018, { y: -0.115, z: -0.245, rz: twist * 0.4 }),
      // Side & front upper apron rails
      createBoxPart(0.022, 0.055, 0.48, { x: -0.5, y: -0.055, z: 0 }),
      createBoxPart(0.022, 0.055, 0.48, { x: 0.5, y: -0.055, z: 0, rx: twist }),
      createBoxPart(1.02, 0.045, 0.02, { y: -0.05, z: 0.245, rz: -twist * 0.5 }),
      // Hollow left drawer pedestal carcass (left/right/rear/bottom walls so open/missing drawers reveal interior rails!)
      createBoxPart(0.018, 0.21, 0.48, { x: -0.471, y: -0.13, z: 0.005 }),
      createBoxPart(0.018, 0.21, 0.48, { x: -0.169, y: -0.13, z: 0.005 }),
      createBoxPart(0.302, 0.21, 0.018, { x: -0.32, y: -0.13, z: -0.226 }),
      createBoxPart(0.32, 0.018, 0.48, { x: -0.32, y: -0.226, z: 0.005 }),
      // Inner steel runner guide rails inside pedestal
      createBoxPart(0.016, 0.016, 0.44, { x: -0.456, y: -0.132, z: 0.015 }),
      createBoxPart(0.016, 0.016, 0.44, { x: -0.184, y: -0.132, z: 0.015, rz: twist }),
    ])
  })
}

function getPooledDeskDrawerGeometry(drawerState) {
  const safeState =
    drawerState === 'detached_face'
      ? 'detached_face'
      : drawerState === 'exposed_rails'
        ? 'exposed_rails'
        : 'box'

  return getPooledPropGeometry(`desk_broken:drawer:${safeState}`, () => {
    if (safeState === 'exposed_rails') {
      // Bent broken slide rail & snapped catch bracket left inside empty cavity
      return mergePartGeometries([
        createBoxPart(0.014, 0.014, 0.36, { x: -0.44, y: -0.135, z: 0.07, ry: 0.22, rx: 0.14 }),
        createBoxPart(0.24, 0.016, 0.018, { x: -0.32, y: -0.21, z: 0.19, ry: -0.18 }),
      ])
    }
    if (safeState === 'detached_face') {
      // Hollow drawer tray + crooked dangling front face hung by one corner hinge
      return mergePartGeometries([
        createBoxPart(0.014, 0.125, 0.4, { x: -0.442, y: -0.138, z: 0.02 }),
        createBoxPart(0.014, 0.125, 0.4, { x: -0.198, y: -0.138, z: 0.02 }),
        createBoxPart(0.258, 0.014, 0.4, { x: -0.32, y: -0.194, z: 0.02 }),
        createBoxPart(0.258, 0.125, 0.014, { x: -0.32, y: -0.138, z: -0.173 }),
        // Dangling front face & pull handle skewed downward without dipping below pedestal bottom
        createBoxPart(0.28, 0.155, 0.018, { x: -0.312, y: -0.125, z: 0.256, rx: 0.12, rz: -0.16 }),
        createBoxPart(0.1, 0.014, 0.022, { x: -0.308, y: -0.12, z: 0.272, rx: 0.12, rz: -0.16 }),
      ])
    }
    // Complete hollow steel drawer box + front face + pull handle
    return mergePartGeometries([
      createBoxPart(0.014, 0.125, 0.41, { x: -0.442, y: -0.138, z: 0.03 }),
      createBoxPart(0.014, 0.125, 0.41, { x: -0.198, y: -0.138, z: 0.03 }),
      createBoxPart(0.258, 0.014, 0.41, { x: -0.32, y: -0.194, z: 0.03 }),
      createBoxPart(0.258, 0.125, 0.014, { x: -0.32, y: -0.138, z: -0.168 }),
      createBoxPart(0.28, 0.16, 0.018, { x: -0.32, y: -0.13, z: 0.244 }),
      createBoxPart(0.1, 0.014, 0.022, { x: -0.32, y: -0.125, z: 0.26 }),
    ])
  })
}

function getDeskDrawerRelativeMatrix(drawerState) {
  const mat = new THREE.Matrix4()
  let dx = 0
  let dy = 0
  let dz = 0.008
  let rx = 0
  let rz = 0

  if (drawerState === 'slightly_open') {
    dz = 0.085
    rx = 0.03
  } else if (drawerState === 'half_open') {
    dz = 0.19
    rx = 0.075
  } else if (drawerState === 'crooked') {
    dx = 0.01
    dy = -0.008
    dz = 0.15
    rx = 0.095
    rz = -0.13
  } else if (drawerState === 'detached_face') {
    dz = 0.095
    rx = 0.05
  } else if (drawerState === 'exposed_rails') {
    dz = 0
  }

  _propHelperEuler.set(rx, 0, rz, 'XYZ')
  _propHelperQuat.setFromEuler(_propHelperEuler)
  _propHelperVec.set(dx, dy, dz)
  mat.compose(_propHelperVec, _propHelperQuat, new THREE.Vector3(1, 1, 1))
  return mat
}

function getPooledDeskStandingLegsGeometry(frameCfg) {
  const key = `${frameCfg.variant}:${frameCfg.damagedCorner || 'none'}`
  return getPooledPropGeometry(`desk_broken:legs:${key}`, () => {
    const parts = []
    for (let i = 0; i < frameCfg.standingKeys.length; i += 1) {
      const k = frameCfg.standingKeys[i]
      const c = DESK_CORNER_LEG_COORDS[k]
      const topSocket = evalDeskFramePoint(frameCfg, c.lx, -0.014, c.lz)
      const legH = Math.max(0.12, topSocket.y)
      if (frameCfg.bentLegKey === k) {
        const splayX = c.lx + Math.sign(c.lx) * 0.045
        const splayZ = c.lz + Math.sign(c.lz) * 0.035
        const midY = legH * 0.48
        const midX = (topSocket.x + splayX) * 0.5 + Math.sign(c.lx) * 0.02
        const midZ = (topSocket.z + splayZ) * 0.5
        parts.push(
          createAlignedCylinderBetween(
            0.019,
            0.019,
            4,
            new THREE.Vector3(topSocket.x, topSocket.y, topSocket.z),
            new THREE.Vector3(midX, midY, midZ),
            0.018
          ),
          createAlignedCylinderBetween(
            0.019,
            0.019,
            4,
            new THREE.Vector3(midX, midY, midZ),
            new THREE.Vector3(splayX, 0.008, splayZ),
            0.018
          ),
          createBoxPart(0.066, 0.012, 0.066, { x: splayX, y: 0.006, z: splayZ })
        )
      } else {
        parts.push(
          createBoxPart(0.038, legH, 0.038, { x: topSocket.x, y: legH * 0.5, z: topSocket.z }),
          createBoxPart(0.066, 0.012, 0.066, { x: topSocket.x, y: 0.006, z: topSocket.z })
        )
      }
    }
    return mergePartGeometries(parts)
  })
}

function getPooledDeskSnappedStubsGeometry(stubCorners) {
  const key = stubCorners.join('_')
  return getPooledPropGeometry(`desk_broken:stubs:${key}`, () => {
    const parts = []
    for (let i = 0; i < stubCorners.length; i += 1) {
      const k = stubCorners[i]
      const c = DESK_CORNER_LEG_COORDS[k]
      if (!c) continue
      const sx = Math.sign(c.lx)
      const sz = Math.sign(c.lz)
      const stubLen = i % 2 === 0 ? 0.13 : 0.1
      parts.push(
        createBoxPart(0.036, stubLen, 0.036, {
          x: c.lx - sx * 0.015,
          y: -0.025 - stubLen * 0.48,
          z: c.lz - sz * 0.005,
          rx: sz * 0.09,
          rz: -sx * 0.17,
        }),
        // Jagged sheared tip flange at stub bottom
        createBoxPart(0.042, 0.018, 0.022, {
          x: c.lx - sx * 0.022,
          y: -0.025 - stubLen * 0.94,
          z: c.lz - sz * 0.008,
          ry: 0.45,
          rz: sx * 0.25,
        })
      )
    }
    return mergePartGeometries(parts)
  })
}

function getPooledDeskBrokenLegGeometry(pose) {
  return getPooledPropGeometry(`desk_broken:broken_leg:${pose}`, () => {
    const buildSingleFloorLeg = (xOff, zOff, ry) => {
      const merged = mergePartGeometries([
        createBoxPart(0.038, 0.54, 0.038, { y: 0 }),
        createBoxPart(0.066, 0.012, 0.066, { y: -0.264 }),
        // Splintered/sheared top break bevel
        createBoxPart(0.034, 0.04, 0.022, { y: 0.28, rz: 0.35 }),
      ])
      merged.rotateX(Math.PI / 2)
      merged.rotateY(ry)
      merged.computeBoundingBox()
      merged.translate(xOff, -merged.boundingBox.min.y, zOff)
      return merged
    }

    if (pose === 'double_right_floor' || pose === 'double_left_floor') {
      const sideSign = pose === 'double_right_floor' ? 1 : -1
      const legA = buildSingleFloorLeg(sideSign * 0.18, 0.09, sideSign * 0.48)
      const legB = buildSingleFloorLeg(-sideSign * 0.06, -0.04, -sideSign * 0.62)
      const combined = mergeIndexedGeometries([legA, legB])
      legA.dispose()
      legB.dispose()
      return combined
    }
    if (pose === 'fl_floor') {
      return buildSingleFloorLeg(-0.14, 0.12, -0.68)
    }
    if (pose === 'rear_left_floor') {
      return buildSingleFloorLeg(-0.08, 0.06, 0.36)
    }
    if (pose === 'rear_right_floor') {
      return buildSingleFloorLeg(0.14, 0.05, -0.34)
    }
    // 'fr_floor'
    return buildSingleFloorLeg(0.28, 0.06, 0.55)
  })
}

function resolveDeskTopLocalMatrix(frameCfg) {
  const mat = new THREE.Matrix4()
  _propHelperEuler.set(frameCfg.topTiltX, 0, frameCfg.topTiltZ, 'XYZ')
  _propHelperQuat.setFromEuler(_propHelperEuler)
  _propHelperVec.set(0, frameCfg.topPivotY, 0)
  mat.compose(_propHelperVec, _propHelperQuat, new THREE.Vector3(1, 1, 1))
  return mat
}

function resolveDeskPaperPlacementMatrix(topMatrix, spec, yLift = 0.0006) {
  const rel = new THREE.Matrix4()
  _propHelperEuler.set(spec.rx || 0, spec.ry || 0, spec.rz || 0, 'XYZ')
  _propHelperQuat.setFromEuler(_propHelperEuler)
  _propHelperVec.set(spec.x, DESK_TOP_HALF_HEIGHT + yLift, spec.z)
  rel.compose(_propHelperVec, _propHelperQuat, new THREE.Vector3(1, 1, 1))
  return new THREE.Matrix4().multiplyMatrices(topMatrix, rel)
}

function resolveWarpedPlankPaperPlacementMatrix(topMatrix, plankCx, plankCz, plankRx, plankRz, localX, localZ, ry) {
  const plankFrame = new THREE.Matrix4()
  _propHelperEuler.set(plankRx, 0, plankRz, 'XYZ')
  _propHelperQuat.setFromEuler(_propHelperEuler)
  _propHelperVec.set(plankCx, 0, plankCz)
  plankFrame.compose(_propHelperVec, _propHelperQuat, new THREE.Vector3(1, 1, 1))

  const onPlank = new THREE.Matrix4()
  _propHelperEuler.set(0, ry, 0, 'XYZ')
  _propHelperQuat.setFromEuler(_propHelperEuler)
  _propHelperVec.set(localX - plankCx, 0.0226, localZ - plankCz)
  onPlank.compose(_propHelperVec, _propHelperQuat, new THREE.Vector3(1, 1, 1))

  return new THREE.Matrix4().multiplyMatrices(topMatrix, plankFrame).multiply(onPlank)
}

function getBrokenDeskDescriptorParts(desc = null) {
  const variant = desc?.variant || 'front_right_broken'
  const damagedCorner = desc?.damagedCorner || (variant === 'front_left_broken' ? 'FL' : 'FR')
  const drawerState = desc?.drawerState || 'closed'
  const damageStyle = desc?.damageStyle || 'pre_cracked'
  const paperLayoutIdx = Number.isInteger(desc?.paperLayout) ? Math.abs(desc.paperLayout) % DESK_PAPER_LAYOUTS.length : 0

  const frameCfg = resolveDeskFrameConfig(variant, damagedCorner)
  const topMatrix = resolveDeskTopLocalMatrix(frameCfg)
  const topStyleKey = resolveDeskTopStyleKey(variant, damagedCorner, damageStyle)

  const topGeo = getPooledDeskTopGeometry(topStyleKey)
  const nailsGeo = getPooledDeskNailsGeometry(variant, damagedCorner)
  const apronGeo = getPooledDeskApronGeometry(variant)
  const drawerGeo = getPooledDeskDrawerGeometry(drawerState)
  const drawerRel = getDeskDrawerRelativeMatrix(drawerState)
  const drawerLocalMatrix = new THREE.Matrix4().multiplyMatrices(topMatrix, drawerRel)
  const standingLegsGeo = getPooledDeskStandingLegsGeometry(frameCfg)

  const paperGeoA = getPooledPropGeometry('desk_broken:paper_a', () =>
    createCreasedPaperGeometry(0.26, 0.19, 0.005, 0.007)
  )
  const paperGeoB = getPooledPropGeometry('desk_broken:paper_b', () =>
    createCreasedPaperGeometry(0.23, 0.17, 0.005, 0.006)
  )
  const folderGeo = getPooledPropGeometry('desk_broken:folder', () =>
    mergePartGeometries([
      createBoxPart(0.27, 0.008, 0.2, { y: 0.004 }),
      createBoxPart(0.25, 0.005, 0.18, { x: 0.015, y: 0.01, rz: 0.02, ry: 0.08 }),
    ])
  )

  const basePaperCfg = DESK_PAPER_LAYOUTS[paperLayoutIdx]
  let p1Matrix
  let p2Matrix
  let folderMatrix

  // Keep papers & central green folder cleanly flush on solid plank geometry on split or steeply collapsed tops
  if (variant === 'warped_split_top') {
    p1Matrix = resolveWarpedPlankPaperPlacementMatrix(topMatrix, 0, -0.175, -0.022, 0.014, -0.24, -0.17, 0.28)
    p2Matrix = resolveWarpedPlankPaperPlacementMatrix(topMatrix, -0.06, 0.175, 0.026, -0.022, 0.16, 0.17, -0.44)
    folderMatrix = resolveWarpedPlankPaperPlacementMatrix(topMatrix, 0, -0.175, -0.022, 0.014, 0.05, -0.16, 0.12)
  } else if (variant === 'two_leg_collapsed') {
    const lowSide = damagedCorner === 'left_side' ? -1 : 1
    p1Matrix = resolveDeskPaperPlacementMatrix(topMatrix, { x: lowSide * 0.22, z: 0.13, ry: 0.62, rx: 0, rz: 0 })
    p2Matrix = resolveDeskPaperPlacementMatrix(topMatrix, { x: lowSide * 0.36, z: -0.12, ry: -0.45, rx: 0, rz: 0 })
    folderMatrix = resolveDeskPaperPlacementMatrix(topMatrix, { x: lowSide * 0.11, z: -0.01, ry: 0.22, rx: 0, rz: 0 })
  } else {
    p1Matrix = resolveDeskPaperPlacementMatrix(topMatrix, basePaperCfg.p1)
    p2Matrix = resolveDeskPaperPlacementMatrix(topMatrix, basePaperCfg.p2)
    folderMatrix = resolveDeskPaperPlacementMatrix(topMatrix, basePaperCfg.folder)
  }

  const parts = [
    {
      name: 'desk-top',
      geometry: topGeo,
      materialKey: 'deskWood',
      castShadow: true,
      localMatrix: topMatrix,
    },
    {
      name: 'desk-nails',
      geometry: nailsGeo,
      materialKey: 'rustyMetal',
      castShadow: false,
      localMatrix: topMatrix,
    },
    {
      name: 'desk-apron',
      geometry: apronGeo,
      materialKey: 'darkSteel',
      castShadow: true,
      localMatrix: topMatrix,
    },
    {
      name: 'desk-drawer',
      geometry: drawerGeo,
      materialKey: 'darkSteel',
      castShadow: true,
      localMatrix: drawerLocalMatrix,
    },
    {
      name: 'desk-legs-standing',
      geometry: standingLegsGeo,
      materialKey: 'rustyMetal',
      castShadow: true,
      localMatrix: new THREE.Matrix4(),
    },
  ]

  if (frameCfg.stubCorners.length > 0) {
    parts.push({
      name: 'desk-snapped-stub',
      geometry: getPooledDeskSnappedStubsGeometry(frameCfg.stubCorners),
      materialKey: 'rustyMetal',
      castShadow: true,
      localMatrix: topMatrix,
    })
  }

  if (frameCfg.brokenLegPose && frameCfg.brokenLegPose !== 'none') {
    parts.push({
      name: 'desk-broken-leg',
      geometry: getPooledDeskBrokenLegGeometry(frameCfg.brokenLegPose),
      materialKey: 'rustyMetal',
      castShadow: true,
      localMatrix: new THREE.Matrix4(),
    })
  }

  parts.push(
    {
      name: 'desk-paper',
      geometry: paperGeoA,
      materialKey: 'paperWhite',
      castShadow: false,
      localMatrix: p1Matrix,
    },
    {
      name: 'desk-paper',
      geometry: paperGeoB,
      materialKey: 'paperWhite',
      castShadow: false,
      localMatrix: p2Matrix,
    },
    {
      name: 'desk-folder',
      geometry: folderGeo,
      materialKey: 'cabinetGreen',
      castShadow: false,
      localMatrix: folderMatrix,
    }
  )

  return parts
}

function buildBrokenDesk(materials = getEnvironmentalPropMaterials(), desc = null) {
  const group = new THREE.Group()
  group.name = 'prop-desk-broken'
  const parts = getBrokenDeskDescriptorParts(desc)
  for (let i = 0; i < parts.length; i += 1) {
    const part = parts[i]
    const mat = materials[part.materialKey] || materials.darkSteel
    const mesh = makePropMesh(part.geometry, mat, part.name)
    mesh.castShadow = Boolean(part.castShadow)
    mesh.applyMatrix4(part.localMatrix)
    group.add(mesh)
  }
  return group
}

// ---------------------------------------------------------------------------
// Broken Chair & Overturned Chair Modular Assembly (CHAIR-01..CHAIR-07)
// ---------------------------------------------------------------------------

const CHAIR_CORNER_LEG_COORDS = {
  BL: { lx: -0.175, lz: -0.165 },
  BR: { lx: 0.175, lz: -0.165 },
  FL: { lx: -0.175, lz: 0.17 },
  FR: { lx: 0.175, lz: 0.17 },
}

const chairPoseTransformCache = new Map()

function shadeChairWood(vx, vy, vz, halfW, halfD, styleTag) {
  const edgeProx = Math.max(Math.abs(vx) / Math.max(0.05, halfW), Math.abs(vz) / Math.max(0.05, halfD))
  const edgeWear = smoothstep(0.68, 1.0, edgeProx)
  const grainBand = 0.96 + 0.06 * Math.sin(vx * 36.0 + vz * 2.4)
  let tone = grainBand - edgeWear * 0.15
  if (vy < -0.01) tone *= 0.8

  if (styleTag === 'water_warped' || styleTag === 'split_plank') {
    const ring = Math.hypot(vx - 0.07, vz - 0.04)
    const stain = 1 - smoothstep(0.03, 0.14, ring)
    tone *= 1 - stain * 0.25
  } else if (styleTag === 'corner_chipped') {
    const sc = 1 - smoothstep(0.03, 0.13, Math.hypot(vx - 0.12, vz - 0.11))
    tone *= 1 - sc * 0.2
  } else {
    const sc = 1 - smoothstep(0.04, 0.14, Math.hypot(vx + 0.06, vz + 0.05))
    tone *= 1 - sc * 0.15
  }

  const c = clamp(tone, 0.54, 1.04)
  return [c, c * 0.98, c * 0.94]
}

function getPooledChairSeatGeometry(seatStyle = 'worn_aged') {
  const key =
    seatStyle === 'split_plank' ||
    seatStyle === 'corner_chipped' ||
    seatStyle === 'water_warped'
      ? seatStyle
      : 'worn_aged'

  return getPooledPropGeometry(`chair:seat:${key}`, () => {
    const colorAt = (vx, vy, vz) => shadeChairWood(vx, vy, vz, 0.2, 0.2, key)
    const splinterTint = () => [0.9, 0.85, 0.77]
    const darkTint = () => [0.54, 0.52, 0.49]

    if (key === 'split_plank') {
      return mergePartGeometries([
        createWoodVertexColorBoxPart(0.4, 0.03, 0.182, { z: -0.088, rx: -0.016, rz: 0.012, segX: 4, segZ: 2 }, colorAt),
        createWoodVertexColorBoxPart(0.39, 0.03, 0.182, { x: -0.005, z: 0.105, rx: 0.022, rz: -0.018, segX: 4, segZ: 2 }, colorAt),
        createWoodVertexColorBoxPart(0.38, 0.02, 0.034, { y: -0.008, z: 0.2, rx: 0.34, segX: 3 }, colorAt),
        // Exposed inner-wood fracture wedges along split seam
        createWoodVertexColorBoxPart(0.11, 0.014, 0.022, { x: 0.09, y: 0.008, z: 0.008, ry: 0.18, rz: -0.12 }, splinterTint),
        createWoodVertexColorBoxPart(0.08, 0.012, 0.018, { x: -0.1, y: 0.008, z: 0.006, ry: -0.24 }, splinterTint),
        createWoodVertexColorBoxPart(0.34, 0.008, 0.014, { y: 0.01, z: 0.008 }, darkTint),
      ])
    }

    if (key === 'corner_chipped') {
      return mergePartGeometries([
        createWoodVertexColorBoxPart(0.4, 0.032, 0.25, { z: -0.055, segX: 4, segZ: 2 }, colorAt),
        createWoodVertexColorBoxPart(0.28, 0.032, 0.135, { x: -0.06, z: 0.135, segX: 3, segZ: 1 }, colorAt),
        createWoodVertexColorBoxPart(0.27, 0.022, 0.034, { x: -0.06, y: -0.008, z: 0.2, rx: 0.34, segX: 3 }, colorAt),
        // Sheared front-right fracture edge & lighter exposed inner wood splinters
        createWoodVertexColorBoxPart(0.095, 0.024, 0.08, { x: 0.12, y: -0.004, z: 0.11, ry: 0.35, rz: -0.14 }, splinterTint),
        createWoodVertexColorBoxPart(0.075, 0.012, 0.02, { x: 0.105, y: 0.012, z: 0.08, ry: -0.45 }, splinterTint),
        createWoodVertexColorBoxPart(0.024, 0.006, 0.018, { x: -0.12, y: 0.015, z: 0.09 }, darkTint),
      ])
    }

    if (key === 'water_warped') {
      return mergePartGeometries([
        createWoodVertexColorBoxPart(0.205, 0.031, 0.375, { x: -0.098, z: 0.01, rx: -0.025, rz: 0.028, segX: 2, segZ: 3 }, colorAt),
        createWoodVertexColorBoxPart(0.205, 0.031, 0.375, { x: 0.098, z: 0.01, rx: 0.022, rz: -0.026, segX: 2, segZ: 3 }, colorAt),
        createWoodVertexColorBoxPart(0.39, 0.022, 0.034, { y: -0.008, z: 0.198, rx: 0.34, segX: 3 }, colorAt),
        createWoodVertexColorBoxPart(0.014, 0.008, 0.26, { y: 0.013, z: 0.01, ry: 0.04 }, darkTint),
      ])
    }

    // 'worn_aged'
    return mergePartGeometries([
      createWoodVertexColorBoxPart(0.4, 0.032, 0.38, { z: 0.01, segX: 4, segZ: 3 }, colorAt),
      createWoodVertexColorBoxPart(0.4, 0.024, 0.036, { y: -0.008, z: 0.2, rx: 0.35, segX: 3 }, colorAt),
      createWoodVertexColorBoxPart(0.024, 0.006, 0.018, { x: 0.12, y: 0.015, z: -0.07 }, darkTint),
    ])
  })
}

function getPooledChairBackrestGeometry(backrestStyle = 'two_slat_cracked') {
  const key =
    backrestStyle === 'two_slat_intact' ||
    backrestStyle === 'missing_upper_slat' ||
    backrestStyle === 'split_lower_slat' ||
    backrestStyle === 'leaning_detached'
      ? backrestStyle
      : 'two_slat_cracked'

  return getPooledPropGeometry(`chair:backrest:${key}`, () => {
    const colorAt = (vx, vy, vz) => shadeChairWood(vx, vy, vz, 0.18, 0.08, key)
    const splinterTint = () => [0.9, 0.85, 0.77]
    const darkTint = () => [0.54, 0.52, 0.49]

    if (key === 'two_slat_intact') {
      return mergePartGeometries([
        createWoodVertexColorBoxPart(0.36, 0.095, 0.026, { y: -0.078, segX: 3 }, colorAt),
        createWoodVertexColorBoxPart(0.36, 0.095, 0.026, { y: 0.082, segX: 3 }, colorAt),
      ])
    }

    if (key === 'missing_upper_slat') {
      return mergePartGeometries([
        createWoodVertexColorBoxPart(0.36, 0.095, 0.026, { y: -0.078, rz: -0.025, segX: 3 }, colorAt),
        // Splintered torn wood stubs still screwed to top ends of uprights
        createWoodVertexColorBoxPart(0.068, 0.055, 0.024, { x: -0.145, y: 0.08, rz: 0.18 }, splinterTint),
        createWoodVertexColorBoxPart(0.054, 0.048, 0.024, { x: 0.148, y: 0.084, rz: -0.24 }, splinterTint),
      ])
    }

    if (key === 'split_lower_slat') {
      return mergePartGeometries([
        createWoodVertexColorBoxPart(0.35, 0.092, 0.026, { y: 0.082, rz: -0.09, segX: 3 }, colorAt),
        createWoodVertexColorBoxPart(0.21, 0.088, 0.025, { x: -0.075, y: -0.078, rz: 0.08, segX: 2 }, colorAt),
        createWoodVertexColorBoxPart(0.09, 0.06, 0.022, { x: 0.115, y: -0.086, rz: -0.28 }, splinterTint),
        createWoodVertexColorBoxPart(0.016, 0.07, 0.026, { x: 0.03, y: -0.078 }, darkTint),
      ])
    }

    if (key === 'leaning_detached') {
      return mergePartGeometries([
        createWoodVertexColorBoxPart(0.36, 0.095, 0.026, { x: 0.02, y: -0.082, z: -0.012, rx: -0.16, ry: 0.12, rz: -0.14, segX: 3 }, colorAt),
        createWoodVertexColorBoxPart(0.34, 0.092, 0.026, { x: 0.045, y: 0.078, z: -0.038, rx: -0.22, ry: 0.18, rz: -0.22, segX: 3 }, colorAt),
        createWoodVertexColorBoxPart(0.07, 0.024, 0.018, { x: -0.12, y: 0.082, z: -0.02, ry: 0.4, rz: 0.25 }, splinterTint),
      ])
    }

    // 'two_slat_cracked'
    return mergePartGeometries([
      createWoodVertexColorBoxPart(0.36, 0.095, 0.026, { x: -0.004, y: -0.078, rz: -0.03, segX: 3 }, colorAt),
      createWoodVertexColorBoxPart(0.34, 0.095, 0.026, { x: -0.02, y: 0.084, rz: -0.19, segX: 3 }, colorAt),
      createWoodVertexColorBoxPart(0.055, 0.02, 0.022, { x: 0.11, y: 0.07, z: 0.004, rz: 0.3 }, splinterTint),
    ])
  })
}

function getPooledChairNailsGeometry(nailKey = 'standard') {
  return getPooledPropGeometry(`chair:nails:${nailKey}`, () => {
    if (nailKey === 'ovt_detached') {
      return mergePartGeometries([
        // Lower backrest stub fasteners & under-seat bracket pin only (stays within frame height)
        createCylPart(0.0045, 0.003, 0.028, 4, { x: -0.16, y: 0.055, z: -0.178, rx: 1.05, rz: 0.28 }),
        createCylPart(0.0045, 0.003, 0.028, 4, { x: 0.16, y: 0.045, z: -0.175, rx: 1.15, rz: -0.35 }),
        createCylPart(0.004, 0.003, 0.028, 4, { x: 0.165, y: -0.015, z: 0.155, rx: 0.45, rz: -0.3 }),
      ])
    }
    const parts = [
      // Slat corner rivets / fasteners on backrest uprights
      createCylPart(0.004, 0.003, 0.032, 4, { x: -0.155, y: 0.185, z: -0.19, rx: Math.PI / 2 - 0.15 }),
      createCylPart(0.004, 0.003, 0.032, 4, { x: 0.155, y: 0.335, z: -0.2, rx: Math.PI / 2 + 0.18, ry: 0.22 }),
      // Under-seat bracket pin
      createCylPart(0.004, 0.003, 0.028, 4, { x: 0.165, y: -0.015, z: 0.155, rx: 0.45, rz: -0.3 }),
    ]
    if (nailKey === 'detached') {
      parts.push(
        createCylPart(0.0045, 0.003, 0.038, 4, { x: 0.16, y: 0.19, z: -0.205, rx: 1.05, rz: -0.4 }),
        createCylPart(0.0045, 0.003, 0.038, 4, { x: -0.16, y: 0.345, z: -0.215, rx: 1.25, rz: 0.3 })
      )
    }
    return mergePartGeometries(parts)
  })
}

function getPooledChairStubGeometry(stubCorners) {
  const key = stubCorners.join('_')
  return getPooledPropGeometry(`chair:stubs:${key}`, () => {
    const parts = []
    for (let i = 0; i < stubCorners.length; i += 1) {
      const k = stubCorners[i]
      const c = CHAIR_CORNER_LEG_COORDS[k]
      if (!c) continue
      const sx = Math.sign(c.lx)
      const sz = Math.sign(c.lz)
      const stubLen = i % 2 === 0 ? 0.11 : 0.085
      parts.push(
        createCylPart(0.014, 0.011, stubLen, 6, {
          x: c.lx - sx * 0.006,
          y: -0.014 - stubLen * 0.48,
          z: c.lz - sz * 0.004,
          rx: sz * 0.11,
          rz: -sx * 0.16,
        }),
        createBoxPart(0.024, 0.014, 0.016, {
          x: c.lx - sx * 0.012,
          y: -0.014 - stubLen * 0.94,
          z: c.lz - sz * 0.006,
          ry: 0.4,
          rz: sx * 0.25,
        })
      )
    }
    return mergePartGeometries(parts)
  })
}

function getPooledChairBrokenLegGeometry(poseKey) {
  return getPooledPropGeometry(`chair:broken_leg:${poseKey}`, () => {
    const buildFloorTube = (xOff, zOff, ry, len = 0.24) => {
      const merged = mergePartGeometries([
        createCylPart(0.013, 0.012, len, 6, { y: 0 }),
        createBoxPart(0.024, 0.018, 0.015, { y: len * 0.5 + 0.002, rz: 0.35 }),
      ])
      merged.rotateX(Math.PI / 2)
      merged.rotateY(ry)
      merged.computeBoundingBox()
      merged.translate(xOff, -merged.boundingBox.min.y, zOff)
      return merged
    }

    if (poseKey === 'double_front') {
      const a = buildFloorTube(-0.1, 0.14, -0.52, 0.22)
      const b = buildFloorTube(0.11, 0.15, 0.65, 0.22)
      const combined = mergeIndexedGeometries([a, b])
      a.dispose()
      b.dispose()
      return combined
    }
    if (poseKey === 'double_left') {
      const a = buildFloorTube(-0.12, -0.06, 0.38, 0.23)
      const b = buildFloorTube(-0.13, 0.11, -0.58, 0.23)
      const combined = mergeIndexedGeometries([a, b])
      a.dispose()
      b.dispose()
      return combined
    }
    if (poseKey === 'double_right') {
      const a = buildFloorTube(0.12, -0.06, -0.38, 0.23)
      const b = buildFloorTube(0.13, 0.11, 0.58, 0.23)
      const combined = mergeIndexedGeometries([a, b])
      a.dispose()
      b.dispose()
      return combined
    }
    if (poseKey === 'ovt_x_pos') return buildFloorTube(0.14, 0.1, 1.28, 0.24)
    if (poseKey === 'ovt_x_neg') return buildFloorTube(-0.14, 0.1, -1.28, 0.24)
    if (poseKey === 'ovt_z_pos') return buildFloorTube(0.1, 0.14, 0.28, 0.24)
    if (poseKey === 'ovt_z_neg') return buildFloorTube(-0.1, -0.14, -0.28, 0.24)
    if (poseKey === 'fl') return buildFloorTube(-0.1, 0.13, -0.62, 0.23)
    if (poseKey === 'bl') return buildFloorTube(-0.12, -0.11, 0.56, 0.23)
    if (poseKey === 'br') return buildFloorTube(0.12, -0.11, -0.56, 0.23)
    return buildFloorTube(0.1, 0.13, 0.62, 0.23)
  })
}

function getPooledChairBrokenSlatGeometry(slatKey = 'upright') {
  return getPooledPropGeometry(`chair:broken_slat:${slatKey}`, () => {
    const colorAt = (vx, vy, vz) => shadeChairWood(vx, vy, vz, 0.14, 0.05, 'corner_chipped')
    const splinterTint = () => [0.9, 0.85, 0.77]
    const geo = mergePartGeometries([
      createWoodVertexColorBoxPart(0.24, 0.024, 0.082, { segX: 3 }, colorAt),
      createWoodVertexColorBoxPart(0.05, 0.016, 0.052, { x: 0.12, y: 0.002, ry: 0.3 }, splinterTint),
    ])
    if (slatKey === 'unit_floor') {
      geo.computeBoundingBox()
      const cx = (geo.boundingBox.min.x + geo.boundingBox.max.x) * 0.5
      const cz = (geo.boundingBox.min.z + geo.boundingBox.max.z) * 0.5
      geo.translate(-cx, -geo.boundingBox.min.y, -cz)
      return geo
    }
    const yRot = slatKey === 'ovt_z' ? 1.38 : slatKey === 'ovt_x' ? -0.22 : 0.32
    const xOff = slatKey === 'ovt_z' ? 0.08 : slatKey === 'ovt_x' ? -0.14 : 0.04
    const zOff = slatKey === 'ovt_z' ? 0.12 : slatKey === 'ovt_x' ? 0.1 : 0.12
    geo.rotateY(yRot)
    geo.computeBoundingBox()
    geo.translate(xOff, -geo.boundingBox.min.y, zOff)
    return geo
  })
}

function getPooledOverturnedDetachedLegGeometry(count = 1) {
  const safeCount = count === 2 ? 2 : 1
  return getPooledPropGeometry(`chair_ovt:detached_leg:${safeCount}`, () => {
    const buildTube = (xOff, zOff, ry, len) => {
      const merged = mergePartGeometries([
        createCylPart(0.013, 0.012, len, 6, { y: 0 }),
        createBoxPart(0.024, 0.018, 0.015, { y: len * 0.5 + 0.002, rz: 0.35 }),
      ])
      merged.rotateZ(Math.PI / 2)
      merged.rotateY(ry)
      merged.computeBoundingBox()
      const cx = (merged.boundingBox.min.x + merged.boundingBox.max.x) * 0.5
      const cz = (merged.boundingBox.min.z + merged.boundingBox.max.z) * 0.5
      merged.translate(xOff - cx, -merged.boundingBox.min.y, zOff - cz)
      return merged
    }
    if (safeCount === 1) {
      return buildTube(0, 0, 0.16, 0.23)
    }
    const a = buildTube(-0.04, -0.022, 0.18, 0.22)
    const b = buildTube(0.05, 0.024, -0.22, 0.21)
    const combined = mergeIndexedGeometries([a, b])
    a.dispose()
    b.dispose()
    combined.computeBoundingBox()
    return combined
  })
}

function getPooledOverturnedDetachedBackrestGeometry(backrestStyle = 'leaning_detached') {
  const safeStyle =
    backrestStyle === 'two_slat_cracked' ? 'two_slat_cracked' : 'leaning_detached'
  return getPooledPropGeometry(`chair_ovt:detached_backrest:${safeStyle}`, () => {
    const colorAt = (vx, vy, vz) => shadeChairWood(vx, vy, vz, 0.18, 0.08, safeStyle)
    const splinterTint = () => [0.9, 0.85, 0.77]
    const geo = mergePartGeometries([
      // Two detached slats + snapped end stubs lying together flat on floor
      createWoodVertexColorBoxPart(0.36, 0.095, 0.026, { x: 0.01, y: -0.075, rz: -0.08, segX: 3 }, colorAt),
      createWoodVertexColorBoxPart(0.34, 0.092, 0.026, { x: 0.03, y: 0.072, z: -0.018, rx: -0.14, ry: 0.1, rz: -0.14, segX: 3 }, colorAt),
      createWoodVertexColorBoxPart(0.065, 0.024, 0.02, { x: -0.13, y: 0.082, z: -0.01, ry: 0.35, rz: 0.25 }, splinterTint),
      createCylPart(0.012, 0.011, 0.26, 5, { x: -0.16, y: 0, z: -0.012, rz: -0.04 }),
      createCylPart(0.012, 0.011, 0.24, 5, { x: 0.165, y: 0.01, z: -0.018, rz: -0.11 }),
    ])
    geo.rotateX(Math.PI / 2 - 0.08)
    geo.rotateY(Math.PI / 2 + 0.1)
    geo.computeBoundingBox()
    const cx = (geo.boundingBox.min.x + geo.boundingBox.max.x) * 0.5
    const cz = (geo.boundingBox.min.z + geo.boundingBox.max.z) * 0.5
    geo.translate(-cx, -geo.boundingBox.min.y, -cz)
    return geo
  })
}

function getPooledOverturnedPaperGeometry(variant = 0) {
  const safeVar = variant % 2 === 0 ? 0 : 1
  return getPooledPropGeometry(`chair_ovt:paper:${safeVar}`, () => {
    if (safeVar === 0) {
      return createCreasedPaperGeometry(0.21, 0.155, 0.004, 0.007)
    }
    const p1 = createCreasedPaperGeometry(0.2, 0.15, 0.004, 0.006)
    p1.rotateY(0.28)
    p1.computeBoundingBox()
    p1.translate(-0.04, -p1.boundingBox.min.y, -0.02)

    const p2 = createCreasedPaperGeometry(0.18, 0.135, 0.004, 0.008)
    p2.rotateY(-0.46)
    p2.computeBoundingBox()
    p2.translate(0.07, -p2.boundingBox.min.y + 0.0045, 0.04)

    const merged = mergeIndexedGeometries([p1, p2])
    p1.dispose()
    p2.dispose()
    return merged
  })
}

function resolveMultiBrokenStubCorners(pairKey, primaryCorner) {
  if (pairKey === 'front_pair') return ['FL', 'FR']
  if (pairKey === 'rear_pair') return ['BL', 'BR']
  if (pairKey === 'diag_fl_br') return ['FL', 'BR']
  if (pairKey === 'diag_fr_bl') return ['FR', 'BL']
  return primaryCorner === 'FL' || primaryCorner === 'FR' ? ['FL', 'FR'] : ['BL', 'BR']
}

function resolveChairFrameConfig(desc = null, isOverturned = false) {
  if (isOverturned) {
    const fallenPose = desc?.fallenPose || desc?.variant || 'side_right'
    const damagePreset = desc?.damagePreset || 'intact_fallen'
    const corner = desc?.damagedCorner || 'FR'
    const stretcherStyle = desc?.stretcherStyle || 'intact'
    const collapseLevel =
      fallenPose === 'collapsed_splayed' ? desc?.collapseLevel || 'folded_low' : null
    const detachedBackrest =
      damagePreset === 'detached_backrest_collapsed' ||
      collapseLevel === 'crushed_detached_back' ||
      (Array.isArray(desc?.detachedParts) &&
        desc.detachedParts.includes('chair-detached-backrest'))

    let stubCorners = []
    let bentLegKey = null
    let multiBrokenCount = 0
    if (damagePreset === 'snapped_leg_floor') {
      stubCorners = [corner]
      multiBrokenCount = 1
    } else if (damagePreset === 'multi_broken_legs') {
      stubCorners = resolveMultiBrokenStubCorners(desc?.multiBrokenPair, corner)
      multiBrokenCount = stubCorners.length
    } else if (damagePreset === 'bent_frame') {
      bentLegKey = corner
    } else if (damagePreset === 'missing_slat_split_seat') {
      bentLegKey = corner
    } else if (fallenPose === 'collapsed_splayed' && stubCorners.length === 0) {
      stubCorners = [corner]
    }

    const standingKeys = ['BL', 'BR', 'FL', 'FR'].filter((k) => !stubCorners.includes(k))
    const brokenLegPose =
      multiBrokenCount >= 2 ? 'ovt_double' : multiBrokenCount === 1 ? 'ovt_single' : 'none'

    let seatTiltX = 0
    let seatTiltZ = 0
    let seatPivotY = 0.415
    let splayLegs = false

    if (fallenPose === 'collapsed_splayed') {
      splayLegs = true
      const sideSign = desc?.detachedSideSign >= 0 ? -1 : 1
      seatTiltX = collapseLevel === 'splayed_flat' ? 0.14 : -0.1
      seatTiltZ = sideSign * (collapseLevel === 'splayed_flat' ? 0.17 : 0.12)
      seatPivotY =
        collapseLevel === 'splayed_flat'
          ? 0.088
          : collapseLevel === 'crushed_detached_back'
            ? 0.108
            : 0.132
    }

    return {
      isOverturned: true,
      variant: damagePreset,
      fallenPose,
      collapseLevel,
      damagedCorner: corner,
      seatTiltX,
      seatTiltZ,
      seatPivotY,
      splayLegs,
      standingKeys,
      stubCorners,
      bentLegKey,
      stretcherStyle,
      detachedBackrest,
      brokenLegPose,
    }
  }

  const variant = desc?.variant || 'bent_front_right'
  const damagedCorner = desc?.damagedCorner || (variant === 'bent_front_left' ? 'FL' : 'FR')
  const stretcherStyle = desc?.stretcherStyle || 'bent_sagging'

  let seatTiltX = 0.04
  let seatTiltZ = -0.075
  let seatPivotY = 0.415
  let standingKeys = ['BL', 'BR', 'FL', 'FR']
  let stubCorners = []
  let bentLegKey = 'FR'
  let detachedBackrest = false
  let brokenLegPose = 'none'

  if (variant === 'intact_aged') {
    seatTiltX = 0.006
    seatTiltZ = -0.008
    seatPivotY = 0.425
    bentLegKey = null
  } else if (variant === 'bent_front_right') {
    seatTiltX = 0.042
    seatTiltZ = -0.082
    seatPivotY = 0.414
    bentLegKey = 'FR'
  } else if (variant === 'bent_front_left') {
    seatTiltX = 0.042
    seatTiltZ = 0.082
    seatPivotY = 0.414
    bentLegKey = 'FL'
  } else if (variant === 'snapped_rear_leg') {
    const isBL = damagedCorner === 'BL'
    seatTiltX = -0.062
    seatTiltZ = isBL ? 0.088 : -0.088
    seatPivotY = 0.402
    standingKeys = isBL ? ['BR', 'FL', 'FR'] : ['BL', 'FL', 'FR']
    stubCorners = [isBL ? 'BL' : 'BR']
    bentLegKey = isBL ? 'FR' : 'FL'
    brokenLegPose = isBL ? 'bl' : 'br'
  } else if (variant === 'snapped_front_leg') {
    const isFL = damagedCorner === 'FL'
    seatTiltX = 0.068
    seatTiltZ = isFL ? 0.088 : -0.088
    seatPivotY = 0.402
    standingKeys = isFL ? ['BL', 'BR', 'FR'] : ['BL', 'BR', 'FL']
    stubCorners = [isFL ? 'FL' : 'FR']
    bentLegKey = null
    brokenLegPose = isFL ? 'fl' : 'fr'
  } else if (variant === 'detached_backrest') {
    seatTiltX = 0.015
    seatTiltZ = -0.025
    seatPivotY = 0.422
    bentLegKey = 'BR'
    detachedBackrest = true
  } else if (variant === 'collapsed_partial') {
    if (damagedCorner === 'left_side') {
      seatTiltX = 0.03
      seatTiltZ = 0.48
      standingKeys = ['BR', 'FR']
      stubCorners = ['BL', 'FL']
      brokenLegPose = 'double_left'
    } else if (damagedCorner === 'right_side') {
      seatTiltX = 0.03
      seatTiltZ = -0.48
      standingKeys = ['BL', 'FL']
      stubCorners = ['BR', 'FR']
      brokenLegPose = 'double_right'
    } else {
      seatTiltX = 0.42
      seatTiltZ = 0.03
      standingKeys = ['BL', 'BR']
      stubCorners = ['FL', 'FR']
      brokenLegPose = 'double_front'
    }
    bentLegKey = null
    _propHelperEuler.set(seatTiltX, 0, seatTiltZ, 'XYZ')
    const probePts = [
      [-0.205, -0.026, -0.18],
      [0.205, -0.026, -0.18],
      [-0.205, -0.026, 0.222],
      [0.205, -0.026, 0.222],
      [-0.19, -0.036, -0.18],
      [0.19, -0.036, -0.18],
      [-0.19, -0.036, 0.185],
      [0.19, -0.036, 0.185],
      [-0.19, -0.125, -0.18],
      [0.19, -0.125, -0.18],
      [-0.19, -0.125, 0.185],
      [0.19, -0.125, 0.185],
    ]
    let minRelY = Infinity
    for (let i = 0; i < probePts.length; i += 1) {
      const p = probePts[i]
      _propHelperVec.set(p[0], p[1], p[2]).applyEuler(_propHelperEuler)
      if (_propHelperVec.y < minRelY) minRelY = _propHelperVec.y
    }
    seatPivotY = -minRelY + 0.004
  }

  return {
    isOverturned: false,
    variant,
    damagedCorner,
    seatTiltX,
    seatTiltZ,
    seatPivotY,
    standingKeys,
    stubCorners,
    bentLegKey,
    stretcherStyle,
    detachedBackrest,
    brokenLegPose,
  }
}

function evalChairSeatPoint(frameCfg, lx, ly, lz) {
  _propHelperEuler.set(frameCfg.seatTiltX, 0, frameCfg.seatTiltZ, 'XYZ')
  _propHelperVec.set(lx, ly, lz).applyEuler(_propHelperEuler)
  _propHelperVec.y += frameCfg.seatPivotY
  return new THREE.Vector3(_propHelperVec.x, _propHelperVec.y, _propHelperVec.z)
}

function resolveChairSeatMatrix(frameCfg) {
  const mat = new THREE.Matrix4()
  _propHelperEuler.set(frameCfg.seatTiltX, 0, frameCfg.seatTiltZ, 'XYZ')
  _propHelperQuat.setFromEuler(_propHelperEuler)
  _propHelperVec.set(0, frameCfg.seatPivotY, 0)
  mat.compose(_propHelperVec, _propHelperQuat, new THREE.Vector3(1, 1, 1))
  return mat
}

function resolveChairBackrestMatrix(seatMatrix, detachedBackrest = false) {
  const rel = new THREE.Matrix4()
  if (detachedBackrest) {
    _propHelperEuler.set(-0.24, 0.12, -0.14, 'XYZ')
    _propHelperQuat.setFromEuler(_propHelperEuler)
    _propHelperVec.set(0.015, 0.25, -0.215)
  } else {
    _propHelperEuler.set(-0.08, 0, 0, 'XYZ')
    _propHelperQuat.setFromEuler(_propHelperEuler)
    _propHelperVec.set(0, 0.265, -0.188)
  }
  rel.compose(_propHelperVec, _propHelperQuat, new THREE.Vector3(1, 1, 1))
  return new THREE.Matrix4().multiplyMatrices(seatMatrix, rel)
}

function getPooledChairFrameGeometry(frameCfg) {
  const poolKey = frameCfg.isOverturned
    ? [
        'ovt',
        frameCfg.variant,
        frameCfg.collapseLevel || 'std',
        frameCfg.stubCorners.join('_') || 'all4',
        frameCfg.damagedCorner || 'none',
        frameCfg.stretcherStyle,
        frameCfg.detachedBackrest ? 'noBack' : 'withBack',
      ].join(':')
    : [
        'up',
        frameCfg.variant,
        frameCfg.damagedCorner || 'none',
        frameCfg.stretcherStyle,
      ].join(':')

  return getPooledPropGeometry(`chair:frame:${poolKey}`, () => {
    const seatMatrix = resolveChairSeatMatrix(frameCfg)
    const boxInSeat = (w, h, d, lx, ly, lz) => {
      const geo = new THREE.BoxGeometry(w, h, d)
      _partMat4.makeTranslation(lx, ly, lz)
      geo.applyMatrix4(_partMat4)
      geo.applyMatrix4(seatMatrix)
      return [geo, {}]
    }

    const parts = [
      // Under-seat perimeter steel frame rails
      boxInSeat(0.36, 0.022, 0.022, 0, -0.022, -0.165),
      boxInSeat(0.36, 0.022, 0.022, 0, -0.022, 0.17),
      boxInSeat(0.022, 0.022, 0.35, -0.175, -0.022, 0.002),
      boxInSeat(0.022, 0.022, 0.35, 0.175, -0.022, 0.002),
    ]

    for (let i = 0; i < frameCfg.standingKeys.length; i += 1) {
      const k = frameCfg.standingKeys[i]
      const c = CHAIR_CORNER_LEG_COORDS[k]
      const topPt = evalChairSeatPoint(frameCfg, c.lx, -0.02, c.lz)
      if (frameCfg.splayLegs) {
        const sx = Math.sign(c.lx)
        const sz = Math.sign(c.lz)
        const spread = frameCfg.collapseLevel === 'splayed_flat' ? 0.15 : 0.1
        const botPt = new THREE.Vector3(c.lx + sx * spread, 0, c.lz + sz * spread)
        parts.push(
          createAlignedCylinderBetween(0.014, 0.012, 6, topPt, botPt, 0.013)
        )
      } else if (frameCfg.bentLegKey === k) {
        const splayX = c.lx + Math.sign(c.lx) * 0.032
        const splayZ = c.lz + Math.sign(c.lz) * 0.055
        const midPt = new THREE.Vector3(
          (topPt.x + splayX) * 0.5 + Math.sign(c.lx) * 0.015,
          topPt.y * 0.5,
          (topPt.z + splayZ) * 0.5 + Math.sign(c.lz) * 0.014
        )
        parts.push(
          createAlignedCylinderBetween(0.014, 0.013, 6, topPt, midPt, 0.013),
          createAlignedCylinderBetween(0.013, 0.012, 6, midPt, new THREE.Vector3(splayX, 0, splayZ), 0.012)
        )
      } else {
        const legH = Math.max(0.08, topPt.y)
        parts.push(
          createCylPart(0.014, 0.012, legH, 6, { x: topPt.x, y: legH * 0.5, z: topPt.z })
        )
      }
    }

    // Backrest uprights anchored into rear seat corners (snapped short stubs if backrest detached on overturned chair)
    const blBackBot = evalChairSeatPoint(frameCfg, -0.16, -0.012, -0.165)
    const brBackBot = evalChairSeatPoint(frameCfg, 0.16, -0.012, -0.165)
    if (frameCfg.isOverturned && frameCfg.detachedBackrest) {
      const blStubTop = evalChairSeatPoint(frameCfg, -0.16, 0.095, -0.185)
      const brStubTop = evalChairSeatPoint(frameCfg, 0.16, 0.075, -0.18)
      parts.push(
        createAlignedCylinderBetween(0.012, 0.013, 6, blStubTop, blBackBot, 0.012),
        createAlignedCylinderBetween(0.012, 0.013, 6, brStubTop, brBackBot, 0.012)
      )
    } else {
      const blBackTop = evalChairSeatPoint(
        frameCfg,
        -0.16,
        0.43,
        frameCfg.detachedBackrest ? -0.215 : -0.205
      )
      const brBackTop = evalChairSeatPoint(
        frameCfg,
        0.16,
        frameCfg.detachedBackrest ? 0.39 : 0.425,
        frameCfg.detachedBackrest ? -0.24 : -0.205
      )
      parts.push(
        createAlignedCylinderBetween(0.013, 0.013, 6, blBackTop, blBackBot, 0.013),
        createAlignedCylinderBetween(0.013, 0.013, 6, brBackTop, brBackBot, 0.013)
      )
    }

    // Cross-stretchers with intact, bent, or snapped-dangling variations
    const stretcherY = Math.min(0.155, frameCfg.seatPivotY * 0.36)
    if (frameCfg.stretcherStyle === 'bent_sagging') {
      const kL = new THREE.Vector3(-0.175, stretcherY, -0.165)
      const kMid = new THREE.Vector3(0, stretcherY - 0.042, -0.165)
      const kR = new THREE.Vector3(0.175, stretcherY, -0.165)
      parts.push(
        createAlignedCylinderBetween(0.0085, 0.0085, 5, kL, kMid, 0.008),
        createAlignedCylinderBetween(0.0085, 0.0085, 5, kMid, kR, 0.008),
        createCylPart(0.0085, 0.0085, 0.33, 5, { x: -0.175, y: stretcherY, z: 0.002, rx: Math.PI / 2 })
      )
    } else if (frameCfg.stretcherStyle === 'snapped_dangling') {
      const hinge = new THREE.Vector3(-0.175, stretcherY, -0.165)
      const tip = new THREE.Vector3(-0.02, Math.max(0.015, stretcherY - 0.115), -0.145)
      parts.push(
        createAlignedCylinderBetween(0.0085, 0.0085, 5, hinge, tip, 0.008),
        createCylPart(0.0085, 0.0085, 0.21, 5, { x: -0.175, y: stretcherY, z: -0.055, rx: Math.PI / 2 })
      )
    } else {
      parts.push(
        createCylPart(0.0085, 0.0085, 0.35, 5, { x: 0, y: stretcherY, z: -0.165, rz: Math.PI / 2 }),
        createCylPart(0.0085, 0.0085, 0.33, 5, { x: -0.175, y: stretcherY, z: 0.002, rx: Math.PI / 2 })
      )
    }

    return mergePartGeometries(parts)
  })
}

function getBrokenChairDescriptorParts(desc = null) {
  const frameCfg = resolveChairFrameConfig(desc, false)
  const seatStyle = desc?.seatStyle || 'worn_aged'
  const backrestStyle = desc?.backrestStyle || 'two_slat_cracked'
  const detachedParts = Array.isArray(desc?.detachedParts) ? desc.detachedParts : null

  const seatGeo = getPooledChairSeatGeometry(seatStyle)
  const backGeo = getPooledChairBackrestGeometry(backrestStyle)
  const frameGeo = getPooledChairFrameGeometry(frameCfg)
  const nailsGeo = getPooledChairNailsGeometry(frameCfg.detachedBackrest ? 'detached' : 'standard')

  const seatMatrix = resolveChairSeatMatrix(frameCfg)
  const backMatrix = resolveChairBackrestMatrix(seatMatrix, frameCfg.detachedBackrest)
  const frameMatrix = new THREE.Matrix4()

  // Apply genuine wall-leaning tilt around rear foot contact edge for 'leaning_wall' layout,
  // lifting vertically by exact worst-vertex minY so rear feet never clip below y = 0.
  let leanPivotMat = null
  if (desc?.layoutMode === 'leaning_wall') {
    const leanKey = `lean:${frameCfg.variant}:${frameCfg.damagedCorner}:${seatStyle}:${backrestStyle}:${frameCfg.stretcherStyle}`
    leanPivotMat = chairPoseTransformCache.get(leanKey)
    if (!leanPivotMat) {
      const t0 = new THREE.Matrix4().makeTranslation(0, 0, -0.18)
      const rLean = new THREE.Matrix4().makeRotationX(-0.11)
      const t1 = new THREE.Matrix4().makeTranslation(0, 0, 0.18)
      const rawLean = new THREE.Matrix4().multiplyMatrices(t0, rLean).multiply(t1)
      const vLean = new THREE.Vector3()
      const triLean = [
        [seatGeo, seatMatrix],
        [backGeo, backMatrix],
        [frameGeo, frameMatrix],
      ]
      let minLeanY = Infinity
      for (let i = 0; i < triLean.length; i += 1) {
        const [geo, localM] = triLean[i]
        const comb = new THREE.Matrix4().multiplyMatrices(rawLean, localM)
        const pos = geo.attributes.position
        for (let k = 0; k < pos.count; k += 1) {
          vLean.fromBufferAttribute(pos, k).applyMatrix4(comb)
          if (vLean.y < minLeanY) minLeanY = vLean.y
        }
      }
      const liftMat = new THREE.Matrix4().makeTranslation(0, minLeanY < 0 ? -minLeanY : 0, 0)
      leanPivotMat = new THREE.Matrix4().multiplyMatrices(liftMat, rawLean)
      chairPoseTransformCache.set(leanKey, leanPivotMat)
    }
  }

  const applyLean = (m) =>
    leanPivotMat ? new THREE.Matrix4().multiplyMatrices(leanPivotMat, m) : m

  const parts = [
    {
      name: 'chair-seat',
      geometry: seatGeo,
      materialKey: 'chairWood',
      castShadow: true,
      localMatrix: applyLean(seatMatrix),
    },
    {
      name: 'chair-backrest',
      geometry: backGeo,
      materialKey: 'chairWood',
      castShadow: true,
      localMatrix: applyLean(backMatrix),
    },
    {
      name: 'chair-legs',
      geometry: frameGeo,
      materialKey: 'rustyMetal',
      castShadow: true,
      localMatrix: applyLean(frameMatrix),
    },
    {
      name: 'chair-nails',
      geometry: nailsGeo,
      materialKey: 'rustyMetal',
      castShadow: false,
      localMatrix: applyLean(seatMatrix),
    },
  ]

  if (frameCfg.stubCorners.length > 0) {
    parts.push({
      name: 'chair-snapped-stub',
      geometry: getPooledChairStubGeometry(frameCfg.stubCorners),
      materialKey: 'rustyMetal',
      castShadow: true,
      localMatrix: applyLean(seatMatrix),
    })
  }

  if (frameCfg.brokenLegPose && frameCfg.brokenLegPose !== 'none') {
    parts.push({
      name: 'chair-broken-leg',
      geometry: getPooledChairBrokenLegGeometry(frameCfg.brokenLegPose),
      materialKey: 'rustyMetal',
      castShadow: true,
      localMatrix: new THREE.Matrix4(),
    })
  }

  const spawnBrokenSlat =
    (detachedParts && detachedParts.includes('chair-broken-slat')) ||
    (backrestStyle === 'missing_upper_slat' && frameCfg.variant !== 'intact_aged')
  if (spawnBrokenSlat) {
    parts.push({
      name: 'chair-broken-slat',
      geometry: getPooledChairBrokenSlatGeometry('upright'),
      materialKey: 'chairWood',
      castShadow: true,
      localMatrix: new THREE.Matrix4(),
    })
  }

  return parts
}

function resolveOverturnedBasePoseEuler(fallenPose) {
  if (fallenPose === 'side_left') {
    return [0.03, 0.16, 1.555]
  }
  if (fallenPose === 'backward') {
    return [-1.36, 0.08, 0.06]
  }
  if (fallenPose === 'forward_tipped') {
    return [1.34, -0.09, -0.05]
  }
  // 'side_right'
  return [0.03, -0.2, -1.555]
}

function resolveOverturnedPoseTransformSpec(fallenPose, desc, frameCfg) {
  const pose = fallenPose || 'side_right'
  const subVar = Number.isInteger(desc?.poseSubVariant) ? desc.poseSubVariant : 0
  const jitterIdx = Number.isInteger(desc?.restJitterIdx) ? desc.restJitterIdx : 2
  const rj = (jitterIdx - 2) * 0.014

  if (pose === 'side_left' || pose === 'side_right') {
    const [rx, ry, rz] = resolveOverturnedBasePoseEuler(pose)
    const quat = new THREE.Quaternion().setFromEuler(
      new THREE.Euler(rx + rj * 0.4, ry + rj, rz + rj * 0.3, 'XYZ')
    )
    return { quat, limitHalfX: 0.415, limitHalfZ: 0.245, limitHeight: null }
  }
  if (pose === 'backward' || pose === 'forward_tipped') {
    const [rx, ry, rz] = resolveOverturnedBasePoseEuler(pose)
    const quat = new THREE.Quaternion().setFromEuler(
      new THREE.Euler(rx + rj * 0.3, ry + rj, rz + rj * 0.4, 'XYZ')
    )
    return { quat, limitHalfX: 0.225, limitHalfZ: 0.415, limitHeight: null }
  }
  if (pose === 'diagonal_left') {
    const quat = new THREE.Quaternion().setFromEuler(
      new THREE.Euler(
        0.66 + (subVar - 1) * 0.07 + rj * 0.3,
        0.3 + rj * 0.5,
        1.04 + (subVar === 2 ? 0.07 : 0),
        'XYZ'
      )
    )
    return { quat, limitHalfX: 0.39, limitHalfZ: 0.31, limitHeight: null }
  }
  if (pose === 'diagonal_right') {
    const quat = new THREE.Quaternion().setFromEuler(
      new THREE.Euler(
        0.66 + (subVar - 1) * 0.07 + rj * 0.3,
        -0.3 + rj * 0.5,
        -1.04 - (subVar === 2 ? 0.07 : 0),
        'XYZ'
      )
    )
    return { quat, limitHalfX: 0.39, limitHalfZ: 0.31, limitHeight: null }
  }
  if (pose === 'upside_down') {
    if (frameCfg?.detachedBackrest) {
      // Completely inverted onto seat face with all 4 legs pointing vertically upward
      const quat = new THREE.Quaternion().setFromEuler(
        new THREE.Euler(3.06 + rj * 0.3, (subVar - 1) * 0.14, 0.04 + rj * 0.4, 'XYZ')
      )
      return { quat, limitHalfX: 0.225, limitHalfZ: 0.25, limitHeight: null }
    }
    // Resting upside-down across front seat edge and backrest top rail, legs elevated at ~45 deg
    const quat = new THREE.Quaternion().setFromEuler(
      new THREE.Euler(
        2.36 + (subVar - 1) * 0.08 + rj * 0.3,
        (subVar - 1) * 0.12 + rj * 0.5,
        0.04 + rj * 0.3,
        'XYZ'
      )
    )
    return { quat, limitHalfX: 0.23, limitHalfZ: 0.34, limitHeight: null }
  }
  if (pose === 'wall_supported' || pose === 'prop_supported') {
    const quat =
      subVar === 1
        ? new THREE.Quaternion().setFromEuler(
            new THREE.Euler(-0.48 + rj * 0.3, 0.42 + rj * 0.4, 0.24, 'XYZ')
          )
        : new THREE.Quaternion().setFromEuler(
            new THREE.Euler(-0.56 - subVar * 0.04 + rj * 0.3, rj * 0.5, 0.04, 'XYZ')
          )
    return {
      quat,
      limitHalfX: subVar === 1 ? 0.31 : 0.235,
      limitHalfZ: subVar === 1 ? 0.24 : 0.35,
      limitHeight: null,
    }
  }
  if (pose === 'corner_supported') {
    const quat = new THREE.Quaternion().setFromEuler(
      new THREE.Euler(
        -0.62 + rj * 0.3,
        (subVar - 1) * 0.22,
        subVar === 2 ? -0.18 : 0.18,
        'XYZ'
      )
    )
    return { quat, limitHalfX: 0.32, limitHalfZ: 0.28, limitHeight: null }
  }
  if (pose === 'collapsed_splayed') {
    const quat = new THREE.Quaternion().setFromEuler(
      new THREE.Euler(
        0.1 + rj * 0.4,
        (subVar - 1) * 0.26 + rj * 0.5,
        -0.1 + rj * 0.4,
        'XYZ'
      )
    )
    return { quat, limitHalfX: 0.32, limitHalfZ: 0.31, limitHeight: null }
  }
  if (pose === 'under_desk') {
    if (subVar === 1) {
      // Side-fallen chair rotated 90 deg around vertical Y so legs point +X/-X and width fits strictly inside knee-well
      const sideSign = desc?.detachedSideSign >= 0 ? 1 : -1
      const qSide = new THREE.Quaternion().setFromEuler(
        new THREE.Euler(0.03, 0, sideSign * 1.555, 'XYZ')
      )
      const qTurn = new THREE.Quaternion().setFromAxisAngle(
        _propUpAxis,
        sideSign * 1.48 + rj * 0.4
      )
      const quat = new THREE.Quaternion().multiplyQuaternions(qTurn, qSide)
      return { quat, limitHalfX: 0.215, limitHalfZ: 0.35, limitHeight: 0.435 }
    }
    const quat = new THREE.Quaternion().setFromEuler(
      new THREE.Euler(-1.38 + rj * 0.2, (subVar === 2 ? -0.1 : 0.08) + rj * 0.4, 0.04, 'XYZ')
    )
    return { quat, limitHalfX: 0.215, limitHalfZ: 0.35, limitHeight: 0.435 }
  }

  const [rx, ry, rz] = resolveOverturnedBasePoseEuler('side_right')
  return {
    quat: new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, 'XYZ')),
    limitHalfX: 0.415,
    limitHalfZ: 0.245,
    limitHeight: null,
  }
}

function getOverturnedPoseFitData(
  poseSpec,
  seatGeo,
  backGeo,
  frameGeo,
  includeAttachedBack,
  seatMatrix,
  backMatrix,
  frameMatrix,
  poseKey,
  extraTriList = null
) {
  const cached = chairPoseTransformCache.get(poseKey)
  if (cached) {
    return cached
  }

  const basePoseMat = new THREE.Matrix4().compose(
    new THREE.Vector3(0, 0, 0),
    poseSpec.quat,
    new THREE.Vector3(1, 1, 1)
  )

  const vTmp = new THREE.Vector3()
  const triList = [
    [seatGeo, seatMatrix],
    [frameGeo, frameMatrix],
  ]
  if (includeAttachedBack && backGeo) {
    triList.push([backGeo, backMatrix])
  }
  if (Array.isArray(extraTriList) && extraTriList.length > 0) {
    for (let e = 0; e < extraTriList.length; e += 1) {
      triList.push(extraTriList[e])
    }
  }

  let minX = Infinity
  let maxX = -Infinity
  let minY = Infinity
  let maxY = -Infinity
  let minZ = Infinity
  let maxZ = -Infinity

  for (let i = 0; i < triList.length; i += 1) {
    const [geo, localM] = triList[i]
    const comb = new THREE.Matrix4().multiplyMatrices(basePoseMat, localM)
    const pos = geo.attributes.position
    for (let k = 0; k < pos.count; k += 1) {
      vTmp.fromBufferAttribute(pos, k).applyMatrix4(comb)
      if (vTmp.x < minX) minX = vTmp.x
      if (vTmp.x > maxX) maxX = vTmp.x
      if (vTmp.y < minY) minY = vTmp.y
      if (vTmp.y > maxY) maxY = vTmp.y
      if (vTmp.z < minZ) minZ = vTmp.z
      if (vTmp.z > maxZ) maxZ = vTmp.z
    }
  }

  const halfX = (maxX - minX) * 0.5
  const halfZ = (maxZ - minZ) * 0.5
  const rawHeight = maxY - minY
  let fitRatio = Math.max(halfX / poseSpec.limitHalfX, halfZ / poseSpec.limitHalfZ)
  if (Number.isFinite(poseSpec.limitHeight) && poseSpec.limitHeight > 0) {
    fitRatio = Math.max(fitRatio, rawHeight / poseSpec.limitHeight)
  }
  const scaleFactor = fitRatio > 1 ? 1 / fitRatio : 1

  const centerX = (minX + maxX) * 0.5 * scaleFactor
  const centerZ = (minZ + maxZ) * 0.5 * scaleFactor
  const scaledMinY = minY * scaleFactor

  const groundMat = new THREE.Matrix4().compose(
    new THREE.Vector3(-centerX, -scaledMinY, -centerZ),
    new THREE.Quaternion(),
    new THREE.Vector3(scaleFactor, scaleFactor, scaleFactor)
  )
  const poseMat = new THREE.Matrix4().multiplyMatrices(groundMat, basePoseMat)

  const fittedBounds = {
    minX: -halfX * scaleFactor,
    maxX: halfX * scaleFactor,
    minY: 0,
    maxY: rawHeight * scaleFactor,
    minZ: -halfZ * scaleFactor,
    maxZ: halfZ * scaleFactor,
    scaleFactor,
  }

  const fitData = { poseMat, bounds: fittedBounds }
  chairPoseTransformCache.set(poseKey, fitData)
  return fitData
}

function getOverturnedChairDescriptorParts(desc = null) {
  const fallenPose = desc?.fallenPose || desc?.variant || 'side_right'
  const frameCfg = resolveChairFrameConfig(desc, true)
  const seatStyle = desc?.seatStyle || 'worn_aged'
  const backrestStyle = desc?.backrestStyle || 'two_slat_cracked'

  const seatGeo = getPooledChairSeatGeometry(seatStyle)
  const backGeo = getPooledChairBackrestGeometry(backrestStyle)
  const frameGeo = getPooledChairFrameGeometry(frameCfg)
  const nailsGeo = getPooledChairNailsGeometry(frameCfg.detachedBackrest ? 'ovt_detached' : 'standard')
  const stubGeo = frameCfg.stubCorners.length > 0 ? getPooledChairStubGeometry(frameCfg.stubCorners) : null

  const seatMatrix = resolveChairSeatMatrix(frameCfg)
  const backMatrix = resolveChairBackrestMatrix(seatMatrix, false)
  const frameMatrix = new THREE.Matrix4()

  const poseSpec = resolveOverturnedPoseTransformSpec(fallenPose, desc, frameCfg)
  const poseKey = [
    fallenPose,
    desc?.poseSubVariant ?? 0,
    desc?.collapseLevel || 'std',
    desc?.restJitterIdx ?? 2,
    frameCfg.variant,
    frameCfg.stubCorners.join('_') || 'all4',
    frameCfg.damagedCorner,
    frameCfg.stretcherStyle,
    frameCfg.detachedBackrest ? 'noBack' : 'withBack',
    seatStyle,
    backrestStyle,
  ].join(':')
  const fitExtras = [[nailsGeo, seatMatrix]]
  if (stubGeo) {
    fitExtras.push([stubGeo, seatMatrix])
  }
  const { poseMat, bounds } = getOverturnedPoseFitData(
    poseSpec,
    seatGeo,
    backGeo,
    frameGeo,
    !frameCfg.detachedBackrest,
    seatMatrix,
    backMatrix,
    frameMatrix,
    poseKey,
    fitExtras
  )

  const parts = [
    {
      name: 'chair-seat',
      geometry: seatGeo,
      materialKey: 'chairWood',
      castShadow: true,
      localMatrix: new THREE.Matrix4().multiplyMatrices(poseMat, seatMatrix),
    },
    {
      name: 'chair-legs',
      geometry: frameGeo,
      materialKey: 'rustyMetal',
      castShadow: true,
      localMatrix: new THREE.Matrix4().multiplyMatrices(poseMat, frameMatrix),
    },
    {
      name: 'chair-nails',
      geometry: nailsGeo,
      materialKey: 'rustyMetal',
      castShadow: false,
      localMatrix: new THREE.Matrix4().multiplyMatrices(poseMat, seatMatrix),
    },
  ]

  const sideSign = desc?.detachedSideSign !== undefined && desc.detachedSideSign < 0 ? -1 : 1
  if (frameCfg.detachedBackrest) {
    const detBackGeo = getPooledOverturnedDetachedBackrestGeometry(backrestStyle)
    detBackGeo.computeBoundingBox()
    const detBackRy = sideSign * 0.18
    const detHalfX = (detBackGeo.boundingBox.max.x - detBackGeo.boundingBox.min.x) * 0.5
    const detHalfZ = (detBackGeo.boundingBox.max.z - detBackGeo.boundingBox.min.z) * 0.5
    const detRotHalfX = Math.abs(Math.cos(detBackRy)) * detHalfX + Math.abs(Math.sin(detBackRy)) * detHalfZ
    const bx = sideSign * (Math.max(poseSpec.limitHalfX, bounds.maxX) + detRotHalfX + 0.022)
    const bz = 0.08
    const qBack = new THREE.Quaternion().setFromAxisAngle(_propUpAxis, detBackRy)
    const backFloorMat = new THREE.Matrix4().compose(
      new THREE.Vector3(bx, 0, bz),
      qBack,
      new THREE.Vector3(1, 1, 1)
    )
    parts.push({
      name: 'chair-backrest',
      geometry: detBackGeo,
      materialKey: 'chairWood',
      castShadow: true,
      localMatrix: backFloorMat,
    })
  } else {
    parts.push({
      name: 'chair-backrest',
      geometry: backGeo,
      materialKey: 'chairWood',
      castShadow: true,
      localMatrix: new THREE.Matrix4().multiplyMatrices(poseMat, backMatrix),
    })
  }

  if (stubGeo) {
    parts.push({
      name: 'chair-snapped-stub',
      geometry: stubGeo,
      materialKey: 'rustyMetal',
      castShadow: true,
      localMatrix: new THREE.Matrix4().multiplyMatrices(poseMat, seatMatrix),
    })
  }

  if (frameCfg.brokenLegPose && frameCfg.brokenLegPose !== 'none') {
    const legCount = frameCfg.brokenLegPose === 'ovt_double' ? 2 : 1
    const legGeo = getPooledOverturnedDetachedLegGeometry(legCount)
    legGeo.computeBoundingBox()
    const legRy = sideSign * 0.18
    const legHalfX = (legGeo.boundingBox.max.x - legGeo.boundingBox.min.x) * 0.5
    const legHalfZ = (legGeo.boundingBox.max.z - legGeo.boundingBox.min.z) * 0.5
    const legRotHalfZ = Math.abs(Math.sin(legRy)) * legHalfX + Math.abs(Math.cos(legRy)) * legHalfZ
    const qLeg = new THREE.Quaternion().setFromAxisAngle(_propUpAxis, legRy)
    const legX = sideSign * 0.09
    const legZ = bounds.maxZ + legRotHalfZ + 0.028
    parts.push({
      name: 'chair-broken-leg',
      geometry: legGeo,
      materialKey: 'rustyMetal',
      castShadow: true,
      localMatrix: new THREE.Matrix4().compose(
        new THREE.Vector3(legX, 0, legZ),
        qLeg,
        new THREE.Vector3(1, 1, 1)
      ),
    })
  }

  const hasBrokenSlat =
    desc?.damagePreset === 'missing_slat_split_seat' ||
    (Array.isArray(desc?.detachedParts) && desc.detachedParts.includes('chair-broken-slat'))
  if (hasBrokenSlat) {
    const slatGeo = getPooledChairBrokenSlatGeometry('unit_floor')
    slatGeo.computeBoundingBox()
    const slatRy = -sideSign * 0.28
    const slatHalfX = (slatGeo.boundingBox.max.x - slatGeo.boundingBox.min.x) * 0.5
    const slatHalfZ = (slatGeo.boundingBox.max.z - slatGeo.boundingBox.min.z) * 0.5
    const slatRotHalfZ = Math.abs(Math.sin(slatRy)) * slatHalfX + Math.abs(Math.cos(slatRy)) * slatHalfZ
    const qSlat = new THREE.Quaternion().setFromAxisAngle(_propUpAxis, slatRy)
    const slatX = -sideSign * 0.12
    const slatZ = bounds.maxZ + slatRotHalfZ + 0.032
    parts.push({
      name: 'chair-broken-slat',
      geometry: slatGeo,
      materialKey: 'chairWood',
      castShadow: true,
      localMatrix: new THREE.Matrix4().compose(
        new THREE.Vector3(slatX, 0, slatZ),
        qSlat,
        new THREE.Vector3(1, 1, 1)
      ),
    })
  }

  const hasScatteredPaper =
    Boolean(desc?.hasScatteredPaper) ||
    (Array.isArray(desc?.detachedParts) && desc.detachedParts.includes('chair-scattered-paper'))
  if (hasScatteredPaper && fallenPose !== 'under_desk') {
    const paperVar = (desc?.poseSubVariant ?? 0) % 2
    const paperGeo = getPooledOverturnedPaperGeometry(paperVar)
    paperGeo.computeBoundingBox()
    const paperRy = sideSign * 0.36
    const paperHalfX = (paperGeo.boundingBox.max.x - paperGeo.boundingBox.min.x) * 0.5
    const paperHalfZ = (paperGeo.boundingBox.max.z - paperGeo.boundingBox.min.z) * 0.5
    const paperRotHalfZ = Math.abs(Math.sin(paperRy)) * paperHalfX + Math.abs(Math.cos(paperRy)) * paperHalfZ
    const qPaper = new THREE.Quaternion().setFromAxisAngle(_propUpAxis, paperRy)
    const paperX = frameCfg.detachedBackrest ? -sideSign * 0.11 : sideSign * 0.16
    const paperZ = bounds.maxZ + paperRotHalfZ + 0.04
    parts.push({
      name: 'chair-scattered-paper',
      geometry: paperGeo,
      materialKey: 'paperWhite',
      castShadow: false,
      localMatrix: new THREE.Matrix4().compose(
        new THREE.Vector3(paperX, 0, paperZ),
        qPaper,
        new THREE.Vector3(1, 1, 1)
      ),
    })
  }

  return parts
}

const chairTipSequenceCache = new Map()

/**
 * Computes cached keyframed ground-safe tip-over trajectory metadata for a
 * `chair_broken` descriptor, landing flush on `y = 0` inside `tipOver.finalShapes`.
 */
export function resolveBrokenChairTipSequenceData(desc = null, targetPose = null, tipAxis = null) {
  const pose = targetPose || desc?.tipOver?.targetPose || 'side_right'
  const axis =
    tipAxis ||
    desc?.tipOver?.tipAxis ||
    (pose === 'side_left'
      ? 'left'
      : pose === 'backward'
        ? 'backward'
        : pose === 'forward_tipped'
          ? 'forward'
          : 'right')

  const frameCfg = resolveChairFrameConfig(desc, false)
  const seatStyle = desc?.seatStyle || 'worn_aged'
  const backrestStyle = desc?.backrestStyle || 'two_slat_cracked'

  const cacheKey = [
    'tipSeq',
    pose,
    axis,
    frameCfg.variant,
    frameCfg.damagedCorner,
    frameCfg.stretcherStyle,
    seatStyle,
    backrestStyle,
  ].join(':')
  const cached = chairTipSequenceCache.get(cacheKey)
  if (cached) return cached

  const seatGeo = getPooledChairSeatGeometry(seatStyle)
  const backGeo = getPooledChairBackrestGeometry(backrestStyle)
  const frameGeo = getPooledChairFrameGeometry(frameCfg)

  const seatMatrix = resolveChairSeatMatrix(frameCfg)
  const backMatrix = resolveChairBackrestMatrix(seatMatrix, frameCfg.detachedBackrest)
  const frameMatrix = new THREE.Matrix4()

  const [rx, ry, rz] = resolveOverturnedBasePoseEuler(pose)
  const endQuat = new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, 'XYZ'))
  const basePoseMat = new THREE.Matrix4().compose(
    new THREE.Vector3(0, 0, 0),
    endQuat,
    new THREE.Vector3(1, 1, 1)
  )

  const vTmp = new THREE.Vector3()
  const triList = [
    [seatGeo, seatMatrix],
    [backGeo, backMatrix],
    [frameGeo, frameMatrix],
  ]

  let minX = Infinity
  let maxX = -Infinity
  let minY = Infinity
  let minZ = Infinity
  let maxZ = -Infinity

  for (let i = 0; i < triList.length; i += 1) {
    const [geo, localM] = triList[i]
    const comb = new THREE.Matrix4().multiplyMatrices(basePoseMat, localM)
    const pos = geo.attributes.position
    for (let k = 0; k < pos.count; k += 1) {
      vTmp.fromBufferAttribute(pos, k).applyMatrix4(comb)
      if (vTmp.x < minX) minX = vTmp.x
      if (vTmp.x > maxX) maxX = vTmp.x
      if (vTmp.y < minY) minY = vTmp.y
      if (vTmp.z < minZ) minZ = vTmp.z
      if (vTmp.z > maxZ) maxZ = vTmp.z
    }
  }

  const isLengthZ = pose === 'backward' || pose === 'forward_tipped'
  const limitHalfX = isLengthZ ? 0.225 : 0.415
  const limitHalfZ = isLengthZ ? 0.415 : 0.245
  const halfX = (maxX - minX) * 0.5
  const halfZ = (maxZ - minZ) * 0.5
  const fitRatio = Math.max(halfX / limitHalfX, halfZ / limitHalfZ)
  const endScale = fitRatio > 1 ? 1 / fitRatio : 1

  const centerShiftX = axis === 'right' ? 0.2 : axis === 'left' ? -0.2 : 0
  const centerShiftZ = axis === 'forward' ? 0.22 : axis === 'backward' ? -0.2 : 0
  const geomCenterX = (minX + maxX) * 0.5 * endScale
  const geomCenterZ = (minZ + maxZ) * 0.5 * endScale
  const endPosX = centerShiftX - geomCenterX
  const endPosZ = centerShiftZ - geomCenterZ

  const keyCount = 9
  const liftKeysY = new Float32Array(keyCount)
  const startQuat = new THREE.Quaternion()
  const qSample = new THREE.Quaternion()
  const mSample = new THREE.Matrix4()
  const pSample = new THREE.Vector3()
  const sSample = new THREE.Vector3()

  for (let sIdx = 0; sIdx < keyCount; sIdx += 1) {
    const u = sIdx / (keyCount - 1)
    qSample.slerpQuaternions(startQuat, endQuat, u)
    const sc = 1 + (endScale - 1) * u
    sSample.set(sc, sc, sc)
    pSample.set(endPosX * u, 0, endPosZ * u)
    mSample.compose(pSample, qSample, sSample)

    let sampleMinY = Infinity
    for (let i = 0; i < triList.length; i += 1) {
      const [geo, localM] = triList[i]
      const comb = new THREE.Matrix4().multiplyMatrices(mSample, localM)
      const pos = geo.attributes.position
      for (let k = 0; k < pos.count; k += 1) {
        vTmp.fromBufferAttribute(pos, k).applyMatrix4(comb)
        if (vTmp.y < sampleMinY) sampleMinY = vTmp.y
      }
    }
    liftKeysY[sIdx] = sampleMinY < 0 ? -sampleMinY : 0
  }

  const result = {
    endQuat,
    endScale,
    endPosX,
    endPosZ,
    centerShiftX,
    centerShiftZ,
    liftKeysY,
  }
  chairTipSequenceCache.set(cacheKey, result)
  return result
}

function buildBrokenChair(materials = getEnvironmentalPropMaterials(), desc = null) {
  const group = new THREE.Group()
  group.name = 'prop-chair-broken'
  const parts = getBrokenChairDescriptorParts(desc)
  for (let i = 0; i < parts.length; i += 1) {
    const part = parts[i]
    const mat = materials[part.materialKey] || materials.rustyMetal
    const mesh = makePropMesh(part.geometry, mat, part.name)
    mesh.castShadow = Boolean(part.castShadow)
    mesh.applyMatrix4(part.localMatrix)
    group.add(mesh)
  }
  return group
}

function buildOverturnedChair(materials = getEnvironmentalPropMaterials(), desc = null) {
  const group = new THREE.Group()
  group.name = 'prop-chair-overturned'
  const parts = getOverturnedChairDescriptorParts(desc)
  for (let i = 0; i < parts.length; i += 1) {
    const part = parts[i]
    const mat = materials[part.materialKey] || materials.rustyMetal
    const mesh = makePropMesh(part.geometry, mat, part.name)
    mesh.castShadow = Boolean(part.castShadow)
    mesh.applyMatrix4(part.localMatrix)
    group.add(mesh)
  }
  return group
}

// ---------------------------------------------------------------------------
// Procedural Filing Cabinet (Upright & Overturned) — Modular Pooled Builders
// ---------------------------------------------------------------------------

const cabinetPoseTransformCache = new Map()
const cabinetDetachedDrawerPoseCache = new Map()

function shadeCabinetSteel(vx, vy, vz, damagePreset = 'aged_scratched', dentStrength = 0) {
  const n1 = Math.sin(vx * 18.5 + vy * 7.2 + vz * 13.1) * 0.5 + 0.5
  const n2 = Math.cos(vx * 9.4 - vy * 16.3 + vz * 11.7) * 0.5 + 0.5
  let r = 0.94 + (n1 - 0.5) * 0.08
  let g = 0.96 + (n2 - 0.5) * 0.08
  let b = 0.95 + (n1 - 0.5) * 0.07

  // Lower-edge damp industrial grime
  if (vy < 0.24) {
    const lowFade = 1 - Math.max(0, vy) / 0.24
    r -= lowFade * 0.14
    g -= lowFade * 0.17
    b -= lowFade * 0.18
  }

  // Rust streaks and edge oxidation
  if (
    damagePreset === 'rust_scratches' ||
    damagePreset === 'damaged_missing_base' ||
    damagePreset === 'heavy_impact_detached'
  ) {
    const rustMask = Math.max(0, n1 * n2 - 0.48) * 2.1
    const baseRust = vy < 0.2 ? (1 - vy / 0.2) * 0.55 : 0
    const rust = Math.min(1, rustMask + baseRust)
    r = r * (1 - rust * 0.22) + 0.48 * rust * 0.55
    g = g * (1 - rust * 0.42) + 0.24 * rust * 0.32
    b = b * (1 - rust * 0.52) + 0.14 * rust * 0.2
  }

  // Scratches and paint scuffs
  if (damagePreset === 'aged_scratched' || damagePreset === 'rust_scratches') {
    const scratch = Math.abs(Math.sin(vy * 38.0 + vx * 21.0 + vz * 15.0))
    if (scratch > 0.94) {
      r *= 0.78
      g *= 0.8
      b *= 0.79
    }
  }

  // Crease darkening inside dents / crushed edges
  if (dentStrength > 0.001) {
    const dFactor = Math.min(0.32, dentStrength * 12)
    r *= 1 - dFactor * 0.85
    g *= 1 - dFactor
    b *= 1 - dFactor
  }

  return [
    Math.max(0.28, Math.min(1.08, r)),
    Math.max(0.26, Math.min(1.08, g)),
    Math.max(0.25, Math.min(1.08, b)),
  ]
}

function createCabinetSteelBoxPart(
  w,
  h,
  d,
  opts = {},
  damagePreset = 'aged_scratched',
  deformFn = null
) {
  const segX = opts.segX || 1
  const segY = opts.segY || 1
  const segZ = opts.segZ || 1
  const geo = new THREE.BoxGeometry(w, h, d, segX, segY, segZ)
  const pos = geo.attributes.position
  const colors = new Float32Array(pos.count * 3)

  const px = opts.x || 0
  const py = opts.y || 0
  const pz = opts.z || 0

  for (let i = 0; i < pos.count; i += 1) {
    let lx = pos.getX(i)
    let ly = pos.getY(i)
    let lz = pos.getZ(i)
    let dentMag = 0
    if (deformFn) {
      const res = deformFn(lx, ly, lz, px + lx, py + ly, pz + lz)
      if (res) {
        lx = res[0]
        ly = res[1]
        lz = res[2]
        dentMag = res[3] || 0
        pos.setXYZ(i, lx, ly, lz)
      }
    }
    const [cr, cg, cb] = shadeCabinetSteel(
      px + lx,
      py + ly,
      pz + lz,
      damagePreset,
      dentMag
    )
    colors[i * 3] = cr
    colors[i * 3 + 1] = cg
    colors[i * 3 + 2] = cb
  }

  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3))
  if (deformFn) {
    geo.computeVertexNormals()
  }
  return [geo, opts]
}

function resolveEffectiveCabinetDrawerSlotVariant(drawerState, rawVariant = 0) {
  const safeVar = Number.isInteger(rawVariant) ? ((rawVariant % 4) + 4) % 4 : 0
  if (
    drawerState === 'detached_drawer' ||
    drawerState === 'one_hanging_out' ||
    drawerState === 'two_drawers_staggered' ||
    drawerState === 'bottom_crooked_sagging' ||
    drawerState === 'cascade_spilled_drawers' ||
    drawerState === 'jammed_cascade'
  ) {
    return safeVar
  }
  return 0
}

function resolveCabinetDrawerLayoutSpecs(
  drawerState = 'top_slightly_open',
  damagePreset = 'aged_scratched',
  drawerSlotVariant = 0
) {
  const ys = [0.19, 0.49, 0.79, 1.095]
  const slotVar = resolveEffectiveCabinetDrawerSlotVariant(drawerState, drawerSlotVariant)
  const misaligned = damagePreset === 'broken_rails_misaligned' || damagePreset === 'warped_frame'
  const dented =
    drawerState === 'bent_dented_fronts' ||
    damagePreset === 'dented_panels' ||
    damagePreset === 'heavy_impact_detached'

  const drawers = ys.map((y, idx) => ({
    idx,
    y,
    pull: 0,
    rx: misaligned ? (idx % 2 === 0 ? 0.025 : -0.02) : 0,
    ry: dented ? (idx === 1 ? 0.035 : idx === 2 ? -0.028 : 0) : 0,
    rz: misaligned ? (idx % 2 === 0 ? 0.026 : -0.024) : 0,
    present: true,
    hasHandle: true,
    handleSkew: 0,
    hasRails: false,
    hasPapers: false,
    protrudingPapers: false,
  }))

  switch (drawerState) {
    case 'all_closed':
      break
    case 'top_slightly_open':
      drawers[3].pull = 0.088
      drawers[3].hasPapers = true
      break
    case 'middle_partially_open':
      drawers[2].pull = 0.165
      drawers[2].hasPapers = true
      drawers[2].protrudingPapers = true
      drawers[2].hasRails = true
      break
    case 'bottom_crooked_sagging': {
      if (slotVar === 0) {
        drawers[0].pull = 0.115
        drawers[0].rx = 0.095
        drawers[0].rz = 0.056
        drawers[0].hasPapers = true
        drawers[0].hasRails = true
      } else if (slotVar === 1) {
        drawers[1].pull = 0.125
        drawers[1].rx = 0.088
        drawers[1].rz = -0.052
        drawers[1].hasPapers = true
        drawers[1].hasRails = true
        drawers[0].pull = 0.032
        drawers[0].rz = 0.022
      } else if (slotVar === 2) {
        drawers[0].pull = 0.124
        drawers[0].rx = 0.085
        drawers[0].rz = -0.054
        drawers[0].hasPapers = true
        drawers[0].hasRails = true
        drawers[2].pull = 0.052
        drawers[2].hasPapers = true
      } else {
        drawers[1].pull = 0.118
        drawers[1].rx = 0.09
        drawers[1].rz = 0.05
        drawers[1].hasPapers = true
        drawers[1].hasRails = true
        drawers[3].pull = 0.044
        drawers[3].rz = -0.026
      }
      break
    }
    case 'two_drawers_staggered': {
      const pairs = [
        [3, 1, 0.185, 0.095, 0.035, -0.025],
        [2, 0, 0.18, 0.105, 0.04, 0.028],
        [2, 3, 0.185, 0.112, 0.038, -0.028],
        [1, 0, 0.178, 0.092, 0.034, -0.03],
      ]
      const [primaryIdx, secondaryIdx, pPull, sPull, pRx, sRz] = pairs[slotVar]
      drawers[primaryIdx].pull = pPull
      drawers[primaryIdx].rx = pRx
      drawers[primaryIdx].hasPapers = true
      drawers[primaryIdx].protrudingPapers = true
      drawers[primaryIdx].hasRails = true
      drawers[secondaryIdx].pull = sPull
      drawers[secondaryIdx].rz = sRz
      drawers[secondaryIdx].hasPapers = true
      break
    }
    case 'one_hanging_out': {
      const configs = [
        { hang: 2, pull: 0.225, rx: 0.175, rz: -0.052, cracked: -1 },
        { hang: 3, pull: 0.215, rx: 0.15, rz: 0.048, cracked: 2 },
        { hang: 1, pull: 0.22, rx: 0.16, rz: 0.046, cracked: 0 },
        { hang: 0, pull: 0.205, rx: 0.14, rz: -0.044, cracked: 2 },
      ]
      const cfg = configs[slotVar]
      drawers[cfg.hang].pull = cfg.pull
      drawers[cfg.hang].rx = cfg.rx
      drawers[cfg.hang].rz = cfg.rz
      drawers[cfg.hang].hasPapers = true
      drawers[cfg.hang].protrudingPapers = true
      drawers[cfg.hang].hasRails = true
      if (cfg.cracked >= 0) {
        drawers[cfg.cracked].pull = 0.038
        drawers[cfg.cracked].rz = -cfg.rz * 0.45
      }
      break
    }
    case 'detached_drawer': {
      const configs = [
        { missing: 2, ajar: 3, pull: 0.028, rx: 0, rz: 0.024, nudge: -1 },
        { missing: 1, ajar: 2, pull: 0.048, rx: 0.022, rz: -0.026, nudge: 0 },
        { missing: 3, ajar: 2, pull: 0.052, rx: 0.032, rz: 0.022, nudge: 1 },
        { missing: 0, ajar: 1, pull: 0.046, rx: 0.03, rz: 0.026, nudge: 2 },
      ]
      const cfg = configs[slotVar]
      drawers[cfg.missing].present = false
      drawers[cfg.missing].hasRails = true
      drawers[cfg.ajar].pull = cfg.pull
      drawers[cfg.ajar].rx = cfg.rx
      drawers[cfg.ajar].rz = cfg.rz
      if (cfg.pull >= 0.042) {
        drawers[cfg.ajar].hasPapers = true
      }
      if (cfg.nudge >= 0) {
        drawers[cfg.nudge].pull = 0.022
        drawers[cfg.nudge].rz = -cfg.rz * 0.7
      }
      break
    }
    case 'cascade_spilled_drawers': {
      // Multiple drawers extended at staggered depths suggesting violent overturning
      const cascades = [
        [
          { idx: 3, pull: 0.222, rx: 0.078, rz: 0.026, pro: true },
          { idx: 2, pull: 0.164, rx: 0.048, rz: -0.024, pro: true },
          { idx: 1, pull: 0.096, rx: 0.022, rz: 0.02, pro: false },
          { idx: 0, pull: 0.034, rx: 0, rz: -0.018, pro: false },
        ],
        [
          { idx: 3, pull: 0.088, rx: 0.02, rz: 0.024, pro: false },
          { idx: 2, pull: 0.218, rx: 0.085, rz: -0.03, pro: true },
          { idx: 1, pull: 0.152, rx: 0.044, rz: 0.025, pro: true },
          { idx: 0, pull: 0.068, rx: 0.018, rz: -0.02, pro: false },
        ],
        [
          { idx: 3, pull: 0.042, rx: 0.01, rz: -0.022, pro: false },
          { idx: 2, pull: 0.114, rx: 0.032, rz: 0.024, pro: false },
          { idx: 1, pull: 0.172, rx: 0.056, rz: -0.028, pro: true },
          { idx: 0, pull: 0.212, rx: 0.082, rz: 0.032, pro: true },
        ],
        [
          { idx: 3, pull: 0.208, rx: 0.072, rz: -0.026, pro: true },
          { idx: 2, pull: 0.074, rx: 0.018, rz: 0.028, pro: false },
          { idx: 1, pull: 0.192, rx: 0.062, rz: -0.024, pro: true },
          { idx: 0, pull: 0.118, rx: 0.032, rz: 0.022, pro: false },
        ],
      ]
      const seq = cascades[slotVar]
      for (let k = 0; k < seq.length; k += 1) {
        const c = seq[k]
        drawers[c.idx].pull = c.pull
        drawers[c.idx].rx = c.rx
        drawers[c.idx].rz = c.rz
        if (c.pull >= 0.07) {
          drawers[c.idx].hasPapers = true
          drawers[c.idx].hasRails = c.pull >= 0.12
        }
        drawers[c.idx].protrudingPapers = c.pro
      }
      break
    }
    case 'jammed_cascade': {
      // Misaligned drawers: one trapped/wedged crookedly while adjacent drawers are displaced outward
      const jammedSets = [
        [
          { idx: 3, pull: 0.048, rx: -0.028, ry: -0.044, rz: 0.046, rails: true, papers: false },
          { idx: 2, pull: 0.184, rx: 0.066, ry: 0.032, rz: -0.042, rails: true, papers: true, pro: true },
          { idx: 1, pull: 0.032, rx: 0.02, ry: 0.042, rz: -0.036, rails: false, papers: false },
          { idx: 0, pull: 0.116, rx: 0.042, ry: -0.028, rz: 0.034, rails: true, papers: true, pro: false },
        ],
        [
          { idx: 3, pull: 0.168, rx: 0.052, ry: 0.028, rz: -0.04, rails: true, papers: true, pro: true },
          { idx: 2, pull: 0.038, rx: -0.026, ry: 0.048, rz: 0.044, rails: true, papers: false },
          { idx: 1, pull: 0.18, rx: 0.062, ry: -0.03, rz: -0.038, rails: true, papers: true, pro: true },
          { idx: 0, pull: 0.028, rx: 0.016, ry: -0.038, rz: 0.032, rails: false, papers: false },
        ],
        [
          { idx: 3, pull: 0.032, rx: 0.018, ry: 0.044, rz: -0.04, rails: false, papers: false },
          { idx: 2, pull: 0.136, rx: 0.046, ry: -0.026, rz: 0.038, rails: true, papers: true, pro: false },
          { idx: 1, pull: 0.046, rx: -0.03, ry: -0.046, rz: -0.042, rails: true, papers: false },
          { idx: 0, pull: 0.182, rx: 0.068, ry: 0.034, rz: 0.04, rails: true, papers: true, pro: true },
        ],
        [
          { idx: 3, pull: 0.184, rx: 0.062, ry: -0.03, rz: 0.038, rails: true, papers: true, pro: true },
          { idx: 2, pull: 0.042, rx: -0.028, ry: -0.048, rz: -0.044, rails: true, papers: false },
          { idx: 1, pull: 0.126, rx: 0.042, ry: 0.028, rz: 0.034, rails: true, papers: true, pro: false },
          { idx: 0, pull: 0.026, rx: 0.018, ry: 0.04, rz: -0.034, rails: false, papers: false },
        ],
      ]
      const seq = jammedSets[slotVar]
      for (let k = 0; k < seq.length; k += 1) {
        const j = seq[k]
        drawers[j.idx].pull = j.pull
        drawers[j.idx].rx = j.rx
        drawers[j.idx].ry = j.ry
        drawers[j.idx].rz = j.rz
        drawers[j.idx].hasRails = j.rails
        drawers[j.idx].hasPapers = j.papers
        drawers[j.idx].protrudingPapers = Boolean(j.pro)
        if (j.pull < 0.05) {
          drawers[j.idx].handleSkew = j.idx % 2 === 0 ? 0.24 : -0.22
        }
      }
      break
    }
    case 'bent_dented_fronts':
      drawers[3].pull = 0.018
      drawers[3].ry = -0.045
      drawers[3].rz = 0.032
      drawers[2].ry = 0.05
      drawers[2].rx = -0.035
      drawers[1].rz = -0.042
      drawers[0].pull = 0.014
      drawers[0].ry = 0.032
      break
    case 'missing_damaged_handles':
      drawers[3].hasHandle = false
      drawers[2].handleSkew = 0.36
      drawers[2].pull = 0.022
      drawers[1].hasHandle = false
      drawers[0].handleSkew = -0.28
      break
    case 'exposed_damaged_rails':
      drawers[2].pull = 0.155
      drawers[2].rx = 0.065
      drawers[2].rz = 0.045
      drawers[2].hasRails = true
      drawers[2].hasPapers = true
      drawers[1].pull = 0.06
      drawers[1].hasRails = true
      break
    case 'upward_open_drawers':
      drawers[3].pull = 0.175
      drawers[3].rx = 0.04
      drawers[3].hasPapers = true
      drawers[3].protrudingPapers = true
      drawers[3].hasRails = true
      drawers[1].pull = 0.105
      drawers[1].rz = 0.03
      drawers[1].hasPapers = true
      break
    default:
      drawers[3].pull = 0.09
      drawers[3].hasPapers = true
      break
  }

  return drawers
}

function getPooledCabinetBodyGeometry(damagePreset = 'aged_scratched') {
  return getPooledPropGeometry(`filing_cabinet:body:v2:${damagePreset}`, () => {
    const isWarped = damagePreset === 'warped_frame'
    const isDented = damagePreset === 'dented_panels' || damagePreset === 'heavy_impact_detached'
    const isCrushed = damagePreset === 'crushed_edges' || damagePreset === 'heavy_impact_detached'
    const isBentCorner = damagePreset === 'bent_corners' || damagePreset === 'heavy_impact_detached'
    const isMissingBase = damagePreset === 'damaged_missing_base'

    const shellDeform = (lx, ly, lz, wx, wy, wz) => {
      let nx = lx
      let ny = ly
      let nz = lz
      let dent = 0

      if (isWarped) {
        const yFrac = Math.max(0, wy) / 1.32
        nx += yFrac * 0.018
        nz += (wx > 0 ? 1 : -1) * yFrac * 0.011
      }
      if (isDented) {
        // Side panel inward buckle around upper-middle right wall and left lower wall
        const distR = Math.hypot(wy - 0.86, wz + 0.04)
        if (wx > 0.21 && distR < 0.26) {
          const push = (1 - distR / 0.26) * 0.028
          nx -= push
          dent = Math.max(dent, push)
        }
        const distL = Math.hypot(wy - 0.42, wz + 0.06)
        if (wx < -0.21 && distL < 0.22) {
          const push = (1 - distL / 0.22) * 0.022
          nx += push
          dent = Math.max(dent, push)
        }
      }
      if (isCrushed) {
        // Crushed top-left rear/side edge
        if (wy > 1.12 && wx < -0.1) {
          const f = ((wy - 1.12) / 0.2) * ((-wx - 0.1) / 0.16)
          ny -= f * 0.042
          nx += f * 0.026
          dent = Math.max(dent, f * 0.042)
        }
      }
      if (isBentCorner) {
        // Bent front-right top corner
        if (wy > 1.14 && wx > 0.1 && wz > 0.06) {
          const f = ((wy - 1.14) / 0.18) * ((wx - 0.1) / 0.16)
          ny -= f * 0.032
          nz -= f * 0.022
          dent = Math.max(dent, f * 0.034)
        }
      }
      if (isMissingBase && wy < 0.14 && wx > 0.06) {
        const f = ((0.14 - wy) / 0.14) * ((wx - 0.06) / 0.2)
        ny += f * 0.016
        nx -= f * 0.012
        dent = Math.max(dent, f * 0.018)
      }

      return [nx, ny, nz, dent]
    }

    const capTiltZ = isCrushed ? 0.035 : isBentCorner ? -0.028 : 0
    const capTiltX = isBentCorner ? 0.022 : 0
    const parts = [
      // Rear panel & thick side walls framing the recessed drawer bay
      createCabinetSteelBoxPart(
        0.52,
        1.28,
        0.04,
        { y: 0.67, z: -0.27, segX: 3, segY: 5, segZ: 1 },
        damagePreset,
        shellDeform
      ),
      createCabinetSteelBoxPart(
        0.032,
        1.28,
        0.5,
        { x: -0.244, y: 0.67, z: -0.04, segX: 1, segY: 5, segZ: 4 },
        damagePreset,
        shellDeform
      ),
      createCabinetSteelBoxPart(
        0.032,
        1.28,
        0.5,
        { x: 0.244, y: 0.67, z: -0.04, segX: 1, segY: 5, segZ: 4 },
        damagePreset,
        shellDeform
      ),
      // Top, bottom, and vertical front bezel rails
      createCabinetSteelBoxPart(
        0.52,
        0.042,
        0.06,
        { y: 1.29, z: 0.22, segX: 3 },
        damagePreset,
        shellDeform
      ),
      createCabinetSteelBoxPart(
        0.52,
        0.042,
        0.06,
        { y: 0.052, z: 0.22, segX: 3 },
        damagePreset,
        shellDeform
      ),
      createCabinetSteelBoxPart(
        0.026,
        1.28,
        0.055,
        { x: -0.247, y: 0.67, z: 0.222, segY: 4 },
        damagePreset,
        shellDeform
      ),
      createCabinetSteelBoxPart(
        0.026,
        1.28,
        0.055,
        { x: 0.247, y: 0.67, z: 0.222, segY: 4 },
        damagePreset,
        shellDeform
      ),
      // Top steel cap (slightly skewed when crushed/bent)
      createCabinetSteelBoxPart(
        0.53,
        0.024,
        0.55,
        { y: 1.318, z: -0.015, rx: capTiltX, rz: capTiltZ, segX: 3, segZ: 3 },
        damagePreset,
        shellDeform
      ),
    ]

    if (damagePreset === 'heavy_impact_detached') {
      // Torn/bent vertical side reinforcement strip hanging off side edge
      parts.push(
        createCabinetSteelBoxPart(
          0.014,
          0.34,
          0.032,
          { x: 0.264, y: 0.42, z: 0.12, rx: 0.08, rz: -0.14 },
          damagePreset
        )
      )
    }

    return mergePartGeometries(parts)
  })
}

function getPooledCabinetCavityAndRailsGeometry(
  damagePreset = 'aged_scratched',
  drawerState = 'top_slightly_open',
  drawerSlotVariant = 0
) {
  const effSlot = resolveEffectiveCabinetDrawerSlotVariant(drawerState, drawerSlotVariant)
  const slotSuffix = effSlot > 0 ? `:s${effSlot}` : ''
  const isMissingBase = damagePreset === 'damaged_missing_base'
  const isBrokenRails =
    damagePreset === 'broken_rails_misaligned' || damagePreset === 'heavy_impact_detached'
  const isMisaligned = damagePreset === 'broken_rails_misaligned' || damagePreset === 'warped_frame'
  const geomFlags = `${isMissingBase ? 'nb' : 'b'}_${isBrokenRails ? 'br' : 'r'}_${isMisaligned ? 'm' : 'n'}`
  return getPooledPropGeometry(`filing_cabinet:cavity:v3:${geomFlags}:${drawerState}${slotSuffix}`, () => {
    const parts = []

    // Grounded steel plinth base (y in [0, 0.034]); damaged_missing_base removes right plinth section
    if (isMissingBase) {
      parts.push(
        createBoxPart(0.31, 0.032, 0.51, { x: -0.095, y: 0.016, z: -0.02 }),
        createBoxPart(0.14, 0.018, 0.44, { x: 0.14, y: 0.009, z: -0.03, rz: -0.05 })
      )
    } else {
      parts.push(createBoxPart(0.5, 0.034, 0.52, { y: 0.017, z: -0.02 }))
    }

    // Dark recessed interior backing behind drawer bays (visible when drawers open or detach)
    parts.push(createBoxPart(0.452, 1.21, 0.02, { y: 0.66, z: -0.22 }))

    // Recessed dark seam dividers between the 4 drawer bays
    const dividerYs = [0.34, 0.64, 0.94]
    for (let i = 0; i < dividerYs.length; i += 1) {
      const skewZ = isBrokenRails ? (i % 2 === 0 ? 0.028 : -0.022) : 0
      parts.push(createBoxPart(0.468, 0.015, 0.045, { y: dividerYs[i], z: 0.212, rz: skewZ }))
    }

    // Open drawer steel trays + exposed telescoping slide rails
    const drawers = resolveCabinetDrawerLayoutSpecs(drawerState, damagePreset, effSlot)
    for (let i = 0; i < drawers.length; i += 1) {
      const d = drawers[i]
      if (d.present && d.pull > 0.035) {
        const trayLen = Math.min(0.42, d.pull + 0.16)
        const trayCenterZ = 0.24 + d.pull - trayLen * 0.5 - 0.01
        const trayBottomY = d.y - 0.1 - Math.sin(d.rx) * (d.pull * 0.35)
        const trayWallY = trayBottomY + 0.075
        // Drawer tray floor & left/right metal sidewalls
        parts.push(
          createBoxPart(0.42, 0.014, trayLen, {
            y: trayBottomY,
            z: trayCenterZ,
            rx: d.rx * 0.65,
            rz: d.rz * 0.7,
          }),
          createBoxPart(0.014, 0.145, trayLen, {
            x: -0.205,
            y: trayWallY,
            z: trayCenterZ,
            rx: d.rx * 0.65,
            rz: d.rz * 0.7,
          }),
          createBoxPart(0.014, 0.145, trayLen, {
            x: 0.205,
            y: trayWallY,
            z: trayCenterZ,
            rx: d.rx * 0.65,
            rz: d.rz * 0.7,
          })
        )
      }

      if (d.hasRails) {
        const railLen = d.present ? Math.max(0.14, d.pull + 0.06) : 0.18
        const railZ = 0.22 + railLen * 0.35 - (d.present ? 0.02 : 0.04)
        const railY = d.y - 0.06
        const bentRight = isBrokenRails || !d.present ? 0.14 : 0.04
        parts.push(
          createBoxPart(0.012, 0.018, railLen, { x: -0.222, y: railY, z: railZ, rx: d.rx * 0.5 }),
          createBoxPart(0.012, 0.018, railLen, {
            x: 0.222,
            y: railY - (isBrokenRails ? 0.012 : 0),
            z: railZ,
            rx: bentRight,
            ry: isBrokenRails ? 0.08 : 0,
          })
        )
      }
    }

    return mergePartGeometries(parts)
  })
}

function getPooledCabinetDrawersGeometry(
  damagePreset = 'aged_scratched',
  drawerState = 'top_slightly_open',
  drawerSlotVariant = 0
) {
  const effSlot = resolveEffectiveCabinetDrawerSlotVariant(drawerState, drawerSlotVariant)
  const slotSuffix = effSlot > 0 ? `:s${effSlot}` : ''
  return getPooledPropGeometry(`filing_cabinet:drawers:v2:${damagePreset}:${drawerState}${slotSuffix}`, () => {
    const drawers = resolveCabinetDrawerLayoutSpecs(drawerState, damagePreset, effSlot)
    const isDentedFront =
      drawerState === 'bent_dented_fronts' ||
      damagePreset === 'dented_panels' ||
      damagePreset === 'heavy_impact_detached'
    const parts = []

    for (let i = 0; i < drawers.length; i += 1) {
      const d = drawers[i]
      if (!d.present) continue
      const frontZ = 0.246 + d.pull
      const frontY = d.y - Math.sin(d.rx) * (d.pull * 0.4)
      const dentFn = isDentedFront
        ? (lx, ly, lz) => {
            const cx = i % 2 === 0 ? 0.08 : -0.07
            const dist = Math.hypot(lx - cx, ly)
            if (lz > 0 && dist < 0.12) {
              const push = (1 - dist / 0.12) * 0.015
              return [lx, ly, lz - push, push]
            }
            return [lx, ly, lz, 0]
          }
        : null
      parts.push(
        createCabinetSteelBoxPart(
          0.456,
          0.26,
          0.024,
          {
            y: frontY,
            z: frontZ,
            rx: d.rx,
            ry: d.ry,
            rz: d.rz,
            segX: isDentedFront ? 4 : 1,
            segY: isDentedFront ? 3 : 1,
          },
          damagePreset,
          dentFn
        )
      )
    }

    return mergePartGeometries(parts)
  })
}

function getPooledCabinetHandlesGeometry(
  damagePreset = 'aged_scratched',
  drawerState = 'top_slightly_open',
  drawerSlotVariant = 0
) {
  const effSlot = resolveEffectiveCabinetDrawerSlotVariant(drawerState, drawerSlotVariant)
  const slotSuffix = effSlot > 0 ? `:s${effSlot}` : ''
  const isMisaligned = damagePreset === 'broken_rails_misaligned' || damagePreset === 'warped_frame'
  const isDented =
    drawerState === 'bent_dented_fronts' ||
    damagePreset === 'dented_panels' ||
    damagePreset === 'heavy_impact_detached'
  const hFlags = `${isMisaligned ? 'm' : 'n'}_${isDented ? 'd' : 'c'}`
  return getPooledPropGeometry(`filing_cabinet:handles:v3:${hFlags}:${drawerState}${slotSuffix}`, () => {
    const drawers = resolveCabinetDrawerLayoutSpecs(drawerState, damagePreset, effSlot)
    const parts = []

    for (let i = 0; i < drawers.length; i += 1) {
      const d = drawers[i]
      if (!d.present) continue
      const frontZ = 0.258 + d.pull
      const frontY = d.y - Math.sin(d.rx) * (d.pull * 0.4)

      if (d.hasHandle) {
        parts.push(
          createBoxPart(0.112, 0.017, 0.019, {
            y: frontY + 0.008,
            z: frontZ + 0.01,
            rx: d.rx,
            ry: d.ry,
            rz: d.rz + d.handleSkew,
          })
        )
      }
      // Label holder bezel above handle (always attached, slightly askew if damaged)
      parts.push(
        createBoxPart(0.086, 0.042, 0.008, {
          y: frontY + 0.066,
          z: frontZ + 0.004,
          rx: d.rx,
          ry: d.ry,
          rz: d.rz + d.handleSkew * 0.45,
        })
      )
    }

    return mergePartGeometries(parts)
  })
}

function getPooledCabinetInteriorPapersGeometry(
  drawerState = 'top_slightly_open',
  storyVariant = 0
) {
  const drawers = resolveCabinetDrawerLayoutSpecs(drawerState, 'aged_scratched', 0)
  let hasAnyPapers = false
  for (let i = 0; i < drawers.length; i += 1) {
    if (drawers[i].present && drawers[i].hasPapers) {
      hasAnyPapers = true
      break
    }
  }
  if (!hasAnyPapers) return null

  const safeStory = storyVariant % 3
  return getPooledPropGeometry(`filing_cabinet:papers:v2:${drawerState}:${safeStory}`, () => {
    const parts = []

    for (let i = 0; i < drawers.length; i += 1) {
      const d = drawers[i]
      if (!d.present || !d.hasPapers) continue
      const baseZ = 0.21 + d.pull * 0.72
      const baseY = d.y + 0.01 - Math.sin(d.rx) * (d.pull * 0.35)
      const xShift = safeStory === 1 ? 0.025 : safeStory === 2 ? -0.025 : 0

      // Stacked hanging folders inside open drawer
      parts.push(
        createBoxPart(0.35, 0.175, 0.011, {
          x: xShift - 0.015,
          y: baseY,
          z: baseZ,
          rx: 0.16 + d.rx * 0.5,
          rz: 0.04 + d.rz * 0.5,
        }),
        createBoxPart(0.33, 0.185, 0.011, {
          x: xShift + 0.02,
          y: baseY + 0.008,
          z: baseZ - 0.045,
          rx: 0.22 + d.rx * 0.5,
          rz: -0.06 + d.rz * 0.5,
        })
      )

      if (safeStory !== 1) {
        parts.push(
          createBoxPart(0.31, 0.165, 0.011, {
            x: -xShift,
            y: baseY - 0.005,
            z: baseZ - 0.085,
            rx: 0.12 + d.rx * 0.5,
          })
        )
      }

      // Protruding loose sheets curling over drawer lip
      if (d.protrudingPapers) {
        parts.push(
          createBoxPart(0.22, 0.19, 0.006, {
            x: safeStory === 2 ? -0.05 : 0.045,
            y: baseY + 0.042,
            z: baseZ + 0.032,
            rx: 0.38 + d.rx * 0.6,
            ry: safeStory === 2 ? -0.14 : 0.12,
            rz: safeStory === 2 ? 0.11 : -0.09,
          })
        )
      }
    }

    return mergePartGeometries(parts)
  })
}

function getPooledCabinetInteriorContentParts(
  drawerState = 'top_slightly_open',
  drawerSlotVariant = 0,
  storyVariant = 0,
  interiorContentPreset = 'organized_aged_files'
) {
  const effSlot = resolveEffectiveCabinetDrawerSlotVariant(drawerState, drawerSlotVariant)
  const drawers = resolveCabinetDrawerLayoutSpecs(drawerState, 'aged_scratched', effSlot)
  let hasAnyContentDrawer = false
  for (let i = 0; i < drawers.length; i += 1) {
    if (drawers[i].present && (drawers[i].hasPapers || drawers[i].pull >= 0.065)) {
      hasAnyContentDrawer = true
      break
    }
  }
  if (!hasAnyContentDrawer) return []

  const safeStory = Number.isInteger(storyVariant) ? ((storyVariant % 2) + 2) % 2 : 0
  const preset = interiorContentPreset || 'organized_aged_files'
  const keyBase = `filing_cabinet:interior:v3:${drawerState}:s${effSlot}:v${safeStory}:${preset}`

  const paperParts = []
  const folderParts = []
  const ledgerParts = []
  const railParts = []

  for (let i = 0; i < drawers.length; i += 1) {
    const d = drawers[i]
    if (!d.present || (!d.hasPapers && d.pull < 0.065)) continue

    const baseZ = 0.21 + d.pull * 0.72
    const baseY = d.y + 0.008 - Math.sin(d.rx) * (d.pull * 0.35)
    const xShift = safeStory === 1 ? 0.022 : safeStory === 2 ? -0.022 : 0
    // Modulate fullness across drawers so multi-drawer cabinets are never uniformly packed
    const drawerDensity = (d.idx + safeStory) % 3
    const railLen = Math.min(0.32, Math.max(0.12, d.pull + 0.08))
    const railZ = baseZ - railLen * 0.32

    // Hanging-file steel side suspension bars
    if (preset === 'damaged_rails_displaced') {
      railParts.push(
        createBoxPart(0.01, 0.01, railLen, {
          x: -0.188,
          y: baseY + 0.048,
          z: railZ,
          rx: d.rx * 0.6 + 0.08,
          ry: 0.07,
        }),
        createBoxPart(0.01, 0.01, railLen, {
          x: 0.184,
          y: baseY + 0.032,
          z: railZ,
          rx: d.rx * 0.6 - 0.11,
          rz: 0.14,
        }),
        // Bent internal metal compressor divider
        createBoxPart(0.36, 0.135, 0.009, {
          x: xShift * 0.5,
          y: baseY - 0.01,
          z: baseZ - 0.06,
          rx: 0.34 + d.rx * 0.5,
          ry: 0.12,
          rz: -0.16,
        })
      )
    } else if (preset !== 'scattered_records' || drawerDensity === 0) {
      railParts.push(
        createBoxPart(0.008, 0.009, railLen, {
          x: -0.188,
          y: baseY + 0.056,
          z: railZ,
          rx: d.rx * 0.5,
        }),
        createBoxPart(0.008, 0.009, railLen, {
          x: 0.188,
          y: baseY + 0.056,
          z: railZ,
          rx: d.rx * 0.5,
        })
      )
    }

    if (preset === 'organized_aged_files') {
      // Neat but aged hanging folders with staggered tabs + bound archive ledger
      const folderOffsets = drawerDensity === 2 ? [0.005, -0.042] : [0.012, -0.028, -0.072]
      for (let f = 0; f < folderOffsets.length; f += 1) {
        const fz = baseZ + folderOffsets[f]
        folderParts.push(
          createBoxPart(0.365, 0.175, 0.012, {
            x: xShift * 0.4,
            y: baseY,
            z: fz,
            rx: 0.11 + f * 0.03 + d.rx * 0.45,
            rz: d.rz * 0.5,
          }),
          // Index tab along upper edge
          createBoxPart(0.082, 0.022, 0.01, {
            x: -0.11 + f * 0.105,
            y: baseY + 0.095,
            z: fz + 0.004,
            rx: 0.11 + d.rx * 0.45,
          })
        )
        paperParts.push(
          createBoxPart(0.33, 0.165, 0.009, {
            x: xShift * 0.3,
            y: baseY + 0.003,
            z: fz + 0.011,
            rx: 0.12 + f * 0.025 + d.rx * 0.45,
            rz: (f % 2 === 0 ? 0.02 : -0.02) + d.rz * 0.45,
          })
        )
      }
      if (drawerDensity !== 1) {
        ledgerParts.push(
          createBoxPart(0.32, 0.18, 0.028, {
            x: -0.015,
            y: baseY + 0.004,
            z: baseZ - 0.105,
            rx: 0.08 + d.rx * 0.4,
            rz: d.rz * 0.45,
          })
        )
      }
    } else if (preset === 'partially_emptied') {
      // Sparse slumped folders + small archival document box in one side of bay
      folderParts.push(
        createBoxPart(0.34, 0.165, 0.012, {
          x: xShift - 0.012,
          y: baseY - 0.006,
          z: baseZ - 0.015,
          rx: 0.28 + d.rx * 0.5,
          rz: -0.09 + d.rz * 0.5,
        })
      )
      paperParts.push(
        createBoxPart(0.29, 0.155, 0.01, {
          x: xShift + 0.015,
          y: baseY - 0.004,
          z: baseZ - 0.002,
          rx: 0.32 + d.rx * 0.5,
          rz: 0.06 + d.rz * 0.5,
        })
      )
      if (drawerDensity !== 2) {
        // Small archival document carton/box tucked at rear of drawer
        ledgerParts.push(
          createBoxPart(0.185, 0.125, 0.095, {
            x: safeStory === 1 ? -0.075 : 0.075,
            y: baseY - 0.025,
            z: baseZ - 0.072,
            rx: d.rx * 0.5,
            ry: safeStory === 1 ? 0.12 : -0.14,
            rz: d.rz * 0.5,
          })
        )
      }
    } else if (preset === 'overflowing_folders') {
      // Densely packed, tilted folders, binders, and protruding fanned document sheaves
      folderParts.push(
        createBoxPart(0.36, 0.185, 0.014, {
          x: -0.01,
          y: baseY + 0.012,
          z: baseZ + 0.012,
          rx: 0.24 + d.rx * 0.55,
          rz: 0.06 + d.rz * 0.5,
        }),
        createBoxPart(0.35, 0.19, 0.014, {
          x: 0.018,
          y: baseY + 0.016,
          z: baseZ - 0.03,
          rx: 0.18 + d.rx * 0.5,
          rz: -0.07 + d.rz * 0.5,
        }),
        createBoxPart(0.34, 0.175, 0.013, {
          x: -0.015,
          y: baseY + 0.006,
          z: baseZ - 0.078,
          rx: 0.14 + d.rx * 0.45,
          rz: 0.04,
        })
      )
      ledgerParts.push(
        createBoxPart(0.24, 0.195, 0.034, {
          x: safeStory === 2 ? -0.055 : 0.05,
          y: baseY + 0.022,
          z: baseZ - 0.052,
          rx: 0.22 + d.rx * 0.5,
          ry: safeStory === 2 ? -0.08 : 0.09,
          rz: safeStory === 2 ? 0.11 : -0.09,
        })
      )
      paperParts.push(
        createBoxPart(0.32, 0.175, 0.014, {
          x: xShift,
          y: baseY + 0.018,
          z: baseZ + 0.026,
          rx: 0.34 + d.rx * 0.6,
          rz: -0.08 + d.rz * 0.5,
        }),
        createBoxPart(0.24, 0.185, 0.008, {
          x: safeStory === 1 ? -0.055 : 0.05,
          y: baseY + 0.044,
          z: baseZ + 0.044,
          rx: 0.46 + d.rx * 0.6,
          ry: safeStory === 1 ? -0.16 : 0.15,
          rz: safeStory === 1 ? 0.12 : -0.11,
        })
      )
    } else if (preset === 'scattered_records') {
      // Missing dividers, tilted document bundles + flat skewed ledger lying on top
      paperParts.push(
        createBoxPart(0.28, 0.036, 0.19, {
          x: xShift - 0.02,
          y: baseY - 0.042,
          z: baseZ - 0.02,
          rx: 0.12 + d.rx * 0.5,
          ry: 0.18,
          rz: 0.09 + d.rz * 0.5,
        }),
        createBoxPart(0.25, 0.165, 0.01, {
          x: xShift + 0.035,
          y: baseY + 0.015,
          z: baseZ + 0.018,
          rx: 0.42 + d.rx * 0.6,
          ry: -0.18,
          rz: -0.14,
        })
      )
      ledgerParts.push(
        createBoxPart(0.26, 0.028, 0.18, {
          x: -xShift + 0.025,
          y: baseY - 0.012,
          z: baseZ - 0.048,
          rx: 0.22 + d.rx * 0.5,
          ry: -0.24,
          rz: -0.11 + d.rz * 0.5,
        })
      )
      if (drawerDensity === 0) {
        folderParts.push(
          createBoxPart(0.32, 0.15, 0.011, {
            x: -0.02,
            y: baseY + 0.005,
            z: baseZ - 0.075,
            rx: 0.36 + d.rx * 0.5,
            rz: 0.12,
          })
        )
      }
    } else {
      // 'damaged_rails_displaced': crooked/jammed folders, tipped box, displaced sheets
      folderParts.push(
        createBoxPart(0.34, 0.17, 0.012, {
          x: -0.018,
          y: baseY + 0.004,
          z: baseZ + 0.004,
          rx: 0.32 + d.rx * 0.5,
          ry: -0.11,
          rz: 0.15 + d.rz * 0.5,
        }),
        createBoxPart(0.31, 0.16, 0.012, {
          x: 0.024,
          y: baseY - 0.006,
          z: baseZ - 0.044,
          rx: 0.26 + d.rx * 0.5,
          ry: 0.14,
          rz: -0.13 + d.rz * 0.5,
        })
      )
      ledgerParts.push(
        createBoxPart(0.19, 0.135, 0.082, {
          x: -0.06,
          y: baseY - 0.018,
          z: baseZ - 0.078,
          rx: 0.18 + d.rx * 0.5,
          ry: 0.19,
          rz: -0.15,
        })
      )
      paperParts.push(
        createBoxPart(0.24, 0.17, 0.009, {
          x: 0.04,
          y: baseY + 0.024,
          z: baseZ + 0.028,
          rx: 0.44 + d.rx * 0.6,
          ry: 0.15,
          rz: -0.12,
        })
      )
    }

    // Extra loose protruding sheet on explicitly protruding drawers
    if (d.protrudingPapers && preset !== 'overflowing_folders') {
      paperParts.push(
        createBoxPart(0.21, 0.18, 0.006, {
          x: safeStory === 2 ? -0.048 : 0.045,
          y: baseY + 0.04,
          z: baseZ + 0.032,
          rx: 0.4 + d.rx * 0.6,
          ry: safeStory === 2 ? -0.14 : 0.13,
          rz: safeStory === 2 ? 0.11 : -0.1,
        })
      )
    }
  }

  const out = []
  if (paperParts.length > 0) {
    out.push({
      name: 'cabinet-papers',
      materialKey: 'paperWhite',
      geometry: getPooledPropGeometry(`${keyBase}:papers`, () => mergePartGeometries(paperParts)),
    })
  }
  if (folderParts.length > 0) {
    out.push({
      name: 'cabinet-folders',
      materialKey: 'cabinetGreen',
      geometry: getPooledPropGeometry(`${keyBase}:folders`, () => mergePartGeometries(folderParts)),
    })
  }
  if (ledgerParts.length > 0) {
    out.push({
      name: 'cabinet-ledgers',
      materialKey: 'weatheredWood',
      geometry: getPooledPropGeometry(`${keyBase}:ledgers`, () => mergePartGeometries(ledgerParts)),
    })
  }
  if (railParts.length > 0) {
    out.push({
      name: 'cabinet-file-rails',
      materialKey: 'darkSteel',
      geometry: getPooledPropGeometry(`${keyBase}:rails`, () => mergePartGeometries(railParts)),
    })
  }
  return out
}

function getPooledCabinetDetachedDrawerParts(
  damagePreset = 'aged_scratched',
  storyVariant = 0,
  attitude = 'upright_open'
) {
  const safeStory = Number.isInteger(storyVariant) ? ((storyVariant % 3) + 3) % 3 : 0
  const safeAtt = attitude || 'upright_open'
  const paintGeo = getPooledPropGeometry(`filing_cabinet:det_drawer_paint:${damagePreset}`, () => {
    const geo = mergePartGeometries([
      createCabinetSteelBoxPart(
        0.445,
        0.23,
        0.024,
        { y: 0.115, z: 0.188, rz: damagePreset === 'heavy_impact_detached' ? 0.03 : 0, segX: 3 },
        damagePreset
      ),
    ])
    geo.computeBoundingBox()
    geo.translate(0, -geo.boundingBox.min.y, 0)
    return geo
  })

  const trayGeo = getPooledPropGeometry(`filing_cabinet:det_drawer_tray:${damagePreset}`, () => {
    const geo = mergePartGeometries([
      // Drawer bottom, sides, and rear panel grounded cleanly at y = 0
      createBoxPart(0.42, 0.014, 0.36, { y: 0.007, z: 0 }),
      createBoxPart(0.014, 0.155, 0.36, { x: -0.203, y: 0.084, z: 0 }),
      createBoxPart(0.014, 0.155, 0.36, { x: 0.203, y: 0.084, z: 0 }),
      createBoxPart(0.42, 0.15, 0.014, { y: 0.082, z: -0.173 }),
      // Handle & label frame on front plate
      createBoxPart(0.105, 0.016, 0.018, { y: 0.125, z: 0.208, rz: 0.09 }),
      createBoxPart(0.082, 0.038, 0.008, { y: 0.175, z: 0.203 }),
    ])
    geo.computeBoundingBox()
    geo.translate(0, -geo.boundingBox.min.y, 0)
    return geo
  })

  const papersGeo = getPooledPropGeometry(
    `filing_cabinet:det_drawer_papers:v2:${safeAtt}:${safeStory}`,
    () => {
      let parts
      if (safeAtt === 'tilted_spilled') {
        parts = [
          createBoxPart(0.32, 0.145, 0.011, { x: -0.02, y: 0.105, z: 0.085, rx: 0.56, rz: 0.08 }),
          createBoxPart(0.28, 0.135, 0.009, { x: 0.035, y: 0.095, z: 0.02, rx: 0.44, rz: -0.09 }),
          createBoxPart(0.23, 0.125, 0.008, {
            x: safeStory === 1 ? -0.045 : 0.04,
            y: 0.125,
            z: 0.135,
            rx: 0.72,
            ry: safeStory === 1 ? -0.14 : 0.12,
          }),
        ]
      } else if (safeAtt === 'side_resting') {
        // Slumped papers tucked cleanly inside the drawer cavity toward one sidewall
        parts = [
          createBoxPart(0.3, 0.135, 0.011, { x: -0.03, y: 0.082, z: 0.05, rx: 0.2, rz: 0.18 }),
          createBoxPart(0.28, 0.125, 0.01, { x: -0.015, y: 0.075, z: -0.035, rx: 0.26, rz: 0.12 }),
        ]
      } else if (safeAtt === 'inverted_wedge') {
        // Compressed sheets trapped inside/near rim of inverted drawer
        parts = [
          createBoxPart(0.31, 0.012, 0.24, { x: -0.015, y: 0.145, z: 0.02, rx: 0.05, ry: 0.14 }),
          createBoxPart(0.24, 0.008, 0.18, { x: 0.045, y: 0.152, z: -0.04, rx: -0.04, ry: -0.22 }),
        ]
      } else {
        parts = [
          createBoxPart(0.33, 0.145, 0.012, { x: -0.02, y: 0.095, z: 0.06, rx: 0.28, rz: 0.05 }),
          createBoxPart(0.31, 0.14, 0.012, { x: 0.025, y: 0.09, z: -0.02, rx: 0.34, rz: -0.07 }),
          createBoxPart(0.28, 0.13, 0.01, {
            x: safeStory === 1 ? 0.04 : -0.03,
            y: 0.085,
            z: -0.09,
            rx: 0.24,
          }),
        ]
      }
      const geo = mergePartGeometries(parts)
      geo.computeBoundingBox()
      return geo
    }
  )

  const foldersGeo = getPooledPropGeometry(
    `filing_cabinet:det_drawer_folders:v2:${safeAtt}:${safeStory}`,
    () => {
      let parts
      if (safeAtt === 'tilted_spilled') {
        parts = [
          createBoxPart(0.34, 0.15, 0.013, { x: 0.01, y: 0.1, z: 0.05, rx: 0.48, rz: -0.06 }),
          createBoxPart(0.32, 0.145, 0.012, { x: -0.02, y: 0.092, z: -0.055, rx: 0.32, rz: 0.07 }),
        ]
      } else if (safeAtt === 'side_resting') {
        parts = [
          createBoxPart(0.32, 0.14, 0.013, { x: -0.025, y: 0.08, z: 0.005, rx: 0.22, rz: 0.15 }),
        ]
      } else if (safeAtt === 'inverted_wedge') {
        parts = [
          createBoxPart(0.32, 0.014, 0.23, { x: 0.01, y: 0.148, z: -0.01, ry: -0.12 }),
        ]
      } else {
        parts = [
          createBoxPart(0.345, 0.152, 0.013, { x: 0.012, y: 0.094, z: 0.022, rx: 0.26, rz: -0.04 }),
          createBoxPart(0.325, 0.146, 0.012, {
            x: safeStory === 2 ? 0.02 : -0.018,
            y: 0.088,
            z: -0.062,
            rx: 0.22,
            rz: 0.05,
          }),
        ]
      }
      const geo = mergePartGeometries(parts)
      geo.computeBoundingBox()
      return geo
    }
  )

  const ledgerGeo =
    safeStory !== 1 && safeAtt !== 'inverted_wedge'
      ? getPooledPropGeometry(`filing_cabinet:det_drawer_ledger:v2:${safeAtt}:${safeStory}`, () => {
          const geo = mergePartGeometries([
            createBoxPart(0.21, 0.13, 0.028, {
              x: safeStory === 2 ? -0.055 : 0.055,
              y: 0.082,
              z: -0.082,
              rx: safeAtt === 'tilted_spilled' ? 0.34 : 0.18,
              ry: safeStory === 2 ? 0.14 : -0.12,
            }),
          ])
          geo.computeBoundingBox()
          return geo
        })
      : null

  return { paintGeo, trayGeo, papersGeo, foldersGeo, ledgerGeo }
}

function getDetachedDrawerPoseFitData(
  attitude = 'upright_open',
  sideSign = 1,
  detParts,
  cacheKey
) {
  const cached = cabinetDetachedDrawerPoseCache.get(cacheKey)
  if (cached) return cached

  let quat
  if (attitude === 'tilted_spilled') {
    quat = new THREE.Quaternion().setFromEuler(
      new THREE.Euler(0.24, 0, sideSign * 0.15, 'XYZ')
    )
  } else if (attitude === 'side_resting') {
    quat = new THREE.Quaternion().setFromEuler(
      new THREE.Euler(0, 0, sideSign * Math.PI * 0.5, 'XYZ')
    )
  } else if (attitude === 'inverted_wedge') {
    quat = new THREE.Quaternion().setFromEuler(
      new THREE.Euler(Math.PI - 0.15, 0, sideSign * 0.07, 'XYZ')
    )
  } else {
    quat = new THREE.Quaternion()
  }

  const baseMat = new THREE.Matrix4().compose(
    new THREE.Vector3(0, 0, 0),
    quat,
    new THREE.Vector3(1, 1, 1)
  )
  const vTmp = new THREE.Vector3()
  const geos = [
    detParts.paintGeo,
    detParts.trayGeo,
    detParts.papersGeo,
    detParts.foldersGeo,
    detParts.ledgerGeo,
  ]

  let minX = Infinity
  let maxX = -Infinity
  let minY = Infinity
  let maxY = -Infinity
  let minZ = Infinity
  let maxZ = -Infinity
  for (let g = 0; g < geos.length; g += 1) {
    const geo = geos[g]
    if (!geo) continue
    const pos = geo.attributes.position
    for (let k = 0; k < pos.count; k += 1) {
      vTmp.fromBufferAttribute(pos, k).applyMatrix4(baseMat)
      if (vTmp.x < minX) minX = vTmp.x
      if (vTmp.x > maxX) maxX = vTmp.x
      if (vTmp.y < minY) minY = vTmp.y
      if (vTmp.y > maxY) maxY = vTmp.y
      if (vTmp.z < minZ) minZ = vTmp.z
      if (vTmp.z > maxZ) maxZ = vTmp.z
    }
  }

  const shiftX = -(minX + maxX) * 0.5
  const shiftZ = -(minZ + maxZ) * 0.5
  const shiftY = -minY

  const localFitMat = new THREE.Matrix4().compose(
    new THREE.Vector3(shiftX, shiftY, shiftZ),
    quat,
    new THREE.Vector3(1, 1, 1)
  )

  const fitData = {
    localFitMat,
    bounds: {
      minX: minX + shiftX,
      maxX: maxX + shiftX,
      minY: 0,
      maxY: maxY + shiftY,
      minZ: minZ + shiftZ,
      maxZ: maxZ + shiftZ,
    },
  }
  cabinetDetachedDrawerPoseCache.set(cacheKey, fitData)
  return fitData
}

function getPooledCabinetSpilledPapersGeometry(variant = 0) {
  const safeVar = variant % 3
  return getPooledPropGeometry(`filing_cabinet:spilled_papers:v2:${safeVar}`, () => {
    const p1 = createCreasedPaperGeometry(0.19, 0.145, 0.004, 0.007)
    p1.rotateY(0.22 + safeVar * 0.18)
    p1.computeBoundingBox()
    p1.translate(-0.07, -p1.boundingBox.min.y, -0.02)

    const p2 = createCreasedPaperGeometry(0.17, 0.13, 0.004, 0.008)
    p2.rotateY(-0.48 + safeVar * 0.14)
    p2.computeBoundingBox()
    p2.translate(0.08, -p2.boundingBox.min.y + 0.003, 0.035)

    const parts = [p1, p2]
    if (safeVar !== 1) {
      const p3 = createCreasedPaperGeometry(0.21, 0.155, 0.005, 0.005)
      p3.rotateY(0.65 - safeVar * 0.2)
      p3.computeBoundingBox()
      p3.translate(0.01, -p3.boundingBox.min.y, -0.055)
      parts.push(p3)
    }

    const merged = mergeIndexedGeometries(parts)
    for (let i = 0; i < parts.length; i += 1) {
      parts[i].dispose()
    }
    merged.computeBoundingBox()
    return merged
  })
}

function buildGroundedCreasedSheet(w, d, h, curl, ry, tx, tyOffset, tz) {
  const sheet = createCreasedPaperGeometry(w, d, h, curl)
  sheet.rotateY(ry)
  sheet.computeBoundingBox()
  sheet.translate(tx, -sheet.boundingBox.min.y + tyOffset, tz)
  return sheet
}

function getPooledCabinetSpillClusterParts(variant = 0) {
  const safeVar = Number.isInteger(variant) ? ((variant % 6) + 6) % 6 : 0
  const keyBase = `filing_cabinet:spill_cluster:v3:${safeVar}`
  const out = []

  // Layer 1: Loose / stacked creased papers (paperWhite)
  const paperGeo = getPooledPropGeometry(`${keyBase}:papers`, () => {
    const sheets = []
    if (safeVar === 0) {
      // fan_open_drawer: fan-shaped arc emerging from open drawer mouth
      sheets.push(
        buildGroundedCreasedSheet(0.185, 0.135, 0.004, 0.007, -0.42, -0.11, 0.0, -0.03),
        buildGroundedCreasedSheet(0.19, 0.14, 0.004, 0.006, 0.04, 0.0, 0.002, 0.04),
        buildGroundedCreasedSheet(0.175, 0.13, 0.004, 0.008, 0.52, 0.105, 0.0, -0.015),
        buildGroundedCreasedSheet(0.165, 0.125, 0.004, 0.006, -0.18, -0.03, 0.005, -0.065)
      )
    } else if (safeVar === 1) {
      // fallen_folders_binders: two loose sheets peeking under fallen folders/binder
      sheets.push(
        buildGroundedCreasedSheet(0.18, 0.13, 0.004, 0.006, 0.28, -0.08, 0.0, 0.045),
        buildGroundedCreasedSheet(0.165, 0.125, 0.004, 0.007, -0.35, 0.095, 0.002, -0.04)
      )
    } else if (safeVar === 2) {
      // detached_drawer_bundle: compact stacked document bundle + 2 stray sheets
      const bundle = new THREE.BoxGeometry(0.185, 0.024, 0.135)
      bundle.rotateY(0.24)
      bundle.computeBoundingBox()
      bundle.translate(-0.04, -bundle.boundingBox.min.y, 0.01)
      sheets.push(
        bundle,
        buildGroundedCreasedSheet(0.17, 0.125, 0.004, 0.006, -0.44, 0.09, 0.0, -0.03),
        buildGroundedCreasedSheet(0.16, 0.12, 0.004, 0.005, 0.62, -0.01, 0.025, 0.025)
      )
    } else if (safeVar === 3) {
      // scattered_overlapping_sheets: varied rotations and gentle overlap
      sheets.push(
        buildGroundedCreasedSheet(0.19, 0.14, 0.004, 0.007, 0.18, -0.095, 0.0, -0.05),
        buildGroundedCreasedSheet(0.175, 0.135, 0.004, 0.008, -0.62, 0.075, 0.002, -0.02),
        buildGroundedCreasedSheet(0.185, 0.13, 0.004, 0.006, 0.88, -0.015, 0.005, 0.05),
        buildGroundedCreasedSheet(0.16, 0.12, 0.004, 0.008, -0.24, 0.045, 0.008, 0.075),
        buildGroundedCreasedSheet(0.17, 0.125, 0.004, 0.005, 0.45, -0.06, 0.003, 0.015)
      )
    } else if (safeVar === 4) {
      // emptied_archive_spread: restrained trail of sheets fanning past fallen folders
      sheets.push(
        buildGroundedCreasedSheet(0.18, 0.135, 0.004, 0.007, -0.32, -0.105, 0.0, 0.02),
        buildGroundedCreasedSheet(0.17, 0.125, 0.004, 0.006, 0.41, 0.095, 0.002, 0.055),
        buildGroundedCreasedSheet(0.165, 0.12, 0.004, 0.007, -0.12, 0.01, 0.004, -0.07)
      )
    } else {
      // restrained_mixed_cluster: compact two-sheet cluster
      sheets.push(
        buildGroundedCreasedSheet(0.175, 0.13, 0.004, 0.006, 0.25, -0.065, 0.0, 0.025),
        buildGroundedCreasedSheet(0.165, 0.125, 0.004, 0.007, -0.45, 0.065, 0.002, -0.025)
      )
    }

    const merged = mergeIndexedGeometries(sheets)
    for (let i = 0; i < sheets.length; i += 1) {
      sheets[i].dispose()
    }
    merged.computeBoundingBox()
    return merged
  })
  out.push({ name: 'cabinet-spilled-paper', materialKey: 'paperWhite', geometry: paperGeo })

  // Layer 2: Weathered folders (cabinetGreen)
  const folderGeo = getPooledPropGeometry(`${keyBase}:folders`, () => {
    const parts = []
    if (safeVar === 0) {
      parts.push(
        createBoxPart(0.22, 0.009, 0.155, { x: 0.065, y: 0.0045, z: -0.04, ry: -0.28 }),
        createBoxPart(0.065, 0.009, 0.018, { x: 0.01, y: 0.0045, z: -0.118, ry: -0.28 })
      )
    } else if (safeVar === 1) {
      parts.push(
        createBoxPart(0.23, 0.011, 0.165, { x: -0.055, y: 0.0055, z: -0.035, ry: 0.34 }),
        createBoxPart(0.215, 0.01, 0.155, { x: 0.075, y: 0.005, z: 0.045, ry: -0.52 }),
        createBoxPart(0.21, 0.009, 0.15, { x: -0.02, y: 0.016, z: -0.015, ry: 0.12 })
      )
    } else if (safeVar === 2) {
      parts.push(
        createBoxPart(0.22, 0.01, 0.16, { x: 0.055, y: 0.005, z: 0.045, ry: 0.42 })
      )
    } else if (safeVar === 3) {
      parts.push(
        createBoxPart(0.21, 0.009, 0.15, { x: 0.02, y: 0.0045, z: -0.055, ry: -0.18 })
      )
    } else if (safeVar === 4) {
      parts.push(
        createBoxPart(0.225, 0.01, 0.16, { x: -0.065, y: 0.005, z: -0.045, ry: 0.48 }),
        createBoxPart(0.21, 0.01, 0.155, { x: 0.065, y: 0.005, z: -0.01, ry: -0.36 })
      )
    } else {
      parts.push(
        createBoxPart(0.215, 0.01, 0.155, { x: -0.02, y: 0.005, z: -0.04, ry: 0.16 })
      )
    }
    const merged = mergePartGeometries(parts)
    merged.computeBoundingBox()
    if (merged.boundingBox.min.y < 0) {
      merged.translate(0, -merged.boundingBox.min.y, 0)
    }
    return merged
  })
  out.push({ name: 'cabinet-spilled-folder', materialKey: 'cabinetGreen', geometry: folderGeo })

  // Layer 3: Fallen archive binders / ledgers / small file boxes (weatheredWood)
  if (safeVar === 1 || safeVar === 2 || safeVar === 4 || safeVar === 5) {
    const ledgerGeo = getPooledPropGeometry(`${keyBase}:ledger`, () => {
      const parts = []
      if (safeVar === 1) {
        // Thick bound archive ledger resting flat near cabinet mouth
        parts.push(
          createBoxPart(0.21, 0.03, 0.15, { x: 0.04, y: 0.015, z: -0.045, ry: -0.22 })
        )
      } else if (safeVar === 2) {
        // Small cardboard file box/binder beside detached drawer bundle
        parts.push(
          createBoxPart(0.165, 0.055, 0.115, { x: -0.07, y: 0.0275, z: -0.065, ry: -0.34 })
        )
      } else if (safeVar === 4) {
        // Splayed open archival ledger cover
        parts.push(
          createBoxPart(0.165, 0.014, 0.145, { x: -0.01, y: 0.007, z: 0.045, ry: 0.2 }),
          createBoxPart(0.155, 0.012, 0.14, { x: 0.105, y: 0.016, z: 0.02, ry: 0.2, rz: 0.14 })
        )
      } else {
        // Thin weathered ledger tucked in restrained cluster
        parts.push(
          createBoxPart(0.18, 0.02, 0.13, { x: 0.04, y: 0.01, z: 0.035, ry: -0.26 })
        )
      }
      const merged = mergePartGeometries(parts)
      merged.computeBoundingBox()
      if (merged.boundingBox.min.y < 0) {
        merged.translate(0, -merged.boundingBox.min.y, 0)
      }
      return merged
    })
    out.push({ name: 'cabinet-spilled-ledger', materialKey: 'weatheredWood', geometry: ledgerGeo })
  }

  return out
}

function resolveCabinetPoseTransformSpec(desc = null, isOverturned = false) {
  const subVar = Number.isInteger(desc?.poseSubVariant) ? desc.poseSubVariant % 3 : 0
  const subOff = (subVar - 1) * 0.04
  const turnSign = desc?.turnSign !== undefined && desc.turnSign < 0 ? -1 : 1
  const leanSide = desc?.leanSide || 'none'
  const leanSign = leanSide === 'right' ? -1 : leanSide === 'left' ? 1 : turnSign

  if (!isOverturned) {
    const layoutMode = desc?.layoutMode || desc?.variant || 'wall_backed'
    if (layoutMode === 'corner_supported_lean') {
      return {
        quat: new THREE.Quaternion().setFromEuler(
          new THREE.Euler(-0.025, 0, leanSign * 0.105, 'XYZ')
        ),
        centerMode: 'core_xz',
      }
    }
    if (layoutMode === 'leaning_left' || layoutMode === 'leaning_right') {
      const sideSign = layoutMode === 'leaning_right' ? -1 : 1
      const isCornerBraced = desc?.supportType === 'wall_corner'
      return {
        quat: new THREE.Quaternion().setFromEuler(
          new THREE.Euler(isCornerBraced ? -0.02 : -0.045, 0, sideSign * (isCornerBraced ? 0.098 : 0.062), 'XYZ')
        ),
        centerMode: 'core_xz',
      }
    }
    return {
      quat: new THREE.Quaternion(),
      centerMode: 'upright',
    }
  }

  const pose = desc?.fallenPose || desc?.variant || 'left_side_fall'
  if (pose === 'forward_fall') {
    // Drawers (+Z) rotate down to -Y (face floor)
    return {
      quat: new THREE.Quaternion().setFromEuler(
        new THREE.Euler(Math.PI * 0.5, 0, subOff * 0.35, 'XYZ')
      ),
      centerMode: 'core_xz',
    }
  }
  if (pose === 'backward_fall') {
    // Cabinet rests flat on back (-Z down), drawer fronts (+Z) face upward (+Y)
    return {
      quat: new THREE.Quaternion().setFromEuler(
        new THREE.Euler(-Math.PI * 0.5, 0, subOff * 0.35, 'XYZ')
      ),
      centerMode: 'core_xz',
    }
  }
  if (pose === 'left_side_fall') {
    // Rests on left side (-X down), drawer fronts (+Z) face forward into corridor
    return {
      quat: new THREE.Quaternion().setFromEuler(
        new THREE.Euler(subOff * 0.25, 0, Math.PI * 0.5, 'XYZ')
      ),
      centerMode: 'core_xz',
    }
  }
  if (pose === 'right_side_fall') {
    // Rests on right side (+X down), drawer fronts (+Z) face forward into corridor
    return {
      quat: new THREE.Quaternion().setFromEuler(
        new THREE.Euler(subOff * 0.25, 0, -Math.PI * 0.5, 'XYZ')
      ),
      centerMode: 'core_xz',
    }
  }
  if (pose === 'diagonal_fall') {
    // Side-fallen rotated cleanly by descriptor skewYaw so geometry aligns 1:1 with rotated collider OBB
    const skewYaw = Number.isFinite(desc?.skewYaw) ? desc.skewYaw : turnSign * 0.44
    const qSide = new THREE.Quaternion().setFromEuler(
      new THREE.Euler(0.02, 0, turnSign * Math.PI * 0.5, 'XYZ')
    )
    const qYaw = new THREE.Quaternion().setFromAxisAngle(_propUpAxis, skewYaw)
    return {
      quat: new THREE.Quaternion().multiplyQuaternions(qYaw, qSide),
      centerMode: 'core_xz',
    }
  }
  if (pose === 'horizontal_along_corridor' || pose === 'horizontal_across_corridor') {
    return {
      quat: new THREE.Quaternion().setFromEuler(
        new THREE.Euler(0, 0, turnSign * Math.PI * 0.5, 'XYZ')
      ),
      centerMode: 'core_xz',
    }
  }
  if (pose === 'wall_supported_fall') {
    // Heavy backward lean resting bottom front edge on floor & upper back against wall
    return {
      quat: new THREE.Quaternion().setFromEuler(
        new THREE.Euler(-0.66 + subOff, 0, 0, 'XYZ')
      ),
      centerMode: 'core_xz',
    }
  }
  if (pose === 'prop_supported_fall') {
    // Fallen cabinet propped at an angle against an eligible upright host prop
    return {
      quat: new THREE.Quaternion().setFromEuler(
        new THREE.Euler(-0.62 + subOff * 0.7, 0, turnSign * 0.12, 'XYZ')
      ),
      centerMode: 'core_xz',
    }
  }
  if (pose === 'corner_supported_fall') {
    return {
      quat: new THREE.Quaternion().setFromEuler(
        new THREE.Euler(-0.78 + subOff, 0, turnSign * 0.28, 'XYZ')
      ),
      centerMode: 'core_xz',
    }
  }
  if (pose === 'partially_overturned_wall') {
    // Tipped sideways ~53 deg so top leans directly against perpendicular side wall
    return {
      quat: new THREE.Quaternion().setFromEuler(
        new THREE.Euler(0, 0, leanSign * (0.92 + subOff * 0.8), 'XYZ')
      ),
      centerMode: 'core_xz',
    }
  }
  // 'upper_corner_tilted'
  return {
    quat: new THREE.Quaternion().setFromEuler(
      new THREE.Euler(-0.46 + subOff * 0.7, 0, leanSign * 0.5, 'XYZ')
    ),
    centerMode: 'core_xz',
  }
}

function getCabinetPoseFitData(poseSpec, bodyGeo, allGeos, poseKey) {
  const cached = cabinetPoseTransformCache.get(poseKey)
  if (cached) return cached

  const baseMat = new THREE.Matrix4().compose(
    new THREE.Vector3(0, 0, 0),
    poseSpec.quat,
    new THREE.Vector3(1, 1, 1)
  )

  const vTmp = new THREE.Vector3()
  let coreMinX = Infinity
  let coreMaxX = -Infinity
  let coreMinZ = Infinity
  let coreMaxZ = -Infinity
  const corePos = bodyGeo.attributes.position
  for (let k = 0; k < corePos.count; k += 1) {
    vTmp.fromBufferAttribute(corePos, k).applyMatrix4(baseMat)
    if (vTmp.x < coreMinX) coreMinX = vTmp.x
    if (vTmp.x > coreMaxX) coreMaxX = vTmp.x
    if (vTmp.z < coreMinZ) coreMinZ = vTmp.z
    if (vTmp.z > coreMaxZ) coreMaxZ = vTmp.z
  }

  let minX = Infinity
  let maxX = -Infinity
  let minY = Infinity
  let maxY = -Infinity
  let minZ = Infinity
  let maxZ = -Infinity
  for (let g = 0; g < allGeos.length; g += 1) {
    const geo = allGeos[g]
    if (!geo) continue
    const pos = geo.attributes.position
    for (let k = 0; k < pos.count; k += 1) {
      vTmp.fromBufferAttribute(pos, k).applyMatrix4(baseMat)
      if (vTmp.x < minX) minX = vTmp.x
      if (vTmp.x > maxX) maxX = vTmp.x
      if (vTmp.y < minY) minY = vTmp.y
      if (vTmp.y > maxY) maxY = vTmp.y
      if (vTmp.z < minZ) minZ = vTmp.z
      if (vTmp.z > maxZ) maxZ = vTmp.z
    }
  }

  const shiftX = poseSpec.centerMode === 'upright' ? 0 : -(coreMinX + coreMaxX) * 0.5
  const shiftZ = poseSpec.centerMode === 'upright' ? 0 : -(coreMinZ + coreMaxZ) * 0.5
  const shiftY = -minY

  const poseMat = new THREE.Matrix4().compose(
    new THREE.Vector3(shiftX, shiftY, shiftZ),
    poseSpec.quat,
    new THREE.Vector3(1, 1, 1)
  )

  const fitData = {
    poseMat,
    bounds: {
      minX: minX + shiftX,
      maxX: maxX + shiftX,
      minY: 0,
      maxY: maxY + shiftY,
      minZ: minZ + shiftZ,
      maxZ: maxZ + shiftZ,
    },
  }
  cabinetPoseTransformCache.set(poseKey, fitData)
  return fitData
}

function getFilingCabinetDescriptorParts(desc = null, isOverturned = false) {
  const damagePreset = desc?.damagePreset || (isOverturned ? 'dented_panels' : 'aged_scratched')
  const drawerState = desc?.drawerState || 'top_slightly_open'
  const storyVariant = Number.isInteger(desc?.drawerStoryVariant) ? desc.drawerStoryVariant % 3 : 0
  const drawerSlotVariant = isOverturned
    ? resolveEffectiveCabinetDrawerSlotVariant(drawerState, desc?.drawerSlotVariant ?? 0)
    : 0
  const interiorContentPreset = isOverturned
    ? desc?.interiorContentPreset || 'organized_aged_files'
    : 'organized_aged_files'
  const spilledVariant = Number.isInteger(desc?.spilledPaperVariant)
    ? isOverturned
      ? ((desc.spilledPaperVariant % 6) + 6) % 6
      : desc.spilledPaperVariant % 3
    : 0
  const sideSign = desc?.detachedSideSign !== undefined && desc.detachedSideSign < 0 ? -1 : 1
  const fallenPose = isOverturned ? desc?.fallenPose || desc?.variant || 'left_side_fall' : null
  const layoutMode = !isOverturned ? desc?.layoutMode || desc?.variant || 'wall_backed' : null

  const bodyGeo = getPooledCabinetBodyGeometry(damagePreset)
  const cavityGeo = getPooledCabinetCavityAndRailsGeometry(
    damagePreset,
    drawerState,
    drawerSlotVariant
  )
  const drawersGeo = getPooledCabinetDrawersGeometry(damagePreset, drawerState, drawerSlotVariant)
  const handlesGeo = getPooledCabinetHandlesGeometry(damagePreset, drawerState, drawerSlotVariant)

  const interiorParts = isOverturned
    ? getPooledCabinetInteriorContentParts(
        drawerState,
        drawerSlotVariant,
        storyVariant,
        interiorContentPreset
      )
    : (() => {
        const papersGeo = getPooledCabinetInteriorPapersGeometry(drawerState, storyVariant)
        return papersGeo
          ? [{ name: 'cabinet-papers', materialKey: 'paperWhite', geometry: papersGeo }]
          : []
      })()

  const poseSpec = resolveCabinetPoseTransformSpec(desc, isOverturned)
  const poseKey = [
    isOverturned ? 'ovt' : 'upr',
    isOverturned ? fallenPose : layoutMode,
    desc?.supportType || 'std',
    desc?.leanSide || 'none',
    desc?.poseSubVariant ?? 0,
    desc?.turnSign ?? 1,
    isOverturned && fallenPose === 'diagonal_fall' ? Math.round((desc?.skewYaw || 0) * 100) : 0,
    damagePreset,
    drawerState,
    drawerSlotVariant,
    storyVariant,
    isOverturned ? interiorContentPreset : 'upr',
  ].join(':')

  const allCabinetGeos = [bodyGeo, cavityGeo, drawersGeo, handlesGeo]
  for (let ip = 0; ip < interiorParts.length; ip += 1) {
    allCabinetGeos.push(interiorParts[ip].geometry)
  }

  const { poseMat, bounds } = getCabinetPoseFitData(poseSpec, bodyGeo, allCabinetGeos, poseKey)

  const parts = [
    {
      name: 'cabinet-body',
      geometry: bodyGeo,
      materialKey: 'cabinetPaint',
      castShadow: true,
      localMatrix: poseMat,
    },
    {
      name: 'cabinet-drawer-open',
      geometry: cavityGeo,
      materialKey: 'darkSteel',
      castShadow: true,
      localMatrix: poseMat,
    },
    {
      name: 'cabinet-drawers',
      geometry: drawersGeo,
      materialKey: 'cabinetPaint',
      castShadow: true,
      localMatrix: poseMat,
    },
    {
      name: 'cabinet-handles',
      geometry: handlesGeo,
      materialKey: 'rustyMetal',
      castShadow: false,
      localMatrix: poseMat,
    },
  ]

  for (let ip = 0; ip < interiorParts.length; ip += 1) {
    parts.push({
      name: interiorParts[ip].name,
      geometry: interiorParts[ip].geometry,
      materialKey: interiorParts[ip].materialKey,
      castShadow: false,
      localMatrix: poseMat,
    })
  }

  let detachedDrawerInfo = null
  if (drawerState === 'detached_drawer' && fallenPose !== 'forward_fall') {
    const detAttitude = isOverturned
      ? desc?.detachedDrawerPlacement?.attitude || desc?.detachedDrawerPose || 'upright_open'
      : 'upright_open'
    const detParts = getPooledCabinetDetachedDrawerParts(damagePreset, storyVariant, detAttitude)
    let detX
    let detZ
    let detRy

    if (isOverturned && desc?.detachedDrawerPlacement) {
      detX = desc.detachedDrawerPlacement.x
      detZ = desc.detachedDrawerPlacement.z
      detRy = desc.detachedDrawerPlacement.yaw
    } else if (isOverturned) {
      if (fallenPose === 'backward_fall') {
        detX =
          sideSign *
          (Math.max(0.28, Math.max(Math.abs(bounds.minX), Math.abs(bounds.maxX))) + 0.27)
        detZ = 0.12
        detRy = sideSign * 0.24
      } else {
        const yawRef =
          fallenPose === 'diagonal_fall' && Number.isFinite(desc?.skewYaw) ? desc.skewYaw : 0
        const cosY = Math.cos(yawRef)
        const sinY = Math.sin(yawRef)
        const baseForward = Math.max(0.32, bounds.maxZ) + 0.25
        if (fallenPose === 'diagonal_fall') {
          detX = sinY * 0.58 + sideSign * 0.08 * cosY
          detZ = cosY * 0.58 - sideSign * 0.08 * sinY
        } else {
          detX = sideSign * 0.08
          detZ = baseForward
        }
        detRy = yawRef + sideSign * 0.2
      }
    } else {
      detX =
        sideSign *
        (Math.max(0.28, Math.max(Math.abs(bounds.minX), Math.abs(bounds.maxX))) + 0.255)
      detZ = 0.18
      detRy = sideSign * 0.22
    }

    const detFitKey = `${detAttitude}:${sideSign}:${damagePreset}:${storyVariant}`
    const { localFitMat, bounds: detBounds } = getDetachedDrawerPoseFitData(
      detAttitude,
      sideSign,
      detParts,
      detFitKey
    )

    const detWorldMat = new THREE.Matrix4().compose(
      new THREE.Vector3(detX, 0, detZ),
      new THREE.Quaternion().setFromAxisAngle(_propUpAxis, detRy),
      new THREE.Vector3(1, 1, 1)
    )
    const detFinalMat = new THREE.Matrix4().multiplyMatrices(detWorldMat, localFitMat)

    detachedDrawerInfo = {
      x: detX,
      z: detZ,
      yaw: detRy,
      halfW: Math.max(Math.abs(detBounds.minX), Math.abs(detBounds.maxX)),
      halfD: Math.max(Math.abs(detBounds.minZ), Math.abs(detBounds.maxZ)),
    }

    parts.push(
      {
        name: 'cabinet-drawers',
        geometry: detParts.paintGeo,
        materialKey: 'cabinetPaint',
        castShadow: true,
        localMatrix: detFinalMat,
      },
      {
        name: 'cabinet-drawer-open',
        geometry: detParts.trayGeo,
        materialKey: 'darkSteel',
        castShadow: true,
        localMatrix: detFinalMat,
      },
      {
        name: 'cabinet-papers',
        geometry: detParts.papersGeo,
        materialKey: 'paperWhite',
        castShadow: false,
        localMatrix: detFinalMat,
      },
      {
        name: 'cabinet-folders',
        geometry: detParts.foldersGeo,
        materialKey: 'cabinetGreen',
        castShadow: false,
        localMatrix: detFinalMat,
      }
    )
    if (detParts.ledgerGeo) {
      parts.push({
        name: 'cabinet-ledgers',
        geometry: detParts.ledgerGeo,
        materialKey: 'weatheredWood',
        castShadow: false,
        localMatrix: detFinalMat,
      })
    }
  }

  const hasSpilledPapers =
    desc?.hasSpilledPapers !== undefined ? Boolean(desc.hasSpilledPapers) : isOverturned
  if (hasSpilledPapers && layoutMode !== 'facing_wall') {
    if (isOverturned) {
      const spillParts = getPooledCabinetSpillClusterParts(spilledVariant)
      let spMinX = Infinity
      let spMaxX = -Infinity
      let spMinZ = Infinity
      let spMaxZ = -Infinity
      for (let sp = 0; sp < spillParts.length; sp += 1) {
        const bb = spillParts[sp].geometry.boundingBox
        if (!bb) continue
        if (bb.min.x < spMinX) spMinX = bb.min.x
        if (bb.max.x > spMaxX) spMaxX = bb.max.x
        if (bb.min.z < spMinZ) spMinZ = bb.min.z
        if (bb.max.z > spMaxZ) spMaxZ = bb.max.z
      }
      const pHalfX = Math.max(0.12, (spMaxX - spMinX) * 0.5)
      const pHalfZ = Math.max(0.1, (spMaxZ - spMinZ) * 0.5)
      const paperRy = -sideSign * (0.24 + spilledVariant * 0.16)
      const absSinP = Math.abs(Math.sin(paperRy))
      const absCosP = Math.abs(Math.cos(paperRy))
      const pRotHalfX = absCosP * pHalfX + absSinP * pHalfZ
      const pRotHalfZ = absSinP * pHalfX + absCosP * pHalfZ

      let px
      let pz
      if (detachedDrawerInfo && spilledVariant === 2) {
        // Place compact document bundle cleanly beside the detached drawer without touching drawer or cabinet
        const latDir = detachedDrawerInfo.x >= 0 ? 1 : -1
        px = detachedDrawerInfo.x + latDir * (detachedDrawerInfo.halfW + pRotHalfX + 0.06)
        pz = Math.max(detachedDrawerInfo.z, bounds.maxZ + pRotHalfZ + 0.05)
      } else if (fallenPose === 'forward_fall' || fallenPose === 'backward_fall') {
        // Tucked beside cabinet side edge so sheets sit cleanly along seam without intersecting body
        const sideDir =
          detachedDrawerInfo !== null ? -Math.sign(detachedDrawerInfo.x || sideSign) : -sideSign
        px = sideDir * (Math.max(Math.abs(bounds.minX), Math.abs(bounds.maxX)) + pRotHalfX + 0.05)
        pz = sideDir * 0.08
      } else {
        const latSign =
          detachedDrawerInfo !== null
            ? -Math.sign(detachedDrawerInfo.x || sideSign)
            : -sideSign
        px = latSign * (detachedDrawerInfo !== null ? 0.34 : 0.16)
        pz = bounds.maxZ + pRotHalfZ + 0.055
        if (detachedDrawerInfo) {
          const dx = px - detachedDrawerInfo.x
          const dz = pz - detachedDrawerInfo.z
          const minSepX = detachedDrawerInfo.halfW + pRotHalfX + 0.05
          const minSepZ = detachedDrawerInfo.halfD + pRotHalfZ + 0.05
          if (Math.abs(dx) < minSepX && Math.abs(dz) < minSepZ) {
            px = detachedDrawerInfo.x + (dx >= 0 ? minSepX : -minSepX)
          }
        }
      }

      const spillMat = new THREE.Matrix4().compose(
        new THREE.Vector3(px, 0, pz),
        new THREE.Quaternion().setFromAxisAngle(_propUpAxis, paperRy),
        new THREE.Vector3(1, 1, 1)
      )
      for (let sp = 0; sp < spillParts.length; sp += 1) {
        parts.push({
          name: spillParts[sp].name,
          geometry: spillParts[sp].geometry,
          materialKey: spillParts[sp].materialKey,
          castShadow: false,
          localMatrix: spillMat,
        })
      }
    } else {
      const spilledGeo = getPooledCabinetSpilledPapersGeometry(spilledVariant)
      spilledGeo.computeBoundingBox()
      const paperRy = -sideSign * (0.28 + spilledVariant * 0.18)
      const pHalfX = (spilledGeo.boundingBox.max.x - spilledGeo.boundingBox.min.x) * 0.5
      const pHalfZ = (spilledGeo.boundingBox.max.z - spilledGeo.boundingBox.min.z) * 0.5
      const pRotHalfZ = Math.abs(Math.sin(paperRy)) * pHalfX + Math.abs(Math.cos(paperRy)) * pHalfZ
      const px =
        detachedDrawerInfo !== null
          ? -Math.sign(detachedDrawerInfo.x || sideSign) * 0.22
          : -sideSign * 0.16
      const pz = bounds.maxZ + pRotHalfZ + 0.045
      parts.push({
        name: 'cabinet-spilled-paper',
        geometry: spilledGeo,
        materialKey: 'paperWhite',
        castShadow: false,
        localMatrix: new THREE.Matrix4().compose(
          new THREE.Vector3(px, 0, pz),
          new THREE.Quaternion().setFromAxisAngle(_propUpAxis, paperRy),
          new THREE.Vector3(1, 1, 1)
        ),
      })
    }
  }

  return parts
}

function buildFilingCabinet(materials = getEnvironmentalPropMaterials(), desc = null) {
  const group = new THREE.Group()
  group.name = 'prop-filing-cabinet'
  const parts = getFilingCabinetDescriptorParts(desc, false)
  for (let i = 0; i < parts.length; i += 1) {
    const part = parts[i]
    const mat = materials[part.materialKey] || materials.cabinetPaint || materials.cabinetGreen
    const mesh = makePropMesh(part.geometry, mat, part.name)
    mesh.castShadow = Boolean(part.castShadow)
    mesh.applyMatrix4(part.localMatrix)
    group.add(mesh)
  }
  return group
}

function buildFilingCabinetOverturned(materials = getEnvironmentalPropMaterials(), desc = null) {
  const group = new THREE.Group()
  group.name = 'prop-filing-cabinet-overturned'
  const parts = getFilingCabinetDescriptorParts(desc, true)
  for (let i = 0; i < parts.length; i += 1) {
    const part = parts[i]
    const mat = materials[part.materialKey] || materials.cabinetPaint || materials.cabinetGreen
    const mesh = makePropMesh(part.geometry, mat, part.name)
    mesh.castShadow = Boolean(part.castShadow)
    mesh.applyMatrix4(part.localMatrix)
    group.add(mesh)
  }
  return group
}

// ---------------------------------------------------------------------------
// Procedural Storage Locker (Upright & Overturned) — Modular Pooled Builders
// ---------------------------------------------------------------------------

const lockerPoseTransformCache = new Map()
const lockerDetachedDoorPoseCache = new Map()

function shadeLockerSteelVertex(vx, vy, vz, carcassStyle = 'standard', dentAmount = 0) {
  const n1 = Math.sin(vx * 16.3 + vy * 6.9 + vz * 12.7) * 0.5 + 0.5
  const n2 = Math.cos(vx * 8.7 - vy * 14.5 + vz * 10.2) * 0.5 + 0.5
  let r = 0.94 + (n1 - 0.5) * 0.08
  let g = 0.96 + (n2 - 0.5) * 0.08
  let b = 0.98 + (n1 - 0.5) * 0.06

  // Damp bottom grime gradient
  const damp = 1 - smoothstep(0.0, 0.36, vy)
  r *= 1 - damp * 0.22
  g *= 1 - damp * 0.26
  b *= 1 - damp * 0.3

  if (carcassStyle === 'battered' || carcassStyle === 'crushed_corner') {
    const rustPatch = smoothstep(0.55, 0.92, n1 * 0.6 + n2 * 0.4) * (0.45 + damp * 0.55)
    r = lerp(r, 0.64, rustPatch * 0.55)
    g = lerp(g, 0.44, rustPatch * 0.62)
    b = lerp(b, 0.34, rustPatch * 0.68)
  } else if (carcassStyle === 'dented' || carcassStyle === 'warped') {
    const scuff = smoothstep(0.62, 0.92, n2)
    r *= 1 - scuff * 0.14
    g *= 1 - scuff * 0.15
    b *= 1 - scuff * 0.13
  }

  if (dentAmount > 0.001) {
    const k = clamp(dentAmount * 14, 0, 0.35)
    r *= 1 - k * 0.85
    g *= 1 - k * 0.92
    b *= 1 - k
  }
  return [clamp(r, 0.3, 1.05), clamp(g, 0.26, 1.05), clamp(b, 0.24, 1.05)]
}

function applyLockerSteelSurface(geo, carcassStyle = 'standard', mode = 'carcass') {
  const pos = geo.attributes.position
  const count = pos.count
  const colors = new Float32Array(count * 3)

  for (let i = 0; i < count; i += 1) {
    let vx = pos.getX(i)
    let vy = pos.getY(i)
    let vz = pos.getZ(i)
    let dentAmt = 0

    if (mode === 'carcass') {
      if (carcassStyle === 'dented' || carcassStyle === 'battered') {
        const d1 = Math.hypot(vy - 1.12, vz + 0.04)
        if (vx < -0.34 && d1 < 0.26) {
          const push = (1 - d1 / 0.26) * 0.018
          vx += push
          dentAmt += push
        }
        const d2 = Math.hypot(vy - 0.54, vz + 0.06)
        if (vx > 0.34 && d2 < 0.28) {
          const push = (1 - d2 / 0.28) * 0.017
          vx -= push
          dentAmt += push
        }
      }
      if (carcassStyle === 'warped' || carcassStyle === 'battered') {
        const hFrac = clamp(vy / 1.8, 0, 1)
        vx += hFrac * hFrac * 0.014 * Math.sin(hFrac * Math.PI * 0.85)
        vz += hFrac * 0.009 * (vx >= 0 ? 1 : -1)
      }
      if (carcassStyle === 'crushed_corner' || carcassStyle === 'battered') {
        if (vx > 0.2 && vy > 1.44) {
          const cx = clamp((vx - 0.2) / 0.2, 0, 1)
          const cy = clamp((vy - 1.44) / 0.36, 0, 1)
          const crush = cx * cy
          vx -= crush * 0.036
          vy -= crush * 0.042
          vz -= crush * 0.022
          dentAmt += crush * 0.035
        }
      }
      // Guarantee carcass base stays cleanly grounded at y >= 0
      if (vy < 0) vy = 0
    } else if (mode === 'door') {
      if (carcassStyle === 'dented') {
        const d = Math.hypot(Math.abs(vx) - 0.19, vy - 0.96)
        if (d < 0.22) {
          const push = (1 - d / 0.22) * 0.016
          vz -= push
          dentAmt += push
        }
      } else if (carcassStyle === 'bent') {
        const hFrac = clamp(vy / 1.66, 0, 1)
        const wFrac = clamp(Math.abs(vx) / 0.372, 0, 1)
        // Sprung outward twist at outer latch corner
        vz += wFrac * (hFrac - 0.45) * 0.042
        dentAmt += Math.abs(wFrac * (hFrac - 0.45)) * 0.03
      }
    }

    pos.setXYZ(i, vx, vy, vz)
    const [r, g, b] = shadeLockerSteelVertex(vx, vy, vz, carcassStyle, dentAmt)
    colors[i * 3] = r
    colors[i * 3 + 1] = g
    colors[i * 3 + 2] = b
  }

  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3))
  geo.computeVertexNormals()
  return geo
}

function resolveLockerCarcassStyle(damagePreset) {
  switch (damagePreset) {
    case 'dented_panels':
      return 'dented'
    case 'bent_warped_frame':
      return 'warped'
    case 'crushed_corner_impact':
      return 'crushed_corner'
    case 'heavily_battered_open':
    case 'rusted_bottom_corroded':
      return 'battered'
    default:
      return 'standard'
  }
}

// 5 shared carcass geometries: storage_locker:carcass:<style>
function getPooledLockerCarcassGeometry(carcassStyle = 'standard') {
  return getPooledPropGeometry(`storage_locker:carcass:${carcassStyle}`, () => {
    const segY = carcassStyle === 'standard' ? 2 : 6
    const segX = carcassStyle === 'standard' ? 1 : 4
    const segZ = carcassStyle === 'standard' ? 1 : 3
    const parts = [
      // Grounded plinth base (y in [0, 0.072])
      [new THREE.BoxGeometry(0.8, 0.072, 0.44, segX, 1, segZ), { y: 0.036, z: -0.05 }],
      // Top cap (y in [1.758, 1.80])
      [new THREE.BoxGeometry(0.8, 0.042, 0.44, segX, 1, segZ), { y: 1.779, z: -0.05 }],
      // Back steel panel
      [new THREE.BoxGeometry(0.796, 1.69, 0.024, segX, segY, 1), { y: 0.916, z: -0.258 }],
      // Left outer side wall
      [new THREE.BoxGeometry(0.026, 1.69, 0.44, 1, segY, segZ), { x: -0.387, y: 0.916, z: -0.05 }],
      // Right outer side wall
      [new THREE.BoxGeometry(0.026, 1.69, 0.44, 1, segY, segZ), { x: 0.387, y: 0.916, z: -0.05 }],
      // Center vertical bay partition separating left and right bays
      [new THREE.BoxGeometry(0.024, 1.686, 0.41, 1, 2, 1), { x: 0, y: 0.915, z: -0.048 }],
      // Front upper header & lower sill trim lip
      [new THREE.BoxGeometry(0.76, 0.028, 0.02, 1, 1, 1), { y: 1.744, z: 0.16 }],
      [new THREE.BoxGeometry(0.76, 0.024, 0.02, 1, 1, 1), { y: 0.078, z: 0.16 }],
    ]
    const merged = mergePartGeometries(parts)
    return applyLockerSteelSurface(merged, carcassStyle, 'carcass')
  })
}

// 1 shared corrosion bottom trim geometry: storage_locker:rust_trim
function getPooledLockerRustTrimGeometry() {
  return getPooledPropGeometry('storage_locker:rust_trim', () =>
    mergePartGeometries([
      // Corroded lower kickplate band + flaking side rust skirts
      createBoxPart(0.808, 0.11, 0.016, { y: 0.058, z: 0.172 }),
      createBoxPart(0.014, 0.24, 0.446, { x: -0.402, y: 0.122, z: -0.05 }),
      createBoxPart(0.014, 0.24, 0.446, { x: 0.402, y: 0.122, z: -0.05 }),
      createBoxPart(0.806, 0.18, 0.014, { y: 0.092, z: -0.272 }),
    ])
  )
}

// 1 shared carcass hardware geometry: storage_locker:carcass_hw
function getPooledLockerCarcassHardwareGeometry() {
  return getPooledPropGeometry('storage_locker:carcass_hw', () => {
    const parts = [
      // Left & right hinge barrels (3 per side at exact door pivot axis x = +/-0.386, z = 0.174)
      createCylPart(0.01, 0.01, 0.052, 6, { x: -0.388, y: 1.52, z: 0.174 }),
      createCylPart(0.01, 0.01, 0.052, 6, { x: -0.388, y: 0.91, z: 0.174 }),
      createCylPart(0.01, 0.01, 0.052, 6, { x: -0.388, y: 0.29, z: 0.174 }),
      createCylPart(0.01, 0.01, 0.052, 6, { x: 0.388, y: 1.52, z: 0.174 }),
      createCylPart(0.01, 0.01, 0.052, 6, { x: 0.388, y: 0.91, z: 0.174 }),
      createCylPart(0.01, 0.01, 0.052, 6, { x: 0.388, y: 0.29, z: 0.174 }),
      // Center lock striker flange
      createBoxPart(0.028, 0.14, 0.014, { x: 0, y: 0.94, z: 0.162 }),
      // Internal vertical shelf rail tracks inside both bays
      createBoxPart(0.012, 1.56, 0.016, { x: -0.368, y: 0.91, z: -0.23 }),
      createBoxPart(0.012, 1.56, 0.016, { x: -0.018, y: 0.91, z: -0.23 }),
      createBoxPart(0.012, 1.56, 0.016, { x: 0.018, y: 0.91, z: -0.23 }),
      createBoxPart(0.012, 1.56, 0.016, { x: 0.368, y: 0.91, z: -0.23 }),
    ]
    return mergePartGeometries(parts)
  })
}

// 6 shared hinged door geometries: storage_locker:door:<left|right>:<intact|dented|bent>
// Built in exact hinge-pivot local space: pivot at (0, 0, 0), height y in [0, 1.66]
function getPooledLockerDoorPanelGeometry(side = 'left', variant = 'intact') {
  return getPooledPropGeometry(`storage_locker:door:${side}:${variant}`, () => {
    const dir = side === 'left' ? 1 : -1
    const cx = dir * 0.186
    const segX = variant === 'intact' ? 1 : 4
    const segY = variant === 'intact' ? 2 : 6
    const parts = [
      // Main stamped steel door leaf
      [new THREE.BoxGeometry(0.372, 1.66, 0.022, segX, segY, 1), { x: cx, y: 0.83, z: 0 }],
      // Top & bottom folded stiffener flanges on inside face
      [new THREE.BoxGeometry(0.348, 0.02, 0.014, 1, 1, 1), { x: cx, y: 1.635, z: -0.014 }],
      [new THREE.BoxGeometry(0.348, 0.02, 0.014, 1, 1, 1), { x: cx, y: 0.025, z: -0.014 }],
      // Vertical inner stiffener rib
      [new THREE.BoxGeometry(0.022, 1.52, 0.012, 1, 2, 1), { x: dir * 0.345, y: 0.83, z: -0.014 }],
    ]
    const merged = mergePartGeometries(parts)
    return applyLockerSteelSurface(merged, variant, 'door')
  })
}

// 4 shared door hardware geometries: storage_locker:door_hw:<left|right>:<intact|damaged>
function getPooledLockerDoorHardwareGeometry(side = 'left', variant = 'intact') {
  return getPooledPropGeometry(`storage_locker:door_hw:${side}:${variant}`, () => {
    const dir = side === 'left' ? 1 : -1
    const cx = dir * 0.186
    const handleX = dir * 0.326
    const parts = [
      // Upper louver vent slats (3 louvers)
      createBoxPart(0.22, 0.015, 0.012, { x: cx, y: 1.52, z: 0.015, rx: 0.25 }),
      createBoxPart(0.22, 0.015, 0.012, { x: cx, y: 1.47, z: 0.015, rx: 0.25 }),
      createBoxPart(0.22, 0.015, 0.012, { x: cx, y: 1.42, z: 0.015, rx: 0.25 }),
      // Lower louver vent slats (2 louvers)
      createBoxPart(0.22, 0.015, 0.012, { x: cx, y: 0.24, z: 0.015, rx: 0.25 }),
      createBoxPart(0.22, 0.015, 0.012, { x: cx, y: 0.19, z: 0.015, rx: 0.25 }),
      // Numbered ID plate frame near top
      createBoxPart(0.082, 0.036, 0.008, { x: cx, y: 1.32, z: 0.013 }),
      // Hinge strap plates along pivot edge
      createBoxPart(0.034, 0.056, 0.012, { x: dir * 0.018, y: 1.44, z: 0.012 }),
      createBoxPart(0.034, 0.056, 0.012, { x: dir * 0.018, y: 0.22, z: 0.012 }),
    ]

    if (variant === 'intact') {
      // Recessed handle pocket + vertical pull grip + padlock hasp
      parts.push(
        createBoxPart(0.036, 0.145, 0.01, { x: handleX, y: 0.87, z: 0.014 }),
        createBoxPart(0.014, 0.1, 0.024, { x: handleX, y: 0.87, z: 0.024 }),
        createBoxPart(0.018, 0.028, 0.02, { x: handleX, y: 0.785, z: 0.02 })
      )
    } else {
      // Damaged hardware: twisted empty handle bezel, missing pull grip, bent louver
      parts.push(
        createBoxPart(0.036, 0.145, 0.01, { x: handleX, y: 0.87, z: 0.014, rz: dir * 0.12 }),
        createBoxPart(0.016, 0.03, 0.024, { x: handleX, y: 0.79, z: 0.022, ry: dir * 0.35 })
      )
    }
    return mergePartGeometries(parts)
  })
}

// 4 shared interior shelf/rod geometries: storage_locker:shelf:<intact|warped|damaged_bracket> + storage_locker:coat_rod
// Shelf top surface sits at local y = 0.011 (thickness 0.022) so items placed at y = shelfY + 0.011 sit flush!
function getPooledLockerShelfGeometry(variant = 'intact') {
  return getPooledPropGeometry(`storage_locker:shelf:${variant}`, () => {
    const parts = [
      // Main folded steel shelf tray (width 0.354 fits inside 0.362 bay cleanly)
      createBoxPart(0.354, 0.02, 0.39, { y: 0, z: 0 }),
      // Front rolled stiffening lip
      createBoxPart(0.354, 0.028, 0.014, { y: -0.004, z: 0.19 }),
      // Left & right support rail brackets beneath shelf
      createBoxPart(0.016, 0.026, 0.36, {
        x: -0.172,
        y: variant === 'damaged_bracket' ? -0.026 : -0.018,
        z: 0,
        rz: variant === 'damaged_bracket' ? 0.24 : 0,
      }),
      createBoxPart(0.016, 0.026, 0.36, {
        x: 0.172,
        y: -0.018,
        z: 0,
      }),
    ]
    const merged = mergePartGeometries(parts)
    if (variant === 'warped') {
      const pos = merged.attributes.position
      for (let i = 0; i < pos.count; i += 1) {
        const vx = pos.getX(i)
        const vy = pos.getY(i)
        const sag = (1 - Math.min(1, Math.abs(vx) / 0.18)) * 0.014
        pos.setY(i, vy - sag)
      }
      merged.computeVertexNormals()
    }
    return merged
  })
}

function getPooledLockerCoatRodGeometry() {
  return getPooledPropGeometry('storage_locker:coat_rod', () =>
    mergePartGeometries([
      // Horizontal steel hanging rail + two side end-flanges + two steel hooks
      createCylPart(0.009, 0.009, 0.35, 6, { rz: Math.PI * 0.5 }),
      createBoxPart(0.014, 0.044, 0.044, { x: -0.172, y: 0, z: 0 }),
      createBoxPart(0.014, 0.044, 0.044, { x: 0.172, y: 0, z: 0 }),
      createBoxPart(0.01, 0.055, 0.018, { x: -0.08, y: -0.032, z: 0.025, rx: 0.35 }),
      createBoxPart(0.01, 0.055, 0.018, { x: 0.08, y: -0.032, z: 0.025, rx: 0.35 }),
    ])
  )
}

// 10 shared interior content cluster geometries (5 presets x 2 material slots), all grounded at minY = 0
function getPooledLockerContentPair(contentPreset = 'storage_boxes') {
  switch (contentPreset) {
    case 'maintenance_tools':
      return [
        {
          materialKey: 'darkSteel',
          geometry: getPooledPropGeometry('storage_locker:content:tools:a', () =>
            mergePartGeometries([
              // Metal tool tray + heavy wrench/bar + oil canister
              createBoxPart(0.24, 0.045, 0.16, { x: -0.02, y: 0.0225, z: 0.01 }),
              createBoxPart(0.26, 0.016, 0.024, { x: 0.01, y: 0.053, z: 0.03, ry: 0.24 }),
              createCylPart(0.044, 0.046, 0.155, 8, { x: 0.095, y: 0.0775, z: -0.055 }),
              createCylPart(0.014, 0.016, 0.035, 6, { x: 0.095, y: 0.172, z: -0.055 }),
            ])
          ),
        },
        {
          materialKey: 'cableBlack',
          geometry: getPooledPropGeometry('storage_locker:content:tools:b', () =>
            mergePartGeometries([
              // Coiled dark industrial cable + rubber mallet head
              createTorusPart(0.068, 0.014, 6, 12, { x: -0.075, y: 0.014, z: -0.05, rx: Math.PI * 0.5 }),
              createTorusPart(0.054, 0.013, 6, 12, { x: -0.07, y: 0.036, z: -0.045, rx: Math.PI * 0.5 }),
              createCylPart(0.026, 0.026, 0.075, 7, { x: 0.05, y: 0.065, z: 0.02, rz: Math.PI * 0.5, ry: -0.35 }),
            ])
          ),
        },
      ]
    case 'spare_parts':
      return [
        {
          materialKey: 'rustyMetal',
          geometry: getPooledPropGeometry('storage_locker:content:parts:a', () =>
            mergePartGeometries([
              // Flanged steel pipe elbow + spare valve wheel + heavy bracket
              createCylPart(0.046, 0.046, 0.13, 8, { x: -0.07, y: 0.065, z: -0.02 }),
              createCylPart(0.064, 0.064, 0.016, 8, { x: -0.07, y: 0.008, z: -0.02 }),
              createTorusPart(0.062, 0.011, 6, 10, { x: 0.075, y: 0.065, z: -0.04, rx: 0.35 }),
              createBoxPart(0.11, 0.014, 0.014, { x: 0.075, y: 0.065, z: -0.04, rx: 0.35 }),
            ])
          ),
        },
        {
          materialKey: 'darkSteel',
          geometry: getPooledPropGeometry('storage_locker:content:parts:b', () =>
            mergePartGeometries([
              // Machined housing block + stacked bearing collars
              createBoxPart(0.13, 0.095, 0.11, { x: 0.055, y: 0.0475, z: 0.04, ry: -0.18 }),
              createCylPart(0.036, 0.036, 0.032, 8, { x: -0.065, y: 0.016, z: 0.08 }),
              createCylPart(0.036, 0.036, 0.032, 8, { x: -0.06, y: 0.048, z: 0.078 }),
            ])
          ),
        },
      ]
    case 'work_gear_fabric':
      return [
        {
          materialKey: 'cabinetGreen',
          geometry: getPooledPropGeometry('storage_locker:content:gear:a', () =>
            mergePartGeometries([
              // Folded damp industrial coveralls / canvas tarp stack
              createBoxPart(0.24, 0.042, 0.2, { x: -0.02, y: 0.021, z: -0.02, ry: 0.08 }),
              createBoxPart(0.22, 0.038, 0.185, { x: -0.015, y: 0.06, z: -0.015, ry: -0.12 }),
              createBoxPart(0.19, 0.034, 0.16, { x: -0.01, y: 0.095, z: -0.02, ry: 0.15 }),
            ])
          ),
        },
        {
          materialKey: 'warningYellow',
          geometry: getPooledPropGeometry('storage_locker:content:gear:b', () =>
            mergePartGeometries([
              // Muted scuffed industrial hard-hat dome + brim
              createCylPart(0.068, 0.088, 0.085, 8, { x: 0.055, y: 0.052, z: 0.035 }),
              createCylPart(0.096, 0.104, 0.014, 8, { x: 0.055, y: 0.007, z: 0.035 }),
              createBoxPart(0.085, 0.012, 0.045, { x: 0.055, y: 0.008, z: 0.11 }),
            ])
          ),
        },
      ]
    case 'archive_records':
      return [
        {
          materialKey: 'paperWhite',
          geometry: getPooledPropGeometry('storage_locker:content:archive:a', () =>
            mergePartGeometries([
              // Stacked damp archive packets & slightly skewed dossier sheets
              createBoxPart(0.22, 0.038, 0.17, { x: -0.03, y: 0.019, z: 0.01, ry: 0.07 }),
              createBoxPart(0.21, 0.034, 0.165, { x: -0.02, y: 0.055, z: 0.005, ry: -0.14 }),
              createBoxPart(0.19, 0.024, 0.15, { x: -0.035, y: 0.084, z: 0.02, ry: 0.22 }),
            ])
          ),
        },
        {
          materialKey: 'weatheredWood',
          geometry: getPooledPropGeometry('storage_locker:content:archive:b', () =>
            mergePartGeometries([
              // Upright standing binders / bound record ledgers
              createBoxPart(0.032, 0.23, 0.19, { x: 0.095, y: 0.115, z: -0.03, rz: 0.06 }),
              createBoxPart(0.034, 0.22, 0.19, { x: 0.128, y: 0.11, z: -0.025, rz: 0.12 }),
              createBoxPart(0.03, 0.21, 0.18, { x: 0.055, y: 0.105, z: -0.035, rz: -0.08 }),
            ])
          ),
        },
      ]
    case 'storage_boxes':
    default:
      return [
        {
          materialKey: 'weatheredWood',
          geometry: getPooledPropGeometry('storage_locker:content:boxes:a', () =>
            mergePartGeometries([
              // Dark damp supply carton + smaller cross-stacked box
              createBoxPart(0.24, 0.135, 0.21, { x: -0.035, y: 0.0675, z: -0.02, ry: 0.08 }),
              createBoxPart(0.16, 0.095, 0.15, { x: -0.02, y: 0.182, z: -0.03, ry: -0.19 }),
            ])
          ),
        },
        {
          materialKey: 'darkSteel',
          geometry: getPooledPropGeometry('storage_locker:content:boxes:b', () =>
            mergePartGeometries([
              // Heavy industrial stamped steel supply tin with lid lip
              createBoxPart(0.14, 0.105, 0.15, { x: 0.085, y: 0.0525, z: 0.055, ry: -0.22 }),
              createBoxPart(0.148, 0.016, 0.158, { x: 0.085, y: 0.112, z: 0.055, ry: -0.22 }),
            ])
          ),
        },
      ]
  }
}

// 8 shared floor spill geometries (4 kits x 2 material slots), strictly grounded at minY = 0
function getPooledLockerSpillKit(kitName = 'boxes') {
  switch (kitName) {
    case 'tools':
      return [
        {
          materialKey: 'rustyMetal',
          geometry: getPooledPropGeometry('storage_locker:spill:tools:a', () =>
            mergePartGeometries([
              // Fallen steel pipe/wrench + rolled oil tin + loose coupling
              createBoxPart(0.24, 0.018, 0.026, { x: -0.03, y: 0.009, z: 0.05, ry: 0.42 }),
              createCylPart(0.04, 0.04, 0.14, 8, { x: 0.08, y: 0.04, z: -0.04, rx: Math.PI * 0.5, rz: 0.55 }),
              createCylPart(0.028, 0.028, 0.048, 7, { x: -0.09, y: 0.024, z: -0.06 }),
            ])
          ),
        },
        {
          materialKey: 'cableBlack',
          geometry: getPooledPropGeometry('storage_locker:spill:tools:b', () =>
            mergePartGeometries([
              // Unspooled rubber cable loop grounded on floor
              createTorusPart(0.072, 0.012, 6, 12, { x: 0.02, y: 0.012, z: 0.07, rx: Math.PI * 0.5 }),
              createBoxPart(0.14, 0.016, 0.018, { x: 0.09, y: 0.008, z: 0.09, ry: -0.45 }),
            ])
          ),
        },
      ]
    case 'papers':
      return [
        {
          materialKey: 'paperWhite',
          geometry: getPooledPropGeometry('storage_locker:spill:papers:a', () =>
            mergePartGeometries([
              // Scattered damp documents resting flat at y = 0.003..0.01
              createBoxPart(0.17, 0.004, 0.125, { x: -0.06, y: 0.002, z: 0.03, ry: 0.34 }),
              createBoxPart(0.16, 0.004, 0.12, { x: 0.05, y: 0.004, z: -0.04, ry: -0.48 }),
              createBoxPart(0.15, 0.004, 0.115, { x: 0.01, y: 0.006, z: 0.07, ry: 0.92 }),
              createBoxPart(0.14, 0.004, 0.11, { x: -0.08, y: 0.005, z: -0.07, ry: -0.22 }),
            ])
          ),
        },
        {
          materialKey: 'cabinetGreen',
          geometry: getPooledPropGeometry('storage_locker:spill:papers:b', () =>
            mergePartGeometries([
              // Fallen manila/archive folders
              createBoxPart(0.19, 0.012, 0.14, { x: 0.06, y: 0.006, z: 0.02, ry: 0.22 }),
              createBoxPart(0.17, 0.01, 0.13, { x: -0.05, y: 0.009, z: -0.03, ry: -0.62 }),
            ])
          ),
        },
      ]
    case 'debris':
      return [
        {
          materialKey: 'lockerPaint',
          geometry: getPooledPropGeometry('storage_locker:spill:debris:a', () => {
            const g = mergePartGeometries([
              // Dislodged bent shelf section lying flat on floor
              createBoxPart(0.32, 0.018, 0.22, { x: 0, y: 0.009, z: 0, ry: 0.28 }),
              createBoxPart(0.32, 0.024, 0.014, { x: 0.025, y: 0.012, z: 0.1, ry: 0.28 }),
            ])
            return applyLockerSteelSurface(g, 'battered', 'door')
          }),
        },
        {
          materialKey: 'rustyMetal',
          geometry: getPooledPropGeometry('storage_locker:spill:debris:b', () =>
            mergePartGeometries([
              // Sheared steel brackets & detached hinge strap
              createBoxPart(0.16, 0.014, 0.024, { x: -0.1, y: 0.007, z: 0.11, ry: -0.55 }),
              createBoxPart(0.12, 0.014, 0.022, { x: 0.12, y: 0.007, z: -0.09, ry: 0.72 }),
              createBoxPart(0.052, 0.014, 0.036, { x: -0.04, y: 0.007, z: -0.12, ry: 0.18 }),
            ])
          ),
        },
      ]
    case 'boxes':
    default:
      return [
        {
          materialKey: 'weatheredWood',
          geometry: getPooledPropGeometry('storage_locker:spill:boxes:a', () =>
            mergePartGeometries([
              // Tipped wooden/cardboard supply crate grounded at y = 0
              createBoxPart(0.21, 0.12, 0.17, { x: -0.04, y: 0.06, z: -0.02, ry: 0.36 }),
            ])
          ),
        },
        {
          materialKey: 'darkSteel',
          geometry: getPooledPropGeometry('storage_locker:spill:boxes:b', () =>
            mergePartGeometries([
              // Fallen lidded steel tin + loose lid resting beside crate
              createBoxPart(0.13, 0.095, 0.12, { x: 0.095, y: 0.0475, z: 0.06, ry: -0.44 }),
              createBoxPart(0.136, 0.014, 0.126, { x: 0.03, y: 0.007, z: 0.13, ry: 0.65 }),
            ])
          ),
        },
      ]
  }
}

function resolveLockerShelfSpecs(shelfLayout = 'intact_dual_bay', collapsedBay = 'left') {
  const shelves = []
  const rods = []
  const leftX = -0.195
  const rightX = 0.195

  switch (shelfLayout) {
    case 'left_bay_only':
      shelves.push(
        { bay: 'left', x: leftX, y: 0.48, z: -0.045, rz: 0, variant: 'intact' },
        { bay: 'left', x: leftX, y: 0.94, z: -0.045, rz: 0, variant: 'intact' },
        { bay: 'left', x: leftX, y: 1.4, z: -0.045, rz: 0, variant: 'intact' },
        // Upper hat shelf + coat rod in right tall bay
        { bay: 'right', x: rightX, y: 1.46, z: -0.045, rz: 0, variant: 'intact' }
      )
      rods.push({ bay: 'right', x: rightX, y: 1.38, z: -0.045 })
      break
    case 'right_bay_only':
      shelves.push(
        { bay: 'right', x: rightX, y: 0.48, z: -0.045, rz: 0, variant: 'intact' },
        { bay: 'right', x: rightX, y: 0.94, z: -0.045, rz: 0, variant: 'intact' },
        { bay: 'right', x: rightX, y: 1.4, z: -0.045, rz: 0, variant: 'intact' },
        { bay: 'left', x: leftX, y: 1.46, z: -0.045, rz: 0, variant: 'intact' }
      )
      rods.push({ bay: 'left', x: leftX, y: 1.38, z: -0.045 })
      break
    case 'uneven_warped':
      shelves.push(
        { bay: 'left', x: leftX, y: 0.42, z: -0.045, rz: 0.04, variant: 'warped' },
        { bay: 'left', x: leftX, y: 0.88, z: -0.045, rz: -0.05, variant: 'warped' },
        { bay: 'left', x: leftX, y: 1.36, z: -0.045, rz: 0.03, variant: 'intact' },
        { bay: 'right', x: rightX, y: 0.56, z: -0.045, rz: -0.04, variant: 'warped' },
        { bay: 'right', x: rightX, y: 1.06, z: -0.045, rz: 0.05, variant: 'warped' },
        { bay: 'right', x: rightX, y: 1.48, z: -0.045, rz: -0.03, variant: 'intact' }
      )
      break
    case 'collapsed_angled': {
      const intactBay = collapsedBay === 'left' ? 'right' : 'left'
      const intactX = intactBay === 'left' ? leftX : rightX
      const collX = collapsedBay === 'left' ? leftX : rightX
      const tiltDir = collapsedBay === 'left' ? -1 : 1
      shelves.push(
        { bay: intactBay, x: intactX, y: 0.52, z: -0.045, rz: 0, variant: 'intact' },
        { bay: intactBay, x: intactX, y: 1.02, z: -0.045, rz: 0, variant: 'warped' },
        { bay: intactBay, x: intactX, y: 1.44, z: -0.045, rz: 0, variant: 'intact' },
        // Collapsed angled middle shelf resting diagonally from sheared bracket
        { bay: collapsedBay, x: collX, y: 0.62, z: -0.045, rz: tiltDir * 0.34, variant: 'damaged_bracket', collapsed: true },
        { bay: collapsedBay, x: collX, y: 1.34, z: -0.045, rz: -tiltDir * 0.14, variant: 'damaged_bracket' }
      )
      break
    }
    case 'partially_missing':
      shelves.push(
        { bay: 'left', x: leftX, y: 0.54, z: -0.045, rz: 0, variant: 'intact' },
        { bay: 'left', x: leftX, y: 1.38, z: -0.045, rz: 0, variant: 'intact' },
        { bay: 'right', x: rightX, y: 0.96, z: -0.045, rz: 0, variant: 'warped' }
      )
      break
    case 'damaged_brackets':
      shelves.push(
        { bay: 'left', x: leftX, y: 0.5, z: -0.045, rz: -0.1, variant: 'damaged_bracket' },
        { bay: 'left', x: leftX, y: 1.0, z: -0.045, rz: 0.09, variant: 'damaged_bracket' },
        { bay: 'left', x: leftX, y: 1.44, z: -0.045, rz: -0.07, variant: 'damaged_bracket' },
        { bay: 'right', x: rightX, y: 0.54, z: -0.045, rz: 0.11, variant: 'damaged_bracket' },
        { bay: 'right', x: rightX, y: 1.08, z: -0.045, rz: -0.08, variant: 'damaged_bracket' }
      )
      break
    case 'intact_dual_bay':
    default:
      shelves.push(
        { bay: 'left', x: leftX, y: 0.52, z: -0.045, rz: 0, variant: 'intact' },
        { bay: 'left', x: leftX, y: 0.98, z: -0.045, rz: 0, variant: 'intact' },
        { bay: 'left', x: leftX, y: 1.42, z: -0.045, rz: 0, variant: 'intact' },
        { bay: 'right', x: rightX, y: 0.52, z: -0.045, rz: 0, variant: 'intact' },
        { bay: 'right', x: rightX, y: 0.98, z: -0.045, rz: 0, variant: 'intact' },
        { bay: 'right', x: rightX, y: 1.42, z: -0.045, rz: 0, variant: 'intact' }
      )
      break
  }

  return { shelves, rods }
}

function buildDoorLocalMatrix(side, angle, crooked = false) {
  const pivotX = side === 'left' ? -0.386 : 0.386
  const pivotY = 0.075
  const pivotZ = 0.172
  const ry = side === 'left' ? -angle : angle
  const rz = crooked ? (side === 'left' ? -0.048 : 0.048) : 0
  const rx = crooked ? 0.028 : 0
  const pos = new THREE.Vector3(pivotX, crooked ? pivotY - 0.012 : pivotY, pivotZ)
  const quat = new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, 'YXZ'))
  return new THREE.Matrix4().compose(pos, quat, new THREE.Vector3(1, 1, 1))
}

function resolveLockerPoseRotationSpec(desc) {
  const isOverturned = Boolean(desc?.isOverturned) || desc?.poseFamily === 'overturned'
  if (!isOverturned) {
    const layout = desc?.layoutMode || 'wall_backed'
    const leanSide = desc?.leanSide || 'none'
    const leanSign =
      layout === 'leaning_left' || leanSide === 'left'
        ? 1
        : layout === 'leaning_right' || leanSide === 'right'
          ? -1
          : 0
    if (leanSign !== 0) {
      return { rx: 0, ry: 0, rz: leanSign * 0.095, centerXZ: false, centerX: true }
    }
    return { rx: 0, ry: 0, rz: 0, centerXZ: false, centerX: false }
  }

  const pose = desc?.fallenPose || 'corridor_parallel_fallen'
  const turnSign = desc?.turnSign >= 0 ? 1 : -1
  switch (pose) {
    case 'back_fall':
      return { rx: -Math.PI * 0.5, ry: 0, rz: 0, centerXZ: true }
    case 'front_fall':
      return { rx: Math.PI * 0.5, ry: 0, rz: 0, centerXZ: true }
    case 'left_side_fall':
      return { rx: 0, ry: 0, rz: Math.PI * 0.5, centerXZ: true }
    case 'right_side_fall':
      return { rx: 0, ry: 0, rz: -Math.PI * 0.5, centerXZ: true }
    case 'corridor_parallel_fallen':
      return { rx: -Math.PI * 0.5, ry: turnSign * Math.PI * 0.5, rz: 0, centerXZ: true }
    case 'diagonal_fall': {
      const skew = Number.isFinite(desc?.skewYaw) ? desc.skewYaw : turnSign * 0.48
      const base = desc?.diagonalBasePose || 'back_fall'
      if (base === 'left_side_fall') {
        return { rx: 0, ry: skew, rz: Math.PI * 0.5, centerXZ: true }
      }
      if (base === 'right_side_fall') {
        return { rx: 0, ry: skew, rz: -Math.PI * 0.5, centerXZ: true }
      }
      return { rx: -Math.PI * 0.5, ry: skew, rz: 0, centerXZ: true }
    }
    case 'wall_supported_fall':
      return { rx: -1.32, ry: 0, rz: 0, centerXZ: true }
    case 'corner_supported_fall':
      return { rx: -1.34, ry: 0, rz: 0, centerXZ: true }
    case 'partially_overturned_wall': {
      const leanDir = desc?.leanSide === 'left' ? 1 : desc?.leanSide === 'right' ? -1 : turnSign
      return { rx: -1.33, ry: 0, rz: leanDir * 0.15, centerXZ: true }
    }
    default:
      return { rx: -Math.PI * 0.5, ry: Math.PI * 0.5, rz: 0, centerXZ: true }
  }
}

function getLockerPoseTransformData(desc, hullParts, cacheKey) {
  const cached = lockerPoseTransformCache.get(cacheKey)
  if (cached) return cached

  const rotSpec = resolveLockerPoseRotationSpec(desc)
  const rotMat = new THREE.Matrix4().makeRotationFromEuler(
    new THREE.Euler(rotSpec.rx, rotSpec.ry, rotSpec.rz, 'YXZ')
  )

  let carcassMinX = Infinity
  let carcassMaxX = -Infinity
  let carcassMinZ = Infinity
  let carcassMaxZ = -Infinity
  let minX = Infinity
  let maxX = -Infinity
  let minY = Infinity
  let maxY = -Infinity
  let minZ = Infinity
  let maxZ = -Infinity
  const v = new THREE.Vector3()
  const combined = new THREE.Matrix4()

  for (let i = 0; i < hullParts.length; i += 1) {
    const part = hullParts[i]
    const posAttr = part.geometry?.attributes?.position
    if (!posAttr) continue
    combined.multiplyMatrices(rotMat, part.localMatrix)
    const isCarcass = i === 0
    for (let k = 0; k < posAttr.count; k += 1) {
      v.fromBufferAttribute(posAttr, k).applyMatrix4(combined)
      if (v.x < minX) minX = v.x
      if (v.x > maxX) maxX = v.x
      if (v.y < minY) minY = v.y
      if (v.y > maxY) maxY = v.y
      if (v.z < minZ) minZ = v.z
      if (v.z > maxZ) maxZ = v.z
      if (isCarcass) {
        if (v.x < carcassMinX) carcassMinX = v.x
        if (v.x > carcassMaxX) carcassMaxX = v.x
        if (v.z < carcassMinZ) carcassMinZ = v.z
        if (v.z > carcassMaxZ) carcassMaxZ = v.z
      }
    }
  }

  const refMinX = Number.isFinite(carcassMinX) ? carcassMinX : minX
  const refMaxX = Number.isFinite(carcassMaxX) ? carcassMaxX : maxX
  const refMinZ = Number.isFinite(carcassMinZ) ? carcassMinZ : minZ
  const refMaxZ = Number.isFinite(carcassMaxZ) ? carcassMaxZ : maxZ

  const shiftX = (rotSpec.centerXZ || rotSpec.centerX) && Number.isFinite(refMinX) ? -(refMinX + refMaxX) * 0.5 : 0
  const shiftY = Number.isFinite(minY) ? -minY : 0
  const shiftZ = rotSpec.centerXZ && Number.isFinite(refMinZ) ? -(refMinZ + refMaxZ) * 0.5 : 0

  const poseMat = new THREE.Matrix4().makeTranslation(shiftX, shiftY, shiftZ).multiply(rotMat)
  const result = {
    poseMat,
    bounds: {
      minX: minX + shiftX,
      maxX: maxX + shiftX,
      minY: 0,
      maxY: maxY + shiftY,
      minZ: minZ + shiftZ,
      maxZ: maxZ + shiftZ,
    },
  }
  lockerPoseTransformCache.set(cacheKey, result)
  return result
}

function getLockerDetachedDoorFitData(mode, side, doorVariant, hwVariant) {
  const key = `${mode}:${side}:${doorVariant}:${hwVariant}`
  const cached = lockerDetachedDoorPoseCache.get(key)
  if (cached) return cached

  const doorGeo = getPooledLockerDoorPanelGeometry(side, doorVariant)
  const hwGeo = getPooledLockerDoorHardwareGeometry(side, hwVariant)
  const sideSign = side === 'left' ? -1 : 1

  let rotEuler
  if (mode === 'leaning_carcass') {
    // Stand nearly vertical leaning inward against the carcass side wall (tilt around local X after ±90° Y turn)
    rotEuler = new THREE.Euler(0.095, sideSign * Math.PI * 0.5, 0, 'YXZ')
  } else if (mode === 'floor_angled') {
    // Lying flat on floor with slight edge lift (front face upward, length along X)
    rotEuler = new THREE.Euler(-Math.PI * 0.5 + 0.08, 0, Math.PI * 0.5, 'YXZ')
  } else {
    // floor_flat: resting completely flat on floor (length along X, width along Z)
    rotEuler = new THREE.Euler(-Math.PI * 0.5, 0, Math.PI * 0.5, 'YXZ')
  }

  const rotMat = new THREE.Matrix4().makeRotationFromEuler(rotEuler)
  let minX = Infinity
  let maxX = -Infinity
  let minY = Infinity
  let maxY = -Infinity
  let minZ = Infinity
  let maxZ = -Infinity
  const v = new THREE.Vector3()

  for (const geo of [doorGeo, hwGeo]) {
    const posAttr = geo.attributes.position
    for (let k = 0; k < posAttr.count; k += 1) {
      v.fromBufferAttribute(posAttr, k).applyMatrix4(rotMat)
      if (v.x < minX) minX = v.x
      if (v.x > maxX) maxX = v.x
      if (v.y < minY) minY = v.y
      if (v.y > maxY) maxY = v.y
      if (v.z < minZ) minZ = v.z
      if (v.z > maxZ) maxZ = v.z
    }
  }

  const shiftX = -(minX + maxX) * 0.5
  const shiftY = -minY
  const shiftZ = -(minZ + maxZ) * 0.5
  const localFitMat = new THREE.Matrix4().makeTranslation(shiftX, shiftY, shiftZ).multiply(rotMat)
  const result = {
    localFitMat,
    bounds: {
      minX: minX + shiftX,
      maxX: maxX + shiftX,
      minY: 0,
      maxY: maxY + shiftY,
      minZ: minZ + shiftZ,
      maxZ: maxZ + shiftZ,
    },
  }
  lockerDetachedDoorPoseCache.set(key, result)
  return result
}

function getStorageLockerDescriptorParts(desc = null) {
  const isOverturned = Boolean(desc?.isOverturned) || desc?.poseFamily === 'overturned'
  const poseFamily = isOverturned ? 'overturned' : 'upright'
  const activePose = isOverturned
    ? desc?.fallenPose || 'corridor_parallel_fallen'
    : desc?.layoutMode || 'wall_backed'
  const damagePreset = desc?.damagePreset || 'aged_scratched'
  const carcassStyle = resolveLockerCarcassStyle(damagePreset)
  const doorState = desc?.doorState || 'right_open_left_closed'
  const leftPresent = desc?.leftDoorPresent !== undefined ? Boolean(desc.leftDoorPresent) : true
  const rightPresent = desc?.rightDoorPresent !== undefined ? Boolean(desc.rightDoorPresent) : true
  const leftAngle = Number.isFinite(desc?.leftDoorAngle) ? desc.leftDoorAngle : 0
  const rightAngle = Number.isFinite(desc?.rightDoorAngle) ? desc.rightDoorAngle : 0.82
  const leftCrooked = Boolean(desc?.leftDoorCrooked)
  const rightCrooked = Boolean(desc?.rightDoorCrooked)
  const leftBent = Boolean(desc?.leftDoorBent)
  const rightBent = Boolean(desc?.rightDoorBent)
  const shelfLayout = desc?.shelfLayout || 'intact_dual_bay'
  const collapsedBay = desc?.collapsedBay || 'left'
  const contentPreset = desc?.contentPreset || 'storage_boxes'
  const contentDensity = desc?.contentDensity || 'moderate'
  const leftBayFill = Number.isInteger(desc?.leftBayFill) ? desc.leftBayFill : 1
  const rightBayFill = Number.isInteger(desc?.rightBayFill) ? desc.rightBayFill : 2
  const contentSeed = Number.isInteger(desc?.contentSeedVariant) ? desc.contentSeedVariant : 0
  const leanSide = desc?.leanSide || 'none'

  const identityMat = new THREE.Matrix4()
  const localBodyParts = []
  const hullParts = []

  // 1. Carcass shell + optional bottom corrosion skirt + carcass hinge/rail hardware
  const carcassGeo = getPooledLockerCarcassGeometry(carcassStyle)
  const carcassEntry = {
    name: 'locker-frame',
    geometry: carcassGeo,
    materialKey: 'lockerPaint',
    castShadow: true,
    localMatrix: identityMat,
  }
  localBodyParts.push(carcassEntry)
  hullParts.push(carcassEntry)

  if (damagePreset === 'rusted_bottom_corroded' || damagePreset === 'heavily_battered_open') {
    const rustEntry = {
      name: 'locker-rust-trim',
      geometry: getPooledLockerRustTrimGeometry(),
      materialKey: 'rustyMetal',
      castShadow: true,
      localMatrix: identityMat,
    }
    localBodyParts.push(rustEntry)
    hullParts.push(rustEntry)
  }

  const carcassHwEntry = {
    name: 'locker-carcass-hardware',
    geometry: getPooledLockerCarcassHardwareGeometry(),
    materialKey: 'darkSteel',
    castShadow: false,
    localMatrix: identityMat,
  }
  localBodyParts.push(carcassHwEntry)
  hullParts.push(carcassHwEntry)

  // 2. Independently hinged left and right doors + door hardware
  const defaultDoorVariant =
    damagePreset === 'dented_panels' || damagePreset === 'heavily_battered_open'
      ? 'dented'
      : damagePreset === 'sprung_doors_broken_hinge'
        ? 'bent'
        : 'intact'
  const hwDamaged =
    doorState === 'damaged_hardware' ||
    damagePreset === 'sprung_doors_broken_hinge' ||
    damagePreset === 'heavily_battered_open'

  if (leftPresent) {
    const leftVariant = leftBent ? 'bent' : defaultDoorVariant
    const leftHwVariant = hwDamaged || leftCrooked ? 'damaged' : 'intact'
    const leftMat = buildDoorLocalMatrix('left', leftAngle, leftCrooked)
    const leftDoorEntry = {
      name: 'locker-door-left',
      geometry: getPooledLockerDoorPanelGeometry('left', leftVariant),
      materialKey: 'lockerPaint',
      castShadow: true,
      localMatrix: leftMat,
    }
    localBodyParts.push(leftDoorEntry)
    hullParts.push(leftDoorEntry)
    const leftHwEntry = {
      name: 'locker-door-hw-left',
      geometry: getPooledLockerDoorHardwareGeometry('left', leftHwVariant),
      materialKey: 'rustyMetal',
      castShadow: false,
      localMatrix: leftMat,
    }
    localBodyParts.push(leftHwEntry)
    hullParts.push(leftHwEntry)
  }

  if (rightPresent) {
    const rightVariant = rightBent ? 'bent' : defaultDoorVariant
    const rightHwVariant = hwDamaged || rightCrooked ? 'damaged' : 'intact'
    const rightMat = buildDoorLocalMatrix('right', rightAngle, rightCrooked)
    const rightDoorEntry = {
      name: 'locker-door-right',
      geometry: getPooledLockerDoorPanelGeometry('right', rightVariant),
      materialKey: 'lockerPaint',
      castShadow: true,
      localMatrix: rightMat,
    }
    localBodyParts.push(rightDoorEntry)
    hullParts.push(rightDoorEntry)
    const rightHwEntry = {
      name: 'locker-door-hw-right',
      geometry: getPooledLockerDoorHardwareGeometry('right', rightHwVariant),
      materialKey: 'rustyMetal',
      castShadow: false,
      localMatrix: rightMat,
    }
    localBodyParts.push(rightHwEntry)
    hullParts.push(rightHwEntry)
  }

  // 3. Interior shelves & contents (strictly culled behind fully closed solid doors!)
  const leftBayReadable = !leftPresent || leftAngle > 0.14 || leftCrooked || leftBent
  const rightBayReadable = !rightPresent || rightAngle > 0.14 || rightCrooked || rightBent
  const interiorReadable = doorState !== 'both_closed' && (leftBayReadable || rightBayReadable)

  if (interiorReadable) {
    const { shelves, rods } = resolveLockerShelfSpecs(shelfLayout, collapsedBay)

    for (let i = 0; i < shelves.length; i += 1) {
      const sh = shelves[i]
      if (sh.bay === 'left' && !leftBayReadable) continue
      if (sh.bay === 'right' && !rightBayReadable) continue
      const shMat = new THREE.Matrix4().compose(
        new THREE.Vector3(sh.x, sh.y, sh.z),
        new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, sh.rz)),
        new THREE.Vector3(1, 1, 1)
      )
      localBodyParts.push({
        name: `locker-shelf-${sh.bay}`,
        geometry: getPooledLockerShelfGeometry(sh.variant),
        materialKey: sh.variant === 'damaged_bracket' ? 'rustyMetal' : 'darkSteel',
        castShadow: false,
        localMatrix: shMat,
      })
    }

    for (let i = 0; i < rods.length; i += 1) {
      const rod = rods[i]
      if (rod.bay === 'left' && !leftBayReadable) continue
      if (rod.bay === 'right' && !rightBayReadable) continue
      localBodyParts.push({
        name: `locker-rod-${rod.bay}`,
        geometry: getPooledLockerCoatRodGeometry(),
        materialKey: 'rustyMetal',
        castShadow: false,
        localMatrix: new THREE.Matrix4().makeTranslation(rod.x, rod.y, rod.z),
      })
    }

    // Populate shelf surfaces + locker floor with varied interior contents
    if (contentDensity !== 'empty') {
      const contentPair = getPooledLockerContentPair(contentPreset)
      const maxPerBay =
        contentDensity === 'cluttered'
          ? 3
          : contentDensity === 'moderate'
            ? 2
            : contentDensity === 'spilled'
              ? 1
              : 1

      const bayList = []
      if (leftBayReadable) bayList.push({ bay: 'left', x: -0.195, fill: leftBayFill })
      if (rightBayReadable) bayList.push({ bay: 'right', x: 0.195, fill: rightBayFill })

      for (let b = 0; b < bayList.length; b += 1) {
        const bayInfo = bayList[b]
        // Collect usable surfaces in this bay: bottom floor (y = 0.072) + non-collapsed shelves
        const surfaces = [{ y: 0.072, rz: 0 }]
        for (let s = 0; s < shelves.length; s += 1) {
          const sh = shelves[s]
          if (sh.bay !== bayInfo.bay || sh.collapsed) continue
          surfaces.push({ y: sh.y + 0.011, rz: sh.rz })
        }

        const itemCount =
          contentDensity === 'sparse' && bayInfo.fill === 0
            ? 0
            : Math.min(surfaces.length, maxPerBay + (bayInfo.fill >= 2 && contentDensity === 'moderate' ? 1 : 0))

        for (let k = 0; k < itemCount; k += 1) {
          const surfIdx = (k + bayInfo.fill + contentSeed) % surfaces.length
          const surf = surfaces[surfIdx]
          const yawSpin = ((bayInfo.fill + k * 2 + contentSeed) % 4 - 1.5) * 0.22
          const itemMat = new THREE.Matrix4().compose(
            new THREE.Vector3(bayInfo.x, surf.y, -0.045),
            new THREE.Quaternion().setFromEuler(new THREE.Euler(0, yawSpin, surf.rz, 'YXZ')),
            new THREE.Vector3(0.92, 0.92, 0.92)
          )

          // Alternate primary/secondary content meshes so shelves never look like cloned duplicates
          const emitA = (k + bayInfo.fill) % 3 !== 2
          const emitB = (k + bayInfo.fill + contentSeed) % 2 === 0 || contentDensity === 'cluttered'
          if (emitA) {
            localBodyParts.push({
              name: `locker-content-${bayInfo.bay}-a`,
              geometry: contentPair[0].geometry,
              materialKey: contentPair[0].materialKey,
              castShadow: false,
              localMatrix: itemMat,
            })
          }
          if (emitB) {
            localBodyParts.push({
              name: `locker-content-${bayInfo.bay}-b`,
              geometry: contentPair[1].geometry,
              materialKey: contentPair[1].materialKey,
              castShadow: false,
              localMatrix: itemMat,
            })
          }
        }
      }
    }
  }

  // 4. Apply exact vertex-grounded pose transform (upright, leaning, or overturned)
  const skewQ = Math.round((Number(desc?.skewYaw) || 0) * 25)
  const turnSignKey = desc?.turnSign >= 0 ? 1 : -1
  const poseKey = `${poseFamily}:${activePose}:${leanSide}:${turnSignKey}:${skewQ}:${desc?.diagonalBasePose || ''}:${leftPresent ? 1 : 0}:${rightPresent ? 1 : 0}:${Math.round(leftAngle * 25)}:${Math.round(rightAngle * 25)}:${leftCrooked ? 1 : 0}:${rightCrooked ? 1 : 0}:${carcassStyle}`
  const { poseMat } = getLockerPoseTransformData(desc, hullParts, poseKey)

  const parts = []
  for (let i = 0; i < localBodyParts.length; i += 1) {
    const bp = localBodyParts[i]
    parts.push({
      name: bp.name,
      geometry: bp.geometry,
      materialKey: bp.materialKey,
      castShadow: bp.castShadow,
      localMatrix: new THREE.Matrix4().multiplyMatrices(poseMat, bp.localMatrix),
    })
  }

  // 5. Detached door grounded independently at y = 0 (never floating, synced 1:1 with OBB)
  if (desc?.detachedDoorPlacement) {
    const dp = desc.detachedDoorPlacement
    const detSide = dp.side || 'left'
    const detDoorVariant =
      damagePreset === 'heavily_battered_open' || damagePreset === 'sprung_doors_broken_hinge'
        ? 'bent'
        : 'dented'
    const detHwVariant = hwDamaged ? 'damaged' : 'intact'
    const { localFitMat } = getLockerDetachedDoorFitData(
      dp.mode || 'floor_flat',
      detSide,
      detDoorVariant,
      detHwVariant
    )
    const detWorldMat = new THREE.Matrix4().compose(
      new THREE.Vector3(dp.x, 0, dp.z),
      new THREE.Quaternion().setFromAxisAngle(_propUpAxis, dp.yaw || 0),
      new THREE.Vector3(1, 1, 1)
    )
    const detFinalMat = new THREE.Matrix4().multiplyMatrices(detWorldMat, localFitMat)
    parts.push(
      {
        name: 'locker-detached-door',
        geometry: getPooledLockerDoorPanelGeometry(detSide, detDoorVariant),
        materialKey: 'lockerPaint',
        castShadow: true,
        localMatrix: detFinalMat,
      },
      {
        name: 'locker-detached-door-hw',
        geometry: getPooledLockerDoorHardwareGeometry(detSide, detHwVariant),
        materialKey: 'rustyMetal',
        castShadow: false,
        localMatrix: detFinalMat,
      }
    )
  }

  // 6. Grounded floor spills (non-blocking, validated clear of walls/carcass/doors/props)
  if (desc?.spillPlacement && desc?.spillArrangement && desc?.spillDensity !== 'none') {
    const sp = desc.spillPlacement
    const spillScale =
      desc.spillDensity === 'heavy' ? 1.06 : desc.spillDensity === 'moderate' ? 0.94 : 0.82
    const spillBaseMat = new THREE.Matrix4().compose(
      new THREE.Vector3(sp.x, 0, sp.z),
      new THREE.Quaternion().setFromAxisAngle(_propUpAxis, sp.yaw || 0),
      new THREE.Vector3(spillScale, spillScale, spillScale)
    )

    const kitsToEmit = []
    switch (desc.spillArrangement) {
      case 'fallen_boxes_containers':
        kitsToEmit.push({ kit: 'boxes', dx: 0, dz: 0, ry: 0 })
        break
      case 'tools_parts_spill':
        kitsToEmit.push({ kit: 'tools', dx: 0, dz: 0, ry: 0 })
        break
      case 'papers_folders_scatter':
        kitsToEmit.push({ kit: 'papers', dx: 0, dz: 0, ry: 0 })
        break
      case 'hardware_shelf_debris':
        kitsToEmit.push({ kit: 'debris', dx: 0, dz: 0, ry: 0 })
        break
      case 'overturned_side_cluster':
        kitsToEmit.push(
          { kit: 'boxes', dx: -0.05, dz: -0.03, ry: 0.15 },
          { kit: 'papers', dx: 0.06, dz: 0.05, ry: -0.3 }
        )
        break
      case 'mixed_abandoned_spill':
      default:
        kitsToEmit.push(
          { kit: 'tools', dx: -0.04, dz: 0.02, ry: 0.2 },
          { kit: 'papers', dx: 0.05, dz: -0.04, ry: -0.35 }
        )
        break
    }

    for (let k = 0; k < kitsToEmit.length; k += 1) {
      const entry = kitsToEmit[k]
      const kitParts = getPooledLockerSpillKit(entry.kit)
      const subMat = new THREE.Matrix4().compose(
        new THREE.Vector3(entry.dx, 0, entry.dz),
        new THREE.Quaternion().setFromAxisAngle(_propUpAxis, entry.ry),
        new THREE.Vector3(1, 1, 1)
      )
      const finalSpillMat = new THREE.Matrix4().multiplyMatrices(spillBaseMat, subMat)
      for (let j = 0; j < kitParts.length; j += 1) {
        parts.push({
          name: `locker-spill-${entry.kit}`,
          geometry: kitParts[j].geometry,
          materialKey: kitParts[j].materialKey,
          castShadow: false,
          localMatrix: finalSpillMat,
        })
      }
    }
  }

  return parts
}

function buildStorageLocker(materials = getEnvironmentalPropMaterials(), desc = null) {
  const group = new THREE.Group()
  group.name = desc?.isOverturned ? 'prop-storage-locker-overturned' : 'prop-storage-locker'
  const parts = getStorageLockerDescriptorParts(desc)
  for (let i = 0; i < parts.length; i += 1) {
    const part = parts[i]
    const mat = materials[part.materialKey] || materials.lockerPaint || materials.lockerBlue
    const mesh = makePropMesh(part.geometry, mat, part.name)
    mesh.castShadow = Boolean(part.castShadow)
    mesh.applyMatrix4(part.localMatrix)
    group.add(mesh)
  }
  return group
}

// ---------------------------------------------------------------------------
// Procedural Storage Shelf (Upright, Leaning, Damaged & Overturned) — Modular Pooled Builders
// ---------------------------------------------------------------------------

const shelfPoseTransformCache = new Map()
const shelfDetachedPlatformPoseCache = new Map()

const SHELF_TIER_HEIGHTS = Object.freeze([0.12, 0.52, 0.96, 1.4])

function resolveShelfWearTone(wearPreset = 'aged_galvanized') {
  if (wearPreset === 'rust_pitted' || wearPreset === 'bent_oxidized') return 'oxidized'
  if (wearPreset === 'grime_stained') return 'grime'
  return 'galvanized'
}

function resolveShelfFrameStyle(structuralPreset = 'intact_industrial') {
  switch (structuralPreset) {
    case 'broken_beams':
      return 'broken_beams'
    case 'bent_uprights':
      return 'bent_uprights'
    case 'partially_collapsed':
      return 'partially_collapsed'
    case 'twisted_frame':
      return 'twisted_frame'
    default:
      return 'intact'
  }
}

function shadeShelfSteelVertex(vx, vy, vz, wearTone = 'galvanized', strain = 0) {
  const n1 = Math.sin(vx * 18.7 + vy * 7.4 + vz * 14.3) * 0.5 + 0.5
  const n2 = Math.cos(vx * 10.2 - vy * 15.8 + vz * 11.1) * 0.5 + 0.5
  let r = 0.95 + (n1 - 0.5) * 0.08
  let g = 0.96 + (n2 - 0.5) * 0.08
  let b = 0.98 + (n1 - 0.5) * 0.07

  // Floor moisture grime gradient at post bases
  const damp = 1 - smoothstep(0.0, 0.34, vy)
  r *= 1 - damp * 0.2
  g *= 1 - damp * 0.23
  b *= 1 - damp * 0.27

  if (wearTone === 'oxidized') {
    const rust = smoothstep(0.46, 0.88, n1 * 0.58 + n2 * 0.42) * (0.55 + damp * 0.45)
    r = lerp(r, 0.72, rust * 0.65)
    g = lerp(g, 0.46, rust * 0.72)
    b = lerp(b, 0.34, rust * 0.78)
  } else if (wearTone === 'grime') {
    const soot = smoothstep(0.38, 0.86, n2 * 0.65 + n1 * 0.35)
    r *= 1 - soot * 0.26
    g *= 1 - soot * 0.27
    b *= 1 - soot * 0.24
  } else {
    const scuff = smoothstep(0.66, 0.94, n1)
    r *= 1 - scuff * 0.1
    g *= 1 - scuff * 0.1
    b *= 1 - scuff * 0.08
  }

  if (strain > 0.001) {
    const k = clamp(strain * 12, 0, 0.34)
    r *= 1 - k * 0.75
    g *= 1 - k * 0.88
    b *= 1 - k
  }
  return [clamp(r, 0.28, 1.06), clamp(g, 0.25, 1.06), clamp(b, 0.23, 1.06)]
}

function applyShelfSteelSurface(geo, wearTone = 'galvanized', deformFn = null) {
  const pos = geo.attributes.position
  const count = pos.count
  const colors = new Float32Array(count * 3)
  let needsNormals = false

  for (let i = 0; i < count; i += 1) {
    let vx = pos.getX(i)
    let vy = pos.getY(i)
    let vz = pos.getZ(i)
    let strain = 0

    if (deformFn) {
      const d = deformFn(vx, vy, vz)
      if (d) {
        vx += d.dx
        vy += d.dy
        vz += d.dz
        strain = Math.hypot(d.dx, d.dy, d.dz)
        pos.setXYZ(i, vx, vy, vz)
        needsNormals = true
      }
    }

    const [cr, cg, cb] = shadeShelfSteelVertex(vx, vy, vz, wearTone, strain)
    colors[i * 3] = cr
    colors[i * 3 + 1] = cg
    colors[i * 3 + 2] = cb
  }

  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3))
  if (needsNormals) {
    geo.computeVertexNormals()
  }
  return geo
}

function createSubdivBoxPart(w, h, d, sw, sh, sd, opts) {
  return [new THREE.BoxGeometry(w, h, d, sw, sh, sd), opts]
}

// Pooled industrial shelf steel uprights + beams (`storage_shelf:frame:<style>:<wearTone>`)
function getPooledShelfFrameGeometry(frameStyle = 'intact', wearTone = 'galvanized') {
  return getPooledPropGeometry(`storage_shelf:frame:${frameStyle}:${wearTone}`, () => {
    const postX = [-0.43, 0.43]
    const postZ = [-0.19, 0.19]
    const parts = []

    for (const px of postX) {
      for (const pz of postZ) {
        // Subdivided slotted vertical upright post
        parts.push(createSubdivBoxPart(0.036, 1.44, 0.036, 1, 6, 1, { x: px, y: 0.72, z: pz }))
        // Footpad grounded flush at y = 0
        parts.push(createBoxPart(0.056, 0.012, 0.056, { x: px, y: 0.006, z: pz }))
        // Top post end-cap
        parts.push(createBoxPart(0.042, 0.01, 0.042, { x: px, y: 1.435, z: pz }))
      }
    }

    // Perimeter horizontal tie beams (top + bottom)
    if (frameStyle !== 'broken_beams') {
      parts.push(createBoxPart(0.84, 0.024, 0.018, { x: 0, y: 0.11, z: -0.19 }))
      parts.push(createBoxPart(0.84, 0.024, 0.018, { x: 0, y: 1.39, z: -0.19 }))
      parts.push(createBoxPart(0.016, 0.028, 0.36, { x: -0.432, y: 0.75, z: 0 }))
      parts.push(createBoxPart(0.016, 0.028, 0.36, { x: 0.432, y: 0.75, z: 0 }))
    } else {
      // Sheared lower tie beam + sagging broken side tie rail
      parts.push(createBoxPart(0.84, 0.024, 0.018, { x: 0, y: 0.11, z: -0.19 }))
      parts.push(createBoxPart(0.42, 0.024, 0.018, { x: -0.21, y: 1.385, z: -0.19, rz: -0.04 }))
      parts.push(createBoxPart(0.36, 0.024, 0.018, { x: 0.24, y: 1.33, z: -0.19, rz: -0.28 }))
      parts.push(createBoxPart(0.016, 0.028, 0.36, { x: -0.432, y: 0.75, z: 0 }))
      parts.push(createBoxPart(0.016, 0.028, 0.21, { x: 0.432, y: 0.7, z: -0.075, rx: 0.34 }))
    }

    const merged = mergePartGeometries(parts)

    let deformFn = null
    if (frameStyle === 'bent_uprights') {
      deformFn = (vx, vy) => {
        const hNorm = clamp(vy / 1.44, 0, 1)
        const midBow = Math.sin(hNorm * Math.PI)
        const sideSign = vx >= 0 ? 1 : -1
        return {
          dx: sideSign * midBow * 0.02 + Math.sin(hNorm * Math.PI * 0.7) * 0.012,
          dy: 0,
          dz: midBow * 0.012 * (vx >= 0 ? 1 : -0.6),
        }
      }
    } else if (frameStyle === 'partially_collapsed') {
      deformFn = (vx, vy) => {
        const hNorm = clamp(vy / 1.44, 0, 1)
        const rightWeight = smoothstep(-0.1, 0.35, vx)
        const sag = hNorm * hNorm
        return {
          dx: -rightWeight * sag * 0.028 + (1 - rightWeight) * sag * 0.016,
          dy: -rightWeight * sag * 0.045,
          dz: rightWeight * Math.sin(hNorm * Math.PI) * 0.014,
        }
      }
    } else if (frameStyle === 'twisted_frame') {
      deformFn = (vx, vy, vz) => {
        const hNorm = clamp(vy / 1.44, 0, 1)
        const theta = hNorm * 0.052
        const c = Math.cos(theta)
        const s = Math.sin(theta)
        const nx = vx * c - vz * s
        const nz = vx * s + vz * c
        return {
          dx: nx - vx,
          dy: 0,
          dz: nz - vz,
        }
      }
    }

    applyShelfSteelSurface(merged, wearTone, deformFn)
    merged.computeBoundingBox()
    if (merged.boundingBox && Math.abs(merged.boundingBox.min.y) > 1e-5) {
      merged.translate(0, -merged.boundingBox.min.y, 0)
    }
    return merged
  })
}

// Pooled rusted rear X-braces, gusset plates & corner brackets (`storage_shelf:hw:<style>`)
function getPooledShelfHardwareGeometry(frameStyle = 'intact', heavyRust = false) {
  const hwKey = `${frameStyle}:${heavyRust ? 'rust' : 'std'}`
  return getPooledPropGeometry(`storage_shelf:hw:${hwKey}`, () => {
    const parts = []
    // Rear diagonal cross-bracing
    if (frameStyle === 'broken_beams' || frameStyle === 'partially_collapsed') {
      parts.push(createBoxPart(0.018, 1.3, 0.01, { x: 0, y: 0.74, z: -0.204, rz: 0.56 }))
      // Snapped lower-half of second cross-brace hanging at steeper angle
      parts.push(createBoxPart(0.018, 0.64, 0.01, { x: 0.16, y: 0.41, z: -0.204, rz: -0.32 }))
    } else {
      parts.push(createBoxPart(0.018, 1.32, 0.01, { x: 0, y: 0.74, z: -0.204, rz: 0.56 }))
      parts.push(createBoxPart(0.018, 1.32, 0.01, { x: 0, y: 0.74, z: -0.204, rz: -0.56 }))
    }

    // Corner L-gusset reinforcement brackets at top and bottom corners
    const gussetY = [0.12, 1.39]
    const postX = [-0.41, 0.41]
    const postZ = [-0.19, 0.19]
    for (const gy of gussetY) {
      for (const px of postX) {
        for (const pz of postZ) {
          parts.push(createBoxPart(0.056, 0.052, 0.008, { x: px, y: gy, z: pz + (pz > 0 ? 0.018 : -0.018) }))
        }
      }
    }

    if (heavyRust) {
      // Mid-post corroded tie brackets & base flange plates
      for (const px of [-0.43, 0.43]) {
        parts.push(createBoxPart(0.012, 0.044, 0.36, { x: px + (px > 0 ? 0.016 : -0.016), y: 0.52, z: 0 }))
        parts.push(createBoxPart(0.012, 0.044, 0.36, { x: px + (px > 0 ? 0.016 : -0.016), y: 0.96, z: 0 }))
      }
    }

    return mergePartGeometries(parts)
  })
}

// Pooled independent shelf deck platforms (`storage_shelf:platform:<variant>:<wearTone>`)
// Origin at bottom-center (minY === 0), top surface at y = 0.032, footprint 0.86m x 0.39m
function getPooledShelfPlatformGeometry(variant = 'intact', wearTone = 'galvanized') {
  return getPooledPropGeometry(`storage_shelf:platform:${variant}:${wearTone}`, () => {
    const parts = []
    if (variant === 'broken_half') {
      // Sheared industrial steel deck with bent drop-edge on right side
      parts.push(createSubdivBoxPart(0.56, 0.014, 0.386, 4, 1, 2, { x: -0.14, y: 0.025, z: 0 }))
      parts.push(createBoxPart(0.24, 0.014, 0.37, { x: 0.25, y: 0.016, z: 0, rz: -0.14 }))
      parts.push(createBoxPart(0.56, 0.024, 0.012, { x: -0.14, y: 0.012, z: 0.188 }))
      parts.push(createBoxPart(0.56, 0.024, 0.012, { x: -0.14, y: 0.012, z: -0.188 }))
      parts.push(createBoxPart(0.014, 0.026, 0.386, { x: -0.422, y: 0.013, z: 0 }))
    } else {
      // Full folded steel shelf deck with perimeter C-channel lip + central underside stiffening rib
      parts.push(createSubdivBoxPart(0.86, 0.014, 0.388, 6, 1, 3, { x: 0, y: 0.025, z: 0 }))
      parts.push(createBoxPart(0.86, 0.024, 0.012, { x: 0, y: 0.012, z: 0.188 }))
      parts.push(createBoxPart(0.86, 0.024, 0.012, { x: 0, y: 0.012, z: -0.188 }))
      parts.push(createBoxPart(0.014, 0.024, 0.364, { x: -0.423, y: 0.012, z: 0 }))
      parts.push(createBoxPart(0.014, 0.024, 0.364, { x: 0.423, y: 0.012, z: 0 }))
      // Underside longitudinal stiffener channel
      parts.push(createBoxPart(0.82, 0.016, 0.026, { x: 0, y: 0.01, z: 0 }))
    }

    const merged = mergePartGeometries(parts)
    let deformFn = null
    if (variant === 'warped') {
      deformFn = (vx, vy, vz) => {
        const xNorm = clamp(vx / 0.43, -1, 1)
        const sag = (1 - xNorm * xNorm) * -0.011
        const twist = xNorm * vz * 0.032
        return { dx: 0, dy: sag + twist, dz: 0 }
      }
    } else if (variant === 'bent_collapsed') {
      deformFn = (vx, vy, vz) => {
        const xNorm = clamp(vx / 0.43, -1, 1)
        const buckle = Math.sin(xNorm * Math.PI * 0.5) * -0.014 + (1 - xNorm * xNorm) * -0.014
        const ripple = Math.sin(vx * 9.5 + vz * 8.0) * 0.004
        return { dx: 0, dy: buckle + ripple, dz: 0 }
      }
    }

    applyShelfSteelSurface(merged, wearTone, deformFn)
    merged.computeBoundingBox()
    if (merged.boundingBox && Math.abs(merged.boundingBox.min.y) > 1e-5) {
      merged.translate(0, -merged.boundingBox.min.y, 0)
    }
    return merged
  })
}

// 13 Reusable Shelf-Bound Cargo Kits (all strictly grounded at minY = 0, sized inside +/-0.17m X x +/-0.16m Z x <=0.29m H)
function getPooledShelfCargoKitParts(kitId = 'crates_stacked') {
  switch (kitId) {
    case 'crates_stacked':
      return [
        {
          name: 'shelf-cargo-crate',
          materialKey: 'weatheredWood',
          castShadow: true,
          geometry: getPooledPropGeometry('storage_shelf:cargo:crates_stacked:a', () =>
            mergePartGeometries([
              createBoxPart(0.28, 0.16, 0.26, { x: -0.015, y: 0.08, z: 0, ry: 0.05 }),
              createBoxPart(0.3, 0.022, 0.28, { x: -0.015, y: 0.165, z: 0, ry: 0.05 }),
              createBoxPart(0.18, 0.1, 0.18, { x: 0.03, y: 0.226, z: -0.01, ry: -0.16 }),
            ])
          ),
        },
        {
          name: 'shelf-cargo-detail',
          materialKey: 'rustyMetal',
          castShadow: false,
          geometry: getPooledPropGeometry('storage_shelf:cargo:crates_stacked:b', () =>
            mergePartGeometries([
              createBoxPart(0.292, 0.02, 0.272, { x: -0.015, y: 0.025, z: 0, ry: 0.05 }),
              createBoxPart(0.292, 0.02, 0.272, { x: -0.015, y: 0.135, z: 0, ry: 0.05 }),
            ])
          ),
        },
      ]
    case 'steel_tins':
      return [
        {
          name: 'shelf-cargo-container',
          materialKey: 'darkSteel',
          castShadow: true,
          geometry: getPooledPropGeometry('storage_shelf:cargo:steel_tins:a', () =>
            mergePartGeometries([
              createBoxPart(0.18, 0.18, 0.18, { x: -0.065, y: 0.09, z: -0.02, ry: 0.12 }),
              createCylPart(0.056, 0.058, 0.15, 10, { x: 0.085, y: 0.075, z: 0.04 }),
            ])
          ),
        },
        {
          name: 'shelf-cargo-container',
          materialKey: 'warningYellow',
          castShadow: true,
          geometry: getPooledPropGeometry('storage_shelf:cargo:steel_tins:b', () =>
            mergePartGeometries([
              createCylPart(0.068, 0.068, 0.22, 10, { x: 0.075, y: 0.11, z: -0.065 }),
              createCylPart(0.072, 0.072, 0.018, 10, { x: 0.075, y: 0.22, z: -0.065 }),
            ])
          ),
        },
      ]
    case 'plastic_bins':
      return [
        {
          name: 'shelf-cargo-container',
          materialKey: 'lockerBlue',
          castShadow: true,
          geometry: getPooledPropGeometry('storage_shelf:cargo:plastic_bins:a', () =>
            mergePartGeometries([
              createBoxPart(0.15, 0.13, 0.26, { x: -0.082, y: 0.065, z: 0, ry: 0.04 }),
              createBoxPart(0.15, 0.13, 0.26, { x: 0.082, y: 0.065, z: -0.008, ry: -0.06 }),
              createBoxPart(0.145, 0.11, 0.24, { x: -0.075, y: 0.185, z: -0.01, ry: 0.09 }),
            ])
          ),
        },
        {
          name: 'shelf-cargo-detail',
          materialKey: 'darkSteel',
          castShadow: false,
          geometry: getPooledPropGeometry('storage_shelf:cargo:plastic_bins:b', () =>
            mergePartGeometries([
              createBoxPart(0.11, 0.025, 0.18, { x: 0.082, y: 0.138, z: -0.01, ry: -0.06 }),
            ])
          ),
        },
      ]
    case 'toolbox_wrenches':
      return [
        {
          name: 'shelf-cargo-container',
          materialKey: 'rustyMetal',
          castShadow: true,
          geometry: getPooledPropGeometry('storage_shelf:cargo:toolbox_wrenches:a', () =>
            mergePartGeometries([
              createBoxPart(0.28, 0.14, 0.17, { x: -0.01, y: 0.07, z: -0.03, ry: -0.08 }),
              createBoxPart(0.285, 0.032, 0.175, { x: -0.01, y: 0.152, z: -0.03, ry: -0.08 }),
              createBoxPart(0.11, 0.016, 0.016, { x: -0.01, y: 0.188, z: -0.03, ry: -0.08 }),
            ])
          ),
        },
        {
          name: 'shelf-cargo-detail',
          materialKey: 'darkSteel',
          castShadow: false,
          geometry: getPooledPropGeometry('storage_shelf:cargo:toolbox_wrenches:b', () =>
            mergePartGeometries([
              createBoxPart(0.24, 0.014, 0.026, { x: 0.02, y: 0.007, z: 0.095, ry: 0.18 }),
              createBoxPart(0.18, 0.014, 0.022, { x: -0.04, y: 0.018, z: 0.085, ry: -0.22 }),
            ])
          ),
        },
      ]
    case 'oil_cans_rags':
      return [
        {
          name: 'shelf-cargo-container',
          materialKey: 'warningYellow',
          castShadow: true,
          geometry: getPooledPropGeometry('storage_shelf:cargo:oil_cans_rags:a', () =>
            mergePartGeometries([
              createCylPart(0.062, 0.064, 0.21, 10, { x: -0.08, y: 0.105, z: -0.03 }),
              createCylPart(0.016, 0.018, 0.036, 6, { x: -0.08, y: 0.228, z: -0.03 }),
              createCylPart(0.052, 0.052, 0.17, 10, { x: 0.025, y: 0.085, z: -0.05 }),
            ])
          ),
        },
        {
          name: 'shelf-cargo-detail',
          materialKey: 'cabinetGreen',
          castShadow: false,
          geometry: getPooledPropGeometry('storage_shelf:cargo:oil_cans_rags:b', () =>
            mergePartGeometries([
              createBoxPart(0.16, 0.032, 0.15, { x: 0.065, y: 0.016, z: 0.055, ry: 0.28 }),
              createBoxPart(0.13, 0.028, 0.13, { x: 0.06, y: 0.046, z: 0.05, ry: -0.18 }),
            ])
          ),
        },
      ]
    case 'cable_spools':
      return [
        {
          name: 'shelf-cargo-crate',
          materialKey: 'weatheredWood',
          castShadow: true,
          geometry: getPooledPropGeometry('storage_shelf:cargo:cable_spools:a', () =>
            mergePartGeometries([
              createCylPart(0.125, 0.125, 0.018, 12, { x: -0.03, y: 0.009, z: -0.01 }),
              createCylPart(0.125, 0.125, 0.018, 12, { x: -0.03, y: 0.165, z: -0.01 }),
              createCylPart(0.055, 0.055, 0.145, 8, { x: -0.03, y: 0.088, z: -0.01 }),
            ])
          ),
        },
        {
          name: 'shelf-cargo-detail',
          materialKey: 'cableBlack',
          castShadow: false,
          geometry: getPooledPropGeometry('storage_shelf:cargo:cable_spools:b', () =>
            mergePartGeometries([
              createCylPart(0.108, 0.108, 0.138, 12, { x: -0.03, y: 0.088, z: -0.01 }),
              createTorusPart(0.066, 0.015, 6, 12, { x: 0.095, y: 0.015, z: 0.045, rx: Math.PI * 0.5 }),
              createTorusPart(0.056, 0.014, 6, 12, { x: 0.092, y: 0.038, z: 0.045, rx: Math.PI * 0.5 }),
            ])
          ),
        },
      ]
    case 'gear_housing':
      return [
        {
          name: 'shelf-cargo-container',
          materialKey: 'darkSteel',
          castShadow: true,
          geometry: getPooledPropGeometry('storage_shelf:cargo:gear_housing:a', () =>
            mergePartGeometries([
              createBoxPart(0.19, 0.14, 0.17, { x: -0.04, y: 0.07, z: -0.01, ry: 0.1 }),
              createCylPart(0.062, 0.062, 0.08, 10, { x: -0.04, y: 0.18, z: -0.01 }),
              createCylPart(0.048, 0.048, 0.042, 10, { x: 0.095, y: 0.021, z: 0.055 }),
            ])
          ),
        },
        {
          name: 'shelf-cargo-detail',
          materialKey: 'rustyMetal',
          castShadow: false,
          geometry: getPooledPropGeometry('storage_shelf:cargo:gear_housing:b', () =>
            mergePartGeometries([
              createCylPart(0.026, 0.026, 0.19, 8, { x: 0.075, y: 0.068, z: -0.045, rz: Math.PI * 0.5, ry: 0.32 }),
              createTorusPart(0.052, 0.012, 6, 10, { x: 0.095, y: 0.055, z: 0.055, rx: Math.PI * 0.5 }),
            ])
          ),
        },
      ]
    case 'pipe_fittings':
      return [
        {
          name: 'shelf-cargo-container',
          materialKey: 'rustyMetal',
          castShadow: true,
          geometry: getPooledPropGeometry('storage_shelf:cargo:pipe_fittings:a', () =>
            mergePartGeometries([
              createCylPart(0.042, 0.042, 0.24, 8, { x: -0.02, y: 0.042, z: -0.055, rz: Math.PI * 0.5, ry: 0.12 }),
              createCylPart(0.042, 0.042, 0.22, 8, { x: -0.03, y: 0.042, z: 0.04, rz: Math.PI * 0.5, ry: -0.1 }),
              createCylPart(0.038, 0.038, 0.16, 8, { x: 0.06, y: 0.08, z: -0.01 }),
              createCylPart(0.058, 0.058, 0.018, 8, { x: 0.06, y: 0.009, z: -0.01 }),
            ])
          ),
        },
        {
          name: 'shelf-cargo-detail',
          materialKey: 'darkSteel',
          castShadow: false,
          geometry: getPooledPropGeometry('storage_shelf:cargo:pipe_fittings:b', () =>
            mergePartGeometries([
              createCylPart(0.052, 0.052, 0.032, 8, { x: -0.09, y: 0.016, z: 0.095 }),
              createCylPart(0.052, 0.052, 0.032, 8, { x: -0.085, y: 0.048, z: 0.092 }),
            ])
          ),
        },
      ]
    case 'valve_spares':
      return [
        {
          name: 'shelf-cargo-container',
          materialKey: 'darkSteel',
          castShadow: true,
          geometry: getPooledPropGeometry('storage_shelf:cargo:valve_spares:a', () =>
            mergePartGeometries([
              createCylPart(0.054, 0.054, 0.18, 10, { x: -0.03, y: 0.054, z: -0.01, rz: Math.PI * 0.5 }),
              createCylPart(0.072, 0.072, 0.022, 10, { x: -0.12, y: 0.072, z: -0.01, rz: Math.PI * 0.5 }),
              createCylPart(0.072, 0.072, 0.022, 10, { x: 0.06, y: 0.072, z: -0.01, rz: Math.PI * 0.5 }),
              createCylPart(0.034, 0.038, 0.14, 8, { x: -0.03, y: 0.12, z: -0.01 }),
            ])
          ),
        },
        {
          name: 'shelf-cargo-detail',
          materialKey: 'rustyMetal',
          castShadow: false,
          geometry: getPooledPropGeometry('storage_shelf:cargo:valve_spares:b', () =>
            mergePartGeometries([
              createTorusPart(0.078, 0.013, 6, 12, { x: -0.03, y: 0.195, z: -0.01, rx: Math.PI * 0.5 }),
              createBoxPart(0.145, 0.014, 0.014, { x: -0.03, y: 0.195, z: -0.01 }),
              createBoxPart(0.014, 0.014, 0.145, { x: -0.03, y: 0.195, z: -0.01 }),
            ])
          ),
        },
      ]
    case 'archive_binders':
      return [
        {
          name: 'shelf-cargo-container',
          materialKey: 'cabinetGreen',
          castShadow: true,
          geometry: getPooledPropGeometry('storage_shelf:cargo:archive_binders:a', () =>
            mergePartGeometries([
              createBoxPart(0.044, 0.24, 0.21, { x: -0.11, y: 0.12, z: -0.01 }),
              createBoxPart(0.044, 0.24, 0.21, { x: -0.06, y: 0.12, z: -0.008 }),
              createBoxPart(0.044, 0.24, 0.21, { x: -0.006, y: 0.12, z: -0.012, rz: -0.08 }),
              createBoxPart(0.044, 0.23, 0.21, { x: 0.065, y: 0.114, z: -0.006, rz: -0.28 }),
            ])
          ),
        },
        {
          name: 'shelf-cargo-papers',
          materialKey: 'paperWhite',
          castShadow: false,
          geometry: getPooledPropGeometry('storage_shelf:cargo:archive_binders:b', () =>
            mergePartGeometries([
              createBoxPart(0.026, 0.06, 0.008, { x: -0.11, y: 0.18, z: 0.098 }),
              createBoxPart(0.026, 0.06, 0.008, { x: -0.06, y: 0.18, z: 0.1 }),
              createBoxPart(0.16, 0.026, 0.2, { x: 0.09, y: 0.013, z: 0.02, ry: 0.14 }),
            ])
          ),
        },
      ]
    case 'file_folders_stack':
      return [
        {
          name: 'shelf-cargo-crate',
          materialKey: 'weatheredWood',
          castShadow: true,
          geometry: getPooledPropGeometry('storage_shelf:cargo:file_folders:a', () =>
            mergePartGeometries([
              createBoxPart(0.28, 0.048, 0.24, { x: 0, y: 0.024, z: 0, ry: -0.06 }),
            ])
          ),
        },
        {
          name: 'shelf-cargo-papers',
          materialKey: 'paperWhite',
          castShadow: false,
          geometry: getPooledPropGeometry('storage_shelf:cargo:file_folders:b', () =>
            mergePartGeometries([
              createBoxPart(0.24, 0.036, 0.2, { x: -0.008, y: 0.066, z: 0.004, ry: 0.08 }),
              createBoxPart(0.23, 0.032, 0.19, { x: 0.006, y: 0.1, z: -0.006, ry: -0.14 }),
              createBoxPart(0.21, 0.026, 0.18, { x: -0.004, y: 0.129, z: 0.005, ry: 0.22 }),
              [createCreasedPaperGeometry(0.19, 0.15, 0.004, 0.005), { x: 0.01, y: 0.143, z: 0.01, ry: -0.35 }],
            ])
          ),
        },
      ]
    case 'ledger_boxes':
      return [
        {
          name: 'shelf-cargo-crate',
          materialKey: 'weatheredWood',
          castShadow: true,
          geometry: getPooledPropGeometry('storage_shelf:cargo:ledger_boxes:a', () =>
            mergePartGeometries([
              createBoxPart(0.27, 0.19, 0.25, { x: -0.01, y: 0.095, z: -0.005, ry: 0.04 }),
              createBoxPart(0.286, 0.032, 0.266, { x: -0.006, y: 0.2, z: 0.004, ry: -0.05 }),
            ])
          ),
        },
        {
          name: 'shelf-cargo-papers',
          materialKey: 'paperWhite',
          castShadow: false,
          geometry: getPooledPropGeometry('storage_shelf:cargo:ledger_boxes:b', () =>
            mergePartGeometries([
              createBoxPart(0.11, 0.055, 0.008, { x: -0.01, y: 0.11, z: 0.125, ry: 0.04 }),
              [createCreasedPaperGeometry(0.18, 0.14, 0.004, 0.005), { x: 0.015, y: 0.218, z: 0.01, ry: 0.24 }],
            ])
          ),
        },
      ]
    case 'protective_gear':
    default:
      return [
        {
          name: 'shelf-cargo-container',
          materialKey: 'warningYellow',
          castShadow: true,
          geometry: getPooledPropGeometry('storage_shelf:cargo:protective_gear:a', () =>
            mergePartGeometries([
              createCylPart(0.072, 0.092, 0.092, 8, { x: -0.065, y: 0.056, z: 0.02 }),
              createCylPart(0.1, 0.108, 0.014, 8, { x: -0.065, y: 0.007, z: 0.02 }),
              createBoxPart(0.088, 0.012, 0.045, { x: -0.065, y: 0.008, z: 0.102 }),
            ])
          ),
        },
        {
          name: 'shelf-cargo-detail',
          materialKey: 'cabinetGreen',
          castShadow: false,
          geometry: getPooledPropGeometry('storage_shelf:cargo:protective_gear:b', () =>
            mergePartGeometries([
              createBoxPart(0.17, 0.04, 0.21, { x: 0.075, y: 0.02, z: -0.02, ry: -0.14 }),
              createBoxPart(0.155, 0.036, 0.19, { x: 0.07, y: 0.058, z: -0.015, ry: 0.1 }),
              createBoxPart(0.14, 0.03, 0.16, { x: 0.068, y: 0.091, z: -0.018, ry: -0.08 }),
            ])
          ),
        },
      ]
  }
}

// 8 Reusable Floor-Grounded Spill Kits (strictly grounded at minY === 0, radius <= 0.21m)
function getPooledShelfSpillKitParts(kitId = 'spill_mixed_abandoned') {
  switch (kitId) {
    case 'spill_boxes_crates':
      return [
        {
          name: 'shelf-spill-crate',
          materialKey: 'weatheredWood',
          castShadow: true,
          geometry: getPooledPropGeometry('storage_shelf:spill:boxes_crates:a', () => {
            const g = mergePartGeometries([
              createBoxPart(0.22, 0.13, 0.19, { x: -0.03, y: 0.065, z: 0, ry: 0.35 }),
              createBoxPart(0.16, 0.018, 0.14, { x: 0.09, y: 0.009, z: 0.08, ry: -0.5 }),
            ])
            g.computeBoundingBox()
            if (g.boundingBox && Math.abs(g.boundingBox.min.y) > 1e-5) g.translate(0, -g.boundingBox.min.y, 0)
            return g
          }),
        },
        {
          name: 'shelf-spill-debris',
          materialKey: 'darkSteel',
          castShadow: false,
          geometry: getPooledPropGeometry('storage_shelf:spill:boxes_crates:b', () =>
            mergePartGeometries([
              createCylPart(0.044, 0.044, 0.12, 8, { x: 0.1, y: 0.044, z: -0.06, rz: Math.PI * 0.5, ry: 0.42 }),
            ])
          ),
        },
      ]
    case 'spill_tools_oil':
      return [
        {
          name: 'shelf-spill-debris',
          materialKey: 'warningYellow',
          castShadow: true,
          geometry: getPooledPropGeometry('storage_shelf:spill:tools_oil:a', () =>
            mergePartGeometries([
              createCylPart(0.056, 0.056, 0.17, 10, { x: -0.04, y: 0.056, z: 0.02, rz: Math.PI * 0.5, ry: -0.35 }),
              createCylPart(0.015, 0.015, 0.03, 6, { x: -0.13, y: 0.056, z: -0.015, rz: Math.PI * 0.5, ry: -0.35 }),
            ])
          ),
        },
        {
          name: 'shelf-spill-debris',
          materialKey: 'darkSteel',
          castShadow: false,
          geometry: getPooledPropGeometry('storage_shelf:spill:tools_oil:b', () =>
            mergePartGeometries([
              createBoxPart(0.22, 0.015, 0.026, { x: 0.06, y: 0.0075, z: 0.075, ry: 0.62 }),
              createBoxPart(0.18, 0.014, 0.02, { x: 0.04, y: 0.007, z: -0.085, ry: -0.4 }),
            ])
          ),
        },
      ]
    case 'spill_docs_folders':
      return [
        {
          name: 'shelf-spill-papers',
          materialKey: 'paperWhite',
          castShadow: false,
          geometry: getPooledPropGeometry('storage_shelf:spill:docs_folders:a', () =>
            mergePartGeometries([
              [createCreasedPaperGeometry(0.19, 0.14, 0.004, 0.005), { x: -0.05, y: 0.001, z: 0.04, ry: 0.55 }],
              [createCreasedPaperGeometry(0.17, 0.13, 0.004, 0.006), { x: 0.07, y: 0.002, z: -0.04, ry: -0.78 }],
              [createCreasedPaperGeometry(0.15, 0.12, 0.004, 0.004), { x: -0.01, y: 0.004, z: -0.08, ry: 1.1 }],
            ])
          ),
        },
        {
          name: 'shelf-spill-debris',
          materialKey: 'cabinetGreen',
          castShadow: false,
          geometry: getPooledPropGeometry('storage_shelf:spill:docs_folders:b', () =>
            mergePartGeometries([
              createBoxPart(0.21, 0.038, 0.17, { x: 0.04, y: 0.019, z: 0.06, ry: -0.28 }),
            ])
          ),
        },
      ]
    case 'spill_heavy_containers':
      return [
        {
          name: 'shelf-spill-crate',
          materialKey: 'lockerBlue',
          castShadow: true,
          geometry: getPooledPropGeometry('storage_shelf:spill:heavy_containers:a', () =>
            mergePartGeometries([
              createBoxPart(0.16, 0.12, 0.22, { x: -0.04, y: 0.06, z: -0.02, ry: 0.24 }),
            ])
          ),
        },
        {
          name: 'shelf-spill-debris',
          materialKey: 'rustyMetal',
          castShadow: false,
          geometry: getPooledPropGeometry('storage_shelf:spill:heavy_containers:b', () =>
            mergePartGeometries([
              createCylPart(0.054, 0.054, 0.15, 8, { x: 0.095, y: 0.054, z: 0.055, rz: Math.PI * 0.5, ry: 0.7 }),
              createCylPart(0.036, 0.036, 0.03, 8, { x: -0.09, y: 0.015, z: 0.1 }),
            ])
          ),
        },
      ]
    case 'spill_protective_gear':
      return [
        {
          name: 'shelf-spill-debris',
          materialKey: 'warningYellow',
          castShadow: true,
          geometry: getPooledPropGeometry('storage_shelf:spill:protective_gear:a', () =>
            mergePartGeometries([
              createCylPart(0.072, 0.092, 0.088, 8, { x: -0.06, y: 0.054, z: 0.04 }),
              createCylPart(0.098, 0.106, 0.014, 8, { x: -0.06, y: 0.007, z: 0.04 }),
            ])
          ),
        },
        {
          name: 'shelf-spill-debris',
          materialKey: 'cabinetGreen',
          castShadow: false,
          geometry: getPooledPropGeometry('storage_shelf:spill:protective_gear:b', () =>
            mergePartGeometries([
              createBoxPart(0.19, 0.032, 0.16, { x: 0.06, y: 0.016, z: -0.04, ry: 0.45 }),
              createBoxPart(0.15, 0.024, 0.13, { x: 0.055, y: 0.042, z: -0.035, ry: -0.25 }),
            ])
          ),
        },
      ]
    case 'spill_mechanical_parts':
      return [
        {
          name: 'shelf-spill-debris',
          materialKey: 'rustyMetal',
          castShadow: false,
          geometry: getPooledPropGeometry('storage_shelf:spill:mechanical_parts:a', () =>
            mergePartGeometries([
              createCylPart(0.038, 0.038, 0.21, 8, { x: -0.03, y: 0.038, z: -0.05, rz: Math.PI * 0.5, ry: 0.35 }),
              createTorusPart(0.068, 0.013, 6, 10, { x: 0.075, y: 0.013, z: 0.06, rx: Math.PI * 0.5 }),
            ])
          ),
        },
        {
          name: 'shelf-spill-debris',
          materialKey: 'darkSteel',
          castShadow: false,
          geometry: getPooledPropGeometry('storage_shelf:spill:mechanical_parts:b', () =>
            mergePartGeometries([
              createBoxPart(0.13, 0.08, 0.11, { x: -0.065, y: 0.04, z: 0.065, ry: -0.42 }),
              createCylPart(0.034, 0.034, 0.028, 8, { x: 0.09, y: 0.014, z: -0.06 }),
            ])
          ),
        },
      ]
    case 'spill_bracket_debris':
      return [
        {
          name: 'shelf-spill-debris',
          materialKey: 'rustyMetal',
          castShadow: false,
          geometry: getPooledPropGeometry('storage_shelf:spill:bracket_debris:a', () =>
            mergePartGeometries([
              createBoxPart(0.28, 0.018, 0.024, { x: -0.01, y: 0.009, z: 0.03, ry: 0.42 }),
              createBoxPart(0.19, 0.016, 0.022, { x: 0.05, y: 0.008, z: -0.065, ry: -0.68 }),
              createBoxPart(0.06, 0.048, 0.012, { x: -0.09, y: 0.024, z: -0.05, ry: 0.3 }),
            ])
          ),
        },
        {
          name: 'shelf-spill-debris',
          materialKey: 'debrisConcrete',
          castShadow: false,
          geometry: getPooledPropGeometry('storage_shelf:spill:bracket_debris:b', () =>
            mergePartGeometries([
              [createIrregularConcreteGeometry(8311, 0.075, 0.055, 0.068), { x: 0.08, y: 0, z: 0.06, ry: 0.4 }],
              [createIrregularConcreteGeometry(8377, 0.058, 0.04, 0.052), { x: -0.08, y: 0, z: 0.08, ry: -0.9 }],
            ])
          ),
        },
      ]
    case 'spill_mixed_abandoned':
    default:
      return [
        {
          name: 'shelf-spill-crate',
          materialKey: 'weatheredWood',
          castShadow: true,
          geometry: getPooledPropGeometry('storage_shelf:spill:mixed_abandoned:a', () =>
            mergePartGeometries([
              createBoxPart(0.19, 0.11, 0.16, { x: -0.05, y: 0.055, z: -0.03, ry: -0.26 }),
            ])
          ),
        },
        {
          name: 'shelf-spill-papers',
          materialKey: 'paperWhite',
          castShadow: false,
          geometry: getPooledPropGeometry('storage_shelf:spill:mixed_abandoned:b', () =>
            mergePartGeometries([
              [createCreasedPaperGeometry(0.17, 0.13, 0.004, 0.005), { x: 0.07, y: 0.001, z: 0.055, ry: 0.65 }],
              [createCreasedPaperGeometry(0.14, 0.11, 0.004, 0.005), { x: -0.04, y: 0.002, z: 0.095, ry: -0.45 }],
            ])
          ),
        },
      ]
  }
}

function resolveShelfPoseRotationSpec(desc = null) {
  const isOverturned = Boolean(desc?.isOverturned) || desc?.poseFamily === 'overturned'
  const activePose = isOverturned
    ? desc?.fallenPose || desc?.layoutMode || 'corridor_parallel_fallen'
    : desc?.layoutMode || 'wall_backed'
  const turnSign = desc?.turnSign >= 0 ? 1 : -1

  if (!isOverturned) {
    if (activePose === 'leaning_left') {
      return { rx: 0, ry: 0, rz: 0.088, centerX: true, centerXZ: false }
    }
    if (activePose === 'leaning_right') {
      return { rx: 0, ry: 0, rz: -0.088, centerX: true, centerXZ: false }
    }
    return { rx: 0, ry: 0, rz: 0, centerX: false, centerXZ: false }
  }

  switch (activePose) {
    case 'sideways_fall_left':
      return { rx: 0, ry: 0, rz: Math.PI * 0.5, centerX: false, centerXZ: true }
    case 'sideways_fall_right':
      return { rx: 0, ry: 0, rz: -Math.PI * 0.5, centerX: false, centerXZ: true }
    case 'corridor_parallel_fallen':
      return { rx: -Math.PI * 0.5, ry: turnSign * Math.PI * 0.5, rz: 0, centerX: false, centerXZ: true }
    case 'backward_fall':
      return { rx: -Math.PI * 0.5, ry: 0, rz: 0, centerX: false, centerXZ: true }
    case 'forward_fall':
      return { rx: Math.PI * 0.5, ry: 0, rz: 0, centerX: false, centerXZ: true }
    case 'diagonal_fall': {
      const skewYaw = Number.isFinite(desc?.skewYaw) ? desc.skewYaw : turnSign * 0.48
      if (desc?.diagonalBasePose === 'sideways') {
        return { rx: 0, ry: skewYaw, rz: turnSign * Math.PI * 0.5, centerX: false, centerXZ: true }
      }
      return { rx: -Math.PI * 0.5, ry: skewYaw, rz: 0, centerX: false, centerXZ: true }
    }
    case 'wall_supported_fall':
      return { rx: -1.24, ry: 0, rz: 0, centerX: false, centerXZ: true }
    case 'corner_supported_fall':
      return { rx: -1.26, ry: 0, rz: 0, centerX: false, centerXZ: true }
    default:
      return { rx: -Math.PI * 0.5, ry: turnSign * Math.PI * 0.5, rz: 0, centerX: false, centerXZ: true }
  }
}

function getShelfPoseTransformData(desc, hullParts, cacheKey) {
  const cached = shelfPoseTransformCache.get(cacheKey)
  if (cached) return cached

  const rotSpec = resolveShelfPoseRotationSpec(desc)
  const euler = new THREE.Euler(rotSpec.rx, rotSpec.ry, rotSpec.rz, 'YXZ')
  const rotMat = new THREE.Matrix4().makeRotationFromEuler(euler)
  const tmpMat = new THREE.Matrix4()
  const v = new THREE.Vector3()

  let minX = Infinity
  let maxX = -Infinity
  let minY = Infinity
  let maxY = -Infinity
  let minZ = Infinity
  let maxZ = -Infinity

  for (let i = 0; i < hullParts.length; i += 1) {
    const part = hullParts[i]
    tmpMat.multiplyMatrices(rotMat, part.localMatrix)
    const posAttr = part.geometry.attributes.position
    for (let k = 0; k < posAttr.count; k += 1) {
      v.fromBufferAttribute(posAttr, k).applyMatrix4(tmpMat)
      if (v.x < minX) minX = v.x
      if (v.x > maxX) maxX = v.x
      if (v.y < minY) minY = v.y
      if (v.y > maxY) maxY = v.y
      if (v.z < minZ) minZ = v.z
      if (v.z > maxZ) maxZ = v.z
    }
  }

  const shiftX = (rotSpec.centerXZ || rotSpec.centerX) && Number.isFinite(minX) ? -(minX + maxX) * 0.5 : 0
  const shiftY = Number.isFinite(minY) ? -minY : 0
  const shiftZ = rotSpec.centerXZ && Number.isFinite(minZ) ? -(minZ + maxZ) * 0.5 : 0

  const poseMat = new THREE.Matrix4().makeTranslation(shiftX, shiftY, shiftZ).multiply(rotMat)
  const result = {
    poseMat,
    bounds: {
      minX: minX + shiftX,
      maxX: maxX + shiftX,
      minY: 0,
      maxY: maxY + shiftY,
      minZ: minZ + shiftZ,
      maxZ: maxZ + shiftZ,
    },
  }
  shelfPoseTransformCache.set(cacheKey, result)
  return result
}

function getShelfDetachedPlatformFitData(mode = 'floor_flat', sideSign = 1, variant = 'warped', wearTone = 'galvanized') {
  const s = sideSign >= 0 ? 1 : -1
  const key = `${mode}:${s}:${variant}:${wearTone}`
  const cached = shelfDetachedPlatformPoseCache.get(key)
  if (cached) return cached

  const platGeo = getPooledShelfPlatformGeometry(variant, wearTone)
  let rotEuler
  if (mode === 'leaning_frame') {
    // Lean top inward against the shelf upright on sideSign side
    rotEuler = new THREE.Euler(0, 0, s * (Math.PI * 0.5 + 0.105), 'YXZ')
  } else if (mode === 'floor_angled') {
    rotEuler = new THREE.Euler(0.08, 0, s * 0.06, 'YXZ')
  } else {
    rotEuler = new THREE.Euler(0, 0, 0, 'YXZ')
  }

  const rotMat = new THREE.Matrix4().makeRotationFromEuler(rotEuler)
  const posAttr = platGeo.attributes.position
  const v = new THREE.Vector3()
  let minX = Infinity
  let maxX = -Infinity
  let minY = Infinity
  let maxY = -Infinity
  let minZ = Infinity
  let maxZ = -Infinity

  for (let k = 0; k < posAttr.count; k += 1) {
    v.fromBufferAttribute(posAttr, k).applyMatrix4(rotMat)
    if (v.x < minX) minX = v.x
    if (v.x > maxX) maxX = v.x
    if (v.y < minY) minY = v.y
    if (v.y > maxY) maxY = v.y
    if (v.z < minZ) minZ = v.z
    if (v.z > maxZ) maxZ = v.z
  }

  const shiftX = -(minX + maxX) * 0.5
  const shiftY = -minY
  const shiftZ = -(minZ + maxZ) * 0.5
  const localFitMat = new THREE.Matrix4().makeTranslation(shiftX, shiftY, shiftZ).multiply(rotMat)
  const result = {
    localFitMat,
    bounds: {
      minX: minX + shiftX,
      maxX: maxX + shiftX,
      minY: 0,
      maxY: maxY + shiftY,
      minZ: minZ + shiftZ,
      maxZ: maxZ + shiftZ,
    },
  }
  shelfDetachedPlatformPoseCache.set(key, result)
  return result
}

function getStorageShelfDescriptorParts(desc = null) {
  const isOverturned = Boolean(desc?.isOverturned) || desc?.poseFamily === 'overturned'
  const activePose = isOverturned
    ? desc?.fallenPose || desc?.layoutMode || 'corridor_parallel_fallen'
    : desc?.layoutMode || 'wall_backed'
  const structuralPreset = desc?.structuralPreset || 'intact_industrial'
  const wearPreset = desc?.wearPreset || 'aged_galvanized'
  const wearTone = resolveShelfWearTone(wearPreset)
  const frameStyle = resolveShelfFrameStyle(structuralPreset)
  const heavyRust = wearPreset === 'rust_pitted' || wearPreset === 'bent_oxidized'
  const collapseDirSign = desc?.collapseDirSign >= 0 ? 1 : -1

  const tierStates =
    Array.isArray(desc?.tierStates) && desc.tierStates.length === 4
      ? desc.tierStates
      : ['intact', 'intact', 'intact', 'intact']

  const defaultConfigs = [
    [
      { bay: 'left', occupied: false, kitId: 'crates_stacked', yawJitter: 0, dxJitter: 0, dzJitter: 0, isOverflow: false },
      { bay: 'right', occupied: true, kitId: 'steel_tins', yawJitter: -0.1, dxJitter: 0, dzJitter: 0, isOverflow: false },
    ],
    [
      { bay: 'left', occupied: true, kitId: 'crates_stacked', yawJitter: 0.08, dxJitter: 0, dzJitter: 0, isOverflow: false },
      { bay: 'right', occupied: false, kitId: 'toolbox_wrenches', yawJitter: 0, dxJitter: 0, dzJitter: 0, isOverflow: false },
    ],
    [
      { bay: 'left', occupied: true, kitId: 'file_folders_stack', yawJitter: 0.14, dxJitter: 0, dzJitter: 0, isOverflow: false },
      { bay: 'right', occupied: true, kitId: 'toolbox_wrenches', yawJitter: -0.12, dxJitter: 0, dzJitter: 0, isOverflow: false },
    ],
    [
      { bay: 'left', occupied: false, kitId: 'plastic_bins', yawJitter: 0, dxJitter: 0, dzJitter: 0, isOverflow: false },
      { bay: 'right', occupied: false, kitId: 'archive_binders', yawJitter: 0, dxJitter: 0, dzJitter: 0, isOverflow: false },
    ],
  ]
  const tierContentConfigs =
    Array.isArray(desc?.tierContentConfigs) && desc.tierContentConfigs.length === 4
      ? desc.tierContentConfigs
      : defaultConfigs

  const identityMat = new THREE.Matrix4()
  const localRackParts = []
  const hullParts = []

  // 1. Structural steel frame + rusted cross-braces & corner gussets
  const frameEntry = {
    name: 'shelf-frame',
    geometry: getPooledShelfFrameGeometry(frameStyle, wearTone),
    materialKey: 'shelfSteel',
    castShadow: true,
    localMatrix: identityMat,
  }
  localRackParts.push(frameEntry)
  hullParts.push(frameEntry)

  const hwEntry = {
    name: 'shelf-brackets',
    geometry: getPooledShelfHardwareGeometry(frameStyle, heavyRust),
    materialKey: 'rustyMetal',
    castShadow: false,
    localMatrix: identityMat,
  }
  localRackParts.push(hwEntry)
  hullParts.push(hwEntry)

  // 2. Independent 4-tier platforms + tier-bound cargo items
  for (let tierIdx = 0; tierIdx < 4; tierIdx += 1) {
    const tState = tierStates[tierIdx]
    if (tState === 'missing' || tState === 'detached') {
      continue
    }

    const baseY = SHELF_TIER_HEIGHTS[tierIdx]
    let platVariant = 'intact'
    let tierPosX = 0
    let tierPosY = baseY
    let tierRx = 0
    let tierRz = 0

    if (tState === 'warped') {
      platVariant = 'warped'
      tierRx = 0.012
      tierRz = collapseDirSign * 0.022
    } else if (tState === 'tilted_collapsed') {
      platVariant =
        structuralPreset === 'partially_collapsed' && tierIdx >= 2 ? 'broken_half' : 'bent_collapsed'
      tierPosX = collapseDirSign * 0.014
      tierPosY = Math.max(0.16, baseY - 0.085)
      tierRx = 0.022
      tierRz = collapseDirSign * 0.21
    }

    const tierMat = new THREE.Matrix4().compose(
      new THREE.Vector3(tierPosX, tierPosY, 0),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(tierRx, 0, tierRz, 'YXZ')),
      new THREE.Vector3(1, 1, 1)
    )

    const platEntry = {
      name: `shelf-tier-${tierIdx}`,
      geometry: getPooledShelfPlatformGeometry(platVariant, wearTone),
      materialKey: 'shelfSteel',
      castShadow: true,
      localMatrix: tierMat,
    }
    localRackParts.push(platEntry)

    // Attach shelf-bound cargo directly to the transformed platform top surface (y = 0.032)
    const slots = Array.isArray(tierContentConfigs[tierIdx]) ? tierContentConfigs[tierIdx] : []
    for (let sIdx = 0; sIdx < slots.length; sIdx += 1) {
      const slot = slots[sIdx]
      if (!slot || !slot.occupied) continue
      // Avoid placing cargo on the sheared-off right side of a broken_half tier
      if (platVariant === 'broken_half' && slot.bay === 'right') continue

      const bayBaseX = slot.bay === 'left' ? -0.205 : 0.205
      const sx = clamp(bayBaseX + (slot.dxJitter || 0), -0.24, 0.24)
      const overflowZ = slot.isOverflow ? 0.026 : 0
      const sz = clamp((slot.dzJitter || 0) + overflowZ, -0.025, 0.038)
      const sy = platVariant === 'warped' ? 0.024 : 0.032
      const yaw = Number.isFinite(slot.yawJitter) ? slot.yawJitter : 0

      const slotMat = new THREE.Matrix4().compose(
        new THREE.Vector3(sx, sy, sz),
        new THREE.Quaternion().setFromEuler(new THREE.Euler(0, yaw, 0)),
        new THREE.Vector3(1, 1, 1)
      )
      const itemLocalMat = new THREE.Matrix4().multiplyMatrices(tierMat, slotMat)
      const kitParts = getPooledShelfCargoKitParts(slot.kitId)
      for (let k = 0; k < kitParts.length; k += 1) {
        const kp = kitParts[k]
        localRackParts.push({
          name: kp.name,
          geometry: kp.geometry,
          materialKey: kp.materialKey,
          castShadow: Boolean(kp.castShadow),
          localMatrix: itemLocalMat,
        })
      }
    }
  }

  // 3. Apply unified pose & grounding matrix M_pose to rack frame + attached platforms + attached cargo
  const poseCacheKey = [
    isOverturned ? 'ovt' : 'up',
    activePose,
    frameStyle,
    desc?.turnSign >= 0 ? 1 : -1,
    activePose === 'diagonal_fall' ? desc?.diagonalBasePose || 'backward_fall' : 'na',
    activePose === 'diagonal_fall' && Number.isFinite(desc?.skewYaw) ? Math.round(desc.skewYaw * 100) : 0,
  ].join(':')
  const { poseMat } = getShelfPoseTransformData(desc, hullParts, poseCacheKey)

  const parts = []
  for (let i = 0; i < localRackParts.length; i += 1) {
    const lp = localRackParts[i]
    parts.push({
      name: lp.name,
      geometry: lp.geometry,
      materialKey: lp.materialKey,
      castShadow: lp.castShadow,
      localMatrix: new THREE.Matrix4().multiplyMatrices(poseMat, lp.localMatrix),
    })
  }

  // 4. Optional detached shelf platform grounded independently on the floor or leaning against the frame
  const det = desc?.detachedPlatformPlacement
  if (det && Number.isFinite(det.lx) && Number.isFinite(det.lz)) {
    const detVariant = structuralPreset === 'partially_collapsed' ? 'bent_collapsed' : 'warped'
    const fitData = getShelfDetachedPlatformFitData(det.mode || 'floor_flat', det.sideSign ?? 1, detVariant, wearTone)
    const detPlaceMat = new THREE.Matrix4().compose(
      new THREE.Vector3(det.lx, 0, det.lz),
      new THREE.Quaternion().setFromAxisAngle(_propUpAxis, det.yaw || 0),
      new THREE.Vector3(1, 1, 1)
    )
    parts.push({
      name: 'shelf-detached-platform',
      geometry: getPooledShelfPlatformGeometry(detVariant, wearTone),
      materialKey: 'shelfSteel',
      castShadow: true,
      localMatrix: new THREE.Matrix4().multiplyMatrices(detPlaceMat, fitData.localFitMat),
    })
  }

  // 5. Floor-grounded spill clusters (placed strictly at world y = 0, never tilted by M_pose)
  const spillClusters = desc?.spillPlacement?.clusters
  if (Array.isArray(spillClusters) && spillClusters.length > 0) {
    for (let c = 0; c < spillClusters.length; c += 1) {
      const cl = spillClusters[c]
      if (!cl || !Number.isFinite(cl.lx) || !Number.isFinite(cl.lz)) continue
      const clMat = new THREE.Matrix4().compose(
        new THREE.Vector3(cl.lx, 0, cl.lz),
        new THREE.Quaternion().setFromAxisAngle(_propUpAxis, cl.yaw || 0),
        new THREE.Vector3(1, 1, 1)
      )
      const spillParts = getPooledShelfSpillKitParts(cl.kitId)
      for (let sp = 0; sp < spillParts.length; sp += 1) {
        const sPart = spillParts[sp]
        parts.push({
          name: sPart.name,
          geometry: sPart.geometry,
          materialKey: sPart.materialKey,
          castShadow: Boolean(sPart.castShadow),
          localMatrix: clMat,
        })
      }
    }
  }

  return parts
}

function buildStorageShelf(materials = getEnvironmentalPropMaterials(), desc = null) {
  const group = new THREE.Group()
  group.name = desc?.isOverturned ? 'prop-storage-shelf-overturned' : 'prop-storage-shelf'
  const parts = getStorageShelfDescriptorParts(desc)
  for (let i = 0; i < parts.length; i += 1) {
    const part = parts[i]
    const mat = materials[part.materialKey] || materials.shelfSteel || materials.darkSteel
    const mesh = makePropMesh(part.geometry, mat, part.name)
    mesh.castShadow = Boolean(part.castShadow)
    mesh.applyMatrix4(part.localMatrix)
    group.add(mesh)
  }
  return group
}

// ---------------------------------------------------------------------------
// Procedural Industrial Barrel (Vertical, Leaning & Overturned) — Modular Pooled Builders
// ---------------------------------------------------------------------------

const barrelPoseTransformCache = new Map()
const barrelDetachedLidPoseCache = new Map()

const BARREL_FINISH_HEX = Object.freeze({
  faded_ochre_hazard: 0x5c4a2d,
  industrial_slate: 0x293442,
  oxidized_olive: 0x2d3a30,
  rust_iron_raw: 0x3e2a21,
  charred_soot_black: 0x1e1f22,
  striped_warning_band: 0x2a333f,
})

const _barrelBaseColor = new THREE.Color()
const _barrelStripeColor = new THREE.Color(0x5d4b2c)
const _barrelRustColor = new THREE.Color(0x3f271b)
const _barrelSootColor = new THREE.Color(0x141517)
const _barrelScratchColor = new THREE.Color(0x4c545e)

/**
 * Unified analytical deformation field shared identically by the barrel shell,
 * rolled hoops/chime rims, inner cavity liner, and sealed/dented lid so hoops
 * and lids always follow the deformed shell surface without gaps or clipping.
 */
function deformBarrelPoint(vx, vy, vz, damagePreset = 'minor_dents_worn') {
  const r = Math.hypot(vx, vz)
  const h = clamp(vy / 0.896, 0, 1)
  if (r < 1e-5) {
    let dyCenter = 0
    if (damagePreset === 'severely_crushed') dyCenter = -0.022 * h
    return { x: vx, y: vy + dyCenter, z: vz, strain: 0 }
  }

  const theta = Math.atan2(vz, vx)
  const cosT = vx / r
  const sinT = vz / r
  const rWeight = clamp(r / 0.285, 0, 1.0)

  let dr = 0
  let dy = 0
  let dxShift = 0
  let dzShift = 0

  switch (damagePreset) {
    case 'minor_dents_worn': {
      const d1 = Math.exp(-Math.pow(Math.sin((theta - 0.65) * 0.5) * 3.4, 2) - Math.pow((h - 0.46) * 4.2, 2))
      const d2 = Math.exp(-Math.pow(Math.sin((theta + 1.85) * 0.5) * 3.8, 2) - Math.pow((h - 0.72) * 4.6, 2))
      dr = (-0.024 * d1 - 0.017 * d2) * rWeight
      break
    }
    case 'deep_impact_dent': {
      const mainDent = Math.exp(-Math.pow(Math.sin((theta - 0.42) * 0.5) * 2.5, 2) - Math.pow((h - 0.52) * 3.3, 2))
      const secondary = Math.exp(-Math.pow(Math.sin((theta - 1.38) * 0.5) * 3.6, 2) - Math.pow((h - 0.36) * 4.2, 2))
      const oppositeBulge = Math.exp(-Math.pow(Math.sin((theta + 2.7) * 0.5) * 2.6, 2) - Math.pow((h - 0.52) * 3.0, 2))
      dr = (-0.082 * mainDent - 0.024 * secondary + 0.008 * oppositeBulge) * rWeight
      dy = -0.008 * mainDent
      break
    }
    case 'crushed_side_panel': {
      const waist = Math.sin(h * Math.PI)
      const sideFace = Math.pow(Math.max(0, cosT), 1.7)
      const splayZ = sinT * sinT * waist
      const crease = Math.sin(h * 14.0 + theta * 2.0) * 0.005 * sideFace * waist
      dr = (-0.108 * sideFace * (0.25 + 0.75 * waist) + 0.02 * splayZ + crease) * rWeight
      dxShift = -0.016 * waist
      break
    }
    case 'severely_crushed': {
      const waist = Math.sin(h * Math.PI)
      const posXCrush = Math.pow(Math.max(0, cosT), 1.6) * (0.38 + 0.62 * waist)
      const negXCrush = Math.pow(Math.max(0, -cosT), 1.8) * (0.3 + 0.7 * waist)
      const splayZ = sinT * sinT * (0.35 + 0.65 * waist)
      const buckle = Math.sin(h * 11.5 - theta * 2.2) * 0.009 * waist
      dr = (-0.106 * posXCrush - 0.068 * negXCrush + 0.034 * splayZ + buckle) * rWeight
      dy = -0.022 * h - 0.012 * posXCrush * waist
      dxShift = -0.014 * Math.sin(h * Math.PI * 0.85)
      dzShift = 0.01 * Math.sin(h * Math.PI)
      break
    }
    case 'bent_rim_warped': {
      const topMask = smoothstep(0.66, 1.0, h)
      const arcFront = Math.pow(Math.max(0, Math.cos(theta - 0.45)), 1.8)
      const arcBack = Math.pow(Math.max(0, Math.cos(theta - 0.45 - Math.PI)), 2.0)
      dr = (-0.038 * arcFront * topMask + 0.018 * arcBack * topMask) * rWeight
      dy = -0.044 * arcFront * topMask + 0.008 * arcBack * topMask
      dxShift = Math.sin(h * Math.PI) * 0.012
      dzShift = Math.sin(h * Math.PI * 0.8) * 0.008
      break
    }
    case 'corroded_base': {
      const baseMask = 1 - smoothstep(0.0, 0.28, h)
      const pit = (Math.sin(theta * 5.0 + 0.4) * 0.5 + Math.cos(theta * 9.0 - 1.1) * 0.5) * 0.5 + 0.5
      const notch = smoothstep(0.35, 0.92, pit)
      dr = (-0.028 * notch * baseMask) * rWeight
      break
    }
    case 'burnt_blackened': {
      const ripple = Math.sin(theta * 4.0 + h * 7.5) * Math.cos(theta * 3.0 - h * 5.2) * Math.sin(h * Math.PI)
      dr = ripple * 0.011 * rWeight
      break
    }
    case 'soot_scorched': {
      const heatDent = Math.exp(-Math.pow(Math.sin((theta + 0.9) * 0.5) * 2.8, 2) - Math.pow((h - 0.64) * 3.4, 2))
      const wave = Math.sin(theta * 3.0 + h * 8.0) * Math.sin(h * Math.PI)
      dr = (-0.024 * heatDent + 0.008 * wave) * rWeight
      break
    }
    default:
      break
  }

  // Clamp radial deformation so inner barrel never collapses below 0.13m or spikes outward
  const minR = r > 0.14 ? 0.13 : r * 0.65
  const nextR = clamp(r + dr, minR, r + 0.038)
  const scaleR = nextR / r
  const nx = vx * scaleR + dxShift
  const nz = vz * scaleR + dzShift
  const ny = vy + dy
  const strain = Math.hypot(nx - vx, ny - vy, nz - vz)
  return { x: nx, y: ny, z: nz, strain }
}

function applyBarrelDeformationOnly(geo, damagePreset = 'minor_dents_worn', centerScale = 1.0) {
  const pos = geo.attributes.position
  for (let i = 0; i < pos.count; i += 1) {
    const vx = pos.getX(i)
    const vy = pos.getY(i)
    const vz = pos.getZ(i)
    const d = deformBarrelPoint(vx / centerScale, vy, vz / centerScale, damagePreset)
    pos.setXYZ(i, d.x * centerScale, d.y, d.z * centerScale)
  }
  geo.computeVertexNormals()
  return geo
}

function applyBarrelFinishAndDeformation(geo, damagePreset = 'minor_dents_worn', finishPreset = 'faded_ochre_hazard') {
  const pos = geo.attributes.position
  const count = pos.count
  const colors = new Float32Array(count * 3)

  _barrelBaseColor.setHex(BARREL_FINISH_HEX[finishPreset] ?? BARREL_FINISH_HEX.faded_ochre_hazard)
  const baseR = _barrelBaseColor.r
  const baseG = _barrelBaseColor.g
  const baseB = _barrelBaseColor.b

  for (let i = 0; i < count; i += 1) {
    const ox = pos.getX(i)
    const oy = pos.getY(i)
    const oz = pos.getZ(i)
    const d = deformBarrelPoint(ox, oy, oz, damagePreset)
    pos.setXYZ(i, d.x, d.y, d.z)

    const h = clamp(d.y / 0.896, 0, 1)
    const theta = Math.atan2(d.z, d.x)

    const n1 = Math.sin(theta * 5.3 + h * 11.7) * 0.5 + 0.5
    const n2 = Math.cos(theta * 9.1 - h * 16.3 + d.x * 8.4) * 0.5 + 0.5
    const streak = Math.sin(theta * 14.0 + Math.sin(h * 4.5) * 0.6) * 0.5 + 0.5

    let r = baseR
    let g = baseG
    let b = baseB

    // Striped faded ochre warning waist band on dark slate drum
    if (finishPreset === 'striped_warning_band' && h > 0.34 && h < 0.57) {
      const chevron = Math.sin((theta * 6.0 + h * 18.0)) > 0.05 ? 1 : 0
      const bandFade = 0.72 + n1 * 0.22
      if (chevron) {
        r = lerp(r, _barrelStripeColor.r, 0.88 * bandFade)
        g = lerp(g, _barrelStripeColor.g, 0.88 * bandFade)
        b = lerp(b, _barrelStripeColor.b, 0.88 * bandFade)
      } else {
        r *= 0.68
        g *= 0.68
        b *= 0.7
      }
    }

    // Subtle paint modulation & mottled oxidation
    const toneVar = 0.88 + n1 * 0.24
    r *= toneVar
    g *= toneVar * (0.96 + n2 * 0.08)
    b *= toneVar * (0.94 + n2 * 0.1)

    // Seam grime near base (h < 0.24), top rim (h > 0.86), and waist hoop ribs (h ≈ 0.34, 0.66)
    const baseGrime = 1 - smoothstep(0.0, 0.24, h)
    const rimGrime = smoothstep(0.84, 0.99, h)
    const ribGrime =
      Math.exp(-Math.pow((h - 0.34) * 16, 2)) + Math.exp(-Math.pow((h - 0.66) * 16, 2))
    const seamDark = clamp(baseGrime * 0.38 + rimGrime * 0.26 + ribGrime * 0.22, 0, 0.55)
    r *= 1 - seamDark
    g *= 1 - seamDark * 1.05
    b *= 1 - seamDark * 1.1

    // Rust patches & vertical drip streaks
    const rustBias =
      damagePreset === 'corroded_base'
        ? baseGrime * 0.88 + 0.18
        : finishPreset === 'rust_iron_raw'
          ? 0.58
          : 0.22
    const rustMask = clamp(
      smoothstep(0.56, 0.92, n1 * 0.55 + n2 * 0.45) * 0.55 +
        smoothstep(0.68, 0.96, streak) * (1 - h * 0.5) * 0.25 +
        rustBias * (0.4 + n2 * 0.6),
      0,
      0.88
    )
    r = lerp(r, _barrelRustColor.r, rustMask)
    g = lerp(g, _barrelRustColor.g, rustMask)
    b = lerp(b, _barrelRustColor.b, rustMask)

    // Exposed bare steel scratches along dented/strained folds
    if (d.strain > 0.016) {
      const scratch = clamp((d.strain - 0.016) * 9.5, 0, 0.52) * (0.55 + n2 * 0.45)
      r = lerp(r, _barrelScratchColor.r, scratch)
      g = lerp(g, _barrelScratchColor.g, scratch)
      b = lerp(b, _barrelScratchColor.b, scratch)
    }

    // Fire blackening / directional soot scorching
    if (damagePreset === 'burnt_blackened') {
      const charMask = clamp(0.52 + n1 * 0.35 + (1 - h) * 0.15, 0, 0.92)
      r = lerp(r, _barrelSootColor.r, charMask)
      g = lerp(g, _barrelSootColor.g, charMask)
      b = lerp(b, _barrelSootColor.b, charMask)
    } else if (damagePreset === 'soot_scorched') {
      const plume = smoothstep(-0.2, 0.9, Math.cos(theta + 0.85)) * smoothstep(0.18, 0.95, h)
      const sootMask = clamp(plume * (0.55 + n2 * 0.4), 0, 0.86)
      r = lerp(r, _barrelSootColor.r, sootMask)
      g = lerp(g, _barrelSootColor.g, sootMask)
      b = lerp(b, _barrelSootColor.b, sootMask)
    } else if (finishPreset === 'charred_soot_black') {
      const ash = smoothstep(0.55, 0.92, n2) * 0.25
      r = lerp(r, _barrelSootColor.r * 1.6, ash)
      g = lerp(g, _barrelSootColor.g * 1.6, ash)
      b = lerp(b, _barrelSootColor.b * 1.6, ash)
    }

    colors[i * 3] = clamp(r, 0.008, 0.92)
    colors[i * 3 + 1] = clamp(g, 0.008, 0.92)
    colors[i * 3 + 2] = clamp(b, 0.008, 0.92)
  }

  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3))
  geo.computeVertexNormals()
  return geo
}

// Open-top subdivided 55-gallon drum shell with bottom plate (`industrial_barrel:shell:<damage>:<finish>`)
function getPooledBarrelShellGeometry(damagePreset = 'minor_dents_worn', finishPreset = 'faded_ochre_hazard') {
  return getPooledPropGeometry(`industrial_barrel:shell:${damagePreset}:${finishPreset}`, () => {
    const outerCyl = new THREE.CylinderGeometry(0.308, 0.306, 0.868, 24, 14, true)
    outerCyl.translate(0, 0.448, 0)
    // Recessed solid bottom head (faces -Y)
    const botCap = new THREE.CylinderGeometry(0.302, 0.302, 0.016, 24, 1, false)
    botCap.translate(0, 0.022, 0)
    const merged = mergePartGeometries([
      [outerCyl, {}],
      [botCap, {}],
    ])
    applyBarrelFinishAndDeformation(merged, damagePreset, finishPreset)
    return merged
  })
}

// Deformed chime rims & dual waist stiffening hoops locked to the exact shell deformation (`industrial_barrel:hoops:<damage>`)
function getPooledBarrelHoopsGeometry(damagePreset = 'minor_dents_worn') {
  return getPooledPropGeometry(`industrial_barrel:hoops:${damagePreset}`, () => {
    const merged = mergePartGeometries([
      // Bottom chime rim grounded flush at y = 0
      createTorusPart(0.3055, 0.0095, 6, 24, { y: 0.0095, rx: Math.PI * 0.5 }),
      // Top chime rim
      createTorusPart(0.308, 0.0095, 6, 24, { y: 0.882, rx: Math.PI * 0.5 }),
      // Dual rolled waist stiffening hoops closely hugging the deformed shell surface
      createTorusPart(0.309, 0.0105, 6, 24, { y: 0.305, rx: Math.PI * 0.5 }),
      createTorusPart(0.309, 0.0105, 6, 24, { y: 0.595, rx: Math.PI * 0.5 }),
    ])
    applyBarrelDeformationOnly(merged, damagePreset, 1.0)
    return merged
  })
}

// Dark inward-facing hollow barrel cavity liner (`industrial_barrel:interior:<damage>`)
function getPooledBarrelInteriorGeometry(damagePreset = 'minor_dents_worn') {
  return getPooledPropGeometry(`industrial_barrel:interior:${damagePreset}`, () => {
    const innerWall = new THREE.CylinderGeometry(0.288, 0.286, 0.835, 20, 10, true)
    innerWall.translate(0, 0.455, 0)
    // Flip winding so normals face inward into the open drum cavity
    const idx = innerWall.index
    if (idx) {
      const arr = idx.array
      for (let i = 0; i < arr.length; i += 3) {
        const tmp = arr[i + 1]
        arr[i + 1] = arr[i + 2]
        arr[i + 2] = tmp
      }
      idx.needsUpdate = true
    }
    const innerFloor = new THREE.CylinderGeometry(0.282, 0.282, 0.012, 20, 1, false)
    innerFloor.translate(0, 0.042, 0)
    const merged = mergePartGeometries([
      [innerWall, {}],
      [innerFloor, {}],
    ])
    applyBarrelDeformationOnly(merged, damagePreset, 0.94)
    return merged
  })
}

// Drum top lid panel + bung plugs matching rim deformation (`industrial_barrel:lid:<mode>:<damage>:<finish>`)
function getPooledBarrelLidGeometry(lidVariant = 'intact', damagePreset = 'minor_dents_worn', finishPreset = 'faded_ochre_hazard') {
  const key =
    lidVariant === 'detached'
      ? `industrial_barrel:lid:detached:${finishPreset}`
      : `industrial_barrel:lid:${lidVariant}:${damagePreset}:${finishPreset}`
  return getPooledPropGeometry(key, () => {
    const disc = new THREE.CylinderGeometry(0.296, 0.296, 0.018, 24, 1, false)
    const rimLip = new THREE.TorusGeometry(0.298, 0.011, 6, 24)
    rimLip.rotateX(Math.PI * 0.5)
    rimLip.translate(0, 0.008, 0)
    const bungLarge = new THREE.CylinderGeometry(0.025, 0.025, 0.022, 8)
    bungLarge.translate(0.135, 0.014, 0.055)
    const bungSmall = new THREE.CylinderGeometry(0.016, 0.016, 0.02, 8)
    bungSmall.translate(-0.145, 0.013, -0.05)

    const merged = mergePartGeometries([
      [disc, {}],
      [rimLip, {}],
      [bungLarge, {}],
      [bungSmall, {}],
    ])

    if (lidVariant === 'detached') {
      // Standalone detached lid resting with origin at bottom-center (y = 0)
      merged.computeBoundingBox()
      if (merged.boundingBox) merged.translate(0, -merged.boundingBox.min.y, 0)
      applyBarrelFinishAndDeformation(merged, 'minor_dents_worn', finishPreset)
      merged.computeBoundingBox()
      if (merged.boundingBox && Math.abs(merged.boundingBox.min.y) > 1e-5) {
        merged.translate(0, -merged.boundingBox.min.y, 0)
      }
      return merged
    }

    // Mounted top lid sits in drum-local space at y = 0.870
    merged.translate(0, 0.87, 0)
    if (lidVariant === 'dented') {
      const pos = merged.attributes.position
      for (let i = 0; i < pos.count; i += 1) {
        const vx = pos.getX(i)
        const vy = pos.getY(i)
        const vz = pos.getZ(i)
        const r = Math.hypot(vx, vz)
        const dish = Math.exp(-Math.pow(r / 0.16, 2)) * -0.028
        const crease = Math.sin(vx * 14 + vz * 9) * 0.006 * clamp(1 - r / 0.28, 0, 1)
        pos.setY(i, vy + dish + crease)
      }
    }
    applyBarrelFinishAndDeformation(merged, damagePreset, finishPreset)
    return merged
  })
}

// Reusable interior decorative content geometries (sludge / scrap for upright vs horizontal orientations)
function getPooledBarrelContentParts(contentState, isOverturned, turnSign = 1, activePose = 'upright_wall') {
  if (contentState === 'sealed' || contentState === 'empty_dark_interior') {
    return []
  }

  if (contentState === 'dark_sludge_residue') {
    if (!isOverturned) {
      return [
        {
          name: 'barrel-contents',
          materialKey: 'barrelSludge',
          castShadow: false,
          geometry: getPooledPropGeometry('industrial_barrel:content:sludge_upright', () => {
            const g = new THREE.CylinderGeometry(0.258, 0.258, 0.024, 18, 1, false)
            g.translate(0, 0.22, 0)
            return g
          }),
          localMatrix: new THREE.Matrix4(),
        },
      ]
    }
    // Horizontal/overturned: sludge clings to the gravity-lowest inner wall near the open mouth (never suspended!)
    const floorWallSign = turnSign >= 0 ? -1 : 1
    const isWallProp = activePose === 'partially_overturned_wall'
    const mat = new THREE.Matrix4()
    if (isWallProp) {
      mat.makeTranslation(0, 0.68, -0.19)
    } else {
      mat.makeTranslation(floorWallSign * 0.195, 0.69, 0)
    }
    return [
      {
        name: 'barrel-contents',
        materialKey: 'barrelSludge',
        castShadow: false,
        geometry: getPooledPropGeometry('industrial_barrel:content:sludge_horiz', () =>
          mergePartGeometries([
            createBoxPart(0.045, 0.34, 0.22, { y: 0 }),
          ])
        ),
        localMatrix: mat,
      },
    ]
  }

  if (contentState === 'industrial_scrap_parts') {
    if (!isOverturned) {
      return [
        {
          name: 'barrel-contents',
          materialKey: 'rustyMetal',
          castShadow: false,
          geometry: getPooledPropGeometry('industrial_barrel:content:scrap_upright', () =>
            mergePartGeometries([
              // Rusted pipe stub & bent steel strut resting on drum floor (strictly inside r <= 0.23)
              createCylPart(0.036, 0.036, 0.44, 8, { x: -0.055, y: 0.27, z: 0.03, rx: 0.22, rz: -0.18 }),
              createBoxPart(0.032, 0.52, 0.024, { x: 0.075, y: 0.31, z: -0.04, rx: -0.18, rz: 0.22 }),
              createTorusPart(0.078, 0.016, 6, 10, { x: 0.01, y: 0.09, z: 0.06, rx: 1.25 }),
            ])
          ),
          localMatrix: new THREE.Matrix4(),
        },
      ]
    }
    // Horizontal/overturned: scrap pipe & bracket wedged on the gravity-bottom inner wall near the mouth
    const floorWallSign = turnSign >= 0 ? -1 : 1
    const isWallProp = activePose === 'partially_overturned_wall'
    const mat = new THREE.Matrix4()
    if (isWallProp) {
      mat.makeTranslation(0, 0.68, -0.16)
    } else {
      mat.makeTranslation(floorWallSign * 0.165, 0.68, 0)
    }
    return [
      {
        name: 'barrel-contents',
        materialKey: 'rustyMetal',
        castShadow: false,
        geometry: getPooledPropGeometry('industrial_barrel:content:scrap_horiz', () =>
          mergePartGeometries([
            createCylPart(0.032, 0.032, 0.34, 8, { x: 0, y: 0, z: 0.03, rx: 0.12 }),
            createBoxPart(0.045, 0.22, 0.09, { x: 0, y: -0.03, z: -0.05, ry: 0.25 }),
          ])
        ),
        localMatrix: mat,
      },
    ]
  }

  return []
}

// Reusable floor-grounded irregular organic dark puddle geometry (`industrial_barrel:leak:<preset>`)
function createOrganicLeakPuddleGeometry(seed, rx, rz, lobeCount = 18, thickness = 0.004) {
  const shape = new THREE.Shape()
  const pts = []
  for (let i = 0; i < lobeCount; i += 1) {
    const a = (i / lobeCount) * Math.PI * 2
    const wave =
      1.0 +
      0.22 * Math.sin(a * 2 + seed * 1.7) +
      0.14 * Math.cos(a * 3 - seed * 2.3) +
      0.08 * Math.sin(a * 5 + seed * 0.9)
    pts.push(new THREE.Vector2(Math.cos(a) * rx * wave, Math.sin(a) * rz * wave))
  }
  shape.moveTo(pts[0].x, pts[0].y)
  for (let i = 1; i < pts.length; i += 1) {
    shape.lineTo(pts[i].x, pts[i].y)
  }
  shape.closePath()

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: thickness,
    bevelEnabled: false,
    curveSegments: 1,
  })
  // Rotate from XY extrusion plane to XZ floor plane with minY === 0.001
  geo.rotateX(-Math.PI * 0.5)
  geo.computeBoundingBox()
  if (geo.boundingBox) {
    geo.translate(0, 0.001 - geo.boundingBox.min.y, 0)
  }
  geo.computeVertexNormals()
  return geo
}

function getPooledBarrelLeakageGeometry(leakagePreset = 'seep') {
  return getPooledPropGeometry(`industrial_barrel:leak:${leakagePreset}`, () => {
    switch (leakagePreset) {
      case 'ooze':
        return mergePartGeometries([
          [createOrganicLeakPuddleGeometry(211, 0.19, 0.27, 18, 0.0045), { x: 0, y: 0, z: 0.05 }],
          [createOrganicLeakPuddleGeometry(223, 0.11, 0.14, 14, 0.0035), { x: 0.07, y: 0, z: 0.16 }],
        ])
      case 'pool':
        return mergePartGeometries([
          [createOrganicLeakPuddleGeometry(317, 0.3, 0.27, 20, 0.0045), { x: 0, y: 0, z: 0.04 }],
          [createOrganicLeakPuddleGeometry(331, 0.14, 0.16, 14, 0.0035), { x: -0.14, y: 0, z: 0.13 }],
        ])
      case 'spread':
        return mergePartGeometries([
          [createOrganicLeakPuddleGeometry(419, 0.37, 0.31, 22, 0.0045), { x: 0, y: 0, z: 0.06 }],
          [createOrganicLeakPuddleGeometry(433, 0.21, 0.24, 16, 0.0035), { x: 0.17, y: 0, z: 0.18 }],
          [createOrganicLeakPuddleGeometry(449, 0.15, 0.13, 14, 0.003), { x: -0.2, y: 0, z: -0.05 }],
        ])
      case 'seep':
      default:
        return createOrganicLeakPuddleGeometry(107, 0.17, 0.14, 16, 0.0035)
    }
  })
}

function resolveBarrelPoseRotationSpec(desc = null) {
  const isOverturned = Boolean(desc?.isOverturned) || desc?.poseFamily === 'overturned'
  const activePose = isOverturned
    ? desc?.fallenPose || desc?.layoutMode || 'horizontal_parallel_wall'
    : desc?.layoutMode || 'upright_wall'
  const turnSign = desc?.turnSign >= 0 ? 1 : -1

  if (!isOverturned) {
    switch (activePose) {
      case 'upside_down':
        return { rx: Math.PI, ry: 0, rz: 0, centerXZ: true }
      case 'leaning_wall':
        return { rx: -0.24, ry: 0, rz: 0, centerXZ: true }
      case 'angled_corner_lean':
        return { rx: -0.26, ry: 0, rz: turnSign * 0.08, centerXZ: true }
      case 'corner_supported':
      case 'upright_wall':
      default:
        return { rx: 0, ry: 0, rz: 0, centerXZ: true }
    }
  }

  switch (activePose) {
    case 'horizontal_parallel_wall':
    case 'corner_wedged_fallen':
      return { rx: 0, ry: 0, rz: turnSign * Math.PI * 0.5, centerXZ: true }
    case 'horizontal_angled':
      return {
        rx: 0,
        ry: Number.isFinite(desc?.skewYawSmall) ? desc.skewYawSmall : turnSign * 0.34,
        rz: turnSign * Math.PI * 0.5,
        centerXZ: true,
      }
    case 'horizontal_diagonal':
      return {
        rx: 0,
        ry: Number.isFinite(desc?.skewYawDiag) ? desc.skewYawDiag : turnSign * 0.62,
        rz: turnSign * Math.PI * 0.5,
        centerXZ: true,
      }
    case 'partially_overturned_wall':
      return { rx: -0.96, ry: 0, rz: 0, centerXZ: true }
    case 'distorted_resting':
      return {
        rx: turnSign * 0.18,
        ry: Number.isFinite(desc?.skewYawDistorted) ? desc.skewYawDistorted : turnSign * 0.24,
        rz: turnSign * 1.46,
        centerXZ: true,
      }
    default:
      return { rx: 0, ry: 0, rz: turnSign * Math.PI * 0.5, centerXZ: true }
  }
}

function getBarrelPoseTransformData(desc, hullParts, cacheKey) {
  const cached = barrelPoseTransformCache.get(cacheKey)
  if (cached) return cached

  const rotSpec = resolveBarrelPoseRotationSpec(desc)
  const euler = new THREE.Euler(rotSpec.rx, rotSpec.ry, rotSpec.rz, 'YXZ')
  const rotMat = new THREE.Matrix4().makeRotationFromEuler(euler)
  const tmpMat = new THREE.Matrix4()
  const v = new THREE.Vector3()

  let minX = Infinity
  let maxX = -Infinity
  let minY = Infinity
  let maxY = -Infinity
  let minZ = Infinity
  let maxZ = -Infinity

  for (let i = 0; i < hullParts.length; i += 1) {
    const part = hullParts[i]
    tmpMat.multiplyMatrices(rotMat, part.localMatrix)
    const posAttr = part.geometry.attributes.position
    for (let k = 0; k < posAttr.count; k += 1) {
      v.fromBufferAttribute(posAttr, k).applyMatrix4(tmpMat)
      if (v.x < minX) minX = v.x
      if (v.x > maxX) maxX = v.x
      if (v.y < minY) minY = v.y
      if (v.y > maxY) maxY = v.y
      if (v.z < minZ) minZ = v.z
      if (v.z > maxZ) maxZ = v.z
    }
  }

  const shiftX = rotSpec.centerXZ && Number.isFinite(minX) ? -(minX + maxX) * 0.5 : 0
  const shiftY = Number.isFinite(minY) ? -minY : 0
  const shiftZ = rotSpec.centerXZ && Number.isFinite(minZ) ? -(minZ + maxZ) * 0.5 : 0

  const poseMat = new THREE.Matrix4().makeTranslation(shiftX, shiftY, shiftZ).multiply(rotMat)
  const result = {
    poseMat,
    bounds: {
      minX: minX + shiftX,
      maxX: maxX + shiftX,
      minY: 0,
      maxY: maxY + shiftY,
      minZ: minZ + shiftZ,
      maxZ: maxZ + shiftZ,
    },
  }
  barrelPoseTransformCache.set(cacheKey, result)
  return result
}

function getBarrelDetachedLidFitData(mode = 'floor_flat', sideSign = 1, finishPreset = 'faded_ochre_hazard') {
  const s = sideSign >= 0 ? 1 : -1
  const key = `${mode}:${s}`
  const cached = barrelDetachedLidPoseCache.get(key)
  if (cached) return cached

  const lidGeo = getPooledBarrelLidGeometry('detached', 'minor_dents_worn', finishPreset)
  const rotEuler =
    mode === 'leaning_shell'
      ? new THREE.Euler(0, 0, s * (Math.PI * 0.5 + 0.14), 'YXZ')
      : new THREE.Euler(0, 0, 0, 'YXZ')

  const rotMat = new THREE.Matrix4().makeRotationFromEuler(rotEuler)
  const posAttr = lidGeo.attributes.position
  const v = new THREE.Vector3()
  let minX = Infinity
  let maxX = -Infinity
  let minY = Infinity
  let maxY = -Infinity
  let minZ = Infinity
  let maxZ = -Infinity

  for (let k = 0; k < posAttr.count; k += 1) {
    v.fromBufferAttribute(posAttr, k).applyMatrix4(rotMat)
    if (v.x < minX) minX = v.x
    if (v.x > maxX) maxX = v.x
    if (v.y < minY) minY = v.y
    if (v.y > maxY) maxY = v.y
    if (v.z < minZ) minZ = v.z
    if (v.z > maxZ) maxZ = v.z
  }

  const shiftX = -(minX + maxX) * 0.5
  const shiftY = -minY
  const shiftZ = -(minZ + maxZ) * 0.5
  const localFitMat = new THREE.Matrix4().makeTranslation(shiftX, shiftY, shiftZ).multiply(rotMat)
  const result = {
    localFitMat,
    bounds: {
      minX: minX + shiftX,
      maxX: maxX + shiftX,
      minY: 0,
      maxY: maxY + shiftY,
      minZ: minZ + shiftZ,
      maxZ: maxZ + shiftZ,
    },
  }
  barrelDetachedLidPoseCache.set(key, result)
  return result
}

function getIndustrialBarrelDescriptorParts(desc = null) {
  const isOverturned = Boolean(desc?.isOverturned) || desc?.poseFamily === 'overturned'
  const activePose = isOverturned
    ? desc?.fallenPose || desc?.layoutMode || 'horizontal_parallel_wall'
    : desc?.layoutMode || 'upright_wall'
  const damagePreset = desc?.damagePreset || 'minor_dents_worn'
  const finishPreset = desc?.finishPreset || 'faded_ochre_hazard'
  const lidState = desc?.lidState || 'sealed_intact'
  const contentState = desc?.contentState || (lidState === 'sealed_intact' || lidState === 'sealed_dented' ? 'sealed' : 'empty_dark_interior')
  const turnSign = desc?.turnSign >= 0 ? 1 : -1

  const identityMat = new THREE.Matrix4()
  const localDrumParts = []
  const hullParts = []

  // 1. Deformed painted drum shell
  const shellEntry = {
    name: 'barrel-body',
    geometry: getPooledBarrelShellGeometry(damagePreset, finishPreset),
    materialKey: 'barrelPaint',
    castShadow: true,
    localMatrix: identityMat,
  }
  localDrumParts.push(shellEntry)
  hullParts.push(shellEntry)

  // 2. Deformed rolled hoops & chime rims locked identically to the shell
  const hoopsEntry = {
    name: 'barrel-hoops',
    geometry: getPooledBarrelHoopsGeometry(damagePreset),
    materialKey: finishPreset === 'charred_soot_black' || damagePreset === 'burnt_blackened' ? 'darkSteel' : 'rustyMetal',
    castShadow: false,
    localMatrix: identityMat,
  }
  localDrumParts.push(hoopsEntry)
  hullParts.push(hoopsEntry)

  // 3. Lid & dark hollow interior / contents
  const isSealed = lidState === 'sealed_intact' || lidState === 'sealed_dented'
  if (!isSealed) {
    localDrumParts.push({
      name: 'barrel-interior',
      geometry: getPooledBarrelInteriorGeometry(damagePreset),
      materialKey: 'cableBlack',
      castShadow: false,
      localMatrix: identityMat,
    })
    const contentParts = getPooledBarrelContentParts(contentState, isOverturned, turnSign, activePose)
    for (let i = 0; i < contentParts.length; i += 1) {
      localDrumParts.push(contentParts[i])
    }
  }

  let lidHingeKey = 'none'
  if (lidState === 'sealed_intact' || lidState === 'sealed_dented') {
    const lidGeo = getPooledBarrelLidGeometry(
      lidState === 'sealed_dented' ? 'dented' : 'intact',
      damagePreset,
      finishPreset
    )
    const lidEntry = {
      name: 'barrel-lid',
      geometry: lidGeo,
      materialKey: 'barrelPaint',
      castShadow: true,
      localMatrix: identityMat,
    }
    localDrumParts.push(lidEntry)
    hullParts.push(lidEntry)
  } else if (lidState === 'partially_open_pried') {
    // Hinge lid up around rim edge (-0.28, 0.88, 0); when upside-down, the drum's own weight presses a pried lid nearly shut
    const rawPry = Number.isFinite(desc?.pryAngle) ? desc.pryAngle : 0.62
    const pryAngle = activePose === 'upside_down' ? Math.min(rawPry, 0.025) : rawPry
    const hingeX = -0.285
    const hingeY = 0.875
    const lidMat = new THREE.Matrix4()
      .makeTranslation(hingeX, hingeY, 0)
      .multiply(new THREE.Matrix4().makeRotationZ(pryAngle))
      .multiply(new THREE.Matrix4().makeTranslation(-hingeX, -hingeY, 0))
    const lidEntry = {
      name: 'barrel-lid',
      geometry: getPooledBarrelLidGeometry('dented', damagePreset, finishPreset),
      materialKey: 'barrelPaint',
      castShadow: true,
      localMatrix: lidMat,
    }
    localDrumParts.push(lidEntry)
    if (activePose === 'upside_down') {
      hullParts.push(lidEntry)
      lidHingeKey = `pry:${Math.round(pryAngle * 20)}`
    }
  } else if (lidState === 'loose_crooked_lid') {
    // Unseated lid resting askew atop the rim, exposing a crescent of the dark interior
    const lidMat = new THREE.Matrix4().compose(
      new THREE.Vector3(0.052 * turnSign, 0.015, 0.042),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(0.055, 0.25 * turnSign, -0.065 * turnSign)),
      new THREE.Vector3(1, 1, 1)
    )
    const lidEntry = {
      name: 'barrel-lid',
      geometry: getPooledBarrelLidGeometry('intact', damagePreset, finishPreset),
      materialKey: 'barrelPaint',
      castShadow: true,
      localMatrix: lidMat,
    }
    localDrumParts.push(lidEntry)
  }

  // 4. Unified pose & floor-grounding matrix M_pose
  const poseCacheKey = [
    isOverturned ? 'ovt' : 'ver',
    activePose,
    damagePreset,
    turnSign,
    activePose === 'horizontal_angled' && Number.isFinite(desc?.skewYawSmall) ? Math.round(desc.skewYawSmall * 100) : 0,
    activePose === 'horizontal_diagonal' && Number.isFinite(desc?.skewYawDiag) ? Math.round(desc.skewYawDiag * 100) : 0,
    activePose === 'distorted_resting' && Number.isFinite(desc?.skewYawDistorted) ? Math.round(desc.skewYawDistorted * 100) : 0,
    lidHingeKey,
  ].join(':')
  const { poseMat } = getBarrelPoseTransformData(desc, hullParts, poseCacheKey)

  const parts = []
  for (let i = 0; i < localDrumParts.length; i += 1) {
    const lp = localDrumParts[i]
    parts.push({
      name: lp.name,
      geometry: lp.geometry,
      materialKey: lp.materialKey,
      castShadow: lp.castShadow,
      localMatrix: new THREE.Matrix4().multiplyMatrices(poseMat, lp.localMatrix),
    })
  }

  // 5. Detached lid grounded independently near the barrel
  const det = desc?.detachedLidPlacement
  if (lidState === 'detached_lid_nearby' && det && Number.isFinite(det.lx) && Number.isFinite(det.lz)) {
    const fitData = getBarrelDetachedLidFitData(det.mode || 'floor_flat', det.sideSign ?? 1, finishPreset)
    const detPlaceMat = new THREE.Matrix4().compose(
      new THREE.Vector3(det.lx, 0, det.lz),
      new THREE.Quaternion().setFromAxisAngle(_propUpAxis, det.yaw || 0),
      new THREE.Vector3(1, 1, 1)
    )
    parts.push({
      name: 'barrel-detached-lid',
      geometry: getPooledBarrelLidGeometry('detached', 'minor_dents_worn', finishPreset),
      materialKey: 'barrelPaint',
      castShadow: true,
      localMatrix: new THREE.Matrix4().multiplyMatrices(detPlaceMat, fitData.localFitMat),
    })
  }

  // 6. Purely decorative floor-grounded leakage residue (never tilted by M_pose, zero collision)
  const leak = desc?.leakPlacement
  const leakPreset = desc?.leakagePreset || leak?.preset || 'none'
  if (leakPreset !== 'none' && leak && Number.isFinite(leak.lx) && Number.isFinite(leak.lz)) {
    const leakMat = new THREE.Matrix4().compose(
      new THREE.Vector3(leak.lx, 0, leak.lz),
      new THREE.Quaternion().setFromAxisAngle(_propUpAxis, leak.yaw || 0),
      new THREE.Vector3(1, 1, 1)
    )
    parts.push({
      name: 'barrel-leakage',
      geometry: getPooledBarrelLeakageGeometry(leakPreset),
      materialKey: 'barrelSludge',
      castShadow: false,
      localMatrix: leakMat,
    })
  }

  return parts
}

function buildIndustrialBarrel(materials = getEnvironmentalPropMaterials(), desc = null) {
  const group = new THREE.Group()
  group.name = desc?.isOverturned ? 'prop-industrial-barrel-overturned' : 'prop-industrial-barrel'
  const parts = getIndustrialBarrelDescriptorParts(desc)
  for (let i = 0; i < parts.length; i += 1) {
    const part = parts[i]
    const mat = materials[part.materialKey] || materials.barrelPaint || materials.warningYellow
    const mesh = makePropMesh(part.geometry, mat, part.name)
    mesh.castShadow = Boolean(part.castShadow)
    mesh.applyMatrix4(part.localMatrix)
    group.add(mesh)
  }
  return group
}

// ===========================================================================
// PROCEDURAL WOODEN CRATE GEOMETRY & POOLING (`wooden_crate`)
// ===========================================================================

const cratePoseTransformCache = new Map()
const crateDetachedPartPoseCache = new Map()

const CRATE_FINISH_PALETTES = Object.freeze({
  damp_stained_timber: {
    baseR: 0.34,
    baseG: 0.255,
    baseB: 0.195,
    dampR: 0.2,
    dampG: 0.155,
    dampB: 0.125,
    splinterR: 0.44,
    splinterG: 0.345,
    splinterB: 0.25,
    cavityScale: 0.4,
    seed: 9103,
  },
  dry_splintered_pine: {
    baseR: 0.45,
    baseG: 0.345,
    baseB: 0.24,
    dampR: 0.31,
    dampG: 0.235,
    dampB: 0.165,
    splinterR: 0.56,
    splinterG: 0.45,
    splinterB: 0.32,
    cavityScale: 0.42,
    seed: 9209,
  },
  dark_oil_soaked_wood: {
    baseR: 0.255,
    baseG: 0.205,
    baseB: 0.168,
    dampR: 0.145,
    dampG: 0.12,
    dampB: 0.105,
    splinterR: 0.35,
    splinterG: 0.28,
    splinterB: 0.215,
    cavityScale: 0.36,
    seed: 9311,
  },
  aged_bleached_slats: {
    baseR: 0.395,
    baseG: 0.365,
    baseB: 0.32,
    dampR: 0.26,
    dampG: 0.235,
    dampB: 0.205,
    splinterR: 0.48,
    splinterG: 0.43,
    splinterB: 0.36,
    cavityScale: 0.42,
    seed: 9419,
  },
})

function applyCrateWoodVertexColors(geo, finishPreset = 'damp_stained_timber', opts = null) {
  const pal = CRATE_FINISH_PALETTES[finishPreset] || CRATE_FINISH_PALETTES.damp_stained_timber
  const posAttr = geo.attributes.position
  const normAttr = geo.attributes.normal
  const count = posAttr.count
  const colors = new Float32Array(count * 3)
  const isDetachedOrLid = Boolean(opts?.isDetachedOrLid)
  const isSplinterPiece = Boolean(opts?.isSplinterPiece)
  const stainBoost = Number.isFinite(opts?.stainBoost) ? opts.stainBoost : 0

  for (let i = 0; i < count; i += 1) {
    const vx = posAttr.getX(i)
    const vy = posAttr.getY(i)
    const vz = posAttr.getZ(i)
    const nx = normAttr ? normAttr.getX(i) : 0
    const ny = normAttr ? normAttr.getY(i) : 1
    const nz = normAttr ? normAttr.getZ(i) : 0

    const nVal = hash2i(
      Math.round((vx + 1.2) * 26),
      Math.round((vy + vz + 1.2) * 26),
      pal.seed
    )
    const grainJitter = 0.91 + nVal * 0.18
    const dampFactor = isDetachedOrLid
      ? 0.22 + nVal * 0.18
      : clamp(1.0 - vy / 0.26, 0, 1) * 0.65 + stainBoost * 0.25

    let r = lerp(pal.baseR, pal.dampR, dampFactor) * grainJitter
    let g = lerp(pal.baseG, pal.dampG, dampFactor) * grainJitter
    let b = lerp(pal.baseB, pal.dampB, dampFactor) * grainJitter

    if (isSplinterPiece) {
      r = lerp(r, pal.splinterR, 0.55)
      g = lerp(g, pal.splinterG, 0.55)
      b = lerp(b, pal.splinterB, 0.55)
    }

    // Darken genuine inner cavity surfaces so open-top & broken-plank views read as a deep dark interior
    if (!isDetachedOrLid && !isSplinterPiece) {
      const inwardFacing =
        (vx > 0.14 && nx < -0.5) ||
        (vx < -0.14 && nx > 0.5) ||
        (vz > 0.14 && nz < -0.5) ||
        (vz < -0.14 && nz > 0.5) ||
        (vy < 0.065 && ny > 0.5 && Math.abs(vx) < 0.235 && Math.abs(vz) < 0.235)
      if (inwardFacing) {
        const depthDark = lerp(pal.cavityScale, pal.cavityScale + 0.14, clamp(vy / 0.5, 0, 1))
        r *= depthDark
        g *= depthDark
        b *= depthDark
      } else if (Math.abs(vx) > 0.252 || Math.abs(vz) > 0.252) {
        // Subtle outer framing batten contrast
        r *= 0.94
        g *= 0.93
        b *= 0.92
      }
    }

    colors[i * 3] = clamp(r, 0.04, 0.85)
    colors[i * 3 + 1] = clamp(g, 0.04, 0.85)
    colors[i * 3 + 2] = clamp(b, 0.04, 0.85)
  }

  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3))
  return geo
}

function getPooledCrateCarcassGeometry(
  damagePreset = 'intact_industrial',
  finishPreset = 'damp_stained_timber'
) {
  const key = `wooden_crate:carcass:${damagePreset}:${finishPreset}`
  return getPooledPropGeometry(key, () => {
    const parts = []

    // 1. Bottom runner skids (flush at y = 0..0.016) & 4 base floor planks (y = 0.016..0.042, thickness 0.026)
    parts.push(createBoxPart(0.54, 0.016, 0.052, { y: 0.008, z: 0.232 }))
    parts.push(createBoxPart(0.54, 0.016, 0.052, { y: 0.008, z: -0.232 }))
    for (let i = 0; i < 4; i += 1) {
      const fz = -0.186 + i * 0.124
      parts.push(createBoxPart(0.492, 0.026, 0.114, { y: 0.029, z: fz }))
    }

    // 2. Corner posts (4 vertical posts, outer face at ±0.267, inner cavity at ±0.221)
    const cornerPostSpecs = [
      { key: 'BL', x: -0.244, z: -0.244, h: 0.544, rx: 0, rz: 0 },
      { key: 'BR', x: 0.244, z: -0.244, h: 0.544, rx: 0, rz: 0 },
      { key: 'FL', x: -0.244, z: 0.244, h: 0.544, rx: 0, rz: 0 },
      { key: 'FR', x: 0.244, z: 0.244, h: 0.544, rx: 0, rz: 0 },
    ]
    if (damagePreset === 'crushed_corner_frame') {
      cornerPostSpecs[3].h = 0.448
      cornerPostSpecs[3].x = 0.23
      cornerPostSpecs[3].z = 0.232
      cornerPostSpecs[3].rx = 0.11
      cornerPostSpecs[3].rz = 0.13
    } else if (damagePreset === 'partially_collapsed') {
      cornerPostSpecs[3].h = 0.375
      cornerPostSpecs[3].x = 0.248
      cornerPostSpecs[3].z = 0.252
      cornerPostSpecs[3].rx = 0.16
      cornerPostSpecs[3].rz = -0.14
      cornerPostSpecs[2].h = 0.435
      cornerPostSpecs[2].rz = -0.08
    } else if (damagePreset === 'severely_broken') {
      cornerPostSpecs[3].h = 0.285
      cornerPostSpecs[3].x = 0.254
      cornerPostSpecs[3].z = 0.254
      cornerPostSpecs[3].rx = 0.22
      cornerPostSpecs[3].rz = -0.18
      cornerPostSpecs[2].h = 0.335
      cornerPostSpecs[2].rx = 0.12
      cornerPostSpecs[1].h = 0.365
      cornerPostSpecs[1].rz = -0.1
      cornerPostSpecs[0].h = 0.382
    }

    for (let i = 0; i < cornerPostSpecs.length; i += 1) {
      const p = cornerPostSpecs[i]
      parts.push(
        createBoxPart(0.046, p.h, 0.046, {
          x: p.x,
          y: 0.008 + p.h * 0.5,
          z: p.z,
          rx: p.rx,
          rz: p.rz,
        })
      )
    }

    // 3. Four hollow surrounding plank walls (4 horizontal tiers per wall, thickness 0.026m)
    // Inner face at ±0.230m -> true 0.460 × 0.460 × 0.482m hollow interior cavity; outer face at ±0.256m.
    const tierYs = [0.098, 0.218, 0.338, 0.458]
    const plankH = 0.11
    const plankT = 0.026
    const plankSpan = 0.464
    const wallOffset = 0.243

    const addHorizontalWallPlank = (face, y, span, opts = null) => {
      const dx = opts?.dx || 0
      const dy = opts?.dy || 0
      const dz = opts?.dz || 0
      const rx = opts?.rx || 0
      const ry = opts?.ry || 0
      const rz = opts?.rz || 0
      const h = opts?.h || plankH
      const t = opts?.t || plankT
      if (face === 'front') {
        parts.push(createBoxPart(span, h, t, { x: dx, y: y + dy, z: wallOffset + dz, rx, ry, rz }))
      } else if (face === 'back') {
        parts.push(createBoxPart(span, h, t, { x: dx, y: y + dy, z: -wallOffset - dz, rx: -rx, ry, rz }))
      } else if (face === 'right') {
        parts.push(createBoxPart(t, h, span, { x: wallOffset + dx, y: y + dy, z: dz, rx, ry, rz }))
      } else {
        parts.push(createBoxPart(t, h, span, { x: -wallOffset - dx, y: y + dy, z: dz, rx, ry, rz: -rz }))
      }
    }

    const faces = ['front', 'back', 'right', 'left']
    for (let f = 0; f < faces.length; f += 1) {
      const face = faces[f]
      for (let tIdx = 0; tIdx < tierYs.length; tIdx += 1) {
        const py = tierYs[tIdx]

        if (damagePreset === 'intact_industrial') {
          addHorizontalWallPlank(face, py, plankSpan)
        } else if (damagePreset === 'worn_weathered') {
          const jitter = ((f * 3 + tIdx) % 2 === 0 ? 1 : -1) * 0.004
          addHorizontalWallPlank(face, py, plankSpan, {
            dy: jitter * 0.5,
            rz: face === 'front' || face === 'back' ? jitter * 2.4 : 0,
            rx: face === 'right' || face === 'left' ? jitter * 2.4 : 0,
          })
        } else if (damagePreset === 'cracked_panels') {
          if ((face === 'front' && (tIdx === 1 || tIdx === 2)) || (face === 'right' && tIdx === 2)) {
            // Split horizontal plank with real visible fracture gap exposing dark interior
            addHorizontalWallPlank(face, py, 0.205, {
              dx: face === 'front' ? -0.125 : 0.005,
              dz: face === 'right' ? -0.125 : 0.005,
              rz: face === 'front' ? -0.028 : 0,
              rx: face === 'right' ? 0.028 : 0,
            })
            addHorizontalWallPlank(face, py, 0.215, {
              dx: face === 'front' ? 0.122 : -0.004,
              dz: face === 'right' ? 0.122 : -0.004,
              rz: face === 'front' ? 0.035 : 0,
              rx: face === 'right' ? -0.035 : 0,
            })
            // Small jagged splinter tooth at fracture seam
            addHorizontalWallPlank(face, py + 0.014, 0.048, {
              h: 0.028,
              t: 0.016,
              dx: face === 'front' ? -0.01 : 0.008,
              dz: face === 'right' ? -0.01 : 0.008,
              rz: face === 'front' ? 0.24 : 0,
              rx: face === 'right' ? 0.24 : 0,
            })
          } else {
            addHorizontalWallPlank(face, py, plankSpan)
          }
        } else if (damagePreset === 'broken_missing_planks') {
          if (face === 'front' && tIdx === 2) {
            // Missing central plank with jagged broken stubs on left and right posts
            addHorizontalWallPlank(face, py, 0.095, { dx: -0.184, rz: -0.08 })
            addHorizontalWallPlank(face, py, 0.072, { dx: 0.194, h: 0.076, dy: -0.014, rz: 0.12 })
          } else if (face === 'right' && tIdx === 1) {
            // Partially snapped side board exposing interior cargo
            addHorizontalWallPlank(face, py, 0.145, { dz: -0.155, rx: 0.09 })
            addHorizontalWallPlank(face, py, 0.085, { dz: 0.186, h: 0.068, rx: -0.15 })
          } else {
            addHorizontalWallPlank(face, py, plankSpan)
          }
        } else if (damagePreset === 'split_separated_boards') {
          if (face === 'front' || face === 'right') {
            const bowOut = tIdx === 1 || tIdx === 2 ? 0.019 : 0.008
            const tilt = (tIdx % 2 === 0 ? 1 : -1) * 0.048
            addHorizontalWallPlank(face, py, plankSpan * 0.96, {
              dx: face === 'right' ? bowOut : 0,
              dz: face === 'front' ? bowOut : 0,
              dy: tIdx === 2 ? 0.012 : 0,
              rx: face === 'front' ? 0.06 : tilt,
              rz: face === 'right' ? -0.06 : tilt,
            })
          } else {
            addHorizontalWallPlank(face, py, plankSpan)
          }
        } else if (damagePreset === 'crushed_corner_frame') {
          if (face === 'front' && tIdx >= 2) {
            const drop = tIdx === 3 ? -0.044 : -0.022
            addHorizontalWallPlank(face, py, plankSpan * 0.94, {
              dy: drop,
              dz: -0.008,
              rz: -0.14,
            })
          } else if (face === 'right' && tIdx >= 2) {
            const drop = tIdx === 3 ? -0.044 : -0.022
            addHorizontalWallPlank(face, py, plankSpan * 0.94, {
              dy: drop,
              dx: -0.008,
              rx: 0.14,
            })
          } else {
            addHorizontalWallPlank(face, py, plankSpan)
          }
        } else if (damagePreset === 'partially_collapsed') {
          if (face === 'front' && tIdx === 3) {
            // Top front board completely missing
          } else if (face === 'front' && tIdx === 2) {
            // Sagged half-broken board angled inward
            addHorizontalWallPlank(face, py - 0.028, 0.24, { dx: -0.11, dz: -0.018, rz: -0.22 })
          } else if (face === 'right' && tIdx === 3) {
            // Splayed broken upper side plank
            addHorizontalWallPlank(face, py - 0.055, 0.22, { dz: -0.12, dx: 0.018, rx: 0.26 })
          } else if (face === 'right' && tIdx === 2) {
            addHorizontalWallPlank(face, py - 0.02, plankSpan * 0.94, { dx: 0.02, rx: 0.12 })
          } else if (face === 'left' && tIdx === 3) {
            addHorizontalWallPlank(face, py - 0.025, 0.34, { dz: -0.06, rx: -0.1 })
          } else {
            addHorizontalWallPlank(face, py, plankSpan)
          }
        } else if (damagePreset === 'severely_broken') {
          if (tIdx === 3) {
            // All top tier planks gone on severely broken crate
          } else if (tIdx === 2 && (face === 'front' || face === 'right')) {
            // Only jagged short corner stub remains on front/right
            addHorizontalWallPlank(face, py - 0.036, 0.125, {
              dx: face === 'front' ? -0.17 : 0.014,
              dz: face === 'right' ? -0.17 : 0.014,
              h: 0.072,
              rz: face === 'front' ? -0.26 : 0,
              rx: face === 'right' ? 0.26 : 0,
            })
          } else if (tIdx === 2 && (face === 'left' || face === 'back')) {
            addHorizontalWallPlank(face, py - 0.022, 0.31, {
              dx: face === 'back' ? -0.07 : 0,
              dz: face === 'left' ? -0.07 : 0,
              rz: face === 'back' ? 0.14 : 0,
              rx: face === 'left' ? -0.14 : 0,
            })
          } else if (tIdx === 1 && face === 'front') {
            addHorizontalWallPlank(face, py - 0.01, 0.36, { dx: -0.04, dz: 0.018, rz: -0.11 })
          } else {
            addHorizontalWallPlank(face, py, plankSpan)
          }
        }
      }
    }

    // 4. Outer perimeter battens & diagonal cross-braces (cleanly outside ±0.256 -> ±0.278m, zero z-fighting)
    const battenOffset = 0.267
    const battenT = 0.021
    const battenH = 0.048
    const battenSpan = 0.542

    // Bottom perimeter battens (present on all presets)
    parts.push(createBoxPart(battenSpan, battenH, battenT, { y: 0.034, z: battenOffset }))
    parts.push(createBoxPart(battenSpan, battenH, battenT, { y: 0.034, z: -battenOffset }))
    parts.push(createBoxPart(battenT, battenH, battenSpan, { x: battenOffset, y: 0.034 }))
    parts.push(createBoxPart(battenT, battenH, battenSpan, { x: -battenOffset, y: 0.034 }))

    // Top perimeter battens (omitted or buckled on collapsed/broken presets)
    if (damagePreset !== 'severely_broken') {
      if (damagePreset === 'partially_collapsed') {
        parts.push(createBoxPart(battenSpan, battenH, battenT, { y: 0.526, z: -battenOffset }))
        parts.push(createBoxPart(battenT, battenH, 0.4, { x: -battenOffset, y: 0.506, z: -0.06, rx: -0.1 }))
        parts.push(createBoxPart(0.28, battenH * 0.85, battenT, { x: -0.12, y: 0.455, z: battenOffset, rz: -0.18 }))
      } else if (damagePreset === 'crushed_corner_frame') {
        parts.push(createBoxPart(battenSpan, battenH, battenT, { y: 0.526, z: -battenOffset }))
        parts.push(createBoxPart(battenT, battenH, battenSpan, { x: -battenOffset, y: 0.526 }))
        parts.push(createBoxPart(battenSpan * 0.96, battenH, battenT, { y: 0.486, z: battenOffset - 0.006, rz: -0.15 }))
        parts.push(createBoxPart(battenT, battenH, battenSpan * 0.96, { x: battenOffset - 0.006, y: 0.486, rx: 0.15 }))
      } else {
        const topSpread = damagePreset === 'split_separated_boards' ? 0.012 : 0
        parts.push(createBoxPart(battenSpan, battenH, battenT, { y: 0.528, z: battenOffset + topSpread }))
        parts.push(createBoxPart(battenSpan, battenH, battenT, { y: 0.528, z: -battenOffset }))
        parts.push(createBoxPart(battenT, battenH, battenSpan, { x: battenOffset + topSpread, y: 0.528 }))
        parts.push(createBoxPart(battenT, battenH, battenSpan, { x: -battenOffset, y: 0.528 }))
      }
    }

    // Diagonal structural cross-braces
    const braceOff = 0.264
    if (damagePreset === 'intact_industrial' || damagePreset === 'cracked_panels') {
      parts.push(createBoxPart(0.04, 0.6, 0.018, { y: 0.28, z: braceOff, rz: 0.78 }))
      parts.push(createBoxPart(0.04, 0.6, 0.018, { y: 0.28, z: -braceOff, rz: -0.78 }))
      parts.push(createBoxPart(0.018, 0.6, 0.04, { x: braceOff, y: 0.28, rx: 0.78 }))
      parts.push(createBoxPart(0.018, 0.6, 0.04, { x: -braceOff, y: 0.28, rx: -0.78 }))
    } else if (damagePreset === 'worn_weathered') {
      parts.push(createBoxPart(0.04, 0.6, 0.018, { y: 0.28, z: -braceOff, rz: -0.78 }))
      parts.push(createBoxPart(0.018, 0.6, 0.04, { x: braceOff, y: 0.28, rx: 0.78 }))
      parts.push(createBoxPart(0.018, 0.6, 0.04, { x: -braceOff, y: 0.28, rx: -0.78 }))
    } else if (damagePreset === 'broken_missing_planks' || damagePreset === 'split_separated_boards') {
      parts.push(createBoxPart(0.04, 0.6, 0.018, { y: 0.28, z: -braceOff, rz: -0.78 }))
      parts.push(createBoxPart(0.018, 0.6, 0.04, { x: -braceOff, y: 0.28, rx: -0.78 }))
      // Snapped lower half of front diagonal brace
      parts.push(createBoxPart(0.038, 0.26, 0.018, { x: -0.12, y: 0.15, z: braceOff + 0.008, rz: 0.78 }))
    } else if (damagePreset === 'crushed_corner_frame') {
      parts.push(createBoxPart(0.04, 0.6, 0.018, { y: 0.28, z: -braceOff, rz: -0.78 }))
      parts.push(createBoxPart(0.018, 0.6, 0.04, { x: -braceOff, y: 0.28, rx: -0.78 }))
      parts.push(createBoxPart(0.038, 0.34, 0.018, { x: -0.09, y: 0.18, z: braceOff, rz: 0.68 }))
    } else if (damagePreset === 'partially_collapsed') {
      parts.push(createBoxPart(0.04, 0.56, 0.018, { y: 0.27, z: -braceOff, rz: -0.78 }))
      parts.push(createBoxPart(0.018, 0.36, 0.04, { x: -braceOff, y: 0.2, z: -0.08, rx: -0.74 }))
    } else if (damagePreset === 'severely_broken') {
      parts.push(createBoxPart(0.04, 0.3, 0.018, { x: -0.11, y: 0.16, z: -braceOff, rz: -0.78 }))
    }

    const merged = mergePartGeometries(parts)
    const stainBoost =
      damagePreset === 'worn_weathered' ||
      damagePreset === 'partially_collapsed' ||
      damagePreset === 'severely_broken'
        ? 0.45
        : 0.15
    return applyCrateWoodVertexColors(merged, finishPreset, { stainBoost })
  })
}

function getPooledCrateBracketsGeometry(damagePreset = 'intact_industrial') {
  const bucket =
    damagePreset === 'crushed_corner_frame'
      ? 'crushed'
      : damagePreset === 'partially_collapsed'
        ? 'collapsed'
        : damagePreset === 'severely_broken'
          ? 'severely_broken'
          : 'standard'
  const key = `wooden_crate:brackets:${bucket}`
  return getPooledPropGeometry(key, () => {
    const parts = []
    // Bottom steel corner straps (all crates)
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        parts.push(createBoxPart(0.068, 0.036, 0.068, { x: sx * 0.245, y: 0.034, z: sz * 0.245 }))
      }
    }
    // Top steel corner reinforcement straps (state-aware)
    if (bucket === 'standard') {
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          parts.push(createBoxPart(0.068, 0.042, 0.068, { x: sx * 0.245, y: 0.528, z: sz * 0.245 }))
        }
      }
    } else if (bucket === 'crushed') {
      parts.push(createBoxPart(0.068, 0.042, 0.068, { x: -0.245, y: 0.528, z: -0.245 }))
      parts.push(createBoxPart(0.068, 0.042, 0.068, { x: 0.245, y: 0.528, z: -0.245 }))
      parts.push(createBoxPart(0.068, 0.042, 0.068, { x: -0.245, y: 0.528, z: 0.245 }))
      // Bent lower strap on crushed FR corner
      parts.push(createBoxPart(0.064, 0.04, 0.064, { x: 0.23, y: 0.445, z: 0.232, rx: 0.14, rz: 0.16 }))
    } else if (bucket === 'collapsed') {
      parts.push(createBoxPart(0.068, 0.042, 0.068, { x: -0.245, y: 0.526, z: -0.245 }))
      parts.push(createBoxPart(0.068, 0.042, 0.068, { x: 0.245, y: 0.526, z: -0.245 }))
    }
    return mergePartGeometries(parts)
  })
}

function getPooledCrateLidGeometry(lidVariant = 'intact', finishPreset = 'damp_stained_timber') {
  const key = `wooden_crate:lid:${lidVariant}:${finishPreset}`
  return getPooledPropGeometry(key, () => {
    const parts = []
    if (lidVariant === 'broken_split') {
      // Two split, unevenly tilted lid board sections exposing dark interior seam
      parts.push(createBoxPart(0.24, 0.024, 0.5, { x: -0.135, y: 0.54, z: 0.01, rz: 0.16, ry: -0.05 }))
      parts.push(createBoxPart(0.21, 0.024, 0.44, { x: 0.125, y: 0.498, z: -0.02, rz: -0.24, rx: 0.08 }))
      // Cross cleat on intact half + splinter edge
      parts.push(createBoxPart(0.24, 0.02, 0.06, { x: -0.135, y: 0.562, z: -0.14, rz: 0.16 }))
      parts.push(createBoxPart(0.08, 0.014, 0.045, { x: -0.01, y: 0.532, z: 0.1, rz: -0.22, ry: 0.3 }))
    } else if (lidVariant === 'detached') {
      // Complete 4-plank lid with underside cleats centered at y = 0..0.046 for independent grounding
      for (let i = 0; i < 4; i += 1) {
        const lz = -0.189 + i * 0.126
        parts.push(createBoxPart(0.516, 0.024, 0.118, { y: 0.034, z: lz }))
      }
      parts.push(createBoxPart(0.058, 0.022, 0.45, { x: -0.165, y: 0.011 }))
      parts.push(createBoxPart(0.058, 0.022, 0.45, { x: 0.165, y: 0.011 }))
    } else {
      // Standard 4-plank lid fitting cleanly onto upper frame (y = 0.526..0.560)
      for (let i = 0; i < 4; i += 1) {
        const lz = -0.189 + i * 0.126
        parts.push(createBoxPart(0.516, 0.024, 0.118, { y: 0.542, z: lz }))
      }
      // Top reinforcing cleats
      parts.push(createBoxPart(0.49, 0.018, 0.068, { y: 0.556, z: 0.155 }))
      parts.push(createBoxPart(0.49, 0.018, 0.068, { y: 0.556, z: -0.155 }))
    }
    const merged = mergePartGeometries(parts)
    return applyCrateWoodVertexColors(merged, finishPreset, { isDetachedOrLid: true })
  })
}

function getPooledCrateDetachedPlankGeometry(variant = 0, finishPreset = 'damp_stained_timber') {
  const vIdx = variant % 2
  const key = `wooden_crate:detached_plank:${vIdx}:${finishPreset}`
  return getPooledPropGeometry(key, () => {
    const parts =
      vIdx === 0
        ? [
            createBoxPart(0.42, 0.024, 0.105, { y: 0.012 }),
            createBoxPart(0.09, 0.016, 0.052, { x: 0.215, y: 0.008, z: 0.016, ry: 0.22 }),
          ]
        : [
            createBoxPart(0.36, 0.024, 0.096, { y: 0.012 }),
            createBoxPart(0.11, 0.018, 0.044, { x: -0.19, y: 0.009, z: -0.015, ry: -0.18 }),
          ]
    const merged = mergePartGeometries(parts)
    return applyCrateWoodVertexColors(merged, finishPreset, {
      isDetachedOrLid: true,
      isSplinterPiece: true,
    })
  })
}

function getPooledCrateSplinterClusterGeometry(finishPreset = 'damp_stained_timber') {
  const key = `wooden_crate:splinters:${finishPreset}`
  return getPooledPropGeometry(key, () => {
    const parts = [
      createBoxPart(0.18, 0.012, 0.028, { x: -0.04, y: 0.006, z: 0.02, ry: 0.35 }),
      createBoxPart(0.15, 0.01, 0.022, { x: 0.05, y: 0.005, z: -0.03, ry: -0.62 }),
      createBoxPart(0.11, 0.012, 0.024, { x: 0.01, y: 0.013, z: 0.01, ry: 1.12, rz: 0.12 }),
      createBoxPart(0.12, 0.01, 0.02, { x: -0.06, y: 0.005, z: -0.05, ry: 0.85 }),
    ]
    const merged = mergePartGeometries(parts)
    merged.computeBoundingBox()
    if (merged.boundingBox && merged.boundingBox.min.y !== 0) {
      merged.translate(0, -merged.boundingBox.min.y, 0)
    }
    return applyCrateWoodVertexColors(merged, finishPreset, {
      isDetachedOrLid: true,
      isSplinterPiece: true,
    })
  })
}

function getPooledCrateCargoParts(
  contentTheme = 'mixed_abandoned',
  contentDensity = 'partially_filled',
  isOverturned = false,
  activePose = 'wall_backed',
  damagePreset = 'intact_industrial',
  lidState = 'fully_open_missing'
) {
  if (contentDensity === 'empty') return []
  // Upside-down open crates dump their cargo to floor spills rather than holding items in mid-air
  if (activePose === 'upside_down') return []
  // Clamp overflowing height if lid is seated or crate is severely broken
  const isSeverelyLow = damagePreset === 'severely_broken'
  const hasSeatedLid =
    lidState === 'sealed_closed' ||
    lidState === 'slightly_open_ajar' ||
    lidState === 'broken_split_lid'
  const effectiveDensity =
    isOverturned
      ? 'wedged_side'
      : isSeverelyLow && (contentDensity === 'overflowing' || contentDensity === 'heavily_filled')
        ? 'partially_filled'
        : hasSeatedLid && contentDensity === 'overflowing'
          ? 'heavily_filled'
          : contentDensity

  const identity = new THREE.Matrix4()
  const keyBase = `wooden_crate:cargo:${contentTheme}:${effectiveDensity}`
  const parts = []

  if (effectiveDensity === 'wedged_side') {
    // Physically wedged items resting against the inner floor & lower side wall of a side-lying crate
    const geoA = getPooledPropGeometry(`${keyBase}:a`, () => {
      if (contentTheme === 'cables_maintenance') {
        return mergePartGeometries([
          createTorusPart(0.1, 0.026, 6, 12, { x: 0.06, y: 0.14, z: -0.06, rx: Math.PI * 0.5, rz: 0.25 }),
          createCylPart(0.055, 0.055, 0.16, 8, { x: -0.08, y: 0.13, z: 0.08, rz: Math.PI * 0.5 }),
        ])
      }
      if (contentTheme === 'archive_materials') {
        return mergePartGeometries([
          createBoxPart(0.18, 0.14, 0.24, { x: 0.05, y: 0.12, z: -0.04, ry: 0.18 }),
          createBoxPart(0.15, 0.09, 0.2, { x: -0.06, y: 0.11, z: 0.07, rz: 0.24 }),
        ])
      }
      return mergePartGeometries([
        createBoxPart(0.18, 0.14, 0.22, { x: 0.06, y: 0.12, z: -0.05, ry: 0.12 }),
        createCylPart(0.048, 0.048, 0.24, 8, { x: -0.06, y: 0.11, z: 0.08, rx: Math.PI * 0.5 }),
      ])
    })
    parts.push({
      name: 'crate-cargo-wedged',
      geometry: geoA,
      materialKey:
        contentTheme === 'cables_maintenance'
          ? 'cableBlack'
          : contentTheme === 'archive_materials'
            ? 'paperWhite'
            : 'darkSteel',
      castShadow: false,
      localMatrix: identity,
    })
    return parts
  }

  const isHeavy = effectiveDensity === 'heavily_filled' || effectiveDensity === 'overflowing'
  const isOverflow = effectiveDensity === 'overflowing'

  if (contentTheme === 'tools_parts') {
    const primaryGeo = getPooledPropGeometry(`${keyBase}:primary`, () => {
      const p = [
        createBoxPart(0.24, 0.14, 0.16, { x: -0.07, y: 0.114, z: -0.06, ry: 0.14 }),
        createBoxPart(0.16, 0.12, 0.22, { x: 0.1, y: 0.104, z: 0.05, ry: -0.18 }),
      ]
      if (isHeavy) {
        p.push(createBoxPart(0.28, 0.14, 0.17, { x: 0.02, y: 0.26, z: -0.04, ry: -0.22 }))
        p.push(createCylPart(0.026, 0.026, 0.34, 7, { x: -0.12, y: 0.28, z: 0.09, rx: 0.38, rz: -0.22 }))
      }
      if (isOverflow) {
        // Protruding wrench/bar & upper parts caddy rising cleanly past top rim
        p.push(createBoxPart(0.24, 0.12, 0.15, { x: -0.04, y: 0.45, z: 0.04, ry: 0.32, rz: 0.14 }))
        p.push(createBoxPart(0.032, 0.32, 0.016, { x: 0.11, y: 0.46, z: -0.06, rx: -0.24, rz: -0.35 }))
      }
      return mergePartGeometries(p)
    })
    const accentGeo = getPooledPropGeometry(`${keyBase}:accent`, () => {
      const p = [
        createBoxPart(0.18, 0.09, 0.13, { x: -0.08, y: 0.23, z: 0.08, ry: 0.28 }),
      ]
      if (isHeavy) {
        p.push(createBoxPart(0.2, 0.1, 0.14, { x: 0.07, y: 0.38, z: 0.04, ry: -0.14 }))
      }
      if (isOverflow) {
        p.push(createBoxPart(0.19, 0.1, 0.13, { x: 0.05, y: 0.51, z: -0.03, ry: -0.38, rx: 0.12 }))
      }
      return mergePartGeometries(p)
    })
    parts.push(
      { name: 'crate-cargo-primary', geometry: primaryGeo, materialKey: 'darkSteel', castShadow: false, localMatrix: identity },
      { name: 'crate-cargo-accent', geometry: accentGeo, materialKey: 'warningYellow', castShadow: false, localMatrix: identity }
    )
  } else if (contentTheme === 'metal_components') {
    const primaryGeo = getPooledPropGeometry(`${keyBase}:primary`, () => {
      const p = [
        createCylPart(0.075, 0.075, 0.24, 9, { x: -0.08, y: 0.164, z: -0.06, rz: 0.12 }),
        createBoxPart(0.2, 0.13, 0.18, { x: 0.08, y: 0.11, z: 0.06, ry: -0.25 }),
      ]
      if (isHeavy) {
        p.push(createCylPart(0.065, 0.065, 0.3, 8, { x: 0.04, y: 0.27, z: -0.05, rx: Math.PI * 0.5, ry: 0.35 }))
        p.push(createBoxPart(0.24, 0.11, 0.18, { x: -0.05, y: 0.35, z: 0.04, ry: 0.2 }))
      }
      if (isOverflow) {
        p.push(createCylPart(0.052, 0.052, 0.34, 8, { x: 0.08, y: 0.47, z: 0.02, rx: 0.35, rz: -0.45 }))
      }
      return mergePartGeometries(p)
    })
    const accentGeo = getPooledPropGeometry(`${keyBase}:accent`, () => {
      const p = [
        createCylPart(0.095, 0.095, 0.026, 9, { x: -0.08, y: 0.28, z: -0.06 }),
        createBoxPart(0.16, 0.036, 0.16, { x: 0.09, y: 0.19, z: 0.06, ry: 0.4 }),
      ]
      if (isHeavy) {
        p.push(createCylPart(0.08, 0.08, 0.028, 8, { x: -0.05, y: 0.42, z: 0.04, rz: 0.18 }))
      }
      if (isOverflow) {
        p.push(createBoxPart(0.22, 0.08, 0.16, { x: -0.06, y: 0.51, z: -0.04, ry: 0.32, rz: 0.15 }))
      }
      return mergePartGeometries(p)
    })
    parts.push(
      { name: 'crate-cargo-primary', geometry: primaryGeo, materialKey: 'darkSteel', castShadow: false, localMatrix: identity },
      { name: 'crate-cargo-accent', geometry: accentGeo, materialKey: 'rustyMetal', castShadow: false, localMatrix: identity }
    )
  } else if (contentTheme === 'cables_maintenance') {
    const primaryGeo = getPooledPropGeometry(`${keyBase}:primary`, () => {
      const p = [
        createTorusPart(0.125, 0.032, 7, 14, { x: -0.04, y: 0.076, z: 0.03, rx: Math.PI * 0.5 }),
        createTorusPart(0.115, 0.03, 7, 14, { x: 0.03, y: 0.14, z: -0.04, rx: Math.PI * 0.5, ry: 0.3 }),
      ]
      if (isHeavy) {
        p.push(createTorusPart(0.12, 0.032, 7, 14, { x: -0.03, y: 0.28, z: 0.02, rx: Math.PI * 0.5 + 0.18 }))
        p.push(createTorusPart(0.11, 0.028, 7, 14, { x: 0.05, y: 0.36, z: -0.03, rx: Math.PI * 0.5 - 0.14 }))
      }
      if (isOverflow) {
        p.push(createTorusPart(0.125, 0.03, 7, 14, { x: 0.02, y: 0.49, z: 0.03, rx: Math.PI * 0.5 + 0.28, rz: 0.22 }))
      }
      return mergePartGeometries(p)
    })
    const accentGeo = getPooledPropGeometry(`${keyBase}:accent`, () => {
      const p = [
        createCylPart(0.068, 0.068, 0.18, 8, { x: 0.11, y: 0.134, z: 0.09 }),
      ]
      if (isHeavy) {
        p.push(createCylPart(0.062, 0.062, 0.17, 8, { x: -0.1, y: 0.24, z: -0.09, rz: 0.12 }))
      }
      if (isOverflow) {
        p.push(createCylPart(0.058, 0.058, 0.16, 8, { x: -0.08, y: 0.48, z: -0.05, rx: 0.22, rz: -0.25 }))
      }
      return mergePartGeometries(p)
    })
    parts.push(
      { name: 'crate-cargo-primary', geometry: primaryGeo, materialKey: 'cableBlack', castShadow: false, localMatrix: identity },
      { name: 'crate-cargo-accent', geometry: accentGeo, materialKey: 'warningYellow', castShadow: false, localMatrix: identity }
    )
  } else if (contentTheme === 'archive_materials') {
    const primaryGeo = getPooledPropGeometry(`${keyBase}:primary`, () => {
      const p = [
        createBoxPart(0.24, 0.15, 0.18, { x: -0.06, y: 0.12, z: -0.05, ry: 0.08 }),
        createBoxPart(0.22, 0.14, 0.18, { x: 0.06, y: 0.114, z: 0.08, ry: -0.16 }),
      ]
      if (isHeavy) {
        p.push(createBoxPart(0.25, 0.14, 0.2, { x: 0.02, y: 0.27, z: -0.03, ry: 0.18 }))
        p.push(createBoxPart(0.22, 0.12, 0.18, { x: -0.04, y: 0.39, z: 0.04, ry: -0.22 }))
      }
      if (isOverflow) {
        p.push(createBoxPart(0.23, 0.11, 0.18, { x: 0.03, y: 0.505, z: 0.02, ry: 0.34, rz: -0.16 }))
      }
      return mergePartGeometries(p)
    })
    const accentGeo = getPooledPropGeometry(`${keyBase}:accent`, () => {
      const p = [
        createBoxPart(0.18, 0.04, 0.24, { x: 0.06, y: 0.21, z: 0.04, ry: 0.24 }),
      ]
      if (isHeavy) {
        p.push(createBoxPart(0.19, 0.048, 0.22, { x: -0.05, y: 0.35, z: -0.04, ry: -0.12 }))
      }
      if (isOverflow) {
        p.push(createBoxPart(0.18, 0.042, 0.22, { x: -0.05, y: 0.54, z: -0.02, ry: -0.35, rx: 0.14 }))
      }
      return mergePartGeometries(p)
    })
    parts.push(
      { name: 'crate-cargo-primary', geometry: primaryGeo, materialKey: 'cabinetGreen', castShadow: false, localMatrix: identity },
      { name: 'crate-cargo-accent', geometry: accentGeo, materialKey: 'paperWhite', castShadow: false, localMatrix: identity }
    )
  } else {
    // mixed_abandoned
    const primaryGeo = getPooledPropGeometry(`${keyBase}:primary`, () => {
      const p = [
        createBoxPart(0.22, 0.16, 0.19, { x: -0.07, y: 0.124, z: -0.05, ry: 0.15 }),
        createCylPart(0.065, 0.065, 0.18, 8, { x: 0.1, y: 0.134, z: 0.08 }),
      ]
      if (isHeavy) {
        p.push(createBoxPart(0.24, 0.14, 0.18, { x: 0.04, y: 0.28, z: -0.03, ry: -0.2 }))
        p.push(createTorusPart(0.1, 0.026, 6, 12, { x: -0.05, y: 0.37, z: 0.04, rx: Math.PI * 0.5 + 0.12 }))
      }
      if (isOverflow) {
        p.push(createBoxPart(0.22, 0.12, 0.16, { x: -0.03, y: 0.49, z: 0.02, ry: 0.3, rz: 0.18 }))
      }
      return mergePartGeometries(p)
    })
    const accentGeo = getPooledPropGeometry(`${keyBase}:accent`, () => {
      const p = [
        createBoxPart(0.17, 0.05, 0.22, { x: 0.06, y: 0.24, z: -0.06, ry: 0.32 }),
      ]
      if (isHeavy) {
        p.push(createBoxPart(0.18, 0.045, 0.21, { x: -0.04, y: 0.41, z: -0.04, ry: -0.25 }))
      }
      if (isOverflow) {
        p.push(createBoxPart(0.17, 0.04, 0.21, { x: 0.05, y: 0.54, z: -0.03, ry: -0.4, rx: 0.15 }))
      }
      return mergePartGeometries(p)
    })
    parts.push(
      { name: 'crate-cargo-primary', geometry: primaryGeo, materialKey: 'darkSteel', castShadow: false, localMatrix: identity },
      { name: 'crate-cargo-accent', geometry: accentGeo, materialKey: 'paperWhite', castShadow: false, localMatrix: identity }
    )
  }

  return parts
}

function getPooledCrateSpillParts(
  spillArrangement = 'none',
  contentTheme = 'mixed_abandoned',
  finishPreset = 'damp_stained_timber'
) {
  if (!spillArrangement || spillArrangement === 'none') return []
  const identity = new THREE.Matrix4()
  const keyBase = `wooden_crate:spill:${spillArrangement}`

  const groundGeometry = (geo) => {
    geo.computeBoundingBox()
    if (geo.boundingBox && geo.boundingBox.min.y !== 0) {
      geo.translate(0, -geo.boundingBox.min.y, 0)
    }
    return geo
  }

  if (spillArrangement === 'upper_drop_scatter') {
    const geoA = getPooledPropGeometry(`${keyBase}:a`, () =>
      groundGeometry(
        mergePartGeometries([
          createBoxPart(0.16, 0.08, 0.12, { x: -0.05, y: 0.04, z: 0.02, ry: 0.42 }),
          createCylPart(0.032, 0.032, 0.15, 7, { x: 0.09, y: 0.032, z: -0.03, rx: Math.PI * 0.5, ry: -0.35 }),
        ])
      )
    )
    const geoB = getPooledPropGeometry(`${keyBase}:b`, () =>
      groundGeometry(
        mergePartGeometries([
          createBoxPart(0.14, 0.018, 0.18, { x: 0.05, y: 0.009, z: 0.06, ry: -0.28 }),
        ])
      )
    )
    return [
      {
        name: 'crate-spill-primary',
        geometry: geoA,
        materialKey: contentTheme === 'cables_maintenance' ? 'cableBlack' : 'darkSteel',
        castShadow: false,
        localMatrix: identity,
      },
      {
        name: 'crate-spill-accent',
        geometry: geoB,
        materialKey: contentTheme === 'archive_materials' ? 'paperWhite' : 'warningYellow',
        castShadow: false,
        localMatrix: identity,
      },
    ]
  }

  if (spillArrangement === 'floor_boxes_equipment') {
    const geoA = getPooledPropGeometry(`${keyBase}:a`, () =>
      groundGeometry(
        mergePartGeometries([
          createBoxPart(0.22, 0.13, 0.16, { x: -0.05, y: 0.065, z: -0.02, ry: 0.24 }),
          createBoxPart(0.15, 0.09, 0.13, { x: 0.11, y: 0.045, z: 0.05, ry: -0.45 }),
        ])
      )
    )
    const geoB = getPooledPropGeometry(`${keyBase}:b`, () =>
      groundGeometry(
        mergePartGeometries([
          createCylPart(0.046, 0.046, 0.12, 8, { x: 0.06, y: 0.06, z: -0.08 }),
        ])
      )
    )
    return [
      {
        name: 'crate-spill-primary',
        geometry: geoA,
        materialKey: contentTheme === 'archive_materials' ? 'cabinetGreen' : 'darkSteel',
        castShadow: false,
        localMatrix: identity,
      },
      {
        name: 'crate-spill-accent',
        geometry: geoB,
        materialKey: 'rustyMetal',
        castShadow: false,
        localMatrix: identity,
      },
    ]
  }

  if (spillArrangement === 'scattered_tools_docs') {
    const geoA = getPooledPropGeometry(`${keyBase}:a`, () =>
      groundGeometry(
        mergePartGeometries([
          createBoxPart(0.24, 0.016, 0.028, { x: -0.05, y: 0.008, z: 0.05, ry: 0.52 }),
          createCylPart(0.014, 0.014, 0.2, 6, { x: 0.08, y: 0.014, z: -0.04, rx: Math.PI * 0.5, ry: -0.4 }),
          createBoxPart(0.11, 0.05, 0.08, { x: 0.09, y: 0.025, z: 0.05, ry: 0.22 }),
        ])
      )
    )
    const geoB = getPooledPropGeometry(`${keyBase}:b`, () =>
      groundGeometry(
        mergePartGeometries([
          [createCreasedPaperGeometry(0.19, 0.14, 0.004, 0.005), { x: -0.06, y: 0.002, z: -0.05, ry: 0.72 }],
          [createCreasedPaperGeometry(0.16, 0.12, 0.004, 0.004), { x: 0.02, y: 0.003, z: 0.01, ry: -0.35 }],
        ])
      )
    )
    return [
      { name: 'crate-spill-primary', geometry: geoA, materialKey: 'rustyMetal', castShadow: false, localMatrix: identity },
      { name: 'crate-spill-accent', geometry: geoB, materialKey: 'paperWhite', castShadow: false, localMatrix: identity },
    ]
  }

  if (spillArrangement === 'collapsed_pile_beside') {
    const geoWood = getPooledPropGeometry(`${keyBase}:wood:${finishPreset}`, () => {
      const g = groundGeometry(
        mergePartGeometries([
          createBoxPart(0.32, 0.022, 0.088, { x: -0.02, y: 0.011, z: -0.04, ry: 0.28 }),
          createBoxPart(0.26, 0.022, 0.076, { x: 0.04, y: 0.032, z: 0.04, ry: -0.46, rz: 0.08 }),
          createBoxPart(0.18, 0.016, 0.045, { x: -0.08, y: 0.008, z: 0.06, ry: 0.92 }),
        ])
      )
      return applyCrateWoodVertexColors(g, finishPreset, {
        isDetachedOrLid: true,
        isSplinterPiece: true,
      })
    })
    const geoCargo = getPooledPropGeometry(`${keyBase}:cargo`, () =>
      groundGeometry(
        mergePartGeometries([
          createBoxPart(0.16, 0.1, 0.13, { x: 0.08, y: 0.05, z: -0.05, ry: -0.32 }),
          createCylPart(0.038, 0.038, 0.14, 7, { x: -0.1, y: 0.038, z: -0.02, rx: Math.PI * 0.5, ry: 0.4 }),
        ])
      )
    )
    return [
      { name: 'crate-spill-wood', geometry: geoWood, materialKey: 'crateWood', castShadow: false, localMatrix: identity },
      { name: 'crate-spill-cargo', geometry: geoCargo, materialKey: 'darkSteel', castShadow: false, localMatrix: identity },
    ]
  }

  // dense_overflow_spill
  const geoA = getPooledPropGeometry(`${keyBase}:a`, () =>
    groundGeometry(
      mergePartGeometries([
        createBoxPart(0.21, 0.12, 0.15, { x: -0.07, y: 0.06, z: -0.03, ry: 0.22 }),
        createTorusPart(0.085, 0.024, 6, 12, { x: 0.1, y: 0.024, z: 0.05, rx: Math.PI * 0.5 }),
        createCylPart(0.045, 0.045, 0.16, 8, { x: 0.09, y: 0.045, z: -0.06, rx: Math.PI * 0.5, ry: 0.55 }),
      ])
    )
  )
  const geoB = getPooledPropGeometry(`${keyBase}:b`, () =>
    groundGeometry(
      mergePartGeometries([
        createBoxPart(0.15, 0.08, 0.12, { x: 0.01, y: 0.04, z: 0.07, ry: -0.38 }),
        [createCreasedPaperGeometry(0.18, 0.13, 0.004, 0.005), { x: -0.11, y: 0.002, z: 0.07, ry: 0.55 }],
      ])
    )
  )
  return [
    {
      name: 'crate-spill-primary',
      geometry: geoA,
      materialKey: contentTheme === 'cables_maintenance' ? 'cableBlack' : 'darkSteel',
      castShadow: false,
      localMatrix: identity,
    },
    {
      name: 'crate-spill-accent',
      geometry: geoB,
      materialKey: contentTheme === 'archive_materials' ? 'paperWhite' : 'warningYellow',
      castShadow: false,
      localMatrix: identity,
    },
  ]
}

function resolveCratePoseRotationSpec(desc) {
  const poseFamily = desc?.poseFamily || (desc?.isOverturned ? 'overturned' : 'upright')
  const activePose =
    poseFamily === 'overturned'
      ? desc?.fallenPose || desc?.layoutMode || 'lying_on_side'
      : desc?.layoutMode || 'wall_backed'
  const turnSign = desc?.turnSign >= 0 ? 1 : -1

  if (poseFamily === 'leaning') {
    if (activePose === 'corner_wedged_tilt') {
      return { rx: -0.2, ry: 0, rz: turnSign * 0.16, centerXZ: true }
    }
    if (activePose === 'prop_supported_lean') {
      return { rx: -0.22, ry: 0, rz: 0, centerXZ: true }
    }
    return { rx: -0.24, ry: 0, rz: 0, centerXZ: true }
  }

  if (poseFamily === 'overturned') {
    if (activePose === 'upside_down') {
      return { rx: Math.PI, ry: 0, rz: 0, centerXZ: true }
    }
    if (activePose === 'overturned_collapsed') {
      return { rx: 0.09, ry: 0, rz: turnSign * 1.44, centerXZ: true }
    }
    // lying_on_side
    return { rx: 0, ry: 0, rz: turnSign * Math.PI * 0.5, centerXZ: true }
  }

  // Upright modes (yaw is applied via descriptor rotationYaw)
  return { rx: 0, ry: 0, rz: 0, centerXZ: false }
}

function getCratePoseTransformData(desc, hullParts, cacheKey) {
  const cached = cratePoseTransformCache.get(cacheKey)
  if (cached) return cached

  const rotSpec = resolveCratePoseRotationSpec(desc)
  const euler = new THREE.Euler(rotSpec.rx, rotSpec.ry, rotSpec.rz, 'YXZ')
  const rotMat = new THREE.Matrix4().makeRotationFromEuler(euler)
  const tmpMat = new THREE.Matrix4()
  const v = new THREE.Vector3()

  let minX = Infinity
  let maxX = -Infinity
  let minY = Infinity
  let maxY = -Infinity
  let minZ = Infinity
  let maxZ = -Infinity

  for (let i = 0; i < hullParts.length; i += 1) {
    const part = hullParts[i]
    tmpMat.multiplyMatrices(rotMat, part.localMatrix)
    const posAttr = part.geometry.attributes.position
    for (let k = 0; k < posAttr.count; k += 1) {
      v.fromBufferAttribute(posAttr, k).applyMatrix4(tmpMat)
      if (v.x < minX) minX = v.x
      if (v.x > maxX) maxX = v.x
      if (v.y < minY) minY = v.y
      if (v.y > maxY) maxY = v.y
      if (v.z < minZ) minZ = v.z
      if (v.z > maxZ) maxZ = v.z
    }
  }

  const shiftX = rotSpec.centerXZ && Number.isFinite(minX) ? -(minX + maxX) * 0.5 : 0
  const shiftY = Number.isFinite(minY) ? -minY : 0
  const shiftZ = rotSpec.centerXZ && Number.isFinite(minZ) ? -(minZ + maxZ) * 0.5 : 0

  const poseMat = new THREE.Matrix4().makeTranslation(shiftX, shiftY, shiftZ).multiply(rotMat)
  const result = {
    poseMat,
    bounds: {
      minX: minX + shiftX,
      maxX: maxX + shiftX,
      minY: 0,
      maxY: maxY + shiftY,
      minZ: minZ + shiftZ,
      maxZ: maxZ + shiftZ,
    },
  }
  cratePoseTransformCache.set(cacheKey, result)
  return result
}

function getCrateDetachedLidFitData(
  mode = 'floor_flat',
  sideSign = 1,
  finishPreset = 'damp_stained_timber'
) {
  const s = sideSign >= 0 ? 1 : -1
  const key = `lid:${mode}:${s}`
  const cached = crateDetachedPartPoseCache.get(key)
  if (cached) return cached

  const lidGeo = getPooledCrateLidGeometry('detached', finishPreset)
  const rotEuler =
    mode === 'leaning_crate'
      ? new THREE.Euler(0, 0, s * (Math.PI * 0.5 + 0.18), 'YXZ')
      : new THREE.Euler(0, 0, 0, 'YXZ')
  const rotMat = new THREE.Matrix4().makeRotationFromEuler(rotEuler)
  const posAttr = lidGeo.attributes.position
  const v = new THREE.Vector3()
  let minX = Infinity
  let maxX = -Infinity
  let minY = Infinity
  let maxY = -Infinity
  let minZ = Infinity
  let maxZ = -Infinity

  for (let k = 0; k < posAttr.count; k += 1) {
    v.fromBufferAttribute(posAttr, k).applyMatrix4(rotMat)
    if (v.x < minX) minX = v.x
    if (v.x > maxX) maxX = v.x
    if (v.y < minY) minY = v.y
    if (v.y > maxY) maxY = v.y
    if (v.z < minZ) minZ = v.z
    if (v.z > maxZ) maxZ = v.z
  }

  const shiftX = -(minX + maxX) * 0.5
  const shiftY = -minY
  const shiftZ = -(minZ + maxZ) * 0.5
  const localFitMat = new THREE.Matrix4().makeTranslation(shiftX, shiftY, shiftZ).multiply(rotMat)
  const result = {
    localFitMat,
    bounds: {
      minX: minX + shiftX,
      maxX: maxX + shiftX,
      minY: 0,
      maxY: maxY + shiftY,
      minZ: minZ + shiftZ,
      maxZ: maxZ + shiftZ,
    },
  }
  crateDetachedPartPoseCache.set(key, result)
  return result
}

function getWoodenCrateDescriptorParts(desc = null) {
  const poseFamily = desc?.poseFamily || (desc?.isOverturned ? 'overturned' : 'upright')
  const isOverturned = Boolean(desc?.isOverturned) || poseFamily === 'overturned'
  const activePose = isOverturned
    ? desc?.fallenPose || desc?.layoutMode || 'lying_on_side'
    : desc?.layoutMode || 'wall_backed'
  const damagePreset = desc?.damagePreset || 'intact_industrial'
  const lidState = desc?.lidState || 'sealed_closed'
  const contentDensity = desc?.contentDensity || 'empty'
  const contentTheme = desc?.contentTheme || 'mixed_abandoned'
  const spillArrangement = desc?.spillArrangement || 'none'
  const finishPreset = desc?.finishPreset || 'damp_stained_timber'
  const turnSign = desc?.turnSign >= 0 ? 1 : -1

  const identityMat = new THREE.Matrix4()
  const localCrateParts = []
  const hullParts = []

  // 1. Hollow modular wooden crate carcass (no solid opaque core cube)
  const carcassEntry = {
    name: 'crate-carcass',
    geometry: getPooledCrateCarcassGeometry(damagePreset, finishPreset),
    materialKey: 'crateWood',
    castShadow: true,
    localMatrix: identityMat,
  }
  localCrateParts.push(carcassEntry)
  hullParts.push(carcassEntry)

  // 2. Rusted steel corner reinforcement brackets
  const bracketsEntry = {
    name: 'crate-brackets',
    geometry: getPooledCrateBracketsGeometry(damagePreset),
    materialKey: 'rustyMetal',
    castShadow: false,
    localMatrix: identityMat,
  }
  localCrateParts.push(bracketsEntry)
  hullParts.push(bracketsEntry)

  // 3. Attached lid states (fully_open_missing & detached_lid_nearby leave top genuinely open)
  let lidKey = 'open'
  if (lidState === 'sealed_closed') {
    const lidEntry = {
      name: 'crate-lid',
      geometry: getPooledCrateLidGeometry('intact', finishPreset),
      materialKey: 'crateWood',
      castShadow: true,
      localMatrix: identityMat,
    }
    localCrateParts.push(lidEntry)
    hullParts.push(lidEntry)
    lidKey = 'sealed'
  } else if (lidState === 'slightly_open_ajar') {
    // Pried up along front edge around rear hinge (z = -0.25, y = 0.542)
    const lidMat = new THREE.Matrix4()
      .makeTranslation(0, 0.542, -0.25)
      .multiply(new THREE.Matrix4().makeRotationX(-0.14))
      .multiply(new THREE.Matrix4().makeTranslation(0, -0.542, 0.25))
    const lidEntry = {
      name: 'crate-lid',
      geometry: getPooledCrateLidGeometry('intact', finishPreset),
      materialKey: 'crateWood',
      castShadow: true,
      localMatrix: lidMat,
    }
    localCrateParts.push(lidEntry)
    hullParts.push(lidEntry)
    lidKey = 'ajar'
  } else if (lidState === 'partially_open_shifted') {
    // Shifted & angled sideways to expose hollow interior cavity and cargo
    const lidMat = new THREE.Matrix4().compose(
      new THREE.Vector3(0.062 * turnSign, 0.012, -0.028),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(0.02, 0.24 * turnSign, -0.02 * turnSign)),
      new THREE.Vector3(1, 1, 1)
    )
    const lidEntry = {
      name: 'crate-lid',
      geometry: getPooledCrateLidGeometry('intact', finishPreset),
      materialKey: 'crateWood',
      castShadow: true,
      localMatrix: lidMat,
    }
    localCrateParts.push(lidEntry)
    hullParts.push(lidEntry)
    lidKey = `shifted:${turnSign}`
  } else if (lidState === 'broken_split_lid') {
    let lidMat = identityMat
    if (damagePreset === 'severely_broken') {
      // Rest directly on the broken ~0.392m upper rim instead of floating above missing top tier
      lidMat = new THREE.Matrix4().makeTranslation(0, -0.152, 0)
    } else if (damagePreset === 'partially_collapsed') {
      // Drape broken lid from intact rear rim slightly downward toward collapsed front wall
      lidMat = new THREE.Matrix4()
        .makeTranslation(0, 0.525, -0.24)
        .multiply(new THREE.Matrix4().makeRotationX(0.11))
        .multiply(new THREE.Matrix4().makeTranslation(0, -0.54, 0.24))
    }
    const lidEntry = {
      name: 'crate-lid',
      geometry: getPooledCrateLidGeometry('broken_split', finishPreset),
      materialKey: 'crateWood',
      castShadow: true,
      localMatrix: lidMat,
    }
    localCrateParts.push(lidEntry)
    hullParts.push(lidEntry)
    lidKey = `broken_split:${damagePreset === 'severely_broken' ? 'sev' : damagePreset === 'partially_collapsed' ? 'col' : 'std'}`
  }

  // 4. Interior cargo inside hollow cavity (only rendered when visible through open lid or damaged walls)
  const interiorVisible =
    lidState !== 'sealed_closed' ||
    damagePreset === 'cracked_panels' ||
    damagePreset === 'broken_missing_planks' ||
    damagePreset === 'split_separated_boards' ||
    damagePreset === 'crushed_corner_frame' ||
    damagePreset === 'partially_collapsed' ||
    damagePreset === 'severely_broken'
  if (interiorVisible) {
    const cargoParts = getPooledCrateCargoParts(
      contentTheme,
      contentDensity,
      isOverturned,
      activePose,
      damagePreset,
      lidState
    )
    for (let i = 0; i < cargoParts.length; i += 1) {
      localCrateParts.push(cargoParts[i])
    }
  }

  // 5. Unified pose & floor-grounding transform M_pose
  const poseCacheKey = [poseFamily, activePose, damagePreset, turnSign, lidKey].join(':')
  const { poseMat } = getCratePoseTransformData(desc, hullParts, poseCacheKey)

  const parts = []
  for (let i = 0; i < localCrateParts.length; i += 1) {
    const lp = localCrateParts[i]
    parts.push({
      name: lp.name,
      geometry: lp.geometry,
      materialKey: lp.materialKey,
      castShadow: lp.castShadow,
      localMatrix: new THREE.Matrix4().multiplyMatrices(poseMat, lp.localMatrix),
    })
  }

  // 6. Detached lid grounded independently at world y = 0 (never tilted by M_pose)
  const detLid = desc?.detachedLidPlacement
  if (lidState === 'detached_lid_nearby' && detLid && Number.isFinite(detLid.lx) && Number.isFinite(detLid.lz)) {
    const fitData = getCrateDetachedLidFitData(
      detLid.mode || 'floor_flat',
      detLid.sideSign ?? 1,
      finishPreset
    )
    const detPlaceMat = new THREE.Matrix4().compose(
      new THREE.Vector3(detLid.lx, 0, detLid.lz),
      new THREE.Quaternion().setFromAxisAngle(_propUpAxis, detLid.yaw || 0),
      new THREE.Vector3(1, 1, 1)
    )
    parts.push({
      name: 'crate-detached-lid',
      geometry: getPooledCrateLidGeometry('detached', finishPreset),
      materialKey: 'crateWood',
      castShadow: true,
      localMatrix: new THREE.Matrix4().multiplyMatrices(detPlaceMat, fitData.localFitMat),
    })
  }

  // 7. Independently grounded detached planks (0..2)
  const detPlanks = desc?.detachedPlankPlacements
  if (Array.isArray(detPlanks) && detPlanks.length > 0) {
    for (let i = 0; i < detPlanks.length; i += 1) {
      const dp = detPlanks[i]
      if (!dp || !Number.isFinite(dp.lx) || !Number.isFinite(dp.lz)) continue
      const plankMat = new THREE.Matrix4().compose(
        new THREE.Vector3(dp.lx, 0, dp.lz),
        new THREE.Quaternion().setFromAxisAngle(_propUpAxis, dp.yaw || 0),
        new THREE.Vector3(1, 1, 1)
      )
      parts.push({
        name: `crate-detached-plank-${i}`,
        geometry: getPooledCrateDetachedPlankGeometry(dp.variant || 0, finishPreset),
        materialKey: 'crateWood',
        castShadow: false,
        localMatrix: plankMat,
      })
    }
  }

  // 8. Independently grounded splinter cluster
  const spl = desc?.splinterPlacement
  if (spl && Number.isFinite(spl.lx) && Number.isFinite(spl.lz)) {
    const splMat = new THREE.Matrix4().compose(
      new THREE.Vector3(spl.lx, 0, spl.lz),
      new THREE.Quaternion().setFromAxisAngle(_propUpAxis, spl.yaw || 0),
      new THREE.Vector3(1, 1, 1)
    )
    parts.push({
      name: 'crate-splinter-cluster',
      geometry: getPooledCrateSplinterClusterGeometry(finishPreset),
      materialKey: 'crateWood',
      castShadow: false,
      localMatrix: splMat,
    })
  }

  // 9. Independently grounded decorative floor spill cluster (zero gameplay collision)
  const sp = desc?.spillPlacement
  if (spillArrangement !== 'none' && sp && Number.isFinite(sp.lx) && Number.isFinite(sp.lz)) {
    const spillMat = new THREE.Matrix4().compose(
      new THREE.Vector3(sp.lx, 0, sp.lz),
      new THREE.Quaternion().setFromAxisAngle(_propUpAxis, sp.yaw || 0),
      new THREE.Vector3(1, 1, 1)
    )
    const spillParts = getPooledCrateSpillParts(spillArrangement, contentTheme, finishPreset)
    for (let i = 0; i < spillParts.length; i += 1) {
      const spPart = spillParts[i]
      parts.push({
        name: spPart.name,
        geometry: spPart.geometry,
        materialKey: spPart.materialKey,
        castShadow: false,
        localMatrix: new THREE.Matrix4().multiplyMatrices(spillMat, spPart.localMatrix),
      })
    }
  }

  return parts
}

function buildWoodenCrate(materials = getEnvironmentalPropMaterials(), desc = null) {
  const group = new THREE.Group()
  group.name = desc?.isOverturned ? 'prop-wooden-crate-overturned' : 'prop-wooden-crate'
  const parts = getWoodenCrateDescriptorParts(desc)
  for (let i = 0; i < parts.length; i += 1) {
    const part = parts[i]
    const mat = materials[part.materialKey] || materials.crateWood || materials.weatheredWood
    const mesh = makePropMesh(part.geometry, mat, part.name)
    mesh.castShadow = Boolean(part.castShadow)
    mesh.applyMatrix4(part.localMatrix)
    group.add(mesh)
  }
  return group
}

// ===========================================================================
// PROCEDURAL TOOLBOX GEOMETRY & POOLING (`toolbox`)
// ===========================================================================

const toolboxPoseTransformCache = new Map()
const toolboxDetachedPartPoseCache = new Map()

const TOOLBOX_FINISH_PALETTES = Object.freeze({
  faded_industrial_red: {
    baseR: 0.46,
    baseG: 0.145,
    baseB: 0.125,
    chipR: 0.25,
    chipG: 0.14,
    chipB: 0.115,
    edgeR: 0.56,
    edgeG: 0.21,
    edgeB: 0.175,
    cavityScale: 0.34,
    seed: 8101,
  },
  weathered_hazard_ochre: {
    baseR: 0.54,
    baseG: 0.39,
    baseB: 0.135,
    chipR: 0.29,
    chipG: 0.21,
    chipB: 0.12,
    edgeR: 0.64,
    edgeG: 0.48,
    edgeB: 0.19,
    cavityScale: 0.36,
    seed: 8209,
  },
  chipped_slate_blue: {
    baseR: 0.21,
    baseG: 0.285,
    baseB: 0.36,
    chipR: 0.15,
    chipG: 0.18,
    chipB: 0.21,
    edgeR: 0.29,
    edgeG: 0.37,
    edgeB: 0.45,
    cavityScale: 0.35,
    seed: 8317,
  },
  oxidized_olive: {
    baseR: 0.26,
    baseG: 0.305,
    baseB: 0.21,
    chipR: 0.175,
    chipG: 0.19,
    chipB: 0.14,
    edgeR: 0.34,
    edgeG: 0.39,
    edgeB: 0.275,
    cavityScale: 0.35,
    seed: 8423,
  },
  dark_shop_gunmetal: {
    baseR: 0.22,
    baseG: 0.23,
    baseB: 0.245,
    chipR: 0.14,
    chipG: 0.145,
    chipB: 0.155,
    edgeR: 0.31,
    edgeG: 0.32,
    edgeB: 0.34,
    cavityScale: 0.32,
    seed: 8539,
  },
})

function applyToolboxPaintVertexColors(
  geo,
  finishPreset = 'faded_industrial_red',
  damagePreset = 'intact_industrial',
  isLid = false
) {
  const pal =
    TOOLBOX_FINISH_PALETTES[finishPreset] || TOOLBOX_FINISH_PALETTES.faded_industrial_red
  const posAttr = geo.attributes.position
  const normAttr = geo.attributes.normal
  const count = posAttr.count
  const colors = new Float32Array(count * 3)

  const wearStrength =
    damagePreset === 'severely_damaged' || damagePreset === 'crushed_corner'
      ? 0.68
      : damagePreset === 'deep_impact_dent' ||
          damagePreset === 'warped_bent_lid' ||
          damagePreset === 'broken_latch_bent_handle'
        ? 0.52
        : damagePreset === 'dented_panels' || damagePreset === 'worn_scratched'
          ? 0.36
          : 0.18

  for (let i = 0; i < count; i += 1) {
    const x = posAttr.getX(i)
    const y = posAttr.getY(i)
    const z = posAttr.getZ(i)
    const nx = normAttr ? normAttr.getX(i) : 0
    const ny = normAttr ? normAttr.getY(i) : 1
    const nz = normAttr ? normAttr.getZ(i) : 0

    // Interior cavity faces (facing inward inside the hollow steel tray or underside of lid)
    const isInteriorCavity =
      !isLid &&
      Math.abs(x) < 0.198 &&
      Math.abs(z) < 0.108 &&
      y > 0.01 &&
      y < 0.136 &&
      (nx * x < -0.01 || nz * z < -0.01 || ny > 0.5)

    const n1 = Math.sin(x * 31.7 + y * 23.3 + z * 29.1 + pal.seed) * 0.5 + 0.5
    const n2 = Math.cos(x * 53.1 - y * 41.9 + z * 47.7 + pal.seed * 0.37) * 0.5 + 0.5
    const cornerDist = Math.max(Math.abs(x) / 0.215, Math.abs(z) / 0.125)
    const chipMask = Math.max(0, Math.min(1, (cornerDist - 0.72) * 2.4 + (n1 - 0.45) * wearStrength))
    const grimeBottom = isLid ? 0.94 : 0.76 + 0.24 * Math.min(1, Math.max(0, y / 0.12))

    let r = pal.baseR * (1 - chipMask * 0.55) + pal.chipR * (chipMask * 0.55)
    let g = pal.baseG * (1 - chipMask * 0.55) + pal.chipG * (chipMask * 0.55)
    let b = pal.baseB * (1 - chipMask * 0.55) + pal.chipB * (chipMask * 0.55)

    if (y > 0.132 && !isInteriorCavity) {
      const edgeHighlight = Math.max(0, (n2 - 0.5) * 0.22)
      r += (pal.edgeR - r) * edgeHighlight
      g += (pal.edgeG - g) * edgeHighlight
      b += (pal.edgeB - b) * edgeHighlight
    }

    const cavityFactor = isInteriorCavity ? pal.cavityScale : 1.0
    const grain = 0.92 + (n1 * 0.6 + n2 * 0.4) * 0.16
    const mult = grimeBottom * cavityFactor * grain

    colors[i * 3] = Math.max(0.03, Math.min(1, r * mult))
    colors[i * 3 + 1] = Math.max(0.03, Math.min(1, g * mult))
    colors[i * 3 + 2] = Math.max(0.03, Math.min(1, b * mult))
  }

  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3))
  return geo
}

function getPooledToolboxBodyGeometry(
  damagePreset = 'intact_industrial',
  finishPreset = 'faded_industrial_red'
) {
  const key = `toolbox:body:${damagePreset}:${finishPreset}`
  return getPooledPropGeometry(key, () => {
    const parts = []
    const isDented =
      damagePreset === 'dented_panels' ||
      damagePreset === 'deep_impact_dent' ||
      damagePreset === 'severely_damaged'
    const isCrushedCorner =
      damagePreset === 'crushed_corner' || damagePreset === 'severely_damaged'
    const isWarped =
      damagePreset === 'warped_bent_lid' ||
      damagePreset === 'broken_latch_bent_handle' ||
      damagePreset === 'severely_damaged'

    // 1. Bottom base sheet-metal plate + corner skid embossing (y = 0..0.014)
    parts.push(createBoxPart(0.424, 0.014, 0.244, { y: 0.007 }))

    // 2. Rear sheet-metal wall (z = -0.116, leaving hollow interior z in [-0.109, +0.109])
    parts.push(
      createBoxPart(0.424, 0.128, 0.014, {
        y: 0.078,
        z: -0.115,
        rx: isWarped ? -0.018 : 0,
      })
    )

    // 3. Front sheet-metal wall segmented for realistic impact dents (z = +0.115)
    if (damagePreset === 'deep_impact_dent' || damagePreset === 'severely_damaged') {
      // Left and right front wall segments + inward-caved middle impact section
      parts.push(createBoxPart(0.135, 0.126, 0.014, { x: -0.144, y: 0.077, z: 0.115 }))
      parts.push(
        createBoxPart(0.155, 0.122, 0.014, {
          x: 0.0,
          y: 0.075,
          z: 0.104,
          rx: -0.085,
          ry: 0.03,
        })
      )
      parts.push(
        createBoxPart(0.135, 0.124, 0.014, {
          x: 0.144,
          y: 0.076,
          z: isCrushedCorner ? 0.108 : 0.115,
          ry: isCrushedCorner ? -0.06 : 0,
        })
      )
    } else if (isDented) {
      parts.push(createBoxPart(0.21, 0.128, 0.014, { x: -0.106, y: 0.078, z: 0.115 }))
      parts.push(
        createBoxPart(0.214, 0.126, 0.014, {
          x: 0.105,
          y: 0.077,
          z: 0.111,
          rx: -0.04,
          ry: -0.025,
        })
      )
    } else {
      parts.push(createBoxPart(0.424, 0.128, 0.014, { y: 0.078, z: 0.115 }))
    }

    // 4. Left & right end panels (x = +/-0.205, leaving hollow interior x in [-0.198, +0.198])
    parts.push(
      createBoxPart(0.014, 0.128, 0.216, {
        x: -0.205,
        y: 0.078,
        z: 0,
        rz: isDented ? 0.03 : 0,
      })
    )
    parts.push(
      createBoxPart(0.014, 0.124, 0.216, {
        x: isCrushedCorner ? 0.198 : 0.205,
        y: isCrushedCorner ? 0.074 : 0.078,
        z: 0,
        rz: isCrushedCorner ? -0.095 : 0,
        ry: isCrushedCorner ? -0.05 : 0,
      })
    )

    // 5. Folded/rolled upper perimeter rim around the hollow cavity opening (y = 0.136..0.147)
    // Four perimeter rim bars keep the central opening (0.386m x 0.206m) 100% open & hollow!
    parts.push(createBoxPart(0.436, 0.011, 0.018, { y: 0.1415, z: -0.116 }))
    parts.push(
      createBoxPart(0.436, 0.011, 0.018, {
        y: isCrushedCorner ? 0.138 : 0.1415,
        z: damagePreset === 'deep_impact_dent' ? 0.111 : 0.116,
        rz: isCrushedCorner ? -0.035 : 0,
      })
    )
    parts.push(createBoxPart(0.018, 0.011, 0.214, { x: -0.209, y: 0.1415, z: 0 }))
    parts.push(
      createBoxPart(0.018, 0.011, 0.214, {
        x: isCrushedCorner ? 0.202 : 0.209,
        y: isCrushedCorner ? 0.137 : 0.1415,
        z: 0,
        rx: isCrushedCorner ? 0.04 : 0,
      })
    )

    // 6. Embossed horizontal reinforcement ribs on front and rear walls
    parts.push(createBoxPart(0.36, 0.012, 0.006, { y: 0.068, z: -0.123 }))
    if (damagePreset !== 'deep_impact_dent' && damagePreset !== 'severely_damaged') {
      parts.push(createBoxPart(0.36, 0.012, 0.006, { y: 0.068, z: 0.123 }))
    }

    const merged = mergePartGeometries(parts)
    merged.computeBoundingBox()
    if (merged.boundingBox && merged.boundingBox.min.y !== 0) {
      merged.translate(0, -merged.boundingBox.min.y, 0)
    }
    return applyToolboxPaintVertexColors(merged, finishPreset, damagePreset, false)
  })
}

function getPooledToolboxDividerTrayGeometry(damagePreset = 'intact_industrial') {
  const isTilted =
    damagePreset === 'crushed_corner' ||
    damagePreset === 'deep_impact_dent' ||
    damagePreset === 'severely_damaged'
  const key = `toolbox:divider_tray:${isTilted ? 'tilted' : 'level'}`
  return getPooledPropGeometry(key, () => {
    const tiltRz = isTilted ? -0.055 : 0
    // Upper cantilevered half-depth organizer shelf sitting inside rear half of hollow cavity (y ~ 0.088..0.122, z in [-0.102, -0.008])
    const parts = [
      // Tray floor plate
      createBoxPart(0.382, 0.008, 0.092, { y: 0.092, z: -0.056, rz: tiltRz }),
      // Front divider lip of cantilevered tray
      createBoxPart(0.382, 0.028, 0.008, { y: 0.106, z: -0.012, rz: tiltRz }),
      // Two internal compartment dividers
      createBoxPart(0.008, 0.026, 0.086, { x: -0.065, y: 0.105, z: -0.056, rz: tiltRz }),
      createBoxPart(0.008, 0.026, 0.086, { x: 0.065, y: 0.105, z: -0.056, rz: tiltRz }),
      // Lower bay vertical partition in front half
      createBoxPart(0.008, 0.062, 0.098, { x: 0.045, y: 0.045, z: 0.052 }),
    ]
    return mergePartGeometries(parts)
  })
}

function getPooledToolboxLidGeometry(
  lidVariant = 'intact',
  finishPreset = 'faded_industrial_red',
  damagePreset = 'intact_industrial'
) {
  const isWarped =
    lidVariant === 'warped' ||
    damagePreset === 'warped_bent_lid' ||
    damagePreset === 'crushed_corner' ||
    damagePreset === 'severely_damaged'
  const mode = lidVariant === 'detached' ? 'detached' : isWarped ? 'warped' : 'intact'
  const key = `toolbox:lid:${mode}:${finishPreset}:${damagePreset}`
  return getPooledPropGeometry(key, () => {
    const parts = []
    if (mode === 'detached') {
      // Hollow hipped sheet-metal lid centered at y = 0..0.076 for independent floor grounding
      parts.push(createBoxPart(0.432, 0.012, 0.016, { y: 0.016, z: -0.115 }))
      parts.push(createBoxPart(0.432, 0.012, 0.016, { y: 0.016, z: 0.115 }))
      parts.push(createBoxPart(0.016, 0.012, 0.214, { x: -0.208, y: 0.016, z: 0 }))
      parts.push(createBoxPart(0.016, 0.012, 0.214, { x: 0.208, y: 0.016, z: 0 }))
      // Lower skirt & upper hipped crown
      parts.push(createBoxPart(0.434, 0.032, 0.246, { y: 0.034 }))
      parts.push(createBoxPart(0.368, 0.026, 0.176, { y: 0.061 }))
    } else {
      const warpRz = isWarped ? -0.045 : 0
      const warpRx = isWarped ? 0.03 : 0
      // Hollow lid rim flanges seating onto tray lip at y = 0.145..0.158
      parts.push(createBoxPart(0.434, 0.014, 0.016, { y: 0.152, z: -0.115 }))
      parts.push(
        createBoxPart(0.434, 0.014, 0.016, {
          y: isWarped ? 0.156 : 0.152,
          z: 0.115,
          rz: warpRz,
        })
      )
      parts.push(createBoxPart(0.016, 0.014, 0.214, { x: -0.209, y: 0.152, z: 0 }))
      parts.push(
        createBoxPart(0.016, 0.014, 0.214, {
          x: 0.209,
          y: isWarped ? 0.155 : 0.152,
          z: 0,
          rx: warpRx,
        })
      )
      // Outer hipped sheet-metal lid shell & raised central crown (y = 0.158..0.218)
      parts.push(
        createBoxPart(0.434, 0.032, 0.246, {
          y: 0.174,
          rz: warpRz * 0.7,
          rx: warpRx * 0.7,
        })
      )
      parts.push(
        createBoxPart(0.368, 0.028, 0.176, {
          y: 0.202,
          rz: warpRz,
          rx: warpRx,
        })
      )
    }
    const merged = mergePartGeometries(parts)
    if (mode === 'detached') {
      merged.computeBoundingBox()
      if (merged.boundingBox && merged.boundingBox.min.y !== 0) {
        merged.translate(0, -merged.boundingBox.min.y, 0)
      }
    }
    return applyToolboxPaintVertexColors(merged, finishPreset, damagePreset, true)
  })
}

function getPooledToolboxBodyHardwareGeometry(
  latchState = 'intact',
  damagePreset = 'intact_industrial'
) {
  const isSeverelyDamaged =
    damagePreset === 'severely_damaged' || damagePreset === 'crushed_corner'
  const key = `toolbox:body_hardware:${latchState}:${isSeverelyDamaged ? 'dmg' : 'std'}`
  return getPooledPropGeometry(key, () => {
    const parts = [
      // Rear continuous piano-hinge spine & 3 hinge knuckles along (y = 0.144, z = -0.124)
      createBoxPart(0.34, 0.016, 0.012, { y: 0.144, z: -0.124 }),
      createCylPart(0.008, 0.008, 0.048, 6, { x: -0.12, y: 0.144, z: -0.125, rz: Math.PI / 2 }),
      createCylPart(0.008, 0.008, 0.048, 6, { x: 0, y: 0.144, z: -0.125, rz: Math.PI / 2 }),
      createCylPart(0.008, 0.008, 0.048, 6, { x: 0.12, y: 0.144, z: -0.125, rz: Math.PI / 2 }),
      // Central padlock hasp staple on front upper tray rim
      createBoxPart(0.022, 0.024, 0.014, { x: 0, y: 0.132, z: 0.124 }),
    ]

    if (latchState === 'intact') {
      // Left and right front toggle latch bases & closed vertical clasps
      parts.push(createBoxPart(0.028, 0.048, 0.014, { x: -0.125, y: 0.138, z: 0.125 }))
      parts.push(createBoxPart(0.028, 0.048, 0.014, { x: 0.125, y: 0.138, z: 0.125 }))
    } else if (latchState === 'broken_unlatched') {
      // Left latch hanging crooked and unlatched; right latch twisted or snapped half
      parts.push(
        createBoxPart(0.028, 0.046, 0.014, {
          x: -0.125,
          y: 0.128,
          z: 0.127,
          rx: 0.28,
          rz: -0.22,
        })
      )
      parts.push(
        createBoxPart(0.026, 0.024, 0.013, {
          x: 0.125,
          y: 0.124,
          z: isSeverelyDamaged ? 0.118 : 0.125,
          rz: 0.34,
        })
      )
    } else {
      // 'missing': only small torn rivet backing plates remain on lower front tray
      parts.push(createBoxPart(0.024, 0.016, 0.006, { x: -0.125, y: 0.122, z: 0.123 }))
      parts.push(createBoxPart(0.024, 0.016, 0.006, { x: 0.125, y: 0.122, z: 0.123 }))
    }

    return mergePartGeometries(parts)
  })
}

function getPooledToolboxHandleGeometry(
  handleState = 'intact',
  isDetachedLid = false
) {
  const key = `toolbox:handle:${handleState}:${isDetachedLid ? 'det' : 'att'}`
  return getPooledPropGeometry(key, () => {
    const yBase = isDetachedLid ? 0.074 : 0.216
    const parts = [
      // Left and right handle mount brackets bolted to top of lid crown
      createBoxPart(0.026, 0.014, 0.032, { x: -0.096, y: yBase + 0.005, z: 0 }),
      createBoxPart(0.026, 0.014, 0.032, { x: 0.096, y: yBase + 0.005, z: 0 }),
    ]

    if (handleState === 'intact') {
      parts.push(createBoxPart(0.016, 0.042, 0.02, { x: -0.096, y: yBase + 0.028, z: 0 }))
      parts.push(createBoxPart(0.016, 0.042, 0.02, { x: 0.096, y: yBase + 0.028, z: 0 }))
      parts.push(
        createCylPart(0.012, 0.012, 0.212, 6, {
          y: yBase + 0.05,
          rz: Math.PI / 2,
        })
      )
    } else if (handleState === 'bent') {
      // Crooked, wrenched carry handle with one collapsed post and skewed grip bar
      parts.push(
        createBoxPart(0.016, 0.04, 0.02, {
          x: -0.094,
          y: yBase + 0.025,
          z: 0.006,
          rx: 0.24,
          rz: 0.18,
        })
      )
      parts.push(
        createBoxPart(0.016, 0.032, 0.02, {
          x: 0.092,
          y: yBase + 0.018,
          z: -0.008,
          rx: -0.32,
          rz: 0.28,
        })
      )
      parts.push(
        createCylPart(0.012, 0.012, 0.21, 6, {
          x: 0.004,
          y: yBase + 0.041,
          z: 0.004,
          rz: Math.PI / 2 - 0.11,
          ry: 0.16,
        })
      )
    } else {
      // 'missing': only the sheared mount brackets and a short broken pin stub remain
      parts.push(createBoxPart(0.014, 0.014, 0.016, { x: -0.096, y: yBase + 0.014, z: 0, rz: 0.25 }))
    }

    return mergePartGeometries(parts)
  })
}

function getPooledToolboxInteriorContentParts(
  contentState = 'organized_tools',
  hasDividerTray = true,
  activePose = 'wall_backed'
) {
  if (contentState === 'empty_dark') {
    return []
  }
  const isSpilledPose = activePose === 'overturned_spilled'
  const key = `toolbox:interior:${contentState}:${hasDividerTray ? 'tray' : 'notray'}:${isSpilledPose ? 'spilled' : 'std'}`

  const steelGeo = getPooledPropGeometry(`${key}:steel`, () => {
    const parts = []
    // Lower tray tools (y ~ 0.024..0.065 in front bay or full floor)
    // Heavy box wrench & open-end spanner
    parts.push(
      createBoxPart(0.22, 0.01, 0.022, {
        x: -0.04,
        y: 0.022,
        z: isSpilledPose ? 0.075 : 0.048,
        ry: isSpilledPose ? 0.28 : 0.08,
      })
    )
    parts.push(
      createCylPart(0.018, 0.018, 0.01, 6, {
        x: -0.145,
        y: 0.022,
        z: isSpilledPose ? 0.045 : 0.039,
      })
    )
    // Hammer head & steel shaft
    parts.push(
      createBoxPart(0.032, 0.028, 0.076, {
        x: 0.11,
        y: 0.03,
        z: isSpilledPose ? 0.068 : 0.042,
        ry: isSpilledPose ? -0.35 : -0.12,
      })
    )

    if (contentState === 'organized_tools' || contentState === 'overflowing_tools') {
      // Upper divider tray or second layer spanners, sockets & screwdriver shafts
      const upperY = hasDividerTray ? 0.104 : 0.044
      const upperZ = hasDividerTray ? -0.055 : -0.042
      parts.push(
        createBoxPart(0.16, 0.008, 0.018, {
          x: -0.08,
          y: upperY,
          z: isSpilledPose ? upperZ + 0.035 : upperZ,
          ry: isSpilledPose ? -0.24 : 0.03,
        })
      )
      parts.push(
        createCylPart(0.005, 0.005, 0.13, 6, {
          x: 0.07,
          y: upperY,
          z: upperZ + 0.01,
          rz: Math.PI / 2,
          ry: isSpilledPose ? 0.3 : -0.05,
        })
      )
      // Socket cylinders
      parts.push(createCylPart(0.011, 0.011, 0.026, 6, { x: 0.01, y: upperY + 0.006, z: upperZ - 0.015 }))
      parts.push(createCylPart(0.009, 0.009, 0.024, 6, { x: 0.035, y: upperY + 0.005, z: upperZ + 0.012 }))
    }

    if (contentState === 'overflowing_tools') {
      // Extra angled pry bar & pliers jaw protruding near upper rim
      const topY = hasDividerTray ? 0.118 : 0.068
      parts.push(
        createBoxPart(0.24, 0.012, 0.02, {
          x: 0.02,
          y: topY,
          z: isSpilledPose ? 0.082 : 0.025,
          ry: 0.34,
          rz: isSpilledPose ? -0.18 : 0.09,
        })
      )
      parts.push(
        createBoxPart(0.14, 0.01, 0.024, {
          x: -0.06,
          y: topY - 0.006,
          z: 0.055,
          ry: -0.42,
        })
      )
    }

    return mergePartGeometries(parts)
  })

  const accentGeo = getPooledPropGeometry(`${key}:accent`, () => {
    const parts = []
    const upperY = hasDividerTray ? 0.106 : 0.042
    const upperZ = hasDividerTray ? -0.052 : -0.038
    // Screwdriver grip, hammer handle & small maintenance coil/parts
    parts.push(
      createBoxPart(0.17, 0.018, 0.02, {
        x: 0.025,
        y: 0.028,
        z: isSpilledPose ? 0.064 : 0.044,
        ry: isSpilledPose ? -0.35 : -0.12,
      })
    )
    parts.push(
      createCylPart(0.012, 0.012, 0.075, 6, {
        x: 0.115,
        y: upperY,
        z: upperZ + 0.01,
        rz: Math.PI / 2,
        ry: isSpilledPose ? 0.3 : -0.05,
      })
    )
    if (contentState === 'overflowing_tools' || contentState === 'organized_tools') {
      parts.push(
        createBoxPart(0.085, 0.016, 0.032, {
          x: -0.125,
          y: upperY + 0.004,
          z: upperZ - 0.01,
          ry: 0.18,
        })
      )
    }
    return mergePartGeometries(parts)
  })

  const identity = new THREE.Matrix4()
  const out = [
    {
      name: 'toolbox-interior-tools',
      geometry: steelGeo,
      materialKey: 'darkSteel',
      castShadow: false,
      localMatrix: identity,
    },
    {
      name: 'toolbox-interior-handles',
      geometry: accentGeo,
      materialKey: 'rustyMetal',
      castShadow: false,
      localMatrix: identity,
    },
  ]

  if (contentState === 'overflowing_tools') {
    const cableGeo = getPooledPropGeometry(`${key}:cable`, () => {
      const cy = hasDividerTray ? 0.116 : 0.062
      return mergePartGeometries([
        createCylPart(0.042, 0.042, 0.018, 8, {
          x: 0.12,
          y: cy,
          z: isSpilledPose ? 0.072 : 0.045,
          rx: 0.22,
        }),
      ])
    })
    out.push({
      name: 'toolbox-interior-cable',
      geometry: cableGeo,
      materialKey: 'cableBlack',
      castShadow: false,
      localMatrix: identity,
    })
  }

  return out
}

function getPooledToolboxSpillParts(
  contentState = 'partially_emptied',
  activePose = 'wall_backed'
) {
  const isDense =
    activePose === 'overturned_spilled' || contentState === 'overflowing_tools'
  const mode = isDense ? 'dense' : 'sparse'
  const key = `toolbox:spill:${mode}`

  const steelGeo = getPooledPropGeometry(`${key}:steel`, () => {
    const parts = [
      // Spilled open-end wrench lying flat on floor
      createBoxPart(0.19, 0.009, 0.022, { x: -0.035, y: 0.0045, z: 0.015, ry: 0.38 }),
      createCylPart(0.017, 0.017, 0.009, 6, { x: -0.118, y: 0.0045, z: -0.018 }),
      // Screwdriver blade
      createCylPart(0.0045, 0.0045, 0.11, 6, {
        x: 0.055,
        y: 0.008,
        z: -0.025,
        rz: Math.PI / 2,
        ry: -0.52,
      }),
    ]
    if (isDense) {
      // Spilled hammer head, pliers jaws & hex sockets
      parts.push(
        createBoxPart(0.032, 0.026, 0.074, { x: 0.095, y: 0.013, z: 0.045, ry: 0.74 }),
        createBoxPart(0.13, 0.009, 0.024, { x: -0.085, y: 0.0045, z: -0.055, ry: -0.82 }),
        createCylPart(0.011, 0.011, 0.026, 6, {
          x: 0.01,
          y: 0.011,
          z: 0.068,
          rz: Math.PI / 2,
          ry: 0.44,
        })
      )
    }
    const merged = mergePartGeometries(parts)
    merged.computeBoundingBox()
    if (merged.boundingBox && merged.boundingBox.min.y !== 0) {
      merged.translate(0, -merged.boundingBox.min.y, 0)
    }
    return merged
  })

  const gripGeo = getPooledPropGeometry(`${key}:grip`, () => {
    const parts = [
      // Screwdriver handle resting on floor
      createCylPart(0.011, 0.011, 0.072, 6, {
        x: 0.098,
        y: 0.011,
        z: -0.049,
        rz: Math.PI / 2,
        ry: -0.52,
      }),
    ]
    if (isDense) {
      // Hammer shaft & small maintenance parts box/cable coil
      parts.push(
        createBoxPart(0.165, 0.016, 0.02, { x: 0.032, y: 0.008, z: 0.012, ry: 0.74 }),
        createCylPart(0.044, 0.044, 0.018, 8, { x: -0.095, y: 0.009, z: 0.052 })
      )
    }
    const merged = mergePartGeometries(parts)
    merged.computeBoundingBox()
    if (merged.boundingBox && merged.boundingBox.min.y !== 0) {
      merged.translate(0, -merged.boundingBox.min.y, 0)
    }
    return merged
  })

  const identity = new THREE.Matrix4()
  return [
    {
      name: 'toolbox-spill-tools',
      geometry: steelGeo,
      materialKey: 'darkSteel',
      castShadow: false,
      localMatrix: identity,
    },
    {
      name: 'toolbox-spill-grips',
      geometry: gripGeo,
      materialKey: isDense ? 'cableBlack' : 'rustyMetal',
      castShadow: false,
      localMatrix: identity,
    },
  ]
}

function resolveToolboxPoseRotationSpec(desc) {
  const poseFamily = desc?.poseFamily || (desc?.isOverturned ? 'overturned' : 'upright')
  const activePose =
    poseFamily === 'overturned'
      ? desc?.fallenPose || desc?.layoutMode || 'lying_horizontal_side'
      : desc?.layoutMode || 'wall_backed'
  const turnSign = desc?.turnSign >= 0 ? 1 : -1

  if (poseFamily === 'leaning') {
    if (activePose === 'corner_tilted') {
      return { rx: -0.22, ry: 0, rz: turnSign * 0.18, centerXZ: true }
    }
    return { rx: -0.26, ry: 0, rz: 0, centerXZ: true }
  }

  if (poseFamily === 'overturned') {
    if (activePose === 'upside_down') {
      return { rx: Math.PI, ry: 0, rz: 0, centerXZ: true }
    }
    if (activePose === 'overturned_spilled') {
      return { rx: Math.PI * 0.5 + 0.14, ry: 0, rz: turnSign * 0.1, centerXZ: true }
    }
    // lying_horizontal_side
    return { rx: Math.PI * 0.5, ry: 0, rz: 0, centerXZ: true }
  }

  return { rx: 0, ry: 0, rz: 0, centerXZ: false }
}

function getToolboxPoseTransformData(desc, hullParts, cacheKey) {
  const cached = toolboxPoseTransformCache.get(cacheKey)
  if (cached) return cached

  const rotSpec = resolveToolboxPoseRotationSpec(desc)
  const euler = new THREE.Euler(rotSpec.rx, rotSpec.ry, rotSpec.rz, 'YXZ')
  const rotMat = new THREE.Matrix4().makeRotationFromEuler(euler)
  const tmpMat = new THREE.Matrix4()
  const v = new THREE.Vector3()

  let minX = Infinity
  let maxX = -Infinity
  let minY = Infinity
  let maxY = -Infinity
  let minZ = Infinity
  let maxZ = -Infinity

  for (let i = 0; i < hullParts.length; i += 1) {
    const part = hullParts[i]
    tmpMat.multiplyMatrices(rotMat, part.localMatrix)
    const posAttr = part.geometry.attributes.position
    for (let k = 0; k < posAttr.count; k += 1) {
      v.fromBufferAttribute(posAttr, k).applyMatrix4(tmpMat)
      if (v.x < minX) minX = v.x
      if (v.x > maxX) maxX = v.x
      if (v.y < minY) minY = v.y
      if (v.y > maxY) maxY = v.y
      if (v.z < minZ) minZ = v.z
      if (v.z > maxZ) maxZ = v.z
    }
  }

  const shiftX = rotSpec.centerXZ && Number.isFinite(minX) ? -(minX + maxX) * 0.5 : 0
  const shiftY = Number.isFinite(minY) ? -minY : 0
  const shiftZ = rotSpec.centerXZ && Number.isFinite(minZ) ? -(minZ + maxZ) * 0.5 : 0

  const poseMat = new THREE.Matrix4().makeTranslation(shiftX, shiftY, shiftZ).multiply(rotMat)
  const result = {
    poseMat,
    bounds: {
      minX: minX + shiftX,
      maxX: maxX + shiftX,
      minY: 0,
      maxY: maxY + shiftY,
      minZ: minZ + shiftZ,
      maxZ: maxZ + shiftZ,
    },
  }
  toolboxPoseTransformCache.set(cacheKey, result)
  return result
}

function getToolboxDetachedLidFitData(
  mode = 'floor_flat',
  sideSign = 1,
  finishPreset = 'faded_industrial_red',
  damagePreset = 'intact_industrial',
  handleState = 'intact'
) {
  const s = sideSign >= 0 ? 1 : -1
  const key = `toolbox_det_lid:${mode}:${s}:${handleState}`
  const cached = toolboxDetachedPartPoseCache.get(key)
  if (cached) return cached

  const lidGeo = getPooledToolboxLidGeometry('detached', finishPreset, damagePreset)
  const handleGeo = getPooledToolboxHandleGeometry(handleState, true)
  const geos = [lidGeo, handleGeo]

  const rotEuler =
    mode === 'tilted_against_body'
      ? new THREE.Euler(0, 0, s * (Math.PI * 0.5 - 0.22), 'YXZ')
      : new THREE.Euler(0, 0, 0, 'YXZ')
  const rotMat = new THREE.Matrix4().makeRotationFromEuler(rotEuler)
  const v = new THREE.Vector3()
  let minX = Infinity
  let maxX = -Infinity
  let minY = Infinity
  let maxY = -Infinity
  let minZ = Infinity
  let maxZ = -Infinity

  for (let g = 0; g < geos.length; g += 1) {
    const posAttr = geos[g].attributes.position
    for (let k = 0; k < posAttr.count; k += 1) {
      v.fromBufferAttribute(posAttr, k).applyMatrix4(rotMat)
      if (v.x < minX) minX = v.x
      if (v.x > maxX) maxX = v.x
      if (v.y < minY) minY = v.y
      if (v.y > maxY) maxY = v.y
      if (v.z < minZ) minZ = v.z
      if (v.z > maxZ) maxZ = v.z
    }
  }

  const shiftX = -(minX + maxX) * 0.5
  const shiftY = -minY
  const shiftZ = -(minZ + maxZ) * 0.5
  const localFitMat = new THREE.Matrix4().makeTranslation(shiftX, shiftY, shiftZ).multiply(rotMat)
  const result = {
    localFitMat,
    bounds: {
      minX: minX + shiftX,
      maxX: maxX + shiftX,
      minY: 0,
      maxY: maxY + shiftY,
      minZ: minZ + shiftZ,
      maxZ: maxZ + shiftZ,
    },
  }
  toolboxDetachedPartPoseCache.set(key, result)
  return result
}

function getToolboxDescriptorParts(desc = null) {
  const poseFamily = desc?.poseFamily || (desc?.isOverturned ? 'overturned' : 'upright')
  const isOverturned = Boolean(desc?.isOverturned) || poseFamily === 'overturned'
  const activePose = isOverturned
    ? desc?.fallenPose || desc?.layoutMode || 'lying_horizontal_side'
    : desc?.layoutMode || 'wall_backed'
  const damagePreset = desc?.damagePreset || 'intact_industrial'
  const handleState = desc?.handleState || 'intact'
  const latchState = desc?.latchState || 'intact'
  const lidState = desc?.lidState || 'sealed_closed'
  const contentState = desc?.contentState || 'organized_tools'
  const finishPreset = desc?.finishPreset || 'faded_industrial_red'
  const hasDividerTray = desc?.hasDividerTray !== undefined ? Boolean(desc.hasDividerTray) : true
  const turnSign = desc?.turnSign >= 0 ? 1 : -1

  const identityMat = new THREE.Matrix4()
  const localParts = []
  const hullParts = []

  // 1. Hollow sheet-metal lower tray body with folded upper rim
  const bodyEntry = {
    name: 'toolbox-body',
    geometry: getPooledToolboxBodyGeometry(damagePreset, finishPreset),
    materialKey: 'toolboxPaint',
    castShadow: true,
    localMatrix: identityMat,
  }
  localParts.push(bodyEntry)
  hullParts.push(bodyEntry)

  // 2. Rear hinge spine & front latch hardware
  const latchesEntry = {
    name: 'toolbox-latches',
    geometry: getPooledToolboxBodyHardwareGeometry(latchState, damagePreset),
    materialKey: 'rustyMetal',
    castShadow: false,
    localMatrix: identityMat,
  }
  localParts.push(latchesEntry)
  hullParts.push(latchesEntry)

  // 3. Optional stepped/cantilevered interior divider tray inside the hollow cavity
  if (hasDividerTray) {
    const trayEntry = {
      name: 'toolbox-divider-tray',
      geometry: getPooledToolboxDividerTrayGeometry(damagePreset),
      materialKey: 'darkSteel',
      castShadow: false,
      localMatrix: identityMat,
    }
    localParts.push(trayEntry)
  }

  // 4. Articulated top lid + top carry handle around rear hinge pivot (0, 0.144, -0.120)
  let lidKey = 'detached'
  if (lidState !== 'detached_lid_nearby') {
    let lidRx = 0
    let lidRy = 0
    let lidRz = 0
    if (lidState === 'slightly_ajar') {
      lidRx = -0.244 // ~14 degrees
    } else if (lidState === 'partially_open') {
      lidRx = -0.908 // ~52 degrees
    } else if (lidState === 'fully_open') {
      lidRx = -1.833 // ~105 degrees
    } else if (lidState === 'crooked_damaged_lid') {
      lidRx = -0.49
      lidRy = turnSign * 0.08
      lidRz = turnSign * 0.11
    }

    const lidRotMat = new THREE.Matrix4().makeRotationFromEuler(
      new THREE.Euler(lidRx, lidRy, lidRz, 'XYZ')
    )
    const lidMat = new THREE.Matrix4()
      .makeTranslation(0, 0.144, -0.12)
      .multiply(lidRotMat)
      .multiply(new THREE.Matrix4().makeTranslation(0, -0.144, 0.12))

    const isWarpedLid =
      lidState === 'crooked_damaged_lid' ||
      damagePreset === 'warped_bent_lid' ||
      damagePreset === 'severely_damaged'

    const lidEntry = {
      name: 'toolbox-lid',
      geometry: getPooledToolboxLidGeometry(
        isWarpedLid ? 'warped' : 'intact',
        finishPreset,
        damagePreset
      ),
      materialKey: 'toolboxPaint',
      castShadow: true,
      localMatrix: lidMat,
    }
    localParts.push(lidEntry)
    hullParts.push(lidEntry)

    const handleEntry = {
      name: 'toolbox-handle',
      geometry: getPooledToolboxHandleGeometry(handleState, false),
      materialKey: 'darkSteel',
      castShadow: false,
      localMatrix: lidMat,
    }
    localParts.push(handleEntry)
    hullParts.push(handleEntry)

    lidKey = `${lidState}:${handleState}:${turnSign}`
  }

  // 5. Interior tools arranged inside hollow tray (transformed coherently with toolbox body)
  if (contentState !== 'empty_dark') {
    const contentParts = getPooledToolboxInteriorContentParts(
      contentState,
      hasDividerTray,
      activePose
    )
    for (let i = 0; i < contentParts.length; i += 1) {
      localParts.push(contentParts[i])
    }
  }

  // 6. Unified pose & floor-grounding transform M_pose
  const poseCacheKey = [
    poseFamily,
    activePose,
    damagePreset,
    latchState,
    lidKey,
    turnSign,
  ].join(':')
  const { poseMat } = getToolboxPoseTransformData(desc, hullParts, poseCacheKey)

  const parts = []
  for (let i = 0; i < localParts.length; i += 1) {
    const lp = localParts[i]
    parts.push({
      name: lp.name,
      geometry: lp.geometry,
      materialKey: lp.materialKey,
      castShadow: lp.castShadow,
      localMatrix: new THREE.Matrix4().multiplyMatrices(poseMat, lp.localMatrix),
    })
  }

  // 7. Independently grounded detached lid + its carry handle at world y = 0
  const detLid = desc?.detachedLidPlacement
  if (
    lidState === 'detached_lid_nearby' &&
    detLid &&
    Number.isFinite(detLid.lx) &&
    Number.isFinite(detLid.lz)
  ) {
    const fitData = getToolboxDetachedLidFitData(
      detLid.mode || 'floor_flat',
      detLid.sideSign ?? 1,
      finishPreset,
      damagePreset,
      handleState
    )
    const detPlaceMat = new THREE.Matrix4().compose(
      new THREE.Vector3(detLid.lx, 0, detLid.lz),
      new THREE.Quaternion().setFromAxisAngle(_propUpAxis, detLid.yaw || 0),
      new THREE.Vector3(1, 1, 1)
    )
    const finalDetMat = new THREE.Matrix4().multiplyMatrices(detPlaceMat, fitData.localFitMat)
    parts.push({
      name: 'toolbox-detached-lid',
      geometry: getPooledToolboxLidGeometry('detached', finishPreset, damagePreset),
      materialKey: 'toolboxPaint',
      castShadow: true,
      localMatrix: finalDetMat,
    })
    parts.push({
      name: 'toolbox-detached-handle',
      geometry: getPooledToolboxHandleGeometry(handleState, true),
      materialKey: 'darkSteel',
      castShadow: false,
      localMatrix: finalDetMat,
    })
  }

  // 8. Independently grounded decorative floor tool spill (zero gameplay collision)
  const sp = desc?.spillPlacement
  if (contentState !== 'empty_dark' && sp && Number.isFinite(sp.lx) && Number.isFinite(sp.lz)) {
    const spillMat = new THREE.Matrix4().compose(
      new THREE.Vector3(sp.lx, 0, sp.lz),
      new THREE.Quaternion().setFromAxisAngle(_propUpAxis, sp.yaw || 0),
      new THREE.Vector3(1, 1, 1)
    )
    const spillParts = getPooledToolboxSpillParts(contentState, activePose)
    for (let i = 0; i < spillParts.length; i += 1) {
      const spPart = spillParts[i]
      parts.push({
        name: spPart.name,
        geometry: spPart.geometry,
        materialKey: spPart.materialKey,
        castShadow: false,
        localMatrix: new THREE.Matrix4().multiplyMatrices(spillMat, spPart.localMatrix),
      })
    }
  }

  return parts
}

function buildToolbox(materials = getEnvironmentalPropMaterials(), desc = null) {
  const group = new THREE.Group()
  group.name = desc?.isOverturned ? 'prop-toolbox-overturned' : 'prop-toolbox'
  const parts = getToolboxDescriptorParts(desc)
  for (let i = 0; i < parts.length; i += 1) {
    const part = parts[i]
    const mat = materials[part.materialKey] || materials.toolboxPaint || materials.darkSteel
    const mesh = makePropMesh(part.geometry, mat, part.name)
    mesh.castShadow = Boolean(part.castShadow)
    mesh.applyMatrix4(part.localMatrix)
    group.add(mesh)
  }
  return group
}

// ===========================================================================
// PROCEDURAL WALL ELECTRICAL PANEL GEOMETRY & POOLING (`electrical_panel`)
// ===========================================================================

const electricalPanelPoseTransformCache = new Map()
const electricalPanelDetachedDoorCache = new Map()

const ELECTRICAL_PANEL_FINISH_PALETTES = Object.freeze({
  slate_utility_blue: {
    baseR: 0.205,
    baseG: 0.275,
    baseB: 0.355,
    chipR: 0.145,
    chipG: 0.165,
    chipB: 0.195,
    edgeR: 0.285,
    edgeG: 0.36,
    edgeB: 0.445,
    cavityScale: 0.33,
    seed: 9103,
  },
  industrial_grey_steel: {
    baseR: 0.245,
    baseG: 0.265,
    baseB: 0.29,
    chipR: 0.155,
    chipG: 0.16,
    chipB: 0.17,
    edgeR: 0.33,
    edgeG: 0.35,
    edgeB: 0.38,
    cavityScale: 0.34,
    seed: 9209,
  },
  oxidized_cabinet_olive: {
    baseR: 0.235,
    baseG: 0.295,
    baseB: 0.245,
    chipR: 0.165,
    chipG: 0.175,
    chipB: 0.14,
    edgeR: 0.315,
    edgeG: 0.38,
    edgeB: 0.32,
    cavityScale: 0.33,
    seed: 9319,
  },
  rusted_primer_brown: {
    baseR: 0.31,
    baseG: 0.215,
    baseB: 0.175,
    chipR: 0.195,
    chipG: 0.135,
    chipB: 0.11,
    edgeR: 0.395,
    edgeG: 0.285,
    edgeB: 0.23,
    cavityScale: 0.32,
    seed: 9431,
  },
})

function applyElectricalPanelVertexColors(
  geo,
  finishPreset = 'slate_utility_blue',
  damagePreset = 'rusted_weathered',
  isDoor = false
) {
  const pal =
    ELECTRICAL_PANEL_FINISH_PALETTES[finishPreset] ||
    ELECTRICAL_PANEL_FINISH_PALETTES.slate_utility_blue
  const posAttr = geo.attributes.position
  const normAttr = geo.attributes.normal
  const count = posAttr.count
  const colors = new Float32Array(count * 3)

  const wearStrength =
    damagePreset === 'severely_detached_wrecked' ||
    damagePreset === 'torn_brackets_hanging'
      ? 0.68
      : damagePreset === 'pried_breached' || damagePreset === 'dented_housing'
        ? 0.52
        : damagePreset === 'rusted_weathered'
          ? 0.38
          : 0.2

  for (let i = 0; i < count; i += 1) {
    const x = posAttr.getX(i)
    const y = posAttr.getY(i)
    const z = posAttr.getZ(i)
    const nx = normAttr ? normAttr.getX(i) : 0
    const ny = normAttr ? normAttr.getY(i) : 0
    const nz = normAttr ? normAttr.getZ(i) : 1

    const isInteriorCavity =
      !isDoor &&
      Math.abs(x) < 0.205 &&
      y > 0.95 &&
      y < 1.55 &&
      z > -0.082 &&
      z < 0.042 &&
      (nx * x < -0.01 || ny * (y - 1.25) < -0.01 || (z < -0.065 && nz > 0.4))

    const n1 = Math.sin(x * 29.3 + y * 24.7 + z * 31.1 + pal.seed) * 0.5 + 0.5
    const n2 =
      Math.cos(x * 47.9 - y * 39.1 + z * 43.3 + pal.seed * 0.41) * 0.5 + 0.5
    const edgeDist = Math.max(Math.abs(x) / 0.225, Math.abs(y - 1.25) / 0.315)
    const chipMask = Math.max(
      0,
      Math.min(1, (edgeDist - 0.68) * 2.1 + (n1 - 0.45) * wearStrength)
    )
    const verticalGrime = 0.8 + 0.2 * Math.min(1, Math.max(0, (y - 0.92) / 0.65))

    let r = pal.baseR * (1 - chipMask * 0.58) + pal.chipR * (chipMask * 0.58)
    let g = pal.baseG * (1 - chipMask * 0.58) + pal.chipG * (chipMask * 0.58)
    let b = pal.baseB * (1 - chipMask * 0.58) + pal.chipB * (chipMask * 0.58)

    if (edgeDist > 0.82 && !isInteriorCavity) {
      const edgeHighlight = Math.max(0, (n2 - 0.48) * 0.25)
      r += (pal.edgeR - r) * edgeHighlight
      g += (pal.edgeG - g) * edgeHighlight
      b += (pal.edgeB - b) * edgeHighlight
    }

    const cavityFactor = isInteriorCavity ? pal.cavityScale : 1.0
    const grain = 0.91 + (n1 * 0.58 + n2 * 0.42) * 0.18
    const mult = verticalGrime * cavityFactor * grain

    colors[i * 3] = Math.max(0.03, Math.min(1, r * mult))
    colors[i * 3 + 1] = Math.max(0.03, Math.min(1, g * mult))
    colors[i * 3 + 2] = Math.max(0.03, Math.min(1, b * mult))
  }

  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3))
  return geo
}

/**
 * Part 1: Stationary Wall Cavity / Recessed Mounting Assembly.
 * Remains anchored to the wall at original mounting elevation (y ~ 0.94..1.58m, z ~ -0.098..-0.072m)
 * when the panel enclosure is tilted, hanging, slumped, or fallen to the floor below.
 */
function clampWallCavityBackZ(geo, minZLimit = -0.098) {
  geo.computeBoundingBox()
  if (geo.boundingBox && geo.boundingBox.min.z < minZLimit) {
    geo.translate(0, 0, minZLimit - geo.boundingBox.min.z)
  }
  return geo
}

function getPooledElectricalPanelWallCavityParts(
  wallCavityState = 'none_concealed'
) {
  if (!wallCavityState || wallCavityState === 'none_concealed') {
    return []
  }

  const identityMat = new THREE.Matrix4()
  const parts = []

  if (wallCavityState === 'cracked_plaster_scar') {
    const scarMasonryGeo = getPooledPropGeometry(
      'electrical_panel:wall_cavity:scar_masonry',
      () =>
        clampWallCavityBackZ(
          mergePartGeometries([
            // Upper and side cracked mortar/plaster backing strips behind loose skewed mount
            createBoxPart(0.46, 0.07, 0.012, { x: 0, y: 1.545, z: -0.092 }),
            createBoxPart(0.07, 0.56, 0.012, { x: -0.205, y: 1.25, z: -0.092 }),
            createBoxPart(0.07, 0.56, 0.012, { x: 0.205, y: 1.25, z: -0.092 }),
            [
              createIrregularConcreteGeometry(9511, 0.09, 0.07, 0.014),
              { x: -0.18, y: 1.52, z: -0.088, rz: 0.22 },
            ],
            [
              createIrregularConcreteGeometry(9527, 0.09, 0.07, 0.014),
              { x: 0.18, y: 1.51, z: -0.088, rz: -0.19 },
            ],
          ])
        )
    )
    const scarHardwareGeo = getPooledPropGeometry(
      'electrical_panel:wall_cavity:scar_hardware',
      () =>
        clampWallCavityBackZ(
          mergePartGeometries([
            // Pulled upper anchor stud sleeves & wall conduit feed collar
            createCylPart(0.01, 0.01, 0.022, 6, {
              x: -0.21,
              y: 1.54,
              z: -0.087,
              rx: Math.PI * 0.5,
            }),
            createCylPart(0.01, 0.01, 0.022, 6, {
              x: 0.21,
              y: 1.54,
              z: -0.087,
              rx: Math.PI * 0.5,
            }),
            createCylPart(0.026, 0.03, 0.02, 8, {
              x: -0.09,
              y: 1.52,
              z: -0.087,
              rx: Math.PI * 0.5,
            }),
          ])
        )
    )

    parts.push({
      name: 'panel-wall-cavity',
      geometry: scarMasonryGeo,
      materialKey: 'debrisConcrete',
      castShadow: false,
      localMatrix: identityMat,
    })
    parts.push({
      name: 'panel-wall-hardware',
      geometry: scarHardwareGeo,
      materialKey: 'rustyMetal',
      castShadow: false,
      localMatrix: identityMat,
    })
    return parts
  }

  const isDeepTorn = wallCavityState === 'deep_torn_conduit_cavity'

  // Dark recessed interior wall void plane
  const recessBackplaneGeo = getPooledPropGeometry(
    `electrical_panel:wall_cavity:recess:${wallCavityState}`,
    () =>
      clampWallCavityBackZ(
        mergePartGeometries([
          createBoxPart(0.39, 0.55, 0.008, { x: 0, y: 1.25, z: -0.094 }),
          ...(isDeepTorn
            ? [
                createBoxPart(0.28, 0.38, 0.01, {
                  x: -0.02,
                  y: 1.26,
                  z: -0.091,
                }),
              ]
            : []),
        ])
      )
  )

  // Broken masonry/plaster perimeter framing the dark cavity
  const cavityMasonryGeo = getPooledPropGeometry(
    `electrical_panel:wall_cavity:masonry:${wallCavityState}`,
    () =>
      clampWallCavityBackZ(
        mergePartGeometries([
          // Top, bottom, left, right jagged concrete cavity ledges
          createBoxPart(0.47, 0.048, 0.022, { x: 0, y: 1.545, z: -0.085 }),
          createBoxPart(0.47, 0.048, 0.022, { x: 0, y: 0.955, z: -0.085 }),
          createBoxPart(0.048, 0.54, 0.022, { x: -0.21, y: 1.25, z: -0.085 }),
          createBoxPart(0.048, 0.54, 0.022, { x: 0.21, y: 1.25, z: -0.085 }),
          // Spalled concrete corner chunks around torn anchor holes
          [
            createIrregularConcreteGeometry(9601, 0.1, 0.08, 0.024),
            { x: -0.185, y: 1.5, z: -0.082, rz: 0.35 },
          ],
          [
            createIrregularConcreteGeometry(9613, 0.1, 0.08, 0.024),
            { x: 0.185, y: 1.49, z: -0.082, rz: -0.28 },
          ],
          [
            createIrregularConcreteGeometry(9629, 0.095, 0.075, 0.022),
            { x: -0.18, y: 0.98, z: -0.082, rz: -0.32 },
          ],
          [
            createIrregularConcreteGeometry(9643, 0.095, 0.075, 0.022),
            { x: 0.18, y: 0.985, z: -0.082, rz: 0.29 },
          ],
        ])
      )
  )

  // Internal wall junction box, exposed conduit collars, sheared anchor studs & rebar
  const cavityHardwareGeo = getPooledPropGeometry(
    `electrical_panel:wall_cavity:hardware:${wallCavityState}`,
    () =>
      clampWallCavityBackZ(
        mergePartGeometries([
          // Recessed wall junction box & upper conduit feed termination
          createBoxPart(0.14, 0.16, 0.018, { x: -0.05, y: 1.42, z: -0.086 }),
          createCylPart(0.026, 0.03, 0.026, 8, {
            x: -0.09,
            y: 1.51,
            z: -0.083,
            rx: Math.PI * 0.5,
          }),
          createCylPart(0.022, 0.024, 0.024, 8, {
            x: 0.07,
            y: 1.46,
            z: -0.084,
            rx: Math.PI * 0.5,
          }),
          // Lower wall conduit stub inside cavity
          createCylPart(0.02, 0.022, 0.024, 8, {
            x: 0.05,
            y: 1.02,
            z: -0.084,
            rx: Math.PI * 0.5,
          }),
          // 4 torn wall mounting bracket ears / sheared bolt studs
          createBoxPart(0.045, 0.032, 0.016, {
            x: -0.215,
            y: 1.52,
            z: -0.084,
            rz: 0.22,
          }),
          createBoxPart(0.045, 0.032, 0.016, {
            x: 0.215,
            y: 1.52,
            z: -0.084,
            rz: -0.28,
          }),
          createBoxPart(0.042, 0.03, 0.016, {
            x: -0.215,
            y: 0.975,
            z: -0.084,
            rz: -0.18,
          }),
          createBoxPart(0.042, 0.03, 0.016, {
            x: 0.215,
            y: 0.975,
            z: -0.084,
            rz: 0.24,
          }),
          ...(isDeepTorn
            ? [
                // Exposed horizontal wall rebar / conduit strap across deep torn cavity
                createCylPart(0.008, 0.008, 0.36, 6, {
                  x: 0,
                  y: 1.29,
                  z: -0.086,
                  rz: Math.PI * 0.5,
                }),
                createCylPart(0.008, 0.008, 0.34, 6, {
                  x: 0.01,
                  y: 1.13,
                  z: -0.087,
                  rz: Math.PI * 0.5 - 0.06,
                }),
                // Bent junction cover plate hanging crooked inside wall recess
                createBoxPart(0.12, 0.13, 0.008, {
                  x: -0.04,
                  y: 1.4,
                  z: -0.078,
                  ry: 0.18,
                  rz: -0.34,
                }),
              ]
            : []),
        ])
      )
  )

  parts.push({
    name: 'panel-wall-recess',
    geometry: recessBackplaneGeo,
    materialKey: 'darkOil',
    castShadow: false,
    localMatrix: identityMat,
  })
  parts.push({
    name: 'panel-wall-cavity',
    geometry: cavityMasonryGeo,
    materialKey: 'debrisConcrete',
    castShadow: false,
    localMatrix: identityMat,
  })
  parts.push({
    name: 'panel-wall-hardware',
    geometry: cavityHardwareGeo,
    materialKey: 'rustyMetal',
    castShadow: false,
    localMatrix: identityMat,
  })

  return parts
}

/**
 * Part 2: Genuinely Hollow Sheet-Metal Electrical Panel Enclosure.
 * Features rear mounting plate, rear housing wall, 4 perimeter side walls,
 * folded front flange lip around the central 0.38m x 0.54m opening, and top conduit riser.
 */
function getPooledElectricalPanelEnclosureGeometry(
  damagePreset = 'rusted_weathered',
  finishPreset = 'slate_utility_blue'
) {
  const key = `electrical_panel:enclosure:${damagePreset}:${finishPreset}`
  return getPooledPropGeometry(key, () => {
    const isTornBrackets =
      damagePreset === 'torn_brackets_hanging' ||
      damagePreset === 'severely_detached_wrecked'
    const isPried =
      damagePreset === 'pried_breached' ||
      damagePreset === 'severely_detached_wrecked'
    const isDented =
      damagePreset === 'dented_housing' ||
      damagePreset === 'pried_breached' ||
      damagePreset === 'torn_brackets_hanging' ||
      damagePreset === 'severely_detached_wrecked'

    const parts = [
      // Rear mounting flange plate
      createBoxPart(0.49, 0.66, 0.012, { x: 0, y: 1.25, z: -0.091 }),
      // Rear enclosure backplate
      createBoxPart(0.45, 0.63, 0.014, { x: 0, y: 1.25, z: -0.082 }),
      // Left and right sheet-metal side walls (z from -0.082 to +0.046)
      createBoxPart(0.02, 0.63, 0.128, { x: -0.215, y: 1.25, z: -0.018 }),
      createBoxPart(0.02, 0.63, 0.128, { x: 0.215, y: 1.25, z: -0.018 }),
      // Top header and bottom sill walls enclosing the hollow cavity
      createBoxPart(0.41, 0.022, 0.128, { x: 0, y: 1.554, z: -0.018 }),
      createBoxPart(0.41, 0.022, 0.128, { x: 0, y: 0.946, z: -0.018 }),
      // Folded front perimeter flange lip framing the hollow 0.37m x 0.53m opening
      createBoxPart(0.016, 0.586, 0.008, { x: -0.197, y: 1.25, z: 0.044 }),
      createBoxPart(0.016, 0.586, 0.008, {
        x: 0.197,
        y: 1.25,
        z: 0.044,
        ry: isPried ? -0.14 : 0,
      }),
      createBoxPart(0.378, 0.018, 0.008, { x: 0, y: 1.534, z: 0.044 }),
      createBoxPart(0.378, 0.018, 0.008, { x: 0, y: 0.966, z: 0.044 }),
      // Top conduit collar & vertical riser stub
      createCylPart(0.035, 0.039, 0.026, 8, {
        x: -0.09,
        y: 1.576,
        z: -0.028,
        rz: isTornBrackets ? 0.12 : 0,
      }),
      createCylPart(0.021, 0.021, 0.068, 8, {
        x: -0.09,
        y: 1.602,
        z: -0.028,
        rx: isTornBrackets ? 0.16 : 0,
        rz: isTornBrackets ? -0.18 : 0,
      }),
      // Corner mounting ears (bent or sheared when damaged)
      createBoxPart(0.044, 0.034, 0.01, {
        x: -0.238,
        y: 1.545,
        z: -0.09,
        ry: isTornBrackets ? 0.35 : 0,
        rz: isTornBrackets ? -0.28 : 0,
      }),
      createBoxPart(0.044, 0.034, 0.01, {
        x: 0.238,
        y: 1.545,
        z: -0.09,
        ry: isTornBrackets ? -0.42 : 0,
        rz: isTornBrackets ? 0.34 : 0,
      }),
      createBoxPart(0.044, 0.034, 0.01, {
        x: -0.238,
        y: 0.955,
        z: -0.09,
        rz: isTornBrackets ? 0.2 : 0,
      }),
      createBoxPart(0.044, 0.034, 0.01, {
        x: 0.238,
        y: 0.955,
        z: -0.09,
        rz: isTornBrackets ? -0.22 : 0,
      }),
    ]

    const merged = mergePartGeometries(parts)

    if (isDented) {
      const pos = merged.attributes.position
      const dentAmp =
        damagePreset === 'severely_detached_wrecked'
          ? 0.011
          : damagePreset === 'pried_breached' ||
              damagePreset === 'torn_brackets_hanging'
            ? 0.008
            : 0.0055
      for (let i = 0; i < pos.count; i += 1) {
        let x = pos.getX(i)
        let y = pos.getY(i)
        let z = pos.getZ(i)
        // Dent along upper-right side wall and pried right lip
        if (x > 0.14 && y > 1.08 && y < 1.46 && z > -0.06) {
          const w = Math.sin(((y - 1.08) / 0.38) * Math.PI)
          x -= dentAmp * w
          if (isPried && z > 0.02) {
            z += dentAmp * 0.85 * w
          }
        }
        // Subtle lower-left side buckle
        if (x < -0.15 && y > 0.98 && y < 1.24) {
          const w2 = Math.sin(((y - 0.98) / 0.26) * Math.PI)
          x += dentAmp * 0.65 * w2
        }
        pos.setXYZ(i, x, y, z)
      }
      merged.computeVertexNormals()
    }

    return applyElectricalPanelVertexColors(
      merged,
      finishPreset,
      damagePreset,
      false
    )
  })
}

function getPooledElectricalPanelEnclosureHardwareGeometry(
  damagePreset = 'rusted_weathered'
) {
  const key = `electrical_panel:enc_hardware:${damagePreset}`
  return getPooledPropGeometry(key, () => {
    const isPried =
      damagePreset === 'pried_breached' ||
      damagePreset === 'severely_detached_wrecked'
    return mergePartGeometries([
      // Fixed upper and lower left hinge pin brackets on enclosure body
      createBoxPart(0.018, 0.042, 0.022, { x: -0.214, y: 1.44, z: 0.048 }),
      createBoxPart(0.018, 0.042, 0.022, { x: -0.214, y: 1.06, z: 0.048 }),
      // Right-side latch strike keeper (pried outward when breached)
      createBoxPart(0.018, 0.048, 0.02, {
        x: 0.214,
        y: 1.18,
        z: 0.046,
        ry: isPried ? -0.35 : 0,
        rz: isPried ? 0.24 : 0,
      }),
      // Dual bottom cable gland collars
      createCylPart(0.024, 0.028, 0.028, 6, { x: 0.08, y: 0.922, z: -0.025 }),
      createCylPart(0.02, 0.024, 0.026, 6, { x: -0.11, y: 0.923, z: -0.03 }),
      // Secondary rear/top knockout bushing
      createCylPart(0.018, 0.022, 0.022, 6, { x: 0.09, y: 1.568, z: -0.032 }),
    ])
  })
}

/**
 * Part 3: Exposed Interior Breaker & Busbar Architecture inside the hollow cavity.
 */
function getPooledElectricalPanelInteriorParts(
  interiorState = 'intact_breakers'
) {
  const identityMat = new THREE.Matrix4()
  const parts = []

  // Internal backplane chassis, side wiring gutters & neutral/ground terminal strips
  const backplaneGeo = getPooledPropGeometry(
    `electrical_panel:interior_chassis:${interiorState}`,
    () =>
      mergePartGeometries([
        // Recessed interior sub-panel plate
        createBoxPart(0.34, 0.5, 0.01, { x: 0, y: 1.25, z: -0.068 }),
        // Left and right terminal ground/neutral bus strips
        createBoxPart(0.018, 0.42, 0.014, { x: -0.145, y: 1.24, z: -0.056 }),
        createBoxPart(0.018, 0.42, 0.014, { x: 0.145, y: 1.24, z: -0.056 }),
        // Upper main disconnect mounting block
        createBoxPart(0.16, 0.075, 0.036, { x: 0, y: 1.44, z: -0.046 }),
        // Lower feed lug block
        createBoxPart(0.14, 0.048, 0.028, { x: 0, y: 1.03, z: -0.05 }),
      ])
  )
  parts.push({
    name: 'panel-interior',
    geometry: backplaneGeo,
    materialKey: 'darkSteel',
    castShadow: false,
    localMatrix: identityMat,
  })

  // Exposed copper/oxidized vertical busbars and stab fingers
  const busbarsGeo = getPooledPropGeometry(
    `electrical_panel:interior_busbars:${interiorState}`,
    () => {
      const busParts = [
        // Twin vertical phase busbars running down the center of the sub-panel
        createBoxPart(0.018, 0.34, 0.012, { x: -0.032, y: 1.23, z: -0.056 }),
        createBoxPart(0.018, 0.34, 0.012, { x: 0.032, y: 1.23, z: -0.056 }),
      ]
      const rowYs = [1.36, 1.31, 1.26, 1.21, 1.16, 1.11]
      for (let r = 0; r < rowYs.length; r += 1) {
        const ry = rowYs[r]
        busParts.push(
          createBoxPart(0.045, 0.012, 0.016, { x: -0.045, y: ry, z: -0.046 }),
          createBoxPart(0.045, 0.012, 0.016, { x: 0.045, y: ry, z: -0.046 })
        )
      }
      return mergePartGeometries(busParts)
    }
  )
  parts.push({
    name: 'panel-busbars',
    geometry: busbarsGeo,
    materialKey: 'rustyMetal',
    castShadow: false,
    localMatrix: identityMat,
  })

  // Molded-case circuit breaker modules & toggle switches
  const breakersGeo = getPooledPropGeometry(
    `electrical_panel:interior_breakers:${interiorState}`,
    () => {
      const breakerParts = [
        // Top main breaker toggle
        createBoxPart(0.042, 0.022, 0.024, {
          x: 0,
          y: 1.44,
          z: -0.022,
          rz: interiorState === 'intact_breakers' ? 0 : -0.25,
        }),
      ]
      const rowYs = [1.36, 1.31, 1.26, 1.21, 1.16, 1.11]
      for (let r = 0; r < rowYs.length; r += 1) {
        const ry = rowYs[r]
        for (let side = -1; side <= 1; side += 2) {
          const slotIdx = r * 2 + (side < 0 ? 0 : 1)
          if (interiorState === 'gutted_busbars' && slotIdx !== 1 && slotIdx !== 8) {
            continue
          }
          if (
            interiorState === 'tripped_missing_breakers' &&
            (slotIdx === 2 || slotIdx === 7 || slotIdx === 9)
          ) {
            continue
          }
          if (
            interiorState === 'pulled_service_loops' &&
            (slotIdx === 3 || slotIdx === 6)
          ) {
            continue
          }

          const isLoose =
            (interiorState === 'tripped_missing_breakers' && slotIdx === 4) ||
            (interiorState === 'gutted_busbars' && slotIdx === 8) ||
            (interiorState === 'pulled_service_loops' && slotIdx === 10)
          const isTripped =
            interiorState !== 'intact_breakers' && (slotIdx % 3 === 0 || isLoose)

          const bx = side * 0.068 + (isLoose ? side * 0.01 : 0)
          const by = ry + (isLoose ? -0.008 : 0)
          const bz = -0.036 + (isLoose ? 0.014 : 0)
          const brx = isLoose ? 0.22 : 0
          const brz = isLoose ? side * -0.28 : 0

          // Molded breaker body
          breakerParts.push(
            createBoxPart(0.088, 0.04, 0.038, {
              x: bx,
              y: by,
              z: bz,
              rx: brx,
              rz: brz,
            })
          )
          // Breaker toggle handle near center aisle
          const toggleX =
            side * (isTripped ? 0.042 : 0.028) + (isLoose ? side * 0.01 : 0)
          breakerParts.push(
            createBoxPart(0.022, 0.014, 0.018, {
              x: toggleX,
              y: by,
              z: bz + 0.022,
              ry: isTripped ? side * 0.35 : 0,
              rz: brz,
            })
          )
        }
      }
      return mergePartGeometries(breakerParts)
    }
  )
  parts.push({
    name: 'panel-breakers',
    geometry: breakersGeo,
    materialKey: 'cableBlack',
    castShadow: false,
    localMatrix: identityMat,
  })

  // Internal branch wire looms / pulled service conductor loops
  const loopsGeo = getPooledPropGeometry(
    `electrical_panel:interior_loops:${interiorState}`,
    () => {
      const pullZ = interiorState === 'pulled_service_loops' ? 0.032 : -0.018
      const loopA = new THREE.CatmullRomCurve3([
        new THREE.Vector3(-0.08, 1.48, -0.048),
        new THREE.Vector3(-0.13, 1.34, pullZ * 0.7),
        new THREE.Vector3(-0.11, 1.16, pullZ),
        new THREE.Vector3(-0.08, 1.01, -0.045),
      ])
      const loopB = new THREE.CatmullRomCurve3([
        new THREE.Vector3(0.07, 1.47, -0.048),
        new THREE.Vector3(0.13, 1.31, pullZ),
        new THREE.Vector3(0.09, 1.14, pullZ * 0.8),
        new THREE.Vector3(0.07, 1.0, -0.045),
      ])
      const tubeParts = [
        [new THREE.TubeGeometry(loopA, 8, 0.0085, 5, false), {}],
        [new THREE.TubeGeometry(loopB, 8, 0.0085, 5, false), {}],
      ]
      if (interiorState === 'pulled_service_loops') {
        const pulledLoopC = new THREE.CatmullRomCurve3([
          new THREE.Vector3(-0.03, 1.42, -0.035),
          new THREE.Vector3(0.04, 1.28, 0.036),
          new THREE.Vector3(-0.05, 1.15, 0.034),
          new THREE.Vector3(0.02, 1.03, -0.038),
        ])
        tubeParts.push([
          new THREE.TubeGeometry(pulledLoopC, 9, 0.0095, 5, false),
          {},
        ])
      }
      return mergePartGeometries(tubeParts)
    }
  )
  parts.push({
    name: 'panel-service-loops',
    geometry: loopsGeo,
    materialKey:
      interiorState === 'pulled_service_loops' ? 'warningYellow' : 'cableBlack',
    castShadow: false,
    localMatrix: identityMat,
  })

  return parts
}

/**
 * Part 4: Hinged or Detached Front Door + Door Hardware + Warning Plaque.
 */
function getPooledElectricalPanelDoorGeometry(
  doorVariant = 'intact',
  finishPreset = 'slate_utility_blue',
  damagePreset = 'rusted_weathered'
) {
  const key = `electrical_panel:door:${doorVariant}:${finishPreset}:${damagePreset}`
  return getPooledPropGeometry(key, () => {
    const merged = mergePartGeometries([
      // Main door slab (x from -0.205 to +0.205, y from 0.965 to 1.535, z centered at 0.056)
      createBoxPart(0.41, 0.57, 0.018, { x: 0, y: 1.25, z: 0.056 }),
      // Embossed front panel reinforcement frame
      createBoxPart(0.356, 0.51, 0.007, { x: 0, y: 1.25, z: 0.067 }),
      // Inner door stiffener channels (visible when door is open or detached)
      createBoxPart(0.32, 0.024, 0.008, { x: 0, y: 1.44, z: 0.044 }),
      createBoxPart(0.32, 0.024, 0.008, { x: 0, y: 1.06, z: 0.044 }),
    ])

    if (
      doorVariant === 'warped' ||
      doorVariant === 'detached' ||
      damagePreset === 'pried_breached' ||
      damagePreset === 'severely_detached_wrecked'
    ) {
      const pos = merged.attributes.position
      for (let i = 0; i < pos.count; i += 1) {
        const x = pos.getX(i)
        const y = pos.getY(i)
        let z = pos.getZ(i)
        // Lower-right latch corner pried/bent outward
        const rxNorm = Math.max(0, (x + 0.205) / 0.41)
        const ryNorm = Math.max(0, (1.535 - y) / 0.57)
        z += rxNorm * ryNorm * 0.012
        pos.setZ(i, z)
      }
      merged.computeVertexNormals()
    }

    return applyElectricalPanelVertexColors(
      merged,
      finishPreset,
      damagePreset,
      true
    )
  })
}

function getPooledElectricalPanelDoorHardwareGeometry(
  damagePreset = 'rusted_weathered'
) {
  const key = `electrical_panel:door_hardware:${damagePreset}`
  return getPooledPropGeometry(key, () => {
    const isBroken =
      damagePreset === 'pried_breached' ||
      damagePreset === 'torn_brackets_hanging' ||
      damagePreset === 'severely_detached_wrecked'
    return mergePartGeometries([
      // 2 cylindrical hinge knuckles along left door edge (x = -0.205, z = 0.058)
      createCylPart(0.011, 0.011, 0.052, 6, { x: -0.205, y: 1.44, z: 0.058 }),
      createCylPart(0.011, 0.011, 0.052, 6, {
        x: -0.205,
        y: 1.06,
        z: 0.058,
        rz: isBroken ? 0.24 : 0,
      }),
      // Rotary isolator switch plate & angled handle on right door face
      createBoxPart(0.064, 0.084, 0.01, { x: 0.13, y: 1.32, z: 0.072 }),
      createBoxPart(0.02, 0.054, 0.015, {
        x: 0.13,
        y: 1.33,
        z: 0.08,
        rz: isBroken ? -0.78 : -0.35,
      }),
      // Latch clasp on right edge
      createBoxPart(0.022, 0.048, 0.014, {
        x: 0.176,
        y: 1.18,
        z: 0.072,
        rz: isBroken ? 0.32 : 0,
      }),
    ])
  })
}

function getPooledElectricalPanelWarningGeometry() {
  return getPooledPropGeometry('electrical_panel:warning', () =>
    mergePartGeometries([
      createBoxPart(0.115, 0.075, 0.007, { x: -0.03, y: 1.38, z: 0.072 }),
    ])
  )
}

function resolveElectricalPanelMountingSpec(
  mountingState = 'flush_mounted',
  turnSign = 1
) {
  const s = turnSign >= 0 ? 1 : -1
  if (mountingState === 'skewed_loose_mount') {
    return {
      dx: 0.016 * s,
      dy: -0.02,
      dz: 0.015,
      rx: 0.035,
      ry: 0.025 * s,
      rz: -0.078 * s,
      groundToFloor: false,
    }
  }
  if (mountingState === 'top_pulled_away_tilted') {
    return {
      dx: 0.012 * s,
      dy: -0.032,
      dz: 0.095,
      rx: 0.29,
      ry: 0.03 * s,
      rz: -0.045 * s,
      groundToFloor: false,
    }
  }
  if (mountingState === 'side_detached_hanging') {
    return {
      dx: 0.055 * s,
      dy: -0.095,
      dz: 0.072,
      rx: 0.16,
      ry: 0.048 * s,
      rz: -0.33 * s,
      groundToFloor: false,
    }
  }
  if (mountingState === 'slumped_lower_conduit_hang') {
    return {
      dx: 0.032 * s,
      dy: -0.255,
      dz: 0.128,
      rx: 0.36,
      ry: 0.055 * s,
      rz: -0.16 * s,
      groundToFloor: false,
    }
  }
  if (mountingState === 'fallen_below_wall_cavity') {
    return {
      dx: 0.038 * s,
      dy: -1.1,
      dz: 0.15,
      rx: -0.26,
      ry: 0.11 * s,
      rz: -0.14 * s,
      groundToFloor: true,
    }
  }
  return {
    dx: 0,
    dy: 0,
    dz: 0,
    rx: 0,
    ry: 0,
    rz: 0,
    groundToFloor: false,
  }
}

function getElectricalPanelPoseTransformData(desc, hullParts, cacheKey) {
  const cached = electricalPanelPoseTransformCache.get(cacheKey)
  if (cached) return cached

  const mountingState = desc?.mountingState || 'flush_mounted'
  const doorState = desc?.doorState || 'latched_closed'
  const turnSign = desc?.turnSign >= 0 ? 1 : -1
  const mSpec = resolveElectricalPanelMountingSpec(mountingState, turnSign)

  // Rotate around canonical enclosure center (0, 1.25, -0.026), then translate by (dx, dy, dz)
  const rotMat = new THREE.Matrix4().makeRotationFromEuler(
    new THREE.Euler(mSpec.rx, mSpec.ry, mSpec.rz, 'YXZ')
  )
  const baseMat = new THREE.Matrix4()
    .makeTranslation(mSpec.dx, 1.25 + mSpec.dy, -0.026 + mSpec.dz)
    .multiply(rotMat)
    .multiply(new THREE.Matrix4().makeTranslation(0, -1.25, 0.026))

  const tmpMat = new THREE.Matrix4()
  const v = new THREE.Vector3()
  let minX = Infinity
  let maxX = -Infinity
  let minY = Infinity
  let maxY = -Infinity
  let minZ = Infinity
  let maxZ = -Infinity

  for (let i = 0; i < hullParts.length; i += 1) {
    const part = hullParts[i]
    tmpMat.multiplyMatrices(baseMat, part.localMatrix)
    const posAttr = part.geometry.attributes.position
    for (let k = 0; k < posAttr.count; k += 1) {
      v.fromBufferAttribute(posAttr, k).applyMatrix4(tmpMat)
      if (v.x < minX) minX = v.x
      if (v.x > maxX) maxX = v.x
      if (v.y < minY) minY = v.y
      if (v.y > maxY) maxY = v.y
      if (v.z < minZ) minZ = v.z
      if (v.z > maxZ) maxZ = v.z
    }
  }

  const footprint = getElectricalPanelFootprintSpec(
    mountingState,
    doorState,
    turnSign,
    true
  )

  let shiftX = 0
  let shiftY = 0
  let shiftZ = 0

  if (mSpec.groundToFloor && Number.isFinite(minY)) {
    shiftY = -minY
  } else if (Number.isFinite(minY) && minY < 0.04) {
    shiftY = 0.04 - minY
  }

  // Keep strictly inside the validated OBB footprint and in front of the wall plane (z >= -0.098)
  const wallLimitZ = Math.max(footprint.minZ + 0.002, -0.098)
  if (minZ + shiftZ < wallLimitZ) {
    shiftZ = wallLimitZ - minZ
  }
  if (maxZ + shiftZ > footprint.maxZ - 0.003) {
    shiftZ = footprint.maxZ - 0.003 - maxZ
  }
  if (minX + shiftX < footprint.minX + 0.003) {
    shiftX = footprint.minX + 0.003 - minX
  }
  if (maxX + shiftX > footprint.maxX - 0.003) {
    shiftX = footprint.maxX - 0.003 - maxX
  }

  const poseMat = new THREE.Matrix4()
    .makeTranslation(shiftX, shiftY, shiftZ)
    .multiply(baseMat)

  const result = {
    poseMat,
    bounds: {
      minX: minX + shiftX,
      maxX: maxX + shiftX,
      minY: minY + shiftY,
      maxY: maxY + shiftY,
      minZ: minZ + shiftZ,
      maxZ: maxZ + shiftZ,
    },
  }
  electricalPanelPoseTransformCache.set(cacheKey, result)
  return result
}

/**
 * Part 5: Coherent Cavity-to-Enclosure Tether Cables & Lower Cable Drops.
 * Connects the stationary wall cavity conduit ports to the exact transformed enclosure ports.
 */
function getPooledElectricalPanelWiringGeometry(
  mountingState = 'flush_mounted',
  wiringState = 'intact_bottom_drops',
  turnSign = 1,
  poseMat = new THREE.Matrix4(),
  footprint = null
) {
  const s = turnSign >= 0 ? 1 : -1
  const key = `electrical_panel:wiring:${mountingState}:${wiringState}:${s}`
  return getPooledPropGeometry(key, () => {
    const minAllowedZ = footprint ? Math.max(footprint.minZ + 0.022, -0.078) : -0.078
    const maxAllowedZ = footprint ? footprint.maxZ - 0.022 : 0.34
    const minAllowedX = footprint ? footprint.minX + 0.022 : -0.34
    const maxAllowedX = footprint ? footprint.maxX - 0.022 : 0.34

    const clampPt = (pt, minFloorY = 0.018) =>
      new THREE.Vector3(
        clamp(pt.x, minAllowedX, maxAllowedX),
        Math.max(minFloorY, pt.y),
        clamp(pt.z, minAllowedZ, maxAllowedZ)
      )

    const tubeParts = []

    // 1. Stationary wall cavity to displaced enclosure tether cables (for non-flush states)
    if (mountingState !== 'flush_mounted') {
      const cavityTopA = new THREE.Vector3(-0.09, 1.51, -0.078)
      const cavityTopB = new THREE.Vector3(0.07, 1.46, -0.078)
      const cavityBotC = new THREE.Vector3(0.05, 1.02, -0.078)

      const encTopA = clampPt(
        new THREE.Vector3(-0.09, 1.585, -0.028).applyMatrix4(poseMat),
        0.04
      )
      const encRearB = clampPt(
        new THREE.Vector3(0.07, 1.47, -0.072).applyMatrix4(poseMat),
        0.04
      )
      const encRearC = clampPt(
        new THREE.Vector3(0.04, 0.99, -0.072).applyMatrix4(poseMat),
        0.04
      )

      const sagA =
        wiringState === 'tangled_hanging_looms'
          ? 0.065
          : wiringState === 'severed_dangling_whips'
            ? 0.045
            : 0.018
      const midA = clampPt(
        new THREE.Vector3(
          (cavityTopA.x + encTopA.x) * 0.5 - 0.015 * s,
          (cavityTopA.y + encTopA.y) * 0.5 - sagA,
          Math.max(cavityTopA.z, encTopA.z) + 0.015
        ),
        0.03
      )
      const curveTetherA = new THREE.CatmullRomCurve3([
        cavityTopA,
        midA,
        encTopA,
      ])
      tubeParts.push([
        new THREE.TubeGeometry(curveTetherA, 8, 0.014, 5, false),
        {},
      ])

      const midB = clampPt(
        new THREE.Vector3(
          (cavityTopB.x + encRearB.x) * 0.5 + 0.02 * s,
          (cavityTopB.y + encRearB.y) * 0.5 - sagA * 1.2,
          (cavityTopB.z + encRearB.z) * 0.5 + 0.02
        ),
        0.03
      )
      const curveTetherB = new THREE.CatmullRomCurve3([
        cavityTopB,
        midB,
        encRearB,
      ])
      tubeParts.push([
        new THREE.TubeGeometry(curveTetherB, 8, 0.011, 5, false),
        {},
      ])

      if (
        wiringState === 'stretched_cavity_tethers' ||
        wiringState === 'tangled_hanging_looms' ||
        mountingState === 'slumped_lower_conduit_hang' ||
        mountingState === 'fallen_below_wall_cavity'
      ) {
        const midC = clampPt(
          new THREE.Vector3(
            (cavityBotC.x + encRearC.x) * 0.5 - 0.025 * s,
            (cavityBotC.y + encRearC.y) * 0.5 - 0.04,
            (cavityBotC.z + encRearC.z) * 0.5 + 0.022
          ),
          0.025
        )
        const curveTetherC = new THREE.CatmullRomCurve3([
          cavityBotC,
          midC,
          encRearC,
        ])
        tubeParts.push([
          new THREE.TubeGeometry(curveTetherC, 8, 0.01, 5, false),
          {},
        ])
      }
    }

    // 2. Lower gland cable drops / tangled looms / severed whips from displaced enclosure bottom glands
    const glandA = clampPt(
      new THREE.Vector3(0.08, 0.915, -0.025).applyMatrix4(poseMat),
      0.022
    )
    const glandB = clampPt(
      new THREE.Vector3(-0.11, 0.915, -0.03).applyMatrix4(poseMat),
      0.022
    )

    if (mountingState === 'fallen_below_wall_cavity') {
      // Floor-resting cable whips curving out from the fallen panel glands along the floor
      const whipA = new THREE.CatmullRomCurve3([
        glandA,
        clampPt(
          new THREE.Vector3(glandA.x + 0.08 * s, glandA.y * 0.45, glandA.z + 0.04),
          0.018
        ),
        clampPt(
          new THREE.Vector3(glandA.x + 0.14 * s, 0.018, glandA.z + 0.07),
          0.018
        ),
      ])
      const whipB = new THREE.CatmullRomCurve3([
        glandB,
        clampPt(
          new THREE.Vector3(glandB.x - 0.07 * s, glandB.y * 0.45, glandB.z + 0.035),
          0.018
        ),
        clampPt(
          new THREE.Vector3(glandB.x - 0.12 * s, 0.018, glandB.z + 0.06),
          0.018
        ),
      ])
      tubeParts.push(
        [new THREE.TubeGeometry(whipA, 7, 0.014, 5, false), {}],
        [new THREE.TubeGeometry(whipB, 7, 0.011, 5, false), {}]
      )
    } else {
      const dropLen =
        wiringState === 'severed_dangling_whips'
          ? 0.34
          : wiringState === 'tangled_hanging_looms'
            ? 0.48
            : 0.45
      const curveDropA = new THREE.CatmullRomCurve3([
        glandA,
        clampPt(
          new THREE.Vector3(glandA.x + 0.03, glandA.y - dropLen * 0.34, glandA.z + 0.025),
          0.02
        ),
        clampPt(
          new THREE.Vector3(glandA.x + 0.065, glandA.y - dropLen * 0.72, glandA.z - 0.005),
          0.02
        ),
        clampPt(
          new THREE.Vector3(
            glandA.x + (wiringState === 'severed_dangling_whips' ? 0.09 : 0.01),
            glandA.y - dropLen,
            glandA.z - (wiringState === 'severed_dangling_whips' ? -0.02 : 0.025)
          ),
          0.02
        ),
      ])
      const curveDropB = new THREE.CatmullRomCurve3([
        glandB,
        clampPt(
          new THREE.Vector3(glandB.x - 0.03, glandB.y - dropLen * 0.32, glandB.z + 0.025),
          0.02
        ),
        clampPt(
          new THREE.Vector3(glandB.x + 0.01, glandB.y - dropLen * 0.68, glandB.z - 0.01),
          0.02
        ),
        clampPt(
          new THREE.Vector3(
            glandB.x - (wiringState === 'severed_dangling_whips' ? 0.08 : 0.04),
            glandB.y - dropLen * 0.93,
            glandB.z - 0.025
          ),
          0.02
        ),
      ])
      tubeParts.push(
        [new THREE.TubeGeometry(curveDropA, 8, 0.015, 5, false), {}],
        [new THREE.TubeGeometry(curveDropB, 7, 0.012, 5, false), {}]
      )

      if (wiringState === 'tangled_hanging_looms') {
        const crossLoop = new THREE.CatmullRomCurve3([
          glandA,
          clampPt(
            new THREE.Vector3(
              (glandA.x + glandB.x) * 0.5 + 0.04,
              glandA.y - 0.24,
              Math.max(glandA.z, glandB.z) + 0.045
            ),
            0.03
          ),
          glandB,
        ])
        tubeParts.push([
          new THREE.TubeGeometry(crossLoop, 8, 0.01, 5, false),
          {},
        ])
      }
    }

    const merged = mergePartGeometries(tubeParts)
    merged.computeBoundingBox()
    if (merged.boundingBox && merged.boundingBox.min.y < 0.002) {
      merged.translate(0, 0.002 - merged.boundingBox.min.y, 0)
    }
    return merged
  })
}

function getElectricalPanelDetachedDoorFitData(
  leanWall = false,
  finishPreset = 'slate_utility_blue',
  damagePreset = 'rusted_weathered'
) {
  const key = `electrical_panel:det_door:${leanWall ? 'lean' : 'flat'}:${damagePreset}`
  const cached = electricalPanelDetachedDoorCache.get(key)
  if (cached) return cached

  const doorGeo = getPooledElectricalPanelDoorGeometry(
    'detached',
    finishPreset,
    damagePreset
  )
  const hwGeo = getPooledElectricalPanelDoorHardwareGeometry(damagePreset)
  const warnGeo = getPooledElectricalPanelWarningGeometry()
  const geos = [doorGeo, hwGeo, warnGeo]

  // Lay lengthwise along the wall (ry = PI/2) so the 0.57m span aligns with X and 0.41m aligns with Z
  const rotEuler = leanWall
    ? new THREE.Euler(-1.12, Math.PI * 0.5, 0.06, 'YXZ')
    : new THREE.Euler(-Math.PI * 0.5 + 0.04, Math.PI * 0.5, 0.03, 'YXZ')
  const rotMat = new THREE.Matrix4().makeRotationFromEuler(rotEuler)
  const v = new THREE.Vector3()
  let minX = Infinity
  let maxX = -Infinity
  let minY = Infinity
  let maxY = -Infinity
  let minZ = Infinity
  let maxZ = -Infinity

  for (let g = 0; g < geos.length; g += 1) {
    const posAttr = geos[g].attributes.position
    for (let k = 0; k < posAttr.count; k += 1) {
      v.fromBufferAttribute(posAttr, k).applyMatrix4(rotMat)
      if (v.x < minX) minX = v.x
      if (v.x > maxX) maxX = v.x
      if (v.y < minY) minY = v.y
      if (v.y > maxY) maxY = v.y
      if (v.z < minZ) minZ = v.z
      if (v.z > maxZ) maxZ = v.z
    }
  }

  const shiftX = -(minX + maxX) * 0.5
  const shiftY = -minY
  const shiftZ = -(minZ + maxZ) * 0.5
  const localFitMat = new THREE.Matrix4()
    .makeTranslation(shiftX, shiftY, shiftZ)
    .multiply(rotMat)

  const result = {
    localFitMat,
    bounds: {
      minX: minX + shiftX,
      maxX: maxX + shiftX,
      minY: 0,
      maxY: maxY + shiftY,
      minZ: minZ + shiftZ,
      maxZ: maxZ + shiftZ,
    },
  }
  electricalPanelDetachedDoorCache.set(key, result)
  return result
}

function getElectricalPanelDescriptorParts(desc = null) {
  const mountingState = desc?.mountingState || 'flush_mounted'
  const wallCavityState =
    desc?.wallCavityState ||
    (mountingState === 'flush_mounted'
      ? 'none_concealed'
      : mountingState === 'skewed_loose_mount'
        ? 'cracked_plaster_scar'
        : 'recessed_masonry_cavity')
  const doorState = desc?.doorState || 'latched_closed'
  const damagePreset = desc?.damagePreset || 'rusted_weathered'
  const interiorState = desc?.interiorState || 'intact_breakers'
  const wiringState = desc?.wiringState || 'intact_bottom_drops'
  const finishPreset = desc?.finishPreset || 'slate_utility_blue'
  const turnSign = desc?.turnSign >= 0 ? 1 : -1

  const identityMat = new THREE.Matrix4()
  const parts = []

  // 1. Stationary wall cavity / recessed mounting assembly (never transformed by poseMat)
  const cavityParts = getPooledElectricalPanelWallCavityParts(wallCavityState)
  for (let i = 0; i < cavityParts.length; i += 1) {
    parts.push(cavityParts[i])
  }

  // 2. Hollow electrical panel enclosure & interior breaker architecture
  const enclosureParts = []
  const hullParts = []

  const enclosureEntry = {
    name: 'panel-enclosure',
    geometry: getPooledElectricalPanelEnclosureGeometry(
      damagePreset,
      finishPreset
    ),
    materialKey: 'panelPaint',
    castShadow: true,
    localMatrix: identityMat,
  }
  enclosureParts.push(enclosureEntry)
  hullParts.push(enclosureEntry)

  const encHardwareEntry = {
    name: 'panel-hardware',
    geometry: getPooledElectricalPanelEnclosureHardwareGeometry(damagePreset),
    materialKey: 'rustyMetal',
    castShadow: false,
    localMatrix: identityMat,
  }
  enclosureParts.push(encHardwareEntry)
  hullParts.push(encHardwareEntry)

  const interiorParts = getPooledElectricalPanelInteriorParts(interiorState)
  for (let i = 0; i < interiorParts.length; i += 1) {
    enclosureParts.push(interiorParts[i])
  }

  // 3. Articulated hinged door (when attached to enclosure)
  let doorKey = 'detached'
  if (doorState !== 'detached_door_below') {
    const doorAngle = Number.isFinite(desc?.doorAngle)
      ? desc.doorAngle
      : doorState === 'ajar_unlatched'
        ? 0.314
        : doorState === 'half_open'
          ? 1.012
          : doorState === 'wide_open'
            ? 1.833
            : doorState === 'crooked_hinge_door'
              ? 0.663
              : 0
    const isCrooked =
      Boolean(desc?.doorCrooked) || doorState === 'crooked_hinge_door'
    const isWarped =
      isCrooked ||
      Boolean(desc?.doorBent) ||
      damagePreset === 'pried_breached' ||
      damagePreset === 'severely_detached_wrecked'

    const doorRotMat = new THREE.Matrix4().makeRotationFromEuler(
      new THREE.Euler(
        isCrooked ? 0.065 : 0,
        -doorAngle,
        isCrooked ? -0.105 : 0,
        'YXZ'
      )
    )
    const doorMat = new THREE.Matrix4()
      .makeTranslation(-0.205, 1.25 + (isCrooked ? -0.018 : 0), 0.058)
      .multiply(doorRotMat)
      .multiply(new THREE.Matrix4().makeTranslation(0.205, -1.25, -0.058))

    const doorEntry = {
      name: 'panel-door',
      geometry: getPooledElectricalPanelDoorGeometry(
        isWarped ? 'warped' : 'intact',
        finishPreset,
        damagePreset
      ),
      materialKey: 'panelPaint',
      castShadow: true,
      localMatrix: doorMat,
    }
    enclosureParts.push(doorEntry)
    hullParts.push(doorEntry)

    const doorHwEntry = {
      name: 'panel-door-hardware',
      geometry: getPooledElectricalPanelDoorHardwareGeometry(damagePreset),
      materialKey: 'rustyMetal',
      castShadow: false,
      localMatrix: doorMat,
    }
    enclosureParts.push(doorHwEntry)
    hullParts.push(doorHwEntry)

    const warnEntry = {
      name: 'panel-warning',
      geometry: getPooledElectricalPanelWarningGeometry(),
      materialKey: 'warningYellow',
      castShadow: false,
      localMatrix: doorMat,
    }
    enclosureParts.push(warnEntry)
    hullParts.push(warnEntry)

    doorKey = `${doorState}:${doorAngle.toFixed(3)}:${isCrooked ? 1 : 0}`
  }

  // 4. Compute unified pose transform M_pose for the enclosure assembly
  const poseCacheKey = [
    mountingState,
    damagePreset,
    doorKey,
    turnSign,
  ].join(':')
  const { poseMat } = getElectricalPanelPoseTransformData(
    desc,
    hullParts,
    poseCacheKey
  )

  for (let i = 0; i < enclosureParts.length; i += 1) {
    const ep = enclosureParts[i]
    parts.push({
      name: ep.name,
      geometry: ep.geometry,
      materialKey: ep.materialKey,
      castShadow: ep.castShadow,
      localMatrix: new THREE.Matrix4().multiplyMatrices(poseMat, ep.localMatrix),
    })
  }

  // 5. Coherent cavity-to-enclosure tether cables and lower cable drops
  const footprint = getElectricalPanelFootprintSpec(
    mountingState,
    doorState,
    turnSign,
    true
  )
  const wiringGeo = getPooledElectricalPanelWiringGeometry(
    mountingState,
    wiringState,
    turnSign,
    poseMat,
    footprint
  )
  parts.push({
    name: 'panel-cables',
    geometry: wiringGeo,
    materialKey: 'cableBlack',
    castShadow: false,
    localMatrix: identityMat,
  })

  // 6. Independently grounded detached door below the panel (min.y === 0.0000m)
  if (doorState === 'detached_door_below') {
    const detDoor = desc?.detachedDoorPlacement || {
      offsetX: 0.06 * turnSign,
      offsetZ: mountingState === 'fallen_below_wall_cavity' ? 0.32 : 0.16,
      yaw: 0.12 * turnSign,
      leanWall: false,
    }
    const fitData = getElectricalPanelDetachedDoorFitData(
      Boolean(detDoor.leanWall),
      finishPreset,
      damagePreset
    )
    const clampedYaw = clamp(
      Number.isFinite(detDoor.yaw) ? detDoor.yaw : 0,
      -0.16,
      0.16
    )
    const rawHalfX = Math.max(
      Math.abs(fitData.bounds.minX),
      Math.abs(fitData.bounds.maxX)
    )
    const rawHalfZ = Math.max(
      Math.abs(fitData.bounds.minZ),
      Math.abs(fitData.bounds.maxZ)
    )
    const absCos = Math.abs(Math.cos(clampedYaw))
    const absSin = Math.abs(Math.sin(clampedYaw))
    const halfSpanX = rawHalfX * absCos + rawHalfZ * absSin + 0.008
    const halfSpanZ = rawHalfX * absSin + rawHalfZ * absCos + 0.008
    const clampedX = clamp(
      Number.isFinite(detDoor.offsetX) ? detDoor.offsetX : 0,
      footprint.minX + halfSpanX,
      footprint.maxX - halfSpanX
    )
    const clampedZ = clamp(
      Number.isFinite(detDoor.offsetZ) ? detDoor.offsetZ : 0.16,
      Math.max(footprint.minZ + halfSpanZ, -0.095 + halfSpanZ),
      footprint.maxZ - halfSpanZ
    )

    const detPlaceMat = new THREE.Matrix4().compose(
      new THREE.Vector3(clampedX, 0, clampedZ),
      new THREE.Quaternion().setFromAxisAngle(_propUpAxis, clampedYaw),
      new THREE.Vector3(1, 1, 1)
    )
    const finalDetMat = new THREE.Matrix4().multiplyMatrices(
      detPlaceMat,
      fitData.localFitMat
    )

    parts.push({
      name: 'panel-detached-door',
      geometry: getPooledElectricalPanelDoorGeometry(
        'detached',
        finishPreset,
        damagePreset
      ),
      materialKey: 'panelPaint',
      castShadow: true,
      localMatrix: finalDetMat,
    })
    parts.push({
      name: 'panel-door-hardware',
      geometry: getPooledElectricalPanelDoorHardwareGeometry(damagePreset),
      materialKey: 'rustyMetal',
      castShadow: false,
      localMatrix: finalDetMat,
    })
    parts.push({
      name: 'panel-warning',
      geometry: getPooledElectricalPanelWarningGeometry(),
      materialKey: 'warningYellow',
      castShadow: false,
      localMatrix: finalDetMat,
    })
  }

  return parts
}

function buildElectricalPanel(
  materials = getEnvironmentalPropMaterials(),
  desc = null
) {
  const group = new THREE.Group()
  group.name = 'prop-electrical-panel'
  const parts = getElectricalPanelDescriptorParts(desc)
  for (let i = 0; i < parts.length; i += 1) {
    const part = parts[i]
    const mat =
      materials[part.materialKey] || materials.panelPaint || materials.darkSteel
    const mesh = makePropMesh(part.geometry, mat, part.name)
    mesh.castShadow = Boolean(part.castShadow)
    mesh.applyMatrix4(part.localMatrix)
    group.add(mesh)
  }
  return group
}

const debrisPileLayoutCache = new Map()
const _debrisIdentityMat = new THREE.Matrix4()

const DEBRIS_FINISH_PALETTES = Object.freeze({
  dark_damp_concrete: {
    concrete: [0.155, 0.205, 0.278],
    masonry: [0.18, 0.228, 0.296],
    plaster: [0.228, 0.268, 0.322],
    mortar: [0.195, 0.225, 0.266],
    scree: [0.168, 0.206, 0.258],
  },
  soot_charred_masonry: {
    concrete: [0.122, 0.152, 0.202],
    masonry: [0.145, 0.178, 0.228],
    plaster: [0.188, 0.214, 0.254],
    mortar: [0.162, 0.184, 0.218],
    scree: [0.135, 0.158, 0.196],
  },
  aged_grey_mortar: {
    concrete: [0.182, 0.232, 0.3],
    masonry: [0.208, 0.254, 0.316],
    plaster: [0.258, 0.286, 0.324],
    mortar: [0.224, 0.248, 0.282],
    scree: [0.196, 0.224, 0.264],
  },
  oxidized_dust_plaster: {
    concrete: [0.178, 0.218, 0.272],
    masonry: [0.212, 0.238, 0.278],
    plaster: [0.264, 0.262, 0.268],
    mortar: [0.228, 0.224, 0.232],
    scree: [0.192, 0.204, 0.228],
  },
})

function hashStringToSeedInt(str) {
  let h = 2166136261 >>> 0
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i)
    h = Math.imul(h, 16777619) >>> 0
  }
  return (h % 900000) + 10001
}

function clampVertexToDebrisObb(geo, obb, pad = 0.012) {
  const pos = geo.attributes.position
  const cosY = Math.cos(obb.yaw || 0)
  const sinY = Math.sin(obb.yaw || 0)
  const maxU = Math.max(0.02, obb.halfW - pad)
  const maxV = Math.max(0.02, obb.halfD - pad)

  let minY = Infinity
  for (let i = 0; i < pos.count; i += 1) {
    const x = pos.getX(i)
    const y = pos.getY(i)
    const z = pos.getZ(i)
    const dx = x - obb.x
    const dz = z - obb.z
    const u = clamp(dx * cosY - dz * sinY, -maxU, maxU)
    const v = clamp(dx * sinY + dz * cosY, -maxV, maxV)
    const wx = obb.x + u * cosY + v * sinY
    const wz = obb.z - u * sinY + v * cosY
    pos.setXYZ(i, wx, y, wz)
    if (y < minY) minY = y
  }
  if (Number.isFinite(minY) && Math.abs(minY) > 1e-6) {
    geo.translate(0, -minY, 0)
  }
}

function applyDebrisMasonryVertexColors(geo, baseRgb, seed) {
  geo.computeBoundingBox()
  const pos = geo.attributes.position
  const minY = geo.boundingBox ? geo.boundingBox.min.y : 0
  const spanY = Math.max(0.01, (geo.boundingBox ? geo.boundingBox.max.y : 0.1) - minY)
  const colors = new Float32Array(pos.count * 3)
  const cTmp = new THREE.Color()

  for (let i = 0; i < pos.count; i += 1) {
    const y = pos.getY(i)
    const hNorm = clamp((y - minY) / spanY, 0, 1)
    const facetJitter = (hash2i(i, 17, seed) - 0.5) * 0.11
    const dustMix = (hash2i(i, 31, seed) - 0.5) * 0.06
    const shade = 0.84 + hNorm * 0.21 + facetJitter
    const r = clamp(baseRgb[0] * shade + dustMix, 0.06, 0.42)
    const g = clamp(baseRgb[1] * shade + dustMix * 0.9, 0.07, 0.44)
    const b = clamp(baseRgb[2] * shade + dustMix * 0.75, 0.08, 0.48)
    cTmp.setRGB(r, g, b, THREE.SRGBColorSpace)
    colors[i * 3] = cTmp.r
    colors[i * 3 + 1] = cTmp.g
    colors[i * 3 + 2] = cTmp.b
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3))
}

function createGroundedDebrisChunkPiece(seed, rx, ry, rz, baseRgb, obb, uNorm, vNorm, rotOpts = {}) {
  const safeRx = clamp(rx, 0.008, 0.215)
  const safeRz = clamp(rz, 0.008, 0.215)
  const safeRy = clamp(ry, 0.008, 0.218)
  const geo = createIrregularConcreteGeometry(seed, safeRx, safeRy, safeRz)

  const rxA = rotOpts.rx || 0
  const ryA = rotOpts.ry || 0
  const rzA = rotOpts.rz || 0
  if (rxA !== 0 || ryA !== 0 || rzA !== 0) {
    _partEuler.set(rxA, ryA, rzA, 'XYZ')
    _partQuat.setFromEuler(_partEuler)
    _partMat4.makeRotationFromQuaternion(_partQuat)
    geo.applyMatrix4(_partMat4)
  }

  geo.computeBoundingBox()
  if (geo.boundingBox) {
    const curMinY = geo.boundingBox.min.y
    const curMaxY = geo.boundingBox.max.y
    const curH = curMaxY - curMinY
    if (curH > 0.236) {
      const sy = 0.236 / curH
      geo.scale(1, sy, 1)
      geo.computeBoundingBox()
    }
    geo.translate(0, -geo.boundingBox.min.y, 0)
  }

  const elemR = Math.max(safeRx, safeRz) * 1.08 + 0.016
  const availU = Math.max(0.015, obb.halfW - elemR)
  const availV = Math.max(0.015, obb.halfD - elemR)
  const u = clamp(uNorm, -1, 1) * availU
  const v = clamp(vNorm, -1, 1) * availV
  const cosY = Math.cos(obb.yaw || 0)
  const sinY = Math.sin(obb.yaw || 0)
  const px = obb.x + u * cosY + v * sinY
  const pz = obb.z - u * sinY + v * cosY

  geo.translate(px, 0, pz)
  clampVertexToDebrisObb(geo, obb, 0.01)
  geo.computeVertexNormals()
  applyDebrisMasonryVertexColors(geo, baseRgb, seed)
  return [geo, {}]
}

function createGroundedDebrisSlabPiece(seed, rx, thickness, rz, baseRgb, obb, uNorm, vNorm, rotOpts = {}) {
  const safeThickness = clamp(thickness, 0.014, 0.038)
  const safeRx = clamp(rx, 0.055, 0.175)
  const safeRz = clamp(rz, 0.05, 0.155)
  const sides = 6
  const baseRing = []
  const topRing = []

  for (let i = 0; i < sides; i += 1) {
    const angle = (i / sides) * Math.PI * 2 + (hash2i(i, 1, seed) - 0.5) * 0.34
    const radBot = 0.74 + hash2i(i, 2, seed) * 0.3
    const radTop = radBot * (0.88 + hash2i(i, 3, seed) * 0.12)
    const hTop = safeThickness * (0.86 + hash2i(i, 4, seed) * 0.22)
    const cos = Math.cos(angle)
    const sin = Math.sin(angle)
    baseRing.push([cos * safeRx * radBot, 0, sin * safeRz * radBot])
    topRing.push([cos * safeRx * radTop, hTop, sin * safeRz * radTop])
  }

  const centerBot = [0, 0, 0]
  const centerTop = [0, safeThickness, 0]
  const positions = []
  const normals = []
  const uvs = []
  const indices = []

  const pushV = (pt, nx, ny, nz) => {
    const idx = positions.length / 3
    positions.push(pt[0], pt[1], pt[2])
    normals.push(nx, ny, nz)
    uvs.push(pt[0] * 1.8 + 0.5, pt[2] * 1.8 + 0.5)
    return idx
  }

  const botCenterIdx = pushV(centerBot, 0, -1, 0)
  const botRingIdx = []
  for (let i = 0; i < sides; i += 1) {
    botRingIdx.push(pushV(baseRing[i], 0, -1, 0))
  }
  for (let i = 0; i < sides; i += 1) {
    indices.push(botCenterIdx, botRingIdx[i], botRingIdx[(i + 1) % sides])
  }

  const pushTri = (a, b, c) => {
    const ux = b[0] - a[0]
    const uy = b[1] - a[1]
    const uz = b[2] - a[2]
    const vx = c[0] - a[0]
    const vy = c[1] - a[1]
    const vz = c[2] - a[2]
    let nx = uy * vz - uz * vy
    let ny = uz * vx - ux * vz
    let nz = ux * vy - uy * vx
    const len = Math.hypot(nx, ny, nz) || 1
    nx /= len
    ny /= len
    nz /= len
    const ia = pushV(a, nx, ny, nz)
    const ib = pushV(b, nx, ny, nz)
    const ic = pushV(c, nx, ny, nz)
    indices.push(ia, ib, ic)
  }

  for (let i = 0; i < sides; i += 1) {
    const next = (i + 1) % sides
    pushTri(centerTop, topRing[next], topRing[i])
    pushTri(baseRing[i], topRing[i], topRing[next])
    pushTri(baseRing[i], topRing[next], baseRing[next])
  }

  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3))
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2))
  geo.setIndex(indices)

  const rxA = clamp(rotOpts.rx || 0, -0.22, 0.22)
  const ryA = rotOpts.ry || 0
  const rzA = clamp(rotOpts.rz || 0, -0.22, 0.22)
  if (rxA !== 0 || ryA !== 0 || rzA !== 0) {
    _partEuler.set(rxA, ryA, rzA, 'XYZ')
    _partQuat.setFromEuler(_partEuler)
    _partMat4.makeRotationFromQuaternion(_partQuat)
    geo.applyMatrix4(_partMat4)
  }

  geo.computeBoundingBox()
  if (geo.boundingBox) {
    geo.translate(0, -geo.boundingBox.min.y, 0)
  }

  const elemR = Math.max(safeRx, safeRz) * 1.08 + 0.016
  const availU = Math.max(0.015, obb.halfW - elemR)
  const availV = Math.max(0.015, obb.halfD - elemR)
  const u = clamp(uNorm, -1, 1) * availU
  const v = clamp(vNorm, -1, 1) * availV
  const cosY = Math.cos(obb.yaw || 0)
  const sinY = Math.sin(obb.yaw || 0)
  const px = obb.x + u * cosY + v * sinY
  const pz = obb.z - u * sinY + v * cosY

  geo.translate(px, 0, pz)
  clampVertexToDebrisObb(geo, obb, 0.01)
  geo.computeVertexNormals()
  applyDebrisMasonryVertexColors(geo, baseRgb, seed)
  return [geo, {}]
}

function getDebrisPileDescriptorParts(desc = null) {
  const spreadPattern = desc?.spreadPattern || desc?.variant || 'elongated_wall_strip'
  const footprintScale = desc?.footprintScale || 'medium_1_tile'
  const densityPreset = desc?.densityPreset || 'moderate_rubble'
  const compositionTheme = desc?.compositionTheme || 'broken_concrete_plaster'
  const finishPreset = desc?.finishPreset || 'dark_damp_concrete'
  const turnSign = desc?.turnSign === -1 ? -1 : 1
  const clusterVariant = Number.isInteger(desc?.clusterVariant)
    ? clamp(desc.clusterVariant, 0, 3)
    : 0

  const cacheKey = `${spreadPattern}:${footprintScale}:${densityPreset}:${compositionTheme}:${finishPreset}:${turnSign}:${clusterVariant}`
  let cached = debrisPileLayoutCache.get(cacheKey)
  if (cached) {
    return cached
  }

  const footSpec = getDebrisPileFootprintSpec(spreadPattern, footprintScale, turnSign)
  const obbs = footSpec.obbSpecs
  const palette =
    DEBRIS_FINISH_PALETTES[finishPreset] || DEBRIS_FINISH_PALETTES.dark_damp_concrete
  const baseSeed = hashStringToSeedInt(cacheKey)

  const scaleMult =
    footprintScale === 'large_1p5_tile'
      ? 1.35
      : footprintScale === 'medium_1_tile'
        ? 1.0
        : 0.72
  const densityMult =
    densityPreset === 'heavy_masonry_fall'
      ? 1.28
      : densityPreset === 'dense_collapse'
        ? 1.12
        : densityPreset === 'sparse_scatter'
          ? 0.78
          : 0.95

  // Main chunks (radius 0.14-0.22m, height 0.16-0.24m max) + medium masonry + mortar clusters
  const mainChunkCount = Math.max(
    5,
    Math.min(14, Math.round(7 * scaleMult * densityMult))
  )
  const medFragmentCount = Math.max(
    8,
    Math.min(24, Math.round(13 * scaleMult * densityMult))
  )
  const mortarClusterCount = Math.max(
    6,
    Math.min(18, Math.round(10 * scaleMult * densityMult))
  )
  const slabCount = Math.max(
    5,
    Math.min(
      16,
      Math.round(
        (compositionTheme === 'spalled_wall_slabs_mortar' ||
        compositionTheme === 'crumbled_ceiling_plaster'
          ? 10
          : 7) *
          scaleMult *
          densityMult
      )
    )
  )
  // 15-35 perimeter scree chips (radius 0.008-0.055m) adjusted by density
  const screeChipCount =
    densityPreset === 'heavy_masonry_fall'
      ? 34
      : densityPreset === 'dense_collapse'
        ? 28
        : densityPreset === 'moderate_rubble'
          ? 22
          : 16

  const chunksGeo = getPooledPropGeometry(`debris_pile:chunks:${cacheKey}`, () => {
    const specs = []

    // 1. Underlying main rubble chunks (radius 0.14-0.215m, height 0.16-0.235m)
    for (let i = 0; i < mainChunkCount; i += 1) {
      const pieceSeed = baseSeed + i * 131 + 17
      const obb = obbs[i % obbs.length]
      const rx = 0.142 + hash2i(i, 1, pieceSeed) * 0.072
      const rz = 0.14 + hash2i(i, 2, pieceSeed) * 0.074
      const ry = 0.162 + hash2i(i, 3, pieceSeed) * 0.058
      let uNorm = (hash2i(i, 4, pieceSeed) - 0.5) * 1.48
      let vNorm = -0.78 + hash2i(i, 5, pieceSeed) * 1.32
      if (i < obbs.length) {
        uNorm = i === 0 ? 0 : (i % 2 === 1 ? -0.68 : 0.68) * turnSign
        vNorm = -0.35 + (i % 3) * 0.28
      }
      const ryA = (hash2i(i, 6, pieceSeed) - 0.5) * Math.PI * 2
      const colorRgb = i % 3 === 0 ? palette.concrete : palette.masonry
      specs.push(
        createGroundedDebrisChunkPiece(pieceSeed, rx, ry, rz, colorRgb, obb, uNorm, vNorm, {
          ry: ryA,
        })
      )
    }

    // 2. Medium broken concrete, plaster, and masonry fragments (radius 0.075-0.135m, height 0.065-0.145m)
    for (let i = 0; i < medFragmentCount; i += 1) {
      const pieceSeed = baseSeed + 2000 + i * 149
      const obb = obbs[(i + 1) % obbs.length]
      const rx = 0.076 + hash2i(i, 1, pieceSeed) * 0.058
      const rz = 0.074 + hash2i(i, 2, pieceSeed) * 0.058
      const ry = 0.066 + hash2i(i, 3, pieceSeed) * 0.076
      let uNorm = (hash2i(i, 4, pieceSeed) - 0.5) * 1.82
      let vNorm = (hash2i(i, 5, pieceSeed) - 0.5) * 1.72
      // Anchor outer lobe extremes so rubble spans the full major/minor footprint naturally
      if (i < obbs.length * 2) {
        const lobeIdx = Math.floor(i / 2) % obbs.length
        const endSign = i % 2 === 0 ? -1 : 1
        uNorm = endSign * (0.86 + hash2i(i, 7, pieceSeed) * 0.1)
        vNorm = (hash2i(i, 8, pieceSeed) - 0.5) * 1.25
        specs.push(
          createGroundedDebrisChunkPiece(
            pieceSeed,
            rx,
            ry,
            rz,
            i % 2 === 0 ? palette.masonry : palette.plaster,
            obbs[lobeIdx],
            uNorm,
            vNorm,
            { ry: hash2i(i, 6, pieceSeed) * Math.PI * 2 }
          )
        )
        continue
      }
      const colorRgb =
        compositionTheme === 'crumbled_ceiling_plaster' && i % 2 === 0
          ? palette.plaster
          : i % 3 === 0
            ? palette.plaster
            : palette.masonry
      specs.push(
        createGroundedDebrisChunkPiece(pieceSeed, rx, ry, rz, colorRgb, obb, uNorm, vNorm, {
          ry: hash2i(i, 6, pieceSeed) * Math.PI * 2,
        })
      )
    }

    // 3. Small mortar clusters (radius 0.042-0.072m, height 0.030-0.062m)
    for (let i = 0; i < mortarClusterCount; i += 1) {
      const pieceSeed = baseSeed + 4000 + i * 163
      const obb = obbs[i % obbs.length]
      const rx = 0.042 + hash2i(i, 1, pieceSeed) * 0.028
      const rz = 0.04 + hash2i(i, 2, pieceSeed) * 0.03
      const ry = 0.03 + hash2i(i, 3, pieceSeed) * 0.032
      const uNorm = (hash2i(i, 4, pieceSeed) - 0.5) * 1.88
      const vNorm = (hash2i(i, 5, pieceSeed) - 0.5) * 1.84
      specs.push(
        createGroundedDebrisChunkPiece(
          pieceSeed,
          rx,
          ry,
          rz,
          palette.mortar,
          obb,
          uNorm,
          vNorm,
          { ry: hash2i(i, 6, pieceSeed) * Math.PI * 2 }
        )
      )
    }

    return mergePartGeometries(specs)
  })

  // Thin broken wall or ceiling slabs (thickness 0.014-0.038m)
  const slabsGeo = getPooledPropGeometry(`debris_pile:slabs:${cacheKey}`, () => {
    const specs = []
    for (let i = 0; i < slabCount; i += 1) {
      const pieceSeed = baseSeed + 6000 + i * 179
      const obb = obbs[i % obbs.length]
      const rx = 0.078 + hash2i(i, 1, pieceSeed) * 0.088
      const rz = 0.068 + hash2i(i, 2, pieceSeed) * 0.078
      const thickness = 0.014 + hash2i(i, 3, pieceSeed) * 0.024
      const uNorm = (hash2i(i, 4, pieceSeed) - 0.5) * 1.74
      const vNorm = (hash2i(i, 5, pieceSeed) - 0.5) * 1.66
      const tiltMag = i % 3 === 0 ? 0.03 : 0.08 + hash2i(i, 6, pieceSeed) * 0.11
      const tiltDir = hash2i(i, 7, pieceSeed) * Math.PI * 2
      const rxA = Math.cos(tiltDir) * tiltMag
      const rzA = Math.sin(tiltDir) * tiltMag
      const ryA = hash2i(i, 8, pieceSeed) * Math.PI * 2
      const slabColor =
        i % 2 === 0 ? palette.plaster : i % 3 === 1 ? palette.concrete : palette.mortar
      specs.push(
        createGroundedDebrisSlabPiece(
          pieceSeed,
          rx,
          thickness,
          rz,
          slabColor,
          obb,
          uNorm,
          vNorm,
          { rx: rxA, ry: ryA, rz: rzA }
        )
      )
    }
    return mergePartGeometries(specs)
  })

  // Perimeter scree chips (16-34 chips, dimensions 0.008-0.055m)
  const screeGeo = getPooledPropGeometry(`debris_pile:scree:${cacheKey}`, () => {
    const specs = []
    for (let i = 0; i < screeChipCount; i += 1) {
      const pieceSeed = baseSeed + 8000 + i * 197
      const obb = obbs[i % obbs.length]
      const rx = 0.014 + hash2i(i, 1, pieceSeed) * 0.034
      const rz = 0.012 + hash2i(i, 2, pieceSeed) * 0.036
      const ry = 0.009 + hash2i(i, 3, pieceSeed) * 0.032

      // Bias scree chips toward the perimeter of each lobe so they thin out toward the edges
      let uNorm
      let vNorm
      if (i < obbs.length * 4) {
        const cornerIdx = i % 4
        const su = cornerIdx < 2 ? -1 : 1
        const sv = cornerIdx % 2 === 0 ? -1 : 1
        uNorm = su * (0.88 + hash2i(i, 4, pieceSeed) * 0.11)
        vNorm = sv * (0.86 + hash2i(i, 5, pieceSeed) * 0.12)
      } else {
        const perimAngle = (i / screeChipCount) * Math.PI * 2 + hash2i(i, 4, pieceSeed) * 0.45
        const perimRad = 0.72 + hash2i(i, 5, pieceSeed) * 0.27
        uNorm = clamp(Math.cos(perimAngle) * perimRad, -0.98, 0.98)
        vNorm = clamp(Math.sin(perimAngle) * perimRad, -0.98, 0.98)
      }

      const chipColor =
        i % 3 === 0 ? palette.scree : i % 3 === 1 ? palette.mortar : palette.plaster
      specs.push(
        createGroundedDebrisChunkPiece(
          pieceSeed,
          rx,
          ry,
          rz,
          chipColor,
          obb,
          uNorm,
          vNorm,
          { ry: hash2i(i, 6, pieceSeed) * Math.PI * 2 }
        )
      )
    }
    return mergePartGeometries(specs)
  })

  // Occasional short exposed rebar pieces (rustyMetal) grounded at y = 0
  const rebarCount =
    compositionTheme === 'rebar_reinforced_masonry'
      ? 4
      : compositionTheme === 'mixed_structural_scree'
        ? 3
        : 2
  const rebarGeo = getPooledPropGeometry(`debris_pile:rebar:${cacheKey}`, () => {
    const specs = []
    for (let i = 0; i < rebarCount; i += 1) {
      const pieceSeed = baseSeed + 10000 + i * 211
      const obb = obbs[i % obbs.length]
      const len = 0.18 + hash2i(i, 1, pieceSeed) * 0.14
      const rad = 0.009 + hash2i(i, 2, pieceSeed) * 0.003
      const yaw = (hash2i(i, 3, pieceSeed) - 0.5) * Math.PI * 1.6
      const pitch = 1.24 + hash2i(i, 4, pieceSeed) * 0.26
      const uNorm = (hash2i(i, 5, pieceSeed) - 0.5) * 1.1
      const vNorm = (hash2i(i, 6, pieceSeed) - 0.5) * 0.9
      const elemR = len * 0.55 + 0.02
      const availU = Math.max(0.02, obb.halfW - elemR)
      const availV = Math.max(0.02, obb.halfD - elemR)
      const u = clamp(uNorm, -1, 1) * availU
      const v = clamp(vNorm, -1, 1) * availV
      const cosY = Math.cos(obb.yaw || 0)
      const sinY = Math.sin(obb.yaw || 0)
      const px = obb.x + u * cosY + v * sinY
      const pz = obb.z - u * sinY + v * cosY

      const cyl = new THREE.CylinderGeometry(rad, rad, len, 6)
      _partEuler.set(pitch, yaw, (hash2i(i, 7, pieceSeed) - 0.5) * 0.4, 'XYZ')
      _partQuat.setFromEuler(_partEuler)
      _partMat4.makeRotationFromQuaternion(_partQuat)
      cyl.applyMatrix4(_partMat4)
      cyl.computeBoundingBox()
      if (cyl.boundingBox) {
        cyl.translate(px, -cyl.boundingBox.min.y, pz)
      }
      clampVertexToDebrisObb(cyl, obb, 0.015)
      cyl.computeVertexNormals()
      specs.push([cyl, {}])
    }
    return mergePartGeometries(specs)
  })

  const parts = [
    {
      name: 'debris-chunks',
      geometry: chunksGeo,
      materialKey: 'debrisMasonry',
      castShadow: true,
      localMatrix: _debrisIdentityMat,
    },
    {
      name: 'debris-slabs',
      geometry: slabsGeo,
      materialKey: 'debrisMasonry',
      castShadow: false,
      localMatrix: _debrisIdentityMat,
    },
    {
      name: 'debris-scree',
      geometry: screeGeo,
      materialKey: 'debrisMasonry',
      castShadow: false,
      localMatrix: _debrisIdentityMat,
    },
    {
      name: 'debris-rebar',
      geometry: rebarGeo,
      materialKey: 'rustyMetal',
      castShadow: false,
      localMatrix: _debrisIdentityMat,
    },
  ]

  const includeCable =
    compositionTheme === 'rebar_reinforced_masonry' ||
    compositionTheme === 'mixed_structural_scree' ||
    compositionTheme === 'broken_concrete_plaster'
  if (includeCable) {
    const cableGeo = getPooledPropGeometry(`debris_pile:cable:${cacheKey}`, () => {
      const obb = obbs[0]
      const cosY = Math.cos(obb.yaw || 0)
      const sinY = Math.sin(obb.yaw || 0)
      const spanU = Math.min(0.28, obb.halfW * 0.55)
      const spanV = Math.min(0.16, obb.halfD * 0.48)
      const s = turnSign
      const toW = (u, v, y) =>
        new THREE.Vector3(
          obb.x + u * cosY + v * sinY,
          y,
          obb.z - u * sinY + v * cosY
        )
      const curve = new THREE.CatmullRomCurve3([
        toW(-s * spanU, -spanV * 0.3, 0.011),
        toW(-s * spanU * 0.3, spanV * 0.45, 0.011),
        toW(s * spanU * 0.35, spanV * 0.65, 0.011),
        toW(s * spanU * 0.85, spanV * 0.15, 0.011),
      ])
      const tube = new THREE.TubeGeometry(curve, 8, 0.011, 5, false)
      tube.computeBoundingBox()
      if (tube.boundingBox) {
        tube.translate(0, -tube.boundingBox.min.y, 0)
      }
      clampVertexToDebrisObb(tube, obb, 0.015)
      tube.computeVertexNormals()
      return tube
    })

    parts.push({
      name: 'debris-cable',
      geometry: cableGeo,
      materialKey: 'cableBlack',
      castShadow: false,
      localMatrix: _debrisIdentityMat,
    })
  }

  debrisPileLayoutCache.set(cacheKey, parts)
  return parts
}

function buildDebrisPile(
  materials = getEnvironmentalPropMaterials(),
  desc = null
) {
  const group = new THREE.Group()
  group.name = 'prop-debris-pile'
  const parts = getDebrisPileDescriptorParts(desc)
  for (let i = 0; i < parts.length; i += 1) {
    const part = parts[i]
    const mat =
      materials[part.materialKey] ||
      materials.debrisMasonry ||
      materials.debrisConcrete
    const mesh = makePropMesh(part.geometry, mat, part.name)
    mesh.castShadow = Boolean(part.castShadow)
    mesh.applyMatrix4(part.localMatrix)
    group.add(mesh)
  }
  return group
}

const PROP_BUILDERS = {
  [PROP_TYPES.DESK_BROKEN]: buildBrokenDesk,
  [PROP_TYPES.CHAIR_BROKEN]: buildBrokenChair,
  [PROP_TYPES.CHAIR_OVERTURNED]: buildOverturnedChair,
  [PROP_TYPES.FILING_CABINET]: buildFilingCabinet,
  [PROP_TYPES.FILING_CABINET_OVERTURNED]: buildFilingCabinetOverturned,
  [PROP_TYPES.STORAGE_LOCKER]: buildStorageLocker,
  [PROP_TYPES.STORAGE_SHELF]: buildStorageShelf,
  [PROP_TYPES.INDUSTRIAL_BARREL]: buildIndustrialBarrel,
  [PROP_TYPES.WOODEN_CRATE]: buildWoodenCrate,
  [PROP_TYPES.TOOLBOX]: buildToolbox,
  [PROP_TYPES.ELECTRICAL_PANEL]: buildElectricalPanel,
  [PROP_TYPES.DEBRIS_PILE]: buildDebrisPile,
}

/**
 * Builds an unscaled local-space environmental prop prototype for the given PROP_TYPES value.
 */
export function createEnvironmentalPropMesh(
  propType,
  materials = getEnvironmentalPropMaterials(),
  desc = null
) {
  if (propType === PROP_TYPES.DESK_BROKEN) {
    return buildBrokenDesk(materials, desc)
  }
  if (propType === PROP_TYPES.CHAIR_BROKEN) {
    return buildBrokenChair(materials, desc)
  }
  if (propType === PROP_TYPES.CHAIR_OVERTURNED) {
    return buildOverturnedChair(materials, desc)
  }
  if (propType === PROP_TYPES.FILING_CABINET) {
    return buildFilingCabinet(materials, desc)
  }
  if (propType === PROP_TYPES.FILING_CABINET_OVERTURNED) {
    return buildFilingCabinetOverturned(materials, desc)
  }
  if (propType === PROP_TYPES.STORAGE_LOCKER) {
    return buildStorageLocker(materials, desc)
  }
  if (propType === PROP_TYPES.STORAGE_SHELF) {
    return buildStorageShelf(materials, desc)
  }
  if (propType === PROP_TYPES.INDUSTRIAL_BARREL) {
    return buildIndustrialBarrel(materials, desc)
  }
  if (propType === PROP_TYPES.WOODEN_CRATE) {
    return buildWoodenCrate(materials, desc)
  }
  if (propType === PROP_TYPES.TOOLBOX) {
    return buildToolbox(materials, desc)
  }
  if (propType === PROP_TYPES.ELECTRICAL_PANEL) {
    return buildElectricalPanel(materials, desc)
  }
  if (propType === PROP_TYPES.DEBRIS_PILE) {
    return buildDebrisPile(materials, desc)
  }
  const builder = PROP_BUILDERS[propType] || buildDebrisPile
  return builder(materials, desc)
}

const _instPos = new THREE.Vector3()
const _instQuat = new THREE.Quaternion()
const _instScale = new THREE.Vector3()
const _instYAxis = new THREE.Vector3(0, 1, 0)
const _instPropMatrix = new THREE.Matrix4()
const _instColorTmp = new THREE.Color()

/**
 * Extracts and caches local-space leaf part descriptors for `propType` so
 * `buildEnvironmentalProps` can batch all placed instances via `THREE.InstancedMesh`
 * without allocating per-prop `Group`/`Mesh` scene-graph wrappers.
 */
function getPropPrototypeParts(propType, materials, desc = null) {
  if (propType === PROP_TYPES.DESK_BROKEN) {
    return getBrokenDeskDescriptorParts(desc)
  }
  if (propType === PROP_TYPES.CHAIR_BROKEN) {
    return getBrokenChairDescriptorParts(desc)
  }
  if (propType === PROP_TYPES.CHAIR_OVERTURNED) {
    return getOverturnedChairDescriptorParts(desc)
  }
  if (propType === PROP_TYPES.FILING_CABINET) {
    return getFilingCabinetDescriptorParts(desc, false)
  }
  if (propType === PROP_TYPES.FILING_CABINET_OVERTURNED) {
    return getFilingCabinetDescriptorParts(desc, true)
  }
  if (propType === PROP_TYPES.STORAGE_LOCKER) {
    return getStorageLockerDescriptorParts(desc)
  }
  if (propType === PROP_TYPES.STORAGE_SHELF) {
    return getStorageShelfDescriptorParts(desc)
  }
  if (propType === PROP_TYPES.INDUSTRIAL_BARREL) {
    return getIndustrialBarrelDescriptorParts(desc)
  }
  if (propType === PROP_TYPES.WOODEN_CRATE) {
    return getWoodenCrateDescriptorParts(desc)
  }
  if (propType === PROP_TYPES.TOOLBOX) {
    return getToolboxDescriptorParts(desc)
  }
  if (propType === PROP_TYPES.ELECTRICAL_PANEL) {
    return getElectricalPanelDescriptorParts(desc)
  }
  if (propType === PROP_TYPES.DEBRIS_PILE) {
    return getDebrisPileDescriptorParts(desc)
  }

  let cached = propPrototypeCache.get(propType)
  if (cached) {
    return cached
  }

  const matToKey = new Map()
  const entries = Object.entries(materials)
  for (let i = 0; i < entries.length; i += 1) {
    matToKey.set(entries[i][1], entries[i][0])
  }

  const proto = createEnvironmentalPropMesh(propType, materials)
  proto.updateMatrixWorld(true)

  cached = []
  proto.traverse((node) => {
    if (!node.isMesh) return
    cached.push({
      name: node.name || propType,
      geometry: node.geometry,
      materialKey: matToKey.get(node.material) || 'darkSteel',
      castShadow: Boolean(node.castShadow),
      localMatrix: node.matrixWorld.clone(),
    })
  })
  proto.clear()
  propPrototypeCache.set(propType, cached)
  return cached
}

/**
 * Builds and returns a THREE.Group containing instanced procedural environmental props.
 * Batches identical pooled `(geometry, material)` pairs across all placed props into
 * `THREE.InstancedMesh` draw calls while preserving full Phase 1-4 fidelity.
 */
export function buildEnvironmentalProps(maze, options = {}) {
  const propList = Array.isArray(options.placedProps)
    ? options.placedProps
    : placeEnvironmentalProps(maze, options)
  if (!propList || propList.length === 0) {
    return null
  }

  const materials = getEnvironmentalPropMaterials({ qualityPreset: options.qualityPreset })
  const rootGroup = new THREE.Group()
  rootGroup.name = 'maze-environmental-props'

  const propChunkLayout = createMazeChunkLayout(maze, { maxChunksPerAxis: 2 })
  const bucketsByGeometry = new Map()
  const placedMeta = []
  const animTargetsByBucketChunk = new Map()
  const furnitureAnimTargets = []
  let builtCount = 0
  let totalSubInstances = 0

  for (let i = 0; i < propList.length; i += 1) {
    const desc = propList[i]
    const worldPos = gridToWorld(desc.row, desc.col, maze)
    if (!worldPos) continue

    const px = worldPos.x + (desc.offsetX || 0)
    const pz = worldPos.z + (desc.offsetZ || 0)
    const yaw = desc.rotationYaw || 0
    const scale = desc.scale && desc.scale > 0 ? desc.scale : 1
    const chunkIdx = propChunkLayout.getChunkIndex(px, pz)

    _instPos.set(px, 0, pz)
    _instQuat.setFromAxisAngle(_instYAxis, yaw)
    _instScale.set(scale, scale, scale)
    _instPropMatrix.compose(_instPos, _instQuat, _instScale)

    const isOverturnedChairAnimCandidate =
      desc.type === PROP_TYPES.CHAIR_OVERTURNED &&
      (desc.supportType || 'floor') === 'floor' &&
      desc.fallenPose !== 'under_desk' &&
      desc.fallenPose !== 'wall_supported' &&
      desc.fallenPose !== 'corner_supported' &&
      desc.fallenPose !== 'prop_supported' &&
      (desc.stabilityProfile === 'fallen_rocking' ||
        (desc.stabilityProfile === 'fallen_unstable_settle' &&
          desc.slipConfig?.eligible === true))
    const isCabinetAnimCandidate =
      desc.type === PROP_TYPES.FILING_CABINET &&
      desc.supportType !== 'corner' &&
      desc.supportType !== 'wall_base_sag' &&
      desc.layoutMode !== 'facing_wall' &&
      desc.layoutMode !== 'leaning_left' &&
      desc.layoutMode !== 'leaning_right' &&
      desc.layoutMode !== 'corner_wedged' &&
      desc.drawerState !== 'detached_drawer'
    const isLockerAnimCandidate =
      desc.type === PROP_TYPES.STORAGE_LOCKER &&
      !desc.isOverturned &&
      desc.poseFamily !== 'overturned' &&
      desc.layoutMode !== 'leaning_left' &&
      desc.layoutMode !== 'leaning_right' &&
      desc.layoutMode !== 'corner_supported_lean' &&
      desc.doorState !== 'both_closed' &&
      desc.doorState !== 'both_detached_missing' &&
      ((desc.leftDoorPresent && (desc.leftDoorAngle || 0) >= 0.2) ||
        (desc.rightDoorPresent && (desc.rightDoorAngle || 0) >= 0.2))
    const isShelfAnimCandidate =
      desc.type === PROP_TYPES.STORAGE_SHELF &&
      !desc.isOverturned &&
      desc.poseFamily !== 'overturned' &&
      (desc.layoutMode === 'wall_backed' ||
        desc.layoutMode === 'corner_supported' ||
        desc.layoutMode === 'slightly_angled') &&
      desc.structuralPreset !== 'partially_collapsed' &&
      desc.structuralPreset !== 'missing_upright_collapsed' &&
      desc.contentDensity !== 'empty_stripped'
    const isBarrelAnimCandidate =
      desc.type === PROP_TYPES.INDUSTRIAL_BARREL &&
      !desc.isOverturned &&
      desc.poseFamily !== 'overturned' &&
      (desc.layoutMode === 'upright_wall' || desc.layoutMode === 'corner_supported') &&
      desc.damagePreset !== 'severely_crushed' &&
      desc.damagePreset !== 'crushed_side_panel'
    const isAnimatableFurniture =
      desc.type === PROP_TYPES.DESK_BROKEN ||
      desc.type === PROP_TYPES.CHAIR_BROKEN ||
      isOverturnedChairAnimCandidate ||
      isCabinetAnimCandidate ||
      isLockerAnimCandidate ||
      isShelfAnimCandidate ||
      isBarrelAnimCandidate
    const hasDynamicTranslation =
      desc.type === PROP_TYPES.CHAIR_BROKEN ||
      (isOverturnedChairAnimCandidate &&
        desc.stabilityProfile === 'fallen_unstable_settle' &&
        desc.slipConfig?.eligible === true)
    const animTargetEntry = isAnimatableFurniture
      ? {
          propId: desc.id || `prop-${desc.type}-${i}`,
          propType: desc.type,
          row: desc.row,
          col: desc.col,
          worldPos: [px, 0, pz],
          rotationYaw: yaw,
          scale,
          baseWorldMatrix: _instPropMatrix.clone(),
          meta: null,
          parts: [],
        }
      : null

    const isWoodTintedProp =
      desc.type === PROP_TYPES.DESK_BROKEN ||
      desc.type === PROP_TYPES.CHAIR_BROKEN ||
      desc.type === PROP_TYPES.CHAIR_OVERTURNED
    const woodTint =
      isWoodTintedProp &&
      Number.isFinite(desc.woodTint) &&
      desc.woodTint > 0
        ? desc.woodTint
        : 1.0
    const isCabinetTintedProp =
      desc.type === PROP_TYPES.FILING_CABINET ||
      desc.type === PROP_TYPES.FILING_CABINET_OVERTURNED
    const cabinetTint =
      isCabinetTintedProp &&
      Number.isFinite(desc.cabinetTint) &&
      desc.cabinetTint > 0
        ? desc.cabinetTint
        : 1.0
    const isShelfTintedProp = desc.type === PROP_TYPES.STORAGE_SHELF
    const shelfTint =
      isShelfTintedProp &&
      Number.isFinite(desc.shelfTint) &&
      desc.shelfTint > 0
        ? desc.shelfTint
        : 1.0
    const isBarrelTintedProp = desc.type === PROP_TYPES.INDUSTRIAL_BARREL
    const barrelTint =
      isBarrelTintedProp &&
      Number.isFinite(desc.barrelTint) &&
      desc.barrelTint > 0
        ? desc.barrelTint
        : 1.0
    const isCrateTintedProp = desc.type === PROP_TYPES.WOODEN_CRATE
    const crateTint =
      isCrateTintedProp &&
      Number.isFinite(desc.crateTint) &&
      desc.crateTint > 0
        ? desc.crateTint
        : 1.0
    const isToolboxTintedProp = desc.type === PROP_TYPES.TOOLBOX
    const toolboxTint =
      isToolboxTintedProp &&
      Number.isFinite(desc.toolboxTint) &&
      desc.toolboxTint > 0
        ? desc.toolboxTint
        : 1.0
    const isPanelTintedProp = desc.type === PROP_TYPES.ELECTRICAL_PANEL
    const panelTint =
      isPanelTintedProp &&
      Number.isFinite(desc.panelTint) &&
      desc.panelTint > 0
        ? desc.panelTint
        : 1.0
    const isDebrisTintedProp = desc.type === PROP_TYPES.DEBRIS_PILE
    const debrisTint =
      isDebrisTintedProp &&
      Number.isFinite(desc.debrisTint) &&
      desc.debrisTint > 0
        ? desc.debrisTint
        : 1.0

    const parts = getPropPrototypeParts(desc.type, materials, desc)
    for (let p = 0; p < parts.length; p += 1) {
      const part = parts[p]
      const matKey = materials[part.materialKey] ? part.materialKey : 'darkSteel'
      const mat = materials[matKey]

      let byMaterial = bucketsByGeometry.get(part.geometry)
      if (!byMaterial) {
        byMaterial = new Map()
        bucketsByGeometry.set(part.geometry, byMaterial)
      }

      let bucket = byMaterial.get(mat)
      if (!bucket) {
        bucket = {
          geometry: part.geometry,
          material: mat,
          materialKey: matKey,
          primaryPartName: part.name,
          castShadow: Boolean(part.castShadow),
          chunkMatrices: Array.from({ length: propChunkLayout.totalChunks }, () => []),
          chunkTints: Array.from({ length: propChunkLayout.totalChunks }, () => []),
          hasTint: Array.from({ length: propChunkLayout.totalChunks }, () => false),
          hasDynamicFurniture: Array.from({ length: propChunkLayout.totalChunks }, () => false),
        }
        byMaterial.set(mat, bucket)
      }

      const partWorldMatrix = new THREE.Matrix4()
      partWorldMatrix.multiplyMatrices(_instPropMatrix, part.localMatrix)
      const instanceIndex = bucket.chunkMatrices[chunkIdx].length
      bucket.chunkMatrices[chunkIdx].push(partWorldMatrix)
      if (hasDynamicTranslation) {
        bucket.hasDynamicFurniture[chunkIdx] = true
      }
      const applyWoodTint =
        (matKey === 'deskWood' || matKey === 'chairWood') && Math.abs(woodTint - 1.0) > 1e-3
      const applyCabinetTint =
        matKey === 'cabinetPaint' && Math.abs(cabinetTint - 1.0) > 1e-3
      const applyShelfTint =
        matKey === 'shelfSteel' && Math.abs(shelfTint - 1.0) > 1e-3
      const applyBarrelTint =
        matKey === 'barrelPaint' && Math.abs(barrelTint - 1.0) > 1e-3
      const applyCrateTint =
        matKey === 'crateWood' && Math.abs(crateTint - 1.0) > 1e-3
      const applyToolboxTint =
        matKey === 'toolboxPaint' && Math.abs(toolboxTint - 1.0) > 1e-3
      const applyPanelTint =
        matKey === 'panelPaint' && Math.abs(panelTint - 1.0) > 1e-3
      const applyDebrisTint =
        matKey === 'debrisMasonry' && Math.abs(debrisTint - 1.0) > 1e-3
      const activeTint = applyWoodTint
        ? woodTint
        : applyCabinetTint
          ? cabinetTint
          : applyShelfTint
            ? shelfTint
            : applyBarrelTint
              ? barrelTint
              : applyCrateTint
                ? crateTint
                : applyToolboxTint
                  ? toolboxTint
                  : applyPanelTint
                    ? panelTint
                    : applyDebrisTint
                      ? debrisTint
                      : 1.0
      bucket.chunkTints[chunkIdx].push(activeTint)
      if (
        applyWoodTint ||
        applyCabinetTint ||
        applyShelfTint ||
        applyBarrelTint ||
        applyCrateTint ||
        applyToolboxTint ||
        applyPanelTint ||
        applyDebrisTint
      ) {
        bucket.hasTint[chunkIdx] = true
      }

      if (animTargetEntry) {
        const partRec = {
          name: part.name,
          instancedMesh: null,
          instanceIndex,
          baseLocalMatrix: part.localMatrix.clone(),
          baseWorldMatrix: partWorldMatrix,
        }
        animTargetEntry.parts.push(partRec)
        let bucketMap = animTargetsByBucketChunk.get(bucket)
        if (!bucketMap) {
          bucketMap = Array.from({ length: propChunkLayout.totalChunks }, () => [])
          animTargetsByBucketChunk.set(bucket, bucketMap)
        }
        bucketMap[chunkIdx].push(partRec)
      }

      totalSubInstances += 1
    }

    const metaRecord = {
      propId: desc.id || null,
      propType: desc.type,
      row: desc.row,
      col: desc.col,
      wallSide: desc.wallSide || null,
      wallMounted: Boolean(desc.wallMounted),
      position: [px, 0, pz],
      rotationYaw: yaw,
      scale,
      ...(desc.variant ? { variant: desc.variant } : null),
      ...(desc.spreadPattern ? { spreadPattern: desc.spreadPattern } : null),
      ...(desc.footprintScale ? { footprintScale: desc.footprintScale } : null),
      ...(desc.densityPreset ? { densityPreset: desc.densityPreset } : null),
      ...(desc.compositionTheme ? { compositionTheme: desc.compositionTheme } : null),
      ...(Number.isInteger(desc.turnSign) ? { turnSign: desc.turnSign } : null),
      ...(Number.isInteger(desc.clusterVariant) ? { clusterVariant: desc.clusterVariant } : null),
      ...(Number.isFinite(desc.debrisTint) ? { debrisTint: desc.debrisTint } : null),
      ...(desc.fallenPose ? { fallenPose: desc.fallenPose } : null),
      ...(Number.isInteger(desc.poseSubVariant) ? { poseSubVariant: desc.poseSubVariant } : null),
      ...(desc.collapseLevel ? { collapseLevel: desc.collapseLevel } : null),
      ...(Number.isInteger(desc.restJitterIdx) ? { restJitterIdx: desc.restJitterIdx } : null),
      ...(desc.damagePreset ? { damagePreset: desc.damagePreset } : null),
      ...(desc.damagedCorner ? { damagedCorner: desc.damagedCorner } : null),
      ...(desc.layoutMode ? { layoutMode: desc.layoutMode } : null),
      ...(desc.supportType ? { supportType: desc.supportType } : null),
      ...(desc.leanSide ? { leanSide: desc.leanSide } : null),
      ...(desc.drawerFacing ? { drawerFacing: desc.drawerFacing } : null),
      ...(desc.hostPropId ? { hostPropId: desc.hostPropId } : null),
      ...(desc.supportHostId ? { supportHostId: desc.supportHostId } : null),
      ...(desc.poseFamily ? { poseFamily: desc.poseFamily } : null),
      ...(typeof desc.isOverturned === 'boolean' ? { isOverturned: desc.isOverturned } : null),
      ...(desc.mountingState ? { mountingState: desc.mountingState } : null),
      ...(desc.wallCavityState ? { wallCavityState: desc.wallCavityState } : null),
      ...(desc.doorState ? { doorState: desc.doorState } : null),
      ...(Number.isFinite(desc.doorAngle) ? { doorAngle: desc.doorAngle } : null),
      ...(typeof desc.doorPresent === 'boolean' ? { doorPresent: desc.doorPresent } : null),
      ...(typeof desc.doorCrooked === 'boolean' ? { doorCrooked: desc.doorCrooked } : null),
      ...(typeof desc.doorBent === 'boolean' ? { doorBent: desc.doorBent } : null),
      ...(typeof desc.doorDetached === 'boolean' ? { doorDetached: desc.doorDetached } : null),
      ...(desc.interiorState ? { interiorState: desc.interiorState } : null),
      ...(desc.wiringState ? { wiringState: desc.wiringState } : null),
      ...(Number.isFinite(desc.panelTint) ? { panelTint: desc.panelTint } : null),
      ...(desc.detachedDoorPlacement ? { detachedDoorPlacement: desc.detachedDoorPlacement } : null),
      ...(typeof desc.leftDoorPresent === 'boolean' ? { leftDoorPresent: desc.leftDoorPresent } : null),
      ...(typeof desc.rightDoorPresent === 'boolean' ? { rightDoorPresent: desc.rightDoorPresent } : null),
      ...(Number.isFinite(desc.leftDoorAngle) ? { leftDoorAngle: desc.leftDoorAngle } : null),
      ...(Number.isFinite(desc.rightDoorAngle) ? { rightDoorAngle: desc.rightDoorAngle } : null),
      ...(typeof desc.leftDoorCrooked === 'boolean' ? { leftDoorCrooked: desc.leftDoorCrooked } : null),
      ...(typeof desc.rightDoorCrooked === 'boolean' ? { rightDoorCrooked: desc.rightDoorCrooked } : null),
      ...(typeof desc.leftDoorBent === 'boolean' ? { leftDoorBent: desc.leftDoorBent } : null),
      ...(typeof desc.rightDoorBent === 'boolean' ? { rightDoorBent: desc.rightDoorBent } : null),
      ...(desc.structuralPreset ? { structuralPreset: desc.structuralPreset } : null),
      ...(Array.isArray(desc.tierStates) ? { tierStates: desc.tierStates } : null),
      ...(desc.contentDensity ? { contentDensity: desc.contentDensity } : null),
      ...(desc.contentTheme ? { contentTheme: desc.contentTheme } : null),
      ...(desc.spillArrangement ? { spillArrangement: desc.spillArrangement } : null),
      ...(desc.wearPreset ? { wearPreset: desc.wearPreset } : null),
      ...(Number.isFinite(desc.shelfTint) ? { shelfTint: desc.shelfTint } : null),
      ...(desc.lidState ? { lidState: desc.lidState } : null),
      ...(desc.finishPreset ? { finishPreset: desc.finishPreset } : null),
      ...(desc.contentState ? { contentState: desc.contentState } : null),
      ...(desc.leakagePreset ? { leakagePreset: desc.leakagePreset } : null),
      ...(Number.isFinite(desc.barrelTint) ? { barrelTint: desc.barrelTint } : null),
      ...(Number.isFinite(desc.crateTint) ? { crateTint: desc.crateTint } : null),
      ...(Number.isFinite(desc.toolboxTint) ? { toolboxTint: desc.toolboxTint } : null),
      ...(desc.handleState ? { handleState: desc.handleState } : null),
      ...(desc.latchState ? { latchState: desc.latchState } : null),
      ...(typeof desc.hasDividerTray === 'boolean' ? { hasDividerTray: desc.hasDividerTray } : null),
      ...(desc.tierOrPanelStates ? { tierOrPanelStates: desc.tierOrPanelStates } : null),
      ...(desc.detachedLidPlacement ? { detachedLidPlacement: desc.detachedLidPlacement } : null),
      ...(Array.isArray(desc.detachedPlankPlacements) ? { detachedPlankPlacements: desc.detachedPlankPlacements } : null),
      ...(desc.splinterPlacement ? { splinterPlacement: desc.splinterPlacement } : null),
      ...(desc.spillPlacement ? { spillPlacement: desc.spillPlacement } : null),
      ...(desc.drawerState ? { drawerState: desc.drawerState } : null),
      ...(Number.isInteger(desc.drawerStoryVariant) ? { drawerStoryVariant: desc.drawerStoryVariant } : null),
      ...(Number.isInteger(desc.spilledPaperVariant) ? { spilledPaperVariant: desc.spilledPaperVariant } : null),
      ...(desc.damageStyle ? { damageStyle: desc.damageStyle } : null),
      ...(desc.seatStyle ? { seatStyle: desc.seatStyle } : null),
      ...(desc.backrestStyle ? { backrestStyle: desc.backrestStyle } : null),
      ...(desc.stretcherStyle ? { stretcherStyle: desc.stretcherStyle } : null),
      ...(desc.stabilityProfile ? { stabilityProfile: desc.stabilityProfile } : null),
      ...(desc.wobbleConfig ? { wobbleConfig: desc.wobbleConfig } : null),
      ...(desc.slipConfig ? { slipConfig: desc.slipConfig } : null),
      ...(typeof desc.hasScatteredPaper === 'boolean' ? { hasScatteredPaper: desc.hasScatteredPaper } : null),
      ...(typeof desc.hasSpilledPapers === 'boolean' ? { hasSpilledPapers: desc.hasSpilledPapers } : null),
      ...(Array.isArray(desc.detachedParts) ? { detachedParts: desc.detachedParts } : null),
      ...(desc.tipOver ? { tipOver: desc.tipOver } : null),
      ...(Number.isInteger(desc.paperLayout) ? { paperLayout: desc.paperLayout } : null),
      ...(Number.isFinite(desc.woodTint) ? { woodTint: desc.woodTint } : null),
      ...(Number.isFinite(desc.cabinetTint) ? { cabinetTint: desc.cabinetTint } : null),
      ...(Array.isArray(desc.shapes) ? { shapes: desc.shapes } : null),
      ...(Array.isArray(desc.validationShapes) ? { validationShapes: desc.validationShapes } : null),
      ...(Array.isArray(desc.worldShapes) ? { worldShapes: desc.worldShapes } : null),
    }
    placedMeta.push(metaRecord)
    if (animTargetEntry) {
      animTargetEntry.meta = metaRecord
      furnitureAnimTargets.push(animTargetEntry)
    }
    builtCount += 1
  }

  if (builtCount === 0) {
    return null
  }

  let meshCount = 0
  for (const byMaterial of bucketsByGeometry.values()) {
    for (const bucket of byMaterial.values()) {
      const nonEmptyChunks = []
      for (let cIdx = 0; cIdx < bucket.chunkMatrices.length; cIdx += 1) {
        if (bucket.chunkMatrices[cIdx].length > 0) {
          nonEmptyChunks.push({
            chunkIndex: cIdx,
            matrices: bucket.chunkMatrices[cIdx],
            tints: bucket.chunkTints[cIdx],
            hasTint: bucket.hasTint[cIdx],
            hasDynamicFurniture: bucket.hasDynamicFurniture[cIdx],
          })
        }
      }
      if (nonEmptyChunks.length === 0) continue

      const splitAcrossChunks =
        propChunkLayout.isChunked && nonEmptyChunks.length > 1
      const animBucketChunks = animTargetsByBucketChunk.get(bucket)

      for (let mIdx = 0; mIdx < nonEmptyChunks.length; mIdx += 1) {
        const entry = nonEmptyChunks[mIdx]
        const matrices = entry.matrices
        const count = matrices.length
        const chunkMeta = propChunkLayout.chunks[entry.chunkIndex]
        const instanced = new THREE.InstancedMesh(bucket.geometry, bucket.material, count)
        instanced.name = splitAcrossChunks
          ? `props-instanced-${bucket.primaryPartName}-chunk-${chunkMeta.cx}-${chunkMeta.cz}`
          : `props-instanced-${bucket.primaryPartName}`
        instanced.castShadow = Boolean(bucket.castShadow)
        instanced.receiveShadow = true
        instanced.frustumCulled = true
        for (let k = 0; k < count; k += 1) {
          instanced.setMatrixAt(k, matrices[k])
          if (entry.hasTint) {
            const t = entry.tints[k]
            _instColorTmp.setRGB(t, t * 0.99, t * 0.97, THREE.SRGBColorSpace)
            instanced.setColorAt(k, _instColorTmp)
          }
        }
        instanced.instanceMatrix.needsUpdate = true
        if (entry.hasTint && instanced.instanceColor) {
          instanced.instanceColor.needsUpdate = true
        }
        instanced.computeBoundingBox()
        instanced.computeBoundingSphere()
        if (entry.hasDynamicFurniture) {
          if (instanced.boundingBox) {
            instanced.boundingBox.min.x -= 0.55
            instanced.boundingBox.min.z -= 0.55
            instanced.boundingBox.max.x += 0.55
            instanced.boundingBox.max.z += 0.55
          }
          if (instanced.boundingSphere) {
            instanced.boundingSphere.radius += 0.65
          }
        }
        if (animBucketChunks && animBucketChunks[entry.chunkIndex]) {
          const list = animBucketChunks[entry.chunkIndex]
          for (let aIdx = 0; aIdx < list.length; aIdx += 1) {
            list[aIdx].instancedMesh = instanced
          }
        }
        instanced.userData = {
          partName: bucket.primaryPartName,
          layerName: `props-instanced-${bucket.primaryPartName}`,
          materialKey: bucket.materialKey,
          instanceCount: count,
          isSpatialChunk: splitAcrossChunks,
          chunkIndex: chunkMeta ? chunkMeta.index : entry.chunkIndex,
          chunkX: chunkMeta ? chunkMeta.cx : 0,
          chunkZ: chunkMeta ? chunkMeta.cz : 0,
          ...(splitAcrossChunks && chunkMeta
            ? {
                chunkBounds: {
                  minX: chunkMeta.minX,
                  maxX: chunkMeta.maxX,
                  minZ: chunkMeta.minZ,
                  maxZ: chunkMeta.maxZ,
                },
              }
            : null),
        }
        rootGroup.add(instanced)
        meshCount += 1
      }
    }
  }

  rootGroup.userData = {
    propCount: builtCount,
    meshCount,
    instanceCount: totalSubInstances,
    placedProps: placedMeta,
    furnitureAnimTargets,
    chunkLayout: {
      chunkCols: propChunkLayout.chunkCols,
      chunkRows: propChunkLayout.chunkRows,
      isChunked: propChunkLayout.isChunked,
    },
  }

  return rootGroup
}

export function syncEnvironmentalPropsQuality(propsGroup, qualityPreset = 'high') {
  if (!propsGroup) return false
  const materials = getEnvironmentalPropMaterials({ qualityPreset })
  propsGroup.traverse((node) => {
    if (!node.isMesh) return
    const key = node.userData?.materialKey
    if (key && materials[key] && node.material !== materials[key]) {
      node.material = materials[key]
    }
  })
  return true
}
