import * as THREE from 'three'
import { createRng } from '../../utils/rng.js'
import {
  PROP_COLLIDER_SPECS,
  placeEnvironmentalProps,
} from '../generation/environmentalPropPlacement.js'
import {
  WALL_COLLAPSE_CONSTANTS,
  placeHazards,
  placeWallCollapseDecoys,
} from '../generation/hazardPlacement.js'
import { placeHidingSpots } from '../generation/hidingSpotPlacement.js'
import { CELL_TYPES } from '../generation/mazeConfig.js'
import { HIDING_SPOT_CONFIG, HIDING_SPOT_TYPES } from '../mechanics/hidingConfig.js'
import { CELL_SIZE, WALL_HEIGHT, gridToWorld } from '../world/worldCoords.js'
import { getEnvironmentalPropTextureSet } from './buildEnvironmentalProps.js'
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

  return {
    spallConcrete,
    cavityInterior,
    fracturedCrack,
    exposedRebar,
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

  const meshNames = []
  for (const m of [spallMesh, cavityMesh, crackMesh, rebarMesh]) {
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
    meshNames,
  }

  return group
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
    }
  })
  if (deteriorationGroup.userData) {
    deteriorationGroup.userData.qualityPreset = resolvedPreset
  }
  return true
}
