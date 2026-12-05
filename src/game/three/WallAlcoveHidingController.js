// Wall alcove hiding spot controller for Wraith, Phantom, and Revenant encounters
import { HIDING_SPOT_TYPES } from '../mechanics/hidingConfig.js'
import { hasLineOfSightInMaze } from '../world/gridCollision.js'
import { CAMERA_MODES } from './CameraRig.js'
import { ENEMY_STATES } from './EnemyAgent.js'
import { WALL_ALCOVE_ANIM_MODES } from './PlayerAnimator.js'

export { WALL_ALCOVE_ANIM_MODES }

export const WALL_ALCOVE_STATES = {
  IDLE: 'idle',
  ENTERING_APPROACH: 'entering_approach',
  ENTERING_ENTER: 'entering_enter',
  ENTERING_TURN_ADJUST: 'entering_turn_adjust',
  ENTERING_SETTLE: 'entering_settle',
  CONCEALED: 'concealed',
  EXITING_PREPARE: 'exiting_prepare',
  EXITING_STEP_OUT: 'exiting_step_out',
  EXITING_STAND: 'exiting_stand',
}

export const WALL_ALCOVE_EXIT_URGENCIES = {
  CAUTIOUS: 'cautious',
  FAST: 'fast',
}

export const WALL_ALCOVE_TIMINGS = {
  enterApproachSec: 0.42,
  enterEnterSec: 0.52,
  enterTurnAdjustSec: 0.22,
  enterSettleSec: 0.18,
  fastExitPrepareSec: 0.06,
  fastExitStepOutSec: 0.22,
  fastExitStandSec: 0.16,
  cautiousExitPrepareSec: 0.2,
  cautiousExitStepOutSec: 0.52,
  cautiousExitStandSec: 0.24,
  enemyThreatRadius: 6.2,
  enemyChaseThreatRadius: 8.2,
  enemySightThreatRadius: 7.5,
}

export const WALL_ALCOVE_CONCEALED_BODY_YAW_OFFSET = 0
export const WALL_ALCOVE_TP_CUTAWAY_OPACITY = 0.35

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



export class WallAlcoveHidingController {
  constructor(engine) {
    this.engine = engine
    this.isDisposed = false
    this.state = WALL_ALCOVE_STATES.IDLE
    this.exitUrgency = WALL_ALCOVE_EXIT_URGENCIES.CAUTIOUS

    this._spot = null
    this._phaseElapsed = 0
    this._phaseDuration = 0
    this._spottedEntering = false
    this._forcedExit = false
    this._lastExitMeta = null
    this._breathPhase = 0
    this._entrySoundEmitted = false
    this._cutawayOpacity = 1

    this._startPos = { x: 0, y: 0, z: 0 }
    this._approachPos = { x: 0, y: 0, z: 0 }
    this._interiorPos = { x: 0, y: 0, z: 0 }
    this._startYaw = 0
    this._startLookYaw = 0
    this._startPitch = 0
    this._facingWallYaw = 0
    this._facingOutwardYaw = 0
    this._concealedBodyYaw = 0
    this._exitStartYaw = 0
    this._currentBodyYaw = 0

    this._animPayload = {
      mode: WALL_ALCOVE_ANIM_MODES.NONE,
      progress: 0,
      urgency: WALL_ALCOVE_EXIT_URGENCIES.CAUTIOUS,
      crouch: 0,
      turn: 0,
      settle: 0,
      headScan: 0,
      breathPhase: 0,
      approachMove: 0,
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

  isActive() {
    return this.state !== WALL_ALCOVE_STATES.IDLE
  }

  isEntering() {
    return (
      this.state === WALL_ALCOVE_STATES.ENTERING_APPROACH ||
      this.state === WALL_ALCOVE_STATES.ENTERING_ENTER ||
      this.state === WALL_ALCOVE_STATES.ENTERING_TURN_ADJUST ||
      this.state === WALL_ALCOVE_STATES.ENTERING_SETTLE
    )
  }

  isConcealed() {
    return this.state === WALL_ALCOVE_STATES.CONCEALED
  }

  isExiting() {
    return (
      this.state === WALL_ALCOVE_STATES.EXITING_PREPARE ||
      this.state === WALL_ALCOVE_STATES.EXITING_STEP_OUT ||
      this.state === WALL_ALCOVE_STATES.EXITING_STAND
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
        urgency: WALL_ALCOVE_EXIT_URGENCIES.FAST,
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
        urgency: WALL_ALCOVE_EXIT_URGENCIES.CAUTIOUS,
        nearestEnemyDistance: Infinity,
        reason: 'no_enemies',
      }
    }

    let nearestDist = Infinity
    let threateningEnemyId = null
    let threatRange = WALL_ALCOVE_TIMINGS.enemyThreatRadius

    for (let i = 0; i < enemies.length; i += 1) {
      const enemy = enemies[i]
      if (!enemy || enemy.isDisposed || !enemy.worldPos) continue
      const dist = Math.hypot(enemy.worldPos.x - refPos.x, enemy.worldPos.z - refPos.z)
      if (dist < nearestDist) nearestDist = dist

      const isChase = enemy.state === ENEMY_STATES.CHASE || enemy.state === ENEMY_STATES.ATTACK
      const curThreat = isChase ? WALL_ALCOVE_TIMINGS.enemyChaseThreatRadius : threatRange

      if (dist <= curThreat || (dist <= WALL_ALCOVE_TIMINGS.enemySightThreatRadius && maze && hasLineOfSightInMaze(enemy.worldPos.x, enemy.worldPos.z, refPos.x, refPos.z, maze))) {
        threateningEnemyId = enemy.id || `enemy-${i}`
      }
    }

    if (threateningEnemyId) {
      return {
        urgency: WALL_ALCOVE_EXIT_URGENCIES.FAST,
        nearestEnemyDistance: nearestDist,
        reason: 'enemy_threat',
      }
    }

    return {
      urgency: WALL_ALCOVE_EXIT_URGENCIES.CAUTIOUS,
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
    if (!spot || spot.type !== HIDING_SPOT_TYPES.WALL_ALCOVE || spot.isDisposed) {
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

    this._startPos.x = playerPos.x
    this._startPos.y = playerPos.y || 0
    this._startPos.z = playerPos.z

    this._approachPos.x = spot.entryAnchor.x
    this._approachPos.y = 0
    this._approachPos.z = spot.entryAnchor.z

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

    this._facingWallYaw = normalizeAngle(spot.wallYaw)
    this._facingOutwardYaw = normalizeAngle(spot.wallYaw + Math.PI)
    this._concealedBodyYaw = normalizeAngle(
      this._facingOutwardYaw + WALL_ALCOVE_CONCEALED_BODY_YAW_OFFSET
    )
    this._exitStartYaw = this._concealedBodyYaw
    this._currentBodyYaw = this._startYaw

    spot.setCollidersSuppressed(true)
    this.engine._syncHidingSpotColliders?.()

    if (this.engine._motionSample) {
      this.engine._motionSample.moved = false
      this.engine._motionSample.isSprinting = false
      this.engine._motionSample.actualSpeed = 0
    }
    this.engine._isSprintingThisTick = false
    this.engine._isTraversingPipe = false
    this.engine._playerVerticalVelocity = 0
    this.engine._playerGrounded = true

    this._enterPhase(WALL_ALCOVE_STATES.ENTERING_APPROACH, WALL_ALCOVE_TIMINGS.enterApproachSec)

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
      HIDING_SPOT_TYPES.WALL_ALCOVE,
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
      return { handled: false, action: null, reason: 'not_in_wall_alcove' }
    }
    if (this.isEntering()) {
      if (forced) {
        this.cancel({ immediate: true, reason: 'forced_during_entry', placeAtEntry: true })
        return {
          handled: true,
          action: 'cancel',
          interactableKind: 'hiding_spot',
          spotType: HIDING_SPOT_TYPES.WALL_ALCOVE,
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
          outwardYaw: this._facingOutwardYaw,
          soundRange: this._forcedExit ? spot.config.ejectSoundRange : spot.config.exitSoundRange,
          subtitle: this._forcedExit ? spot.config.subtitles.eject : spot.config.subtitles.exit,
          spot: spot.getStatusSnapshot(),
        }

    this._lastExitMeta = exitRes
    this._exitStartYaw = normalizeAngle(
      Number.isFinite(this._currentBodyYaw)
        ? this._currentBodyYaw
        : this._concealedBodyYaw
    )
    spot.setCollidersSuppressed(true)
    this.engine._syncHidingSpotColliders?.()

    const camPose = spot.getCameraPose()
    if (this.engine.cameraRig && camPose) {
      this.engine.cameraRig.setHidingState({
        ...camPose,
        centerYaw: this._facingOutwardYaw,
        transitionOnly: true,
      })
      this._syncCameraHidingHeights(1)
    }

    const prepDur =
      this.exitUrgency === WALL_ALCOVE_EXIT_URGENCIES.FAST
        ? WALL_ALCOVE_TIMINGS.fastExitPrepareSec
        : WALL_ALCOVE_TIMINGS.cautiousExitPrepareSec
    this._enterPhase(WALL_ALCOVE_STATES.EXITING_PREPARE, prepDur)

    if (exitRes?.soundRange > 0) {
      this.engine.emitSound?.(
        spot.entryAnchor,
        this.exitUrgency === WALL_ALCOVE_EXIT_URGENCIES.CAUTIOUS
          ? exitRes.soundRange * 0.72
          : exitRes.soundRange,
        this._forcedExit ? 0.9 : 0.6
      )
    }
    this.engine.audioEngine?.onHidingInteraction?.(
      this._forcedExit ? 'eject' : 'exit',
      HIDING_SPOT_TYPES.WALL_ALCOVE,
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
      this.engine.hidingSpotManager.getActiveSpot()?.type === HIDING_SPOT_TYPES.WALL_ALCOVE
    ) {
      this.engine.hidingSpotManager.exitActiveSpot({ forced: true })
    }

    if (spot) {
      spot.setCollidersSuppressed(false)
      if (placeAtEntry && this.engine?._playerWorldPos && spot.entryAnchor) {
        this._applyPlayerTransform(
          spot.entryAnchor.x,
          0,
          spot.entryAnchor.z,
          this._facingOutwardYaw,
          null,
          null,
          0
        )
      }
    }

    this.state = WALL_ALCOVE_STATES.IDLE
    this._spot = null
    this._phaseElapsed = 0
    this._phaseDuration = 0
    this._cutawayOpacity = 1
    this._forcedExit = false
    this._resetAnimPayload()

    const engine = this.engine
    if (wasActive && engine) {
      if (engine._motionSample) {
        engine._motionSample.wallAlcove = null
      }
      engine._playerAnimator?.clearWallAlcoveState?.()
      engine._syncHidingSpotColliders?.()
      if (engine.cameraRig) {
        if (engine.cameraRig.getHidingState?.()?.spotType === HIDING_SPOT_TYPES.WALL_ALCOVE) {
          engine.cameraRig.clearHidingState()
        }
        if (placeAtEntry && spot?.entryAnchor) {
          engine.cameraRig.setPlayerPosition(spot.entryAnchor.x, 0, spot.entryAnchor.z)
          engine.cameraRig.setLookDirection(this._facingOutwardYaw, 0)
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
    this.exitUrgency = WALL_ALCOVE_EXIT_URGENCIES.FAST
    if (this.state === WALL_ALCOVE_STATES.EXITING_PREPARE) {
      this._enterPhase(WALL_ALCOVE_STATES.EXITING_PREPARE, WALL_ALCOVE_TIMINGS.fastExitPrepareSec)
    } else if (this.state === WALL_ALCOVE_STATES.EXITING_STEP_OUT) {
      this._enterPhase(WALL_ALCOVE_STATES.EXITING_STEP_OUT, WALL_ALCOVE_TIMINGS.fastExitStepOutSec)
    } else if (this.state === WALL_ALCOVE_STATES.EXITING_STAND) {
      this._enterPhase(WALL_ALCOVE_STATES.EXITING_STAND, WALL_ALCOVE_TIMINGS.fastExitStandSec)
    }
  }

  _resetAnimPayload() {
    this._animPayload.mode = WALL_ALCOVE_ANIM_MODES.NONE
    this._animPayload.progress = 0
    this._animPayload.urgency = WALL_ALCOVE_EXIT_URGENCIES.CAUTIOUS
    this._animPayload.crouch = 0
    this._animPayload.turn = 0
    this._animPayload.settle = 0
    this._animPayload.headScan = 0
    this._animPayload.breathPhase = 0
    this._animPayload.approachMove = 0
  }

  getAnimatorPayload() {
    if (!this.isActive()) return null
    return this._animPayload
  }

  _syncCameraHidingHeights(progress) {
    const engine = this.engine
    if (!engine || !engine.cameraRig) return
    const rig = engine.cameraRig
    const camCfg = this._spot?.config?.cameraPose
    const baseEye = Number.isFinite(rig.config?.eyeHeight)
      ? rig.config.eyeHeight
      : 1.64
    const baseFollowH = 1.12
    const baseFollowD = 1.74
    const baseFreeLookH = 0.68
    const c = clamp(progress, 0, 1)

    const targetEye = Number.isFinite(camCfg?.eyeHeight) ? camCfg.eyeHeight : 1.24
    const targetFpEye = Number.isFinite(camCfg?.fpEyeHeight)
      ? camCfg.fpEyeHeight
      : targetEye
    const targetFpForwardOffset = Number.isFinite(camCfg?.fpForwardOffset)
      ? camCfg.fpForwardOffset
      : 0
    const targetFollowH = Number.isFinite(camCfg?.tpFollowHeight) ? camCfg.tpFollowHeight : 1.5
    const targetFollowD = Number.isFinite(camCfg?.tpFollowDistance) ? camCfg.tpFollowDistance : 1.6
    const targetFreeLookH = Number.isFinite(camCfg?.freeLookTargetHeight) ? camCfg.freeLookTargetHeight : 0.96
    const targetViewH = Number.isFinite(camCfg?.tpViewHeight)
      ? camCfg.tpViewHeight
      : targetFollowH
    const targetViewTargetH = Number.isFinite(camCfg?.tpViewTargetHeight)
      ? camCfg.tpViewTargetHeight
      : targetFreeLookH
    const targetViewD = Number.isFinite(camCfg?.tpViewDistance)
      ? camCfg.tpViewDistance
      : targetFollowD
    const targetViewSide = Number.isFinite(camCfg?.tpViewSideOffset)
      ? camCfg.tpViewSideOffset
      : 0.34

    rig.updateHidingPoseHeights(
      lerp(baseEye, targetEye, c),
      lerp(baseFollowH, targetFollowH, c),
      lerp(baseFollowD, targetFollowD, c),
      lerp(baseFreeLookH, targetFreeLookH, c),
      lerp(baseFollowH, targetViewH, c),
      lerp(baseFreeLookH, targetViewTargetH, c),
      lerp(baseFollowD, targetViewD, c),
      lerp(0, targetViewSide, c),
      lerp(baseEye, targetFpEye, c),
      lerp(0, targetFpForwardOffset, c)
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
        engine.cameraRig.setCharacterYaw?.(
          fpCameraYaw !== null ? fpCameraYaw : bodyYaw
        )
      } else if (fpCameraYaw !== null) {
        const curPitch = engine.cameraRig.getLookDirection()?.pitch || 0
        const targetPitch = fpCameraPitch !== null ? fpCameraPitch * 0.5 : curPitch
        engine.cameraRig.setLookDirection(fpCameraYaw, targetPitch)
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

    this.state = WALL_ALCOVE_STATES.CONCEALED
    this._phaseElapsed = 0
    this._phaseDuration = 0

    this._animPayload.mode = WALL_ALCOVE_ANIM_MODES.CONCEALED
    this._animPayload.progress = 1
    this._animPayload.urgency = WALL_ALCOVE_EXIT_URGENCIES.CAUTIOUS
    this._animPayload.crouch = 0.25
    this._animPayload.turn = 1
    this._animPayload.settle = 1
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
        engine.cameraRig.setCharacterYaw?.(this._facingOutwardYaw)
      } else {
        engine.cameraRig.setLookDirection(this._facingOutwardYaw, -0.02)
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

    this.state = WALL_ALCOVE_STATES.IDLE
    this._spot = null
    this._phaseElapsed = 0
    this._phaseDuration = 0
    this._forcedExit = false
    this._lastExitMeta = null
    this._resetAnimPayload()

    if (engine) {
      if (engine._motionSample) {
        engine._motionSample.wallAlcove = null
      }
      engine._playerAnimator?.clearWallAlcoveState?.()
      engine._syncHidingSpotColliders?.()
      if (engine.cameraRig) {
        engine.cameraRig.clearHidingState()
        engine.cameraRig.setPlayerPosition(this._approachPos.x, 0, this._approachPos.z)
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

  update(dt = 0) {
    if (this.isDisposed || !this.isActive() || !this._spot || !this.engine) {
      return this._setUpdateResult(false)
    }

    const engine = this.engine
    const spot = this._spot

    const isTranslating =
      this.state === WALL_ALCOVE_STATES.ENTERING_APPROACH ||
      this.state === WALL_ALCOVE_STATES.ENTERING_ENTER ||
      this.state === WALL_ALCOVE_STATES.EXITING_STEP_OUT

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

    // --- CONCEALED INSIDE RECESSED ALCOVE ---
    if (this.state === WALL_ALCOVE_STATES.CONCEALED) {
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
        1,
        dt
      )

      this._animPayload.mode = WALL_ALCOVE_ANIM_MODES.CONCEALED
      this._animPayload.progress = 1
      this._animPayload.urgency = WALL_ALCOVE_EXIT_URGENCIES.CAUTIOUS
      this._animPayload.crouch = 0.25
      this._animPayload.turn = 1
      this._animPayload.settle = 1
      this._animPayload.headScan = 0
      this._animPayload.breathPhase = this._breathPhase
      this._animPayload.approachMove = 0

      return this._setUpdateResult(true)
    }

    // Dynamic mid-exit escalation if enemy closes in during cautious exit
    if (
      this.isExiting() &&
      this.exitUrgency === WALL_ALCOVE_EXIT_URGENCIES.CAUTIOUS
    ) {
      const recheck = this.evaluateExitUrgency(spot, { forced: false })
      if (recheck.urgency === WALL_ALCOVE_EXIT_URGENCIES.FAST) {
        this._escalateExitToFast()
      }
    }

    this._phaseElapsed += dt
    const t = clamp(this._phaseElapsed / Math.max(0.01, this._phaseDuration), 0, 1)

    // --- ENTRY SEQUENCE ---
    if (this.state === WALL_ALCOVE_STATES.ENTERING_APPROACH) {
      const posT = easeOutCubic(t)
      const px = lerp(this._startPos.x, this._approachPos.x, posT)
      const py = lerp(this._startPos.y, 0, posT)
      const pz = lerp(this._startPos.z, this._approachPos.z, posT)
      const yaw = lerpAngle(this._startYaw, this._facingWallYaw, posT)
      const fpYaw = lerpAngle(this._startLookYaw, this._facingWallYaw, posT)
      const fpPitch = lerp(this._startPitch, -0.04, smoothstep01(t))

      this._applyPlayerTransform(px, py, pz, yaw, fpYaw, fpPitch, 0, dt)

      this._animPayload.mode = WALL_ALCOVE_ANIM_MODES.ENTER_APPROACH
      this._animPayload.progress = t
      this._animPayload.urgency = WALL_ALCOVE_EXIT_URGENCIES.CAUTIOUS
      this._animPayload.crouch = 0
      this._animPayload.turn = 0
      this._animPayload.settle = 0
      this._animPayload.headScan = 0
      this._animPayload.breathPhase = this._breathPhase
      this._animPayload.approachMove = 1 - posT * 0.5

      if (this._phaseElapsed >= this._phaseDuration) {
        this._enterPhase(WALL_ALCOVE_STATES.ENTERING_ENTER, WALL_ALCOVE_TIMINGS.enterEnterSec)
      }
      return this._setUpdateResult(true)
    }

    if (this.state === WALL_ALCOVE_STATES.ENTERING_ENTER) {
      const posT = easeOutCubic(t)
      const px = lerp(this._approachPos.x, this._interiorPos.x, posT)
      const pz = lerp(this._approachPos.z, this._interiorPos.z, posT)
      const smoothT = smoothstep01(t)
      const crouch = 0.25 * smoothT
      const preTurnT = smoothstep01(clamp((t - 0.55) / 0.45, 0, 1)) * 0.25
      const bodyYaw = lerpAngle(
        this._facingWallYaw,
        this._concealedBodyYaw,
        preTurnT
      )
      const fpYaw = lerpAngle(
        this._facingWallYaw,
        this._facingOutwardYaw,
        preTurnT
      )
      const poseProgress = lerp(0, 0.35, smoothT)

      this._applyPlayerTransform(px, 0, pz, bodyYaw, fpYaw, -0.05, poseProgress, dt)

      this._animPayload.mode = WALL_ALCOVE_ANIM_MODES.ENTER_ENTER
      this._animPayload.progress = t
      this._animPayload.urgency = WALL_ALCOVE_EXIT_URGENCIES.CAUTIOUS
      this._animPayload.crouch = crouch
      this._animPayload.turn = 0.2 * smoothT
      this._animPayload.settle = 0
      this._animPayload.headScan = 0
      this._animPayload.breathPhase = this._breathPhase
      this._animPayload.approachMove = 0.5 * (1 - posT)

      if (this._phaseElapsed >= this._phaseDuration) {
        this._enterPhase(
          WALL_ALCOVE_STATES.ENTERING_TURN_ADJUST,
          WALL_ALCOVE_TIMINGS.enterTurnAdjustSec
        )
      }
      return this._setUpdateResult(true)
    }

    if (this.state === WALL_ALCOVE_STATES.ENTERING_TURN_ADJUST) {
      const turnT = smoothstep01(t)
      const turnBlend = lerp(0.25, 1.0, turnT)
      const bodyYaw = lerpAngle(
        this._facingWallYaw,
        this._concealedBodyYaw,
        turnBlend
      )
      const fpYaw = lerpAngle(
        this._facingWallYaw,
        this._facingOutwardYaw,
        turnBlend
      )
      const poseProgress = lerp(0.35, 0.85, turnT)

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

      this._animPayload.mode = WALL_ALCOVE_ANIM_MODES.ENTER_TURN_ADJUST
      this._animPayload.progress = t
      this._animPayload.urgency = WALL_ALCOVE_EXIT_URGENCIES.CAUTIOUS
      this._animPayload.crouch = 0.25
      this._animPayload.turn = lerp(0.2, 0.8, turnT)
      this._animPayload.settle = 0.2 * turnT
      this._animPayload.headScan = Math.sin(t * Math.PI) * 0.15
      this._animPayload.breathPhase = this._breathPhase
      this._animPayload.approachMove = 0

      if (this._phaseElapsed >= this._phaseDuration) {
        this._enterPhase(WALL_ALCOVE_STATES.ENTERING_SETTLE, WALL_ALCOVE_TIMINGS.enterSettleSec)
      }
      return this._setUpdateResult(true)
    }

    if (this.state === WALL_ALCOVE_STATES.ENTERING_SETTLE) {
      const settleT = smoothstep01(t)
      const poseProgress = lerp(0.85, 1.0, settleT)

      this._applyPlayerTransform(
        this._interiorPos.x,
        this._interiorPos.y,
        this._interiorPos.z,
        this._concealedBodyYaw,
        this._facingOutwardYaw,
        lerp(-0.02, -0.02, settleT),
        poseProgress,
        dt
      )

      this._animPayload.mode = WALL_ALCOVE_ANIM_MODES.ENTER_SETTLE
      this._animPayload.progress = t
      this._animPayload.urgency = WALL_ALCOVE_EXIT_URGENCIES.CAUTIOUS
      this._animPayload.crouch = 0.25
      this._animPayload.turn = 1.0
      this._animPayload.settle = lerp(0.2, 1.0, settleT)
      this._animPayload.headScan = 0
      this._animPayload.breathPhase = this._breathPhase
      this._animPayload.approachMove = 0

      if (this._phaseElapsed >= this._phaseDuration) {
        this._commitConcealedState()
      }
      return this._setUpdateResult(true)
    }

    // --- EXIT SEQUENCE ---
    const isFast = this.exitUrgency === WALL_ALCOVE_EXIT_URGENCIES.FAST

    if (this.state === WALL_ALCOVE_STATES.EXITING_PREPARE) {
      const prepT = smoothstep01(t)
      const crouch = lerp(0.25, 0.12, prepT)
      const headScan = isFast ? 0 : Math.sin(t * Math.PI) * 0.2
      const bodyYaw = lerpAngle(
        this._exitStartYaw,
        this._facingOutwardYaw,
        prepT * 0.5
      )
      const fpYaw = normalizeAngle(this._facingOutwardYaw + headScan * 0.35)
      const poseProgress = lerp(1.0, 0.72, prepT)

      this._applyPlayerTransform(
        this._interiorPos.x,
        this._interiorPos.y,
        this._interiorPos.z,
        bodyYaw,
        fpYaw,
        lerp(-0.02, 0, prepT),
        poseProgress,
        dt
      )

      this._animPayload.mode = isFast
        ? WALL_ALCOVE_ANIM_MODES.EXIT_PREPARE_FAST
        : WALL_ALCOVE_ANIM_MODES.EXIT_PREPARE_CAUTIOUS
      this._animPayload.progress = t
      this._animPayload.urgency = this.exitUrgency
      this._animPayload.crouch = crouch
      this._animPayload.turn = 1
      this._animPayload.settle = lerp(1, 0.4, prepT)
      this._animPayload.headScan = headScan
      this._animPayload.breathPhase = this._breathPhase
      this._animPayload.approachMove = 0

      if (this._phaseElapsed >= this._phaseDuration) {
        const stepDur = isFast
          ? WALL_ALCOVE_TIMINGS.fastExitStepOutSec
          : WALL_ALCOVE_TIMINGS.cautiousExitStepOutSec
        this._enterPhase(WALL_ALCOVE_STATES.EXITING_STEP_OUT, stepDur)
      }
      return this._setUpdateResult(true)
    }

    if (this.state === WALL_ALCOVE_STATES.EXITING_STEP_OUT) {
      const stepT = easeOutCubic(t)
      const px = lerp(this._interiorPos.x, this._approachPos.x, stepT)
      const pz = lerp(this._interiorPos.z, this._approachPos.z, stepT)
      const bodyYaw = lerpAngle(this._currentBodyYaw, this._facingOutwardYaw, stepT)
      const crouch = lerp(0.12, 0, stepT)
      const poseProgress = lerp(0.72, 0.12, stepT)

      this._applyPlayerTransform(
        px,
        0,
        pz,
        bodyYaw,
        this._facingOutwardYaw,
        0,
        poseProgress,
        dt
      )

      this._animPayload.mode = isFast
        ? WALL_ALCOVE_ANIM_MODES.EXIT_STEP_OUT_FAST
        : WALL_ALCOVE_ANIM_MODES.EXIT_STEP_OUT_CAUTIOUS
      this._animPayload.progress = t
      this._animPayload.urgency = this.exitUrgency
      this._animPayload.crouch = crouch
      this._animPayload.turn = lerp(1, 0, stepT)
      this._animPayload.settle = 0
      this._animPayload.headScan = 0
      this._animPayload.breathPhase = this._breathPhase
      this._animPayload.approachMove = stepT

      if (this._phaseElapsed >= this._phaseDuration) {
        const standDur = isFast
          ? WALL_ALCOVE_TIMINGS.fastExitStandSec
          : WALL_ALCOVE_TIMINGS.cautiousExitStandSec
        this._enterPhase(WALL_ALCOVE_STATES.EXITING_STAND, standDur)
      }
      return this._setUpdateResult(true)
    }

    if (this.state === WALL_ALCOVE_STATES.EXITING_STAND) {
      const standT = smoothstep01(t)
      const poseProgress = lerp(0.12, 0, standT)

      this._applyPlayerTransform(
        this._approachPos.x,
        0,
        this._approachPos.z,
        this._facingOutwardYaw,
        this._facingOutwardYaw,
        0,
        poseProgress,
        dt
      )

      this._animPayload.mode = isFast
        ? WALL_ALCOVE_ANIM_MODES.EXIT_STAND_FAST
        : WALL_ALCOVE_ANIM_MODES.EXIT_STAND_CAUTIOUS
      this._animPayload.progress = t
      this._animPayload.urgency = this.exitUrgency
      this._animPayload.crouch = 0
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
