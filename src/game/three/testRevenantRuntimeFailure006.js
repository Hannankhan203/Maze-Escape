// Verification suite for Revenant runtime failure 006 recovery and pathfinding
import assert from 'node:assert/strict'
import { generateMaze } from '../generation/mazeGenerator.js'
import { gridToWorld } from '../world/worldCoords.js'
import { resolveGridCollision } from '../world/gridCollision.js'
import {
  buildPropCollisionIndex,
  registerDynamicCollider,
} from '../world/propCollision.js'
import { HIDING_SPOT_TYPES } from '../mechanics/hidingConfig.js'
import {
  REVENANT_HIDING_DENIAL_MESSAGE,
  MazeSceneEngine,
} from './MazeSceneEngine.js'
import { ENEMY_STATES, ENEMY_TYPES } from './EnemyAgent.js'

console.log('=================================================================')
console.log('MAZE-REVENANT-RUNTIME-FAILURE-006 — RUNTIME REGRESSION TEST SUITE')
console.log('=================================================================')

function createMockHost() {
  return {
    clientWidth: 800,
    clientHeight: 600,
    appendChild() {},
    removeChild() {},
  }
}

function createMockRenderer() {
  return {
    domElement: {
      parentNode: null,
      style: {},
      addEventListener() {},
      removeEventListener() {},
    },
    shadowMap: { enabled: false },
    toneMapping: null,
    toneMappingExposure: 1,
    outputColorSpace: null,
    setPixelRatio() {},
    setSize() {},
    render() {},
    dispose() {},
  }
}

function createEngine(maze, extraOptions = {}) {
  const engine = new MazeSceneEngine(createMockHost(), {
    createRenderer: () => createMockRenderer(),
    enemies: { autoSpawn: false },
    audio: { enabled: false },
    ...extraOptions,
  })
  engine.setMaze(maze)
  engine.cancelSpawnSequence?.({ syncYaw: false })
  return engine
}

function angleDiffAbs(a, b) {
  let d = a - b
  while (d > Math.PI) d -= Math.PI * 2
  while (d < -Math.PI) d += Math.PI * 2
  return Math.abs(d)
}

function createOpenArenaMaze(size = 9) {
  const grid = Array.from({ length: size }, (_, r) =>
    Array.from({ length: size }, (_, c) =>
      r === 0 || r === size - 1 || c === 0 || c === size - 1 ? 1 : 0
    )
  )
  return {
    id: 'open-arena-006',
    seed: 6001,
    rows: size,
    cols: size,
    grid,
    exit: { row: 1, col: 1 },
    hidingSpots: [],
  }
}

function createSpotArenaMaze(spotType) {
  const grid = [
    [1, 1, 1, 1, 1, 1, 1],
    [1, 0, 0, 0, 0, 0, 1],
    [1, 0, 0, 0, 0, 0, 1],
    [1, 0, 0, 0, 0, 0, 1],
    [1, 1, 1, 1, 1, 1, 1],
  ]
  const maze = {
    id: `spot-arena-006-${spotType}`,
    seed: 6002,
    rows: grid.length,
    cols: grid[0].length,
    grid,
    exit: { row: 3, col: 5 },
    hidingSpots: [],
  }
  const sw = gridToWorld(1, 3, maze)
  maze.hidingSpots = [
    {
      id: `spot-006-${spotType}`,
      type: spotType,
      row: 1,
      col: 3,
      x: sw.x,
      z: sw.z,
      wallRow: 0,
      wallCol: 3,
      wallSide: 'north',
      yaw: 0,
    },
  ]
  return maze
}

const ALL_SPOT_TYPES = [
  HIDING_SPOT_TYPES.METAL_CUPBOARD,
  HIDING_SPOT_TYPES.ELEVATED_PLATFORM,
  HIDING_SPOT_TYPES.PIPE_CRAWLSPACE,
  HIDING_SPOT_TYPES.MACHINERY_HIDING,
  HIDING_SPOT_TYPES.WALL_ALCOVE,
  HIDING_SPOT_TYPES.HEAVY_INDUSTRIAL_CURTAINS,
  HIDING_SPOT_TYPES.FLOOR_HATCH,
  HIDING_SPOT_TYPES.STORAGE_SHELVES,
]

let passed = 0
function runTest(id, name, fn) {
  fn()
  passed += 1
  console.log(`[PASS] ${id} — ${name}`)
}

// =========================================================================
// CATEGORY 1: COMBAT TRACKING (DEFECT 01)
// =========================================================================

runTest('06-COM-01', 'Circling clockwise at r=2.1m keeps Revenant continuously tracking, repositioning, and delivering repeated attacks', () => {
  const maze = createOpenArenaMaze(9)
  let hits = 0
  const engine = createEngine(maze, {
    onPlayerDamage: () => {
      hits += 1
    },
  })
  const center = gridToWorld(4, 4, maze)
  const revenant = engine.spawnEnemy({ type: ENEMY_TYPES.REVENANT, spawnCell: { row: 4, col: 4 } })
  revenant.state = ENEMY_STATES.CHASE
  revenant.awareness = 1

  let maxYawErrAfterWarmup = 0
  let movingChaseFrames = 0
  let totalChaseFrames = 0

  for (let i = 0; i < 480; i += 1) {
    const t = i / 60
    const ang = t * 1.45 // clockwise orbit
    engine.setPlayerWorldPosition(
      center.x + Math.cos(ang) * 2.1,
      0,
      center.z + Math.sin(ang) * 2.1,
      { immediate: true }
    )
    engine.damageImmunityTimer = 0
    engine.health = 100
    engine.stepFrame(1 / 60)

    if (revenant.state === ENEMY_STATES.CHASE) {
      totalChaseFrames += 1
      if (revenant.isMovingThisFrame) movingChaseFrames += 1
    }
    if (i >= 45) {
      const p = engine.getPlayerWorldPosition()
      const desiredYaw = Math.atan2(-(p.x - revenant.worldPos.x), -(p.z - revenant.worldPos.z))
      maxYawErrAfterWarmup = Math.max(maxYawErrAfterWarmup, angleDiffAbs(desiredYaw, revenant.yaw))
    }
  }

  assert.ok(hits >= 2, `Expected >= 2 hits against CW circling player, got ${hits}`)
  assert.ok(
    maxYawErrAfterWarmup < (55 * Math.PI) / 180,
    `Expected max tracking yaw error < 55 deg, got ${((maxYawErrAfterWarmup * 180) / Math.PI).toFixed(1)} deg`
  )
  assert.ok(
    totalChaseFrames > 0 && movingChaseFrames / totalChaseFrames >= 0.7,
    `Expected Revenant to actively reposition during chase/cooldown (>=70% moving frames), got ${movingChaseFrames}/${totalChaseFrames}`
  )
  engine.dispose()
})

runTest('06-COM-02', 'Circling counter-clockwise and rapid direction reversals stay tracked without freezing', () => {
  const maze = createOpenArenaMaze(9)
  let hits = 0
  const engine = createEngine(maze, {
    onPlayerDamage: () => {
      hits += 1
    },
  })
  const center = gridToWorld(4, 4, maze)
  const revenant = engine.spawnEnemy({ type: ENEMY_TYPES.REVENANT, spawnCell: { row: 4, col: 4 } })
  revenant.state = ENEMY_STATES.CHASE
  revenant.awareness = 1

  let ang = 0
  let maxYawErr = 0
  let sumYawErr = 0
  let yawSamples = 0
  for (let i = 0; i < 480; i += 1) {
    const dir = Math.floor(i / 75) % 2 === 0 ? -1 : 1 // CCW then rapid reversal every 1.25s
    ang += dir * (1.55 / 60)
    engine.setPlayerWorldPosition(
      center.x + Math.cos(ang) * 1.95,
      0,
      center.z + Math.sin(ang) * 1.95,
      { immediate: true }
    )
    engine.damageImmunityTimer = 0
    engine.health = 100
    engine.stepFrame(1 / 60)

    if (i >= 45) {
      const p = engine.getPlayerWorldPosition()
      const desiredYaw = Math.atan2(-(p.x - revenant.worldPos.x), -(p.z - revenant.worldPos.z))
      const err = angleDiffAbs(desiredYaw, revenant.yaw)
      maxYawErr = Math.max(maxYawErr, err)
      sumYawErr += err
      yawSamples += 1
    }
  }

  const meanYawErr = sumYawErr / Math.max(1, yawSamples)
  assert.ok(hits >= 2, `Expected >= 2 hits during CCW + reversal circling, got ${hits}`)
  assert.ok(
    meanYawErr < (35 * Math.PI) / 180,
    `Expected mean tracking yaw error < 35 deg during rapid reversal, got ${((meanYawErr * 180) / Math.PI).toFixed(1)} deg`
  )
  assert.ok(
    maxYawErr < (95 * Math.PI) / 180,
    `Expected peak tracking yaw error < 95 deg during rapid reversal, got ${((maxYawErr * 180) / Math.PI).toFixed(1)} deg`
  )
  engine.dispose()
})

runTest('06-COM-03', 'Close circling from PATROL acquires and attacks smoothly without resetting awareness', () => {
  const maze = createOpenArenaMaze(9)
  let hits = 0
  const engine = createEngine(maze, {
    onPlayerDamage: () => {
      hits += 1
    },
  })
  const center = gridToWorld(4, 4, maze)
  const revenant = engine.spawnEnemy({ type: ENEMY_TYPES.REVENANT, spawnCell: { row: 4, col: 4 } })
  revenant.state = ENEMY_STATES.PATROL
  revenant.awareness = 0
  revenant.yaw = 0

  for (let i = 0; i < 360; i += 1) {
    const t = i / 60
    const ang = Math.PI + t * 1.6 // starts behind Revenant at r=1.8m and circles
    engine.setPlayerWorldPosition(
      center.x + Math.cos(ang) * 1.8,
      0,
      center.z + Math.sin(ang) * 1.8,
      { immediate: true }
    )
    engine.damageImmunityTimer = 0
    engine.health = 100
    engine.stepFrame(1 / 60)
  }

  assert.ok(hits >= 2, `Expected >= 2 hits when player closely circles PATROL Revenant, got ${hits}`)
  assert.ok(
    revenant.state === ENEMY_STATES.CHASE || revenant.state === ENEMY_STATES.ATTACK,
    `Expected active combat state, got ${revenant.state}`
  )
  engine.dispose()
})

runTest('06-COM-04', 'Attack wind-up smoothly rotates (no instant snap) and solid wall always blocks melee damage', () => {
  const grid = [
    [1, 1, 1, 1, 1],
    [1, 0, 1, 0, 1],
    [1, 0, 1, 0, 1],
    [1, 1, 1, 1, 1],
  ]
  const maze = {
    id: 'wall-block-006',
    seed: 6003,
    rows: 4,
    cols: 5,
    grid,
    exit: { row: 1, col: 1 },
    hidingSpots: [],
  }
  let hits = 0
  const engine = createEngine(maze, {
    onPlayerDamage: () => {
      hits += 1
    },
  })
  const left = gridToWorld(1, 1, maze)
  const right = gridToWorld(1, 3, maze)
  const revenant = engine.spawnEnemy({ type: ENEMY_TYPES.REVENANT, spawnCell: { row: 1, col: 1 } })
  revenant.worldPos.x = left.x + 1.15
  revenant.worldPos.z = left.z
  revenant.state = ENEMY_STATES.ATTACK
  revenant.attackTimer = 0
  revenant.hasDealtDamageInAttack = false
  revenant.yaw = Math.PI // facing +Z initially

  // Place player on the other side of the solid wall cell (1,2)
  engine.setPlayerWorldPosition(right.x - 1.15, 0, right.z, { immediate: true })
  const yawBefore = revenant.yaw
  engine.stepFrame(1 / 60)
  const firstFrameYawDelta = angleDiffAbs(revenant.yaw, yawBefore)
  assert.ok(
    firstFrameYawDelta < 0.35,
    `Expected smooth wind-up rotation (no instant snap), got ${(firstFrameYawDelta * 180 / Math.PI).toFixed(1)} deg on 1st frame`
  )

  for (let i = 0; i < 90; i += 1) {
    engine.stepFrame(1 / 60)
  }
  assert.equal(hits, 0, 'Revenant must NEVER deal damage through a solid wall')
  engine.dispose()
})

// =========================================================================
// CATEGORY 2: CORNER NAVIGATION (DEFECT 02)
// =========================================================================

runTest('06-NAV-01', '90-degree corner pursuit rounds smoothly with zero sideways oscillation and catches player', () => {
  // L-shaped corridor with a corner prop obstructing naive cutting
  const grid = [
    [1, 1, 1, 1, 1, 1],
    [1, 0, 0, 0, 0, 1],
    [1, 1, 1, 1, 0, 1],
    [1, 1, 1, 1, 0, 1],
    [1, 1, 1, 1, 0, 1],
    [1, 1, 1, 1, 1, 1],
  ]
  const maze = {
    id: 'corner-006',
    seed: 6004,
    rows: 6,
    cols: 6,
    grid,
    exit: { row: 4, col: 4 },
    hidingSpots: [],
  }
  const engine = createEngine(maze)
  const startW = gridToWorld(1, 1, maze)
  const pivotW = gridToWorld(1, 4, maze)
  const endW = gridToWorld(4, 4, maze)

  const revenant = engine.spawnEnemy({ type: ENEMY_TYPES.REVENANT, spawnCell: { row: 1, col: 1 } })
  revenant.worldPos.x = startW.x
  revenant.worldPos.z = startW.z
  revenant.yaw = -Math.PI / 2 // face +X east down the corridor toward the player
  revenant.state = ENEMY_STATES.CHASE
  revenant.awareness = 1
  revenant.loseSightTimer = revenant.config.loseSightDuration

  let sharpReversals = 0
  let chaseStops = 0
  let prevVx = 0
  let prevVz = 0
  let hits = 0
  engine._onPlayerDamage = () => {
    hits += 1
  }

  // Player runs ahead to pivot (1,4) then turns 90 deg south down to (4,4) and stops at (3,4)
  const stopW = gridToWorld(3, 4, maze)
  for (let i = 0; i < 420; i += 1) {
    const t = i / 60
    let px
    let pz
    if (t < 1.2) {
      const f = t / 1.2
      px = gridToWorld(1, 2, maze).x + (pivotW.x - gridToWorld(1, 2, maze).x) * f
      pz = pivotW.z
    } else if (t < 3.4) {
      const f = (t - 1.2) / 2.2
      px = pivotW.x
      pz = pivotW.z + (stopW.z - pivotW.z) * f
    } else {
      px = stopW.x
      pz = stopW.z
    }
    engine.setPlayerWorldPosition(px, 0, pz, { immediate: true })
    engine.damageImmunityTimer = 0
    engine.health = 100

    const bx0 = revenant.worldPos.x
    const bz0 = revenant.worldPos.z
    engine.stepFrame(1 / 60)
    const vx = (revenant.worldPos.x - bx0) * 60
    const vz = (revenant.worldPos.z - bz0) * 60
    const spd = Math.hypot(vx, vz)
    const prevSpd = Math.hypot(prevVx, prevVz)

    const distP = Math.hypot(revenant.worldPos.x - px, revenant.worldPos.z - pz)
    if (distP > revenant.config.attackRange + 0.3) {
      if (spd > 0.3 && prevSpd > 0.3) {
        const dot = (vx * prevVx + vz * prevVz) / (spd * prevSpd)
        if (dot < -0.25) sharpReversals += 1
      }
      if (spd < 0.05 && revenant.state === ENEMY_STATES.CHASE) {
        chaseStops += 1
      }
    }
    prevVx = vx
    prevVz = vz
  }

  const finalDist = Math.hypot(revenant.worldPos.x - stopW.x, revenant.worldPos.z - stopW.z)
  assert.equal(sharpReversals, 0, `Expected 0 sharp sideways reversals around 90-deg corner, got ${sharpReversals}`)
  assert.ok(chaseStops <= 2, `Expected <= 2 stalled frames during corner chase, got ${chaseStops}`)
  assert.ok(
    finalDist <= 2.35 || hits >= 1,
    `Expected Revenant to round 90-deg corner and close on player (finalDist=${finalDist.toFixed(2)}, hits=${hits}, endW=${endW.z})`
  )
  engine.dispose()
})

// =========================================================================
// CATEGORY 3: OFF-CENTER NAVIGATION & PROP AVOIDANCE (DEFECT 03)
// =========================================================================

runTest('06-NAV-02', 'Revenant navigates off-center floor space and cleanly circumvents crates, machinery, and shelves props', () => {
  const grid = [
    [1, 1, 1, 1, 1, 1, 1, 1],
    [1, 0, 0, 0, 0, 0, 0, 1],
    [1, 0, 0, 0, 0, 0, 0, 1],
    [1, 1, 1, 1, 1, 1, 1, 1],
  ]
  const maze = {
    id: 'props-006',
    seed: 6005,
    rows: 4,
    cols: 8,
    grid,
    exit: { row: 2, col: 6 },
    hidingSpots: [],
  }
  const engine = createEngine(maze)
  const propIndex = engine._propCollisionIndex || buildPropCollisionIndex([], maze)
  engine._propCollisionIndex = propIndex
  maze.propColliders = propIndex

  // Place solid crate, machinery, and storage-shelf style prop colliders directly across Revenant's path
  const c2 = gridToWorld(1, 2, maze)
  const c3 = gridToWorld(1, 3, maze)
  const c3b = gridToWorld(2, 3, maze)
  assert.ok(
    registerDynamicCollider(propIndex, {
      id: 'prop-crate-006',
      ownerId: 'prop-crate-006',
      propType: 'crate',
      kind: 'obb',
      cx: c2.x,
      cz: c2.z,
      halfW: 0.52,
      halfD: 0.52,
      yaw: 0,
      enabled: true,
      traversable: false,
    }),
    'crate collider must register'
  )
  assert.ok(
    registerDynamicCollider(propIndex, {
      id: 'prop-machinery-006',
      ownerId: 'prop-machinery-006',
      propType: 'machinery',
      kind: 'obb',
      cx: c3.x - 0.3,
      cz: c3.z - 0.15,
      halfW: 0.58,
      halfD: 0.5,
      yaw: 0.2,
      enabled: true,
      traversable: false,
    }),
    'machinery collider must register'
  )
  assert.ok(
    registerDynamicCollider(propIndex, {
      id: 'prop-shelf-006',
      ownerId: 'prop-shelf-006',
      propType: 'storage_shelf',
      kind: 'obb',
      cx: c3b.x + 0.6,
      cz: c3b.z - 0.5,
      halfW: 0.55,
      halfD: 0.42,
      yaw: 0,
      enabled: true,
      traversable: false,
    }),
    'storage shelf collider must register'
  )

  const startW = gridToWorld(1, 1, maze)
  const targetW = gridToWorld(1, 4, maze)
  const revenant = engine.spawnEnemy({ type: ENEMY_TYPES.REVENANT, spawnCell: { row: 1, col: 1 } })
  revenant.worldPos.x = startW.x + 1.0
  revenant.worldPos.z = startW.z - 0.7 // off-center start (~9.6m from player, inside 10.5m visionRange)
  revenant.yaw = -Math.PI / 2
  revenant.state = ENEMY_STATES.CHASE
  revenant.awareness = 1
  revenant.loseSightTimer = revenant.config.loseSightDuration
  const playerTargetX = targetW.x - 0.5
  const playerTargetZ = targetW.z + 0.9
  revenant.lastKnownPlayerPos = { x: playerTargetX, y: 0, z: playerTargetZ }
  revenant.lastKnownPlayerCell = { row: 1, col: 4 }
  engine.setPlayerWorldPosition(playerTargetX, 0, playerTargetZ, { immediate: true })

  let offCenterSamples = 0
  let totalSamples = 0
  let propClipViolations = 0
  let sharpOsc = 0
  let prevVx = 0
  let prevVz = 0
  const corridorAxisZ = startW.z

  for (let i = 0; i < 420; i += 1) {
    const bx0 = revenant.worldPos.x
    const bz0 = revenant.worldPos.z
    engine.damageImmunityTimer = 0
    engine.health = 100
    engine.stepFrame(1 / 60)

    const cell = revenant.getGridCell()
    if (cell) {
      // Measure true perpendicular lateral displacement from the east-west corridor centerline (Z axis)
      const perpLateralOffset = Math.abs(revenant.worldPos.z - corridorAxisZ)
      if (perpLateralOffset > 0.22) offCenterSamples += 1
      totalSamples += 1
    }

    const colCheck = resolveGridCollision(revenant.worldPos.x, revenant.worldPos.z, maze, {
      radius: revenant.config.radius,
      propColliders: propIndex,
    })
    if (Math.hypot(colCheck.x - revenant.worldPos.x, colCheck.z - revenant.worldPos.z) > 0.12) {
      propClipViolations += 1
    }

    const vx = (revenant.worldPos.x - bx0) * 60
    const vz = (revenant.worldPos.z - bz0) * 60
    const spd = Math.hypot(vx, vz)
    const prevSpd = Math.hypot(prevVx, prevVz)
    if (spd > 0.3 && prevSpd > 0.3) {
      const dot = (vx * prevVx + vz * prevVz) / (spd * prevSpd)
      if (dot < -0.35) sharpOsc += 1
    }
    prevVx = vx
    prevVz = vz
  }

  const finalDist = Math.hypot(
    revenant.worldPos.x - playerTargetX,
    revenant.worldPos.z - playerTargetZ
  )
  assert.ok(finalDist <= 2.2, `Expected Revenant to bypass all 3 props and reach player, finalDist=${finalDist.toFixed(2)}`)
  assert.equal(propClipViolations, 0, `Expected 0 prop/wall clip violations, got ${propClipViolations}`)
  assert.ok(sharpOsc <= 2, `Expected <= 2 oscillation reversals around props, got ${sharpOsc}`)
  assert.ok(
    offCenterSamples / Math.max(1, totalSamples) >= 0.55,
    `Expected >= 55% perpendicular off-center corridor movement, got ${offCenterSamples}/${totalSamples}`
  )
  engine.dispose()
})

// =========================================================================
// CATEGORY 4: STANDING BESIDE HIDING SPOTS TOUCHING WALL (DEFECT 04)
// =========================================================================

runTest('06-HID-BESIDE', 'Player standing beside hiding spot touching wall (WITHOUT hiding) is pursued and attacked across all 8 spot types', () => {
  for (const spotType of ALL_SPOT_TYPES) {
    const maze = createSpotArenaMaze(spotType)
    let hits = 0
    const engine = createEngine(maze, {
      onPlayerDamage: () => {
        hits += 1
      },
    })
    const spot = engine.hidingSpotManager.getHidingSpot(`spot-006-${spotType}`)
    assert.ok(spot, `Spot ${spotType} must exist`)

    // Place player right beside the hiding spot touching the north wall (NOT hiding!)
    const besideRawX = spot.worldPos.x + 1.45
    const besideRawZ = spot.worldPos.z - 1.35
    const safeBeside = resolveGridCollision(besideRawX, besideRawZ, maze, {
      radius: 0.35,
      propColliders: engine._propCollisionIndex,
    })
    engine.setPlayerWorldPosition(safeBeside.x, 0, safeBeside.z, { immediate: true })
    assert.equal(engine.hidingSpotManager.isPlayerHiding(), false, `${spotType}: player is NOT hiding`)

    // Spawn Revenant on the opposite side of the hiding spot so it must skirt around the hiding spot collider!
    const revenant = engine.spawnEnemy({ type: ENEMY_TYPES.REVENANT, spawnCell: { row: 2, col: 2 } })
    revenant.worldPos.x = spot.worldPos.x - 1.8
    revenant.worldPos.z = spot.worldPos.z + 1.5
    revenant.yaw = Math.atan2(-(safeBeside.x - revenant.worldPos.x), -(safeBeside.z - revenant.worldPos.z))
    revenant.state = ENEMY_STATES.CHASE
    revenant.awareness = 1
    revenant.loseSightTimer = revenant.config.loseSightDuration

    let confusedIdleOrSearchFrames = 0
    for (let i = 0; i < 360; i += 1) {
      engine.damageImmunityTimer = 0
      engine.health = 100
      engine.stepFrame(1 / 60)
      if (revenant.state === ENEMY_STATES.IDLE || revenant.state === ENEMY_STATES.SEARCH) {
        confusedIdleOrSearchFrames += 1
      }
    }

    assert.equal(
      confusedIdleOrSearchFrames,
      0,
      `${spotType}: Revenant must never drop to IDLE/SEARCH while player stands visibly beside spot`
    )
    assert.ok(
      hits >= 2,
      `${spotType}: Expected >= 2 attacks when player stands beside spot touching wall, got ${hits}`
    )
    engine.dispose()
  }
})

// =========================================================================
// CATEGORY 5: AUTHORITATIVE HIDING DENIAL ACROSS ALL 8 SPOTS & ROUTES (DEFECT 05)
// =========================================================================

runTest('06-HID-DENY-ALL8', 'All 8 hiding spots enforce authoritative Revenant threat denial on 1st attempt across all input & API routes while preserving unaware/occluded/stunned hiding', () => {
  for (const spotType of ALL_SPOT_TYPES) {
    const maze = createSpotArenaMaze(spotType)
    const denials = []
    const engine = createEngine(maze, {
      onHidingDenied: (d) => denials.push(d),
    })
    const spot = engine.hidingSpotManager.getHidingSpot(`spot-006-${spotType}`)
    const ax = spot.entryAnchor.x
    const az = spot.entryAnchor.z
    engine.setPlayerWorldPosition(ax, 0, az, { immediate: true })

    const revenant = engine.spawnEnemy({ type: ENEMY_TYPES.REVENANT, spawnCell: { row: 2, col: 3 } })

    // 1) PATROL facing player at 3.8m during live simulation (exact Defect 05 manual repro!)
    revenant.worldPos.x = ax
    revenant.worldPos.z = az + 3.8
    revenant.yaw = 0 // -Z faces north directly at player
    revenant.state = ENEMY_STATES.PATROL
    revenant.awareness = 0
    engine.stepFrame(1 / 60)
    revenant.awareness = 0 // even if awareness is still 0 on a live Revenant facing the player!
    const rPatrolFace = engine.handlePrimaryAction()
    assert.equal(rPatrolFace?.action, 'hide_denied', `${spotType}: PATROL facing 3.8m aw=0 MUST deny on 1st attempt`)
    assert.equal(rPatrolFace?.message, REVENANT_HIDING_DENIAL_MESSAGE)
    assert.equal(engine.isPlayerInActiveHidingController(), false)
    assert.equal(engine.hidingSpotManager.isPlayerHiding(), false)

    // 2) Pointer/mouse click route (with NDC payload)
    const rClick = engine.handlePrimaryAction({ ndc: { x: 0, y: 0 }, source: 'mouse' })
    assert.equal(rClick?.action, 'hide_denied', `${spotType}: pointer/mouse click route MUST deny`)

    // 3) Direct HidingSpotManager.enterSpot() bypass attempt
    const rDirectMgr = engine.hidingSpotManager.enterSpot(spot.id)
    assert.equal(rDirectMgr?.action, 'hide_denied', `${spotType}: direct enterSpot() MUST deny`)
    assert.equal(engine.hidingSpotManager.isPlayerHiding(), false)

    // 4) IDLE facing player at 3.5m, awareness = 0
    revenant.state = ENEMY_STATES.IDLE
    revenant.awareness = 0
    revenant.worldPos.z = az + 3.5
    const rIdleFace = engine.handlePrimaryAction()
    assert.equal(rIdleFace?.action, 'hide_denied', `${spotType}: IDLE facing 3.5m aw=0 MUST deny`)

    // 5) PATROL close proximity behind (1.9m, facing away, aw = 0)
    revenant.state = ENEMY_STATES.PATROL
    revenant.awareness = 0
    revenant.worldPos.z = az + 1.9
    revenant.yaw = Math.PI // facing +Z away
    const rCloseBehind = engine.handlePrimaryAction()
    assert.equal(rCloseBehind?.action, 'hide_denied', `${spotType}: close proximity 1.9m MUST deny`)

    // 6) Active CHASE and ATTACK
    revenant.state = ENEMY_STATES.CHASE
    revenant.worldPos.z = az + 5.0
    assert.equal(engine.handlePrimaryAction()?.action, 'hide_denied', `${spotType}: CHASE MUST deny`)
    revenant.state = ENEMY_STATES.ATTACK
    assert.equal(engine.handlePrimaryAction()?.action, 'hide_denied', `${spotType}: ATTACK MUST deny`)

    // 7) Legitimate hiding MUST succeed when Revenant is stunned
    revenant.applyStun(2.0, 'stun-006')
    const rStunned = engine.handlePrimaryAction()
    assert.notEqual(rStunned?.action, 'hide_denied', `${spotType}: hiding MUST succeed when Revenant is stunned`)
    engine._abortAnyEnteringHidingController('test_reset')
    revenant.clearTemporaryEffects()

    // 8) Legitimate hiding MUST succeed when Revenant is unaware facing AWAY beyond close proximity (4.5m, aw=0)
    revenant.state = ENEMY_STATES.PATROL
    revenant.awareness = 0
    revenant.loseSightTimer = 0
    revenant._postAttackThreatTimer = 0
    revenant._postExitThreatTimer = 0
    revenant.worldPos.x = ax
    revenant.worldPos.z = az + 4.5
    revenant.yaw = Math.PI // facing +Z away
    const rUnawareAway = engine.handlePrimaryAction()
    assert.notEqual(rUnawareAway?.action, 'hide_denied', `${spotType}: unaware PATROL Revenant facing away at 4.5m MUST allow hiding`)
    assert.ok(denials.length >= 1, `${spotType}: HUD denial notification must have fired`)
    engine.dispose()
  }
})

// =========================================================================
// CATEGORY 6: COMBAT + CONCEALMENT LIFECYCLE & POST-EXIT RECOVERY (DEFECT 06)
// =========================================================================

runTest('06-LIFE-01', 'Mid-entry Revenant spot immediately aborts entry at anchor across all 8 spots (never commits concealed with COVER BLOWN)', () => {
  for (const spotType of ALL_SPOT_TYPES) {
    const maze = createSpotArenaMaze(spotType)
    const engine = createEngine(maze)
    const spot = engine.hidingSpotManager.getHidingSpot(`spot-006-${spotType}`)
    const ax = spot.entryAnchor.x
    const az = spot.entryAnchor.z
    engine.setPlayerWorldPosition(ax, 0, az, { immediate: true })

    const revenant = engine.spawnEnemy({ type: ENEMY_TYPES.REVENANT, spawnCell: { row: 2, col: 3 } })
    revenant.worldPos.x = ax
    revenant.worldPos.z = az + 4.5
    revenant.yaw = Math.PI // unaware facing away initially
    revenant.state = ENEMY_STATES.PATROL
    revenant.awareness = 0

    // Start legitimate entry
    const startRes = engine.handlePrimaryAction()
    assert.notEqual(startRes?.action, 'hide_denied', `${spotType}: initial unaware entry starts`)
    engine.stepFrame(1 / 60)

    // Mid-entry, Revenant turns directly toward player!
    revenant.yaw = 0
    revenant.worldPos.z = az + 3.4
    for (let i = 0; i < 6; i += 1) {
      engine.stepFrame(1 / 60)
    }

    assert.equal(
      engine.isPlayerInActiveHidingController(),
      false,
      `${spotType}: mid-entry Revenant spot MUST abort active hiding controller immediately`
    )
    assert.equal(
      engine.hidingSpotManager.isPlayerHiding(),
      false,
      `${spotType}: player MUST NOT commit to concealed when spotted mid-entry by Revenant`
    )
    engine.dispose()
  }
})

runTest('06-LIFE-02', 'Warding Charm absorbing a Revenant hit during entry STILL aborts hiding entry cleanly', () => {
  const maze = createSpotArenaMaze(HIDING_SPOT_TYPES.STORAGE_SHELVES)
  const engine = createEngine(maze)
  const spot = engine.hidingSpotManager.getHidingSpot(`spot-006-${HIDING_SPOT_TYPES.STORAGE_SHELVES}`)
  const ax = spot.entryAnchor.x
  const az = spot.entryAnchor.z
  engine.setPlayerWorldPosition(ax, 0, az, { immediate: true })
  engine._activeEffects = { ...(engine._activeEffects || {}), wardingCharmsCount: 1 }

  const res = engine.handlePrimaryAction()
  assert.notEqual(res?.action, 'hide_denied')
  assert.equal(engine.storageShelvesController.isEntering(), true)

  engine.applyDamage(40, { enemyId: 'revenant-test', enemyType: ENEMY_TYPES.REVENANT })
  assert.equal(engine.storageShelvesController.isEntering(), false, 'Warding Charm hit must still abort entering hiding')
  assert.equal(engine.hidingSpotManager.isPlayerHiding(), false)
  engine.dispose()
})

runTest('06-LIFE-03', 'Compromised (COVER BLOWN) hiding spot allows Revenant to strike, force exit, and resume continuous follow-up attacks after exit', () => {
  for (const spotType of [
    HIDING_SPOT_TYPES.STORAGE_SHELVES,
    HIDING_SPOT_TYPES.METAL_CUPBOARD,
    HIDING_SPOT_TYPES.MACHINERY_HIDING,
    HIDING_SPOT_TYPES.WALL_ALCOVE,
  ]) {
    const maze = createSpotArenaMaze(spotType)
    let hitsWhileConcealed = 0
    let hitsAfterExit = 0
    let exitedYet = false
    const engine = createEngine(maze, {
      onPlayerDamage: () => {
        if (!exitedYet && engine.hidingSpotManager.isPlayerHiding()) {
          hitsWhileConcealed += 1
        } else {
          hitsAfterExit += 1
        }
      },
    })
    const spot = engine.hidingSpotManager.getHidingSpot(`spot-006-${spotType}`)
    const ax = spot.entryAnchor.x
    const az = spot.entryAnchor.z
    engine.setPlayerWorldPosition(ax, 0, az, { immediate: true })

    // Enter legitimately while no Revenant is nearby
    const enterRes = engine.handlePrimaryAction()
    assert.notEqual(enterRes?.action, 'hide_denied')
    for (let i = 0; i < 180; i += 1) {
      engine.stepFrame(1 / 60)
      if (engine.hidingSpotManager.isPlayerHiding()) break
    }
    assert.equal(engine.hidingSpotManager.isPlayerHiding(), true, `${spotType}: player legitimately concealed`)

    // Now compromise cover (e.g., flashlight leak / COVER BLOWN) and spawn Revenant approaching spot
    spot.compromised = true
    const revenant = engine.spawnEnemy({ type: ENEMY_TYPES.REVENANT, spawnCell: { row: 2, col: 3 } })
    revenant.worldPos.x = ax
    revenant.worldPos.z = az + 2.4
    revenant.yaw = 0
    revenant.state = ENEMY_STATES.CHASE
    revenant.awareness = 1

    // Step until Revenant flushes player out and follows up with post-exit attacks!
    for (let i = 0; i < 420; i += 1) {
      engine.damageImmunityTimer = 0
      engine.health = 100
      engine.stepFrame(1 / 60)
      if (!engine.hidingSpotManager.isPlayerHiding() && !engine.isPlayerInActiveHidingController()) {
        exitedYet = true
      }
    }

    assert.equal(exitedYet, true, `${spotType}: Revenant hit on COVER BLOWN spot must force player out`)
    assert.ok(
      hitsWhileConcealed + hitsAfterExit >= 2,
      `${spotType}: Expected Revenant to hit compromised spot AND resume attacks after exit (concealed=${hitsWhileConcealed}, afterExit=${hitsAfterExit})`
    )
    assert.ok(
      hitsAfterExit >= 1,
      `${spotType}: Revenant must NOT stand watching after exit; expected >= 1 post-exit follow-up attack, got ${hitsAfterExit}`
    )
    engine.dispose()
  }
})

runTest('06-LIFE-04', 'Voluntary exit in front of PATROL/IDLE/SEARCH Revenant immediately resumes CHASE and attacks without collider trapping', () => {
  const maze = createSpotArenaMaze(HIDING_SPOT_TYPES.STORAGE_SHELVES)
  let hitsAfterExit = 0
  const engine = createEngine(maze, {
    onPlayerDamage: () => {
      hitsAfterExit += 1
    },
  })
  const spot = engine.hidingSpotManager.getHidingSpot(`spot-006-${HIDING_SPOT_TYPES.STORAGE_SHELVES}`)
  const ax = spot.entryAnchor.x
  const az = spot.entryAnchor.z
  engine.setPlayerWorldPosition(ax, 0, az, { immediate: true })

  // Enter legitimately with no enemies
  engine.handlePrimaryAction()
  for (let i = 0; i < 180; i += 1) {
    engine.stepFrame(1 / 60)
    if (engine.hidingSpotManager.isPlayerHiding()) break
  }
  assert.equal(engine.hidingSpotManager.isPlayerHiding(), true)

  // Spawn a Revenant standing right nearby in PATROL facing slightly away (simulates decayed/watching state)
  const revenant = engine.spawnEnemy({ type: ENEMY_TYPES.REVENANT, spawnCell: { row: 2, col: 3 } })
  revenant.worldPos.x = ax + 0.35
  revenant.worldPos.z = az + 2.3
  revenant.yaw = Math.PI * 0.65
  revenant.state = ENEMY_STATES.PATROL
  revenant.awareness = 0

  // Player voluntarily exits
  const exitRes = engine.handleSecondaryAction()
  assert.equal(exitRes?.handled, true)

  for (let i = 0; i < 300; i += 1) {
    engine.damageImmunityTimer = 0
    engine.health = 100
    engine.stepFrame(1 / 60)
  }

  assert.ok(
    hitsAfterExit >= 1,
    `Expected Revenant to immediately reacquire & attack after voluntary exit, got ${hitsAfterExit} hits`
  )
  assert.ok(
    revenant.state === ENEMY_STATES.CHASE || revenant.state === ENEMY_STATES.ATTACK,
    `Expected active combat state after exit, got ${revenant.state}`
  )
  engine.dispose()
})

runTest('06-COM-05', 'Revenant cannot strike genuinely concealed player or punch through blocking crate prop, and routes around prop to strike', () => {
  // Part A: Genuinely concealed (non-compromised) player cannot be struck by Revenant
  const hideMaze = createSpotArenaMaze(HIDING_SPOT_TYPES.METAL_CUPBOARD)
  let concealedHits = 0
  const hideEngine = createEngine(hideMaze, {
    onPlayerDamage: () => {
      concealedHits += 1
    },
  })
  const spot = hideEngine.hidingSpotManager.getHidingSpot(`spot-006-${HIDING_SPOT_TYPES.METAL_CUPBOARD}`)
  hideEngine.setPlayerWorldPosition(spot.entryAnchor.x, 0, spot.entryAnchor.z, { immediate: true })
  hideEngine.handlePrimaryAction()
  for (let i = 0; i < 180; i += 1) {
    hideEngine.stepFrame(1 / 60)
    if (hideEngine.hidingSpotManager.isPlayerHiding()) break
  }
  assert.equal(hideEngine.hidingSpotManager.isPlayerHiding(), true)
  spot.compromised = false
  spot.spottedEntering = false

  const revenantA = hideEngine.spawnEnemy({ type: ENEMY_TYPES.REVENANT, spawnCell: { row: 2, col: 3 } })
  revenantA.worldPos.x = spot.entryAnchor.x
  revenantA.worldPos.z = spot.entryAnchor.z + 1.8
  revenantA.yaw = 0
  revenantA.state = ENEMY_STATES.CHASE
  revenantA.awareness = 1
  for (let i = 0; i < 120; i += 1) {
    hideEngine.stepFrame(1 / 60)
  }
  assert.equal(concealedHits, 0, `Revenant MUST NOT damage a genuinely concealed player, got ${concealedHits} hits`)
  hideEngine.dispose()

  // Part B: Solid crate prop directly between Revenant and player at 1.85m (< attackRange)
  const crateMaze = createOpenArenaMaze(7)
  const center = gridToWorld(3, 3, crateMaze)
  let crateHits = 0
  let hitWhileDirectlyBlocked = false
  const crateEngine = createEngine(crateMaze, {
    onPlayerDamage: () => {
      crateHits += 1
      if (Math.abs(revenantB.worldPos.x - center.x) < 0.35 && revenantB.worldPos.z > center.z + 0.35) {
        hitWhileDirectlyBlocked = true
      }
    },
  })
  assert.ok(
    registerDynamicCollider(crateEngine._propCollisionIndex, {
      id: 'blocking-crate-006',
      ownerId: 'blocking-crate-006',
      propId: 'blocking-crate-006',
      propType: 'crate',
      kind: 'obb',
      cx: center.x,
      cz: center.z,
      halfW: 0.48,
      halfD: 0.42,
      yaw: 0,
      enabled: true,
      traversable: false,
    }),
    'blocking crate collider must register'
  )
  crateEngine.setPlayerWorldPosition(center.x, 0, center.z - 0.85, { immediate: true })
  const revenantB = crateEngine.spawnEnemy({ type: ENEMY_TYPES.REVENANT, spawnCell: { row: 4, col: 3 } })
  revenantB.worldPos.x = center.x
  revenantB.worldPos.z = center.z + 1.08
  revenantB.yaw = 0
  revenantB.state = ENEMY_STATES.CHASE
  revenantB.awareness = 1

  let maxSideDetourX = 0
  for (let i = 0; i < 360; i += 1) {
    crateEngine.damageImmunityTimer = 0
    crateEngine.health = 100
    crateEngine.stepFrame(1 / 60)
    maxSideDetourX = Math.max(maxSideDetourX, Math.abs(revenantB.worldPos.x - center.x))
    if (crateHits >= 1) break
  }

  assert.equal(
    hitWhileDirectlyBlocked,
    false,
    'Revenant MUST NOT strike directly through a solid blocking crate prop'
  )
  assert.ok(
    maxSideDetourX >= 0.48,
    `Expected Revenant to steer around the blocking crate (maxSideDetourX=${maxSideDetourX.toFixed(2)}m)`
  )
  assert.ok(
    crateHits >= 1,
    `Expected Revenant to route around the blocking crate and deliver a clean unobstructed strike, got ${crateHits} hits`
  )
  crateEngine.dispose()
})

runTest('06-NAV-03', 'Diagonal open-room traversal, wall-occluded legitimate hiding, and rapid repeated hiding denial stay robust', () => {
  // Part A: Diagonal open-room traversal without axis-locked cell-center snapping
  const diagMaze = createOpenArenaMaze(7)
  let diagHits = 0
  const diagEngine = createEngine(diagMaze, {
    onPlayerDamage: () => {
      diagHits += 1
    },
  })
  const startCell = gridToWorld(4, 2, diagMaze)
  const targetCell = gridToWorld(2, 4, diagMaze)
  diagEngine.setPlayerWorldPosition(targetCell.x - 0.75, 0, targetCell.z + 0.75, { immediate: true })
  const revenantD = diagEngine.spawnEnemy({ type: ENEMY_TYPES.REVENANT, spawnCell: { row: 4, col: 2 } })
  revenantD.worldPos.x = startCell.x + 0.55
  revenantD.worldPos.z = startCell.z - 0.55
  revenantD.yaw = Math.atan2(
    -(targetCell.x - 0.75 - revenantD.worldPos.x),
    -(targetCell.z + 0.75 - revenantD.worldPos.z)
  )
  revenantD.state = ENEMY_STATES.CHASE
  revenantD.awareness = 1
  revenantD.loseSightTimer = revenantD.config.loseSightDuration

  let simultaneousDiagFrames = 0
  for (let i = 0; i < 540; i += 1) {
    const px = revenantD.worldPos.x
    const pz = revenantD.worldPos.z
    diagEngine.stepFrame(1 / 60)
    const dx = Math.abs(revenantD.worldPos.x - px)
    const dz = Math.abs(revenantD.worldPos.z - pz)
    if (dx > 0.008 && dz > 0.008) {
      simultaneousDiagFrames += 1
    }
    if (diagHits >= 1) break
  }
  assert.ok(
    simultaneousDiagFrames >= 45,
    `Expected smooth diagonal open-room traversal (simultaneousDiagFrames=${simultaneousDiagFrames})`
  )
  assert.ok(diagHits >= 1, `Expected Revenant to reach and strike diagonal target, got ${diagHits} hits`)
  diagEngine.dispose()

  // Part B: Wall-occluded Revenant allows legitimate hiding; rapid repeated clicks when visible stay denied & throttled
  const wallMaze = createOpenArenaMaze(7)
  const sw = gridToWorld(1, 3, wallMaze)
  wallMaze.hidingSpots = [
    {
      id: `spot-006-wall-${HIDING_SPOT_TYPES.STORAGE_SHELVES}`,
      type: HIDING_SPOT_TYPES.STORAGE_SHELVES,
      row: 1,
      col: 3,
      x: sw.x,
      z: sw.z,
      wallRow: 0,
      wallCol: 3,
      wallSide: 'north',
      yaw: 0,
    },
  ]
  // Solid wall divider across row 3 (cols 1..5) separating spot at row 1 from Revenant at row 5
  for (let c = 1; c <= 5; c += 1) {
    wallMaze.grid[3][c] = 1
  }
  const denials = []
  const wallEngine = createEngine(wallMaze, {
    onHidingDenied: (info) => denials.push(info),
  })
  const spot = wallEngine.hidingSpotManager.getHidingSpot(`spot-006-wall-${HIDING_SPOT_TYPES.STORAGE_SHELVES}`)
  wallEngine.setPlayerWorldPosition(spot.entryAnchor.x, 0, spot.entryAnchor.z, { immediate: true })
  const revenantW = wallEngine.spawnEnemy({ type: ENEMY_TYPES.REVENANT, spawnCell: { row: 5, col: 3 } })
  const behindWallPos = gridToWorld(5, 3, wallMaze)
  revenantW.worldPos.x = behindWallPos.x
  revenantW.worldPos.z = behindWallPos.z
  revenantW.yaw = 0
  revenantW.state = ENEMY_STATES.PATROL
  revenantW.awareness = 0
  wallEngine.stepFrame(1 / 60)

  const occludedRes = wallEngine.handlePrimaryAction()
  assert.notEqual(
    occludedRes?.action,
    'hide_denied',
    'Revenant behind a solid wall with awareness=0 MUST allow legitimate hiding'
  )
  wallEngine._abortAnyEnteringHidingController('test_reset')

  // Move Revenant to open LOS on player's side and spam 10 rapid interaction clicks
  revenantW.worldPos.x = spot.entryAnchor.x
  revenantW.worldPos.z = spot.entryAnchor.z + 2.4
  revenantW.yaw = 0
  revenantW.state = ENEMY_STATES.PATROL
  revenantW.awareness = 0
  wallEngine.stepFrame(1 / 60)

  for (let k = 0; k < 10; k += 1) {
    const spamRes = wallEngine.handlePrimaryAction()
    assert.equal(spamRes?.action, 'hide_denied', `Rapid click #${k + 1} MUST remain denied`)
    assert.equal(wallEngine.hidingSpotManager.isPlayerHiding(), false)
    assert.equal(wallEngine.isPlayerInActiveHidingController(), false)
  }
  assert.ok(denials.length >= 1 && denials.length < 10, `HUD denial notifications should be throttled during spam (got ${denials.length})`)
  wallEngine.dispose()
})

// =========================================================================
// CATEGORY 7: FULL REAL-MAZE INTEGRATION (LEVEL 11 GENERATED MAZE)
// =========================================================================

runTest('06-INT-L11', 'Real Level 11 generated maze: Revenant patrols off-center, navigates around generated props, and enforces hiding denial cleanly', () => {
  const maze = generateMaze({ level: 11, seed: 42 })
  const engine = createEngine(maze, { enemies: { autoSpawn: true } })
  const revenant = engine.enemyManager.getEnemies().find((e) => e.type === ENEMY_TYPES.REVENANT)
  assert.ok(revenant, 'Level 11 must auto-spawn a real Revenant (REVENANT)')
  assert.ok(Array.isArray(revenant.patrolRoute) && revenant.patrolRoute.length >= 2, 'Level 11 Revenant must have a generated patrolRoute')

  let offCenter = 0
  let total = 0
  let movedFrames = 0
  for (let i = 0; i < 420; i += 1) {
    const x0 = revenant.worldPos.x
    const z0 = revenant.worldPos.z
    engine.stepFrame(1 / 60)
    const stepDx = revenant.worldPos.x - x0
    const stepDz = revenant.worldPos.z - z0
    const stepLen = Math.hypot(stepDx, stepDz)
    if (stepLen > 0.005) {
      movedFrames += 1
    }
    const cell = revenant.getGridCell()
    if (cell && stepLen > 0.002) {
      const cc = gridToWorld(cell.row, cell.col, maze)
      // Measure perpendicular offset relative to the dominant corridor axis or travel vector
      const nOpen = maze.grid[cell.row - 1]?.[cell.col] === 0
      const sOpen = maze.grid[cell.row + 1]?.[cell.col] === 0
      const wOpen = maze.grid[cell.row]?.[cell.col - 1] === 0
      const eOpen = maze.grid[cell.row]?.[cell.col + 1] === 0
      let perpOffset
      if (wOpen && eOpen && !nOpen && !sOpen) {
        perpOffset = Math.abs(revenant.worldPos.z - cc.z)
      } else if (nOpen && sOpen && !wOpen && !eOpen) {
        perpOffset = Math.abs(revenant.worldPos.x - cc.x)
      } else {
        const nx = -stepDz / stepLen
        const nz = stepDx / stepLen
        perpOffset = Math.abs((revenant.worldPos.x - cc.x) * nx + (revenant.worldPos.z - cc.z) * nz)
      }
      if (perpOffset > 0.18) {
        offCenter += 1
      }
      total += 1
    }
  }

  assert.ok(movedFrames >= 120, `Expected sustained patrol motion in real L11 maze, got ${movedFrames} moving frames`)
  assert.ok(
    offCenter / Math.max(1, total) >= 0.45,
    `Expected substantial perpendicular off-center floor usage in real L11 maze, got ${offCenter}/${total}`
  )
  engine.dispose()
})

console.log('\n=================================================================')
console.log(`ALL MAZE-REVENANT-RUNTIME-FAILURE-006 TESTS PASSED (${passed}/${passed})`)
console.log('=================================================================\n')
