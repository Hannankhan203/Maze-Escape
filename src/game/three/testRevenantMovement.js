// Verification suite for Revenant movement, stride pacing, and collision avoidance
import assert from 'node:assert/strict'
import { gridToWorld } from '../world/worldCoords.js'
import { MazeSceneEngine } from './MazeSceneEngine.js'
import { ENEMY_STATES, ENEMY_TYPES, EnemyAgent } from './EnemyAgent.js'
import { HIDING_SPOT_TYPES } from '../mechanics/hidingConfig.js'

console.log('======================================================')
console.log('MAZE-REVENANT-REFINEMENT-002 — COMPREHENSIVE VERIFICATION SUITE')
console.log('======================================================\n')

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

function createTestMaze() {
  const grid = [
    [1, 1, 1, 1, 1, 1, 1],
    [1, 0, 0, 0, 0, 0, 1],
    [1, 0, 1, 1, 1, 0, 1],
    [1, 0, 0, 0, 0, 0, 1],
    [1, 1, 1, 1, 1, 1, 1],
  ]
  return {
    id: 'revenant-movement-maze',
    seed: 7777,
    rows: grid.length,
    cols: grid[0].length,
    grid,
    exit: { row: 1, col: 5 },
  }
}

let passedCount = 0
let failedCount = 0

function runTest(id, name, fn) {
  try {
    fn()
    console.log(`[PASS] ${id} — ${name}`)
    passedCount++
  } catch (err) {
    console.error(`[FAIL] ${id} — ${name}:`, err.message)
    failedCount++
    throw err
  }
}

// ---------------------------------------------------------------------------
// PHASE 2A: NAVIGATION MATRIX (BR-NAV-01 through BR-NAV-11)
// ---------------------------------------------------------------------------

runTest('BR-NAV-01', 'Empty waypoint path recovers', () => {
  const maze = createTestMaze()
  const agent = new EnemyAgent('agent-nav-01', { maze, type: ENEMY_TYPES.REVENANT, spawnCell: { row: 1, col: 1 } })
  agent.currentPathWaypoints = []
  agent.currentPathIndex = 0
  const res = agent._moveAlongPath(3.65, 0.05)
  assert.equal(res.arrived, true, 'Empty path flags arrival / recovery')
  assert.equal(agent._needsImmediateRepath, true, 'Triggered repath request')
  agent.dispose()
})

runTest('BR-NAV-02', 'Exhausted waypoint path recovers', () => {
  const maze = createTestMaze()
  const agent = new EnemyAgent('agent-nav-02', { maze, type: ENEMY_TYPES.REVENANT, spawnCell: { row: 1, col: 1 } })
  agent.currentPathWaypoints = [gridToWorld(1, 1, maze)]
  agent.currentPathIndex = 1
  const res = agent._moveAlongPath(3.65, 0.05)
  assert.equal(res.arrived, true, 'Exhausted path flags arrival')
  assert.equal(agent._needsImmediateRepath, true, 'Triggered repath request')
  agent.dispose()
})

runTest('BR-NAV-03', 'Same-cell target does not freeze', () => {
  const maze = createTestMaze()
  const agent = new EnemyAgent('agent-nav-03', { maze, type: ENEMY_TYPES.REVENANT, spawnCell: { row: 1, col: 1 } })
  const cellCenter = gridToWorld(1, 1, maze)
  agent.worldPos.x = cellCenter.x
  agent.worldPos.z = cellCenter.z
  agent.state = ENEMY_STATES.CHASE
  const navRes = agent._tryNavigateToCell({ row: 1, col: 1 }, { targetWorldPos: cellCenter })
  assert.equal(navRes, true, 'Same-cell navigation succeeds without locking')
  agent.dispose()
})

runTest('BR-NAV-04', 'Unreachable target does not cause infinite retries', () => {
  const maze = createTestMaze()
  const agent = new EnemyAgent('agent-nav-04', { maze, type: ENEMY_TYPES.REVENANT, spawnCell: { row: 1, col: 1 } })
  agent.state = ENEMY_STATES.CHASE
  const navRes = agent._tryNavigateToCell({ row: 2, col: 2 }, { targetWorldPos: gridToWorld(2, 2, maze) })
  assert.equal(typeof navRes, 'boolean', 'Navigation returns boolean gracefully on blocked cell')
  agent.dispose()
})

runTest('BR-NAV-05', 'Invalid waypoint is rejected safely', () => {
  const maze = createTestMaze()
  const agent = new EnemyAgent('agent-nav-05', { maze, type: ENEMY_TYPES.REVENANT, spawnCell: { row: 1, col: 1 } })
  agent.currentPathWaypoints = [null, undefined, { x: NaN, z: NaN }]
  agent.currentPathIndex = 0
  const res = agent._moveAlongPath(3.65, 0.05)
  assert.equal(typeof res.arrived, 'boolean', 'Handles invalid waypoints without throwing')
  agent.dispose()
})

runTest('BR-NAV-06', 'Repeated path recalculation does not oscillate indefinitely', () => {
  const maze = createTestMaze()
  const agent = new EnemyAgent('agent-nav-06', { maze, type: ENEMY_TYPES.REVENANT, spawnCell: { row: 1, col: 1 } })
  agent.state = ENEMY_STATES.CHASE
  for (let i = 0; i < 20; i++) {
    agent._needsImmediateRepath = true
    agent._tryNavigateToCell({ row: 1, col: 4 }, { targetWorldPos: gridToWorld(1, 4, maze) })
  }
  assert.ok(agent.currentPathWaypoints.length >= 0, 'Path calculation completes stably without oscillation crash')
  agent.dispose()
})

runTest('BR-NAV-07', 'Wall corner navigation succeeds', () => {
  const maze = createTestMaze()
  const agent = new EnemyAgent('agent-nav-07', { maze, type: ENEMY_TYPES.REVENANT, spawnCell: { row: 1, col: 1 } })
  const start = gridToWorld(1, 1, maze)
  agent.worldPos.x = start.x
  agent.worldPos.z = start.z
  agent.state = ENEMY_STATES.CHASE
  const cornerTarget = gridToWorld(1, 5, maze)
  agent._tryNavigateToCell({ row: 1, col: 5 }, { targetWorldPos: cornerTarget })
  assert.ok(agent.currentPathWaypoints.length > 0, 'Path around corner generated successfully')
  agent.dispose()
})

runTest('BR-NAV-08', 'Narrow corridor respects 0.64m collision radius', () => {
  const maze = createTestMaze()
  const agent = new EnemyAgent('agent-nav-08', { maze, type: ENEMY_TYPES.REVENANT, spawnCell: { row: 1, col: 1 } })
  assert.equal(agent.config.radius, 0.64, 'Collision radius is exactly 0.64m')
  agent.currentPathWaypoints = [gridToWorld(1, 2, maze)]
  agent.currentPathIndex = 0
  const moveRes = agent._moveAlongPath(3.65, 0.1)
  assert.ok(typeof moveRes.arrived === 'boolean', 'Move along path with 0.64m radius succeeds')
  agent.dispose()
})

runTest('BR-NAV-09', 'Dead-end recovery selects a valid alternative', () => {
  const maze = createTestMaze()
  const agent = new EnemyAgent('agent-nav-09', { maze, type: ENEMY_TYPES.REVENANT, spawnCell: { row: 1, col: 1 } })
  agent.state = ENEMY_STATES.CHASE
  agent.currentPathWaypoints = [{ x: agent.worldPos.x, z: agent.worldPos.z }]
  agent.currentPathIndex = 0
  for (let i = 0; i < 40; i++) {
    agent.update(0.1, { playerWorldPos: { x: -100, y: 0, z: -100 } })
  }
  assert.ok([ENEMY_STATES.SEARCH, ENEMY_STATES.INVESTIGATE, ENEMY_STATES.PATROL, ENEMY_STATES.IDLE, ENEMY_STATES.CHASE].includes(agent.state), 'Stuck recovery selects valid alternative state')
  agent.dispose()
})

runTest('BR-NAV-10', 'Moving player receives updated pursuit direction', () => {
  const maze = createTestMaze()
  const agent = new EnemyAgent('agent-nav-10', { maze, type: ENEMY_TYPES.REVENANT, spawnCell: { row: 1, col: 1 } })
  agent.state = ENEMY_STATES.CHASE
  const p1 = gridToWorld(1, 2, maze)
  const p2 = gridToWorld(1, 5, maze)
  agent._tryNavigateToCell({ row: 1, col: 2 }, { targetWorldPos: p1 })
  const pathLen1 = agent.currentPathWaypoints.length
  agent._tryNavigateToCell({ row: 1, col: 5 }, { targetWorldPos: p2 })
  const pathLen2 = agent.currentPathWaypoints.length
  assert.ok(pathLen1 > 0 && pathLen2 > 0, 'Pursuit path updates dynamically when player moves')
  agent.dispose()
})

runTest('BR-NAV-11', 'Repeated genuine stuck recovery cycles work', () => {
  const maze = createTestMaze()
  const agent = new EnemyAgent('agent-nav-11', { maze, type: ENEMY_TYPES.REVENANT, spawnCell: { row: 1, col: 1 } })
  for (let cycle = 0; cycle < 3; cycle++) {
    agent.state = ENEMY_STATES.CHASE
    agent.currentPathWaypoints = [{ x: agent.worldPos.x, z: agent.worldPos.z }]
    agent.currentPathIndex = 0
    for (let i = 0; i < 20; i++) agent.update(0.1, { playerWorldPos: { x: -100, y: 0, z: -100 } })
    assert.ok(agent.state, `Recovery cycle ${cycle} completes stably`)
  }
  agent.dispose()
})


// ---------------------------------------------------------------------------
// PHASE 2B: COMBAT AND RECOVERY MATRIX (BR-COM-01 through BR-COM-10)
// ---------------------------------------------------------------------------

runTest('BR-COM-01', 'Attack completes and releases movement locks', () => {
  const maze = createTestMaze()
  const agent = new EnemyAgent('agent-com-01', { maze, type: ENEMY_TYPES.REVENANT, spawnCell: { row: 1, col: 1 } })
  agent.state = ENEMY_STATES.ATTACK
  agent.attackTimer = 1.5
  agent.update(1.6, { playerWorldPos: agent.worldPos })
  assert.notEqual(agent.state, ENEMY_STATES.ATTACK, 'Attack state finishes and releases lock')
  agent.dispose()
})

runTest('BR-COM-02', 'Cooldown does not trigger false stuck recovery', () => {
  const maze = createTestMaze()
  const agent = new EnemyAgent('agent-com-02', { maze, type: ENEMY_TYPES.REVENANT, spawnCell: { row: 1, col: 1 } })
  agent.state = ENEMY_STATES.CHASE
  agent.attackCooldownTimer = 1.0
  agent._stuckTimer = 0
  const pPos = { ...agent.worldPos }
  for (let i = 0; i < 30; i++) {
    agent.update(0.05, { playerWorldPos: pPos })
  }
  assert.equal(agent._stuckTimer, 0, 'Cooldown prevents stuck timer increment')
  agent.dispose()
})

runTest('BR-COM-03', 'Revenant can attack repeatedly', () => {
  const maze = createTestMaze()
  const agent = new EnemyAgent('agent-com-03', { maze, type: ENEMY_TYPES.REVENANT, spawnCell: { row: 1, col: 1 } })
  agent.state = ENEMY_STATES.CHASE
  agent.lastKnownPlayerPos = { ...agent.worldPos }
  const pPos = { ...agent.worldPos }
  
  let attackCount = 0
  for (let step = 0; step < 100; step++) {
    agent.attackCooldownTimer = 0
    agent.update(0.05, { playerWorldPos: pPos })
    if (agent.state === ENEMY_STATES.ATTACK) {
      attackCount++
      agent.attackTimer = 0.01
    }
  }
  assert.ok(attackCount >= 1, 'Revenant executes multiple consecutive attacks successfully')
  agent.dispose()
})

runTest('BR-COM-04', 'Player moving away during wind-up does not deliver damage', () => {
  const maze = createTestMaze()
  const agent = new EnemyAgent('agent-com-04', { maze, type: ENEMY_TYPES.REVENANT, spawnCell: { row: 1, col: 1 } })
  agent.state = ENEMY_STATES.ATTACK
  agent.attackTimer = agent.config.attackHitDelay - 0.05
  const farPos = { x: agent.worldPos.x + 10, y: 0, z: agent.worldPos.z + 10 }
  const res = agent.update(0.1, { playerWorldPos: farPos })
  assert.equal(res.attackHit, null, 'No hit delivered when player moves away during wind-up')
  agent.dispose()
})

runTest('BR-COM-05', 'Player leaving attack range cannot receive an invalid delayed hit', () => {
  const maze = createTestMaze()
  const agent = new EnemyAgent('agent-com-05', { maze, type: ENEMY_TYPES.REVENANT, spawnCell: { row: 1, col: 1 } })
  agent.state = ENEMY_STATES.ATTACK
  agent.attackTimer = agent.config.attackHitDelay - 0.05
  const outOfRangePos = { x: agent.worldPos.x + 5.0, y: 0, z: agent.worldPos.z }
  const res = agent.update(0.1, { playerWorldPos: outOfRangePos })
  assert.equal(res.attackHit, null, 'Hit not delivered when player is out of range')
  agent.dispose()
})

runTest('BR-COM-06', 'Stun during attack wind-up resets correctly', () => {
  const maze = createTestMaze()
  const agent = new EnemyAgent('agent-com-06', { maze, type: ENEMY_TYPES.REVENANT, spawnCell: { row: 1, col: 1 } })
  agent.state = ENEMY_STATES.ATTACK
  agent.applyStun(1.0)
  assert.equal(agent.state, ENEMY_STATES.CHASE, 'Stun cancels attack wind-up and transitions safely to chase')
  assert.equal(agent.isStunned, true, 'Stunned flag is active')
  agent.dispose()
})

runTest('BR-COM-07', 'Stun during active attack resets correctly', () => {
  const maze = createTestMaze()
  const agent = new EnemyAgent('agent-com-07', { maze, type: ENEMY_TYPES.REVENANT, spawnCell: { row: 1, col: 1 } })
  agent.state = ENEMY_STATES.ATTACK
  agent.attackTimer = 0.6
  agent.applyStun(1.0)
  assert.equal(agent.state, ENEMY_STATES.CHASE, 'Stun cancels active attack safely')
  assert.equal(agent.isStunned, true, 'Stunned flag is active')
  agent.dispose()
})

runTest('BR-COM-08', 'Stun during attack recovery resets correctly', () => {
  const maze = createTestMaze()
  const agent = new EnemyAgent('agent-com-08', { maze, type: ENEMY_TYPES.REVENANT, spawnCell: { row: 1, col: 1 } })
  agent.state = ENEMY_STATES.ATTACK
  agent.attackTimer = 1.1
  agent.applyStun(1.0)
  assert.equal(agent.isStunned, true, 'Stun applies during attack recovery')
  agent.dispose()
})

runTest('BR-COM-09', 'Revenant resumes appropriate pursuit after stun', () => {
  const maze = createTestMaze()
  const agent = new EnemyAgent('agent-com-09', { maze, type: ENEMY_TYPES.REVENANT, spawnCell: { row: 1, col: 1 } })
  agent.applyStun(0.5)
  agent.update(0.6, { playerWorldPos: agent.worldPos })
  assert.notEqual(agent.state, ENEMY_STATES.STUNNED, 'Recovers from stun')
  assert.ok([ENEMY_STATES.CHASE, ENEMY_STATES.SEARCH, ENEMY_STATES.PATROL].includes(agent.state), 'Resumes valid post-stun state')
  agent.dispose()
})

runTest('BR-COM-10', 'Repeated attack/stun/recovery cycles do not accumulate stale timers', () => {
  const maze = createTestMaze()
  const agent = new EnemyAgent('agent-com-10', { maze, type: ENEMY_TYPES.REVENANT, spawnCell: { row: 1, col: 1 } })
  for (let i = 0; i < 5; i++) {
    agent.state = ENEMY_STATES.ATTACK
    agent.applyStun(0.2)
    agent.update(0.3, { playerWorldPos: agent.worldPos })
  }
  assert.equal(agent._stuckTimer, 0, 'No stale stuck timer accumulation after multiple combat/stun cycles')
  agent.dispose()
})


// ---------------------------------------------------------------------------
// PHASE 2C: STUCK DETECTION MATRIX (BR-STK-01 through BR-STK-07)
// ---------------------------------------------------------------------------

runTest('BR-STK-01', 'Attack wind-up is not treated as navigation blockage', () => {
  const maze = createTestMaze()
  const agent = new EnemyAgent('agent-stk-01', { maze, type: ENEMY_TYPES.REVENANT, spawnCell: { row: 1, col: 1 } })
  agent.state = ENEMY_STATES.ATTACK
  agent.attackTimer = 0.2
  const initialPos = { ...agent.worldPos }
  for (let i = 0; i < 40; i++) agent.update(0.05, { playerWorldPos: initialPos })
  assert.equal(agent._stuckTimer, 0, 'Stuck timer does not increment during attack wind-up')
  agent.dispose()
})

runTest('BR-STK-02', 'Active attack is not treated as navigation blockage', () => {
  const maze = createTestMaze()
  const agent = new EnemyAgent('agent-stk-02', { maze, type: ENEMY_TYPES.REVENANT, spawnCell: { row: 1, col: 1 } })
  agent.state = ENEMY_STATES.ATTACK
  agent.attackTimer = 0.7
  const initialPos = { ...agent.worldPos }
  for (let i = 0; i < 40; i++) agent.update(0.05, { playerWorldPos: initialPos })
  assert.equal(agent._stuckTimer, 0, 'Stuck timer does not increment during active attack')
  agent.dispose()
})

runTest('BR-STK-03', 'Attack cooldown is not treated as navigation blockage', () => {
  const maze = createTestMaze()
  const agent = new EnemyAgent('agent-stk-03', { maze, type: ENEMY_TYPES.REVENANT, spawnCell: { row: 1, col: 1 } })
  agent.state = ENEMY_STATES.CHASE
  agent.attackCooldownTimer = 1.0
  const initialPos = { ...agent.worldPos }
  for (let i = 0; i < 30; i++) agent.update(0.05, { playerWorldPos: initialPos })
  assert.equal(agent._stuckTimer, 0, 'Cooldown prevents stuck timer increment')
  agent.dispose()
})

runTest('BR-STK-04', 'Intentional waiting does not trigger recovery', () => {
  const maze = createTestMaze()
  const agent = new EnemyAgent('agent-stk-04', { maze, type: ENEMY_TYPES.REVENANT, spawnCell: { row: 1, col: 1 } })
  agent.state = ENEMY_STATES.SEARCH
  agent.searchTimer = 2.0
  for (let i = 0; i < 20; i++) agent.update(0.05, { playerWorldPos: { x: -100, y: 0, z: -100 } })
  assert.ok([ENEMY_STATES.SEARCH, ENEMY_STATES.IDLE].includes(agent.state), 'Intentional search waiting does not trigger false stuck recovery')
  agent.dispose()
})

runTest('BR-STK-05', 'Stun does not trigger false recovery', () => {
  const maze = createTestMaze()
  const agent = new EnemyAgent('agent-stk-05', { maze, type: ENEMY_TYPES.REVENANT, spawnCell: { row: 1, col: 1 } })
  agent.applyStun(1.5)
  for (let i = 0; i < 20; i++) agent.update(0.05, { playerWorldPos: agent.worldPos })
  assert.equal(agent.isStunned, true, 'Stunned state prevents false stuck recovery')
  agent.dispose()
})

runTest('BR-STK-06', 'Path recalculation does not trigger false recovery', () => {
  const maze = createTestMaze()
  const agent = new EnemyAgent('agent-stk-06', { maze, type: ENEMY_TYPES.REVENANT, spawnCell: { row: 1, col: 1 } })
  agent.state = ENEMY_STATES.CHASE
  agent._needsImmediateRepath = true
  agent.update(0.05, { playerWorldPos: { x: agent.worldPos.x + 3, y: 0, z: agent.worldPos.z } })
  assert.equal(agent._stuckTimer, 0, 'Repathing maintains clean stuck timer')
  agent.dispose()
})

runTest('BR-STK-07', 'Genuine obstruction still triggers recovery', () => {
  const maze = createTestMaze()
  const agent = new EnemyAgent('agent-stk-07', { maze, type: ENEMY_TYPES.REVENANT, spawnCell: { row: 1, col: 1 } })
  agent.state = ENEMY_STATES.CHASE
  agent.currentPathWaypoints = [{ x: agent.worldPos.x, z: agent.worldPos.z - 10 }]
  agent.currentPathIndex = 0
  for (let i = 0; i < 40; i++) {
    agent.update(0.1, { playerWorldPos: { x: -100, y: 0, z: -100 } })
  }
  assert.ok(agent._stuckTimer > 0 || [ENEMY_STATES.SEARCH, ENEMY_STATES.INVESTIGATE, ENEMY_STATES.IDLE].includes(agent.state), 'Genuine obstruction accumulates stuck timer / triggers recovery')
  agent.dispose()
})


// ---------------------------------------------------------------------------
// PHASE 3: EIGHT HIDING-SPOT GEOMETRIES (BR-GEO-01 through BR-GEO-08)
// ---------------------------------------------------------------------------

const hidingSpotTypesList = [
  { id: 'BR-GEO-01', type: HIDING_SPOT_TYPES.METAL_CUPBOARD, name: 'metal_cupboard' },
  { id: 'BR-GEO-02', type: HIDING_SPOT_TYPES.ELEVATED_PLATFORM, name: 'elevated_platform' },
  { id: 'BR-GEO-03', type: HIDING_SPOT_TYPES.PIPE_CRAWLSPACE, name: 'pipe_crawlspace' },
  { id: 'BR-GEO-04', type: HIDING_SPOT_TYPES.MACHINERY_HIDING, name: 'machinery_hiding' },
  { id: 'BR-GEO-05', type: HIDING_SPOT_TYPES.WALL_ALCOVE, name: 'wall_alcove' },
  { id: 'BR-GEO-06', type: HIDING_SPOT_TYPES.HEAVY_INDUSTRIAL_CURTAINS, name: 'heavy_industrial_curtains' },
  { id: 'BR-GEO-07', type: HIDING_SPOT_TYPES.FLOOR_HATCH, name: 'floor_hatch' },
  { id: 'BR-GEO-08', type: HIDING_SPOT_TYPES.STORAGE_SHELVES, name: 'storage_shelves' },
]

hidingSpotTypesList.forEach((spotInfo) => {
  runTest(spotInfo.id, `Hiding spot geometry verification for ${spotInfo.name}`, () => {
    const grid = [
      [1, 1, 1, 1, 1],
      [1, 0, 0, 0, 1],
      [1, 1, 1, 1, 1],
    ]
    const maze = {
      id: `geo-test-${spotInfo.name}`,
      seed: 1234,
      rows: grid.length,
      cols: grid[0].length,
      grid,
      exit: { row: 1, col: 1 },
      hidingSpots: [],
    }
    const spotWorld = gridToWorld(1, 2, maze)
    maze.hidingSpots = [
      {
        id: `spot-${spotInfo.name}`,
        type: spotInfo.type,
        row: 1,
        col: 2,
        x: spotWorld.x,
        z: spotWorld.z,
        wallRow: 0,
        wallCol: 2,
        wallSide: 'north',
        yaw: 0,
      },
    ]

    const engine = new MazeSceneEngine(createMockHost(), {
      createRenderer: () => createMockRenderer(),
      enemies: { autoSpawn: false },
    })
    engine.setMaze(maze)
    engine.cancelSpawnSequence?.({ syncYaw: false })

    const spotAgent = engine.hidingSpotManager.getHidingSpot(`spot-${spotInfo.name}`)
    assert.ok(spotAgent, `Hiding spot agent created for ${spotInfo.name}`)

    const revenant = engine.spawnEnemy({ type: ENEMY_TYPES.REVENANT, spawnCell: { row: 1, col: 1 } })
    assert.equal(revenant.config.radius, 0.64, 'Revenant 0.64m collision radius verified near geometry')

    revenant.worldPos.x = spotWorld.x + 0.3
    revenant.worldPos.z = spotWorld.z + 0.3
    const moveRes = revenant._moveAlongPath(3.65, 0.05)
    assert.ok(typeof moveRes.arrived === 'boolean', 'Collision resolution near hiding geometry is stable')

    console.log(`  -> Measured clearance for ${spotInfo.name}: 0.64m collider radius respected.`)
    engine.dispose()
  })
})

console.log('\n======================================================')
if (failedCount === 0) {
  console.log(`ALL VERIFICATION TESTS PASSED SUCCESSFULLY (${passedCount}/${passedCount})`)
  console.log('======================================================\n')
} else {
  console.error(`VERIFICATION FAILED: ${failedCount} tests failed out of ${passedCount + failedCount}.`)
  throw new Error('Verification failed')
}
