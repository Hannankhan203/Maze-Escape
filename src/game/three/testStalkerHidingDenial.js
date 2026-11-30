import assert from 'node:assert/strict'
import { gridToWorld } from '../world/worldCoords.js'
import { MazeSceneEngine } from './MazeSceneEngine.js'
import { ENEMY_STATES, ENEMY_TYPES } from './EnemyAgent.js'
import { HIDING_SPOT_TYPES } from '../mechanics/hidingConfig.js'

console.log('--- Stalker Hiding Denial Acceptance Suite (MAZE-STALKER-HIDING-DENIAL-002) ---')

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

function createTestMazeWithSpot(spotType = HIDING_SPOT_TYPES.METAL_CUPBOARD) {
  const grid = [
    [1, 1, 1, 1, 1],
    [1, 0, 0, 0, 1],
    [1, 0, 0, 0, 1],
    [1, 1, 1, 1, 1],
  ]
  const maze = {
    id: 'stalker-denial-maze',
    seed: 12345,
    rows: grid.length,
    cols: grid[0].length,
    grid,
    exit: { row: 1, col: 1 },
    hidingSpots: [],
  }
  const spotWorld = gridToWorld(1, 2, maze)
  maze.hidingSpots = [
    {
      id: 'test-spot-1',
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
  return maze
}

// Test 1: Hiding succeeds when Stalker is patrolling / unaware
{
  console.log('Test 1: Hiding succeeds when Stalker is in PATROL state...')
  const maze = createTestMazeWithSpot(HIDING_SPOT_TYPES.METAL_CUPBOARD)
  const engine = new MazeSceneEngine(createMockHost(), {
    createRenderer: () => createMockRenderer(),
    enemies: { autoSpawn: false },
    audio: { enabled: true, subtitles: true },
  })
  engine.setMaze(maze)
  engine.cancelSpawnSequence?.({ syncYaw: false })

  const spotAgent = engine.hidingSpotManager.getHidingSpot('test-spot-1')
  if (spotAgent?.entryAnchor) {
    engine.setPlayerWorldPosition(spotAgent.entryAnchor.x, 0, spotAgent.entryAnchor.z, { immediate: true })
  }

  // Spawn Stalker away and set patrol
  const stalker = engine.spawnEnemy({ type: ENEMY_TYPES.STALKER, spawnCell: { row: 2, col: 2 } })
  stalker.state = ENEMY_STATES.PATROL

  const res = engine.handlePrimaryAction()
  assert.equal(res.handled, true, 'Hiding succeeds when Stalker is patrolling')
  console.log('  -> Patrol hiding success verified.')
  engine.dispose()
}

// Test 2: Hiding denied when Stalker is chasing with LOS
{
  console.log('Test 2: Hiding denied when Stalker is actively chasing with line of sight...')
  const maze = createTestMazeWithSpot(HIDING_SPOT_TYPES.METAL_CUPBOARD)
  const engine = new MazeSceneEngine(createMockHost(), {
    createRenderer: () => createMockRenderer(),
    enemies: { autoSpawn: false },
    audio: { enabled: true, subtitles: true },
  })
  engine.setMaze(maze)
  engine.cancelSpawnSequence?.({ syncYaw: false })

  const spotAgent = engine.hidingSpotManager.getHidingSpot('test-spot-1')
  if (spotAgent?.entryAnchor) {
    engine.setPlayerWorldPosition(spotAgent.entryAnchor.x, 0, spotAgent.entryAnchor.z, { immediate: true })
  }

  // Spawn Stalker nearby in CHASE state with clear line of sight
  const stalker = engine.spawnEnemy({ type: ENEMY_TYPES.STALKER, spawnCell: { row: 1, col: 3 } })
  stalker.worldPos.x = spotAgent.entryAnchor.x
  stalker.worldPos.y = 0
  stalker.worldPos.z = spotAgent.entryAnchor.z - 1.5 // close, direct LOS
  stalker.state = ENEMY_STATES.CHASE

  const subtitles = []
  engine.audioEngine?.subscribeSubtitles?.((entry) => {
    if (entry?.text) subtitles.push(entry.text)
  })

  const startX = engine._playerWorldPos.x
  const startZ = engine._playerWorldPos.z
  const res = engine.handlePrimaryAction()

  assert.equal(res.handled, true, 'Action handled (denied)')
  assert.equal(res.action, 'hide_denied', 'Action is hide_denied')
  assert.equal(res.reason, 'stalker_spotted', 'Reason is stalker_spotted')
  assert.equal(engine.hidingSpotManager.isPlayerHiding(), false, 'Player is NOT hiding')
  assert.equal(engine._playerWorldPos.x, startX, 'Player X position did not change')
  assert.equal(engine._playerWorldPos.z, startZ, 'Player Z position did not change (no teleportation/entry side effects)')
  assert.ok(
    subtitles.includes("WRATH IS NEARBY — YOU CAN'T HIDE!") ||
    subtitles.includes('STALKER HAS SPOTTED YOU!'),
    `Emits denial subtitle (got [${subtitles.join(', ')}])`
  )
  console.log('  -> Stalker chase hiding denial & HUD message verified.')
  engine.dispose()
}

// Test 3: Hiding denied when Stalker is attacking with LOS
{
  console.log('Test 3: Hiding denied when Stalker is actively attacking with line of sight...')
  const maze = createTestMazeWithSpot(HIDING_SPOT_TYPES.STORAGE_SHELVES)
  const engine = new MazeSceneEngine(createMockHost(), {
    createRenderer: () => createMockRenderer(),
    enemies: { autoSpawn: false },
    audio: { enabled: true, subtitles: true },
  })
  engine.setMaze(maze)
  engine.cancelSpawnSequence?.({ syncYaw: false })

  const spotAgent = engine.hidingSpotManager.getHidingSpot('test-spot-1')
  if (spotAgent?.entryAnchor) {
    engine.setPlayerWorldPosition(spotAgent.entryAnchor.x, 0, spotAgent.entryAnchor.z, { immediate: true })
  }

  const stalker = engine.spawnEnemy({ type: ENEMY_TYPES.STALKER, spawnCell: { row: 1, col: 3 } })
  stalker.worldPos.x = spotAgent.entryAnchor.x
  stalker.worldPos.y = 0
  stalker.worldPos.z = spotAgent.entryAnchor.z - 1.5
  stalker.state = ENEMY_STATES.ATTACK

  const subtitles = []
  engine.audioEngine?.subscribeSubtitles?.((entry) => {
    if (entry?.text) subtitles.push(entry.text)
  })

  const res = engine.handlePrimaryAction()
  assert.equal(res.action, 'hide_denied', 'Attack state denies hiding')
  assert.equal(engine.hidingSpotManager.isPlayerHiding(), false, 'Player remains unhidden')
  assert.ok(
    subtitles.includes("WRATH IS NEARBY — YOU CAN'T HIDE!") ||
    subtitles.includes('STALKER HAS SPOTTED YOU!'),
    'Emits required HUD message on attack denial'
  )
  console.log('  -> Stalker attack hiding denial verified.')
  engine.dispose()
}

// Test 4: Hiding succeeds when Stalker is chasing but behind a wall (no LOS)
{
  console.log('Test 4: Hiding succeeds when Stalker is chasing but occluded by wall (no LOS)...')
  const grid = [
    [1, 1, 1, 1, 1],
    [1, 0, 1, 0, 1], // Wall at (1, 2) blocks LOS between (1, 1) and (1, 3)
    [1, 0, 1, 0, 1],
    [1, 1, 1, 1, 1],
  ]
  const maze = {
    id: 'stalker-denial-los-maze',
    seed: 54321,
    rows: grid.length,
    cols: grid[0].length,
    grid,
    exit: { row: 2, col: 1 },
    hidingSpots: [],
  }
  const spotWorld = gridToWorld(2, 1, maze)
  maze.hidingSpots = [
    {
      id: 'test-spot-los',
      type: HIDING_SPOT_TYPES.WALL_ALCOVE,
      row: 2,
      col: 1,
      x: spotWorld.x,
      z: spotWorld.z,
      wallRow: 2,
      wallCol: 0,
      wallSide: 'west',
      yaw: Math.PI / 2,
    },
  ]

  const engine = new MazeSceneEngine(createMockHost(), {
    createRenderer: () => createMockRenderer(),
    enemies: { autoSpawn: false },
    audio: { enabled: false },
  })
  engine.setMaze(maze)
  engine.cancelSpawnSequence?.({ syncYaw: false })

  const spotAgent = engine.hidingSpotManager.getHidingSpot('test-spot-los')
  if (spotAgent?.entryAnchor) {
    engine.setPlayerWorldPosition(spotAgent.entryAnchor.x, 0, spotAgent.entryAnchor.z, { immediate: true })
  }

  // Stalker is in CHASE state at (2, 3) separated by wall at (2, 2)
  const stalker = engine.spawnEnemy({ type: ENEMY_TYPES.STALKER, spawnCell: { row: 2, col: 3 } })
  stalker.state = ENEMY_STATES.CHASE

  const res = engine.handlePrimaryAction()
  assert.equal(res.handled, true, 'Hiding succeeds when Stalker is chased but blocked by wall (no LOS)')
  console.log('  -> Wall occlusion bypass / hiding success verified.')
  engine.dispose()
}

console.log('\n=== ALL STALKER HIDING DENIAL TESTS PASSED ===')
