import { HIDING_SPOT_TYPES, localToWorldSpotOffset } from '../mechanics/hidingConfig.js'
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
  EXITING_SWEEP_TARP: 'exiting_sweep_tarp',
  EXITING_EMERGE: 'exiting_emerge',
  EXITING_STAND: 'exiting_stand',
}

export const STORAGE_SHELVES_EXIT_URGENCIES = {
  FAST: 'fast',
  CAUTIOUS: 'cautious',
}

export const STORAGE_SHELVES_TIMINGS = {
  enterApproachSec: 0.28,
  enterCrouchSec: 0.24,
  enterSweepTarpSec: 0.26,
  enterStepInSec: 0.32,
  enterTuckSec: 0.24,
  enterSettleSec: 0.22,
  fastExitSweepSec: 0.16,
  fastExitEmergeSec: 0.24,
  fastExitStandSec: 0.2,
  cautiousExitSweepSec: 0.32,
  cautiousExitEmergeSec: 0.48,
  cautiousExitStandSec: 0.34,
  enemyThreatRadius: 6.2,
  enemyChaseThreatRadius: 8.2,
  enemySightThreatRadius: 7.5,
}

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

/**
 * Coordinates the complete Storage Shelves physical walk-in hiding experience:
 * continuous approach, physical crouching, tarpaulin sweep, step-in, tuck,
 * low-crouched concealed posture, isolated tarp cutaway, and enemy-aware exit.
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
    this._entrySoundEmitted = false
    this._cutawayOpacity = 1
    this._tarpOpenProgress = 0

    this._startPos = { x: 0, y: 0, z: 0 }
    this._approachPos = { x: 0, y: 0, z: 0 }
    this._interiorPos = { x: 0, y: 0, z: 0 }
    this._resumePos = { x: 0, y: 0, z: 0 }
    this._useResumeFromPos = false

    this._startYaw = 0
    this._startLookYaw = 0
    this._startPitch = 0
    this._facingShelvesYaw = 0
    this._facingCorridorYaw = 0
    this._currentBodyYaw = 0

    this._animPayload = {
      mode: STORAGE_SHELVES_ANIM_MODES.NONE,
      progress: 0,
      urgency: STORAGE_SHELVES_EXIT_URGENCIES.CAUTIOUS,
      crouch: 0,
      sweep: 0,
      stepIn: 0,
      tuck: 0,
      settle: 0,
      tarpOpen: 0,
      cutawayOpacity: 1,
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
        reason: 'forced',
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
        reason: 'no_enemies',
      }
    }

    let nearestDist = Infinity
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
        ? STORAGE_SHELVES_TIMINGS.enemyChaseThreatRadius
        : STORAGE_SHELVES_TIMINGS.enemyThreatRadius

      if (
        dist <= curThreat ||
        (dist <= STORAGE_SHELVES_TIMINGS.enemySightThreatRadius &&
          maze &&
          hasLineOfSightInMaze(maze, enemy.worldPos, refPos))
      ) {
        return {
          urgency: STORAGE_SHELVES_EXIT_URGENCIES.FAST,
          nearestEnemyDistance: dist,
          reason: isHighAlert ? 'enemy_alert_or_chase' : 'enemy_proximity',
        }
      }
    }

    return {
      urgency: STORAGE_SHELVES_EXIT_URGENCIES.CAUTIOUS,
      nearestEnemyDistance: nearestDist,
      reason: nearestDist < 10 ? 'nearby_safe' : 'clear',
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
    if (!spot || spot.type !== HIDING_SPOT_TYPES.STORAGE_SHELVES || spot.isDisposed) {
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
    this._tarpOpenProgress = 0
    this._cutawayOpacity = 1

    this._startPos.x = playerPos.x
    this._startPos.y = playerPos.y || 0
    this._startPos.z = playerPos.z
    this._useResumeFromPos = false

    const wallYaw = spot.wallYaw || 0
    this._facingShelvesYaw = normalizeAngle(wallYaw + Math.PI)
    this._facingCorridorYaw = normalizeAngle(wallYaw)
    this._currentBodyYaw = this.engine._playerYaw || wallYaw

    const cfg = spot.config || {}
    const interiorLocal = cfg.placement?.interiorLocal || { x: -0.11, y: 0, z: 0.0 }
    const entryLocal = cfg.placement?.entryLocal || { x: 0, z: 0.94 }

    const approachWorld = localToWorldSpotOffset(spot.x, spot.z, wallYaw, entryLocal.x, entryLocal.z)
    this._approachPos = { x: approachWorld.x, y: 0, z: approachWorld.z }

    const interiorWorld = localToWorldSpotOffset(spot.x, spot.z, wallYaw, interiorLocal.x, interiorLocal.y || 0, interiorLocal.z)
    this._interiorPos = { x: interiorWorld.x, y: interiorWorld.y || 0, z: interiorWorld.z }

    this._startYaw = this.engine._playerYaw || wallYaw

    this.state = STORAGE_SHELVES_STATES.ENTERING_APPROACH
    this._phaseElapsed = 0
    this._phaseDuration = STORAGE_SHELVES_TIMINGS.enterApproachSec

    this.engine.audioEngine?.playHidingEnterSound?.(spot.type, spot.worldPos || spot)
    this.engine.subtitleQueue?.push?.(
      spot.config?.subtitles?.enter || '[Slipping behind storage crates]',
      3.2,
      'stealth'
    )

    spot.isOccupied = true
    spot.occupiedByPlayer = true

    return {
      handled: true,
      action: 'enter',
      spotId: spot.id,
      spotType: spot.type,
      interiorAnchor: { ...this._interiorPos },
      outwardYaw: this._facingShelvesYaw,
    }
  }

  startExit({ forced = false } = {}) {
    if (!this.isActive() || this.isExiting()) return false
    const urgencyEval = this.evaluateExitUrgency(this._spot, { forced })
    this.exitUrgency = urgencyEval.urgency
    this._forcedExit = Boolean(forced)

    const engine = this.engine
    if (engine) {
      engine.audioEngine?.playHidingExitSound?.(this._spot?.type, this._spot?.worldPos || this._spot)
      engine.subtitleQueue?.push?.(
        this._spot?.config?.subtitles?.exit || '[Emerging from storage racks]',
        3.0,
        'stealth'
      )
    }

    this.state = STORAGE_SHELVES_STATES.EXITING_SWEEP_TARP
    this._phaseElapsed = 0
    this._phaseDuration =
      this.exitUrgency === STORAGE_SHELVES_EXIT_URGENCIES.FAST
        ? STORAGE_SHELVES_TIMINGS.fastExitSweepSec
        : STORAGE_SHELVES_TIMINGS.cautiousExitSweepSec

    return true
  }

  interruptClear({ immediate = false, reason = 'interrupted' } = {}) {
    if (!this.isActive()) return
    this._lastExitMeta = { reason, immediate }
    if (immediate) {
      const resume = this._useResumeFromPos ? this._resumePos : this._approachPos
      if (this.engine && resume) {
        this.engine._playerWorldPos = { x: resume.x, y: resume.y || 0, z: resume.z }
      }
      this.reset()
    } else {
      this.startExit({ forced: true })
    }
  }

  handleDamage() {
    this.interruptClear({ immediate: false, reason: 'damage' })
  }

  reset() {
    if (this._spot) {
      this._spot.isOccupied = false
      this._spot.occupiedByPlayer = false
    }
    this.state = STORAGE_SHELVES_STATES.IDLE
    this._spot = null
    this._phaseElapsed = 0
    this._phaseDuration = 0
    this._spottedEntering = false
    this._forcedExit = false
    this._cutawayOpacity = 1
    this._tarpOpenProgress = 0
    this._useResumeFromPos = false
  }

  dispose() {
    this.reset()
    this.engine = null
    this.isDisposed = true
  }

  update(dt) {
    if (!this.isActive() || !this._spot || !this.engine) {
      this._updateResult.active = false
      return this._updateResult
    }

    let remainingDt = Math.max(0, Number(dt) || 0)
    while (remainingDt > 0 && this.isActive() && !this.isDisposed) {
      const stepDt = Math.min(remainingDt, MAX_SUBSTEP_DT)
      remainingDt -= stepDt

      this._phaseElapsed += stepDt
      const progress = clamp(this._phaseElapsed / Math.max(0.001, this._phaseDuration), 0, 1)

      this._updateSubstep(progress, stepDt)

      if (progress >= 1) {
        this._advanceState()
      }
    }

    this._updateResult.active = this.isActive()
    return this._updateResult
  }

  _updateSubstep(progress, stepDt) {
    const engine = this.engine
    const spot = this._spot
    if (!engine || !spot) return

    const smooth = smoothstep01(progress)

    switch (this.state) {
      case STORAGE_SHELVES_STATES.ENTERING_APPROACH: {
        const x = lerp(this._startPos.x, this._approachPos.x, smooth)
        const z = lerp(this._startPos.z, this._approachPos.z, smooth)
        engine._playerWorldPos = { x, y: 0, z }
        this._currentBodyYaw = lerpAngle(this._startYaw, this._facingShelvesYaw, smooth)
        engine._playerYaw = this._currentBodyYaw
        this._tarpOpenProgress = lerp(0, 0.25, smooth)
        this._cutawayOpacity = lerp(1, STORAGE_SHELVES_TP_CUTAWAY_OPACITY, smooth * 0.5)
        break
      }
      case STORAGE_SHELVES_STATES.ENTERING_CROUCH: {
        engine._playerWorldPos = { x: this._approachPos.x, y: 0, z: this._approachPos.z }
        this._currentBodyYaw = this._facingShelvesYaw
        engine._playerYaw = this._currentBodyYaw
        this._tarpOpenProgress = lerp(0.25, 0.65, smooth)
        this._cutawayOpacity = lerp(0.65, STORAGE_SHELVES_TP_CUTAWAY_OPACITY, smooth)
        break
      }
      case STORAGE_SHELVES_STATES.ENTERING_SWEEP_TARP: {
        engine._playerWorldPos = { x: this._approachPos.x, y: 0, z: this._approachPos.z }
        this._currentBodyYaw = this._facingShelvesYaw
        engine._playerYaw = this._currentBodyYaw
        this._tarpOpenProgress = lerp(0.65, 1.0, smooth)
        this._cutawayOpacity = STORAGE_SHELVES_TP_CUTAWAY_OPACITY
        break
      }
      case STORAGE_SHELVES_STATES.ENTERING_STEP_IN: {
        const x = lerp(this._approachPos.x, this._interiorPos.x, smooth)
        const z = lerp(this._approachPos.z, this._interiorPos.z, smooth)
        const y = lerp(0, this._interiorPos.y, smooth)
        engine._playerWorldPos = { x, y, z }
        this._currentBodyYaw = this._facingShelvesYaw
        engine._playerYaw = this._currentBodyYaw
        this._tarpOpenProgress = lerp(1.0, 0.72, smooth)
        this._cutawayOpacity = STORAGE_SHELVES_TP_CUTAWAY_OPACITY
        break
      }
      case STORAGE_SHELVES_STATES.ENTERING_TUCK: {
        engine._playerWorldPos = { x: this._interiorPos.x, y: this._interiorPos.y, z: this._interiorPos.z }
        this._currentBodyYaw = this._facingShelvesYaw
        engine._playerYaw = this._currentBodyYaw
        this._tarpOpenProgress = lerp(0.72, 0.28, smooth)
        this._cutawayOpacity = STORAGE_SHELVES_TP_CUTAWAY_OPACITY
        break
      }
      case STORAGE_SHELVES_STATES.ENTERING_SETTLE: {
        engine._playerWorldPos = { x: this._interiorPos.x, y: this._interiorPos.y, z: this._interiorPos.z }
        this._currentBodyYaw = this._facingShelvesYaw
        engine._playerYaw = this._currentBodyYaw
        this._tarpOpenProgress = lerp(0.28, 0, smooth)
        this._cutawayOpacity = lerp(STORAGE_SHELVES_TP_CUTAWAY_OPACITY, 1.0, smooth)
        break
      }
      case STORAGE_SHELVES_STATES.CONCEALED: {
        engine._playerWorldPos = { x: this._interiorPos.x, y: this._interiorPos.y, z: this._interiorPos.z }
        this._currentBodyYaw = this._facingShelvesYaw
        engine._playerYaw = this._currentBodyYaw
        this._tarpOpenProgress = 0
        this._cutawayOpacity = 1
        this._breathPhase += stepDt * 1.8
        break
      }
      case STORAGE_SHELVES_STATES.EXITING_SWEEP_TARP: {
        engine._playerWorldPos = { x: this._interiorPos.x, y: this._interiorPos.y, z: this._interiorPos.z }
        this._currentBodyYaw = this._facingShelvesYaw
        engine._playerYaw = this._currentBodyYaw
        this._tarpOpenProgress = lerp(0, 0.95, smooth)
        this._cutawayOpacity = lerp(1.0, STORAGE_SHELVES_TP_CUTAWAY_OPACITY, smooth)
        break
      }
      case STORAGE_SHELVES_STATES.EXITING_EMERGE: {
        const x = lerp(this._interiorPos.x, this._approachPos.x, smooth)
        const z = lerp(this._interiorPos.z, this._approachPos.z, smooth)
        const y = lerp(this._interiorPos.y, 0, smooth)
        engine._playerWorldPos = { x, y, z }
        this._currentBodyYaw = this._facingShelvesYaw
        engine._playerYaw = this._currentBodyYaw
        this._tarpOpenProgress = lerp(0.95, 0.35, smooth)
        this._cutawayOpacity = STORAGE_SHELVES_TP_CUTAWAY_OPACITY
        break
      }
      case STORAGE_SHELVES_STATES.EXITING_STAND: {
        engine._playerWorldPos = { x: this._approachPos.x, y: 0, z: this._approachPos.z }
        const targetYaw = this._facingCorridorYaw
        this._currentBodyYaw = lerpAngle(this._facingShelvesYaw, targetYaw, smooth)
        engine._playerYaw = this._currentBodyYaw
        this._tarpOpenProgress = lerp(0.35, 0, smooth)
        this._cutawayOpacity = lerp(STORAGE_SHELVES_TP_CUTAWAY_OPACITY, 1.0, smooth)
        break
      }
      default:
        break
    }
  }

  _advanceState() {
    this._phaseElapsed = 0

    switch (this.state) {
      case STORAGE_SHELVES_STATES.ENTERING_APPROACH:
        this.state = STORAGE_SHELVES_STATES.ENTERING_CROUCH
        this._phaseDuration = STORAGE_SHELVES_TIMINGS.enterCrouchSec
        break
      case STORAGE_SHELVES_STATES.ENTERING_CROUCH:
        this.state = STORAGE_SHELVES_STATES.ENTERING_SWEEP_TARP
        this._phaseDuration = STORAGE_SHELVES_TIMINGS.enterSweepTarpSec
        break
      case STORAGE_SHELVES_STATES.ENTERING_SWEEP_TARP:
        this.state = STORAGE_SHELVES_STATES.ENTERING_STEP_IN
        this._phaseDuration = STORAGE_SHELVES_TIMINGS.enterStepInSec
        break
      case STORAGE_SHELVES_STATES.ENTERING_STEP_IN:
        this.state = STORAGE_SHELVES_STATES.ENTERING_TUCK
        this._phaseDuration = STORAGE_SHELVES_TIMINGS.enterTuckSec
        break
      case STORAGE_SHELVES_STATES.ENTERING_TUCK:
        this.state = STORAGE_SHELVES_STATES.ENTERING_SETTLE
        this._phaseDuration = STORAGE_SHELVES_TIMINGS.enterSettleSec
        break
      case STORAGE_SHELVES_STATES.ENTERING_SETTLE:
        this.state = STORAGE_SHELVES_STATES.CONCEALED
        this._phaseDuration = 0
        this._useResumeFromPos = true
        this._resumePos = { ...this._interiorPos }
        break
      case STORAGE_SHELVES_STATES.CONCEALED:
        break
      case STORAGE_SHELVES_STATES.EXITING_SWEEP_TARP:
        this.state = STORAGE_SHELVES_STATES.EXITING_EMERGE
        this._phaseDuration =
          this.exitUrgency === STORAGE_SHELVES_EXIT_URGENCIES.FAST
            ? STORAGE_SHELVES_TIMINGS.fastExitEmergeSec
            : STORAGE_SHELVES_TIMINGS.cautiousExitEmergeSec
        break
      case STORAGE_SHELVES_STATES.EXITING_EMERGE:
        this.state = STORAGE_SHELVES_STATES.EXITING_STAND
        this._phaseDuration =
          this.exitUrgency === STORAGE_SHELVES_EXIT_URGENCIES.FAST
            ? STORAGE_SHELVES_TIMINGS.fastExitStandSec
            : STORAGE_SHELVES_TIMINGS.cautiousExitStandSec
        break
      case STORAGE_SHELVES_STATES.EXITING_STAND:
        this.reset()
        if (this.engine) {
          this.engine._activeHidingSpot = null
          this.engine._hidingState = 'idle'
          if (this.engine.cameraRig) {
            this.engine.cameraRig.mode = CAMERA_MODES.FIRST_PERSON
          }
        }
        break
      default:
        break
    }
  }

  getAnimatorPayload() {
    if (!this.isActive()) {
      this._animPayload.mode = STORAGE_SHELVES_ANIM_MODES.NONE
      this._animPayload.progress = 0
      return this._animPayload
    }

    const progress = this._phaseDuration > 0 ? clamp(this._phaseElapsed / this._phaseDuration, 0, 1) : 1

    let mode = STORAGE_SHELVES_ANIM_MODES.NONE
    let crouch = 1.0
    let sweep = 0
    let stepIn = 0
    let tuck = 0
    let settle = 0

    switch (this.state) {
      case STORAGE_SHELVES_STATES.ENTERING_APPROACH:
        mode = STORAGE_SHELVES_ANIM_MODES.ENTER_APPROACH
        crouch = lerp(0, 0.6, progress)
        sweep = lerp(0, 0.3, progress)
        break
      case STORAGE_SHELVES_STATES.ENTERING_CROUCH:
        mode = STORAGE_SHELVES_ANIM_MODES.ENTER_CROUCH
        crouch = lerp(0.6, 1.0, progress)
        sweep = lerp(0.3, 0.6, progress)
        break
      case STORAGE_SHELVES_STATES.ENTERING_SWEEP_TARP:
        mode = STORAGE_SHELVES_ANIM_MODES.ENTER_SWEEP_TARP
        crouch = 1.0
        sweep = lerp(0.6, 1.0, progress)
        break
      case STORAGE_SHELVES_STATES.ENTERING_STEP_IN:
        mode = STORAGE_SHELVES_ANIM_MODES.ENTER_STEP_IN
        crouch = 1.0
        stepIn = progress
        tuck = lerp(0, 0.5, progress)
        break
      case STORAGE_SHELVES_STATES.ENTERING_TUCK:
        mode = STORAGE_SHELVES_ANIM_MODES.ENTER_TUCK
        crouch = 1.0
        stepIn = 1.0
        tuck = lerp(0.5, 1.0, progress)
        break
      case STORAGE_SHELVES_STATES.ENTERING_SETTLE:
        mode = STORAGE_SHELVES_ANIM_MODES.ENTER_SETTLE
        crouch = 1.0
        tuck = 1.0
        settle = progress
        break
      case STORAGE_SHELVES_STATES.CONCEALED:
        mode = STORAGE_SHELVES_ANIM_MODES.CONCEALED
        crouch = 1.0
        tuck = 1.0
        settle = 1.0
        break
      case STORAGE_SHELVES_STATES.EXITING_SWEEP_TARP:
        mode =
          this.exitUrgency === STORAGE_SHELVES_EXIT_URGENCIES.FAST
            ? STORAGE_SHELVES_ANIM_MODES.EXIT_SWEEP_FAST
            : STORAGE_SHELVES_ANIM_MODES.EXIT_SWEEP_CAUTIOUS
        crouch = 1.0
        sweep = lerp(1, 0, progress)
        break
      case STORAGE_SHELVES_STATES.EXITING_EMERGE:
        mode =
          this.exitUrgency === STORAGE_SHELVES_EXIT_URGENCIES.FAST
            ? STORAGE_SHELVES_ANIM_MODES.EXIT_EMERGE_FAST
            : STORAGE_SHELVES_ANIM_MODES.EXIT_EMERGE_CAUTIOUS
        crouch = lerp(1.0, 0.5, progress)
        stepIn = lerp(1.0, 0, progress)
        break
      case STORAGE_SHELVES_STATES.EXITING_STAND:
        mode =
          this.exitUrgency === STORAGE_SHELVES_EXIT_URGENCIES.FAST
            ? STORAGE_SHELVES_ANIM_MODES.EXIT_STAND_FAST
            : STORAGE_SHELVES_ANIM_MODES.EXIT_STAND_CAUTIOUS
        crouch = lerp(0.5, 0, progress)
        break
      default:
        break
    }

    this._animPayload.mode = mode
    this._animPayload.progress = progress
    this._animPayload.urgency = this.exitUrgency
    this._animPayload.crouch = crouch
    this._animPayload.sweep = sweep
    this._animPayload.stepIn = stepIn
    this._animPayload.tuck = tuck
    this._animPayload.settle = settle
    this._animPayload.tarpOpen = this._tarpOpenProgress
    this._animPayload.cutawayOpacity = this._cutawayOpacity
    this._animPayload.breathPhase = this._breathPhase
    this._animPayload.approachMove = this.isEntering() ? 1 : 0

    return this._animPayload
  }

  getInteractionSnapshot() {
    return {
      state: this.state,
      activeSpot: this._spot,
      isEntering: this.isEntering(),
      isConcealed: this.isConcealed(),
      isExiting: this.isExiting(),
      isTransitioning: this.isTransitioning(),
      tarpOpenProgress: this._tarpOpenProgress,
      cutawayOpacity: this._cutawayOpacity,
    }
  }
}
