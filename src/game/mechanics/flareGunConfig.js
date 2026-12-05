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

export const BASE_INCAPACITATION_DURATION_SECONDS = 5.5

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
  BLOCKED_HIDING: 'flare_blocked_hiding',
  BLOCKED_HAZARD: 'flare_blocked_hazard',
})

export function resolveFlareAmmoCap(maxAmmo = MAX_FLARE_AMMO) {
  const numeric = Number(maxAmmo)
  if (!Number.isFinite(numeric) || numeric <= 0) {
    return MAX_FLARE_AMMO
  }
  return Math.max(1, Math.floor(numeric))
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
    const forced = Math.min(FLARE_AMMO_MAX_PICKUPS_PER_LEVEL, flareAmmoConfig.forcedCount)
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
