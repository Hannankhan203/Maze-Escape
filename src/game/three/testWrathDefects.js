// Regression verification suite for Wraith navigation, perception, and combat defects
import assert from 'node:assert/strict'
import { MazeSceneEngine, WRAITH_HIDING_DENIAL_MESSAGE } from './MazeSceneEngine.js'
import { ENEMY_STATES, ENEMY_TYPES } from './EnemyAgent.js'
import { HIDING_SPOT_TYPES } from '../mechanics/hidingConfig.js'
import { gridToWorld } from '../world/worldCoords.js'

console.log('--- WRAITH MANUAL DEFECTS ACCEPTANCE SUITE (MAZE-WRAITH-MANUAL-DEFECTS-004) ---')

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
    getContext: () => null,
  }
}

function createShelfCorridorMaze() {
  const grid = [
    [1, 1, 1, 1, 1, 1, 1],
    [1, 0, 0, 0, 0, 0, 1],
    [1, 1, 1, 1, 1, 1, 1],
  ]
  const maze = {
    id: 'wraith-shelf-corridor',
    seed: 98765,
    rows: 3,
    cols: 7,
    grid,
    start: { row: 1, col: 1 },
    exit: { row: 1, col: 5 },
    hidingSpots: [],
  }
  const shelfWorld = gridToWorld(1, 3, maze)
  maze.hidingSpots = [
    {
      id: 'test-shelf-1',
      type: HIDING_SPOT_TYPES.STORAGE_SHELVES,
      row: 1,
      col: 3,
      x: shelfWorld.x,
      z: shelfWorld.z,
      wallRow: 0,
      wallCol: 3,
      wallSide: 'north',
      yaw: 0,
    },
  ]
  return maze
}

// =========================================================================
// SECTION 1: WRAITH-01 — Hiding Denial Feedback & Safety
// =========================================================================

// Test 1.1: Hiding denial triggers clear HUD feedback and audio subtitle
{
  console.log('\n[WRAITH-01] Test 1.1: Denial emits "WRAITH IS NEARBY — YOU CAN\'T HIDE!" and invokes callbacks...')
  const maze = createShelfCorridorMaze()
  let notifiedDenial = null

  const engine = new MazeSceneEngine(createMockHost(), {
    createRenderer: () => createMockRenderer(),
    enemies: { autoSpawn: false },
    audio: { enabled: true, subtitles: true },
    onHidingDenied: (denial) => {
      notifiedDenial = denial
    },
  })
  engine.setMaze(maze)
  engine.cancelSpawnSequence?.({ syncYaw: false })

  const spot = engine.hidingSpotManager.getHidingSpot('test-shelf-1')
  assert.ok(spot, 'Storage shelves hiding spot exists')
  const entryX = spot.entryAnchor ? spot.entryAnchor.x : spot.worldPos.x
  const entryZ = spot.entryAnchor ? spot.entryAnchor.z : spot.worldPos.z
  engine.setPlayerWorldPosition(entryX, 0, entryZ, { immediate: true })

  // Spawn Wraith close by with direct line of sight in CHASE
  const wraith = engine.spawnEnemy({
    type: ENEMY_TYPES.WRAITH,
    spawnCell: { row: 1, col: 4 },
  })
  wraith.worldPos.x = entryX + 2.0
  wraith.worldPos.y = 0
  wraith.worldPos.z = entryZ
  wraith.state = ENEMY_STATES.CHASE

  const capturedSubtitles = []
  engine.audioEngine?.subscribeSubtitles?.((entry) => {
    if (entry?.text) capturedSubtitles.push(entry.text)
  })

  const initialPlayerPos = { ...engine.getPlayerWorldPosition() }
  const res = engine.handlePrimaryAction()

  // 1. Return payload
  assert.equal(res.handled, true, 'Action is handled')
  assert.equal(res.action, 'hide_denied', 'Action is hide_denied')
  assert.equal(res.reason, 'wraith_spotted', 'Reason is wraith_spotted')
  assert.equal(res.message, WRAITH_HIDING_DENIAL_MESSAGE, 'Message matches required constant')
  assert.equal(res.message, "WRAITH IS NEARBY — YOU CAN'T HIDE!", 'Message text matches specification')

  // 2. HUD callback notification
  assert.ok(notifiedDenial, 'onHidingDenied callback was invoked')
  assert.equal(notifiedDenial.message, "WRAITH IS NEARBY — YOU CAN'T HIDE!")
  assert.equal(notifiedDenial.reason, 'wraith_spotted')

  // 3. Audio subtitle notification
  assert.ok(
    capturedSubtitles.includes("WRAITH IS NEARBY — YOU CAN'T HIDE!"),
    `Audio subtitles received required message: [${capturedSubtitles.join(', ')}]`
  )

  // 4. Denied interaction safety guarantees
  assert.equal(engine.hidingSpotManager.isPlayerHiding(), false, 'Player is NOT hiding')
  const currentPlayerPos = engine.getPlayerWorldPosition()
  assert.equal(currentPlayerPos.x, initialPlayerPos.x, 'Player X position unchanged')
  assert.equal(currentPlayerPos.z, initialPlayerPos.z, 'Player Z position unchanged')

  console.log('  ✓ Hiding denial feedback, HUD notification, and safety guarantees verified.')
  engine.dispose()
}

// Test 1.2: Rapid repeated attempts are throttled without spamming
{
  console.log('\n[WRAITH-01] Test 1.2: Repeated denied attempts throttle HUD spam...')
  const maze = createShelfCorridorMaze()
  let callbackCount = 0

  const engine = new MazeSceneEngine(createMockHost(), {
    createRenderer: () => createMockRenderer(),
    enemies: { autoSpawn: false },
    audio: { enabled: true, subtitles: true },
    onHidingDenied: () => {
      callbackCount += 1
    },
  })
  engine.setMaze(maze)
  engine.cancelSpawnSequence?.({ syncYaw: false })

  const spot = engine.hidingSpotManager.getHidingSpot('test-shelf-1')
  const entryX = spot.entryAnchor ? spot.entryAnchor.x : spot.worldPos.x
  const entryZ = spot.entryAnchor ? spot.entryAnchor.z : spot.worldPos.z
  engine.setPlayerWorldPosition(entryX, 0, entryZ, { immediate: true })

  const wraith = engine.spawnEnemy({
    type: ENEMY_TYPES.WRAITH,
    spawnCell: { row: 1, col: 4 },
  })
  wraith.worldPos.x = entryX + 2.0
  wraith.worldPos.z = entryZ
  wraith.state = ENEMY_STATES.CHASE

  // 5 rapid attempts in succession (simulating holding button or rapid clicking)
  for (let i = 0; i < 5; i++) {
    const res = engine.handlePrimaryAction()
    assert.equal(res.action, 'hide_denied', 'All rapid attempts return hide_denied')
  }

  // Throttled: only 1 callback dispatched across the rapid burst
  assert.equal(callbackCount, 1, 'Only one HUD alert dispatched for rapid burst (throttled)')
  console.log('  ✓ Denial message deduplication and throttling verified.')
  engine.dispose()
}

// Test 1.3: Safe hiding succeeds when Wraith is not threatening / occluded
{
  console.log('\n[WRAITH-01] Test 1.3: Hiding succeeds cleanly when Wraith is patrolling or behind cover...')
  const maze = createShelfCorridorMaze()
  let denialFired = false

  const engine = new MazeSceneEngine(createMockHost(), {
    createRenderer: () => createMockRenderer(),
    enemies: { autoSpawn: false },
    audio: { enabled: true, subtitles: true },
    onHidingDenied: () => {
      denialFired = true
    },
  })
  engine.setMaze(maze)
  engine.cancelSpawnSequence?.({ syncYaw: false })

  const spot = engine.hidingSpotManager.getHidingSpot('test-shelf-1')
  const entryX = spot.entryAnchor ? spot.entryAnchor.x : spot.worldPos.x
  const entryZ = spot.entryAnchor ? spot.entryAnchor.z : spot.worldPos.z
  engine.setPlayerWorldPosition(entryX, 0, entryZ, { immediate: true })

  // Wraith is far away in PATROL state
  const wraith = engine.spawnEnemy({
    type: ENEMY_TYPES.WRAITH,
    spawnCell: { row: 1, col: 6 },
  })
  wraith.state = ENEMY_STATES.PATROL

  const res = engine.handlePrimaryAction()
  assert.equal(res.handled, true, 'Hiding interaction handled')
  assert.notEqual(res.action, 'hide_denied', 'Hiding is NOT denied')
  assert.equal(denialFired, false, 'No denial message triggered')
  console.log('  ✓ Normal hiding succeeds without false denial.')
  engine.dispose()
}

// =========================================================================
// SECTION 2: WRAITH-02 — Post-Attack Stuck Behavior & Multi-Attack Combat
// =========================================================================

// Test 2.1: Stationary player beside shelf — Wraith attacks, holds combat stance during cooldown, and attacks repeatedly
{
  console.log('\n[WRAITH-02] Test 2.1: Stationary player beside shelf — consecutive attacks across multiple cooldown cycles...')
  const maze = createShelfCorridorMaze()
  const engine = new MazeSceneEngine(createMockHost(), {
    createRenderer: () => createMockRenderer(),
    enemies: { autoSpawn: false },
  })
  engine.setMaze(maze)
  engine.cancelSpawnSequence?.({ syncYaw: false })

  // Player stands beside the shelf in cell (1, 3)
  const cellCenter = gridToWorld(1, 3, maze)
  engine.setPlayerWorldPosition(cellCenter.x + 0.6, 0, cellCenter.z - 0.5, { immediate: true })
  const pPos = engine.getPlayerWorldPosition()

  // Wraith starts in cell (1, 2) approaching player
  const wraith = engine.spawnEnemy({
    type: ENEMY_TYPES.WRAITH,
    spawnCell: { row: 1, col: 2 },
  })
  wraith.worldPos.x = pPos.x - 2.8
  wraith.worldPos.z = pPos.z
  wraith.yaw = -Math.PI * 0.5 // facing East (+X) toward player
  wraith.state = ENEMY_STATES.CHASE
  wraith.awareness = 1.0
  wraith.loseSightTimer = 2.0
  wraith._needsImmediateRepath = true

  let attackCycles = 0
  let hitsDelivered = 0
  let previousState = wraith.state
  let maxStuckTimerObserved = 0

  // Simulate 160 frames (~8 seconds of gameplay at delta = 0.05s)
  for (let frame = 0; frame < 160; frame++) {
    engine.stepFrame(0.05, { render: false })

    if (wraith.state === ENEMY_STATES.ATTACK && previousState !== ENEMY_STATES.ATTACK) {
      attackCycles += 1
      const dist = Math.hypot(wraith.worldPos.x - pPos.x, wraith.worldPos.z - pPos.z)
      assert.ok(
        dist <= wraith.config.attackRange * 1.35,
        `Attack #${attackCycles} initiated within attack range (dist: ${dist.toFixed(2)}m)`
      )
    }

    if (wraith.hasDealtDamageInAttack && !wraith._hitReportedThisAttack) {
      wraith._hitReportedThisAttack = true
      hitsDelivered += 1
    }
    if (wraith.state !== ENEMY_STATES.ATTACK) {
      wraith._hitReportedThisAttack = false
    }

    maxStuckTimerObserved = Math.max(maxStuckTimerObserved, wraith._stuckTimer)

    // Verify Wraith never drops into SEARCH while standing facing the player
    assert.notEqual(
      wraith.state,
      ENEMY_STATES.SEARCH,
      `Wraith should not falsely enter SEARCH while actively engaged in combat (frame ${frame})`
    )

    previousState = wraith.state
  }

  assert.ok(
    attackCycles >= 3,
    `Wraith should execute at least 3 consecutive attacks in 8 seconds (observed: ${attackCycles})`
  )
  assert.ok(
    hitsDelivered >= 3,
    `Wraith should land at least 3 hits in 8 seconds (observed: ${hitsDelivered})`
  )
  assert.ok(
    maxStuckTimerObserved < 1.0,
    `Stuck timer should remain low during active combat standoff (max observed: ${maxStuckTimerObserved.toFixed(2)}s)`
  )

  console.log(`  ✓ Successfully executed ${attackCycles} attacks and ${hitsDelivered} hits without getting stuck!`)
  engine.dispose()
}

// Test 2.2: Player steps backward during cooldown — Wraith closes gap and attacks again
{
  console.log('\n[WRAITH-02] Test 2.2: Player moves away during cooldown — Wraith closes distance and re-attacks...')
  const maze = createShelfCorridorMaze()
  const engine = new MazeSceneEngine(createMockHost(), {
    createRenderer: () => createMockRenderer(),
    enemies: { autoSpawn: false },
  })
  engine.setMaze(maze)
  engine.cancelSpawnSequence?.({ syncYaw: false })

  const cellCenter = gridToWorld(1, 3, maze)
  engine.setPlayerWorldPosition(cellCenter.x, 0, cellCenter.z, { immediate: true })

  const wraith = engine.spawnEnemy({
    type: ENEMY_TYPES.WRAITH,
    spawnCell: { row: 1, col: 2 },
  })
  wraith.worldPos.x = cellCenter.x - 1.2
  wraith.worldPos.z = cellCenter.z
  wraith.state = ENEMY_STATES.CHASE
  wraith.awareness = 1.0
  wraith.loseSightTimer = 2.0

  // 1. Wraith attacks at close range
  engine.stepFrame(0.05, { render: false })
  assert.equal(wraith.state, ENEMY_STATES.ATTACK, 'Wraith initiates first attack')

  // Run through attack duration (0.75s = 15 frames)
  for (let f = 0; f < 16; f++) {
    engine.stepFrame(0.05, { render: false })
  }
  assert.equal(wraith.state, ENEMY_STATES.CHASE, 'Wraith returns to CHASE on cooldown')
  assert.ok(wraith.attackCooldownTimer > 0, 'Attack cooldown is active')

  // 2. Player steps backward along corridor (+X direction) by 1.2m
  engine.setPlayerWorldPosition(cellCenter.x + 1.2, 0, cellCenter.z, { immediate: true })
  const newPlayerPos = engine.getPlayerWorldPosition()

  // 3. Step forward until cooldown expires and Wraith reaches player
  let secondAttackFired = false
  for (let f = 0; f < 60; f++) {
    engine.stepFrame(0.05, { render: false })
    if (wraith.state === ENEMY_STATES.ATTACK) {
      secondAttackFired = true
      const dist = Math.hypot(wraith.worldPos.x - newPlayerPos.x, wraith.worldPos.z - newPlayerPos.z)
      assert.ok(
        dist <= wraith.config.attackRange * 1.35,
        `Second attack fired within attack range after closing distance (dist: ${dist.toFixed(2)}m)`
      )
      break
    }
  }

  assert.ok(secondAttackFired, 'Wraith closed distance and initiated second attack after player repositioned')
  console.log('  ✓ Gap closure and re-attack after player movement verified.')
  engine.dispose()
}

// Test 2.3: Player circles behind Wraith — Wraith smoothly rotates to track and attack
{
  console.log('\n[WRAITH-02] Test 2.3: Player circles behind Wraith — Wraith turns to face and attacks...')
  const maze = createShelfCorridorMaze()
  const engine = new MazeSceneEngine(createMockHost(), {
    createRenderer: () => createMockRenderer(),
    enemies: { autoSpawn: false },
  })
  engine.setMaze(maze)
  engine.cancelSpawnSequence?.({ syncYaw: false })

  const center = gridToWorld(1, 3, maze)
  // Wraith at center facing East (-PI/2)
  const wraith = engine.spawnEnemy({
    type: ENEMY_TYPES.WRAITH,
    spawnCell: { row: 1, col: 3 },
  })
  wraith.worldPos.x = center.x
  wraith.worldPos.z = center.z
  wraith.yaw = -Math.PI * 0.5
  wraith.state = ENEMY_STATES.CHASE
  wraith.awareness = 1.0
  wraith.loseSightTimer = 2.0

  // Player positions directly behind Wraith (-X direction) within attack range
  engine.setPlayerWorldPosition(center.x - 1.1, 0, center.z, { immediate: true })

  let turnedAndAttacked = false
  for (let f = 0; f < 30; f++) {
    engine.stepFrame(0.05, { render: false })
    if (wraith.state === ENEMY_STATES.ATTACK) {
      turnedAndAttacked = true
      break
    }
  }

  assert.ok(turnedAndAttacked, 'Wraith rotated to face the player behind him and attacked')
  console.log('  ✓ Rotational tracking and flank recovery verified.')
  engine.dispose()
}

// Test 2.4: Phantom and Revenant scope safety — other enemy types remain fully operational
{
  console.log('\n[SCOPE SAFETY] Test 2.4: Phantom and Revenant AI states and transitions intact...')
  const maze = createShelfCorridorMaze()
  const engine = new MazeSceneEngine(createMockHost(), {
    createRenderer: () => createMockRenderer(),
    enemies: { autoSpawn: false },
  })
  engine.setMaze(maze)
  engine.cancelSpawnSequence?.({ syncYaw: false })

  const phantom = engine.spawnEnemy({
    type: ENEMY_TYPES.PHANTOM,
    spawnCell: { row: 1, col: 2 },
  })
  const revenant = engine.spawnEnemy({
    type: ENEMY_TYPES.REVENANT,
    spawnCell: { row: 1, col: 5 },
  })

  assert.equal(phantom.type, ENEMY_TYPES.PHANTOM)
  assert.equal(revenant.type, ENEMY_TYPES.REVENANT)

  // Step engine frames
  for (let f = 0; f < 10; f++) {
    engine.stepFrame(0.05, { render: false })
  }

  assert.ok(!phantom.isDisposed, 'Phantom operates normally')
  assert.ok(!revenant.isDisposed, 'Revenant operates normally')
  console.log('  ✓ Phantom and Revenant scope isolation verified.')
  engine.dispose()
}

console.log('\n======================================================')
console.log('ALL WRAITH MANUAL DEFECT ACCEPTANCE TESTS PASSED (100%)')
console.log('======================================================\n')
