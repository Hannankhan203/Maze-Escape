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
const PILASTER_CORNER_OFFSET = 1.81 // Even-even wall corner plinth center offset in buildMazeCeiling.js
const PILASTER_PLINTH_HALF_SIZE = 0.285 // 0.27m plinth half-size + 0.015m clearance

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
      for (let sx = -1; sx <= 1; sx += 2) {
        const px = nodeX + sx * PILASTER_CORNER_OFFSET
        for (let sz = -1; sz <= 1; sz += 2) {
          const pz = nodeZ + sz * PILASTER_CORNER_OFFSET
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
              px - PILASTER_PLINTH_HALF_SIZE,
              px + PILASTER_PLINTH_HALF_SIZE,
              pz - PILASTER_PLINTH_HALF_SIZE,
              pz + PILASTER_PLINTH_HALF_SIZE
            )
          ) {
            return true
          }
        }
      }
    }
  }
  return false
}

/**
 * Isolated ambient & structural animation controller for `desk_broken`,
 * `chair_broken`, and explicitly eligible floor-resting `chair_overturned`
 * and upright `filing_cabinet` props (`filing_cabinet_overturned` and all
 * supported/host furniture remain strictly static).
 * Operates completely independently of `HazardManager` and `RottenFurnitureController`.
 */
export class EnvironmentalFurnitureController {
  constructor(engine = null) {
    this.engine = engine
    this.isDisposed = false
    this.isPaused = false
    this.reducedMotion = false
    this.particlesEnabled = true
    this.qualityPreset = 'high'

    this._maze = null
    this._desks = []
    this._chairs = []
    this._overturnedChairs = []
    this._cabinets = []
    this._lockers = []
    this._shelves = []
    this._barrels = []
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
      if (typeof options.qualityPreset === 'string' && options.qualityPreset.length > 0) {
        this.qualityPreset = options.qualityPreset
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
      return {
        deskCount: 0,
        animatedDeskCount: 0,
        chairCount: 0,
        wobbleChairCount: 0,
        tipChairCount: 0,
        overturnedChairCount: 0,
        rockingOverturnedCount: 0,
        settleOverturnedCount: 0,
        cabinetCount: 0,
        animatedCabinetCount: 0,
        lockerCount: 0,
        animatedLockerCount: 0,
        shelfCount: 0,
        animatedShelfCount: 0,
        barrelCount: 0,
        animatedBarrelCount: 0,
      }
    }

    this._allTargets = targets
    const seedPrefix = String(maze?.seed ?? 0)

    // Collect prop IDs that physically support another placed prop (e.g. under_desk or prop_supported).
    // Supporting host furniture must never animate.
    const supportedHostIds = new Set()
    const placedMetaList = Array.isArray(propsGroup?.userData?.placedProps)
      ? propsGroup.userData.placedProps
      : Array.isArray(propsGroup?.userData?.placedMeta)
        ? propsGroup.userData.placedMeta
        : Array.isArray(maze?.environmentalProps)
          ? maze.environmentalProps
          : []
    let totalOverturnedPlaced = 0
    let totalCabinetPlaced = 0
    let totalUprightLockerPlaced = 0
    let totalUprightShelfPlaced = 0
    let totalUprightBarrelPlaced = 0
    for (let i = 0; i < placedMetaList.length; i += 1) {
      const item = placedMetaList[i]
      if (!item) continue
      if (typeof item.hostPropId === 'string' && item.hostPropId.length > 0) {
        supportedHostIds.add(item.hostPropId)
      }
      if (typeof item.supportHostId === 'string' && item.supportHostId.length > 0) {
        supportedHostIds.add(item.supportHostId)
      }
      const pType = item.propType || item.type
      if (pType === PROP_TYPES.CHAIR_OVERTURNED) {
        totalOverturnedPlaced += 1
      } else if (pType === PROP_TYPES.FILING_CABINET) {
        totalCabinetPlaced += 1
      } else if (
        pType === PROP_TYPES.STORAGE_LOCKER &&
        !item.isOverturned &&
        item.poseFamily !== 'overturned'
      ) {
        totalUprightLockerPlaced += 1
      } else if (
        pType === PROP_TYPES.STORAGE_SHELF &&
        !item.isOverturned &&
        item.poseFamily !== 'overturned'
      ) {
        totalUprightShelfPlaced += 1
      } else if (
        pType === PROP_TYPES.INDUSTRIAL_BARREL &&
        !item.isOverturned &&
        item.poseFamily !== 'overturned'
      ) {
        totalUprightBarrelPlaced += 1
      }
    }

    const deskTargets = []
    const chairTargets = []
    const overturnedChairTargets = []
    const cabinetTargets = []
    const lockerTargets = []
    const shelfTargets = []
    const barrelTargets = []
    for (let i = 0; i < targets.length; i += 1) {
      const target = targets[i]
      if (!target || !Array.isArray(target.parts) || target.parts.length === 0) continue
      if (supportedHostIds.has(target.propId)) continue
      if (target.propType === PROP_TYPES.DESK_BROKEN) {
        deskTargets.push(target)
      } else if (target.propType === PROP_TYPES.CHAIR_BROKEN) {
        chairTargets.push(target)
      } else if (target.propType === PROP_TYPES.CHAIR_OVERTURNED) {
        overturnedChairTargets.push(target)
      } else if (target.propType === PROP_TYPES.FILING_CABINET) {
        cabinetTargets.push(target)
      } else if (target.propType === PROP_TYPES.STORAGE_LOCKER) {
        lockerTargets.push(target)
      } else if (target.propType === PROP_TYPES.STORAGE_SHELF) {
        shelfTargets.push(target)
      } else if (target.propType === PROP_TYPES.INDUSTRIAL_BARREL) {
        barrelTargets.push(target)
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

    // Deterministic Overturned Chair Role Allocation (strictly bounded: >=85% static,
    // <=10% subtle floor micro-rock, <=5% validated one-time settle; zero supported/under-desk/debris animation)
    const effectiveOverturnedTotal = Math.max(totalOverturnedPlaced, overturnedChairTargets.length)
    const maxTotalActiveOverturned =
      effectiveOverturnedTotal >= 6
        ? Math.max(1, Math.floor(effectiveOverturnedTotal * 0.15))
        : Math.min(1, overturnedChairTargets.length)
    const maxSettleOverturned =
      effectiveOverturnedTotal >= 12
        ? Math.max(1, Math.floor(effectiveOverturnedTotal * 0.05))
        : overturnedChairTargets.length > 0
          ? 1
          : 0

    const overturnedCandidates = []
    for (let i = 0; i < overturnedChairTargets.length; i += 1) {
      const target = overturnedChairTargets[i]
      const meta = target.meta || {}
      const fallenPose = meta.fallenPose || meta.variant || ''
      if (
        (meta.supportType || 'floor') !== 'floor' ||
        fallenPose === 'under_desk' ||
        fallenPose === 'wall_supported' ||
        fallenPose === 'corner_supported' ||
        fallenPose === 'prop_supported' ||
        meta.hostPropId
      ) {
        continue
      }
      const detachedList = Array.isArray(meta.detachedParts) ? meta.detachedParts : []
      if (detachedList.includes('chair-detached-backrest')) {
        continue
      }

      const slipCfg = meta.slipConfig || null
      const settleEligible = Boolean(
        meta.stabilityProfile === 'fallen_unstable_settle' &&
          slipCfg?.eligible === true &&
          Array.isArray(meta.shapes) &&
          meta.shapes.length === 1 &&
          Array.isArray(slipCfg.finalShapes) &&
          slipCfg.finalShapes.length === 1 &&
          Number.isFinite(slipCfg.distance) &&
          slipCfg.distance > 0.005 &&
          slipCfg.distance <= 0.145 &&
          Number.isFinite(slipCfg.rotDelta) &&
          Math.abs(slipCfg.rotDelta) <= 0.145 &&
          detachedList.length === 0
      )
      const rockEligible = Boolean(
        meta.stabilityProfile === 'fallen_rocking' && meta.wobbleConfig?.eligible === true
      )
      if (!settleEligible && !rockEligible) continue

      const bodyParts = []
      for (let p = 0; p < target.parts.length; p += 1) {
        const part = target.parts[p]
        if (!part.instancedMesh) continue
        // Never animate detached debris (`chair-broken-leg`, `chair-broken-slat`, `chair-scattered-paper`)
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

      overturnedCandidates.push({
        target,
        meta,
        settleEligible,
        rockEligible,
        bodyParts,
        settleRank: hashStringToUnitFloat(`${seedPrefix}:ovtSettleRank:${target.propId}`),
        rockRank: hashStringToUnitFloat(`${seedPrefix}:ovtRockRank:${target.propId}`),
      })
    }

    const assignedOverturnedIds = new Set()
    let settleOverturnedCount = 0
    let rockingOverturnedCount = 0

    const registerOverturnedEntry = (candidate, behavior) => {
      const { target, meta, bodyParts } = candidate
      const scale = target.scale > 0 ? target.scale : 1
      const yaw = target.rotationYaw || 0
      const phase = hashStringToUnitFloat(`${seedPrefix}:ovtPhase:${target.propId}`) * Math.PI * 2
      const initialShape =
        Array.isArray(meta.shapes) && meta.shapes.length > 0 ? meta.shapes[0] : null
      const slipCfg = meta.slipConfig || null
      const invScale = scale > 0 ? 1 / scale : 1
      const dirX = Array.isArray(slipCfg?.direction) ? Number(slipCfg.direction[0]) || 0 : 0
      const dirZ = Array.isArray(slipCfg?.direction) ? Number(slipCfg.direction[1]) || 0 : 0
      const dist = Number(slipCfg?.distance) || 0

      if (behavior === 'fallen_settle') {
        settleOverturnedCount += 1
      } else {
        rockingOverturnedCount += 1
      }

      assignedOverturnedIds.add(target.propId)
      this._overturnedChairs.push({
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
        rockAxis: meta.wobbleConfig?.axis || 'roll',
        rockAmp: Math.min(0.016, Number(meta.wobbleConfig?.amplitudeRad) || 0.012),
        rockFreqHz: clamp(Number(meta.wobbleConfig?.frequencyHz) || 1.35, 1.0, 2.2),
        rockSilenceBlend: 1,
        lastAudioAt: -100,
        nextAudioDelay: 3.0 + (phase / (Math.PI * 2)) * 5.0,
        lastVisualZeroed: true,
        // One-time floor settle fields
        initialShape,
        finalShape: behavior === 'fallen_settle' ? slipCfg.finalShapes[0] : null,
        localDx: dirX * dist * invScale,
        localDz: dirZ * dist * invScale,
        rotDelta: Number(slipCfg?.rotDelta) || 0,
        settleState: 'idle', // 'idle' | 'settling' | 'settled'
        settleProgress: 0,
        settleDurationSec: 0.34,
        settleColliderId: `furniture-ovt-settle:${target.propId}`,
        settleParticleFired: false,
      })
    }

    const settleCandidates = overturnedCandidates
      .filter((c) => c.settleEligible)
      .sort((a, b) => a.settleRank - b.settleRank)
    for (let i = 0; i < settleCandidates.length; i += 1) {
      if (
        settleOverturnedCount >= maxSettleOverturned ||
        settleOverturnedCount >= maxTotalActiveOverturned
      ) {
        break
      }
      registerOverturnedEntry(settleCandidates[i], 'fallen_settle')
    }

    const maxRockOverturned = Math.min(
      Math.max(0, maxTotalActiveOverturned - settleOverturnedCount),
      effectiveOverturnedTotal >= 6
        ? Math.max(1, Math.floor(effectiveOverturnedTotal * 0.1))
        : settleOverturnedCount === 0 && overturnedCandidates.length > 0
          ? 1
          : 0
    )
    const rockCandidates = overturnedCandidates
      .filter((c) => c.rockEligible && !assignedOverturnedIds.has(c.target.propId))
      .sort((a, b) => a.rockRank - b.rockRank)
    for (let i = 0; i < rockCandidates.length; i += 1) {
      if (rockingOverturnedCount >= maxRockOverturned) break
      registerOverturnedEntry(rockCandidates[i], 'fallen_rock')
    }

    // Deterministic Upright Filing Cabinet Role Allocation (~90% upright + 100% overturned static)
    const effectiveCabinetTotal = Math.max(totalCabinetPlaced, cabinetTargets.length)
    const maxAnimatedCabinets =
      effectiveCabinetTotal >= 6
        ? Math.max(1, Math.floor(effectiveCabinetTotal * 0.1))
        : cabinetTargets.length >= 3
          ? 1
          : 0

    const rankedCabinets = cabinetTargets
      .map((target) => {
        const meta = target.meta || {}
        const drawerState = meta.drawerState || 'closed'
        const layoutMode = meta.layoutMode || 'wall_backed'
        const supportType = meta.supportType || 'wall'
        if (
          supportType === 'corner' ||
          supportType === 'wall_base_sag' ||
          layoutMode === 'facing_wall' ||
          layoutMode === 'leaning_left' ||
          layoutMode === 'leaning_right' ||
          layoutMode === 'corner_wedged' ||
          drawerState === 'detached_drawer'
        ) {
          return null
        }

        const drawerParts = []
        const bodyParts = []
        for (let p = 0; p < target.parts.length; p += 1) {
          const part = target.parts[p]
          if (!part.instancedMesh) continue
          if (part.name === 'cabinet-spilled-paper') continue
          if (
            part.name === 'cabinet-drawers' ||
            part.name === 'cabinet-handles' ||
            part.name === 'cabinet-papers'
          ) {
            drawerParts.push(part)
            bodyParts.push(part)
          } else if (part.name === 'cabinet-body' || part.name === 'cabinet-drawer-open') {
            bodyParts.push(part)
          }
        }
        if (bodyParts.length === 0) return null

        const canRailCreep =
          drawerParts.length > 0 &&
          drawerState !== 'detached_drawer' &&
          drawerState !== 'jammed_crooked'
        const canDrawerSettle =
          drawerParts.length > 0 &&
          (drawerState === 'jammed_crooked' ||
            drawerState === 'bottom_crooked_sagging' ||
            meta.damagePreset === 'dented_panels' ||
            meta.damagePreset === 'warped_frame') &&
          drawerState !== 'closed' &&
          drawerState !== 'detached_drawer'
        return {
          target,
          meta,
          drawerState,
          drawerParts,
          bodyParts,
          canRailCreep,
          canDrawerSettle,
          rankScore: hashStringToUnitFloat(`${seedPrefix}:cabRank:${target.propId}`),
          roleRoll: hashStringToUnitFloat(`${seedPrefix}:cabRole:${target.propId}`),
        }
      })
      .filter(Boolean)
      .sort((a, b) => a.rankScore - b.rankScore)

    const cabinetBudget = Math.min(maxAnimatedCabinets, rankedCabinets.length)
    for (let i = 0; i < cabinetBudget; i += 1) {
      const entry = rankedCabinets[i]
      const {
        target,
        drawerState,
        drawerParts,
        bodyParts,
        canRailCreep,
        canDrawerSettle,
        roleRoll,
      } = entry
      const behavior =
        canDrawerSettle && roleRoll >= 0.65
          ? 'drawer_settle'
          : roleRoll < 0.45 && canRailCreep
            ? 'drawer_rail_creep'
            : 'panel_vibrate'
      const phase = hashStringToUnitFloat(`${seedPrefix}:cabPhase:${target.propId}`) * Math.PI * 2
      // Keep drawer creep strictly within static OBB envelope (closed <= 0.012m, open inward <= 0)
      const slideRange =
        drawerState === 'closed'
          ? { min: 0.0, max: 0.012 }
          : { min: -0.018, max: 0.0 }

      this._cabinets.push({
        propId: target.propId,
        target,
        behavior,
        worldX: target.worldPos[0],
        worldZ: target.worldPos[2],
        drawerParts,
        bodyParts,
        phase,
        freqHz: 0.18 + hashStringToUnitFloat(`${seedPrefix}:cabF:${target.propId}`) * 0.1,
        slideMin: slideRange.min,
        slideMax: slideRange.max,
        silenceBlend: 1,
        burstTimer: 2.5 + (phase / (Math.PI * 2)) * 6.5,
        burstProgress: -1,
        burstDurationSec: 0.52,
        settled: false,
        settling: false,
        settleProgress: 0,
        settleDelay: 0.35 + (phase / (Math.PI * 2)) * 0.5,
        settleDelayTimer: 0,
        lastAudioAt: -100,
        nextAudioDelay: 4.0 + (phase / (Math.PI * 2)) * 6.0,
        lastDirtyVal: NaN,
        lastVisualZeroed: true,
      })
    }

    // Deterministic Upright Storage Locker Role Allocation (~85%+ upright static, 100% overturned/detached/spills static)
    const effectiveLockerTotal = Math.max(totalUprightLockerPlaced, lockerTargets.length)
    const maxAnimatedLockers =
      effectiveLockerTotal >= 6
        ? Math.max(1, Math.floor(effectiveLockerTotal * 0.15))
        : lockerTargets.length >= 2
          ? 1
          : 0

    const rankedLockers = lockerTargets
      .map((target) => {
        const meta = target.meta || {}
        if (
          meta.isOverturned ||
          meta.poseFamily === 'overturned' ||
          meta.layoutMode === 'leaning_left' ||
          meta.layoutMode === 'leaning_right' ||
          meta.layoutMode === 'corner_supported_lean' ||
          meta.doorState === 'both_closed' ||
          meta.doorState === 'both_detached_missing'
        ) {
          return null
        }

        const leftDoorParts = []
        const rightDoorParts = []
        for (let p = 0; p < target.parts.length; p += 1) {
          const part = target.parts[p]
          if (!part.instancedMesh) continue
          if (part.name === 'locker-door-left' || part.name === 'locker-door-hw-left') {
            leftDoorParts.push(part)
          } else if (part.name === 'locker-door-right' || part.name === 'locker-door-hw-right') {
            rightDoorParts.push(part)
          }
        }

        const leftAngle = Number(meta.leftDoorAngle) || 0
        const rightAngle = Number(meta.rightDoorAngle) || 0
        const leftOpenValid = Boolean(meta.leftDoorPresent) && leftAngle >= 0.2 && leftDoorParts.length > 0
        const rightOpenValid = Boolean(meta.rightDoorPresent) && rightAngle >= 0.2 && rightDoorParts.length > 0
        if (!leftOpenValid && !rightOpenValid) return null

        // Select one eligible door side; prefer hanging crooked door if eligible, else wider ajar door
        let side = 'left'
        let doorParts = leftDoorParts
        let isCrooked = Boolean(meta.leftDoorCrooked)
        let isBent = Boolean(meta.leftDoorBent)
        if (leftOpenValid && rightOpenValid) {
          if (meta.rightDoorCrooked && !meta.leftDoorCrooked) {
            side = 'right'
            doorParts = rightDoorParts
            isCrooked = true
            isBent = Boolean(meta.rightDoorBent)
          } else if (!meta.leftDoorCrooked && rightAngle > leftAngle) {
            side = 'right'
            doorParts = rightDoorParts
            isCrooked = Boolean(meta.rightDoorCrooked)
            isBent = Boolean(meta.rightDoorBent)
          }
        } else if (rightOpenValid) {
          side = 'right'
          doorParts = rightDoorParts
          isCrooked = Boolean(meta.rightDoorCrooked)
          isBent = Boolean(meta.rightDoorBent)
        }

        return {
          target,
          meta,
          side,
          doorParts,
          isCrooked,
          isBent,
          rankScore: hashStringToUnitFloat(`${seedPrefix}:lockerRank:${target.propId}`),
          roleRoll: hashStringToUnitFloat(`${seedPrefix}:lockerRole:${target.propId}`),
        }
      })
      .filter(Boolean)
      .sort((a, b) => a.rankScore - b.rankScore)

    const lockerBudget = Math.min(maxAnimatedLockers, rankedLockers.length)
    for (let i = 0; i < lockerBudget; i += 1) {
      const entry = rankedLockers[i]
      const { target, side, doorParts, isCrooked, isBent, roleRoll } = entry
      const behavior = isCrooked
        ? 'hanging_door_micro'
        : isBent || roleRoll < 0.45
          ? 'door_settle_rattle'
          : 'door_hinge_drift'
      const phase = hashStringToUnitFloat(`${seedPrefix}:lockerPhase:${target.propId}`) * Math.PI * 2
      const pivotX = side === 'left' ? -0.386 : 0.386
      const pivotY = behavior === 'hanging_door_micro' ? 1.7 : 0.075
      const pivotZ = 0.172

      this._lockers.push({
        propId: target.propId,
        target,
        side,
        behavior,
        worldX: target.worldPos[0],
        worldZ: target.worldPos[2],
        doorParts,
        pivotX,
        pivotY,
        pivotZ,
        phase,
        freqHz: 0.14 + hashStringToUnitFloat(`${seedPrefix}:lockerF:${target.propId}`) * 0.08,
        // Strictly bounded angular amplitudes so outer door edge stays inside approved open_door OBB
        maxAngleRad:
          behavior === 'hanging_door_micro'
            ? 0.01
            : behavior === 'door_settle_rattle'
              ? 0.014
              : 0.019,
        silenceBlend: 1,
        burstTimer: 4.5 + (phase / (Math.PI * 2)) * 7.5,
        burstProgress: -1,
        burstDurationSec: 0.48,
        lastAudioAt: -100,
        nextAudioDelay: 5.5 + (phase / (Math.PI * 2)) * 6.5,
        lastDirtyVal: NaN,
        lastVisualZeroed: true,
      })
    }

    // Deterministic Upright Storage Shelf Role Allocation (<=12% upright non-host shelves; 100% overturned/leaning/collapsed/spills/detached static)
    const effectiveShelfTotal = Math.max(totalUprightShelfPlaced, shelfTargets.length)
    const maxAnimatedShelves =
      effectiveShelfTotal >= 8
        ? Math.max(1, Math.floor(effectiveShelfTotal * 0.12))
        : shelfTargets.length >= 3
          ? 1
          : 0

    const rankedShelves = shelfTargets
      .map((target) => {
        const meta = target.meta || {}
        if (
          meta.isOverturned ||
          meta.poseFamily === 'overturned' ||
          (meta.layoutMode !== 'wall_backed' &&
            meta.layoutMode !== 'corner_supported' &&
            meta.layoutMode !== 'slightly_angled') ||
          meta.structuralPreset === 'partially_collapsed' ||
          meta.structuralPreset === 'missing_upright_collapsed'
        ) {
          return null
        }

        // Only animate up to 2 loose on-shelf cargo items; never move frame, brackets, detached platforms, or floor spills
        const looseParts = []
        for (let p = 0; p < target.parts.length; p += 1) {
          const part = target.parts[p]
          if (!part.instancedMesh) continue
          if (part.name === 'shelf-cargo-container' || part.name === 'shelf-cargo-detail') {
            if (looseParts.length < 2) {
              looseParts.push(part)
            }
          }
        }
        if (looseParts.length === 0) return null

        return {
          target,
          looseParts,
          rankScore: hashStringToUnitFloat(`${seedPrefix}:shelfRank:${target.propId}`),
        }
      })
      .filter(Boolean)
      .sort((a, b) => a.rankScore - b.rankScore)

    const shelfBudget = Math.min(maxAnimatedShelves, rankedShelves.length)
    for (let i = 0; i < shelfBudget; i += 1) {
      const entry = rankedShelves[i]
      const phase = hashStringToUnitFloat(`${seedPrefix}:shelfPhase:${entry.target.propId}`) * Math.PI * 2
      this._shelves.push({
        propId: entry.target.propId,
        target: entry.target,
        behavior: 'shelf_item_rattle',
        worldX: entry.target.worldPos[0],
        worldZ: entry.target.worldPos[2],
        looseParts: entry.looseParts,
        phase,
        silenceBlend: 1,
        burstTimer: 5.5 + (phase / (Math.PI * 2)) * 8.5,
        burstProgress: -1,
        burstDurationSec: 0.44,
        lastAudioAt: -100,
        nextAudioDelay: 6.5 + (phase / (Math.PI * 2)) * 7.5,
        lastVisualZeroed: true,
      })
    }

    // Deterministic Upright Industrial Barrel Role Allocation (<=12% stable upright non-host barrels; 100% overturned/upside-down/leaning/crushed/detached/leaks static)
    const effectiveBarrelTotal = Math.max(totalUprightBarrelPlaced, barrelTargets.length)
    const maxAnimatedBarrels =
      effectiveBarrelTotal >= 8
        ? Math.max(1, Math.floor(effectiveBarrelTotal * 0.12))
        : barrelTargets.length >= 3
          ? 1
          : 0

    const rankedBarrels = barrelTargets
      .map((target) => {
        const meta = target.meta || {}
        if (
          meta.isOverturned ||
          meta.poseFamily === 'overturned' ||
          (meta.layoutMode !== 'upright_wall' && meta.layoutMode !== 'corner_supported') ||
          meta.damagePreset === 'severely_crushed' ||
          meta.damagePreset === 'crushed_side_panel'
        ) {
          return null
        }

        const shellParts = []
        for (let p = 0; p < target.parts.length; p += 1) {
          const part = target.parts[p]
          if (!part.instancedMesh) continue
          // Strictly exclude detached lids (`barrel-detached-lid`) and floor leakage (`barrel-leakage`)
          if (
            part.name === 'barrel-body' ||
            part.name === 'barrel-hoops' ||
            part.name === 'barrel-interior' ||
            part.name === 'barrel-contents' ||
            part.name === 'barrel-lid'
          ) {
            shellParts.push(part)
          }
        }
        if (shellParts.length === 0) return null

        const hasLeak = Boolean(meta.leakagePreset && meta.leakagePreset !== 'none')
        return {
          target,
          shellParts,
          hasLeak,
          rankScore: hashStringToUnitFloat(`${seedPrefix}:barrelRank:${target.propId}`),
        }
      })
      .filter(Boolean)
      .sort((a, b) => a.rankScore - b.rankScore)

    const barrelBudget = Math.min(maxAnimatedBarrels, rankedBarrels.length)
    for (let i = 0; i < barrelBudget; i += 1) {
      const entry = rankedBarrels[i]
      const phase = hashStringToUnitFloat(`${seedPrefix}:barrelPhase:${entry.target.propId}`) * Math.PI * 2
      this._barrels.push({
        propId: entry.target.propId,
        target: entry.target,
        behavior: entry.hasLeak ? 'barrel_drip' : 'barrel_creak',
        worldX: entry.target.worldPos[0],
        worldZ: entry.target.worldPos[2],
        shellParts: entry.shellParts,
        phase,
        silenceBlend: 1,
        burstTimer: 6.0 + (phase / (Math.PI * 2)) * 9.0,
        burstProgress: -1,
        burstDurationSec: 0.42,
        lastAudioAt: -100,
        nextAudioDelay: 7.0 + (phase / (Math.PI * 2)) * 8.0,
        lastVisualZeroed: true,
      })
    }

    return {
      deskCount: deskTargets.length,
      animatedDeskCount: this._desks.length,
      chairCount: chairTargets.length,
      wobbleChairCount,
      tipChairCount,
      overturnedChairCount: effectiveOverturnedTotal,
      rockingOverturnedCount,
      settleOverturnedCount,
      cabinetCount: effectiveCabinetTotal,
      animatedCabinetCount: this._cabinets.length,
      lockerCount: effectiveLockerTotal,
      animatedLockerCount: this._lockers.length,
      shelfCount: effectiveShelfTotal,
      animatedShelfCount: this._shelves.length,
      barrelCount: effectiveBarrelTotal,
      animatedBarrelCount: this._barrels.length,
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
    for (let i = 0; i < this._overturnedChairs.length; i += 1) {
      const ovt = this._overturnedChairs[i]
      if (ovt.settleState !== 'idle') {
        setStaticPropCollidersEnabledByOwner(index, ovt.propId, true)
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

  _canSafelySettleOverturnedChair(entry, playerX, playerZ) {
    if (!this._maze?.grid || !entry.initialShape || !entry.finalShape) return false
    const index = this.engine?._propCollisionIndex || this._maze.propColliders || null

    const isX = entry.initialShape
    const fs = entry.finalShape
    const initLocalX = Number(isX.x) || 0
    const initLocalZ = Number(isX.z) || 0
    const initWorldCx =
      entry.worldX + (initLocalX * entry.cosYaw + initLocalZ * entry.sinYaw) * entry.scale
    const initWorldCz =
      entry.worldZ + (-initLocalX * entry.sinYaw + initLocalZ * entry.cosYaw) * entry.scale

    const finalLocalX = Number(fs.x) || 0
    const finalLocalZ = Number(fs.z) || 0
    const finalWorldCx =
      entry.worldX + (finalLocalX * entry.cosYaw + finalLocalZ * entry.sinYaw) * entry.scale
    const finalWorldCz =
      entry.worldZ + (-finalLocalX * entry.sinYaw + finalLocalZ * entry.cosYaw) * entry.scale
    const finalHalfW = Math.max(0.08, (Number(fs.halfW) || 0.32) * entry.scale)
    const finalHalfD = Math.max(0.08, (Number(fs.halfD) || 0.24) * entry.scale)
    const finalYaw = entry.rotationYaw + (Number(fs.yaw) || 0)

    const slipVecX = finalWorldCx - initWorldCx
    const slipVecZ = finalWorldCz - initWorldCz
    const slipDist = Math.hypot(slipVecX, slipVecZ)
    const playerDx = playerX - entry.worldX
    const playerDz = playerZ - entry.worldZ
    const playerDist = Math.hypot(playerDx, playerDz)

    // Never slip toward an immediately adjacent player
    if (slipDist > 1e-4 && playerDist > 1e-4 && playerDist < 3.6) {
      const dot = (slipVecX * playerDx + slipVecZ * playerDz) / (slipDist * playerDist)
      if (dot > 0.35) {
        return false
      }
    }

    const playerGuardRadius =
      (Number(this.engine?.movementConfig?.radius) || PLAYER_RADIUS) + 0.22
    const enemies = this.engine?.enemyManager?.enemies || null

    for (let step = 1; step <= 3; step += 1) {
      const u = step / 3
      const rotU = entry.rotDelta * u
      const cosR = Math.cos(rotU)
      const sinR = Math.sin(rotU)
      const lx = entry.localDx * u + initLocalX * cosR + initLocalZ * sinR
      const lz = entry.localDz * u - initLocalX * sinR + initLocalZ * cosR
      const cx =
        step === 3
          ? finalWorldCx
          : entry.worldX + (lx * entry.cosYaw + lz * entry.sinYaw) * entry.scale
      const cz =
        step === 3
          ? finalWorldCz
          : entry.worldZ + (-lx * entry.sinYaw + lz * entry.cosYaw) * entry.scale
      const yaw =
        step === 3 ? finalYaw : entry.rotationYaw + (Number(isX.yaw) || 0) + rotU
      const ux = Math.cos(yaw)
      const uz = -Math.sin(yaw)
      const vx = Math.sin(yaw)
      const vz = Math.cos(yaw)

      if (
        obbOverlapsCircleXZ(
          cx,
          cz,
          ux,
          uz,
          vx,
          vz,
          finalHalfW,
          finalHalfD,
          playerX,
          playerZ,
          playerGuardRadius
        )
      ) {
        return false
      }

      if (enemies && enemies.size > 0) {
        for (const enemy of enemies.values()) {
          if (!enemy || enemy.isDisposed) continue
          const ePos = enemy.worldPos || enemy.getPosition?.() || enemy.position
          if (!ePos || !Number.isFinite(ePos.x) || !Number.isFinite(ePos.z)) continue
          const eRadius = Math.max(0.55, Number(enemy.collisionRadius) || 0.64) + 0.22
          if (
            obbOverlapsCircleXZ(
              cx,
              cz,
              ux,
              uz,
              vx,
              vz,
              finalHalfW,
              finalHalfD,
              ePos.x,
              ePos.z,
              eRadius
            )
          ) {
            return false
          }
        }
      }

      if (
        index &&
        overlapsAnyOtherPropColliderOBB(cx, cz, ux, uz, vx, vz, finalHalfW, finalHalfD, index, {
          ignoreOwnerId: entry.propId,
          margin: 0.04,
        })
      ) {
        return false
      }

      if (
        checkNearbyPilastersOverlap(
          this._maze.grid,
          cx,
          cz,
          ux,
          uz,
          vx,
          vz,
          finalHalfW,
          finalHalfD
        )
      ) {
        return false
      }
    }

    _scratchFinalColliderSpec.id = entry.settleColliderId
    _scratchFinalColliderSpec.ownerId = entry.propId
    _scratchFinalColliderSpec.propId = entry.propId
    _scratchFinalColliderSpec.propType = 'chair_overturned'
    _scratchFinalColliderSpec.row = entry.row
    _scratchFinalColliderSpec.col = entry.col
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
        ignoreOwnerId: entry.propId,
        minClearance: 1.9,
      }
    )
    if (!clearanceCheck.valid) {
      return false
    }

    return true
  }

  _beginOverturnedChairSettle(entry, allowAudio = true) {
    const index = this.engine?._propCollisionIndex || this._maze?.propColliders || null
    entry.settleState = 'settling'
    entry.settleProgress = 0
    entry.settleParticleFired = false
    entry.lastVisualZeroed = false

    if (index && entry.initialShape) {
      setStaticPropCollidersEnabledByOwner(index, entry.propId, false)
      const isX = entry.initialShape
      const initLocalX = Number(isX.x) || 0
      const initLocalZ = Number(isX.z) || 0
      const cx =
        entry.worldX + (initLocalX * entry.cosYaw + initLocalZ * entry.sinYaw) * entry.scale
      const cz =
        entry.worldZ + (-initLocalX * entry.sinYaw + initLocalZ * entry.cosYaw) * entry.scale
      const reg = registerDynamicCollider(index, {
        id: entry.settleColliderId,
        ownerId: entry.propId,
        propId: entry.propId,
        propType: 'chair_overturned',
        category: 'furniture',
        kind: COLLIDER_KIND_OBB,
        row: entry.row,
        col: entry.col,
        cx,
        cz,
        halfW: Math.max(0.08, (Number(isX.halfW) || 0.32) * entry.scale),
        halfD: Math.max(0.08, (Number(isX.halfD) || 0.24) * entry.scale),
        yaw: entry.rotationYaw + (Number(isX.yaw) || 0),
        blocksVision: false,
      })
      if (reg && this._dynamicColliderIds.indexOf(entry.settleColliderId) === -1) {
        this._dynamicColliderIds.push(entry.settleColliderId)
      }
    }

    if (allowAudio && this.engine?.audioEngine?.playFurnitureCue) {
      _scratchAudioPos.x = entry.worldX
      _scratchAudioPos.y = 0.24
      _scratchAudioPos.z = entry.worldZ
      this.engine.audioEngine.playFurnitureCue('chair_overturned_settle', _scratchAudioPos, {
        propId: entry.propId,
        intensity: 0.78,
      })
    }
  }

  _syncOverturnedChairSettleFrame(entry, easedU) {
    const rotU = entry.rotDelta * easedU
    _scratchEuler.set(0, rotU, 0, 'XYZ')
    _scratchQuatA.setFromEuler(_scratchEuler)
    _scratchVecA.set(entry.localDx * easedU, 0, entry.localDz * easedU)
    _scratchScale.set(1, 1, 1)
    _scratchMatDelta.compose(_scratchVecA, _scratchQuatA, _scratchScale)

    for (let p = 0; p < entry.bodyParts.length; p += 1) {
      this._applyPartDeltaTransform(entry.target, entry.bodyParts[p], _scratchMatDelta)
    }

    const index = this.engine?._propCollisionIndex || this._maze?.propColliders || null
    if (index && entry.initialShape && entry.finalShape) {
      const isX = entry.initialShape
      const fs = entry.finalShape
      if (easedU >= 0.999) {
        const flx = Number(fs.x) || 0
        const flz = Number(fs.z) || 0
        _scratchDynPatch.cx =
          entry.worldX + (flx * entry.cosYaw + flz * entry.sinYaw) * entry.scale
        _scratchDynPatch.cz =
          entry.worldZ + (-flx * entry.sinYaw + flz * entry.cosYaw) * entry.scale
        _scratchDynPatch.halfW = Math.max(0.08, (Number(fs.halfW) || 0.32) * entry.scale)
        _scratchDynPatch.halfD = Math.max(0.08, (Number(fs.halfD) || 0.24) * entry.scale)
        _scratchDynPatch.yaw = entry.rotationYaw + (Number(fs.yaw) || 0)
      } else {
        const sx = Number(isX.x) || 0
        const sz = Number(isX.z) || 0
        const cosR = Math.cos(rotU)
        const sinR = Math.sin(rotU)
        const lx = entry.localDx * easedU + sx * cosR + sz * sinR
        const lz = entry.localDz * easedU - sx * sinR + sz * cosR
        _scratchDynPatch.cx =
          entry.worldX + (lx * entry.cosYaw + lz * entry.sinYaw) * entry.scale
        _scratchDynPatch.cz =
          entry.worldZ + (-lx * entry.sinYaw + lz * entry.cosYaw) * entry.scale
        _scratchDynPatch.halfW = Math.max(
          0.08,
          ((Number(isX.halfW) || 0.32) + ((Number(fs.halfW) || 0.32) - (Number(isX.halfW) || 0.32)) * easedU) *
            entry.scale
        )
        _scratchDynPatch.halfD = Math.max(
          0.08,
          ((Number(isX.halfD) || 0.24) + ((Number(fs.halfD) || 0.24) - (Number(isX.halfD) || 0.24)) * easedU) *
            entry.scale
        )
        _scratchDynPatch.yaw = entry.rotationYaw + (Number(isX.yaw) || 0) + rotU
      }
      _scratchDynPatch.propType = 'chair_overturned'
      updateDynamicCollider(index, entry.settleColliderId, _scratchDynPatch)
    }
  }

  _updateOverturnedChair(entry, delta, playerX, playerZ, allowTrigger, allowAudio) {
    if (entry.behavior === 'fallen_settle') {
      if (entry.settleState === 'settled') return
      if (entry.settleState === 'settling') {
        entry.settleProgress = Math.min(1, entry.settleProgress + delta / entry.settleDurationSec)
        const u = entry.settleProgress
        const easedU = 1 - Math.pow(1 - u, 3)
        this._syncOverturnedChairSettleFrame(entry, easedU)

        if (!entry.settleParticleFired && u >= 0.72) {
          entry.settleParticleFired = true
          const fs = entry.finalShape
          const fx =
            entry.worldX +
            ((Number(fs.x) || 0) * entry.cosYaw + (Number(fs.z) || 0) * entry.sinYaw) * entry.scale
          const fz =
            entry.worldZ +
            (-(Number(fs.x) || 0) * entry.sinYaw + (Number(fs.z) || 0) * entry.cosYaw) * entry.scale
          this._spawnBurstParticles(fx, 0.05, fz, 3, `${entry.propId}:ovtsettle`, false)
        }

        if (u >= 1) {
          entry.settleState = 'settled'
          this._syncOverturnedChairSettleFrame(entry, 1)
        }
        return
      }

      if (this.reducedMotion || !allowTrigger) return
      const dx = entry.worldX - playerX
      const dz = entry.worldZ - playerZ
      const distSq = dx * dx + dz * dz
      if (distSq >= 5.76 && distSq <= 27.04) {
        if (this._canSafelySettleOverturnedChair(entry, playerX, playerZ)) {
          this._beginOverturnedChairSettle(entry, allowAudio)
        }
      }
      return
    }

    if (entry.behavior === 'fallen_rock') {
      const dx = entry.worldX - playerX
      const dz = entry.worldZ - playerZ
      const distSq = dx * dx + dz * dz
      if (distSq > MAX_ACTIVE_DISTANCE_SQ) return

      const tooClose = distSq < 4.0
      const targetBlend = tooClose ? 0 : 1
      entry.rockSilenceBlend += (targetBlend - entry.rockSilenceBlend) * Math.min(1, delta * 8.0)

      if (entry.rockSilenceBlend <= 0.005) {
        if (!entry.lastVisualZeroed) {
          entry.lastVisualZeroed = true
          _scratchMatDelta.identity()
          for (let p = 0; p < entry.bodyParts.length; p += 1) {
            this._applyPartDeltaTransform(entry.target, entry.bodyParts[p], _scratchMatDelta)
          }
        }
        return
      }

      entry.lastVisualZeroed = false
      const reducedFactor = this.reducedMotion ? 0.25 : 1.0
      const t = this._elapsedSec
      const wave =
        0.7 * Math.sin(t * entry.rockFreqHz + entry.phase) +
        0.3 * Math.sin(t * entry.rockFreqHz * 1.61 + entry.phase * 1.3)
      const angle = entry.rockAmp * wave * entry.rockSilenceBlend * reducedFactor

      const rx = entry.rockAxis === 'pitch' ? angle : angle * 0.25
      const rz = entry.rockAxis === 'pitch' ? angle * 0.25 : angle
      const floorLiftY = (Math.abs(rx) + Math.abs(rz)) * 0.32

      _scratchEuler.set(rx, 0, rz, 'XYZ')
      _scratchQuatA.setFromEuler(_scratchEuler)
      _scratchVecA.set(0, floorLiftY, 0)
      _scratchScale.set(1, 1, 1)
      _scratchMatDelta.compose(_scratchVecA, _scratchQuatA, _scratchScale)

      for (let p = 0; p < entry.bodyParts.length; p += 1) {
        this._applyPartDeltaTransform(entry.target, entry.bodyParts[p], _scratchMatDelta)
      }

      if (
        allowAudio &&
        !this.reducedMotion &&
        !tooClose &&
        distSq <= 144 &&
        this._elapsedSec - entry.lastAudioAt >= 10.0 + entry.nextAudioDelay
      ) {
        entry.lastAudioAt = this._elapsedSec
        _scratchAudioPos.x = entry.worldX
        _scratchAudioPos.y = 0.22
        _scratchAudioPos.z = entry.worldZ
        this.engine?.audioEngine?.playFurnitureCue?.('chair_overturned_creak', _scratchAudioPos, {
          propId: entry.propId,
          intensity: 0.64,
        })
      }
    }
  }

  _updateCabinet(cabinet, delta, playerX, playerZ, motionGain, allowAudio) {
    const dx = cabinet.worldX - playerX
    const dz = cabinet.worldZ - playerZ
    const distSq = dx * dx + dz * dz
    if (distSq > MAX_ACTIVE_DISTANCE_SQ) return

    const tooClose = distSq < 4.0
    const targetBlend = tooClose ? 0 : 1
    cabinet.silenceBlend += (targetBlend - cabinet.silenceBlend) * Math.min(1, delta * 8.0)

    if (cabinet.behavior === 'drawer_rail_creep') {
      if (cabinet.silenceBlend <= 0.005) {
        if (!cabinet.lastVisualZeroed) {
          cabinet.lastVisualZeroed = true
          cabinet.lastDirtyVal = 0
          _scratchMatDelta.identity()
          for (let p = 0; p < cabinet.drawerParts.length; p += 1) {
            this._applyPartDeltaTransform(cabinet.target, cabinet.drawerParts[p], _scratchMatDelta)
          }
        }
        return
      }

      const wave =
        0.5 +
        0.5 *
          Math.sin(
            this._elapsedSec * cabinet.freqHz * Math.PI * 2 +
              cabinet.phase +
              0.35 * Math.sin(this._elapsedSec * 0.31 + cabinet.phase)
          )
      const slideZ =
        (cabinet.slideMin + (cabinet.slideMax - cabinet.slideMin) * wave) *
        motionGain *
        cabinet.silenceBlend

      if (Math.abs(slideZ - cabinet.lastDirtyVal) > 1e-4) {
        cabinet.lastDirtyVal = slideZ
        cabinet.lastVisualZeroed = false
        _scratchQuatA.identity()
        _scratchVecA.set(0, 0, slideZ)
        _scratchScale.set(1, 1, 1)
        _scratchMatDelta.compose(_scratchVecA, _scratchQuatA, _scratchScale)
        for (let p = 0; p < cabinet.drawerParts.length; p += 1) {
          this._applyPartDeltaTransform(cabinet.target, cabinet.drawerParts[p], _scratchMatDelta)
        }
      }

      if (
        allowAudio &&
        !this.reducedMotion &&
        !tooClose &&
        distSq <= 144 &&
        this._elapsedSec - cabinet.lastAudioAt >= 10.5 + cabinet.nextAudioDelay
      ) {
        cabinet.lastAudioAt = this._elapsedSec
        _scratchAudioPos.x = cabinet.worldX
        _scratchAudioPos.y = 0.82
        _scratchAudioPos.z = cabinet.worldZ
        this.engine?.audioEngine?.playFurnitureCue?.('cabinet_drawer_rail', _scratchAudioPos, {
          propId: cabinet.propId,
          intensity: 0.65,
        })
      }
      return
    }

    if (cabinet.behavior === 'panel_vibrate') {
      if (cabinet.burstProgress < 0) {
        cabinet.burstTimer -= delta
        if (cabinet.burstTimer <= 0 && !tooClose) {
          cabinet.burstProgress = 0
          cabinet.burstTimer = 9.0 + cabinet.nextAudioDelay
          if (
            allowAudio &&
            !this.reducedMotion &&
            distSq <= 144 &&
            this._elapsedSec - cabinet.lastAudioAt >= 9.0
          ) {
            cabinet.lastAudioAt = this._elapsedSec
            _scratchAudioPos.x = cabinet.worldX
            _scratchAudioPos.y = 0.92
            _scratchAudioPos.z = cabinet.worldZ
            this.engine?.audioEngine?.playFurnitureCue?.(
              'cabinet_panel_vibrate',
              _scratchAudioPos,
              {
                propId: cabinet.propId,
                intensity: 0.62,
              }
            )
          }
        }
        return
      }

      cabinet.burstProgress += delta / cabinet.burstDurationSec
      if (cabinet.burstProgress >= 1 || cabinet.silenceBlend <= 0.005) {
        cabinet.burstProgress = -1
        if (!cabinet.lastVisualZeroed) {
          cabinet.lastVisualZeroed = true
          _scratchMatDelta.identity()
          for (let p = 0; p < cabinet.bodyParts.length; p += 1) {
            this._applyPartDeltaTransform(cabinet.target, cabinet.bodyParts[p], _scratchMatDelta)
          }
        }
        return
      }

      cabinet.lastVisualZeroed = false
      const u = cabinet.burstProgress
      const env = Math.sin(u * Math.PI) * (1 - u * 0.45) * motionGain * cabinet.silenceBlend
      const osc = Math.sin(u * Math.PI * 10 + cabinet.phase)
      const angle = 0.0032 * osc * env
      const rx = angle * 0.6
      const rz = angle
      const floorLiftY = (Math.abs(rx) + Math.abs(rz)) * 0.28

      _scratchEuler.set(rx, 0, rz, 'XYZ')
      _scratchQuatA.setFromEuler(_scratchEuler)
      _scratchVecA.set(0, floorLiftY, 0)
      _scratchScale.set(1, 1, 1)
      _scratchMatDelta.compose(_scratchVecA, _scratchQuatA, _scratchScale)

      for (let p = 0; p < cabinet.bodyParts.length; p += 1) {
        this._applyPartDeltaTransform(cabinet.target, cabinet.bodyParts[p], _scratchMatDelta)
      }
      return
    }

    if (cabinet.behavior === 'drawer_settle') {
      if (cabinet.settled) return
      if (!cabinet.settling) {
        // Trigger subtle one-time inward settling when player enters mid-range (3.0m..10.5m)
        if (!this.reducedMotion && distSq >= 9.0 && distSq <= 110.25) {
          cabinet.settleDelayTimer += delta
          if (cabinet.settleDelayTimer >= cabinet.settleDelay) {
            cabinet.settling = true
            cabinet.settleProgress = 0
            if (allowAudio && this.engine?.audioEngine?.playFurnitureCue) {
              _scratchAudioPos.x = cabinet.worldX
              _scratchAudioPos.y = 0.78
              _scratchAudioPos.z = cabinet.worldZ
              this.engine.audioEngine.playFurnitureCue('cabinet_drawer_settle', _scratchAudioPos, {
                propId: cabinet.propId,
                intensity: 0.62,
              })
            }
          }
        }
        return
      }

      cabinet.settleProgress = Math.min(1, cabinet.settleProgress + delta / 0.38)
      const u = cabinet.settleProgress
      const ease = 1 - Math.pow(1 - u, 3)
      // Strictly inward toward carcass (-0.010m Z, -0.003m Y) so drawer stays inside OBB and never clips carcass
      const slideZ = -0.01 * ease * motionGain
      const dropY = -0.003 * ease * motionGain
      _scratchQuatA.identity()
      _scratchVecA.set(0, dropY, slideZ)
      _scratchScale.set(1, 1, 1)
      _scratchMatDelta.compose(_scratchVecA, _scratchQuatA, _scratchScale)
      for (let p = 0; p < cabinet.drawerParts.length; p += 1) {
        this._applyPartDeltaTransform(cabinet.target, cabinet.drawerParts[p], _scratchMatDelta)
      }
      if (u >= 1) {
        cabinet.settled = true
        cabinet.settling = false
      }
    }
  }

  _updateLocker(locker, delta, playerX, playerZ, motionGain, allowAudio) {
    const dx = locker.worldX - playerX
    const dz = locker.worldZ - playerZ
    const distSq = dx * dx + dz * dz
    if (distSq > MAX_ACTIVE_DISTANCE_SQ) return

    const tooClose = distSq < 4.0
    const targetBlend = tooClose ? 0 : 1
    locker.silenceBlend += (targetBlend - locker.silenceBlend) * Math.min(1, delta * 8.0)

    if (locker.behavior === 'door_hinge_drift' || locker.behavior === 'hanging_door_micro') {
      if (locker.silenceBlend <= 0.005 || motionGain <= 0.001) {
        if (!locker.lastVisualZeroed) {
          locker.lastVisualZeroed = true
          locker.lastDirtyVal = 0
          _scratchMatDelta.identity()
          for (let p = 0; p < locker.doorParts.length; p += 1) {
            this._applyPartDeltaTransform(locker.target, locker.doorParts[p], _scratchMatDelta)
          }
        }
        return
      }

      const t = this._elapsedSec
      const wave =
        0.65 * Math.sin(t * locker.freqHz * Math.PI * 2 + locker.phase) +
        0.35 * Math.sin(t * locker.freqHz * Math.PI * 3.1 + locker.phase * 1.3)
      const angle = locker.maxAngleRad * wave * motionGain * locker.silenceBlend

      if (Math.abs(angle - locker.lastDirtyVal) > 1e-4) {
        locker.lastDirtyVal = angle
        locker.lastVisualZeroed = false
        _scratchMatPivotA.makeTranslation(-locker.pivotX, -locker.pivotY, -locker.pivotZ)
        if (locker.behavior === 'hanging_door_micro') {
          _scratchEuler.set(0, angle * 0.75, angle * 0.45, 'YXZ')
        } else {
          _scratchEuler.set(0, angle, 0, 'YXZ')
        }
        _scratchQuatA.setFromEuler(_scratchEuler)
        _scratchVecA.set(locker.pivotX, locker.pivotY, locker.pivotZ)
        _scratchScale.set(1, 1, 1)
        _scratchMatPivotB.compose(_scratchVecA, _scratchQuatA, _scratchScale)
        _scratchMatDelta.multiplyMatrices(_scratchMatPivotB, _scratchMatPivotA)

        for (let p = 0; p < locker.doorParts.length; p += 1) {
          this._applyPartDeltaTransform(locker.target, locker.doorParts[p], _scratchMatDelta)
        }
      }

      if (
        allowAudio &&
        !this.reducedMotion &&
        !tooClose &&
        distSq <= 144 &&
        this._elapsedSec >= 4.0 &&
        this._elapsedSec - locker.lastAudioAt >= 12.5 + locker.nextAudioDelay
      ) {
        locker.lastAudioAt = this._elapsedSec
        _scratchAudioPos.x = locker.worldX
        _scratchAudioPos.y = 0.95
        _scratchAudioPos.z = locker.worldZ
        this.engine?.audioEngine?.playFurnitureCue?.('locker_hinge_creak', _scratchAudioPos, {
          propId: locker.propId,
          intensity: 0.6,
        })
      }
      return
    }

    if (locker.behavior === 'door_settle_rattle') {
      if (locker.burstProgress < 0) {
        locker.burstTimer -= delta
        if (locker.burstTimer <= 0 && !tooClose && motionGain > 0.001) {
          locker.burstProgress = 0
          locker.burstTimer = 11.5 + locker.nextAudioDelay
          if (
            allowAudio &&
            !this.reducedMotion &&
            distSq <= 144 &&
            this._elapsedSec - locker.lastAudioAt >= 11.0
          ) {
            locker.lastAudioAt = this._elapsedSec
            _scratchAudioPos.x = locker.worldX
            _scratchAudioPos.y = 0.92
            _scratchAudioPos.z = locker.worldZ
            this.engine?.audioEngine?.playFurnitureCue?.('locker_door_settle', _scratchAudioPos, {
              propId: locker.propId,
              intensity: 0.62,
            })
          }
        }
        return
      }

      locker.burstProgress += delta / locker.burstDurationSec
      if (locker.burstProgress >= 1 || locker.silenceBlend <= 0.005 || motionGain <= 0.001) {
        locker.burstProgress = -1
        if (!locker.lastVisualZeroed) {
          locker.lastVisualZeroed = true
          _scratchMatDelta.identity()
          for (let p = 0; p < locker.doorParts.length; p += 1) {
            this._applyPartDeltaTransform(locker.target, locker.doorParts[p], _scratchMatDelta)
          }
        }
        return
      }

      locker.lastVisualZeroed = false
      const u = locker.burstProgress
      const env = Math.sin(u * Math.PI) * (1 - u * 0.5) * motionGain * locker.silenceBlend
      const osc = Math.sin(u * Math.PI * 6 + locker.phase)
      const angle = locker.maxAngleRad * osc * env

      _scratchMatPivotA.makeTranslation(-locker.pivotX, -locker.pivotY, -locker.pivotZ)
      _scratchEuler.set(0, angle, 0, 'YXZ')
      _scratchQuatA.setFromEuler(_scratchEuler)
      _scratchVecA.set(locker.pivotX, locker.pivotY, locker.pivotZ)
      _scratchScale.set(1, 1, 1)
      _scratchMatPivotB.compose(_scratchVecA, _scratchQuatA, _scratchScale)
      _scratchMatDelta.multiplyMatrices(_scratchMatPivotB, _scratchMatPivotA)

      for (let p = 0; p < locker.doorParts.length; p += 1) {
        this._applyPartDeltaTransform(locker.target, locker.doorParts[p], _scratchMatDelta)
      }
    }
  }

  _updateShelf(shelf, delta, playerX, playerZ, motionGain, allowAudio) {
    const dx = shelf.worldX - playerX
    const dz = shelf.worldZ - playerZ
    const distSq = dx * dx + dz * dz
    if (distSq > MAX_ACTIVE_DISTANCE_SQ) return

    const tooClose = distSq < 4.0
    const targetBlend = tooClose ? 0 : 1
    shelf.silenceBlend += (targetBlend - shelf.silenceBlend) * Math.min(1, delta * 8.0)

    if (shelf.burstProgress < 0) {
      shelf.burstTimer -= delta
      if (shelf.burstTimer <= 0 && !tooClose && motionGain > 0.001) {
        shelf.burstProgress = 0
        shelf.burstTimer = 12.0 + shelf.nextAudioDelay
        if (
          allowAudio &&
          !this.reducedMotion &&
          distSq <= 144 &&
          this._elapsedSec - shelf.lastAudioAt >= 12.0
        ) {
          shelf.lastAudioAt = this._elapsedSec
          _scratchAudioPos.x = shelf.worldX
          _scratchAudioPos.y = 0.96
          _scratchAudioPos.z = shelf.worldZ
          this.engine?.audioEngine?.playFurnitureCue?.('shelf_metal_resonance', _scratchAudioPos, {
            propId: shelf.propId,
            intensity: 0.56,
          })
        }
      }
      return
    }

    shelf.burstProgress += delta / shelf.burstDurationSec
    if (shelf.burstProgress >= 1 || shelf.silenceBlend <= 0.005 || motionGain <= 0.001) {
      shelf.burstProgress = -1
      if (!shelf.lastVisualZeroed) {
        shelf.lastVisualZeroed = true
        _scratchMatDelta.identity()
        for (let p = 0; p < shelf.looseParts.length; p += 1) {
          this._applyPartDeltaTransform(shelf.target, shelf.looseParts[p], _scratchMatDelta)
        }
      }
      return
    }

    shelf.lastVisualZeroed = false
    const u = shelf.burstProgress
    const env = Math.sin(u * Math.PI) * (1 - u * 0.45) * motionGain * shelf.silenceBlend
    const osc = Math.sin(u * Math.PI * 10 + shelf.phase)
    // Ultra-subtle micro-rattle strictly inside shelf tier bounds (<= 2.2mm shift, <= 0.005 rad)
    const shiftX = 0.0022 * osc * env
    const liftY = Math.abs(osc) * 0.0012 * env
    const tiltZ = 0.005 * osc * env

    _scratchEuler.set(tiltZ * 0.5, 0, tiltZ, 'XYZ')
    _scratchQuatA.setFromEuler(_scratchEuler)
    _scratchVecA.set(shiftX, liftY, 0)
    _scratchScale.set(1, 1, 1)
    _scratchMatDelta.compose(_scratchVecA, _scratchQuatA, _scratchScale)
    for (let p = 0; p < shelf.looseParts.length; p += 1) {
      const part = shelf.looseParts[p]
      _scratchMatLocal.multiplyMatrices(part.baseLocalMatrix, _scratchMatDelta)
      _scratchMatWorld.multiplyMatrices(shelf.target.baseWorldMatrix, _scratchMatLocal)
      part.instancedMesh.setMatrixAt(part.instanceIndex, _scratchMatWorld)
      part.instancedMesh.instanceMatrix.needsUpdate = true
    }
  }

  _updateBarrel(barrel, delta, playerX, playerZ, motionGain, allowAudio) {
    const dx = barrel.worldX - playerX
    const dz = barrel.worldZ - playerZ
    const distSq = dx * dx + dz * dz
    if (distSq > MAX_ACTIVE_DISTANCE_SQ) return

    const tooClose = distSq < 4.0
    const targetBlend = tooClose ? 0 : 1
    barrel.silenceBlend += (targetBlend - barrel.silenceBlend) * Math.min(1, delta * 8.0)

    if (barrel.behavior === 'barrel_drip') {
      // Strictly visually static; occasional muted droplet cue governed by FURNITURE_AUDIO_LIMITS
      barrel.burstTimer -= delta
      if (barrel.burstTimer <= 0) {
        barrel.burstTimer = 12.5 + barrel.nextAudioDelay
        if (
          allowAudio &&
          !this.reducedMotion &&
          !tooClose &&
          distSq <= 100 &&
          this._elapsedSec - barrel.lastAudioAt >= 12.0
        ) {
          barrel.lastAudioAt = this._elapsedSec
          _scratchAudioPos.x = barrel.worldX
          _scratchAudioPos.y = 0.14
          _scratchAudioPos.z = barrel.worldZ
          this.engine?.audioEngine?.playFurnitureCue?.('barrel_drip', _scratchAudioPos, {
            propId: barrel.propId,
            intensity: 0.48,
          })
        }
      }
      return
    }

    if (barrel.burstProgress < 0) {
      barrel.burstTimer -= delta
      if (barrel.burstTimer <= 0 && !tooClose && motionGain > 0.001) {
        barrel.burstProgress = 0
        barrel.burstTimer = 13.0 + barrel.nextAudioDelay
        if (
          allowAudio &&
          !this.reducedMotion &&
          distSq <= 144 &&
          this._elapsedSec - barrel.lastAudioAt >= 12.5
        ) {
          barrel.lastAudioAt = this._elapsedSec
          _scratchAudioPos.x = barrel.worldX
          _scratchAudioPos.y = 0.48
          _scratchAudioPos.z = barrel.worldZ
          this.engine?.audioEngine?.playFurnitureCue?.('barrel_metal_creak', _scratchAudioPos, {
            propId: barrel.propId,
            intensity: 0.54,
          })
        }
      }
      return
    }

    barrel.burstProgress += delta / barrel.burstDurationSec
    if (barrel.burstProgress >= 1 || barrel.silenceBlend <= 0.005 || motionGain <= 0.001) {
      barrel.burstProgress = -1
      if (!barrel.lastVisualZeroed) {
        barrel.lastVisualZeroed = true
        _scratchMatDelta.identity()
        for (let p = 0; p < barrel.shellParts.length; p += 1) {
          this._applyPartDeltaTransform(barrel.target, barrel.shellParts[p], _scratchMatDelta)
        }
      }
      return
    }

    barrel.lastVisualZeroed = false
    const u = barrel.burstProgress
    const env = Math.sin(u * Math.PI) * (1 - u * 0.4) * motionGain * barrel.silenceBlend
    const osc = Math.sin(u * Math.PI * 8 + barrel.phase)
    // Subtle thermal steel shudder (<= 0.0018 rad, < 1.6mm top deflection, stays cleanly inside shell OBB)
    const rx = 0.0014 * osc * env
    const rz = 0.0018 * osc * env
    const floorLiftY = (Math.abs(rx) + Math.abs(rz)) * 0.32

    _scratchEuler.set(rx, 0, rz, 'XYZ')
    _scratchQuatA.setFromEuler(_scratchEuler)
    _scratchVecA.set(0, floorLiftY, 0)
    _scratchScale.set(1, 1, 1)
    _scratchMatDelta.compose(_scratchVecA, _scratchQuatA, _scratchScale)
    for (let p = 0; p < barrel.shellParts.length; p += 1) {
      this._applyPartDeltaTransform(barrel.target, barrel.shellParts[p], _scratchMatDelta)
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
    const qualityGain =
      this.qualityPreset === 'low' ? 0.45 : this.qualityPreset === 'medium' ? 0.8 : 1.0
    const deskMotionGain = (this.reducedMotion ? 0.25 : 1.0) * qualityGain
    const metalMotionGain = this.reducedMotion ? 0.0 : qualityGain

    for (let i = 0; i < this._desks.length; i += 1) {
      this._updateDesk(this._desks[i], safeDelta, playerX, playerZ, deskMotionGain, allowAudio)
    }

    for (let i = 0; i < this._chairs.length; i += 1) {
      this._updateChair(this._chairs[i], safeDelta, playerX, playerZ, allowTrigger, allowAudio)
    }

    for (let i = 0; i < this._overturnedChairs.length; i += 1) {
      this._updateOverturnedChair(
        this._overturnedChairs[i],
        safeDelta,
        playerX,
        playerZ,
        allowTrigger,
        allowAudio
      )
    }

    for (let i = 0; i < this._cabinets.length; i += 1) {
      this._updateCabinet(
        this._cabinets[i],
        safeDelta,
        playerX,
        playerZ,
        deskMotionGain,
        allowAudio
      )
    }

    for (let i = 0; i < this._lockers.length; i += 1) {
      this._updateLocker(
        this._lockers[i],
        safeDelta,
        playerX,
        playerZ,
        metalMotionGain,
        allowAudio
      )
    }

    for (let i = 0; i < this._shelves.length; i += 1) {
      this._updateShelf(
        this._shelves[i],
        safeDelta,
        playerX,
        playerZ,
        metalMotionGain,
        allowAudio
      )
    }

    for (let i = 0; i < this._barrels.length; i += 1) {
      this._updateBarrel(
        this._barrels[i],
        safeDelta,
        playerX,
        playerZ,
        metalMotionGain,
        allowAudio
      )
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

  setQualityPreset(qualityPreset) {
    if (typeof qualityPreset === 'string' && qualityPreset.length > 0) {
      this.qualityPreset = qualityPreset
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
    this._overturnedChairs.length = 0
    this._cabinets.length = 0
    this._lockers.length = 0
    this._shelves.length = 0
    this._barrels.length = 0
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
