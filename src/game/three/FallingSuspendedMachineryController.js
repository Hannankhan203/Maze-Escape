import * as THREE from 'three'
import {
  HAZARD_TYPES,
  SUSPENDED_MACHINERY_CONSTANTS,
} from '../generation/hazardPlacement.js'
import {
  hasLineOfSightInMaze,
  moveWithSubsteps,
} from '../world/gridCollision.js'
import { hasUnobstructedPropLineOfSight } from '../world/propCollision.js'
import { PLAYER_RADIUS } from '../world/worldCoords.js'
import { CAMERA_MODES } from './CameraRig.js'
import { HAZARD_STATES } from './HazardAgent.js'
import { SUSPENDED_MACHINERY_ANIM_MODES } from './PlayerAnimator.js'

export const SUSPENDED_MACHINERY_STATES = {
  IDLE: 'idle',
  CLEARING: 'clearing',
  CLEARED: 'cleared',
}

export const SUSPENDED_MACHINERY_ANIM_CONFIG = {
  clearDurationSec: 2.85,
  approachEndProgress: 0.14,
  braceEndProgress: 0.26,
  heave1EndProgress: 0.52,
  repositionEndProgress: 0.64,
  completionProgress: 0.86,
  releaseEndProgress: 0.94,
  maxReachDistance: 2.45,
  maxActiveBreakoutDistance: 3.15,
  safeEdgePad: 0.03,
  safeClearancePad: 0.01,
  followStepDistance: 0.65,
  soundEmitRange: 4.5,
}

const _tmpProjVec = new THREE.Vector3()

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value))
}

function lerp(a, b, t) {
  return a + (b - a) * t
}

function smoothstep01(value) {
  const c = clamp(value, 0, 1)
  return c * c * (3 - 2 * c)
}

function shortestAngleDiff(targetAngle, currentAngle) {
  let diff = targetAngle - currentAngle
  while (diff > Math.PI) diff -= Math.PI * 2
  while (diff < -Math.PI) diff += Math.PI * 2
  return diff
}

/**
 * Maps total animation progress [0, 1] onto visual fallen suspended machinery +
 * sheared bracket debris clearing progress [0, 1] synchronized with the deep
 * skid break-free heave, stance reposition, and final wall-flush drive before
 * atomic completion at `completionProgress` (0.86).
 */
export function computeSuspendedMachineryClearVisualProgress(animProgress) {
  const p = clamp(animProgress, 0, 1)
  const braceEnd = SUSPENDED_MACHINERY_ANIM_CONFIG.braceEndProgress
  const completeP = SUSPENDED_MACHINERY_ANIM_CONFIG.completionProgress
  if (p <= braceEnd) return 0
  if (p >= completeP) return 1
  return clamp((p - braceEnd) / Math.max(0.05, completeP - braceEnd), 0, 1)
}

/**
 * Controller managing grounded physical player clearing of collapsed
 * `FALLING_SUSPENDED_MACHINERY` units and sheared debris:
 * collision-safe stance approach beside the fallen `aftermath-machinery` rotated OBB,
 * deep two-handed skid-rail bracing, diagonal break-free heave, weight-transfer
 * reposition step, secondary wall-flush drive & corner debris sweep, live collider
 * tracking through motion, atomic collider disabling at `completionProgress` (0.86),
 * and full interruption/reset cleanup.
 */
export class FallingSuspendedMachineryController {
  constructor(engine = null) {
    this.isDisposed = false
    this.engine = engine

    this._state = SUSPENDED_MACHINERY_STATES.IDLE
    this._activeHazard = null
    this._elapsed = 0
    this._duration = SUSPENDED_MACHINERY_ANIM_CONFIG.clearDurationSec
    this._progress = 0
    this._clearingCommitted = false
    this._needsApproach = false
    this._targetYaw = 0
    this._startYaw = 0
    this._turnSign = 1

    this._startPos = { x: 0, z: 0 }
    this._approachPos = { x: 0, z: 0 }
    this._startAnchor = { x: 0, z: 0 }
    this._followStepPos = { x: 0, z: 0 }
    this._hasFollowStep = false
    this._approachLocalDir = { lx: -1, lz: 0 }

    this._animatorPayload = {
      mode: SUSPENDED_MACHINERY_ANIM_MODES.NONE,
      progress: 0,
      phase: 'idle',
      turnSign: 1,
      isFirstPerson: false,
      active: false,
    }
  }

  getStateName() {
    return this._state
  }

  isActive() {
    return (
      this._state === SUSPENDED_MACHINERY_STATES.CLEARING &&
      Boolean(this._activeHazard)
    )
  }

  isClearing() {
    return this.isActive()
  }

  getActiveHazard() {
    return this._activeHazard
  }

  getInteractionSnapshot() {
    return {
      state: this._state,
      isClearing: this.isActive(),
      progress: Math.round(this._progress * 1000) / 1000,
      activeHazardId: this._activeHazard?.id || null,
    }
  }

  getAnimatorPayload() {
    if (!this.isActive()) {
      return null
    }
    const p = this._progress
    let phase = 'withdraw'
    if (p < SUSPENDED_MACHINERY_ANIM_CONFIG.approachEndProgress) {
      phase = 'approach'
    } else if (p < SUSPENDED_MACHINERY_ANIM_CONFIG.braceEndProgress) {
      phase = 'brace'
    } else if (p < SUSPENDED_MACHINERY_ANIM_CONFIG.heave1EndProgress) {
      phase = 'heave_primary'
    } else if (p < SUSPENDED_MACHINERY_ANIM_CONFIG.repositionEndProgress) {
      phase = 'reposition'
    } else if (p < SUSPENDED_MACHINERY_ANIM_CONFIG.completionProgress) {
      phase = 'heave_sweep'
    } else if (p < SUSPENDED_MACHINERY_ANIM_CONFIG.releaseEndProgress) {
      phase = 'release'
    }
    this._animatorPayload.mode = SUSPENDED_MACHINERY_ANIM_MODES.CLEAR
    this._animatorPayload.progress = p
    this._animatorPayload.phase = phase
    this._animatorPayload.turnSign = this._turnSign
    this._animatorPayload.isFirstPerson =
      this.engine?.cameraRig?.getMode?.() === CAMERA_MODES.FIRST_PERSON
    this._animatorPayload.active = true
    return this._animatorPayload
  }

  /**
   * Smooth First-Person deep crouch & brace eye-height offset (meters) adapted
   * to the lower grounded height (~0.66m top) of the fallen machinery chassis.
   */
  getFirstPersonEyeOffsetY() {
    if (
      this._state !== SUSPENDED_MACHINERY_STATES.CLEARING ||
      !this._activeHazard
    ) {
      return 0
    }
    const p = this._progress
    const approachEnd = SUSPENDED_MACHINERY_ANIM_CONFIG.approachEndProgress
    const braceEnd = SUSPENDED_MACHINERY_ANIM_CONFIG.braceEndProgress
    const heave1End = SUSPENDED_MACHINERY_ANIM_CONFIG.heave1EndProgress
    const reposEnd = SUSPENDED_MACHINERY_ANIM_CONFIG.repositionEndProgress
    const completeP = SUSPENDED_MACHINERY_ANIM_CONFIG.completionProgress

    if (p < approachEnd) {
      return -0.08 * smoothstep01(p / Math.max(0.05, approachEnd))
    }
    if (p < braceEnd) {
      const u = smoothstep01((p - approachEnd) / Math.max(0.04, braceEnd - approachEnd))
      return lerp(-0.08, -0.4, u)
    }
    if (p < heave1End) {
      const u = clamp((p - braceEnd) / Math.max(0.05, heave1End - braceEnd), 0, 1)
      return lerp(-0.4, -0.26, Math.sin(u * Math.PI))
    }
    if (p < reposEnd) {
      const u = smoothstep01((p - heave1End) / Math.max(0.04, reposEnd - heave1End))
      return lerp(-0.4, -0.33, Math.sin(u * Math.PI))
    }
    if (p < completeP) {
      const u = clamp((p - reposEnd) / Math.max(0.05, completeP - reposEnd), 0, 1)
      return lerp(-0.4, -0.28, Math.sin(u * Math.PI))
    }
    const u = smoothstep01((p - completeP) / Math.max(0.04, 1 - completeP))
    return lerp(-0.34, 0, u)
  }

  _getMachineryAnchor(hazard) {
    if (!hazard) return null
    if (hazard.machineryClearProgress > 0 && typeof hazard.getSuspendedMachineryPoseAtProgress === 'function') {
      const pose = hazard.getSuspendedMachineryPoseAtProgress(hazard.machineryClearProgress)
      return { x: pose.cx, y: SUSPENDED_MACHINERY_CONSTANTS.fallenY, z: pose.cz }
    }
    if (hazard.fallenMachineryWorldPos) return hazard.fallenMachineryWorldPos
    if (typeof hazard.getInteractionAnchor === 'function') {
      return hazard.getInteractionAnchor()
    }
    return hazard.dangerWorldPos || hazard.worldPos || hazard.cellWorldPos || null
  }

  _getMachineryOrigin(hazard) {
    return hazard?.cellWorldPos || hazard?.worldPos || hazard?.dangerWorldPos || null
  }

  _getMoveRadius() {
    return Number.isFinite(this.engine?.movementConfig?.radius)
      ? this.engine.movementConfig.radius
      : PLAYER_RADIUS
  }

  /**
   * Returns true only when `(x, z)` with player collision circle `radius` stays strictly
   * outside the current rotated `aftermath-machinery` OBB collider.
   */
  _isPositionSafeFromMachinery(
    hazard,
    x,
    z,
    radius = PLAYER_RADIUS,
    extraPad = SUSPENDED_MACHINERY_ANIM_CONFIG.safeClearancePad
  ) {
    if (!hazard || !Number.isFinite(x) || !Number.isFinite(z)) return false
    const origin = this._getMachineryOrigin(hazard)
    if (!origin) return false

    let cx
    let cz
    let yaw
    let halfW
    let halfD
    if (typeof hazard.getSuspendedMachineryPoseAtProgress === 'function') {
      const pose = hazard.getSuspendedMachineryPoseAtProgress(
        hazard.machineryClearProgress || 0
      )
      cx = pose.cx
      cz = pose.cz
      yaw = pose.yaw
      halfW = pose.halfW
      halfD = pose.halfD
    } else {
      const baseYaw = Number.isFinite(hazard.machineryYaw) ? hazard.machineryYaw : 0
      const cosB = Math.cos(baseYaw)
      const sinB = Math.sin(baseYaw)
      const sSign =
        Number.isFinite(hazard.sideSign) && hazard.sideSign !== 0
          ? Math.sign(hazard.sideSign)
          : 1
      const lx = sSign * SUSPENDED_MACHINERY_CONSTANTS.fallenLocalX
      const lz = SUSPENDED_MACHINERY_CONSTANTS.fallenLocalZ
      cx = origin.x + lx * cosB + lz * sinB
      cz = origin.z - lx * sinB + lz * cosB
      const ry = Number.isFinite(hazard.aftermathYawOffset)
        ? hazard.aftermathYawOffset
        : sSign * SUSPENDED_MACHINERY_CONSTANTS.fallenRy
      yaw = baseYaw + ry
      halfW = Number.isFinite(hazard.aftermathHalfW)
        ? hazard.aftermathHalfW
        : SUSPENDED_MACHINERY_CONSTANTS.aftermathHalfW
      halfD = Number.isFinite(hazard.aftermathHalfD)
        ? hazard.aftermathHalfD
        : SUSPENDED_MACHINERY_CONSTANTS.aftermathHalfD
    }

    const dx = x - cx
    const dz = z - cz
    const cosO = Math.cos(yaw)
    const sinO = Math.sin(yaw)
    const relX = dx * cosO - dz * sinO
    const relZ = dx * sinO + dz * cosO
    const clampedX = clamp(relX, -halfW, halfW)
    const clampedZ = clamp(relZ, -halfD, halfD)
    const dist = Math.hypot(relX - clampedX, relZ - clampedZ)
    const minClearance =
      Math.max(0, Number(radius) || 0) + Math.max(0, Number(extraPad) || 0)
    return dist > minClearance
  }

  _hasClearSightToMachinery(fromX, fromZ, anchor, maze, propColliders, hazardId) {
    if (!anchor) return false
    if (maze && !hasLineOfSightInMaze(fromX, fromZ, anchor.x, anchor.z, maze)) {
      return false
    }
    if (
      propColliders &&
      !hasUnobstructedPropLineOfSight(
        fromX,
        fromZ,
        anchor.x,
        anchor.z,
        propColliders,
        {
          ignoreOwnerId: hazardId,
          ignoreTraversable: true,
        }
      )
    ) {
      return false
    }
    return true
  }

  _evaluateApproachCandidate(hazard, playerPos, targetPos, anchor, moveRadius, origin) {
    const maze = this.engine?._currentMaze
    const propColliders = this.engine?._propCollisionIndex || null
    if (!maze || !playerPos || !targetPos || !anchor || !origin) return null

    const moveDist = Math.hypot(targetPos.x - playerPos.x, targetPos.z - playerPos.z)
    let curX = playerPos.x
    let curZ = playerPos.z

    if (moveDist > 0.02) {
      const steps = Math.max(2, Math.min(10, Math.ceil(moveDist / 0.2)))
      for (let s = 1; s <= steps; s += 1) {
        const nextX = lerp(playerPos.x, targetPos.x, s / steps)
        const nextZ = lerp(playerPos.z, targetPos.z, s / steps)
        const res = moveWithSubsteps(curX, curZ, nextX - curX, nextZ - curZ, maze, {
          radius: moveRadius,
          propColliders,
          allowStepOver: true,
        })
        curX = res.x
        curZ = res.z
        if (!this._isPositionSafeFromMachinery(hazard, curX, curZ, moveRadius)) {
          return null
        }
      }
      if (Math.hypot(curX - targetPos.x, curZ - targetPos.z) > 0.38) {
        return null
      }
    } else {
      const checkRes = moveWithSubsteps(curX, curZ, 0, 0, maze, {
        radius: moveRadius,
        propColliders,
        allowStepOver: true,
      })
      if (
        Math.hypot(checkRes.x - curX, checkRes.z - curZ) > 0.05 ||
        !this._isPositionSafeFromMachinery(hazard, checkRes.x, checkRes.z, moveRadius)
      ) {
        return null
      }
    }

    const yaw = Number.isFinite(hazard.machineryYaw) ? hazard.machineryYaw : 0
    const cos = Math.cos(yaw)
    const sin = Math.sin(yaw)
    const dx = curX - origin.x
    const dz = curZ - origin.z
    const lx = dx * cos - dz * sin
    const lz = dx * sin + dz * cos

    const distAnchor = Math.hypot(curX - anchor.x, curZ - anchor.z)
    if (distAnchor > SUSPENDED_MACHINERY_ANIM_CONFIG.maxReachDistance + 0.08) {
      return null
    }

    if (
      !this._hasClearSightToMachinery(
        curX,
        curZ,
        anchor,
        maze,
        propColliders,
        hazard.id
      )
    ) {
      return null
    }

    return {
      x: curX,
      z: curZ,
      lx,
      lz,
      distAnchor,
      moveDist: Math.hypot(curX - playerPos.x, curZ - playerPos.z),
    }
  }

  /**
   * Computes a collision-safe bracing stance beside the fallen machinery OBB
   * (preferring the open corridor lane opposite `sideSign` aligned with driving the
   * machine flush to `clearedLocalX/Z`), with front/back and current-stance fallbacks.
   */
  _resolveSafeApproachTarget(hazard, playerPos) {
    const anchor = this._getMachineryAnchor(hazard)
    const origin = this._getMachineryOrigin(hazard)
    const maze = this.engine?._currentMaze
    if (!hazard || !playerPos || !anchor || !origin || !maze) {
      return null
    }

    const moveRadius = this._getMoveRadius()
    const yaw = Number.isFinite(hazard.machineryYaw) ? hazard.machineryYaw : 0
    const cos = Math.cos(yaw)
    const sin = Math.sin(yaw)
    const sSign =
      Number.isFinite(hazard.sideSign) && hazard.sideSign !== 0
        ? Math.sign(hazard.sideSign)
        : 1

    const halfW = Number.isFinite(hazard.aftermathHalfW)
      ? hazard.aftermathHalfW
      : SUSPENDED_MACHINERY_CONSTANTS.aftermathHalfW
    const halfD = Number.isFinite(hazard.aftermathHalfD)
      ? hazard.aftermathHalfD
      : SUSPENDED_MACHINERY_CONSTANTS.aftermathHalfD
    const ry = Number.isFinite(hazard.aftermathYawOffset)
      ? hazard.aftermathYawOffset
      : sSign * SUSPENDED_MACHINERY_CONSTANTS.fallenRy
    const extentX = Math.abs(Math.cos(ry)) * halfW + Math.abs(Math.sin(ry)) * halfD
    const extentZ = Math.abs(Math.sin(ry)) * halfW + Math.abs(Math.cos(ry)) * halfD

    const fallenLx = sSign * SUSPENDED_MACHINERY_CONSTANTS.fallenLocalX
    const fallenLz = SUSPENDED_MACHINERY_CONSTANTS.fallenLocalZ

    const toWorld = (lx, lz) => ({
      x: origin.x + lx * cos + lz * sin,
      z: origin.z - lx * sin + lz * cos,
    })

    // Open corridor lane opposite `sideSign` pushes directly toward cleared wall pocket
    const openSideLx =
      fallenLx - sSign * (extentX + moveRadius + SUSPENDED_MACHINERY_ANIM_CONFIG.safeEdgePad)
    const widerSideLx = openSideLx - sSign * 0.22
    const frontLz =
      fallenLz + extentZ + moveRadius + SUSPENDED_MACHINERY_ANIM_CONFIG.safeEdgePad
    const backLz =
      fallenLz - extentZ - moveRadius - SUSPENDED_MACHINERY_ANIM_CONFIG.safeEdgePad

    const localCandidates = [
      { lx: openSideLx, lz: fallenLz },
      { lx: openSideLx, lz: fallenLz + 0.3 },
      { lx: openSideLx, lz: fallenLz - 0.28 },
      { lx: widerSideLx, lz: fallenLz },
      { lx: widerSideLx, lz: fallenLz + 0.36 },
      { lx: sSign * 0.45, lz: frontLz },
      { lx: 0, lz: frontLz },
      { lx: -sSign * 0.35, lz: frontLz },
      { lx: sSign * 0.45, lz: backLz },
      { lx: 0, lz: backLz },
      { lx: -sSign * 0.35, lz: backLz },
    ]

    const worldCandidates = localCandidates.map((pt) => toWorld(pt.lx, pt.lz))
    worldCandidates.push({ x: playerPos.x, z: playerPos.z })

    let best = null
    let bestScore = -Infinity

    for (let i = 0; i < worldCandidates.length; i += 1) {
      const cand = worldCandidates[i]
      const isFallback = i === worldCandidates.length - 1
      const evaluated = this._evaluateApproachCandidate(
        hazard,
        playerPos,
        cand,
        anchor,
        moveRadius,
        origin
      )
      if (!evaluated) continue

      const idealErr = Math.abs(evaluated.distAnchor - 1.13)
      const isSideLane = (evaluated.lx - fallenLx) * sSign < -extentX * 0.5
      const score =
        100 -
        idealErr * 18 -
        evaluated.moveDist * 12 +
        (isSideLane ? 6 : 0) -
        (isFallback ? 4 : 0)
      if (score > bestScore) {
        bestScore = score
        best = evaluated
      }
    }

    if (!best) return null

    const dirX = best.lx - fallenLx
    const dirZ = best.lz - fallenLz
    const len = Math.hypot(dirX, dirZ)
    const approachLocalDir =
      len > 1e-4 ? { lx: dirX / len, lz: dirZ / len } : { lx: -sSign, lz: 0 }

    return {
      x: best.x,
      z: best.z,
      lx: best.lx,
      lz: best.lz,
      distAnchor: best.distAnchor,
      moveDist: best.moveDist,
      approachLocalDir,
    }
  }

  _findReachableCollapsedMachinery(playerPos = null) {
    const pos = playerPos || this.engine?._playerWorldPos
    const hazards = this.engine?.hazardManager?.getHazards?.()
    if (!pos || !Array.isArray(hazards)) return null

    let bestHaz = null
    let bestDist = Infinity
    for (let i = 0; i < hazards.length; i += 1) {
      const h = hazards[i]
      if (
        h &&
        h.type === HAZARD_TYPES.FALLING_SUSPENDED_MACHINERY &&
        !h.isDisposed &&
        (h.state === HAZARD_STATES.DISABLED || h.isPermanentlyCollapsed) &&
        !h.isAftermathCleared
      ) {
        const anchor = this._getMachineryAnchor(h)
        if (!anchor) continue
        const d = Math.hypot(pos.x - anchor.x, pos.z - anchor.z)
        if (d <= SUSPENDED_MACHINERY_ANIM_CONFIG.maxReachDistance + 0.5 && d < bestDist) {
          bestDist = d
          bestHaz = h
        }
      }
    }
    return bestHaz
  }

  /**
   * Single source of truth consulted by BOTH `HazardAgent.canPlayerInteract`
   * (prompt visibility) and `tryStartClear` (click dispatch).
   */
  _evaluateStartEligibility(hazard = null, options = null) {
    if (
      this.isDisposed ||
      !this.engine ||
      this.engine.isGameOver ||
      this.engine.hasWon ||
      this.engine.isPaused
    ) {
      return { ok: false, reason: 'unavailable' }
    }
    if (this._state === SUSPENDED_MACHINERY_STATES.CLEARING) {
      return { ok: false, reason: 'already_active' }
    }
    if (
      this.engine.isHidingBlockingHazardInteraction?.() ||
      this.engine.hidingSpotManager?.isPlayerHiding?.()
    ) {
      return { ok: false, reason: 'hiding' }
    }
    if (
      this.engine.rubbleController?.isActive?.() ||
      this.engine.furnitureController?.isActive?.() ||
      this.engine.pipesController?.isActive?.() ||
      this.engine.steamRepairController?.isActive?.() ||
      this.engine.electricalWiringController?.isActive?.() ||
      this.engine.floorGrateController?.isActive?.() ||
      this.engine.wallCollapseController?.isActive?.() ||
      this.engine.waterTankController?.isActive?.() ||
      this.engine.ventilationDuctController?.isActive?.()
    ) {
      return { ok: false, reason: 'busy_other_controller' }
    }

    const playerPos = options?.playerWorldPos || this.engine._playerWorldPos
    const activeHaz = hazard || this._findReachableCollapsedMachinery(playerPos)
    if (!activeHaz) {
      return { ok: false, reason: 'no_target' }
    }
    const isCollapsed =
      activeHaz.state === HAZARD_STATES.DISABLED || activeHaz.isPermanentlyCollapsed
    if (
      activeHaz.type !== HAZARD_TYPES.FALLING_SUSPENDED_MACHINERY ||
      activeHaz.isDisposed ||
      !isCollapsed ||
      activeHaz.isAftermathCleared
    ) {
      return { ok: false, reason: 'invalid_target' }
    }

    const anchor = this._getMachineryAnchor(activeHaz)
    const origin = this._getMachineryOrigin(activeHaz)
    if (!playerPos || !anchor || !origin) {
      return { ok: false, reason: 'missing_context' }
    }

    const moveRadius = this._getMoveRadius()
    if (!this._isPositionSafeFromMachinery(activeHaz, playerPos.x, playerPos.z, moveRadius)) {
      return { ok: false, reason: 'inside_fallen_machinery' }
    }

    // Distance & LOS parity with HazardAgent._resolveInteractionTarget (2.25 m)
    const distAnchor = Math.hypot(playerPos.x - anchor.x, playerPos.z - anchor.z)
    if (distAnchor > 2.25) {
      return { ok: false, reason: 'out_of_range' }
    }

    const maze = this.engine._currentMaze
    const propColliders =
      options?.propColliders !== undefined
        ? options.propColliders
        : this.engine._propCollisionIndex || null
    if (
      !this._hasClearSightToMachinery(
        playerPos.x,
        playerPos.z,
        anchor,
        maze,
        propColliders,
        activeHaz.id
      )
    ) {
      return { ok: false, reason: 'blocked_los' }
    }

    const approach = this._resolveSafeApproachTarget(activeHaz, playerPos)
    if (!approach) {
      return { ok: false, reason: 'no_safe_position' }
    }

    return {
      ok: true,
      hazard: activeHaz,
      playerPos,
      anchor,
      origin,
      approach,
    }
  }

  canStartClear(hazard = null, options = null) {
    return this._evaluateStartEligibility(hazard, options).ok
  }

  /**
   * Non-mutating check used by `viewportPointerCapture` on unlocked mouse `pointerdown`
   * so clicking the fallen industrial machinery or its debris starts clearing immediately
   * without being swallowed by drag-look jitter.
   */
  canQuickStart(ndc = null) {
    if (this.isDisposed || !this.engine || this.isActive()) {
      return false
    }
    const eligibility = this._evaluateStartEligibility(null, null)
    if (!eligibility.ok || !eligibility.hazard) {
      return false
    }

    const camera = this.engine.camera
    if (!camera || !ndc || (!Number.isFinite(ndc.x) && !Number.isFinite(ndc.y))) {
      return true
    }

    const clickX = Number.isFinite(ndc.x) ? ndc.x : 0
    const clickY = Number.isFinite(ndc.y) ? ndc.y : 0
    const haz = eligibility.hazard
    const origin = eligibility.origin
    const yaw = Number.isFinite(haz.machineryYaw) ? haz.machineryYaw : 0
    const cos = Math.cos(yaw)
    const sin = Math.sin(yaw)
    const sSign =
      Number.isFinite(haz.sideSign) && haz.sideSign !== 0 ? Math.sign(haz.sideSign) : 1
    const livePose =
      typeof haz.getSuspendedMachineryPoseAtProgress === 'function'
        ? haz.getSuspendedMachineryPoseAtProgress(haz.machineryClearProgress || 0)
        : null
    const fx = livePose ? livePose.lx : sSign * SUSPENDED_MACHINERY_CONSTANTS.fallenLocalX
    const fz = livePose ? livePose.lz : SUSPENDED_MACHINERY_CONSTANTS.fallenLocalZ

    const sampleLocal = [
      { lx: fx, y: 0.34, lz: fz },
      { lx: fx, y: 0.36, lz: fz - 0.38 },
      { lx: fx, y: 0.36, lz: fz + 0.38 },
      { lx: fx - sSign * 0.28, y: 0.24, lz: fz },
      { lx: fx + sSign * 0.28, y: 0.42, lz: fz },
      { lx: sSign * 0.58, y: 0.08, lz: 0.35 },
    ]

    let minNdcDist = Infinity
    for (let i = 0; i < sampleLocal.length; i += 1) {
      const s = sampleLocal[i]
      const wx = origin.x + s.lx * cos + s.lz * sin
      const wz = origin.z - s.lx * sin + s.lz * cos
      _tmpProjVec.set(wx, s.y, wz).project(camera)
      if (_tmpProjVec.z < -1 || _tmpProjVec.z > 1) continue
      const d = Math.hypot(_tmpProjVec.x - clickX, _tmpProjVec.y - clickY)
      if (d < minNdcDist) minNdcDist = d
    }

    if (minNdcDist <= 0.45) {
      return true
    }

    if (Math.abs(clickX) <= 0.2 && Math.abs(clickY) <= 0.2) {
      let minCenterDist = Infinity
      for (let i = 0; i < sampleLocal.length; i += 1) {
        const s = sampleLocal[i]
        const wx = origin.x + s.lx * cos + s.lz * sin
        const wz = origin.z - s.lx * sin + s.lz * cos
        _tmpProjVec.set(wx, s.y, wz).project(camera)
        if (_tmpProjVec.z < -1 || _tmpProjVec.z > 1) continue
        const d = Math.hypot(_tmpProjVec.x, _tmpProjVec.y)
        if (d < minCenterDist) minCenterDist = d
      }
      if (minCenterDist <= 0.52) {
        return true
      }
    }

    return false
  }

  tryStartClear(hazard = null) {
    const eligibility = this._evaluateStartEligibility(hazard, null)
    if (!eligibility.ok) {
      return { handled: false, reason: eligibility.reason }
    }

    const { hazard: activeHaz, playerPos, anchor, origin, approach } = eligibility

    this._state = SUSPENDED_MACHINERY_STATES.CLEARING
    this._activeHazard = activeHaz
    this._elapsed = 0
    this._duration = SUSPENDED_MACHINERY_ANIM_CONFIG.clearDurationSec
    this._progress = 0
    this._clearingCommitted = false

    this._startPos.x = playerPos.x
    this._startPos.z = playerPos.z
    this._approachPos.x = approach.x
    this._approachPos.z = approach.z
    this._startAnchor.x = anchor.x
    this._startAnchor.z = anchor.z
    this._approachLocalDir.lx = approach.approachLocalDir.lx
    this._approachLocalDir.lz = approach.approachLocalDir.lz
    this._needsApproach = approach.moveDist > 0.03
    this._followStepPos.x = approach.x
    this._followStepPos.z = approach.z
    this._hasFollowStep = true

    const sSign =
      Number.isFinite(activeHaz.sideSign) && activeHaz.sideSign !== 0
        ? Math.sign(activeHaz.sideSign)
        : 1
    this._turnSign = sSign

    const faceDx = anchor.x - approach.x
    const faceDz = anchor.z - approach.z
    this._targetYaw = Math.atan2(-faceDx, -faceDz)
    this._startYaw =
      this.engine._playerGroup?.rotation?.y ??
      this.engine.cameraRig?.getCharacterDirection?.()?.yaw ??
      this.engine.cameraRig?.getLookDirection?.()?.yaw ??
      this._targetYaw

    const colChanged = activeHaz.setMachineryClearProgress?.(0, this._approachLocalDir)
    if (colChanged) {
      this.engine._syncHazardColliders?.({ allowPushOut: false })
    }
    this.engine.syncPlayerVisibility?.()
    this.engine._notifyStealthChange?.(true)

    return {
      handled: true,
      action: 'clear_machinery',
      hazard: activeHaz,
      isClearing: true,
      clearAftermath: false,
      emitSoundRange: 0,
      origin,
    }
  }

  onMovementInput(hasMovementInput = false) {
    if (!hasMovementInput) return false
    if (this._state === SUSPENDED_MACHINERY_STATES.CLEARING) {
      this.interruptClear({ immediate: false, reason: 'movement' })
      return true
    }
    return false
  }

  interruptClear(options = null) {
    const immediate = Boolean(options?.immediate)
    const reason = options?.reason || 'interrupted'
    if (this._state !== SUSPENDED_MACHINERY_STATES.CLEARING && !this._activeHazard) {
      this._state = SUSPENDED_MACHINERY_STATES.IDLE
      this._progress = 0
      return false
    }

    const prevHazard = this._activeHazard
    const wasCommitted = this._clearingCommitted

    if (prevHazard && !prevHazard.isDisposed && !wasCommitted) {
      const revertedCol = prevHazard.setMachineryClearProgress?.(0)
      if (revertedCol) {
        this.engine?._syncHazardColliders?.({ allowPushOut: false })
      }
    }

    this._state = SUSPENDED_MACHINERY_STATES.IDLE
    this._activeHazard = null
    this._elapsed = 0
    this._progress = 0
    this._clearingCommitted = false
    this._needsApproach = false
    this._hasFollowStep = false
    this._animatorPayload.mode = SUSPENDED_MACHINERY_ANIM_MODES.NONE
    this._animatorPayload.progress = 0
    this._animatorPayload.phase = 'idle'
    this._animatorPayload.active = false

    if (this.engine?._motionSample) {
      this.engine._motionSample.suspendedMachinery = null
    }
    if (immediate) {
      this.engine?._playerAnimator?.clearSuspendedMachineryState?.()
    }
    const playerPos = this.engine?._playerWorldPos
    if (this.engine?.cameraRig && playerPos) {
      this.engine.cameraRig.setPlayerPosition(playerPos.x, playerPos.y, playerPos.z)
    }
    this.engine?.syncPlayerVisibility?.()
    this.engine?._notifyStealthChange?.(true)
    return { interrupted: true, reason, committed: wasCommitted }
  }

  _commitClear(hazard) {
    if (this._clearingCommitted || !hazard || hazard.isDisposed) return false
    this._clearingCommitted = true

    hazard.setMachineryClearProgress?.(1, this._approachLocalDir)
    hazard.clearAftermath?.()

    this.engine?._syncHazardColliders?.({ allowPushOut: false })
    const anchor = this._getMachineryAnchor(hazard) || this.engine?._playerWorldPos
    if (anchor) {
      this.engine?.emitSound?.(
        anchor,
        SUSPENDED_MACHINERY_ANIM_CONFIG.soundEmitRange,
        0.5
      )
      this.engine?.audioEngine?.onHazardInteraction?.(
        'clear_machinery',
        hazard.type,
        anchor
      )
    }
    this.engine?._notifyStealthChange?.(true)
    return true
  }

  update(delta = 0) {
    if (this.isDisposed || !this.engine) return
    if (this._state !== SUSPENDED_MACHINERY_STATES.CLEARING) return

    const dt = Number.isFinite(delta) ? Math.max(0, Math.min(0.1, delta)) : 0
    const haz = this._activeHazard
    const playerPos = this.engine._playerWorldPos
    const maze = this.engine._currentMaze

    if (
      !haz ||
      haz.isDisposed ||
      !playerPos ||
      !maze ||
      this.engine.isGameOver ||
      this.engine.hasWon ||
      this.engine.isPaused
    ) {
      this.interruptClear({ immediate: true, reason: 'invalid_state' })
      return
    }

    const isStillCollapsed =
      haz.state === HAZARD_STATES.DISABLED || haz.isPermanentlyCollapsed
    if (!this._clearingCommitted && (!isStillCollapsed || haz.isAftermathCleared)) {
      this.interruptClear({ immediate: true, reason: 'hazard_state_changed' })
      return
    }

    const anchor = this._getMachineryAnchor(haz)
    if (!anchor) {
      this.interruptClear({ immediate: true, reason: 'missing_anchor' })
      return
    }

    const moveRadius = this._getMoveRadius()
    const currentDist = Math.hypot(playerPos.x - anchor.x, playerPos.z - anchor.z)
    if (currentDist > SUSPENDED_MACHINERY_ANIM_CONFIG.maxActiveBreakoutDistance) {
      this.interruptClear({ immediate: false, reason: 'out_of_range' })
      return
    }

    if (
      !this._clearingCommitted &&
      !this._isPositionSafeFromMachinery(haz, playerPos.x, playerPos.z, moveRadius)
    ) {
      this.interruptClear({ immediate: true, reason: 'entered_fallen_machinery' })
      return
    }

    this._elapsed += dt
    this._progress = clamp(this._elapsed / Math.max(0.1, this._duration), 0, 1)

    // Visually & physically slide fallen machinery + debris + OBB collider first so live OBB safety checks reflect current pose
    const clearVisualProgress = computeSuspendedMachineryClearVisualProgress(
      this._progress
    )
    if (!this._clearingCommitted) {
      const colChanged = haz.setMachineryClearProgress?.(
        clearVisualProgress,
        this._approachLocalDir
      )
      if (colChanged) {
        this.engine._syncHazardColliders?.({ allowPushOut: false })
      }
    }

    // Stage 1: Smooth approach to bracing stance, followed by continuous coupled follow-through across heaves & reposition
    const approachEnd = SUSPENDED_MACHINERY_ANIM_CONFIG.approachEndProgress
    const braceEnd = SUSPENDED_MACHINERY_ANIM_CONFIG.braceEndProgress
    const heave1End = SUSPENDED_MACHINERY_ANIM_CONFIG.heave1EndProgress
    const reposEnd = SUSPENDED_MACHINERY_ANIM_CONFIG.repositionEndProgress
    const completeP = SUSPENDED_MACHINERY_ANIM_CONFIG.completionProgress
    const approachT = smoothstep01(this._progress / Math.max(0.05, approachEnd))
    let desiredX = null
    let desiredZ = null
    if (this._needsApproach && this._progress <= braceEnd) {
      desiredX = lerp(this._startPos.x, this._approachPos.x, approachT)
      desiredZ = lerp(this._startPos.z, this._approachPos.z, approachT)
    } else if (
      this._hasFollowStep &&
      this._progress >= braceEnd &&
      this._progress <= completeP
    ) {
      const livePose =
        typeof haz.getSuspendedMachineryPoseAtProgress === 'function'
          ? haz.getSuspendedMachineryPoseAtProgress(clearVisualProgress)
          : null
      if (livePose) {
        let deltaX = livePose.cx - this._startAnchor.x
        let deltaZ = livePose.cz - this._startAnchor.z
        const maxTravel = SUSPENDED_MACHINERY_ANIM_CONFIG.followStepDistance
        const deltaLen = Math.hypot(deltaX, deltaZ)
        if (deltaLen > maxTravel && deltaLen > 1e-4) {
          const s = maxTravel / deltaLen
          deltaX *= s
          deltaZ *= s
        }
        let followGain
        if (this._progress < heave1End) {
          followGain = lerp(
            0.54,
            0.74,
            smoothstep01((this._progress - braceEnd) / Math.max(0.05, heave1End - braceEnd))
          )
        } else if (this._progress < reposEnd) {
          followGain = lerp(
            0.74,
            0.9,
            smoothstep01((this._progress - heave1End) / Math.max(0.04, reposEnd - heave1End))
          )
        } else {
          followGain = lerp(
            0.9,
            0.96,
            smoothstep01((this._progress - reposEnd) / Math.max(0.05, completeP - reposEnd))
          )
        }
        desiredX = this._approachPos.x + deltaX * followGain
        desiredZ = this._approachPos.z + deltaZ * followGain
        this._followStepPos.x = desiredX
        this._followStepPos.z = desiredZ
      }
    }

    if (desiredX !== null && desiredZ !== null) {
      const stepDx = desiredX - playerPos.x
      const stepDz = desiredZ - playerPos.z
      if (Math.hypot(stepDx, stepDz) > 1e-4) {
        const res = moveWithSubsteps(
          playerPos.x,
          playerPos.z,
          stepDx,
          stepDz,
          maze,
          {
            radius: moveRadius,
            propColliders: this.engine._propCollisionIndex || null,
            allowStepOver: true,
          }
        )
        if (
          this._clearingCommitted ||
          this._isPositionSafeFromMachinery(haz, res.x, res.z, moveRadius)
        ) {
          playerPos.x = res.x
          playerPos.z = res.z
          if (this.engine._playerGroup) {
            this.engine._playerGroup.position.x = res.x
            this.engine._playerGroup.position.z = res.z
          }
          if (this.engine.cameraRig) {
            const fpEyeOffset =
              this.engine.cameraRig.getMode?.() === CAMERA_MODES.FIRST_PERSON
                ? this.getFirstPersonEyeOffsetY()
                : 0
            this.engine.cameraRig.setPlayerPosition(
              playerPos.x,
              playerPos.y + fpEyeOffset,
              playerPos.z
            )
          }
        }
      }
    }

    // Track live machinery center yaw without overriding 3P Free Look orbit yaw
    if (this.engine._playerGroup && this._progress < completeP) {
      const liveAnchor = this._getMachineryAnchor(haz) || anchor
      const faceDx = liveAnchor.x - playerPos.x
      const faceDz = liveAnchor.z - playerPos.z
      if (Math.hypot(faceDx, faceDz) > 0.15) {
        this._targetYaw = Math.atan2(-faceDx, -faceDz)
      }
      const isFirstPerson = this.engine.cameraRig?.getMode?.() === CAMERA_MODES.FIRST_PERSON
      if (
        isFirstPerson &&
        this._progress > SUSPENDED_MACHINERY_ANIM_CONFIG.braceEndProgress
      ) {
        const lookYaw = this.engine.cameraRig?.getLookDirection?.()?.yaw
        if (Number.isFinite(lookYaw)) {
          this.engine._playerGroup.rotation.y = lookYaw
        }
      } else {
        const curYaw = this.engine._playerGroup.rotation.y
        const diff = shortestAngleDiff(this._targetYaw, curYaw)
        const turnAlpha = dt > 0 ? 1 - Math.exp(-12 * dt) : 1
        const nextYaw =
          Math.abs(diff) < 1e-3 ? this._targetYaw : curYaw + diff * turnAlpha
        this.engine._playerGroup.rotation.y = nextYaw
        this.engine.cameraRig?.setCharacterYaw?.(nextYaw)
      }
      this.engine._syncFlashlightRig?.()
    }

    // Atomic commit strictly at >= completionProgress (0.86)
    if (
      !this._clearingCommitted &&
      this._progress >= SUSPENDED_MACHINERY_ANIM_CONFIG.completionProgress
    ) {
      this._commitClear(haz)
    }

    // Stage 6: Release hands cleanly & withdraw back to neutral standing
    if (this._progress >= 1) {
      this._state = SUSPENDED_MACHINERY_STATES.CLEARED
      this._activeHazard = null
      this._elapsed = 0
      this._progress = 0
      this._needsApproach = false
      this._hasFollowStep = false
      this._animatorPayload.mode = SUSPENDED_MACHINERY_ANIM_MODES.NONE
      this._animatorPayload.progress = 0
      this._animatorPayload.phase = 'idle'
      this._animatorPayload.active = false
      if (this.engine._motionSample) {
        this.engine._motionSample.suspendedMachinery = null
      }
      if (this.engine.cameraRig && playerPos) {
        this.engine.cameraRig.setPlayerPosition(playerPos.x, playerPos.y, playerPos.z)
      }
      this.engine.syncPlayerVisibility?.()
      this.engine._notifyStealthChange?.(true)
    }
  }

  reset() {
    this.interruptClear({ immediate: true, reason: 'reset' })
    this._state = SUSPENDED_MACHINERY_STATES.IDLE
  }

  dispose() {
    if (this.isDisposed) return false
    this.reset()
    this.isDisposed = true
    this.engine = null
    return true
  }
}
