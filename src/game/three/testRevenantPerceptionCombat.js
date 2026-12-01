// Verification suite for Revenant perception, charge windup, and melee combat
import assert from 'node:assert/strict'
import { gridToWorld } from '../world/worldCoords.js'
import { MazeSceneEngine, REVENANT_HIDING_DENIAL_MESSAGE } from './MazeSceneEngine.js'
import { ENEMY_STATES, ENEMY_TYPES, EnemyAgent, checkLineOfSight } from './EnemyAgent.js'
import { HIDING_SPOT_TYPES } from '../mechanics/hidingConfig.js'

console.log('======================================================')
console.log('MAZE-REVENANT-REFINEMENT-003 — PERCEPTION & COMBAT INTELLIGENCE')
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
    id: 'revenant-perception-maze',
    seed: 9999,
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
// 1. PERCEPTION & LINE OF SIGHT TESTS
// ---------------------------------------------------------------------------

runTest('PC-01', 'Visual detection within configured range and FOV', () => {
  const maze = createTestMaze()
  const agent = new EnemyAgent('agent-pc-01', { maze, type: ENEMY_TYPES.REVENANT, spawnCell: { row: 1, col: 1 } })
  const start = gridToWorld(1, 1, maze)
  agent.worldPos.x = start.x
  agent.worldPos.z = start.z
  agent.yaw = -Math.PI / 2 // facing +x (east) along row 1

  const playerPos = gridToWorld(1, 3, maze)
  const perception = agent._checkPerception({ playerWorldPos: playerPos })
  assert.equal(perception.canSee, true, 'Detects visible player within range and FOV')
  agent.dispose()
})

runTest('PC-02', 'Wall occlusion prevents direct visual detection', () => {
  const maze = createTestMaze()
  const agent = new EnemyAgent('agent-pc-02', { maze, type: ENEMY_TYPES.REVENANT, spawnCell: { row: 1, col: 1 } })
  const pos1 = gridToWorld(1, 1, maze)
  const pos2 = gridToWorld(2, 2, maze) // wall cell in between
  
  agent.worldPos.x = pos1.x
  agent.worldPos.z = pos1.z
  const los = checkLineOfSight(agent.worldPos, pos2, maze)
  assert.equal(los, false, 'Wall occlusion correctly blocks line of sight')
  agent.dispose()
})

runTest('PC-03', 'Sound-based investigation and awareness persistence', () => {
  const maze = createTestMaze()
  const agent = new EnemyAgent('agent-pc-03', { maze, type: ENEMY_TYPES.REVENANT, spawnCell: { row: 1, col: 1 } })
  agent.state = ENEMY_STATES.PATROL
  
  const soundCell = { row: 1, col: 2 }
  const soundWorld = gridToWorld(1, 2, maze)
  agent.update(0.1, {
    soundEvent: {
      position: { x: soundWorld.x, y: 0, z: soundWorld.z },
      range: 10.0,
      cell: soundCell,
    },
    playerWorldPos: { x: -100, y: 0, z: -100 }
  })
  assert.equal(agent.state, ENEMY_STATES.INVESTIGATE, 'Sound investigation triggers INVESTIGATE state')
  assert.deepEqual(agent.investigateTarget, soundCell, 'Investigate target set to sound cell')
  agent.dispose()
})

runTest('PC-04', 'LOS loss initiates search persistence without instant erasure', () => {
  const maze = createTestMaze()
  const agent = new EnemyAgent('agent-pc-04', { maze, type: ENEMY_TYPES.REVENANT, spawnCell: { row: 1, col: 1 } })
  agent.state = ENEMY_STATES.CHASE
  agent.loseSightTimer = 1.5
  
  agent.update(0.5, { playerWorldPos: { x: -100, y: 0, z: -100 } })
  assert.equal(agent.state, ENEMY_STATES.CHASE, 'Maintains chase during loseSightTimer grace period')
  agent.dispose()
})


// ---------------------------------------------------------------------------
// 2. COMBAT & ATTACK RELIABILITY TESTS
// ---------------------------------------------------------------------------

runTest('PC-05', 'Attack eligibility, range validation, and damage timing', () => {
  const maze = createTestMaze()
  const agent = new EnemyAgent('agent-pc-05', { maze, type: ENEMY_TYPES.REVENANT, spawnCell: { row: 1, col: 1 } })
  agent.state = ENEMY_STATES.CHASE
  assert.equal(agent.config.attackRange, 2.05, 'Revenant attack range is 2.05m')
  
  agent.state = ENEMY_STATES.ATTACK
  agent.attackTimer = agent.config.attackHitDelay - 0.02
  const closePlayer = { x: agent.worldPos.x + 1.0, y: 0, z: agent.worldPos.z }
  const res = agent.update(0.05, { playerWorldPos: closePlayer })
  assert.ok(res.attackHit, 'Damage strike delivers valid attackHit event when in range')
  agent.dispose()
})

runTest('PC-06', 'Escaped player during attack wind-up cancels hit', () => {
  const maze = createTestMaze()
  const agent = new EnemyAgent('agent-pc-06', { maze, type: ENEMY_TYPES.REVENANT, spawnCell: { row: 1, col: 1 } })
  agent.state = ENEMY_STATES.ATTACK
  agent.attackTimer = agent.config.attackHitDelay - 0.02
  const escapedPlayer = { x: agent.worldPos.x + 8.0, y: 0, z: agent.worldPos.z }
  const res = agent.update(0.05, { playerWorldPos: escapedPlayer })
  assert.equal(res.attackHit, null, 'No attackHit delivered when player escapes attack range')
  agent.dispose()
})

runTest('PC-07', 'Consecutive attacks execute without lockup', () => {
  const maze = createTestMaze()
  const agent = new EnemyAgent('agent-pc-07', { maze, type: ENEMY_TYPES.REVENANT, spawnCell: { row: 1, col: 1 } })
  agent.state = ENEMY_STATES.CHASE
  const pPos = { ...agent.worldPos }
  
  let attacks = 0
  for (let i = 0; i < 120; i++) {
    agent.attackCooldownTimer = 0
    agent.update(0.05, { playerWorldPos: pPos })
    if (agent.state === ENEMY_STATES.ATTACK) {
      attacks++
      agent.attackTimer = 0.01
    }
  }
  assert.ok(attacks >= 1, 'Executes consecutive attacks successfully')
  agent.dispose()
})


// ---------------------------------------------------------------------------
// 3. STUN INTEGRATION ACROSS ALL STATES
// ---------------------------------------------------------------------------

const statesToTest = [
  ENEMY_STATES.PATROL,
  ENEMY_STATES.INVESTIGATE,
  ENEMY_STATES.CHASE,
  ENEMY_STATES.ATTACK,
  ENEMY_STATES.SEARCH,
]

statesToTest.forEach((st, idx) => {
  runTest(`PC-08-${idx}`, `Stun resilience and recovery from state ${st}`, () => {
    const maze = createTestMaze()
    const agent = new EnemyAgent(`agent-stun-${idx}`, { maze, type: ENEMY_TYPES.REVENANT, spawnCell: { row: 1, col: 1 } })
    agent.state = st
    agent.applyStun(0.5)
    assert.equal(agent.isStunned, true, 'Stun successfully applied')
    
    agent.update(0.6, { playerWorldPos: agent.worldPos })
    assert.equal(agent.isStunned, false, 'Stun expires correctly')
    assert.ok([ENEMY_STATES.CHASE, ENEMY_STATES.SEARCH, ENEMY_STATES.PATROL, ENEMY_STATES.INVESTIGATE, ENEMY_STATES.IDLE].includes(agent.state), 'Resumes valid state after stun')
    agent.dispose()
  })
})


// ---------------------------------------------------------------------------
// 4. EIGHT HIDING SPOT GEOMETRY & DENIAL REGRESSION
// ---------------------------------------------------------------------------

const allHidingSpots = [
  HIDING_SPOT_TYPES.METAL_CUPBOARD,
  HIDING_SPOT_TYPES.ELEVATED_PLATFORM,
  HIDING_SPOT_TYPES.PIPE_CRAWLSPACE,
  HIDING_SPOT_TYPES.MACHINERY_HIDING,
  HIDING_SPOT_TYPES.WALL_ALCOVE,
  HIDING_SPOT_TYPES.HEAVY_INDUSTRIAL_CURTAINS,
  HIDING_SPOT_TYPES.FLOOR_HATCH,
  HIDING_SPOT_TYPES.STORAGE_SHELVES,
]

allHidingSpots.forEach((spotType, i) => {
  runTest(`PC-09-${i}`, `Hiding denial verification for ${spotType}`, () => {
    const grid = [
      [1, 1, 1, 1, 1],
      [1, 0, 0, 0, 1],
      [1, 1, 1, 1, 1],
    ]
    const maze = {
      id: `denial-test-${i}`,
      seed: 1111 + i,
      rows: grid.length,
      cols: grid[0].length,
      grid,
      exit: { row: 1, col: 1 },
      hidingSpots: [],
    }
    const spotWorld = gridToWorld(1, 2, maze)
    maze.hidingSpots = [
      {
        id: `spot-${i}`,
        type: spotType,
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
      audio: { enabled: true, subtitles: true },
    })
    engine.setMaze(maze)
    engine.cancelSpawnSequence?.({ syncYaw: false })

    const spotAgent = engine.hidingSpotManager.getHidingSpot(`spot-${i}`)
    if (spotAgent?.entryAnchor) {
      engine.setPlayerWorldPosition(spotAgent.entryAnchor.x, 0, spotAgent.entryAnchor.z, { immediate: true })
    }

    const revenant = engine.spawnEnemy({ type: ENEMY_TYPES.REVENANT, spawnCell: { row: 2, col: 2 } })
    revenant.worldPos.x = spotAgent.entryAnchor.x + 1.2
    revenant.worldPos.z = spotAgent.entryAnchor.z
    revenant.state = ENEMY_STATES.CHASE

    const res = engine.handlePrimaryAction()
    assert.equal(res.action, 'hide_denied', `Hiding denied for ${spotType} when Revenant spots player`)
    assert.equal(res.message, REVENANT_HIDING_DENIAL_MESSAGE, 'Exact required HUD message displayed')
    assert.equal(engine.hidingSpotManager.isPlayerHiding(), false, 'Player did not enter hiding')

    engine.dispose()
  })
})

console.log('\n======================================================')
if (failedCount === 0) {
  console.log(`ALL REVENANT PERCEPTION & COMBAT TESTS PASSED (${passedCount}/${passedCount})`)
  console.log('======================================================\n')
} else {
  console.error(`VERIFICATION FAILED: ${failedCount} tests failed out of ${passedCount + failedCount}.`)
  throw new Error('Verification failed')
}
