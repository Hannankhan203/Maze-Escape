import * as THREE from 'three'
import { CELL_TYPES } from '../generation/mazeConfig.js'
import { CELL_SIZE, PLAYER_RADIUS } from '../world/worldCoords.js'
import {
  CAMERA_MODES,
  DEFAULT_THIRD_PERSON_CAMERA_DISTANCE,
  DEFAULT_THIRD_PERSON_CAMERA_MODE,
  THIRD_PERSON_CAMERA_DISTANCES,
  THIRD_PERSON_CAMERA_MODES,
  getNextThirdPersonCameraDistance,
  getThirdPersonCameraDistanceValue,
  normalizeThirdPersonCameraDistance,
  normalizeThirdPersonCameraMode,
} from './threeConfig.js'

export {
  CAMERA_MODES,
  THIRD_PERSON_CAMERA_DISTANCES,
  THIRD_PERSON_CAMERA_MODES,
}

export const MAX_THIRD_PERSON_HEIGHT = 2.75

export const DEFAULT_CAMERA_CONFIG = {
  mode: CAMERA_MODES.FIRST_PERSON,
  thirdPersonMode: DEFAULT_THIRD_PERSON_CAMERA_MODE,
  cameraDistancePreset: DEFAULT_THIRD_PERSON_CAMERA_DISTANCE,
  eyeHeight: 1.65,
  firstPersonForwardOffset: 0.095,
  firstPersonSettleDuration: 0.12,
  firstPersonVerticalSmoothing: 24,
  firstPersonMaxVerticalLag: 0.035,
  followDistance: getThirdPersonCameraDistanceValue(
    DEFAULT_THIRD_PERSON_CAMERA_DISTANCE
  ),
  followHeight: 2.2,
  maxCameraHeight: MAX_THIRD_PERSON_HEIGHT,
  shoulderOffset: 0.45,
  lookAheadDistance: 6.0,
  cameraCollisionRadius: 0.35,
  freeLookTargetHeight: 1.05,
  freeLookMinY: 0.16,
  freeLookMinPitch: -(Math.PI / 2 - 0.015),
  freeLookMaxPitch: Math.PI / 2 - 0.015,
  sensitivity: 0.0022,
  invertY: false,
  minPitch: -Math.PI / 2.2,
  maxPitch: Math.PI / 2.2,
  positionSmoothing: 14,
  rotationSmoothing: 18,
  freeLookTurnSpeed: 14,
}

const VALID_MODES = new Set([
  CAMERA_MODES.FIRST_PERSON,
  CAMERA_MODES.THIRD_PERSON,
])

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value))
}

function normalizeMode(mode, fallback = CAMERA_MODES.FIRST_PERSON) {
  return VALID_MODES.has(mode) ? mode : fallback
}

/**
 * Reusable, zero-allocation camera rig supporting first-person and third-person
 * perspectives for a Three.js PerspectiveCamera.
 *
 * Orientation convention (right-handed Y-up):
 *  - `yaw = 0` looks along `-Z` (north / row - 1)
 *  - `yaw = -Math.PI / 2` looks along `+X` (east / col + 1)
 *  - positive `pitch` tilts gaze upward (`+Y`), clamped cleanly
 */
export class CameraRig {
  constructor(camera, config = {}) {
    if (!camera || !camera.position || !camera.quaternion) {
      throw new Error('CameraRig requires a valid Three.js Camera instance.')
    }

    this.camera = camera
    if (this.camera.rotation && 'order' in this.camera.rotation) {
      this.camera.rotation.order = 'YXZ'
    }
    const initialThirdPersonMode = normalizeThirdPersonCameraMode(
      config?.thirdPersonCameraMode ?? config?.thirdPersonMode,
      DEFAULT_CAMERA_CONFIG.thirdPersonMode
    )
    const rawPreset = config?.cameraDistancePreset ?? config?.thirdPersonDistance
    const hasExplicitPreset =
      typeof rawPreset === 'string' &&
      normalizeThirdPersonCameraDistance(rawPreset, '') !== ''
    const initialDistancePreset = normalizeThirdPersonCameraDistance(
      rawPreset,
      DEFAULT_CAMERA_CONFIG.cameraDistancePreset
    )
    const initialFollowDistance = hasExplicitPreset
      ? getThirdPersonCameraDistanceValue(initialDistancePreset)
      : Number.isFinite(config?.followDistance) && config.followDistance > 0
        ? config.followDistance
        : getThirdPersonCameraDistanceValue(initialDistancePreset)

    this.isDisposed = false
    this.config = {
      ...DEFAULT_CAMERA_CONFIG,
      ...(config || {}),
      mode: normalizeMode(config?.mode, DEFAULT_CAMERA_CONFIG.mode),
      thirdPersonMode: initialThirdPersonMode,
      thirdPersonCameraMode: initialThirdPersonMode,
      cameraDistancePreset: initialDistancePreset,
      followDistance: initialFollowDistance,
    }

    this._mode = this.config.mode
    this._thirdPersonMode = initialThirdPersonMode
    this._cameraDistancePreset = initialDistancePreset
    this._distanceTransitionActive = false
    this._yaw = 0
    this._pitch = 0
    this._orbitYaw = 0
    this._orbitPitch = 0
    this._shakePitch = 0
    this._shakeRoll = 0
    this._maze = null
    this._hidingState = null
    this._arrivalCameraOffset = {
      active: false,
      backOffset: 0,
      eyeOffsetY: 0,
      pitchOffset: 0,
      followDistanceCap: null,
      shoulderWeight: 1,
    }
    this._currentFollowDistance = this.config.followDistance
    this._currentShoulderOffset = this.config.shoulderOffset
    this._weaponAimWeight = 0
    this._weaponAimReducedMotion = false
    this._safeOffsets = {
      followDistance: this.config.followDistance,
      shoulderOffset: this.config.shoulderOffset,
    }

    // Pre-allocated math objects so per-frame updates allocate zero garbage
    this._playerPos = new THREE.Vector3(0, 0, 0)
    this._targetPos = new THREE.Vector3(0, this.config.eyeHeight, 0)
    this._targetLookAt = new THREE.Vector3(0, this.config.eyeHeight, -1)
    this._targetEuler = new THREE.Euler(0, 0, 0, 'YXZ')
    this._targetQuat = new THREE.Quaternion()
    this._shakeEuler = new THREE.Euler(0, 0, 0, 'YXZ')
    this._shakeQuat = new THREE.Quaternion()
    this._rollAxis = new THREE.Vector3(0, 0, 1)
    this._lookMatrix = new THREE.Matrix4()
    this._up = new THREE.Vector3(0, 1, 0)
    this._transitioning = false
    this._transitionElapsed = 0
    this._transitionDuration = 0.35
    this._transitionFromMode = null
    this._transitionStartPos = new THREE.Vector3()
    this._transitionStartQuat = new THREE.Quaternion()
    this._fpSettleDuration =
      Number.isFinite(this.config.firstPersonSettleDuration) &&
      this.config.firstPersonSettleDuration >= 0
        ? this.config.firstPersonSettleDuration
        : 0.12
    this._fpSettleElapsed = this._fpSettleDuration
    this._fpSettling = false
    this._fpLastSpecialPose = false
    this._mazeGridMeta = {
      grid: null,
      rows: 0,
      cols: 0,
      totalWidth: 0,
      totalDepth: 0,
      originX: 0,
      originZ: 0,
    }
  }

  _getFreeLookMinPitch() {
    return Number.isFinite(this.config.freeLookMinPitch)
      ? this.config.freeLookMinPitch
      : -(Math.PI / 2 - 0.015)
  }

  _getFreeLookMaxPitch() {
    return Number.isFinite(this.config.freeLookMaxPitch)
      ? this.config.freeLookMaxPitch
      : Math.PI / 2 - 0.015
  }

  _getFreeLookMinY() {
    return Number.isFinite(this.config.freeLookMinY)
      ? clamp(this.config.freeLookMinY, 0.08, 0.8)
      : 0.16
  }

  getMode() {
    return this._mode
  }

  isTransitioning() {
    return Boolean(!this.isDisposed && this._transitioning)
  }

  isFirstPersonSettling() {
    return Boolean(
      !this.isDisposed &&
        this._mode === CAMERA_MODES.FIRST_PERSON &&
        this._fpSettling
    )
  }

  getTransitionFromMode() {
    if (this.isDisposed || !this._transitioning) {
      return null
    }
    return this._transitionFromMode
  }

  getTransitionProgress() {
    if (this.isDisposed || !this._transitioning) {
      return 1
    }
    if (!Number.isFinite(this._transitionDuration) || this._transitionDuration <= 0) {
      return 1
    }
    return clamp(this._transitionElapsed / this._transitionDuration, 0, 1)
  }

  getEyeWorldPosition(target = null) {
    if (this.isDisposed || !this._playerPos) {
      return null
    }
    if (target && typeof target === 'object') {
      return this._computeFirstPersonEyePosition(target)
    }
    return this._computeFirstPersonEyePosition({ x: 0, y: 0, z: 0 })
  }

  getThirdPersonMode() {
    return this._thirdPersonMode
  }

  getThirdPersonCameraMode() {
    return this._thirdPersonMode
  }

  isFreeLookActive() {
    return (
      this._mode === CAMERA_MODES.THIRD_PERSON &&
      this._thirdPersonMode === THIRD_PERSON_CAMERA_MODES.FREE_LOOK
    )
  }

  setMode(mode, options = {}) {
    if (this.isDisposed) return this._mode

    const nextMode = normalizeMode(mode, this._mode)
    if (nextMode === this._mode && !options?.immediate) {
      return this._mode
    }

    if (
      nextMode === CAMERA_MODES.THIRD_PERSON &&
      this._mode !== CAMERA_MODES.THIRD_PERSON
    ) {
      const hs = this._hidingState
      if (hs?.active && hs.tpInteriorFrontView && Number.isFinite(hs.wallYaw)) {
        // Metal cupboard corridor vantage: orient Free Look orbit from the open corridor
        // looking inward toward the cupboard rather than behind the backing wall.
        this._orbitYaw = hs.wallYaw
        this._orbitPitch = clamp(
          -0.14,
          this._getFreeLookMinPitch(),
          this._getFreeLookMaxPitch()
        )
      } else {
        // Align orbit direction to current facing when entering third-person
        this._orbitYaw = this._yaw
        this._orbitPitch = clamp(
          this._pitch,
          this._getFreeLookMinPitch(),
          this._getFreeLookMaxPitch()
        )
      }
    }

    if (options?.immediate) {
      this._mode = nextMode
      this.config.mode = nextMode
      this._currentFollowDistance = this.config.followDistance
      this._currentShoulderOffset = this.config.shoulderOffset
      this._transitioning = false
      this._transitionElapsed = 0
      this._transitionFromMode = null
      this._fpSettling = false
      this._fpSettleElapsed = this._fpSettleDuration
      this.snap()
      return this._mode
    }

    if (nextMode !== this._mode) {
      const prevMode = this._mode
      if (this.camera && this.camera.position && this.camera.quaternion) {
        this._transitionStartPos.copy(this.camera.position)
        this._transitionStartQuat.copy(this.camera.quaternion)
      } else {
        this._transitionStartPos.copy(this._targetPos)
        this._transitionStartQuat.copy(this._targetQuat)
      }
      this._mode = nextMode
      this.config.mode = nextMode
      this._currentFollowDistance = this.config.followDistance
      this._currentShoulderOffset = this.config.shoulderOffset
      this._transitioning = true
      this._transitionElapsed = 0
      this._transitionFromMode = prevMode
      if (nextMode === CAMERA_MODES.FIRST_PERSON) {
        this._fpSettling = true
        this._fpSettleElapsed = 0
      } else {
        this._fpSettling = false
        this._fpSettleElapsed = this._fpSettleDuration
      }
    }

    return this._mode
  }

  setThirdPersonMode(mode, options = {}) {
    if (this.isDisposed) return this._thirdPersonMode

    const nextThirdPersonMode = normalizeThirdPersonCameraMode(
      mode,
      this._thirdPersonMode
    )
    const changed = nextThirdPersonMode !== this._thirdPersonMode

    if (!changed && !options?.immediate) {
      return this._thirdPersonMode
    }

    if (changed && this._mode === CAMERA_MODES.THIRD_PERSON) {
      if (nextThirdPersonMode === THIRD_PERSON_CAMERA_MODES.FREE_LOOK) {
        const hs = this._hidingState
        if (hs?.active && hs.tpInteriorFrontView && Number.isFinite(hs.wallYaw)) {
          this._orbitYaw = hs.wallYaw
          this._orbitPitch = clamp(
            -0.14,
            this._getFreeLookMinPitch(),
            this._getFreeLookMaxPitch()
          )
        } else {
          // Preserve current viewing angle seamlessly when activating Free Look
          this._orbitYaw = this._yaw
          this._orbitPitch = clamp(
            this._pitch,
            this._getFreeLookMinPitch(),
            this._getFreeLookMaxPitch()
          )
        }
      }

      if (!options?.immediate) {
        if (this.camera && this.camera.position && this.camera.quaternion) {
          this._transitionStartPos.copy(this.camera.position)
          this._transitionStartQuat.copy(this.camera.quaternion)
        } else {
          this._transitionStartPos.copy(this._targetPos)
          this._transitionStartQuat.copy(this._targetQuat)
        }
        this._transitioning = true
        this._transitionElapsed = 0
        this._transitionFromMode = this._mode
      }
    }

    this._thirdPersonMode = nextThirdPersonMode
    this.config.thirdPersonMode = nextThirdPersonMode
    this.config.thirdPersonCameraMode = nextThirdPersonMode

    if (options?.immediate) {
      this._transitioning = false
      this._transitionElapsed = 0
      this._transitionFromMode = null
      this.snap()
    }

    return this._thirdPersonMode
  }

  setThirdPersonCameraMode(mode, options = {}) {
    return this.setThirdPersonMode(mode, options)
  }

  getCameraDistancePreset() {
    return this._cameraDistancePreset
  }

  getFollowDistance() {
    return this.config.followDistance
  }

  getCurrentFollowDistance() {
    return this._currentFollowDistance
  }

  setCameraDistancePreset(preset, options = {}) {
    if (this.isDisposed) return this._cameraDistancePreset

    const nextPreset = normalizeThirdPersonCameraDistance(
      preset,
      this._cameraDistancePreset
    )
    const nextDistance = getThirdPersonCameraDistanceValue(nextPreset)
    const changed =
      nextPreset !== this._cameraDistancePreset ||
      Math.abs(this.config.followDistance - nextDistance) > 1e-5

    this._cameraDistancePreset = nextPreset
    this.config.cameraDistancePreset = nextPreset
    this.config.followDistance = nextDistance

    if (options?.immediate) {
      this._distanceTransitionActive = false
      this._currentFollowDistance = nextDistance
      this.snap()
    } else if (changed && this._mode === CAMERA_MODES.THIRD_PERSON) {
      this._distanceTransitionActive = true
    }

    return this._cameraDistancePreset
  }

  cycleCameraDistance(options = {}) {
    if (this.isDisposed) return this._cameraDistancePreset
    const nextPreset = getNextThirdPersonCameraDistance(this._cameraDistancePreset)
    return this.setCameraDistancePreset(nextPreset, options)
  }

  setMaze(maze) {
    this._maze = maze || null
    this._refreshMazeGridMeta(this._maze)
    this._currentFollowDistance = this.config.followDistance
    this._currentShoulderOffset = this.config.shoulderOffset
  }

  _refreshMazeGridMeta(maze) {
    const meta = this._mazeGridMeta
    const grid = maze?.grid
    if (!Array.isArray(grid) || grid.length === 0 || !Array.isArray(grid[0]) || grid[0].length === 0) {
      meta.grid = null
      meta.rows = 0
      meta.cols = 0
      meta.totalWidth = 0
      meta.totalDepth = 0
      meta.originX = 0
      meta.originZ = 0
      return null
    }
    const rows = grid.length
    const cols = grid[0].length
    const totalWidth = cols * CELL_SIZE
    const totalDepth = rows * CELL_SIZE
    meta.grid = grid
    meta.rows = rows
    meta.cols = cols
    meta.totalWidth = totalWidth
    meta.totalDepth = totalDepth
    meta.originX = -totalWidth * 0.5
    meta.originZ = -totalDepth * 0.5
    return meta
  }

  getConfig() {
    return { ...this.config }
  }

  updateConfig(partialConfig = {}) {
    if (this.isDisposed || !partialConfig || typeof partialConfig !== 'object') {
      return this.getConfig()
    }

    const nextMode = partialConfig.mode
      ? normalizeMode(partialConfig.mode, this._mode)
      : this._mode
    const rawThirdPersonMode =
      partialConfig.thirdPersonCameraMode ?? partialConfig.thirdPersonMode
    const nextThirdPersonMode = rawThirdPersonMode
      ? normalizeThirdPersonCameraMode(rawThirdPersonMode, this._thirdPersonMode)
      : this._thirdPersonMode

    if (nextMode !== this._mode) {
      this.setMode(nextMode)
    }
    if (nextThirdPersonMode !== this._thirdPersonMode) {
      this.setThirdPersonMode(nextThirdPersonMode)
    }

    const rawPreset =
      partialConfig.cameraDistancePreset ?? partialConfig.thirdPersonDistance
    const hasExplicitPreset =
      typeof rawPreset === 'string' &&
      normalizeThirdPersonCameraDistance(rawPreset, '') !== ''
    const hasExplicitFollowDistance =
      Number.isFinite(partialConfig.followDistance) &&
      partialConfig.followDistance > 0

    let nextDistancePreset = this._cameraDistancePreset
    let nextFollowDistance = this.config.followDistance

    if (hasExplicitPreset) {
      nextDistancePreset = normalizeThirdPersonCameraDistance(
        rawPreset,
        this._cameraDistancePreset
      )
      nextFollowDistance = getThirdPersonCameraDistanceValue(nextDistancePreset)
      if (
        nextDistancePreset !== this._cameraDistancePreset &&
        this._mode === CAMERA_MODES.THIRD_PERSON
      ) {
        this._distanceTransitionActive = true
      }
    } else if (hasExplicitFollowDistance) {
      nextFollowDistance = partialConfig.followDistance
    }

    this.config = {
      ...this.config,
      ...partialConfig,
      mode: nextMode,
      thirdPersonMode: nextThirdPersonMode,
      thirdPersonCameraMode: nextThirdPersonMode,
      cameraDistancePreset: nextDistancePreset,
      followDistance: nextFollowDistance,
    }
    this._mode = nextMode
    this._thirdPersonMode = nextThirdPersonMode
    this._cameraDistancePreset = nextDistancePreset
    this._pitch = clamp(this._pitch, this.config.minPitch, this.config.maxPitch)
    this._orbitPitch = clamp(
      this._orbitPitch,
      this._getFreeLookMinPitch(),
      this._getFreeLookMaxPitch()
    )

    return this.getConfig()
  }

  /**
   * Updates the tracked player anchor in world coordinates.
   * Accepts `(x, y, z)` numbers or `({ x, y, z })`.
   */
  setPlayerPosition(xOrVec, y = 0, z = 0) {
    if (this.isDisposed) return

    if (xOrVec && typeof xOrVec === 'object') {
      const nextX = Number.isFinite(xOrVec.x) ? xOrVec.x : this._playerPos.x
      const nextY = Number.isFinite(xOrVec.y) ? xOrVec.y : 0
      const nextZ = Number.isFinite(xOrVec.z) ? xOrVec.z : this._playerPos.z
      this._playerPos.set(nextX, nextY, nextZ)
      return
    }

    if (Number.isFinite(xOrVec) && Number.isFinite(y) && Number.isFinite(z)) {
      this._playerPos.set(xOrVec, y, z)
    }
  }

  getPlayerPosition(target = null) {
    if (target && typeof target.copy === 'function') {
      return target.copy(this._playerPos)
    }
    return {
      x: this._playerPos.x,
      y: this._playerPos.y,
      z: this._playerPos.z,
    }
  }

  _clampHidingAngles() {
    const hs = this._hidingState
    if (!hs?.active) return
    const minPitch = Number.isFinite(hs.minPitch) ? hs.minPitch : this.config.minPitch
    const maxPitch = Number.isFinite(hs.maxPitch) ? hs.maxPitch : this.config.maxPitch
    if (hs.transitionOnly) {
      if (
        hs.tpInteriorFrontView &&
        this.isFreeLookActive() &&
        Number.isFinite(hs.wallYaw)
      ) {
        const freeMinPitch = hs.tpFreeLookMinFloorY
          ? Math.max(this._getFreeLookMinPitch(), -0.45)
          : Math.max(this._getFreeLookMinPitch(), minPitch - 0.18)
        const freeMaxPitch = hs.tpFreeLookMinFloorY
          ? Math.min(this._getFreeLookMaxPitch(), 0.08)
          : Math.min(this._getFreeLookMaxPitch(), maxPitch + 0.18)
        this._orbitPitch = clamp(this._orbitPitch, freeMinPitch, freeMaxPitch)
        const orbitArc = Number.isFinite(hs.tpFreeLookOrbitArc)
          ? hs.tpFreeLookOrbitArc
          : Math.PI * 0.42
        const orbitDiff = Math.atan2(
          Math.sin(this._orbitYaw - hs.wallYaw),
          Math.cos(this._orbitYaw - hs.wallYaw)
        )
        this._orbitYaw = hs.wallYaw + clamp(orbitDiff, -orbitArc, orbitArc)
      }
      return
    }
    this._pitch = clamp(this._pitch, minPitch, maxPitch)
    const freeMinPitch = hs.tpFreeLookMinFloorY
      ? Math.max(this._getFreeLookMinPitch(), -0.45)
      : Math.max(this._getFreeLookMinPitch(), minPitch - 0.18)
    const freeMaxPitch = hs.tpFreeLookMinFloorY
      ? Math.min(this._getFreeLookMaxPitch(), 0.08)
      : Math.min(this._getFreeLookMaxPitch(), maxPitch + 0.18)
    this._orbitPitch = clamp(this._orbitPitch, freeMinPitch, freeMaxPitch)
    if (Number.isFinite(hs.centerYaw) && Number.isFinite(hs.yawHalfArc)) {
      const yawDiff = Math.atan2(
        Math.sin(this._yaw - hs.centerYaw),
        Math.cos(this._yaw - hs.centerYaw)
      )
      this._yaw = hs.centerYaw + clamp(yawDiff, -hs.yawHalfArc, hs.yawHalfArc)

      if (this.isFreeLookActive()) {
        // When tpInteriorFrontView is active, orbit camera sits in the
        // corridor looking inward toward the spot (inward yaw = wallYaw).
        const orbitCenter =
          hs.tpInteriorFrontView && Number.isFinite(hs.wallYaw)
            ? hs.wallYaw
            : hs.centerYaw
        const orbitDiff = Math.atan2(
          Math.sin(this._orbitYaw - orbitCenter),
          Math.cos(this._orbitYaw - orbitCenter)
        )
        const orbitArc = hs.tpInteriorFrontView
          ? Number.isFinite(hs.tpFreeLookOrbitArc)
            ? hs.tpFreeLookOrbitArc
            : Math.PI * 0.42
          : Math.min(Math.PI * 0.92, hs.yawHalfArc + 0.35)
        this._orbitYaw = orbitCenter + clamp(orbitDiff, -orbitArc, orbitArc)
      } else {
        this._orbitYaw = this._yaw
      }
    }
  }

  setHidingState(pose = null) {
    if (this.isDisposed) return null
    if (!pose || !pose.active) {
      return this.clearHidingState()
    }
    const wasTpFront = Boolean(this._hidingState?.tpInteriorFrontView)
    this._hidingState = { ...pose, active: true }
    if (
      this._hidingState.tpInteriorFrontView &&
      !wasTpFront &&
      Number.isFinite(this._hidingState.wallYaw)
    ) {
      this._orbitYaw = this._hidingState.wallYaw
      this._orbitPitch = clamp(
        -0.14,
        this._getFreeLookMinPitch(),
        this._getFreeLookMaxPitch()
      )
    }
    this._clampHidingAngles()
    return this.getHidingState()
  }

  /**
   * Zero-allocation in-place update of active hiding camera heights/distance
   * during continuous vertical climbing/descending transitions.
   */
  updateHidingPoseHeights(
    eyeHeight,
    followHeight,
    followDistance,
    freeLookTargetHeight,
    tpViewHeight,
    tpViewTargetHeight,
    tpViewDistance,
    tpViewSideOffset,
    fpEyeHeight,
    fpForwardOffset
  ) {
    if (this.isDisposed || !this._hidingState?.active) return false
    if (Number.isFinite(eyeHeight)) {
      this._hidingState.eyeHeight = eyeHeight
    }
    if (Number.isFinite(followHeight)) {
      this._hidingState.followHeight = followHeight
    }
    if (Number.isFinite(followDistance)) {
      this._hidingState.followDistance = followDistance
    }
    if (Number.isFinite(freeLookTargetHeight)) {
      this._hidingState.freeLookTargetHeight = freeLookTargetHeight
    }
    if (Number.isFinite(tpViewHeight)) {
      this._hidingState.tpViewHeight = tpViewHeight
    }
    if (Number.isFinite(tpViewTargetHeight)) {
      this._hidingState.tpViewTargetHeight = tpViewTargetHeight
    }
    if (Number.isFinite(tpViewDistance)) {
      this._hidingState.tpViewDistance = tpViewDistance
    }
    if (Number.isFinite(tpViewSideOffset)) {
      this._hidingState.tpViewSideOffset = tpViewSideOffset
    }
    if (Number.isFinite(fpEyeHeight)) {
      this._hidingState.fpEyeHeight = fpEyeHeight
    }
    if (Number.isFinite(fpForwardOffset)) {
      this._hidingState.fpForwardOffset = fpForwardOffset
    }
    return true
  }

  clearHidingState() {
    const wasActive = Boolean(this._hidingState?.active)
    this._hidingState = null
    if (wasActive && this._mode === CAMERA_MODES.FIRST_PERSON) {
      this._fpSettling = true
      this._fpSettleElapsed = 0
    }
    this._pitch = clamp(this._pitch, this.config.minPitch, this.config.maxPitch)
    this._orbitPitch = clamp(
      this._orbitPitch,
      this._getFreeLookMinPitch(),
      this._getFreeLookMaxPitch()
    )
    return null
  }

  getHidingState() {
    return this._hidingState ? { ...this._hidingState } : null
  }

  /**
   * Configures a zero-allocation arrival framing offset (used while the player
   * starts inside the elevator cabin and hands off smoothly into normal gameplay).
   */
  setArrivalCameraPose(pose = null) {
    if (this.isDisposed || !this._arrivalCameraOffset) return null
    if (!pose || !pose.active) {
      return this.clearArrivalCameraPose()
    }
    const target = this._arrivalCameraOffset
    target.active = true
    target.backOffset = Number.isFinite(pose.backOffset)
      ? Math.max(0, pose.backOffset)
      : 0
    target.eyeOffsetY = Number.isFinite(pose.eyeOffsetY) ? pose.eyeOffsetY : 0
    target.pitchOffset = Number.isFinite(pose.pitchOffset) ? pose.pitchOffset : 0
    target.followDistanceCap = Number.isFinite(pose.followDistanceCap)
      ? Math.max(0.45, pose.followDistanceCap)
      : null
    target.shoulderWeight = Number.isFinite(pose.shoulderWeight)
      ? clamp(pose.shoulderWeight, 0, 1)
      : 1
    return this.getArrivalCameraPose()
  }

  clearArrivalCameraPose() {
    if (!this._arrivalCameraOffset) return null
    const wasActive = Boolean(this._arrivalCameraOffset.active)
    this._arrivalCameraOffset.active = false
    this._arrivalCameraOffset.backOffset = 0
    this._arrivalCameraOffset.eyeOffsetY = 0
    this._arrivalCameraOffset.pitchOffset = 0
    this._arrivalCameraOffset.followDistanceCap = null
    this._arrivalCameraOffset.shoulderWeight = 1
    if (wasActive && this._mode === CAMERA_MODES.FIRST_PERSON) {
      this._fpSettling = true
      this._fpSettleElapsed = 0
    }
    return null
  }

  getArrivalCameraPose() {
    if (!this._arrivalCameraOffset?.active) return null
    return { ...this._arrivalCameraOffset }
  }

  setLookDirection(yaw, pitch = this._pitch) {
    if (this.isDisposed) return
    const preserveCupboardOrbit =
      Boolean(this._hidingState?.active) &&
      Boolean(this._hidingState?.tpInteriorFrontView) &&
      Number.isFinite(this._hidingState?.wallYaw) &&
      this._mode === CAMERA_MODES.THIRD_PERSON &&
      this.isFreeLookActive()
    if (Number.isFinite(yaw)) {
      this._yaw = yaw
      if (preserveCupboardOrbit) {
        this._orbitYaw = this._hidingState.wallYaw
      } else {
        this._orbitYaw = yaw
      }
    }
    if (Number.isFinite(pitch)) {
      this._pitch = clamp(pitch, this.config.minPitch, this.config.maxPitch)
      if (!preserveCupboardOrbit) {
        this._orbitPitch = clamp(
          pitch,
          this._getFreeLookMinPitch(),
          this._getFreeLookMaxPitch()
        )
      }
    }
    this._clampHidingAngles()
  }

  /**
   * Updates only the character's facing yaw without altering independent
   * free-look camera orbit angles (`_orbitYaw` / `_orbitPitch`).
   */
  setCharacterYaw(yaw) {
    if (this.isDisposed || !Number.isFinite(yaw)) return
    this._yaw = yaw
    this._clampHidingAngles()
  }

  applyLookDelta(deltaX = 0, deltaY = 0, options = {}) {
    if (this.isDisposed) return
    const sens = Number.isFinite(options.sensitivity)
      ? options.sensitivity
      : Number.isFinite(this.config.sensitivity)
        ? this.config.sensitivity
        : DEFAULT_CAMERA_CONFIG.sensitivity

    const invertY = options.invertY ?? this.config.invertY ?? false
    const dy = invertY ? -deltaY : deltaY

    if (this.isFreeLookActive()) {
      if (Number.isFinite(deltaX)) {
        this._orbitYaw -= deltaX * sens
      }
      if (Number.isFinite(dy)) {
        this._orbitPitch = clamp(
          this._orbitPitch - dy * sens,
          this._getFreeLookMinPitch(),
          this._getFreeLookMaxPitch()
        )
      }
      this._clampHidingAngles()
      return
    }

    if (Number.isFinite(deltaX)) {
      this._yaw -= deltaX * sens
      this._orbitYaw = this._yaw
    }
    if (Number.isFinite(dy)) {
      this._pitch = clamp(
        this._pitch - dy * sens,
        this.config.minPitch,
        this.config.maxPitch
      )
      this._orbitPitch = clamp(
        this._pitch,
        this._getFreeLookMinPitch(),
        this._getFreeLookMaxPitch()
      )
    }
    this._clampHidingAngles()
  }

  getLookDirection() {
    return {
      yaw: this._yaw,
      pitch: this._pitch,
    }
  }

  getCharacterDirection() {
    return {
      yaw: this._yaw,
      pitch: this._pitch,
    }
  }

  getCameraLookDirection() {
    if (this.isFreeLookActive()) {
      return {
        yaw: this._orbitYaw,
        pitch: this._orbitPitch,
      }
    }
    return {
      yaw: this._yaw,
      pitch: this._pitch,
    }
  }

  setShakePitch(pitch = 0) {
    if (this.isDisposed) return
    this._shakePitch = Number.isFinite(pitch) ? pitch : 0
  }

  getShakePitch() {
    return this._shakePitch
  }

  setShakeRoll(roll = 0) {
    if (this.isDisposed) return
    this._shakeRoll = Number.isFinite(roll) ? roll : 0
  }

  getShakeRoll() {
    return this._shakeRoll
  }

  getForwardVector(target = { x: 0, z: -1 }) {
    target.x = -Math.sin(this._yaw)
    if ('y' in target) target.y = 0
    target.z = -Math.cos(this._yaw)
    return target
  }

  getRightVector(target = { x: 1, z: 0 }) {
    target.x = Math.cos(this._yaw)
    if ('y' in target) target.y = 0
    target.z = -Math.sin(this._yaw)
    return target
  }

  /**
   * Returns the horizontal camera forward unit vector projected onto the
   * ground plane (XZ). Safe across all vertical orbit angles including
   * near-vertical overhead and under-character views.
   */
  getCameraForwardVector(target = { x: 0, z: -1 }) {
    const yaw = this.isFreeLookActive() ? this._orbitYaw : this._yaw
    target.x = -Math.sin(yaw)
    if ('y' in target) target.y = 0
    target.z = -Math.cos(yaw)
    return target
  }

  /**
   * Returns the horizontal camera right unit vector projected onto the
   * ground plane (XZ).
   */
  getCameraRightVector(target = { x: 1, z: 0 }) {
    const yaw = this.isFreeLookActive() ? this._orbitYaw : this._yaw
    target.x = Math.cos(yaw)
    if ('y' in target) target.y = 0
    target.z = -Math.sin(yaw)
    return target
  }

  _isCircleClear(x, z, radius) {
    const maze = this._maze
    const grid = maze?.grid
    if (!Array.isArray(grid) || grid.length === 0) return true

    const meta = this._mazeGridMeta
    if (meta.grid !== grid) {
      if (!this._refreshMazeGridMeta(maze)) return true
    }

    const safeRadius = Number.isFinite(radius) ? Math.max(0, radius) : PLAYER_RADIUS
    const originX = meta.originX
    const originZ = meta.originZ
    const minX = originX + safeRadius
    const maxX = Math.max(minX, originX + meta.totalWidth - safeRadius)
    const minZ = originZ + safeRadius
    const maxZ = Math.max(minZ, originZ + meta.totalDepth - safeRadius)

    if (x < minX || x > maxX || z < minZ || z > maxZ) {
      return false
    }

    const cols = meta.cols
    const rows = meta.rows
    const minCol = clamp(
      Math.floor((x - radius - originX) / CELL_SIZE),
      0,
      cols - 1
    )
    const maxCol = clamp(
      Math.floor((x + radius - originX) / CELL_SIZE),
      0,
      cols - 1
    )
    const minRow = clamp(
      Math.floor((z - radius - originZ) / CELL_SIZE),
      0,
      rows - 1
    )
    const maxRow = clamp(
      Math.floor((z + radius - originZ) / CELL_SIZE),
      0,
      rows - 1
    )

    const radiusSq = radius * radius - 1e-6
    for (let r = minRow; r <= maxRow; r += 1) {
      const rowArr = grid[r]
      const cellMinZ = originZ + r * CELL_SIZE
      const cellMaxZ = cellMinZ + CELL_SIZE
      for (let c = minCol; c <= maxCol; c += 1) {
        if (rowArr[c] !== CELL_TYPES.PATH) {
          const cellMinX = originX + c * CELL_SIZE
          const cellMaxX = cellMinX + CELL_SIZE
          const nearestX = clamp(x, cellMinX, cellMaxX)
          const nearestZ = clamp(z, cellMinZ, cellMaxZ)
          const dx = x - nearestX
          const dz = z - nearestZ
          if (dx * dx + dz * dz < radiusSq) {
            return false
          }
        }
      }
    }

    return true
  }

  _sweepClearFraction(x0, z0, x1, z1, radius) {
    if (!this._maze?.grid) {
      return 1
    }

    const dx = x1 - x0
    const dz = z1 - z0
    const totalDist = Math.hypot(dx, dz)
    if (totalDist <= 1e-4) {
      return this._isCircleClear(x1, z1, radius) ? 1 : 0
    }

    const stepLen = Math.min(0.18, Math.max(0.06, radius * 0.5))
    const steps = Math.max(1, Math.ceil(totalDist / stepLen))

    for (let i = 1; i <= steps; i += 1) {
      const u = i / steps
      const sx = x0 + dx * u
      const sz = z0 + dz * u
      if (!this._isCircleClear(sx, sz, radius)) {
        let lo = (i - 1) / steps
        let hi = u
        if (i === 1 && !this._isCircleClear(x0, z0, radius)) {
          return 0
        }
        for (let b = 0; b < 6; b += 1) {
          const mid = (lo + hi) * 0.5
          if (this._isCircleClear(x0 + dx * mid, z0 + dz * mid, radius)) {
            lo = mid
          } else {
            hi = mid
          }
        }
        return lo
      }
    }

    return 1
  }

  _getCameraCollisionRadius() {
    return clamp(this.config.cameraCollisionRadius ?? 0.35, 0.2, 0.55)
  }

  _getMaxThirdPersonHeight() {
    const cfgMax = Number.isFinite(this.config.maxCameraHeight)
      ? this.config.maxCameraHeight
      : MAX_THIRD_PERSON_HEIGHT
    return clamp(cfgMax, 1.0, MAX_THIRD_PERSON_HEIGHT)
  }

  setWeaponAimWeight(weight = 0, options = null) {
    const nextWeight = Number.isFinite(weight) ? clamp(weight, 0, 1) : 0
    this._weaponAimWeight = nextWeight
    if (options && typeof options.reducedMotion === 'boolean') {
      this._weaponAimReducedMotion = options.reducedMotion
    }
    return this._weaponAimWeight
  }

  getWeaponAimWeight() {
    return this._weaponAimWeight
  }

  _computeSafeCameraOffsets(px, pz, forwardX, forwardZ, rightX, rightZ) {
    const baseDist = Math.max(0, this.config.followDistance)
    const adsAllowed =
      !this._hidingState?.active &&
      !this._arrivalCameraOffset?.active &&
      this._weaponAimWeight > 1e-4
    const effectiveAds = adsAllowed
      ? this._weaponAimWeight * (this._weaponAimReducedMotion ? 0.35 : 1.0)
      : 0
    const idealDist =
      effectiveAds > 1e-4
        ? Math.max(0.72, baseDist * (1 - 0.18 * effectiveAds))
        : baseDist
    const idealShoulder =
      effectiveAds > 1e-4
        ? this.config.shoulderOffset + 0.14 * effectiveAds
        : this.config.shoulderOffset
    const out = this._safeOffsets

    if (!this._maze?.grid) {
      out.followDistance = idealDist
      out.shoulderOffset = idealShoulder
      return out
    }

    const camRadius = this._getCameraCollisionRadius()

    // 1. Clamp lateral shoulder offset right at the player's side
    const lateralFrac =
      Math.abs(idealShoulder) > 1e-4
        ? this._sweepClearFraction(
            px,
            pz,
            px + rightX * idealShoulder,
            pz + rightZ * idealShoulder,
            camRadius
          )
        : 1
    const maxLateralShoulder = idealShoulder * lateralFrac

    // 2. Sweep complete camera arm (followDistance + lateral shoulder)
    const fullFrac = this._sweepClearFraction(
      px,
      pz,
      px - forwardX * idealDist + rightX * maxLateralShoulder,
      pz - forwardZ * idealDist + rightZ * maxLateralShoulder,
      camRadius
    )

    if (fullFrac >= 0.9999) {
      out.followDistance = idealDist
      out.shoulderOffset = maxLateralShoulder
      return out
    }

    // 3. Obstacle detected: check straight centerline behind player
    const centerFrac = this._sweepClearFraction(
      px,
      pz,
      px - forwardX * idealDist,
      pz - forwardZ * idealDist,
      camRadius
    )

    let safeDist
    let safeShoulder

    if (centerFrac > fullFrac) {
      // Side wall or corner on the shoulder flank: preserve open rear corridor
      // distance and find the largest clear shoulder offset.
      safeDist = idealDist * centerFrac
      const shoulderDistanceScale = safeDist < 1.2 ? clamp(safeDist / 1.2, 0, 1) : 1
      const candidateMaxShoulder = maxLateralShoulder * shoulderDistanceScale

      let lo = 0
      let hi = 1
      for (let b = 0; b < 6; b += 1) {
        const mid = (lo + hi) * 0.5
        const testShoulder = candidateMaxShoulder * mid
        const frac = this._sweepClearFraction(
          px,
          pz,
          px - forwardX * safeDist + rightX * testShoulder,
          pz - forwardZ * safeDist + rightZ * testShoulder,
          camRadius
        )
        if (frac >= 0.999) {
          lo = mid
        } else {
          hi = mid
        }
      }
      safeShoulder = candidateMaxShoulder * lo
    } else {
      // Rear wall or inside corner: pull in both followDistance and shoulderOffset
      safeDist = idealDist * fullFrac
      safeShoulder = maxLateralShoulder * fullFrac
      if (safeDist < 1.2) {
        safeShoulder *= clamp(safeDist / 1.2, 0, 1)
      }
      const verifyFrac = this._sweepClearFraction(
        px,
        pz,
        px - forwardX * safeDist + rightX * safeShoulder,
        pz - forwardZ * safeDist + rightZ * safeShoulder,
        camRadius
      )
      if (verifyFrac < 1) {
        safeDist *= verifyFrac
        safeShoulder *= verifyFrac
      }
    }

    out.followDistance = safeDist
    out.shoulderOffset = safeShoulder
    return out
  }

  _computeFirstPersonEyePosition(out) {
    const px = this._playerPos.x
    const py = this._playerPos.y
    const pz = this._playerPos.z
    const hidingPose = this._hidingState?.active ? this._hidingState : null
    const arrivalPose = this._arrivalCameraOffset?.active
      ? this._arrivalCameraOffset
      : null
    const effectiveEyeHeight =
      hidingPose && Number.isFinite(hidingPose.fpEyeHeight)
        ? hidingPose.fpEyeHeight
        : hidingPose && Number.isFinite(hidingPose.eyeHeight)
          ? hidingPose.eyeHeight
          : this.config.eyeHeight

    let fpX = px
    let fpY = hidingPose?.tpInteriorFrontView
      ? effectiveEyeHeight
      : py + effectiveEyeHeight
    let fpZ = pz

    if (arrivalPose) {
      const backOffset = arrivalPose.backOffset || 0
      if (backOffset > 1e-4) {
        const fwdX = -Math.sin(this._yaw)
        const fwdZ = -Math.cos(this._yaw)
        const candX = px - fwdX * backOffset
        const candZ = pz - fwdZ * backOffset
        const clearFrac = this._maze?.grid
          ? this._sweepClearFraction(
              px,
              pz,
              candX,
              candZ,
              this._getCameraCollisionRadius()
            )
          : 1
        fpX = px + (candX - px) * clearFrac
        fpZ = pz + (candZ - pz) * clearFrac
      }
      fpY += arrivalPose.eyeOffsetY || 0
    } else if (hidingPose) {
      const hidingFpForwardOffset = Number.isFinite(hidingPose.fpForwardOffset)
        ? hidingPose.fpForwardOffset
        : 0
      if (hidingFpForwardOffset !== 0) {
        const wallYaw = Number.isFinite(hidingPose.wallYaw)
          ? hidingPose.wallYaw
          : Number.isFinite(hidingPose.centerYaw)
            ? hidingPose.centerYaw
            : this._yaw
        // In spot coordinates (localToWorldSpotOffset), local +Z points outward
        // toward the corridor-facing opening: world (+sin(wallYaw), +cos(wallYaw)).
        const outX = Math.sin(wallYaw)
        const outZ = Math.cos(wallYaw)
        fpX += outX * hidingFpForwardOffset
        fpZ += outZ * hidingFpForwardOffset
      }
    } else {
      // Ordinary first-person gameplay: place camera near anatomical eye plane along facing forward
      const fpForwardOffset = Number.isFinite(this.config.firstPersonForwardOffset)
        ? this.config.firstPersonForwardOffset
        : 0
      if (fpForwardOffset !== 0) {
        const fwdX = -Math.sin(this._yaw)
        const fwdZ = -Math.cos(this._yaw)
        fpX += fwdX * fpForwardOffset
        fpZ += fwdZ * fpForwardOffset
      }
    }

    if (typeof out.set === 'function') {
      out.set(fpX, fpY, fpZ)
    } else {
      out.x = fpX
      out.y = fpY
      out.z = fpZ
    }
    return out
  }

  _computeTargetPose(delta = 0) {
    const px = this._playerPos.x
    const py = this._playerPos.y
    const pz = this._playerPos.z
    const hidingPose = this._hidingState?.active ? this._hidingState : null
    const arrivalPose = this._arrivalCameraOffset?.active
      ? this._arrivalCameraOffset
      : null
    const effectiveEyeHeight =
      hidingPose && Number.isFinite(hidingPose.eyeHeight)
        ? hidingPose.eyeHeight
        : this.config.eyeHeight
    const effectiveFollowHeight =
      hidingPose && Number.isFinite(hidingPose.followHeight)
        ? hidingPose.followHeight
        : this.config.followHeight
    const effectiveFollowDistance =
      hidingPose && Number.isFinite(hidingPose.followDistance)
        ? hidingPose.followDistance
        : this.config.followDistance
    const effectiveFreeLookTargetHeight =
      hidingPose && Number.isFinite(hidingPose.freeLookTargetHeight)
        ? hidingPose.freeLookTargetHeight
        : this.config.freeLookTargetHeight

    const isFloorHatchTp =
      this._mode === CAMERA_MODES.THIRD_PERSON &&
      hidingPose?.spotType === 'floor_hatch'
    const tpBaseY = isFloorHatchTp ? Math.max(0, py) : py

    if (this._mode === CAMERA_MODES.THIRD_PERSON && this.isFreeLookActive()) {
      const targetHeight = clamp(
        Number.isFinite(effectiveFreeLookTargetHeight)
          ? effectiveFreeLookTargetHeight
          : 1.05,
        0.35,
        1.8
      )
      const pivotY = tpBaseY + targetHeight

      const cosPitch = Math.cos(this._orbitPitch)
      const sinPitch = Math.sin(this._orbitPitch)
      const sinYaw = Math.sin(this._orbitYaw)
      const cosYaw = Math.cos(this._orbitYaw)

      // Camera forward vector matching YXZ Euler (pitch, yaw, 0)
      const fwdX = -sinYaw * cosPitch
      const fwdY = sinPitch
      const fwdZ = -cosYaw * cosPitch

      // Ray from centered character pivot toward orbit camera
      const rayX = -fwdX
      const rayY = -fwdY
      const rayZ = -fwdZ

      const uncappedDist = Math.max(0.5, effectiveFollowDistance)
      const idealDist =
        arrivalPose && Number.isFinite(arrivalPose.followDistanceCap)
          ? Math.min(uncappedDist, Math.max(0.45, arrivalPose.followDistanceCap))
          : uncappedDist
      const camRadius = this._getCameraCollisionRadius()
      const shaftElevOffset =
        tpBaseY > 2.15
          ? Math.max(0, tpBaseY - 0.06)
          : tpBaseY < -0.15
            ? tpBaseY
            : 0
      const maxHeight =
        tpBaseY > 2.15
          ? this._getMaxThirdPersonHeight() + shaftElevOffset
          : hidingPose && tpBaseY > 0
            ? Math.min(
                2.84,
                Math.max(
                  this._getMaxThirdPersonHeight(),
                  this._getMaxThirdPersonHeight() + tpBaseY * 0.43,
                  tpBaseY + 0.92
                )
              )
            : this._getMaxThirdPersonHeight() + Math.max(0, shaftElevOffset)
      const baseFreeFloorY = Number.isFinite(hidingPose?.tpFreeLookMinFloorY)
        ? Math.max(this._getFreeLookMinY(), hidingPose.tpFreeLookMinFloorY)
        : this._getFreeLookMinY()
      const minFloorY = isFloorHatchTp
        ? Math.max(0.42, baseFreeFloorY)
        : tpBaseY < -0.15
          ? tpBaseY + 0.16
          : tpBaseY > 2.15
            ? baseFreeFloorY + Math.max(0, tpBaseY - 0.06)
            : hidingPose && tpBaseY > 0.15
              ? baseFreeFloorY +
                Math.min(1.05, Math.max(0, (tpBaseY - 0.15) * 0.52))
              : baseFreeFloorY + (tpBaseY > 0.25 ? Math.max(0, tpBaseY - 0.06) : 0)

      let safeDist = idealDist
      const minFrontFreeDist = hidingPose?.tpInteriorFrontView ? 0.52 : 0.35
      if (this._maze?.grid) {
        if (rayY < -1e-4) {
          const tFloor = Math.max(minFrontFreeDist, (minFloorY - pivotY) / rayY)
          safeDist = Math.min(safeDist, tFloor)
        } else if (rayY > 1e-4) {
          const tCeil = Math.max(minFrontFreeDist, (maxHeight - pivotY) / rayY)
          safeDist = Math.min(safeDist, tCeil)
        }

        const candX = px + rayX * safeDist
        const candZ = pz + rayZ * safeDist
        let sweepOriginX = px
        let sweepOriginZ = pz
        if (
          hidingPose?.tpInteriorFrontView &&
          Number.isFinite(hidingPose.wallYaw)
        ) {
          const outX = Math.sin(hidingPose.wallYaw)
          const outZ = Math.cos(hidingPose.wallYaw)
          if (rayX * outX + rayZ * outZ > 0.05) {
            const spotCX = Number.isFinite(hidingPose.spotCenterX)
              ? hidingPose.spotCenterX
              : px
            const spotCZ = Number.isFinite(hidingPose.spotCenterZ)
              ? hidingPose.spotCenterZ
              : pz
            const playerOutDot = (px - spotCX) * outX + (pz - spotCZ) * outZ
            const sweepOriginAlongOut = Math.max(0.34, playerOutDot)
            sweepOriginX = spotCX + outX * sweepOriginAlongOut
            sweepOriginZ = spotCZ + outZ * sweepOriginAlongOut
          }
        }
        const wallFrac = this._sweepClearFraction(
          sweepOriginX,
          sweepOriginZ,
          candX,
          candZ,
          camRadius
        )
        const originDx = sweepOriginX - px
        const originDz = sweepOriginZ - pz
        const resolvedX = sweepOriginX + (candX - sweepOriginX) * wallFrac
        const resolvedZ = sweepOriginZ + (candZ - sweepOriginZ) * wallFrac
        const horizRayLen = Math.hypot(rayX, rayZ)
        if (wallFrac < 1 && horizRayLen > 1e-4) {
          const resolvedDist = Math.hypot(resolvedX - px, resolvedZ - pz)
          safeDist = Math.max(
            minFrontFreeDist,
            Math.min(safeDist, resolvedDist / horizRayLen)
          )
        } else if (wallFrac < 1 && Math.hypot(originDx, originDz) < 1e-4) {
          safeDist = Math.max(minFrontFreeDist, safeDist * wallFrac)
        }
      }
      if (py > 2.15) {
        const horizLen = Math.hypot(rayX, rayZ) * safeDist
        const maxShaftRadius = Math.max(0.45, 1.48 - camRadius)
        if (horizLen > maxShaftRadius) {
          safeDist *= maxShaftRadius / horizLen
        }
      }

      if (delta <= 0) {
        this._currentFollowDistance = safeDist
        this._distanceTransitionActive = false
      } else {
        const shrinkRate = this._distanceTransitionActive ? 11.0 : 24.0
        const expandRate = this._distanceTransitionActive ? 11.0 : 12.0
        const distRate =
          safeDist < this._currentFollowDistance ? shrinkRate : expandRate
        const distAlpha = 1 - Math.exp(-distRate * delta)
        this._currentFollowDistance +=
          (safeDist - this._currentFollowDistance) * distAlpha
        if (Math.abs(safeDist - this._currentFollowDistance) <= 0.01) {
          this._distanceTransitionActive = false
        }
      }
      this._currentShoulderOffset = 0

      // Keep active distance bounded along the 3D ray so the character stays
      // centered on screen while avoiding floor, ceiling, and wall clipping.
      let activeDist = this._currentFollowDistance
      if (this._maze?.grid) {
        if (rayY < -1e-4) {
          const tFloor = Math.max(minFrontFreeDist, (minFloorY - pivotY) / rayY)
          if (activeDist > tFloor) activeDist = tFloor
        } else if (rayY > 1e-4) {
          const tCeil = Math.max(minFrontFreeDist, (maxHeight - pivotY) / rayY)
          if (activeDist > tCeil) activeDist = tCeil
        }

        let armOriginX = px
        let armOriginZ = pz
        if (
          hidingPose?.tpInteriorFrontView &&
          Number.isFinite(hidingPose.wallYaw)
        ) {
          const outX = Math.sin(hidingPose.wallYaw)
          const outZ = Math.cos(hidingPose.wallYaw)
          if (rayX * outX + rayZ * outZ > 0.05) {
            const spotCX = Number.isFinite(hidingPose.spotCenterX)
              ? hidingPose.spotCenterX
              : px
            const spotCZ = Number.isFinite(hidingPose.spotCenterZ)
              ? hidingPose.spotCenterZ
              : pz
            const playerOutDot = (px - spotCX) * outX + (pz - spotCZ) * outZ
            const sweepOriginAlongOut = Math.max(0.34, playerOutDot)
            armOriginX = spotCX + outX * sweepOriginAlongOut
            armOriginZ = spotCZ + outZ * sweepOriginAlongOut
          }
        }
        const armEndX = px + rayX * activeDist
        const armEndZ = pz + rayZ * activeDist
        const armClear = this._sweepClearFraction(
          armOriginX,
          armOriginZ,
          armEndX,
          armEndZ,
          camRadius
        )
        if (armClear < 1) {
          const horizRayLen = Math.hypot(rayX, rayZ)
          if (armOriginX !== px || armOriginZ !== pz) {
            const rx = armOriginX + (armEndX - armOriginX) * armClear
            const rz = armOriginZ + (armEndZ - armOriginZ) * armClear
            if (horizRayLen > 1e-4) {
              activeDist = Math.max(
                minFrontFreeDist,
                Math.min(activeDist, Math.hypot(rx - px, rz - pz) / horizRayLen)
              )
            }
          } else {
            activeDist = Math.max(minFrontFreeDist, activeDist * armClear)
          }
        }
      }
      if (py > 2.15) {
        const horizLen = Math.hypot(rayX, rayZ) * activeDist
        const maxShaftRadius = Math.max(0.45, 1.48 - camRadius)
        if (horizLen > maxShaftRadius) {
          activeDist *= maxShaftRadius / horizLen
        }
      } else if (!isFloorHatchTp && py < -0.15) {
        const candCamY = pivotY + rayY * activeDist
        if (candCamY < 0.12) {
          const horizLen = Math.hypot(rayX, rayZ) * activeDist
          const maxPitRadius = 0.46
          if (horizLen > maxPitRadius) {
            activeDist *= maxPitRadius / horizLen
          }
        }
      }
      this._currentFollowDistance = activeDist

      const camX = px + rayX * activeDist
      const camY = pivotY + rayY * activeDist
      const camZ = pz + rayZ * activeDist

      this._targetPos.set(camX, camY, camZ)
      this._targetLookAt.set(px, pivotY, pz)

      // Pole-safe YXZ Euler orientation pointing directly along fwd at character center
      this._targetEuler.set(this._orbitPitch, this._orbitYaw, 0, 'YXZ')
      this._targetQuat.setFromEuler(this._targetEuler)
    } else if (
      this._mode === CAMERA_MODES.THIRD_PERSON &&
      hidingPose?.tpInteriorFrontView &&
      Number.isFinite(hidingPose.wallYaw)
    ) {
      // Metal cupboard third-person front-corridor vantage: keeps the camera cleanly
      // in the open corridor looking into the cupboard interior at the visible character
      // without clipping behind the backing wall or forcing through the door.
      const wallYaw = hidingPose.wallYaw
      const outX = Math.sin(wallYaw)
      const outZ = Math.cos(wallYaw)
      const tanX = Math.cos(wallYaw)
      const tanZ = -Math.sin(wallYaw)

      const camRadius = this._getCameraCollisionRadius()
      const maxHeight = this._getMaxThirdPersonHeight()
      const minFollowFloorY = 0.42
      const idealDist = Number.isFinite(hidingPose.tpViewDistance)
        ? hidingPose.tpViewDistance
        : 1.52
      const baseSide = Number.isFinite(hidingPose.tpViewSideOffset)
        ? hidingPose.tpViewSideOffset
        : 0.36
      const yawDiff = hidingPose.transitionOnly
        ? 0
        : clamp(
            Math.atan2(
              Math.sin(this._yaw - (hidingPose.centerYaw ?? 0)),
              Math.cos(this._yaw - (hidingPose.centerYaw ?? 0))
            ),
            -0.45,
            0.45
          )
      const idealSide = baseSide - yawDiff * 0.42

      // Sweep from just outside the spot doorway (or player pos if already farther into the corridor)
      // so neither the backing wall behind the spot nor intermediate spot frames falsely clamp the arm.
      const spotCX = Number.isFinite(hidingPose.spotCenterX) ? hidingPose.spotCenterX : px
      const spotCZ = Number.isFinite(hidingPose.spotCenterZ) ? hidingPose.spotCenterZ : pz
      const playerOutDot = (px - spotCX) * outX + (pz - spotCZ) * outZ
      const sweepOriginAlongOut = Math.max(0.34, playerOutDot)
      const doorOriginX = spotCX + outX * sweepOriginAlongOut
      const doorOriginZ = spotCZ + outZ * sweepOriginAlongOut
      const idealCamX = px + outX * idealDist + tanX * idealSide
      const idealCamZ = pz + outZ * idealDist + tanZ * idealSide

      let safeDist = idealDist
      let safeSide = idealSide
      if (this._maze?.grid) {
        const fullFrac = this._sweepClearFraction(
          doorOriginX,
          doorOriginZ,
          idealCamX,
          idealCamZ,
          camRadius
        )
        if (fullFrac < 0.999) {
          const centerCamX = px + outX * idealDist
          const centerCamZ = pz + outZ * idealDist
          const centerFrac = this._sweepClearFraction(
            doorOriginX,
            doorOriginZ,
            centerCamX,
            centerCamZ,
            camRadius
          )
          if (centerFrac > fullFrac) {
            const rx = doorOriginX + (centerCamX - doorOriginX) * centerFrac
            const rz = doorOriginZ + (centerCamZ - doorOriginZ) * centerFrac
            safeDist = Math.max(0.45, (rx - px) * outX + (rz - pz) * outZ)
            safeSide = idealSide * Math.max(0, fullFrac * 0.65)
          } else {
            const rx = doorOriginX + (idealCamX - doorOriginX) * fullFrac
            const rz = doorOriginZ + (idealCamZ - doorOriginZ) * fullFrac
            safeDist = Math.max(0.45, (rx - px) * outX + (rz - pz) * outZ)
            safeSide = (rx - px) * tanX + (rz - pz) * tanZ
          }
        }
      }

      if (delta <= 0) {
        this._currentFollowDistance = safeDist
        this._currentShoulderOffset = safeSide
        this._distanceTransitionActive = false
      } else {
        const dampAlpha = 1 - Math.exp(-12.0 * delta)
        this._currentFollowDistance +=
          (safeDist - this._currentFollowDistance) * dampAlpha
        this._currentShoulderOffset +=
          (safeSide - this._currentShoulderOffset) * dampAlpha
      }

      let camX =
        px +
        outX * this._currentFollowDistance +
        tanX * this._currentShoulderOffset
      let camZ =
        pz +
        outZ * this._currentFollowDistance +
        tanZ * this._currentShoulderOffset

      if (this._maze?.grid) {
        const verifyFrac = this._sweepClearFraction(
          doorOriginX,
          doorOriginZ,
          camX,
          camZ,
          camRadius
        )
        if (verifyFrac < 1) {
          camX = doorOriginX + (camX - doorOriginX) * verifyFrac
          camZ = doorOriginZ + (camZ - doorOriginZ) * verifyFrac
        }
      }

      const viewHeight = Number.isFinite(hidingPose.tpViewHeight)
        ? hidingPose.tpViewHeight
        : 1.32
      const camY = clamp(
        py + viewHeight - Math.sin(this._pitch) * 0.25,
        minFollowFloorY,
        maxHeight
      )
      this._targetPos.set(camX, camY, camZ)

      const targetY = clamp(
        py +
          (Number.isFinite(hidingPose.tpViewTargetHeight)
            ? hidingPose.tpViewTargetHeight
            : 0.88),
        py < -0.15 ? py + 0.15 : 0.35,
        maxHeight
      )
      this._targetLookAt.set(px, targetY, pz)
      this._lookMatrix.lookAt(this._targetPos, this._targetLookAt, this._up)
      this._targetQuat.setFromRotationMatrix(this._lookMatrix)
    } else if (this._mode === CAMERA_MODES.THIRD_PERSON) {
      const forwardX = -Math.sin(this._yaw)
      const forwardZ = -Math.cos(this._yaw)
      const rightX = Math.cos(this._yaw)
      const rightZ = -Math.sin(this._yaw)

      const { lookAheadDistance } = this.config
      const followHeight = effectiveFollowHeight
      const eyeHeight = effectiveEyeHeight

      const camRadius = this._getCameraCollisionRadius()
      const shaftElevOffset =
        tpBaseY > 2.15
          ? Math.max(0, tpBaseY - 0.06)
          : hidingPose && tpBaseY > 0.15
            ? Math.min(1.05, Math.max(0, (tpBaseY - 0.15) * 0.52))
            : tpBaseY > 0.25
              ? Math.max(0, tpBaseY - 0.06)
              : 0
      const maxHeight =
        tpBaseY > 2.15
          ? this._getMaxThirdPersonHeight() + shaftElevOffset
          : hidingPose && tpBaseY > 0
            ? Math.min(
                2.84,
                Math.max(
                  this._getMaxThirdPersonHeight(),
                  this._getMaxThirdPersonHeight() + tpBaseY * 0.43,
                  tpBaseY + 0.92
                )
              )
            : this._getMaxThirdPersonHeight() + shaftElevOffset
      const minFollowFloorY = isFloorHatchTp
        ? 0.42
        : tpBaseY < -0.15
          ? tpBaseY + 0.2
          : 0.35 + shaftElevOffset
      const minLookFloorY = isFloorHatchTp
        ? 0.2
        : tpBaseY < -0.15
          ? tpBaseY + 0.15
          : 0.2 + shaftElevOffset
      const safeOffsets = this._computeSafeCameraOffsets(
        px,
        pz,
        forwardX,
        forwardZ,
        rightX,
        rightZ
      )
      if (hidingPose) {
        safeOffsets.followDistance = Math.min(
          safeOffsets.followDistance,
          effectiveFollowDistance
        )
      }
      if (arrivalPose) {
        if (Number.isFinite(arrivalPose.followDistanceCap)) {
          safeOffsets.followDistance = Math.min(
            safeOffsets.followDistance,
            Math.max(0.45, arrivalPose.followDistanceCap)
          )
        }
        if (Number.isFinite(arrivalPose.shoulderWeight)) {
          safeOffsets.shoulderOffset *= clamp(arrivalPose.shoulderWeight, 0, 1)
        }
      }

      if (delta <= 0) {
        this._currentFollowDistance = safeOffsets.followDistance
        this._currentShoulderOffset = safeOffsets.shoulderOffset
        this._distanceTransitionActive = false
      } else {
        const shrinkRate = this._distanceTransitionActive ? 11.0 : 24.0
        const expandRate = this._distanceTransitionActive ? 11.0 : 12.0
        const distRate =
          safeOffsets.followDistance < this._currentFollowDistance
            ? shrinkRate
            : expandRate
        const shoulderRate =
          Math.abs(safeOffsets.shoulderOffset) <
          Math.abs(this._currentShoulderOffset)
            ? shrinkRate
            : expandRate

        const distAlpha = 1 - Math.exp(-distRate * delta)
        const shoulderAlpha = 1 - Math.exp(-shoulderRate * delta)

        this._currentFollowDistance +=
          (safeOffsets.followDistance - this._currentFollowDistance) * distAlpha
        this._currentShoulderOffset +=
          (safeOffsets.shoulderOffset - this._currentShoulderOffset) *
          shoulderAlpha
        if (
          Math.abs(safeOffsets.followDistance - this._currentFollowDistance) <=
          0.01
        ) {
          this._distanceTransitionActive = false
        }
      }

      let camX =
        px -
        forwardX * this._currentFollowDistance +
        rightX * this._currentShoulderOffset
      let camZ =
        pz -
        forwardZ * this._currentFollowDistance +
        rightZ * this._currentShoulderOffset

      if (this._maze?.grid) {
        const armClear = this._sweepClearFraction(px, pz, camX, camZ, camRadius)
        if (armClear < 1) {
          camX = px + (camX - px) * armClear
          camZ = pz + (camZ - pz) * armClear
          this._currentFollowDistance *= armClear
          this._currentShoulderOffset *= armClear
        }
      }
      if (tpBaseY > 2.15) {
        const offX = camX - px
        const offZ = camZ - pz
        const horizLen = Math.hypot(offX, offZ)
        const maxShaftRadius = Math.max(0.45, 1.48 - camRadius)
        if (horizLen > maxShaftRadius) {
          const clampScale = maxShaftRadius / horizLen
          camX = px + offX * clampScale
          camZ = pz + offZ * clampScale
        }
      }

      const camY = clamp(
        tpBaseY +
          followHeight -
          Math.sin(this._pitch) * (this._currentFollowDistance * 0.45),
        minFollowFloorY,
        maxHeight
      )
      this._targetPos.set(camX, camY, camZ)

      // Clamp forward look-at target so it never passes through forward walls
      const idealLookX =
        px +
        forwardX * lookAheadDistance +
        rightX * (this._currentShoulderOffset * 0.35)
      const idealLookZ =
        pz +
        forwardZ * lookAheadDistance +
        rightZ * (this._currentShoulderOffset * 0.35)
      const lookClear = this._maze?.grid
        ? this._sweepClearFraction(px, pz, idealLookX, idealLookZ, 0.22)
        : 1
      const lookX = px + (idealLookX - px) * lookClear
      const lookZ = pz + (idealLookZ - pz) * lookClear
      const effectiveLookAhead = lookAheadDistance * lookClear
      const lookY = clamp(
        tpBaseY +
          eyeHeight * 0.8 +
          Math.sin(this._pitch) * (effectiveLookAhead * 0.6),
        minLookFloorY,
        maxHeight
      )
      this._targetLookAt.set(lookX, lookY, lookZ)

      this._lookMatrix.lookAt(this._targetPos, this._targetLookAt, this._up)
      this._targetQuat.setFromRotationMatrix(this._lookMatrix)
    } else {
      // First-person pose anchored at eye height using YXZ FPS Euler order
      this._currentFollowDistance = effectiveFollowDistance
      this._currentShoulderOffset = this.config.shoulderOffset
      this._computeFirstPersonEyePosition(this._targetPos)
      let fpPitch = this._pitch
      if (arrivalPose) {
        fpPitch = clamp(
          fpPitch + (arrivalPose.pitchOffset || 0),
          this.config.minPitch,
          this.config.maxPitch
        )
      }
      this._targetEuler.set(fpPitch, this._yaw, 0, 'YXZ')
      this._targetQuat.setFromEuler(this._targetEuler)
    }

    if (this._transitioning && delta > 0) {
      this._transitionElapsed += delta
      const t = Math.min(1, this._transitionElapsed / this._transitionDuration)
      const tSmooth = t * t * (3 - 2 * t)

      this._targetPos.lerpVectors(this._transitionStartPos, this._targetPos, tSmooth)
      this._targetQuat.slerpQuaternions(this._transitionStartQuat, this._targetQuat, tSmooth)

      if (t >= 1) {
        this._transitioning = false
        this._transitionFromMode = null
      }
    }

    if (this._shakePitch !== 0 || this._shakeRoll !== 0) {
      this._shakeEuler.set(this._shakePitch, 0, this._shakeRoll, 'YXZ')
      this._shakeQuat.setFromEuler(this._shakeEuler)
      this._targetQuat.multiply(this._shakeQuat)
    }
  }

  /**
   * Advances camera position and orientation toward the target pose using
   * frame-rate-independent exponential damping (or snaps when `immediate`).
   */
  update(delta = 0, options = {}) {
    if (this.isDisposed || !this.camera) {
      return
    }

    const dt = Number.isFinite(delta) ? Math.max(0, delta) : 0
    this._computeTargetPose(options?.immediate ? 0 : dt)

    if (options?.immediate) {
      this._transitioning = false
      this._transitionElapsed = 0
      this._transitionFromMode = null
      this._fpSettling = false
      this._fpSettleElapsed = this._fpSettleDuration
      this._fpLastSpecialPose = Boolean(
        this._hidingState?.active || this._arrivalCameraOffset?.active
      )
      this.camera.position.copy(this._targetPos)
      this.camera.quaternion.copy(this._targetQuat)
      return
    }

    if (dt === 0) {
      return
    }

    const posRate = this.config.positionSmoothing
    const rotRate = this.config.rotationSmoothing

    const posAlpha = posRate <= 0 ? 1 : 1 - Math.exp(-posRate * dt)
    const rotAlpha = rotRate <= 0 ? 1 : 1 - Math.exp(-rotRate * dt)
    const isSpecialFpPose = Boolean(
      this._hidingState?.active || this._arrivalCameraOffset?.active
    )

    if (
      this._mode === CAMERA_MODES.FIRST_PERSON &&
      !this._transitioning &&
      !isSpecialFpPose
    ) {
      if (this._fpLastSpecialPose && !this._fpSettling) {
        this._fpSettling = true
        this._fpSettleElapsed = 0
      }

      const settleDur =
        Number.isFinite(this.config.firstPersonSettleDuration) &&
        this.config.firstPersonSettleDuration > 0
          ? this.config.firstPersonSettleDuration
          : 0

      if (this._fpSettling && settleDur > 0) {
        this._fpSettleElapsed += dt
        const u = clamp(this._fpSettleElapsed / settleDur, 0, 1)
        const uSmooth = u * u * (3 - 2 * u)
        const settleAlpha = posAlpha + (1 - posAlpha) * uSmooth
        this.camera.position.lerp(this._targetPos, settleAlpha)
        if (
          u >= 1 ||
          this.camera.position.distanceToSquared(this._targetPos) <= 1.6e-5
        ) {
          this._fpSettling = false
          this._fpSettleElapsed = settleDur
        }
      } else {
        this._fpSettling = false
        this._fpSettleElapsed = settleDur
        // Direct XZ synchronization eliminates walking/sprinting camera lag
        this.camera.position.x = this._targetPos.x
        this.camera.position.z = this._targetPos.z

        // Tightly bounded vertical smoothing preserves pipe step-over feel without body separation
        const targetY = this._targetPos.y
        const dy = targetY - this.camera.position.y
        const vertRate = Number.isFinite(this.config.firstPersonVerticalSmoothing)
          ? this.config.firstPersonVerticalSmoothing
          : 24
        const maxVertLag = Number.isFinite(this.config.firstPersonMaxVerticalLag)
          ? Math.max(0, this.config.firstPersonMaxVerticalLag)
          : 0.035
        if (vertRate <= 0 || Math.abs(dy) <= 0.002) {
          this.camera.position.y = targetY
        } else {
          const yAlpha = 1 - Math.exp(-vertRate * dt)
          const nextY = this.camera.position.y + dy * yAlpha
          this.camera.position.y =
            maxVertLag > 0
              ? clamp(nextY, targetY - maxVertLag, targetY + maxVertLag)
              : nextY
        }
      }
    } else {
      this.camera.position.lerp(this._targetPos, posAlpha)
    }
    this._fpLastSpecialPose = isSpecialFpPose
    if (this._mode === CAMERA_MODES.THIRD_PERSON) {
      const py = this._playerPos.y
      const hidingPose = this._hidingState?.active ? this._hidingState : null
      const isFloorHatchTp = hidingPose?.spotType === 'floor_hatch'
      const tpBaseY = isFloorHatchTp ? Math.max(0, py) : py
      const shaftElevOffset =
        tpBaseY > 2.15
          ? Math.max(0, tpBaseY - 0.06)
          : hidingPose && tpBaseY > 0.25
            ? Math.min(1.05, Math.max(0, tpBaseY * 0.48))
            : tpBaseY > 0.25
              ? Math.max(0, tpBaseY - 0.06)
              : 0
      const maxHeight =
        tpBaseY > 2.15
          ? this._getMaxThirdPersonHeight() + shaftElevOffset
          : hidingPose && tpBaseY > 0.45
            ? Math.min(2.84, Math.max(this._getMaxThirdPersonHeight(), tpBaseY + 0.92))
            : this._getMaxThirdPersonHeight() + shaftElevOffset
      if (this.isFreeLookActive()) {
        if (this._maze?.grid) {
          const baseFreeFloorY = Number.isFinite(hidingPose?.tpFreeLookMinFloorY)
            ? Math.max(this._getFreeLookMinY(), hidingPose.tpFreeLookMinFloorY)
            : this._getFreeLookMinY()
          const minFloorY = isFloorHatchTp
            ? Math.max(0.42, baseFreeFloorY)
            : tpBaseY < -0.15
              ? tpBaseY + 0.16
              : baseFreeFloorY + shaftElevOffset
          this.camera.position.y = clamp(
            this.camera.position.y,
            minFloorY,
            maxHeight
          )
          const camRadius = this._getCameraCollisionRadius()
          let sweepX = this._playerPos.x
          let sweepZ = this._playerPos.z
          if (
            hidingPose?.tpInteriorFrontView &&
            Number.isFinite(hidingPose.wallYaw)
          ) {
            const outX = Math.sin(hidingPose.wallYaw)
            const outZ = Math.cos(hidingPose.wallYaw)
            const relX = this.camera.position.x - this._playerPos.x
            const relZ = this.camera.position.z - this._playerPos.z
            if (relX * outX + relZ * outZ > 0.05) {
              sweepX =
                (Number.isFinite(hidingPose.spotCenterX)
                  ? hidingPose.spotCenterX
                  : this._playerPos.x) +
                outX * 0.34
              sweepZ =
                (Number.isFinite(hidingPose.spotCenterZ)
                  ? hidingPose.spotCenterZ
                  : this._playerPos.z) +
                outZ * 0.34
            }
          }
          const camClear = this._sweepClearFraction(
            sweepX,
            sweepZ,
            this.camera.position.x,
            this.camera.position.z,
            camRadius
          )
          if (camClear < 1) {
            this.camera.position.x =
              sweepX + (this.camera.position.x - sweepX) * camClear
            this.camera.position.z =
              sweepZ + (this.camera.position.z - sweepZ) * camClear
          }
        }
      } else {
        const minFollowFloorY = isFloorHatchTp
          ? 0.42
          : tpBaseY < -0.15
            ? tpBaseY + 0.2
            : 0.35 + shaftElevOffset
        this.camera.position.y = clamp(
          this.camera.position.y,
          minFollowFloorY,
          maxHeight
        )
        if (this._maze?.grid) {
          const camRadius = this._getCameraCollisionRadius()
          let sweepX = this._playerPos.x
          let sweepZ = this._playerPos.z
          if (
            hidingPose?.tpInteriorFrontView &&
            Number.isFinite(hidingPose.wallYaw)
          ) {
            const outX = Math.sin(hidingPose.wallYaw)
            const outZ = Math.cos(hidingPose.wallYaw)
            const spotCX = Number.isFinite(hidingPose.spotCenterX)
              ? hidingPose.spotCenterX
              : this._playerPos.x
            const spotCZ = Number.isFinite(hidingPose.spotCenterZ)
              ? hidingPose.spotCenterZ
              : this._playerPos.z
            const playerOutDot =
              (this._playerPos.x - spotCX) * outX +
              (this._playerPos.z - spotCZ) * outZ
            const sweepOriginAlongOut = Math.max(0.34, playerOutDot)
            sweepX = spotCX + outX * sweepOriginAlongOut
            sweepZ = spotCZ + outZ * sweepOriginAlongOut
          }
          const camClear = this._sweepClearFraction(
            sweepX,
            sweepZ,
            this.camera.position.x,
            this.camera.position.z,
            camRadius
          )
          if (camClear < 1) {
            this.camera.position.x =
              sweepX + (this.camera.position.x - sweepX) * camClear
            this.camera.position.z =
              sweepZ + (this.camera.position.z - sweepZ) * camClear
          }
        }
      }
      if (this._playerPos.y > 2.15) {
        const camRadius = this._getCameraCollisionRadius()
        const maxShaftRadius = Math.max(0.45, 1.48 - camRadius)
        const offX = this.camera.position.x - this._playerPos.x
        const offZ = this.camera.position.z - this._playerPos.z
        const horizLen = Math.hypot(offX, offZ)
        if (horizLen > maxShaftRadius) {
          const clampScale = maxShaftRadius / horizLen
          this.camera.position.x = this._playerPos.x + offX * clampScale
          this.camera.position.z = this._playerPos.z + offZ * clampScale
        }
      }
    }
    this.camera.quaternion.slerp(this._targetQuat, rotAlpha)
  }

  snap() {
    this._currentFollowDistance = this.config.followDistance
    this._currentShoulderOffset = this.config.shoulderOffset
    this._transitioning = false
    this._transitionElapsed = 0
    this._transitionFromMode = null
    this._fpSettling = false
    this._fpSettleElapsed = this._fpSettleDuration
    this._fpLastSpecialPose = Boolean(
      this._hidingState?.active || this._arrivalCameraOffset?.active
    )
    this.update(0, { immediate: true })
  }

  dispose() {
    if (this.isDisposed) {
      return false
    }

    this.isDisposed = true
    this.camera = null
    this._arrivalCameraOffset = null
    this._safeOffsets = null
    this._playerPos = null
    this._targetPos = null
    this._targetLookAt = null
    this._targetEuler = null
    this._targetQuat = null
    this._shakeEuler = null
    this._shakeQuat = null
    this._rollAxis = null
    this._lookMatrix = null
    this._up = null
    this._transitionFromMode = null
    this._transitionStartPos = null
    this._transitionStartQuat = null
    this._weaponAimWeight = 0
    this._weaponAimReducedMotion = false

    return true
  }
}
