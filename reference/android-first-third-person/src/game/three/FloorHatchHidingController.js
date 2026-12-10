// Floor hatch hiding spot interaction and threat denial controller.
import { HIDING_SPOT_TYPES, localToWorldSpotOffset } from '../mechanics/hidingConfig.js'
import { hasLineOfSightInMaze } from '../world/gridCollision.js'
import { CAMERA_MODES } from './CameraRig.js'
import { ENEMY_STATES } from './EnemyAgent.js'
import { FLOOR_HATCH_ANIM_MODES } from './PlayerAnimator.js'

export { FLOOR_HATCH_ANIM_MODES }

export const FLOOR_HATCH_STATES = {
  IDLE: 'idle',
  ENTERING_APPROACH: 'entering_approach',
  ENTERING_CROUCH_REACH: 'entering_crouch_reach',
  ENTERING_OPEN_HATCH: 'entering_open_hatch',
  ENTERING_TURN_STEP_DOWN: 'entering_turn_step_down',
  ENTERING_CLIMB_DOWN: 'entering_climb_down',
  ENTERING_SETTLE: 'entering_settle',
  ENTERING_CLOSE_HATCH: 'entering_close_hatch',
  CONCEALED: 'concealed',
  EXITING_PREPARE: 'exiting_prepare',
  EXITING_OPEN_HATCH: 'exiting_open_hatch',
  EXITING_CLIMB_UP: 'exiting_climb_up',
  EXITING_CLOSE_STAND: 'exiting_close_stand',
}

export const FLOOR_HATCH_EXIT_URGENCIES = {
  CAUTIOUS: 'cautious',
  FAST: 'fast',
}

export const FLOOR_HATCH_TIMINGS = {
  enterApproachSec: 0.34,
  enterCrouchReachSec: 0.28,
  enterOpenHatchSec: 0.36,
  enterTurnStepDownSec: 0.38,
  enterClimbDownSec: 0.56,
  enterSettleSec: 0.24,
  enterCloseHatchSec: 0.3,
  fastExitPrepareSec: 0.08,
  fastExitOpenHatchSec: 0.16,
  fastExitClimbUpSec: 0.44,
  fastExitCloseStandSec: 0.24,
  cautiousExitPrepareSec: 0.2,
  cautiousExitOpenHatchSec: 0.28,
  cautiousExitClimbUpSec: 0.76,
  cautiousExitCloseStandSec: 0.34,
  enemyThreatRadius: 6.5,
  enemyChaseThreatRadius: 8.5,
  enemySightThreatRadius: 7.8,
}

export const FLOOR_HATCH_TP_CUTAWAY_OPACITY = 0.28
export const FLOOR_HATCH_FP_PEEP_OPEN_PROGRESS = 0.18

const RIM_APPROACH_LOCAL_Z = 0.76
const LADDER_TOP_LOCAL_Z = 0.08
const LADDER_TOP_Y = -0.2
const PIT_FLOOR_Y = -1.24
const COLLAR_CLEAR_Z = 0.42
const COLLAR_CLEAR_PEAK_Y = 0.14
const MAX_SUBSTEP_DT = 0.033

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
    this._targetHatchOpenProgress = 0
    this._exitOpenStartProgress = 0
    this._lastConcealedIsThirdPerson = null

    this._startPos = { x: 0, y: 0, z: 0 }
    this._approachPos = { x: 0, y: 0, z: 0 }
    this._rimPos = { x: 0, y: 0, z: 0 }
    this._ladderTopPos = { x: 0, y: LADDER_TOP_Y, z: 0 }
    this._ladderBottomPos = { x: 0, y: PIT_FLOOR_Y, z: 0 }
    this._interiorPos = { x: 0, y: PIT_FLOOR_Y, z: 0 }
    this._collarClearPos = { x: 0, y: 0, z: 0 }
    this._resumePos = { x: 0, y: 0, z: 0 }
    this._useResumeFromPos = false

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
      cutawayOpacity: 1,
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

  getDoorCutawayOpacity() {
    return this._cutawayOpacity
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
      this.state === FLOOR_HATCH_STATES.ENTERING_CROUCH_REACH ||
      this.state === FLOOR_HATCH_STATES.ENTERING_OPEN_HATCH ||
      this.state === FLOOR_HATCH_STATES.ENTERING_TURN_STEP_DOWN ||
      this.state === FLOOR_HATCH_STATES.ENTERING_CLIMB_DOWN ||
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
      this.state === FLOOR_HATCH_STATES.EXITING_CLIMB_UP ||
      this.state === FLOOR_HATCH_STATES.EXITING_CLOSE_STAND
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

    for (let i = 0; i < enemies.length; i += 1) {
      const enemy = enemies[i]
      if (!enemy || enemy.isDisposed || !enemy.worldPos) continue
      const dist = Math.hypot(enemy.worldPos.x - refPos.x, enemy.worldPos.z - refPos.z)
      if (dist < nearestDist) nearestDist = dist

      const isHighAlert =
        enemy.state === ENEMY_STATES.CHASE ||
        enemy.state === ENEMY_STATES.ATTACK ||
        enemy.state === ENEMY_STATES.INVESTIGATE
      const curThreat = isHighAlert
        ? FLOOR_HATCH_TIMINGS.enemyChaseThreatRadius
        : FLOOR_HATCH_TIMINGS.enemyThreatRadius

      if (
        dist <= curThreat ||
        (dist <= FLOOR_HATCH_TIMINGS.enemySightThreatRadius &&
          maze &&
          hasLineOfSightInMaze(
            enemy.worldPos.x,
            enemy.worldPos.z,
            refPos.x,
            refPos.z,
            maze
          ))
      ) {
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

  _computeSpotWaypoints(spot) {
    const cx = spot.worldPos.x
    const cz = spot.worldPos.z
    const yaw = spot.wallYaw || 0

    const rimWorld = localToWorldSpotOffset(cx, cz, yaw, 0, RIM_APPROACH_LOCAL_Z)
    const collarClearWorld = localToWorldSpotOffset(cx, cz, yaw, 0, COLLAR_CLEAR_Z)
    const ladderWorld = localToWorldSpotOffset(cx, cz, yaw, 0, LADDER_TOP_LOCAL_Z)
    const pitY = Number.isFinite(spot.interiorAnchor?.y)
      ? spot.interiorAnchor.y
      : PIT_FLOOR_Y

    this._approachPos.x = spot.entryAnchor.x
    this._approachPos.y = 0
    this._approachPos.z = spot.entryAnchor.z

    this._rimPos.x = rimWorld.x
    this._rimPos.y = 0
    this._rimPos.z = rimWorld.z

    this._collarClearPos.x = collarClearWorld.x
    this._collarClearPos.y = 0
    this._collarClearPos.z = collarClearWorld.z

    this._ladderTopPos.x = ladderWorld.x
    this._ladderTopPos.y = LADDER_TOP_Y
    this._ladderTopPos.z = ladderWorld.z

    this._ladderBottomPos.x = ladderWorld.x
    this._ladderBottomPos.y = pitY
    this._ladderBottomPos.z = ladderWorld.z

    this._interiorPos.x = Number.isFinite(spot.interiorAnchor?.x)
      ? spot.interiorAnchor.x
      : cx
    this._interiorPos.y = pitY
    this._interiorPos.z = Number.isFinite(spot.interiorAnchor?.z)
      ? spot.interiorAnchor.z
      : cz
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
    this._useResumeFromPos = false
    this._breathPhase = 0
    this._cutawayOpacity = 1
    this._hatchOpenProgress = 0
    this._targetHatchOpenProgress = 0
    this._exitOpenStartProgress = 0
    this._lastConcealedIsThirdPerson = null
    this.exitUrgency = FLOOR_HATCH_EXIT_URGENCIES.CAUTIOUS

    this._startPos.x = playerPos.x
    this._startPos.y = playerPos.y || 0
    this._startPos.z = playerPos.z

    this._computeSpotWaypoints(spot)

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

    this._facingHatchYaw = normalizeAngle(spot.wallYaw)
    this._facingCorridorYaw = normalizeAngle(spot.wallYaw + Math.PI)
    this._currentBodyYaw = this._startYaw

    spot.setCollidersSuppressed(true)
    spot.setExternalDoorOpenProgress(0)
    spot.setDoorCutawayOpacity(1)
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

    this._enterPhase(
      FLOOR_HATCH_STATES.ENTERING_APPROACH,
      FLOOR_HATCH_TIMINGS.enterApproachSec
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

  _interruptEntryToFastExit() {
    const spot = this._spot
    const engine = this.engine
    if (!spot || !engine?._playerWorldPos) {
      return this.cancel({
        immediate: true,
        reason: 'damage_during_entry',
        placeAtEntry: true,
      })
    }

    this.exitUrgency = FLOOR_HATCH_EXIT_URGENCIES.FAST
    this._forcedExit = true
    this._useResumeFromPos = true
    this._resumePos.x = engine._playerWorldPos.x
    this._resumePos.y = engine._playerWorldPos.y || 0
    this._resumePos.z = engine._playerWorldPos.z

    spot.setCollidersSuppressed(true)
    this._cutawayOpacity = 1
    spot.setDoorCutawayOpacity(1)
    engine._syncHidingSpotColliders?.()

    if (
      this.state === FLOOR_HATCH_STATES.ENTERING_APPROACH ||
      this.state === FLOOR_HATCH_STATES.ENTERING_CROUCH_REACH ||
      this.state === FLOOR_HATCH_STATES.ENTERING_OPEN_HATCH
    ) {
      this._enterPhase(
        FLOOR_HATCH_STATES.EXITING_CLOSE_STAND,
        FLOOR_HATCH_TIMINGS.fastExitCloseStandSec
      )
    } else if (this.state === FLOOR_HATCH_STATES.ENTERING_CLOSE_HATCH) {
      this._exitOpenStartProgress = this._hatchOpenProgress
      this._enterPhase(
        FLOOR_HATCH_STATES.EXITING_OPEN_HATCH,
        FLOOR_HATCH_TIMINGS.fastExitOpenHatchSec
      )
    } else if (this.state === FLOOR_HATCH_STATES.ENTERING_SETTLE) {
      this._enterPhase(
        FLOOR_HATCH_STATES.EXITING_CLIMB_UP,
        FLOOR_HATCH_TIMINGS.fastExitClimbUpSec
      )
    } else {
      // Climbing down or turning on rim: smoothly climb/step back out from current XYZ
      const depthSpan = Math.max(0.1, Math.abs(this._interiorPos.y))
      const remainingFrac = clamp(Math.abs(this._resumePos.y) / depthSpan, 0.25, 1)
      this._enterPhase(
        FLOOR_HATCH_STATES.EXITING_CLIMB_UP,
        FLOOR_HATCH_TIMINGS.fastExitClimbUpSec * remainingFrac
      )
    }

    engine.syncPlayerVisibility?.()
    engine._notifyStealthChange?.(true)
    return {
      handled: true,
      action: 'eject_start',
      interactableKind: 'hiding_spot',
      spot: spot.getStatusSnapshot(),
      spotType: spot.type,
      forced: true,
      urgency: this.exitUrgency,
      exitUrgency: this.exitUrgency,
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
        return this._interruptEntryToFastExit()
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
    this._useResumeFromPos = false

    const exitRes = this.engine.hidingSpotManager?.isPlayerHiding?.()
      ? this.engine.hidingSpotManager.exitActiveSpot({ forced: this._forcedExit })
      : {
          handled: true,
          action: 'exit',
          forced: this._forcedExit,
          spotType: spot.type,
          exitAnchor: { ...spot.entryAnchor },
          outwardYaw: this._facingCorridorYaw,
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

    const camPose = spot.getCameraPose()
    if (this.engine.cameraRig && camPose) {
      this.engine.cameraRig.setHidingState({
        ...camPose,
        transitionOnly: true,
      })
      this._syncCameraHidingHeights(1)
    }

    const isFast = this.exitUrgency === FLOOR_HATCH_EXIT_URGENCIES.FAST
    const prepDur = isFast
      ? FLOOR_HATCH_TIMINGS.fastExitPrepareSec
      : FLOOR_HATCH_TIMINGS.cautiousExitPrepareSec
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
      urgency: this.exitUrgency,
      exitUrgency: this.exitUrgency,
    }
  }

  cancel({
    immediate = true,
    reason = 'cancel',
    placeAtEntry = false,
    restorePosition = false,
  } = {}) {
    void immediate
    void reason
    const shouldRestoreToEntry = Boolean(placeAtEntry || restorePosition)
    const spot = this._spot
    const wasActive = this.isActive()
    if (
      this.engine?.hidingSpotManager?.isPlayerHiding?.() &&
      this.engine.hidingSpotManager.getActiveSpot()?.type ===
        HIDING_SPOT_TYPES.FLOOR_HATCH
    ) {
      this.engine.hidingSpotManager.exitActiveSpot({ forced: true })
    }

    if (spot) {
      spot.setCollidersSuppressed(false)
      spot.setExternalDoorOpenProgress(0)
      spot.setExternalDoorOpenProgress(null)
      spot.setDoorCutawayOpacity(1)
      if (shouldRestoreToEntry && this.engine?._playerWorldPos && spot.entryAnchor) {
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
    this.exitUrgency = FLOOR_HATCH_EXIT_URGENCIES.CAUTIOUS
    this._spot = null
    this._phaseElapsed = 0
    this._phaseDuration = 0
    this._cutawayOpacity = 1
    this._hatchOpenProgress = 0
    this._targetHatchOpenProgress = 0
    this._exitOpenStartProgress = 0
    this._lastConcealedIsThirdPerson = null
    this._forcedExit = false
    this._useResumeFromPos = false
    this._lastExitMeta = null
    this._resetAnimPayload()

    const engine = this.engine
    if (wasActive && engine) {
      if (engine._motionSample) {
        engine._motionSample.floorHatch = null
        engine._motionSample.moved = false
        engine._motionSample.actualSpeed = 0
      }
      engine._playerAnimator?.clearFloorHatchState?.()
      engine._syncHidingSpotColliders?.()
      if (engine.cameraRig) {
        if (
          engine.cameraRig.getHidingState?.()?.spotType ===
          HIDING_SPOT_TYPES.FLOOR_HATCH
        ) {
          engine.cameraRig.clearHidingState()
        }
        if (shouldRestoreToEntry && spot?.entryAnchor) {
          engine.cameraRig.setPlayerPosition(
            spot.entryAnchor.x,
            0,
            spot.entryAnchor.z
          )
          engine.cameraRig.setLookDirection(this._facingCorridorYaw, 0)
        }
      }
      engine.syncPlayerVisibility?.()
      engine._syncFlashlightRig?.()
      engine._updateFlashlightShadowCache?.()
      engine._notifyStealthChange?.(true)
    }
    return wasActive
  }

  handleDamage({ lethal = false } = {}) {
    if (this.isDisposed || !this.isActive()) return false
    if (lethal) {
      this.cancel({
        immediate: true,
        reason: 'lethal_damage',
        placeAtEntry: false,
      })
      return true
    }
    if (this.isEntering()) {
      const res = this._interruptEntryToFastExit()
      return Boolean(res?.handled)
    }
    if (this.isConcealed()) {
      const res = this.startExit({ forced: true })
      return Boolean(res?.handled)
    }
    if (
      this.isExiting() &&
      this.exitUrgency === FLOOR_HATCH_EXIT_URGENCIES.CAUTIOUS
    ) {
      this._escalateExitToFast()
      return true
    }
    return false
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
    if (this.exitUrgency === FLOOR_HATCH_EXIT_URGENCIES.FAST) return
    const prevRatio = clamp(
      this._phaseElapsed / Math.max(0.01, this._phaseDuration),
      0,
      1
    )
    this.exitUrgency = FLOOR_HATCH_EXIT_URGENCIES.FAST
    const fastDur =
      this.state === FLOOR_HATCH_STATES.EXITING_PREPARE
        ? FLOOR_HATCH_TIMINGS.fastExitPrepareSec
        : this.state === FLOOR_HATCH_STATES.EXITING_OPEN_HATCH
          ? FLOOR_HATCH_TIMINGS.fastExitOpenHatchSec
          : this.state === FLOOR_HATCH_STATES.EXITING_CLIMB_UP
            ? FLOOR_HATCH_TIMINGS.fastExitClimbUpSec
            : FLOOR_HATCH_TIMINGS.fastExitCloseStandSec
    this._phaseDuration = Math.max(0.01, fastDur)
    this._phaseElapsed = prevRatio * this._phaseDuration
  }

  _resetAnimPayload() {
    this._animPayload.mode = FLOOR_HATCH_ANIM_MODES.NONE
    this._animPayload.progress = 0
    this._animPayload.urgency = FLOOR_HATCH_EXIT_URGENCIES.CAUTIOUS
    this._animPayload.crouch = 0
    this._animPayload.reach = 0
    this._animPayload.descend = 0
    this._animPayload.openProgress = 0
    this._animPayload.cutawayOpacity = 1
    this._animPayload.settle = 0
    this._animPayload.headScan = 0
    this._animPayload.breathPhase = 0
    this._animPayload.approachMove = 0
  }

  getAnimatorPayload() {
    if (!this.isActive()) return null
    this._animPayload.openProgress = this._hatchOpenProgress
    this._animPayload.cutawayOpacity = this._cutawayOpacity
    return this._animPayload
  }

  _syncCameraHidingHeights(depthRatio) {
    const engine = this.engine
    if (!engine || !engine.cameraRig) return
    const rig = engine.cameraRig
    const camCfg = this._spot?.config?.cameraPose
    const baseEye = Number.isFinite(rig.config?.eyeHeight)
      ? rig.config.eyeHeight
      : 1.65
    const baseFollowH = Number.isFinite(rig.config?.followHeight)
      ? rig.config.followHeight
      : 2.2
    const baseFollowD = Number.isFinite(rig.config?.followDistance)
      ? rig.config.followDistance
      : 2.2
    const baseFreeLookH = Number.isFinite(rig.config?.freeLookTargetHeight)
      ? rig.config.freeLookTargetHeight
      : 1.05
    const c = clamp(depthRatio, 0, 1)

    const targetEye = Number.isFinite(camCfg?.eyeHeight) ? camCfg.eyeHeight : 1.14
    const targetFpEye = Number.isFinite(camCfg?.fpEyeHeight)
      ? camCfg.fpEyeHeight
      : targetEye
    const targetFpForwardOffset = Number.isFinite(camCfg?.fpForwardOffset)
      ? camCfg.fpForwardOffset
      : 0
    const targetFollowH = Number.isFinite(camCfg?.tpFollowHeight)
      ? camCfg.tpFollowHeight
      : 1.98
    const targetFollowD = Number.isFinite(camCfg?.tpFollowDistance)
      ? camCfg.tpFollowDistance
      : 1.28
    const targetFreeLookH = Number.isFinite(camCfg?.freeLookTargetHeight)
      ? camCfg.freeLookTargetHeight
      : 0.72

    rig.updateHidingPoseHeights(
      lerp(baseEye, targetEye, c),
      lerp(baseFollowH, targetFollowH, c),
      lerp(baseFollowD, targetFollowD, c),
      lerp(baseFreeLookH, targetFreeLookH, c),
      lerp(baseFollowH, targetFollowH, c),
      lerp(baseFreeLookH, targetFreeLookH, c),
      lerp(baseFollowD, targetFollowD, c),
      0,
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
    depthRatio = 0,
    dt = 0,
    tpCameraYaw = fpCameraYaw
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
      this._syncCameraHidingHeights(depthRatio)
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
      } else if (tpCameraYaw !== null) {
        const curPitch = engine.cameraRig.getLookDirection?.()?.pitch || 0
        const targetPitch =
          fpCameraPitch !== null ? fpCameraPitch * 0.5 : curPitch
        engine.cameraRig.setLookDirection(tpCameraYaw, targetPitch)
      }
    }
  }

  _isThirdPerson() {
    const engine = this.engine
    if (!engine) return false
    const mode = engine.cameraRig?.getMode?.() || engine.getCameraMode?.()
    return mode === CAMERA_MODES.THIRD_PERSON
  }

  _getConcealedTargetOpenProgress(isThirdPerson = this._isThirdPerson()) {
    return isThirdPerson ? 0 : FLOOR_HATCH_FP_PEEP_OPEN_PROGRESS
  }

  _syncSpotVisuals() {
    const spot = this._spot
    if (!spot) return
    spot.setExternalDoorOpenProgress(this._hatchOpenProgress)
    spot.setDoorCutawayOpacity(this._cutawayOpacity)
  }

  syncCameraModeState({ immediate = false } = {}) {
    if (this.isDisposed || !this.isActive() || !this._spot) return false
    const isThirdPerson = this._isThirdPerson()
    const fhState = this.state

    if (fhState === FLOOR_HATCH_STATES.CONCEALED) {
      this._targetHatchOpenProgress =
        this._getConcealedTargetOpenProgress(isThirdPerson)
      if (immediate) {
        this._hatchOpenProgress = this._targetHatchOpenProgress
      }
      this._cutawayOpacity = isThirdPerson ? FLOOR_HATCH_TP_CUTAWAY_OPACITY : 1
      if (
        this._lastConcealedIsThirdPerson !== null &&
        this._lastConcealedIsThirdPerson !== isThirdPerson &&
        this.engine?.cameraRig
      ) {
        const rig = this.engine.cameraRig
        if (isThirdPerson) {
          if (rig._hidingState?.active) {
            rig._hidingState.centerYaw = this._facingHatchYaw
          }
          if (rig.isFreeLookActive?.()) {
            rig.setCharacterYaw?.(this._facingCorridorYaw)
          } else {
            rig.setLookDirection(this._facingHatchYaw, -0.05)
          }
        } else {
          if (rig._hidingState?.active) {
            rig._hidingState.centerYaw = this._facingCorridorYaw
          }
          rig.setLookDirection(this._facingCorridorYaw, -0.05)
        }
      }
      this._lastConcealedIsThirdPerson = isThirdPerson
      this._animPayload.openProgress = this._hatchOpenProgress
      this._animPayload.cutawayOpacity = this._cutawayOpacity
      this._syncSpotVisuals()
      return true
    }

    if (
      fhState === FLOOR_HATCH_STATES.ENTERING_CLOSE_HATCH ||
      fhState === FLOOR_HATCH_STATES.EXITING_PREPARE
    ) {
      this._targetHatchOpenProgress =
        this._getConcealedTargetOpenProgress(isThirdPerson)
      if (immediate && fhState === FLOOR_HATCH_STATES.EXITING_PREPARE) {
        this._hatchOpenProgress = this._targetHatchOpenProgress
      }
      if (!isThirdPerson) {
        this._cutawayOpacity = 1
      } else if (fhState === FLOOR_HATCH_STATES.EXITING_PREPARE) {
        this._cutawayOpacity = FLOOR_HATCH_TP_CUTAWAY_OPACITY
      }
      this._animPayload.openProgress = this._hatchOpenProgress
      this._animPayload.cutawayOpacity = this._cutawayOpacity
      this._syncSpotVisuals()
      return true
    }

    if (fhState === FLOOR_HATCH_STATES.EXITING_OPEN_HATCH) {
      if (!isThirdPerson) {
        this._cutawayOpacity = 1
      }
      this._animPayload.openProgress = this._hatchOpenProgress
      this._animPayload.cutawayOpacity = this._cutawayOpacity
      this._syncSpotVisuals()
      return true
    }

    return false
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
      this.cancel({
        immediate: true,
        reason: 'commit_failed',
        placeAtEntry: true,
      })
      return
    }

    spot.setCollidersSuppressed(false)
    engine._syncHidingSpotColliders?.()

    this.state = FLOOR_HATCH_STATES.CONCEALED
    this._phaseElapsed = 0
    this._phaseDuration = 0
    const isThirdPerson = this._isThirdPerson()
    this._targetHatchOpenProgress =
      this._getConcealedTargetOpenProgress(isThirdPerson)
    this._hatchOpenProgress = this._targetHatchOpenProgress
    this._cutawayOpacity = isThirdPerson ? FLOOR_HATCH_TP_CUTAWAY_OPACITY : 1
    this._lastConcealedIsThirdPerson = isThirdPerson
    this._syncSpotVisuals()

    this._animPayload.mode = FLOOR_HATCH_ANIM_MODES.CONCEALED
    this._animPayload.progress = 1
    this._animPayload.urgency = FLOOR_HATCH_EXIT_URGENCIES.CAUTIOUS
    this._animPayload.crouch = 1.0
    this._animPayload.reach = 0
    this._animPayload.descend = 1
    this._animPayload.openProgress = this._hatchOpenProgress
    this._animPayload.cutawayOpacity = this._cutawayOpacity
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
        centerYaw: isThirdPerson
          ? this._facingHatchYaw
          : this._facingCorridorYaw,
      })
      if (isThirdPerson && engine.cameraRig.isFreeLookActive?.()) {
        engine.cameraRig.setCharacterYaw?.(this._facingCorridorYaw)
      } else if (isThirdPerson) {
        engine.cameraRig.setLookDirection(this._facingHatchYaw, -0.05)
      } else {
        engine.cameraRig.setLookDirection(this._facingCorridorYaw, -0.05)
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
      spot.setExternalDoorOpenProgress(0)
      spot.setExternalDoorOpenProgress(null)
      spot.setDoorCutawayOpacity(1)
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
    this._targetHatchOpenProgress = 0
    this._exitOpenStartProgress = 0
    this._lastConcealedIsThirdPerson = null
    this._cutawayOpacity = 1
    this._forcedExit = false
    this._useResumeFromPos = false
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
        engine.cameraRig.setPlayerPosition(
          this._approachPos.x,
          0,
          this._approachPos.z
        )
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

    const safeDt = Number.isFinite(dt) && dt > 0 ? dt : 0
    if (safeDt === 0) {
      return this._advanceStep(0)
    }

    let remaining = safeDt
    let result = this._updateResult
    while (remaining > 1e-6 && this.isActive() && !this.isDisposed) {
      const subDt = Math.min(remaining, MAX_SUBSTEP_DT)
      remaining -= subDt
      result = this._advanceStep(subDt)
      if (!result.active) break
    }
    return result
  }

  _advanceStep(dt) {
    if (this.isDisposed || !this.isActive() || !this._spot || !this.engine) {
      return this._setUpdateResult(false)
    }

    const engine = this.engine
    const spot = this._spot
    const isThirdPerson = this._isThirdPerson()
    const pitDepthAbs = Math.max(0.1, Math.abs(this._interiorPos.y || PIT_FLOOR_Y))

    const isTranslating =
      this.state === FLOOR_HATCH_STATES.ENTERING_APPROACH ||
      this.state === FLOOR_HATCH_STATES.ENTERING_TURN_STEP_DOWN ||
      this.state === FLOOR_HATCH_STATES.ENTERING_CLIMB_DOWN ||
      this.state === FLOOR_HATCH_STATES.ENTERING_SETTLE ||
      this.state === FLOOR_HATCH_STATES.EXITING_CLIMB_UP ||
      this.state === FLOOR_HATCH_STATES.EXITING_CLOSE_STAND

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

      if (
        this._lastConcealedIsThirdPerson !== null &&
        this._lastConcealedIsThirdPerson !== isThirdPerson
      ) {
        this.syncCameraModeState({ immediate: false })
      }

      this._targetHatchOpenProgress =
        this._getConcealedTargetOpenProgress(isThirdPerson)
      if (dt > 0) {
        const openAlpha = 1 - Math.exp(-14 * dt)
        this._hatchOpenProgress +=
          (this._targetHatchOpenProgress - this._hatchOpenProgress) * openAlpha
        if (
          Math.abs(this._targetHatchOpenProgress - this._hatchOpenProgress) <
          0.001
        ) {
          this._hatchOpenProgress = this._targetHatchOpenProgress
        }
      }

      const targetCutaway = isThirdPerson ? FLOOR_HATCH_TP_CUTAWAY_OPACITY : 1
      if (dt > 0) {
        const cutawayAlpha = 1 - Math.exp(-16 * dt)
        this._cutawayOpacity +=
          (targetCutaway - this._cutawayOpacity) * cutawayAlpha
        if (Math.abs(targetCutaway - this._cutawayOpacity) < 0.005) {
          this._cutawayOpacity = targetCutaway
        }
      } else {
        this._cutawayOpacity = targetCutaway
      }
      this._syncSpotVisuals()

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

      this._animPayload.mode = FLOOR_HATCH_ANIM_MODES.CONCEALED
      this._animPayload.progress = 1
      this._animPayload.urgency = FLOOR_HATCH_EXIT_URGENCIES.CAUTIOUS
      this._animPayload.crouch = 1.0
      this._animPayload.reach = 0
      this._animPayload.descend = 1
      this._animPayload.openProgress = this._hatchOpenProgress
      this._animPayload.cutawayOpacity = this._cutawayOpacity
      this._animPayload.settle = 1
      this._animPayload.headScan = 0
      this._animPayload.breathPhase = this._breathPhase
      this._animPayload.approachMove = 0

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

    // --- 1. APPROACH FRONT RIM OF HATCH ---
    if (this.state === FLOOR_HATCH_STATES.ENTERING_APPROACH) {
      const posT = easeOutCubic(t)
      const px = lerp(this._startPos.x, this._rimPos.x, posT)
      const py = lerp(this._startPos.y, 0, posT)
      const pz = lerp(this._startPos.z, this._rimPos.z, posT)
      const yaw = lerpAngle(this._startYaw, this._facingHatchYaw, posT)

      this._hatchOpenProgress = 0
      this._cutawayOpacity = 1
      this._syncSpotVisuals()
      this._applyPlayerTransform(px, py, pz, yaw, yaw, -0.08 * posT, 0, dt)

      this._animPayload.mode = FLOOR_HATCH_ANIM_MODES.ENTER_APPROACH
      this._animPayload.progress = t
      this._animPayload.urgency = FLOOR_HATCH_EXIT_URGENCIES.CAUTIOUS
      this._animPayload.crouch = 0.14 * posT
      this._animPayload.reach = 0
      this._animPayload.descend = 0
      this._animPayload.settle = 0
      this._animPayload.headScan = 0
      this._animPayload.breathPhase = this._breathPhase
      this._animPayload.approachMove = 1 - posT * 0.45

      if (this._phaseElapsed >= this._phaseDuration) {
        this._enterPhase(
          FLOOR_HATCH_STATES.ENTERING_CROUCH_REACH,
          FLOOR_HATCH_TIMINGS.enterCrouchReachSec
        )
      }
      return this._setUpdateResult(true)
    }

    // --- 2. CROUCH & REACH FOR WHEEL LATCH ---
    if (this.state === FLOOR_HATCH_STATES.ENTERING_CROUCH_REACH) {
      const reachT = smoothstep01(t)

      this._hatchOpenProgress = 0
      this._cutawayOpacity = 1
      this._syncSpotVisuals()
      this._applyPlayerTransform(
        this._rimPos.x,
        0,
        this._rimPos.z,
        this._facingHatchYaw,
        this._facingHatchYaw,
        -0.18 * reachT,
        0.18 * reachT,
        dt
      )

      this._animPayload.mode = FLOOR_HATCH_ANIM_MODES.ENTER_CROUCH_REACH
      this._animPayload.progress = t
      this._animPayload.urgency = FLOOR_HATCH_EXIT_URGENCIES.CAUTIOUS
      this._animPayload.crouch = lerp(0.14, 0.88, reachT)
      this._animPayload.reach = reachT
      this._animPayload.descend = 0
      this._animPayload.settle = 0
      this._animPayload.headScan = 0
      this._animPayload.breathPhase = this._breathPhase
      this._animPayload.approachMove = 0

      if (this._phaseElapsed >= this._phaseDuration) {
        this._enterPhase(
          FLOOR_HATCH_STATES.ENTERING_OPEN_HATCH,
          FLOOR_HATCH_TIMINGS.enterOpenHatchSec
        )
      }
      return this._setUpdateResult(true)
    }

    // --- 3. LIFT & SWING HATCH LID OPEN ON REAR HINGE ---
    if (this.state === FLOOR_HATCH_STATES.ENTERING_OPEN_HATCH) {
      const openT = smoothstep01(t)

      this._hatchOpenProgress = openT
      this._cutawayOpacity = 1
      this._syncSpotVisuals()
      this._applyPlayerTransform(
        this._rimPos.x,
        0,
        this._rimPos.z,
        this._facingHatchYaw,
        this._facingHatchYaw,
        lerp(-0.18, -0.1, openT),
        lerp(0.18, 0.1, openT),
        dt
      )

      this._animPayload.mode = FLOOR_HATCH_ANIM_MODES.ENTER_OPEN_HATCH
      this._animPayload.progress = t
      this._animPayload.urgency = FLOOR_HATCH_EXIT_URGENCIES.CAUTIOUS
      this._animPayload.crouch = lerp(0.88, 0.38, openT)
      this._animPayload.reach = lerp(1.0, 0.92, openT)
      this._animPayload.descend = 0
      this._animPayload.settle = 0
      this._animPayload.headScan = 0
      this._animPayload.breathPhase = this._breathPhase
      this._animPayload.approachMove = 0

      if (this._phaseElapsed >= this._phaseDuration) {
        this._enterPhase(
          FLOOR_HATCH_STATES.ENTERING_TURN_STEP_DOWN,
          FLOOR_HATCH_TIMINGS.enterTurnStepDownSec
        )
      }
      return this._setUpdateResult(true)
    }

    // --- 4. TURN 180 DEG TOWARD FRONT LADDER & STEP OVER COLLAR ONTO TOP RUNG ---
    if (this.state === FLOOR_HATCH_STATES.ENTERING_TURN_STEP_DOWN) {
      const stepT = smoothstep01(t)
      let px
      let py
      let pz
      if (t < 0.45) {
        const subT = smoothstep01(t / 0.45)
        px = lerp(this._rimPos.x, this._collarClearPos.x, subT)
        pz = lerp(this._rimPos.z, this._collarClearPos.z, subT)
        py = Math.sin(subT * Math.PI) * COLLAR_CLEAR_PEAK_Y
      } else {
        const subT = smoothstep01((t - 0.45) / 0.55)
        px = lerp(this._collarClearPos.x, this._ladderTopPos.x, subT)
        pz = lerp(this._collarClearPos.z, this._ladderTopPos.z, subT)
        py = lerp(0, this._ladderTopPos.y, subT)
      }
      const bodyYaw = lerpAngle(this._facingHatchYaw, this._facingCorridorYaw, stepT)
      const depthRatio = clamp(Math.max(0, -py) / pitDepthAbs, 0, 1)

      this._hatchOpenProgress = 1.0
      this._cutawayOpacity = 1
      this._syncSpotVisuals()
      this._applyPlayerTransform(
        px,
        py,
        pz,
        bodyYaw,
        bodyYaw,
        lerp(-0.1, -0.22, stepT),
        depthRatio,
        dt,
        this._facingHatchYaw
      )

      this._animPayload.mode = FLOOR_HATCH_ANIM_MODES.ENTER_TURN_STEP_DOWN
      this._animPayload.progress = t
      this._animPayload.urgency = FLOOR_HATCH_EXIT_URGENCIES.CAUTIOUS
      this._animPayload.crouch = lerp(0.38, 0.54, stepT)
      this._animPayload.reach = lerp(0.92, 0.72, stepT)
      this._animPayload.descend = depthRatio
      this._animPayload.settle = 0
      this._animPayload.headScan = 0
      this._animPayload.breathPhase = this._breathPhase
      this._animPayload.approachMove = 0

      if (this._phaseElapsed >= this._phaseDuration) {
        this._enterPhase(
          FLOOR_HATCH_STATES.ENTERING_CLIMB_DOWN,
          FLOOR_HATCH_TIMINGS.enterClimbDownSec
        )
      }
      return this._setUpdateResult(true)
    }

    // --- 5. CLIMB DOWN FRONT LADDER INTO PIT ---
    if (this.state === FLOOR_HATCH_STATES.ENTERING_CLIMB_DOWN) {
      const descT = smoothstep01(t)
      const px = lerp(this._ladderTopPos.x, this._ladderBottomPos.x, descT)
      const py = lerp(this._ladderTopPos.y, this._ladderBottomPos.y, descT)
      const pz = lerp(this._ladderTopPos.z, this._ladderBottomPos.z, descT)
      const depthRatio = clamp(Math.max(0, -py) / pitDepthAbs, 0, 1)

      this._hatchOpenProgress = 1.0
      this._cutawayOpacity = 1
      this._syncSpotVisuals()
      this._applyPlayerTransform(
        px,
        py,
        pz,
        this._facingCorridorYaw,
        this._facingCorridorYaw,
        -0.18,
        depthRatio,
        dt,
        this._facingHatchYaw
      )

      this._animPayload.mode = FLOOR_HATCH_ANIM_MODES.ENTER_CLIMB_DOWN
      this._animPayload.progress = t
      this._animPayload.urgency = FLOOR_HATCH_EXIT_URGENCIES.CAUTIOUS
      this._animPayload.crouch = lerp(0.54, 0.86, descT)
      this._animPayload.reach = 0.72
      this._animPayload.descend = depthRatio
      this._animPayload.settle = 0.2 * descT
      this._animPayload.headScan = 0
      this._animPayload.breathPhase = this._breathPhase
      this._animPayload.approachMove = 0

      if (this._phaseElapsed >= this._phaseDuration) {
        this._enterPhase(
          FLOOR_HATCH_STATES.ENTERING_SETTLE,
          FLOOR_HATCH_TIMINGS.enterSettleSec
        )
      }
      return this._setUpdateResult(true)
    }

    // --- 6. SETTLE BACK INTO COMPACT PIT CROUCH ---
    if (this.state === FLOOR_HATCH_STATES.ENTERING_SETTLE) {
      const settleT = smoothstep01(t)
      const px = lerp(this._ladderBottomPos.x, this._interiorPos.x, settleT)
      const py = this._interiorPos.y
      const pz = lerp(this._ladderBottomPos.z, this._interiorPos.z, settleT)

      this._hatchOpenProgress = 1.0
      this._cutawayOpacity = 1
      this._syncSpotVisuals()
      this._applyPlayerTransform(
        px,
        py,
        pz,
        this._facingCorridorYaw,
        this._facingCorridorYaw,
        lerp(-0.18, 0.14, settleT),
        1.0,
        dt,
        this._facingHatchYaw
      )

      this._animPayload.mode = FLOOR_HATCH_ANIM_MODES.ENTER_SETTLE
      this._animPayload.progress = t
      this._animPayload.urgency = FLOOR_HATCH_EXIT_URGENCIES.CAUTIOUS
      this._animPayload.crouch = lerp(0.86, 1.0, settleT)
      this._animPayload.reach = 0.75
      this._animPayload.descend = 1.0
      this._animPayload.settle = lerp(0.2, 1.0, settleT)
      this._animPayload.headScan = Math.sin(t * Math.PI) * 0.1
      this._animPayload.breathPhase = this._breathPhase
      this._animPayload.approachMove = 0

      if (this._phaseElapsed >= this._phaseDuration) {
        this._enterPhase(
          FLOOR_HATCH_STATES.ENTERING_CLOSE_HATCH,
          FLOOR_HATCH_TIMINGS.enterCloseHatchSec
        )
      }
      return this._setUpdateResult(true)
    }

    // --- 7. PULL HATCH LID SHUT OVERHEAD ---
    if (this.state === FLOOR_HATCH_STATES.ENTERING_CLOSE_HATCH) {
      const closeT = smoothstep01(t)
      this._targetHatchOpenProgress =
        this._getConcealedTargetOpenProgress(isThirdPerson)
      const hatchOpen = lerp(1.0, this._targetHatchOpenProgress, closeT)
      this._hatchOpenProgress = hatchOpen
      this._cutawayOpacity = isThirdPerson
        ? lerp(1.0, FLOOR_HATCH_TP_CUTAWAY_OPACITY, clamp(closeT / 0.85, 0, 1))
        : 1
      this._syncSpotVisuals()

      this._applyPlayerTransform(
        this._interiorPos.x,
        this._interiorPos.y,
        this._interiorPos.z,
        this._facingCorridorYaw,
        this._facingCorridorYaw,
        lerp(0.14, -0.05, closeT),
        1.0,
        dt,
        this._facingHatchYaw
      )

      this._animPayload.mode = FLOOR_HATCH_ANIM_MODES.ENTER_CLOSE_HATCH
      this._animPayload.progress = t
      this._animPayload.urgency = FLOOR_HATCH_EXIT_URGENCIES.CAUTIOUS
      this._animPayload.crouch = 1.0
      this._animPayload.reach = 0.82 * (1 - closeT * 0.7)
      this._animPayload.descend = 1.0
      this._animPayload.settle = 1.0
      this._animPayload.headScan = 0
      this._animPayload.breathPhase = this._breathPhase
      this._animPayload.approachMove = 0

      if (this._phaseElapsed >= this._phaseDuration) {
        this._commitConcealedState()
      }
      return this._setUpdateResult(true)
    }

    // --- EXIT SEQUENCE (CAUTIOUS OR FAST) ---
    const isFast = this.exitUrgency === FLOOR_HATCH_EXIT_URGENCIES.FAST

    // --- E1. PREPARE / PEEK & GRIP LID ---
    if (this.state === FLOOR_HATCH_STATES.EXITING_PREPARE) {
      const prepT = smoothstep01(t)
      const headScan = isFast ? 0 : Math.sin(t * Math.PI) * 0.18

      this._targetHatchOpenProgress =
        this._getConcealedTargetOpenProgress(isThirdPerson)
      if (dt > 0) {
        const openAlpha = 1 - Math.exp(-14 * dt)
        this._hatchOpenProgress +=
          (this._targetHatchOpenProgress - this._hatchOpenProgress) * openAlpha
        if (
          Math.abs(this._targetHatchOpenProgress - this._hatchOpenProgress) <
          0.001
        ) {
          this._hatchOpenProgress = this._targetHatchOpenProgress
        }
      }
      this._cutawayOpacity = isThirdPerson ? FLOOR_HATCH_TP_CUTAWAY_OPACITY : 1
      this._syncSpotVisuals()
      this._applyPlayerTransform(
        this._interiorPos.x,
        this._interiorPos.y,
        this._interiorPos.z,
        this._facingCorridorYaw,
        this._facingCorridorYaw,
        0.16 * prepT,
        1.0,
        dt,
        this._facingHatchYaw
      )

      this._animPayload.mode = isFast
        ? FLOOR_HATCH_ANIM_MODES.EXIT_PREPARE_FAST
        : FLOOR_HATCH_ANIM_MODES.EXIT_PREPARE_CAUTIOUS
      this._animPayload.progress = t
      this._animPayload.urgency = this.exitUrgency
      this._animPayload.crouch = 0.96
      this._animPayload.reach = prepT
      this._animPayload.descend = 1.0
      this._animPayload.settle = lerp(1, 0.4, prepT)
      this._animPayload.headScan = headScan
      this._animPayload.breathPhase = this._breathPhase
      this._animPayload.approachMove = 0

      if (this._phaseElapsed >= this._phaseDuration) {
        this._exitOpenStartProgress = this._hatchOpenProgress
        const openDur = isFast
          ? FLOOR_HATCH_TIMINGS.fastExitOpenHatchSec
          : FLOOR_HATCH_TIMINGS.cautiousExitOpenHatchSec
        this._enterPhase(FLOOR_HATCH_STATES.EXITING_OPEN_HATCH, openDur)
      }
      return this._setUpdateResult(true)
    }

    // --- E2. PUSH HATCH LID OPEN & STEP FORWARD TO LADDER BASE ---
    if (this.state === FLOOR_HATCH_STATES.EXITING_OPEN_HATCH) {
      const openT = smoothstep01(t)
      const startX = this._useResumeFromPos ? this._resumePos.x : this._interiorPos.x
      const startY = this._useResumeFromPos ? this._resumePos.y : this._interiorPos.y
      const startZ = this._useResumeFromPos ? this._resumePos.z : this._interiorPos.z
      const px = lerp(startX, this._ladderBottomPos.x, openT)
      const py = lerp(startY, this._ladderBottomPos.y, openT)
      const pz = lerp(startZ, this._ladderBottomPos.z, openT)

      const startOpen = Number.isFinite(this._exitOpenStartProgress)
        ? this._exitOpenStartProgress
        : this._getConcealedTargetOpenProgress(isThirdPerson)
      this._hatchOpenProgress = lerp(startOpen, 1.0, openT)
      this._cutawayOpacity = isThirdPerson
        ? lerp(FLOOR_HATCH_TP_CUTAWAY_OPACITY, 1.0, clamp(openT / 0.55, 0, 1))
        : 1
      this._syncSpotVisuals()
      this._applyPlayerTransform(
        px,
        py,
        pz,
        this._facingCorridorYaw,
        this._facingCorridorYaw,
        0.18,
        clamp(Math.max(0, -py) / pitDepthAbs, 0, 1),
        dt,
        this._facingHatchYaw
      )

      this._animPayload.mode = isFast
        ? FLOOR_HATCH_ANIM_MODES.EXIT_OPEN_HATCH_FAST
        : FLOOR_HATCH_ANIM_MODES.EXIT_OPEN_HATCH_CAUTIOUS
      this._animPayload.progress = t
      this._animPayload.urgency = this.exitUrgency
      this._animPayload.crouch = lerp(0.96, 0.82, openT)
      this._animPayload.reach = 0.9
      this._animPayload.descend = 1.0
      this._animPayload.settle = 0.3 * (1 - openT)
      this._animPayload.headScan = isFast ? 0 : Math.sin(t * Math.PI * 2) * 0.25
      this._animPayload.breathPhase = this._breathPhase
      this._animPayload.approachMove = 0

      if (this._phaseElapsed >= this._phaseDuration) {
        this._useResumeFromPos = false
        this._hatchOpenProgress = 1.0
        const climbDur = isFast
          ? FLOOR_HATCH_TIMINGS.fastExitClimbUpSec
          : FLOOR_HATCH_TIMINGS.cautiousExitClimbUpSec
        this._enterPhase(FLOOR_HATCH_STATES.EXITING_CLIMB_UP, climbDur)
      }
      return this._setUpdateResult(true)
    }

    // --- E3. CLIMB UP FRONT LADDER & STEP OUT OVER COLLAR ---
    if (this.state === FLOOR_HATCH_STATES.EXITING_CLIMB_UP) {
      let px
      let py
      let pz
      let bodyYaw = this._facingCorridorYaw

      const climbStartX = this._useResumeFromPos
        ? this._resumePos.x
        : this._ladderBottomPos.x
      const climbStartY = this._useResumeFromPos
        ? this._resumePos.y
        : this._ladderBottomPos.y
      const climbStartZ = this._useResumeFromPos
        ? this._resumePos.z
        : this._ladderBottomPos.z

      if (t < 0.58) {
        const subT = (isFast ? easeOutCubic : smoothstep01)(t / 0.58)
        px = lerp(climbStartX, this._ladderTopPos.x, subT)
        py = lerp(climbStartY, this._ladderTopPos.y, subT)
        pz = lerp(climbStartZ, this._ladderTopPos.z, subT)
      } else {
        const outT = smoothstep01((t - 0.58) / 0.42)
        if (outT < 0.5) {
          const arcT = outT / 0.5
          px = lerp(this._ladderTopPos.x, this._collarClearPos.x, arcT)
          pz = lerp(this._ladderTopPos.z, this._collarClearPos.z, arcT)
          py =
            lerp(this._ladderTopPos.y, 0, arcT) +
            Math.sin(arcT * Math.PI) * COLLAR_CLEAR_PEAK_Y
        } else {
          const landT = (outT - 0.5) / 0.5
          px = lerp(this._collarClearPos.x, this._rimPos.x, landT)
          pz = lerp(this._collarClearPos.z, this._rimPos.z, landT)
          py = Math.sin(landT * Math.PI) * (COLLAR_CLEAR_PEAK_Y * 0.45)
          bodyYaw = lerpAngle(
            this._facingCorridorYaw,
            this._facingHatchYaw,
            landT
          )
        }
      }

      const depthRatio = clamp(Math.max(0, -py) / pitDepthAbs, 0, 1)
      this._hatchOpenProgress = 1.0
      this._cutawayOpacity = 1
      this._syncSpotVisuals()
      this._applyPlayerTransform(
        px,
        py,
        pz,
        bodyYaw,
        bodyYaw,
        lerp(0.12, -0.06, clamp(t, 0, 1)),
        depthRatio,
        dt
      )

      this._animPayload.mode = isFast
        ? FLOOR_HATCH_ANIM_MODES.EXIT_CLIMB_UP_FAST
        : FLOOR_HATCH_ANIM_MODES.EXIT_CLIMB_UP_CAUTIOUS
      this._animPayload.progress = t
      this._animPayload.urgency = this.exitUrgency
      this._animPayload.crouch = lerp(0.74, 0.36, smoothstep01(t))
      this._animPayload.reach = 0.75 * (1 - t * 0.3)
      this._animPayload.descend = depthRatio
      this._animPayload.settle = 0
      this._animPayload.headScan = isFast ? 0 : Math.sin(t * Math.PI * 1.5) * 0.2
      this._animPayload.breathPhase = this._breathPhase
      this._animPayload.approachMove = t * 0.4

      if (this._phaseElapsed >= this._phaseDuration) {
        this._useResumeFromPos = false
        const closeStandDur = isFast
          ? FLOOR_HATCH_TIMINGS.fastExitCloseStandSec
          : FLOOR_HATCH_TIMINGS.cautiousExitCloseStandSec
        this._enterPhase(FLOOR_HATCH_STATES.EXITING_CLOSE_STAND, closeStandDur)
      }
      return this._setUpdateResult(true)
    }

    // --- E4. CLOSE LID FROM RIM & STEP BACK TO CORRIDOR STAND ---
    if (this.state === FLOOR_HATCH_STATES.EXITING_CLOSE_STAND) {
      const startX = this._useResumeFromPos ? this._resumePos.x : this._rimPos.x
      const startY = this._useResumeFromPos ? this._resumePos.y : 0
      const startZ = this._useResumeFromPos ? this._resumePos.z : this._rimPos.z
      const closePortion = smoothstep01(clamp(t / 0.55, 0, 1))
      const standPortion = smoothstep01(clamp((t - 0.4) / 0.6, 0, 1))

      const px = lerp(startX, this._approachPos.x, standPortion)
      const py = lerp(startY, 0, standPortion)
      const pz = lerp(startZ, this._approachPos.z, standPortion)
      const bodyYaw = lerpAngle(
        this._facingHatchYaw,
        this._facingCorridorYaw,
        standPortion
      )

      const initialOpen = this._useResumeFromPos ? this._hatchOpenProgress : 1.0
      this._hatchOpenProgress = lerp(initialOpen, 0, closePortion)
      this._cutawayOpacity = 1
      this._syncSpotVisuals()
      this._applyPlayerTransform(
        px,
        py,
        pz,
        bodyYaw,
        bodyYaw,
        0,
        0,
        dt
      )

      this._animPayload.mode = isFast
        ? FLOOR_HATCH_ANIM_MODES.EXIT_CLOSE_STAND_FAST
        : FLOOR_HATCH_ANIM_MODES.EXIT_CLOSE_STAND_CAUTIOUS
      this._animPayload.progress = t
      this._animPayload.urgency = this.exitUrgency
      this._animPayload.crouch = lerp(0.36, 0, standPortion)
      this._animPayload.reach = 0.65 * (1 - closePortion)
      this._animPayload.descend = 0
      this._animPayload.settle = 0
      this._animPayload.headScan = 0
      this._animPayload.breathPhase = this._breathPhase
      this._animPayload.approachMove = standPortion * (1 - standPortion * 0.4)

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
