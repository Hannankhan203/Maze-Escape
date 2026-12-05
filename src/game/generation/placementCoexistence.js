import { CELL_SIZE, PLAYER_RADIUS, gridToWorld } from '../world/worldCoords.js'
import { hasLineOfSightInMaze, isPointClearInMaze } from '../world/gridCollision.js'
import { CELL_TYPES } from './mazeConfig.js'
import { HAZARD_TYPES } from './hazardTypes.js'
import {
  analyzeWalkableGraph,
  computeBoundedBfsDistances,
  doNeighborsKeepAlternateRoute,
  getPocketBehindBlockedCells,
  validateMaze,
} from './pathfinder.js'
import {
  DEFAULT_HIDING_INTERACT_RANGE,
  HIDING_SPOT_CONFIG,
  HIDING_SPOT_TYPES,
  localToWorldSpotOffset,
} from '../mechanics/hidingConfig.js'

/**
 * Shared geometric, collider, danger-zone, and interaction-clearance
 * coexistence rules between environmental hazards and hiding spots.
 *
 * Uses actual runtime geometry & collision footprints (matching HazardAgent.js
 * and hidingConfig.js) rather than relying solely on grid cell equality.
 */

const GEOMETRY_OVERLAP_PAD = 0.18
const ENTRANCE_COLLIDER_CLEARANCE = PLAYER_RADIUS + 0.08 // 0.83m from entryAnchor center
const ENTRANCE_DANGER_CLEARANCE = 0.45 // buffer around active hazard danger/surge zones
const INTERACTION_COLLIDER_CLEARANCE = PLAYER_RADIUS + 0.06 // 0.81m around valve/breaker/clear anchors
const INTERACTION_PROMPT_MIN_SEPARATION = 1.95 // avoid prompt hijacking across open corridors
const ADJACENT_PASSAGE_MIN_CLEARANCE = PLAYER_RADIUS * 2 + 0.1 // >= 1.60m navigable lane

/**
 * Explicit fairness, spacing, trigger-separation, interaction, and recovery
 * policy constants for procedural hazard placement.
 */
export const HAZARD_FAIRNESS_POLICY = Object.freeze({
  minHardBfsDistance: 2, // Never place two hazards in directly adjacent connected cells
  preferredBfsDistance: 4, // Soft corridor spacing target between open-connected hazards
  minBfsDistanceBlockingPair: 3, // Min BFS path distance between two corridor-sealing hazards
  minTriggerCenterGapMeters: 0.25,
  capsuleTriggerReachMeters: PLAYER_RADIUS + 0.81, // 1.56m matching HazardProximity
  minDangerZoneGapMeters: (PLAYER_RADIUS + 0.81) * 2, // 3.12m prevents shared single-point multi-triggers
  minInteractionAnchorSeparationMeters: 2.25,
  interactionStanceClearanceMeters: PLAYER_RADIUS + 0.15, // 0.90m unobstructed stance clearance
  interactionToOtherTriggerBufferMeters: 0.35,
  minColliderPassageGapMeters: PLAYER_RADIUS * 2 + 0.2, // 1.70m minimum open corridor lane
  startExitDangerClearanceMeters: 0.9,
  maxControlledTreeSubtreeRatio: 0.45,
})

export const CORRIDOR_SEALING_HAZARD_TYPES = Object.freeze(
  new Set([
    HAZARD_TYPES.CEILING_COLLAPSE,
    HAZARD_TYPES.ROTTEN_FURNITURE_COLLAPSE,
    HAZARD_TYPES.STEAM_PIPE_BURST,
    HAZARD_TYPES.EXPOSED_ELECTRICAL_WIRING,
  ])
)

export function isCorridorSealingHazardType(type) {
  return CORRIDOR_SEALING_HAZARD_TYPES.has(type)
}

const HAZARD_DEFAULT_TRIGGER_RADIUS = Object.freeze({
  [HAZARD_TYPES.CEILING_COLLAPSE]: 2.2,
  [HAZARD_TYPES.ROTTEN_FURNITURE_COLLAPSE]: 2.2,
  [HAZARD_TYPES.FALLING_PIPES_FIXTURES]: 2.15,
  [HAZARD_TYPES.STEAM_PIPE_BURST]: 2.15,
  [HAZARD_TYPES.EXPOSED_ELECTRICAL_WIRING]: 2.15,
  [HAZARD_TYPES.COLLAPSING_FLOOR_GRATE]: 0.98,
  [HAZARD_TYPES.WALL_COLLAPSE]: 2.15,
  [HAZARD_TYPES.FALLING_WATER_TANK]: 2.4,
  [HAZARD_TYPES.FALLING_SUSPENDED_MACHINERY]: 2.5,
  [HAZARD_TYPES.VENTILATION_DUCT_COLLAPSE]: 2.45,
})

const HAZARD_DEFAULT_DANGER_RADIUS = Object.freeze({
  [HAZARD_TYPES.CEILING_COLLAPSE]: 3.4,
  [HAZARD_TYPES.ROTTEN_FURNITURE_COLLAPSE]: 3.15,
  [HAZARD_TYPES.FALLING_PIPES_FIXTURES]: 1.18,
  [HAZARD_TYPES.STEAM_PIPE_BURST]: 1.28,
  [HAZARD_TYPES.EXPOSED_ELECTRICAL_WIRING]: 0.98,
  [HAZARD_TYPES.COLLAPSING_FLOOR_GRATE]: 0.88,
  [HAZARD_TYPES.WALL_COLLAPSE]: 1.15,
  [HAZARD_TYPES.FALLING_WATER_TANK]: 1.15,
  [HAZARD_TYPES.FALLING_SUSPENDED_MACHINERY]: 1.25,
  [HAZARD_TYPES.VENTILATION_DUCT_COLLAPSE]: 1.2,
})

function localToWorld(baseX, baseZ, yaw, lx, lz) {
  const cos = Math.cos(yaw || 0)
  const sin = Math.sin(yaw || 0)
  return {
    x: baseX + lx * cos + lz * sin,
    z: baseZ - lx * sin + lz * cos,
  }
}

function makeWorldAabbFromObb(cx, cz, halfW, halfD, yaw = 0, label = 'box') {
  const cos = Math.abs(Math.cos(yaw || 0))
  const sin = Math.abs(Math.sin(yaw || 0))
  const hx = halfW * cos + halfD * sin
  const hz = halfW * sin + halfD * cos
  return {
    label,
    cx,
    cz,
    halfW: hx,
    halfD: hz,
    minX: cx - hx,
    maxX: cx + hx,
    minZ: cz - hz,
    maxZ: cz + hz,
  }
}

function makeWorldAabbFromLocalRect(baseX, baseZ, yaw, minLx, maxLx, minLz, maxLz, label = 'rect') {
  const centerLx = (minLx + maxLx) * 0.5
  const centerLz = (minLz + maxLz) * 0.5
  const halfW = Math.abs(maxLx - minLx) * 0.5
  const halfD = Math.abs(maxLz - minLz) * 0.5
  const center = localToWorld(baseX, baseZ, yaw, centerLx, centerLz)
  return makeWorldAabbFromObb(center.x, center.z, halfW, halfD, yaw, label)
}

function aabbsOverlap(a, b, pad = 0) {
  if (!a || !b) return false
  return !(
    a.maxX + pad < b.minX ||
    a.minX - pad > b.maxX ||
    a.maxZ + pad < b.minZ ||
    a.minZ - pad > b.maxZ
  )
}

function pointToAabbDistance(px, pz, box) {
  const dx = Math.max(box.minX - px, 0, px - box.maxX)
  const dz = Math.max(box.minZ - pz, 0, pz - box.maxZ)
  return Math.hypot(dx, dz)
}

function aabbToAabbDistance(a, b) {
  const dx = Math.max(a.minX - b.maxX, 0, b.minX - a.maxX)
  const dz = Math.max(a.minZ - b.maxZ, 0, b.minZ - a.maxZ)
  return Math.hypot(dx, dz)
}

/**
 * Checks whether two cells have a direct open corridor connection without an
 * intervening solid maze wall.
 * - Manhattan distance 0: always connected.
 * - Manhattan distance 1: directly connected if both cells are walkable PATH.
 * - Diagonal (|dr| === 1 && |dc| === 1): connected only if at least one shared
 *   orthogonal corner cell is walkable PATH.
 * - Manhattan distance 2 straight: connected only if the intermediate cell is PATH.
 */
export function areCellsDirectlyOpen(grid, r1, c1, r2, c2) {
  if (!Array.isArray(grid) || grid.length === 0) return true
  const dr = r2 - r1
  const dc = c2 - c1
  const absR = Math.abs(dr)
  const absC = Math.abs(dc)
  if (absR === 0 && absC === 0) return true
  if (absR + absC === 1) {
    return grid[r1]?.[c1] === CELL_TYPES.PATH && grid[r2]?.[c2] === CELL_TYPES.PATH
  }
  if (absR === 1 && absC === 1) {
    return (
      grid[r1 + dr]?.[c1] === CELL_TYPES.PATH ||
      grid[r1]?.[c1 + dc] === CELL_TYPES.PATH
    )
  }
  if ((absR === 2 && absC === 0) || (absR === 0 && absC === 2)) {
    const midR = r1 + dr / 2
    const midC = c1 + dc / 2
    return grid[midR]?.[midC] === CELL_TYPES.PATH
  }
  return false
}

/**
 * Resolves exact world-space geometry, collider, floor cutout, and entrance
 * approach bounds for a hiding spot spec.
 */
export function getHidingSpotFootprint(spot, maze) {
  if (!spot || !spot.type) return null
  const cfg = HIDING_SPOT_CONFIG[spot.type]
  const p = cfg?.placement
  if (!p) return null

  let x = spot.x
  let z = spot.z
  if (!Number.isFinite(x) || !Number.isFinite(z)) {
    const cellWorld =
      maze && Number.isInteger(spot.row) && Number.isInteger(spot.col)
        ? gridToWorld(spot.row, spot.col, maze)
        : null
    if (!cellWorld) return null
    x = cellWorld.x
    z = cellWorld.z
  }

  const yaw = Number.isFinite(spot.wallYaw) ? spot.wallYaw : 0
  const halfDepth = Math.max(p.halfDepthBack || 0.4, p.halfDepthFront || 0.4)
  const halfWidth = p.halfWidth || 0.7
  const bodyBox = makeWorldAabbFromObb(x, z, halfWidth, halfDepth, yaw, 'hiding_body')

  let colliderBox = null
  if (p.colliderSpec) {
    const cCenter = localToWorldSpotOffset(
      x,
      z,
      yaw,
      p.colliderSpec.localX || 0,
      p.colliderSpec.localZ || 0
    )
    colliderBox = makeWorldAabbFromObb(
      cCenter.x,
      cCenter.z,
      p.colliderSpec.halfW || halfWidth,
      p.colliderSpec.halfD || halfDepth,
      yaw,
      'hiding_collider'
    )
  }

  let floorCutoutBox = null
  if (spot.type === HIDING_SPOT_TYPES.FLOOR_HATCH) {
    floorCutoutBox = makeWorldAabbFromObb(
      x,
      z,
      p.pitHalfW || 0.56,
      p.pitHalfD || 0.56,
      yaw,
      'floor_hatch_cutout'
    )
  }

  const fallbackEntry = localToWorldSpotOffset(
    x,
    z,
    yaw,
    p.entryLocal?.x || 0,
    p.entryLocal?.z || 0.9
  )
  const entryAnchor = {
    x: Number.isFinite(spot.entryAnchor?.x) ? spot.entryAnchor.x : fallbackEntry.x,
    z: Number.isFinite(spot.entryAnchor?.z) ? spot.entryAnchor.z : fallbackEntry.z,
  }

  const fallbackInterior = localToWorldSpotOffset(
    x,
    z,
    yaw,
    p.interiorLocal?.x || 0,
    p.interiorLocal?.z || 0
  )
  const interiorAnchor = {
    x: Number.isFinite(spot.interiorAnchor?.x) ? spot.interiorAnchor.x : fallbackInterior.x,
    z: Number.isFinite(spot.interiorAnchor?.z) ? spot.interiorAnchor.z : fallbackInterior.z,
  }

  return {
    id: spot.id || `hiding-${spot.type}-${spot.row}-${spot.col}`,
    type: spot.type,
    row: spot.row,
    col: spot.col,
    wallSide: spot.wallSide || null,
    wallYaw: yaw,
    x,
    z,
    bodyBox,
    colliderBox,
    blocksWhenEmpty: Boolean(p.colliderSpec?.blocksWhenEmpty),
    floorCutoutBox,
    entryAnchor,
    interiorAnchor,
    interactRange: cfg.triggerRadius || DEFAULT_HIDING_INTERACT_RANGE,
  }
}

/**
 * Resolves exact world-space colliders (dormant + aftermath), active danger /
 * surge / plume zones, floor cutouts, trigger radius, and interaction anchor
 * for any of the 10 hazard types.
 */
export function getHazardFootprint(hazard, maze) {
  if (!hazard || !hazard.type || !Number.isInteger(hazard.row) || !Number.isInteger(hazard.col)) {
    return null
  }
  const cellCenter = gridToWorld(hazard.row, hazard.col, maze)
  if (!cellCenter) return null

  const baseX = cellCenter.x
  const baseZ = cellCenter.z
  const type = hazard.type

  const colliders = []
  const dangerBoxes = []
  const dangerCircles = []
  let floorCutoutBox = null
  let triggerCenter = { x: baseX, z: baseZ }
  const triggerRadius = HAZARD_DEFAULT_TRIGGER_RADIUS[type] ?? 2.15
  let interactionAnchor = { x: baseX, z: baseZ }
  let waterSurge = null

  if (type === HAZARD_TYPES.CEILING_COLLAPSE) {
    const yaw = Number.isFinite(hazard.collapseYaw) ? hazard.collapseYaw : 0
    const ox = Number(hazard.localPatchOffset?.x) || 0
    const oz = Number(hazard.localPatchOffset?.z) || 0
    const cx = baseX + ox
    const cz = baseZ + oz
    const hw = Number.isFinite(hazard.rubbleHalfW) ? hazard.rubbleHalfW : 1.84
    const hd = Number.isFinite(hazard.rubbleHalfD) ? hazard.rubbleHalfD : 3.0
    const rubCenterLz = Number.isFinite(hazard.rubbleCenterLocalZ) ? hazard.rubbleCenterLocalZ : 0
    const rubCenter = localToWorld(cx, cz, yaw, 0, rubCenterLz)
    colliders.push(makeWorldAabbFromObb(rubCenter.x, rubCenter.z, hw, hd, yaw, 'ceiling_rubble'))
    const dHw = Number.isFinite(hazard.dangerHalfW) ? hazard.dangerHalfW : 2.0
    const dMinZ = Number.isFinite(hazard.dangerMinLocalZ) ? hazard.dangerMinLocalZ : -3.4
    const dMaxZ = Number.isFinite(hazard.dangerMaxLocalZ) ? hazard.dangerMaxLocalZ : 3.4
    const dCenterLz = (dMinZ + dMaxZ) * 0.5
    const dHd = (dMaxZ - dMinZ) * 0.5
    const dCenter = localToWorld(cx, cz, yaw, 0, dCenterLz)
    dangerBoxes.push(makeWorldAabbFromObb(dCenter.x, dCenter.z, dHw, dHd, yaw, 'ceiling_drop'))
    triggerCenter = { x: cx, z: cz }
    interactionAnchor = { x: cx, z: cz }
  } else if (type === HAZARD_TYPES.ROTTEN_FURNITURE_COLLAPSE) {
    const yaw = Number.isFinite(hazard.wallYaw) ? hazard.wallYaw : 0
    const lat = Number.isFinite(hazard.lateralOffset) ? hazard.lateralOffset : 0
    const upCenter = localToWorld(baseX, baseZ, yaw, lat, -1.73)
    const fallLocalZ = Number.isFinite(hazard.fallenLocalZ) ? hazard.fallenLocalZ : 0.21
    const fallCenter = localToWorld(baseX, baseZ, yaw, lat, fallLocalZ)
    const clearedLocalZ = Number.isFinite(hazard.clearedLocalZ) ? hazard.clearedLocalZ : -1.73
    const clearedCenter = localToWorld(baseX, baseZ, yaw, lat, clearedLocalZ)
    const upHalfW = Number.isFinite(hazard.uprightHalfW) ? hazard.uprightHalfW : 2.6
    const upHalfD = Number.isFinite(hazard.uprightHalfD) ? hazard.uprightHalfD : 0.23
    const aftHalfW = Number.isFinite(hazard.aftermathHalfW) ? hazard.aftermathHalfW : upHalfW
    const aftHalfD = Number.isFinite(hazard.aftermathHalfD) ? hazard.aftermathHalfD : 1.47
    const clrHalfD = Number.isFinite(hazard.clearedHalfD) ? hazard.clearedHalfD : 0.25
    colliders.push(
      makeWorldAabbFromObb(upCenter.x, upCenter.z, upHalfW, upHalfD, yaw, 'furniture_dormant'),
      makeWorldAabbFromObb(fallCenter.x, fallCenter.z, aftHalfW, aftHalfD, yaw, 'furniture_aftermath'),
      makeWorldAabbFromObb(clearedCenter.x, clearedCenter.z, upHalfW, clrHalfD, yaw, 'furniture_cleared')
    )
    const dMinX = Number.isFinite(hazard.dangerMinLocalX) ? hazard.dangerMinLocalX : -3.15
    const dMaxX = Number.isFinite(hazard.dangerMaxLocalX) ? hazard.dangerMaxLocalX : 3.15
    const dHalfD = Number.isFinite(hazard.dangerHalfD) ? hazard.dangerHalfD : 2.0
    const dCenterLx = (dMinX + dMaxX) * 0.5
    const dHalfW = (dMaxX - dMinX) * 0.5
    const dCenter = localToWorld(baseX, baseZ, yaw, dCenterLx, 0)
    dangerBoxes.push(makeWorldAabbFromObb(dCenter.x, dCenter.z, dHalfW, dHalfD, yaw, 'furniture_tip'))
    const impX = baseX + (Number(hazard.localImpactOffset?.x) || (fallCenter.x - baseX))
    const impZ = baseZ + (Number(hazard.localImpactOffset?.z) || (fallCenter.z - baseZ))
    triggerCenter = { x: impX, z: impZ }
    interactionAnchor = { x: impX, z: impZ }
  } else if (type === HAZARD_TYPES.FALLING_PIPES_FIXTURES) {
    const yaw = Number.isFinite(hazard.pipeYaw) ? hazard.pipeYaw : 0
    const impX = baseX + (Number(hazard.localImpactOffset?.x) || 0)
    const impZ = baseZ + (Number(hazard.localImpactOffset?.z) || 0)
    colliders.push(
      makeWorldAabbFromObb(
        impX,
        impZ,
        Number.isFinite(hazard.aftermathHalfW) ? hazard.aftermathHalfW : 1.92,
        Number.isFinite(hazard.aftermathHalfD) ? hazard.aftermathHalfD : 0.24,
        yaw,
        'fallen_pipe'
      )
    )
    dangerBoxes.push(
      makeWorldAabbFromObb(
        impX,
        impZ,
        Number.isFinite(hazard.dangerHalfW) ? hazard.dangerHalfW : 1.92,
        Number.isFinite(hazard.dangerHalfD) ? hazard.dangerHalfD : 0.68,
        yaw,
        'falling_pipe_zone'
      )
    )
    triggerCenter = { x: impX, z: impZ }
    interactionAnchor = { x: impX, z: impZ }
  } else if (type === HAZARD_TYPES.STEAM_PIPE_BURST) {
    const yaw = Number.isFinite(hazard.steamYaw) ? hazard.steamYaw : 0
    const centerLx = Number.isFinite(hazard.dangerCenterLocalX) ? hazard.dangerCenterLocalX : 0.12
    const halfW = Number.isFinite(hazard.dangerHalfW) ? hazard.dangerHalfW : 1.28
    const minLz = Number.isFinite(hazard.dangerMinLocalZ) ? hazard.dangerMinLocalZ : -2.0
    const maxLz = Number.isFinite(hazard.dangerMaxLocalZ) ? hazard.dangerMaxLocalZ : 2.0
    dangerBoxes.push(
      makeWorldAabbFromLocalRect(
        baseX,
        baseZ,
        yaw,
        centerLx - halfW,
        centerLx + halfW,
        minLz,
        maxLz,
        'steam_plume'
      )
    )
    const valveX = baseX + (Number(hazard.localValveOffset?.x) || 0)
    const valveZ = baseZ + (Number(hazard.localValveOffset?.z) || 0)
    const impX = baseX + (Number(hazard.localImpactOffset?.x) || 0)
    const impZ = baseZ + (Number(hazard.localImpactOffset?.z) || 0)
    triggerCenter = { x: impX, z: impZ }
    interactionAnchor = { x: valveX, z: valveZ }
  } else if (type === HAZARD_TYPES.EXPOSED_ELECTRICAL_WIRING) {
    const disX = baseX + (Number(hazard.localDischargeOffset?.x) || 0)
    const disZ = baseZ + (Number(hazard.localDischargeOffset?.z) || 0)
    const brkX = baseX + (Number(hazard.localBreakerOffset?.x) || 0)
    const brkZ = baseZ + (Number(hazard.localBreakerOffset?.z) || 0)
    const isCeiling = hazard.mountType === 'ceiling'
    const yaw = isCeiling ? 0 : Number.isFinite(hazard.wallYaw) ? hazard.wallYaw : 0
    const minLx = Number.isFinite(hazard.dangerMinLocalX) ? hazard.dangerMinLocalX : -2.0
    const maxLx = Number.isFinite(hazard.dangerMaxLocalX) ? hazard.dangerMaxLocalX : 2.0
    const minLz = Number.isFinite(hazard.dangerMinLocalZ) ? hazard.dangerMinLocalZ : -2.0
    const maxLz = Number.isFinite(hazard.dangerMaxLocalZ)
      ? hazard.dangerMaxLocalZ
      : isCeiling
        ? 2.0
        : 0.0
    dangerBoxes.push(
      makeWorldAabbFromLocalRect(
        baseX,
        baseZ,
        yaw,
        minLx,
        maxLx,
        minLz,
        maxLz,
        'electrical_tile'
      )
    )
    triggerCenter = { x: disX, z: disZ }
    interactionAnchor = { x: brkX, z: brkZ }
  } else if (type === HAZARD_TYPES.COLLAPSING_FLOOR_GRATE) {
    const yaw = Number.isFinite(hazard.grateYaw) ? hazard.grateYaw : 0
    const ox = Number(hazard.localPitOffset?.x) || 0
    const oz = Number(hazard.localPitOffset?.z) || 0
    const cx = baseX + ox
    const cz = baseZ + oz
    const frameW = Number.isFinite(hazard.frameOuterHalfW) ? hazard.frameOuterHalfW : 0.67
    const frameD = Number.isFinite(hazard.frameOuterHalfD) ? hazard.frameOuterHalfD : 0.73
    const colW = Number.isFinite(hazard.aftermathHalfW) ? hazard.aftermathHalfW : 0.62
    const colD = Number.isFinite(hazard.aftermathHalfD) ? hazard.aftermathHalfD : 0.68
    floorCutoutBox = makeWorldAabbFromObb(cx, cz, frameW, frameD, yaw, 'floor_grate_cutout')
    colliders.push(makeWorldAabbFromObb(cx, cz, colW, colD, yaw, 'floor_grate_pit'))
    dangerBoxes.push(makeWorldAabbFromObb(cx, cz, frameW, frameD, yaw, 'floor_grate_danger'))
    triggerCenter = { x: cx, z: cz }
    interactionAnchor = { x: cx, z: cz }
  } else if (type === HAZARD_TYPES.WALL_COLLAPSE) {
    const yaw = Number.isFinite(hazard.wallYaw) ? hazard.wallYaw : 0
    const rubbleCenter = localToWorld(baseX, baseZ, yaw, 0, -1.42)
    colliders.push(
      makeWorldAabbFromObb(
        rubbleCenter.x,
        rubbleCenter.z,
        Number.isFinite(hazard.aftermathHalfW) ? hazard.aftermathHalfW : 1.08,
        Number.isFinite(hazard.aftermathHalfD) ? hazard.aftermathHalfD : 0.58,
        yaw,
        'wall_collapse_rubble'
      )
    )
    dangerBoxes.push(
      makeWorldAabbFromLocalRect(baseX, baseZ, yaw, -1.14, 1.14, -2.04, -0.76, 'wall_collapse_zone')
    )
    const impX = baseX + (Number(hazard.localImpactOffset?.x) || (rubbleCenter.x - baseX))
    const impZ = baseZ + (Number(hazard.localImpactOffset?.z) || (rubbleCenter.z - baseZ))
    triggerCenter = { x: impX, z: impZ }
    interactionAnchor = { x: rubbleCenter.x, z: rubbleCenter.z }
  } else if (type === HAZARD_TYPES.FALLING_WATER_TANK) {
    const yaw = Number.isFinite(hazard.tankYaw) ? hazard.tankYaw : 0
    const sideSign = Number.isFinite(hazard.sideSign) && hazard.sideSign !== 0 ? Math.sign(hazard.sideSign) : 1
    const fallenCenter = localToWorld(baseX, baseZ, yaw, sideSign * 0.86, -0.36)
    colliders.push(
      makeWorldAabbFromObb(
        fallenCenter.x,
        fallenCenter.z,
        Number.isFinite(hazard.aftermathHalfW) ? hazard.aftermathHalfW : 0.45,
        Number.isFinite(hazard.aftermathHalfD) ? hazard.aftermathHalfD : 0.7,
        yaw,
        'fallen_water_tank'
      )
    )
    dangerCircles.push({
      x: baseX,
      z: baseZ,
      radius: HAZARD_DEFAULT_DANGER_RADIUS[type],
      label: 'water_tank_drop',
    })
    const flowDir = hazard.flowDir || { x: Math.sin(yaw), z: Math.cos(yaw) }
    const surgeLength = Number.isFinite(hazard.surgeLength) ? hazard.surgeLength : 2.55
    const surgeHalfWidth = Number.isFinite(hazard.surgeHalfWidth) ? hazard.surgeHalfWidth : 1.05
    waterSurge = {
      originX: baseX,
      originZ: baseZ,
      flowDirX: flowDir.x,
      flowDirZ: flowDir.z,
      surgeLength,
      surgeHalfWidth,
    }
    dangerBoxes.push(
      makeWorldAabbFromLocalRect(
        baseX,
        baseZ,
        yaw,
        -surgeHalfWidth,
        surgeHalfWidth,
        -0.4,
        surgeLength,
        'water_surge_corridor'
      )
    )
    triggerCenter = { x: baseX, z: baseZ }
    interactionAnchor = { x: fallenCenter.x, z: fallenCenter.z }
  } else if (type === HAZARD_TYPES.FALLING_SUSPENDED_MACHINERY) {
    const yaw = Number.isFinite(hazard.machineryYaw) ? hazard.machineryYaw : 0
    const sideSign = Number.isFinite(hazard.sideSign) && hazard.sideSign !== 0 ? Math.sign(hazard.sideSign) : 1
    const fallenCenter = localToWorld(baseX, baseZ, yaw, sideSign * 0.96, 0.68)
    const afterYaw = yaw + (Number.isFinite(hazard.aftermathYawOffset) ? hazard.aftermathYawOffset : sideSign * 1.48)
    colliders.push(
      makeWorldAabbFromObb(
        fallenCenter.x,
        fallenCenter.z,
        Number.isFinite(hazard.aftermathHalfW) ? hazard.aftermathHalfW : 0.46,
        Number.isFinite(hazard.aftermathHalfD) ? hazard.aftermathHalfD : 0.31,
        afterYaw,
        'fallen_machinery'
      )
    )
    const impX = baseX + (Number(hazard.localImpactOffset?.x) || 0)
    const impZ = baseZ + (Number(hazard.localImpactOffset?.z) || 0)
    dangerCircles.push({
      x: impX,
      z: impZ,
      radius: HAZARD_DEFAULT_DANGER_RADIUS[type],
      label: 'machinery_swing_impact',
    })
    triggerCenter = { x: baseX, z: baseZ }
    interactionAnchor = { x: fallenCenter.x, z: fallenCenter.z }
  } else if (type === HAZARD_TYPES.VENTILATION_DUCT_COLLAPSE) {
    const yaw = Number.isFinite(hazard.ductYaw) ? hazard.ductYaw : 0
    const sideSign = Number.isFinite(hazard.sideSign) && hazard.sideSign !== 0 ? Math.sign(hazard.sideSign) : 1
    const fallenCenter = localToWorld(baseX, baseZ, yaw, sideSign * 1.12, 0.62)
    const afterYaw = yaw + (Number.isFinite(hazard.aftermathYawOffset) ? hazard.aftermathYawOffset : sideSign * 0.14)
    colliders.push(
      makeWorldAabbFromObb(
        fallenCenter.x,
        fallenCenter.z,
        Number.isFinite(hazard.aftermathHalfW) ? hazard.aftermathHalfW : 0.36,
        Number.isFinite(hazard.aftermathHalfD) ? hazard.aftermathHalfD : 0.91,
        afterYaw,
        'fallen_duct'
      )
    )
    const impX = baseX + (Number(hazard.localImpactOffset?.x) || 0)
    const impZ = baseZ + (Number(hazard.localImpactOffset?.z) || 0)
    dangerCircles.push({
      x: impX,
      z: impZ,
      radius: HAZARD_DEFAULT_DANGER_RADIUS[type],
      label: 'duct_drop_impact',
    })
    triggerCenter = { x: baseX, z: baseZ }
    interactionAnchor = { x: fallenCenter.x, z: fallenCenter.z }
  }

  return {
    id: hazard.id || `hazard-${type}-${hazard.row}-${hazard.col}`,
    type,
    row: hazard.row,
    col: hazard.col,
    cellCenter,
    colliders,
    dangerBoxes,
    dangerCircles,
    floorCutoutBox,
    triggerCenter,
    triggerRadius,
    interactionAnchor,
    waterSurge,
  }
}

/**
 * Evaluates all geometric, entrance, danger-zone, trigger, and interaction
 * coexistence constraints between one hazard and one hiding spot.
 *
 * Returns `{ conflict: false, reason: null }` when both can safely coexist,
 * or `{ conflict: true, reason, category, detail }` otherwise.
 */
export function checkHazardHidingConflict(hazard, hidingSpot, maze) {
  if (!hazard || !hidingSpot) {
    return { conflict: false, reason: null, category: null }
  }

  const hRow = hazard.row
  const hCol = hazard.col
  const sRow = hidingSpot.row
  const sCol = hidingSpot.col

  // Rule 1: Never occupy the same grid cell
  if (
    Number.isInteger(hRow) &&
    Number.isInteger(hCol) &&
    Number.isInteger(sRow) &&
    Number.isInteger(sCol) &&
    hRow === sRow &&
    hCol === sCol
  ) {
    return {
      conflict: true,
      reason: 'same_cell_overlap',
      category: 'same_cell',
      detail: `Hazard ${hazard.type} and hiding spot ${hidingSpot.type} share cell (${hRow},${hCol})`,
    }
  }

  // Fast spatial rejection: beyond 2 cells apart (> 8m), footprints cannot interact
  if (
    Number.isInteger(hRow) &&
    Number.isInteger(hCol) &&
    Number.isInteger(sRow) &&
    Number.isInteger(sCol)
  ) {
    const manhattan = Math.abs(hRow - sRow) + Math.abs(hCol - sCol)
    if (manhattan > 2) {
      return { conflict: false, reason: null, category: null }
    }
    // If a solid maze wall completely separates the two cells, they cannot physically interact
    if (maze?.grid && !areCellsDirectlyOpen(maze.grid, hRow, hCol, sRow, sCol)) {
      return { conflict: false, reason: null, category: null }
    }
  }

  const hFoot = getHazardFootprint(hazard, maze)
  const sFoot = getHidingSpotFootprint(hidingSpot, maze)
  if (!hFoot || !sFoot) {
    return { conflict: false, reason: null, category: null }
  }

  // Rule 2: Floor cutout overlap (collapsing_floor_grate vs floor_hatch)
  if (hFoot.floorCutoutBox && sFoot.floorCutoutBox) {
    if (aabbsOverlap(hFoot.floorCutoutBox, sFoot.floorCutoutBox, 0.35)) {
      return {
        conflict: true,
        reason: 'floor_cutout_overlap',
        category: 'geometry',
        detail: `Floor grate cutout overlaps floor hatch cutout`,
      }
    }
  }

  // Rule 3: Physical geometry / collider overlap & adjacent passage pinch
  for (let i = 0; i < hFoot.colliders.length; i += 1) {
    const hColBox = hFoot.colliders[i]
    if (aabbsOverlap(hColBox, sFoot.bodyBox, GEOMETRY_OVERLAP_PAD)) {
      return {
        conflict: true,
        reason: 'hazard_collider_overlaps_hiding_body',
        category: 'geometry',
        detail: `Hazard collider ${hColBox.label} overlaps hiding spot ${sFoot.type}`,
      }
    }
    if (sFoot.colliderBox && aabbsOverlap(hColBox, sFoot.colliderBox, GEOMETRY_OVERLAP_PAD)) {
      return {
        conflict: true,
        reason: 'hazard_collider_overlaps_hiding_collider',
        category: 'geometry',
        detail: `Hazard collider ${hColBox.label} overlaps hiding collider`,
      }
    }

    // Rule 4: Hiding spot entrance must not be blocked by hazard dormant/aftermath colliders
    const entryDist = pointToAabbDistance(sFoot.entryAnchor.x, sFoot.entryAnchor.z, hColBox)
    if (entryDist < ENTRANCE_COLLIDER_CLEARANCE) {
      return {
        conflict: true,
        reason: 'hiding_entrance_obstructed_by_hazard_collider',
        category: 'entrance',
        detail: `Hiding entrance is ${entryDist.toFixed(2)}m from ${hColBox.label} (min ${ENTRANCE_COLLIDER_CLEARANCE.toFixed(2)}m)`,
      }
    }

    // Rule 5: Adjacent corridor pinch check between solid hiding collider and solid hazard collider
    if (sFoot.blocksWhenEmpty && sFoot.colliderBox) {
      const gap = aabbToAabbDistance(hColBox, sFoot.colliderBox)
      if (gap < ADJACENT_PASSAGE_MIN_CLEARANCE) {
        // Verify whether they pinch the same corridor lane (within shared cell-edge span)
        const alignedX = Math.abs(hColBox.cx - sFoot.colliderBox.cx) < CELL_SIZE * 0.75
        const alignedZ = Math.abs(hColBox.cz - sFoot.colliderBox.cz) < CELL_SIZE * 0.75
        if (alignedX && alignedZ) {
          return {
            conflict: true,
            reason: 'adjacent_passage_pinched',
            category: 'clearance',
            detail: `Gap ${gap.toFixed(2)}m between ${hColBox.label} and ${sFoot.type} < ${ADJACENT_PASSAGE_MIN_CLEARANCE.toFixed(2)}m`,
          }
        }
      }
    }
  }

  // Rule 6: Hazard active danger / surge / plume zones must not intrude on hiding body or entrance
  for (let i = 0; i < hFoot.dangerBoxes.length; i += 1) {
    const dBox = hFoot.dangerBoxes[i]
    if (aabbsOverlap(dBox, sFoot.bodyBox, 0.25)) {
      return {
        conflict: true,
        reason: 'hazard_danger_zone_overlaps_hiding_body',
        category: 'danger_zone',
        detail: `Danger zone ${dBox.label} intrudes into ${sFoot.type} body`,
      }
    }
    const entryDist = pointToAabbDistance(sFoot.entryAnchor.x, sFoot.entryAnchor.z, dBox)
    if (entryDist < ENTRANCE_DANGER_CLEARANCE) {
      return {
        conflict: true,
        reason: 'hazard_danger_zone_overlaps_hiding_entrance',
        category: 'danger_zone',
        detail: `Danger zone ${dBox.label} is ${entryDist.toFixed(2)}m from hiding entrance`,
      }
    }
  }

  for (let i = 0; i < hFoot.dangerCircles.length; i += 1) {
    const dc = hFoot.dangerCircles[i]
    const bodyDist = pointToAabbDistance(dc.x, dc.z, sFoot.bodyBox)
    if (bodyDist < dc.radius + 0.15) {
      return {
        conflict: true,
        reason: 'hazard_danger_radius_overlaps_hiding_body',
        category: 'danger_zone',
        detail: `Danger radius ${dc.label} reaches ${sFoot.type} body`,
      }
    }
    const entryDist = Math.hypot(sFoot.entryAnchor.x - dc.x, sFoot.entryAnchor.z - dc.z)
    if (entryDist < dc.radius + ENTRANCE_DANGER_CLEARANCE) {
      return {
        conflict: true,
        reason: 'hazard_danger_radius_overlaps_hiding_entrance',
        category: 'danger_zone',
        detail: `Danger radius ${dc.label} intrudes into hiding entrance`,
      }
    }
  }

  // Rule 7: Directional water surge safety margin when flowing directly toward an adjacent hiding spot
  if (hFoot.waterSurge) {
    const { originX, originZ, flowDirX, flowDirZ, surgeLength, surgeHalfWidth } = hFoot.waterSurge
    const entryDx = sFoot.entryAnchor.x - originX
    const entryDz = sFoot.entryAnchor.z - originZ
    const along = entryDx * flowDirX + entryDz * flowDirZ
    const perp = Math.abs(entryDx * -flowDirZ + entryDz * flowDirX)
    if (
      along >= -0.25 &&
      along <= surgeLength + PLAYER_RADIUS + 0.15 &&
      perp <= surgeHalfWidth + PLAYER_RADIUS * 0.5
    ) {
      return {
        conflict: true,
        reason: 'water_surge_reaches_hiding_entrance',
        category: 'danger_zone',
        detail: `Water surge (${surgeLength}m) reaches hiding entrance at along=${along.toFixed(2)}m`,
      }
    }
  }

  // Rule 8: Standing at hiding spot entrance must NOT involuntarily trigger an adjacent open-corridor hazard
  const trigDist = Math.hypot(
    sFoot.entryAnchor.x - hFoot.triggerCenter.x,
    sFoot.entryAnchor.z - hFoot.triggerCenter.z
  )
  if (trigDist < hFoot.triggerRadius + 0.12) {
    return {
      conflict: true,
      reason: 'hiding_entrance_triggers_adjacent_hazard',
      category: 'entrance',
      detail: `Hiding entrance is ${trigDist.toFixed(2)}m from ${hFoot.type} trigger (radius ${hFoot.triggerRadius}m)`,
    }
  }

  // Rule 9: Hazard interaction anchor (steam valve, electrical breaker, clearable rubble)
  // must not be blocked by the hiding spot collider or overlap hiding entrance prompt zone
  const hInter = hFoot.interactionAnchor
  const interToBody = pointToAabbDistance(hInter.x, hInter.z, sFoot.bodyBox)
  if (interToBody < INTERACTION_COLLIDER_CLEARANCE) {
    return {
      conflict: true,
      reason: 'hazard_interaction_obstructed_by_hiding_spot',
      category: 'interaction',
      detail: `Hazard interaction anchor is ${interToBody.toFixed(2)}m from ${sFoot.type} body`,
    }
  }
  const interToEntry = Math.hypot(
    hInter.x - sFoot.entryAnchor.x,
    hInter.z - sFoot.entryAnchor.z
  )
  if (interToEntry < INTERACTION_PROMPT_MIN_SEPARATION) {
    return {
      conflict: true,
      reason: 'hazard_interaction_conflicts_with_hiding_entrance',
      category: 'interaction',
      detail: `Hazard interaction anchor and hiding entrance are only ${interToEntry.toFixed(2)}m apart`,
    }
  }

  return { conflict: false, reason: null, category: null }
}

/**
 * Checks one hiding spot candidate against an array of existing hazards.
 */
export function findHazardConflictForHidingSpot(hidingSpot, hazards, maze) {
  if (!hidingSpot || !Array.isArray(hazards) || hazards.length === 0) {
    return { conflict: false, reason: null, category: null, hazard: null }
  }
  for (let i = 0; i < hazards.length; i += 1) {
    const hazard = hazards[i]
    if (!hazard) continue
    const res = checkHazardHidingConflict(hazard, hidingSpot, maze)
    if (res.conflict) {
      return { ...res, hazard }
    }
  }
  return { conflict: false, reason: null, category: null, hazard: null }
}

/**
 * Checks one hazard candidate against an array of existing hiding spots.
 */
export function findHidingSpotConflictForHazard(hazard, hidingSpots, maze) {
  if (!hazard || !Array.isArray(hidingSpots) || hidingSpots.length === 0) {
    return { conflict: false, reason: null, category: null, hidingSpot: null }
  }
  for (let i = 0; i < hidingSpots.length; i += 1) {
    const spot = hidingSpots[i]
    if (!spot) continue
    const res = checkHazardHidingConflict(hazard, spot, maze)
    if (res.conflict) {
      return { ...res, hidingSpot: spot }
    }
  }
  return { conflict: false, reason: null, category: null, hidingSpot: null }
}

/**
 * Full cross-system placement coexistence audit for a generated maze.
 * Verifies every hazard against every hiding spot, verifies start/exit/keycard/
 * collectible/enemy exclusions, verifies maze solvability, and summarizes
 * combined shortfalls without masking missing placements.
 */
export function auditHazardHidingCoexistence(maze, options = {}) {
  const hazards = Array.isArray(options.hazards)
    ? options.hazards
    : Array.isArray(maze?.hazards)
      ? maze.hazards
      : []
  const hidingSpots = Array.isArray(options.hidingSpots)
    ? options.hidingSpots
    : Array.isArray(maze?.hidingSpots)
      ? maze.hidingSpots
      : []

  const conflicts = []
  let sameCellConflicts = 0
  let geometryConflicts = 0
  let entranceConflicts = 0
  let dangerZoneConflicts = 0
  let interactionConflicts = 0
  let clearanceConflicts = 0

  for (let i = 0; i < hazards.length; i += 1) {
    const h = hazards[i]
    if (!h) continue
    for (let j = 0; j < hidingSpots.length; j += 1) {
      const s = hidingSpots[j]
      if (!s) continue
      const res = checkHazardHidingConflict(h, s, maze)
      if (res.conflict) {
        conflicts.push({
          hazardId: h.id || null,
          hazardType: h.type,
          hazardCell: { row: h.row, col: h.col },
          hidingSpotId: s.id || null,
          hidingSpotType: s.type,
          hidingSpotCell: { row: s.row, col: s.col },
          reason: res.reason,
          category: res.category,
          detail: res.detail || null,
        })
        if (res.category === 'same_cell') sameCellConflicts += 1
        else if (res.category === 'geometry') geometryConflicts += 1
        else if (res.category === 'entrance') entranceConflicts += 1
        else if (res.category === 'danger_zone') dangerZoneConflicts += 1
        else if (res.category === 'interaction') interactionConflicts += 1
        else if (res.category === 'clearance') clearanceConflicts += 1
      }
    }
  }

  const hazardReport =
    options.hazardPlacementReport ??
    options.hazardReport ??
    maze?.hazardPlacementReport ??
    null
  const hidingReport =
    options.hidingSpotPlacementReport ??
    options.hidingReport ??
    maze?.hidingSpotPlacementReport ??
    null
  const capacityPlan =
    options.capacityPlan ?? maze?.hazardHidingCapacityPlan ?? null

  const hazardShortfallsByType = hazardReport?.missingByType
    ? { ...hazardReport.missingByType }
    : {}
  const hidingShortfallsByType = hidingReport?.missingByType
    ? { ...hidingReport.missingByType }
    : {}
  const hazardShortfallTotal = hazardReport?.missingTotal ?? 0
  const hidingShortfallTotal = hidingReport?.missingTotal ?? 0
  const combinedShortfallTotal = hazardShortfallTotal + hidingShortfallTotal

  const shortfallReasonSet = new Set()
  if (combinedShortfallTotal > 0 && capacityPlan?.reason) {
    shortfallReasonSet.add(capacityPlan.reason)
  }
  if (Array.isArray(hazardReport?.failures)) {
    for (let i = 0; i < hazardReport.failures.length; i += 1) {
      const reason = hazardReport.failures[i]?.reason
      if (reason) shortfallReasonSet.add(reason)
    }
  }
  if (Array.isArray(hidingReport?.failures)) {
    for (let i = 0; i < hidingReport.failures.length; i += 1) {
      const reason = hidingReport.failures[i]?.reason
      if (reason) shortfallReasonSet.add(reason)
    }
  }
  const shortfallReasons = Array.from(shortfallReasonSet)

  const mazeValidation =
    maze?.grid && maze?.start && maze?.exit
      ? validateMaze({ grid: maze.grid, start: maze.start, exit: maze.exit })
      : { valid: false }

  const hazardSatisfied = hazardReport ? Boolean(hazardReport.fullySatisfied) : true
  const hidingSatisfied = hidingReport ? Boolean(hidingReport.fullySatisfied) : true

  return {
    valid: conflicts.length === 0 && Boolean(mazeValidation.valid),
    solvable: Boolean(mazeValidation.valid),
    hazardCount: hazards.length,
    hidingSpotCount: hidingSpots.length,
    conflictCount: conflicts.length,
    sameCellConflicts,
    geometryConflicts,
    entranceConflicts,
    dangerZoneConflicts,
    interactionConflicts,
    clearanceConflicts,
    conflicts,
    hazardShortfallTotal,
    hidingShortfallTotal,
    combinedShortfallTotal,
    hazardShortfallsByType,
    hidingShortfallsByType,
    shortfallReasons,
    coexistenceRejections: {
      hazard: hazardReport?.coexistenceRejections ?? 0,
      hiding: hidingReport?.coexistenceRejections ?? 0,
    },
    capacityConstrained: Boolean(capacityPlan?.capacityConstrained),
    insufficientForCombinedMinimums: Boolean(
      capacityPlan?.insufficientForCombinedMinimums
    ),
    hadShortfall: combinedShortfallTotal > 0,
    fullySatisfied:
      conflicts.length === 0 &&
      Boolean(mazeValidation.valid) &&
      hazardSatisfied &&
      hidingSatisfied &&
      combinedShortfallTotal === 0,
  }
}

function clampVal(v, min, max) {
  return v < min ? min : v > max ? max : v
}

function computeLargestFreeInterval1D(spanMin, spanMax, intervals) {
  if (spanMax <= spanMin) return 0
  if (!intervals || intervals.length === 0) return spanMax - spanMin
  const sorted = intervals.slice().sort((a, b) => a[0] - b[0])
  let cursor = spanMin
  let maxGap = 0
  for (let i = 0; i < sorted.length; i += 1) {
    const s = clampVal(sorted[i][0], spanMin, spanMax)
    const e = clampVal(sorted[i][1], spanMin, spanMax)
    if (s > cursor) {
      const gap = s - cursor
      if (gap > maxGap) maxGap = gap
    }
    if (e > cursor) cursor = e
  }
  if (spanMax > cursor) {
    const gap = spanMax - cursor
    if (gap > maxGap) maxGap = gap
  }
  return maxGap
}

function minDistanceFromPointToFootprint(px, pz, foot) {
  let minColliderDist = Infinity
  for (let i = 0; i < foot.colliders.length; i += 1) {
    const d = pointToAabbDistance(px, pz, foot.colliders[i])
    if (d < minColliderDist) minColliderDist = d
  }

  let minDangerDist = Infinity
  for (let i = 0; i < foot.dangerBoxes.length; i += 1) {
    const d = pointToAabbDistance(px, pz, foot.dangerBoxes[i])
    if (d < minDangerDist) minDangerDist = d
  }
  for (let i = 0; i < foot.dangerCircles.length; i += 1) {
    const dc = foot.dangerCircles[i]
    const d = Math.max(0, Math.hypot(px - dc.x, pz - dc.z) - dc.radius)
    if (d < minDangerDist) minDangerDist = d
  }
  if (foot.waterSurge) {
    const { originX, originZ, flowDirX, flowDirZ, surgeLength, surgeHalfWidth } = foot.waterSurge
    const dx = px - originX
    const dz = pz - originZ
    const along = dx * flowDirX + dz * flowDirZ
    const perp = Math.abs(dx * -flowDirZ + dz * flowDirX)
    const alongDist = along < -0.4 ? -0.4 - along : along > surgeLength ? along - surgeLength : 0
    const perpDist = Math.max(0, perp - surgeHalfWidth)
    const surgeDist = Math.hypot(alongDist, perpDist)
    if (surgeDist < minDangerDist) minDangerDist = surgeDist
  }

  const triggerDist = Math.hypot(px - foot.triggerCenter.x, pz - foot.triggerCenter.z)
  return { minColliderDist, minDangerDist, triggerDist }
}

function minGapBetweenDangerShapes(footA, footB) {
  let minGap = Infinity

  for (let i = 0; i < footA.dangerBoxes.length; i += 1) {
    const bA = footA.dangerBoxes[i]
    for (let j = 0; j < footB.dangerBoxes.length; j += 1) {
      const d = aabbToAabbDistance(bA, footB.dangerBoxes[j])
      if (d < minGap) minGap = d
    }
    for (let j = 0; j < footB.dangerCircles.length; j += 1) {
      const cB = footB.dangerCircles[j]
      const d = Math.max(0, pointToAabbDistance(cB.x, cB.z, bA) - cB.radius)
      if (d < minGap) minGap = d
    }
  }

  for (let i = 0; i < footA.dangerCircles.length; i += 1) {
    const cA = footA.dangerCircles[i]
    for (let j = 0; j < footB.dangerBoxes.length; j += 1) {
      const d = Math.max(0, pointToAabbDistance(cA.x, cA.z, footB.dangerBoxes[j]) - cA.radius)
      if (d < minGap) minGap = d
    }
    for (let j = 0; j < footB.dangerCircles.length; j += 1) {
      const cB = footB.dangerCircles[j]
      const d = Math.max(0, Math.hypot(cA.x - cB.x, cA.z - cB.z) - cA.radius - cB.radius)
      if (d < minGap) minGap = d
    }
  }

  return minGap
}

function validateNonSealingColliderCellClearance(maze, hFoot, hazardSpec, minClearance = ADJACENT_PASSAGE_MIN_CLEARANCE) {
  if (
    !maze?.grid ||
    !hFoot ||
    !hazardSpec ||
    isCorridorSealingHazardType(hazardSpec.type) ||
    hazardSpec.type === HAZARD_TYPES.FALLING_PIPES_FIXTURES ||
    hFoot.colliders.length === 0
  ) {
    return { valid: true, reason: null }
  }

  const grid = maze.grid
  const rows = grid.length
  const cols = grid[0]?.length || 0
  const row = hazardSpec.row
  const col = hazardSpec.col
  if (cols === 0 || grid[row]?.[col] !== CELL_TYPES.PATH) {
    return { valid: false, reason: 'non_walkable_cell' }
  }

  const originX = -(cols * CELL_SIZE) / 2
  const originZ = -(rows * CELL_SIZE) / 2
  const cellMinX = originX + col * CELL_SIZE
  const cellMaxX = cellMinX + CELL_SIZE
  const cellMinZ = originZ + row * CELL_SIZE
  const cellMaxZ = cellMinZ + CELL_SIZE

  const openN = grid[row - 1]?.[col] === CELL_TYPES.PATH
  const openS = grid[row + 1]?.[col] === CELL_TYPES.PATH
  const openW = grid[row]?.[col - 1] === CELL_TYPES.PATH
  const openE = grid[row]?.[col + 1] === CELL_TYPES.PATH
  const openCount = (openN ? 1 : 0) + (openS ? 1 : 0) + (openW ? 1 : 0) + (openE ? 1 : 0)

  const wallPenetrationTolerance = 0.08
  const xIntervals = []
  const zIntervals = []

  for (let i = 0; i < hFoot.colliders.length; i += 1) {
    const colBox = hFoot.colliders[i]
    if (!openW && colBox.minX < cellMinX - wallPenetrationTolerance) {
      return { valid: false, reason: 'aftermath_collider_wall_overlap' }
    }
    if (!openE && colBox.maxX > cellMaxX + wallPenetrationTolerance) {
      return { valid: false, reason: 'aftermath_collider_wall_overlap' }
    }
    if (!openN && colBox.minZ < cellMinZ - wallPenetrationTolerance) {
      return { valid: false, reason: 'aftermath_collider_wall_overlap' }
    }
    if (!openS && colBox.maxZ > cellMaxZ + wallPenetrationTolerance) {
      return { valid: false, reason: 'aftermath_collider_wall_overlap' }
    }
    xIntervals.push([colBox.minX, colBox.maxX])
    zIntervals.push([colBox.minZ, colBox.maxZ])
  }

  const clearanceX = computeLargestFreeInterval1D(cellMinX, cellMaxX, xIntervals)
  const clearanceZ = computeLargestFreeInterval1D(cellMinZ, cellMaxZ, zIntervals)

  let minBlockX = cellMaxX
  let maxBlockX = cellMinX
  for (let i = 0; i < xIntervals.length; i += 1) {
    const s = clampVal(xIntervals[i][0], cellMinX, cellMaxX)
    const e = clampVal(xIntervals[i][1], cellMinX, cellMaxX)
    if (s < minBlockX) minBlockX = s
    if (e > maxBlockX) maxBlockX = e
  }
  let minBlockZ = cellMaxZ
  let maxBlockZ = cellMinZ
  for (let i = 0; i < zIntervals.length; i += 1) {
    const s = clampVal(zIntervals[i][0], cellMinZ, cellMaxZ)
    const e = clampVal(zIntervals[i][1], cellMinZ, cellMaxZ)
    if (s < minBlockZ) minBlockZ = s
    if (e > maxBlockZ) maxBlockZ = e
  }
  const gapNorth = Math.max(0, minBlockZ - cellMinZ)
  const gapSouth = Math.max(0, cellMaxZ - maxBlockZ)
  const gapWest = Math.max(0, minBlockX - cellMinX)
  const gapEast = Math.max(0, cellMaxX - maxBlockX)

  let effectiveClearance = Math.max(clearanceX, clearanceZ)
  if (openCount === 1) {
    const openExitGap = openN ? gapNorth : openS ? gapSouth : openW ? gapWest : gapEast
    const sideAxisClearance = openN || openS ? clearanceX : clearanceZ
    effectiveClearance = Math.max(openExitGap, sideAxisClearance)
  } else if ((openN || openS) && !openE && !openW) {
    effectiveClearance = clearanceX
  } else if ((openE || openW) && !openN && !openS) {
    effectiveClearance = clearanceZ
  } else if (openCount === 2) {
    const openZGap = openN ? gapNorth : gapSouth
    const openXGap = openW ? gapWest : gapEast
    effectiveClearance = Math.max(openZGap, openXGap, Math.min(clearanceX, clearanceZ))
  } else if (openCount === 3) {
    let closedOppositeGap = 0
    if (!openN) closedOppositeGap = gapSouth
    else if (!openS) closedOppositeGap = gapNorth
    else if (!openW) closedOppositeGap = gapEast
    else if (!openE) closedOppositeGap = gapWest
    effectiveClearance = Math.max(closedOppositeGap, Math.min(clearanceX, clearanceZ))
  } else if (openCount === 4) {
    effectiveClearance = Math.min(clearanceX, clearanceZ)
  }

  if (effectiveClearance + 1e-4 < minClearance) {
    return { valid: false, reason: 'insufficient_corridor_clearance' }
  }
  return { valid: true, reason: null }
}

/**
 * Evaluates hazard-to-hazard separation, trigger overlap, danger/aftermath overlap,
 * collider passage pinch, and interaction-anchor isolation using runtime footprints.
 */
export function checkHazardHazardConflict(
  hazardA,
  hazardB,
  maze,
  policy = HAZARD_FAIRNESS_POLICY,
  precomputed = null
) {
  if (!hazardA || !hazardB) {
    return { conflict: false, softPenalty: false, reason: null, category: null, bfsDist: Infinity }
  }

  const rA = hazardA.row
  const cA = hazardA.col
  const rB = hazardB.row
  const cB = hazardB.col
  const keyA = `${rA},${cA}`
  const keyB = `${rB},${cB}`

  if (rA === rB && cA === cB) {
    return {
      conflict: true,
      softPenalty: false,
      reason: 'same_cell_overlap',
      category: 'same_cell',
      bfsDist: 0,
    }
  }

  let bfsDist = Number.isFinite(precomputed?.bfsDist) ? precomputed.bfsDist : Infinity
  if (!Number.isFinite(bfsDist) && maze?.grid) {
    if (precomputed?.bfsMapA instanceof Map) {
      const d = precomputed.bfsMapA.get(keyB)
      if (d !== undefined) bfsDist = d
    } else if (precomputed?.bfsMapB instanceof Map) {
      const d = precomputed.bfsMapB.get(keyA)
      if (d !== undefined) bfsDist = d
    } else {
      const manhattan = Math.abs(rA - rB) + Math.abs(cA - cB)
      if (manhattan <= 6) {
        const tmpMap = computeBoundedBfsDistances(maze.grid, rA, cA, 6)
        const d = tmpMap.get(keyB)
        if (d !== undefined) bfsDist = d
      }
    }
  }

  if (Number.isFinite(bfsDist) && bfsDist < policy.minHardBfsDistance) {
    return {
      conflict: true,
      softPenalty: false,
      reason: 'adjacent_open_cell_clustering',
      category: 'spacing',
      bfsDist,
    }
  }

  const bothSealing =
    isCorridorSealingHazardType(hazardA.type) && isCorridorSealingHazardType(hazardB.type)
  if (bothSealing && Number.isFinite(bfsDist) && bfsDist < policy.minBfsDistanceBlockingPair) {
    return {
      conflict: true,
      softPenalty: false,
      reason: 'blocking_hazard_pair_too_close',
      category: 'spacing',
      bfsDist,
    }
  }

  const manhattan = Math.abs(rA - rB) + Math.abs(cA - cB)
  const mayInteractAcrossPath =
    (Number.isFinite(bfsDist) && bfsDist <= 3) ||
    (!Number.isFinite(bfsDist) && maze?.grid && manhattan <= 2 && areCellsDirectlyOpen(maze.grid, rA, cA, rB, cB))

  if (mayInteractAcrossPath) {
    const hFootA = precomputed?.footA || getHazardFootprint(hazardA, maze)
    const hFootB = precomputed?.footB || getHazardFootprint(hazardB, maze)
    if (hFootA && hFootB) {
      // 1. Floor cutout overlap
      if (hFootA.floorCutoutBox && hFootB.floorCutoutBox) {
        if (aabbsOverlap(hFootA.floorCutoutBox, hFootB.floorCutoutBox, 0.35)) {
          return {
            conflict: true,
            softPenalty: false,
            reason: 'floor_cutout_overlap',
            category: 'geometry',
            bfsDist,
          }
        }
      }

      // 2. Collider overlap & adjacent corridor pinch
      const skipPinchA = hazardA.type === HAZARD_TYPES.FALLING_PIPES_FIXTURES
      const skipPinchB = hazardB.type === HAZARD_TYPES.FALLING_PIPES_FIXTURES
      for (let i = 0; i < hFootA.colliders.length; i += 1) {
        const colA = hFootA.colliders[i]
        for (let j = 0; j < hFootB.colliders.length; j += 1) {
          const colB = hFootB.colliders[j]
          if (aabbsOverlap(colA, colB, GEOMETRY_OVERLAP_PAD)) {
            return {
              conflict: true,
              softPenalty: false,
              reason: 'hazard_collider_overlap',
              category: 'geometry',
              bfsDist,
            }
          }
          if (!skipPinchA && !skipPinchB) {
            const gap = aabbToAabbDistance(colA, colB)
            if (gap < policy.minColliderPassageGapMeters) {
              const alignedX = Math.abs(colA.cx - colB.cx) < CELL_SIZE * 0.75
              const alignedZ = Math.abs(colA.cz - colB.cz) < CELL_SIZE * 0.75
              if (alignedX && alignedZ) {
                return {
                  conflict: true,
                  softPenalty: false,
                  reason: 'hazard_collider_passage_pinched',
                  category: 'clearance',
                  bfsDist,
                }
              }
            }
          }
        }
      }

      // 3. Trigger envelope overlap
      const trigCenterDist = Math.hypot(
        hFootA.triggerCenter.x - hFootB.triggerCenter.x,
        hFootA.triggerCenter.z - hFootB.triggerCenter.z
      )
      const hasTriggerLos =
        !maze?.grid ||
        hasLineOfSightInMaze(
          hFootA.triggerCenter.x,
          hFootA.triggerCenter.z,
          hFootB.triggerCenter.x,
          hFootB.triggerCenter.z,
          maze
        )
      if (
        hasTriggerLos &&
        trigCenterDist < hFootA.triggerRadius + hFootB.triggerRadius - policy.minTriggerCenterGapMeters
      ) {
        return {
          conflict: true,
          softPenalty: false,
          reason: 'hazard_trigger_overlap',
          category: 'trigger',
          bfsDist,
        }
      }

      // 4. Danger zone overlap & simultaneous activation envelope (< 3.12m across open LoS/shared corner)
      const dangerGap = minGapBetweenDangerShapes(hFootA, hFootB)
      if (dangerGap < 0.35) {
        return {
          conflict: true,
          softPenalty: false,
          reason: 'hazard_danger_zone_overlap',
          category: 'danger_zone',
          bfsDist,
        }
      }
      const needsSimultaneousLead = bfsDist <= 2 || hasTriggerLos
      if (needsSimultaneousLead && dangerGap < policy.minDangerZoneGapMeters) {
        return {
          conflict: true,
          softPenalty: false,
          reason: 'hazard_danger_trigger_chain_overlap',
          category: 'danger_zone',
          bfsDist,
        }
      }

      // 5. Interaction anchor separation & danger/collider safety
      const interDist = Math.hypot(
        hFootA.interactionAnchor.x - hFootB.interactionAnchor.x,
        hFootA.interactionAnchor.z - hFootB.interactionAnchor.z
      )
      if (interDist < policy.minInteractionAnchorSeparationMeters) {
        return {
          conflict: true,
          softPenalty: false,
          reason: 'interaction_anchor_too_close',
          category: 'interaction',
          bfsDist,
        }
      }

      const dAonB = minDistanceFromPointToFootprint(
        hFootA.interactionAnchor.x,
        hFootA.interactionAnchor.z,
        hFootB
      )
      if (dAonB.minDangerDist < policy.interactionStanceClearanceMeters) {
        return {
          conflict: true,
          softPenalty: false,
          reason: 'interaction_inside_other_danger_zone',
          category: 'interaction',
          bfsDist,
        }
      }
      if (dAonB.minColliderDist < policy.interactionStanceClearanceMeters) {
        return {
          conflict: true,
          softPenalty: false,
          reason: 'interaction_blocked_by_other_collider',
          category: 'interaction',
          bfsDist,
        }
      }
      if (
        dAonB.triggerDist < hFootB.triggerRadius + policy.interactionToOtherTriggerBufferMeters &&
        (!maze?.grid ||
          hasLineOfSightInMaze(
            hFootA.interactionAnchor.x,
            hFootA.interactionAnchor.z,
            hFootB.triggerCenter.x,
            hFootB.triggerCenter.z,
            maze
          ))
      ) {
        return {
          conflict: true,
          softPenalty: false,
          reason: 'interaction_triggers_other_hazard',
          category: 'interaction',
          bfsDist,
        }
      }

      const dBonA = minDistanceFromPointToFootprint(
        hFootB.interactionAnchor.x,
        hFootB.interactionAnchor.z,
        hFootA
      )
      if (dBonA.minDangerDist < policy.interactionStanceClearanceMeters) {
        return {
          conflict: true,
          softPenalty: false,
          reason: 'interaction_inside_other_danger_zone',
          category: 'interaction',
          bfsDist,
        }
      }
      if (dBonA.minColliderDist < policy.interactionStanceClearanceMeters) {
        return {
          conflict: true,
          softPenalty: false,
          reason: 'interaction_blocked_by_other_collider',
          category: 'interaction',
          bfsDist,
        }
      }
      if (
        dBonA.triggerDist < hFootA.triggerRadius + policy.interactionToOtherTriggerBufferMeters &&
        (!maze?.grid ||
          hasLineOfSightInMaze(
            hFootB.interactionAnchor.x,
            hFootB.interactionAnchor.z,
            hFootA.triggerCenter.x,
            hFootA.triggerCenter.z,
            maze
          ))
      ) {
        return {
          conflict: true,
          softPenalty: false,
          reason: 'interaction_triggers_other_hazard',
          category: 'interaction',
          bfsDist,
        }
      }
    }
  }

  const softPenalty = Number.isFinite(bfsDist) && bfsDist < policy.preferredBfsDistance
  return {
    conflict: false,
    softPenalty,
    reason: null,
    category: null,
    bfsDist,
  }
}

/**
 * Validates Start/Exit clearance, aftermath collider corridor clearance,
 * safe interaction stance reachability, and an unobstructed open-neighbor
 * escape/recovery step for one hazard candidate.
 */
export function checkHazardSafetyAndRecovery(
  hazardSpec,
  existingHazards,
  maze,
  policy = HAZARD_FAIRNESS_POLICY,
  options = {}
) {
  if (!hazardSpec || !maze?.grid) {
    return { valid: false, reason: 'invalid_maze_or_hazard' }
  }
  const hFoot = options.foot || getHazardFootprint(hazardSpec, maze)
  if (!hFoot) {
    return { valid: false, reason: 'invalid_hazard_footprint' }
  }

  const existingList = Array.isArray(existingHazards) ? existingHazards : []
  const existingFoots = Array.isArray(options.existingFoots) ? options.existingFoots : null

  // 1. Start and Exit safety zone clearance (danger bleed, collider bleed, immediate trigger)
  if (!options.allowStartExit) {
    const protectedCells = []
    if (maze.start) protectedCells.push({ cell: maze.start, tag: 'start' })
    if (maze.exit) protectedCells.push({ cell: maze.exit, tag: 'exit' })
    for (let i = 0; i < protectedCells.length; i += 1) {
      const { cell, tag } = protectedCells[i]
      const manhattan = Math.abs(cell.row - hazardSpec.row) + Math.abs(cell.col - hazardSpec.col)
      if (manhattan > 2) continue
      if (!areCellsDirectlyOpen(maze.grid, hazardSpec.row, hazardSpec.col, cell.row, cell.col)) {
        continue
      }
      const wPos = gridToWorld(cell.row, cell.col, maze)
      if (!wPos) continue
      const dInfo = minDistanceFromPointToFootprint(wPos.x, wPos.z, hFoot)
      if (dInfo.minDangerDist < policy.startExitDangerClearanceMeters) {
        return { valid: false, reason: `${tag}_inside_hazard_danger_zone` }
      }
      if (dInfo.minColliderDist < policy.interactionStanceClearanceMeters) {
        return { valid: false, reason: `${tag}_obstructed_by_hazard_collider` }
      }
      if (
        hasLineOfSightInMaze(wPos.x, wPos.z, hFoot.triggerCenter.x, hFoot.triggerCenter.z, maze) &&
        dInfo.triggerDist < hFoot.triggerRadius + 0.15
      ) {
        return { valid: false, reason: `${tag}_triggers_adjacent_hazard` }
      }
    }
  }

  // 2. Non-sealing aftermath collider clearance (>= 1.60m open passage inside cell)
  const colCheck = validateNonSealingColliderCellClearance(
    maze,
    hFoot,
    hazardSpec,
    ADJACENT_PASSAGE_MIN_CLEARANCE
  )
  if (!colCheck.valid) {
    return { valid: false, reason: colCheck.reason }
  }

  // 3. Interaction stance reachability without wall overlap or standing inside active hazard danger
  const anchor = hFoot.interactionAnchor
  const needsSafeWhileActiveStance =
    hazardSpec.type === HAZARD_TYPES.STEAM_PIPE_BURST ||
    hazardSpec.type === HAZARD_TYPES.EXPOSED_ELECTRICAL_WIRING
  const maxInteractReach =
    hazardSpec.type === HAZARD_TYPES.EXPOSED_ELECTRICAL_WIRING ? 3.0 : 2.35

  const isStancePointSafe = (px, pz, checkOwnDanger) => {
    if (!isPointClearInMaze(px, pz, maze, PLAYER_RADIUS, { ignoreProps: true })) {
      return false
    }
    if (checkOwnDanger) {
      const ownDist = minDistanceFromPointToFootprint(px, pz, hFoot)
      if (ownDist.minDangerDist < 0.08) return false
    }
    for (let i = 0; i < existingList.length; i += 1) {
      const otherFoot = (existingFoots && existingFoots[i]) || getHazardFootprint(existingList[i], maze)
      if (!otherFoot) continue
      const otherDist = minDistanceFromPointToFootprint(px, pz, otherFoot)
      if (otherDist.minDangerDist < policy.interactionStanceClearanceMeters) return false
      if (otherDist.minColliderDist < PLAYER_RADIUS + 0.05) return false
    }
    return true
  }

  const dirs = [
    [-1, 0],
    [1, 0],
    [0, -1],
    [0, 1],
  ]
  const rows = maze.grid.length
  const cols = maze.grid[0]?.length || 0

  let hasSafeStance = false
  const candidateProbes = []
  const cellCenter = hFoot.cellCenter
  candidateProbes.push(
    [cellCenter.x, cellCenter.z],
    [cellCenter.x + 1.15, cellCenter.z],
    [cellCenter.x - 1.15, cellCenter.z],
    [cellCenter.x, cellCenter.z + 1.15],
    [cellCenter.x, cellCenter.z - 1.15],
    [anchor.x, anchor.z]
  )
  for (let d = 0; d < dirs.length; d += 1) {
    const nr = hazardSpec.row + dirs[d][0]
    const nc = hazardSpec.col + dirs[d][1]
    if (nr < 0 || nr >= rows || nc < 0 || nc >= cols) continue
    if (maze.grid[nr][nc] !== CELL_TYPES.PATH) continue
    const nWorld = gridToWorld(nr, nc, maze)
    if (!nWorld) continue
    const thresholdX = (cellCenter.x + nWorld.x) * 0.5
    const thresholdZ = (cellCenter.z + nWorld.z) * 0.5
    // Doorway threshold (~2.0m from center), slightly inside neighbor (~2.35m), and neighbor center
    candidateProbes.push(
      [thresholdX, thresholdZ],
      [thresholdX + dirs[d][1] * 0.35, thresholdZ + dirs[d][0] * 0.35],
      [nWorld.x, nWorld.z]
    )
  }

  for (let i = 0; i < candidateProbes.length; i += 1) {
    const px = candidateProbes[i][0]
    const pz = candidateProbes[i][1]
    const distAnchor = Math.hypot(px - anchor.x, pz - anchor.z)
    const distCell = Math.hypot(px - cellCenter.x, pz - cellCenter.z)
    if (distAnchor <= maxInteractReach || distCell <= 2.35) {
      if (isStancePointSafe(px, pz, needsSafeWhileActiveStance)) {
        hasSafeStance = true
        break
      }
    }
  }

  if (!hasSafeStance) {
    return { valid: false, reason: 'unsafe_interaction_stance' }
  }

  // 4. Open-neighbor recovery / step-back safety check
  let walkableNeighbors = 0
  let safeEscapeNeighbors = 0
  for (let d = 0; d < dirs.length; d += 1) {
    const nr = hazardSpec.row + dirs[d][0]
    const nc = hazardSpec.col + dirs[d][1]
    if (nr < 0 || nr >= rows || nc < 0 || nc >= cols) continue
    if (maze.grid[nr][nc] !== CELL_TYPES.PATH) continue
    walkableNeighbors += 1

    const nWorld = gridToWorld(nr, nc, maze)
    if (!nWorld) continue
    let safeFromOther = true
    for (let i = 0; i < existingList.length; i += 1) {
      const otherFoot = (existingFoots && existingFoots[i]) || getHazardFootprint(existingList[i], maze)
      if (!otherFoot) continue
      const oDist = minDistanceFromPointToFootprint(nWorld.x, nWorld.z, otherFoot)
      if (
        oDist.minDangerDist < policy.startExitDangerClearanceMeters ||
        oDist.minColliderDist < policy.interactionStanceClearanceMeters ||
        (hasLineOfSightInMaze(nWorld.x, nWorld.z, otherFoot.triggerCenter.x, otherFoot.triggerCenter.z, maze) &&
          oDist.triggerDist < otherFoot.triggerRadius + 0.15)
      ) {
        safeFromOther = false
        break
      }
    }
    if (safeFromOther) {
      safeEscapeNeighbors += 1
    }
  }

  if (walkableNeighbors > 0 && safeEscapeNeighbors === 0) {
    return { valid: false, reason: 'no_safe_recovery_escape_neighbor' }
  }

  return { valid: true, reason: null }
}

/**
 * Evaluates corridor connectivity, articulation hub protection, corridor-segment
 * double-blocking, braided loop bypass preservation, and enemy pocket trapping.
 */
export function evaluateHazardConnectivityImpact(
  maze,
  graphAnalysis,
  candidateCell,
  type,
  placedHazards = [],
  blockedSealingKeys = null,
  options = {}
) {
  const hardResult = (reason) => ({
    allowedStrict: false,
    allowedFallback: false,
    isCorridorSealing: isCorridorSealingHazardType(type),
    reason,
    tier: 'rejected',
  })

  if (!maze?.grid || !candidateCell) {
    return hardResult('invalid_connectivity_input')
  }

  const grid = maze.grid
  const analysis = graphAnalysis?.valid
    ? graphAnalysis
    : analyzeWalkableGraph(grid, maze.start, maze.exit)
  if (!analysis.valid) {
    return hardResult('invalid_walkable_graph')
  }

  const row = candidateCell.row
  const col = candidateCell.col
  const key = `${row},${col}`
  const isSealing = isCorridorSealingHazardType(type)

  const enemyList = Array.isArray(options?.enemies)
    ? options.enemies
    : Array.isArray(maze?.enemies)
      ? maze.enemies
      : []

  if (!isSealing) {
    // Non-sealing hazard: avoid overlapping any pre-existing enemy cell
    for (let i = 0; i < enemyList.length; i += 1) {
      const eCell = enemyList[i]?.spawnCell || enemyList[i]
      if (eCell && eCell.row === row && eCell.col === col) {
        return hardResult('enemy_cell_conflict')
      }
    }
    return {
      allowedStrict: true,
      allowedFallback: true,
      isCorridorSealing: false,
      reason: null,
      tier: 'strict',
    }
  }

  const degree = analysis.degreeByKey.get(key) || 0

  // Hard Rule 1: Never plug a degree >= 3 hub / junction with a corridor-sealing hazard
  if (degree >= 3) {
    return hardResult('hub_articulation_protection')
  }

  // Hard Rule 2: Protect Exit bottleneck (manhattan <= 1 when exit is a leaf/dead-end corridor)
  if (!options.allowStartExit && maze.exit) {
    const exitKey = `${maze.exit.row},${maze.exit.col}`
    const exitDegree = analysis.degreeByKey.get(exitKey) || 0
    const distToExit = Math.abs(row - maze.exit.row) + Math.abs(col - maze.exit.col)
    if (distToExit <= 1 && exitDegree <= 2) {
      return hardResult('exit_bottleneck_protection')
    }
  }

  // Rule 3: Avoid placing two corridor-sealing hazards on the same unbranched corridor run
  // (Hard-rejected in Tier 1 everywhere and on normal segments; Tier-2 allows >= 6-cell spacing
  // only when the corridor itself is an unusually long >= 12-cell serpentine / low-branch maze).
  const candSeg = analysis.corridorSegmentByKey.get(key) || 0
  let sameSegmentFallback = false
  if (candSeg > 0 && Array.isArray(placedHazards)) {
    const segSize = analysis.corridorSegmentSizeById?.get(candSeg) || 0
    const segCount = analysis.corridorSegmentCount ?? 1
    let localBfs = null
    for (let i = 0; i < placedHazards.length; i += 1) {
      const h = placedHazards[i]
      if (!h || !isCorridorSealingHazardType(h.type)) continue
      const hKey = `${h.row},${h.col}`
      if (analysis.corridorSegmentByKey.get(hKey) !== candSeg) continue
      if (!localBfs) {
        localBfs = computeBoundedBfsDistances(grid, row, col, 5)
      }
      const distInSeg = localBfs.get(hKey)
      if (distInSeg !== undefined) {
        return hardResult('same_corridor_run_double_block')
      }
      if (segCount > 2 && segSize < 12) {
        return hardResult('same_corridor_run_double_block')
      }
      sameSegmentFallback = true
    }
  }

  const prevBlocked =
    blockedSealingKeys instanceof Set
      ? blockedSealingKeys
      : new Set(
          (Array.isArray(placedHazards) ? placedHazards : [])
            .filter((h) => h && isCorridorSealingHazardType(h.type))
            .map((h) => `${h.row},${h.col}`)
        )

  const testBlocked = new Set(prevBlocked)
  testBlocked.add(key)

  // Hard Rule 4: On braided mazes (hasCycles), placing a sealing hazard on a loop cell
  // must preserve an alternate route around itself AND around already placed loop hazards,
  // and must never sever start -> exit if start -> exit had a bypass before.
  const isCycleCell = !analysis.articulationPoints.has(key)
  if (analysis.hasCycles) {
    const prevPocket = getPocketBehindBlockedCells(grid, maze.start, prevBlocked, maze.exit)
    const testPocket = getPocketBehindBlockedCells(grid, maze.start, testBlocked, maze.exit)

    if (isCycleCell) {
      if (degree >= 2 && !doNeighborsKeepAlternateRoute(grid, row, col, prevBlocked)) {
        return hardResult('seals_braided_escape_loop')
      }
      if (maze.exit && prevPocket.exitReachable && !testPocket.exitReachable) {
        return hardResult('seals_exit_bypass_loop')
      }
      if (Array.isArray(placedHazards)) {
        for (let i = 0; i < placedHazards.length; i += 1) {
          const h = placedHazards[i]
          if (!h || !isCorridorSealingHazardType(h.type)) continue
          const hKey = `${h.row},${h.col}`
          const hDeg = analysis.degreeByKey.get(hKey) || 0
          if (hDeg >= 2 && !analysis.articulationPoints.has(hKey)) {
            if (!doNeighborsKeepAlternateRoute(grid, h.row, h.col, testBlocked)) {
              return hardResult('closes_other_hazard_loop_bypass')
            }
          }
        }
      }
    }
  }

  // Hard Rule 5: Prevent trapping pre-existing enemies in tiny pockets behind a sealing hazard
  if (enemyList.length > 0) {
    const pocketRes = getPocketBehindBlockedCells(grid, maze.start, testBlocked, maze.exit)
    for (let i = 0; i < enemyList.length; i += 1) {
      const eCell = enemyList[i]?.spawnCell || enemyList[i]
      if (!eCell || !Number.isInteger(eCell.row) || !Number.isInteger(eCell.col)) continue
      const eKey = `${eCell.row},${eCell.col}`
      if (eKey === key) return hardResult('enemy_cell_conflict')
      const openDist = Math.abs(eCell.row - row) + Math.abs(eCell.col - col)
      if (openDist === 1 && areCellsDirectlyOpen(grid, row, col, eCell.row, eCell.col)) {
        const eDeg = analysis.degreeByKey.get(eKey) || 0
        if (eDeg <= 2) return hardResult('enemy_adjacent_choke_conflict')
      }
      if (pocketRes.disconnectedKeys.has(eKey)) {
        const pSize = pocketRes.pocketSizeByKey.get(eKey) || 0
        if (pSize <= 12) return hardResult('traps_enemy_in_pocket')
      }
    }
  }

  // Tier 1 (Strict) vs Tier 2 (Controlled Fallback for Spanning Trees & Tight Sparsely-Braided Mazes):
  // - Non-articulation loop edge: always Tier 1 (unless sharing same segment in fallback)!
  // - Degree 1 dead-end: always Tier 1 (cannot cut anything behind it).
  // - Tree spine cutting Exit or large subtrees: Tier 2 fallback only.
  const isStrict =
    !sameSegmentFallback &&
    (isCycleCell ||
      degree === 1 ||
      (!analysis.cutsExitFromStart.has(key) &&
        (analysis.disconnectedSubtreeSizeByKey.get(key) || 0) <=
          Math.max(3, Math.floor(analysis.reachableKeys.size * 0.15))))

  return {
    allowedStrict: isStrict,
    allowedFallback: true,
    isCorridorSealing: true,
    reason: isStrict ? null : sameSegmentFallback ? 'same_corridor_run_double_block' : 'tree_corridor_fallback',
    tier: isStrict ? 'strict' : 'fallback',
  }
}
