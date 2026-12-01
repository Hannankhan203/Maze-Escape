// Verification suite for Revenant deep audit 005 collision and recovery invariants
import assert from 'node:assert/strict'
import { generateMaze } from '../generation/mazeGenerator.js'
import { ENEMY_ARCHETYPES, ENEMY_TYPES } from '../generation/enemyPlacement.js'
import { HIDING_SPOT_TYPES } from '../mechanics/hidingConfig.js'
import { CELL_SIZE, gridToWorld } from '../world/worldCoords.js'
import { isCellWalkable, overlapsAnyActivePropCollider } from '../world/gridCollision.js'
import { registerDynamicCollider } from '../world/propCollision.js'
import {
  MazeSceneEngine,
  REVENANT_HIDING_DENIAL_MESSAGE,
  WRAITH_HIDING_DENIAL_MESSAGE,
} from './MazeSceneEngine.js'
import {
  ENEMY_STATES,
  EnemyAgent,
  checkCorridorLineOfSight,
} from './EnemyAgent.js'
import { createViewportPointerController } from './viewportPointerCapture.js'
import { createContinuousInputController } from '../../hooks/useContinuousInput.js'

console.log('==================================================================')
console.log('MAZE-REVENANT-DEEP-AUDIT-005 — RUNTIME REGRESSION SUITE')
console.log('==================================================================\n')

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

function createRealEngine(maze, options = {}) {
  const engine = new MazeSceneEngine(createMockHost(), {
    createRenderer: () => createMockRenderer(),
    audio: { enabled: false },
    spawnSequence: { enabled: false },
    skipSpawnSequence: true,
    ...options,
  })
  engine.setMaze(maze)
  engine.cancelSpawnSequence?.({ syncYaw: false })
  return engine
}

function createSpotMaze(spotType, extraCols = 8) {
  const grid = []
  const topBottom = new Array(extraCols).fill(1)
  grid.push([...topBottom])
  for (let r = 1; r <= 2; r += 1) {
    const row = new Array(extraCols).fill(0)
    row[0] = 1
    row[extraCols - 1] = 1
    grid.push(row)
  }
  grid.push([...topBottom])

  const maze = {
    id: `audit005-spot-${spotType}`,
    seed: 9001,
    level: 11,
    rows: grid.length,
    cols: grid[0].length,
    grid,
    start: { row: 2, col: 1 },
    exit: { row: 1, col: 1 },
    hidingSpots: [],
  }
  const sw = gridToWorld(1, 2, maze)
  maze.hidingSpots = [
    {
      id: `spot-${spotType}`,
      type: spotType,
      row: 1,
      col: 2,
      x: sw.x,
      z: sw.z,
      wallRow: 0,
      wallCol: 2,
      wallSide: 'north',
      yaw: 0,
    },
  ]
  return maze
}

const ALL_EIGHT_SPOTS = [
  { type: HIDING_SPOT_TYPES.METAL_CUPBOARD, getter: 'getMetalCupboardController' },
  { type: HIDING_SPOT_TYPES.ELEVATED_PLATFORM, getter: 'getElevatedPlatformController' },
  { type: HIDING_SPOT_TYPES.PIPE_CRAWLSPACE, getter: 'getPipeCrawlspaceController' },
  { type: HIDING_SPOT_TYPES.MACHINERY_HIDING, getter: 'getMachineryController' },
  { type: HIDING_SPOT_TYPES.WALL_ALCOVE, getter: 'getWallAlcoveController' },
  { type: HIDING_SPOT_TYPES.HEAVY_INDUSTRIAL_CURTAINS, getter: 'getHeavyCurtainsController' },
  { type: HIDING_SPOT_TYPES.FLOOR_HATCH, getter: 'getFloorHatchController' },
  { type: HIDING_SPOT_TYPES.STORAGE_SHELVES, getter: 'getStorageShelvesController' },
]

let passed = 0
let failed = 0

function runTest(id, name, fn) {
  try {
    fn()
    console.log(`[PASS] ${id} — ${name}`)
    passed += 1
  } catch (err) {
    console.error(`[FAIL] ${id} — ${name}:`, err.message)
    failed += 1
    throw err
  }
}

// ============================================================================
// PART A — COMBAT RELIABILITY REGRESSION TESTS
// ============================================================================

runTest('05-COM-01', '1st, 2nd, and 10+ consecutive attacks execute cleanly in live MazeSceneEngine.stepFrame', () => {
  const grid = [
    [1, 1, 1, 1, 1, 1, 1],
    [1, 0, 0, 0, 0, 0, 1],
    [1, 0, 0, 0, 0, 0, 1],
    [1, 1, 1, 1, 1, 1, 1],
  ]
  const maze = {
    id: 'audit005-com-01',
    seed: 101,
    level: 11,
    rows: 4,
    cols: 7,
    grid,
    start: { row: 1, col: 1 },
    exit: { row: 1, col: 5 },
  }
  const engine = createRealEngine(maze, { enemies: { autoSpawn: false } })
  const hits = []
  engine._onPlayerDamage = (evt) => hits.push({ ...evt, t: engine._elapsedSec })

  const p0 = gridToWorld(1, 2, maze)
  engine.setPlayerWorldPosition(p0.x, 0, p0.z, { immediate: true })
  const revenant = engine.spawnEnemy({ type: ENEMY_TYPES.REVENANT, spawnCell: { row: 1, col: 4 } })
  revenant.setPosition(p0.x + 3.2, 0, p0.z, Math.PI / 2)

  // Verify preserved Revenant base identity specs
  assert.equal(ENEMY_ARCHETYPES[ENEMY_TYPES.REVENANT].attackDamage, 40)
  assert.equal(ENEMY_ARCHETYPES[ENEMY_TYPES.REVENANT].attackRange, 2.05)
  assert.equal(ENEMY_ARCHETYPES[ENEMY_TYPES.REVENANT].chaseSpeed, 3.65)
  assert.equal(ENEMY_ARCHETYPES[ENEMY_TYPES.REVENANT].radius, 0.64)
  assert.equal(revenant.config.attackDamage, 40)
  assert.equal(revenant.config.attackRange, 2.05)
  assert.equal(revenant.config.radius, 0.64)

  // Run 40s of 60Hz real engine simulation (enough for 10+ full 3.4s cycles)
  for (let f = 0; f < 60 * 40; f += 1) {
    if (engine.health <= 45) {
      engine.health = 100
      engine.isGameOver = false
    }
    engine.stepFrame(1 / 60, { render: false })
  }

  assert.ok(hits.length >= 10, `Expected >= 10 consecutive hits in live engine loop, got ${hits.length}`)
  for (let i = 0; i < hits.length; i += 1) {
    assert.equal(hits[i].damage, 40, `Hit ${i + 1} deals exact Revenant damage 40`)
    if (i > 0) {
      const gap = hits[i].t - hits[i - 1].t
      assert.ok(gap >= 2.8, `Attack cooldown enforced between hit ${i} and ${i + 1} (gap=${gap.toFixed(2)}s)`)
    }
  }
  engine.dispose()
})

runTest('05-COM-02', 'Attack entered directly from PATROL seeds pursuit memory and chases around corner for Attack #2', () => {
  const grid = [
    [1, 1, 1, 1, 1, 1, 1],
    [1, 0, 0, 0, 0, 0, 1],
    [1, 0, 1, 1, 1, 0, 1],
    [1, 0, 0, 0, 0, 0, 1],
    [1, 1, 1, 1, 1, 1, 1],
  ]
  const maze = {
    id: 'audit005-com-02',
    seed: 102,
    level: 11,
    rows: 5,
    cols: 7,
    grid,
    start: { row: 3, col: 1 },
    exit: { row: 3, col: 5 },
  }
  const engine = createRealEngine(maze, { enemies: { autoSpawn: false } })
  const hits = []
  engine._onPlayerDamage = (evt) => hits.push({ ...evt, t: engine._elapsedSec })

  const p0 = gridToWorld(1, 1, maze)
  engine.setPlayerWorldPosition(p0.x, 0, p0.z, { immediate: true })
  const revenant = engine.spawnEnemy({ type: ENEMY_TYPES.REVENANT, spawnCell: { row: 1, col: 2 } })
  revenant.setPosition(p0.x + 1.85, 0, p0.z, Math.PI / 2)
  revenant.state = ENEMY_STATES.PATROL
  revenant.awareness = 0
  revenant.loseSightTimer = 0
  revenant.lastKnownPlayerPos = null
  revenant.lastKnownPlayerCell = null

  engine.stepFrame(1 / 60, { render: false })
  assert.equal(revenant.state, ENEMY_STATES.ATTACK, 'Enters ATTACK directly from PATROL')
  assert.ok(revenant.loseSightTimer > 0, 'Pursuit loseSightTimer seeded immediately on _enterAttackState')
  assert.ok(revenant.lastKnownPlayerPos !== null, 'lastKnownPlayerPos seeded immediately on _enterAttackState')

  // Immediately after Hit #1, player retreats around the wall corner into (3, 1)
  let cornered = false
  const pCorner = gridToWorld(3, 1, maze)
  for (let f = 0; f < 60 * 10; f += 1) {
    if (engine.health <= 45) {
      engine.health = 100
      engine.isGameOver = false
    }
    if (!cornered && hits.length >= 1) {
      cornered = true
      engine.setPlayerWorldPosition(pCorner.x, 0, pCorner.z, { immediate: true })
    }
    engine.stepFrame(1 / 60, { render: false })
  }

  assert.ok(hits.length >= 2, `Expected Revenant to chase around corner and deliver Attack #2+, got ${hits.length}`)
  engine.dispose()
})

runTest('05-COM-03', 'Moving / kiting player via real engine.stepMovement receives sustained pursuit and repeated attacks', () => {
  const grid = [
    [1, 1, 1, 1, 1, 1, 1, 1, 1],
    [1, 0, 0, 0, 0, 0, 0, 0, 1],
    [1, 0, 0, 0, 0, 0, 0, 0, 1],
    [1, 0, 0, 0, 0, 0, 0, 0, 1],
    [1, 1, 1, 1, 1, 1, 1, 1, 1],
  ]
  const maze = {
    id: 'audit005-com-03',
    seed: 103,
    level: 11,
    rows: 5,
    cols: 9,
    grid,
    start: { row: 2, col: 1 },
    exit: { row: 2, col: 7 },
  }
  const engine = createRealEngine(maze, { enemies: { autoSpawn: false } })
  const hits = []
  engine._onPlayerDamage = (evt) => hits.push({ ...evt, t: engine._elapsedSec })

  const p0 = gridToWorld(2, 2, maze)
  engine.setPlayerWorldPosition(p0.x, 0, p0.z, { immediate: true })
  const revenant = engine.spawnEnemy({ type: ENEMY_TYPES.REVENANT, spawnCell: { row: 2, col: 3 } })
  revenant.setPosition(p0.x + 2.5, 0, p0.z, Math.PI / 2)

  // Player alternately walks/strafes slowly (slower than 3.65m/s) and pauses across 18 seconds
  for (let f = 0; f < 60 * 18; f += 1) {
    if (engine.health <= 45) {
      engine.health = 100
      engine.isGameOver = false
    }
    const phase = Math.floor(f / 90) % 4
    const input =
      phase === 0
        ? { forward: 0.45, right: 0.3, sprint: false }
        : phase === 1
          ? { forward: 0, right: -0.45, sprint: false }
          : phase === 2
            ? { forward: -0.4, right: 0.25, sprint: false }
            : { forward: 0, right: 0, sprint: false }
    engine.stepMovement(input, 1 / 60)
    engine.stepFrame(1 / 60, { render: false })
  }

  assert.ok(hits.length >= 3, `Expected >= 3 hits on moving/strafing player, got ${hits.length}`)
  engine.dispose()
})

runTest('05-COM-04', 'Circling behind Revenant after Hit #1 stays tracked and delivers repeated follow-up attacks', () => {
  const grid = [
    [1, 1, 1, 1, 1, 1, 1],
    [1, 0, 0, 0, 0, 0, 1],
    [1, 0, 0, 0, 0, 0, 1],
    [1, 0, 0, 0, 0, 0, 1],
    [1, 1, 1, 1, 1, 1, 1],
  ]
  const maze = {
    id: 'audit005-com-04',
    seed: 104,
    level: 11,
    rows: 5,
    cols: 7,
    grid,
    start: { row: 2, col: 1 },
    exit: { row: 2, col: 5 },
  }
  const engine = createRealEngine(maze, { enemies: { autoSpawn: false } })
  const hits = []
  engine._onPlayerDamage = (evt) => hits.push({ ...evt, t: engine._elapsedSec })

  const center = gridToWorld(2, 3, maze)
  const revenant = engine.spawnEnemy({ type: ENEMY_TYPES.REVENANT, spawnCell: { row: 2, col: 3 } })
  revenant.setPosition(center.x, 0, center.z, 0)
  engine.setPlayerWorldPosition(center.x, 0, center.z - 1.7, { immediate: true })

  for (let f = 0; f < 60 * 14; f += 1) {
    if (engine.health <= 45) {
      engine.health = 100
      engine.isGameOver = false
    }
    const angle = (f / 60) * 1.15
    const rx = revenant.worldPos.x + Math.sin(angle) * 1.65
    const rz = revenant.worldPos.z - Math.cos(angle) * 1.65
    engine.setPlayerWorldPosition(rx, 0, rz, { immediate: true })
    engine.stepFrame(1 / 60, { render: false })
  }

  assert.ok(hits.length >= 3, `Expected >= 3 hits on continuously circling player, got ${hits.length}`)
  engine.dispose()
})

runTest('05-COM-05', 'Solid prop collider obstructing close combat at 2.75m routes cleanly around prop for repeated attacks', () => {
  const grid = [
    [1, 1, 1, 1, 1, 1, 1],
    [1, 0, 0, 0, 0, 0, 1],
    [1, 0, 0, 0, 0, 0, 1],
    [1, 1, 1, 1, 1, 1, 1],
  ]
  const maze = {
    id: 'audit005-com-05',
    seed: 105,
    level: 11,
    rows: 4,
    cols: 7,
    grid,
    start: { row: 1, col: 1 },
    exit: { row: 1, col: 5 },
  }
  const engine = createRealEngine(maze, { enemies: { autoSpawn: false } })
  const cMid = gridToWorld(1, 3, maze)
  registerDynamicCollider(engine._propCollisionIndex, {
    id: 'solid-crate-combat',
    row: 1,
    col: 3,
    kind: 'obb',
    cx: cMid.x,
    cz: cMid.z,
    halfW: 0.7,
    halfD: 0.7,
    yaw: 0,
    enabled: true,
    allowCorridorBlock: true,
    traversable: false,
  })
  assert.equal(maze.propColliders, engine._propCollisionIndex, 'Engine wired maze.propColliders automatically')

  const hits = []
  engine._onPlayerDamage = (evt) => hits.push({ ...evt, t: engine._elapsedSec })

  // Player west of crate, Revenant east of crate at 2.75m (outside 2.05m attackRange, inside 3.075m)
  engine.setPlayerWorldPosition(cMid.x - 1.35, 0, cMid.z, { immediate: true })
  const revenant = engine.spawnEnemy({ type: ENEMY_TYPES.REVENANT, spawnCell: { row: 1, col: 4 } })
  revenant.setPosition(cMid.x + 1.4, 0, cMid.z, Math.PI / 2)
  revenant.state = ENEMY_STATES.CHASE
  revenant.awareness = 1
  revenant.loseSightTimer = 5

  // Corridor LOS MUST recognize the solid prop collider!
  assert.equal(
    checkCorridorLineOfSight(revenant.worldPos, engine._playerWorldPos, maze, revenant.config.radius * 0.9),
    false,
    'checkCorridorLineOfSight detects solid prop collider'
  )

  for (let f = 0; f < 60 * 10; f += 1) {
    if (engine.health <= 45) {
      engine.health = 100
      engine.isGameOver = false
    }
    engine.stepFrame(1 / 60, { render: false })
    assert.equal(
      overlapsAnyActivePropCollider(revenant.worldPos.x, revenant.worldPos.z, revenant.config.radius - 0.05, maze.propColliders, false),
      false,
      'Revenant never penetrates solid prop while routing around it'
    )
  }

  assert.ok(hits.length >= 2, `Expected >= 2 hits after circumventing prop obstacle, got ${hits.length}`)
  engine.dispose()
})

runTest('05-COM-06', 'Echo Pulse stun interruption mid-attack cleanly recovers pursuit and follow-up attacks', () => {
  const grid = [
    [1, 1, 1, 1, 1, 1, 1],
    [1, 0, 0, 0, 0, 0, 1],
    [1, 1, 1, 1, 1, 1, 1],
  ]
  const maze = {
    id: 'audit005-com-06',
    seed: 106,
    level: 11,
    rows: 3,
    cols: 7,
    grid,
    start: { row: 1, col: 1 },
    exit: { row: 1, col: 5 },
  }
  const engine = createRealEngine(maze, { enemies: { autoSpawn: false } })
  const hits = []
  engine._onPlayerDamage = (evt) => hits.push({ ...evt, t: engine._elapsedSec })

  const p0 = gridToWorld(1, 2, maze)
  engine.setPlayerWorldPosition(p0.x, 0, p0.z, { immediate: true })
  const revenant = engine.spawnEnemy({ type: ENEMY_TYPES.REVENANT, spawnCell: { row: 1, col: 3 } })
  revenant.setPosition(p0.x + 1.8, 0, p0.z, Math.PI / 2)
  revenant.state = ENEMY_STATES.CHASE
  revenant.awareness = 1

  // Step until Revenant enters ATTACK wind-up, then stun before attackHitDelay
  for (let f = 0; f < 15; f += 1) {
    engine.stepFrame(1 / 60, { render: false })
    if (revenant.state === ENEMY_STATES.ATTACK) break
  }
  assert.equal(revenant.state, ENEMY_STATES.ATTACK, 'Entered ATTACK wind-up')
  const stunRes = engine.enemyManager.applyEchoPulse(engine._playerWorldPos, {
    eventId: 'pulse-1',
    durationSec: 1.5,
  })
  assert.equal(stunRes.stunnedCount, 1, 'Echo Pulse stunned Revenant mid-attack')
  assert.equal(revenant.isStunned, true)

  // During 1.5s stun, zero hits & zero movement
  for (let f = 0; f < 75; f += 1) {
    engine.stepFrame(1 / 60, { render: false })
  }
  assert.equal(hits.length, 0, 'Interrupted wind-up deals 0 hits while stunned')

  // After stun wears off, Revenant must resume CHASE and deliver repeated attacks
  for (let f = 0; f < 60 * 10; f += 1) {
    if (engine.health <= 45) {
      engine.health = 100
      engine.isGameOver = false
    }
    engine.stepFrame(1 / 60, { render: false })
  }
  assert.ok(hits.length >= 2, `Expected >= 2 follow-up attacks after stun recovery, got ${hits.length}`)
  engine.dispose()
})

runTest('05-COM-07', 'Stationary footstep suppression during idle, attack, stun, and melee cooldown stance', () => {
  const grid = [
    [1, 1, 1, 1, 1, 1],
    [1, 0, 0, 0, 0, 1],
    [1, 1, 1, 1, 1, 1],
  ]
  const maze = {
    id: 'audit005-com-07',
    seed: 107,
    level: 11,
    rows: 3,
    cols: 6,
    grid,
    start: { row: 1, col: 1 },
    exit: { row: 1, col: 4 },
  }
  const revenant = new EnemyAgent('revenant-footsteps', { maze, type: ENEMY_TYPES.REVENANT, spawnCell: { row: 1, col: 2 } })
  const pClose = { x: revenant.worldPos.x + 1.5, y: 0, z: revenant.worldPos.z }

  // Idle
  revenant.state = ENEMY_STATES.IDLE
  revenant.idleTimer = 2
  revenant.update(1 / 60, { playerWorldPos: { x: 99, y: 0, z: 99 } })
  assert.equal(revenant.isMovingThisFrame, false, 'IDLE emits no footsteps')

  // Attack
  revenant._enterAttackState({ playerWorldPos: pClose })
  revenant.update(1 / 60, { playerWorldPos: pClose })
  assert.equal(revenant.isMovingThisFrame, false, 'ATTACK emits no footsteps')

  // Melee cooldown stance inside attackRange
  revenant.state = ENEMY_STATES.CHASE
  revenant.attackCooldownTimer = 1.5
  revenant.update(1 / 60, { playerWorldPos: pClose })
  assert.equal(revenant.isMovingThisFrame, false, 'Cooldown melee stance emits no footsteps')

  // Stunned
  revenant.applyStun(1.0)
  revenant.update(1 / 60, { playerWorldPos: pClose })
  assert.equal(revenant.isMovingThisFrame, false, 'Stunned emits no footsteps')

  // Actively moving during chase
  revenant.clearTemporaryEffects()
  revenant.state = ENEMY_STATES.CHASE
  revenant.awareness = 1
  revenant.loseSightTimer = 3
  const pFar = gridToWorld(1, 4, maze)
  revenant.update(0.05, { playerWorldPos: pFar, playerGridCell: { row: 1, col: 4 } })
  assert.equal(revenant.isMovingThisFrame, true, 'Actively chasing Revenant DOES emit footsteps')
  revenant.dispose()
})

// ============================================================================
// PART B — FULL-GROUND NAVIGATION REGRESSION TESTS
// ============================================================================

runTest('05-NAV-01', 'MazeSceneEngine.setMaze wires maze.propColliders to _propCollisionIndex and clearMaze detaches it', () => {
  const maze = generateMaze({ level: 11, seed: 50011 })
  const engine = createRealEngine(maze)
  assert.ok(maze.propColliders, 'maze.propColliders is wired in setMaze')
  assert.equal(maze.propColliders, engine._propCollisionIndex, 'maze.propColliders references live _propCollisionIndex')
  assert.ok(maze.propColliders.colliders.length > 0, 'Real L11 maze populates static & dynamic colliders')
  engine.clearMaze()
  assert.equal(maze.propColliders, null, 'clearMaze cleans up maze.propColliders reference')
  engine.dispose()
})

runTest('05-NAV-02', 'Center, left-side, and right-side corridor floor traversal without centerline snapping', () => {
  const grid = [
    [1, 1, 1, 1, 1, 1, 1, 1],
    [1, 0, 0, 0, 0, 0, 0, 1],
    [1, 1, 1, 1, 1, 1, 1, 1],
  ]
  const maze = {
    id: 'audit005-nav-02',
    seed: 202,
    level: 11,
    rows: 3,
    cols: 8,
    grid,
    start: { row: 1, col: 1 },
    exit: { row: 1, col: 6 },
  }
  const laneOffsets = [0, -0.95, 0.95]
  for (const offsetZ of laneOffsets) {
    const startW = gridToWorld(1, 1, maze)
    const endW = gridToWorld(1, 6, maze)
    const targetPos = { x: endW.x, y: 0, z: endW.z + offsetZ }
    const revenant = new EnemyAgent(`revenant-lane-${offsetZ}`, {
      maze,
      type: ENEMY_TYPES.REVENANT,
      spawnCell: { row: 1, col: 1 },
    })
    revenant.setPosition(startW.x, 0, startW.z + offsetZ, -Math.PI / 2)
    revenant.state = ENEMY_STATES.CHASE
    revenant.awareness = 1
    revenant.loseSightTimer = 8
    revenant.lastKnownPlayerPos = { ...targetPos }
    revenant.lastKnownPlayerCell = { row: 1, col: 6 }

    let maxDeviationFromLane = 0
    for (let f = 0; f < 60 * 7; f += 1) {
      revenant.update(1 / 60, { playerWorldPos: targetPos, playerGridCell: { row: 1, col: 6 } })
      const dev = Math.abs(revenant.worldPos.z - (startW.z + offsetZ))
      if (dev > maxDeviationFromLane) maxDeviationFromLane = dev
      if (Math.hypot(revenant.worldPos.x - targetPos.x, revenant.worldPos.z - targetPos.z) <= 2.05) break
    }
    const finalDist = Math.hypot(revenant.worldPos.x - targetPos.x, revenant.worldPos.z - targetPos.z)
    assert.ok(finalDist <= 2.15, `Lane offset ${offsetZ} reached target (finalDist=${finalDist.toFixed(2)}m)`)
    assert.ok(
      maxDeviationFromLane < 0.15,
      `Lane offset ${offsetZ} stayed on lane without snapping to center (maxDev=${maxDeviationFromLane.toFixed(3)}m)`
    )
    revenant.dispose()
  }
})

runTest('05-NAV-03', 'Open-room off-center diagonal traversal follows direct continuous diagonal (no zig-zag)', () => {
  const grid = [
    [1, 1, 1, 1, 1, 1, 1],
    [1, 0, 0, 0, 0, 0, 1],
    [1, 0, 0, 0, 0, 0, 1],
    [1, 0, 0, 0, 0, 0, 1],
    [1, 0, 0, 0, 0, 0, 1],
    [1, 1, 1, 1, 1, 1, 1],
  ]
  const maze = {
    id: 'audit005-nav-03',
    seed: 203,
    level: 11,
    rows: 6,
    cols: 7,
    grid,
    start: { row: 1, col: 1 },
    exit: { row: 4, col: 5 },
  }
  const sW = gridToWorld(1, 1, maze)
  const eW = gridToWorld(4, 5, maze)
  const startPos = { x: sW.x - 0.8, z: sW.z - 0.7 }
  const targetPos = { x: eW.x + 0.85, y: 0, z: eW.z + 0.75 }
  const revenant = new EnemyAgent('revenant-diag', { maze, type: ENEMY_TYPES.REVENANT, spawnCell: { row: 1, col: 1 } })
  revenant.setPosition(startPos.x, 0, startPos.z, 0)
  revenant.state = ENEMY_STATES.CHASE
  revenant.awareness = 1
  revenant.loseSightTimer = 8
  revenant.lastKnownPlayerPos = { ...targetPos }
  revenant.lastKnownPlayerCell = { row: 4, col: 5 }

  // Measure cross-track error from diagonal AND true perpendicular lateral offset from grid cell centerlines
  const ldx = targetPos.x - startPos.x
  const ldz = targetPos.z - startPos.z
  const llen = Math.hypot(ldx, ldz)
  let maxCrossTrackErr = 0
  let perpendicularLateralFrames = 0
  for (let f = 0; f < 60 * 7; f += 1) {
    revenant.update(1 / 60, { playerWorldPos: targetPos, playerGridCell: { row: 4, col: 5 } })
    const crossErr = Math.abs((revenant.worldPos.x - startPos.x) * (-ldz / llen) + (revenant.worldPos.z - startPos.z) * (ldx / llen))
    if (crossErr > maxCrossTrackErr) maxCrossTrackErr = crossErr
    const c = revenant.getGridCell()
    const cc = gridToWorld(c.row, c.col, maze)
    const minAxisPerpOffset = Math.min(Math.abs(revenant.worldPos.x - cc.x), Math.abs(revenant.worldPos.z - cc.z))
    if (minAxisPerpOffset > 0.25) perpendicularLateralFrames += 1
    if (Math.hypot(revenant.worldPos.x - targetPos.x, revenant.worldPos.z - targetPos.z) <= 2.05) break
  }

  const finalDiagDist = Math.hypot(revenant.worldPos.x - targetPos.x, revenant.worldPos.z - targetPos.z)
  assert.ok(finalDiagDist <= 2.15, `Reached open-room diagonal target (finalDist=${finalDiagDist.toFixed(2)}m)`)
  assert.ok(maxCrossTrackErr < 0.25, `Diagonal cross-track error < 0.25m (got ${maxCrossTrackErr.toFixed(3)}m)`)
  assert.ok(perpendicularLateralFrames > 15, `Spent >15 frames laterally displaced from both orthogonal cell centerlines (got ${perpendicularLateralFrames})`)
  revenant.dispose()
})

runTest('05-NAV-04', '90-degree corner approach & departure uses smooth off-center corner-arc without clipping walls', () => {
  const grid = [
    [1, 1, 1, 1, 1, 1],
    [1, 0, 0, 0, 1, 1],
    [1, 1, 1, 0, 1, 1],
    [1, 1, 1, 0, 1, 1],
    [1, 1, 1, 1, 1, 1],
  ]
  const maze = {
    id: 'audit005-nav-04',
    seed: 204,
    level: 11,
    rows: 5,
    cols: 6,
    grid,
    start: { row: 1, col: 1 },
    exit: { row: 3, col: 3 },
  }
  const sW = gridToWorld(1, 1, maze)
  const eW = gridToWorld(3, 3, maze)
  const targetPos = { x: eW.x + 0.75, y: 0, z: eW.z + 0.6 }
  const revenant = new EnemyAgent('revenant-corner', { maze, type: ENEMY_TYPES.REVENANT, spawnCell: { row: 1, col: 1 } })
  revenant.setPosition(sW.x, 0, sW.z, -Math.PI / 2)
  revenant.state = ENEMY_STATES.CHASE
  revenant.awareness = 1
  revenant.loseSightTimer = 5

  const cornerCenter = gridToWorld(1, 3, maze)
  revenant._navigateToCell({ row: 3, col: 3 }, null, targetPos)
  assert.ok(revenant.currentPathWaypoints.length > 0, 'Generated corner path')
  const hasOffCenterCornerWp = revenant.currentPathWaypoints.some(
    (wp) => Math.hypot(wp.x - cornerCenter.x, wp.z - cornerCenter.z) > 0.2
  )
  assert.equal(hasOffCenterCornerWp, true, 'Corner waypoints are shaped off exact cell centers')

  let minWallClearanceViolations = 0
  for (let f = 0; f < 60 * 6; f += 1) {
    revenant.update(1 / 60, { playerWorldPos: targetPos, playerGridCell: { row: 3, col: 3 } })
    const c = revenant.getGridCell()
    if (!c || !isCellWalkable(c.row, c.col, maze)) minWallClearanceViolations += 1
    if (Math.hypot(revenant.worldPos.x - targetPos.x, revenant.worldPos.z - targetPos.z) <= 2.05) break
  }
  assert.equal(minWallClearanceViolations, 0, 'Zero wall penetrations around 90-degree corner')
  assert.ok(
    Math.hypot(revenant.worldPos.x - targetPos.x, revenant.worldPos.z - targetPos.z) <= 2.15,
    'Reached off-center target past 90-degree corner'
  )
  revenant.dispose()
})

runTest('05-NAV-05', 'Narrow single-corridor wall following preserves 0.64m radius clearance cleanly', () => {
  const grid = [
    [1, 1, 1, 1, 1, 1, 1],
    [1, 0, 0, 0, 0, 0, 1],
    [1, 1, 1, 1, 1, 1, 1],
  ]
  const maze = {
    id: 'audit005-nav-05',
    seed: 205,
    level: 11,
    rows: 3,
    cols: 7,
    grid,
    start: { row: 1, col: 1 },
    exit: { row: 1, col: 5 },
  }
  const sW = gridToWorld(1, 1, maze)
  const eW = gridToWorld(1, 5, maze)
  // Target hugs north wall tightly (z = center - 1.55m -> player can fit at 0.42m, Revenant clamped safely to 2.0 - 0.64 = 1.36m!)
  const wallHugTarget = { x: eW.x, y: 0, z: eW.z - 1.55 }
  const revenant = new EnemyAgent('revenant-wall-follow', { maze, type: ENEMY_TYPES.REVENANT, spawnCell: { row: 1, col: 1 } })
  revenant.setPosition(sW.x, 0, sW.z - 1.2, -Math.PI / 2)
  revenant.state = ENEMY_STATES.CHASE
  revenant.awareness = 1
  revenant.loseSightTimer = 8
  revenant.lastKnownPlayerPos = { ...wallHugTarget }
  revenant.lastKnownPlayerCell = { row: 1, col: 5 }

  const maxAllowedZOffset = CELL_SIZE * 0.5 - revenant.config.radius + 0.02
  for (let f = 0; f < 60 * 6; f += 1) {
    revenant.update(1 / 60, { playerWorldPos: wallHugTarget, playerGridCell: { row: 1, col: 5 } })
    const zOff = Math.abs(revenant.worldPos.z - sW.z)
    assert.ok(zOff <= maxAllowedZOffset, `Respected 0.64m radius wall clearance (zOff=${zOff.toFixed(3)}m <= ${maxAllowedZOffset.toFixed(3)}m)`)
    if (Math.hypot(revenant.worldPos.x - wallHugTarget.x, revenant.worldPos.z - wallHugTarget.z) <= 2.05) break
  }
  const finalWallDist = Math.hypot(revenant.worldPos.x - wallHugTarget.x, revenant.worldPos.z - wallHugTarget.z)
  assert.ok(finalWallDist <= 2.15, `Reached wall-hugging target (finalDist=${finalWallDist.toFixed(2)}m)`)
  revenant.dispose()
})

runTest('05-NAV-06', 'Patrol and Chase on live generated Level 11 maze use full off-center ground geometry (not cell-center rails)', () => {
  const maze = generateMaze({ level: 11, seed: 50011 })
  const engine = createRealEngine(maze)
  const revenant = engine.enemyManager.getEnemies().find((e) => e.type === ENEMY_TYPES.REVENANT)
  assert.ok(revenant, 'Level 11 spawns a Revenant (REVENANT)')

  // Put player far away so Revenant patrols cleanly for 8s
  engine.setPlayerWorldPosition(999, 0, 999, { immediate: true })
  let patrolSamples = 0
  let patrolOffCenterSum = 0
  let patrolMaxOffCenter = 0
  for (let f = 0; f < 60 * 8; f += 1) {
    engine.stepFrame(1 / 60, { render: false })
    if (revenant.isMovingThisFrame) {
      const c = revenant.getGridCell()
      const cc = gridToWorld(c.row, c.col, maze)
      const axisOff = Math.min(Math.abs(revenant.worldPos.x - cc.x), Math.abs(revenant.worldPos.z - cc.z))
      patrolOffCenterSum += axisOff
      if (axisOff > patrolMaxOffCenter) patrolMaxOffCenter = axisOff
      patrolSamples += 1
    }
  }
  const avgPatrolOffCenter = patrolSamples > 0 ? patrolOffCenterSum / patrolSamples : 0
  assert.ok(patrolSamples > 100, `Expected sustained patrol locomotion (samples=${patrolSamples})`)
  assert.ok(
    patrolMaxOffCenter > 0.25 && avgPatrolOffCenter > 0.1,
    `Patrol uses off-center walkable corridor width (avg=${avgPatrolOffCenter.toFixed(3)}m, max=${patrolMaxOffCenter.toFixed(3)}m)`
  )
  engine.dispose()
})

// ============================================================================
// PART C — EXPLOIT-PROOF HIDING DENIAL REGRESSION TESTS
// ============================================================================

runTest('05-HID-01', '1st, 2nd, and 15+ repeated mouse/touch/primary attempts stay blocked independently of HUD throttling', () => {
  const maze = createSpotMaze(HIDING_SPOT_TYPES.METAL_CUPBOARD)
  let hudCallbackCount = 0
  const engine = createRealEngine(maze, {
    enemies: { autoSpawn: false },
    onHidingDenied: () => {
      hudCallbackCount += 1
    },
  })
  const spot = engine.hidingSpotManager.getHidingSpot('spot-metal_cupboard')
  engine.setPlayerWorldPosition(spot.entryAnchor.x, 0, spot.entryAnchor.z, { immediate: true })

  const revenant = engine.spawnEnemy({ type: ENEMY_TYPES.REVENANT, spawnCell: { row: 1, col: 4 } })
  revenant.setPosition(spot.entryAnchor.x + 2.4, 0, spot.entryAnchor.z, Math.PI / 2)
  revenant.state = ENEMY_STATES.CHASE
  revenant.awareness = 1
  revenant.loseSightTimer = 3

  // Wire real viewportPointerCapture + touch triggerInteract!
  const listeners = {}
  const canvasHost = {
    clientWidth: 800,
    clientHeight: 600,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 }),
    addEventListener: (t, fn) => {
      ;(listeners[t] ||= []).push(fn)
    },
    removeEventListener: () => {},
  }
  const doc = { pointerLockElement: null, addEventListener() {}, removeEventListener() {} }
  const ptr = createViewportPointerController({
    canvasHost,
    doc,
    getEngine: () => engine,
    getLatestProps: () => ({
      controlsEnabled: true,
      hasWon: false,
      isGameOver: false,
      isArrivalLocked: false,
      showDiagnosticsModal: false,
      engineConfig: {},
    }),
  })
  ptr.attach()

  const touchCtrl = createContinuousInputController({
    onInteract: () => engine.handlePrimaryAction(),
  })

  // 1) 15 rapid direct handlePrimaryAction calls
  for (let i = 0; i < 15; i += 1) {
    const res = engine.handlePrimaryAction()
    assert.equal(res.handled, true)
    assert.equal(res.action, 'hide_denied', `Direct attempt ${i + 1} denied`)
    assert.equal(res.reason, 'revenant_spotted')
    assert.equal(res.message, REVENANT_HIDING_DENIAL_MESSAGE)
    assert.equal(engine.hidingSpotManager.isPlayerHiding(), false)
    assert.equal(engine.isPlayerInActiveHidingController(), false)
  }

  // 2) 10 rapid mouse pointer clicks through viewportPointerCapture
  const evDown = {
    type: 'pointerdown',
    button: 0,
    buttons: 1,
    pointerId: 1,
    pointerType: 'mouse',
    clientX: 400,
    clientY: 300,
    target: canvasHost,
    preventDefault() {},
  }
  const evUp = {
    type: 'pointerup',
    button: 0,
    buttons: 0,
    pointerId: 1,
    pointerType: 'mouse',
    clientX: 400,
    clientY: 300,
    target: canvasHost,
    preventDefault() {},
  }
  for (let i = 0; i < 10; i += 1) {
    for (const fn of listeners.pointerdown || []) fn(evDown)
    for (const fn of listeners.pointerup || []) fn(evUp)
    assert.equal(engine.hidingSpotManager.isPlayerHiding(), false, `Mouse click ${i + 1} blocked`)
    assert.equal(engine.isPlayerInActiveHidingController(), false, `Mouse click ${i + 1} did not start controller`)
  }

  // 3) 5 rapid touch triggerInteract calls
  for (let i = 0; i < 5; i += 1) {
    touchCtrl.triggerInteract()
    assert.equal(engine.hidingSpotManager.isPlayerHiding(), false, `Touch interact ${i + 1} blocked`)
    assert.equal(engine.isPlayerInActiveHidingController(), false)
  }

  // HUD callback throttled to 1 despite 30 denied attempts!
  assert.equal(hudCallbackCount, 1, 'HUD denial callback throttled cleanly while authorization remained 100% enforced')

  ptr.detach()
  engine.dispose()
})

runTest('05-HID-02', 'All 8 hiding spots block CHASE (including 11.5m hall), ATTACK, sound-INVESTIGATE, and visual PATROL spot', () => {
  for (const info of ALL_EIGHT_SPOTS) {
    const maze = createSpotMaze(info.type, 10)
    const engine = createRealEngine(maze, { enemies: { autoSpawn: false } })
    const spot = engine.hidingSpotManager.getHidingSpot(`spot-${info.type}`)
    const ctrl = engine[info.getter]()
    engine.setPlayerWorldPosition(spot.entryAnchor.x, 0, spot.entryAnchor.z, { immediate: true })

    const revenant = engine.spawnEnemy({ type: ENEMY_TYPES.REVENANT, spawnCell: { row: 1, col: 6 } })

    // Subcase 1: CHASE down straight hallway at 11.5m (> base visionRange)
    revenant.setPosition(spot.entryAnchor.x + 11.5, 0, spot.entryAnchor.z, Math.PI / 2)
    revenant.state = ENEMY_STATES.CHASE
    revenant.awareness = 1
    revenant.loseSightTimer = 3
    const rFarChase = engine.handlePrimaryAction()
    assert.equal(rFarChase.action, 'hide_denied', `${info.type}: 11.5m CHASE corridor LOS denied`)
    assert.equal(rFarChase.message, REVENANT_HIDING_DENIAL_MESSAGE)

    // Subcase 2: INVESTIGATE from sound (awareness = 0, loseSightTimer = 0) at 3.5m direct LOS
    revenant.setPosition(spot.entryAnchor.x + 3.5, 0, spot.entryAnchor.z, Math.PI / 2)
    revenant.state = ENEMY_STATES.INVESTIGATE
    revenant.awareness = 0
    revenant.loseSightTimer = 0
    revenant._postAttackThreatTimer = 0
    revenant._postExitThreatTimer = 0
    const rInv = engine.handlePrimaryAction()
    assert.equal(rInv.action, 'hide_denied', `${info.type}: sound-triggered INVESTIGATE with LOS denied`)

    // Subcase 3: PATROL actively spotting player (awareness = 0.25 with canSee) at 4.0m
    revenant.setPosition(spot.entryAnchor.x + 4.0, 0, spot.entryAnchor.z, Math.PI / 2)
    revenant.state = ENEMY_STATES.PATROL
    revenant.awareness = 0.25
    const rPatrolSpot = engine.handlePrimaryAction()
    assert.equal(rPatrolSpot.action, 'hide_denied', `${info.type}: PATROL with active visual awareness denied`)

    // Subcase 4: Direct controller startEntry while ATTACKing
    revenant.setPosition(spot.entryAnchor.x + 1.8, 0, spot.entryAnchor.z, Math.PI / 2)
    revenant.state = ENEMY_STATES.ATTACK
    const rDirect = ctrl.startEntry(spot)
    assert.equal(rDirect.action, 'hide_denied', `${info.type}: direct startEntry during ATTACK denied`)
    assert.equal(ctrl.isActive(), false)
    assert.equal(engine.hidingSpotManager.isPlayerHiding(), false)

    engine.dispose()
  }
})

runTest('05-HID-03', 'Mid-entry Revenant arrival aborts concealment cleanly across ALL 8 hiding controllers', () => {
  for (const info of ALL_EIGHT_SPOTS) {
    const grid = [
      [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1],
      [1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1],
      [1, 0, 1, 1, 1, 1, 1, 1, 1, 1, 0, 1],
      [1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1],
      [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1],
    ]
    const sw = gridToWorld(1, 2, { grid })
    const maze = {
      id: `audit005-midentry-${info.type}`,
      seed: 303,
      level: 11,
      rows: 5,
      cols: 12,
      grid,
      start: { row: 3, col: 1 },
      exit: { row: 3, col: 10 },
      hidingSpots: [
        {
          id: `spot-${info.type}`,
          type: info.type,
          row: 1,
          col: 2,
          x: sw.x,
          z: sw.z,
          wallRow: 0,
          wallCol: 2,
          wallSide: 'north',
          yaw: 0,
        },
      ],
    }
    let deniedMsg = null
    const engine = createRealEngine(maze, {
      enemies: { autoSpawn: false },
      onHidingDenied: (evt) => {
        deniedMsg = evt?.message || null
      },
    })
    const spot = engine.hidingSpotManager.getHidingSpot(`spot-${info.type}`)
    const ctrl = engine[info.getter]()
    engine.setPlayerWorldPosition(spot.entryAnchor.x, 0, spot.entryAnchor.z, { immediate: true })

    // t=0: Revenant is occluded behind the wall in row 3 -> entry begins legitimately
    const revenant = engine.spawnEnemy({ type: ENEMY_TYPES.REVENANT, spawnCell: { row: 3, col: 9 } })
    const occludedPos = gridToWorld(3, 9, maze)
    revenant.setPosition(occludedPos.x, 0, occludedPos.z, Math.PI / 2)

    const startRes = engine.handlePrimaryAction()
    assert.equal(startRes.handled, true, `${info.type}: initial occluded entry starts`)
    assert.notEqual(startRes.action, 'hide_denied')

    // t=0.15s: Revenant rounds the corner into row 1 at 12.5m chasing the player down the corridor
    let everConcealed = false
    for (let f = 0; f < 60 * 2.8; f += 1) {
      if (f === 9) {
        revenant.setPosition(spot.entryAnchor.x + 12.5, 0, spot.entryAnchor.z, Math.PI / 2)
        revenant.state = ENEMY_STATES.CHASE
        revenant.awareness = 1
        revenant.loseSightTimer = 5
        revenant.lastKnownPlayerPos = { x: spot.entryAnchor.x, z: spot.entryAnchor.z }
        revenant.lastKnownPlayerCell = { row: 1, col: 2 }
      }
      engine.stepFrame(1 / 60, { render: false })
      if (engine.hidingSpotManager.isPlayerHiding()) {
        everConcealed = true
      }
    }

    assert.equal(everConcealed, false, `${info.type}: never committed concealed state while Revenant watched`)
    assert.equal(ctrl.isActive(), false, `${info.type}: controller aborted cleanly to idle`)
    assert.equal(deniedMsg, REVENANT_HIDING_DENIAL_MESSAGE, `${info.type}: dispatched Revenant denial message on mid-entry abort`)
    engine.dispose()
  }
})

runTest('05-HID-04', 'Legitimate hiding still succeeds when Revenant is unaware/occluded/stunned; Wraith & Phantom preserved', () => {
  const maze = createSpotMaze(HIDING_SPOT_TYPES.METAL_CUPBOARD)
  const engine = createRealEngine(maze, { enemies: { autoSpawn: false } })
  const spot = engine.hidingSpotManager.getHidingSpot('spot-metal_cupboard')
  const ctrl = engine.getMetalCupboardController()
  engine.setPlayerWorldPosition(spot.entryAnchor.x, 0, spot.entryAnchor.z, { immediate: true })

  // Unaware Revenant facing AWAY in PATROL at 5m -> hiding succeeds and commits concealed cleanly
  const revenant = engine.spawnEnemy({ type: ENEMY_TYPES.REVENANT, spawnCell: { row: 1, col: 4 } })
  revenant.setPosition(spot.entryAnchor.x + 5.0, 0, spot.entryAnchor.z, -Math.PI / 2) // facing East, away from player
  revenant.state = ENEMY_STATES.PATROL
  revenant.awareness = 0
  revenant.loseSightTimer = 0

  const startRes = engine.handlePrimaryAction()
  assert.equal(startRes.handled, true)
  assert.notEqual(startRes.action, 'hide_denied', 'Unaware patrolling Revenant facing away allows hiding')
  for (let f = 0; f < 90; f += 1) {
    engine.stepFrame(1 / 60, { render: false })
    if (ctrl.isConcealed()) break
  }
  assert.equal(ctrl.isConcealed(), true, 'Player commits concealed cleanly when Revenant is genuinely unaware')
  engine.dispose()

  // Verify Wraith denial message & Phantom archetype remain intact
  const mazeW = createSpotMaze(HIDING_SPOT_TYPES.METAL_CUPBOARD)
  const engW = createRealEngine(mazeW, { enemies: { autoSpawn: false } })
  const spotW = engW.hidingSpotManager.getHidingSpot('spot-metal_cupboard')
  engW.setPlayerWorldPosition(spotW.entryAnchor.x, 0, spotW.entryAnchor.z, { immediate: true })
  const wraith = engW.spawnEnemy({ type: ENEMY_TYPES.WRAITH, spawnCell: { row: 1, col: 3 } })
  wraith.setPosition(spotW.entryAnchor.x + 1.6, 0, spotW.entryAnchor.z, Math.PI / 2)
  wraith.state = ENEMY_STATES.CHASE
  const wRes = engW.handlePrimaryAction()
  assert.equal(wRes.action, 'hide_denied')
  assert.equal(wRes.message, WRAITH_HIDING_DENIAL_MESSAGE, 'Wraith denial message preserved')

  const phantom = engW.spawnEnemy({ type: ENEMY_TYPES.PHANTOM, spawnCell: { row: 2, col: 4 } })
  assert.equal(phantom.getType(), ENEMY_TYPES.PHANTOM)
  assert.equal(ENEMY_ARCHETYPES[ENEMY_TYPES.REVENANT].attackDamage, 40)
  assert.equal(ENEMY_ARCHETYPES[ENEMY_TYPES.WRAITH].attackDamage, 25)
  engW.dispose()
})

console.log('\n==================================================================')
console.log(`ALL MAZE-REVENANT-DEEP-AUDIT-005 TESTS PASSED (${passed}/${passed + failed})`)
console.log('==================================================================')
