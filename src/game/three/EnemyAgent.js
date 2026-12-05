// Autonomous 3D enemy agent (Wraith, Phantom, Revenant) AI, navigation, perception, and combat.
import {
  ENEMY_ARCHETYPES,
  ENEMY_TYPES,
  getEnemyArchetypeConfig,
  normalizeEnemyType,
} from '../generation/enemyPlacement.js'
import { BASE_INCAPACITATION_DURATION_SECONDS } from '../mechanics/flareGunConfig.js'
import {
  findCollisionAwarePath,
  findShortestPath,
} from '../generation/pathfinder.js'
import {
  NAV_CLEARANCE_MARGIN,
  getNavigationClearanceRadius,
  isCellWalkable,
  isPointClearInMaze,
  isSegmentClearInMaze,
  resolveGridCollision,
} from '../world/gridCollision.js'
import {
  hasUnobstructedPropLineOfSight,
  hasUnobstructedPropVisionLineOfSight,
} from '../world/propCollision.js'
import { CELL_SIZE, gridToWorld, worldToGrid } from '../world/worldCoords.js'
import {
  buildEnemy,
  disposeEnemy,
  setEnemyWatchersEyeReveal,
  updateEnemyVisualState,
} from './buildEnemy.js'

export { ENEMY_ARCHETYPES, ENEMY_TYPES }

export const TIME_FRAGMENT_RADIUS_TILES = 8
export const TIME_FRAGMENT_SPEED_MULTIPLIER = 0.5
export const WATCHERS_EYE_RADIUS_TILES = 10
export const ECHO_PULSE_RADIUS_TILES = 6
export const ECHO_PULSE_STUN_DURATION_SEC = 2.0
export const VERTICAL_AWARENESS_THRESHOLD = 1.15

export const ENEMY_STATES = {
  IDLE: 'idle',
  PATROL: 'patrol',
  INVESTIGATE: 'investigate',
  CHASE: 'chase',
  SEARCH: 'search',
  ATTACK: 'attack',
  INCAPACITATED: 'incapacitated',
}

export const DEFAULT_ENEMY_CONFIG = ENEMY_ARCHETYPES[ENEMY_TYPES.WRAITH]

function clampUnit(value) {
  return value < 0 ? 0 : value > 1 ? 1 : value
}

function smoothstep01(t) {
  const c = clampUnit(t)
  return c * c * (3 - 2 * c)
}

function snapOut01(t, power = 2.2) {
  const c = clampUnit(t)
  return 1 - Math.pow(1 - c, power)
}

function createEmptyAttackPoseScratch() {
  return {
    uYOffset: 0,
    uRx: 0,
    uRy: 0,
    uRz: 0,
    lowerRobeRx: 0,
    lowerRobeRz: 0,
    nRx: 0,
    nRy: 0,
    nRz: 0,
    hRx: 0,
    hRy: 0,
    hRz: 0,
    lArmRx: 0,
    lArmRy: 0,
    lArmRz: 0,
    rArmRx: 0,
    rArmRy: 0,
    rArmRz: 0,
    lElbRx: 0,
    lElbRy: 0,
    lElbRz: 0,
    rElbRx: 0,
    rElbRy: 0,
    rElbRz: 0,
    lWrRx: 0,
    lWrRy: 0,
    lWrRz: 0,
    rWrRx: 0,
    rWrRy: 0,
    rWrRz: 0,
    lLegRx: 0,
    lLegRz: 0,
    rLegRx: 0,
    rLegRz: 0,
    lKneeRx: 0,
    rKneeRx: 0,
  }
}

const ATTACK_POSE_CHANNEL_KEYS = Object.keys(createEmptyAttackPoseScratch())

function freezePose(base, overrides = null) {
  const out = { ...base, ...(overrides || {}) }
  return Object.freeze(out)
}

function buildVariation(id, enemyType, label, config) {
  const base = ARCHETYPE_REST_ATTACK_POSES[enemyType] || ARCHETYPE_REST_ATTACK_POSES[ENEMY_TYPES.WRAITH]
  return Object.freeze({
    id,
    enemyType,
    label,
    windupRatio: config.windupRatio ?? 0.54,
    followRatio: config.followRatio ?? 0.3,
    windupCurve: config.windupCurve || 'smooth',
    strikeCurve: config.strikeCurve || 'snap',
    strikePower: config.strikePower ?? 2.2,
    poses: Object.freeze({
      windup: freezePose(base, config.windup),
      impact: freezePose(base, config.impact),
      follow: freezePose(base, config.follow),
      recover: freezePose(base, config.recover),
    }),
  })
}

const ARCHETYPE_REST_ATTACK_POSES = Object.freeze({
  [ENEMY_TYPES.WRAITH]: freezePose(createEmptyAttackPoseScratch(), {
    uRx: -0.08,
    lowerRobeRx: -0.06,
    nRx: -0.1,
    hRx: 0.06,
    lArmRx: 0.08,
    lArmRz: -0.06,
    rArmRx: 0.08,
    rArmRz: 0.06,
    lElbRx: 0.36,
    rElbRx: 0.38,
    lWrRx: -0.16,
    rWrRx: -0.2,
    lLegRx: -0.04,
    rLegRx: -0.04,
  }),
  [ENEMY_TYPES.PHANTOM]: freezePose(createEmptyAttackPoseScratch(), {
    uRx: -0.14,
    uRy: 0.05,
    uRz: -0.055,
    nRx: -0.12,
    nRy: -0.03,
    nRz: 0.085,
    hRx: 0.1,
    hRz: -0.11,
    lArmRx: -0.06,
    lArmRz: -0.06,
    rArmRx: 0.14,
    rArmRz: 0.06,
    lElbRx: 0.24,
    rElbRx: 0.58,
    lWrRx: -0.14,
    rWrRx: 0.12,
    lLegRx: 0.08,
    lLegRz: -0.04,
    rLegRx: -0.08,
    rLegRz: 0.025,
    lKneeRx: -0.16,
    rKneeRx: -0.1,
  }),
  [ENEMY_TYPES.REVENANT]: freezePose(createEmptyAttackPoseScratch(), {
    uRx: -0.11,
    uRz: 0.035,
    nRx: -0.16,
    nRz: -0.095,
    hRx: 0.1,
    hRz: 0.135,
    lArmRx: 0.1,
    lArmRz: -0.08,
    rArmRx: 0.1,
    rArmRz: 0.09,
    lElbRx: 0.3,
    rElbRx: 0.32,
    lWrRx: -0.14,
    rWrRx: -0.16,
    lLegRx: -0.12,
    lLegRz: -0.04,
    rLegRx: -0.12,
    rLegRz: 0.035,
  }),
})

export const ENEMY_ATTACK_VARIATIONS = Object.freeze({
  [ENEMY_TYPES.WRAITH]: Object.freeze([
    buildVariation('wraith_dual_rising_strike', ENEMY_TYPES.WRAITH, 'Dual-Hand Rising Strike', {
      windupRatio: 0.54,
      followRatio: 0.32,
      strikePower: 2.1,
      windup: {
        uYOffset: -0.035,
        uRx: 0.05,
        uRz: -0.04,
        lowerRobeRx: -0.04,
        nRx: 0.02,
        hRx: 0.12,
        hRz: 0.16,
        lArmRx: -0.58,
        lArmRz: -0.34,
        rArmRx: -0.64,
        rArmRz: 0.34,
        lElbRx: 1.02,
        rElbRx: 1.08,
        lWrRx: -0.28,
        lWrRz: -0.1,
        rWrRx: -0.3,
        rWrRz: 0.1,
        lLegRx: -0.08,
        rLegRx: -0.1,
      },
      impact: {
        uYOffset: 0.065,
        uRx: -0.34,
        uRz: 0.04,
        lowerRobeRx: -0.26,
        nRx: -0.24,
        hRx: 0.22,
        hRz: -0.12,
        lArmRx: 1.46,
        lArmRz: 0.1,
        rArmRx: 1.54,
        rArmRz: -0.1,
        lElbRx: 0.22,
        rElbRx: 0.2,
        lWrRx: 0.42,
        lWrRz: 0.12,
        rWrRx: 0.44,
        rWrRz: -0.12,
        lLegRx: -0.34,
        rLegRx: -0.3,
      },
      follow: {
        uYOffset: 0.095,
        uRx: -0.24,
        lowerRobeRx: -0.2,
        nRx: -0.18,
        hRx: 0.16,
        hRz: -0.06,
        lArmRx: 1.88,
        lArmRz: -0.16,
        rArmRx: 1.94,
        rArmRz: 0.16,
        lElbRx: 0.34,
        rElbRx: 0.32,
        lWrRx: 0.22,
        rWrRx: 0.24,
        lLegRx: -0.24,
        rLegRx: -0.22,
      },
    }),
    buildVariation('wraith_single_hand_slash', ENEMY_TYPES.WRAITH, 'Single-Hand Slash', {
      windupRatio: 0.5,
      followRatio: 0.3,
      strikePower: 2.5,
      windup: {
        uYOffset: 0.025,
        uRx: -0.12,
        uRy: -0.46,
        uRz: -0.12,
        lowerRobeRx: -0.12,
        lowerRobeRz: -0.12,
        nRx: -0.06,
        nRy: 0.22,
        hRx: 0.1,
        hRy: 0.2,
        hRz: 0.14,
        lArmRx: -0.36,
        lArmRz: -0.26,
        rArmRx: 0.94,
        rArmRy: 0.56,
        rArmRz: 0.92,
        lElbRx: 0.84,
        rElbRx: 0.44,
        lWrRx: -0.22,
        rWrRx: 0.18,
        rWrRy: 0.35,
        lLegRx: -0.18,
        rLegRx: -0.12,
      },
      impact: {
        uYOffset: 0.01,
        uRx: -0.32,
        uRy: 0.32,
        uRz: 0.1,
        lowerRobeRx: -0.22,
        lowerRobeRz: 0.14,
        nRx: -0.18,
        nRy: -0.16,
        hRx: 0.18,
        hRy: -0.14,
        hRz: -0.16,
        lArmRx: -0.44,
        lArmRz: -0.32,
        rArmRx: 1.44,
        rArmRy: 0.64,
        rArmRz: -0.14,
        lElbRx: 0.72,
        rElbRx: 0.14,
        rElbRy: 0.25,
        lWrRx: -0.18,
        rWrRx: 0.36,
        rWrRy: 0.45,
        rWrRz: -0.22,
        lLegRx: -0.28,
        rLegRx: -0.34,
      },
      follow: {
        uYOffset: -0.015,
        uRx: -0.26,
        uRy: 0.56,
        uRz: 0.14,
        lowerRobeRx: -0.18,
        lowerRobeRz: 0.18,
        nRx: -0.16,
        nRy: -0.28,
        hRx: 0.14,
        hRy: -0.22,
        hRz: -0.12,
        lArmRx: -0.32,
        lArmRz: -0.24,
        rArmRx: 1.12,
        rArmRy: 0.48,
        rArmRz: -0.78,
        lElbRx: 0.62,
        rElbRx: 0.24,
        rWrRx: 0.2,
        rWrRz: -0.28,
        lLegRx: -0.2,
        rLegRx: -0.24,
      },
    }),
    buildVariation('wraith_overhead_strike', ENEMY_TYPES.WRAITH, 'Overhead Strike', {
      windupRatio: 0.56,
      followRatio: 0.3,
      strikePower: 2.35,
      windup: {
        uYOffset: 0.055,
        uRx: 0.12,
        uRz: 0.02,
        lowerRobeRx: 0.04,
        nRx: 0.06,
        hRx: -0.06,
        hRz: -0.1,
        lArmRx: 2.08,
        lArmRz: -0.22,
        rArmRx: 2.12,
        rArmRz: 0.22,
        lElbRx: 0.72,
        rElbRx: 0.74,
        lWrRx: -0.26,
        rWrRx: -0.26,
        lLegRx: -0.02,
        rLegRx: -0.04,
      },
      impact: {
        uYOffset: -0.045,
        uRx: -0.44,
        uRz: 0,
        lowerRobeRx: -0.32,
        nRx: -0.26,
        hRx: 0.26,
        hRz: 0.08,
        lArmRx: 0.66,
        lArmRz: 0.06,
        rArmRx: 0.68,
        rArmRz: -0.06,
        lElbRx: 0.2,
        rElbRx: 0.2,
        lWrRx: 0.44,
        rWrRx: 0.44,
        lLegRx: -0.36,
        rLegRx: -0.32,
      },
      follow: {
        uYOffset: -0.065,
        uRx: -0.36,
        lowerRobeRx: -0.26,
        nRx: -0.22,
        hRx: 0.2,
        lArmRx: 0.18,
        lArmRz: -0.08,
        rArmRx: 0.2,
        rArmRz: 0.08,
        lElbRx: 0.3,
        rElbRx: 0.3,
        lWrRx: 0.3,
        rWrRx: 0.3,
        lLegRx: -0.26,
        rLegRx: -0.24,
      },
    }),
    buildVariation('wraith_reaching_lunge', ENEMY_TYPES.WRAITH, 'Reaching Lunge', {
      windupRatio: 0.52,
      followRatio: 0.28,
      strikePower: 2.6,
      windup: {
        uYOffset: -0.06,
        uRx: -0.22,
        uRy: -0.36,
        uRz: -0.06,
        lowerRobeRx: -0.1,
        nRx: -0.12,
        nRy: 0.18,
        hRx: 0.2,
        hRy: 0.18,
        lArmRx: 0.16,
        lArmRz: -0.2,
        rArmRx: -0.46,
        rArmRz: 0.22,
        lElbRx: 0.78,
        rElbRx: 1.32,
        lWrRx: -0.1,
        rWrRx: -0.24,
        lLegRx: -0.14,
        rLegRx: -0.18,
      },
      impact: {
        uYOffset: 0.02,
        uRx: -0.5,
        uRy: 0.42,
        uRz: 0.08,
        lowerRobeRx: -0.34,
        nRx: -0.24,
        nRy: -0.22,
        hRx: 0.34,
        hRy: -0.2,
        hRz: -0.08,
        lArmRx: -0.52,
        lArmRz: -0.28,
        rArmRx: 1.56,
        rArmRz: -0.04,
        lElbRx: 0.48,
        rElbRx: 0.08,
        lWrRx: -0.2,
        rWrRx: 0.16,
        lLegRx: -0.42,
        rLegRx: -0.36,
      },
      follow: {
        uYOffset: 0.03,
        uRx: -0.38,
        uRy: 0.26,
        uRz: 0.04,
        lowerRobeRx: -0.24,
        nRx: -0.18,
        nRy: -0.12,
        hRx: 0.24,
        hRy: -0.12,
        lArmRx: -0.28,
        lArmRz: -0.18,
        rArmRx: 1.24,
        rArmRz: 0.12,
        lElbRx: 0.44,
        rElbRx: 0.26,
        rWrRx: 0.36,
        lLegRx: -0.28,
        rLegRx: -0.26,
      },
    }),
  ]),
  [ENEMY_TYPES.PHANTOM]: Object.freeze([
    buildVariation('phantom_single_hand_rake', ENEMY_TYPES.PHANTOM, 'Single-Hand Rake', {
      windupRatio: 0.52,
      followRatio: 0.3,
      strikePower: 2.35,
      windup: {
        uYOffset: -0.015,
        uRx: -0.08,
        uRy: 0.38,
        uRz: 0.12,
        nRx: -0.06,
        nRy: -0.16,
        nRz: 0.12,
        hRx: 0.08,
        hRy: -0.18,
        hRz: -0.18,
        lArmRx: -0.22,
        lArmRy: -0.36,
        lArmRz: -0.82,
        rArmRx: 0.22,
        rArmRz: 0.1,
        lElbRx: 0.92,
        rElbRx: 0.86,
        lWrRx: -0.26,
        rWrRx: 0.12,
        lLegRx: 0.2,
        rLegRx: -0.18,
        lKneeRx: -0.32,
        rKneeRx: -0.18,
      },
      impact: {
        uYOffset: -0.032,
        uRx: -0.36,
        uRy: -0.36,
        uRz: -0.16,
        nRx: -0.22,
        nRy: 0.18,
        nRz: 0.04,
        hRx: 0.22,
        hRy: 0.16,
        hRz: 0.12,
        lArmRx: 1.38,
        lArmRy: -0.3,
        lArmRz: 0.18,
        rArmRx: -0.18,
        rArmRz: 0.2,
        lElbRx: 0.2,
        rElbRx: 0.74,
        lWrRx: 0.42,
        lWrRz: 0.18,
        rWrRx: 0.05,
        lLegRx: -0.12,
        rLegRx: 0.22,
        lKneeRx: -0.2,
        rKneeRx: -0.34,
      },
      follow: {
        uYOffset: -0.02,
        uRx: -0.28,
        uRy: -0.48,
        uRz: -0.12,
        nRx: -0.18,
        nRy: 0.22,
        hRx: 0.16,
        hRy: 0.2,
        lArmRx: 0.82,
        lArmRy: -0.18,
        lArmRz: 0.62,
        rArmRx: 0.02,
        rArmRz: 0.14,
        lElbRx: 0.34,
        rElbRx: 0.64,
        lWrRx: 0.32,
        lWrRz: 0.24,
        lLegRx: -0.08,
        rLegRx: 0.16,
        lKneeRx: -0.18,
        rKneeRx: -0.26,
      },
    }),
    buildVariation('phantom_dual_hand_lunge', ENEMY_TYPES.PHANTOM, 'Dual-Hand Lunge', {
      windupRatio: 0.54,
      followRatio: 0.3,
      strikePower: 2.5,
      windup: {
        uYOffset: -0.042,
        uRx: -0.24,
        uRy: 0.02,
        uRz: -0.04,
        nRx: -0.1,
        nRy: -0.03,
        hRx: 0.22,
        hRz: -0.14,
        lArmRx: -0.78,
        lArmRz: -0.28,
        rArmRx: -0.72,
        rArmRz: 0.28,
        lElbRx: 0.96,
        rElbRx: 1.04,
        lWrRx: -0.28,
        rWrRx: -0.28,
        lLegRx: 0.34,
        rLegRx: 0.26,
        lKneeRx: -0.5,
        rKneeRx: -0.44,
      },
      impact: {
        uYOffset: -0.01,
        uRx: -0.46,
        uRy: -0.06,
        uRz: 0.04,
        nRx: -0.24,
        nRy: -0.03,
        hRx: 0.32,
        hRz: 0.06,
        lArmRx: 1.48,
        lArmRz: 0.08,
        rArmRx: 1.52,
        rArmRz: -0.08,
        lElbRx: 0.14,
        rElbRx: 0.14,
        lWrRx: 0.44,
        rWrRx: 0.44,
        lLegRx: 0.16,
        rLegRx: -0.28,
        lKneeRx: -0.28,
        rKneeRx: -0.12,
      },
      follow: {
        uYOffset: -0.028,
        uRx: -0.34,
        uRy: 0.04,
        nRx: -0.18,
        hRx: 0.2,
        lArmRx: 1.02,
        lArmRz: -0.12,
        rArmRx: 1.06,
        rArmRz: 0.12,
        lElbRx: 0.42,
        rElbRx: 0.48,
        lWrRx: 0.22,
        rWrRx: 0.24,
        lLegRx: 0.12,
        rLegRx: -0.18,
        lKneeRx: -0.22,
        rKneeRx: -0.14,
      },
    }),
    buildVariation('phantom_overhead_rake', ENEMY_TYPES.PHANTOM, 'Overhead Rake', {
      windupRatio: 0.56,
      followRatio: 0.3,
      strikePower: 2.3,
      windup: {
        uYOffset: 0.02,
        uRx: 0.1,
        uRy: -0.12,
        uRz: -0.16,
        nRx: 0.04,
        nRy: 0.04,
        nRz: 0.14,
        hRx: -0.06,
        hRz: -0.24,
        lArmRx: 2.16,
        lArmRz: -0.28,
        rArmRx: 2.32,
        rArmRz: 0.24,
        lElbRx: 0.68,
        rElbRx: 0.72,
        lWrRx: -0.26,
        rWrRx: -0.24,
        lLegRx: 0.1,
        rLegRx: -0.08,
        lKneeRx: -0.18,
        rKneeRx: -0.12,
      },
      impact: {
        uYOffset: -0.04,
        uRx: -0.44,
        uRy: 0.08,
        uRz: 0.08,
        nRx: -0.24,
        hRx: 0.28,
        hRz: 0.06,
        lArmRx: 0.8,
        lArmRz: 0.04,
        rArmRx: 0.84,
        rArmRz: -0.04,
        lElbRx: 0.28,
        rElbRx: 0.3,
        lWrRx: 0.46,
        rWrRx: 0.46,
        lLegRx: 0.22,
        rLegRx: -0.2,
        lKneeRx: -0.34,
        rKneeRx: -0.24,
      },
      follow: {
        uYOffset: -0.045,
        uRx: -0.36,
        uRy: 0.06,
        nRx: -0.2,
        hRx: 0.18,
        lArmRx: 0.2,
        lArmRz: -0.1,
        rArmRx: 0.26,
        rArmRz: 0.1,
        lElbRx: 0.38,
        rElbRx: 0.44,
        lWrRx: 0.3,
        rWrRx: 0.32,
        lLegRx: 0.16,
        rLegRx: -0.14,
        lKneeRx: -0.26,
        rKneeRx: -0.18,
      },
    }),
    buildVariation('phantom_cross_body_swipe', ENEMY_TYPES.PHANTOM, 'Cross-Body Swipe', {
      windupRatio: 0.5,
      followRatio: 0.32,
      strikePower: 2.45,
      windup: {
        uYOffset: -0.018,
        uRx: -0.16,
        uRy: 0.44,
        uRz: -0.12,
        nRx: -0.1,
        nRy: -0.2,
        hRx: 0.14,
        hRy: -0.2,
        hRz: 0.1,
        lArmRx: -0.42,
        lArmRz: -0.22,
        rArmRx: 0.86,
        rArmRy: -0.38,
        rArmRz: -0.62,
        lElbRx: 0.72,
        rElbRx: 0.92,
        lWrRx: -0.18,
        rWrRx: 0.08,
        rWrRy: -0.32,
        lLegRx: -0.12,
        rLegRx: 0.22,
        lKneeRx: -0.2,
        rKneeRx: -0.34,
      },
      impact: {
        uYOffset: -0.025,
        uRx: -0.34,
        uRy: -0.28,
        uRz: 0.12,
        nRx: -0.2,
        nRy: 0.14,
        hRx: 0.24,
        hRy: 0.14,
        hRz: -0.18,
        lArmRx: -0.22,
        lArmRz: -0.16,
        rArmRx: 1.38,
        rArmRy: 0.36,
        rArmRz: 0.14,
        lElbRx: 0.62,
        rElbRx: 0.18,
        rWrRx: 0.38,
        rWrRy: 0.28,
        rWrRz: 0.22,
        lLegRx: 0.18,
        rLegRx: -0.18,
        lKneeRx: -0.28,
        rKneeRx: -0.2,
      },
      follow: {
        uYOffset: -0.012,
        uRx: -0.24,
        uRy: -0.48,
        uRz: 0.14,
        nRx: -0.16,
        nRy: 0.22,
        hRx: 0.18,
        hRy: 0.22,
        lArmRx: -0.1,
        lArmRz: -0.12,
        rArmRx: 1.04,
        rArmRy: 0.42,
        rArmRz: 0.86,
        lElbRx: 0.54,
        rElbRx: 0.16,
        rWrRx: 0.24,
        rWrRz: 0.28,
        lLegRx: 0.12,
        rLegRx: -0.12,
        lKneeRx: -0.22,
        rKneeRx: -0.16,
      },
    }),
  ]),
  [ENEMY_TYPES.REVENANT]: Object.freeze([
    buildVariation('revenant_heavy_overhead_smash', ENEMY_TYPES.REVENANT, 'Heavy Overhead Smash', {
      windupRatio: 0.56,
      followRatio: 0.3,
      strikePower: 2.25,
      windup: {
        uYOffset: 0.03,
        uRx: -0.03,
        uRz: 0.06,
        nRx: -0.06,
        hRx: 0.16,
        hRz: 0.22,
        lArmRx: 1.72,
        lArmRz: -0.32,
        rArmRx: 1.72,
        rArmRz: 0.32,
        lElbRx: 0.54,
        rElbRx: 0.54,
        lWrRx: -0.26,
        rWrRx: -0.26,
        lLegRx: -0.1,
        rLegRx: -0.09,
      },
      impact: {
        uYOffset: -0.05,
        uRx: -0.42,
        uRz: 0,
        nRx: -0.3,
        hRx: 0.24,
        hRz: -0.02,
        lArmRx: 0.44,
        lArmRz: -0.06,
        rArmRx: 0.44,
        rArmRz: 0.07,
        lElbRx: 0.24,
        rElbRx: 0.24,
        lWrRx: 0.38,
        rWrRx: 0.38,
        lLegRx: -0.34,
        rLegRx: -0.3,
      },
      follow: {
        uYOffset: -0.07,
        uRx: -0.46,
        uRz: 0.015,
        nRx: -0.26,
        hRx: 0.2,
        lArmRx: 0.18,
        lArmRz: -0.09,
        rArmRx: 0.18,
        rArmRz: 0.1,
        lElbRx: 0.36,
        rElbRx: 0.36,
        lWrRx: 0.28,
        rWrRx: 0.28,
        lLegRx: -0.26,
        rLegRx: -0.24,
      },
    }),
    buildVariation('revenant_one_arm_hammer_strike', ENEMY_TYPES.REVENANT, 'One-Arm Hammer Strike', {
      windupRatio: 0.56,
      followRatio: 0.3,
      strikePower: 2.4,
      windup: {
        uYOffset: 0.035,
        uRx: 0.02,
        uRy: -0.34,
        uRz: 0.11,
        nRx: -0.08,
        nRy: 0.18,
        nRz: -0.12,
        hRx: 0.12,
        hRy: 0.16,
        hRz: 0.18,
        lArmRx: -0.42,
        lArmRz: -0.34,
        rArmRx: 1.82,
        rArmRy: -0.12,
        rArmRz: 0.42,
        lElbRx: 0.62,
        rElbRx: 0.68,
        lWrRx: -0.12,
        rWrRx: -0.24,
        lLegRx: -0.12,
        rLegRx: -0.18,
      },
      impact: {
        uYOffset: -0.055,
        uRx: -0.42,
        uRy: 0.26,
        uRz: -0.12,
        nRx: -0.28,
        nRy: -0.14,
        nRz: -0.04,
        hRx: 0.26,
        hRy: -0.12,
        hRz: -0.04,
        lArmRx: -0.14,
        lArmRz: -0.22,
        rArmRx: 0.44,
        rArmRz: -0.06,
        lElbRx: 0.56,
        rElbRx: 0.26,
        rWrRx: 0.42,
        lLegRx: -0.32,
        rLegRx: -0.24,
      },
      follow: {
        uYOffset: -0.065,
        uRx: -0.44,
        uRy: 0.34,
        uRz: -0.1,
        nRx: -0.24,
        nRy: -0.18,
        hRx: 0.2,
        hRy: -0.16,
        lArmRx: 0.02,
        lArmRz: -0.16,
        rArmRx: 0.14,
        rArmRz: -0.14,
        lElbRx: 0.48,
        rElbRx: 0.38,
        rWrRx: 0.3,
        lLegRx: -0.24,
        rLegRx: -0.2,
      },
    }),
    buildVariation('revenant_wide_horizontal_sweep', ENEMY_TYPES.REVENANT, 'Wide Horizontal Sweep', {
      windupRatio: 0.52,
      followRatio: 0.32,
      strikePower: 2.45,
      windup: {
        uYOffset: -0.015,
        uRx: -0.14,
        uRy: 0.52,
        uRz: 0.1,
        nRx: -0.12,
        nRy: -0.26,
        hRx: 0.12,
        hRy: -0.24,
        hRz: 0.18,
        lArmRx: 1.04,
        lArmRy: -0.58,
        lArmRz: -0.94,
        rArmRx: -0.32,
        rArmRz: 0.26,
        lElbRx: 0.42,
        rElbRx: 0.84,
        lWrRx: 0.18,
        lWrRy: -0.36,
        lLegRx: -0.18,
        rLegRx: -0.12,
      },
      impact: {
        uYOffset: -0.03,
        uRx: -0.32,
        uRy: -0.16,
        uRz: -0.06,
        nRx: -0.22,
        nRy: 0.08,
        hRx: 0.2,
        hRy: 0.08,
        hRz: 0.06,
        lArmRx: 1.36,
        lArmRy: -0.44,
        lArmRz: 0.08,
        rArmRx: -0.42,
        rArmRz: 0.32,
        lElbRx: 0.16,
        lElbRy: -0.22,
        rElbRx: 0.68,
        lWrRx: 0.34,
        lWrRy: -0.32,
        lWrRz: 0.2,
        lLegRx: -0.3,
        rLegRx: -0.34,
      },
      follow: {
        uYOffset: -0.02,
        uRx: -0.26,
        uRy: -0.56,
        uRz: -0.1,
        nRx: -0.18,
        nRy: 0.28,
        hRx: 0.16,
        hRy: 0.26,
        lArmRx: 1.1,
        lArmRy: -0.34,
        lArmRz: 0.76,
        rArmRx: -0.22,
        rArmRz: 0.22,
        lElbRx: 0.26,
        rElbRx: 0.56,
        lWrRx: 0.22,
        lWrRz: 0.26,
        lLegRx: -0.22,
        rLegRx: -0.26,
      },
    }),
    buildVariation('revenant_two_hand_forward_smash', ENEMY_TYPES.REVENANT, 'Two-Hand Forward Smash', {
      windupRatio: 0.54,
      followRatio: 0.3,
      strikePower: 2.5,
      windup: {
        uYOffset: -0.04,
        uRx: 0.14,
        uRz: 0.02,
        nRx: -0.24,
        hRx: 0.18,
        hRz: 0.08,
        lArmRx: -0.56,
        lArmRz: -0.58,
        rArmRx: -0.56,
        rArmRz: 0.58,
        lElbRx: 0.9,
        rElbRx: 0.9,
        lWrRx: -0.24,
        rWrRx: -0.24,
        lLegRx: -0.08,
        rLegRx: -0.08,
      },
      impact: {
        uYOffset: -0.015,
        uRx: -0.38,
        uRz: 0,
        nRx: -0.26,
        hRx: 0.28,
        hRz: 0,
        lArmRx: 1.48,
        lArmRz: 0.16,
        rArmRx: 1.48,
        rArmRz: -0.16,
        lElbRx: 0.22,
        rElbRx: 0.22,
        lWrRx: 0.3,
        lWrRz: 0.16,
        rWrRx: 0.3,
        rWrRz: -0.16,
        lLegRx: -0.36,
        rLegRx: -0.34,
      },
      follow: {
        uYOffset: -0.035,
        uRx: -0.3,
        uRz: 0.02,
        nRx: -0.22,
        hRx: 0.18,
        lArmRx: 1.18,
        lArmRz: 0.26,
        rArmRx: 1.18,
        rArmRz: -0.26,
        lElbRx: 0.42,
        rElbRx: 0.42,
        lWrRx: 0.22,
        rWrRx: 0.22,
        lLegRx: -0.24,
        rLegRx: -0.22,
      },
    }),
  ]),
})

export function getAttackVariationsForEnemyType(rawType) {
  const normType = normalizeEnemyType(rawType)
  return ENEMY_ATTACK_VARIATIONS[normType] || ENEMY_ATTACK_VARIATIONS[ENEMY_TYPES.WRAITH]
}

function interpolatePoseInto(outPose, poseA, poseB, t) {
  for (let i = 0; i < ATTACK_POSE_CHANNEL_KEYS.length; i += 1) {
    const key = ATTACK_POSE_CHANNEL_KEYS[i]
    const a = poseA[key]
    outPose[key] = a + (poseB[key] - a) * t
  }
}

function evaluateAttackVariationPose(outPose, basePose, variation, progress, hitProgress) {
  const p = clampUnit(progress)
  const tImpact = Math.min(0.72, Math.max(0.28, hitProgress))
  const tWindupEnd = Math.max(0.16, tImpact * (variation?.windupRatio ?? 0.54))
  const tFollowEnd = Math.min(0.84, tImpact + (1 - tImpact) * (variation?.followRatio ?? 0.3))
  const poses = variation.poses

  if (p < tWindupEnd) {
    const localT = smoothstep01(p / Math.max(0.001, tWindupEnd))
    interpolatePoseInto(outPose, basePose, poses.windup, localT)
  } else if (p < tImpact) {
    const localT = snapOut01((p - tWindupEnd) / Math.max(0.001, tImpact - tWindupEnd), variation.strikePower || 2.2)
    interpolatePoseInto(outPose, poses.windup, poses.impact, localT)
  } else if (p < tFollowEnd) {
    const localT = snapOut01((p - tImpact) / Math.max(0.001, tFollowEnd - tImpact), 1.65)
    interpolatePoseInto(outPose, poses.impact, poses.follow, localT)
  } else {
    const localT = smoothstep01((p - tFollowEnd) / Math.max(0.001, 1 - tFollowEnd))
    interpolatePoseInto(outPose, poses.follow, poses.recover, localT)
  }
}


/**
 * Checks whether line of sight is clear between two world positions on the maze grid.
 * Samples along the 2D ray in small intervals to detect any blocking wall cells.
 */
export function checkLineOfSight(fromPos, toPos, maze) {
  if (!maze?.grid || !fromPos || !toPos) return false

  const dx = toPos.x - fromPos.x
  const dz = toPos.z - fromPos.z
  const dist = Math.hypot(dx, dz)
  if (dist < 0.25) return true

  const step = 0.35
  const steps = Math.floor(dist / step)
  const ux = dx / dist
  const uz = dz / dist

  for (let i = 1; i < steps; i += 1) {
    const sx = fromPos.x + ux * (i * step)
    const sz = fromPos.z + uz * (i * step)
    const cell = worldToGrid(sx, sz, maze)
    if (!cell || !isCellWalkable(cell.row, cell.col, maze)) {
      return false
    }
  }

  const endCell = worldToGrid(toPos.x, toPos.z, maze)
  if (!endCell || !isCellWalkable(endCell.row, endCell.col, maze)) {
    return false
  }

  return true
}

/**
 * Checks whether a corridor of width `2 * radius` has unobstructed clearance between
 * `fromPos` and `toPos` against maze walls and active environmental prop colliders.
 * Enforces the exact supplied clearance radius with zero secondary shrink factors.
 */
export function checkCorridorLineOfSight(fromPos, toPos, maze, radius = 0.66, options = null) {
  if (!maze?.grid || !fromPos || !toPos) return false
  if (!checkLineOfSight(fromPos, toPos, maze)) return false

  const safeRadius = Number.isFinite(radius) ? Math.max(0, radius) : 0
  if (safeRadius <= 0.05) return true

  const segOpts = options
    ? { ...options, includeEnemyOnly: options.includeEnemyOnly !== false }
    : { includeEnemyOnly: true }
  return isSegmentClearInMaze(fromPos, toPos, maze, safeRadius, segOpts)
}

/**
 * Generates an automatic 3-4 node patrol loop in the maze across different quadrants.
 */
export function generateDefaultPatrolRoute(maze, startCell = null) {
  if (!maze?.grid) return []

  const rows = maze.grid.length
  const cols = maze.grid[0].length
  const midRow = Math.floor(rows / 2)
  const midCol = Math.floor(cols / 2)

  const quadrants = [
    { minR: 1, maxR: midRow, minC: 1, maxC: midCol },
    { minR: 1, maxR: midRow, minC: midCol, maxC: cols - 2 },
    { minR: midRow, maxR: rows - 2, minC: midCol, maxC: cols - 2 },
    { minR: midRow, maxR: rows - 2, minC: 1, maxC: midCol },
  ]

  const waypoints = []
  if (startCell && isCellWalkable(startCell.row, startCell.col, maze)) {
    waypoints.push({ row: startCell.row, col: startCell.col })
  }

  for (let q = 0; q < quadrants.length; q += 1) {
    const quad = quadrants[q]
    let found = null
    for (let r = quad.minR; r <= quad.maxR; r += 1) {
      for (let c = quad.minC; c <= quad.maxC; c += 1) {
        if (maze.grid[r][c] === 0) {
          const sR = maze.start?.row ?? 1
          const sC = maze.start?.col ?? 1
          const distToStart = Math.abs(r - sR) + Math.abs(c - sC)
          if (distToStart > 1) {
            found = { row: r, col: c }
            break
          }
        }
      }
      if (found) break
    }
    if (found) {
      // Only add if not identical to last
      const last = waypoints[waypoints.length - 1]
      if (!last || last.row !== found.row || last.col !== found.col) {
        waypoints.push(found)
      }
    }
  }

  const fallback = startCell && isCellWalkable(startCell.row, startCell.col, maze)
    ? [{ row: startCell.row, col: startCell.col }]
    : [{ row: maze.grid.length - 2, col: maze.grid[0].length - 2 }]

  return waypoints.length >= 2 ? waypoints : fallback
}

/**
 * Reusable, autonomous EnemyAgent for 3D maze gameplay.
 * Supports IDLE, PATROL, INVESTIGATE, CHASE, and SEARCH states with authoritative
 * grid pathfinding, vision/hearing detection, and zero-allocation updates.
 */
export class EnemyAgent {
  constructor(id = 'wraith-1', options = {}) {
    this.id = id
    this.isDisposed = false
    this.type = normalizeEnemyType(options?.type || options?.archetype)
    this._configOverrides =
      options?.config && typeof options.config === 'object'
        ? { ...options.config }
        : null
    const level = Number(options?.level ?? options?.maze?.level ?? 1)
    const enemyConfig =
      options?.enemyConfig ??
      options?.maze?.enemyConfig ??
      options?.config ??
      null
    const archetypeConfig = getEnemyArchetypeConfig(this.type, level, enemyConfig)
    this.config = {
      ...archetypeConfig,
      ...(this._configOverrides || {}),
    }

    this.maze = options?.maze || null
    this.spawnCell = options?.spawnCell ? { ...options.spawnCell } : null
    this.isManual = Boolean(options?.isManual || options?.placementOrigin === 'manual')
    this.placementOrigin = options?.placementOrigin || (this.isManual ? 'manual' : 'automatic')
    this.manualId = options?.manualId || null
    this.placementPreference = options?.placementPreference || 'auto'
    this.state = ENEMY_STATES.PATROL
    this.worldPos = { x: 0, y: 0, z: 0 }
    this.yaw = Number.isFinite(options?.yaw) ? options.yaw : 0

    // Navigation and pathing
    this.patrolRoute = Array.isArray(options?.patrolRoute)
      ? [...options.patrolRoute]
      : []
    this.currentPatrolIndex = 0
    this.currentPathWaypoints = [] // array of { x, z }
    this.currentPathIndex = 0
    this.targetGridCell = null
    this.repathCooldown = 0
    this._repathSlot = Number.isInteger(options?.repathSlot) ? Math.max(0, options.repathSlot) : 0
    this._repathSlotCount = Number.isInteger(options?.repathSlotCount)
      ? Math.max(1, options.repathSlotCount)
      : 1
    this._needsImmediateRepath = false
    this._deferredRepathFrames = 0
    this._chaseStuckCount = 0
    this._stuckTimer = 0
    this._stuckRecoveryTimer = 0
    this._lastWorldPos = { x: this.worldPos.x, z: this.worldPos.z }
    this._stuckAnchorPos = { x: this.worldPos.x, z: this.worldPos.z }
    this._stuckAnchorTimer = 0
    this._avoidanceSide = 0
    this._avoidanceSideTimer = 0
    this._avoidanceBlockedTimer = 0
    this._hadChaseSightLastFrame = false
    this._failedNavAttempts = 0
    this.isMovingThisFrame = false
    this._hasLiveUpdate = false
    this._postAttackThreatTimer = 0
    this._postExitThreatTimer = 0
    this._lastHeardWorldPos = null
    this._lastInvestigatedSoundEvent = null
    this._lastInvestigatedSoundKey = null
    this._initialYaw = this.yaw
    this._initialSpawnPos = { x: this.worldPos.x, y: this.worldPos.y, z: this.worldPos.z }

    // Perception & AI state timers
    this.awareness = 0
    this.idleTimer = 0
    this.searchTimer = 0
    this.loseSightTimer = 0
    this.lastKnownPlayerPos = null
    this.lastKnownPlayerCell = null
    this.investigateTarget = null
    this.stridePhase = 0
    this.hoverPhase = 0

    // Combat & Attack state
    this.attackTimer = 0
    this.attackCooldownTimer = 0
    this.hasDealtDamageInAttack = false

    // Phase 4 collectible effect states (Time Fragment, Watcher's Eye, Echo Pulse)
    this.isTimeSlowed = false
    this.speedMultiplier = 1.0
    this.isWatchersEyeRevealed = false
    this.isStunned = false
    this.stunTimer = 0
    this._preStunState = null
    this._lastStunEventId = null

    // Flare Gun incapacitation state (authoritative, non-stacking)
    this.incapacitationTimer = 0
    this.incapacitationDuration = 0
    this._incapElapsed = 0

    // Runtime visual & accessibility settings + zero-allocation attack transition cache
    this._particlesEnabled =
      typeof options?.particlesEnabled === 'boolean' ? options.particlesEnabled : true
    this._reducedMotion = Boolean(options?.reducedMotion)
    this._spectralTime = 0
    this._alertBoost = 0
    this._attackRandom =
      typeof options?.attackRandom === 'function' ? options.attackRandom : Math.random
    this._activeAttackVariation = null
    this._lastAttackVariation = null
    this._attackPoseScratch = createEmptyAttackPoseScratch()
    this._attackStartPose = {
      ...createEmptyAttackPoseScratch(),
      upperY: 0,
    }
    this._incapStartPose = {
      ...createEmptyAttackPoseScratch(),
      upperY: 0,
      lLegY: 0,
      rLegY: 0,
    }

    // Procedural 3D Mesh
    this.mesh = buildEnemy({
      id: this.id,
      type: this.type,
      maze: this.maze,
      spawnCell: options?.spawnCell,
      position: options?.position,
      yaw: this.yaw,
      sensorLightEnabled: options?.sensorLightEnabled,
      config: options?.modelConfig,
    })

    if (this.mesh) {
      this.worldPos.x = this.mesh.position.x
      this.worldPos.y = this.mesh.position.y
      this.worldPos.z = this.mesh.position.z
    }
    this._initialSpawnPos = { x: this.worldPos.x, y: this.worldPos.y, z: this.worldPos.z }
    this._lastWorldPos = { x: this.worldPos.x, z: this.worldPos.z }
    this._stuckAnchorPos = { x: this.worldPos.x, z: this.worldPos.z }
    if (!this.spawnCell && this.maze) {
      const curCell = this.getGridCell()
      if (curCell) {
        this.spawnCell = { ...curCell }
      }
    }

    this._applyRuntimeVisualSettings()
    this._captureAttackStartPose()

    if (this.maze && this.patrolRoute.length === 0) {
      const curCell = this.getGridCell()
      this.patrolRoute = generateDefaultPatrolRoute(this.maze, curCell)
    }
  }

  _applyRuntimeVisualSettings() {
    const rig = this.mesh?.userData?.rig
    if (!rig) return
    if (rig.particleInner) {
      rig.particleInner.visible = Boolean(this._particlesEnabled)
    }
    if (rig.particleOuter) {
      rig.particleOuter.visible = Boolean(this._particlesEnabled)
    }
    if (rig.particleUniforms?.uMotionScale) {
      rig.particleUniforms.uMotionScale.value = this._reducedMotion ? 0.3 : 1.0
    }
  }

  setParticlesEnabled(enabled) {
    this._particlesEnabled = Boolean(enabled)
    this._applyRuntimeVisualSettings()
  }

  setReducedMotion(enabled) {
    this._reducedMotion = Boolean(enabled)
    this._applyRuntimeVisualSettings()
  }

  getType() {
    return this.type
  }

  getMesh() {
    return this.mesh
  }

  getState() {
    return this.state
  }

  getActiveAttackVariation() {
    return this._activeAttackVariation ? this._activeAttackVariation.id : null
  }

  getLastAttackVariation() {
    return this._lastAttackVariation
  }

  _selectAttackVariation() {
    const variations = getAttackVariationsForEnemyType(this.type)
    const count = variations.length
    if (count === 0) {
      this._activeAttackVariation = null
      return null
    }

    let chosenIndex = 0
    if (count > 1) {
      const rngFn = typeof this._attackRandom === 'function' ? this._attackRandom : Math.random
      const raw = Number(rngFn())
      const u = Number.isFinite(raw) ? Math.min(0.999999999, Math.max(0, raw)) : 0

      let lastIndex = -1
      if (this._lastAttackVariation) {
        for (let i = 0; i < count; i += 1) {
          if (variations[i].id === this._lastAttackVariation) {
            lastIndex = i
            break
          }
        }
      }

      if (lastIndex >= 0) {
        let pick = Math.floor(u * (count - 1))
        if (pick >= lastIndex) {
          pick += 1
        }
        chosenIndex = Math.min(count - 1, Math.max(0, pick))
      } else {
        chosenIndex = Math.min(count - 1, Math.max(0, Math.floor(u * count)))
      }
    }

    const chosen = variations[chosenIndex]
    this._activeAttackVariation = chosen
    this._lastAttackVariation = chosen.id
    return chosen
  }

  getPosition() {
    return { ...this.worldPos }
  }

  getGridCell() {
    if (!this.maze) return null
    return worldToGrid(this.worldPos.x, this.worldPos.z, this.maze)
  }

  setWatchersEyeReveal(revealed, elapsedSec = this._spectralTime) {
    this.isWatchersEyeRevealed = Boolean(revealed)
    if (this.mesh) {
      setEnemyWatchersEyeReveal(this.mesh, this.isWatchersEyeRevealed, elapsedSec)
    }
    return this.isWatchersEyeRevealed
  }

  clearTemporaryEffects() {
    this.isTimeSlowed = false
    this.speedMultiplier = 1.0
    this.isStunned = false
    this.stunTimer = 0
    this._preStunState = null
    this._lastStunEventId = null
    this.setWatchersEyeReveal(false, 0)
    if (this.mesh) {
      updateEnemyVisualState(this.mesh, this.state, {
        stunned: false,
        slowed: false,
      })
    }
  }

  isIncapacitated() {
    return Boolean(
      !this.isDisposed &&
        this.state === ENEMY_STATES.INCAPACITATED &&
        this.incapacitationTimer > 0
    )
  }

  applyStun(durationSec = ECHO_PULSE_STUN_DURATION_SEC, eventId = null) {
    if (this.isDisposed || this.isIncapacitated()) return false
    if (
      eventId !== null &&
      eventId !== undefined &&
      this._lastStunEventId === eventId
    ) {
      return false
    }

    const safeDuration = Math.max(0, Number(durationSec) || 0)
    if (safeDuration <= 0) return false

    if (eventId !== null && eventId !== undefined) {
      this._lastStunEventId = eventId
    }

    if (!this.isStunned) {
      if (this.state === ENEMY_STATES.ATTACK) {
        this.attackTimer = 0
        this.hasDealtDamageInAttack = false
        this._activeAttackVariation = null
        this._preStunState = ENEMY_STATES.CHASE
        this.state = ENEMY_STATES.CHASE
      } else {
        this._preStunState = this.state
      }
    }

    this.isStunned = true
    this.stunTimer = Math.max(this.stunTimer || 0, safeDuration)
    if (this.mesh) {
      updateEnemyVisualState(this.mesh, this.state, {
        stunned: true,
        slowed: this.isTimeSlowed,
      })
    }
    return true
  }

  _captureIncapStartPose() {
    const rig = this.mesh?.userData?.rig
    const p = this._incapStartPose
    if (!rig || !p) return

    const hipY = rig.restPose?.hipHeight ?? 1.0
    p.upperY = rig.upperBodyPivot?.position?.y ?? hipY
    p.lLegY = rig.leftLegPivot?.position?.y ?? hipY
    p.rLegY = rig.rightLegPivot?.position?.y ?? hipY
    p.uRx = rig.upperBodyPivot?.rotation?.x ?? 0
    p.uRy = rig.upperBodyPivot?.rotation?.y ?? 0
    p.uRz = rig.upperBodyPivot?.rotation?.z ?? 0
    p.lowerRobeRx = rig.lowerRobePivot?.rotation?.x ?? 0
    p.lowerRobeRz = rig.lowerRobePivot?.rotation?.z ?? 0
    p.nRx = rig.neckPivot?.rotation?.x ?? 0
    p.nRy = rig.neckPivot?.rotation?.y ?? 0
    p.nRz = rig.neckPivot?.rotation?.z ?? 0
    p.hRx = rig.headPivot?.rotation?.x ?? 0
    p.hRy = rig.headPivot?.rotation?.y ?? 0
    p.hRz = rig.headPivot?.rotation?.z ?? 0
    p.lArmRx = rig.leftArmPivot?.rotation?.x ?? 0
    p.lArmRy = rig.leftArmPivot?.rotation?.y ?? 0
    p.lArmRz = rig.leftArmPivot?.rotation?.z ?? 0
    p.rArmRx = rig.rightArmPivot?.rotation?.x ?? 0
    p.rArmRy = rig.rightArmPivot?.rotation?.y ?? 0
    p.rArmRz = rig.rightArmPivot?.rotation?.z ?? 0
    p.lElbRx = rig.leftElbowPivot?.rotation?.x ?? 0
    p.lElbRy = rig.leftElbowPivot?.rotation?.y ?? 0
    p.lElbRz = rig.leftElbowPivot?.rotation?.z ?? 0
    p.rElbRx = rig.rightElbowPivot?.rotation?.x ?? 0
    p.rElbRy = rig.rightElbowPivot?.rotation?.y ?? 0
    p.rElbRz = rig.rightElbowPivot?.rotation?.z ?? 0
    p.lWrRx = rig.leftWristPivot?.rotation?.x ?? 0
    p.lWrRy = rig.leftWristPivot?.rotation?.y ?? 0
    p.lWrRz = rig.leftWristPivot?.rotation?.z ?? 0
    p.rWrRx = rig.rightWristPivot?.rotation?.x ?? 0
    p.rWrRy = rig.rightWristPivot?.rotation?.y ?? 0
    p.rWrRz = rig.rightWristPivot?.rotation?.z ?? 0
    p.lLegRx = rig.leftLegPivot?.rotation?.x ?? 0
    p.lLegRz = rig.leftLegPivot?.rotation?.z ?? 0
    p.rLegRx = rig.rightLegPivot?.rotation?.x ?? 0
    p.rLegRz = rig.rightLegPivot?.rotation?.z ?? 0
    p.lKneeRx = rig.leftKneePivot?.rotation?.x ?? 0
    p.rKneeRx = rig.rightKneePivot?.rotation?.x ?? 0
  }

  _restoreRigRestHeightAndStance() {
    const rig = this.mesh?.userData?.rig
    if (!rig) return
    const hipY = rig.restPose?.hipHeight ?? 1.0
    if (this.mesh) {
      this.mesh.position.y = 0
    }
    if (rig.upperBodyPivot) {
      if (this.type === ENEMY_TYPES.PHANTOM) {
        rig.upperBodyPivot.rotation.set(-0.14, 0.05, -0.055)
      } else if (this.type === ENEMY_TYPES.REVENANT) {
        rig.upperBodyPivot.rotation.set(-0.11, 0, 0.035)
      } else {
        rig.upperBodyPivot.rotation.set(0, 0, 0)
      }
      if (rig.restPose?.hipHeight !== undefined) {
        rig.upperBodyPivot.position.y = hipY
      }
    }
    if (rig.lowerRobePivot) {
      rig.lowerRobePivot.rotation.set(0, 0, 0)
      rig.lowerRobePivot.scale.set(1, 1, 1)
    }
    if (rig.shroudPivot) {
      rig.shroudPivot.rotation.set(0, 0, 0)
      rig.shroudPivot.scale.set(1, 1, 1)
    }
    if (rig.neckPivot) rig.neckPivot.rotation.set(0, 0, 0)
    if (rig.headPivot) rig.headPivot.rotation.set(0, 0, 0)
    if (rig.leftElbowPivot) rig.leftElbowPivot.rotation.set(0, 0, 0)
    if (rig.rightElbowPivot) rig.rightElbowPivot.rotation.set(0, 0, 0)
    if (rig.leftWristPivot) rig.leftWristPivot.rotation.set(0, 0, 0)
    if (rig.rightWristPivot) rig.rightWristPivot.rotation.set(0, 0, 0)
    if (rig.leftKneePivot) rig.leftKneePivot.rotation.set(0, 0, 0)
    if (rig.rightKneePivot) rig.rightKneePivot.rotation.set(0, 0, 0)
    if (rig.leftArmPivot) rig.leftArmPivot.rotation.set(0, 0, 0)
    if (rig.rightArmPivot) rig.rightArmPivot.rotation.set(0, 0, 0)
    if (rig.leftLegPivot) {
      rig.leftLegPivot.rotation.set(0, 0, 0)
      if (this.type === ENEMY_TYPES.PHANTOM && rig.restPose?.hipHeight !== undefined) {
        rig.leftLegPivot.position.y = hipY
      }
    }
    if (rig.rightLegPivot) {
      rig.rightLegPivot.rotation.set(0, 0, 0)
      if (this.type === ENEMY_TYPES.PHANTOM && rig.restPose?.hipHeight !== undefined) {
        rig.rightLegPivot.position.y = hipY
      }
    }
    this._dampLimbs(10)
  }

  _getIncapacitationTimings(totalDurationSec) {
    const total = Math.max(0.2, Number(totalDurationSec) || BASE_INCAPACITATION_DURATION_SECONDS)
    let baseCollapse = 0.88
    let baseRecover = 1.15
    if (this.type === ENEMY_TYPES.PHANTOM) {
      baseCollapse = 0.92
      baseRecover = 1.22
    } else if (this.type === ENEMY_TYPES.REVENANT) {
      baseCollapse = 1.08
      baseRecover = 1.38
    }
    const collapseDur = Math.min(baseCollapse, total * 0.28)
    const recoverDur = Math.min(baseRecover, total * 0.30)
    const recoverStart = Math.max(collapseDur, total - recoverDur)
    return { total, collapseDur, recoverDur, recoverStart }
  }

  /**
   * Transitions the enemy into the non-lethal Flare Gun INCAPACITATED state.
   * Rejects duplicate hits while already incapacitated so remaining duration is never reset or extended.
   */
  applyIncapacitation(durationSec = BASE_INCAPACITATION_DURATION_SECONDS) {
    if (this.isDisposed) return false
    if (this.state === ENEMY_STATES.INCAPACITATED || this.incapacitationTimer > 0) {
      return false
    }

    const safeDuration = Number(durationSec)
    if (!Number.isFinite(safeDuration) || safeDuration <= 0) {
      return false
    }

    // Cancel any active attack or Echo Pulse stun cleanly
    this.attackTimer = 0
    this.hasDealtDamageInAttack = false
    this._activeAttackVariation = null
    this.isStunned = false
    this.stunTimer = 0
    this._preStunState = null

    // Clear pursuit awareness, targets, and navigation memory
    this.awareness = 0
    this.loseSightTimer = 0
    this.idleTimer = 0
    this.searchTimer = 0
    this.lastKnownPlayerPos = null
    this.lastKnownPlayerCell = null
    this.investigateTarget = null
    this._lastHeardWorldPos = null
    this._lastInvestigatedSoundEvent = null
    this._lastInvestigatedSoundKey = null
    this.currentPathWaypoints = []
    this.currentPathIndex = 0
    this.targetGridCell = null
    this.repathCooldown = 0
    this._needsImmediateRepath = false
    this._deferredRepathFrames = 0
    this._hadChaseSightLastFrame = false
    this._postAttackThreatTimer = 0
    this._postExitThreatTimer = 0
    this._stuckTimer = 0
    this._stuckAnchorTimer = 0
    this._stuckRecoveryTimer = 0
    this.isMovingThisFrame = false

    this._captureIncapStartPose()

    this.state = ENEMY_STATES.INCAPACITATED
    this.incapacitationDuration = safeDuration
    this.incapacitationTimer = safeDuration
    this._incapElapsed = 0

    if (this.mesh) {
      updateEnemyVisualState(this.mesh, this.state, {
        incapacitated: true,
        stunned: false,
        slowed: this.isTimeSlowed,
      })
    }

    return true
  }

  /**
   * Restores an enemy into the INCAPACITATED state with a saved remaining duration.
   * Starts in the collapsed pose without replaying a fresh hit stagger or granting a full timer.
   */
  restoreIncapacitation(remainingSec, totalDurationSec = remainingSec) {
    if (this.isDisposed) return false
    const safeRemaining = Number(remainingSec)
    if (!Number.isFinite(safeRemaining) || safeRemaining <= 0) {
      return false
    }
    const rawTotal = Number(totalDurationSec)
    const safeTotal =
      Number.isFinite(rawTotal) && rawTotal >= safeRemaining
        ? rawTotal
        : safeRemaining

    this.attackTimer = 0
    this.hasDealtDamageInAttack = false
    this._activeAttackVariation = null
    this.isStunned = false
    this.stunTimer = 0
    this._preStunState = null

    this.awareness = 0
    this.loseSightTimer = 0
    this.idleTimer = 0
    this.searchTimer = 0
    this.lastKnownPlayerPos = null
    this.lastKnownPlayerCell = null
    this.investigateTarget = null
    this._lastHeardWorldPos = null
    this._lastInvestigatedSoundEvent = null
    this._lastInvestigatedSoundKey = null
    this.currentPathWaypoints = []
    this.currentPathIndex = 0
    this.targetGridCell = null
    this.repathCooldown = 0
    this._needsImmediateRepath = false
    this._deferredRepathFrames = 0
    this._hadChaseSightLastFrame = false
    this._postAttackThreatTimer = 0
    this._postExitThreatTimer = 0
    this._stuckTimer = 0
    this._stuckAnchorTimer = 0
    this._stuckRecoveryTimer = 0
    this.isMovingThisFrame = false

    this._captureIncapStartPose()

    this.state = ENEMY_STATES.INCAPACITATED
    this.incapacitationDuration = safeTotal
    this.incapacitationTimer = safeRemaining
    const { collapseDur } = this._getIncapacitationTimings(safeTotal)
    this._incapElapsed = Math.max(collapseDur, safeTotal - safeRemaining)

    if (this.mesh) {
      this.mesh.position.y = 0
      updateEnemyVisualState(this.mesh, this.state, {
        incapacitated: true,
        stunned: false,
        slowed: this.isTimeSlowed,
      })
      this._animateIncapacitated()
    }

    return true
  }

  getIncapacitationState() {
    const active =
      !this.isDisposed &&
      this.state === ENEMY_STATES.INCAPACITATED &&
      this.incapacitationTimer > 0
    return {
      id: this.id,
      type: this.type,
      incapacitated: active,
      remainingSec: active ? Math.max(0, this.incapacitationTimer) : 0,
      durationSec: active ? Math.max(this.incapacitationTimer, this.incapacitationDuration || 0) : 0,
    }
  }

  _recoverFromIncapacitation() {
    this.incapacitationTimer = 0
    this.incapacitationDuration = 0
    this._incapElapsed = 0
    this.isStunned = false
    this.stunTimer = 0
    this._preStunState = null
    this.awareness = 0
    this.loseSightTimer = 0
    this.idleTimer = 0
    this.searchTimer = 0
    this.lastKnownPlayerPos = null
    this.lastKnownPlayerCell = null
    this.investigateTarget = null
    this._lastHeardWorldPos = null
    this.currentPathWaypoints = []
    this.currentPathIndex = 0
    this.targetGridCell = null
    this.repathCooldown = 0
    this._needsImmediateRepath = true
    this.isMovingThisFrame = false
    this._lastWorldPos = { x: this.worldPos.x, z: this.worldPos.z }
    this._stuckAnchorPos = { x: this.worldPos.x, z: this.worldPos.z }
    this.state = ENEMY_STATES.PATROL

    this._restoreRigRestHeightAndStance()
    if (this.mesh) {
      updateEnemyVisualState(this.mesh, this.state, {
        incapacitated: false,
        stunned: false,
        slowed: this.isTimeSlowed,
      })
    }
    this._captureAttackStartPose()
  }

  _animateIncapacitated() {
    const rig = this.mesh?.userData?.rig
    if (!rig) return

    if (this.mesh) {
      this.mesh.position.y = 0
    }

    const { total, collapseDur, recoverDur, recoverStart } = this._getIncapacitationTimings(
      this.incapacitationDuration || BASE_INCAPACITATION_DURATION_SECONDS
    )
    const elapsed = clampUnit(this._incapElapsed / total) * total
    const motionScale = this._reducedMotion ? 0.25 : 1.0
    const sp = this._incapStartPose || createEmptyAttackPoseScratch()
    const hipY = rig.restPose?.hipHeight ?? 1.0

    // Slow, grounded breathing/residual shudder while lying motionless on the floor.
    // Never modifies vertical ground contact height so there is zero floating or jitter.
    const holdElapsed = Math.max(0, elapsed - collapseDur)
    const holdBreath = Math.sin(holdElapsed * 1.35) * motionScale
    const holdDrift = Math.sin(holdElapsed * 0.68 + 0.9) * motionScale

    // Per-archetype 3-stage pose profiles:
    //   1) stagger: mid-fall buckling / loss of balance
    //   2) prone:   completed grounded prone pose lying flat on floor (y = 0)
    //   3) brace:   mid-recovery push-up / lift before returning to upright stance
    //   4) rest:    archetype's natural upright stance
    let stagger
    let prone
    let brace
    let rest

    if (this.type === ENEMY_TYPES.PHANTOM) {
      rest = {
        upperY: hipY,
        legY: hipY,
        uRx: -0.14,
        uRy: 0.05,
        uRz: -0.055,
        nRx: 0,
        nRz: 0,
        hRx: 0,
        hRy: 0,
        hRz: 0,
        lArmRx: 0,
        lArmRz: 0,
        rArmRx: 0,
        rArmRz: 0,
        lElbRx: 0,
        rElbRx: 0,
        lWrRx: 0,
        rWrRx: 0,
        lLegRx: 0,
        lLegRz: 0,
        rLegRx: 0,
        rLegRz: 0,
        lKneeRx: 0,
        rKneeRx: 0,
        lowerRobeRx: 0,
        lowerRobeRz: 0,
        lowerRobeScaleX: 1,
        lowerRobeScaleY: 1,
        lowerRobeScaleZ: 1,
        shroudRx: 0,
        shroudScaleX: 1,
        shroudScaleY: 1,
        shroudScaleZ: 1,
      }
      stagger = {
        upperY: hipY * 0.72,
        legY: hipY * 0.72,
        uRx: -0.58,
        uRy: 0.10,
        uRz: -0.12,
        nRx: 0.22,
        nRz: 0.10,
        hRx: 0.24,
        hRy: 0.16,
        hRz: 0.14,
        lArmRx: 0.64,
        lArmRz: -0.44,
        rArmRx: 0.54,
        rArmRz: 0.48,
        lElbRx: -0.62,
        rElbRx: -0.50,
        lWrRx: 0.14,
        rWrRx: 0.14,
        lLegRx: -0.52,
        lLegRz: -0.08,
        rLegRx: -0.46,
        rLegRz: 0.10,
        lKneeRx: -0.96,
        rKneeRx: -0.88,
        lowerRobeRx: 0,
        lowerRobeRz: 0,
        lowerRobeScaleX: 1,
        lowerRobeScaleY: 1,
        lowerRobeScaleZ: 1,
        shroudRx: 0,
        shroudScaleX: 1,
        shroudScaleY: 1,
        shroudScaleZ: 1,
      }
      prone = {
        upperY: 0.245,
        legY: 0.23,
        uRx: -1.48 + holdBreath * 0.012,
        uRy: 0.06,
        uRz: -0.10 + holdDrift * 0.010,
        nRx: 0.22 + holdBreath * 0.012,
        nRz: 0.08,
        hRx: 0.18 + holdBreath * 0.014,
        hRy: 0.46 + holdDrift * 0.025,
        hRz: 0.12,
        lArmRx: 0.12,
        lArmRz: -1.12 + holdDrift * 0.014,
        rArmRx: 0.10,
        rArmRz: 0.96 - holdDrift * 0.014,
        lElbRx: -0.24,
        rElbRx: -0.32,
        lWrRx: 0.10,
        rWrRx: 0.10,
        lLegRx: -1.48,
        lLegRz: -0.11,
        rLegRx: -1.46,
        rLegRz: 0.14,
        lKneeRx: -0.16,
        rKneeRx: -0.22,
        lowerRobeRx: 0,
        lowerRobeRz: 0,
        lowerRobeScaleX: 1,
        lowerRobeScaleY: 1,
        lowerRobeScaleZ: 1,
        shroudRx: 0,
        shroudScaleX: 1,
        shroudScaleY: 1,
        shroudScaleZ: 1,
      }
      brace = {
        upperY: hipY * 0.64,
        legY: hipY * 0.64,
        uRx: -0.74,
        uRy: 0.06,
        uRz: -0.08,
        nRx: 0.18,
        nRz: 0.05,
        hRx: 0.14,
        hRy: 0.14,
        hRz: 0.06,
        lArmRx: 0.56,
        lArmRz: -0.24,
        rArmRx: 0.52,
        rArmRz: 0.24,
        lElbRx: -0.46,
        rElbRx: -0.42,
        lWrRx: 0.20,
        rWrRx: 0.20,
        lLegRx: -0.68,
        lLegRz: -0.06,
        rLegRx: -0.64,
        rLegRz: 0.08,
        lKneeRx: -1.12,
        rKneeRx: -1.04,
        lowerRobeRx: 0,
        lowerRobeRz: 0,
        lowerRobeScaleX: 1,
        lowerRobeScaleY: 1,
        lowerRobeScaleZ: 1,
        shroudRx: 0,
        shroudScaleX: 1,
        shroudScaleY: 1,
        shroudScaleZ: 1,
      }
    } else if (this.type === ENEMY_TYPES.REVENANT) {
      rest = {
        upperY: hipY,
        legY: hipY,
        uRx: -0.11,
        uRy: 0,
        uRz: 0.035,
        nRx: 0,
        nRz: 0,
        hRx: 0,
        hRy: 0,
        hRz: 0,
        lArmRx: 0,
        lArmRz: 0,
        rArmRx: 0,
        rArmRz: 0,
        lElbRx: 0,
        rElbRx: 0,
        lWrRx: 0,
        rWrRx: 0,
        lLegRx: 0,
        lLegRz: 0,
        rLegRx: 0,
        rLegRz: 0,
        lKneeRx: 0,
        rKneeRx: 0,
        lowerRobeRx: 0,
        lowerRobeRz: 0,
        lowerRobeScaleX: 1,
        lowerRobeScaleY: 1,
        lowerRobeScaleZ: 1,
        shroudRx: 0,
        shroudScaleX: 1,
        shroudScaleY: 1,
        shroudScaleZ: 1,
      }
      stagger = {
        upperY: hipY * 0.90,
        legY: hipY,
        uRx: -0.58,
        uRy: -0.08,
        uRz: 0.12,
        nRx: 0.18,
        nRz: -0.08,
        hRx: 0.20,
        hRy: -0.16,
        hRz: -0.10,
        lArmRx: 0.56,
        lArmRz: -0.50,
        rArmRx: 0.46,
        rArmRz: 0.54,
        lElbRx: -0.40,
        rElbRx: -0.36,
        lWrRx: 0.12,
        rWrRx: 0.12,
        lLegRx: -0.42,
        lLegRz: -0.06,
        rLegRx: -0.36,
        rLegRz: 0.08,
        lKneeRx: 0,
        rKneeRx: 0,
        lowerRobeRx: 0,
        lowerRobeRz: 0,
        lowerRobeScaleX: 1,
        lowerRobeScaleY: 1,
        lowerRobeScaleZ: 1,
        shroudRx: -0.22,
        shroudScaleX: 1.06,
        shroudScaleY: 0.94,
        shroudScaleZ: 0.74,
      }
      prone = {
        upperY: 0.255,
        legY: hipY,
        uRx: -1.52 + holdBreath * 0.010,
        uRy: -0.06,
        uRz: 0.10 + holdDrift * 0.008,
        nRx: 0.26 + holdBreath * 0.010,
        nRz: -0.08,
        hRx: 0.18 + holdBreath * 0.010,
        hRy: -0.44 + holdDrift * 0.020,
        hRz: 0.12,
        lArmRx: 0.04,
        lArmRz: -1.08 + holdDrift * 0.010,
        rArmRx: 0.04,
        rArmRz: 1.14 - holdDrift * 0.010,
        lElbRx: -0.12,
        rElbRx: -0.14,
        lWrRx: 0.06,
        rWrRx: 0.06,
        lLegRx: -0.06,
        lLegRz: -0.10,
        rLegRx: -0.04,
        rLegRz: 0.12,
        lKneeRx: 0,
        rKneeRx: 0,
        lowerRobeRx: 0,
        lowerRobeRz: 0,
        lowerRobeScaleX: 1,
        lowerRobeScaleY: 1,
        lowerRobeScaleZ: 1,
        shroudRx: -0.08,
        shroudScaleX: 1.10,
        shroudScaleY: 0.94,
        shroudScaleZ: 0.40,
      }
      brace = {
        upperY: hipY * 0.84,
        legY: hipY,
        uRx: -0.68,
        uRy: -0.04,
        uRz: 0.06,
        nRx: 0.14,
        nRz: -0.04,
        hRx: 0.10,
        hRy: -0.12,
        hRz: 0.04,
        lArmRx: 0.42,
        lArmRz: -0.28,
        rArmRx: 0.38,
        rArmRz: 0.30,
        lElbRx: -0.34,
        rElbRx: -0.32,
        lWrRx: 0.16,
        rWrRx: 0.16,
        lLegRx: -0.46,
        lLegRz: -0.05,
        rLegRx: -0.40,
        rLegRz: 0.06,
        lKneeRx: 0,
        rKneeRx: 0,
        lowerRobeRx: 0,
        lowerRobeRz: 0,
        lowerRobeScaleX: 1,
        lowerRobeScaleY: 1,
        lowerRobeScaleZ: 1,
        shroudRx: -0.24,
        shroudScaleX: 1.06,
        shroudScaleY: 0.96,
        shroudScaleZ: 0.70,
      }
    } else {
      // Wraith: loses hover buoyancy and drops fully flat onto the floor
      rest = {
        upperY: hipY,
        legY: hipY,
        uRx: 0,
        uRy: 0,
        uRz: 0,
        nRx: 0,
        nRz: 0,
        hRx: 0,
        hRy: 0,
        hRz: 0,
        lArmRx: 0,
        lArmRz: 0,
        rArmRx: 0,
        rArmRz: 0,
        lElbRx: 0,
        rElbRx: 0,
        lWrRx: 0,
        rWrRx: 0,
        lLegRx: 0,
        lLegRz: 0,
        rLegRx: 0,
        rLegRz: 0,
        lKneeRx: 0,
        rKneeRx: 0,
        lowerRobeRx: 0,
        lowerRobeRz: 0,
        lowerRobeScaleX: 1,
        lowerRobeScaleY: 1,
        lowerRobeScaleZ: 1,
        shroudRx: 0,
        shroudScaleX: 1,
        shroudScaleY: 1,
        shroudScaleZ: 1,
      }
      stagger = {
        upperY: hipY * 0.86,
        legY: hipY,
        uRx: -0.60,
        uRy: 0.10,
        uRz: 0.12,
        nRx: 0.20,
        nRz: -0.08,
        hRx: 0.22,
        hRy: 0.18,
        hRz: -0.12,
        lArmRx: 0.58,
        lArmRz: -0.54,
        rArmRx: 0.50,
        rArmRz: 0.50,
        lElbRx: -0.46,
        rElbRx: -0.40,
        lWrRx: 0.12,
        rWrRx: 0.12,
        lLegRx: -0.44,
        lLegRz: -0.08,
        rLegRx: -0.40,
        rLegRz: 0.08,
        lKneeRx: 0,
        rKneeRx: 0,
        lowerRobeRx: -0.42,
        lowerRobeRz: -0.06,
        lowerRobeScaleX: 1.04,
        lowerRobeScaleY: 0.94,
        lowerRobeScaleZ: 0.62,
        shroudRx: 0,
        shroudScaleX: 1,
        shroudScaleY: 1,
        shroudScaleZ: 1,
      }
      prone = {
        upperY: 0.145,
        legY: hipY,
        uRx: -1.52 + holdBreath * 0.012,
        uRy: 0.08,
        uRz: 0.10 + holdDrift * 0.010,
        nRx: 0.18 + holdBreath * 0.012,
        nRz: -0.08,
        hRx: 0.14 + holdBreath * 0.012,
        hRy: 0.44 + holdDrift * 0.024,
        hRz: -0.12,
        lArmRx: 0.06,
        lArmRz: -1.08 + holdDrift * 0.012,
        rArmRx: 0.06,
        rArmRz: 1.00 - holdDrift * 0.012,
        lElbRx: -0.18,
        rElbRx: -0.22,
        lWrRx: 0.06,
        rWrRx: 0.06,
        lLegRx: -0.14,
        lLegRz: -0.10,
        rLegRx: -0.12,
        rLegRz: 0.12,
        lKneeRx: 0,
        rKneeRx: 0,
        lowerRobeRx: -0.18,
        lowerRobeRz: -0.05,
        lowerRobeScaleX: 1.08,
        lowerRobeScaleY: 0.92,
        lowerRobeScaleZ: 0.30,
        shroudRx: 0,
        shroudScaleX: 1,
        shroudScaleY: 1,
        shroudScaleZ: 1,
      }
      brace = {
        upperY: hipY * 0.80,
        legY: hipY,
        uRx: -0.70,
        uRy: 0.05,
        uRz: 0.06,
        nRx: 0.12,
        nRz: -0.04,
        hRx: 0.10,
        hRy: 0.12,
        hRz: -0.04,
        lArmRx: 0.46,
        lArmRz: -0.32,
        rArmRx: 0.44,
        rArmRz: 0.32,
        lElbRx: -0.38,
        rElbRx: -0.36,
        lWrRx: 0.14,
        rWrRx: 0.14,
        lLegRx: -0.46,
        lLegRz: -0.04,
        rLegRx: -0.42,
        rLegRz: 0.06,
        lKneeRx: 0,
        rKneeRx: 0,
        lowerRobeRx: -0.44,
        lowerRobeRz: -0.04,
        lowerRobeScaleX: 1.04,
        lowerRobeScaleY: 0.95,
        lowerRobeScaleZ: 0.62,
        shroudRx: 0,
        shroudScaleX: 1,
        shroudScaleY: 1,
        shroudScaleZ: 1,
      }
    }

    // Two-beat weighted fall with damped ground settle, stable prone hold, and two-beat get-up
    const collapseNorm = collapseDur > 0 ? clampUnit(elapsed / collapseDur) : 1
    const recoverNorm =
      elapsed > recoverStart && recoverDur > 0
        ? clampUnit((elapsed - recoverStart) / recoverDur)
        : 0

    // Subtle damped ground impact bounce at the very end of the fall (never sinks below prone floor height)
    const impactSettleLift =
      elapsed < collapseDur && collapseNorm > 0.84
        ? Math.sin(((collapseNorm - 0.84) / 0.16) * Math.PI) * 0.022 * motionScale
        : 0

    const blendTrack = (startVal, staggerVal, proneVal, braceVal, restVal) => {
      if (elapsed < collapseDur) {
        if (collapseNorm <= 0.36) {
          const t = smoothstep01(collapseNorm / 0.36)
          return startVal + (staggerVal - startVal) * t
        }
        // Accelerating gravity drop into floor impact (ease-in-out weighted slam)
        const rawDrop = clampUnit((collapseNorm - 0.36) / 0.50)
        const dropT = rawDrop < 0.7 ? (rawDrop / 0.7) * (rawDrop / 0.7) * 0.78 : 0.78 + smoothstep01((rawDrop - 0.7) / 0.3) * 0.22
        return staggerVal + (proneVal - staggerVal) * dropT
      }
      if (elapsed >= recoverStart) {
        if (recoverNorm <= 0.46) {
          const t = smoothstep01(recoverNorm / 0.46)
          return proneVal + (braceVal - proneVal) * t
        }
        const t = smoothstep01((recoverNorm - 0.46) / 0.54)
        return braceVal + (restVal - braceVal) * t
      }
      return proneVal
    }

    if (rig.upperBodyPivot) {
      rig.upperBodyPivot.position.y =
        blendTrack(sp.upperY ?? hipY, stagger.upperY, prone.upperY, brace.upperY, rest.upperY) +
        impactSettleLift
      rig.upperBodyPivot.rotation.x = blendTrack(sp.uRx ?? rest.uRx, stagger.uRx, prone.uRx, brace.uRx, rest.uRx)
      rig.upperBodyPivot.rotation.y = blendTrack(sp.uRy ?? rest.uRy, stagger.uRy, prone.uRy, brace.uRy, rest.uRy)
      rig.upperBodyPivot.rotation.z = blendTrack(sp.uRz ?? rest.uRz, stagger.uRz, prone.uRz, brace.uRz, rest.uRz)
    }
    if (rig.lowerRobePivot) {
      rig.lowerRobePivot.rotation.x = blendTrack(
        sp.lowerRobeRx ?? 0,
        stagger.lowerRobeRx,
        prone.lowerRobeRx,
        brace.lowerRobeRx,
        rest.lowerRobeRx
      )
      rig.lowerRobePivot.rotation.z = blendTrack(
        sp.lowerRobeRz ?? 0,
        stagger.lowerRobeRz,
        prone.lowerRobeRz,
        brace.lowerRobeRz,
        rest.lowerRobeRz
      )
      rig.lowerRobePivot.scale.set(
        blendTrack(1, stagger.lowerRobeScaleX, prone.lowerRobeScaleX, brace.lowerRobeScaleX, rest.lowerRobeScaleX),
        blendTrack(1, stagger.lowerRobeScaleY, prone.lowerRobeScaleY, brace.lowerRobeScaleY, rest.lowerRobeScaleY),
        blendTrack(1, stagger.lowerRobeScaleZ, prone.lowerRobeScaleZ, brace.lowerRobeScaleZ, rest.lowerRobeScaleZ)
      )
    }
    if (rig.shroudPivot) {
      rig.shroudPivot.rotation.x = blendTrack(0, stagger.shroudRx, prone.shroudRx, brace.shroudRx, rest.shroudRx)
      rig.shroudPivot.scale.set(
        blendTrack(1, stagger.shroudScaleX, prone.shroudScaleX, brace.shroudScaleX, rest.shroudScaleX),
        blendTrack(1, stagger.shroudScaleY, prone.shroudScaleY, brace.shroudScaleY, rest.shroudScaleY),
        blendTrack(1, stagger.shroudScaleZ, prone.shroudScaleZ, brace.shroudScaleZ, rest.shroudScaleZ)
      )
    }
    if (rig.neckPivot) {
      rig.neckPivot.rotation.x = blendTrack(sp.nRx ?? 0, stagger.nRx, prone.nRx, brace.nRx, rest.nRx)
      rig.neckPivot.rotation.y = blendTrack(sp.nRy ?? 0, 0, 0, 0, 0)
      rig.neckPivot.rotation.z = blendTrack(sp.nRz ?? 0, stagger.nRz, prone.nRz, brace.nRz, rest.nRz)
    }
    if (rig.headPivot) {
      rig.headPivot.rotation.x = blendTrack(sp.hRx ?? 0, stagger.hRx, prone.hRx, brace.hRx, rest.hRx)
      rig.headPivot.rotation.y = blendTrack(sp.hRy ?? 0, stagger.hRy, prone.hRy, brace.hRy, rest.hRy)
      rig.headPivot.rotation.z = blendTrack(sp.hRz ?? 0, stagger.hRz, prone.hRz, brace.hRz, rest.hRz)
    }
    if (rig.leftArmPivot) {
      rig.leftArmPivot.rotation.x = blendTrack(sp.lArmRx ?? 0, stagger.lArmRx, prone.lArmRx, brace.lArmRx, rest.lArmRx)
      rig.leftArmPivot.rotation.y = blendTrack(sp.lArmRy ?? 0, 0, 0, 0, 0)
      rig.leftArmPivot.rotation.z = blendTrack(sp.lArmRz ?? 0, stagger.lArmRz, prone.lArmRz, brace.lArmRz, rest.lArmRz)
    }
    if (rig.rightArmPivot) {
      rig.rightArmPivot.rotation.x = blendTrack(sp.rArmRx ?? 0, stagger.rArmRx, prone.rArmRx, brace.rArmRx, rest.rArmRx)
      rig.rightArmPivot.rotation.y = blendTrack(sp.rArmRy ?? 0, 0, 0, 0, 0)
      rig.rightArmPivot.rotation.z = blendTrack(sp.rArmRz ?? 0, stagger.rArmRz, prone.rArmRz, brace.rArmRz, rest.rArmRz)
    }
    if (rig.leftElbowPivot) {
      rig.leftElbowPivot.rotation.x = blendTrack(sp.lElbRx ?? 0, stagger.lElbRx, prone.lElbRx, brace.lElbRx, rest.lElbRx)
      rig.leftElbowPivot.rotation.y = blendTrack(sp.lElbRy ?? 0, 0, 0, 0, 0)
      rig.leftElbowPivot.rotation.z = blendTrack(sp.lElbRz ?? 0, 0, 0, 0, 0)
    }
    if (rig.rightElbowPivot) {
      rig.rightElbowPivot.rotation.x = blendTrack(sp.rElbRx ?? 0, stagger.rElbRx, prone.rElbRx, brace.rElbRx, rest.rElbRx)
      rig.rightElbowPivot.rotation.y = blendTrack(sp.rElbRy ?? 0, 0, 0, 0, 0)
      rig.rightElbowPivot.rotation.z = blendTrack(sp.rElbRz ?? 0, 0, 0, 0, 0)
    }
    if (rig.leftWristPivot) {
      rig.leftWristPivot.rotation.x = blendTrack(sp.lWrRx ?? 0, stagger.lWrRx, prone.lWrRx, brace.lWrRx, rest.lWrRx)
      rig.leftWristPivot.rotation.y = blendTrack(sp.lWrRy ?? 0, 0, 0, 0, 0)
      rig.leftWristPivot.rotation.z = blendTrack(sp.lWrRz ?? 0, 0, 0, 0, 0)
    }
    if (rig.rightWristPivot) {
      rig.rightWristPivot.rotation.x = blendTrack(sp.rWrRx ?? 0, stagger.rWrRx, prone.rWrRx, brace.rWrRx, rest.rWrRx)
      rig.rightWristPivot.rotation.y = blendTrack(sp.rWrRy ?? 0, 0, 0, 0, 0)
      rig.rightWristPivot.rotation.z = blendTrack(sp.rWrRz ?? 0, 0, 0, 0, 0)
    }
    if (rig.leftLegPivot) {
      if (this.type === ENEMY_TYPES.PHANTOM) {
        rig.leftLegPivot.position.y =
          blendTrack(sp.lLegY ?? hipY, stagger.legY, prone.legY, brace.legY, rest.legY) +
          impactSettleLift * 0.5
      }
      rig.leftLegPivot.rotation.x = blendTrack(sp.lLegRx ?? 0, stagger.lLegRx, prone.lLegRx, brace.lLegRx, rest.lLegRx)
      rig.leftLegPivot.rotation.z = blendTrack(sp.lLegRz ?? 0, stagger.lLegRz, prone.lLegRz, brace.lLegRz, rest.lLegRz)
    }
    if (rig.rightLegPivot) {
      if (this.type === ENEMY_TYPES.PHANTOM) {
        rig.rightLegPivot.position.y =
          blendTrack(sp.rLegY ?? hipY, stagger.legY, prone.legY, brace.legY, rest.legY) +
          impactSettleLift * 0.5
      }
      rig.rightLegPivot.rotation.x = blendTrack(sp.rLegRx ?? 0, stagger.rLegRx, prone.rLegRx, brace.rLegRx, rest.rLegRx)
      rig.rightLegPivot.rotation.z = blendTrack(sp.rLegRz ?? 0, stagger.rLegRz, prone.rLegRz, brace.rLegRz, rest.rLegRz)
    }
    if (rig.leftKneePivot) {
      rig.leftKneePivot.rotation.x = Math.min(
        0,
        blendTrack(sp.lKneeRx ?? 0, stagger.lKneeRx, prone.lKneeRx, brace.lKneeRx, rest.lKneeRx)
      )
    }
    if (rig.rightKneePivot) {
      rig.rightKneePivot.rotation.x = Math.min(
        0,
        blendTrack(sp.rKneeRx ?? 0, stagger.rKneeRx, prone.rKneeRx, brace.rKneeRx, rest.rKneeRx)
      )
    }
    if (rig.particleUniforms) {
      rig.particleUniforms.uAlertBoost.value = 0
    }
  }

  resetAttackState() {
    this.attackTimer = 0
    this.attackCooldownTimer = 0
    this.hasDealtDamageInAttack = false
    this._activeAttackVariation = null
    this._lastAttackVariation = null
    this._skipFarVisualArticulation = false
    this._needsImmediateRepath = false
    this._deferredRepathFrames = 0
    this._chaseStuckCount = 0
    this._stuckTimer = 0
    this._stuckRecoveryTimer = 0
    this._failedNavAttempts = 0
    this._lastWorldPos = { x: this.worldPos.x, z: this.worldPos.z }
    this._stuckAnchorPos = { x: this.worldPos.x, z: this.worldPos.z }
    this._stuckAnchorTimer = 0
    this._avoidanceSide = 0
    this._avoidanceSideTimer = 0
    this._avoidanceBlockedTimer = 0
    this._hadChaseSightLastFrame = false
    this.isMovingThisFrame = false
    this._postAttackThreatTimer = 0
    this._postExitThreatTimer = 0
    this._lastHeardWorldPos = null
    this._lastInvestigatedSoundEvent = null
    this._lastInvestigatedSoundKey = null
    this._spectralTime = 0
    this._alertBoost = 0
    this.incapacitationTimer = 0
    this.incapacitationDuration = 0
    this._incapElapsed = 0
    if (
      this.state === ENEMY_STATES.ATTACK ||
      this.state === ENEMY_STATES.INCAPACITATED
    ) {
      this.state = ENEMY_STATES.PATROL
    }
    this.clearTemporaryEffects()
    const rig = this.mesh?.userData?.rig
    if (rig?.particleInner) {
      rig.particleInner.rotation.set(0, 0, 0)
      rig.particleInner.position.set(0, 0, 0)
    }
    if (rig?.particleOuter) {
      rig.particleOuter.rotation.set(0, 0, 0)
      rig.particleOuter.position.set(0, 0, 0)
    }
    if (rig?.particleUniforms) {
      rig.particleUniforms.uTime.value = 0
      rig.particleUniforms.uAlertBoost.value = 0
    }
    this._restoreRigRestHeightAndStance()
    this._applyRuntimeVisualSettings()
    if (this.mesh) {
      updateEnemyVisualState(this.mesh, this.state, {
        incapacitated: false,
        stunned: false,
        slowed: false,
      })
    }
    this._captureAttackStartPose()
  }

  /**
   * Restores the agent to a clean initial gameplay state (spawn position, PATROL state,
   * zeroed awareness/targets/paths/timers/temporary effects, and rest rig pose) without
   * disposing shared geometry or materials.
   */
  resetState() {
    if (this.isDisposed) return
    const targetYaw = Number.isFinite(this._initialYaw) ? this._initialYaw : 0
    if (
      this.maze &&
      this.spawnCell &&
      Number.isInteger(this.spawnCell.row) &&
      Number.isInteger(this.spawnCell.col)
    ) {
      this.setGridPosition(this.spawnCell.row, this.spawnCell.col, { yaw: targetYaw })
    } else if (this._initialSpawnPos) {
      this.setPosition(
        this._initialSpawnPos.x,
        this._initialSpawnPos.y,
        this._initialSpawnPos.z,
        targetYaw
      )
    } else {
      this.yaw = targetYaw
      if (this.mesh) {
        this.mesh.rotation.y = this.yaw
      }
    }

    this.state = ENEMY_STATES.PATROL
    this.awareness = 0
    this.idleTimer = 0
    this.searchTimer = 0
    this.loseSightTimer = 0
    this.lastKnownPlayerPos = null
    this.lastKnownPlayerCell = null
    this.investigateTarget = null
    this.currentPathWaypoints = []
    this.currentPathIndex = 0
    this.currentPatrolIndex = 0
    this.targetGridCell = null
    this.repathCooldown = 0
    this._hasLiveUpdate = false
    this.stridePhase = 0
    this.hoverPhase = 0
    this.resetAttackState()
    this.state = ENEMY_STATES.PATROL
    this._lastWorldPos = { x: this.worldPos.x, z: this.worldPos.z }
    this._stuckAnchorPos = { x: this.worldPos.x, z: this.worldPos.z }
    if (this.mesh) {
      updateEnemyVisualState(this.mesh, this.state, { stunned: false, slowed: false })
    }
  }

  setRepathStagger(slot = 0, slotCount = 1) {
    this._repathSlot = Number.isInteger(slot) ? Math.max(0, slot) : 0
    this._repathSlotCount = Number.isInteger(slotCount) ? Math.max(1, slotCount) : 1
  }

  _getChaseRepathInterval() {
    if (this._repathSlotCount <= 1) {
      return 0.35
    }
    return 0.29 + (this._repathSlot % 8) * 0.0175
  }

  setMaze(maze, options = {}) {
    this.maze = maze || null
    if (options?.config && typeof options.config === 'object') {
      this._configOverrides = { ...options.config }
    }
    const level = Number(options?.level ?? maze?.level ?? 1)
    const enemyConfig = options?.enemyConfig ?? maze?.enemyConfig ?? null
    this.config = {
      ...getEnemyArchetypeConfig(this.type, level, enemyConfig),
      ...(this._configOverrides || {}),
    }
    this.currentPathWaypoints = []
    this.currentPathIndex = 0
    this.targetGridCell = null
    this.repathCooldown = 0
    this._needsImmediateRepath = false
    this._deferredRepathFrames = 0
    this._chaseStuckCount = 0
    this.awareness = 0
    this.idleTimer = 0
    this.searchTimer = 0
    this.loseSightTimer = 0
    this.lastKnownPlayerPos = null
    this.lastKnownPlayerCell = null
    this.investigateTarget = null
    this.resetAttackState()
    this.state = ENEMY_STATES.PATROL

    if (maze) {
      if (options?.spawnCell) {
        this.spawnCell = { ...options.spawnCell }
        this.setGridPosition(options.spawnCell.row, options.spawnCell.col)
      } else {
        const curCell = this.getGridCell()
        if (curCell) {
          this.spawnCell = { ...curCell }
        }
      }
      this._initialSpawnPos = { x: this.worldPos.x, y: this.worldPos.y, z: this.worldPos.z }
      this._initialYaw = this.yaw
      this._lastWorldPos = { x: this.worldPos.x, z: this.worldPos.z }
      this._stuckAnchorPos = { x: this.worldPos.x, z: this.worldPos.z }
      this.patrolRoute = options?.patrolRoute || generateDefaultPatrolRoute(maze, this.getGridCell())
      this.currentPatrolIndex = 0
    }
  }

  setPosition(x, y = 0, z = 0, yaw = undefined) {
    if (this.isDisposed) return
    this.worldPos.x = Number.isFinite(x) ? x : this.worldPos.x
    this.worldPos.y = Number.isFinite(y) ? y : this.worldPos.y
    this.worldPos.z = Number.isFinite(z) ? z : this.worldPos.z

    if (Number.isFinite(yaw)) {
      this.yaw = yaw
    }

    if (this.mesh) {
      this.mesh.position.set(this.worldPos.x, this.worldPos.y, this.worldPos.z)
      this.mesh.rotation.y = this.yaw
    }
  }

  setGridPosition(row, col, options = {}) {
    if (!this.maze) return
    const pos = gridToWorld(row, col, this.maze)
    if (pos) {
      this.setPosition(pos.x, 0, pos.z, options?.yaw)
    }
  }

  setPatrolRoute(route) {
    if (Array.isArray(route) && route.length > 0) {
      this.patrolRoute = [...route]
      this.currentPatrolIndex = 0
      this.currentPathWaypoints = []
      this.currentPathIndex = 0
    }
  }

  _rotateTowardWorldPos(targetX, targetZ, turnRate, delta) {
    const dx = targetX - this.worldPos.x
    const dz = targetZ - this.worldPos.z
    if (Math.hypot(dx, dz) <= 1e-4) return 0
    const targetYaw = Math.atan2(-dx, -dz)
    let diff = targetYaw - this.yaw
    while (diff > Math.PI) diff -= Math.PI * 2
    while (diff < -Math.PI) diff += Math.PI * 2
    const turnAlpha = 1 - Math.exp(-Math.max(0.5, turnRate) * Math.max(0, delta))
    this.yaw += diff * turnAlpha
    if (this.mesh) {
      this.mesh.rotation.y = this.yaw
    }
    return diff
  }

  /**
   * Notifies the agent that the player exited a nearby hiding spot so aware or nearby
   * enemies cleanly retain/reacquire pursuit instead of stalling on stale spot state.
   */
  onPlayerExitedHiding(playerWorldPos, playerGridCell = null, options = {}) {
    if (this.isDisposed || !this.maze || !playerWorldPos || this.isIncapacitated()) return false
    const dx = playerWorldPos.x - this.worldPos.x
    const dz = playerWorldPos.z - this.worldPos.z
    const dist = Math.hypot(dx, dz)
    const maxSenseRange = Math.max(this.config.visionRange || 10.5, this.config.hearingSprintRange || 8.5)
    const wasTracking =
      this.state === ENEMY_STATES.CHASE ||
      this.state === ENEMY_STATES.ATTACK ||
      this.state === ENEMY_STATES.INVESTIGATE ||
      this.state === ENEMY_STATES.SEARCH ||
      this.awareness >= 0.35 ||
      this.loseSightTimer > 0

    if (!wasTracking && !options?.forced && dist > maxSenseRange) {
      return false
    }
    // Even on forced exits (e.g. hiding timeout or mid-entry cancel), Phantom only reacts
    // within its own perception envelope unless it was already actively tracking the player.
    if (
      this.type === ENEMY_TYPES.PHANTOM &&
      !wasTracking &&
      dist > maxSenseRange
    ) {
      return false
    }

    const isWithinVertical =
      this.type !== ENEMY_TYPES.REVENANT || this._isWithinVerticalAwareness(playerWorldPos)
    const hasLOS =
      isWithinVertical &&
      checkLineOfSight(this.worldPos, playerWorldPos, this.maze) &&
      ((this.type !== ENEMY_TYPES.PHANTOM && this.type !== ENEMY_TYPES.REVENANT) ||
        !this.maze?.propColliders ||
        hasUnobstructedPropVisionLineOfSight(
          this.worldPos.x,
          this.worldPos.z,
          playerWorldPos.x,
          playerWorldPos.z,
          this.maze.propColliders,
          options?.spot?.id
            ? { ignoreOwnerId: options.spot.id, includeEnemyOnly: true }
            : { includeEnemyOnly: true }
        ))
    const closeExitRange =
      this.type === ENEMY_TYPES.REVENANT
        ? (this.config.closeProximityRange || 1.5)
        : (this.config.closeProximityRange || 2.0)

    let isVisualSpot = false
    if (hasLOS && dist <= (this.config.visionRange || 10.5)) {
      if (dist <= closeExitRange) {
        isVisualSpot = true
      } else {
        const lookYaw = this._getPerceptionLookYaw()
        const forwardX = -Math.sin(lookYaw)
        const forwardZ = -Math.cos(lookYaw)
        const dot = (forwardX * dx + forwardZ * dz) / Math.max(1e-5, dist)
        isVisualSpot = dot >= Math.cos((this.config.visionFov || Math.PI * 0.65) / 2)
      }
    }

    const phantomHeardExit = Boolean(
      this.type === ENEMY_TYPES.PHANTOM &&
        dist <= (this.config.hearingWalkRange || 9.0)
    )

    if (!wasTracking && !options?.forced && !isVisualSpot && !phantomHeardExit) {
      return false
    }

    const targetCell =
      playerGridCell ||
      worldToGrid(playerWorldPos.x, playerWorldPos.z, this.maze) ||
      this.getGridCell()

    this._stuckTimer = 0
    this._stuckRecoveryTimer = 0
    this._chaseStuckCount = 0
    this._avoidanceSide = 0
    this._avoidanceSideTimer = 0
    this.currentPathWaypoints = []
    this.currentPathIndex = 0

    if (hasLOS && (wasTracking || isVisualSpot || options?.forced)) {
      this._postExitThreatTimer = Math.max(this._postExitThreatTimer, 3.0)
      this.awareness = 1.0
      this.loseSightTimer = Math.max(this.loseSightTimer, this.config.loseSightDuration)
      this.lastKnownPlayerPos = { x: playerWorldPos.x, y: playerWorldPos.y || 0, z: playerWorldPos.z }
      if (targetCell) {
        this.lastKnownPlayerCell = { ...targetCell }
        this.investigateTarget = { ...targetCell }
      }
      if (!this.isStunned && this.stunTimer <= 0 && this.state !== ENEMY_STATES.ATTACK) {
        this.state = ENEMY_STATES.CHASE
        this.repathCooldown = 0
        this._needsImmediateRepath = true
      }
      return true
    }

    if (wasTracking || options?.forced || phantomHeardExit) {
      this._postExitThreatTimer = Math.max(this._postExitThreatTimer, 2.2)
      this._lastHeardWorldPos = { x: playerWorldPos.x, y: 0, z: playerWorldPos.z }
      if (targetCell) {
        this.lastKnownPlayerCell = { ...targetCell }
        this.investigateTarget = { ...targetCell }
      }
      if (
        !this.isStunned &&
        this.stunTimer <= 0 &&
        this.state !== ENEMY_STATES.ATTACK &&
        this.state !== ENEMY_STATES.CHASE
      ) {
        this.state = ENEMY_STATES.INVESTIGATE
        this.repathCooldown = 0
        this._needsImmediateRepath = true
        if (targetCell) {
          this._navigateToCell(targetCell, null, this._lastHeardWorldPos)
        }
      }
      return true
    }

    return false
  }

  _usesCollisionAwareNavigation() {
    return this.type === ENEMY_TYPES.REVENANT || this.type === ENEMY_TYPES.PHANTOM
  }

  _getHeardSoundKey(playerContext, perception) {
    if (!perception?.canHear) return null
    const se = playerContext?.soundEvent
    if (se?.position) {
      const sDist = Math.hypot(se.position.x - this.worldPos.x, se.position.z - this.worldPos.z)
      const baseRange = Number.isFinite(se.range) ? se.range : this.config.hearingWalkRange
      if (sDist <= baseRange * 1.05) {
        if (se.id !== undefined && se.id !== null) {
          return `evt:id:${se.id}`
        }
        if (Number.isFinite(se.timestamp)) {
          return `evt:ts:${se.timestamp}:${Math.round(se.position.x * 4)},${Math.round(se.position.z * 4)}`
        }
        return `evt:pos:${Math.round(se.position.x * 4)},${Math.round(se.position.z * 4)}:${Math.round(baseRange * 2)}`
      }
    }
    const cell = perception.heardCell
    if (cell) {
      const isSprint = Boolean(playerContext?.playerMotion?.isSprinting)
      return `motion:${isSprint ? 'sprint' : 'walk'}:${cell.row},${cell.col}`
    }
    return null
  }

  _isFreshHeardSound(playerContext, perception) {
    if (!perception?.canHear || !perception?.heardCell) return false
    const se = playerContext?.soundEvent
    const key = this._getHeardSoundKey(playerContext, perception)
    if (!key) return false
    if (se && se === this._lastInvestigatedSoundEvent && key === this._lastInvestigatedSoundKey) {
      return false
    }
    if (key.startsWith('evt:') && key === this._lastInvestigatedSoundKey) {
      return false
    }
    if (key.startsWith('motion:')) {
      // Live player movement is fresh if it is in a different cell or noticeably moved from our search point
      const pPos = playerContext?.playerWorldPos
      const curCell = this.getGridCell()
      const sameAsSelfCell =
        curCell &&
        curCell.row === perception.heardCell.row &&
        curCell.col === perception.heardCell.col
      if (sameAsSelfCell && pPos && Math.hypot(pPos.x - this.worldPos.x, pPos.z - this.worldPos.z) < 0.75) {
        return false
      }
      return true
    }
    return true
  }

  _recordInvestigatedSound(playerContext, perception) {
    const key = this._getHeardSoundKey(playerContext, perception)
    this._lastInvestigatedSoundKey = key
    this._lastInvestigatedSoundEvent = playerContext?.soundEvent || null
  }

  _isWithinVerticalAwareness(targetWorldPos, threshold = VERTICAL_AWARENESS_THRESHOLD) {
    if (!targetWorldPos) return true
    const targetY = Number.isFinite(targetWorldPos.y) ? targetWorldPos.y : 0
    const selfY = Number.isFinite(this.worldPos?.y) ? this.worldPos.y : 0
    return Math.abs(targetY - selfY) < threshold
  }

  _hasClearRevenantVisionLOS(targetWorldPos, ignoreOwnerId = null) {
    if (!this.maze || !targetWorldPos) return false
    if (!checkLineOfSight(this.worldPos, targetWorldPos, this.maze)) return false
    if (!this.maze.propColliders) return true
    return hasUnobstructedPropVisionLineOfSight(
      this.worldPos.x,
      this.worldPos.z,
      targetWorldPos.x,
      targetWorldPos.z,
      this.maze.propColliders,
      ignoreOwnerId
        ? { ignoreOwnerId, includeEnemyOnly: true }
        : { includeEnemyOnly: true }
    )
  }

  _canRevenantCloseSense(playerContext, dist = null, isHidden = false) {
    if (this.type !== ENEMY_TYPES.REVENANT || isHidden) return false
    const targetPos = playerContext?.playerWorldPos
    if (!targetPos) return false
    const maxRange = Number.isFinite(this.config?.closeProximityRange)
      ? Math.max(0, this.config.closeProximityRange)
      : 1.5
    const measuredDist = Number.isFinite(dist)
      ? dist
      : Math.hypot(targetPos.x - this.worldPos.x, targetPos.z - this.worldPos.z)
    if (measuredDist > maxRange) return false
    const ey = Number.isFinite(this.worldPos?.y) ? this.worldPos.y : 0
    const py = Number.isFinite(targetPos.y) ? targetPos.y : 0
    if (Math.abs(py - ey) >= VERTICAL_AWARENESS_THRESHOLD) return false
    const hidingSpot = playerContext?.hidingSpot
    if (
      Boolean(hidingSpot?.active) &&
      Number.isFinite(hidingSpot?.verticalElevation) &&
      Math.abs(hidingSpot.verticalElevation - ey) >= VERTICAL_AWARENESS_THRESHOLD
    ) {
      return false
    }
    const ignoreOwnerId =
      hidingSpot?.active && hidingSpot?.compromised && hidingSpot?.spotId
        ? hidingSpot.spotId
        : null
    return this._hasClearRevenantVisionLOS(targetPos, ignoreOwnerId)
  }

  _getNavigationClearanceRadius() {
    const physicalRadius = Number.isFinite(this.config?.radius)
      ? Math.max(0.05, this.config.radius)
      : 0.64
    return getNavigationClearanceRadius(physicalRadius, NAV_CLEARANCE_MARGIN)
  }

  _resolveSafeTargetWorldPos(targetWorldPos, targetCell) {
    if (!this.maze) return null
    const clearanceRadius = this._getNavigationClearanceRadius()
    const physRadius = this.config?.radius || 0.64
    const fallbackCenter = targetCell ? gridToWorld(targetCell.row, targetCell.col, this.maze) : null
    if (
      !targetWorldPos ||
      !Number.isFinite(targetWorldPos.x) ||
      !Number.isFinite(targetWorldPos.z)
    ) {
      if (
        fallbackCenter &&
        !this._isPointClearForRevenant(fallbackCenter.x, fallbackCenter.z, clearanceRadius)
      ) {
        return (
          this._findClearDetourWaypoint(fallbackCenter, 1, 0, 0, clearanceRadius) || fallbackCenter
        )
      }
      return fallbackCenter
    }
    const rawCell = worldToGrid(targetWorldPos.x, targetWorldPos.z, this.maze)
    if (!rawCell || !isCellWalkable(rawCell.row, rawCell.col, this.maze)) {
      return fallbackCenter
    }
    if (this._isPointClearForRevenant(targetWorldPos.x, targetWorldPos.z, clearanceRadius)) {
      return { x: targetWorldPos.x, z: targetWorldPos.z }
    }
    const col = resolveGridCollision(targetWorldPos.x, targetWorldPos.z, this.maze, {
      radius: clearanceRadius,
      propColliders: this.maze.propColliders || null,
      passes: 3,
      includeEnemyOnly: true,
    })
    if (
      Number.isFinite(col?.x) &&
      Number.isFinite(col?.z) &&
      this._isPointClearForRevenant(col.x, col.z, physRadius)
    ) {
      return { x: col.x, z: col.z }
    }
    const detour = this._findClearDetourWaypoint(
      Number.isFinite(col?.x) && Number.isFinite(col?.z) ? col : targetWorldPos,
      1,
      0,
      this._avoidanceSide,
      clearanceRadius
    )
    if (detour) {
      return detour
    }
    if (Number.isFinite(col?.x) && Number.isFinite(col?.z)) {
      return { x: col.x, z: col.z }
    }
    return fallbackCenter
  }

  _isPointClearForRevenant(px, pz, radius = this._getNavigationClearanceRadius()) {
    if (!this.maze || !Number.isFinite(px) || !Number.isFinite(pz)) return false
    const safeRadius = Number.isFinite(radius)
      ? Math.max(0.05, radius)
      : this._getNavigationClearanceRadius()
    return isPointClearInMaze(px, pz, this.maze, safeRadius, { includeEnemyOnly: true })
  }

  _findClearDetourWaypoint(
    basePos,
    dirX,
    dirZ,
    preferSide = 0,
    radius = this._getNavigationClearanceRadius()
  ) {
    if (!basePos || !this.maze) return null
    const len = Math.hypot(dirX, dirZ)
    const ux = len > 1e-4 ? dirX / len : 1
    const uz = len > 1e-4 ? dirZ / len : 0
    const nx = -uz
    const nz = ux
    const signs = preferSide < 0 ? [-1, 1] : [1, -1]
    const offsets = [0.45, 0.72, 1.0, 1.28, 1.56]
    for (let o = 0; o < offsets.length; o += 1) {
      const off = offsets[o]
      for (let s = 0; s < signs.length; s += 1) {
        const cx = basePos.x + nx * off * signs[s]
        const cz = basePos.z + nz * off * signs[s]
        if (this._isPointClearForRevenant(cx, cz, radius)) {
          return { x: cx, z: cz }
        }
      }
    }
    // Also probe forward/backward diagonal shifts around central corridor props
    const diagOffsets = [
      [0.65, 0.65],
      [-0.65, 0.65],
      [0.65, -0.65],
      [-0.65, -0.65],
      [0.95, 0.95],
      [-0.95, 0.95],
      [0.95, -0.95],
      [-0.95, -0.95],
      [1.28, 1.28],
      [-1.28, 1.28],
      [1.28, -1.28],
      [-1.28, -1.28],
    ]
    for (let i = 0; i < diagOffsets.length; i += 1) {
      const cx = basePos.x + diagOffsets[i][0]
      const cz = basePos.z + diagOffsets[i][1]
      if (this._isPointClearForRevenant(cx, cz, radius)) {
        return { x: cx, z: cz }
      }
    }
    return null
  }

  _findBestMeleeApproachPos(
    playerWorldPos,
    radius = this._getNavigationClearanceRadius(),
    ignoreOwnerId = null
  ) {
    if (!playerWorldPos || !this.maze) return null
    const propColliders = this.maze.propColliders || null
    const navClearance = this._getNavigationClearanceRadius()
    const physClearance = this.config?.radius || Math.max(0.05, radius)
    const reachRange =
      this.type === ENEMY_TYPES.REVENANT && ignoreOwnerId
        ? (this.config.attackRange || 2.05) + 0.65
        : this.config.attackRange || 2.05
    const maxReach = Math.max(1.2, reachRange * 0.84)
    const strikePropClear = (px, pz) =>
      !propColliders ||
      hasUnobstructedPropLineOfSight(
        px,
        pz,
        playerWorldPos.x,
        playerWorldPos.z,
        propColliders,
        ignoreOwnerId
          ? { ignoreOwnerId, includeEnemyOnly: true }
          : { includeEnemyOnly: true }
      )

    const directCol = resolveGridCollision(playerWorldPos.x, playerWorldPos.z, this.maze, {
      radius: navClearance,
      propColliders,
      includeEnemyOnly: true,
    })
    if (
      Number.isFinite(directCol?.x) &&
      Number.isFinite(directCol?.z) &&
      Math.hypot(directCol.x - playerWorldPos.x, directCol.z - playerWorldPos.z) <= maxReach &&
      this._isPointClearForRevenant(directCol.x, directCol.z, physClearance) &&
      checkLineOfSight(directCol, playerWorldPos, this.maze) &&
      strikePropClear(directCol.x, directCol.z) &&
      checkCorridorLineOfSight(this.worldPos, directCol, this.maze, navClearance)
    ) {
      return { x: directCol.x, z: directCol.z }
    }

    // Sample clear ring around the player (e.g. when player stands right beside a hiding spot, wall, or crate)
    const ringRadii = [0.95, 1.32, 1.65, maxReach]
    const angleCount = 16
    let bestCand = null
    let bestScore = Infinity

    for (let pass = 0; pass < 2; pass += 1) {
      const testRadius = pass === 0 ? navClearance : physClearance
      for (let rIdx = 0; rIdx < ringRadii.length; rIdx += 1) {
        const r = ringRadii[rIdx]
        for (let aIdx = 0; aIdx < angleCount; aIdx += 1) {
          const ang = (aIdx / angleCount) * Math.PI * 2
          const cx = playerWorldPos.x + Math.cos(ang) * r
          const cz = playerWorldPos.z + Math.sin(ang) * r
          if (!this._isPointClearForRevenant(cx, cz, testRadius)) continue
          const cand = { x: cx, z: cz }
          if (!checkLineOfSight(cand, playerWorldPos, this.maze)) continue
          if (!strikePropClear(cx, cz)) continue
          const distFromSelf = Math.hypot(cx - this.worldPos.x, cz - this.worldPos.z)
          const directClear = checkCorridorLineOfSight(
            this.worldPos,
            cand,
            this.maze,
            testRadius
          )
          const score = distFromSelf + (directClear ? 0 : 1.8) + r * 0.25
          if (score < bestScore) {
            bestScore = score
            bestCand = cand
          }
        }
      }
      if (bestCand) break
    }

    if (bestCand) return bestCand
    if (
      Number.isFinite(directCol?.x) &&
      Number.isFinite(directCol?.z) &&
      this._isPointClearForRevenant(directCol.x, directCol.z, physClearance)
    ) {
      return { x: directCol.x, z: directCol.z }
    }
    return null
  }

  _buildPropDetourSegment(
    fromPos,
    toPos,
    clearanceRadius = this._getNavigationClearanceRadius(),
    corridorCells = null
  ) {
    if (!fromPos || !toPos || !this.maze) return null
    const safeClearance = Math.max(this._getNavigationClearanceRadius(), clearanceRadius || 0)
    const physClearance = this.config?.radius || 0.64

    // Primary prop-aware multi-obstacle route planner via 9x9 sub-cell A*
    const subRes = findCollisionAwarePath(this.maze, fromPos, toPos, {
      clearanceRadius: safeClearance,
      physicalRadius: physClearance,
      corridorCells,
      preferredLaneBias: this._avoidanceSide !== 0 ? this._avoidanceSide * 0.68 : 0,
      includeEnemyOnly: true,
    })
    if (subRes.found && subRes.waypoints.length > 0) {
      const lastWp = subRes.waypoints[subRes.waypoints.length - 1]
      const endDist = Math.hypot(lastWp.x - toPos.x, lastWp.z - toPos.z)
      if (endDist <= 0.12) {
        return subRes.waypoints
      }
      if (
        checkCorridorLineOfSight(lastWp, toPos, this.maze, safeClearance) ||
        checkCorridorLineOfSight(lastWp, toPos, this.maze, physClearance) ||
        (endDist <= 0.95 && this._isPointClearForRevenant(toPos.x, toPos.z, physClearance))
      ) {
        return [...subRes.waypoints, { x: toPos.x, z: toPos.z }]
      }
    }

    const dx = toPos.x - fromPos.x
    const dz = toPos.z - fromPos.z
    const dist = Math.hypot(dx, dz)
    if (dist < 0.25) return null
    const ux = dx / dist
    const uz = dz / dist
    const nx = -uz
    const nz = ux

    let startAnchor = fromPos
    let prefixAnchor = null
    if (!this._isPointClearForRevenant(fromPos.x, fromPos.z, safeClearance)) {
      const escapeOffsets = [
        [nx * 0.65, nz * 0.65],
        [-nx * 0.65, -nz * 0.65],
        [-ux * 0.55 + nx * 0.55, -uz * 0.55 + nz * 0.55],
        [-ux * 0.55 - nx * 0.55, -uz * 0.55 - nz * 0.55],
        [-ux * 0.75, -uz * 0.75],
        [nx * 1.05, nz * 1.05],
        [-nx * 1.05, -nz * 1.05],
      ]
      for (let ei = 0; ei < escapeOffsets.length; ei += 1) {
        const ex = fromPos.x + escapeOffsets[ei][0]
        const ez = fromPos.z + escapeOffsets[ei][1]
        if (this._isPointClearForRevenant(ex, ez, safeClearance)) {
          startAnchor = { x: ex, z: ez }
          prefixAnchor = startAnchor
          break
        }
      }
    }

    const adx = toPos.x - startAnchor.x
    const adz = toPos.z - startAnchor.z
    const adist = Math.hypot(adx, adz)
    if (adist < 0.2) {
      return prefixAnchor ? [prefixAnchor, toPos] : [toPos]
    }
    const aux = adx / adist
    const auz = adz / adist
    const anx = -auz
    const anz = aux
    const midX = (startAnchor.x + toPos.x) * 0.5
    const midZ = (startAnchor.z + toPos.z) * 0.5

    if (prefixAnchor && checkCorridorLineOfSight(startAnchor, toPos, this.maze, safeClearance)) {
      return [prefixAnchor, toPos]
    }

    const preferSign = this._avoidanceSide !== 0 ? this._avoidanceSide : 1
    const rawLat = [0.68, 1.02, 1.32]
    const lateralSteps = []
    for (let i = 0; i < rawLat.length; i += 1) {
      lateralSteps.push(rawLat[i] * preferSign)
      lateralSteps.push(-rawLat[i] * preferSign)
    }
    const alongFracs = [0.5, 0.35, 0.65]
    for (let li = 0; li < lateralSteps.length; li += 1) {
      const lat = lateralSteps[li]
      for (let fi = 0; fi < alongFracs.length; fi += 1) {
        const f = alongFracs[fi]
        const px = startAnchor.x + adx * f + anx * lat
        const pz = startAnchor.z + adz * f + anz * lat
        if (!this._isPointClearForRevenant(px, pz, safeClearance)) continue
        const pt = { x: px, z: pz }
        if (
          checkCorridorLineOfSight(startAnchor, pt, this.maze, safeClearance) &&
          checkCorridorLineOfSight(pt, toPos, this.maze, safeClearance)
        ) {
          return prefixAnchor ? [prefixAnchor, pt, toPos] : [pt, toPos]
        }
      }
    }

    const rawBox = [0.85, 1.18, 1.32]
    const boxLateral = []
    for (let i = 0; i < rawBox.length; i += 1) {
      boxLateral.push(rawBox[i] * preferSign)
      boxLateral.push(-rawBox[i] * preferSign)
    }
    for (let li = 0; li < boxLateral.length; li += 1) {
      const lat = boxLateral[li]
      const p1 = { x: startAnchor.x + anx * lat, z: startAnchor.z + anz * lat }
      const p2 = { x: toPos.x + anx * lat, z: toPos.z + anz * lat }
      if (
        this._isPointClearForRevenant(p1.x, p1.z, safeClearance) &&
        this._isPointClearForRevenant(p2.x, p2.z, safeClearance) &&
        checkCorridorLineOfSight(startAnchor, p1, this.maze, safeClearance) &&
        checkCorridorLineOfSight(p1, p2, this.maze, safeClearance) &&
        checkCorridorLineOfSight(p2, toPos, this.maze, safeClearance)
      ) {
        return prefixAnchor ? [prefixAnchor, p1, p2, toPos] : [p1, p2, toPos]
      }
      const m1 = { x: midX - aux * 0.75 + anx * lat, z: midZ - auz * 0.75 + anz * lat }
      const m2 = { x: midX + aux * 0.75 + anx * lat, z: midZ + auz * 0.75 + anz * lat }
      if (
        this._isPointClearForRevenant(m1.x, m1.z, safeClearance) &&
        this._isPointClearForRevenant(m2.x, m2.z, safeClearance) &&
        checkCorridorLineOfSight(startAnchor, m1, this.maze, safeClearance) &&
        checkCorridorLineOfSight(m1, m2, this.maze, safeClearance) &&
        checkCorridorLineOfSight(m2, toPos, this.maze, safeClearance)
      ) {
        return prefixAnchor ? [prefixAnchor, m1, m2, toPos] : [m1, m2, toPos]
      }
    }
    return null
  }

  /**
   * Coordinates staggered repath scheduling when running under EnemyManager,
   * while allowing urgent/immediate repaths and starvation-capped fallbacks.
   */
  _tryNavigateToCell(targetCell, options = {}) {
    if (!this.maze || !targetCell) return false
    const currentCell = this.getGridCell()
    if (!currentCell) return false

    const resolvedWorldTarget =
      options?.targetWorldPos ||
      (this.state === ENEMY_STATES.CHASE
        ? this.lastKnownPlayerPos
        : this.state === ENEMY_STATES.INVESTIGATE
          ? (this._lastHeardWorldPos || this.lastKnownPlayerPos)
          : null)

    if (currentCell.row === targetCell.row && currentCell.col === targetCell.col) {
      this._deferredRepathFrames = 0
      if (
        this._usesCollisionAwareNavigation() &&
        resolvedWorldTarget &&
        Number.isFinite(resolvedWorldTarget.x) &&
        Number.isFinite(resolvedWorldTarget.z)
      ) {
        const safeWp = this._resolveSafeTargetWorldPos(resolvedWorldTarget, targetCell)
        if (safeWp) {
          const clearanceRadius = this._getNavigationClearanceRadius()
          if (
            this.maze.propColliders &&
            !checkCorridorLineOfSight(this.worldPos, safeWp, this.maze, clearanceRadius)
          ) {
            const detour = this._buildPropDetourSegment(
              this.worldPos,
              safeWp,
              clearanceRadius,
              [currentCell]
            )
            this.currentPathWaypoints =
              detour && detour.length > 0 ? detour : [{ x: safeWp.x, z: safeWp.z }]
          } else {
            this.currentPathWaypoints = [{ x: safeWp.x, z: safeWp.z }]
          }
        } else {
          this.currentPathWaypoints = []
        }
      } else {
        this.currentPathWaypoints = []
      }
      this.currentPathIndex = 0
      this.targetGridCell = targetCell
      return true
    }

    const budget = options?.runtimeOptions?.repathBudget || null
    const urgent = Boolean(options?.urgent)

    if (!urgent && budget) {
      const maxDeferFrames = Math.max(2, Math.min(8, this._repathSlotCount))
      if (budget.remaining > 0) {
        budget.remaining -= 1
        this._deferredRepathFrames = 0
      } else if (this._deferredRepathFrames >= maxDeferFrames) {
        this._deferredRepathFrames = 0
      } else {
        this._deferredRepathFrames += 1
        return false
      }
    } else {
      this._deferredRepathFrames = 0
      if (budget && budget.remaining > 0) {
        budget.remaining -= 1
      }
    }

    return this._navigateToCell(targetCell, currentCell, resolvedWorldTarget)
  }

  /**
   * Selects a collision-clear lateral waypoint candidate for a corridor cell.
   * Evaluates the preferred lateral lane first; if blocked by a wall-side prop,
   * evaluates the opposite lateral lane before falling back to center or a local detour.
   */
  _selectClearLaneWaypoint(baseWp, perpX, perpZ, preferredBias, clearanceRadius, dirX, dirZ) {
    if (!baseWp) return null
    const absBias = Math.abs(preferredBias)
    if (absBias > 0.08) {
      const sign = preferredBias >= 0 ? 1 : -1
      const primaryMagnitudes = [absBias, 0.44]
      // 1) Try preferred lateral lane
      for (let i = 0; i < primaryMagnitudes.length; i += 1) {
        const mag = primaryMagnitudes[i]
        if (i > 0 && mag >= absBias) continue
        const cx = baseWp.x + perpX * (mag * sign)
        const cz = baseWp.z + perpZ * (mag * sign)
        if (this._isPointClearForRevenant(cx, cz, clearanceRadius)) {
          return { x: cx, z: cz, laneSide: sign }
        }
      }
      // 2) Try opposite lateral lane when preferred lane is obstructed by a prop
      const oppositeMagnitudes = [absBias, 0.56, 0.4]
      for (let i = 0; i < oppositeMagnitudes.length; i += 1) {
        const mag = oppositeMagnitudes[i]
        const cx = baseWp.x + perpX * (mag * -sign)
        const cz = baseWp.z + perpZ * (mag * -sign)
        if (this._isPointClearForRevenant(cx, cz, clearanceRadius)) {
          return { x: cx, z: cz, laneSide: -sign }
        }
      }
    }
    // 3) Both lateral lanes blocked or zero bias: test cell center
    if (this._isPointClearForRevenant(baseWp.x, baseWp.z, clearanceRadius)) {
      return { x: baseWp.x, z: baseWp.z, laneSide: 0 }
    }
    // 4) Center also blocked: probe local clear detour around obstacle
    const detour = this._findClearDetourWaypoint(
      baseWp,
      dirX,
      dirZ,
      preferredBias,
      clearanceRadius
    )
    if (detour) {
      return { x: detour.x, z: detour.z, laneSide: 0 }
    }
    return null
  }

  /**
   * Plans a path from current grid cell to destination grid cell using BFS + prop-aware
   * sub-cell A* routing, off-center corridor lane selection (with opposite-lane fallback),
   * corner-arc shaping, and authoritative clearance-verified string pulling.
   */
  _navigateToCell(targetCell, precomputedCurrentCell = null, targetWorldPos = null) {
    if (!this.maze || !targetCell) return false
    const currentCell = precomputedCurrentCell || this.getGridCell()
    if (!currentCell) return false

    const resolvedWorldTarget =
      targetWorldPos ||
      (this.state === ENEMY_STATES.CHASE
        ? this.lastKnownPlayerPos
        : this.state === ENEMY_STATES.INVESTIGATE
          ? (this._lastHeardWorldPos || this.lastKnownPlayerPos)
          : null)

    if (currentCell.row === targetCell.row && currentCell.col === targetCell.col) {
      if (
        this._usesCollisionAwareNavigation() &&
        resolvedWorldTarget &&
        Number.isFinite(resolvedWorldTarget.x) &&
        Number.isFinite(resolvedWorldTarget.z)
      ) {
        const safeWp = this._resolveSafeTargetWorldPos(resolvedWorldTarget, targetCell)
        if (safeWp) {
          const clearanceRadius = this._getNavigationClearanceRadius()
          if (
            this.maze.propColliders &&
            !checkCorridorLineOfSight(this.worldPos, safeWp, this.maze, clearanceRadius)
          ) {
            const detour = this._buildPropDetourSegment(
              this.worldPos,
              safeWp,
              clearanceRadius,
              [currentCell]
            )
            this.currentPathWaypoints =
              detour && detour.length > 0 ? detour : [{ x: safeWp.x, z: safeWp.z }]
          } else {
            this.currentPathWaypoints = [{ x: safeWp.x, z: safeWp.z }]
          }
        } else {
          this.currentPathWaypoints = []
        }
      } else {
        this.currentPathWaypoints = []
      }
      this.currentPathIndex = 0
      this.targetGridCell = targetCell
      return true
    }

    let pathResult = findShortestPath(this.maze.grid, currentCell, targetCell)
    let fallbackTargetCell = targetCell
    if (!pathResult.found || pathResult.path.length <= 1) {
      const neighbors = [
        { row: targetCell.row - 1, col: targetCell.col },
        { row: targetCell.row + 1, col: targetCell.col },
        { row: targetCell.row, col: targetCell.col - 1 },
        { row: targetCell.row, col: targetCell.col + 1 },
      ]
      let foundFallback = false
      for (const n of neighbors) {
        if (isCellWalkable(n.row, n.col, this.maze)) {
          const subRes = findShortestPath(this.maze.grid, currentCell, n)
          if (subRes.found && subRes.path.length > 1) {
            pathResult = subRes
            fallbackTargetCell = n
            foundFallback = true
            break
          }
        }
      }
      if (!foundFallback || !pathResult.found || pathResult.path.length <= 1) {
        this._failedNavAttempts += 1
        return false
      }
    }
    this._failedNavAttempts = 0

    // Convert cell path (skipping current starting cell) to world coordinates
    const rawWaypoints = []
    for (let i = 1; i < pathResult.path.length; i += 1) {
      const cell = pathResult.path[i]
      const isLast = i === pathResult.path.length - 1
      let wp = gridToWorld(cell.row, cell.col, this.maze)
      if (
        this._usesCollisionAwareNavigation() &&
        isLast &&
        resolvedWorldTarget &&
        fallbackTargetCell === targetCell
      ) {
        const safeEnd = this._resolveSafeTargetWorldPos(resolvedWorldTarget, targetCell)
        if (safeEnd) {
          wp = safeEnd
        }
      }
      if (wp) {
        rawWaypoints.push(wp)
      }
    }

    // Full-ground walkable navigation for collision-aware ground hunters (Revenant & Phantom):
    // 1) Compute lateral lane preference FIRST (never short-circuit to raw cell center before lane shaping)
    // 2) Shape off-center corridor lanes (with opposite-lane fallback when preferred lane is blocked)
    // 3) Shape 90-degree corners with clearance-safe inward diagonal arcs
    // 4) Route around single or staggered multi-prop obstacles via collision-aware sub-cell A*
    if (this._usesCollisionAwareNavigation() && rawWaypoints.length >= 1) {
      const clearanceRadius = this._getNavigationClearanceRadius()
      const startPos = { x: this.worldPos.x, z: this.worldPos.z }
      const pathCells = pathResult.path
      const startCellCenter = gridToWorld(pathCells[0].row, pathCells[0].col, this.maze)

      let currentLateralOffset = 0
      if (startCellCenter && pathCells.length >= 2) {
        const fdc = pathCells[1].col - pathCells[0].col
        const fdr = pathCells[1].row - pathCells[0].row
        const flen = Math.hypot(fdc, fdr) || 1
        const fPerpX = -fdr / flen
        const fPerpZ = fdc / flen
        currentLateralOffset = Math.max(
          -0.85,
          Math.min(
            0.85,
            (startPos.x - startCellCenter.x) * fPerpX + (startPos.z - startCellCenter.z) * fPerpZ
          )
        )
      }

      const rawFinalTarget = rawWaypoints[rawWaypoints.length - 1]
      let targetLaneBias = 0
      if (resolvedWorldTarget && pathCells.length >= 2) {
        const endCellCenter = gridToWorld(
          fallbackTargetCell.row,
          fallbackTargetCell.col,
          this.maze
        )
        const prevEndCell = pathCells[pathCells.length - 2]
        const ldc = fallbackTargetCell.col - prevEndCell.col
        const ldr = fallbackTargetCell.row - prevEndCell.row
        const llen = Math.hypot(ldc, ldr) || 1
        if (endCellCenter) {
          const lPerpX = -ldr / llen
          const lPerpZ = ldc / llen
          targetLaneBias = Math.max(
            -0.88,
            Math.min(
              0.88,
              (rawFinalTarget.x - endCellCenter.x) * lPerpX +
                (rawFinalTarget.z - endCellCenter.z) * lPerpZ
            )
          )
        }
      } else {
        const lanePattern = [-0.62, 0.58, -0.48, 0.64, -0.54, 0.5]
        const laneIdx =
          ((this.currentPatrolIndex || 0) +
            fallbackTargetCell.row * 3 +
            fallbackTargetCell.col * 5) %
          lanePattern.length
        targetLaneBias = lanePattern[Math.abs(laneIdx)]
      }

      let desiredLaneBias =
        Math.abs(targetLaneBias) > 0.12
          ? targetLaneBias
          : Math.abs(currentLateralOffset) > 0.16
            ? currentLateralOffset
            : -0.52

      const preserveOffCenterLane = !resolvedWorldTarget
      let activeLaneBias = desiredLaneBias

      // Build shaped candidate points along the BFS path with opposite-lane fallback
      const shapedNodes = []
      for (let i = 0; i < rawWaypoints.length; i += 1) {
        const cellIdx = i + 1
        const cell = pathCells[cellIdx]
        const prevCell = pathCells[cellIdx - 1]
        const nextCell = cellIdx + 1 < pathCells.length ? pathCells[cellIdx + 1] : null
        const baseWp = rawWaypoints[i]
        const isLast = i === rawWaypoints.length - 1

        const dPrevCol = cell.col - prevCell.col
        const dPrevRow = cell.row - prevCell.row
        const segLen = Math.hypot(dPrevCol, dPrevRow) || 1
        const perpX = -dPrevRow / segLen
        const perpZ = dPrevCol / segLen
        let chosen = baseWp

        if (!isLast && nextCell) {
          const dNextCol = nextCell.col - cell.col
          const dNextRow = nextCell.row - cell.row
          const isTurn = dPrevCol !== dNextCol || dPrevRow !== dNextRow

          if (isTurn) {
            // Corner arc: shift smoothly inward toward turn bisector while respecting full 0.66m clearance
            const inX = dNextCol - dPrevCol
            const inZ = dNextRow - dPrevRow
            const inLen = Math.hypot(inX, inZ) || 1
            const cornerRadii = [0.76, 0.54, 0.34]
            let foundCornerArc = false
            for (let cr = 0; cr < cornerRadii.length; cr += 1) {
              const candX = baseWp.x + (inX / inLen) * cornerRadii[cr]
              const candZ = baseWp.z + (inZ / inLen) * cornerRadii[cr]
              if (this._isPointClearForRevenant(candX, candZ, clearanceRadius)) {
                chosen = { x: candX, z: candZ }
                foundCornerArc = true
                break
              }
            }
            if (!foundCornerArc) {
              const laneCand = this._selectClearLaneWaypoint(
                baseWp,
                perpX,
                perpZ,
                activeLaneBias,
                clearanceRadius,
                dPrevCol,
                dPrevRow
              )
              if (laneCand) {
                chosen = { x: laneCand.x, z: laneCand.z }
              }
            }
          } else {
            // Straight corridor segment: apply lateral lane selection with opposite-lane fallback
            const segBias =
              i === 0 &&
              Math.abs(currentLateralOffset) > 0.16 &&
              Math.sign(currentLateralOffset) === Math.sign(activeLaneBias)
                ? currentLateralOffset * 0.65 + activeLaneBias * 0.35
                : activeLaneBias
            const laneCand = this._selectClearLaneWaypoint(
              baseWp,
              perpX,
              perpZ,
              segBias,
              clearanceRadius,
              dPrevCol,
              dPrevRow
            )
            if (laneCand) {
              chosen = { x: laneCand.x, z: laneCand.z }
              if (laneCand.laneSide !== 0) {
                // Persist the open lane side across consecutive cells to prevent zig-zagging
                activeLaneBias = Math.abs(desiredLaneBias) * laneCand.laneSide
              }
            }
          }
        } else if (isLast && !resolvedWorldTarget) {
          const laneCand = this._selectClearLaneWaypoint(
            baseWp,
            perpX,
            perpZ,
            activeLaneBias,
            clearanceRadius,
            dPrevCol,
            dPrevRow
          )
          if (laneCand) {
            chosen = { x: laneCand.x, z: laneCand.z }
          }
        }

        if (!this._isPointClearForRevenant(chosen.x, chosen.z, clearanceRadius)) {
          const detour = this._findClearDetourWaypoint(
            baseWp,
            dPrevCol,
            dPrevRow,
            activeLaneBias,
            clearanceRadius
          )
          if (detour) {
            chosen = detour
          } else {
            const safeFallback = this._resolveSafeTargetWorldPos(baseWp, cell)
            if (safeFallback) chosen = safeFallback
          }
        }

        shapedNodes.push({
          x: chosen.x,
          z: chosen.z,
          ...(preserveOffCenterLane ? { preserveLane: true } : {}),
        })
      }

      const finalTarget = shapedNodes[shapedNodes.length - 1]

      // Fast path (evaluated ONLY AFTER lane shaping so straight corridors preserve lateral lane offset):
      // Verify whether direct movement from startPos to lane-shaped finalTarget is clearance-safe
      // AND does not cut across a dead-center chord when transitioning between opposite lanes.
      const startToFinalMid = {
        x: (startPos.x + finalTarget.x) * 0.5,
        z: (startPos.z + finalTarget.z) * 0.5,
      }
      const crossesCenterOnPatrol =
        preserveOffCenterLane &&
        Math.abs(currentLateralOffset) > 0.22 &&
        Math.abs(activeLaneBias) > 0.22 &&
        Math.sign(currentLateralOffset) !== Math.sign(activeLaneBias)
      if (
        !crossesCenterOnPatrol &&
        this._isPointClearForRevenant(finalTarget.x, finalTarget.z, clearanceRadius) &&
        this._isPointClearForRevenant(startToFinalMid.x, startToFinalMid.z, clearanceRadius) &&
        checkCorridorLineOfSight(startPos, finalTarget, this.maze, clearanceRadius)
      ) {
        // When entering an off-center patrol lane from near-center, insert the first shaped lane
        // node so Revenant smoothly merges into the lateral lane rather than cutting a shallow diagonal
        if (
          preserveOffCenterLane &&
          shapedNodes.length >= 2 &&
          Math.abs(currentLateralOffset) < 0.22 &&
          checkCorridorLineOfSight(startPos, shapedNodes[0], this.maze, clearanceRadius) &&
          checkCorridorLineOfSight(shapedNodes[0], finalTarget, this.maze, clearanceRadius)
        ) {
          this.currentPathWaypoints = [shapedNodes[0], finalTarget]
        } else {
          this.currentPathWaypoints = [finalTarget]
        }
        this.currentPathIndex = 0
        this.targetGridCell = targetCell
        return true
      }

      // Drop first shaped node if it sits behind Revenant's progression toward node 1
      if (shapedNodes.length >= 2) {
        const n0 = shapedNodes[0]
        const n1 = shapedNodes[1]
        const to0X = n0.x - startPos.x
        const to0Z = n0.z - startPos.z
        const to1X = n1.x - startPos.x
        const to1Z = n1.z - startPos.z
        const segX = n1.x - n0.x
        const segZ = n1.z - n0.z
        const dotForward = to0X * segX + to0Z * segZ
        const d0 = Math.hypot(to0X, to0Z)
        const d1 = Math.hypot(to1X, to1Z)
        if (
          (dotForward < -0.15 || (d0 < 0.75 && d1 < Math.hypot(segX, segZ))) &&
          checkCorridorLineOfSight(startPos, n1, this.maze, clearanceRadius)
        ) {
          shapedNodes.shift()
        }
      }

      // Verify whether the shaped chain is completely clear of props & walls
      let shapedChainClear = true
      let prevCheckPt = startPos
      for (let i = 0; i < shapedNodes.length; i += 1) {
        const node = shapedNodes[i]
        if (
          !this._isPointClearForRevenant(node.x, node.z, clearanceRadius) ||
          !checkCorridorLineOfSight(prevCheckPt, node, this.maze, clearanceRadius)
        ) {
          shapedChainClear = false
          break
        }
        prevCheckPt = node
      }

      // If any segment along the route is obstructed by environmental props or narrow geometry,
      // invoke the global collision-aware sub-cell A* planner across the entire route so
      // staggered multi-prop clusters are solved globally.
      if (!shapedChainClear) {
        const globalSubPath = findCollisionAwarePath(this.maze, startPos, finalTarget, {
          clearanceRadius,
          physicalRadius: this.config?.radius || 0.64,
          corridorCells: pathCells,
          preferredLaneBias: activeLaneBias,
          preserveOffCenterLane,
          includeEnemyOnly: true,
        })
        if (globalSubPath.found && globalSubPath.waypoints.length > 0) {
          this.currentPathWaypoints = globalSubPath.waypoints
          this.currentPathIndex = 0
          this.targetGridCell = targetCell
          return true
        }
      }

      // Build dense candidate list with transition midpoints between shaped nodes
      const denseCandidates = []
      for (let i = 0; i < shapedNodes.length; i += 1) {
        if (i > 0) {
          const prev = shapedNodes[i - 1]
          const curr = shapedNodes[i]
          const mid = {
            x: (prev.x + curr.x) * 0.5,
            z: (prev.z + curr.z) * 0.5,
            ...(preserveOffCenterLane ? { preserveLane: true } : {}),
          }
          if (this._isPointClearForRevenant(mid.x, mid.z, clearanceRadius)) {
            denseCandidates.push(mid)
          }
        }
        denseCandidates.push(shapedNodes[i])
      }

      const smoothed = []
      let curPos = startPos
      let candIdx = -1
      const maxPasses = denseCandidates.length + 2

      for (let pass = 0; pass < maxPasses && candIdx < denseCandidates.length - 1; pass += 1) {
        let bestNextIdx = candIdx + 1
        // During off-center patrol, bound string-pulling to preserve lane waypoints along corridors
        const maxJump = preserveOffCenterLane
          ? Math.min(denseCandidates.length - 1, candIdx + 3)
          : denseCandidates.length - 1
        for (let j = maxJump; j > candIdx + 1; j -= 1) {
          if (checkCorridorLineOfSight(curPos, denseCandidates[j], this.maze, clearanceRadius)) {
            bestNextIdx = j
            break
          }
        }

        const chosen = denseCandidates[bestNextIdx]
        if (!checkCorridorLineOfSight(curPos, chosen, this.maze, clearanceRadius)) {
          const detourSeg = this._buildPropDetourSegment(
            curPos,
            chosen,
            clearanceRadius,
            pathCells
          )
          if (detourSeg && detourSeg.length > 0) {
            for (let d = 0; d < detourSeg.length; d += 1) {
              smoothed.push(detourSeg[d])
            }
            curPos = detourSeg[detourSeg.length - 1]
            candIdx = bestNextIdx
            continue
          }
          // Do not append an invalid/obstructed waypoint if a previous valid node exists
          if (!this._isPointClearForRevenant(chosen.x, chosen.z, clearanceRadius)) {
            candIdx = bestNextIdx
            continue
          }
        }

        smoothed.push(chosen)
        curPos = chosen
        candIdx = bestNextIdx
      }

      this.currentPathWaypoints = smoothed.length > 0 ? smoothed : shapedNodes
    } else {
      this.currentPathWaypoints = rawWaypoints
    }

    this.currentPathIndex = 0
    this.targetGridCell = targetCell
    return true
  }

  /**
   * Resolves the enemy's actual visual look yaw.
   * For Phantom, incorporates the animated headPivot.rotation.y scan offset once
   * (clamped to physical neck limits) so patrol scanning and rapid SEARCH sweeps
   * genuinely shift its visual cone without altering Wraith or Revenant behavior.
   */
  _getPerceptionLookYaw() {
    if (this.type !== ENEMY_TYPES.PHANTOM) {
      return this.yaw
    }
    const rawHeadYaw = this.mesh?.userData?.rig?.headPivot?.rotation?.y
    if (!Number.isFinite(rawHeadYaw)) {
      return this.yaw
    }
    const clampedHeadYaw = Math.max(-1.05, Math.min(1.05, rawHeadYaw))
    return this.yaw + clampedHeadYaw
  }

  /**
   * Evaluates vision and hearing perception against the player.
   */
  _checkPerception(playerContext) {
    if (!playerContext?.playerWorldPos || !this.maze) {
      return {
        canSee: false,
        canHear: false,
        heardCell: null,
        isHidden: false,
        isHidingSpotConcealed: false,
        spotCompromised: false,
        dist: Infinity,
      }
    }

    const isPhantomVeil = Boolean(
      playerContext.phantomVeilActive ||
        (playerContext.activeEffects?.phantomVeilRemainingMs || 0) > 0
    )
    const hidingSpot = playerContext.hidingSpot
    const px = playerContext.playerWorldPos.x
    const py = Number.isFinite(playerContext.playerWorldPos.y)
      ? playerContext.playerWorldPos.y
      : 0
    const pz = playerContext.playerWorldPos.z
    const ex = this.worldPos.x
    const ey = Number.isFinite(this.worldPos.y) ? this.worldPos.y : 0
    const ez = this.worldPos.z

    const dx = px - ex
    const dz = pz - ez
    const dist = Math.hypot(dx, dz)
    const verticalDelta = py - ey
    const spotVerticalElevation = Math.max(
      py,
      Boolean(hidingSpot?.active) && Number.isFinite(hidingSpot?.verticalElevation)
        ? hidingSpot.verticalElevation
        : 0
    )
    const effectiveVerticalSeparation = spotVerticalElevation - ey
    // Vertical concealment from an elevated platform only applies when the player is
    // actively concealed on the platform and the enemy is positioned significantly below it.
    const isElevatedAboveEnemy =
      Boolean(hidingSpot?.active) && effectiveVerticalSeparation >= 1.15

    const hasClearVisionLOS = (ignoreHidingSpotId = null) => {
      if (!checkLineOfSight(this.worldPos, playerContext.playerWorldPos, this.maze)) {
        return false
      }
      if (
        (this.type === ENEMY_TYPES.PHANTOM || this.type === ENEMY_TYPES.REVENANT) &&
        this.maze?.propColliders
      ) {
        return hasUnobstructedPropVisionLineOfSight(
          ex,
          ez,
          px,
          pz,
          this.maze.propColliders,
          ignoreHidingSpotId
            ? { ignoreOwnerId: ignoreHidingSpotId, includeEnemyOnly: true }
            : { includeEnemyOnly: true }
        )
      }
      return true
    }

    const lookYaw = this._getPerceptionLookYaw()
    const isInVisionConeAndLOS = (ignoreHidingSpotId = null) => {
      if (dist > this.config.visionRange) return false
      if (dist <= 1e-5) {
        return hasClearVisionLOS(ignoreHidingSpotId)
      }
      const forwardX = -Math.sin(lookYaw)
      const forwardZ = -Math.cos(lookYaw)
      const toPx = dx / dist
      const toPz = dz / dist
      const dot = forwardX * toPx + forwardZ * toPz
      const minDot = Math.cos(this.config.visionFov / 2)
      return dot >= minDot && hasClearVisionLOS(ignoreHidingSpotId)
    }

    const noiseDamping =
      !isPhantomVeil &&
      hidingSpot?.active &&
      Number.isFinite(hidingSpot.noiseDamping)
        ? Math.max(0.1, hidingSpot.noiseDamping)
        : 1.0

    // Check hearing first (enemies can still hear relevant sounds while player is hidden,
    // attenuated by hiding spot enclosure damping)
    let canHear = false
    let heardCell = null

    if (playerContext.soundEvent?.position) {
      const sPos = playerContext.soundEvent.position
      const sDist = Math.hypot(sPos.x - ex, sPos.z - ez)
      const baseRange = Number.isFinite(playerContext.soundEvent.range)
        ? playerContext.soundEvent.range
        : this.config.hearingWalkRange
      const sRange = baseRange * noiseDamping
      if (sDist <= sRange) {
        canHear = true
        heardCell =
          playerContext.soundEvent.cell ||
          worldToGrid(sPos.x, sPos.z, this.maze)
      }
    }

    const isSprinting = Boolean(playerContext.playerMotion?.isSprinting)
    const isMoving = Boolean(playerContext.playerMotion?.moved)

    if (!canHear) {
      if (isSprinting && dist <= this.config.hearingSprintRange * noiseDamping) {
        canHear = true
        heardCell =
          playerContext.playerGridCell ||
          worldToGrid(px, pz, this.maze)
      } else if (isMoving && dist <= this.config.hearingWalkRange * noiseDamping) {
        canHear = true
        heardCell =
          playerContext.playerGridCell ||
          worldToGrid(px, pz, this.maze)
      }
    }

    // Evaluate hiding spot concealment & compromise states
    let spotCompromised = false
    if (!isPhantomVeil && hidingSpot?.active) {
      const spottedOrTimedOut = Boolean(
        hidingSpot.compromised ||
          hidingSpot.spottedEntering ||
          (hidingSpot.exposure ?? 0) >= 1.0
      )
      const hidingSpotId = hidingSpot.spotId || null
      const flashlightDetected = Boolean(
        hidingSpot.flashlightExposed &&
          dist <= (hidingSpot.flashlightDetectRange ?? 8.0) &&
          hasClearVisionLOS(hidingSpotId)
      )
      // Ground-level enemies standing below a high elevated platform (y = 1.88m) cannot
      // discover the crouched player through the solid steel deck via ground proximity alone.
      const closeDiscoveryDetected = Boolean(
        !isElevatedAboveEnemy &&
          (hidingSpot.closeDiscoveryRadius || 0) > 0 &&
          dist <= hidingSpot.closeDiscoveryRadius &&
          hasClearVisionLOS(hidingSpotId)
      )
      // If an enemy is elevated to where the open-top platform no longer provides vertical
      // separation (effectiveVerticalSeparation < 1.15m), a direct vision-cone sightline
      // detects the player on the platform deck.
      const elevatedSightlineDetected = Boolean(
        !isElevatedAboveEnemy &&
          (hidingSpot.verticalElevation || 0) >= 1.45 &&
          isInVisionConeAndLOS()
      )
      spotCompromised =
        spottedOrTimedOut ||
        flashlightDetected ||
        closeDiscoveryDetected ||
        elevatedSightlineDetected
    }

    const isHidden = Boolean(
      isPhantomVeil ||
        playerContext.playerHidden ||
        playerContext.isHidden ||
        (hidingSpot?.active && !spotCompromised)
    )
    const isHidingSpotConcealed = Boolean(
      !isPhantomVeil && hidingSpot?.active && !spotCompromised && isHidden
    )

    // Check vision (blocked when player is concealed by Phantom Veil, protected sequence, or intact hiding spot)
    let canSee = false
    if (!isHidden) {
      const ignoreCompromisedSpotId =
        spotCompromised && hidingSpot?.active && hidingSpot?.spotId
          ? hidingSpot.spotId
          : null
      // Ground-level close-proximity omnidirectional sense does not pierce a 1.88m overhead deck
      // or a sub-floor (-1.24m) hatch when uncompromised.
      const withinVerticalEnvelope =
        this.type === ENEMY_TYPES.REVENANT
          ? Math.abs(verticalDelta) < VERTICAL_AWARENESS_THRESHOLD && !isElevatedAboveEnemy
          : verticalDelta < VERTICAL_AWARENESS_THRESHOLD
      const isBlockedByVerticalDeckOrFloor =
        this.type === ENEMY_TYPES.REVENANT &&
        !spotCompromised &&
        (verticalDelta <= -VERTICAL_AWARENESS_THRESHOLD ||
          (verticalDelta >= VERTICAL_AWARENESS_THRESHOLD &&
            (isElevatedAboveEnemy || dist <= 2.4)))
      const canOmniSenseClose =
        (dist <= this.config.closeProximityRange && withinVerticalEnvelope) ||
        spotCompromised
      if (canOmniSenseClose) {
        canSee = hasClearVisionLOS(ignoreCompromisedSpotId)
      } else if (
        !isBlockedByVerticalDeckOrFloor &&
        isInVisionConeAndLOS(ignoreCompromisedSpotId)
      ) {
        canSee = true
      }
    }

    return {
      canSee,
      canHear,
      heardCell,
      isHidden,
      isHidingSpotConcealed,
      spotCompromised,
      isElevatedAboveEnemy,
      verticalDelta,
      dist,
    }
  }

  /**
   * Advances position towards current target waypoint, rotating smoothly and avoiding walls.
   */
  _moveAlongPath(speed, delta, options = {}) {
    this.isMovingThisFrame = false
    if (!this.maze || this.currentPathWaypoints.length === 0) {
      this._needsImmediateRepath = true
      return { arrived: true, moved: false }
    }

    if (this.currentPathIndex >= this.currentPathWaypoints.length) {
      this._needsImmediateRepath = true
      return { arrived: true, moved: false }
    }

    let targetWp = this.currentPathWaypoints[this.currentPathIndex]
    while (
      this.currentPathIndex < this.currentPathWaypoints.length &&
      (!targetWp ||
        typeof targetWp.x !== 'number' ||
        typeof targetWp.z !== 'number' ||
        Number.isNaN(targetWp.x) ||
        Number.isNaN(targetWp.z))
    ) {
      this.currentPathIndex += 1
      targetWp = this.currentPathWaypoints[this.currentPathIndex]
    }
    if (this.currentPathIndex >= this.currentPathWaypoints.length || !targetWp) {
      this._needsImmediateRepath = true
      return { arrived: true, moved: false }
    }

    let dx = targetWp.x - this.worldPos.x
    let dz = targetWp.z - this.worldPos.z
    let dist = Math.hypot(dx, dz)

    const isIntermediateWp = this.currentPathIndex < this.currentPathWaypoints.length - 1
    const wpThreshold = isIntermediateWp
      ? (this.type === ENEMY_TYPES.REVENANT ? 0.55 : 0.45)
      : 0.28

    if (dist < wpThreshold) {
      this.currentPathIndex += 1
      while (
        this.currentPathIndex < this.currentPathWaypoints.length &&
        (!this.currentPathWaypoints[this.currentPathIndex] ||
          typeof this.currentPathWaypoints[this.currentPathIndex].x !== 'number' ||
          typeof this.currentPathWaypoints[this.currentPathIndex].z !== 'number' ||
          Number.isNaN(this.currentPathWaypoints[this.currentPathIndex].x) ||
          Number.isNaN(this.currentPathWaypoints[this.currentPathIndex].z))
      ) {
        this.currentPathIndex += 1
      }
      if (this.currentPathIndex >= this.currentPathWaypoints.length) {
        this._needsImmediateRepath = true
        return { arrived: true, moved: false }
      }
      targetWp = this.currentPathWaypoints[this.currentPathIndex]
      dx = targetWp.x - this.worldPos.x
      dz = targetWp.z - this.worldPos.z
      dist = Math.hypot(dx, dz)
    }

    // Dynamic corridor-clear lookahead: skip intermediate nodes when full clearance body has clean LOS,
    // without erasing intentional off-center patrol lane waypoints.
    if (this.currentPathIndex < this.currentPathWaypoints.length - 1 && !targetWp.preserveLane) {
      const lookaheadCap = Math.min(this.currentPathWaypoints.length - 1, this.currentPathIndex + 4)
      const useThickLOS = this._usesCollisionAwareNavigation()
      const clearanceRadius = useThickLOS ? this._getNavigationClearanceRadius() : 0
      for (let idx = lookaheadCap; idx > this.currentPathIndex; idx -= 1) {
        const candidateWp = this.currentPathWaypoints[idx]
        if (
          !candidateWp ||
          typeof candidateWp.x !== 'number' ||
          typeof candidateWp.z !== 'number' ||
          Number.isNaN(candidateWp.x) ||
          Number.isNaN(candidateWp.z)
        ) {
          continue
        }
        const clear = useThickLOS
          ? checkCorridorLineOfSight(this.worldPos, candidateWp, this.maze, clearanceRadius)
          : dist < 0.85 && checkLineOfSight(this.worldPos, candidateWp, this.maze)
        if (clear) {
          this.currentPathIndex = idx
          targetWp = candidateWp
          dx = targetWp.x - this.worldPos.x
          dz = targetWp.z - this.worldPos.z
          dist = Math.hypot(dx, dz)
          break
        }
      }
    }

    const desiredStepDist = speed * delta
    const stepDist = Math.min(dist, desiredStepDist)
    const baseDirX = dx / Math.max(1e-5, dist)
    const baseDirZ = dz / Math.max(1e-5, dist)
    let dirX = baseDirX
    let dirZ = baseDirZ

    // Soft predictive peer avoidance + tangent flanking when other active enemy agents share a passage
    const enemyPeers = Array.isArray(options?.enemyPeers) ? options.enemyPeers : null
    if (enemyPeers && enemyPeers.length > 1 && dist > 0.25 && speed > 0.05) {
      const selfRadius = Number.isFinite(this.config?.radius) ? this.config.radius : 0.55
      const selfY = Number.isFinite(this.worldPos?.y) ? this.worldPos.y : 0
      const goalScale = Math.min(1, Math.max(0.25, (dist - 0.25) / 0.85))
      let repX = 0
      let repZ = 0
      for (let i = 0; i < enemyPeers.length; i += 1) {
        const peer = enemyPeers[i]
        if (!peer || peer === this || peer.isDisposed || !peer.worldPos) continue
        const peerY = Number.isFinite(peer.worldPos.y) ? peer.worldPos.y : 0
        if (Math.abs(peerY - selfY) > 1.5) continue
        const peerRadius = Number.isFinite(peer.config?.radius) ? peer.config.radius : 0.55
        const desiredBuffer = selfRadius + peerRadius + 0.28
        const awayX = this.worldPos.x - peer.worldPos.x
        const awayZ = this.worldPos.z - peer.worldPos.z
        const pDist = Math.hypot(awayX, awayZ)
        if (pDist >= desiredBuffer) continue

        const urgency = (desiredBuffer - pDist) / Math.max(0.1, desiredBuffer)
        let nx
        let nz
        if (pDist > 1e-4) {
          nx = awayX / pDist
          nz = awayZ / pDist
        } else {
          const tieAngle = String(this.id) < String(peer.id) ? 0 : Math.PI
          nx = Math.cos(tieAngle)
          nz = Math.sin(tieAngle)
        }
        // Check if peer sits roughly ahead of intended travel direction
        const aheadDot = -(nx * baseDirX + nz * baseDirZ)
        repX += nx * (0.45 + urgency * 0.95) * goalScale
        repZ += nz * (0.45 + urgency * 0.95) * goalScale
        if (aheadDot > -0.25) {
          // Canonical 90-deg CCW tangent pushes any approaching pair to opposite world lanes cleanly
          const perpX = -nz
          const perpZ = nx
          const flankStrength = (0.35 + urgency * 0.85) * goalScale
          repX += perpX * flankStrength
          repZ += perpZ * flankStrength
        }
      }
      const repMag = Math.hypot(repX, repZ)
      if (repMag > 1e-4) {
        const clampedScale = Math.min(1.15, repMag) / repMag
        const combX = baseDirX + repX * clampedScale
        const combZ = baseDirZ + repZ * clampedScale
        const combMag = Math.hypot(combX, combZ)
        if (combMag > 1e-4) {
          dirX = combX / combMag
          dirZ = combZ / combMag
        }
      }
    }

    // Move forward with authoritative grid collision check
    const rawNextX = this.worldPos.x + dirX * stepDist
    const rawNextZ = this.worldPos.z + dirZ * stepDist
    const collisionOpts = {
      radius: this.config.radius,
      propColliders: this.maze?.propColliders || null,
      includeEnemyOnly: true,
    }

    let col = resolveGridCollision(rawNextX, rawNextZ, this.maze, collisionOpts)
    let actualMoveDist = Math.hypot(col.x - this.worldPos.x, col.z - this.worldPos.z)
    let usedAvoidanceSteer = false
    const moveTimeScale = this.isTimeSlowed ? Math.max(0.25, this.speedMultiplier) : 1.0
    const visualDelta = delta * moveTimeScale

    if (this._avoidanceSideTimer > 0) {
      this._avoidanceSideTimer = Math.max(0, this._avoidanceSideTimer - visualDelta)
      if (this._avoidanceSideTimer === 0) {
        this._avoidanceSide = 0
      }
    }

    // Frame-rate-independent multi-angle obstacle & corner avoidance steering:
    // Triggers whenever physical collision impedes forward velocity (< 55% of intended step)
    // regardless of refresh rate (30/60/120/144/240 FPS) or Time Fragment slow motion.
    const isImpededByObstacle =
      delta > 0 &&
      speed > 0.05 &&
      stepDist > 1e-6 &&
      (col.collided || col.hitProp || actualMoveDist < stepDist * 0.55) &&
      actualMoveDist < stepDist * 0.78

    if (isImpededByObstacle) {
      const preferSign = this._avoidanceSide !== 0 ? this._avoidanceSide : 1
      const baseMagnitudes = [
        Math.PI / 8,
        Math.PI / 4,
        (3 * Math.PI) / 8,
        Math.PI / 2,
        (5 * Math.PI) / 8,
      ]
      const steerAngles = []
      for (let i = 0; i < baseMagnitudes.length; i += 1) {
        steerAngles.push(baseMagnitudes[i] * preferSign)
        steerAngles.push(-baseMagnitudes[i] * preferSign)
      }

      const normActual = actualMoveDist / Math.max(1e-6, stepDist)
      let bestScore = normActual * (col.collided ? 0.45 : 0.85)
      let bestCol = col
      let bestDist = actualMoveDist
      let bestAngle = 0
      // Time-independent spatial lookahead probe (0.55m minimum) so high-FPS and slow-mo
      // evaluate identical obstacle geometry around corners and props
      const probeLookahead = Math.max(speed * 0.28, 0.55)

      for (let i = 0; i < steerAngles.length; i += 1) {
        const ang = steerAngles[i]
        const cosA = Math.cos(ang)
        const sinA = Math.sin(ang)
        const sx = dirX * cosA - dirZ * sinA
        const sz = dirX * sinA + dirZ * cosA
        const tryDist = stepDist * (Math.abs(ang) >= Math.PI * 0.5 ? 0.86 : 0.96)
        const candCol = resolveGridCollision(
          this.worldPos.x + sx * tryDist,
          this.worldPos.z + sz * tryDist,
          this.maze,
          collisionOpts
        )
        const candDist = Math.hypot(candCol.x - this.worldPos.x, candCol.z - this.worldPos.z)
        if (candDist <= 1e-6) continue

        const probeCol = resolveGridCollision(
          this.worldPos.x + sx * probeLookahead,
          this.worldPos.z + sz * probeLookahead,
          this.maze,
          collisionOpts
        )
        const probeDist = Math.hypot(probeCol.x - this.worldPos.x, probeCol.z - this.worldPos.z)
        const probeClearRatio = Math.min(1, probeDist / Math.max(1e-4, probeLookahead))

        const normCand = candDist / Math.max(1e-6, stepDist)
        const normProgress =
          ((candCol.x - this.worldPos.x) * dirX + (candCol.z - this.worldPos.z) * dirZ) /
          Math.max(1e-6, stepDist)
        const clearanceBonus = (candCol.collided ? 0 : 0.24) + probeClearRatio * 0.42
        const sideContinuityBonus =
          this._avoidanceSide !== 0 && Math.sign(ang) === this._avoidanceSide ? 0.55 : 0
        const score =
          normCand * 0.52 + normProgress * 0.52 + clearanceBonus + sideContinuityBonus
        if (score > bestScore && candDist > actualMoveDist * 1.02) {
          bestScore = score
          bestCol = candCol
          bestDist = candDist
          bestAngle = ang
        }
      }

      if (bestAngle !== 0) {
        usedAvoidanceSteer = true
        this._avoidanceSide = Math.sign(bestAngle)
        this._avoidanceSideTimer = 0.75
      }
      col = bestCol
      actualMoveDist = bestDist

      // Do not erase an active avoidance manoeuvre that is making measurable progress.
      // Only request an immediate repath after sustained blockage (>= 0.26s of < 32% progress).
      if (actualMoveDist < stepDist * 0.32) {
        this._avoidanceBlockedTimer = (this._avoidanceBlockedTimer || 0) + visualDelta
        if (this._usesCollisionAwareNavigation() && this._avoidanceBlockedTimer >= 0.26) {
          this._needsImmediateRepath = true
          this._avoidanceBlockedTimer = 0
        }
      } else {
        this._avoidanceBlockedTimer = Math.max(0, (this._avoidanceBlockedTimer || 0) - visualDelta * 1.5)
      }
    } else if (!col.collided && actualMoveDist >= stepDist * 0.8) {
      this._avoidanceBlockedTimer = 0
      this._avoidanceSideTimer = Math.max(0, this._avoidanceSideTimer - visualDelta * 2.5)
      if (this._avoidanceSideTimer === 0) {
        this._avoidanceSide = 0
      }
    }

    const moveDx = col.x - this.worldPos.x
    const moveDz = col.z - this.worldPos.z

    if (options?.faceTargetPos) {
      this._rotateTowardWorldPos(
        options.faceTargetPos.x,
        options.faceTargetPos.z,
        options.combatTurnRate || this.config.turnSpeed,
        visualDelta
      )
    } else {
      const faceX =
        usedAvoidanceSteer && actualMoveDist > stepDist * 0.15 ? moveDx / actualMoveDist : dirX
      const faceZ =
        usedAvoidanceSteer && actualMoveDist > stepDist * 0.15 ? moveDz / actualMoveDist : dirZ
      const targetYaw = Math.atan2(-faceX, -faceZ)
      let diff = targetYaw - this.yaw
      while (diff > Math.PI) diff -= Math.PI * 2
      while (diff < -Math.PI) diff += Math.PI * 2
      const turnAlpha = 1 - Math.exp(-this.config.turnSpeed * visualDelta)
      this.yaw += diff * turnAlpha
    }

    this.worldPos.x = col.x
    this.worldPos.z = col.z

    if (this.mesh) {
      this.mesh.position.x = this.worldPos.x
      this.mesh.position.z = this.worldPos.z
      this.mesh.rotation.y = this.yaw
    }

    // Articulate limbs during locomotion (damped across state transitions when delta > 0)
    const minActiveMove = Math.min(1e-4, stepDist * 0.1)
    if (actualMoveDist > minActiveMove && stepDist > 1e-6) {
      this.isMovingThisFrame = true
      this.stridePhase = (this.stridePhase + (actualMoveDist / 1.5) * (Math.PI * 2)) % (Math.PI * 2)
      const strideAmplitude =
        this.type === ENEMY_TYPES.REVENANT
          ? this.state === ENEMY_STATES.CHASE
            ? 0.7
            : 0.45
          : speed > 4
            ? 0.7
            : 0.45
      this._animateLimbs(this.stridePhase, strideAmplitude, visualDelta)
    } else {
      this.isMovingThisFrame = false
      this._dampLimbs(visualDelta)
    }

    return { arrived: false, moved: actualMoveDist > minActiveMove && stepDist > 1e-6 }
  }

  _updateRevenantSpectralEffects(
    isChase = false,
    isAlert = false,
    delta = 0,
    attackTimeScale = 1.0,
    isStunned = false
  ) {
    const rig = this.mesh?.userData?.rig
    if (!rig) return

    const motionScale = this._reducedMotion ? 0.3 : 1.0
    const timeScale = Number.isFinite(attackTimeScale) ? Math.max(0, attackTimeScale) : 1.0
    if (delta > 0) {
      this._spectralTime = (this._spectralTime + delta * timeScale * motionScale) % 1000
    }

    const targetAlertBoost = isStunned
      ? isChase
        ? 0.35
        : isAlert
          ? 0.2
          : 0.0
      : isChase
        ? 1.0
        : isAlert
          ? 0.45
          : 0.0
    if (delta > 0) {
      const rate = targetAlertBoost > this._alertBoost ? 8.5 : 3.2
      const alpha = 1 - Math.exp(-rate * delta)
      this._alertBoost += (targetAlertBoost - this._alertBoost) * alpha
    } else if (this._alertBoost === 0 && targetAlertBoost > 0) {
      this._alertBoost = targetAlertBoost
    }
    const boost = Math.max(0, Math.min(1, this._alertBoost))

    const amp = (0.042 + boost * 0.033) * motionScale
    const shroudSwingAmp = (0.045 + boost * 0.025) * motionScale
    const innerRotSpeed = 1.35 + boost * 0.7
    const innerBobAmp = (0.045 + boost * 0.025) * motionScale
    const outerRotSpeed = 0.72 + boost * 0.43
    const outerBobAmp = (0.05 + boost * 0.02) * motionScale
    const phase = this.hoverPhase

    if (rig.shroudPivot) {
      const sx = 1 + Math.sin(phase * 2.15) * amp
      const sy = 1 + Math.cos(phase * 1.55) * (amp * 0.6)
      const sz = 1 - Math.sin(phase * 2.15) * amp
      rig.shroudPivot.scale.set(sx, sy, sz)
      rig.shroudPivot.rotation.z = Math.sin(phase * 1.35) * shroudSwingAmp
    }

    if (rig.particleUniforms) {
      rig.particleUniforms.uTime.value = this._spectralTime
      rig.particleUniforms.uMotionScale.value = motionScale
      rig.particleUniforms.uAlertBoost.value = boost
    }

    if (rig.particleInner) {
      rig.particleInner.visible = Boolean(this._particlesEnabled)
      if (this._particlesEnabled) {
        rig.particleInner.rotation.y = phase * innerRotSpeed * motionScale
        rig.particleInner.position.y = Math.sin(phase * 1.75) * innerBobAmp
      }
    }

    if (rig.particleOuter) {
      rig.particleOuter.visible = Boolean(this._particlesEnabled)
      if (this._particlesEnabled) {
        rig.particleOuter.rotation.y = -phase * outerRotSpeed * motionScale
        rig.particleOuter.rotation.x = Math.sin(phase * 0.8) * 0.05 * motionScale
        rig.particleOuter.position.y = Math.cos(phase * 1.2) * outerBobAmp
      }
    }
  }

  _animateLimbs(phase, amplitude, delta = null) {
    if (this._skipFarVisualArticulation) return
    const rig = this.mesh?.userData?.rig
    if (!rig) return
    const motionScale = this._reducedMotion ? 0.35 : 1.0
    const hasDelta = Number.isFinite(delta) && delta > 0
    const blend = hasDelta ? 1 - Math.exp(-12 * delta) : 1
    const step = (current, target) => (hasDelta ? current + (target - current) * blend : target)

    if (this.type === ENEMY_TYPES.WRAITH) {
      const sinP = Math.sin(phase)
      const cosP = Math.cos(phase)
      const isChase = this.state === ENEMY_STATES.CHASE
      const isAlert =
        this.state === ENEMY_STATES.INVESTIGATE || this.state === ENEMY_STATES.SEARCH
      const hipY = rig.restPose?.hipHeight ?? 1.08

      // Spectral hover float & forward lean (-Z convention: rx < 0 leans forward)
      if (rig.upperBodyPivot) {
        const targetY =
          hipY +
          Math.sin(this.hoverPhase * (isChase ? 2.4 : 1.25)) *
            (isChase ? 0.042 : 0.028) *
            motionScale
        rig.upperBodyPivot.position.y = step(rig.upperBodyPivot.position.y, targetY)
        rig.upperBodyPivot.rotation.x = step(
          rig.upperBodyPivot.rotation.x,
          isChase ? -0.3 : isAlert ? -0.22 : -0.14
        )
        rig.upperBodyPivot.rotation.y = step(rig.upperBodyPivot.rotation.y, 0)
        rig.upperBodyPivot.rotation.z = step(
          rig.upperBodyPivot.rotation.z,
          Math.sin(phase * 0.5) * (isChase ? 0.055 : 0.032) * motionScale
        )
      }

      if (rig.neckPivot) {
        rig.neckPivot.rotation.x = step(
          rig.neckPivot.rotation.x,
          isChase ? -0.16 : isAlert ? -0.2 : -0.12
        )
        rig.neckPivot.rotation.y = step(rig.neckPivot.rotation.y, 0)
        rig.neckPivot.rotation.z = step(
          rig.neckPivot.rotation.z,
          Math.sin(this.hoverPhase * 0.7) * 0.07 * motionScale
        )
      }
      if (rig.headPivot) {
        rig.headPivot.rotation.x = step(
          rig.headPivot.rotation.x,
          isChase ? 0.18 : isAlert ? 0.12 : 0.08
        )
        if (this.state !== ENEMY_STATES.SEARCH) {
          rig.headPivot.rotation.y = step(rig.headPivot.rotation.y, 0)
        }
        rig.headPivot.rotation.z = step(
          rig.headPivot.rotation.z,
          Math.sin(this.hoverPhase * (isChase ? 2.6 : 0.95) + 0.7) *
            (isChase ? 0.08 : 0.12) *
            motionScale
        )
      }

      // Dissolving lower mist & shredded robes trail cleanly behind forward glide (-Z front => rx < 0 trails +Z)
      const trailX = isChase ? -0.32 : isAlert ? -0.24 : -0.2
      if (rig.leftLegPivot) {
        rig.leftLegPivot.rotation.x = step(
          rig.leftLegPivot.rotation.x,
          trailX + sinP * (amplitude * 0.26)
        )
        rig.leftLegPivot.rotation.z = step(
          rig.leftLegPivot.rotation.z,
          Math.cos(this.hoverPhase * 1.1) * 0.06 * motionScale
        )
      }
      if (rig.rightLegPivot) {
        rig.rightLegPivot.rotation.x = step(
          rig.rightLegPivot.rotation.x,
          trailX - sinP * (amplitude * 0.3)
        )
        rig.rightLegPivot.rotation.z = step(
          rig.rightLegPivot.rotation.z,
          -Math.cos(this.hoverPhase * 1.1) * 0.06 * motionScale
        )
      }
      if (rig.lowerRobePivot) {
        rig.lowerRobePivot.rotation.x = step(
          rig.lowerRobePivot.rotation.x,
          isChase ? -0.2 : isAlert ? -0.14 : -0.1
        )
        rig.lowerRobePivot.rotation.z = step(rig.lowerRobePivot.rotation.z, -sinP * 0.06)
      }

      // Long thin clawed arms reach forward (+rx) when chasing/investigating, with subtle independent wrist motion
      if (isChase) {
        if (rig.leftArmPivot) {
          rig.leftArmPivot.rotation.x = step(rig.leftArmPivot.rotation.x, 0.76 + sinP * 0.22)
          rig.leftArmPivot.rotation.z = step(rig.leftArmPivot.rotation.z, -0.08)
        }
        if (rig.rightArmPivot) {
          rig.rightArmPivot.rotation.x = step(rig.rightArmPivot.rotation.x, 0.84 - sinP * 0.24)
          rig.rightArmPivot.rotation.z = step(rig.rightArmPivot.rotation.z, 0.08)
        }
        if (rig.leftElbowPivot) {
          rig.leftElbowPivot.rotation.x = step(rig.leftElbowPivot.rotation.x, 0.42 + cosP * 0.12)
        }
        if (rig.rightElbowPivot) {
          rig.rightElbowPivot.rotation.x = step(rig.rightElbowPivot.rotation.x, 0.46 - cosP * 0.1)
        }
        if (rig.leftWristPivot) {
          rig.leftWristPivot.rotation.x = step(
            rig.leftWristPivot.rotation.x,
            0.24 + Math.sin(phase * 1.15 + 0.35) * 0.09 * motionScale
          )
          rig.leftWristPivot.rotation.z = step(
            rig.leftWristPivot.rotation.z,
            Math.cos(this.hoverPhase * 1.45) * 0.065 * motionScale
          )
        }
        if (rig.rightWristPivot) {
          rig.rightWristPivot.rotation.x = step(
            rig.rightWristPivot.rotation.x,
            0.28 - Math.cos(phase * 1.25 + 0.8) * 0.1 * motionScale
          )
          rig.rightWristPivot.rotation.z = step(
            rig.rightWristPivot.rotation.z,
            -Math.sin(this.hoverPhase * 1.6 + 0.5) * 0.07 * motionScale
          )
        }
      } else if (isAlert) {
        if (rig.leftArmPivot) {
          rig.leftArmPivot.rotation.x = step(rig.leftArmPivot.rotation.x, 0.34 - sinP * 0.15)
          rig.leftArmPivot.rotation.z = step(rig.leftArmPivot.rotation.z, -0.06)
        }
        if (rig.rightArmPivot) {
          rig.rightArmPivot.rotation.x = step(rig.rightArmPivot.rotation.x, 0.38 + sinP * 0.17)
          rig.rightArmPivot.rotation.z = step(rig.rightArmPivot.rotation.z, 0.06)
        }
        if (rig.leftElbowPivot) rig.leftElbowPivot.rotation.x = step(rig.leftElbowPivot.rotation.x, 0.56)
        if (rig.rightElbowPivot) rig.rightElbowPivot.rotation.x = step(rig.rightElbowPivot.rotation.x, 0.62)
        if (rig.leftWristPivot) {
          rig.leftWristPivot.rotation.x = step(
            rig.leftWristPivot.rotation.x,
            0.18 + Math.sin(phase + 0.4) * 0.065 * motionScale
          )
          rig.leftWristPivot.rotation.z = step(
            rig.leftWristPivot.rotation.z,
            Math.cos(this.hoverPhase * 1.2) * 0.055 * motionScale
          )
        }
        if (rig.rightWristPivot) {
          rig.rightWristPivot.rotation.x = step(
            rig.rightWristPivot.rotation.x,
            0.22 - Math.cos(phase + 0.9) * 0.07 * motionScale
          )
          rig.rightWristPivot.rotation.z = step(
            rig.rightWristPivot.rotation.z,
            -Math.sin(this.hoverPhase * 1.35 + 0.4) * 0.055 * motionScale
          )
        }
      } else {
        if (rig.leftArmPivot) {
          rig.leftArmPivot.rotation.x = step(rig.leftArmPivot.rotation.x, -0.06 + sinP * 0.16)
          rig.leftArmPivot.rotation.z = step(rig.leftArmPivot.rotation.z, -0.06)
        }
        if (rig.rightArmPivot) {
          rig.rightArmPivot.rotation.x = step(rig.rightArmPivot.rotation.x, -0.03 - sinP * 0.18)
          rig.rightArmPivot.rotation.z = step(rig.rightArmPivot.rotation.z, 0.06)
        }
        if (rig.leftElbowPivot) {
          rig.leftElbowPivot.rotation.x = step(rig.leftElbowPivot.rotation.x, 0.34 + cosP * 0.08)
        }
        if (rig.rightElbowPivot) {
          rig.rightElbowPivot.rotation.x = step(rig.rightElbowPivot.rotation.x, 0.38 - cosP * 0.09)
        }
        if (rig.leftWristPivot) {
          rig.leftWristPivot.rotation.x = step(
            rig.leftWristPivot.rotation.x,
            -0.14 + Math.sin(phase + 0.25) * 0.06 * motionScale
          )
          rig.leftWristPivot.rotation.z = step(
            rig.leftWristPivot.rotation.z,
            Math.cos(this.hoverPhase * 1.05) * 0.048 * motionScale
          )
        }
        if (rig.rightWristPivot) {
          rig.rightWristPivot.rotation.x = step(
            rig.rightWristPivot.rotation.x,
            -0.18 - Math.cos(phase + 0.75) * 0.07 * motionScale
          )
          rig.rightWristPivot.rotation.z = step(
            rig.rightWristPivot.rotation.z,
            -Math.sin(this.hoverPhase * 1.2 + 0.5) * 0.052 * motionScale
          )
        }
      }
      if (rig.leftArmPivot) rig.leftArmPivot.rotation.y = step(rig.leftArmPivot.rotation.y, 0)
      if (rig.rightArmPivot) rig.rightArmPivot.rotation.y = step(rig.rightArmPivot.rotation.y, 0)
      if (rig.leftElbowPivot) {
        rig.leftElbowPivot.rotation.y = step(rig.leftElbowPivot.rotation.y, 0)
        rig.leftElbowPivot.rotation.z = step(rig.leftElbowPivot.rotation.z, 0)
      }
      if (rig.rightElbowPivot) {
        rig.rightElbowPivot.rotation.y = step(rig.rightElbowPivot.rotation.y, 0)
        rig.rightElbowPivot.rotation.z = step(rig.rightElbowPivot.rotation.z, 0)
      }
      if (rig.leftWristPivot) rig.leftWristPivot.rotation.y = step(rig.leftWristPivot.rotation.y, 0)
      if (rig.rightWristPivot) rig.rightWristPivot.rotation.y = step(rig.rightWristPivot.rotation.y, 0)
      return
    }

    if (this.type === ENEMY_TYPES.PHANTOM) {
      const sinP = Math.sin(phase)
      const cosP = Math.cos(phase)
      const isChase = this.state === ENEMY_STATES.CHASE
      const isAlert =
        this.state === ENEMY_STATES.INVESTIGATE || this.state === ENEMY_STATES.SEARCH
      const hipY = rig.restPose?.hipHeight ?? 0.948

      // Broken asymmetrical undead limp with anatomically backward knee flexion (knee rx <= 0)
      if (rig.leftLegPivot) {
        rig.leftLegPivot.rotation.x = step(
          rig.leftLegPivot.rotation.x,
          sinP * (amplitude * 0.66) - 0.06
        )
        rig.leftLegPivot.rotation.z = step(rig.leftLegPivot.rotation.z, -0.045)
      }
      if (rig.rightLegPivot) {
        rig.rightLegPivot.rotation.x = step(
          rig.rightLegPivot.rotation.x,
          -sinP * (amplitude * 1.06) + 0.04
        )
        rig.rightLegPivot.rotation.z = step(rig.rightLegPivot.rotation.z, 0.03)
      }
      if (rig.leftKneePivot) {
        rig.leftKneePivot.rotation.x = step(
          rig.leftKneePivot.rotation.x,
          -Math.max(0.08, cosP * 0.22 + 0.22)
        )
      }
      if (rig.rightKneePivot) {
        rig.rightKneePivot.rotation.x = step(
          rig.rightKneePivot.rotation.x,
          -Math.max(0.06, -cosP * (isChase ? 0.56 : 0.44) + 0.16)
        )
      }

      // Forward-hunched twisted scoliotic posture & uneven shoulder roll (-Z: torso rx < 0)
      if (rig.upperBodyPivot) {
        const targetY =
          hipY - Math.max(0, Math.sin(phase + 0.6)) * (isChase ? 0.028 : 0.018)
        rig.upperBodyPivot.position.y = step(rig.upperBodyPivot.position.y, targetY)
        rig.upperBodyPivot.rotation.x = step(
          rig.upperBodyPivot.rotation.x,
          isChase ? -0.34 : isAlert ? -0.24 : -0.15
        )
        rig.upperBodyPivot.rotation.y = step(
          rig.upperBodyPivot.rotation.y,
          0.05 + cosP * (isChase ? 0.09 : 0.06)
        )
        rig.upperBodyPivot.rotation.z = step(
          rig.upperBodyPivot.rotation.z,
          -0.06 + sinP * (isChase ? 0.06 : 0.045)
        )
      }

      // Forward-craned crooked neck & upward counter-pitched gaze (preserve headPivot.rotation.y)
      if (rig.neckPivot) {
        rig.neckPivot.rotation.x = step(
          rig.neckPivot.rotation.x,
          isChase ? -0.14 : isAlert ? -0.18 : -0.12
        )
        rig.neckPivot.rotation.y = step(rig.neckPivot.rotation.y, -0.03)
        rig.neckPivot.rotation.z = step(
          rig.neckPivot.rotation.z,
          0.085 + Math.sin(this.hoverPhase * 0.85) * 0.04 * motionScale
        )
      }
      if (rig.headPivot) {
        rig.headPivot.rotation.x = step(
          rig.headPivot.rotation.x,
          isChase ? 0.22 : isAlert ? 0.15 : 0.1
        )
        rig.headPivot.rotation.z = step(
          rig.headPivot.rotation.z,
          -0.11 + Math.sin(this.hoverPhase * 1.15) * 0.065 * motionScale
        )
      }

      // Damaged arms reaching forward (+rx) & crooked elbows flexing forward (+rx)
      if (isChase) {
        if (rig.leftArmPivot) {
          rig.leftArmPivot.rotation.x = step(rig.leftArmPivot.rotation.x, 0.74 + sinP * 0.26)
          rig.leftArmPivot.rotation.z = step(rig.leftArmPivot.rotation.z, -0.06)
        }
        if (rig.rightArmPivot) {
          rig.rightArmPivot.rotation.x = step(rig.rightArmPivot.rotation.x, 0.88 - sinP * 0.28)
          rig.rightArmPivot.rotation.z = step(rig.rightArmPivot.rotation.z, 0.08)
        }
        if (rig.leftElbowPivot) rig.leftElbowPivot.rotation.x = step(rig.leftElbowPivot.rotation.x, 0.52 + cosP * 0.14)
        if (rig.rightElbowPivot) rig.rightElbowPivot.rotation.x = step(rig.rightElbowPivot.rotation.x, 0.38 - cosP * 0.14)
        if (rig.leftWristPivot) {
          rig.leftWristPivot.rotation.x = step(rig.leftWristPivot.rotation.x, 0.26)
          rig.leftWristPivot.rotation.z = step(rig.leftWristPivot.rotation.z, 0)
        }
        if (rig.rightWristPivot) {
          rig.rightWristPivot.rotation.x = step(rig.rightWristPivot.rotation.x, 0.22)
          rig.rightWristPivot.rotation.z = step(rig.rightWristPivot.rotation.z, 0)
        }
      } else if (isAlert) {
        if (rig.leftArmPivot) {
          rig.leftArmPivot.rotation.x = step(rig.leftArmPivot.rotation.x, 0.24 + sinP * 0.18)
          rig.leftArmPivot.rotation.z = step(rig.leftArmPivot.rotation.z, -0.07)
        }
        if (rig.rightArmPivot) {
          rig.rightArmPivot.rotation.x = step(rig.rightArmPivot.rotation.x, 0.44 - sinP * 0.18)
          rig.rightArmPivot.rotation.z = step(rig.rightArmPivot.rotation.z, 0.06)
        }
        if (rig.leftElbowPivot) rig.leftElbowPivot.rotation.x = step(rig.leftElbowPivot.rotation.x, 0.48)
        if (rig.rightElbowPivot) rig.rightElbowPivot.rotation.x = step(rig.rightElbowPivot.rotation.x, 0.72)
        if (rig.leftWristPivot) {
          rig.leftWristPivot.rotation.x = step(rig.leftWristPivot.rotation.x, 0.14)
          rig.leftWristPivot.rotation.z = step(rig.leftWristPivot.rotation.z, 0)
        }
        if (rig.rightWristPivot) {
          rig.rightWristPivot.rotation.x = step(rig.rightWristPivot.rotation.x, 0.22)
          rig.rightWristPivot.rotation.z = step(rig.rightWristPivot.rotation.z, 0)
        }
      } else {
        if (rig.leftArmPivot) {
          rig.leftArmPivot.rotation.x = step(
            rig.leftArmPivot.rotation.x,
            -0.04 + sinP * (amplitude * 0.52)
          )
          rig.leftArmPivot.rotation.z = step(rig.leftArmPivot.rotation.z, -0.07)
        }
        if (rig.rightArmPivot) {
          rig.rightArmPivot.rotation.x = step(
            rig.rightArmPivot.rotation.x,
            0.14 - sinP * (amplitude * 0.72)
          )
          rig.rightArmPivot.rotation.z = step(rig.rightArmPivot.rotation.z, 0.06)
        }
        if (rig.leftElbowPivot) rig.leftElbowPivot.rotation.x = step(rig.leftElbowPivot.rotation.x, 0.26 + cosP * 0.1)
        if (rig.rightElbowPivot) rig.rightElbowPivot.rotation.x = step(rig.rightElbowPivot.rotation.x, 0.62 - cosP * 0.12)
        if (rig.leftWristPivot) {
          rig.leftWristPivot.rotation.x = step(rig.leftWristPivot.rotation.x, -0.14)
          rig.leftWristPivot.rotation.z = step(rig.leftWristPivot.rotation.z, 0)
        }
        if (rig.rightWristPivot) {
          rig.rightWristPivot.rotation.x = step(rig.rightWristPivot.rotation.x, 0.16)
          rig.rightWristPivot.rotation.z = step(rig.rightWristPivot.rotation.z, 0)
        }
      }
      if (rig.leftArmPivot) rig.leftArmPivot.rotation.y = step(rig.leftArmPivot.rotation.y, 0)
      if (rig.rightArmPivot) rig.rightArmPivot.rotation.y = step(rig.rightArmPivot.rotation.y, 0)
      if (rig.leftElbowPivot) {
        rig.leftElbowPivot.rotation.y = step(rig.leftElbowPivot.rotation.y, 0)
        rig.leftElbowPivot.rotation.z = step(rig.leftElbowPivot.rotation.z, 0)
      }
      if (rig.rightElbowPivot) {
        rig.rightElbowPivot.rotation.y = step(rig.rightElbowPivot.rotation.y, 0)
        rig.rightElbowPivot.rotation.z = step(rig.rightElbowPivot.rotation.z, 0)
      }
      if (rig.leftWristPivot) rig.leftWristPivot.rotation.y = step(rig.leftWristPivot.rotation.y, 0)
      if (rig.rightWristPivot) rig.rightWristPivot.rotation.y = step(rig.rightWristPivot.rotation.y, 0)
      return
    }

    if (this.type === ENEMY_TYPES.REVENANT) {
      const sinP = Math.sin(phase)
      const cosP = Math.cos(phase)
      const isChase = this.state === ENEMY_STATES.CHASE
      const isAlert =
        this.state === ENEMY_STATES.INVESTIGATE || this.state === ENEMY_STATES.SEARCH
      const hipY = rig.restPose?.hipHeight ?? 1.05

      // Tall looming forward apparition glide (-Z: torso/neck rx < 0, head rx > 0)
      if (rig.upperBodyPivot) {
        const targetY =
          hipY +
          Math.sin(this.hoverPhase * (isChase ? 2.2 : 1.35)) *
            (isChase ? 0.048 : 0.032) *
            motionScale
        rig.upperBodyPivot.position.y = step(rig.upperBodyPivot.position.y, targetY)
        rig.upperBodyPivot.rotation.x = step(
          rig.upperBodyPivot.rotation.x,
          isChase ? -0.26 : isAlert ? -0.19 : -0.11
        )
        rig.upperBodyPivot.rotation.y = step(
          rig.upperBodyPivot.rotation.y,
          cosP * (isChase ? 0.075 : 0.045)
        )
        rig.upperBodyPivot.rotation.z = step(
          rig.upperBodyPivot.rotation.z,
          0.035 + sinP * (isChase ? 0.055 : 0.035) * motionScale
        )
      }

      if (rig.neckPivot) {
        rig.neckPivot.rotation.x = step(
          rig.neckPivot.rotation.x,
          isChase ? -0.22 : isAlert ? -0.2 : -0.16
        )
        rig.neckPivot.rotation.y = step(rig.neckPivot.rotation.y, 0)
        rig.neckPivot.rotation.z = step(
          rig.neckPivot.rotation.z,
          -0.095 + Math.sin(this.hoverPhase * 0.9) * 0.04 * motionScale
        )
      }
      if (rig.headPivot) {
        rig.headPivot.rotation.x = step(
          rig.headPivot.rotation.x,
          isChase ? 0.2 : isAlert ? 0.14 : 0.1
        )
        if (this.state !== ENEMY_STATES.SEARCH) {
          rig.headPivot.rotation.y = step(rig.headPivot.rotation.y, 0)
        }
        rig.headPivot.rotation.z = step(
          rig.headPivot.rotation.z,
          0.135 + Math.sin(this.hoverPhase * 1.3 + 0.4) * 0.08 * motionScale
        )
      }

      // Hyper-elongated trailing shadow legs drifting backward (+Z => rx < 0)
      const legTrail = isChase ? -0.34 : isAlert ? -0.26 : -0.22
      if (rig.leftLegPivot) {
        rig.leftLegPivot.rotation.x = step(
          rig.leftLegPivot.rotation.x,
          legTrail + sinP * (amplitude * 0.32)
        )
        rig.leftLegPivot.rotation.z = step(rig.leftLegPivot.rotation.z, -0.04 + cosP * 0.035)
      }
      if (rig.rightLegPivot) {
        rig.rightLegPivot.rotation.x = step(
          rig.rightLegPivot.rotation.x,
          legTrail - sinP * (amplitude * 0.38)
        )
        rig.rightLegPivot.rotation.z = step(rig.rightLegPivot.rotation.z, 0.035 - cosP * 0.035)
      }

      // Elongated arms reaching forward (+rx) & flexing elbows forward (+rx)
      if (isChase) {
        if (rig.leftArmPivot) {
          rig.leftArmPivot.rotation.x = step(rig.leftArmPivot.rotation.x, 0.74 + sinP * 0.22)
          rig.leftArmPivot.rotation.z = step(rig.leftArmPivot.rotation.z, -0.1)
        }
        if (rig.rightArmPivot) {
          rig.rightArmPivot.rotation.x = step(rig.rightArmPivot.rotation.x, 0.78 - sinP * 0.2)
          rig.rightArmPivot.rotation.z = step(rig.rightArmPivot.rotation.z, 0.1)
        }
        if (rig.leftElbowPivot) rig.leftElbowPivot.rotation.x = step(rig.leftElbowPivot.rotation.x, 0.38 + cosP * 0.1)
        if (rig.rightElbowPivot) rig.rightElbowPivot.rotation.x = step(rig.rightElbowPivot.rotation.x, 0.42 - cosP * 0.1)
        if (rig.leftWristPivot) {
          rig.leftWristPivot.rotation.x = step(rig.leftWristPivot.rotation.x, 0.22)
          rig.leftWristPivot.rotation.z = step(rig.leftWristPivot.rotation.z, 0)
        }
        if (rig.rightWristPivot) {
          rig.rightWristPivot.rotation.x = step(rig.rightWristPivot.rotation.x, 0.26)
          rig.rightWristPivot.rotation.z = step(rig.rightWristPivot.rotation.z, 0)
        }
      } else if (isAlert) {
        if (rig.leftArmPivot) {
          rig.leftArmPivot.rotation.x = step(rig.leftArmPivot.rotation.x, 0.34 - sinP * 0.15)
          rig.leftArmPivot.rotation.z = step(rig.leftArmPivot.rotation.z, -0.08)
        }
        if (rig.rightArmPivot) {
          rig.rightArmPivot.rotation.x = step(rig.rightArmPivot.rotation.x, 0.38 + sinP * 0.16)
          rig.rightArmPivot.rotation.z = step(rig.rightArmPivot.rotation.z, 0.09)
        }
        if (rig.leftElbowPivot) rig.leftElbowPivot.rotation.x = step(rig.leftElbowPivot.rotation.x, 0.48)
        if (rig.rightElbowPivot) rig.rightElbowPivot.rotation.x = step(rig.rightElbowPivot.rotation.x, 0.52)
        if (rig.leftWristPivot) {
          rig.leftWristPivot.rotation.x = step(rig.leftWristPivot.rotation.x, 0.14)
          rig.leftWristPivot.rotation.z = step(rig.leftWristPivot.rotation.z, 0)
        }
        if (rig.rightWristPivot) {
          rig.rightWristPivot.rotation.x = step(rig.rightWristPivot.rotation.x, 0.18)
          rig.rightWristPivot.rotation.z = step(rig.rightWristPivot.rotation.z, 0)
        }
      } else {
        if (rig.leftArmPivot) {
          rig.leftArmPivot.rotation.x = step(
            rig.leftArmPivot.rotation.x,
            -0.05 + sinP * (amplitude * 0.4)
          )
          rig.leftArmPivot.rotation.z = step(rig.leftArmPivot.rotation.z, -0.08)
        }
        if (rig.rightArmPivot) {
          rig.rightArmPivot.rotation.x = step(
            rig.rightArmPivot.rotation.x,
            -0.03 - sinP * (amplitude * 0.44)
          )
          rig.rightArmPivot.rotation.z = step(rig.rightArmPivot.rotation.z, 0.09)
        }
        if (rig.leftElbowPivot) rig.leftElbowPivot.rotation.x = step(rig.leftElbowPivot.rotation.x, 0.32 + cosP * 0.08)
        if (rig.rightElbowPivot) rig.rightElbowPivot.rotation.x = step(rig.rightElbowPivot.rotation.x, 0.36 - cosP * 0.08)
        if (rig.leftWristPivot) {
          rig.leftWristPivot.rotation.x = step(rig.leftWristPivot.rotation.x, -0.14)
          rig.leftWristPivot.rotation.z = step(rig.leftWristPivot.rotation.z, 0)
        }
        if (rig.rightWristPivot) {
          rig.rightWristPivot.rotation.x = step(rig.rightWristPivot.rotation.x, -0.16)
          rig.rightWristPivot.rotation.z = step(rig.rightWristPivot.rotation.z, 0)
        }
      }
      if (rig.leftArmPivot) rig.leftArmPivot.rotation.y = step(rig.leftArmPivot.rotation.y, 0)
      if (rig.rightArmPivot) rig.rightArmPivot.rotation.y = step(rig.rightArmPivot.rotation.y, 0)
      if (rig.leftElbowPivot) {
        rig.leftElbowPivot.rotation.y = step(rig.leftElbowPivot.rotation.y, 0)
        rig.leftElbowPivot.rotation.z = step(rig.leftElbowPivot.rotation.z, 0)
      }
      if (rig.rightElbowPivot) {
        rig.rightElbowPivot.rotation.y = step(rig.rightElbowPivot.rotation.y, 0)
        rig.rightElbowPivot.rotation.z = step(rig.rightElbowPivot.rotation.z, 0)
      }
      if (rig.leftWristPivot) rig.leftWristPivot.rotation.y = step(rig.leftWristPivot.rotation.y, 0)
      if (rig.rightWristPivot) rig.rightWristPivot.rotation.y = step(rig.rightWristPivot.rotation.y, 0)
      return
    }

    const sinP = Math.sin(phase)
    if (rig.leftLegPivot) rig.leftLegPivot.rotation.x = step(rig.leftLegPivot.rotation.x, sinP * amplitude)
    if (rig.rightLegPivot) rig.rightLegPivot.rotation.x = step(rig.rightLegPivot.rotation.x, -sinP * amplitude)
    if (rig.leftArmPivot) rig.leftArmPivot.rotation.x = step(rig.leftArmPivot.rotation.x, -sinP * (amplitude * 0.8) + 0.15)
    if (rig.rightArmPivot) rig.rightArmPivot.rotation.x = step(rig.rightArmPivot.rotation.x, sinP * (amplitude * 0.8) + 0.15)
  }

  _dampLimbs(delta) {
    if (this._skipFarVisualArticulation) return
    const rig = this.mesh?.userData?.rig
    if (!rig) return
    const decay = Math.exp(-12 * delta)
    const blend = 1 - Math.exp(-8 * delta)
    const motionScale = this._reducedMotion ? 0.35 : 1.0

    if (this.type === ENEMY_TYPES.WRAITH) {
      const hipY = rig.restPose?.hipHeight ?? 1.08
      const idleWave = Math.sin(this.hoverPhase * 1.1)

      if (rig.upperBodyPivot) {
        const targetY = hipY + idleWave * 0.028 * motionScale
        rig.upperBodyPivot.position.y += (targetY - rig.upperBodyPivot.position.y) * blend
        rig.upperBodyPivot.rotation.x += (-0.08 - rig.upperBodyPivot.rotation.x) * blend
        rig.upperBodyPivot.rotation.y += (0 - rig.upperBodyPivot.rotation.y) * blend
        rig.upperBodyPivot.rotation.z +=
          (Math.sin(this.hoverPhase * 0.5) * 0.025 * motionScale - rig.upperBodyPivot.rotation.z) *
          blend
      }
      if (rig.lowerRobePivot) {
        rig.lowerRobePivot.rotation.x += (-0.06 - rig.lowerRobePivot.rotation.x) * blend
        rig.lowerRobePivot.rotation.z *= decay
      }
      if (rig.neckPivot) {
        rig.neckPivot.rotation.x += (-0.1 - rig.neckPivot.rotation.x) * blend
        rig.neckPivot.rotation.y *= decay
        rig.neckPivot.rotation.z +=
          (Math.sin(this.hoverPhase * 0.6) * 0.08 * motionScale - rig.neckPivot.rotation.z) * blend
      }
      if (rig.headPivot) {
        rig.headPivot.rotation.x +=
          (0.06 + Math.sin(this.hoverPhase * 0.8) * 0.03 * motionScale - rig.headPivot.rotation.x) *
          blend
        rig.headPivot.rotation.z +=
          (Math.sin(this.hoverPhase * 1.05 + 0.6) * 0.11 * motionScale - rig.headPivot.rotation.z) *
          blend
        if (this.state === ENEMY_STATES.IDLE) {
          rig.headPivot.rotation.y +=
            (Math.sin(this.hoverPhase * 0.45) * 0.14 * motionScale - rig.headPivot.rotation.y) *
            blend
        } else if (this.state !== ENEMY_STATES.SEARCH) {
          rig.headPivot.rotation.y += (0 - rig.headPivot.rotation.y) * blend
        }
      }
      if (rig.leftLegPivot) {
        rig.leftLegPivot.rotation.x +=
          (-0.04 + idleWave * 0.05 * motionScale - rig.leftLegPivot.rotation.x) * blend
        rig.leftLegPivot.rotation.z *= decay
      }
      if (rig.rightLegPivot) {
        rig.rightLegPivot.rotation.x +=
          (-0.04 - idleWave * 0.05 * motionScale - rig.rightLegPivot.rotation.x) * blend
        rig.rightLegPivot.rotation.z *= decay
      }
      const targetArmX = 0.08 + Math.sin(this.hoverPhase * 0.8) * 0.04 * motionScale
      if (rig.leftArmPivot) {
        rig.leftArmPivot.rotation.x += (targetArmX - rig.leftArmPivot.rotation.x) * blend
        rig.leftArmPivot.rotation.y *= decay
        rig.leftArmPivot.rotation.z += (-0.06 - rig.leftArmPivot.rotation.z) * blend
      }
      if (rig.rightArmPivot) {
        rig.rightArmPivot.rotation.x += (targetArmX - rig.rightArmPivot.rotation.x) * blend
        rig.rightArmPivot.rotation.y *= decay
        rig.rightArmPivot.rotation.z += (0.06 - rig.rightArmPivot.rotation.z) * blend
      }
      if (rig.leftElbowPivot) {
        rig.leftElbowPivot.rotation.x += (0.36 - rig.leftElbowPivot.rotation.x) * blend
        rig.leftElbowPivot.rotation.y *= decay
        rig.leftElbowPivot.rotation.z *= decay
      }
      if (rig.rightElbowPivot) {
        rig.rightElbowPivot.rotation.x += (0.38 - rig.rightElbowPivot.rotation.x) * blend
        rig.rightElbowPivot.rotation.y *= decay
        rig.rightElbowPivot.rotation.z *= decay
      }
      if (rig.leftWristPivot) {
        const lWrTargetX = -0.16 + Math.sin(this.hoverPhase * 1.3 + 0.4) * 0.055 * motionScale
        const lWrTargetZ = Math.cos(this.hoverPhase * 0.95) * 0.048 * motionScale
        rig.leftWristPivot.rotation.x += (lWrTargetX - rig.leftWristPivot.rotation.x) * blend
        rig.leftWristPivot.rotation.y *= decay
        rig.leftWristPivot.rotation.z += (lWrTargetZ - rig.leftWristPivot.rotation.z) * blend
      }
      if (rig.rightWristPivot) {
        const rWrTargetX = -0.2 + Math.cos(this.hoverPhase * 1.55 + 1.1) * 0.065 * motionScale
        const rWrTargetZ = -Math.sin(this.hoverPhase * 1.15 + 0.6) * 0.055 * motionScale
        rig.rightWristPivot.rotation.x += (rWrTargetX - rig.rightWristPivot.rotation.x) * blend
        rig.rightWristPivot.rotation.y *= decay
        rig.rightWristPivot.rotation.z += (rWrTargetZ - rig.rightWristPivot.rotation.z) * blend
      }
      return
    }

    if (this.type === ENEMY_TYPES.PHANTOM) {
      const hipY = rig.restPose?.hipHeight ?? 0.948
      const twitch = Math.sin(this.hoverPhase * 1.15) * motionScale

      if (rig.upperBodyPivot) {
        const targetY = hipY + Math.sin(this.hoverPhase * 0.7) * 0.008 * motionScale
        rig.upperBodyPivot.position.y += (targetY - rig.upperBodyPivot.position.y) * blend
        rig.upperBodyPivot.rotation.x += (-0.14 - rig.upperBodyPivot.rotation.x) * blend
        rig.upperBodyPivot.rotation.y += (0.05 - rig.upperBodyPivot.rotation.y) * blend
        rig.upperBodyPivot.rotation.z +=
          (-0.055 + Math.sin(this.hoverPhase * 0.65) * 0.015 * motionScale - rig.upperBodyPivot.rotation.z) *
          blend
      }
      if (rig.neckPivot) {
        rig.neckPivot.rotation.x += (-0.12 - rig.neckPivot.rotation.x) * blend
        rig.neckPivot.rotation.y += (-0.03 - rig.neckPivot.rotation.y) * blend
        rig.neckPivot.rotation.z += (0.085 - rig.neckPivot.rotation.z) * blend
      }
      if (rig.headPivot) {
        rig.headPivot.rotation.x += (0.1 + twitch * 0.03 - rig.headPivot.rotation.x) * blend
        rig.headPivot.rotation.z +=
          (-0.11 + Math.sin(this.hoverPhase * 0.75 + 0.5) * 0.05 * motionScale - rig.headPivot.rotation.z) *
          blend
        if (this.state === ENEMY_STATES.IDLE) {
          rig.headPivot.rotation.y +=
            (Math.sin(this.hoverPhase * 0.52) * 0.18 * motionScale - rig.headPivot.rotation.y) *
            blend
        } else if (this.state !== ENEMY_STATES.SEARCH) {
          rig.headPivot.rotation.y += (0 - rig.headPivot.rotation.y) * blend
        }
      }
      if (rig.leftLegPivot) {
        rig.leftLegPivot.rotation.x += (-0.06 - rig.leftLegPivot.rotation.x) * blend
        rig.leftLegPivot.rotation.z += (-0.04 - rig.leftLegPivot.rotation.z) * blend
      }
      if (rig.rightLegPivot) {
        rig.rightLegPivot.rotation.x += (0.04 - rig.rightLegPivot.rotation.x) * blend
        rig.rightLegPivot.rotation.z += (0.025 - rig.rightLegPivot.rotation.z) * blend
      }
      if (rig.leftKneePivot) {
        rig.leftKneePivot.rotation.x += (-0.14 - rig.leftKneePivot.rotation.x) * blend
      }
      if (rig.rightKneePivot) {
        rig.rightKneePivot.rotation.x += (-0.08 - rig.rightKneePivot.rotation.x) * blend
      }
      if (rig.leftArmPivot) {
        rig.leftArmPivot.rotation.x += (-0.06 + twitch * 0.03 - rig.leftArmPivot.rotation.x) * blend
        rig.leftArmPivot.rotation.y *= decay
        rig.leftArmPivot.rotation.z += (-0.06 - rig.leftArmPivot.rotation.z) * blend
      }
      if (rig.rightArmPivot) {
        rig.rightArmPivot.rotation.x +=
          (0.14 - twitch * 0.03 - rig.rightArmPivot.rotation.x) * blend
        rig.rightArmPivot.rotation.y *= decay
        rig.rightArmPivot.rotation.z += (0.06 - rig.rightArmPivot.rotation.z) * blend
      }
      if (rig.leftElbowPivot) {
        rig.leftElbowPivot.rotation.x += (0.24 - rig.leftElbowPivot.rotation.x) * blend
        rig.leftElbowPivot.rotation.y *= decay
        rig.leftElbowPivot.rotation.z *= decay
      }
      if (rig.rightElbowPivot) {
        rig.rightElbowPivot.rotation.x += (0.58 - rig.rightElbowPivot.rotation.x) * blend
        rig.rightElbowPivot.rotation.y *= decay
        rig.rightElbowPivot.rotation.z *= decay
      }
      if (rig.leftWristPivot) {
        rig.leftWristPivot.rotation.x += (-0.14 - rig.leftWristPivot.rotation.x) * blend
        rig.leftWristPivot.rotation.y *= decay
        rig.leftWristPivot.rotation.z *= decay
      }
      if (rig.rightWristPivot) {
        rig.rightWristPivot.rotation.x += (0.12 - rig.rightWristPivot.rotation.x) * blend
        rig.rightWristPivot.rotation.y *= decay
        rig.rightWristPivot.rotation.z *= decay
      }
      return
    }

    if (this.type === ENEMY_TYPES.REVENANT) {
      const hipY = rig.restPose?.hipHeight ?? 1.05
      const hoverWave = Math.sin(this.hoverPhase * 1.15) * motionScale

      if (rig.upperBodyPivot) {
        const targetY = hipY + hoverWave * 0.032
        rig.upperBodyPivot.position.y += (targetY - rig.upperBodyPivot.position.y) * blend
        rig.upperBodyPivot.rotation.x += (-0.11 - rig.upperBodyPivot.rotation.x) * blend
        rig.upperBodyPivot.rotation.y += (0 - rig.upperBodyPivot.rotation.y) * blend
        rig.upperBodyPivot.rotation.z +=
          (0.035 + Math.sin(this.hoverPhase * 0.65) * 0.025 * motionScale - rig.upperBodyPivot.rotation.z) *
          blend
      }
      if (rig.neckPivot) {
        rig.neckPivot.rotation.x += (-0.16 - rig.neckPivot.rotation.x) * blend
        rig.neckPivot.rotation.y *= decay
        rig.neckPivot.rotation.z +=
          (-0.095 + Math.sin(this.hoverPhase * 0.75) * 0.035 * motionScale - rig.neckPivot.rotation.z) *
          blend
      }
      if (rig.headPivot) {
        rig.headPivot.rotation.x +=
          (0.1 + Math.sin(this.hoverPhase * 0.85) * 0.035 * motionScale - rig.headPivot.rotation.x) *
          blend
        rig.headPivot.rotation.z +=
          (0.135 + Math.sin(this.hoverPhase * 1.1 + 0.5) * 0.07 * motionScale - rig.headPivot.rotation.z) *
          blend
        if (this.state === ENEMY_STATES.IDLE) {
          rig.headPivot.rotation.y +=
            (Math.sin(this.hoverPhase * 0.42) * 0.15 * motionScale - rig.headPivot.rotation.y) *
            blend
        } else if (this.state !== ENEMY_STATES.SEARCH) {
          rig.headPivot.rotation.y += (0 - rig.headPivot.rotation.y) * blend
        }
      }
      if (rig.leftLegPivot) {
        rig.leftLegPivot.rotation.x += (-0.04 + hoverWave * 0.05 - rig.leftLegPivot.rotation.x) * blend
        rig.leftLegPivot.rotation.z += (-0.04 - rig.leftLegPivot.rotation.z) * blend
      }
      if (rig.rightLegPivot) {
        rig.rightLegPivot.rotation.x += (-0.04 - hoverWave * 0.05 - rig.rightLegPivot.rotation.x) * blend
        rig.rightLegPivot.rotation.z += (0.035 - rig.rightLegPivot.rotation.z) * blend
      }
      const idleArmX = 0.08 + Math.sin(this.hoverPhase * 0.75) * 0.04 * motionScale
      if (rig.leftArmPivot) {
        rig.leftArmPivot.rotation.x += (idleArmX - rig.leftArmPivot.rotation.x) * blend
        rig.leftArmPivot.rotation.y *= decay
        rig.leftArmPivot.rotation.z += (-0.08 - rig.leftArmPivot.rotation.z) * blend
      }
      if (rig.rightArmPivot) {
        rig.rightArmPivot.rotation.x += (idleArmX - rig.rightArmPivot.rotation.x) * blend
        rig.rightArmPivot.rotation.y *= decay
        rig.rightArmPivot.rotation.z += (0.09 - rig.rightArmPivot.rotation.z) * blend
      }
      if (rig.leftElbowPivot) {
        rig.leftElbowPivot.rotation.x += (0.3 - rig.leftElbowPivot.rotation.x) * blend
        rig.leftElbowPivot.rotation.y *= decay
        rig.leftElbowPivot.rotation.z *= decay
      }
      if (rig.rightElbowPivot) {
        rig.rightElbowPivot.rotation.x += (0.32 - rig.rightElbowPivot.rotation.x) * blend
        rig.rightElbowPivot.rotation.y *= decay
        rig.rightElbowPivot.rotation.z *= decay
      }
      if (rig.leftWristPivot) {
        rig.leftWristPivot.rotation.x += (-0.14 - rig.leftWristPivot.rotation.x) * blend
        rig.leftWristPivot.rotation.y *= decay
        rig.leftWristPivot.rotation.z *= decay
      }
      if (rig.rightWristPivot) {
        rig.rightWristPivot.rotation.x += (-0.16 - rig.rightWristPivot.rotation.x) * blend
        rig.rightWristPivot.rotation.y *= decay
        rig.rightWristPivot.rotation.z *= decay
      }

      return
    }

    if (rig.leftLegPivot) rig.leftLegPivot.rotation.x *= decay
    if (rig.rightLegPivot) rig.rightLegPivot.rotation.x *= decay
    if (rig.leftArmPivot) rig.leftArmPivot.rotation.x *= decay
    if (rig.rightArmPivot) rig.rightArmPivot.rotation.x *= decay
  }

  _captureAttackStartPose() {
    const rig = this.mesh?.userData?.rig
    const p = this._attackStartPose
    if (!rig || !p) return

    p.upperY = rig.upperBodyPivot?.position?.y ?? rig.restPose?.hipHeight ?? 1.0
    p.uRx = rig.upperBodyPivot?.rotation?.x ?? 0
    p.uRy = rig.upperBodyPivot?.rotation?.y ?? 0
    p.uRz = rig.upperBodyPivot?.rotation?.z ?? 0
    p.lowerRobeRx = rig.lowerRobePivot?.rotation?.x ?? 0
    p.lowerRobeRz = rig.lowerRobePivot?.rotation?.z ?? 0
    p.nRx = rig.neckPivot?.rotation?.x ?? 0
    p.nRy = rig.neckPivot?.rotation?.y ?? 0
    p.nRz = rig.neckPivot?.rotation?.z ?? 0
    p.hRx = rig.headPivot?.rotation?.x ?? 0
    p.hRy = rig.headPivot?.rotation?.y ?? 0
    p.hRz = rig.headPivot?.rotation?.z ?? 0
    p.lArmRx = rig.leftArmPivot?.rotation?.x ?? 0
    p.lArmRy = rig.leftArmPivot?.rotation?.y ?? 0
    p.lArmRz = rig.leftArmPivot?.rotation?.z ?? 0
    p.rArmRx = rig.rightArmPivot?.rotation?.x ?? 0
    p.rArmRy = rig.rightArmPivot?.rotation?.y ?? 0
    p.rArmRz = rig.rightArmPivot?.rotation?.z ?? 0
    p.lElbRx = rig.leftElbowPivot?.rotation?.x ?? 0
    p.lElbRy = rig.leftElbowPivot?.rotation?.y ?? 0
    p.lElbRz = rig.leftElbowPivot?.rotation?.z ?? 0
    p.rElbRx = rig.rightElbowPivot?.rotation?.x ?? 0
    p.rElbRy = rig.rightElbowPivot?.rotation?.y ?? 0
    p.rElbRz = rig.rightElbowPivot?.rotation?.z ?? 0
    p.lWrRx = rig.leftWristPivot?.rotation?.x ?? 0
    p.lWrRy = rig.leftWristPivot?.rotation?.y ?? 0
    p.lWrRz = rig.leftWristPivot?.rotation?.z ?? 0
    p.rWrRx = rig.rightWristPivot?.rotation?.x ?? 0
    p.rWrRy = rig.rightWristPivot?.rotation?.y ?? 0
    p.rWrRz = rig.rightWristPivot?.rotation?.z ?? 0
    p.lLegRx = rig.leftLegPivot?.rotation?.x ?? 0
    p.lLegRz = rig.leftLegPivot?.rotation?.z ?? 0
    p.rLegRx = rig.rightLegPivot?.rotation?.x ?? 0
    p.rLegRz = rig.rightLegPivot?.rotation?.z ?? 0
    p.lKneeRx = rig.leftKneePivot?.rotation?.x ?? 0
    p.rKneeRx = rig.rightKneePivot?.rotation?.x ?? 0
  }

  _enterAttackState(playerContext = null) {
    this.state = ENEMY_STATES.ATTACK
    this.attackTimer = 0
    this.hasDealtDamageInAttack = false
    this.currentPathWaypoints = []
    this.currentPathIndex = 0
    this._stuckTimer = 0
    this._stuckRecoveryTimer = 0
    this._chaseStuckCount = 0
    this.awareness = 1.0
    this.loseSightTimer = Math.max(
      this.loseSightTimer || 0,
      this.config.loseSightDuration || 2.0
    )
    this._postAttackThreatTimer = Math.max(this._postAttackThreatTimer || 0, 3.0)
    if (playerContext?.playerWorldPos) {
      this.lastKnownPlayerPos = { ...playerContext.playerWorldPos }
      this.lastKnownPlayerCell = playerContext.playerGridCell
        ? { ...playerContext.playerGridCell }
        : worldToGrid(playerContext.playerWorldPos.x, playerContext.playerWorldPos.z, this.maze)
    }
    this._selectAttackVariation()
    this._captureAttackStartPose()
  }

  /**
   * Articulates arms, torso, neck, head, legs, and claws using the locked active attack variation.
   * Aligns peak strike impact with attackHitDelay / attackDuration and enforces smooth entry & clean bounds.
   */
  _animateAttack(progress) {
    const rig = this.mesh?.userData?.rig
    if (!rig) return

    const sp = this._attackStartPose
    const variations = getAttackVariationsForEnemyType(this.type)
    const variation =
      this._activeAttackVariation && this._activeAttackVariation.enemyType === this.type
        ? this._activeAttackVariation
        : variations[0]
    const basePose =
      ARCHETYPE_REST_ATTACK_POSES[this.type] || ARCHETYPE_REST_ATTACK_POSES[ENEMY_TYPES.WRAITH]
    const duration = Math.max(0.01, Number(this.config?.attackDuration) || 0.8)
    const hitDelay = Math.max(0, Number(this.config?.attackHitDelay) || duration * 0.5)
    const hitProgress = hitDelay / duration

    const pose = this._attackPoseScratch
    evaluateAttackVariationPose(pose, basePose, variation, progress, hitProgress)

    const defaultHipY =
      this.type === ENEMY_TYPES.PHANTOM
        ? 0.948
        : this.type === ENEMY_TYPES.REVENANT
          ? 1.05
          : 1.08
    const hipY = rig.restPose?.hipHeight ?? defaultHipY
    const targetUpperY = hipY + pose.uYOffset

    const entryRatio = Math.min(1, Math.max(0, progress / 0.14))
    const entryBlend = entryRatio * entryRatio * (3 - 2 * entryRatio)
    const mixStart = (startVal, targetVal) =>
      progress < 0.14 ? startVal + (targetVal - startVal) * entryBlend : targetVal

    if (rig.upperBodyPivot) {
      rig.upperBodyPivot.position.y = mixStart(sp.upperY, targetUpperY)
      rig.upperBodyPivot.rotation.x = mixStart(sp.uRx, pose.uRx)
      rig.upperBodyPivot.rotation.y = mixStart(sp.uRy, pose.uRy)
      rig.upperBodyPivot.rotation.z = mixStart(sp.uRz, pose.uRz)
    }
    if (rig.lowerRobePivot) {
      rig.lowerRobePivot.rotation.x = mixStart(sp.lowerRobeRx, pose.lowerRobeRx)
      rig.lowerRobePivot.rotation.z = mixStart(sp.lowerRobeRz, pose.lowerRobeRz)
    }
    if (rig.neckPivot) {
      rig.neckPivot.rotation.x = mixStart(sp.nRx, pose.nRx)
      rig.neckPivot.rotation.y = mixStart(sp.nRy, pose.nRy)
      rig.neckPivot.rotation.z = mixStart(sp.nRz, pose.nRz)
    }
    if (rig.headPivot) {
      rig.headPivot.rotation.x = mixStart(sp.hRx, pose.hRx)
      rig.headPivot.rotation.y = mixStart(sp.hRy, pose.hRy)
      rig.headPivot.rotation.z = mixStart(sp.hRz, pose.hRz)
    }
    if (rig.leftArmPivot) {
      rig.leftArmPivot.rotation.x = mixStart(sp.lArmRx, pose.lArmRx)
      rig.leftArmPivot.rotation.y = mixStart(sp.lArmRy, pose.lArmRy)
      rig.leftArmPivot.rotation.z = mixStart(sp.lArmRz, pose.lArmRz)
    }
    if (rig.rightArmPivot) {
      rig.rightArmPivot.rotation.x = mixStart(sp.rArmRx, pose.rArmRx)
      rig.rightArmPivot.rotation.y = mixStart(sp.rArmRy, pose.rArmRy)
      rig.rightArmPivot.rotation.z = mixStart(sp.rArmRz, pose.rArmRz)
    }
    if (rig.leftElbowPivot) {
      rig.leftElbowPivot.rotation.x = mixStart(sp.lElbRx, pose.lElbRx)
      rig.leftElbowPivot.rotation.y = mixStart(sp.lElbRy, pose.lElbRy)
      rig.leftElbowPivot.rotation.z = mixStart(sp.lElbRz, pose.lElbRz)
    }
    if (rig.rightElbowPivot) {
      rig.rightElbowPivot.rotation.x = mixStart(sp.rElbRx, pose.rElbRx)
      rig.rightElbowPivot.rotation.y = mixStart(sp.rElbRy, pose.rElbRy)
      rig.rightElbowPivot.rotation.z = mixStart(sp.rElbRz, pose.rElbRz)
    }
    if (rig.leftWristPivot) {
      rig.leftWristPivot.rotation.x = mixStart(sp.lWrRx, pose.lWrRx)
      rig.leftWristPivot.rotation.y = mixStart(sp.lWrRy, pose.lWrRy)
      rig.leftWristPivot.rotation.z = mixStart(sp.lWrRz, pose.lWrRz)
    }
    if (rig.rightWristPivot) {
      rig.rightWristPivot.rotation.x = mixStart(sp.rWrRx, pose.rWrRx)
      rig.rightWristPivot.rotation.y = mixStart(sp.rWrRy, pose.rWrRy)
      rig.rightWristPivot.rotation.z = mixStart(sp.rWrRz, pose.rWrRz)
    }
    if (rig.leftLegPivot) {
      rig.leftLegPivot.rotation.x = mixStart(sp.lLegRx, pose.lLegRx)
      rig.leftLegPivot.rotation.z = mixStart(sp.lLegRz, pose.lLegRz)
    }
    if (rig.rightLegPivot) {
      rig.rightLegPivot.rotation.x = mixStart(sp.rLegRx, pose.rLegRx)
      rig.rightLegPivot.rotation.z = mixStart(sp.rLegRz, pose.rLegRz)
    }
    if (rig.leftKneePivot) {
      rig.leftKneePivot.rotation.x = Math.min(0, mixStart(sp.lKneeRx, pose.lKneeRx))
    }
    if (rig.rightKneePivot) {
      rig.rightKneePivot.rotation.x = Math.min(0, mixStart(sp.rKneeRx, pose.rKneeRx))
    }
  }

  /**
   * Main per-frame AI update loop. Handles states, transitions, perception, navigation, and attacks.
   */
  update(delta = 0, playerContext = null, runtimeOptions = null) {
    if (this.isDisposed || !this.maze || !Number.isFinite(delta) || delta <= 0) {
      return null
    }

    if (runtimeOptions) {
      if (
        typeof runtimeOptions.particlesEnabled === 'boolean' &&
        runtimeOptions.particlesEnabled !== this._particlesEnabled
      ) {
        this.setParticlesEnabled(runtimeOptions.particlesEnabled)
      }
      if (
        typeof runtimeOptions.reducedMotion === 'boolean' &&
        runtimeOptions.reducedMotion !== this._reducedMotion
      ) {
        this.setReducedMotion(runtimeOptions.reducedMotion)
      }
    }

    let distToPlayer = Infinity
    if (playerContext?.playerWorldPos) {
      const dx = playerContext.playerWorldPos.x - this.worldPos.x
      const dz = playerContext.playerWorldPos.z - this.worldPos.z
      distToPlayer = Math.hypot(dx, dz)
    }

    const activeEffects = playerContext?.activeEffects || null
    const timeFragmentSlowed =
      Boolean(playerContext?.playerWorldPos) &&
      (activeEffects?.timeFragmentRemainingMs || 0) > 0 &&
      distToPlayer <= TIME_FRAGMENT_RADIUS_TILES * CELL_SIZE
    this.isTimeSlowed = timeFragmentSlowed
    this.speedMultiplier = timeFragmentSlowed ? TIME_FRAGMENT_SPEED_MULTIPLIER : 1.0
    const attackTimeScale = this.isTimeSlowed ? Math.max(0.25, this.speedMultiplier) : 1.0
    const scaledDelta = delta * attackTimeScale

    this._hasLiveUpdate = true
    this.isMovingThisFrame = false

    const watchersEyeRevealedEarly =
      Boolean(playerContext?.playerWorldPos) &&
      (activeEffects?.watchersEyeRemainingMs || 0) > 0 &&
      distToPlayer <= WATCHERS_EYE_RADIUS_TILES * CELL_SIZE

    if (this.state === ENEMY_STATES.INCAPACITATED) {
      this.setWatchersEyeReveal(watchersEyeRevealedEarly, this._spectralTime)
      this.awareness = 0
      this.loseSightTimer = 0
      this.isStunned = false
      this.stunTimer = 0
      this.incapacitationTimer = Math.max(0, this.incapacitationTimer - delta)
      this._incapElapsed += delta

      if (this.incapacitationTimer <= 0) {
        this._recoverFromIncapacitation()
        return {
          attackHit: null,
          state: this.state,
          enemyType: this.type,
          worldPos: { ...this.worldPos },
          isStunned: false,
          isIncapacitated: false,
          recoveredFromIncapacitation: true,
          isTimeSlowed: this.isTimeSlowed,
          speedMultiplier: this.speedMultiplier,
          isWatchersEyeRevealed: this.isWatchersEyeRevealed,
        }
      }

      this._animateIncapacitated()
      updateEnemyVisualState(this.mesh, this.state, {
        incapacitated: true,
        stunned: false,
        slowed: this.isTimeSlowed,
      })
      this._skipFarVisualArticulation = false

      return {
        attackHit: null,
        state: this.state,
        enemyType: this.type,
        worldPos: { ...this.worldPos },
        isStunned: false,
        isIncapacitated: true,
        incapacitationRemaining: this.incapacitationTimer,
        isTimeSlowed: this.isTimeSlowed,
        speedMultiplier: this.speedMultiplier,
        isWatchersEyeRevealed: this.isWatchersEyeRevealed,
      }
    }

    const motionScale = this._reducedMotion ? 0.35 : 1.0
    this.hoverPhase = (this.hoverPhase + delta * 2.1 * motionScale * attackTimeScale) % (Math.PI * 2)
    this.repathCooldown -= delta
    this.attackCooldownTimer = Math.max(0, this.attackCooldownTimer - delta * attackTimeScale)
    this._stuckRecoveryTimer = Math.max(0, this._stuckRecoveryTimer - scaledDelta)
    this._postAttackThreatTimer = Math.max(0, this._postAttackThreatTimer - scaledDelta)
    this._postExitThreatTimer = Math.max(0, this._postExitThreatTimer - scaledDelta)

    const disp = Math.hypot(this.worldPos.x - this._lastWorldPos.x, this.worldPos.z - this._lastWorldPos.z)
    const isMovingState =
      (this.state === ENEMY_STATES.CHASE ||
        this.state === ENEMY_STATES.INVESTIGATE ||
        this.state === ENEMY_STATES.PATROL) &&
      !this.isStunned &&
      this.stunTimer <= 0 &&
      this.state !== ENEMY_STATES.ATTACK &&
      this.state !== ENEMY_STATES.IDLE &&
      this.state !== ENEMY_STATES.SEARCH

    const perception = this._checkPerception(playerContext)
    if (!playerContext?.soundEvent && !perception.canHear) {
      this._lastInvestigatedSoundEvent = null
      this._lastInvestigatedSoundKey = null
    }
    const isHidden = perception.isHidden
    const ignoreCompromisedSpotId =
      perception.spotCompromised && playerContext?.hidingSpot?.spotId
        ? playerContext.hidingSpot.spotId
        : null
    const effectiveAttackRange =
      this.type === ENEMY_TYPES.REVENANT && perception.spotCompromised
        ? this.config.attackRange + 0.65
        : this.config.attackRange

    // Only suppress stuck detection when actively holding melee stance inside effectiveAttackRange
    // during attack cooldown with direct LOS. When outside effectiveAttackRange (trying to close
    // distance around a prop or corner for the next strike), stuck recovery must remain active.
    const isCloseCombatEngagement = Boolean(
      (this.type === ENEMY_TYPES.WRAITH ||
        this.type === ENEMY_TYPES.PHANTOM ||
        this.type === ENEMY_TYPES.REVENANT) &&
        this.state === ENEMY_STATES.CHASE &&
        (this.type !== ENEMY_TYPES.REVENANT || !isHidden) &&
        distToPlayer <= effectiveAttackRange &&
        this.attackCooldownTimer > 0 &&
        (!playerContext?.playerWorldPos ||
          ((this.type !== ENEMY_TYPES.REVENANT ||
            this._isWithinVerticalAwareness(playerContext.playerWorldPos)) &&
            checkLineOfSight(this.worldPos, playerContext.playerWorldPos, this.maze) &&
            ((this.type !== ENEMY_TYPES.PHANTOM && this.type !== ENEMY_TYPES.REVENANT) ||
              !this.maze?.propColliders ||
              hasUnobstructedPropLineOfSight(
                this.worldPos.x,
                this.worldPos.z,
                playerContext.playerWorldPos.x,
                playerContext.playerWorldPos.z,
                this.maze.propColliders,
                ignoreCompromisedSpotId
                  ? { ignoreOwnerId: ignoreCompromisedSpotId, includeEnemyOnly: true }
                  : { includeEnemyOnly: true }
              ))))
    )

    const hasActiveMovementPath =
      this.currentPathWaypoints.length > 0 &&
      this.currentPathIndex < this.currentPathWaypoints.length

    if (isCloseCombatEngagement) {
      this._stuckTimer = 0
      this._stuckAnchorTimer = 0
      this._stuckAnchorPos.x = this.worldPos.x
      this._stuckAnchorPos.z = this.worldPos.z
    } else if (isMovingState) {
      // Rolling net-displacement check catches oscillation/vibration that fools per-frame disp checks
      // Only runs while actively traversing a waypoint path (not while waiting at arrived target).
      let oscillatingInPlace = false
      if (hasActiveMovementPath) {
        this._stuckAnchorTimer += scaledDelta
        if (this._stuckAnchorTimer >= 0.45) {
          const netDisp = Math.hypot(
            this.worldPos.x - this._stuckAnchorPos.x,
            this.worldPos.z - this._stuckAnchorPos.z
          )
          if (netDisp < 0.22) {
            oscillatingInPlace = true
            this._stuckTimer += this._stuckAnchorTimer
            this._avoidanceSide = this._avoidanceSide !== 0 ? -this._avoidanceSide : 1
            this._avoidanceSideTimer = 0.75
            this.currentPathWaypoints = []
            this.currentPathIndex = 0
            this._needsImmediateRepath = true
            this.repathCooldown = 0
          }
          this._stuckAnchorPos.x = this.worldPos.x
          this._stuckAnchorPos.z = this.worldPos.z
          this._stuckAnchorTimer = 0
        }
      } else {
        this._stuckAnchorTimer = 0
        this._stuckAnchorPos.x = this.worldPos.x
        this._stuckAnchorPos.z = this.worldPos.z
      }

      if (disp < 0.04 * scaledDelta || oscillatingInPlace) {
        if (!oscillatingInPlace) {
          this._stuckTimer += scaledDelta
        }
        // Stage 1 (0.5s): Reassess target & request immediate repath
        if (this._stuckTimer >= 0.5 && this._stuckTimer < 1.0) {
          this._needsImmediateRepath = true
          this.repathCooldown = 0
        }
        // Stage 2 (1.0s): Reorient & clear stale waypoints
        else if (this._stuckTimer >= 1.0 && this._stuckTimer < 1.8) {
          this.currentPathWaypoints = []
          this.currentPathIndex = 0
          this._needsImmediateRepath = true
          this.repathCooldown = 0
        }
        // Stage 3 (1.8s): Fallback & resume alternative state
        else if (this._stuckTimer >= 1.8) {
          this._stuckTimer = 0
          this.currentPathWaypoints = []
          this.currentPathIndex = 0
          this._needsImmediateRepath = true
          this.repathCooldown = 0
          this._avoidanceSide = this._avoidanceSide !== 0 ? -this._avoidanceSide : 1
          this._avoidanceSideTimer = 0.85

          const isStuckHiddenPre = isHidden
          let revenantConeLOS = false
          if (
            this.type === ENEMY_TYPES.REVENANT &&
            !isStuckHiddenPre &&
            playerContext?.playerWorldPos &&
            distToPlayer <= 4.8 &&
            distToPlayer > 1e-5 &&
            this._isWithinVerticalAwareness(playerContext.playerWorldPos) &&
            this._hasClearRevenantVisionLOS(playerContext.playerWorldPos, ignoreCompromisedSpotId)
          ) {
            const lookYawPre = this._getPerceptionLookYaw()
            const fX = -Math.sin(lookYawPre)
            const fZ = -Math.cos(lookYawPre)
            const dotPre =
              (fX * (playerContext.playerWorldPos.x - this.worldPos.x) +
                fZ * (playerContext.playerWorldPos.z - this.worldPos.z)) /
              distToPlayer
            revenantConeLOS = dotPre >= Math.cos(this.config.visionFov / 2)
          }
          const revenantVisibleClosePlayer = Boolean(
            this.type === ENEMY_TYPES.REVENANT &&
              !isStuckHiddenPre &&
              (this._canRevenantCloseSense(playerContext, distToPlayer, isStuckHiddenPre) ||
                revenantConeLOS)
          )

          if (this.state === ENEMY_STATES.CHASE) {
            if (!revenantVisibleClosePlayer) {
              this.state = ENEMY_STATES.INVESTIGATE
              this.investigateTarget = this.lastKnownPlayerCell || this.getGridCell()
              this._stuckRecoveryTimer = 2.0
            }
          } else if (this.state === ENEMY_STATES.INVESTIGATE) {
            if (!revenantVisibleClosePlayer) {
              this.state = ENEMY_STATES.SEARCH
              this.searchTimer = this.config.searchDuration
            }
          } else if (this.state === ENEMY_STATES.PATROL && this.patrolRoute.length > 0) {
            this.currentPatrolIndex = (this.currentPatrolIndex + 1) % this.patrolRoute.length
          }
        }
      } else {
        this._stuckTimer = Math.max(0, this._stuckTimer - scaledDelta * 1.5)
      }
    } else {
      this._stuckTimer = 0
      this._stuckAnchorTimer = 0
      this._stuckAnchorPos.x = this.worldPos.x
      this._stuckAnchorPos.z = this.worldPos.z
    }
    this._lastWorldPos.x = this.worldPos.x
    this._lastWorldPos.z = this.worldPos.z

    this._skipFarVisualArticulation =
      Boolean(playerContext?.playerWorldPos) &&
      distToPlayer > 34 &&
      this.state !== ENEMY_STATES.ATTACK &&
      this.state !== ENEMY_STATES.CHASE

    if (this.type === ENEMY_TYPES.REVENANT) {
      const isChaseState =
        this.state === ENEMY_STATES.CHASE || this.state === ENEMY_STATES.ATTACK
      const isAlertState =
        this.state === ENEMY_STATES.INVESTIGATE || this.state === ENEMY_STATES.SEARCH
      if (!this._skipFarVisualArticulation) {
        this._updateRevenantSpectralEffects(
          isChaseState,
          isAlertState,
          delta,
          attackTimeScale,
          this.stunTimer > 0
        )
      } else {
        this._spectralTime =
          (this._spectralTime + delta * attackTimeScale * (this._reducedMotion ? 0.3 : 1.0)) % 1000
      }
    } else {
      this._spectralTime = (this._spectralTime + delta * attackTimeScale) % 1000
    }

    const watchersEyeRevealed =
      Boolean(playerContext?.playerWorldPos) &&
      (activeEffects?.watchersEyeRemainingMs || 0) > 0 &&
      distToPlayer <= WATCHERS_EYE_RADIUS_TILES * CELL_SIZE
    this.setWatchersEyeReveal(watchersEyeRevealed, this._spectralTime)

    // Echo Pulse stun freezes movement and interrupts attacks cleanly without corrupting state machine
    if (this.stunTimer > 0) {
      this.stunTimer = Math.max(0, this.stunTimer - scaledDelta)
      this._dampLimbs(scaledDelta * 0.45)
      if (!this._reducedMotion && this.mesh?.userData?.rig?.headPivot) {
        const rig = this.mesh.userData.rig
        rig.headPivot.rotation.x +=
          (0.28 - rig.headPivot.rotation.x) * (1 - Math.exp(-8 * scaledDelta))
      }

      if (this.stunTimer <= 0) {
        this.isStunned = false
        const targetState = this._preStunState || ENEMY_STATES.PATROL
        this._preStunState = null
        const perceptionNow = perception
        if (targetState === ENEMY_STATES.CHASE) {
          if (perceptionNow.isHidden) {
            this.state = ENEMY_STATES.INVESTIGATE
            this.investigateTarget =
              this.lastKnownPlayerCell ||
              playerContext?.playerGridCell ||
              this.getGridCell()
            if (this.investigateTarget) {
              this._tryNavigateToCell(this.investigateTarget, {
                runtimeOptions,
                urgent: true,
              })
            }
          } else {
            this.state = ENEMY_STATES.CHASE
            if (
              perceptionNow.canSee ||
              (this.type === ENEMY_TYPES.REVENANT
                ? this._canRevenantCloseSense(playerContext, distToPlayer, perceptionNow.isHidden)
                : Boolean(
                    playerContext?.playerWorldPos &&
                      distToPlayer <= Math.max(this.config.attackRange * 1.75, 3.6) &&
                      checkLineOfSight(this.worldPos, playerContext.playerWorldPos, this.maze)
                  ))
            ) {
              this.awareness = 1.0
              this.loseSightTimer = Math.max(this.loseSightTimer, this.config.loseSightDuration)
              if (playerContext?.playerWorldPos) {
                this.lastKnownPlayerPos = { ...playerContext.playerWorldPos }
                this.lastKnownPlayerCell = playerContext.playerGridCell
                  ? { ...playerContext.playerGridCell }
                  : worldToGrid(playerContext.playerWorldPos.x, playerContext.playerWorldPos.z, this.maze)
              }
            }
            this.repathCooldown = 0
            this._needsImmediateRepath = true
          }
        } else if (targetState === ENEMY_STATES.INVESTIGATE) {
          this.state = ENEMY_STATES.INVESTIGATE
          if (this.investigateTarget) {
            this._tryNavigateToCell(this.investigateTarget, {
              runtimeOptions,
              urgent: true,
            })
          } else {
            this.state = ENEMY_STATES.PATROL
          }
        } else {
          this.state = targetState
        }
      }

      updateEnemyVisualState(this.mesh, this.state, {
        stunned: this.isStunned,
        slowed: this.isTimeSlowed,
      })
      this._skipFarVisualArticulation = false

      return {
        attackHit: null,
        state: this.state,
        enemyType: this.type,
        worldPos: { ...this.worldPos },
        isStunned: this.isStunned,
        isTimeSlowed: this.isTimeSlowed,
        speedMultiplier: this.speedMultiplier,
        isWatchersEyeRevealed: this.isWatchersEyeRevealed,
      }
    }

    const verticalAttackDelta = playerContext?.playerWorldPos
      ? Math.abs((playerContext.playerWorldPos.y || 0) - (this.worldPos.y || 0))
      : 0
    const maxVerticalAttackReach = Number.isFinite(this.config?.verticalAttackReach)
      ? Math.max(0.1, this.config.verticalAttackReach)
      : 1.1
    const withinVerticalAttackReach = verticalAttackDelta <= maxVerticalAttackReach
    const hasDirectPlayerLOS = Boolean(
      playerContext?.playerWorldPos &&
        checkLineOfSight(this.worldPos, playerContext.playerWorldPos, this.maze)
    )
    const hasClearVisualAttackLOS =
      this.type === ENEMY_TYPES.REVENANT
        ? Boolean(
            withinVerticalAttackReach &&
              playerContext?.playerWorldPos &&
              this._hasClearRevenantVisionLOS(playerContext.playerWorldPos, ignoreCompromisedSpotId)
          )
        : hasDirectPlayerLOS
    const hasClearMeleeStrikeLOS = Boolean(
      hasDirectPlayerLOS &&
        withinVerticalAttackReach &&
        ((this.type !== ENEMY_TYPES.REVENANT && this.type !== ENEMY_TYPES.PHANTOM) ||
          !this.maze?.propColliders ||
          !playerContext?.playerWorldPos ||
          hasUnobstructedPropLineOfSight(
            this.worldPos.x,
            this.worldPos.z,
            playerContext.playerWorldPos.x,
            playerContext.playerWorldPos.z,
            this.maze.propColliders,
            ignoreCompromisedSpotId
              ? { ignoreOwnerId: ignoreCompromisedSpotId, includeEnemyOnly: true }
              : { includeEnemyOnly: true }
          ))
    )
    let attackHit = null

    // --- State Machine Transitions & Updates ---
    switch (this.state) {
      case ENEMY_STATES.ATTACK: {
        this.isMovingThisFrame = false
        this._hadChaseSightLastFrame = false
        const attackProgressPre = Math.min(1, this.attackTimer / Math.max(0.01, this.config.attackDuration))

        // Face player smoothly during attack (Revenant uses realistic 3-phase heavy combat tracking:
        // wind-up tracks live target, active cleave commits with damped turn, recovery reacquires;
        // hidden targets or tall opaque prop occlusion block Revenant tracking, rotation, and lunge)
        if (playerContext?.playerWorldPos) {
          const hasAttackSight =
            this.type === ENEMY_TYPES.REVENANT ? hasClearVisualAttackLOS : hasDirectPlayerLOS
          if (!isHidden && hasAttackSight) {
            this.awareness = 1.0
            this.loseSightTimer = Math.max(this.loseSightTimer, this.config.loseSightDuration)
            this.lastKnownPlayerPos = { ...playerContext.playerWorldPos }
            this.lastKnownPlayerCell = playerContext.playerGridCell
              ? { ...playerContext.playerGridCell }
              : worldToGrid(playerContext.playerWorldPos.x, playerContext.playerWorldPos.z, this.maze)
          }

          if (this.type === ENEMY_TYPES.REVENANT) {
            const isWindup = this.attackTimer < this.config.attackHitDelay
            const isRecovery = attackProgressPre >= 0.72
            if (!isHidden && hasClearVisualAttackLOS) {
              const turnRate = isWindup
                ? this.config.turnSpeed * 1.7
                : isRecovery
                  ? this.config.turnSpeed * 1.15
                  : this.config.turnSpeed * 0.48
              this._rotateTowardWorldPos(
                playerContext.playerWorldPos.x,
                playerContext.playerWorldPos.z,
                turnRate,
                delta * attackTimeScale
              )
            }

            // Subtle heavy forward lunge during windup if player is circling/backing out of close reach
            if (isWindup && !isHidden && hasClearMeleeStrikeLOS && distToPlayer > 1.15 && distToPlayer <= effectiveAttackRange * 1.35) {
              const ldx = playerContext.playerWorldPos.x - this.worldPos.x
              const ldz = playerContext.playerWorldPos.z - this.worldPos.z
              const ldist = Math.hypot(ldx, ldz) || 1
              const lungeStep = Math.min(distToPlayer - 1.05, 0.75 * delta * attackTimeScale)
              if (lungeStep > 0) {
                const lCol = resolveGridCollision(
                  this.worldPos.x + (ldx / ldist) * lungeStep,
                  this.worldPos.z + (ldz / ldist) * lungeStep,
                  this.maze,
                  {
                    radius: this.config.radius,
                    propColliders: this.maze?.propColliders || null,
                    includeEnemyOnly: true,
                  }
                )
                this.worldPos.x = lCol.x
                this.worldPos.z = lCol.z
                if (this.mesh) {
                  this.mesh.position.x = lCol.x
                  this.mesh.position.z = lCol.z
                }
              }
            }
          } else if (!isHidden) {
            this._rotateTowardWorldPos(
              playerContext.playerWorldPos.x,
              playerContext.playerWorldPos.z,
              this.type === ENEMY_TYPES.PHANTOM ? this.config.turnSpeed * 1.35 : 14,
              delta * attackTimeScale
            )
          }
        }

        this.attackTimer += delta * attackTimeScale
        const attackProgress = Math.min(1, this.attackTimer / this.config.attackDuration)
        this._animateAttack(attackProgress)

        // Damage strike window: check if strike connects at attackHitDelay
        // Ensures exactly one damage event per attack, never strikes through walls/props,
        // enforces vertical reach, and validates forward strike arc.
        if (this.attackTimer >= this.config.attackHitDelay && !this.hasDealtDamageInAttack) {
          this.hasDealtDamageInAttack = true
          const liveDist = playerContext?.playerWorldPos
            ? Math.hypot(
                playerContext.playerWorldPos.x - this.worldPos.x,
                playerContext.playerWorldPos.z - this.worldPos.z
              )
            : distToPlayer
          let withinStrikeArc = true
          if (
            (this.type === ENEMY_TYPES.REVENANT || this.type === ENEMY_TYPES.PHANTOM) &&
            playerContext?.playerWorldPos &&
            liveDist > 0.35
          ) {
            const fx = -Math.sin(this.yaw)
            const fz = -Math.cos(this.yaw)
            const toPx = (playerContext.playerWorldPos.x - this.worldPos.x) / liveDist
            const toPz = (playerContext.playerWorldPos.z - this.worldPos.z) / liveDist
            const dot = fx * toPx + fz * toPz
            // Revenant uses its wide heavy cleave cone; Phantom's dual-arm cross-slash uses a
            // forward ~201 deg arc (+/-100.8 deg) that forgives slight sidesteps while rejecting behind targets.
            const minArcDot =
              this.type === ENEMY_TYPES.PHANTOM
                ? Math.cos(Math.PI * 0.56)
                : Math.cos(Math.PI * 0.65)
            withinStrikeArc = dot >= minArcDot
          }
          if (
            !isHidden &&
            withinVerticalAttackReach &&
            liveDist <= effectiveAttackRange * 1.25 &&
            hasClearMeleeStrikeLOS &&
            withinStrikeArc
          ) {
            attackHit = {
              enemyId: this.id,
              enemyType: this.type,
              damage: this.config.attackDamage,
              position: { ...this.worldPos },
              playerPos: playerContext.playerWorldPos ? { ...playerContext.playerWorldPos } : null,
            }
          }
        }

        // When attack duration finishes, enter cooldown and recover smoothly into CHASE/INVESTIGATE
        if (this.attackTimer >= this.config.attackDuration) {
          this.attackCooldownTimer = this.config.attackCooldown
          this.attackTimer = 0
          this.hasDealtDamageInAttack = false
          this._activeAttackVariation = null
          this.currentPathWaypoints = []
          this.currentPathIndex = 0
          this._stuckTimer = 0
          this._stuckRecoveryTimer = 0
          this._chaseStuckCount = 0
          this._postAttackThreatTimer = 3.0

          const hasPostAttackCloseSense =
            this.type === ENEMY_TYPES.REVENANT
              ? this._canRevenantCloseSense(playerContext, distToPlayer, isHidden)
              : distToPlayer <= this.config.closeProximityRange && hasDirectPlayerLOS

          if (
            !isHidden &&
            (perception.canSee || hasPostAttackCloseSense || this.loseSightTimer > 0)
          ) {
            this.state = ENEMY_STATES.CHASE
            this.awareness = 1.0
            const hasRecoverySight =
              this.type === ENEMY_TYPES.REVENANT ? hasClearVisualAttackLOS : hasDirectPlayerLOS
            if (hasRecoverySight && playerContext?.playerWorldPos) {
              this.loseSightTimer = Math.max(this.loseSightTimer, this.config.loseSightDuration)
              this.lastKnownPlayerPos = { ...playerContext.playerWorldPos }
              this.lastKnownPlayerCell = playerContext.playerGridCell
                ? { ...playerContext.playerGridCell }
                : worldToGrid(playerContext.playerWorldPos.x, playerContext.playerWorldPos.z, this.maze)
            }
            this.repathCooldown = 0
            this._needsImmediateRepath = true
          } else {
            this.state = ENEMY_STATES.INVESTIGATE
            const fallbackCell = this.lastKnownPlayerCell || playerContext?.playerGridCell || this.getGridCell()
            this.investigateTarget = fallbackCell
            if (this.investigateTarget) {
              this._tryNavigateToCell(this.investigateTarget, {
                runtimeOptions,
                urgent: true,
                targetWorldPos: this.lastKnownPlayerPos,
              })
            }
          }
        }
        break
      }

      case ENEMY_STATES.CHASE: {
        const closeCombatFaceRange = Math.max(effectiveAttackRange * 1.85, this.config.closeProximityRange || 2.0)
        const hasLiveCombatVisual = Boolean(
          !isHidden &&
            playerContext?.playerWorldPos &&
            (this.type === ENEMY_TYPES.REVENANT
              ? perception.canSee || this._canRevenantCloseSense(playerContext, distToPlayer, isHidden)
              : (this.type === ENEMY_TYPES.WRAITH || this.type === ENEMY_TYPES.PHANTOM) &&
                (perception.canSee || (distToPlayer <= closeCombatFaceRange && hasDirectPlayerLOS)))
        )

        // Smoothly face the player whenever visible or in close combat proximity
        let combatYawDiff = 0
        if (hasLiveCombatVisual) {
          combatYawDiff = this._rotateTowardWorldPos(
            playerContext.playerWorldPos.x,
            playerContext.playerWorldPos.z,
            this.type === ENEMY_TYPES.REVENANT ? this.config.turnSpeed * 1.25 : this.config.turnSpeed,
            scaledDelta
          )
        }

        // Close-range attack check: strike immediately only with clear wall & prop LOS
        if (
          !isHidden &&
          distToPlayer <= effectiveAttackRange &&
          this.attackCooldownTimer <= 0 &&
          (!playerContext?.playerWorldPos || hasClearMeleeStrikeLOS)
        ) {
          this._enterAttackState(playerContext)
          break
        }

        // If in attack range with direct unobstructed melee LOS while cooldown active:
        // Hold stationary intimidating stance against a stationary player, but actively track and
        // reposition against circling/flanking players so Revenant never freezes like a statue!
        if (
          !isHidden &&
          distToPlayer <= effectiveAttackRange &&
          (!playerContext?.playerWorldPos || hasClearMeleeStrikeLOS)
        ) {
          const prevKnownPos = this.lastKnownPlayerPos
          const playerMovedInMelee = Boolean(
            prevKnownPos &&
              playerContext?.playerWorldPos &&
              Math.hypot(
                playerContext.playerWorldPos.x - prevKnownPos.x,
                playerContext.playerWorldPos.z - prevKnownPos.z
              ) > 0.012
          )
          this.awareness = 1.0
          this.loseSightTimer = this.config.loseSightDuration
          this._hadChaseSightLastFrame = true
          if (playerContext?.playerWorldPos) {
            this.lastKnownPlayerPos = { ...playerContext.playerWorldPos }
            this.lastKnownPlayerCell = playerContext.playerGridCell
              ? { ...playerContext.playerGridCell }
              : worldToGrid(playerContext.playerWorldPos.x, playerContext.playerWorldPos.z, this.maze)
          }

          let repositionMoved = false
          if (
            this.type === ENEMY_TYPES.REVENANT &&
            playerContext?.playerWorldPos &&
            playerMovedInMelee &&
            (Math.abs(combatYawDiff) > 0.22 || distToPlayer > 1.35)
          ) {
            const pDx = playerContext.playerWorldPos.x - this.worldPos.x
            const pDz = playerContext.playerWorldPos.z - this.worldPos.z
            const pDist = Math.hypot(pDx, pDz) || 1
            const desiredStandoff = 1.18
            const stalkSpeed = this.config.chaseSpeed * this.speedMultiplier * 0.46
            const approachGap = Math.max(0, pDist - desiredStandoff)
            const moveStep = Math.min(stalkSpeed * delta, Math.max(approachGap, stalkSpeed * delta * 0.55))
            if (moveStep > 1e-4) {
              const ux = pDx / pDist
              const uz = pDz / pDist
              const col = resolveGridCollision(
                this.worldPos.x + ux * moveStep,
                this.worldPos.z + uz * moveStep,
                this.maze,
                {
                  radius: this.config.radius,
                  propColliders: this.maze?.propColliders || null,
                  includeEnemyOnly: true,
                }
              )
              const movedDist = Math.hypot(col.x - this.worldPos.x, col.z - this.worldPos.z)
              if (movedDist > 1e-4) {
                this.worldPos.x = col.x
                this.worldPos.z = col.z
                if (this.mesh) {
                  this.mesh.position.x = col.x
                  this.mesh.position.z = col.z
                  this.mesh.rotation.y = this.yaw
                }
                this.isMovingThisFrame = true
                this.stridePhase = (this.stridePhase + (movedDist / 1.5) * (Math.PI * 2)) % (Math.PI * 2)
                this._animateLimbs(this.stridePhase, 0.32, scaledDelta)
                repositionMoved = true
              }
            }
          }

          if (!repositionMoved) {
            this.isMovingThisFrame = false
            this._dampLimbs(scaledDelta)
          }
          this.currentPathWaypoints = []
          this.currentPathIndex = 0
          this._stuckTimer = 0
          this._needsImmediateRepath = true
          break
        }

        const revenantCloseCombatVisible = this._canRevenantCloseSense(
          playerContext,
          distToPlayer,
          isHidden
        )

        if (perception.canSee || revenantCloseCombatVisible) {
          this.awareness = 1.0
          this.loseSightTimer = this.config.loseSightDuration
          this._hadChaseSightLastFrame = true
          this.lastKnownPlayerPos = { ...playerContext.playerWorldPos }
          this.lastKnownPlayerCell = playerContext.playerGridCell
            ? { ...playerContext.playerGridCell }
            : worldToGrid(playerContext.playerWorldPos.x, playerContext.playerWorldPos.z, this.maze)

          const curCell = this.getGridCell()
          const pCell = this.lastKnownPlayerCell
          const inSameCell = Boolean(curCell && pCell && curCell.row === pCell.row && curCell.col === pCell.col)
          const usesCollisionAwareNav = this._usesCollisionAwareNavigation()
          const safeDirect =
            usesCollisionAwareNav && playerContext?.playerWorldPos
              ? this._resolveSafeTargetWorldPos(playerContext.playerWorldPos, pCell)
              : null
          const directTargetPos = safeDirect || playerContext?.playerWorldPos || null
          const clearanceRadius = this._getNavigationClearanceRadius()
          const hasCorridorSight = Boolean(
            directTargetPos &&
              (usesCollisionAwareNav
                ? checkCorridorLineOfSight(this.worldPos, directTargetPos, this.maze, clearanceRadius)
                : hasDirectPlayerLOS)
          )
          const directSteerCap =
            this.type === ENEMY_TYPES.REVENANT
              ? Math.max(18.0, (this.config.visionRange || 10.5) * 1.6)
              : Math.max(14.0, (this.config.visionRange || 12.5) * 1.25)
          const canCollisionAwareSteerDirect =
            usesCollisionAwareNav &&
            ((hasCorridorSight && distToPlayer <= directSteerCap) ||
              (inSameCell && !this.maze?.propColliders))

          if (
            canCollisionAwareSteerDirect ||
            (this.type === ENEMY_TYPES.WRAITH && inSameCell)
          ) {
            if (distToPlayer > effectiveAttackRange) {
              this.currentPathWaypoints = [
                {
                  x: directTargetPos.x,
                  z: directTargetPos.z,
                },
              ]
              this.currentPathIndex = 0
              this.targetGridCell = pCell
              this._needsImmediateRepath = false
              this._chaseStuckCount = 0
              this.repathCooldown = usesCollisionAwareNav && distToPlayer <= 5.0
                ? 0.14
                : this._getChaseRepathInterval()
            }
          } else if (
            usesCollisionAwareNav &&
            hasDirectPlayerLOS &&
            distToPlayer <= 6.5 &&
            (this._needsImmediateRepath ||
              this.repathCooldown <= 0 ||
              this.currentPathWaypoints.length === 0 ||
              this.currentPathIndex >= this.currentPathWaypoints.length)
          ) {
            // Player is visibly standing beside a hiding spot, wall, or prop collider:
            // compute the closest valid melee approach point and route smoothly around the exterior collider.
            const approachPos =
              this._findBestMeleeApproachPos(
                playerContext.playerWorldPos,
                this.config.radius,
                perception.spotCompromised ? playerContext?.hidingSpot?.spotId || null : null
              ) || directTargetPos
            if (approachPos) {
              if (checkCorridorLineOfSight(this.worldPos, approachPos, this.maze, clearanceRadius)) {
                this.currentPathWaypoints = [{ x: approachPos.x, z: approachPos.z }]
                this.currentPathIndex = 0
                this.targetGridCell = pCell
                this._needsImmediateRepath = false
                this._chaseStuckCount = 0
                this.repathCooldown = 0.14
              } else {
                const detour = this._buildPropDetourSegment(this.worldPos, approachPos, clearanceRadius)
                if (detour && detour.length > 0) {
                  this.currentPathWaypoints = detour
                  this.currentPathIndex = 0
                  this.targetGridCell = pCell
                  this._needsImmediateRepath = false
                  this._chaseStuckCount = 0
                  this.repathCooldown = 0.18
                } else if (this.lastKnownPlayerCell) {
                  const planned = this._tryNavigateToCell(this.lastKnownPlayerCell, {
                    runtimeOptions,
                    urgent: true,
                    targetWorldPos: approachPos,
                  })
                  if (planned) {
                    this._needsImmediateRepath = false
                    this._chaseStuckCount = 0
                    this.repathCooldown = 0.18
                  }
                }
              }
            }
          } else if (this.lastKnownPlayerCell && (this._needsImmediateRepath || this.repathCooldown <= 0)) {
            const hasRemainingPath =
              this.currentPathWaypoints.length > 0 &&
              this.currentPathIndex < this.currentPathWaypoints.length
            const targetChanged =
              !this.targetGridCell ||
              Math.abs(this.lastKnownPlayerCell.row - this.targetGridCell.row) +
                Math.abs(this.lastKnownPlayerCell.col - this.targetGridCell.col) >= 1
            const urgentCloseRange =
              distToPlayer <= Math.max(4.5, (this.config.closeProximityRange || 2.0) * 2.0)

            if (
              this._needsImmediateRepath ||
              targetChanged ||
              !hasRemainingPath ||
              urgentCloseRange ||
              this._chaseStuckCount >= 3
            ) {
              const urgent = Boolean(
                this._needsImmediateRepath ||
                  urgentCloseRange ||
                  !this.targetGridCell ||
                  !hasRemainingPath ||
                  this._chaseStuckCount >= 3
              )
              const planned = this._tryNavigateToCell(this.lastKnownPlayerCell, {
                runtimeOptions,
                urgent,
                targetWorldPos: playerContext?.playerWorldPos || this.lastKnownPlayerPos,
              })
              if (planned) {
                this._needsImmediateRepath = false
                this._chaseStuckCount = 0
                this.repathCooldown =
                  this.type === ENEMY_TYPES.REVENANT && urgentCloseRange
                    ? 0.16
                    : this._getChaseRepathInterval()
              }
            } else {
              this.repathCooldown = this._getChaseRepathInterval()
            }
          }
        } else {
          // Lost direct line of sight (decays faster when player breaks LOS inside a hiding spot)
          if (this._hadChaseSightLastFrame) {
            // Immediately invalidate stale direct waypoint on corner LOS break so Revenant rounds corners smoothly
            this._hadChaseSightLastFrame = false
            this.currentPathWaypoints = []
            this.currentPathIndex = 0
            this._needsImmediateRepath = true
            this.repathCooldown = 0
          }
          this.loseSightTimer -= scaledDelta * (perception.isHidingSpotConcealed ? 1.85 : 1.0)
          if (this.loseSightTimer <= 0) {
            this.loseSightTimer = 0
            // Give up chase and investigate last known position
            this.state = ENEMY_STATES.INVESTIGATE
            this.investigateTarget = this.lastKnownPlayerCell
            this._chaseStuckCount = 0
            this._tryNavigateToCell(this.investigateTarget, {
              runtimeOptions,
              urgent: true,
              targetWorldPos: this.lastKnownPlayerPos,
            })
            break
          }
          const needsCornerPath =
            this._needsImmediateRepath ||
            this.currentPathWaypoints.length === 0 ||
            this.currentPathIndex >= this.currentPathWaypoints.length
          if (needsCornerPath && this.lastKnownPlayerCell) {
            const planned = this._tryNavigateToCell(this.lastKnownPlayerCell, {
              runtimeOptions,
              urgent: true,
              targetWorldPos: this.lastKnownPlayerPos,
            })
            if (planned) {
              this._needsImmediateRepath = false
              this._chaseStuckCount = 0
              this.repathCooldown = this._getChaseRepathInterval()
            }
          }
        }

        const rig = this.mesh?.userData?.rig
        if (rig?.headPivot) {
          rig.headPivot.rotation.y += (0 - rig.headPivot.rotation.y) * (1 - Math.exp(-8 * scaledDelta))
        }

        const chaseMove = this._moveAlongPath(
          this.config.chaseSpeed * this.speedMultiplier,
          delta,
          this.type === ENEMY_TYPES.REVENANT && hasLiveCombatVisual && distToPlayer <= 4.2
            ? {
                faceTargetPos: playerContext.playerWorldPos,
                combatTurnRate: this.config.turnSpeed * 1.25,
                enemyPeers: runtimeOptions?.enemyPeers,
              }
            : {
                enemyPeers: runtimeOptions?.enemyPeers,
              }
        )
        this._chaseStuckCount =
          chaseMove.moved || chaseMove.arrived ? 0 : this._chaseStuckCount + 1
        break
      }

      case ENEMY_STATES.INVESTIGATE: {
        const revenantCloseVisibleInv = this._canRevenantCloseSense(
          playerContext,
          distToPlayer,
          isHidden
        )

        if (
          !isHidden &&
          (perception.canSee || revenantCloseVisibleInv) &&
          distToPlayer <= effectiveAttackRange &&
          this.attackCooldownTimer <= 0 &&
          (!playerContext?.playerWorldPos || hasClearMeleeStrikeLOS)
        ) {
          this._enterAttackState(playerContext)
          break
        }

        const isCloseCombatInvestigate =
          this.type === ENEMY_TYPES.REVENANT
            ? this._canRevenantCloseSense(playerContext, distToPlayer, isHidden)
            : (this.type === ENEMY_TYPES.WRAITH || this.type === ENEMY_TYPES.PHANTOM) &&
              distToPlayer <= Math.max(this.config.attackRange * 1.6, (this.config.closeProximityRange || 2.0))

        if (
          !isHidden &&
          (perception.canSee || revenantCloseVisibleInv) &&
          (this._stuckRecoveryTimer <= 0 || isCloseCombatInvestigate)
        ) {
          this._stuckRecoveryTimer = 0
          this.state = ENEMY_STATES.CHASE
          this.awareness = 1.0
          this.loseSightTimer = Math.max(this.loseSightTimer, this.config.loseSightDuration)
          if (playerContext?.playerWorldPos) {
            this.lastKnownPlayerPos = { ...playerContext.playerWorldPos }
            this.lastKnownPlayerCell = playerContext.playerGridCell
              ? { ...playerContext.playerGridCell }
              : worldToGrid(playerContext.playerWorldPos.x, playerContext.playerWorldPos.z, this.maze)
          }
          this.repathCooldown = 0
          this._needsImmediateRepath = true
          break
        }

        // Phantoms and Revenants re-focus on fresh heard sounds while investigating
        if ((this.type === ENEMY_TYPES.PHANTOM || this.type === ENEMY_TYPES.REVENANT) && perception.canHear && perception.heardCell) {
          const hCell = perception.heardCell
          const soundWorld = playerContext?.soundEvent?.position || playerContext?.playerWorldPos || null
          if (soundWorld && Number.isFinite(soundWorld.x) && Number.isFinite(soundWorld.z)) {
            this._lastHeardWorldPos = { x: soundWorld.x, y: 0, z: soundWorld.z }
          }
          this._recordInvestigatedSound(playerContext, perception)
          if (
            !this.investigateTarget ||
            hCell.row !== this.investigateTarget.row ||
            hCell.col !== this.investigateTarget.col ||
            (this._usesCollisionAwareNavigation() && this.currentPathWaypoints.length === 0)
          ) {
            this.investigateTarget = hCell
            this._tryNavigateToCell(hCell, {
              runtimeOptions,
              urgent: true,
              targetWorldPos: this._lastHeardWorldPos,
            })
          }
        }

        const rig = this.mesh?.userData?.rig
        if (rig?.headPivot) {
          rig.headPivot.rotation.y += (0 - rig.headPivot.rotation.y) * (1 - Math.exp(-8 * scaledDelta))
        }

        if (this.currentPathWaypoints.length === 0 && this.investigateTarget) {
          const curCell = this.getGridCell()
          const hasContinuousTarget = Boolean(
            this._usesCollisionAwareNavigation() &&
              (this._lastHeardWorldPos || this.lastKnownPlayerPos) &&
              Math.hypot(
                (this._lastHeardWorldPos?.x ?? this.lastKnownPlayerPos?.x) - this.worldPos.x,
                (this._lastHeardWorldPos?.z ?? this.lastKnownPlayerPos?.z) - this.worldPos.z
              ) > 0.45
          )
          if (
            hasContinuousTarget ||
            (curCell && (curCell.row !== this.investigateTarget.row || curCell.col !== this.investigateTarget.col))
          ) {
            const planned = this._tryNavigateToCell(this.investigateTarget, {
              runtimeOptions,
              urgent: true,
              targetWorldPos: this._lastHeardWorldPos || this.lastKnownPlayerPos,
            })
            if (!planned) {
              this.state = ENEMY_STATES.SEARCH
              this.searchTimer = this.config.searchDuration
              break
            }
          }
        }

        const moveRes = this._moveAlongPath(
          this.config.investigateSpeed * this.speedMultiplier,
          delta,
          { enemyPeers: runtimeOptions?.enemyPeers }
        )
        if (moveRes.arrived) {
          // Arrived at investigation spot -> search area
          this.state = ENEMY_STATES.SEARCH
          this.searchTimer = this.config.searchDuration
        }
        break
      }

      case ENEMY_STATES.SEARCH: {
        const revenantCloseVisibleSearch = this._canRevenantCloseSense(
          playerContext,
          distToPlayer,
          isHidden
        )

        if (
          !isHidden &&
          (perception.canSee || revenantCloseVisibleSearch) &&
          distToPlayer <= effectiveAttackRange &&
          this.attackCooldownTimer <= 0 &&
          (!playerContext?.playerWorldPos || hasClearMeleeStrikeLOS)
        ) {
          this._enterAttackState(playerContext)
          break
        }

        const isCloseCombatSearch =
          this.type === ENEMY_TYPES.REVENANT
            ? this._canRevenantCloseSense(playerContext, distToPlayer, isHidden)
            : (this.type === ENEMY_TYPES.WRAITH || this.type === ENEMY_TYPES.PHANTOM) &&
              distToPlayer <= Math.max(this.config.attackRange * 1.6, (this.config.closeProximityRange || 2.0))

        if (
          !isHidden &&
          (perception.canSee || revenantCloseVisibleSearch) &&
          (this._stuckRecoveryTimer <= 0 || isCloseCombatSearch)
        ) {
          this._stuckRecoveryTimer = 0
          this.state = ENEMY_STATES.CHASE
          this.awareness = 1.0
          this.loseSightTimer = Math.max(this.loseSightTimer, this.config.loseSightDuration)
          if (playerContext?.playerWorldPos) {
            this.lastKnownPlayerPos = { ...playerContext.playerWorldPos }
            this.lastKnownPlayerCell = playerContext.playerGridCell
              ? { ...playerContext.playerGridCell }
              : worldToGrid(playerContext.playerWorldPos.x, playerContext.playerWorldPos.z, this.maze)
          }
          this.repathCooldown = 0
          this._needsImmediateRepath = true
          break
        }

        // If Revenant or Phantom hears a fresh sound while searching, investigate it immediately
        // (deduplicating stale/duplicate sound events so it does not loop on the sound it just reached)
        if (
          (this.type === ENEMY_TYPES.REVENANT || this.type === ENEMY_TYPES.PHANTOM) &&
          this._isFreshHeardSound(playerContext, perception) &&
          perception.canHear &&
          perception.heardCell
        ) {
          const soundWorld = playerContext?.soundEvent?.position || playerContext?.playerWorldPos || null
          if (soundWorld && Number.isFinite(soundWorld.x) && Number.isFinite(soundWorld.z)) {
            this._lastHeardWorldPos = { x: soundWorld.x, y: 0, z: soundWorld.z }
          }
          this._recordInvestigatedSound(playerContext, perception)
          this.state = ENEMY_STATES.INVESTIGATE
          this.investigateTarget = perception.heardCell
          this._tryNavigateToCell(perception.heardCell, {
            runtimeOptions,
            urgent: true,
            targetWorldPos: this._lastHeardWorldPos,
          })
          break
        }

        this._dampLimbs(scaledDelta)

        this.searchTimer = Math.max(0, this.searchTimer - scaledDelta)

        // Sweep head sensor back and forth smoothly while searching
        const rig = this.mesh?.userData?.rig
        if (rig?.headPivot) {
          const sweepSpeed = this.type === ENEMY_TYPES.PHANTOM ? 5.6 : 3.8
          const sweepAmp = (this.type === ENEMY_TYPES.PHANTOM ? 0.92 : 0.65) * motionScale
          const targetHeadY = Math.sin(this.searchTimer * sweepSpeed) * sweepAmp
          rig.headPivot.rotation.y +=
            (targetHeadY - rig.headPivot.rotation.y) * (1 - Math.exp(-8 * scaledDelta))
        }

        if (this.searchTimer <= 0) {
          this.state = ENEMY_STATES.PATROL
          this.currentPathWaypoints = []
          this.currentPathIndex = 0
        }
        break
      }

      case ENEMY_STATES.IDLE: {
        const revenantCloseSenseIdle = this._canRevenantCloseSense(
          playerContext,
          distToPlayer,
          isHidden
        )
        if (
          !isHidden &&
          (perception.canSee || revenantCloseSenseIdle) &&
          distToPlayer <= effectiveAttackRange &&
          this.attackCooldownTimer <= 0 &&
          (!playerContext?.playerWorldPos || hasClearMeleeStrikeLOS)
        ) {
          this._enterAttackState(playerContext)
          break
        }

        if (perception.canSee || revenantCloseSenseIdle) {
          if (this.type === ENEMY_TYPES.REVENANT && playerContext?.playerWorldPos) {
            this._rotateTowardWorldPos(
              playerContext.playerWorldPos.x,
              playerContext.playerWorldPos.z,
              this.config.turnSpeed * 0.9,
              scaledDelta
            )
          }
          this.awareness += scaledDelta / Math.max(0.01, this.config.detectionDelay || 0.3)
          if (this.awareness >= 1.0) {
            this.awareness = 1.0
            this.state = ENEMY_STATES.CHASE
            this.loseSightTimer = Math.max(this.loseSightTimer, this.config.loseSightDuration)
            if (playerContext?.playerWorldPos) {
              this.lastKnownPlayerPos = { ...playerContext.playerWorldPos }
              this.lastKnownPlayerCell = playerContext.playerGridCell
                ? { ...playerContext.playerGridCell }
                : worldToGrid(playerContext.playerWorldPos.x, playerContext.playerWorldPos.z, this.maze)
            }
            this.repathCooldown = 0
            this._needsImmediateRepath = true
            break
          }
        } else if (perception.canHear) {
          const soundWorld = playerContext?.soundEvent?.position || playerContext?.playerWorldPos || null
          if (soundWorld && Number.isFinite(soundWorld.x) && Number.isFinite(soundWorld.z)) {
            this._lastHeardWorldPos = { x: soundWorld.x, y: 0, z: soundWorld.z }
          }
          const soundCell =
            perception.heardCell ||
            playerContext.playerGridCell ||
            worldToGrid(playerContext.playerWorldPos.x, playerContext.playerWorldPos.z, this.maze)
          if (soundCell) {
            this._recordInvestigatedSound(playerContext, perception)
            this.state = ENEMY_STATES.INVESTIGATE
            this.investigateTarget = soundCell
            this._tryNavigateToCell(soundCell, {
              runtimeOptions,
              urgent: true,
              targetWorldPos: this._lastHeardWorldPos,
            })
            break
          }
        } else {
          this.awareness = Math.max(0, this.awareness - scaledDelta * 1.5)
        }

        this._dampLimbs(scaledDelta)
        this.idleTimer = Math.max(0, this.idleTimer - scaledDelta)

        if (this.idleTimer <= 0) {
          this.state = ENEMY_STATES.PATROL
          if (this.patrolRoute.length > 0) {
            this.currentPatrolIndex = (this.currentPatrolIndex + 1) % this.patrolRoute.length
            this._tryNavigateToCell(this.patrolRoute[this.currentPatrolIndex], {
              runtimeOptions,
              urgent: false,
            })
          }
        }
        break
      }

      case ENEMY_STATES.PATROL:
      default: {
        const revenantCloseSensePatrol = this._canRevenantCloseSense(
          playerContext,
          distToPlayer,
          isHidden
        )
        if (
          !isHidden &&
          (perception.canSee || revenantCloseSensePatrol) &&
          distToPlayer <= effectiveAttackRange &&
          this.attackCooldownTimer <= 0 &&
          (!playerContext?.playerWorldPos || hasClearMeleeStrikeLOS)
        ) {
          this._enterAttackState(playerContext)
          break
        }

        if (perception.canSee || revenantCloseSensePatrol) {
          if (this.type === ENEMY_TYPES.REVENANT && playerContext?.playerWorldPos) {
            this._rotateTowardWorldPos(
              playerContext.playerWorldPos.x,
              playerContext.playerWorldPos.z,
              this.config.turnSpeed * 0.9,
              scaledDelta
            )
          }
          this.awareness += scaledDelta / Math.max(0.01, this.config.detectionDelay || 0.3)
          if (this.awareness >= 1.0) {
            this.awareness = 1.0
            this.state = ENEMY_STATES.CHASE
            this.loseSightTimer = Math.max(this.loseSightTimer, this.config.loseSightDuration)
            if (playerContext?.playerWorldPos) {
              this.lastKnownPlayerPos = { ...playerContext.playerWorldPos }
              this.lastKnownPlayerCell = playerContext.playerGridCell
                ? { ...playerContext.playerGridCell }
                : worldToGrid(playerContext.playerWorldPos.x, playerContext.playerWorldPos.z, this.maze)
            }
            this.repathCooldown = 0
            this._needsImmediateRepath = true
            break
          }
        } else if (perception.canHear) {
          const soundWorld = playerContext?.soundEvent?.position || playerContext?.playerWorldPos || null
          if (soundWorld && Number.isFinite(soundWorld.x) && Number.isFinite(soundWorld.z)) {
            this._lastHeardWorldPos = { x: soundWorld.x, y: 0, z: soundWorld.z }
          }
          const soundCell =
            perception.heardCell ||
            playerContext.playerGridCell ||
            worldToGrid(playerContext.playerWorldPos.x, playerContext.playerWorldPos.z, this.maze)
          if (soundCell) {
            this._recordInvestigatedSound(playerContext, perception)
            this.state = ENEMY_STATES.INVESTIGATE
            this.investigateTarget = soundCell
            this._tryNavigateToCell(soundCell, {
              runtimeOptions,
              urgent: true,
              targetWorldPos: this._lastHeardWorldPos,
            })
            break
          }
        } else {
          this.awareness = Math.max(0, this.awareness - scaledDelta * 1.5)
        }

        // Phantoms scan slightly side-to-side while stalking corridors (smoothly damped)
        const rig = this.mesh?.userData?.rig
        if (rig?.headPivot) {
          const targetHeadY =
            this.type === ENEMY_TYPES.PHANTOM
              ? Math.sin(this.stridePhase * 0.5) * 0.35 * motionScale
              : 0
          rig.headPivot.rotation.y +=
            (targetHeadY - rig.headPivot.rotation.y) * (1 - Math.exp(-8 * scaledDelta))
        }

        let awaitingDeferredPatrolPath = false
        if (this.currentPathWaypoints.length === 0 && this.patrolRoute.length > 0) {
          const targetPatrol = this.patrolRoute[this.currentPatrolIndex]
          if (!targetPatrol || !isCellWalkable(targetPatrol.row, targetPatrol.col, this.maze)) {
            if (this.patrolRoute.length > 1) {
              this.currentPatrolIndex = (this.currentPatrolIndex + 1) % this.patrolRoute.length
              this._failedNavAttempts = 0
            }
          } else {
            const curCell = this.getGridCell()
            const alreadyAtTarget =
              curCell &&
              curCell.row === targetPatrol.row &&
              curCell.col === targetPatrol.col
            if (!alreadyAtTarget) {
              const planned = this._tryNavigateToCell(targetPatrol, {
                runtimeOptions,
                urgent: false,
              })
              if (!planned && this.currentPathWaypoints.length === 0) {
                if (this._failedNavAttempts >= 2 && this.patrolRoute.length > 1) {
                  this.currentPatrolIndex = (this.currentPatrolIndex + 1) % this.patrolRoute.length
                  this._failedNavAttempts = 0
                } else {
                  awaitingDeferredPatrolPath = true
                }
              }
            } else {
              this.currentPatrolIndex = (this.currentPatrolIndex + 1) % this.patrolRoute.length
            }
          }
        }

        if (awaitingDeferredPatrolPath) {
          this._dampLimbs(scaledDelta)
        } else {
          const moveRes = this._moveAlongPath(
            this.config.patrolSpeed * this.speedMultiplier,
            delta,
            { enemyPeers: runtimeOptions?.enemyPeers }
          )
          if (moveRes.arrived) {
            this.state = ENEMY_STATES.IDLE
            this.idleTimer = this.config.idleDuration
            this.currentPathWaypoints = []
            this.currentPathIndex = 0
          }
        }
        break
      }
    }

    // Keep eye sensor light and color synced with AI state
    updateEnemyVisualState(this.mesh, this.state, {
      stunned: this.isStunned,
      slowed: this.isTimeSlowed,
    })
    this._skipFarVisualArticulation = false

    return {
      attackHit,
      state: this.state,
      enemyType: this.type,
      worldPos: { ...this.worldPos },
      isStunned: this.isStunned,
      isTimeSlowed: this.isTimeSlowed,
      speedMultiplier: this.speedMultiplier,
      isWatchersEyeRevealed: this.isWatchersEyeRevealed,
    }
  }

  dispose() {
    if (this.isDisposed) return false
    this.isDisposed = true

    this.resetAttackState()

    if (this.mesh) {
      disposeEnemy(this.mesh)
      this.mesh = null
    }

    this.maze = null
    this.patrolRoute = []
    this.currentPathWaypoints = []
    this.lastKnownPlayerPos = null
    this.lastKnownPlayerCell = null
    this.investigateTarget = null
    this._attackRandom = null

    return true
  }
}

