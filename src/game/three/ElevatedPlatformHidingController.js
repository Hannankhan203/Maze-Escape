// Elevated platform hiding spot interaction and threat denial controller.
import { HIDING_SPOT_TYPES } from '../mechanics/hidingConfig.js'
import { CAMERA_MODES } from './CameraRig.js'
import { ENEMY_STATES } from './EnemyAgent.js'

export const ELEVATED_PLATFORM_STATES = {
  IDLE: 'idle',
  ENTERING_APPROACH: 'entering_approach',
  ENTERING_REACH: 'entering_reach',
  ENTERING_GRIP: 'entering_grip',
  ENTERING_PULL_UP: 'entering_pull_up',
  ENTERING_TRANSITION: 'entering_transition',
  ENTERING_SETTLE: 'entering_settle',
  CONCEALED: 'concealed',
  EXITING_PREPARE: 'exiting_prepare',
  EXITING_GRIP_EDGE: 'exiting_grip_edge',
  EXITING_CLIMB_DOWN: 'exiting_climb_down',
  EXITING_LAND: 'exiting_land',
}

export const ELEVATED_PLATFORM_EXIT_URGENCIES = {
  FAST: 'fast',
  CAUTIOUS: 'cautious',
}

export const ELEVATED_PLATFORM_ANIM_MODES = {
  NONE: 'none',
  ENTER_APPROACH: 'enter_approach',
  ENTER_REACH: 'enter_reach',
  ENTER_GRIP: 'enter_grip',
  ENTER_PULL_UP: 'enter_pull_up',
  ENTER_TRANSITION: 'enter_transition',
  ENTER_SETTLE: 'enter_settle',
  CONCEALED: 'concealed',
  EXIT_PREPARE_FAST: 'exit_prepare_fast',
  EXIT_GRIP_EDGE_FAST: 'exit_grip_edge_fast',
  EXIT_CLIMB_DOWN_FAST: 'exit_climb_down_fast',
  EXIT_LAND_FAST: 'exit_land_fast',
  EXIT_PREPARE_CAUTIOUS: 'exit_prepare_cautious',
  EXIT_GRIP_EDGE_CAUTIOUS: 'exit_grip_edge_cautious',
  EXIT_CLIMB_DOWN_CAUTIOUS: 'exit_climb_down_cautious',
  EXIT_LAND_CAUTIOUS: 'exit_land_cautious',
}

export const ELEVATED_PLATFORM_TIMINGS = {
  // Fast, physical hand-based haul-up onto the 1.88m elevated platform (~1.16s total)
  enterApproachSec: 0.14,
  enterReachSec: 0.16,
  enterGripSec: 0.12,
  enterPullUpSec: 0.34,
  enterTransitionSec: 0.24,
  enterSettleSec: 0.16,
  // Urgent fast climb-down when enemy is nearby or forced (~0.68s total)
  fastExitPrepareSec: 0.14,
  fastExitGripEdgeSec: 0.14,
  fastExitClimbDownSec: 0.24,
  fastExitLandSec: 0.16,
  // Controlled cautious climb-down when corridor is clear (~1.14s total)
  cautiousExitPrepareSec: 0.24,
  cautiousExitGripEdgeSec: 0.24,
  cautiousExitClimbDownSec: 0.4,
  cautiousExitLandSec: 0.26,
}

export const ELEVATED_PLATFORM_DECK_Y = 1.88
export const ELEVATED_PLATFORM_GRAB_EDGE_Y = 1.86

function clamp(v, min, max) {
  return v < min ? min : v > max ? max : v
}

function lerp(a, b, t) {
  return a + (b - a) * t
}

function smoothstep01(t) {
  const c = clamp(t, 0, 1)
  return c * c * (3 - 2 * c)
}

function easeOutCubic(t) {
  const c = clamp(t, 0, 1)
  const inv = 1 - c
  return 1 - inv * inv * inv
}

function easeInOutQuad(t) {
  const c = clamp(t, 0, 1)
  return c < 0.5 ? 2 * c * c : 1 - Math.pow(-2 * c + 2, 2) / 2
}

function normalizeAngle(angle) {
  if (!Number.isFinite(angle)) return 0
  return Math.atan2(Math.sin(angle), Math.cos(angle))
}

function lerpAngle(a, b, t) {
  const diff = normalizeAngle(b - a)
  return normalizeAngle(a + diff * clamp(t, 0, 1))
}

function localToWorldXZ(origin, yaw, localX = 0, localZ = 0, out = { x: 0, z: 0 }) {
  const cos = Math.cos(yaw)
  const sin = Math.sin(yaw)
  out.x = origin.x + localX * cos + localZ * sin
  out.z = origin.z - localX * sin + localZ * cos
  return out
}

/**
 * Coordinates the complete ladder-free physical hand-climbing entry, crouched
 * overhead concealed posture (y = 1.88m), and controlled hand-supported climb-down
 * exit for `elevated_platform` hiding spots exclusively.
 */
export class ElevatedPlatformHidingController {
  constructor(engine) {
    this.engine = engine
    this.isDisposed = false

    this.state = ELEVATED_PLATFORM_STATES.IDLE
    this.exitUrgency = ELEVATED_PLATFORM_EXIT_URGENCIES.CAUTIOUS
    this._spot = null
    this._phaseElapsed = 0
    this._phaseDuration = 0
    this._spottedEntering = false
    this._forcedExit = false
    this._lastExitMeta = null
    this._breathPhase = 0
    this._entrySoundEmitted = false
    this._approachDist = 0

    // Pre-allocated world anchor coordinates (zero per-frame heap allocations)
    this._startPos = { x: 0, y: 0, z: 0 }
    this._entryPos = { x: 0, y: 0, z: 0 }
    this._climbEdgePos = { x: 0, y: 0, z: 0 }
    this._grabEdgePos = { x: 0, y: ELEVATED_PLATFORM_GRAB_EDGE_Y, z: 0 }
    this._mantleEdgePos = { x: 0, y: ELEVATED_PLATFORM_DECK_Y, z: 0 }
    this._deckLipPos = { x: 0, y: ELEVATED_PLATFORM_DECK_Y, z: 0 }
    this._interiorPos = { x: 0, y: ELEVATED_PLATFORM_DECK_Y, z: 0 }

    this._startYaw = 0
    this._startLookYaw = 0
    this._startPitch = 0
    this._facingPlatformYaw = 0
    this._facingOutwardYaw = 0
    this._concealedBodyYaw = 0
    this._exitStartYaw = 0
    this._currentBodyYaw = 0

    // Pre-allocated animator payload
    this._animPayload = {
      mode: ELEVATED_PLATFORM_ANIM_MODES.NONE,
      progress: 0,
      urgency: ELEVATED_PLATFORM_EXIT_URGENCIES.CAUTIOUS,
      crouch: 0,
      reach: 0,
      grip: 0,
      pullUp: 0,
      mantle: 0,
      legLift: 0,
      landImpact: 0,
      headScan: 0,
      breathPhase: 0,
      approachMove: 0,
      playerY: 0,
      grabEdgeY: ELEVATED_PLATFORM_GRAB_EDGE_Y,
      deckY: ELEVATED_PLATFORM_DECK_Y,
      barLock: 0,
      barTargetUp: ELEVATED_PLATFORM_GRAB_EDGE_Y,
      barTargetFwd: 0.135,
    }
    this._updateResult = { state: ELEVATED_PLATFORM_STATES.IDLE, active: false }
  }

  getState() {
    return this.state
  }

  getActiveSpot() {
    return this._spot
  }

  getExitUrgency() {
    return this.exitUrgency
  }

  getGrabEdgeWorldPosition() {
    if (!this._spot) return null
    return {
      x: this._grabEdgePos.x,
      y: this._grabEdgePos.y,
      z: this._grabEdgePos.z,
    }
  }

  getClimbEdgeWorldPosition() {
    if (!this._spot) return null
    return {
      x: this._climbEdgePos.x,
      y: this._climbEdgePos.y,
      z: this._climbEdgePos.z,
    }
  }

  isActive() {
    return this.state !== ELEVATED_PLATFORM_STATES.IDLE
  }

  isEntering() {
    return (
      this.state === ELEVATED_PLATFORM_STATES.ENTERING_APPROACH ||
      this.state === ELEVATED_PLATFORM_STATES.ENTERING_REACH ||
      this.state === ELEVATED_PLATFORM_STATES.ENTERING_GRIP ||
      this.state === ELEVATED_PLATFORM_STATES.ENTERING_PULL_UP ||
      this.state === ELEVATED_PLATFORM_STATES.ENTERING_TRANSITION ||
      this.state === ELEVATED_PLATFORM_STATES.ENTERING_SETTLE
    )
  }

  isConcealed() {
    return this.state === ELEVATED_PLATFORM_STATES.CONCEALED
  }

  isExiting() {
    return (
      this.state === ELEVATED_PLATFORM_STATES.EXITING_PREPARE ||
      this.state === ELEVATED_PLATFORM_STATES.EXITING_GRIP_EDGE ||
      this.state === ELEVATED_PLATFORM_STATES.EXITING_CLIMB_DOWN ||
      this.state === ELEVATED_PLATFORM_STATES.EXITING_LAND
    )
  }

  isTransitioning() {
    return this.isEntering() || this.isExiting()
  }

  isBlockingMovement() {
    return this.isActive()
  }

  /**
   * Evaluates enemy proximity & alert state to select a fast urgent climb-down
   * when an enemy is nearby/alerted or a controlled cautious climb-down when clear.
   */
  evaluateExitUrgency(spot = this._spot, { forced = false } = {}) {
    if (forced) {
      return {
        urgency: ELEVATED_PLATFORM_EXIT_URGENCIES.FAST,
        nearestEnemyDistance: Infinity,
        threateningEnemyId: null,
        threatThreshold: 0,
        reason: 'forced',
      }
    }

    const enemies = this.engine?.enemyManager?.getEnemies?.() || []
    const refPos = spot?.entryAnchor || spot?.worldPos || this.engine?._playerWorldPos
    if (!refPos || enemies.length === 0) {
      return {
        urgency: ELEVATED_PLATFORM_EXIT_URGENCIES.CAUTIOUS,
        nearestEnemyDistance: Infinity,
        threateningEnemyId: null,
        threatThreshold: 0,
        reason: 'no_enemies',
      }
    }

    let nearestDist = Infinity
    let closestThreatDist = Infinity
    let threateningEnemyId = null
    let matchedThreshold = 0

    for (let i = 0; i < enemies.length; i += 1) {
      const enemy = enemies[i]
      if (!enemy || enemy.isDisposed || !enemy.worldPos) continue

      const dx = enemy.worldPos.x - refPos.x
      const dz = enemy.worldPos.z - refPos.z
      const dist = Math.hypot(dx, dz)
      if (dist < nearestDist) {
        nearestDist = dist
      }

      const visionRange = Number(enemy.config?.visionRange) || 12.5
      const hearingWalkRange = Number(enemy.config?.hearingWalkRange) || 4.5
      const baseThreatRange = Math.max(
        6.5,
        Math.max(hearingWalkRange * 1.45, visionRange * 0.68)
      )

      let enemyThreatRange = baseThreatRange
      if (
        enemy.state === ENEMY_STATES.CHASE ||
        enemy.state === ENEMY_STATES.ATTACK
      ) {
        enemyThreatRange = Math.max(baseThreatRange, visionRange * 1.1)
      } else if (
        enemy.state === ENEMY_STATES.INVESTIGATE ||
        enemy.state === ENEMY_STATES.SEARCH
      ) {
        enemyThreatRange = Math.max(baseThreatRange, visionRange * 0.86)
      }

      if (dist <= enemyThreatRange) {
        if (!threateningEnemyId || dist < closestThreatDist) {
          closestThreatDist = dist
          threateningEnemyId = enemy.id || `enemy-${i}`
          matchedThreshold = enemyThreatRange
        }
      }
    }

    if (threateningEnemyId) {
      return {
        urgency: ELEVATED_PLATFORM_EXIT_URGENCIES.FAST,
        nearestEnemyDistance: nearestDist,
        threateningEnemyId,
        threatThreshold: matchedThreshold,
        reason: 'enemy_close',
      }
    }

    return {
      urgency: ELEVATED_PLATFORM_EXIT_URGENCIES.CAUTIOUS,
      nearestEnemyDistance: nearestDist,
      threateningEnemyId: null,
      threatThreshold: 0,
      reason: 'area_clear',
    }
  }

  /**
   * Begins the physical hand-climbing entry onto an `elevated_platform`.
   */
  startEntry(spotOrDescriptor, { spottedEntering = false } = {}) {
    if (this.isDisposed || !this.engine) {
      return { handled: false, action: null, reason: 'disposed' }
    }
    const spot =
      spotOrDescriptor && spotOrDescriptor.entryAnchor
        ? spotOrDescriptor
        : this.engine.hidingSpotManager?.getHidingSpot?.(
            typeof spotOrDescriptor === 'string'
              ? spotOrDescriptor
              : spotOrDescriptor?.id
          ) || null
    if (
      !spot ||
      spot.type !== HIDING_SPOT_TYPES.ELEVATED_PLATFORM ||
      spot.isDisposed
    ) {
      return { handled: false, action: null, reason: 'invalid_spot' }
    }
    if (this.isActive()) {
      return {
        handled: false,
        action: null,
        reason: this.isConcealed() ? 'already_concealed' : 'transition_in_progress',
      }
    }
    if (
      this.engine.isHazardBlockingHidingEntry?.() ||
      this.engine.isAnyHazardInteractionActive?.()
    ) {
      return { handled: false, action: null, reason: 'hazard_interaction_active' }
    }
    if (spot.isOccupied || spot.reenterCooldownSec > 0) {
      return { handled: false, action: null, reason: 'spot_unavailable' }
    }

    const playerPos = this.engine._playerWorldPos
    if (!playerPos) {
      return { handled: false, action: null, reason: 'no_player' }
    }
    const denial = this.engine._tryHandleHidingDenial?.(spot, { midEntry: true })
    if (denial) {
      return denial
    }

    this._spot = spot
    this._spottedEntering = Boolean(spottedEntering)
    this._forcedExit = false
    this._entrySoundEmitted = false
    this._breathPhase = 0

    this._startPos.x = playerPos.x
    this._startPos.y = playerPos.y || 0
    this._startPos.z = playerPos.z

    this._entryPos.x = spot.entryAnchor.x
    this._entryPos.y = 0
    this._entryPos.z = spot.entryAnchor.z

    const placement = spot.config?.placement || {}
    const climbLocal = placement.climbEdgeLocal || { x: 0, y: 1.86, z: 0.7 }
    const grabLocal = placement.grabEdgeLocal || { x: 0, y: 1.86, z: 0.505 }
    const grabLocalZ = grabLocal.z ?? 0.505
    // Keep standing climb position 0.195m in front of the grab bar for anatomical overhead 3D hand lock
    const climbLocalZ = Math.min(climbLocal.z ?? 0.7, grabLocalZ + 0.195)
    localToWorldXZ(
      spot.worldPos,
      spot.wallYaw,
      climbLocal.x || 0,
      climbLocalZ,
      this._climbEdgePos
    )
    this._climbEdgePos.y = 0

    localToWorldXZ(
      spot.worldPos,
      spot.wallYaw,
      grabLocal.x || 0,
      grabLocalZ,
      this._grabEdgePos
    )
    this._grabEdgePos.y = Number.isFinite(grabLocal.y)
      ? grabLocal.y
      : ELEVATED_PLATFORM_GRAB_EDGE_Y

    // External mantle edge sits 0.225m outside the front grab bar (z_local = 0.73m)
    // so shoulders stay behind the grab bar with zero IK clamping during pull-up & climb-down
    localToWorldXZ(
      spot.worldPos,
      spot.wallYaw,
      0,
      grabLocalZ + 0.225,
      this._mantleEdgePos
    )
    this._mantleEdgePos.y = Number.isFinite(spot.interiorAnchor?.y)
      ? spot.interiorAnchor.y
      : ELEVATED_PLATFORM_DECK_Y

    // Deck lip sits directly above the front grab bar at full deck height (y = 1.88m)
    localToWorldXZ(
      spot.worldPos,
      spot.wallYaw,
      0,
      grabLocalZ,
      this._deckLipPos
    )
    this._deckLipPos.y = this._mantleEdgePos.y

    this._interiorPos.x = spot.interiorAnchor.x
    this._interiorPos.y = Number.isFinite(spot.interiorAnchor.y)
      ? spot.interiorAnchor.y
      : spot.config?.cameraPose?.playerOffsetY ?? ELEVATED_PLATFORM_DECK_Y
    this._interiorPos.z = spot.interiorAnchor.z

    this._approachDist = Math.hypot(
      this._climbEdgePos.x - this._startPos.x,
      this._climbEdgePos.z - this._startPos.z
    )

    const lookDir = this.engine.cameraRig?.getLookDirection?.()
    const rigYaw = lookDir?.yaw
    const rigPitch = lookDir?.pitch
    this._startYaw = normalizeAngle(
      Number.isFinite(this.engine._playerGroup?.rotation?.y)
        ? this.engine._playerGroup.rotation.y
        : Number.isFinite(rigYaw)
          ? rigYaw
          : spot.wallYaw
    )
    this._startLookYaw = Number.isFinite(rigYaw)
      ? normalizeAngle(rigYaw)
      : this._startYaw
    this._startPitch = Number.isFinite(rigPitch) ? rigPitch : 0
    this._facingPlatformYaw = normalizeAngle(spot.wallYaw)
    this._facingOutwardYaw = normalizeAngle(spot.wallYaw + Math.PI)
    this._concealedBodyYaw = this._facingOutwardYaw
    this._currentBodyYaw = this._startYaw

    // Suppress platform OBB collider while climbing up onto the deck
    spot.setCollidersSuppressed(true)
    this.engine._syncHidingSpotColliders?.()

    // Halt active locomotion cleanly
    if (this.engine._motionSample) {
      this.engine._motionSample.moved = false
      this.engine._motionSample.isSprinting = false
      this.engine._motionSample.actualSpeed = 0
    }
    this.engine._isSprintingThisTick = false
    this.engine._isTraversingPipe = false
    this.engine._playerVerticalVelocity = 0
    this.engine._playerGrounded = true

    const approachExtraSec = clamp((this._approachDist - 0.18) / 5.2, 0, 0.16)
    this._enterPhase(
      ELEVATED_PLATFORM_STATES.ENTERING_APPROACH,
      ELEVATED_PLATFORM_TIMINGS.enterApproachSec + approachExtraSec
    )

    const camPose = spot.getCameraPose()
    if (this.engine.cameraRig && camPose) {
      this.engine.cameraRig.setHidingState({
        ...camPose,
        transitionOnly: true,
      })
      this._syncCameraHidingHeights(0)
    }

    this.engine.audioEngine?.onHidingInteraction?.(
      'enter',
      HIDING_SPOT_TYPES.ELEVATED_PLATFORM,
      this._climbEdgePos
    )
    this.engine.syncPlayerVisibility?.()
    this.engine._notifyStealthChange?.(true)

    return {
      handled: true,
      action: 'enter_start',
      interactableKind: 'hiding_spot',
      spot: spot.getStatusSnapshot(),
      spotType: spot.type,
      spottedEntering: this._spottedEntering,
      state: this.state,
    }
  }

  /**
   * Begins the controlled hand-supported climb-down from an `elevated_platform`.
   * Rejects premature exit requests while climbing entry is still in progress.
   */
  startExit({ forced = false } = {}) {
    if (this.isDisposed || !this.engine) {
      return { handled: false, action: null, reason: 'disposed' }
    }
    if (!this._spot) {
      return { handled: false, action: null, reason: 'not_on_platform' }
    }
    if (this.isEntering()) {
      if (forced) {
        this.cancel({
          immediate: true,
          reason: 'forced_during_entry',
          placeAtEntry: true,
        })
        return {
          handled: true,
          action: 'cancel',
          interactableKind: 'hiding_spot',
          spotType: HIDING_SPOT_TYPES.ELEVATED_PLATFORM,
          forced: true,
        }
      }
      return { handled: false, action: null, reason: 'entry_in_progress' }
    }
    if (this.isExiting()) {
      return { handled: false, action: null, reason: 'exit_already_in_progress' }
    }
    if (!this.isConcealed()) {
      return { handled: false, action: null, reason: 'not_concealed' }
    }

    const spot = this._spot
    const assessment = this.evaluateExitUrgency(spot, { forced })
    this.exitUrgency = assessment.urgency
    this._forcedExit = Boolean(forced)
    this._exitStartYaw = this._currentBodyYaw

    const exitRes = this.engine.hidingSpotManager?.isPlayerHiding?.()
      ? this.engine.hidingSpotManager.exitActiveSpot({ forced: this._forcedExit })
      : {
          handled: true,
          action: 'exit',
          forced: this._forcedExit,
          spotType: spot.type,
          exitAnchor: { ...spot.entryAnchor },
          outwardYaw: this._facingOutwardYaw,
          soundRange: this._forcedExit
            ? spot.config.ejectSoundRange
            : spot.config.exitSoundRange,
          subtitle: this._forcedExit
            ? spot.config.subtitles.eject
            : spot.config.subtitles.exit,
          spot: spot.getStatusSnapshot(),
        }

    this._lastExitMeta = exitRes

    // Keep platform collider suppressed until player lands at entryAnchor
    spot.setCollidersSuppressed(true)
    this.engine._syncHidingSpotColliders?.()

    const camPose = spot.getCameraPose()
    if (this.engine.cameraRig && camPose) {
      this.engine.cameraRig.setHidingState({
        ...camPose,
        transitionOnly: true,
      })
      this._syncCameraHidingHeights(this._interiorPos.y)
    }

    const prepDur =
      this.exitUrgency === ELEVATED_PLATFORM_EXIT_URGENCIES.FAST
        ? ELEVATED_PLATFORM_TIMINGS.fastExitPrepareSec
        : ELEVATED_PLATFORM_TIMINGS.cautiousExitPrepareSec
    this._enterPhase(ELEVATED_PLATFORM_STATES.EXITING_PREPARE, prepDur)

    if (exitRes?.soundRange > 0) {
      this.engine.emitSound?.(
        spot.entryAnchor,
        this.exitUrgency === ELEVATED_PLATFORM_EXIT_URGENCIES.CAUTIOUS
          ? exitRes.soundRange * 0.72
          : exitRes.soundRange,
        this._forcedExit ? 0.9 : 0.6
      )
    }
    this.engine.audioEngine?.onHidingInteraction?.(
      this._forcedExit ? 'eject' : 'exit',
      HIDING_SPOT_TYPES.ELEVATED_PLATFORM,
      spot.entryAnchor
    )
    this.engine.syncPlayerVisibility?.()
    this.engine._notifyEnemiesOnHidingExit?.(spot, {
      forced: this._forcedExit,
      exitWorldPos: spot.entryAnchor,
    })
    this.engine._notifyStealthChange?.(true)

    return {
      handled: true,
      action: this._forcedExit ? 'eject_start' : 'exit_start',
      interactableKind: 'hiding_spot',
      spot: exitRes?.spot || spot.getStatusSnapshot(),
      spotType: spot.type,
      forced: this._forcedExit,
      exitUrgency: this.exitUrgency,
      nearestEnemyDistance: assessment.nearestEnemyDistance,
    }
  }

  /**
   * Immediately cancels any active climb, concealed, or descent sequence so
   * the player is never stuck suspended in mid-air.
   */
  cancel({ immediate = true, reason = 'cancel', placeAtEntry = false } = {}) {
    void immediate
    void reason
    const spot = this._spot
    const wasActive = this.isActive()

    if (
      this.engine?.hidingSpotManager?.isPlayerHiding?.() &&
      this.engine.hidingSpotManager.getActiveSpot()?.type ===
        HIDING_SPOT_TYPES.ELEVATED_PLATFORM
    ) {
      this.engine.hidingSpotManager.exitActiveSpot({ forced: true })
    }

    if (spot) {
      spot.setCollidersSuppressed(false)
      if (placeAtEntry && this.engine?._playerWorldPos && spot.entryAnchor) {
        this.engine._playerWorldPos.x = spot.entryAnchor.x
        this.engine._playerWorldPos.y = 0
        this.engine._playerWorldPos.z = spot.entryAnchor.z
        if (this.engine._playerGroup) {
          this.engine._playerGroup.position.set(
            spot.entryAnchor.x,
            0,
            spot.entryAnchor.z
          )
        }
      } else if (
        wasActive &&
        this.engine?._playerWorldPos &&
        this.engine._playerWorldPos.y > 0.01
      ) {
        this.engine._playerWorldPos.y = 0
        if (this.engine._playerGroup) {
          this.engine._playerGroup.position.y = 0
        }
      }
    }

    this.state = ELEVATED_PLATFORM_STATES.IDLE
    this.exitUrgency = ELEVATED_PLATFORM_EXIT_URGENCIES.CAUTIOUS
    this._spot = null
    this._phaseElapsed = 0
    this._phaseDuration = 0
    this._spottedEntering = false
    this._forcedExit = false
    this._lastExitMeta = null
    this._entrySoundEmitted = false
    this._approachDist = 0
    this._resetAnimPayload()

    if (wasActive && this.engine) {
      if (this.engine._motionSample) {
        this.engine._motionSample.elevatedPlatform = null
      }
      this.engine._playerAnimator?.clearElevatedPlatformState?.()
      if (
        this.engine.cameraRig?.getHidingState?.()?.spotType ===
        HIDING_SPOT_TYPES.ELEVATED_PLATFORM
      ) {
        this.engine.cameraRig.clearHidingState()
      }
      if (this.engine.cameraRig?.setPlayerPosition && this.engine._playerWorldPos) {
        this.engine.cameraRig.setPlayerPosition(
          this.engine._playerWorldPos.x,
          this.engine._playerWorldPos.y,
          this.engine._playerWorldPos.z
        )
      }
      this.engine._syncHidingSpotColliders?.()
      this.engine.syncPlayerVisibility?.()
      this.engine._notifyStealthChange?.(true)
    }
    return wasActive
  }

  /**
   * Handles incoming damage cleanly during climb, concealment, or descent.
   */
  handleDamage({ lethal = false } = {}) {
    if (this.isDisposed || !this.isActive()) return false
    if (lethal) {
      return this.cancel({ immediate: true, reason: 'lethal_damage' })
    }
    if (this.isEntering()) {
      return this.cancel({
        immediate: true,
        reason: 'damage_during_climb',
        placeAtEntry: true,
      })
    }
    if (this.isConcealed()) {
      const res = this.startExit({ forced: true })
      return Boolean(res?.handled)
    }
    if (
      this.isExiting() &&
      this.exitUrgency === ELEVATED_PLATFORM_EXIT_URGENCIES.CAUTIOUS
    ) {
      this._escalateExitToFast()
      return true
    }
    return false
  }

  _escalateExitToFast() {
    if (this.exitUrgency === ELEVATED_PLATFORM_EXIT_URGENCIES.FAST) return
    const prevRatio = clamp(
      this._phaseElapsed / Math.max(0.01, this._phaseDuration),
      0,
      1
    )
    this.exitUrgency = ELEVATED_PLATFORM_EXIT_URGENCIES.FAST
    const fastDur =
      this.state === ELEVATED_PLATFORM_STATES.EXITING_PREPARE
        ? ELEVATED_PLATFORM_TIMINGS.fastExitPrepareSec
        : this.state === ELEVATED_PLATFORM_STATES.EXITING_GRIP_EDGE
          ? ELEVATED_PLATFORM_TIMINGS.fastExitGripEdgeSec
          : this.state === ELEVATED_PLATFORM_STATES.EXITING_CLIMB_DOWN
            ? ELEVATED_PLATFORM_TIMINGS.fastExitClimbDownSec
            : ELEVATED_PLATFORM_TIMINGS.fastExitLandSec
    // Preserve exact instantaneous curve value when switching from easeInOutQuad to easeOutCubic
    let mappedRatio = prevRatio
    if (this.state === ELEVATED_PLATFORM_STATES.EXITING_CLIMB_DOWN) {
      const prevDownT = easeInOutQuad(prevRatio)
      mappedRatio = clamp(1 - Math.cbrt(Math.max(0, 1 - prevDownT)), 0, 1)
    }
    this._phaseDuration = fastDur
    this._phaseElapsed = mappedRatio * fastDur
  }

  reset() {
    return this.cancel({ immediate: true, reason: 'reset' })
  }

  _enterPhase(nextState, durationSec) {
    this.state = nextState
    this._phaseElapsed = 0
    this._phaseDuration = Math.max(0.01, Number(durationSec) || 0.01)
  }

  _resetAnimPayload() {
    this._animPayload.mode = ELEVATED_PLATFORM_ANIM_MODES.NONE
    this._animPayload.progress = 0
    this._animPayload.urgency = ELEVATED_PLATFORM_EXIT_URGENCIES.CAUTIOUS
    this._animPayload.crouch = 0
    this._animPayload.reach = 0
    this._animPayload.grip = 0
    this._animPayload.pullUp = 0
    this._animPayload.mantle = 0
    this._animPayload.legLift = 0
    this._animPayload.landImpact = 0
    this._animPayload.headScan = 0
    this._animPayload.breathPhase = 0
    this._animPayload.approachMove = 0
    this._animPayload.playerY = 0
    this._animPayload.barLock = 0
    this._animPayload.barTargetUp = ELEVATED_PLATFORM_GRAB_EDGE_Y
    this._animPayload.barTargetFwd = 0.135
  }

  _updateBarIkTargets(px, py, pz, barLock) {
    const spot = this._spot
    this._animPayload.barLock = clamp(barLock, 0, 1)
    this._animPayload.barTargetUp = this._grabEdgePos.y - py
    if (spot) {
      const inwardX = -Math.sin(spot.wallYaw || 0)
      const inwardZ = -Math.cos(spot.wallYaw || 0)
      const dx = this._grabEdgePos.x - px
      const dz = this._grabEdgePos.z - pz
      this._animPayload.barTargetFwd = clamp(
        dx * inwardX + dz * inwardZ,
        -0.05,
        0.38
      )
    } else {
      this._animPayload.barTargetFwd = 0.135
    }
  }

  _syncCameraHidingHeights(py) {
    const rig = this.engine?.cameraRig
    if (!rig || typeof rig.updateHidingPoseHeights !== 'function') return
    const maxElev = Math.max(0.1, this._interiorPos.y || ELEVATED_PLATFORM_DECK_Y)
    const elevProgress = clamp(py / maxElev, 0, 1)
    const camCfg = this._spot?.config?.cameraPose
    const baseEye = Number.isFinite(rig.config?.eyeHeight) ? rig.config.eyeHeight : 1.65
    const baseFollowH = Number.isFinite(rig.config?.followHeight)
      ? rig.config.followHeight
      : 2.2
    const baseFollowD = Number.isFinite(rig.config?.followDistance)
      ? rig.config.followDistance
      : 2.2
    const baseFreeLookH = Number.isFinite(rig.config?.freeLookTargetHeight)
      ? rig.config.freeLookTargetHeight
      : 1.05
    const targetEye = Number.isFinite(camCfg?.eyeHeight) ? camCfg.eyeHeight : 0.76
    const targetFollowH = Number.isFinite(camCfg?.tpFollowHeight)
      ? camCfg.tpFollowHeight
      : 0.72
    const targetFollowD = Number.isFinite(camCfg?.tpFollowDistance)
      ? camCfg.tpFollowDistance
      : 1.85
    const targetFreeLookH = Number.isFinite(camCfg?.freeLookTargetHeight)
      ? camCfg.freeLookTargetHeight
      : 0.56
    rig.updateHidingPoseHeights(
      lerp(baseEye, targetEye, elevProgress),
      lerp(baseFollowH, targetFollowH, elevProgress),
      lerp(baseFollowD, targetFollowD, elevProgress),
      lerp(baseFreeLookH, targetFreeLookH, elevProgress)
    )
  }

  getAnimatorPayload() {
    if (!this.isActive()) {
      return null
    }
    return this._animPayload
  }

  _applyPlayerTransform(
    x,
    y,
    z,
    bodyYaw,
    fpCameraYaw = null,
    fpCameraPitch = null,
    dt = 0
  ) {
    const engine = this.engine
    if (!engine || !engine._playerWorldPos) return

    engine._playerWorldPos.x = x
    engine._playerWorldPos.y = y
    engine._playerWorldPos.z = z

    if (engine._playerGroup) {
      engine._playerGroup.position.set(x, y, z)
      engine._playerGroup.rotation.y = bodyYaw
    }
    this._currentBodyYaw = bodyYaw

    if (engine.cameraRig) {
      engine.cameraRig.setPlayerPosition(x, y, z)
      this._syncCameraHidingHeights(y)
      if (!this._isThirdPerson()) {
        if (fpCameraYaw !== null) {
          const curPitch = engine.cameraRig.getLookDirection()?.pitch || 0
          const targetPitch =
            fpCameraPitch !== null
              ? fpCameraPitch
              : curPitch * (dt > 0 ? Math.exp(-8 * dt) : 0.88)
          engine.cameraRig.setLookDirection(fpCameraYaw, targetPitch)
        }
      } else if (engine.cameraRig.isFreeLookActive?.()) {
        engine.cameraRig.setCharacterYaw?.(bodyYaw)
      } else if (fpCameraYaw !== null) {
        const curPitch = engine.cameraRig.getLookDirection()?.pitch || 0
        const targetPitch =
          fpCameraPitch !== null ? fpCameraPitch * 0.5 : curPitch
        engine.cameraRig.setLookDirection(bodyYaw, targetPitch)
      }
    }
  }

  _isThirdPerson() {
    const engine = this.engine
    if (!engine) return false
    const mode = engine.cameraRig?.getMode?.() || engine.getCameraMode?.()
    return mode === CAMERA_MODES.THIRD_PERSON
  }

  _commitConcealedState() {
    const spot = this._spot
    const engine = this.engine
    if (!spot || !engine) {
      this.cancel({ immediate: true, reason: 'missing_spot_on_commit' })
      return
    }

    const revenantDenial = engine._tryHandleHidingDenial?.(spot, { midEntry: true })
    if (revenantDenial) {
      this.cancel({
        immediate: true,
        reason: revenantDenial.reason || 'revenant_spotted',
        placeAtEntry: true,
      })
      return
    }

    if (!this._spottedEntering && engine._wasPlayerSpottedEnteringHiding?.()) {
      this._spottedEntering = true
    }

    const enterRes = engine.hidingSpotManager?.enterSpot?.(spot.id, {
      spottedEntering: this._spottedEntering,
    })
    if (!enterRes?.handled) {
      this.cancel({ immediate: true, reason: 'commit_failed', placeAtEntry: true })
      return
    }

    spot.setCollidersSuppressed(false)
    engine._syncHidingSpotColliders?.()

    this.state = ELEVATED_PLATFORM_STATES.CONCEALED
    this._phaseElapsed = 0
    this._phaseDuration = 0

    this._animPayload.mode = ELEVATED_PLATFORM_ANIM_MODES.CONCEALED
    this._animPayload.progress = 1
    this._animPayload.urgency = ELEVATED_PLATFORM_EXIT_URGENCIES.FAST
    this._animPayload.crouch = 1.0
    this._animPayload.reach = 0
    this._animPayload.grip = 0
    this._animPayload.pullUp = 0
    this._animPayload.mantle = 0
    this._animPayload.legLift = 0
    this._animPayload.landImpact = 0
    this._animPayload.headScan = 0
    this._animPayload.breathPhase = this._breathPhase
    this._animPayload.approachMove = 0
    this._animPayload.playerY = this._interiorPos.y
    this._updateBarIkTargets(
      this._interiorPos.x,
      this._interiorPos.y,
      this._interiorPos.z,
      0
    )

    this._applyPlayerTransform(
      this._interiorPos.x,
      this._interiorPos.y,
      this._interiorPos.z,
      this._concealedBodyYaw,
      null,
      null
    )

    if (engine.cameraRig) {
      engine.cameraRig.setHidingState({
        ...spot.getCameraPose(),
        centerYaw: this._facingOutwardYaw,
      })
      if (this._isThirdPerson() && engine.cameraRig.isFreeLookActive?.()) {
        engine.cameraRig.setCharacterYaw?.(this._concealedBodyYaw)
      } else {
        const targetPitch = this._isThirdPerson() ? -0.09 : -0.18
        engine.cameraRig.setLookDirection(this._facingOutwardYaw, targetPitch)
      }
    }

    if (!this._entrySoundEmitted && enterRes.soundRange > 0) {
      this._entrySoundEmitted = true
      engine.emitSound?.(this._interiorPos, enterRes.soundRange, 0.52)
    }

    engine.syncPlayerVisibility?.()
    engine._syncFlashlightRig?.()
    engine._updateFlashlightShadowCache?.()
    engine._notifyStealthChange?.(true)
  }

  _finishExitSequence() {
    const spot = this._spot
    const engine = this.engine

    if (spot) {
      spot.setCollidersSuppressed(false)
    }

    this._applyPlayerTransform(
      this._entryPos.x,
      0,
      this._entryPos.z,
      this._facingOutwardYaw,
      null,
      null
    )

    this.state = ELEVATED_PLATFORM_STATES.IDLE
    this._spot = null
    this._phaseElapsed = 0
    this._phaseDuration = 0
    this._forcedExit = false
    this._lastExitMeta = null
    this._resetAnimPayload()

    if (engine) {
      if (engine._motionSample) {
        engine._motionSample.elevatedPlatform = null
      }
      engine._playerAnimator?.clearElevatedPlatformState?.()
      engine._syncHidingSpotColliders?.()
      if (engine.cameraRig) {
        engine.cameraRig.clearHidingState()
        engine.cameraRig.setPlayerPosition(
          this._entryPos.x,
          0,
          this._entryPos.z
        )
        if (this._isThirdPerson() && engine.cameraRig.isFreeLookActive?.()) {
          engine.cameraRig.setCharacterYaw?.(this._facingOutwardYaw)
        } else {
          engine.cameraRig.setLookDirection(this._facingOutwardYaw, 0)
        }
      }
      engine.syncPlayerVisibility?.()
      engine._syncFlashlightRig?.()
      engine._updateFlashlightShadowCache?.()
      engine._notifyEnemiesOnHidingExit?.(spot, {
        forced: false,
        exitWorldPos: this._entryPos,
      })
      engine._notifyStealthChange?.(true)
    }
  }

  _setUpdateResult(active) {
    this._updateResult.state = this.state
    this._updateResult.active = active
    return this._updateResult
  }

  update(delta = 0) {
    if (this.isDisposed || !this.isActive()) {
      return this._setUpdateResult(false)
    }

    const dt = Number.isFinite(delta) ? Math.max(0, Math.min(0.1, delta)) : 0
    const spot = this._spot
    const engine = this.engine

    if (!spot || spot.isDisposed || !engine) {
      this.cancel({ immediate: true, reason: 'invalid_state' })
      return this._setUpdateResult(false)
    }

    if (
      engine.isGameOver ||
      engine.hasWon ||
      engine.isLevelTransitionActive?.()
    ) {
      this.cancel({ immediate: true, reason: 'external_interruption' })
      return this._setUpdateResult(false)
    }

    // Track if an enemy spots the player while still exposed/climbing onto the platform
    if (this.isEntering() && !this._spottedEntering) {
      if (engine._wasPlayerSpottedEnteringHiding?.()) {
        this._spottedEntering = true
      }
    }

    this._breathPhase = (this._breathPhase + dt * 2.9) % (Math.PI * 2)

    // --- CONCEALED ON ELEVATED PLATFORM ---
    if (this.state === ELEVATED_PLATFORM_STATES.CONCEALED) {
      if (!spot.isOccupied) {
        this.cancel({ immediate: true, reason: 'external_exit' })
        return this._setUpdateResult(false)
      }

      this._applyPlayerTransform(
        this._interiorPos.x,
        this._interiorPos.y,
        this._interiorPos.z,
        this._concealedBodyYaw,
        null,
        null,
        dt
      )

      this._animPayload.mode = ELEVATED_PLATFORM_ANIM_MODES.CONCEALED
      this._animPayload.progress = 1
      this._animPayload.urgency = ELEVATED_PLATFORM_EXIT_URGENCIES.FAST
      this._animPayload.crouch = 1
      this._animPayload.reach = 0
      this._animPayload.grip = 0
      this._animPayload.pullUp = 0
      this._animPayload.mantle = 0
      this._animPayload.legLift = 0
      this._animPayload.landImpact = 0
      this._animPayload.headScan = 0
      this._animPayload.breathPhase = this._breathPhase
      this._animPayload.approachMove = 0
      this._animPayload.playerY = this._interiorPos.y

      return this._setUpdateResult(true)
    }

    // Dynamic mid-descent urgency escalation if an enemy closes in during a cautious exit
    if (
      this.isExiting() &&
      this.exitUrgency === ELEVATED_PLATFORM_EXIT_URGENCIES.CAUTIOUS
    ) {
      const recheck = this.evaluateExitUrgency(spot, { forced: false })
      if (recheck.urgency === ELEVATED_PLATFORM_EXIT_URGENCIES.FAST) {
        this._escalateExitToFast()
      }
    }

    this._phaseElapsed += dt
    const t = clamp(this._phaseElapsed / Math.max(0.01, this._phaseDuration), 0, 1)

    // --- ENTRY SEQUENCE (PHYSICAL HAND-CLIMBING) ---
    // Step 1: Approach & Alignment to climbEdgeWorld
    if (this.state === ELEVATED_PLATFORM_STATES.ENTERING_APPROACH) {
      const posT = easeOutCubic(t)
      const hasApproachSteps = this._approachDist > 0.12
      const px = lerp(this._startPos.x, this._climbEdgePos.x, posT)
      const py = lerp(this._startPos.y, 0, posT)
      const pz = lerp(this._startPos.z, this._climbEdgePos.z, posT)
      const yaw = lerpAngle(this._startYaw, this._facingPlatformYaw, posT)
      const fpYaw = lerpAngle(this._startLookYaw, this._facingPlatformYaw, posT)
      const fpPitch = lerp(this._startPitch, 0.22, smoothstep01(t))

      this._applyPlayerTransform(px, py, pz, yaw, fpYaw, fpPitch, dt)

      this._animPayload.mode = ELEVATED_PLATFORM_ANIM_MODES.ENTER_APPROACH
      this._animPayload.progress = t
      this._animPayload.urgency = ELEVATED_PLATFORM_EXIT_URGENCIES.FAST
      this._animPayload.crouch = 0.08 * smoothstep01(t)
      this._animPayload.reach = 0.35 * smoothstep01(t)
      this._animPayload.grip = 0
      this._animPayload.pullUp = 0
      this._animPayload.mantle = 0
      this._animPayload.legLift = 0
      this._animPayload.landImpact = 0
      this._animPayload.headScan = 0
      this._animPayload.breathPhase = this._breathPhase
      this._animPayload.approachMove = hasApproachSteps
        ? clamp(this._approachDist / 1.2, 0.35, 1) * (1 - posT * 0.7)
        : 0
      this._animPayload.playerY = py
      this._updateBarIkTargets(px, py, pz, 0)

      if (this._phaseElapsed >= this._phaseDuration) {
        this._enterPhase(
          ELEVATED_PLATFORM_STATES.ENTERING_REACH,
          ELEVATED_PLATFORM_TIMINGS.enterReachSec
        )
      }
      return this._setUpdateResult(true)
    }

    // Step 2: Reach for the Platform (hands raise overhead to y = 1.86m grab bar)
    if (this.state === ELEVATED_PLATFORM_STATES.ENTERING_REACH) {
      const reachT = smoothstep01(t)
      const fpPitch = lerp(0.22, 0.34, reachT)

      this._applyPlayerTransform(
        this._climbEdgePos.x,
        0,
        this._climbEdgePos.z,
        this._facingPlatformYaw,
        this._facingPlatformYaw,
        fpPitch,
        dt
      )

      this._animPayload.mode = ELEVATED_PLATFORM_ANIM_MODES.ENTER_REACH
      this._animPayload.progress = t
      this._animPayload.urgency = ELEVATED_PLATFORM_EXIT_URGENCIES.FAST
      this._animPayload.crouch = lerp(0.08, 0.16, Math.sin(reachT * Math.PI))
      this._animPayload.reach = lerp(0.35, 1.0, reachT)
      this._animPayload.grip = 0.35 * clamp((t - 0.55) / 0.45, 0, 1)
      this._animPayload.pullUp = 0
      this._animPayload.mantle = 0
      this._animPayload.legLift = 0
      this._animPayload.landImpact = 0
      this._animPayload.headScan = 0
      this._animPayload.breathPhase = this._breathPhase
      this._animPayload.approachMove = 0
      this._animPayload.playerY = 0
      this._updateBarIkTargets(
        this._climbEdgePos.x,
        0,
        this._climbEdgePos.z,
        smoothstep01(clamp((t - 0.1) / 0.9, 0, 1))
      )

      if (this._phaseElapsed >= this._phaseDuration) {
        this._enterPhase(
          ELEVATED_PLATFORM_STATES.ENTERING_GRIP,
          ELEVATED_PLATFORM_TIMINGS.enterGripSec
        )
      }
      return this._setUpdateResult(true)
    }

    // Step 3: Grip the Platform Edge (hands lock onto grab bar, weight shifts & loads)
    if (this.state === ELEVATED_PLATFORM_STATES.ENTERING_GRIP) {
      const gripT = smoothstep01(t)
      // Slight initial hop/tension lift off the toes at end of grip phase (0 -> 0.04m)
      const py = 0.04 * smoothstep01(clamp((t - 0.35) / 0.65, 0, 1))
      const fpPitch = lerp(0.34, 0.24, gripT)

      this._applyPlayerTransform(
        this._climbEdgePos.x,
        py,
        this._climbEdgePos.z,
        this._facingPlatformYaw,
        this._facingPlatformYaw,
        fpPitch,
        dt
      )

      this._animPayload.mode = ELEVATED_PLATFORM_ANIM_MODES.ENTER_GRIP
      this._animPayload.progress = t
      this._animPayload.urgency = ELEVATED_PLATFORM_EXIT_URGENCIES.FAST
      this._animPayload.crouch = lerp(0.14, 0.06, gripT)
      this._animPayload.reach = 1.0
      this._animPayload.grip = lerp(0.35, 1.0, gripT)
      this._animPayload.pullUp = 0.08 * gripT
      this._animPayload.mantle = 0
      this._animPayload.legLift = 0.12 * gripT
      this._animPayload.landImpact = 0
      this._animPayload.headScan = 0
      this._animPayload.breathPhase = this._breathPhase
      this._animPayload.approachMove = 0
      this._animPayload.playerY = py
      this._updateBarIkTargets(
        this._climbEdgePos.x,
        py,
        this._climbEdgePos.z,
        1.0
      )

      if (this._phaseElapsed >= this._phaseDuration) {
        this._enterPhase(
          ELEVATED_PLATFORM_STATES.ENTERING_PULL_UP,
          ELEVATED_PLATFORM_TIMINGS.enterPullUpSec
        )
      }
      return this._setUpdateResult(true)
    }

    // Step 4: Pull-Up Motion (hands stay anchored on 1.86m grab bar while arms flex to pull body up 0.04m -> 1.00m outside front edge)
    if (this.state === ELEVATED_PLATFORM_STATES.ENTERING_PULL_UP) {
      const pullT = easeInOutQuad(t)
      const forwardT = smoothstep01(clamp((t - 0.25) / 0.75, 0, 1))
      const px = lerp(this._climbEdgePos.x, this._mantleEdgePos.x, forwardT)
      const py = lerp(0.04, 1.0, pullT)
      const pz = lerp(this._climbEdgePos.z, this._mantleEdgePos.z, forwardT)
      const fpPitch = lerp(0.24, -0.08, pullT)

      this._applyPlayerTransform(
        px,
        py,
        pz,
        this._facingPlatformYaw,
        this._facingPlatformYaw,
        fpPitch,
        dt
      )

      this._animPayload.mode = ELEVATED_PLATFORM_ANIM_MODES.ENTER_PULL_UP
      this._animPayload.progress = t
      this._animPayload.urgency = ELEVATED_PLATFORM_EXIT_URGENCIES.FAST
      this._animPayload.crouch = lerp(0.08, 0.84, pullT)
      this._animPayload.reach = 1.0
      this._animPayload.grip = 1.0
      this._animPayload.pullUp = lerp(0.08, 1.0, pullT)
      this._animPayload.mantle = 0
      this._animPayload.legLift = lerp(0.12, 0.85, smoothstep01(t))
      this._animPayload.landImpact = 0
      this._animPayload.headScan = 0
      this._animPayload.breathPhase = this._breathPhase
      this._animPayload.approachMove = 0
      this._animPayload.playerY = py
      this._updateBarIkTargets(px, py, pz, 1.0)

      if (this._phaseElapsed >= this._phaseDuration) {
        this._enterPhase(
          ELEVATED_PLATFORM_STATES.ENTERING_TRANSITION,
          ELEVATED_PLATFORM_TIMINGS.enterTransitionSec
        )
      }
      return this._setUpdateResult(true)
    }

    // Step 5: Platform Transition / Mantle over the front edge onto the 1.88m deck with zero deck penetration
    if (this.state === ELEVATED_PLATFORM_STATES.ENTERING_TRANSITION) {
      // Sub-stage A (t: 0 -> 0.45): vertical crest up to full deck height (1.00m -> 1.88m) while moving from external mantle edge (0.62m) to deck lip (0.505m)
      // Sub-stage B (t: 0.45 -> 1.0): boots flush on top of 1.88m deck while gliding across deck from lip (0.505m) to interior Pos (-0.06m)
      const liftT = smoothstep01(clamp(t / 0.45, 0, 1))
      const glideT = smoothstep01(clamp((t - 0.45) / 0.55, 0, 1))
      const mantleT = easeOutCubic(t)

      const lipX = lerp(this._mantleEdgePos.x, this._deckLipPos.x, liftT)
      const lipZ = lerp(this._mantleEdgePos.z, this._deckLipPos.z, liftT)
      const px = lerp(lipX, this._interiorPos.x, glideT)
      const py = lerp(1.0, this._interiorPos.y, liftT)
      const pz = lerp(lipZ, this._interiorPos.z, glideT)

      const turnT = smoothstep01(clamp((t - 0.42) / 0.58, 0, 1))
      const bodyYaw = lerpAngle(
        this._facingPlatformYaw,
        this._concealedBodyYaw,
        turnT * 0.45
      )
      const fpYaw = lerpAngle(
        this._facingPlatformYaw,
        this._facingOutwardYaw,
        turnT * 0.45
      )
      const fpPitch = lerp(-0.08, -0.22, mantleT)

      this._applyPlayerTransform(px, py, pz, bodyYaw, fpYaw, fpPitch, dt)

      const barLock = 1 - smoothstep01(clamp(t / 0.34, 0, 1))
      this._animPayload.mode = ELEVATED_PLATFORM_ANIM_MODES.ENTER_TRANSITION
      this._animPayload.progress = t
      this._animPayload.urgency = ELEVATED_PLATFORM_EXIT_URGENCIES.FAST
      this._animPayload.crouch = lerp(0.84, 0.96, mantleT)
      this._animPayload.reach = lerp(1.0, 0.35, mantleT)
      this._animPayload.grip = lerp(1.0, 0.25, mantleT)
      this._animPayload.pullUp = lerp(1.0, 0.2, mantleT)
      this._animPayload.mantle = Math.sin(clamp(t * 1.15, 0, 1) * Math.PI)
      this._animPayload.legLift = lerp(0.85, 0.2, mantleT)
      this._animPayload.landImpact = 0
      this._animPayload.headScan = 0
      this._animPayload.breathPhase = this._breathPhase
      this._animPayload.approachMove = 0
      this._animPayload.playerY = py
      this._updateBarIkTargets(px, py, pz, barLock)

      if (this._phaseElapsed >= this._phaseDuration) {
        this._enterPhase(
          ELEVATED_PLATFORM_STATES.ENTERING_SETTLE,
          ELEVATED_PLATFORM_TIMINGS.enterSettleSec
        )
      }
      return this._setUpdateResult(true)
    }

    // Step 6: Settle into low crouched concealed hiding pose on top of the 1.88m platform
    if (this.state === ELEVATED_PLATFORM_STATES.ENTERING_SETTLE) {
      const settleT = smoothstep01(t)
      const startYaw = lerpAngle(
        this._facingPlatformYaw,
        this._concealedBodyYaw,
        0.45
      )
      const bodyYaw = lerpAngle(startYaw, this._concealedBodyYaw, settleT)
      const fpPitch = lerp(-0.22, -0.18, settleT)

      this._applyPlayerTransform(
        this._interiorPos.x,
        this._interiorPos.y,
        this._interiorPos.z,
        bodyYaw,
        bodyYaw,
        fpPitch,
        dt
      )

      this._animPayload.mode = ELEVATED_PLATFORM_ANIM_MODES.ENTER_SETTLE
      this._animPayload.progress = t
      this._animPayload.urgency = ELEVATED_PLATFORM_EXIT_URGENCIES.FAST
      this._animPayload.crouch = lerp(0.96, 1.0, settleT)
      this._animPayload.reach = lerp(0.35, 0, settleT)
      this._animPayload.grip = 0
      this._animPayload.pullUp = 0
      this._animPayload.mantle = 0
      this._animPayload.legLift = 0
      this._animPayload.landImpact = 0
      this._animPayload.headScan = 0
      this._animPayload.breathPhase = this._breathPhase
      this._animPayload.approachMove = 0
      this._animPayload.playerY = this._interiorPos.y
      this._updateBarIkTargets(
        this._interiorPos.x,
        this._interiorPos.y,
        this._interiorPos.z,
        0
      )

      if (this._phaseElapsed >= this._phaseDuration) {
        this._commitConcealedState()
      }
      return this._setUpdateResult(true)
    }

    // --- EXIT SEQUENCE (PHYSICAL HAND-SUPPORTED CLIMB DOWN) ---
    const isFast = this.exitUrgency === ELEVATED_PLATFORM_EXIT_URGENCIES.FAST

    // Steps 1-2: Shift weight across deck toward front lip (y = 1.88m) & pivot body to face platform
    if (this.state === ELEVATED_PLATFORM_STATES.EXITING_PREPARE) {
      const prepT = smoothstep01(t)
      const px = lerp(this._interiorPos.x, this._deckLipPos.x, prepT)
      const py = this._interiorPos.y
      const pz = lerp(this._interiorPos.z, this._deckLipPos.z, prepT)
      const bodyYaw = lerpAngle(
        this._exitStartYaw,
        this._facingPlatformYaw,
        prepT
      )
      const headScan = isFast
        ? 0
        : Math.sin(prepT * Math.PI) * 0.32
      const fpYaw = lerpAngle(
        this._facingOutwardYaw,
        this._facingPlatformYaw,
        prepT * 0.75
      )
      const fpPitch = lerp(-0.18, -0.32, prepT)

      this._applyPlayerTransform(
        px,
        py,
        pz,
        bodyYaw,
        fpYaw + headScan * 0.3,
        fpPitch,
        dt
      )

      this._animPayload.mode = isFast
        ? ELEVATED_PLATFORM_ANIM_MODES.EXIT_PREPARE_FAST
        : ELEVATED_PLATFORM_ANIM_MODES.EXIT_PREPARE_CAUTIOUS
      this._animPayload.progress = t
      this._animPayload.urgency = this.exitUrgency
      this._animPayload.crouch = lerp(1.0, 0.86, prepT)
      this._animPayload.reach = lerp(0, 0.65, prepT)
      this._animPayload.grip = 0.25 * prepT
      this._animPayload.pullUp = 0
      this._animPayload.mantle = 0.45 * prepT
      this._animPayload.legLift = 0.2 * prepT
      this._animPayload.landImpact = 0
      this._animPayload.headScan = headScan
      this._animPayload.breathPhase = this._breathPhase
      this._animPayload.approachMove = 0
      this._animPayload.playerY = py
      this._updateBarIkTargets(px, py, pz, 0)

      if (this._phaseElapsed >= this._phaseDuration) {
        const gripDur = isFast
          ? ELEVATED_PLATFORM_TIMINGS.fastExitGripEdgeSec
          : ELEVATED_PLATFORM_TIMINGS.cautiousExitGripEdgeSec
        this._enterPhase(ELEVATED_PLATFORM_STATES.EXITING_GRIP_EDGE, gripDur)
      }
      return this._setUpdateResult(true)
    }

    // Steps 3-4: Swing legs out past deck lip (0.505m -> 0.62m) before lowering body (1.88m -> 1.00m) while locking hands onto grab bar
    if (this.state === ELEVATED_PLATFORM_STATES.EXITING_GRIP_EDGE) {
      const edgeT = smoothstep01(t)
      const clearLipT = smoothstep01(clamp(t / 0.38, 0, 1))
      const lowerOverEdgeT = smoothstep01(clamp((t - 0.32) / 0.68, 0, 1))
      const px = lerp(this._deckLipPos.x, this._mantleEdgePos.x, clearLipT)
      const py = lerp(this._interiorPos.y, 1.0, lowerOverEdgeT)
      const pz = lerp(this._deckLipPos.z, this._mantleEdgePos.z, clearLipT)
      const fpYaw = lerpAngle(
        lerpAngle(this._facingOutwardYaw, this._facingPlatformYaw, 0.75),
        this._facingPlatformYaw,
        edgeT
      )
      const fpPitch = lerp(-0.32, -0.05, edgeT)

      this._applyPlayerTransform(
        px,
        py,
        pz,
        this._facingPlatformYaw,
        fpYaw,
        fpPitch,
        dt
      )

      const barLock = smoothstep01(clamp((t - 0.25) / 0.55, 0, 1))
      this._animPayload.mode = isFast
        ? ELEVATED_PLATFORM_ANIM_MODES.EXIT_GRIP_EDGE_FAST
        : ELEVATED_PLATFORM_ANIM_MODES.EXIT_GRIP_EDGE_CAUTIOUS
      this._animPayload.progress = t
      this._animPayload.urgency = this.exitUrgency
      this._animPayload.crouch = lerp(0.86, 0.62, edgeT)
      this._animPayload.reach = lerp(0.65, 1.0, edgeT)
      this._animPayload.grip = lerp(0.35, 1.0, edgeT)
      this._animPayload.pullUp = lerp(0.55, 1.0, edgeT)
      this._animPayload.mantle = lerp(0.75, 0.12, edgeT)
      this._animPayload.legLift = lerp(0.3, 0.82, edgeT)
      this._animPayload.landImpact = 0
      this._animPayload.headScan = 0
      this._animPayload.breathPhase = this._breathPhase
      this._animPayload.approachMove = 0
      this._animPayload.playerY = py
      this._updateBarIkTargets(px, py, pz, barLock)

      if (this._phaseElapsed >= this._phaseDuration) {
        const downDur = isFast
          ? ELEVATED_PLATFORM_TIMINGS.fastExitClimbDownSec
          : ELEVATED_PLATFORM_TIMINGS.cautiousExitClimbDownSec
        this._enterPhase(ELEVATED_PLATFORM_STATES.EXITING_CLIMB_DOWN, downDur)
      }
      return this._setUpdateResult(true)
    }

    // Steps 5-6: Lower body progressively (1.00m -> 0.04m) while hands remain locked onto the 1.86m grab bar
    if (this.state === ELEVATED_PLATFORM_STATES.EXITING_CLIMB_DOWN) {
      const downT = isFast ? easeOutCubic(t) : easeInOutQuad(t)
      const px = lerp(this._mantleEdgePos.x, this._climbEdgePos.x, downT)
      const py = lerp(1.0, 0.04, downT)
      const pz = lerp(this._mantleEdgePos.z, this._climbEdgePos.z, downT)
      const fpPitch = lerp(-0.05, 0.28, downT)

      this._applyPlayerTransform(
        px,
        py,
        pz,
        this._facingPlatformYaw,
        this._facingPlatformYaw,
        fpPitch,
        dt
      )

      this._animPayload.mode = isFast
        ? ELEVATED_PLATFORM_ANIM_MODES.EXIT_CLIMB_DOWN_FAST
        : ELEVATED_PLATFORM_ANIM_MODES.EXIT_CLIMB_DOWN_CAUTIOUS
      this._animPayload.progress = t
      this._animPayload.urgency = this.exitUrgency
      this._animPayload.crouch = lerp(0.62, 0.1, downT)
      this._animPayload.reach = 1.0
      this._animPayload.grip = lerp(1.0, 0.75, downT)
      this._animPayload.pullUp = lerp(1.0, 0.05, downT)
      this._animPayload.mantle = 0
      this._animPayload.legLift = lerp(0.82, 0.1, downT)
      this._animPayload.landImpact = 0
      this._animPayload.headScan = 0
      this._animPayload.breathPhase = this._breathPhase
      this._animPayload.approachMove = 0
      this._animPayload.playerY = py
      this._updateBarIkTargets(px, py, pz, 1.0)

      if (this._phaseElapsed >= this._phaseDuration) {
        const landDur = isFast
          ? ELEVATED_PLATFORM_TIMINGS.fastExitLandSec
          : ELEVATED_PLATFORM_TIMINGS.cautiousExitLandSec
        this._enterPhase(ELEVATED_PLATFORM_STATES.EXITING_LAND, landDur)
      }
      return this._setUpdateResult(true)
    }

    // Steps 7-9: Release hand grip, land naturally on floor with knee yield, step to entryAnchor & turn outward
    if (this.state === ELEVATED_PLATFORM_STATES.EXITING_LAND) {
      const landT = smoothstep01(t)
      const px = lerp(this._climbEdgePos.x, this._entryPos.x, landT)
      const py = lerp(0.04, 0, clamp(t / 0.32, 0, 1))
      const pz = lerp(this._climbEdgePos.z, this._entryPos.z, landT)
      const impactBell = Math.sin(clamp(t / 0.75, 0, 1) * Math.PI)
      const bodyYaw = lerpAngle(
        this._facingPlatformYaw,
        this._facingOutwardYaw,
        landT
      )
      const fpPitch = lerp(0.28, 0, landT) - 0.08 * impactBell

      this._applyPlayerTransform(px, py, pz, bodyYaw, bodyYaw, fpPitch, dt)

      const barLock = 1 - smoothstep01(clamp(t / 0.28, 0, 1))
      this._animPayload.mode = isFast
        ? ELEVATED_PLATFORM_ANIM_MODES.EXIT_LAND_FAST
        : ELEVATED_PLATFORM_ANIM_MODES.EXIT_LAND_CAUTIOUS
      this._animPayload.progress = t
      this._animPayload.urgency = this.exitUrgency
      this._animPayload.crouch = 0.24 * impactBell + 0.08 * (1 - landT)
      this._animPayload.reach = lerp(0.75, 0, smoothstep01(clamp(t / 0.55, 0, 1)))
      this._animPayload.grip = 0
      this._animPayload.pullUp = 0
      this._animPayload.mantle = 0
      this._animPayload.legLift = 0
      this._animPayload.landImpact = impactBell
      this._animPayload.headScan = 0
      this._animPayload.breathPhase = this._breathPhase
      this._animPayload.approachMove = 0
      this._animPayload.playerY = py
      this._updateBarIkTargets(px, py, pz, barLock)

      if (this._phaseElapsed >= this._phaseDuration) {
        this._finishExitSequence()
      }
      return this._setUpdateResult(this.isActive())
    }

    return this._setUpdateResult(this.isActive())
  }

  dispose() {
    if (this.isDisposed) return false
    this.cancel({ immediate: true, reason: 'dispose' })
    this.isDisposed = true
    this.engine = null
    return true
  }
}
