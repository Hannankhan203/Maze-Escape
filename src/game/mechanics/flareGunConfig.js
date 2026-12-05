/**
 * Central Flare Gun configuration, combat physics tuning, and enemy hit/incapacitation constants.
 * Designed as the single source of truth for starting capacity, firing cadence, projectile ballistics,
 * vertical hitbox geometry, and default incapacitation duration (ready for downstream scaling/pickups).
 */

export const STARTING_FLARE_AMMO = 3
export const MAX_FLARE_AMMO = 3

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

export function getEnemyFlareHitDimensions(enemyType, baseRadius = 0.52) {
  const height = ENEMY_FLARE_HITBOX_HEIGHTS[enemyType] ?? 2.0
  const numericRadius = Number.isFinite(Number(baseRadius)) ? Number(baseRadius) : 0.52
  const radius = Math.max(FLARE_MIN_HIT_RADIUS, numericRadius * FLARE_HIT_RADIUS_MULTIPLIER)
  return { height, radius }
}
