  import * as THREE from 'three'
  import { WALL_COLLAPSE_CONSTANTS, HAZARD_TYPES } from '../generation/hazardPlacement.js'
  import {
    hasLineOfSightInMaze,
    moveWithSubsteps,
  } from '../world/gridCollision.js'
  import { hasUnobstructedPropLineOfSight } from '../world/propCollision.js'
  import { PLAYER_RADIUS } from '../world/worldCoords.js'
  import { CAMERA_MODES } from './CameraRig.js'
  import { HAZARD_STATES } from './HazardAgent.js'
  import { WALL_COLLAPSE_ANIM_MODES } from './PlayerAnimator.js'

  export const WALL_COLLAPSE_STATES = {
    IDLE: 'idle',
    CLEARING: 'clearing',
    CLEARED: 'cleared',
  }

  export const WALL_COLLAPSE_ANIM_CONFIG = {
    clearDurationSec: 2.7,
    approachEndProgress: 0.14,
    braceEndProgress: 0.24,
    cycle1EndProgress: 0.5,
    cycle2EndProgress: 0.74,
    completionProgress: 0.86,
    releaseEndProgress: 0.94,
    maxReachDistance: 2.45,
    maxActiveBreakoutDistance: 3.15,
    safeEdgePad: 0.24,
    safeClearancePad: 0.01,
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
   * Maps total animation progress [0, 1] onto visual fallen masonry clearing
   * progress [0, 1] synchronized with the two heavy lift/stow cycles and the final
   * rubble & rebar sweep before atomic completion at `completionProgress` (0.86).
   */
  export function computeWallClearVisualProgress(animProgress) {
    const p = clamp(animProgress, 0, 1)
    const braceEnd = WALL_COLLAPSE_ANIM_CONFIG.braceEndProgress
    const completeP = WALL_COLLAPSE_ANIM_CONFIG.completionProgress
    if (p <= braceEnd) return 0
    if (p >= completeP) return 1
    return clamp((p - braceEnd) / Math.max(0.05, completeP - braceEnd), 0, 1)
  }

  /**
   * Controller managing grounded physical player clearing of collapsed `WALL_COLLAPSE`
   * masonry: collision-safe stance approach beside the expanded 3-OBB rubble pile,
   * two-handed lifting & transferring of fallen slabs/heavy masonry to wall margin,
   * atomic aftermath collider clearing at `completionProgress`, and clean interruption/reset.
   */
  export class WallCollapseController {
    constructor(engine = null) {
      this.isDisposed = false
      this.engine = engine

      this._state = WALL_COLLAPSE_STATES.IDLE
      this._activeHazard = null
      this._elapsed = 0
      this._duration = WALL_COLLAPSE_ANIM_CONFIG.clearDurationSec
      this._progress = 0
      this._clearingCommitted = false
      this._needsApproach = false
      this._targetYaw = 0
      this._startYaw = 0
      this._turnSign = 1

      this._startPos = { x: 0, z: 0 }
      this._approachPos = { x: 0, z: 0 }
      this._approachLocalDir = { lx: 0, lz: 1 }

      this._animatorPayload = {
        mode: WALL_COLLAPSE_ANIM_MODES.NONE,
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
      return this._state === WALL_COLLAPSE_STATES.CLEARING && Boolean(this._activeHazard)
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
      if (p < WALL_COLLAPSE_ANIM_CONFIG.approachEndProgress) {
        phase = 'approach'
      } else if (p < WALL_COLLAPSE_ANIM_CONFIG.braceEndProgress) {
        phase = 'brace_lower'
      } else if (p < WALL_COLLAPSE_ANIM_CONFIG.cycle1EndProgress) {
        phase = 'lift_stow_primary'
      } else if (p < WALL_COLLAPSE_ANIM_CONFIG.cycle2EndProgress) {
        phase = 'lift_stow_secondary'
      } else if (p < WALL_COLLAPSE_ANIM_CONFIG.completionProgress) {
        phase = 'sweep_rubble'
      } else if (p < WALL_COLLAPSE_ANIM_CONFIG.releaseEndProgress) {
        phase = 'release'
      }
      this._animatorPayload.mode = WALL_COLLAPSE_ANIM_MODES.CLEAR
      this._animatorPayload.progress = p
      this._animatorPayload.phase = phase
      this._animatorPayload.turnSign = this._turnSign
      this._animatorPayload.isFirstPerson =
        this.engine?.cameraRig?.getMode?.() === CAMERA_MODES.FIRST_PERSON
      this._animatorPayload.active = true
      return this._animatorPayload
    }

    /**
     * Smooth First-Person crouch & lift eye-height offset (meters) synchronized with
     * brace, heavy lift/stow, sweep, and withdraw phases. Returns 0 when inactive.
     */
    getFirstPersonEyeOffsetY() {
      if (this._state !== WALL_COLLAPSE_STATES.CLEARING || !this._activeHazard) {
        return 0
      }
      const p = this._progress
      const approachEnd = WALL_COLLAPSE_ANIM_CONFIG.approachEndProgress
      const braceEnd = WALL_COLLAPSE_ANIM_CONFIG.braceEndProgress
      const cycle1End = WALL_COLLAPSE_ANIM_CONFIG.cycle1EndProgress
      const cycle2End = WALL_COLLAPSE_ANIM_CONFIG.cycle2EndProgress
      const completeP = WALL_COLLAPSE_ANIM_CONFIG.completionProgress

      if (p < approachEnd) {
        return -0.07 * smoothstep01(p / Math.max(0.05, approachEnd))
      }
      if (p < braceEnd) {
        const u = smoothstep01((p - approachEnd) / Math.max(0.04, braceEnd - approachEnd))
        return lerp(-0.07, -0.38, u)
      }
      if (p < cycle1End) {
        const u = clamp((p - braceEnd) / Math.max(0.05, cycle1End - braceEnd), 0, 1)
        return lerp(-0.38, -0.18, Math.sin(u * Math.PI))
      }
      if (p < cycle2End) {
        const u = clamp((p - cycle1End) / Math.max(0.05, cycle2End - cycle1End), 0, 1)
        return lerp(-0.36, -0.19, Math.sin(u * Math.PI))
      }
      if (p < completeP) {
        return -0.35
      }
      const u = smoothstep01((p - completeP) / Math.max(0.04, 1 - completeP))
      return lerp(-0.35, 0, u)
    }

    _getPileAnchor(hazard) {
      if (!hazard) return null
      if (hazard.dangerWorldPos) return hazard.dangerWorldPos
      if (typeof hazard.getInteractionAnchor === 'function') {
        return hazard.getInteractionAnchor()
      }
      return hazard.worldPos || hazard.cellWorldPos || null
    }

    _getPileOrigin(hazard) {
      return hazard?.cellWorldPos || hazard?.worldPos || hazard?.dangerWorldPos || null
    }

    _getMoveRadius() {
      return Number.isFinite(this.engine?.movementConfig?.radius)
        ? this.engine.movementConfig.radius
        : PLAYER_RADIUS
    }

    /**
     * Returns true only when `(x, z)` with player collision circle `radius` stays strictly
     * outside ALL 3 overlapping `WALL_COLLAPSE` aftermath OBB colliders.
     */
    _isPositionSafeFromWallCollapse(
      hazard,
      x,
      z,
      radius = PLAYER_RADIUS,
      extraPad = WALL_COLLAPSE_ANIM_CONFIG.safeClearancePad
    ) {
      if (!hazard || !Number.isFinite(x) || !Number.isFinite(z)) return false
      const origin = this._getPileOrigin(hazard)
      if (!origin) return false
      const yaw = Number.isFinite(hazard.wallYaw) ? hazard.wallYaw : 0
      const cos = Math.cos(yaw)
      const sin = Math.sin(yaw)
      const dx = x - origin.x
      const dz = z - origin.z
      const lx = dx * cos - dz * sin
      const lz = dx * sin + dz * cos

      const minClearance =
        Math.max(0, Number(radius) || 0) + Math.max(0, Number(extraPad) || 0)
      const clusters = WALL_COLLAPSE_CONSTANTS.aftermathClusters
      for (let i = 0; i < clusters.length; i += 1) {
        const cl = clusters[i]
        const relX = lx - (cl.localX || 0)
        const relZ = lz - (cl.localZ || 0)
        const cYaw = cl.yawOffset || 0
        const cc = cYaw !== 0 ? Math.cos(cYaw) : 1
        const cs = cYaw !== 0 ? Math.sin(cYaw) : 0
        const ox = relX * cc - relZ * cs
        const oz = relX * cs + relZ * cc
        const clampedX = clamp(ox, -cl.halfW, cl.halfW)
        const clampedZ = clamp(oz, -cl.halfD, cl.halfD)
        const dist = Math.hypot(ox - clampedX, oz - clampedZ)
        if (dist <= minClearance) {
          return false
        }
      }
      return true
    }

    _hasClearSightToPile(fromX, fromZ, anchor, maze, propColliders, hazardId) {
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

    _evaluateApproachCandidate(hazard, playerPos, targetPos, anchor, moveRadius) {
      const maze = this.engine?._currentMaze
      const propColliders = this.engine?._propCollisionIndex || null
      if (!maze || !playerPos || !targetPos || !anchor) return null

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
          if (!this._isPositionSafeFromWallCollapse(hazard, curX, curZ, moveRadius)) {
            return null
          }
        }
        if (Math.hypot(curX - targetPos.x, curZ - targetPos.z) > 0.38) {
          return null
        }
      } else if (!this._isPositionSafeFromWallCollapse(hazard, curX, curZ, moveRadius)) {
        return null
      }

      const origin = this._getPileOrigin(hazard)
      const yaw = Number.isFinite(hazard.wallYaw) ? hazard.wallYaw : 0
      const cos = Math.cos(yaw)
      const sin = Math.sin(yaw)
      const dx = curX - origin.x
      const dz = curZ - origin.z
      const lx = dx * cos - dz * sin
      const lz = dx * sin + dz * cos
      const clampedZ = clamp(lz, -1.24, -0.2)
      const refX = origin.x + clampedZ * sin
      const refZ = origin.z + clampedZ * cos
      const distAnchor = Math.hypot(curX - anchor.x, curZ - anchor.z)
      const distBand = Math.hypot(curX - refX, curZ - refZ)
      if (
        Math.min(distAnchor, distBand) >
        WALL_COLLAPSE_ANIM_CONFIG.maxReachDistance + 0.08
      ) {
        return null
      }

      const sightTarget = distBand < distAnchor ? { x: refX, z: refZ } : anchor
      if (!this._hasClearSightToPile(curX, curZ, sightTarget, maze, propColliders, hazard.id)) {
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
     * Computes a collision-safe working edge beside the expanded 3-OBB masonry pile
     * (along the opposite corridor lane and lateral flanks when open), returning `null`
     * if no valid collision-free working stance exists.
     */
    _resolveSafeApproachTarget(hazard, playerPos) {
      const anchor = this._getPileAnchor(hazard)
      const origin = this._getPileOrigin(hazard)
      const maze = this.engine?._currentMaze
      if (!hazard || !playerPos || !anchor || !origin || !maze) {
        return null
      }

      const moveRadius = this._getMoveRadius()
      const yaw = Number.isFinite(hazard.wallYaw) ? hazard.wallYaw : 0
      const cos = Math.cos(yaw)
      const sin = Math.sin(yaw)

      const toWorld = (lx, lz) => ({
        x: origin.x + lx * cos + lz * sin,
        z: origin.z - lx * sin + lz * cos,
      })

      const centeredFrontZ = 0.22 + moveRadius + 0.14 // ~1.11 m (balanced inside [0.97, 1.25] 1-tile opposite lane)
      const frontEdgeZ = 0.22 + moveRadius + WALL_COLLAPSE_ANIM_CONFIG.safeEdgePad // ~1.21 m
      const flankX = 1.64 + moveRadius + WALL_COLLAPSE_ANIM_CONFIG.safeEdgePad // ~2.63 m

      const localCandidates = [
        { lx: 0, lz: centeredFrontZ },
        { lx: -0.42, lz: centeredFrontZ },
        { lx: 0.42, lz: centeredFrontZ },
        { lx: 0, lz: frontEdgeZ },
        { lx: -0.48, lz: frontEdgeZ },
        { lx: 0.48, lz: frontEdgeZ },
        { lx: 0, lz: frontEdgeZ + 0.24 },
        { lx: -0.65, lz: frontEdgeZ + 0.2 },
        { lx: 0.65, lz: frontEdgeZ + 0.2 },
        { lx: -flankX, lz: -0.62 },
        { lx: flankX, lz: -0.62 },
        { lx: -flankX, lz: 0.1 },
        { lx: flankX, lz: 0.1 },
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
          moveRadius
        )
        if (!evaluated) continue

        const idealErr = Math.abs(evaluated.distAnchor - 1.48)
        const score =
          100 -
          idealErr * 16 -
          evaluated.moveDist * 14 -
          (isFallback ? 4 : 0)
        if (score > bestScore) {
          bestScore = score
          best = evaluated
        }
      }

      if (!best) return null

      const len = Math.hypot(best.lx, best.lz + 0.85)
      const approachLocalDir =
        len > 1e-4 ? { lx: best.lx / len, lz: (best.lz + 0.85) / len } : { lx: 0, lz: 1 }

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

    _findReachableCollapsedWall(playerPos = null) {
      const pos = playerPos || this.engine?._playerWorldPos
      const hazards = this.engine?.hazardManager?.getHazards?.()
      if (!pos || !Array.isArray(hazards)) return null

      let bestHaz = null
      let bestDist = Infinity
      for (let i = 0; i < hazards.length; i += 1) {
        const h = hazards[i]
        if (
          h &&
          h.type === HAZARD_TYPES.WALL_COLLAPSE &&
          !h.isDisposed &&
          (h.state === HAZARD_STATES.DISABLED || h.isPermanentlyCollapsed) &&
          !h.isAftermathCleared
        ) {
          const anchor = this._getPileAnchor(h)
          if (!anchor) continue
          const d = Math.hypot(pos.x - anchor.x, pos.z - anchor.z)
          if (d <= WALL_COLLAPSE_ANIM_CONFIG.maxReachDistance + 0.5 && d < bestDist) {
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
      if (this._state === WALL_COLLAPSE_STATES.CLEARING) {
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
        this.engine.waterTankController?.isActive?.() ||
        this.engine.suspendedMachineryController?.isActive?.() ||
        this.engine.ventilationDuctController?.isActive?.()
      ) {
        return { ok: false, reason: 'busy_other_controller' }
      }

      const playerPos = options?.playerWorldPos || this.engine._playerWorldPos
      const activeHaz = hazard || this._findReachableCollapsedWall(playerPos)
      if (!activeHaz) {
        return { ok: false, reason: 'no_target' }
      }
      const isCollapsed =
        activeHaz.state === HAZARD_STATES.DISABLED || activeHaz.isPermanentlyCollapsed
      if (
        activeHaz.type !== HAZARD_TYPES.WALL_COLLAPSE ||
        activeHaz.isDisposed ||
        !isCollapsed ||
        activeHaz.isAftermathCleared
      ) {
        return { ok: false, reason: 'invalid_target' }
      }

      const anchor = this._getPileAnchor(activeHaz)
      const origin = this._getPileOrigin(activeHaz)
      if (!playerPos || !anchor || !origin) {
        return { ok: false, reason: 'missing_context' }
      }

      const moveRadius = this._getMoveRadius()
      if (!this._isPositionSafeFromWallCollapse(activeHaz, playerPos.x, playerPos.z, moveRadius)) {
        return { ok: false, reason: 'inside_rubble_pile' }
      }

      // Distance & LOS parity with HazardAgent._resolveInteractionTarget(2.25 m)
      const yaw = Number.isFinite(activeHaz.wallYaw) ? activeHaz.wallYaw : 0
      const cos = Math.cos(yaw)
      const sin = Math.sin(yaw)
      const dx = playerPos.x - origin.x
      const dz = playerPos.z - origin.z
      const lz = dx * sin + dz * cos
      const clampedZ = clamp(lz, -1.24, -0.2)
      const bandX = origin.x + clampedZ * sin
      const bandZ = origin.z + clampedZ * cos
      const distAnchor = Math.hypot(playerPos.x - anchor.x, playerPos.z - anchor.z)
      const distBand = Math.hypot(playerPos.x - bandX, playerPos.z - bandZ)
      if (Math.min(distAnchor, distBand) > 2.25) {
        return { ok: false, reason: 'out_of_range' }
      }

      const maze = this.engine._currentMaze
      const propColliders =
        options?.propColliders !== undefined
          ? options.propColliders
          : this.engine._propCollisionIndex || null
      const sightPoint = distBand < distAnchor ? { x: bandX, z: bandZ } : anchor
      if (
        !this._hasClearSightToPile(
          playerPos.x,
          playerPos.z,
          sightPoint,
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
     * so clicking fallen wall masonry starts clearing immediately without being swallowed
     * by drag-look jitter.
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
      const yaw = Number.isFinite(haz.wallYaw) ? haz.wallYaw : 0
      const cos = Math.cos(yaw)
      const sin = Math.sin(yaw)

      const sampleLocal = [
        { lx: 0, y: 0.22, lz: -1.1 },
        { lx: -0.9, y: 0.24, lz: -0.95 },
        { lx: 0.9, y: 0.24, lz: -0.95 },
        { lx: -0.55, y: 0.16, lz: -0.25 },
        { lx: 0.55, y: 0.16, lz: -0.25 },
        { lx: 0, y: 0.9, lz: -1.75 },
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

      const { hazard: activeHaz, playerPos, anchor, approach } = eligibility

      this._state = WALL_COLLAPSE_STATES.CLEARING
      this._activeHazard = activeHaz
      this._elapsed = 0
      this._duration = WALL_COLLAPSE_ANIM_CONFIG.clearDurationSec
      this._progress = 0
      this._clearingCommitted = false

      this._startPos.x = playerPos.x
      this._startPos.z = playerPos.z
      this._approachPos.x = approach.x
      this._approachPos.z = approach.z
      this._approachLocalDir.lx = approach.approachLocalDir.lx
      this._approachLocalDir.lz = approach.approachLocalDir.lz
      this._needsApproach = approach.moveDist > 0.03
      this._turnSign = approach.lx >= 0 ? 1 : -1

      const faceDx = anchor.x - approach.x
      const faceDz = anchor.z - approach.z
      this._targetYaw = Math.atan2(-faceDx, -faceDz)
      this._startYaw =
        this.engine._playerGroup?.rotation?.y ??
        this.engine.cameraRig?.getCharacterDirection?.()?.yaw ??
        this.engine.cameraRig?.getLookDirection?.()?.yaw ??
        this._targetYaw

      activeHaz.setWallClearProgress?.(0, this._approachLocalDir)
      this.engine.syncPlayerVisibility?.()
      this.engine._notifyStealthChange?.(true)

      return {
        handled: true,
        action: 'clear_rubble',
        hazard: activeHaz,
        isClearing: true,
        clearAftermath: false,
        emitSoundRange: 0,
      }
    }

    onMovementInput(hasMovementInput = false) {
      if (!hasMovementInput) return false
      if (this._state === WALL_COLLAPSE_STATES.CLEARING) {
        this.interruptClear({ immediate: false, reason: 'movement' })
        return true
      }
      return false
    }

    interruptClear(options = null) {
      const immediate = Boolean(options?.immediate)
      const reason = options?.reason || 'interrupted'
      if (this._state !== WALL_COLLAPSE_STATES.CLEARING && !this._activeHazard) {
        this._state = WALL_COLLAPSE_STATES.IDLE
        this._progress = 0
        return false
      }

      const prevHazard = this._activeHazard
      const wasCommitted = this._clearingCommitted

      if (prevHazard && !prevHazard.isDisposed && !wasCommitted) {
        prevHazard.setWallClearProgress?.(0)
      }

      this._state = WALL_COLLAPSE_STATES.IDLE
      this._activeHazard = null
      this._elapsed = 0
      this._progress = 0
      this._clearingCommitted = false
      this._needsApproach = false
      this._animatorPayload.mode = WALL_COLLAPSE_ANIM_MODES.NONE
      this._animatorPayload.progress = 0
      this._animatorPayload.phase = 'idle'
      this._animatorPayload.active = false

      if (this.engine?._motionSample) {
        this.engine._motionSample.wallCollapse = null
      }
      if (immediate) {
        this.engine?._playerAnimator?.clearWallCollapseState?.()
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

      hazard.setWallClearProgress?.(1, this._approachLocalDir)
      hazard.clearAftermath?.()

      this.engine?._syncHazardColliders?.({ allowPushOut: false })
      const anchor = this._getPileAnchor(hazard) || this.engine?._playerWorldPos
      if (anchor) {
        this.engine?.emitSound?.(anchor, WALL_COLLAPSE_ANIM_CONFIG.soundEmitRange, 0.5)
        this.engine?.audioEngine?.onHazardInteraction?.(
          'clear_rubble',
          hazard.type,
          anchor
        )
      }
      this.engine?._notifyStealthChange?.(true)
      return true
    }

    update(delta = 0) {
      if (this.isDisposed || !this.engine) return
      if (this._state !== WALL_COLLAPSE_STATES.CLEARING) return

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

      const anchor = this._getPileAnchor(haz)
      if (!anchor) {
        this.interruptClear({ immediate: true, reason: 'missing_anchor' })
        return
      }

      const moveRadius = this._getMoveRadius()
      const currentDist = Math.hypot(playerPos.x - anchor.x, playerPos.z - anchor.z)
      if (currentDist > WALL_COLLAPSE_ANIM_CONFIG.maxActiveBreakoutDistance) {
        this.interruptClear({ immediate: false, reason: 'out_of_range' })
        return
      }

      if (
        !this._clearingCommitted &&
        !this._isPositionSafeFromWallCollapse(haz, playerPos.x, playerPos.z, moveRadius)
      ) {
        this.interruptClear({ immediate: true, reason: 'entered_rubble_pile' })
        return
      }

      this._elapsed += dt
      this._progress = clamp(this._elapsed / Math.max(0.1, this._duration), 0, 1)

      // Stage 1: Smooth collision-safe approach to safe working stance beside masonry pile
      const approachT = smoothstep01(
        this._progress / Math.max(0.05, WALL_COLLAPSE_ANIM_CONFIG.approachEndProgress)
      )
      if (
        this._needsApproach &&
        this._progress <= WALL_COLLAPSE_ANIM_CONFIG.approachEndProgress + 0.05
      ) {
        const targetX = lerp(this._startPos.x, this._approachPos.x, approachT)
        const targetZ = lerp(this._startPos.z, this._approachPos.z, approachT)
        const stepDx = targetX - playerPos.x
        const stepDz = targetZ - playerPos.z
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
            this._isPositionSafeFromWallCollapse(haz, res.x, res.z, moveRadius)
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

      // Smoothly turn character body to face masonry pile without snapping Free Look orbit yaw
      if (
        this.engine._playerGroup &&
        this._progress < WALL_COLLAPSE_ANIM_CONFIG.completionProgress
      ) {
        const isFirstPerson = this.engine.cameraRig?.getMode?.() === CAMERA_MODES.FIRST_PERSON
        if (isFirstPerson && this._progress > WALL_COLLAPSE_ANIM_CONFIG.braceEndProgress) {
          const lookYaw = this.engine.cameraRig?.getLookDirection?.()?.yaw
          if (Number.isFinite(lookYaw)) {
            this.engine._playerGroup.rotation.y = lookYaw
          }
        } else {
          const curYaw = this.engine._playerGroup.rotation.y
          const diff = shortestAngleDiff(this._targetYaw, curYaw)
          const turnAlpha = dt > 0 ? 1 - Math.exp(-12 * dt) : 1
          const nextYaw = Math.abs(diff) < 1e-3 ? this._targetYaw : curYaw + diff * turnAlpha
          this.engine._playerGroup.rotation.y = nextYaw
          this.engine.cameraRig?.setCharacterYaw?.(nextYaw)
        }
        this.engine._syncFlashlightRig?.()
      }

      // Visually lift & move actual fallen wall slabs and masonry chunks toward wall margin
      const clearVisualProgress = computeWallClearVisualProgress(this._progress)
      if (!this._clearingCommitted) {
        haz.setWallClearProgress?.(clearVisualProgress, this._approachLocalDir)
      }

      // Atomic commit strictly at >= completionProgress (0.86)
      if (
        !this._clearingCommitted &&
        this._progress >= WALL_COLLAPSE_ANIM_CONFIG.completionProgress
      ) {
        this._commitClear(haz)
      }

      // Stage 6: Release & withdraw smoothly back to neutral standing
      if (this._progress >= 1) {
        this._state = WALL_COLLAPSE_STATES.CLEARED
        this._activeHazard = null
        this._elapsed = 0
        this._progress = 0
        this._needsApproach = false
        this._animatorPayload.mode = WALL_COLLAPSE_ANIM_MODES.NONE
        this._animatorPayload.progress = 0
        this._animatorPayload.phase = 'idle'
        this._animatorPayload.active = false
        if (this.engine._motionSample) {
          this.engine._motionSample.wallCollapse = null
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
      this._state = WALL_COLLAPSE_STATES.IDLE
    }

    dispose() {
      if (this.isDisposed) return false
      this.reset()
      this.isDisposed = true
      this.engine = null
      return true
    }
  }
