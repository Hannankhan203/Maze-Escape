import { createRng } from '../../utils/rng.js'

/**
 * Central Flare Gun configuration, combat physics tuning, pickup reward/scarcity schedule,
 * and enemy hit/incapacitation constants.
 * Designed as the single source of truth for starting capacity, pickup rewards, scarce
 * level-based spawn progression, firing cadence, projectile ballistics, vertical hitbox
 * geometry, and default incapacitation duration.
 */

export const STARTING_FLARE_AMMO = 3
export const MAX_FLARE_AMMO = 3
export const FLARE_AMMO_PICKUP_REWARD = 2
export const FLARE_AMMO_MAX_PICKUPS_PER_LEVEL = 3

/**
 * Deterministic scarce Flare Ammo pickup spawn-progression schedule by level tier.
 * Each tier maps candidate pickup counts to relative probability weights.
 * - Levels 1-2: always 0 pickups (rely on starting supply).
 * - Levels 3-4: low chance (~28%) of 1 pickup.
 * - Levels 5-7: occasional 1-pickup levels (~46%).
 * - Levels 8-10: gradual increase in 1-pickup availability (~60%).
 * - Levels 11-15: occasional 1 or 2 pickups, with ~34% zero-pickup levels.
 * - Levels 16-25: controlled 1-2 pickup availability, never guaranteed (~26% zero-pickup levels).
 * - Levels 26+: gradually scaled availability up to bounded max (3), still preserving zero-pickup levels (~20%).
 */
export const DEFAULT_FLARE_AMMO_SPAWN_SCHEDULE = Object.freeze([
  Object.freeze({
    id: 'levels_1_2',
    minLevel: 1,
    maxLevel: 2,
    maxCount: 0,
    weights: Object.freeze({ 0: 1.0 }),
  }),
  Object.freeze({
    id: 'levels_3_4',
    minLevel: 3,
    maxLevel: 4,
    maxCount: 1,
    weights: Object.freeze({ 0: 0.72, 1: 0.28 }),
  }),
  Object.freeze({
    id: 'levels_5_7',
    minLevel: 5,
    maxLevel: 7,
    maxCount: 1,
    weights: Object.freeze({ 0: 0.54, 1: 0.46 }),
  }),
  Object.freeze({
    id: 'levels_8_10',
    minLevel: 8,
    maxLevel: 10,
    maxCount: 1,
    weights: Object.freeze({ 0: 0.4, 1: 0.6 }),
  }),
  Object.freeze({
    id: 'levels_11_15',
    minLevel: 11,
    maxLevel: 15,
    maxCount: 2,
    weights: Object.freeze({ 0: 0.34, 1: 0.44, 2: 0.22 }),
  }),
  Object.freeze({
    id: 'levels_16_25',
    minLevel: 16,
    maxLevel: 25,
    maxCount: 2,
    weights: Object.freeze({ 0: 0.26, 1: 0.46, 2: 0.28 }),
  }),
  Object.freeze({
    id: 'levels_26_plus',
    minLevel: 26,
    maxLevel: Infinity,
    maxCount: FLARE_AMMO_MAX_PICKUPS_PER_LEVEL,
    weights: Object.freeze({ 0: 0.2, 1: 0.38, 2: 0.3, 3: 0.12 }),
  }),
])

export const FLARE_FIRE_COOLDOWN_SEC = 0.45
export const FLARE_DRAW_DURATION_SEC = 0.28
export const FLARE_HOLSTER_DURATION_SEC = 0.22
export const FLARE_RELOAD_DURATION_SEC = 1.65
export const FLARE_PROJECTILE_SPEED = 24.0
export const FLARE_PROJECTILE_GRAVITY = 2.6
export const FLARE_PROJECTILE_RADIUS = 0.08
export const FLARE_PROJECTILE_MAX_LIFETIME_SEC = 1.85
export const FLARE_PROJECTILE_MAX_DISTANCE = 32.0

export const FLARE_MUZZLE_FORWARD_OFFSET = 0.34
export const FLARE_MUZZLE_RIGHT_OFFSET = 0.13
export const FLARE_MUZZLE_DOWN_OFFSET = 0.09
export const FLARE_AIM_LOOKAHEAD_DISTANCE = 18.0
export const MAX_ACTIVE_FLARE_LIGHTS = 2

export const WEAPON_SLOTS = Object.freeze({
  EMPTY_HANDS: 'empty_hands',
  FLARE_GUN: 'flare_gun',
})

export const WEAPON_STATES = Object.freeze({
  EMPTY_HANDS: 'empty_hands',
  DRAWING: 'drawing',
  READY: 'ready',
  AIMING: 'aiming',
  RELOADING: 'reloading',
  HOLSTERING: 'holstering',
  BLOCKED: 'blocked',
})

/**
 * Shared deterministic single-shot break-action reload choreography timeline.
 * Both FirstPersonWeaponRig and PlayerAnimator evaluate this single timeline
 * from MazeSceneEngine's authoritative reload progress (0..1 over 1.65s).
 */
export const FLARE_RELOAD_PHASES = Object.freeze({
  REACH_UNLATCH: 'reach_unlatch',
  BREAK_OPEN: 'break_open',
  EJECT_SPENT: 'eject_spent',
  RETRIEVE_SHELL: 'retrieve_shell',
  INSERT_SHELL: 'insert_shell',
  CLOSE_LOCK: 'close_lock',
  RETURN_READY: 'return_ready',
})

export const FLARE_RELOAD_PHASE_WINDOWS = Object.freeze({
  reach_unlatch: Object.freeze({ start: 0.0, end: 0.14 }),
  break_open: Object.freeze({ start: 0.14, end: 0.28 }),
  eject_spent: Object.freeze({ start: 0.28, end: 0.44 }),
  retrieve_shell: Object.freeze({ start: 0.44, end: 0.58 }),
  insert_shell: Object.freeze({ start: 0.58, end: 0.72 }),
  close_lock: Object.freeze({ start: 0.72, end: 0.88 }),
  return_ready: Object.freeze({ start: 0.88, end: 1.0 }),
})

/**
 * Single authoritative normalized progress threshold at which the replacement
 * flare shell visually seats in the breech and commits `chamberLoaded = true`.
 * Cancellation before this point leaves the chamber empty; cancellation after
 * preserves the committed loaded chamber.
 */
export const FLARE_RELOAD_COMMIT_PROGRESS = 0.7

export const FLARE_RELOAD_AUDIO_CUES = Object.freeze({
  LATCH_RELEASE: 'latch_release',
  BARREL_OPEN: 'barrel_open',
  SHELL_EJECT: 'shell_eject',
  SHELL_INSERT: 'shell_insert',
  BARREL_CLOSE: 'barrel_close',
})

export const FLARE_RELOAD_AUDIO_EVENTS = Object.freeze([
  Object.freeze({
    key: FLARE_RELOAD_AUDIO_CUES.LATCH_RELEASE,
    bit: 1,
    threshold: 0.06,
  }),
  Object.freeze({
    key: FLARE_RELOAD_AUDIO_CUES.BARREL_OPEN,
    bit: 2,
    threshold: 0.15,
  }),
  Object.freeze({
    key: FLARE_RELOAD_AUDIO_CUES.SHELL_EJECT,
    bit: 4,
    threshold: 0.29,
  }),
  Object.freeze({
    key: FLARE_RELOAD_AUDIO_CUES.SHELL_INSERT,
    bit: 8,
    threshold: 0.58,
  }),
  Object.freeze({
    key: FLARE_RELOAD_AUDIO_CUES.BARREL_CLOSE,
    bit: 16,
    threshold: 0.81,
  }),
])

export const BASE_INCAPACITATION_DURATION_SECONDS = 90
export const MAX_INCAPACITATION_DURATION_SECONDS = 90
export const MIN_INCAPACITATION_DURATION_SECONDS = 12
export const MAX_SAVED_INCAPACITATED_ENEMIES = 32

export const CANONICAL_FLARE_ENEMY_TYPES = Object.freeze([
  'wraith',
  'phantom',
  'revenant',
])

const STANDARD_ENEMY_INCAPACITATION_MILESTONES = Object.freeze([
  Object.freeze({ level: 1, durationSec: 90 }),
  Object.freeze({ level: 5, durationSec: 75 }),
  Object.freeze({ level: 10, durationSec: 60 }),
  Object.freeze({ level: 15, durationSec: 45 }),
  Object.freeze({ level: 20, durationSec: 35 }),
  Object.freeze({ level: 30, durationSec: 25 }),
])

const REVENANT_INCAPACITATION_MILESTONES = Object.freeze([
  Object.freeze({ level: 1, durationSec: 45 }),
  Object.freeze({ level: 5, durationSec: 37 }),
  Object.freeze({ level: 10, durationSec: 30 }),
  Object.freeze({ level: 15, durationSec: 22 }),
  Object.freeze({ level: 20, durationSec: 17 }),
  Object.freeze({ level: 30, durationSec: 12 }),
])

/**
 * Progression-scaled temporary incapacitation milestone tables by enemy archetype.
 * Intermediate levels interpolate smoothly and deterministically between milestones
 * and clamp to archetype bounds.
 */
export const INCAPACITATION_DURATION_MILESTONES = Object.freeze({
  wraith: STANDARD_ENEMY_INCAPACITATION_MILESTONES,
  phantom: STANDARD_ENEMY_INCAPACITATION_MILESTONES,
  revenant: REVENANT_INCAPACITATION_MILESTONES,
})

export const INCAPACITATION_DURATION_BOUNDS = Object.freeze({
  wraith: Object.freeze({ min: 25, max: 90 }),
  phantom: Object.freeze({ min: 25, max: 90 }),
  revenant: Object.freeze({ min: 12, max: 45 }),
})

export const ENEMY_INCAPACITATION_NOTIFICATIONS = Object.freeze({
  wraith: Object.freeze({
    incapacitated: 'WRAITH INCAPACITATED',
    awakened: 'WRAITH HAS AWAKENED',
  }),
  phantom: Object.freeze({
    incapacitated: 'PHANTOM INCAPACITATED',
    awakened: 'PHANTOM HAS AWAKENED',
  }),
  revenant: Object.freeze({
    incapacitated: 'REVENANT INCAPACITATED',
    awakened: 'REVENANT HAS AWAKENED',
  }),
})

export const ENEMY_FLARE_HITBOX_HEIGHTS = Object.freeze({
  wraith: 2.08,
  phantom: 1.88,
  revenant: 2.12,
})

export const FLARE_HIT_RADIUS_MULTIPLIER = 0.96
export const FLARE_MIN_HIT_RADIUS = 0.44

export const FLARE_FEEDBACK_TYPES = Object.freeze({
  FIRED: 'flare_fired',
  HIT: 'flare_hit',
  MISS: 'flare_miss',
  EMPTY: 'flare_empty',
  NEEDS_RELOAD: 'flare_needs_reload',
  RELOAD_STARTED: 'flare_reload_started',
  RELOAD_COMMITTED: 'flare_reload_committed',
  RELOAD_COMPLETED: 'flare_reload_completed',
  RELOAD_CANCELED: 'flare_reload_canceled',
  BLOCKED_HIDING: 'flare_blocked_hiding',
  BLOCKED_HAZARD: 'flare_blocked_hazard',
  ENEMY_INCAPACITATED: 'enemy_incapacitated',
  ENEMY_AWAKENED: 'enemy_awakened',
  INCAPACITATED_SYNC: 'enemy_incapacitated_sync',
})

export function normalizeFlareEnemyType(enemyType) {
  if (typeof enemyType !== 'string') return null
  const normalized = enemyType.trim().toLowerCase()
  return CANONICAL_FLARE_ENEMY_TYPES.includes(normalized) ? normalized : null
}

/**
 * Resolves the progression-scaled incapacitation duration (in seconds) for a
 * canonical enemy archetype at the given level.
 *
 * Milestones:
 * - Level 1:  Wraith/Phantom 90s, Revenant 45s
 * - Level 5:  Wraith/Phantom 75s, Revenant 37s
 * - Level 10: Wraith/Phantom 60s, Revenant 30s
 * - Level 15: Wraith/Phantom 45s, Revenant 22s
 * - Level 20: Wraith/Phantom 35s, Revenant 17s
 * - Level 30+: Wraith/Phantom 25s, Revenant 12s
 */
export function resolveEnemyIncapacitationDuration(enemyType, level = 1) {
  const canonicalType = normalizeFlareEnemyType(enemyType) || 'wraith'
  const milestones =
    INCAPACITATION_DURATION_MILESTONES[canonicalType] ||
    STANDARD_ENEMY_INCAPACITATION_MILESTONES
  const bounds = INCAPACITATION_DURATION_BOUNDS[canonicalType] || {
    min: 25,
    max: 90,
  }
  const numericLevel = Number(level)
  const normLevel =
    Number.isFinite(numericLevel) && numericLevel >= 1
      ? Math.floor(numericLevel)
      : 1

  if (normLevel <= milestones[0].level) {
    return bounds.max
  }

  const last = milestones[milestones.length - 1]
  if (normLevel >= last.level) {
    return bounds.min
  }

  for (let i = 0; i < milestones.length - 1; i += 1) {
    const start = milestones[i]
    const end = milestones[i + 1]
    if (normLevel === start.level) return start.durationSec
    if (normLevel === end.level) return end.durationSec
    if (normLevel > start.level && normLevel < end.level) {
      const t = (normLevel - start.level) / (end.level - start.level)
      const interpolated = start.durationSec + (end.durationSec - start.durationSec) * t
      const rounded = Math.round(interpolated * 10) / 10
      return Math.max(bounds.min, Math.min(bounds.max, rounded))
    }
  }

  return bounds.min
}

export function formatIncapacitationNotificationText(enemyType) {
  const canonicalType = normalizeFlareEnemyType(enemyType)
  if (!canonicalType) return null
  return ENEMY_INCAPACITATION_NOTIFICATIONS[canonicalType].incapacitated
}

export function formatEnemyWakeNotificationText(enemyType) {
  const canonicalType = normalizeFlareEnemyType(enemyType)
  if (!canonicalType) return null
  return ENEMY_INCAPACITATION_NOTIFICATIONS[canonicalType].awakened
}

export function formatIncapacitationCountdown(remainingSec) {
  const numeric = Number(remainingSec)
  if (!Number.isFinite(numeric) || numeric <= 0) {
    return '0s'
  }
  const totalSeconds = Math.max(1, Math.ceil(numeric))
  if (totalSeconds >= 60) {
    const minutes = Math.floor(totalSeconds / 60)
    const seconds = totalSeconds % 60
    return `${minutes}:${String(seconds).padStart(2, '0')}`
  }
  return `${totalSeconds}s`
}

export function resolveFlareAmmoCap(maxAmmo = MAX_FLARE_AMMO) {
  const numeric = Number(maxAmmo)
  if (!Number.isFinite(numeric) || numeric <= 0) {
    return MAX_FLARE_AMMO
  }
  return Math.min(MAX_FLARE_AMMO, Math.max(1, Math.floor(numeric)))
}

export function resolveFlareAmmoPickupReward(rawReward = FLARE_AMMO_PICKUP_REWARD) {
  const numeric = Number(rawReward)
  if (!Number.isFinite(numeric) || numeric <= 0) {
    return FLARE_AMMO_PICKUP_REWARD
  }
  return Math.max(1, Math.floor(numeric))
}

export function normalizeFlareAmmo(
  rawAmmo,
  maxAmmo = MAX_FLARE_AMMO,
  fallback = STARTING_FLARE_AMMO
) {
  const cap = resolveFlareAmmoCap(maxAmmo)
  const resolveFallback = () => {
    const fbNumeric =
      fallback === null ||
      fallback === undefined ||
      fallback === '' ||
      typeof fallback === 'boolean'
        ? STARTING_FLARE_AMMO
        : Number(fallback)
    const fbSafe = Number.isFinite(fbNumeric)
      ? Math.floor(fbNumeric)
      : STARTING_FLARE_AMMO
    return Math.max(0, Math.min(cap, fbSafe))
  }
  if (
    rawAmmo === null ||
    rawAmmo === undefined ||
    rawAmmo === '' ||
    typeof rawAmmo === 'boolean'
  ) {
    return resolveFallback()
  }
  const numeric = Number(rawAmmo)
  if (!Number.isFinite(numeric)) {
    return resolveFallback()
  }
  return Math.max(0, Math.min(cap, Math.floor(numeric)))
}

/**
 * Derives carried reserve flare rounds from total carried flares and chamber state.
 * Never mutates or creates ammunition; `flareAmmo` remains the authoritative total.
 */
export function computeFlareReserveAmmo(flareAmmo = 0, chamberLoaded = false) {
  const total = Number.isFinite(Number(flareAmmo))
    ? Math.max(0, Math.floor(Number(flareAmmo)))
    : 0
  const isLoaded = Boolean(chamberLoaded) && total > 0
  return isLoaded ? Math.max(0, total - 1) : total
}

/**
 * Normalizes and validates persisted or runtime `chamberLoaded` against total
 * carried `flareAmmo`. Enforces the invariant that an empty supply (`flareAmmo <= 0`)
 * can never be chamber-loaded. Legacy saves lacking `chamberLoaded` migrate
 * deterministically to `flareAmmo > 0` (matching new-run initialization).
 */
export function normalizeFlareChamberLoaded(rawChamberLoaded, flareAmmo = 0) {
  const total = Number.isFinite(Number(flareAmmo))
    ? Math.max(0, Math.floor(Number(flareAmmo)))
    : 0
  if (total <= 0) {
    return false
  }
  if (typeof rawChamberLoaded === 'boolean') {
    return rawChamberLoaded
  }
  return true
}

function clamp01(value) {
  return value <= 0 ? 0 : value >= 1 ? 1 : value
}

function smooth01(value) {
  const c = clamp01(value)
  return c * c * (3 - 2 * c)
}

function windowProgress(t, start, end) {
  if (end <= start) return t >= end ? 1 : 0
  return clamp01((t - start) / (end - start))
}

/**
 * Evaluates the shared 7-phase break-action reload choreography at normalized
 * progress `t` (0..1) into a caller-supplied `out` object (zero allocations).
 */
export function evaluateFlareReloadTimeline(rawProgress, out = {}) {
  const t = Number.isFinite(rawProgress) ? clamp01(rawProgress) : 0
  const w = FLARE_RELOAD_PHASE_WINDOWS

  let phase
  let phaseProgress
  if (t < w.reach_unlatch.end) {
    phase = FLARE_RELOAD_PHASES.REACH_UNLATCH
    phaseProgress = windowProgress(t, w.reach_unlatch.start, w.reach_unlatch.end)
  } else if (t < w.break_open.end) {
    phase = FLARE_RELOAD_PHASES.BREAK_OPEN
    phaseProgress = windowProgress(t, w.break_open.start, w.break_open.end)
  } else if (t < w.eject_spent.end) {
    phase = FLARE_RELOAD_PHASES.EJECT_SPENT
    phaseProgress = windowProgress(t, w.eject_spent.start, w.eject_spent.end)
  } else if (t < w.retrieve_shell.end) {
    phase = FLARE_RELOAD_PHASES.RETRIEVE_SHELL
    phaseProgress = windowProgress(t, w.retrieve_shell.start, w.retrieve_shell.end)
  } else if (t < w.insert_shell.end) {
    phase = FLARE_RELOAD_PHASES.INSERT_SHELL
    phaseProgress = windowProgress(t, w.insert_shell.start, w.insert_shell.end)
  } else if (t < w.close_lock.end) {
    phase = FLARE_RELOAD_PHASES.CLOSE_LOCK
    phaseProgress = windowProgress(t, w.close_lock.start, w.close_lock.end)
  } else {
    phase = FLARE_RELOAD_PHASES.RETURN_READY
    phaseProgress = windowProgress(t, w.return_ready.start, w.return_ready.end)
  }

  // Smooth entry/exit pose envelope so hands never teleport on start or completion
  const enterBlend = smooth01(windowProgress(t, 0.0, 0.12))
  const exitBlend = 1 - smooth01(windowProgress(t, 0.88, 1.0))
  const reloadEnvelope = Math.min(enterBlend, exitBlend)

  // Top break-action latch press: operates during reach_unlatch, settles as barrel opens,
  // and clicks briefly as barrel locks shut
  let latchPress = 0
  if (t < w.reach_unlatch.end) {
    latchPress = smooth01(windowProgress(t, 0.04, 0.13))
  } else if (t < w.break_open.end) {
    latchPress = 1 - smooth01(windowProgress(t, 0.14, 0.24))
  } else if (t >= 0.79 && t <= 0.87) {
    const lockT = windowProgress(t, 0.79, 0.87)
    latchPress = Math.sin(lockT * Math.PI) * 0.45
  }

  // Break-action barrel hinge openness (0 = closed, 1 = fully broken open ~0.92 rad)
  let barrelBreak
  if (t < w.break_open.start) {
    barrelBreak = 0
  } else if (t < w.break_open.end) {
    const openT = windowProgress(t, w.break_open.start, w.break_open.end)
    // Slight realistic ease-out opening impulse
    barrelBreak = 1 - Math.pow(1 - openT, 3)
  } else if (t < w.close_lock.start) {
    barrelBreak = 1
  } else if (t < w.close_lock.end) {
    // Deliberate crisp swing-up and lock snap by t = 0.84
    const closeT = windowProgress(t, 0.72, 0.84)
    barrelBreak = 1 - smooth01(closeT)
  } else {
    barrelBreak = 0
  }

  // Spent shell slides back out of breech and clears away during eject_spent
  const spentShellEject =
    t < w.eject_spent.start
      ? 0
      : t >= w.eject_spent.end
        ? 1
        : windowProgress(t, w.eject_spent.start, w.eject_spent.end)
  const spentShellVisible = t >= 0.15 && t < w.eject_spent.end

  // Replacement shell retrieval & breech insertion up to authoritative commit point
  const retrieveProgress = windowProgress(
    t,
    w.retrieve_shell.start,
    w.retrieve_shell.end
  )
  const insertProgress = windowProgress(
    t,
    w.insert_shell.start,
    FLARE_RELOAD_COMMIT_PROGRESS
  )
  const hasCommittedVisual = t >= FLARE_RELOAD_COMMIT_PROGRESS
  const spareShellVisible =
    t >= w.retrieve_shell.start + 0.03 && !hasCommittedVisual

  // Crisp mechanical lock-shut impulse peak right as barrel seats closed
  let lockSnap = 0
  if (t >= 0.81 && t <= 0.89) {
    lockSnap = Math.sin(windowProgress(t, 0.81, 0.89) * Math.PI)
  }

  out.progress = t
  out.phase = phase
  out.phaseProgress = phaseProgress
  out.reloadEnvelope = reloadEnvelope
  out.latchPress = latchPress
  out.barrelBreak = barrelBreak
  out.spentShellVisible = spentShellVisible
  out.spentShellEject = spentShellEject
  out.spareShellVisible = spareShellVisible
  out.retrieveProgress = retrieveProgress
  out.insertProgress = insertProgress
  out.hasCommittedVisual = hasCommittedVisual
  out.lockSnap = lockSnap
  return out
}

/**
 * Looks up the spawn-progression tier for a normalized level number.
 */
export function resolveFlareAmmoSpawnTier(
  level = 1,
  schedule = DEFAULT_FLARE_AMMO_SPAWN_SCHEDULE
) {
  const normLevel = Math.max(1, Math.floor(Number(level) || 1))
  const tiers =
    Array.isArray(schedule) && schedule.length > 0
      ? schedule
      : DEFAULT_FLARE_AMMO_SPAWN_SCHEDULE

  for (let i = 0; i < tiers.length; i += 1) {
    const tier = tiers[i]
    if (normLevel >= tier.minLevel && normLevel <= tier.maxLevel) {
      return tier
    }
  }
  return tiers[tiers.length - 1]
}

/**
 * Deterministically resolves the Flare Ammo pickup target count for a level using
 * an isolated PRNG stream that never consumes randomness from maze, hazard, enemy,
 * hiding-spot, or other collectible generators.
 *
 * @param {object} [options]
 * @param {number} [options.level=1]
 * @param {string|number} [options.seed]
 * @param {string|number} [options.baseSeed]
 * @param {object} [options.flareAmmoConfig]
 * @returns {{
 *   level: number,
 *   tierId: string,
 *   enabled: boolean,
 *   deterministic: boolean,
 *   streamKey: string,
 *   roll: number | null,
 *   targetCount: number,
 *   maxCount: number,
 *   pickupReward: number,
 *   weights: Record<number, number>,
 * }}
 */
export function resolveFlareAmmoSpawnPlan({
  level = 1,
  seed = 'default',
  baseSeed = '',
  flareAmmoConfig = null,
} = {}) {
  const normLevel = Math.max(1, Math.floor(Number(level) || 1))
  const schedule = flareAmmoConfig?.schedule || DEFAULT_FLARE_AMMO_SPAWN_SCHEDULE
  const tier = resolveFlareAmmoSpawnTier(normLevel, schedule)
  const pickupReward = resolveFlareAmmoPickupReward(flareAmmoConfig?.pickupReward)
  const hardMaxCap = Math.max(
    0,
    Math.min(
      FLARE_AMMO_MAX_PICKUPS_PER_LEVEL,
      Number.isFinite(Number(flareAmmoConfig?.maxPickupsPerLevel))
        ? Math.floor(Number(flareAmmoConfig.maxPickupsPerLevel))
        : tier.maxCount
    )
  )
  const streamKey = `flare-ammo-spawn-v1:level:${normLevel}:base:${String(baseSeed ?? '')}:seed:${String(seed ?? '')}`

  if (flareAmmoConfig?.enabled === false) {
    return {
      level: normLevel,
      tierId: tier.id,
      enabled: false,
      deterministic: true,
      streamKey,
      roll: null,
      targetCount: 0,
      maxCount: 0,
      pickupReward,
      weights: { ...tier.weights },
    }
  }

  if (Number.isInteger(flareAmmoConfig?.forcedCount) && flareAmmoConfig.forcedCount >= 0) {
    const forcedCap =
      flareAmmoConfig?.allowSandboxCapOverride === true &&
      Number.isInteger(flareAmmoConfig?.maxPickupsPerLevel) &&
      flareAmmoConfig.maxPickupsPerLevel >= 0
        ? flareAmmoConfig.maxPickupsPerLevel
        : FLARE_AMMO_MAX_PICKUPS_PER_LEVEL
    const forced = Math.min(forcedCap, flareAmmoConfig.forcedCount)
    return {
      level: normLevel,
      tierId: tier.id,
      enabled: true,
      deterministic: true,
      streamKey,
      roll: null,
      targetCount: forced,
      maxCount: Math.max(hardMaxCap, forced),
      pickupReward,
      weights: { ...tier.weights },
    }
  }

  if (normLevel <= 2 || hardMaxCap <= 0) {
    return {
      level: normLevel,
      tierId: tier.id,
      enabled: true,
      deterministic: true,
      streamKey,
      roll: 0,
      targetCount: 0,
      maxCount: 0,
      pickupReward,
      weights: { ...tier.weights },
    }
  }

  const entries = Object.entries(tier.weights || {})
    .map(([countKey, weight]) => ({
      count: Math.max(0, Math.min(hardMaxCap, Math.floor(Number(countKey)))),
      weight: Number(weight) > 0 ? Number(weight) : 0,
    }))
    .filter((e) => e.weight > 0)
    .sort((a, b) => a.count - b.count)

  if (entries.length === 0) {
    return {
      level: normLevel,
      tierId: tier.id,
      enabled: true,
      deterministic: true,
      streamKey,
      roll: 0,
      targetCount: 0,
      maxCount: hardMaxCap,
      pickupReward,
      weights: { ...tier.weights },
    }
  }

  const totalWeight = entries.reduce((sum, e) => sum + e.weight, 0)
  const rng = createRng(streamKey)
  const roll = rng()
  const scaled = roll * totalWeight
  let acc = 0
  let chosen = entries[entries.length - 1].count
  for (let i = 0; i < entries.length; i += 1) {
    acc += entries[i].weight
    if (scaled < acc) {
      chosen = entries[i].count
      break
    }
  }

  return {
    level: normLevel,
    tierId: tier.id,
    enabled: true,
    deterministic: true,
    streamKey,
    roll,
    targetCount: chosen,
    maxCount: hardMaxCap,
    pickupReward,
    weights: { ...tier.weights },
  }
}

export function getEnemyFlareHitDimensions(enemyType, baseRadius = 0.52) {
  const height = ENEMY_FLARE_HITBOX_HEIGHTS[enemyType] ?? 2.0
  const numericRadius = Number.isFinite(Number(baseRadius)) ? Number(baseRadius) : 0.52
  const radius = Math.max(FLARE_MIN_HIT_RADIUS, numericRadius * FLARE_HIT_RADIUS_MULTIPLIER)
  return { height, radius }
}
