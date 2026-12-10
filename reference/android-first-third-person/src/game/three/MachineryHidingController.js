// Industrial machinery hiding spot interaction and threat denial controller.
import { HIDING_SPOT_TYPES } from '../mechanics/hidingConfig.js'
import { hasLineOfSightInMaze } from '../world/gridCollision.js'
import { CAMERA_MODES } from './CameraRig.js'
import { ENEMY_STATES } from './EnemyAgent.js'
import { MACHINERY_ANIM_MODES } from './PlayerAnimator.js'

export { MACHINERY_ANIM_MODES }

export const MACHINERY_STATES = {
  IDLE: 'idle',
  ENTERING_APPROACH: 'entering_approach',
  ENTERING_REACH_UNLATCH: 'entering_reach_unlatch',
  ENTERING_OPEN_DOOR: 'entering_open_door',
  ENTERING_CROUCH_STEP: 'entering_crouch_step',
  ENTERING_SQUEEZE_SETTLE: 'entering_squeeze_settle',
  ENTERING_CLOSE_DOOR: 'entering_close_door',
  CONCEALED: 'concealed',
  EXITING_PREPARE: 'exiting_prepare',
  EXITING_OPEN_DOOR: 'exiting_open_door',
  EXITING_EXTRACT: 'exiting_extract',
  EXITING_CLOSE_STAND: 'exiting_close_stand',
}

export const MACHINERY_EXIT_URGENCIES = {
  CAUTIOUS: 'cautious',
  FAST: 'fast',
}

export const MACHINERY_TIMINGS = {
  enterApproachSec: 0.14,
  enterReachUnlatchSec: 0.16,
  enterOpenDoorSec: 0.2,
  enterCrouchStepSec: 0.28,
  enterSqueezeSettleSec: 0.18,
  enterCloseDoorSec: 0.2,
  fastExitPrepareSec: 0.06,
  fastExitOpenDoorSec: 0.14,
  fastExitExtractSec: 0.22,
  fastExitCloseStandSec: 0.16,
  cautiousExitPrepareSec: 0.2,
  cautiousExitOpenDoorSec: 0.28,
  cautiousExitExtractSec: 0.4,
  cautiousExitCloseStandSec: 0.28,
  enemyThreatRadius: 6.5,
  enemyChaseThreatRadius: 8.6,
  enemySightThreatRadius: 7.8,
}

// Slight diagonal orientation facing outward through the armored louver viewport
// while aligning shoulders & knees comfortably inside the 0.70m x 0.72m bay and
// keeping the right hand naturally aligned with the interior D-handle.
export const MACHINERY_CONCEALED_BODY_YAW_OFFSET = -0.26
export const MACHINERY_TP_DOOR_CUTAWAY_OPACITY = 0.26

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

function localToWorldXZ(origin, yaw, localX, localZ, out) {
  const cosY = Math.cos(yaw)
  const sinY = Math.sin(yaw)
  out.x = (origin?.x || 0) + localX * cosY + localZ * sinY
  out.z = (origin?.z || 0) - localX * sinY + localZ * cosY
  return out
}

function evalQuadBezier(p0, pc, p2, t) {
  const u = clamp(t, 0, 1)
  const inv = 1 - u
  return inv * inv * p0 + 2 * inv * u * pc + u * u * p2
}

/**
 * Coordinates the physical latch-unlatching, hinged heavy access-door swing,
 * lintel-clearing crouch, skid step-in, compact bay posture, third-person door
 * cutaway, and enemy-aware exit for `machinery_hiding` spots exclusively.
 */
export class MachineryHidingController {
  constructor(engine) {
    this.engine = engine
    this.isDisposed = false

    this.state = MACHINERY_STATES.IDLE
    this.exitUrgency = MACHINERY_EXIT_URGENCIES.CAUTIOUS
    this._spot = null
    this._phaseElapsed = 0
    this._phaseDuration = 0
    this._spottedEntering = false
    this._forcedExit = false
    this._lastExitMeta = null
    this._breathPhase = 0
    this._doorOpenProgress = 0
    this._latchProgress = 0
    this._doorCutawayOpacity = 1
    this._entrySoundEmitted = false
    this._approachDist = 0

    // World-space anchors for smooth continuous non-teleporting transitions
    this._startPos = { x: 0, y: 0, z: 0 }
    this._approachPos = { x: 0, y: 0, z: 0 }
    this._thresholdPos = { x: 0, y: 0.06, z: 0 }
    this._bezierCtrlPos = { x: 0, z: 0 }
    this._interiorPos = { x: 0, y: 0.12, z: 0 }

    this._startYaw = 0
    this._startLookYaw = 0
    this._startPitch = 0
    this._facingMachineryYaw = 0
    this._facingOutwardYaw = 0
    this._concealedBodyYaw = 0
    this._exitStartYaw = 0
    this._currentBodyYaw = 0

    // Pre-allocated animator payload (zero per-frame allocations)
    this._animPayload = {
      mode: MACHINERY_ANIM_MODES.NONE,
      progress: 0,
      urgency: MACHINERY_EXIT_URGENCIES.CAUTIOUS,
      crouch: 0,
      doorOpen: 0,
      latch: 0,
      headScan: 0,
      breathPhase: 0,
      approachMove: 0,
      concealedYawOffset: MACHINERY_CONCEALED_BODY_YAW_OFFSET,
    }
    this._updateResult = { state: MACHINERY_STATES.IDLE, active: false }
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

  getDoorOpenProgress() {
    return this._doorOpenProgress
  }

  getLatchProgress() {
    return this._latchProgress
  }

  getDoorCutawayOpacity() {
    return this._doorCutawayOpacity
  }

  isActive() {
    return this.state !== MACHINERY_STATES.IDLE
  }

  isEntering() {
    return (
      this.state === MACHINERY_STATES.ENTERING_APPROACH ||
      this.state === MACHINERY_STATES.ENTERING_REACH_UNLATCH ||
      this.state === MACHINERY_STATES.ENTERING_OPEN_DOOR ||
      this.state === MACHINERY_STATES.ENTERING_CROUCH_STEP ||
      this.state === MACHINERY_STATES.ENTERING_SQUEEZE_SETTLE ||
      this.state === MACHINERY_STATES.ENTERING_CLOSE_DOOR
    )
  }

  isConcealed() {
    return this.state === MACHINERY_STATES.CONCEALED
  }

  isExiting() {
    return (
      this.state === MACHINERY_STATES.EXITING_PREPARE ||
      this.state === MACHINERY_STATES.EXITING_OPEN_DOOR ||
      this.state === MACHINERY_STATES.EXITING_EXTRACT ||
      this.state === MACHINERY_STATES.EXITING_CLOSE_STAND
    )
  }

  isTransitioning() {
    return this.isEntering() || this.isExiting()
  }

  isBlockingMovement() {
    return this.isActive()
  }

  evaluateExitUrgency(spot = this._spot, { forced = false } = {}) {
    if (forced) {
      return {
        urgency: MACHINERY_EXIT_URGENCIES.FAST,
        nearestEnemyDistance: Infinity,
        threateningEnemyId: null,
        threatThreshold: 0,
        reason: 'forced',
      }
    }

    const engine = this.engine
    const maze = engine?._currentMaze
    const enemies = engine?.enemyManager?.getEnemies?.() || []
    const refPos = spot?.entryAnchor || spot?.worldPos || engine?._playerWorldPos
    if (!refPos || enemies.length === 0) {
      return {
        urgency: MACHINERY_EXIT_URGENCIES.CAUTIOUS,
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
    let threatReason = 'enemy_close'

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
      const isChaseOrAttack =
        enemy.state === ENEMY_STATES.CHASE || enemy.state === ENEMY_STATES.ATTACK
      const isSearchOrInvestigate =
        enemy.state === ENEMY_STATES.INVESTIGATE ||
        enemy.state === ENEMY_STATES.SEARCH

      let enemyThreatRange = Math.max(
        MACHINERY_TIMINGS.enemyThreatRadius,
        Math.max(hearingWalkRange * 1.45, visionRange * 0.65)
      )
      if (isChaseOrAttack) {
        enemyThreatRange = Math.max(
          MACHINERY_TIMINGS.enemyChaseThreatRadius,
          visionRange * 1.08
        )
      } else if (isSearchOrInvestigate) {
        enemyThreatRange = Math.max(enemyThreatRange, visionRange * 0.85)
      }

      if (dist <= enemyThreatRange) {
        if (!threateningEnemyId || dist < closestThreatDist) {
          closestThreatDist = dist
          threateningEnemyId = enemy.id || `enemy-${i}`
          matchedThreshold = enemyThreatRange
          threatReason = isChaseOrAttack ? 'enemy_pursuit_nearby' : 'enemy_close'
        }
        continue
      }

      if (
        dist <= MACHINERY_TIMINGS.enemySightThreatRadius &&
        maze &&
        hasLineOfSightInMaze(
          enemy.worldPos.x,
          enemy.worldPos.z,
          refPos.x,
          refPos.z,
          maze
        )
      ) {
        if (!threateningEnemyId || dist < closestThreatDist) {
          closestThreatDist = dist
          threateningEnemyId = enemy.id || `enemy-${i}`
          matchedThreshold = MACHINERY_TIMINGS.enemySightThreatRadius
          threatReason = 'enemy_sightline'
        }
      }
    }

    if (threateningEnemyId) {
      return {
        urgency: MACHINERY_EXIT_URGENCIES.FAST,
        nearestEnemyDistance: nearestDist,
        threateningEnemyId,
        threatThreshold: matchedThreshold,
        reason: threatReason,
      }
    }

    return {
      urgency: MACHINERY_EXIT_URGENCIES.CAUTIOUS,
      nearestEnemyDistance: nearestDist,
      threateningEnemyId: null,
      threatThreshold: 0,
      reason: 'area_clear',
    }
  }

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
    if (!spot || spot.type !== HIDING_SPOT_TYPES.MACHINERY_HIDING || spot.isDisposed) {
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
    this._doorOpenProgress = 0
    this._latchProgress = 0
    this._doorCutawayOpacity = 1

    this._startPos.x = playerPos.x
    this._startPos.y = playerPos.y || 0
    this._startPos.z = playerPos.z

    this._approachPos.x = spot.entryAnchor.x
    this._approachPos.y = 0
    this._approachPos.z = spot.entryAnchor.z

    // Center of doorway clear span X:[0.05, 0.69] at threshold Z=+0.45
    localToWorldXZ(spot.worldPos, spot.wallYaw, 0.36, 0.45, this._thresholdPos)
    this._thresholdPos.y = 0.06

    this._interiorPos.x = spot.interiorAnchor.x
    this._interiorPos.y = Number.isFinite(spot.interiorAnchor.y)
      ? spot.interiorAnchor.y
      : spot.config?.cameraPose?.playerOffsetY ?? 0.12
    this._interiorPos.z = spot.interiorAnchor.z

    // Quadratic Bezier control point guarantees exact passage through _thresholdPos at u = 0.5
    this._bezierCtrlPos.x =
      2 * this._thresholdPos.x - 0.5 * (this._approachPos.x + this._interiorPos.x)
    this._bezierCtrlPos.z =
      2 * this._thresholdPos.z - 0.5 * (this._approachPos.z + this._interiorPos.z)

    this._approachDist = Math.hypot(
      this._approachPos.x - this._startPos.x,
      this._approachPos.z - this._startPos.z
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

    this._facingMachineryYaw = normalizeAngle(spot.wallYaw)
    this._facingOutwardYaw = normalizeAngle(spot.wallYaw + Math.PI)
    this._concealedBodyYaw = normalizeAngle(
      this._facingOutwardYaw + MACHINERY_CONCEALED_BODY_YAW_OFFSET
    )
    this._currentBodyYaw = this._startYaw

    spot.setCollidersSuppressed(true)
    this.engine._syncHidingSpotColliders?.()
    spot.setDoorCutawayOpacity(1)
    spot.setExternalDoorOpenProgress(0)
    spot.setExternalLatchProgress(0)

    if (this.engine._motionSample) {
      this.engine._motionSample.moved = false
      this.engine._motionSample.isSprinting = false
      this.engine._motionSample.actualSpeed = 0
    }
    this.engine._isSprintingThisTick = false
    this.engine._isTraversingPipe = false
    this.engine._playerVerticalVelocity = 0
    this.engine._playerGrounded = true

    const approachExtraSec = clamp((this._approachDist - 0.22) / 5.4, 0, 0.16)
    this._enterPhase(
      MACHINERY_STATES.ENTERING_APPROACH,
      MACHINERY_TIMINGS.enterApproachSec + approachExtraSec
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
      HIDING_SPOT_TYPES.MACHINERY_HIDING,
      this._approachPos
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

  startExit({ forced = false } = {}) {
    if (this.isDisposed || !this.engine) {
      return { handled: false, action: null, reason: 'disposed' }
    }
    if (!this._spot) {
      return { handled: false, action: null, reason: 'not_in_machinery' }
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
          spotType: HIDING_SPOT_TYPES.MACHINERY_HIDING,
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

    spot.setCollidersSuppressed(true)
    this.engine._syncHidingSpotColliders?.()
    this._doorCutawayOpacity = 1
    spot.setDoorCutawayOpacity(1)

    const camPose = spot.getCameraPose()
    if (this.engine.cameraRig && camPose) {
      this.engine.cameraRig.setHidingState({
        ...camPose,
        transitionOnly: true,
      })
      this._syncCameraHidingHeights(1)
    }

    const prepDur =
      this.exitUrgency === MACHINERY_EXIT_URGENCIES.FAST
        ? MACHINERY_TIMINGS.fastExitPrepareSec
        : MACHINERY_TIMINGS.cautiousExitPrepareSec
    this._enterPhase(MACHINERY_STATES.EXITING_PREPARE, prepDur)

    if (exitRes?.soundRange > 0) {
      this.engine.emitSound?.(
        spot.entryAnchor,
        this.exitUrgency === MACHINERY_EXIT_URGENCIES.CAUTIOUS
          ? exitRes.soundRange * 0.72
          : exitRes.soundRange,
        this._forcedExit ? 0.9 : 0.6
      )
    }
    this.engine.audioEngine?.onHidingInteraction?.(
      this._forcedExit ? 'eject' : 'exit',
      HIDING_SPOT_TYPES.MACHINERY_HIDING,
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

  cancel({ immediate = true, reason = 'cancel', placeAtEntry = false } = {}) {
    void immediate
    void reason
    const spot = this._spot
    const wasActive = this.isActive()

    if (
      this.engine?.hidingSpotManager?.isPlayerHiding?.() &&
      this.engine.hidingSpotManager.getActiveSpot()?.type ===
        HIDING_SPOT_TYPES.MACHINERY_HIDING
    ) {
      this.engine.hidingSpotManager.exitActiveSpot({ forced: true })
    }

    if (spot) {
      spot.setDoorCutawayOpacity(1)
      spot.setExternalLatchProgress(0)
      spot.setExternalLatchProgress(null)
      spot.setExternalDoorOpenProgress(0)
      spot.setExternalDoorOpenProgress(null)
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
      }
    }

    this.state = MACHINERY_STATES.IDLE
    this.exitUrgency = MACHINERY_EXIT_URGENCIES.CAUTIOUS
    this._spot = null
    this._phaseElapsed = 0
    this._phaseDuration = 0
    this._spottedEntering = false
    this._forcedExit = false
    this._lastExitMeta = null
    this._doorOpenProgress = 0
    this._latchProgress = 0
    this._doorCutawayOpacity = 1
    this._entrySoundEmitted = false
    this._approachDist = 0
    this._resetAnimPayload()

    if (wasActive && this.engine) {
      if (this.engine._motionSample) {
        this.engine._motionSample.machinery = null
      }
      this.engine._playerAnimator?.clearMachineryState?.()
      if (
        this.engine.cameraRig?.getHidingState?.()?.spotType ===
        HIDING_SPOT_TYPES.MACHINERY_HIDING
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

  handleDamage({ lethal = false } = {}) {
    if (this.isDisposed || !this.isActive()) return false
    if (lethal) {
      return this.cancel({ immediate: true, reason: 'lethal_damage' })
    }
    if (this.isEntering()) {
      return this.cancel({
        immediate: true,
        reason: 'damage_during_entry',
        placeAtEntry: true,
      })
    }
    if (this.isConcealed()) {
      const res = this.startExit({ forced: true })
      return Boolean(res?.handled)
    }
    if (
      this.isExiting() &&
      this.exitUrgency === MACHINERY_EXIT_URGENCIES.CAUTIOUS
    ) {
      this._escalateExitToFast()
      return true
    }
    return false
  }

  _escalateExitToFast() {
    if (this.exitUrgency === MACHINERY_EXIT_URGENCIES.FAST) return
    const prevRatio = clamp(
      this._phaseElapsed / Math.max(0.01, this._phaseDuration),
      0,
      1
    )
    this.exitUrgency = MACHINERY_EXIT_URGENCIES.FAST
    const fastDur =
      this.state === MACHINERY_STATES.EXITING_PREPARE
        ? MACHINERY_TIMINGS.fastExitPrepareSec
        : this.state === MACHINERY_STATES.EXITING_OPEN_DOOR
          ? MACHINERY_TIMINGS.fastExitOpenDoorSec
          : this.state === MACHINERY_STATES.EXITING_EXTRACT
            ? MACHINERY_TIMINGS.fastExitExtractSec
            : MACHINERY_TIMINGS.fastExitCloseStandSec
    this._phaseDuration = fastDur
    this._phaseElapsed = prevRatio * fastDur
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
    this._animPayload.mode = MACHINERY_ANIM_MODES.NONE
    this._animPayload.progress = 0
    this._animPayload.urgency = MACHINERY_EXIT_URGENCIES.CAUTIOUS
    this._animPayload.crouch = 0
    this._animPayload.doorOpen = 0
    this._animPayload.latch = 0
    this._animPayload.headScan = 0
    this._animPayload.breathPhase = 0
    this._animPayload.approachMove = 0
  }

  getAnimatorPayload() {
    if (!this.isActive()) {
      return null
    }
    return this._animPayload
  }

  _syncCameraHidingHeights(crouchAmount) {
    const rig = this.engine?.cameraRig
    if (!rig || typeof rig.updateHidingPoseHeights !== 'function') return
    const c = clamp(crouchAmount, 0, 1)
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
    const targetEye = Number.isFinite(camCfg?.eyeHeight) ? camCfg.eyeHeight : 1.145
    const targetFollowH = Number.isFinite(camCfg?.tpFollowHeight)
      ? camCfg.tpFollowHeight
      : 1.1
    const targetFollowD = Number.isFinite(camCfg?.tpFollowDistance)
      ? camCfg.tpFollowDistance
      : 1.64
    const targetFreeLookH = Number.isFinite(camCfg?.freeLookTargetHeight)
      ? camCfg.freeLookTargetHeight
      : 0.68
    const targetTpViewH = Number.isFinite(camCfg?.tpViewHeight)
      ? camCfg.tpViewHeight
      : 1.1
    const targetTpViewTargetH = Number.isFinite(camCfg?.tpViewTargetHeight)
      ? camCfg.tpViewTargetHeight
      : 0.68
    const targetTpViewD = Number.isFinite(camCfg?.tpViewDistance)
      ? camCfg.tpViewDistance
      : 1.64
    const targetTpViewSide = Number.isFinite(camCfg?.tpViewSideOffset)
      ? camCfg.tpViewSideOffset
      : -0.28
    rig.updateHidingPoseHeights(
      lerp(baseEye, targetEye, c),
      lerp(baseFollowH, targetFollowH, c),
      lerp(baseFollowD, targetFollowD, c),
      lerp(baseFreeLookH, targetFreeLookH, c),
      lerp(1.64, targetTpViewH, c),
      lerp(1.12, targetTpViewTargetH, c),
      lerp(1.74, targetTpViewD, c),
      lerp(0.22, targetTpViewSide, c)
    )
  }

  _applyPlayerTransform(
    x,
    y,
    z,
    bodyYaw,
    fpCameraYaw = null,
    fpCameraPitch = null,
    crouchHeightRatio = 1,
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
      this._syncCameraHidingHeights(crouchHeightRatio)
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

    this.state = MACHINERY_STATES.CONCEALED
    this._phaseElapsed = 0
    this._phaseDuration = 0
    this._doorOpenProgress = 0
    this._latchProgress = 0
    spot.setExternalDoorOpenProgress(0)
    spot.setExternalLatchProgress(0)

    this._animPayload.mode = MACHINERY_ANIM_MODES.CONCEALED
    this._animPayload.progress = 1
    this._animPayload.urgency = MACHINERY_EXIT_URGENCIES.FAST
    this._animPayload.crouch = 1
    this._animPayload.doorOpen = 0
    this._animPayload.latch = 0
    this._animPayload.headScan = 0
    this._animPayload.breathPhase = this._breathPhase
    this._animPayload.approachMove = 0

    this._applyPlayerTransform(
      this._interiorPos.x,
      this._interiorPos.y,
      this._interiorPos.z,
      this._concealedBodyYaw,
      null,
      null,
      1
    )

    const isThirdPerson = this._isThirdPerson()
    if (engine.cameraRig) {
      engine.cameraRig.setHidingState({
        ...spot.getCameraPose(),
        centerYaw: this._facingOutwardYaw,
      })
      if (isThirdPerson && engine.cameraRig.isFreeLookActive?.()) {
        engine.cameraRig.setCharacterYaw?.(this._concealedBodyYaw)
      } else {
        engine.cameraRig.setLookDirection(this._facingOutwardYaw, -0.02)
      }
    }

    if (!this._entrySoundEmitted && enterRes.soundRange > 0) {
      this._entrySoundEmitted = true
      engine.emitSound?.(this._interiorPos, enterRes.soundRange, 0.55)
    }

    this._doorCutawayOpacity = isThirdPerson
      ? MACHINERY_TP_DOOR_CUTAWAY_OPACITY
      : 1
    spot.setDoorCutawayOpacity(this._doorCutawayOpacity)

    engine.syncPlayerVisibility?.()
    engine._syncFlashlightRig?.()
    engine._updateFlashlightShadowCache?.()
    engine._notifyStealthChange?.(true)
  }

  _finishExitSequence() {
    const spot = this._spot
    const engine = this.engine

    if (spot) {
      spot.setDoorCutawayOpacity(1)
      spot.setExternalLatchProgress(0)
      spot.setExternalLatchProgress(null)
      spot.setExternalDoorOpenProgress(0)
      spot.setExternalDoorOpenProgress(null)
      spot.setCollidersSuppressed(false)
    }

    this._applyPlayerTransform(
      this._approachPos.x,
      0,
      this._approachPos.z,
      this._facingOutwardYaw,
      null,
      null,
      0
    )

    this.state = MACHINERY_STATES.IDLE
    this._spot = null
    this._phaseElapsed = 0
    this._phaseDuration = 0
    this._doorOpenProgress = 0
    this._latchProgress = 0
    this._doorCutawayOpacity = 1
    this._forcedExit = false
    this._lastExitMeta = null
    this._resetAnimPayload()

    if (engine) {
      if (engine._motionSample) {
        engine._motionSample.machinery = null
      }
      engine._playerAnimator?.clearMachineryState?.()
      engine._syncHidingSpotColliders?.()
      if (engine.cameraRig) {
        engine.cameraRig.clearHidingState()
        engine.cameraRig.setPlayerPosition(
          this._approachPos.x,
          0,
          this._approachPos.z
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
        exitWorldPos: this._approachPos,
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

    if (this.isEntering() && !this._spottedEntering) {
      if (engine._wasPlayerSpottedEnteringHiding?.()) {
        this._spottedEntering = true
      }
    }

    const isThirdPerson = this._isThirdPerson()
    this._breathPhase = (this._breathPhase + dt * 3.0) % (Math.PI * 2)

    // --- CONCEALED INSIDE COMPRESSOR BAY ---
    if (this.state === MACHINERY_STATES.CONCEALED) {
      if (!spot.isOccupied) {
        this.cancel({ immediate: true, reason: 'external_exit' })
        return this._setUpdateResult(false)
      }

      this._doorOpenProgress = 0
      this._latchProgress = 0
      spot.setExternalDoorOpenProgress(0)
      spot.setExternalLatchProgress(0)

      const targetCutaway = isThirdPerson
        ? MACHINERY_TP_DOOR_CUTAWAY_OPACITY
        : 1
      const cutawayAlpha = dt > 0 ? 1 - Math.exp(-16 * dt) : 1
      this._doorCutawayOpacity +=
        (targetCutaway - this._doorCutawayOpacity) * cutawayAlpha
      if (Math.abs(targetCutaway - this._doorCutawayOpacity) < 0.005) {
        this._doorCutawayOpacity = targetCutaway
      }
      spot.setDoorCutawayOpacity(this._doorCutawayOpacity)

      this._applyPlayerTransform(
        this._interiorPos.x,
        this._interiorPos.y,
        this._interiorPos.z,
        this._concealedBodyYaw,
        null,
        null,
        1,
        dt
      )

      this._animPayload.mode = MACHINERY_ANIM_MODES.CONCEALED
      this._animPayload.progress = 1
      this._animPayload.urgency = MACHINERY_EXIT_URGENCIES.FAST
      this._animPayload.crouch = 1
      this._animPayload.doorOpen = 0
      this._animPayload.latch = 0
      this._animPayload.headScan = 0
      this._animPayload.breathPhase = this._breathPhase
      this._animPayload.approachMove = 0

      return this._setUpdateResult(true)
    }

    // Dynamic mid-exit escalation if an enemy closes in during a cautious exit
    if (
      this.isExiting() &&
      this.exitUrgency === MACHINERY_EXIT_URGENCIES.CAUTIOUS
    ) {
      const recheck = this.evaluateExitUrgency(spot, { forced: false })
      if (recheck.urgency === MACHINERY_EXIT_URGENCIES.FAST) {
        this._escalateExitToFast()
      }
    }

    this._phaseElapsed += dt
    const t = clamp(this._phaseElapsed / Math.max(0.01, this._phaseDuration), 0, 1)

    // --- ENTRY SEQUENCE ---
    // 1. Approach corridor entry anchor facing compressor access door
    if (this.state === MACHINERY_STATES.ENTERING_APPROACH) {
      const posT = easeOutCubic(t)
      const hasApproachSteps = this._approachDist > 0.1
      const px = lerp(this._startPos.x, this._approachPos.x, posT)
      const py = lerp(this._startPos.y, 0, posT)
      const pz = lerp(this._startPos.z, this._approachPos.z, posT)
      const yaw = lerpAngle(this._startYaw, this._facingMachineryYaw, posT)
      const fpYaw = lerpAngle(this._startLookYaw, this._facingMachineryYaw, posT)
      const fpPitch = lerp(this._startPitch, -0.06, smoothstep01(t))
      const crouchAmt = 0.14 * smoothstep01(t)

      this._doorOpenProgress = 0
      this._latchProgress = 0
      this._doorCutawayOpacity = 1
      spot.setExternalDoorOpenProgress(0)
      spot.setExternalLatchProgress(0)
      spot.setDoorCutawayOpacity(1)
      this._applyPlayerTransform(px, py, pz, yaw, fpYaw, fpPitch, crouchAmt, dt)

      this._animPayload.mode = MACHINERY_ANIM_MODES.ENTER_APPROACH
      this._animPayload.progress = t
      this._animPayload.urgency = MACHINERY_EXIT_URGENCIES.FAST
      this._animPayload.crouch = crouchAmt
      this._animPayload.doorOpen = 0
      this._animPayload.latch = 0
      this._animPayload.headScan = 0
      this._animPayload.breathPhase = this._breathPhase
      this._animPayload.approachMove = hasApproachSteps
        ? clamp(this._approachDist / 1.2, 0.35, 1) * (1 - posT * 0.65)
        : 0

      if (this._phaseElapsed >= this._phaseDuration) {
        this._enterPhase(
          MACHINERY_STATES.ENTERING_REACH_UNLATCH,
          MACHINERY_TIMINGS.enterReachUnlatchSec
        )
      }
      return this._setUpdateResult(true)
    }

    // 2. Reach right hand to exterior cam-latch & turn latch free
    if (this.state === MACHINERY_STATES.ENTERING_REACH_UNLATCH) {
      const latchT = smoothstep01(clamp((t - 0.3) / 0.7, 0, 1))
      const crouchAmt = lerp(0.14, 0.22, smoothstep01(t))
      this._latchProgress = latchT
      this._doorOpenProgress = 0
      spot.setExternalLatchProgress(this._latchProgress)
      spot.setExternalDoorOpenProgress(0)

      this._applyPlayerTransform(
        this._approachPos.x,
        0,
        this._approachPos.z,
        this._facingMachineryYaw,
        this._facingMachineryYaw,
        -0.08,
        crouchAmt,
        dt
      )

      this._animPayload.mode = MACHINERY_ANIM_MODES.ENTER_REACH_UNLATCH
      this._animPayload.progress = t
      this._animPayload.urgency = MACHINERY_EXIT_URGENCIES.FAST
      this._animPayload.crouch = crouchAmt
      this._animPayload.doorOpen = 0
      this._animPayload.latch = this._latchProgress
      this._animPayload.headScan = 0
      this._animPayload.breathPhase = this._breathPhase
      this._animPayload.approachMove = 0

      if (this._phaseElapsed >= this._phaseDuration) {
        this._enterPhase(
          MACHINERY_STATES.ENTERING_OPEN_DOOR,
          MACHINERY_TIMINGS.enterOpenDoorSec
        )
      }
      return this._setUpdateResult(true)
    }

    // 3. Swing access door smoothly open while ducking below 1.58m doorway lintel
    if (this.state === MACHINERY_STATES.ENTERING_OPEN_DOOR) {
      const openT = easeOutCubic(t)
      const crouchAmt = lerp(0.22, 0.72, smoothstep01(t))
      this._doorOpenProgress = lerp(0, 0.96, openT)
      this._latchProgress = lerp(1, 0.25, smoothstep01(t))
      spot.setExternalDoorOpenProgress(this._doorOpenProgress)
      spot.setExternalLatchProgress(this._latchProgress)

      this._applyPlayerTransform(
        this._approachPos.x,
        0,
        this._approachPos.z,
        this._facingMachineryYaw,
        this._facingMachineryYaw,
        lerp(-0.08, -0.1, smoothstep01(t)),
        crouchAmt,
        dt
      )

      this._animPayload.mode = MACHINERY_ANIM_MODES.ENTER_OPEN_DOOR
      this._animPayload.progress = t
      this._animPayload.urgency = MACHINERY_EXIT_URGENCIES.FAST
      this._animPayload.crouch = crouchAmt
      this._animPayload.doorOpen = this._doorOpenProgress
      this._animPayload.latch = this._latchProgress
      this._animPayload.headScan = 0
      this._animPayload.breathPhase = this._breathPhase

      if (this._phaseElapsed >= this._phaseDuration) {
        this._enterPhase(
          MACHINERY_STATES.ENTERING_CROUCH_STEP,
          MACHINERY_TIMINGS.enterCrouchStepSec
        )
      }
      return this._setUpdateResult(true)
    }

    // 4. Crouched step cleanly through doorway center onto +0.12m skid while turning outward
    if (this.state === MACHINERY_STATES.ENTERING_CROUCH_STEP) {
      const moveT = easeInOutQuad(t)
      const liftT = smoothstep01(clamp((t - 0.18) / 0.68, 0, 1))
      const turnT = smoothstep01(clamp((t - 0.14) / 0.84, 0, 1))
      const crouchAmt = lerp(0.72, 0.9, smoothstep01(t))

      const px = evalQuadBezier(
        this._approachPos.x,
        this._bezierCtrlPos.x,
        this._interiorPos.x,
        moveT
      )
      const py = lerp(0, this._interiorPos.y, liftT)
      const pz = evalQuadBezier(
        this._approachPos.z,
        this._bezierCtrlPos.z,
        this._interiorPos.z,
        moveT
      )
      const bodyYaw = lerpAngle(
        this._facingMachineryYaw,
        this._concealedBodyYaw,
        turnT
      )
      const fpYaw = lerpAngle(
        this._facingMachineryYaw,
        this._facingOutwardYaw,
        turnT
      )

      this._doorOpenProgress = 0.96
      this._latchProgress = 0.25
      spot.setExternalDoorOpenProgress(this._doorOpenProgress)
      spot.setExternalLatchProgress(this._latchProgress)
      this._applyPlayerTransform(px, py, pz, bodyYaw, fpYaw, -0.06, crouchAmt, dt)

      this._animPayload.mode = MACHINERY_ANIM_MODES.ENTER_CROUCH_STEP
      this._animPayload.progress = t
      this._animPayload.urgency = MACHINERY_EXIT_URGENCIES.FAST
      this._animPayload.crouch = crouchAmt
      this._animPayload.doorOpen = this._doorOpenProgress
      this._animPayload.latch = this._latchProgress
      this._animPayload.headScan = 0
      this._animPayload.breathPhase = this._breathPhase

      if (this._phaseElapsed >= this._phaseDuration) {
        this._enterPhase(
          MACHINERY_STATES.ENTERING_SQUEEZE_SETTLE,
          MACHINERY_TIMINGS.enterSqueezeSettleSec
        )
      }
      return this._setUpdateResult(true)
    }

    // 5. Compact inside 0.70m x 0.72m bay and grab interior D-handle
    if (this.state === MACHINERY_STATES.ENTERING_SQUEEZE_SETTLE) {
      const settleT = easeOutCubic(t)
      const crouchAmt = lerp(0.9, 1.0, settleT)
      this._doorOpenProgress = lerp(
        0.96,
        0.86,
        smoothstep01(clamp((t - 0.45) / 0.55, 0, 1))
      )
      this._latchProgress = lerp(0.25, 0.7, smoothstep01(t))
      spot.setExternalDoorOpenProgress(this._doorOpenProgress)
      spot.setExternalLatchProgress(this._latchProgress)

      this._applyPlayerTransform(
        this._interiorPos.x,
        this._interiorPos.y,
        this._interiorPos.z,
        this._concealedBodyYaw,
        this._facingOutwardYaw,
        -0.02,
        crouchAmt,
        dt
      )

      this._animPayload.mode = MACHINERY_ANIM_MODES.ENTER_SQUEEZE_SETTLE
      this._animPayload.progress = t
      this._animPayload.urgency = MACHINERY_EXIT_URGENCIES.FAST
      this._animPayload.crouch = crouchAmt
      this._animPayload.doorOpen = this._doorOpenProgress
      this._animPayload.latch = this._latchProgress
      this._animPayload.headScan = 0
      this._animPayload.breathPhase = this._breathPhase

      if (this._phaseElapsed >= this._phaseDuration) {
        this._enterPhase(
          MACHINERY_STATES.ENTERING_CLOSE_DOOR,
          MACHINERY_TIMINGS.enterCloseDoorSec
        )
      }
      return this._setUpdateResult(true)
    }

    // 6. Pull steel access door shut & engage latch, then commit concealment
    if (this.state === MACHINERY_STATES.ENTERING_CLOSE_DOOR) {
      const closeT = easeOutCubic(t)
      this._doorOpenProgress = lerp(0.86, 0, closeT)
      this._latchProgress = lerp(0.7, 0, smoothstep01(clamp((t - 0.55) / 0.45, 0, 1)))

      if (isThirdPerson && t > 0.45) {
        const fadeT = smoothstep01((t - 0.45) / 0.55)
        this._doorCutawayOpacity = lerp(
          1,
          MACHINERY_TP_DOOR_CUTAWAY_OPACITY,
          fadeT
        )
      } else {
        this._doorCutawayOpacity = 1
      }

      spot.setExternalDoorOpenProgress(this._doorOpenProgress)
      spot.setExternalLatchProgress(this._latchProgress)
      spot.setDoorCutawayOpacity(this._doorCutawayOpacity)
      this._applyPlayerTransform(
        this._interiorPos.x,
        this._interiorPos.y,
        this._interiorPos.z,
        this._concealedBodyYaw,
        this._facingOutwardYaw,
        -0.02,
        1.0,
        dt
      )

      this._animPayload.mode = MACHINERY_ANIM_MODES.ENTER_CLOSE_DOOR
      this._animPayload.progress = t
      this._animPayload.urgency = MACHINERY_EXIT_URGENCIES.FAST
      this._animPayload.crouch = 1.0
      this._animPayload.doorOpen = this._doorOpenProgress
      this._animPayload.latch = this._latchProgress
      this._animPayload.headScan = 0
      this._animPayload.breathPhase = this._breathPhase

      if (this._phaseElapsed >= this._phaseDuration) {
        this._commitConcealedState()
      }
      return this._setUpdateResult(true)
    }

    // --- EXIT SEQUENCE (CAUTIOUS vs FAST) ---
    const isFast = this.exitUrgency === MACHINERY_EXIT_URGENCIES.FAST

    // 1. Prepare & reach interior handle (with louver peek on cautious exit)
    if (this.state === MACHINERY_STATES.EXITING_PREPARE) {
      const crouchAmt = lerp(1.0, isFast ? 0.84 : 0.88, smoothstep01(t))
      this._latchProgress = lerp(0, isFast ? 1.0 : 0.78, smoothstep01(t))
      this._doorOpenProgress = 0
      this._doorCutawayOpacity = 1
      spot.setExternalLatchProgress(this._latchProgress)
      spot.setExternalDoorOpenProgress(0)
      spot.setDoorCutawayOpacity(1)

      const headScan = isFast
        ? 0
        : Math.sin(smoothstep01(t) * Math.PI * 1.1) * 0.24
      this._applyPlayerTransform(
        this._interiorPos.x,
        this._interiorPos.y,
        this._interiorPos.z,
        this._concealedBodyYaw,
        this._facingOutwardYaw + headScan * 0.25,
        -0.02,
        crouchAmt,
        dt
      )

      this._animPayload.mode = isFast
        ? MACHINERY_ANIM_MODES.EXIT_PREPARE_FAST
        : MACHINERY_ANIM_MODES.EXIT_PREPARE_CAUTIOUS
      this._animPayload.progress = t
      this._animPayload.urgency = this.exitUrgency
      this._animPayload.crouch = crouchAmt
      this._animPayload.doorOpen = 0
      this._animPayload.latch = this._latchProgress
      this._animPayload.headScan = headScan
      this._animPayload.breathPhase = this._breathPhase

      if (this._phaseElapsed >= this._phaseDuration) {
        const openDur = isFast
          ? MACHINERY_TIMINGS.fastExitOpenDoorSec
          : MACHINERY_TIMINGS.cautiousExitOpenDoorSec
        this._enterPhase(MACHINERY_STATES.EXITING_OPEN_DOOR, openDur)
      }
      return this._setUpdateResult(true)
    }

    // 2. Push steel door outward while remaining crouched below 1.58m lintel
    if (this.state === MACHINERY_STATES.EXITING_OPEN_DOOR) {
      const openT = isFast ? easeOutCubic(t) : smoothstep01(t)
      const targetMaxOpen = isFast ? 0.98 : 0.86
      const crouchAmt = lerp(
        isFast ? 0.84 : 0.88,
        isFast ? 0.72 : 0.74,
        smoothstep01(t)
      )
      this._doorOpenProgress = lerp(0, targetMaxOpen, openT)
      this._latchProgress = lerp(isFast ? 1.0 : 0.78, 0.25, smoothstep01(t))
      this._doorCutawayOpacity = 1
      spot.setExternalDoorOpenProgress(this._doorOpenProgress)
      spot.setExternalLatchProgress(this._latchProgress)
      spot.setDoorCutawayOpacity(1)

      const preYaw = lerpAngle(
        this._exitStartYaw,
        this._facingOutwardYaw,
        smoothstep01(t) * (isFast ? 0.65 : 0.45)
      )
      const headScan = isFast
        ? 0
        : Math.sin(smoothstep01(t) * Math.PI * 1.15) * 0.36
      this._applyPlayerTransform(
        this._interiorPos.x,
        this._interiorPos.y,
        this._interiorPos.z,
        preYaw,
        this._facingOutwardYaw + headScan * 0.34,
        -0.04,
        crouchAmt,
        dt
      )

      this._animPayload.mode = isFast
        ? MACHINERY_ANIM_MODES.EXIT_OPEN_DOOR_FAST
        : MACHINERY_ANIM_MODES.EXIT_OPEN_DOOR_CAUTIOUS
      this._animPayload.progress = t
      this._animPayload.urgency = this.exitUrgency
      this._animPayload.crouch = crouchAmt
      this._animPayload.doorOpen = this._doorOpenProgress
      this._animPayload.latch = this._latchProgress
      this._animPayload.headScan = headScan
      this._animPayload.breathPhase = this._breathPhase

      if (this._phaseElapsed >= this._phaseDuration) {
        const extractDur = isFast
          ? MACHINERY_TIMINGS.fastExitExtractSec
          : MACHINERY_TIMINGS.cautiousExitExtractSec
        this._enterPhase(MACHINERY_STATES.EXITING_EXTRACT, extractDur)
      }
      return this._setUpdateResult(true)
    }

    // 3. Crouched step outward through doorway center onto corridor floor
    if (this.state === MACHINERY_STATES.EXITING_EXTRACT) {
      const moveT = isFast ? easeOutCubic(t) : easeInOutQuad(t)
      const dropT = smoothstep01(clamp((t - 0.14) / 0.68, 0, 1))
      const px = evalQuadBezier(
        this._interiorPos.x,
        this._bezierCtrlPos.x,
        this._approachPos.x,
        moveT
      )
      const py = lerp(this._interiorPos.y, 0, dropT)
      const pz = evalQuadBezier(
        this._interiorPos.z,
        this._bezierCtrlPos.z,
        this._approachPos.z,
        moveT
      )
      const yawAlpha = dt > 0 ? 1 - Math.exp(-(isFast ? 18 : 11) * dt) : 1
      const bodyYaw = lerpAngle(
        this._currentBodyYaw,
        this._facingOutwardYaw,
        yawAlpha
      )
      const crouchAmt = lerp(
        isFast ? 0.72 : 0.74,
        isFast ? 0.22 : 0.24,
        smoothstep01(t)
      )
      const headScan = isFast
        ? 0
        : Math.sin(t * Math.PI * 2) * 0.44 * (1 - 0.28 * t)

      this._doorOpenProgress = isFast
        ? lerp(0.98, 0.82, smoothstep01(t))
        : lerp(0.86, 0.74, smoothstep01(t))
      this._latchProgress = 0.25
      spot.setExternalDoorOpenProgress(this._doorOpenProgress)
      spot.setExternalLatchProgress(this._latchProgress)
      this._applyPlayerTransform(
        px,
        py,
        pz,
        bodyYaw,
        this._facingOutwardYaw + headScan * 0.4,
        -0.02,
        crouchAmt,
        dt
      )

      this._animPayload.mode = isFast
        ? MACHINERY_ANIM_MODES.EXIT_EXTRACT_FAST
        : MACHINERY_ANIM_MODES.EXIT_EXTRACT_CAUTIOUS
      this._animPayload.progress = t
      this._animPayload.urgency = this.exitUrgency
      this._animPayload.crouch = crouchAmt
      this._animPayload.doorOpen = this._doorOpenProgress
      this._animPayload.latch = this._latchProgress
      this._animPayload.headScan = headScan
      this._animPayload.breathPhase = this._breathPhase

      if (this._phaseElapsed >= this._phaseDuration) {
        const closeDur = isFast
          ? MACHINERY_TIMINGS.fastExitCloseStandSec
          : MACHINERY_TIMINGS.cautiousExitCloseStandSec
        this._enterPhase(MACHINERY_STATES.EXITING_CLOSE_STAND, closeDur)
      }
      return this._setUpdateResult(true)
    }

    // 4. Swing door closed behind player while smoothly standing upright in corridor
    if (this.state === MACHINERY_STATES.EXITING_CLOSE_STAND) {
      const standT = smoothstep01(t)
      const startOpen = isFast ? 0.82 : 0.74
      const crouchAmt = lerp(isFast ? 0.22 : 0.24, 0, standT)
      this._doorOpenProgress = lerp(startOpen, 0, standT)
      this._latchProgress = lerp(0.25, 0, smoothstep01(clamp((t - 0.4) / 0.6, 0, 1)))
      this._doorCutawayOpacity = 1
      spot.setExternalDoorOpenProgress(this._doorOpenProgress)
      spot.setExternalLatchProgress(this._latchProgress)
      spot.setDoorCutawayOpacity(1)
      this._applyPlayerTransform(
        this._approachPos.x,
        0,
        this._approachPos.z,
        this._facingOutwardYaw,
        this._facingOutwardYaw,
        0,
        crouchAmt,
        dt
      )

      this._animPayload.mode = isFast
        ? MACHINERY_ANIM_MODES.EXIT_CLOSE_STAND_FAST
        : MACHINERY_ANIM_MODES.EXIT_CLOSE_STAND_CAUTIOUS
      this._animPayload.progress = t
      this._animPayload.urgency = this.exitUrgency
      this._animPayload.crouch = crouchAmt
      this._animPayload.doorOpen = this._doorOpenProgress
      this._animPayload.latch = this._latchProgress
      this._animPayload.headScan = 0
      this._animPayload.breathPhase = this._breathPhase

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
