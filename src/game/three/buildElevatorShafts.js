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
import {
  markSharedResource,
  registerSharedPoolClearer,
  registerTextureAnisotropySyncer,
} from './sharedResources.js'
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

const SHAFT_PLAQUE_LABELS = ['B-04', 'B-03', 'B-02', 'B-01']
const STENCIL_GLYPHS_5X7 = {
  B: ['11110', '10001', '10001', '11110', '10001', '10001', '11110'],
  '-': ['00000', '00000', '00000', '11111', '00000', '00000', '00000'],
  0: ['01110', '10011', '10101', '10101', '11001', '10001', '01110'],
  1: ['00100', '01100', '00100', '00100', '00100', '00100', '01110'],
  2: ['01110', '10001', '00001', '00110', '01000', '10000', '11111'],
  3: ['11110', '00001', '00001', '01110', '00001', '00001', '11110'],
  4: ['00010', '00110', '01010', '10010', '11111', '00010', '00010'],
}

const shaftPlaqueAtlasPool = new Map()
const wireRopeTexturePool = new Map()
const createdShaftTextures = new Set()
let sharedUnitCwRopeGeo = null

/**
 * Scales UV coordinates in-place on cylindrical/tubular BufferGeometry so shared
 * procedural wire-rope textures tile crisply along actual cable spans.
 */
function scaleGeometryUVs(geometry, repeatU = 1, repeatV = 1) {
  const uv = geometry?.attributes?.uv
  if (!uv || (repeatU === 1 && repeatV === 1)) return geometry
  for (let i = 0; i < uv.count; i += 1) {
    uv.setXY(i, uv.getX(i) * repeatU, uv.getY(i) * repeatV)
  }
  uv.needsUpdate = true
  return geometry
}

/**
 * Bounded 64x64 procedural stranded steel wire-rope texture triplet (albedo, roughness, bump)
 * giving hoist cables, governor ropes, and hanging lines metallic helical relief without
 * plastic flat cylinder appearance.
 */
function getWireRopeTextureSet() {
  const existing = wireRopeTexturePool.get('default')
  if (existing && createdShaftTextures.has(existing.map)) {
    return existing
  }

  const size = 64
  const albedo = new Uint8Array(size * size * 4)
  const rough = new Uint8Array(size * size * 4)
  const bump = new Uint8Array(size * size * 4)
  const rng = createRng('wire-rope-64')

  for (let py = 0; py < size; py += 1) {
    const v = py / size
    for (let px = 0; px < size; px += 1) {
      const u = px / size
      // Helical multi-strand ridge wave wrapping cleanly in [0..1)
      const strandPhase = (u * 6 + v * 2) * Math.PI * 2
      const ridge = 0.5 + 0.5 * Math.cos(strandPhase)
      const microPhase = (u * 18 - v * 6) * Math.PI * 2
      const wire = 0.5 + 0.5 * Math.cos(microPhase)
      const grain = (rng() - 0.5) * 0.08

      const crest = clamp(ridge * 0.72 + wire * 0.28 + grain, 0, 1)
      const off = (py * size + px) * 4

      const lum = Math.round(clamp(0.42 + crest * 0.52, 0.1, 0.96) * 255)
      albedo[off] = lum
      albedo[off + 1] = Math.min(255, Math.round(lum * 1.02))
      albedo[off + 2] = Math.min(255, Math.round(lum * 1.06))
      albedo[off + 3] = 255

      const roughByte = Math.round(clamp(0.84 - crest * 0.44, 0.34, 0.92) * 255)
      rough[off] = roughByte
      rough[off + 1] = roughByte
      rough[off + 2] = roughByte
      rough[off + 3] = 255

      const bumpByte = Math.round(clamp(0.18 + crest * 0.74, 0.05, 0.95) * 255)
      bump[off] = bumpByte
      bump[off + 1] = bumpByte
      bump[off + 2] = bumpByte
      bump[off + 3] = 255
    }
  }

  const makeTex = (data, colorSpace) => {
    const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat)
    tex.wrapS = THREE.RepeatWrapping
    tex.wrapT = THREE.RepeatWrapping
    tex.minFilter = THREE.LinearMipmapLinearFilter
    tex.magFilter = THREE.LinearFilter
    tex.generateMipmaps = true
    tex.anisotropy = 4
    tex.colorSpace = colorSpace
    tex.userData = { ...(tex.userData || {}), qualityPreset: 'high' }
    tex.needsUpdate = true
    markSharedResource(tex)
    createdShaftTextures.add(tex)
    return tex
  }

  const set = {
    map: makeTex(albedo, THREE.SRGBColorSpace),
    roughnessMap: makeTex(rough, THREE.NoColorSpace),
    bumpMap: makeTex(bump, THREE.NoColorSpace),
  }
  wireRopeTexturePool.set('default', set)
  return set
}

/**
 * Mild structural ambient-occlusion shading factor [0.84 .. 1.0] baked into vertex colors
 * so GPU `applyShaftDepthDarknessShader` provides primary vertical depth attenuation
 * without compounding multiple exponential darkening curves.
 */
function computeShaftVertexAoScale(y, fadeStartY, fadeEndY, minVis = 0.05) {
  const vis = computeShaftDepthVisibility(y, fadeStartY, fadeEndY, minVis)
  return 0.84 + 0.16 * vis
}

function getSharedUnitCwRopeGeo() {
  if (!sharedUnitCwRopeGeo) {
    sharedUnitCwRopeGeo = scaleGeometryUVs(
      new THREE.CylinderGeometry(0.013, 0.013, 1.0, 6),
      2,
      10
    )
    markSharedResource(sharedUnitCwRopeGeo)
  }
  return sharedUnitCwRopeGeo
}

function getShaftPlaqueAtlasTexture(variant = 'exit') {
  const key = variant === 'start' ? 'start' : 'exit'
  const existing = shaftPlaqueAtlasPool.get(key)
  if (existing && createdShaftTextures.has(existing)) {
    return existing
  }

  const width = 256
  const bandH = 64
  const height = bandH * SHAFT_PLAQUE_LABELS.length
  const data = new Uint8Array(width * height * 4)
  const isStart = key === 'start'

  // Deterministic stencil plate + crisp 5x7 industrial glyphs (row 0 = bottom so v = 1 is top)
  const bgR = isStart ? 56 : 38
  const bgG = isStart ? 46 : 48
  const bgB = isStart ? 42 : 62
  const fgR = isStart ? 186 : 216
  const fgG = isStart ? 166 : 222
  const fgB = isStart ? 132 : 212
  const borderR = isStart ? 94 : 112
  const borderG = isStart ? 66 : 124
  const borderB = isStart ? 52 : 140

  for (let b = 0; b < SHAFT_PLAQUE_LABELS.length; b += 1) {
    const label = SHAFT_PLAQUE_LABELS[b]
    // Band b maps into v ∈ [b/4 .. (b+1)/4]
    const yStart = b * bandH
    const rng = createRng(`plaque-${key}-${label}`)

    for (let ly = 0; ly < bandH; ly += 1) {
      // Invert gy so ly = bandH - 1 is top of label
      const py = yStart + (bandH - 1 - ly)
      const isBorder = ly < 5 || ly >= bandH - 5
      for (let lx = 0; lx < width; lx += 1) {
        const idx = (py * width + lx) * 4
        const borderX = lx < 6 || lx >= width - 6
        const grime = (rng() - 0.5) * (isStart ? 26 : 12)
        let r = isBorder || borderX ? borderR : bgR
        let g = isBorder || borderX ? borderG : bgG
        let bCol = isBorder || borderX ? borderB : bgB

        if (isStart && rng() < 0.14) {
          r += 24
          g += 8
        }
        data[idx] = clamp(Math.round(r + grime), 0, 255)
        data[idx + 1] = clamp(Math.round(g + grime), 0, 255)
        data[idx + 2] = clamp(Math.round(bCol + grime), 0, 255)
        data[idx + 3] = 255
      }
    }

    // 4 stamped corner rivets
    const rivetPts = [
      [14, 11],
      [width - 15, 11],
      [14, bandH - 12],
      [width - 15, bandH - 12],
    ]
    for (let rp = 0; rp < rivetPts.length; rp += 1) {
      const [rx0, ry0] = rivetPts[rp]
      for (let dy = -3; dy <= 3; dy += 1) {
        for (let dx = -3; dx <= 3; dx += 1) {
          if (dx * dx + dy * dy > 9) continue
          const py = yStart + (bandH - 1 - (ry0 + dy))
          const idx = (py * width + (rx0 + dx)) * 4
          data[idx] = borderR + 28
          data[idx + 1] = borderG + 28
          data[idx + 2] = borderB + 28
        }
      }
    }

    // Render 4 crisp glyphs centered cleanly inside plaque band
    const scaleX = 7
    const scaleY = 6
    const glyphW = 5 * scaleX
    const gapX = 12
    const totalW = label.length * glyphW + (label.length - 1) * gapX
    const startX = Math.floor((width - totalW) * 0.5)
    const startY = Math.floor((bandH - 7 * scaleY) * 0.5)

    for (let c = 0; c < label.length; c += 1) {
      const glyph = STENCIL_GLYPHS_5X7[label[c]]
      if (!glyph) continue
      const gx0 = startX + c * (glyphW + gapX)
      for (let gy = 0; gy < 7; gy += 1) {
        const rowBits = glyph[gy]
        for (let gx = 0; gx < 5; gx += 1) {
          if (rowBits[gx] !== '1') continue
          for (let sy = 0; sy < scaleY; sy += 1) {
            const ly = startY + gy * scaleY + sy
            const py = yStart + (bandH - 1 - ly)
            for (let sx = 0; sx < scaleX; sx += 1) {
              const lx = gx0 + gx * scaleX + sx
              if (isStart && rng() < 0.09) continue
              const idx = (py * width + lx) * 4
              data[idx] = fgR
              data[idx + 1] = fgG
              data[idx + 2] = fgB
            }
          }
        }
      }
    }
  }

  const tex = new THREE.DataTexture(data, width, height, THREE.RGBAFormat)
  tex.wrapS = THREE.ClampToEdgeWrapping
  tex.wrapT = THREE.ClampToEdgeWrapping
  tex.minFilter = THREE.LinearMipmapLinearFilter
  tex.magFilter = THREE.LinearFilter
  tex.generateMipmaps = true
  tex.anisotropy = 4
  tex.colorSpace = THREE.SRGBColorSpace
  tex.userData = { ...(tex.userData || {}), qualityPreset: 'high' }
  tex.needsUpdate = true
  markSharedResource(tex)
  createdShaftTextures.add(tex)
  shaftPlaqueAtlasPool.set(key, tex)
  return tex
}

export function disposeElevatorShaftPools() {
  for (const tex of createdShaftTextures) {
    tex?.dispose?.()
  }
  createdShaftTextures.clear()
  shaftPlaqueAtlasPool.clear()
  wireRopeTexturePool.clear()
  if (sharedUnitCwRopeGeo) {
    sharedUnitCwRopeGeo.dispose()
    sharedUnitCwRopeGeo = null
  }
}

registerSharedPoolClearer(disposeElevatorShaftPools)
registerTextureAnisotropySyncer((updaterOrMaxAniso) => {
  if (typeof updaterOrMaxAniso === 'function') {
    for (const tex of createdShaftTextures) {
      updaterOrMaxAniso(tex)
    }
    return
  }
  const target = Math.max(1, Math.min(8, Math.floor(Number(updaterOrMaxAniso) || 1)))
  for (const tex of createdShaftTextures) {
    if (tex && tex.anisotropy !== target) {
      tex.anisotropy = target
      tex.needsUpdate = true
    }
  }
})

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
          depthScale *= computeShaftVertexAoScale(wy, fadeStartY, fadeEndY, minVis)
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
    const shade = computeShaftVertexAoScale(vy, fadeStartY, fadeEndY, minShade)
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
 * Adds a grooved sheave wheel (barrel groove + twin retaining flanges + axle hub)
 * to `parts` with baked vertex color depth attenuation. Axle aligns along X unless `tiltZ` applied.
 */
function appendGroovedShaftSheave(
  parts,
  {
    cx,
    cy,
    cz,
    radius,
    width = 0.12,
    tiltZ = 0,
    fadeStartY,
    fadeEndY,
    rgb = [0.88, 0.9, 0.94],
    segments = 16,
  }
) {
  const grooveDepth = Math.min(radius * 0.14, 0.028)
  const flangeW = Math.max(0.016, width * 0.22)
  const coreW = Math.max(0.024, width - flangeW * 2)
  const innerR = Math.max(0.04, radius - grooveDepth)

  const placePart = (geo, localX = 0) => {
    geo.rotateZ(Math.PI / 2)
    if (localX !== 0) {
      geo.translate(localX, 0, 0)
    }
    if (tiltZ !== 0) {
      geo.rotateZ(tiltZ)
    }
    geo.translate(cx, cy, cz)
    parts.push(applyVerticalVertexColorAttenuation(geo, fadeStartY, fadeEndY, rgb))
  }

  placePart(new THREE.CylinderGeometry(innerR, innerR, coreW, segments), 0)
  for (const s of [-1, 1]) {
    const fl = new THREE.CylinderGeometry(radius, radius, flangeW, segments)
    placePart(fl, s * (coreW * 0.5 + flangeW * 0.5))
  }
  placePart(
    new THREE.CylinderGeometry(radius * 0.28, radius * 0.28, width + 0.05, Math.max(8, Math.floor(segments * 0.65))),
    0
  )
}

/**
 * Adds a curved wire-rope wrap half-arc sitting snugly inside a grooved X-axle sheave.
 */
function appendSheaveRopeWrap(
  parts,
  {
    cx,
    cy,
    cz,
    grooveRadius,
    ropeRadius = 0.016,
    thetaStart = 0,
    thetaLength = Math.PI,
    fadeStartY,
    fadeEndY,
    rgb = [0.92, 0.94, 0.96],
  }
) {
  const arc = scaleGeometryUVs(
    new THREE.TorusGeometry(grooveRadius, ropeRadius, 6, 14, thetaLength),
    Math.max(4, Math.round(grooveRadius * thetaLength * 6)),
    2
  )
  arc.rotateY(Math.PI / 2)
  if (thetaStart !== 0) {
    arc.rotateX(thetaStart)
  }
  arc.translate(cx, cy, cz)
  parts.push(applyVerticalVertexColorAttenuation(arc, fadeStartY, fadeEndY, rgb))
}

/**
 * Adds a vertical T-section elevator guide rail + rail foot flange + flush wall anchor plates,
 * bolted rail clips, knee-brace gussets, bolted splice fishplates, lubricated wear tracks,
 * and deterministic localized wear without gaps or outer-wall penetration.
 */
function appendGuideRail({
  boxes,
  railBoxes = null,
  detailBoxes = null,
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
  tintWear = [0.46, 0.48, 0.52],
  rng = null,
  bracketPositionsOut = null,
}) {
  const segLen = 2.4
  const railTarget = railBoxes || boxes
  const detailTarget = detailBoxes || boxes
  const wallFaceDist = Math.abs(wallX - x)
  const plateThickness = 0.024
  const plateInnerX = wallX + inwardDirX * plateThickness
  const baseBackX = x - inwardDirX * 0.0525

  const jointYs = []
  for (let y0 = yMin; y0 < yMax - 0.05; y0 += segLen) {
    const y1 = Math.min(yMax, y0 + segLen)
    const segH = y1 - y0
    const cy = (y0 + y1) * 0.5
    const s = computeShaftVertexAoScale(cy, fadeStartY, fadeEndY, 0.06)

    // Rail backing base plate (spans [±1.4275 .. ±1.4725])
    railTarget.push({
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

    // T-section machined guide blade (spans [±1.3495 .. ±1.4275])
    railTarget.push({
      cx: x + inwardDirX * 0.0315,
      cy,
      cz: z,
      sx: 0.078,
      sy: segH,
      sz: 0.042,
      r: tintRail[0] * 1.04 * s,
      g: tintRail[1] * 1.04 * s,
      b: tintRail[2] * 1.05 * s,
      cullFaces: FACE_TOP | FACE_BOT,
    })

    // Subtle lubricated wear track strictly abutting inward nose [±1.3460 .. ±1.3495] (zero overlap)
    detailTarget.push({
      cx: x + inwardDirX * 0.0723,
      cy,
      cz: z,
      sx: 0.0035,
      sy: segH,
      sz: 0.024,
      r: tintWear[0] * s,
      g: tintWear[1] * s,
      b: tintWear[2] * s,
      cullFaces: FACE_TOP | FACE_BOT,
    })

    if (y1 < yMax - 0.18) {
      jointYs.push(y1)
    }
  }

  // Rail splice fishplates & bolted splice joints at every 2.4m rail segment seam
  for (let j = 0; j < jointYs.length; j += 1) {
    const jy = jointYs[j]
    const s = computeShaftVertexAoScale(jy, fadeStartY, fadeEndY, 0.06)

    // Rear splice fishplate cleanly behind rail baseplate ([±1.4725 .. ±1.514])
    const rearGap = Math.max(0.018, Math.abs(plateInnerX - baseBackX))
    detailTarget.push({
      cx: (plateInnerX + baseBackX) * 0.5,
      cy: jy,
      cz: z,
      sx: rearGap,
      sy: 0.28,
      sz: 0.156,
      r: tintBracket[0] * 0.92 * s,
      g: tintBracket[1] * 0.92 * s,
      b: tintBracket[2] * 0.94 * s,
    })

    // Flanking fishplate clamp bars on rail foot edges (z = ±0.052, strictly clear of blade & 1.41 guide shoe)
    for (const sz of [-1, 1]) {
      detailTarget.push({
        cx: x - inwardDirX * 0.006,
        cy: jy,
        cz: z + sz * 0.082,
        sx: 0.038,
        sy: 0.26,
        sz: 0.024,
        r: tintBracket[0] * s,
        g: tintBracket[1] * s,
        b: tintBracket[2] * s,
      })

      // 2 splice hex bolts per side (4 per joint; start shaft deterministically drops/darkens worn nuts)
      for (const dy of [-0.075, 0.075]) {
        if (brokenBracketShift !== 0 && rng && rng() < 0.22) continue
        detailTarget.push({
          cx: x + inwardDirX * 0.004,
          cy: jy + dy,
          cz: z + sz * 0.098,
          sx: 0.02,
          sy: 0.024,
          sz: 0.014,
          r: tintBracket[0] * 1.12 * s,
          g: tintBracket[1] * 1.1 * s,
          b: tintBracket[2] * 1.08 * s,
        })
      }
    }
  }

  let bIdx = 0
  for (let by = yMin + 1.15; by < yMax - 0.5; by += bracketStep) {
    bIdx += 1
    if (skipBracketIndices && skipBracketIndices.has(bIdx)) continue
    const s = computeShaftVertexAoScale(by, fadeStartY, fadeEndY, 0.06)
    const scuffMod = rng ? 0.92 + rng() * 0.14 : 1.0
    const rzTilt = brokenBracketShift && bIdx % 2 === 1 ? brokenBracketShift : 0

    // Flush wall anchor backing plate strictly on shaft interior face ([1.516..1.540], ZERO outer wall penetration)
    boxes.push({
      cx: wallX + inwardDirX * (plateThickness * 0.5),
      cy: by,
      cz: z,
      sx: plateThickness,
      sy: 0.26,
      sz: 0.3,
      r: tintBracket[0] * 0.88 * scuffMod * s,
      g: tintBracket[1] * 0.88 * scuffMod * s,
      b: tintBracket[2] * 0.9 * scuffMod * s,
    })

    // 4 concrete anchor bolt heads seated flush on the backing plate corners
    for (const dy of [-0.09, 0.09]) {
      for (const dz of [-0.11, 0.11]) {
        if (brokenBracketShift !== 0 && rng && rng() < 0.15) continue
        detailTarget.push({
          cx: plateInnerX + inwardDirX * 0.008,
          cy: by + dy,
          cz: z + dz,
          sx: 0.016,
          sy: 0.026,
          sz: 0.026,
          r: tintBracket[0] * 1.1 * s,
          g: tintBracket[1] * 1.08 * s,
          b: tintBracket[2] * 1.08 * s,
        })
      }
    }

    // Wall standoff bracket spanning cleanly from backing plate inner face to rail base back
    const standoffSpan = Math.max(0.036, wallFaceDist - 0.0525 - plateThickness)
    const standoffCx = (plateInnerX + baseBackX) * 0.5
    boxes.push({
      cx: standoffCx,
      cy: by,
      cz: z,
      sx: standoffSpan,
      sy: 0.095,
      sz: 0.21,
      rz: rzTilt * 0.65,
      r: tintBracket[0] * scuffMod * s,
      g: tintBracket[1] * scuffMod * s,
      b: tintBracket[2] * scuffMod * s,
    })

    // Lower stiffening gusset web beneath bracket arm
    detailTarget.push({
      cx: standoffCx - inwardDirX * (standoffSpan * 0.15),
      cy: by - 0.082,
      cz: z,
      sx: Math.max(0.028, standoffSpan * 0.72),
      sy: 0.07,
      sz: 0.036,
      r: tintBracket[0] * 0.86 * s,
      g: tintBracket[1] * 0.86 * s,
      b: tintBracket[2] * 0.88 * s,
    })

    // Twin forged guide-rail retaining clips & clamp bolts locking rail foot to bracket (strictly clear of ±1.41 guide shoe)
    for (const sz of [-1, 1]) {
      detailTarget.push({
        cx: x - inwardDirX * 0.012,
        cy: by,
        cz: z + sz * 0.088,
        sx: 0.034,
        sy: 0.072,
        sz: 0.044,
        rz: rzTilt,
        r: tintBracket[0] * 1.04 * s,
        g: tintBracket[1] * 1.04 * s,
        b: tintBracket[2] * 1.06 * s,
      })
      detailTarget.push({
        cx: x + inwardDirX * 0.01,
        cy: by,
        cz: z + sz * 0.088,
        sx: 0.014,
        sy: 0.026,
        sz: 0.026,
        r: tintBracket[0] * 1.15 * s,
        g: tintBracket[1] * 1.15 * s,
        b: tintBracket[2] * 1.15 * s,
      })
    }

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
    const shade = 0.84 + 0.16 * vis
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
    const s = computeShaftVertexAoScale(y, fadeStartY, fadeEndY, 0.04)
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
  extraClearRects = null,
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

  // Helper: check exclusions against beams, ledges, corners, rails, counterweight, conduits, junction boxes, landings, ladder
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

    if (Array.isArray(extraClearRects)) {
      for (let i = 0; i < extraClearRects.length; i += 1) {
        const r = extraClearRects[i]
        if (r.wallKey === wallKey && u1 > r.u0 && u0 < r.u1 && y1 > r.y0 && y0 < r.y1) {
          return false
        }
      }
    }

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
      // Split across guide rail / counterweight slots & any blind-landing / access-plate clear rects
      let segs =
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

      if (Array.isArray(extraClearRects)) {
        for (let rIdx = 0; rIdx < extraClearRects.length; rIdx += 1) {
          const r = extraClearRects[rIdx]
          if (r.wallKey !== wallKey || seamY + 0.05 <= r.y0 || seamY - 0.04 >= r.y1) continue
          const clipped = []
          for (let sIdx = 0; sIdx < segs.length; sIdx += 1) {
            const [a, b] = segs[sIdx]
            if (r.u1 <= a || r.u0 >= b) {
              clipped.push([a, b])
            } else {
              if (r.u0 - a > 0.06) clipped.push([a, r.u0])
              if (b - r.u1 > 0.06) clipped.push([r.u1, b])
            }
          }
          segs = clipped
        }
      }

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

/**
 * Adds a static elevator overspeed governor + flyweight housing + weighted lower tensioner
 * along the closed South wall margin (`x = -0.74, z = +1.362`), cleanly clearing the cab
 * (`z <= 1.325`), counterweight (`x >= -0.43`), South ring beams (`z >= 1.38`), and open
 * rear corridor passages (`y >= 3.74` when `localSides.rear` is open).
 */
function appendGovernorAndTensionerSystem({
  kind,
  localSides,
  steelBoxes,
  detailBoxes,
  cableParts,
  sheaveParts = null,
  topSheaveY,
  fadeStartY,
  fadeEndY,
  rng,
  extraClearRects,
}) {
  const isStart = kind === 'start'
  const sheaveTarget = sheaveParts || cableParts
  const ropeX0 = -0.8
  const ropeX1 = -0.68
  const ropeMidX = -0.74
  const ropeZ = 1.362
  const lowerY = localSides.rear ? 3.74 : 1.15
  const uShade = computeShaftVertexAoScale(topSheaveY, fadeStartY, fadeEndY, 0.05)
  const lShade = computeShaftVertexAoScale(lowerY, fadeStartY, fadeEndY, 0.05)

  // 1. Upper Governor Base Channel, Flyweight Assembly & Grooved Governor Sheave (y = topSheaveY)
  detailBoxes.push(
    {
      cx: ropeMidX,
      cy: topSheaveY - 0.14,
      cz: 1.44,
      sx: 0.42,
      sy: 0.08,
      sz: 0.22,
      r: 0.84 * uShade,
      g: 0.86 * uShade,
      b: 0.9 * uShade,
    },
    {
      cx: ropeMidX - 0.18,
      cy: topSheaveY + 0.02,
      cz: 1.44,
      sx: 0.08,
      sy: 0.24,
      sz: 0.18,
      r: 0.8 * uShade,
      g: 0.82 * uShade,
      b: 0.86 * uShade,
    }
  )

  const upperGovSheave = new THREE.CylinderGeometry(0.11, 0.11, 0.048, 12)
  upperGovSheave.rotateX(Math.PI / 2)
  upperGovSheave.translate(ropeMidX, topSheaveY, ropeZ)
  sheaveTarget.push(
    applyVerticalVertexColorAttenuation(upperGovSheave, fadeStartY, fadeEndY, [0.88, 0.9, 0.94])
  )

  // 2. Twin Vertical Governor Rope Runs (x = -0.80 & -0.68, z = 1.362)
  const ropeLen = Math.max(0.6, topSheaveY - lowerY)
  const ropeCy = lowerY + ropeLen * 0.5
  for (const rx of [ropeX0, ropeX1]) {
    const segLen = 3.4
    for (let y0 = lowerY; y0 < topSheaveY - 0.05; y0 += segLen) {
      const y1 = Math.min(topSheaveY, y0 + segLen)
      const segSpan = y1 - y0
      const seg = scaleGeometryUVs(
        new THREE.CylinderGeometry(0.009, 0.009, segSpan, 6),
        2,
        Math.max(2, Math.round(segSpan * 4))
      )
      seg.translate(rx, (y0 + y1) * 0.5, ropeZ)
      cableParts.push(
        applyVerticalVertexColorAttenuation(
          seg,
          fadeStartY,
          fadeEndY,
          isStart ? [0.84, 0.78, 0.74] : [0.9, 0.93, 0.96]
        )
      )
    }
  }

  // 3. Lower Weighted Tensioner Sheave, Pivot Arm & Wall Bracket
  steelBoxes.push(
    // Wall backing plate + anchor arm reaching cleanly to z = 1.54
    {
      cx: ropeMidX,
      cy: lowerY + 0.06,
      cz: 1.528,
      sx: 0.26,
      sy: 0.24,
      sz: 0.024,
      r: 0.86 * lShade,
      g: 0.88 * lShade,
      b: 0.9 * lShade,
    },
    {
      cx: ropeMidX,
      cy: lowerY + 0.04,
      cz: 1.445,
      sx: 0.1,
      sy: 0.075,
      sz: 0.145,
      r: 0.88 * lShade,
      g: 0.9 * lShade,
      b: 0.92 * lShade,
    }
  )
  detailBoxes.push(
    // Tensioner lever arm + cast counterweight bob hanging below lower sheave
    {
      cx: ropeMidX,
      cy: lowerY - 0.09,
      cz: 1.41,
      sx: 0.24,
      sy: 0.11,
      sz: 0.12,
      rz: isStart ? 0.08 : 0,
      r: (isStart ? 0.78 : 0.86) * lShade,
      g: (isStart ? 0.64 : 0.88) * lShade,
      b: (isStart ? 0.56 : 0.92) * lShade,
    }
  )

  const lowerTenSheave = new THREE.CylinderGeometry(0.085, 0.085, 0.046, 12)
  lowerTenSheave.rotateX(Math.PI / 2)
  lowerTenSheave.translate(ropeMidX, lowerY, ropeZ)
  sheaveTarget.push(
    applyVerticalVertexColorAttenuation(lowerTenSheave, fadeStartY, fadeEndY, [0.86, 0.88, 0.92])
  )

  // Wall-mounted rope guide brackets spaced vertically up South wall (outside open corridor height)
  for (let gy = Math.max(4.6, lowerY + 1.6); gy < topSheaveY - 1.0; gy += 3.35) {
    if (rng() < 0.08 && isStart) continue
    const gs = computeShaftVertexAoScale(gy, fadeStartY, fadeEndY, 0.05)
    detailBoxes.push({
      cx: ropeMidX,
      cy: gy,
      cz: 1.45,
      sx: 0.22,
      sy: 0.048,
      sz: 0.175,
      r: 0.86 * gs,
      g: 0.88 * gs,
      b: 0.9 * gs,
    })
  }

  // Reserve South wall (u = -x -> [-0.88 .. -0.60] -> S wall u ∈ [0.56..0.92])
  extraClearRects.push({
    wallKey: 'S',
    u0: 0.56,
    u1: 0.92,
    y0: Math.min(ropeCy, lowerY) - 0.2,
    y1: topSheaveY + 0.3,
  })
}

/**
 * Adds traveling limit-switch cam track + upper/lower limit switches (W wall x=-1.368, z=-0.34),
 * recessed service ladder (E wall x=+1.366, z=-0.86), and bolted service inspection plates,
 * respecting `localSides` open-corridor clearances and cab/rail/beam envelopes.
 */
function appendLimitSwitchAndServiceSystems({
  kind,
  localSides,
  topY,
  steelBoxes,
  detailBoxes,
  cableParts,
  rungParts = null,
  beamHeights,
  fadeStartY,
  fadeEndY,
  extraClearRects,
}) {
  const isStart = kind === 'start'
  const rungTarget = rungParts || cableParts

  // A. Limit-Switch Vane Rail & Mechanical Cam Limit Switches on West Wall (x = -1.368, z = -0.34)
  const lsLowY = localSides.left ? 3.72 : 1.85
  const lsHighY = isStart ? 11.35 : 15.15

  // Vertical cam vane rail clearing West ring beams (-1.38) and cab (-1.33)
  for (let y0 = lsLowY; y0 < lsHighY; y0 += 2.8) {
    const y1 = Math.min(lsHighY, y0 + 2.8)
    const cy = (y0 + y1) * 0.5
    const s = computeShaftVertexAoScale(cy, fadeStartY, fadeEndY, 0.05)
    steelBoxes.push({
      cx: -1.368,
      cy,
      cz: -0.34,
      sx: 0.022,
      sy: y1 - y0,
      sz: 0.036,
      r: 0.86 * s,
      g: 0.88 * s,
      b: 0.92 * s,
      cullFaces: FACE_TOP | FACE_BOT,
    })
  }

  for (const sy of [lsLowY + 0.14, lsHighY - 0.14]) {
    const s = computeShaftVertexAoScale(sy, fadeStartY, fadeEndY, 0.05)
    // Cast limit switch housing & roller lever arm
    detailBoxes.push(
      {
        cx: -1.46,
        cy: sy,
        cz: -0.35,
        sx: 0.14,
        sy: 0.18,
        sz: 0.11,
        r: 0.88 * s,
        g: 0.9 * s,
        b: 0.94 * s,
      },
      {
        cx: -1.365,
        cy: sy,
        cz: -0.39,
        sx: 0.055,
        sy: 0.09,
        sz: 0.028,
        rx: 0.32,
        r: 0.95 * s,
        g: 0.82 * s,
        b: 0.55 * s,
      }
    )
  }

  // Wall standoff brackets supporting vane rail cleanly to x = -1.54
  for (let by = Math.max(4.4, lsLowY + 0.9); by < lsHighY; by += 2.95) {
    const s = computeShaftVertexAoScale(by, fadeStartY, fadeEndY, 0.05)
    detailBoxes.push({
      cx: -1.456,
      cy: by,
      cz: -0.34,
      sx: 0.168,
      sy: 0.044,
      sz: 0.06,
      r: 0.84 * s,
      g: 0.86 * s,
      b: 0.9 * s,
    })
  }
  extraClearRects.push({ wallKey: 'W', u0: 0.25, u1: 0.45, y0: lsLowY - 0.2, y1: lsHighY + 0.2 })

  // B. Shaft Maintenance Service Ladder on East Wall Front-Right Bay (x = +1.366, z = -0.86)
  //    Descends to y = 0.35m only when East wall is closed; terminates above soffit (y = 3.64m) when open.
  const ladderBottomY = localSides.right ? 3.64 : 0.35
  const ladderTopY = topY - 2.1
  const ladderZLeft = -1.04
  const ladderZRight = -0.68
  const ladderCenterZ = -0.86

  for (const lz of [ladderZLeft, ladderZRight]) {
    for (let y0 = ladderBottomY; y0 < ladderTopY; y0 += 3.0) {
      const y1 = Math.min(ladderTopY, y0 + 3.0)
      const cy = (y0 + y1) * 0.5
      const s = computeShaftVertexAoScale(cy, fadeStartY, fadeEndY, 0.05)
      steelBoxes.push({
        cx: 1.366,
        cy,
        cz: lz,
        sx: 0.028,
        sy: y1 - y0,
        sz: 0.036,
        r: (isStart ? 0.82 : 0.9) * s,
        g: (isStart ? 0.68 : 0.92) * s,
        b: (isStart ? 0.6 : 0.96) * s,
        cullFaces: FACE_TOP | FACE_BOT,
      })
    }
  }

  // Cylindrical ladder rungs every 0.32m (strictly x = +1.366, width 0.34m)
  for (let ry = ladderBottomY + 0.22; ry < ladderTopY - 0.16; ry += 0.32) {
    if (beamHeights.some((by) => Math.abs(ry - by) < 0.11)) continue
    if (isStart && Math.round(ry * 10) % 47 === 0) continue
    const rungGeo = new THREE.CylinderGeometry(0.011, 0.011, 0.34, 6)
    rungGeo.rotateX(Math.PI / 2)
    rungGeo.translate(1.366, ry, ladderCenterZ)
    rungTarget.push(
      applyVerticalVertexColorAttenuation(
        rungGeo,
        fadeStartY,
        fadeEndY,
        isStart ? [0.84, 0.7, 0.62] : [0.9, 0.93, 0.96]
      )
    )
  }

  // Wall standoff brackets & concrete anchor pads cleanly bolted into E wall (x = 1.54)
  for (let sy = ladderBottomY + 0.12; sy < ladderTopY - 0.2; sy += 2.2) {
    if (sy < 3.6 && localSides.right) continue
    const s = computeShaftVertexAoScale(sy, fadeStartY, fadeEndY, 0.05)
    for (const lz of [ladderZLeft, ladderZRight]) {
      detailBoxes.push(
        {
          cx: 1.46,
          cy: sy,
          cz: lz,
          sx: 0.16,
          sy: 0.044,
          sz: 0.042,
          r: 0.84 * s,
          g: 0.86 * s,
          b: 0.9 * s,
        },
        {
          cx: 1.53,
          cy: sy,
          cz: lz,
          sx: 0.02,
          sy: 0.1,
          sz: 0.09,
          r: 0.82 * s,
          g: 0.84 * s,
          b: 0.88 * s,
        }
      )
    }
  }
  extraClearRects.push({
    wallKey: 'E',
    u0: -1.12,
    u1: -0.6,
    y0: Math.max(4.4, ladderBottomY),
    y1: ladderTopY,
  })

  // C. Flush Bolted Service Access Plates on Clear Concrete Bays (never intersecting beams or open corridors)
  const accessSpecs = isStart
    ? [
        { wallKey: 'S', u: -0.92, cy: 6.75 },
        { wallKey: 'W', u: -0.84, cy: 10.65 },
      ]
    : [
        { wallKey: 'S', u: -0.92, cy: 7.45 },
        { wallKey: 'W', u: -0.84, cy: 11.15 },
      ]
  for (let i = 0; i < accessSpecs.length; i += 1) {
    const sp = accessSpecs[i]
    const s = computeShaftVertexAoScale(sp.cy, fadeStartY, fadeEndY, 0.05)
    const isS = sp.wallKey === 'S'
    const cx = isS ? -sp.u : -1.528
    const cz = isS ? 1.528 : -sp.u
    const sx = isS ? 0.44 : 0.024
    const sz = isS ? 0.024 : 0.44
    detailBoxes.push(
      {
        cx,
        cy: sp.cy,
        cz,
        sx,
        sy: 0.58,
        sz,
        r: (isStart ? 0.8 : 0.88) * s,
        g: (isStart ? 0.7 : 0.9) * s,
        b: (isStart ? 0.64 : 0.94) * s,
      },
      {
        cx: isS ? cx + 0.14 : -1.508,
        cy: sp.cy,
        cz: isS ? 1.508 : cz - 0.14,
        sx: isS ? 0.03 : 0.016,
        sy: 0.14,
        sz: isS ? 0.016 : 0.03,
        r: 0.95 * s,
        g: 0.95 * s,
        b: 0.98 * s,
      }
    )
    extraClearRects.push({
      wallKey: sp.wallKey,
      u0: sp.u - 0.28,
      u1: sp.u + 0.28,
      y0: sp.cy - 0.36,
      y1: sp.cy + 0.36,
    })
  }
}

/**
 * Adds sealed non-usable blind hoistway landings along the North (`-Z`) wall
 * (`z ∈ [-1.54..-1.395]`, strictly clear of cab front `-1.325` and beams/ledges),
 * plus returns merged `BufferGeometry` for the level ID plaques (`B-04..B-01`).
 */
function appendBlindHoistwayLandings({
  kind,
  steelBoxes,
  detailBoxes,
  fadeStartY,
  fadeEndY,
  rng,
  extraClearRects,
}) {
  const isStart = kind === 'start'
  const specs = isStart
    ? [
        { labelIdx: 0, y0: 5.64, y1: 7.38 },
        { labelIdx: 1, y0: 9.12, y1: 11.42 },
        { labelIdx: 2, y0: 12.56, y1: 14.86 },
        { labelIdx: 3, y0: 16.6, y1: 18.86 },
      ]
    : [
        { labelIdx: 0, y0: 6.14, y1: 8.52 },
        { labelIdx: 1, y0: 9.54, y1: 11.92 },
        { labelIdx: 2, y0: 12.94, y1: 15.32 },
        { labelIdx: 3, y0: 16.34, y1: 18.72 },
      ]

  const plaquePositions = []
  const plaqueNormals = []
  const plaqueUvs = []
  const plaqueColors = []
  const plaqueIndices = []

  for (let i = 0; i < specs.length; i += 1) {
    const spec = specs[i]
    const h = spec.y1 - spec.y0
    const cy = (spec.y0 + spec.y1) * 0.5
    const s = computeShaftVertexAoScale(cy, fadeStartY, fadeEndY, 0.05)

    // Protruding steel threshold sill plate anchored flush at z = -1.54 .. -1.41
    detailBoxes.push({
      cx: 0,
      cy: spec.y0 + 0.04,
      cz: -1.475,
      sx: 2.02,
      sy: 0.08,
      sz: 0.13,
      r: 0.9 * s,
      g: 0.91 * s,
      b: 0.94 * s,
    })

    // Recessed perimeter door jambs (left/right) & heavy transom lintel header
    for (const sx of [-0.94, 0.94]) {
      detailBoxes.push({
        cx: sx,
        cy: cy + 0.02,
        cz: -1.49,
        sx: 0.12,
        sy: h - 0.08,
        sz: 0.1,
        r: (isStart ? 0.8 : 0.88) * s,
        g: (isStart ? 0.7 : 0.9) * s,
        b: (isStart ? 0.64 : 0.94) * s,
      })
    }
    detailBoxes.push({
      cx: 0,
      cy: spec.y1 - 0.09,
      cz: -1.482,
      sx: 2.02,
      sy: 0.18,
      sz: 0.115,
      r: (isStart ? 0.82 : 0.9) * s,
      g: (isStart ? 0.72 : 0.92) * s,
      b: (isStart ? 0.66 : 0.96) * s,
    })

    // Bi-parting sealed hoistway door leaves seated inside jambs (z = -1.538 .. -1.512)
    const doorBotY = spec.y0 + 0.08
    const doorTopY = spec.y1 - 0.18
    const doorH = doorTopY - doorBotY
    const doorCy = (doorBotY + doorTopY) * 0.5

    for (const sideSign of [-1, 1]) {
      const leafWarp = isStart ? (rng() - 0.5) * 0.025 : 0
      steelBoxes.push({
        cx: sideSign * 0.442,
        cy: doorCy,
        cz: -1.525,
        sx: 0.87,
        sy: doorH,
        sz: 0.026,
        rz: leafWarp,
        r: (isStart ? 0.78 : 0.9) * s,
        g: (isStart ? 0.68 : 0.92) * s,
        b: (isStart ? 0.62 : 0.96) * s,
      })
    }

    // Center astragal seam bar + horizontal reinforcing stiffeners / welded lock bars
    detailBoxes.push({
      cx: 0,
      cy: doorCy,
      cz: -1.504,
      sx: 0.05,
      sy: doorH,
      sz: 0.016,
      r: 0.84 * s,
      g: 0.86 * s,
      b: 0.88 * s,
    })
    for (const frac of [0.22, 0.56, 0.86]) {
      const by = doorBotY + doorH * frac
      detailBoxes.push({
        cx: 0,
        cy: by,
        cz: -1.502,
        sx: 1.74,
        sy: isStart && frac === 0.56 ? 0.075 : 0.048,
        sz: 0.018,
        rz: isStart && frac === 0.56 ? 0.045 : 0,
        r: (isStart ? 0.84 : 0.86) * s,
        g: (isStart ? 0.68 : 0.88) * s,
        b: (isStart ? 0.6 : 0.92) * s,
      })
    }

    // Hoistway door mechanical interlock box & roller clutch on upper-right transom corner
    detailBoxes.push(
      {
        cx: 0.66,
        cy: spec.y1 - 0.22,
        cz: -1.45,
        sx: 0.16,
        sy: 0.14,
        sz: 0.06,
        r: 0.92 * s,
        g: 0.94 * s,
        b: 0.98 * s,
      },
      {
        cx: 0.54,
        cy: spec.y1 - 0.22,
        cz: -1.43,
        sx: 0.09,
        sy: 0.036,
        sz: 0.028,
        rz: 0.28,
        r: 0.96 * s,
        g: 0.84 * s,
        b: 0.6 * s,
      }
    )

    // Perimeter anchor bolts along door jambs
    for (const sx of [-0.94, 0.94]) {
      for (const bFrac of [0.18, 0.5, 0.82]) {
        detailBoxes.push({
          cx: sx,
          cy: spec.y0 + h * bFrac,
          cz: -1.434,
          sx: 0.026,
          sy: 0.026,
          sz: 0.012,
          r: 1.0 * s,
          g: 1.0 * s,
          b: 1.02 * s,
        })
      }
    }

    // Level Identification Plaque Quad (`B-04..B-01`) mounted centered on transom lintel face (z = -1.422, facing +Z)
    const pqW = 0.42
    const pqH = 0.115
    const pqCy = spec.y1 - 0.09
    const pqZ = -1.422
    const vBand0 = spec.labelIdx / SHAFT_PLAQUE_LABELS.length
    const vBand1 = (spec.labelIdx + 1) / SHAFT_PLAQUE_LABELS.length
    const vPad = 0.006
    const pShade = computeShaftVertexAoScale(pqCy, fadeStartY, fadeEndY, 0.04)

    const base = plaquePositions.length / 3
    // CCW quad facing +Z (looking opposite +Z: (-x,-y), (+x,-y), (+x,+y), (-x,+y))
    plaquePositions.push(
      -pqW * 0.5, pqCy - pqH * 0.5, pqZ,
      pqW * 0.5, pqCy - pqH * 0.5, pqZ,
      pqW * 0.5, pqCy + pqH * 0.5, pqZ,
      -pqW * 0.5, pqCy + pqH * 0.5, pqZ
    )
    for (let k = 0; k < 4; k += 1) {
      plaqueNormals.push(0, 0, 1)
      plaqueColors.push(pShade, pShade, pShade)
    }
    plaqueUvs.push(
      0, vBand0 + vPad,
      1, vBand0 + vPad,
      1, vBand1 - vPad,
      0, vBand1 - vPad
    )
    plaqueIndices.push(base, base + 1, base + 2, base, base + 2, base + 3)

    extraClearRects.push({
      wallKey: 'N',
      u0: -1.08,
      u1: 1.08,
      y0: spec.y0 - 0.08,
      y1: spec.y1 + 0.08,
    })
  }

  const plaquesGeo = buildBufferGeoFromArrays(
    {
      positions: plaquePositions,
      normals: plaqueNormals,
      colors: plaqueUvs.length > 0 ? plaqueColors : [],
      uvs: plaqueUvs,
      indices: plaqueIndices,
    },
    3
  )
  return { plaquesGeo, landingCount: specs.length }
}

// ---------------------------------------------------------------------------
// 0B. SHAFT SERVICE / BULKHEAD PRACTICAL LIGHTING
// ---------------------------------------------------------------------------
function appendShaftServiceLights({
  kind,
  group,
  steelBoxes,
  detailBoxes,
  extraClearRects,
  fadeStartY,
  fadeEndY,
  materialsOut,
}) {
  const isStart = kind === 'start'
  const specs = isStart
    ? [
        {
          id: 'start-lamp-lower',
          wallKey: 'W',
          u: -0.82,
          y: 4.85,
          state: 'dim_steady',
          priority: 0,
          colorHex: 0xffad5c,
          emissiveHex: 0xf59e42,
          lensHex: 0xffe0b2,
          baseIntensity: 0.68,
          baseEmissive: 1.05,
          distance: 7.5,
        },
        {
          id: 'start-lamp-mid-low',
          wallKey: 'S',
          u: -0.92,
          y: 8.25,
          state: 'flickering',
          priority: 2,
          colorHex: 0xff9b44,
          emissiveHex: 0xe67e22,
          lensHex: 0xffd2a0,
          baseIntensity: 0.62,
          baseEmissive: 0.96,
          distance: 8.0,
          flickerPhase: 1.7,
        },
        {
          id: 'start-lamp-dead-mid',
          wallKey: 'W',
          u: 0.84,
          y: 10.65,
          state: 'dead',
          priority: 9,
          colorHex: 0x000000,
          emissiveHex: 0x1b120c,
          lensHex: 0x2a2420,
          baseIntensity: 0,
          baseEmissive: 0.04,
          distance: 0,
        },
        {
          id: 'start-lamp-upper-hoist',
          wallKey: 'E',
          u: 0.46,
          y: 14.15,
          state: 'dim_steady',
          priority: 1,
          colorHex: 0xf29f4b,
          emissiveHex: 0xd97724,
          lensHex: 0xf6cf9c,
          baseIntensity: 0.56,
          baseEmissive: 0.92,
          distance: 8.8,
        },
        {
          id: 'start-lamp-dead-crown',
          wallKey: 'W',
          u: -0.82,
          y: 17.55,
          state: 'dead',
          priority: 9,
          colorHex: 0x000000,
          emissiveHex: 0x18100b,
          lensHex: 0x26211d,
          baseIntensity: 0,
          baseEmissive: 0.03,
          distance: 0,
        },
      ]
    : [
        {
          id: 'exit-lamp-lower',
          wallKey: 'S',
          u: -0.92,
          y: 4.95,
          state: 'steady',
          priority: 0,
          colorHex: 0xa5cbf7,
          emissiveHex: 0x89bbf5,
          lensHex: 0xdbeafe,
          baseIntensity: 0.88,
          baseEmissive: 1.15,
          distance: 8.2,
        },
        {
          id: 'exit-lamp-mid-low',
          wallKey: 'E',
          u: 0.44,
          y: 7.65,
          state: 'steady',
          priority: 2,
          colorHex: 0x9ec5f2,
          emissiveHex: 0x82b4f0,
          lensHex: 0xd6e8ff,
          baseIntensity: 0.8,
          baseEmissive: 1.08,
          distance: 8.5,
        },
        {
          id: 'exit-lamp-mid-high',
          wallKey: 'S',
          u: -0.92,
          y: 10.95,
          state: 'steady',
          priority: 2,
          colorHex: 0x9ac0ed,
          emissiveHex: 0x7eb0ec,
          lensHex: 0xd1e5ff,
          baseIntensity: 0.76,
          baseEmissive: 1.02,
          distance: 8.5,
        },
        {
          id: 'exit-lamp-upper-machine',
          wallKey: 'W',
          u: -0.8,
          y: 17.35,
          state: 'steady',
          priority: 1,
          colorHex: 0xaed2fc,
          emissiveHex: 0x96c4fa,
          lensHex: 0xe2efff,
          baseIntensity: 0.96,
          baseEmissive: 1.2,
          distance: 9.8,
        },
      ]

  const wallDepth = 1.54
  const mapWallBox = (wallKey, uCenter, yCenter, depthInward, depthThick, spanU, spanY) => {
    const d = wallDepth - (depthInward + depthThick * 0.5)
    if (wallKey === 'N') {
      return { cx: uCenter, cy: yCenter, cz: -d, sx: spanU, sy: spanY, sz: depthThick, cullFaces: FACE_NEG_Z }
    }
    if (wallKey === 'S') {
      return { cx: -uCenter, cy: yCenter, cz: d, sx: spanU, sy: spanY, sz: depthThick, cullFaces: FACE_POS_Z }
    }
    if (wallKey === 'W') {
      return { cx: -d, cy: yCenter, cz: -uCenter, sx: depthThick, sy: spanY, sz: spanU, cullFaces: FACE_NEG_X }
    }
    return { cx: d, cy: yCenter, cz: uCenter, sx: depthThick, sy: spanY, sz: spanU, cullFaces: FACE_POS_X }
  }

  const mapWallPoint = (wallKey, uCenter, yCenter, depthInward) => {
    const d = wallDepth - depthInward
    if (wallKey === 'N') return [uCenter, yCenter, -d]
    if (wallKey === 'S') return [-uCenter, yCenter, d]
    if (wallKey === 'W') return [-d, yCenter, -uCenter]
    return [d, yCenter, uCenter]
  }

  let deadLensMat = null
  const practicalFixtures = []

  for (let i = 0; i < specs.length; i += 1) {
    const spec = specs[i]
    const s = computeShaftVertexAoScale(spec.y, fadeStartY, fadeEndY, 0.05)
    const housingTint = isStart ? [0.76 * s, 0.68 * s, 0.62 * s] : [0.84 * s, 0.88 * s, 0.94 * s]
    const trimTint = isStart ? [0.68 * s, 0.62 * s, 0.58 * s] : [0.76 * s, 0.8 * s, 0.86 * s]
    const tiltZ = spec.state === 'dead' && isStart && (spec.wallKey === 'N' || spec.wallKey === 'S') ? 0.06 : 0
    const tiltX = spec.state === 'dead' && isStart && (spec.wallKey === 'W' || spec.wallKey === 'E') ? -0.05 : 0

    // Flush wall mounting backplate (depth 0..18mm)
    detailBoxes.push({
      ...mapWallBox(spec.wallKey, spec.u, spec.y, 0.0, 0.018, 0.24, 0.36),
      rx: tiltX,
      rz: tiltZ,
      r: trimTint[0],
      g: trimTint[1],
      b: trimTint[2],
    })

    // Die-cast bulkhead shroud body + top protective visor hood (total max inward depth <= 0.095m -> |coord| >= 1.445m)
    steelBoxes.push(
      {
        ...mapWallBox(spec.wallKey, spec.u, spec.y, 0.018, 0.038, 0.19, 0.3),
        rx: tiltX,
        rz: tiltZ,
        r: housingTint[0],
        g: housingTint[1],
        b: housingTint[2],
      },
      {
        ...mapWallBox(spec.wallKey, spec.u, spec.y + 0.145, 0.018, 0.072, 0.21, 0.03),
        rx: tiltX,
        rz: tiltZ,
        r: trimTint[0],
        g: trimTint[1],
        b: trimTint[2],
      }
    )

    // Protective wire-guard cage ribs over diffuser face (depth 0.068..0.088m)
    for (const du of [-0.055, 0.055]) {
      detailBoxes.push({
        ...mapWallBox(spec.wallKey, spec.u + du, spec.y, 0.068, 0.014, 0.012, 0.25),
        r: trimTint[0],
        g: trimTint[1],
        b: trimTint[2],
      })
    }
    for (const dy of [-0.065, 0.065]) {
      detailBoxes.push({
        ...mapWallBox(spec.wallKey, spec.u, spec.y + dy, 0.068, 0.014, 0.16, 0.012),
        r: trimTint[0],
        g: trimTint[1],
        b: trimTint[2],
      })
    }

    // Translucent/emissive bulkhead lens glass sitting cleanly inside the cage (depth 0.044..0.068m)
    const lensBox = mapWallBox(spec.wallKey, spec.u, spec.y, 0.044, 0.024, 0.125, 0.21)
    const lensGeo = new THREE.BoxGeometry(lensBox.sx, lensBox.sy, lensBox.sz)
    let lensMat
    if (spec.state === 'dead') {
      if (!deadLensMat) {
        deadLensMat = new THREE.MeshStandardMaterial({
          color: spec.lensHex,
          emissive: spec.emissiveHex,
          emissiveIntensity: spec.baseEmissive,
          roughness: 0.78,
          metalness: 0.12,
        })
        materialsOut.push(deadLensMat)
      }
      lensMat = deadLensMat
    } else {
      lensMat = new THREE.MeshStandardMaterial({
        color: spec.lensHex,
        emissive: spec.emissiveHex,
        emissiveIntensity: spec.baseEmissive,
        roughness: 0.35,
        metalness: 0.08,
      })
      materialsOut.push(lensMat)
    }

    const lensMesh = new THREE.Mesh(lensGeo, lensMat)
    lensMesh.name = `${spec.id}-lens`
    lensMesh.position.set(lensBox.cx, lensBox.cy, lensBox.cz)
    if (tiltX !== 0) lensMesh.rotation.x = tiltX
    if (tiltZ !== 0) lensMesh.rotation.z = tiltZ
    lensMesh.castShadow = false
    lensMesh.receiveShadow = false
    group.add(lensMesh)

    let pointLight = null
    if (spec.state !== 'dead' && spec.baseIntensity > 0) {
      const [lx, ly, lz] = mapWallPoint(spec.wallKey, spec.u, spec.y, 0.16)
      pointLight = new THREE.PointLight(spec.colorHex, spec.baseIntensity, spec.distance, 2)
      pointLight.name = `${spec.id}-point-light`
      pointLight.position.set(lx, ly, lz)
      pointLight.castShadow = false
      group.add(pointLight)
    }

    practicalFixtures.push({
      id: spec.id,
      wallKey: spec.wallKey,
      u: spec.u,
      y: spec.y,
      state: spec.state,
      priority: spec.priority,
      baseIntensity: spec.baseIntensity,
      baseEmissive: spec.baseEmissive,
      flickerPhase: spec.flickerPhase || i * 1.37,
      pointLight,
      lensMat,
    })

    extraClearRects.push({
      wallKey: spec.wallKey,
      u0: spec.u - 0.18,
      u1: spec.u + 0.18,
      y0: spec.y - 0.24,
      y1: spec.y + 0.24,
    })
  }

  return practicalFixtures
}

// ---------------------------------------------------------------------------
// 1. DAMAGED STARTING ELEVATOR SHAFT
// ---------------------------------------------------------------------------
function buildStartElevatorShaft(cutout, surfaceSet, galvanizedSet, options = {}) {
  const cfg = ELEVATOR_SHAFT_CONFIG
  const topY = cfg.startShaftTopY
  const fadeStartY = cfg.depthFadeStartY
  const fadeEndY = cfg.depthFadeEndStartY
  const rng = createRng(`start-shaft-${cutout.row}-${cutout.col}-${options.worldSeed ?? 0}`)
  const hasPortal = isElevatorPortalEnabled(options.maze, 'start')
  const qualityRank = normalizeQualityRank(options.qualityPreset)
  const wireRopeSet = getWireRopeTextureSet()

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
  const railBoxes = []
  const crownBoxes = []
  const tubeParts = []
  const sheaveParts = []
  const rungParts = []
  const rebarParts = []
  const extraMaterials = []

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
  const startLocalSides = cutout.localSides || { front: true, rear: false, left: false, right: false }
  const startClearRects = []
  const startDetailBoxes = ironBoxes

  appendGuideRail({
    boxes: steelBoxes,
    railBoxes,
    detailBoxes: startDetailBoxes,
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
    tintRail: [0.9, 0.84, 0.78],
    tintBracket: [0.78, 0.64, 0.56],
    tintWear: [0.46, 0.36, 0.3],
    rng,
    bracketPositionsOut: railBracketYsLeft,
  })
  appendGuideRail({
    boxes: steelBoxes,
    railBoxes,
    detailBoxes: startDetailBoxes,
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
    tintRail: [0.9, 0.84, 0.78],
    tintBracket: [0.78, 0.64, 0.56],
    tintWear: [0.46, 0.36, 0.3],
    rng,
    bracketPositionsOut: railBracketYsRight,
  })

  // Rear counterweight guide rails & detailed jammed/tilted counterweight assembly mid-shaft (y = 8.45m)
  for (const wx of [-0.4, 0.4]) {
    const cwRailAo = computeShaftVertexAoScale(12.5, fadeStartY, fadeEndY, 0.06)
    railBoxes.push({
      cx: wx,
      cy: 12.6,
      cz: 1.46,
      sx: 0.055,
      sy: 17.6,
      sz: 0.055,
      r: 0.88 * cwRailAo,
      g: 0.82 * cwRailAo,
      b: 0.76 * cwRailAo,
      cullFaces: FACE_TOP | FACE_BOT,
    })
  }
  const cwY = 8.45
  const cwShade = computeShaftVertexAoScale(cwY, fadeStartY, fadeEndY, 0.06)
  const cwTilt = 0.095
  const cosCw = Math.cos(cwTilt)
  const sinCw = Math.sin(cwTilt)
  const pushStartCwBox = (lx, ly, lz, sx, sy, sz, rgb, target = ironBoxes) => {
    target.push({
      cx: 0.02 + lx * cosCw - ly * sinCw,
      cy: cwY + lx * sinCw + ly * cosCw,
      cz: 1.38 + lz,
      sx,
      sy,
      sz,
      rz: cwTilt,
      r: rgb[0] * cwShade,
      g: rgb[1] * cwShade,
      b: rgb[2] * cwShade,
    })
  }
  // Outer counterweight frame stiles & bolsters
  for (const sx of [-0.33, 0.33]) {
    pushStartCwBox(sx, 0, 0, 0.055, 1.48, 0.14, [0.8, 0.66, 0.58], steelBoxes)
    for (const gy of [-0.68, 0.68]) {
      pushStartCwBox(sx * 1.12, gy, 0.05, 0.08, 0.12, 0.1, [0.74, 0.6, 0.52], ironBoxes)
    }
  }
  for (const by of [-0.74, 0.74]) {
    pushStartCwBox(0, by, 0, 0.74, 0.09, 0.16, [0.82, 0.68, 0.6], steelBoxes)
  }
  // Stacked counterweight plates (slight rattle gap) + vertical tie rods + top thimble hitches
  for (let p = -2; p <= 2; p += 1) {
    pushStartCwBox((p % 2 === 0 ? 0.015 : -0.012), p * 0.24, 0, 0.58, 0.16, 0.13, [0.68, 0.6, 0.56], ironBoxes)
  }
  for (const tx of [-0.18, 0.18]) {
    pushStartCwBox(tx, 0, -0.065, 0.024, 1.46, 0.024, [0.76, 0.64, 0.58], ironBoxes)
  }
  for (const hx of [-0.34, 0.34]) {
    pushStartCwBox(hx * 0.85, 0.84, 0, 0.065, 0.1, 0.08, [0.82, 0.72, 0.64], ironBoxes)
  }

  // Perimeter rusted I-beams at staggered tiers + buckled diagonal cross-bracing
  const beamHeights = [5.5, 8.9, 12.4, 15.9, 19.3]
  for (let i = 0; i < beamHeights.length; i += 1) {
    const by = beamHeights[i]
    const s = computeShaftVertexAoScale(by, fadeStartY, fadeEndY, 0.05)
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
    const s = computeShaftVertexAoScale((y0 + y1) * 0.5, fadeStartY, fadeEndY, 0.06)
    pushSpanBeamBox(steelBoxes, [x0, y0, z0], [x1, y1, z1], 0.08, 0.08, [0.8 * s, 0.67 * s, 0.6 * s])
  }

  // E. Aligned Overhead Pulley Sheaves, Twin Bedplate Frame, Severed Conduit & Broken Cables
  //    Upper grooved sheaves at (±0.34, 14.90, +0.16), r=0.34 -> front groove tangent EXACT at z=-0.18
  //    matching `createBrokenStartElevator` `tensionCables` (±0.34, z=-0.18, headAnchorY=14.90)!
  const pulleyMidY = 13.34
  const pmAo = computeShaftVertexAoScale(pulleyMidY, fadeStartY, fadeEndY, 0.05)
  ironBoxes.push(
    { cx: 0.34, cy: pulleyMidY + 0.14, cz: 0.86, sx: 0.56, sy: 0.18, sz: 0.36, rz: 0.12, r: 0.84 * pmAo, g: 0.78 * pmAo, b: 0.74 * pmAo }
  )
  appendGroovedShaftSheave(sheaveParts, {
    cx: 0.34,
    cy: pulleyMidY,
    cz: 0.78,
    radius: 0.28,
    width: 0.11,
    tiltZ: 0.12,
    fadeStartY,
    fadeEndY,
    rgb: [0.88, 0.8, 0.74],
    segments: 14,
  })

  const upperHoistY = 14.9
  const uhAo = computeShaftVertexAoScale(upperHoistY, fadeStartY, fadeEndY, 0.05)
  // Twin headframe bedplate channels flanking the sheave rope slots (zero cable piercing!)
  for (const bz of [0.02, 0.3]) {
    ironBoxes.push({
      cx: 0,
      cy: upperHoistY + 0.32,
      cz: bz,
      sx: 2.94,
      sy: 0.22,
      sz: 0.14,
      r: 0.82 * uhAo,
      g: 0.78 * uhAo,
      b: 0.76 * uhAo,
    })
  }
  for (const px of [-0.46, -0.22, 0.22, 0.46]) {
    ironBoxes.push({
      cx: px,
      cy: upperHoistY + 0.08,
      cz: 0.16,
      sx: 0.08,
      sy: 0.28,
      sz: 0.42,
      r: 0.78 * uhAo,
      g: 0.75 * uhAo,
      b: 0.74 * uhAo,
    })
  }
  ironBoxes.push({
    cx: -0.78,
    cy: upperHoistY + 0.56,
    cz: 0.16,
    sx: 0.62,
    sy: 0.36,
    sz: 0.48,
    r: 0.76 * uhAo,
    g: 0.74 * uhAo,
    b: 0.76 * uhAo,
  })

  for (const sx of [-0.34, 0.34]) {
    appendGroovedShaftSheave(sheaveParts, {
      cx: sx,
      cy: upperHoistY,
      cz: 0.16,
      radius: 0.34,
      width: 0.12,
      fadeStartY,
      fadeEndY,
      rgb: [0.86, 0.82, 0.8],
      segments: 16,
    })
    appendSheaveRopeWrap(tubeParts, {
      cx: sx,
      cy: upperHoistY,
      cz: 0.16,
      grooveRadius: 0.326,
      ropeRadius: 0.017,
      thetaStart: 0,
      thetaLength: Math.PI,
      fadeStartY,
      fadeEndY,
      rgb: [0.9, 0.9, 0.92],
    })
  }

  ironBoxes.push(
    { cx: -1.48, cy: 4.85, cz: -0.92, sx: 0.12, sy: 0.34, sz: 0.26, rz: -0.06, r: 0.85, g: 0.76, b: 0.7 },
    { cx: 1.48, cy: 7.15, cz: 0.88, sx: 0.12, sy: 0.36, sz: 0.28, rz: 0.08, r: 0.76, g: 0.72, b: 0.68 }
  )

  // Broken cables routed cleanly over upperSheave rear tangents (+0.50) & lower deflector (0.34, 13.34, 0.78 -> rear 1.06), stopping strictly >= 11.7m above max cab
  const brokenCablePaths = [
    [[0.34, 14.9, 0.5], [0.34, 13.85, 0.5], [0.34, 13.34, 0.51], [0.38, 12.6, 0.44], [0.42, 11.85, 0.52]],
    [[-0.34, 14.9, 0.5], [-0.38, 13.85, 0.48], [-0.46, 12.5, 0.56]],
    [[1.46, 11.4, 0.68], [1.41, 8.2, 0.82], [1.39, 4.35, 0.74]],
    [[0.4, 18.6, 0.16], [0.54, 15.2, 0.26], [0.44, 11.8, 0.22]],
    [[-0.24, 16.2, 1.42], [-0.14, 11.4, 1.4], [-0.3, 5.45, 1.39]],
    [[-1.44, 4.85, -0.92], [-1.4, 4.32, -0.84], [-1.41, 3.85, -0.72]],
  ]
  for (let i = 0; i < brokenCablePaths.length; i += 1) {
    const pts = brokenCablePaths[i].map((p) => new THREE.Vector3(p[0], p[1], p[2]))
    const curve = new THREE.CatmullRomCurve3(pts)
    const radius = i < 4 ? 0.02 : 0.016
    const geo = scaleGeometryUVs(
      new THREE.TubeGeometry(curve, i < 4 ? 14 : 10, radius, 6, false),
      Math.max(4, Math.round(curve.getLength() * 5)),
      2
    )
    tubeParts.push(applyVerticalVertexColorAttenuation(geo, fadeStartY, fadeEndY, [0.92, 0.92, 0.94]))
  }

  // E2. Governor Rope & Tensioner System + Limit-Switch / Service Systems + Blind Hoistway Landings
  appendGovernorAndTensionerSystem({
    kind: 'start',
    localSides: startLocalSides,
    steelBoxes,
    detailBoxes: ironBoxes,
    cableParts: tubeParts,
    sheaveParts,
    topSheaveY: upperHoistY - 0.08,
    fadeStartY,
    fadeEndY,
    rng,
    extraClearRects: startClearRects,
  })
  appendLimitSwitchAndServiceSystems({
    kind: 'start',
    localSides: startLocalSides,
    topY,
    steelBoxes,
    detailBoxes: ironBoxes,
    cableParts: tubeParts,
    rungParts,
    beamHeights,
    fadeStartY,
    fadeEndY,
    extraClearRects: startClearRects,
  })
  const startLandings = appendBlindHoistwayLandings({
    kind: 'start',
    steelBoxes,
    detailBoxes: ironBoxes,
    fadeStartY,
    fadeEndY,
    rng,
    extraClearRects: startClearRects,
  })

  // E3. Shaft-Specific Practical Bulkhead Lighting Fixtures (before weathering so clear zones stay clean)
  const practicalFixtures = appendShaftServiceLights({
    kind: 'start',
    group,
    steelBoxes,
    detailBoxes: ironBoxes,
    extraClearRects: startClearRects,
    fadeStartY,
    fadeEndY,
    materialsOut: extraMaterials,
  })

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
    extraClearRects: startClearRects,
  })

  // Materials — differentiated aged concrete, oxidized steel, cast iron, machined rails, sheaves, rebar, stranded wire ropes
  const startShaderOpts = {
    fadeStartY,
    fadeEndY,
    minVis: 0.014,
    baseBrightness: 0.88,
    curvePower: 1.08,
  }
  const concreteMat = applyShaftDepthDarknessShader(
    new THREE.MeshStandardMaterial({
      color: ELEVATOR_SHAFT_PALETTE.startConcrete,
      map: surfaceSet.wall.map,
      roughnessMap: surfaceSet.wall.roughnessMap,
      bumpMap: surfaceSet.wall.bumpMap,
      bumpScale: 0.052,
      roughness: 0.96,
      metalness: 0.02,
      envMapIntensity: 0.18,
      vertexColors: true,
    }),
    startShaderOpts
  )

  const spallMat = applyShaftDepthDarknessShader(
    new THREE.MeshStandardMaterial({
      color: 0x181717,
      map: surfaceSet.wall.map,
      roughnessMap: surfaceSet.wall.roughnessMap,
      bumpMap: surfaceSet.wall.bumpMap,
      bumpScale: 0.06,
      roughness: 0.98,
      metalness: 0.01,
      envMapIntensity: 0.12,
      vertexColors: true,
    }),
    startShaderOpts
  )

  const crackMat = applyShaftDepthDarknessShader(
    new THREE.MeshStandardMaterial({
      color: 0x18191c,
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
      roughness: 0.92,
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
      bumpScale: 0.038,
      roughness: 0.88,
      metalness: 0.34,
      envMapIntensity: 0.22,
      vertexColors: true,
    }),
    startShaderOpts
  )

  const darkIronMat = applyShaftDepthDarknessShader(
    new THREE.MeshStandardMaterial({
      color: ELEVATOR_SHAFT_PALETTE.startDarkIron,
      map: galvanizedSet.map,
      roughnessMap: galvanizedSet.roughnessMap,
      roughness: 0.8,
      metalness: 0.5,
      envMapIntensity: 0.24,
      vertexColors: true,
    }),
    startShaderOpts
  )

  const railMat = applyShaftDepthDarknessShader(
    new THREE.MeshStandardMaterial({
      color: ELEVATOR_SHAFT_PALETTE.startRail,
      map: galvanizedSet.map,
      roughnessMap: galvanizedSet.roughnessMap,
      bumpMap: galvanizedSet.bumpMap,
      bumpScale: 0.022,
      roughness: 0.58,
      metalness: 0.68,
      envMapIntensity: 0.36,
      vertexColors: true,
    }),
    startShaderOpts
  )

  const sheaveMat = applyShaftDepthDarknessShader(
    new THREE.MeshStandardMaterial({
      color: ELEVATOR_SHAFT_PALETTE.startSheave,
      map: galvanizedSet.map,
      roughnessMap: galvanizedSet.roughnessMap,
      bumpMap: galvanizedSet.bumpMap,
      bumpScale: 0.026,
      roughness: 0.66,
      metalness: 0.62,
      envMapIntensity: 0.32,
      vertexColors: true,
    }),
    startShaderOpts
  )

  const rebarMat = applyShaftDepthDarknessShader(
    new THREE.MeshStandardMaterial({
      color: ELEVATOR_SHAFT_PALETTE.startRebar,
      roughnessMap: galvanizedSet.roughnessMap,
      bumpMap: galvanizedSet.bumpMap,
      bumpScale: 0.032,
      roughness: 0.9,
      metalness: 0.4,
      envMapIntensity: 0.18,
      vertexColors: true,
    }),
    startShaderOpts
  )

  const cableMat = applyShaftDepthDarknessShader(
    new THREE.MeshStandardMaterial({
      color: ELEVATOR_SHAFT_PALETTE.startCable,
      map: wireRopeSet.map,
      roughnessMap: wireRopeSet.roughnessMap,
      bumpMap: wireRopeSet.bumpMap,
      bumpScale: 0.042,
      roughness: 0.62,
      metalness: 0.58,
      envMapIntensity: 0.28,
      vertexColors: true,
    }),
    startShaderOpts
  )

  const plaqueMat = applyShaftDepthDarknessShader(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: getShaftPlaqueAtlasTexture('start'),
      roughness: 0.82,
      metalness: 0.28,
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
    'start-shaft-guide-rails',
    buildMergedBoxesWithCulling(railBoxes, { tileUnits: 2.0, worldTileUVs: false, storeBoxBounds: false }),
    railMat,
    { textureKind: 'galvanized' }
  )
  addMeshLayer(
    'start-shaft-damaged-mechanism',
    buildMergedBoxesWithCulling(ironBoxes, { tileUnits: 1.8, worldTileUVs: false, storeBoxBounds: false }),
    darkIronMat,
    { textureKind: 'galvanized' }
  )

  addMeshLayer('start-shaft-sheaves', mergePreparedGeometries(sheaveParts), sheaveMat, {
    textureKind: 'galvanized',
  })
  addMeshLayer('start-shaft-ladder-rungs', mergePreparedGeometries(rungParts), rustedSteelMat, {
    textureKind: 'galvanized',
  })

  const rebarGeo = mergePreparedGeometries(rebarParts)
  addMeshLayer('start-shaft-exposed-rebar', rebarGeo, rebarMat)

  addMeshLayer('start-shaft-broken-cables', mergePreparedGeometries(tubeParts), cableMat)

  addMeshLayer('start-shaft-landing-plaques', startLandings.plaquesGeo, plaqueMat)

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
    blindLandingCount: startLandings.landingCount,
    rebarCount: rebarParts.length,
    spallCount: weathering.spallCount,
    pourJointCount: weathering.pourJointCount,
    practicalFixtures,
    fadeStartY,
    fadeEndY,
    materials: [
      concreteMat,
      spallMat,
      crackMat,
      stainMat,
      rustedSteelMat,
      darkIronMat,
      railMat,
      sheaveMat,
      rebarMat,
      cableMat,
      plaqueMat,
      crownMat,
      ...extraMaterials,
    ],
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
  const wireRopeSet = getWireRopeTextureSet()

  const group = new THREE.Group()
  group.name = 'maze-exit-elevator-shaft'
  group.position.set(cutout.cx, 0, cutout.cz)
  group.rotation.y = cutout.yaw

  const concreteBoxes = []
  const spallCoreBoxes = []
  const concreteEdgeBoxes = []
  const steelBoxes = []
  const darkTrimBoxes = []
  const railBoxes = []
  const conduitBoxes = []
  const crownBoxes = []
  const cableParts = []
  const sheaveParts = []
  const conduitPipeParts = []
  const cwDynamicBoxes = []
  const extraMaterials = []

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
        const s = computeShaftVertexAoScale(cy, fadeStartY, fadeEndY, 0.06)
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
  const exitLocalSides = cutout.localSides || { front: true, rear: false, left: false, right: false }
  const exitClearRects = []

  appendGuideRail({
    boxes: steelBoxes,
    railBoxes,
    detailBoxes: darkTrimBoxes,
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
    tintWear: [0.42, 0.46, 0.52],
    rng,
    bracketPositionsOut: railBracketYsLeft,
  })
  appendGuideRail({
    boxes: steelBoxes,
    railBoxes,
    detailBoxes: darkTrimBoxes,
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
    tintWear: [0.42, 0.46, 0.52],
    rng,
    bracketPositionsOut: railBracketYsRight,
  })

  // Counterweight rails at x = ±0.40 (strictly clear of ±0.34 hoist ropes and ±0.44 X-braces)
  for (const wx of [-0.4, 0.4]) {
    for (let y0 = 3.55; y0 < topY - 0.8; y0 += 2.6) {
      const y1 = Math.min(topY - 0.8, y0 + 2.6)
      const sy = y1 - y0
      const cy = (y0 + y1) * 0.5
      const s = computeShaftVertexAoScale(cy, fadeStartY, fadeEndY, 0.06)
      railBoxes.push({
        cx: wx,
        cy,
        cz: 1.45,
        sx: 0.052,
        sy,
        sz: 0.055,
        r: 0.94 * s,
        g: 0.96 * s,
        b: 0.98 * s,
        cullFaces: FACE_TOP | FACE_BOT,
      })
    }
  }

  // Refined dynamic extraction counterweight assembly (channel frame, guide shoes, stacked plates, tie rods & hitches)
  const cwBaseY = 14.8
  for (const sx of [-0.34, 0.34]) {
    cwDynamicBoxes.push(
      { cx: sx, cy: 0, cz: 1.37, sx: 0.055, sy: 1.54, sz: 0.14, r: 0.92, g: 0.94, b: 0.96 },
      { cx: sx * 1.15, cy: 0.74, cz: 1.41, sx: 0.08, sy: 0.13, sz: 0.11, r: 0.95, g: 0.96, b: 0.98 },
      { cx: sx * 1.15, cy: -0.74, cz: 1.41, sx: 0.08, sy: 0.13, sz: 0.11, r: 0.95, g: 0.96, b: 0.98 }
    )
  }
  cwDynamicBoxes.push(
    { cx: 0, cy: 0.78, cz: 1.37, sx: 0.78, sy: 0.1, sz: 0.17, r: 0.96, g: 0.96, b: 0.98 },
    { cx: 0, cy: -0.78, cz: 1.37, sx: 0.78, sy: 0.1, sz: 0.17, r: 0.96, g: 0.96, b: 0.98 }
  )
  // Stacked filler weight sub-plates with separation gaps + tie rods + forged rope hitch sockets (x = ±0.34)
  for (let w = -2; w <= 2; w += 1) {
    cwDynamicBoxes.push({
      cx: 0,
      cy: w * 0.24,
      cz: 1.37,
      sx: 0.58,
      sy: 0.175,
      sz: 0.145,
      r: 0.78 + (w % 2 === 0 ? 0.04 : 0),
      g: 0.8 + (w % 2 === 0 ? 0.04 : 0),
      b: 0.84 + (w % 2 === 0 ? 0.04 : 0),
    })
  }
  for (const tx of [-0.16, 0.16]) {
    cwDynamicBoxes.push({
      cx: tx,
      cy: 0,
      cz: 1.3,
      sx: 0.024,
      sy: 1.56,
      sz: 0.024,
      r: 0.9,
      g: 0.92,
      b: 0.95,
    })
  }
  for (const hx of [-0.34, 0.34]) {
    cwDynamicBoxes.push({
      cx: hx,
      cy: 0.87,
      cz: 1.37,
      sx: 0.11,
      sy: 0.1,
      sz: 0.09,
      r: 0.94,
      g: 0.95,
      b: 0.98,
    })
  }

  // D. Multi-Tier Horizontal Steel Ring Beams & Diagonal Structural Cross-Bracing
  const beamTiers = [5.8, 9.2, 12.6, 16.0, 19.6, 22.8]
  for (let i = 0; i < beamTiers.length; i += 1) {
    const by = beamTiers[i]
    const s = computeShaftVertexAoScale(by, fadeStartY, fadeEndY, 0.05)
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
    const s = computeShaftVertexAoScale((y0 + y1) * 0.5, fadeStartY, fadeEndY, 0.06)
    pushSpanBeamBox(steelBoxes, [x0, y0, z0], [x1, y1, z1], 0.07, 0.07, [0.88 * s, 0.9 * s, 0.95 * s])
  }

  // E. Mathematically Aligned Hoist Sheave Assemblies, Traction Machine Beams & Rigging
  //    Drive sheave center (z=+0.46, y=17.80, r=0.42):
  //      front tangent = +0.04 (EXACT cab tensionCables plane!)
  //      rear tangent  = +0.88 -> drops straight down to Deflector front tangent (+0.88)
  //    Deflector sheave center (z=+1.125, y=16.40, r=0.245):
  //      front tangent = +0.88
  //      rear tangent  = +1.37 (EXACT counterweight hitch plane!)
  const midDefY = 16.4
  const midDefAo = computeShaftVertexAoScale(midDefY, fadeStartY, fadeEndY, 0.05)
  // Twin deflector bedplate girders straddling z=1.125 (zero rope clipping!)
  for (const bz of [0.98, 1.27]) {
    darkTrimBoxes.push({
      cx: 0,
      cy: midDefY + 0.24,
      cz: bz,
      sx: 2.94,
      sy: 0.16,
      sz: 0.11,
      r: 0.9 * midDefAo,
      g: 0.92 * midDefAo,
      b: 0.96 * midDefAo,
    })
  }
  for (const px of [-0.46, -0.22, 0.22, 0.46]) {
    darkTrimBoxes.push({
      cx: px,
      cy: midDefY + 0.08,
      cz: 1.125,
      sx: 0.075,
      sy: 0.22,
      sz: 0.38,
      r: 0.88 * midDefAo,
      g: 0.9 * midDefAo,
      b: 0.94 * midDefAo,
    })
  }
  for (const sx of [-0.34, 0.34]) {
    appendGroovedShaftSheave(sheaveParts, {
      cx: sx,
      cy: midDefY,
      cz: 1.125,
      radius: 0.245,
      width: 0.11,
      fadeStartY,
      fadeEndY,
      rgb: [0.92, 0.94, 0.96],
      segments: 14,
    })
    appendSheaveRopeWrap(cableParts, {
      cx: sx,
      cy: midDefY,
      cz: 1.125,
      grooveRadius: 0.233,
      ropeRadius: 0.015,
      thetaStart: 0,
      thetaLength: Math.PI,
      fadeStartY,
      fadeEndY,
      rgb: [0.92, 0.94, 0.96],
    })
  }

  const headY = 17.8
  const headAo = computeShaftVertexAoScale(headY, fadeStartY, fadeEndY, 0.05)
  // Twin machine bedplate girders flanking z=+0.46 (clear of z=0.04 front cables & z=0.88 rear drop!)
  for (const bz of [0.24, 0.68]) {
    darkTrimBoxes.push({
      cx: 0,
      cy: headY + 0.44,
      cz: bz,
      sx: 2.96,
      sy: 0.24,
      sz: 0.16,
      r: 0.88 * headAo,
      g: 0.9 * headAo,
      b: 0.94 * headAo,
    })
  }
  for (const px of [-0.48, -0.2, 0.2, 0.48]) {
    darkTrimBoxes.push({
      cx: px,
      cy: headY + 0.12,
      cz: 0.46,
      sx: 0.09,
      sy: 0.4,
      sz: 0.56,
      r: 0.86 * headAo,
      g: 0.88 * headAo,
      b: 0.92 * headAo,
    })
  }
  darkTrimBoxes.push({
    cx: -0.92,
    cy: headY + 0.72,
    cz: 0.46,
    sx: 0.68,
    sy: 0.42,
    sz: 0.52,
    r: 0.84 * headAo,
    g: 0.86 * headAo,
    b: 0.92 * headAo,
  })
  for (const sx of [-0.34, 0.34]) {
    appendGroovedShaftSheave(sheaveParts, {
      cx: sx,
      cy: headY,
      cz: 0.46,
      radius: 0.42,
      width: 0.14,
      fadeStartY,
      fadeEndY,
      rgb: [0.92, 0.94, 0.97],
      segments: 18,
    })
    appendSheaveRopeWrap(cableParts, {
      cx: sx,
      cy: headY,
      cz: 0.46,
      grooveRadius: 0.406,
      ropeRadius: 0.017,
      thetaStart: 0,
      thetaLength: Math.PI,
      fadeStartY,
      fadeEndY,
      rgb: [0.92, 0.94, 0.96],
    })
    // Vertical rope span connecting Drive Sheave rear tangent (y=17.80, z=+0.88) down to Deflector front tangent (y=16.40, z=+0.88)
    for (const subOff of [-0.036, 0.036]) {
      const linkLen = headY - midDefY
      const linkRope = scaleGeometryUVs(
        new THREE.CylinderGeometry(0.013, 0.013, linkLen, 6),
        2,
        Math.max(3, Math.round(linkLen * 5))
      )
      linkRope.translate(sx + subOff, midDefY + linkLen * 0.5, 0.88)
      cableParts.push(
        applyVerticalVertexColorAttenuation(linkRope, fadeStartY, fadeEndY, [0.9, 0.92, 0.95])
      )
    }
  }

  const conduitXs = [-1.47, -1.47]
  const conduitZs = [-0.96, -0.78]
  for (let i = 0; i < conduitXs.length; i += 1) {
    const riserLen = 17.2
    const pipe = new THREE.CylinderGeometry(0.028, 0.028, riserLen, 8)
    pipe.translate(conduitXs[i], 3.55 + riserLen * 0.5, conduitZs[i])
    conduitPipeParts.push(
      applyVerticalVertexColorAttenuation(pipe, fadeStartY, fadeEndY, [0.88, 0.92, 0.96])
    )
  }
  for (let cy = 4.4; cy < 19.6; cy += 2.2) {
    const s = computeShaftVertexAoScale(cy, fadeStartY, fadeEndY, 0.05)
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
    const s = computeShaftVertexAoScale(cy, fadeStartY, fadeEndY, 0.06)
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

  // Respect open East/Rear corridor passages on lower traveler drop
  const travelerBotY = exitLocalSides.right && exitLocalSides.rear ? 3.58 : 3.05
  const travelerCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(1.42, 16.5, 0.92),
    new THREE.Vector3(1.4, 10.8, 1.12),
    new THREE.Vector3(1.44, 6.2, 1.28),
    new THREE.Vector3(1.48, travelerBotY, 1.38),
  ])
  const travelerGeo = scaleGeometryUVs(
    new THREE.TubeGeometry(travelerCurve, 18, 0.024, 6, false),
    Math.max(8, Math.round(travelerCurve.getLength() * 5)),
    2
  )
  cableParts.push(applyVerticalVertexColorAttenuation(travelerGeo, fadeStartY, fadeEndY, [0.92, 0.94, 0.96]))

  // E2. Governor Rope & Tensioner System + Limit-Switch / Service Systems + Blind Hoistway Landings
  appendGovernorAndTensionerSystem({
    kind: 'exit',
    localSides: exitLocalSides,
    steelBoxes,
    detailBoxes: darkTrimBoxes,
    cableParts,
    sheaveParts,
    topSheaveY: headY - 0.05,
    fadeStartY,
    fadeEndY,
    rng,
    extraClearRects: exitClearRects,
  })
  appendLimitSwitchAndServiceSystems({
    kind: 'exit',
    localSides: exitLocalSides,
    topY,
    steelBoxes,
    detailBoxes: darkTrimBoxes,
    cableParts,
    rungParts: conduitPipeParts,
    beamHeights: beamTiers,
    fadeStartY,
    fadeEndY,
    extraClearRects: exitClearRects,
  })
  const exitLandings = appendBlindHoistwayLandings({
    kind: 'exit',
    steelBoxes,
    detailBoxes: darkTrimBoxes,
    fadeStartY,
    fadeEndY,
    rng,
    extraClearRects: exitClearRects,
  })

  // E3. Shaft-Specific Practical Bulkhead Lighting Fixtures (before weathering so clear zones stay clean)
  const practicalFixtures = appendShaftServiceLights({
    kind: 'exit',
    group,
    steelBoxes,
    detailBoxes: darkTrimBoxes,
    extraClearRects: exitClearRects,
    fadeStartY,
    fadeEndY,
    materialsOut: extraMaterials,
  })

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
    extraClearRects: exitClearRects,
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
    minVis: 0.016,
    baseBrightness: 1.0,
    curvePower: 0.98,
  }
  const concreteMat = applyShaftDepthDarknessShader(
    new THREE.MeshStandardMaterial({
      color: ELEVATOR_SHAFT_PALETTE.exitConcrete,
      map: surfaceSet.wall.map,
      roughnessMap: surfaceSet.wall.roughnessMap,
      bumpMap: surfaceSet.wall.bumpMap,
      bumpScale: 0.046,
      roughness: 0.94,
      metalness: 0.03,
      envMapIntensity: 0.32,
      vertexColors: true,
    }),
    exitShaderOpts
  )

  const spallMat = applyShaftDepthDarknessShader(
    new THREE.MeshStandardMaterial({
      color: 0x1b2636,
      map: surfaceSet.wall.map,
      roughnessMap: surfaceSet.wall.roughnessMap,
      bumpMap: surfaceSet.wall.bumpMap,
      bumpScale: 0.052,
      roughness: 0.96,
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
      roughness: 0.66,
      metalness: 0.58,
      envMapIntensity: 0.42,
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
      metalness: 0.48,
      envMapIntensity: 0.32,
      vertexColors: true,
    }),
    exitShaderOpts
  )

  const railMat = applyShaftDepthDarknessShader(
    new THREE.MeshStandardMaterial({
      color: ELEVATOR_SHAFT_PALETTE.exitRail,
      map: galvanizedSet.map,
      roughnessMap: galvanizedSet.roughnessMap,
      bumpMap: galvanizedSet.bumpMap,
      bumpScale: 0.018,
      roughness: 0.42,
      metalness: 0.78,
      envMapIntensity: 0.54,
      vertexColors: true,
    }),
    exitShaderOpts
  )

  const sheaveMat = applyShaftDepthDarknessShader(
    new THREE.MeshStandardMaterial({
      color: ELEVATOR_SHAFT_PALETTE.exitSheave,
      map: galvanizedSet.map,
      roughnessMap: galvanizedSet.roughnessMap,
      bumpMap: galvanizedSet.bumpMap,
      bumpScale: 0.022,
      roughness: 0.48,
      metalness: 0.74,
      envMapIntensity: 0.48,
      vertexColors: true,
    }),
    exitShaderOpts
  )

  const conduitMat = applyShaftDepthDarknessShader(
    new THREE.MeshStandardMaterial({
      color: ELEVATOR_SHAFT_PALETTE.exitConduit,
      map: galvanizedSet.map,
      roughnessMap: galvanizedSet.roughnessMap,
      bumpMap: galvanizedSet.bumpMap,
      bumpScale: 0.026,
      roughness: 0.5,
      metalness: 0.7,
      envMapIntensity: 0.44,
      vertexColors: true,
    }),
    exitShaderOpts
  )

  const cableMat = applyShaftDepthDarknessShader(
    new THREE.MeshStandardMaterial({
      color: ELEVATOR_SHAFT_PALETTE.exitCable,
      map: wireRopeSet.map,
      roughnessMap: wireRopeSet.roughnessMap,
      bumpMap: wireRopeSet.bumpMap,
      bumpScale: 0.038,
      roughness: 0.48,
      metalness: 0.72,
      envMapIntensity: 0.44,
      vertexColors: true,
    }),
    exitShaderOpts
  )

  const plaqueMat = applyShaftDepthDarknessShader(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: getShaftPlaqueAtlasTexture('exit'),
      roughness: 0.7,
      metalness: 0.38,
      envMapIntensity: 0.3,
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
    'exit-shaft-guide-rails',
    buildMergedBoxesWithCulling(railBoxes, { tileUnits: 2.0, worldTileUVs: false, storeBoxBounds: false }),
    railMat,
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
  addMeshLayer('exit-shaft-conduit-pipes', mergePreparedGeometries(conduitPipeParts), conduitMat, {
    textureKind: 'galvanized',
  })
  addMeshLayer('exit-shaft-sheaves', mergePreparedGeometries(sheaveParts), sheaveMat, {
    textureKind: 'galvanized',
  })
  addMeshLayer('exit-shaft-hoist-cables', mergePreparedGeometries(cableParts), cableMat)

  addMeshLayer('exit-shaft-landing-plaques', exitLandings.plaquesGeo, plaqueMat)

  const cwMesh = addMeshLayer(
    'exit-shaft-counterweight',
    buildMergedBoxesWithCulling(cwDynamicBoxes, { tileUnits: 1.6, worldTileUVs: false, storeBoxBounds: false }),
    darkTrimMat,
    { textureKind: 'galvanized' }
  )
  if (cwMesh) {
    cwMesh.position.y = cwBaseY
  }

  // Dynamic counterweight suspension ropes spanning cleanly from Deflector rear tangent (y = 16.40, z = 1.37) down to counterweight hitch sockets (cwY + 0.90)
  const cwHitchLocalY = 0.9
  const cwHeadY = midDefY
  const counterweightCables = []
  const unitCwRopeGeo = getSharedUnitCwRopeGeo()
  const initCwHitchY = cwBaseY + cwHitchLocalY
  const initCwSpan = Math.max(0.18, cwHeadY - initCwHitchY)
  for (const hx of [-0.34, 0.34]) {
    for (const subOff of [-0.036, 0.036]) {
      const ropeMesh = new THREE.Mesh(unitCwRopeGeo, cableMat)
      ropeMesh.name = `exit-shaft-cw-rope-${hx < 0 ? 'l' : 'r'}-${subOff < 0 ? 'a' : 'b'}`
      ropeMesh.castShadow = false
      ropeMesh.receiveShadow = true
      ropeMesh.position.set(hx + subOff, initCwHitchY + initCwSpan * 0.5, 1.37)
      ropeMesh.scale.set(1, initCwSpan, 1)
      group.add(ropeMesh)
      counterweightCables.push(ropeMesh)
    }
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
    blindLandingCount: exitLandings.landingCount,
    spallCount: weathering.spallCount,
    pourJointCount: weathering.pourJointCount,
    practicalFixtures,
    fadeStartY,
    fadeEndY,
    beaconMat,
    counterweightMesh: cwMesh,
    counterweightBaseY: cwBaseY,
    counterweightHitchLocalY: cwHitchLocalY,
    counterweightHeadY: cwHeadY,
    counterweightCables,
    unitCwRopeGeo,
    materials: [
      concreteMat,
      spallMat,
      crackMat,
      stainMat,
      steelMat,
      darkTrimMat,
      railMat,
      sheaveMat,
      conduitMat,
      cableMat,
      plaqueMat,
      beaconMat,
      crownMat,
      ...extraMaterials,
    ],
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
 * Updates live shaft practical service lights and emissive lenses cleanly in sync with
 * facility power-outage scale, reduced motion, high-contrast mode, and quality budgets
 * without mutating `light.visible` (preventing Three.js shader recompiles).
 */
export function syncElevatorShaftsLighting(
  shaftsGroup,
  {
    elapsedSec = 0,
    lightScale = 1,
    reducedMotion = false,
    highContrast = false,
    qualityPreset = null,
    isSoftwareGl = false,
  } = {}
) {
  if (!shaftsGroup?.userData?.isElevatorShaftsGroup) return false

  const resolvedQuality = qualityPreset ?? shaftsGroup.userData.qualityPreset ?? 'high'
  const perfCap = resolvedQuality === 'performance' || Boolean(isSoftwareGl)
  const clampedScale = clamp(Number.isFinite(lightScale) ? lightScale : 1, 0, 1.5)
  const contrastMult = highContrast ? 0.72 : 1.0
  const rmActive = Boolean(reducedMotion)
  const t = Number.isFinite(elapsedSec) ? elapsedSec : 0

  for (const shaft of [shaftsGroup.userData.startShaft, shaftsGroup.userData.exitShaft]) {
    const fixtures = shaft?.userData?.practicalFixtures
    if (!Array.isArray(fixtures)) continue

    for (let i = 0; i < fixtures.length; i += 1) {
      const f = fixtures[i]
      if (!f) continue

      if (f.state === 'dead') {
        if (f.lensMat) {
          f.lensMat.emissiveIntensity = f.baseEmissive * clamp(clampedScale, 0.2, 1.0)
        }
        continue
      }

      let stateLevel = 1.0
      if (f.state === 'flickering') {
        if (rmActive) {
          stateLevel = 0.76
        } else {
          // Restrained aged-ballast wave with occasional brief brownout dip (zero strobing)
          const p = f.flickerPhase + t * 5.2
          const wave = 0.78 + 0.16 * Math.sin(p) + 0.08 * Math.sin(p * 2.37)
          const dip = Math.sin(t * 1.45 + f.flickerPhase) < -0.92 ? 0.42 : 1.0
          stateLevel = clamp(wave * dip, 0.28, 1.02)
        }
      }

      const qualityActive = !perfCap || f.priority <= 1 ? 1 : 0
      const lightLevel = stateLevel * clampedScale * contrastMult * qualityActive
      if (f.pointLight) {
        f.pointLight.intensity = f.baseIntensity * lightLevel
      }
      if (f.lensMat) {
        const lensLevel = stateLevel * clamp(clampedScale * contrastMult, 0.03, 1.35)
        f.lensMat.emissiveIntensity = f.baseEmissive * lensLevel
      }
    }
  }

  return true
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
    const cwY = ud.counterweightBaseY + offset
    ud.counterweightMesh.position.y = cwY

    if (Array.isArray(ud.counterweightCables) && ud.counterweightCables.length > 0) {
      const hitchY = cwY + (ud.counterweightHitchLocalY ?? 0.9)
      const headY = ud.counterweightHeadY ?? 16.4
      const span = Math.max(0.18, headY - hitchY)
      for (let i = 0; i < ud.counterweightCables.length; i += 1) {
        const rope = ud.counterweightCables[i]
        if (!rope) continue
        rope.scale.set(1, span, 1)
        rope.position.y = hitchY + span * 0.5
      }
    }
  }

  return true
}
