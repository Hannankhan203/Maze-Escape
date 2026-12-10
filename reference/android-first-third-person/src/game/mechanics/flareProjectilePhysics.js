import { CELL_TYPES } from '../generation/mazeConfig.js'
import { COLLIDER_KIND_CIRCLE, COLLIDER_KIND_OBB } from '../world/propCollision.js'
import { CELL_SIZE, WALL_HEIGHT } from '../world/worldCoords.js'
import {
  FLARE_PROJECTILE_RADIUS,
  getEnemyFlareHitDimensions,
} from './flareGunConfig.js'

const EPSILON = 1e-6

function isWallCellAtWorld(x, z, maze) {
  const grid = maze?.grid
  if (!Array.isArray(grid) || grid.length === 0) return true
  const rows = grid.length
  const cols = Array.isArray(grid[0]) ? grid[0].length : 0
  if (cols === 0) return true

  const originX = -(cols * CELL_SIZE) / 2
  const originZ = -(rows * CELL_SIZE) / 2
  const col = Math.floor((x - originX) / CELL_SIZE)
  const row = Math.floor((z - originZ) / CELL_SIZE)
  if (row < 0 || row >= rows || col < 0 || col >= cols) {
    return true
  }
  return grid[row][col] !== CELL_TYPES.PATH
}

/**
 * Exact 3D slab test of segment [p0 -> p1] against an axis-aligned Y range + 2D OBB or circle collider.
 * Returns normalized hit parameter t in [0, 1] or null if no hit.
 */
function intersectSegmentCollider3D(p0, p1, col, radius = FLARE_PROJECTILE_RADIUS) {
  if (!col || col.enabled === false || col.traversable || col.enemyOnly) {
    return null
  }

  const minY = (Number.isFinite(col.minY) ? col.minY : 0) - radius
  const maxY = (Number.isFinite(col.height) && col.height > 0 ? col.height : WALL_HEIGHT) + radius

  const dx = p1.x - p0.x
  const dy = p1.y - p0.y
  const dz = p1.z - p0.z

  let tMin = 0
  let tMax = 1

  if (Math.abs(dy) <= EPSILON) {
    if (p0.y < minY || p0.y > maxY) return null
  } else {
    let ty1 = (minY - p0.y) / dy
    let ty2 = (maxY - p0.y) / dy
    if (ty1 > ty2) {
      const tmp = ty1
      ty1 = ty2
      ty2 = tmp
    }
    if (ty1 > tMin) tMin = ty1
    if (ty2 < tMax) tMax = ty2
    if (tMin > tMax) return null
  }

  if (col.kind === COLLIDER_KIND_CIRCLE) {
    const r = (Number(col.radius) || 0.25) + radius
    const fx = p0.x - col.cx
    const fz = p0.z - col.cz
    const a = dx * dx + dz * dz
    if (a <= EPSILON) {
      return fx * fx + fz * fz <= r * r ? tMin : null
    }
    const b = 2 * (fx * dx + fz * dz)
    const c = fx * fx + fz * fz - r * r
    const disc = b * b - 4 * a * c
    if (disc < 0) return null
    const sqrtDisc = Math.sqrt(disc)
    const tc1 = (-b - sqrtDisc) / (2 * a)
    const tc2 = (-b + sqrtDisc) / (2 * a)
    if (tc1 > tMin) tMin = tc1
    if (tc2 < tMax) tMax = tc2
    if (tMin > tMax || tMax < 0 || tMin > 1) return null
    return Math.max(0, tMin)
  }

  if (col.kind === COLLIDER_KIND_OBB || (Number.isFinite(col.halfW) && Number.isFinite(col.halfD))) {
    const ux = Number.isFinite(col.ux) ? col.ux : 1
    const uz = Number.isFinite(col.uz) ? col.uz : 0
    const vx = Number.isFinite(col.vx) ? col.vx : 0
    const vz = Number.isFinite(col.vz) ? col.vz : 1
    const hw = (Number(col.halfW) || 0.25) + radius
    const hd = (Number(col.halfD) || 0.25) + radius

    const rx = p0.x - col.cx
    const rz = p0.z - col.cz

    const pU = rx * ux + rz * uz
    const dU = dx * ux + dz * uz
    if (Math.abs(dU) <= EPSILON) {
      if (pU < -hw || pU > hw) return null
    } else {
      let tu1 = (-hw - pU) / dU
      let tu2 = (hw - pU) / dU
      if (tu1 > tu2) {
        const tmp = tu1
        tu1 = tu2
        tu2 = tmp
      }
      if (tu1 > tMin) tMin = tu1
      if (tu2 < tMax) tMax = tu2
      if (tMin > tMax) return null
    }

    const pV = rx * vx + rz * vz
    const dV = dx * vx + dz * vz
    if (Math.abs(dV) <= EPSILON) {
      if (pV < -hd || pV > hd) return null
    } else {
      let tv1 = (-hd - pV) / dV
      let tv2 = (hd - pV) / dV
      if (tv1 > tv2) {
        const tmp = tv1
        tv1 = tv2
        tv2 = tmp
      }
      if (tv1 > tMin) tMin = tv1
      if (tv2 < tMax) tMax = tv2
      if (tMin > tMax) return null
    }

    if (tMax < 0 || tMin > 1) return null
    return Math.max(0, tMin)
  }

  return null
}

/**
 * Computes earliest swept obstacle hit along [p0 -> p1] against:
 * 1) Maze floor & ceiling
 * 2) Maze walls (CELL_TYPES.WALL & boundary) with fine geometric substeps
 * 3) Solid non-traversable vertical prop/door colliders from propCollisionIndex
 */
export function findEarliestEnvironmentHit(p0, p1, maze, propIndex = null, radius = FLARE_PROJECTILE_RADIUS) {
  const dx = p1.x - p0.x
  const dy = p1.y - p0.y
  const dz = p1.z - p0.z
  const segLen = Math.hypot(dx, dy, dz)

  let bestT = Infinity
  let hitKind = null

  // Floor & ceiling bounds
  const floorY = Math.max(0.03, radius * 0.5)
  const ceilY = Math.max(floorY + 0.5, WALL_HEIGHT - radius * 0.5)
  if (p0.y <= floorY) {
    return { t: 0, kind: 'floor', point: { x: p0.x, y: floorY, z: p0.z } }
  }
  if (p0.y >= ceilY) {
    return { t: 0, kind: 'ceiling', point: { x: p0.x, y: ceilY, z: p0.z } }
  }
  if (dy < -EPSILON && p1.y <= floorY) {
    const tFloor = (floorY - p0.y) / dy
    if (tFloor >= 0 && tFloor <= 1 && tFloor < bestT) {
      bestT = tFloor
      hitKind = 'floor'
    }
  } else if (dy > EPSILON && p1.y >= ceilY) {
    const tCeil = (ceilY - p0.y) / dy
    if (tCeil >= 0 && tCeil <= 1 && tCeil < bestT) {
      bestT = tCeil
      hitKind = 'ceiling'
    }
  }

  // Sweep maze grid walls using exact fine step (<= 0.06m) plus corner margin probes
  if (maze?.grid) {
    const steps = Math.max(1, Math.ceil(segLen / 0.06))
    const margin = Math.max(0.02, radius * 0.75)
    for (let s = 0; s <= steps; s += 1) {
      const t = s / steps
      if (t >= bestT) break
      const sx = p0.x + dx * t
      const sz = p0.z + dz * t
      if (
        isWallCellAtWorld(sx, sz, maze) ||
        isWallCellAtWorld(sx + margin, sz, maze) ||
        isWallCellAtWorld(sx - margin, sz, maze) ||
        isWallCellAtWorld(sx, sz + margin, maze) ||
        isWallCellAtWorld(sx, sz - margin, maze)
      ) {
        bestT = t
        hitKind = 'wall'
        break
      }
    }
  }

  // Swept test against prop/door/hiding colliders
  const colliders = propIndex?.colliders || maze?.propColliders?.colliders
  if (Array.isArray(colliders) && colliders.length > 0) {
    const minSegX = Math.min(p0.x, p1.x) - radius - 0.1
    const maxSegX = Math.max(p0.x, p1.x) + radius + 0.1
    const minSegZ = Math.min(p0.z, p1.z) - radius - 0.1
    const maxSegZ = Math.max(p0.z, p1.z) + radius + 0.1

    for (let i = 0; i < colliders.length; i += 1) {
      const col = colliders[i]
      if (!col || col.enabled === false || col.traversable || col.enemyOnly) continue
      if (
        col.maxX < minSegX ||
        col.minX > maxSegX ||
        col.maxZ < minSegZ ||
        col.minZ > maxSegZ
      ) {
        continue
      }
      const tProp = intersectSegmentCollider3D(p0, p1, col, radius)
      if (tProp !== null && tProp < bestT) {
        bestT = tProp
        hitKind = 'prop'
      }
    }
  }

  if (!Number.isFinite(bestT) || bestT > 1) {
    return null
  }
  const clampedT = Math.max(0, Math.min(1, bestT))
  return {
    t: clampedT,
    kind: hitKind || 'wall',
    point: {
      x: p0.x + dx * clampedT,
      y: p0.y + dy * clampedT,
      z: p0.z + dz * clampedT,
    },
  }
}

/**
 * Exact swept 3D segment vs finite upright cylinder intersection for active enemy silhouettes.
 */
export function intersectSegmentEnemyCylinder(
  p0,
  p1,
  enemyPos,
  hitRadius,
  hitHeight,
  projRadius = FLARE_PROJECTILE_RADIUS
) {
  if (!enemyPos) return null
  const r = Math.max(0.15, hitRadius + projRadius)
  const baseY = (Number.isFinite(enemyPos.y) ? enemyPos.y : 0) - projRadius
  const topY = baseY + Math.max(0.6, hitHeight) + projRadius * 2

  const dx = p1.x - p0.x
  const dy = p1.y - p0.y
  const dz = p1.z - p0.z

  let tMin = 0
  let tMax = 1

  if (Math.abs(dy) <= EPSILON) {
    if (p0.y < baseY || p0.y > topY) return null
  } else {
    let ty1 = (baseY - p0.y) / dy
    let ty2 = (topY - p0.y) / dy
    if (ty1 > ty2) {
      const tmp = ty1
      ty1 = ty2
      ty2 = tmp
    }
    if (ty1 > tMin) tMin = ty1
    if (ty2 < tMax) tMax = ty2
    if (tMin > tMax) return null
  }

  const fx = p0.x - enemyPos.x
  const fz = p0.z - enemyPos.z
  const a = dx * dx + dz * dz
  if (a <= EPSILON) {
    return fx * fx + fz * fz <= r * r ? tMin : null
  }

  const b = 2 * (fx * dx + fz * dz)
  const c = fx * fx + fz * fz - r * r
  const disc = b * b - 4 * a * c
  if (disc < 0) return null

  const sqrtDisc = Math.sqrt(disc)
  const tc1 = (-b - sqrtDisc) / (2 * a)
  const tc2 = (-b + sqrtDisc) / (2 * a)
  if (tc1 > tMin) tMin = tc1
  if (tc2 < tMax) tMax = tc2
  if (tMin > tMax || tMax < 0 || tMin > 1) return null
  return Math.max(0, tMin)
}

/**
 * Resolves a swept flare projectile substep against maze walls, vertical props, and active enemies.
 * Guarantees walls/solid tall props block enemies behind them and at most one enemy is impacted.
 */
export function resolveSweptFlareStep(p0, p1, maze, propIndex = null, enemies = null, options = {}) {
  const projRadius = Number.isFinite(options?.radius)
    ? options.radius
    : FLARE_PROJECTILE_RADIUS
  const envHit = findEarliestEnvironmentHit(p0, p1, maze, propIndex, projRadius)
  const envLimitT = envHit ? envHit.t : 1.0001

  let bestEnemy = null
  let bestEnemyT = envLimitT
  const dx = p1.x - p0.x
  const dy = p1.y - p0.y
  const dz = p1.z - p0.z

  if (enemies) {
    for (const enemy of enemies) {
      if (!enemy || enemy.isDisposed || !enemy.worldPos) continue
      const enemyType = enemy.getType?.() || enemy.type
      const baseRadius = enemy.config?.radius ?? 0.52
      const { height, radius } = getEnemyFlareHitDimensions(enemyType, baseRadius)
      const tHit = intersectSegmentEnemyCylinder(
        p0,
        p1,
        enemy.worldPos,
        radius,
        height,
        projRadius
      )
      if (tHit !== null && tHit < bestEnemyT) {
        bestEnemyT = tHit
        bestEnemy = enemy
      }
    }
  }

  if (bestEnemy && (!envHit || bestEnemyT < envHit.t)) {
    return {
      hit: true,
      kind: 'enemy',
      t: bestEnemyT,
      enemy: bestEnemy,
      point: {
        x: p0.x + dx * bestEnemyT,
        y: p0.y + dy * bestEnemyT,
        z: p0.z + dz * bestEnemyT,
      },
    }
  }

  if (envHit) {
    return {
      hit: true,
      kind: envHit.kind,
      t: envHit.t,
      enemy: null,
      point: envHit.point,
    }
  }

  return {
    hit: false,
    kind: null,
    t: 1,
    enemy: null,
    point: { x: p1.x, y: p1.y, z: p1.z },
  }
}
