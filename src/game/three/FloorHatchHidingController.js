import { HIDING_SPOT_TYPES } from '../mechanics/hidingConfig.js'
import { hasLineOfSightInMaze } from '../world/gridCollision.js'
import { CAMERA_MODES } from './CameraRig.js'
import { ENEMY_STATES } from './EnemyAgent.js'
import { FLOOR_HATCH_ANIM_MODES } from './PlayerAnimator.js'

export { FLOOR_HATCH_ANIM_MODES }

export const FLOOR_HATCH_STATES = {
  IDLE: 'idle',
  ENTERING_APPROACH: 'entering_approach',
  ENTERING_OPEN_HATCH: 'entering_open_hatch',
  ENTERING_DESCEND: 'entering_descend',
  ENTERING_SETTLE: 'entering_settle',
  ENTERING_CLOSE_HATCH: 'entering_close_hatch',
  CONCEALED: 'concealed',
  EXITING_PREPARE: 'exiting_prepare',
  EXITING_OPEN_HATCH: 'exiting_open_hatch',
  EXITING_CLIMB_OUT: 'exiting_climb_out',
  EXITING_CLOSE_HATCH: 'exiting_close_hatch',
  EXITING_STAND: 'exiting_stand',
}

export const FLOOR_HATCH_EXIT_URGENCIES = {
  CAUTIOUS: 'cautious',
  FAST: 'fast',
}

export const FLOOR_HATCH_TIMINGS = {
  enterApproachSec: 0.38,
  enterOpenHatchSec: 0.32,
  enterDescendSec: 0.58,
  enterSettleSec: 0.22,
  enterCloseHatchSec: 0.30,
  fastExitPrepareSec: 0.06,
  fastExitOpenHatchSec: 0.16,
  fastExitClimbOutSec: 0.35,
  fastExitCloseHatchSec: 0.18,
  fastExitStandSec: 0.16,
  cautiousExitPrepareSec: 0.2,
  cautiousExitOpenHatchSec: 0.28,
  cautiousExitClimbOutSec: 0.55,
  cautiousExitCloseHatchSec: 0.26,
  cautiousExitStandSec: 0.24,
  enemyThreatRadius: 6.5,
  enemyChaseThreatRadius: 8.5,
  enemySightThreatRadius: 7.8,
}

export const FLOOR_HATCH_TP_CUTAWAY_OPACITY = 1.0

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

export class FloorHatchHidingController {
  constructor(engine) {
    this.engine = engine
    this.isDisposed = false
    this.state = FLOOR_HATCH_STATES.IDLE
    this.exitUrgency = FLOOR_HATCH_EXIT_URGENCIES.CAUTIOUS

    this._spot = null
    this._phaseElapsed = 0
    this._phaseDuration = 0
    this._spottedEntering = false
    this._forcedExit = false
    this._lastExitMeta = null
    this._breathPhase = 0
    this._entrySoundEmitted = false
    this._cutawayOpacity = 1

    this._hatchOpenProgress = 0

    this._startPos = { x: 0, y: 0, z: 0 }
    this._approachPos = { x: 0, y: 0, z: 0 }
    this._interiorPos = { x: 0, y: -1.02, z: 0 }
    this._startYaw = 0
    this._startLookYaw = 0
    this._startPitch = 0
    this._facingHatchYaw = 0
    this._facingCorridorYaw = 0
    this._currentBodyYaw = 0

    this._animPayload = {
      mode: FLOOR_HATCH_ANIM_MODES.NONE,
      progress: 0,
      urgency: FLOOR_HATCH_EXIT_URGENCIES.CAUTIOUS,
      crouch: 0,
      reach: 0,
      descend: 0,
      openProgress: 0,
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

  getHatchOpenProgress() {
    return this._hatchOpenProgress
  }

  isActive() {
    return this.state !== FLOOR_HATCH_STATES.IDLE
  }

  isEntering() {
    return (
      this.state === FLOOR_HATCH_STATES.ENTERING_APPROACH ||
      this.state === FLOOR_HATCH_STATES.ENTERING_OPEN_HATCH ||
      this.state === FLOOR_HATCH_STATES.ENTERING_DESCEND ||
      this.state === FLOOR_HATCH_STATES.ENTERING_SETTLE ||
      this.state === FLOOR_HATCH_STATES.ENTERING_CLOSE_HATCH
    )
  }

  isConcealed() {
    return this.state === FLOOR_HATCH_STATES.CONCEALED
  }

  isExiting() {
    return (
      this.state === FLOOR_HATCH_STATES.EXITING_PREPARE ||
      this.state === FLOOR_HATCH_STATES.EXITING_OPEN_HATCH ||
      this.state === FLOOR_HATCH_STATES.EXITING_CLIMB_OUT ||
      this.state === FLOOR_HATCH_STATES.EXITING_CLOSE_HATCH ||
      this.state === FLOOR_HATCH_STATES.EXITING_STAND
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
        urgency: FLOOR_HATCH_EXIT_URGENCIES.FAST,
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
        urgency: FLOOR_HATCH_EXIT_URGENCIES.CAUTIOUS,
        nearestEnemyDistance: Infinity,
        reason: 'no_enemies',
      }
    }

    let nearestDist = Infinity
    let threateningEnemyId = null
    let threatRange = FLOOR_HATCH_TIMINGS.enemyThreatRadius

    for (let i = 0; i < enemies.length; i += 1) {
      const enemy = enemies[i]
      if (!enemy || enemy.isDisposed || !enemy.worldPos) continue
      const dist = Math.hypot(enemy.worldPos.x - refPos.x, enemy.worldPos.z - refPos.z)
      if (dist < nearestDist) nearestDist = dist

      const isChase = enemy.state === ENEMY_STATES.CHASE || enemy.state === ENEMY_STATES.ATTACK
      const curThreat = isChase ? FLOOR_HATCH_TIMINGS.enemyChaseThreatRadius : threatRange

      if (dist <= curThreat || (dist <= FLOOR_HATCH_TIMINGS.enemySightThreatRadius && maze && hasLineOfSightInMaze(enemy.worldPos.x, enemy.worldPos.z, refPos.x, refPos.z, maze))) {
        threateningEnemyId = enemy.id || `enemy-${i}`
      }
    }

    if (threateningEnemyId) {
      return {
        urgency: FLOOR_HATCH_EXIT_URGENCIES.FAST,
        nearestEnemyDistance: nearestDist,
        reason: 'enemy_threat',
      }
    }

    return {
      urgency: FLOOR_HATCH_EXIT_URGENCIES.CAUTIOUS,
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
    if (!spot || spot.type !== HIDING_SPOT_TYPES.FLOOR_HATCH || spot.isDisposed) {
      return { handled: false, action: null, reason: 'invalid_spot' }
    }
    if (this.isActive()) {
      return {
        handled: false,
        action: null,
        reason: this.isConcealed() ? 'already_concealed' : 'transition_in_progress',
      }
    }
    if (spot.isOccupied || spot.reenterCooldownSec > 0) {
      return { handled: false, action: null, reason: 'spot_unavailable' }
    }

    const playerPos = this.engine._playerWorldPos
    if (!playerPos) {
      return { handled: false, action: null, reason: 'no_player' }
    }

    this._spot = spot
    this._spottedEntering = Boolean(spottedEntering)
    this._forcedExit = false
    this._entrySoundEmitted = false
    this._breathPhase = 0
    this._cutawayOpacity = 1
    this._hatchOpenProgress = 0

    this._startPos.x = playerPos.x
    this._startPos.y = playerPos.y || 0
    this._startPos.z = playerPos.z

    this._approachPos.x = spot.entryAnchor.x
    this._approachPos.y = 0
    this._approachPos.z = spot.entryAnchor.z

    this._interiorPos.x = spot.interiorAnchor.x
    this._interiorPos.y = spot.interiorAnchor.y || -1.02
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

    this._facingHatchYaw = normalizeAngle(spot.wallYaw)
    this._facingCorridorYaw = normalizeAngle(spot.wallYaw + Math.PI)
    this._currentBodyYaw = this._startYaw

    spot.setCollidersSuppressed(true)
    this.engine._syncHidingSpotColliders?.()

    if (this.engine._motionSample) {
      this.engine._motionSample.moved = true
      this.engine._motionSample.isSprinting = false
      this.engine._motionSample.actualSpeed = 1.15
    }
    this.engine._isSprintingThisTick = false
    this.engine._isTraversingPipe = false
    this.engine._playerVerticalVelocity = 0
    this.engine._playerGrounded = true

    this._enterPhase(FLOOR_HATCH_STATES.ENTERING_APPROACH, FLOOR_HATCH_TIMINGS.enterApproachSec)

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
      HIDING_SPOT_TYPES.FLOOR_HATCH,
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
      return { handled: false, action: null, reason: 'not_in_floor_hatch' }
    }
    if (this.isEntering()) {
      if (forced) {
        this.cancel({ immediate: true, reason: 'forced_during_entry', placeAtEntry: true })
        return {
          handled: true,
          action: 'cancel',
          interactableKind: 'hiding_spot',
          spotType: HIDING_SPOT_TYPES.FLOOR_HATCH,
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

    const isFast = this.exitUrgency === FLOOR_HATCH_EXIT_URGENCIES.FAST
    const prepDur = isFast ? FLOOR_HATCH_TIMINGS.fastExitPrepareSec : FLOOR_HATCH_TIMINGS.cautiousExitPrepareSec
    this._enterPhase(FLOOR_HATCH_STATES.EXITING_PREPARE, prepDur)

    if (exitRes?.soundRange > 0) {
      this.engine.emitSound?.(
        spot.entryAnchor,
        this.exitUrgency === FLOOR_HATCH_EXIT_URGENCIES.CAUTIOUS
          ? exitRes.soundRange * 0.72
          : exitRes.soundRange,
        this._forcedExit ? 0.9 : 0.6
      )
    }
    this.engine.audioEngine?.onHidingInteraction?.(
      this._forcedExit ? 'eject' : 'exit',
      HIDING_SPOT_TYPES.FLOOR_HATCH,
      spot.entryAnchor
    )
    this.engine.syncPlayerVisibility?.()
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
    if (
      this.engine?.hidingSpotManager?.isPlayerHiding?.() &&
      this.engine.hidingSpotManager.getActiveSpot()?.type === HIDING_SPOT_TYPES.FLOOR_HATCH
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
          this._facingCorridorYaw,
          null,
          null,
          0
        )
      }
    }

    this.state = FLOOR_HATCH_STATES.IDLE
    this._spot = null
    this._phaseElapsed = 0
    this._phaseDuration = 0
    this._cutawayOpacity = 1
    this._hatchOpenProgress = 0
    this._forcedExit = false
    this._resetAnimPayload()

    const engine = this.engine
    if (engine) {
      if (engine._motionSample) {
        engine._motionSample.floorHatch = null
        engine._motionSample.moved = false
        engine._motionSample.actualSpeed = 0
      }
      engine._playerAnimator?.clearFloorHatchState?.()
      engine._syncHidingSpotColliders?.()
      if (engine.cameraRig) {
        engine.cameraRig.clearHidingState()
        if (placeAtEntry && spot?.entryAnchor) {
          engine.cameraRig.setPlayerPosition(spot.entryAnchor.x, 0, spot.entryAnchor.z)
          engine.cameraRig.setLookDirection(this._facingCorridorYaw, 0)
        }
      }
      engine.syncPlayerVisibility?.()
      engine._syncFlashlightRig?.()
      engine._updateFlashlightShadowCache?.()
      engine._notifyStealthChange?.(true)
    }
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
    this.cancel({ immediate: true, reason: 'reset', placeAtEntry: false })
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
    this.exitUrgency = FLOOR_HATCH_EXIT_URGENCIES.FAST
    if (this.state === FLOOR_HATCH_STATES.EXITING_PREPARE) {
      this._enterPhase(FLOOR_HATCH_STATES.EXITING_PREPARE, FLOOR_HATCH_TIMINGS.fastExitPrepareSec)
    } else if (this.state === FLOOR_HATCH_STATES.EXITING_OPEN_HATCH) {
      this._enterPhase(FLOOR_HATCH_STATES.EXITING_OPEN_HATCH, FLOOR_HATCH_TIMINGS.fastExitOpenHatchSec)
    } else if (this.state === FLOOR_HATCH_STATES.EXITING_CLIMB_OUT) {
      this._enterPhase(FLOOR_HATCH_STATES.EXITING_CLIMB_OUT, FLOOR_HATCH_TIMINGS.fastExitClimbOutSec)
    } else if (this.state === FLOOR_HATCH_STATES.EXITING_CLOSE_HATCH) {
      this._enterPhase(FLOOR_HATCH_STATES.EXITING_CLOSE_HATCH, FLOOR_HATCH_TIMINGS.fastExitCloseHatchSec)
    } else if (this.state === FLOOR_HATCH_STATES.EXITING_STAND) {
      this._enterPhase(FLOOR_HATCH_STATES.EXITING_STAND, FLOOR_HATCH_TIMINGS.fastExitStandSec)
    }
  }

  _resetAnimPayload() {
    this._animPayload.mode = FLOOR_HATCH_ANIM_MODES.NONE
    this._animPayload.progress = 0
    this._animPayload.urgency = FLOOR_HATCH_EXIT_URGENCIES.CAUTIOUS
    this._animPayload.crouch = 0
    this._animPayload.reach = 0
    this._animPayload.descend = 0
    this._animPayload.openProgress = 0
    this._animPayload.settle = 0
    this._animPayload.headScan = 0
    this._animPayload.breathPhase = 0
    this._animPayload.approachMove = 0
  }

  getAnimatorPayload() {
    if (!this.isActive()) return null
    return {
      ...this._animPayload,
      openProgress: this._hatchOpenProgress,
      cutawayOpacity: this._cutawayOpacity,
    }
  }

  _syncCameraHidingHeights(progress) {
    const engine = this.engine
    if (!engine || !engine.cameraRig) return
    const rig = engine.cameraRig
    const camCfg = this._spot?.config?.cameraPose
    const baseEye = 1.64
    const baseFollowH = 1.12
    const baseFollowD = 1.74
    const baseFreeLookH = 0.68
    const c = clamp(progress, 0, 1)

    const targetEye = Number.isFinite(camCfg?.eyeHeight) ? camCfg.eyeHeight : 0.24
    const targetFollowH = Number.isFinite(camCfg?.tpFollowHeight) ? camCfg.tpFollowHeight : 1.12
    const targetFollowD = Number.isFinite(camCfg?.tpFollowDistance) ? camCfg.tpFollowDistance : 1.55
    const targetFreeLookH = Number.isFinite(camCfg?.freeLookTargetHeight) ? camCfg.freeLookTargetHeight : -0.75

    rig.updateHidingPoseHeights(
      lerp(baseEye, targetEye, c),
      lerp(baseFollowH, targetFollowH, c),
      lerp(baseFollowD, targetFollowD, c),
      lerp(baseFreeLookH, targetFreeLookH, c),
      lerp(1.64, targetFollowH, c),
      lerp(1.12, 1.12, c),
      lerp(1.74, targetFollowD, c),
      0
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
      // Ensure player group is visible in third person while in pit
      engine._playerGroup.visible = true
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

    this.state = FLOOR_HATCH_STATES.CONCEALED
    this._phaseElapsed = 0
    this._phaseDuration = 0
    this._hatchOpenProgress = 0

    this._animPayload.mode = FLOOR_HATCH_ANIM_MODES.CONCEALED
    this._animPayload.progress = 1
    this._animPayload.urgency = FLOOR_HATCH_EXIT_URGENCIES.CAUTIOUS
    this._animPayload.crouch = 0.85
    this._animPayload.reach = 0
    this._animPayload.descend = 1
    this._animPayload.openProgress = 0
    this._animPayload.settle = 1
    this._animPayload.headScan = 0
    this._animPayload.breathPhase = this._breathPhase
    this._animPayload.approachMove = 0

    this._applyPlayerTransform(
      this._interiorPos.x,
      this._interiorPos.y,
      this._interiorPos.z,
      this._facingHatchYaw,
      null,
      null,
      1
    )

    const isThirdPerson = this._isThirdPerson()
    if (engine.cameraRig) {
      engine.cameraRig.setHidingState({
        ...spot.getCameraPose(),
        centerYaw: this._facingHatchYaw,
      })
      if (isThirdPerson && engine.cameraRig.isFreeLookActive?.()) {
        engine.cameraRig.setCharacterYaw?.(this._facingHatchYaw)
      } else {
        engine.cameraRig.setLookDirection(this._facingHatchYaw, -0.05)
      }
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
      this._facingCorridorYaw,
      null,
      null,
      0
    )

    this.state = FLOOR_HATCH_STATES.IDLE
    this._spot = null
    this._phaseElapsed = 0
    this._phaseDuration = 0
    this._hatchOpenProgress = 0
    this._forcedExit = false
    this._lastExitMeta = null
    this._resetAnimPayload()

    if (engine) {
      if (engine._motionSample) {
        engine._motionSample.floorHatch = null
        engine._motionSample.moved = false
        engine._motionSample.actualSpeed = 0
      }
      engine._playerAnimator?.clearFloorHatchState?.()
      engine._syncHidingSpotColliders?.()
      if (engine.cameraRig) {
        engine.cameraRig.clearHidingState()
        engine.cameraRig.setPlayerPosition(this._approachPos.x, 0, this._approachPos.z)
        if (this._isThirdPerson() && engine.cameraRig.isFreeLookActive?.()) {
          engine.cameraRig.setCharacterYaw?.(this._facingCorridorYaw)
        } else {
          engine.cameraRig.setLookDirection(this._facingCorridorYaw, 0)
        }
        engine.cameraRig.update(0, { immediate: true })
      }
      engine.syncPlayerVisibility?.()
      engine._syncFlashlightRig?.()
      engine._updateFlashlightShadowCache?.()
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
      this.state === FLOOR_HATCH_STATES.ENTERING_APPROACH ||
      this.state === FLOOR_HATCH_STATES.EXITING_STAND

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

    // --- CONCEALED INSIDE PIT ---
    if (this.state === FLOOR_HATCH_STATES.CONCEALED) {
      if (!spot.isOccupied) {
        this.cancel({ immediate: true, reason: 'external_exit' })
        return this._setUpdateResult(false)
      }

      this._applyPlayerTransform(
        this._interiorPos.x,
        this._interiorPos.y,
        this._interiorPos.z,
        this._facingHatchYaw,
        null,
        null,
        1,
        dt
      )

      this._animPayload.mode = FLOOR_HATCH_ANIM_MODES.CONCEALED
      this._animPayload.progress = 1
      this._animPayload.urgency = FLOOR_HATCH_EXIT_URGENCIES.CAUTIOUS
      this._animPayload.crouch = 0.85
      this._animPayload.reach = 0
      this._animPayload.descend = 1
      this._animPayload.openProgress = 0
      this._animPayload.settle = 1
      this._animPayload.headScan = 0
      this._animPayload.breathPhase = this._breathPhase
      this._animPayload.approachMove = 0

      this._hatchOpenProgress = 0

      return this._setUpdateResult(true)
    }

    if (
      this.isExiting() &&
      this.exitUrgency === FLOOR_HATCH_EXIT_URGENCIES.CAUTIOUS
    ) {
      const recheck = this.evaluateExitUrgency(spot, { forced: false })
      if (recheck.urgency === FLOOR_HATCH_EXIT_URGENCIES.FAST) {
        this._escalateExitToFast()
      }
    }

    this._phaseElapsed += dt
    const t = clamp(this._phaseElapsed / Math.max(0.01, this._phaseDuration), 0, 1)

    // --- ENTRY SEQUENCE ---
    if (this.state === FLOOR_HATCH_STATES.ENTERING_APPROACH) {
      const posT = easeOutCubic(t)
      const px = lerp(this._startPos.x, this._approachPos.x, posT)
      const py = lerp(this._startPos.y, 0, posT)
      const pz = lerp(this._startPos.z, this._approachPos.z, posT)
      const yaw = lerpAngle(this._startYaw, this._facingHatchYaw, posT)

      this._applyPlayerTransform(px, py, pz, yaw, yaw, -0.05, 0, dt)

      this._animPayload.mode = FLOOR_HATCH_ANIM_MODES.APPROACH
      this._animPayload.progress = t
      this._animPayload.urgency = FLOOR_HATCH_EXIT_URGENCIES.CAUTIOUS
      this._animPayload.crouch = 0
      this._animPayload.reach = 0
      this._animPayload.descend = 0
      this._animPayload.openProgress = 0
      this._animPayload.settle = 0
      this._animPayload.headScan = 0
      this._animPayload.breathPhase = this._breathPhase
      this._animPayload.approachMove = 1 - posT * 0.5

      this._hatchOpenProgress = 0

      if (this._phaseElapsed >= this._phaseDuration) {
        this._enterPhase(FLOOR_HATCH_STATES.ENTERING_OPEN_HATCH, FLOOR_HATCH_TIMINGS.enterOpenHatchSec)
      }
      return this._setUpdateResult(true)
    }

    if (this.state === FLOOR_HATCH_STATES.ENTERING_OPEN_HATCH) {
      const openT = smoothstep01(t)

      this._applyPlayerTransform(
        this._approachPos.x,
        0,
        this._approachPos.z,
        this._facingHatchYaw,
        this._facingHatchYaw,
        -0.1,
        0,
        dt
      )

      this._animPayload.mode = FLOOR_HATCH_ANIM_MODES.OPEN_HATCH
      this._animPayload.progress = t
      this._animPayload.urgency = FLOOR_HATCH_EXIT_URGENCIES.CAUTIOUS
      this._animPayload.crouch = 0.15 * openT
      this._animPayload.reach = openT
      this._animPayload.descend = 0
      this._animPayload.openProgress = openT
      this._animPayload.settle = 0
      this._animPayload.headScan = 0
      this._animPayload.breathPhase = this._breathPhase
      this._animPayload.approachMove = 0

      this._hatchOpenProgress = openT

      if (this._phaseElapsed >= this._phaseDuration) {
        this._enterPhase(FLOOR_HATCH_STATES.ENTERING_DESCEND, FLOOR_HATCH_TIMINGS.enterDescendSec)
      }
      return this._setUpdateResult(true)
    }

    if (this.state === FLOOR_HATCH_STATES.ENTERING_DESCEND) {
      const descT = easeOutCubic(t)
      const py = lerp(0, this._interiorPos.y, descT)
      const crouch = lerp(0.15, 0.85, descT)

      this._applyPlayerTransform(
        this._approachPos.x,
        py,
        this._approachPos.z,
        this._facingHatchYaw,
        this._facingHatchYaw,
        -0.08,
        crouch,
        dt
      )

      this._animPayload.mode = FLOOR_HATCH_ANIM_MODES.DESCEND
      this._animPayload.progress = t
      this._animPayload.urgency = FLOOR_HATCH_EXIT_URGENCIES.CAUTIOUS
      this._animPayload.crouch = crouch
      this._animPayload.reach = 0.5 * (1 - descT)
      this._animPayload.descend = descT
      this._animPayload.openProgress = 1.0
      this._animPayload.settle = 0.2 * descT
      this._animPayload.headScan = 0
      this._animPayload.breathPhase = this._breathPhase
      this._animPayload.approachMove = 0

      this._hatchOpenProgress = 1.0

      if (this._phaseElapsed >= this._phaseDuration) {
        this._enterPhase(FLOOR_HATCH_STATES.ENTERING_SETTLE, FLOOR_HATCH_TIMINGS.enterSettleSec)
      }
      return this._setUpdateResult(true)
    }

    if (this.state === FLOOR_HATCH_STATES.ENTERING_SETTLE) {
      const settleT = smoothstep01(t)

      this._applyPlayerTransform(
        this._interiorPos.x,
        this._interiorPos.y,
        this._interiorPos.z,
        this._facingHatchYaw,
        this._facingHatchYaw,
        -0.02,
        0.85,
        dt
      )

      this._animPayload.mode = FLOOR_HATCH_ANIM_MODES.SETTLE
      this._animPayload.progress = t
      this._animPayload.urgency = FLOOR_HATCH_EXIT_URGENCIES.CAUTIOUS
      this._animPayload.crouch = 0.85
      this._animPayload.reach = 0
      this._animPayload.descend = 1.0
      this._animPayload.openProgress = 1.0
      this._animPayload.settle = lerp(0.2, 1.0, settleT)
      this._animPayload.headScan = Math.sin(t * Math.PI) * 0.1
      this._animPayload.breathPhase = this._breathPhase
      this._animPayload.approachMove = 0

      this._hatchOpenProgress = 1.0

      if (this._phaseElapsed >= this._phaseDuration) {
        this._enterPhase(FLOOR_HATCH_STATES.ENTERING_CLOSE_HATCH, FLOOR_HATCH_TIMINGS.enterCloseHatchSec)
      }
      return this._setUpdateResult(true)
    }

    if (this.state === FLOOR_HATCH_STATES.ENTERING_CLOSE_HATCH) {
      const closeT = smoothstep01(t)
      const hatchOpen = lerp(1.0, 0, closeT)

      this._applyPlayerTransform(
        this._interiorPos.x,
        this._interiorPos.y,
        this._interiorPos.z,
        this._facingHatchYaw,
        this._facingHatchYaw,
        0,
        0.85,
        dt
      )

      this._animPayload.mode = FLOOR_HATCH_ANIM_MODES.CLOSE_HATCH
      this._animPayload.progress = t
      this._animPayload.urgency = FLOOR_HATCH_EXIT_URGENCIES.CAUTIOUS
      this._animPayload.crouch = 0.85
      this._animPayload.reach = 0.2 * (1 - closeT)
      this._animPayload.descend = 1.0
      this._animPayload.openProgress = hatchOpen
      this._animPayload.settle = 1.0
      this._animPayload.headScan = 0
      this._animPayload.breathPhase = this._breathPhase
      this._animPayload.approachMove = 0

      this._hatchOpenProgress = hatchOpen

      if (this._phaseElapsed >= this._phaseDuration) {
        this._commitConcealedState()
      }
      return this._setUpdateResult(true)
    }

    // --- EXIT SEQUENCE ---
    const isFast = this.exitUrgency === FLOOR_HATCH_EXIT_URGENCIES.FAST

    if (this.state === FLOOR_HATCH_STATES.EXITING_PREPARE) {
      const prepT = smoothstep01(t)

      this._applyPlayerTransform(
        this._interiorPos.x,
        this._interiorPos.y,
        this._interiorPos.z,
        this._facingHatchYaw,
        this._facingHatchYaw,
        0,
        0.85,
        dt
      )

      this._animPayload.mode = FLOOR_HATCH_ANIM_MODES.EXIT_PREPARE
      this._animPayload.progress = t
      this._animPayload.urgency = this.exitUrgency
      this._animPayload.crouch = 0.85
      this._animPayload.reach = 0.3 * prepT
      this._animPayload.descend = 1.0
      this._animPayload.openProgress = 0
      this._animPayload.settle = lerp(1, 0.4, prepT)
      this._animPayload.headScan = isFast ? 0 : Math.sin(t * Math.PI) * 0.15
      this._animPayload.breathPhase = this._breathPhase
      this._animPayload.approachMove = 0

      this._hatchOpenProgress = 0

      if (this._phaseElapsed >= this._phaseDuration) {
        const openDur = isFast ? FLOOR_HATCH_TIMINGS.fastExitOpenHatchSec : FLOOR_HATCH_TIMINGS.cautiousExitOpenHatchSec
        this._enterPhase(FLOOR_HATCH_STATES.EXITING_OPEN_HATCH, openDur)
      }
      return this._setUpdateResult(true)
    }

    if (this.state === FLOOR_HATCH_STATES.EXITING_OPEN_HATCH) {
      const openT = smoothstep01(t)

      this._applyPlayerTransform(
        this._interiorPos.x,
        this._interiorPos.y,
        this._interiorPos.z,
        this._facingHatchYaw,
        this._facingHatchYaw,
        0,
        0.85,
        dt
      )

      this._animPayload.mode = FLOOR_HATCH_ANIM_MODES.EXIT_OPEN
      this._animPayload.progress = t
      this._animPayload.urgency = this.exitUrgency
      this._animPayload.crouch = 0.85
      this._animPayload.reach = 1.0
      this._animPayload.descend = 1.0
      this._animPayload.openProgress = openT
      this._animPayload.settle = 0.3
      this._animPayload.headScan = 0
      this._animPayload.breathPhase = this._breathPhase
      this._animPayload.approachMove = 0

      this._hatchOpenProgress = openT

      if (this._phaseElapsed >= this._phaseDuration) {
        const climbDur = isFast ? FLOOR_HATCH_TIMINGS.fastExitClimbOutSec : FLOOR_HATCH_TIMINGS.cautiousExitClimbOutSec
        this._enterPhase(FLOOR_HATCH_STATES.EXITING_CLIMB_OUT, climbDur)
      }
      return this._setUpdateResult(true)
    }

    if (this.state === FLOOR_HATCH_STATES.EXITING_CLIMB_OUT) {
      const climbT = easeOutCubic(t)
      const py = lerp(this._interiorPos.y, 0, climbT)
      const crouch = lerp(0.85, 0.2, climbT)

      this._applyPlayerTransform(
        this._approachPos.x,
        py,
        this._approachPos.z,
        this._facingHatchYaw,
        this._facingHatchYaw,
        0,
        crouch,
        dt
      )

      this._animPayload.mode = FLOOR_HATCH_ANIM_MODES.CLIMB_OUT
      this._animPayload.progress = t
      this._animPayload.urgency = this.exitUrgency
      this._animPayload.crouch = crouch
      this._animPayload.reach = 0.8 * (1 - climbT)
      this._animPayload.descend = 1 - climbT
      this._animPayload.openProgress = 1.0
      this._animPayload.settle = 0
      this._animPayload.headScan = 0
      this._animPayload.breathPhase = this._breathPhase
      this._animPayload.approachMove = climbT * 0.5

      this._hatchOpenProgress = 1.0

      if (this._phaseElapsed >= this._phaseDuration) {
        const closeDur = isFast ? FLOOR_HATCH_TIMINGS.fastExitCloseHatchSec : FLOOR_HATCH_TIMINGS.cautiousExitCloseHatchSec
        this._enterPhase(FLOOR_HATCH_STATES.EXITING_CLOSE_HATCH, closeDur)
      }
      return this._setUpdateResult(true)
    }

    if (this.state === FLOOR_HATCH_STATES.EXITING_CLOSE_HATCH) {
      const closeT = smoothstep01(t)
      const hatchOpen = lerp(1.0, 0, closeT)

      this._applyPlayerTransform(
        this._approachPos.x,
        0,
        this._approachPos.z,
        this._facingHatchYaw,
        this._facingHatchYaw,
        0,
        0.1,
        dt
      )

      this._animPayload.mode = FLOOR_HATCH_ANIM_MODES.EXIT_CLOSE
      this._animPayload.progress = t
      this._animPayload.urgency = this.exitUrgency
      this._animPayload.crouch = 0.1
      this._animPayload.reach = 0.4 * closeT
      this._animPayload.descend = 0
      this._animPayload.openProgress = hatchOpen
      this._animPayload.settle = 0
      this._animPayload.headScan = 0
      this._animPayload.breathPhase = this._breathPhase
      this._animPayload.approachMove = 0.5

      this._hatchOpenProgress = hatchOpen

      if (this._phaseElapsed >= this._phaseDuration) {
        const standDur = isFast ? FLOOR_HATCH_TIMINGS.fastExitStandSec : FLOOR_HATCH_TIMINGS.cautiousExitStandSec
        this._enterPhase(FLOOR_HATCH_STATES.EXITING_STAND, standDur)
      }
      return this._setUpdateResult(true)
    }

    if (this.state === FLOOR_HATCH_STATES.EXITING_STAND) {
      const standT = smoothstep01(t)
      const bodyYaw = lerpAngle(this._facingHatchYaw, this._facingCorridorYaw, standT)

      this._applyPlayerTransform(
        this._approachPos.x,
        0,
        this._approachPos.z,
        bodyYaw,
        bodyYaw,
        0,
        0,
        dt
      )

      this._animPayload.mode = FLOOR_HATCH_ANIM_MODES.EXIT_STAND
      this._animPayload.progress = t
      this._animPayload.urgency = this.exitUrgency
      this._animPayload.crouch = 0
      this._animPayload.reach = 0
      this._animPayload.descend = 0
      this._animPayload.openProgress = 0
      this._animPayload.settle = 0
      this._animPayload.headScan = 0
      this._animPayload.breathPhase = this._breathPhase
      this._animPayload.approachMove = 1 - standT * 0.5

      this._hatchOpenProgress = 0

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
