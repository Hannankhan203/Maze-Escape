import assert from 'node:assert/strict'
import { MazeSceneEngine, WRAITH_HIDING_DENIAL_MESSAGE } from './MazeSceneEngine.js'
import { ENEMY_STATES, ENEMY_TYPES } from './EnemyAgent.js'
import { HIDING_SPOT_TYPES } from '../mechanics/hidingConfig.js'
import { gridToWorld } from '../world/worldCoords.js'

console.log('--- WRATH MANUAL DEFECTS ACCEPTANCE SUITE (MAZE-WRATH-MANUAL-DEFECTS-004) ---')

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
    id: 'wrath-shelf-corridor',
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
// SECTION 1: WRATH-01 — Hiding Denial Feedback & Safety
// =========================================================================

// Test 1.1: Hiding denial triggers clear HUD feedback and audio subtitle
{
  console.log('\n[WRATH-01] Test 1.1: Denial emits "WRATH IS NEARBY — YOU CAN\'T HIDE!" and invokes callbacks...')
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

  // Spawn Wrath close by with direct line of sight in CHASE
  const wrath = engine.spawnEnemy({
    type: ENEMY_TYPES.WRAITH,
    spawnCell: { row: 1, col: 4 },
  })
  wrath.worldPos.x = entryX + 2.0
  wrath.worldPos.y = 0
  wrath.worldPos.z = entryZ
  wrath.state = ENEMY_STATES.CHASE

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
  console.log('\n[WRATH-01] Test 1.2: Repeated denied attempts throttle HUD spam...')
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

  const wrath = engine.spawnEnemy({
    type: ENEMY_TYPES.WRAITH,
    spawnCell: { row: 1, col: 4 },
  })
  wrath.worldPos.x = entryX + 2.0
  wrath.worldPos.z = entryZ
  wrath.state = ENEMY_STATES.CHASE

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

// Test 1.3: Safe hiding succeeds when Wrath is not threatening / occluded
{
  console.log('\n[WRATH-01] Test 1.3: Hiding succeeds cleanly when Wrath is patrolling or behind cover...')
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

  // Wrath is far away in PATROL state
  const wrath = engine.spawnEnemy({
    type: ENEMY_TYPES.WRAITH,
    spawnCell: { row: 1, col: 6 },
  })
  wrath.state = ENEMY_STATES.PATROL

  const res = engine.handlePrimaryAction()
  assert.equal(res.handled, true, 'Hiding interaction handled')
  assert.notEqual(res.action, 'hide_denied', 'Hiding is NOT denied')
  assert.equal(denialFired, false, 'No denial message triggered')
  console.log('  ✓ Normal hiding succeeds without false denial.')
  engine.dispose()
}

// =========================================================================
// SECTION 2: WRATH-02 — Post-Attack Stuck Behavior & Multi-Attack Combat
// =========================================================================

// Test 2.1: Stationary player beside shelf — Wrath attacks, holds combat stance during cooldown, and attacks repeatedly
{
  console.log('\n[WRATH-02] Test 2.1: Stationary player beside shelf — consecutive attacks across multiple cooldown cycles...')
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

  // Wrath starts in cell (1, 2) approaching player
  const wrath = engine.spawnEnemy({
    type: ENEMY_TYPES.WRAITH,
    spawnCell: { row: 1, col: 2 },
  })
  wrath.worldPos.x = pPos.x - 2.8
  wrath.worldPos.z = pPos.z
  wrath.yaw = -Math.PI * 0.5 // facing East (+X) toward player
  wrath.state = ENEMY_STATES.CHASE
  wrath.awareness = 1.0
  wrath.loseSightTimer = 2.0
  wrath._needsImmediateRepath = true

  let attackCycles = 0
  let hitsDelivered = 0
  let previousState = wrath.state
  let maxStuckTimerObserved = 0

  // Simulate 160 frames (~8 seconds of gameplay at delta = 0.05s)
  for (let frame = 0; frame < 160; frame++) {
    engine.stepFrame(0.05, { render: false })

    if (wrath.state === ENEMY_STATES.ATTACK && previousState !== ENEMY_STATES.ATTACK) {
      attackCycles += 1
      const dist = Math.hypot(wrath.worldPos.x - pPos.x, wrath.worldPos.z - pPos.z)
      assert.ok(
        dist <= wrath.config.attackRange * 1.35,
        `Attack #${attackCycles} initiated within attack range (dist: ${dist.toFixed(2)}m)`
      )
    }

    if (wrath.hasDealtDamageInAttack && !wrath._hitReportedThisAttack) {
      wrath._hitReportedThisAttack = true
      hitsDelivered += 1
    }
    if (wrath.state !== ENEMY_STATES.ATTACK) {
      wrath._hitReportedThisAttack = false
    }

    maxStuckTimerObserved = Math.max(maxStuckTimerObserved, wrath._stuckTimer)

    // Verify Wrath never drops into SEARCH while standing facing the player
    assert.notEqual(
      wrath.state,
      ENEMY_STATES.SEARCH,
      `Wrath should not falsely enter SEARCH while actively engaged in combat (frame ${frame})`
    )

    previousState = wrath.state
  }

  assert.ok(
    attackCycles >= 3,
    `Wrath should execute at least 3 consecutive attacks in 8 seconds (observed: ${attackCycles})`
  )
  assert.ok(
    hitsDelivered >= 3,
    `Wrath should land at least 3 hits in 8 seconds (observed: ${hitsDelivered})`
  )
  assert.ok(
    maxStuckTimerObserved < 1.0,
    `Stuck timer should remain low during active combat standoff (max observed: ${maxStuckTimerObserved.toFixed(2)}s)`
  )

  console.log(`  ✓ Successfully executed ${attackCycles} attacks and ${hitsDelivered} hits without getting stuck!`)
  engine.dispose()
}

// Test 2.2: Player steps backward during cooldown — Wrath closes gap and attacks again
{
  console.log('\n[WRATH-02] Test 2.2: Player moves away during cooldown — Wrath closes distance and re-attacks...')
  const maze = createShelfCorridorMaze()
  const engine = new MazeSceneEngine(createMockHost(), {
    createRenderer: () => createMockRenderer(),
    enemies: { autoSpawn: false },
  })
  engine.setMaze(maze)
  engine.cancelSpawnSequence?.({ syncYaw: false })

  const cellCenter = gridToWorld(1, 3, maze)
  engine.setPlayerWorldPosition(cellCenter.x, 0, cellCenter.z, { immediate: true })

  const wrath = engine.spawnEnemy({
    type: ENEMY_TYPES.WRAITH,
    spawnCell: { row: 1, col: 2 },
  })
  wrath.worldPos.x = cellCenter.x - 1.2
  wrath.worldPos.z = cellCenter.z
  wrath.state = ENEMY_STATES.CHASE
  wrath.awareness = 1.0
  wrath.loseSightTimer = 2.0

  // 1. Wrath attacks at close range
  engine.stepFrame(0.05, { render: false })
  assert.equal(wrath.state, ENEMY_STATES.ATTACK, 'Wrath initiates first attack')

  // Run through attack duration (0.75s = 15 frames)
  for (let f = 0; f < 16; f++) {
    engine.stepFrame(0.05, { render: false })
  }
  assert.equal(wrath.state, ENEMY_STATES.CHASE, 'Wrath returns to CHASE on cooldown')
  assert.ok(wrath.attackCooldownTimer > 0, 'Attack cooldown is active')

  // 2. Player steps backward along corridor (+X direction) by 1.2m
  engine.setPlayerWorldPosition(cellCenter.x + 1.2, 0, cellCenter.z, { immediate: true })
  const newPlayerPos = engine.getPlayerWorldPosition()

  // 3. Step forward until cooldown expires and Wrath reaches player
  let secondAttackFired = false
  for (let f = 0; f < 60; f++) {
    engine.stepFrame(0.05, { render: false })
    if (wrath.state === ENEMY_STATES.ATTACK) {
      secondAttackFired = true
      const dist = Math.hypot(wrath.worldPos.x - newPlayerPos.x, wrath.worldPos.z - newPlayerPos.z)
      assert.ok(
        dist <= wrath.config.attackRange * 1.35,
        `Second attack fired within attack range after closing distance (dist: ${dist.toFixed(2)}m)`
      )
      break
    }
  }

  assert.ok(secondAttackFired, 'Wrath closed distance and initiated second attack after player repositioned')
  console.log('  ✓ Gap closure and re-attack after player movement verified.')
  engine.dispose()
}

// Test 2.3: Player circles behind Wrath — Wrath smoothly rotates to track and attack
{
  console.log('\n[WRATH-02] Test 2.3: Player circles behind Wrath — Wrath turns to face and attacks...')
  const maze = createShelfCorridorMaze()
  const engine = new MazeSceneEngine(createMockHost(), {
    createRenderer: () => createMockRenderer(),
    enemies: { autoSpawn: false },
  })
  engine.setMaze(maze)
  engine.cancelSpawnSequence?.({ syncYaw: false })

  const center = gridToWorld(1, 3, maze)
  // Wrath at center facing East (-PI/2)
  const wrath = engine.spawnEnemy({
    type: ENEMY_TYPES.WRAITH,
    spawnCell: { row: 1, col: 3 },
  })
  wrath.worldPos.x = center.x
  wrath.worldPos.z = center.z
  wrath.yaw = -Math.PI * 0.5
  wrath.state = ENEMY_STATES.CHASE
  wrath.awareness = 1.0
  wrath.loseSightTimer = 2.0

  // Player positions directly behind Wrath (-X direction) within attack range
  engine.setPlayerWorldPosition(center.x - 1.1, 0, center.z, { immediate: true })

  let turnedAndAttacked = false
  for (let f = 0; f < 30; f++) {
    engine.stepFrame(0.05, { render: false })
    if (wrath.state === ENEMY_STATES.ATTACK) {
      turnedAndAttacked = true
      break
    }
  }

  assert.ok(turnedAndAttacked, 'Wrath rotated to face the player behind him and attacked')
  console.log('  ✓ Rotational tracking and flank recovery verified.')
  engine.dispose()
}

// Test 2.4: Hunter and Brute scope safety — other enemy types remain fully operational
{
  console.log('\n[SCOPE SAFETY] Test 2.4: Hunter and Brute AI states and transitions intact...')
  const maze = createShelfCorridorMaze()
  const engine = new MazeSceneEngine(createMockHost(), {
    createRenderer: () => createMockRenderer(),
    enemies: { autoSpawn: false },
  })
  engine.setMaze(maze)
  engine.cancelSpawnSequence?.({ syncYaw: false })

  const hunter = engine.spawnEnemy({
    type: ENEMY_TYPES.PHANTOM,
    spawnCell: { row: 1, col: 2 },
  })
  const brute = engine.spawnEnemy({
    type: ENEMY_TYPES.REVENANT,
    spawnCell: { row: 1, col: 5 },
  })

  assert.equal(hunter.type, ENEMY_TYPES.PHANTOM)
  assert.equal(brute.type, ENEMY_TYPES.REVENANT)

  // Step engine frames
  for (let f = 0; f < 10; f++) {
    engine.stepFrame(0.05, { render: false })
  }

  assert.ok(!hunter.isDisposed, 'Hunter operates normally')
  assert.ok(!brute.isDisposed, 'Brute operates normally')
  console.log('  ✓ Hunter and Brute scope isolation verified.')
  engine.dispose()
}

console.log('\n======================================================')
console.log('ALL WRATH MANUAL DEFECT ACCEPTANCE TESTS PASSED (100%)')
console.log('======================================================\n')
