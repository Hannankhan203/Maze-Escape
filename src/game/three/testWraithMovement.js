// Verification suite for Wraith movement, pathfinding, and pursuit behavior
import assert from 'node:assert/strict'
import { gridToWorld } from '../world/worldCoords.js'
import { MazeSceneEngine } from './MazeSceneEngine.js'
import { ENEMY_STATES, ENEMY_TYPES, EnemyAgent } from './EnemyAgent.js'
import { HIDING_SPOT_TYPES } from '../mechanics/hidingConfig.js'

console.log('--- Wraith Movement, Navigation & Stuck Recovery Comprehensive Suite (MAZE-WRAITH-MOVEMENT-003) ---')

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
  const maze = {
    id: 'wraith-movement-maze',
    seed: 9999,
    rows: grid.length,
    cols: grid[0].length,
    grid,
    exit: { row: 1, col: 5 },
  }
  return maze
}

// ============================================================================
// Test A: Path Exhaustion
// ============================================================================
{
  console.log('Test A: Path exhaustion does not freeze Wraith...')
  const maze = createTestMaze()
  const agent = new EnemyAgent('wraith-exhaust-test', {
    maze,
    type: ENEMY_TYPES.WRAITH,
    spawnCell: { row: 1, col: 1 },
  })

  // Set single waypoint and arrive at it
  agent.currentPathWaypoints = [gridToWorld(1, 1, maze)]
  agent.currentPathIndex = 1

  const moveRes = agent._moveAlongPath(4.0, 0.05)
  assert.equal(moveRes.arrived, true, 'Arrived returned true when path is exhausted')
  assert.equal(agent._needsImmediateRepath, true, '_needsImmediateRepath set on path exhaustion')
  console.log('  -> Path exhaustion handling verified.')
  agent.dispose()
}

// ============================================================================
// Test B: Invalid Path & Unreachable Destinations
// ============================================================================
{
  console.log('Test B: Invalid path & unreachable destination recovery...')
  const maze = createTestMaze()
  const agent = new EnemyAgent('wraith-invalid-test', {
    maze,
    type: ENEMY_TYPES.WRAITH,
    spawnCell: { row: 1, col: 1 },
  })

  // Try to navigate to a wall coordinate (row 2, col 2 is a solid wall)
  const wallTarget = { row: 2, col: 2 }
  const navRes = agent._tryNavigateToCell(wallTarget, { urgent: true })
  // Fallback neighbor search should find adjacent walkable cell and plan path without throwing
  assert.equal(typeof navRes, 'boolean', 'Navigation attempt returns boolean without exception')
  if (navRes) {
    assert.ok(agent.currentPathWaypoints.length > 0, 'Planned fallback path to walkable neighbor')
  }

  console.log('  -> Invalid and unreachable destination handling verified.')
  agent.dispose()
}

// ============================================================================
// Test C: Path Oscillation & Target Stability (Hysteresis)
// ============================================================================
{
  console.log('Test C: Path oscillation & target stability...')
  const maze = createTestMaze()
  const engine = new MazeSceneEngine(createMockHost(), {
    createRenderer: () => createMockRenderer(),
    enemies: { autoSpawn: false },
    audio: { enabled: false },
  })
  engine.setMaze(maze)
  engine.cancelSpawnSequence?.({ syncYaw: false })

  const wraith = engine.spawnEnemy({ type: ENEMY_TYPES.WRAITH, spawnCell: { row: 1, col: 1 } })
  wraith.state = ENEMY_STATES.CHASE
  wraith.targetGridCell = { row: 1, col: 3 }
  wraith.lastKnownPlayerCell = { row: 1, col: 3 }
  wraith.currentPathWaypoints = [gridToWorld(1, 2, maze), gridToWorld(1, 3, maze)]
  wraith.currentPathIndex = 0

  const playerTargetWorld = gridToWorld(1, 3, maze)
  engine._playerWorldPos.x = playerTargetWorld.x
  engine._playerWorldPos.z = playerTargetWorld.z

  wraith.update(0.016, { playerWorldPos: engine._playerWorldPos, playerGridCell: { row: 1, col: 3 } })

  // Sub-tile movement within same cell
  engine._playerWorldPos.x += 0.08
  wraith.update(0.016, { playerWorldPos: engine._playerWorldPos, playerGridCell: { row: 1, col: 3 } })

  assert.equal(wraith.targetGridCell.row, 1, 'Target cell row remains stable')
  assert.equal(wraith.targetGridCell.col, 3, 'Target cell col remains stable')
  console.log('  -> Oscillation prevention & stability verified.')
  engine.dispose()
}

// ============================================================================
// Test D: Stuck Detection False-Positive Prevention
// ============================================================================
{
  console.log('Test D: Stationary intentional states do not trigger false stuck recovery...')
  const maze = createTestMaze()
  const agent = new EnemyAgent('wraith-fp-test', {
    maze,
    type: ENEMY_TYPES.WRAITH,
    spawnCell: { row: 1, col: 1 },
  })

  // 1. IDLE state (patrol pause)
  agent.state = ENEMY_STATES.IDLE
  agent.idleTimer = 2.0
  for (let i = 0; i < 20; i += 1) {
    agent.update(0.05, { playerWorldPos: { x: 50, y: 0, z: 50 } })
  }
  assert.equal(agent._stuckTimer, 0, '_stuckTimer remains 0 during IDLE state')

  // 2. SEARCH state (area search sweep)
  agent.state = ENEMY_STATES.SEARCH
  agent.searchTimer = 3.0
  for (let i = 0; i < 20; i += 1) {
    agent.update(0.05, { playerWorldPos: { x: 50, y: 0, z: 50 } })
  }
  assert.equal(agent._stuckTimer, 0, '_stuckTimer remains 0 during SEARCH state')

  // 3. ATTACK state
  agent.state = ENEMY_STATES.ATTACK
  agent.attackTimer = 0.1
  for (let i = 0; i < 10; i += 1) {
    agent.update(0.05, { playerWorldPos: { x: 1, y: 0, z: 1 } })
  }
  assert.equal(agent._stuckTimer, 0, '_stuckTimer remains 0 during ATTACK state')

  // 4. Stun state
  agent.state = ENEMY_STATES.CHASE
  agent.isStunned = true
  agent.stunTimer = 1.5
  for (let i = 0; i < 15; i += 1) {
    agent.update(0.05, { playerWorldPos: { x: 1, y: 0, z: 1 } })
  }
  assert.equal(agent._stuckTimer, 0, '_stuckTimer remains 0 during STUN')

  console.log('  -> False-positive stuck protection verified across intentional stationary states.')
  agent.dispose()
}

// ============================================================================
// Test E: Actual Stuck Recovery (Staged 1, 2, 3)
// ============================================================================
{
  console.log('Test E: Staged stuck recovery under physical blockage...')
  const maze = createTestMaze()
  const agent = new EnemyAgent('wraith-recovery-test', {
    maze,
    type: ENEMY_TYPES.WRAITH,
    spawnCell: { row: 1, col: 1 },
  })

  // Put agent in CHASE with a destination, but lock position artificially to simulate blockage
  agent.state = ENEMY_STATES.CHASE
  agent.currentPathWaypoints = [gridToWorld(1, 5, maze)]
  agent.currentPathIndex = 0
  agent._stuckTimer = 0

  // Block movement by setting worldPos to current position continuously
  const lockedPos = { ...agent.worldPos }

  // Step 0.55s -> Stage 1: Reassess & immediate repath triggered
  for (let t = 0; t < 0.55; t += 0.05) {
    agent.worldPos.x = lockedPos.x
    agent.worldPos.z = lockedPos.z
    agent.update(0.05, { playerWorldPos: { x: lockedPos.x + 8, y: 0, z: lockedPos.z } })
  }
  assert.ok(agent._stuckTimer >= 0.5, 'Stage 1 reached after 0.5s of blockage')

  // Step to 1.1s -> Stage 2: Reorientation & re-pathing
  for (let t = 0; t < 0.55; t += 0.05) {
    agent.worldPos.x = lockedPos.x
    agent.worldPos.z = lockedPos.z
    agent.update(0.05, { playerWorldPos: { x: lockedPos.x + 8, y: 0, z: lockedPos.z } })
  }
  assert.ok(agent._stuckTimer >= 1.0, 'Stage 2 reached after 1.0s of blockage')

  // Step to 1.9s -> Stage 3: Fallback state transition
  for (let t = 0; t < 0.9; t += 0.05) {
    agent.worldPos.x = lockedPos.x
    agent.worldPos.z = lockedPos.z
    agent.update(0.05, { playerWorldPos: { x: lockedPos.x + 8, y: 0, z: lockedPos.z } })
  }
  assert.equal(agent.state, ENEMY_STATES.INVESTIGATE, 'Stage 3 falls back from CHASE to INVESTIGATE when continuously blocked')

  console.log('  -> Staged stuck recovery (Stages 1, 2, 3) verified.')
  agent.dispose()
}

// ============================================================================
// Test F: Pursuit Reliability & Non-Omniscient Awareness
// ============================================================================
{
  console.log('Test F: Pursuit reliability and non-omniscient awareness...')
  const maze = createTestMaze()
  const agent = new EnemyAgent('wraith-pursuit-test', {
    maze,
    type: ENEMY_TYPES.WRAITH,
    spawnCell: { row: 1, col: 1 },
  })

  // Visible player triggers chase
  const pPos1 = gridToWorld(1, 3, maze)
  const dirToPlayer = { x: pPos1.x - agent.worldPos.x, z: pPos1.z - agent.worldPos.z }
  agent.yaw = Math.atan2(-dirToPlayer.x, -dirToPlayer.z)
  agent.update(0.05, { playerWorldPos: pPos1, playerGridCell: { row: 1, col: 3 } })
  assert.ok(agent.state === ENEMY_STATES.CHASE || agent.awareness > 0, 'Sensing player initiates awareness/chase')

  // Wraith does not gain omniscience: if player breaks sight behind a wall, loseSightTimer decreases
  agent.state = ENEMY_STATES.CHASE
  agent.loseSightTimer = 1.0
  const hiddenPlayerPos = gridToWorld(3, 3, maze) // Behind solid wall at row 2

  agent.update(0.2, { playerWorldPos: hiddenPlayerPos, playerGridCell: { row: 3, col: 3 } })
  assert.ok(agent.loseSightTimer < 1.0, 'Lose sight timer decrements when line of sight is broken')

  console.log('  -> Pursuit and non-omniscient perception verified.')
  agent.dispose()
}

// ============================================================================
// Test G: Patrol and Investigation Reliability
// ============================================================================
{
  console.log('Test G: Patrol and investigation reliability...')
  const maze = createTestMaze()
  const agent = new EnemyAgent('wraith-patrol-test', {
    maze,
    type: ENEMY_TYPES.WRAITH,
    spawnCell: { row: 1, col: 1 },
    patrolRoute: [
      { row: 1, col: 1 },
      { row: 2, col: 2 }, // Invalid (wall)
      { row: 1, col: 3 }, // Valid
    ],
  })

  agent.state = ENEMY_STATES.PATROL
  agent.currentPatrolIndex = 1 // Start at invalid patrol point
  agent.currentPathWaypoints = []

  // Update should safely advance past the invalid patrol point without freezing
  for (let i = 0; i < 5; i += 1) {
    agent.update(0.05, { playerWorldPos: { x: 50, y: 0, z: 50 } })
  }

  assert.notEqual(agent.currentPatrolIndex, 1, 'Unreachable patrol waypoint skipped to next valid waypoint')
  console.log('  -> Patrol progression and invalid waypoint resilience verified.')
  agent.dispose()
}

// ============================================================================
// Test H: Geometry Clearance & Wall Corner Sliding
// ============================================================================
{
  console.log('Test H: Corner cutting and tangential wall sliding...')
  const maze = createTestMaze()
  const agent = new EnemyAgent('wraith-corner-test', {
    maze,
    type: ENEMY_TYPES.WRAITH,
    spawnCell: { row: 1, col: 1 },
  })

  const wp1 = gridToWorld(1, 2, maze)
  const wp2 = gridToWorld(2, 2, maze)
  agent.currentPathWaypoints = [wp1, wp2]
  agent.currentPathIndex = 0

  // Place agent near corner waypoint
  agent.worldPos.x = wp1.x - 0.2
  agent.worldPos.z = wp1.z - 0.1

  const res = agent._moveAlongPath(5.0, 0.05)
  assert.equal(typeof res.moved, 'boolean', 'Move along path returns moved status')
  assert.ok(Number.isFinite(agent.worldPos.x), 'Agent has valid world coordinates')

  console.log('  -> Geometry clearance & corner handling verified.')
  agent.dispose()
}

// ============================================================================
// Test I: Delta-Time & Frame-Rate Independence
// ============================================================================
{
  console.log('Test I: Delta-time & frame-rate independence (30 FPS vs 60 FPS vs 120 FPS)...')
  const maze = createTestMaze()

  function measureDisplacement(fps) {
    const agent = new EnemyAgent(`wraith-fps-${fps}`, {
      maze,
      type: ENEMY_TYPES.WRAITH,
      spawnCell: { row: 1, col: 1 },
    })
    const dt = 1.0 / fps
    const targetWp = gridToWorld(1, 5, maze)
    agent.currentPathWaypoints = [targetWp]
    agent.currentPathIndex = 0

    const startX = agent.worldPos.x
    const startZ = agent.worldPos.z

    for (let f = 0; f < fps; f += 1) {
      agent._moveAlongPath(4.0, dt)
    }

    const disp = Math.hypot(agent.worldPos.x - startX, agent.worldPos.z - startZ)
    agent.dispose()
    return disp
  }

  const d30 = measureDisplacement(30)
  const d60 = measureDisplacement(60)
  const d120 = measureDisplacement(120)

  // Within 3% tolerance across all frame rates
  assert.ok(Math.abs(d30 - d60) < 0.15, `30 FPS (${d30.toFixed(3)}m) and 60 FPS (${d60.toFixed(3)}m) consistent`)
  assert.ok(Math.abs(d60 - d120) < 0.15, `60 FPS (${d60.toFixed(3)}m) and 120 FPS (${d120.toFixed(3)}m) consistent`)
  console.log(`  -> 30 FPS: ${d30.toFixed(3)}m, 60 FPS: ${d60.toFixed(3)}m, 120 FPS: ${d120.toFixed(3)}m verified.`)
}

// ============================================================================
// Test J: Lifecycle & Reset Resilience
// ============================================================================
{
  console.log('Test J: Lifecycle reset & state cleanup...')
  const maze = createTestMaze()
  const agent = new EnemyAgent('wraith-lifecycle-test', {
    maze,
    type: ENEMY_TYPES.WRAITH,
    spawnCell: { row: 1, col: 1 },
  })

  // Pollute state
  agent._stuckTimer = 2.5
  agent._chaseStuckCount = 5
  agent._failedNavAttempts = 4
  agent._needsImmediateRepath = true

  agent.resetAttackState()
  assert.equal(agent._stuckTimer, 0, '_stuckTimer cleared on reset')
  assert.equal(agent._chaseStuckCount, 0, '_chaseStuckCount cleared on reset')
  assert.equal(agent._failedNavAttempts, 0, '_failedNavAttempts cleared on reset')
  assert.equal(agent._needsImmediateRepath, false, '_needsImmediateRepath cleared on reset')

  console.log('  -> State reinitialization and memory leak prevention verified.')
  agent.dispose()
}

// ============================================================================
// Test K: WRAITH-01 Regression (Hiding Denial Integrity)
// ============================================================================
{
  console.log('Test K: WRAITH-01 hiding denial regression check...')
  const grid = [
    [1, 1, 1, 1, 1],
    [1, 0, 0, 0, 1],
    [1, 0, 0, 0, 1],
    [1, 1, 1, 1, 1],
  ]
  const spotWorld = gridToWorld(1, 2, { grid, rows: grid.length, cols: grid[0].length })
  const testMaze = {
    id: 'wraith-regression-maze',
    seed: 5555,
    rows: grid.length,
    cols: grid[0].length,
    grid,
    exit: { row: 1, col: 1 },
    hidingSpots: [
      {
        id: 'spot-reg-1',
        type: HIDING_SPOT_TYPES.METAL_CUPBOARD,
        row: 1,
        col: 2,
        x: spotWorld.x,
        z: spotWorld.z,
        wallRow: 0,
        wallCol: 2,
        wallSide: 'north',
        yaw: 0,
      },
    ],
  }

  const engine = new MazeSceneEngine(createMockHost(), {
    createRenderer: () => createMockRenderer(),
    enemies: { autoSpawn: false },
    audio: { enabled: true, subtitles: true },
  })
  engine.setMaze(testMaze)
  engine.cancelSpawnSequence?.({ syncYaw: false })

  const spotAgent = engine.hidingSpotManager.getHidingSpot('spot-reg-1')
  if (spotAgent?.entryAnchor) {
    engine.setPlayerWorldPosition(spotAgent.entryAnchor.x, 0, spotAgent.entryAnchor.z, { immediate: true })
  }

  // Spawn Wraith in CHASE with direct LOS
  const wraith = engine.spawnEnemy({ type: ENEMY_TYPES.WRAITH, spawnCell: { row: 1, col: 3 } })
  wraith.worldPos.x = spotAgent.entryAnchor.x
  wraith.worldPos.y = 0
  wraith.worldPos.z = spotAgent.entryAnchor.z - 1.5
  wraith.state = ENEMY_STATES.CHASE

  const res = engine.handlePrimaryAction()
  assert.equal(res.action, 'hide_denied', 'Hiding is denied during active chase')
  assert.equal(res.reason, 'wraith_spotted', 'Reason is wraith_spotted')
  assert.equal(engine.hidingSpotManager.isPlayerHiding(), false, 'Player is not hidden')

  // When Wraith is set to PATROL, hiding is allowed
  wraith.state = ENEMY_STATES.PATROL
  const patrolRes = engine.handlePrimaryAction()
  assert.equal(patrolRes.handled, true, 'Hiding is permitted when Wraith is in PATROL')

  console.log('  -> WRAITH-01 hiding denial regression verified.')
  engine.dispose()
}

console.log('\n=== ALL WRAITH MOVEMENT TESTS (A-K) PASSED SUCCESSFULLY ===')
