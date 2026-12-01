// Verification suite for Wraith hiding spot denial and flush mechanics
import assert from 'node:assert/strict'
import { gridToWorld } from '../world/worldCoords.js'
import { MazeSceneEngine } from './MazeSceneEngine.js'
import { ENEMY_STATES, ENEMY_TYPES } from './EnemyAgent.js'
import { HIDING_SPOT_TYPES } from '../mechanics/hidingConfig.js'

console.log('--- Wraith Hiding Denial Acceptance Suite (MAZE-WRAITH-HIDING-DENIAL-002) ---')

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
    id: 'wraith-denial-maze',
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

// Test 1: Hiding succeeds when Wraith is patrolling / unaware
{
  console.log('Test 1: Hiding succeeds when Wraith is in PATROL state...')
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

  // Spawn Wraith away and set patrol
  const wraith = engine.spawnEnemy({ type: ENEMY_TYPES.WRAITH, spawnCell: { row: 2, col: 2 } })
  wraith.state = ENEMY_STATES.PATROL

  const res = engine.handlePrimaryAction()
  assert.equal(res.handled, true, 'Hiding succeeds when Wraith is patrolling')
  console.log('  -> Patrol hiding success verified.')
  engine.dispose()
}

// Test 2: Hiding denied when Wraith is chasing with LOS
{
  console.log('Test 2: Hiding denied when Wraith is actively chasing with line of sight...')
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

  // Spawn Wraith nearby in CHASE state with clear line of sight
  const wraith = engine.spawnEnemy({ type: ENEMY_TYPES.WRAITH, spawnCell: { row: 1, col: 3 } })
  wraith.worldPos.x = spotAgent.entryAnchor.x
  wraith.worldPos.y = 0
  wraith.worldPos.z = spotAgent.entryAnchor.z - 1.5 // close, direct LOS
  wraith.state = ENEMY_STATES.CHASE

  const subtitles = []
  engine.audioEngine?.subscribeSubtitles?.((entry) => {
    if (entry?.text) subtitles.push(entry.text)
  })

  const startX = engine._playerWorldPos.x
  const startZ = engine._playerWorldPos.z
  const res = engine.handlePrimaryAction()

  assert.equal(res.handled, true, 'Action handled (denied)')
  assert.equal(res.action, 'hide_denied', 'Action is hide_denied')
  assert.equal(res.reason, 'wraith_spotted', 'Reason is wraith_spotted')
  assert.equal(engine.hidingSpotManager.isPlayerHiding(), false, 'Player is NOT hiding')
  assert.equal(engine._playerWorldPos.x, startX, 'Player X position did not change')
  assert.equal(engine._playerWorldPos.z, startZ, 'Player Z position did not change (no teleportation/entry side effects)')
  assert.ok(
    subtitles.includes("WRAITH IS NEARBY — YOU CAN'T HIDE!"),
    `Emits denial subtitle (got [${subtitles.join(', ')}])`
  )
  console.log('  -> Wraith chase hiding denial & HUD message verified.')
  engine.dispose()
}

// Test 3: Hiding denied when Wraith is attacking with LOS
{
  console.log('Test 3: Hiding denied when Wraith is actively attacking with line of sight...')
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

  const wraith = engine.spawnEnemy({ type: ENEMY_TYPES.WRAITH, spawnCell: { row: 1, col: 3 } })
  wraith.worldPos.x = spotAgent.entryAnchor.x
  wraith.worldPos.y = 0
  wraith.worldPos.z = spotAgent.entryAnchor.z - 1.5
  wraith.state = ENEMY_STATES.ATTACK

  const subtitles = []
  engine.audioEngine?.subscribeSubtitles?.((entry) => {
    if (entry?.text) subtitles.push(entry.text)
  })

  const res = engine.handlePrimaryAction()
  assert.equal(res.action, 'hide_denied', 'Attack state denies hiding')
  assert.equal(engine.hidingSpotManager.isPlayerHiding(), false, 'Player remains unhidden')
  assert.ok(
    subtitles.includes("WRAITH IS NEARBY — YOU CAN'T HIDE!"),
    'Emits required HUD message on attack denial'
  )
  console.log('  -> Wraith attack hiding denial verified.')
  engine.dispose()
}

// Test 4: Hiding succeeds when Wraith is chasing but behind a wall (no LOS)
{
  console.log('Test 4: Hiding succeeds when Wraith is chasing but occluded by wall (no LOS)...')
  const grid = [
    [1, 1, 1, 1, 1],
    [1, 0, 1, 0, 1], // Wall at (1, 2) blocks LOS between (1, 1) and (1, 3)
    [1, 0, 1, 0, 1],
    [1, 1, 1, 1, 1],
  ]
  const maze = {
    id: 'wraith-denial-los-maze',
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

  // Wraith is in CHASE state at (2, 3) separated by wall at (2, 2)
  const wraith = engine.spawnEnemy({ type: ENEMY_TYPES.WRAITH, spawnCell: { row: 2, col: 3 } })
  wraith.state = ENEMY_STATES.CHASE

  const res = engine.handlePrimaryAction()
  assert.equal(res.handled, true, 'Hiding succeeds when Wraith is chasing but blocked by wall (no LOS)')
  console.log('  -> Wall occlusion bypass / hiding success verified.')
  engine.dispose()
}

console.log('\n=== ALL WRAITH HIDING DENIAL TESTS PASSED ===')
