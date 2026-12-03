import * as THREE from 'three'
import { createRng } from '../../utils/rng.js'
import {
  PROP_COLLIDER_SPECS,
  PROP_PLACEMENT_SPECS,
  placeEnvironmentalProps,
} from '../generation/environmentalPropPlacement.js'
import {
  WALL_COLLAPSE_CONSTANTS,
  placeCeilingCollapseDecoys,
  placeElectricalWiringDecoys,
  placeFallingPipesDecoys,
  placeFloorGrateDecoys,
  placeHazards,
  placeSteamPipeDecoys,
  placeSuspendedMachineryDecoys,
  placeVentilationDuctDecoys,
  placeWallCollapseDecoys,
  placeWaterTankDecoys,
  resolveFloorGrateCutouts,
} from '../generation/hazardPlacement.js'
import {
  placeHidingSpots,
  resolveFloorHatchCutouts,
} from '../generation/hidingSpotPlacement.js'
import { CELL_TYPES } from '../generation/mazeConfig.js'
import {
  ENVIRONMENTAL_OBJECT_TYPES,
  SANDBOX_CATEGORY_IDS,
  isSandboxItemEnabled,
} from '../sandbox/sandboxConfig.js'
import {
  HIDING_SPOT_CONFIG,
  HIDING_SPOT_TYPES,
  localToWorldSpotOffset,
} from '../mechanics/hidingConfig.js'
import { CELL_SIZE, WALL_HEIGHT, gridToWorld } from '../world/worldCoords.js'
import { resolveElevatorShaftCutouts } from './buildElevatorShafts.js'
import { getEnvironmentalPropTextureSet } from './buildEnvironmentalProps.js'
import { MAZE_CEILING_CONFIG } from './buildMazeCeiling.js'
import {
  getMazeSurfaceTextureSet,
  resolveTextureQualityPreset,
} from './mazeSurfaceTextures.js'
import { markSharedResource, registerSharedPoolClearer } from './sharedResources.js'
import {
  buildChunkedLayerNode,
  createMazeChunkLayout,
  shouldChunkLayer,
} from './spatialChunking.js'

const WALL_CAP_HEIGHT = 0.14
const CELL_HALF = CELL_SIZE * 0.5 // 2.0m
const PILASTER_SEGMENT_INSET = 0.46
const PILASTER_PLINTH_OUTER_REACH = 0.08
const PILASTER_CLEAR_PAD = 0.06
const MAX_WALL_PROTRUSION = 0.042
const MAX_FLOOR_CHIP_REACH = 0.135
const MIN_CLEAR_SPAN_WIDTH = 0.56

export const WALL_DAMAGE_FAMILIES = Object.freeze({
  ANGULAR_SLAB_PEEL: 'angular_slab_peel',
  FORMWORK_SEAM_DELAMINATION: 'formwork_seam_delamination',
  CORNER_SHEAR_FRACTURE: 'corner_shear_fracture',
  TERRACED_MULTI_DEPTH_SPALL: 'terraced_multi_depth_spall',
  MULTI_BRANCH_CRACK_NETWORK: 'multi_branch_crack_network',
})

export const CEILING_DAMAGE_FAMILIES = Object.freeze({
  SOFFIT_SLAB_DELAMINATION: 'soffit_slab_delamination',
  BEAM_EDGE_SPALL: 'beam_edge_spall',
  RIB_SHEAR_FRACTURE: 'rib_shear_fracture',
  CEILING_BRANCH_CRACK_NETWORK: 'ceiling_branch_crack_network',
})

export const CEILING_SURFACE_TYPES = Object.freeze({
  SOFFIT: 'soffit',
  BEAM: 'beam',
  RIB: 'rib',
})

export const FLOOR_DAMAGE_FAMILIES = Object.freeze({
  SLAB_EXPANSION_JOINT_SPALL: 'slab_expansion_joint_spall',
  FLOOR_FLAKE_POCKMARK: 'floor_flake_pockmark',
  CORNER_IMPACT_FRACTURE: 'corridor_corner_impact_fracture',
  FLOOR_SETTLEMENT_CRACK: 'floor_settlement_crack',
})

export const DETERIORATION_PROFILES = {
  HAIRLINE_BRANCH_CRACK: 'hairline_branch_crack',
  CHIPPED_EDGE_SPALL: 'chipped_edge_spall',
  SHALLOW_RECESSED_SPALL: 'shallow_recessed_spall',
  DEEP_CAVITY_FRACTURE: 'deep_cavity_fracture',
  EXPOSED_REBAR_BREAK: 'exposed_rebar_break',
  FORMWORK_SEAM_DELAMINATION: 'formwork_seam_delamination',
}

export const STRUCTURAL_DETERIORATION_PALETTE = {
  spallConcrete: 0x2f405b, // Matches wallBody slate concrete so fractured rims blend naturally
  cavityInterior: 0x182130, // Darkened recessed concrete core / crushed aggregate
  fracturedCrack: 0x0f1520, // Matte shadowed fracture crevice
  exposedRebar: 0x452b20, // Heavily oxidized dark matte reinforcing steel
  ceilingSpallConcrete: 0x28384f, // Matches MAZE_CEILING_PALETTE deck/beam slate concrete
  ceilingCavityInterior: 0x151e2c, // Darkened ceiling aggregate cavity core
  floorSpallConcrete: 0x1f2d43, // Matches MAZE_MESH_PALETTE.floor slate concrete with crisp fractured rim contrast
  floorCavityInterior: 0x101724, // Darkened floor aggregate & sub-slab fracture bed
}

const WALL_FACE_DIRS = [
  { name: 'north', dr: -1, dc: 0, nx: 0, nz: -1, tx: -1, tz: 0, pathSide: 'south' },
  { name: 'south', dr: 1, dc: 0, nx: 0, nz: 1, tx: 1, tz: 0, pathSide: 'north' },
  { name: 'east', dr: 0, dc: 1, nx: 1, nz: 0, tx: 0, tz: -1, pathSide: 'west' },
  { name: 'west', dr: 0, dc: -1, nx: -1, nz: 0, tx: 0, tz: 1, pathSide: 'east' },
]

const QUALITY_DENSITY_SCALE = {
  performance: 0.58,
  balanced: 0.82,
  high: 1.0,
}

const DEFAULT_WALL_PROP_HEIGHTS = {
  electrical_panel: 2.28,
  storage_locker: 1.98,
  storage_shelf: 1.56,
  filing_cabinet: 1.44,
  filing_cabinet_overturned: 0.72,
  desk_broken: 0.86,
  chair_broken: 0.94,
  chair_overturned: 0.65,
  industrial_barrel: 0.98,
  wooden_crate: 0.68,
  toolbox: 0.42,
  debris_pile: 0.52,
}

const deteriorationMaterialPool = new Map()

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v))
}

function lerp(a, b, t) {
  return a + (b - a) * t
}

function isFinitePoint3(p) {
  return (
    Array.isArray(p) &&
    p.length >= 3 &&
    Number.isFinite(p[0]) &&
    Number.isFinite(p[1]) &&
    Number.isFinite(p[2])
  )
}

function hash2i(ix, iy, seed) {
  let h = (ix * 374761393 + iy * 668265263 + seed * 1442695041) | 0
  h = ((h ^ (h >>> 13)) * 1274126177) | 0
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295
}

function smoothValueNoise(x, y, seed) {
  const ix = Math.floor(x)
  const iy = Math.floor(y)
  const fx = x - ix
  const fy = y - iy
  const sx = fx * fx * (3 - 2 * fx)
  const sy = fy * fy * (3 - 2 * fy)

  const n00 = hash2i(ix, iy, seed)
  const n10 = hash2i(ix + 1, iy, seed)
  const n01 = hash2i(ix, iy + 1, seed)
  const n11 = hash2i(ix + 1, iy + 1, seed)

  return lerp(lerp(n00, n10, sx), lerp(n01, n11, sx), sy)
}

function sampleRegionalDamageField(row, col, rows, cols, seedNum) {
  const u = ((col + 0.5) / Math.max(4, cols)) * 3.1
  const v = ((row + 0.5) / Math.max(4, rows)) * 3.1
  const low = smoothValueNoise(u, v, seedNum + 101)
  const mid = smoothValueNoise(u * 2.35 + 3.7, v * 2.35 + 1.9, seedNum + 317)
  const cluster = smoothValueNoise(u * 4.9 + 11.3, v * 4.9 + 7.1, seedNum + 613)
  return clamp(low * 0.45 + mid * 0.35 + cluster * 0.2, 0, 1)
}

function normalizeSeedNumber(seed) {
  if (typeof seed === 'number' && Number.isFinite(seed)) {
    return Math.abs(Math.floor(seed)) % 100000
  }
  const str = String(seed ?? 'maze-deterioration')
  let hash = 2166136261
  for (let i = 0; i < str.length; i += 1) {
    hash ^= str.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  return (hash >>> 0) % 100000
}

function syncMaterialTextures(mat, texBundle) {
  if (!mat || !texBundle) return
  if (
    mat.map !== texBundle.map ||
    mat.roughnessMap !== texBundle.roughnessMap ||
    mat.bumpMap !== texBundle.bumpMap
  ) {
    mat.map = texBundle.map || null
    mat.roughnessMap = texBundle.roughnessMap || null
    mat.bumpMap = texBundle.bumpMap || null
    mat.needsUpdate = true
  }
}

export function getStructuralDeteriorationMaterials(options = {}) {
  const preset = resolveTextureQualityPreset(options?.qualityPreset)
  const surfaceSet = getMazeSurfaceTextureSet({ qualityPreset: preset })
  const propTexSet = getEnvironmentalPropTextureSet({ qualityPreset: preset })

  let spallConcrete = deteriorationMaterialPool.get(`${preset}:mat:spallConcrete`)
  if (!spallConcrete) {
    spallConcrete = markSharedResource(
      new THREE.MeshStandardMaterial({
        color: STRUCTURAL_DETERIORATION_PALETTE.spallConcrete,
        map: surfaceSet.wall.map,
        roughnessMap: surfaceSet.wall.roughnessMap,
        bumpMap: surfaceSet.wall.bumpMap,
        bumpScale: 0.062,
        roughness: 0.95,
        metalness: 0.015,
        envMapIntensity: 0.36,
        vertexColors: true,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
      })
    )
    deteriorationMaterialPool.set(`${preset}:mat:spallConcrete`, spallConcrete)
  } else {
    syncMaterialTextures(spallConcrete, surfaceSet.wall)
  }

  let cavityInterior = deteriorationMaterialPool.get(`${preset}:mat:cavityInterior`)
  if (!cavityInterior) {
    cavityInterior = markSharedResource(
      new THREE.MeshStandardMaterial({
        color: STRUCTURAL_DETERIORATION_PALETTE.cavityInterior,
        map: surfaceSet.wall.map,
        roughnessMap: surfaceSet.wall.roughnessMap,
        bumpMap: surfaceSet.wall.bumpMap,
        bumpScale: 0.072,
        roughness: 0.97,
        metalness: 0.01,
        envMapIntensity: 0.2,
        vertexColors: true,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      })
    )
    deteriorationMaterialPool.set(`${preset}:mat:cavityInterior`, cavityInterior)
  } else {
    syncMaterialTextures(cavityInterior, surfaceSet.wall)
  }

  let fracturedCrack = deteriorationMaterialPool.get(`${preset}:mat:fracturedCrack`)
  if (!fracturedCrack) {
    fracturedCrack = markSharedResource(
      new THREE.MeshStandardMaterial({
        color: STRUCTURAL_DETERIORATION_PALETTE.fracturedCrack,
        roughnessMap: surfaceSet.wall.roughnessMap,
        bumpMap: surfaceSet.wall.bumpMap,
        bumpScale: 0.04,
        roughness: 0.98,
        metalness: 0.0,
        envMapIntensity: 0.14,
        vertexColors: true,
        polygonOffset: true,
        polygonOffsetFactor: -3,
        polygonOffsetUnits: -3,
      })
    )
    deteriorationMaterialPool.set(`${preset}:mat:fracturedCrack`, fracturedCrack)
  } else {
    syncMaterialTextures(fracturedCrack, {
      map: null,
      roughnessMap: surfaceSet.wall.roughnessMap,
      bumpMap: surfaceSet.wall.bumpMap,
    })
  }

  let exposedRebar = deteriorationMaterialPool.get(`${preset}:mat:exposedRebar`)
  if (!exposedRebar) {
    exposedRebar = markSharedResource(
      new THREE.MeshStandardMaterial({
        color: STRUCTURAL_DETERIORATION_PALETTE.exposedRebar,
        map: propTexSet.rustMetal.map,
        roughnessMap: propTexSet.rustMetal.roughnessMap,
        bumpMap: propTexSet.rustMetal.bumpMap,
        bumpScale: 0.042,
        roughness: 0.94,
        metalness: 0.16,
        envMapIntensity: 0.22,
        vertexColors: true,
      })
    )
    deteriorationMaterialPool.set(`${preset}:mat:exposedRebar`, exposedRebar)
  } else {
    syncMaterialTextures(exposedRebar, propTexSet.rustMetal)
  }

  let ceilingSpallConcrete = deteriorationMaterialPool.get(`${preset}:mat:ceilingSpallConcrete`)
  if (!ceilingSpallConcrete) {
    ceilingSpallConcrete = markSharedResource(
      new THREE.MeshStandardMaterial({
        color: STRUCTURAL_DETERIORATION_PALETTE.ceilingSpallConcrete,
        map: surfaceSet.ceiling.map,
        roughnessMap: surfaceSet.ceiling.roughnessMap,
        bumpMap: surfaceSet.ceiling.bumpMap,
        bumpScale: 0.058,
        roughness: 0.95,
        metalness: 0.015,
        envMapIntensity: 0.36,
        vertexColors: true,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
      })
    )
    deteriorationMaterialPool.set(`${preset}:mat:ceilingSpallConcrete`, ceilingSpallConcrete)
  } else {
    syncMaterialTextures(ceilingSpallConcrete, surfaceSet.ceiling)
  }

  let ceilingCavityInterior = deteriorationMaterialPool.get(`${preset}:mat:ceilingCavityInterior`)
  if (!ceilingCavityInterior) {
    ceilingCavityInterior = markSharedResource(
      new THREE.MeshStandardMaterial({
        color: STRUCTURAL_DETERIORATION_PALETTE.ceilingCavityInterior,
        map: surfaceSet.ceiling.map,
        roughnessMap: surfaceSet.ceiling.roughnessMap,
        bumpMap: surfaceSet.ceiling.bumpMap,
        bumpScale: 0.07,
        roughness: 0.97,
        metalness: 0.01,
        envMapIntensity: 0.18,
        vertexColors: true,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      })
    )
    deteriorationMaterialPool.set(`${preset}:mat:ceilingCavityInterior`, ceilingCavityInterior)
  } else {
    syncMaterialTextures(ceilingCavityInterior, surfaceSet.ceiling)
  }

  let floorSpallConcrete = deteriorationMaterialPool.get(`${preset}:mat:floorSpallConcrete`)
  if (!floorSpallConcrete) {
    floorSpallConcrete = markSharedResource(
      new THREE.MeshStandardMaterial({
        color: STRUCTURAL_DETERIORATION_PALETTE.floorSpallConcrete,
        map: surfaceSet.floor.map,
        roughnessMap: surfaceSet.floor.roughnessMap,
        bumpMap: surfaceSet.floor.bumpMap,
        bumpScale: 0.052,
        roughness: 0.96,
        metalness: 0.015,
        envMapIntensity: 0.44,
        vertexColors: true,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
      })
    )
    deteriorationMaterialPool.set(`${preset}:mat:floorSpallConcrete`, floorSpallConcrete)
  } else {
    syncMaterialTextures(floorSpallConcrete, surfaceSet.floor)
  }

  let floorCavityInterior = deteriorationMaterialPool.get(`${preset}:mat:floorCavityInterior`)
  if (!floorCavityInterior) {
    floorCavityInterior = markSharedResource(
      new THREE.MeshStandardMaterial({
        color: STRUCTURAL_DETERIORATION_PALETTE.floorCavityInterior,
        map: surfaceSet.floor.map,
        roughnessMap: surfaceSet.floor.roughnessMap,
        bumpMap: surfaceSet.floor.bumpMap,
        bumpScale: 0.068,
        roughness: 0.98,
        metalness: 0.01,
        envMapIntensity: 0.2,
        vertexColors: true,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      })
    )
    deteriorationMaterialPool.set(`${preset}:mat:floorCavityInterior`, floorCavityInterior)
  } else {
    syncMaterialTextures(floorCavityInterior, surfaceSet.floor)
  }

  let floorFracturedCrack = deteriorationMaterialPool.get(`${preset}:mat:floorFracturedCrack`)
  if (!floorFracturedCrack) {
    floorFracturedCrack = markSharedResource(
      new THREE.MeshStandardMaterial({
        color: STRUCTURAL_DETERIORATION_PALETTE.fracturedCrack,
        roughnessMap: surfaceSet.floor.roughnessMap,
        bumpMap: surfaceSet.floor.bumpMap,
        bumpScale: 0.042,
        roughness: 0.98,
        metalness: 0.0,
        envMapIntensity: 0.14,
        vertexColors: true,
        polygonOffset: true,
        polygonOffsetFactor: -3,
        polygonOffsetUnits: -3,
      })
    )
    deteriorationMaterialPool.set(`${preset}:mat:floorFracturedCrack`, floorFracturedCrack)
  } else {
    syncMaterialTextures(floorFracturedCrack, {
      map: null,
      roughnessMap: surfaceSet.floor.roughnessMap,
      bumpMap: surfaceSet.floor.bumpMap,
    })
  }

  return {
    spallConcrete,
    cavityInterior,
    fracturedCrack,
    exposedRebar,
    ceilingSpallConcrete,
    ceilingCavityInterior,
    floorSpallConcrete,
    floorCavityInterior,
    floorFracturedCrack,
  }
}

export function disposeStructuralDeteriorationPools() {
  for (const mat of deteriorationMaterialPool.values()) {
    mat?.dispose?.()
  }
  deteriorationMaterialPool.clear()
}

export function getStructuralDeteriorationPoolStats() {
  return {
    materials: deteriorationMaterialPool.size,
  }
}

registerSharedPoolClearer(disposeStructuralDeteriorationPools)

function isWallAt(grid, r, c) {
  const rows = grid.length
  const cols = grid[0]?.length || 0
  return r < 0 || r >= rows || c < 0 || c >= cols || grid[r][c] === CELL_TYPES.WALL
}

function isEvenWallNode(grid, r, c) {
  const rows = grid.length
  const cols = grid[0]?.length || 0
  return (
    r >= 0 &&
    r < rows &&
    c >= 0 &&
    c < cols &&
    r % 2 === 0 &&
    c % 2 === 0 &&
    grid[r][c] === CELL_TYPES.WALL
  )
}

/**
 * Computes safe lateral [minT, maxT] range along wall `(wr, wc)` facing `(pr, pc)`
 * strictly clear of pilasters and perpendicular adjacent walls.
 */
function computeWallFaceSafeSpan(grid, wr, wc, pr, pc, dir) {
  let minT = -CELL_HALF
  let maxT = CELL_HALF
  const selfEven = isEvenWallNode(grid, wr, wc)
  let leftTransitionType = 'open'
  let rightTransitionType = 'open'

  for (const sign of [-1, 1]) {
    const sideWallR = wr + sign * dir.tz
    const sideWallC = wc + sign * dir.tx
    const sidePathR = pr + sign * dir.tz
    const sidePathC = pc + sign * dir.tx

    let inset = 0.08
    let transition = 'open'
    if (selfEven) {
      inset = Math.max(inset, PILASTER_SEGMENT_INSET + PILASTER_CLEAR_PAD)
      transition = 'self_pilaster'
    }
    if (isEvenWallNode(grid, sideWallR, sideWallC)) {
      inset = Math.max(inset, PILASTER_PLINTH_OUTER_REACH + PILASTER_CLEAR_PAD)
      transition = 'adjacent_pilaster'
    }
    if (isWallAt(grid, sidePathR, sidePathC)) {
      inset = Math.max(inset, PILASTER_PLINTH_OUTER_REACH + 0.06)
      transition = transition === 'open' ? 'inner_corner' : transition
    }

    if (sign < 0) {
      minT = Math.max(minT, -CELL_HALF + inset)
      leftTransitionType = transition
    } else {
      maxT = Math.min(maxT, CELL_HALF - inset)
      rightTransitionType = transition
    }
  }

  return { minT, maxT, leftTransitionType, rightTransitionType }
}

function createGeometryAccumulator() {
  return {
    positions: [],
    normals: [],
    uvs: [],
    colors: [],
    indices: [],
    vertexCount: 0,
  }
}

function pushVertex(acc, x, y, z, nx, ny, nz, u, v, r, g, b) {
  if (
    !Number.isFinite(x) ||
    !Number.isFinite(y) ||
    !Number.isFinite(z) ||
    !Number.isFinite(nx) ||
    !Number.isFinite(ny) ||
    !Number.isFinite(nz)
  ) {
    return -1
  }
  acc.positions.push(x, y, z)
  acc.normals.push(nx, ny, nz)
  acc.uvs.push(Number.isFinite(u) ? u : 0, Number.isFinite(v) ? v : 0)
  acc.colors.push(
    clamp(Number.isFinite(r) ? r : 1, 0.25, 1.35),
    clamp(Number.isFinite(g) ? g : 1, 0.25, 1.35),
    clamp(Number.isFinite(b) ? b : 1, 0.25, 1.35)
  )
  const idx = acc.vertexCount
  acc.vertexCount += 1
  return idx
}

function addTriangle(
  acc,
  ax,
  ay,
  az,
  bx,
  by,
  bz,
  cx,
  cy,
  cz,
  uvA,
  uvB,
  uvC,
  colA,
  colB,
  colC,
  expectedDir = null
) {
  if (
    !Number.isFinite(ax) ||
    !Number.isFinite(ay) ||
    !Number.isFinite(az) ||
    !Number.isFinite(bx) ||
    !Number.isFinite(by) ||
    !Number.isFinite(bz) ||
    !Number.isFinite(cx) ||
    !Number.isFinite(cy) ||
    !Number.isFinite(cz)
  ) {
    return
  }

  const e1x = bx - ax
  const e1y = by - ay
  const e1z = bz - az
  const e2x = cx - ax
  const e2y = cy - ay
  const e2z = cz - az

  let nx = e1y * e2z - e1z * e2y
  let ny = e1z * e2x - e1x * e2z
  let nz = e1x * e2y - e1y * e2x
  const len = Math.hypot(nx, ny, nz)
  if (!Number.isFinite(len) || len < 1e-6) return

  nx /= len
  ny /= len
  nz /= len

  let swapBC = false
  if (expectedDir) {
    const dot = nx * expectedDir.x + ny * expectedDir.y + nz * expectedDir.z
    if (dot < 0) {
      swapBC = true
      nx = -nx
      ny = -ny
      nz = -nz
    }
  }

  if (swapBC) {
    const ia = pushVertex(acc, ax, ay, az, nx, ny, nz, uvA[0], uvA[1], colA[0], colA[1], colA[2])
    const ic = pushVertex(acc, cx, cy, cz, nx, ny, nz, uvC[0], uvC[1], colC[0], colC[1], colC[2])
    const ib = pushVertex(acc, bx, by, bz, nx, ny, nz, uvB[0], uvB[1], colB[0], colB[1], colB[2])
    if (ia >= 0 && ib >= 0 && ic >= 0) {
      acc.indices.push(ia, ic, ib)
    }
  } else {
    const ia = pushVertex(acc, ax, ay, az, nx, ny, nz, uvA[0], uvA[1], colA[0], colA[1], colA[2])
    const ib = pushVertex(acc, bx, by, bz, nx, ny, nz, uvB[0], uvB[1], colB[0], colB[1], colB[2])
    const ic = pushVertex(acc, cx, cy, cz, nx, ny, nz, uvC[0], uvC[1], colC[0], colC[1], colC[2])
    if (ia >= 0 && ib >= 0 && ic >= 0) {
      acc.indices.push(ia, ib, ic)
    }
  }
}

function addQuad(acc, p0, p1, p2, p3, uv0, uv1, uv2, uv3, c0, c1, c2, c3, expectedDir = null) {
  if (!isFinitePoint3(p0) || !isFinitePoint3(p1) || !isFinitePoint3(p2) || !isFinitePoint3(p3)) {
    return
  }

  const ax = p0[0]
  const ay = p0[1]
  const az = p0[2]
  const bx = p1[0]
  const by = p1[1]
  const bz = p1[2]
  const cx = p2[0]
  const cy = p2[1]
  const cz = p2[2]
  const dx = p3[0]
  const dy = p3[1]
  const dz = p3[2]

  const e1x = bx - ax
  const e1y = by - ay
  const e1z = bz - az
  const e2x = cx - ax
  const e2y = cy - ay
  const e2z = cz - az
  let n1x = e1y * e2z - e1z * e2y
  let n1y = e1z * e2x - e1x * e2z
  let n1z = e1x * e2y - e1y * e2x
  const len1 = Math.hypot(n1x, n1y, n1z)

  const f2x = dx - ax
  const f2y = dy - ay
  const f2z = dz - az
  let n2x = e2y * f2z - e2z * f2y
  let n2y = e2z * f2x - e2x * f2z
  let n2z = e2x * f2y - e2y * f2x
  const len2 = Math.hypot(n2x, n2y, n2z)

  if (len1 >= 1e-6 && len2 >= 1e-6) {
    n1x /= len1
    n1y /= len1
    n1z /= len1
    n2x /= len2
    n2y /= len2
    n2z /= len2

    let flip1 = false
    let flip2 = false
    if (expectedDir) {
      if (n1x * expectedDir.x + n1y * expectedDir.y + n1z * expectedDir.z < 0) {
        flip1 = true
        n1x = -n1x
        n1y = -n1y
        n1z = -n1z
      }
      if (n2x * expectedDir.x + n2y * expectedDir.y + n2z * expectedDir.z < 0) {
        flip2 = true
        n2x = -n2x
        n2y = -n2y
        n2z = -n2z
      }
    }

    if (flip1 === flip2) {
      let nx = n1x + n2x
      let ny = n1y + n2y
      let nz = n1z + n2z
      const nLen = Math.hypot(nx, ny, nz)
      if (nLen > 0.25 && n1x * n2x + n1y * n2y + n1z * n2z > 0.2) {
        nx /= nLen
        ny /= nLen
        nz /= nLen
        const i0 = pushVertex(acc, ax, ay, az, nx, ny, nz, uv0[0], uv0[1], c0[0], c0[1], c0[2])
        const i1 = pushVertex(acc, bx, by, bz, nx, ny, nz, uv1[0], uv1[1], c1[0], c1[1], c1[2])
        const i2 = pushVertex(acc, cx, cy, cz, nx, ny, nz, uv2[0], uv2[1], c2[0], c2[1], c2[2])
        const i3 = pushVertex(acc, dx, dy, dz, nx, ny, nz, uv3[0], uv3[1], c3[0], c3[1], c3[2])
        if (i0 >= 0 && i1 >= 0 && i2 >= 0 && i3 >= 0) {
          if (flip1) {
            acc.indices.push(i0, i2, i1, i0, i3, i2)
          } else {
            acc.indices.push(i0, i1, i2, i0, i2, i3)
          }
          return
        }
      }
    }
  }

  addTriangle(acc, ax, ay, az, bx, by, bz, cx, cy, cz, uv0, uv1, uv2, c0, c1, c2, expectedDir)
  addTriangle(acc, ax, ay, az, cx, cy, cz, dx, dy, dz, uv0, uv2, uv3, c0, c2, c3, expectedDir)
}

function createGeometryAccumulatorArray(count) {
  return Array.from({ length: count }, () => createGeometryAccumulator())
}

function mergeGeometryAccumulators(accumulators) {
  const merged = createGeometryAccumulator()
  for (let aIdx = 0; aIdx < accumulators.length; aIdx += 1) {
    const acc = accumulators[aIdx]
    if (!acc || acc.vertexCount === 0 || acc.indices.length === 0) continue
    const baseVertex = merged.vertexCount
    for (let i = 0; i < acc.positions.length; i += 1) {
      merged.positions.push(acc.positions[i])
      merged.normals.push(acc.normals[i])
      merged.colors.push(acc.colors[i])
    }
    for (let i = 0; i < acc.uvs.length; i += 1) {
      merged.uvs.push(acc.uvs[i])
    }
    for (let i = 0; i < acc.indices.length; i += 1) {
      merged.indices.push(baseVertex + acc.indices[i])
    }
    merged.vertexCount += acc.vertexCount
  }
  return merged
}

function buildAccumulatorGeometry(acc) {
  if (!acc || acc.vertexCount === 0 || acc.indices.length === 0) return null

  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(acc.positions, 3))
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(acc.normals, 3))
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(acc.uvs, 2))
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(acc.colors, 3))
  const indexArray =
    acc.vertexCount > 65535 ? new Uint32Array(acc.indices) : new Uint16Array(acc.indices)
  geometry.setIndex(new THREE.BufferAttribute(indexArray, 1))
  geometry.computeBoundingBox()
  geometry.computeBoundingSphere()
  return geometry
}

function finalizeChunkedAccumulatorNode(
  accumulators,
  material,
  name,
  layout,
  { castShadow = false, receiveShadow = true } = {}
) {
  let totalIndices = 0
  let occupiedChunks = 0
  for (let i = 0; i < accumulators.length; i += 1) {
    const len = accumulators[i]?.indices?.length || 0
    totalIndices += len
    if (len > 0) {
      occupiedChunks += 1
    }
  }
  if (totalIndices === 0) return null

  const totalTriangles = Math.floor(totalIndices / 3)
  const shouldChunk = shouldChunkLayer({
    layout,
    triangleCount: totalTriangles,
    occupiedChunks,
    minTrianglesForSpatialChunk: 90,
  })

  const chunkEntries = []
  if (shouldChunk) {
    for (let i = 0; i < accumulators.length; i += 1) {
      const geo = buildAccumulatorGeometry(accumulators[i])
      if (geo) {
        chunkEntries.push({ chunkIndex: i, geometry: geo })
      }
    }
  } else {
    const merged = mergeGeometryAccumulators(accumulators)
    const geo = buildAccumulatorGeometry(merged)
    if (geo) {
      chunkEntries.push({ chunkIndex: 0, geometry: geo })
    }
  }

  return buildChunkedLayerNode({
    layerName: name,
    chunkEntries,
    material,
    castShadow,
    receiveShadow,
    layout: shouldChunk ? layout : { ...layout, isChunked: false },
  })
}

function sampleWallCellTone(r, c) {
  const hashA = (((r * 73856093) ^ (c * 19349663)) >>> 0) / 4294967295
  const hashB = (((r * 83492791) ^ (c * 2971215073)) >>> 0) / 4294967295
  const wallTone = 0.89 + hashA * 0.16
  const chromaShift = (hashB - 0.5) * 0.045
  return [
    wallTone + chromaShift,
    wallTone + (hashB > 0.65 ? 0.012 : 0),
    wallTone - chromaShift * 0.6,
  ]
}

function toWorldPoint(wallWorld, dir, t, y, d) {
  const faceDist = CELL_HALF + d
  return [
    wallWorld.x + dir.nx * faceDist + dir.tx * t,
    y,
    wallWorld.z + dir.nz * faceDist + dir.tz * t,
  ]
}

// ============================================================================
// 2D Wall-Plane Polygon Construction, Containment, & Ear-Clipping Triangulation
// ============================================================================

function polygonSignedArea2D(pts) {
  let area = 0
  for (let i = 0; i < pts.length; i += 1) {
    const a = pts[i]
    const b = pts[(i + 1) % pts.length]
    area += a.t * b.y - b.t * a.y
  }
  return area * 0.5
}

function ensureCCW2D(pts) {
  if (!Array.isArray(pts) || pts.length < 3) return []
  const cleaned = []
  for (let i = 0; i < pts.length; i += 1) {
    const p = pts[i]
    if (!Number.isFinite(p?.t) || !Number.isFinite(p?.y)) continue
    const prev = cleaned[cleaned.length - 1]
    if (!prev || Math.hypot(p.t - prev.t, p.y - prev.y) > 0.005) {
      cleaned.push({ t: p.t, y: p.y })
    }
  }
  if (cleaned.length >= 3) {
    const first = cleaned[0]
    const last = cleaned[cleaned.length - 1]
    if (Math.hypot(first.t - last.t, first.y - last.y) <= 0.005) {
      cleaned.pop()
    }
  }
  if (cleaned.length < 3) return []
  if (polygonSignedArea2D(cleaned) < 0) {
    cleaned.reverse()
  }
  return Math.abs(polygonSignedArea2D(cleaned)) > 1e-4 ? cleaned : []
}

function pointInTriangle2D(px, py, ax, ay, bx, by, cx, cy) {
  const c1 = (bx - ax) * (py - ay) - (by - ay) * (px - ax)
  const c2 = (cx - bx) * (py - by) - (cy - by) * (px - bx)
  const c3 = (ax - cx) * (py - cy) - (ay - cy) * (px - cx)
  return c1 >= -1e-6 && c2 >= -1e-6 && c3 >= -1e-6
}

/**
 * Simple-polygon ear clipping in 2D `(t, y)` wall space.
 * Supports concave notches, L-wedges, and jagged slab peels cleanly.
 */
function triangulatePolygon2D(pts) {
  const ccw = ensureCCW2D(pts)
  if (ccw.length < 3) return []
  if (ccw.length === 3) return [[0, 1, 2]]

  const indices = ccw.map((_, idx) => idx)
  const triangles = []
  let guard = 0
  const maxIterations = ccw.length * ccw.length + 16

  while (indices.length > 3 && guard < maxIterations) {
    guard += 1
    let earFound = false
    const n = indices.length

    for (let i = 0; i < n; i += 1) {
      const iPrev = indices[(i - 1 + n) % n]
      const iCurr = indices[i]
      const iNext = indices[(i + 1) % n]

      const a = ccw[iPrev]
      const b = ccw[iCurr]
      const c = ccw[iNext]

      const cross = (b.t - a.t) * (c.y - a.y) - (b.y - a.y) * (c.t - a.t)
      if (cross <= 1e-6) continue

      let containsOther = false
      for (let j = 0; j < n; j += 1) {
        const idxTest = indices[j]
        if (idxTest === iPrev || idxTest === iCurr || idxTest === iNext) continue
        const p = ccw[idxTest]
        if (pointInTriangle2D(p.t, p.y, a.t, a.y, b.t, b.y, c.t, c.y)) {
          containsOther = true
          break
        }
      }
      if (containsOther) continue

      triangles.push([iPrev, iCurr, iNext])
      indices.splice(i, 1)
      earFound = true
      break
    }

    if (!earFound) break
  }

  if (indices.length === 3) {
    triangles.push([indices[0], indices[1], indices[2]])
  }

  return triangles.map(([i0, i1, i2]) => [ccw[i0], ccw[i1], ccw[i2]])
}

function pointInPolygon2D(pt, poly) {
  let inside = false
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i, i += 1) {
    const xi = poly[i].t
    const yi = poly[i].y
    const xj = poly[j].t
    const yj = poly[j].y
    const intersect =
      yi > pt.y !== yj > pt.y &&
      pt.t < ((xj - xi) * (pt.y - yi)) / (yj - yi + 1e-9) + xi
    if (intersect) inside = !inside
  }
  return inside
}

function getPolygonBounds2D(pts) {
  let minT = Infinity
  let maxT = -Infinity
  let minY = Infinity
  let maxY = -Infinity
  for (let i = 0; i < pts.length; i += 1) {
    const p = pts[i]
    if (p.t < minT) minT = p.t
    if (p.t > maxT) maxT = p.t
    if (p.y < minY) minY = p.y
    if (p.y > maxY) maxY = p.y
  }
  return { minT, maxT, minY, maxY }
}

/**
 * Fits a normalized polygon inside `[minT, maxT] x [minY, maxY]` cleanly
 * without clamping adjacent vertices into overlapping collinear edges.
 */
function fitPolygonInBounds(pts, minT, maxT, minY, maxY) {
  const ccw = ensureCCW2D(pts)
  if (ccw.length < 3) return []
  const bb = getPolygonBounds2D(ccw)
  const w = bb.maxT - bb.minT
  const h = bb.maxY - bb.minY
  const availW = maxT - minT
  const availH = maxY - minY
  if (w < 1e-4 || h < 1e-4 || availW < 0.04 || availH < 0.04) return []

  const sx = w > availW ? availW / w : 1
  const sy = h > availH ? availH / h : 1
  const cx = (bb.minT + bb.maxT) * 0.5
  const cy = (bb.minY + bb.maxY) * 0.5
  const clampedCx = clamp(cx, minT + (w * sx) * 0.5, maxT - (w * sx) * 0.5)
  const clampedCy = clamp(cy, minY + (h * sy) * 0.5, maxY - (h * sy) * 0.5)

  return ensureCCW2D(
    ccw.map((p) => ({
      t: clamp(clampedCx + (p.t - cx) * sx, minT, maxT),
      y: clamp(clampedCy + (p.y - cy) * sy, minY, maxY),
    }))
  )
}

/**
 * Emits a planar 2D wall polygon filled at `d` and an outward-tilted anchor
 * skirt back to `backD`, guaranteeing zero gaps and valid normals.
 */
function emitPolygonSurface(acc, poly, wallWorld, dir, d, backD, faceTone, edgeTone, anchorDir = null) {
  const ccw = ensureCCW2D(poly)
  if (ccw.length < 3) return
  const tris = triangulatePolygon2D(ccw)
  if (tris.length === 0) return

  const wallOutDir = { x: dir.nx, y: 0, z: dir.nz }
  for (let i = 0; i < tris.length; i += 1) {
    const [a, b, c] = tris[i]
    const wA = toWorldPoint(wallWorld, dir, a.t, a.y, d)
    const wB = toWorldPoint(wallWorld, dir, b.t, b.y, d)
    const wC = toWorldPoint(wallWorld, dir, c.t, c.y, d)
    addTriangle(
      acc,
      wA[0], wA[1], wA[2],
      wB[0], wB[1], wB[2],
      wC[0], wC[1], wC[2],
      [a.t * 0.55, a.y * 0.55],
      [b.t * 0.55, b.y * 0.55],
      [c.t * 0.55, c.y * 0.55],
      faceTone,
      faceTone,
      faceTone,
      wallOutDir
    )
  }

  if (backD !== null && backD !== d) {
    const cx = ccw.reduce((s, p) => s + p.t, 0) / ccw.length
    const cy = ccw.reduce((s, p) => s + p.y, 0) / ccw.length
    for (let i = 0; i < ccw.length; i += 1) {
      const a = ccw[i]
      const b = ccw[(i + 1) % ccw.length]
      const midT = (a.t + b.t) * 0.5 - cx
      const midY = (a.y + b.y) * 0.5 - cy
      const normHint = anchorDir || {
        x: dir.nx * 0.55 + dir.tx * midT,
        y: midY,
        z: dir.nz * 0.55 + dir.tz * midT,
      }
      const outA = toWorldPoint(wallWorld, dir, a.t, a.y, d)
      const outB = toWorldPoint(wallWorld, dir, b.t, b.y, d)
      const backA = toWorldPoint(wallWorld, dir, a.t, a.y, backD)
      const backB = toWorldPoint(wallWorld, dir, b.t, b.y, backD)
      addQuad(
        acc,
        backA,
        backB,
        outB,
        outA,
        [a.t * 0.55, a.y * 0.55],
        [b.t * 0.55, b.y * 0.55],
        [b.t * 0.55, b.y * 0.55],
        [a.t * 0.55, a.y * 0.55],
        edgeTone,
        edgeTone,
        faceTone,
        faceTone,
        normHint
      )
    }
  }
}

/**
 * Generates an angular, anisotropic, concave-capable polygon in `(t, y)` space
 * (replacing circular ellipses) by warping an irregular box/polygon skeleton
 * with corner chamfers, notched concave bays, and sheared straight edges.
 */
function buildAngularBreakoutPolygon(rng, centerT, centerY, halfW, halfH, tiltAngle, options = {}) {
  const mode = options.mode || (rng() < 0.5 ? 'notched_slab' : 'sheared_poly')
  const cosA = Math.cos(tiltAngle)
  const sinA = Math.sin(tiltAngle)
  const toTY = (lx, ly) => ({
    t: centerT + lx * cosA - ly * sinA,
    y: centerY + lx * sinA + ly * cosA,
  })

  const localPts = []
  if (mode === 'notched_slab') {
    // Skewed quadrangle skeleton subdivided with sharp concave notches & angular steps
    const skewX = (rng() - 0.5) * 0.42
    const taperTop = 0.65 + rng() * 0.55
    const taperBot = 0.65 + rng() * 0.55
    const corners = [
      { x: -halfW * taperBot, y: -halfH * (0.8 + rng() * 0.35) },
      { x: halfW * taperBot * (0.82 + rng() * 0.35), y: -halfH * (0.75 + rng() * 0.4) },
      { x: halfW * taperTop + halfW * skewX, y: halfH * (0.78 + rng() * 0.38) },
      { x: -halfW * taperTop + halfW * skewX, y: halfH * (0.75 + rng() * 0.4) },
    ]
    const notchEdge = Math.floor(rng() * 4)
    for (let e = 0; e < 4; e += 1) {
      const a = corners[e]
      const b = corners[(e + 1) % 4]
      localPts.push(a)

      const edgeDx = b.x - a.x
      const edgeDy = b.y - a.y
      const edgeLen = Math.hypot(edgeDx, edgeDy) || 1
      // Outward normal for CCW square edges
      const nx = edgeDy / edgeLen
      const ny = -edgeDx / edgeLen

      if (e === notchEdge) {
        const s1 = 0.28 + rng() * 0.14
        const s2 = clamp(s1 + 0.22 + rng() * 0.18, 0.48, 0.78)
        const sMid = (s1 + s2) * 0.5 + (rng() - 0.5) * 0.08
        const notchDepth = -Math.min(halfW, halfH) * (0.34 + rng() * 0.28)
        localPts.push({
          x: lerp(a.x, b.x, s1) + nx * (rng() - 0.3) * edgeLen * 0.06,
          y: lerp(a.y, b.y, s1) + ny * (rng() - 0.3) * edgeLen * 0.06,
        })
        localPts.push({
          x: lerp(a.x, b.x, sMid) + nx * notchDepth,
          y: lerp(a.y, b.y, sMid) + ny * notchDepth,
        })
        localPts.push({
          x: lerp(a.x, b.x, s2) + nx * (rng() - 0.3) * edgeLen * 0.06,
          y: lerp(a.y, b.y, s2) + ny * (rng() - 0.3) * edgeLen * 0.06,
        })
      } else {
        const subCount = rng() < 0.65 ? 1 : 2
        for (let k = 1; k <= subCount; k += 1) {
          const s = (k / (subCount + 1)) + (rng() - 0.5) * 0.12
          const jag = (rng() - 0.45) * Math.min(halfW, halfH) * 0.34
          localPts.push({
            x: lerp(a.x, b.x, clamp(s, 0.15, 0.85)) + nx * jag,
            y: lerp(a.y, b.y, clamp(s, 0.15, 0.85)) + ny * jag,
          })
        }
      }
    }
  } else {
    // Star-angular irregular polygon with explicit sharp vertex angles and concave pockets
    const nodeCount = 6 + Math.floor(rng() * 5) // 6..10 angular vertices
    let curAngle = rng() * Math.PI * 2
    const rawAngles = []
    for (let i = 0; i < nodeCount; i += 1) {
      rawAngles.push(curAngle)
      curAngle += ((Math.PI * 2) / nodeCount) * (0.45 + rng() * 1.1)
    }
    const maxSpan = rawAngles[rawAngles.length - 1] - rawAngles[0] + (Math.PI * 2) / nodeCount
    const normScale = (Math.PI * 2) / Math.max(1e-3, maxSpan)
    const baseAngle = rawAngles[0]
    for (let i = 0; i < nodeCount; i += 1) {
      const ang = baseAngle + (rawAngles[i] - baseAngle) * normScale
      const isNotch = i % 3 === 1 && rng() < 0.72
      const rxMul = isNotch ? 0.36 + rng() * 0.25 : 0.78 + rng() * 0.46
      const ryMul = isNotch ? 0.34 + rng() * 0.25 : 0.72 + rng() * 0.48
      localPts.push({
        x: Math.cos(ang) * halfW * rxMul,
        y: Math.sin(ang) * halfH * ryMul,
      })
    }
  }

  return ensureCCW2D(localPts.map((p) => toTY(p.x, p.y)))
}

/**
 * Generates a corner/edge right-angular, L-stepped, or oblique triangular shear wedge
 * flush along either an edge anchor (`minT` / `maxT`) or floor/top transition.
 */
function buildCornerShearWedgePolygon(rng, anchorT, anchorY, dirSignT, dirSignY, width, height, mode) {
  const pts = []
  if (mode === 'l_step') {
    const stepT1 = width * (0.34 + rng() * 0.18)
    const stepT2 = width * (0.72 + rng() * 0.22)
    const stepY1 = height * (0.32 + rng() * 0.18)
    const stepY2 = height * (0.72 + rng() * 0.22)
    pts.push({ t: anchorT, y: anchorY })
    pts.push({ t: anchorT + dirSignT * width, y: anchorY + dirSignY * height * (0.04 + rng() * 0.1) })
    pts.push({ t: anchorT + dirSignT * stepT2, y: anchorY + dirSignY * stepY1 * (0.75 + rng() * 0.3) })
    pts.push({ t: anchorT + dirSignT * stepT1 * (0.9 + rng() * 0.25), y: anchorY + dirSignY * stepY1 })
    pts.push({ t: anchorT + dirSignT * stepT1 * (0.65 + rng() * 0.25), y: anchorY + dirSignY * stepY2 })
    pts.push({ t: anchorT + dirSignT * width * (0.06 + rng() * 0.12), y: anchorY + dirSignY * height })
  } else if (mode === 'diagonal_wedge') {
    const notchRatio = 0.38 + rng() * 0.22
    pts.push({ t: anchorT, y: anchorY })
    pts.push({ t: anchorT + dirSignT * width, y: anchorY + dirSignY * height * (0.02 + rng() * 0.08) })
    pts.push({
      t: anchorT + dirSignT * width * (1 - notchRatio * 0.85),
      y: anchorY + dirSignY * height * (0.35 + rng() * 0.16),
    })
    pts.push({
      t: anchorT + dirSignT * width * (0.32 + rng() * 0.16),
      y: anchorY + dirSignY * height * (0.58 + rng() * 0.16),
    })
    pts.push({ t: anchorT, y: anchorY + dirSignY * height })
  } else {
    // Tapered asymmetric vertical corner peel
    pts.push({ t: anchorT, y: anchorY })
    pts.push({ t: anchorT + dirSignT * width * (0.72 + rng() * 0.28), y: anchorY + dirSignY * height * 0.14 })
    pts.push({ t: anchorT + dirSignT * width * (0.38 + rng() * 0.26), y: anchorY + dirSignY * height * 0.52 })
    pts.push({ t: anchorT + dirSignT * width * (0.85 + rng() * 0.18), y: anchorY + dirSignY * height * 0.78 })
    pts.push({ t: anchorT + dirSignT * width * 0.12, y: anchorY + dirSignY * height })
  }
  return ensureCCW2D(pts)
}

/**
 * Generates an eccentric contained inner polygon inside `outerPoly` anchored
 * toward an off-center focal point `(focalT, focalY)` with independent radial edge weights
 * so terrace shelves are dramatically thicker on one side than the other.
 */
function buildEccentricContainedPolygon(outerPoly, rng, focalFracT, focalFracY, scaleMin, scaleMax) {
  const bb = getPolygonBounds2D(outerPoly)
  const candFocal = {
    t: lerp(bb.minT, bb.maxT, clamp(focalFracT, 0.2, 0.8)),
    y: lerp(bb.minY, bb.maxY, clamp(focalFracY, 0.2, 0.8)),
  }
  const centroid = {
    t: outerPoly.reduce((s, p) => s + p.t, 0) / outerPoly.length,
    y: outerPoly.reduce((s, p) => s + p.y, 0) / outerPoly.length,
  }
  // Fall back toward centroid until anchor point sits safely inside concave polygon
  let anchor = candFocal
  if (!pointInPolygon2D(anchor, outerPoly)) {
    for (let step = 0.75; step >= 0; step -= 0.25) {
      const probe = {
        t: lerp(centroid.t, candFocal.t, step),
        y: lerp(centroid.y, candFocal.y, step),
      }
      if (pointInPolygon2D(probe, outerPoly)) {
        anchor = probe
        break
      }
    }
  }

  const inner = outerPoly.map((p) => {
    const s = lerp(scaleMin, scaleMax, rng())
    return {
      t: lerp(anchor.t, p.t, s),
      y: lerp(anchor.y, p.y, s),
    }
  })
  return { anchor, inner }
}

/**
 * Bridges an outer CCW ring `[o0..oN-1]` to an inner CCW ring `[i0..iN-1]` cleanly,
 * with per-vertex depth variation so rims are sharp/stepped rather than smooth.
 */
function emitPolygonRingBridge(
  acc,
  outerPoly,
  innerPoly,
  wallWorld,
  dir,
  outerDepths,
  innerDepths,
  outerTone,
  innerTone,
  anchorCenter
) {
  const n = outerPoly.length
  if (n < 3 || innerPoly.length !== n) return
  for (let i = 0; i < n; i += 1) {
    const next = (i + 1) % n
    const oA = outerPoly[i]
    const oB = outerPoly[next]
    const iA = innerPoly[i]
    const iB = innerPoly[next]
    const dOA = Array.isArray(outerDepths) ? outerDepths[i] : outerDepths
    const dOB = Array.isArray(outerDepths) ? outerDepths[next] : outerDepths
    const dIA = Array.isArray(innerDepths) ? innerDepths[i] : innerDepths
    const dIB = Array.isArray(innerDepths) ? innerDepths[next] : innerDepths

    const midT = (oA.t + oB.t) * 0.5 - anchorCenter.t
    const midY = (oA.y + oB.y) * 0.5 - anchorCenter.y
    const bevelSign = dIA < dOA ? -1 : 1
    const normalHint = {
      x: dir.nx * 0.65 + bevelSign * dir.tx * midT,
      y: bevelSign * midY,
      z: dir.nz * 0.65 + bevelSign * dir.tz * midT,
    }

    addQuad(
      acc,
      toWorldPoint(wallWorld, dir, oA.t, oA.y, dOA),
      toWorldPoint(wallWorld, dir, oB.t, oB.y, dOB),
      toWorldPoint(wallWorld, dir, iB.t, iB.y, dIB),
      toWorldPoint(wallWorld, dir, iA.t, iA.y, dIA),
      [oA.t * 0.55, oA.y * 0.55],
      [oB.t * 0.55, oB.y * 0.55],
      [iB.t * 0.55, iB.y * 0.55],
      [iA.t * 0.55, iA.y * 0.55],
      outerTone,
      outerTone,
      innerTone,
      innerTone,
      normalHint
    )
  }
}

function emitAggregateNodules(acc, centerT, centerY, spanT, spanY, baseDepth, maxDepth, wallWorld, dir, rng, count) {
  const nTone = [0.82, 0.83, 0.87]
  const nBase = [0.56, 0.58, 0.63]
  for (let n = 0; n < count; n += 1) {
    const nt = centerT + (rng() - 0.5) * spanT * 0.72
    const ny = centerY + (rng() - 0.5) * spanY * 0.72
    const nr = 0.018 + rng() * 0.028
    const ang = rng() * Math.PI * 2
    const nDepth = clamp(baseDepth + 0.004 + rng() * 0.006, baseDepth, maxDepth)
    const pL = toWorldPoint(wallWorld, dir, nt + Math.cos(ang) * nr, ny + Math.sin(ang) * nr, baseDepth - 0.0005)
    const pR = toWorldPoint(wallWorld, dir, nt + Math.cos(ang + 2.1) * nr, ny + Math.sin(ang + 2.1) * nr, baseDepth - 0.0005)
    const pT = toWorldPoint(wallWorld, dir, nt + Math.cos(ang + 4.3) * nr, ny + Math.sin(ang + 4.3) * nr, baseDepth - 0.0005)
    const pPeak = toWorldPoint(wallWorld, dir, nt + (rng() - 0.5) * nr * 0.3, ny + (rng() - 0.5) * nr * 0.3, nDepth)
    addTriangle(acc, pL[0], pL[1], pL[2], pR[0], pR[1], pR[2], pPeak[0], pPeak[1], pPeak[2], [0, 0], [0.2, 0], [0.1, 0.2], nBase, nBase, nTone, { x: dir.nx, y: -0.45, z: dir.nz })
    addTriangle(acc, pR[0], pR[1], pR[2], pT[0], pT[1], pT[2], pPeak[0], pPeak[1], pPeak[2], [0.2, 0], [0.1, 0.2], [0.1, 0.1], nBase, nBase, nTone, { x: dir.nx, y: 0.35, z: dir.nz })
    addTriangle(acc, pT[0], pT[1], pT[2], pL[0], pL[1], pL[2], pPeak[0], pPeak[1], pPeak[2], [0.1, 0.2], [0, 0], [0.1, 0.1], nBase, nBase, nTone, { x: dir.nx, y: 0.35, z: dir.nz })
  }
}

function emitRebarSegment(rebarAcc, p0, p1, radius, sides = 5) {
  if (!isFinitePoint3(p0) || !isFinitePoint3(p1)) return
  const dx = p1[0] - p0[0]
  const dy = p1[1] - p0[1]
  const dz = p1[2] - p0[2]
  const len = Math.hypot(dx, dy, dz)
  if (!Number.isFinite(len) || len < 1e-4) return

  const ax = dx / len
  const ay = dy / len
  const az = dz / len

  const upX = Math.abs(ay) < 0.9 ? 0 : 1
  const upY = Math.abs(ay) < 0.9 ? 1 : 0
  const upZ = 0

  let ux = ay * upZ - az * upY
  let uy = az * upX - ax * upZ
  let uz = ax * upY - ay * upX
  const uLen = Math.hypot(ux, uy, uz) || 1
  ux /= uLen
  uy /= uLen
  uz /= uLen

  const vx = ay * uz - az * uy
  const vy = az * ux - ax * uz
  const vz = ax * uy - ay * ux

  const baseIdx = rebarAcc.vertexCount
  for (let i = 0; i <= sides; i += 1) {
    const theta = (i / sides) * Math.PI * 2
    const ct = Math.cos(theta)
    const st = Math.sin(theta)
    const nx = ux * ct + vx * st
    const ny = uy * ct + vy * st
    const nz = uz * ct + vz * st
    const shade = 0.8 + 0.22 * (0.5 + 0.5 * ny)

    pushVertex(
      rebarAcc,
      p0[0] + nx * radius,
      p0[1] + ny * radius,
      p0[2] + nz * radius,
      nx,
      ny,
      nz,
      i / sides,
      0,
      shade,
      shade * 0.94,
      shade * 0.9
    )
    pushVertex(
      rebarAcc,
      p1[0] + nx * radius,
      p1[1] + ny * radius,
      p1[2] + nz * radius,
      nx,
      ny,
      nz,
      i / sides,
      len * 4,
      shade,
      shade * 0.94,
      shade * 0.9
    )
  }

  for (let i = 0; i < sides; i += 1) {
    const a = baseIdx + i * 2
    const b = a + 1
    const c = a + 3
    const d = a + 2
    rebarAcc.indices.push(a, c, b, a, d, c)
  }
}

/**
 * Emits a tiny grounded fallen concrete rubble chip resting strictly on y = 0,
 * tucked immediately against the wall foot (`<= MAX_FLOOR_CHIP_REACH`).
 */
function emitGroundedWallFootChip(
  spallAcc,
  wallWorld,
  dir,
  rng,
  wallTone,
  lateralT,
  minT,
  maxT,
  faceRects = null
) {
  if (maxT - minT < 0.14) return false
  const rx = 0.028 + rng() * 0.044
  const rd = 0.024 + rng() * 0.034
  const h = 0.016 + rng() * 0.026
  const dCenter = clamp(0.035 + rng() * 0.058, 0.028, MAX_FLOOR_CHIP_REACH - rd)
  const tCenter = clamp(lateralT, minT + rx, maxT - rx)
  if (doesRectOverlapList(tCenter - rx, tCenter + rx, 0, h + 0.04, faceRects, 0.08)) {
    return false
  }

  const sides = 4 + Math.floor(rng() * 3) // 4..6 angular sides
  const botVerts = []
  const topVerts = []
  const phase = rng() * Math.PI * 2
  for (let i = 0; i < sides; i += 1) {
    const ang = phase + (i / sides) * Math.PI * 2 + (rng() - 0.5) * 0.25
    const radJit = 0.7 + rng() * 0.45
    const dt = Math.cos(ang) * rx * radJit
    const dd = Math.sin(ang) * rd * radJit
    const td = clamp(dCenter + dd, 0.005, MAX_FLOOR_CHIP_REACH)
    botVerts.push(toWorldPoint(wallWorld, dir, clamp(tCenter + dt, minT, maxT), 0, td))
    topVerts.push(
      toWorldPoint(
        wallWorld,
        dir,
        clamp(tCenter + dt * 0.65, minT, maxT),
        h * (0.68 + rng() * 0.4),
        clamp(dCenter + dd * 0.65, 0.008, MAX_FLOOR_CHIP_REACH)
      )
    )
  }

  const chipCenterTop = toWorldPoint(wallWorld, dir, tCenter, h * 0.94, dCenter)
  const toneSide = [wallTone[0] * 0.78, wallTone[1] * 0.79, wallTone[2] * 0.82]
  const toneTop = [wallTone[0] * 0.92, wallTone[1] * 0.92, wallTone[2] * 0.94]

  for (let i = 0; i < sides; i += 1) {
    const next = (i + 1) % sides
    const outHint = {
      x:
        (botVerts[i][0] + botVerts[next][0]) * 0.5 -
        (wallWorld.x + dir.nx * (CELL_HALF + dCenter) + dir.tx * tCenter),
      y: 0.25,
      z:
        (botVerts[i][2] + botVerts[next][2]) * 0.5 -
        (wallWorld.z + dir.nz * (CELL_HALF + dCenter) + dir.tz * tCenter),
    }
    addQuad(
      spallAcc,
      botVerts[i],
      botVerts[next],
      topVerts[next],
      topVerts[i],
      [0, 0],
      [0.3, 0],
      [0.3, 0.2],
      [0, 0.2],
      toneSide,
      toneSide,
      toneTop,
      toneTop,
      outHint
    )
    addTriangle(
      spallAcc,
      chipCenterTop[0], chipCenterTop[1], chipCenterTop[2],
      topVerts[i][0], topVerts[i][1], topVerts[i][2],
      topVerts[next][0], topVerts[next][1], topVerts[next][2],
      [0.15, 0.15],
      [0, 0],
      [0.3, 0],
      toneTop,
      toneTop,
      toneTop,
      { x: 0, y: 1, z: 0 }
    )
  }
  return true
}

// ============================================================================
// Five Distinct Wall-Damage Shape Family Generators (Zero Circular Loops)
// ============================================================================

/**
 * Family E: Sharp Multi-Branch Crack Network
 * Long meandering zigzag fracture paths with acute aggregate deflection kinks,
 * Y-splits and T-arrest branches, variable crack widths, sharp zero-width tips,
 * and junction micro-spall chips.
 */
function emitCrackPath(
  crackAcc,
  spallAcc,
  cavityAcc,
  wallWorld,
  dir,
  rng,
  wallTone,
  {
    startT,
    startY,
    angle,
    segments,
    stepLenMin,
    stepLenMax,
    baseHalfW,
    minT,
    maxT,
    minY,
    maxY,
    kinkStrength = 0.95,
    chipProbability = 0.35,
  }
) {
  let curT = clamp(startT, minT, maxT)
  let curY = clamp(startY, minY, maxY)
  let curAng = angle
  const pts = [{ t: curT, y: curY }]

  for (let i = 0; i < segments; i += 1) {
    // Mix shallow drift with occasional sharp 35-75 deg zigzag kinks
    const isSharpKink = rng() < 0.34
    const delta = isSharpKink
      ? (rng() < 0.5 ? -1 : 1) * (0.48 + rng() * kinkStrength * 0.62)
      : (rng() - 0.5) * 0.52
    curAng += delta
    const step = lerp(stepLenMin, stepLenMax, rng())
    const nextT = clamp(curT + Math.cos(curAng) * step, minT, maxT)
    const nextY = clamp(curY + Math.sin(curAng) * step, minY, maxY)
    if (Math.hypot(nextT - curT, nextY - curY) > 0.015) {
      curT = nextT
      curY = nextY
      pts.push({ t: curT, y: curY })
    }
    if (curT <= minT + 0.01 || curT >= maxT - 0.01 || curY <= minY + 0.01 || curY >= maxY - 0.01) {
      // Bounce/deflect inward slightly or terminate cleanly at boundary
      if (rng() < 0.45) break
      curAng += Math.PI * (0.35 + rng() * 0.35)
    }
  }

  if (pts.length < 2) return pts

  const wallOutDir = { x: dir.nx, y: 0, z: dir.nz }
  const crackToneDark = [0.68, 0.72, 0.78]
  const crackToneEdge = [0.92, 0.94, 0.98]
  const lipTone = [wallTone[0] * 0.97, wallTone[1] * 0.97, wallTone[2] * 0.98]
  const microCavityTone = [0.62, 0.65, 0.7]

  // Irregular asymmetric width envelope tapering sharply toward termination tip
  const widths = pts.map((_, idx) => {
    const u = idx / (pts.length - 1)
    if (idx === pts.length - 1) return 0.0012
    const rootBoost = idx === 0 ? 0.9 : 1.0
    const decay = Math.pow(1 - u, 0.62)
    const pulse = 0.68 + rng() * 0.65
    return clamp(baseHalfW * rootBoost * decay * pulse, 0.002, 0.028)
  })

  for (let i = 0; i < pts.length - 1; i += 1) {
    const a = pts[i]
    const b = pts[i + 1]
    const dt = b.t - a.t
    const dy = b.y - a.y
    const len = Math.hypot(dt, dy)
    if (len < 1e-4) continue

    const perpT = -dy / len
    const perpY = dt / len
    const wA = widths[i]
    const wB = widths[i + 1]

    const depthCrevice = 0.0052
    const depthEdge = 0.0018

    const aL = toWorldPoint(wallWorld, dir, a.t - perpT * wA, a.y - perpY * wA, depthEdge)
    const aR = toWorldPoint(wallWorld, dir, a.t + perpT * wA, a.y + perpY * wA, depthEdge)
    const bL = toWorldPoint(wallWorld, dir, b.t - perpT * wB, b.y - perpY * wB, depthEdge)
    const bR = toWorldPoint(wallWorld, dir, b.t + perpT * wB, b.y + perpY * wB, depthEdge)
    const aM = toWorldPoint(wallWorld, dir, a.t, a.y, depthCrevice)
    const bM = toWorldPoint(wallWorld, dir, b.t, b.y, depthCrevice)

    addQuad(
      crackAcc,
      aL, aM, bM, bL,
      [0, 0], [0.5, 0], [0.5, 1], [0, 1],
      crackToneEdge, crackToneDark, crackToneDark, crackToneEdge,
      wallOutDir
    )
    addQuad(
      crackAcc,
      aM, aR, bR, bM,
      [0.5, 0], [1, 0], [1, 1], [0.5, 1],
      crackToneDark, crackToneEdge, crackToneEdge, crackToneDark,
      wallOutDir
    )

    // Asymmetric jagged spalled shoulder chip at high-stress bend nodes
    if (i > 0 && i < pts.length - 2 && rng() < chipProbability) {
      const side = rng() < 0.5 ? -1 : 1
      const wMax = Math.max(wA, wB)
      const lipT0 = clamp(a.t + perpT * side * wMax * 0.75, minT, maxT)
      const lipY0 = clamp(a.y + perpY * side * wMax * 0.75, minY, maxY)
      const lipT1 = clamp(b.t + perpT * side * wMax * 0.75, minT, maxT)
      const lipY1 = clamp(b.y + perpY * side * wMax * 0.75, minY, maxY)
      const peakOut = 0.032 + rng() * 0.055
      const outerT = clamp((lipT0 + lipT1) * 0.5 + perpT * side * peakOut, minT, maxT)
      const outerY = clamp((lipY0 + lipY1) * 0.5 + perpY * side * peakOut, minY, maxY)
      const ridgeD = 0.0075 + rng() * 0.0055

      const pLip0 = toWorldPoint(wallWorld, dir, lipT0, lipY0, ridgeD)
      const pLip1 = toWorldPoint(wallWorld, dir, lipT1, lipY1, ridgeD)
      const pOut = toWorldPoint(wallWorld, dir, outerT, outerY, 0.001)
      addTriangle(
        spallAcc,
        pOut[0], pOut[1], pOut[2],
        pLip1[0], pLip1[1], pLip1[2],
        pLip0[0], pLip0[1], pLip0[2],
        [outerT * 0.5, outerY * 0.5],
        [lipT1 * 0.5, lipY1 * 0.5],
        [lipT0 * 0.5, lipY0 * 0.5],
        lipTone, lipTone, lipTone,
        wallOutDir
      )
      if (rng() < 0.35 && cavityAcc) {
        const pMid = toWorldPoint(wallWorld, dir, (lipT0 + outerT) * 0.5, (lipY0 + outerY) * 0.5, 0.003)
        addTriangle(
          cavityAcc,
          pLip0[0], pLip0[1], pLip0[2],
          pLip1[0], pLip1[1], pLip1[2],
          pMid[0], pMid[1], pMid[2],
          [0, 0], [0.2, 0], [0.1, 0.2],
          microCavityTone, microCavityTone, microCavityTone,
          wallOutDir
        )
      }
    }
  }

  return pts
}

function emitMultiBranchCrackNetwork(crackAcc, spallAcc, cavityAcc, wallWorld, dir, rng, wallTone, spec) {
  const { minT, maxT, minY, maxY, scaleMul } = spec
  const spanT = maxT - minT
  const spanY = maxY - minY
  const trunkAnchorT = lerp(minT + spanT * 0.16, maxT - spanT * 0.16, rng())
  const trunkAnchorY = lerp(minY + spanY * 0.14, maxY - spanY * 0.2, rng())

  const orientationRoll = rng()
  const trunkAngle =
    orientationRoll < 0.36
      ? Math.PI * 0.5 + (rng() - 0.5) * 0.5
      : orientationRoll < 0.68
        ? (rng() < 0.5 ? 0 : Math.PI) + (rng() - 0.5) * 0.45
        : (rng() - 0.5) * Math.PI * 2

  const trunkPts = emitCrackPath(crackAcc, spallAcc, cavityAcc, wallWorld, dir, rng, wallTone, {
    startT: trunkAnchorT,
    startY: trunkAnchorY,
    angle: trunkAngle,
    segments: Math.round(lerp(6, 13, clamp((scaleMul - 0.5) * 0.75, 0, 1))),
    stepLenMin: 0.07 * scaleMul,
    stepLenMax: 0.19 * scaleMul,
    baseHalfW: (0.011 + rng() * 0.012) * Math.min(1.35, scaleMul),
    minT,
    maxT,
    minY,
    maxY,
    kinkStrength: 1.05,
    chipProbability: 0.42,
  })

  if (trunkPts.length < 3) return

  // Y-forks and T-junction secondary branches splitting off trunk vertices
  const branchCount = 2 + Math.floor(rng() * (scaleMul > 1.1 ? 4 : 3))
  for (let b = 0; b < branchCount; b += 1) {
    const nodeIdx = Math.min(
      trunkPts.length - 2,
      Math.max(1, Math.floor((0.15 + rng() * 0.72) * (trunkPts.length - 1)))
    )
    const origin = trunkPts[nodeIdx]
    const nextPt = trunkPts[nodeIdx + 1]
    const segAngle = Math.atan2(nextPt.y - origin.y, nextPt.t - origin.t)
    const isTJunction = rng() < 0.45
    const sign = rng() < 0.5 ? -1 : 1
    const forkAngle = isTJunction
      ? segAngle + sign * (1.28 + (rng() - 0.5) * 0.45) // ~70-100 deg T-arrest
      : segAngle + sign * (0.42 + rng() * 0.58) // ~25-60 deg Y-fork

    const branchPts = emitCrackPath(crackAcc, spallAcc, cavityAcc, wallWorld, dir, rng, wallTone, {
      startT: origin.t,
      startY: origin.y,
      angle: forkAngle,
      segments: 3 + Math.floor(rng() * 5),
      stepLenMin: 0.055 * scaleMul,
      stepLenMax: 0.14 * scaleMul,
      baseHalfW: 0.007 + rng() * 0.007,
      minT,
      maxT,
      minY,
      maxY,
      kinkStrength: 0.85,
      chipProbability: 0.25,
    })

    // Occasional tertiary fine hairline split
    if (branchPts.length >= 3 && rng() < 0.6) {
      const subNode = branchPts[1 + Math.floor(rng() * (branchPts.length - 2))]
      emitCrackPath(crackAcc, spallAcc, null, wallWorld, dir, rng, wallTone, {
        startT: subNode.t,
        startY: subNode.y,
        angle: forkAngle + (rng() < 0.5 ? 0.65 : -0.65),
        segments: 2 + Math.floor(rng() * 3),
        stepLenMin: 0.045,
        stepLenMax: 0.095,
        baseHalfW: 0.0045 + rng() * 0.003,
        minT,
        maxT,
        minY,
        maxY,
        kinkStrength: 0.65,
        chipProbability: 0,
      })
    }
  }
}

/**
 * Family A: Angular Jagged Slab Peel
 * Asymmetric concave/convex concrete delamination slabs with multi-layer
 * stepped peels, sharp corner notches, eccentric deep pockets, and occasional
 * hinged partially-lifted slab flaps (100% physically attached, zero floating pieces).
 */
function emitAngularSlabPeel(spallAcc, cavityAcc, crackAcc, wallWorld, dir, rng, wallTone, spec) {
  const { centerT, centerY, halfW, halfH, tiltAngle, minT, maxT, minY, maxY } = spec
  const rawOuter = buildAngularBreakoutPolygon(rng, centerT, centerY, halfW, halfH, tiltAngle, {
    mode: rng() < 0.6 ? 'notched_slab' : 'sheared_poly',
  })
  const outerPoly = fitPolygonInBounds(rawOuter, minT, maxT, minY, maxY)
  if (outerPoly.length < 4) return

  const outerBedTone = [wallTone[0] * 0.72, wallTone[1] * 0.74, wallTone[2] * 0.78]
  const outerRimTone = [wallTone[0] * 1.04, wallTone[1] * 1.03, wallTone[2] * 1.01]
  const midStepTone = [wallTone[0] * 0.62, wallTone[1] * 0.64, wallTone[2] * 0.68]
  const coreTone = [0.64, 0.67, 0.72]

  // Eccentric secondary deeper break offset toward one asymmetric corner
  const focalT = rng() < 0.5 ? 0.24 + rng() * 0.16 : 0.6 + rng() * 0.16
  const focalY = rng() < 0.5 ? 0.25 + rng() * 0.16 : 0.58 + rng() * 0.16
  const { anchor, inner: midPoly } = buildEccentricContainedPolygon(
    outerPoly,
    rng,
    focalT,
    focalY,
    0.36,
    0.72
  )

  const midValidated = ensureCCW2D(midPoly)
  const dOuterLip = 0.0095 + rng() * 0.0075
  const dRecessedBed = 0.0035

  if (midValidated.length === outerPoly.length) {
    // Stepped jagged peel skirt: outer anchor (-0.002) -> fractured rim ridge (dOuterLip) -> recessed bed (dRecessedBed)
    const dAnchor = outerPoly.map(() => -0.002)
    const dRidge = outerPoly.map(() => clamp(dOuterLip * (0.82 + rng() * 0.36), 0.007, MAX_WALL_PROTRUSION * 0.52))
    const dBed = midValidated.map(() => dRecessedBed)
    const outerCenter = {
      t: outerPoly.reduce((s, p) => s + p.t, 0) / outerPoly.length,
      y: outerPoly.reduce((s, p) => s + p.y, 0) / outerPoly.length,
    }
    const midEdge = outerPoly.map((p, idx) => ({
      t: lerp(p.t, midValidated[idx].t, 0.35),
      y: lerp(p.y, midValidated[idx].y, 0.35),
    }))
    emitPolygonRingBridge(spallAcc, outerPoly, midEdge, wallWorld, dir, dAnchor, dRidge, outerBedTone, outerRimTone, outerCenter)
    emitPolygonRingBridge(spallAcc, midEdge, midValidated, wallWorld, dir, dRidge, dBed, outerRimTone, midStepTone, anchor)

    // Exposed recessed concrete peel bed inside inner boundary
    emitPolygonSurface(cavityAcc, midValidated, wallWorld, dir, dRecessedBed - 0.0005, null, coreTone, midStepTone)

    if (rng() < 0.72) {
      emitAggregateNodules(
        cavityAcc,
        anchor.t,
        anchor.y,
        halfW * 0.36,
        halfH * 0.36,
        dRecessedBed,
        dRecessedBed + 0.0065,
        wallWorld,
        dir,
        rng,
        1 + Math.floor(rng() * 2)
      )
    }
  } else {
    emitPolygonSurface(spallAcc, outerPoly, wallWorld, dir, dOuterLip, -0.002, outerBedTone, outerRimTone)
  }

  // Occasional physically-hinged delaminating concrete peel flap along one perimeter edge
  if (rng() < 0.38 && outerPoly.length >= 5) {
    const edgeIdx = Math.floor(rng() * outerPoly.length)
    const hA = outerPoly[edgeIdx]
    const hB = outerPoly[(edgeIdx + 1) % outerPoly.length]
    const edgeMidT = (hA.t + hB.t) * 0.5
    const edgeMidY = (hA.y + hB.y) * 0.5
    const flapT = clamp(lerp(edgeMidT, anchor.t, 0.38 + rng() * 0.22), minT, maxT)
    const flapY = clamp(lerp(edgeMidY, anchor.y, 0.38 + rng() * 0.22), minY, maxY)
    const flapLift = clamp(dOuterLip + 0.014 + rng() * 0.012, 0.018, MAX_WALL_PROTRUSION * 0.85)

    const pH0 = toWorldPoint(wallWorld, dir, hA.t, hA.y, dOuterLip)
    const pH1 = toWorldPoint(wallWorld, dir, hB.t, hB.y, dOuterLip)
    const pTip = toWorldPoint(wallWorld, dir, flapT, flapY, flapLift)
    const pTipShadow = toWorldPoint(wallWorld, dir, flapT, flapY, dOuterLip + 0.001)
    const wallOut = { x: dir.nx, y: 0, z: dir.nz }

    addTriangle(
      spallAcc,
      pH0[0], pH0[1], pH0[2],
      pH1[0], pH1[1], pH1[2],
      pTip[0], pTip[1], pTip[2],
      [hA.t * 0.55, hA.y * 0.55],
      [hB.t * 0.55, hB.y * 0.55],
      [flapT * 0.55, flapY * 0.55],
      outerRimTone, outerRimTone, outerRimTone,
      wallOut
    )
    addTriangle(
      cavityAcc,
      pH1[0], pH1[1], pH1[2],
      pTipShadow[0], pTipShadow[1], pTipShadow[2],
      pTip[0], pTip[1], pTip[2],
      [0, 0], [0.2, 0], [0.1, 0.2],
      coreTone, coreTone, midStepTone,
      null
    )
  }

  // Sharp hairline crack extension snapping from 1-2 angular corners
  if (rng() < 0.72) {
    const corner = outerPoly[Math.floor(rng() * outerPoly.length)]
    const dirAng = Math.atan2(corner.y - centerY, corner.t - centerT) + (rng() - 0.5) * 0.5
    emitCrackPath(crackAcc, spallAcc, null, wallWorld, dir, rng, wallTone, {
      startT: corner.t,
      startY: corner.y,
      angle: dirAng,
      segments: 3 + Math.floor(rng() * 3),
      stepLenMin: 0.06,
      stepLenMax: 0.14,
      baseHalfW: 0.009 + rng() * 0.005,
      minT,
      maxT,
      minY,
      maxY,
      kinkStrength: 0.75,
      chipProbability: 0.2,
    })
  }
}

/**
 * Family B: Elongated Formwork-Seam Delamination
 * Long horizontal and gently diagonal damaged concrete strips with pinched/broken
 * section gaps, stepped multi-layer exposure, and vertical tension crack splits.
 */
function emitFormworkSeamDelamination(spallAcc, cavityAcc, crackAcc, rebarAcc, wallWorld, dir, rng, wallTone, spec) {
  const { centerT, centerY, totalLen, stripHalfH, seamSlope, minT, maxT, minY, maxY, allowRebar } = spec
  const cosS = Math.cos(seamSlope)
  const sinS = Math.sin(seamSlope)
  const lobeCount = clamp(Math.floor(totalLen / 0.55), 2, 4)

  const stripBaseTone = [wallTone[0] * 0.82, wallTone[1] * 0.83, wallTone[2] * 0.86]
  const stripLipTone = [wallTone[0] * 1.04, wallTone[1] * 1.03, wallTone[2] * 1.01]
  const coreTone = [0.6, 0.63, 0.68]

  let prevEndPt = null
  for (let lIdx = 0; lIdx < lobeCount; lIdx += 1) {
    const fracA = (lIdx / lobeCount) - 0.5
    const fracB = ((lIdx + 1) / lobeCount) - 0.5
    const lobeCenterAlong = (fracA + fracB) * 0.5 * totalLen + (rng() - 0.5) * 0.08
    const lobeHalfLen = (totalLen / lobeCount) * (0.34 + rng() * 0.12)
    const lobeHalfH = stripHalfH * (0.68 + rng() * 0.62)

    const lcT = centerT + lobeCenterAlong * cosS
    const lcY = centerY + lobeCenterAlong * sinS

    // Jagged trapezoidal/irregular strip polygon (uneven width & sharp pinched ends)
    const segSteps = 4 + Math.floor(rng() * 2)
    const topPts = []
    const botPts = []
    for (let s = 0; s <= segSteps; s += 1) {
      const u = s / segSteps
      const along = lerp(-lobeHalfLen, lobeHalfLen, u)
      const endPinch = s === 0 || s === segSteps ? 0.35 + rng() * 0.3 : 0.72 + rng() * 0.58
      const offTop = lobeHalfH * endPinch * (0.75 + rng() * 0.5)
      const offBot = -lobeHalfH * endPinch * (0.75 + rng() * 0.5)
      topPts.push({
        t: lcT + along * cosS - offTop * sinS,
        y: lcY + along * sinS + offTop * cosS,
      })
      botPts.push({
        t: lcT + along * cosS - offBot * sinS,
        y: lcY + along * sinS + offBot * cosS,
      })
    }

    const rawPoly = [...botPts, ...topPts.reverse()]
    const lobePoly = fitPolygonInBounds(rawPoly, minT, maxT, minY, maxY)
    if (lobePoly.length < 4) continue

    const dStrip = 0.0065 + rng() * 0.0065
    emitPolygonSurface(spallAcc, lobePoly, wallWorld, dir, dStrip, -0.002, stripBaseTone, stripLipTone)

    // Deeper split pocket biased along cold-joint centerline inside strip
    if (rng() < 0.78) {
      const { inner: innerStrip } = buildEccentricContainedPolygon(
        lobePoly,
        rng,
        0.35 + rng() * 0.3,
        rng() < 0.5 ? 0.35 : 0.65,
        0.32,
        0.62
      )
      const innerValid = ensureCCW2D(innerStrip)
      if (innerValid.length >= 3) {
        const dCore = clamp(dStrip + 0.0045 + rng() * 0.004, 0.01, MAX_WALL_PROTRUSION * 0.6)
        emitPolygonSurface(cavityAcc, innerValid, wallWorld, dir, dCore, dStrip - 0.001, coreTone, stripBaseTone)

        if (allowRebar && rebarAcc && lIdx === Math.floor(lobeCount * 0.5) && rng() < 0.45) {
          const bb = getPolygonBounds2D(innerValid)
          if (bb.maxT - bb.minT > 0.24) {
            const yMid = (bb.minY + bb.maxY) * 0.5
            const p0 = toWorldPoint(wallWorld, dir, bb.minT + 0.04, yMid, dCore - 0.001)
            const pM = toWorldPoint(wallWorld, dir, (bb.minT + bb.maxT) * 0.5, yMid + (rng() - 0.5) * 0.018, clamp(dCore + 0.012, dCore, MAX_WALL_PROTRUSION * 0.75))
            const p1 = toWorldPoint(wallWorld, dir, bb.maxT - 0.04, yMid, dCore - 0.001)
            emitRebarSegment(rebarAcc, p0, pM, 0.0095, 5)
            emitRebarSegment(rebarAcc, pM, p1, 0.0095, 5)
          }
        }
      }
    }

    // Bridge gap between broken formwork lobes with a sharp crack chain
    const lobeStart = { t: clamp(lcT - lobeHalfLen * cosS, minT, maxT), y: clamp(lcY - lobeHalfLen * sinS, minY, maxY) }
    const lobeEnd = { t: clamp(lcT + lobeHalfLen * cosS, minT, maxT), y: clamp(lcY + lobeHalfLen * sinS, minY, maxY) }
    if (prevEndPt) {
      const gapAng = Math.atan2(lobeStart.y - prevEndPt.y, lobeStart.t - prevEndPt.t)
      emitCrackPath(crackAcc, spallAcc, null, wallWorld, dir, rng, wallTone, {
        startT: prevEndPt.t,
        startY: prevEndPt.y,
        angle: gapAng,
        segments: 3,
        stepLenMin: 0.05,
        stepLenMax: 0.11,
        baseHalfW: 0.01 + rng() * 0.006,
        minT,
        maxT,
        minY,
        maxY,
        kinkStrength: 0.45,
        chipProbability: 0.25,
      })
    }
    prevEndPt = lobeEnd

    // Vertical/diagonal tension crack splitting off joint notch
    if (rng() < 0.65) {
      const upDown = rng() < 0.5 ? Math.PI * 0.5 : -Math.PI * 0.5
      emitCrackPath(crackAcc, spallAcc, null, wallWorld, dir, rng, wallTone, {
        startT: clamp(lcT + (rng() - 0.5) * lobeHalfLen, minT, maxT),
        startY: clamp(lcY + (upDown > 0 ? lobeHalfH * 0.6 : -lobeHalfH * 0.6), minY, maxY),
        angle: upDown + (rng() - 0.5) * 0.48,
        segments: 3 + Math.floor(rng() * 3),
        stepLenMin: 0.055,
        stepLenMax: 0.12,
        baseHalfW: 0.0085,
        minT,
        maxT,
        minY,
        maxY,
        kinkStrength: 0.7,
        chipProbability: 0.18,
      })
    }
  }
}

/**
 * Family C: Corner & Pilaster-Adjacent Shear Fractures
 * Stepped angular wedges, L-breaks, and vertical/diagonal shear breakouts sitting
 * adjacent to wall corners, pilaster transitions, or base/top structural joints,
 * strictly inside `[minT, maxT]` so actual pilaster geometry is never touched.
 */
function emitCornerShearFracture(
  spallAcc,
  cavityAcc,
  crackAcc,
  wallWorld,
  dir,
  rng,
  wallTone,
  spec
) {
  const { anchorT, anchorY, dirSignT, dirSignY, width, height, minT, maxT, minY, maxY, allowFloorChips, floorProtectSpan } = spec
  const modeRoll = rng()
  const mode = modeRoll < 0.38 ? 'l_step' : modeRoll < 0.72 ? 'diagonal_wedge' : 'vertical_corner_peel'

  const rawPoly = buildCornerShearWedgePolygon(rng, anchorT, anchorY, dirSignT, dirSignY, width, height, mode)
  const wedgePoly = fitPolygonInBounds(rawPoly, minT, maxT, minY, maxY)
  if (wedgePoly.length < 3) return

  const wedgeTone = [wallTone[0] * 0.84, wallTone[1] * 0.85, wallTone[2] * 0.87]
  const shearLipTone = [wallTone[0] * 1.05, wallTone[1] * 1.04, wallTone[2] * 1.01]
  const coreTone = [0.6, 0.63, 0.68]

  const dShear = 0.0085 + rng() * 0.009
  emitPolygonSurface(spallAcc, wedgePoly, wallWorld, dir, dShear, -0.002, wedgeTone, shearLipTone)

  // Offset inner stepped shear core hugging the structural corner side
  const cornerFracT = dirSignT > 0 ? 0.22 : 0.78
  const cornerFracY = dirSignY > 0 ? 0.24 : 0.76
  const { anchor, inner: innerShear } = buildEccentricContainedPolygon(
    wedgePoly,
    rng,
    cornerFracT,
    cornerFracY,
    0.3,
    0.66
  )
  const innerValid = ensureCCW2D(innerShear)
  if (innerValid.length >= 3) {
    const dInner = clamp(dShear + 0.005 + rng() * 0.005, 0.012, MAX_WALL_PROTRUSION * 0.72)
    emitPolygonSurface(cavityAcc, innerValid, wallWorld, dir, dInner, dShear - 0.001, coreTone, shearLipTone)
  }

  // Radiating diagonal shear cracks from inner wedge corner
  const diagAng = Math.atan2(dirSignY * height, dirSignT * width) + (rng() - 0.5) * 0.35
  emitCrackPath(crackAcc, spallAcc, null, wallWorld, dir, rng, wallTone, {
    startT: clamp(anchor.t + dirSignT * width * 0.28, minT, maxT),
    startY: clamp(anchor.y + dirSignY * height * 0.28, minY, maxY),
    angle: diagAng,
    segments: 4 + Math.floor(rng() * 3),
    stepLenMin: 0.06,
    stepLenMax: 0.13,
    baseHalfW: 0.011,
    minT,
    maxT,
    minY,
    maxY,
    kinkStrength: 0.8,
    chipProbability: 0.3,
  })

  if (allowFloorChips && anchorY < 0.72) {
    const chips = 1 + Math.floor(rng() * 2)
    let emitted = 0
    const chipMinT = floorProtectSpan ? floorProtectSpan.minT : minT
    const chipMaxT = floorProtectSpan ? floorProtectSpan.maxT : maxT
    for (let k = 0; k < chips; k += 1) {
      const ok = emitGroundedWallFootChip(
        spallAcc,
        wallWorld,
        dir,
        rng,
        wallTone,
        anchorT + dirSignT * width * (0.18 + rng() * 0.45),
        chipMinT,
        chipMaxT,
        spec.faceRects || null
      )
      if (ok) emitted += 1
    }
    return emitted
  }
  return 0
}

/**
 * Family D: Terraced Multi-Depth Spalling
 * Non-concentric, multi-tier angular spall shelves stepping down to an
 * eccentric recessed coarse-aggregate core, optionally exposing bent/snapped
 * corroded reinforcing steel bars anchored cleanly inside the recess.
 */
function emitTerracedMultiDepthSpall(
  spallAcc,
  cavityAcc,
  crackAcc,
  rebarAcc,
  wallWorld,
  dir,
  rng,
  wallTone,
  spec
) {
  const {
    centerT,
    centerY,
    halfW,
    halfH,
    tiltAngle,
    minT,
    maxT,
    minY,
    maxY,
    includeRebar = false,
    allowFloorChips = false,
  } = spec

  const rawOuter = buildAngularBreakoutPolygon(rng, centerT, centerY, halfW, halfH, tiltAngle, {
    mode: rng() < 0.55 ? 'notched_slab' : 'sheared_poly',
  })
  const outerPoly = fitPolygonInBounds(rawOuter, minT, maxT, minY, maxY)
  if (outerPoly.length < 5) return { chips: 0, rods: 0 }

  // Strong eccentric shift so terrace cliffs are wide & shallow on one side, steep on the other
  const focalT = rng() < 0.5 ? 0.22 + rng() * 0.15 : 0.63 + rng() * 0.15
  const focalY = rng() < 0.5 ? 0.24 + rng() * 0.15 : 0.61 + rng() * 0.15

  const { anchor: anchorMid, inner: shelfOuter } = buildEccentricContainedPolygon(
    outerPoly,
    rng,
    focalT,
    focalY,
    0.58,
    0.84
  )
  const { anchor: anchorCore, inner: corePoly } = buildEccentricContainedPolygon(
    shelfOuter,
    rng,
    clamp(focalT + (rng() - 0.5) * 0.2, 0.25, 0.75),
    clamp(focalY + (rng() - 0.5) * 0.2, 0.25, 0.75),
    0.34,
    0.68
  )

  const baseTone = [wallTone[0] * 0.9, wallTone[1] * 0.9, wallTone[2] * 0.92]
  const ridgeTone = [wallTone[0] * 1.03, wallTone[1] * 1.02, wallTone[2] * 1.0]
  const terraceTone = [wallTone[0] * 0.68, wallTone[1] * 0.69, wallTone[2] * 0.73]
  const innerWallTone = [wallTone[0] * 0.54, wallTone[1] * 0.56, wallTone[2] * 0.6]
  const coreTone = [0.64, 0.67, 0.72]

  const dLipOuter = outerPoly.map(() => 0.002)
  const dShelf = shelfOuter.map(() => clamp(0.015 + rng() * 0.015, 0.012, MAX_WALL_PROTRUSION * 0.85))
  const dCoreEdge = corePoly.map(() => 0.0055 + rng() * 0.002)
  const dCoreCenter = 0.004

  // Tier 1: Outer torn plaster edge rising steeply to fractured concrete shelf ridge
  emitPolygonRingBridge(
    spallAcc,
    outerPoly,
    shelfOuter,
    wallWorld,
    dir,
    dLipOuter,
    dShelf,
    baseTone,
    ridgeTone,
    anchorMid
  )

  // Tier 2: Jagged shelf face stepping down into eccentric inner terrace cavity
  emitPolygonRingBridge(
    spallAcc,
    shelfOuter,
    corePoly,
    wallWorld,
    dir,
    dShelf,
    dCoreEdge,
    ridgeTone,
    terraceTone,
    anchorCore
  )

  // Extra asymmetric partial mid-shelf ledge on one quadrant for visual complexity
  if (rng() < 0.75 && corePoly.length >= 5) {
    const startIdx = Math.floor(rng() * corePoly.length)
    const spanNodes = Math.min(3, Math.floor(corePoly.length * 0.5))
    for (let k = 0; k < spanNodes; k += 1) {
      const i0 = (startIdx + k) % corePoly.length
      const i1 = (i0 + 1) % corePoly.length
      const o0 = shelfOuter[i0]
      const o1 = shelfOuter[i1]
      const c0 = corePoly[i0]
      const c1 = corePoly[i1]
      const mid0 = { t: lerp(o0.t, c0.t, 0.58), y: lerp(o0.y, c0.y, 0.58) }
      const mid1 = { t: lerp(o1.t, c1.t, 0.58), y: lerp(o1.y, c1.y, 0.58) }
      const dMidLedge = clamp(dCoreEdge[i0] + 0.0055 + rng() * 0.003, 0.009, dShelf[i0] - 0.002)
      addQuad(
        spallAcc,
        toWorldPoint(wallWorld, dir, mid0.t, mid0.y, dMidLedge),
        toWorldPoint(wallWorld, dir, mid1.t, mid1.y, dMidLedge),
        toWorldPoint(wallWorld, dir, c1.t, c1.y, dCoreEdge[i1]),
        toWorldPoint(wallWorld, dir, c0.t, c0.y, dCoreEdge[i0]),
        [mid0.t * 0.55, mid0.y * 0.55],
        [mid1.t * 0.55, mid1.y * 0.55],
        [c1.t * 0.55, c1.y * 0.55],
        [c0.t * 0.55, c0.y * 0.55],
        terraceTone, terraceTone, innerWallTone, innerWallTone,
        { x: dir.nx, y: 0, z: dir.nz }
      )
    }
  }

  // Tier 3: Ear-clipped darkened inner aggregate floor (non-overlapping with Tier 1 & 2)
  const coreValid = ensureCCW2D(corePoly)
  if (coreValid.length >= 3) {
    emitPolygonSurface(
      cavityAcc,
      coreValid,
      wallWorld,
      dir,
      dCoreCenter,
      null,
      coreTone,
      innerWallTone
    )
    const coreBb = getPolygonBounds2D(coreValid)
    emitAggregateNodules(
      cavityAcc,
      (coreBb.minT + coreBb.maxT) * 0.5,
      (coreBb.minY + coreBb.maxY) * 0.5,
      Math.max(0.08, coreBb.maxT - coreBb.minT),
      Math.max(0.08, coreBb.maxY - coreBb.minY),
      dCoreCenter,
      dCoreCenter + 0.0085,
      wallWorld,
      dir,
      rng,
      2 + Math.floor(rng() * 3)
    )
  }

  // Radiating tension cracks from jagged outer break corners
  const crackCount = 1 + Math.floor(rng() * 2)
  for (let c = 0; c < crackCount; c += 1) {
    const corner = outerPoly[Math.floor(rng() * outerPoly.length)]
    const ang = Math.atan2(corner.y - centerY, corner.t - centerT) + (rng() - 0.5) * 0.55
    emitCrackPath(crackAcc, spallAcc, null, wallWorld, dir, rng, wallTone, {
      startT: corner.t,
      startY: corner.y,
      angle: ang,
      segments: 3 + Math.floor(rng() * 4),
      stepLenMin: 0.07,
      stepLenMax: 0.14,
      baseHalfW: 0.011 + rng() * 0.005,
      minT,
      maxT,
      minY,
      maxY,
      kinkStrength: 0.85,
      chipProbability: 0.35,
    })
  }

  // Optional bent/snapped exposed reinforcing bars nested inside deep core
  let rods = 0
  if (includeRebar && rebarAcc && coreValid.length >= 3) {
    const coreBb = getPolygonBounds2D(coreValid)
    const coreW = coreBb.maxT - coreBb.minT
    const coreH = coreBb.maxY - coreBb.minY
    const coreCenterT = (coreBb.minT + coreBb.maxT) * 0.5
    const coreCenterY = (coreBb.minY + coreBb.maxY) * 0.5

    if (coreW > 0.16 && coreH > 0.16) {
      const horizontal = coreW >= coreH ? rng() < 0.72 : rng() < 0.28
      const rodCount = 2 + (rng() < 0.35 ? 1 : 0)
      const rodRad = 0.0105
      const maxShelfD = Math.max(...dShelf)
      const bowMax = clamp(maxShelfD * 0.85, 0.012, MAX_WALL_PROTRUSION * 0.7)

      for (let b = 0; b < rodCount; b += 1) {
        const frac = rodCount === 1 ? 0 : (b / (rodCount - 1) - 0.5) * 0.76
        const bendOut = clamp(0.012 + rng() * 0.008, 0.01, bowMax)
        const anchorD = dCoreCenter + 0.001
        if (horizontal) {
          const yBar = clamp(coreCenterY + frac * coreH * 0.6, minY + 0.05, maxY - 0.05)
          const tL = clamp(coreCenterT - coreW * 0.44, minT + 0.03, maxT - 0.03)
          const tR = clamp(coreCenterT + coreW * 0.44, minT + 0.03, maxT - 0.03)
          if (tR - tL > 0.12) {
            const tMid = lerp(tL, tR, 0.38 + rng() * 0.24)
            const p0 = toWorldPoint(wallWorld, dir, tL, yBar, anchorD)
            const pMid = toWorldPoint(wallWorld, dir, tMid, clamp(yBar + (rng() - 0.5) * 0.032, minY + 0.04, maxY - 0.04), bendOut)
            const p1 = toWorldPoint(wallWorld, dir, tR, yBar, anchorD)
            emitRebarSegment(rebarAcc, p0, pMid, rodRad, 5)
            emitRebarSegment(rebarAcc, pMid, p1, rodRad, 5)
            rods += 1
          }
        } else {
          const tBar = clamp(coreCenterT + frac * coreW * 0.6, minT + 0.04, maxT - 0.04)
          const yBot = clamp(coreCenterY - coreH * 0.46, minY + 0.04, maxY - 0.04)
          const yTop = clamp(coreCenterY + coreH * 0.46, minY + 0.04, maxY - 0.04)
          if (yTop - yBot > 0.12) {
            const yMid = lerp(yBot, yTop, 0.38 + rng() * 0.24)
            const p0 = toWorldPoint(wallWorld, dir, tBar, yBot, anchorD)
            const pMid = toWorldPoint(wallWorld, dir, clamp(tBar + (rng() - 0.5) * 0.032, minT + 0.03, maxT - 0.03), yMid, bendOut)
            const p1 = toWorldPoint(wallWorld, dir, tBar, yTop, anchorD)
            emitRebarSegment(rebarAcc, p0, pMid, rodRad, 5)
            emitRebarSegment(rebarAcc, pMid, p1, rodRad, 5)
            rods += 1
          }
        }
      }
    }
  }

  let chips = 0
  if (allowFloorChips && centerY - halfH < 1.35) {
    const requestedChips = 1 + Math.floor(rng() * 3)
    for (let k = 0; k < requestedChips; k += 1) {
      const ok = emitGroundedWallFootChip(
        spallAcc,
        wallWorld,
        dir,
        rng,
        wallTone,
        centerT + (rng() - 0.5) * halfW * 1.35,
        minT,
        maxT,
        spec.faceRects || null
      )
      if (ok) chips += 1
    }
  }

  return { chips, rods }
}

// ============================================================================
// Complete World-Space Wall & Foot Exclusion Registry
// ============================================================================

function resolveGameplayExclusions(maze, options = {}) {
  const hazards = Array.isArray(options.hazards)
    ? options.hazards
    : Array.isArray(maze?.hazards)
      ? maze.hazards
      : placeHazards(maze)

  return { hazards }
}

function addWallRectExclusion(wallRectMap, wr, wc, faceName, minT, maxT, minY, maxY, reason) {
  if (!Number.isInteger(wr) || !Number.isInteger(wc) || !faceName) return
  if (maxT <= minT || maxY <= minY) return
  const key = `${wr},${wc},${faceName}`
  let list = wallRectMap.get(key)
  if (!list) {
    list = []
    wallRectMap.set(key, list)
  }
  list.push({ minT, maxT, minY, maxY, reason })
}

function projectPointToWallFaceTD(wx, wz, wallWorld, dir) {
  const dx = wx - wallWorld.x
  const dz = wz - wallWorld.z
  return {
    t: dx * dir.tx + dz * dir.tz,
    d: dx * dir.nx + dz * dir.nz - CELL_HALF,
  }
}

function collectWorldPropWallRects(prop, maze, bodyHeight, wallRectMap) {
  if (!prop || !Number.isInteger(prop.row) || !Number.isInteger(prop.col)) return
  const grid = maze?.grid
  const rows = grid?.length || 0
  const cols = grid?.[0]?.length || 0
  const cellWorld = gridToWorld(prop.row, prop.col, maze)
  if (!cellWorld) return

  const px = cellWorld.x + (prop.offsetX || 0)
  const pz = cellWorld.z + (prop.offsetZ || 0)
  const yaw = prop.rotationYaw || 0
  const scale = Number.isFinite(prop.scale) && prop.scale > 0 ? prop.scale : 1
  const cos = Math.cos(yaw)
  const sin = Math.sin(yaw)

  // Resolve local footprint shapes (validationShapes preferred for electrical_panel & debris, then shapes, then spec)
  const rawShapes =
    Array.isArray(prop.validationShapes) && prop.validationShapes.length > 0
      ? prop.validationShapes
      : Array.isArray(prop.shapes) && prop.shapes.length > 0
        ? prop.shapes
        : null

  const fallbackSpec = PROP_COLLIDER_SPECS?.[prop.type]
  const shapes = rawShapes || [
    fallbackSpec
      ? {
          kind: fallbackSpec.kind || 'obb',
          cx: fallbackSpec.localOffsetX || 0,
          cz: fallbackSpec.localOffsetZ || 0,
          halfW: fallbackSpec.halfW || 0.55,
          halfD: fallbackSpec.halfD || 0.5,
          radius: fallbackSpec.radius || 0.5,
        }
      : {
          kind: 'obb',
          cx: 0,
          cz: 0,
          halfW: 0.65,
          halfD: 0.55,
        },
  ]

  const propHeight =
    DEFAULT_WALL_PROP_HEIGHTS[prop.type] ??
    (prop.wallMounted ? 2.25 : 1.45)

  // Collect all candidate wall faces bordering this prop's cell and immediate neighbor cells
  const sideTokens = typeof prop.wallSide === 'string' ? prop.wallSide.split('_') : []
  const testedWalls = new Set()

  const testWall = (pr, pc, dir) => {
    const wr = pr - dir.dr
    const wc = pc - dir.dc
    if (wr < 0 || wr >= rows || wc < 0 || wc >= cols) return
    if (grid[wr]?.[wc] !== CELL_TYPES.WALL) return
    const key = `${wr},${wc},${dir.name}`
    if (testedWalls.has(key)) return
    testedWalls.add(key)

    const wallWorld = gridToWorld(wr, wc, maze)
    if (!wallWorld) return

    let minT = Infinity
    let maxT = -Infinity
    let minD = Infinity

    for (let s = 0; s < shapes.length; s += 1) {
      const sh = shapes[s]
      if (!sh) continue
      const lcx = (sh.cx || 0) * scale
      const lcz = (sh.cz || 0) * scale
      const wcx = px + lcx * cos + lcz * sin
      const wcz = pz - lcx * sin + lcz * cos

      if (sh.kind === 'circle' || sh.radius) {
        const r = (sh.radius || 0.45) * scale
        const proj = projectPointToWallFaceTD(wcx, wcz, wallWorld, dir)
        minT = Math.min(minT, proj.t - r)
        maxT = Math.max(maxT, proj.t + r)
        minD = Math.min(minD, proj.d - r)
      } else {
        const hw = (sh.halfW || (sh.width ? sh.width * 0.5 : 0.45)) * scale
        const hd = (sh.halfD || (sh.depth ? sh.depth * 0.5 : 0.45)) * scale
        const corners = [
          [-hw, -hd],
          [hw, -hd],
          [hw, hd],
          [-hw, hd],
        ]
        for (let k = 0; k < 4; k += 1) {
          const lx = (sh.cx || 0) * scale + corners[k][0]
          const lz = (sh.cz || 0) * scale + corners[k][1]
          const wx = px + lx * cos + lz * sin
          const wz = pz - lx * sin + lz * cos
          const proj = projectPointToWallFaceTD(wx, wz, wallWorld, dir)
          minT = Math.min(minT, proj.t)
          maxT = Math.max(maxT, proj.t)
          minD = Math.min(minD, proj.d)
        }
      }
    }

    const explicitlyMountedOnWall =
      sideTokens.includes(dir.pathSide) || prop.wallMounted === true
    const maxWallClearDist = explicitlyMountedOnWall ? 0.95 : 0.62

    if (minD <= maxWallClearDist && maxT >= -CELL_HALF - 0.1 && minT <= CELL_HALF + 0.1) {
      const padT = prop.type === 'electrical_panel' ? 0.2 : 0.16
      const minY = prop.type === 'electrical_panel' ? 0 : 0
      const maxY = Math.min(bodyHeight, propHeight * scale + 0.18)
      addWallRectExclusion(
        wallRectMap,
        wr,
        wc,
        dir.name,
        minT - padT,
        maxT + padT,
        minY,
        maxY,
        `prop:${prop.type || 'unknown'}`
      )
    }
  }

  for (let d = 0; d < WALL_FACE_DIRS.length; d += 1) {
    testWall(prop.row, prop.col, WALL_FACE_DIRS[d])
  }
}

function collectWallEntityRects(entity, maze, bodyHeight, wallRectMap, fallbackHalfW, maxY, reason) {
  if (!entity || !Number.isInteger(entity.row) || !Number.isInteger(entity.col)) return
  const grid = maze?.grid
  const rows = grid?.length || 0
  const cols = grid?.[0]?.length || 0
  const sideStr = entity.wallSide || entity.side
  if (!sideStr || typeof sideStr !== 'string') return

  const sideTokens = sideStr.split('_')
  for (let sIdx = 0; sIdx < sideTokens.length; sIdx += 1) {
    const token = sideTokens[sIdx]
    const matchDir = WALL_FACE_DIRS.find((d) => d.pathSide === token)
    if (!matchDir) continue

    const wr = Number.isInteger(entity.wallRow) ? entity.wallRow : entity.row - matchDir.dr
    const wc = Number.isInteger(entity.wallCol) ? entity.wallCol : entity.col - matchDir.dc
    if (wr < 0 || wr >= rows || wc < 0 || wc >= cols) continue
    if (grid[wr]?.[wc] !== CELL_TYPES.WALL) continue

    const wallWorld = gridToWorld(wr, wc, maze)
    if (!wallWorld) continue

    let centerT = 0
    if (Number.isFinite(entity.x) && Number.isFinite(entity.z)) {
      centerT = projectPointToWallFaceTD(entity.x, entity.z, wallWorld, matchDir).t
    } else if (Number.isFinite(entity.lateralOffset)) {
      centerT = entity.lateralOffset
    }

    addWallRectExclusion(
      wallRectMap,
      wr,
      wc,
      matchDir.name,
      centerT - fallbackHalfW,
      centerT + fallbackHalfW,
      0,
      Math.min(bodyHeight, maxY),
      reason
    )
  }
}

function collectDecoyGroups(options = {}, maze = null) {
  const result = []
  const pushFromLayerMap = (mapObj) => {
    if (!mapObj || typeof mapObj !== 'object') return
    if (Array.isArray(mapObj)) {
      result.push(...mapObj)
      return
    }
    const keys = [
      'wallCollapseDecoys',
      'electricalWiringDecoys',
      'steamPipeDecoys',
      'waterTankDecoys',
      'ventilationDuctDecoys',
      'fallingPipesDecoys',
      'floorGrateDecoys',
    ]
    for (let k = 0; k < keys.length; k += 1) {
      if (Array.isArray(mapObj[keys[k]])) {
        result.push(...mapObj[keys[k]])
      }
    }
    if (Array.isArray(mapObj.decoys)) {
      result.push(...mapObj.decoys)
    }
  }

  if (options.decoys !== undefined) {
    pushFromLayerMap(options.decoys)
  } else if (maze?.hazardDecoys) {
    pushFromLayerMap(maze.hazardDecoys.byLayer || maze.hazardDecoys)
  }

  return result
}

function buildWallExclusionContext(maze, options = {}, resolved = null, bodyHeight = 2.86) {
  const protectedWholeFaces = new Set()
  const wallRectMap = new Map()
  const protectedFloorCells = new Set()
  const grid = maze?.grid
  if (!Array.isArray(grid)) {
    return { protectedWholeFaces, wallRectMap, protectedFloorCells }
  }

  const markFloorCell = (r, c) => {
    if (Number.isInteger(r) && Number.isInteger(c)) {
      protectedFloorCells.add(`${r},${c}`)
    }
  }
  const markFloorList = (list) => {
    if (!Array.isArray(list)) return
    for (let i = 0; i < list.length; i += 1) {
      markFloorCell(list[i]?.row, list[i]?.col)
    }
  }

  const addAllFacesAroundPathCell = (r, c) => {
    for (let i = 0; i < WALL_FACE_DIRS.length; i += 1) {
      const d = WALL_FACE_DIRS[i]
      protectedWholeFaces.add(`${r - d.dr},${c - d.dc},${d.name}`)
    }
  }

  // 1. Start and exit elevator structures
  if (maze.start) {
    addAllFacesAroundPathCell(maze.start.row, maze.start.col)
    markFloorCell(maze.start.row, maze.start.col)
  }
  if (maze.exit) {
    addAllFacesAroundPathCell(maze.exit.row, maze.exit.col)
    markFloorCell(maze.exit.row, maze.exit.col)
  }

  // 2. Hazards (wall_collapse, exposed_electrical_wiring, steam_pipe_burst, rotten_furniture, etc.)
  const { hazards } = resolved || resolveGameplayExclusions(maze, options)
  markFloorList(hazards)

  // 3. Collectibles, keycards, explicit excludedCells
  const collectibles = options.collectibles ?? maze.collectibles
  if (Array.isArray(collectibles)) {
    markFloorList(collectibles)
  } else if (collectibles && typeof collectibles === 'object') {
    markFloorList(collectibles.items)
    markFloorList(collectibles.coins)
    markFloorList(collectibles.powerUps)
  }
  markFloorList(options.keycards ?? maze.keycards)
  if (options.excludedCells) {
    const entries =
      options.excludedCells instanceof Set
        ? Array.from(options.excludedCells)
        : Array.isArray(options.excludedCells)
          ? options.excludedCells
          : []
    for (let i = 0; i < entries.length; i += 1) {
      const entry = entries[i]
      if (typeof entry === 'string') {
        protectedFloorCells.add(entry)
      } else {
        markFloorCell(entry?.row, entry?.col)
      }
    }
  }

  // 4. Hiding spots (wall_alcove, metal_cupboard, heavy_curtains, machinery_hiding, floor_hatch, etc.)
  const hidingSpots = Array.isArray(options.hidingSpots)
    ? options.hidingSpots
    : Array.isArray(maze.hidingSpots)
      ? maze.hidingSpots
      : placeHidingSpots(maze, {
          hazards,
          collectibles,
          keycards: options.keycards ?? maze.keycards,
        })

  for (let i = 0; i < hidingSpots.length; i += 1) {
    const spot = hidingSpots[i]
    if (!spot) continue
    if (
      spot.type === HIDING_SPOT_TYPES.FLOOR_HATCH ||
      spot.type === HIDING_SPOT_TYPES.ELEVATED_PLATFORM
    ) {
      markFloorCell(spot.row, spot.col)
    }
    const placement = HIDING_SPOT_CONFIG?.[spot.type]?.placement
    const hw = (placement?.halfWidth || 0.78) + 0.18
    const maxY =
      spot.type === HIDING_SPOT_TYPES.WALL_ALCOVE ||
      spot.type === HIDING_SPOT_TYPES.HEAVY_INDUSTRIAL_CURTAINS ||
      spot.type === HIDING_SPOT_TYPES.ELEVATED_PLATFORM
        ? bodyHeight
        : 2.38
    collectWallEntityRects(spot, maze, bodyHeight, wallRectMap, hw, maxY, `hiding:${spot.type}`)
  }

  // 5. Environmental props (including electrical_panel, lockers, shelves, cabinets, corner chairs, debris piles)
  const props = Array.isArray(options.props)
    ? options.props
    : Array.isArray(options.placedProps)
      ? options.placedProps
      : Array.isArray(maze.environmentalProps)
        ? maze.environmentalProps
        : placeEnvironmentalProps(maze, {
            hazards,
            collectibles,
            keycards: options.keycards ?? maze.keycards,
            hidingSpots,
            excludedCells: options.excludedCells,
            density: options.propDensity,
            count: options.propCount,
          })

  for (let i = 0; i < props.length; i += 1) {
    const prop = props[i]
    if (!prop) continue
    if (prop.type === 'debris_pile') {
      markFloorCell(prop.row, prop.col)
    }
    collectWorldPropWallRects(prop, maze, bodyHeight, wallRectMap)
  }

  // 6. Wall-mounted hazards (exact wall-face spans instead of wiping neighboring corridors)
  for (let i = 0; i < hazards.length; i += 1) {
    const h = hazards[i]
    if (!h) continue
    if (h.type === 'wall_collapse') {
      collectWallEntityRects(h, maze, bodyHeight, wallRectMap, 1.22, bodyHeight, 'hazard:wall_collapse')
    } else if (h.wallSide && (h.mountType === 'wall' || h.type === 'rotten_furniture_collapse')) {
      const halfW = h.type === 'exposed_electrical_wiring' ? 1.16 : 1.08
      collectWallEntityRects(h, maze, bodyHeight, wallRectMap, halfW, bodyHeight, `hazard:${h.type}`)
    }
  }

  // 7. Wall-collapse decoys & wall-mounted hazard decoys
  const decoys =
    options.decoys !== undefined || maze?.hazardDecoys
      ? collectDecoyGroups(options, maze)
      : placeWallCollapseDecoys(maze, {
          hazards,
          collectibles,
          keycards: options.keycards ?? maze.keycards,
          excludedCells: hidingSpots,
          placedProps: props,
        })

  for (let i = 0; i < decoys.length; i += 1) {
    const d = decoys[i]
    if (!d) continue
    markFloorCell(d.row, d.col)
    const isWallCollapseDecoy =
      typeof d.id === 'string'
        ? d.id.startsWith('wall-collapse')
        : d.collapseDir !== undefined && !d.ceilingSoffitY
    if (isWallCollapseDecoy) {
      collectWallEntityRects(d, maze, bodyHeight, wallRectMap, 1.22, bodyHeight, 'decoy:wall_collapse')
    } else if (d.wallSide && d.mountType === 'wall') {
      collectWallEntityRects(d, maze, bodyHeight, wallRectMap, 1.12, bodyHeight, `decoy:${d.id || 'wall'}`)
    }
  }

  return {
    protectedWholeFaces,
    wallRectMap,
    protectedFloorCells,
    wallCollapseHalfW: (WALL_COLLAPSE_CONSTANTS?.slabWidth || 0.96) + 0.18,
  }
}

/**
 * Carves `[safeMinT, safeMaxT]` into unobstructed lateral sub-spans clear of tall
 * wall obstacles (e.g. an electrical panel occupying [-0.35, +0.45] leaves valid
 * left/right concrete spans when wide enough).
 */
function computeClearWallSubSpans(safeMinT, safeMaxT, rects, bodyHeight) {
  if (!Array.isArray(rects) || rects.length === 0) {
    return safeMaxT - safeMinT >= MIN_CLEAR_SPAN_WIDTH ? [{ minT: safeMinT, maxT: safeMaxT }] : []
  }

  // Treat any tall exclusion blocking >= 55% of mid-wall height as carving a vertical band
  const blockingIntervals = []
  for (let i = 0; i < rects.length; i += 1) {
    const r = rects[i]
    if (r.maxY - r.minY >= bodyHeight * 0.48) {
      const a = clamp(r.minT, safeMinT, safeMaxT)
      const b = clamp(r.maxT, safeMinT, safeMaxT)
      if (b > a) blockingIntervals.push([a, b])
    }
  }
  if (blockingIntervals.length === 0) {
    return safeMaxT - safeMinT >= MIN_CLEAR_SPAN_WIDTH ? [{ minT: safeMinT, maxT: safeMaxT }] : []
  }

  blockingIntervals.sort((x, y) => x[0] - y[0])
  const merged = []
  for (let i = 0; i < blockingIntervals.length; i += 1) {
    const cur = blockingIntervals[i]
    if (merged.length === 0 || cur[0] > merged[merged.length - 1][1]) {
      merged.push([cur[0], cur[1]])
    } else {
      merged[merged.length - 1][1] = Math.max(merged[merged.length - 1][1], cur[1])
    }
  }

  const spans = []
  let cursor = safeMinT
  for (let i = 0; i < merged.length; i += 1) {
    const [bStart, bEnd] = merged[i]
    if (bStart - cursor >= MIN_CLEAR_SPAN_WIDTH) {
      spans.push({ minT: cursor, maxT: bStart })
    }
    cursor = Math.max(cursor, bEnd)
  }
  if (safeMaxT - cursor >= MIN_CLEAR_SPAN_WIDTH) {
    spans.push({ minT: cursor, maxT: safeMaxT })
  }
  return spans
}

function doesRectOverlapList(minT, maxT, minY, maxY, rects, pad = 0.04) {
  if (!Array.isArray(rects) || rects.length === 0) return false
  for (let i = 0; i < rects.length; i += 1) {
    const r = rects[i]
    if (
      maxT + pad > r.minT &&
      minT - pad < r.maxT &&
      maxY + pad > r.minY &&
      minY - pad < r.maxY
    ) {
      return true
    }
  }
  return false
}

// ============================================================================
// Context-Aware Family & Scale Selection (Zero Fixed First-Five Cadence)
// ============================================================================

const WALL_SCALE_TIERS = Object.freeze({
  SMALL: 'small',
  MEDIUM: 'medium',
  LARGE: 'large',
  EXTRA_LARGE: 'extra_large',
})

function chooseScaleTier(rng, availableSpanT, stress) {
  const roll = rng()
  if (availableSpanT >= 2.2 && stress > 0.48 && roll < 0.22) {
    return WALL_SCALE_TIERS.EXTRA_LARGE
  }
  if (availableSpanT >= 1.35 && roll < 0.48) {
    return WALL_SCALE_TIERS.LARGE
  }
  if (roll < 0.78) {
    return WALL_SCALE_TIERS.MEDIUM
  }
  return WALL_SCALE_TIERS.SMALL
}

function chooseWallDamageFamily(site, spanWidth, rng, missingFamilies) {
  const hasTransition =
    site.leftTransitionType !== 'open' || site.rightTransitionType !== 'open'

  // Weight each of the 5 families cleanly by regional stress, geometry width, and wall context
  const weights = {
    [WALL_DAMAGE_FAMILIES.ANGULAR_SLAB_PEEL]: 1.15 + (1 - site.stress) * 0.25,
    [WALL_DAMAGE_FAMILIES.FORMWORK_SEAM_DELAMINATION]: spanWidth >= 1.55 ? 1.1 + site.stress * 0.4 : 0.25,
    [WALL_DAMAGE_FAMILIES.CORNER_SHEAR_FRACTURE]: hasTransition ? 1.15 : 0.65,
    [WALL_DAMAGE_FAMILIES.TERRACED_MULTI_DEPTH_SPALL]: 0.55 + site.stress * 1.15,
    [WALL_DAMAGE_FAMILIES.MULTI_BRANCH_CRACK_NETWORK]: 1.05 + (1 - site.stress) * 0.35,
  }

  // Gently boost any family not yet represented once so standard mazes exhibit all 5 organically
  // (never tied to a fixed 0..4 site index cadence)
  if (missingFamilies.size > 0 && rng() < 0.62) {
    for (const fam of missingFamilies) {
      if (fam === WALL_DAMAGE_FAMILIES.FORMWORK_SEAM_DELAMINATION && spanWidth < 1.35) continue
      weights[fam] *= 3.4
    }
  }

  let total = 0
  const keys = Object.keys(weights)
  for (let i = 0; i < keys.length; i += 1) {
    total += weights[keys[i]]
  }
  let pick = rng() * total
  for (let i = 0; i < keys.length; i += 1) {
    const k = keys[i]
    pick -= weights[k]
    if (pick <= 0) return k
  }
  return WALL_DAMAGE_FAMILIES.ANGULAR_SLAB_PEEL
}

/**
 * Builds deterministic, restrained, facility-integrated side-wall structural concrete deterioration
 * merged into 4 static spatially chunked BufferGeometry meshes inside a single THREE.Group:
 *  1. `deterioration-concrete-spall` (angular slab peels, formwork strips, corner shears, terraced ledges, foot chips)
 *  2. `deterioration-cavity-core` (darkened eccentric aggregate pockets)
 *  3. `deterioration-crack-fissures` (sharp multi-branch zigzag crack networks)
 *  4. `deterioration-exposed-rebar` (sparse corroded rebar nested inside deep breaks)
 */
export function buildStructuralDeterioration(maze, options = {}) {
  const grid = maze?.grid
  if (!Array.isArray(grid) || grid.length === 0) {
    return null
  }

  const rows = grid.length
  const cols = grid[0]?.length || 0
  if (cols === 0) return null

  const qualityPreset = options.qualityPreset || 'high'
  const densityScale = QUALITY_DENSITY_SCALE[qualityPreset] ?? 1.0
  const bodyHeight = options.bodyHeight ?? Math.max(0.5, WALL_HEIGHT - WALL_CAP_HEIGHT)
  const worldSeed = options.worldSeed ?? maze.seed ?? maze.id ?? 'maze'
  const seedNum = normalizeSeedNumber(worldSeed)
  const rng = createRng(`${worldSeed}-structural-deterioration-v2`)

  const resolved = resolveGameplayExclusions(maze, options)
  const exclusions = buildWallExclusionContext(maze, options, resolved, bodyHeight)

  const candidates = []
  for (let wr = 0; wr < rows; wr += 1) {
    for (let wc = 0; wc < cols; wc += 1) {
      if (grid[wr][wc] !== CELL_TYPES.WALL) continue

      let exposedCount = 0
      for (let f = 0; f < WALL_FACE_DIRS.length; f += 1) {
        const d = WALL_FACE_DIRS[f]
        const pr = wr + d.dr
        const pc = wc + d.dc
        if (pr > 0 && pr < rows - 1 && pc > 0 && pc < cols - 1 && grid[pr][pc] === CELL_TYPES.PATH) {
          exposedCount += 1
        }
      }
      if (exposedCount === 0) continue

      const stress = sampleRegionalDamageField(wr, wc, rows, cols, seedNum)
      for (let f = 0; f < WALL_FACE_DIRS.length; f += 1) {
        const dir = WALL_FACE_DIRS[f]
        const pr = wr + dir.dr
        const pc = wc + dir.dc
        if (pr <= 0 || pr >= rows - 1 || pc <= 0 || pc >= cols - 1) continue
        if (grid[pr][pc] !== CELL_TYPES.PATH) continue

        const faceKey = `${wr},${wc},${dir.name}`
        if (exclusions.protectedWholeFaces.has(faceKey)) continue

        const spanInfo = computeWallFaceSafeSpan(grid, wr, wc, pr, pc, dir)
        if (spanInfo.maxT - spanInfo.minT < MIN_CLEAR_SPAN_WIDTH) continue

        const faceRects = exclusions.wallRectMap.get(faceKey) || null
        const subSpans = computeClearWallSubSpans(
          spanInfo.minT,
          spanInfo.maxT,
          faceRects,
          bodyHeight
        )
        if (subSpans.length === 0) continue

        // Pick largest valid clear sub-span (or split if wide wall has panel in middle)
        subSpans.sort((a, b) => (b.maxT - b.minT) - (a.maxT - a.minT))
        const primarySpan = subSpans[0]
        const spanWidth = primarySpan.maxT - primarySpan.minT

        // Quiet regions (< 0.28 stress) stay mostly intact unless local jitter pulls a lone crack
        const regionalWeight = stress < 0.28 ? stress * 0.35 : stress * 0.72
        const cornerBonus =
          spanInfo.leftTransitionType !== 'open' || spanInfo.rightTransitionType !== 'open'
            ? 0.06
            : 0

        candidates.push({
          wr,
          wc,
          pr,
          pc,
          faceKey,
          dir,
          safeMinT: spanInfo.minT,
          safeMaxT: spanInfo.maxT,
          clearSpans: subSpans,
          spanMinT: primarySpan.minT,
          spanMaxT: primarySpan.maxT,
          spanWidth,
          leftTransitionType: spanInfo.leftTransitionType,
          rightTransitionType: spanInfo.rightTransitionType,
          faceRects,
          exposedCount,
          stress,
          score: regionalWeight + cornerBonus + rng() * 0.34,
        })
      }
    }
  }

  if (candidates.length === 0) {
    return null
  }

  candidates.sort((a, b) => b.score - a.score)

  // Seed-varied density so different seeds produce noticeably sparser vs more weathered wings
  const seedDensityFactor = 0.84 + rng() * 0.34
  const targetCount = clamp(
    Math.round(candidates.length * 0.15 * seedDensityFactor * densityScale),
    Math.min(6, candidates.length),
    Math.round(98 * densityScale)
  )

  const selected = []
  const usedFaces = new Set()
  const cellDamageCount = new Map()
  const localWallCount = new Map()
  let adjacentClusterPairs = 0

  for (let i = 0; i < candidates.length && selected.length < targetCount; i += 1) {
    const cand = candidates[i]
    const wallCellKey = `${cand.wr},${cand.wc}`
    const pathKey = `${cand.pr},${cand.pc}`

    if (usedFaces.has(cand.faceKey)) continue

    // Keep quiet regions calm; allow occasional 2-site clusters on high-stress corridors
    const corridorMax = cand.stress > 0.56 ? 2 : 1
    if ((cellDamageCount.get(pathKey) || 0) >= corridorMax) continue

    const adjCount =
      (localWallCount.get(`${cand.wr - 1},${cand.wc}`) || 0) +
      (localWallCount.get(`${cand.wr + 1},${cand.wc}`) || 0) +
      (localWallCount.get(`${cand.wr},${cand.wc - 1}`) || 0) +
      (localWallCount.get(`${cand.wr},${cand.wc + 1}`) || 0)

    // Allow controlled adjacent damaged wall bays in higher-stress pockets, prevent dense piles
    const maxAdj = cand.stress > 0.54 && adjacentClusterPairs < Math.max(3, Math.floor(targetCount * 0.28)) ? 1 : 0
    if (adjCount > maxAdj) continue
    if (adjCount > 0) adjacentClusterPairs += 1

    usedFaces.add(cand.faceKey)
    cellDamageCount.set(pathKey, (cellDamageCount.get(pathKey) || 0) + 1)
    localWallCount.set(wallCellKey, (localWallCount.get(wallCellKey) || 0) + 1)
    selected.push(cand)
  }

  if (selected.length === 0) {
    return null
  }

  // Shuffle selected processing order deterministically so family selection never tracks stress sort order
  const processOrder = selected.slice()
  for (let i = processOrder.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1))
    const tmp = processOrder[i]
    processOrder[i] = processOrder[j]
    processOrder[j] = tmp
  }

  const profileCounts = {
    [DETERIORATION_PROFILES.HAIRLINE_BRANCH_CRACK]: 0,
    [DETERIORATION_PROFILES.CHIPPED_EDGE_SPALL]: 0,
    [DETERIORATION_PROFILES.SHALLOW_RECESSED_SPALL]: 0,
    [DETERIORATION_PROFILES.DEEP_CAVITY_FRACTURE]: 0,
    [DETERIORATION_PROFILES.EXPOSED_REBAR_BREAK]: 0,
    [DETERIORATION_PROFILES.FORMWORK_SEAM_DELAMINATION]: 0,
  }
  const shapeFamilyCounts = {
    [WALL_DAMAGE_FAMILIES.ANGULAR_SLAB_PEEL]: 0,
    [WALL_DAMAGE_FAMILIES.FORMWORK_SEAM_DELAMINATION]: 0,
    [WALL_DAMAGE_FAMILIES.CORNER_SHEAR_FRACTURE]: 0,
    [WALL_DAMAGE_FAMILIES.TERRACED_MULTI_DEPTH_SPALL]: 0,
    [WALL_DAMAGE_FAMILIES.MULTI_BRANCH_CRACK_NETWORK]: 0,
  }
  const scaleTierCounts = {
    [WALL_SCALE_TIERS.SMALL]: 0,
    [WALL_SCALE_TIERS.MEDIUM]: 0,
    [WALL_SCALE_TIERS.LARGE]: 0,
    [WALL_SCALE_TIERS.EXTRA_LARGE]: 0,
  }

  const missingFamilies = new Set(Object.values(WALL_DAMAGE_FAMILIES))
  const chunkLayout = createMazeChunkLayout(maze)
  const spallAccs = createGeometryAccumulatorArray(chunkLayout.totalChunks)
  const cavityAccs = createGeometryAccumulatorArray(chunkLayout.totalChunks)
  const crackAccs = createGeometryAccumulatorArray(chunkLayout.totalChunks)
  const rebarAccs = createGeometryAccumulatorArray(chunkLayout.totalChunks)
  const mats = getStructuralDeteriorationMaterials({ qualityPreset })

  let rubbleChipCount = 0
  let rebarRodCount = 0
  let emittedSiteCount = 0
  const maxRebarSites = Math.max(1, Math.floor(selected.length * 0.16))

  for (let i = 0; i < processOrder.length; i += 1) {
    const site = processOrder[i]
    const wallWorld = gridToWorld(site.wr, site.wc, maze)
    if (!wallWorld) continue
    const siteChunkIndex = chunkLayout.getChunkIndex(wallWorld.x, wallWorld.z)
    const spallAcc = spallAccs[siteChunkIndex]
    const cavityAcc = cavityAccs[siteChunkIndex]
    const crackAcc = crackAccs[siteChunkIndex]
    const rebarAcc = rebarAccs[siteChunkIndex]

    const span = site.clearSpans[Math.floor(rng() * Math.min(site.clearSpans.length, 2))] || site.clearSpans[0]
    const minT = span.minT + 0.03
    const maxT = span.maxT - 0.03
    const spanT = maxT - minT
    if (spanT < MIN_CLEAR_SPAN_WIDTH - 0.08) continue

    const minY = 0.08
    const maxY = bodyHeight - 0.12
    const wallTone = sampleWallCellTone(site.wr, site.wc)
    const allowFloorChips = !exclusions.protectedFloorCells.has(`${site.pr},${site.pc}`)

    let family = chooseWallDamageFamily(site, spanT, rng, missingFamilies)
    const scaleTier = chooseScaleTier(rng, spanT, site.stress)

    const scaleScalar =
      scaleTier === WALL_SCALE_TIERS.SMALL
        ? 0.56 + rng() * 0.18
        : scaleTier === WALL_SCALE_TIERS.MEDIUM
          ? 0.84 + rng() * 0.24
          : scaleTier === WALL_SCALE_TIERS.LARGE
            ? 1.15 + rng() * 0.26
            : 1.44 + rng() * 0.34

    // Compute exact bounding rect for candidate damage site and validate against wallRectMap
    const tryFitFeature = (fam) => {
      if (fam === WALL_DAMAGE_FAMILIES.MULTI_BRANCH_CRACK_NETWORK) {
        const netHalfW = clamp(0.32 * scaleScalar, 0.18, spanT * 0.45)
        const netHalfH = clamp(0.36 * scaleScalar, 0.22, (maxY - minY) * 0.44)
        const cT = lerp(minT + netHalfW, maxT - netHalfW, rng())
        const cY = lerp(minY + netHalfH, maxY - netHalfH, rng())
        const bMinT = clamp(cT - netHalfW, minT, maxT)
        const bMaxT = clamp(cT + netHalfW, minT, maxT)
        const bMinY = clamp(cY - netHalfH, minY, maxY)
        const bMaxY = clamp(cY + netHalfH, minY, maxY)
        if (doesRectOverlapList(bMinT, bMaxT, bMinY, bMaxY, site.faceRects, 0.05)) return null
        return { family: fam, minT: bMinT, maxT: bMaxT, minY: bMinY, maxY: bMaxY, scaleMul: scaleScalar }
      }

      if (fam === WALL_DAMAGE_FAMILIES.FORMWORK_SEAM_DELAMINATION) {
        const totalLen = clamp((0.95 + rng() * 0.85) * scaleScalar, 0.72, spanT * 0.92)
        const stripHalfH = clamp((0.08 + rng() * 0.08) * Math.min(1.35, scaleScalar), 0.07, 0.22)
        const seamSlope = (rng() - 0.5) * 0.22
        const halfProjT = totalLen * 0.5 * Math.cos(seamSlope) + stripHalfH * 1.2
        const halfProjY = totalLen * 0.5 * Math.abs(Math.sin(seamSlope)) + stripHalfH * 1.35
        if (halfProjT * 2 > spanT) return null
        const cT = lerp(minT + halfProjT, maxT - halfProjT, rng())
        const liftRoll = rng()
        const targetSeamY = liftRoll < 0.35 ? 0.52 : liftRoll < 0.76 ? 1.12 : 2.12
        const cY = clamp(targetSeamY + (rng() - 0.5) * 0.18, minY + halfProjY + 0.05, maxY - halfProjY - 0.05)
        const bMinT = clamp(cT - halfProjT, minT, maxT)
        const bMaxT = clamp(cT + halfProjT, minT, maxT)
        const bMinY = clamp(cY - halfProjY, minY, maxY)
        const bMaxY = clamp(cY + halfProjY, minY, maxY)
        if (doesRectOverlapList(bMinT, bMaxT, bMinY, bMaxY, site.faceRects, 0.06)) return null
        return {
          family: fam,
          minT: bMinT,
          maxT: bMaxT,
          minY: bMinY,
          maxY: bMaxY,
          centerT: cT,
          centerY: cY,
          totalLen,
          stripHalfH,
          seamSlope,
        }
      }

      if (fam === WALL_DAMAGE_FAMILIES.CORNER_SHEAR_FRACTURE) {
        const useLeft =
          site.leftTransitionType !== 'open' && site.rightTransitionType === 'open'
            ? true
            : site.rightTransitionType !== 'open' && site.leftTransitionType === 'open'
              ? false
              : rng() < 0.5
        const nearFloor = rng() < 0.62
        const dirSignT = useLeft ? 1 : -1
        const dirSignY = nearFloor ? 1 : -1
        // Anchor strictly inside safe pilaster-clear margin [minT, maxT]
        const anchorT = useLeft ? minT + 0.015 : maxT - 0.015
        const anchorY = nearFloor ? minY + rng() * 0.25 : maxY - rng() * 0.25
        const aspect = rng() < 0.5 ? 0.42 + rng() * 0.45 : 1.15 + rng() * 0.9
        const baseW = clamp((0.28 + rng() * 0.24) * scaleScalar * Math.sqrt(aspect), 0.22, spanT * 0.58)
        const baseH = clamp(baseW / aspect, 0.24, (maxY - minY) * 0.55)
        const bMinT = useLeft ? anchorT : clamp(anchorT - baseW, minT, maxT)
        const bMaxT = useLeft ? clamp(anchorT + baseW, minT, maxT) : anchorT
        const bMinY = nearFloor ? anchorY : clamp(anchorY - baseH, minY, maxY)
        const bMaxY = nearFloor ? clamp(anchorY + baseH, minY, maxY) : anchorY
        if (doesRectOverlapList(bMinT, bMaxT, bMinY, bMaxY, site.faceRects, 0.06)) return null
        return {
          family: fam,
          minT: bMinT,
          maxT: bMaxT,
          minY: bMinY,
          maxY: bMaxY,
          anchorT,
          anchorY,
          dirSignT,
          dirSignY,
          width: baseW,
          height: baseH,
        }
      }

      // ANGULAR_SLAB_PEEL or TERRACED_MULTI_DEPTH_SPALL
      // Wide aspect ratio distribution 0.38 .. 3.4
      const aspect =
        rng() < 0.35
          ? 0.38 + rng() * 0.34 // tall vertical spall
          : rng() < 0.72
            ? 0.85 + rng() * 0.75 // asymmetric mid breakout
            : 1.7 + rng() * 1.65 // wide horizontal slab
      const rawHalfW = clamp(0.24 * scaleScalar * Math.sqrt(aspect), 0.14, spanT * 0.44)
      const rawHalfH = clamp(0.24 * scaleScalar / Math.sqrt(aspect), 0.13, (maxY - minY) * 0.4)
      const tiltAngle = (rng() - 0.5) * 1.1
      const cT = lerp(minT + rawHalfW + 0.02, maxT - rawHalfW - 0.02, rng())
      const cY = lerp(minY + rawHalfH + 0.04, maxY - rawHalfH - 0.06, rng())
      const bMinT = clamp(cT - rawHalfW * 1.15, minT, maxT)
      const bMaxT = clamp(cT + rawHalfW * 1.15, minT, maxT)
      const bMinY = clamp(cY - rawHalfH * 1.15, minY, maxY)
      const bMaxY = clamp(cY + rawHalfH * 1.15, minY, maxY)
      if (doesRectOverlapList(bMinT, bMaxT, bMinY, bMaxY, site.faceRects, 0.06)) return null
      return {
        family: fam,
        minT: bMinT,
        maxT: bMaxT,
        minY: bMinY,
        maxY: bMaxY,
        centerT: cT,
        centerY: cY,
        halfW: rawHalfW,
        halfH: rawHalfH,
        tiltAngle,
      }
    }

    let placement = tryFitFeature(family)
    if (!placement) {
      // Try secondary families (e.g. a narrow high crack above a short obstacle)
      const fallbackOrder = [
        WALL_DAMAGE_FAMILIES.MULTI_BRANCH_CRACK_NETWORK,
        WALL_DAMAGE_FAMILIES.ANGULAR_SLAB_PEEL,
        WALL_DAMAGE_FAMILIES.CORNER_SHEAR_FRACTURE,
      ]
      for (let f = 0; f < fallbackOrder.length && !placement; f += 1) {
        placement = tryFitFeature(fallbackOrder[f])
        if (placement) family = placement.family
      }
    }
    if (!placement) continue

    emittedSiteCount += 1
    missingFamilies.delete(family)
    shapeFamilyCounts[family] += 1
    scaleTierCounts[scaleTier] += 1

    if (family === WALL_DAMAGE_FAMILIES.MULTI_BRANCH_CRACK_NETWORK) {
      profileCounts[DETERIORATION_PROFILES.HAIRLINE_BRANCH_CRACK] += 1
      emitMultiBranchCrackNetwork(crackAcc, spallAcc, cavityAcc, wallWorld, site.dir, rng, wallTone, {
        minT: placement.minT,
        maxT: placement.maxT,
        minY: placement.minY,
        maxY: placement.maxY,
        scaleMul: placement.scaleMul,
      })
    } else if (family === WALL_DAMAGE_FAMILIES.FORMWORK_SEAM_DELAMINATION) {
      profileCounts[DETERIORATION_PROFILES.FORMWORK_SEAM_DELAMINATION] += 1
      const allowRebar =
        site.stress > 0.56 &&
        profileCounts[DETERIORATION_PROFILES.EXPOSED_REBAR_BREAK] < maxRebarSites
      emitFormworkSeamDelamination(
        spallAcc,
        cavityAcc,
        crackAcc,
        rebarAcc,
        wallWorld,
        site.dir,
        rng,
        wallTone,
        {
          centerT: placement.centerT,
          centerY: placement.centerY,
          totalLen: placement.totalLen,
          stripHalfH: placement.stripHalfH,
          seamSlope: placement.seamSlope,
          minT: placement.minT,
          maxT: placement.maxT,
          minY: placement.minY,
          maxY: placement.maxY,
          allowRebar,
        }
      )
    } else if (family === WALL_DAMAGE_FAMILIES.CORNER_SHEAR_FRACTURE) {
      profileCounts[DETERIORATION_PROFILES.CHIPPED_EDGE_SPALL] += 1
      const chips = emitCornerShearFracture(
        spallAcc,
        cavityAcc,
        crackAcc,
        wallWorld,
        site.dir,
        rng,
        wallTone,
        {
          anchorT: placement.anchorT,
          anchorY: placement.anchorY,
          dirSignT: placement.dirSignT,
          dirSignY: placement.dirSignY,
          width: placement.width,
          height: placement.height,
          minT: placement.minT,
          maxT: placement.maxT,
          minY: placement.minY,
          maxY: placement.maxY,
          allowFloorChips,
          floorProtectSpan: { minT, maxT },
          faceRects: site.faceRects,
        }
      )
      rubbleChipCount += chips
    } else if (family === WALL_DAMAGE_FAMILIES.ANGULAR_SLAB_PEEL) {
      profileCounts[DETERIORATION_PROFILES.SHALLOW_RECESSED_SPALL] += 1
      emitAngularSlabPeel(spallAcc, cavityAcc, crackAcc, wallWorld, site.dir, rng, wallTone, {
        centerT: placement.centerT,
        centerY: placement.centerY,
        halfW: placement.halfW,
        halfH: placement.halfH,
        tiltAngle: placement.tiltAngle,
        minT: placement.minT,
        maxT: placement.maxT,
        minY: placement.minY,
        maxY: placement.maxY,
      })
    } else if (family === WALL_DAMAGE_FAMILIES.TERRACED_MULTI_DEPTH_SPALL) {
      const includeRebar =
        site.stress > 0.5 &&
        profileCounts[DETERIORATION_PROFILES.EXPOSED_REBAR_BREAK] < maxRebarSites &&
        rng() < 0.45
      if (includeRebar) {
        profileCounts[DETERIORATION_PROFILES.EXPOSED_REBAR_BREAK] += 1
      } else {
        profileCounts[DETERIORATION_PROFILES.DEEP_CAVITY_FRACTURE] += 1
      }
      const res = emitTerracedMultiDepthSpall(
        spallAcc,
        cavityAcc,
        crackAcc,
        rebarAcc,
        wallWorld,
        site.dir,
        rng,
        wallTone,
        {
          centerT: placement.centerT,
          centerY: placement.centerY,
          halfW: placement.halfW,
          halfH: placement.halfH,
          tiltAngle: placement.tiltAngle,
          minT: placement.minT,
          maxT: placement.maxT,
          minY: placement.minY,
          maxY: placement.maxY,
          includeRebar,
          allowFloorChips,
          faceRects: site.faceRects,
        }
      )
      rubbleChipCount += res.chips
      rebarRodCount += res.rods
    }
  }

  // Stage 2: Procedural Ceiling Structural Deterioration (soffits, beams, ribs)
  // Uses an independent RNG stream so Stage 1 side-wall generation stays 100% preserved.
  const ceilingResult = buildCeilingStructuralDeterioration(maze, {
    options,
    worldSeed,
    qualityPreset,
    densityScale,
    resolvedHazards: resolved.hazards,
    chunkLayout,
    mats,
  })

  // Stage 3: Procedural Floor Structural Deterioration (slab joints, flake pockets, corners, settlement cracks)
  // Uses an independent RNG stream so Stage 1 and Stage 2 generation stay 100% preserved.
  const floorResult = buildFloorStructuralDeterioration(maze, {
    options,
    worldSeed,
    densityScale,
    resolvedHazards: resolved.hazards,
    chunkLayout,
  })

  const group = new THREE.Group()
  group.name = 'maze-structural-deterioration'

  const cast3dShadows = qualityPreset !== 'performance'
  const spallMesh = finalizeChunkedAccumulatorNode(
    spallAccs,
    mats.spallConcrete,
    'deterioration-concrete-spall',
    chunkLayout,
    { castShadow: cast3dShadows, receiveShadow: true }
  )
  const cavityMesh = finalizeChunkedAccumulatorNode(
    cavityAccs,
    mats.cavityInterior,
    'deterioration-cavity-core',
    chunkLayout,
    { castShadow: false, receiveShadow: true }
  )
  const crackMesh = finalizeChunkedAccumulatorNode(
    crackAccs,
    mats.fracturedCrack,
    'deterioration-crack-fissures',
    chunkLayout,
    { castShadow: false, receiveShadow: true }
  )
  const rebarMesh = finalizeChunkedAccumulatorNode(
    rebarAccs,
    mats.exposedRebar,
    'deterioration-exposed-rebar',
    chunkLayout,
    { castShadow: false, receiveShadow: true }
  )

  const ceilingSpallMesh = ceilingResult
    ? finalizeChunkedAccumulatorNode(
        ceilingResult.spallAccs,
        mats.ceilingSpallConcrete,
        'deterioration-ceiling-spall',
        chunkLayout,
        { castShadow: false, receiveShadow: true }
      )
    : null
  const ceilingCavityMesh = ceilingResult
    ? finalizeChunkedAccumulatorNode(
        ceilingResult.cavityAccs,
        mats.ceilingCavityInterior,
        'deterioration-ceiling-cavity',
        chunkLayout,
        { castShadow: false, receiveShadow: true }
      )
    : null
  const ceilingCrackMesh = ceilingResult
    ? finalizeChunkedAccumulatorNode(
        ceilingResult.crackAccs,
        mats.fracturedCrack,
        'deterioration-ceiling-cracks',
        chunkLayout,
        { castShadow: false, receiveShadow: true }
      )
    : null
  const ceilingRebarMesh = ceilingResult
    ? finalizeChunkedAccumulatorNode(
        ceilingResult.rebarAccs,
        mats.exposedRebar,
        'deterioration-ceiling-rebar',
        chunkLayout,
        { castShadow: false, receiveShadow: true }
      )
    : null

  const floorSpallMesh = floorResult
    ? finalizeChunkedAccumulatorNode(
        floorResult.spallAccs,
        mats.floorSpallConcrete,
        'deterioration-floor-spall',
        chunkLayout,
        { castShadow: false, receiveShadow: true }
      )
    : null
  const floorCavityMesh = floorResult
    ? finalizeChunkedAccumulatorNode(
        floorResult.cavityAccs,
        mats.floorCavityInterior,
        'deterioration-floor-cavity',
        chunkLayout,
        { castShadow: false, receiveShadow: true }
      )
    : null
  const floorCrackMesh = floorResult
    ? finalizeChunkedAccumulatorNode(
        floorResult.crackAccs,
        mats.floorFracturedCrack,
        'deterioration-floor-cracks',
        chunkLayout,
        { castShadow: false, receiveShadow: true }
      )
    : null

  const meshNames = []
  for (const m of [
    spallMesh,
    cavityMesh,
    crackMesh,
    rebarMesh,
    ceilingSpallMesh,
    ceilingCavityMesh,
    ceilingCrackMesh,
    ceilingRebarMesh,
    floorSpallMesh,
    floorCavityMesh,
    floorCrackMesh,
  ]) {
    if (m) {
      group.add(m)
      meshNames.push(m.name)
    }
  }

  if (group.children.length === 0) {
    return null
  }

  group.userData = {
    totalSites: emittedSiteCount,
    worldSeed,
    profileCounts,
    shapeFamilyCounts,
    scaleTierCounts,
    adjacentClusterPairs,
    rubbleChipCount,
    rebarRodCount,
    ceilingTotalSites: ceilingResult?.totalSites || 0,
    ceilingFamilyCounts: ceilingResult?.familyCounts || {
      [CEILING_DAMAGE_FAMILIES.SOFFIT_SLAB_DELAMINATION]: 0,
      [CEILING_DAMAGE_FAMILIES.BEAM_EDGE_SPALL]: 0,
      [CEILING_DAMAGE_FAMILIES.RIB_SHEAR_FRACTURE]: 0,
      [CEILING_DAMAGE_FAMILIES.CEILING_BRANCH_CRACK_NETWORK]: 0,
    },
    ceilingSurfaceCounts: ceilingResult?.surfaceCounts || {
      [CEILING_SURFACE_TYPES.SOFFIT]: 0,
      [CEILING_SURFACE_TYPES.BEAM]: 0,
      [CEILING_SURFACE_TYPES.RIB]: 0,
    },
    ceilingScaleTierCounts: ceilingResult?.scaleTierCounts || {
      [WALL_SCALE_TIERS.SMALL]: 0,
      [WALL_SCALE_TIERS.MEDIUM]: 0,
      [WALL_SCALE_TIERS.LARGE]: 0,
      [WALL_SCALE_TIERS.EXTRA_LARGE]: 0,
    },
    ceilingRebarRodCount: ceilingResult?.rebarRodCount || 0,
    ceilingAggregateNoduleCount: ceilingResult?.aggregateNoduleCount || 0,
    ceilingExclusionBoxCount: ceilingResult?.exclusionBoxCount || 0,
    floorTotalSites: floorResult?.totalSites || 0,
    floorFamilyCounts: floorResult?.familyCounts || {
      [FLOOR_DAMAGE_FAMILIES.SLAB_EXPANSION_JOINT_SPALL]: 0,
      [FLOOR_DAMAGE_FAMILIES.FLOOR_FLAKE_POCKMARK]: 0,
      [FLOOR_DAMAGE_FAMILIES.CORNER_IMPACT_FRACTURE]: 0,
      [FLOOR_DAMAGE_FAMILIES.FLOOR_SETTLEMENT_CRACK]: 0,
    },
    floorScaleTierCounts: floorResult?.scaleTierCounts || {
      [WALL_SCALE_TIERS.SMALL]: 0,
      [WALL_SCALE_TIERS.MEDIUM]: 0,
      [WALL_SCALE_TIERS.LARGE]: 0,
      [WALL_SCALE_TIERS.EXTRA_LARGE]: 0,
    },
    floorJointClusterCount: floorResult?.jointClusterCount || 0,
    floorAggregateNoduleCount: floorResult?.aggregateNoduleCount || 0,
    floorExclusionBoxCount: floorResult?.exclusionBoxCount || 0,
    floorMinReliefY: floorResult?.minReliefY ?? 0,
    floorMaxReliefY: floorResult?.maxReliefY ?? 0,
    meshNames,
  }

  return group
}

// ============================================================================
// Stage 2: Procedural Ceiling Structural Deterioration (Soffits, Beams, Ribs)
// ============================================================================

const MAX_CEILING_SOFFIT_PROTRUSION = 0.032
const MAX_CEILING_BEAM_PROTRUSION = 0.026
const CEILING_MIN_CLEAR_HEIGHT = 3.01

function createPlaneFrame(ox, oy, oz, ux, uy, uz, vx, vy, vz, nx, ny, nz) {
  return { ox, oy, oz, ux, uy, uz, vx, vy, vz, nx, ny, nz }
}

function toPlaneWorld(plane, u, v, d) {
  return [
    plane.ox + plane.ux * u + plane.vx * v + plane.nx * d,
    plane.oy + plane.uy * u + plane.vy * v + plane.ny * d,
    plane.oz + plane.uz * u + plane.vz * v + plane.nz * d,
  ]
}

function computePlaneWorldUv(wPt, plane) {
  if (Math.abs(plane.ny) > 0.55) {
    return [wPt[0] * 0.45, wPt[2] * 0.45]
  }
  if (Math.abs(plane.nz) > 0.55) {
    return [wPt[0] * 0.45, wPt[1] * 0.45]
  }
  return [wPt[2] * 0.45, wPt[1] * 0.45]
}

function sampleCeilingCellTone(r, c, salt = 0) {
  const hashA = ((((r + salt) * 73856093) ^ ((c + salt) * 19349663)) >>> 0) / 4294967295
  const hashB = ((((r + salt) * 83492791) ^ ((c + salt) * 2971215073)) >>> 0) / 4294967295
  const tone = 0.9 + hashA * 0.14
  const chroma = (hashB - 0.5) * 0.04
  return [
    tone + chroma,
    tone + (hashB > 0.6 ? 0.01 : 0),
    tone - chroma * 0.5,
  ]
}

function emitPlanePolygonSurface(
  acc,
  polyUV,
  plane,
  d,
  backD,
  faceTone,
  edgeTone,
  anchorDir = null
) {
  const ccw = ensureCCW2D(polyUV)
  if (ccw.length < 3) return
  const tris = triangulatePolygon2D(ccw)
  if (tris.length === 0) return

  const outDir = { x: plane.nx, y: plane.ny, z: plane.nz }
  for (let i = 0; i < tris.length; i += 1) {
    const [a, b, c] = tris[i]
    const wA = toPlaneWorld(plane, a.t, a.y, d)
    const wB = toPlaneWorld(plane, b.t, b.y, d)
    const wC = toPlaneWorld(plane, c.t, c.y, d)
    addTriangle(
      acc,
      wA[0], wA[1], wA[2],
      wB[0], wB[1], wB[2],
      wC[0], wC[1], wC[2],
      computePlaneWorldUv(wA, plane),
      computePlaneWorldUv(wB, plane),
      computePlaneWorldUv(wC, plane),
      faceTone,
      faceTone,
      faceTone,
      outDir
    )
  }

  if (backD !== null && backD !== d) {
    const cx = ccw.reduce((s, p) => s + p.t, 0) / ccw.length
    const cy = ccw.reduce((s, p) => s + p.y, 0) / ccw.length
    for (let i = 0; i < ccw.length; i += 1) {
      const a = ccw[i]
      const b = ccw[(i + 1) % ccw.length]
      const midU = (a.t + b.t) * 0.5 - cx
      const midV = (a.y + b.y) * 0.5 - cy
      const normHint = anchorDir || {
        x: plane.nx * 0.55 + plane.ux * midU + plane.vx * midV,
        y: plane.ny * 0.55 + plane.uy * midU + plane.vy * midV,
        z: plane.nz * 0.55 + plane.uz * midU + plane.vz * midV,
      }
      const outA = toPlaneWorld(plane, a.t, a.y, d)
      const outB = toPlaneWorld(plane, b.t, b.y, d)
      const backA = toPlaneWorld(plane, a.t, a.y, backD)
      const backB = toPlaneWorld(plane, b.t, b.y, backD)
      addQuad(
        acc,
        backA,
        backB,
        outB,
        outA,
        computePlaneWorldUv(backA, plane),
        computePlaneWorldUv(backB, plane),
        computePlaneWorldUv(outB, plane),
        computePlaneWorldUv(outA, plane),
        edgeTone,
        edgeTone,
        faceTone,
        faceTone,
        normHint
      )
    }
  }
}

function emitPlanePolygonRingBridge(
  acc,
  outerPoly,
  innerPoly,
  plane,
  outerDepths,
  innerDepths,
  outerTone,
  innerTone,
  anchorCenter
) {
  const n = outerPoly.length
  if (n < 3 || innerPoly.length !== n) return
  for (let i = 0; i < n; i += 1) {
    const next = (i + 1) % n
    const oA = outerPoly[i]
    const oB = outerPoly[next]
    const iA = innerPoly[i]
    const iB = innerPoly[next]
    const dOA = Array.isArray(outerDepths) ? outerDepths[i] : outerDepths
    const dOB = Array.isArray(outerDepths) ? outerDepths[next] : outerDepths
    const dIA = Array.isArray(innerDepths) ? innerDepths[i] : innerDepths
    const dIB = Array.isArray(innerDepths) ? innerDepths[next] : innerDepths

    const midU = (oA.t + oB.t) * 0.5 - anchorCenter.t
    const midV = (oA.y + oB.y) * 0.5 - anchorCenter.y
    const bevelSign = dIA < dOA ? -1 : 1
    const normalHint = {
      x: plane.nx * 0.65 + bevelSign * (plane.ux * midU + plane.vx * midV),
      y: plane.ny * 0.65 + bevelSign * (plane.uy * midU + plane.vy * midV),
      z: plane.nz * 0.65 + bevelSign * (plane.uz * midU + plane.vz * midV),
    }

    const wOA = toPlaneWorld(plane, oA.t, oA.y, dOA)
    const wOB = toPlaneWorld(plane, oB.t, oB.y, dOB)
    const wIB = toPlaneWorld(plane, iB.t, iB.y, dIB)
    const wIA = toPlaneWorld(plane, iA.t, iA.y, dIA)
    addQuad(
      acc,
      wOA,
      wOB,
      wIB,
      wIA,
      computePlaneWorldUv(wOA, plane),
      computePlaneWorldUv(wOB, plane),
      computePlaneWorldUv(wIB, plane),
      computePlaneWorldUv(wIA, plane),
      outerTone,
      outerTone,
      innerTone,
      innerTone,
      normalHint
    )
  }
}

function emitPlaneAggregateNodules(
  acc,
  centerU,
  centerV,
  spanU,
  spanV,
  baseDepth,
  maxDepth,
  plane,
  rng,
  count
) {
  const nTone = [0.8, 0.82, 0.86]
  const nBase = [0.54, 0.57, 0.62]
  let emitted = 0
  for (let n = 0; n < count; n += 1) {
    const nu = centerU + (rng() - 0.5) * spanU * 0.68
    const nv = centerV + (rng() - 0.5) * spanV * 0.68
    const nr = 0.017 + rng() * 0.026
    const ang = rng() * Math.PI * 2
    const nDepth = clamp(baseDepth + 0.004 + rng() * 0.006, baseDepth, maxDepth)
    const pL = toPlaneWorld(plane, nu + Math.cos(ang) * nr, nv + Math.sin(ang) * nr, baseDepth - 0.0004)
    const pR = toPlaneWorld(plane, nu + Math.cos(ang + 2.1) * nr, nv + Math.sin(ang + 2.1) * nr, baseDepth - 0.0004)
    const pT = toPlaneWorld(plane, nu + Math.cos(ang + 4.3) * nr, nv + Math.sin(ang + 4.3) * nr, baseDepth - 0.0004)
    const pPeak = toPlaneWorld(plane, nu + (rng() - 0.5) * nr * 0.3, nv + (rng() - 0.5) * nr * 0.3, nDepth)
    const outHintA = {
      x: plane.nx + plane.ux * 0.35,
      y: plane.ny + plane.uy * 0.35,
      z: plane.nz + plane.uz * 0.35,
    }
    const outHintB = {
      x: plane.nx - plane.vx * 0.35,
      y: plane.ny - plane.vy * 0.35,
      z: plane.nz - plane.vz * 0.35,
    }
    const outHintC = {
      x: plane.nx + plane.vx * 0.35,
      y: plane.ny + plane.vy * 0.35,
      z: plane.nz + plane.vz * 0.35,
    }
    addTriangle(acc, pL[0], pL[1], pL[2], pR[0], pR[1], pR[2], pPeak[0], pPeak[1], pPeak[2], [0, 0], [0.2, 0], [0.1, 0.2], nBase, nBase, nTone, outHintA)
    addTriangle(acc, pR[0], pR[1], pR[2], pT[0], pT[1], pT[2], pPeak[0], pPeak[1], pPeak[2], [0.2, 0], [0.1, 0.2], [0.1, 0.1], nBase, nBase, nTone, outHintB)
    addTriangle(acc, pT[0], pT[1], pT[2], pL[0], pL[1], pL[2], pPeak[0], pPeak[1], pPeak[2], [0.1, 0.2], [0, 0], [0.1, 0.1], nBase, nBase, nTone, outHintC)
    emitted += 1
  }
  return emitted
}

function emitPlaneCrackPath(crackAcc, spallAcc, cavityAcc, plane, rng, baseTone, spec) {
  const {
    startU,
    startV,
    angle,
    segments,
    stepLenMin,
    stepLenMax,
    baseHalfW,
    minU,
    maxU,
    minV,
    maxV,
    kinkStrength = 0.95,
    chipProbability = 0.34,
  } = spec

  let curU = clamp(startU, minU, maxU)
  let curV = clamp(startV, minV, maxV)
  let curAng = angle
  const pts = [{ t: curU, y: curV }]

  for (let i = 0; i < segments; i += 1) {
    const isSharpKink = rng() < 0.36
    const delta = isSharpKink
      ? (rng() < 0.5 ? -1 : 1) * (0.48 + rng() * kinkStrength * 0.64)
      : (rng() - 0.5) * 0.54
    curAng += delta
    const step = lerp(stepLenMin, stepLenMax, rng())
    const nextU = clamp(curU + Math.cos(curAng) * step, minU, maxU)
    const nextV = clamp(curV + Math.sin(curAng) * step, minV, maxV)
    if (Math.hypot(nextU - curU, nextV - curV) > 0.014) {
      curU = nextU
      curV = nextV
      pts.push({ t: curU, y: curV })
    }
    if (curU <= minU + 0.01 || curU >= maxU - 0.01 || curV <= minV + 0.01 || curV >= maxV - 0.01) {
      if (rng() < 0.5) break
      curAng += Math.PI * (0.38 + rng() * 0.35)
    }
  }

  if (pts.length < 2) return pts

  const outDir = { x: plane.nx, y: plane.ny, z: plane.nz }
  const crackToneDark = [0.66, 0.7, 0.76]
  const crackToneEdge = [0.92, 0.94, 0.98]
  const lipTone = [baseTone[0] * 0.97, baseTone[1] * 0.97, baseTone[2] * 0.98]
  const microCavityTone = [0.6, 0.63, 0.68]

  const widths = pts.map((_, idx) => {
    const u = idx / (pts.length - 1)
    if (idx === pts.length - 1) return 0.0012
    const rootBoost = idx === 0 ? 0.92 : 1.0
    const decay = Math.pow(1 - u, 0.62)
    const pulse = 0.68 + rng() * 0.65
    return clamp(baseHalfW * rootBoost * decay * pulse, 0.002, 0.026)
  })

  for (let i = 0; i < pts.length - 1; i += 1) {
    const a = pts[i]
    const b = pts[i + 1]
    const du = b.t - a.t
    const dv = b.y - a.y
    const len = Math.hypot(du, dv)
    if (len < 1e-4) continue

    const perpU = -dv / len
    const perpV = du / len
    const wA = widths[i]
    const wB = widths[i + 1]

    const depthCrevice = 0.0052
    const depthEdge = 0.0022

    const aL = toPlaneWorld(plane, a.t - perpU * wA, a.y - perpV * wA, depthEdge)
    const aR = toPlaneWorld(plane, a.t + perpU * wA, a.y + perpV * wA, depthEdge)
    const bL = toPlaneWorld(plane, b.t - perpU * wB, b.y - perpV * wB, depthEdge)
    const bR = toPlaneWorld(plane, b.t + perpU * wB, b.y + perpV * wB, depthEdge)
    const aM = toPlaneWorld(plane, a.t, a.y, depthCrevice)
    const bM = toPlaneWorld(plane, b.t, b.y, depthCrevice)

    addQuad(
      crackAcc,
      aL, aM, bM, bL,
      [0, 0], [0.5, 0], [0.5, 1], [0, 1],
      crackToneEdge, crackToneDark, crackToneDark, crackToneEdge,
      outDir
    )
    addQuad(
      crackAcc,
      aM, aR, bR, bM,
      [0.5, 0], [1, 0], [1, 1], [0.5, 1],
      crackToneDark, crackToneEdge, crackToneEdge, crackToneDark,
      outDir
    )

    if (spallAcc && i > 0 && i < pts.length - 2 && rng() < chipProbability) {
      const side = rng() < 0.5 ? -1 : 1
      const wMax = Math.max(wA, wB)
      const lipU0 = clamp(a.t + perpU * side * wMax * 0.75, minU, maxU)
      const lipV0 = clamp(a.y + perpV * side * wMax * 0.75, minV, maxV)
      const lipU1 = clamp(b.t + perpU * side * wMax * 0.75, minU, maxU)
      const lipV1 = clamp(b.y + perpV * side * wMax * 0.75, minV, maxV)
      const peakOut = 0.03 + rng() * 0.052
      const outerU = clamp((lipU0 + lipU1) * 0.5 + perpU * side * peakOut, minU, maxU)
      const outerV = clamp((lipV0 + lipV1) * 0.5 + perpV * side * peakOut, minV, maxV)
      const ridgeD = 0.0085 + rng() * 0.006

      const pLip0 = toPlaneWorld(plane, lipU0, lipV0, ridgeD)
      const pLip1 = toPlaneWorld(plane, lipU1, lipV1, ridgeD)
      const pOut = toPlaneWorld(plane, outerU, outerV, 0.002)
      addTriangle(
        spallAcc,
        pOut[0], pOut[1], pOut[2],
        pLip1[0], pLip1[1], pLip1[2],
        pLip0[0], pLip0[1], pLip0[2],
        computePlaneWorldUv(pOut, plane),
        computePlaneWorldUv(pLip1, plane),
        computePlaneWorldUv(pLip0, plane),
        lipTone, lipTone, lipTone,
        outDir
      )
      if (rng() < 0.35 && cavityAcc) {
        const pMid = toPlaneWorld(plane, (lipU0 + outerU) * 0.5, (lipV0 + outerV) * 0.5, 0.004)
        addTriangle(
          cavityAcc,
          pLip0[0], pLip0[1], pLip0[2],
          pLip1[0], pLip1[1], pLip1[2],
          pMid[0], pMid[1], pMid[2],
          [0, 0], [0.2, 0], [0.1, 0.2],
          microCavityTone, microCavityTone, microCavityTone,
          outDir
        )
      }
    }
  }

  return pts
}

/**
 * Ceiling Family D: Branching Ceiling Fracture Networks
 * Long meandering soffit crack paths with acute kinks, Y/T forks, tapered hairlines,
 * and optional localized angular spall pockets at high-stress crack junctions.
 */
function emitCeilingBranchCrackNetwork(crackAcc, spallAcc, cavityAcc, plane, rng, baseTone, spec) {
  const { minU, maxU, minV, maxV, scaleMul } = spec
  const spanU = maxU - minU
  const spanV = maxV - minV
  const trunkAnchorU = lerp(minU + spanU * 0.16, maxU - spanU * 0.16, rng())
  const trunkAnchorV = lerp(minV + spanV * 0.16, maxV - spanV * 0.16, rng())
  const trunkAngle =
    rng() < 0.35
      ? (rng() < 0.5 ? 0 : Math.PI) + (rng() - 0.5) * 0.45
      : rng() < 0.7
        ? Math.PI * 0.5 + (rng() - 0.5) * 0.45
        : (rng() - 0.5) * Math.PI * 2

  const trunkPts = emitPlaneCrackPath(crackAcc, spallAcc, cavityAcc, plane, rng, baseTone, {
    startU: trunkAnchorU,
    startV: trunkAnchorV,
    angle: trunkAngle,
    segments: Math.round(lerp(6, 13, clamp((scaleMul - 0.5) * 0.75, 0, 1))),
    stepLenMin: 0.065 * scaleMul,
    stepLenMax: 0.175 * scaleMul,
    baseHalfW: (0.01 + rng() * 0.011) * Math.min(1.3, scaleMul),
    minU,
    maxU,
    minV,
    maxV,
    kinkStrength: 1.05,
    chipProbability: 0.4,
  })

  if (trunkPts.length < 3) return { nodules: 0 }

  let nodules = 0
  const branchCount = 2 + Math.floor(rng() * (scaleMul > 1.05 ? 4 : 3))
  for (let b = 0; b < branchCount; b += 1) {
    const nodeIdx = Math.min(
      trunkPts.length - 2,
      Math.max(1, Math.floor((0.16 + rng() * 0.7) * (trunkPts.length - 1)))
    )
    const origin = trunkPts[nodeIdx]
    const nextPt = trunkPts[nodeIdx + 1]
    const segAngle = Math.atan2(nextPt.y - origin.y, nextPt.t - origin.t)
    const isTJunction = rng() < 0.46
    const sign = rng() < 0.5 ? -1 : 1
    const forkAngle = isTJunction
      ? segAngle + sign * (1.26 + (rng() - 0.5) * 0.45)
      : segAngle + sign * (0.42 + rng() * 0.56)

    const branchPts = emitPlaneCrackPath(crackAcc, spallAcc, cavityAcc, plane, rng, baseTone, {
      startU: origin.t,
      startV: origin.y,
      angle: forkAngle,
      segments: 3 + Math.floor(rng() * 5),
      stepLenMin: 0.05 * scaleMul,
      stepLenMax: 0.13 * scaleMul,
      baseHalfW: 0.0065 + rng() * 0.0065,
      minU,
      maxU,
      minV,
      maxV,
      kinkStrength: 0.88,
      chipProbability: 0.24,
    })

    // Optional localized junction spall pocket where major Y/T crack branches split
    if (b === 0 && rng() < 0.48 && spanU > 0.36 && spanV > 0.34) {
      const pSizeU = clamp(0.08 + rng() * 0.075, 0.07, spanU * 0.28)
      const pSizeV = clamp(0.07 + rng() * 0.07, 0.06, spanV * 0.28)
      const rawJunc = buildAngularBreakoutPolygon(rng, origin.t, origin.y, pSizeU, pSizeV, rng() * Math.PI, {
        mode: 'notched_slab',
      })
      const juncPoly = fitPolygonInBounds(rawJunc, minU, maxU, minV, maxV)
      if (juncPoly.length >= 4) {
        const { inner: juncCore } = buildEccentricContainedPolygon(juncPoly, rng, 0.45, 0.45, 0.38, 0.66)
        const coreValid = ensureCCW2D(juncCore)
        const juncRimTone = [baseTone[0] * 1.02, baseTone[1] * 1.02, baseTone[2] * 1.0]
        const juncBedTone = [baseTone[0] * 0.72, baseTone[1] * 0.74, baseTone[2] * 0.78]
        const coreTone = [0.64, 0.67, 0.72]
        if (coreValid.length === juncPoly.length) {
          emitPlanePolygonRingBridge(
            spallAcc,
            juncPoly,
            coreValid,
            plane,
            juncPoly.map(() => 0.002),
            coreValid.map(() => 0.014 + rng() * 0.005),
            juncBedTone,
            juncRimTone,
            { t: origin.t, y: origin.y }
          )
          emitPlanePolygonSurface(cavityAcc, coreValid, plane, 0.0045, null, coreTone, juncBedTone)
          nodules += emitPlaneAggregateNodules(
            cavityAcc,
            origin.t,
            origin.y,
            pSizeU,
            pSizeV,
            0.0048,
            0.011,
            plane,
            rng,
            1
          )
        }
      }
    }

    if (branchPts.length >= 3 && rng() < 0.58) {
      const subNode = branchPts[1 + Math.floor(rng() * (branchPts.length - 2))]
      emitPlaneCrackPath(crackAcc, spallAcc, null, plane, rng, baseTone, {
        startU: subNode.t,
        startV: subNode.y,
        angle: forkAngle + (rng() < 0.5 ? 0.65 : -0.65),
        segments: 2 + Math.floor(rng() * 3),
        stepLenMin: 0.042,
        stepLenMax: 0.09,
        baseHalfW: 0.004 + rng() * 0.0028,
        minU,
        maxU,
        minV,
        maxV,
        kinkStrength: 0.65,
        chipProbability: 0,
      })
    }
  }

  return { nodules }
}

/**
 * Ceiling Family A: Irregular Soffit Slab Delamination
 * Medium to large asymmetric angular concrete peel regions on flat ceiling soffits (`y = 3.60`),
 * with jagged contours, varied aspect ratios, stepped multi-depth recessed layers, eccentric
 * darkened cavity cores, coarse aggregate detail, and occasional sagging peel flakes or rebar.
 */
function emitSoffitSlabDelamination(
  spallAcc,
  cavityAcc,
  crackAcc,
  rebarAcc,
  plane,
  rng,
  baseTone,
  spec
) {
  const { centerU, centerV, halfU, halfV, tiltAngle, minU, maxU, minV, maxV, includeRebar } = spec
  const rawOuter = buildAngularBreakoutPolygon(rng, centerU, centerV, halfU, halfV, tiltAngle, {
    mode: rng() < 0.58 ? 'notched_slab' : 'sheared_poly',
  })
  const outerPoly = fitPolygonInBounds(rawOuter, minU, maxU, minV, maxV)
  if (outerPoly.length < 4) return { nodules: 0, rods: 0 }

  const outerBedTone = [baseTone[0] * 0.78, baseTone[1] * 0.8, baseTone[2] * 0.84]
  const outerRimTone = [baseTone[0] * 1.04, baseTone[1] * 1.03, baseTone[2] * 1.01]
  const midStepTone = [baseTone[0] * 0.64, baseTone[1] * 0.66, baseTone[2] * 0.71]
  const coreTone = [0.64, 0.67, 0.72]

  const focalU = rng() < 0.5 ? 0.24 + rng() * 0.16 : 0.6 + rng() * 0.16
  const focalV = rng() < 0.5 ? 0.25 + rng() * 0.16 : 0.58 + rng() * 0.16
  const { anchor: anchorMid, inner: shelfOuter } = buildEccentricContainedPolygon(
    outerPoly,
    rng,
    focalU,
    focalV,
    0.58,
    0.84
  )
  const { anchor: anchorCore, inner: corePoly } = buildEccentricContainedPolygon(
    shelfOuter,
    rng,
    clamp(focalU + (rng() - 0.5) * 0.2, 0.24, 0.76),
    clamp(focalV + (rng() - 0.5) * 0.2, 0.24, 0.76),
    0.34,
    0.68
  )

  const shelfValid = ensureCCW2D(shelfOuter)
  const coreValid = ensureCCW2D(corePoly)
  let nodules = 0
  let rods = 0

  const dLipOuter = outerPoly.map(() => 0.0022)
  const dRidge = shelfOuter.map(() =>
    clamp(0.014 + rng() * 0.012, 0.011, MAX_CEILING_SOFFIT_PROTRUSION * 0.82)
  )
  const dCoreEdge = corePoly.map(() => 0.0055 + rng() * 0.002)
  const dCoreFloor = 0.0042

  if (shelfValid.length === outerPoly.length && coreValid.length === shelfOuter.length) {
    emitPlanePolygonRingBridge(
      spallAcc,
      outerPoly,
      shelfValid,
      plane,
      dLipOuter,
      dRidge,
      outerBedTone,
      outerRimTone,
      anchorMid
    )
    emitPlanePolygonRingBridge(
      spallAcc,
      shelfValid,
      coreValid,
      plane,
      dRidge,
      dCoreEdge,
      outerRimTone,
      midStepTone,
      anchorCore
    )

    // Partial asymmetric intermediate ledge along one quadrant
    if (rng() < 0.72 && coreValid.length >= 5) {
      const startIdx = Math.floor(rng() * coreValid.length)
      const spanNodes = Math.min(3, Math.floor(coreValid.length * 0.5))
      for (let k = 0; k < spanNodes; k += 1) {
        const i0 = (startIdx + k) % coreValid.length
        const i1 = (i0 + 1) % coreValid.length
        const o0 = shelfValid[i0]
        const o1 = shelfValid[i1]
        const c0 = coreValid[i0]
        const c1 = coreValid[i1]
        const mid0 = { t: lerp(o0.t, c0.t, 0.56), y: lerp(o0.y, c0.y, 0.56) }
        const mid1 = { t: lerp(o1.t, c1.t, 0.56), y: lerp(o1.y, c1.y, 0.56) }
        const dMidLedge = clamp(dCoreEdge[i0] + 0.005 + rng() * 0.003, 0.009, dRidge[i0] - 0.002)
        const pM0 = toPlaneWorld(plane, mid0.t, mid0.y, dMidLedge)
        const pM1 = toPlaneWorld(plane, mid1.t, mid1.y, dMidLedge)
        const pC1 = toPlaneWorld(plane, c1.t, c1.y, dCoreEdge[i1])
        const pC0 = toPlaneWorld(plane, c0.t, c0.y, dCoreEdge[i0])
        addQuad(
          spallAcc,
          pM0, pM1, pC1, pC0,
          computePlaneWorldUv(pM0, plane),
          computePlaneWorldUv(pM1, plane),
          computePlaneWorldUv(pC1, plane),
          computePlaneWorldUv(pC0, plane),
          midStepTone, midStepTone, coreTone, coreTone,
          { x: plane.nx, y: plane.ny, z: plane.nz }
        )
      }
    }

    emitPlanePolygonSurface(
      cavityAcc,
      coreValid,
      plane,
      dCoreFloor,
      null,
      coreTone,
      midStepTone
    )

    const coreBb = getPolygonBounds2D(coreValid)
    const coreW = Math.max(0.08, coreBb.maxT - coreBb.minT)
    const coreH = Math.max(0.08, coreBb.maxY - coreBb.minY)
    const coreCu = (coreBb.minT + coreBb.maxT) * 0.5
    const coreCv = (coreBb.minY + coreBb.maxY) * 0.5
    nodules += emitPlaneAggregateNodules(
      cavityAcc,
      coreCu,
      coreCv,
      coreW,
      coreH,
      dCoreFloor + 0.0005,
      dCoreFloor + 0.009,
      plane,
      rng,
      2 + Math.floor(rng() * 3)
    )

    // Occasional exposed overhead soffit mesh rebar nested inside deep ceiling breaks
    if (includeRebar && rebarAcc && coreW > 0.18 && coreH > 0.16) {
      const alongU = coreW >= coreH ? rng() < 0.7 : rng() < 0.3
      const rodCount = 2 + (rng() < 0.35 ? 1 : 0)
      const rodRad = 0.009
      const anchorD = dCoreFloor + 0.002
      const bowMax = clamp(Math.max(...dRidge) * 0.9, 0.012, MAX_CEILING_SOFFIT_PROTRUSION * 0.8)
      for (let b = 0; b < rodCount; b += 1) {
        const frac = rodCount === 1 ? 0 : (b / (rodCount - 1) - 0.5) * 0.72
        const bendOut = clamp(0.011 + rng() * 0.008, 0.01, bowMax)
        if (alongU) {
          const vBar = clamp(coreCv + frac * coreH * 0.58, minV + 0.04, maxV - 0.04)
          const uL = clamp(coreCu - coreW * 0.42, minU + 0.03, maxU - 0.03)
          const uR = clamp(coreCu + coreW * 0.42, minU + 0.03, maxU - 0.03)
          if (uR - uL > 0.12) {
            const uMid = lerp(uL, uR, 0.36 + rng() * 0.28)
            emitRebarSegment(
              rebarAcc,
              toPlaneWorld(plane, uL, vBar, anchorD),
              toPlaneWorld(plane, uMid, clamp(vBar + (rng() - 0.5) * 0.025, minV + 0.03, maxV - 0.03), bendOut),
              rodRad,
              5
            )
            emitRebarSegment(
              rebarAcc,
              toPlaneWorld(plane, uMid, clamp(vBar + (rng() - 0.5) * 0.025, minV + 0.03, maxV - 0.03), bendOut),
              toPlaneWorld(plane, uR, vBar, anchorD),
              rodRad,
              5
            )
            rods += 1
          }
        } else {
          const uBar = clamp(coreCu + frac * coreW * 0.58, minU + 0.04, maxU - 0.04)
          const vB = clamp(coreCv - coreH * 0.42, minV + 0.03, maxV - 0.03)
          const vT = clamp(coreCv + coreH * 0.42, minV + 0.03, maxV - 0.03)
          if (vT - vB > 0.12) {
            const vMid = lerp(vB, vT, 0.36 + rng() * 0.28)
            emitRebarSegment(
              rebarAcc,
              toPlaneWorld(plane, uBar, vB, anchorD),
              toPlaneWorld(plane, clamp(uBar + (rng() - 0.5) * 0.025, minU + 0.03, maxU - 0.03), vMid, bendOut),
              rodRad,
              5
            )
            emitRebarSegment(
              rebarAcc,
              toPlaneWorld(plane, clamp(uBar + (rng() - 0.5) * 0.025, minU + 0.03, maxU - 0.03), vMid, bendOut),
              toPlaneWorld(plane, uBar, vT, anchorD),
              rodRad,
              5
            )
            rods += 1
          }
        }
      }
    }
  } else {
    const dSingle = 0.014 + rng() * 0.008
    emitPlanePolygonSurface(spallAcc, outerPoly, plane, dSingle, 0.002, outerBedTone, outerRimTone)
  }

  // Occasional physically hinged partially delaminating concrete peel flake
  if (rng() < 0.34 && outerPoly.length >= 5) {
    const edgeIdx = Math.floor(rng() * outerPoly.length)
    const hA = outerPoly[edgeIdx]
    const hB = outerPoly[(edgeIdx + 1) % outerPoly.length]
    const midU = (hA.t + hB.t) * 0.5
    const midV = (hA.y + hB.y) * 0.5
    const flapU = clamp(lerp(midU, anchorMid.t, 0.36 + rng() * 0.2), minU, maxU)
    const flapV = clamp(lerp(midV, anchorMid.y, 0.36 + rng() * 0.2), minV, maxV)
    const flapBaseD = 0.015
    const flapTipD = clamp(flapBaseD + 0.011 + rng() * 0.008, 0.02, MAX_CEILING_SOFFIT_PROTRUSION)

    const pH0 = toPlaneWorld(plane, hA.t, hA.y, flapBaseD)
    const pH1 = toPlaneWorld(plane, hB.t, hB.y, flapBaseD)
    const pTip = toPlaneWorld(plane, flapU, flapV, flapTipD)
    const pTipBack = toPlaneWorld(plane, flapU, flapV, flapBaseD + 0.001)
    const outDir = { x: plane.nx, y: plane.ny, z: plane.nz }
    addTriangle(
      spallAcc,
      pH0[0], pH0[1], pH0[2],
      pH1[0], pH1[1], pH1[2],
      pTip[0], pTip[1], pTip[2],
      computePlaneWorldUv(pH0, plane),
      computePlaneWorldUv(pH1, plane),
      computePlaneWorldUv(pTip, plane),
      outerRimTone, outerRimTone, outerRimTone,
      outDir
    )
    addTriangle(
      cavityAcc,
      pH1[0], pH1[1], pH1[2],
      pTipBack[0], pTipBack[1], pTipBack[2],
      pTip[0], pTip[1], pTip[2],
      [0, 0], [0.2, 0], [0.1, 0.2],
      coreTone, coreTone, midStepTone,
      null
    )
  }

  // Radiating tension cracks from 1-2 angular outer break corners
  const crackBranches = rng() < 0.55 ? 2 : 1
  for (let c = 0; c < crackBranches; c += 1) {
    const corner = outerPoly[Math.floor(rng() * outerPoly.length)]
    const dirAng = Math.atan2(corner.y - centerV, corner.t - centerU) + (rng() - 0.5) * 0.55
    emitPlaneCrackPath(crackAcc, spallAcc, null, plane, rng, baseTone, {
      startU: corner.t,
      startV: corner.y,
      angle: dirAng,
      segments: 3 + Math.floor(rng() * 3),
      stepLenMin: 0.06,
      stepLenMax: 0.135,
      baseHalfW: 0.009 + rng() * 0.005,
      minU,
      maxU,
      minV,
      maxV,
      kinkStrength: 0.8,
      chipProbability: 0.26,
    })
  }

  return { nodules, rods }
}

/**
 * Helper to resolve local axis vectors `(origin, uAxis, vAxis)` for an axis-aligned
 * ceiling structural girder or rib (`alongAxis === 'x'` or `'z'`), keeping vertices
 * in world-space exact bounds.
 */
function buildBeamBasis(beamSpec) {
  const isX = beamSpec.alongAxis === 'x'
  const uDir = isX ? { x: 1, y: 0, z: 0 } : { x: 0, y: 0, z: 1 }
  const latDir = isX ? { x: 0, y: 0, z: 1 } : { x: 1, y: 0, z: 0 }
  const halfW = isX ? beamSpec.sz * 0.5 : beamSpec.sx * 0.5
  const bottomY = beamSpec.minY
  const topY = beamSpec.maxY
  const centerAlong = isX ? beamSpec.cx : beamSpec.cz
  const halfAlong = (isX ? beamSpec.sx : beamSpec.sz) * 0.5
  const centerLat = isX ? beamSpec.cz : beamSpec.cx

  const toPoint = (alongOffset, latOffset, yVal) => [
    beamSpec.cx + uDir.x * alongOffset + latDir.x * latOffset,
    yVal,
    beamSpec.cz + uDir.z * alongOffset + latDir.z * latOffset,
  ]

  return {
    cx: beamSpec.cx,
    cz: beamSpec.cz,
    isX,
    uDir,
    latDir,
    halfW,
    bottomY,
    topY,
    centerAlong,
    halfAlong,
    centerLat,
    toPoint,
  }
}

/**
 * Ceiling Family B: Precast Beam Edge & Arris Spalling
 * Generates realistic stepped corner arris breakouts wrapping smoothly across BOTH
 * girder underside (`y = beamBottomY`) and lateral girder cheek (`side = ±beamHalfW`),
 * plus elongated beam soffit delamination pockets, coarse aggregate, diagonal cheek
 * shear cracks, and occasional exposed stirrup legs or longitudinal tension rebar.
 */
function emitBeamEdgeSpall(
  spallAcc,
  cavityAcc,
  crackAcc,
  rebarAcc,
  beamSpec,
  rng,
  baseTone,
  spec
) {
  const {
    alongStart,
    alongEnd,
    sideSign,
    inwardReach,
    upReach,
    mode,
    includeRebar,
  } = spec

  const basis = buildBeamBasis(beamSpec)
  const spallLen = alongEnd - alongStart
  if (spallLen < 0.24) return { nodules: 0, rods: 0 }

  const rimTone = [baseTone[0] * 1.05, baseTone[1] * 1.04, baseTone[2] * 1.01]
  const stepTone = [baseTone[0] * 0.72, baseTone[1] * 0.74, baseTone[2] * 0.78]
  const coreTone = [0.62, 0.65, 0.71]
  let nodules = 0
  let rods = 0

  if (mode === 'soffit_breakout') {
    // Underside plane of the primary girder (`y = bottomY`, outward normal `-Y`)
    const plane = createPlaneFrame(
      basis.isX ? basis.cx : basis.cx,
      basis.bottomY,
      basis.isX ? basis.cz : basis.cz,
      basis.uDir.x, basis.uDir.y, basis.uDir.z,
      -basis.latDir.x, 0, -basis.latDir.z,
      0, -1, 0
    )
    const midU = (alongStart + alongEnd) * 0.5
    const halfU = spallLen * 0.48
    const halfV = clamp(inwardReach * 0.5, 0.14, basis.halfW * 0.84)
    const vCenter = (rng() - 0.5) * (basis.halfW - halfV) * 0.75
    const rawOuter = buildAngularBreakoutPolygon(rng, midU, vCenter, halfU, halfV, (rng() - 0.5) * 0.32, {
      mode: 'notched_slab',
    })
    const outerPoly = fitPolygonInBounds(
      rawOuter,
      alongStart,
      alongEnd,
      -basis.halfW + 0.03,
      basis.halfW - 0.03
    )
    if (outerPoly.length < 4) return { nodules: 0, rods: 0 }

    const { anchor, inner: innerPoly } = buildEccentricContainedPolygon(
      outerPoly,
      rng,
      0.32 + rng() * 0.36,
      0.35 + rng() * 0.3,
      0.42,
      0.72
    )
    const innerValid = ensureCCW2D(innerPoly)
    const dRidge = outerPoly.map(() => clamp(0.013 + rng() * 0.009, 0.011, MAX_CEILING_BEAM_PROTRUSION * 0.84))
    const dCore = 0.004

    if (innerValid.length === outerPoly.length) {
      emitPlanePolygonRingBridge(
        spallAcc,
        outerPoly,
        innerValid,
        plane,
        outerPoly.map(() => 0.002),
        dRidge,
        stepTone,
        rimTone,
        anchor
      )
      emitPlanePolygonRingBridge(
        spallAcc,
        innerValid,
        innerValid.map((p) => ({ t: lerp(anchor.t, p.t, 0.72), y: lerp(anchor.y, p.y, 0.72) })),
        plane,
        dRidge,
        innerValid.map(() => dCore),
        rimTone,
        stepTone,
        anchor
      )
      const deepCore = ensureCCW2D(
        innerValid.map((p) => ({ t: lerp(anchor.t, p.t, 0.72), y: lerp(anchor.y, p.y, 0.72) }))
      )
      if (deepCore.length >= 3) {
        emitPlanePolygonSurface(cavityAcc, deepCore, plane, dCore, null, coreTone, stepTone)
        const cBb = getPolygonBounds2D(deepCore)
        nodules += emitPlaneAggregateNodules(
          cavityAcc,
          (cBb.minT + cBb.maxT) * 0.5,
          (cBb.minY + cBb.maxY) * 0.5,
          Math.max(0.08, cBb.maxT - cBb.minT),
          Math.max(0.06, cBb.maxY - cBb.minY),
          dCore + 0.0005,
          dCore + 0.008,
          plane,
          rng,
          2
        )
        if (includeRebar && rebarAcc && cBb.maxT - cBb.minT > 0.24) {
          const barV = clamp((cBb.minY + cBb.maxY) * 0.5 + (rng() - 0.5) * 0.05, -basis.halfW + 0.08, basis.halfW - 0.08)
          const u0 = cBb.minT + 0.03
          const u1 = cBb.maxT - 0.03
          const uM = lerp(u0, u1, 0.35 + rng() * 0.3)
          const sagD = dCore + 0.014
          emitRebarSegment(rebarAcc, toPlaneWorld(plane, u0, barV, dCore + 0.002), toPlaneWorld(plane, uM, barV, sagD), 0.0085, 5)
          emitRebarSegment(rebarAcc, toPlaneWorld(plane, uM, barV, sagD), toPlaneWorld(plane, u1, barV, dCore + 0.002), 0.0085, 5)
          rods += 1
        }
      }
    } else {
      emitPlanePolygonSurface(spallAcc, outerPoly, plane, 0.014, 0.002, stepTone, rimTone)
    }

    // Longitudinal crack running from underside pocket
    const corner = outerPoly[Math.floor(rng() * outerPoly.length)]
    emitPlaneCrackPath(crackAcc, spallAcc, null, plane, rng, baseTone, {
      startU: corner.t,
      startV: corner.y,
      angle: rng() < 0.5 ? (rng() - 0.5) * 0.45 : Math.PI + (rng() - 0.5) * 0.45,
      segments: 3 + Math.floor(rng() * 3),
      stepLenMin: 0.06,
      stepLenMax: 0.13,
      baseHalfW: 0.008 + rng() * 0.004,
      minU: alongStart - 0.35,
      maxU: alongEnd + 0.35,
      minV: -basis.halfW + 0.03,
      maxV: basis.halfW - 0.03,
      kinkStrength: 0.78,
      chipProbability: 0.25,
    })

    return { nodules, rods }
  }

  // Arris Corner Wrap Spall (`mode === 'arris_wrap'`):
  // Spans along beam lower arris edge `[alongStart, alongEnd]` on lateral side `sideSign` (`±beamHalfW`),
  // connecting jagged underside fracture shelf (`y = bottomY - d`) to vertical side cheek breakout (`lat = sideSign * (halfW + d)`).
  const segCount = 5 + Math.floor(rng() * 3) // 5..7 jagged stations along arris
  const latOutHint = {
    x: basis.latDir.x * sideSign,
    y: 0,
    z: basis.latDir.z * sideSign,
  }
  const botOutHint = { x: 0, y: -1, z: 0 }
  const cornerBevelHint = {
    x: basis.latDir.x * sideSign * 0.7,
    y: -0.7,
    z: basis.latDir.z * sideSign * 0.7,
  }

  const stations = []
  for (let s = 0; s <= segCount; s += 1) {
    const frac = s / segCount
    const u = lerp(alongStart, alongEnd, frac)
    const endTaper = s === 0 || s === segCount ? 0.06 : Math.sin(frac * Math.PI) * (0.65 + rng() * 0.55)
    const botReach = clamp(inwardReach * endTaper * (0.72 + rng() * 0.52), 0.035, basis.halfW * 1.15)
    const sideReach = clamp(upReach * endTaper * (0.72 + rng() * 0.55), 0.035, (basis.topY - basis.bottomY) * 0.76)
    const rimD = s === 0 || s === segCount
      ? 0.0022
      : clamp(0.012 + rng() * 0.009, 0.01, MAX_CEILING_BEAM_PROTRUSION * 0.85)
    const coreScale = s === 0 || s === segCount ? 0.0 : clamp(0.45 + rng() * 0.24, 0.32, 0.74)

    const isEnd = s === 0 || s === segCount
    stations.push({
      u,
      botInwardLat: sideSign * (basis.halfW - botReach),
      botRimLat: sideSign * (basis.halfW - botReach * 0.28),
      sideTopY: clamp(basis.bottomY + sideReach, basis.bottomY + 0.025, basis.topY - 0.05),
      sideMidY: clamp(basis.bottomY + sideReach * 0.3, basis.bottomY + 0.01, basis.topY - 0.07),
      rimD,
      coreBotLat: sideSign * (basis.halfW - botReach * coreScale),
      coreSideTopY: clamp(basis.bottomY + sideReach * coreScale, basis.bottomY + 0.015, basis.topY - 0.08),
      coreD: isEnd ? 0.0022 : 0.0042,
    })
  }

  // Build connected faceted terraced geometry wrapping cleanly around bottom arris edge
  for (let i = 0; i < stations.length - 1; i += 1) {
    const a = stations[i]
    const b = stations[i + 1]

    // 1) Underside outer anchor -> jagged fractured rim ridge
    const uAnchorA = basis.toPoint(a.u, a.botInwardLat, basis.bottomY - 0.002)
    const uAnchorB = basis.toPoint(b.u, b.botInwardLat, basis.bottomY - 0.002)
    const uRidgeA = basis.toPoint(a.u, a.botRimLat, basis.bottomY - a.rimD)
    const uRidgeB = basis.toPoint(b.u, b.botRimLat, basis.bottomY - b.rimD)
    addQuad(
      spallAcc,
      uAnchorA, uAnchorB, uRidgeB, uRidgeA,
      computePlaneWorldUv(uAnchorA, { ny: -1, nz: 0 }),
      computePlaneWorldUv(uAnchorB, { ny: -1, nz: 0 }),
      computePlaneWorldUv(uRidgeB, { ny: -1, nz: 0 }),
      computePlaneWorldUv(uRidgeA, { ny: -1, nz: 0 }),
      stepTone, stepTone, rimTone, rimTone,
      botOutHint
    )

    // 2) Underside fractured rim -> inner darkened aggregate core floor
    const uCoreA = basis.toPoint(a.u, a.coreBotLat, basis.bottomY - a.coreD)
    const uCoreB = basis.toPoint(b.u, b.coreBotLat, basis.bottomY - b.coreD)
    const uEdgeA = basis.toPoint(a.u, sideSign * (basis.halfW + 0.001), basis.bottomY - a.coreD)
    const uEdgeB = basis.toPoint(b.u, sideSign * (basis.halfW + 0.001), basis.bottomY - b.coreD)
    addQuad(
      spallAcc,
      uRidgeA, uRidgeB, uCoreB, uCoreA,
      computePlaneWorldUv(uRidgeA, { ny: -1, nz: 0 }),
      computePlaneWorldUv(uRidgeB, { ny: -1, nz: 0 }),
      computePlaneWorldUv(uCoreB, { ny: -1, nz: 0 }),
      computePlaneWorldUv(uCoreA, { ny: -1, nz: 0 }),
      rimTone, rimTone, stepTone, stepTone,
      botOutHint
    )
    addQuad(
      cavityAcc,
      uCoreA, uCoreB, uEdgeB, uEdgeA,
      [0, 0], [0.3, 0], [0.3, 0.3], [0, 0.3],
      coreTone, coreTone, coreTone, coreTone,
      botOutHint
    )

    // 3) Beveled corner arris cavity strip wrapping across the 90-degree beam edge
    const cSideA = basis.toPoint(a.u, sideSign * (basis.halfW + a.coreD), basis.bottomY - 0.001)
    const cSideB = basis.toPoint(b.u, sideSign * (basis.halfW + b.coreD), basis.bottomY - 0.001)
    addQuad(
      cavityAcc,
      uEdgeA, uEdgeB, cSideB, cSideA,
      [0, 0], [0.3, 0], [0.3, 0.3], [0, 0.3],
      coreTone, coreTone, coreTone, coreTone,
      cornerBevelHint
    )

    // 4) Vertical cheek outer anchor -> fractured side rim -> recessed dark core
    const sAnchorA = basis.toPoint(a.u, sideSign * (basis.halfW + 0.002), a.sideTopY)
    const sAnchorB = basis.toPoint(b.u, sideSign * (basis.halfW + 0.002), b.sideTopY)
    const sRidgeA = basis.toPoint(a.u, sideSign * (basis.halfW + a.rimD), a.sideMidY)
    const sRidgeB = basis.toPoint(b.u, sideSign * (basis.halfW + b.rimD), b.sideMidY)
    const sCoreA = basis.toPoint(a.u, sideSign * (basis.halfW + a.coreD), a.coreSideTopY)
    const sCoreB = basis.toPoint(b.u, sideSign * (basis.halfW + b.coreD), b.coreSideTopY)
    const sidePlaneHint = { ny: 0, nz: basis.isX ? 1 : 0 }
    addQuad(
      spallAcc,
      sAnchorA, sAnchorB, sRidgeB, sRidgeA,
      computePlaneWorldUv(sAnchorA, sidePlaneHint),
      computePlaneWorldUv(sAnchorB, sidePlaneHint),
      computePlaneWorldUv(sRidgeB, sidePlaneHint),
      computePlaneWorldUv(sRidgeA, sidePlaneHint),
      stepTone, stepTone, rimTone, rimTone,
      latOutHint
    )
    addQuad(
      spallAcc,
      sRidgeA, sRidgeB, sCoreB, sCoreA,
      computePlaneWorldUv(sRidgeA, sidePlaneHint),
      computePlaneWorldUv(sRidgeB, sidePlaneHint),
      computePlaneWorldUv(sCoreB, sidePlaneHint),
      computePlaneWorldUv(sCoreA, sidePlaneHint),
      rimTone, rimTone, stepTone, stepTone,
      latOutHint
    )
    addQuad(
      cavityAcc,
      sCoreA, sCoreB, cSideB, cSideA,
      [0, 0], [0.3, 0], [0.3, 0.3], [0, 0.3],
      coreTone, coreTone, coreTone, coreTone,
      latOutHint
    )
  }

  // Coarse aggregate pebbles nestled inside arris cavity
  const cheekPlane = createPlaneFrame(
    basis.cx + basis.latDir.x * sideSign * basis.halfW,
    basis.bottomY,
    basis.cz + basis.latDir.z * sideSign * basis.halfW,
    basis.uDir.x, basis.uDir.y, basis.uDir.z,
    0, 1, 0,
    basis.latDir.x * sideSign, 0, basis.latDir.z * sideSign
  )
  const midU = (alongStart + alongEnd) * 0.5
  nodules += emitPlaneAggregateNodules(
    cavityAcc,
    midU,
    upReach * 0.28,
    spallLen * 0.55,
    upReach * 0.35,
    0.0045,
    0.011,
    cheekPlane,
    rng,
    2 + Math.floor(rng() * 2)
  )

  // Occasional exposed steel stirrup U-leg & corner tension rebar inside deep arris break
  if (includeRebar && rebarAcc && spallLen >= 0.44) {
    const cornerRodD = 0.0115
    const u0 = alongStart + spallLen * 0.16
    const u1 = alongEnd - spallLen * 0.16
    const uMid = lerp(u0, u1, 0.4 + rng() * 0.2)
    const pCorner0 = basis.toPoint(u0, sideSign * (basis.halfW - 0.03), basis.bottomY - 0.006)
    const pCornerMid = basis.toPoint(uMid, sideSign * (basis.halfW + cornerRodD * 0.65), basis.bottomY - cornerRodD)
    const pCorner1 = basis.toPoint(u1, sideSign * (basis.halfW - 0.03), basis.bottomY - 0.006)
    emitRebarSegment(rebarAcc, pCorner0, pCornerMid, 0.0085, 5)
    emitRebarSegment(rebarAcc, pCornerMid, pCorner1, 0.0085, 5)
    rods += 1

    // Vertical exposed stirrup leg hooking up the side cheek
    const uStir = lerp(alongStart + spallLen * 0.25, alongEnd - spallLen * 0.25, rng())
    const pStir0 = basis.toPoint(uStir, sideSign * (basis.halfW + 0.008), basis.bottomY - 0.008)
    const pStir1 = basis.toPoint(uStir, sideSign * (basis.halfW + 0.009), basis.bottomY + Math.min(upReach * 0.62, 0.18))
    emitRebarSegment(rebarAcc, pStir0, pStir1, 0.007, 5)
    rods += 1
  }

  // Diagonal shear cracks rising up the beam cheek & crossing the beam soffit from arris ends
  const cheekCrackCount = 1 + (rng() < 0.65 ? 1 : 0)
  for (let c = 0; c < cheekCrackCount; c += 1) {
    const startU = c === 0 ? lerp(alongStart, alongEnd, 0.28 + rng() * 0.44) : alongStart + spallLen * 0.85
    const startV = upReach * (0.28 + rng() * 0.22)
    emitPlaneCrackPath(crackAcc, spallAcc, null, cheekPlane, rng, baseTone, {
      startU,
      startV,
      angle: Math.PI * 0.5 + (rng() - 0.5) * 0.95,
      segments: 3 + Math.floor(rng() * 3),
      stepLenMin: 0.045,
      stepLenMax: 0.1,
      baseHalfW: 0.0075 + rng() * 0.004,
      minU: alongStart - 0.28,
      maxU: alongEnd + 0.28,
      minV: 0.02,
      maxV: basis.topY - basis.bottomY - 0.05,
      kinkStrength: 0.85,
      chipProbability: 0.22,
    })
  }

  return { nodules, rods }
}

/**
 * Ceiling Family C: Transverse Rib Shear Fractures
 * Diagonal & branching shear cracks across transverse coffer rib undersides (`y = 3.38`)
 * and vertical cheeks, paired with asymmetric chipped concrete loss along rib corners.
 */
function emitRibShearFracture(
  spallAcc,
  cavityAcc,
  crackAcc,
  ribSpec,
  rng,
  baseTone,
  spec
) {
  const { alongStart, alongEnd, sideSign, diagTilt } = spec
  const basis = buildBeamBasis(ribSpec)
  const span = alongEnd - alongStart
  if (span < 0.22) return { nodules: 0 }

  const rimTone = [baseTone[0] * 1.04, baseTone[1] * 1.03, baseTone[2] * 1.0]
  const stepTone = [baseTone[0] * 0.72, baseTone[1] * 0.74, baseTone[2] * 0.78]
  const coreTone = [0.62, 0.65, 0.71]
  let nodules = 0

  // 1) Asymmetric diagonal shear breakout hugging one rib arris edge & sloping across rib underside
  const midU = (alongStart + alongEnd) * 0.5
  const shearLen = clamp(span * (0.48 + rng() * 0.28), 0.24, span * 0.82)
  const sA = midU - shearLen * 0.5
  const sB = midU + shearLen * 0.5

  const botPlane = createPlaneFrame(
    basis.cx,
    basis.bottomY,
    basis.cz,
    1, 0, 0,
    0, 0, -1,
    0, -1, 0
  )
  const ribLatAnchor = sideSign * (basis.halfW - 0.02)
  const shearWidth = clamp(0.16 + rng() * 0.16, 0.14, basis.halfW * 1.48)
  const rawWedge = buildCornerShearWedgePolygon(
    rng,
    rng() < 0.5 ? sA : sB,
    ribLatAnchor,
    rng() < 0.5 ? 1 : -1,
    -sideSign,
    shearLen,
    shearWidth,
    rng() < 0.5 ? 'diagonal_wedge' : 'l_step'
  )
  const wedgePoly = fitPolygonInBounds(rawWedge, sA - 0.04, sB + 0.04, -basis.halfW + 0.02, basis.halfW - 0.02)
  if (wedgePoly.length >= 4) {
    const { anchor, inner: innerWedge } = buildEccentricContainedPolygon(
      wedgePoly,
      rng,
      0.35 + rng() * 0.3,
      sideSign > 0 ? 0.72 : 0.28,
      0.34,
      0.66
    )
    const innerValid = ensureCCW2D(innerWedge)
    if (innerValid.length === wedgePoly.length) {
      const dRim = innerValid.map(() => 0.011 + rng() * 0.006)
      emitPlanePolygonRingBridge(
        spallAcc,
        wedgePoly,
        innerValid,
        botPlane,
        wedgePoly.map(() => 0.002),
        dRim,
        stepTone,
        rimTone,
        anchor
      )
      emitPlanePolygonSurface(cavityAcc, innerValid, botPlane, 0.004, 0.011, coreTone, stepTone)
      const bb = getPolygonBounds2D(innerValid)
      nodules += emitPlaneAggregateNodules(
        cavityAcc,
        (bb.minT + bb.maxT) * 0.5,
        (bb.minY + bb.maxY) * 0.5,
        Math.max(0.06, bb.maxT - bb.minT),
        Math.max(0.05, bb.maxY - bb.minY),
        0.0045,
        0.0095,
        botPlane,
        rng,
        1 + Math.floor(rng() * 2)
      )
    } else {
      emitPlanePolygonSurface(spallAcc, wedgePoly, botPlane, 0.011, 0.002, stepTone, rimTone)
    }
  }

  // Asymmetric chipped cheek loss wrapping onto rib vertical flank (`y = 3.38 .. 3.56`)
  const ribCheekPlane = createPlaneFrame(
    basis.cx,
    basis.bottomY,
    basis.cz + sideSign * basis.halfW,
    1, 0, 0,
    0, 1, 0,
    0, 0, sideSign
  )
  const ribHeight = basis.topY - basis.bottomY // 0.22m
  const cheekCenterU = midU + (rng() - 0.5) * shearLen * 0.28
  const rawCheekPoly = buildCornerShearWedgePolygon(
    rng,
    cheekCenterU - shearLen * 0.26,
    0.01,
    1,
    1,
    shearLen * 0.58,
    clamp(0.09 + rng() * 0.08, 0.08, ribHeight * 0.78),
    rng() < 0.5 ? 'vertical_corner_peel' : 'diagonal_wedge'
  )
  const cheekPoly = fitPolygonInBounds(rawCheekPoly, alongStart, alongEnd, 0.01, ribHeight - 0.03)
  if (cheekPoly.length >= 4) {
    const { anchor: cAnchor, inner: cInner } = buildEccentricContainedPolygon(cheekPoly, rng, 0.35, 0.25, 0.35, 0.65)
    const cInnerValid = ensureCCW2D(cInner)
    if (cInnerValid.length === cheekPoly.length) {
      emitPlanePolygonRingBridge(
        spallAcc,
        cheekPoly,
        cInnerValid,
        ribCheekPlane,
        cheekPoly.map(() => 0.002),
        cInnerValid.map(() => 0.01 + rng() * 0.005),
        stepTone,
        rimTone,
        cAnchor
      )
      emitPlanePolygonSurface(cavityAcc, cInnerValid, ribCheekPlane, 0.0038, 0.01, coreTone, stepTone)
    }
  }

  // 2) Diagonal + branching shear crack cutting completely across the rib underside (`v: -0.19 .. +0.19`)
  const startSideV = sideSign * (basis.halfW - 0.025)
  const crossAngle =
    (sideSign > 0 ? -Math.PI * 0.5 : Math.PI * 0.5) + diagTilt
  const mainCrack = emitPlaneCrackPath(crackAcc, spallAcc, cavityAcc, botPlane, rng, baseTone, {
    startU: midU - Math.cos(crossAngle) * 0.2,
    startV: startSideV,
    angle: crossAngle,
    segments: 5 + Math.floor(rng() * 3),
    stepLenMin: 0.045,
    stepLenMax: 0.095,
    baseHalfW: 0.0085 + rng() * 0.005,
    minU: alongStart,
    maxU: alongEnd,
    minV: -basis.halfW + 0.02,
    maxV: basis.halfW - 0.02,
    kinkStrength: 0.9,
    chipProbability: 0.32,
  })

  if (mainCrack.length >= 3) {
    const forkNode = mainCrack[Math.floor(mainCrack.length * (0.35 + rng() * 0.3))]
    emitPlaneCrackPath(crackAcc, spallAcc, null, botPlane, rng, baseTone, {
      startU: forkNode.t,
      startV: forkNode.y,
      angle: crossAngle + (rng() < 0.5 ? 0.68 : -0.68),
      segments: 3 + Math.floor(rng() * 2),
      stepLenMin: 0.04,
      stepLenMax: 0.085,
      baseHalfW: 0.0055 + rng() * 0.0035,
      minU: alongStart,
      maxU: alongEnd,
      minV: -basis.halfW + 0.02,
      maxV: basis.halfW - 0.02,
      kinkStrength: 0.72,
      chipProbability: 0.18,
    })
  }

  // Oblique shear crack climbing the vertical rib flank (`y = 3.38 .. 3.57`)
  emitPlaneCrackPath(crackAcc, spallAcc, null, ribCheekPlane, rng, baseTone, {
    startU: cheekCenterU,
    startV: 0.02,
    angle: Math.PI * 0.5 + (rng() < 0.5 ? 1 : -1) * (0.35 + rng() * 0.48),
    segments: 3 + Math.floor(rng() * 2),
    stepLenMin: 0.04,
    stepLenMax: 0.075,
    baseHalfW: 0.0065 + rng() * 0.003,
    minU: alongStart,
    maxU: alongEnd,
    minV: 0.015,
    maxV: ribHeight - 0.025,
    kinkStrength: 0.75,
    chipProbability: 0.2,
  })

  return { nodules }
}

// ============================================================================
// World-Space Ceiling Structural Map & Complete Infrastructure Exclusions
// ============================================================================

function collectBoundsFromSceneObject(obj, kind, outList) {
  if (!obj) return
  if (
    !obj.isMesh &&
    !obj.isInstancedMesh &&
    Array.isArray(obj.children) &&
    obj.children.length > 0
  ) {
    for (let i = 0; i < obj.children.length; i += 1) {
      collectBoundsFromSceneObject(obj.children[i], kind, outList)
    }
    return
  }

  if (obj.isInstancedMesh && obj.geometry) {
    obj.geometry.computeBoundingBox()
    const baseBox = obj.geometry.boundingBox
    if (!baseBox) return
    const mat = new THREE.Matrix4()
    const tmpBox = new THREE.Box3()
    for (let i = 0; i < obj.count; i += 1) {
      obj.getMatrixAt(i, mat)
      tmpBox.copy(baseBox).applyMatrix4(mat)
      outList.push({
        minX: tmpBox.min.x,
        maxX: tmpBox.max.x,
        minY: tmpBox.min.y,
        maxY: tmpBox.max.y,
        minZ: tmpBox.min.z,
        maxZ: tmpBox.max.z,
        kind,
      })
    }
    return
  }

  const cachedBounds = obj.geometry?.userData?.boxBounds
  if (Array.isArray(cachedBounds)) {
    for (let i = 0; i < cachedBounds.length; i += 1) {
      const b = cachedBounds[i]
      if (!b) continue
      outList.push({
        minX: b.minX,
        maxX: b.maxX,
        minY: b.minY,
        maxY: b.maxY,
        minZ: b.minZ,
        maxZ: b.maxZ,
        kind,
      })
    }
  }
}

function createBoxSpatialHash(boxes) {
  const buckets = new Map()
  if (!Array.isArray(boxes) || boxes.length === 0) return buckets
  for (let i = 0; i < boxes.length; i += 1) {
    const b = boxes[i]
    if (!b) continue
    const cx0 = Math.floor((b.minX - 0.5) / CELL_SIZE)
    const cx1 = Math.floor((b.maxX + 0.5) / CELL_SIZE)
    const cz0 = Math.floor((b.minZ - 0.5) / CELL_SIZE)
    const cz1 = Math.floor((b.maxZ + 0.5) / CELL_SIZE)
    for (let cx = cx0; cx <= cx1; cx += 1) {
      for (let cz = cz0; cz <= cz1; cz += 1) {
        const key = `${cx},${cz}`
        let arr = buckets.get(key)
        if (!arr) {
          arr = []
          buckets.set(key, arr)
        }
        arr.push(b)
      }
    }
  }
  return buckets
}

function doesWorldBoxOverlapHash(box, hashBuckets, pad = 0.06, ignoreId = null) {
  if (!hashBuckets || hashBuckets.size === 0) return false
  const cx0 = Math.floor((box.minX - pad - 0.5) / CELL_SIZE)
  const cx1 = Math.floor((box.maxX + pad + 0.5) / CELL_SIZE)
  const cz0 = Math.floor((box.minZ - pad - 0.5) / CELL_SIZE)
  const cz1 = Math.floor((box.maxZ + pad + 0.5) / CELL_SIZE)
  for (let cx = cx0; cx <= cx1; cx += 1) {
    for (let cz = cz0; cz <= cz1; cz += 1) {
      const arr = hashBuckets.get(`${cx},${cz}`)
      if (!arr) continue
      for (let i = 0; i < arr.length; i += 1) {
        const o = arr[i]
        if (ignoreId !== null && o.id === ignoreId) continue
        if (
          box.maxX + pad > o.minX &&
          box.minX - pad < o.maxX &&
          box.maxY + pad > o.minY &&
          box.minY - pad < o.maxY &&
          box.maxZ + pad > o.minZ &&
          box.minZ - pad < o.maxZ
        ) {
          return true
        }
      }
    }
  }
  return false
}

function addOrientedBoxAABB(outList, cx, cz, yaw, minLX, maxLX, minLZ, maxLZ, minY, maxY, kind) {
  const cos = Math.cos(yaw || 0)
  const sin = Math.sin(yaw || 0)
  const corners = [
    [minLX, minLZ],
    [maxLX, minLZ],
    [maxLX, maxLZ],
    [minLX, maxLZ],
  ]
  let minX = Infinity
  let maxX = -Infinity
  let minZ = Infinity
  let maxZ = -Infinity
  for (let i = 0; i < 4; i += 1) {
    const lx = corners[i][0]
    const lz = corners[i][1]
    const wx = cx + lx * cos + lz * sin
    const wz = cz - lx * sin + lz * cos
    if (wx < minX) minX = wx
    if (wx > maxX) maxX = wx
    if (wz < minZ) minZ = wz
    if (wz > maxZ) maxZ = wz
  }
  outList.push({ minX, maxX, minY, maxY, minZ, maxZ, kind })
}

function collectCeilingDecoys(options = {}, maze = null, hazards = [], collectibles = null, hidingSpots = []) {
  const result = []
  const pushMap = (mapObj) => {
    if (!mapObj || typeof mapObj !== 'object') return
    if (Array.isArray(mapObj)) {
      result.push(...mapObj)
      return
    }
    const keys = [
      'electricalWiringDecoys',
      'steamPipeDecoys',
      'waterTankDecoys',
      'suspendedMachineryDecoys',
      'ventilationDuctDecoys',
      'ceilingCollapseDecoys',
      'fallingPipesDecoys',
    ]
    for (let k = 0; k < keys.length; k += 1) {
      if (Array.isArray(mapObj[keys[k]])) {
        result.push(...mapObj[keys[k]])
      }
    }
    if (Array.isArray(mapObj.decoys)) {
      result.push(...mapObj.decoys)
    }
  }

  if (options.decoys !== undefined) {
    pushMap(options.decoys)
    return result
  }
  if (maze?.hazardDecoys) {
    pushMap(maze.hazardDecoys.byLayer || maze.hazardDecoys)
    return result
  }

  // Standalone fallback (when caller invokes buildStructuralDeterioration directly without options.decoys)
  const baseExcluded = Array.isArray(hidingSpots) ? [...hidingSpots] : []
  const props = Array.isArray(options.props)
    ? options.props
    : Array.isArray(maze?.environmentalProps)
      ? maze.environmentalProps
      : []
  const waterDecoys = placeWaterTankDecoys(maze, { hazards, collectibles, excludedCells: baseExcluded, placedProps: props })
  const excl1 = [...baseExcluded, ...waterDecoys]
  const machDecoys = placeSuspendedMachineryDecoys(maze, { hazards, collectibles, excludedCells: excl1, placedProps: props })
  const excl2 = [...excl1, ...machDecoys]
  const ductDecoys = placeVentilationDuctDecoys(maze, { hazards, collectibles, excludedCells: excl2, placedProps: props })
  const excl3 = [...excl2, ...ductDecoys]
  const ceilDecoys = placeCeilingCollapseDecoys(maze, { hazards, collectibles, excludedCells: excl3, placedProps: props })
  const excl4 = [...excl3, ...ceilDecoys]
  const elecDecoys = placeElectricalWiringDecoys(maze, { hazards, collectibles, excludedCells: excl4, placedProps: props })
  const excl5 = [...excl4, ...elecDecoys]
  const steamDecoys = placeSteamPipeDecoys(maze, { hazards, collectibles, excludedCells: excl5, placedProps: props })
  const excl6 = [...excl5, ...steamDecoys]
  const pipeDecoys = placeFallingPipesDecoys(maze, { hazards, collectibles, excludedCells: excl6, placedProps: props })

  result.push(
    ...waterDecoys,
    ...machDecoys,
    ...ductDecoys,
    ...ceilDecoys,
    ...elecDecoys,
    ...steamDecoys,
    ...pipeDecoys
  )
  return result
}

function buildCeilingArchitectureAndExclusions(maze, options = {}, resolvedHazards = []) {
  const grid = maze?.grid
  const rows = grid?.length || 0
  const cols = grid?.[0]?.length || 0
  const topLeft = gridToWorld(0, 0, maze)
  const bottomRight = gridToWorld(rows - 1, cols - 1, maze)
  const cfg = MAZE_CEILING_CONFIG
  const soffitY = options.ceilingGroup?.userData?.soffitY ?? cfg.soffitY
  const beamBottomY = options.ceilingGroup?.userData?.beamBottomY ?? cfg.beamBottomY
  const beamWidth = cfg.beamWidth
  const beamHalf = beamWidth * 0.5
  const ribBottomY = cfg.ribBottomY
  const ribWidth = cfg.ribWidth
  const ribHalf = ribWidth * 0.5

  const floorWidth = cols * CELL_SIZE
  const floorDepth = rows * CELL_SIZE
  const centerX = (topLeft.x + bottomRight.x) * 0.5
  const centerZ = (topLeft.z + bottomRight.z) * 0.5
  const innerSpanX = floorWidth - 0.7
  const innerSpanZ = floorDepth - 0.7
  const innerMinX = centerX - innerSpanX * 0.5
  const innerMaxX = centerX + innerSpanX * 0.5
  const innerMinZ = centerZ - innerSpanZ * 0.5
  const innerMaxZ = centerZ + innerSpanZ * 0.5

  const structuralBoxes = []
  const beamSegments = []
  const ribSegments = []

  const evenRowZs = []
  for (let r = 2; r <= rows - 3; r += 2) {
    const wp = gridToWorld(r, 0, maze)
    if (wp) evenRowZs.push({ r, z: wp.z })
  }
  const evenColXs = []
  for (let c = 2; c <= cols - 3; c += 2) {
    const wp = gridToWorld(0, c, maze)
    if (wp) evenColXs.push({ c, x: wp.x })
  }

  // Primary X-girders split between adjacent Z-girders for local placement while keeping full beam AABB
  const xBoundaries = [innerMinX]
  for (let i = 0; i < evenColXs.length; i += 1) {
    xBoundaries.push(evenColXs[i].x - beamHalf)
    xBoundaries.push(evenColXs[i].x + beamHalf)
  }
  xBoundaries.push(innerMaxX)

  const zBoundaries = [innerMinZ]
  for (let i = 0; i < evenRowZs.length; i += 1) {
    zBoundaries.push(evenRowZs[i].z - beamHalf)
    zBoundaries.push(evenRowZs[i].z + beamHalf)
  }
  zBoundaries.push(innerMaxZ)

  for (let i = 0; i < evenRowZs.length; i += 1) {
    const { r, z } = evenRowZs[i]
    const id = `x-girder-${r}`
    structuralBoxes.push({
      id,
      kind: 'beam',
      minX: innerMinX,
      maxX: innerMaxX,
      minY: beamBottomY,
      maxY: soffitY,
      minZ: z - beamHalf,
      maxZ: z + beamHalf,
    })
    for (let s = 0; s < xBoundaries.length; s += 2) {
      const xA = xBoundaries[s]
      const xB = xBoundaries[s + 1]
      const colCell = 1 + s
      if (xB - xA < 0.7 || colCell < 1 || colCell >= cols - 1) continue
      if (grid[r]?.[colCell] !== CELL_TYPES.PATH) continue
      beamSegments.push({
        id,
        row: r,
        col: colCell,
        alongAxis: 'x',
        cx: (xA + xB) * 0.5,
        cy: (beamBottomY + soffitY) * 0.5,
        cz: z,
        sx: xB - xA,
        sy: soffitY - beamBottomY,
        sz: beamWidth,
        minX: xA,
        maxX: xB,
        minY: beamBottomY,
        maxY: soffitY,
        minZ: z - beamHalf,
        maxZ: z + beamHalf,
      })
    }
  }

  for (let cIdx = 0; cIdx < evenColXs.length; cIdx += 1) {
    const { c, x } = evenColXs[cIdx]
    for (let s = 0; s < zBoundaries.length; s += 2) {
      const zA = zBoundaries[s]
      const zB = zBoundaries[s + 1]
      const segLen = zB - zA
      if (segLen <= 0.05) continue
      const rowCell = 1 + s
      const id = `z-girder-${c}-${rowCell}`
      const box = {
        id,
        kind: 'beam',
        minX: x - beamHalf,
        maxX: x + beamHalf,
        minY: beamBottomY,
        maxY: soffitY,
        minZ: zA,
        maxZ: zB,
      }
      structuralBoxes.push(box)
      if (segLen >= 0.7 && rowCell >= 1 && rowCell < rows - 1 && grid[rowCell]?.[c] === CELL_TYPES.PATH) {
        beamSegments.push({
          id,
          row: rowCell,
          col: c,
          alongAxis: 'z',
          cx: x,
          cy: (beamBottomY + soffitY) * 0.5,
          cz: (zA + zB) * 0.5,
          sx: beamWidth,
          sy: soffitY - beamBottomY,
          sz: segLen,
          ...box,
        })
      }
    }
  }

  // Secondary transverse X-ribs
  for (let r = 1; r <= rows - 2; r += 2) {
    const wp = gridToWorld(r, 0, maze)
    if (!wp) continue
    for (let s = 0; s < xBoundaries.length; s += 2) {
      const xA = xBoundaries[s]
      const xB = xBoundaries[s + 1]
      const segLen = xB - xA
      if (segLen <= 0.05) continue
      const colCell = 1 + s
      const id = `x-rib-${r}-${colCell}`
      const box = {
        id,
        kind: 'rib',
        minX: xA,
        maxX: xB,
        minY: ribBottomY,
        maxY: soffitY,
        minZ: wp.z - ribHalf,
        maxZ: wp.z + ribHalf,
      }
      structuralBoxes.push(box)
      if (segLen >= 0.65 && colCell >= 1 && colCell < cols - 1 && grid[r]?.[colCell] === CELL_TYPES.PATH) {
        ribSegments.push({
          id,
          row: r,
          col: colCell,
          alongAxis: 'x',
          cx: (xA + xB) * 0.5,
          cy: (ribBottomY + soffitY) * 0.5,
          cz: wp.z,
          sx: segLen,
          sy: soffitY - ribBottomY,
          sz: ribWidth,
          ...box,
        })
      }
    }
  }

  // Drop panels & exposed corner pilaster capitals
  const isPathAt = (r, c) =>
    r >= 0 && r < rows && c >= 0 && c < cols && grid[r][c] === CELL_TYPES.PATH
  const cornerOffCap = CELL_SIZE * 0.5 - 0.24 + 0.12
  const dropH = 0.24
  const offDrop = beamHalf + 0.22

  for (let r = 0; r < rows; r += 2) {
    for (let c = 0; c < cols; c += 2) {
      if (grid[r][c] !== CELL_TYPES.WALL) continue
      const wp = gridToWorld(r, c, maze)
      if (!wp) continue

      if (r >= 2 && r <= rows - 3 && c >= 2 && c <= cols - 3) {
        for (const sx of [-1, 1]) {
          for (const sz of [-1, 1]) {
            const cx = wp.x + sx * offDrop
            const cz = wp.z + sz * offDrop
            structuralBoxes.push({
              id: `drop-${r}-${c}-${sx}-${sz}`,
              kind: 'drop_panel',
              minX: cx - 0.22,
              maxX: cx + 0.22,
              minY: soffitY - dropH,
              maxY: soffitY,
              minZ: cz - 0.22,
              maxZ: cz + 0.22,
            })
          }
        }
      }

      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          if (!isPathAt(r + sz, c) && !isPathAt(r, c + sx) && !isPathAt(r + sz, c + sx)) {
            continue
          }
          const cx = wp.x + sx * cornerOffCap
          const cz = wp.z + sz * cornerOffCap
          structuralBoxes.push({
            id: `pilaster-cap-${r}-${c}-${sx}-${sz}`,
            kind: 'pilaster_cap',
            minX: cx - 0.33,
            maxX: cx + 0.33,
            minY: cfg.pilasterShaftTopY,
            maxY: cfg.pilasterCapitalTopY,
            minZ: cz - 0.33,
            maxZ: cz + 0.33,
          })
        }
      }
    }
  }

  // Infrastructure & hazard exclusions
  const infraBoxes = []

  // 1) Elevator shaft cutouts + start/exit protection
  const shaftCutouts = Array.isArray(options.shaftCutouts)
    ? options.shaftCutouts
    : Array.isArray(options.ceilingGroup?.userData?.shaftCutouts)
      ? options.ceilingGroup.userData.shaftCutouts
      : resolveElevatorShaftCutouts(maze)
  if (Array.isArray(shaftCutouts)) {
    for (let i = 0; i < shaftCutouts.length; i += 1) {
      const cut = shaftCutouts[i]
      if (!cut) continue
      infraBoxes.push({
        minX: cut.minX - 0.16,
        maxX: cut.maxX + 0.16,
        minY: 0,
        maxY: soffitY + 0.5,
        minZ: cut.minZ - 0.16,
        maxZ: cut.maxZ + 0.16,
        kind: 'shaft_cutout',
      })
    }
  }
  for (const anchor of [maze.start, maze.exit]) {
    if (!anchor || !Number.isInteger(anchor.row) || !Number.isInteger(anchor.col)) continue
    const aw = gridToWorld(anchor.row, anchor.col, maze)
    if (!aw) continue
    infraBoxes.push({
      minX: aw.x - CELL_HALF - 0.1,
      maxX: aw.x + CELL_HALF + 0.1,
      minY: 2.5,
      maxY: soffitY + 0.3,
      minZ: aw.z - CELL_HALF - 0.1,
      maxZ: aw.z + CELL_HALF + 0.1,
      kind: 'elevator_cell',
    })
  }

  // 2) Live Ceiling Lights (housings, diffusers, halos, fixture canopies)
  const lightsGroup =
    options.ceilingLightsGroup || options.ceilingGroup?.userData?.ceilingLightsGroup || null
  if (lightsGroup) {
    const lu = lightsGroup.userData || {}
    collectBoundsFromSceneObject(lu.housingMesh, 'light_housing', infraBoxes)
    collectBoundsFromSceneObject(lu.diffuserMesh, 'light_diffuser', infraBoxes)
    if (Array.isArray(lu.fixtures)) {
      for (let i = 0; i < lu.fixtures.length; i += 1) {
        const f = lu.fixtures[i]
        if (!f || !Number.isFinite(f.x) || !Number.isFinite(f.z)) continue
        const hw = Math.max(0.32, (f.haloW || 0.56) * 0.52)
        const hd = Math.max(0.32, (f.haloD || 0.56) * 0.52)
        const ex = (f.yaw90 ? hd : hw) + 0.1
        const ez = (f.yaw90 ? hw : hd) + 0.1
        infraBoxes.push({
          minX: f.x - ex,
          maxX: f.x + ex,
          minY: Math.min(f.minY || soffitY - 0.18, soffitY - 0.16) - 0.04,
          maxY: soffitY + 0.05,
          minZ: f.z - ez,
          maxZ: f.z + ez,
          kind: 'light_fixture',
        })
      }
    }
  }

  // 3) Live Ceiling Ventilation Ducts, Hangers, Grilles, Cavities
  const ventsGroup =
    options.ceilingVentsGroup || options.ceilingGroup?.userData?.ceilingVentsGroup || null
  if (ventsGroup) {
    const vu = ventsGroup.userData || {}
    collectBoundsFromSceneObject(vu.ductMesh, 'vent_duct', infraBoxes)
    collectBoundsFromSceneObject(vu.ductHardwareMesh, 'vent_hardware', infraBoxes)
    collectBoundsFromSceneObject(vu.ventCavityMesh, 'vent_cavity', infraBoxes)
    if (Array.isArray(vu.ventMetadata)) {
      for (let i = 0; i < vu.ventMetadata.length; i += 1) {
        const v = vu.ventMetadata[i]
        if (!v || !Number.isFinite(v.x) || !Number.isFinite(v.z)) continue
        const hw = Math.max(0.38, (v.width || 0.55) * 0.6)
        const hd = Math.max(0.38, (v.depth || 0.55) * 0.6)
        infraBoxes.push({
          minX: v.x - hw,
          maxX: v.x + hw,
          minY: Math.min(v.minY || soffitY - 0.2, soffitY - 0.15) - 0.04,
          maxY: soffitY + 0.05,
          minZ: v.z - hd,
          maxZ: v.z + hd,
          kind: 'vent_grille',
        })
      }
    }
  }

  // 4) Live Ceiling Electrical Conduits, Trays, Junction Boxes & Exposed Cables
  const electricalGroup =
    options.ceilingElectricalGroup || options.ceilingGroup?.userData?.ceilingElectricalGroup || null
  if (electricalGroup) {
    const eu = electricalGroup.userData || {}
    collectBoundsFromSceneObject(eu.conduitMesh, 'electrical_conduit', infraBoxes)
    collectBoundsFromSceneObject(eu.hardwareMesh, 'electrical_hardware', infraBoxes)
    collectBoundsFromSceneObject(eu.cableMesh, 'electrical_cable', infraBoxes)
    if (Array.isArray(eu.electricalMetadata)) {
      for (let i = 0; i < eu.electricalMetadata.length; i += 1) {
        const e = eu.electricalMetadata[i]
        if (!e || !Number.isFinite(e.x) || !Number.isFinite(e.z)) continue
        infraBoxes.push({
          minX: e.x - 0.36,
          maxX: e.x + 0.36,
          minY: 2.88,
          maxY: soffitY + 0.05,
          minZ: e.z - 0.36,
          maxZ: e.z + 0.36,
          kind: 'electrical_meta',
        })
      }
    }
  }

  // 5) Ceiling hazards & decoys
  const hidingSpots = Array.isArray(options.hidingSpots)
    ? options.hidingSpots
    : Array.isArray(maze.hidingSpots)
      ? maze.hidingSpots
      : []
  const decoys = collectCeilingDecoys(
    options,
    maze,
    resolvedHazards,
    options.collectibles ?? maze.collectibles,
    hidingSpots
  )

  const registerOverheadHazardOrDecoy = (item, isDecoy) => {
    if (!item || !Number.isInteger(item.row) || !Number.isInteger(item.col)) return
    const cw = gridToWorld(item.row, item.col, maze)
    if (!cw) return
    const type = item.type || ''
    const id = typeof item.id === 'string' ? item.id : ''
    const tag = isDecoy ? `decoy:${id || type}` : `hazard:${type}`

    if (type === 'ceiling_collapse' || id.startsWith('ceiling-collapse')) {
      const hw = (item.rubbleHalfW || 1.84) + 0.16
      const minLZ = (item.rubbleMinLocalZ ?? -(item.rubbleHalfD || 1.84)) - 0.16
      const maxLZ = (item.rubbleMaxLocalZ ?? (item.rubbleHalfD || 1.84)) + 0.16
      addOrientedBoxAABB(
        infraBoxes,
        cw.x,
        cw.z,
        item.collapseYaw || 0,
        -hw,
        hw,
        minLZ,
        maxLZ,
        2.9,
        soffitY + 0.1,
        tag
      )
    } else if (type === 'falling_water_tank' || id.startsWith('water-tank')) {
      infraBoxes.push({
        minX: cw.x - 1.55,
        maxX: cw.x + 1.55,
        minY: 2.75,
        maxY: soffitY + 0.1,
        minZ: cw.z - 1.55,
        maxZ: cw.z + 1.55,
        kind: tag,
      })
    } else if (type === 'falling_suspended_machinery' || id.startsWith('suspended-machinery')) {
      infraBoxes.push({
        minX: cw.x - 1.65,
        maxX: cw.x + 1.65,
        minY: 2.75,
        maxY: soffitY + 0.1,
        minZ: cw.z - 1.65,
        maxZ: cw.z + 1.65,
        kind: tag,
      })
    } else if (type === 'ventilation_duct_collapse' || id.startsWith('ventilation-duct')) {
      infraBoxes.push({
        minX: cw.x - 1.48,
        maxX: cw.x + 1.48,
        minY: 2.75,
        maxY: soffitY + 0.1,
        minZ: cw.z - 1.48,
        maxZ: cw.z + 1.48,
        kind: tag,
      })
    } else if (type === 'falling_pipes_fixtures' || id.startsWith('falling-pipes')) {
      const pipeHalfW = Math.max(2.02, (item.dangerHalfW || 1.92) + 0.15)
      const pipeHalfD = Math.max(1.15, (item.dangerHalfD || 0.68) + 0.45)
      addOrientedBoxAABB(
        infraBoxes,
        cw.x,
        cw.z,
        item.pipeYaw || 0,
        -pipeHalfW,
        pipeHalfW,
        -pipeHalfD,
        pipeHalfD,
        2.85,
        soffitY + 0.1,
        tag
      )
    } else if (type === 'exposed_electrical_wiring' || id.startsWith('electrical-wiring')) {
      if (item.mountType === 'ceiling') {
        infraBoxes.push({
          minX: cw.x - 1.48,
          maxX: cw.x + 1.48,
          minY: 2.75,
          maxY: soffitY + 0.1,
          minZ: cw.z - 1.48,
          maxZ: cw.z + 1.48,
          kind: tag,
        })
      } else {
        // Wall-mounted riser conduit ties into overhead soffit/beam edge
        addOrientedBoxAABB(
          infraBoxes,
          cw.x,
          cw.z,
          item.wallYaw || 0,
          -1.15,
          1.15,
          -2.05,
          -1.2,
          2.92,
          soffitY + 0.1,
          tag
        )
      }
    } else if (type === 'steam_pipe_burst' || id.startsWith('steam-pipe')) {
      if (item.mountType === 'ceiling') {
        infraBoxes.push({
          minX: cw.x - 1.62,
          maxX: cw.x + 1.62,
          minY: 2.85,
          maxY: soffitY + 0.1,
          minZ: cw.z - 1.62,
          maxZ: cw.z + 1.62,
          kind: tag,
        })
      } else {
        addOrientedBoxAABB(
          infraBoxes,
          cw.x,
          cw.z,
          item.steamYaw || 0,
          -1.25,
          1.25,
          -2.05,
          -1.25,
          2.92,
          soffitY + 0.1,
          tag
        )
      }
    }
  }

  for (let i = 0; i < resolvedHazards.length; i += 1) {
    registerOverheadHazardOrDecoy(resolvedHazards[i], false)
  }
  for (let i = 0; i < decoys.length; i += 1) {
    registerOverheadHazardOrDecoy(decoys[i], true)
  }

  // Compute unobstructed open soffit sub-panels inside walkable cells
  const soffitBays = []
  for (let r = 1; r < rows - 1; r += 1) {
    for (let c = 1; c < cols - 1; c += 1) {
      if (grid[r][c] !== CELL_TYPES.PATH) continue
      const wp = gridToWorld(r, c, maze)
      if (!wp) continue

      const xSlices =
        c % 2 === 0
          ? [
              [Math.max(innerMinX, wp.x - CELL_HALF), wp.x - beamHalf - 0.04],
              [wp.x + beamHalf + 0.04, Math.min(innerMaxX, wp.x + CELL_HALF)],
            ]
          : [
              [
                Math.max(innerMinX + 0.04, wp.x - CELL_HALF + (c === 1 ? 0.04 : beamHalf + 0.04)),
                Math.min(innerMaxX - 0.04, wp.x + CELL_HALF - (c === cols - 2 ? 0.04 : beamHalf + 0.04)),
              ],
            ]

      const zSlices =
        r % 2 === 1
          ? [
              [
                Math.max(innerMinZ + 0.04, wp.z - CELL_HALF + (r === 1 ? 0.04 : beamHalf + 0.04)),
                wp.z - ribHalf - 0.04,
              ],
              [
                wp.z + ribHalf + 0.04,
                Math.min(innerMaxZ - 0.04, wp.z + CELL_HALF - (r === rows - 2 ? 0.04 : beamHalf + 0.04)),
              ],
            ]
          : [
              [Math.max(innerMinZ + 0.04, wp.z - CELL_HALF), wp.z - beamHalf - 0.04],
              [wp.z + beamHalf + 0.04, Math.min(innerMaxZ - 0.04, wp.z + CELL_HALF)],
            ]

      for (let xi = 0; xi < xSlices.length; xi += 1) {
        const [x0, x1] = xSlices[xi]
        if (x1 - x0 < 0.68) continue
        for (let zi = 0; zi < zSlices.length; zi += 1) {
          const [z0, z1] = zSlices[zi]
          if (z1 - z0 < 0.65) continue
          soffitBays.push({
            key: `soffit-${r}-${c}-${xi}-${zi}`,
            row: r,
            col: c,
            minX: x0,
            maxX: x1,
            minZ: z0,
            maxZ: z1,
            widthX: x1 - x0,
            depthZ: z1 - z0,
          })
        }
      }
    }
  }

  return {
    soffitY,
    beamBottomY,
    ribBottomY,
    structuralBoxes,
    structuralHash: createBoxSpatialHash(structuralBoxes),
    infraBoxes,
    infraHash: createBoxSpatialHash(infraBoxes),
    soffitBays,
    beamSegments,
    ribSegments,
  }
}

function buildCeilingStructuralDeterioration(
  maze,
  { options = {}, worldSeed = 0, qualityPreset = 'high', densityScale = 1.0, resolvedHazards = [], chunkLayout }
) {
  const grid = maze?.grid
  if (!Array.isArray(grid) || grid.length === 0) return null
  const rows = grid.length
  const cols = grid[0]?.length || 0
  if (cols === 0) return null

  const ceilingRng = createRng(`${worldSeed}-ceiling-structural-deterioration-v1`)
  const ceilingSeedNum = normalizeSeedNumber(`${worldSeed}-ceiling`)
  const ctx = buildCeilingArchitectureAndExclusions(maze, options, resolvedHazards)

  const placedBoxes = []
  const placedHash = new Map()
  const addPlacedBox = (b) => {
    placedBoxes.push(b)
    const cx0 = Math.floor((b.minX - 0.5) / CELL_SIZE)
    const cx1 = Math.floor((b.maxX + 0.5) / CELL_SIZE)
    const cz0 = Math.floor((b.minZ - 0.5) / CELL_SIZE)
    const cz1 = Math.floor((b.maxZ + 0.5) / CELL_SIZE)
    for (let cx = cx0; cx <= cx1; cx += 1) {
      for (let cz = cz0; cz <= cz1; cz += 1) {
        const key = `${cx},${cz}`
        let arr = placedHash.get(key)
        if (!arr) {
          arr = []
          placedHash.set(key, arr)
        }
        arr.push(b)
      }
    }
  }

  const spallAccs = createGeometryAccumulatorArray(chunkLayout.totalChunks)
  const cavityAccs = createGeometryAccumulatorArray(chunkLayout.totalChunks)
  const crackAccs = createGeometryAccumulatorArray(chunkLayout.totalChunks)
  const rebarAccs = createGeometryAccumulatorArray(chunkLayout.totalChunks)

  const familyCounts = {
    [CEILING_DAMAGE_FAMILIES.SOFFIT_SLAB_DELAMINATION]: 0,
    [CEILING_DAMAGE_FAMILIES.BEAM_EDGE_SPALL]: 0,
    [CEILING_DAMAGE_FAMILIES.RIB_SHEAR_FRACTURE]: 0,
    [CEILING_DAMAGE_FAMILIES.CEILING_BRANCH_CRACK_NETWORK]: 0,
  }
  const surfaceCounts = {
    [CEILING_SURFACE_TYPES.SOFFIT]: 0,
    [CEILING_SURFACE_TYPES.BEAM]: 0,
    [CEILING_SURFACE_TYPES.RIB]: 0,
  }
  const scaleTierCounts = {
    [WALL_SCALE_TIERS.SMALL]: 0,
    [WALL_SCALE_TIERS.MEDIUM]: 0,
    [WALL_SCALE_TIERS.LARGE]: 0,
    [WALL_SCALE_TIERS.EXTRA_LARGE]: 0,
  }

  // Score all candidate sites across the 3 ceiling surface types using an independent regional stress field
  const candidates = []

  for (let i = 0; i < ctx.soffitBays.length; i += 1) {
    const bay = ctx.soffitBays[i]
    const stress = sampleRegionalDamageField(bay.row, bay.col, rows, cols, ceilingSeedNum)
    const regionalWeight = stress < 0.28 ? stress * 0.34 : stress * 0.72
    candidates.push({
      surface: CEILING_SURFACE_TYPES.SOFFIT,
      key: bay.key,
      bay,
      row: bay.row,
      col: bay.col,
      stress,
      score: regionalWeight + ceilingRng() * 0.34,
    })
  }

  for (let i = 0; i < ctx.beamSegments.length; i += 1) {
    const beam = ctx.beamSegments[i]
    const stress = sampleRegionalDamageField(beam.row, beam.col, rows, cols, ceilingSeedNum)
    const regionalWeight = stress < 0.28 ? stress * 0.38 : stress * 0.76
    candidates.push({
      surface: CEILING_SURFACE_TYPES.BEAM,
      key: `${beam.id}-${beam.row}-${beam.col}`,
      beam,
      row: beam.row,
      col: beam.col,
      stress,
      score: regionalWeight + 0.07 + ceilingRng() * 0.32,
    })
  }

  for (let i = 0; i < ctx.ribSegments.length; i += 1) {
    const rib = ctx.ribSegments[i]
    const stress = sampleRegionalDamageField(rib.row, rib.col, rows, cols, ceilingSeedNum)
    const regionalWeight = stress < 0.28 ? stress * 0.34 : stress * 0.72
    candidates.push({
      surface: CEILING_SURFACE_TYPES.RIB,
      key: rib.id,
      rib,
      row: rib.row,
      col: rib.col,
      stress,
      score: regionalWeight + 0.02 + ceilingRng() * 0.32,
    })
  }

  if (candidates.length === 0) return null

  candidates.sort((a, b) => b.score - a.score)

  const seedDensityFactor = 0.86 + ceilingRng() * 0.3
  const targetCount = clamp(
    Math.round(candidates.length * 0.14 * seedDensityFactor * densityScale),
    Math.min(6, candidates.length),
    Math.round(82 * densityScale)
  )

  const selected = []
  const usedKeys = new Set()
  const cellCeilingCount = new Map()
  const surfaceSelected = {
    [CEILING_SURFACE_TYPES.SOFFIT]: 0,
    [CEILING_SURFACE_TYPES.BEAM]: 0,
    [CEILING_SURFACE_TYPES.RIB]: 0,
  }

  // Phase A: Guarantee organic representation across soffits, beams, and ribs without crowding any cell
  const minQuota = {
    [CEILING_SURFACE_TYPES.BEAM]: Math.min(ctx.beamSegments.length, Math.max(2, Math.floor(targetCount * 0.22))),
    [CEILING_SURFACE_TYPES.RIB]: Math.min(ctx.ribSegments.length, Math.max(2, Math.floor(targetCount * 0.18))),
    [CEILING_SURFACE_TYPES.SOFFIT]: Math.min(ctx.soffitBays.length, Math.max(3, Math.floor(targetCount * 0.4))),
  }

  const pickCandidate = (cand) => {
    if (usedKeys.has(cand.key)) return false
    const cKey = `${cand.row},${cand.col}`
    const maxPerCell = cand.stress > 0.56 ? 2 : 1
    if ((cellCeilingCount.get(cKey) || 0) >= maxPerCell) return false
    usedKeys.add(cand.key)
    cellCeilingCount.set(cKey, (cellCeilingCount.get(cKey) || 0) + 1)
    surfaceSelected[cand.surface] += 1
    selected.push(cand)
    return true
  }

  for (const surf of [CEILING_SURFACE_TYPES.BEAM, CEILING_SURFACE_TYPES.RIB, CEILING_SURFACE_TYPES.SOFFIT]) {
    for (let i = 0; i < candidates.length && surfaceSelected[surf] < minQuota[surf] && selected.length < targetCount; i += 1) {
      if (candidates[i].surface === surf) {
        pickCandidate(candidates[i])
      }
    }
  }

  for (let i = 0; i < candidates.length && selected.length < targetCount; i += 1) {
    pickCandidate(candidates[i])
  }

  if (selected.length === 0) return null

  // Shuffle emission order deterministically so family selection never tracks score sort order
  const processOrder = selected.slice()
  for (let i = processOrder.length - 1; i > 0; i -= 1) {
    const j = Math.floor(ceilingRng() * (i + 1))
    const tmp = processOrder[i]
    processOrder[i] = processOrder[j]
    processOrder[j] = tmp
  }

  const missingSoffitFamilies = new Set([
    CEILING_DAMAGE_FAMILIES.SOFFIT_SLAB_DELAMINATION,
    CEILING_DAMAGE_FAMILIES.CEILING_BRANCH_CRACK_NETWORK,
  ])

  let emittedSites = 0
  let rebarRodCount = 0
  let aggregateNoduleCount = 0
  const maxRebarSites = Math.max(1, Math.floor(targetCount * 0.18))

  for (let i = 0; i < processOrder.length; i += 1) {
    const item = processOrder[i]
    const baseTone = sampleCeilingCellTone(item.row, item.col, 17)
    const scaleRoll = ceilingRng()
    const scaleTier =
      item.stress > 0.52 && scaleRoll < 0.24
        ? WALL_SCALE_TIERS.EXTRA_LARGE
        : scaleRoll < 0.5
          ? WALL_SCALE_TIERS.LARGE
          : scaleRoll < 0.8
            ? WALL_SCALE_TIERS.MEDIUM
            : WALL_SCALE_TIERS.SMALL

    const scaleMul =
      scaleTier === WALL_SCALE_TIERS.SMALL
        ? 0.58 + ceilingRng() * 0.16
        : scaleTier === WALL_SCALE_TIERS.MEDIUM
          ? 0.84 + ceilingRng() * 0.22
          : scaleTier === WALL_SCALE_TIERS.LARGE
            ? 1.12 + ceilingRng() * 0.24
            : 1.38 + ceilingRng() * 0.28

    if (item.surface === CEILING_SURFACE_TYPES.SOFFIT) {
      const bay = item.bay
      const preferCrack = missingSoffitFamilies.has(CEILING_DAMAGE_FAMILIES.CEILING_BRANCH_CRACK_NETWORK) && ceilingRng() < 0.65
      const preferDelam = missingSoffitFamilies.has(CEILING_DAMAGE_FAMILIES.SOFFIT_SLAB_DELAMINATION) && ceilingRng() < 0.65
      const family = preferCrack
        ? CEILING_DAMAGE_FAMILIES.CEILING_BRANCH_CRACK_NETWORK
        : preferDelam
          ? CEILING_DAMAGE_FAMILIES.SOFFIT_SLAB_DELAMINATION
          : ceilingRng() < 0.52
            ? CEILING_DAMAGE_FAMILIES.SOFFIT_SLAB_DELAMINATION
            : CEILING_DAMAGE_FAMILIES.CEILING_BRANCH_CRACK_NETWORK

      let placement = null
      for (let attempt = 0; attempt < 4 && !placement; attempt += 1) {
        const shrink = attempt === 0 ? 1 : attempt === 1 ? 0.78 : attempt === 2 ? 0.6 : 0.45
        if (family === CEILING_DAMAGE_FAMILIES.CEILING_BRANCH_CRACK_NETWORK) {
          const hw = clamp(0.42 * scaleMul * shrink, 0.2, bay.widthX * 0.44)
          const hd = clamp(0.38 * scaleMul * shrink, 0.18, bay.depthZ * 0.44)
          const cx = lerp(bay.minX + hw + 0.04, bay.maxX - hw - 0.04, ceilingRng())
          const cz = lerp(bay.minZ + hd + 0.04, bay.maxZ - hd - 0.04, ceilingRng())
          const box = {
            minX: cx - hw,
            maxX: cx + hw,
            minY: ctx.soffitY - MAX_CEILING_SOFFIT_PROTRUSION,
            maxY: ctx.soffitY + 0.01,
            minZ: cz - hd,
            maxZ: cz + hd,
          }
          if (
            !doesWorldBoxOverlapHash(box, ctx.infraHash, 0.06) &&
            !doesWorldBoxOverlapHash(box, ctx.structuralHash, 0.05) &&
            !doesWorldBoxOverlapHash(box, placedHash, 0.08)
          ) {
            placement = { cx, cz, hw, hd, box, scaleMul: scaleMul * shrink }
          }
        } else {
          const aspect =
            ceilingRng() < 0.34
              ? 0.44 + ceilingRng() * 0.3
              : ceilingRng() < 0.72
                ? 0.85 + ceilingRng() * 0.68
                : 1.65 + ceilingRng() * 1.45
          const halfU = clamp(0.24 * scaleMul * shrink * Math.sqrt(aspect), 0.15, bay.widthX * 0.42)
          const halfV = clamp(0.24 * scaleMul * shrink / Math.sqrt(aspect), 0.14, bay.depthZ * 0.42)
          const cx = lerp(bay.minX + halfU * 1.15 + 0.04, bay.maxX - halfU * 1.15 - 0.04, ceilingRng())
          const cz = lerp(bay.minZ + halfV * 1.15 + 0.04, bay.maxZ - halfV * 1.15 - 0.04, ceilingRng())
          const tiltAngle = (ceilingRng() - 0.5) * Math.PI * 1.8
          const rotExtent = Math.hypot(halfU, halfV) * 1.05
          const box = {
            minX: clamp(cx - rotExtent, bay.minX, bay.maxX),
            maxX: clamp(cx + rotExtent, bay.minX, bay.maxX),
            minY: ctx.soffitY - MAX_CEILING_SOFFIT_PROTRUSION,
            maxY: ctx.soffitY + 0.01,
            minZ: clamp(cz - rotExtent, bay.minZ, bay.maxZ),
            maxZ: clamp(cz + rotExtent, bay.minZ, bay.maxZ),
          }
          if (box.maxX - box.minX < 0.24 || box.maxZ - box.minZ < 0.24) continue
          if (
            !doesWorldBoxOverlapHash(box, ctx.infraHash, 0.06) &&
            !doesWorldBoxOverlapHash(box, ctx.structuralHash, 0.05) &&
            !doesWorldBoxOverlapHash(box, placedHash, 0.08)
          ) {
            placement = { cx, cz, halfU, halfV, tiltAngle, box }
          }
        }
      }
      if (!placement) continue

      const chunkIdx = chunkLayout.getChunkIndex(placement.cx, placement.cz)
      const plane = createPlaneFrame(0, ctx.soffitY, 0, 1, 0, 0, 0, 0, -1, 0, -1, 0)
      const minU = placement.box.minX
      const maxU = placement.box.maxX
      // Since vDir = (0, 0, -1), world z = -v => v = -z
      const minV = -placement.box.maxZ
      const maxV = -placement.box.minZ

      if (family === CEILING_DAMAGE_FAMILIES.CEILING_BRANCH_CRACK_NETWORK) {
        const res = emitCeilingBranchCrackNetwork(
          crackAccs[chunkIdx],
          spallAccs[chunkIdx],
          cavityAccs[chunkIdx],
          plane,
          ceilingRng,
          baseTone,
          { minU, maxU, minV, maxV, scaleMul: placement.scaleMul }
        )
        aggregateNoduleCount += res.nodules
      } else {
        const allowRebar =
          qualityPreset !== 'performance' &&
          item.stress > 0.5 &&
          ceilingRebarCountCheck(rebarRodCount, maxRebarSites) &&
          ceilingRng() < 0.34
        const res = emitSoffitSlabDelamination(
          spallAccs[chunkIdx],
          cavityAccs[chunkIdx],
          crackAccs[chunkIdx],
          rebarAccs[chunkIdx],
          plane,
          ceilingRng,
          baseTone,
          {
            centerU: placement.cx,
            centerV: -placement.cz,
            halfU: placement.halfU,
            halfV: placement.halfV,
            tiltAngle: placement.tiltAngle,
            minU,
            maxU,
            minV,
            maxV,
            includeRebar: allowRebar,
          }
        )
        aggregateNoduleCount += res.nodules
        rebarRodCount += res.rods
      }

      addPlacedBox(placement.box)
      emittedSites += 1
      missingSoffitFamilies.delete(family)
      familyCounts[family] += 1
      surfaceCounts[CEILING_SURFACE_TYPES.SOFFIT] += 1
      scaleTierCounts[scaleTier] += 1
    } else if (item.surface === CEILING_SURFACE_TYPES.BEAM) {
      const beam = item.beam
      const basis = buildBeamBasis(beam)
      const availAlong = basis.halfAlong * 2 - 0.56
      if (availAlong < 0.42) continue

      let placement = null
      for (let attempt = 0; attempt < 4 && !placement; attempt += 1) {
        const shrink = attempt === 0 ? 1 : 0.72
        const mode = ceilingRng() < 0.72 ? 'arris_wrap' : 'soffit_breakout'
        const spallLen = clamp((0.46 + ceilingRng() * 0.62) * scaleMul * shrink, 0.34, availAlong * 0.72)
        const minCenter = -availAlong * 0.5 + spallLen * 0.5
        const maxCenter = availAlong * 0.5 - spallLen * 0.5
        if (maxCenter < minCenter) continue
        const cAlong = lerp(minCenter, maxCenter, ceilingRng())
        const a0 = cAlong - spallLen * 0.5
        const a1 = cAlong + spallLen * 0.5
        const sideSign = ceilingRng() < 0.5 ? -1 : 1
        const inwardReach = clamp(0.18 + ceilingRng() * 0.22, 0.14, basis.halfW * 1.1)
        const upReach = clamp(0.15 + ceilingRng() * 0.18, 0.12, 0.34)

        const wMinA = a0 - 0.08
        const wMaxA = a1 + 0.08
        const minLat = mode === 'arris_wrap' ? sideSign * (basis.halfW - inwardReach) - 0.04 : -basis.halfW
        const maxLat = mode === 'arris_wrap' ? sideSign * (basis.halfW + MAX_CEILING_BEAM_PROTRUSION) + 0.04 : basis.halfW
        const loLat = Math.min(minLat, maxLat)
        const hiLat = Math.max(minLat, maxLat)

        const box = basis.isX
          ? {
              minX: beam.cx + wMinA,
              maxX: beam.cx + wMaxA,
              minY: Math.max(CEILING_MIN_CLEAR_HEIGHT, beam.minY - MAX_CEILING_BEAM_PROTRUSION),
              maxY: mode === 'arris_wrap' ? beam.minY + upReach + 0.12 : beam.minY + 0.04,
              minZ: beam.cz + loLat,
              maxZ: beam.cz + hiLat,
            }
          : {
              minX: beam.cx + loLat,
              maxX: beam.cx + hiLat,
              minY: Math.max(CEILING_MIN_CLEAR_HEIGHT, beam.minY - MAX_CEILING_BEAM_PROTRUSION),
              maxY: mode === 'arris_wrap' ? beam.minY + upReach + 0.12 : beam.minY + 0.04,
              minZ: beam.cz + wMinA,
              maxZ: beam.cz + wMaxA,
            }

        if (
          !doesWorldBoxOverlapHash(box, ctx.infraHash, 0.06) &&
          !doesWorldBoxOverlapHash(box, ctx.structuralHash, 0.04, beam.id) &&
          !doesWorldBoxOverlapHash(box, placedHash, 0.08)
        ) {
          placement = { a0, a1, sideSign, inwardReach, upReach, mode, box }
        }
      }
      if (!placement) continue

      const chunkIdx = chunkLayout.getChunkIndex(
        (placement.box.minX + placement.box.maxX) * 0.5,
        (placement.box.minZ + placement.box.maxZ) * 0.5
      )
      const allowRebar =
        qualityPreset !== 'performance' &&
        item.stress > 0.45 &&
        ceilingRebarCountCheck(rebarRodCount, maxRebarSites) &&
        ceilingRng() < 0.42

      const res = emitBeamEdgeSpall(
        spallAccs[chunkIdx],
        cavityAccs[chunkIdx],
        crackAccs[chunkIdx],
        rebarAccs[chunkIdx],
        beam,
        ceilingRng,
        baseTone,
        {
          alongStart: placement.a0,
          alongEnd: placement.a1,
          sideSign: placement.sideSign,
          inwardReach: placement.inwardReach,
          upReach: placement.upReach,
          mode: placement.mode,
          includeRebar: allowRebar,
        }
      )
      aggregateNoduleCount += res.nodules
      rebarRodCount += res.rods

      addPlacedBox(placement.box)
      emittedSites += 1
      familyCounts[CEILING_DAMAGE_FAMILIES.BEAM_EDGE_SPALL] += 1
      surfaceCounts[CEILING_SURFACE_TYPES.BEAM] += 1
      scaleTierCounts[scaleTier] += 1
    } else if (item.surface === CEILING_SURFACE_TYPES.RIB) {
      const rib = item.rib
      const basis = buildBeamBasis(rib)
      const availAlong = basis.halfAlong * 2 - 0.42
      if (availAlong < 0.36) continue

      let placement = null
      for (let attempt = 0; attempt < 4 && !placement; attempt += 1) {
        const shrink = attempt === 0 ? 1 : 0.72
        const shearLen = clamp((0.36 + ceilingRng() * 0.48) * scaleMul * shrink, 0.28, availAlong * 0.72)
        const minCenter = -availAlong * 0.5 + shearLen * 0.5
        const maxCenter = availAlong * 0.5 - shearLen * 0.5
        if (maxCenter < minCenter) continue
        const cAlong = lerp(minCenter, maxCenter, ceilingRng())
        const a0 = cAlong - shearLen * 0.5
        const a1 = cAlong + shearLen * 0.5
        const sideSign = ceilingRng() < 0.5 ? -1 : 1
        const diagTilt = (ceilingRng() - 0.5) * 0.85

        const box = {
          minX: rib.cx + a0 - 0.05,
          maxX: rib.cx + a1 + 0.05,
          minY: rib.minY - 0.02,
          maxY: rib.maxY - 0.015,
          minZ: rib.cz - basis.halfW - 0.02,
          maxZ: rib.cz + basis.halfW + 0.02,
        }
        if (
          !doesWorldBoxOverlapHash(box, ctx.infraHash, 0.06) &&
          !doesWorldBoxOverlapHash(box, ctx.structuralHash, 0.04, rib.id) &&
          !doesWorldBoxOverlapHash(box, placedHash, 0.08)
        ) {
          placement = { a0, a1, sideSign, diagTilt, box }
        }
      }
      if (!placement) continue

      const chunkIdx = chunkLayout.getChunkIndex(
        (placement.box.minX + placement.box.maxX) * 0.5,
        (placement.box.minZ + placement.box.maxZ) * 0.5
      )
      const res = emitRibShearFracture(
        spallAccs[chunkIdx],
        cavityAccs[chunkIdx],
        crackAccs[chunkIdx],
        rib,
        ceilingRng,
        baseTone,
        {
          alongStart: placement.a0,
          alongEnd: placement.a1,
          sideSign: placement.sideSign,
          diagTilt: placement.diagTilt,
        }
      )
      aggregateNoduleCount += res.nodules

      addPlacedBox(placement.box)
      emittedSites += 1
      familyCounts[CEILING_DAMAGE_FAMILIES.RIB_SHEAR_FRACTURE] += 1
      surfaceCounts[CEILING_SURFACE_TYPES.RIB] += 1
      scaleTierCounts[scaleTier] += 1
    }
  }

  return {
    totalSites: emittedSites,
    familyCounts,
    surfaceCounts,
    scaleTierCounts,
    rebarRodCount,
    aggregateNoduleCount,
    exclusionBoxCount: ctx.infraBoxes.length + ctx.structuralBoxes.length,
    spallAccs,
    cavityAccs,
    crackAccs,
    rebarAccs,
  }
}

function ceilingRebarCountCheck(rebarRodCount, maxRebarSites) {
  return rebarRodCount < maxRebarSites * 2
}

// ============================================================================
// Stage 3: Procedural Floor Structural Deterioration (Strictly Cosmetic)
// ============================================================================

const FLOOR_RELIEF_MIN = 0.002
const FLOOR_RELIEF_MAX = 0.014
const FLOOR_WALL_SKIRT_MARGIN = 0.175
const FLOOR_PILASTER_SKIRT_MARGIN = 0.245

function clampFloorY(d) {
  return clamp(d, FLOOR_RELIEF_MIN, FLOOR_RELIEF_MAX)
}

function createFloorPlane() {
  // u = +worldX, v = -worldZ, d = +worldY => u x v = +Y upward normal
  return createPlaneFrame(0, 0, 0, 1, 0, 0, 0, 0, -1, 0, 1, 0)
}

function sampleFloorCellTone(r, c) {
  const hashA = (((r * 65537) ^ (c * 131071)) >>> 0) / 4294967295
  const hashB = (((r * 91123) ^ (c * 224737)) >>> 0) / 4294967295
  const tone = 0.9 + hashA * 0.14
  const chroma = (hashB - 0.5) * 0.036
  return [
    tone + chroma,
    tone + (hashB > 0.62 ? 0.01 : 0),
    tone - chroma * 0.5,
  ]
}

function addFloorExclusionBox(outList, minX, maxX, minZ, maxZ, kind) {
  if (
    !Number.isFinite(minX) ||
    !Number.isFinite(maxX) ||
    !Number.isFinite(minZ) ||
    !Number.isFinite(maxZ) ||
    maxX <= minX ||
    maxZ <= minZ
  ) {
    return
  }
  outList.push({
    minX,
    maxX,
    minY: -0.5,
    maxY: 0.5,
    minZ,
    maxZ,
    kind,
  })
}

function addFloorOrientedBox(outList, cx, cz, yaw, minLX, maxLX, minLZ, maxLZ, kind) {
  addOrientedBoxAABB(outList, cx, cz, yaw, minLX, maxLX, minLZ, maxLZ, -0.5, 0.5, kind)
}

function collectAllDecoysForFloor(options = {}, maze = null, hazards = [], collectibles = null, hidingSpots = [], props = []) {
  const result = []
  const pushMap = (mapObj) => {
    if (!mapObj || typeof mapObj !== 'object') return
    if (Array.isArray(mapObj)) {
      result.push(...mapObj)
      return
    }
    const keys = [
      'floorGrateDecoys',
      'wallCollapseDecoys',
      'electricalWiringDecoys',
      'steamPipeDecoys',
      'waterTankDecoys',
      'suspendedMachineryDecoys',
      'ventilationDuctDecoys',
      'ceilingCollapseDecoys',
      'fallingPipesDecoys',
    ]
    for (let k = 0; k < keys.length; k += 1) {
      if (Array.isArray(mapObj[keys[k]])) {
        result.push(...mapObj[keys[k]])
      }
    }
    if (Array.isArray(mapObj.decoys)) {
      result.push(...mapObj.decoys)
    }
  }

  if (Array.isArray(options.floorGrateDecoys)) {
    result.push(...options.floorGrateDecoys)
  }

  if (options.decoys !== undefined) {
    pushMap(options.decoys)
    if (!Array.isArray(options.floorGrateDecoys) && !options.decoys?.floorGrateDecoys) {
      const grateFallback = placeFloorGrateDecoys(maze, {
        hazards,
        collectibles,
        keycards: options.keycards ?? maze?.keycards,
        hidingSpots,
        excludedCells: options.excludedCells,
        placedProps: props,
      })
      result.push(...grateFallback)
    }
    return result
  }

  if (maze?.hazardDecoys) {
    pushMap(maze.hazardDecoys.byLayer || maze.hazardDecoys)
    return result
  }

  const sandboxConfig = maze?.sandboxConfig || null
  const decoysEnabled =
    !sandboxConfig ||
    isSandboxItemEnabled(
      sandboxConfig,
      SANDBOX_CATEGORY_IDS.ENVIRONMENTAL_OBJECTS,
      ENVIRONMENTAL_OBJECT_TYPES.HAZARD_DECOYS
    )
  if (!decoysEnabled) {
    return result
  }

  // Standalone fallback
  const baseExcluded = Array.isArray(hidingSpots) ? [...hidingSpots] : []
  const grateDecoys = Array.isArray(options.floorGrateDecoys)
    ? options.floorGrateDecoys
    : placeFloorGrateDecoys(maze, {
        hazards,
        collectibles,
        keycards: options.keycards ?? maze?.keycards,
        hidingSpots,
        excludedCells: options.excludedCells,
        placedProps: props,
      })
  const excl1 = [...baseExcluded, ...grateDecoys]
  const wallDecoys = placeWallCollapseDecoys(maze, {
    hazards,
    collectibles,
    keycards: options.keycards ?? maze?.keycards,
    excludedCells: excl1,
    placedProps: props,
  })
  const elecDecoys = placeElectricalWiringDecoys(maze, {
    hazards,
    collectibles,
    keycards: options.keycards ?? maze?.keycards,
    excludedCells: [...excl1, ...wallDecoys],
    placedProps: props,
  })
  const steamDecoys = placeSteamPipeDecoys(maze, {
    hazards,
    collectibles,
    keycards: options.keycards ?? maze?.keycards,
    excludedCells: [...excl1, ...wallDecoys, ...elecDecoys],
    placedProps: props,
  })

  result.push(...grateDecoys, ...wallDecoys, ...elecDecoys, ...steamDecoys)
  return result
}

function buildFloorExclusionContext(maze, options = {}, resolvedHazards = []) {
  const grid = maze?.grid
  const rows = grid?.length || 0
  const cols = grid?.[0]?.length || 0
  const boxes = []

  // 1) Walls, pilaster plinths, and Stage 1 wall-base floor chip reach (0.135m)
  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      if (grid[r][c] !== CELL_TYPES.WALL) continue
      const wp = gridToWorld(r, c, maze)
      if (!wp) continue
      const isEvenNode = r % 2 === 0 && c % 2 === 0
      const margin = isEvenNode ? FLOOR_PILASTER_SKIRT_MARGIN : FLOOR_WALL_SKIRT_MARGIN
      addFloorExclusionBox(
        boxes,
        wp.x - CELL_HALF - margin,
        wp.x + CELL_HALF + margin,
        wp.z - CELL_HALF - margin,
        wp.z + CELL_HALF + margin,
        isEvenNode ? 'wall_pilaster_skirt' : 'wall_skirt'
      )
    }
  }

  // 2) Start & exit elevator platforms, beveled ramps, cabin bulkheads & columns
  for (const anchor of [maze?.start, maze?.exit]) {
    if (!anchor || !Number.isInteger(anchor.row) || !Number.isInteger(anchor.col)) continue
    const aw = gridToWorld(anchor.row, anchor.col, maze)
    if (!aw) continue
    addFloorExclusionBox(
      boxes,
      aw.x - CELL_HALF - 0.14,
      aw.x + CELL_HALF + 0.14,
      aw.z - CELL_HALF - 0.14,
      aw.z + CELL_HALF + 0.14,
      'elevator_cell'
    )
  }

  // 3) Resolve gameplay metadata collections
  const hazards = Array.isArray(options.hazards)
    ? options.hazards
    : Array.isArray(resolvedHazards)
      ? resolvedHazards
      : Array.isArray(maze?.hazards)
        ? maze.hazards
        : placeHazards(maze)

  const collectibles = options.collectibles ?? maze?.collectibles
  const keycards = options.keycards ?? maze?.keycards

  const hidingSpots = Array.isArray(options.hidingSpots)
    ? options.hidingSpots
    : Array.isArray(maze?.hidingSpots)
      ? maze.hidingSpots
      : placeHidingSpots(maze, { hazards, collectibles, keycards })

  const props = Array.isArray(options.props)
    ? options.props
    : Array.isArray(options.placedProps)
      ? options.placedProps
      : Array.isArray(maze?.environmentalProps)
        ? maze.environmentalProps
        : placeEnvironmentalProps(maze, {
            hazards,
            collectibles,
            keycards,
            hidingSpots,
            excludedCells: options.excludedCells,
            density: options.propDensity,
            count: options.propCount,
          })

  const decoys = collectAllDecoysForFloor(options, maze, hazards, collectibles, hidingSpots, props)

  // 4) Floor cutouts (collapsing drain grates, intact drain grate decoys, floor hatch shafts)
  const grateDecoyList = decoys.filter(
    (d) => d && (d.decoyLayer === 'floorGrateDecoys' || (typeof d.id === 'string' && d.id.startsWith('floor-grate')))
  )
  const floorCutouts = Array.isArray(options.floorCutouts)
    ? options.floorCutouts
    : [
        ...resolveFloorGrateCutouts(maze, { hazards, decoys: grateDecoyList }),
        ...resolveFloorHatchCutouts(maze, { hidingSpots }),
      ]

  for (let i = 0; i < floorCutouts.length; i += 1) {
    const cut = floorCutouts[i]
    if (!cut) continue
    addFloorExclusionBox(
      boxes,
      cut.minX - 0.22,
      cut.maxX + 0.22,
      cut.minZ - 0.22,
      cut.maxZ + 0.22,
      `cutout:${cut.kind || 'floor'}`
    )
  }

  // 5) Explicit excludedCells
  if (options.excludedCells) {
    const entries =
      options.excludedCells instanceof Set
        ? Array.from(options.excludedCells)
        : Array.isArray(options.excludedCells)
          ? options.excludedCells
          : []
    for (let i = 0; i < entries.length; i += 1) {
      const entry = entries[i]
      let er = null
      let ec = null
      if (typeof entry === 'string') {
        const parts = entry.split(',')
        er = Number(parts[0])
        ec = Number(parts[1])
      } else if (entry && Number.isInteger(entry.row) && Number.isInteger(entry.col)) {
        er = entry.row
        ec = entry.col
      }
      if (Number.isInteger(er) && Number.isInteger(ec)) {
        const ew = gridToWorld(er, ec, maze)
        if (ew) {
          addFloorExclusionBox(
            boxes,
            ew.x - CELL_HALF,
            ew.x + CELL_HALF,
            ew.z - CELL_HALF,
            ew.z + CELL_HALF,
            'excluded_cell'
          )
        }
      }
    }
  }

  // 6) Collectibles & keycards pickup floor clearance
  const registerPickup = (item, kind) => {
    if (!item) return
    let ix = Number.isFinite(item.x) ? item.x : null
    let iz = Number.isFinite(item.z) ? item.z : null
    if (ix === null || iz === null) {
      if (!Number.isInteger(item.row) || !Number.isInteger(item.col)) return
      const iw = gridToWorld(item.row, item.col, maze)
      if (!iw) return
      ix = iw.x
      iz = iw.z
    }
    addFloorExclusionBox(boxes, ix - 0.68, ix + 0.68, iz - 0.68, iz + 0.68, kind)
  }

  if (Array.isArray(collectibles)) {
    for (let i = 0; i < collectibles.length; i += 1) registerPickup(collectibles[i], 'collectible')
  } else if (collectibles && typeof collectibles === 'object') {
    for (const key of ['items', 'coins', 'powerUps']) {
      if (Array.isArray(collectibles[key])) {
        for (let i = 0; i < collectibles[key].length; i += 1) {
          registerPickup(collectibles[key][i], `collectible:${key}`)
        }
      }
    }
  }
  if (Array.isArray(keycards)) {
    for (let i = 0; i < keycards.length; i += 1) registerPickup(keycards[i], 'keycard')
  }

  // 7) Environmental props (debris_pile, lockers, furniture, crates, barrels, electrical_panel, etc.)
  for (let i = 0; i < props.length; i += 1) {
    const prop = props[i]
    if (!prop) continue
    let px = Number.isFinite(prop.x) ? prop.x : null
    let pz = Number.isFinite(prop.z) ? prop.z : null
    if (px === null || pz === null) {
      if (!Number.isInteger(prop.row) || !Number.isInteger(prop.col)) continue
      const cw = gridToWorld(prop.row, prop.col, maze)
      if (!cw) continue
      px = cw.x + (prop.offsetX || 0)
      pz = cw.z + (prop.offsetZ || 0)
    }
    const yaw = prop.rotationYaw || 0
    const scale = Number.isFinite(prop.scale) && prop.scale > 0 ? prop.scale : 1
    const cos = Math.cos(yaw)
    const sin = Math.sin(yaw)

    const rawShapes =
      Array.isArray(prop.validationShapes) && prop.validationShapes.length > 0
        ? prop.validationShapes
        : Array.isArray(prop.shapes) && prop.shapes.length > 0
          ? prop.shapes
          : Array.isArray(PROP_COLLIDER_SPECS?.[prop.type]) && PROP_COLLIDER_SPECS[prop.type].length > 0
            ? PROP_COLLIDER_SPECS[prop.type]
            : null

    if (rawShapes) {
      for (let s = 0; s < rawShapes.length; s += 1) {
        const sh = rawShapes[s]
        if (!sh) continue
        const lcx = (sh.cx ?? sh.x ?? 0) * scale
        const lcz = (sh.cz ?? sh.z ?? 0) * scale
        const wcx = px + lcx * cos + lcz * sin
        const wcz = pz - lcx * sin + lcz * cos
        const pad = 0.15
        if (sh.kind === 'circle' || Number.isFinite(sh.radius)) {
          const r = (sh.radius || 0.45) * scale + pad
          addFloorExclusionBox(boxes, wcx - r, wcx + r, wcz - r, wcz + r, `prop:${prop.type}`)
        } else {
          const hw = (sh.halfW || (sh.width ? sh.width * 0.5 : 0.42)) * scale + pad
          const hd = (sh.halfD || (sh.depth ? sh.depth * 0.5 : 0.42)) * scale + pad
          addFloorOrientedBox(boxes, wcx, wcz, yaw + (sh.yaw || 0), -hw, hw, -hd, hd, `prop:${prop.type}`)
        }
      }
    } else {
      const pSpec = PROP_PLACEMENT_SPECS?.[prop.type]
      const hw = (pSpec?.halfWidth || 0.48) * scale + 0.16
      const hb = (pSpec?.halfDepthBack || 0.36) * scale + 0.16
      const hf = (pSpec?.halfDepthFront || 0.36) * scale + 0.16
      addFloorOrientedBox(boxes, px, pz, yaw, -hw, hw, -hb, hf, `prop:${prop.type || 'generic'}`)
    }

    const addPropDecorOBB = (lx, lz, lyaw, hw, hd, decorKind) => {
      if (!Number.isFinite(lx) || !Number.isFinite(lz)) return
      const wcx = px + (lx * cos + lz * sin) * scale
      const wcz = pz + (-lx * sin + lz * cos) * scale
      addFloorOrientedBox(
        boxes,
        wcx,
        wcz,
        yaw + (Number.isFinite(lyaw) ? lyaw : 0),
        -hw * scale - 0.14,
        hw * scale + 0.14,
        -hd * scale - 0.14,
        hd * scale + 0.14,
        `prop:${prop.type}:${decorKind}`
      )
    }

    if (prop.spillPlacement) {
      const sp = prop.spillPlacement
      if (Array.isArray(sp.clusters)) {
        for (let cIdx = 0; cIdx < sp.clusters.length; cIdx += 1) {
          const cl = sp.clusters[cIdx]
          if (cl) addPropDecorOBB(cl.lx, cl.lz, cl.yaw, 0.42, 0.42, 'spill_cluster')
        }
      } else if (Number.isFinite(sp.lx) && Number.isFinite(sp.lz)) {
        addPropDecorOBB(sp.lx, sp.lz, sp.yaw, sp.halfW || 0.34, sp.halfD || 0.3, 'spill')
      }
    }
    if (prop.detachedLidPlacement) {
      const dl = prop.detachedLidPlacement
      addPropDecorOBB(dl.lx, dl.lz, dl.yaw, dl.halfW || 0.34, dl.halfD || 0.32, 'lid')
    }
    if (Array.isArray(prop.detachedPlankPlacements)) {
      for (let pIdx = 0; pIdx < prop.detachedPlankPlacements.length; pIdx += 1) {
        const dp = prop.detachedPlankPlacements[pIdx]
        if (dp) addPropDecorOBB(dp.lx, dp.lz, dp.yaw, 0.28, 0.12, 'plank')
      }
    }
    if (prop.splinterPlacement) {
      const sp = prop.splinterPlacement
      addPropDecorOBB(sp.lx, sp.lz, sp.yaw, 0.2, 0.18, 'splinter')
    }
    if (prop.detachedPlatformPlacement) {
      const dp = prop.detachedPlatformPlacement
      addPropDecorOBB(dp.lx, dp.lz, dp.yaw, dp.halfW || 0.44, dp.halfD || 0.34, 'platform')
    }
  }

  // 8) Hiding spots (oriented footprints + entry/threshold aprons)
  for (let i = 0; i < hidingSpots.length; i += 1) {
    const spot = hidingSpots[i]
    if (!spot) continue
    const cfg = HIDING_SPOT_CONFIG?.[spot.type]?.placement
    let sx = Number.isFinite(spot.x) ? spot.x : null
    let sz = Number.isFinite(spot.z) ? spot.z : null
    const yaw = spot.wallYaw || 0
    if (sx === null || sz === null) {
      if (!Number.isInteger(spot.row) || !Number.isInteger(spot.col)) continue
      const cw = gridToWorld(spot.row, spot.col, maze)
      if (!cw) continue
      const worldSpot = localToWorldSpotOffset(
        cw.x,
        cw.z,
        yaw,
        spot.localOffset?.x || 0,
        spot.localOffset?.z || 0
      )
      sx = worldSpot.x
      sz = worldSpot.z
    }
    const hw = (cfg?.halfWidth || 0.72) + 0.18
    const hb = (cfg?.halfDepthBack || 0.45) + 0.16
    const hf = (cfg?.halfDepthFront || 0.45) + 0.2
    addFloorOrientedBox(boxes, sx, sz, yaw, -hw, hw, -hb, hf, `hiding:${spot.type}`)

    if (cfg?.entryLocal && Number.isFinite(cfg.entryLocal.x) && Number.isFinite(cfg.entryLocal.z)) {
      const ex = cfg.entryLocal.x
      const ez = cfg.entryLocal.z
      addFloorOrientedBox(
        boxes,
        sx,
        sz,
        yaw,
        ex - 0.46,
        ex + 0.46,
        ez - 0.46,
        ez + 0.46,
        `hiding_entry:${spot.type}`
      )
    }
  }

  // 9) Hazards & decoys (floor apertures, aftermath rubble, water puddles, fallen rigs, wall risers)
  const registerFloorHazardOrDecoy = (item, isDecoy) => {
    if (!item || !Number.isInteger(item.row) || !Number.isInteger(item.col)) return
    const cw = gridToWorld(item.row, item.col, maze)
    if (!cw) return
    const type = item.type || ''
    const id = typeof item.id === 'string' ? item.id : ''
    const tag = isDecoy ? `decoy:${id || type}` : `hazard:${type}`

    if (type === 'collapsing_floor_grate' || id.startsWith('floor-grate')) {
      const lx = item.localPitOffset?.x || 0
      const lz = item.localPitOffset?.z || 0
      const hw = (item.frameOuterHalfW || 0.67) + 0.2
      const hd = (item.frameOuterHalfD || 0.73) + 0.2
      addFloorOrientedBox(boxes, cw.x + lx, cw.z + lz, item.grateYaw || 0, -hw, hw, -hd, hd, tag)
    } else if (type === 'rotten_furniture_collapse') {
      const minX = (item.minLocalX ?? -2.6) - 0.18
      const maxX = (item.maxLocalX ?? 2.6) + 0.18
      addFloorOrientedBox(boxes, cw.x, cw.z, item.wallYaw || 0, minX, maxX, -2.02, 1.84, tag)
    } else if (type === 'wall_collapse' || id.startsWith('wall-collapse')) {
      const maxZ = isDecoy ? -1.32 : 0.36
      addFloorOrientedBox(boxes, cw.x, cw.z, item.wallYaw || 0, -1.78, 1.78, -2.04, maxZ, tag)
    } else if (type === 'ceiling_collapse' || id.startsWith('ceiling-collapse')) {
      if (!isDecoy) {
        const hw = (item.rubbleHalfW || 1.84) + 0.16
        const minZ = (item.rubbleMinLocalZ ?? -(item.rubbleHalfD || 1.84)) - 0.16
        const maxZ = (item.rubbleMaxLocalZ ?? (item.rubbleHalfD || 1.84)) + 0.16
        addFloorOrientedBox(boxes, cw.x, cw.z, item.collapseYaw || 0, -hw, hw, minZ, maxZ, tag)
      }
    } else if (type === 'falling_water_tank' || id.startsWith('water-tank')) {
      if (!isDecoy) {
        const surgeLen = Number.isFinite(item.surgeLength) ? item.surgeLength : 2.55
        const surgeHW = Number.isFinite(item.surgeHalfWidth) ? item.surgeHalfWidth : 1.05
        const hw = Math.max(1.68, surgeHW + 0.35)
        const maxZ = Math.max(1.88, surgeLen + 0.18)
        addFloorOrientedBox(boxes, cw.x, cw.z, item.tankYaw || 0, -hw, hw, -1.35, maxZ, tag)
      }
    } else if (type === 'falling_suspended_machinery' || id.startsWith('suspended-machinery')) {
      if (!isDecoy) {
        addFloorOrientedBox(boxes, cw.x, cw.z, item.machineryYaw || 0, -1.88, 1.88, -1.05, 1.68, tag)
      }
    } else if (type === 'ventilation_duct_collapse' || id.startsWith('ventilation-duct')) {
      if (!isDecoy) {
        addFloorOrientedBox(boxes, cw.x, cw.z, item.ductYaw || 0, -1.88, 1.88, -1.05, 1.78, tag)
      }
    } else if (type === 'falling_pipes_fixtures' || id.startsWith('falling-pipes')) {
      if (!isDecoy) {
        const hw = (item.aftermathHalfW || 1.92) + 0.14
        addFloorOrientedBox(boxes, cw.x, cw.z, item.pipeYaw || 0, -hw, hw, -0.88, 0.88, tag)
      }
    } else if (type === 'steam_pipe_burst' || id.startsWith('steam-pipe')) {
      const lineZ = item.mountType === 'ceiling' ? -1.24 : -1.8
      addFloorOrientedBox(boxes, cw.x, cw.z, item.steamYaw || 0, -1.25, 1.25, lineZ - 0.28, lineZ + 0.48, tag)
    } else if (type === 'exposed_electrical_wiring' || id.startsWith('electrical-wiring')) {
      if (item.mountType !== 'ceiling') {
        addFloorOrientedBox(boxes, cw.x, cw.z, item.wallYaw || 0, -1.08, 1.08, -2.04, -1.35, tag)
      }
      if (!isDecoy) {
        const minLX = (item.dangerMinLocalX ?? -1.35) - 0.12
        const maxLX = (item.dangerMaxLocalX ?? 1.35) + 0.12
        const minLZ = (item.dangerMinLocalZ ?? -1.8) - 0.12
        const maxLZ = (item.dangerMaxLocalZ ?? 1.2) + 0.12
        addFloorOrientedBox(boxes, cw.x, cw.z, item.wallYaw || 0, minLX, maxLX, minLZ, maxLZ, tag)
      }
    }
  }

  for (let i = 0; i < hazards.length; i += 1) {
    registerFloorHazardOrDecoy(hazards[i], false)
  }
  for (let i = 0; i < decoys.length; i += 1) {
    registerFloorHazardOrDecoy(decoys[i], true)
  }

  return {
    exclusionBoxes: boxes,
    exclusionHash: createBoxSpatialHash(boxes),
  }
}

function emitFloorPolygonRingBridge(
  acc,
  outerPoly,
  innerPoly,
  floorPlane,
  outerDepths,
  innerDepths,
  outerTone,
  innerTone
) {
  const n = outerPoly.length
  if (n < 3 || innerPoly.length !== n) return
  const upDir = { x: 0, y: 1, z: 0 }
  for (let i = 0; i < n; i += 1) {
    const next = (i + 1) % n
    const oA = outerPoly[i]
    const oB = outerPoly[next]
    const iA = innerPoly[i]
    const iB = innerPoly[next]
    const dOA = Array.isArray(outerDepths) ? outerDepths[i] : outerDepths
    const dOB = Array.isArray(outerDepths) ? outerDepths[next] : outerDepths
    const dIA = Array.isArray(innerDepths) ? innerDepths[i] : innerDepths
    const dIB = Array.isArray(innerDepths) ? innerDepths[next] : innerDepths

    const wOA = toPlaneWorld(floorPlane, oA.t, oA.y, dOA)
    const wOB = toPlaneWorld(floorPlane, oB.t, oB.y, dOB)
    const wIB = toPlaneWorld(floorPlane, iB.t, iB.y, dIB)
    const wIA = toPlaneWorld(floorPlane, iA.t, iA.y, dIA)
    const uvOA = computePlaneWorldUv(wOA, floorPlane)
    const uvOB = computePlaneWorldUv(wOB, floorPlane)
    const uvIB = computePlaneWorldUv(wIB, floorPlane)
    const uvIA = computePlaneWorldUv(wIA, floorPlane)
    const tri1AreaUV = Math.abs((oB.t - oA.t) * (iB.y - oA.y) - (oB.y - oA.y) * (iB.t - oA.t))
    if (tri1AreaUV > 1e-4) {
      addTriangle(
        acc,
        wOA[0], wOA[1], wOA[2],
        wOB[0], wOB[1], wOB[2],
        wIB[0], wIB[1], wIB[2],
        uvOA, uvOB, uvIB,
        outerTone, outerTone, innerTone,
        upDir
      )
    }
    const tri2AreaUV = Math.abs((iB.t - oA.t) * (iA.y - oA.y) - (iB.y - oA.y) * (iA.t - oA.t))
    if (tri2AreaUV > 1e-4) {
      addTriangle(
        acc,
        wOA[0], wOA[1], wOA[2],
        wIB[0], wIB[1], wIB[2],
        wIA[0], wIA[1], wIA[2],
        uvOA, uvIB, uvIA,
        outerTone, innerTone, innerTone,
        upDir
      )
    }
  }
}

function emitFloorAggregateNodules(
  acc,
  centerU,
  centerV,
  spanU,
  spanV,
  baseY,
  maxY,
  floorPlane,
  rng,
  count
) {
  const safeBase = clampFloorY(baseY)
  const safeMax = clampFloorY(maxY)
  const nTone = [0.76, 0.79, 0.84]
  const nBase = [0.54, 0.57, 0.62]
  let emitted = 0
  for (let n = 0; n < count; n += 1) {
    const nu = centerU + (rng() - 0.5) * spanU * 0.64
    const nv = centerV + (rng() - 0.5) * spanV * 0.64
    const nr = 0.015 + rng() * 0.022
    const ang = rng() * Math.PI * 2
    const peakY = clampFloorY(safeBase + 0.0028 + rng() * (safeMax - safeBase))
    const pL = toPlaneWorld(floorPlane, nu + Math.cos(ang) * nr, nv + Math.sin(ang) * nr, safeBase)
    const pR = toPlaneWorld(floorPlane, nu + Math.cos(ang + 2.1) * nr, nv + Math.sin(ang + 2.1) * nr, safeBase)
    const pT = toPlaneWorld(floorPlane, nu + Math.cos(ang + 4.3) * nr, nv + Math.sin(ang + 4.3) * nr, safeBase)
    const pPeak = toPlaneWorld(floorPlane, nu + (rng() - 0.5) * nr * 0.3, nv + (rng() - 0.5) * nr * 0.3, peakY)
    addTriangle(acc, pL[0], pL[1], pL[2], pR[0], pR[1], pR[2], pPeak[0], pPeak[1], pPeak[2], [0, 0], [0.2, 0], [0.1, 0.2], nBase, nBase, nTone, { x: 0.35, y: 0.9, z: 0 })
    addTriangle(acc, pR[0], pR[1], pR[2], pT[0], pT[1], pT[2], pPeak[0], pPeak[1], pPeak[2], [0.2, 0], [0.1, 0.2], [0.1, 0.1], nBase, nBase, nTone, { x: 0, y: 0.9, z: 0.35 })
    addTriangle(acc, pT[0], pT[1], pT[2], pL[0], pL[1], pL[2], pPeak[0], pPeak[1], pPeak[2], [0.1, 0.2], [0, 0], [0.1, 0.1], nBase, nBase, nTone, { x: -0.35, y: 0.9, z: -0.2 })
    emitted += 1
  }
  return emitted
}

function emitFloorCrackPath(crackAcc, spallAcc, cavityAcc, floorPlane, rng, baseTone, spec) {
  const {
    startU,
    startV,
    angle,
    segments,
    stepLenMin,
    stepLenMax,
    baseHalfW,
    minU,
    maxU,
    minV,
    maxV,
    kinkStrength = 0.92,
    chipProbability = 0.28,
    interruptionChance = 0,
  } = spec

  let curU = clamp(startU, minU, maxU)
  let curV = clamp(startV, minV, maxV)
  let curAng = angle
  const pts = [{ t: curU, y: curV, gapBefore: false }]

  for (let i = 0; i < segments; i += 1) {
    const isSharpKink = rng() < 0.38
    const delta = isSharpKink
      ? (rng() < 0.5 ? -1 : 1) * (0.45 + rng() * kinkStrength * 0.62)
      : (rng() - 0.5) * 0.52
    curAng += delta

    // Natural en-echelon hairline interruption + lateral step-over for realistic concrete fractures
    let gapBefore = false
    if (interruptionChance > 0 && i >= 2 && i < segments - 1 && rng() < interruptionChance) {
      const skipDist = 0.045 + rng() * 0.065
      const latShift = (rng() < 0.5 ? -1 : 1) * (0.025 + rng() * 0.045)
      const perpU = -Math.sin(curAng)
      const perpV = Math.cos(curAng)
      const jumpU = clamp(curU + Math.cos(curAng) * skipDist + perpU * latShift, minU, maxU)
      const jumpV = clamp(curV + Math.sin(curAng) * skipDist + perpV * latShift, minV, maxV)
      if (Math.hypot(jumpU - curU, jumpV - curV) > 0.02) {
        curU = jumpU
        curV = jumpV
        gapBefore = true
      }
    }

    const step = lerp(stepLenMin, stepLenMax, rng())
    const nextU = clamp(curU + Math.cos(curAng) * step, minU, maxU)
    const nextV = clamp(curV + Math.sin(curAng) * step, minV, maxV)
    if (Math.hypot(nextU - curU, nextV - curV) > 0.015) {
      curU = nextU
      curV = nextV
      pts.push({ t: curU, y: curV, gapBefore })
    }
    if (curU <= minU + 0.01 || curU >= maxU - 0.01 || curV <= minV + 0.01 || curV >= maxV - 0.01) {
      if (rng() < 0.58) break
      curAng += Math.PI * (0.4 + rng() * 0.35)
    }
  }

  if (pts.length < 2) return pts

  const upDir = { x: 0, y: 1, z: 0 }
  const crackToneDark = [0.64, 0.68, 0.74]
  const crackToneEdge = [0.9, 0.93, 0.97]
  const lipTone = [baseTone[0] * 0.96, baseTone[1] * 0.97, baseTone[2] * 0.99]
  const microCavityTone = [0.58, 0.61, 0.67]

  const widths = pts.map((_, idx) => {
    const u = idx / (pts.length - 1)
    if (idx === pts.length - 1) return 0.0014
    const rootBoost = idx === 0 ? 0.9 : 1.0
    const decay = Math.pow(1 - u, 0.6)
    const pulse = 0.65 + rng() * 0.68
    return clamp(baseHalfW * rootBoost * decay * pulse, 0.0022, 0.023)
  })

  for (let i = 0; i < pts.length - 1; i += 1) {
    const a = pts[i]
    const b = pts[i + 1]
    if (b.gapBefore) continue

    const du = b.t - a.t
    const dv = b.y - a.y
    const len = Math.hypot(du, dv)
    if (len < 1e-4) continue

    const perpU = -dv / len
    const perpV = du / len
    const wA = widths[i]
    const wB = widths[i + 1]

    const depthCrevice = clampFloorY(0.0062)
    const depthEdge = clampFloorY(0.0024)

    const aL = toPlaneWorld(floorPlane, a.t - perpU * wA, a.y - perpV * wA, depthEdge)
    const aR = toPlaneWorld(floorPlane, a.t + perpU * wA, a.y + perpV * wA, depthEdge)
    const bL = toPlaneWorld(floorPlane, b.t - perpU * wB, b.y - perpV * wB, depthEdge)
    const bR = toPlaneWorld(floorPlane, b.t + perpU * wB, b.y + perpV * wB, depthEdge)
    const aM = toPlaneWorld(floorPlane, a.t, a.y, depthCrevice)
    const bM = toPlaneWorld(floorPlane, b.t, b.y, depthCrevice)

    addQuad(
      crackAcc,
      aL, aM, bM, bL,
      [0, 0], [0.5, 0], [0.5, 1], [0, 1],
      crackToneEdge, crackToneDark, crackToneDark, crackToneEdge,
      upDir
    )
    addQuad(
      crackAcc,
      aM, aR, bR, bM,
      [0.5, 0], [1, 0], [1, 1], [0.5, 1],
      crackToneDark, crackToneEdge, crackToneEdge, crackToneDark,
      upDir
    )

    if (spallAcc && i > 0 && i < pts.length - 2 && rng() < chipProbability) {
      const side = rng() < 0.5 ? -1 : 1
      const wMax = Math.max(wA, wB)
      const lipU0 = clamp(a.t + perpU * side * wMax * 0.72, minU, maxU)
      const lipV0 = clamp(a.y + perpV * side * wMax * 0.72, minV, maxV)
      const lipU1 = clamp(b.t + perpU * side * wMax * 0.72, minU, maxU)
      const lipV1 = clamp(b.y + perpV * side * wMax * 0.72, minV, maxV)
      const peakOut = 0.028 + rng() * 0.048
      const outerU = clamp((lipU0 + lipU1) * 0.5 + perpU * side * peakOut, minU, maxU)
      const outerV = clamp((lipV0 + lipV1) * 0.5 + perpV * side * peakOut, minV, maxV)
      const ridgeY = clampFloorY(0.0076 + rng() * 0.0044)

      const pLip0 = toPlaneWorld(floorPlane, lipU0, lipV0, ridgeY)
      const pLip1 = toPlaneWorld(floorPlane, lipU1, lipV1, ridgeY)
      const pOut = toPlaneWorld(floorPlane, outerU, outerV, clampFloorY(0.0022))
      const chipArea2D = Math.abs((lipU1 - outerU) * (lipV0 - outerV) - (lipV1 - outerV) * (lipU0 - outerU))
      if (chipArea2D > 1e-4) {
        addTriangle(
          spallAcc,
          pOut[0], pOut[1], pOut[2],
          pLip1[0], pLip1[1], pLip1[2],
          pLip0[0], pLip0[1], pLip0[2],
          computePlaneWorldUv(pOut, floorPlane),
          computePlaneWorldUv(pLip1, floorPlane),
          computePlaneWorldUv(pLip0, floorPlane),
          lipTone, lipTone, lipTone,
          upDir
        )
        if (rng() < 0.35 && cavityAcc) {
          const midU = (lipU0 + outerU) * 0.5
          const midV = (lipV0 + outerV) * 0.5
          const microArea2D = Math.abs((lipU1 - lipU0) * (midV - lipV0) - (lipV1 - lipV0) * (midU - lipU0))
          if (microArea2D > 1e-4) {
            const pMid = toPlaneWorld(floorPlane, midU, midV, clampFloorY(0.0052))
            addTriangle(
              cavityAcc,
              pLip0[0], pLip0[1], pLip0[2],
              pLip1[0], pLip1[1], pLip1[2],
              pMid[0], pMid[1], pMid[2],
              [0, 0], [0.2, 0], [0.1, 0.2],
              microCavityTone, microCavityTone, microCavityTone,
              upDir
            )
          }
        }
      }
    }
  }

  return pts
}

/**
 * Floor Family A: Slab Expansion-Joint Spalling
 * Interrupted uneven spall channels tracking facility 2m/4m slab joint seams with
 * jagged alternating edge chipping, stepped shallow aggregate exposure, broken bridge
 * gaps linked by kinked joint cracks, and diagonal feather hairlines.
 */
function emitFloorSlabExpansionJointSpall(
  spallAcc,
  cavityAcc,
  crackAcc,
  floorPlane,
  rng,
  baseTone,
  spec
) {
  const { centerU, centerV, totalLen, halfBand, alongU, minU, maxU, minV, maxV } = spec
  const dirU = alongU ? 1 : 0
  const dirV = alongU ? 0 : 1
  const latU = alongU ? 0 : 1
  const latV = alongU ? 1 : 0
  const cosYaw = dirU
  const sinYaw = dirV

  const lobeCount = clamp(Math.floor(totalLen / 0.52), 2, 4)
  const rimTone = [baseTone[0] * 1.03, baseTone[1] * 1.03, baseTone[2] * 1.02]
  const bedTone = [baseTone[0] * 0.72, baseTone[1] * 0.75, baseTone[2] * 0.8]
  const coreTone = [0.58, 0.61, 0.67]

  let nodules = 0
  let prevEnd = null

  for (let lIdx = 0; lIdx < lobeCount; lIdx += 1) {
    const fracA = lIdx / lobeCount - 0.5
    const fracB = (lIdx + 1) / lobeCount - 0.5
    const alongC = (fracA + fracB) * 0.5 * totalLen + (rng() - 0.5) * 0.08
    const lobeHalfLen = (totalLen / lobeCount) * (0.33 + rng() * 0.13)
    const lobeHalfW = halfBand * (0.64 + rng() * 0.52)
    const sideBias = (rng() - 0.5) * halfBand * 0.28

    const lcU = centerU + alongC * dirU + sideBias * latU
    const lcV = centerV + alongC * dirV + sideBias * latV

    const segSteps = 4 + Math.floor(rng() * 3)
    const topPts = []
    const botPts = []
    for (let s = 0; s <= segSteps; s += 1) {
      const uFrac = s / segSteps
      const along = lerp(-lobeHalfLen, lobeHalfLen, uFrac)
      const endPinch = s === 0 || s === segSteps ? 0.25 + rng() * 0.25 : 0.62 + rng() * 0.66
      const toothBias = s % 2 === 0 ? 1.15 : 0.72
      const wTop = lobeHalfW * endPinch * toothBias * (0.72 + rng() * 0.55)
      const wBot = -lobeHalfW * endPinch * (s % 2 === 1 ? 1.18 : 0.74) * (0.72 + rng() * 0.55)
      topPts.push({
        t: lcU + along * cosYaw - wTop * sinYaw,
        y: lcV + along * sinYaw + wTop * cosYaw,
      })
      botPts.push({
        t: lcU + along * cosYaw - wBot * sinYaw,
        y: lcV + along * sinYaw + wBot * cosYaw,
      })
    }

    const lobePoly = fitPolygonInBounds([...botPts, ...topPts.reverse()], minU, maxU, minV, maxV)
    if (lobePoly.length < 4) continue

    const { inner } = buildEccentricContainedPolygon(
      lobePoly,
      rng,
      0.34 + rng() * 0.32,
      rng() < 0.5 ? 0.34 : 0.66,
      0.42,
      0.72
    )
    const innerValid = ensureCCW2D(inner)
    const outerY = lobePoly.map(() => clampFloorY(0.0022))
    const ridgeY = lobePoly.map(() => clampFloorY(0.0086 + rng() * 0.0046))

    if (innerValid.length === lobePoly.length) {
      emitFloorPolygonRingBridge(
        spallAcc,
        lobePoly,
        innerValid,
        floorPlane,
        outerY,
        ridgeY,
        bedTone,
        rimTone
      )
      emitPlanePolygonSurface(
        cavityAcc,
        innerValid,
        floorPlane,
        clampFloorY(0.0054),
        null,
        coreTone,
        bedTone
      )
      const bb = getPolygonBounds2D(innerValid)
      nodules += emitFloorAggregateNodules(
        cavityAcc,
        (bb.minT + bb.maxT) * 0.5,
        (bb.minY + bb.maxY) * 0.5,
        Math.max(0.06, bb.maxT - bb.minT),
        Math.max(0.06, bb.maxY - bb.minY),
        0.0056,
        0.0124,
        floorPlane,
        rng,
        1 + Math.floor(rng() * 2)
      )
    } else {
      emitPlanePolygonSurface(
        spallAcc,
        lobePoly,
        floorPlane,
        clampFloorY(0.0078),
        null,
        bedTone,
        rimTone
      )
    }

    const curStart = {
      t: clamp(lcU - lobeHalfLen * dirU, minU, maxU),
      y: clamp(lcV - lobeHalfLen * dirV, minV, maxV),
    }
    const curEnd = {
      t: clamp(lcU + lobeHalfLen * dirU, minU, maxU),
      y: clamp(lcV + lobeHalfLen * dirV, minV, maxV),
    }
    if (prevEnd) {
      const gapAng = Math.atan2(curStart.y - prevEnd.y, curStart.t - prevEnd.t)
      emitFloorCrackPath(crackAcc, spallAcc, cavityAcc, floorPlane, rng, baseTone, {
        startU: prevEnd.t,
        startV: prevEnd.y,
        angle: gapAng,
        segments: 3,
        stepLenMin: 0.055,
        stepLenMax: 0.12,
        baseHalfW: 0.0085 + rng() * 0.0045,
        minU,
        maxU,
        minV,
        maxV,
        kinkStrength: 0.5,
        chipProbability: 0.22,
      })
    }
    prevEnd = curEnd

    // Cross-joint diagonal tension crack splitting into adjacent slab bay
    if (rng() < 0.7) {
      const sideSign = rng() < 0.5 ? 1 : -1
      const baseAngle = alongU ? sideSign * Math.PI * 0.5 : sideSign > 0 ? 0 : Math.PI
      emitFloorCrackPath(crackAcc, spallAcc, null, floorPlane, rng, baseTone, {
        startU: clamp(lcU + (rng() - 0.5) * lobeHalfLen * dirU, minU, maxU),
        startV: clamp(lcV + (rng() - 0.5) * lobeHalfLen * dirV, minV, maxV),
        angle: baseAngle + (rng() - 0.5) * 0.6,
        segments: 3 + Math.floor(rng() * 3),
        stepLenMin: 0.05,
        stepLenMax: 0.115,
        baseHalfW: 0.007 + rng() * 0.004,
        minU,
        maxU,
        minV,
        maxV,
        kinkStrength: 0.72,
        chipProbability: 0.16,
      })
    }
  }

  return { nodules }
}

/**
 * Floor Family B: Angular Surface Flake and Pockmark Pockets
 * Small/medium irregular angular flake losses and shallow multi-depth stepped pockets
 * with jagged asymmetric boundaries, subtle embedded aggregate, and satellite flakes.
 */
function emitFloorFlakePockmark(
  spallAcc,
  cavityAcc,
  crackAcc,
  floorPlane,
  rng,
  baseTone,
  spec
) {
  const { centerU, centerV, halfU, halfV, tiltAngle, minU, maxU, minV, maxV, allowSatellite = false } = spec
  const rimTone = [baseTone[0] * 1.04, baseTone[1] * 1.04, baseTone[2] * 1.02]
  const shelfTone = [baseTone[0] * 0.76, baseTone[1] * 0.78, baseTone[2] * 0.82]
  const coreTone = [0.57, 0.6, 0.66]

  let nodules = 0
  const emitSingleFlake = (cu, cv, hu, hv, ang, withSatelliteExtras) => {
    const rawOuter = buildAngularBreakoutPolygon(rng, cu, cv, hu, hv, ang, {
      mode: rng() < 0.55 ? 'notched_slab' : 'sheared_poly',
    })
    const outerPoly = fitPolygonInBounds(rawOuter, minU, maxU, minV, maxV)
    if (outerPoly.length < 4) return

    const focalU = rng() < 0.5 ? 0.24 + rng() * 0.16 : 0.6 + rng() * 0.16
    const focalV = rng() < 0.5 ? 0.25 + rng() * 0.16 : 0.58 + rng() * 0.16
    const { inner: shelfPoly } = buildEccentricContainedPolygon(
      outerPoly,
      rng,
      focalU,
      focalV,
      0.56,
      0.82
    )
    const { inner: corePoly } = buildEccentricContainedPolygon(
      shelfPoly,
      rng,
      clamp(focalU + (rng() - 0.5) * 0.18, 0.25, 0.75),
      clamp(focalV + (rng() - 0.5) * 0.18, 0.25, 0.75),
      0.34,
      0.66
    )

    const shelfValid = ensureCCW2D(shelfPoly)
    const coreValid = ensureCCW2D(corePoly)
    const yOuter = outerPoly.map(() => clampFloorY(0.0022))
    const yRidge = outerPoly.map(() => clampFloorY(0.0088 + rng() * 0.0046))
    const yCoreEdge = outerPoly.map(() => clampFloorY(0.0056 + rng() * 0.0018))
    const yCoreBed = clampFloorY(0.0052)

    if (shelfValid.length === outerPoly.length && coreValid.length === shelfPoly.length) {
      emitFloorPolygonRingBridge(
        spallAcc,
        outerPoly,
        shelfValid,
        floorPlane,
        yOuter,
        yRidge,
        shelfTone,
        rimTone
      )
      emitFloorPolygonRingBridge(
        spallAcc,
        shelfValid,
        coreValid,
        floorPlane,
        yRidge,
        yCoreEdge,
        rimTone,
        shelfTone
      )
      emitPlanePolygonSurface(cavityAcc, coreValid, floorPlane, yCoreBed, null, coreTone, shelfTone)

      const bb = getPolygonBounds2D(coreValid)
      nodules += emitFloorAggregateNodules(
        cavityAcc,
        (bb.minT + bb.maxT) * 0.5,
        (bb.minY + bb.maxY) * 0.5,
        Math.max(0.06, bb.maxT - bb.minT),
        Math.max(0.06, bb.maxY - bb.minY),
        0.0055,
        0.0126,
        floorPlane,
        rng,
        withSatelliteExtras ? 2 + Math.floor(rng() * 2) : 1 + Math.floor(rng() * 2)
      )
    } else {
      emitPlanePolygonSurface(
        spallAcc,
        outerPoly,
        floorPlane,
        clampFloorY(0.0078),
        null,
        shelfTone,
        rimTone
      )
    }

    if (withSatelliteExtras) {
      const branches = rng() < 0.65 ? 2 : 1
      for (let b = 0; b < branches; b += 1) {
        const corner = outerPoly[Math.floor(rng() * outerPoly.length)]
        const dirAng = Math.atan2(corner.y - cv, corner.t - cu) + (rng() - 0.5) * 0.5
        emitFloorCrackPath(crackAcc, spallAcc, null, floorPlane, rng, baseTone, {
          startU: corner.t,
          startV: corner.y,
          angle: dirAng,
          segments: 3 + Math.floor(rng() * 3),
          stepLenMin: 0.05,
          stepLenMax: 0.115,
          baseHalfW: 0.007 + rng() * 0.0045,
          minU,
          maxU,
          minV,
          maxV,
          kinkStrength: 0.78,
          chipProbability: 0.2,
        })
      }
    }
  }

  emitSingleFlake(centerU, centerV, halfU, halfV, tiltAngle, true)

  if (allowSatellite) {
    const satAng = rng() * Math.PI * 2
    const satDist = Math.max(halfU, halfV) * 0.78 + 0.08
    const satU = clamp(centerU + Math.cos(satAng) * satDist, minU + 0.09, maxU - 0.09)
    const satV = clamp(centerV + Math.sin(satAng) * satDist, minV + 0.09, maxV - 0.09)
    if (Math.hypot(satU - centerU, satV - centerV) > 0.14) {
      emitSingleFlake(
        satU,
        satV,
        clamp(halfU * 0.42, 0.07, 0.16),
        clamp(halfV * 0.42, 0.07, 0.16),
        tiltAngle + (rng() - 0.5) * 1.1,
        false
      )
    }
  }

  return { nodules }
}

/**
 * Floor Family C: Corridor-Corner Impact Fractures
 * Localized angular impact fracture networks anchored near suitable wall-floor perimeter
 * corners (clear of walls, pilasters, and props), with stepped L/wedge spalling and
 * asymmetric radiating/intersecting impact cracks.
 */
function emitFloorCornerImpactFracture(
  spallAcc,
  cavityAcc,
  crackAcc,
  floorPlane,
  rng,
  baseTone,
  spec
) {
  const { anchorU, anchorV, dirSignU, dirSignV, width, height, minU, maxU, minV, maxV } = spec
  const modeRoll = rng()
  const mode = modeRoll < 0.4 ? 'l_step' : modeRoll < 0.75 ? 'diagonal_wedge' : 'vertical_corner_peel'

  const rawPoly = buildCornerShearWedgePolygon(rng, anchorU, anchorV, dirSignU, dirSignV, width, height, mode)
  const wedgePoly = fitPolygonInBounds(rawPoly, minU, maxU, minV, maxV)
  if (wedgePoly.length < 3) return { nodules: 0 }

  const rimTone = [baseTone[0] * 1.04, baseTone[1] * 1.03, baseTone[2] * 1.01]
  const wedgeTone = [baseTone[0] * 0.78, baseTone[1] * 0.8, baseTone[2] * 0.84]
  const coreTone = [0.56, 0.59, 0.65]

  const focalU = dirSignU > 0 ? 0.3 : 0.7
  const focalV = dirSignV > 0 ? 0.3 : 0.7
  const { anchor, inner } = buildEccentricContainedPolygon(wedgePoly, rng, focalU, focalV, 0.38, 0.66)
  const innerValid = ensureCCW2D(inner)

  if (innerValid.length === wedgePoly.length) {
    emitFloorPolygonRingBridge(
      spallAcc,
      wedgePoly,
      innerValid,
      floorPlane,
      wedgePoly.map(() => clampFloorY(0.0022)),
      innerValid.map(() => clampFloorY(0.0088 + rng() * 0.0044)),
      wedgeTone,
      rimTone
    )
    emitPlanePolygonSurface(
      cavityAcc,
      innerValid,
      floorPlane,
      clampFloorY(0.0053),
      null,
      coreTone,
      wedgeTone
    )
  } else {
    emitPlanePolygonSurface(
      spallAcc,
      wedgePoly,
      floorPlane,
      clampFloorY(0.0078),
      null,
      wedgeTone,
      rimTone
    )
  }

  let nodules = 0
  if (innerValid.length >= 3) {
    const bb = getPolygonBounds2D(innerValid)
    nodules += emitFloorAggregateNodules(
      cavityAcc,
      (bb.minT + bb.maxT) * 0.5,
      (bb.minY + bb.maxY) * 0.5,
      Math.max(0.05, bb.maxT - bb.minT),
      Math.max(0.05, bb.maxY - bb.minY),
      0.0056,
      0.0122,
      floorPlane,
      rng,
      1 + Math.floor(rng() * 2)
    )
  }

  // Asymmetric radiating and cross-intersecting impact fracture network
  const mainAng = Math.atan2(dirSignV * height, dirSignU * width)
  const rayCount = 2 + Math.floor(rng() * 2)
  for (let r = 0; r < rayCount; r += 1) {
    const angOffset = r === 0 ? (rng() - 0.5) * 0.24 : (r === 1 ? 0.42 : -0.45) + (rng() - 0.5) * 0.22
    const rayPts = emitFloorCrackPath(crackAcc, spallAcc, cavityAcc, floorPlane, rng, baseTone, {
      startU: clamp(anchor.t + dirSignU * width * 0.16, minU, maxU),
      startV: clamp(anchor.y + dirSignV * height * 0.16, minV, maxV),
      angle: mainAng + angOffset,
      segments: 3 + Math.floor(rng() * 3),
      stepLenMin: 0.055,
      stepLenMax: 0.13,
      baseHalfW: 0.0085 + rng() * 0.0045,
      minU,
      maxU,
      minV,
      maxV,
      kinkStrength: 0.82,
      chipProbability: 0.26,
    })

    // Cross-fracture tying rays together near the impact focal fan
    if (rayPts.length >= 3 && rng() < 0.6) {
      const node = rayPts[1]
      emitFloorCrackPath(crackAcc, spallAcc, null, floorPlane, rng, baseTone, {
        startU: node.t,
        startV: node.y,
        angle: mainAng + angOffset + (rng() < 0.5 ? 1.25 : -1.25),
        segments: 2 + Math.floor(rng() * 2),
        stepLenMin: 0.045,
        stepLenMax: 0.095,
        baseHalfW: 0.0055,
        minU,
        maxU,
        minV,
        maxV,
        kinkStrength: 0.65,
        chipProbability: 0,
      })
    }
  }

  return { nodules }
}

/**
 * Floor Family D: Long Meandering Floor Settlement Cracks
 * Long irregular settlement crack trunks crossing floor slabs with variable tapered width,
 * sharp directional kinks, natural interruptions, branching/intersecting sub-cracks, and
 * occasional small angular vertex spall pockets.
 */
function emitFloorSettlementCrack(crackAcc, spallAcc, cavityAcc, floorPlane, rng, baseTone, spec) {
  const { minU, maxU, minV, maxV, scaleMul, preferHorizontal } = spec
  const spanU = maxU - minU
  const spanV = maxV - minV

  let startU
  let startV
  let trunkAngle
  if (preferHorizontal) {
    const leftToRight = rng() < 0.5
    startU = leftToRight ? lerp(minU + 0.08, minU + spanU * 0.25, rng()) : lerp(maxU - spanU * 0.25, maxU - 0.08, rng())
    startV = lerp(minV + spanV * 0.22, maxV - spanV * 0.22, rng())
    trunkAngle = (leftToRight ? 0 : Math.PI) + (rng() - 0.5) * 0.55
  } else {
    const botToTop = rng() < 0.5
    startU = lerp(minU + spanU * 0.22, maxU - spanU * 0.22, rng())
    startV = botToTop ? lerp(minV + 0.08, minV + spanV * 0.25, rng()) : lerp(maxV - spanV * 0.25, maxV - 0.08, rng())
    trunkAngle = (botToTop ? Math.PI * 0.5 : -Math.PI * 0.5) + (rng() - 0.5) * 0.55
  }

  const trunkPts = emitFloorCrackPath(crackAcc, spallAcc, cavityAcc, floorPlane, rng, baseTone, {
    startU,
    startV,
    angle: trunkAngle,
    segments: Math.round(lerp(8, 15, clamp((scaleMul - 0.5) * 0.72, 0, 1))),
    stepLenMin: 0.08 * Math.min(1.25, scaleMul),
    stepLenMax: 0.19 * Math.min(1.3, scaleMul),
    baseHalfW: (0.009 + rng() * 0.01) * Math.min(1.25, scaleMul),
    minU,
    maxU,
    minV,
    maxV,
    kinkStrength: 0.95,
    chipProbability: 0.3,
    interruptionChance: 0.16,
  })

  if (trunkPts.length < 3) return { nodules: 0 }

  let nodules = 0
  const branchCount = 2 + Math.floor(rng() * (scaleMul > 1.0 ? 4 : 3))
  for (let b = 0; b < branchCount; b += 1) {
    const nodeIdx = Math.min(
      trunkPts.length - 2,
      Math.max(1, Math.floor((0.15 + rng() * 0.72) * (trunkPts.length - 1)))
    )
    const origin = trunkPts[nodeIdx]
    const nextPt = trunkPts[nodeIdx + 1]
    const segAngle = Math.atan2(nextPt.y - origin.y, nextPt.t - origin.t)
    const isTJunc = rng() < 0.45
    const sign = rng() < 0.5 ? -1 : 1
    const forkAngle = isTJunc
      ? segAngle + sign * (1.28 + (rng() - 0.5) * 0.42)
      : segAngle + sign * (0.42 + rng() * 0.55)

    const branchPts = emitFloorCrackPath(crackAcc, spallAcc, cavityAcc, floorPlane, rng, baseTone, {
      startU: origin.t,
      startV: origin.y,
      angle: forkAngle,
      segments: 3 + Math.floor(rng() * 5),
      stepLenMin: 0.055 * Math.min(1.2, scaleMul),
      stepLenMax: 0.14 * Math.min(1.2, scaleMul),
      baseHalfW: 0.006 + rng() * 0.0055,
      minU,
      maxU,
      minV,
      maxV,
      kinkStrength: 0.85,
      chipProbability: 0.22,
      interruptionChance: 0.1,
    })

    if (b === 0 && rng() < 0.44 && spanU > 0.4 && spanV > 0.35) {
      const pSizeU = clamp(0.075 + rng() * 0.065, 0.065, spanU * 0.24)
      const pSizeV = clamp(0.065 + rng() * 0.06, 0.055, spanV * 0.24)
      const rawJunc = buildAngularBreakoutPolygon(rng, origin.t, origin.y, pSizeU, pSizeV, rng() * Math.PI, {
        mode: 'notched_slab',
      })
      const juncPoly = fitPolygonInBounds(rawJunc, minU, maxU, minV, maxV)
      if (juncPoly.length >= 4) {
        const { inner: juncCore } = buildEccentricContainedPolygon(juncPoly, rng, 0.45, 0.45, 0.38, 0.66)
        const coreValid = ensureCCW2D(juncCore)
        const juncRimTone = [baseTone[0] * 1.02, baseTone[1] * 1.02, baseTone[2] * 1.0]
        const juncBedTone = [baseTone[0] * 0.74, baseTone[1] * 0.76, baseTone[2] * 0.8]
        const coreTone = [0.57, 0.6, 0.66]
        if (coreValid.length === juncPoly.length) {
          emitFloorPolygonRingBridge(
            spallAcc,
            juncPoly,
            coreValid,
            floorPlane,
            juncPoly.map(() => clampFloorY(0.0022)),
            coreValid.map(() => clampFloorY(0.0086 + rng() * 0.0038)),
            juncBedTone,
            juncRimTone
          )
          emitPlanePolygonSurface(
            cavityAcc,
            coreValid,
            floorPlane,
            clampFloorY(0.0052),
            null,
            coreTone,
            juncBedTone
          )
          nodules += emitFloorAggregateNodules(
            cavityAcc,
            origin.t,
            origin.y,
            pSizeU,
            pSizeV,
            0.0055,
            0.0118,
            floorPlane,
            rng,
            1
          )
        }
      }
    }

    if (branchPts.length >= 3 && rng() < 0.56) {
      const subNode = branchPts[1 + Math.floor(rng() * (branchPts.length - 2))]
      emitFloorCrackPath(crackAcc, spallAcc, null, floorPlane, rng, baseTone, {
        startU: subNode.t,
        startV: subNode.y,
        angle: forkAngle + (rng() < 0.5 ? 0.68 : -0.68),
        segments: 2 + Math.floor(rng() * 3),
        stepLenMin: 0.045,
        stepLenMax: 0.095,
        baseHalfW: 0.0038 + rng() * 0.0025,
        minU,
        maxU,
        minV,
        maxV,
        kinkStrength: 0.65,
        chipProbability: 0,
      })
    }
  }

  return { nodules }
}

function buildFloorStructuralDeterioration(
  maze,
  { options = {}, worldSeed = 0, densityScale = 1.0, resolvedHazards = [], chunkLayout }
) {
  const grid = maze?.grid
  if (!Array.isArray(grid) || grid.length === 0) return null
  const rows = grid.length
  const cols = grid[0]?.length || 0
  if (cols === 0) return null

  const floorRng = createRng(`${worldSeed}-floor-structural-deterioration-v1`)
  const floorSeedNum = normalizeSeedNumber(`${worldSeed}-floor`)
  const ctx = buildFloorExclusionContext(maze, options, resolvedHazards)

  const placedBoxes = []
  const placedHash = new Map()
  const addPlacedBox = (b) => {
    placedBoxes.push(b)
    const cx0 = Math.floor((b.minX - 0.5) / CELL_SIZE)
    const cx1 = Math.floor((b.maxX + 0.5) / CELL_SIZE)
    const cz0 = Math.floor((b.minZ - 0.5) / CELL_SIZE)
    const cz1 = Math.floor((b.maxZ + 0.5) / CELL_SIZE)
    for (let cx = cx0; cx <= cx1; cx += 1) {
      for (let cz = cz0; cz <= cz1; cz += 1) {
        const key = `${cx},${cz}`
        let arr = placedHash.get(key)
        if (!arr) {
          arr = []
          placedHash.set(key, arr)
        }
        arr.push(b)
      }
    }
  }

  const spallAccs = createGeometryAccumulatorArray(chunkLayout.totalChunks)
  const cavityAccs = createGeometryAccumulatorArray(chunkLayout.totalChunks)
  const crackAccs = createGeometryAccumulatorArray(chunkLayout.totalChunks)

  const familyCounts = {
    [FLOOR_DAMAGE_FAMILIES.SLAB_EXPANSION_JOINT_SPALL]: 0,
    [FLOOR_DAMAGE_FAMILIES.FLOOR_FLAKE_POCKMARK]: 0,
    [FLOOR_DAMAGE_FAMILIES.CORNER_IMPACT_FRACTURE]: 0,
    [FLOOR_DAMAGE_FAMILIES.FLOOR_SETTLEMENT_CRACK]: 0,
  }
  const scaleTierCounts = {
    [WALL_SCALE_TIERS.SMALL]: 0,
    [WALL_SCALE_TIERS.MEDIUM]: 0,
    [WALL_SCALE_TIERS.LARGE]: 0,
    [WALL_SCALE_TIERS.EXTRA_LARGE]: 0,
  }

  // Collect walkable interior floor cells with regional stress scoring (quiet vs damaged zones)
  const candidates = []
  for (let r = 1; r < rows - 1; r += 1) {
    for (let c = 1; c < cols - 1; c += 1) {
      if (grid[r][c] !== CELL_TYPES.PATH) continue
      if (maze.start && maze.start.row === r && maze.start.col === c) continue
      if (maze.exit && maze.exit.row === r && maze.exit.col === c) continue
      const wp = gridToWorld(r, c, maze)
      if (!wp) continue

      const wallN = grid[r - 1]?.[c] === CELL_TYPES.WALL
      const wallS = grid[r + 1]?.[c] === CELL_TYPES.WALL
      const wallW = grid[r]?.[c - 1] === CELL_TYPES.WALL
      const wallE = grid[r]?.[c + 1] === CELL_TYPES.WALL
      const hasAnyWall = wallN || wallS || wallW || wallE

      const stress = sampleRegionalDamageField(r, c, rows, cols, floorSeedNum)
      // Preserve quiet intact floor zones when stress is low
      const regionalWeight = stress < 0.28 ? stress * 0.24 : 0.32 + stress * 0.78
      const score = regionalWeight * 0.72 + floorRng() * 0.28 + (hasAnyWall ? 0.04 : 0)

      candidates.push({
        r,
        c,
        wp,
        wallN,
        wallS,
        wallW,
        wallE,
        hasAnyWall,
        stress,
        score,
      })
    }
  }

  if (candidates.length === 0) return null
  candidates.sort((a, b) => b.score - a.score)

  const targetSites = clamp(
    Math.round(candidates.length * 0.44 * densityScale),
    Math.min(8, candidates.length),
    Math.max(12, Math.round(candidates.length * 0.76))
  )

  const chosenSeeds = []
  const usedCellCount = new Map()
  for (let i = 0; i < candidates.length && chosenSeeds.length < targetSites; i += 1) {
    const cand = candidates[i]
    const key = `${cand.r},${cand.c}`
    const prevCount = usedCellCount.get(key) || 0
    if (prevCount >= 1) continue
    // Quiet zone suppression: skip most low-stress cells when plenty of higher-stress cells remain
    if (cand.stress < 0.25 && floorRng() < 0.74 && candidates.length - i > targetSites - chosenSeeds.length) {
      continue
    }
    chosenSeeds.push(cand)
    usedCellCount.set(key, prevCount + 1)

    // Localized clustering in stressed zones (~18% secondary feature in the same or adjacent bay)
    if (cand.stress > 0.52 && chosenSeeds.length < targetSites && floorRng() < 0.2) {
      chosenSeeds.push({ ...cand, isClusterCompanion: true })
    }
  }

  const floorPlane = createFloorPlane()
  const missingFamilies = new Set(Object.values(FLOOR_DAMAGE_FAMILIES))
  let emittedSites = 0
  let jointClusterCount = 0
  let aggregateNoduleCount = 0

  const isBoxClear = (box, pad = 0.04) =>
    !doesWorldBoxOverlapHash(box, ctx.exclusionHash, pad) &&
    !doesWorldBoxOverlapHash(box, placedHash, 0.08)

  const chooseScaleTierFloor = (stress, isCompanion) => {
    if (isCompanion) {
      return floorRng() < 0.65 ? WALL_SCALE_TIERS.SMALL : WALL_SCALE_TIERS.MEDIUM
    }
    const r = floorRng() + stress * 0.14
    if (r < 0.34) return WALL_SCALE_TIERS.SMALL
    if (r < 0.74) return WALL_SCALE_TIERS.MEDIUM
    if (r < 0.96) return WALL_SCALE_TIERS.LARGE
    return WALL_SCALE_TIERS.EXTRA_LARGE // Uncommon feature tier
  }

  const chooseFloorFamily = (cand) => {
    if (missingFamilies.size > 0) {
      for (const fam of missingFamilies) {
        if (fam === FLOOR_DAMAGE_FAMILIES.CORNER_IMPACT_FRACTURE && !cand.hasAnyWall) continue
        return fam
      }
    }
    const r = floorRng()
    if (cand.hasAnyWall && r < 0.24) {
      return FLOOR_DAMAGE_FAMILIES.CORNER_IMPACT_FRACTURE
    }
    if (r < 0.5) return FLOOR_DAMAGE_FAMILIES.SLAB_EXPANSION_JOINT_SPALL
    if (r < 0.76) return FLOOR_DAMAGE_FAMILIES.FLOOR_FLAKE_POCKMARK
    return FLOOR_DAMAGE_FAMILIES.FLOOR_SETTLEMENT_CRACK
  }

  for (let i = 0; i < chosenSeeds.length; i += 1) {
    const item = chosenSeeds[i]
    const { r, c, wp, stress } = item
    const scaleTier = chooseScaleTierFloor(stress, Boolean(item.isClusterCompanion))
    const scaleMul =
      scaleTier === WALL_SCALE_TIERS.SMALL
        ? 0.58 + floorRng() * 0.18
        : scaleTier === WALL_SCALE_TIERS.MEDIUM
          ? 0.85 + floorRng() * 0.24
          : scaleTier === WALL_SCALE_TIERS.LARGE
            ? 1.15 + floorRng() * 0.25
            : 1.44 + floorRng() * 0.28

    const baseTone = sampleFloorCellTone(r, c)
    let family = chooseFloorFamily(item)

    const tryBuildPlacement = (fam) => {
      if (fam === FLOOR_DAMAGE_FAMILIES.SLAB_EXPANSION_JOINT_SPALL) {
        // Snap onto 2m/4m slab seams: cell centerlines (wp.x / wp.z) or open cell boundaries (±2m)
        const seamCandidates = [
          { alongU: true, coord: wp.z, spanMin: wp.x - CELL_HALF + 0.2, spanMax: wp.x + CELL_HALF - 0.2 },
          { alongU: false, coord: wp.x, spanMin: wp.z - CELL_HALF + 0.2, spanMax: wp.z + CELL_HALF - 0.2 },
        ]
        if (!item.wallS && grid[r + 1]?.[c] === CELL_TYPES.PATH) {
          seamCandidates.push({
            alongU: true,
            coord: wp.z + CELL_HALF,
            spanMin: wp.x - CELL_HALF + 0.26,
            spanMax: wp.x + CELL_HALF - 0.26,
          })
        }
        if (!item.wallE && grid[r]?.[c + 1] === CELL_TYPES.PATH) {
          seamCandidates.push({
            alongU: false,
            coord: wp.x + CELL_HALF,
            spanMin: wp.z - CELL_HALF + 0.26,
            spanMax: wp.z + CELL_HALF - 0.26,
          })
        }

        const startSeam = Math.floor(floorRng() * seamCandidates.length)
        for (let s = 0; s < seamCandidates.length; s += 1) {
          const seam = seamCandidates[(startSeam + s) % seamCandidates.length]
          const avail = seam.spanMax - seam.spanMin
          for (let att = 0; att < 3; att += 1) {
            const shrink = att === 0 ? 1 : att === 1 ? 0.72 : 0.5
            const totalLen = clamp((1.05 + floorRng() * 1.15) * scaleMul * shrink, 0.65, avail * 0.92)
            const halfBand = clamp((0.11 + floorRng() * 0.08) * Math.min(1.25, scaleMul), 0.08, 0.24)
            const minC = seam.spanMin + totalLen * 0.5
            const maxC = seam.spanMax - totalLen * 0.5
            if (maxC < minC) continue
            const alongCenter = lerp(minC, maxC, floorRng())
            const box = seam.alongU
              ? {
                  minX: alongCenter - totalLen * 0.5,
                  maxX: alongCenter + totalLen * 0.5,
                  minY: 0,
                  maxY: 0.02,
                  minZ: seam.coord - halfBand - 0.05,
                  maxZ: seam.coord + halfBand + 0.05,
                }
              : {
                  minX: seam.coord - halfBand - 0.05,
                  maxX: seam.coord + halfBand + 0.05,
                  minY: 0,
                  maxY: 0.02,
                  minZ: alongCenter - totalLen * 0.5,
                  maxZ: alongCenter + totalLen * 0.5,
                }
            if (isBoxClear(box, 0.04)) {
              return {
                family: fam,
                box,
                centerU: seam.alongU ? alongCenter : seam.coord,
                centerV: seam.alongU ? -seam.coord : -alongCenter,
                totalLen,
                halfBand,
                alongU: seam.alongU,
              }
            }
          }
        }
        return null
      }

      if (fam === FLOOR_DAMAGE_FAMILIES.CORNER_IMPACT_FRACTURE && item.hasAnyWall) {
        const wallAnchors = []
        const cornerInset = FLOOR_PILASTER_SKIRT_MARGIN + 0.055
        const getWallInset = (wr, wc) =>
          (wr % 2 === 0 && wc % 2 === 0 ? FLOOR_PILASTER_SKIRT_MARGIN : FLOOR_WALL_SKIRT_MARGIN) + 0.055
        if (item.wallW && item.wallN) wallAnchors.push({ x: wp.x - CELL_HALF + cornerInset, z: wp.z - CELL_HALF + cornerInset, sx: 1, sz: 1 })
        if (item.wallE && item.wallN) wallAnchors.push({ x: wp.x + CELL_HALF - cornerInset, z: wp.z - CELL_HALF + cornerInset, sx: -1, sz: 1 })
        if (item.wallW && item.wallS) wallAnchors.push({ x: wp.x - CELL_HALF + cornerInset, z: wp.z + CELL_HALF - cornerInset, sx: 1, sz: -1 })
        if (item.wallE && item.wallS) wallAnchors.push({ x: wp.x + CELL_HALF - cornerInset, z: wp.z + CELL_HALF - cornerInset, sx: -1, sz: -1 })
        // Also wall-floor junction edges away from cell corners
        if (item.wallW) wallAnchors.push({ x: wp.x - CELL_HALF + getWallInset(r, c - 1), z: wp.z + (floorRng() - 0.5) * 1.2, sx: 1, sz: floorRng() < 0.5 ? 1 : -1 })
        if (item.wallE) wallAnchors.push({ x: wp.x + CELL_HALF - getWallInset(r, c + 1), z: wp.z + (floorRng() - 0.5) * 1.2, sx: -1, sz: floorRng() < 0.5 ? 1 : -1 })
        if (item.wallN) wallAnchors.push({ x: wp.x + (floorRng() - 0.5) * 1.2, z: wp.z - CELL_HALF + getWallInset(r - 1, c), sx: floorRng() < 0.5 ? 1 : -1, sz: 1 })
        if (item.wallS) wallAnchors.push({ x: wp.x + (floorRng() - 0.5) * 1.2, z: wp.z + CELL_HALF - getWallInset(r + 1, c), sx: floorRng() < 0.5 ? 1 : -1, sz: -1 })

        const startA = Math.floor(floorRng() * wallAnchors.length)
        for (let aIdx = 0; aIdx < wallAnchors.length; aIdx += 1) {
          const anc = wallAnchors[(startA + aIdx) % wallAnchors.length]
          for (let att = 0; att < 3; att += 1) {
            const shrink = att === 0 ? 1 : 0.7
            const width = clamp((0.36 + floorRng() * 0.28) * scaleMul * shrink, 0.24, 0.85)
            const depth = clamp((0.32 + floorRng() * 0.26) * scaleMul * shrink, 0.22, 0.8)
            const x0 = anc.sx > 0 ? anc.x : anc.x - width
            const x1 = anc.sx > 0 ? anc.x + width : anc.x
            const z0 = anc.sz > 0 ? anc.z : anc.z - depth
            const z1 = anc.sz > 0 ? anc.z + depth : anc.z
            const box = { minX: x0, maxX: x1, minY: 0, maxY: 0.02, minZ: z0, maxZ: z1 }
            if (isBoxClear(box, 0.04)) {
              return {
                family: fam,
                box,
                anchorU: anc.x,
                anchorV: -anc.z,
                dirSignU: anc.sx,
                dirSignV: -anc.sz,
                width,
                height: depth,
              }
            }
          }
        }
        return null
      }

      if (fam === FLOOR_DAMAGE_FAMILIES.FLOOR_SETTLEMENT_CRACK) {
        const horiz = (!item.wallE && !item.wallW) ? floorRng() < 0.68 : (item.wallN || item.wallS) ? false : floorRng() < 0.5
        for (let att = 0; att < 5; att += 1) {
          const shrink = att < 2 ? 1 : att < 4 ? 0.72 : 0.54
          const rawHalfX = horiz
            ? clamp((0.68 + floorRng() * 0.55) * scaleMul * shrink, 0.44, 1.48)
            : clamp((0.36 + floorRng() * 0.28) * scaleMul * shrink, 0.28, 0.92)
          const rawHalfZ = horiz
            ? clamp((0.36 + floorRng() * 0.28) * scaleMul * shrink, 0.28, 0.92)
            : clamp((0.68 + floorRng() * 0.55) * scaleMul * shrink, 0.44, 1.48)
          const shiftX = (floorRng() - 0.5) * Math.max(0.2, 2.2 - rawHalfX * 2)
          const shiftZ = (floorRng() - 0.5) * Math.max(0.2, 2.2 - rawHalfZ * 2)
          const cx = wp.x + shiftX
          const cz = wp.z + shiftZ
          const box = {
            minX: cx - rawHalfX,
            maxX: cx + rawHalfX,
            minY: 0,
            maxY: 0.02,
            minZ: cz - rawHalfZ,
            maxZ: cz + rawHalfZ,
          }
          if (isBoxClear(box, 0.04)) {
            return {
              family: fam,
              box,
              scaleMul: scaleMul * shrink,
              preferHorizontal: horiz,
            }
          }
        }
        return null
      }

      // Default: FLOOR_FLAKE_POCKMARK
      for (let att = 0; att < 5; att += 1) {
        const shrink = att < 2 ? 1 : att < 4 ? 0.74 : 0.55
        const aspect =
          floorRng() < 0.35
            ? 0.44 + floorRng() * 0.32
            : floorRng() < 0.74
              ? 0.85 + floorRng() * 0.65
              : 1.65 + floorRng() * 1.15
        const halfU = clamp(0.2 * scaleMul * shrink * Math.sqrt(aspect), 0.12, 0.48)
        const halfV = clamp(0.2 * scaleMul * shrink / Math.sqrt(aspect), 0.12, 0.46)
        const rotExt = Math.hypot(halfU, halfV) * 1.15
        const padSat = rotExt + (scaleTier !== WALL_SCALE_TIERS.SMALL ? 0.14 : 0.02)
        const cx = wp.x + (floorRng() - 0.5) * 2.1
        const cz = wp.z + (floorRng() - 0.5) * 2.1
        const box = {
          minX: cx - padSat,
          maxX: cx + padSat,
          minY: 0,
          maxY: 0.02,
          minZ: cz - padSat,
          maxZ: cz + padSat,
        }
        if (isBoxClear(box, 0.04)) {
          return {
            family: FLOOR_DAMAGE_FAMILIES.FLOOR_FLAKE_POCKMARK,
            box,
            centerU: cx,
            centerV: -cz,
            halfU,
            halfV,
            tiltAngle: (floorRng() - 0.5) * Math.PI * 1.8,
            allowSatellite: scaleTier !== WALL_SCALE_TIERS.SMALL && floorRng() < 0.45,
          }
        }
      }
      return null
    }

    let placement = tryBuildPlacement(family)
    if (!placement) {
      const fallbacks = [
        FLOOR_DAMAGE_FAMILIES.FLOOR_FLAKE_POCKMARK,
        FLOOR_DAMAGE_FAMILIES.FLOOR_SETTLEMENT_CRACK,
        FLOOR_DAMAGE_FAMILIES.SLAB_EXPANSION_JOINT_SPALL,
      ]
      for (let f = 0; f < fallbacks.length && !placement; f += 1) {
        placement = tryBuildPlacement(fallbacks[f])
        if (placement) family = placement.family
      }
    }
    if (!placement) continue

    const b = placement.box
    const chunkIdx = chunkLayout.getChunkIndex((b.minX + b.maxX) * 0.5, (b.minZ + b.maxZ) * 0.5)
    const minU = b.minX
    const maxU = b.maxX
    const minV = -b.maxZ
    const maxV = -b.minZ

    if (family === FLOOR_DAMAGE_FAMILIES.SLAB_EXPANSION_JOINT_SPALL) {
      const res = emitFloorSlabExpansionJointSpall(
        spallAccs[chunkIdx],
        cavityAccs[chunkIdx],
        crackAccs[chunkIdx],
        floorPlane,
        floorRng,
        baseTone,
        {
          centerU: placement.centerU,
          centerV: placement.centerV,
          totalLen: placement.totalLen,
          halfBand: placement.halfBand,
          alongU: placement.alongU,
          minU,
          maxU,
          minV,
          maxV,
        }
      )
      aggregateNoduleCount += res.nodules
      jointClusterCount += 1
    } else if (family === FLOOR_DAMAGE_FAMILIES.FLOOR_FLAKE_POCKMARK) {
      const res = emitFloorFlakePockmark(
        spallAccs[chunkIdx],
        cavityAccs[chunkIdx],
        crackAccs[chunkIdx],
        floorPlane,
        floorRng,
        baseTone,
        {
          centerU: placement.centerU,
          centerV: placement.centerV,
          halfU: placement.halfU,
          halfV: placement.halfV,
          tiltAngle: placement.tiltAngle,
          minU,
          maxU,
          minV,
          maxV,
          allowSatellite: placement.allowSatellite,
        }
      )
      aggregateNoduleCount += res.nodules
    } else if (family === FLOOR_DAMAGE_FAMILIES.CORNER_IMPACT_FRACTURE) {
      const res = emitFloorCornerImpactFracture(
        spallAccs[chunkIdx],
        cavityAccs[chunkIdx],
        crackAccs[chunkIdx],
        floorPlane,
        floorRng,
        baseTone,
        {
          anchorU: placement.anchorU,
          anchorV: placement.anchorV,
          dirSignU: placement.dirSignU,
          dirSignV: placement.dirSignV,
          width: placement.width,
          height: placement.height,
          minU,
          maxU,
          minV,
          maxV,
        }
      )
      aggregateNoduleCount += res.nodules
    } else if (family === FLOOR_DAMAGE_FAMILIES.FLOOR_SETTLEMENT_CRACK) {
      const res = emitFloorSettlementCrack(
        crackAccs[chunkIdx],
        spallAccs[chunkIdx],
        cavityAccs[chunkIdx],
        floorPlane,
        floorRng,
        baseTone,
        {
          minU,
          maxU,
          minV,
          maxV,
          scaleMul: placement.scaleMul,
          preferHorizontal: placement.preferHorizontal,
        }
      )
      aggregateNoduleCount += res.nodules
    }

    addPlacedBox(b)
    emittedSites += 1
    missingFamilies.delete(family)
    familyCounts[family] += 1
    scaleTierCounts[scaleTier] += 1
  }

  let minReliefY = Infinity
  let maxReliefY = -Infinity
  for (const accList of [spallAccs, cavityAccs, crackAccs]) {
    for (let i = 0; i < accList.length; i += 1) {
      const pos = accList[i].positions
      for (let k = 1; k < pos.length; k += 3) {
        const y = pos[k]
        if (y < minReliefY) minReliefY = y
        if (y > maxReliefY) maxReliefY = y
      }
    }
  }
  if (!Number.isFinite(minReliefY)) minReliefY = 0
  if (!Number.isFinite(maxReliefY)) maxReliefY = 0

  return {
    totalSites: emittedSites,
    familyCounts,
    scaleTierCounts,
    jointClusterCount,
    aggregateNoduleCount,
    exclusionBoxCount: ctx.exclusionBoxes.length,
    minReliefY,
    maxReliefY,
    spallAccs,
    cavityAccs,
    crackAccs,
  }
}

export function syncStructuralDeteriorationQuality(deteriorationGroup, qualityPreset = 'high') {
  if (!deteriorationGroup) return false
  const resolvedPreset = resolveTextureQualityPreset(qualityPreset)
  const cast3dShadows = resolvedPreset !== 'performance'
  const mats = getStructuralDeteriorationMaterials({ qualityPreset: resolvedPreset })
  const byName = {
    'deterioration-concrete-spall': mats.spallConcrete,
    'deterioration-cavity-core': mats.cavityInterior,
    'deterioration-crack-fissures': mats.fracturedCrack,
    'deterioration-exposed-rebar': mats.exposedRebar,
    'deterioration-ceiling-spall': mats.ceilingSpallConcrete,
    'deterioration-ceiling-cavity': mats.ceilingCavityInterior,
    'deterioration-ceiling-cracks': mats.fracturedCrack,
    'deterioration-ceiling-rebar': mats.exposedRebar,
    'deterioration-floor-spall': mats.floorSpallConcrete,
    'deterioration-floor-cavity': mats.floorCavityInterior,
    'deterioration-floor-cracks': mats.floorFracturedCrack,
  }
  deteriorationGroup.traverse((node) => {
    if (!node.isMesh) return
    const layerName = node.userData?.layerName || node.name
    const nextMat = byName[layerName]
    if (nextMat && node.material !== nextMat) {
      node.material = nextMat
    }
    if (layerName === 'deterioration-concrete-spall') {
      node.castShadow = cast3dShadows
    } else if (
      layerName === 'deterioration-floor-spall' ||
      layerName === 'deterioration-floor-cavity' ||
      layerName === 'deterioration-floor-cracks'
    ) {
      node.castShadow = false
    }
  })
  if (deteriorationGroup.userData) {
    deteriorationGroup.userData.qualityPreset = resolvedPreset
  }
  return true
}
