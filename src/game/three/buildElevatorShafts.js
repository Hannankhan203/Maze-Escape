import * as THREE from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import {
  ENVIRONMENTAL_OBJECT_TYPES,
  SANDBOX_CATEGORY_IDS,
  isSandboxItemEnabled,
} from '../sandbox/sandboxConfig.js'
import { gridToWorld } from '../world/worldCoords.js'
import { resolveElevatorLayout } from './buildElevators.js'
import { getGalvanizedMetalTextureSet } from './buildCeilingVents.js'
import {
  FACE_ALL,
  FACE_BOT,
  FACE_NEG_X,
  FACE_NEG_Z,
  FACE_POS_X,
  FACE_POS_Z,
  FACE_TOP,
  buildMergedBoxesWithCulling,
  countKeptFaces,
} from './geometryOptimization.js'
import { getMazeSurfaceTextureSet } from './mazeSurfaceTextures.js'
import { markSharedResource } from './sharedResources.js'
import {
  ELEVATOR_SHAFT_CONFIG,
  ELEVATOR_SHAFT_PALETTE,
  applyShaftDepthDarknessShader,
  computeShaftDepthVisibility,
} from './shaftDepthShader.js'

export {
  ELEVATOR_SHAFT_CONFIG,
  ELEVATOR_SHAFT_PALETTE,
  applyShaftDepthDarknessShader,
  computeShaftDepthVisibility,
}

const QUALITY_ORDER = {
  performance: 0,
  balanced: 1,
  high: 2,
}

function normalizeQualityRank(qualityPreset) {
  return QUALITY_ORDER[qualityPreset] ?? QUALITY_ORDER.high
}

function createRng(seedInput) {
  let state = 2166136261
  const str = String(seedInput ?? 'shaft')
  for (let i = 0; i < str.length; i += 1) {
    state ^= str.charCodeAt(i)
    state = Math.imul(state, 16777619)
  }
  state >>>= 0
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state / 4294967296
  }
}

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v))
}

/**
 * Authoritative toggle check for `ENVIRONMENTAL_OBJECT_TYPES.ELEVATOR_SHAFTS`.
 * Defaults to enabled when `maze.sandboxConfig` is absent (normal campaign levels).
 */
export function isElevatorShaftsEnabled(maze) {
  const sandboxConfig = maze?.sandboxConfig || null
  return (
    !sandboxConfig ||
    isSandboxItemEnabled(
      sandboxConfig,
      SANDBOX_CATEGORY_IDS.ENVIRONMENTAL_OBJECTS,
      ENVIRONMENTAL_OBJECT_TYPES.ELEVATOR_SHAFTS
    )
  )
}

/**
 * Authoritative toggle check for the corridor elevator portals/cabins
 * (`BROKEN_START_ELEVATOR` / `EXTRACTION_ELEVATOR`), kept independent of `ELEVATOR_SHAFTS`.
 */
export function isElevatorPortalEnabled(maze, kind) {
  const sandboxConfig = maze?.sandboxConfig || null
  if (!sandboxConfig) return true
  const itemType =
    kind === 'start'
      ? ENVIRONMENTAL_OBJECT_TYPES.BROKEN_START_ELEVATOR
      : kind === 'exit'
        ? ENVIRONMENTAL_OBJECT_TYPES.EXTRACTION_ELEVATOR
        : null
  if (!itemType) return true
  return isSandboxItemEnabled(
    sandboxConfig,
    SANDBOX_CATEGORY_IDS.ENVIRONMENTAL_OBJECTS,
    itemType
  )
}

/**
 * Resolves exact world-space XZ cutout rects centered at `maze.start` and `maze.exit`
 * aligned to the elevator layout so ceiling slabs, girders, ducts, lights, conduits,
 * upper cavern vaults, and shaft interiors stay 100% consistent.
 *
 * Returns `[]` whenever `ELEVATOR_SHAFTS` is disabled in `maze.sandboxConfig`
 * (unless `respectSandbox: false` is explicitly passed).
 */
export function resolveElevatorShaftCutouts(
  maze,
  halfSpan = ELEVATOR_SHAFT_CONFIG.cutoutHalfSpan,
  { respectSandbox = true } = {}
) {
  if (!maze?.grid || maze.grid.length === 0) return []
  if (respectSandbox && !isElevatorShaftsEnabled(maze)) return []

  const cutouts = []
  const entries = [
    ['start', maze.start],
    ['exit', maze.exit],
  ]

  for (let i = 0; i < entries.length; i += 1) {
    const [kind, cell] = entries[i]
    if (!cell || !Number.isFinite(cell.row) || !Number.isFinite(cell.col)) continue
    const world = gridToWorld(cell.row, cell.col, maze)
    if (!world) continue
    const layout = resolveElevatorLayout(maze, cell)
    cutouts.push({
      kind,
      row: cell.row,
      col: cell.col,
      cx: world.x,
      cz: world.z,
      halfSpan,
      minX: world.x - halfSpan,
      maxX: world.x + halfSpan,
      minZ: world.z - halfSpan,
      maxZ: world.z + halfSpan,
      yaw: layout.yaw,
      localSides: layout.localSides,
    })
  }

  return cutouts
}

/**
 * Splits any intersecting axis-aligned box in `{ cx, cy, cz, sx, sy, sz, cullFaces }`
 * format around one or more 2D XZ cutout rectangles, exposing cleanly cut interior faces
 * while preserving exterior cull flags and vertex shade metadata.
 */
export function subtractCutoutRectsFromBoxes(
  boxes,
  cutouts,
  { margin = 0, minSeg = 0.006 } = {}
) {
  if (!Array.isArray(boxes) || boxes.length === 0) return []
  if (!Array.isArray(cutouts) || cutouts.length === 0) return boxes.slice()

  let current = boxes.slice()

  for (let cIdx = 0; cIdx < cutouts.length; cIdx += 1) {
    const cut = cutouts[cIdx]
    const cx0 = cut.minX - margin
    const cx1 = cut.maxX + margin
    const cz0 = cut.minZ - margin
    const cz1 = cut.maxZ + margin
    const next = []

    for (let bIdx = 0; bIdx < current.length; bIdx += 1) {
      const box = current[bIdx]
      const bx0 = box.cx - box.sx * 0.5
      const bx1 = box.cx + box.sx * 0.5
      const bz0 = box.cz - box.sz * 0.5
      const bz1 = box.cz + box.sz * 0.5

      const ox0 = Math.max(bx0, cx0)
      const ox1 = Math.min(bx1, cx1)
      const oz0 = Math.max(bz0, cz0)
      const oz1 = Math.min(bz1, cz1)

      if (ox1 - ox0 <= 1e-4 || oz1 - oz0 <= 1e-4) {
        next.push(box)
        continue
      }

      const baseCull = box.cullFaces || 0
      const pushPiece = (x0, x1, z0, z1, clearFaceBits) => {
        const sx = x1 - x0
        const sz = z1 - z0
        if (sx <= minSeg || sz <= minSeg) return
        next.push({
          ...box,
          cx: (x0 + x1) * 0.5,
          cz: (z0 + z1) * 0.5,
          sx,
          sz,
          cullFaces: baseCull & ~clearFaceBits,
        })
      }

      // West strip (left of cutout) -> exposes +X interior cut face
      pushPiece(bx0, ox0, bz0, bz1, FACE_POS_X)
      // East strip (right of cutout) -> exposes -X interior cut face
      pushPiece(ox1, bx1, bz0, bz1, FACE_NEG_X)
      // North strip (above cutout between ox0..ox1) -> exposes +Z interior cut face
      pushPiece(ox0, ox1, bz0, oz0, FACE_POS_Z | FACE_POS_X | FACE_NEG_X)
      // South strip (below cutout between ox0..ox1) -> exposes -Z interior cut face
      pushPiece(ox0, ox1, oz1, bz1, FACE_NEG_Z | FACE_POS_X | FACE_NEG_X)
    }

    current = next
  }

  return current
}

/**
 * Dedicated shaft concrete geometry builder with planar wall-aligned UVs tailored to
 * `surfaceSet.wall` (horizontally tiled across the 3.08m shaft width, vertically mapped
 * cleanly inside `[0.04..0.89]` per 3.2m pour lift so the wall texture's `v > 0.94` top
 * cap shadow never wraps across mid-wall seams, and rotated chunks preserve ~1:1 texel ratio).
 */
function buildShaftConcreteBoxesGeometry(
  boxes,
  {
    innerHalf = 1.54,
    tierHeight = 3.2,
    baseY = 4.4,
    fadeStartY = 3.55,
    fadeEndY = 18.0,
    minVis = 0.05,
  } = {}
) {
  if (!Array.isArray(boxes) || boxes.length === 0) return null

  const validBoxes = []
  let keptFaceCount = 0
  for (let i = 0; i < boxes.length; i += 1) {
    const b = boxes[i]
    if (!b || b.sx <= 1e-4 || b.sy <= 1e-4 || b.sz <= 1e-4) continue
    const kept = countKeptFaces(b.cullFaces || 0)
    if (kept === 0) continue
    validBoxes.push(b)
    keptFaceCount += kept
  }
  if (keptFaceCount === 0) return null

  const vertCount = keptFaceCount * 4
  const idxCount = keptFaceCount * 6

  const positions = new Float32Array(vertCount * 3)
  const normals = new Float32Array(vertCount * 3)
  const uvs = new Float32Array(vertCount * 2)
  const colors = new Float32Array(vertCount * 3)
  const indices =
    vertCount > 65535 ? new Uint32Array(idxCount) : new Uint16Array(idxCount)

  const wallSpan = innerHalf * 2
  const invSpan = 1 / wallSpan
  const invTier = 1 / tierHeight
  let vCursor = 0
  let iCursor = 0

  for (let bIdx = 0; bIdx < validBoxes.length; bIdx += 1) {
    const b = validBoxes[bIdx]
    const cull = b.cullFaces || 0
    if ((cull & FACE_ALL) === FACE_ALL) continue

    const hx = b.sx * 0.5
    const hy = b.sy * 0.5
    const hz = b.sz * 0.5
    const cx = b.cx
    const cy = b.cy
    const cz = b.cz
    const rx = b.rx || 0
    const ry = b.ry || 0
    const rz = b.rz || 0
    const rotated = rx !== 0 || ry !== 0 || rz !== 0

    let m00 = 1, m01 = 0, m02 = 0
    let m10 = 0, m11 = 1, m12 = 0
    let m20 = 0, m21 = 0, m22 = 1

    if (rotated) {
      const ax = Math.cos(rx), bx = Math.sin(rx)
      const ay = Math.cos(ry), by = Math.sin(ry)
      const az = Math.cos(rz), bz = Math.sin(rz)
      const ae = ax * az
      const af = ax * bz
      const be = bx * az
      const bf = bx * bz

      m00 = ay * az
      m01 = -ay * bz
      m02 = by

      m10 = af + be * by
      m11 = ae - bf * by
      m12 = -bx * ay

      m20 = bf - ae * by
      m21 = be + af * by
      m22 = ax * ay
    }

    const uOff = b.uOffset || 0
    const tierBaseY =
      b.tierBaseY !== undefined
        ? b.tierBaseY
        : baseY + Math.floor((cy - baseY) * invTier) * tierHeight
    const usePerVertexDepth = Boolean(b.autoDepthShade)
    const cr = b.r ?? b.shade ?? 1.0
    const cg = b.g ?? b.shade ?? 1.0
    const cb = b.b ?? b.shade ?? 1.0

    const writeQuad = (
      x0, y0, z0,
      x1, y1, z1,
      x2, y2, z2,
      x3, y3, z3,
      lnx, lny, lnz,
      faceContrast,
      axisKind
    ) => {
      const base = vCursor
      const nx = rotated ? m00 * lnx + m01 * lny + m02 * lnz : lnx
      const ny = rotated ? m10 * lnx + m11 * lny + m12 * lnz : lny
      const nz = rotated ? m20 * lnx + m21 * lny + m22 * lnz : lnz

      const pts = [
        [x0, y0, z0],
        [x1, y1, z1],
        [x2, y2, z2],
        [x3, y3, z3],
      ]

      for (let k = 0; k < 4; k += 1) {
        const lx = pts[k][0]
        const ly = pts[k][1]
        const lz = pts[k][2]
        const wx = rotated ? cx + m00 * lx + m01 * ly + m02 * lz : cx + lx
        const wy = rotated ? cy + m10 * lx + m11 * ly + m12 * lz : cy + ly
        const wz = rotated ? cz + m20 * lx + m21 * ly + m22 * lz : cz + lz

        const p = (base + k) * 3
        positions[p] = wx
        positions[p + 1] = wy
        positions[p + 2] = wz
        normals[p] = nx
        normals[p + 1] = ny
        normals[p + 2] = nz

        let depthScale = faceContrast
        if (usePerVertexDepth) {
          const vis = computeShaftDepthVisibility(wy, fadeStartY, fadeEndY, minVis)
          depthScale *= 0.3 + 0.7 * vis
        }
        colors[p] = cr * depthScale
        colors[p + 1] = cg * depthScale
        colors[p + 2] = cb * depthScale

        const up = (base + k) * 2
        let u
        let v
        if (rotated) {
          if (axisKind === 'z') {
            u = (lx + innerHalf) * invSpan + uOff
            v = 0.14 + clamp((ly + hy) * invTier, 0, 0.88) * 0.8
          } else if (axisKind === 'x') {
            u = (lz + innerHalf) * invSpan + uOff
            v = 0.14 + clamp((ly + hy) * invTier, 0, 0.88) * 0.8
          } else {
            u = (lx + innerHalf) * invSpan + uOff
            v = 0.08 + clamp((lz + innerHalf) * invSpan, 0, 1) * 0.78
          }
        } else if (axisKind === 'z') {
          u = (wx + innerHalf) * invSpan + uOff
          v = 0.05 + clamp((wy - tierBaseY) * invTier, 0, 1) * 0.84
        } else if (axisKind === 'x') {
          u = (wz + innerHalf) * invSpan + uOff
          v = 0.05 + clamp((wy - tierBaseY) * invTier, 0, 1) * 0.84
        } else {
          u = (wx + innerHalf) * invSpan + uOff
          v = 0.06 + clamp((wz + innerHalf) * invSpan, 0, 1) * 0.82
        }
        uvs[up] = u
        uvs[up + 1] = v
      }

      indices[iCursor] = base
      indices[iCursor + 1] = base + 1
      indices[iCursor + 2] = base + 2
      indices[iCursor + 3] = base
      indices[iCursor + 4] = base + 2
      indices[iCursor + 5] = base + 3
      vCursor += 4
      iCursor += 6
    }

    if (!(cull & FACE_TOP)) {
      writeQuad(-hx, hy, hz, hx, hy, hz, hx, hy, -hz, -hx, hy, -hz, 0, 1, 0, 1.02, 'y')
    }
    if (!(cull & FACE_BOT)) {
      writeQuad(-hx, -hy, -hz, hx, -hy, -hz, hx, -hy, hz, -hx, -hy, hz, 0, -1, 0, 0.94, 'y')
    }
    if (!(cull & FACE_POS_Z)) {
      writeQuad(-hx, -hy, hz, hx, -hy, hz, hx, hy, hz, -hx, hy, hz, 0, 0, 1, 1.0, 'z')
    }
    if (!(cull & FACE_NEG_Z)) {
      writeQuad(hx, -hy, -hz, -hx, -hy, -hz, -hx, hy, -hz, hx, hy, -hz, 0, 0, -1, 1.0, 'z')
    }
    if (!(cull & FACE_POS_X)) {
      writeQuad(hx, -hy, hz, hx, -hy, -hz, hx, hy, -hz, hx, hy, hz, 1, 0, 0, 0.97, 'x')
    }
    if (!(cull & FACE_NEG_X)) {
      writeQuad(-hx, -hy, -hz, -hx, -hy, hz, -hx, hy, hz, -hx, hy, -hz, -1, 0, 0, 0.97, 'x')
    }
  }

  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3))
  geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3))
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2))
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3))
  geometry.setIndex(new THREE.BufferAttribute(indices, 1))
  geometry.computeBoundingBox()
  geometry.computeBoundingSphere()
  return geometry
}

/**
 * Stamps vertical RGB vertex-color attenuation onto an arbitrary BufferGeometry
 * (tubes, cylinders, fractured rubble) matching the shaft depth fade curve.
 */
function applyVerticalVertexColorAttenuation(
  geometry,
  fadeStartY,
  fadeEndY,
  baseColorRgb = [1, 1, 1],
  minShade = 0.06
) {
  if (!geometry?.attributes?.position) return geometry
  const pos = geometry.attributes.position
  const count = pos.count
  const colors = new Float32Array(count * 3)
  const existing = geometry.attributes.color

  for (let i = 0; i < count; i += 1) {
    const vy = pos.getY(i)
    const vis = computeShaftDepthVisibility(vy, fadeStartY, fadeEndY, minShade)
    const shade = minShade + (1 - minShade) * (0.25 + 0.75 * vis)
    const br = existing ? existing.getX(i) : baseColorRgb[0]
    const bg = existing ? existing.getY(i) : baseColorRgb[1]
    const bb = existing ? existing.getZ(i) : baseColorRgb[2]
    colors[i * 3] = br * shade
    colors[i * 3 + 1] = bg * shade
    colors[i * 3 + 2] = bb * shade
  }

  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3))
  return geometry
}

function mergePreparedGeometries(geos) {
  if (!geos || geos.length === 0) return null
  const prepared = []
  for (let i = 0; i < geos.length; i += 1) {
    const g = geos[i]
    if (!g) continue
    const idx = g.index ? g : g.toNonIndexed()
    if (!idx.attributes.uv) {
      const count = idx.attributes.position.count
      idx.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2))
    }
    if (!idx.attributes.normal) {
      idx.computeVertexNormals()
    }
    prepared.push(idx)
  }
  if (prepared.length === 0) return null
  const merged = mergeGeometries(prepared, false)
  for (let i = 0; i < geos.length; i += 1) {
    geos[i]?.dispose?.()
  }
  if (merged) {
    merged.computeBoundingBox()
    merged.computeBoundingSphere()
  }
  return merged
}

/**
 * Adds a vertical T-section elevator guide rail + rail foot flange + wall tie brackets
 * divided into vertical segments for crisp vertex-color & bounding-box granularity.
 */
function appendGuideRail({
  boxes,
  x,
  z,
  wallX,
  yMin,
  yMax,
  bracketStep = 2.6,
  inwardDirX,
  fadeStartY,
  fadeEndY,
  skipBracketIndices = null,
  brokenBracketShift = 0,
  tintRail = [0.92, 0.94, 0.96],
  tintBracket = [0.8, 0.82, 0.85],
  bracketPositionsOut = null,
}) {
  const segLen = 2.4
  for (let y0 = yMin; y0 < yMax - 0.05; y0 += segLen) {
    const y1 = Math.min(yMax, y0 + segLen)
    const segH = y1 - y0
    const cy = (y0 + y1) * 0.5
    const vis = computeShaftDepthVisibility(cy, fadeStartY, fadeEndY, 0.06)
    const s = 0.25 + 0.75 * vis

    // Rail backing base plate
    boxes.push({
      cx: x - inwardDirX * 0.03,
      cy,
      cz: z,
      sx: 0.045,
      sy: segH,
      sz: 0.14,
      r: tintRail[0] * s,
      g: tintRail[1] * s,
      b: tintRail[2] * s,
      cullFaces: FACE_TOP | FACE_BOT,
    })

    // T-section machined guide blade extending inward toward elevator frame
    boxes.push({
      cx: x + inwardDirX * 0.032,
      cy,
      cz: z,
      sx: 0.085,
      sy: segH,
      sz: 0.042,
      r: tintRail[0] * 1.04 * s,
      g: tintRail[1] * 1.04 * s,
      b: tintRail[2] * 1.05 * s,
      cullFaces: FACE_TOP | FACE_BOT,
    })
  }

  let bIdx = 0
  for (let by = yMin + 1.15; by < yMax - 0.5; by += bracketStep) {
    bIdx += 1
    if (skipBracketIndices && skipBracketIndices.has(bIdx)) continue
    const vis = computeShaftDepthVisibility(by, fadeStartY, fadeEndY, 0.06)
    const s = 0.28 + 0.72 * vis
    const bridgeW = Math.max(0.06, Math.abs(wallX - x))
    const bridgeCx = (wallX + x) * 0.5
    const rzTilt = brokenBracketShift && bIdx % 2 === 1 ? brokenBracketShift : 0

    boxes.push({
      cx: bridgeCx,
      cy: by,
      cz: z,
      sx: bridgeW,
      sy: 0.09,
      sz: 0.2,
      rz: rzTilt,
      r: tintBracket[0] * s,
      g: tintBracket[1] * s,
      b: tintBracket[2] * s,
    })
    // Wall anchor gusset plate
    boxes.push({
      cx: wallX - inwardDirX * 0.015,
      cy: by,
      cz: z,
      sx: 0.04,
      sy: 0.24,
      sz: 0.28,
      r: tintBracket[0] * 0.9 * s,
      g: tintBracket[1] * 0.9 * s,
      b: tintBracket[2] * 0.9 * s,
    })

    if (bracketPositionsOut) {
      bracketPositionsOut.push(by)
    }
  }
}

/**
 * Adds enclosed perimeter concrete shaft walls rising cleanly above the ceiling slab
 * (`y = slabTopY .. topY`) + top blackout seal cap (`cullFaces` removes unseen exterior).
 */
function appendShaftEnclosureWalls({
  wallBoxes,
  crownBoxes,
  innerHalf = 1.54,
  wallThick = 0.24,
  yBottom = 4.4,
  yTop = 22.8,
  rng,
  uShiftByTier = false,
}) {
  const tierHeight = 3.2
  const subTierHeight = 1.6
  const spanOuter = innerHalf * 2 + wallThick * 2
  const wallOffset = innerHalf + wallThick * 0.5

  let tierIdx = 0
  for (let tierY0 = yBottom; tierY0 < yTop - 0.05; tierY0 += tierHeight) {
    const tierY1 = Math.min(yTop, tierY0 + tierHeight)
    const tierBatchTint = 0.94 + rng() * 0.1
    const uOffsetBase = uShiftByTier ? ((tierIdx % 3) * 0.27) : ((tierIdx % 2) * 0.5)

    for (let y0 = tierY0; y0 < tierY1 - 0.02; y0 += subTierHeight) {
      const y1 = Math.min(tierY1, y0 + subTierHeight)
      const sy = y1 - y0
      const cy = (y0 + y1) * 0.5

      wallBoxes.push(
        {
          cx: 0,
          cy,
          cz: -wallOffset,
          sx: spanOuter,
          sy,
          sz: wallThick,
          shade: tierBatchTint,
          tierBaseY: tierY0,
          uOffset: uOffsetBase,
          autoDepthShade: true,
          cullFaces: FACE_TOP | FACE_BOT | FACE_NEG_Z | FACE_POS_X | FACE_NEG_X,
        },
        {
          cx: 0,
          cy,
          cz: wallOffset,
          sx: spanOuter,
          sy,
          sz: wallThick,
          shade: tierBatchTint * 0.97,
          tierBaseY: tierY0,
          uOffset: uOffsetBase + 0.13,
          autoDepthShade: true,
          cullFaces: FACE_TOP | FACE_BOT | FACE_POS_Z | FACE_POS_X | FACE_NEG_X,
        },
        {
          cx: -wallOffset,
          cy,
          cz: 0,
          sx: wallThick,
          sy,
          sz: innerHalf * 2,
          shade: tierBatchTint * 0.95,
          tierBaseY: tierY0,
          uOffset: uOffsetBase + 0.31,
          autoDepthShade: true,
          cullFaces: FACE_TOP | FACE_BOT | FACE_NEG_X | FACE_POS_Z | FACE_NEG_Z,
        },
        {
          cx: wallOffset,
          cy,
          cz: 0,
          sx: wallThick,
          sy,
          sz: innerHalf * 2,
          shade: tierBatchTint * 0.95,
          tierBaseY: tierY0,
          uOffset: uOffsetBase + 0.44,
          autoDepthShade: true,
          cullFaces: FACE_TOP | FACE_BOT | FACE_POS_X | FACE_POS_Z | FACE_NEG_Z,
        }
      )
    }
    tierIdx += 1
  }

  crownBoxes.push({
    cx: 0,
    cy: yTop - 0.16,
    cz: 0,
    sx: innerHalf * 2 + wallThick * 2,
    sy: 0.34,
    sz: innerHalf * 2 + wallThick * 2,
    r: 0.1,
    g: 0.1,
    b: 0.12,
    cullFaces: FACE_TOP | FACE_POS_X | FACE_NEG_X | FACE_POS_Z | FACE_NEG_Z,
  })
}

const _spanUpAxis = new THREE.Vector3(0, 1, 0)
const _spanDir = new THREE.Vector3()
const _spanQuat = new THREE.Quaternion()
const _spanEuler = new THREE.Euler(0, 0, 0, 'XYZ')

function pushSpanBeamBox(boxes, p0, p1, thicknessX, thicknessZ, shadeRgb, extra = {}) {
  const dx = p1[0] - p0[0]
  const dy = p1[1] - p0[1]
  const dz = p1[2] - p0[2]
  const len = Math.hypot(dx, dy, dz)
  if (len < 1e-4) return

  _spanDir.set(dx / len, dy / len, dz / len)
  _spanQuat.setFromUnitVectors(_spanUpAxis, _spanDir)
  _spanEuler.setFromQuaternion(_spanQuat, 'XYZ')

  boxes.push({
    cx: (p0[0] + p1[0]) * 0.5,
    cy: (p0[1] + p1[1]) * 0.5,
    cz: (p0[2] + p1[2]) * 0.5,
    sx: thicknessX,
    sy: len,
    sz: thicknessZ,
    rx: _spanEuler.x,
    ry: _spanEuler.y,
    rz: _spanEuler.z,
    r: shadeRgb[0],
    g: shadeRgb[1],
    b: shadeRgb[2],
    ...extra,
  })
}

/**
 * Adds guide-rail soffit starter anchors (always anchored into the y = 3.60m ceiling slab)
 * and, when the corridor elevator portal is enabled, structurally continuous corner stanchions,
 * column-head transfer brackets, front upper transom bulkheads, and side throat casing bridging
 * `y = 2.45..2.64m` portals up to `y = 3.50..3.60m` without impinging on beacons, pilasters,
 * ceiling beams, or the cab/guide-shoe envelope (`±1.43m..±1.54m`).
 */
function appendPortalToSoffitContinuity({
  kind,
  hasPortal,
  localSides,
  steelBoxes,
  trimBoxes,
  railMinY,
  tintFrame,
  tintTrim,
}) {
  // 1. Guide rail soffit starter anchors (anchor yMin=2.94/2.98 rails directly up to slab soffit y=3.60)
  for (const sx of [-1, 1]) {
    steelBoxes.push(
      // Vertical soffit anchor backing plate strictly behind rail baseplate (|x|=1.445..1.545)
      {
        cx: sx * 1.495,
        cy: (railMinY + 3.6) * 0.5,
        cz: 0,
        sx: 0.095,
        sy: 3.6 - railMinY,
        sz: 0.24,
        r: tintFrame[0] * 0.94,
        g: tintFrame[1] * 0.94,
        b: tintFrame[2] * 0.94,
        cullFaces: FACE_TOP,
      },
      // Lower rail foot saddle clamping rail bottom cleanly
      {
        cx: sx * 1.45,
        cy: railMinY + 0.04,
        cz: 0,
        sx: 0.13,
        sy: 0.08,
        sz: 0.2,
        r: tintTrim[0],
        g: tintTrim[1],
        b: tintTrim[2],
      }
    )
    // Twin diagonal knee-brace gussets linking lower rail foot up into ceiling slab edge
    for (const sz of [-0.085, 0.085]) {
      pushSpanBeamBox(
        steelBoxes,
        [sx * 1.49, railMinY + 0.06, sz],
        [sx * 1.55, 3.58, sz],
        0.045,
        0.045,
        [tintFrame[0] * 0.9, tintFrame[1] * 0.9, tintFrame[2] * 0.9]
      )
    }
  }

  if (!hasPortal) {
    return
  }

  const portalColTopY = kind === 'start' ? 2.58 : 2.6
  const stanTopY = kind === 'start' ? 3.54 : 3.48
  const stanH = stanTopY - portalColTopY
  const stanCy = portalColTopY + stanH * 0.5
  const stanTargetBoxes = kind === 'exit' ? trimBoxes : steelBoxes

  // 2. Corner Column-Head Transfer Brackets & Vertical Shaft Transition Stanchions
  //    Stanchions sit at (±1.485, ±1.485) -> span [1.43..1.54], strictly clear of ±1.34 cab
  //    AND strictly inside ±1.55 pilaster capitals & ±1.61 ceiling beams.
  //    Column-head shoes span y = 2.58/2.60 .. 2.775, stopping cleanly below y=2.79 pilaster capital.
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      stanTargetBoxes.push({
        cx: sx * 1.485,
        cy: stanCy,
        cz: sz * 1.485,
        sx: 0.11,
        sy: stanH,
        sz: 0.11,
        r: tintTrim[0] * 0.96,
        g: tintTrim[1] * 0.96,
        b: tintTrim[2] * 0.98,
        cullFaces: kind === 'exit' ? FACE_TOP : 0,
      })

      const shoeBottomY = portalColTopY
      const shoeTopY = 2.775
      const shoeH = shoeTopY - shoeBottomY
      steelBoxes.push({
        cx: sx * 1.58,
        cy: shoeBottomY + shoeH * 0.5,
        cz: sz * 1.58,
        sx: 0.2,
        sy: shoeH,
        sz: 0.2,
        r: tintFrame[0] * 0.92,
        g: tintFrame[1] * 0.92,
        b: tintFrame[2] * 0.94,
      })
    }
  }

  // 3. Front Doorway Upper Transom Bulkhead & Stiffeners (z ≈ -1.50)
  if (kind === 'exit') {
    // Exit headerTransom stops at y=2.64 (z=-1.56), emergency beacons occupy x=±1.16, y=2.625..2.80, z=-1.675..-1.485.
    // Place upper throat bulkhead strictly above beacon top (y=2.875..3.48) + protective brow hood at y=2.845,
    // and anchor vertical stiffener ribs strictly outside x=±1.16 beacon bays!
    trimBoxes.push(
      {
        cx: 0,
        cy: 3.175,
        cz: -1.49,
        sx: 2.86,
        sy: 0.61,
        sz: 0.08,
        r: tintTrim[0] * 0.92,
        g: tintTrim[1] * 0.94,
        b: tintTrim[2] * 0.98,
        cullFaces: FACE_TOP,
      },
      {
        cx: 0,
        cy: 2.845,
        cz: -1.545,
        sx: 2.88,
        sy: 0.06,
        sz: 0.15,
        r: tintTrim[0] * 0.98,
        g: tintTrim[1] * 0.98,
        b: tintTrim[2],
      }
    )
    for (const rx of [-1.36, -0.78, 0, 0.78, 1.36]) {
      steelBoxes.push({
        cx: rx,
        cy: 2.73,
        cz: -1.515,
        sx: 0.075,
        sy: 0.18,
        sz: 0.09,
        r: tintFrame[0] * 0.95,
        g: tintFrame[1] * 0.96,
        b: tintFrame[2] * 0.98,
      })
    }
  } else {
    // Start doorHeaderTrack sits at y=2.31..2.45 (slight tilt up to ~2.48 at left edge), dead lamps at y=2.32..2.44.
    // Bridge y=2.48..3.52 with weathered steel channel header + upper bulkhead fascia & vertical mullions.
    steelBoxes.push(
      {
        cx: 0,
        cy: 2.535,
        cz: -1.505,
        sx: 2.88,
        sy: 0.11,
        sz: 0.12,
        r: tintFrame[0] * 0.9,
        g: tintFrame[1] * 0.84,
        b: tintFrame[2] * 0.8,
      },
      {
        cx: 0,
        cy: 3.065,
        cz: -1.505,
        sx: 2.86,
        sy: 0.95,
        sz: 0.075,
        r: tintTrim[0] * 0.86,
        g: tintTrim[1] * 0.82,
        b: tintTrim[2] * 0.78,
      }
    )
    for (const rx of [-1.36, -0.58, 0.58, 1.36]) {
      steelBoxes.push({
        cx: rx,
        cy: 2.99,
        cz: -1.495,
        sx: 0.075,
        sy: 1.04,
        sz: 0.095,
        r: tintFrame[0] * 0.94,
        g: tintFrame[1] * 0.88,
        b: tintFrame[2] * 0.84,
      })
    }
  }

  // 4. Side & Rear Throat Continuity Framing (closed sides get casing fascia; open braided sides get lintels)
  const panelBottomY = portalColTopY - 0.02
  const panelTopY = kind === 'exit' ? 3.48 : 3.52
  const panelH = panelTopY - panelBottomY
  const panelCy = panelBottomY + panelH * 0.5
  const lintelBottomY = 2.64
  const lintelH = panelTopY - lintelBottomY
  const lintelCy = lintelBottomY + lintelH * 0.5

  // Rear (+Z)
  if (!localSides.rear) {
    trimBoxes.push({
      cx: 0,
      cy: panelCy,
      cz: 1.5,
      sx: 2.86,
      sy: panelH,
      sz: 0.065,
      r: tintTrim[0] * 0.9,
      g: tintTrim[1] * 0.9,
      b: tintTrim[2] * 0.92,
    })
    steelBoxes.push({
      cx: 0,
      cy: 3.04,
      cz: 1.495,
      sx: 2.88,
      sy: 0.09,
      sz: 0.09,
      r: tintFrame[0] * 0.92,
      g: tintFrame[1] * 0.92,
      b: tintFrame[2] * 0.94,
    })
  } else {
    trimBoxes.push({
      cx: 0,
      cy: lintelCy,
      cz: 1.5,
      sx: 2.86,
      sy: lintelH,
      sz: 0.07,
      r: tintTrim[0] * 0.92,
      g: tintTrim[1] * 0.92,
      b: tintTrim[2] * 0.94,
    })
  }

  // Left (-X) & Right (+X) — split cleanly around z=0 guide rails (z <= -0.24 and z >= 0.24)
  for (const [sideKey, sxSign] of [
    ['left', -1],
    ['right', 1],
  ]) {
    const isClosed = !localSides[sideKey]
    const y0 = isClosed ? panelBottomY : lintelBottomY
    const h = isClosed ? panelH : lintelH
    const cy = isClosed ? panelCy : lintelCy
    for (const zBay of [
      [-1.43, -0.24],
      [0.24, 1.43],
    ]) {
      const spanZ = zBay[1] - zBay[0]
      const cz = (zBay[0] + zBay[1]) * 0.5
      trimBoxes.push({
        cx: sxSign * 1.5,
        cy,
        cz,
        sx: 0.065,
        sy: h,
        sz: spanZ,
        r: tintTrim[0] * 0.9,
        g: tintTrim[1] * 0.9,
        b: tintTrim[2] * 0.92,
      })
      if (isClosed && y0 < 3.04) {
        steelBoxes.push({
          cx: sxSign * 1.495,
          cy: 3.04,
          cz,
          sx: 0.09,
          sy: 0.09,
          sz: spanZ,
          r: tintFrame[0] * 0.92,
          g: tintFrame[1] * 0.92,
          b: tintFrame[2] * 0.94,
        })
      }
    }
  }
}

/**
 * Replaces the sparse raw ceiling slab cutout edges of the Start shaft with a complete,
 * irregular steel/concrete perimeter framing assembly (`y = 3.48 .. 4.44m`):
 * full-depth darkened concrete throat backing, segmented irregular cast curb bays with
 * fracture notches, damaged bent steel angle-curb & return lips, and exposed rebar anchored
 * strictly inside actual fractured spall breaks (clearing the `±1.34m` cab envelope).
 */
function appendStartSlabEdgeFraming({
  concreteBoxes,
  spallCoreBoxes,
  concreteEdgeBoxes,
  steelBoxes,
  rebarParts,
  rng,
  fadeStartY,
  fadeEndY,
}) {
  const slabBot = 3.58
  const slabTop = 4.44
  const fullH = slabTop - slabBot
  const fullCy = slabBot + fullH * 0.5

  // 1. Continuous recessed darkened concrete throat backing around all 4 slab cut edges (±1.522m)
  //    Ensures ZERO raw ceiling-deck slab cut thickness is left bare or exposed.
  spallCoreBoxes.push(
    { cx: 0, cy: fullCy, cz: -1.524, sx: 3.12, sy: fullH, sz: 0.044, tierBaseY: 1.2, r: 0.72, g: 0.7, b: 0.68, cullFaces: FACE_NEG_Z },
    { cx: 0, cy: fullCy, cz: 1.524, sx: 3.12, sy: fullH, sz: 0.044, tierBaseY: 1.2, r: 0.72, g: 0.7, b: 0.68, cullFaces: FACE_POS_Z },
    { cx: -1.524, cy: fullCy, cz: 0, sx: 0.044, sy: fullH, sz: 2.98, tierBaseY: 1.2, r: 0.7, g: 0.68, b: 0.66, cullFaces: FACE_NEG_X },
    { cx: 1.524, cy: fullCy, cz: 0, sx: 0.044, sy: fullH, sz: 2.98, tierBaseY: 1.2, r: 0.7, g: 0.68, b: 0.66, cullFaces: FACE_POS_X }
  )

  // 2. Irregular multi-bay framed concrete curb segments + fracture pockets & supported rebar
  const sides = [
    { key: 'N', axis: 'z', sign: -1, uStart: -1.44, uEnd: 1.44, breakBay: 1 },
    { key: 'S', axis: 'z', sign: 1, uStart: -1.44, uEnd: 1.44, breakBay: 3 },
    { key: 'W', axis: 'x', sign: -1, uStart: -1.44, uEnd: 1.44, breakBay: 1 },
    { key: 'E', axis: 'x', sign: 1, uStart: -1.44, uEnd: 1.44, breakBay: 3 },
  ]

  const baysPerSide = 5
  for (let sIdx = 0; sIdx < sides.length; sIdx += 1) {
    const side = sides[sIdx]
    const totalSpan = side.uEnd - side.uStart
    const bayStep = totalSpan / baysPerSide

    for (let b = 0; b < baysPerSide; b += 1) {
      const u0 = side.uStart + b * bayStep
      const u1 = u0 + bayStep
      const uMid = (u0 + u1) * 0.5
      const span = u1 - u0
      const isBreak = b === side.breakBay || (b === (side.breakBay + 2) % baysPerSide && sIdx % 2 === 0)

      // Upper curb segment rises to slabTop; broken bays stop shorter vertically exposing recessed core & rebar
      const bayBotY = isBreak ? 3.84 + rng() * 0.14 : 3.59 + rng() * 0.05
      const bayH = slabTop - bayBotY
      const bayCy = bayBotY + bayH * 0.5
      const shade = (isBreak ? 0.82 : 0.9) + rng() * 0.1

      const box =
        side.axis === 'z'
          ? {
              cx: uMid,
              cy: bayCy,
              cz: side.sign * 1.492,
              sx: span - 0.014,
              sy: bayH,
              sz: 0.036,
              tierBaseY: 1.2,
              shade,
              autoDepthShade: true,
              cullFaces: side.sign < 0 ? FACE_NEG_Z : FACE_POS_Z,
            }
          : {
              cx: side.sign * 1.492,
              cy: bayCy,
              cz: uMid,
              sx: 0.036,
              sy: bayH,
              sz: span - 0.014,
              tierBaseY: 1.2,
              shade,
              autoDepthShade: true,
              cullFaces: side.sign < 0 ? FACE_NEG_X : FACE_POS_X,
            }
      concreteBoxes.push(box)

      if (isBreak) {
        // Jagged fractured concrete lip chunk at top of break pocket (strictly outside ±1.42m)
        const tilt = (rng() < 0.5 ? 1 : -1) * (0.08 + rng() * 0.12)
        concreteEdgeBoxes.push(
          side.axis === 'z'
            ? {
                cx: uMid + (rng() - 0.5) * 0.08,
                cy: bayBotY - 0.04,
                cz: side.sign * 1.475,
                sx: span * 0.62,
                sy: 0.16,
                sz: 0.08,
                rx: -side.sign * 0.14,
                rz: tilt,
                r: 0.84,
                g: 0.82,
                b: 0.79,
              }
            : {
                cx: side.sign * 1.475,
                cy: bayBotY - 0.04,
                cz: uMid + (rng() - 0.5) * 0.08,
                sx: 0.08,
                sy: 0.16,
                sz: span * 0.62,
                rx: tilt,
                rz: side.sign * 0.14,
                r: 0.84,
                g: 0.82,
                b: 0.79,
              }
        )

        // Avoid placing protruding rebar right over W/E guide rails (|z| < 0.24)
        const overlapsRail = side.axis === 'x' && Math.abs(uMid) < 0.24
        if (!overlapsRail) {
          // 2 curved vertical bent rebars anchored directly inside the fractured concrete bay
          for (let rIdx = 0; rIdx < 2; rIdx += 1) {
            const uOff = (rIdx === 0 ? -0.14 : 0.14) + (rng() - 0.5) * 0.06
            const uPos = clamp(uMid + uOff, -1.32, 1.32)
            const yRoot = bayBotY + 0.04
            const yTip = 3.52 + rng() * 0.14
            const dRoot = side.sign * 1.522
            const dTip = side.sign * (1.422 + rng() * 0.025)

            const p0 =
              side.axis === 'z'
                ? new THREE.Vector3(uPos, yRoot, dRoot)
                : new THREE.Vector3(dRoot, yRoot, uPos)
            const pMid =
              side.axis === 'z'
                ? new THREE.Vector3(uPos + (rng() - 0.5) * 0.05, (yRoot + yTip) * 0.5 + 0.03, (dRoot + dTip) * 0.5)
                : new THREE.Vector3((dRoot + dTip) * 0.5, (yRoot + yTip) * 0.5 + 0.03, uPos + (rng() - 0.5) * 0.05)
            const p1 =
              side.axis === 'z'
                ? new THREE.Vector3(uPos + (rng() - 0.5) * 0.06, yTip, dTip)
                : new THREE.Vector3(dTip, yTip, uPos + (rng() - 0.5) * 0.06)

            const curve = new THREE.CatmullRomCurve3([p0, pMid, p1])
            const bar = new THREE.TubeGeometry(curve, 6, 0.013, 5, false)
            rebarParts.push(
              applyVerticalVertexColorAttenuation(bar, fadeStartY, fadeEndY, [0.95, 0.85, 0.8])
            )
          }

          // 1 exposed horizontal tie-bar spanning the fractured concrete pocket
          const tieY = bayBotY - 0.08
          const dTie = side.sign * 1.488
          const t0 =
            side.axis === 'z'
              ? new THREE.Vector3(u0 + 0.02, tieY, dTie)
              : new THREE.Vector3(dTie, tieY, u0 + 0.02)
          const tMid =
            side.axis === 'z'
              ? new THREE.Vector3(uMid, tieY - 0.015, dTie - side.sign * 0.018)
              : new THREE.Vector3(dTie - side.sign * 0.018, tieY - 0.015, uMid)
          const t1 =
            side.axis === 'z'
              ? new THREE.Vector3(u1 - 0.02, tieY + 0.01, dTie)
              : new THREE.Vector3(dTie, tieY + 0.01, u1 - 0.02)
          const tieCurve = new THREE.CatmullRomCurve3([t0, tMid, t1])
          const tieBar = new THREE.TubeGeometry(tieCurve, 5, 0.011, 5, false)
          rebarParts.push(
            applyVerticalVertexColorAttenuation(tieBar, fadeStartY, fadeEndY, [0.92, 0.82, 0.78])
          )
        }
      } else {
        // Intact/chipped steel angle curb & lower soffit return lip enclosing the slab soffit perimeter
        const tiltZ = (rng() - 0.5) * 0.04
        if (side.axis === 'z') {
          steelBoxes.push(
            {
              cx: uMid,
              cy: 3.575,
              cz: side.sign * 1.485,
              sx: span - 0.008,
              sy: 0.14,
              sz: 0.065,
              rz: tiltZ,
              r: 0.84,
              g: 0.7,
              b: 0.62,
            },
            {
              cx: uMid,
              cy: 3.505,
              cz: side.sign * 1.462,
              sx: span - 0.008,
              sy: 0.045,
              sz: 0.09,
              rz: tiltZ,
              r: 0.8,
              g: 0.66,
              b: 0.58,
            }
          )
        } else {
          steelBoxes.push(
            {
              cx: side.sign * 1.485,
              cy: 3.575,
              cz: uMid,
              sx: 0.065,
              sy: 0.14,
              sz: span - 0.008,
              rx: tiltZ,
              r: 0.84,
              g: 0.7,
              b: 0.62,
            },
            {
              cx: side.sign * 1.462,
              cy: 3.505,
              cz: uMid,
              sx: 0.09,
              sy: 0.045,
              sz: span - 0.008,
              rx: tiltZ,
              r: 0.8,
              g: 0.66,
              b: 0.58,
            }
          )
        }
      }
    }
  }

  // Corner bolted steel angle gusset splices locking slab-edge collar into the 4 corners (±1.465, 3.55, ±1.465)
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      steelBoxes.push({
        cx: sx * 1.465,
        cy: 3.555,
        cz: sz * 1.465,
        sx: 0.14,
        sy: 0.16,
        sz: 0.14,
        r: 0.82,
        g: 0.68,
        b: 0.6,
      })
    }
  }
}

/**
 * Builds a feathered 8-triangle RGBA vertex-colored stain streak quad on a shaft wall
 * (`wallKey` in `'N' | 'S' | 'W' | 'E'`) with zero hard borders and smooth upper Y fade.
 */
function appendFeatheredStainQuad({
  positions,
  normals,
  colors,
  uvs,
  indices,
  wallKey,
  depth,
  u0,
  u1,
  y0,
  y1,
  rgb,
  peakAlpha,
  fadeStartY,
  fadeEndY,
}) {
  const width = u1 - u0
  const height = y1 - y0
  if (width < 0.024 || height < 0.08 || peakAlpha <= 0.01) return

  const padU = Math.min(width * 0.28, 0.045)
  const padYTop = Math.min(height * 0.12, 0.06)
  const padYBot = Math.min(height * 0.36, 0.22)
  const iu0 = u0 + padU
  const iu1 = u1 - padU
  const iy0 = y0 + padYBot
  const iy1 = y1 - padYTop
  if (iu1 <= iu0 + 0.004 || iy1 <= iy0 + 0.01) return

  const base = positions.length / 3
  const ring = [
    [u0, y0, 0],
    [u1, y0, 0],
    [u1, y1, 0],
    [u0, y1, 0],
    [iu0, iy0, peakAlpha * 0.42],
    [iu1, iy0, peakAlpha * 0.42],
    [iu1, iy1, peakAlpha],
    [iu0, iy1, peakAlpha],
  ]

  let nx = 0
  let nz = 0
  if (wallKey === 'N') nz = 1
  else if (wallKey === 'S') nz = -1
  else if (wallKey === 'W') nx = 1
  else nx = -1

  for (let i = 0; i < 8; i += 1) {
    const [u, y, alpha] = ring[i]
    let wx
    let wz
    if (wallKey === 'N') {
      wx = u
      wz = -depth
    } else if (wallKey === 'S') {
      wx = -u
      wz = depth
    } else if (wallKey === 'W') {
      wx = -depth
      wz = -u
    } else {
      wx = depth
      wz = u
    }

    positions.push(wx, y, wz)
    normals.push(nx, 0, nz)
    uvs.push((u + 1.54) / 3.08, clamp((y - 4.4) / 3.2, 0, 1))

    const vis = computeShaftDepthVisibility(y, fadeStartY, fadeEndY, 0.02)
    const shade = 0.28 + 0.72 * vis
    colors.push(rgb[0] * shade, rgb[1] * shade, rgb[2] * shade, alpha * clamp(vis * 1.15, 0, 1))
  }

  // Center core quad (4,5,6,7) + 4 feathered border trapezoids (CCW looking opposite normal)
  const tris = [
    4, 5, 6, 4, 6, 7,
    0, 1, 5, 0, 5, 4,
    1, 2, 6, 1, 6, 5,
    2, 3, 7, 2, 7, 6,
    3, 0, 4, 3, 4, 7,
  ]
  for (let i = 0; i < tris.length; i += 1) {
    indices.push(base + tris[i])
  }
}

/**
 * Appends a tapered crack segment quad oriented in `(U, Y)` wall-local coordinates.
 */
function appendCrackSegmentQuad({
  positions,
  normals,
  colors,
  uvs,
  indices,
  wallKey,
  depth,
  u0,
  y0,
  u1,
  y1,
  halfWidth0,
  halfWidth1,
  rgb,
  fadeStartY,
  fadeEndY,
}) {
  const du = u1 - u0
  const dy = y1 - y0
  const len = Math.hypot(du, dy)
  if (len < 0.01) return

  const pu = dy / len
  const py = -du / len
  const hw0 = Math.max(0.004, halfWidth0)
  const hw1 = Math.max(0.003, halfWidth1)

  const pts = [
    [u0 - pu * hw0, y0 - py * hw0],
    [u0 + pu * hw0, y0 + py * hw0],
    [u1 + pu * hw1, y1 + py * hw1],
    [u1 - pu * hw1, y1 - py * hw1],
  ]

  let nx = 0
  let nz = 0
  if (wallKey === 'N') nz = 1
  else if (wallKey === 'S') nz = -1
  else if (wallKey === 'W') nx = 1
  else nx = -1

  const base = positions.length / 3
  for (let i = 0; i < 4; i += 1) {
    const [u, y] = pts[i]
    let wx
    let wz
    if (wallKey === 'N') {
      wx = u
      wz = -depth
    } else if (wallKey === 'S') {
      wx = -u
      wz = depth
    } else if (wallKey === 'W') {
      wx = -depth
      wz = -u
    } else {
      wx = depth
      wz = u
    }
    positions.push(wx, y, wz)
    normals.push(nx, 0, nz)
    uvs.push((u + 1.54) / 3.08, clamp((y - 4.4) / 3.2, 0, 1))
    const vis = computeShaftDepthVisibility(y, fadeStartY, fadeEndY, 0.04)
    const s = 0.25 + 0.75 * vis
    colors.push(rgb[0] * s, rgb[1] * s, rgb[2] * s)
  }

  indices.push(base, base + 1, base + 2, base, base + 2, base + 3)
}

function buildBufferGeoFromArrays(arrays, alphaChannels = 3) {
  if (!arrays || arrays.indices.length === 0) return null
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(arrays.positions, 3))
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(arrays.normals, 3))
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(arrays.uvs, 2))
  geo.setAttribute('color', new THREE.Float32BufferAttribute(arrays.colors, alphaChannels))
  geo.setIndex(arrays.indices)
  geo.computeBoundingBox()
  geo.computeBoundingSphere()
  return geo
}

/**
 * Generates independent, deterministic procedural concrete construction details and
 * weathering across all 4 shaft enclosure walls (`N, S, W, E`) while strictly respecting
 * corner stanchions, guide rails/brackets, beams, ledges, conduits, counterweight, and
 * the `±1.34m` / `±1.41m` moving cab envelope (`|coord| >= 1.472m` everywhere).
 */
function appendShaftConcreteWeathering({
  kind,
  cutout,
  worldSeed,
  yBottom,
  yTop,
  fadeStartY,
  fadeEndY,
  concreteBoxes,
  spallCoreBoxes,
  concreteEdgeBoxes,
  rebarParts,
  beamHeights,
  ledgeHeights,
  railBracketYsLeft = [],
  railBracketYsRight = [],
}) {
  const isStart = kind === 'start'
  const rng = createRng(`${kind}-shaft-detail-${cutout.row}-${cutout.col}-${worldSeed ?? 0}`)

  const crackArraysPrimary = { positions: [], normals: [], colors: [], uvs: [], indices: [] }
  const crackArraysFine = { positions: [], normals: [], colors: [], uvs: [], indices: [] }
  const stainArraysPrimary = { positions: [], normals: [], colors: [], uvs: [], indices: [] }
  const stainArraysFine = { positions: [], normals: [], colors: [], uvs: [], indices: [] }

  const wallKeys = ['N', 'S', 'W', 'E']
  const wallDepth = 1.54
  const tierHeight = 3.2

  // Helper: map wall-local horizontal `u` (oriented facing viewer) to shaft `(x, z)`
  const wallBox = (wallKey, uCenter, yCenter, depthOffsetFromWall, uSpan, sy, thickness) => {
    const d = wallDepth - depthOffsetFromWall
    if (wallKey === 'N') {
      return { cx: uCenter, cy: yCenter, cz: -d, sx: uSpan, sy, sz: thickness, cullFaces: FACE_NEG_Z }
    }
    if (wallKey === 'S') {
      return { cx: -uCenter, cy: yCenter, cz: d, sx: uSpan, sy, sz: thickness, cullFaces: FACE_POS_Z }
    }
    if (wallKey === 'W') {
      return { cx: -d, cy: yCenter, cz: -uCenter, sx: thickness, sy, sz: uSpan, cullFaces: FACE_NEG_X }
    }
    return { cx: d, cy: yCenter, cz: uCenter, sx: thickness, sy, sz: uSpan, cullFaces: FACE_POS_X }
  }

  // Helper: check exclusions against beams, ledges, corners, rails, counterweight, conduits, junction boxes
  const isClearOnWall = (wallKey, u0, u1, y0, y1) => {
    if (u0 < -1.32 || u1 > 1.32) return false
    if (y0 < yBottom + 0.14 || y1 > yTop - 1.1) return false

    for (let i = 0; i < beamHeights.length; i += 1) {
      if (y1 > beamHeights[i] - 0.24 && y0 < beamHeights[i] + 0.24) return false
    }
    for (let i = 0; i < ledgeHeights.length; i += 1) {
      if (y1 > ledgeHeights[i] - 0.26 && y0 < ledgeHeights[i] + 0.26) return false
    }

    // Guide rails run at z=0 on West/East walls (u = -z on W, u = +z on E)
    if ((wallKey === 'W' || wallKey === 'E') && u1 > -0.24 && u0 < 0.24) {
      return false
    }
    // Rear counterweight track runs at x∈[-0.48..0.48] on South wall
    if (wallKey === 'S' && u1 > -0.48 && u0 < 0.48) {
      return false
    }
    // Exit conduits on West (z∈[-1.32..-0.64] -> u=-z∈[0.64..1.32]) & cable tray on East (z∈[0.66..1.20])
    if (!isStart && wallKey === 'W' && u1 > 0.62 && u0 < 1.34) return false
    if (!isStart && wallKey === 'E' && u1 > 0.64 && u0 < 1.22) return false
    // Start severed junction boxes (W: z=-0.92 -> u=+0.92, y=4.85; E: z=0.88 -> u=+0.88, y=7.15)
    if (isStart && wallKey === 'W' && u1 > 0.68 && u0 < 1.18 && y1 > 4.5 && y0 < 5.25) return false
    if (isStart && wallKey === 'E' && u1 > 0.62 && u0 < 1.15 && y1 > 6.8 && y0 < 7.55) return false

    return true
  }

  // 1. Horizontal Concrete Pour Seams + Staggered Formwork Panel Divisions + Form-Tie Holes
  const pourJointYs = []
  for (let y = yBottom + tierHeight; y < yTop - 0.9; y += tierHeight) {
    pourJointYs.push(y)
  }
  if (isStart) {
    // Intermediate cold-joint pour lifts on the older start shaft
    for (let y = yBottom + 1.6; y < fadeEndY; y += tierHeight) {
      pourJointYs.push(y)
    }
  }

  for (let jIdx = 0; jIdx < pourJointYs.length; jIdx += 1) {
    const jy = pourJointYs[jIdx]
    const blockedByBeam =
      beamHeights.some((by) => Math.abs(jy - by) < 0.22) ||
      ledgeHeights.some((ly) => Math.abs(jy - ly) < 0.22)
    if (blockedByBeam) continue

    for (let wIdx = 0; wIdx < wallKeys.length; wIdx += 1) {
      const wallKey = wallKeys[wIdx]
      const yOff = isStart ? (rng() - 0.5) * 0.025 : 0
      const seamY = jy + yOff
      // Split across guide rail / counterweight slots cleanly
      const segs =
        wallKey === 'W' || wallKey === 'E'
          ? [
              [-1.34, -0.22],
              [0.22, 1.34],
            ]
          : wallKey === 'S'
            ? [
                [-1.34, -0.46],
                [0.46, 1.34],
              ]
            : [[-1.34, 1.34]]

      for (let s = 0; s < segs.length; s += 1) {
        const [su0, su1] = segs[s]
        const span = su1 - su0
        const uc = (su0 + su1) * 0.5
        // Dark mortar recess groove + stepped concrete cast pour lip right above it
        spallCoreBoxes.push({
          ...wallBox(wallKey, uc, seamY, 0.005, span, isStart ? 0.024 : 0.016, 0.01),
          r: isStart ? 0.58 : 0.68,
          g: isStart ? 0.56 : 0.7,
          b: isStart ? 0.54 : 0.74,
          autoDepthShade: true,
        })
        concreteBoxes.push({
          ...wallBox(wallKey, uc, seamY + 0.022, 0.009, span, isStart ? 0.024 : 0.018, 0.018),
          shade: (isStart ? 0.88 : 0.94) + (rng() - 0.5) * 0.05,
          tierBaseY: jy,
          autoDepthShade: true,
        })
      }

      // Water/mineral efflorescence weeping down from select pour seams
      if (seamY < fadeEndY - 1.5 && rng() < (isStart ? 0.72 : 0.42)) {
        const stainU = (rng() < 0.5 ? -1 : 1) * (0.52 + rng() * 0.65)
        const stainH = (isStart ? 0.65 : 0.42) + rng() * 0.7
        if (isClearOnWall(wallKey, stainU - 0.14, stainU + 0.14, seamY - stainH, seamY)) {
          appendFeatheredStainQuad({
            ...(rng() < 0.65 ? stainArraysPrimary : stainArraysFine),
            wallKey,
            depth: 1.536,
            u0: stainU - (0.06 + rng() * 0.06),
            u1: stainU + (0.06 + rng() * 0.06),
            y0: seamY - stainH,
            y1: seamY + 0.02,
            rgb: isStart ? [0.46, 0.42, 0.38] : [0.58, 0.64, 0.72],
            peakAlpha: isStart ? 0.52 : 0.34,
            fadeStartY,
            fadeEndY,
          })
        }
      }
    }
  }

  // Formwork panel vertical division ribs & form-tie holes per 3.2m tier
  const placedSpalls = []
  let tieCounter = 0
  for (let tierY0 = yBottom; tierY0 < Math.min(yTop - 1.2, fadeEndY + 1.2); tierY0 += tierHeight) {
    const tierY1 = Math.min(yTop - 1.0, tierY0 + tierHeight)
    if (tierY1 - tierY0 < 1.2) continue

    for (let wIdx = 0; wIdx < wallKeys.length; wIdx += 1) {
      const wallKey = wallKeys[wIdx]
      // Vertical formwork board panel joint seams (2 staggered seams per wall)
      const panelJointUs = [-0.62 + ((wIdx + Math.round(tierY0)) % 2) * 0.16, 0.56 - ((wIdx % 2) * 0.14)]
      for (let pIdx = 0; pIdx < panelJointUs.length; pIdx += 1) {
        const pu = panelJointUs[pIdx]
        if (!isClearOnWall(wallKey, pu - 0.04, pu + 0.04, tierY0 + 0.2, tierY1 - 0.2)) continue
        const pH = (tierY1 - tierY0) * 0.84
        const pCy = (tierY0 + tierY1) * 0.5
        spallCoreBoxes.push({
          ...wallBox(wallKey, pu, pCy, 0.004, 0.018, pH, 0.008),
          r: isStart ? 0.62 : 0.74,
          g: isStart ? 0.6 : 0.76,
          b: isStart ? 0.58 : 0.8,
          autoDepthShade: true,
        })
      }

      // Form-tie holes grid (2 heights x 2..3 horizontal positions)
      const tieRows = [tierY0 + 0.72, tierY0 + 2.18]
      const tieCols = [-0.94, -0.38, 0.42, 0.96]
      for (let ryIdx = 0; ryIdx < tieRows.length; ryIdx += 1) {
        const ty = tieRows[ryIdx] + (isStart ? (rng() - 0.5) * 0.05 : 0)
        for (let cxIdx = 0; cxIdx < tieCols.length; cxIdx += 1) {
          const tu = tieCols[cxIdx] + (isStart ? (rng() - 0.5) * 0.04 : 0)
          if (!isClearOnWall(wallKey, tu - 0.08, tu + 0.08, ty - 0.08, ty + 0.08)) continue
          if (rng() > (isStart ? 0.8 : 0.88)) continue

          tieCounter += 1
          const isFine = tieCounter % 2 === 1
          const socketTint = isStart ? 0.45 : 0.58
          spallCoreBoxes.push({
            ...wallBox(wallKey, tu, ty, 0.006, 0.056, 0.056, 0.012),
            r: socketTint,
            g: socketTint,
            b: socketTint + (isStart ? -0.02 : 0.04),
            autoDepthShade: true,
          })
          // Grout plug or rusted tie nub inside form-tie cone
          if (rng() < 0.65) {
            concreteEdgeBoxes.push({
              ...wallBox(wallKey, tu, ty, 0.012, 0.028, 0.028, 0.01),
              r: isStart ? 0.76 : 0.84,
              g: isStart ? 0.64 : 0.86,
              b: isStart ? 0.58 : 0.9,
              autoDepthShade: true,
            })
          }
          // Subtle rust / mineral weep trail beneath tie hole
          if (rng() < (isStart ? 0.46 : 0.22)) {
            const weepH = (isStart ? 0.36 : 0.22) + rng() * 0.38
            if (isClearOnWall(wallKey, tu - 0.06, tu + 0.06, ty - weepH, ty)) {
              appendFeatheredStainQuad({
                ...(isFine ? stainArraysFine : stainArraysPrimary),
                wallKey,
                depth: 1.536,
                u0: tu - 0.036,
                u1: tu + 0.036,
                y0: ty - weepH,
                y1: ty,
                rgb: isStart ? [0.58, 0.34, 0.2] : [0.56, 0.62, 0.7],
                peakAlpha: isStart ? 0.48 : 0.28,
                fadeStartY,
                fadeEndY,
              })
            }
          }
        }
      }

      // Casting irregularity / mortar skim patch (subtle 8-14mm proud/recessed concrete zone)
      if (rng() < (isStart ? 0.68 : 0.34)) {
        const pu = (rng() < 0.5 ? -1 : 1) * (0.45 + rng() * 0.55)
        const py = tierY0 + 0.85 + rng() * 1.4
        const pw = 0.28 + rng() * 0.38
        const ph = 0.26 + rng() * 0.44
        if (isClearOnWall(wallKey, pu - pw * 0.5, pu + pw * 0.5, py - ph * 0.5, py + ph * 0.5)) {
          concreteBoxes.push({
            ...wallBox(wallKey, pu, py, 0.008, pw, ph, 0.016),
            shade: (isStart ? 0.82 : 0.92) + rng() * 0.14,
            tierBaseY: tierY0,
            uOffset: rng() * 0.5,
            autoDepthShade: true,
          })
        }
      }
    }
  }

  // 2. Rust & Runoff Staining specifically anchored beneath Guide Rail Brackets & Ring Beams
  const addBracketStains = (wallKey, bracketYs) => {
    for (let i = 0; i < bracketYs.length; i += 1) {
      const by = bracketYs[i]
      if (by > fadeEndY - 0.5) continue
      const streakH = (isStart ? 0.75 : 0.42) + rng() * 0.65
      appendFeatheredStainQuad({
        ...stainArraysPrimary,
        wallKey,
        depth: 1.536,
        u0: -0.11,
        u1: 0.11,
        y0: Math.max(yBottom + 0.08, by - streakH),
        y1: by - 0.08,
        rgb: isStart ? [0.64, 0.32, 0.18] : [0.5, 0.54, 0.6],
        peakAlpha: isStart ? 0.62 : 0.34,
        fadeStartY,
        fadeEndY,
      })
    }
  }
  addBracketStains('W', railBracketYsLeft)
  addBracketStains('E', railBracketYsRight)

  for (let i = 0; i < beamHeights.length; i += 1) {
    const by = beamHeights[i]
    if (by > fadeEndY - 0.6) continue
    const stainsHere = isStart ? 2 : 1
    for (let k = 0; k < stainsHere; k += 1) {
      const wallKey = wallKeys[Math.floor(rng() * wallKeys.length)]
      const su = (rng() < 0.5 ? -1 : 1) * (0.48 + rng() * 0.62)
      const sh = (isStart ? 0.68 : 0.4) + rng() * 0.6
      if (isClearOnWall(wallKey, su - 0.12, su + 0.12, by - sh - 0.12, by - 0.14)) {
        appendFeatheredStainQuad({
          ...(k === 0 ? stainArraysPrimary : stainArraysFine),
          wallKey,
          depth: 1.536,
          u0: su - 0.08,
          u1: su + 0.08,
          y0: by - sh - 0.12,
          y1: by - 0.1,
          rgb: isStart ? [0.58, 0.31, 0.18] : [0.54, 0.6, 0.68],
          peakAlpha: isStart ? 0.54 : 0.3,
          fadeStartY,
          fadeEndY,
        })
      }
    }
  }

  // 3. Localized Spalling, Missing Concrete Patches, Exposed Aggregate & Spall-Pocket Rebar
  const targetSpalls = isStart ? 13 : 4
  let attempts = 0
  while (placedSpalls.length < targetSpalls && attempts < targetSpalls * 8) {
    attempts += 1
    const wallKey = wallKeys[Math.floor(rng() * wallKeys.length)]
    const sy = yBottom + 0.45 + rng() * Math.max(2.0, (isStart ? 11.4 : 9.6))
    const su = (rng() < 0.5 ? -1 : 1) * (0.48 + rng() * 0.64)
    const sw = isStart ? 0.34 + rng() * 0.38 : 0.18 + rng() * 0.18
    const sh = isStart ? 0.28 + rng() * 0.42 : 0.16 + rng() * 0.22

    if (!isClearOnWall(wallKey, su - sw * 0.55, su + sw * 0.55, sy - sh * 0.55, sy + sh * 0.55)) {
      continue
    }
    const overlapsExisting = placedSpalls.some(
      (p) => p.wallKey === wallKey && Math.abs(p.u - su) < (p.w + sw) * 0.55 && Math.abs(p.y - sy) < (p.h + sh) * 0.55
    )
    if (overlapsExisting) continue

    placedSpalls.push({ wallKey, u: su, y: sy, w: sw, h: sh })

    // Dark recessed spall cavity backing (sits flush forward 10..14mm from 1.54 wall)
    spallCoreBoxes.push({
      ...wallBox(wallKey, su, sy, 0.008, sw, sh, 0.016),
      r: isStart ? 0.44 : 0.58,
      g: isStart ? 0.41 : 0.6,
      b: isStart ? 0.38 : 0.64,
      autoDepthShade: true,
    })

    // Irregular fractured concrete rim chunks framing the spall cavity (multi-chunk asymmetry)
    const rimPositions = [
      [su - sw * 0.46, sy + sh * 0.16, sw * 0.24, sh * 0.54, 0.08],
      [su + sw * 0.44, sy - sh * 0.12, sw * 0.22, sh * 0.5, -0.09],
      [su + (rng() - 0.5) * 0.12, sy + sh * 0.46, sw * 0.68, sh * 0.2, 0.05],
      [su + (rng() - 0.5) * 0.12, sy - sh * 0.46, sw * 0.62, sh * 0.22, -0.06],
    ]
    for (let r = 0; r < rimPositions.length; r += 1) {
      const [ru, ry, rw, rh, tilt] = rimPositions[r]
      concreteEdgeBoxes.push({
        ...wallBox(wallKey, ru, ry, 0.016, rw, rh, 0.026),
        ry: wallKey === 'W' || wallKey === 'E' ? tilt : 0,
        rz: wallKey === 'N' || wallKey === 'S' ? tilt : 0,
        r: (isStart ? 0.78 : 0.88) + rng() * 0.1,
        g: (isStart ? 0.76 : 0.9) + rng() * 0.08,
        b: (isStart ? 0.72 : 0.94) + rng() * 0.08,
        autoDepthShade: true,
      })
    }

    // Limited exposed coarse aggregate nodules inside the actual spalled concrete cavity
    const aggCount = isStart ? 4 : 2
    for (let a = 0; a < aggCount; a += 1) {
      const au = su + (rng() - 0.5) * sw * 0.6
      const ay = sy + (rng() - 0.5) * sh * 0.6
      const asize = 0.032 + rng() * 0.036
      concreteEdgeBoxes.push({
        ...wallBox(wallKey, au, ay, 0.017, asize, asize * 0.85, 0.014),
        rx: rng() * 0.5,
        ry: rng() * 0.5,
        rz: rng() * 0.5,
        r: isStart ? 0.64 : 0.74,
        g: isStart ? 0.6 : 0.76,
        b: isStart ? 0.56 : 0.8,
        autoDepthShade: true,
      })
    }

    // Exposed rusted reinforcement bars ONLY inside deep Start spall pockets (keeps ±1.48m clearance)
    if (isStart && sw >= 0.36 && sh >= 0.32 && rebarParts && rng() < 0.7) {
      const barD = 1.522
      const vBarCount = sw > 0.46 ? 2 : 1
      for (let vb = 0; vb < vBarCount; vb += 1) {
        const bu = su + (vBarCount === 2 ? (vb === 0 ? -0.09 : 0.09) : 0)
        const p0 =
          wallKey === 'N'
            ? new THREE.Vector3(bu, sy - sh * 0.4, -barD)
            : wallKey === 'S'
              ? new THREE.Vector3(-bu, sy - sh * 0.4, barD)
              : wallKey === 'W'
                ? new THREE.Vector3(-barD, sy - sh * 0.4, -bu)
                : new THREE.Vector3(barD, sy - sh * 0.4, bu)
        const p1 = p0.clone()
        p1.y = sy + sh * 0.4
        const mid = p0.clone().lerp(p1, 0.5)
        // Bow gently inward within spall depth (still >= 1.495m from center!)
        if (wallKey === 'N') mid.z += 0.018
        else if (wallKey === 'S') mid.z -= 0.018
        else if (wallKey === 'W') mid.x += 0.018
        else mid.x -= 0.018
        const curve = new THREE.CatmullRomCurve3([p0, mid, p1])
        rebarParts.push(
          applyVerticalVertexColorAttenuation(
            new THREE.TubeGeometry(curve, 5, 0.01, 5, false),
            fadeStartY,
            fadeEndY,
            [0.92, 0.82, 0.78]
          )
        )
      }

      // Horizontal tie-bar crossing vertical rebar inside the spall cavity
      const h0u = su - sw * 0.36
      const h1u = su + sw * 0.36
      const toWorld = (uVal, yVal, dVal) =>
        wallKey === 'N'
          ? new THREE.Vector3(uVal, yVal, -dVal)
          : wallKey === 'S'
            ? new THREE.Vector3(-uVal, yVal, dVal)
            : wallKey === 'W'
              ? new THREE.Vector3(-dVal, yVal, -uVal)
              : new THREE.Vector3(dVal, yVal, uVal)
      const hc = new THREE.CatmullRomCurve3([
        toWorld(h0u, sy, barD),
        toWorld(su, sy + (rng() - 0.5) * 0.02, barD - 0.012),
        toWorld(h1u, sy, barD),
      ])
      rebarParts.push(
        applyVerticalVertexColorAttenuation(
          new THREE.TubeGeometry(hc, 5, 0.009, 5, false),
          fadeStartY,
          fadeEndY,
          [0.9, 0.8, 0.76]
        )
      )
    }

    // Water/rust runoff streak weeping directly below spall cavity
    const leakH = (isStart ? 0.72 : 0.36) + rng() * 0.62
    if (isClearOnWall(wallKey, su - sw * 0.4, su + sw * 0.4, sy - sh * 0.5 - leakH, sy)) {
      appendFeatheredStainQuad({
        ...stainArraysPrimary,
        wallKey,
        depth: 1.536,
        u0: su - sw * 0.38,
        u1: su + sw * 0.38,
        y0: Math.max(yBottom + 0.06, sy - sh * 0.5 - leakH),
        y1: sy - sh * 0.35,
        rgb: isStart ? [0.54, 0.34, 0.22] : [0.52, 0.58, 0.66],
        peakAlpha: isStart ? 0.56 : 0.32,
        fadeStartY,
        fadeEndY,
      })
    }
  }

  // 4. Vertical & Diagonal Branching Cracks (radiating from spalls & independent wall seams)
  const crackSeeds = []
  for (let i = 0; i < placedSpalls.length; i += 1) {
    const sp = placedSpalls[i]
    crackSeeds.push({
      wallKey: sp.wallKey,
      u: sp.u + (rng() < 0.5 ? -1 : 1) * sp.w * 0.35,
      y: sp.y + (rng() < 0.5 ? -1 : 1) * sp.h * 0.42,
      fine: i % 2 === 1,
    })
  }
  const extraCracks = isStart ? 10 : 5
  for (let i = 0; i < extraCracks; i += 1) {
    const wallKey = wallKeys[Math.floor(rng() * wallKeys.length)]
    const cu = (rng() < 0.5 ? -1 : 1) * (0.42 + rng() * 0.72)
    const cy = yBottom + 0.8 + rng() * (isStart ? 10.5 : 8.8)
    if (isClearOnWall(wallKey, cu - 0.15, cu + 0.15, cy - 0.4, cy + 0.4)) {
      crackSeeds.push({ wallKey, u: cu, y: cy, fine: i >= (isStart ? 5 : 2) })
    }
  }

  for (let c = 0; c < crackSeeds.length; c += 1) {
    const seed = crackSeeds[c]
    const target = seed.fine ? crackArraysFine : crackArraysPrimary
    const steps = isStart ? 5 + Math.floor(rng() * 5) : 3 + Math.floor(rng() * 3)
    let cu = seed.u
    let cy = seed.y
    let angle = (rng() < 0.5 ? -Math.PI * 0.5 : Math.PI * 0.5) + (rng() - 0.5) * 0.65
    let hw = isStart ? 0.011 + rng() * 0.008 : 0.006 + rng() * 0.004

    for (let st = 0; st < steps; st += 1) {
      angle += (rng() - 0.5) * 0.55
      const segLen = 0.18 + rng() * 0.24
      const nu = cu + Math.cos(angle) * segLen
      const ny = cy + Math.sin(angle) * segLen
      if (!isClearOnWall(seed.wallKey, Math.min(cu, nu) - 0.03, Math.max(cu, nu) + 0.03, Math.min(cy, ny), Math.max(cy, ny))) {
        break
      }
      const nextHw = hw * 0.86
      appendCrackSegmentQuad({
        ...target,
        wallKey: seed.wallKey,
        depth: 1.535,
        u0: cu,
        y0: cy,
        u1: nu,
        y1: ny,
        halfWidth0: hw,
        halfWidth1: nextHw,
        rgb: isStart ? [0.16, 0.14, 0.13] : [0.22, 0.26, 0.32],
        fadeStartY,
        fadeEndY,
      })

      // Occasional branching hairline crack
      if (st === 1 && rng() < (isStart ? 0.55 : 0.3)) {
        const bAngle = angle + (rng() < 0.5 ? 0.55 : -0.55)
        const bu = nu + Math.cos(bAngle) * 0.22
        const by = ny + Math.sin(bAngle) * 0.22
        if (isClearOnWall(seed.wallKey, Math.min(nu, bu) - 0.02, Math.max(nu, bu) + 0.02, Math.min(ny, by), Math.max(ny, by))) {
          appendCrackSegmentQuad({
            ...crackArraysFine,
            wallKey: seed.wallKey,
            depth: 1.535,
            u0: nu,
            y0: ny,
            u1: bu,
            y1: by,
            halfWidth0: nextHw * 0.8,
            halfWidth1: 0.003,
            rgb: isStart ? [0.18, 0.16, 0.15] : [0.24, 0.28, 0.34],
            fadeStartY,
            fadeEndY,
          })
        }
      }

      cu = nu
      cy = ny
      hw = nextHw
    }
  }

  return {
    crackPrimaryGeo: buildBufferGeoFromArrays(crackArraysPrimary, 3),
    crackFineGeo: buildBufferGeoFromArrays(crackArraysFine, 3),
    stainPrimaryGeo: buildBufferGeoFromArrays(stainArraysPrimary, 4),
    stainFineGeo: buildBufferGeoFromArrays(stainArraysFine, 4),
    spallCount: placedSpalls.length,
    pourJointCount: pourJointYs.length,
  }
}

// ---------------------------------------------------------------------------
// 1. DAMAGED STARTING ELEVATOR SHAFT
// ---------------------------------------------------------------------------
function buildStartElevatorShaft(cutout, surfaceSet, galvanizedSet, options = {}) {
  const cfg = ELEVATOR_SHAFT_CONFIG
  const topY = cfg.startShaftTopY
  const fadeStartY = 3.55
  const fadeEndY = cfg.depthFadeEndStartY
  const rng = createRng(`start-shaft-${cutout.row}-${cutout.col}-${options.worldSeed ?? 0}`)
  const hasPortal = isElevatorPortalEnabled(options.maze, 'start')
  const qualityRank = normalizeQualityRank(options.qualityPreset)

  const group = new THREE.Group()
  group.name = 'maze-start-elevator-shaft'
  group.position.set(cutout.cx, 0, cutout.cz)
  group.rotation.y = cutout.yaw

  const concreteBoxes = []
  const spallCoreBoxes = []
  const concreteEdgeBoxes = []
  const steelBoxes = []
  const trimBoxes = []
  const ironBoxes = []
  const crownBoxes = []
  const tubeParts = []
  const rebarParts = []

  // A. Corroded Concrete Enclosure Walls & Interior Ledge Tiers
  appendShaftEnclosureWalls({
    wallBoxes: concreteBoxes,
    crownBoxes,
    innerHalf: cutout.halfSpan,
    wallThick: 0.24,
    yBottom: cfg.slabTopY - 0.02,
    yTop: topY,
    rng,
    uShiftByTier: true,
  })

  // Recessed horizontal concrete shaft collar ledges at varied heights for depth cues
  const ledgeHeights = [7.6, 11.9, 16.4]
  for (let i = 0; i < ledgeHeights.length; i += 1) {
    const ly = ledgeHeights[i]
    concreteBoxes.push(
      { cx: 0, cy: ly, cz: -1.5, sx: 3.04, sy: 0.28, sz: 0.1, shade: 0.94, tierBaseY: ly - 0.14, autoDepthShade: true, cullFaces: FACE_NEG_Z },
      { cx: 0, cy: ly, cz: 1.5, sx: 3.04, sy: 0.28, sz: 0.1, shade: 0.94, tierBaseY: ly - 0.14, autoDepthShade: true, cullFaces: FACE_POS_Z },
      { cx: -1.5, cy: ly, cz: 0, sx: 0.1, sy: 0.28, sz: 2.94, shade: 0.94, tierBaseY: ly - 0.14, autoDepthShade: true, cullFaces: FACE_NEG_X },
      { cx: 1.5, cy: ly, cz: 0, sx: 0.1, sy: 0.28, sz: 2.94, shade: 0.94, tierBaseY: ly - 0.14, autoDepthShade: true, cullFaces: FACE_POS_X }
    )
  }

  // B. Complete Start Shaft Slab-Edge Perimeter Framing (y = 3.48 .. 4.44m)
  appendStartSlabEdgeFraming({
    concreteBoxes,
    spallCoreBoxes,
    concreteEdgeBoxes,
    steelBoxes,
    rebarParts,
    rng,
    fadeStartY,
    fadeEndY,
  })

  // C. Portal-to-Soffit Structural Continuity & Guide Rail Soffit Anchors
  appendPortalToSoffitContinuity({
    kind: 'start',
    hasPortal,
    localSides: cutout.localSides || { front: true, rear: false, left: false, right: false },
    steelBoxes,
    trimBoxes,
    railMinY: 2.98,
    tintFrame: [0.85, 0.72, 0.65],
    tintTrim: [0.78, 0.64, 0.56],
  })

  // Merge trimBoxes directly into steelBoxes for start shaft (same weathered rusted steel finish)
  for (let i = 0; i < trimBoxes.length; i += 1) {
    steelBoxes.push(trimBoxes[i])
  }

  // D. Vertical Elevator Guide Rails, Rusted Support Beams, Warped Cross-Bracing & Damaged Mechanism
  const railBracketYsLeft = []
  const railBracketYsRight = []
  appendGuideRail({
    boxes: steelBoxes,
    x: -1.42,
    z: 0,
    wallX: -1.54,
    yMin: 2.98,
    yMax: topY - 1.0,
    bracketStep: 2.75,
    inwardDirX: 1,
    fadeStartY,
    fadeEndY,
    skipBracketIndices: new Set([2, 5]),
    brokenBracketShift: 0.08,
    tintRail: [0.85, 0.72, 0.65],
    tintBracket: [0.78, 0.64, 0.56],
    bracketPositionsOut: railBracketYsLeft,
  })
  appendGuideRail({
    boxes: steelBoxes,
    x: 1.42,
    z: 0,
    wallX: 1.54,
    yMin: 2.98,
    yMax: topY - 1.0,
    bracketStep: 2.75,
    inwardDirX: -1,
    fadeStartY,
    fadeEndY,
    skipBracketIndices: new Set([3]),
    brokenBracketShift: -0.09,
    tintRail: [0.85, 0.72, 0.65],
    tintBracket: [0.78, 0.64, 0.56],
    bracketPositionsOut: railBracketYsRight,
  })

  // Rear counterweight guide rails & jammed, tilted counterweight assembly mid-shaft (y = 8.4m)
  for (const wx of [-0.34, 0.34]) {
    const cVis = computeShaftDepthVisibility(12.5, fadeStartY, fadeEndY, 0.06)
    steelBoxes.push({
      cx: wx,
      cy: 12.6,
      cz: 1.46,
      sx: 0.055,
      sy: 17.6,
      sz: 0.055,
      r: 0.8 * (0.3 + 0.7 * cVis),
      g: 0.66 * (0.3 + 0.7 * cVis),
      b: 0.58 * (0.3 + 0.7 * cVis),
      cullFaces: FACE_TOP | FACE_BOT,
    })
  }
  const cwVis = computeShaftDepthVisibility(8.4, fadeStartY, fadeEndY, 0.06)
  steelBoxes.push({
    cx: 0.02,
    cy: 8.45,
    cz: 1.38,
    sx: 0.72,
    sy: 1.38,
    sz: 0.14,
    rz: 0.11,
    r: 0.76 * (0.3 + 0.7 * cwVis),
    g: 0.62 * (0.3 + 0.7 * cwVis),
    b: 0.54 * (0.3 + 0.7 * cwVis),
  })

  // Perimeter rusted I-beams at staggered tiers + buckled diagonal cross-bracing
  const beamHeights = [5.5, 8.9, 12.4, 15.9, 19.3]
  for (let i = 0; i < beamHeights.length; i += 1) {
    const by = beamHeights[i]
    const vis = computeShaftDepthVisibility(by, fadeStartY, fadeEndY, 0.05)
    const s = 0.25 + 0.75 * vis
    const tiltZ = i === 1 ? 0.055 : i === 3 ? -0.04 : 0
    steelBoxes.push(
      { cx: 0, cy: by, cz: -1.46, sx: 2.98, sy: 0.18, sz: 0.14, rz: tiltZ, r: 0.82 * s, g: 0.68 * s, b: 0.6 * s },
      { cx: 0, cy: by, cz: 1.46, sx: 2.98, sy: 0.18, sz: 0.14, rz: -tiltZ * 0.5, r: 0.82 * s, g: 0.68 * s, b: 0.6 * s },
      { cx: -1.46, cy: by, cz: 0, sx: 0.14, sy: 0.18, sz: 2.76, r: 0.8 * s, g: 0.66 * s, b: 0.58 * s },
      { cx: 1.46, cy: by, cz: 0, sx: 0.14, sy: 0.18, sz: 2.76, r: 0.8 * s, g: 0.66 * s, b: 0.58 * s }
    )
    if (by >= 15.0) {
      ironBoxes.push({
        cx: 0,
        cy: by + 0.22,
        cz: i % 2 === 0 ? -0.68 : 0.68,
        sx: 2.96,
        sy: 0.2,
        sz: 0.22,
        rz: i === 1 ? -0.09 : 0,
        r: 0.85 * s,
        g: 0.8 * s,
        b: 0.76 * s,
      })
    }
  }

  const braceTiers = [
    [-1.46, 5.5, -1.35, -1.46, 8.9, 1.35],
    [1.46, 8.9, -1.35, 1.46, 12.4, 1.35],
    [-1.35, 12.4, 1.46, 1.35, 15.9, 1.46],
    [-1.46, 5.6, 1.25, -1.42, 7.25, 0.28],
  ]
  for (let i = 0; i < braceTiers.length; i += 1) {
    const [x0, y0, z0, x1, y1, z1] = braceTiers[i]
    const vis = computeShaftDepthVisibility((y0 + y1) * 0.5, fadeStartY, fadeEndY, 0.06)
    const s = 0.25 + 0.75 * vis
    pushSpanBeamBox(steelBoxes, [x0, y0, z0], [x1, y1, z1], 0.08, 0.08, [0.8 * s, 0.67 * s, 0.6 * s])
  }

  // E. Damaged Overhead Pulley Sheave Brackets, Severed Conduit & Varied-Height Hanging Broken Cables
  const pulleyMidY = 13.4
  const pmVis = computeShaftDepthVisibility(pulleyMidY, fadeStartY, fadeEndY, 0.05)
  ironBoxes.push(
    { cx: 0.24, cy: pulleyMidY, cz: 0.64, sx: 0.42, sy: 0.34, sz: 0.36, rz: 0.14, r: 0.8 * pmVis, g: 0.76 * pmVis, b: 0.72 * pmVis }
  )
  const startSheaveLower = new THREE.CylinderGeometry(0.32, 0.32, 0.11, 14)
  startSheaveLower.rotateZ(Math.PI / 2 + 0.14)
  startSheaveLower.translate(0.24, pulleyMidY - 0.06, 0.64)
  tubeParts.push(applyVerticalVertexColorAttenuation(startSheaveLower, fadeStartY, fadeEndY, [0.85, 0.72, 0.66]))

  const upperHoistY = 14.9
  const uhVis = computeShaftDepthVisibility(upperHoistY, fadeStartY, fadeEndY, 0.05)
  ironBoxes.push(
    { cx: 0, cy: upperHoistY, cz: -0.18, sx: 2.94, sy: 0.28, sz: 0.46, r: 0.78 * uhVis, g: 0.75 * uhVis, b: 0.74 * uhVis },
    { cx: -0.28, cy: upperHoistY + 0.32, cz: -0.18, sx: 0.64, sy: 0.42, sz: 0.56, r: 0.72 * uhVis, g: 0.72 * uhVis, b: 0.74 * uhVis }
  )
  for (const sx of [-0.36, 0.36]) {
    const upperSheave = new THREE.CylinderGeometry(0.36, 0.36, 0.12, 14)
    upperSheave.rotateZ(Math.PI / 2)
    upperSheave.translate(sx, upperHoistY - 0.14, -0.18)
    tubeParts.push(applyVerticalVertexColorAttenuation(upperSheave, fadeStartY, fadeEndY, [0.8, 0.76, 0.74]))
  }

  ironBoxes.push(
    { cx: -1.48, cy: 4.85, cz: -0.92, sx: 0.12, sy: 0.34, sz: 0.26, rz: -0.06, r: 0.85, g: 0.76, b: 0.7 },
    { cx: 1.48, cy: 7.15, cz: 0.88, sx: 0.12, sy: 0.36, sz: 0.28, rz: 0.08, r: 0.76, g: 0.72, b: 0.68 }
  )

  const brokenCablePaths = [
    [[0.22, 14.8, -0.18], [0.28, 13.7, 0.08], [0.32, 12.1, 0.28]],
    [[-0.36, 14.8, -0.18], [-0.44, 13.8, -0.26], [-0.48, 12.6, -0.34]],
    [[1.46, 11.4, 0.68], [1.41, 8.2, 0.82], [1.39, 4.35, 0.74]],
    [[0.4, 18.6, 0.16], [0.54, 15.2, 0.26], [0.44, 11.8, 0.18]],
    [[-0.24, 16.2, 1.42], [-0.14, 11.4, 1.4], [-0.3, 5.45, 1.39]],
    [[-1.44, 4.85, -0.92], [-1.4, 4.32, -0.84], [-1.41, 3.85, -0.72]],
  ]
  for (let i = 0; i < brokenCablePaths.length; i += 1) {
    const pts = brokenCablePaths[i].map((p) => new THREE.Vector3(p[0], p[1], p[2]))
    const curve = new THREE.CatmullRomCurve3(pts)
    const radius = i < 4 ? 0.022 : 0.016
    const geo = new THREE.TubeGeometry(curve, i < 4 ? 14 : 10, radius, 6, false)
    tubeParts.push(applyVerticalVertexColorAttenuation(geo, fadeStartY, fadeEndY, [0.92, 0.92, 0.94]))
  }

  // F. Procedural Concrete Construction Details & Weathering (isolated deterministic RNG stream)
  const weathering = appendShaftConcreteWeathering({
    kind: 'start',
    cutout,
    worldSeed: options.worldSeed ?? 0,
    yBottom: cfg.slabTopY - 0.02,
    yTop: topY,
    fadeStartY,
    fadeEndY,
    concreteBoxes,
    spallCoreBoxes,
    concreteEdgeBoxes,
    rebarParts,
    beamHeights,
    ledgeHeights,
    railBracketYsLeft,
    railBracketYsRight,
  })

  // Materials
  const startShaderOpts = {
    fadeStartY,
    fadeEndY,
    minVis: 0.004,
    baseBrightness: 0.66,
  }
  const concreteMat = applyShaftDepthDarknessShader(
    new THREE.MeshStandardMaterial({
      color: ELEVATOR_SHAFT_PALETTE.startConcrete,
      map: surfaceSet.wall.map,
      roughnessMap: surfaceSet.wall.roughnessMap,
      bumpMap: surfaceSet.wall.bumpMap,
      bumpScale: 0.048,
      roughness: 0.97,
      metalness: 0.02,
      envMapIntensity: 0.16,
      vertexColors: true,
    }),
    startShaderOpts
  )

  const spallMat = applyShaftDepthDarknessShader(
    new THREE.MeshStandardMaterial({
      color: 0x10151e,
      map: surfaceSet.wall.map,
      roughnessMap: surfaceSet.wall.roughnessMap,
      bumpMap: surfaceSet.wall.bumpMap,
      bumpScale: 0.056,
      roughness: 0.98,
      metalness: 0.01,
      envMapIntensity: 0.1,
      vertexColors: true,
    }),
    startShaderOpts
  )

  const crackMat = applyShaftDepthDarknessShader(
    new THREE.MeshStandardMaterial({
      color: 0x1e222a,
      roughness: 0.98,
      metalness: 0.0,
      envMapIntensity: 0.06,
      vertexColors: true,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    }),
    startShaderOpts
  )

  const stainMat = applyShaftDepthDarknessShader(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.94,
      metalness: 0.02,
      envMapIntensity: 0.12,
      vertexColors: true,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    }),
    startShaderOpts
  )

  const rustedSteelMat = applyShaftDepthDarknessShader(
    new THREE.MeshStandardMaterial({
      color: ELEVATOR_SHAFT_PALETTE.startRustedSteel,
      map: galvanizedSet.map,
      roughnessMap: galvanizedSet.roughnessMap,
      bumpMap: galvanizedSet.bumpMap,
      bumpScale: 0.035,
      roughness: 0.9,
      metalness: 0.38,
      envMapIntensity: 0.18,
      vertexColors: true,
    }),
    startShaderOpts
  )

  const darkIronMat = applyShaftDepthDarknessShader(
    new THREE.MeshStandardMaterial({
      color: ELEVATOR_SHAFT_PALETTE.startDarkIron,
      map: galvanizedSet.map,
      roughnessMap: galvanizedSet.roughnessMap,
      roughness: 0.82,
      metalness: 0.52,
      envMapIntensity: 0.18,
      vertexColors: true,
    }),
    startShaderOpts
  )

  const rebarMat = applyShaftDepthDarknessShader(
    new THREE.MeshStandardMaterial({
      color: ELEVATOR_SHAFT_PALETTE.startRebar,
      roughness: 0.88,
      metalness: 0.44,
      envMapIntensity: 0.18,
      vertexColors: true,
    }),
    startShaderOpts
  )

  const cableMat = applyShaftDepthDarknessShader(
    new THREE.MeshStandardMaterial({
      color: ELEVATOR_SHAFT_PALETTE.startCable,
      roughness: 0.8,
      metalness: 0.44,
      envMapIntensity: 0.16,
      vertexColors: true,
    }),
    startShaderOpts
  )

  const crownMat = new THREE.MeshStandardMaterial({
    color: ELEVATOR_SHAFT_PALETTE.darkCrown,
    roughness: 1.0,
    metalness: 0.0,
    envMapIntensity: 0.0,
    fog: false,
  })

  const addMeshLayer = (name, geo, mat, { textureKind = null, minQuality = 'performance' } = {}) => {
    if (!geo) return null
    const mesh = new THREE.Mesh(geo, mat)
    mesh.name = name
    mesh.castShadow = false
    mesh.receiveShadow = true
    mesh.visible = qualityRank >= normalizeQualityRank(minQuality)
    mesh.userData = {
      ...(mesh.userData || {}),
      textureKind,
      minQuality,
    }
    group.add(mesh)
    return mesh
  }

  const wallConcreteGeo = buildShaftConcreteBoxesGeometry(concreteBoxes, {
    innerHalf: cutout.halfSpan,
    tierHeight: 3.2,
    baseY: cfg.slabTopY - 0.02,
    fadeStartY,
    fadeEndY,
    minVis: 0.05,
  })
  const debrisConcreteGeo = buildShaftConcreteBoxesGeometry(concreteEdgeBoxes, {
    innerHalf: cutout.halfSpan,
    tierHeight: 3.2,
    baseY: cfg.slabTopY - 0.02,
    fadeStartY,
    fadeEndY,
    minVis: 0.05,
  })
  const combinedConcreteGeo = mergePreparedGeometries([wallConcreteGeo, debrisConcreteGeo])
  addMeshLayer('start-shaft-concrete-walls', combinedConcreteGeo, concreteMat, {
    textureKind: 'concrete',
  })

  const spallCoreGeo = buildShaftConcreteBoxesGeometry(spallCoreBoxes, {
    innerHalf: cutout.halfSpan,
    tierHeight: 3.2,
    baseY: cfg.slabTopY - 0.02,
    fadeStartY,
    fadeEndY,
    minVis: 0.05,
  })
  addMeshLayer('start-shaft-concrete-spalls', spallCoreGeo, spallMat, {
    textureKind: 'concrete',
  })

  addMeshLayer('start-shaft-concrete-cracks', weathering.crackPrimaryGeo, crackMat, {
    minQuality: 'performance',
  })
  addMeshLayer('start-shaft-concrete-cracks-fine', weathering.crackFineGeo, crackMat, {
    minQuality: 'balanced',
  })
  addMeshLayer('start-shaft-concrete-stains', weathering.stainPrimaryGeo, stainMat, {
    minQuality: 'performance',
  })
  addMeshLayer('start-shaft-concrete-stains-fine', weathering.stainFineGeo, stainMat, {
    minQuality: 'high',
  })

  addMeshLayer(
    'start-shaft-rusted-steel',
    buildMergedBoxesWithCulling(steelBoxes, { tileUnits: 2.0, worldTileUVs: false, storeBoxBounds: false }),
    rustedSteelMat,
    { textureKind: 'galvanized' }
  )
  addMeshLayer(
    'start-shaft-damaged-mechanism',
    buildMergedBoxesWithCulling(ironBoxes, { tileUnits: 1.8, worldTileUVs: false, storeBoxBounds: false }),
    darkIronMat,
    { textureKind: 'galvanized' }
  )

  const rebarGeo = mergePreparedGeometries(rebarParts)
  addMeshLayer('start-shaft-exposed-rebar', rebarGeo, rebarMat)

  addMeshLayer('start-shaft-broken-cables', mergePreparedGeometries(tubeParts), cableMat)

  const crownGeo = buildMergedBoxesWithCulling(crownBoxes, {
    tileUnits: 2.0,
    worldTileUVs: false,
    storeBoxBounds: false,
    includeVertexColors: false,
  })
  const crownMesh = addMeshLayer('start-shaft-dark-crown', crownGeo, crownMat)
  if (crownMesh) crownMesh.receiveShadow = false

  group.userData = {
    isStartElevatorShaft: true,
    hasPortal,
    cutout,
    topY,
    railCount: 4,
    beamCount: beamHeights.length,
    brokenCableCount: brokenCablePaths.length,
    rebarCount: rebarParts.length,
    spallCount: weathering.spallCount,
    pourJointCount: weathering.pourJointCount,
    fadeStartY,
    fadeEndY,
    materials: [concreteMat, spallMat, crackMat, stainMat, rustedSteelMat, darkIronMat, rebarMat, cableMat, crownMat],
  }

  return group
}

// ---------------------------------------------------------------------------
// 2. EXTRACTION ELEVATOR INDUSTRIAL SHAFT
// ---------------------------------------------------------------------------
function buildExitElevatorShaft(cutout, surfaceSet, galvanizedSet, options = {}) {
  const cfg = ELEVATOR_SHAFT_CONFIG
  const topY = cfg.exitShaftTopY
  const fadeStartY = cfg.depthFadeStartY
  const fadeEndY = cfg.depthFadeEndExitY
  const rng = createRng(`exit-shaft-${cutout.row}-${cutout.col}-${options.worldSeed ?? 0}`)
  const hasPortal = isElevatorPortalEnabled(options.maze, 'exit')
  const qualityRank = normalizeQualityRank(options.qualityPreset)

  const group = new THREE.Group()
  group.name = 'maze-exit-elevator-shaft'
  group.position.set(cutout.cx, 0, cutout.cz)
  group.rotation.y = cutout.yaw

  const concreteBoxes = []
  const spallCoreBoxes = []
  const concreteEdgeBoxes = []
  const steelBoxes = []
  const darkTrimBoxes = []
  const conduitBoxes = []
  const crownBoxes = []
  const cableParts = []
  const cwDynamicBoxes = []

  // A. Enclosed Industrial Concrete Shaft Walls & Top Blackout Crown Seal
  appendShaftEnclosureWalls({
    wallBoxes: concreteBoxes,
    crownBoxes,
    innerHalf: cutout.halfSpan,
    wallThick: 0.24,
    yBottom: cfg.slabTopY - 0.02,
    yTop: topY,
    rng,
    uShiftByTier: false,
  })

  // Periodic concrete structural stiffening bands every 3.4m up the shaft
  const collarLedgeHeights = [6.0, 9.4, 12.8, 16.2, 19.6]
  for (let i = 0; i < collarLedgeHeights.length; i += 1) {
    const ly = collarLedgeHeights[i]
    concreteBoxes.push(
      { cx: 0, cy: ly, cz: -1.5, sx: 3.04, sy: 0.26, sz: 0.09, shade: 0.96, tierBaseY: ly - 0.13, autoDepthShade: true, cullFaces: FACE_NEG_Z },
      { cx: 0, cy: ly, cz: 1.5, sx: 3.04, sy: 0.26, sz: 0.09, shade: 0.96, tierBaseY: ly - 0.13, autoDepthShade: true, cullFaces: FACE_POS_Z },
      { cx: -1.5, cy: ly, cz: 0, sx: 0.09, sy: 0.26, sz: 2.94, shade: 0.96, tierBaseY: ly - 0.13, autoDepthShade: true, cullFaces: FACE_NEG_X },
      { cx: 1.5, cy: ly, cz: 0, sx: 0.09, sy: 0.26, sz: 2.94, shade: 0.96, tierBaseY: ly - 0.13, autoDepthShade: true, cullFaces: FACE_POS_X }
    )
  }

  // B. Reinforced Steel Ceiling Opening Curb Frame, Corner Gussets & Anchor Collars (y = 3.46..4.44m)
  const collarHeight = cfg.slabTopY - 3.46
  const collarCy = 3.46 + collarHeight * 0.5
  darkTrimBoxes.push(
    { cx: 0, cy: collarCy, cz: -1.52, sx: 3.12, sy: collarHeight, sz: 0.08, r: 0.92, g: 0.94, b: 0.98 },
    { cx: 0, cy: collarCy, cz: 1.52, sx: 3.12, sy: collarHeight, sz: 0.08, r: 0.92, g: 0.94, b: 0.98 },
    { cx: -1.52, cy: collarCy, cz: 0, sx: 0.08, sy: collarHeight, sz: 2.96, r: 0.92, g: 0.94, b: 0.98 },
    { cx: 1.52, cy: collarCy, cz: 0, sx: 0.08, sy: collarHeight, sz: 2.96, r: 0.92, g: 0.94, b: 0.98 },
    { cx: 0, cy: 3.49, cz: -1.46, sx: 3.08, sy: 0.08, sz: 0.16, r: 0.95, g: 0.96, b: 1.0 },
    { cx: 0, cy: 3.49, cz: 1.46, sx: 3.08, sy: 0.08, sz: 0.16, r: 0.95, g: 0.96, b: 1.0 },
    { cx: -1.46, cy: 3.49, cz: 0, sx: 0.16, sy: 0.08, sz: 2.76, r: 0.95, g: 0.96, b: 1.0 },
    { cx: 1.46, cy: 3.49, cz: 0, sx: 0.16, sy: 0.08, sz: 2.76, r: 0.95, g: 0.96, b: 1.0 }
  )
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      steelBoxes.push({
        cx: sx * 1.4,
        cy: 3.55,
        cz: sz * 1.4,
        sx: 0.24,
        sy: 0.14,
        sz: 0.24,
        r: 0.94,
        g: 0.95,
        b: 0.98,
      })
    }
  }

  // B2. Portal-to-Soffit Structural Continuity & Guide Rail Soffit Starter Anchors
  appendPortalToSoffitContinuity({
    kind: 'exit',
    hasPortal,
    localSides: cutout.localSides || { front: true, rear: false, left: false, right: false },
    steelBoxes,
    trimBoxes: darkTrimBoxes,
    railMinY: 2.94,
    tintFrame: [0.9, 0.92, 0.96],
    tintTrim: [0.92, 0.94, 0.98],
  })

  // Four full-height vertical steel corner stanchions (divided into 3m tiers for clean depth attenuation)
  const stanSeg = 3.0
  for (const sx of [-1.48, 1.48]) {
    for (const sz of [-1.48, 1.48]) {
      for (let y0 = 3.52; y0 < topY - 0.8; y0 += stanSeg) {
        const y1 = Math.min(topY - 0.8, y0 + stanSeg)
        const sy = y1 - y0
        const cy = (y0 + y1) * 0.5
        const vis = computeShaftDepthVisibility(cy, fadeStartY, fadeEndY, 0.06)
        const s = 0.26 + 0.74 * vis
        darkTrimBoxes.push({
          cx: sx,
          cy,
          cz: sz,
          sx: 0.13,
          sy,
          sz: 0.13,
          r: 0.92 * s,
          g: 0.94 * s,
          b: 0.96 * s,
          cullFaces: FACE_TOP | FACE_BOT,
        })
      }
    }
  }

  // C. Precision Twin Elevator Guide Rails & Counterweight Tracks
  const railBracketYsLeft = []
  const railBracketYsRight = []
  appendGuideRail({
    boxes: steelBoxes,
    x: -1.42,
    z: 0,
    wallX: -1.54,
    yMin: 2.94,
    yMax: topY - 0.8,
    bracketStep: 2.4,
    inwardDirX: 1,
    fadeStartY,
    fadeEndY,
    tintRail: [0.96, 0.98, 1.0],
    tintBracket: [0.88, 0.9, 0.94],
    bracketPositionsOut: railBracketYsLeft,
  })
  appendGuideRail({
    boxes: steelBoxes,
    x: 1.42,
    z: 0,
    wallX: 1.54,
    yMin: 2.94,
    yMax: topY - 0.8,
    bracketStep: 2.4,
    inwardDirX: -1,
    fadeStartY,
    fadeEndY,
    tintRail: [0.96, 0.98, 1.0],
    tintBracket: [0.88, 0.9, 0.94],
    bracketPositionsOut: railBracketYsRight,
  })

  for (const wx of [-0.36, 0.36]) {
    for (let y0 = 3.55; y0 < topY - 0.8; y0 += 2.6) {
      const y1 = Math.min(topY - 0.8, y0 + 2.6)
      const sy = y1 - y0
      const cy = (y0 + y1) * 0.5
      const vis = computeShaftDepthVisibility(cy, fadeStartY, fadeEndY, 0.06)
      const s = 0.28 + 0.72 * vis
      steelBoxes.push({
        cx: wx,
        cy,
        cz: 1.45,
        sx: 0.052,
        sy,
        sz: 0.055,
        r: 0.92 * s,
        g: 0.94 * s,
        b: 0.96 * s,
        cullFaces: FACE_TOP | FACE_BOT,
      })
    }
  }

  const cwBaseY = 15.8
  cwDynamicBoxes.push(
    { cx: 0, cy: 0, cz: 1.37, sx: 0.68, sy: 1.44, sz: 0.14, r: 0.9, g: 0.92, b: 0.95 },
    { cx: 0, cy: 0.76, cz: 1.37, sx: 0.74, sy: 0.1, sz: 0.18, r: 0.96, g: 0.96, b: 0.98 },
    { cx: 0, cy: -0.76, cz: 1.37, sx: 0.74, sy: 0.1, sz: 0.18, r: 0.96, g: 0.96, b: 0.98 }
  )
  for (let w = -2; w <= 2; w += 1) {
    cwDynamicBoxes.push({
      cx: 0,
      cy: w * 0.24,
      cz: 1.37,
      sx: 0.58,
      sy: 0.15,
      sz: 0.17,
      r: 0.8,
      g: 0.82,
      b: 0.86,
    })
  }

  // D. Multi-Tier Horizontal Steel Ring Beams & Diagonal Structural Cross-Bracing
  const beamTiers = [5.8, 9.2, 12.6, 16.0, 19.6, 22.8]
  for (let i = 0; i < beamTiers.length; i += 1) {
    const by = beamTiers[i]
    const vis = computeShaftDepthVisibility(by, fadeStartY, fadeEndY, 0.05)
    const s = 0.25 + 0.75 * vis
    steelBoxes.push(
      { cx: 0, cy: by, cz: -1.45, sx: 2.94, sy: 0.18, sz: 0.14, r: 0.9 * s, g: 0.92 * s, b: 0.96 * s },
      { cx: 0, cy: by, cz: 1.45, sx: 2.94, sy: 0.18, sz: 0.14, r: 0.9 * s, g: 0.92 * s, b: 0.96 * s },
      { cx: -1.45, cy: by, cz: 0, sx: 0.14, sy: 0.18, sz: 2.74, r: 0.9 * s, g: 0.92 * s, b: 0.96 * s },
      { cx: 1.45, cy: by, cz: 0, sx: 0.14, sy: 0.18, sz: 2.74, r: 0.9 * s, g: 0.92 * s, b: 0.96 * s }
    )
    const joistZ = by >= 16.0 ? 1.16 : 1.44
    darkTrimBoxes.push(
      { cx: 0, cy: by + 0.08, cz: -joistZ, sx: 2.86, sy: 0.12, sz: 0.14, r: 0.92 * s, g: 0.94 * s, b: 0.96 * s },
      { cx: 0, cy: by + 0.08, cz: joistZ, sx: 2.86, sy: 0.12, sz: 0.14, r: 0.92 * s, g: 0.94 * s, b: 0.96 * s }
    )
  }

  const xBracePairs = [
    [-1.46, 5.8, -1.36, -1.46, 9.2, 1.36],
    [-1.46, 5.8, 1.36, -1.46, 9.2, -1.36],
    [-1.46, 12.6, -1.36, -1.46, 16.0, 1.36],
    [-1.46, 12.6, 1.36, -1.46, 16.0, -1.36],
    [1.46, 9.2, -1.36, 1.46, 12.6, 1.36],
    [1.46, 9.2, 1.36, 1.46, 12.6, -1.36],
    [1.46, 16.0, -1.36, 1.46, 19.6, 1.36],
    [1.46, 16.0, 1.36, 1.46, 19.6, -1.36],
    [-1.36, 5.8, 1.46, -0.44, 9.2, 1.46],
    [1.36, 5.8, 1.46, 0.44, 9.2, 1.46],
    [-1.36, 12.6, 1.46, -0.44, 16.0, 1.46],
    [1.36, 12.6, 1.46, 0.44, 16.0, 1.46],
  ]
  for (let i = 0; i < xBracePairs.length; i += 1) {
    const [x0, y0, z0, x1, y1, z1] = xBracePairs[i]
    const vis = computeShaftDepthVisibility((y0 + y1) * 0.5, fadeStartY, fadeEndY, 0.06)
    const s = 0.25 + 0.75 * vis
    pushSpanBeamBox(steelBoxes, [x0, y0, z0], [x1, y1, z1], 0.07, 0.07, [0.88 * s, 0.9 * s, 0.95 * s])
  }

  // E. Hoist Sheave Assemblies, Traction Machine Beams, Counterweight Ropes & Industrial Wiring
  const midDefY = 16.4
  const midDefVis = computeShaftDepthVisibility(midDefY, fadeStartY, fadeEndY, 0.05)
  darkTrimBoxes.push({
    cx: 0,
    cy: midDefY,
    cz: 0.88,
    sx: 2.94,
    sy: 0.22,
    sz: 0.26,
    r: 0.9 * midDefVis,
    g: 0.92 * midDefVis,
    b: 0.96 * midDefVis,
  })
  for (const sx of [-0.34, 0.34]) {
    const roller = new THREE.CylinderGeometry(0.18, 0.18, 0.08, 12)
    roller.rotateZ(Math.PI / 2)
    roller.translate(sx, midDefY, 0.76)
    cableParts.push(applyVerticalVertexColorAttenuation(roller, fadeStartY, fadeEndY, [0.92, 0.94, 0.96]))
  }

  const headY = 17.8
  const headVis = computeShaftDepthVisibility(headY, fadeStartY, fadeEndY, 0.05)
  darkTrimBoxes.push(
    { cx: 0, cy: headY, cz: 0.04, sx: 2.96, sy: 0.3, sz: 0.56, r: 0.88 * headVis, g: 0.9 * headVis, b: 0.94 * headVis },
    { cx: -0.68, cy: headY + 0.38, cz: 0.04, sx: 0.74, sy: 0.44, sz: 0.54, r: 0.82 * headVis, g: 0.85 * headVis, b: 0.9 * headVis }
  )
  for (const sx of [-0.34, 0.34]) {
    const driveSheave = new THREE.CylinderGeometry(0.42, 0.42, 0.12, 16)
    driveSheave.rotateZ(Math.PI / 2)
    driveSheave.translate(sx, headY - 0.14, 0.04)
    cableParts.push(applyVerticalVertexColorAttenuation(driveSheave, fadeStartY, fadeEndY, [0.9, 0.92, 0.96]))
  }

  const cwTravelMinY = 7.0
  for (const hx of [-0.34, 0.34]) {
    for (const subOff of [-0.045, 0.045]) {
      const cwLen = headY - cwTravelMinY
      const cwRope = new THREE.CylinderGeometry(0.014, 0.014, cwLen, 6)
      cwRope.translate(hx + subOff * 0.8, cwTravelMinY + cwLen * 0.5, 1.37)
      cableParts.push(applyVerticalVertexColorAttenuation(cwRope, fadeStartY, fadeEndY, [0.9, 0.92, 0.95]))
    }
  }

  const conduitXs = [-1.47, -1.47]
  const conduitZs = [-0.96, -0.78]
  for (let i = 0; i < conduitXs.length; i += 1) {
    const riserLen = 17.2
    const pipe = new THREE.CylinderGeometry(0.028, 0.028, riserLen, 8)
    pipe.translate(conduitXs[i], 3.55 + riserLen * 0.5, conduitZs[i])
    cableParts.push(applyVerticalVertexColorAttenuation(pipe, fadeStartY, fadeEndY, [0.85, 0.9, 0.95]))
  }
  for (let cy = 4.4; cy < 19.6; cy += 2.2) {
    const vis = computeShaftDepthVisibility(cy, fadeStartY, fadeEndY, 0.05)
    const s = 0.26 + 0.74 * vis
    conduitBoxes.push(
      { cx: -1.49, cy, cz: -0.87, sx: 0.08, sy: 0.08, sz: 0.34, r: 0.92 * s, g: 0.94 * s, b: 0.96 * s },
      { cx: 1.48, cy, cz: 0.92, sx: 0.06, sy: 0.07, sz: 0.32, r: 0.9 * s, g: 0.92 * s, b: 0.96 * s }
    )
    if (Math.round(cy * 10) % 44 === 0) {
      conduitBoxes.push({
        cx: -1.46,
        cy: cy + 0.35,
        cz: -1.16,
        sx: 0.11,
        sy: 0.28,
        sz: 0.22,
        r: 0.88 * s,
        g: 0.92 * s,
        b: 0.95 * s,
      })
    }
  }
  for (let y0 = 3.55; y0 < 19.8; y0 += 2.8) {
    const y1 = Math.min(19.8, y0 + 2.8)
    const cy = (y0 + y1) * 0.5
    const vis = computeShaftDepthVisibility(cy, fadeStartY, fadeEndY, 0.06)
    const s = 0.25 + 0.75 * vis
    conduitBoxes.push({
      cx: 1.48,
      cy,
      cz: 0.92,
      sx: 0.045,
      sy: y1 - y0,
      sz: 0.24,
      r: 0.9 * s,
      g: 0.92 * s,
      b: 0.95 * s,
      cullFaces: FACE_TOP | FACE_BOT,
    })
  }

  const travelerCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(1.42, 16.5, 0.92),
    new THREE.Vector3(1.4, 10.8, 1.12),
    new THREE.Vector3(1.44, 6.2, 1.28),
    new THREE.Vector3(1.48, 3.05, 1.38),
  ])
  const travelerGeo = new THREE.TubeGeometry(travelerCurve, 18, 0.024, 6, false)
  cableParts.push(applyVerticalVertexColorAttenuation(travelerGeo, fadeStartY, fadeEndY, [0.92, 0.94, 0.96]))

  // F. Procedural Concrete Construction Details & Restrained Industrial Weathering
  const weathering = appendShaftConcreteWeathering({
    kind: 'exit',
    cutout,
    worldSeed: options.worldSeed ?? 0,
    yBottom: cfg.slabTopY - 0.02,
    yTop: topY,
    fadeStartY,
    fadeEndY,
    concreteBoxes,
    spallCoreBoxes,
    concreteEdgeBoxes,
    rebarParts: null,
    beamHeights: beamTiers,
    ledgeHeights: collarLedgeHeights,
    railBracketYsLeft,
    railBracketYsRight,
  })

  const collarStripGeo = buildMergedBoxesWithCulling(
    [
      { cx: 0, cy: 3.56, cz: -1.47, sx: 1.92, sy: 0.036, sz: 0.028 },
      { cx: 0, cy: 3.56, cz: 1.47, sx: 1.92, sy: 0.036, sz: 0.028 },
    ],
    { tileUnits: 1.0, worldTileUVs: false, storeBoxBounds: false, includeVertexColors: false }
  )
  const beaconMat = new THREE.MeshStandardMaterial({
    color: 0xff8c5a,
    emissive: 0xef4444,
    emissiveIntensity: 0.52,
    roughness: 0.35,
    metalness: 0.15,
  })

  const exitShaderOpts = {
    fadeStartY,
    fadeEndY,
    minVis: 0.008,
    baseBrightness: 1.0,
  }
  const concreteMat = applyShaftDepthDarknessShader(
    new THREE.MeshStandardMaterial({
      color: ELEVATOR_SHAFT_PALETTE.exitConcrete,
      map: surfaceSet.wall.map,
      roughnessMap: surfaceSet.wall.roughnessMap,
      bumpMap: surfaceSet.wall.bumpMap,
      bumpScale: 0.044,
      roughness: 0.95,
      metalness: 0.03,
      envMapIntensity: 0.34,
      vertexColors: true,
    }),
    exitShaderOpts
  )

  const spallMat = applyShaftDepthDarknessShader(
    new THREE.MeshStandardMaterial({
      color: 0x16202f,
      map: surfaceSet.wall.map,
      roughnessMap: surfaceSet.wall.roughnessMap,
      bumpMap: surfaceSet.wall.bumpMap,
      bumpScale: 0.05,
      roughness: 0.97,
      metalness: 0.02,
      envMapIntensity: 0.22,
      vertexColors: true,
    }),
    exitShaderOpts
  )

  const crackMat = applyShaftDepthDarknessShader(
    new THREE.MeshStandardMaterial({
      color: 0x18212e,
      roughness: 0.96,
      metalness: 0.0,
      envMapIntensity: 0.12,
      vertexColors: true,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    }),
    exitShaderOpts
  )

  const stainMat = applyShaftDepthDarknessShader(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.92,
      metalness: 0.02,
      envMapIntensity: 0.16,
      vertexColors: true,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    }),
    exitShaderOpts
  )

  const steelMat = applyShaftDepthDarknessShader(
    new THREE.MeshStandardMaterial({
      color: ELEVATOR_SHAFT_PALETTE.exitSteel,
      map: galvanizedSet.map,
      roughnessMap: galvanizedSet.roughnessMap,
      bumpMap: galvanizedSet.bumpMap,
      bumpScale: 0.028,
      roughness: 0.7,
      metalness: 0.56,
      envMapIntensity: 0.4,
      vertexColors: true,
    }),
    exitShaderOpts
  )

  const darkTrimMat = applyShaftDepthDarknessShader(
    new THREE.MeshStandardMaterial({
      color: ELEVATOR_SHAFT_PALETTE.exitDarkTrim,
      map: galvanizedSet.map,
      roughnessMap: galvanizedSet.roughnessMap,
      roughness: 0.72,
      metalness: 0.58,
      envMapIntensity: 0.34,
      vertexColors: true,
    }),
    exitShaderOpts
  )

  const conduitMat = applyShaftDepthDarknessShader(
    new THREE.MeshStandardMaterial({
      color: ELEVATOR_SHAFT_PALETTE.exitConduit,
      map: galvanizedSet.map,
      roughnessMap: galvanizedSet.roughnessMap,
      roughness: 0.74,
      metalness: 0.52,
      envMapIntensity: 0.36,
      vertexColors: true,
    }),
    exitShaderOpts
  )

  const cableMat = applyShaftDepthDarknessShader(
    new THREE.MeshStandardMaterial({
      color: ELEVATOR_SHAFT_PALETTE.exitCable,
      roughness: 0.68,
      metalness: 0.54,
      envMapIntensity: 0.34,
      vertexColors: true,
    }),
    exitShaderOpts
  )

  const crownMat = new THREE.MeshStandardMaterial({
    color: ELEVATOR_SHAFT_PALETTE.darkCrown,
    roughness: 1.0,
    metalness: 0.0,
    envMapIntensity: 0.0,
    fog: false,
  })

  const addMeshLayer = (name, geo, mat, { textureKind = null, minQuality = 'performance' } = {}) => {
    if (!geo) return null
    const mesh = new THREE.Mesh(geo, mat)
    mesh.name = name
    mesh.castShadow = false
    mesh.receiveShadow = true
    mesh.visible = qualityRank >= normalizeQualityRank(minQuality)
    mesh.userData = {
      ...(mesh.userData || {}),
      textureKind,
      minQuality,
    }
    group.add(mesh)
    return mesh
  }

  const wallConcreteGeo = buildShaftConcreteBoxesGeometry(concreteBoxes, {
    innerHalf: cutout.halfSpan,
    tierHeight: 3.2,
    baseY: cfg.slabTopY - 0.02,
    fadeStartY,
    fadeEndY,
    minVis: 0.05,
  })
  const debrisConcreteGeo = buildShaftConcreteBoxesGeometry(concreteEdgeBoxes, {
    innerHalf: cutout.halfSpan,
    tierHeight: 3.2,
    baseY: cfg.slabTopY - 0.02,
    fadeStartY,
    fadeEndY,
    minVis: 0.05,
  })
  addMeshLayer(
    'exit-shaft-concrete-walls',
    mergePreparedGeometries([wallConcreteGeo, debrisConcreteGeo]),
    concreteMat,
    { textureKind: 'concrete' }
  )

  const spallCoreGeo = buildShaftConcreteBoxesGeometry(spallCoreBoxes, {
    innerHalf: cutout.halfSpan,
    tierHeight: 3.2,
    baseY: cfg.slabTopY - 0.02,
    fadeStartY,
    fadeEndY,
    minVis: 0.05,
  })
  addMeshLayer('exit-shaft-concrete-spalls', spallCoreGeo, spallMat, {
    textureKind: 'concrete',
  })

  addMeshLayer('exit-shaft-concrete-cracks', weathering.crackPrimaryGeo, crackMat, {
    minQuality: 'performance',
  })
  addMeshLayer('exit-shaft-concrete-cracks-fine', weathering.crackFineGeo, crackMat, {
    minQuality: 'balanced',
  })
  addMeshLayer('exit-shaft-concrete-stains', weathering.stainPrimaryGeo, stainMat, {
    minQuality: 'performance',
  })
  addMeshLayer('exit-shaft-concrete-stains-fine', weathering.stainFineGeo, stainMat, {
    minQuality: 'high',
  })

  addMeshLayer(
    'exit-shaft-structural-steel',
    buildMergedBoxesWithCulling(steelBoxes, { tileUnits: 2.0, worldTileUVs: false, storeBoxBounds: false }),
    steelMat,
    { textureKind: 'galvanized' }
  )
  addMeshLayer(
    'exit-shaft-collar-and-beams',
    buildMergedBoxesWithCulling(darkTrimBoxes, { tileUnits: 2.0, worldTileUVs: false, storeBoxBounds: false }),
    darkTrimMat,
    { textureKind: 'galvanized' }
  )
  addMeshLayer(
    'exit-shaft-electrical-conduits',
    buildMergedBoxesWithCulling(conduitBoxes, { tileUnits: 1.6, worldTileUVs: false, storeBoxBounds: false }),
    conduitMat,
    { textureKind: 'galvanized' }
  )
  addMeshLayer('exit-shaft-hoist-cables', mergePreparedGeometries(cableParts), cableMat)

  const cwMesh = addMeshLayer(
    'exit-shaft-counterweight',
    buildMergedBoxesWithCulling(cwDynamicBoxes, { tileUnits: 1.6, worldTileUVs: false, storeBoxBounds: false }),
    darkTrimMat,
    { textureKind: 'galvanized' }
  )
  if (cwMesh) {
    cwMesh.position.y = cwBaseY
  }

  if (collarStripGeo) {
    const stripMesh = addMeshLayer('exit-shaft-status-strips', collarStripGeo, beaconMat)
    if (stripMesh) stripMesh.receiveShadow = false
  }

  const crownGeo = buildMergedBoxesWithCulling(crownBoxes, {
    tileUnits: 2.0,
    worldTileUVs: false,
    storeBoxBounds: false,
    includeVertexColors: false,
  })
  const crownMesh = addMeshLayer('exit-shaft-dark-crown', crownGeo, crownMat)
  if (crownMesh) crownMesh.receiveShadow = false

  group.userData = {
    isExitElevatorShaft: true,
    hasPortal,
    cutout,
    topY,
    railCount: 4,
    beamCount: beamTiers.length,
    cableCount: 8,
    spallCount: weathering.spallCount,
    pourJointCount: weathering.pourJointCount,
    fadeStartY,
    fadeEndY,
    beaconMat,
    counterweightMesh: cwMesh,
    counterweightBaseY: cwBaseY,
    materials: [concreteMat, spallMat, crackMat, stainMat, steelMat, darkTrimMat, conduitMat, cableMat, beaconMat, crownMat],
  }

  return group
}

/**
 * Builds both vertical elevator shaft openings & multi-tier shaft interiors above
 * `maze.start` (damaged/abandoned) and `maze.exit` (reinforced industrial extraction).
 */
export function buildElevatorShafts(
  maze,
  {
    surfaceSet = null,
    galvanizedSet = null,
    worldSeed = 0,
    qualityPreset = 'high',
  } = {}
) {
  const cutouts = resolveElevatorShaftCutouts(maze)
  if (cutouts.length === 0) return null

  const resolvedSurfaceSet = surfaceSet || getMazeSurfaceTextureSet({ qualityPreset })
  const resolvedGalvanizedSet = galvanizedSet || getGalvanizedMetalTextureSet({ qualityPreset })
  if (resolvedGalvanizedSet?.map) markSharedResource(resolvedGalvanizedSet.map)
  if (resolvedGalvanizedSet?.roughnessMap) markSharedResource(resolvedGalvanizedSet.roughnessMap)
  if (resolvedGalvanizedSet?.bumpMap) markSharedResource(resolvedGalvanizedSet.bumpMap)

  const root = new THREE.Group()
  root.name = 'maze-elevator-shafts-group'

  let startShaft = null
  let exitShaft = null

  for (let i = 0; i < cutouts.length; i += 1) {
    const cutout = cutouts[i]
    if (cutout.kind === 'start') {
      startShaft = buildStartElevatorShaft(cutout, resolvedSurfaceSet, resolvedGalvanizedSet, {
        maze,
        worldSeed,
        qualityPreset,
      })
      root.add(startShaft)
    } else if (cutout.kind === 'exit') {
      exitShaft = buildExitElevatorShaft(cutout, resolvedSurfaceSet, resolvedGalvanizedSet, {
        maze,
        worldSeed,
        qualityPreset,
      })
      root.add(exitShaft)
    }
  }

  root.userData = {
    isElevatorShaftsGroup: true,
    cutouts,
    startShaft,
    exitShaft,
    qualityPreset,
  }

  return root
}

/**
 * Updates live shaft texture references & subtle detail quality settings when graphics preset changes.
 */
export function syncElevatorShaftsQuality(shaftsGroup, qualityPreset = 'high') {
  if (!shaftsGroup?.userData?.isElevatorShaftsGroup) return false
  const surfaceSet = getMazeSurfaceTextureSet({ qualityPreset })
  const galvanizedSet = getGalvanizedMetalTextureSet({ qualityPreset })
  if (galvanizedSet?.map) markSharedResource(galvanizedSet.map)
  if (galvanizedSet?.roughnessMap) markSharedResource(galvanizedSet.roughnessMap)
  if (galvanizedSet?.bumpMap) markSharedResource(galvanizedSet.bumpMap)

  const qualityRank = normalizeQualityRank(qualityPreset)
  shaftsGroup.userData.qualityPreset = qualityPreset

  for (const shaft of [shaftsGroup.userData.startShaft, shaftsGroup.userData.exitShaft]) {
    if (!shaft) continue
    shaft.traverse((node) => {
      if (!node.isMesh || !node.material) return
      if (node.userData?.minQuality) {
        node.visible = qualityRank >= normalizeQualityRank(node.userData.minQuality)
      }
      const mat = node.material
      const texKind = node.userData?.textureKind
      if ((texKind === 'concrete' || node.name.includes('concrete-walls')) && surfaceSet?.wall) {
        mat.map = surfaceSet.wall.map
        mat.roughnessMap = surfaceSet.wall.roughnessMap
        mat.bumpMap = surfaceSet.wall.bumpMap
        mat.needsUpdate = true
      } else if (
        (texKind === 'galvanized' ||
          node.name.includes('steel') ||
          node.name.includes('beams') ||
          node.name.includes('mechanism') ||
          node.name.includes('conduits')) &&
        galvanizedSet
      ) {
        mat.map = galvanizedSet.map
        mat.roughnessMap = galvanizedSet.roughnessMap
        if (mat.bumpMap !== undefined) {
          mat.bumpMap = galvanizedSet.bumpMap
        }
        mat.needsUpdate = true
      }
    })
  }
  return true
}

/**
 * Syncs lower extraction shaft status collar strips and counterweight travel
 * with the extraction elevator's locked / unlocked / extracting state.
 */
export function syncExtractionShaftState(
  shaftsGroup,
  {
    isLocked = true,
    stage = 'idle',
    departureProgress = 0,
    reducedMotion = false,
  } = {}
) {
  const exitShaft = shaftsGroup?.userData?.exitShaft
  if (!exitShaft?.userData) return false

  const ud = exitShaft.userData
  const beaconMat = ud.beaconMat
  let colorHex = isLocked ? 0xff8c5a : 0x6ee7b7
  let emissiveHex = isLocked ? 0xef4444 : 0x10b981
  let emissiveIntensity = isLocked ? 0.52 : 0.72

  if (!isLocked && (stage === 'doors_closing' || (stage === 'departing' && departureProgress < 0.38))) {
    colorHex = 0xfde68a
    emissiveHex = 0xf59e0b
    emissiveIntensity = 0.85
  } else if (!isLocked && (stage === 'departing' || stage === 'completed')) {
    colorHex = 0xa7f3d0
    emissiveHex = 0x10b981
    emissiveIntensity = 0.96
  }

  if (
    ud._lastLocked !== isLocked ||
    ud._lastStage !== stage ||
    Math.abs((ud._lastDeparture || 0) - departureProgress) > 0.05
  ) {
    if (beaconMat) {
      beaconMat.color.setHex(colorHex)
      beaconMat.emissive.setHex(emissiveHex)
      beaconMat.emissiveIntensity = emissiveIntensity
    }
    ud._lastLocked = isLocked
    ud._lastStage = stage
    ud._lastDeparture = departureProgress
  }

  if (ud.counterweightMesh && Number.isFinite(ud.counterweightBaseY)) {
    const dep = clamp(departureProgress || 0, 0, 1)
    const smoothDep = dep * dep * (3 - 2 * dep)
    const offset = reducedMotion ? 0 : -(smoothDep * 8.6)
    ud.counterweightMesh.position.y = ud.counterweightBaseY + offset
  }

  return true
}
