import * as THREE from 'three'
import { CELL_TYPES } from '../generation/mazeConfig.js'
import { PROP_TYPES } from '../generation/environmentalPropPlacement.js'
import { CELL_SIZE, PLAYER_RADIUS } from '../world/worldCoords.js'
import {
  COLLIDER_KIND_OBB,
  overlapsAnyOtherPropColliderOBB,
  registerDynamicCollider,
  setStaticPropCollidersEnabledByOwner,
  unregisterDynamicCollider,
  updateDynamicCollider,
  validateHazardColliderPlacement,
} from '../world/propCollision.js'
import { resolveBrokenChairTipSequenceData } from './buildEnvironmentalProps.js'

const MAX_ACTIVE_DISTANCE = 18.0
const MAX_ACTIVE_DISTANCE_SQ = MAX_ACTIVE_DISTANCE * MAX_ACTIVE_DISTANCE
const MAX_PARTICLES = 24
const PILASTER_PLINTH_HALF_EXTENT = 0.54 // 0.5m wall half + 0.04m plinth bevel

// Pre-allocated scratch math objects (zero per-frame heap allocations)
const _scratchVecA = new THREE.Vector3()
const _scratchScale = new THREE.Vector3(1, 1, 1)
const _scratchQuatA = new THREE.Quaternion()
const _scratchIdentityQuat = new THREE.Quaternion()
const _scratchEuler = new THREE.Euler(0, 0, 0, 'XYZ')
const _scratchMatDelta = new THREE.Matrix4()
const _scratchMatLocal = new THREE.Matrix4()
const _scratchMatWorld = new THREE.Matrix4()
const _scratchMatPivotA = new THREE.Matrix4()
const _scratchMatPivotB = new THREE.Matrix4()
const _scratchColor = new THREE.Color()
const _scratchAudioPos = { x: 0, y: 0.45, z: 0 }
const _scratchFinalColliderSpec = {
  id: '',
  ownerId: '',
  propId: '',
  propType: 'chair_overturned',
  category: 'furniture',
  kind: COLLIDER_KIND_OBB,
  row: 0,
  col: 0,
  cx: 0,
  cz: 0,
  halfW: 0.4,
  halfD: 0.21,
  yaw: 0,
  blocksVision: false,
}
const _scratchDynPatch = {
  cx: 0,
  cz: 0,
  halfW: 0.4,
  halfD: 0.21,
  yaw: 0,
  propType: 'chair_overturned',
}

function clamp(value, min, max) {
  return value < min ? min : value > max ? max : value
}

/**
 * Deterministic FNV-1a hash normalized cleanly into `[0, 1)`.
 */
function hashStringToUnitFloat(input) {
  const str = String(input || '')
  let hash = 2166136261
  for (let i = 0; i < str.length; i += 1) {
    hash ^= str.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  return ((hash >>> 0) % 100000) / 100000
}

function resolveAxisTiltsForDeskCorner(damagedCorner) {
  if (damagedCorner === 'FL') return { tx: 0.015, tz: 0.018 }
  if (damagedCorner === 'FR') return { tx: 0.015, tz: -0.018 }
  if (damagedCorner === 'BL') return { tx: -0.014, tz: 0.017 }
  if (damagedCorner === 'BR') return { tx: -0.014, tz: -0.017 }
  return { tx: 0.014, tz: -0.016 }
}

function obbOverlapsCircleXZ(cx, cz, ux, uz, vx, vz, halfW, halfD, px, pz, radius) {
  const dx = px - cx
  const dz = pz - cz
  const lx = dx * ux + dz * uz
  const lz = dx * vx + dz * vz
  const nx = clamp(lx, -halfW, halfW)
  const nz = clamp(lz, -halfD, halfD)
  const ex = lx - nx
  const ez = lz - nz
  return ex * ex + ez * ez < radius * radius
}

function obbOverlapsAABBXZ(cx, cz, ux, uz, vx, vz, halfW, halfD, minX, maxX, minZ, maxZ) {
  const boxCx = (minX + maxX) * 0.5
  const boxCz = (minZ + maxZ) * 0.5
  const boxHw = (maxX - minX) * 0.5
  const boxHd = (maxZ - minZ) * 0.5
  const tx = boxCx - cx
  const tz = boxCz - cz

  // Check world X, world Z, and OBB u/v axes
  const envX = Math.abs(ux) * halfW + Math.abs(vx) * halfD
  if (Math.abs(tx) >= envX + boxHw - 1e-4) return false
  const envZ = Math.abs(uz) * halfW + Math.abs(vz) * halfD
  if (Math.abs(tz) >= envZ + boxHd - 1e-4) return false

  const projDistU = Math.abs(tx * ux + tz * uz)
  const projBoxU = boxHw * Math.abs(ux) + boxHd * Math.abs(uz)
  if (projDistU >= halfW + projBoxU - 1e-4) return false

  const projDistV = Math.abs(tx * vx + tz * vz)
  const projBoxV = boxHw * Math.abs(vx) + boxHd * Math.abs(vz)
  if (projDistV >= halfD + projBoxV - 1e-4) return false

  return true
}

function checkNearbyPilastersOverlap(grid, cx, cz, ux, uz, vx, vz, halfW, halfD) {
  if (!Array.isArray(grid) || grid.length === 0 || !Array.isArray(grid[0])) {
    return false
  }
  const rows = grid.length
  const cols = grid[0].length
  const originX = -(cols * CELL_SIZE) / 2
  const originZ = -(rows * CELL_SIZE) / 2
  const envX = Math.abs(ux) * halfW + Math.abs(vx) * halfD + 0.1
  const envZ = Math.abs(uz) * halfW + Math.abs(vz) * halfD + 0.1

  const minC = clamp(Math.floor((cx - envX - originX) / CELL_SIZE) - 1, 0, cols - 1)
  const maxC = clamp(Math.floor((cx + envX - originX) / CELL_SIZE) + 1, 0, cols - 1)
  const minR = clamp(Math.floor((cz - envZ - originZ) / CELL_SIZE) - 1, 0, rows - 1)
  const maxR = clamp(Math.floor((cz + envZ - originZ) / CELL_SIZE) + 1, 0, rows - 1)

  for (let r = minR; r <= maxR; r += 1) {
    if (r % 2 !== 0) continue
    const rowArr = grid[r]
    if (!rowArr) continue
    const nodeZ = originZ + (r + 0.5) * CELL_SIZE
    for (let c = minC; c <= maxC; c += 1) {
      if (c % 2 !== 0 || rowArr[c] !== CELL_TYPES.WALL) continue
      const nodeX = originX + (c + 0.5) * CELL_SIZE
      if (
        obbOverlapsAABBXZ(
          cx,
          cz,
          ux,
          uz,
          vx,
          vz,
          halfW,
          halfD,
          nodeX - PILASTER_PLINTH_HALF_EXTENT,
          nodeX + PILASTER_PLINTH_HALF_EXTENT,
          nodeZ - PILASTER_PLINTH_HALF_EXTENT,
          nodeZ + PILASTER_PLINTH_HALF_EXTENT
        )
      ) {
        return true
      }
    }
  }
  return false
}

/**
 * Isolated ambient & structural animation controller for `desk_broken` and
 * `chair_broken` environmental props (`chair_overturned` remains strictly static).
 * Operates completely independently of `HazardManager` and `RottenFurnitureController`.
 */
export class EnvironmentalFurnitureController {
  constructor(engine = null) {
    this.engine = engine
    this.isDisposed = false
    this.isPaused = false
    this.reducedMotion = false
    this.particlesEnabled = true

    this._maze = null
    this._desks = []
    this._chairs = []
    this._elapsedSec = 0
    this._allTargets = []
    this._dynamicColliderIds = []

    // Pre-allocated dust & splinter InstancedMesh pool (max 24 active particles total)
    this._particleGeometry = null
    this._particleMaterial = null
    this._particleMesh = null
    this._particleNextSlot = 0
    this._activeParticleCount = 0
    this._particleSlots = Array.from({ length: MAX_PARTICLES }, () => ({
      active: false,
      x: 0,
      y: -10,
      z: 0,
      vx: 0,
      vy: 0,
      vz: 0,
      rx: 0,
      ry: 0,
      rz: 0,
      vrx: 0,
      vry: 0,
      vrz: 0,
      sx: 0.02,
      sy: 0.02,
      sz: 0.02,
      life: 0,
      maxLife: 0.6,
      gravity: 0,
      fadeOut: true,
    }))
  }

  _ensureParticlePoolMounted(scene) {
    if (!scene || this.isDisposed) return
    if (!this._particleGeometry) {
      this._particleGeometry = new THREE.BoxGeometry(1, 1, 1)
    }
    if (!this._particleMaterial) {
      this._particleMaterial = new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.62,
        depthWrite: false,
      })
    }
    if (!this._particleMesh) {
      const mesh = new THREE.InstancedMesh(
        this._particleGeometry,
        this._particleMaterial,
        MAX_PARTICLES
      )
      mesh.name = 'environmental-furniture-particles'
      mesh.castShadow = false
      mesh.receiveShadow = false
      mesh.frustumCulled = false
      _scratchMatDelta.makeScale(0, 0, 0)
      for (let i = 0; i < MAX_PARTICLES; i += 1) {
        mesh.setMatrixAt(i, _scratchMatDelta)
        _scratchColor.setRGB(0.62, 0.56, 0.48)
        mesh.setColorAt(i, _scratchColor)
      }
      mesh.instanceMatrix.needsUpdate = true
      if (mesh.instanceColor) {
        mesh.instanceColor.needsUpdate = true
      }
      mesh.visible = false
      this._particleMesh = mesh
    }
    if (this._particleMesh.parent !== scene) {
      scene.add(this._particleMesh)
    }
  }

  _clearParticles() {
    this._activeParticleCount = 0
    this._particleNextSlot = 0
    for (let i = 0; i < MAX_PARTICLES; i += 1) {
      this._particleSlots[i].active = false
    }
    if (this._particleMesh) {
      _scratchMatDelta.makeScale(0, 0, 0)
      for (let i = 0; i < MAX_PARTICLES; i += 1) {
        this._particleMesh.setMatrixAt(i, _scratchMatDelta)
      }
      this._particleMesh.instanceMatrix.needsUpdate = true
      this._particleMesh.visible = false
    }
  }

  _spawnBurstParticles(wx, wy, wz, count, seedBase, isSplinterHeavy = false) {
    if (!this.particlesEnabled || this.reducedMotion || !this._particleMesh || this.isDisposed) {
      return
    }
    const safeCount = Math.min(8, Math.max(1, count | 0))
    for (let i = 0; i < safeCount; i += 1) {
      const slotIdx = this._particleNextSlot
      this._particleNextSlot = (this._particleNextSlot + 1) % MAX_PARTICLES
      const slot = this._particleSlots[slotIdx]
      const h1 = hashStringToUnitFloat(`${seedBase}:p:${i}:a`)
      const h2 = hashStringToUnitFloat(`${seedBase}:p:${i}:b`)
      const h3 = hashStringToUnitFloat(`${seedBase}:p:${i}:c`)
      const isSplinter = isSplinterHeavy ? i % 2 === 0 : i % 3 === 0

      if (!slot.active) {
        this._activeParticleCount += 1
      }
      slot.active = true
      slot.x = wx + (h1 - 0.5) * 0.28
      slot.y = Math.max(0.03, wy + h2 * 0.14)
      slot.z = wz + (h3 - 0.5) * 0.28
      const angle = h1 * Math.PI * 2
      const speed = isSplinter ? 0.55 + h2 * 0.65 : 0.18 + h2 * 0.28
      slot.vx = Math.cos(angle) * speed
      slot.vy = isSplinter ? 0.85 + h3 * 0.75 : 0.24 + h3 * 0.34
      slot.vz = Math.sin(angle) * speed
      slot.rx = h1 * 3.1
      slot.ry = h2 * 3.1
      slot.rz = h3 * 3.1
      slot.vrx = isSplinter ? (h1 - 0.5) * 8.0 : (h1 - 0.5) * 2.2
      slot.vry = isSplinter ? (h2 - 0.5) * 7.0 : (h2 - 0.5) * 1.8
      slot.vrz = isSplinter ? (h3 - 0.5) * 8.0 : (h3 - 0.5) * 2.2

      if (isSplinter) {
        slot.sx = 0.016 + h1 * 0.014
        slot.sy = 0.008 + h2 * 0.006
        slot.sz = 0.048 + h3 * 0.042
        slot.gravity = 5.4
        slot.maxLife = 0.55 + h2 * 0.28
        _scratchColor.setRGB(0.45 + h1 * 0.14, 0.34 + h2 * 0.1, 0.24 + h3 * 0.08)
      } else {
        const puffSize = 0.032 + h2 * 0.032
        slot.sx = puffSize
        slot.sy = puffSize
        slot.sz = puffSize
        slot.gravity = 0.45
        slot.maxLife = 0.65 + h3 * 0.35
        _scratchColor.setRGB(0.66, 0.62, 0.56)
      }
      slot.life = 0
      slot.fadeOut = true
      this._particleMesh.setColorAt(slotIdx, _scratchColor)
    }

    if (this._particleMesh.instanceColor) {
      this._particleMesh.instanceColor.needsUpdate = true
    }
    this._particleMesh.visible = true
  }

  _updateParticles(delta) {
    if (!this._particleMesh || this._activeParticleCount <= 0) return
    if (!this.particlesEnabled) {
      this._clearParticles()
      return
    }

    let anyDirty = false
    for (let i = 0; i < MAX_PARTICLES; i += 1) {
      const slot = this._particleSlots[i]
      if (!slot.active) continue

      slot.life += delta
      if (slot.life >= slot.maxLife) {
        slot.active = false
        this._activeParticleCount = Math.max(0, this._activeParticleCount - 1)
        _scratchMatDelta.makeScale(0, 0, 0)
        this._particleMesh.setMatrixAt(i, _scratchMatDelta)
        anyDirty = true
        continue
      }

      slot.vy -= slot.gravity * delta
      slot.x += slot.vx * delta
      slot.y += slot.vy * delta
      slot.z += slot.vz * delta
      if (slot.y < 0.012) {
        slot.y = 0.012
        slot.vy = 0
        slot.vx *= 0.6
        slot.vz *= 0.6
        slot.vrx *= 0.4
        slot.vry *= 0.4
        slot.vrz *= 0.4
      }
      slot.rx += slot.vrx * delta
      slot.ry += slot.vry * delta
      slot.rz += slot.vrz * delta

      const progress = slot.life / slot.maxLife
      const fadeScale = progress > 0.6 ? Math.max(0.01, (1 - progress) / 0.4) : 1.0
      _scratchEuler.set(slot.rx, slot.ry, slot.rz, 'XYZ')
      _scratchQuatA.setFromEuler(_scratchEuler)
      _scratchVecA.set(slot.x, slot.y, slot.z)
      _scratchScale.set(slot.sx * fadeScale, slot.sy * fadeScale, slot.sz * fadeScale)
      _scratchMatDelta.compose(_scratchVecA, _scratchQuatA, _scratchScale)
      this._particleMesh.setMatrixAt(i, _scratchMatDelta)
      anyDirty = true
    }

    if (anyDirty) {
      this._particleMesh.instanceMatrix.needsUpdate = true
    }
    if (this._activeParticleCount <= 0) {
      this._particleMesh.visible = false
    }
  }

  /**
   * Indexes all `desk_broken` and `chair_broken` targets from `mazeGroup` with
   * deterministic, non-overlapping behavioral roles (~75–80% desks static, ~82% chairs static).
   */
  setMaze(maze, mazeGroup = null, options = null) {
    this.reset()
    this._maze = maze || null
    if (options && typeof options === 'object') {
      if ('reducedMotion' in options) {
        this.reducedMotion = Boolean(options.reducedMotion)
      }
      if ('particlesEnabled' in options) {
        this.particlesEnabled = options.particlesEnabled !== false
      }
    }

    const scene = this.engine?.scene || null
    if (scene && maze) {
      this._ensureParticlePoolMounted(scene)
    }

    const propsGroup =
      mazeGroup?.userData?.environmentalPropsGroup ||
      mazeGroup?.getObjectByName?.('maze-environmental-props') ||
      null
    const targets = propsGroup?.userData?.furnitureAnimTargets
    if (!maze || !Array.isArray(targets) || targets.length === 0) {
      return { deskCount: 0, animatedDeskCount: 0, chairCount: 0, wobbleChairCount: 0, tipChairCount: 0 }
    }

    this._allTargets = targets
    const seedPrefix = String(maze?.seed ?? 0)

    const deskTargets = []
    const chairTargets = []
    for (let i = 0; i < targets.length; i += 1) {
      const target = targets[i]
      if (!target || !Array.isArray(target.parts) || target.parts.length === 0) continue
      if (target.propType === PROP_TYPES.DESK_BROKEN) {
        deskTargets.push(target)
      } else if (target.propType === PROP_TYPES.CHAIR_BROKEN) {
        chairTargets.push(target)
      }
    }

    // Deterministic Desk Role Allocation (~75-80% static, ~20-25% animated)
    const maxAnimatedDesks =
      deskTargets.length >= 4
        ? Math.min(
            Math.floor(deskTargets.length * 0.25),
            Math.max(1, Math.round(deskTargets.length * 0.22))
          )
        : Math.min(1, deskTargets.length)

    const rankedDesks = deskTargets
      .map((target) => {
        const meta = target.meta || {}
        const drawerState = meta.drawerState || 'closed'
        const layoutMode = meta.layoutMode || 'wall_backed'
        const variant = meta.variant || 'intact_4leg'

        const drawerParts = []
        const upperAssemblyParts = []
        const paperParts = []
        const folderParts = []

        for (let p = 0; p < target.parts.length; p += 1) {
          const part = target.parts[p]
          if (!part.instancedMesh) continue
          if (part.name === 'desk-drawer') {
            drawerParts.push(part)
            upperAssemblyParts.push(part)
          } else if (part.name === 'desk-paper') {
            if (paperParts.length < 2) {
              paperParts.push(part)
            }
            upperAssemblyParts.push(part)
          } else if (part.name === 'desk-folder') {
            if (folderParts.length < 1) {
              folderParts.push(part)
            }
            upperAssemblyParts.push(part)
          } else if (
            part.name === 'desk-top' ||
            part.name === 'desk-nails' ||
            part.name === 'desk-apron' ||
            part.name === 'desk-snapped-stub'
          ) {
            upperAssemblyParts.push(part)
          }
        }

        const canSlideDrawer =
          drawerParts.length > 0 &&
          layoutMode !== 'facing_wall' &&
          (drawerState === 'closed' || drawerState === 'slightly_open' || drawerState === 'half_open')
        const canSettleTop =
          upperAssemblyParts.length > 0 &&
          (variant === 'front_left_broken' ||
            variant === 'front_right_broken' ||
            variant === 'rear_corner_damaged' ||
            variant === 'warped_split_top')
        const canFlutterPaper = paperParts.length > 0 || folderParts.length > 0

        return {
          target,
          meta,
          drawerState,
          drawerParts,
          upperAssemblyParts,
          paperParts,
          folderParts,
          canSlideDrawer,
          canSettleTop,
          canFlutterPaper,
          rankScore: hashStringToUnitFloat(`${seedPrefix}:deskRank:${target.propId}`),
          roleRoll: hashStringToUnitFloat(`${seedPrefix}:deskRole:${target.propId}`),
        }
      })
      .filter((entry) => entry.canSlideDrawer || entry.canSettleTop || entry.canFlutterPaper)
      .sort((a, b) => a.rankScore - b.rankScore)

    const deskBudget = Math.min(maxAnimatedDesks, rankedDesks.length)
    for (let i = 0; i < deskBudget; i += 1) {
      const entry = rankedDesks[i]
      const {
        target,
        meta,
        drawerState,
        drawerParts,
        upperAssemblyParts,
        paperParts,
        folderParts,
        canSlideDrawer,
        canSettleTop,
        canFlutterPaper,
        roleRoll,
      } = entry

      let behavior = null
      if (roleRoll < 0.42 && canSlideDrawer) {
        behavior = 'drawer'
      } else if (roleRoll < 0.68 && canSettleTop) {
        behavior = 'tabletop_settle'
      } else if (canFlutterPaper) {
        behavior = 'paper_flutter'
      } else if (canSlideDrawer) {
        behavior = 'drawer'
      } else if (canSettleTop) {
        behavior = 'tabletop_settle'
      }
      if (!behavior) continue

      const phase = hashStringToUnitFloat(`${seedPrefix}:deskPhase:${target.propId}`) * Math.PI * 2
      const { tx, tz } = resolveAxisTiltsForDeskCorner(meta.damagedCorner)
      const slideRange =
        drawerState === 'closed'
          ? { min: 0.0, max: 0.036 }
          : drawerState === 'slightly_open'
            ? { min: -0.028, max: 0.01 }
            : { min: -0.04, max: 0.0 }

      this._desks.push({
        propId: target.propId,
        target,
        behavior,
        worldX: target.worldPos[0],
        worldZ: target.worldPos[2],
        drawerParts,
        upperAssemblyParts,
        paperParts,
        folderParts,
        phase,
        freqHz: 0.24 + hashStringToUnitFloat(`${seedPrefix}:df:${target.propId}`) * 0.14,
        tiltSign: phase > Math.PI ? 1 : -1,
        slideMin: slideRange.min,
        slideMax: slideRange.max,
        settleTiltX: tx,
        settleTiltZ: tz,
        settled: false,
        settling: false,
        settleProgress: 0,
        settleDelay: 0.15 + (phase / (Math.PI * 2)) * 0.4,
        settleDelayTimer: 0,
        lastAudioAt: -100,
        nextAudioDelay: 1.5 + (phase / (Math.PI * 2)) * 4.0,
        lastDirtyVal: NaN,
      })
    }

    // Deterministic Chair Role Allocation (~82% static, ~12% wobble, ~6% one-time tip-over)
    const maxTotalActiveChairs =
      chairTargets.length >= 6
        ? Math.max(1, Math.round(chairTargets.length * 0.18))
        : Math.min(1, chairTargets.length)
    const maxTipChairs =
      chairTargets.length >= 10
        ? Math.max(1, Math.round(chairTargets.length * 0.06))
        : chairTargets.length > 0
          ? 1
          : 0

    const chairCandidates = []
    for (let i = 0; i < chairTargets.length; i += 1) {
      const target = chairTargets[i]
      const meta = target.meta || {}
      const tipEligible = Boolean(
        meta.tipOver?.eligible === true &&
          meta.tipOver?.targetPose &&
          Array.isArray(meta.tipOver?.finalShapes) &&
          meta.tipOver.finalShapes.length > 0
      )
      const wobbleEligible = Boolean(
        meta.wobbleConfig?.eligible === true &&
          meta.stabilityProfile !== 'stable' &&
          meta.stabilityProfile !== 'stable_collapsed'
      )
      if (!tipEligible && !wobbleEligible) continue

      const bodyParts = []
      for (let p = 0; p < target.parts.length; p += 1) {
        const part = target.parts[p]
        if (!part.instancedMesh) continue
        // Detached debris parts (`chair-broken-leg`, `chair-broken-slat`) stay on floor
        if (
          part.name === 'chair-seat' ||
          part.name === 'chair-backrest' ||
          part.name === 'chair-legs' ||
          part.name === 'chair-nails' ||
          part.name === 'chair-snapped-stub'
        ) {
          bodyParts.push(part)
        }
      }
      if (bodyParts.length === 0) continue

      chairCandidates.push({
        target,
        meta,
        tipEligible,
        wobbleEligible,
        bodyParts,
        tipRank: hashStringToUnitFloat(`${seedPrefix}:chairTipRank:${target.propId}`),
        wobbleRank: hashStringToUnitFloat(`${seedPrefix}:chairWobbleRank:${target.propId}`),
      })
    }

    const assignedChairIds = new Set()
    let tipChairCount = 0
    let wobbleChairCount = 0

    const registerChairEntry = (candidate, behavior) => {
      const { target, meta, bodyParts } = candidate
      const scale = target.scale > 0 ? target.scale : 1
      const yaw = target.rotationYaw || 0
      const phase = hashStringToUnitFloat(`${seedPrefix}:chairPhase:${target.propId}`) * Math.PI * 2
      const initialShape = Array.isArray(meta.shapes) && meta.shapes.length > 0
        ? meta.shapes[0]
        : { kind: 'obb', x: 0, z: 0.02, halfW: 0.215, halfD: 0.23, yaw: 0 }

      let tipSeq = null
      let finalShape = null
      if (behavior === 'tip_over') {
        tipSeq = resolveBrokenChairTipSequenceData(meta, meta.tipOver.targetPose, meta.tipOver.tipAxis)
        finalShape = meta.tipOver.finalShapes[0]
        tipChairCount += 1
      } else {
        wobbleChairCount += 1
      }

      assignedChairIds.add(target.propId)
      this._chairs.push({
        propId: target.propId,
        target,
        meta,
        behavior,
        row: target.row,
        col: target.col,
        worldX: target.worldPos[0],
        worldZ: target.worldPos[2],
        rotationYaw: yaw,
        cosYaw: Math.cos(yaw),
        sinYaw: Math.sin(yaw),
        scale,
        bodyParts,
        phase,
        wobbleAmp: Math.min(0.026, Number(meta.wobbleConfig?.amplitudeRad) || 0.022),
        wobbleFreqHz: clamp(Number(meta.wobbleConfig?.frequencyHz) || 1.9, 1.3, 3.0),
        wobbleAxis: meta.wobbleConfig?.axis || 'diagonal',
        wobbleSilenceBlend: 1,
        wobbleLastAudioAt: -100,
        wobbleNextAudioDelay: 2.0 + (phase / (Math.PI * 2)) * 5.0,
        tipSeq,
        initialShape,
        finalShape,
        tipState: 'idle', // 'idle' | 'tipping' | 'tipped'
        tipProgress: 0,
        tipDurationSec: 0.56,
        tipColliderId: `furniture-tip:${target.propId}`,
        tipParticleFired: false,
        lastVisualZeroed: true,
      })
    }

    const tipCandidates = chairCandidates
      .filter((c) => c.tipEligible)
      .sort((a, b) => a.tipRank - b.tipRank)
    for (let i = 0; i < tipCandidates.length; i += 1) {
      if (tipChairCount >= maxTipChairs || tipChairCount >= maxTotalActiveChairs) break
      registerChairEntry(tipCandidates[i], 'tip_over')
    }

    const maxWobbleChairs = Math.min(
      Math.max(0, maxTotalActiveChairs - tipChairCount),
      chairTargets.length >= 6
        ? Math.max(1, Math.round(chairTargets.length * 0.12))
        : tipChairCount === 0 && chairTargets.length > 0
          ? 1
          : 0
    )
    const wobbleCandidates = chairCandidates
      .filter((c) => c.wobbleEligible && !assignedChairIds.has(c.target.propId))
      .sort((a, b) => a.wobbleRank - b.wobbleRank)
    for (let i = 0; i < wobbleCandidates.length; i += 1) {
      if (wobbleChairCount >= maxWobbleChairs) break
      registerChairEntry(wobbleCandidates[i], 'wobble')
    }

    return {
      deskCount: deskTargets.length,
      animatedDeskCount: this._desks.length,
      chairCount: chairTargets.length,
      wobbleChairCount,
      tipChairCount,
    }
  }

  _applyPartDeltaTransform(target, part, deltaMatrix) {
    if (!part?.instancedMesh) return
    _scratchMatLocal.multiplyMatrices(deltaMatrix, part.baseLocalMatrix)
    _scratchMatWorld.multiplyMatrices(target.baseWorldMatrix, _scratchMatLocal)
    part.instancedMesh.setMatrixAt(part.instanceIndex, _scratchMatWorld)
    part.instancedMesh.instanceMatrix.needsUpdate = true
  }

  _restoreAllPropPartsToRest() {
    for (let i = 0; i < this._allTargets.length; i += 1) {
      const target = this._allTargets[i]
      if (!target || !Array.isArray(target.parts)) continue
      for (let p = 0; p < target.parts.length; p += 1) {
        const part = target.parts[p]
        if (!part?.instancedMesh || !part.baseWorldMatrix) continue
        part.instancedMesh.setMatrixAt(part.instanceIndex, part.baseWorldMatrix)
        part.instancedMesh.instanceMatrix.needsUpdate = true
      }
    }
  }

  _restoreColliders() {
    const index = this.engine?._propCollisionIndex || this._maze?.propColliders || null
    if (!index) {
      this._dynamicColliderIds.length = 0
      return
    }
    for (let i = 0; i < this._dynamicColliderIds.length; i += 1) {
      unregisterDynamicCollider(index, this._dynamicColliderIds[i])
    }
    this._dynamicColliderIds.length = 0
    for (let i = 0; i < this._chairs.length; i += 1) {
      const chair = this._chairs[i]
      if (chair.tipState !== 'idle') {
        setStaticPropCollidersEnabledByOwner(index, chair.propId, true)
      }
    }
  }

  _canSafelyTipChair(chair, playerX, playerZ) {
    if (!this._maze?.grid || !chair.tipSeq || !chair.finalShape) return false
    const index = this.engine?._propCollisionIndex || this._maze.propColliders || null

    const fs = chair.finalShape
    const finalLocalX = Number(fs.x) || 0
    const finalLocalZ = Number(fs.z) || 0
    const finalWorldCx =
      chair.worldX + (finalLocalX * chair.cosYaw + finalLocalZ * chair.sinYaw) * chair.scale
    const finalWorldCz =
      chair.worldZ + (-finalLocalX * chair.sinYaw + finalLocalZ * chair.cosYaw) * chair.scale
    const finalHalfW = Math.max(0.08, (Number(fs.halfW) || 0.4) * chair.scale)
    const finalHalfD = Math.max(0.08, (Number(fs.halfD) || 0.21) * chair.scale)
    const finalYaw = chair.rotationYaw + (Number(fs.yaw) || 0)

    const tipVecX = finalWorldCx - chair.worldX
    const tipVecZ = finalWorldCz - chair.worldZ
    const tipDist = Math.hypot(tipVecX, tipVecZ)
    const playerDx = playerX - chair.worldX
    const playerDz = playerZ - chair.worldZ
    const playerDist = Math.hypot(playerDx, playerDz)

    // Never tip toward an immediately adjacent player
    if (tipDist > 1e-4 && playerDist > 1e-4 && playerDist < 3.6) {
      const dot = (tipVecX * playerDx + tipVecZ * playerDz) / (tipDist * playerDist)
      if (dot > 0.35) {
        return false
      }
    }

    const isX = chair.initialShape
    const initLocalX = Number(isX.x) || 0
    const initLocalZ = Number(isX.z) || 0
    const initWorldCx =
      chair.worldX + (initLocalX * chair.cosYaw + initLocalZ * chair.sinYaw) * chair.scale
    const initWorldCz =
      chair.worldZ + (-initLocalX * chair.sinYaw + initLocalZ * chair.cosYaw) * chair.scale
    const initHalfW = Math.max(0.08, (Number(isX.halfW) || 0.215) * chair.scale)
    const initHalfD = Math.max(0.08, (Number(isX.halfD) || 0.23) * chair.scale)

    const playerGuardRadius =
      (Number(this.engine?.movementConfig?.radius) || PLAYER_RADIUS) + 0.22
    const enemies = this.engine?.enemyManager?.enemies || null

    // Check swept tip trajectory waypoints + final resting pose
    for (let step = 1; step <= 3; step += 1) {
      const u = step / 3
      const cx = initWorldCx + (finalWorldCx - initWorldCx) * u
      const cz = initWorldCz + (finalWorldCz - initWorldCz) * u
      const hw = initHalfW + (finalHalfW - initHalfW) * u
      const hd = initHalfD + (finalHalfD - initHalfD) * u
      const yaw = chair.rotationYaw + ((Number(fs.yaw) || 0) - (Number(isX.yaw) || 0)) * u
      const ux = Math.cos(yaw)
      const uz = -Math.sin(yaw)
      const vx = Math.sin(yaw)
      const vz = Math.cos(yaw)

      if (obbOverlapsCircleXZ(cx, cz, ux, uz, vx, vz, hw, hd, playerX, playerZ, playerGuardRadius)) {
        return false
      }

      if (enemies && enemies.size > 0) {
        for (const enemy of enemies.values()) {
          if (!enemy || enemy.isDisposed) continue
          const ePos = enemy.worldPos || enemy.getPosition?.() || enemy.position
          if (!ePos || !Number.isFinite(ePos.x) || !Number.isFinite(ePos.z)) continue
          const eRadius = Math.max(0.55, Number(enemy.collisionRadius) || 0.64) + 0.22
          if (obbOverlapsCircleXZ(cx, cz, ux, uz, vx, vz, hw, hd, ePos.x, ePos.z, eRadius)) {
            return false
          }
        }
      }

      if (
        index &&
        overlapsAnyOtherPropColliderOBB(cx, cz, ux, uz, vx, vz, hw, hd, index, {
          ignoreOwnerId: chair.propId,
          margin: 0.04,
        })
      ) {
        return false
      }

      if (checkNearbyPilastersOverlap(this._maze.grid, cx, cz, ux, uz, vx, vz, hw, hd)) {
        return false
      }
    }

    // Enforce wall clearance + >= 1.90m navigable corridor passage on final tipped pose
    _scratchFinalColliderSpec.id = chair.tipColliderId
    _scratchFinalColliderSpec.ownerId = chair.propId
    _scratchFinalColliderSpec.propId = chair.propId
    _scratchFinalColliderSpec.row = chair.row
    _scratchFinalColliderSpec.col = chair.col
    _scratchFinalColliderSpec.cx = finalWorldCx
    _scratchFinalColliderSpec.cz = finalWorldCz
    _scratchFinalColliderSpec.halfW = finalHalfW
    _scratchFinalColliderSpec.halfD = finalHalfD
    _scratchFinalColliderSpec.yaw = finalYaw

    const clearanceCheck = validateHazardColliderPlacement(
      this._maze,
      _scratchFinalColliderSpec,
      {
        index,
        ignoreOwnerId: chair.propId,
        minClearance: 1.9,
      }
    )
    if (!clearanceCheck.valid) {
      return false
    }

    return true
  }

  _beginChairTipOver(chair, allowAudio = true) {
    const index = this.engine?._propCollisionIndex || this._maze?.propColliders || null
    chair.tipState = 'tipping'
    chair.tipProgress = 0
    chair.tipParticleFired = false
    chair.lastVisualZeroed = false

    if (index) {
      setStaticPropCollidersEnabledByOwner(index, chair.propId, false)
      const initS = chair.initialShape
      const initLocalX = Number(initS.x) || 0
      const initLocalZ = Number(initS.z) || 0
      const cx =
        chair.worldX + (initLocalX * chair.cosYaw + initLocalZ * chair.sinYaw) * chair.scale
      const cz =
        chair.worldZ + (-initLocalX * chair.sinYaw + initLocalZ * chair.cosYaw) * chair.scale
      const reg = registerDynamicCollider(index, {
        id: chair.tipColliderId,
        ownerId: chair.propId,
        propId: chair.propId,
        propType: 'chair_broken',
        category: 'furniture',
        kind: COLLIDER_KIND_OBB,
        row: chair.row,
        col: chair.col,
        cx,
        cz,
        halfW: Math.max(0.08, (Number(initS.halfW) || 0.215) * chair.scale),
        halfD: Math.max(0.08, (Number(initS.halfD) || 0.23) * chair.scale),
        yaw: chair.rotationYaw + (Number(initS.yaw) || 0),
        blocksVision: false,
      })
      if (reg && this._dynamicColliderIds.indexOf(chair.tipColliderId) === -1) {
        this._dynamicColliderIds.push(chair.tipColliderId)
      }
    }

    if (allowAudio && this.engine?.audioEngine?.playFurnitureCue) {
      _scratchAudioPos.x = chair.worldX
      _scratchAudioPos.y = 0.45
      _scratchAudioPos.z = chair.worldZ
      this.engine.audioEngine.playFurnitureCue('chair_tip_full', _scratchAudioPos, {
        propId: chair.propId,
        impactDelaySec: chair.tipDurationSec * 0.78,
      })
    }
  }

  _syncChairTipFrame(chair, easedU) {
    const seq = chair.tipSeq
    if (!seq) return

    _scratchQuatA.slerpQuaternions(_scratchIdentityQuat, seq.endQuat, easedU)
    const sc = 1 + (seq.endScale - 1) * easedU
    _scratchScale.set(sc, sc, sc)

    const keys = seq.liftKeysY
    const scaledIdx = clamp(easedU, 0, 1) * (keys.length - 1)
    const k0 = Math.floor(scaledIdx)
    const k1 = Math.min(keys.length - 1, k0 + 1)
    const frac = scaledIdx - k0
    const liftY = keys[k0] + (keys[k1] - keys[k0]) * frac

    _scratchVecA.set(seq.endPosX * easedU, liftY, seq.endPosZ * easedU)
    _scratchMatDelta.compose(_scratchVecA, _scratchQuatA, _scratchScale)

    for (let p = 0; p < chair.bodyParts.length; p += 1) {
      this._applyPartDeltaTransform(chair.target, chair.bodyParts[p], _scratchMatDelta)
    }

    const index = this.engine?._propCollisionIndex || this._maze?.propColliders || null
    if (index) {
      const isX = chair.initialShape
      const fs = chair.finalShape
      const lx = (Number(isX.x) || 0) + ((Number(fs.x) || 0) - (Number(isX.x) || 0)) * easedU
      const lz = (Number(isX.z) || 0) + ((Number(fs.z) || 0) - (Number(isX.z) || 0)) * easedU
      _scratchDynPatch.cx =
        chair.worldX + (lx * chair.cosYaw + lz * chair.sinYaw) * chair.scale
      _scratchDynPatch.cz =
        chair.worldZ + (-lx * chair.sinYaw + lz * chair.cosYaw) * chair.scale
      _scratchDynPatch.halfW =
        Math.max(0.08, ((Number(isX.halfW) || 0.215) + ((Number(fs.halfW) || 0.4) - (Number(isX.halfW) || 0.215)) * easedU) * chair.scale)
      _scratchDynPatch.halfD =
        Math.max(0.08, ((Number(isX.halfD) || 0.23) + ((Number(fs.halfD) || 0.21) - (Number(isX.halfD) || 0.23)) * easedU) * chair.scale)
      _scratchDynPatch.yaw =
        chair.rotationYaw +
        ((Number(isX.yaw) || 0) + ((Number(fs.yaw) || 0) - (Number(isX.yaw) || 0)) * easedU)
      _scratchDynPatch.propType = easedU >= 0.99 ? 'chair_overturned' : 'chair_broken'
      updateDynamicCollider(index, chair.tipColliderId, _scratchDynPatch)
    }
  }

  _updateDesk(desk, delta, playerX, playerZ, motionGain, allowAudio) {
    const dx = desk.worldX - playerX
    const dz = desk.worldZ - playerZ
    const distSq = dx * dx + dz * dz

    if (desk.behavior === 'tabletop_settle') {
      if (desk.settled) return
      if (!desk.settling) {
        if (distSq <= 27.04) {
          desk.settleDelayTimer += delta
          if (desk.settleDelayTimer >= desk.settleDelay) {
            desk.settling = true
            desk.settleProgress = 0
            if (allowAudio && distSq <= 225 && this.engine?.audioEngine?.playFurnitureCue) {
              _scratchAudioPos.x = desk.worldX
              _scratchAudioPos.y = 0.72
              _scratchAudioPos.z = desk.worldZ
              this.engine.audioEngine.playFurnitureCue('desk_joint_snap', _scratchAudioPos, {
                propId: desk.propId,
              })
            }
            this._spawnBurstParticles(
              desk.worldX,
              0.72,
              desk.worldZ,
              4,
              `${desk.propId}:settle`,
              true
            )
          }
        }
        return
      }

      desk.settleProgress = Math.min(1, desk.settleProgress + delta / 0.34)
      const u = desk.settleProgress
      const ease = 1 - Math.pow(1 - u, 3)
      const dropY = -0.012 * ease
      const rx = desk.settleTiltX * ease * motionGain
      const rz = desk.settleTiltZ * ease * motionGain

      _scratchMatPivotA.makeTranslation(0, -0.74, 0)
      _scratchEuler.set(rx, 0, rz, 'XYZ')
      _scratchQuatA.setFromEuler(_scratchEuler)
      _scratchVecA.set(0, 0.74 + dropY, 0)
      _scratchScale.set(1, 1, 1)
      _scratchMatPivotB.compose(_scratchVecA, _scratchQuatA, _scratchScale)
      _scratchMatDelta.multiplyMatrices(_scratchMatPivotB, _scratchMatPivotA)

      for (let p = 0; p < desk.upperAssemblyParts.length; p += 1) {
        this._applyPartDeltaTransform(desk.target, desk.upperAssemblyParts[p], _scratchMatDelta)
      }

      if (u >= 1) {
        desk.settled = true
        desk.settling = false
      }
      return
    }

    if (distSq > MAX_ACTIVE_DISTANCE_SQ) {
      return
    }

    if (desk.behavior === 'drawer') {
      const wave =
        0.5 +
        0.5 *
          Math.sin(
            this._elapsedSec * desk.freqHz * Math.PI * 2 +
              desk.phase +
              0.4 * Math.sin(this._elapsedSec * 0.41 + desk.phase)
          )
      const slideZ =
        (desk.slideMin + (desk.slideMax - desk.slideMin) * wave) * motionGain
      const crookRz = desk.tiltSign * 0.022 * wave * motionGain

      if (Math.abs(slideZ - desk.lastDirtyVal) > 1e-4) {
        desk.lastDirtyVal = slideZ
        _scratchEuler.set(0, 0, crookRz, 'XYZ')
        _scratchQuatA.setFromEuler(_scratchEuler)
        _scratchVecA.set(0, 0, slideZ)
        _scratchScale.set(1, 1, 1)
        _scratchMatDelta.compose(_scratchVecA, _scratchQuatA, _scratchScale)
        for (let p = 0; p < desk.drawerParts.length; p += 1) {
          this._applyPartDeltaTransform(desk.target, desk.drawerParts[p], _scratchMatDelta)
        }
      }

      if (
        allowAudio &&
        !this.reducedMotion &&
        distSq <= 144 &&
        this._elapsedSec - desk.lastAudioAt >= 7.0 + desk.nextAudioDelay
      ) {
        desk.lastAudioAt = this._elapsedSec
        _scratchAudioPos.x = desk.worldX
        _scratchAudioPos.y = 0.6
        _scratchAudioPos.z = desk.worldZ
        this.engine?.audioEngine?.playFurnitureCue?.('desk_creak', _scratchAudioPos, {
          propId: desk.propId,
          intensity: 0.72,
        })
      }
      return
    }

    if (desk.behavior === 'paper_flutter') {
      const t = this._elapsedSec
      for (let i = 0; i < desk.paperParts.length; i += 1) {
        const part = desk.paperParts[i]
        const pPhase = desk.phase + i * 1.9
        const lift =
          (0.0028 + 0.0022 * Math.sin(t * 2.1 + pPhase)) *
          Math.max(0.25, motionGain)
        const pitch =
          0.022 * Math.sin(t * 2.6 + pPhase) * Math.max(0.25, motionGain)
        const roll =
          0.018 * Math.cos(t * 1.9 + pPhase * 0.7) * Math.max(0.25, motionGain)
        const driftX = 0.004 * Math.sin(t * 0.7 + pPhase) * Math.max(0.25, motionGain)

        _scratchEuler.set(pitch, roll * 0.4, roll, 'XYZ')
        _scratchQuatA.setFromEuler(_scratchEuler)
        _scratchVecA.set(driftX, lift, 0)
        _scratchScale.set(1, 1, 1)
        _scratchMatDelta.compose(_scratchVecA, _scratchQuatA, _scratchScale)
        // Apply right on tabletop local frame cleanly inside desk collider
        _scratchMatLocal.multiplyMatrices(part.baseLocalMatrix, _scratchMatDelta)
        _scratchMatWorld.multiplyMatrices(desk.target.baseWorldMatrix, _scratchMatLocal)
        part.instancedMesh.setMatrixAt(part.instanceIndex, _scratchMatWorld)
        part.instancedMesh.instanceMatrix.needsUpdate = true
      }

      for (let i = 0; i < desk.folderParts.length; i += 1) {
        const part = desk.folderParts[i]
        const fPhase = desk.phase + 3.1
        const yawShift = 0.012 * Math.sin(t * 0.9 + fPhase) * Math.max(0.25, motionGain)
        _scratchEuler.set(0.006 * Math.sin(t * 1.7 + fPhase), yawShift, 0, 'XYZ')
        _scratchQuatA.setFromEuler(_scratchEuler)
        _scratchVecA.set(0, 0.0008, 0)
        _scratchScale.set(1, 1, 1)
        _scratchMatDelta.compose(_scratchVecA, _scratchQuatA, _scratchScale)
        _scratchMatLocal.multiplyMatrices(part.baseLocalMatrix, _scratchMatDelta)
        _scratchMatWorld.multiplyMatrices(desk.target.baseWorldMatrix, _scratchMatLocal)
        part.instancedMesh.setMatrixAt(part.instanceIndex, _scratchMatWorld)
        part.instancedMesh.instanceMatrix.needsUpdate = true
      }

      if (
        allowAudio &&
        !this.reducedMotion &&
        distSq <= 42.25 &&
        this._elapsedSec - desk.lastAudioAt >= 8.0 + desk.nextAudioDelay
      ) {
        desk.lastAudioAt = this._elapsedSec
        _scratchAudioPos.x = desk.worldX
        _scratchAudioPos.y = 0.78
        _scratchAudioPos.z = desk.worldZ
        this.engine?.audioEngine?.playFurnitureCue?.('desk_paper_flutter', _scratchAudioPos, {
          propId: desk.propId,
          intensity: 0.78,
        })
      }
    }
  }

  _updateChair(chair, delta, playerX, playerZ, allowTrigger, allowAudio) {
    if (chair.behavior === 'tip_over') {
      if (chair.tipState === 'tipped') {
        return
      }
      if (chair.tipState === 'tipping') {
        chair.tipProgress = Math.min(1, chair.tipProgress + delta / chair.tipDurationSec)
        const u = chair.tipProgress
        // Accelerating gravity fall with tiny floor settle rebound near u = 1
        const baseEase = u < 0.85 ? Math.pow(u / 0.85, 2.2) : 1.0
        const settleBounce =
          u >= 0.85 ? -0.028 * Math.sin(((u - 0.85) / 0.15) * Math.PI) : 0
        const easedU = clamp(baseEase + settleBounce, 0, 1)

        this._syncChairTipFrame(chair, easedU)

        if (!chair.tipParticleFired && u >= 0.85) {
          chair.tipParticleFired = true
          const fs = chair.finalShape
          const fx =
            chair.worldX + ((Number(fs.x) || 0) * chair.cosYaw + (Number(fs.z) || 0) * chair.sinYaw) * chair.scale
          const fz =
            chair.worldZ + (-(Number(fs.x) || 0) * chair.sinYaw + (Number(fs.z) || 0) * chair.cosYaw) * chair.scale
          this._spawnBurstParticles(fx, 0.08, fz, 7, `${chair.propId}:tip`, true)
        }

        if (u >= 1) {
          chair.tipState = 'tipped'
          this._syncChairTipFrame(chair, 1)
        }
        return
      }

      // Waiting in 'idle': never tip under reducedMotion or when player/world state disallows
      if (this.reducedMotion || !allowTrigger) {
        return
      }
      const dx = chair.worldX - playerX
      const dz = chair.worldZ - playerZ
      const distSq = dx * dx + dz * dz
      if (distSq >= 5.76 && distSq <= 25.0) {
        if (this._canSafelyTipChair(chair, playerX, playerZ)) {
          this._beginChairTipOver(chair, allowAudio)
        }
      }
      return
    }

    if (chair.behavior === 'wobble') {
      const dx = chair.worldX - playerX
      const dz = chair.worldZ - playerZ
      const distSq = dx * dx + dz * dz

      if (distSq > MAX_ACTIVE_DISTANCE_SQ) {
        return
      }

      // Smoothly pause/dampen wobble when player gets close (< 2.0m)
      const tooClose = distSq < 4.0
      const targetBlend = tooClose ? 0 : 1
      chair.wobbleSilenceBlend += (targetBlend - chair.wobbleSilenceBlend) * Math.min(1, delta * 8.0)

      if (chair.wobbleSilenceBlend <= 0.005) {
        if (!chair.lastVisualZeroed) {
          chair.lastVisualZeroed = true
          _scratchMatDelta.identity()
          for (let p = 0; p < chair.bodyParts.length; p += 1) {
            this._applyPartDeltaTransform(chair.target, chair.bodyParts[p], _scratchMatDelta)
          }
        }
        return
      }

      chair.lastVisualZeroed = false
      const reducedFactor = this.reducedMotion ? 0.25 : 1.0
      const t = this._elapsedSec
      const wave =
        0.65 * Math.sin(t * chair.wobbleFreqHz + chair.phase) +
        0.35 * Math.sin(t * chair.wobbleFreqHz * 1.73 + chair.phase * 1.4)
      const angle = chair.wobbleAmp * wave * chair.wobbleSilenceBlend * reducedFactor

      let rx = 0
      let rz = 0
      if (chair.wobbleAxis === 'z') {
        rx = angle
      } else if (chair.wobbleAxis === 'x') {
        rz = angle
      } else if (chair.wobbleAxis === 'backrest') {
        rx = angle * 0.75
        rz = angle * 0.45
      } else {
        rx = angle * 0.72
        rz = angle * 0.68
      }

      _scratchEuler.set(rx, 0, rz, 'XYZ')
      _scratchQuatA.setFromEuler(_scratchEuler)
      const floorLiftY = (Math.abs(rx) + Math.abs(rz)) * 0.14
      _scratchVecA.set(0, floorLiftY, 0)
      _scratchScale.set(1, 1, 1)
      _scratchMatDelta.compose(_scratchVecA, _scratchQuatA, _scratchScale)

      for (let p = 0; p < chair.bodyParts.length; p += 1) {
        this._applyPartDeltaTransform(chair.target, chair.bodyParts[p], _scratchMatDelta)
      }

      if (
        allowAudio &&
        !this.reducedMotion &&
        !tooClose &&
        distSq <= 144 &&
        this._elapsedSec - chair.wobbleLastAudioAt >= 8.5 + chair.wobbleNextAudioDelay
      ) {
        chair.wobbleLastAudioAt = this._elapsedSec
        _scratchAudioPos.x = chair.worldX
        _scratchAudioPos.y = 0.42
        _scratchAudioPos.z = chair.worldZ
        this.engine?.audioEngine?.playFurnitureCue?.('chair_wobble', _scratchAudioPos, {
          propId: chair.propId,
          intensity: 0.76,
        })
      }
    }
  }

  update(delta, playerWorldPos = null, options = null) {
    if (this.isDisposed || this.isPaused || !this._maze) {
      return
    }
    const safeDelta = Number.isFinite(delta) ? clamp(delta, 0, 0.05) : 0
    if (safeDelta <= 0) return

    this._elapsedSec += safeDelta

    const pPos = playerWorldPos || this.engine?._playerWorldPos || null
    if (!pPos || !Number.isFinite(pPos.x) || !Number.isFinite(pPos.z)) {
      this._updateParticles(safeDelta)
      return
    }

    const playerX = pPos.x
    const playerZ = pPos.z
    const allowTrigger = options?.allowTrigger !== false
    const allowAudio = options?.allowAudio !== false
    const deskMotionGain = this.reducedMotion ? 0.25 : 1.0

    for (let i = 0; i < this._desks.length; i += 1) {
      this._updateDesk(this._desks[i], safeDelta, playerX, playerZ, deskMotionGain, allowAudio)
    }

    for (let i = 0; i < this._chairs.length; i += 1) {
      this._updateChair(this._chairs[i], safeDelta, playerX, playerZ, allowTrigger, allowAudio)
    }

    this._updateParticles(safeDelta)
  }

  setPaused(paused) {
    this.isPaused = Boolean(paused)
  }

  setReducedMotion(reduced) {
    const next = Boolean(reduced)
    if (this.reducedMotion === next) return
    this.reducedMotion = next
    if (next) {
      this._clearParticles()
    }
  }

  setParticlesEnabled(enabled) {
    this.particlesEnabled = enabled !== false
    if (!this.particlesEnabled) {
      this._clearParticles()
    }
  }

  reset() {
    this._restoreColliders()
    this._restoreAllPropPartsToRest()
    this._clearParticles()
    if (this._particleMesh?.parent) {
      this._particleMesh.parent.remove(this._particleMesh)
    }
    this._desks.length = 0
    this._chairs.length = 0
    this._allTargets = []
    this._maze = null
    this._elapsedSec = 0
  }

  dispose() {
    if (this.isDisposed) return false
    this.reset()
    this.isDisposed = true
    if (this._particleGeometry) {
      this._particleGeometry.dispose()
      this._particleGeometry = null
    }
    if (this._particleMaterial) {
      this._particleMaterial.dispose()
      this._particleMaterial = null
    }
    this._particleMesh = null
    this.engine = null
    return true
  }
}
