// Metal cupboard hiding spot interaction and threat denial controller.
import { HIDING_SPOT_TYPES } from '../mechanics/hidingConfig.js'
import { CAMERA_MODES } from './CameraRig.js'
import { ENEMY_STATES } from './EnemyAgent.js'

export const METAL_CUPBOARD_STATES = {
  IDLE: 'idle',
  ENTERING_OPEN_DOOR: 'entering_open_door',
  ENTERING_STEP_IN: 'entering_step_in',
  ENTERING_SETTLE_POSE: 'entering_settle_pose',
  ENTERING_CLOSE_DOOR: 'entering_close_door',
  CONCEALED: 'concealed',
  EXITING_OPEN_DOOR: 'exiting_open_door',
  EXITING_EMERGE: 'exiting_emerge',
  EXITING_STAND: 'exiting_stand',
}

export const METAL_CUPBOARD_EXIT_URGENCIES = {
  FAST: 'fast',
  CAUTIOUS: 'cautious',
}

export const METAL_CUPBOARD_ANIM_MODES = {
  NONE: 'none',
  ENTER_OPEN: 'enter_open',
  ENTER_STEP_IN: 'enter_step_in',
  ENTER_SETTLE: 'enter_settle',
  ENTER_CLOSE: 'enter_close',
  CONCEALED: 'concealed',
  EXIT_OPEN_FAST: 'exit_open_fast',
  EXIT_EMERGE_FAST: 'exit_emerge_fast',
  EXIT_STAND_FAST: 'exit_stand_fast',
  EXIT_OPEN_CAUTIOUS: 'exit_open_cautious',
  EXIT_EMERGE_CAUTIOUS: 'exit_emerge_cautious',
  EXIT_STAND_CAUTIOUS: 'exit_stand_cautious',
}

export const METAL_CUPBOARD_TIMINGS = {
  // Fast, urgent, panicked entry (~0.92s total)
  enterOpenDoorSec: 0.22,
  enterStepInSec: 0.28,
  enterSettlePoseSec: 0.2,
  enterCloseDoorSec: 0.22,
  // Urgent fast exit when enemy is close or forced (~0.54s total)
  fastExitOpenDoorSec: 0.15,
  fastExitEmergeSec: 0.23,
  fastExitStandSec: 0.16,
  // Cautious exit with look-around when corridor is clear (~1.16s total)
  cautiousExitOpenDoorSec: 0.34,
  cautiousExitEmergeSec: 0.5,
  cautiousExitStandSec: 0.32,
}

// Sideways crouched interior body yaw offset (radians) relative to outward corridor
// facing so the character's backpack, bent knees, and tucked arms align along the
// 1.04m interior width and clear both the rear liner (-0.22m) and closed door (+0.2475m).
export const METAL_CUPBOARD_CONCEALED_BODY_YAW_OFFSET = -1.52
export const METAL_CUPBOARD_TP_DOOR_CUTAWAY_OPACITY = 0.28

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

/**
 * Coordinates the full animated entry, crouched concealed idle, third-person
 * interior visibility, and enemy-proximity-aware exit for `metal_cupboard`
 * hiding spots exclusively.
 */
export class MetalCupboardHidingController {
  constructor(engine) {
    this.engine = engine
    this.isDisposed = false

    this.state = METAL_CUPBOARD_STATES.IDLE
    this.exitUrgency = METAL_CUPBOARD_EXIT_URGENCIES.CAUTIOUS
    this._spot = null
    this._phaseElapsed = 0
    this._phaseDuration = 0
    this._spottedEntering = false
    this._forcedExit = false
    this._lastExitMeta = null
    this._breathPhase = 0
    this._doorOpenProgress = 0
    this._doorCutawayOpacity = 1
    this._entrySoundEmitted = false
    this._approachDist = 0

    // Captured world transforms for smooth non-teleporting entry & exit
    this._startPos = { x: 0, y: 0, z: 0 }
    this._approachPos = { x: 0, y: 0, z: 0 }
    this._interiorPos = { x: 0, y: 0.08, z: 0 }
    this._startYaw = 0
    this._facingCupboardYaw = 0
    this._facingOutwardYaw = 0
    this._concealedBodyYaw = 0
    this._exitStartYaw = 0
    this._currentBodyYaw = 0

    // Pre-allocated animator payload (zero per-frame heap allocations)
    this._animPayload = {
      mode: METAL_CUPBOARD_ANIM_MODES.NONE,
      progress: 0,
      urgency: METAL_CUPBOARD_EXIT_URGENCIES.CAUTIOUS,
      crouch: 0,
      doorOpen: 0,
      headScan: 0,
      breathPhase: 0,
      approachMove: 0,
      concealedYawOffset: METAL_CUPBOARD_CONCEALED_BODY_YAW_OFFSET,
    }
    this._updateResult = { state: METAL_CUPBOARD_STATES.IDLE, active: false }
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

  getDoorCutawayOpacity() {
    return this._doorCutawayOpacity
  }

  isActive() {
    return this.state !== METAL_CUPBOARD_STATES.IDLE
  }

  isEntering() {
    return (
      this.state === METAL_CUPBOARD_STATES.ENTERING_OPEN_DOOR ||
      this.state === METAL_CUPBOARD_STATES.ENTERING_STEP_IN ||
      this.state === METAL_CUPBOARD_STATES.ENTERING_SETTLE_POSE ||
      this.state === METAL_CUPBOARD_STATES.ENTERING_CLOSE_DOOR
    )
  }

  isConcealed() {
    return this.state === METAL_CUPBOARD_STATES.CONCEALED
  }

  isExiting() {
    return (
      this.state === METAL_CUPBOARD_STATES.EXITING_OPEN_DOOR ||
      this.state === METAL_CUPBOARD_STATES.EXITING_EMERGE ||
      this.state === METAL_CUPBOARD_STATES.EXITING_STAND
    )
  }

  isTransitioning() {
    return this.isEntering() || this.isExiting()
  }

  isBlockingMovement() {
    return this.isActive()
  }

  /**
   * Evaluates enemy proximity & alert state using existing EnemyManager agents
   * and their archetype configs to decide between a fast urgent exit and a
   * slower cautious look-around exit.
   */
  evaluateExitUrgency(spot = this._spot, { forced = false } = {}) {
    if (forced) {
      return {
        urgency: METAL_CUPBOARD_EXIT_URGENCIES.FAST,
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
        urgency: METAL_CUPBOARD_EXIT_URGENCIES.CAUTIOUS,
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
        urgency: METAL_CUPBOARD_EXIT_URGENCIES.FAST,
        nearestEnemyDistance: nearestDist,
        threateningEnemyId,
        threatThreshold: matchedThreshold,
        reason: 'enemy_close',
      }
    }

    return {
      urgency: METAL_CUPBOARD_EXIT_URGENCIES.CAUTIOUS,
      nearestEnemyDistance: nearestDist,
      threateningEnemyId: null,
      threatThreshold: 0,
      reason: 'area_clear',
    }
  }

  /**
   * Begins the fast panicked animated entry into a `metal_cupboard`.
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
    if (!spot || spot.type !== HIDING_SPOT_TYPES.METAL_CUPBOARD || spot.isDisposed) {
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
    this._doorCutawayOpacity = 1

    this._startPos.x = playerPos.x
    this._startPos.y = playerPos.y || 0
    this._startPos.z = playerPos.z

    this._approachPos.x = spot.entryAnchor.x
    this._approachPos.y = 0
    this._approachPos.z = spot.entryAnchor.z
    this._approachDist = Math.hypot(
      this._approachPos.x - this._startPos.x,
      this._approachPos.z - this._startPos.z
    )

    this._interiorPos.x = spot.interiorAnchor.x
    this._interiorPos.y = Number.isFinite(spot.interiorAnchor.y)
      ? spot.interiorAnchor.y
      : spot.config?.cameraPose?.playerOffsetY ?? 0.08
    this._interiorPos.z = spot.interiorAnchor.z

    const rigYaw = this.engine.cameraRig?.getLookDirection?.()?.yaw
    this._startYaw = normalizeAngle(
      Number.isFinite(this.engine._playerGroup?.rotation?.y)
        ? this.engine._playerGroup.rotation.y
        : Number.isFinite(rigYaw)
          ? rigYaw
          : spot.wallYaw
    )
    this._facingCupboardYaw = normalizeAngle(spot.wallYaw)
    this._facingOutwardYaw = normalizeAngle(spot.wallYaw + Math.PI)
    this._concealedBodyYaw = normalizeAngle(
      this._facingOutwardYaw + METAL_CUPBOARD_CONCEALED_BODY_YAW_OFFSET
    )
    this._currentBodyYaw = this._startYaw

    // Suppress the locker collider so the character steps smoothly inside without snagging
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

    // Scale initial approach + handle-grab duration gently when triggered from a step away
    // so the character takes brisk urgent steps rather than sliding across the floor.
    const approachExtraSec = clamp((this._approachDist - 0.25) / 5.5, 0, 0.18)
    this._enterPhase(
      METAL_CUPBOARD_STATES.ENTERING_OPEN_DOOR,
      METAL_CUPBOARD_TIMINGS.enterOpenDoorSec + approachExtraSec
    )

    // Engage smooth front-corridor third-person vantage while preserving natural FP rotation
    const camPose = spot.getCameraPose()
    if (this.engine.cameraRig && camPose) {
      this.engine.cameraRig.setHidingState({
        ...camPose,
        transitionOnly: true,
      })
    }

    // Play cupboard door latch/open cue immediately
    this.engine.audioEngine?.onHidingInteraction?.(
      'enter',
      HIDING_SPOT_TYPES.METAL_CUPBOARD,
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

  /**
   * Begins the context-sensitive animated exit from a concealed `metal_cupboard`.
   * Rejects premature exit requests while entry is still in progress.
   */
  startExit({ forced = false } = {}) {
    if (this.isDisposed || !this.engine) {
      return { handled: false, action: null, reason: 'disposed' }
    }
    if (!this._spot) {
      return { handled: false, action: null, reason: 'not_in_cupboard' }
    }
    if (this.isEntering()) {
      // If a forced interruption occurs while entering, cancel cleanly instead of breaking state
      if (forced) {
        this.cancel({ immediate: true, reason: 'forced_during_entry' })
        return {
          handled: true,
          action: 'cancel',
          interactableKind: 'hiding_spot',
          spotType: HIDING_SPOT_TYPES.METAL_CUPBOARD,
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

    // End stealth concealment right as the player pushes the door open to emerge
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

    // Keep collider suppressed until the character finishes stepping out to entryAnchor
    spot.setCollidersSuppressed(true)
    this.engine._syncHidingSpotColliders?.()

    // Restore opaque door as it physically swings open during exit
    this._doorCutawayOpacity = 1
    spot.setDoorCutawayOpacity(1)

    const camPose = spot.getCameraPose()
    if (this.engine.cameraRig && camPose) {
      this.engine.cameraRig.setHidingState({
        ...camPose,
        transitionOnly: true,
      })
    }

    const openDur =
      this.exitUrgency === METAL_CUPBOARD_EXIT_URGENCIES.FAST
        ? METAL_CUPBOARD_TIMINGS.fastExitOpenDoorSec
        : METAL_CUPBOARD_TIMINGS.cautiousExitOpenDoorSec
    this._enterPhase(METAL_CUPBOARD_STATES.EXITING_OPEN_DOOR, openDur)

    if (exitRes?.soundRange > 0) {
      this.engine.emitSound?.(
        spot.entryAnchor,
        this.exitUrgency === METAL_CUPBOARD_EXIT_URGENCIES.CAUTIOUS
          ? exitRes.soundRange * 0.72
          : exitRes.soundRange,
        this._forcedExit ? 0.9 : 0.6
      )
    }
    this.engine.audioEngine?.onHidingInteraction?.(
      this._forcedExit ? 'eject' : 'exit',
      HIDING_SPOT_TYPES.METAL_CUPBOARD,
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
   * Immediately cancels any active entry/concealed/exit sequence (used on reset,
   * death, level transition, maze switch, or dispose) so the player can never be stuck.
   */
  cancel({ immediate = true, reason = 'cancel', placeAtEntry = false } = {}) {
    void immediate
    void reason
    const spot = this._spot
    const wasActive = this.isActive()

    if (
      this.engine?.hidingSpotManager?.isPlayerHiding?.() &&
      this.engine.hidingSpotManager.getActiveSpot()?.type ===
        HIDING_SPOT_TYPES.METAL_CUPBOARD
    ) {
      this.engine.hidingSpotManager.exitActiveSpot({ forced: true })
    }

    if (spot) {
      // Snap door cleanly closed and clear any exitActiveSpot door pulse before releasing override
      spot.setDoorCutawayOpacity(1)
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

    this.state = METAL_CUPBOARD_STATES.IDLE
    this.exitUrgency = METAL_CUPBOARD_EXIT_URGENCIES.CAUTIOUS
    this._spot = null
    this._phaseElapsed = 0
    this._phaseDuration = 0
    this._spottedEntering = false
    this._forcedExit = false
    this._lastExitMeta = null
    this._doorOpenProgress = 0
    this._doorCutawayOpacity = 1
    this._entrySoundEmitted = false
    this._approachDist = 0
    this._resetAnimPayload()

    if (wasActive && this.engine) {
      if (this.engine._motionSample) {
        this.engine._motionSample.metalCupboard = null
      }
      this.engine._playerAnimator?.clearMetalCupboardState?.()
      if (
        this.engine.cameraRig?.getHidingState?.()?.spotType ===
        HIDING_SPOT_TYPES.METAL_CUPBOARD
      ) {
        this.engine.cameraRig.clearHidingState()
      }
      this.engine._syncHidingSpotColliders?.()
      this.engine.syncPlayerVisibility?.()
      this.engine._notifyStealthChange?.(true)
    }
    return wasActive
  }

  /**
   * Handles incoming player damage cleanly so the player is never trapped inside
   * a cupboard entry lock, a compromised locker, or a slow cautious exit.
   */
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
      this.exitUrgency === METAL_CUPBOARD_EXIT_URGENCIES.CAUTIOUS
    ) {
      const prevRatio = clamp(
        this._phaseElapsed / Math.max(0.01, this._phaseDuration),
        0,
        1
      )
      this.exitUrgency = METAL_CUPBOARD_EXIT_URGENCIES.FAST
      const fastDur =
        this.state === METAL_CUPBOARD_STATES.EXITING_OPEN_DOOR
          ? METAL_CUPBOARD_TIMINGS.fastExitOpenDoorSec
          : this.state === METAL_CUPBOARD_STATES.EXITING_EMERGE
            ? METAL_CUPBOARD_TIMINGS.fastExitEmergeSec
            : METAL_CUPBOARD_TIMINGS.fastExitStandSec
      this._phaseDuration = fastDur
      this._phaseElapsed = prevRatio * fastDur
      return true
    }
    return false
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
    this._animPayload.mode = METAL_CUPBOARD_ANIM_MODES.NONE
    this._animPayload.progress = 0
    this._animPayload.urgency = METAL_CUPBOARD_EXIT_URGENCIES.CAUTIOUS
    this._animPayload.crouch = 0
    this._animPayload.doorOpen = 0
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

  _applyPlayerTransform(x, y, z, bodyYaw, fpCameraYaw = null, dt = 0) {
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
      if (fpCameraYaw !== null && !this._isThirdPerson()) {
        const curPitch = engine.cameraRig.getLookDirection()?.pitch || 0
        const pitchDecay = dt > 0 ? Math.exp(-8 * dt) : 0.88
        engine.cameraRig.setLookDirection(fpCameraYaw, curPitch * pitchDecay)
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

    // Final check in case an enemy caught sight of the player right before the door shut
    if (!this._spottedEntering && engine._wasPlayerSpottedEnteringHiding?.()) {
      this._spottedEntering = true
    }

    const enterRes = engine.hidingSpotManager?.enterSpot?.(spot.id, {
      spottedEntering: this._spottedEntering,
    })
    if (!enterRes?.handled) {
      // Fallback: abort cleanly if spot became invalid
      this.cancel({ immediate: true, reason: 'commit_failed', placeAtEntry: true })
      return
    }

    // Occupancy now manages collider disablement cleanly
    spot.setCollidersSuppressed(false)
    engine._syncHidingSpotColliders?.()

    this.state = METAL_CUPBOARD_STATES.CONCEALED
    this._phaseElapsed = 0
    this._phaseDuration = 0
    this._doorOpenProgress = 0
    spot.setExternalDoorOpenProgress(0)

    this._applyPlayerTransform(
      this._interiorPos.x,
      this._interiorPos.y,
      this._interiorPos.z,
      this._concealedBodyYaw,
      null
    )

    if (engine.cameraRig) {
      engine.cameraRig.setHidingState({
        ...spot.getCameraPose(),
        centerYaw: this._facingOutwardYaw,
      })
      engine.cameraRig.setLookDirection(this._facingOutwardYaw, 0)
    }

    if (!this._entrySoundEmitted && enterRes.soundRange > 0) {
      this._entrySoundEmitted = true
      engine.emitSound?.(this._interiorPos, enterRes.soundRange, 0.55)
    }

    const isThirdPerson = this._isThirdPerson()
    this._doorCutawayOpacity = isThirdPerson
      ? METAL_CUPBOARD_TP_DOOR_CUTAWAY_OPACITY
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
      spot.setExternalDoorOpenProgress(0)
      spot.setExternalDoorOpenProgress(null)
      spot.setCollidersSuppressed(false)
    }

    this._applyPlayerTransform(
      this._approachPos.x,
      0,
      this._approachPos.z,
      this._facingOutwardYaw,
      null
    )

    this.state = METAL_CUPBOARD_STATES.IDLE
    this._spot = null
    this._phaseElapsed = 0
    this._phaseDuration = 0
    this._doorOpenProgress = 0
    this._doorCutawayOpacity = 1
    this._forcedExit = false
    this._lastExitMeta = null
    this._resetAnimPayload()

    if (engine) {
      if (engine._motionSample) {
        engine._motionSample.metalCupboard = null
      }
      engine._playerAnimator?.clearMetalCupboardState?.()
      engine._syncHidingSpotColliders?.()
      if (engine.cameraRig) {
        engine.cameraRig.clearHidingState()
        engine.cameraRig.setPlayerPosition(
          this._approachPos.x,
          0,
          this._approachPos.z
        )
        engine.cameraRig.setLookDirection(this._facingOutwardYaw, 0)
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

    // If game ended or level transitioned externally, abort immediately
    if (
      engine.isGameOver ||
      engine.hasWon ||
      engine.isLevelTransitionActive?.()
    ) {
      this.cancel({ immediate: true, reason: 'external_interruption' })
      return this._setUpdateResult(false)
    }

    // Track if an enemy spots the player scrambling into the cupboard mid-entry
    if (this.isEntering() && !this._spottedEntering) {
      if (engine._wasPlayerSpottedEnteringHiding?.()) {
        this._spottedEntering = true
      }
    }

    const isThirdPerson = this._isThirdPerson()
    this._breathPhase = (this._breathPhase + dt * 3.1) % (Math.PI * 2)

    // --- CONCEALED IDLE INSIDE CUPBOARD ---
    if (this.state === METAL_CUPBOARD_STATES.CONCEALED) {
      // Verify spot is still occupied (e.g. if something exited externally)
      if (!spot.isOccupied) {
        this.cancel({ immediate: true, reason: 'external_exit' })
        return this._setUpdateResult(false)
      }

      this._doorOpenProgress = 0
      spot.setExternalDoorOpenProgress(0)

      // Smoothly maintain third-person interior visibility via front door cutaway,
      // and immediately restore solid opaque door in first-person.
      const targetCutaway = isThirdPerson
        ? METAL_CUPBOARD_TP_DOOR_CUTAWAY_OPACITY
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
        dt
      )

      this._animPayload.mode = METAL_CUPBOARD_ANIM_MODES.CONCEALED
      this._animPayload.progress = 1
      this._animPayload.urgency = METAL_CUPBOARD_EXIT_URGENCIES.FAST
      this._animPayload.crouch = 1
      this._animPayload.doorOpen = 0
      this._animPayload.headScan = 0
      this._animPayload.breathPhase = this._breathPhase

      return this._setUpdateResult(true)
    }

    // Dynamic mid-exit urgency upgrade: if a cautious exit starts and an enemy
    // closes in, immediately escalate to fast urgent exit so the player is never trapped.
    if (
      (this.state === METAL_CUPBOARD_STATES.EXITING_OPEN_DOOR ||
        this.state === METAL_CUPBOARD_STATES.EXITING_EMERGE) &&
      this.exitUrgency === METAL_CUPBOARD_EXIT_URGENCIES.CAUTIOUS
    ) {
      const recheck = this.evaluateExitUrgency(spot, { forced: false })
      if (recheck.urgency === METAL_CUPBOARD_EXIT_URGENCIES.FAST) {
        const prevRatio = clamp(
          this._phaseElapsed / Math.max(0.01, this._phaseDuration),
          0,
          1
        )
        this.exitUrgency = METAL_CUPBOARD_EXIT_URGENCIES.FAST
        const fastDur =
          this.state === METAL_CUPBOARD_STATES.EXITING_OPEN_DOOR
            ? METAL_CUPBOARD_TIMINGS.fastExitOpenDoorSec
            : METAL_CUPBOARD_TIMINGS.fastExitEmergeSec
        this._phaseDuration = fastDur
        this._phaseElapsed = prevRatio * fastDur
      }
    }

    // Advance phase timer (allow clean single-step phase handoff without dropping remainder)
    this._phaseElapsed += dt
    let t = clamp(this._phaseElapsed / Math.max(0.01, this._phaseDuration), 0, 1)

    // --- ENTRY SEQUENCE ---
    if (this.state === METAL_CUPBOARD_STATES.ENTERING_OPEN_DOOR) {
      const hasApproachSteps = this._approachDist > 0.28
      const posT = easeOutCubic(
        hasApproachSteps ? clamp(t / 0.72, 0, 1) : t
      )
      // Synchronize door opening with physical right-hand arrival at the handle
      const doorStartT = hasApproachSteps ? 0.36 : 0.24
      const doorT = smoothstep01(clamp((t - doorStartT) / (1 - doorStartT), 0, 1))
      const px = lerp(this._startPos.x, this._approachPos.x, posT)
      const py = lerp(this._startPos.y, 0, posT)
      const pz = lerp(this._startPos.z, this._approachPos.z, posT)
      const yaw = lerpAngle(this._startYaw, this._facingCupboardYaw, posT)

      this._doorOpenProgress = lerp(0, 0.96, doorT)
      this._doorCutawayOpacity = 1
      spot.setExternalDoorOpenProgress(this._doorOpenProgress)
      spot.setDoorCutawayOpacity(1)
      this._applyPlayerTransform(px, py, pz, yaw, yaw, dt)

      this._animPayload.mode = METAL_CUPBOARD_ANIM_MODES.ENTER_OPEN
      this._animPayload.progress = t
      this._animPayload.urgency = METAL_CUPBOARD_EXIT_URGENCIES.FAST
      this._animPayload.crouch = 0.08 * t
      this._animPayload.doorOpen = this._doorOpenProgress
      this._animPayload.headScan = 0
      this._animPayload.breathPhase = this._breathPhase
      this._animPayload.approachMove = hasApproachSteps
        ? clamp(this._approachDist / 1.4, 0.35, 1) * (1 - posT * 0.75)
        : 0

      if (this._phaseElapsed >= this._phaseDuration) {
        this._enterPhase(
          METAL_CUPBOARD_STATES.ENTERING_STEP_IN,
          METAL_CUPBOARD_TIMINGS.enterStepInSec
        )
      }
      return this._setUpdateResult(true)
    }

    if (this.state === METAL_CUPBOARD_STATES.ENTERING_STEP_IN) {
      const moveT = easeInOutQuad(t)
      // Rapid step onto the 0.08m plinth while pivoting torso into diagonal interior alignment
      const turnT = smoothstep01(clamp((t - 0.12) / 0.88, 0, 1))
      const liftT = smoothstep01(clamp((t - 0.22) / 0.62, 0, 1))
      const px = lerp(this._approachPos.x, this._interiorPos.x, moveT)
      const py = lerp(0, this._interiorPos.y, liftT)
      const pz = lerp(this._approachPos.z, this._interiorPos.z, moveT)
      const bodyYaw = lerpAngle(
        this._facingCupboardYaw,
        this._concealedBodyYaw,
        turnT
      )
      const fpYaw = lerpAngle(
        this._facingCupboardYaw,
        this._facingOutwardYaw,
        turnT
      )

      this._doorOpenProgress = 0.96
      this._doorCutawayOpacity = 1
      spot.setExternalDoorOpenProgress(this._doorOpenProgress)
      spot.setDoorCutawayOpacity(1)
      this._applyPlayerTransform(px, py, pz, bodyYaw, fpYaw, dt)

      this._animPayload.mode = METAL_CUPBOARD_ANIM_MODES.ENTER_STEP_IN
      this._animPayload.progress = t
      this._animPayload.urgency = METAL_CUPBOARD_EXIT_URGENCIES.FAST
      this._animPayload.crouch = lerp(0.08, 0.45, smoothstep01(t))
      this._animPayload.doorOpen = this._doorOpenProgress
      this._animPayload.headScan = 0
      this._animPayload.breathPhase = this._breathPhase

      if (this._phaseElapsed >= this._phaseDuration) {
        this._enterPhase(
          METAL_CUPBOARD_STATES.ENTERING_SETTLE_POSE,
          METAL_CUPBOARD_TIMINGS.enterSettlePoseSec
        )
      }
      return this._setUpdateResult(true)
    }

    if (this.state === METAL_CUPBOARD_STATES.ENTERING_SETTLE_POSE) {
      const settleT = easeOutCubic(t)
      // Hold inside interior anchor while knees bend, torso drops below coat rail,
      // and door-side left hand prepares to yank the door shut.
      this._doorOpenProgress = lerp(0.96, 0.88, smoothstep01(clamp((t - 0.5) / 0.5, 0, 1)))
      this._doorCutawayOpacity = 1
      spot.setExternalDoorOpenProgress(this._doorOpenProgress)
      spot.setDoorCutawayOpacity(1)
      this._applyPlayerTransform(
        this._interiorPos.x,
        this._interiorPos.y,
        this._interiorPos.z,
        this._concealedBodyYaw,
        this._facingOutwardYaw,
        dt
      )

      this._animPayload.mode = METAL_CUPBOARD_ANIM_MODES.ENTER_SETTLE
      this._animPayload.progress = t
      this._animPayload.urgency = METAL_CUPBOARD_EXIT_URGENCIES.FAST
      this._animPayload.crouch = lerp(0.45, 1.0, settleT)
      this._animPayload.doorOpen = this._doorOpenProgress
      this._animPayload.headScan = 0
      this._animPayload.breathPhase = this._breathPhase

      if (this._phaseElapsed >= this._phaseDuration) {
        this._enterPhase(
          METAL_CUPBOARD_STATES.ENTERING_CLOSE_DOOR,
          METAL_CUPBOARD_TIMINGS.enterCloseDoorSec
        )
      }
      return this._setUpdateResult(true)
    }

    if (this.state === METAL_CUPBOARD_STATES.ENTERING_CLOSE_DOOR) {
      const closeT = easeOutCubic(t)
      this._doorOpenProgress = lerp(0.88, 0, closeT)

      // Smoothly transition door leaf to cutaway opacity in third-person as it latches
      // so the crouched player inside stays continuously visible without popping.
      if (isThirdPerson && t > 0.45) {
        const fadeT = smoothstep01((t - 0.45) / 0.55)
        this._doorCutawayOpacity = lerp(
          1,
          METAL_CUPBOARD_TP_DOOR_CUTAWAY_OPACITY,
          fadeT
        )
      } else {
        this._doorCutawayOpacity = 1
      }

      spot.setExternalDoorOpenProgress(this._doorOpenProgress)
      spot.setDoorCutawayOpacity(this._doorCutawayOpacity)
      this._applyPlayerTransform(
        this._interiorPos.x,
        this._interiorPos.y,
        this._interiorPos.z,
        this._concealedBodyYaw,
        this._facingOutwardYaw,
        dt
      )

      this._animPayload.mode = METAL_CUPBOARD_ANIM_MODES.ENTER_CLOSE
      this._animPayload.progress = t
      this._animPayload.urgency = METAL_CUPBOARD_EXIT_URGENCIES.FAST
      this._animPayload.crouch = 1.0
      this._animPayload.doorOpen = this._doorOpenProgress
      this._animPayload.headScan = 0
      this._animPayload.breathPhase = this._breathPhase

      if (this._phaseElapsed >= this._phaseDuration) {
        this._commitConcealedState()
      }
      return this._setUpdateResult(true)
    }

    // --- EXIT SEQUENCE (FAST vs CAUTIOUS) ---
    const isFast = this.exitUrgency === METAL_CUPBOARD_EXIT_URGENCIES.FAST

    if (this.state === METAL_CUPBOARD_STATES.EXITING_OPEN_DOOR) {
      const doorT = isFast ? easeOutCubic(t) : smoothstep01(t)
      const targetMaxOpen = isFast ? 0.98 : 0.84
      this._doorOpenProgress = lerp(0, targetMaxOpen, doorT)
      this._doorCutawayOpacity = 1
      spot.setExternalDoorOpenProgress(this._doorOpenProgress)
      spot.setDoorCutawayOpacity(1)

      // Begin uncoiling body toward outward doorway direction
      const preYaw = lerpAngle(
        this._exitStartYaw,
        this._facingOutwardYaw,
        smoothstep01(t) * (isFast ? 0.65 : 0.4)
      )
      const headScan = isFast
        ? 0
        : Math.sin(smoothstep01(t) * Math.PI * 1.1) * 0.34
      this._applyPlayerTransform(
        this._interiorPos.x,
        this._interiorPos.y,
        this._interiorPos.z,
        preYaw,
        this._facingOutwardYaw + headScan * 0.35,
        dt
      )

      this._animPayload.mode = isFast
        ? METAL_CUPBOARD_ANIM_MODES.EXIT_OPEN_FAST
        : METAL_CUPBOARD_ANIM_MODES.EXIT_OPEN_CAUTIOUS
      this._animPayload.progress = t
      this._animPayload.urgency = this.exitUrgency
      this._animPayload.crouch = lerp(1.0, isFast ? 0.55 : 0.78, smoothstep01(t))
      this._animPayload.doorOpen = this._doorOpenProgress
      this._animPayload.headScan = headScan
      this._animPayload.breathPhase = this._breathPhase

      if (this._phaseElapsed >= this._phaseDuration) {
        const emergeDur = isFast
          ? METAL_CUPBOARD_TIMINGS.fastExitEmergeSec
          : METAL_CUPBOARD_TIMINGS.cautiousExitEmergeSec
        this._enterPhase(METAL_CUPBOARD_STATES.EXITING_EMERGE, emergeDur)
      }
      return this._setUpdateResult(true)
    }

    if (this.state === METAL_CUPBOARD_STATES.EXITING_EMERGE) {
      const moveT = isFast ? easeOutCubic(t) : easeInOutQuad(t)
      const dropT = smoothstep01(clamp((t - 0.15) / 0.65, 0, 1))
      const px = lerp(this._interiorPos.x, this._approachPos.x, moveT)
      const py = lerp(this._interiorPos.y, 0, dropT)
      const pz = lerp(this._interiorPos.z, this._approachPos.z, moveT)
      const yawAlpha = dt > 0 ? 1 - Math.exp(-(isFast ? 18 : 10) * dt) : 1
      const bodyYaw = lerpAngle(
        this._currentBodyYaw,
        this._facingOutwardYaw,
        yawAlpha
      )

      // Cautious exit performs a clear left-then-right corridor check while emerging
      const headScan = isFast
        ? 0
        : Math.sin(t * Math.PI * 2) * 0.46 * (1 - 0.25 * t)

      this._doorOpenProgress = isFast
        ? lerp(0.98, 0.82, smoothstep01(t))
        : lerp(0.84, 0.72, smoothstep01(t))
      this._doorCutawayOpacity = 1
      spot.setExternalDoorOpenProgress(this._doorOpenProgress)
      spot.setDoorCutawayOpacity(1)
      this._applyPlayerTransform(
        px,
        py,
        pz,
        bodyYaw,
        this._facingOutwardYaw + headScan * 0.42,
        dt
      )

      this._animPayload.mode = isFast
        ? METAL_CUPBOARD_ANIM_MODES.EXIT_EMERGE_FAST
        : METAL_CUPBOARD_ANIM_MODES.EXIT_EMERGE_CAUTIOUS
      this._animPayload.progress = t
      this._animPayload.urgency = this.exitUrgency
      this._animPayload.crouch = lerp(isFast ? 0.55 : 0.78, 0.12, smoothstep01(t))
      this._animPayload.doorOpen = this._doorOpenProgress
      this._animPayload.headScan = headScan
      this._animPayload.breathPhase = this._breathPhase

      if (this._phaseElapsed >= this._phaseDuration) {
        const standDur = isFast
          ? METAL_CUPBOARD_TIMINGS.fastExitStandSec
          : METAL_CUPBOARD_TIMINGS.cautiousExitStandSec
        this._enterPhase(METAL_CUPBOARD_STATES.EXITING_STAND, standDur)
      }
      return this._setUpdateResult(true)
    }

    if (this.state === METAL_CUPBOARD_STATES.EXITING_STAND) {
      const standT = smoothstep01(t)
      const startOpen = isFast ? 0.82 : 0.72
      this._doorOpenProgress = lerp(startOpen, 0, standT)
      this._doorCutawayOpacity = 1
      spot.setExternalDoorOpenProgress(this._doorOpenProgress)
      spot.setDoorCutawayOpacity(1)
      this._applyPlayerTransform(
        this._approachPos.x,
        0,
        this._approachPos.z,
        this._facingOutwardYaw,
        this._facingOutwardYaw,
        dt
      )

      this._animPayload.mode = isFast
        ? METAL_CUPBOARD_ANIM_MODES.EXIT_STAND_FAST
        : METAL_CUPBOARD_ANIM_MODES.EXIT_STAND_CAUTIOUS
      this._animPayload.progress = t
      this._animPayload.urgency = this.exitUrgency
      this._animPayload.crouch = lerp(0.12, 0, standT)
      this._animPayload.doorOpen = this._doorOpenProgress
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
