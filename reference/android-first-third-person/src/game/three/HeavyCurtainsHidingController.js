// Heavy industrial curtains hiding spot interaction and threat denial controller.
import { HIDING_SPOT_TYPES } from '../mechanics/hidingConfig.js'
import { hasLineOfSightInMaze } from '../world/gridCollision.js'
import { CAMERA_MODES } from './CameraRig.js'
import { ENEMY_STATES } from './EnemyAgent.js'
import { HEAVY_CURTAINS_ANIM_MODES } from './PlayerAnimator.js'

export { HEAVY_CURTAINS_ANIM_MODES }

export const HEAVY_CURTAINS_STATES = {
  IDLE: 'idle',
  ENTERING_APPROACH: 'entering_approach',
  ENTERING_REACH_CURTAIN: 'entering_reach_curtain',
  ENTERING_SWEEP_CURTAIN: 'entering_sweep_curtain',
  ENTERING_WALK_THROUGH: 'entering_walk_through',
  ENTERING_TURN_ADJUST: 'entering_turn_adjust',
  ENTERING_SETTLE: 'entering_settle',
  CONCEALED: 'concealed',
  EXITING_PREPARE: 'exiting_prepare',
  EXITING_SWEEP_CURTAIN: 'exiting_sweep_curtain',
  EXITING_STEP_OUT: 'exiting_step_out',
  EXITING_STAND: 'exiting_stand',
}

export const HEAVY_CURTAINS_EXIT_URGENCIES = {
  CAUTIOUS: 'cautious',
  FAST: 'fast',
}

export const HEAVY_CURTAINS_TIMINGS = {
  enterApproachSec: 0.36,
  enterReachSec: 0.22,
  enterSweepSec: 0.32,
  enterWalkThroughSec: 0.48,
  enterTurnAdjustSec: 0.22,
  enterSettleSec: 0.18,
  fastExitPrepareSec: 0.06,
  fastExitSweepSec: 0.18,
  fastExitStepOutSec: 0.22,
  fastExitStandSec: 0.16,
  cautiousExitPrepareSec: 0.2,
  cautiousExitSweepSec: 0.28,
  cautiousExitStepOutSec: 0.45,
  cautiousExitStandSec: 0.24,
  enemyThreatRadius: 6.5,
  enemyChaseThreatRadius: 8.5,
  enemySightThreatRadius: 7.8,
}

export const HEAVY_CURTAINS_TP_CUTAWAY_OPACITY = 0.35
export const HEAVY_CURTAINS_CONCEALED_PEEP_SWEEP = 0.14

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

export class HeavyCurtainsHidingController {
  constructor(engine) {
    this.engine = engine
    this.isDisposed = false
    this.state = HEAVY_CURTAINS_STATES.IDLE
    this.exitUrgency = HEAVY_CURTAINS_EXIT_URGENCIES.CAUTIOUS

    this._spot = null
    this._phaseElapsed = 0
    this._phaseDuration = 0
    this._spottedEntering = false
    this._forcedExit = false
    this._lastExitMeta = null
    this._breathPhase = 0
    this._entrySoundEmitted = false
    this._cutawayOpacity = 1

    this._curtainRight = 0
    this._curtainRightVel = 0
    this._curtainLeft = 0
    this._curtainLeftVel = 0
    this._curtainForward = 0
    this._curtainForwardVel = 0
    this._curtainPendulum = 0
    this._curtainPendulumVel = 0
    this._curtainCutawayOpacity = 1

    this._startPos = { x: 0, y: 0, z: 0 }
    this._approachPos = { x: 0, y: 0, z: 0 }
    this._thresholdPos = { x: 0, y: 0, z: 0 }
    this._interiorPos = { x: 0, y: 0, z: 0 }
    this._startYaw = 0
    this._startLookYaw = 0
    this._startPitch = 0
    this._facingCorridorYaw = 0
    this._facingIntoCurtainsYaw = 0
    this._currentBodyYaw = 0

    this._animPayload = {
      mode: HEAVY_CURTAINS_ANIM_MODES.NONE,
      progress: 0,
      urgency: HEAVY_CURTAINS_EXIT_URGENCIES.CAUTIOUS,
      crouch: 0,
      reach: 0,
      sweep: 0,
      turn: 0,
      settle: 0,
      headScan: 0,
      breathPhase: 0,
      approachMove: 0,
      curtainSweepRight: 0,
      curtainSweepLeft: 0,
      curtainForwardPush: 0,
      curtainPendulum: 0,
      curtainCutawayOpacity: 1,
    }

    this._updateResult = {
      handled: true,
      active: false,
    }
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

  getCutawayOpacity() {
    return this._cutawayOpacity
  }

  getCurtainMetrics() {
    return {
      sweepRight: this._curtainRight,
      sweepLeft: this._curtainLeft,
      forwardPush: this._curtainForward,
      pendulum: this._curtainPendulum,
    }
  }

  isActive() {
    return this.state !== HEAVY_CURTAINS_STATES.IDLE
  }

  isEntering() {
    return (
      this.state === HEAVY_CURTAINS_STATES.ENTERING_APPROACH ||
      this.state === HEAVY_CURTAINS_STATES.ENTERING_REACH_CURTAIN ||
      this.state === HEAVY_CURTAINS_STATES.ENTERING_SWEEP_CURTAIN ||
      this.state === HEAVY_CURTAINS_STATES.ENTERING_WALK_THROUGH ||
      this.state === HEAVY_CURTAINS_STATES.ENTERING_TURN_ADJUST ||
      this.state === HEAVY_CURTAINS_STATES.ENTERING_SETTLE
    )
  }

  isConcealed() {
    return this.state === HEAVY_CURTAINS_STATES.CONCEALED
  }

  isExiting() {
    return (
      this.state === HEAVY_CURTAINS_STATES.EXITING_PREPARE ||
      this.state === HEAVY_CURTAINS_STATES.EXITING_SWEEP_CURTAIN ||
      this.state === HEAVY_CURTAINS_STATES.EXITING_STEP_OUT ||
      this.state === HEAVY_CURTAINS_STATES.EXITING_STAND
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
        urgency: HEAVY_CURTAINS_EXIT_URGENCIES.FAST,
        nearestEnemyDistance: Infinity,
        reason: 'forced',
      }
    }

    const engine = this.engine
    const maze = engine?._currentMaze
    const enemies = engine?.enemyManager?.getEnemies?.() || []
    const refPos = spot?.entryAnchor || spot?.worldPos || engine?._playerWorldPos
    if (!refPos || enemies.length === 0) {
      return {
        urgency: HEAVY_CURTAINS_EXIT_URGENCIES.CAUTIOUS,
        nearestEnemyDistance: Infinity,
        reason: 'no_enemies',
      }
    }

    let nearestDist = Infinity
    let threateningEnemyId = null
    let threatRange = HEAVY_CURTAINS_TIMINGS.enemyThreatRadius

    for (let i = 0; i < enemies.length; i += 1) {
      const enemy = enemies[i]
      if (!enemy || enemy.isDisposed || !enemy.worldPos) continue
      const dist = Math.hypot(enemy.worldPos.x - refPos.x, enemy.worldPos.z - refPos.z)
      if (dist < nearestDist) nearestDist = dist

      const isChase = enemy.state === ENEMY_STATES.CHASE || enemy.state === ENEMY_STATES.ATTACK
      const curThreat = isChase ? HEAVY_CURTAINS_TIMINGS.enemyChaseThreatRadius : threatRange

      if (dist <= curThreat || (dist <= HEAVY_CURTAINS_TIMINGS.enemySightThreatRadius && maze && hasLineOfSightInMaze(enemy.worldPos.x, enemy.worldPos.z, refPos.x, refPos.z, maze))) {
        threateningEnemyId = enemy.id || `enemy-${i}`
      }
    }

    if (threateningEnemyId) {
      return {
        urgency: HEAVY_CURTAINS_EXIT_URGENCIES.FAST,
        nearestEnemyDistance: nearestDist,
        reason: 'enemy_threat',
      }
    }

    return {
      urgency: HEAVY_CURTAINS_EXIT_URGENCIES.CAUTIOUS,
      nearestEnemyDistance: nearestDist,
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
            typeof spotOrDescriptor === 'string' ? spotOrDescriptor : spotOrDescriptor?.id
          ) || null
    if (!spot || spot.type !== HIDING_SPOT_TYPES.HEAVY_INDUSTRIAL_CURTAINS || spot.isDisposed) {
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
    this._cutawayOpacity = 1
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

    this._approachPos.x = spot.entryAnchor.x
    this._approachPos.y = 0
    this._approachPos.z = spot.entryAnchor.z

    this._thresholdPos.x = spot.entryAnchor.x
    this._thresholdPos.y = 0
    this._thresholdPos.z = spot.entryAnchor.z - 0.2

    this._interiorPos.x = spot.interiorAnchor.x
    this._interiorPos.y = spot.interiorAnchor.y || 0
    this._interiorPos.z = spot.interiorAnchor.z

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
    this._startLookYaw = Number.isFinite(rigYaw) ? normalizeAngle(rigYaw) : this._startYaw
    this._startPitch = Number.isFinite(rigPitch) ? rigPitch : 0

    // spot.wallYaw looks inward along local -Z toward the curtains and backing wall;
    // spot.wallYaw + Math.PI looks outward along local +Z from behind the curtains into the corridor.
    this._facingIntoCurtainsYaw = normalizeAngle(spot.wallYaw)
    this._facingCorridorYaw = normalizeAngle(spot.wallYaw + Math.PI)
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
      this.engine._motionSample.moved = true
      this.engine._motionSample.isSprinting = false
      this.engine._motionSample.actualSpeed = 1.15
    }
    this.engine._isSprintingThisTick = false
    this.engine._isTraversingPipe = false
    this.engine._playerVerticalVelocity = 0
    this.engine._playerGrounded = true

    this._enterPhase(HEAVY_CURTAINS_STATES.ENTERING_APPROACH, HEAVY_CURTAINS_TIMINGS.enterApproachSec)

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
      HIDING_SPOT_TYPES.HEAVY_INDUSTRIAL_CURTAINS,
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
      return { handled: false, action: null, reason: 'not_in_heavy_curtains' }
    }
    if (this.isEntering()) {
      if (forced) {
        this.cancel({ immediate: true, reason: 'forced_during_entry', placeAtEntry: true })
        return {
          handled: true,
          action: 'cancel',
          interactableKind: 'hiding_spot',
          spotType: HIDING_SPOT_TYPES.HEAVY_INDUSTRIAL_CURTAINS,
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

    const exitRes = this.engine.hidingSpotManager?.isPlayerHiding?.()
      ? this.engine.hidingSpotManager.exitActiveSpot({ forced: this._forcedExit })
      : {
          handled: true,
          action: 'exit',
          forced: this._forcedExit,
          spotType: spot.type,
          exitAnchor: { ...spot.entryAnchor },
          outwardYaw: this._facingCorridorYaw,
          soundRange: this._forcedExit ? spot.config.ejectSoundRange : spot.config.exitSoundRange,
          subtitle: this._forcedExit ? spot.config.subtitles.eject : spot.config.subtitles.exit,
          spot: spot.getStatusSnapshot(),
        }

    this._lastExitMeta = exitRes
    spot.setCollidersSuppressed(true)
    this.engine._syncHidingSpotColliders?.()

    const camPose = spot.getCameraPose()
    if (this.engine.cameraRig && camPose) {
      this.engine.cameraRig.setHidingState({
        ...camPose,
        transitionOnly: true,
      })
      this._syncCameraHidingHeights(1)
    }

    const isFast = this.exitUrgency === HEAVY_CURTAINS_EXIT_URGENCIES.FAST
    const prepDur = isFast ? HEAVY_CURTAINS_TIMINGS.fastExitPrepareSec : HEAVY_CURTAINS_TIMINGS.cautiousExitPrepareSec
    this._enterPhase(HEAVY_CURTAINS_STATES.EXITING_PREPARE, prepDur)

    if (exitRes?.soundRange > 0) {
      this.engine.emitSound?.(
        spot.entryAnchor,
        this.exitUrgency === HEAVY_CURTAINS_EXIT_URGENCIES.CAUTIOUS
          ? exitRes.soundRange * 0.72
          : exitRes.soundRange,
        this._forcedExit ? 0.9 : 0.6
      )
    }
    this.engine.audioEngine?.onHidingInteraction?.(
      this._forcedExit ? 'eject' : 'exit',
      HIDING_SPOT_TYPES.HEAVY_INDUSTRIAL_CURTAINS,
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
    }
  }

  cancel({ immediate = true, reason = 'cancel', placeAtEntry = false } = {}) {
    void immediate
    void reason
    const spot = this._spot
    const wasActive = this.isActive()
    if (
      this.engine?.hidingSpotManager?.isPlayerHiding?.() &&
      this.engine.hidingSpotManager.getActiveSpot()?.type === HIDING_SPOT_TYPES.HEAVY_INDUSTRIAL_CURTAINS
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
        this._applyPlayerTransform(
          spot.entryAnchor.x,
          0,
          spot.entryAnchor.z,
          this._facingCorridorYaw,
          null,
          null,
          0
        )
      }
    }

    this.state = HEAVY_CURTAINS_STATES.IDLE
    this.exitUrgency = HEAVY_CURTAINS_EXIT_URGENCIES.CAUTIOUS
    this._spot = null
    this._phaseElapsed = 0
    this._phaseDuration = 0
    this._cutawayOpacity = 1
    this._curtainRight = 0
    this._curtainRightVel = 0
    this._curtainLeft = 0
    this._curtainLeftVel = 0
    this._curtainForward = 0
    this._curtainForwardVel = 0
    this._curtainPendulum = 0
    this._curtainPendulumVel = 0
    this._forcedExit = false
    this._resetAnimPayload()

    const engine = this.engine
    if (wasActive && engine) {
      if (engine._motionSample) {
        engine._motionSample.heavyCurtains = null
        engine._motionSample.moved = false
        engine._motionSample.actualSpeed = 0
      }
      engine._playerAnimator?.clearHeavyCurtainsState?.()
      engine._syncHidingSpotColliders?.()
      if (engine.cameraRig) {
        if (
          engine.cameraRig.getHidingState?.()?.spotType ===
          HIDING_SPOT_TYPES.HEAVY_INDUSTRIAL_CURTAINS
        ) {
          engine.cameraRig.clearHidingState()
        }
        if (placeAtEntry && spot?.entryAnchor) {
          engine.cameraRig.setPlayerPosition(spot.entryAnchor.x, 0, spot.entryAnchor.z)
          engine.cameraRig.setLookDirection(this._facingCorridorYaw, 0)
        }
      }
      engine.syncPlayerVisibility?.()
      engine._notifyStealthChange?.(true)
    }
    return wasActive
  }

  handleDamage({ lethal = false } = {}) {
    if (this.isDisposed || !this.isActive()) return
    if (lethal || this.isConcealed() || this.isExiting()) {
      this.startExit({ forced: true })
    } else {
      this.cancel({ immediate: true, reason: 'damage_during_entry', placeAtEntry: true })
    }
  }

  reset() {
    return this.cancel({ immediate: true, reason: 'reset', placeAtEntry: false })
  }

  dispose() {
    if (this.isDisposed) return
    this.isDisposed = true
    this.reset()
    this.engine = null
  }

  _enterPhase(nextState, durationSec) {
    this.state = nextState
    this._phaseElapsed = 0
    this._phaseDuration = Math.max(0.01, durationSec)
  }

  _escalateExitToFast() {
    this.exitUrgency = HEAVY_CURTAINS_EXIT_URGENCIES.FAST
    if (this.state === HEAVY_CURTAINS_STATES.EXITING_PREPARE) {
      this._enterPhase(HEAVY_CURTAINS_STATES.EXITING_PREPARE, HEAVY_CURTAINS_TIMINGS.fastExitPrepareSec)
    } else if (this.state === HEAVY_CURTAINS_STATES.EXITING_SWEEP_CURTAIN) {
      this._enterPhase(HEAVY_CURTAINS_STATES.EXITING_SWEEP_CURTAIN, HEAVY_CURTAINS_TIMINGS.fastExitSweepSec)
    } else if (this.state === HEAVY_CURTAINS_STATES.EXITING_STEP_OUT) {
      this._enterPhase(HEAVY_CURTAINS_STATES.EXITING_STEP_OUT, HEAVY_CURTAINS_TIMINGS.fastExitStepOutSec)
    } else if (this.state === HEAVY_CURTAINS_STATES.EXITING_STAND) {
      this._enterPhase(HEAVY_CURTAINS_STATES.EXITING_STAND, HEAVY_CURTAINS_TIMINGS.fastExitStandSec)
    }
  }

  _resetAnimPayload() {
    this._animPayload.mode = HEAVY_CURTAINS_ANIM_MODES.NONE
    this._animPayload.progress = 0
    this._animPayload.urgency = HEAVY_CURTAINS_EXIT_URGENCIES.CAUTIOUS
    this._animPayload.crouch = 0
    this._animPayload.reach = 0
    this._animPayload.sweep = 0
    this._animPayload.turn = 0
    this._animPayload.settle = 0
    this._animPayload.headScan = 0
    this._animPayload.breathPhase = 0
    this._animPayload.approachMove = 0
    this._animPayload.curtainSweepRight = 0
    this._animPayload.curtainSweepLeft = 0
    this._animPayload.curtainForwardPush = 0
    this._animPayload.curtainPendulum = 0
    this._animPayload.curtainCutawayOpacity = 1
  }

  getAnimatorPayload() {
    if (!this.isActive()) return null
    this._animPayload.curtainSweepRight = this._curtainRight
    this._animPayload.curtainSweepLeft = this._curtainLeft
    this._animPayload.curtainForwardPush = this._curtainForward
    this._animPayload.curtainPendulum = this._curtainPendulum
    this._animPayload.curtainCutawayOpacity = this._cutawayOpacity
    return this._animPayload
  }

  _syncCameraHidingHeights(progress) {
    const engine = this.engine
    if (!engine || !engine.cameraRig) return
    const rig = engine.cameraRig
    const camCfg = this._spot?.config?.cameraPose
    const baseEye = Number.isFinite(rig.config?.eyeHeight) ? rig.config.eyeHeight : 1.65
    const baseFollowH = Number.isFinite(rig.config?.followHeight) ? rig.config.followHeight : 2.2
    const baseFollowD = Number.isFinite(rig.config?.followDistance) ? rig.config.followDistance : 2.2
    const baseFreeLookH = Number.isFinite(rig.config?.freeLookTargetHeight)
      ? rig.config.freeLookTargetHeight
      : 1.05
    const c = clamp(progress, 0, 1)

    const targetEye = Number.isFinite(camCfg?.eyeHeight) ? camCfg.eyeHeight : 1.32
    const targetFollowH = Number.isFinite(camCfg?.tpFollowHeight) ? camCfg.tpFollowHeight : 1.58
    const targetFollowD = Number.isFinite(camCfg?.tpFollowDistance) ? camCfg.tpFollowDistance : 1.65
    const targetFreeLookH = Number.isFinite(camCfg?.freeLookTargetHeight) ? camCfg.freeLookTargetHeight : 1.0
    const targetViewH = Number.isFinite(camCfg?.tpViewHeight) ? camCfg.tpViewHeight : targetFollowH
    const targetViewTargetH = Number.isFinite(camCfg?.tpViewTargetHeight)
      ? camCfg.tpViewTargetHeight
      : targetFreeLookH
    const targetViewD = Number.isFinite(camCfg?.tpViewDistance) ? camCfg.tpViewDistance : targetFollowD
    const targetViewSide = Number.isFinite(camCfg?.tpViewSideOffset) ? camCfg.tpViewSideOffset : 0.36

    rig.updateHidingPoseHeights(
      lerp(baseEye, targetEye, c),
      lerp(baseFollowH, targetFollowH, c),
      lerp(baseFollowD, targetFollowD, c),
      lerp(baseFreeLookH, targetFreeLookH, c),
      lerp(baseFollowH, targetViewH, c),
      lerp(baseFreeLookH, targetViewTargetH, c),
      lerp(baseFollowD, targetViewD, c),
      lerp(0, targetViewSide, c)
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
    const omega = driven ? 21.0 : fastSettle ? 16.5 : 13.0
    const zeta = driven ? 0.85 : fastSettle ? 0.65 : 0.52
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
          const curPitch = engine.cameraRig.getLookDirection?.()?.pitch || 0
          const targetPitch =
            fpCameraPitch !== null
              ? fpCameraPitch
              : curPitch * (dt > 0 ? Math.exp(-8 * dt) : 0.88)
          engine.cameraRig.setLookDirection(fpCameraYaw, targetPitch)
        }
      } else if (engine.cameraRig.isFreeLookActive?.()) {
        engine.cameraRig.setCharacterYaw?.(bodyYaw)
      } else if (fpCameraYaw !== null) {
        const curPitch = engine.cameraRig.getLookDirection?.()?.pitch || 0
        const targetPitch = fpCameraPitch !== null ? fpCameraPitch * 0.5 : curPitch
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

    this.state = HEAVY_CURTAINS_STATES.CONCEALED
    this._phaseElapsed = 0
    this._phaseDuration = 0

    // Preserve spring continuity across settle->concealed boundary at the central peep opening
    spot.setExternalCurtainState({
      sweepRight: this._curtainRight,
      sweepLeft: this._curtainLeft,
      forwardPush: this._curtainForward,
      pendulum: this._curtainPendulum,
    })

    const isThirdPerson = this._isThirdPerson()
    this._cutawayOpacity = isThirdPerson ? HEAVY_CURTAINS_TP_CUTAWAY_OPACITY : 1
    spot.setCurtainCutawayOpacity(this._cutawayOpacity)

    this._animPayload.mode = HEAVY_CURTAINS_ANIM_MODES.CONCEALED
    this._animPayload.progress = 1
    this._animPayload.urgency = HEAVY_CURTAINS_EXIT_URGENCIES.CAUTIOUS
    this._animPayload.crouch = 0.15
    this._animPayload.reach = 0
    this._animPayload.sweep = 0
    this._animPayload.turn = 1
    this._animPayload.settle = 1
    this._animPayload.headScan = 0
    this._animPayload.breathPhase = this._breathPhase
    this._animPayload.approachMove = 0

    this._applyPlayerTransform(
      this._interiorPos.x,
      this._interiorPos.y,
      this._interiorPos.z,
      this._facingCorridorYaw,
      null,
      null,
      1
    )

    if (engine.cameraRig) {
      engine.cameraRig.setHidingState({
        ...spot.getCameraPose(),
        centerYaw: this._facingCorridorYaw,
      })
      if (isThirdPerson && engine.cameraRig.isFreeLookActive?.()) {
        engine.cameraRig.setCharacterYaw?.(this._facingCorridorYaw)
      } else {
        engine.cameraRig.setLookDirection(this._facingCorridorYaw, -0.02)
      }
      this._syncCameraHidingHeights(1)
    }

    if (!this._entrySoundEmitted && enterRes.soundRange > 0) {
      this._entrySoundEmitted = true
      engine.emitSound?.(this._interiorPos, enterRes.soundRange, 0.5)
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
      this._approachPos.x,
      0,
      this._approachPos.z,
      this._facingCorridorYaw,
      null,
      null,
      0
    )

    this.state = HEAVY_CURTAINS_STATES.IDLE
    this._spot = null
    this._phaseElapsed = 0
    this._phaseDuration = 0
    this._cutawayOpacity = 1
    this._curtainRight = 0
    this._curtainRightVel = 0
    this._curtainLeft = 0
    this._curtainLeftVel = 0
    this._curtainForward = 0
    this._curtainForwardVel = 0
    this._curtainPendulum = 0
    this._curtainPendulumVel = 0
    this._forcedExit = false
    this._lastExitMeta = null
    this._resetAnimPayload()

    if (engine) {
      if (engine._motionSample) {
        engine._motionSample.heavyCurtains = null
        engine._motionSample.moved = false
        engine._motionSample.actualSpeed = 0
      }
      engine._playerAnimator?.clearHeavyCurtainsState?.()
      engine._syncHidingSpotColliders?.()
      if (engine.cameraRig) {
        engine.cameraRig.clearHidingState()
        engine.cameraRig.setPlayerPosition(this._approachPos.x, 0, this._approachPos.z)
        if (this._isThirdPerson() && engine.cameraRig.isFreeLookActive?.()) {
          engine.cameraRig.setCharacterYaw?.(this._facingCorridorYaw)
        } else {
          engine.cameraRig.setLookDirection(this._facingCorridorYaw, 0)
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

  update(dt = 0) {
    if (this.isDisposed || !this.isActive() || !this._spot || !this.engine) {
      return this._setUpdateResult(false)
    }

    const engine = this.engine
    const spot = this._spot
    const isThirdPerson = this._isThirdPerson()

    const isTranslating =
      this.state === HEAVY_CURTAINS_STATES.ENTERING_APPROACH ||
      this.state === HEAVY_CURTAINS_STATES.ENTERING_WALK_THROUGH ||
      this.state === HEAVY_CURTAINS_STATES.EXITING_STEP_OUT

    if (engine._motionSample) {
      engine._motionSample.moved = isTranslating
      engine._motionSample.isSprinting = false
      engine._motionSample.actualSpeed = isTranslating ? 1.15 : 0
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

    this._breathPhase = (this._breathPhase + dt * 2.8) % (Math.PI * 2)

    // --- CONCEALED INSIDE HEAVY CURTAINS ---
    if (this.state === HEAVY_CURTAINS_STATES.CONCEALED) {
      if (!spot.isOccupied) {
        this.cancel({ immediate: true, reason: 'external_exit' })
        return this._setUpdateResult(false)
      }

      // Maintain narrow central peep separation (0.14m opening between middle strips)
      this._stepCurtainSpring(
        HEAVY_CURTAINS_CONCEALED_PEEP_SWEEP,
        HEAVY_CURTAINS_CONCEALED_PEEP_SWEEP,
        0.02,
        Math.sin(this._breathPhase * 0.7) * 0.012,
        dt,
        false
      )

      const targetCutaway = isThirdPerson ? HEAVY_CURTAINS_TP_CUTAWAY_OPACITY : 1
      const cutawayAlpha = dt > 0 ? 1 - Math.exp(-16 * dt) : 1
      this._cutawayOpacity += (targetCutaway - this._cutawayOpacity) * cutawayAlpha
      if (Math.abs(targetCutaway - this._cutawayOpacity) < 0.005) {
        this._cutawayOpacity = targetCutaway
      }
      spot.setCurtainCutawayOpacity(this._cutawayOpacity)

      this._applyPlayerTransform(
        this._interiorPos.x,
        this._interiorPos.y,
        this._interiorPos.z,
        this._facingCorridorYaw,
        null,
        null,
        1,
        dt
      )

      this._animPayload.mode = HEAVY_CURTAINS_ANIM_MODES.CONCEALED
      this._animPayload.progress = 1
      this._animPayload.urgency = HEAVY_CURTAINS_EXIT_URGENCIES.CAUTIOUS
      this._animPayload.crouch = 0.15
      this._animPayload.reach = 0
      this._animPayload.sweep = 0
      this._animPayload.turn = 1
      this._animPayload.settle = 1
      this._animPayload.headScan = 0
      this._animPayload.breathPhase = this._breathPhase
      this._animPayload.approachMove = 0

      return this._setUpdateResult(true)
    }

    if (
      this.isExiting() &&
      this.exitUrgency === HEAVY_CURTAINS_EXIT_URGENCIES.CAUTIOUS
    ) {
      const recheck = this.evaluateExitUrgency(spot, { forced: false })
      if (recheck.urgency === HEAVY_CURTAINS_EXIT_URGENCIES.FAST) {
        this._escalateExitToFast()
      }
    }

    this._phaseElapsed += dt
    const t = clamp(this._phaseElapsed / Math.max(0.01, this._phaseDuration), 0, 1)

    // --- ENTRY SEQUENCE ---
    if (this.state === HEAVY_CURTAINS_STATES.ENTERING_APPROACH) {
      const posT = easeOutCubic(t)
      const px = lerp(this._startPos.x, this._approachPos.x, posT)
      const py = lerp(this._startPos.y, 0, posT)
      const pz = lerp(this._startPos.z, this._approachPos.z, posT)
      const yaw = lerpAngle(this._startYaw, this._facingIntoCurtainsYaw, posT)
      const fpYaw = lerpAngle(this._startLookYaw, this._facingIntoCurtainsYaw, posT)

      this._applyPlayerTransform(px, py, pz, yaw, fpYaw, -0.02, 0, dt)
      this._stepCurtainSpring(0, 0, 0, Math.sin(t * Math.PI) * 0.015, dt, true)

      this._animPayload.mode = HEAVY_CURTAINS_ANIM_MODES.APPROACH
      this._animPayload.progress = t
      this._animPayload.urgency = HEAVY_CURTAINS_EXIT_URGENCIES.CAUTIOUS
      this._animPayload.crouch = 0
      this._animPayload.reach = 0
      this._animPayload.sweep = 0
      this._animPayload.turn = 0
      this._animPayload.settle = 0
      this._animPayload.headScan = 0
      this._animPayload.breathPhase = this._breathPhase
      this._animPayload.approachMove = 1 - posT * 0.5

      if (this._phaseElapsed >= this._phaseDuration) {
        this._enterPhase(HEAVY_CURTAINS_STATES.ENTERING_REACH_CURTAIN, HEAVY_CURTAINS_TIMINGS.enterReachSec)
      }
      return this._setUpdateResult(true)
    }

    if (this.state === HEAVY_CURTAINS_STATES.ENTERING_REACH_CURTAIN) {
      const reachT = smoothstep01(t)
      const poseProgress = lerp(0, 0.12, reachT)

      this._applyPlayerTransform(
        this._approachPos.x,
        0,
        this._approachPos.z,
        this._facingIntoCurtainsYaw,
        this._facingIntoCurtainsYaw,
        -0.03,
        poseProgress,
        dt
      )
      this._stepCurtainSpring(
        0.16 * reachT,
        0.16 * reachT,
        0.08 * reachT,
        0.03 * reachT,
        dt,
        true
      )

      this._animPayload.mode = HEAVY_CURTAINS_ANIM_MODES.REACH
      this._animPayload.progress = t
      this._animPayload.urgency = HEAVY_CURTAINS_EXIT_URGENCIES.CAUTIOUS
      this._animPayload.crouch = 0.05 * reachT
      this._animPayload.reach = reachT
      this._animPayload.sweep = 0.1 * reachT
      this._animPayload.turn = 0
      this._animPayload.settle = 0
      this._animPayload.headScan = 0
      this._animPayload.breathPhase = this._breathPhase
      this._animPayload.approachMove = 0

      if (this._phaseElapsed >= this._phaseDuration) {
        this._enterPhase(HEAVY_CURTAINS_STATES.ENTERING_SWEEP_CURTAIN, HEAVY_CURTAINS_TIMINGS.enterSweepSec)
      }
      return this._setUpdateResult(true)
    }

    if (this.state === HEAVY_CURTAINS_STATES.ENTERING_SWEEP_CURTAIN) {
      const sweepT = smoothstep01(t)
      const poseProgress = lerp(0.12, 0.32, sweepT)

      this._applyPlayerTransform(
        this._approachPos.x,
        0,
        this._approachPos.z,
        this._facingIntoCurtainsYaw,
        this._facingIntoCurtainsYaw,
        -0.03,
        poseProgress,
        dt
      )
      this._stepCurtainSpring(
        lerp(0.16, 0.92, sweepT),
        lerp(0.16, 0.88, sweepT),
        lerp(0.08, 0.35, sweepT),
        0.06 * Math.sin(sweepT * Math.PI),
        dt,
        true
      )
      this._cutawayOpacity = isThirdPerson
        ? lerp(1, HEAVY_CURTAINS_TP_CUTAWAY_OPACITY, sweepT * 0.5)
        : 1
      spot.setCurtainCutawayOpacity(this._cutawayOpacity)

      this._animPayload.mode = HEAVY_CURTAINS_ANIM_MODES.SWEEP
      this._animPayload.progress = t
      this._animPayload.urgency = HEAVY_CURTAINS_EXIT_URGENCIES.CAUTIOUS
      this._animPayload.crouch = 0.08
      this._animPayload.reach = 1.0
      this._animPayload.sweep = lerp(0.1, 0.95, sweepT)
      this._animPayload.turn = 0
      this._animPayload.settle = 0
      this._animPayload.headScan = 0
      this._animPayload.breathPhase = this._breathPhase
      this._animPayload.approachMove = 0

      if (this._phaseElapsed >= this._phaseDuration) {
        this._enterPhase(HEAVY_CURTAINS_STATES.ENTERING_WALK_THROUGH, HEAVY_CURTAINS_TIMINGS.enterWalkThroughSec)
      }
      return this._setUpdateResult(true)
    }

    if (this.state === HEAVY_CURTAINS_STATES.ENTERING_WALK_THROUGH) {
      const walkT = easeOutCubic(t)
      const px = lerp(this._approachPos.x, this._interiorPos.x, walkT)
      const pz = lerp(this._approachPos.z, this._interiorPos.z, walkT)
      const crouch = lerp(0.08, 0.15, walkT)
      const preTurnT = smoothstep01(clamp((t - 0.65) / 0.35, 0, 1)) * 0.25
      const bodyYaw = lerpAngle(
        this._facingIntoCurtainsYaw,
        this._facingCorridorYaw,
        preTurnT
      )
      const fpYaw = lerpAngle(
        this._facingIntoCurtainsYaw,
        this._facingCorridorYaw,
        preTurnT
      )
      const poseProgress = lerp(0.32, 0.68, smoothstep01(t))

      this._applyPlayerTransform(px, 0, pz, bodyYaw, fpYaw, -0.02, poseProgress, dt)
      this._stepCurtainSpring(
        lerp(0.92, 0.32, walkT),
        lerp(0.88, 0.30, walkT),
        lerp(0.35, 0.12, walkT),
        0.04 * (1 - walkT),
        dt,
        t < 0.72
      )
      this._cutawayOpacity = isThirdPerson
        ? lerp(
            lerp(1, HEAVY_CURTAINS_TP_CUTAWAY_OPACITY, 0.5),
            HEAVY_CURTAINS_TP_CUTAWAY_OPACITY,
            walkT
          )
        : 1
      spot.setCurtainCutawayOpacity(this._cutawayOpacity)

      this._animPayload.mode = HEAVY_CURTAINS_ANIM_MODES.WALK_THROUGH
      this._animPayload.progress = t
      this._animPayload.urgency = HEAVY_CURTAINS_EXIT_URGENCIES.CAUTIOUS
      this._animPayload.crouch = crouch
      this._animPayload.reach = 0.8
      this._animPayload.sweep = lerp(0.95, 0.65, walkT)
      this._animPayload.turn = 0.2 * walkT
      this._animPayload.settle = 0.1 * walkT
      this._animPayload.headScan = 0
      this._animPayload.breathPhase = this._breathPhase
      this._animPayload.approachMove = 0.5 * (1 - walkT)

      if (this._phaseElapsed >= this._phaseDuration) {
        this._enterPhase(HEAVY_CURTAINS_STATES.ENTERING_TURN_ADJUST, HEAVY_CURTAINS_TIMINGS.enterTurnAdjustSec)
      }
      return this._setUpdateResult(true)
    }

    if (this.state === HEAVY_CURTAINS_STATES.ENTERING_TURN_ADJUST) {
      const turnT = smoothstep01(t)
      const turnBlend = lerp(0.25, 1.0, turnT)
      const bodyYaw = lerpAngle(
        this._facingIntoCurtainsYaw,
        this._facingCorridorYaw,
        turnBlend
      )
      const fpYaw = lerpAngle(
        this._facingIntoCurtainsYaw,
        this._facingCorridorYaw,
        turnBlend
      )
      const poseProgress = lerp(0.68, 0.88, turnT)

      this._applyPlayerTransform(
        this._interiorPos.x,
        this._interiorPos.y,
        this._interiorPos.z,
        bodyYaw,
        fpYaw,
        -0.02,
        poseProgress,
        dt
      )
      this._stepCurtainSpring(
        lerp(0.32, HEAVY_CURTAINS_CONCEALED_PEEP_SWEEP, turnT),
        lerp(0.30, HEAVY_CURTAINS_CONCEALED_PEEP_SWEEP, turnT),
        lerp(0.12, 0.03, turnT),
        0.02 * (1 - turnT),
        dt,
        false
      )
      this._cutawayOpacity = isThirdPerson ? HEAVY_CURTAINS_TP_CUTAWAY_OPACITY : 1
      spot.setCurtainCutawayOpacity(this._cutawayOpacity)

      this._animPayload.mode = HEAVY_CURTAINS_ANIM_MODES.TURN_ADJUST
      this._animPayload.progress = t
      this._animPayload.urgency = HEAVY_CURTAINS_EXIT_URGENCIES.CAUTIOUS
      this._animPayload.crouch = 0.15
      this._animPayload.reach = 0.3 * (1 - turnT)
      this._animPayload.sweep = lerp(0.65, 0.15, turnT)
      this._animPayload.turn = lerp(0.2, 0.85, turnT)
      this._animPayload.settle = lerp(0.1, 0.5, turnT)
      this._animPayload.headScan = Math.sin(t * Math.PI) * 0.12
      this._animPayload.breathPhase = this._breathPhase
      this._animPayload.approachMove = 0

      if (this._phaseElapsed >= this._phaseDuration) {
        this._enterPhase(HEAVY_CURTAINS_STATES.ENTERING_SETTLE, HEAVY_CURTAINS_TIMINGS.enterSettleSec)
      }
      return this._setUpdateResult(true)
    }

    if (this.state === HEAVY_CURTAINS_STATES.ENTERING_SETTLE) {
      const settleT = smoothstep01(t)
      const poseProgress = lerp(0.88, 1.0, settleT)

      this._applyPlayerTransform(
        this._interiorPos.x,
        this._interiorPos.y,
        this._interiorPos.z,
        this._facingCorridorYaw,
        this._facingCorridorYaw,
        -0.02,
        poseProgress,
        dt
      )
      this._stepCurtainSpring(
        HEAVY_CURTAINS_CONCEALED_PEEP_SWEEP,
        HEAVY_CURTAINS_CONCEALED_PEEP_SWEEP,
        0.02,
        0.01 * (1 - settleT),
        dt,
        false,
        true
      )
      this._cutawayOpacity = isThirdPerson ? HEAVY_CURTAINS_TP_CUTAWAY_OPACITY : 1
      spot.setCurtainCutawayOpacity(this._cutawayOpacity)

      this._animPayload.mode = HEAVY_CURTAINS_ANIM_MODES.SETTLE
      this._animPayload.progress = t
      this._animPayload.urgency = HEAVY_CURTAINS_EXIT_URGENCIES.CAUTIOUS
      this._animPayload.crouch = 0.15
      this._animPayload.reach = 0
      this._animPayload.sweep = lerp(0.15, 0, settleT)
      this._animPayload.turn = 1.0
      this._animPayload.settle = lerp(0.5, 1.0, settleT)
      this._animPayload.headScan = 0
      this._animPayload.breathPhase = this._breathPhase
      this._animPayload.approachMove = 0

      if (this._phaseElapsed >= this._phaseDuration) {
        this._commitConcealedState()
      }
      return this._setUpdateResult(true)
    }

    // --- EXIT SEQUENCE ---
    const isFast = this.exitUrgency === HEAVY_CURTAINS_EXIT_URGENCIES.FAST

    if (this.state === HEAVY_CURTAINS_STATES.EXITING_PREPARE) {
      const prepT = smoothstep01(t)
      const crouch = lerp(0.15, 0.1, prepT)
      const poseProgress = lerp(1.0, 0.82, prepT)

      this._applyPlayerTransform(
        this._interiorPos.x,
        this._interiorPos.y,
        this._interiorPos.z,
        this._facingCorridorYaw,
        this._facingCorridorYaw,
        lerp(-0.02, 0, prepT),
        poseProgress,
        dt
      )
      this._stepCurtainSpring(
        lerp(HEAVY_CURTAINS_CONCEALED_PEEP_SWEEP, 0.24, prepT),
        lerp(HEAVY_CURTAINS_CONCEALED_PEEP_SWEEP, 0.24, prepT),
        lerp(0.02, 0.08, prepT),
        0,
        dt,
        true
      )
      this._cutawayOpacity = isThirdPerson ? HEAVY_CURTAINS_TP_CUTAWAY_OPACITY : 1
      spot.setCurtainCutawayOpacity(this._cutawayOpacity)

      this._animPayload.mode = HEAVY_CURTAINS_ANIM_MODES.EXIT_PREPARE
      this._animPayload.progress = t
      this._animPayload.urgency = this.exitUrgency
      this._animPayload.crouch = crouch
      this._animPayload.reach = 0.2 * prepT
      this._animPayload.sweep = 0.1 * prepT
      this._animPayload.turn = 1
      this._animPayload.settle = lerp(1, 0.4, prepT)
      this._animPayload.headScan = isFast ? 0 : Math.sin(t * Math.PI) * 0.15
      this._animPayload.breathPhase = this._breathPhase
      this._animPayload.approachMove = 0

      if (this._phaseElapsed >= this._phaseDuration) {
        const sweepDur = isFast ? HEAVY_CURTAINS_TIMINGS.fastExitSweepSec : HEAVY_CURTAINS_TIMINGS.cautiousExitSweepSec
        this._enterPhase(HEAVY_CURTAINS_STATES.EXITING_SWEEP_CURTAIN, sweepDur)
      }
      return this._setUpdateResult(true)
    }

    if (this.state === HEAVY_CURTAINS_STATES.EXITING_SWEEP_CURTAIN) {
      const sweepT = smoothstep01(t)
      const poseProgress = lerp(0.82, 0.55, sweepT)

      this._applyPlayerTransform(
        this._interiorPos.x,
        this._interiorPos.y,
        this._interiorPos.z,
        this._facingCorridorYaw,
        this._facingCorridorYaw,
        0,
        poseProgress,
        dt
      )
      this._stepCurtainSpring(
        lerp(0.24, 0.88, sweepT),
        lerp(0.24, 0.85, sweepT),
        lerp(0.08, 0.32, sweepT),
        0.05 * sweepT,
        dt,
        true
      )
      this._cutawayOpacity = isThirdPerson ? HEAVY_CURTAINS_TP_CUTAWAY_OPACITY : 1
      spot.setCurtainCutawayOpacity(this._cutawayOpacity)

      this._animPayload.mode = HEAVY_CURTAINS_ANIM_MODES.EXIT_SWEEP
      this._animPayload.progress = t
      this._animPayload.urgency = this.exitUrgency
      this._animPayload.crouch = 0.1
      this._animPayload.reach = 0.9
      this._animPayload.sweep = lerp(0.1, 0.9, sweepT)
      this._animPayload.turn = 1
      this._animPayload.settle = 0.2
      this._animPayload.headScan = 0
      this._animPayload.breathPhase = this._breathPhase
      this._animPayload.approachMove = 0

      if (this._phaseElapsed >= this._phaseDuration) {
        const stepDur = isFast ? HEAVY_CURTAINS_TIMINGS.fastExitStepOutSec : HEAVY_CURTAINS_TIMINGS.cautiousExitStepOutSec
        this._enterPhase(HEAVY_CURTAINS_STATES.EXITING_STEP_OUT, stepDur)
      }
      return this._setUpdateResult(true)
    }

    if (this.state === HEAVY_CURTAINS_STATES.EXITING_STEP_OUT) {
      const stepT = easeOutCubic(t)
      const px = lerp(this._interiorPos.x, this._approachPos.x, stepT)
      const pz = lerp(this._interiorPos.z, this._approachPos.z, stepT)
      const crouch = lerp(0.1, 0, stepT)
      const poseProgress = lerp(0.55, 0.15, stepT)

      this._applyPlayerTransform(
        px,
        0,
        pz,
        this._facingCorridorYaw,
        this._facingCorridorYaw,
        0,
        poseProgress,
        dt
      )
      this._stepCurtainSpring(
        lerp(0.88, 0.16, stepT),
        lerp(0.85, 0.16, stepT),
        lerp(0.32, 0.05, stepT),
        -0.04 * (1 - stepT),
        dt,
        t < 0.72
      )
      this._cutawayOpacity = isThirdPerson
        ? lerp(HEAVY_CURTAINS_TP_CUTAWAY_OPACITY, 1, stepT)
        : 1
      spot.setCurtainCutawayOpacity(this._cutawayOpacity)

      this._animPayload.mode = HEAVY_CURTAINS_ANIM_MODES.EXIT_STEP_OUT
      this._animPayload.progress = t
      this._animPayload.urgency = this.exitUrgency
      this._animPayload.crouch = crouch
      this._animPayload.reach = 0.5 * (1 - stepT)
      this._animPayload.sweep = lerp(0.9, 0.3, stepT)
      this._animPayload.turn = lerp(1, 0, stepT)
      this._animPayload.settle = 0
      this._animPayload.headScan = 0
      this._animPayload.breathPhase = this._breathPhase
      this._animPayload.approachMove = stepT

      if (this._phaseElapsed >= this._phaseDuration) {
        const standDur = isFast ? HEAVY_CURTAINS_TIMINGS.fastExitStandSec : HEAVY_CURTAINS_TIMINGS.cautiousExitStandSec
        this._enterPhase(HEAVY_CURTAINS_STATES.EXITING_STAND, standDur)
      }
      return this._setUpdateResult(true)
    }

    if (this.state === HEAVY_CURTAINS_STATES.EXITING_STAND) {
      const standT = smoothstep01(t)
      const poseProgress = lerp(0.15, 0, standT)

      this._applyPlayerTransform(
        this._approachPos.x,
        0,
        this._approachPos.z,
        this._facingCorridorYaw,
        this._facingCorridorYaw,
        0,
        poseProgress,
        dt
      )
      this._stepCurtainSpring(0, 0, 0, 0, dt, false, true)
      this._cutawayOpacity = 1
      spot.setCurtainCutawayOpacity(1)

      this._animPayload.mode = HEAVY_CURTAINS_ANIM_MODES.EXIT_STAND
      this._animPayload.progress = t
      this._animPayload.urgency = this.exitUrgency
      this._animPayload.crouch = 0
      this._animPayload.reach = 0
      this._animPayload.sweep = lerp(0.3, 0, standT)
      this._animPayload.turn = 0
      this._animPayload.settle = 0
      this._animPayload.headScan = 0
      this._animPayload.breathPhase = this._breathPhase
      this._animPayload.approachMove = 1 - standT * 0.5

      if (this._phaseElapsed >= this._phaseDuration) {
        this._finishExitSequence()
      }
      return this._setUpdateResult(true)
    }

    return this._setUpdateResult(false)
  }

  _setUpdateResult(active) {
    this._updateResult.active = active
    return this._updateResult
  }
}
