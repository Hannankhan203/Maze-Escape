// Pipe crawlspace hiding spot interaction and threat denial controller.
import { HIDING_SPOT_TYPES } from '../mechanics/hidingConfig.js'
import { hasLineOfSightInMaze } from '../world/gridCollision.js'
import { CAMERA_MODES } from './CameraRig.js'

export const PIPE_CRAWLSPACE_STATES = {
  IDLE: 'idle',
  ENTERING_APPROACH: 'entering_approach',
  ENTERING_CROUCH: 'entering_crouch',
  ENTERING_REACH: 'entering_reach',
  ENTERING_SWEEP_CURTAIN: 'entering_sweep_curtain',
  ENTERING_CRAWL: 'entering_crawl',
  ENTERING_SETTLE: 'entering_settle',
  CONCEALED: 'concealed',
  EXITING_PREPARE: 'exiting_prepare',
  EXITING_SWEEP_CURTAIN: 'exiting_sweep_curtain',
  EXITING_CRAWL_OUT: 'exiting_crawl_out',
  EXITING_RELEASE_CURTAIN: 'exiting_release_curtain',
  EXITING_STAND: 'exiting_stand',
}

export const PIPE_CRAWLSPACE_ANIM_MODES = {
  NONE: 'none',
  ENTER_APPROACH: 'enter_approach',
  ENTER_CROUCH: 'enter_crouch',
  ENTER_REACH: 'enter_reach',
  ENTER_SWEEP_CURTAIN: 'enter_sweep_curtain',
  ENTER_CRAWL: 'enter_crawl',
  ENTER_SETTLE: 'enter_settle',
  CONCEALED: 'concealed',
  EXIT_PREPARE_FAST: 'exit_prepare_fast',
  EXIT_SWEEP_CURTAIN_FAST: 'exit_sweep_curtain_fast',
  EXIT_CRAWL_OUT_FAST: 'exit_crawl_out_fast',
  EXIT_RELEASE_CURTAIN_FAST: 'exit_release_curtain_fast',
  EXIT_STAND_FAST: 'exit_stand_fast',
  EXIT_PREPARE_CAUTIOUS: 'exit_prepare_cautious',
  EXIT_SWEEP_CURTAIN_CAUTIOUS: 'exit_sweep_curtain_cautious',
  EXIT_CRAWL_OUT_CAUTIOUS: 'exit_crawl_out_cautious',
  EXIT_RELEASE_CURTAIN_CAUTIOUS: 'exit_release_curtain_cautious',
  EXIT_STAND_CAUTIOUS: 'exit_stand_cautious',
}

export const PIPE_CRAWLSPACE_EXIT_URGENCIES = {
  CAUTIOUS: 'cautious',
  FAST: 'fast',
}

export const PIPE_CRAWLSPACE_TIMINGS = {
  enterApproachSec: 0.14,
  enterCrouchSec: 0.18,
  enterReachSec: 0.14,
  enterSweepCurtainSec: 0.18,
  enterCrawlSec: 0.36,
  enterSettleSec: 0.24,
  cautiousExitPrepareSec: 0.2,
  cautiousExitSweepSec: 0.18,
  cautiousExitCrawlOutSec: 0.34,
  cautiousExitReleaseSec: 0.16,
  cautiousExitStandSec: 0.2,
  fastExitPrepareSec: 0.06,
  fastExitSweepSec: 0.11,
  fastExitCrawlOutSec: 0.22,
  fastExitReleaseSec: 0.1,
  fastExitStandSec: 0.12,
  enemyThreatRadius: 6.4,
  enemyChaseThreatRadius: 8.5,
  enemySightThreatRadius: 7.8,
}

export const PIPE_CRAWLSPACE_CONCEALED_BODY_YAW_OFFSET = 0.28
export const PIPE_CRAWLSPACE_TP_CURTAIN_CUTAWAY_OPACITY = 0.28

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v))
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
  return 1 - Math.pow(1 - c, 3)
}

function easeInOutQuad(t) {
  const c = clamp(t, 0, 1)
  return c < 0.5 ? 2 * c * c : 1 - Math.pow(-2 * c + 2, 2) / 2
}

function normalizeAngle(rad) {
  let a = Number(rad) || 0
  while (a > Math.PI) a -= Math.PI * 2
  while (a < -Math.PI) a += Math.PI * 2
  return a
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

/**
 * Coordinates physical crouching entry, hand-synchronized industrial curtain sweep
 * and damped pendulum return, under-pipe crawl kinematics, compact concealed posture,
 * and context-sensitive exit for `pipe_crawlspace` hiding spots.
 */
export class PipeCrawlspaceHidingController {
  constructor(engine) {
    this.engine = engine
    this.isDisposed = false
    this.state = PIPE_CRAWLSPACE_STATES.IDLE
    this.exitUrgency = PIPE_CRAWLSPACE_EXIT_URGENCIES.CAUTIOUS

    this._spot = null
    this._phaseElapsed = 0
    this._phaseDuration = 0
    this._spottedEntering = false
    this._forcedExit = false
    this._lastExitMeta = null
    this._breathPhase = 0
    this._crawlPhase = 0
    this._entrySoundEmitted = false
    this._curtainCutawayOpacity = 1

    // Zero-allocation damped spring curtain dynamics
    this._curtainRight = 0
    this._curtainRightVel = 0
    this._curtainLeft = 0
    this._curtainLeftVel = 0
    this._curtainForward = 0
    this._curtainForwardVel = 0
    this._curtainPendulum = 0
    this._curtainPendulumVel = 0

    // Anchors resolved in world space per interaction
    this._startPos = { x: 0, y: 0, z: 0 }
    this._approachPos = { x: 0, y: 0, z: 0 }
    this._thresholdPos = { x: 0, y: 0, z: 0 }
    this._interiorPos = { x: 0, y: 0, z: 0 }
    this._exitPos = { x: 0, y: 0, z: 0 }
    this._curtainCenterPos = { x: 0, y: 0, z: 0 }

    this._startYaw = 0
    this._startLookYaw = 0
    this._startPitch = 0
    this._facingCrawlYaw = 0
    this._facingOutwardYaw = 0
    this._concealedBodyYaw = 0
    this._currentBodyYaw = 0
    this._exitStartYaw = 0
    this._approachDist = 0

    this._animPayload = {
      mode: PIPE_CRAWLSPACE_ANIM_MODES.NONE,
      progress: 0,
      urgency: PIPE_CRAWLSPACE_EXIT_URGENCIES.CAUTIOUS,
      crouch: 0,
      reach: 0,
      sweep: 0,
      crawlPhase: 0,
      crawlDrive: 0,
      headScan: 0,
      breathPhase: 0,
      approachMove: 0,
      concealedYawOffset: PIPE_CRAWLSPACE_CONCEALED_BODY_YAW_OFFSET,
    }

    this._updateResult = {
      state: this.state,
      active: false,
    }
  }

  getState() {
    return this.state
  }

  isActive() {
    return this.state !== PIPE_CRAWLSPACE_STATES.IDLE
  }

  isConcealed() {
    return this.state === PIPE_CRAWLSPACE_STATES.CONCEALED
  }

  isEntering() {
    return (
      this.state === PIPE_CRAWLSPACE_STATES.ENTERING_APPROACH ||
      this.state === PIPE_CRAWLSPACE_STATES.ENTERING_CROUCH ||
      this.state === PIPE_CRAWLSPACE_STATES.ENTERING_REACH ||
      this.state === PIPE_CRAWLSPACE_STATES.ENTERING_SWEEP_CURTAIN ||
      this.state === PIPE_CRAWLSPACE_STATES.ENTERING_CRAWL ||
      this.state === PIPE_CRAWLSPACE_STATES.ENTERING_SETTLE
    )
  }

  isExiting() {
    return (
      this.state === PIPE_CRAWLSPACE_STATES.EXITING_PREPARE ||
      this.state === PIPE_CRAWLSPACE_STATES.EXITING_SWEEP_CURTAIN ||
      this.state === PIPE_CRAWLSPACE_STATES.EXITING_CRAWL_OUT ||
      this.state === PIPE_CRAWLSPACE_STATES.EXITING_RELEASE_CURTAIN ||
      this.state === PIPE_CRAWLSPACE_STATES.EXITING_STAND
    )
  }

  isTransitioning() {
    return this.isEntering() || this.isExiting()
  }

  isBlockingMovement() {
    return this.isActive()
  }

  getActiveSpot() {
    return this._spot
  }

  getCurtainCutawayOpacity() {
    return this._curtainCutawayOpacity
  }

  getCurtainMetrics() {
    return {
      sweepRight: this._curtainRight,
      sweepLeft: this._curtainLeft,
      forwardPush: this._curtainForward,
      pendulum: this._curtainPendulum,
    }
  }

  evaluateExitUrgency(spot = this._spot, { forced = false } = {}) {
    if (forced) {
      return {
        urgency: PIPE_CRAWLSPACE_EXIT_URGENCIES.FAST,
        nearestEnemyDistance: Infinity,
        threateningEnemyId: null,
        reason: 'forced_ejection',
      }
    }

    const engine = this.engine
    const maze = engine?._currentMaze
    const enemies = engine?.enemyManager?.getEnemies?.() || []
    const refPos = spot?.entryAnchor || engine?._playerWorldPos

    if (!refPos || enemies.length === 0) {
      return {
        urgency: PIPE_CRAWLSPACE_EXIT_URGENCIES.CAUTIOUS,
        nearestEnemyDistance: Infinity,
        threateningEnemyId: null,
        reason: 'area_clear',
      }
    }

    let nearestDist = Infinity

    for (let i = 0; i < enemies.length; i += 1) {
      const enemy = enemies[i]
      if (!enemy || enemy.isDisposed || !enemy.worldPos) continue

      const dist = Math.hypot(
        enemy.worldPos.x - refPos.x,
        enemy.worldPos.z - refPos.z
      )
      if (dist < nearestDist) {
        nearestDist = dist
      }

      const isChasingOrAttack =
        enemy.state === 'chase' ||
        enemy.state === 'attack' ||
        enemy.state === 'investigate'
      const threshold = isChasingOrAttack
        ? PIPE_CRAWLSPACE_TIMINGS.enemyChaseThreatRadius
        : PIPE_CRAWLSPACE_TIMINGS.enemyThreatRadius

      if (dist <= threshold) {
        return {
          urgency: PIPE_CRAWLSPACE_EXIT_URGENCIES.FAST,
          nearestEnemyDistance: dist,
          threateningEnemyId: enemy.id || `enemy-${i}`,
          reason: isChasingOrAttack ? 'enemy_pursuit_nearby' : 'enemy_close',
        }
      }

      if (
        dist <= PIPE_CRAWLSPACE_TIMINGS.enemySightThreatRadius &&
        maze &&
        hasLineOfSightInMaze(
          enemy.worldPos.x,
          enemy.worldPos.z,
          refPos.x,
          refPos.z,
          maze
        )
      ) {
        return {
          urgency: PIPE_CRAWLSPACE_EXIT_URGENCIES.FAST,
          nearestEnemyDistance: dist,
          threateningEnemyId: enemy.id || `enemy-${i}`,
          reason: 'enemy_sightline',
        }
      }
    }

    return {
      urgency: PIPE_CRAWLSPACE_EXIT_URGENCIES.CAUTIOUS,
      nearestEnemyDistance: nearestDist,
      threateningEnemyId: null,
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
    if (
      !spot ||
      spot.type !== HIDING_SPOT_TYPES.PIPE_CRAWLSPACE ||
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
    this._crawlPhase = 0
    this._curtainCutawayOpacity = 1

    this._curtainRight = 0
    this._curtainRightVel = 0
    this._curtainLeft = 0
    this._curtainLeftVel = 0
    this._curtainForward = 0
    this._curtainForwardVel = 0
    this._curtainPendulum = 0
    this._curtainPendulumVel = 0

    this._startPos.x = playerPos.x
    this._startPos.y = playerPos.y || 0
    this._startPos.z = playerPos.z

    localToWorldXZ(spot.worldPos, spot.wallYaw, 0, 0.86, this._approachPos)
    this._approachPos.y = 0

    localToWorldXZ(spot.worldPos, spot.wallYaw, 0, 0.28, this._thresholdPos)
    this._thresholdPos.y = 0

    localToWorldXZ(spot.worldPos, spot.wallYaw, 0, 0.375, this._curtainCenterPos)
    this._curtainCenterPos.y = 0

    this._interiorPos.x = spot.interiorAnchor.x
    this._interiorPos.y = 0
    this._interiorPos.z = spot.interiorAnchor.z

    this._exitPos.x = spot.entryAnchor.x
    this._exitPos.y = 0
    this._exitPos.z = spot.entryAnchor.z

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

    // Character faces `-Z` in local space:
    // spot.wallYaw points local -Z into the crawlspace (-Z_spot);
    // spot.wallYaw + Math.PI points local -Z outward into the open corridor (+Z_spot).
    this._facingCrawlYaw = normalizeAngle(spot.wallYaw)
    this._facingOutwardYaw = normalizeAngle(spot.wallYaw + Math.PI)
    this._concealedBodyYaw = normalizeAngle(
      this._facingOutwardYaw + PIPE_CRAWLSPACE_CONCEALED_BODY_YAW_OFFSET
    )
    this._currentBodyYaw = this._startYaw

    spot.setCollidersSuppressed(true)
    this.engine._syncHidingSpotColliders?.()
    spot.setCurtainCutawayOpacity(1)
    spot.setExternalCurtainState({
      sweepRight: 0,
      sweepLeft: 0,
      forwardPush: 0,
      pendulum: 0,
    })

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
      PIPE_CRAWLSPACE_STATES.ENTERING_APPROACH,
      PIPE_CRAWLSPACE_TIMINGS.enterApproachSec + approachExtraSec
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
      HIDING_SPOT_TYPES.PIPE_CRAWLSPACE,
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
      return { handled: false, action: null, reason: 'not_in_crawlspace' }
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
          spotType: HIDING_SPOT_TYPES.PIPE_CRAWLSPACE,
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
    this._crawlPhase = 0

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
    this._curtainCutawayOpacity = 1
    spot.setCurtainCutawayOpacity(1)

    const camPose = spot.getCameraPose()
    if (this.engine.cameraRig && camPose) {
      this.engine.cameraRig.setHidingState({
        ...camPose,
        transitionOnly: true,
      })
      this._syncCameraHidingHeights(1)
    }

    const prepDur =
      this.exitUrgency === PIPE_CRAWLSPACE_EXIT_URGENCIES.FAST
        ? PIPE_CRAWLSPACE_TIMINGS.fastExitPrepareSec
        : PIPE_CRAWLSPACE_TIMINGS.cautiousExitPrepareSec
    this._enterPhase(PIPE_CRAWLSPACE_STATES.EXITING_PREPARE, prepDur)

    if (exitRes?.soundRange > 0) {
      this.engine.emitSound?.(
        spot.entryAnchor,
        this.exitUrgency === PIPE_CRAWLSPACE_EXIT_URGENCIES.CAUTIOUS
          ? exitRes.soundRange * 0.72
          : exitRes.soundRange,
        this._forcedExit ? 0.9 : 0.6
      )
    }
    this.engine.audioEngine?.onHidingInteraction?.(
      this._forcedExit ? 'eject' : 'exit',
      HIDING_SPOT_TYPES.PIPE_CRAWLSPACE,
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
        HIDING_SPOT_TYPES.PIPE_CRAWLSPACE
    ) {
      this.engine.hidingSpotManager.exitActiveSpot({ forced: true })
    }

    if (spot) {
      spot.setCurtainCutawayOpacity(1)
      spot.setExternalCurtainState({
        sweepRight: 0,
        sweepLeft: 0,
        forwardPush: 0,
        pendulum: 0,
      })
      spot.setExternalCurtainState(null)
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

    this.state = PIPE_CRAWLSPACE_STATES.IDLE
    this.exitUrgency = PIPE_CRAWLSPACE_EXIT_URGENCIES.CAUTIOUS
    this._spot = null
    this._phaseElapsed = 0
    this._phaseDuration = 0
    this._spottedEntering = false
    this._forcedExit = false
    this._lastExitMeta = null
    this._entrySoundEmitted = false
    this._approachDist = 0
    this._curtainCutawayOpacity = 1
    this._curtainRight = 0
    this._curtainRightVel = 0
    this._curtainLeft = 0
    this._curtainLeftVel = 0
    this._curtainForward = 0
    this._curtainForwardVel = 0
    this._curtainPendulum = 0
    this._curtainPendulumVel = 0
    this._resetAnimPayload()

    if (wasActive && this.engine) {
      if (this.engine._motionSample) {
        this.engine._motionSample.pipeCrawlspace = null
      }
      this.engine._playerAnimator?.clearPipeCrawlspaceState?.()
      if (
        this.engine.cameraRig?.getHidingState?.()?.spotType ===
        HIDING_SPOT_TYPES.PIPE_CRAWLSPACE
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
      this.exitUrgency === PIPE_CRAWLSPACE_EXIT_URGENCIES.CAUTIOUS
    ) {
      this._escalateExitToFast()
      return true
    }
    return false
  }

  _escalateExitToFast() {
    if (this.exitUrgency === PIPE_CRAWLSPACE_EXIT_URGENCIES.FAST) return
    const prevRatio = clamp(
      this._phaseElapsed / Math.max(0.01, this._phaseDuration),
      0,
      1
    )
    this.exitUrgency = PIPE_CRAWLSPACE_EXIT_URGENCIES.FAST
    const fastDur =
      this.state === PIPE_CRAWLSPACE_STATES.EXITING_PREPARE
        ? PIPE_CRAWLSPACE_TIMINGS.fastExitPrepareSec
        : this.state === PIPE_CRAWLSPACE_STATES.EXITING_SWEEP_CURTAIN
          ? PIPE_CRAWLSPACE_TIMINGS.fastExitSweepSec
          : this.state === PIPE_CRAWLSPACE_STATES.EXITING_CRAWL_OUT
            ? PIPE_CRAWLSPACE_TIMINGS.fastExitCrawlOutSec
            : this.state === PIPE_CRAWLSPACE_STATES.EXITING_RELEASE_CURTAIN
              ? PIPE_CRAWLSPACE_TIMINGS.fastExitReleaseSec
              : PIPE_CRAWLSPACE_TIMINGS.fastExitStandSec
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
    this._animPayload.mode = PIPE_CRAWLSPACE_ANIM_MODES.NONE
    this._animPayload.progress = 0
    this._animPayload.urgency = PIPE_CRAWLSPACE_EXIT_URGENCIES.CAUTIOUS
    this._animPayload.crouch = 0
    this._animPayload.reach = 0
    this._animPayload.sweep = 0
    this._animPayload.crawlPhase = 0
    this._animPayload.crawlDrive = 0
    this._animPayload.headScan = 0
    this._animPayload.breathPhase = 0
    this._animPayload.approachMove = 0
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
    const targetEye = Number.isFinite(camCfg?.eyeHeight) ? camCfg.eyeHeight : 0.72
    const targetFollowH = Number.isFinite(camCfg?.tpFollowHeight)
      ? camCfg.tpFollowHeight
      : 0.98
    const targetFollowD = Number.isFinite(camCfg?.tpFollowDistance)
      ? camCfg.tpFollowDistance
      : 1.5
    const targetFreeLookH = Number.isFinite(camCfg?.freeLookTargetHeight)
      ? camCfg.freeLookTargetHeight
      : 0.54
    const targetTpViewH = Number.isFinite(camCfg?.tpViewHeight)
      ? camCfg.tpViewHeight
      : 0.96
    const targetTpViewTargetH = Number.isFinite(camCfg?.tpViewTargetHeight)
      ? camCfg.tpViewTargetHeight
      : 0.54
    const targetTpViewD = Number.isFinite(camCfg?.tpViewDistance)
      ? camCfg.tpViewDistance
      : 1.56
    const targetTpViewSide = Number.isFinite(camCfg?.tpViewSideOffset)
      ? camCfg.tpViewSideOffset
      : 0.44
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

  _stepCurtainSpring(
    targetRight,
    targetLeft,
    targetForward,
    targetPendulum,
    dt,
    driven = true,
    fastSettle = false
  ) {
    if (dt <= 0) {
      this._curtainRight = targetRight
      this._curtainLeft = targetLeft
      this._curtainForward = targetForward
      this._curtainPendulum = targetPendulum
      this._spot?.setExternalCurtainState({
        sweepRight: this._curtainRight,
        sweepLeft: this._curtainLeft,
        forwardPush: this._curtainForward,
        pendulum: this._curtainPendulum,
      })
      return
    }
    // Driven hand/shoulder motion responds crisply (zeta ~0.86, omega 22);
    // released pendulum return uses lightly damped spring (zeta ~0.48, omega 13.5)
    // inside entry settle, or crisper damping (zeta ~0.64, omega 17.5) after exit release.
    const omega = driven ? 22.0 : fastSettle ? 17.5 : 13.5
    const zeta = driven ? 0.86 : fastSettle ? 0.64 : 0.48
    const k = omega * omega
    const d = 2 * zeta * omega
    const steps = dt > 0.035 ? 3 : dt > 0.018 ? 2 : 1
    const subDt = dt / steps

    for (let s = 0; s < steps; s += 1) {
      const aR = k * (targetRight - this._curtainRight) - d * this._curtainRightVel
      this._curtainRightVel += aR * subDt
      this._curtainRight += this._curtainRightVel * subDt

      const aL = k * (targetLeft - this._curtainLeft) - d * this._curtainLeftVel
      this._curtainLeftVel += aL * subDt
      this._curtainLeft += this._curtainLeftVel * subDt

      const aF = k * (targetForward - this._curtainForward) - d * this._curtainForwardVel
      this._curtainForwardVel += aF * subDt
      this._curtainForward += this._curtainForwardVel * subDt

      const aP = k * (targetPendulum - this._curtainPendulum) - d * this._curtainPendulumVel
      this._curtainPendulumVel += aP * subDt
      this._curtainPendulum += this._curtainPendulumVel * subDt
    }

    this._spot?.setExternalCurtainState({
      sweepRight: this._curtainRight,
      sweepLeft: this._curtainLeft,
      forwardPush: this._curtainForward,
      pendulum: this._curtainPendulum,
    })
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

    this.state = PIPE_CRAWLSPACE_STATES.CONCEALED
    this._phaseElapsed = 0
    this._phaseDuration = 0

    // Preserve natural spring inertia across the settle->concealed boundary with zero snap
    spot.setExternalCurtainState({
      sweepRight: this._curtainRight,
      sweepLeft: this._curtainLeft,
      forwardPush: this._curtainForward,
      pendulum: this._curtainPendulum,
    })

    const isThirdPerson = this._isThirdPerson()
    this._curtainCutawayOpacity = isThirdPerson
      ? PIPE_CRAWLSPACE_TP_CURTAIN_CUTAWAY_OPACITY
      : 1
    spot.setCurtainCutawayOpacity(this._curtainCutawayOpacity)

    this._animPayload.mode = PIPE_CRAWLSPACE_ANIM_MODES.CONCEALED
    this._animPayload.progress = 1
    this._animPayload.urgency = PIPE_CRAWLSPACE_EXIT_URGENCIES.FAST
    this._animPayload.crouch = 1
    this._animPayload.reach = 0
    this._animPayload.sweep = 0
    this._animPayload.crawlPhase = 0
    this._animPayload.crawlDrive = 0
    this._animPayload.headScan = 0
    this._animPayload.breathPhase = this._breathPhase
    this._animPayload.approachMove = 0

    this._applyPlayerTransform(
      this._interiorPos.x,
      0,
      this._interiorPos.z,
      this._concealedBodyYaw,
      null,
      null,
      1
    )

    if (engine.cameraRig) {
      engine.cameraRig.setHidingState({
        ...spot.getCameraPose(),
        centerYaw: this._facingOutwardYaw,
      })
      if (isThirdPerson && engine.cameraRig.isFreeLookActive?.()) {
        engine.cameraRig.setCharacterYaw?.(this._concealedBodyYaw)
      } else {
        engine.cameraRig.setLookDirection(this._facingOutwardYaw, -0.05)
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
      spot.setCurtainCutawayOpacity(1)
      spot.setExternalCurtainState({
        sweepRight: 0,
        sweepLeft: 0,
        forwardPush: 0,
        pendulum: 0,
      })
      spot.setExternalCurtainState(null)
      spot.setCollidersSuppressed(false)
    }

    this._applyPlayerTransform(
      this._exitPos.x,
      0,
      this._exitPos.z,
      this._facingOutwardYaw,
      null,
      null,
      0
    )

    this.state = PIPE_CRAWLSPACE_STATES.IDLE
    this._spot = null
    this._phaseElapsed = 0
    this._phaseDuration = 0
    this._forcedExit = false
    this._lastExitMeta = null
    this._curtainCutawayOpacity = 1
    this._curtainRight = 0
    this._curtainRightVel = 0
    this._curtainLeft = 0
    this._curtainLeftVel = 0
    this._curtainForward = 0
    this._curtainForwardVel = 0
    this._curtainPendulum = 0
    this._curtainPendulumVel = 0
    this._resetAnimPayload()

    if (engine) {
      if (engine._motionSample) {
        engine._motionSample.pipeCrawlspace = null
      }
      engine._playerAnimator?.clearPipeCrawlspaceState?.()
      engine._syncHidingSpotColliders?.()
      if (engine.cameraRig) {
        engine.cameraRig.clearHidingState()
        engine.cameraRig.setPlayerPosition(
          this._exitPos.x,
          0,
          this._exitPos.z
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
        exitWorldPos: this._exitPos,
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
    this._breathPhase = (this._breathPhase + dt * 2.9) % (Math.PI * 2)

    // --- CONCEALED INSIDE PIPE CRAWLSPACE ---
    if (this.state === PIPE_CRAWLSPACE_STATES.CONCEALED) {
      if (!spot.isOccupied) {
        this.cancel({ immediate: true, reason: 'external_exit' })
        return this._setUpdateResult(false)
      }

      // Curtain stays physically closed down to the floor in its original vertical position
      this._stepCurtainSpring(0, 0, 0, 0, dt, false)

      const targetCutaway = isThirdPerson
        ? PIPE_CRAWLSPACE_TP_CURTAIN_CUTAWAY_OPACITY
        : 1
      const cutawayAlpha = dt > 0 ? 1 - Math.exp(-16 * dt) : 1
      this._curtainCutawayOpacity +=
        (targetCutaway - this._curtainCutawayOpacity) * cutawayAlpha
      if (Math.abs(targetCutaway - this._curtainCutawayOpacity) < 0.005) {
        this._curtainCutawayOpacity = targetCutaway
      }
      spot.setCurtainCutawayOpacity(this._curtainCutawayOpacity)

      this._applyPlayerTransform(
        this._interiorPos.x,
        0,
        this._interiorPos.z,
        this._concealedBodyYaw,
        null,
        null,
        1,
        dt
      )

      this._animPayload.mode = PIPE_CRAWLSPACE_ANIM_MODES.CONCEALED
      this._animPayload.progress = 1
      this._animPayload.urgency = PIPE_CRAWLSPACE_EXIT_URGENCIES.FAST
      this._animPayload.crouch = 1
      this._animPayload.reach = 0
      this._animPayload.sweep = 0
      this._animPayload.crawlPhase = 0
      this._animPayload.crawlDrive = 0
      this._animPayload.headScan = 0
      this._animPayload.breathPhase = this._breathPhase
      this._animPayload.approachMove = 0

      return this._setUpdateResult(true)
    }

    // Dynamic mid-exit urgency escalation if an enemy closes in during a cautious exit
    if (
      this.isExiting() &&
      this.exitUrgency === PIPE_CRAWLSPACE_EXIT_URGENCIES.CAUTIOUS
    ) {
      const recheck = this.evaluateExitUrgency(spot, { forced: false })
      if (recheck.urgency === PIPE_CRAWLSPACE_EXIT_URGENCIES.FAST) {
        this._escalateExitToFast()
      }
    }

    this._phaseElapsed += dt
    const t = clamp(this._phaseElapsed / Math.max(0.01, this._phaseDuration), 0, 1)

    // --- ENTRY SEQUENCE ---
    // Step 1: Approach outside curtain facing crawlspace
    if (this.state === PIPE_CRAWLSPACE_STATES.ENTERING_APPROACH) {
      const posT = easeOutCubic(t)
      const hasApproachSteps = this._approachDist > 0.1
      const px = lerp(this._startPos.x, this._approachPos.x, posT)
      const pz = lerp(this._startPos.z, this._approachPos.z, posT)
      const yaw = lerpAngle(this._startYaw, this._facingCrawlYaw, posT)
      const fpYaw = lerpAngle(this._startLookYaw, this._facingCrawlYaw, posT)
      const fpPitch = lerp(this._startPitch, -0.06, smoothstep01(t))
      const crouchAmt = 0.22 * smoothstep01(t)

      this._applyPlayerTransform(px, 0, pz, yaw, fpYaw, fpPitch, crouchAmt, dt)
      this._stepCurtainSpring(0, 0, 0, 0, dt, true)

      this._animPayload.mode = PIPE_CRAWLSPACE_ANIM_MODES.ENTER_APPROACH
      this._animPayload.progress = t
      this._animPayload.urgency = PIPE_CRAWLSPACE_EXIT_URGENCIES.FAST
      this._animPayload.crouch = crouchAmt
      this._animPayload.reach = 0
      this._animPayload.sweep = 0
      this._animPayload.crawlDrive = 0
      this._animPayload.approachMove = hasApproachSteps
        ? clamp(this._approachDist / 1.1, 0.35, 1) * (1 - posT * 0.65)
        : 0
      this._animPayload.breathPhase = this._breathPhase

      if (this._phaseElapsed >= this._phaseDuration) {
        this._enterPhase(
          PIPE_CRAWLSPACE_STATES.ENTERING_CROUCH,
          PIPE_CRAWLSPACE_TIMINGS.enterCrouchSec
        )
      }
      return this._setUpdateResult(true)
    }

    // Step 2: Bend down & crouch low outside curtain before reaching
    if (this.state === PIPE_CRAWLSPACE_STATES.ENTERING_CROUCH) {
      const cT = smoothstep01(t)
      const crouchAmt = lerp(0.22, 0.96, cT)
      const fpPitch = lerp(-0.06, -0.1, cT)

      this._applyPlayerTransform(
        this._approachPos.x,
        0,
        this._approachPos.z,
        this._facingCrawlYaw,
        this._facingCrawlYaw,
        fpPitch,
        crouchAmt,
        dt
      )
      this._stepCurtainSpring(0, 0, 0, 0, dt, true)

      this._animPayload.mode = PIPE_CRAWLSPACE_ANIM_MODES.ENTER_CROUCH
      this._animPayload.progress = t
      this._animPayload.urgency = PIPE_CRAWLSPACE_EXIT_URGENCIES.FAST
      this._animPayload.crouch = crouchAmt
      this._animPayload.reach = 0.08 * cT
      this._animPayload.sweep = 0
      this._animPayload.crawlDrive = 0
      this._animPayload.approachMove = 0
      this._animPayload.breathPhase = this._breathPhase

      if (this._phaseElapsed >= this._phaseDuration) {
        this._enterPhase(
          PIPE_CRAWLSPACE_STATES.ENTERING_REACH,
          PIPE_CRAWLSPACE_TIMINGS.enterReachSec
        )
      }
      return this._setUpdateResult(true)
    }

    // Step 3: Reach right hand forward up to curtain plane (z ≈ +0.375) and make first contact
    if (this.state === PIPE_CRAWLSPACE_STATES.ENTERING_REACH) {
      const rT = smoothstep01(t)
      const reachAmt = lerp(0.08, 0.54, rT)
      // Hand meets the outer curtain face near t = 0.22 and initiates physical push/parting
      const contactImpulse = clamp((t - 0.22) / 0.78, 0, 1)

      this._applyPlayerTransform(
        this._approachPos.x,
        0,
        this._approachPos.z,
        this._facingCrawlYaw,
        this._facingCrawlYaw,
        -0.08,
        0.96,
        dt
      )
      this._stepCurtainSpring(
        contactImpulse * 0.34,
        contactImpulse * 0.14,
        contactImpulse * 0.24,
        -contactImpulse * 0.04,
        dt,
        true
      )

      this._animPayload.mode = PIPE_CRAWLSPACE_ANIM_MODES.ENTER_REACH
      this._animPayload.progress = t
      this._animPayload.urgency = PIPE_CRAWLSPACE_EXIT_URGENCIES.FAST
      this._animPayload.crouch = 0.96
      this._animPayload.reach = reachAmt
      this._animPayload.sweep = contactImpulse * 0.22
      this._animPayload.crawlDrive = 0
      this._animPayload.breathPhase = this._breathPhase

      if (this._phaseElapsed >= this._phaseDuration) {
        this._enterPhase(
          PIPE_CRAWLSPACE_STATES.ENTERING_SWEEP_CURTAIN,
          PIPE_CRAWLSPACE_TIMINGS.enterSweepCurtainSec
        )
      }
      return this._setUpdateResult(true)
    }

    // Step 4: Hand sweeps hanging curtain panels wide aside before body crosses threshold
    if (this.state === PIPE_CRAWLSPACE_STATES.ENTERING_SWEEP_CURTAIN) {
      const sT = easeOutCubic(t)
      const sweepAmt = lerp(0.22, 1.0, sT)
      // Lean/step slightly forward toward curtain threshold only as strips part open
      const px = lerp(this._approachPos.x, this._approachPos.x + (this._thresholdPos.x - this._approachPos.x) * 0.36, sT)
      const pz = lerp(this._approachPos.z, this._approachPos.z + (this._thresholdPos.z - this._approachPos.z) * 0.36, sT)

      this._applyPlayerTransform(
        px,
        0,
        pz,
        this._facingCrawlYaw,
        this._facingCrawlYaw,
        -0.06,
        lerp(0.96, 1.0, sT),
        dt
      )
      this._stepCurtainSpring(
        lerp(0.34, 1.0, sT),
        lerp(0.14, 0.5, sT),
        lerp(0.24, 0.76, sT),
        lerp(-0.04, -0.09, sT),
        dt,
        true
      )

      this._animPayload.mode = PIPE_CRAWLSPACE_ANIM_MODES.ENTER_SWEEP_CURTAIN
      this._animPayload.progress = t
      this._animPayload.urgency = PIPE_CRAWLSPACE_EXIT_URGENCIES.FAST
      this._animPayload.crouch = lerp(0.96, 1.0, sT)
      this._animPayload.reach = lerp(0.54, 1.0, sT)
      this._animPayload.sweep = sweepAmt
      this._animPayload.crawlDrive = 0.22 * sT
      this._animPayload.breathPhase = this._breathPhase

      if (this._phaseElapsed >= this._phaseDuration) {
        this._enterPhase(
          PIPE_CRAWLSPACE_STATES.ENTERING_CRAWL,
          PIPE_CRAWLSPACE_TIMINGS.enterCrawlSec
        )
      }
      return this._setUpdateResult(true)
    }

    // Step 5: Physically crawl underneath overhead pipes & parted curtain into bay
    if (this.state === PIPE_CRAWLSPACE_STATES.ENTERING_CRAWL) {
      const cT = easeInOutQuad(t)
      this._crawlPhase = (this._crawlPhase + dt * 15.5) % (Math.PI * 2)

      const startX = this._approachPos.x + (this._thresholdPos.x - this._approachPos.x) * 0.36
      const startZ = this._approachPos.z + (this._thresholdPos.z - this._approachPos.z) * 0.36
      // Complete forward under-pipe crawl by t=0.72 and tuck arms before turning inside bay (t >= 0.70)
      const moveT = easeInOutQuad(clamp(t / 0.76, 0, 1))
      const px = lerp(startX, this._interiorPos.x, moveT)
      const pz = lerp(startZ, this._interiorPos.z, moveT)

      const turnT = smoothstep01((t - 0.7) / 0.3)
      const bodyYaw = lerpAngle(this._facingCrawlYaw, this._concealedBodyYaw, turnT)
      const fpYaw = lerpAngle(this._facingCrawlYaw, this._facingOutwardYaw, turnT)

      // Curtain stays parted around shoulders until torso clears the threshold (t < 0.68),
      // then springs closed behind the player!
      const shoulderHold = t < 0.68 ? clamp(1 - (t - 0.35) * 0.85, 0.55, 1) : 0
      const passingPart = shoulderHold * 0.86
      const curtainDriven = t < 0.68
      const stopCrawlTaper = 1 - smoothstep01((t - 0.5) / 0.22)

      this._applyPlayerTransform(
        px,
        0,
        pz,
        bodyYaw,
        fpYaw,
        lerp(-0.08, -0.05, cT),
        1.0,
        dt
      )
      this._stepCurtainSpring(
        passingPart,
        passingPart * 0.82,
        shoulderHold * 0.62,
        curtainDriven ? -0.06 * shoulderHold : 0.08,
        dt,
        curtainDriven
      )

      this._animPayload.mode = PIPE_CRAWLSPACE_ANIM_MODES.ENTER_CRAWL
      this._animPayload.progress = t
      this._animPayload.urgency = PIPE_CRAWLSPACE_EXIT_URGENCIES.FAST
      this._animPayload.crouch = 1.0
      this._animPayload.reach = 1 - smoothstep01((t - 0.16) / 0.38)
      this._animPayload.sweep = 1 - smoothstep01((t - 0.1) / 0.32)
      this._animPayload.crawlPhase = this._crawlPhase
      this._animPayload.crawlDrive =
        Math.sin(clamp(t * 1.25, 0, 1) * Math.PI) * stopCrawlTaper
      this._animPayload.breathPhase = this._breathPhase

      if (this._phaseElapsed >= this._phaseDuration) {
        this._enterPhase(
          PIPE_CRAWLSPACE_STATES.ENTERING_SETTLE,
          PIPE_CRAWLSPACE_TIMINGS.enterSettleSec
        )
      }
      return this._setUpdateResult(true)
    }

    // Step 6: Settle into compact crouch facing outward while curtain finishes swinging closed
    if (this.state === PIPE_CRAWLSPACE_STATES.ENTERING_SETTLE) {
      const bodyYaw = this._concealedBodyYaw
      const targetCutaway = isThirdPerson
        ? PIPE_CRAWLSPACE_TP_CURTAIN_CUTAWAY_OPACITY
        : 1
      this._curtainCutawayOpacity = lerp(1, targetCutaway, smoothstep01((t - 0.35) / 0.65))
      spot.setCurtainCutawayOpacity(this._curtainCutawayOpacity)

      this._applyPlayerTransform(
        this._interiorPos.x,
        0,
        this._interiorPos.z,
        bodyYaw,
        this._facingOutwardYaw,
        -0.05,
        1.0,
        dt
      )
      this._stepCurtainSpring(0, 0, 0, 0, dt, false, true)

      this._animPayload.mode = PIPE_CRAWLSPACE_ANIM_MODES.ENTER_SETTLE
      this._animPayload.progress = t
      this._animPayload.urgency = PIPE_CRAWLSPACE_EXIT_URGENCIES.FAST
      this._animPayload.crouch = 1.0
      this._animPayload.reach = 0
      this._animPayload.sweep = 0
      this._animPayload.crawlDrive = 0
      this._animPayload.breathPhase = this._breathPhase

      const curtainClosedEnough =
        Math.abs(this._curtainRight) < 0.05 &&
        Math.abs(this._curtainLeft) < 0.05 &&
        Math.abs(this._curtainForward) < 0.06
      if (
        this._phaseElapsed >= this._phaseDuration &&
        (curtainClosedEnough || this._phaseElapsed >= this._phaseDuration + 0.18)
      ) {
        this._commitConcealedState()
      }
      return this._setUpdateResult(true)
    }

    // --- EXIT SEQUENCE (CAUTIOUS OR FAST) ---
    const isFast = this.exitUrgency === PIPE_CRAWLSPACE_EXIT_URGENCIES.FAST

    // Step E1: Prepare & scan corridor carefully (or brace urgently) inside crawlspace
    if (this.state === PIPE_CRAWLSPACE_STATES.EXITING_PREPARE) {
      const pT = smoothstep01(t)
      const bodyYaw = lerpAngle(this._exitStartYaw, this._facingOutwardYaw, pT)
      this._applyPlayerTransform(
        this._interiorPos.x,
        0,
        this._interiorPos.z,
        bodyYaw,
        this._facingOutwardYaw,
        -0.05,
        1.0,
        dt
      )
      this._stepCurtainSpring(0, 0, 0, 0, dt, true)

      this._animPayload.mode = isFast
        ? PIPE_CRAWLSPACE_ANIM_MODES.EXIT_PREPARE_FAST
        : PIPE_CRAWLSPACE_ANIM_MODES.EXIT_PREPARE_CAUTIOUS
      this._animPayload.progress = t
      this._animPayload.urgency = this.exitUrgency
      this._animPayload.crouch = 1.0
      this._animPayload.reach = 0.4 * pT
      this._animPayload.sweep = 0
      this._animPayload.headScan = isFast ? 0 : Math.sin(pT * Math.PI * 2) * 0.42
      this._animPayload.breathPhase = this._breathPhase

      if (this._phaseElapsed >= this._phaseDuration) {
        this._enterPhase(
          PIPE_CRAWLSPACE_STATES.EXITING_SWEEP_CURTAIN,
          isFast
            ? PIPE_CRAWLSPACE_TIMINGS.fastExitSweepSec
            : PIPE_CRAWLSPACE_TIMINGS.cautiousExitSweepSec
        )
      }
      return this._setUpdateResult(true)
    }

    // Step E2: Reach hand forward & sweep curtain strips open from inside
    if (this.state === PIPE_CRAWLSPACE_STATES.EXITING_SWEEP_CURTAIN) {
      const sT = isFast ? easeOutCubic(t) : smoothstep01(t)
      const px = lerp(this._interiorPos.x, this._thresholdPos.x, sT * 0.45)
      const pz = lerp(this._interiorPos.z, this._thresholdPos.z, sT * 0.45)

      this._applyPlayerTransform(
        px,
        0,
        pz,
        this._facingOutwardYaw,
        this._facingOutwardYaw,
        -0.05,
        1.0,
        dt
      )
      this._stepCurtainSpring(
        lerp(0, isFast ? 1.0 : 0.88, sT),
        lerp(0, isFast ? 0.65 : 0.44, sT),
        lerp(0, isFast ? 0.85 : 0.68, sT),
        isFast ? 0.14 * sT : 0.06 * sT,
        dt,
        true
      )

      this._animPayload.mode = isFast
        ? PIPE_CRAWLSPACE_ANIM_MODES.EXIT_SWEEP_CURTAIN_FAST
        : PIPE_CRAWLSPACE_ANIM_MODES.EXIT_SWEEP_CURTAIN_CAUTIOUS
      this._animPayload.progress = t
      this._animPayload.urgency = this.exitUrgency
      this._animPayload.crouch = 1.0
      this._animPayload.reach = lerp(0.4, 1.0, sT)
      this._animPayload.sweep = sT
      this._animPayload.headScan = 0
      this._animPayload.breathPhase = this._breathPhase

      if (this._phaseElapsed >= this._phaseDuration) {
        this._enterPhase(
          PIPE_CRAWLSPACE_STATES.EXITING_CRAWL_OUT,
          isFast
            ? PIPE_CRAWLSPACE_TIMINGS.fastExitCrawlOutSec
            : PIPE_CRAWLSPACE_TIMINGS.cautiousExitCrawlOutSec
        )
      }
      return this._setUpdateResult(true)
    }

    // Step E3: Crawl out underneath pipes & hood header onto threshold/corridor entry anchor
    if (this.state === PIPE_CRAWLSPACE_STATES.EXITING_CRAWL_OUT) {
      const cT = isFast ? easeOutCubic(t) : easeInOutQuad(t)
      this._crawlPhase = (this._crawlPhase + dt * (isFast ? 21.0 : 14.0)) % (Math.PI * 2)

      const startX = lerp(this._interiorPos.x, this._thresholdPos.x, 0.45)
      const startZ = lerp(this._interiorPos.z, this._thresholdPos.z, 0.45)
      const px = lerp(startX, this._exitPos.x, cT)
      const pz = lerp(startZ, this._exitPos.z, cT)

      // Stay tightly crouched while underneath pipes & hood (t < 0.72)
      const clearHood = smoothstep01((t - 0.72) / 0.28)
      const crouchAmt = lerp(1.0, 0.68, clearHood)

      const passingPart = t < 0.74 ? clamp(1 - (t - 0.45) * 0.7, 0.6, 1) : 0
      const curtainDriven = t < 0.74

      this._applyPlayerTransform(
        px,
        0,
        pz,
        this._facingOutwardYaw,
        this._facingOutwardYaw,
        lerp(-0.05, 0, clearHood),
        crouchAmt,
        dt
      )
      this._stepCurtainSpring(
        passingPart * (isFast ? 0.96 : 0.86),
        passingPart * (isFast ? 0.74 : 0.56),
        passingPart * 0.72,
        curtainDriven ? 0.08 * passingPart : -0.1,
        dt,
        curtainDriven
      )

      this._animPayload.mode = isFast
        ? PIPE_CRAWLSPACE_ANIM_MODES.EXIT_CRAWL_OUT_FAST
        : PIPE_CRAWLSPACE_ANIM_MODES.EXIT_CRAWL_OUT_CAUTIOUS
      this._animPayload.progress = t
      this._animPayload.urgency = this.exitUrgency
      this._animPayload.crouch = crouchAmt
      this._animPayload.reach = 1 - smoothstep01((t - 0.22) / 0.4)
      this._animPayload.sweep = 1 - smoothstep01((t - 0.15) / 0.35)
      this._animPayload.crawlPhase = this._crawlPhase
      this._animPayload.crawlDrive = Math.sin(clamp(t * 1.1, 0, 1) * Math.PI)
      this._animPayload.breathPhase = this._breathPhase

      if (this._phaseElapsed >= this._phaseDuration) {
        this._enterPhase(
          PIPE_CRAWLSPACE_STATES.EXITING_RELEASE_CURTAIN,
          isFast
            ? PIPE_CRAWLSPACE_TIMINGS.fastExitReleaseSec
            : PIPE_CRAWLSPACE_TIMINGS.cautiousExitReleaseSec
        )
      }
      return this._setUpdateResult(true)
    }

    // Step E4: Release curtain behind player & begin rising clear of hood
    if (this.state === PIPE_CRAWLSPACE_STATES.EXITING_RELEASE_CURTAIN) {
      const rT = smoothstep01(t)
      const crouchAmt = lerp(0.68, 0.32, rT)

      this._applyPlayerTransform(
        this._exitPos.x,
        0,
        this._exitPos.z,
        this._facingOutwardYaw,
        this._facingOutwardYaw,
        0,
        crouchAmt,
        dt
      )
      this._stepCurtainSpring(0, 0, 0, 0, dt, false, true)

      this._animPayload.mode = isFast
        ? PIPE_CRAWLSPACE_ANIM_MODES.EXIT_RELEASE_CURTAIN_FAST
        : PIPE_CRAWLSPACE_ANIM_MODES.EXIT_RELEASE_CURTAIN_CAUTIOUS
      this._animPayload.progress = t
      this._animPayload.urgency = this.exitUrgency
      this._animPayload.crouch = crouchAmt
      this._animPayload.reach = 0
      this._animPayload.sweep = 0
      this._animPayload.crawlDrive = 0
      this._animPayload.breathPhase = this._breathPhase

      if (this._phaseElapsed >= this._phaseDuration) {
        this._enterPhase(
          PIPE_CRAWLSPACE_STATES.EXITING_STAND,
          isFast
            ? PIPE_CRAWLSPACE_TIMINGS.fastExitStandSec
            : PIPE_CRAWLSPACE_TIMINGS.cautiousExitStandSec
        )
      }
      return this._setUpdateResult(true)
    }

    // Step E5: Smoothly recover upright standing posture in corridor while curtain finishes closing
    if (this.state === PIPE_CRAWLSPACE_STATES.EXITING_STAND) {
      const stT = easeOutCubic(t)
      const crouchAmt = lerp(0.32, 0, stT)

      this._applyPlayerTransform(
        this._exitPos.x,
        0,
        this._exitPos.z,
        this._facingOutwardYaw,
        this._facingOutwardYaw,
        0,
        crouchAmt,
        dt
      )
      this._stepCurtainSpring(0, 0, 0, 0, dt, false, true)

      this._animPayload.mode = isFast
        ? PIPE_CRAWLSPACE_ANIM_MODES.EXIT_STAND_FAST
        : PIPE_CRAWLSPACE_ANIM_MODES.EXIT_STAND_CAUTIOUS
      this._animPayload.progress = t
      this._animPayload.urgency = this.exitUrgency
      this._animPayload.crouch = crouchAmt
      this._animPayload.reach = 0
      this._animPayload.sweep = 0
      this._animPayload.crawlDrive = 0
      this._animPayload.breathPhase = this._breathPhase

      const curtainSettled =
        Math.abs(this._curtainRight) < 0.04 &&
        Math.abs(this._curtainLeft) < 0.04 &&
        Math.abs(this._curtainForward) < 0.04
      if (
        this._phaseElapsed >= this._phaseDuration &&
        (curtainSettled || this._phaseElapsed >= this._phaseDuration + 0.14)
      ) {
        this._finishExitSequence()
      }
      return this._setUpdateResult(this.isActive())
    }

    return this._setUpdateResult(this.isActive())
  }

  dispose() {
    if (this.isDisposed) return false
    this.isDisposed = true
    this.cancel({ immediate: true, reason: 'dispose' })
    this.engine = null
    return true
  }
}
