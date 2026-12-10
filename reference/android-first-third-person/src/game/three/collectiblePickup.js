import { COLLECTIBLE_TYPES } from '../mechanics/collectiblesConfig.js'
import { PLAYER_RADIUS } from '../world/worldCoords.js'
import { DEFAULT_PLAYER_MODEL_CONFIG } from './buildPlayer.js'

/**
 * Authoritative physical collision capsule height for the player character.
 * Matches `DEFAULT_PLAYER_MODEL_CONFIG.height` (1.80m) so vertical overlap
 * checks reflect the actual 3D character body from feet (`y`) to crown (`y + 1.80m`).
 */
export const PLAYER_CAPSULE_HEIGHT = DEFAULT_PLAYER_MODEL_CONFIG.height

/**
 * Compact 3D pickup collider dimensions (`radius`, `halfHeight`) for every
 * collectible type, derived directly from each mesh's physical visible geometry
 * in `buildCollectibles.js`.
 *
 * Each collider hugs the visible physical object closely (0.24m–0.32m horizontal
 * radius, 0.28m–0.34m vertical half-height) so:
 * - Walking directly through or visibly touching the object always collects it.
 * - Standing nearby or walking beside the object in a 4m corridor without
 *   physically touching it never collects it.
 * - Vertical separation (e.g. elevated platforms or another floor) is strictly
 *   enforced in 3D.
 */
export const COLLECTIBLE_COLLIDER_SPECS = Object.freeze({
  [COLLECTIBLE_TYPES.HEALTH_CAPSULE]: Object.freeze({
    radius: 0.24,
    halfHeight: 0.33,
  }),
  [COLLECTIBLE_TYPES.SOUL_SHARDS]: Object.freeze({
    radius: 0.24,
    halfHeight: 0.34,
  }),
  [COLLECTIBLE_TYPES.SPECTRAL_COMPASS]: Object.freeze({
    radius: 0.26,
    halfHeight: 0.28,
  }),
  [COLLECTIBLE_TYPES.PHANTOM_VEIL]: Object.freeze({
    radius: 0.26,
    halfHeight: 0.28,
  }),
  [COLLECTIBLE_TYPES.ENERGY_CELL]: Object.freeze({
    radius: 0.24,
    halfHeight: 0.30,
  }),
  [COLLECTIBLE_TYPES.WARDING_CHARM]: Object.freeze({
    radius: 0.26,
    halfHeight: 0.28,
  }),
  [COLLECTIBLE_TYPES.TIME_FRAGMENT]: Object.freeze({
    radius: 0.31,
    halfHeight: 0.32,
  }),
  [COLLECTIBLE_TYPES.WATCHERS_EYE]: Object.freeze({
    radius: 0.30,
    halfHeight: 0.30,
  }),
  [COLLECTIBLE_TYPES.ECHO_PULSE]: Object.freeze({
    radius: 0.32,
    halfHeight: 0.32,
  }),
  [COLLECTIBLE_TYPES.SPIRIT_LANTERN]: Object.freeze({
    radius: 0.24,
    halfHeight: 0.30,
  }),
  [COLLECTIBLE_TYPES.ECHO_REVEAL]: Object.freeze({
    radius: 0.26,
    halfHeight: 0.28,
  }),
  [COLLECTIBLE_TYPES.FLARE_AMMO]: Object.freeze({
    radius: 0.25,
    halfHeight: 0.27,
  }),
  resonance_keycard: Object.freeze({
    radius: 0.28,
    halfHeight: 0.34,
  }),
})

export const DEFAULT_COLLECTIBLE_COLLIDER_SPEC = Object.freeze({
  radius: 0.26,
  halfHeight: 0.30,
})

const OVERLAP_EPSILON = 1e-6

/**
 * Returns the compact physical pickup collider spec `{ radius, halfHeight }`
 * for a given collectible type (including `'resonance_keycard'`).
 */
export function getCollectibleColliderSpec(type) {
  if (typeof type === 'string' && type in COLLECTIBLE_COLLIDER_SPECS) {
    return COLLECTIBLE_COLLIDER_SPECS[type]
  }
  return DEFAULT_COLLECTIBLE_COLLIDER_SPEC
}

/**
 * Resolves the player's actual 3D vertical collision capsule from world position
 * (feet at `worldPos.y`) and capsule dimensions (`PLAYER_RADIUS`, `PLAYER_CAPSULE_HEIGHT`).
 */
export function getPlayerCollisionCapsule(worldPos, options = {}) {
  if (
    !worldPos ||
    !Number.isFinite(worldPos.x) ||
    !Number.isFinite(worldPos.z)
  ) {
    return null
  }

  const radius =
    Number.isFinite(options.playerRadius) && options.playerRadius > 0
      ? options.playerRadius
      : PLAYER_RADIUS
  const height =
    Number.isFinite(options.playerHeight) && options.playerHeight > 0
      ? options.playerHeight
      : PLAYER_CAPSULE_HEIGHT
  const baseY = Number.isFinite(worldPos.y) ? worldPos.y : 0

  const halfHeight = height * 0.5
  const capOffset = Math.min(radius, halfHeight)
  const spineBottomY = baseY + capOffset
  const spineTopY = baseY + Math.max(capOffset, height - capOffset)

  return {
    x: worldPos.x,
    y: baseY,
    z: worldPos.z,
    radius,
    height,
    minY: baseY,
    maxY: baseY + height,
    spineBottomY,
    spineTopY,
  }
}

/**
 * Resolves the live world-space 3D pickup collider for a collectible or keycard
 * entry using its rendered mesh position (falling back to `entry.worldPos`).
 */
export function getCollectibleWorldCollider(entry) {
  if (!entry || typeof entry !== 'object') return null

  const meshPos = entry.mesh?.position
  const fallbackPos = entry.worldPos
  const x = Number.isFinite(meshPos?.x)
    ? meshPos.x
    : Number.isFinite(fallbackPos?.x)
      ? fallbackPos.x
      : NaN
  const y = Number.isFinite(meshPos?.y)
    ? meshPos.y
    : Number.isFinite(fallbackPos?.y)
      ? fallbackPos.y
      : Number.isFinite(entry.mesh?.userData?.baseY)
        ? entry.mesh.userData.baseY
        : 0.92
  const z = Number.isFinite(meshPos?.z)
    ? meshPos.z
    : Number.isFinite(fallbackPos?.z)
      ? fallbackPos.z
      : NaN

  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
    return null
  }

  const baseSpec = getCollectibleColliderSpec(
    entry.type || entry.mesh?.userData?.type
  )
  const radius =
    Number.isFinite(entry.collider?.radius) && entry.collider.radius > 0
      ? entry.collider.radius
      : baseSpec.radius
  const halfHeight =
    Number.isFinite(entry.collider?.halfHeight) && entry.collider.halfHeight > 0
      ? entry.collider.halfHeight
      : baseSpec.halfHeight
  const spineHalfLength = Math.max(0, halfHeight - radius)

  return {
    x,
    y,
    z,
    radius,
    halfHeight,
    minY: y - halfHeight,
    maxY: y + halfHeight,
    spineBottomY: y - spineHalfLength,
    spineTopY: y + spineHalfLength,
  }
}

/**
 * Evaluates exact 3D geometric overlap between the player's vertical collision
 * capsule and a collectible's compact vertical capsule collider at an instant.
 */
export function testPlayerCollectibleOverlap(playerPos, entry, options = {}) {
  const capsule = getPlayerCollisionCapsule(playerPos, options)
  const collider =
    entry && Number.isFinite(entry.radius) && Number.isFinite(entry.spineBottomY)
      ? entry
      : getCollectibleWorldCollider(entry)

  if (!capsule || !collider) {
    return {
      overlapping: false,
      distance: Infinity,
      contactThreshold: 0,
      penetration: 0,
      horizontalDistance: Infinity,
      verticalGap: Infinity,
    }
  }

  const dx = capsule.x - collider.x
  const dz = capsule.z - collider.z
  const horizontalDistance = Math.hypot(dx, dz)

  // Shortest vertical distance between the two vertical capsule spines
  let spineDy = 0
  if (collider.spineBottomY > capsule.spineTopY) {
    spineDy = collider.spineBottomY - capsule.spineTopY
  } else if (capsule.spineBottomY > collider.spineTopY) {
    spineDy = capsule.spineBottomY - collider.spineTopY
  }

  // True vertical clearance between outer vertical extents (0 when Y ranges overlap)
  let verticalGap = 0
  if (collider.minY > capsule.maxY) {
    verticalGap = collider.minY - capsule.maxY
  } else if (capsule.minY > collider.maxY) {
    verticalGap = capsule.minY - collider.maxY
  }

  const contactThreshold = capsule.radius + collider.radius
  const distance = Math.hypot(horizontalDistance, spineDy)
  const overlapping = distance <= contactThreshold + OVERLAP_EPSILON
  const penetration = overlapping ? Math.max(0, contactThreshold - distance) : 0

  return {
    overlapping,
    distance,
    contactThreshold,
    penetration,
    horizontalDistance,
    verticalGap,
  }
}

/**
 * Analytical continuous collision detection (CCD) for a moving player collision
 * capsule sweeping linearly from `prevPlayerPos` to `currPlayerPos` against a
 * collectible's compact 3D pickup collider (which may itself move from
 * `options.prevItemPos` to its current position when magnetized).
 *
 * Splits `t ∈ [0, 1]` at the vertical spine-overlap breakpoints (at most 2) and
 * minimizes the convex squared-distance quadratic in closed form on each
 * sub-interval. Guarantees zero tunnelling regardless of movement speed or
 * frame delta while rejecting near-misses and vertical separation strictly.
 */
export function testSweptPlayerCollectibleOverlap(
  prevPlayerPos,
  currPlayerPos,
  entry,
  options = {}
) {
  const startPos =
    prevPlayerPos &&
    Number.isFinite(prevPlayerPos.x) &&
    Number.isFinite(prevPlayerPos.z)
      ? prevPlayerPos
      : currPlayerPos
  const endPos =
    currPlayerPos &&
    Number.isFinite(currPlayerPos.x) &&
    Number.isFinite(currPlayerPos.z)
      ? currPlayerPos
      : startPos

  const cap0 = getPlayerCollisionCapsule(startPos, options)
  const cap1 = getPlayerCollisionCapsule(endPos, options)
  const col1 =
    entry && Number.isFinite(entry.radius) && Number.isFinite(entry.spineBottomY)
      ? entry
      : getCollectibleWorldCollider(entry)

  if (!cap0 || !cap1 || !col1) {
    return {
      overlapping: false,
      toi: 1,
      distance: Infinity,
      contactThreshold: 0,
      penetration: 0,
      horizontalDistance: Infinity,
      verticalGap: Infinity,
    }
  }

  const prevItem = options.prevItemPos
  const c0x = Number.isFinite(prevItem?.x) ? prevItem.x : col1.x
  const c0y = Number.isFinite(prevItem?.y) ? prevItem.y : col1.y
  const c0z = Number.isFinite(prevItem?.z) ? prevItem.z : col1.z

  const spineHalfC = Math.max(0, col1.halfHeight - col1.radius)
  const contactThreshold = cap1.radius + col1.radius
  const thresholdSq = (contactThreshold + OVERLAP_EPSILON) ** 2

  // Relative motion of player capsule relative to collectible center
  const dx0 = cap0.x - c0x
  const dz0 = cap0.z - c0z
  const vx = cap1.x - col1.x - dx0
  const vz = cap1.z - col1.z - dz0

  // Vertical spine gap functions (linear in t):
  //   topGap(t) = (c_y(t) - spineHalfC) - playerSpineTopY(t)
  //   botGap(t) = playerSpineBottomY(t) - (c_y(t) + spineHalfC)
  const topGap0 = c0y - spineHalfC - cap0.spineTopY
  const topGap1 = col1.y - spineHalfC - cap1.spineTopY
  const topSlope = topGap1 - topGap0

  const botGap0 = cap0.spineBottomY - (c0y + spineHalfC)
  const botGap1 = cap1.spineBottomY - (col1.y + spineHalfC)
  const botSlope = botGap1 - botGap0

  // Fast stationary path (no player or item displacement)
  if (
    Math.abs(vx) < 1e-12 &&
    Math.abs(vz) < 1e-12 &&
    Math.abs(topSlope) < 1e-12 &&
    Math.abs(botSlope) < 1e-12
  ) {
    const staticRes = testPlayerCollectibleOverlap(endPos, col1, options)
    return {
      ...staticRes,
      toi: staticRes.overlapping ? 0 : 1,
    }
  }

  // Collect exact sorted knots on [0, 1] where vertical spine-gap regime changes
  const knots = [0]
  if (Math.abs(topSlope) > 1e-12) {
    const tTop = -topGap0 / topSlope
    if (tTop > 1e-9 && tTop < 1 - 1e-9) {
      knots.push(tTop)
    }
  }
  if (Math.abs(botSlope) > 1e-12) {
    const tBot = -botGap0 / botSlope
    if (tBot > 1e-9 && tBot < 1 - 1e-9) {
      knots.push(tBot)
    }
  }
  knots.push(1)
  if (knots.length === 4 && knots[1] > knots[2]) {
    const tmp = knots[1]
    knots[1] = knots[2]
    knots[2] = tmp
  }

  let bestDistSq = Infinity
  let bestT = 1

  for (let i = 0; i < knots.length - 1; i += 1) {
    const ta = knots[i]
    const tb = knots[i + 1]
    if (tb - ta < 1e-12) continue

    const tm = 0.5 * (ta + tb)
    const topMid = topGap0 + topSlope * tm
    const botMid = botGap0 + botSlope * tm

    let dy0 = 0
    let vy = 0
    if (topMid > 0) {
      dy0 = topGap0
      vy = topSlope
    } else if (botMid > 0) {
      dy0 = botGap0
      vy = botSlope
    }

    const qa = vx * vx + vz * vz + vy * vy
    const qb = 2 * (dx0 * vx + dz0 * vz + dy0 * vy)
    let tStar = ta
    if (qa > 1e-12) {
      tStar = -qb / (2 * qa)
      if (tStar < ta) tStar = ta
      else if (tStar > tb) tStar = tb
    }

    const dxt = dx0 + vx * tStar
    const dzt = dz0 + vz * tStar
    const dyt = dy0 + vy * tStar
    const distSq = dxt * dxt + dzt * dzt + dyt * dyt

    if (distSq < bestDistSq) {
      bestDistSq = distSq
      bestT = tStar
    }
  }

  // Evaluate exact metrics at bestT
  const bestDx = dx0 + vx * bestT
  const bestDz = dz0 + vz * bestT
  const horizontalDistance = Math.hypot(bestDx, bestDz)

  const playerMinY = cap0.minY + (cap1.minY - cap0.minY) * bestT
  const playerMaxY = cap0.maxY + (cap1.maxY - cap0.maxY) * bestT
  const itemCenterY = c0y + (col1.y - c0y) * bestT
  const itemMinY = itemCenterY - col1.halfHeight
  const itemMaxY = itemCenterY + col1.halfHeight

  let verticalGap = 0
  if (itemMinY > playerMaxY) {
    verticalGap = itemMinY - playerMaxY
  } else if (playerMinY > itemMaxY) {
    verticalGap = playerMinY - itemMaxY
  }

  const distance = Math.sqrt(Math.max(0, bestDistSq))
  const overlapping = bestDistSq <= thresholdSq
  const penetration = overlapping ? Math.max(0, contactThreshold - distance) : 0

  return {
    overlapping,
    toi: bestT,
    distance,
    contactThreshold,
    penetration,
    horizontalDistance,
    verticalGap,
  }
}
