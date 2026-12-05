// Core Three.js 3D Maze Scene Engine coordinating rendering, physics, hiding, hazards, and enemies.
import * as THREE from 'three'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'
import { CELL_TYPES } from '../generation/mazeConfig.js'
import { FALLING_PIPES_CONSTANTS } from '../generation/hazardPlacement.js'
import { resolveWallPassStep } from '../mechanics/powerups.js'
import { placeEnvironmentalProps } from '../generation/environmentalPropPlacement.js'
import {
  DEFAULT_MAX_STEP_HEIGHT,
  hasLineOfSightInMaze,
  isCellWalkable,
  moveWithSubsteps,
  resolveGridCollision,
  resolveSafePushOut,
  sampleTraversableObstacleHeight,
} from '../world/gridCollision.js'
import {
  buildPropCollisionIndex,
  clearDynamicColliders,
  getDynamicColliderCount,
  hasUnobstructedPropVisionLineOfSight,
} from '../world/propCollision.js'
import { CELL_SIZE, PLAYER_RADIUS, gridToWorld, worldToGrid } from '../world/worldCoords.js'
import { computeInterLevelArrivalCameraPose } from '../engine/levelArrivalSequence.js'
import {
  applyEnvironmentToScene,
  buildEnvironment,
  DEFAULT_ENVIRONMENT_CONFIG,
  disposeEnvironment,
  stepEnvironmentAtmosphere,
  syncEnvironmentToMaze,
  updateEnvironmentConfig,
} from './buildEnvironment.js'
import { ENEMY_STATES, ENEMY_TYPES } from './EnemyAgent.js'
import {
  FLARE_AIM_LOOKAHEAD_DISTANCE,
  FLARE_DRAW_DURATION_SEC,
  FLARE_FEEDBACK_TYPES,
  FLARE_FIRE_COOLDOWN_SEC,
  FLARE_HOLSTER_DURATION_SEC,
  FLARE_MUZZLE_DOWN_OFFSET,
  FLARE_MUZZLE_FORWARD_OFFSET,
  FLARE_MUZZLE_RIGHT_OFFSET,
  FLARE_PROJECTILE_GRAVITY,
  FLARE_PROJECTILE_MAX_DISTANCE,
  FLARE_PROJECTILE_MAX_LIFETIME_SEC,
  FLARE_PROJECTILE_RADIUS,
  FLARE_PROJECTILE_SPEED,
  FLARE_RELOAD_AUDIO_EVENTS,
  FLARE_RELOAD_COMMIT_PROGRESS,
  FLARE_RELOAD_DURATION_SEC,
  MAX_ACTIVE_FLARE_LIGHTS,
  MAX_FLARE_AMMO,
  STARTING_FLARE_AMMO,
  WEAPON_SLOTS,
  WEAPON_STATES,
  computeFlareReserveAmmo,
  normalizeFlareAmmo,
  normalizeFlareEnemyType,
  resolveEnemyIncapacitationDuration,
  resolveFlareAmmoCap,
} from '../mechanics/flareGunConfig.js'
import { resolveSweptFlareStep } from '../mechanics/flareProjectilePhysics.js'
import {
  buildMazeMeshes,
  disposeMazeGroup,
  getExitGateDeckOffsetY,
  setExitGateSequenceState,
  setExitGateState,
  setStartElevatorSequenceState,
  triggerStartElevatorLandingDust,
  updateExitGate,
  updateStartElevator,
} from './buildMazeMeshes.js'
import {
  getElevatorColliderDescriptors,
  getElevatorFloorHeightAtWorld,
} from './buildElevators.js'
import {
  invalidateOverheadShadowCache,
  resolveOverheadShadowLightBudget,
  stepCeilingLights,
  syncCeilingLightsQuality,
} from './buildCeilingLights.js'
import { syncCeilingVentsQuality } from './buildCeilingVents.js'
import { syncCeilingElectricalQuality } from './buildCeilingElectrical.js'
import {
  syncElevatorShaftsLighting,
  syncElevatorShaftsQuality,
  syncExtractionShaftState,
} from './buildElevatorShafts.js'
import { syncEnvironmentalPropsQuality } from './buildEnvironmentalProps.js'
import { syncStructuralDeteriorationQuality } from './buildStructuralDeterioration.js'
import {
  syncMazeGroupSurfaceTextures,
  syncMazeSurfaceTextureAnisotropy,
  syncWorldSpaceConcreteQuality,
} from './mazeSurfaceTextures.js'
import {
  buildPlayer,
  disposePlayer,
  positionPlayerAtWorld,
  syncPlayerQuality,
} from './buildPlayer.js'
import { FirstPersonWeaponRig } from './FirstPersonWeaponRig.js'
import {
  PLAYER_CAPSULE_HEIGHT,
  getPlayerCollisionCapsule,
} from './collectiblePickup.js'
import { pruneUnusedPlayerTexturePools } from './playerTextures.js'
import { CAMERA_MODES, CameraRig } from './CameraRig.js'
import { CollectibleManager } from './CollectibleManager.js'
import { EnemyManager } from './EnemyManager.js'
import { HazardManager } from './HazardManager.js'
import { HidingSpotManager } from './HidingSpotManager.js'
import { getHidingSpotPoolStats } from './buildHidingSpots.js'
import { stepWaterTankDecoys } from './buildHazards.js'
import { HorrorAudioEngine } from './HorrorAudioEngine.js'
import { HorrorDirector } from './HorrorDirector.js'
import {
  ElevatorExitSequence,
  SPAWN_SEQUENCE_STAGES,
} from './ElevatorExitSequence.js'
import {
  EXTRACTION_SEQUENCE_STAGES,
  ElevatorExtractionSequence,
} from './ElevatorExtractionSequence.js'
import { PlayerAnimator } from './PlayerAnimator.js'
import { CeilingRubbleController } from './CeilingRubbleController.js'
import { RottenFurnitureController } from './RottenFurnitureController.js'
import { EnvironmentalFurnitureController } from './EnvironmentalFurnitureController.js'
import { FallingPipesController } from './FallingPipesController.js'
import { SteamRepairController } from './SteamRepairController.js'
import { ElectricalWiringController } from './ElectricalWiringController.js'
import { FloorGrateController } from './FloorGrateController.js'
import { WallCollapseController } from './WallCollapseController.js'
import { FallingWaterTankController } from './FallingWaterTankController.js'
import { FallingSuspendedMachineryController } from './FallingSuspendedMachineryController.js'
import { HIDING_SPOT_TYPES } from '../mechanics/hidingConfig.js'
import { FallingVentilationDuctController } from './FallingVentilationDuctController.js'
import {
  METAL_CUPBOARD_TP_DOOR_CUTAWAY_OPACITY,
  MetalCupboardHidingController,
} from './MetalCupboardHidingController.js'
import { ElevatedPlatformHidingController } from './ElevatedPlatformHidingController.js'
import {
  PIPE_CRAWLSPACE_TP_CURTAIN_CUTAWAY_OPACITY,
  PipeCrawlspaceHidingController,
} from './PipeCrawlspaceHidingController.js'
import {
  MACHINERY_TP_DOOR_CUTAWAY_OPACITY,
  MachineryHidingController,
} from './MachineryHidingController.js'
import {
  WallAlcoveHidingController,
} from './WallAlcoveHidingController.js'
import {
  HEAVY_CURTAINS_TP_CUTAWAY_OPACITY,
  HeavyCurtainsHidingController,
} from './HeavyCurtainsHidingController.js'
import {
  FLOOR_HATCH_TP_CUTAWAY_OPACITY,
  FloorHatchHidingController,
} from './FloorHatchHidingController.js'
import {
  STORAGE_SHELVES_TP_CUTAWAY_OPACITY,
  StorageShelvesHidingController,
} from './StorageShelvesHidingController.js'
import {
  acquireSharedPools,
  getActiveSharedPoolOwnerCount,
  isSharedResource,
  releaseSharedPools,
} from './sharedResources.js'
import {
  applyHighContrastToScene,
  syncCollectibleHighContrast,
  syncEnemyHighContrast,
  syncExitGateOutlineColor,
} from './highContrastOutlines.js'
import {
  DEFAULT_CAMERA_FOV,
  DEFAULT_GRAPHICS_SETTINGS,
  GRAPHICS_QUALITY_PRESETS,
  MAX_CAMERA_FOV,
  MIN_CAMERA_FOV,
  normalizeGraphicsSettings,
  resolveAspectAwareVerticalFov,
} from './threeConfig.js'
import { isProductionEnvironment } from '../sandbox/sandboxAccess.js'

export const LUMEN_VAULT_SCENE_COLORS = {
  voidBackground: DEFAULT_ENVIRONMENT_CONFIG.backgroundColor,
  chamberSurface: 0x1c283d,
}

export const WRAITH_HIDING_DENIAL_MESSAGE = "WRAITH IS NEARBY — YOU CAN'T HIDE!"
export const PHANTOM_HIDING_DENIAL_MESSAGE = "PHANTOM HAS DETECTED YOU — YOU CAN'T HIDE!"
export const REVENANT_HIDING_DENIAL_MESSAGE = "REVENANT HAS SPOTTED YOU — YOU CAN'T HIDE!"

export const ACTIVE_FLASHLIGHT_INTENSITY = 11.5

export const DEFAULT_MOVEMENT_CONFIG = {
  walkSpeed: 5.5,
  sprintSpeed: 9.0,
  radius: PLAYER_RADIUS,
}

const PLAYER_STEP_UP_SPEED = 6.0
const PLAYER_STEP_DOWN_SPEED = 6.0
const PLAYER_TRAVERSAL_GRAVITY = 24.0
const PLAYER_MAX_FALL_SPEED = 12.0
const PLAYER_RAMP_SNAP_DROP = 0.18
const CAMERA_TRANSITION_FP_HIDE_DISTANCE = 0.42
const CAMERA_TRANSITION_TP_SHOW_DISTANCE = 0.40
const CAMERA_TRANSITION_SETTLE_FALLBACK_SEC = 0.15
const FP_EMBODIED_BODY_REAR_OFFSET = 0.075
const FP_EMBODIED_SETTLE_MAX_DISTANCE = 0.14
const FP_HEAD_LOCAL_CENTER_Y = 0.132
const FP_HEAD_LOCAL_CENTER_Z = -0.008
const FP_HEAD_SKULL_BACK_RADIUS = 0.105
const FP_HEAD_MIN_SHOW_FORWARD_CLEARANCE = 0.24
const FP_HEAD_MIN_SHOW_DISTANCE = 0.24
const FP_HEAD_HIDE_FORWARD_HYSTERESIS = 0.04
const FLARE_IMPACT_WALL_DURATION_SEC = 0.24
const FLARE_IMPACT_ENEMY_DURATION_SEC = 0.34
const FLARE_PROJECTILE_LIGHT_COLOR = 0xff5226
const FLARE_PROJECTILE_LIGHT_INTENSITY = 3.2
const FLARE_PROJECTILE_LIGHT_DISTANCE = 7.5
const FLARE_IMPACT_ENEMY_LIGHT_COLOR = 0xff6b35
const FLARE_IMPACT_WALL_LIGHT_COLOR = 0xff4d2e
const FLARE_IMPACT_ENEMY_LIGHT_INTENSITY = 4.4
const FLARE_IMPACT_WALL_LIGHT_INTENSITY = 2.8
const FLARE_IMPACT_ENEMY_LIGHT_DISTANCE = 6.5
const FLARE_IMPACT_WALL_LIGHT_DISTANCE = 4.5
const FLARE_LIGHT_DECAY = 2
const FLARE_PROJECTILE_POOL_SIZE = Math.max(
  MAX_FLARE_AMMO,
  Math.ceil(FLARE_PROJECTILE_MAX_LIFETIME_SEC / Math.max(0.05, FLARE_FIRE_COOLDOWN_SEC)) + 1
)
const FLARE_IMPACT_POOL_SIZE = FLARE_PROJECTILE_POOL_SIZE
const FP_HEAD_HIDE_DISTANCE_HYSTERESIS = 0.03
const FP_HAZARD_HEAD_TO_EYE_Y = 0.166
const FP_HAZARD_COLLAR_TO_EYE_Y = 0.166
const FP_HAZARD_MIN_TORSO_CLEARANCE = 0.186
const FP_HAZARD_MAX_EXTRA_REAR_Z = 0.065
const FP_HAZARD_REAR_WALL_RADIUS = 0.24
const FP_HAZARD_CLEARANCE_RELEASE_RATE = 14.0
const FP_HAZARD_CLEARANCE_TRACK_RATE = 22.0
const FP_HAZARD_CLEARANCE_GUARD_RATE = 32.0
const FP_STATIONARY_YAW_DEADZONE_RAD = (40 * Math.PI) / 180
const FP_STATIONARY_MAX_YAW_LAG_RAD = (68 * Math.PI) / 180
const FP_STATIONARY_CATCHUP_RATE = 7.5
const FP_MOVEMENT_YAW_RECONCILE_RATE = 14.0
const FP_STATIONARY_ALIGN_EPSILON = 0.008
const PLAYER_PRESENTATION_MODES = Object.freeze({
  FULL: 'full',
  FP_EMBODIED: 'fp_embodied',
  FP_INTERACTION_ARMS: 'fp_interaction_arms',
})

function normalizeAngleSigned(angle) {
  if (!Number.isFinite(angle)) return 0
  return Math.atan2(Math.sin(angle), Math.cos(angle))
}

function deriveCardinalDirection(dRow, dCol, dirX, dirZ) {
  if (dRow !== 0 || dCol !== 0) {
    if (Math.abs(dCol) >= Math.abs(dRow)) {
      return dCol >= 0 ? 'right' : 'left'
    }
    return dRow >= 0 ? 'down' : 'up'
  }
  if (Math.abs(dirX) >= Math.abs(dirZ)) {
    return dirX >= 0 ? 'right' : 'left'
  }
  return dirZ >= 0 ? 'down' : 'up'
}

const DEFAULT_CONFIG = {
  fov: DEFAULT_CAMERA_FOV,
  near: 0.1,
  far: 400,
  backgroundColor: LUMEN_VAULT_SCENE_COLORS.voidBackground,
  pixelRatioCap: undefined,
  antialias: undefined,
  powerPreference: 'high-performance',
  toneMappingExposure: 1.26,
}

/**
 * Detects software WebGL rasterizers (SwiftShader, llvmpipe, WARP) so render
 * cost and frame pacing can adapt safely without altering scene content.
 */
export function detectSoftwareWebGL() {
  if (typeof document === 'undefined') {
    return false
  }

  try {
    const probeCanvas = document.createElement('canvas')
    const gl =
      probeCanvas.getContext('webgl2') || probeCanvas.getContext('webgl')
    if (!gl) return true

    const debugExt = gl.getExtension('WEBGL_debug_renderer_info')
    const rendererParam = debugExt
      ? debugExt.UNMASKED_RENDERER_WEBGL
      : gl.RENDERER
    const gpuName = String(gl.getParameter(rendererParam) || '')

    gl.getExtension('WEBGL_lose_context')?.loseContext()
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpuName)
  } catch {
    return false
  }
}

/**
 * Detects low-performance or mobile/constrained hardware heuristics safely
 * without breaking headless/SSR environments.
 */
export function detectLowPerformanceDevice() {
  if (typeof navigator === 'undefined' && typeof window === 'undefined') {
    return false
  }

  try {
    const nav = typeof navigator !== 'undefined' ? navigator : null
    const cores = Number(nav?.hardwareConcurrency)
    const memoryGb = Number(nav?.deviceMemory)
    const ua = String(nav?.userAgent || '')
    const isMobileUa = /Mobi|Android|iPhone|iPad|iPod/i.test(ua)
    const isCoarsePointer =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      Boolean(window.matchMedia('(pointer: coarse)').matches)

    if (Number.isFinite(memoryGb) && memoryGb > 0 && memoryGb <= 4) {
      return true
    }
    if (Number.isFinite(cores) && cores > 0 && cores <= 4 && (isMobileUa || isCoarsePointer)) {
      return true
    }
    return isMobileUa || isCoarsePointer
  } catch {
    return false
  }
}

export function resolvePerformanceProfile(config = {}, isSoftwareGl = false, isLowPerformance = false) {
  const hasExplicitGraphics = Boolean(config?.graphics && typeof config.graphics === 'object')
  const graphics = hasExplicitGraphics ? normalizeGraphicsSettings(config.graphics) : null
  const qualityPreset = graphics
    ? graphics.qualityPreset
    : isLowPerformance
      ? 'balanced'
      : 'high'
  const presetSpec = GRAPHICS_QUALITY_PRESETS[qualityPreset] || GRAPHICS_QUALITY_PRESETS.high

  const defaultPixelCap = isSoftwareGl
    ? 1
    : graphics
      ? presetSpec.pixelRatioCap
      : isLowPerformance
        ? 1.5
        : 2
  const maxAllowedCap = isSoftwareGl ? 1 : graphics ? 2 : isLowPerformance ? 1.5 : 2
  const pixelRatioCap =
    typeof config?.pixelRatioCap === 'number' && Number.isFinite(config.pixelRatioCap)
      ? Math.max(1, Math.min(maxAllowedCap, config.pixelRatioCap))
      : defaultPixelCap

  const defaultMaxLights = isSoftwareGl
    ? 0
    : graphics
      ? presetSpec.maxEnemyLights
      : isLowPerformance
        ? 1
        : 2
  const maxEnemyLights =
    typeof config?.enemies?.maxEnemyLights === 'number' &&
    Number.isFinite(config.enemies.maxEnemyLights)
      ? Math.max(0, Math.floor(config.enemies.maxEnemyLights))
      : defaultMaxLights

  const particlesEnabled =
    typeof config?.environment?.particlesEnabled === 'boolean'
      ? config.environment.particlesEnabled
      : graphics
        ? graphics.particlesEnabled
        : !isSoftwareGl

  const particleCount =
    typeof config?.environment?.particleCount === 'number' &&
    Number.isFinite(config.environment.particleCount)
      ? Math.max(0, Math.floor(config.environment.particleCount))
      : !particlesEnabled
        ? 0
        : graphics
          ? presetSpec.particleCount
          : isSoftwareGl
            ? 0
            : isLowPerformance
              ? 45
              : DEFAULT_ENVIRONMENT_CONFIG.particleCount

  const antialias =
    typeof config?.antialias === 'boolean'
      ? config.antialias
      : graphics
        ? isSoftwareGl
          ? false
          : graphics.antialias
        : !isSoftwareGl && !isLowPerformance

  return {
    isSoftwareGl: Boolean(isSoftwareGl),
    isLowPerformance: Boolean(isLowPerformance),
    qualityPreset,
    pixelRatioCap,
    maxEnemyLights,
    particlesEnabled,
    particleCount,
    antialias,
  }
}

/**
 * Computes an adaptive timeout delay (ms) for timed/software WebGL loops based
 * on the measured frame cost rather than synchronous gl.fenceSync busy-polling.
 */
export function computeAdaptiveFrameDelayMs(renderDurationMs = 0, isPaused = false) {
  if (isPaused) {
    return 200
  }
  const safeDuration =
    typeof renderDurationMs === 'number' && Number.isFinite(renderDurationMs) && renderDurationMs > 0
      ? renderDurationMs
      : 0
  return Math.round(Math.min(180, Math.max(32, safeDuration * 1.5 + 16)))
}

function disposeMaterial(material) {
  if (!material || isSharedResource(material)) return
  if (Array.isArray(material)) {
    for (let i = 0; i < material.length; i += 1) {
      disposeMaterial(material[i])
    }
    return
  }

  const textureKeys = [
    'map',
    'alphaMap',
    'aoMap',
    'bumpMap',
    'emissiveMap',
    'envMap',
    'lightMap',
    'metalnessMap',
    'normalMap',
    'roughnessMap',
  ]
  for (let i = 0; i < textureKeys.length; i += 1) {
    const tex = material[textureKeys[i]]
    if (tex && !isSharedResource(tex) && typeof tex.dispose === 'function') {
      tex.dispose()
    }
  }

  if (typeof material.dispose === 'function') {
    material.dispose()
  }
}

/**
 * Core imperative Three.js scene engine for Maze Escape.
 * Owns Scene, PerspectiveCamera, WebGLRenderer, animation loop, responsive
 * resize handling, maze geometry replacement, and idempotent resource disposal.
 */
export class MazeSceneEngine {
  constructor(canvasHost, config = {}) {
    if (!canvasHost || typeof canvasHost.appendChild !== 'function') {
      throw new Error('MazeSceneEngine requires a valid DOM canvasHost element.')
    }

    this.canvasHost = canvasHost
    this.config = { ...DEFAULT_CONFIG, ...(config || {}) }
    const initialSandbox = this.config?.sandbox
    this.isSandboxMode = Boolean(
      initialSandbox?.isSandbox || initialSandbox?.enabled
    )
    this.gameMode = this.isSandboxMode ? 'sandbox' : 'standard'
    this.sandboxConfig = initialSandbox?.config || null
    this.sandboxSummary = initialSandbox?.summary || null
    this.isSoftwareGl =
      typeof this.config.isSoftwareGl === 'boolean'
        ? this.config.isSoftwareGl
        : detectSoftwareWebGL()
    this.isLowPerformance =
      typeof this.config.lowPerformance === 'boolean'
        ? this.config.lowPerformance
        : detectLowPerformanceDevice()
    this.graphicsConfig = normalizeGraphicsSettings(
      this.config.graphics || DEFAULT_GRAPHICS_SETTINGS
    )
    this.performanceProfile = resolvePerformanceProfile(
      this.config,
      this.isSoftwareGl,
      this.isLowPerformance
    )
    if (!this.config.graphics) {
      this.graphicsConfig.qualityPreset = this.performanceProfile.qualityPreset
      this.graphicsConfig.particlesEnabled = Boolean(this.performanceProfile.particlesEnabled)
    }
    this.graphicsConfig.antialias = Boolean(this.performanceProfile.antialias)
    acquireSharedPools(this)

    this.isRunning = false
    this.isPaused = false
    this.isDisposed = false
    this._frameId = null
    this._timeoutId = null
    this._lastTimestamp = 0
    this._elapsedSec = 0
    this._isSprintingThisTick = false
    this._currentMaze = null
    this._mazeGroup = null
    this._startElevatorGroup = null
    this._exitGateGroup = null
    this._ceilingLightsGroup = null
    this._environmentalProps = []
    this._hazardDecoys = []
    this._cachedAmbientAnchors = null
    this._activeHorrorEventType = null
    this.isExitLocked = false
    this._playerGroup = null
    this._playerPresentationModeApplied = null
    this._fpEmbodiedHeadVisible = false
    this._fpHeadNeckMeshes = []
    this._fpHeadNeckMeshGroupRef = null
    this._fpEmbodiedAwaitingSettle = false
    this._fpBodyFollowSteppedThisFrame = false
    this._fpBodyFollow = {
      catchingUp: false,
      yawDelta: 0,
      pitch: 0,
    }
    this._cameraVisibilityHandoff = {
      active: false,
      fromMode: null,
      toMode: null,
      postTransitionElapsed: 0,
    }
    this._cameraEyeWorldScratch = new THREE.Vector3()
    this._fpHeadCenterWorldScratch = new THREE.Vector3()
    this._fpCamForwardScratch = new THREE.Vector3()
    this._fpClearanceHeadScratch = new THREE.Vector3()
    this._fpClearanceCollarScratch = new THREE.Vector3()
    this._fpClearanceCollarRearScratch = new THREE.Vector3()
    this._fpClearanceChestScratch = new THREE.Vector3()
    this._fpClearanceShoulderLScratch = new THREE.Vector3()
    this._fpClearanceShoulderRScratch = new THREE.Vector3()
    this._fpClearanceProbes = [
      this._fpClearanceHeadScratch,
      this._fpClearanceCollarScratch,
      this._fpClearanceCollarRearScratch,
      this._fpClearanceChestScratch,
      this._fpClearanceShoulderLScratch,
      this._fpClearanceShoulderRScratch,
    ]
    this._fpHazardClearance = {
      active: false,
      eyeOffsetY: 0,
      rearCompZ: 0,
    }
    this._environment = null
    this._devBrightnessOverride = false
    this._savedLightingState = null
    this._playerWorldPos = { x: 0, y: 0, z: 0 }
    this._dynamicShadowCasters = []
    this._dynamicShadowCasterPool = []
    this._flashlightShadowCache = {
      hasRendered: false,
      dirty: true,
      wasVisible: false,
      castShadow: false,
      mapSize: 0,
      hadShadowMap: false,
      lastLightX: NaN,
      lastLightY: NaN,
      lastLightZ: NaN,
      lastTargetX: NaN,
      lastTargetY: NaN,
      lastTargetZ: NaN,
      lastFov: 0,
      lastFar: 0,
      lastFocus: 0,
      lastCasterCount: -1,
      lastCasterHash: 0,
    }
    this._lastGridCell = null
    this._tmpForward = { x: 0, z: -1 }
    this._tmpRight = { x: 1, z: 0 }
    this._inputSource = null
    this._movementOptions = {}
    this._propCollisionIndex = null
    this.movementConfig = {
      ...DEFAULT_MOVEMENT_CONFIG,
      ...(this.config.movement || {}),
    }
    this._moveCollisionOptions = {
      radius: this.movementConfig.radius,
      propColliders: null,
      allowStepOver: true,
      maxStepHeight: DEFAULT_MAX_STEP_HEIGHT,
    }
    this._playerGrounded = true
    this._playerVerticalVelocity = 0
    this._isTraversingPipe = false
    this._activeTraversalColliderId = null
    this._verticalGroundedThisFrame = false
    this._traversalSampleOut = {
      height: 0,
      onObstacle: false,
      onCrest: false,
      colliderId: null,
      stepHeight: 0,
      localZ: 0,
    }
    this._motionSample = {
      moved: false,
      isSprinting: false,
      actualSpeed: 0,
      walkSpeed: this.movementConfig.walkSpeed,
      sprintSpeed: this.movementConfig.sprintSpeed,
      rubble: null,
      furniture: null,
      pipes: null,
      steamRepair: null,
      electricalNeutralize: null,
      floorGrate: null,
      wallCollapse: null,
      waterTank: null,
      suspendedMachinery: null,
      ventilationDuct: null,
      metalCupboard: null,
      elevatedPlatform: null,
      pipeCrawlspace: null,
      machinery: null,
      wallAlcove: null,
      heavyCurtains: null,
      floorHatch: null,
      storageShelves: null,
      isFirstPerson: false,
      isFirstPersonEmbodied: false,
      isFirstPersonConnectedBody: false,
      isHidingTransition: false,
      isHidingConcealed: false,
      isFirstPersonSettling: false,
      isHazardActive: false,
      fpLookYawDelta: 0,
      fpLookPitch: 0,
      weapon: null,
    }
    this._weaponMotionPayload = {
      active: false,
      suppressThirdPersonPose: false,
      weaponState: WEAPON_STATES.EMPTY_HANDS,
      drawFactor: 0,
      aimWeight: 0,
      recoilWeight: 0,
      aimPitch: 0,
      aimYawOffset: 0,
      chamberLoaded: true,
      isReloading: false,
      reloadProgress: 0,
      reducedMotion: false,
    }
    this._fpWeaponPosePayload = {
      weaponState: WEAPON_STATES.EMPTY_HANDS,
      transitionProgress: 0,
      aimWeight: 0,
      recoilWeight: 0,
      chamberLoaded: true,
      isReloading: false,
      reloadProgress: 0,
      actualSpeed: 0,
      isSprinting: false,
      stridePhase: 0,
      cameraYaw: 0,
      cameraPitch: 0,
      reducedMotion: false,
    }
    this._fpWorldArmMeshes = []
    this._fpWorldArmMeshGroupRef = null
    this._fpWorldArmsHidden = false
    this._playerFrameVelocity = { x: 0, z: 0 }
    this._playerAnimator = new PlayerAnimator(null, this.config.animation)
    this.rubbleController = new CeilingRubbleController(this)
    this.furnitureController = new RottenFurnitureController(this)
    this.environmentalFurnitureController = new EnvironmentalFurnitureController(this)
    this.pipesController = new FallingPipesController(this)
    this.steamRepairController = new SteamRepairController(this)
    this.electricalWiringController = new ElectricalWiringController(this)
    this.floorGrateController = new FloorGrateController(this)
    this.wallCollapseController = new WallCollapseController(this)
    this.waterTankController = new FallingWaterTankController(this)
    this.suspendedMachineryController = new FallingSuspendedMachineryController(this)
    this.ventilationDuctController = new FallingVentilationDuctController(this)
    this.metalCupboardController = new MetalCupboardHidingController(this)
    this.elevatedPlatformController = new ElevatedPlatformHidingController(this)
    this.pipeCrawlspaceController = new PipeCrawlspaceHidingController(this)
    this.machineryController = new MachineryHidingController(this)
    this.wallAlcoveController = new WallAlcoveHidingController(this)
    this.heavyCurtainsController = new HeavyCurtainsHidingController(this)
    this.floorHatchController = new FloorHatchHidingController(this)
    this.storageShelvesController = new StorageShelvesHidingController(this)
    this._elevatorExitSequence = new ElevatorExitSequence(this.config.spawnSequence)
    this._elevatorExtractionSequence = new ElevatorExtractionSequence(
      this.config.extractionSequence
    )
    this._steppingSpawnSequence = false
    this._steppingInFrame = false
    this._steppingExtractionSequence = false
    this._hasCompletedExtractionThisRun = false
    this._pendingExtractionCellChange = null
    this._lastNotifiedSpawnActive = false
    this._lastNotifiedSpawnStage = SPAWN_SEQUENCE_STAGES.IDLE
    this._lastNotifiedExtractionActive = false
    this._startDescentCueFired = false
    this._startImpactCueFired = false
    this._extractionDoorsCloseCueFired = false
    this._extractionLockPauseCueFired = false
    this._extractionDepartCueFired = false
    this._levelTransitionActive = false
    this._levelTransitionPhase = 'idle'
    this._levelTransitionMeta = { fromLevel: 1, toLevel: 2 }
    this._arrivalActive = false
    this._arrivalPhase = 'idle'
    this._arrivalEntryPath = null
    this._arrivalLookLocked = false
    this._arrivalDoorProgress = 0
    this._arrivalCameraPoseScratch = {
      active: false,
      backOffset: 0,
      eyeOffsetY: 0,
      pitchOffset: 0,
      followDistanceCap: null,
      shoulderWeight: 1,
      handoffProgress: 1,
    }
    this._onSpawnSequenceChange =
      typeof this.config.onSpawnSequenceChange === 'function'
        ? this.config.onSpawnSequenceChange
        : null
    this._onExtractionSequenceChange =
      typeof this.config.onExtractionSequenceChange === 'function'
        ? this.config.onExtractionSequenceChange
        : null
    this._onExtractionComplete =
      typeof this.config.onExtractionComplete === 'function'
        ? this.config.onExtractionComplete
        : null
    this._onHidingDenied =
      typeof this.config.onHidingDenied === 'function'
        ? this.config.onHidingDenied
        : null
    this._lastHidingDenialNoticeTime = 0
    this._onFrame =
      typeof this.config.onFrame === 'function' ? this.config.onFrame : null
    this._framePayload = {
      delta: 0,
      elapsed: 0,
      scene: null,
      camera: null,
      cameraRig: null,
      renderer: null,
      health: 0,
      maxHealth: 0,
      stamina: 0,
      maxStamina: 0,
      isExhausted: false,
      flashlightActive: false,
      battery: 0,
      maxBattery: 0,
      isImmune: false,
      isSpawnSequenceActive: false,
      isExtractionSequenceActive: false,
      isLevelTransitionActive: false,
      damageFeedbackAlpha: 0,
      isGameOver: false,
      playerGridCell: null,
      playerWorldPos: null,
      yaw: 0,
    }

    // Player Health, Damage Immunity & Combat State
    this.maxHealth = Math.max(1, Number(this.config.maxHealth) || 100)
    this.health = Math.max(
      0,
      Math.min(
        this.maxHealth,
        Number.isFinite(this.config.initialHealth)
          ? this.config.initialHealth
          : this.maxHealth
      )
    )
    this.damageImmunityDuration = Number.isFinite(this.config.damageImmunityDuration)
      ? this.config.damageImmunityDuration
      : 1.2
    this.damageImmunityTimer = 0
    this._hazardSlowdownMultiplier = 1.0
    this._hazardSlowdownTimer = 0
    this.isGameOver = false
    this._deathVocalPlayed = false
    this.hasWon = false
    this._audioUpdateContext = {
      camera: null,
      playerWorldPos: null,
      playerMotion: null,
      isGameOver: false,
      hasWon: false,
      stamina: 100,
      maxStamina: 100,
      isExhausted: false,
      isSpawnSequenceActive: false,
      isExtractionSequenceActive: false,
      ceilingLightsGroup: null,
      activeHorrorEventType: null,
      reducedMotion: false,
      highContrast: false,
      enemies: null,
      hazards: null,
      attackHits: null,
    }
    this.damageFeedbackTimer = 0
    this.cameraShakeIntensity = 0
    this._onPlayerDamage =
      typeof this.config.onPlayerDamage === 'function'
        ? this.config.onPlayerDamage
        : null
    this._onCollectItem =
      typeof this.config.onCollectItem === 'function'
        ? this.config.onCollectItem
        : null
    this._onCollectKeycard =
      typeof this.config.onCollectKeycard === 'function'
        ? this.config.onCollectKeycard
        : null
    this._collectedAttractedIds = new Set()
    this._activeRejectedContactIds = new Set()
    this._frameRejectedContactIds = new Set()
    this._pickupPrevWorldPos = { x: 0, y: 0, z: 0 }
    this._hasPickupPrevWorldPos = false
    this._onGameOver =
      typeof this.config.onGameOver === 'function' ? this.config.onGameOver : null

    // Flare Gun & authoritative equipment/weapon state machine
    this.maxFlareAmmo = resolveFlareAmmoCap(this.config.maxFlareAmmo ?? MAX_FLARE_AMMO)
    this.flareAmmo = normalizeFlareAmmo(
      this.config.initialFlareAmmo,
      this.maxFlareAmmo,
      STARTING_FLARE_AMMO
    )
    this._weaponSlot = WEAPON_SLOTS.EMPTY_HANDS
    this._weaponState = WEAPON_STATES.EMPTY_HANDS
    this._weaponChamberLoaded =
      typeof this.config.initialChamberLoaded === 'boolean'
        ? this.config.initialChamberLoaded && this.flareAmmo > 0
        : this.flareAmmo > 0
    this._weaponAimHeld = false
    this._weaponAimWeight = 0
    this._weaponRecoilWeight = 0
    this._weaponTransitionElapsed = 0
    this._weaponTransitionDuration = 0
    this._weaponReloadElapsed = 0
    this._weaponReloadDuration = FLARE_RELOAD_DURATION_SEC
    this._weaponReloadSeq = 0
    this._weaponReloadCommitted = false
    this._weaponReloadAudioMask = 0
    this._weaponBlockedByGameplay = false
    this._onWeaponStateChange =
      typeof this.config.onWeaponStateChange === 'function'
        ? this.config.onWeaponStateChange
        : null
    this._weaponStateSnapshot = {
      equippedSlot: this._weaponSlot,
      weaponState: this._weaponState,
      state: this._weaponState,
      chamberLoaded: this._weaponChamberLoaded,
      flareAmmo: this.flareAmmo,
      maxFlareAmmo: this.maxFlareAmmo,
      reserveAmmo: computeFlareReserveAmmo(this.flareAmmo, this._weaponChamberLoaded),
      aimHeld: false,
      aimWeight: 0,
      isAiming: false,
      isDrawing: false,
      isHolstering: false,
      isReloading: false,
      isBlocked: false,
      transitionProgress: 0,
      reloadProgress: 0,
      reloadRemainingSec: 0,
      canFire: false,
      canReload: false,
    }
    this._flareCooldownTimer = 0
    this._flareShotSeq = 0
    this._flareProjectileSeq = 0
    this._incapacitationEventSeq = 0
    this._mazeGenerationToken = 0
    this._lastIncapacitatedSyncKey = ''
    this._pendingRestoredIncapacitatedEnemies = null
    this._flareProjectiles = []
    this._flareImpacts = []
    this._flareLightPool = []
    this._flareProjectilePool = []
    this._flareImpactPool = []
    this._flareSharedGeometries = null
    this._flareSharedMaterials = null
    this._onFlareStateChange =
      typeof this.config.onFlareStateChange === 'function'
        ? this.config.onFlareStateChange
        : null
    this._flareEyePosScratch = new THREE.Vector3()
    this._flareCamDirScratch = new THREE.Vector3()
    this._flareRightScratch = new THREE.Vector3()
    this._flareUpScratch = new THREE.Vector3()
    this._flareAimTargetScratch = new THREE.Vector3()
    this._flareMuzzleScratch = new THREE.Vector3()
    this._flareVelScratch = new THREE.Vector3()
    this._flareWorldUp = new THREE.Vector3(0, 1, 0)
    this._flareStepPrevPosScratch = { x: 0, y: 0, z: 0 }
    this._flareStepNextPosScratch = { x: 0, y: 0, z: 0 }
    this._flareCamRayStartScratch = { x: 0, y: 0, z: 0 }
    this._flareCamRayEndScratch = { x: 0, y: 0, z: 0 }
    this._flareMuzzleStartScratch = { x: 0, y: 0, z: 0 }
    this._flareMuzzleEndScratch = { x: 0, y: 0, z: 0 }

    // Interaction & Sound State (real-time loop updates kept outside React state)
    this._soundEvent = null
    this._soundTimer = 0
    this._nextSoundEventId = 0
    this._stealthSnapshot = {
      canInteract: false,
      nearbyInteractableKind: null,
      nearbyInteractableId: null,
      nearbyInteractableType: null,
      nearbyInteractableLabel: null,
      nearbyInteractableShortLabel: null,
      isHiding: false,
      hidingSpotId: null,
      hidingSpotType: null,
      hidingSpotLabel: null,
      hidingExposure: 0,
      hidingTimeRemainingSec: 0,
      hidingWarning: false,
      hidingFlashlightLeak: false,
      hidingCompromised: false,
      rubbleState: 'idle',
      rubbleCanPickup: false,
      rubbleCanPlace: false,
      rubblePlacementValid: false,
      rubbleTargetedPieceId: null,
      rubbleCarriedPieceId: null,
      rubbleFeedback: null,
      furnitureState: 'idle',
      furnitureCanGrip: false,
      furnitureIsHandling: false,
      furnitureGripAttached: false,
      furnitureTargetedHazardId: null,
      furnitureActiveHazardId: null,
      furnitureFeedback: null,
      steamRepairState: 'idle',
      steamRepairActive: false,
      steamRepairProgress: 0,
      electricalWiringState: 'idle',
      electricalWiringActive: false,
      electricalWiringProgress: 0,
      floorGrateState: 'idle',
      floorGrateActive: false,
      floorGrateProgress: 0,
      wallCollapseState: 'idle',
      wallCollapseActive: false,
      wallCollapseProgress: 0,
      waterTankState: 'idle',
      waterTankActive: false,
      waterTankProgress: 0,
      suspendedMachineryState: 'idle',
      suspendedMachineryActive: false,
      suspendedMachineryProgress: 0,
      ventilationDuctState: 'idle',
      ventilationDuctActive: false,
      ventilationDuctProgress: 0,
    }
    this._wasFurnitureActiveForEye = false
    this._wasFloorGrateActiveForEye = false
    this._wasWallCollapseActiveForEye = false
    this._wasWaterTankActiveForEye = false
    this._wasSuspendedMachineryActiveForEye = false
    this._wasVentilationDuctActiveForEye = false
    this._onStealthChange =
      typeof this.config.onStealthChange === 'function'
        ? this.config.onStealthChange
        : null
    this._onFlashlightChange =
      typeof this.config.onFlashlightChange === 'function'
        ? this.config.onFlashlightChange
        : null
    this._onCameraDistanceChange =
      typeof this.config.onCameraDistanceChange === 'function'
        ? this.config.onCameraDistanceChange
        : null

    this.scene = null
    this.camera = null
    this.cameraRig = null
    this.renderer = null
    this.spotlight = null
    this.spotlightTarget = null
    this.flashlightRig = null
    this.collectibleManager = null
    this.enemyManager = null
    this.hazardManager = null
    this.hidingSpotManager = null
    this.audioEngine = null
    this.horrorDirector = null
    this._envMapTarget = null
    this._envMapTexture = null
    this._activeEffects = null
    this._handledEchoPulseIds = new Set()
    this._spiritLanternApplied = false
    this._spiritLanternBlend = 0
    this._spiritLanternLight = null
    this._cullableChunkNodes = []
    this._culledRestoreList = []
    this._lastRenderCullingStats = {
      active: false,
      cullDistance: 0,
      totalChunks: 0,
      culledChunks: 0,
      totalEntities: 0,
      culledEntities: 0,
      totalCulled: 0,
    }
    this._lastStepMetrics = {
      lastStepMs: 0,
      avgStepMs: 0,
      maxStepMs: 0,
      frameCount: 0,
    }

    try {
      const hostRect =
        typeof canvasHost.getBoundingClientRect === 'function'
          ? canvasHost.getBoundingClientRect()
          : null
      const initialWidth = Math.max(
        1,
        Math.round(canvasHost.clientWidth || hostRect?.width || 1)
      )
      const initialHeight = Math.max(
        1,
        Math.round(canvasHost.clientHeight || hostRect?.height || 1)
      )
      this._lastViewportMetrics = null

    this.scene = new THREE.Scene()
    this.collectibleManager = new CollectibleManager(this.scene)
    this.enemyManager = new EnemyManager(this.scene, {
      autoSpawn: true,
      maxEnemyLights: this.performanceProfile.maxEnemyLights,
      particlesEnabled: this.performanceProfile.particlesEnabled,
      reducedMotion: Boolean(this.config.horrorDirector?.reducedMotion),
      ...(this.config.enemies || {}),
    })
    this.hazardManager = new HazardManager(this.scene)
    this.hidingSpotManager = new HidingSpotManager(this.scene)
    this.hidingSpotManager.setEntryValidator((spot, options) =>
      this._tryHandleHidingDenial(spot, {
        revenantOnly: Boolean(options?.revenantOnly),
        midEntry: Boolean(
          options?.midEntry ||
            (!options?.revenantOnly && this.isPlayerTransitioningHidingController())
        ),
        allowArchetypes: options?.allowArchetypes ?? null,
      })
    )
    this.hidingSpotManager.setEntryBlocker(() =>
      this.isHazardBlockingHidingEntry()
        ? { reason: 'hazard_interaction_active' }
        : null
    )
    this.audioEngine = new HorrorAudioEngine(this.config.audio)

    const initialFovRaw = Number(this.config.fov ?? this.config.camera?.fov ?? DEFAULT_CONFIG.fov)
    const initialFov = Number.isFinite(initialFovRaw)
      ? Math.max(MIN_CAMERA_FOV, Math.min(MAX_CAMERA_FOV, initialFovRaw))
      : DEFAULT_CONFIG.fov
    this.config.fov = initialFov
    this.cameraShakeEnabled =
      typeof this.config.cameraShake === 'boolean'
        ? this.config.cameraShake
        : typeof this.config.camera?.cameraShake === 'boolean'
          ? this.config.camera.cameraShake
          : true

    const initialAspect = initialWidth / initialHeight
    const initialEffectiveFov = resolveAspectAwareVerticalFov(
      initialFov,
      initialAspect
    )

    this.camera = new THREE.PerspectiveCamera(
      initialEffectiveFov,
      initialAspect,
      this.config.near,
      this.config.far
    )
    this.camera.rotation.order = 'YXZ'

    const initialCameraConfig = {
      ...(this.config.camera || {}),
      ...(typeof this.config.cameraMode === 'string'
        ? { mode: this.config.cameraMode }
        : {}),
      ...(typeof this.config.thirdPersonCameraMode === 'string'
        ? { thirdPersonCameraMode: this.config.thirdPersonCameraMode }
        : {}),
      ...(typeof this.config.thirdPersonMode === 'string'
        ? { thirdPersonMode: this.config.thirdPersonMode }
        : {}),
      ...(typeof this.config.cameraDistancePreset === 'string'
        ? { cameraDistancePreset: this.config.cameraDistancePreset }
        : {}),
    }
    this.cameraRig = new CameraRig(this.camera, initialCameraConfig)
    this.cameraRig.snap()

    // Sprint Stamina System
    this.maxStamina = 100
    this.stamina = 100
    this.staminaDrainRate = 32
    this.staminaRegenRate = 42
    this.recoveryDelay = 0.7
    this.recoveryDelayTimer = 0
    this.isExhausted = false

    // Player Flashlight System
    this.flashlightActive = false
    this.maxBattery = 100
    this.battery = 100
    this.batteryDrainRate = 4.0
    this.batteryRechargeRate = 12.0
    this.spotlight = new THREE.SpotLight(0xfff9e6, 0, 48, Math.PI * 0.31, 0.62, 1.35)
    this.spotlight.visible = true
    this.spotlight.intensity = 0
    this.spotlightTarget = new THREE.Object3D()
    this.spotlight.target = this.spotlightTarget
    this.flashlightRig = new THREE.Group()
    this.flashlightRig.name = 'player-flashlight-rig'
    this.flashlightRig.rotation.order = 'YXZ'
    this.scene.add(this.flashlightRig)
    if (!this.camera.parent) {
      this.scene.add(this.camera)
    }
    this._fpWeaponRig = new FirstPersonWeaponRig({
      qualityPreset: this.graphicsConfig.qualityPreset,
    })
    this.camera.add(this._fpWeaponRig.root)
    this._syncFlashlightRig()

    this._spiritLanternLight = new THREE.PointLight(0xfde68a, 0, 42, 1.3)
    this._spiritLanternLight.name = 'spirit-lantern-light'
    this._spiritLanternLight.visible = true
    this._spiritLanternLight.castShadow = false
    this.scene.add(this._spiritLanternLight)

    this._initFlarePools()

    const initialEnvConfig = {
      fogEnabled: this.graphicsConfig.volumetricFog,
      particlesEnabled: this.performanceProfile.particlesEnabled,
      particleCount: this.performanceProfile.particleCount,
      qualityPreset: this.performanceProfile.qualityPreset,
      ...(this.config.environment || {}),
      ...(typeof config?.backgroundColor === 'number'
        ? { backgroundColor: config.backgroundColor }
        : {}),
    }
    this.setEnvironment(initialEnvConfig)

    this._onHorrorEvent =
      typeof this.config.onHorrorEvent === 'function'
        ? this.config.onHorrorEvent
        : null
    this.horrorDirector = new HorrorDirector({
      engine: this,
      scene: this.scene,
      audioEngine: this.audioEngine,
      environment: this._environment,
      ...(this.config.horrorDirector || {}),
      onEvent: (evt) => {
        this._activeHorrorEventType = evt?.type || null
        this._onHorrorEvent?.(evt)
        this.config.horrorDirector?.onEvent?.(evt)
      },
      onEventEnd: (evt) => {
        if (!evt?.type || evt.type === this._activeHorrorEventType) {
          this._activeHorrorEventType = null
        }
        this.config.horrorDirector?.onEventEnd?.(evt)
      },
      onEventCancel: (evt) => {
        if (!evt?.type || evt.type === this._activeHorrorEventType) {
          this._activeHorrorEventType = null
        }
        this.config.horrorDirector?.onEventCancel?.(evt)
      },
    })

      this._envMapTarget = null
      this._envMapTexture = null
      this._activeAntialias = Boolean(this.performanceProfile.antialias)
      this._rendererCapabilities = {
        pixelRatioSupported: !this.isSoftwareGl,
        antialiasSupported: !this.isSoftwareGl,
        antialiasActive: this._activeAntialias,
      }
      this.renderer = this._createRendererInstance(this._activeAntialias)

      this.resize(initialWidth, initialHeight)

      if (
        this.renderer.domElement &&
        this.renderer.domElement.parentNode !== this.canvasHost
      ) {
        this.canvasHost.appendChild(this.renderer.domElement)
      }
    } catch (error) {
      this.dispose()
      throw error
    }
  }

  _syncEnvironmentMap(renderer) {
    if (!this.scene) return
    if (this._envMapTarget || this._envMapTexture) {
      if (this.scene.environment === this._envMapTexture) {
        this.scene.environment = null
      }
      this._envMapTarget?.dispose?.()
      this._envMapTexture?.dispose?.()
      this._envMapTarget = null
      this._envMapTexture = null
    }
    if (!renderer?.isWebGLRenderer) return
    try {
      const pmremGenerator = new THREE.PMREMGenerator(renderer)
      const roomEnv = new RoomEnvironment()
      const target = pmremGenerator.fromScene(roomEnv, 0.04)
      this._envMapTarget = target
      this._envMapTexture = target.texture
      this.scene.environment = this._envMapTexture
      this.scene.environmentIntensity = 0.13
      roomEnv.dispose?.()
      pmremGenerator.dispose()
    } catch {
      // Ignore environment map errors on restricted/headless WebGL contexts
    }
  }

  _isFlashlightLit() {
    return Boolean(
      this.flashlightActive &&
        this.battery > 0 &&
        !this.isGameOver &&
        !this.hasWon &&
        this.spotlight &&
        this.spotlight.intensity > 0
    )
  }

  invalidateFlashlightShadow(options = {}) {
    if (!this._flashlightShadowCache) return
    this._flashlightShadowCache.dirty = true
    if (options?.resetFirstRender) {
      this._flashlightShadowCache.hasRendered = false
    }
    if (this.spotlight?.shadow) {
      if (
        this.spotlight.castShadow &&
        (this._isFlashlightLit() || Boolean(options?.forceNeedsUpdate))
      ) {
        this.spotlight.shadow.needsUpdate = true
      } else {
        this.spotlight.shadow.needsUpdate = false
      }
    }
  }

  _updateFlashlightShadowCache() {
    const cache = this._flashlightShadowCache
    const spot = this.spotlight
    const target = this.spotlightTarget
    if (!cache || !spot || !spot.shadow) return false

    if (!spot.visible) {
      spot.visible = true
    }

    const shadow = spot.shadow
    const shadowMapEnabled = this.renderer?.shadowMap
      ? Boolean(this.renderer.shadowMap.enabled)
      : true
    const isFlashlightLit = this._isFlashlightLit()
    const isShadowActive = Boolean(
      spot.visible && spot.castShadow && shadowMapEnabled && isFlashlightLit
    )

    if (!isShadowActive) {
      shadow.needsUpdate = false
      cache.wasVisible = false
      return false
    }

    if (shadow.map) {
      cache.hadShadowMap = true
    }

    spot.updateMatrixWorld?.(true)
    target?.updateMatrixWorld?.(true)

    const lm = spot.matrixWorld.elements
    const lx = lm[12]
    const ly = lm[13]
    const lz = lm[14]

    let tx = lx
    let ty = ly
    let tz = lz - 12
    if (target) {
      const tm = target.matrixWorld.elements
      tx = tm[12]
      ty = tm[13]
      tz = tm[14]
    }

    let dx = tx - lx
    let dy = ty - ly
    let dz = tz - lz
    const dirLen = Math.hypot(dx, dy, dz)
    if (dirLen > 1e-6) {
      dx /= dirLen
      dy /= dirLen
      dz /= dirLen
    } else {
      dx = 0
      dy = 0
      dz = -1
    }

    // Evaluate dynamic shadow casters within or near the spotlight shadow frustum
    const casters = this._collectDynamicShadowCasters()
    const shadowCam = shadow.camera
    const maxRange = (shadowCam?.far || 28) + 2.5
    const maxRangeSq = maxRange * maxRange
    let relevantCount = 0
    let sigHash = 0

    if (casters && casters.length > 0) {
      for (let i = 0; i < casters.length; i += 1) {
        const c = casters[i]
        if (!c) continue
        const vx = c.x - lx
        const vy = (c.y || 0) + 0.9 - ly
        const vz = c.z - lz
        const distSq = vx * vx + vy * vy + vz * vz
        if (distSq > maxRangeSq) continue
        if (distSq > 5.29) {
          const forwardDot = vx * dx + vy * dy + vz * dz
          if (forwardDot < 0.62 * Math.sqrt(distSq)) continue
        }
        relevantCount += 1
        const qx = Math.round(c.x * 32)
        const qy = Math.round((c.y || 0) * 32)
        const qz = Math.round(c.z * 32)
        const qr = Math.round((c.ry || 0) * 16)
        sigHash =
          (sigHash +
            ((qx * 73856093) ^ (qy * 19349663) ^ (qz * 83492791) ^ (qr * 49979687))) |
          0
      }
    }

    const lightDeltaSq = Number.isFinite(cache.lastLightX)
      ? (lx - cache.lastLightX) * (lx - cache.lastLightX) +
        (ly - cache.lastLightY) * (ly - cache.lastLightY) +
        (lz - cache.lastLightZ) * (lz - cache.lastLightZ)
      : Infinity
    const targetDeltaSq = Number.isFinite(cache.lastTargetX)
      ? (tx - cache.lastTargetX) * (tx - cache.lastTargetX) +
        (ty - cache.lastTargetY) * (ty - cache.lastTargetY) +
        (tz - cache.lastTargetZ) * (tz - cache.lastTargetZ)
      : Infinity

    const poseChanged = lightDeltaSq >= 1e-6 || targetDeltaSq >= 1e-6
    const fov = shadowCam?.fov || 0
    const far = shadowCam?.far || 0
    const focus = shadow.focus || 0
    const cameraChanged =
      fov !== cache.lastFov || far !== cache.lastFar || focus !== cache.lastFocus
    const castersDirty =
      (relevantCount > 0 &&
        (relevantCount !== cache.lastCasterCount || sigHash !== cache.lastCasterHash)) ||
      (relevantCount === 0 && cache.lastCasterCount > 0)
    const mapRecreatedNeeded = cache.hadShadowMap && !shadow.map

    const needsInvalidation =
      cache.dirty ||
      !cache.hasRendered ||
      !cache.wasVisible ||
      mapRecreatedNeeded ||
      poseChanged ||
      cameraChanged ||
      castersDirty

    if (needsInvalidation) {
      shadow.needsUpdate = true
      cache.dirty = false
      cache.hasRendered = true
      cache.lastLightX = lx
      cache.lastLightY = ly
      cache.lastLightZ = lz
      cache.lastTargetX = tx
      cache.lastTargetY = ty
      cache.lastTargetZ = tz
      cache.lastFov = fov
      cache.lastFar = far
      cache.lastFocus = focus
      cache.lastCasterCount = relevantCount
      cache.lastCasterHash = sigHash
    }

    cache.wasVisible = true
    return needsInvalidation
  }

  _syncFlashlightShadowSettings() {
    if (!this.spotlight) return
    const shadowsEnabled =
      !this.isSoftwareGl && this.graphicsConfig?.qualityPreset !== 'performance'
    const wasEnabled = Boolean(this.spotlight.castShadow)
    this.spotlight.castShadow = shadowsEnabled
    if (this.spotlight.shadow) {
      this.spotlight.shadow.autoUpdate = false
      const targetSize = this.graphicsConfig?.qualityPreset === 'high' ? 1024 : 512
      let mapResized = false
      if (this.spotlight.shadow.mapSize) {
        if (
          this.spotlight.shadow.mapSize.width !== targetSize ||
          this.spotlight.shadow.mapSize.height !== targetSize
        ) {
          this.spotlight.shadow.mapSize.set(targetSize, targetSize)
          mapResized = true
          if (this.spotlight.shadow.map) {
            this.spotlight.shadow.map.dispose?.()
            this.spotlight.shadow.map = null
          }
          if (this._flashlightShadowCache) {
            this._flashlightShadowCache.hadShadowMap = false
          }
        }
      }
      this.spotlight.shadow.focus = 0.54
      if (this.spotlight.shadow.camera) {
        this.spotlight.shadow.camera.near = 0.25
        this.spotlight.shadow.camera.far = 28
        this.spotlight.shadow.camera.fov = 60
        this.spotlight.shadow.camera.updateProjectionMatrix?.()
      }
      this.spotlight.shadow.bias = -0.0006
      this.spotlight.shadow.normalBias = 0.025
      this.spotlight.shadow.radius = 1.6

      if (!shadowsEnabled) {
        this.spotlight.shadow.needsUpdate = false
        if (this._flashlightShadowCache) {
          this._flashlightShadowCache.castShadow = false
          this._flashlightShadowCache.mapSize = targetSize
          this._flashlightShadowCache.dirty = true
        }
      } else if (
        !wasEnabled ||
        mapResized ||
        !this._flashlightShadowCache?.hasRendered ||
        this._flashlightShadowCache?.mapSize !== targetSize
      ) {
        this.invalidateFlashlightShadow({ resetFirstRender: true })
        if (this._flashlightShadowCache) {
          this._flashlightShadowCache.castShadow = true
          this._flashlightShadowCache.mapSize = targetSize
        }
      }
    }
  }

  _applyRendererSettings(renderer, requestedAntialias) {
    if (!renderer) return
    renderer.outputColorSpace = THREE.SRGBColorSpace
    renderer.toneMapping = THREE.ACESFilmicToneMapping
    renderer.toneMappingExposure = this.config.toneMappingExposure
    if (renderer.shadowMap) {
      renderer.shadowMap.enabled =
        !this.isSoftwareGl && this.graphicsConfig?.qualityPreset !== 'performance'
      renderer.shadowMap.type = THREE.PCFShadowMap
      renderer.shadowMap.needsUpdate = true
    }
    this._syncFlashlightShadowSettings()
    this._syncEnvironmentMap(renderer)
    syncMazeSurfaceTextureAnisotropy(renderer)

    let resolvedAntialias = Boolean(requestedAntialias)
    try {
      const gl = typeof renderer.getContext === 'function' ? renderer.getContext() : null
      const attrs =
        gl && typeof gl.getContextAttributes === 'function'
          ? gl.getContextAttributes()
          : null
      if (attrs && typeof attrs.antialias === 'boolean') {
        resolvedAntialias = attrs.antialias
        if (requestedAntialias && !attrs.antialias) {
          this._rendererCapabilities.antialiasSupported = false
        } else if (attrs.antialias) {
          this._rendererCapabilities.antialiasSupported = true
        }
      } else if (!this.isSoftwareGl) {
        this._rendererCapabilities.antialiasSupported = true
      }
    } catch {
      // Ignore context attribute inspection errors on restricted/headless contexts
    }

    this._activeAntialias = resolvedAntialias
    this._rendererCapabilities.antialiasActive = resolvedAntialias
  }

  _createRendererInstance(antialias) {
    const rendererOptions = {
      antialias: Boolean(antialias),
      powerPreference: this.config.powerPreference,
    }

    let renderer
    if (typeof this.config.createRenderer === 'function') {
      renderer = this.config.createRenderer(rendererOptions)
    } else {
      try {
        renderer = new THREE.WebGLRenderer(rendererOptions)
      } catch (error) {
        if (rendererOptions.antialias) {
          this._rendererCapabilities.antialiasSupported = false
          renderer = new THREE.WebGLRenderer({
            ...rendererOptions,
            antialias: false,
          })
        } else {
          throw error
        }
      }
    }

    this._applyRendererSettings(renderer, rendererOptions.antialias)
    return renderer
  }

  _recreateRenderer(antialias) {
    if (this.isDisposed || !this.canvasHost) {
      return {
        applied: false,
        supported: Boolean(this._rendererCapabilities?.antialiasSupported),
      }
    }

    const prevRenderer = this.renderer
    const requested = Boolean(antialias)
    const rendererOptions = {
      antialias: requested,
      powerPreference: this.config.powerPreference,
    }

    let nextRenderer
    try {
      nextRenderer =
        typeof this.config.createRenderer === 'function'
          ? this.config.createRenderer(rendererOptions)
          : new THREE.WebGLRenderer(rendererOptions)
    } catch {
      this._rendererCapabilities.antialiasSupported = false
      this._rendererCapabilities.antialiasActive = this._activeAntialias
      return { applied: false, supported: false }
    }

    if (!nextRenderer) {
      this._rendererCapabilities.antialiasSupported = false
      this._rendererCapabilities.antialiasActive = this._activeAntialias
      return { applied: false, supported: false }
    }

    if (nextRenderer !== prevRenderer && prevRenderer) {
      const prevDom = prevRenderer.domElement
      if (prevDom && prevDom.parentNode === this.canvasHost) {
        this.canvasHost.removeChild(prevDom)
      }
      if (typeof prevRenderer.dispose === 'function') {
        prevRenderer.dispose()
      }
    }

    if (this.spotlight?.shadow?.map) {
      this.spotlight.shadow.map.dispose?.()
      this.spotlight.shadow.map = null
    }
    if (this._flashlightShadowCache) {
      this._flashlightShadowCache.hadShadowMap = false
    }

    this.renderer = nextRenderer
    this._lastViewportMetrics = null
    this._applyRendererSettings(nextRenderer, requested)
    this.invalidateFlashlightShadow({ resetFirstRender: true })
    invalidateOverheadShadowCache(this._ceilingLightsGroup || this._mazeGroup)
    this.resize(undefined, undefined, { render: false, force: true })

    if (
      this.renderer.domElement &&
      this.renderer.domElement.parentNode !== this.canvasHost
    ) {
      this.canvasHost.appendChild(this.renderer.domElement)
    }

    if (this._currentMaze) {
      this._prewarmFlashlightResources()
    }

    return {
      applied: true,
      supported: Boolean(this._rendererCapabilities.antialiasSupported),
      antialiasActive: this._activeAntialias,
    }
  }

  getGraphicsConfig() {
    return { ...this.graphicsConfig }
  }

  getRendererCapabilities() {
    return { ...this._rendererCapabilities }
  }

  setHighContrast(enabled) {
    if (this.isDisposed) return false
    const next = Boolean(enabled)
    this.graphicsConfig.highContrast = next
    applyHighContrastToScene({
      mazeGroup: this._mazeGroup,
      collectibleManager: this.collectibleManager,
      hazardManager: this.hazardManager,
      hidingSpotManager: this.hidingSpotManager,
      enemyManager: this.enemyManager,
      enabled: next,
    })
    this._syncCeilingLights()
    if (this.isPaused) {
      this.renderFrame()
    }
    return next
  }

  updateGraphicsConfig(partialConfig = {}) {
    if (this.isDisposed || !this.scene || !partialConfig || typeof partialConfig !== 'object') {
      return this.getGraphicsConfig()
    }

    const prevQualityPreset = this.graphicsConfig?.qualityPreset
    const prevHighContrast = this.graphicsConfig?.highContrast

    const next = normalizeGraphicsSettings({
      ...this.graphicsConfig,
      ...partialConfig,
    })
    const preset =
      GRAPHICS_QUALITY_PRESETS[next.qualityPreset] || GRAPHICS_QUALITY_PRESETS.high

    const nextPixelRatioCap = this.isSoftwareGl ? 1 : preset.pixelRatioCap
    const nextParticleCount = next.particlesEnabled ? preset.particleCount : 0
    const nextMaxEnemyLights = this.isSoftwareGl ? 0 : preset.maxEnemyLights
    const effectiveAntialias = this.isSoftwareGl ? false : next.antialias

    this.graphicsConfig = next
    this.performanceProfile = {
      ...this.performanceProfile,
      qualityPreset: next.qualityPreset,
      pixelRatioCap: nextPixelRatioCap,
      particlesEnabled: next.particlesEnabled,
      particleCount: nextParticleCount,
      maxEnemyLights: nextMaxEnemyLights,
      antialias: effectiveAntialias,
    }

    this.updateEnvironment({
      fogEnabled: next.volumetricFog,
      particlesEnabled: next.particlesEnabled,
      particleCount: nextParticleCount,
      qualityPreset: next.qualityPreset,
    })

    this.enemyManager?.setMaxEnemyLights?.(nextMaxEnemyLights)
    this.enemyManager?.setParticlesEnabled?.(next.particlesEnabled)
    this.environmentalFurnitureController?.setParticlesEnabled?.(next.particlesEnabled)
    this.environmentalFurnitureController?.setQualityPreset?.(next.qualityPreset)
    syncWorldSpaceConcreteQuality(this._mazeGroup, next.qualityPreset)
    syncWorldSpaceConcreteQuality(this._environment?.group, next.qualityPreset)
    syncMazeGroupSurfaceTextures(this._mazeGroup, next.qualityPreset)
    syncEnvironmentalPropsQuality(
      this._mazeGroup?.userData?.environmentalPropsGroup ||
        this._mazeGroup?.getObjectByName?.('maze-environmental-props'),
      next.qualityPreset
    )
    syncStructuralDeteriorationQuality(
      this._mazeGroup?.userData?.structuralDeteriorationGroup ||
        this._mazeGroup?.getObjectByName?.('maze-structural-deterioration'),
      next.qualityPreset
    )
    syncCeilingVentsQuality(
      this._mazeGroup?.userData?.ceilingVentsGroup ||
        this._mazeGroup?.getObjectByName?.('maze-ceiling-vents-group'),
      next.qualityPreset
    )
    syncCeilingElectricalQuality(
      this._mazeGroup?.userData?.ceilingElectricalGroup ||
        this._mazeGroup?.getObjectByName?.('maze-ceiling-electrical-group'),
      next.qualityPreset
    )
    syncCeilingLightsQuality(
      this._ceilingLightsGroup ||
        this._mazeGroup?.userData?.ceilingLightsGroup ||
        this._mazeGroup?.getObjectByName?.('maze-ceiling-lights-group'),
      next.qualityPreset
    )
    syncElevatorShaftsQuality(
      this._elevatorShaftsGroup ||
        this._mazeGroup?.userData?.elevatorShaftsGroup ||
        this._mazeGroup?.getObjectByName?.('maze-elevator-shafts-group'),
      next.qualityPreset
    )
    if (this._elevatorShaftsGroup) {
      const exState = this._elevatorExtractionSequence?.getState?.()
      syncExtractionShaftState(this._elevatorShaftsGroup, {
        isLocked: this.isExitLocked,
        stage: exState?.stage || EXTRACTION_SEQUENCE_STAGES.IDLE,
        departureProgress: exState?.departureProgress || 0,
        reducedMotion: Boolean(this.horrorDirector?.reducedMotion),
      })
    }
    if (this._playerGroup) {
      syncPlayerQuality(this._playerGroup, next.qualityPreset)
    }
    if (this._fpWeaponRig) {
      this._fpWeaponRig.syncQualityPreset(next.qualityPreset)
    }
    if (
      prevQualityPreset !== next.qualityPreset &&
      getActiveSharedPoolOwnerCount() <= 1
    ) {
      pruneUnusedPlayerTexturePools(next.qualityPreset)
    }
    if (this.renderer) {
      syncMazeSurfaceTextureAnisotropy(this.renderer)
    }

    if (effectiveAntialias !== this._activeAntialias) {
      const result = this._recreateRenderer(effectiveAntialias)
      if (!result.applied) {
        this.performanceProfile.antialias = this._activeAntialias
      }
    } else if (this.renderer?.shadowMap) {
      const nextShadowsEnabled = !this.isSoftwareGl && next.qualityPreset !== 'performance'
      const shadowStateChanged = this.renderer.shadowMap.enabled !== nextShadowsEnabled
      this.renderer.shadowMap.enabled = nextShadowsEnabled
      if (shadowStateChanged) {
        this.renderer.shadowMap.needsUpdate = true
      }
    }
    this._syncFlashlightShadowSettings()

    this.resize(undefined, undefined, { render: false })

    this.hidingSpotManager?.syncQuality?.(next.qualityPreset)
    applyHighContrastToScene({
      mazeGroup: this._mazeGroup,
      collectibleManager: this.collectibleManager,
      hazardManager: this.hazardManager,
      hidingSpotManager: this.hidingSpotManager,
      enemyManager: this.enemyManager,
      enabled: next.highContrast,
    })
    if (this._environment) {
      stepEnvironmentAtmosphere(this._environment, this._elapsedSec, {
        reducedMotion: Boolean(this.horrorDirector?.reducedMotion),
        lightScale: this._devBrightnessOverride ? 1 : undefined,
      })
    }
    if (
      prevQualityPreset !== next.qualityPreset ||
      prevHighContrast !== next.highContrast
    ) {
      invalidateOverheadShadowCache(this._ceilingLightsGroup || this._mazeGroup)
    }
    if (this._devBrightnessOverride) {
      if (this._savedLightingState && this.renderer && Number.isFinite(this.config?.toneMappingExposure)) {
        this._savedLightingState.exposure = this.config.toneMappingExposure
      }
      this._applyDevBrightnessState()
    }
    this._syncCeilingLights(this._devBrightnessOverride ? 1 : null)
    this._updateFlashlightShadowCache()

    if (
      this._currentMaze &&
      this.spotlight?.castShadow &&
      this.spotlight?.shadow &&
      !this.spotlight.shadow.map
    ) {
      this._prewarmFlashlightResources()
    } else if (this.isPaused) {
      this.renderFrame()
    }

    return this.getGraphicsConfig()
  }

  _collectDynamicShadowCasters() {
    const out = this._dynamicShadowCasters
    const pool = this._dynamicShadowCasterPool
    if (!out || !pool) return null
    let count = 0
    const pushCaster = (x, y, z, ry = 0) => {
      let entry = pool[count]
      if (!entry) {
        entry = { x: 0, y: 0, z: 0, ry: 0 }
        pool[count] = entry
      }
      entry.x = x
      entry.y = y
      entry.z = z
      entry.ry = ry
      out[count] = entry
      count += 1
    }

    if (
      this._playerGroup?.visible &&
      this._playerPresentationModeApplied === PLAYER_PRESENTATION_MODES.FULL
    ) {
      pushCaster(
        this._playerWorldPos.x,
        this._playerWorldPos.y,
        this._playerWorldPos.z,
        this._playerGroup.rotation?.y || 0
      )
    }

    const enemies = this.enemyManager?.enemies
    if (enemies && enemies.size > 0) {
      for (const enemy of enemies.values()) {
        const mesh = enemy?.mesh
        if (!mesh || !mesh.visible) continue
        pushCaster(mesh.position.x, mesh.position.y, mesh.position.z, mesh.rotation?.y || 0)
      }
    }

    out.length = count
    return out
  }

  _syncCeilingLights(lightScaleOverride = null, options = {}) {
    const lightsTarget = this._ceilingLightsGroup || this._mazeGroup
    const shaftsGroup =
      this._elevatorShaftsGroup || this._mazeGroup?.userData?.elevatorShaftsGroup || null
    if (!lightsTarget && !shaftsGroup) return false
    let lightScale = lightScaleOverride
    if (!Number.isFinite(lightScale)) {
      if (this._devBrightnessOverride) {
        lightScale = 1
      } else {
        const baseAmbient = this._environment?.config?.ambientIntensity || 1
        const currentAmbient = this._environment?.lights?.ambientLight?.intensity ?? baseAmbient
        lightScale = baseAmbient > 1e-4 ? currentAmbient / baseAmbient : 1
      }
    }
    const stepped = lightsTarget
      ? (() => {
          const overheadShadowBudget = resolveOverheadShadowLightBudget({
            qualityPreset: this.graphicsConfig?.qualityPreset,
            isSoftwareGl: this.isSoftwareGl,
          })
          const dynamicShadowCasters =
            overheadShadowBudget > 0 ? this._collectDynamicShadowCasters() : null
          const suppressOutages = Boolean(
            this._devBrightnessOverride ||
              this.isGameOver ||
              this.hasWon ||
              this.isSpawnSequenceActive() ||
              this.isExtractionSequenceActive() ||
              this.isLevelTransitionActive() ||
              this._arrivalActive
          )
          return stepCeilingLights(lightsTarget, this._elapsedSec, {
            playerWorldPos: this._playerWorldPos,
            lightScale,
            reducedMotion: Boolean(this.horrorDirector?.reducedMotion),
            highContrast: Boolean(this.graphicsConfig?.highContrast),
            qualityPreset: this.graphicsConfig?.qualityPreset,
            isSoftwareGl: this.isSoftwareGl,
            dynamicShadowCasters,
            paused: Boolean(this.isPaused),
            suppressOutages,
            advanceOutage: options?.advanceOutage !== false,
          })
        })()
      : false

    if (shaftsGroup) {
      const shaftScale = Number.isFinite(this._ceilingLightsGroup?.userData?.currentLightScale)
        ? this._ceilingLightsGroup.userData.currentLightScale
        : lightScale
      syncElevatorShaftsLighting(shaftsGroup, {
        elapsedSec: this._elapsedSec,
        lightScale: shaftScale,
        reducedMotion: Boolean(this.horrorDirector?.reducedMotion),
        highContrast: Boolean(this.graphicsConfig?.highContrast),
        qualityPreset: this.graphicsConfig?.qualityPreset,
        isSoftwareGl: this.isSoftwareGl,
      })
    }

    return stepped
  }

  getEnvironment() {
    return this._environment
  }

  clearEnvironment() {
    if (this._environment) {
      this._environment.onLightScaleChange = null
      this.horrorDirector?.setEnvironment(null)
      disposeEnvironment(this._environment, this.scene)
      this._environment = null
    }
  }

  /**
   * Builds and applies a fresh environment bundle to the scene without touching
   * maze geometry, renderer, or the active animation loop.
   */
  setEnvironment(envConfig = {}) {
    if (this.isDisposed || !this.scene) {
      return null
    }

    this.clearEnvironment()
    const env = buildEnvironment({
      maze: this._currentMaze,
      config: envConfig,
    })
    env.onLightScaleChange = (scale) => {
      this._syncCeilingLights(scale)
    }
    this._environment = env
    applyEnvironmentToScene(this.scene, env)
    this.horrorDirector?.setEnvironment(env)
    this._syncCeilingLights(1)
    if (this._devBrightnessOverride) {
      this._applyDevBrightnessState()
    }
    return env
  }

  /**
   * Updates environment settings (fog, ambient/directional/localized lighting,
   * background, details) in place without rebuilding maze geometry or renderer.
   */
  updateEnvironment(partialConfig = {}) {
    if (this.isDisposed || !this.scene) {
      return null
    }

    if (!this._environment) {
      return this.setEnvironment(partialConfig)
    }

    const updatedEnv = updateEnvironmentConfig(
      this._environment,
      this.scene,
      partialConfig,
      this._currentMaze
    )
    if (this._devBrightnessOverride && updatedEnv) {
      const nextCfg = updatedEnv.config || DEFAULT_ENVIRONMENT_CONFIG
      this._savedLightingState = {
        ambientIntensity: nextCfg.ambientIntensity,
        ambientColor: nextCfg.ambientColor,
        hemiIntensity: nextCfg.hemiIntensity,
        hemiSkyColor: nextCfg.hemiSkyColor,
        hemiGroundColor: nextCfg.hemiGroundColor,
        directionalIntensity: nextCfg.directionalIntensity,
        directionalColor: nextCfg.directionalColor,
        fillIntensity: nextCfg.fillIntensity ?? 0,
        fillColor: nextCfg.fillColor ?? 0x475569,
        fogDensity: updatedEnv.fog?.isFogExp2
          ? updatedEnv.fog.density
          : (nextCfg.fogDensity ?? null),
        environmentIntensity: Number.isFinite(this._savedLightingState?.environmentIntensity)
          ? this._savedLightingState.environmentIntensity
          : Number.isFinite(this.scene?.environmentIntensity)
            ? this.scene.environmentIntensity
            : 0.13,
        exposure: Number.isFinite(this._savedLightingState?.exposure)
          ? this._savedLightingState.exposure
          : this.renderer && Number.isFinite(this.renderer.toneMappingExposure)
            ? this.renderer.toneMappingExposure
            : this.config.toneMappingExposure,
      }
      this._applyDevBrightnessState()
    }
    return updatedEnv
  }

  getCameraRig() {
    return this.cameraRig
  }

  getEnemyManager() {
    return this.enemyManager
  }

  spawnEnemy(options = {}) {
    const enemy = this.enemyManager ? this.enemyManager.spawnEnemy(options) : null
    if (enemy && this.graphicsConfig?.highContrast) {
      syncEnemyHighContrast(enemy.getMesh?.(), true)
    }
    return enemy
  }

  clearEnemies() {
    this.enemyManager?.clear()
  }

  clearHazards() {
    const wasTraversingPipe = Boolean(this._isTraversingPipe)
    this.hazardManager?.clear()
    if (this._propCollisionIndex) {
      clearDynamicColliders(this._propCollisionIndex, { excludeCategory: 'furniture' })
    }
    if (wasTraversingPipe && this._currentMaze && this._playerWorldPos) {
      const floorY = getElevatorFloorHeightAtWorld(
        this._playerWorldPos.x,
        this._playerWorldPos.z,
        this._currentMaze
      )
      this._resetPlayerVerticalState()
      this._playerWorldPos.y = floorY
      if (this._playerGroup) {
        this._playerGroup.position.y = floorY
      }
      this.cameraRig?.setPlayerPosition?.(
        this._playerWorldPos.x,
        floorY,
        this._playerWorldPos.z
      )
    }
    this._notifyStealthChange(true)
  }

  getHazardManager() {
    return this.hazardManager
  }

  getHidingSpotManager() {
    return this.hidingSpotManager
  }

  clearHidingSpots() {
    this.metalCupboardController?.reset?.()
    this.elevatedPlatformController?.reset?.()
    this.pipeCrawlspaceController?.reset?.()
    this.machineryController?.reset?.()
    this.wallAlcoveController?.reset?.()
    this.heavyCurtainsController?.reset?.()
    this.floorHatchController?.reset?.()
    this.storageShelvesController?.reset?.()
    this.hidingSpotManager?.clear()
    this.cameraRig?.clearHidingState?.()
    this._notifyStealthChange(true)
  }

  _syncHidingSpotColliders() {
    if (this.isDisposed || !this.hidingSpotManager || !this._propCollisionIndex) {
      return { changed: false }
    }
    const res = this.hidingSpotManager.syncCollidersToIndex(this._propCollisionIndex)
    // If a hiding spot collider was re-enabled (e.g. after exit/cancel) while an enemy stepped into
    // the suppressed footprint, slide the enemy cleanly clear so it never gets trapped by the spot OBB.
    if (res?.changed && this.enemyManager && this._currentMaze) {
      const enemies = this.enemyManager.getEnemies?.() || []
      for (let i = 0; i < enemies.length; i += 1) {
        const enemy = enemies[i]
        if (!enemy || enemy.isDisposed || !enemy.worldPos) continue
        const radius = enemy.config?.radius || 0.64
        const col = resolveGridCollision(enemy.worldPos.x, enemy.worldPos.z, this._currentMaze, {
          radius,
          propColliders: this._propCollisionIndex,
          includeEnemyOnly: true,
        })
        if (
          Number.isFinite(col?.x) &&
          Number.isFinite(col?.z) &&
          Math.hypot(col.x - enemy.worldPos.x, col.z - enemy.worldPos.z) > 0.02
        ) {
          enemy.worldPos.x = col.x
          enemy.worldPos.z = col.z
          if (enemy.mesh) {
            enemy.mesh.position.x = col.x
            enemy.mesh.position.z = col.z
          }
          enemy._needsImmediateRepath = true
        }
      }
    }
    return res
  }

  syncHazardColliders(options = {}) {
    return this._syncHazardColliders(options)
  }

  _syncHazardColliders({ allowPushOut = false } = {}) {
    if (this.isDisposed || !this.hazardManager || !this._propCollisionIndex) {
      return { changed: false, anyNewlyEnabled: false, pushed: false }
    }
    const syncRes = this.hazardManager.syncCollidersToIndex(
      this._propCollisionIndex,
      this._currentMaze
    )
    let pushed = false
    if (
      allowPushOut &&
      syncRes.anyNewlyEnabled &&
      this._currentMaze &&
      this._playerWorldPos &&
      !this.isGameOver &&
      !this.hasWon &&
      !this.hidingSpotManager?.isPlayerHiding?.() &&
      !this.metalCupboardController?.isActive?.() &&
      !this.elevatedPlatformController?.isActive?.() &&
      !this.pipeCrawlspaceController?.isActive?.() &&
      !this.machineryController?.isActive?.() &&
      !this.wallAlcoveController?.isActive?.() &&
      !this.heavyCurtainsController?.isActive?.() &&
      !this.floorHatchController?.isActive?.() &&
      !this.storageShelvesController?.isActive?.()
    ) {
      const pushRes = resolveSafePushOut(
        this._playerWorldPos.x,
        this._playerWorldPos.z,
        this._currentMaze,
        {
          radius: this.movementConfig.radius,
          propColliders: this._propCollisionIndex,
          ignoreTraversable: Boolean(this._isTraversingPipe),
        }
      )
      if (pushRes.pushed) {
        pushed = true
        const pushedFloorY = getElevatorFloorHeightAtWorld(
          pushRes.x,
          pushRes.z,
          this._currentMaze
        )
        this._resetPlayerVerticalState()
        this._playerWorldPos.x = pushRes.x
        this._playerWorldPos.y = pushedFloorY
        this._playerWorldPos.z = pushRes.z
        const cell = worldToGrid(pushRes.x, pushRes.z, this._currentMaze)
        if (cell) {
          this._lastGridCell = cell
        }
        if (this._playerGroup) {
          this._playerGroup.position.set(pushRes.x, pushedFloorY, pushRes.z)
        }
        this.cameraRig?.setPlayerPosition?.(
          pushRes.x,
          pushedFloorY,
          pushRes.z
        )
        this._syncFlashlightRig()
      }
    }
    return {
      changed: Boolean(syncRes.changed),
      anyNewlyEnabled: Boolean(syncRes.anyNewlyEnabled),
      pushed,
    }
  }

  getCollectibleManager() {
    return this.collectibleManager
  }

  clearCollectibles() {
    this.collectibleManager?.clear({ disposeBursts: true })
  }

  getPlayerCollisionCapsule() {
    return getPlayerCollisionCapsule(this._playerWorldPos, {
      playerRadius: this.movementConfig?.radius ?? PLAYER_RADIUS,
      playerHeight: PLAYER_CAPSULE_HEIGHT,
    })
  }

  _syncPickupPrevWorldPos(pos = this._playerWorldPos) {
    if (!pos || !Number.isFinite(pos.x) || !Number.isFinite(pos.z)) return
    this._pickupPrevWorldPos.x = pos.x
    this._pickupPrevWorldPos.y = Number.isFinite(pos.y) ? pos.y : 0
    this._pickupPrevWorldPos.z = pos.z
    this._hasPickupPrevWorldPos = true
  }

  _handlePhysicalCollectibleContact(entry, kind = 'item') {
    if (!entry?.id || this.isGameOver || this.hasWon) return
    if (this._collectedAttractedIds.has(entry.id)) return

    if (kind === 'item') {
      const isHealthFull =
        entry.type === 'health_capsule' && this.health >= this.maxHealth
      const isBatteryFull =
        entry.type === 'energy_cell' && this.battery >= this.maxBattery
      const isFlareAmmoFull =
        entry.type === 'flare_ammo' && this.flareAmmo >= this.maxFlareAmmo
      if (isHealthFull || isBatteryFull || isFlareAmmoFull) {
        this._frameRejectedContactIds.add(entry.id)
        if (!this._activeRejectedContactIds.has(entry.id)) {
          this._onCollectItem?.(entry, {
            battery: this.battery,
            maxBattery: this.maxBattery,
          })
        }
        return
      }
    }

    this._collectedAttractedIds.add(entry.id)
    if (kind === 'keycard') {
      if (this._onCollectKeycard) {
        this._onCollectKeycard(entry)
      } else {
        this._onCollectItem?.(entry)
      }
      return
    }
    this._onCollectItem?.(entry, {
      battery: this.battery,
      maxBattery: this.maxBattery,
    })
  }

  _finalizePhysicalPickupRejectionTracking() {
    this._activeRejectedContactIds.clear()
    for (const id of this._frameRejectedContactIds) {
      this._activeRejectedContactIds.add(id)
    }
    this._frameRejectedContactIds.clear()
  }

  _evaluatePhysicalCollectiblePickups() {
    if (
      this.isDisposed ||
      !this.collectibleManager ||
      this.isGameOver ||
      this.hasWon ||
      this.isSpawnSequenceActive() ||
      this.isExtractionSequenceActive() ||
      this.isLevelTransitionActive() ||
      this._arrivalActive
    ) {
      this._syncPickupPrevWorldPos()
      return
    }

    const prevPos = this._hasPickupPrevWorldPos
      ? this._pickupPrevWorldPos
      : this._playerWorldPos
    const contacts = this.collectibleManager.findPhysicalPickups(
      prevPos,
      this._playerWorldPos,
      {
        playerRadius: this.movementConfig?.radius ?? PLAYER_RADIUS,
        playerHeight: PLAYER_CAPSULE_HEIGHT,
      }
    )

    this._frameRejectedContactIds.clear()
    for (let i = 0; i < contacts.items.length; i += 1) {
      this._handlePhysicalCollectibleContact(contacts.items[i].entry, 'item')
    }
    for (let i = 0; i < contacts.keycards.length; i += 1) {
      this._handlePhysicalCollectibleContact(contacts.keycards[i].entry, 'keycard')
    }
    this._finalizePhysicalPickupRejectionTracking()
    this._syncPickupPrevWorldPos()
  }

  syncCollectibles({
    items,
    keycards,
    echoPath,
    spawnBursts = true,
    isReset = false,
  } = {}) {
    if (this.isDisposed || !this.collectibleManager) return
    if (isReset) {
      this._collectedAttractedIds.clear()
      this._activeRejectedContactIds.clear()
      this._frameRejectedContactIds.clear()
    }
    if (items !== undefined) {
      this.collectibleManager.syncItems(items, this._currentMaze, {
        spawnBursts,
        isReset,
      })
    }
    if (keycards !== undefined) {
      this.collectibleManager.syncKeycards(keycards, this._currentMaze, {
        spawnBursts,
        isReset,
      })
    }
    if (!isReset && (items !== undefined || keycards !== undefined)) {
      for (const id of Array.from(this._collectedAttractedIds)) {
        if (
          !this.collectibleManager.items.has(id) &&
          !this.collectibleManager.keycards.has(id)
        ) {
          this._collectedAttractedIds.delete(id)
        }
      }
      for (const id of Array.from(this._activeRejectedContactIds)) {
        if (!this.collectibleManager.items.has(id)) {
          this._activeRejectedContactIds.delete(id)
        }
      }
    }
    if (echoPath !== undefined) {
      this.collectibleManager.syncEchoPath(echoPath, this._currentMaze)
    }
    if (this.graphicsConfig?.highContrast) {
      for (const entry of this.collectibleManager.items?.values?.() || []) {
        syncCollectibleHighContrast(entry.mesh, true)
      }
      for (const entry of this.collectibleManager.keycards?.values?.() || []) {
        syncCollectibleHighContrast(entry.mesh, true)
      }
      for (const entry of this.collectibleManager.echoMarkers?.values?.() || []) {
        syncCollectibleHighContrast(entry.mesh, true)
      }
    }
  }

  syncEchoPath(echoPath = []) {
    if (this.isDisposed || !this.collectibleManager) return
    this.collectibleManager.syncEchoPath(echoPath, this._currentMaze)
    if (this.graphicsConfig?.highContrast) {
      for (const entry of this.collectibleManager.echoMarkers?.values?.() || []) {
        syncCollectibleHighContrast(entry.mesh, true)
      }
    }
  }

  setExitLocked(locked, options = {}) {
    if (this.isDisposed) return false
    const nextLocked = Boolean(locked)
    const wasLocked = this.isExitLocked
    this.isExitLocked = nextLocked

    if (nextLocked && this.isExtractionSequenceActive()) {
      this.cancelExtractionSequence()
    }

    if (this._exitGateGroup) {
      setExitGateState(this._exitGateGroup, nextLocked, options)
      if (wasLocked !== nextLocked) {
        invalidateOverheadShadowCache(this._ceilingLightsGroup || this._mazeGroup)
        this.invalidateFlashlightShadow()
      }
    }
    if (this.graphicsConfig?.highContrast) {
      syncExitGateOutlineColor(
        this._exitGateGroup,
        nextLocked,
        this._elevatorShaftsGroup
      )
    }

    if (this._elevatorShaftsGroup) {
      const exState = this._elevatorExtractionSequence?.getState?.()
      syncExtractionShaftState(this._elevatorShaftsGroup, {
        isLocked: nextLocked,
        stage: exState?.stage || EXTRACTION_SEQUENCE_STAGES.IDLE,
        departureProgress: exState?.departureProgress || 0,
        reducedMotion: Boolean(this.horrorDirector?.reducedMotion),
      })
    }

    if (
      wasLocked &&
      !nextLocked &&
      options.animate !== false &&
      this._currentMaze?.exit &&
      this.collectibleManager
    ) {
      this.collectibleManager.spawnBurstAtCell(
        'gate_unlock',
        this._currentMaze.exit.row,
        this._currentMaze.exit.col,
        this._currentMaze
      )
    }

    return this.isExitLocked
  }

  getIsExitLocked() {
    return this.isExitLocked
  }

  getExitGateGroup() {
    return this._exitGateGroup
  }

  setHasWon(won) {
    if (this.isDisposed) return
    this.hasWon = Boolean(won)
    if (!this.hasWon) {
      this._hasCompletedExtractionThisRun = false
    }
    this.audioEngine?.setHasWon?.(this.hasWon)
    if (this.hasWon) {
      this.forceHolsterWeapon('won', { markBlocked: true })
      this._activeHorrorEventType = null
      this._activeEffects = null
      this._syncSpiritLanternLighting(0, { immediate: true })
      this.enemyManager?.clearTemporaryEffects?.()
      this._motionSample.moved = false
      this._motionSample.isSprinting = false
      this._motionSample.actualSpeed = 0
      this.horrorDirector?.setPaused(true)
      this._syncCeilingLights(this._devBrightnessOverride ? 1 : null, {
        advanceOutage: false,
      })
    } else {
      this.horrorDirector?.setPaused(Boolean(this.isPaused))
    }
    this._notifyStealthChange(true)
  }

  setActiveEffects(activeEffects = null) {
    if (this.isDisposed) return
    this._activeEffects =
      activeEffects && typeof activeEffects === 'object'
        ? { ...activeEffects }
        : null
    this._syncSpiritLanternLighting(0)
  }

  getSpiritLanternState() {
    const remainingMs =
      !this.isGameOver && !this.hasWon
        ? this._activeEffects?.spiritLanternRemainingMs || 0
        : 0
    return {
      active: Boolean(!this.isDisposed && remainingMs > 0),
      lightVisible: Boolean(this._spiritLanternLight?.visible),
      lightIntensity: this._spiritLanternLight?.intensity || 0,
      applied: this._spiritLanternApplied,
      blend: this._spiritLanternBlend,
      fogDensity: this._environment?.fog?.density ?? null,
    }
  }

  _syncSpiritLanternLighting(deltaSec = 0, options = {}) {
    if (this.isDisposed) return
    const remainingMs =
      !this.isGameOver && !this.hasWon
        ? this._activeEffects?.spiritLanternRemainingMs || 0
        : 0
    const isActive = remainingMs > 0
    const immediate = Boolean(options?.immediate)
    const safeDt = Number.isFinite(deltaSec) && deltaSec > 0 ? deltaSec : 0
    const rampDurationSec = 0.38

    if (immediate) {
      this._spiritLanternBlend = isActive ? 1 : 0
    } else if (isActive) {
      if (this._spiritLanternBlend <= 0) {
        // Minimal initial glow without popping fog or culling distance on frame 0
        this._spiritLanternBlend = 0.05
      }
      if (safeDt > 0 && this._spiritLanternBlend < 1) {
        this._spiritLanternBlend = Math.min(
          1,
          this._spiritLanternBlend + safeDt / rampDurationSec
        )
      }
    } else if (safeDt > 0 && this._spiritLanternBlend > 0) {
      this._spiritLanternBlend = Math.max(
        0,
        this._spiritLanternBlend - safeDt / rampDurationSec
      )
    }

    const blend = Math.max(0, Math.min(1, this._spiritLanternBlend))
    const ease = blend * blend * (3 - 2 * blend)

    if (this._spiritLanternLight) {
      // Keep permanently visible so Three.js NUM_POINT_LIGHTS stays constant and never triggers mid-run shader recompilation.
      if (!this._spiritLanternLight.visible) {
        this._spiritLanternLight.visible = true
      }
      if (blend > 0) {
        this._spiritLanternLight.position.set(
          this._playerWorldPos.x,
          this._playerWorldPos.y + 1.85,
          this._playerWorldPos.z
        )
        const pulse = this.horrorDirector?.reducedMotion
          ? 0
          : Math.sin(this._elapsedSec * 5.2) * 0.45
        this._spiritLanternLight.intensity = Math.max(
          isActive ? 0.15 : 0,
          (7.2 + pulse) * ease
        )
      } else {
        this._spiritLanternLight.intensity = 0
      }
    }

    if (this._devBrightnessOverride) {
      this._spiritLanternApplied = false
      return
    }

    const lights = this._environment?.lights
    const cfg = this._environment?.config
    const fog = this._environment?.fog
    if (blend > 0) {
      if (lights && cfg) {
        const lightsUnderHorror = Boolean(this.horrorDirector?._lightsModified)
        if (lights.ambientLight) {
          const targetAmbient = cfg.ambientIntensity + 0.34 * ease
          lights.ambientLight.intensity = lightsUnderHorror
            ? Math.max(lights.ambientLight.intensity, targetAmbient)
            : targetAmbient
        }
        if (lights.hemiLight) {
          const targetHemi = cfg.hemiIntensity + 0.56 * ease
          lights.hemiLight.intensity = lightsUnderHorror
            ? Math.max(lights.hemiLight.intensity, targetHemi)
            : targetHemi
        }
        if (lights.fillLight) {
          const targetFill = (cfg.fillIntensity ?? 0) + 0.38 * ease
          lights.fillLight.intensity = lightsUnderHorror
            ? Math.max(lights.fillLight.intensity, targetFill)
            : targetFill
        }
      }
      if (fog?.isFogExp2 && Number.isFinite(cfg?.fogDensity)) {
        fog.density = cfg.fogDensity * (1 - 0.48 * ease)
      }
      this._spiritLanternApplied = true
    } else if (this._spiritLanternApplied) {
      this._spiritLanternApplied = false
      if (lights && cfg && !this.horrorDirector?._lightsModified) {
        if (lights.ambientLight) {
          lights.ambientLight.intensity = cfg.ambientIntensity
        }
        if (lights.hemiLight) {
          lights.hemiLight.intensity = cfg.hemiIntensity
        }
        if (lights.fillLight) {
          lights.fillLight.intensity = cfg.fillIntensity ?? 0
        }
      }
      if (fog?.isFogExp2 && Number.isFinite(cfg?.fogDensity)) {
        fog.density = cfg.fogDensity
      }
    }
  }

  triggerEchoPulse(worldPos = null, options = {}) {
    if (this.isDisposed) {
      return { stunnedCount: 0, stunnedIds: [], duplicate: false }
    }

    const eventId = options?.eventId ?? null
    if (eventId !== null && eventId !== undefined) {
      if (this._handledEchoPulseIds.has(eventId)) {
        return { stunnedCount: 0, stunnedIds: [], duplicate: true }
      }
      this._handledEchoPulseIds.add(eventId)
      if (this._handledEchoPulseIds.size > 64) {
        const oldest = this._handledEchoPulseIds.values().next().value
        this._handledEchoPulseIds.delete(oldest)
      }
    }

    const origin = worldPos || this._playerWorldPos
    const stunResult = this.enemyManager
      ? this.enemyManager.applyEchoPulse(origin, options)
      : { stunnedCount: 0, stunnedIds: [], duplicate: false }

    this.collectibleManager?.spawnEchoPulse?.(origin, {
      radiusTiles: options?.radiusTiles || 6,
      durationSec: 0.9,
    })

    return stunResult
  }

  handleGameEvent(event) {
    if (this.isDisposed) return false

    let handledEchoPulse = false
    if (event?.echoPulse && event?.type !== 'item_collected') {
      const cell = event.echoPulse?.position || null
      const origin =
        cell &&
        this._currentMaze &&
        Number.isInteger(cell.row) &&
        Number.isInteger(cell.col)
          ? gridToWorld(cell.row, cell.col, this._currentMaze) || this._playerWorldPos
          : this._playerWorldPos
      const res = this.triggerEchoPulse(origin, {
        eventId: event.id,
        radiusTiles: event.echoPulse?.radius || 6,
        durationSec: (event.echoPulse?.duration || 2000) / 1000,
      })
      handledEchoPulse = !res?.duplicate
    }

    const audioHandled = Boolean(this.audioEngine?.handleGameEvent(event))
    return audioHandled || handledEchoPulse
  }

  getAudioEngine() {
    return this.audioEngine
  }

  unlockAudio() {
    if (this.isDisposed || !this.audioEngine) return false
    return this.audioEngine.unlock()
  }

  getAudioState() {
    return this.audioEngine ? this.audioEngine.getAudioState() : null
  }

  getAudioVolumes() {
    return this.audioEngine ? this.audioEngine.getVolumeConfig() : null
  }

  setAudioVolumes(partial = {}) {
    if (this.isDisposed || !this.audioEngine) return null
    return this.audioEngine.setVolumes(partial)
  }

  setAudioMuted(muted) {
    if (this.isDisposed || !this.audioEngine) return null
    return this.audioEngine.setMuted(muted)
  }

  setAudioPaused(paused) {
    if (this.isDisposed || !this.audioEngine) return
    this.audioEngine.setPaused(paused)
  }

  getAudioOptions() {
    return this.audioEngine ? this.audioEngine.getAudioOptions() : null
  }

  setAudioOptions(partial = {}) {
    if (this.isDisposed || !this.audioEngine) return null
    return this.audioEngine.setAudioOptions(partial)
  }

  getAuditionPresets() {
    return this.audioEngine ? this.audioEngine.getAuditionPresets() : []
  }

  auditionCue(presetId = 'enemy_vocal_wraith') {
    if (this.isDisposed || !this.audioEngine) return null
    return this.audioEngine.auditionCue(presetId)
  }

  stopAudition(options = {}) {
    if (this.isDisposed || !this.audioEngine) return false
    return this.audioEngine.stopAudition(options)
  }

  getHorrorDirector() {
    return this.horrorDirector
  }

  getHorrorState() {
    return this.horrorDirector ? this.horrorDirector.getState() : null
  }

  getHorrorConfig() {
    return this.horrorDirector ? this.horrorDirector.getConfig() : null
  }

  updateHorrorConfig(partial = {}) {
    if (this.isDisposed || !this.horrorDirector) return null
    const updated = this.horrorDirector.updateConfig(partial)
    this.enemyManager?.setReducedMotion?.(Boolean(this.horrorDirector.reducedMotion))
    this.environmentalFurnitureController?.setReducedMotion?.(
      Boolean(this.horrorDirector.reducedMotion)
    )
    if (this._startElevatorGroup?.userData) {
      this._startElevatorGroup.userData.reducedMotion = Boolean(
        this.horrorDirector.reducedMotion
      )
    }
    if (this._exitGateGroup?.userData) {
      this._exitGateGroup.userData.reducedMotion = Boolean(this.horrorDirector.reducedMotion)
    }
    this._activeHorrorEventType = this.horrorDirector._activeEvent?.type || null
    this._syncCeilingLights()
    return updated
  }

  setHorrorConfig(partial = {}) {
    return this.updateHorrorConfig(partial)
  }

  setHorrorPaused(paused) {
    if (this.isDisposed || !this.horrorDirector) return
    this.horrorDirector.setPaused(paused)
  }

  getPaused() {
    return Boolean(this.isPaused)
  }

  setPaused(paused) {
    if (this.isDisposed) return
    const nextPaused = Boolean(paused)
    const wasPaused = Boolean(this.isPaused)
    this.isPaused = nextPaused
    if (nextPaused) {
      this.setWeaponAiming(false)
      this._motionSample.moved = false
      this._motionSample.isSprinting = false
      this._motionSample.actualSpeed = 0
      this._isSprintingThisTick = false
      if (this.electricalWiringController?.isActive?.()) {
        this.electricalWiringController.interruptNeutralize({
          immediate: true,
          reason: 'paused',
        })
        if (this._motionSample) {
          this._motionSample.electricalNeutralize = null
        }
        this._playerAnimator?.clearElectricalNeutralizeState?.()
      }
      if (this.floorGrateController?.isActive?.()) {
        this.floorGrateController.interruptSecure({
          immediate: true,
          reason: 'paused',
        })
        if (this._motionSample) {
          this._motionSample.floorGrate = null
        }
        this._playerAnimator?.clearFloorGrateState?.()
      }
      if (this.wallCollapseController?.isActive?.()) {
        this.wallCollapseController.interruptClear({
          immediate: true,
          reason: 'paused',
        })
        if (this._motionSample) {
          this._motionSample.wallCollapse = null
        }
        this._playerAnimator?.clearWallCollapseState?.()
      }
      if (this.waterTankController?.isActive?.()) {
        this.waterTankController.interruptClear({
          immediate: true,
          reason: 'paused',
        })
        if (this._motionSample) {
          this._motionSample.waterTank = null
        }
        this._playerAnimator?.clearWaterTankState?.()
      }
      if (this.suspendedMachineryController?.isActive?.()) {
        this.suspendedMachineryController.interruptClear({
          immediate: true,
          reason: 'paused',
        })
        if (this._motionSample) {
          this._motionSample.suspendedMachinery = null
        }
        this._playerAnimator?.clearSuspendedMachineryState?.()
      }
      if (this.ventilationDuctController?.isActive?.()) {
        this.ventilationDuctController.interruptClear({
          immediate: true,
          reason: 'paused',
        })
        if (this._motionSample) {
          this._motionSample.ventilationDuct = null
        }
        this._playerAnimator?.clearVentilationDuctState?.()
      }
      if (
        !this.isSoftwareGl &&
        typeof requestAnimationFrame === 'function' &&
        this._frameId !== null &&
        typeof cancelAnimationFrame === 'function'
      ) {
        cancelAnimationFrame(this._frameId)
        this._frameId = null
      }
    } else if (wasPaused) {
      this._lastTimestamp =
        typeof performance !== 'undefined' ? performance.now() : Date.now()
      if (
        this.isRunning &&
        !this.isDisposed &&
        !this.isSoftwareGl &&
        typeof requestAnimationFrame === 'function' &&
        this._frameId === null &&
        typeof this._tickFn === 'function'
      ) {
        this._frameId = requestAnimationFrame(this._tickFn)
      }
    }
    this.audioEngine?.setPaused(nextPaused)
    this.horrorDirector?.setPaused(nextPaused)
    this.environmentalFurnitureController?.setPaused?.(nextPaused)
    this._notifyStealthChange(false)
  }

  getStealthState() {
    return { ...this._stealthSnapshot }
  }

  getNearbyInteractable() {
    if (
      this.isDisposed ||
      this.isPaused ||
      this.isGameOver ||
      this.hasWon ||
      !this._currentMaze ||
      this.isSpawnSequenceActive() ||
      this.isExtractionSequenceActive() ||
      this.isLevelTransitionActive() ||
      this._arrivalActive
    ) {
      return null
    }
    const snap = this._stealthSnapshot
    if (!snap.canInteract || !snap.nearbyInteractableKind) {
      return null
    }
    if (snap.nearbyInteractableKind === 'hazard') {
      const hazard = this.hazardManager?.getHazard?.(snap.nearbyInteractableId)
      const stillValid = Boolean(
        hazard &&
          !hazard.isDisposed &&
          this._playerWorldPos &&
          hazard.canPlayerInteract(this._playerWorldPos, this.getPlayerGridCell(), {
            propColliders: this._propCollisionIndex,
            engine: this,
          })
      )
      if (!stillValid) {
        this._notifyStealthChange(false)
        return null
      }
    } else if (snap.nearbyInteractableKind === 'hiding_spot') {
      const spot = this.hidingSpotManager?.getHidingSpot?.(snap.nearbyInteractableId)
      const stillValid = Boolean(
        spot &&
          !spot.isDisposed &&
          this._playerWorldPos &&
          spot.canPlayerInteract(this._playerWorldPos, this.getPlayerGridCell(), {
            propColliders: this._propCollisionIndex,
          })
      )
      if (!stillValid) {
        this._notifyStealthChange(false)
        return null
      }
    }
    return {
      kind: snap.nearbyInteractableKind,
      id: snap.nearbyInteractableId,
      type: snap.nearbyInteractableType,
      label: snap.nearbyInteractableLabel,
      shortLabel: snap.nearbyInteractableShortLabel,
    }
  }

  _notifyStealthChange(force = false) {
    const blocked =
      this.isDisposed ||
      !this._currentMaze ||
      this.isGameOver ||
      this.hasWon ||
      this.isPaused ||
      this.isSpawnSequenceActive() ||
      this.isExtractionSequenceActive() ||
      this.isLevelTransitionActive() ||
      this._arrivalActive

    let canInteract = false
    let nearbyInteractableKind = null
    let nearbyInteractableId = null
    let nearbyInteractableType = null
    let nearbyInteractableLabel = null
    let nearbyInteractableShortLabel = null

    if (!blocked && this._playerWorldPos) {
      const playerCell = this.getPlayerGridCell()
      const activeHidingSpot = this.hidingSpotManager?.isPlayerHiding?.()
        ? this.hidingSpotManager.getActiveSpot()
        : null
      const hidingTransitioning = this.isPlayerTransitioningHidingController()
      const hidingBlocksHazards = this.isHidingBlockingHazardInteraction()
      const hazardBlocksHiding = this.isHazardBlockingHidingEntry()

      if (activeHidingSpot && !hidingTransitioning) {
        const desc = activeHidingSpot.getInteractableDescriptor()
        canInteract = true
        nearbyInteractableKind = desc.kind
        nearbyInteractableId = desc.id
        nearbyInteractableType = desc.type
        nearbyInteractableLabel = desc.label
        nearbyInteractableShortLabel = desc.shortLabel
      } else if (!activeHidingSpot && !hidingTransitioning) {
        const nearestHazard =
          !hidingBlocksHazards && this.hazardManager
            ? this.hazardManager.findNearestInteractable(
                this._playerWorldPos,
                playerCell,
                { propColliders: this._propCollisionIndex, engine: this }
              )
            : null
        if (nearestHazard) {
          canInteract = true
          nearbyInteractableKind = nearestHazard.kind || 'hazard'
          nearbyInteractableId = nearestHazard.id
          nearbyInteractableType = nearestHazard.type
          nearbyInteractableLabel = nearestHazard.label || 'Interact'
          nearbyInteractableShortLabel = nearestHazard.shortLabel || 'Use'
        } else if (
          !hazardBlocksHiding &&
          !this.isFirstPersonCameraSettling() &&
          this.hidingSpotManager
        ) {
          const nearestHiding = this.hidingSpotManager.findNearestInteractable(
            this._playerWorldPos,
            playerCell,
            { propColliders: this._propCollisionIndex }
          )
          if (nearestHiding) {
            canInteract = true
            nearbyInteractableKind = nearestHiding.kind || 'hiding_spot'
            nearbyInteractableId = nearestHiding.id
            nearbyInteractableType = nearestHiding.type
            nearbyInteractableLabel = nearestHiding.label || 'Hide'
            nearbyInteractableShortLabel = nearestHiding.shortLabel || 'Hide'
          }
        }
      }
    }

    const hsStatus = this.hidingSpotManager?.getStealthStatus?.()
    const isHiding = Boolean(!this.isDisposed && hsStatus?.isHiding)
    const hidingSpotId = isHiding ? hsStatus.hidingSpotId : null
    const hidingSpotType = isHiding ? hsStatus.hidingSpotType : null
    const hidingSpotLabel = isHiding ? hsStatus.hidingSpotLabel : null
    const hidingExposure = isHiding
      ? Math.round((hsStatus.hidingExposure || 0) * 100) / 100
      : 0
    const hidingTimeRemainingSec = isHiding
      ? Math.max(0, Math.round((hsStatus.hidingTimeRemainingSec || 0) * 10) / 10)
      : 0
    const hidingWarning = Boolean(isHiding && hsStatus.hidingWarning)
    const hidingFlashlightLeak = Boolean(isHiding && hsStatus.hidingFlashlightLeak)
    const hidingCompromised = Boolean(isHiding && hsStatus.hidingCompromised)

    const rSnap =
      !blocked && this.rubbleController
        ? this.rubbleController.getInteractionSnapshot()
        : null
    const rubbleState = rSnap ? rSnap.state : 'idle'
    const rubbleCanPickup = Boolean(rSnap && rSnap.canPickup)
    const rubbleCanPlace = Boolean(rSnap && rSnap.canPlace)
    const rubblePlacementValid = Boolean(rSnap && rSnap.placementValid)
    const rubbleTargetedPieceId = rSnap ? rSnap.targetedPieceId : null
    const rubbleCarriedPieceId = rSnap ? rSnap.carriedPieceId : null
    const rubbleFeedback = rSnap ? rSnap.feedbackMessage : null

    const fSnap =
      !blocked && this.furnitureController
        ? this.furnitureController.getInteractionSnapshot()
        : null
    const furnitureState = fSnap ? fSnap.state : 'idle'
    const furnitureCanGrip = Boolean(fSnap && fSnap.canGrip)
    const furnitureIsHandling = Boolean(fSnap && fSnap.isHandling)
    const furnitureGripAttached = Boolean(fSnap && fSnap.gripAttached)
    const furnitureTargetedHazardId = fSnap ? fSnap.targetedHazardId : null
    const furnitureActiveHazardId = fSnap ? fSnap.activeHazardId : null
    const furnitureFeedback = fSnap ? fSnap.feedbackMessage : null

    const pSnap =
      !blocked && this.pipesController
        ? this.pipesController.getInteractionSnapshot()
        : null
    const pipesState = pSnap ? pSnap.state : 'idle'
    const pipesCanGrip = Boolean(pSnap && pSnap.canGrip)
    const pipesIsHandling = Boolean(pSnap && pSnap.isHandling)
    const pipesGripAttached = Boolean(pSnap && pSnap.gripAttached)
    const pipesTargetedHazardId = pSnap ? pSnap.targetedHazardId : null
    const pipesActiveHazardId = pSnap ? pSnap.activeHazardId : null
    const pipesFeedback = pSnap ? pSnap.feedbackMessage : null

    const srSnap =
      !blocked && this.steamRepairController
        ? this.steamRepairController.getInteractionSnapshot()
        : null
    const steamRepairState = srSnap ? srSnap.state : 'idle'
    const steamRepairActive = Boolean(srSnap && srSnap.isRepairing)
    const steamRepairProgress = srSnap ? srSnap.progress : 0

    const ewSnap =
      !blocked && this.electricalWiringController
        ? this.electricalWiringController.getInteractionSnapshot()
        : null
    const electricalWiringState = ewSnap ? ewSnap.state : 'idle'
    const electricalWiringActive = Boolean(ewSnap && ewSnap.isNeutralizing)
    const electricalWiringProgress = ewSnap ? ewSnap.progress : 0

    const fgSnap =
      !blocked && this.floorGrateController
        ? this.floorGrateController.getInteractionSnapshot()
        : null
    const floorGrateState = fgSnap ? fgSnap.state : 'idle'
    const floorGrateActive = Boolean(fgSnap && fgSnap.isSecuring)
    const floorGrateProgress = fgSnap ? fgSnap.progress : 0

    const wcSnap =
      !blocked && this.wallCollapseController
        ? this.wallCollapseController.getInteractionSnapshot()
        : null
    const wallCollapseState = wcSnap ? wcSnap.state : 'idle'
    const wallCollapseActive = Boolean(wcSnap && wcSnap.isClearing)
    const wallCollapseProgress = wcSnap ? wcSnap.progress : 0

    const wtSnap =
      !blocked && this.waterTankController
        ? this.waterTankController.getInteractionSnapshot()
        : null
    const waterTankState = wtSnap ? wtSnap.state : 'idle'
    const waterTankActive = Boolean(wtSnap && wtSnap.isClearing)
    const waterTankProgress = wtSnap ? wtSnap.progress : 0

    const smSnap =
      !blocked && this.suspendedMachineryController
        ? this.suspendedMachineryController.getInteractionSnapshot()
        : null
    const suspendedMachineryState = smSnap ? smSnap.state : 'idle'
    const suspendedMachineryActive = Boolean(smSnap && smSnap.isClearing)
    const suspendedMachineryProgress = smSnap ? smSnap.progress : 0

    const ductSnap =
      !blocked && this.ventilationDuctController
        ? this.ventilationDuctController.getInteractionSnapshot()
        : null
    const ventilationDuctState = ductSnap ? ductSnap.state : 'idle'
    const ventilationDuctActive = Boolean(ductSnap && ductSnap.isClearing)
    const ventilationDuctProgress = ductSnap ? ductSnap.progress : 0

    const snap = this._stealthSnapshot
    const changed =
      force ||
      canInteract !== snap.canInteract ||
      nearbyInteractableKind !== snap.nearbyInteractableKind ||
      nearbyInteractableId !== snap.nearbyInteractableId ||
      nearbyInteractableType !== snap.nearbyInteractableType ||
      nearbyInteractableLabel !== snap.nearbyInteractableLabel ||
      nearbyInteractableShortLabel !== snap.nearbyInteractableShortLabel ||
      isHiding !== snap.isHiding ||
      hidingSpotId !== snap.hidingSpotId ||
      hidingSpotType !== snap.hidingSpotType ||
      hidingSpotLabel !== snap.hidingSpotLabel ||
      hidingExposure !== snap.hidingExposure ||
      hidingTimeRemainingSec !== snap.hidingTimeRemainingSec ||
      hidingWarning !== snap.hidingWarning ||
      hidingFlashlightLeak !== snap.hidingFlashlightLeak ||
      hidingCompromised !== snap.hidingCompromised ||
      rubbleState !== snap.rubbleState ||
      rubbleCanPickup !== snap.rubbleCanPickup ||
      rubbleCanPlace !== snap.rubbleCanPlace ||
      rubblePlacementValid !== snap.rubblePlacementValid ||
      rubbleTargetedPieceId !== snap.rubbleTargetedPieceId ||
      rubbleCarriedPieceId !== snap.rubbleCarriedPieceId ||
      rubbleFeedback !== snap.rubbleFeedback ||
      furnitureState !== snap.furnitureState ||
      furnitureCanGrip !== snap.furnitureCanGrip ||
      furnitureIsHandling !== snap.furnitureIsHandling ||
      furnitureGripAttached !== snap.furnitureGripAttached ||
      furnitureTargetedHazardId !== snap.furnitureTargetedHazardId ||
      furnitureActiveHazardId !== snap.furnitureActiveHazardId ||
      furnitureFeedback !== snap.furnitureFeedback ||
      pipesState !== snap.pipesState ||
      pipesCanGrip !== snap.pipesCanGrip ||
      pipesIsHandling !== snap.pipesIsHandling ||
      pipesGripAttached !== snap.pipesGripAttached ||
      pipesTargetedHazardId !== snap.pipesTargetedHazardId ||
      pipesActiveHazardId !== snap.pipesActiveHazardId ||
      pipesFeedback !== snap.pipesFeedback ||
      steamRepairState !== snap.steamRepairState ||
      steamRepairActive !== snap.steamRepairActive ||
      steamRepairProgress !== snap.steamRepairProgress ||
      electricalWiringState !== snap.electricalWiringState ||
      electricalWiringActive !== snap.electricalWiringActive ||
      electricalWiringProgress !== snap.electricalWiringProgress ||
      floorGrateState !== snap.floorGrateState ||
      floorGrateActive !== snap.floorGrateActive ||
      floorGrateProgress !== snap.floorGrateProgress ||
      wallCollapseState !== snap.wallCollapseState ||
      wallCollapseActive !== snap.wallCollapseActive ||
      wallCollapseProgress !== snap.wallCollapseProgress ||
      waterTankState !== snap.waterTankState ||
      waterTankActive !== snap.waterTankActive ||
      waterTankProgress !== snap.waterTankProgress ||
      suspendedMachineryState !== snap.suspendedMachineryState ||
      suspendedMachineryActive !== snap.suspendedMachineryActive ||
      suspendedMachineryProgress !== snap.suspendedMachineryProgress ||
      ventilationDuctState !== snap.ventilationDuctState ||
      ventilationDuctActive !== snap.ventilationDuctActive ||
      ventilationDuctProgress !== snap.ventilationDuctProgress

    if (!changed) return

    snap.canInteract = canInteract
    snap.nearbyInteractableKind = nearbyInteractableKind
    snap.nearbyInteractableId = nearbyInteractableId
    snap.nearbyInteractableType = nearbyInteractableType
    snap.nearbyInteractableLabel = nearbyInteractableLabel
    snap.nearbyInteractableShortLabel = nearbyInteractableShortLabel
    snap.isHiding = isHiding
    snap.hidingSpotId = hidingSpotId
    snap.hidingSpotType = hidingSpotType
    snap.hidingSpotLabel = hidingSpotLabel
    snap.hidingExposure = hidingExposure
    snap.hidingTimeRemainingSec = hidingTimeRemainingSec
    snap.hidingWarning = hidingWarning
    snap.hidingFlashlightLeak = hidingFlashlightLeak
    snap.hidingCompromised = hidingCompromised
    snap.rubbleState = rubbleState
    snap.rubbleCanPickup = rubbleCanPickup
    snap.rubbleCanPlace = rubbleCanPlace
    snap.rubblePlacementValid = rubblePlacementValid
    snap.rubbleTargetedPieceId = rubbleTargetedPieceId
    snap.rubbleCarriedPieceId = rubbleCarriedPieceId
    snap.rubbleFeedback = rubbleFeedback
    snap.furnitureState = furnitureState
    snap.furnitureCanGrip = furnitureCanGrip
    snap.furnitureIsHandling = furnitureIsHandling
    snap.furnitureGripAttached = furnitureGripAttached
    snap.furnitureTargetedHazardId = furnitureTargetedHazardId
    snap.furnitureActiveHazardId = furnitureActiveHazardId
    snap.furnitureFeedback = furnitureFeedback
    snap.pipesState = pipesState
    snap.pipesCanGrip = pipesCanGrip
    snap.pipesIsHandling = pipesIsHandling
    snap.pipesGripAttached = pipesGripAttached
    snap.pipesTargetedHazardId = pipesTargetedHazardId
    snap.pipesActiveHazardId = pipesActiveHazardId
    snap.pipesFeedback = pipesFeedback
    snap.steamRepairState = steamRepairState
    snap.steamRepairActive = steamRepairActive
    snap.steamRepairProgress = steamRepairProgress
    snap.electricalWiringState = electricalWiringState
    snap.electricalWiringActive = electricalWiringActive
    snap.electricalWiringProgress = electricalWiringProgress
    snap.floorGrateState = floorGrateState
    snap.floorGrateActive = floorGrateActive
    snap.floorGrateProgress = floorGrateProgress
    snap.wallCollapseState = wallCollapseState
    snap.wallCollapseActive = wallCollapseActive
    snap.wallCollapseProgress = wallCollapseProgress
    snap.waterTankState = waterTankState
    snap.waterTankActive = waterTankActive
    snap.waterTankProgress = waterTankProgress
    snap.suspendedMachineryState = suspendedMachineryState
    snap.suspendedMachineryActive = suspendedMachineryActive
    snap.suspendedMachineryProgress = suspendedMachineryProgress
    snap.ventilationDuctState = ventilationDuctState
    snap.ventilationDuctActive = ventilationDuctActive
    snap.ventilationDuctProgress = ventilationDuctProgress

    this._onStealthChange?.({ ...snap })
  }

  emitSound(position = null, range = 5.5, duration = 0.6) {
    if (this.isDisposed || !this._currentMaze || !position) return
    const sx = Number(position.x)
    const sz = Number(position.z)
    if (!Number.isFinite(sx) || !Number.isFinite(sz)) return

    this._nextSoundEventId = (this._nextSoundEventId || 0) + 1
    this._soundEvent = {
      id: this._nextSoundEventId,
      position: { x: sx, y: 0, z: sz },
      cell: worldToGrid(sx, sz, this._currentMaze),
      range: Math.max(0, Number(range) || 5.5),
    }
    this._soundTimer = Math.max(0.05, Number(duration) || 0.6)
  }

  _getSpottedDenialInfo(
    targetSpot = null,
    { revenantOnly = false, midEntry = false, allowArchetypes = null } = {}
  ) {
    if (!this.enemyManager || !this._currentMaze || !this._playerWorldPos) {
      return null
    }
    if ((this._activeEffects?.phantomVeilRemainingMs || 0) > 0) {
      return null
    }
    const isEnteringSpot = Boolean(
      midEntry ||
        this.metalCupboardController?.isEntering?.() ||
        this.elevatedPlatformController?.isEntering?.() ||
        this.pipeCrawlspaceController?.isEntering?.() ||
        this.machineryController?.isEntering?.() ||
        this.wallAlcoveController?.isEntering?.() ||
        this.heavyCurtainsController?.isEntering?.() ||
        this.floorHatchController?.isEntering?.() ||
        this.storageShelvesController?.isEntering?.()
    )
    const allowedSet = Array.isArray(allowArchetypes) && allowArchetypes.length > 0
      ? new Set(allowArchetypes.map((t) => String(t).toLowerCase()))
      : null
    const enemies = this.enemyManager.getEnemies?.() || []
    for (let i = 0; i < enemies.length; i += 1) {
      const enemy = enemies[i]
      if (!enemy || enemy.isDisposed) continue
      if (
        enemy.isStunned ||
        (enemy.stunTimer || 0) > 0 ||
        enemy.state === ENEMY_STATES.INCAPACITATED ||
        enemy.isIncapacitated?.()
      ) {
        continue
      }
      const enemyType = enemy.getType?.() || enemy.type
      const isRevenant = enemyType === ENEMY_TYPES.REVENANT || enemyType === 'revenant'
      const isPhantom = enemyType === ENEMY_TYPES.PHANTOM || enemyType === 'phantom'
      const isWraith = enemyType === ENEMY_TYPES.WRAITH || enemyType === 'wraith'

      if (allowedSet) {
        if (!allowedSet.has(String(enemyType).toLowerCase())) continue
      } else if (revenantOnly) {
        if (!isRevenant) continue
      } else if (midEntry) {
        if (!isRevenant && !isPhantom) continue
      } else if (!isRevenant && !isPhantom && !isWraith) {
        continue
      }

      const dist = Math.hypot(
        enemy.worldPos.x - this._playerWorldPos.x,
        enemy.worldPos.z - this._playerWorldPos.z
      )
      const visionRange = enemy.config?.visionRange || 9
      const closeProxRange = isRevenant
        ? (enemy.config?.closeProximityRange ?? 1.5)
        : isPhantom
          ? Math.max(enemy.config?.closeProximityRange || 2.0, (enemy.config?.attackRange || 1.95) + 0.45)
          : (enemy.config?.closeProximityRange || 1.65)
      const isActiveCombatThreat =
        enemy.state === 'chase' || enemy.state === 'attack'
      const isInvestigateOrSearch =
        enemy.state === 'investigate' || enemy.state === 'search'

      // Archetype-specific denial envelopes:
      // - Revenant: oppressive long-range pursuit lock (18m in combat, visionRange when alerted)
      // - Phantom: fast close-range hunter denial (~6.8m in active chase/attack, ~4.6m close alerted)
      //   so distant sound investigations never lock out hiding spots
      // - Wraith: classic close-proximity / active pursuit denial (~3.55m)
      const phantomAlertThreshold = Math.max(4.2, closeProxRange * 1.9)
      const phantomCombatThreshold = Math.max(6.5, closeProxRange * 2.85)
      const spotThreshold = isRevenant
        ? isActiveCombatThreat
          ? Math.max(18.0, visionRange * 1.75)
          : Math.max(7.5, visionRange)
        : isPhantom
          ? isActiveCombatThreat
            ? phantomCombatThreshold
            : phantomAlertThreshold
          : Math.max(3.5, closeProxRange * 2.15)

      const entryAnchor = targetSpot?.entryAnchor || null
      const distToEntryAnchor = entryAnchor
        ? Math.hypot(enemy.worldPos.x - entryAnchor.x, enemy.worldPos.z - entryAnchor.z)
        : dist
      const effectiveDist = isEnteringSpot ? Math.min(dist, distToEntryAnchor) : dist

      const propVisionOpts = targetSpot?.id
        ? { ignoreOwnerId: targetSpot.id, includeEnemyOnly: true }
        : { includeEnemyOnly: true }
      const hasPlayerLOS =
        dist <= spotThreshold &&
        hasLineOfSightInMaze(
          enemy.worldPos.x,
          enemy.worldPos.z,
          this._playerWorldPos.x,
          this._playerWorldPos.z,
          this._currentMaze
        ) &&
        (!(isPhantom || isRevenant) ||
          !this._currentMaze?.propColliders ||
          hasUnobstructedPropVisionLineOfSight(
            enemy.worldPos.x,
            enemy.worldPos.z,
            this._playerWorldPos.x,
            this._playerWorldPos.z,
            this._currentMaze.propColliders,
            propVisionOpts
          ))
      const hasEntryAnchorLOS = Boolean(
        isEnteringSpot &&
          entryAnchor &&
          distToEntryAnchor <= spotThreshold &&
          hasLineOfSightInMaze(
            enemy.worldPos.x,
            enemy.worldPos.z,
            entryAnchor.x,
            entryAnchor.z,
            this._currentMaze
          ) &&
          (!(isPhantom || isRevenant) ||
            !this._currentMaze?.propColliders ||
            hasUnobstructedPropVisionLineOfSight(
              enemy.worldPos.x,
              enemy.worldPos.z,
              entryAnchor.x,
              entryAnchor.z,
              this._currentMaze.propColliders,
              propVisionOpts
            ))
      )
      const hasLOS = hasPlayerLOS || hasEntryAnchorLOS

      const hasRevenantRecentThreatMemory =
        isRevenant &&
        ((enemy.awareness || 0) >= 0.45 ||
          (enemy.loseSightTimer || 0) > 0 ||
          (enemy._postAttackThreatTimer || 0) > 0 ||
          (enemy._postExitThreatTimer || 0) > 0)

      const isRevenantAlertedThreat =
        isRevenant &&
        (isInvestigateOrSearch || hasRevenantRecentThreatMemory)

      const hasPhantomRecentThreatMemory =
        isPhantom &&
        ((enemy.awareness || 0) >= 0.5 ||
          (enemy.loseSightTimer || 0) > 0 ||
          (enemy._postAttackThreatTimer || 0) > 0 ||
          (enemy._postExitThreatTimer || 0) > 0)

      const isPhantomAlertedCloseThreat = Boolean(
        isPhantom &&
          effectiveDist <= phantomAlertThreshold &&
          (hasPhantomRecentThreatMemory ||
            (isInvestigateOrSearch && effectiveDist <= closeProxRange * 1.35))
      )

      const sightTargetPos =
        !hasPlayerLOS && hasEntryAnchorLOS && entryAnchor
          ? entryAnchor
          : this._playerWorldPos

      const visualPerception =
        (isRevenant || isPhantom) && hasLOS
          ? enemy._checkPerception?.({
              playerWorldPos: sightTargetPos,
              activeEffects: this._activeEffects,
              maze: this._currentMaze,
            })
          : null

      const isRevenantClosePlayerMatch = Boolean(
        hasPlayerLOS &&
          dist <= closeProxRange &&
          (!isRevenant ||
            Math.abs((this._playerWorldPos?.y || 0) - (enemy.worldPos?.y || 0)) < 1.15)
      )
      const isRevenantCloseEntryMatch = Boolean(
        isEnteringSpot &&
          hasEntryAnchorLOS &&
          entryAnchor &&
          distToEntryAnchor <= closeProxRange &&
          (!isRevenant ||
            Math.abs((entryAnchor.y || 0) - (enemy.worldPos?.y || 0)) < 1.15)
      )
      const isRevenantCloseProximityMatch =
        isRevenantClosePlayerMatch || isRevenantCloseEntryMatch

      const isRevenantActiveVisualSpot = Boolean(
        isRevenant &&
          hasLOS &&
          (isRevenantCloseProximityMatch ||
            ((enemy._hasLiveUpdate || (enemy.awareness || 0) > 0) &&
              visualPerception?.canSee))
      )

      const isPhantomActiveVisualSpot = Boolean(
        isPhantom &&
          hasLOS &&
          (effectiveDist <= closeProxRange ||
            (effectiveDist <= phantomAlertThreshold &&
              (enemy._hasLiveUpdate || (enemy.awareness || 0) >= 0.45) &&
              visualPerception?.canSee))
      )

      const isCompromisedSpotThreat = Boolean(
        (isRevenant || isPhantom || isWraith) &&
          targetSpot &&
          ((targetSpot.compromisedCooldownSec || 0) > 0 || targetSpot.compromised) &&
          hasLOS
      )

      const buildDenial = () => {
        if (isRevenant) {
          return {
            reason: 'revenant_spotted',
            message: REVENANT_HIDING_DENIAL_MESSAGE,
          }
        }
        if (isPhantom) {
          return {
            reason: 'phantom_spotted',
            message: PHANTOM_HIDING_DENIAL_MESSAGE,
          }
        }
        return {
          reason: 'wraith_spotted',
          message: WRAITH_HIDING_DENIAL_MESSAGE,
        }
      }

      if (
        hasLOS &&
        (isActiveCombatThreat ||
          isRevenantAlertedThreat ||
          isRevenantActiveVisualSpot ||
          isPhantomAlertedCloseThreat ||
          isPhantomActiveVisualSpot ||
          isCompromisedSpotThreat)
      ) {
        return buildDenial()
      }

      if (
        isEnteringSpot &&
        ((isRevenant
          ? isRevenantCloseProximityMatch
          : isPhantom && hasLOS && effectiveDist <= closeProxRange) ||
          (hasLOS &&
            enemy._checkPerception?.({
              playerWorldPos: sightTargetPos,
              activeEffects: this._activeEffects,
              maze: this._currentMaze,
            })?.canSee))
      ) {
        return buildDenial()
      }
    }
    return null
  }

  _tryHandleHidingDenial(targetSpot = null, options = {}) {
    const resolvedSpot =
      targetSpot && typeof targetSpot === 'object'
        ? targetSpot.entryAnchor
          ? targetSpot
          : this.hidingSpotManager?.getHidingSpot?.(targetSpot.id) || targetSpot
        : typeof targetSpot === 'string'
          ? this.hidingSpotManager?.getHidingSpot?.(targetSpot) || null
          : null
    const denialInfo = this._getSpottedDenialInfo(resolvedSpot, options)
    if (!denialInfo) return null
    const denialResult = {
      handled: true,
      action: 'hide_denied',
      reason: denialInfo.reason,
      message: denialInfo.message,
    }
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now()
    if (now - this._lastHidingDenialNoticeTime > 1200) {
      this._lastHidingDenialNoticeTime = now
      this.audioEngine?.onHidingDenied?.(
        denialInfo.reason,
        resolvedSpot?.worldPos || this._playerWorldPos
      )
      this._onHidingDenied?.(denialResult)
    }
    return denialResult
  }

  _notifyEnemiesOnHidingExit(spot = null, { forced = false, exitWorldPos = null } = {}) {
    if (this.isDisposed || !this.enemyManager || !this._currentMaze) return
    if ((this._activeEffects?.phantomVeilRemainingMs || 0) > 0) return
    const pos = exitWorldPos || this._playerWorldPos
    if (!pos || !Number.isFinite(pos.x) || !Number.isFinite(pos.z)) return
    const exitCell = worldToGrid(pos.x, pos.z, this._currentMaze)
    const enemies = this.enemyManager.getEnemies?.() || []
    for (let i = 0; i < enemies.length; i += 1) {
      const enemy = enemies[i]
      if (!enemy || enemy.isDisposed) continue
      const enemyType = enemy.getType?.() || enemy.type
      const isRevenant = enemyType === ENEMY_TYPES.REVENANT || enemyType === 'revenant'
      const isPhantom = enemyType === ENEMY_TYPES.PHANTOM || enemyType === 'phantom'
      if (!isRevenant && !isPhantom) continue
      if (typeof enemy.onPlayerExitedHiding === 'function') {
        enemy.onPlayerExitedHiding(pos, exitCell, {
          forced: Boolean(forced),
          spot: spot || null,
        })
      }
    }
  }

  _getAllHidingControllers() {
    return [
      this.metalCupboardController,
      this.elevatedPlatformController,
      this.pipeCrawlspaceController,
      this.machineryController,
      this.wallAlcoveController,
      this.heavyCurtainsController,
      this.floorHatchController,
      this.storageShelvesController,
    ]
  }

  _abortAnyEnteringHidingController(reason = 'revenant_spotted_mid_entry') {
    const controllers = this._getAllHidingControllers()
    let aborted = false
    for (let i = 0; i < controllers.length; i += 1) {
      const ctrl = controllers[i]
      if (ctrl?.isEntering?.()) {
        ctrl.cancel({
          immediate: true,
          reason,
          placeAtEntry: true,
        })
        aborted = true
      }
    }
    if (aborted) {
      this._syncHidingSpotColliders()
      this._notifyStealthChange(true)
    }
    return aborted
  }

  _enforceMidEntryRevenantThreatCancellation() {
    if (this.isDisposed || this.isGameOver || this.hasWon) return false
    const controllers = this._getAllHidingControllers()
    for (let i = 0; i < controllers.length; i += 1) {
      const ctrl = controllers[i]
      if (!ctrl?.isEntering?.()) continue
      const spot = ctrl.activeSpot || ctrl.getActiveSpot?.() || null
      const denial = this._tryHandleHidingDenial(spot, { midEntry: true })
      if (denial) {
        const cancelReason =
          denial.reason === 'phantom_spotted'
            ? 'phantom_spotted_mid_entry'
            : 'revenant_spotted_mid_entry'
        ctrl.cancel({
          immediate: true,
          reason: cancelReason,
          placeAtEntry: true,
        })
        this._syncHidingSpotColliders()
        this._notifyEnemiesOnHidingExit(spot, {
          forced: true,
          exitWorldPos: this._playerWorldPos,
        })
        this._notifyStealthChange(true)
        return true
      }
    }
    return false
  }

  isPlayerInActiveHidingController() {
    return Boolean(
      this.metalCupboardController?.isActive?.() ||
        this.elevatedPlatformController?.isActive?.() ||
        this.pipeCrawlspaceController?.isActive?.() ||
        this.machineryController?.isActive?.() ||
        this.wallAlcoveController?.isActive?.() ||
        this.heavyCurtainsController?.isActive?.() ||
        this.floorHatchController?.isActive?.() ||
        this.storageShelvesController?.isActive?.()
    )
  }

  isPlayerEnteringHidingController() {
    return Boolean(
      this.metalCupboardController?.isEntering?.() ||
        this.elevatedPlatformController?.isEntering?.() ||
        this.pipeCrawlspaceController?.isEntering?.() ||
        this.machineryController?.isEntering?.() ||
        this.wallAlcoveController?.isEntering?.() ||
        this.heavyCurtainsController?.isEntering?.() ||
        this.floorHatchController?.isEntering?.() ||
        this.storageShelvesController?.isEntering?.()
    )
  }

  isPlayerExitingHidingController() {
    return Boolean(
      this.metalCupboardController?.isExiting?.() ||
        this.elevatedPlatformController?.isExiting?.() ||
        this.pipeCrawlspaceController?.isExiting?.() ||
        this.machineryController?.isExiting?.() ||
        this.wallAlcoveController?.isExiting?.() ||
        this.heavyCurtainsController?.isExiting?.() ||
        this.floorHatchController?.isExiting?.() ||
        this.storageShelvesController?.isExiting?.()
    )
  }

  isPlayerTransitioningHidingController() {
    return Boolean(
      this.metalCupboardController?.isTransitioning?.() ||
        this.elevatedPlatformController?.isTransitioning?.() ||
        this.pipeCrawlspaceController?.isTransitioning?.() ||
        this.machineryController?.isTransitioning?.() ||
        this.wallAlcoveController?.isTransitioning?.() ||
        this.heavyCurtainsController?.isTransitioning?.() ||
        this.floorHatchController?.isTransitioning?.() ||
        this.storageShelvesController?.isTransitioning?.()
    )
  }

  isPlayerConcealedInHiding() {
    return Boolean(
      this.metalCupboardController?.isConcealed?.() ||
        this.elevatedPlatformController?.isConcealed?.() ||
        this.pipeCrawlspaceController?.isConcealed?.() ||
        this.machineryController?.isConcealed?.() ||
        this.wallAlcoveController?.isConcealed?.() ||
        this.heavyCurtainsController?.isConcealed?.() ||
        this.floorHatchController?.isConcealed?.() ||
        this.storageShelvesController?.isConcealed?.() ||
        (this.hidingSpotManager?.isPlayerHiding?.() &&
          !this.isPlayerTransitioningHidingController())
    )
  }

  isFirstPersonCameraSettling() {
    if (
      this.isDisposed ||
      !this.cameraRig ||
      this.cameraRig.getMode?.() !== CAMERA_MODES.FIRST_PERSON ||
      this._getEffectiveThirdPersonPresentation()
    ) {
      return false
    }
    return Boolean(
      this._fpEmbodiedAwaitingSettle || this.cameraRig.isFirstPersonSettling?.()
    )
  }

  isCarryingHazardObject() {
    return Boolean(
      this.rubbleController?.isCarrying?.() ||
        this.rubbleController?.isActive?.() ||
        this.pipesController?.isHandling?.() ||
        this.pipesController?.isActive?.()
    )
  }

  isAnyHazardInteractionActive() {
    return Boolean(
      this.rubbleController?.isActive?.() ||
        this.furnitureController?.isActive?.() ||
        this.pipesController?.isActive?.() ||
        this.steamRepairController?.isActive?.() ||
        this.electricalWiringController?.isActive?.() ||
        this.floorGrateController?.isActive?.() ||
        this.wallCollapseController?.isActive?.() ||
        this.waterTankController?.isActive?.() ||
        this.suspendedMachineryController?.isActive?.() ||
        this.ventilationDuctController?.isActive?.()
    )
  }

  /**
   * Authoritative mutual-exclusion check for starting/targeting any hazard interaction.
   * Returns true while actively concealed, entering or exiting any hiding spot,
   * or while the first-person camera is settling back to eye height after exit.
   */
  isHidingBlockingHazardInteraction() {
    return Boolean(
      this.hidingSpotManager?.isPlayerHiding?.() ||
        this.isPlayerInActiveHidingController() ||
        this.isFirstPersonCameraSettling()
    )
  }

  /**
   * Authoritative mutual-exclusion check for entering any hiding spot.
   * Returns true whenever any hazard interaction or carried hazard object is active.
   */
  isHazardBlockingHidingEntry() {
    return Boolean(this.isAnyHazardInteractionActive())
  }

  /**
   * Returns a read-only summary distinguishing concealment, hiding transitions,
   * post-hiding FP camera settling, active hazard interactions, carried objects,
   * and ordinary first-person gameplay.
   */
  getPlayerInteractionState() {
    const hidingEntering = this.isPlayerEnteringHidingController()
    const hidingExiting = this.isPlayerExitingHidingController()
    const hidingTransitioning = hidingEntering || hidingExiting
    const concealed = this.isPlayerConcealedInHiding()
    const fpSettling = this.isFirstPersonCameraSettling()
    const hazardActive = this.isAnyHazardInteractionActive()
    const carryingHazard = this.isCarryingHazardObject()
    const ordinaryFirstPerson = this._isOrdinaryFirstPersonEmbodiedActive()
    return {
      concealed,
      hidingEntering,
      hidingExiting,
      hidingTransitioning,
      fpSettling,
      hazardActive,
      carryingHazard,
      ordinaryFirstPerson,
    }
  }

  /**
   * Centralized, zero-allocation refresh of `_motionSample` covering all 10 hazard
   * controllers, all 8 hiding controllers, and camera/presentation flags.
   * Invoked before every `PlayerAnimator.update()`.
   */
  _syncPlayerMotionSample() {
    const sample = this._motionSample
    if (!sample) return null
    sample.rubble = this.rubbleController?.getAnimatorPayload?.() || null
    sample.furniture = this.furnitureController?.getAnimatorPayload?.() || null
    sample.pipes = this.pipesController?.getAnimatorPayload?.() || null
    sample.steamRepair = this.steamRepairController?.getAnimatorPayload?.() || null
    sample.electricalNeutralize =
      this.electricalWiringController?.getAnimatorPayload?.() || null
    sample.floorGrate = this.floorGrateController?.getAnimatorPayload?.() || null
    sample.wallCollapse = this.wallCollapseController?.getAnimatorPayload?.() || null
    sample.waterTank = this.waterTankController?.getAnimatorPayload?.() || null
    sample.suspendedMachinery =
      this.suspendedMachineryController?.getAnimatorPayload?.() || null
    sample.ventilationDuct =
      this.ventilationDuctController?.getAnimatorPayload?.() || null
    sample.metalCupboard =
      this.metalCupboardController?.getAnimatorPayload?.() || null
    sample.elevatedPlatform =
      this.elevatedPlatformController?.getAnimatorPayload?.() || null
    sample.pipeCrawlspace =
      this.pipeCrawlspaceController?.getAnimatorPayload?.() || null
    sample.machinery = this.machineryController?.getAnimatorPayload?.() || null
    sample.wallAlcove = this.wallAlcoveController?.getAnimatorPayload?.() || null
    sample.heavyCurtains =
      this.heavyCurtainsController?.getAnimatorPayload?.() || null
    sample.floorHatch = this.floorHatchController?.getAnimatorPayload?.() || null
    sample.storageShelves =
      this.storageShelvesController?.getAnimatorPayload?.() || null

    const isFirstPerson =
      this.cameraRig?.getMode?.() === CAMERA_MODES.FIRST_PERSON
    const isEffectiveTP = this._getEffectiveThirdPersonPresentation()
    const isHidingTransition = this.isPlayerTransitioningHidingController()
    const isHidingConcealed = this.isPlayerConcealedInHiding()
    const isFirstPersonSettling = this.isFirstPersonCameraSettling()
    const isHazardActive = this.isAnyHazardInteractionActive()
    const isConnectedBody = Boolean(
      isFirstPerson &&
        !isEffectiveTP &&
        this._playerPresentationModeApplied === PLAYER_PRESENTATION_MODES.FP_EMBODIED &&
        this._playerGroup?.visible &&
        !this._fpEmbodiedAwaitingSettle
    )

    sample.isFirstPerson = isFirstPerson
    sample.isFirstPersonEmbodied = Boolean(
      isFirstPerson &&
        !isEffectiveTP &&
        !this.isPlayerInActiveHidingController() &&
        !this.hidingSpotManager?.isPlayerHiding?.()
    )
    sample.isFirstPersonConnectedBody = isConnectedBody
    sample.isHidingTransition = isHidingTransition
    sample.isHidingConcealed = isHidingConcealed
    sample.isFirstPersonSettling = isFirstPersonSettling
    sample.isHazardActive = isHazardActive

    const wp = this._weaponMotionPayload
    if (wp) {
      const weaponVisualActive = this._isWeaponVisuallyActive()
      const useFpRig = this._shouldUseFirstPersonWeaponRig(weaponVisualActive)
      const look = this.cameraRig?.getLookDirection?.() || null
      const camYaw = Number.isFinite(look?.yaw) ? look.yaw : 0
      const camPitch = Number.isFinite(look?.pitch) ? look.pitch : 0
      const bodyYaw = Number.isFinite(this._playerGroup?.rotation?.y)
        ? this._playerGroup.rotation.y
        : camYaw
      const rawYawOffset = isEffectiveTP ? normalizeAngleSigned(camYaw - bodyYaw) : 0

      wp.active = weaponVisualActive
      wp.suppressThirdPersonPose = !isEffectiveTP || useFpRig
      wp.weaponState = this._weaponState
      wp.drawFactor = this._getUnquantizedWeaponDrawFactor()
      wp.aimWeight = this._weaponAimWeight
      wp.recoilWeight = this._weaponRecoilWeight
      wp.aimPitch = camPitch
      wp.aimYawOffset = rawYawOffset
      wp.chamberLoaded = Boolean(this._weaponChamberLoaded && this.flareAmmo > 0)
      wp.isReloading = this._weaponState === WEAPON_STATES.RELOADING
      wp.reloadProgress = this._getUnquantizedWeaponReloadProgress()
      wp.reducedMotion = Boolean(this.horrorDirector?.reducedMotion)
      sample.weapon = wp
    }
    return sample
  }

  _getHazardFirstPersonEyeOffsetY() {
    return (
      (this.furnitureController?.getFirstPersonEyeOffsetY?.() || 0) +
      (this.pipesController?.getFirstPersonEyeOffsetY?.() || 0) +
      (this.floorGrateController?.getFirstPersonEyeOffsetY?.() || 0) +
      (this.wallCollapseController?.getFirstPersonEyeOffsetY?.() || 0) +
      (this.waterTankController?.getFirstPersonEyeOffsetY?.() || 0) +
      (this.suspendedMachineryController?.getFirstPersonEyeOffsetY?.() || 0) +
      (this.ventilationDuctController?.getFirstPersonEyeOffsetY?.() || 0)
    )
  }

  _resetFirstPersonHazardClearance(options = {}) {
    if (this._fpHazardClearance) {
      this._fpHazardClearance.active = false
      this._fpHazardClearance.eyeOffsetY = 0
      this._fpHazardClearance.rearCompZ = 0
    }
    if (options?.restorePivot !== false) {
      const rig = this._playerGroup?.userData?.rig
      if (rig?.presentationPivot?.position) {
        rig.presentationPivot.position.z =
          this._playerPresentationModeApplied === PLAYER_PRESENTATION_MODES.FP_EMBODIED
            ? FP_EMBODIED_BODY_REAR_OFFSET
            : 0
      }
    }
  }

  _syncFirstPersonHazardClearance(delta = 0) {
    const state = this._fpHazardClearance
    if (!state || this.isDisposed || !this._playerGroup || !this.cameraRig) {
      return false
    }
    const rig = this._playerGroup.userData?.rig
    const spinePivot = rig?.spinePivot || rig?.upperBodyPivot
    const headPivot = rig?.headPivot
    const presentationPivot = rig?.presentationPivot
    const isHidingTransition = this.isPlayerTransitioningHidingController()
    const isHidingConcealed = this.isPlayerConcealedInHiding()
    const isFpEmbodiedNow = Boolean(
      this.cameraRig.getMode?.() === CAMERA_MODES.FIRST_PERSON &&
        !this._getEffectiveThirdPersonPresentation() &&
        this._playerPresentationModeApplied === PLAYER_PRESENTATION_MODES.FP_EMBODIED &&
        this._playerGroup.visible &&
        !this._fpEmbodiedAwaitingSettle &&
        !isHidingConcealed &&
        spinePivot &&
        headPivot &&
        presentationPivot?.position
    )

    if (!isFpEmbodiedNow) {
      if (
        state.active ||
        Math.abs(state.rearCompZ) > 1e-6 ||
        Math.abs(state.eyeOffsetY) > 1e-6
      ) {
        this._resetFirstPersonHazardClearance({ restorePivot: true })
        if (
          this.cameraRig.getMode?.() === CAMERA_MODES.THIRD_PERSON &&
          this._playerWorldPos &&
          !this.isPlayerInActiveHidingController() &&
          !this.hidingSpotManager?.isPlayerHiding?.()
        ) {
          this.cameraRig.setPlayerPosition(
            this._playerWorldPos.x,
            this._playerWorldPos.y,
            this._playerWorldPos.z
          )
        }
      }
      return false
    }

    const safeDt = Number.isFinite(delta) && delta > 0 ? delta : 0
    const px = this._playerWorldPos?.x ?? 0
    const py = this._playerWorldPos?.y ?? 0
    const pz = this._playerWorldPos?.z ?? 0
    const hazardActive = !isHidingTransition && this.isAnyHazardInteractionActive()

    if (isHidingTransition) {
      // During first-person hiding transitions the hiding controller owns
      // cameraRig.setPlayerPosition() and updateHidingPoseHeights(). Compute
      // only bounded presentationPivot rear clearance against the live FP eye
      // position so torso/collar/shoulders never clip the camera near plane
      // while preserving every hiding spot's exact camera trajectory.
      presentationPivot.position.z = FP_EMBODIED_BODY_REAR_OFFSET
      this._playerGroup.updateMatrixWorld(true)

      this._fpClearanceCollarScratch
        .set(0, 0.524, -0.075)
        .applyMatrix4(spinePivot.matrixWorld)
      this._fpClearanceCollarRearScratch
        .set(0, 0.575, 0.055)
        .applyMatrix4(spinePivot.matrixWorld)
      this._fpClearanceChestScratch
        .set(0, 0.4, -0.145)
        .applyMatrix4(spinePivot.matrixWorld)
      this._fpClearanceShoulderLScratch
        .set(-0.14, 0.505, -0.025)
        .applyMatrix4(spinePivot.matrixWorld)
      this._fpClearanceShoulderRScratch
        .set(0.14, 0.505, -0.025)
        .applyMatrix4(spinePivot.matrixWorld)

      const eyePos =
        this.cameraRig.getEyeWorldPosition?.(this._cameraEyeWorldScratch) ||
        this.camera?.position
      const camX = Number.isFinite(eyePos?.x) ? eyePos.x : px
      const camY = Number.isFinite(eyePos?.y) ? eyePos.y : py + 1.65
      const camZ = Number.isFinite(eyePos?.z) ? eyePos.z : pz

      const bodyYaw = Number.isFinite(this._playerGroup.rotation?.y)
        ? this._playerGroup.rotation.y
        : 0
      const backX = Math.sin(bodyYaw)
      const backZ = Math.cos(bodyYaw)

      const minClear = FP_HAZARD_MIN_TORSO_CLEARANCE
      const minClearSq = minClear * minClear
      const probes = this._fpClearanceProbes
      let requiredRearZ = 0
      for (let i = 0; i < probes.length; i += 1) {
        const p = probes[i]
        const vx = p.x - camX
        const vy = p.y - camY
        const vz = p.z - camZ
        const dSq = vx * vx + vy * vy + vz * vz
        if (dSq < minClearSq) {
          const b = vx * backX + vz * backZ
          const disc = Math.max(0, b * b - (dSq - minClearSq))
          const sNeed = -b + Math.sqrt(disc)
          if (sNeed > requiredRearZ) {
            requiredRearZ = sNeed
          }
        }
      }

      let targetRearZ = Math.max(
        0,
        Math.min(FP_HAZARD_MAX_EXTRA_REAR_Z, requiredRearZ)
      )
      if (
        targetRearZ > 1e-4 &&
        typeof this.cameraRig._sweepClearFraction === 'function'
      ) {
        const totalRearZ = FP_EMBODIED_BODY_REAR_OFFSET + targetRearZ
        const clearFrac = this.cameraRig._sweepClearFraction(
          px,
          pz,
          px + backX * totalRearZ,
          pz + backZ * totalRearZ,
          FP_HAZARD_REAR_WALL_RADIUS
        )
        const maxAllowedExtra = Math.max(
          0,
          totalRearZ * clearFrac - FP_EMBODIED_BODY_REAR_OFFSET
        )
        targetRearZ = Math.min(targetRearZ, maxAllowedExtra)
      }

      state.eyeOffsetY = 0
      if (!state.active || safeDt <= 0) {
        state.active = true
        state.rearCompZ = targetRearZ
      } else {
        const rearRate =
          targetRearZ >= state.rearCompZ
            ? FP_HAZARD_CLEARANCE_GUARD_RATE
            : FP_HAZARD_CLEARANCE_RELEASE_RATE
        const rearAlpha = 1 - Math.exp(-rearRate * safeDt)
        state.rearCompZ += (targetRearZ - state.rearCompZ) * rearAlpha
        if (targetRearZ > state.rearCompZ + 0.004) {
          state.rearCompZ = targetRearZ - 0.004
        }
      }

      presentationPivot.position.z = FP_EMBODIED_BODY_REAR_OFFSET + state.rearCompZ
      if (state.rearCompZ > 1e-5) {
        this._playerGroup.updateMatrixWorld(true)
      }
      return true
    }

    if (!hazardActive) {
      const hasResidual =
        state.active ||
        Math.abs(state.rearCompZ) > 1e-5 ||
        Math.abs(state.eyeOffsetY) > 1e-5
      if (!hasResidual) {
        return false
      }
      state.active = false
      const releaseAlpha =
        safeDt > 0 ? 1 - Math.exp(-FP_HAZARD_CLEARANCE_RELEASE_RATE * safeDt) : 1
      state.rearCompZ += (0 - state.rearCompZ) * releaseAlpha
      state.eyeOffsetY += (0 - state.eyeOffsetY) * releaseAlpha
      if (Math.abs(state.rearCompZ) < 1e-4) state.rearCompZ = 0
      if (Math.abs(state.eyeOffsetY) < 1e-4) state.eyeOffsetY = 0
      presentationPivot.position.z = FP_EMBODIED_BODY_REAR_OFFSET + state.rearCompZ
      this.cameraRig.setPlayerPosition(px, py + state.eyeOffsetY, pz)
      return true
    }

    // Measure the live animated rig at the canonical embodied rear offset first so
    // world-space clearance checks never suffer feedback drift.
    presentationPivot.position.z = FP_EMBODIED_BODY_REAR_OFFSET
    this._playerGroup.updateMatrixWorld(true)

    const headWorld = headPivot.getWorldPosition(this._fpClearanceHeadScratch)
    const collarWorld = this._fpClearanceCollarScratch
      .set(0, 0.524, -0.075)
      .applyMatrix4(spinePivot.matrixWorld)
    const collarRearWorld = this._fpClearanceCollarRearScratch
      .set(0, 0.575, 0.055)
      .applyMatrix4(spinePivot.matrixWorld)
    this._fpClearanceChestScratch
      .set(0, 0.4, -0.145)
      .applyMatrix4(spinePivot.matrixWorld)
    this._fpClearanceShoulderLScratch
      .set(-0.14, 0.505, -0.025)
      .applyMatrix4(spinePivot.matrixWorld)
    this._fpClearanceShoulderRScratch
      .set(0.14, 0.505, -0.025)
      .applyMatrix4(spinePivot.matrixWorld)

    const look = this.cameraRig.getLookDirection?.()
    const lookYaw = Number.isFinite(look?.yaw) ? look.yaw : 0
    const baseEyeHeight = Number.isFinite(this.cameraRig.config?.eyeHeight)
      ? this.cameraRig.config.eyeHeight
      : 1.65
    const fpForwardOffset = Number.isFinite(
      this.cameraRig.config?.firstPersonForwardOffset
    )
      ? this.cameraRig.config.firstPersonForwardOffset
      : 0.095
    const camFwdX = -Math.sin(lookYaw)
    const camFwdZ = -Math.cos(lookYaw)
    const camX = px + camFwdX * fpForwardOffset
    const camZ = pz + camFwdZ * fpForwardOffset
    const maxEyeWorldY = py + baseEyeHeight

    const bodyYaw = Number.isFinite(this._playerGroup.rotation?.y)
      ? this._playerGroup.rotation.y
      : lookYaw
    const backX = Math.sin(bodyYaw)
    const backZ = Math.cos(bodyYaw)

    const rawEyeOffsetY = this._getHazardFirstPersonEyeOffsetY()
    const requestedCamY = Math.min(maxEyeWorldY, maxEyeWorldY + rawEyeOffsetY)
    const rigMinEyeY = Math.max(
      headWorld.y + FP_HAZARD_HEAD_TO_EYE_Y,
      collarWorld.y + FP_HAZARD_COLLAR_TO_EYE_Y,
      collarRearWorld.y + FP_HAZARD_COLLAR_TO_EYE_Y
    )
    let targetCamY = Math.min(maxEyeWorldY, Math.max(requestedCamY, rigMinEyeY))

    // Account for CameraRig's upward vertical smoothing lag (firstPersonMaxVerticalLag)
    // so rapid stand-up phases never allow rising collar/chest geometry to outrun the camera.
    const prevCamY = Number.isFinite(this.cameraRig.camera?.position?.y)
      ? this.cameraRig.camera.position.y
      : targetCamY
    const fpVertSmooth = Number.isFinite(
      this.cameraRig.config?.firstPersonVerticalSmoothing
    )
      ? this.cameraRig.config.firstPersonVerticalSmoothing
      : 24
    const fpMaxVertLag = Number.isFinite(
      this.cameraRig.config?.firstPersonMaxVerticalLag
    )
      ? this.cameraRig.config.firstPersonMaxVerticalLag
      : 0.035
    let evalCamY = targetCamY
    if (safeDt > 0 && targetCamY > prevCamY) {
      const vertAlpha = 1 - Math.exp(-fpVertSmooth * safeDt)
      const smoothY = prevCamY + (targetCamY - prevCamY) * vertAlpha
      evalCamY = Math.max(smoothY, targetCamY - fpMaxVertLag)
    }

    const minClear = FP_HAZARD_MIN_TORSO_CLEARANCE
    const minClearSq = minClear * minClear
    const probes = this._fpClearanceProbes
    let requiredRearZ = 0
    for (let i = 0; i < probes.length; i += 1) {
      const p = probes[i]
      const vx = p.x - camX
      const vy = p.y - evalCamY
      const vz = p.z - camZ
      const dSq = vx * vx + vy * vy + vz * vz
      if (dSq < minClearSq) {
        const b = vx * backX + vz * backZ
        const disc = Math.max(0, b * b - (dSq - minClearSq))
        const sNeed = -b + Math.sqrt(disc)
        if (sNeed > requiredRearZ) {
          requiredRearZ = sNeed
        }
      }
    }

    let targetRearZ = Math.max(
      0,
      Math.min(FP_HAZARD_MAX_EXTRA_REAR_Z, requiredRearZ)
    )
    if (
      targetRearZ > 1e-4 &&
      typeof this.cameraRig._sweepClearFraction === 'function'
    ) {
      const totalRearZ = FP_EMBODIED_BODY_REAR_OFFSET + targetRearZ
      const clearFrac = this.cameraRig._sweepClearFraction(
        px,
        pz,
        px + backX * totalRearZ,
        pz + backZ * totalRearZ,
        FP_HAZARD_REAR_WALL_RADIUS
      )
      const maxAllowedExtra = Math.max(
        0,
        totalRearZ * clearFrac - FP_EMBODIED_BODY_REAR_OFFSET
      )
      targetRearZ = Math.min(targetRearZ, maxAllowedExtra)
    }

    // If a rear wall, rising stand-up lag, or transient TP->FP posture blend still leaves
    // any upper-torso probe inside minClear, apply bounded vertical lift strictly within
    // the 1.65m eye-height ceiling (and compensate for CameraRig upward lag).
    const upwardLag = Math.max(0, targetCamY - evalCamY)
    for (let i = 0; i < probes.length; i += 1) {
      const p = probes[i]
      const dx = p.x + backX * targetRearZ - camX
      const dz = p.z + backZ * targetRearZ - camZ
      const horizSq = dx * dx + dz * dz
      if (horizSq < minClearSq) {
        const minSafeY = p.y + Math.sqrt(minClearSq - horizSq) + upwardLag
        if (minSafeY > targetCamY) {
          targetCamY = Math.min(maxEyeWorldY, minSafeY)
        }
      }
    }

    const targetEyeOffsetY = Math.min(0, targetCamY - maxEyeWorldY)
    if (!state.active || safeDt <= 0) {
      state.active = true
      state.rearCompZ = targetRearZ
      state.eyeOffsetY = targetEyeOffsetY
    } else {
      const rearRate =
        targetRearZ >= state.rearCompZ
          ? FP_HAZARD_CLEARANCE_GUARD_RATE
          : FP_HAZARD_CLEARANCE_RELEASE_RATE
      const rearAlpha = 1 - Math.exp(-rearRate * safeDt)
      state.rearCompZ += (targetRearZ - state.rearCompZ) * rearAlpha
      if (targetRearZ > state.rearCompZ + 0.004) {
        state.rearCompZ = targetRearZ - 0.004
      }

      const eyeRate =
        targetEyeOffsetY >= state.eyeOffsetY
          ? FP_HAZARD_CLEARANCE_GUARD_RATE
          : FP_HAZARD_CLEARANCE_TRACK_RATE
      const eyeAlpha = 1 - Math.exp(-eyeRate * safeDt)
      state.eyeOffsetY += (targetEyeOffsetY - state.eyeOffsetY) * eyeAlpha
      if (targetEyeOffsetY > state.eyeOffsetY + 0.004) {
        state.eyeOffsetY = targetEyeOffsetY - 0.004
      }
    }

    presentationPivot.position.z = FP_EMBODIED_BODY_REAR_OFFSET + state.rearCompZ
    if (state.rearCompZ > 1e-5) {
      this._playerGroup.updateMatrixWorld(true)
    }
    this.cameraRig.setPlayerPosition(px, py + state.eyeOffsetY, pz)
    return true
  }

  _wasPlayerSpottedEnteringHiding(targetSpot = null) {
    if ((this._activeEffects?.phantomVeilRemainingMs || 0) > 0) {
      return false
    }
    if (this._getSpottedDenialInfo(targetSpot)) {
      return true
    }
    if (!this.enemyManager || !this._currentMaze || !this._playerWorldPos) {
      return false
    }
    const propVisionOpts = targetSpot?.id
      ? { ignoreOwnerId: targetSpot.id, includeEnemyOnly: true }
      : { includeEnemyOnly: true }
    const enemies = this.enemyManager.getEnemies?.() || []
    for (let i = 0; i < enemies.length; i += 1) {
      const enemy = enemies[i]
      if (!enemy || enemy.isDisposed) continue
      if (
        enemy.isStunned ||
        (enemy.stunTimer || 0) > 0 ||
        enemy.state === ENEMY_STATES.INCAPACITATED ||
        enemy.isIncapacitated?.()
      ) {
        continue
      }
      const enemyType = enemy.getType?.() || enemy.type
      const isRevenant = enemyType === ENEMY_TYPES.REVENANT || enemyType === 'revenant'
      const isPhantom = enemyType === ENEMY_TYPES.PHANTOM || enemyType === 'phantom'
      if (enemy.state === 'chase' || enemy.state === 'attack') {
        const dist = Math.hypot(
          enemy.worldPos.x - this._playerWorldPos.x,
          enemy.worldPos.z - this._playerWorldPos.z
        )
        const visionRange = enemy.config?.visionRange || 9
        const withinVertical =
          !isRevenant ||
          Math.abs((this._playerWorldPos.y || 0) - (enemy.worldPos?.y || 0)) < 1.15
        if (
          withinVertical &&
          dist <= visionRange &&
          hasLineOfSightInMaze(
            enemy.worldPos.x,
            enemy.worldPos.z,
            this._playerWorldPos.x,
            this._playerWorldPos.z,
            this._currentMaze
          ) &&
          (!(isPhantom || isRevenant) ||
            !this._currentMaze?.propColliders ||
            hasUnobstructedPropVisionLineOfSight(
              enemy.worldPos.x,
              enemy.worldPos.z,
              this._playerWorldPos.x,
              this._playerWorldPos.z,
              this._currentMaze.propColliders,
              propVisionOpts
            ))
        ) {
          return true
        }
      }
      if (
        enemy._checkPerception?.({
          playerWorldPos: this._playerWorldPos,
          activeEffects: this._activeEffects,
          maze: this._currentMaze,
        })?.canSee
      ) {
        return true
      }
    }
    return false
  }

  _applyHidingExitTransition(exitRes, { forced = false } = {}) {
    if (!exitRes?.handled) {
      return { handled: false, action: null }
    }
    this._syncHidingSpotColliders()

    const anchor = exitRes.exitAnchor || this._playerWorldPos
    let landX = Number.isFinite(anchor?.x) ? anchor.x : this._playerWorldPos.x
    let landZ = Number.isFinite(anchor?.z) ? anchor.z : this._playerWorldPos.z
    if (this._currentMaze?.grid) {
      const pushRes = resolveSafePushOut(landX, landZ, this._currentMaze, {
        radius: this.movementConfig.radius,
        propColliders: this._propCollisionIndex,
      })
      if (Number.isFinite(pushRes.x) && Number.isFinite(pushRes.z)) {
        landX = pushRes.x
        landZ = pushRes.z
      }
    }

    const floorY = getElevatorFloorHeightAtWorld(landX, landZ, this._currentMaze)
    this._resetPlayerVerticalState()
    this._playerWorldPos.x = landX
    this._playerWorldPos.y = floorY
    this._playerWorldPos.z = landZ

    const exitYaw = Number.isFinite(exitRes.outwardYaw)
      ? exitRes.outwardYaw
      : this.cameraRig?.getLookDirection?.()?.yaw ?? 0

    if (this._playerGroup) {
      this._playerGroup.position.set(landX, floorY, landZ)
      this._playerGroup.rotation.y = exitYaw
    }
    this.cameraRig?.clearHidingState?.()
    this.cameraRig?.setPlayerPosition?.(landX, floorY, landZ)
    if (forced && Number.isFinite(exitRes.outwardYaw)) {
      this.cameraRig?.setLookDirection?.(exitRes.outwardYaw, 0)
    }
    this.cameraRig?.update?.(0, { immediate: true })
    this._clearCameraVisibilityHandoff()
    this.syncPlayerVisibility()
    this._syncFlashlightRig()
    this._updateFlashlightShadowCache()

    if (exitRes.soundRange > 0) {
      this.emitSound({ x: landX, z: landZ }, exitRes.soundRange, 0.65)
    }
    this.audioEngine?.onHidingInteraction?.(
      forced ? 'forced_exit' : 'exit',
      exitRes.spotType || null,
      { x: landX, y: floorY, z: landZ }
    )
    this._notifyEnemiesOnHidingExit(exitRes.spot || null, {
      forced: Boolean(forced),
      exitWorldPos: { x: landX, y: floorY, z: landZ },
    })
    this._notifyStealthChange(true)
    return {
      handled: true,
      action: exitRes.action,
      interactableKind: 'hiding_spot',
      spot: exitRes.spot,
      spotType: exitRes.spotType,
      forced: Boolean(forced),
    }
  }

  _notifySpawnSequenceChange(force = false) {
    const active = this.isSpawnSequenceActive()
    const seqState = this.getSpawnSequenceState()
    const stage = active ? seqState?.stage || SPAWN_SEQUENCE_STAGES.IDLE : SPAWN_SEQUENCE_STAGES.IDLE
    if (
      !force &&
      active === this._lastNotifiedSpawnActive &&
      stage === this._lastNotifiedSpawnStage
    ) {
      return
    }
    this._lastNotifiedSpawnActive = active
    this._lastNotifiedSpawnStage = stage
    this._onSpawnSequenceChange?.(active, seqState)
  }

  setOnSpawnSequenceChange(callback) {
    this._onSpawnSequenceChange =
      typeof callback === 'function' ? callback : null
    if (!this.isDisposed) {
      this._notifySpawnSequenceChange(true)
    }
  }

  isSpawnSequenceActive() {
    return Boolean(!this.isDisposed && this._elevatorExitSequence?.isActive?.())
  }

  getSpawnSequenceState() {
    return this._elevatorExitSequence
      ? this._elevatorExitSequence.getState()
      : null
  }

  startSpawnSequence(options = {}) {
    if (this.isDisposed || !this._currentMaze || !this._elevatorExitSequence) {
      return false
    }
    const maze = this._currentMaze
    const startWorld = maze.start
      ? gridToWorld(maze.start.row, maze.start.col, maze)
      : null
    if (!startWorld) {
      return false
    }

    const spawnY = getElevatorFloorHeightAtWorld(startWorld.x, startWorld.z, maze)
    const initialYaw = Number.isFinite(this._currentInitialYaw)
      ? this._currentInitialYaw
      : 0

    this._startDescentCueFired = false
    this._startImpactCueFired = false
    this.audioEngine?.stopElevatorCues?.({ immediate: true })

    let started
    try {
      started = this._elevatorExitSequence.start(maze, {
        exitYaw: initialYaw,
        walkSpeed: this.movementConfig.walkSpeed,
        ...options,
      })
    } catch {
      this._elevatorExitSequence.cancel?.()
      started = false
    }

    const seqState = started ? this._elevatorExitSequence.getState() : null
    const posX = started && seqState ? seqState.x : startWorld.x
    const posY = started && seqState ? seqState.y : spawnY
    const posZ = started && seqState ? seqState.z : startWorld.z
    const facingYaw = started && seqState ? seqState.yaw : initialYaw

    this._playerWorldPos.x = posX
    this._playerWorldPos.y = posY
    this._playerWorldPos.z = posZ
    this._lastGridCell = maze.start
      ? { row: maze.start.row, col: maze.start.col }
      : worldToGrid(posX, posZ, maze)
    this._motionSample.moved = false
    this._motionSample.isSprinting = false
    this._motionSample.actualSpeed = 0
    this._isSprintingThisTick = false
    this._playerAnimator?.reset()

    if (this.cameraRig) {
      this.cameraRig.clearArrivalCameraPose?.()
      this.cameraRig.setPlayerPosition(posX, posY, posZ)
      if (options?.resetCamera !== false) {
        this.cameraRig.setLookDirection(initialYaw, 0)
      }
      this.cameraRig.snap()
    }
    this._clearCameraVisibilityHandoff()
    this.syncPlayerVisibility()

    if (this._playerGroup) {
      positionPlayerAtWorld(
        this._playerGroup,
        posX,
        posY,
        posZ,
        facingYaw
      )
    }

    if (this._startElevatorGroup) {
      setStartElevatorSequenceState(this._startElevatorGroup, {
        stage: started && seqState ? seqState.stage : SPAWN_SEQUENCE_STAGES.IDLE,
        elevatorY: started && seqState ? seqState.elevatorY : 0,
        vibrationY: started && seqState ? seqState.vibrationY : 0,
        reducedMotion: Boolean(this.horrorDirector?.reducedMotion),
      })
    }

    this._syncFlashlightRig()
    this._updateFlashlightShadowCache()
    this._notifySpawnSequenceChange(Boolean(options?.forceNotify) || !started)
    return started
  }

  restartSpawnSequence(options = {}) {
    return this.startSpawnSequence({
      resetCamera: true,
      forceNotify: true,
      ...options,
    })
  }

  cancelSpawnSequence(options = {}) {
    if (!this._elevatorExitSequence) return false
    const wasActive = this._elevatorExitSequence.cancel()
    this._startDescentCueFired = false
    this._startImpactCueFired = false
    if (!this._levelTransitionActive) {
      this.audioEngine?.stopElevatorCues?.({ immediate: true })
    }
    if (this._startElevatorGroup) {
      setStartElevatorSequenceState(this._startElevatorGroup, {
        stage: SPAWN_SEQUENCE_STAGES.IDLE,
        elevatorY: 0,
        vibrationY: 0,
      })
    }
    if (wasActive && this._currentMaze) {
      const floorY = getElevatorFloorHeightAtWorld(
        this._playerWorldPos.x,
        this._playerWorldPos.z,
        this._currentMaze
      )
      this._playerWorldPos.y = floorY
      if (this._playerGroup) {
        this._playerGroup.position.y = floorY
      }
      this.cameraRig?.setPlayerPosition(
        this._playerWorldPos.x,
        floorY,
        this._playerWorldPos.z
      )
      this._syncFlashlightRig()
    }
    if (options?.syncYaw !== false && this._playerGroup && this.cameraRig) {
      this._playerGroup.rotation.y = this.cameraRig.getLookDirection().yaw
    }
    this.cameraRig?.setShakePitch?.(0)
    this.cameraRig?.setShakeRoll?.(0)
    if (this._playerGroup) {
      this._playerAnimator?.update(0, this._motionSample)
    }
    if (wasActive) {
      this.syncPlayerVisibility()
    }
    if (options?.notify !== false) {
      this._notifySpawnSequenceChange(Boolean(options?.forceNotify))
    } else {
      this._lastNotifiedSpawnActive = false
      this._lastNotifiedSpawnStage = SPAWN_SEQUENCE_STAGES.IDLE
    }
    return wasActive
  }

  _notifyExtractionSequenceChange(force = false) {
    const active = this.isExtractionSequenceActive()
    if (!force && active === this._lastNotifiedExtractionActive) {
      return
    }
    this._lastNotifiedExtractionActive = active
    this._onExtractionSequenceChange?.(active, this.getExtractionSequenceState())
  }

  setOnExtractionSequenceChange(callback) {
    this._onExtractionSequenceChange =
      typeof callback === 'function' ? callback : null
    if (!this.isDisposed) {
      this._notifyExtractionSequenceChange(true)
    }
  }

  setOnExtractionComplete(callback) {
    this._onExtractionComplete =
      typeof callback === 'function' ? callback : null
  }

  setOnHidingDenied(callback) {
    this._onHidingDenied =
      typeof callback === 'function' ? callback : null
  }

  isExtractionSequenceActive() {
    return Boolean(!this.isDisposed && this._elevatorExtractionSequence?.isActive?.())
  }

  getExtractionSequenceState() {
    return this._elevatorExtractionSequence
      ? this._elevatorExtractionSequence.getState()
      : null
  }

  _syncExtractionElevatorVisuals(
    stage,
    doorCloseProgress = 0,
    departureProgress = 0,
    elevatorY = 0
  ) {
    if (this._exitGateGroup) {
      setExitGateSequenceState(this._exitGateGroup, {
        stage,
        doorCloseProgress,
        departureProgress,
        elevatorY,
        reducedMotion: Boolean(this.horrorDirector?.reducedMotion),
      })
    }
    if (this._elevatorShaftsGroup) {
      syncExtractionShaftState(this._elevatorShaftsGroup, {
        isLocked: this.isExitLocked,
        stage,
        departureProgress,
        reducedMotion: Boolean(this.horrorDirector?.reducedMotion),
      })
    }
  }

  startExtractionSequence(options = {}) {
    if (
      this.isDisposed ||
      !this._currentMaze?.exit ||
      !this._elevatorExtractionSequence ||
      this.isGameOver ||
      this.hasWon ||
      this.isExitLocked ||
      this.isExtractionSequenceActive() ||
      this.isSpawnSequenceActive() ||
      this.isLevelTransitionActive() ||
      this._arrivalActive
    ) {
      return false
    }

    this._extractionDoorsCloseCueFired = false
    this._extractionLockPauseCueFired = false
    this._extractionDepartCueFired = false

    const isFreeLook = Boolean(this.cameraRig?.isFreeLookActive?.())
    const initialYaw = isFreeLook
      ? Number.isFinite(this._playerGroup?.rotation?.y)
        ? this._playerGroup.rotation.y
        : this.cameraRig?.getLookDirection?.().yaw || 0
      : this.cameraRig?.getLookDirection?.().yaw ??
        this._playerGroup?.rotation?.y ??
        0

    const started = this._elevatorExtractionSequence.start(
      this._currentMaze,
      this._playerWorldPos,
      {
        initialYaw,
        ...options,
      }
    )

    if (!started) {
      return false
    }

    this._motionSample.moved = false
    this._motionSample.isSprinting = false
    this._motionSample.actualSpeed = 0
    this._isSprintingThisTick = false

    const extState = this._elevatorExtractionSequence.getState()
    if (extState) {
      this._syncExtractionElevatorVisuals(
        extState.stage,
        extState.doorCloseProgress,
        extState.departureProgress,
        extState.elevatorY
      )
    }

    this.syncPlayerVisibility()
    this._notifyExtractionSequenceChange(Boolean(options?.forceNotify))
    return true
  }

  _syncExtractionShaftDarkness(elevatorY = 0, { forceRestore = false } = {}) {
    if (this._devBrightnessOverride) return
    const env = this._environment
    if (this.isDisposed || !env?.lights) return
    const lights = env.lights
    const cfg = env.config || DEFAULT_ENVIRONMENT_CONFIG

    const safeY = Number.isFinite(elevatorY) ? Math.max(0, elevatorY) : 0
    if (safeY <= 2.2) {
      if (forceRestore) {
        if (lights.ambientLight && Number.isFinite(cfg.ambientIntensity)) {
          lights.ambientLight.intensity = cfg.ambientIntensity
        }
        if (lights.hemiLight && Number.isFinite(cfg.hemiIntensity)) {
          lights.hemiLight.intensity = cfg.hemiIntensity
        }
        if (lights.directionalLight && Number.isFinite(cfg.directionalIntensity)) {
          lights.directionalLight.intensity = cfg.directionalIntensity
        }
        if (lights.fillLight && Number.isFinite(cfg.fillIntensity)) {
          lights.fillLight.intensity = cfg.fillIntensity
        }
        if (env.fog && env.fog.isFogExp2 && Number.isFinite(cfg.fogDensity)) {
          env.fog.density = cfg.fogDensity
        }
      }
      return
    }

    const u = Math.max(0, Math.min(1, (safeY - 2.2) / 10.0))
    const darkness = u * u * (3 - 2 * u)
    const scale = Math.max(0.14, 1 - darkness * 0.86)

    if (lights.ambientLight) {
      lights.ambientLight.intensity *= scale
    }
    if (lights.hemiLight) {
      lights.hemiLight.intensity *= scale
    }
    if (lights.directionalLight) {
      lights.directionalLight.intensity *= scale
    }
    if (lights.fillLight) {
      lights.fillLight.intensity *= scale
    }
    if (env.fog && env.fog.isFogExp2 && Number.isFinite(cfg.fogDensity)) {
      env.fog.density = cfg.fogDensity * (1 + darkness * 1.45)
    }
  }

  cancelExtractionSequence(options = {}) {
    if (!this._elevatorExtractionSequence) return false
    const wasActive = this._elevatorExtractionSequence.cancel()
    this._pendingExtractionCellChange = null
    this._extractionDoorsCloseCueFired = false
    this._extractionLockPauseCueFired = false
    this._extractionDepartCueFired = false
    this._syncExtractionElevatorVisuals(EXTRACTION_SEQUENCE_STAGES.IDLE, 0, 0, 0)
    this._syncExtractionShaftDarkness(0, { forceRestore: true })
    if (wasActive) {
      this.syncPlayerVisibility()
    }
    if (options?.notify !== false) {
      this._notifyExtractionSequenceChange(Boolean(options?.forceNotify))
    } else {
      this._lastNotifiedExtractionActive = false
    }
    return wasActive
  }

  isLevelTransitionActive() {
    return Boolean(!this.isDisposed && this._levelTransitionActive)
  }

  getLevelTransitionState() {
    return {
      active: Boolean(!this.isDisposed && this._levelTransitionActive),
      phase: this._levelTransitionPhase || 'idle',
      fromLevel: this._levelTransitionMeta?.fromLevel ?? 1,
      toLevel: this._levelTransitionMeta?.toLevel ?? 2,
    }
  }

  isArrivalActive() {
    return Boolean(
      !this.isDisposed &&
        (this._arrivalActive ||
          this.isSpawnSequenceActive() ||
          this.isLevelTransitionActive())
    )
  }

  getArrivalState() {
    return {
      active: this.isArrivalActive(),
      phase: this._arrivalPhase || 'idle',
      entryPath: this._arrivalEntryPath || null,
      lookLocked: Boolean(this._arrivalLookLocked || this._levelTransitionActive),
      spawnSequenceActive: this.isSpawnSequenceActive(),
      levelTransitionActive: this.isLevelTransitionActive(),
    }
  }

  _syncArrivalCameraPose() {
    if (this.isDisposed || !this.cameraRig) return
    if (
      this._levelTransitionActive &&
      (this._levelTransitionPhase === 'traveling' ||
        this._levelTransitionPhase === 'opening_doors')
    ) {
      const pose = computeInterLevelArrivalCameraPose({
        active: true,
        phase: this._levelTransitionPhase,
        doorProgress:
          this._levelTransitionPhase === 'traveling'
            ? 1
            : this._arrivalDoorProgress,
        reducedMotion: Boolean(this.horrorDirector?.reducedMotion),
        target: this._arrivalCameraPoseScratch,
      })
      if (pose.active) {
        this.cameraRig.setArrivalCameraPose?.(pose)
      } else {
        this.cameraRig.clearArrivalCameraPose?.()
      }
      return
    }
    this.cameraRig.clearArrivalCameraPose?.()
  }

  setArrivalState(nextState = {}) {
    if (this.isDisposed) return false
    const nextActive = Boolean(nextState?.active)
    const nextPhase =
      nextActive && typeof nextState?.phase === 'string'
        ? nextState.phase
        : 'idle'
    const nextEntryPath =
      typeof nextState?.entryPath === 'string' ? nextState.entryPath : null
    const nextLookLocked = Boolean(nextState?.lockLook ?? nextActive)
    const prevActive = this._arrivalActive
    const prevPhase = this._arrivalPhase

    this._arrivalActive = nextActive
    this._arrivalPhase = nextPhase
    this._arrivalEntryPath = nextEntryPath
    this._arrivalLookLocked = nextLookLocked
    if (Number.isFinite(Number(nextState?.doorProgress))) {
      this._arrivalDoorProgress = Math.max(
        0,
        Math.min(1, Number(nextState.doorProgress))
      )
    }

    if (nextActive && !prevActive) {
      this.forceHolsterWeapon('arrival', { markBlocked: true })
      this._motionSample.moved = false
      this._motionSample.isSprinting = false
      this._motionSample.actualSpeed = 0
      this._isSprintingThisTick = false
    }

    this._syncArrivalCameraPose()
    this.syncPlayerVisibility()

    if (nextActive !== prevActive || nextPhase !== prevPhase) {
      this._notifyStealthChange(true)
    }

    return true
  }

  setLevelTransitionState(nextState = {}) {
    if (this.isDisposed) return false
    const nextActive = Boolean(nextState?.active)
    const nextPhase =
      nextActive && typeof nextState?.phase === 'string'
        ? nextState.phase
        : 'idle'
    const prevActive = this._levelTransitionActive
    const prevPhase = this._levelTransitionPhase

    this._levelTransitionActive = nextActive
    this._levelTransitionPhase = nextPhase
    if (Number.isFinite(Number(nextState?.doorProgress))) {
      this._arrivalDoorProgress = Math.max(
        0,
        Math.min(1, Number(nextState.doorProgress))
      )
    } else if (nextPhase === 'traveling') {
      this._arrivalDoorProgress = 1
    } else if (nextPhase === 'idle') {
      this._arrivalDoorProgress = 0
    }
    if (nextState?.fromLevel !== undefined || nextState?.toLevel !== undefined) {
      this._levelTransitionMeta = {
        fromLevel: nextState.fromLevel ?? this._levelTransitionMeta.fromLevel,
        toLevel: nextState.toLevel ?? this._levelTransitionMeta.toLevel,
      }
    }

    if (nextActive && !prevActive) {
      this.forceHolsterWeapon('level_transition', { markBlocked: true })
      this._motionSample.moved = false
      this._motionSample.isSprinting = false
      this._motionSample.actualSpeed = 0
      this._isSprintingThisTick = false
      if (this.suspendedMachineryController?.isActive?.()) {
        this.suspendedMachineryController.interruptClear({
          immediate: true,
          reason: 'level_transition',
        })
        if (this._motionSample) {
          this._motionSample.suspendedMachinery = null
        }
        this._playerAnimator?.clearSuspendedMachineryState?.()
      }
      if (this.ventilationDuctController?.isActive?.()) {
        this.ventilationDuctController.interruptClear({
          immediate: true,
          reason: 'level_transition',
        })
        if (this._motionSample) {
          this._motionSample.ventilationDuct = null
        }
        this._playerAnimator?.clearVentilationDuctState?.()
      }
      if (this.metalCupboardController?.isActive?.()) {
        this.metalCupboardController.cancel({
          immediate: true,
          reason: 'level_transition',
        })
      }
      if (this.elevatedPlatformController?.isActive?.()) {
        this.elevatedPlatformController.cancel({
          immediate: true,
          reason: 'level_transition',
        })
      }
      if (this.pipeCrawlspaceController?.isActive?.()) {
        this.pipeCrawlspaceController.cancel({
          immediate: true,
          reason: 'level_transition',
        })
      }
      if (this.machineryController?.isActive?.()) {
        this.machineryController.cancel({
          immediate: true,
          reason: 'level_transition',
        })
      }
      if (this.wallAlcoveController?.isActive?.()) {
        this.wallAlcoveController.cancel({
          immediate: true,
          reason: 'level_transition',
        })
      }
      if (this.heavyCurtainsController?.isActive?.()) {
        this.heavyCurtainsController.cancel({
          immediate: true,
          reason: 'level_transition',
        })
      }
      if (this.floorHatchController?.isActive?.()) {
        this.floorHatchController.cancel({
          immediate: true,
          reason: 'level_transition',
        })
      }
      if (this.storageShelvesController?.isActive?.()) {
        this.storageShelvesController.cancel({
          immediate: true,
          reason: 'level_transition',
        })
      }
      if (this.hidingSpotManager?.isPlayerHiding?.()) {
        this.hidingSpotManager.exitActiveSpot({ forced: true })
      }
    }

    if (nextPhase !== prevPhase) {
      if (nextPhase === 'closing_doors') {
        this.audioEngine?.onExtractionDoorsClose?.()
      } else if (nextPhase === 'traveling') {
        const rawSec = Number.isFinite(Number(nextState?.travelDurationSec))
          ? Number(nextState.travelDurationSec)
          : (Number(nextState?.travelDurationMs) || 680) / 1000
        const travelDurationSec = Math.max(0.35, rawSec)
        this.audioEngine?.onStartElevatorDescent?.(travelDurationSec)
      } else if (nextPhase === 'opening_doors') {
        this.audioEngine?.onStartElevatorImpact?.()
      } else if (nextPhase === 'idle') {
        if (nextState?.cancelled) {
          this.audioEngine?.stopElevatorCues?.({ immediate: true })
        } else {
          this.audioEngine?.clearPendingElevatorCues?.()
        }
      }
    }

    this._syncArrivalCameraPose()
    this.syncPlayerVisibility()

    if (nextActive !== prevActive || nextPhase !== prevPhase) {
      this._notifyStealthChange(true)
    }

    return true
  }

  getEnemies() {
    return this.enemyManager ? this.enemyManager.getEnemies() : []
  }

  getPlayer() {
    return this._playerGroup
  }

  getPlayerAnimator() {
    return this._playerAnimator
  }

  getPlayerAnimationState() {
    return this._playerAnimator ? this._playerAnimator.getState() : null
  }

  getRubbleController() {
    return this.rubbleController || null
  }

  getRubbleInteractionState() {
    return this.rubbleController
      ? this.rubbleController.getInteractionSnapshot()
      : null
  }

  isCarryingRubble() {
    return Boolean(this.rubbleController?.isCarrying?.())
  }

  getFurnitureController() {
    return this.furnitureController || null
  }

  getFurnitureInteractionState() {
    return this.furnitureController
      ? this.furnitureController.getInteractionSnapshot()
      : null
  }

  isHandlingFurniture() {
    return Boolean(this.furnitureController?.isHandling?.())
  }

  getPipesController() {
    return this.pipesController || null
  }

  getPipesInteractionState() {
    return this.pipesController
      ? this.pipesController.getInteractionSnapshot()
      : null
  }

  isHandlingPipes() {
    return Boolean(this.pipesController?.isHandling?.())
  }

  getSteamRepairController() {
    return this.steamRepairController || null
  }

  isRepairingSteamPipe() {
    return Boolean(this.steamRepairController?.isRepairing?.())
  }

  getElectricalWiringController() {
    return this.electricalWiringController || null
  }

  isNeutralizingElectricalWiring() {
    return Boolean(this.electricalWiringController?.isNeutralizing?.())
  }

  getFloorGrateController() {
    return this.floorGrateController || null
  }

  isSecuringFloorGrate() {
    return Boolean(this.floorGrateController?.isSecuring?.())
  }

  getWallCollapseController() {
    return this.wallCollapseController || null
  }

  isClearingWallCollapse() {
    return Boolean(this.wallCollapseController?.isClearing?.())
  }

  getWaterTankController() {
    return this.waterTankController || null
  }

  isClearingWaterTank() {
    return Boolean(this.waterTankController?.isClearing?.())
  }

  getSuspendedMachineryController() {
    return this.suspendedMachineryController || null
  }

  isClearingSuspendedMachinery() {
    return Boolean(this.suspendedMachineryController?.isClearing?.())
  }

  getVentilationDuctController() {
    return this.ventilationDuctController || null
  }

  isClearingVentilationDuct() {
    return Boolean(this.ventilationDuctController?.isClearing?.())
  }

  getMetalCupboardController() {
    return this.metalCupboardController || null
  }

  getElevatedPlatformController() {
    return this.elevatedPlatformController || null
  }

  getPipeCrawlspaceController() {
    return this.pipeCrawlspaceController || null
  }

  getMachineryController() {
    return this.machineryController || null
  }

  getWallAlcoveController() {
    return this.wallAlcoveController || null
  }

  getHeavyCurtainsController() {
    return this.heavyCurtainsController || null
  }

  getFloorHatchController() {
    return this.floorHatchController || null
  }

  getStorageShelvesController() {
    return this.storageShelvesController || null
  }

  handlePrimaryAction(options = null) {
    if (
      this.isDisposed ||
      this.isGameOver ||
      this.isPaused ||
      !this._currentMaze ||
      this.isSpawnSequenceActive() ||
      this.isExtractionSequenceActive() ||
      this.isLevelTransitionActive() ||
      this._arrivalActive
    ) {
      return { handled: false, action: null, reason: this.isDisposed ? 'disposed' : 'blocked' }
    }
    if (
      this.furnitureController?.isActive?.() ||
      this.pipesController?.isActive?.() ||
      this.steamRepairController?.isActive?.() ||
      this.electricalWiringController?.isActive?.() ||
      this.floorGrateController?.isActive?.() ||
      this.wallCollapseController?.isActive?.() ||
      this.waterTankController?.isActive?.() ||
      this.suspendedMachineryController?.isActive?.() ||
      this.ventilationDuctController?.isActive?.() ||
      this.isPlayerTransitioningHidingController()
    ) {
      return { handled: false, action: null, reason: 'already_handling' }
    }
    // Left-click never exits a hiding spot or interacts with outside objects while hidden;
    // exiting hiding is dedicated to right-click (handleSecondaryAction).
    if (
      this.hidingSpotManager?.isPlayerHiding?.() ||
      this.isPlayerInActiveHidingController()
    ) {
      return { handled: false, action: null, reason: 'hiding_requires_secondary' }
    }
    if (this.isFirstPersonCameraSettling()) {
      return { handled: false, action: null, reason: 'camera_settling' }
    }
    if (this.rubbleController?.isActive?.()) {
      return this.rubbleController.tryPickup(options)
    }
    if (this.rubbleController) {
      const rubbleTarget = this.rubbleController.updateTargeting?.(options?.ndc || null)
      if (rubbleTarget?.piece) {
        return this.rubbleController.tryPickup(options)
      }
    }
    if (this.furnitureController) {
      const furnTarget = this.furnitureController.updateTargeting?.(options?.ndc || null)
      if (furnTarget?.hazard) {
        return this.furnitureController.tryStartHandling(options)
      }
    }
    if (this.pipesController) {
      const pipesTarget = this.pipesController.updateTargeting?.(options?.ndc || null)
      if (pipesTarget?.hazard) {
        return this.pipesController.tryGripTarget
          ? this.pipesController.tryGripTarget(options)
          : this.pipesController.tryStartHandling(options)
      }
    }
    if (this.rubbleController) {
      const rubbleRes = this.rubbleController.tryPickup(options)
      if (rubbleRes?.handled) return rubbleRes
    }
    if (this.furnitureController) {
      const furnRes = this.furnitureController.tryStartHandling(options)
      if (furnRes?.handled) return furnRes
    }
    if (this.pipesController) {
      const pipesRes = this.pipesController.tryGripTarget
        ? this.pipesController.tryGripTarget(options)
        : this.pipesController.tryStartHandling(options)
      if (pipesRes?.handled) return pipesRes
    }

    if (this._currentMaze?.exit && !this.hasWon) {
      const playerCell = this.getPlayerGridCell()
      const isAdjacentWalkable = Boolean(
        playerCell &&
          isCellWalkable(playerCell.row, playerCell.col, this._currentMaze) &&
          Math.abs(playerCell.row - this._currentMaze.exit.row) +
            Math.abs(playerCell.col - this._currentMaze.exit.col) <=
            1
      )
      const exitWorld = gridToWorld(
        this._currentMaze.exit.row,
        this._currentMaze.exit.col,
        this._currentMaze
      )
      if (exitWorld && isAdjacentWalkable) {
        const dist = Math.hypot(
          this._playerWorldPos.x - exitWorld.x,
          this._playerWorldPos.z - exitWorld.z
        )
        if (dist <= CELL_SIZE * 0.72) {
          if (this.isExitLocked) {
            this.audioEngine?.onLockedExit?.()
            return { handled: true, action: 'locked_exit' }
          }
          if (
            !this._hasCompletedExtractionThisRun &&
            !this.config?.skipExtractionSequence &&
            this.startExtractionSequence({ forceNotify: true })
          ) {
            return { handled: true, action: 'extract' }
          }
        }
      }
    }

    if (this.hazardManager && !this.hasWon) {
      const hazardRes = this.hazardManager.interactWithHazard(null, {
        playerWorldPos: this._playerWorldPos,
        playerGridCell: this.getPlayerGridCell(),
        maze: this._currentMaze,
        propColliders: this._propCollisionIndex,
        engine: this,
        ndc: options?.ndc || null,
      })
      if (hazardRes.handled) {
        this._syncHazardColliders({ allowPushOut: false })
        const anchor =
          hazardRes.hazard?.getInteractionAnchor?.() || this._playerWorldPos
        if (hazardRes.emitSoundRange > 0) {
          this.emitSound(anchor, hazardRes.emitSoundRange, 0.5)
        }
        if (
          !hazardRes.isRepairing &&
          !hazardRes.isNeutralizing &&
          !hazardRes.isSecuring &&
          !hazardRes.isClearing
        ) {
          this.audioEngine?.onHazardInteraction?.(
            hazardRes.action,
            hazardRes.hazard?.type || null,
            anchor
          )
        }
        this._notifyStealthChange(true)
        return {
          handled: true,
          action: hazardRes.action,
          hazard: hazardRes.hazard,
          isRepairing: Boolean(hazardRes.isRepairing),
          isNeutralizing: Boolean(hazardRes.isNeutralizing),
          isSecuring: Boolean(hazardRes.isSecuring),
          isClearing: Boolean(hazardRes.isClearing),
          interactableKind: 'hazard',
          clearAftermath: hazardRes.clearAftermath,
          emitSoundRange: hazardRes.emitSoundRange,
        }
      }
    }

    if (
      this.hidingSpotManager &&
      !this.hasWon &&
      !this.isHazardBlockingHidingEntry()
    ) {
      const nearestSpot = this.hidingSpotManager.findNearestInteractable(
        this._playerWorldPos,
        this.getPlayerGridCell(),
        { propColliders: this._propCollisionIndex }
      )
      if (nearestSpot) {
        const spotAgent = this.hidingSpotManager.getHidingSpot(nearestSpot.id)
        const denialResult = this._tryHandleHidingDenial(spotAgent || nearestSpot)
        if (denialResult) {
          return denialResult
        }
        const spottedEntering = this._wasPlayerSpottedEnteringHiding(spotAgent || nearestSpot)
        if (
          nearestSpot.type === HIDING_SPOT_TYPES.METAL_CUPBOARD &&
          this.metalCupboardController
        ) {
          const cupboardAgent = this.hidingSpotManager.getHidingSpot(nearestSpot.id)
          return this.metalCupboardController.startEntry(cupboardAgent, {
            spottedEntering,
          })
        }
        if (
          nearestSpot.type === HIDING_SPOT_TYPES.ELEVATED_PLATFORM &&
          this.elevatedPlatformController
        ) {
          const platformAgent = this.hidingSpotManager.getHidingSpot(nearestSpot.id)
          return this.elevatedPlatformController.startEntry(platformAgent, {
            spottedEntering,
          })
        }
        if (
          nearestSpot.type === HIDING_SPOT_TYPES.PIPE_CRAWLSPACE &&
          this.pipeCrawlspaceController
        ) {
          const crawlspaceAgent = this.hidingSpotManager.getHidingSpot(nearestSpot.id)
          return this.pipeCrawlspaceController.startEntry(crawlspaceAgent, {
            spottedEntering,
          })
        }
        if (
          nearestSpot.type === HIDING_SPOT_TYPES.MACHINERY_HIDING &&
          this.machineryController
        ) {
          const machineryAgent = this.hidingSpotManager.getHidingSpot(nearestSpot.id)
          return this.machineryController.startEntry(machineryAgent, {
            spottedEntering,
          })
        }
        if (
          nearestSpot.type === HIDING_SPOT_TYPES.WALL_ALCOVE &&
          this.wallAlcoveController
        ) {
          const alcoveAgent = this.hidingSpotManager.getHidingSpot(nearestSpot.id)
          return this.wallAlcoveController.startEntry(alcoveAgent, {
            spottedEntering,
          })
        }
        if (
          nearestSpot.type === HIDING_SPOT_TYPES.HEAVY_INDUSTRIAL_CURTAINS &&
          this.heavyCurtainsController
        ) {
          const curtainsAgent = this.hidingSpotManager.getHidingSpot(nearestSpot.id)
          return this.heavyCurtainsController.startEntry(curtainsAgent, {
            spottedEntering,
          })
        }
        if (
          nearestSpot.type === HIDING_SPOT_TYPES.STORAGE_SHELVES &&
          this.storageShelvesController
        ) {
          const shelvesAgent = this.hidingSpotManager.getHidingSpot(nearestSpot.id)
          return this.storageShelvesController.startEntry(shelvesAgent, {
            spottedEntering,
          })
        }
        if (
          nearestSpot.type === HIDING_SPOT_TYPES.FLOOR_HATCH &&
          this.floorHatchController
        ) {
          const hatchAgent = this.hidingSpotManager.getHidingSpot(nearestSpot.id)
          return this.floorHatchController.startEntry(hatchAgent, {
            spottedEntering,
          })
        }
        const hidingRes = this.hidingSpotManager.enterSpot(nearestSpot.id, {
          spottedEntering,
        })
        if (hidingRes.handled && hidingRes.action === 'enter') {
          this._syncHidingSpotColliders()
          this._motionSample.moved = false
          this._motionSample.isSprinting = false
          this._motionSample.actualSpeed = 0
          this._isSprintingThisTick = false
          this._isTraversingPipe = false
          this._playerVerticalVelocity = 0
          this._playerGrounded = true

          const anchor = hidingRes.interiorAnchor || this._playerWorldPos
          this._playerWorldPos.x = anchor.x
          this._playerWorldPos.y = anchor.y || 0
          this._playerWorldPos.z = anchor.z

          if (this._playerGroup) {
            this._playerGroup.position.set(
              this._playerWorldPos.x,
              this._playerWorldPos.y,
              this._playerWorldPos.z
            )
            this._playerGroup.rotation.y = hidingRes.outwardYaw
          }

          const activeSpot = this.hidingSpotManager.getActiveSpot()
          if (this.cameraRig) {
            this.cameraRig.setPlayerPosition(
              this._playerWorldPos.x,
              this._playerWorldPos.y,
              this._playerWorldPos.z
            )
            this.cameraRig.setHidingState(activeSpot?.getCameraPose?.() || null)
            this.cameraRig.setLookDirection(hidingRes.outwardYaw, 0)
            this.cameraRig.update(0, { immediate: true })
          }
          this._clearCameraVisibilityHandoff()
          this.syncPlayerVisibility()
          this._syncFlashlightRig()
          this._updateFlashlightShadowCache()

          if (hidingRes.soundRange > 0) {
            this.emitSound(anchor, hidingRes.soundRange, 0.55)
          }
          this.audioEngine?.onHidingInteraction?.(
            'enter',
            hidingRes.spotType || null,
            anchor
          )
          this._notifyStealthChange(true)
          return {
            handled: true,
            action: 'enter',
            interactableKind: 'hiding_spot',
            spot: hidingRes.spot,
            spotType: hidingRes.spotType,
            spottedEntering: Boolean(hidingRes.spottedEntering),
          }
        }
      }
    }

    return { handled: false, action: null, reason: 'no_target' }
  }

  handleSecondaryAction() {
    if (
      this.isDisposed ||
      this.isGameOver ||
      this.isPaused ||
      !this._currentMaze ||
      this.isSpawnSequenceActive() ||
      this.isExtractionSequenceActive() ||
      this.isLevelTransitionActive() ||
      this._arrivalActive
    ) {
      return { handled: false, action: null, reason: this.isDisposed ? 'disposed' : 'blocked' }
    }
    if (this.metalCupboardController?.isActive?.()) {
      return this.metalCupboardController.startExit({ forced: false })
    }
    if (this.elevatedPlatformController?.isActive?.()) {
      return this.elevatedPlatformController.startExit({ forced: false })
    }
    if (this.pipeCrawlspaceController?.isActive?.()) {
      return this.pipeCrawlspaceController.startExit({ forced: false })
    }
    if (this.machineryController?.isActive?.()) {
      return this.machineryController.startExit({ forced: false })
    }
    if (this.wallAlcoveController?.isActive?.()) {
      return this.wallAlcoveController.startExit({ forced: false })
    }
    if (this.heavyCurtainsController?.isActive?.()) {
      return this.heavyCurtainsController.startExit({ forced: false })
    }
    if (this.floorHatchController?.isActive?.()) {
      return this.floorHatchController.startExit({ forced: false })
    }
    if (this.storageShelvesController?.isActive?.()) {
      return this.storageShelvesController.startExit({ forced: false })
    }
    if (this.hidingSpotManager?.isPlayerHiding?.()) {
      const exitRes = this.hidingSpotManager.exitActiveSpot({ forced: false })
      return this._applyHidingExitTransition(exitRes, { forced: false })
    }
    if (this.furnitureController?.isHandling?.() || this.furnitureController?.isActive?.()) {
      return this.furnitureController.tryRelease()
    }
    if (this.pipesController?.isHandling?.() || this.pipesController?.isActive?.()) {
      return this.pipesController.releasePipe
        ? this.pipesController.releasePipe()
        : this.pipesController.tryRelease()
    }
    if (this.rubbleController) {
      const res = this.rubbleController.tryPlace()
      if (res?.handled) return res
    }
    if (this.furnitureController) {
      const res = this.furnitureController.tryRelease()
      if (res?.handled) return res
    }
    if (this.pipesController) {
      const res = this.pipesController.releasePipe
        ? this.pipesController.releasePipe()
        : this.pipesController.tryRelease()
      if (res?.handled) return res
    }
    return { handled: false, action: null, reason: 'not_active' }
  }

  _resetFirstPersonBodyFollowState(options = {}) {
    if (this._fpBodyFollow) {
      this._fpBodyFollow.catchingUp = false
      this._fpBodyFollow.yawDelta = 0
      this._fpBodyFollow.pitch = 0
    }
    if (this._motionSample) {
      this._motionSample.fpLookYawDelta = 0
      this._motionSample.fpLookPitch = 0
    }
    if (
      options?.alignBodyToCamera &&
      this._playerGroup &&
      this.cameraRig &&
      !this.cameraRig.isFreeLookActive?.() &&
      !this.isPlayerInActiveHidingController() &&
      !this.isExtractionSequenceActive()
    ) {
      const lookYaw = this.cameraRig.getLookDirection?.()?.yaw
      if (Number.isFinite(lookYaw)) {
        this._playerGroup.rotation.y = normalizeAngleSigned(lookYaw)
      }
    }
  }

  _isOrdinaryFirstPersonEmbodiedActive() {
    return Boolean(
      !this.isDisposed &&
        this._playerGroup &&
        this.cameraRig &&
        this.cameraRig.getMode?.() === CAMERA_MODES.FIRST_PERSON &&
        !this._getEffectiveThirdPersonPresentation() &&
        this._playerPresentationModeApplied === PLAYER_PRESENTATION_MODES.FP_EMBODIED &&
        this._playerGroup.visible &&
        !this._fpEmbodiedAwaitingSettle &&
        !this.cameraRig.isFreeLookActive?.() &&
        !this.cameraRig.isTransitioning?.() &&
        !this.isSpawnSequenceActive() &&
        !this.isExtractionSequenceActive() &&
        !this._hasCompletedExtractionThisRun &&
        !this._arrivalActive &&
        !this._levelTransitionActive &&
        !this.hidingSpotManager?.isPlayerHiding?.() &&
        !this.isPlayerInActiveHidingController() &&
        !this.isAnyHazardInteractionActive()
    )
  }

  _syncFirstPersonLookMotionSample() {
    if (!this._motionSample) return
    if (!this._isOrdinaryFirstPersonEmbodiedActive()) {
      if (this._fpBodyFollow) {
        this._fpBodyFollow.catchingUp = false
        this._fpBodyFollow.yawDelta = 0
        this._fpBodyFollow.pitch = 0
      }
      this._motionSample.fpLookYawDelta = 0
      this._motionSample.fpLookPitch = 0
      return
    }
    const look = this.cameraRig.getLookDirection?.()
    const lookYaw = Number.isFinite(look?.yaw) ? look.yaw : 0
    const lookPitch = Number.isFinite(look?.pitch) ? look.pitch : 0
    const bodyYaw = Number.isFinite(this._playerGroup?.rotation?.y)
      ? this._playerGroup.rotation.y
      : lookYaw
    const yawDelta = normalizeAngleSigned(lookYaw - bodyYaw)
    if (this._fpBodyFollow) {
      this._fpBodyFollow.yawDelta = yawDelta
      this._fpBodyFollow.pitch = lookPitch
    }
    this._motionSample.fpLookYawDelta = yawDelta
    this._motionSample.fpLookPitch = lookPitch
  }

  _stepFirstPersonBodyFollow(delta = 0, isMoving = false) {
    this._fpBodyFollowSteppedThisFrame = true
    if (!this._isOrdinaryFirstPersonEmbodiedActive()) {
      this._resetFirstPersonBodyFollowState()
      return false
    }

    const safeDt = Number.isFinite(delta) && delta > 0 ? delta : 0
    const look = this.cameraRig.getLookDirection?.()
    const lookYaw = Number.isFinite(look?.yaw) ? look.yaw : 0
    const lookPitch = Number.isFinite(look?.pitch) ? look.pitch : 0
    let bodyYaw = Number.isFinite(this._playerGroup.rotation.y)
      ? normalizeAngleSigned(this._playerGroup.rotation.y)
      : normalizeAngleSigned(lookYaw)
    let yawDelta = normalizeAngleSigned(lookYaw - bodyYaw)

    const configuredDeadzone = Number.isFinite(
      this.config?.fpStationaryYawDeadzoneRad
    )
      ? Math.max(0.1, Math.min(Math.PI * 0.45, this.config.fpStationaryYawDeadzoneRad))
      : FP_STATIONARY_YAW_DEADZONE_RAD

    if (isMoving) {
      if (this._fpBodyFollow) {
        this._fpBodyFollow.catchingUp = false
      }
      if (Math.abs(yawDelta) <= FP_STATIONARY_ALIGN_EPSILON) {
        bodyYaw = normalizeAngleSigned(lookYaw)
        yawDelta = 0
      } else if (safeDt > 0) {
        const reconcileAlpha = 1 - Math.exp(-FP_MOVEMENT_YAW_RECONCILE_RATE * safeDt)
        bodyYaw = normalizeAngleSigned(bodyYaw + yawDelta * reconcileAlpha)
        yawDelta = normalizeAngleSigned(lookYaw - bodyYaw)
        if (Math.abs(yawDelta) <= FP_STATIONARY_ALIGN_EPSILON) {
          bodyYaw = normalizeAngleSigned(lookYaw)
          yawDelta = 0
        }
      }
      this._playerGroup.rotation.y = bodyYaw
    } else {
      if (Math.abs(yawDelta) > configuredDeadzone && this._fpBodyFollow) {
        this._fpBodyFollow.catchingUp = true
      }

      if (this._fpBodyFollow?.catchingUp) {
        if (Math.abs(yawDelta) <= FP_STATIONARY_ALIGN_EPSILON) {
          bodyYaw = normalizeAngleSigned(lookYaw)
          yawDelta = 0
          this._fpBodyFollow.catchingUp = false
        } else if (safeDt > 0) {
          const catchUpAlpha = 1 - Math.exp(-FP_STATIONARY_CATCHUP_RATE * safeDt)
          bodyYaw = normalizeAngleSigned(bodyYaw + yawDelta * catchUpAlpha)
          yawDelta = normalizeAngleSigned(lookYaw - bodyYaw)
          // Prevent extreme fast-turn lag beyond anatomical torso/shoulder twist range
          const maxLag = Math.max(configuredDeadzone + 0.12, FP_STATIONARY_MAX_YAW_LAG_RAD)
          if (Math.abs(yawDelta) > maxLag) {
            bodyYaw = normalizeAngleSigned(
              lookYaw - Math.sign(yawDelta) * maxLag
            )
            yawDelta = normalizeAngleSigned(lookYaw - bodyYaw)
          }
          if (Math.abs(yawDelta) <= FP_STATIONARY_ALIGN_EPSILON) {
            bodyYaw = normalizeAngleSigned(lookYaw)
            yawDelta = 0
            this._fpBodyFollow.catchingUp = false
          }
        }
        this._playerGroup.rotation.y = bodyYaw
      }
    }

    if (this._fpBodyFollow) {
      this._fpBodyFollow.yawDelta = yawDelta
      this._fpBodyFollow.pitch = lookPitch
    }
    if (this._motionSample) {
      this._motionSample.fpLookYawDelta = yawDelta
      this._motionSample.fpLookPitch = lookPitch
    }
    return true
  }

  _clearCameraVisibilityHandoff() {
    this._fpEmbodiedAwaitingSettle = false
    if (!this._cameraVisibilityHandoff) return
    this._cameraVisibilityHandoff.active = false
    this._cameraVisibilityHandoff.fromMode = null
    this._cameraVisibilityHandoff.toMode = null
    this._cameraVisibilityHandoff.postTransitionElapsed = 0
  }

  _getCameraToEyeDistance() {
    if (!this.camera || !this.cameraRig?.getEyeWorldPosition || !this._cameraEyeWorldScratch) {
      return null
    }
    const eyePos = this.cameraRig.getEyeWorldPosition(this._cameraEyeWorldScratch)
    if (!eyePos) return null
    const dx = this.camera.position.x - eyePos.x
    const dy = this.camera.position.y - eyePos.y
    const dz = this.camera.position.z - eyePos.z
    const dist = Math.hypot(dx, dy, dz)
    return Number.isFinite(dist) ? dist : null
  }

  _isShowingFullPlayerDuringFpHandoff() {
    const handoff = this._cameraVisibilityHandoff
    return Boolean(
      handoff?.active &&
        handoff.fromMode === CAMERA_MODES.THIRD_PERSON &&
        handoff.toMode === CAMERA_MODES.FIRST_PERSON &&
        this.cameraRig?.getMode?.() === CAMERA_MODES.FIRST_PERSON
    )
  }

  _isHidingPlayerDuringTpHandoff() {
    const handoff = this._cameraVisibilityHandoff
    return Boolean(
      handoff?.active &&
        handoff.fromMode === CAMERA_MODES.FIRST_PERSON &&
        handoff.toMode === CAMERA_MODES.THIRD_PERSON &&
        this.cameraRig?.getMode?.() === CAMERA_MODES.THIRD_PERSON
    )
  }

  _beginCameraVisibilityHandoff(prevMode, nextMode, immediate = false) {
    if (immediate) {
      this._clearCameraVisibilityHandoff()
      return
    }
    if (!prevMode || !nextMode || prevMode === nextMode) {
      return
    }
    if (
      prevMode === CAMERA_MODES.THIRD_PERSON &&
      nextMode === CAMERA_MODES.FIRST_PERSON
    ) {
      const dist = this._getCameraToEyeDistance()
      if (dist !== null && dist <= CAMERA_TRANSITION_FP_HIDE_DISTANCE) {
        this._clearCameraVisibilityHandoff()
        return
      }
      this._cameraVisibilityHandoff.active = true
      this._cameraVisibilityHandoff.fromMode = CAMERA_MODES.THIRD_PERSON
      this._cameraVisibilityHandoff.toMode = CAMERA_MODES.FIRST_PERSON
      this._cameraVisibilityHandoff.postTransitionElapsed = 0
      return
    }
    if (
      prevMode === CAMERA_MODES.FIRST_PERSON &&
      nextMode === CAMERA_MODES.THIRD_PERSON
    ) {
      const dist = this._getCameraToEyeDistance()
      if (dist !== null && dist >= CAMERA_TRANSITION_TP_SHOW_DISTANCE) {
        this._clearCameraVisibilityHandoff()
        return
      }
      this._cameraVisibilityHandoff.active = true
      this._cameraVisibilityHandoff.fromMode = CAMERA_MODES.FIRST_PERSON
      this._cameraVisibilityHandoff.toMode = CAMERA_MODES.THIRD_PERSON
      this._cameraVisibilityHandoff.postTransitionElapsed = 0
      return
    }
    this._clearCameraVisibilityHandoff()
  }

  _stepCameraVisibilityHandoff(delta = 0) {
    const handoff = this._cameraVisibilityHandoff
    if (!handoff?.active || !this.cameraRig || this.isDisposed) {
      return false
    }
    const currentMode = this.cameraRig.getMode?.()
    if (currentMode !== handoff.toMode) {
      this._clearCameraVisibilityHandoff()
      this._applyPlayerVisibilityState()
      return true
    }

    const safeDt = Number.isFinite(delta) && delta > 0 ? delta : 0
    const isRigTransitioning = Boolean(this.cameraRig.isTransitioning?.())
    if (!isRigTransitioning) {
      handoff.postTransitionElapsed += safeDt
    } else {
      handoff.postTransitionElapsed = 0
    }

    const dist = this._getCameraToEyeDistance()
    const fallbackElapsed =
      !isRigTransitioning &&
      handoff.postTransitionElapsed >= CAMERA_TRANSITION_SETTLE_FALLBACK_SEC
    const completed =
      handoff.toMode === CAMERA_MODES.FIRST_PERSON
        ? (dist !== null && dist <= CAMERA_TRANSITION_FP_HIDE_DISTANCE) ||
          fallbackElapsed
        : handoff.toMode === CAMERA_MODES.THIRD_PERSON
          ? (dist !== null && dist >= CAMERA_TRANSITION_TP_SHOW_DISTANCE) ||
            fallbackElapsed
          : true

    if (completed) {
      this._clearCameraVisibilityHandoff()
      this.syncPlayerVisibility()
      return true
    }

    this._applyPlayerVisibilityState()
    return false
  }

  _getEffectiveThirdPersonPresentation() {
    const isThirdPerson =
      this.cameraRig?.getMode?.() === CAMERA_MODES.THIRD_PERSON
    return (
      (isThirdPerson && !this._isHidingPlayerDuringTpHandoff()) ||
      this._isShowingFullPlayerDuringFpHandoff()
    )
  }

  _getFirstPersonHeadNeckMeshes() {
    if (!this._playerGroup || !this._fpHeadNeckMeshes) {
      return []
    }
    if (this._fpHeadNeckMeshGroupRef === this._playerGroup) {
      return this._fpHeadNeckMeshes
    }
    this._fpHeadNeckMeshes.length = 0
    const rig = this._playerGroup.userData?.rig
    const headPivot = rig?.headPivot || null
    const neckPivot = rig?.neckPivot || null
    if (headPivot || neckPivot) {
      this._playerGroup.traverse((obj) => {
        if (!obj || !obj.isMesh) return
        let cur = obj
        while (cur && cur !== this._playerGroup) {
          if ((headPivot && cur === headPivot) || (neckPivot && cur === neckPivot)) {
            this._fpHeadNeckMeshes.push(obj)
            break
          }
          cur = cur.parent
        }
      })
    }
    this._fpHeadNeckMeshGroupRef = this._playerGroup
    return this._fpHeadNeckMeshes
  }

  _shouldShowFirstPersonSeparatedHead(options = {}) {
    if (
      this.isDisposed ||
      !this._playerGroup ||
      (!options?.ignoreGroupVisibility && !this._playerGroup.visible) ||
      !this.camera ||
      !this.cameraRig ||
      !this._fpHeadCenterWorldScratch ||
      !this._fpCamForwardScratch
    ) {
      return false
    }
    const mode = options?.presentationMode || this._playerPresentationModeApplied
    if (mode !== PLAYER_PRESENTATION_MODES.FP_EMBODIED) {
      return false
    }
    if (
      this.cameraRig.getMode?.() !== CAMERA_MODES.FIRST_PERSON ||
      this._getEffectiveThirdPersonPresentation() ||
      this._fpEmbodiedAwaitingSettle ||
      this.isPlayerConcealedInHiding()
    ) {
      return false
    }
    const headPivot = this._playerGroup.userData?.rig?.headPivot
    if (!headPivot) {
      return false
    }

    this._playerGroup.updateMatrixWorld(true)
    const headCenter = this._fpHeadCenterWorldScratch
      .set(0, FP_HEAD_LOCAL_CENTER_Y, FP_HEAD_LOCAL_CENTER_Z)
      .applyMatrix4(headPivot.matrixWorld)
    const camPos = this.camera.position
    const dx = headCenter.x - camPos.x
    const dy = headCenter.y - camPos.y
    const dz = headCenter.z - camPos.z
    const dist = Math.hypot(dx, dy, dz)
    if (!Number.isFinite(dist)) {
      return false
    }

    const camFwd = this._fpCamForwardScratch
      .set(0, 0, -1)
      .applyQuaternion(this.camera.quaternion)
    const forwardProj = dx * camFwd.x + dy * camFwd.y + dz * camFwd.z
    if (!Number.isFinite(forwardProj)) {
      return false
    }

    const nearClip = Math.max(0.05, Number(this.camera?.near) || DEFAULT_CONFIG.near)
    const hideForward = Math.max(
      FP_HEAD_MIN_SHOW_FORWARD_CLEARANCE - FP_HEAD_HIDE_FORWARD_HYSTERESIS,
      nearClip + FP_HEAD_SKULL_BACK_RADIUS
    )
    const showForward = Math.max(
      FP_HEAD_MIN_SHOW_FORWARD_CLEARANCE,
      hideForward + 0.035
    )
    const hideDist = Math.max(
      FP_HEAD_MIN_SHOW_DISTANCE - FP_HEAD_HIDE_DISTANCE_HYSTERESIS,
      nearClip + FP_HEAD_SKULL_BACK_RADIUS + 0.01
    )
    const showDist = Math.max(
      FP_HEAD_MIN_SHOW_DISTANCE,
      hideDist + 0.025
    )

    if (this._fpEmbodiedHeadVisible) {
      return forwardProj >= hideForward && dist >= hideDist
    }
    return forwardProj >= showForward && dist >= showDist
  }

  _syncFirstPersonHeadVisibility(options = {}) {
    if (
      this.isDisposed ||
      !this._playerGroup ||
      this._playerPresentationModeApplied !== PLAYER_PRESENTATION_MODES.FP_EMBODIED
    ) {
      this._fpEmbodiedHeadVisible = false
      return false
    }

    const nextShowHead = this._shouldShowFirstPersonSeparatedHead()
    if (!options?.force && nextShowHead === this._fpEmbodiedHeadVisible) {
      return nextShowHead
    }

    this._fpEmbodiedHeadVisible = nextShowHead
    const meshes = this._getFirstPersonHeadNeckMeshes()
    for (let i = 0; i < meshes.length; i += 1) {
      const mesh = meshes[i]
      if (!mesh) continue
      mesh.visible = nextShowHead
      mesh.castShadow = false
    }
    return nextShowHead
  }

  _setPlayerPresentationMode(mode) {
    const normalized =
      mode === PLAYER_PRESENTATION_MODES.FP_EMBODIED ||
      mode === PLAYER_PRESENTATION_MODES.FP_INTERACTION_ARMS
        ? mode
        : PLAYER_PRESENTATION_MODES.FULL
    if (this._playerPresentationModeApplied === normalized) return
    const rig = this._playerGroup?.userData?.rig
    if (!rig) return

    const leftArm = rig.leftShoulderPivot || rig.leftArmPivot
    const rightArm = rig.rightShoulderPivot || rig.rightArmPivot
    const headPivot = rig.headPivot
    const neckPivot = rig.neckPivot
    const rearBackpackMeshes = Array.isArray(rig.rearBackpackMeshes)
      ? rig.rearBackpackMeshes
      : rig.backpackRearMesh
        ? [rig.backpackRearMesh]
        : []

    const isInSubtrees = (node, pivotA, pivotB) => {
      if (!pivotA && !pivotB) return false
      let cur = node
      while (cur && cur !== this._playerGroup) {
        if ((pivotA && cur === pivotA) || (pivotB && cur === pivotB)) {
          return true
        }
        cur = cur.parent
      }
      return false
    }

    const isRearBackpackMesh = (node) => {
      for (let i = 0; i < rearBackpackMeshes.length; i += 1) {
        if (rearBackpackMeshes[i] === node) return true
      }
      return false
    }

    const isFull = normalized === PLAYER_PRESENTATION_MODES.FULL
    const isEmbodied = normalized === PLAYER_PRESENTATION_MODES.FP_EMBODIED

    if (!isEmbodied) {
      this._resetFirstPersonHazardClearance({ restorePivot: false })
      this._fpEmbodiedHeadVisible = false
    }

    if (rig.presentationPivot?.position) {
      rig.presentationPivot.position.set(
        0,
        0,
        isEmbodied
          ? FP_EMBODIED_BODY_REAR_OFFSET + (this._fpHazardClearance?.rearCompZ || 0)
          : 0
      )
    }

    const showHeadInEmbodied = isEmbodied
      ? this._shouldShowFirstPersonSeparatedHead({
          presentationMode: normalized,
          ignoreGroupVisibility: true,
        })
      : false
    if (isEmbodied) {
      this._fpEmbodiedHeadVisible = showHeadInEmbodied
    }

    const weaponSocket = rig.rightWeaponSocket || null

    this._playerGroup.traverse((obj) => {
      if (!obj || !obj.isMesh) return
      // Keep the attached TP flare gun & shells exclusively controlled by
      // `_syncWeaponPresentationVisibility()` and `flareGun.setChamberShellVisible`.
      if (weaponSocket && isInSubtrees(obj, weaponSocket, null)) {
        return
      }
      if (obj.userData && obj.userData._originalCastShadow === undefined) {
        obj.userData._originalCastShadow = Boolean(obj.castShadow)
      }
      const baseCastShadow = obj.userData
        ? Boolean(obj.userData._originalCastShadow)
        : true

      if (isFull) {
        obj.visible = true
        obj.castShadow = baseCastShadow
      } else if (isEmbodied) {
        const isHeadOrNeck = isInSubtrees(obj, headPivot, neckPivot)
        obj.visible = isHeadOrNeck
          ? showHeadInEmbodied
          : !isRearBackpackMesh(obj)
        obj.castShadow = false
      } else {
        obj.visible = isInSubtrees(obj, leftArm, rightArm)
        obj.castShadow = false
      }
    })
    this._playerPresentationModeApplied = normalized
    this._fpWorldArmsHidden = false
    this._syncWeaponPresentationVisibility()
  }

  _getWorldBodyArmMeshes() {
    if (!this._playerGroup || !this._fpWorldArmMeshes) {
      return []
    }
    if (this._fpWorldArmMeshGroupRef === this._playerGroup) {
      return this._fpWorldArmMeshes
    }
    this._fpWorldArmMeshes.length = 0
    const rig = this._playerGroup.userData?.rig
    const leftArm = rig?.leftShoulderPivot || rig?.leftArmPivot || null
    const rightArm = rig?.rightShoulderPivot || rig?.rightArmPivot || null
    const weaponSocket = rig?.rightWeaponSocket || null
    if (leftArm || rightArm) {
      this._playerGroup.traverse((obj) => {
        if (!obj || !obj.isMesh) return
        let cur = obj
        let insideArm = false
        let insideWeapon = false
        while (cur && cur !== this._playerGroup) {
          if (weaponSocket && cur === weaponSocket) {
            insideWeapon = true
            break
          }
          if ((leftArm && cur === leftArm) || (rightArm && cur === rightArm)) {
            insideArm = true
            break
          }
          cur = cur.parent
        }
        if (insideArm && !insideWeapon) {
          this._fpWorldArmMeshes.push(obj)
        }
      })
    }
    this._fpWorldArmMeshGroupRef = this._playerGroup
    return this._fpWorldArmMeshes
  }

  _isWeaponVisuallyActive() {
    if (this.isDisposed) return false
    const isActiveSlotOrHolstering =
      this._weaponSlot === WEAPON_SLOTS.FLARE_GUN ||
      this._weaponState === WEAPON_STATES.HOLSTERING
    if (!isActiveSlotOrHolstering) return false
    if (
      this._weaponBlockedByGameplay ||
      this._weaponState === WEAPON_STATES.BLOCKED ||
      this.isGameOver ||
      this.hasWon ||
      this.isSpawnSequenceActive() ||
      this.isExtractionSequenceActive() ||
      this._hasCompletedExtractionThisRun ||
      this._arrivalActive ||
      this._levelTransitionActive ||
      this.isPlayerInActiveHidingController() ||
      this.hidingSpotManager?.isPlayerHiding?.() ||
      this.isAnyHazardInteractionActive()
    ) {
      return false
    }
    return true
  }

  _shouldUseFirstPersonWeaponRig(weaponActive = this._isWeaponVisuallyActive()) {
    if (!weaponActive || !this._fpWeaponRig || !this.cameraRig) return false
    const isFirstPersonMode =
      this.cameraRig.getMode?.() === CAMERA_MODES.FIRST_PERSON
    const effectiveTP = this._getEffectiveThirdPersonPresentation()
    const isCameraTransitioning = Boolean(
      this.cameraRig.isTransitioning?.() || this._cameraVisibilityHandoff?.active
    )
    return Boolean(
      isFirstPersonMode &&
        !effectiveTP &&
        !this._fpEmbodiedAwaitingSettle &&
        !isCameraTransitioning
    )
  }

  _getUnquantizedWeaponTransitionProgress() {
    if (
      (this._weaponState === WEAPON_STATES.DRAWING ||
        this._weaponState === WEAPON_STATES.HOLSTERING) &&
      this._weaponTransitionDuration > 0
    ) {
      return Math.max(
        0,
        Math.min(1, this._weaponTransitionElapsed / this._weaponTransitionDuration)
      )
    }
    return this._weaponSlot === WEAPON_SLOTS.FLARE_GUN ? 1 : 0
  }

  _getUnquantizedWeaponDrawFactor() {
    if (this._weaponState === WEAPON_STATES.DRAWING) {
      const t = this._getUnquantizedWeaponTransitionProgress()
      const inv = 1 - t
      return 1 - inv * inv * inv
    }
    if (this._weaponState === WEAPON_STATES.HOLSTERING) {
      const t = this._getUnquantizedWeaponTransitionProgress()
      return 1 - t * t * (3 - 2 * t)
    }
    if (
      this._weaponState === WEAPON_STATES.READY ||
      this._weaponState === WEAPON_STATES.AIMING ||
      this._weaponState === WEAPON_STATES.RELOADING
    ) {
      return 1
    }
    return 0
  }

  _getUnquantizedWeaponReloadProgress() {
    if (
      this._weaponState === WEAPON_STATES.RELOADING &&
      this._weaponReloadDuration > 0
    ) {
      return Math.max(
        0,
        Math.min(1, this._weaponReloadElapsed / this._weaponReloadDuration)
      )
    }
    return 0
  }

  /**
   * Single authoritative visibility controller coordinating:
   *  - First-person foreground weapon + explorer-arm rig
   *  - World-body arm suppression in FP_EMBODIED (prevents duplicate arms)
   *  - Third-person right-hand Flare Gun attachment
   */
  _syncWeaponPresentationVisibility() {
    if (this.isDisposed) return false
    const weaponActive = this._isWeaponVisuallyActive()
    const effectiveTP = this._getEffectiveThirdPersonPresentation()
    const showFpRig = this._shouldUseFirstPersonWeaponRig(weaponActive)
    const showTpGun = Boolean(
      weaponActive && !showFpRig && effectiveTP && this._playerGroup?.visible
    )

    if (this._fpWeaponRig) {
      this._fpWeaponRig.setVisible(showFpRig)
    }

    const tpGunRoot = this._playerGroup?.userData?.rig?.flareGun?.root || null
    if (tpGunRoot && tpGunRoot.visible !== showTpGun) {
      tpGunRoot.visible = showTpGun
    }

    // Suppress world-body arms while the FP foreground weapon rig is active in
    // FP_EMBODIED so duplicate arms never appear; restore cleanly otherwise.
    const shouldHideWorldArms = Boolean(
      showFpRig &&
        this._playerGroup?.visible &&
        this._playerPresentationModeApplied === PLAYER_PRESENTATION_MODES.FP_EMBODIED
    )
    if (shouldHideWorldArms !== this._fpWorldArmsHidden) {
      const armMeshes = this._getWorldBodyArmMeshes()
      const nextVis = !shouldHideWorldArms
      for (let i = 0; i < armMeshes.length; i += 1) {
        armMeshes[i].visible = nextVis
      }
      this._fpWorldArmsHidden = shouldHideWorldArms
    }

    return showFpRig || showTpGun
  }

  _updateFirstPersonWeaponRig(delta = 0) {
    if (this.isDisposed || !this._fpWeaponRig) return
    const payload = this._fpWeaponPosePayload
    if (!payload) return
    const look = this.cameraRig?.getLookDirection?.() || null
    payload.weaponState = this._weaponState
    payload.transitionProgress = this._getUnquantizedWeaponTransitionProgress()
    payload.aimWeight = this._weaponAimWeight
    payload.recoilWeight = this._weaponRecoilWeight
    payload.chamberLoaded = Boolean(this._weaponChamberLoaded && this.flareAmmo > 0)
    payload.isReloading = this._weaponState === WEAPON_STATES.RELOADING
    payload.reloadProgress = this._getUnquantizedWeaponReloadProgress()
    payload.actualSpeed = this._motionSample?.actualSpeed || 0
    payload.isSprinting = Boolean(this._motionSample?.isSprinting)
    payload.stridePhase = this._playerAnimator?.stridePhase || 0
    payload.cameraYaw = Number.isFinite(look?.yaw) ? look.yaw : 0
    payload.cameraPitch = Number.isFinite(look?.pitch) ? look.pitch : 0
    payload.reducedMotion = Boolean(this.horrorDirector?.reducedMotion)
    this._fpWeaponRig.update(delta, payload)
  }

  _getEffectiveVerticalFov(aspect) {
    const safeAspect = Number.isFinite(aspect) && aspect > 0 ? aspect : 16 / 9
    const baseFov = Number.isFinite(Number(this.config?.fov))
      ? Number(this.config.fov)
      : DEFAULT_CONFIG.fov
    const isFpAdsActive = Boolean(
      this.cameraRig?.getMode?.() === CAMERA_MODES.FIRST_PERSON &&
        !this._getEffectiveThirdPersonPresentation() &&
        !this._fpEmbodiedAwaitingSettle &&
        this._weaponAimWeight > 1e-4 &&
        this._isWeaponVisuallyActive()
    )
    const maxAdsZoomDeg = this.horrorDirector?.reducedMotion ? 1.5 : 5.5
    const effectiveBaseFov = isFpAdsActive
      ? Math.max(MIN_CAMERA_FOV, baseFov - maxAdsZoomDeg * this._weaponAimWeight)
      : baseFov
    return resolveAspectAwareVerticalFov(effectiveBaseFov, safeAspect)
  }

  _syncCameraAimFov() {
    if (this.isDisposed || !this.camera) return false
    const aspect =
      Number.isFinite(this.camera.aspect) && this.camera.aspect > 0
        ? this.camera.aspect
        : 16 / 9
    const nextFov = this._getEffectiveVerticalFov(aspect)
    if (Math.abs(this.camera.fov - nextFov) > 1e-3) {
      this.camera.fov = nextFov
      this.camera.updateProjectionMatrix?.()
      if (this._lastViewportMetrics) {
        this._lastViewportMetrics.fov = nextFov
      }
      return true
    }
    return false
  }

  _applyPlayerVisibilityState() {
    if (this.isDisposed || !this._playerGroup) {
      return false
    }
    const effectiveThirdPersonPresentation =
      this._getEffectiveThirdPersonPresentation()
    const activeSpot = this.hidingSpotManager?.isPlayerHiding?.()
      ? this.hidingSpotManager.getActiveSpot()
      : null
    const hiddenBehindSealedDoors =
      this._levelTransitionActive && this._levelTransitionPhase === 'traveling'
    const isMachineryConcealedTP =
      effectiveThirdPersonPresentation &&
      Boolean(this.machineryController?.isConcealed?.()) &&
      !hiddenBehindSealedDoors
    const isFloorHatchConcealedTP =
      effectiveThirdPersonPresentation &&
      Boolean(this.floorHatchController?.isConcealed?.()) &&
      !hiddenBehindSealedDoors
    const blockedByCover =
      (Boolean(activeSpot?.config?.hidePlayerMesh) &&
        !isMachineryConcealedTP &&
        !isFloorHatchConcealedTP) ||
      hiddenBehindSealedDoors
    if (effectiveThirdPersonPresentation) {
      this._fpEmbodiedAwaitingSettle = false
      this._resetFirstPersonBodyFollowState()
      this._setPlayerPresentationMode(PLAYER_PRESENTATION_MODES.FULL)
      this._playerGroup.visible = !blockedByCover
      this._syncWeaponPresentationVisibility()
      return this._playerGroup.visible
    }

    const isInScriptedSequence = Boolean(
      this.isSpawnSequenceActive() ||
        this.isExtractionSequenceActive() ||
        this._hasCompletedExtractionThisRun ||
        this._arrivalActive ||
        this._levelTransitionActive
    )
    const isHidingDuringTpHandoff = this._isHidingPlayerDuringTpHandoff()
    const showFirstPersonHidingTransitionEmbodied =
      !blockedByCover &&
      !isInScriptedSequence &&
      !isHidingDuringTpHandoff &&
      this.isPlayerTransitioningHidingController()

    if (showFirstPersonHidingTransitionEmbodied) {
      this._fpEmbodiedAwaitingSettle = false
      this._resetFirstPersonBodyFollowState()
      this._setPlayerPresentationMode(PLAYER_PRESENTATION_MODES.FP_EMBODIED)
      this._playerGroup.visible = true
      this._syncFirstPersonHeadVisibility({ force: true })
      this._syncWeaponPresentationVisibility()
      return true
    }

    const isInHidingState = Boolean(
      activeSpot || this.isPlayerInActiveHidingController()
    )
    const canShowFirstPersonEmbodied =
      !blockedByCover &&
      !isInHidingState &&
      !isInScriptedSequence &&
      !isHidingDuringTpHandoff

    if (canShowFirstPersonEmbodied) {
      const camDistToEye = this._getCameraToEyeDistance()
      const isAwaitingEyeSettle = Boolean(
        this.cameraRig?.isTransitioning?.() ||
          (this.cameraRig?.isFirstPersonSettling?.() &&
            camDistToEye !== null &&
            camDistToEye > FP_EMBODIED_SETTLE_MAX_DISTANCE)
      )
      if (isAwaitingEyeSettle) {
        this._fpEmbodiedAwaitingSettle = true
        this._resetFirstPersonBodyFollowState()
        this._setPlayerPresentationMode(PLAYER_PRESENTATION_MODES.FULL)
        this._playerGroup.visible = false
        this._syncWeaponPresentationVisibility()
        return false
      }
      const enteringEmbodied =
        this._playerPresentationModeApplied !==
          PLAYER_PRESENTATION_MODES.FP_EMBODIED || !this._playerGroup.visible
      this._fpEmbodiedAwaitingSettle = false
      this._setPlayerPresentationMode(PLAYER_PRESENTATION_MODES.FP_EMBODIED)
      this._playerGroup.visible = true
      this._syncFirstPersonHeadVisibility({ force: true })
      if (enteringEmbodied || this.isAnyHazardInteractionActive()) {
        this._resetFirstPersonBodyFollowState()
        this._syncFirstPersonLookMotionSample()
      }
      this._syncWeaponPresentationVisibility()
      return true
    }

    this._fpEmbodiedAwaitingSettle = false
    this._resetFirstPersonBodyFollowState()
    this._setPlayerPresentationMode(PLAYER_PRESENTATION_MODES.FULL)
    this._playerGroup.visible = false
    this._syncWeaponPresentationVisibility()
    return false
  }

  syncPlayerVisibility() {
    if (this.isDisposed || !this._playerGroup) {
      return false
    }
    const isThirdPerson = this._getEffectiveThirdPersonPresentation()

    if (
      this.metalCupboardController?.isConcealed?.() ||
      this.metalCupboardController?.getState?.() === 'entering_close_door'
    ) {
      const activeCupboard = this.metalCupboardController.getActiveSpot()
      if (activeCupboard) {
        const isClosing =
          this.metalCupboardController.getState() === 'entering_close_door'
        const targetOpacity = isThirdPerson
          ? isClosing
            ? Math.min(1, this.metalCupboardController.getDoorCutawayOpacity())
            : METAL_CUPBOARD_TP_DOOR_CUTAWAY_OPACITY
          : 1
        this.metalCupboardController._doorCutawayOpacity = targetOpacity
        activeCupboard.setDoorCutawayOpacity(targetOpacity)
      }
    }

    if (
      this.pipeCrawlspaceController?.isConcealed?.() ||
      this.pipeCrawlspaceController?.getState?.() === 'entering_settle'
    ) {
      const activeCrawlspace = this.pipeCrawlspaceController.getActiveSpot()
      if (activeCrawlspace) {
        const isSettling =
          this.pipeCrawlspaceController.getState() === 'entering_settle'
        const targetOpacity = isThirdPerson
          ? isSettling
            ? Math.min(1, this.pipeCrawlspaceController.getCurtainCutawayOpacity())
            : PIPE_CRAWLSPACE_TP_CURTAIN_CUTAWAY_OPACITY
          : 1
        this.pipeCrawlspaceController._curtainCutawayOpacity = targetOpacity
        activeCrawlspace.setCurtainCutawayOpacity(targetOpacity)
      }
    }

    if (
      this.heavyCurtainsController?.isConcealed?.() ||
      this.heavyCurtainsController?.isTransitioning?.()
    ) {
      const activeCurtains = this.heavyCurtainsController.getActiveSpot()
      if (activeCurtains) {
        const isTransitioning = this.heavyCurtainsController.isTransitioning()
        const targetOpacity = isThirdPerson
          ? isTransitioning
            ? Math.min(1, this.heavyCurtainsController.getCutawayOpacity())
            : HEAVY_CURTAINS_TP_CUTAWAY_OPACITY
          : 1
        this.heavyCurtainsController._cutawayOpacity = targetOpacity
        activeCurtains.setCurtainCutawayOpacity(targetOpacity)
      }
    }

    if (
      this.machineryController?.isConcealed?.() ||
      this.machineryController?.getState?.() === 'entering_close_door'
    ) {
      const activeMachinery = this.machineryController.getActiveSpot()
      if (activeMachinery) {
        const isClosing =
          this.machineryController.getState() === 'entering_close_door'
        const targetOpacity = isThirdPerson
          ? isClosing
            ? Math.min(1, this.machineryController.getDoorCutawayOpacity())
            : MACHINERY_TP_DOOR_CUTAWAY_OPACITY
          : 1
        this.machineryController._doorCutawayOpacity = targetOpacity
        activeMachinery.setDoorCutawayOpacity(targetOpacity)
      }
    }

    if (
      this.floorHatchController?.isConcealed?.() ||
      this.floorHatchController?.getState?.() === 'entering_close_hatch' ||
      this.floorHatchController?.getState?.() === 'exiting_prepare' ||
      this.floorHatchController?.getState?.() === 'exiting_open_hatch'
    ) {
      this.floorHatchController.syncCameraModeState({ immediate: false })
      const activeHatch = this.floorHatchController.getActiveSpot()
      if (activeHatch) {
        const fhState = this.floorHatchController.getState()
        const isFloorHatchTp =
          (this.cameraRig?.getMode?.() || this.getCameraMode?.()) ===
          CAMERA_MODES.THIRD_PERSON
        const isTransitionCutaway =
          fhState === 'entering_close_hatch' ||
          fhState === 'exiting_open_hatch'
        const targetOpacity = isFloorHatchTp
          ? isTransitionCutaway
            ? Math.min(1, this.floorHatchController.getDoorCutawayOpacity())
            : FLOOR_HATCH_TP_CUTAWAY_OPACITY
          : 1
        this.floorHatchController._cutawayOpacity = targetOpacity
        activeHatch.setDoorCutawayOpacity(targetOpacity)
      }
    }

    if (this.storageShelvesController?.isActive?.()) {
      const activeShelves = this.storageShelvesController.getActiveSpot()
      if (activeShelves) {
        const ssState = this.storageShelvesController.getState()
        const needsCutaway =
          ssState === 'entering_step_in' ||
          ssState === 'entering_tuck' ||
          ssState === 'entering_settle' ||
          ssState === 'concealed' ||
          ssState === 'exiting_prepare' ||
          ssState === 'exiting_sweep_tarp' ||
          ssState === 'exiting_emerge'
        const targetOpacity =
          isThirdPerson && needsCutaway
            ? ssState === 'concealed' ||
              ssState === 'entering_tuck' ||
              ssState === 'entering_settle' ||
              ssState === 'exiting_prepare'
              ? STORAGE_SHELVES_TP_CUTAWAY_OPACITY
              : Math.min(1, this.storageShelvesController.getDoorCutawayOpacity())
            : 1
        this.storageShelvesController._cutawayOpacity = targetOpacity
        activeShelves.setDoorCutawayOpacity(targetOpacity)
        activeShelves.setExternalDoorOpenProgress(
          this.storageShelvesController.getTarpOpenProgress()
        )
      }
    }

    return this._applyPlayerVisibilityState()
  }

  clearPlayer() {
    this._clearCameraVisibilityHandoff()
    this._resetFirstPersonBodyFollowState()
    this._resetFirstPersonHazardClearance({ restorePivot: false })
    this._playerPresentationModeApplied = null
    this._fpEmbodiedHeadVisible = false
    if (this._fpHeadNeckMeshes) {
      this._fpHeadNeckMeshes.length = 0
    }
    this._fpHeadNeckMeshGroupRef = null
    if (this._playerAnimator) {
      this._playerAnimator.setPlayerGroup(null)
    }
    if (this._playerGroup) {
      disposePlayer(this._playerGroup)
      this._playerGroup = null
    }
    this._playerWorldPos.x = 0
    this._playerWorldPos.y = 0
    this._playerWorldPos.z = 0
    this._lastGridCell = null
    this._motionSample.moved = false
    this._motionSample.isSprinting = false
    this._motionSample.actualSpeed = 0
  }

  getHealth() {
    return {
      health: this.health,
      maxHealth: this.maxHealth,
      isGameOver: this.isGameOver,
      isImmune: this.damageImmunityTimer > 0,
      immunityRemaining: this.damageImmunityTimer,
    }
  }

  setHealth(nextHealth) {
    if (this.isDisposed) return this.health
    const clamped = Math.max(0, Math.min(this.maxHealth, Number(nextHealth) || 0))
    this.health = clamped
    if (this.health <= 0 && !this.isGameOver) {
      this.isGameOver = true
      this._syncCeilingLights(this._devBrightnessOverride ? 1 : null, {
        advanceOutage: false,
      })
      this.rubbleController?.reset?.()
      this.furnitureController?.reset?.()
      this.pipesController?.reset?.()
      this.steamRepairController?.reset?.()
      this.electricalWiringController?.reset?.()
      this.floorGrateController?.reset?.()
      this.wallCollapseController?.reset?.()
      this.waterTankController?.reset?.()
      this.suspendedMachineryController?.reset?.()
      this.ventilationDuctController?.reset?.()
      this.metalCupboardController?.reset?.()
      this.elevatedPlatformController?.reset?.()
      this.pipeCrawlspaceController?.reset?.()
      this.machineryController?.reset?.()
      this.wallAlcoveController?.reset?.()
      this.heavyCurtainsController?.reset?.()
      this.floorHatchController?.reset?.()
      this.storageShelvesController?.reset?.()
      if (this._motionSample) {
        this._motionSample.electricalNeutralize = null
        this._motionSample.floorGrate = null
        this._motionSample.wallCollapse = null
        this._motionSample.waterTank = null
        this._motionSample.suspendedMachinery = null
        this._motionSample.ventilationDuct = null
        this._motionSample.metalCupboard = null
        this._motionSample.elevatedPlatform = null
        this._motionSample.pipeCrawlspace = null
        this._motionSample.machinery = null
        this._motionSample.wallAlcove = null
        this._motionSample.heavyCurtains = null
        this._motionSample.floorHatch = null
        this._motionSample.storageShelves = null
      }
      this.forceHolsterWeapon('game_over', { markBlocked: true })
      this._playerAnimator?.reset?.()
      this._activeHorrorEventType = null
      this._activeEffects = null
      this._syncSpiritLanternLighting(0, { immediate: true })
      this.enemyManager?.clearTemporaryEffects?.()
      this.audioEngine?.onGameOver()
      this.horrorDirector?.onGameOver()
      this.syncPlayerVisibility()
      this._notifyStealthChange(true)
      this._onGameOver?.({})
    } else if (this.health > 0) {
      this.isGameOver = false
      this._deathVocalPlayed = false
    }
    return this.health
  }

  resetCombat(options = {}) {
    if (options?.restartSpawnSequence) {
      // Handled below after combat state is reset
    } else if (!options?.preserveSpawnSequence) {
      this.cancelSpawnSequence({ syncYaw: false })
    }
    if (!options?.preserveExtractionSequence) {
      this.cancelExtractionSequence()
      this._hasCompletedExtractionThisRun = false
      if (this._exitGateGroup) {
        setExitGateState(this._exitGateGroup, this.isExitLocked, { animate: false })
      }
    }
    this._activeHorrorEventType = null
    this._activeEffects = null
    this._handledEchoPulseIds.clear()
    this._collectedAttractedIds.clear()
    this._activeRejectedContactIds.clear()
    this._frameRejectedContactIds.clear()
    this._syncSpiritLanternLighting(0, { immediate: true })
    this._soundEvent = null
    this._soundTimer = 0
    this.health = this.maxHealth
    this.isGameOver = false
    this._deathVocalPlayed = false
    this.hasWon = false
    this.audioEngine?.setHasWon?.(false)
    this.damageImmunityTimer = 0
    this._hazardSlowdownMultiplier = 1.0
    this._hazardSlowdownTimer = 0
    this.damageFeedbackTimer = 0
    this.cameraShakeIntensity = 0
    this.stamina = this.maxStamina
    this.recoveryDelayTimer = 0
    this.isExhausted = false
    this._isSprintingThisTick = false
    this.flashlightActive = false
    this.battery = this.maxBattery
    if (this.spotlight) {
      this.spotlight.visible = true
      this.spotlight.intensity = 0
    }
    this._updateFlashlightShadowCache()
    this._onFlashlightChange?.(false)
    this._clearFlareProjectiles()
    if (options?.resetWeaponChamber) {
      this.resetWeaponForNewRun()
    } else {
      this.forceHolsterWeapon('combat_reset', { markBlocked: false })
    }
    this._pendingRestoredIncapacitatedEnemies = null
    this.cameraRig?.setShakePitch?.(0)
    this.cameraRig?.setShakeRoll?.(0)
    if (Number.isFinite(this._currentInitialYaw)) {
      this.cameraRig?.setLookDirection(this._currentInitialYaw, 0)
    }
    this.cameraRig?.update(0, { immediate: true })
    this._clearCameraVisibilityHandoff()
    this.rubbleController?.reset?.()
    this.furnitureController?.reset?.()
    this.pipesController?.reset?.()
    this.steamRepairController?.reset?.()
    this.electricalWiringController?.reset?.()
    this.floorGrateController?.reset?.()
    this.wallCollapseController?.reset?.()
    this.waterTankController?.reset?.()
    this.suspendedMachineryController?.reset?.()
    this.ventilationDuctController?.reset?.()
    this.metalCupboardController?.reset?.()
    this.elevatedPlatformController?.reset?.()
    this.pipeCrawlspaceController?.reset?.()
    this.machineryController?.reset?.()
    this.wallAlcoveController?.reset?.()
    this.heavyCurtainsController?.reset?.()
    this.floorHatchController?.reset?.()
    this.storageShelvesController?.reset?.()
    if (this._motionSample) {
      this._motionSample.electricalNeutralize = null
      this._motionSample.floorGrate = null
      this._motionSample.wallCollapse = null
      this._motionSample.waterTank = null
      this._motionSample.suspendedMachinery = null
      this._motionSample.ventilationDuct = null
      this._motionSample.metalCupboard = null
      this._motionSample.elevatedPlatform = null
      this._motionSample.pipeCrawlspace = null
      this._motionSample.machinery = null
      this._motionSample.wallAlcove = null
      this._motionSample.heavyCurtains = null
      this._motionSample.floorHatch = null
      this._motionSample.storageShelves = null
    }
    this._playerAnimator?.clearElectricalNeutralizeState?.()
    this._playerAnimator?.clearFloorGrateState?.()
    this._playerAnimator?.clearWallCollapseState?.()
    this._playerAnimator?.clearFloorHatchState?.()
    this._playerAnimator?.clearWaterTankState?.()
    this._playerAnimator?.clearSuspendedMachineryState?.()
    this._playerAnimator?.clearVentilationDuctState?.()
    this._playerAnimator?.clearMetalCupboardState?.()
    this._playerAnimator?.clearElevatedPlatformState?.()
    this._playerAnimator?.clearPipeCrawlspaceState?.()
    this._playerAnimator?.clearMachineryState?.()
    this._playerAnimator?.clearWallAlcoveState?.()
    this._playerAnimator?.clearHeavyCurtainsState?.()
    this._playerAnimator?.clearStorageShelvesState?.()
    this.enemyManager?.resetEnemyStates()
    this._syncIncapacitatedEnemiesToHud(true)
    this.hazardManager?.resetHazardStates()
    this.hidingSpotManager?.resetStates()
    this.cameraRig?.clearHidingState?.()
    this._syncHazardColliders({ allowPushOut: false })
    this._syncHidingSpotColliders()
    const preserveElevatorQueue = Boolean(
      options?.preserveSpawnSequence && !options?.restartSpawnSequence
    )
    this.audioEngine?.reset({ preserveElevatorQueue })
    this.horrorDirector?.reset()
    this.horrorDirector?.setPaused(Boolean(this.isPaused))
    this._resetPlayerVerticalState()
    this._playerWorldPos.y = getElevatorFloorHeightAtWorld(
      this._playerWorldPos.x,
      this._playerWorldPos.z,
      this._currentMaze
    )
    if (this._playerGroup) {
      this._playerGroup.position.y = this._playerWorldPos.y
    }
    this.cameraRig?.setPlayerPosition?.(
      this._playerWorldPos.x,
      this._playerWorldPos.y,
      this._playerWorldPos.z
    )
    this.syncPlayerVisibility()
    this._notifyStealthChange(true)
    if (options?.restartSpawnSequence && this._currentMaze) {
      this.restartSpawnSequence()
    } else if (options?.resetPlayerPosition && this._currentMaze) {
      this._resetPlayerPositionToMazeStart({
        resetCamera: options?.resetCamera !== false,
      })
    }
  }

  _resetPlayerPositionToMazeStart(options = {}) {
    const maze = this._currentMaze
    if (!maze?.start) return false
    const startWorld = gridToWorld(maze.start.row, maze.start.col, maze)
    if (!startWorld) return false
    const spawnY = getElevatorFloorHeightAtWorld(startWorld.x, startWorld.z, maze)
    const initialYaw = Number.isFinite(this._currentInitialYaw)
      ? this._currentInitialYaw
      : 0

    this._playerWorldPos.x = startWorld.x
    this._playerWorldPos.y = spawnY
    this._playerWorldPos.z = startWorld.z
    this._lastGridCell = { row: maze.start.row, col: maze.start.col }
    if (this._motionSample) {
      this._motionSample.moved = false
      this._motionSample.isSprinting = false
      this._motionSample.actualSpeed = 0
    }
    this._isSprintingThisTick = false
    this._playerAnimator?.reset()

    if (this.cameraRig) {
      this.cameraRig.setPlayerPosition(startWorld.x, spawnY, startWorld.z)
      if (options?.resetCamera !== false) {
        this.cameraRig.setLookDirection(initialYaw, 0)
      }
      this.cameraRig.snap()
    }
    this._clearCameraVisibilityHandoff()
    this._resetFirstPersonBodyFollowState()

    if (this._playerGroup) {
      positionPlayerAtWorld(
        this._playerGroup,
        startWorld.x,
        spawnY,
        startWorld.z,
        initialYaw
      )
    }

    this.syncPlayerVisibility()
    this._syncFlashlightRig()
    this._updateFlashlightShadowCache()
    return true
  }

  _syncFlashlightRig() {
    if (this.isDisposed || !this.spotlight || !this.spotlightTarget) {
      return
    }

    const look = this.cameraRig?.getLookDirection?.() ?? { yaw: 0, pitch: 0 }
    const activeSpot = this.hidingSpotManager?.isPlayerHiding?.()
      ? this.hidingSpotManager.getActiveSpot()
      : null

    if (this._getEffectiveThirdPersonPresentation() && this.flashlightRig) {
      if (this.spotlight.parent !== this.flashlightRig) {
        this.flashlightRig.add(this.spotlight)
      }
      if (this.spotlightTarget.parent !== this.flashlightRig) {
        this.flashlightRig.add(this.spotlightTarget)
      }
      const flashlightHeight = activeSpot
        ? Math.max(0.68, activeSpot.config?.cameraPose?.eyeHeight ?? 1.25)
        : 1.35
      this.flashlightRig.position.set(
        this._playerWorldPos.x,
        this._playerWorldPos.y + flashlightHeight,
        this._playerWorldPos.z
      )
      this.flashlightRig.rotation.set(look.pitch, look.yaw, 0, 'YXZ')
      this.spotlight.position.set(0, 0, -0.45)
      this.spotlightTarget.position.set(0, 0, -12.45)
      this.flashlightRig.updateMatrixWorld(true)
    } else if (this.camera) {
      if (this.spotlight.parent !== this.camera) {
        this.camera.add(this.spotlight)
      }
      if (this.spotlightTarget.parent !== this.camera) {
        this.camera.add(this.spotlightTarget)
      }
      this.spotlight.position.set(0, -0.05, 0)
      this.spotlightTarget.position.set(0, -0.05, -12)
      this.camera.updateMatrixWorld(true)
    }
  }

  toggleFlashlight() {
    if (this.isDisposed || this.isGameOver || this.hasWon) return false
    this.flashlightActive = !this.flashlightActive
    this._syncFlashlightRig()
    if (this.spotlight) {
      const isLit = Boolean(
        this.flashlightActive && this.battery > 0 && !this.isGameOver && !this.hasWon
      )
      this.spotlight.visible = true
      this.spotlight.intensity = isLit ? ACTIVE_FLASHLIGHT_INTENSITY : 0
    }
    this._updateFlashlightShadowCache()
    this.audioEngine?.onFlashlightToggle(this.flashlightActive)
    this._onFlashlightChange?.(this.flashlightActive)
    return this.flashlightActive
  }

  setDevBrightnessOverride(enabled) {
    if (this.isDisposed) return false
    const allowed = Boolean(this.isSandboxMode && !isProductionEnvironment())
    const nextVal = allowed ? Boolean(enabled) : false
    const prevVal = Boolean(this._devBrightnessOverride)
    if (!nextVal && !prevVal && !this._savedLightingState) {
      return false
    }
    this._devBrightnessOverride = nextVal
    this.horrorDirector?.setLightEffectsSuppressed?.(nextVal)
    this._applyDevBrightnessState()
    if (!nextVal && prevVal && (this._activeEffects?.spiritLanternRemainingMs || 0) > 0) {
      this._syncSpiritLanternLighting(0, { immediate: true })
    }
    this._syncCeilingLights(nextVal ? 1 : null)
    if (this._environment) {
      stepEnvironmentAtmosphere(this._environment, this._elapsedSec, {
        reducedMotion: Boolean(this.horrorDirector?.reducedMotion),
        lightScale: nextVal ? 1 : undefined,
      })
    }
    if (this.isPaused) {
      this.renderFrame()
    }
    return this._devBrightnessOverride
  }

  getDevBrightnessOverride() {
    return Boolean(
      this._devBrightnessOverride &&
        this.isSandboxMode &&
        !isProductionEnvironment()
    )
  }

  _applyDevBrightnessState() {
    if (this.isDisposed || !this._environment?.lights) return
    const env = this._environment
    const lights = env.lights
    const cfg = env.config || DEFAULT_ENVIRONMENT_CONFIG
    const fog = env.fog

    if (this._devBrightnessOverride && this.isSandboxMode && !isProductionEnvironment()) {
      if (!this._savedLightingState) {
        this._savedLightingState = {
          ambientIntensity: lights.ambientLight ? lights.ambientLight.intensity : cfg.ambientIntensity,
          ambientColor: lights.ambientLight ? lights.ambientLight.color.getHex() : cfg.ambientColor,
          hemiIntensity: lights.hemiLight ? lights.hemiLight.intensity : cfg.hemiIntensity,
          hemiSkyColor: lights.hemiLight ? lights.hemiLight.color.getHex() : cfg.hemiSkyColor,
          hemiGroundColor: lights.hemiLight ? lights.hemiLight.groundColor.getHex() : cfg.hemiGroundColor,
          directionalIntensity: lights.directionalLight ? lights.directionalLight.intensity : cfg.directionalIntensity,
          directionalColor: lights.directionalLight ? lights.directionalLight.color.getHex() : cfg.directionalColor,
          fillIntensity: lights.fillLight ? lights.fillLight.intensity : (cfg.fillIntensity ?? 0),
          fillColor: lights.fillLight ? lights.fillLight.color.getHex() : (cfg.fillColor ?? 0x475569),
          fogDensity: fog?.isFogExp2 ? fog.density : (cfg.fogDensity ?? null),
          environmentIntensity: Number.isFinite(this.scene?.environmentIntensity)
            ? this.scene.environmentIntensity
            : 0.13,
          exposure: this.renderer ? this.renderer.toneMappingExposure : this.config.toneMappingExposure,
        }
      }

      // Broad neutral utility illumination so corridors, corners, props, enemies, and hiding spots read cleanly without color shift
      if (lights.ambientLight) {
        lights.ambientLight.intensity = 1.72
        lights.ambientLight.color.setHex(0xcbd5e1)
      }

      // Balanced sky and ground bounce light to illuminate ceilings, soffits, vertical walls, and floors evenly
      if (lights.hemiLight) {
        lights.hemiLight.intensity = 1.58
        lights.hemiLight.color.setHex(0xdbeafe)
        lights.hemiLight.groundColor.setHex(0x64748b)
      }

      // Key and opposite fill directional lights preserve normal definition and visual contrast without harsh blowout
      if (lights.directionalLight) {
        lights.directionalLight.intensity = 1.15
        lights.directionalLight.color.setHex(0xf1f5f9)
      }
      if (lights.fillLight) {
        lights.fillLight.intensity = 0.85
        lights.fillLight.color.setHex(0xcbd5e1)
      }

      // Lift IBL environment reflections so metallic machinery, grates, hiding spots, and dark crevices show material detail
      if (this.scene) {
        const baseEnvIntensity = Number.isFinite(this._savedLightingState?.environmentIntensity)
          ? this._savedLightingState.environmentIntensity
          : 0.13
        this.scene.environmentIntensity = Math.max(baseEnvIntensity, 0.62)
      }

      // Reduce fog density enough for full-facility visibility and automatic bypass of fog distance culling
      if (fog?.isFogExp2 && Number.isFinite(cfg?.fogDensity)) {
        fog.density = Math.min(cfg.fogDensity * 0.08, 0.00075)
      }

      // Gentle exposure bump for inspectability without clipping whites or washing out textures
      if (this.renderer && Number.isFinite(this.config?.toneMappingExposure)) {
        const baseExposure = Number.isFinite(this._savedLightingState?.exposure)
          ? this._savedLightingState.exposure
          : this.config.toneMappingExposure
        this.renderer.toneMappingExposure = Math.max(1.42, baseExposure * 1.14)
      }
    } else {
      // Restore original lighting precisely
      if (this._savedLightingState) {
        const saved = this._savedLightingState
        if (lights.ambientLight) {
          lights.ambientLight.intensity = saved.ambientIntensity
          lights.ambientLight.color.setHex(saved.ambientColor)
        }
        if (lights.hemiLight) {
          lights.hemiLight.intensity = saved.hemiIntensity
          lights.hemiLight.color.setHex(saved.hemiSkyColor)
          lights.hemiLight.groundColor.setHex(saved.hemiGroundColor)
        }
        if (lights.directionalLight) {
          lights.directionalLight.intensity = saved.directionalIntensity
          if (Number.isFinite(saved.directionalColor)) {
            lights.directionalLight.color.setHex(saved.directionalColor)
          }
        }
        if (lights.fillLight) {
          lights.fillLight.intensity = saved.fillIntensity
          if (Number.isFinite(saved.fillColor)) {
            lights.fillLight.color.setHex(saved.fillColor)
          }
        }
        if (fog?.isFogExp2 && Number.isFinite(saved.fogDensity)) {
          fog.density = saved.fogDensity
        }
        if (this.scene && Number.isFinite(saved.environmentIntensity)) {
          this.scene.environmentIntensity = saved.environmentIntensity
        }
        if (this.renderer && Number.isFinite(saved.exposure)) {
          this.renderer.toneMappingExposure = saved.exposure
        }
        this._savedLightingState = null
      } else if (cfg) {
        if (lights.ambientLight) {
          lights.ambientLight.intensity = cfg.ambientIntensity
          lights.ambientLight.color.setHex(cfg.ambientColor)
        }
        if (lights.hemiLight) {
          lights.hemiLight.intensity = cfg.hemiIntensity
          lights.hemiLight.color.setHex(cfg.hemiSkyColor)
          lights.hemiLight.groundColor.setHex(cfg.hemiGroundColor)
        }
        if (lights.directionalLight) {
          lights.directionalLight.intensity = cfg.directionalIntensity
          lights.directionalLight.color.setHex(cfg.directionalColor)
        }
        if (lights.fillLight) {
          lights.fillLight.intensity = cfg.fillIntensity ?? 0
          lights.fillLight.color.setHex(cfg.fillColor ?? 0x475569)
        }
        if (fog?.isFogExp2 && Number.isFinite(cfg.fogDensity)) {
          fog.density = cfg.fogDensity
        }
        if (this.scene) {
          this.scene.environmentIntensity = 0.13
        }
        if (this.renderer && Number.isFinite(this.config?.toneMappingExposure)) {
          this.renderer.toneMappingExposure = this.config.toneMappingExposure
        }
      }
    }
  }

  setBattery(nextBattery) {
    if (this.isDisposed) return this.battery
    const raw = Number(nextBattery)
    const clamped = Math.max(
      0,
      Math.min(this.maxBattery, Number.isFinite(raw) ? raw : this.battery)
    )
    this.battery = clamped
    if (this.battery <= 0 && this.flashlightActive) {
      this.flashlightActive = false
      this.audioEngine?.onFlashlightToggle(false)
      this._onFlashlightChange?.(false)
    }
    if (this.spotlight) {
      const lit = Boolean(
        this.flashlightActive && this.battery > 0 && !this.isGameOver && !this.hasWon
      )
      this.spotlight.visible = true
      this.spotlight.intensity = lit ? ACTIVE_FLASHLIGHT_INTENSITY : 0
    }
    this._updateFlashlightShadowCache()
    return this.battery
  }

  restoreBattery(amount) {
    if (this.isDisposed) return this.battery
    const delta = Math.max(0, Number(amount) || 0)
    return this.setBattery(this.battery + delta)
  }

  getFlashlightState() {
    return {
      active: this.flashlightActive,
      battery: this.battery,
      maxBattery: this.maxBattery,
    }
  }

  getStaminaState() {
    return {
      stamina: this.stamina,
      maxStamina: this.maxStamina,
      isExhausted: this.isExhausted,
    }
  }

  setOnFlareStateChange(callback) {
    this._onFlareStateChange = typeof callback === 'function' ? callback : null
  }

  setOnWeaponStateChange(callback) {
    this._onWeaponStateChange = typeof callback === 'function' ? callback : null
    if (this._onWeaponStateChange) {
      this._syncWeaponStateToHud(true)
    }
  }

  setFlareAmmo(nextAmmo, nextMaxAmmo = this.maxFlareAmmo, options = null) {
    if (this.isDisposed) return this.flareAmmo
    const cap = resolveFlareAmmoCap(nextMaxAmmo ?? this.maxFlareAmmo ?? MAX_FLARE_AMMO)
    this.maxFlareAmmo = cap
    this.flareAmmo = normalizeFlareAmmo(nextAmmo, cap, this.flareAmmo)
    if (options?.resetChamber) {
      if (this._weaponState === WEAPON_STATES.RELOADING) {
        this._cancelFlareReload('run_reset')
        this._weaponState =
          this._weaponSlot === WEAPON_SLOTS.FLARE_GUN
            ? WEAPON_STATES.READY
            : WEAPON_STATES.EMPTY_HANDS
      }
      this._weaponChamberLoaded = this.flareAmmo > 0
      this._resetWeaponReloadVisuals()
    } else if (typeof options?.chamberLoaded === 'boolean') {
      if (options?.cancelReload && this._weaponState === WEAPON_STATES.RELOADING) {
        this._cancelFlareReload('state_sync')
        this._weaponState =
          this._weaponSlot === WEAPON_SLOTS.FLARE_GUN
            ? WEAPON_STATES.READY
            : WEAPON_STATES.EMPTY_HANDS
      }
      this._weaponChamberLoaded = options.chamberLoaded && this.flareAmmo > 0
      if (this._weaponState !== WEAPON_STATES.RELOADING) {
        this._resetWeaponReloadVisuals()
      }
    } else if (this.flareAmmo <= 0) {
      this._weaponChamberLoaded = false
      if (this._weaponState === WEAPON_STATES.RELOADING) {
        this._cancelFlareReload('ammo_empty')
        this._weaponState =
          this._weaponSlot === WEAPON_SLOTS.FLARE_GUN
            ? WEAPON_STATES.READY
            : WEAPON_STATES.EMPTY_HANDS
      }
      this._resetWeaponReloadVisuals()
    }
    this._syncWeaponStateToHud(false)
    return this.flareAmmo
  }

  _resetWeaponReloadVisuals() {
    const chamberLoaded = Boolean(this._weaponChamberLoaded && this.flareAmmo > 0)
    this._fpWeaponRig?.flareGun?.resetReloadVisuals?.(chamberLoaded)
    this._playerGroup?.userData?.rig?.flareGun?.resetReloadVisuals?.(chamberLoaded)
  }

  getFlareAmmo() {
    return {
      flareAmmo: this.flareAmmo,
      maxFlareAmmo: this.maxFlareAmmo,
      chamberLoaded: Boolean(this._weaponChamberLoaded && this.flareAmmo > 0),
      reserveAmmo: computeFlareReserveAmmo(this.flareAmmo, this._weaponChamberLoaded),
    }
  }

  getEquippedWeaponSlot() {
    return this._weaponSlot
  }

  isWeaponGameplayBlocked() {
    return Boolean(
      this.isDisposed ||
        !this._currentMaze ||
        !this.scene ||
        this.isGameOver ||
        this.hasWon ||
        this.isSpawnSequenceActive() ||
        this.isExtractionSequenceActive() ||
        this.isLevelTransitionActive() ||
        this._arrivalActive ||
        this.hidingSpotManager?.isPlayerHiding?.() ||
        this.isPlayerInActiveHidingController() ||
        this.isPlayerTransitioningHidingController() ||
        this.isFirstPersonCameraSettling() ||
        this.isAnyHazardInteractionActive() ||
        this.isCarryingHazardObject()
    )
  }

  isWeaponSelectionBlocked() {
    return Boolean(this.isPaused || this.isWeaponGameplayBlocked())
  }

  getWeaponState() {
    this._updateWeaponSnapshotInPlace()
    return { ...this._weaponStateSnapshot }
  }

  _updateWeaponSnapshotInPlace() {
    const snap = this._weaponStateSnapshot
    const chamberLoaded = Boolean(this._weaponChamberLoaded && this.flareAmmo > 0)
    const reserveAmmo = computeFlareReserveAmmo(this.flareAmmo, chamberLoaded)
    const isDrawing = this._weaponState === WEAPON_STATES.DRAWING
    const isHolstering = this._weaponState === WEAPON_STATES.HOLSTERING
    const isReloading = this._weaponState === WEAPON_STATES.RELOADING
    const isAiming = this._weaponState === WEAPON_STATES.AIMING
    const isBlocked =
      this._weaponState === WEAPON_STATES.BLOCKED || this._weaponBlockedByGameplay
    const rawTransitionProgress =
      (isDrawing || isHolstering) && this._weaponTransitionDuration > 0
        ? Math.max(0, Math.min(1, this._weaponTransitionElapsed / this._weaponTransitionDuration))
        : this._weaponSlot === WEAPON_SLOTS.FLARE_GUN
          ? 1
          : 0
    const rawReloadProgress =
      isReloading && this._weaponReloadDuration > 0
        ? Math.max(0, Math.min(1, this._weaponReloadElapsed / this._weaponReloadDuration))
        : 0
    const reloadRemainingSec = isReloading
      ? Math.max(0, Math.round((this._weaponReloadDuration - this._weaponReloadElapsed) * 10) / 10)
      : 0
    const canFire = Boolean(
      !this.isPaused &&
        !this._weaponBlockedByGameplay &&
        this._weaponSlot === WEAPON_SLOTS.FLARE_GUN &&
        (this._weaponState === WEAPON_STATES.READY ||
          this._weaponState === WEAPON_STATES.AIMING) &&
        chamberLoaded &&
        this.flareAmmo > 0 &&
        this._flareCooldownTimer <= 0
    )
    const canReload = Boolean(
      !this.isPaused &&
        !this._weaponBlockedByGameplay &&
        this._weaponSlot === WEAPON_SLOTS.FLARE_GUN &&
        (this._weaponState === WEAPON_STATES.READY ||
          this._weaponState === WEAPON_STATES.AIMING) &&
        !chamberLoaded &&
        this.flareAmmo > 0
    )

    const quantTransition = Math.round(rawTransitionProgress * 20) / 20
    const quantReload = Math.round(rawReloadProgress * 50) / 50
    const quantAimWeight = Math.round(this._weaponAimWeight * 20) / 20

    const changed =
      snap.equippedSlot !== this._weaponSlot ||
      snap.weaponState !== this._weaponState ||
      snap.chamberLoaded !== chamberLoaded ||
      snap.flareAmmo !== this.flareAmmo ||
      snap.maxFlareAmmo !== this.maxFlareAmmo ||
      snap.reserveAmmo !== reserveAmmo ||
      snap.aimHeld !== this._weaponAimHeld ||
      snap.aimWeight !== quantAimWeight ||
      snap.isAiming !== isAiming ||
      snap.isDrawing !== isDrawing ||
      snap.isHolstering !== isHolstering ||
      snap.isReloading !== isReloading ||
      snap.isBlocked !== isBlocked ||
      snap.transitionProgress !== quantTransition ||
      snap.reloadProgress !== quantReload ||
      snap.reloadRemainingSec !== reloadRemainingSec ||
      snap.canFire !== canFire ||
      snap.canReload !== canReload

    snap.equippedSlot = this._weaponSlot
    snap.weaponState = this._weaponState
    snap.state = this._weaponState
    snap.chamberLoaded = chamberLoaded
    snap.flareAmmo = this.flareAmmo
    snap.maxFlareAmmo = this.maxFlareAmmo
    snap.reserveAmmo = reserveAmmo
    snap.aimHeld = this._weaponAimHeld
    snap.aimWeight = quantAimWeight
    snap.isAiming = isAiming
    snap.isDrawing = isDrawing
    snap.isHolstering = isHolstering
    snap.isReloading = isReloading
    snap.isBlocked = isBlocked
    snap.transitionProgress = quantTransition
    snap.reloadProgress = quantReload
    snap.reloadRemainingSec = reloadRemainingSec
    snap.canFire = canFire
    snap.canReload = canReload
    return changed
  }

  _syncWeaponStateToHud(force = false) {
    if (this.isDisposed) return false
    const changed = this._updateWeaponSnapshotInPlace()
    if (!force && !changed) return false
    if (this._onWeaponStateChange) {
      this._onWeaponStateChange({ ...this._weaponStateSnapshot })
    }
    return true
  }

  _cancelFlareReload(reason = 'canceled') {
    const wasReloading =
      this._weaponState === WEAPON_STATES.RELOADING || this._weaponReloadElapsed > 0
    if (!wasReloading) return false
    const committedBeforeCancel = Boolean(this._weaponReloadCommitted)
    this._weaponReloadSeq += 1
    this._weaponReloadElapsed = 0
    this._weaponReloadCommitted = false
    this._weaponReloadAudioMask = 0
    // Single commit-point invariant: cancellation before commit leaves chamber empty;
    // cancellation after commit preserves the seated flare without duplicating or losing ammo.
    this._weaponChamberLoaded = committedBeforeCancel ? this.flareAmmo > 0 : false
    this._resetWeaponReloadVisuals()
    this._emitFlareStateChange(FLARE_FEEDBACK_TYPES.RELOAD_CANCELED, {
      reason,
      committedBeforeCancel,
      chamberLoaded: this._weaponChamberLoaded,
      reserveAmmo: computeFlareReserveAmmo(
        this.flareAmmo,
        this._weaponChamberLoaded
      ),
    })
    return true
  }

  forceHolsterWeapon(reason = 'blocked', options = null) {
    if (this.isDisposed && reason !== 'dispose') return false
    const markBlocked = Boolean(options?.markBlocked)
    const nextState = markBlocked ? WEAPON_STATES.BLOCKED : WEAPON_STATES.EMPTY_HANDS
    const hadReload = this._cancelFlareReload(reason)
    const changed =
      hadReload ||
      this._weaponSlot !== WEAPON_SLOTS.EMPTY_HANDS ||
      this._weaponState !== nextState ||
      this._weaponAimHeld ||
      this._weaponAimWeight > 0 ||
      this._weaponTransitionElapsed > 0
    this._weaponAimHeld = false
    this._weaponAimWeight = 0
    this._weaponRecoilWeight = 0
    this._weaponTransitionElapsed = 0
    this._weaponTransitionDuration = 0
    this._weaponSlot = WEAPON_SLOTS.EMPTY_HANDS
    this._weaponState = nextState
    if (markBlocked) {
      this._weaponBlockedByGameplay = true
    } else if (reason !== 'dispose') {
      this._weaponBlockedByGameplay = false
    }
    this.cameraRig?.setWeaponAimWeight?.(0, {
      reducedMotion: Boolean(this.horrorDirector?.reducedMotion),
    })
    if (!this.isDisposed) {
      this._resetWeaponReloadVisuals()
      this._syncWeaponPresentationVisibility()
      this._syncCameraAimFov()
    }
    if (changed && !this.isDisposed) {
      this._syncWeaponStateToHud(true)
    }
    return changed
  }

  resetWeaponForNewRun() {
    this._weaponReloadSeq += 1
    this._weaponSlot = WEAPON_SLOTS.EMPTY_HANDS
    this._weaponState = WEAPON_STATES.EMPTY_HANDS
    this._weaponChamberLoaded = this.flareAmmo > 0
    this._weaponAimHeld = false
    this._weaponAimWeight = 0
    this._weaponRecoilWeight = 0
    this._weaponTransitionElapsed = 0
    this._weaponTransitionDuration = 0
    this._weaponReloadElapsed = 0
    this._weaponReloadDuration = FLARE_RELOAD_DURATION_SEC
    this._weaponReloadCommitted = false
    this._weaponReloadAudioMask = 0
    this._weaponBlockedByGameplay = false
    this._fpWeaponRig?.reset?.(this._weaponChamberLoaded)
    this._resetWeaponReloadVisuals()
    this.cameraRig?.setWeaponAimWeight?.(0, {
      reducedMotion: Boolean(this.horrorDirector?.reducedMotion),
    })
    this._syncWeaponPresentationVisibility()
    this._syncCameraAimFov()
    this._syncWeaponStateToHud(true)
  }

  selectWeaponSlot(slot) {
    const targetSlot =
      slot === WEAPON_SLOTS.FLARE_GUN
        ? WEAPON_SLOTS.FLARE_GUN
        : WEAPON_SLOTS.EMPTY_HANDS

    if (this.isWeaponSelectionBlocked()) {
      return {
        changed: false,
        reason: 'blocked',
        slot: this._weaponSlot,
        state: this._weaponState,
      }
    }

    if (targetSlot === WEAPON_SLOTS.FLARE_GUN) {
      if (
        this._weaponSlot === WEAPON_SLOTS.FLARE_GUN &&
        this._weaponState !== WEAPON_STATES.EMPTY_HANDS &&
        this._weaponState !== WEAPON_STATES.HOLSTERING &&
        this._weaponState !== WEAPON_STATES.BLOCKED
      ) {
        return {
          changed: false,
          reason: 'already_selected',
          slot: this._weaponSlot,
          state: this._weaponState,
        }
      }
      this._weaponSlot = WEAPON_SLOTS.FLARE_GUN
      this._weaponState = WEAPON_STATES.DRAWING
      this._weaponTransitionElapsed = 0
      this._weaponTransitionDuration = FLARE_DRAW_DURATION_SEC
      this._weaponAimHeld = false
      this._weaponAimWeight = 0
      this._weaponRecoilWeight = 0
      this._syncWeaponPresentationVisibility()
      this._syncWeaponStateToHud(true)
      this._notifyStealthChange(true)
      return {
        changed: true,
        reason: null,
        slot: this._weaponSlot,
        state: this._weaponState,
      }
    }

    // Switching to EMPTY_HANDS
    if (
      this._weaponSlot === WEAPON_SLOTS.EMPTY_HANDS &&
      (this._weaponState === WEAPON_STATES.EMPTY_HANDS ||
        this._weaponState === WEAPON_STATES.HOLSTERING)
    ) {
      return {
        changed: false,
        reason: 'already_selected',
        slot: this._weaponSlot,
        state: this._weaponState,
      }
    }
    this._cancelFlareReload('holster')
    this._weaponAimHeld = false
    this._weaponSlot = WEAPON_SLOTS.EMPTY_HANDS
    this._weaponState = WEAPON_STATES.HOLSTERING
    this._weaponTransitionElapsed = 0
    this._weaponTransitionDuration = FLARE_HOLSTER_DURATION_SEC
    this._syncWeaponPresentationVisibility()
    this._syncWeaponStateToHud(true)
    this._notifyStealthChange(true)
    return {
      changed: true,
      reason: null,
      slot: this._weaponSlot,
      state: this._weaponState,
    }
  }

  toggleWeaponSlot() {
    const nextSlot =
      this._weaponSlot === WEAPON_SLOTS.FLARE_GUN
        ? WEAPON_SLOTS.EMPTY_HANDS
        : WEAPON_SLOTS.FLARE_GUN
    return this.selectWeaponSlot(nextSlot)
  }

  setWeaponAiming(isHeld) {
    const nextHeld = Boolean(isHeld)
    if (!nextHeld) {
      const wasAimingOrHeld =
        this._weaponAimHeld || this._weaponState === WEAPON_STATES.AIMING
      this._weaponAimHeld = false
      if (this._weaponState === WEAPON_STATES.AIMING) {
        this._weaponState = WEAPON_STATES.READY
      }
      if (wasAimingOrHeld) {
        this._syncWeaponStateToHud(false)
      }
      return { aiming: false, state: this._weaponState }
    }

    if (
      this.isWeaponSelectionBlocked() ||
      this._weaponSlot !== WEAPON_SLOTS.FLARE_GUN
    ) {
      this._weaponAimHeld = false
      if (this._weaponState === WEAPON_STATES.AIMING) {
        this._weaponState = WEAPON_STATES.READY
      }
      this._syncWeaponStateToHud(false)
      return { aiming: false, reason: 'blocked', state: this._weaponState }
    }

    this._weaponAimHeld = true
    if (this._weaponState === WEAPON_STATES.READY) {
      this._weaponState = WEAPON_STATES.AIMING
    }
    this._syncWeaponStateToHud(false)
    return {
      aiming: this._weaponState === WEAPON_STATES.AIMING,
      state: this._weaponState,
    }
  }

  startFlareReload() {
    if (this.isWeaponSelectionBlocked()) {
      return { started: false, reason: 'blocked' }
    }
    if (this._weaponSlot !== WEAPON_SLOTS.FLARE_GUN) {
      return { started: false, reason: 'not_equipped' }
    }
    if (
      this._weaponState !== WEAPON_STATES.READY &&
      this._weaponState !== WEAPON_STATES.AIMING
    ) {
      return { started: false, reason: 'busy' }
    }
    if (this._weaponChamberLoaded) {
      return { started: false, reason: 'already_loaded' }
    }
    if (this.flareAmmo <= 0) {
      this.audioEngine?.onFlareEmpty?.()
      this._emitFlareStateChange(FLARE_FEEDBACK_TYPES.EMPTY)
      return { started: false, reason: 'empty' }
    }

    this._weaponReloadSeq += 1
    this._weaponState = WEAPON_STATES.RELOADING
    this._weaponReloadElapsed = 0
    this._weaponReloadDuration = FLARE_RELOAD_DURATION_SEC
    this._weaponReloadCommitted = false
    this._weaponReloadAudioMask = 0
    this._emitFlareStateChange(FLARE_FEEDBACK_TYPES.RELOAD_STARTED, {
      durationSec: this._weaponReloadDuration,
      chamberLoaded: false,
      reserveAmmo: computeFlareReserveAmmo(this.flareAmmo, false),
    })
    this._syncWeaponStateToHud(true)
    return {
      started: true,
      reason: null,
      durationSec: this._weaponReloadDuration,
    }
  }

  _updateWeaponStateMachine(delta) {
    if (this.isDisposed) return
    const safeDt = Number.isFinite(delta) && delta > 0 ? delta : 0
    const blockedNow = this.isWeaponGameplayBlocked()

    if (blockedNow) {
      if (
        !this._weaponBlockedByGameplay ||
        this._weaponSlot !== WEAPON_SLOTS.EMPTY_HANDS ||
        this._weaponState !== WEAPON_STATES.BLOCKED
      ) {
        this.forceHolsterWeapon('gameplay_blocked', { markBlocked: true })
      }
      this._weaponBlockedByGameplay = true
      return
    }

    if (this._weaponBlockedByGameplay) {
      // Remain cleanly in EMPTY_HANDS after leaving hiding/hazards/transitions (never auto-redraw).
      this._weaponBlockedByGameplay = false
      if (this._weaponState === WEAPON_STATES.BLOCKED) {
        this._weaponSlot = WEAPON_SLOTS.EMPTY_HANDS
        this._weaponState = WEAPON_STATES.EMPTY_HANDS
      }
      this._syncWeaponStateToHud(true)
    }

    if (this._weaponState === WEAPON_STATES.DRAWING) {
      this._weaponTransitionElapsed += safeDt
      if (this._weaponTransitionElapsed >= this._weaponTransitionDuration) {
        this._weaponTransitionElapsed = this._weaponTransitionDuration
        this._weaponState =
          this._weaponAimHeld && !this.isPaused
            ? WEAPON_STATES.AIMING
            : WEAPON_STATES.READY
      }
    } else if (this._weaponState === WEAPON_STATES.HOLSTERING) {
      this._weaponTransitionElapsed += safeDt
      if (this._weaponTransitionElapsed >= this._weaponTransitionDuration) {
        this._weaponTransitionElapsed = 0
        this._weaponTransitionDuration = 0
        this._weaponState = WEAPON_STATES.EMPTY_HANDS
      }
    } else if (this._weaponState === WEAPON_STATES.RELOADING) {
      if (this.flareAmmo <= 0) {
        this._cancelFlareReload('ammo_empty')
        this._weaponState = WEAPON_STATES.READY
      } else if (!this.isPaused && safeDt > 0) {
        const activeReloadSeq = this._weaponReloadSeq
        this._weaponReloadElapsed = Math.min(
          this._weaponReloadDuration,
          this._weaponReloadElapsed + safeDt
        )
        const progress = this._getUnquantizedWeaponReloadProgress()

        // Trigger each procedural mechanical audio cue strictly once per reload
        for (let i = 0; i < FLARE_RELOAD_AUDIO_EVENTS.length; i += 1) {
          const cue = FLARE_RELOAD_AUDIO_EVENTS[i]
          if (
            (this._weaponReloadAudioMask & cue.bit) === 0 &&
            progress >= cue.threshold
          ) {
            this._weaponReloadAudioMask |= cue.bit
            this.audioEngine?.onFlareReloadCue?.(cue.key)
          }
        }

        // Single explicit, guarded ammunition-commit point as replacement shell seats
        if (
          !this._weaponReloadCommitted &&
          progress >= FLARE_RELOAD_COMMIT_PROGRESS &&
          activeReloadSeq === this._weaponReloadSeq
        ) {
          this._weaponReloadCommitted = true
          this._weaponChamberLoaded = this.flareAmmo > 0
          this._emitFlareStateChange(FLARE_FEEDBACK_TYPES.RELOAD_COMMITTED, {
            reloadSeq: activeReloadSeq,
            chamberLoaded: this._weaponChamberLoaded,
            reserveAmmo: computeFlareReserveAmmo(
              this.flareAmmo,
              this._weaponChamberLoaded
            ),
          })
          this._syncWeaponStateToHud(true)
        }

        if (
          this._weaponReloadElapsed >= this._weaponReloadDuration &&
          activeReloadSeq === this._weaponReloadSeq
        ) {
          this._weaponReloadElapsed = 0
          this._weaponReloadCommitted = false
          this._weaponReloadAudioMask = 0
          // Chamber already committed at FLARE_RELOAD_COMMIT_PROGRESS; ensure exact invariant
          this._weaponChamberLoaded = this.flareAmmo > 0
          this._weaponState =
            this._weaponAimHeld && !this.isPaused
              ? WEAPON_STATES.AIMING
              : WEAPON_STATES.READY
          this._resetWeaponReloadVisuals()
          this._emitFlareStateChange(FLARE_FEEDBACK_TYPES.RELOAD_COMPLETED, {
            chamberLoaded: this._weaponChamberLoaded,
            reserveAmmo: computeFlareReserveAmmo(
              this.flareAmmo,
              this._weaponChamberLoaded
            ),
          })
          this._syncWeaponStateToHud(true)
        }
      }
    } else if (this._weaponState === WEAPON_STATES.READY && this._weaponAimHeld && !this.isPaused) {
      this._weaponState = WEAPON_STATES.AIMING
    } else if (this._weaponState === WEAPON_STATES.AIMING && (!this._weaponAimHeld || this.isPaused)) {
      this._weaponState = WEAPON_STATES.READY
    }

    const targetAimWeight = this._weaponState === WEAPON_STATES.AIMING ? 1 : 0
    if (safeDt > 0) {
      const aimAlpha = 1 - Math.exp(-14 * safeDt)
      this._weaponAimWeight += (targetAimWeight - this._weaponAimWeight) * aimAlpha
      if (Math.abs(targetAimWeight - this._weaponAimWeight) < 1e-3) {
        this._weaponAimWeight = targetAimWeight
      }
      if (this._weaponRecoilWeight > 0) {
        this._weaponRecoilWeight *= Math.exp(-11.5 * safeDt)
        if (this._weaponRecoilWeight < 1e-3) {
          this._weaponRecoilWeight = 0
        }
      }
    } else {
      this._weaponAimWeight = targetAimWeight
    }

    this.cameraRig?.setWeaponAimWeight?.(this._weaponAimWeight, {
      reducedMotion: Boolean(this.horrorDirector?.reducedMotion),
    })

    this._syncWeaponStateToHud(false)
  }

  _emitFlareStateChange(eventType, detail = null) {
    this._onFlareStateChange?.({
      type: eventType,
      flareAmmo: this.flareAmmo,
      maxFlareAmmo: this.maxFlareAmmo,
      chamberLoaded: Boolean(this._weaponChamberLoaded && this.flareAmmo > 0),
      reserveAmmo: computeFlareReserveAmmo(this.flareAmmo, this._weaponChamberLoaded),
      equippedSlot: this._weaponSlot,
      weaponState: this._weaponState,
      level: this._currentMaze?.level ?? 1,
      mazeToken: this._mazeGenerationToken,
      ...(detail || {}),
    })
  }

  getIncapacitatedEnemySnapshots() {
    if (this.isDisposed || !this.enemyManager) {
      return []
    }
    return this.enemyManager.getIncapacitatedEnemySnapshots()
  }

  applyRestoredIncapacitatedEnemies(entries) {
    if (this.isDisposed) return []
    const normalized = Array.isArray(entries) ? entries : []
    if (!this.enemyManager || !this._currentMaze || this.enemyManager.enemies.size === 0) {
      this._pendingRestoredIncapacitatedEnemies = normalized.length > 0 ? normalized : null
      if (normalized.length === 0) {
        this._syncIncapacitatedEnemiesToHud(true)
      }
      return []
    }
    this._pendingRestoredIncapacitatedEnemies = null
    const applied = this.enemyManager.restoreIncapacitatedEnemies(
      normalized,
      this._currentMaze?.level ?? 1
    )
    this._syncIncapacitatedEnemiesToHud(true)
    return applied
  }

  _buildIncapacitatedSyncPayload() {
    const snapshots = this.getIncapacitatedEnemySnapshots()
    const syncKey =
      snapshots.length === 0
        ? ''
        : snapshots
            .map(
              (entry) =>
                `${entry.id}:${entry.type}:${Math.max(1, Math.ceil(entry.remainingSec))}:${entry.durationSec}`
            )
            .join('|')
    return { snapshots, syncKey }
  }

  _syncIncapacitatedEnemiesToHud(force = false) {
    if (this.isDisposed) return
    const { snapshots, syncKey } = this._buildIncapacitatedSyncPayload()
    if (!force && syncKey === this._lastIncapacitatedSyncKey) {
      return
    }
    this._lastIncapacitatedSyncKey = syncKey
    this._emitFlareStateChange(FLARE_FEEDBACK_TYPES.INCAPACITATED_SYNC, {
      incapacitatedEnemies: snapshots,
    })
  }

  _initFlarePools() {
    if (!this.scene || this._flareSharedGeometries) return

    // Pre-allocate persistent flare PointLights attached permanently to the scene with
    // visible = true and intensity = 0 while idle so NUM_POINT_LIGHTS never changes at runtime.
    const lightPoolCount = Math.max(1, Math.floor(Number(MAX_ACTIVE_FLARE_LIGHTS) || 2))
    this._flareLightPool = []
    for (let i = 0; i < lightPoolCount; i += 1) {
      const light = new THREE.PointLight(
        FLARE_PROJECTILE_LIGHT_COLOR,
        0,
        FLARE_PROJECTILE_LIGHT_DISTANCE,
        FLARE_LIGHT_DECAY
      )
      light.name = `flare-pooled-point-light-${i}`
      light.visible = true
      light.castShadow = false
      light.intensity = 0
      this.scene.add(light)
      this._flareLightPool.push({
        index: i,
        light,
        leased: false,
      })
    }

    // Pre-allocate shared projectile and impact geometries once per engine instance.
    const projSparkGeos = []
    for (let i = 0; i < 4; i += 1) {
      projSparkGeos.push(new THREE.SphereGeometry(0.022 - i * 0.003, 6, 4))
    }
    this._flareSharedGeometries = {
      projBodyGeo: new THREE.SphereGeometry(0.068, 10, 8),
      projHotCoreGeo: new THREE.SphereGeometry(0.038, 8, 6),
      projGlowGeo: new THREE.SphereGeometry(0.14, 8, 6),
      projSparkGeos,
      impactFlashGeo: new THREE.SphereGeometry(0.16, 8, 6),
      impactCoreGeo: new THREE.SphereGeometry(0.08, 6, 5),
    }

    // Projectile materials are immutable at runtime (only transform/scale/position animate),
    // so sharing them across projectile slots introduces zero visual coupling.
    const projSparkMats = []
    for (let i = 0; i < 4; i += 1) {
      projSparkMats.push(
        new THREE.MeshBasicMaterial({
          color: i % 2 === 0 ? 0xffa857 : 0xff4f2b,
          transparent: true,
          opacity: 0.78 - i * 0.14,
          depthWrite: false,
        })
      )
    }
    this._flareSharedMaterials = {
      projBodyMat: new THREE.MeshBasicMaterial({ color: 0xff3d1f }),
      projHotCoreMat: new THREE.MeshBasicMaterial({ color: 0xfff3d1 }),
      projGlowMat: new THREE.MeshBasicMaterial({
        color: 0xff6e3d,
        transparent: true,
        opacity: 0.42,
        depthWrite: false,
      }),
      projSparkMats,
    }

    // Pre-allocate reusable projectile visual slots (7-part composition) attached once to scene.
    this._flareProjectilePool = []
    for (let p = 0; p < FLARE_PROJECTILE_POOL_SIZE; p += 1) {
      const group = new THREE.Group()
      group.name = `flare_projectile_slot_${p}`
      group.visible = false

      const bodyMesh = new THREE.Mesh(
        this._flareSharedGeometries.projBodyGeo,
        this._flareSharedMaterials.projBodyMat
      )
      group.add(bodyMesh)

      const hotCoreMesh = new THREE.Mesh(
        this._flareSharedGeometries.projHotCoreGeo,
        this._flareSharedMaterials.projHotCoreMat
      )
      hotCoreMesh.position.z = 0.02
      group.add(hotCoreMesh)

      const glowMesh = new THREE.Mesh(
        this._flareSharedGeometries.projGlowGeo,
        this._flareSharedMaterials.projGlowMat
      )
      group.add(glowMesh)

      const sparks = []
      for (let i = 0; i < 4; i += 1) {
        const sparkMesh = new THREE.Mesh(
          this._flareSharedGeometries.projSparkGeos[i],
          this._flareSharedMaterials.projSparkMats[i]
        )
        const tailDist = 0.08 + i * 0.075
        group.add(sparkMesh)
        sparks.push({
          mesh: sparkMesh,
          offset: tailDist,
          phase: i * 1.4,
        })
      }

      this.scene.add(group)
      this._flareProjectilePool.push({
        index: p,
        inUse: false,
        group,
        glowMesh,
        sparks,
      })
    }

    // Pre-allocate reusable impact visual slots with per-slot mutable materials so
    // simultaneous enemy/wall impacts fade with completely independent color and opacity.
    this._flareImpactPool = []
    for (let k = 0; k < FLARE_IMPACT_POOL_SIZE; k += 1) {
      const group = new THREE.Group()
      group.name = `flare_impact_slot_${k}`
      group.visible = false

      const flashMat = new THREE.MeshBasicMaterial({
        color: 0xff5a36,
        transparent: true,
        opacity: 0.92,
        depthWrite: false,
      })
      const flashMesh = new THREE.Mesh(
        this._flareSharedGeometries.impactFlashGeo,
        flashMat
      )
      group.add(flashMesh)

      const coreMat = new THREE.MeshBasicMaterial({
        color: 0xfff0cc,
        transparent: true,
        opacity: 0.96,
        depthWrite: false,
      })
      const coreMesh = new THREE.Mesh(
        this._flareSharedGeometries.impactCoreGeo,
        coreMat
      )
      group.add(coreMesh)

      this.scene.add(group)
      this._flareImpactPool.push({
        index: k,
        inUse: false,
        group,
        flashMesh,
        flashMat,
        coreMesh,
        coreMat,
      })
    }
  }

  _disposeFlarePools() {
    if (Array.isArray(this._flareLightPool)) {
      for (let i = 0; i < this._flareLightPool.length; i += 1) {
        const entry = this._flareLightPool[i]
        if (entry?.light) {
          if (entry.light.parent) {
            entry.light.parent.remove(entry.light)
          }
          entry.light.dispose?.()
          entry.light = null
        }
      }
      this._flareLightPool.length = 0
    }

    if (Array.isArray(this._flareProjectilePool)) {
      for (let i = 0; i < this._flareProjectilePool.length; i += 1) {
        const slot = this._flareProjectilePool[i]
        if (slot?.group) {
          if (slot.group.parent) {
            slot.group.parent.remove(slot.group)
          }
          slot.group.clear()
          slot.group = null
        }
        slot.glowMesh = null
        slot.sparks = null
      }
      this._flareProjectilePool.length = 0
    }

    if (Array.isArray(this._flareImpactPool)) {
      for (let i = 0; i < this._flareImpactPool.length; i += 1) {
        const slot = this._flareImpactPool[i]
        if (slot?.group) {
          if (slot.group.parent) {
            slot.group.parent.remove(slot.group)
          }
          slot.group.clear()
          slot.group = null
        }
        if (slot?.flashMat) {
          disposeMaterial(slot.flashMat)
          slot.flashMat = null
        }
        if (slot?.coreMat) {
          disposeMaterial(slot.coreMat)
          slot.coreMat = null
        }
        slot.flashMesh = null
        slot.coreMesh = null
      }
      this._flareImpactPool.length = 0
    }

    if (this._flareSharedMaterials) {
      const mats = this._flareSharedMaterials
      if (mats.projBodyMat) disposeMaterial(mats.projBodyMat)
      if (mats.projHotCoreMat) disposeMaterial(mats.projHotCoreMat)
      if (mats.projGlowMat) disposeMaterial(mats.projGlowMat)
      if (Array.isArray(mats.projSparkMats)) {
        for (let i = 0; i < mats.projSparkMats.length; i += 1) {
          if (mats.projSparkMats[i]) disposeMaterial(mats.projSparkMats[i])
        }
      }
      this._flareSharedMaterials = null
    }

    if (this._flareSharedGeometries) {
      const geos = this._flareSharedGeometries
      geos.projBodyGeo?.dispose?.()
      geos.projHotCoreGeo?.dispose?.()
      geos.projGlowGeo?.dispose?.()
      if (Array.isArray(geos.projSparkGeos)) {
        for (let i = 0; i < geos.projSparkGeos.length; i += 1) {
          geos.projSparkGeos[i]?.dispose?.()
        }
      }
      geos.impactFlashGeo?.dispose?.()
      geos.impactCoreGeo?.dispose?.()
      this._flareSharedGeometries = null
    }
  }

  _acquireFlareLightSlot() {
    if (!Array.isArray(this._flareLightPool)) return null
    for (let i = 0; i < this._flareLightPool.length; i += 1) {
      const entry = this._flareLightPool[i]
      if (entry && entry.light && !entry.leased) {
        entry.leased = true
        entry.light.visible = true
        return entry
      }
    }
    return null
  }

  _releaseFlareLightSlot(slot) {
    if (!slot) return
    slot.leased = false
    if (slot.light) {
      slot.light.intensity = 0
      slot.light.visible = true
    }
  }

  _configureFlareProjectileLight(slot, pos) {
    if (!slot?.light || !pos) return
    const light = slot.light
    light.color.setHex(FLARE_PROJECTILE_LIGHT_COLOR)
    light.intensity = FLARE_PROJECTILE_LIGHT_INTENSITY
    light.distance = FLARE_PROJECTILE_LIGHT_DISTANCE
    light.decay = FLARE_LIGHT_DECAY
    light.position.set(pos.x, pos.y, pos.z)
    light.visible = true
  }

  _configureFlareImpactLight(slot, point, hitEnemy) {
    if (!slot?.light || !point) return
    const light = slot.light
    light.color.setHex(hitEnemy ? FLARE_IMPACT_ENEMY_LIGHT_COLOR : FLARE_IMPACT_WALL_LIGHT_COLOR)
    light.intensity = hitEnemy ? FLARE_IMPACT_ENEMY_LIGHT_INTENSITY : FLARE_IMPACT_WALL_LIGHT_INTENSITY
    light.distance = hitEnemy ? FLARE_IMPACT_ENEMY_LIGHT_DISTANCE : FLARE_IMPACT_WALL_LIGHT_DISTANCE
    light.decay = FLARE_LIGHT_DECAY
    light.position.set(point.x, Math.max(0.08, point.y), point.z)
    light.visible = true
  }

  _acquireFlareProjectileVisualSlot() {
    if (!Array.isArray(this._flareProjectilePool)) return null
    for (let i = 0; i < this._flareProjectilePool.length; i += 1) {
      const slot = this._flareProjectilePool[i]
      if (slot && slot.group && !slot.inUse) {
        slot.inUse = true
        return slot
      }
    }
    return null
  }

  _releaseFlareProjectileVisualSlot(slot) {
    if (!slot) return
    slot.inUse = false
    if (slot.group) {
      slot.group.visible = false
    }
    if (slot.glowMesh) {
      slot.glowMesh.scale.setScalar(1)
    }
  }

  _acquireFlareImpactVisualSlot() {
    if (!Array.isArray(this._flareImpactPool)) return null
    for (let i = 0; i < this._flareImpactPool.length; i += 1) {
      const slot = this._flareImpactPool[i]
      if (slot && slot.group && !slot.inUse) {
        slot.inUse = true
        return slot
      }
    }
    return null
  }

  _releaseFlareImpactVisualSlot(slot) {
    if (!slot) return
    slot.inUse = false
    if (slot.group) {
      slot.group.visible = false
    }
    if (slot.flashMesh) {
      slot.flashMesh.scale.setScalar(1)
    }
    if (slot.coreMesh) {
      slot.coreMesh.scale.setScalar(1)
    }
  }

  canFireFlare() {
    if (this.isDisposed || !this._currentMaze || !this.scene) {
      return { allowed: false, reason: 'unavailable' }
    }
    if (
      this.isPaused ||
      this.isGameOver ||
      this.hasWon ||
      this.isSpawnSequenceActive() ||
      this.isExtractionSequenceActive() ||
      this.isLevelTransitionActive() ||
      this._arrivalActive
    ) {
      return { allowed: false, reason: 'locked' }
    }
    if (
      this.hidingSpotManager?.isPlayerHiding?.() ||
      this.isPlayerInActiveHidingController() ||
      this.isPlayerTransitioningHidingController() ||
      this.isFirstPersonCameraSettling()
    ) {
      return { allowed: false, reason: 'hiding' }
    }
    if (this.isAnyHazardInteractionActive() || this.isCarryingHazardObject()) {
      return { allowed: false, reason: 'hazard' }
    }
    if (this._weaponSlot !== WEAPON_SLOTS.FLARE_GUN) {
      return { allowed: false, reason: 'not_equipped' }
    }
    if (this._weaponState === WEAPON_STATES.DRAWING) {
      return { allowed: false, reason: 'drawing' }
    }
    if (this._weaponState === WEAPON_STATES.HOLSTERING) {
      return { allowed: false, reason: 'holstering' }
    }
    if (this._weaponState === WEAPON_STATES.RELOADING) {
      return { allowed: false, reason: 'reloading' }
    }
    if (
      this._weaponState !== WEAPON_STATES.READY &&
      this._weaponState !== WEAPON_STATES.AIMING
    ) {
      return { allowed: false, reason: 'not_ready' }
    }
    if (this._flareCooldownTimer > 0) {
      return { allowed: false, reason: 'cooldown' }
    }
    if (this.flareAmmo <= 0) {
      return { allowed: false, reason: 'empty' }
    }
    if (!this._weaponChamberLoaded) {
      return { allowed: false, reason: 'needs_reload' }
    }
    return { allowed: true, reason: null }
  }

  _disposeFlareProjectile(proj) {
    if (!proj) return
    if (proj.lightSlot) {
      this._releaseFlareLightSlot(proj.lightSlot)
      proj.lightSlot = null
    }
    proj.light = null
    if (proj.visualSlot) {
      this._releaseFlareProjectileVisualSlot(proj.visualSlot)
      proj.visualSlot = null
    }
    proj.group = null
    proj.glowMesh = null
    proj.sparks = null
  }

  _disposeFlareImpact(impact) {
    if (!impact) return
    if (impact.lightSlot) {
      this._releaseFlareLightSlot(impact.lightSlot)
      impact.lightSlot = null
    }
    impact.light = null
    if (impact.visualSlot) {
      this._releaseFlareImpactVisualSlot(impact.visualSlot)
      impact.visualSlot = null
    }
    impact.group = null
    impact.flashMesh = null
    impact.flashMat = null
    impact.coreMesh = null
    impact.coreMat = null
  }

  _clearFlareProjectiles() {
    if (Array.isArray(this._flareProjectiles)) {
      for (let i = 0; i < this._flareProjectiles.length; i += 1) {
        this._disposeFlareProjectile(this._flareProjectiles[i])
      }
      this._flareProjectiles.length = 0
    }
    if (Array.isArray(this._flareImpacts)) {
      for (let i = 0; i < this._flareImpacts.length; i += 1) {
        this._disposeFlareImpact(this._flareImpacts[i])
      }
      this._flareImpacts.length = 0
    }
    if (Array.isArray(this._flareLightPool)) {
      for (let i = 0; i < this._flareLightPool.length; i += 1) {
        this._releaseFlareLightSlot(this._flareLightPool[i])
      }
    }
    if (Array.isArray(this._flareProjectilePool)) {
      for (let i = 0; i < this._flareProjectilePool.length; i += 1) {
        this._releaseFlareProjectileVisualSlot(this._flareProjectilePool[i])
      }
    }
    if (Array.isArray(this._flareImpactPool)) {
      for (let i = 0; i < this._flareImpactPool.length; i += 1) {
        this._releaseFlareImpactVisualSlot(this._flareImpactPool[i])
      }
    }
    this._flareCooldownTimer = 0
  }

  _countActiveFlareLights() {
    if (!Array.isArray(this._flareLightPool)) return 0
    let total = 0
    for (let i = 0; i < this._flareLightPool.length; i += 1) {
      if (this._flareLightPool[i]?.leased) total += 1
    }
    return total
  }

  _spawnFlareImpactFlash(point, hitEnemy = false, inheritedLightSlot = null) {
    if (!this.scene || !point || this.isDisposed) {
      if (inheritedLightSlot) {
        this._releaseFlareLightSlot(inheritedLightSlot)
      }
      return
    }

    const visualSlot = this._acquireFlareImpactVisualSlot()
    if (!visualSlot) {
      // Pool exhausted: never corrupt an active impact, and cleanly return any inherited light.
      if (inheritedLightSlot) {
        this._releaseFlareLightSlot(inheritedLightSlot)
      }
      return
    }

    const baseScale = hitEnemy ? 1.5 : 1.0
    const { group, flashMesh, flashMat, coreMesh, coreMat } = visualSlot
    group.name = hitEnemy ? 'flare_impact_enemy' : 'flare_impact_wall'
    group.position.set(point.x, Math.max(0.08, point.y), point.z)

    flashMat.color.setHex(hitEnemy ? 0xff7b47 : 0xff5a36)
    flashMat.opacity = 0.92
    flashMesh.scale.setScalar(baseScale)

    coreMat.color.setHex(0xfff0cc)
    coreMat.opacity = 0.96
    coreMesh.scale.setScalar(baseScale)

    group.visible = true

    const lightSlot = inheritedLightSlot || this._acquireFlareLightSlot()
    if (lightSlot) {
      this._configureFlareImpactLight(lightSlot, point, hitEnemy)
    }

    this._flareImpacts.push({
      visualSlot,
      group,
      flashMesh,
      flashMat,
      coreMesh,
      coreMat,
      baseScale,
      lightSlot,
      light: lightSlot ? lightSlot.light : null,
      baseIntensity: lightSlot?.light ? lightSlot.light.intensity : 0,
      age: 0,
      duration: hitEnemy ? FLARE_IMPACT_ENEMY_DURATION_SEC : FLARE_IMPACT_WALL_DURATION_SEC,
    })
  }

  _handleFlareImpactOnEnemy(enemy, point, inheritedLightSlot = null) {
    const enemyType =
      normalizeFlareEnemyType(enemy?.getType?.() || enemy?.type) ||
      enemy?.getType?.() ||
      enemy?.type ||
      'wraith'
    const currentLevel = this._currentMaze?.level ?? 1
    const durationSec = resolveEnemyIncapacitationDuration(enemyType, currentLevel)
    const applied = Boolean(enemy?.applyIncapacitation?.(durationSec))
    this._spawnFlareImpactFlash(point, true, inheritedLightSlot)
    this.audioEngine?.onFlareImpact?.(point, true, enemyType)
    if (applied) {
      this.audioEngine?.onEnemyIncapacitated?.(enemyType, point, enemy?.id ?? null)
    }
    const enemyState = enemy?.getIncapacitationState?.() || null
    const remainingSec = enemyState?.incapacitated ? enemyState.remainingSec : applied ? durationSec : 0
    const effectiveDurationSec = enemyState?.incapacitated ? enemyState.durationSec : durationSec
    if (applied) {
      // Emit one authoritative incapacitation event carrying the complete snapshot list
      // and update _lastIncapacitatedSyncKey so the HUD does not receive redundant updates.
      const { snapshots, syncKey } = this._buildIncapacitatedSyncPayload()
      this._lastIncapacitatedSyncKey = syncKey
      this._emitFlareStateChange(FLARE_FEEDBACK_TYPES.ENEMY_INCAPACITATED, {
        eventId: `incap-${this._mazeGenerationToken}-${++this._incapacitationEventSeq}`,
        enemyId: enemy?.id ?? null,
        enemyType,
        incapacitated: true,
        alreadyIncapacitated: false,
        durationSec,
        remainingSec: durationSec,
        impactPos: { x: point.x, y: point.y, z: point.z },
        incapacitatedEnemies: snapshots,
      })
    } else {
      this._emitFlareStateChange(FLARE_FEEDBACK_TYPES.HIT, {
        enemyId: enemy?.id ?? null,
        enemyType,
        incapacitated: false,
        alreadyIncapacitated: true,
        durationSec: effectiveDurationSec,
        remainingSec,
        impactPos: { x: point.x, y: point.y, z: point.z },
      })
    }
    return {
      hit: true,
      kind: 'enemy',
      enemy,
      enemyType,
      incapacitated: applied,
      durationSec: effectiveDurationSec,
      remainingSec,
    }
  }

  _handleFlareImpactOnEnvironment(point, surfaceKind = 'wall', inheritedLightSlot = null) {
    this._spawnFlareImpactFlash(point, false, inheritedLightSlot)
    this.audioEngine?.onFlareImpact?.(point, false, null)
    this._emitFlareStateChange(FLARE_FEEDBACK_TYPES.MISS, {
      surfaceKind,
      impactPos: { x: point.x, y: point.y, z: point.z },
    })
    return { hit: true, kind: surfaceKind, enemy: null }
  }

  _createFlareProjectileVisual(pos, dir) {
    const seq = ++this._flareProjectileSeq
    const visualSlot = this._acquireFlareProjectileVisualSlot()
    const lightSlot = this._acquireFlareLightSlot()
    if (lightSlot) {
      this._configureFlareProjectileLight(lightSlot, pos)
    }

    if (!visualSlot) {
      return {
        visualSlot: null,
        group: null,
        glowMesh: null,
        sparks: null,
        lightSlot,
        light: lightSlot ? lightSlot.light : null,
      }
    }

    const { group, glowMesh, sparks } = visualSlot
    group.name = `flare_projectile_${seq}`
    group.position.set(pos.x, pos.y, pos.z)
    if (glowMesh) {
      glowMesh.scale.setScalar(1)
    }
    if (Array.isArray(sparks)) {
      for (let i = 0; i < sparks.length; i += 1) {
        const sp = sparks[i]
        sp.mesh.position.set(
          -dir.x * sp.offset,
          -dir.y * sp.offset,
          -dir.z * sp.offset
        )
      }
    }
    group.visible = true

    return {
      visualSlot,
      group,
      glowMesh,
      sparks,
      lightSlot,
      light: lightSlot ? lightSlot.light : null,
    }
  }

  fireFlare() {
    const gate = this.canFireFlare()
    if (!gate.allowed) {
      if (gate.reason === 'hiding') {
        this._emitFlareStateChange(FLARE_FEEDBACK_TYPES.BLOCKED_HIDING)
      } else if (gate.reason === 'hazard') {
        this._emitFlareStateChange(FLARE_FEEDBACK_TYPES.BLOCKED_HAZARD)
      } else if (gate.reason === 'needs_reload') {
        this.audioEngine?.onFlareEmpty?.()
        this._emitFlareStateChange(FLARE_FEEDBACK_TYPES.NEEDS_RELOAD)
      } else if (gate.reason === 'empty') {
        this.audioEngine?.onFlareEmpty?.()
        this._emitFlareStateChange(FLARE_FEEDBACK_TYPES.EMPTY)
      }
      return {
        fired: false,
        reason: gate.reason,
        flareAmmo: this.flareAmmo,
        chamberLoaded: Boolean(this._weaponChamberLoaded && this.flareAmmo > 0),
      }
    }

    // Consume 1 flare locally (immediately reconciled by authoritative reducer sync),
    // empty the single-shot chamber (manual reload required), and apply firing cooldown.
    const shotId = `flare-shot-${++this._flareShotSeq}`
    this.flareAmmo = Math.max(0, this.flareAmmo - 1)
    this._weaponChamberLoaded = false
    this._flareCooldownTimer = FLARE_FIRE_COOLDOWN_SEC
    this._weaponRecoilWeight = 1.0
    this._syncWeaponStateToHud(true)
    this.audioEngine?.onFlareFired?.()

    // Compute camera-aligned eye origin & forward aim direction (works in both FP and TP)
    const eyePos = this._flareEyePosScratch
    const eyeComputed = this.cameraRig?.getEyeWorldPosition?.(eyePos)
    if (!eyeComputed) {
      eyePos.set(
        this._playerWorldPos?.x ?? 0,
        (this._playerWorldPos?.y ?? 0) + 1.56,
        this._playerWorldPos?.z ?? 0
      )
    }

    const camDir = this._flareCamDirScratch
    if (this.camera?.getWorldDirection) {
      this.camera.getWorldDirection(camDir)
      if (camDir.lengthSq() <= 1e-6) {
        const yaw = this.cameraRig?.getLookDirection?.()?.yaw ?? 0
        camDir.set(-Math.sin(yaw), 0, -Math.cos(yaw))
      } else {
        camDir.normalize()
      }
    } else {
      const look = this.cameraRig?.getLookDirection?.() || { yaw: 0, pitch: 0 }
      const cosP = Math.cos(look.pitch || 0)
      camDir.set(
        -Math.sin(look.yaw || 0) * cosP,
        Math.sin(look.pitch || 0),
        -Math.cos(look.yaw || 0) * cosP
      ).normalize()
    }

    const enemiesList = this.enemyManager?.getEnemies?.() || null
    const isThirdPerson =
      this.cameraRig?.getMode?.() === CAMERA_MODES.THIRD_PERSON && this.camera?.position

    const aimTarget = this._flareAimTargetScratch
    aimTarget.copy(eyePos).addScaledVector(camDir, FLARE_AIM_LOOKAHEAD_DISTANCE)

    // Trace the center crosshair ray in both FP and TP so flares launched from the
    // physical muzzle converge accurately onto the center crosshair target at all ranges.
    if (this.camera?.position) {
      const camPos = this.camera.position
      const camRayStart = this._flareCamRayStartScratch
      const rayLead = isThirdPerson ? 0.45 : 0.12
      camRayStart.x = camPos.x + camDir.x * rayLead
      camRayStart.y = camPos.y + camDir.y * rayLead
      camRayStart.z = camPos.z + camDir.z * rayLead
      const camRayEnd = this._flareCamRayEndScratch
      const lookaheadSpan = FLARE_AIM_LOOKAHEAD_DISTANCE + (isThirdPerson ? 8 : 2)
      camRayEnd.x = camPos.x + camDir.x * lookaheadSpan
      camRayEnd.y = camPos.y + camDir.y * lookaheadSpan
      camRayEnd.z = camPos.z + camDir.z * lookaheadSpan
      const camHit = resolveSweptFlareStep(
        camRayStart,
        camRayEnd,
        this._currentMaze,
        this._propCollisionIndex,
        enemiesList,
        { radius: 0.03 }
      )
      if (camHit?.hit && camHit.point) {
        const toHitX = camHit.point.x - eyePos.x
        const toHitY = camHit.point.y - eyePos.y
        const toHitZ = camHit.point.z - eyePos.z
        const forwardProj = toHitX * camDir.x + toHitY * camDir.y + toHitZ * camDir.z
        if (forwardProj > 0.45) {
          aimTarget.set(camHit.point.x, camHit.point.y, camHit.point.z)
        }
      }
    }

    // Resolve launch origin from the currently active visible physical muzzleAnchor
    // (FP foreground rig muzzle OR TP player weapon muzzle), falling back cleanly
    // to eye-relative basis if neither visual model is currently mounted.
    const muzzlePos = this._flareMuzzleScratch
    let resolvedPhysicalMuzzle = false
    if (this._fpWeaponRig?.isVisible?.() && this.camera) {
      this.camera.updateMatrixWorld?.(true)
      const fpMuzzle = this._fpWeaponRig.getMuzzleWorldPosition(muzzlePos)
      if (fpMuzzle && Number.isFinite(fpMuzzle.x)) {
        resolvedPhysicalMuzzle = true
      }
    } else if (
      this._playerGroup?.visible &&
      this._playerGroup.userData?.rig?.flareGun?.root?.visible
    ) {
      this._playerGroup.updateMatrixWorld?.(true)
      const tpMuzzle = this._playerGroup.userData.rig.flareGun.getMuzzleWorldPosition(
        muzzlePos,
        { updateWorldMatrix: false }
      )
      if (tpMuzzle && Number.isFinite(tpMuzzle.x)) {
        resolvedPhysicalMuzzle = true
      }
    }

    if (!resolvedPhysicalMuzzle) {
      const right = this._flareRightScratch.crossVectors(camDir, this._flareWorldUp)
      if (right.lengthSq() <= 1e-6) {
        right.set(1, 0, 0)
      } else {
        right.normalize()
      }
      const up = this._flareUpScratch.crossVectors(right, camDir).normalize()
      muzzlePos
        .copy(eyePos)
        .addScaledVector(camDir, FLARE_MUZZLE_FORWARD_OFFSET)
        .addScaledVector(right, FLARE_MUZZLE_RIGHT_OFFSET)
        .addScaledVector(up, -FLARE_MUZZLE_DOWN_OFFSET)
    }
    muzzlePos.y = Math.max(0.28, muzzlePos.y)

    const velDir = this._flareVelScratch.subVectors(aimTarget, muzzlePos)
    if (velDir.lengthSq() <= 1e-6) {
      velDir.copy(camDir)
    } else {
      velDir.normalize()
    }

    // Notify authoritative state & HUD immediately that 1 flare round was fired
    this._emitFlareStateChange(FLARE_FEEDBACK_TYPES.FIRED, {
      shotId,
      flareAmmo: this.flareAmmo,
      maxFlareAmmo: this.maxFlareAmmo,
    })

    // Point-blank safety sweep [eyePos -> muzzlePos] prevents wall tunneling on flush shots
    const muzzleStart = this._flareMuzzleStartScratch
    muzzleStart.x = eyePos.x
    muzzleStart.y = eyePos.y
    muzzleStart.z = eyePos.z
    const muzzleEnd = this._flareMuzzleEndScratch
    muzzleEnd.x = muzzlePos.x
    muzzleEnd.y = muzzlePos.y
    muzzleEnd.z = muzzlePos.z
    const muzzleCheck = resolveSweptFlareStep(
      muzzleStart,
      muzzleEnd,
      this._currentMaze,
      this._propCollisionIndex,
      enemiesList,
      { radius: FLARE_PROJECTILE_RADIUS }
    )
    if (muzzleCheck.hit) {
      if (muzzleCheck.kind === 'enemy' && muzzleCheck.enemy) {
        this._handleFlareImpactOnEnemy(muzzleCheck.enemy, muzzleCheck.point, null)
      } else {
        this._handleFlareImpactOnEnvironment(muzzleCheck.point, muzzleCheck.kind, null)
      }
      return {
        fired: true,
        shotId,
        immediateImpact: true,
        impactKind: muzzleCheck.kind,
        flareAmmo: this.flareAmmo,
      }
    }

    const visuals = this._createFlareProjectileVisual(muzzlePos, velDir)
    this._flareProjectiles.push({
      id: this._flareProjectileSeq,
      position: { x: muzzlePos.x, y: muzzlePos.y, z: muzzlePos.z },
      velocity: {
        x: velDir.x * FLARE_PROJECTILE_SPEED,
        y: velDir.y * FLARE_PROJECTILE_SPEED,
        z: velDir.z * FLARE_PROJECTILE_SPEED,
      },
      age: 0,
      distanceTraveled: 0,
      maxLifetime: FLARE_PROJECTILE_MAX_LIFETIME_SEC,
      maxDistance: FLARE_PROJECTILE_MAX_DISTANCE,
      visualSlot: visuals.visualSlot,
      group: visuals.group,
      glowMesh: visuals.glowMesh,
      lightSlot: visuals.lightSlot,
      light: visuals.light,
      sparks: visuals.sparks,
    })

    return {
      fired: true,
      shotId,
      immediateImpact: false,
      flareAmmo: this.flareAmmo,
    }
  }

  _updateFlareProjectiles(delta) {
    if (this._flareCooldownTimer > 0) {
      this._flareCooldownTimer = Math.max(0, this._flareCooldownTimer - delta)
    }

    if (this._flareProjectiles.length > 0 && this._currentMaze) {
      const enemiesList = this.enemyManager?.getEnemies?.() || null
      const prevPos = this._flareStepPrevPosScratch
      const nextPos = this._flareStepNextPosScratch

      for (let i = this._flareProjectiles.length - 1; i >= 0; i -= 1) {
        const proj = this._flareProjectiles[i]
        if (!proj) {
          this._flareProjectiles.splice(i, 1)
          continue
        }

        prevPos.x = proj.position.x
        prevPos.y = proj.position.y
        prevPos.z = proj.position.z
        proj.velocity.y -= FLARE_PROJECTILE_GRAVITY * delta

        nextPos.x = prevPos.x + proj.velocity.x * delta
        nextPos.y = prevPos.y + proj.velocity.y * delta
        nextPos.z = prevPos.z + proj.velocity.z * delta

        const stepDist = Math.hypot(
          nextPos.x - prevPos.x,
          nextPos.y - prevPos.y,
          nextPos.z - prevPos.z
        )

        const hitResult = resolveSweptFlareStep(
          prevPos,
          nextPos,
          this._currentMaze,
          this._propCollisionIndex,
          enemiesList,
          { radius: FLARE_PROJECTILE_RADIUS }
        )

        if (hitResult.hit) {
          // Transfer the projectile's pooled light directly to the impact flash so
          // ownership moves cleanly without allocating an extra light or dropping illumination.
          const inheritedLightSlot = proj.lightSlot || null
          proj.lightSlot = null
          proj.light = null
          if (hitResult.kind === 'enemy' && hitResult.enemy) {
            this._handleFlareImpactOnEnemy(hitResult.enemy, hitResult.point, inheritedLightSlot)
          } else {
            this._handleFlareImpactOnEnvironment(hitResult.point, hitResult.kind, inheritedLightSlot)
          }
          this._disposeFlareProjectile(proj)
          this._flareProjectiles.splice(i, 1)
          continue
        }

        proj.position.x = nextPos.x
        proj.position.y = nextPos.y
        proj.position.z = nextPos.z
        proj.age += delta
        proj.distanceTraveled += stepDist

        if (
          proj.age >= proj.maxLifetime ||
          proj.distanceTraveled >= proj.maxDistance
        ) {
          this._disposeFlareProjectile(proj)
          this._flareProjectiles.splice(i, 1)
          continue
        }

        if (proj.light) {
          proj.light.position.set(nextPos.x, nextPos.y, nextPos.z)
          proj.light.intensity = 3.0 + 0.65 * Math.sin(proj.age * 36)
        }
        if (proj.group) {
          proj.group.position.set(nextPos.x, nextPos.y, nextPos.z)
          const pulse = 1 + 0.14 * Math.sin(proj.age * 42)
          if (proj.glowMesh) {
            proj.glowMesh.scale.setScalar(pulse)
          }
          if (proj.sparks) {
            const speed = Math.max(1e-3, Math.hypot(proj.velocity.x, proj.velocity.y, proj.velocity.z))
            const nx = proj.velocity.x / speed
            const ny = proj.velocity.y / speed
            const nz = proj.velocity.z / speed
            for (let s = 0; s < proj.sparks.length; s += 1) {
              const sp = proj.sparks[s]
              const jitter = 0.015 * Math.sin(proj.age * 34 + sp.phase)
              sp.mesh.position.set(
                -nx * sp.offset + jitter,
                -ny * sp.offset + Math.abs(jitter) * 0.5,
                -nz * sp.offset - jitter
              )
            }
          }
        }
      }
    }

    if (this._flareImpacts.length > 0) {
      for (let i = this._flareImpacts.length - 1; i >= 0; i -= 1) {
        const impact = this._flareImpacts[i]
        if (!impact) {
          this._flareImpacts.splice(i, 1)
          continue
        }
        impact.age += delta
        const t = Math.min(1, impact.age / Math.max(0.05, impact.duration))
        if (t >= 1) {
          this._disposeFlareImpact(impact)
          this._flareImpacts.splice(i, 1)
          continue
        }
        const fade = 1 - t
        const baseScale = impact.baseScale || 1
        if (impact.flashMesh) {
          impact.flashMesh.scale.setScalar(baseScale * (1 + t * 1.4))
          impact.flashMat.opacity = 0.9 * fade
        }
        if (impact.coreMesh) {
          impact.coreMesh.scale.setScalar(baseScale * Math.max(0.2, 1 - t * 0.6))
          impact.coreMat.opacity = 0.95 * fade
        }
        if (impact.light) {
          impact.light.intensity = impact.baseIntensity * fade * fade
        }
      }
    }
  }

  applyDamage(amount, meta = {}) {
    if (
      this.isDisposed ||
      this.isGameOver ||
      this.hasWon ||
      this.isSpawnSequenceActive() ||
      this.isExtractionSequenceActive() ||
      this.isLevelTransitionActive() ||
      this._arrivalActive ||
      this.health <= 0 ||
      this.damageImmunityTimer > 0
    ) {
      return false
    }

    const dmg = Math.max(0, Number(amount) || 0)
    if (dmg <= 0) return false

    const wardingCount = this._activeEffects?.wardingCharmsCount || 0
    if (wardingCount > 0) {
      this._activeEffects = {
        ...this._activeEffects,
        wardingCharmsCount: wardingCount - 1,
      }
      this.damageImmunityTimer = this.damageImmunityDuration
      if (meta?.enemyId) {
        this._abortAnyEnteringHidingController('enemy_hit_during_entry')
      }
      if (typeof this._onPlayerDamage === 'function') {
        this._onPlayerDamage({
          damage: dmg,
          health: this.health,
          maxHealth: this.maxHealth,
          enemyId: meta?.enemyId || null,
          hazardId: meta?.hazardId || null,
          hazardType: meta?.hazardType || null,
          isGameOver: false,
          absorbedByWardingCharm: true,
        })
      }
      return false
    }

    const prevHealth = this.health
    const nextHealth = Math.max(0, prevHealth - dmg)
    const healthDelta = prevHealth - nextHealth
    if (healthDelta <= 0) return false

    this.health = nextHealth
    this.damageImmunityTimer = this.damageImmunityDuration
    this.damageFeedbackTimer = 0.55
    this.cameraShakeIntensity =
      this.cameraShakeEnabled && !this.horrorDirector?.reducedMotion ? 0.28 : 0

    if (this.furnitureController?.isActive?.()) {
      this.furnitureController.interruptHandling({ immediate: true, reason: 'damage' })
    }
    if (this.pipesController?.isActive?.()) {
      this.pipesController.interruptHandling({ immediate: true, reason: 'damage' })
    }
    if (this.steamRepairController?.isActive?.()) {
      const activeRepairHazardId =
        this.steamRepairController.getActiveHazard?.()?.id || null
      const isSelfSteamTick =
        Boolean(meta?.hazardId) &&
        Boolean(activeRepairHazardId) &&
        meta.hazardId === activeRepairHazardId &&
        !meta?.enemyId
      if (!isSelfSteamTick) {
        this.steamRepairController.interruptRepair({ immediate: true, reason: 'damage' })
      }
    }
    if (this.electricalWiringController?.isActive?.()) {
      this.electricalWiringController.interruptNeutralize({ immediate: true, reason: 'damage' })
    }
    if (this.floorGrateController?.isActive?.()) {
      this.floorGrateController.interruptSecure({ immediate: true, reason: 'damage' })
    }
    if (this.wallCollapseController?.isActive?.()) {
      this.wallCollapseController.interruptClear({ immediate: true, reason: 'damage' })
    }
    if (this.waterTankController?.isActive?.()) {
      this.waterTankController.interruptClear({ immediate: true, reason: 'damage' })
    }
    if (this.suspendedMachineryController?.isActive?.()) {
      this.suspendedMachineryController.interruptClear({ immediate: true, reason: 'damage' })
    }
    if (this.ventilationDuctController?.isActive?.()) {
      this.ventilationDuctController.interruptClear({ immediate: true, reason: 'damage' })
    }

    const isGameOver = this.health <= 0
    if (!isGameOver && this.metalCupboardController?.isActive?.()) {
      this.metalCupboardController.handleDamage({ lethal: false })
    }
    if (!isGameOver && this.elevatedPlatformController?.isActive?.()) {
      this.elevatedPlatformController.handleDamage({ lethal: false })
    }
    if (!isGameOver && this.pipeCrawlspaceController?.isActive?.()) {
      this.pipeCrawlspaceController.handleDamage({ lethal: false })
    }
    if (!isGameOver && this.machineryController?.isActive?.()) {
      this.machineryController.handleDamage({ lethal: false })
    }
    if (!isGameOver && this.wallAlcoveController?.isActive?.()) {
      this.wallAlcoveController.handleDamage({ lethal: false })
    }
    if (!isGameOver && this.heavyCurtainsController?.isActive?.()) {
      this.heavyCurtainsController.handleDamage({ lethal: false })
    }
    if (!isGameOver && this.floorHatchController?.isActive?.()) {
      this.floorHatchController.handleDamage({ lethal: false })
    }
    if (!isGameOver && this.storageShelvesController?.isActive?.()) {
      this.storageShelvesController.handleDamage({ lethal: false })
    }
    if (isGameOver) {
      this.isGameOver = true
      this._syncCeilingLights(this._devBrightnessOverride ? 1 : null, {
        advanceOutage: false,
      })
      this.furnitureController?.reset?.()
      this.pipesController?.reset?.()
      this.steamRepairController?.reset?.()
      this.electricalWiringController?.reset?.()
      this.floorGrateController?.reset?.()
      this.wallCollapseController?.reset?.()
      this.waterTankController?.reset?.()
      this.suspendedMachineryController?.reset?.()
      this.ventilationDuctController?.reset?.()
      this.metalCupboardController?.reset?.()
      this.elevatedPlatformController?.reset?.()
      this.pipeCrawlspaceController?.reset?.()
      this.machineryController?.reset?.()
      this.wallAlcoveController?.reset?.()
      this.heavyCurtainsController?.reset?.()
      this.floorHatchController?.reset?.()
      this.storageShelvesController?.reset?.()
      if (this._motionSample) {
        this._motionSample.electricalNeutralize = null
        this._motionSample.floorGrate = null
        this._motionSample.wallCollapse = null
        this._motionSample.waterTank = null
        this._motionSample.suspendedMachinery = null
        this._motionSample.ventilationDuct = null
        this._motionSample.metalCupboard = null
        this._motionSample.elevatedPlatform = null
        this._motionSample.pipeCrawlspace = null
        this._motionSample.machinery = null
        this._motionSample.wallAlcove = null
        this._motionSample.heavyCurtains = null
        this._motionSample.floorHatch = null
        this._motionSample.storageShelves = null
      }
      this._playerAnimator?.reset?.()
      this._activeEffects = null
      this._syncSpiritLanternLighting()
      this.enemyManager?.clearTemporaryEffects?.()
      this._motionSample.moved = false
      this._motionSample.actualSpeed = 0
      this._notifyStealthChange(true)
    }

    if (typeof this._onPlayerDamage === 'function') {
      this._onPlayerDamage({
        damage: dmg,
        health: this.health,
        maxHealth: this.maxHealth,
        enemyId: meta?.enemyId || null,
        hazardId: meta?.hazardId || null,
        hazardType: meta?.hazardType || null,
        isGameOver,
      })
    }

    if (isGameOver) {
      this._activeHorrorEventType = null
      if (!this._deathVocalPlayed) {
        this._deathVocalPlayed = true
        this.audioEngine?.playPlayerDeathVocal?.()
      }
      this.audioEngine?.onGameOver()
      this.horrorDirector?.onGameOver()
      this._onGameOver?.({
        enemyId: meta?.enemyId || null,
        hazardId: meta?.hazardId || null,
        hazardType: meta?.hazardType || null,
      })
    } else {
      this.audioEngine?.playPlayerDamageVocal?.({
        damageAmount: healthDelta,
        enemyId: meta?.enemyId || null,
        enemyType: meta?.enemyType || null,
        hazardId: meta?.hazardId || null,
        hazardType: meta?.hazardType || null,
      })
    }

    return true
  }

  /**
   * Returns the active bounded hazard movement speed multiplier (always in [0.5, 1.0]).
   */
  getMovementSpeedMultiplier() {
    if (this._hazardSlowdownTimer <= 0) return 1.0
    return Math.max(0.5, Math.min(1.0, this._hazardSlowdownMultiplier))
  }

  /**
   * Applies a bounded, temporary movement slowdown (e.g. rushing water surge).
   * Clamped so the player can never be permanently slowed or trapped.
   */
  applyHazardSlowdown(speedMultiplier = 1.0, duration = 0) {
    if (
      this.isDisposed ||
      this.isGameOver ||
      this.hasWon ||
      !Number.isFinite(speedMultiplier) ||
      !Number.isFinite(duration) ||
      duration <= 0 ||
      speedMultiplier >= 1.0
    ) {
      return false
    }
    const clampedMult = Math.max(0.5, Math.min(1.0, speedMultiplier))
    const clampedDur = Math.max(0, Math.min(2.5, duration))
    if (this._hazardSlowdownTimer <= 0 || clampedMult < this._hazardSlowdownMultiplier) {
      this._hazardSlowdownMultiplier = clampedMult
    }
    this._hazardSlowdownTimer = Math.max(this._hazardSlowdownTimer, clampedDur)
    return true
  }

  getMovementConfig() {
    return { ...this.movementConfig }
  }

  updateMovementConfig(partialConfig = {}) {
    if (this.isDisposed || !partialConfig || typeof partialConfig !== 'object') {
      return this.getMovementConfig()
    }
    this.movementConfig = {
      ...this.movementConfig,
      ...partialConfig,
    }
    if (this._moveCollisionOptions) {
      this._moveCollisionOptions.radius = this.movementConfig.radius
    }
    return this.getMovementConfig()
  }

  getPlayerWorldPosition() {
    return { ...this._playerWorldPos }
  }

  getPlayerGridCell() {
    if (this._currentMaze) {
      const gridCell = worldToGrid(
        this._playerWorldPos.x,
        this._playerWorldPos.z,
        this._currentMaze
      )
      if (gridCell) return gridCell
    }
    return this._lastGridCell ? { ...this._lastGridCell } : null
  }

  setInputSource(source) {
    if (typeof source === 'function') {
      this._inputSource = source
    } else if (source && typeof source === 'object') {
      this._inputSource = () => source
    } else {
      this._inputSource = null
    }
  }

  setMovementOptions(options = {}) {
    this._movementOptions = options && typeof options === 'object' ? options : {}
  }

  getCameraMode() {
    return this.cameraRig?.getMode?.() ?? null
  }

  setCameraMode(mode, options = {}) {
    if (this.isDisposed || !this.cameraRig) return null
    if (this._playerWorldPos && this.isAnyHazardInteractionActive()) {
      const targetMode =
        mode === CAMERA_MODES.FIRST_PERSON || mode === CAMERA_MODES.THIRD_PERSON
          ? mode
          : this.cameraRig.getMode()
      const fpEyeOffset =
        targetMode === CAMERA_MODES.FIRST_PERSON
          ? this._fpHazardClearance?.active
            ? this._fpHazardClearance.eyeOffsetY
            : this._getHazardFirstPersonEyeOffsetY()
          : 0
      this.cameraRig.setPlayerPosition(
        this._playerWorldPos.x,
        this._playerWorldPos.y + fpEyeOffset,
        this._playerWorldPos.z
      )
    }
    const prevMode = this.cameraRig.getMode()
    const nextMode = this.cameraRig.setMode(mode, options)
    if (prevMode !== nextMode) {
      if (nextMode === CAMERA_MODES.THIRD_PERSON) {
        this._resetFirstPersonHazardClearance({ restorePivot: true })
      }
      this._resetFirstPersonBodyFollowState({
        alignBodyToCamera: nextMode === CAMERA_MODES.THIRD_PERSON,
      })
      // Preserve selected slot, ammo, chamber, and active reload across FP/TP switches,
      // while safely releasing active aim during animated camera transitions.
      if (!options?.immediate && this._weaponState === WEAPON_STATES.AIMING) {
        this.setWeaponAiming(false)
      }
    }
    this._beginCameraVisibilityHandoff(
      prevMode,
      nextMode,
      Boolean(options?.immediate)
    )
    if (prevMode !== nextMode && this.floorHatchController?.isActive?.()) {
      this.floorHatchController.syncCameraModeState({
        immediate: Boolean(options?.immediate),
      })
    }
    this.syncPlayerVisibility()
    if (prevMode !== nextMode) {
      this.rubbleController?.syncCarriedMeshToHands?.()
      this.pipesController?.syncCarriedMeshToHands?.()
    }
    this._syncFlashlightRig()
    this._updateFlashlightShadowCache()
    return nextMode
  }

  toggleCameraMode(options = {}) {
    if (this.isDisposed || !this.cameraRig || this.isGameOver || this.hasWon) {
      return null
    }
    const nextMode =
      this.cameraRig.getMode() === CAMERA_MODES.THIRD_PERSON
        ? CAMERA_MODES.FIRST_PERSON
        : CAMERA_MODES.THIRD_PERSON
    return this.setCameraMode(nextMode, options)
  }

  getThirdPersonCameraMode() {
    return this.cameraRig?.getThirdPersonCameraMode?.() ?? null
  }

  setThirdPersonCameraMode(mode, options = {}) {
    if (this.isDisposed || !this.cameraRig) return null
    const nextMode = this.cameraRig.setThirdPersonCameraMode(mode, options)
    this.syncPlayerVisibility()
    this._syncFlashlightRig()
    this._updateFlashlightShadowCache()
    return nextMode
  }

  getCameraDistancePreset() {
    return this.cameraRig?.getCameraDistancePreset?.() ?? null
  }

  getCameraFollowDistance() {
    return this.cameraRig?.getFollowDistance?.() ?? null
  }

  setCameraDistancePreset(preset, options = {}) {
    if (this.isDisposed || !this.cameraRig) return null
    const nextPreset = this.cameraRig.setCameraDistancePreset(preset, options)
    this._updateFlashlightShadowCache()
    this._onCameraDistanceChange?.(
      nextPreset,
      this.cameraRig.getFollowDistance()
    )
    return nextPreset
  }

  cycleCameraDistance(options = {}) {
    if (this.isDisposed || !this.cameraRig || this.isGameOver || this.hasWon) {
      return null
    }
    const nextPreset = this.cameraRig.cycleCameraDistance(options)
    this._updateFlashlightShadowCache()
    this._onCameraDistanceChange?.(
      nextPreset,
      this.cameraRig.getFollowDistance()
    )
    return nextPreset
  }

  updateCameraConfig(partialConfig = {}) {
    if (this.isDisposed || !this.cameraRig) return null
    let shouldRenderFrame = false
    if (partialConfig && typeof partialConfig === 'object') {
      if (typeof partialConfig.cameraShake === 'boolean') {
        this.cameraShakeEnabled = partialConfig.cameraShake
        if (!this.cameraShakeEnabled) {
          this.cameraShakeIntensity = 0
          this.cameraRig.setShakeRoll(0)
        }
      }
      if (
        partialConfig.fov !== null &&
        partialConfig.fov !== undefined &&
        typeof partialConfig.fov !== 'boolean' &&
        Number.isFinite(Number(partialConfig.fov))
      ) {
        const nextBaseFov = Math.max(
          MIN_CAMERA_FOV,
          Math.min(MAX_CAMERA_FOV, Number(partialConfig.fov))
        )
        this.config.fov = nextBaseFov
        if (this.camera) {
          const currentAspect =
            Number.isFinite(this.camera.aspect) && this.camera.aspect > 0
              ? this.camera.aspect
              : 16 / 9
          const nextEffectiveFov = this._getEffectiveVerticalFov(currentAspect)
          if (Math.abs(this.camera.fov - nextEffectiveFov) > 1e-4) {
            this.camera.fov = nextEffectiveFov
            this.camera.updateProjectionMatrix?.()
            if (this._lastViewportMetrics) {
              this._lastViewportMetrics.fov = nextEffectiveFov
            }
            shouldRenderFrame = true
          }
        }
      }
    }
    const prevMode = this.cameraRig.getMode()
    const nextConfig = this.cameraRig.updateConfig(partialConfig)
    const nextMode = this.cameraRig.getMode()
    if (nextMode !== prevMode) {
      this._beginCameraVisibilityHandoff(prevMode, nextMode, false)
    }
    this.syncPlayerVisibility()
    this._syncFlashlightRig()
    this._updateFlashlightShadowCache()
    if (shouldRenderFrame && this.isPaused) {
      this.renderFrame()
    }
    return nextConfig
  }

  /**
   * Repositions the 3D player character and camera rig anchor in world space
   * without rebuilding maze geometry or restarting the WebGLRenderer.
   */
  setPlayerWorldPosition(xOrVec, y = 0, z = 0, options = {}) {
    if (this.isDisposed) return null

    if (!options?.preserveSpawnSequence && this.isSpawnSequenceActive()) {
      this.cancelSpawnSequence({ syncYaw: false })
    }
    if (!options?.preserveExtractionSequence && this.isExtractionSequenceActive()) {
      this.cancelExtractionSequence()
    }

    let nextX = this._playerWorldPos.x
    let nextY = this._playerWorldPos.y
    let nextZ = this._playerWorldPos.z

    if (xOrVec && typeof xOrVec === 'object') {
      if (Number.isFinite(xOrVec.x)) nextX = xOrVec.x
      if (Number.isFinite(xOrVec.y)) nextY = xOrVec.y
      if (Number.isFinite(xOrVec.z)) nextZ = xOrVec.z
    } else if (
      Number.isFinite(xOrVec) &&
      Number.isFinite(y) &&
      Number.isFinite(z)
    ) {
      nextX = xOrVec
      nextY = y
      nextZ = z
    }

    if (
      !options?.preserveVerticalState &&
      !options?.preserveSpawnSequence &&
      !options?.preserveExtractionSequence &&
      !this.floorHatchController?.isActive?.() &&
      !this.storageShelvesController?.isActive?.() &&
      this._currentMaze
    ) {
      const floorY = getElevatorFloorHeightAtWorld(nextX, nextZ, this._currentMaze)
      if (nextY < floorY) {
        nextY = floorY
      }
    }

    if (!options?.preserveVerticalState) {
      this._resetPlayerVerticalState()
    }

    this._playerWorldPos.x = nextX
    this._playerWorldPos.y = nextY
    this._playerWorldPos.z = nextZ
    if (!options?.preservePickupSweep) {
      this._syncPickupPrevWorldPos()
    }
    this._playerFrameVelocity.x = 0
    this._playerFrameVelocity.z = 0

    if (this._currentMaze) {
      const cell = worldToGrid(nextX, nextZ, this._currentMaze)
      if (cell) {
        this._lastGridCell = cell
      }
    }

    let targetYaw = options?.yaw
    let targetPitch = options?.pitch
    if (!Number.isFinite(targetYaw) && this._currentMaze?.start) {
      const startW = gridToWorld(
        this._currentMaze.start.row,
        this._currentMaze.start.col,
        this._currentMaze
      )
      if (
        startW &&
        Math.hypot(nextX - startW.x, nextZ - startW.z) < 1.0 &&
        Number.isFinite(this._currentInitialYaw)
      ) {
        targetYaw = this._currentInitialYaw
        targetPitch = 0
      }
    }

    if (this.cameraRig) {
      this.cameraRig.setPlayerPosition(nextX, nextY, nextZ)
      if (targetYaw !== undefined) {
        this.cameraRig.setLookDirection(
          targetYaw,
          Number.isFinite(targetPitch) ? targetPitch : 0
        )
      }
      if (options?.immediate) {
        this.cameraRig.snap()
        this._clearCameraVisibilityHandoff()
        this.syncPlayerVisibility()
      }
    }

    this._syncFlashlightRig()

    if (this._playerGroup) {
      const res = positionPlayerAtWorld(
        this._playerGroup,
        nextX,
        nextY,
        nextZ,
        options?.yaw
      )
      this._updateFlashlightShadowCache()
      return res
    }

    this._updateFlashlightShadowCache()
    return { ...this._playerWorldPos }
  }

  /**
   * Repositions the 3D player character and camera rig anchor to discrete
   * `(row, col)` using canonical `gridToWorld()` without rebuilding the maze.
   */
  setPlayerGridPosition(row, col, options = {}) {
    if (this.isDisposed || !this._currentMaze) {
      return null
    }

    const worldPos = gridToWorld(row, col, this._currentMaze)
    if (!worldPos) {
      return null
    }

    const y = Number.isFinite(options?.y)
      ? options.y
      : getElevatorFloorHeightAtWorld(worldPos.x, worldPos.z, this._currentMaze)
    const updated = this.setPlayerWorldPosition(worldPos.x, y, worldPos.z, options)
    this._lastGridCell = { row, col }
    if (options?.immediate) {
      this._motionSample.moved = false
      this._motionSample.isSprinting = false
      this._motionSample.actualSpeed = 0
      this._playerAnimator?.reset()
    }
    return updated
  }

  setLookDirection(yaw, pitch) {
    if (this.isDisposed) return
    if (this.cameraRig) {
      this.cameraRig.setLookDirection(yaw, pitch)
    }
    if (this._playerGroup && Number.isFinite(yaw)) {
      this._playerGroup.rotation.y = normalizeAngleSigned(yaw)
    }
    this._resetFirstPersonBodyFollowState()
    this._syncFlashlightRig()
    this._updateFlashlightShadowCache()
  }

  applyLookDelta(deltaX = 0, deltaY = 0, options = {}) {
    if (
      this.isDisposed ||
      !this.cameraRig ||
      this._levelTransitionActive ||
      this._arrivalLookLocked
    ) {
      return false
    }
    this.cameraRig.applyLookDelta(deltaX, deltaY, options)
    if (
      this._playerGroup &&
      !this.cameraRig.isFreeLookActive() &&
      !this.isExtractionSequenceActive() &&
      !this.isPlayerInActiveHidingController()
    ) {
      const look = this.cameraRig.getLookDirection()
      if (this._isOrdinaryFirstPersonEmbodiedActive()) {
        const bodyYaw = Number.isFinite(this._playerGroup.rotation.y)
          ? this._playerGroup.rotation.y
          : look.yaw
        const yawDelta = normalizeAngleSigned(look.yaw - bodyYaw)
        const isActivelyMoving = Boolean(this._motionSample?.moved)
        if (isActivelyMoving && Math.abs(yawDelta) <= 0.025) {
          this._playerGroup.rotation.y = normalizeAngleSigned(look.yaw)
          if (this._fpBodyFollow) {
            this._fpBodyFollow.catchingUp = false
            this._fpBodyFollow.yawDelta = 0
            this._fpBodyFollow.pitch = look.pitch
          }
        } else {
          const configuredDeadzone = Number.isFinite(
            this.config?.fpStationaryYawDeadzoneRad
          )
            ? Math.max(
                0.1,
                Math.min(Math.PI * 0.45, this.config.fpStationaryYawDeadzoneRad)
              )
            : FP_STATIONARY_YAW_DEADZONE_RAD
          if (this._fpBodyFollow) {
            if (!isActivelyMoving && Math.abs(yawDelta) > configuredDeadzone) {
              this._fpBodyFollow.catchingUp = true
            }
            this._fpBodyFollow.yawDelta = yawDelta
            this._fpBodyFollow.pitch = look.pitch
          }
        }
      } else {
        const yawOffset = this.isSpawnSequenceActive()
          ? this._elevatorExitSequence._currentYawOffset || 0
          : 0
        this._playerGroup.rotation.y = look.yaw + yawOffset
      }
    }
    this._syncFlashlightRig()
    this._updateFlashlightShadowCache()
    return true
  }

  getPlayerTraversalState() {
    return {
      grounded: Boolean(this._playerGrounded),
      verticalVelocity: Number.isFinite(this._playerVerticalVelocity)
        ? this._playerVerticalVelocity
        : 0,
      isTraversingPipe: Boolean(this._isTraversingPipe),
      obstacleHeight: this._traversalSampleOut ? this._traversalSampleOut.height : 0,
      onCrest: Boolean(this._traversalSampleOut?.onCrest),
      colliderId: this._activeTraversalColliderId,
      playerY: Number.isFinite(this._playerWorldPos?.y) ? this._playerWorldPos.y : 0,
    }
  }

  _resetPlayerVerticalState() {
    this._playerGrounded = true
    this._playerVerticalVelocity = 0
    this._isTraversingPipe = false
    this._activeTraversalColliderId = null
    this._verticalGroundedThisFrame = false
    if (this._traversalSampleOut) {
      this._traversalSampleOut.height = 0
      this._traversalSampleOut.onObstacle = false
      this._traversalSampleOut.onCrest = false
      this._traversalSampleOut.colliderId = null
      this._traversalSampleOut.stepHeight = 0
      this._traversalSampleOut.localZ = 0
    }
  }

  _updatePlayerVerticalGrounding(delta = 0, options = {}) {
    this._verticalGroundedThisFrame = true
    if (
      this.isDisposed ||
      !this._currentMaze ||
      this.isSpawnSequenceActive() ||
      this.isExtractionSequenceActive() ||
      this.isLevelTransitionActive() ||
      this._arrivalActive ||
      this.hidingSpotManager?.isPlayerHiding?.() ||
      this.isPlayerInActiveHidingController()
    ) {
      return false
    }

    const safeDelta = Number.isFinite(delta) && delta > 0 ? delta : 0
    const x = this._playerWorldPos.x
    const z = this._playerWorldPos.z
    const baseFloorY = getElevatorFloorHeightAtWorld(x, z, this._currentMaze)
    const maxStepHeight = Number.isFinite(this._moveCollisionOptions?.maxStepHeight)
      ? this._moveCollisionOptions.maxStepHeight
      : DEFAULT_MAX_STEP_HEIGHT
    const sample = sampleTraversableObstacleHeight(
      x,
      z,
      this.movementConfig.radius,
      this._propCollisionIndex,
      maxStepHeight,
      this._traversalSampleOut
    )

    const targetY = baseFloorY + sample.height
    const curY = Number.isFinite(this._playerWorldPos.y)
      ? this._playerWorldPos.y
      : baseFloorY
    let nextY = curY

    if (Math.abs(targetY - curY) <= 1e-4) {
      nextY = targetY
      this._playerVerticalVelocity = 0
      this._playerGrounded = true
    } else if (targetY > curY) {
      const maxRise =
        safeDelta > 0 ? PLAYER_STEP_UP_SPEED * safeDelta : targetY - curY
      nextY = Math.min(targetY, curY + maxRise)
      this._playerVerticalVelocity = 0
      this._playerGrounded = true
    } else {
      const drop = curY - targetY
      if (
        this._playerGrounded &&
        (sample.onObstacle || drop <= PLAYER_RAMP_SNAP_DROP)
      ) {
        const maxDrop =
          safeDelta > 0 ? PLAYER_STEP_DOWN_SPEED * safeDelta : drop
        nextY = Math.max(targetY, curY - maxDrop)
        this._playerVerticalVelocity = 0
        this._playerGrounded = true
      } else if (safeDelta > 0) {
        this._playerVerticalVelocity = Math.max(
          -PLAYER_MAX_FALL_SPEED,
          this._playerVerticalVelocity - PLAYER_TRAVERSAL_GRAVITY * safeDelta
        )
        nextY = curY + this._playerVerticalVelocity * safeDelta
        if (nextY <= targetY + 1e-4) {
          nextY = targetY
          this._playerVerticalVelocity = 0
          this._playerGrounded = true
        } else {
          this._playerGrounded = false
        }
      }
    }

    this._isTraversingPipe = Boolean(
      sample.onObstacle || nextY - baseFloorY > 1e-3
    )
    this._activeTraversalColliderId = sample.onObstacle ? sample.colliderId : null

    const yChanged = Math.abs(nextY - curY) > 1e-6
    this._playerWorldPos.y = nextY

    if (yChanged || options?.forceSync) {
      if (this._playerGroup) {
        this._playerGroup.position.set(x, nextY, z)
      }
      if (this.cameraRig) {
        const fpEyeOffset =
          this.cameraRig.getMode?.() === CAMERA_MODES.FIRST_PERSON
            ? this._fpHazardClearance?.active
              ? this._fpHazardClearance.eyeOffsetY
              : this._getHazardFirstPersonEyeOffsetY()
            : 0
        this.cameraRig.setPlayerPosition(x, nextY + fpEyeOffset, z)
      }
      this._syncFlashlightRig()
    }

    return yChanged
  }

  /**
   * Advances continuous player movement using delta-time kinematics,
   * normalized diagonal vectors, maze.grid anti-tunneling collision,
   * optional Wall Pass consumption, and single-fire cell-entry notifications.
   */
  stepMovement(inputState, delta = 0, options = {}) {
    if (!this._steppingSpawnSequence && this.isSpawnSequenceActive()) {
      this.cancelSpawnSequence()
    }
    if (
      this.isDisposed ||
      this.isPaused ||
      this.isGameOver ||
      this.isExtractionSequenceActive() ||
      this.isLevelTransitionActive() ||
      this._arrivalActive ||
      this.hidingSpotManager?.isPlayerHiding?.() ||
      this.metalCupboardController?.isBlockingMovement?.() ||
      this.elevatedPlatformController?.isBlockingMovement?.() ||
      this.pipeCrawlspaceController?.isBlockingMovement?.() ||
      this.machineryController?.isBlockingMovement?.() ||
      this.wallAlcoveController?.isBlockingMovement?.() ||
      this.heavyCurtainsController?.isBlockingMovement?.() ||
      this.floorHatchController?.isBlockingMovement?.() ||
      this.storageShelvesController?.isBlockingMovement?.() ||
      !this._currentMaze?.grid ||
      !inputState ||
      !Number.isFinite(delta) ||
      delta <= 0
    ) {
      this._motionSample.moved = false
      this._motionSample.isSprinting = false
      this._motionSample.actualSpeed = 0
      this._isSprintingThisTick = false
      this._syncPlayerMotionSample()
      this._syncFirstPersonLookMotionSample()
      if (options?.updateAnimation !== false && Number.isFinite(delta) && delta > 0) {
        this._playerAnimator?.update(delta, this._motionSample)
        this._syncFirstPersonHazardClearance(delta)
      }
      return {
        moved: false,
        collided: false,
        hitBoundary: false,
        position: { ...this._playerWorldPos },
        cell: this.getPlayerGridCell(),
        cellChanged: false,
        usedWallPass: false,
        passedWall: null,
        traversingPipe: this._isTraversingPipe,
        grounded: this._playerGrounded,
        steppedOverProp: false,
      }
    }

    const forwardAxis = Number(inputState.forwardAxis) || 0
    const strafeAxis = Number(inputState.strafeAxis) || 0
    if (forwardAxis === 0 && strafeAxis === 0) {
      if (inputState.sprint) {
        this.floorGrateController?.onMovementInput?.(true)
        this.wallCollapseController?.onMovementInput?.(true)
        this.waterTankController?.onMovementInput?.(true)
        this.suspendedMachineryController?.onMovementInput?.(true)
        this.ventilationDuctController?.onMovementInput?.(true)
      }
      if (this.furnitureController?.isHandling?.()) {
        this.furnitureController.stepCoupledMovement(0, 0, delta)
      }
      this._updatePlayerVerticalGrounding(delta)
      this._motionSample.moved = false
      this._motionSample.isSprinting = false
      this._motionSample.actualSpeed = 0
      this._playerFrameVelocity.x = 0
      this._playerFrameVelocity.z = 0
      this._syncPlayerMotionSample()
      this._stepFirstPersonBodyFollow(delta, false)
      if (options?.updateAnimation !== false) {
        this._playerAnimator?.update(delta, this._motionSample)
        this._syncFirstPersonHazardClearance(delta)
        this.rubbleController?.syncCarriedMeshToHands?.()
        this.pipesController?.syncCarriedMeshToHands?.()
      }
      return {
        moved: false,
        collided: false,
        hitBoundary: false,
        position: { ...this._playerWorldPos },
        cell: this.getPlayerGridCell(),
        cellChanged: false,
        usedWallPass: false,
        passedWall: null,
        traversingPipe: this._isTraversingPipe,
        grounded: this._playerGrounded,
        steppedOverProp: false,
      }
    }

    // Safe WASD interruption for active hazard interaction animations
    this.rubbleController?.onMovementInput?.(true)
    this.pipesController?.onMovementInput?.(true)
    this.steamRepairController?.onMovementInput?.(true)
    this.electricalWiringController?.onMovementInput?.(true)
    this.floorGrateController?.onMovementInput?.(true)
    this.wallCollapseController?.onMovementInput?.(true)
    this.waterTankController?.onMovementInput?.(true)
    this.suspendedMachineryController?.onMovementInput?.(true)
    this.ventilationDuctController?.onMovementInput?.(true)

    const isFreeLook = Boolean(this.cameraRig?.isFreeLookActive?.())
    if (this.cameraRig) {
      if (isFreeLook) {
        this.cameraRig.getCameraForwardVector(this._tmpForward)
        this.cameraRig.getCameraRightVector(this._tmpRight)
      } else {
        this.cameraRig.getForwardVector(this._tmpForward)
        this.cameraRig.getRightVector(this._tmpRight)
      }
    } else {
      this._tmpForward.x = 0
      this._tmpForward.z = -1
      this._tmpRight.x = 1
      this._tmpRight.z = 0
    }

    const rawX =
      this._tmpForward.x * forwardAxis + this._tmpRight.x * strafeAxis
    const rawZ =
      this._tmpForward.z * forwardAxis + this._tmpRight.z * strafeAxis
    const mag = Math.hypot(rawX, rawZ)
    if (mag <= 1e-6) {
      this._playerFrameVelocity.x = 0
      this._playerFrameVelocity.z = 0
      this._updatePlayerVerticalGrounding(delta)
      return {
        moved: false,
        collided: false,
        hitBoundary: false,
        position: { ...this._playerWorldPos },
        cell: this.getPlayerGridCell(),
        cellChanged: false,
        usedWallPass: false,
        passedWall: null,
        traversingPipe: this._isTraversingPipe,
        grounded: this._playerGrounded,
        steppedOverProp: false,
      }
    }

    const dirX = rawX / mag
    const dirZ = rawZ / mag

    const isHandlingFurniture = Boolean(this.furnitureController?.isHandling?.())
    const isHandlingPipes = Boolean(this.pipesController?.isHandling?.())

    if (isFreeLook && this.cameraRig && !isHandlingFurniture) {
      const targetYaw = Math.atan2(-dirX, -dirZ)
      const currentYaw = this.cameraRig.getCharacterDirection().yaw
      const angleDiff = Math.atan2(
        Math.sin(targetYaw - currentYaw),
        Math.cos(targetYaw - currentYaw)
      )
      const turnRate = Number.isFinite(this.cameraRig.config?.freeLookTurnSpeed)
        ? Math.max(0, this.cameraRig.config.freeLookTurnSpeed)
        : 14
      const turnAlpha = turnRate <= 0 ? 1 : 1 - Math.exp(-turnRate * delta)
      const nextYaw =
        Math.abs(angleDiff) < 1e-4
          ? targetYaw
          : currentYaw + angleDiff * turnAlpha
      this.cameraRig.setCharacterYaw(nextYaw)
      if (this._playerGroup) {
        this._playerGroup.rotation.y = nextYaw
      }
      this._syncFlashlightRig()
      this._updateFlashlightShadowCache()
    }

    let requestingSprint = Boolean(inputState?.sprint)
    const isCarryingHeavyRubble = Boolean(this.rubbleController?.isCarrying?.())
    if (isCarryingHeavyRubble || isHandlingFurniture || isHandlingPipes) {
      requestingSprint = false
    }
    if (this.isExhausted) {
      if (this.stamina >= 35) {
        this.isExhausted = false
      } else {
        requestingSprint = false
      }
    }

    const isMovingForStamina = mag > 0.1
    const effectiveSprint = requestingSprint && !this.isExhausted && isMovingForStamina
    this._isSprintingThisTick = effectiveSprint
    if (effectiveSprint) {
      if (this.stamina > 0) {
        this.stamina = Math.max(0, this.stamina - this.staminaDrainRate * delta)
        this.recoveryDelayTimer = this.recoveryDelay
        if (this.stamina <= 0) {
          this.isExhausted = true
        }
      } else {
        this.isExhausted = true
      }
    }

    const startX = this._playerWorldPos.x
    const startZ = this._playerWorldPos.z
    const maxStepHeight = Number.isFinite(this._moveCollisionOptions?.maxStepHeight)
      ? this._moveCollisionOptions.maxStepHeight
      : DEFAULT_MAX_STEP_HEIGHT
    const preSample = sampleTraversableObstacleHeight(
      startX,
      startZ,
      this.movementConfig.radius,
      this._propCollisionIndex,
      maxStepHeight,
      this._traversalSampleOut
    )
    const pipeSpeedScale = preSample.onObstacle
      ? FALLING_PIPES_CONSTANTS.traversalSpeedScale
      : 1.0
    const carrySpeedScale = this.rubbleController
      ? this.rubbleController.getMovementSpeedScale()
      : 1.0
    const furnitureSpeedScale = this.furnitureController
      ? this.furnitureController.getMovementSpeedScale()
      : 1.0
    const pipesSpeedScale = this.pipesController
      ? this.pipesController.getMovementSpeedScale()
      : 1.0

    const baseSpeed = effectiveSprint
      ? this.movementConfig.sprintSpeed
      : this.movementConfig.walkSpeed
    const speed =
      baseSpeed *
      this.getMovementSpeedMultiplier() *
      pipeSpeedScale *
      carrySpeedScale *
      furnitureSpeedScale *
      pipesSpeedScale
    const stepDist = Math.max(0, speed) * delta
    const deltaX = dirX * stepDist
    const deltaZ = dirZ * stepDist

    const prevCell =
      this._lastGridCell ||
      worldToGrid(startX, startZ, this._currentMaze) ||
      this._currentMaze.start ||
      null

    this._moveCollisionOptions.radius = this.movementConfig.radius
    this._moveCollisionOptions.propColliders = this._propCollisionIndex
    this._moveCollisionOptions.allowStepOver = true
    this._moveCollisionOptions.maxStepHeight = maxStepHeight

    let moveResult
    let nextX
    let nextZ
    let usedWallPass = false
    let passedWall = null

    if (isHandlingFurniture) {
      const coupledRes = this.furnitureController.stepCoupledMovement(
        deltaX,
        deltaZ,
        delta
      )
      nextX = this._playerWorldPos.x
      nextZ = this._playerWorldPos.z
      moveResult = {
        x: nextX,
        z: nextZ,
        collided: Boolean(coupledRes?.collided || coupledRes?.blocked),
        hitBoundary: false,
        blockingCells: [],
        steppedOverProp: false,
      }
    } else if (isHandlingPipes) {
      const coupledRes = this.pipesController.stepCoupledMovement(
        deltaX,
        deltaZ,
        delta
      )
      nextX = this._playerWorldPos.x
      nextZ = this._playerWorldPos.z
      moveResult = {
        x: nextX,
        z: nextZ,
        collided: Boolean(coupledRes?.collided || coupledRes?.blocked),
        hitBoundary: false,
        blockingCells: [],
        steppedOverProp: false,
      }
    } else {
      moveResult = moveWithSubsteps(
        startX,
        startZ,
        deltaX,
        deltaZ,
        this._currentMaze,
        this._moveCollisionOptions
      )
      nextX = moveResult.x
      nextZ = moveResult.z
    }

    const wallPassArmed =
      !isHandlingFurniture &&
      (typeof options?.wallPassArmed === 'boolean'
        ? options.wallPassArmed
        : Boolean(this._movementOptions?.getWallPassArmed?.()))

    // Preserve exact Wall Pass rules: only trigger on intentional push into a
    // single interior wall with a walkable tile directly beyond it.
    if (
      wallPassArmed &&
      moveResult.collided &&
      prevCell &&
      moveResult.blockingCells.length > 0
    ) {
      let bestWallPass = null
      let bestDot = 0.72

      for (let i = 0; i < moveResult.blockingCells.length; i += 1) {
        const block = moveResult.blockingCells[i]
        const dRow = block.row - prevCell.row
        const dCol = block.col - prevCell.col
        if (Math.abs(dRow) + Math.abs(dCol) !== 1) continue

        const dot = dCol * dirX + dRow * dirZ
        if (dot <= bestDot) continue

        const wp = resolveWallPassStep(
          this._currentMaze.grid,
          block.row,
          block.col,
          { row: dRow, col: dCol }
        )
        if (wp.allowed && wp.landing) {
          bestDot = dot
          bestWallPass = {
            landing: wp.landing,
            wallTile: wp.wallTile,
          }
        }
      }

      if (bestWallPass) {
        const landingWorld = gridToWorld(
          bestWallPass.landing.row,
          bestWallPass.landing.col,
          this._currentMaze
        )
        if (landingWorld) {
          nextX = landingWorld.x
          nextZ = landingWorld.z
          usedWallPass = true
          passedWall = bestWallPass.wallTile
          this.collectibleManager?.spawnBurstAtCell(
            'wall_pass',
            bestWallPass.wallTile.row,
            bestWallPass.wallTile.col,
            this._currentMaze
          )
        }
      }
    }

    const actualDistance = Math.hypot(nextX - startX, nextZ - startZ)
    const moved = actualDistance > 1e-6
    const actualSpeed = moved && delta > 1e-5 ? actualDistance / delta : 0

    if (usedWallPass) {
      if (this._currentMaze && this._propCollisionIndex) {
        const pushRes = resolveSafePushOut(nextX, nextZ, this._currentMaze, {
          radius: this.movementConfig.radius,
          propColliders: this._propCollisionIndex,
          ignoreTraversable: true,
        })
        nextX = pushRes.x
        nextZ = pushRes.z
      }
      const nextY = getElevatorFloorHeightAtWorld(nextX, nextZ, this._currentMaze)
      this._resetPlayerVerticalState()
      this._playerWorldPos.x = nextX
      this._playerWorldPos.y = nextY
      this._playerWorldPos.z = nextZ
      this._syncPickupPrevWorldPos()

      if (this._playerGroup) {
        this._playerGroup.position.set(nextX, nextY, nextZ)
        if (this.cameraRig) {
          this._playerGroup.rotation.y = this.cameraRig.getLookDirection().yaw
        }
      }

      this._updatePlayerVerticalGrounding(0, { forceSync: true })
      if (this.cameraRig) {
        this.cameraRig.setPlayerPosition(
          this._playerWorldPos.x,
          this._playerWorldPos.y,
          this._playerWorldPos.z
        )
        this.cameraRig.snap()
        this._clearCameraVisibilityHandoff()
        this._resetFirstPersonBodyFollowState()
        this.syncPlayerVisibility()
      }
      this._syncFlashlightRig()
    } else {
      if (moved) {
        this._playerWorldPos.x = nextX
        this._playerWorldPos.z = nextZ
        if (this._playerGroup && this.cameraRig && !isHandlingFurniture && !isFreeLook) {
          if (this._isOrdinaryFirstPersonEmbodiedActive()) {
            this._stepFirstPersonBodyFollow(delta, true)
          } else {
            this._playerGroup.rotation.y = this.cameraRig.getLookDirection().yaw
          }
        }
      } else if (this._isOrdinaryFirstPersonEmbodiedActive()) {
        this._stepFirstPersonBodyFollow(delta, true)
      }
      this._updatePlayerVerticalGrounding(delta, { forceSync: moved })
    }

    if (usedWallPass) {
      this._motionSample.moved = false
      this._motionSample.isSprinting = false
      this._motionSample.actualSpeed = 0
      this._playerFrameVelocity.x = 0
      this._playerFrameVelocity.z = 0
      this._playerAnimator?.reset()
    } else {
      this._motionSample.moved = moved && actualSpeed > 0.05
      this._motionSample.actualSpeed = actualSpeed
      this._motionSample.walkSpeed = this.movementConfig.walkSpeed
      this._motionSample.sprintSpeed = this.movementConfig.sprintSpeed
      this._motionSample.isSprinting =
        effectiveSprint &&
        this._motionSample.moved &&
        actualSpeed > this.movementConfig.walkSpeed * 1.1
      if (moved && delta > 1e-5) {
        this._playerFrameVelocity.x = (nextX - startX) / delta
        this._playerFrameVelocity.z = (nextZ - startZ) / delta
      } else {
        this._playerFrameVelocity.x = 0
        this._playerFrameVelocity.z = 0
      }
    }

    this._syncPlayerMotionSample()
    this._syncFirstPersonLookMotionSample()
    if (options?.updateAnimation !== false) {
      this._playerAnimator?.update(delta, this._motionSample)
      this._syncFirstPersonHazardClearance(delta)
      this.rubbleController?.syncCarriedMeshToHands?.()
      this.pipesController?.syncCarriedMeshToHands?.()
    }

    const nextCell = worldToGrid(nextX, nextZ, this._currentMaze)
    const cellChanged = Boolean(
      nextCell &&
        isCellWalkable(nextCell.row, nextCell.col, this._currentMaze) &&
        (!prevCell ||
          nextCell.row !== prevCell.row ||
          nextCell.col !== prevCell.col)
    )

    if (cellChanged) {
      const dRow = prevCell ? nextCell.row - prevCell.row : 0
      const dCol = prevCell ? nextCell.col - prevCell.col : 0
      const direction = deriveCardinalDirection(dRow, dCol, dirX, dirZ)
      this._lastGridCell = { row: nextCell.row, col: nextCell.col }

      const isEnteringExit = Boolean(
        this._currentMaze?.exit &&
          nextCell.row === this._currentMaze.exit.row &&
          nextCell.col === this._currentMaze.exit.col
      )
      const shouldDeferForExtraction = Boolean(
        isEnteringExit &&
          this._steppingInFrame &&
          !this.isExitLocked &&
          !this.hasWon &&
          !this.isGameOver &&
          !this.config?.skipExtractionSequence &&
          !this._hasCompletedExtractionThisRun &&
          this._elevatorExtractionSequence?.config?.enabled !== false
      )

      const onCellChange =
        options?.onCellChange || this._movementOptions?.onPlayerCellChange

      if (shouldDeferForExtraction) {
        this._pendingExtractionCellChange = {
          cell: { row: nextCell.row, col: nextCell.col },
          meta: {
            direction,
            usedWallPass,
            passedWall,
            battery: this.battery,
            maxBattery: this.maxBattery,
            skipCollectibles: true,
          },
          onCellChange,
        }
        const started = this.startExtractionSequence({ forceNotify: true })
        if (!started) {
          this._pendingExtractionCellChange = null
          onCellChange?.(
            { row: nextCell.row, col: nextCell.col },
            {
              direction,
              usedWallPass,
              passedWall,
              battery: this.battery,
              maxBattery: this.maxBattery,
              skipCollectibles: true,
            }
          )
        }
      } else {
        onCellChange?.(
          { row: nextCell.row, col: nextCell.col },
          {
            direction,
            usedWallPass,
            passedWall,
            battery: this.battery,
            maxBattery: this.maxBattery,
            skipCollectibles: true,
          }
        )
      }
    }

    if (!this._steppingInFrame) {
      this._evaluatePhysicalCollectiblePickups()
    }

    return {
      moved,
      collided: moveResult.collided && !usedWallPass,
      hitBoundary: moveResult.hitBoundary,
      position: { ...this._playerWorldPos },
      cell: this._lastGridCell ? { ...this._lastGridCell } : nextCell,
      cellChanged,
      usedWallPass,
      passedWall,
      traversingPipe: this._isTraversingPipe,
      grounded: this._playerGrounded,
      steppedOverProp: Boolean(moveResult.steppedOverProp),
    }
  }

  _extractAmbientAnchors(maze, mazeGroup) {
    const vents = []
    const ducts = []
    const corridors = []

    const rawVents = mazeGroup?.userData?.ceilingVentsGroup?.userData?.ventMetadata
    if (Array.isArray(rawVents)) {
      for (let i = 0; i < rawVents.length; i += 1) {
        const v = rawVents[i]
        const vx = Number.isFinite(v?.cx) ? v.cx : v?.x
        const vz = Number.isFinite(v?.cz) ? v.cz : v?.z
        if (Number.isFinite(vx) && Number.isFinite(vz)) {
          vents.push({
            x: vx,
            y: Number.isFinite(v.frameBottomY) ? v.frameBottomY : 3.12,
            z: vz,
          })
        }
      }
    }

    if (Array.isArray(maze?.grid)) {
      const rows = maze.grid.length
      const cols = maze.grid[0]?.length || 0
      const rawTrunks = mazeGroup?.userData?.ceilingVentsGroup?.userData?.ductTrunks
      const trunkZs = []
      const trunkXs = []
      if (Array.isArray(rawTrunks)) {
        for (let i = 0; i < rawTrunks.length; i += 1) {
          const t = rawTrunks[i]
          if (t && Number.isFinite(t.z)) trunkZs.push(t.z)
          if (t && Number.isFinite(t.x)) trunkXs.push(t.x)
        }
      }

      const totalWidth = cols * CELL_SIZE
      const totalDepth = rows * CELL_SIZE
      const originX = -totalWidth * 0.5
      const originZ = -totalDepth * 0.5

      for (let r = 0; r < rows; r += 1) {
        const rowArr = maze.grid[r]
        if (!rowArr) continue
        const wpZ = originZ + (r + 0.5) * CELL_SIZE
        for (let c = 0; c < cols; c += 1) {
          if (rowArr[c] !== CELL_TYPES.PATH) continue
          const wpX = originX + (c + 0.5) * CELL_SIZE
          corridors.push({ x: wpX, y: 1.4, z: wpZ })

          if ((r + c) % 2 === 0) {
            for (let tz = 0; tz < trunkZs.length; tz += 1) {
              if (Math.abs(wpZ - trunkZs[tz]) <= CELL_SIZE * 0.82) {
                ducts.push({ x: wpX, y: 3.18, z: trunkZs[tz] })
                break
              }
            }
            for (let tx = 0; tx < trunkXs.length; tx += 1) {
              if (Math.abs(wpX - trunkXs[tx]) <= CELL_SIZE * 0.82) {
                ducts.push({ x: trunkXs[tx], y: 3.16, z: wpZ })
                break
              }
            }
          }
        }
      }
    }

    return { vents, ducts, corridors }
  }

  getMazeGroup() {
    return this._mazeGroup
  }

  getMaze() {
    return this._currentMaze
  }

  getEnvironmentalProps() {
    return this._environmentalProps || []
  }

  getHazardDecoys() {
    return this._hazardDecoys || []
  }

  clearMaze(options = {}) {
    this.cancelSpawnSequence({ syncYaw: false })
    this.cancelExtractionSequence({ notify: false })
    this._hasCompletedExtractionThisRun = false
    this._lastNotifiedExtractionActive = false
    this.resetCombat()
    this.environmentalFurnitureController?.reset?.()
    if (this._mazeGroup) {
      disposeMazeGroup(this._mazeGroup)
      this._mazeGroup = null
    }
    this._startElevatorGroup = null
    this._exitGateGroup = null
    this._elevatorShaftsGroup = null
    this._ceilingLightsGroup = null
    this._cachedAmbientAnchors = null
    if (this._cullableChunkNodes) {
      this._cullableChunkNodes.length = 0
    }
    if (this._culledRestoreList) {
      this._culledRestoreList.length = 0
    }
    this._startDescentCueFired = false
    this._startImpactCueFired = false
    this._extractionDoorsCloseCueFired = false
    this._extractionLockPauseCueFired = false
    this._extractionDepartCueFired = false
    this._activeHorrorEventType = null
    this._activeEffects = null
    this._deathVocalPlayed = false
    this._handledEchoPulseIds.clear()
    this._clearFlareProjectiles()
    this._syncSpiritLanternLighting(0, { immediate: true })
    this.isExitLocked = false
    this.clearCollectibles()
    this.clearPlayer()
    this.clearEnemies()
    this.clearHazards()
    this.clearHidingSpots()
    if (this._currentMaze && this._currentMaze.propColliders === this._propCollisionIndex) {
      this._currentMaze.propColliders = null
    }
    this.rubbleController?.reset?.()
    this.furnitureController?.reset?.()
    this.pipesController?.reset?.()
    this.steamRepairController?.reset?.()
    this.electricalWiringController?.reset?.()
    this.floorGrateController?.reset?.()
    this.wallCollapseController?.reset?.()
    this.waterTankController?.reset?.()
    this.suspendedMachineryController?.reset?.()
    this.ventilationDuctController?.reset?.()
    this.metalCupboardController?.reset?.()
    this.elevatedPlatformController?.reset?.()
    this.pipeCrawlspaceController?.reset?.()
    this.machineryController?.reset?.()
    this.wallAlcoveController?.reset?.()
    this.heavyCurtainsController?.reset?.()
    this.floorHatchController?.reset?.()
    this.storageShelvesController?.reset?.()
    if (this._motionSample) {
      this._motionSample.electricalNeutralize = null
      this._motionSample.floorGrate = null
      this._motionSample.wallCollapse = null
      this._motionSample.waterTank = null
      this._motionSample.suspendedMachinery = null
      this._motionSample.ventilationDuct = null
      this._motionSample.metalCupboard = null
      this._motionSample.elevatedPlatform = null
      this._motionSample.pipeCrawlspace = null
      this._motionSample.machinery = null
      this._motionSample.wallAlcove = null
      this._motionSample.heavyCurtains = null
      this._motionSample.floorHatch = null
      this._motionSample.storageShelves = null
    }
    this._playerAnimator?.clearElectricalNeutralizeState?.()
    this._playerAnimator?.clearFloorGrateState?.()
    this._playerAnimator?.clearWallCollapseState?.()
    this._playerAnimator?.clearWaterTankState?.()
    this._playerAnimator?.clearMetalCupboardState?.()
    this._playerAnimator?.clearElevatedPlatformState?.()
    this._playerAnimator?.clearPipeCrawlspaceState?.()
    this._playerAnimator?.clearMachineryState?.()
    this._playerAnimator?.clearWallAlcoveState?.()
    this._playerAnimator?.clearHeavyCurtainsState?.()
    this._playerAnimator?.clearFloorHatchState?.()
    this._playerAnimator?.clearStorageShelvesState?.()
    this._playerAnimator?.clearSuspendedMachineryState?.()
    this._soundEvent = null
    this._soundTimer = 0
    this._resetPlayerVerticalState()
    this._propCollisionIndex = null
    if (this._moveCollisionOptions) {
      this._moveCollisionOptions.propColliders = null
    }
    this._currentMaze = null
    this._environmentalProps = []
    this._hazardDecoys = []
    const cfgSandbox = this.config?.sandbox
    this.isSandboxMode = Boolean(cfgSandbox?.isSandbox || cfgSandbox?.enabled)
    this.gameMode = this.isSandboxMode ? 'sandbox' : 'standard'
    this.sandboxConfig = this.isSandboxMode ? cfgSandbox?.config || null : null
    this.sandboxSummary = this.isSandboxMode ? cfgSandbox?.summary || null : null
    this.collectibleManager?.setMaze(null)
    this.horrorDirector?.setMaze(null)
    this.audioEngine?.setMaze(null)
    this.cameraRig?.setMaze(null)
    if (this._environment && !this.isDisposed && !options?.skipEnvironmentSync) {
      syncEnvironmentToMaze(this._environment, this.scene, null)
      if (!this.isSandboxMode && this._devBrightnessOverride) {
        this.setDevBrightnessOverride(false)
      }
    }
    this._notifyStealthChange(true)
    this.invalidateFlashlightShadow({ resetFirstRender: true })
  }

  /**
   * Builds and mounts 3D geometry for `maze`, safely disposing any previously
   * mounted maze meshes without recreating the WebGLRenderer or animation loop.
   */
  setMaze(maze) {
    if (this.isDisposed || !this.scene) {
      return null
    }

    if (maze && maze === this._currentMaze && this._mazeGroup) {
      return this._mazeGroup
    }

    this.clearMaze({ skipEnvironmentSync: Boolean(maze) })

    if (!maze) {
      return null
    }

    const nextGroup = buildMazeMeshes(maze, {
      qualityPreset: this.graphicsConfig?.qualityPreset,
      isSoftwareGl: this.isSoftwareGl,
    })
    if (!nextGroup) {
      return null
    }

    this._currentMaze = maze
    const mazeIsSandbox = Boolean(maze?.isSandbox || maze?.gameMode === 'sandbox')
    const activeCfgSandbox = this.config?.sandbox
    const cfgIsSandbox = Boolean(
      activeCfgSandbox?.isSandbox || activeCfgSandbox?.enabled
    )
    this.isSandboxMode = mazeIsSandbox || cfgIsSandbox
    this.gameMode = this.isSandboxMode ? 'sandbox' : 'standard'
    this.sandboxConfig = mazeIsSandbox
      ? maze.sandboxConfig || activeCfgSandbox?.config || null
      : cfgIsSandbox
        ? activeCfgSandbox?.config || null
        : null
    this.sandboxSummary = mazeIsSandbox
      ? maze.sandboxSummary || activeCfgSandbox?.summary || null
      : cfgIsSandbox
        ? activeCfgSandbox?.summary || null
        : null
    this._mazeGroup = nextGroup
    this._cullableChunkNodes.length = 0
    nextGroup.traverse?.((node) => {
      if (
        node?.userData?.isSpatialChunk === true &&
        node.userData.chunkBounds &&
        (node.isMesh || node.isInstancedMesh)
      ) {
        this._cullableChunkNodes.push(node)
      }
    })
    const placedProps = Array.isArray(maze?.environmentalProps)
      ? maze.environmentalProps
      : nextGroup.userData?.environmentalPropsGroup?.userData?.placedProps ||
        placeEnvironmentalProps(maze)
    this._environmentalProps = Array.isArray(placedProps) ? placedProps : []
    this._hazardDecoys = Array.isArray(maze?.hazardDecoys?.decoys)
      ? maze.hazardDecoys.decoys
      : []
    const elevatorColliders = getElevatorColliderDescriptors(maze)
    const allColliders =
      elevatorColliders.length > 0
        ? placedProps.concat(elevatorColliders)
        : placedProps
    this._propCollisionIndex = buildPropCollisionIndex(maze, allColliders, {
      allowEmpty: true,
    })
    maze.propColliders = this._propCollisionIndex
    if (this._moveCollisionOptions) {
      this._moveCollisionOptions.propColliders = this._propCollisionIndex
    }
    this._startElevatorGroup =
      nextGroup.userData?.startElevator ||
      nextGroup.getObjectByName?.('maze-marker-start') ||
      null
    if (this._startElevatorGroup?.userData) {
      this._startElevatorGroup.userData.reducedMotion = Boolean(
        this.horrorDirector?.reducedMotion
      )
    }
    this._exitGateGroup = nextGroup.userData?.exitGate || null
    this._elevatorShaftsGroup =
      nextGroup.userData?.elevatorShaftsGroup ||
      nextGroup.getObjectByName?.('maze-elevator-shafts-group') ||
      null
    this._ceilingLightsGroup =
      nextGroup.userData?.ceilingLightsGroup ||
      nextGroup.userData?.ceilingGroup?.userData?.ceilingLightsGroup ||
      nextGroup.getObjectByName?.('maze-ceiling-lights-group') ||
      null
    this._cachedAmbientAnchors = this._extractAmbientAnchors(maze, nextGroup)
    const defaultLocked = Array.isArray(maze.keycards) && maze.keycards.length > 0
    this.setExitLocked(defaultLocked, { animate: false })

    this.audioEngine?.setMaze(maze, this._cachedAmbientAnchors)
    this.cameraRig?.setMaze(maze)
    this.scene.add(nextGroup)

    if (this._environment) {
      syncEnvironmentToMaze(this._environment, this.scene, maze)
      if (!this.isSandboxMode || isProductionEnvironment()) {
        if (this._devBrightnessOverride) {
          this.setDevBrightnessOverride(false)
        }
      } else if (this._devBrightnessOverride) {
        this.horrorDirector?.setLightEffectsSuppressed?.(true)
        this._applyDevBrightnessState()
      }
    }
    this.horrorDirector?.setMaze(maze)

    if (this.collectibleManager) {
      this._collectedAttractedIds.clear()
      this._activeRejectedContactIds.clear()
      this._frameRejectedContactIds.clear()
      this.collectibleManager.setMaze(maze)
      if (maze.collectibles || maze.keycards) {
        this.collectibleManager.syncState({
          maze,
          items: maze.collectibles?.items || [],
          keycards: maze.keycards || [],
          echoPath: [],
          spawnBursts: false,
        })
      }
    }

    if (this.hazardManager) {
      this.hazardManager.setMaze(maze, {
        qualityPreset: this.graphicsConfig?.qualityPreset,
      })
      this._syncHazardColliders({ allowPushOut: false })
    }

    if (this.hidingSpotManager) {
      this.hidingSpotManager.setMaze(maze)
      this._syncHidingSpotColliders()
    }

    this._mazeGenerationToken += 1
    if (this.enemyManager) {
      this.enemyManager.setMaze(maze, {
        autoSpawn: true,
        ...(this.config.enemies || {}),
        maxEnemyLights: this.performanceProfile.maxEnemyLights,
        particlesEnabled: this.performanceProfile.particlesEnabled,
        reducedMotion: Boolean(this.horrorDirector?.reducedMotion),
      })
      if (Array.isArray(this._pendingRestoredIncapacitatedEnemies)) {
        const pending = this._pendingRestoredIncapacitatedEnemies
        this._pendingRestoredIncapacitatedEnemies = null
        this.enemyManager.restoreIncapacitatedEnemies(pending, maze?.level ?? 1)
      }
      this._syncIncapacitatedEnemiesToHud(true)
    }

    if (this.environmentalFurnitureController) {
      this.environmentalFurnitureController.setMaze(maze, nextGroup, {
        reducedMotion: Boolean(this.horrorDirector?.reducedMotion),
        particlesEnabled: Boolean(this.performanceProfile?.particlesEnabled),
        qualityPreset: this.performanceProfile?.qualityPreset || 'high',
      })
    }

    // Resolve starting corridor direction and spawn world coordinates
    const startWorld = maze.start
      ? gridToWorld(maze.start.row, maze.start.col, maze)
      : null

    let initialYaw = 0
    if (maze.start) {
      const g = maze.grid
      const { row, col } = maze.start
      if (g?.[row]?.[col + 1] === CELL_TYPES.PATH) {
        initialYaw = -Math.PI / 2 // East (+X)
      } else if (g?.[row + 1]?.[col] === CELL_TYPES.PATH) {
        initialYaw = Math.PI // South (+Z)
      } else if (g?.[row - 1]?.[col] === CELL_TYPES.PATH) {
        initialYaw = 0 // North (-Z)
      } else if (g?.[row]?.[col - 1] === CELL_TYPES.PATH) {
        initialYaw = Math.PI / 2 // West (-X)
      }
    }
    this._currentInitialYaw = initialYaw

    // Create and mount 3D player character positioned flush on the starting elevator deck
    const resolvedSpawn = startWorld || { x: 0, z: 0 }
    const spawnY = getElevatorFloorHeightAtWorld(
      resolvedSpawn.x,
      resolvedSpawn.z,
      maze
    )
    const isThirdPerson =
      this.cameraRig?.getMode?.() === CAMERA_MODES.THIRD_PERSON
    this._playerGroup = buildPlayer({
      maze,
      spawnCell: null,
      position: { x: resolvedSpawn.x, y: spawnY, z: resolvedSpawn.z },
      yaw: initialYaw,
      visible: isThirdPerson,
      qualityPreset: this.graphicsConfig?.qualityPreset,
    })
    this._playerPresentationModeApplied = null
    this._fpEmbodiedHeadVisible = false
    if (this._fpHeadNeckMeshes) {
      this._fpHeadNeckMeshes.length = 0
    }
    this._fpHeadNeckMeshGroupRef = null
    this._clearCameraVisibilityHandoff()
    if (this._playerGroup) {
      this.scene.add(this._playerGroup)
    }
    if (this._playerAnimator) {
      this._playerAnimator.setPlayerGroup(this._playerGroup)
    }

    this._playerWorldPos.x = resolvedSpawn.x
    this._playerWorldPos.y = spawnY
    this._playerWorldPos.z = resolvedSpawn.z
    this._syncPickupPrevWorldPos()
    this._lastGridCell = maze.start
      ? { row: maze.start.row, col: maze.start.col }
      : worldToGrid(resolvedSpawn.x, resolvedSpawn.z, maze)

    // Anchor camera rig at the starting elevator deck facing the opening corridor
    if (this.cameraRig && startWorld) {
      this.cameraRig.setPlayerPosition(startWorld.x, spawnY, startWorld.z)
      this.cameraRig.setLookDirection(initialYaw, 0)
      this.cameraRig.snap()
    }
    this.syncPlayerVisibility()
    this._syncFlashlightRig()
    this.invalidateFlashlightShadow({ resetFirstRender: true })
    this._updateFlashlightShadowCache()

    if (this.graphicsConfig?.highContrast) {
      applyHighContrastToScene({
        mazeGroup: this._mazeGroup,
        collectibleManager: this.collectibleManager,
        hazardManager: this.hazardManager,
        hidingSpotManager: this.hidingSpotManager,
        enemyManager: this.enemyManager,
        enabled: true,
      })
    }
    if (this.renderer) {
      syncMazeSurfaceTextureAnisotropy(this.renderer)
    }
    this._syncCeilingLights(1, { advanceOutage: false })
    this._syncExtractionShaftDarkness(0, { forceRestore: true })
    this._prewarmFlashlightResources()

    if (this._levelTransitionActive) {
      this._syncArrivalCameraPose()
      this.syncPlayerVisibility()
      if (this.cameraRig && startWorld) {
        this.cameraRig.setPlayerPosition(startWorld.x, spawnY, startWorld.z)
        this.cameraRig.setLookDirection(initialYaw, 0)
        this.cameraRig.snap()
      }
      if (this._startElevatorGroup) {
        setStartElevatorSequenceState(this._startElevatorGroup, {
          stage: SPAWN_SEQUENCE_STAGES.IDLE,
          elevatorY: 0,
          vibrationY: 0,
          reducedMotion: Boolean(this.horrorDirector?.reducedMotion),
        })
      }
      this._notifySpawnSequenceChange(true)
      this.renderFrame()
    } else if (!this.config?.skipSpawnSequence) {
      this.startSpawnSequence({ resetCamera: false, forceNotify: true })
    } else {
      this.cameraRig?.clearArrivalCameraPose?.()
      this._notifySpawnSequenceChange(true)
    }
    this._notifyExtractionSequenceChange(true)

    return nextGroup
  }

  setSandboxConfig(sandboxPayload) {
    const nextEnabled = Boolean(
      sandboxPayload?.isSandbox || sandboxPayload?.enabled
    )
    this.config.sandbox = nextEnabled ? sandboxPayload : null
    this.isSandboxMode =
      nextEnabled ||
      Boolean(
        this._currentMaze?.isSandbox ||
          this._currentMaze?.gameMode === 'sandbox'
      )
    this.gameMode = this.isSandboxMode ? 'sandbox' : 'standard'
    this.sandboxConfig = this.isSandboxMode
      ? sandboxPayload?.config || this._currentMaze?.sandboxConfig || null
      : null
    this.sandboxSummary = this.isSandboxMode
      ? sandboxPayload?.summary || this._currentMaze?.sandboxSummary || null
      : null
    if ((!this.isSandboxMode || isProductionEnvironment()) && this._devBrightnessOverride) {
      this.setDevBrightnessOverride(false)
    }
  }

  getSandboxState() {
    return {
      isSandbox: Boolean(this.isSandboxMode),
      gameMode: this.gameMode || (this.isSandboxMode ? 'sandbox' : 'standard'),
      sandboxConfig: this.sandboxConfig || null,
      summary: this.sandboxSummary || null,
    }
  }

  getPerformanceProfile() {
    return { ...this.performanceProfile }
  }

  getPerformanceMetrics() {
    const rendererInfo = this.renderer?.info
      ? {
          calls: this.renderer.info.render?.calls ?? 0,
          triangles: this.renderer.info.render?.triangles ?? 0,
          geometries: this.renderer.info.memory?.geometries ?? 0,
          textures: this.renderer.info.memory?.textures ?? 0,
        }
      : null

    return {
      qualityPreset: this.graphicsConfig?.qualityPreset || 'high',
      profile: { ...this.performanceProfile },
      frame: { ...this._lastStepMetrics },
      culling: { ...this._lastRenderCullingStats },
      counts: {
        enemies: this.enemyManager?.enemies?.size ?? 0,
        hazards: this.hazardManager?.hazards?.size ?? 0,
        hidingSpots: this.hidingSpotManager?.spots?.size ?? 0,
        collectibles: this.collectibleManager?.items?.size ?? 0,
        keycards: this.collectibleManager?.keycards?.size ?? 0,
        dynamicColliders: getDynamicColliderCount(this._propCollisionIndex),
        cullableChunks: this._cullableChunkNodes?.length ?? 0,
      },
      rendererInfo,
      pools: {
        activeSharedPoolOwners: getActiveSharedPoolOwnerCount(),
        hidingSpotPools: getHidingSpotPoolStats(),
      },
    }
  }

  getPixelRatio() {
    const rawRatio =
      typeof window !== 'undefined' && typeof window.devicePixelRatio === 'number'
        ? window.devicePixelRatio
        : 1
    const deviceRatio =
      Number.isFinite(rawRatio) && rawRatio > 0 ? Math.max(1, rawRatio) : 1
    const maxCap = Math.max(1, Number(this.performanceProfile?.pixelRatioCap) || 2)
    return this.isSoftwareGl ? 1 : Math.min(deviceRatio, maxCap)
  }

  setFrameCallback(callback) {
    this._onFrame = typeof callback === 'function' ? callback : null
  }

  resize(width, height, options = {}) {
    if (this.isDisposed || !this.camera || !this.renderer) {
      return false
    }

    const hostRect =
      (typeof width !== 'number' || width <= 0 || typeof height !== 'number' || height <= 0) &&
      typeof this.canvasHost?.getBoundingClientRect === 'function'
        ? this.canvasHost.getBoundingClientRect()
        : null

    const rawWidth =
      typeof width === 'number' && Number.isFinite(width) && width > 0
        ? width
        : this.canvasHost?.clientWidth || hostRect?.width || 0
    const rawHeight =
      typeof height === 'number' && Number.isFinite(height) && height > 0
        ? height
        : this.canvasHost?.clientHeight || hostRect?.height || 0

    const safeWidth = Math.max(1, Math.round(rawWidth))
    const safeHeight = Math.max(1, Math.round(rawHeight))
    const nextAspect = safeWidth / safeHeight
    const nextFov = this._getEffectiveVerticalFov(nextAspect)
    const nextPixelRatio = this.getPixelRatio()

    const prev = this._lastViewportMetrics
    const cameraChanged =
      !prev ||
      Math.abs(this.camera.aspect - nextAspect) > 1e-6 ||
      Math.abs(this.camera.fov - nextFov) > 1e-4

    const currentRendererDpr =
      typeof this.renderer.getPixelRatio === 'function'
        ? this.renderer.getPixelRatio()
        : nextPixelRatio
    const expectedBackingWidth = Math.floor(safeWidth * nextPixelRatio)
    const expectedBackingHeight = Math.floor(safeHeight * nextPixelRatio)
    const domEl = this.renderer.domElement
    const backingMismatch =
      Boolean(domEl && typeof domEl.width === 'number' && typeof domEl.height === 'number') &&
      (domEl.width !== expectedBackingWidth || domEl.height !== expectedBackingHeight)

    const rendererChanged =
      !prev ||
      prev.width !== safeWidth ||
      prev.height !== safeHeight ||
      Math.abs(prev.pixelRatio - nextPixelRatio) > 1e-4 ||
      Math.abs(currentRendererDpr - nextPixelRatio) > 1e-4 ||
      backingMismatch

    if (!options?.force && !cameraChanged && !rendererChanged) {
      return false
    }

    if (cameraChanged || options?.force) {
      this.camera.aspect = nextAspect
      this.camera.fov = nextFov
      this.camera.updateProjectionMatrix()
    }

    if (rendererChanged || options?.force) {
      this.renderer.setPixelRatio(nextPixelRatio)
      this.renderer.setSize(safeWidth, safeHeight, false)
    }

    this._lastViewportMetrics = {
      width: safeWidth,
      height: safeHeight,
      pixelRatio: nextPixelRatio,
      aspect: nextAspect,
      fov: nextFov,
    }

    if (this.isPaused && options?.render !== false) {
      this.renderFrame()
    }
    return true
  }

  _applyFogDistanceCulling() {
    const stats = this._lastRenderCullingStats
    if (!stats) return
    stats.active = false
    stats.cullDistance = 0
    stats.totalChunks = 0
    stats.culledChunks = 0
    stats.totalEntities = 0
    stats.culledEntities = 0
    stats.totalCulled = 0

    const fog = this._environment?.fog
    if (
      this._devBrightnessOverride ||
      this.graphicsConfig?.volumetricFog === false ||
      !fog?.isFogExp2 ||
      !(fog.density > 0.002) ||
      !this.camera ||
      (this._playerWorldPos?.y || 0) > 2.2
    ) {
      return
    }

    const cfgFogDensity = Number.isFinite(this._environment?.config?.fogDensity)
      ? this._environment.config.fogDensity
      : fog.density
    const baseDist = cfgFogDensity >= 0.02 ? 48 : 60
    const lanternBlend = Math.max(0, Math.min(1, this._spiritLanternBlend || 0))
    const lanternEase = lanternBlend * lanternBlend * (3 - 2 * lanternBlend)
    const qualityPreset = this.graphicsConfig?.qualityPreset || 'high'
    let maxExtraDist = 8
    if (this.isSoftwareGl) {
      maxExtraDist = 2
    } else if (qualityPreset === 'performance') {
      maxExtraDist = 4
    } else if (qualityPreset === 'balanced') {
      maxExtraDist = 6
    }
    const maxAllowedDist = this.isSoftwareGl
      ? 62
      : qualityPreset === 'performance'
        ? 64
        : qualityPreset === 'balanced'
          ? 66
          : 68
    const targetActiveDist = Math.min(maxAllowedDist, baseDist + maxExtraDist)
    const chunkCullDist =
      lanternEase > 0 && targetActiveDist > baseDist
        ? baseDist + (targetActiveDist - baseDist) * lanternEase
        : baseDist
    const chunkCullSq = chunkCullDist * chunkCullDist
    const entityCullDist = chunkCullDist + 4
    const entityCullSq = entityCullDist * entityCullDist
    const hazardCullDist = chunkCullDist + 6
    const hazardCullSq = hazardCullDist * hazardCullDist

    const camPos = this.camera.position
    const refX = Number.isFinite(camPos?.x) ? camPos.x : this._playerWorldPos.x
    const refZ = Number.isFinite(camPos?.z) ? camPos.z : this._playerWorldPos.z

    const restoreList = this._culledRestoreList
    restoreList.length = 0

    const chunks = this._cullableChunkNodes
    for (let i = 0; i < chunks.length; i += 1) {
      const node = chunks[i]
      if (!node || !node.visible) continue
      const cb = node.userData?.chunkBounds
      if (!cb || cb.minX === null || cb.maxX === null || cb.minZ === null || cb.maxZ === null) {
        continue
      }
      stats.totalChunks += 1
      const minX = cb.minX - 2.0
      const maxX = cb.maxX + 2.0
      const minZ = cb.minZ - 2.0
      const maxZ = cb.maxZ + 2.0
      const dx = refX < minX ? minX - refX : refX > maxX ? refX - maxX : 0
      const dz = refZ < minZ ? minZ - refZ : refZ > maxZ ? refZ - maxZ : 0
      if (dx * dx + dz * dz > chunkCullSq) {
        node.visible = false
        restoreList.push(node)
        stats.culledChunks += 1
      }
    }

    const cullCollection = (iter, maxDistSq) => {
      if (!iter) return
      for (const entry of iter) {
        const mesh = entry?.mesh
        if (!mesh || !mesh.visible) continue
        stats.totalEntities += 1
        const dx = mesh.position.x - refX
        const dz = mesh.position.z - refZ
        if (dx * dx + dz * dz > maxDistSq) {
          mesh.visible = false
          restoreList.push(mesh)
          stats.culledEntities += 1
        }
      }
    }

    cullCollection(this.hazardManager?.hazards?.values(), hazardCullSq)
    cullCollection(this.hidingSpotManager?.spots?.values(), entityCullSq)
    cullCollection(this.enemyManager?.enemies?.values(), entityCullSq)
    cullCollection(this.collectibleManager?.items?.values(), entityCullSq)
    cullCollection(this.collectibleManager?.keycards?.values(), entityCullSq)
    cullCollection(this.collectibleManager?.echoMarkers?.values(), entityCullSq)

    stats.active = true
    stats.cullDistance = chunkCullDist
    stats.totalCulled = restoreList.length
  }

  _restoreFogDistanceCulling() {
    const restoreList = this._culledRestoreList
    if (!restoreList || restoreList.length === 0) return
    for (let i = 0; i < restoreList.length; i += 1) {
      restoreList[i].visible = true
    }
    restoreList.length = 0
  }

  renderFrame(options = {}) {
    if (this.isDisposed || !this.renderer || !this.scene || !this.camera) {
      return
    }
    this._syncFirstPersonHeadVisibility()
    if (!options?.skipFlashlightShadowCacheUpdate) {
      this._updateFlashlightShadowCache()
    }
    this._applyFogDistanceCulling()
    try {
      this.renderer.render(this.scene, this.camera)
    } finally {
      this._restoreFogDistanceCulling()
    }
  }

  _prewarmFlashlightResources() {
    if (this.isDisposed || !this.scene || !this.camera) {
      return false
    }

    this._syncFlashlightRig()
    const isLit = Boolean(
      this.flashlightActive && this.battery > 0 && !this.isGameOver && !this.hasWon
    )
    if (this.spotlight) {
      this.spotlight.visible = true
      this.spotlight.intensity = isLit ? ACTIVE_FLASHLIGHT_INTENSITY : 0
    }

    if (Array.isArray(this._flareLightPool)) {
      for (let i = 0; i < this._flareLightPool.length; i += 1) {
        const entry = this._flareLightPool[i]
        if (entry?.light) {
          entry.light.visible = true
        }
      }
    }

    this.scene.updateMatrixWorld?.(true)

    if (this.isSoftwareGl || !this.renderer?.isWebGLRenderer) {
      this._updateFlashlightShadowCache()
      return false
    }

    if (typeof this.renderer.compile === 'function') {
      const playerGroup = this._playerGroup
      const prevPlayerVisible = playerGroup ? playerGroup.visible : false
      const tpGunRoot = playerGroup?.userData?.rig?.flareGun?.root || null
      const prevTpGunVisible = tpGunRoot ? tpGunRoot.visible : false
      const fpRigRoot = this._fpWeaponRig?.root || null
      const prevFpRigVisible = fpRigRoot ? fpRigRoot.visible : false
      const flareProjSample = this._flareProjectilePool?.[0]?.group || null
      const prevFlareProjVisible = flareProjSample ? flareProjSample.visible : false
      const flareImpactSample = this._flareImpactPool?.[0]?.group || null
      const prevFlareImpactVisible = flareImpactSample ? flareImpactSample.visible : false
      if (playerGroup) {
        playerGroup.visible = true
      }
      if (tpGunRoot) {
        tpGunRoot.visible = true
      }
      if (fpRigRoot) {
        fpRigRoot.visible = true
      }
      if (flareProjSample) {
        flareProjSample.visible = true
      }
      if (flareImpactSample) {
        flareImpactSample.visible = true
      }
      try {
        this.renderer.compile(this.scene, this.camera)
      } catch {
        // Ignore shader pre-compilation errors on headless or mocked WebGL contexts
      } finally {
        if (playerGroup) {
          playerGroup.visible = prevPlayerVisible
        }
        if (tpGunRoot) {
          tpGunRoot.visible = prevTpGunVisible
        }
        if (fpRigRoot) {
          fpRigRoot.visible = prevFpRigVisible
        }
        if (flareProjSample) {
          flareProjSample.visible = prevFlareProjVisible
        }
        if (flareImpactSample) {
          flareImpactSample.visible = prevFlareImpactVisible
        }
      }
    }

    const shadowsEnabled = Boolean(
      this.renderer.shadowMap?.enabled &&
        this.spotlight?.castShadow &&
        this.spotlight?.shadow
    )
    if (shadowsEnabled && typeof this.renderer.render === 'function') {
      const spot = this.spotlight
      const shadow = spot.shadow
      const prevIntensity = spot.intensity
      const prevNeedsUpdate = Boolean(shadow.needsUpdate)
      spot.visible = true
      spot.intensity = isLit ? prevIntensity : 0
      shadow.needsUpdate = true
      if (this.renderer.shadowMap) {
        this.renderer.shadowMap.needsUpdate = true
      }
      this._applyFogDistanceCulling()
      try {
        this.renderer.render(this.scene, this.camera)
      } catch {
        // Ignore shadow pre-warm render errors on headless or mocked WebGL contexts
      } finally {
        this._restoreFogDistanceCulling()
        spot.visible = true
        spot.intensity = isLit ? prevIntensity : 0
        if (this._flashlightShadowCache) {
          this._flashlightShadowCache.hadShadowMap = Boolean(shadow.map)
          this._flashlightShadowCache.hasRendered = Boolean(shadow.map)
          if (!isLit) {
            shadow.needsUpdate = false
            this._flashlightShadowCache.wasVisible = false
            this._flashlightShadowCache.dirty = true
          } else {
            shadow.needsUpdate = prevNeedsUpdate
            this._flashlightShadowCache.wasVisible = true
          }
        } else if (!isLit) {
          shadow.needsUpdate = false
        }
      }
    } else {
      this._updateFlashlightShadowCache()
    }

    return true
  }

  _scheduleNextTick(tickFn, renderDurationMs = 0) {
    if (!this.isRunning || this.isDisposed) return

    if (this.isSoftwareGl || typeof requestAnimationFrame !== 'function') {
      const delayMs = computeAdaptiveFrameDelayMs(renderDurationMs, this.isPaused)
      const scheduleTimeout =
        typeof window !== 'undefined' && typeof window.setTimeout === 'function'
          ? window.setTimeout.bind(window)
          : setTimeout
      this._timeoutId = scheduleTimeout(tickFn, delayMs)
      return
    }

    this._frameId = requestAnimationFrame(tickFn)
  }

  stepFrame(delta = 0, options = {}) {
    if (this.isDisposed || this.isPaused) {
      this._motionSample.moved = false
      this._motionSample.isSprinting = false
      this._motionSample.actualSpeed = 0
      this._isSprintingThisTick = false
      return false
    }

    const stepStartMs =
      typeof performance !== 'undefined' ? performance.now() : Date.now()
    const safeDelta = Number.isFinite(delta) && delta > 0 ? delta : 0
    this._elapsedSec += safeDelta

    this._motionSample.moved = false
    this._motionSample.isSprinting = false
    this._motionSample.actualSpeed = 0
    this._isSprintingThisTick = false
    this._verticalGroundedThisFrame = false
    this._fpBodyFollowSteppedThisFrame = false

    // Countdown combat timers outside React state updates
    this.damageImmunityTimer = Math.max(0, this.damageImmunityTimer - safeDelta)
    this.damageFeedbackTimer = Math.max(0, this.damageFeedbackTimer - safeDelta)
    if (this._hazardSlowdownTimer > 0) {
      this._hazardSlowdownTimer = Math.max(0, this._hazardSlowdownTimer - safeDelta)
      if (this._hazardSlowdownTimer <= 0) {
        this._hazardSlowdownMultiplier = 1.0
      }
    }

    // Dynamic trauma / camera shake decay (respects cameraShakeEnabled & reducedMotion)
    let shakeZ = 0
    if (this.cameraShakeIntensity > 0) {
      this.cameraShakeIntensity = Math.max(
        0,
        this.cameraShakeIntensity - safeDelta * 0.95
      )
      if (this.cameraShakeEnabled && !this.horrorDirector?.reducedMotion) {
        shakeZ = this.cameraShakeIntensity * (Math.random() - 0.5) * 0.14
      }
    }
    if (!this.cameraShakeEnabled || this.horrorDirector?.reducedMotion) {
      shakeZ = 0
    }
    this.cameraRig?.setShakePitch?.(0)
    this.cameraRig?.setShakeRoll(shakeZ)

    let spawnActive = this.isSpawnSequenceActive()
    let extractionActive = this.isExtractionSequenceActive()
    const levelTransitionActive = this.isLevelTransitionActive()
    let weaponSteppedThisFrame = false

    if (spawnActive && !this.isGameOver && !this.hasWon) {
      const reducedMotion = Boolean(this.horrorDirector?.reducedMotion)
      const isFirstPerson = this.cameraRig?.getMode?.() === CAMERA_MODES.FIRST_PERSON
      const allowCamShake = Boolean(this.cameraShakeEnabled && !reducedMotion)
      this._steppingSpawnSequence = true
      const seqState = this._elevatorExitSequence.update(safeDelta, {
        reducedMotion,
      })
      this._steppingSpawnSequence = false

      if (this._startElevatorGroup) {
        setStartElevatorSequenceState(this._startElevatorGroup, {
          stage: seqState.stage,
          elevatorY: seqState.elevatorY,
          vibrationY: seqState.vibrationY,
          reducedMotion,
        })
        updateStartElevator(this._startElevatorGroup, safeDelta, this._elapsedSec)
      }

      if (
        seqState.stage === SPAWN_SEQUENCE_STAGES.ELEVATOR_DESCEND &&
        !this._startDescentCueFired
      ) {
        this._startDescentCueFired = true
        this.audioEngine?.onStartElevatorDescent?.(
          this._elevatorExitSequence._descentDuration || 1.4
        )
      }

      if (seqState.impactTriggered && !this._startImpactCueFired) {
        this._startImpactCueFired = true
        this.audioEngine?.onStartElevatorImpact?.()
        if (this._startElevatorGroup) {
          const allowParticles =
            !reducedMotion && this.performanceProfile?.particlesEnabled !== false
          triggerStartElevatorLandingDust(this._startElevatorGroup, {
            reducedMotion: !allowParticles,
          })
        }
        if (allowCamShake) {
          this.cameraShakeIntensity = Math.max(
            this.cameraShakeIntensity,
            isFirstPerson ? 0.18 : 0.24
          )
          this.cameraRig?.setShakeRoll(this.cameraShakeIntensity * 0.06)
        }
      }

      this._playerWorldPos.x = seqState.x
      this._playerWorldPos.y = seqState.y
      this._playerWorldPos.z = seqState.z

      if (this._currentMaze) {
        const nextCell = worldToGrid(seqState.x, seqState.z, this._currentMaze)
        if (nextCell && isCellWalkable(nextCell.row, nextCell.col, this._currentMaze)) {
          this._lastGridCell = nextCell
        }
      }

      this._motionSample.moved = seqState.moved
      this._motionSample.isSprinting = false
      this._motionSample.actualSpeed = seqState.actualSpeed
      this._motionSample.walkSpeed = this.movementConfig.walkSpeed
      this._motionSample.sprintSpeed = this.movementConfig.sprintSpeed

      const isFreeLook = Boolean(this.cameraRig?.isFreeLookActive?.())
      const targetCharYaw = isFreeLook
        ? seqState.yaw
        : (this.cameraRig
            ? this.cameraRig.getLookDirection().yaw
            : this._elevatorExitSequence._exitYaw) + seqState.yawOffset

      if (this._playerGroup) {
        this._playerGroup.position.set(seqState.x, seqState.y, seqState.z)
        this._playerGroup.rotation.y = targetCharYaw
      }
      if (this.cameraRig) {
        const camEyeOffsetY = allowCamShake
          ? isFirstPerson
            ? seqState.fpEyeOffsetY
            : seqState.fpEyeOffsetY * 0.22
          : 0
        this.cameraRig.setPlayerPosition(
          seqState.x,
          seqState.y + camEyeOffsetY,
          seqState.z
        )
        if (isFreeLook) {
          this.cameraRig.setCharacterYaw(targetCharYaw)
        }
        if (allowCamShake) {
          this.cameraRig.setShakePitch?.(
            isFirstPerson ? seqState.fpCameraPitch || 0 : 0
          )
          this.cameraRig.setShakeRoll?.(
            shakeZ +
              (isFirstPerson
                ? seqState.fpCameraRoll || 0
                : (seqState.fpCameraRoll || 0) * 0.35)
          )
        } else {
          this.cameraRig.setShakePitch?.(0)
          this.cameraRig.setShakeRoll?.(0)
        }
      }

      if (this._playerAnimator) {
        this._playerAnimator.update(safeDelta, this._motionSample)
      }
      this._elevatorExitSequence.applyPoseAdjustments(this._playerGroup)
      this._syncFlashlightRig()

      if (
        seqState.stage !== SPAWN_SEQUENCE_STAGES.ELEVATOR_DESCEND &&
        seqState.stage !== SPAWN_SEQUENCE_STAGES.ELEVATOR_IMPACT &&
        seqState.stage !== SPAWN_SEQUENCE_STAGES.ELEVATOR_SETTLE
      ) {
        this.audioEngine?.clearPendingElevatorCues?.()
      }

      if (seqState.completed) {
        spawnActive = false
        this.audioEngine?.clearPendingElevatorCues?.()
        this.cameraRig?.setShakePitch?.(0)
        this.cameraRig?.setShakeRoll?.(0)
        this.syncPlayerVisibility()
        this._notifySpawnSequenceChange()
      } else {
        this._notifySpawnSequenceChange()
      }
    } else if (extractionActive && !this.isGameOver && !this.hasWon) {
      const reducedMotion = Boolean(this.horrorDirector?.reducedMotion)
      this._steppingExtractionSequence = true
      const deckOffsetY = getExitGateDeckOffsetY(this._exitGateGroup)
      const extState = this._elevatorExtractionSequence.update(safeDelta, {
        reducedMotion,
        deckOffsetY,
      })
      this._steppingExtractionSequence = false

      this._playerWorldPos.x = extState.x
      this._playerWorldPos.y = extState.y
      this._playerWorldPos.z = extState.z

      if (this._currentMaze) {
        const nextCell = worldToGrid(extState.x, extState.z, this._currentMaze)
        if (nextCell && isCellWalkable(nextCell.row, nextCell.col, this._currentMaze)) {
          this._lastGridCell = nextCell
        }
      }

      this._motionSample.moved = extState.moved
      this._motionSample.isSprinting = false
      this._motionSample.actualSpeed = extState.actualSpeed
      this._motionSample.walkSpeed = this.movementConfig.walkSpeed
      this._motionSample.sprintSpeed = this.movementConfig.sprintSpeed

      if (this._playerGroup) {
        this._playerGroup.position.set(extState.x, extState.y, extState.z)
        this._playerGroup.rotation.y = extState.yaw
      }

      const isFreeLook = Boolean(this.cameraRig?.isFreeLookActive?.())
      if (this.cameraRig) {
        this.cameraRig.setPlayerPosition(
          extState.x,
          extState.y + extState.fpEyeOffsetY,
          extState.z
        )
        if (isFreeLook) {
          this.cameraRig.setCharacterYaw(extState.yaw)
        } else if (Math.abs(extState.deltaYaw) > 1e-6) {
          const curLook = this.cameraRig.getLookDirection()
          this.cameraRig.setLookDirection(
            curLook.yaw + extState.deltaYaw,
            curLook.pitch
          )
        }
      }

      if (this._playerAnimator) {
        this._playerAnimator.update(safeDelta, this._motionSample)
      }
      this._elevatorExtractionSequence.applyPoseAdjustments(this._playerGroup)
      this._syncFlashlightRig()

      this._syncExtractionElevatorVisuals(
        extState.stage,
        extState.doorCloseProgress,
        extState.departureProgress,
        extState.elevatorY
      )

      if (
        extState.stage === EXTRACTION_SEQUENCE_STAGES.DOORS_CLOSING &&
        !this._extractionDoorsCloseCueFired
      ) {
        this._extractionDoorsCloseCueFired = true
        this.audioEngine?.onExtractionDoorsClose?.()
      }
      if (
        extState.stage === EXTRACTION_SEQUENCE_STAGES.DEPARTURE_PAUSE &&
        !this._extractionLockPauseCueFired
      ) {
        this._extractionLockPauseCueFired = true
        this.audioEngine?.onExtractionLockPause?.()
      }
      if (
        (extState.stage === EXTRACTION_SEQUENCE_STAGES.DEPARTING ||
          extState.stage === EXTRACTION_SEQUENCE_STAGES.COMPLETED) &&
        !this._extractionDepartCueFired
      ) {
        this._extractionDepartCueFired = true
        this.audioEngine?.onExtractionDepart?.(
          this._elevatorExtractionSequence._departDuration || 2.35
        )
        if (this.cameraShakeEnabled && !reducedMotion) {
          this.cameraShakeIntensity = Math.max(this.cameraShakeIntensity, 0.14)
        }
      }
      if (
        extState.stage === EXTRACTION_SEQUENCE_STAGES.DEPARTING &&
        this.cameraShakeEnabled &&
        !reducedMotion
      ) {
        const sustainVib =
          0.045 *
          Math.sin(extState.departureProgress * Math.PI) *
          (0.6 + 0.4 * Math.sin(this._elapsedSec * 29))
        this.cameraShakeIntensity = Math.max(this.cameraShakeIntensity, sustainVib)
        this.cameraRig?.setShakeRoll(
          this.cameraShakeIntensity * Math.sin(this._elapsedSec * 37) * 0.08
        )
      }

      if (extState.completed) {
        extractionActive = false
        this._hasCompletedExtractionThisRun = true
        this._notifyExtractionSequenceChange(true)

        const pending = this._pendingExtractionCellChange
        this._pendingExtractionCellChange = null
        if (pending?.onCellChange && this._currentMaze?.exit) {
          pending.onCellChange(
            { row: this._currentMaze.exit.row, col: this._currentMaze.exit.col },
            pending.meta
          )
        }
        this._onExtractionComplete?.({
          exitCell: this._currentMaze?.exit
            ? { row: this._currentMaze.exit.row, col: this._currentMaze.exit.col }
            : null,
          position: { ...this._playerWorldPos },
        })
      }
    } else {
      if (
        this._inputSource &&
        !this.isGameOver &&
        !this.hasWon &&
        !levelTransitionActive
      ) {
        const inputState = this._inputSource()
        if (inputState) {
          this._steppingInFrame = true
          try {
            this.stepMovement(inputState, safeDelta, { updateAnimation: false })
          } finally {
            this._steppingInFrame = false
          }
          extractionActive = this.isExtractionSequenceActive()
        }
      }

      if (
        !this._verticalGroundedThisFrame &&
        !this.isGameOver &&
        !this.hasWon &&
        !extractionActive &&
        !levelTransitionActive &&
        this._currentMaze?.grid &&
        safeDelta > 0
      ) {
        this._updatePlayerVerticalGrounding(safeDelta)
      }

      if (this.rubbleController && !this.isGameOver && !this.hasWon && !levelTransitionActive) {
        this.rubbleController.update(safeDelta)
      }
      if (this.furnitureController && !this.isGameOver && !this.hasWon && !levelTransitionActive) {
        this.furnitureController.update(safeDelta)
        const furnActiveNow = this.furnitureController.isActive()
        if (this.cameraRig) {
          const fpEyeOffset =
            this.cameraRig.getMode?.() === CAMERA_MODES.FIRST_PERSON
              ? this.furnitureController.getFirstPersonEyeOffsetY()
              : 0
          if (
            Math.abs(fpEyeOffset) > 1e-5 ||
            furnActiveNow ||
            this._wasFurnitureActiveForEye
          ) {
            this.cameraRig.setPlayerPosition(
              this._playerWorldPos.x,
              this._playerWorldPos.y + fpEyeOffset,
              this._playerWorldPos.z
            )
          }
        }
        this._wasFurnitureActiveForEye = furnActiveNow
      }

      if (this.pipesController && !this.isGameOver && !this.hasWon && !levelTransitionActive) {
        this.pipesController.update(safeDelta)
        const pipesActiveNow = this.pipesController.isActive()
        if (this.cameraRig) {
          const fpEyeOffset =
            this.cameraRig.getMode?.() === CAMERA_MODES.FIRST_PERSON
              ? this.pipesController.getFirstPersonEyeOffsetY()
              : 0
          if (
            Math.abs(fpEyeOffset) > 1e-5 ||
            pipesActiveNow ||
            this._wasPipesActiveForEye
          ) {
            this.cameraRig.setPlayerPosition(
              this._playerWorldPos.x,
              this._playerWorldPos.y + fpEyeOffset,
              this._playerWorldPos.z
            )
          }
        }
        this._wasPipesActiveForEye = pipesActiveNow
      }

      if (this.steamRepairController && !this.isGameOver && !this.hasWon && !levelTransitionActive) {
        this.steamRepairController.update(safeDelta)
      }
      if (this.electricalWiringController && !this.isGameOver && !this.hasWon && !levelTransitionActive) {
        this.electricalWiringController.update(safeDelta)
      }
      if (this.floorGrateController && !this.isGameOver && !this.hasWon && !levelTransitionActive) {
        this.floorGrateController.update(safeDelta)
        const grateActiveNow = this.floorGrateController.isActive()
        if (this.cameraRig) {
          const fpEyeOffset =
            this.cameraRig.getMode?.() === CAMERA_MODES.FIRST_PERSON
              ? this.floorGrateController.getFirstPersonEyeOffsetY()
              : 0
          if (
            Math.abs(fpEyeOffset) > 1e-5 ||
            grateActiveNow ||
            this._wasFloorGrateActiveForEye
          ) {
            this.cameraRig.setPlayerPosition(
              this._playerWorldPos.x,
              this._playerWorldPos.y + fpEyeOffset,
              this._playerWorldPos.z
            )
          }
        }
        this._wasFloorGrateActiveForEye = grateActiveNow
      }
      if (this.wallCollapseController && !this.isGameOver && !this.hasWon && !levelTransitionActive) {
        this.wallCollapseController.update(safeDelta)
        const wcActiveNow = this.wallCollapseController.isActive()
        if (this.cameraRig) {
          const fpEyeOffset =
            this.cameraRig.getMode?.() === CAMERA_MODES.FIRST_PERSON
              ? this.wallCollapseController.getFirstPersonEyeOffsetY()
              : 0
          if (
            Math.abs(fpEyeOffset) > 1e-5 ||
            wcActiveNow ||
            this._wasWallCollapseActiveForEye
          ) {
            this.cameraRig.setPlayerPosition(
              this._playerWorldPos.x,
              this._playerWorldPos.y + fpEyeOffset,
              this._playerWorldPos.z
            )
          }
        }
        this._wasWallCollapseActiveForEye = wcActiveNow
      }
      if (this.waterTankController && !this.isGameOver && !this.hasWon && !levelTransitionActive) {
        this.waterTankController.update(safeDelta)
        const wtActiveNow = this.waterTankController.isActive()
        if (this.cameraRig) {
          const fpEyeOffset =
            this.cameraRig.getMode?.() === CAMERA_MODES.FIRST_PERSON
              ? this.waterTankController.getFirstPersonEyeOffsetY()
              : 0
          if (
            Math.abs(fpEyeOffset) > 1e-5 ||
            wtActiveNow ||
            this._wasWaterTankActiveForEye
          ) {
            this.cameraRig.setPlayerPosition(
              this._playerWorldPos.x,
              this._playerWorldPos.y + fpEyeOffset,
              this._playerWorldPos.z
            )
          }
        }
        this._wasWaterTankActiveForEye = wtActiveNow
      }
      if (
        this.suspendedMachineryController &&
        !this.isGameOver &&
        !this.hasWon &&
        !levelTransitionActive
      ) {
        this.suspendedMachineryController.update(safeDelta)
        const smActiveNow = this.suspendedMachineryController.isActive()
        if (this.cameraRig) {
          const fpEyeOffset =
            this.cameraRig.getMode?.() === CAMERA_MODES.FIRST_PERSON
              ? this.suspendedMachineryController.getFirstPersonEyeOffsetY()
              : 0
          if (
            Math.abs(fpEyeOffset) > 1e-5 ||
            smActiveNow ||
            this._wasSuspendedMachineryActiveForEye
          ) {
            this.cameraRig.setPlayerPosition(
              this._playerWorldPos.x,
              this._playerWorldPos.y + fpEyeOffset,
              this._playerWorldPos.z
            )
          }
        }
        this._wasSuspendedMachineryActiveForEye = smActiveNow
      }
      if (
        this.ventilationDuctController &&
        !this.isGameOver &&
        !this.hasWon &&
        !levelTransitionActive
      ) {
        this.ventilationDuctController.update(safeDelta)
        const ductActiveNow = this.ventilationDuctController.isActive()
        if (this.cameraRig) {
          const fpEyeOffset =
            this.cameraRig.getMode?.() === CAMERA_MODES.FIRST_PERSON
              ? this.ventilationDuctController.getFirstPersonEyeOffsetY()
              : 0
          if (
            Math.abs(fpEyeOffset) > 1e-5 ||
            ductActiveNow ||
            this._wasVentilationDuctActiveForEye
          ) {
            this.cameraRig.setPlayerPosition(
              this._playerWorldPos.x,
              this._playerWorldPos.y + fpEyeOffset,
              this._playerWorldPos.z
            )
          }
        }
        this._wasVentilationDuctActiveForEye = ductActiveNow
      }
      if (
        this.metalCupboardController &&
        !this.isGameOver &&
        !this.hasWon &&
        !levelTransitionActive
      ) {
        this.metalCupboardController.update(safeDelta)
      }
      if (
        this.elevatedPlatformController &&
        !this.isGameOver &&
        !this.hasWon &&
        !levelTransitionActive
      ) {
        this.elevatedPlatformController.update(safeDelta)
      }
      if (
        this.pipeCrawlspaceController &&
        !this.isGameOver &&
        !this.hasWon &&
        !levelTransitionActive
      ) {
        this.pipeCrawlspaceController.update(safeDelta)
      }
      if (
        this.machineryController &&
        !this.isGameOver &&
        !this.hasWon &&
        !levelTransitionActive
      ) {
        this.machineryController.update(safeDelta)
      }
      if (
        this.wallAlcoveController &&
        !this.isGameOver &&
        !this.hasWon &&
        !levelTransitionActive
      ) {
        this.wallAlcoveController.update(safeDelta)
      }
      if (
        this.heavyCurtainsController &&
        !this.isGameOver &&
        !this.hasWon &&
        !levelTransitionActive
      ) {
        this.heavyCurtainsController.update(safeDelta)
      }
      if (
        this.floorHatchController &&
        !this.isGameOver &&
        !this.hasWon &&
        !levelTransitionActive
      ) {
        this.floorHatchController.update(safeDelta)
      }
      if (
        this.storageShelvesController &&
        !this.isGameOver &&
        !this.hasWon &&
        !levelTransitionActive
      ) {
        this.storageShelvesController.update(safeDelta)
      }
      if (!this.isGameOver && !this.hasWon && !levelTransitionActive) {
        this._enforceMidEntryRevenantThreatCancellation()
      }

      this._updateWeaponStateMachine(safeDelta)
      weaponSteppedThisFrame = true
      this._syncPlayerMotionSample()
      if (!this._fpBodyFollowSteppedThisFrame) {
        this._stepFirstPersonBodyFollow(safeDelta, Boolean(this._motionSample.moved))
      } else {
        this._syncFirstPersonLookMotionSample()
      }
      if (this._playerAnimator) {
        this._playerAnimator.update(safeDelta, this._motionSample)
      }
      this._syncFirstPersonHazardClearance(safeDelta)
      if (this.rubbleController) {
        this.rubbleController.syncCarriedMeshToHands()
      }
      if (this.pipesController) {
        this.pipesController.syncCarriedMeshToHands()
      }
    }

    const arrivalActive = Boolean(this._arrivalActive)
    const sequenceProtected =
      spawnActive || extractionActive || levelTransitionActive || arrivalActive
    const effectiveActiveEffects =
      !this.isGameOver && !this.hasWon && !levelTransitionActive && !arrivalActive
        ? this._activeEffects
        : null

    if (this.collectibleManager) {
      const allowPhysicalPickups =
        !sequenceProtected && !this.isGameOver && !this.hasWon
      const prevPickupPos = this._hasPickupPrevWorldPos
        ? this._pickupPrevWorldPos
        : this._playerWorldPos
      this._frameRejectedContactIds.clear()
      this.collectibleManager.update(
        safeDelta,
        sequenceProtected ? null : this._playerWorldPos,
        sequenceProtected ? null : effectiveActiveEffects,
        allowPhysicalPickups
          ? (entry) => {
              this._handlePhysicalCollectibleContact(entry, 'item')
            }
          : null,
        {
          prevPlayerWorldPos: sequenceProtected ? null : prevPickupPos,
          playerRadius: this.movementConfig?.radius ?? PLAYER_RADIUS,
          playerHeight: PLAYER_CAPSULE_HEIGHT,
          evaluatePickups: allowPhysicalPickups,
          onCollectKeycard: allowPhysicalPickups
            ? (entry) => {
                this._handlePhysicalCollectibleContact(entry, 'keycard')
              }
            : null,
        }
      )
      if (allowPhysicalPickups) {
        this._finalizePhysicalPickupRejectionTracking()
      } else {
        this._activeRejectedContactIds.clear()
        this._frameRejectedContactIds.clear()
      }
      this._syncPickupPrevWorldPos()
    } else {
      this._syncPickupPrevWorldPos()
    }

    if (!spawnActive && this._startElevatorGroup?.userData?.dustTimer > 0) {
      updateStartElevator(this._startElevatorGroup, safeDelta, this._elapsedSec)
    }

    if (this._exitGateGroup) {
      updateExitGate(this._exitGateGroup, safeDelta, this._elapsedSec)
    }

    if (!this.isGameOver && !this.hasWon) {
      if (!this._isSprintingThisTick && !this._motionSample.isSprinting) {
        if (this.recoveryDelayTimer > 0) {
          this.recoveryDelayTimer = Math.max(0, this.recoveryDelayTimer - safeDelta)
        } else {
          this.stamina = Math.min(this.maxStamina, this.stamina + this.staminaRegenRate * safeDelta)
          if (this.stamina >= 35 && this.isExhausted) {
            this.isExhausted = false
          }
        }
      }
    }

    if (this.flashlightActive && !this.isGameOver && !this.hasWon) {
      this.battery = Math.max(0, this.battery - this.batteryDrainRate * safeDelta)
      if (this.battery <= 0) {
        this.flashlightActive = false
        this.audioEngine?.onFlashlightToggle(false)
        this._onFlashlightChange?.(false)
      }
    } else if (!this.flashlightActive && !this.isGameOver && !this.hasWon) {
      this.battery = Math.min(this.maxBattery, this.battery + this.batteryRechargeRate * safeDelta)
    }

    let cachedPlayerGridCell
    const resolvePlayerGridCell = () => {
      if (cachedPlayerGridCell === undefined) {
        cachedPlayerGridCell = this.getPlayerGridCell()
      }
      return cachedPlayerGridCell
    }

    if (this._onFrame) {
      const payload = this._framePayload
      payload.delta = safeDelta
      payload.elapsed = this._elapsedSec
      payload.scene = this.scene
      payload.camera = this.camera
      payload.cameraRig = this.cameraRig
      payload.renderer = this.renderer
      payload.health = this.health
      payload.maxHealth = this.maxHealth
      payload.stamina = this.stamina
      payload.maxStamina = this.maxStamina
      payload.isExhausted = this.isExhausted
      payload.flashlightActive = this.flashlightActive
      payload.battery = this.battery
      payload.maxBattery = this.maxBattery
      payload.isImmune = this.damageImmunityTimer > 0
      payload.isSpawnSequenceActive = spawnActive
      payload.isExtractionSequenceActive = extractionActive
      payload.isLevelTransitionActive = levelTransitionActive
      payload.damageFeedbackAlpha =
        this.damageFeedbackTimer > 0 ? this.damageFeedbackTimer / 0.55 : 0
      payload.isGameOver = this.isGameOver
      payload.playerGridCell = resolvePlayerGridCell()
      payload.playerWorldPos = this._playerWorldPos
      payload.yaw = this.cameraRig ? this.cameraRig.getLookDirection().yaw : 0
      payload.enemyManager = this.enemyManager
      payload.hazardManager = this.hazardManager
      this._onFrame(payload)
    }

    if (this._soundTimer > 0) {
      this._soundTimer = Math.max(0, this._soundTimer - safeDelta)
      if (this._soundTimer === 0) {
        this._soundEvent = null
      }
    }

    if (this.spotlight) {
      this.spotlight.visible = true
      if (this.flashlightActive && this.battery > 0 && !this.isGameOver && !this.hasWon) {
        let intensity = ACTIVE_FLASHLIGHT_INTENSITY
        if (this.battery < 25) {
          const flicker = Math.sin(this._elapsedSec * 24) > 0.2 ? 1 : 0.35
          intensity *= (0.6 + 0.4 * flicker)
        }
        this.spotlight.intensity = intensity
      } else {
        this.spotlight.intensity = 0
      }
    }

    if (this.hidingSpotManager && !this.isGameOver && !this.hasWon) {
      if (!sequenceProtected) {
        const hidingUpdate = this.hidingSpotManager.update(safeDelta, {
          flashlightActive: Boolean(this.flashlightActive && this.battery > 0),
          reducedMotion: Boolean(this.horrorDirector?.reducedMotion),
          playerWorldPos: this._playerWorldPos,
        })
        if (hidingUpdate.collidersDirty) {
          this._syncHidingSpotColliders()
        }
        if (hidingUpdate.warningTriggered) {
          const activeSpot = this.hidingSpotManager.getActiveSpot()
          this.audioEngine?.onHidingInteraction?.(
            'warning',
            activeSpot?.type || null,
            this._playerWorldPos
          )
        }
        if (hidingUpdate.ejected) {
          if (
            hidingUpdate.ejected.spotType === HIDING_SPOT_TYPES.METAL_CUPBOARD &&
            this.metalCupboardController?.isConcealed?.()
          ) {
            this.metalCupboardController.startExit({ forced: true })
          } else if (
            hidingUpdate.ejected.spotType === HIDING_SPOT_TYPES.ELEVATED_PLATFORM &&
            this.elevatedPlatformController?.isConcealed?.()
          ) {
            this.elevatedPlatformController.startExit({ forced: true })
          } else if (
            hidingUpdate.ejected.spotType === HIDING_SPOT_TYPES.PIPE_CRAWLSPACE &&
            this.pipeCrawlspaceController?.isConcealed?.()
          ) {
            this.pipeCrawlspaceController.startExit({ forced: true })
          } else if (
            hidingUpdate.ejected.spotType === HIDING_SPOT_TYPES.MACHINERY_HIDING &&
            this.machineryController?.isConcealed?.()
          ) {
            this.machineryController.startExit({ forced: true })
          } else if (
            hidingUpdate.ejected.spotType === HIDING_SPOT_TYPES.WALL_ALCOVE &&
            this.wallAlcoveController?.isConcealed?.()
          ) {
            this.wallAlcoveController.startExit({ forced: true })
          } else if (
            hidingUpdate.ejected.spotType === HIDING_SPOT_TYPES.HEAVY_INDUSTRIAL_CURTAINS &&
            this.heavyCurtainsController?.isConcealed?.()
          ) {
            this.heavyCurtainsController.startExit({ forced: true })
          } else if (
            hidingUpdate.ejected.spotType === HIDING_SPOT_TYPES.FLOOR_HATCH &&
            this.floorHatchController?.isConcealed?.()
          ) {
            this.floorHatchController.startExit({ forced: true })
          } else if (
            hidingUpdate.ejected.spotType === HIDING_SPOT_TYPES.STORAGE_SHELVES &&
            this.storageShelvesController?.isConcealed?.()
          ) {
            this.storageShelvesController.startExit({ forced: true })
          } else {
            this._applyHidingExitTransition(hidingUpdate.ejected, { forced: true })
          }
        }
      } else {
        this.hidingSpotManager.update(safeDelta, {
          flashlightActive: false,
          reducedMotion: Boolean(this.horrorDirector?.reducedMotion),
          playerWorldPos: this._playerWorldPos,
        })
      }
    }

    const hidingPerception =
      !sequenceProtected && this.hidingSpotManager
        ? this.hidingSpotManager.getEnemyPerceptionContext(
            Boolean(this.flashlightActive && this.battery > 0)
          )
        : null

    let enemyResult = null
    if (
      this.enemyManager &&
      !this.isGameOver &&
      !this.hasWon &&
      !sequenceProtected
    ) {
      enemyResult = this.enemyManager.update(
        safeDelta,
        {
          playerWorldPos: this._playerWorldPos,
          playerGridCell: resolvePlayerGridCell(),
          playerMotion: this._motionSample,
          playerHidden: sequenceProtected,
          hidingSpot: hidingPerception,
          activeEffects: effectiveActiveEffects,
          soundEvent: sequenceProtected ? null : this._soundEvent,
        },
        {
          particlesEnabled: Boolean(this.performanceProfile?.particlesEnabled),
          reducedMotion: Boolean(this.horrorDirector?.reducedMotion),
        }
      )
      if (!sequenceProtected && enemyResult?.attackHits?.length > 0) {
        for (let i = 0; i < enemyResult.attackHits.length; i += 1) {
          const hit = enemyResult.attackHits[i]
          if (
            hit.enemyType === ENEMY_TYPES.REVENANT ||
            hit.enemyType === 'revenant' ||
            hit.enemyType === ENEMY_TYPES.PHANTOM ||
            hit.enemyType === 'phantom'
          ) {
            const abortReason =
              hit.enemyType === ENEMY_TYPES.PHANTOM || hit.enemyType === 'phantom'
                ? 'phantom_attack_during_entry'
                : 'revenant_attack_during_entry'
            this._abortAnyEnteringHidingController(abortReason)
          }
          this.applyDamage(hit.damage, {
            enemyId: hit.enemyId,
            enemyType: hit.enemyType,
          })
        }
      }
      if (enemyResult?.recoveredEnemies?.length > 0) {
        for (let i = 0; i < enemyResult.recoveredEnemies.length; i += 1) {
          const rec = enemyResult.recoveredEnemies[i]
          this.audioEngine?.onEnemyRecovered?.(rec.enemyType, rec.worldPos, rec.enemyId)
          this._emitFlareStateChange(FLARE_FEEDBACK_TYPES.ENEMY_AWAKENED, {
            eventId: `wake-${this._mazeGenerationToken}-${++this._incapacitationEventSeq}`,
            enemyId: rec.enemyId ?? null,
            enemyType: rec.enemyType,
          })
        }
      }
      this._syncIncapacitatedEnemiesToHud(false)
      if (!sequenceProtected) {
        this._enforceMidEntryRevenantThreatCancellation()
      }
    }

    if (!weaponSteppedThisFrame) {
      this._updateWeaponStateMachine(safeDelta)
    }

    if (!this.isGameOver && !this.hasWon && !sequenceProtected) {
      this._updateFlareProjectiles(safeDelta)
    }

    if (
      this.hazardManager &&
      !this.isGameOver &&
      !this.hasWon &&
      !sequenceProtected
    ) {
      const hazardResult = this.hazardManager.update(safeDelta, {
        playerWorldPos: this._playerWorldPos,
        playerGridCell: resolvePlayerGridCell(),
        playerRadius: this.movementConfig?.radius ?? PLAYER_RADIUS,
        playerVelocity: this._playerFrameVelocity,
      })
      this._syncHazardColliders({ allowPushOut: true })
      if (hazardResult?.triggeredHazards?.length > 0) {
        for (let i = 0; i < hazardResult.triggeredHazards.length; i += 1) {
          const trigHaz = hazardResult.triggeredHazards[i]
          const soundPos =
            trigHaz?.dangerWorldPos || trigHaz?.getPosition?.() || this._playerWorldPos
          const soundRange = Number(trigHaz?.config?.activationSoundRange) || 11.5
          this.emitSound(soundPos, soundRange, 0.55)
        }
      }
      if (hazardResult?.hazardHits?.length > 0) {
        for (let i = 0; i < hazardResult.hazardHits.length; i += 1) {
          const hit = hazardResult.hazardHits[i]
          this.applyDamage(hit.damage, { hazardId: hit.hazardId, hazardType: hit.type })
        }
      }
      if (hazardResult?.movementEffects) {
        this.applyHazardSlowdown(
          hazardResult.movementEffects.speedMultiplier,
          hazardResult.movementEffects.duration
        )
      }
    } else if (
      this.hazardManager &&
      !this.isGameOver &&
      !this.hasWon &&
      sequenceProtected
    ) {
      // Still advance environmental hazard visual timers while player rides elevator safely
      this.hazardManager.update(safeDelta, null)
      this._syncHazardColliders({ allowPushOut: false })
    }

    this._notifyStealthChange(false)

    if (this.cameraRig) {
      this.cameraRig.update(safeDelta)
    }
    if (this._cameraVisibilityHandoff?.active) {
      this._stepCameraVisibilityHandoff(safeDelta)
    } else if (this._fpEmbodiedAwaitingSettle) {
      this._applyPlayerVisibilityState()
      if (!this._fpEmbodiedAwaitingSettle) {
        this._notifyStealthChange(true)
      }
    }
    this._syncFirstPersonHeadVisibility()
    this._syncCameraAimFov()
    this._syncWeaponPresentationVisibility()
    this._updateFirstPersonWeaponRig(safeDelta)
    if (this.rubbleController?.isActive?.()) {
      this.rubbleController.syncCarriedMeshToHands()
    }
    if (this.pipesController?.isActive?.()) {
      this.pipesController.syncCarriedMeshToHands()
    }
    this._syncFlashlightRig()

    if (this.horrorDirector) {
      const playerForward = this.cameraRig
        ? this.cameraRig.getForwardVector(this._tmpForward)
        : null
      this.horrorDirector.update(safeDelta, {
        playerWorldPos: this._playerWorldPos,
        playerForward,
        playerGridCell: resolvePlayerGridCell(),
        suppressAutoEvents: sequenceProtected,
        health: this.health,
        maxHealth: this.maxHealth,
        elapsedTime: this._elapsedSec,
        enemies: this.enemyManager?.enemies?.values(),
      })
    }

    const extractionAltY =
      extractionActive || this._hasCompletedExtractionThisRun
        ? this._elevatorExtractionSequence?.getState?.()?.elevatorY || 0
        : 0
    if (extractionAltY > 2.2) {
      this._syncExtractionShaftDarkness(extractionAltY)
    } else if (
      !this._devBrightnessOverride &&
      this._environment?.fog?.isFogExp2 &&
      Number.isFinite(this._environment?.config?.fogDensity) &&
      this._environment.fog.density !== this._environment.config.fogDensity
    ) {
      this._environment.fog.density = this._environment.config.fogDensity
    }

    if (extractionAltY <= 2.2) {
      this._syncSpiritLanternLighting(safeDelta)
    }

    if (this._environment) {
      stepEnvironmentAtmosphere(this._environment, this._elapsedSec, {
        reducedMotion: Boolean(this.horrorDirector?.reducedMotion),
        lightScale: this._devBrightnessOverride ? 1 : undefined,
      })
    }
    this._syncCeilingLights(this._devBrightnessOverride ? 1 : null)
    if (this._mazeGroup?.userData?.waterTankDecoysGroup) {
      stepWaterTankDecoys(
        this._mazeGroup.userData.waterTankDecoysGroup,
        this._elapsedSec,
        { reducedMotion: Boolean(this.horrorDirector?.reducedMotion) }
      )
    }
    this._updateFlashlightShadowCache()

    if (
      this.environmentalFurnitureController &&
      !this.isGameOver &&
      !this.hasWon &&
      !levelTransitionActive
    ) {
      this.environmentalFurnitureController.update(safeDelta, this._playerWorldPos, {
        allowTrigger: !sequenceProtected,
        allowAudio: !sequenceProtected,
      })
    }

    if (this.audioEngine) {
      this._activeHorrorEventType = this.horrorDirector?._activeEvent?.type || null
      const audioCtx = this._audioUpdateContext
      audioCtx.camera = this.camera
      audioCtx.playerWorldPos = this._playerWorldPos
      audioCtx.playerMotion = this._motionSample
      audioCtx.isGameOver = this.isGameOver
      audioCtx.hasWon = this.hasWon
      audioCtx.stamina = this.stamina
      audioCtx.maxStamina = this.maxStamina
      audioCtx.isExhausted = this.isExhausted
      audioCtx.isSpawnSequenceActive = spawnActive
      audioCtx.isExtractionSequenceActive = extractionActive
      audioCtx.ceilingLightsGroup = this._ceilingLightsGroup
      audioCtx.activeHorrorEventType = this._activeHorrorEventType
      audioCtx.reducedMotion = Boolean(this.horrorDirector?.reducedMotion)
      audioCtx.highContrast = Boolean(this.graphicsConfig?.highContrast)
      audioCtx.enemies = this.enemyManager?.enemies?.values()
      audioCtx.hazards = this.hazardManager?.hazards?.values()
      audioCtx.attackHits = sequenceProtected ? null : enemyResult?.attackHits || null
      this.audioEngine.update(safeDelta, audioCtx)
    }

    if (options.render !== false) {
      this.renderFrame({ skipFlashlightShadowCacheUpdate: true })
    }
    const stepEndMs =
      typeof performance !== 'undefined' ? performance.now() : Date.now()
    const stepDurationMs = Math.max(0, stepEndMs - stepStartMs)
    const m = this._lastStepMetrics
    if (m) {
      m.lastStepMs = stepDurationMs
      m.frameCount += 1
      m.avgStepMs =
        m.frameCount === 1 ? stepDurationMs : m.avgStepMs * 0.92 + stepDurationMs * 0.08
      if (stepDurationMs > m.maxStepMs) {
        m.maxStepMs = stepDurationMs
      }
    }
    return true
  }

  start() {
    if (this.isDisposed || this.isRunning) {
      return false
    }

    this.isRunning = true
    this._lastTimestamp =
      typeof performance !== 'undefined' ? performance.now() : Date.now()

    const tick = (timestamp) => {
      if (!this.isRunning || this.isDisposed) {
        return
      }

      const now =
        typeof timestamp === 'number'
          ? timestamp
          : typeof performance !== 'undefined'
            ? performance.now()
            : Date.now()

      if (this.isPaused) {
        this._lastTimestamp = now
        this._motionSample.moved = false
        this._motionSample.isSprinting = false
        this._motionSample.actualSpeed = 0
        this._isSprintingThisTick = false
        if (this.isSoftwareGl || typeof requestAnimationFrame !== 'function') {
          this._scheduleNextTick(tick)
        } else {
          this._frameId = null
        }
        return
      }

      const delta = Math.min(0.05, Math.max(0, (now - this._lastTimestamp) / 1000))
      this._lastTimestamp = now
      const frameStart =
        typeof performance !== 'undefined' ? performance.now() : Date.now()
      this.stepFrame(delta)
      const frameEnd =
        typeof performance !== 'undefined' ? performance.now() : Date.now()
      this._scheduleNextTick(tick, Math.max(0, frameEnd - frameStart))
    }

    this._tickFn = tick

    if (!this.isSoftwareGl && typeof requestAnimationFrame === 'function') {
      if (!this.isPaused) {
        this._frameId = requestAnimationFrame(tick)
      }
    } else {
      tick()
    }

    return true
  }

  stop() {
    if (!this.isRunning && this._frameId === null && this._timeoutId === null) {
      return false
    }

    this.isRunning = false
    this._tickFn = null

    if (this._frameId !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(this._frameId)
    }
    this._frameId = null

    if (this._timeoutId !== null && typeof clearTimeout === 'function') {
      clearTimeout(this._timeoutId)
    }
    this._timeoutId = null

    return true
  }

  dispose() {
    if (this.isDisposed) {
      return false
    }

    this.isDisposed = true
    this.stop()
    this._onFrame = null
    this._onStealthChange = null
    this._onHorrorEvent = null
    this._onPlayerDamage = null
    this._onCollectItem = null
    this._onCollectKeycard = null
    this._collectedAttractedIds.clear()
    this._activeRejectedContactIds.clear()
    this._frameRejectedContactIds.clear()
    this._onGameOver = null
    this._onFlashlightChange = null
    this._onSpawnSequenceChange = null
    this._onExtractionSequenceChange = null
    this._onExtractionComplete = null
    this._levelTransitionActive = false
    this._levelTransitionPhase = 'idle'
    this._arrivalActive = false
    this._arrivalPhase = 'idle'
    this._arrivalEntryPath = null
    this._arrivalLookLocked = false
    this._arrivalDoorProgress = 0
    this.cameraRig?.clearArrivalCameraPose?.()
    this._inputSource = null
    this._movementOptions = {}
    if (this._elevatorExitSequence) {
      this._elevatorExitSequence.dispose()
      this._elevatorExitSequence = null
    }
    if (this._elevatorExtractionSequence) {
      this._elevatorExtractionSequence.dispose()
      this._elevatorExtractionSequence = null
    }
    this.clearMaze()
    this.clearPlayer()
    this._cameraVisibilityHandoff = null
    this._cameraEyeWorldScratch = null
    this._fpHeadCenterWorldScratch = null
    this._fpCamForwardScratch = null
    this._fpClearanceHeadScratch = null
    this._fpClearanceCollarScratch = null
    this._fpClearanceCollarRearScratch = null
    this._fpClearanceChestScratch = null
    this._fpClearanceShoulderLScratch = null
    this._fpClearanceShoulderRScratch = null
    this._fpClearanceProbes = null
    this._fpHazardClearance = null
    this._playerPresentationModeApplied = null
    this._fpEmbodiedHeadVisible = false
    this._fpHeadNeckMeshes = null
    this._fpHeadNeckMeshGroupRef = null
    this._fpEmbodiedAwaitingSettle = false
    this._fpBodyFollowSteppedThisFrame = false
    this._fpBodyFollow = null
    this.clearEnvironment()

    if (this.spotlight) {
      if (this.spotlight.shadow?.map) {
        this.spotlight.shadow.map.dispose?.()
        this.spotlight.shadow.map = null
      }
      this.spotlight.target = null
      if (this.spotlight.parent) {
        this.spotlight.parent.remove(this.spotlight)
      }
      this.spotlight.dispose?.()
      this.spotlight = null
    }
    this._flashlightShadowCache = null
    this._dynamicShadowCasters = null
    this._dynamicShadowCasterPool = null
    if (this.spotlightTarget) {
      if (this.spotlightTarget.parent) {
        this.spotlightTarget.parent.remove(this.spotlightTarget)
      }
      this.spotlightTarget = null
    }
    if (this.flashlightRig) {
      if (this.flashlightRig.parent) {
        this.flashlightRig.parent.remove(this.flashlightRig)
      }
      this.flashlightRig = null
    }
    if (this._spiritLanternLight) {
      if (this._spiritLanternLight.parent) {
        this._spiritLanternLight.parent.remove(this._spiritLanternLight)
      }
      this._spiritLanternLight.dispose?.()
      this._spiritLanternLight = null
    }
    this._activeEffects = null
    this._spiritLanternApplied = false
    this._spiritLanternBlend = 0
    this._handledEchoPulseIds?.clear?.()

    if (this.horrorDirector) {
      this.horrorDirector.dispose()
      this.horrorDirector = null
    }

    if (this.collectibleManager) {
      this.collectibleManager.dispose()
      this.collectibleManager = null
    }

    if (this.enemyManager) {
      this.enemyManager.dispose()
      this.enemyManager = null
    }

    if (this.hazardManager) {
      this.hazardManager.dispose()
      this.hazardManager = null
    }
    if (this.hidingSpotManager) {
      this.hidingSpotManager.dispose()
      this.hidingSpotManager = null
    }
    if (this._propCollisionIndex) {
      clearDynamicColliders(this._propCollisionIndex)
      this._propCollisionIndex = null
    }
    this._resetPlayerVerticalState()

    if (this.audioEngine) {
      this.audioEngine.dispose()
      this.audioEngine = null
    }

    if (this.rubbleController) {
      this.rubbleController.dispose()
      this.rubbleController = null
    }

    if (this.furnitureController) {
      this.furnitureController.dispose()
      this.furnitureController = null
    }

    if (this.environmentalFurnitureController) {
      this.environmentalFurnitureController.dispose()
      this.environmentalFurnitureController = null
    }

    if (this.pipesController) {
      this.pipesController.dispose()
      this.pipesController = null
    }

    if (this.steamRepairController) {
      this.steamRepairController.dispose()
      this.steamRepairController = null
    }

    if (this.electricalWiringController) {
      this.electricalWiringController.dispose()
      this.electricalWiringController = null
    }

    if (this.floorGrateController) {
      this.floorGrateController.dispose()
      this.floorGrateController = null
    }

    if (this.wallCollapseController) {
      this.wallCollapseController.dispose()
      this.wallCollapseController = null
    }

    if (this.waterTankController) {
      this.waterTankController.dispose()
      this.waterTankController = null
    }

    if (this.suspendedMachineryController) {
      this.suspendedMachineryController.dispose()
      this.suspendedMachineryController = null
    }

    if (this.ventilationDuctController) {
      this.ventilationDuctController.dispose()
      this.ventilationDuctController = null
    }

    if (this.metalCupboardController) {
      this.metalCupboardController.dispose()
      this.metalCupboardController = null
    }

    if (this.elevatedPlatformController) {
      this.elevatedPlatformController.dispose()
      this.elevatedPlatformController = null
    }

    if (this.pipeCrawlspaceController) {
      this.pipeCrawlspaceController.dispose()
      this.pipeCrawlspaceController = null
    }

    if (this.machineryController) {
      this.machineryController.dispose()
      this.machineryController = null
    }

    if (this.wallAlcoveController) {
      this.wallAlcoveController.dispose()
      this.wallAlcoveController = null
    }

    if (this.heavyCurtainsController) {
      this.heavyCurtainsController.dispose()
      this.heavyCurtainsController = null
    }

    if (this.floorHatchController) {
      this.floorHatchController.dispose()
      this.floorHatchController = null
    }

    if (this.storageShelvesController) {
      this.storageShelvesController.dispose()
      this.storageShelvesController = null
    }

    this.forceHolsterWeapon('dispose', { markBlocked: false })
    if (this._fpWeaponRig) {
      this._fpWeaponRig.dispose()
      this._fpWeaponRig = null
    }
    if (this._fpWorldArmMeshes) {
      this._fpWorldArmMeshes.length = 0
    }
    this._fpWorldArmMeshGroupRef = null
    this._fpWorldArmsHidden = false
    this._onWeaponStateChange = null
    this._clearFlareProjectiles()
    this._disposeFlarePools()
    this._onFlareStateChange = null

    if (this._playerAnimator) {
      this._playerAnimator.dispose()
      this._playerAnimator = null
    }

    if (this.cameraRig) {
      this.cameraRig.dispose()
      this.cameraRig = null
    }

    if (this.scene) {
      this.scene.traverse((obj) => {
        if (
          obj.geometry &&
          !isSharedResource(obj.geometry) &&
          typeof obj.geometry.dispose === 'function'
        ) {
          obj.geometry.dispose()
        }
        if (obj.material) {
          disposeMaterial(obj.material)
        }
        if (typeof obj.dispose === 'function' && obj !== this.scene) {
          obj.dispose()
        }
      })
      if (this._envMapTarget && typeof this._envMapTarget.dispose === 'function') {
        this._envMapTarget.dispose()
      } else if (this.scene.environment && typeof this.scene.environment.dispose === 'function') {
        this.scene.environment.dispose()
      }
      this.scene.environment = null
      this._envMapTarget = null
      this._envMapTexture = null
      this.scene.clear()
    }

    if (this.renderer) {
      const domEl = this.renderer.domElement
      if (domEl && domEl.parentNode === this.canvasHost) {
        this.canvasHost.removeChild(domEl)
      }
      if (typeof this.renderer.dispose === 'function') {
        this.renderer.dispose()
      }
    }

    this._mazeGroup = null
    this._startElevatorGroup = null
    this._exitGateGroup = null
    this._ceilingLightsGroup = null
    this._cachedAmbientAnchors = null
    if (this._cullableChunkNodes) {
      this._cullableChunkNodes.length = 0
    }
    if (this._culledRestoreList) {
      this._culledRestoreList.length = 0
    }
    this._activeHorrorEventType = null
    this._currentMaze = null
    this._framePayload = null
    this._audioUpdateContext = null
    this.scene = null
    this.camera = null
    this.renderer = null
    this.canvasHost = null

    releaseSharedPools(this)

    return true
  }
}
