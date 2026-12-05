// Storage shelves hiding spot controller for Wraith, Phantom, and Revenant encounters
import { HIDING_SPOT_TYPES, localToWorldSpotOffset } from '../mechanics/hidingConfig.js'
import { hasLineOfSightInMaze } from '../world/gridCollision.js'
import { CAMERA_MODES } from './CameraRig.js'
import { ENEMY_STATES } from './EnemyAgent.js'
import { STORAGE_SHELVES_ANIM_MODES } from './PlayerAnimator.js'

export { STORAGE_SHELVES_ANIM_MODES }

export const STORAGE_SHELVES_STATES = {
  IDLE: 'idle',
  ENTERING_APPROACH: 'entering_approach',
  ENTERING_CROUCH: 'entering_crouch',
  ENTERING_SWEEP_TARP: 'entering_sweep_tarp',
  ENTERING_STEP_IN: 'entering_step_in',
  ENTERING_TUCK: 'entering_tuck',
  ENTERING_SETTLE: 'entering_settle',
  CONCEALED: 'concealed',
  EXITING_PREPARE: 'exiting_prepare',
  EXITING_SWEEP_TARP: 'exiting_sweep_tarp',
  EXITING_EMERGE: 'exiting_emerge',
  EXITING_STAND: 'exiting_stand',
}

export const STORAGE_SHELVES_EXIT_URGENCIES = {
  FAST: 'fast',
  CAUTIOUS: 'cautious',
}

export const STORAGE_SHELVES_TIMINGS = {
  enterApproachSec: 0.22,
  enterCrouchSec: 0.24,
  enterSweepTarpSec: 0.26,
  enterStepInSec: 0.36,
  enterTuckSec: 0.26,
  enterSettleSec: 0.2,
  cautiousExitPrepareSec: 0.22,
  cautiousExitSweepSec: 0.24,
  cautiousExitEmergeSec: 0.4,
  cautiousExitStandSec: 0.26,
  fastExitPrepareSec: 0.06,
  fastExitSweepSec: 0.12,
  fastExitEmergeSec: 0.24,
  fastExitStandSec: 0.14,
  enemyThreatRadius: 6.2,
  enemyChaseThreatRadius: 8.2,
  enemySightThreatRadius: 7.5,
}

export const STORAGE_SHELVES_CONCEALED_BODY_YAW_OFFSET = 0.16
export const STORAGE_SHELVES_TP_CUTAWAY_OPACITY = 0.28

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
  const cx = origin?.x || 0
  const cz = origin?.z || 0
  const resolved = localToWorldSpotOffset(cx, cz, yaw || 0, localX, localZ)
  out.x = resolved.x
  out.z = resolved.z
  return out
}

/**
 * Coordinates the complete Storage Shelves physical walk-in hiding experience:
 * continuous approach, entrance assessment crouch, balance-braced tarpaulin sweep,
 * shoulder-angled crouched step-in beneath the mid-shelf deck, limb tuck,
 * compact concealed posture inside the open floor bay, isolated tarp cutaway,
 * and enemy-aware cautious/fast exit.
 */
export class StorageShelvesHidingController {
  constructor(engine) {
    this.engine = engine
    this.isDisposed = false
    this.state = STORAGE_SHELVES_STATES.IDLE
    this.exitUrgency = STORAGE_SHELVES_EXIT_URGENCIES.CAUTIOUS

    this._spot = null
    this._phaseElapsed = 0
    this._phaseDuration = 0
    this._spottedEntering = false
    this._forcedExit = false
    this._lastExitMeta = null
    this._breathPhase = 0
    this._stepPhase = 0
    this._entrySoundEmitted = false
    this._cutawayOpacity = 1
    this._tarpOpenProgress = 0
    this._approachDist = 0

    this._startPos = { x: 0, y: 0, z: 0 }
    this._approachPos = { x: 0, y: 0, z: 0 }
    this._thresholdPos = { x: 0, y: 0, z: 0 }
    this._stepInEndPos = { x: 0, y: 0, z: 0 }
    this._interiorPos = { x: 0, y: 0, z: 0 }
    this._exitPos = { x: 0, y: 0, z: 0 }

    this._startYaw = 0
    this._startLookYaw = 0
    this._startPitch = 0
    this._facingShelvesYaw = 0
    this._facingOutwardYaw = 0
    this._stepInBodyYaw = 0
    this._concealedBodyYaw = 0
    this._currentBodyYaw = 0
    this._exitStartYaw = 0

    this._animPayload = {
      mode: STORAGE_SHELVES_ANIM_MODES.NONE,
      progress: 0,
      urgency: STORAGE_SHELVES_EXIT_URGENCIES.CAUTIOUS,
      crouch: 0,
      reach: 0,
      sweep: 0,
      brace: 0,
      stepIn: 0,
      stepPhase: 0,
      stepDrive: 0,
      tuck: 0,
      settle: 0,
      tarpOpen: 0,
      cutawayOpacity: 1,
      shoulderAngle: 0,
      headScan: 0,
      gazePitch: 0,
      lookOutYaw: 0,
      breathPhase: 0,
      approachMove: 0,
      concealedYawOffset: STORAGE_SHELVES_CONCEALED_BODY_YAW_OFFSET,
    }

    this._updateResult = {
      state: this.state,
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

  getTarpOpenProgress() {
    return this._tarpOpenProgress
  }

  isActive() {
    return this.state !== STORAGE_SHELVES_STATES.IDLE
  }

  isEntering() {
    return (
      this.state === STORAGE_SHELVES_STATES.ENTERING_APPROACH ||
      this.state === STORAGE_SHELVES_STATES.ENTERING_CROUCH ||
      this.state === STORAGE_SHELVES_STATES.ENTERING_SWEEP_TARP ||
      this.state === STORAGE_SHELVES_STATES.ENTERING_STEP_IN ||
      this.state === STORAGE_SHELVES_STATES.ENTERING_TUCK ||
      this.state === STORAGE_SHELVES_STATES.ENTERING_SETTLE
    )
  }

  isConcealed() {
    return this.state === STORAGE_SHELVES_STATES.CONCEALED
  }

  isExiting() {
    return (
      this.state === STORAGE_SHELVES_STATES.EXITING_PREPARE ||
      this.state === STORAGE_SHELVES_STATES.EXITING_SWEEP_TARP ||
      this.state === STORAGE_SHELVES_STATES.EXITING_EMERGE ||
      this.state === STORAGE_SHELVES_STATES.EXITING_STAND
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
        urgency: STORAGE_SHELVES_EXIT_URGENCIES.FAST,
        nearestEnemyDistance: Infinity,
        threateningEnemyId: null,
        reason: 'forced_ejection',
      }
    }

    const engine = this.engine
    const maze = engine?._currentMaze
    const enemies = engine?.enemyManager?.getEnemies?.() || []
    const refPos = spot?.entryAnchor || spot?.worldPos || engine?._playerWorldPos
    if (!refPos || enemies.length === 0) {
      return {
        urgency: STORAGE_SHELVES_EXIT_URGENCIES.CAUTIOUS,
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
      if (dist < nearestDist) nearestDist = dist

      const isHighAlert =
        enemy.state === ENEMY_STATES.CHASE ||
        enemy.state === ENEMY_STATES.ATTACK ||
        enemy.state === ENEMY_STATES.INVESTIGATE ||
        enemy.state === 'chase' ||
        enemy.state === 'attack' ||
        enemy.state === 'investigate'
      const curThreat = isHighAlert
        ? STORAGE_SHELVES_TIMINGS.enemyChaseThreatRadius
        : STORAGE_SHELVES_TIMINGS.enemyThreatRadius

      if (dist <= curThreat) {
        return {
          urgency: STORAGE_SHELVES_EXIT_URGENCIES.FAST,
          nearestEnemyDistance: dist,
          threateningEnemyId: enemy.id || `enemy-${i}`,
          reason: isHighAlert ? 'enemy_alert_or_chase' : 'enemy_proximity',
        }
      }

      if (
        dist <= STORAGE_SHELVES_TIMINGS.enemySightThreatRadius &&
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
          urgency: STORAGE_SHELVES_EXIT_URGENCIES.FAST,
          nearestEnemyDistance: dist,
          threateningEnemyId: enemy.id || `enemy-${i}`,
          reason: 'enemy_sightline',
        }
      }
    }

    return {
      urgency: STORAGE_SHELVES_EXIT_URGENCIES.CAUTIOUS,
      nearestEnemyDistance: nearestDist,
      threateningEnemyId: null,
      reason: nearestDist < 10 ? 'nearby_safe' : 'area_clear',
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
      spot.type !== HIDING_SPOT_TYPES.STORAGE_SHELVES ||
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

    const spotOrigin = spot.worldPos || spot
    if (!Number.isFinite(spotOrigin?.x) || !Number.isFinite(spotOrigin?.z)) {
      return { handled: false, action: null, reason: 'invalid_spot_origin' }
    }

    this._spot = spot
    this._spottedEntering = Boolean(spottedEntering)
    this._forcedExit = false
    this._lastExitMeta = null
    this._entrySoundEmitted = false
    this._breathPhase = 0
    this._stepPhase = 0
    this._tarpOpenProgress = 0
    this._cutawayOpacity = 1

    this._startPos.x = playerPos.x
    this._startPos.y = playerPos.y || 0
    this._startPos.z = playerPos.z

    const wallYaw = Number.isFinite(spot.wallYaw) ? spot.wallYaw : 0
    const cfg = spot.config || {}
    const interiorLocal = cfg.placement?.interiorLocal || {
      x: -0.02,
      y: 0,
      z: -0.06,
    }
    const entryLocal = cfg.placement?.entryLocal || { x: 0, z: 0.94 }

    localToWorldXZ(spotOrigin, wallYaw, entryLocal.x || 0, Math.min(entryLocal.z || 0.94, 0.88), this._approachPos)
    this._approachPos.y = 0

    localToWorldXZ(spotOrigin, wallYaw, interiorLocal.x ?? -0.02, 0.34, this._thresholdPos)
    this._thresholdPos.y = 0

    localToWorldXZ(spotOrigin, wallYaw, interiorLocal.x ?? -0.02, 0.03, this._stepInEndPos)
    this._stepInEndPos.y = interiorLocal.y || 0

    if (
      spot.interiorAnchor &&
      Number.isFinite(spot.interiorAnchor.x) &&
      Number.isFinite(spot.interiorAnchor.z)
    ) {
      this._interiorPos.x = spot.interiorAnchor.x
      this._interiorPos.y = spot.interiorAnchor.y || 0
      this._interiorPos.z = spot.interiorAnchor.z
    } else {
      localToWorldXZ(
        spotOrigin,
        wallYaw,
        interiorLocal.x ?? -0.02,
        interiorLocal.z ?? -0.06,
        this._interiorPos
      )
      this._interiorPos.y = interiorLocal.y || 0
    }

    if (
      spot.entryAnchor &&
      Number.isFinite(spot.entryAnchor.x) &&
      Number.isFinite(spot.entryAnchor.z)
    ) {
      this._exitPos.x = spot.entryAnchor.x
      this._exitPos.y = 0
      this._exitPos.z = spot.entryAnchor.z
    } else {
      localToWorldXZ(
        spotOrigin,
        wallYaw,
        entryLocal.x || 0,
        entryLocal.z || 0.94,
        this._exitPos
      )
      this._exitPos.y = 0
    }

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
          : wallYaw
    )
    this._startLookYaw = Number.isFinite(rigYaw)
      ? normalizeAngle(rigYaw)
      : this._startYaw
    this._startPitch = Number.isFinite(rigPitch) ? rigPitch : 0

    // Player rig forward is `-Z`:
    // wallYaw faces `-Z_spot` (into the shelves);
    // wallYaw + PI faces `+Z_spot` (outward into the corridor).
    this._facingShelvesYaw = normalizeAngle(wallYaw)
    this._facingOutwardYaw = normalizeAngle(wallYaw + Math.PI)
    this._stepInBodyYaw = normalizeAngle(this._facingShelvesYaw + 0.24)
    this._concealedBodyYaw = normalizeAngle(
      this._facingOutwardYaw + STORAGE_SHELVES_CONCEALED_BODY_YAW_OFFSET
    )
    this._currentBodyYaw = this._startYaw

    spot.setCollidersSuppressed(true)
    this.engine._syncHidingSpotColliders?.()
    spot.setExternalDoorOpenProgress(0)
    spot.setDoorCutawayOpacity(1)

    if (this.engine._motionSample) {
      this.engine._motionSample.moved = false
      this.engine._motionSample.isSprinting = false
      this.engine._motionSample.actualSpeed = 0
    }
    this.engine._isSprintingThisTick = false
    this.engine._isTraversingPipe = false
    this.engine._playerVerticalVelocity = 0
    this.engine._playerGrounded = true

    const approachDur =
      this._approachDist <= 0.05
        ? 0.1
        : STORAGE_SHELVES_TIMINGS.enterApproachSec +
          clamp((this._approachDist - 0.25) / 4.2, 0, 0.26)
    this._enterPhase(STORAGE_SHELVES_STATES.ENTERING_APPROACH, approachDur)

    const camPose = spot.getCameraPose?.()
    if (this.engine.cameraRig && camPose) {
      this.engine.cameraRig.setHidingState({
        ...camPose,
        transitionOnly: true,
      })
      this._syncCameraHidingHeights(0)
    }

    this.engine.audioEngine?.onHidingInteraction?.(
      'enter',
      HIDING_SPOT_TYPES.STORAGE_SHELVES,
      this._approachPos
    )
    this.engine.syncPlayerVisibility?.()
    this.engine._notifyStealthChange?.(true)

    return {
      handled: true,
      action: 'enter_start',
      interactableKind: 'hiding_spot',
      spot: spot.getStatusSnapshot?.() || null,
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
      return { handled: false, action: null, reason: 'not_in_storage_shelves' }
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
          spotType: HIDING_SPOT_TYPES.STORAGE_SHELVES,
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
    this._stepPhase = 0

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
            ? spot.config?.ejectSoundRange
            : spot.config?.exitSoundRange,
          subtitle: this._forcedExit
            ? spot.config?.subtitles?.eject
            : spot.config?.subtitles?.exit,
          spot: spot.getStatusSnapshot?.() || null,
        }

    this._lastExitMeta = exitRes

    spot.setCollidersSuppressed(true)
    this.engine._syncHidingSpotColliders?.()
    if (this.engine._motionSample) {
      this.engine._motionSample.moved = false
      this.engine._motionSample.isSprinting = false
      this.engine._motionSample.actualSpeed = 0
    }

    const isThirdPerson = this._isThirdPerson()
    this._cutawayOpacity = isThirdPerson ? STORAGE_SHELVES_TP_CUTAWAY_OPACITY : 1
    spot.setDoorCutawayOpacity(this._cutawayOpacity)

    const camPose = spot.getCameraPose?.()
    if (this.engine.cameraRig && camPose) {
      this.engine.cameraRig.setHidingState({
        ...camPose,
        transitionOnly: true,
      })
      this._syncCameraHidingHeights(1)
    }

    const prepDur =
      this.exitUrgency === STORAGE_SHELVES_EXIT_URGENCIES.FAST
        ? STORAGE_SHELVES_TIMINGS.fastExitPrepareSec
        : STORAGE_SHELVES_TIMINGS.cautiousExitPrepareSec
    this._enterPhase(STORAGE_SHELVES_STATES.EXITING_PREPARE, prepDur)

    if (exitRes?.soundRange > 0) {
      this.engine.emitSound?.(
        spot.entryAnchor || this._exitPos,
        this.exitUrgency === STORAGE_SHELVES_EXIT_URGENCIES.CAUTIOUS
          ? exitRes.soundRange * 0.72
          : exitRes.soundRange,
        this._forcedExit ? 0.9 : 0.6
      )
    }
    this.engine.audioEngine?.onHidingInteraction?.(
      this._forcedExit ? 'eject' : 'exit',
      HIDING_SPOT_TYPES.STORAGE_SHELVES,
      spot.entryAnchor || this._exitPos
    )
    this.engine.syncPlayerVisibility?.()
    this.engine._notifyEnemiesOnHidingExit?.(spot, {
      forced: this._forcedExit,
      exitWorldPos: spot.entryAnchor || this._exitPos,
    })
    this.engine._notifyStealthChange?.(true)

    return {
      handled: true,
      action: this._forcedExit ? 'eject_start' : 'exit_start',
      interactableKind: 'hiding_spot',
      spot: exitRes?.spot || spot.getStatusSnapshot?.() || null,
      spotType: spot.type,
      forced: this._forcedExit,
      exitUrgency: this.exitUrgency,
      nearestEnemyDistance: assessment.nearestEnemyDistance,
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
        HIDING_SPOT_TYPES.STORAGE_SHELVES
    ) {
      this.engine.hidingSpotManager.exitActiveSpot({ forced: true })
    }

    if (spot) {
      spot.setDoorCutawayOpacity(1)
      spot.setExternalDoorOpenProgress(0)
      spot.setExternalDoorOpenProgress(null)
      spot.setCollidersSuppressed(false)
      if (
        shouldRestoreToEntry &&
        this.engine?._playerWorldPos &&
        spot.entryAnchor
      ) {
        this._applyPlayerTransform(
          spot.entryAnchor.x,
          0,
          spot.entryAnchor.z,
          this._facingOutwardYaw,
          null,
          null,
          0,
          0
        )
      }
    }

    this.state = STORAGE_SHELVES_STATES.IDLE
    this.exitUrgency = STORAGE_SHELVES_EXIT_URGENCIES.CAUTIOUS
    this._spot = null
    this._phaseElapsed = 0
    this._phaseDuration = 0
    this._spottedEntering = false
    this._forcedExit = false
    this._lastExitMeta = null
    this._entrySoundEmitted = false
    this._approachDist = 0
    this._stepPhase = 0
    this._cutawayOpacity = 1
    this._tarpOpenProgress = 0
    this._resetAnimPayload()

    if (wasActive && this.engine) {
      if (this.engine._motionSample) {
        this.engine._motionSample.storageShelves = null
        this.engine._motionSample.moved = false
        this.engine._motionSample.isSprinting = false
        this.engine._motionSample.actualSpeed = 0
      }
      this.engine._playerAnimator?.clearStorageShelvesState?.()
      if (
        this.engine.cameraRig?.getHidingState?.()?.spotType ===
        HIDING_SPOT_TYPES.STORAGE_SHELVES
      ) {
        this.engine.cameraRig.clearHidingState()
      }
      if (shouldRestoreToEntry && spot?.entryAnchor && this.engine.cameraRig) {
        this.engine.cameraRig.setPlayerPosition(
          spot.entryAnchor.x,
          0,
          spot.entryAnchor.z
        )
        this.engine.cameraRig.setLookDirection(this._facingOutwardYaw, 0)
      } else if (
        this.engine.cameraRig?.setPlayerPosition &&
        this.engine._playerWorldPos
      ) {
        this.engine.cameraRig.setPlayerPosition(
          this.engine._playerWorldPos.x,
          this.engine._playerWorldPos.y,
          this.engine._playerWorldPos.z
        )
      }
      this.engine._syncHidingSpotColliders?.()
      this.engine.syncPlayerVisibility?.()
      this.engine._syncFlashlightRig?.()
      this.engine._updateFlashlightShadowCache?.()
      this.engine._notifyStealthChange?.(true)
    }
    return wasActive
  }

  interruptClear({ immediate = false, reason = 'interrupted' } = {}) {
    if (!this.isActive()) return false
    if (immediate) {
      return this.cancel({
        immediate: true,
        reason,
        placeAtEntry: true,
      })
    }
    const res = this.startExit({ forced: true })
    return Boolean(res?.handled)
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
      this.exitUrgency === STORAGE_SHELVES_EXIT_URGENCIES.CAUTIOUS
    ) {
      this._escalateExitToFast()
      return true
    }
    return false
  }

  _escalateExitToFast() {
    if (this.exitUrgency === STORAGE_SHELVES_EXIT_URGENCIES.FAST) return
    const prevRatio = clamp(
      this._phaseElapsed / Math.max(0.01, this._phaseDuration),
      0,
      1
    )
    this.exitUrgency = STORAGE_SHELVES_EXIT_URGENCIES.FAST
    const fastDur =
      this.state === STORAGE_SHELVES_STATES.EXITING_PREPARE
        ? STORAGE_SHELVES_TIMINGS.fastExitPrepareSec
        : this.state === STORAGE_SHELVES_STATES.EXITING_SWEEP_TARP
          ? STORAGE_SHELVES_TIMINGS.fastExitSweepSec
          : this.state === STORAGE_SHELVES_STATES.EXITING_EMERGE
            ? STORAGE_SHELVES_TIMINGS.fastExitEmergeSec
            : STORAGE_SHELVES_TIMINGS.fastExitStandSec
    this._phaseDuration = Math.max(0.01, fastDur)
    this._phaseElapsed = prevRatio * this._phaseDuration
  }

  reset() {
    return this.cancel({ immediate: true, reason: 'reset' })
  }

  _modeForState(state) {
    const isFast = this.exitUrgency === STORAGE_SHELVES_EXIT_URGENCIES.FAST
    switch (state) {
      case STORAGE_SHELVES_STATES.ENTERING_APPROACH:
        return STORAGE_SHELVES_ANIM_MODES.ENTER_APPROACH
      case STORAGE_SHELVES_STATES.ENTERING_CROUCH:
        return STORAGE_SHELVES_ANIM_MODES.ENTER_CROUCH
      case STORAGE_SHELVES_STATES.ENTERING_SWEEP_TARP:
        return STORAGE_SHELVES_ANIM_MODES.ENTER_SWEEP_TARP
      case STORAGE_SHELVES_STATES.ENTERING_STEP_IN:
        return STORAGE_SHELVES_ANIM_MODES.ENTER_STEP_IN
      case STORAGE_SHELVES_STATES.ENTERING_TUCK:
        return STORAGE_SHELVES_ANIM_MODES.ENTER_TUCK
      case STORAGE_SHELVES_STATES.ENTERING_SETTLE:
        return STORAGE_SHELVES_ANIM_MODES.ENTER_SETTLE
      case STORAGE_SHELVES_STATES.CONCEALED:
        return STORAGE_SHELVES_ANIM_MODES.CONCEALED
      case STORAGE_SHELVES_STATES.EXITING_PREPARE:
        return isFast
          ? STORAGE_SHELVES_ANIM_MODES.EXIT_PREPARE_FAST
          : STORAGE_SHELVES_ANIM_MODES.EXIT_PREPARE_CAUTIOUS
      case STORAGE_SHELVES_STATES.EXITING_SWEEP_TARP:
        return isFast
          ? STORAGE_SHELVES_ANIM_MODES.EXIT_SWEEP_FAST
          : STORAGE_SHELVES_ANIM_MODES.EXIT_SWEEP_CAUTIOUS
      case STORAGE_SHELVES_STATES.EXITING_EMERGE:
        return isFast
          ? STORAGE_SHELVES_ANIM_MODES.EXIT_EMERGE_FAST
          : STORAGE_SHELVES_ANIM_MODES.EXIT_EMERGE_CAUTIOUS
      case STORAGE_SHELVES_STATES.EXITING_STAND:
        return isFast
          ? STORAGE_SHELVES_ANIM_MODES.EXIT_STAND_FAST
          : STORAGE_SHELVES_ANIM_MODES.EXIT_STAND_CAUTIOUS
      default:
        return STORAGE_SHELVES_ANIM_MODES.NONE
    }
  }

  _enterPhase(nextState, durationSec) {
    this.state = nextState
    this._phaseElapsed = 0
    this._phaseDuration = Math.max(0.01, Number(durationSec) || 0.01)
    this._animPayload.mode = this._modeForState(nextState)
    this._animPayload.progress = 0
  }

  _resetAnimPayload() {
    this._animPayload.mode = STORAGE_SHELVES_ANIM_MODES.NONE
    this._animPayload.progress = 0
    this._animPayload.urgency = STORAGE_SHELVES_EXIT_URGENCIES.CAUTIOUS
    this._animPayload.crouch = 0
    this._animPayload.reach = 0
    this._animPayload.sweep = 0
    this._animPayload.brace = 0
    this._animPayload.stepIn = 0
    this._animPayload.stepPhase = 0
    this._animPayload.stepDrive = 0
    this._animPayload.tuck = 0
    this._animPayload.settle = 0
    this._animPayload.tarpOpen = 0
    this._animPayload.cutawayOpacity = 1
    this._animPayload.shoulderAngle = 0
    this._animPayload.headScan = 0
    this._animPayload.gazePitch = 0
    this._animPayload.lookOutYaw = 0
    this._animPayload.breathPhase = 0
    this._animPayload.approachMove = 0
  }

  _syncCameraHidingHeights(crouchAmount) {
    const rig = this.engine?.cameraRig
    if (!rig || typeof rig.updateHidingPoseHeights !== 'function') return
    const c = clamp(crouchAmount, 0, 1)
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
    const targetEye = Number.isFinite(camCfg?.eyeHeight) ? camCfg.eyeHeight : 0.88
    const targetFollowH = Number.isFinite(camCfg?.tpFollowHeight)
      ? camCfg.tpFollowHeight
      : 1.12
    const targetFollowD = Number.isFinite(camCfg?.tpFollowDistance)
      ? camCfg.tpFollowDistance
      : 1.58
    const targetFreeLookH = Number.isFinite(camCfg?.freeLookTargetHeight)
      ? camCfg.freeLookTargetHeight
      : 0.64
    const targetTpViewH = Number.isFinite(camCfg?.tpViewHeight)
      ? camCfg.tpViewHeight
      : 1.14
    const targetTpViewTargetH = Number.isFinite(camCfg?.tpViewTargetHeight)
      ? camCfg.tpViewTargetHeight
      : 0.64
    const targetTpViewD = Number.isFinite(camCfg?.tpViewDistance)
      ? camCfg.tpViewDistance
      : 1.66
    const targetTpViewSide = Number.isFinite(camCfg?.tpViewSideOffset)
      ? camCfg.tpViewSideOffset
      : 0.4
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

  _isThirdPerson() {
    const engine = this.engine
    if (!engine) return false
    const mode = engine.cameraRig?.getMode?.() || engine.getCameraMode?.()
    return mode === CAMERA_MODES.THIRD_PERSON
  }

  _syncMotionSampleVelocity(prevX, prevZ, nextX, nextZ, dt) {
    const sample = this.engine?._motionSample
    if (!sample) return
    if (dt <= 1e-5) {
      sample.moved = false
      sample.isSprinting = false
      sample.actualSpeed = 0
      return
    }
    const dist = Math.hypot(nextX - prevX, nextZ - prevZ)
    const speed = dist / dt
    if (speed > 0.05) {
      sample.moved = true
      sample.isSprinting = false
      sample.actualSpeed = speed
    } else {
      sample.moved = false
      sample.isSprinting = false
      sample.actualSpeed = 0
    }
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
        const targetPitch =
          fpCameraPitch !== null ? fpCameraPitch * 0.5 : curPitch
        engine.cameraRig.setLookDirection(bodyYaw, targetPitch)
      }
    }
  }

  _syncSpotTarpAndCutaway() {
    const spot = this._spot
    if (!spot) return
    spot.setExternalDoorOpenProgress(this._tarpOpenProgress)
    spot.setDoorCutawayOpacity(this._cutawayOpacity)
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

    this.state = STORAGE_SHELVES_STATES.CONCEALED
    this._phaseElapsed = 0
    this._phaseDuration = 0
    this._tarpOpenProgress = 0

    const isThirdPerson = this._isThirdPerson()
    this._cutawayOpacity = isThirdPerson
      ? STORAGE_SHELVES_TP_CUTAWAY_OPACITY
      : 1
    this._syncSpotTarpAndCutaway()

    if (engine._motionSample) {
      engine._motionSample.moved = false
      engine._motionSample.isSprinting = false
      engine._motionSample.actualSpeed = 0
    }

    this._animPayload.mode = STORAGE_SHELVES_ANIM_MODES.CONCEALED
    this._animPayload.progress = 1
    this._animPayload.urgency = STORAGE_SHELVES_EXIT_URGENCIES.CAUTIOUS
    this._animPayload.crouch = 1
    this._animPayload.reach = 0
    this._animPayload.sweep = 0
    this._animPayload.brace = 0
    this._animPayload.stepIn = 1
    this._animPayload.stepPhase = 0
    this._animPayload.stepDrive = 0
    this._animPayload.tuck = 1
    this._animPayload.settle = 1
    this._animPayload.tarpOpen = 0
    this._animPayload.cutawayOpacity = this._cutawayOpacity
    this._animPayload.shoulderAngle = 0
    this._animPayload.headScan = 0
    this._animPayload.gazePitch = -0.1
    this._animPayload.lookOutYaw = 0
    this._animPayload.breathPhase = this._breathPhase
    this._animPayload.approachMove = 0

    this._applyPlayerTransform(
      this._interiorPos.x,
      this._interiorPos.y || 0,
      this._interiorPos.z,
      this._concealedBodyYaw,
      null,
      null,
      1,
      0
    )

    if (engine.cameraRig) {
      engine.cameraRig.setHidingState({
        ...spot.getCameraPose?.(),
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
      spot.setDoorCutawayOpacity(1)
      spot.setExternalDoorOpenProgress(0)
      spot.setExternalDoorOpenProgress(null)
      spot.setCollidersSuppressed(false)
    }

    this._applyPlayerTransform(
      this._exitPos.x,
      0,
      this._exitPos.z,
      this._facingOutwardYaw,
      null,
      null,
      0,
      0
    )

    this.state = STORAGE_SHELVES_STATES.IDLE
    this.exitUrgency = STORAGE_SHELVES_EXIT_URGENCIES.CAUTIOUS
    this._spot = null
    this._phaseElapsed = 0
    this._phaseDuration = 0
    this._forcedExit = false
    this._lastExitMeta = null
    this._stepPhase = 0
    this._cutawayOpacity = 1
    this._tarpOpenProgress = 0
    this._resetAnimPayload()

    if (engine) {
      if (engine._motionSample) {
        engine._motionSample.storageShelves = null
        engine._motionSample.moved = false
        engine._motionSample.isSprinting = false
        engine._motionSample.actualSpeed = 0
      }
      engine._playerAnimator?.clearStorageShelvesState?.()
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

    // --- CONCEALED INSIDE STORAGE SHELVES ---
    if (this.state === STORAGE_SHELVES_STATES.CONCEALED) {
      if (!spot.isOccupied) {
        this.cancel({ immediate: true, reason: 'external_exit' })
        return this._setUpdateResult(false)
      }

      this._breathPhase = (this._breathPhase + dt * 2.8) % (Math.PI * 2)
      this._tarpOpenProgress = 0

      const targetCutaway = isThirdPerson
        ? STORAGE_SHELVES_TP_CUTAWAY_OPACITY
        : 1
      const cutawayAlpha = dt > 0 ? 1 - Math.exp(-16 * dt) : 1
      this._cutawayOpacity += (targetCutaway - this._cutawayOpacity) * cutawayAlpha
      if (Math.abs(targetCutaway - this._cutawayOpacity) < 0.005) {
        this._cutawayOpacity = targetCutaway
      }
      this._syncSpotTarpAndCutaway()

      const lookDir = engine.cameraRig?.getLookDirection?.()
      const lookOutYaw =
        lookDir && Number.isFinite(lookDir.yaw)
          ? clamp(normalizeAngle(lookDir.yaw - this._facingOutwardYaw), -1.35, 1.35)
          : 0

      this._applyPlayerTransform(
        this._interiorPos.x,
        this._interiorPos.y || 0,
        this._interiorPos.z,
        this._concealedBodyYaw,
        null,
        null,
        1,
        dt
      )
      if (engine._motionSample) {
        engine._motionSample.moved = false
        engine._motionSample.isSprinting = false
        engine._motionSample.actualSpeed = 0
      }

      this._animPayload.mode = STORAGE_SHELVES_ANIM_MODES.CONCEALED
      this._animPayload.progress = 1
      this._animPayload.urgency = STORAGE_SHELVES_EXIT_URGENCIES.CAUTIOUS
      this._animPayload.crouch = 1
      this._animPayload.reach = 0
      this._animPayload.sweep = 0
      this._animPayload.brace = 0
      this._animPayload.stepIn = 1
      this._animPayload.stepPhase = 0
      this._animPayload.stepDrive = 0
      this._animPayload.tuck = 1
      this._animPayload.settle = 1
      this._animPayload.tarpOpen = 0
      this._animPayload.cutawayOpacity = this._cutawayOpacity
      this._animPayload.shoulderAngle = 0
      this._animPayload.headScan = 0
      this._animPayload.gazePitch = -0.1
      this._animPayload.lookOutYaw = lookOutYaw
      this._animPayload.breathPhase = this._breathPhase
      this._animPayload.approachMove = 0

      return this._setUpdateResult(true)
    }

    // Dynamic mid-exit urgency escalation if a threat closes in during cautious exit
    if (
      this.isExiting() &&
      this.exitUrgency === STORAGE_SHELVES_EXIT_URGENCIES.CAUTIOUS
    ) {
      const recheck = this.evaluateExitUrgency(spot, { forced: false })
      if (recheck.urgency === STORAGE_SHELVES_EXIT_URGENCIES.FAST) {
        this._escalateExitToFast()
      }
    }

    const startFrameX = engine._playerWorldPos?.x || 0
    const startFrameZ = engine._playerWorldPos?.z || 0

    let remainingDt = dt
    let subSteps = 0
    do {
      const stepDt = remainingDt > MAX_SUBSTEP_DT ? MAX_SUBSTEP_DT : remainingDt
      remainingDt -= stepDt
      subSteps += 1
      this._stepSubframe(stepDt, isThirdPerson)
    } while (remainingDt > 1e-6 && this.isActive() && !this.isConcealed() && subSteps < 16)

    if (this.isActive() && engine._playerWorldPos && dt > 1e-5) {
      this._syncMotionSampleVelocity(
        startFrameX,
        startFrameZ,
        engine._playerWorldPos.x,
        engine._playerWorldPos.z,
        dt
      )
    }

    return this._setUpdateResult(this.isActive())
  }

  _stepSubframe(stepDt, isThirdPerson) {
    if (!this.isActive() || this.isConcealed()) return
    this._breathPhase = (this._breathPhase + stepDt * 2.8) % (Math.PI * 2)
    this._phaseElapsed += stepDt
    const t = clamp(this._phaseElapsed / Math.max(0.01, this._phaseDuration), 0, 1)

    // --- ENTRY SEQUENCE ---
    // Phase 1: Walk smoothly to outside entrance of the shelves
    if (this.state === STORAGE_SHELVES_STATES.ENTERING_APPROACH) {
      const posT = easeOutCubic(t)
      const hasApproachSteps = this._approachDist > 0.05
      const px = hasApproachSteps
        ? lerp(this._startPos.x, this._approachPos.x, posT)
        : this._approachPos.x
      const pz = hasApproachSteps
        ? lerp(this._startPos.z, this._approachPos.z, posT)
        : this._approachPos.z
      const yaw = lerpAngle(this._startYaw, this._facingShelvesYaw, posT)
      const fpYaw = lerpAngle(this._startLookYaw, this._facingShelvesYaw, posT)
      const fpPitch = lerp(this._startPitch, -0.06, smoothstep01(t))
      const crouchAmt = 0.14 * smoothstep01(t)

      if (hasApproachSteps) {
        this._stepPhase = (this._stepPhase + stepDt * 10.5) % (Math.PI * 2)
      }

      this._tarpOpenProgress = 0
      this._cutawayOpacity = 1
      this._syncSpotTarpAndCutaway()
      this._applyPlayerTransform(px, 0, pz, yaw, fpYaw, fpPitch, crouchAmt, stepDt)

      this._animPayload.mode = STORAGE_SHELVES_ANIM_MODES.ENTER_APPROACH
      this._animPayload.progress = t
      this._animPayload.urgency = STORAGE_SHELVES_EXIT_URGENCIES.CAUTIOUS
      this._animPayload.crouch = crouchAmt
      this._animPayload.reach = 0
      this._animPayload.sweep = 0
      this._animPayload.brace = 0
      this._animPayload.stepIn = 0
      this._animPayload.stepPhase = this._stepPhase
      const approachEnvelope = hasApproachSteps
        ? Math.sin(clamp(t, 0, 1) * Math.PI)
        : 0
      this._animPayload.stepDrive = approachEnvelope
      this._animPayload.tuck = 0
      this._animPayload.settle = 0
      this._animPayload.tarpOpen = 0
      this._animPayload.cutawayOpacity = 1
      this._animPayload.shoulderAngle = 0
      this._animPayload.headScan = 0
      this._animPayload.gazePitch = -0.08 * smoothstep01(t)
      this._animPayload.lookOutYaw = 0
      this._animPayload.breathPhase = this._breathPhase
      this._animPayload.approachMove = hasApproachSteps
        ? clamp(this._approachDist / 1.0, 0.35, 1) * approachEnvelope
        : 0

      if (this._phaseElapsed >= this._phaseDuration) {
        this._stepPhase = 0
        this._enterPhase(
          STORAGE_SHELVES_STATES.ENTERING_CROUCH,
          STORAGE_SHELVES_TIMINGS.enterCrouchSec
        )
      }
      return
    }

    // Phase 2: Stop at entrance, look into lower shelf bay & bend knees into low crouch
    if (this.state === STORAGE_SHELVES_STATES.ENTERING_CROUCH) {
      const cT = smoothstep01(t)
      const crouchAmt = lerp(0.14, 0.94, cT)
      const fpPitch = lerp(-0.06, -0.14, cT)

      this._tarpOpenProgress = 0
      this._cutawayOpacity = 1
      this._syncSpotTarpAndCutaway()
      this._applyPlayerTransform(
        this._approachPos.x,
        0,
        this._approachPos.z,
        this._facingShelvesYaw,
        this._facingShelvesYaw,
        fpPitch,
        crouchAmt,
        stepDt
      )

      this._animPayload.mode = STORAGE_SHELVES_ANIM_MODES.ENTER_CROUCH
      this._animPayload.progress = t
      this._animPayload.urgency = STORAGE_SHELVES_EXIT_URGENCIES.CAUTIOUS
      this._animPayload.crouch = crouchAmt
      this._animPayload.reach = 0.28 * cT
      this._animPayload.sweep = 0
      this._animPayload.brace = 0.34 * cT
      this._animPayload.stepIn = 0
      this._animPayload.stepPhase = 0
      this._animPayload.stepDrive = 0
      this._animPayload.tuck = 0
      this._animPayload.settle = 0
      this._animPayload.tarpOpen = 0
      this._animPayload.cutawayOpacity = 1
      this._animPayload.shoulderAngle = 0
      this._animPayload.headScan = Math.sin(cT * Math.PI) * 0.14
      this._animPayload.gazePitch = lerp(-0.08, -0.24, cT)
      this._animPayload.lookOutYaw = 0
      this._animPayload.breathPhase = this._breathPhase
      this._animPayload.approachMove = 0

      if (this._phaseElapsed >= this._phaseDuration) {
        this._enterPhase(
          STORAGE_SHELVES_STATES.ENTERING_SWEEP_TARP,
          STORAGE_SHELVES_TIMINGS.enterSweepTarpSec
        )
      }
      return
    }

    // Phase 3: Brace left hand on upright/shelf rim for balance & sweep tarpaulin aside
    if (this.state === STORAGE_SHELVES_STATES.ENTERING_SWEEP_TARP) {
      const sT = easeOutCubic(t)
      const crouchAmt = lerp(0.94, 1.0, sT)
      const sweepAmt = sT
      const tarpAmt = lerp(0, 0.96, sT)

      this._tarpOpenProgress = tarpAmt
      this._cutawayOpacity = 1
      this._syncSpotTarpAndCutaway()
      this._applyPlayerTransform(
        this._approachPos.x,
        0,
        this._approachPos.z,
        this._facingShelvesYaw,
        this._facingShelvesYaw,
        -0.12,
        crouchAmt,
        stepDt
      )

      this._animPayload.mode = STORAGE_SHELVES_ANIM_MODES.ENTER_SWEEP_TARP
      this._animPayload.progress = t
      this._animPayload.urgency = STORAGE_SHELVES_EXIT_URGENCIES.CAUTIOUS
      this._animPayload.crouch = crouchAmt
      this._animPayload.reach = lerp(0.28, 1.0, sT)
      this._animPayload.sweep = sweepAmt
      this._animPayload.brace = lerp(0.34, 0.94, sT)
      this._animPayload.stepIn = 0
      this._animPayload.stepPhase = 0
      this._animPayload.stepDrive = 0
      this._animPayload.tuck = 0
      this._animPayload.settle = 0
      this._animPayload.tarpOpen = tarpAmt
      this._animPayload.cutawayOpacity = this._cutawayOpacity
      this._animPayload.shoulderAngle = 0.16 * sT
      this._animPayload.headScan = 0
      this._animPayload.gazePitch = lerp(-0.24, -0.18, sT)
      this._animPayload.lookOutYaw = 0
      this._animPayload.breathPhase = this._breathPhase
      this._animPayload.approachMove = 0

      if (this._phaseElapsed >= this._phaseDuration) {
        this._stepPhase = 0
        this._enterPhase(
          STORAGE_SHELVES_STATES.ENTERING_STEP_IN,
          STORAGE_SHELVES_TIMINGS.enterStepInSec
        )
      }
      return
    }

    // Phase 4: Angle shoulders & physically step crouched underneath mid-shelf deck into clear pocket
    if (this.state === STORAGE_SHELVES_STATES.ENTERING_STEP_IN) {
      const moveT = easeInOutQuad(t)
      this._stepPhase = (this._stepPhase + stepDt * 13.5) % (Math.PI * 2)

      // Smooth arc path: approachPos -> thresholdPos -> stepInEndPos (+0.03m inside bay)
      let px
      let pz
      if (moveT < 0.45) {
        const u = moveT / 0.45
        px = lerp(this._approachPos.x, this._thresholdPos.x, u)
        pz = lerp(this._approachPos.z, this._thresholdPos.z, u)
      } else {
        const u = (moveT - 0.45) / 0.55
        px = lerp(this._thresholdPos.x, this._stepInEndPos.x, u)
        pz = lerp(this._thresholdPos.z, this._stepInEndPos.z, u)
      }

      const angleBell = Math.sin(clamp(t, 0, 1) * Math.PI)
      const bodyYaw = lerpAngle(
        this._facingShelvesYaw,
        this._stepInBodyYaw,
        angleBell
      )
      const shoulderCarryOut = 1 - smoothstep01(clamp(t / 0.35, 0, 1))
      const shoulderAngle = 0.16 * shoulderCarryOut + 0.34 * angleBell
      const tarpAmt = lerp(0.96, 0.58, smoothstep01(clamp((t - 0.4) / 0.6, 0, 1)))

      this._tarpOpenProgress = tarpAmt
      this._cutawayOpacity = isThirdPerson
        ? lerp(1.0, STORAGE_SHELVES_TP_CUTAWAY_OPACITY, smoothstep01(t))
        : 1
      this._syncSpotTarpAndCutaway()
      this._applyPlayerTransform(
        px,
        0,
        pz,
        bodyYaw,
        this._facingShelvesYaw,
        -0.12,
        1.0,
        stepDt
      )

      const stepEnvelope = Math.sin(clamp(t, 0, 1) * Math.PI)
      this._animPayload.mode = STORAGE_SHELVES_ANIM_MODES.ENTER_STEP_IN
      this._animPayload.progress = t
      this._animPayload.urgency = STORAGE_SHELVES_EXIT_URGENCIES.CAUTIOUS
      this._animPayload.crouch = 1.0
      this._animPayload.reach = lerp(1.0, 0, smoothstep01(clamp(t / 0.72, 0, 1)))
      this._animPayload.sweep = lerp(1.0, 0, smoothstep01(clamp(t / 0.68, 0, 1)))
      this._animPayload.brace = lerp(0.94, 0, smoothstep01(clamp(t / 0.52, 0, 1)))
      this._animPayload.stepIn = moveT
      this._animPayload.stepPhase = this._stepPhase
      this._animPayload.stepDrive = stepEnvelope
      this._animPayload.tuck = lerp(
        0,
        0.65,
        smoothstep01(clamp((t - 0.12) / 0.88, 0, 1))
      )
      this._animPayload.settle = 0
      this._animPayload.tarpOpen = tarpAmt
      this._animPayload.cutawayOpacity = this._cutawayOpacity
      this._animPayload.shoulderAngle = shoulderAngle
      this._animPayload.headScan = 0
      this._animPayload.gazePitch = -0.18
      this._animPayload.lookOutYaw = 0
      this._animPayload.breathPhase = this._breathPhase
      this._animPayload.approachMove = 0

      if (this._phaseElapsed >= this._phaseDuration) {
        this._stepPhase = 0
        this._enterPhase(
          STORAGE_SHELVES_STATES.ENTERING_TUCK,
          STORAGE_SHELVES_TIMINGS.enterTuckSec
        )
      }
      return
    }

    // Phase 5: Turn inside the clear pocket to face outward & tuck shoulders/triceps/elbows/feet cleanly in
    if (this.state === STORAGE_SHELVES_STATES.ENTERING_TUCK) {
      const tT = smoothstep01(t)
      const px = lerp(this._stepInEndPos.x, this._interiorPos.x, tT)
      const pz = lerp(this._stepInEndPos.z, this._interiorPos.z, tT)
      const bodyYaw = lerpAngle(
        this._facingShelvesYaw,
        this._concealedBodyYaw,
        tT
      )
      const fpYaw = lerpAngle(
        this._facingShelvesYaw,
        this._facingOutwardYaw,
        tT
      )
      const tarpAmt = lerp(0.58, 0.14, tT)

      this._tarpOpenProgress = tarpAmt
      this._cutawayOpacity = isThirdPerson
        ? STORAGE_SHELVES_TP_CUTAWAY_OPACITY
        : 1
      this._syncSpotTarpAndCutaway()
      this._applyPlayerTransform(
        px,
        this._interiorPos.y || 0,
        pz,
        bodyYaw,
        fpYaw,
        lerp(-0.12, -0.06, tT),
        1.0,
        stepDt
      )

      this._animPayload.mode = STORAGE_SHELVES_ANIM_MODES.ENTER_TUCK
      this._animPayload.progress = t
      this._animPayload.urgency = STORAGE_SHELVES_EXIT_URGENCIES.CAUTIOUS
      this._animPayload.crouch = 1.0
      this._animPayload.reach = 0
      this._animPayload.sweep = 0
      this._animPayload.brace = 0
      this._animPayload.stepIn = 1.0
      this._animPayload.stepPhase = 0
      this._animPayload.stepDrive = 0
      this._animPayload.tuck = lerp(0.65, 1.0, tT)
      this._animPayload.settle = 0
      this._animPayload.tarpOpen = tarpAmt
      this._animPayload.cutawayOpacity = this._cutawayOpacity
      this._animPayload.shoulderAngle = 0
      this._animPayload.headScan = 0
      this._animPayload.gazePitch = lerp(-0.18, -0.1, tT)
      this._animPayload.lookOutYaw = 0
      this._animPayload.breathPhase = this._breathPhase
      this._animPayload.approachMove = 0

      if (this._phaseElapsed >= this._phaseDuration) {
        this._enterPhase(
          STORAGE_SHELVES_STATES.ENTERING_SETTLE,
          STORAGE_SHELVES_TIMINGS.enterSettleSec
        )
      }
      return
    }

    // Phase 6: Tarp finishes dropping closed & player settles cleanly into concealed low crouch
    if (this.state === STORAGE_SHELVES_STATES.ENTERING_SETTLE) {
      const sT = smoothstep01(t)
      const tarpAmt = lerp(0.14, 0, sT)

      this._tarpOpenProgress = tarpAmt
      this._cutawayOpacity = isThirdPerson
        ? STORAGE_SHELVES_TP_CUTAWAY_OPACITY
        : 1
      this._syncSpotTarpAndCutaway()
      this._applyPlayerTransform(
        this._interiorPos.x,
        this._interiorPos.y || 0,
        this._interiorPos.z,
        this._concealedBodyYaw,
        this._facingOutwardYaw,
        -0.05,
        1.0,
        stepDt
      )

      this._animPayload.mode = STORAGE_SHELVES_ANIM_MODES.ENTER_SETTLE
      this._animPayload.progress = t
      this._animPayload.urgency = STORAGE_SHELVES_EXIT_URGENCIES.CAUTIOUS
      this._animPayload.crouch = 1.0
      this._animPayload.reach = 0
      this._animPayload.sweep = 0
      this._animPayload.brace = 0
      this._animPayload.stepIn = 1.0
      this._animPayload.stepPhase = 0
      this._animPayload.stepDrive = 0
      this._animPayload.tuck = 1.0
      this._animPayload.settle = sT
      this._animPayload.tarpOpen = tarpAmt
      this._animPayload.cutawayOpacity = this._cutawayOpacity
      this._animPayload.shoulderAngle = 0
      this._animPayload.headScan = 0
      this._animPayload.gazePitch = -0.1
      this._animPayload.lookOutYaw = 0
      this._animPayload.breathPhase = this._breathPhase
      this._animPayload.approachMove = 0

      if (this._phaseElapsed >= this._phaseDuration) {
        this._commitConcealedState()
      }
      return
    }

    // --- EXIT SEQUENCE (CAUTIOUS OR FAST) ---
    const isFast = this.exitUrgency === STORAGE_SHELVES_EXIT_URGENCIES.FAST

    // Exit Phase 1: Scan corridor cautiously (or brace urgently) before opening tarp
    if (this.state === STORAGE_SHELVES_STATES.EXITING_PREPARE) {
      const pT = smoothstep01(t)
      const bodyYaw = lerpAngle(this._exitStartYaw, this._facingOutwardYaw, pT)

      this._tarpOpenProgress = 0
      this._cutawayOpacity = isThirdPerson
        ? STORAGE_SHELVES_TP_CUTAWAY_OPACITY
        : 1
      this._syncSpotTarpAndCutaway()
      this._applyPlayerTransform(
        this._interiorPos.x,
        this._interiorPos.y || 0,
        this._interiorPos.z,
        bodyYaw,
        this._facingOutwardYaw,
        -0.05,
        1.0,
        stepDt
      )

      this._animPayload.mode = isFast
        ? STORAGE_SHELVES_ANIM_MODES.EXIT_PREPARE_FAST
        : STORAGE_SHELVES_ANIM_MODES.EXIT_PREPARE_CAUTIOUS
      this._animPayload.progress = t
      this._animPayload.urgency = this.exitUrgency
      this._animPayload.crouch = 1.0
      this._animPayload.reach = 0.32 * pT
      this._animPayload.sweep = 0
      this._animPayload.brace = 0.25 * pT
      this._animPayload.stepIn = 1.0
      this._animPayload.stepPhase = 0
      this._animPayload.stepDrive = 0
      this._animPayload.tuck = lerp(1.0, 0.55, pT)
      this._animPayload.settle = 1 - pT
      this._animPayload.tarpOpen = 0
      this._animPayload.cutawayOpacity = this._cutawayOpacity
      this._animPayload.shoulderAngle = 0
      this._animPayload.headScan = isFast ? 0 : Math.sin(pT * Math.PI * 2) * 0.44
      this._animPayload.gazePitch = -0.08
      this._animPayload.lookOutYaw = 0
      this._animPayload.breathPhase = this._breathPhase
      this._animPayload.approachMove = 0

      if (this._phaseElapsed >= this._phaseDuration) {
        this._enterPhase(
          STORAGE_SHELVES_STATES.EXITING_SWEEP_TARP,
          isFast
            ? STORAGE_SHELVES_TIMINGS.fastExitSweepSec
            : STORAGE_SHELVES_TIMINGS.cautiousExitSweepSec
        )
      }
      return
    }

    // Exit Phase 2: Sweep tarpaulin open from inside & brace shelf edge
    if (this.state === STORAGE_SHELVES_STATES.EXITING_SWEEP_TARP) {
      const sT = isFast ? easeOutCubic(t) : smoothstep01(t)
      const px = lerp(this._interiorPos.x, this._thresholdPos.x, sT * 0.22)
      const pz = lerp(this._interiorPos.z, this._thresholdPos.z, sT * 0.22)
      const tarpAmt = lerp(0, 0.96, sT)

      this._tarpOpenProgress = tarpAmt
      this._cutawayOpacity = isThirdPerson
        ? lerp(STORAGE_SHELVES_TP_CUTAWAY_OPACITY, 0.72, sT)
        : 1
      this._syncSpotTarpAndCutaway()
      this._applyPlayerTransform(
        px,
        0,
        pz,
        this._facingOutwardYaw,
        this._facingOutwardYaw,
        -0.05,
        1.0,
        stepDt
      )

      this._animPayload.mode = isFast
        ? STORAGE_SHELVES_ANIM_MODES.EXIT_SWEEP_FAST
        : STORAGE_SHELVES_ANIM_MODES.EXIT_SWEEP_CAUTIOUS
      this._animPayload.progress = t
      this._animPayload.urgency = this.exitUrgency
      this._animPayload.crouch = 1.0
      this._animPayload.reach = lerp(0.32, 1.0, sT)
      this._animPayload.sweep = sT
      this._animPayload.brace = lerp(0.25, 0.85, sT)
      this._animPayload.stepIn = lerp(1.0, 0.85, sT)
      this._animPayload.stepPhase = 0
      this._animPayload.stepDrive = 0
      this._animPayload.tuck = lerp(0.55, 0.1, sT)
      this._animPayload.settle = 0
      this._animPayload.tarpOpen = tarpAmt
      this._animPayload.cutawayOpacity = this._cutawayOpacity
      this._animPayload.shoulderAngle = 0.18 * sT
      this._animPayload.headScan = 0
      this._animPayload.gazePitch = -0.1
      this._animPayload.lookOutYaw = 0
      this._animPayload.breathPhase = this._breathPhase
      this._animPayload.approachMove = 0

      if (this._phaseElapsed >= this._phaseDuration) {
        this._stepPhase = 0
        this._enterPhase(
          STORAGE_SHELVES_STATES.EXITING_EMERGE,
          isFast
            ? STORAGE_SHELVES_TIMINGS.fastExitEmergeSec
            : STORAGE_SHELVES_TIMINGS.cautiousExitEmergeSec
        )
      }
      return
    }

    // Exit Phase 3: Physically step crouched out from beneath shelf-deck-mid to entry anchor
    if (this.state === STORAGE_SHELVES_STATES.EXITING_EMERGE) {
      const eT = isFast ? easeOutCubic(t) : easeInOutQuad(t)
      this._stepPhase =
        (this._stepPhase + stepDt * (isFast ? 18.0 : 12.5)) % (Math.PI * 2)

      const startX = lerp(this._interiorPos.x, this._thresholdPos.x, 0.22)
      const startZ = lerp(this._interiorPos.z, this._thresholdPos.z, 0.22)
      const px = lerp(startX, this._exitPos.x, eT)
      const pz = lerp(startZ, this._exitPos.z, eT)

      // Stay tightly crouched until chest & head clear the mid-shelf deck & tarp (t >= 0.72)
      const clearRack = smoothstep01((t - 0.72) / 0.28)
      const crouchAmt = lerp(1.0, 0.48, clearRack)
      const angleBell = Math.sin(clamp(t, 0, 1) * Math.PI)
      const bodyYaw = lerpAngle(
        this._facingOutwardYaw,
        normalizeAngle(this._facingOutwardYaw + 0.22),
        angleBell
      )
      const tarpAmt = lerp(0.96, 0.26, smoothstep01(clamp((t - 0.35) / 0.65, 0, 1)))

      this._tarpOpenProgress = tarpAmt
      this._cutawayOpacity = isThirdPerson
        ? lerp(0.72, 1.0, smoothstep01(t))
        : 1
      this._syncSpotTarpAndCutaway()
      this._applyPlayerTransform(
        px,
        0,
        pz,
        bodyYaw,
        this._facingOutwardYaw,
        lerp(-0.08, 0, clearRack),
        crouchAmt,
        stepDt
      )

      this._animPayload.mode = isFast
        ? STORAGE_SHELVES_ANIM_MODES.EXIT_EMERGE_FAST
        : STORAGE_SHELVES_ANIM_MODES.EXIT_EMERGE_CAUTIOUS
      this._animPayload.progress = t
      this._animPayload.urgency = this.exitUrgency
      this._animPayload.crouch = crouchAmt
      this._animPayload.reach = lerp(1.0, 0, smoothstep01(clamp(t / 0.5, 0, 1)))
      this._animPayload.sweep = lerp(1.0, 0, smoothstep01(clamp(t / 0.45, 0, 1)))
      this._animPayload.brace = lerp(0.85, 0, smoothstep01(clamp(t / 0.55, 0, 1)))
      this._animPayload.stepIn = lerp(0.85, 0, eT)
      this._animPayload.stepPhase = this._stepPhase
      this._animPayload.stepDrive = Math.sin(clamp(t, 0, 1) * Math.PI)
      this._animPayload.tuck = lerp(0.1, 0, smoothstep01(clamp(t / 0.25, 0, 1)))
      this._animPayload.settle = 0
      this._animPayload.tarpOpen = tarpAmt
      this._animPayload.cutawayOpacity = this._cutawayOpacity
      this._animPayload.shoulderAngle =
        0.18 * (1 - smoothstep01(clamp(t / 0.35, 0, 1))) + 0.28 * angleBell
      this._animPayload.headScan = 0
      this._animPayload.gazePitch = lerp(-0.1, 0, clearRack)
      this._animPayload.lookOutYaw = 0
      this._animPayload.breathPhase = this._breathPhase
      this._animPayload.approachMove = 0

      if (this._phaseElapsed >= this._phaseDuration) {
        this._stepPhase = 0
        this._enterPhase(
          STORAGE_SHELVES_STATES.EXITING_STAND,
          isFast
            ? STORAGE_SHELVES_TIMINGS.fastExitStandSec
            : STORAGE_SHELVES_TIMINGS.cautiousExitStandSec
        )
      }
      return
    }

    // Exit Phase 4: Rise smoothly to neutral upright stance in corridor as tarp closes behind player
    if (this.state === STORAGE_SHELVES_STATES.EXITING_STAND) {
      const stT = easeOutCubic(t)
      const crouchAmt = lerp(0.48, 0, stT)
      const tarpAmt = lerp(0.26, 0, stT)

      this._tarpOpenProgress = tarpAmt
      this._cutawayOpacity = 1
      this._syncSpotTarpAndCutaway()
      this._applyPlayerTransform(
        this._exitPos.x,
        0,
        this._exitPos.z,
        this._facingOutwardYaw,
        this._facingOutwardYaw,
        0,
        crouchAmt,
        stepDt
      )

      this._animPayload.mode = isFast
        ? STORAGE_SHELVES_ANIM_MODES.EXIT_STAND_FAST
        : STORAGE_SHELVES_ANIM_MODES.EXIT_STAND_CAUTIOUS
      this._animPayload.progress = t
      this._animPayload.urgency = this.exitUrgency
      this._animPayload.crouch = crouchAmt
      this._animPayload.reach = 0
      this._animPayload.sweep = 0
      this._animPayload.brace = 0
      this._animPayload.stepIn = 0
      this._animPayload.stepPhase = 0
      this._animPayload.stepDrive = 0
      this._animPayload.tuck = 0
      this._animPayload.settle = 0
      this._animPayload.tarpOpen = tarpAmt
      this._animPayload.cutawayOpacity = 1
      this._animPayload.shoulderAngle = 0
      this._animPayload.headScan = 0
      this._animPayload.gazePitch = 0
      this._animPayload.lookOutYaw = 0
      this._animPayload.breathPhase = this._breathPhase
      this._animPayload.approachMove = 0

      if (this._phaseElapsed >= this._phaseDuration) {
        this._finishExitSequence()
      }
    }
  }

  dispose() {
    if (this.isDisposed) return false
    this.isDisposed = true
    this.cancel({ immediate: true, reason: 'dispose' })
    this.engine = null
    return true
  }

  getAnimatorPayload() {
    if (!this.isActive()) {
      return null
    }
    return this._animPayload
  }

  getInteractionSnapshot() {
    return {
      state: this.state,
      activeSpot: this._spot,
      exitUrgency: this.exitUrgency,
      isEntering: this.isEntering(),
      isConcealed: this.isConcealed(),
      isExiting: this.isExiting(),
      isTransitioning: this.isTransitioning(),
      tarpOpenProgress: this._tarpOpenProgress,
      cutawayOpacity: this._cutawayOpacity,
    }
  }
}
