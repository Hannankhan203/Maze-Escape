import { PLAYER_RADIUS } from '../world/worldCoords.js'

/**
 * Shared capsule-aware hazard proximity geometry and approach evaluation.
 *
 * Measures distance from the forward edge of the player's collision capsule
 * (`PLAYER_RADIUS = 0.75m`) to the hazard's actual danger boundary rather than
 * using center-point approximations or ad-hoc per-hazard padding constants.
 *
 * Supports:
 *  - Circle / radial danger boundaries (`kind: 'circle'`)
 *  - Axis-aligned rectangles, oriented bounding boxes, and rounded rectangles (`kind: 'obb'`)
 *  - Convex circle-clipped-to-OBB envelopes (`kind: 'clipped_circle'`)
 *  - Composite unions of arbitrary danger shapes (`kind: 'union'`)
 *
 * Activation window:
 *  - Target capsule-edge lead: `0.81m` (so fine sweeps, 60 Hz walk steps ~0.092m,
 *    and 60 Hz sprint steps ~0.15m all activate cleanly within the required
 *    `0.65m–0.85m` capsule-edge lead band before the capsule enters danger).
 */
export const HAZARD_PROXIMITY_CONFIG = Object.freeze({
  playerRadius: PLAYER_RADIUS,
  minCapsuleLead: 0.65,
  maxCapsuleLead: 0.85,
  targetCapsuleLead: 0.81,
  minMovementStep: 0.002,
  maxContinuousStep: 2.5,
  minApproachDot: 0.08,
  awayDotThreshold: -0.05,
  rayHitTolerance: 0.02,
  rayLookaheadScale: 2.25,
  minRayLookahead: 1.85,
  maxRayTraceSteps: 18,
})

export const PROXIMITY_CLASSIFICATIONS = Object.freeze({
  BLOCKED_BY_WALL: 'blocked_by_wall',
  INSIDE_DANGER: 'inside_danger',
  APPROACHING: 'approaching',
  PARALLEL: 'parallel',
  MOVING_AWAY: 'moving_away',
  STATIONARY_OUTSIDE: 'stationary_outside',
  OUT_OF_RANGE: 'out_of_range',
})

function clamp(v, min, max) {
  return v < min ? min : v > max ? max : v
}

/**
 * Transforms world XZ coordinates into a hazard's local XZ frame using the
 * Three.js Y-rotation convention shared across HazardAgent and hazardPlacement:
 *   world = origin + (lx * cosY + lz * sinY, -lx * sinY + lz * cosY)
 *   local = (dx * cosY - dz * sinY, dx * sinY + dz * cosY)
 */
export function worldToLocalXZ(wx, wz, originX, originZ, yaw = 0) {
  const dx = wx - originX
  const dz = wz - originZ
  if (!yaw) {
    return { x: dx, z: dz }
  }
  const cosY = Math.cos(yaw)
  const sinY = Math.sin(yaw)
  return {
    x: dx * cosY - dz * sinY,
    z: dx * sinY + dz * cosY,
  }
}

export function localToWorldXZ(lx, lz, originX, originZ, yaw = 0) {
  if (!yaw) {
    return { x: originX + lx, z: originZ + lz }
  }
  const cosY = Math.cos(yaw)
  const sinY = Math.sin(yaw)
  return {
    x: originX + lx * cosY + lz * sinY,
    z: originZ - lx * sinY + lz * cosY,
  }
}

function rotateLocalDirToWorld(nxL, nzL, yaw = 0) {
  if (!yaw) {
    return { x: nxL, z: nzL }
  }
  const cosY = Math.cos(yaw)
  const sinY = Math.sin(yaw)
  return {
    x: nxL * cosY + nzL * sinY,
    z: -nxL * sinY + nzL * cosY,
  }
}

function evaluateCircleDistance(px, pz, shape) {
  const cx = Number(shape.cx) || 0
  const cz = Number(shape.cz) || 0
  const radius = Math.max(0, Number(shape.radius) || 0)
  const dx = px - cx
  const dz = pz - cz
  const distFromCenter = Math.hypot(dx, dz)
  const signedDist = distFromCenter - radius
  if (distFromCenter > 1e-9) {
    const nx = dx / distFromCenter
    const nz = dz / distFromCenter
    return {
      signedDist,
      nearestX: cx + nx * radius,
      nearestZ: cz + nz * radius,
      normalX: nx,
      normalZ: nz,
    }
  }
  return {
    signedDist: -radius,
    nearestX: cx + radius,
    nearestZ: cz,
    normalX: 1,
    normalZ: 0,
  }
}

function evaluateObbDistance(px, pz, shape) {
  const cx = Number(shape.cx) || 0
  const cz = Number(shape.cz) || 0
  const yaw = Number.isFinite(shape.yaw) ? shape.yaw : 0
  const minX = Number.isFinite(shape.minX) ? shape.minX : -(Number(shape.halfW) || 0)
  const maxX = Number.isFinite(shape.maxX) ? shape.maxX : Number(shape.halfW) || 0
  const minZ = Number.isFinite(shape.minZ) ? shape.minZ : -(Number(shape.halfD) || 0)
  const maxZ = Number.isFinite(shape.maxZ) ? shape.maxZ : Number(shape.halfD) || 0
  const cornerRadius = Math.max(0, Number(shape.cornerRadius) || 0)

  const local = worldToLocalXZ(px, pz, cx, cz, yaw)
  const lx = local.x
  const lz = local.z

  const clampedX = clamp(lx, minX, maxX)
  const clampedZ = clamp(lz, minZ, maxZ)
  const ex = lx - clampedX
  const ez = lz - clampedZ
  const outsideDist = Math.hypot(ex, ez)

  let signedDist
  let nearLX
  let nearLZ
  let nxL
  let nzL

  if (outsideDist > 1e-9) {
    nxL = ex / outsideDist
    nzL = ez / outsideDist
    signedDist = outsideDist - cornerRadius
    nearLX = clampedX + nxL * cornerRadius
    nearLZ = clampedZ + nzL * cornerRadius
  } else {
    // Strictly inside or on core rectangle face
    const dLeft = lx - minX
    const dRight = maxX - lx
    const dMinZ = lz - minZ
    const dMaxZ = maxZ - lz
    const minFaceDist = Math.min(dLeft, dRight, dMinZ, dMaxZ)
    signedDist = -minFaceDist - cornerRadius
    if (minFaceDist === dLeft) {
      nearLX = minX - cornerRadius
      nearLZ = lz
      nxL = -1
      nzL = 0
    } else if (minFaceDist === dRight) {
      nearLX = maxX + cornerRadius
      nearLZ = lz
      nxL = 1
      nzL = 0
    } else if (minFaceDist === dMinZ) {
      nearLX = lx
      nearLZ = minZ - cornerRadius
      nxL = 0
      nzL = -1
    } else {
      nearLX = lx
      nearLZ = maxZ + cornerRadius
      nxL = 0
      nzL = 1
    }
  }

  const nearestW = localToWorldXZ(nearLX, nearLZ, cx, cz, yaw)
  const normalW = rotateLocalDirToWorld(nxL, nzL, yaw)
  return {
    signedDist,
    nearestX: nearestW.x,
    nearestZ: nearestW.z,
    normalX: normalW.x,
    normalZ: normalW.z,
  }
}

/**
 * Exact signed Euclidean distance in local space to the convex intersection
 * `Circle((circleLocalX, circleLocalZ), radius) ∩ Box([minX, maxX] × [minZ, maxZ])`.
 *
 * Since both sets are convex, the closest boundary point to any exterior point
 * lies either on the circle's radial projection (if inside the box) or on one
 * of the up-to-four chord segments where the box edges intersect the circle.
 */
function evaluateClippedCircleDistance(px, pz, shape) {
  const cx = Number(shape.cx) || 0
  const cz = Number(shape.cz) || 0
  const yaw = Number.isFinite(shape.yaw) ? shape.yaw : 0
  const cX = Number(shape.circleLocalX) || 0
  const cZ = Number(shape.circleLocalZ) || 0
  const radius = Math.max(0, Number(shape.radius) || 0)
  const minX = Number.isFinite(shape.minX) ? shape.minX : -Infinity
  const maxX = Number.isFinite(shape.maxX) ? shape.maxX : Infinity
  const minZ = Number.isFinite(shape.minZ) ? shape.minZ : -Infinity
  const maxZ = Number.isFinite(shape.maxZ) ? shape.maxZ : Infinity

  const local = worldToLocalXZ(px, pz, cx, cz, yaw)
  const lx = local.x
  const lz = local.z

  const dcx = lx - cX
  const dcz = lz - cZ
  const distToCircleCenter = Math.hypot(dcx, dcz)
  const insideCircle = distToCircleCenter <= radius + 1e-9
  const insideBox = lx >= minX - 1e-9 && lx <= maxX + 1e-9 && lz >= minZ - 1e-9 && lz <= maxZ + 1e-9

  if (insideCircle && insideBox) {
    // Point is inside intersection: distance to nearest boundary is min distance
    // to the circle arc or any of the 4 box walls.
    const dCircle = Math.max(0, radius - distToCircleCenter)
    const dLeft = Number.isFinite(minX) ? Math.max(0, lx - minX) : Infinity
    const dRight = Number.isFinite(maxX) ? Math.max(0, maxX - lx) : Infinity
    const dMinZ = Number.isFinite(minZ) ? Math.max(0, lz - minZ) : Infinity
    const dMaxZ = Number.isFinite(maxZ) ? Math.max(0, maxZ - lz) : Infinity
    const minDepth = Math.min(dCircle, dLeft, dRight, dMinZ, dMaxZ)

    let nearLX = lx
    let nearLZ = lz
    let nxL = 1
    let nzL = 0
    if (minDepth === dCircle) {
      if (distToCircleCenter > 1e-9) {
        nxL = dcx / distToCircleCenter
        nzL = dcz / distToCircleCenter
      }
      nearLX = cX + nxL * radius
      nearLZ = cZ + nzL * radius
    } else if (minDepth === dLeft) {
      nearLX = minX
      nxL = -1
      nzL = 0
    } else if (minDepth === dRight) {
      nearLX = maxX
      nxL = 1
      nzL = 0
    } else if (minDepth === dMinZ) {
      nearLZ = minZ
      nxL = 0
      nzL = -1
    } else {
      nearLZ = maxZ
      nxL = 0
      nzL = 1
    }
    const nearestW = localToWorldXZ(nearLX, nearLZ, cx, cz, yaw)
    const normalW = rotateLocalDirToWorld(nxL, nzL, yaw)
    return {
      signedDist: -minDepth,
      nearestX: nearestW.x,
      nearestZ: nearestW.z,
      normalX: normalW.x,
      normalZ: normalW.z,
    }
  }

  let bestDistSq = Infinity
  let bestLX = cX
  let bestLZ = cZ

  const considerCandidate = (qx, qz) => {
    const dx = lx - qx
    const dz = lz - qz
    const dSq = dx * dx + dz * dz
    if (dSq < bestDistSq) {
      bestDistSq = dSq
      bestLX = qx
      bestLZ = qz
    }
  }

  // Candidate 1: Radial projection onto circle boundary (valid if inside box)
  if (distToCircleCenter > 1e-9) {
    const qx = cX + (dcx / distToCircleCenter) * radius
    const qz = cZ + (dcz / distToCircleCenter) * radius
    if (qx >= minX - 1e-9 && qx <= maxX + 1e-9 && qz >= minZ - 1e-9 && qz <= maxZ + 1e-9) {
      considerCandidate(qx, qz)
    }
  }

  // Candidate 2: Closest point on each of the 4 box-edge chords clipped to the circle
  const rSq = radius * radius

  // Vertical edges x = minX, x = maxX
  for (const edgeX of [minX, maxX]) {
    if (!Number.isFinite(edgeX)) continue
    const dx = edgeX - cX
    const rem = rSq - dx * dx
    if (rem < 0) continue
    const halfChord = Math.sqrt(Math.max(0, rem))
    const segMinZ = Math.max(minZ, cZ - halfChord)
    const segMaxZ = Math.min(maxZ, cZ + halfChord)
    if (segMinZ <= segMaxZ + 1e-9) {
      considerCandidate(edgeX, clamp(lz, segMinZ, segMaxZ))
    }
  }

  // Horizontal edges z = minZ, z = maxZ
  for (const edgeZ of [minZ, maxZ]) {
    if (!Number.isFinite(edgeZ)) continue
    const dz = edgeZ - cZ
    const rem = rSq - dz * dz
    if (rem < 0) continue
    const halfChord = Math.sqrt(Math.max(0, rem))
    const segMinX = Math.max(minX, cX - halfChord)
    const segMaxX = Math.min(maxX, cX + halfChord)
    if (segMinX <= segMaxX + 1e-9) {
      considerCandidate(clamp(lx, segMinX, segMaxX), edgeZ)
    }
  }

  // Fallback if circle & box intersection is degenerate
  if (!Number.isFinite(bestDistSq)) {
    const qx = clamp(lx, minX, maxX)
    const qz = clamp(lz, minZ, maxZ)
    considerCandidate(qx, qz)
  }

  const dist = Math.sqrt(bestDistSq)
  const nxL = dist > 1e-9 ? (lx - bestLX) / dist : 1
  const nzL = dist > 1e-9 ? (lz - bestLZ) / dist : 0
  const nearestW = localToWorldXZ(bestLX, bestLZ, cx, cz, yaw)
  const normalW = rotateLocalDirToWorld(nxL, nzL, yaw)

  return {
    signedDist: dist,
    nearestX: nearestW.x,
    nearestZ: nearestW.z,
    normalX: normalW.x,
    normalZ: normalW.z,
  }
}

/**
 * Evaluates exact signed distance from world point `(px, pz)` to any supported
 * danger shape (`circle`, `obb`, `clipped_circle`, or `union`).
 */
export function evaluateDangerShapeDistance(px, pz, shape) {
  if (!shape || !Number.isFinite(px) || !Number.isFinite(pz)) {
    return {
      signedDist: Infinity,
      nearestX: px || 0,
      nearestZ: pz || 0,
      normalX: 0,
      normalZ: 0,
    }
  }

  if (shape.kind === 'circle') {
    return evaluateCircleDistance(px, pz, shape)
  }
  if (shape.kind === 'obb' || shape.kind === 'rect' || shape.kind === 'aabb') {
    return evaluateObbDistance(px, pz, shape)
  }
  if (shape.kind === 'clipped_circle') {
    return evaluateClippedCircleDistance(px, pz, shape)
  }
  if (shape.kind === 'union' && Array.isArray(shape.shapes) && shape.shapes.length > 0) {
    let best = null
    for (let i = 0; i < shape.shapes.length; i += 1) {
      const sub = shape.shapes[i]
      if (!sub) continue
      const res = evaluateDangerShapeDistance(px, pz, sub)
      if (!best || res.signedDist < best.signedDist) {
        best = res
      }
    }
    if (best) return best
  }

  return {
    signedDist: Infinity,
    nearestX: px,
    nearestZ: pz,
    normalX: 0,
    normalZ: 0,
  }
}

/**
 * Sphere-traces the player's forward movement ray against the Minkowski-expanded
 * danger footprint (`dangerShape ⊕ Disk(playerRadius)`). Because the Euclidean
 * signed distance function is 1-Lipschitz, advancing by `capsuleDist` never
 * overshoots a boundary contact and works identically for every shape primitive
 * and composite union.
 */
export function traceCapsuleApproachRay(
  px,
  pz,
  dirX,
  dirZ,
  dangerShape,
  playerRadius = PLAYER_RADIUS,
  maxLookahead = HAZARD_PROXIMITY_CONFIG.minRayLookahead
) {
  const dirLen = Math.hypot(dirX, dirZ)
  if (!dangerShape || dirLen < 1e-6) {
    return { hits: false, hitDistance: Infinity, minCapsuleDist: Infinity }
  }
  const ux = dirX / dirLen
  const uz = dirZ / dirLen
  const r = Math.max(0, Number.isFinite(playerRadius) ? playerRadius : PLAYER_RADIUS)
  const tol = HAZARD_PROXIMITY_CONFIG.rayHitTolerance
  const maxSteps = HAZARD_PROXIMITY_CONFIG.maxRayTraceSteps

  let t = 0
  let minCapsuleDist = Infinity

  for (let step = 0; step < maxSteps; step += 1) {
    const qx = px + ux * t
    const qz = pz + uz * t
    const sample = evaluateDangerShapeDistance(qx, qz, dangerShape)
    const capDist = sample.signedDist - r
    if (capDist < minCapsuleDist) {
      minCapsuleDist = capDist
    }
    if (capDist <= tol) {
      return { hits: true, hitDistance: t, minCapsuleDist }
    }
    t += capDist
    if (t > maxLookahead) {
      return { hits: false, hitDistance: Infinity, minCapsuleDist }
    }
  }

  return { hits: false, hitDistance: Infinity, minCapsuleDist }
}

/**
 * Resolves the player's horizontal movement unit vector from explicit movement
 * input/velocity or continuous frame-to-frame displacement. Rejects large single-frame
 * teleports (> maxContinuousStep) and sub-millimeter micro-jitter (< minMovementStep).
 */
export function resolvePlayerApproachVector({
  playerPos = null,
  prevPlayerPos = null,
  playerVelocity = null,
  playerMoveDir = null,
} = {}) {
  if (
    playerMoveDir &&
    Number.isFinite(playerMoveDir.x) &&
    Number.isFinite(playerMoveDir.z)
  ) {
    const len = Math.hypot(playerMoveDir.x, playerMoveDir.z)
    if (len >= 1e-4) {
      return { hasMovement: true, dirX: playerMoveDir.x / len, dirZ: playerMoveDir.z / len, magnitude: len }
    }
  }

  if (
    playerVelocity &&
    Number.isFinite(playerVelocity.x) &&
    Number.isFinite(playerVelocity.z)
  ) {
    const speed = Math.hypot(playerVelocity.x, playerVelocity.z)
    if (speed >= 0.05) {
      return {
        hasMovement: true,
        dirX: playerVelocity.x / speed,
        dirZ: playerVelocity.z / speed,
        magnitude: speed,
      }
    }
  }

  if (
    playerPos &&
    prevPlayerPos &&
    Number.isFinite(playerPos.x) &&
    Number.isFinite(playerPos.z) &&
    Number.isFinite(prevPlayerPos.x) &&
    Number.isFinite(prevPlayerPos.z)
  ) {
    const dx = playerPos.x - prevPlayerPos.x
    const dz = playerPos.z - prevPlayerPos.z
    const stepDist = Math.hypot(dx, dz)
    if (
      stepDist >= HAZARD_PROXIMITY_CONFIG.minMovementStep &&
      stepDist <= HAZARD_PROXIMITY_CONFIG.maxContinuousStep
    ) {
      return {
        hasMovement: true,
        dirX: dx / stepDist,
        dirZ: dz / stepDist,
        magnitude: stepDist,
      }
    }
  }

  return { hasMovement: false, dirX: 0, dirZ: 0, magnitude: 0 }
}

/**
 * Evaluates whether a dormant hazard should begin its warning sequence based on
 * the player's collision capsule distance to the actual danger boundary, wall
 * line-of-sight, and approach trajectory.
 */
export function evaluateHazardProximity({
  playerPos = null,
  prevPlayerPos = null,
  playerVelocity = null,
  playerMoveDir = null,
  playerRadius = PLAYER_RADIUS,
  dangerShape = null,
  hasLineOfSight = true,
  leadDistance = HAZARD_PROXIMITY_CONFIG.targetCapsuleLead,
} = {}) {
  const safeRadius = Number.isFinite(playerRadius) ? Math.max(0, playerRadius) : PLAYER_RADIUS
  const safeLead = Number.isFinite(leadDistance)
    ? Math.max(0, leadDistance)
    : HAZARD_PROXIMITY_CONFIG.targetCapsuleLead

  if (!playerPos || !dangerShape || !Number.isFinite(playerPos.x) || !Number.isFinite(playerPos.z)) {
    return {
      shouldActivate: false,
      classification: PROXIMITY_CLASSIFICATIONS.OUT_OF_RANGE,
      centerDistance: Infinity,
      capsuleDistance: Infinity,
      nearestBoundary: null,
      boundaryNormal: null,
      approachDot: 0,
      rayHitsDanger: false,
      rayHitDistance: Infinity,
    }
  }

  const distInfo = evaluateDangerShapeDistance(playerPos.x, playerPos.z, dangerShape)
  const centerDistance = distInfo.signedDist
  const capsuleDistance = centerDistance - safeRadius
  const nearestBoundary = { x: distInfo.nearestX, z: distInfo.nearestZ }
  const boundaryNormal = { x: distInfo.normalX, z: distInfo.normalZ }

  if (!hasLineOfSight) {
    return {
      shouldActivate: false,
      classification: PROXIMITY_CLASSIFICATIONS.BLOCKED_BY_WALL,
      centerDistance,
      capsuleDistance,
      nearestBoundary,
      boundaryNormal,
      approachDot: 0,
      rayHitsDanger: false,
      rayHitDistance: Infinity,
    }
  }

  // Player's collision capsule is already touching or inside the danger footprint
  if (capsuleDistance <= 0) {
    return {
      shouldActivate: true,
      classification: PROXIMITY_CLASSIFICATIONS.INSIDE_DANGER,
      centerDistance,
      capsuleDistance,
      nearestBoundary,
      boundaryNormal,
      approachDot: 1,
      rayHitsDanger: true,
      rayHitDistance: 0,
    }
  }

  // Beyond the capsule-edge activation lead threshold
  if (capsuleDistance > safeLead) {
    return {
      shouldActivate: false,
      classification: PROXIMITY_CLASSIFICATIONS.OUT_OF_RANGE,
      centerDistance,
      capsuleDistance,
      nearestBoundary,
      boundaryNormal,
      approachDot: 0,
      rayHitsDanger: false,
      rayHitDistance: Infinity,
    }
  }

  // Within (0, safeLead]: classify motion direction & forward capsule trajectory
  const motion = resolvePlayerApproachVector({
    playerPos,
    prevPlayerPos,
    playerVelocity,
    playerMoveDir,
  })

  if (!motion.hasMovement) {
    return {
      shouldActivate: false,
      classification: PROXIMITY_CLASSIFICATIONS.STATIONARY_OUTSIDE,
      centerDistance,
      capsuleDistance,
      nearestBoundary,
      boundaryNormal,
      approachDot: 0,
      rayHitsDanger: false,
      rayHitDistance: Infinity,
    }
  }

  // Outward normal points from danger boundary toward player; negate to measure inward approach
  const approachDot = -(motion.dirX * distInfo.normalX + motion.dirZ * distInfo.normalZ)

  if (approachDot < HAZARD_PROXIMITY_CONFIG.awayDotThreshold) {
    return {
      shouldActivate: false,
      classification: PROXIMITY_CLASSIFICATIONS.MOVING_AWAY,
      centerDistance,
      capsuleDistance,
      nearestBoundary,
      boundaryNormal,
      approachDot,
      rayHitsDanger: false,
      rayHitDistance: Infinity,
    }
  }

  if (approachDot < HAZARD_PROXIMITY_CONFIG.minApproachDot) {
    return {
      shouldActivate: false,
      classification: PROXIMITY_CLASSIFICATIONS.PARALLEL,
      centerDistance,
      capsuleDistance,
      nearestBoundary,
      boundaryNormal,
      approachDot,
      rayHitsDanger: false,
      rayHitDistance: Infinity,
    }
  }

  // Verify the player's forward capsule trajectory actually enters the danger footprint
  // (prevents false corner-triggers when walking straight past in an opposite safe lane)
  const maxLookahead = Math.max(
    safeLead * HAZARD_PROXIMITY_CONFIG.rayLookaheadScale,
    HAZARD_PROXIMITY_CONFIG.minRayLookahead
  )
  const ray = traceCapsuleApproachRay(
    playerPos.x,
    playerPos.z,
    motion.dirX,
    motion.dirZ,
    dangerShape,
    safeRadius,
    maxLookahead
  )

  if (!ray.hits) {
    return {
      shouldActivate: false,
      classification: PROXIMITY_CLASSIFICATIONS.PARALLEL,
      centerDistance,
      capsuleDistance,
      nearestBoundary,
      boundaryNormal,
      approachDot,
      rayHitsDanger: false,
      rayHitDistance: Infinity,
    }
  }

  return {
    shouldActivate: true,
    classification: PROXIMITY_CLASSIFICATIONS.APPROACHING,
    centerDistance,
    capsuleDistance,
    nearestBoundary,
    boundaryNormal,
    approachDot,
    rayHitsDanger: true,
    rayHitDistance: ray.hitDistance,
  }
}
