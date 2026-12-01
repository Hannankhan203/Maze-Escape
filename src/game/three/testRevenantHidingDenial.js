// Verification suite for Revenant hiding spot denial and siege interactions
import assert from 'node:assert/strict'
import { gridToWorld } from '../world/worldCoords.js'
import { MazeSceneEngine, REVENANT_HIDING_DENIAL_MESSAGE } from './MazeSceneEngine.js'
import { ENEMY_STATES, ENEMY_TYPES } from './EnemyAgent.js'
import { HIDING_SPOT_TYPES } from '../mechanics/hidingConfig.js'

console.log('--- Revenant Hiding Denial Acceptance Suite ---')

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
    id: 'revenant-denial-maze',
    seed: 54321,
    rows: grid.length,
    cols: grid[0].length,
    grid,
    exit: { row: 1, col: 1 },
    hidingSpots: [],
  }
  const spotWorld = gridToWorld(1, 2, maze)
  maze.hidingSpots = [
    {
      id: 'test-revenant-spot-1',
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

// Test 1: Hiding succeeds when Revenant is patrolling / unaware
{
  console.log('Test 1: Hiding succeeds when Revenant is in PATROL state...')
  const maze = createTestMazeWithSpot(HIDING_SPOT_TYPES.METAL_CUPBOARD)
  const engine = new MazeSceneEngine(createMockHost(), {
    createRenderer: () => createMockRenderer(),
    enemies: { autoSpawn: false },
    audio: { enabled: true, subtitles: true },
  })
  engine.setMaze(maze)
  engine.cancelSpawnSequence?.({ syncYaw: false })

  const spotAgent = engine.hidingSpotManager.getHidingSpot('test-revenant-spot-1')
  if (spotAgent?.entryAnchor) {
    engine.setPlayerWorldPosition(spotAgent.entryAnchor.x, 0, spotAgent.entryAnchor.z, { immediate: true })
  }

  const revenant = engine.spawnEnemy({ type: ENEMY_TYPES.REVENANT, spawnCell: { row: 2, col: 2 } })
  revenant.state = ENEMY_STATES.PATROL

  const res = engine.handlePrimaryAction()
  assert.equal(res.handled, true, 'Hiding succeeds when Revenant is patrolling')
  assert.notEqual(res.action, 'hide_denied', 'No denial triggered')
  console.log('  -> Revenant patrol hiding success verified.')
  engine.dispose()
}

// Test 2: Hiding denied when Revenant is actively chasing with LOS
{
  console.log('Test 2: Hiding denied when Revenant is actively chasing with line of sight...')
  const maze = createTestMazeWithSpot(HIDING_SPOT_TYPES.METAL_CUPBOARD)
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

  const spotAgent = engine.hidingSpotManager.getHidingSpot('test-revenant-spot-1')
  if (spotAgent?.entryAnchor) {
    engine.setPlayerWorldPosition(spotAgent.entryAnchor.x, 0, spotAgent.entryAnchor.z, { immediate: true })
  }
  const initialPos = { ...engine.getPlayerWorldPosition() }

  const revenant = engine.spawnEnemy({ type: ENEMY_TYPES.REVENANT, spawnCell: { row: 2, col: 2 } })
  revenant.worldPos.x = spotAgent.entryAnchor.x + 1.5
  revenant.worldPos.z = spotAgent.entryAnchor.z
  revenant.state = ENEMY_STATES.CHASE

  const res = engine.handlePrimaryAction()
  assert.equal(res.handled, true, 'Hiding action handled')
  assert.equal(res.action, 'hide_denied', 'Action is hide_denied')
  assert.equal(res.reason, 'revenant_spotted', 'Reason is revenant_spotted')
  assert.equal(res.message, REVENANT_HIDING_DENIAL_MESSAGE, 'Message matches required constant')
  assert.equal(res.message, "REVENANT HAS SPOTTED YOU — YOU CAN'T HIDE!", 'Exact HUD message matches specification')

  assert.ok(notifiedDenial, 'onHidingDenied callback invoked')
  assert.equal(notifiedDenial.message, REVENANT_HIDING_DENIAL_MESSAGE)

  // Safety checks
  assert.equal(engine.hidingSpotManager.isPlayerHiding(), false, 'Player is NOT hiding')
  const currentPos = engine.getPlayerWorldPosition()
  assert.equal(currentPos.x, initialPos.x, 'Player X position unchanged')
  assert.equal(currentPos.z, initialPos.z, 'Player Z position unchanged')

  console.log('  -> Revenant active CHASE hiding denial and safety guarantees verified.')
  engine.dispose()
}

// Test 3: Hiding denied when Revenant is in ATTACK state
{
  console.log('Test 3: Hiding denied when Revenant is in ATTACK state...')
  const maze = createTestMazeWithSpot(HIDING_SPOT_TYPES.METAL_CUPBOARD)
  const engine = new MazeSceneEngine(createMockHost(), {
    createRenderer: () => createMockRenderer(),
    enemies: { autoSpawn: false },
    audio: { enabled: true, subtitles: true },
  })
  engine.setMaze(maze)
  engine.cancelSpawnSequence?.({ syncYaw: false })

  const spotAgent = engine.hidingSpotManager.getHidingSpot('test-revenant-spot-1')
  if (spotAgent?.entryAnchor) {
    engine.setPlayerWorldPosition(spotAgent.entryAnchor.x, 0, spotAgent.entryAnchor.z, { immediate: true })
  }

  const revenant = engine.spawnEnemy({ type: ENEMY_TYPES.REVENANT, spawnCell: { row: 2, col: 2 } })
  revenant.worldPos.x = spotAgent.entryAnchor.x + 1.0
  revenant.worldPos.z = spotAgent.entryAnchor.z
  revenant.state = ENEMY_STATES.ATTACK

  const res = engine.handlePrimaryAction()
  assert.equal(res.action, 'hide_denied', 'Hiding denied during Revenant attack')
  assert.equal(res.message, REVENANT_HIDING_DENIAL_MESSAGE)

  console.log('  -> Revenant ATTACK hiding denial verified.')
  engine.dispose()
}

// Test 4: Throttling duplicate rapid denial attempts
{
  console.log('Test 4: Rapid repeated denial attempts throttle HUD callbacks...')
  const maze = createTestMazeWithSpot(HIDING_SPOT_TYPES.METAL_CUPBOARD)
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

  const spotAgent = engine.hidingSpotManager.getHidingSpot('test-revenant-spot-1')
  if (spotAgent?.entryAnchor) {
    engine.setPlayerWorldPosition(spotAgent.entryAnchor.x, 0, spotAgent.entryAnchor.z, { immediate: true })
  }

  const revenant = engine.spawnEnemy({ type: ENEMY_TYPES.REVENANT, spawnCell: { row: 2, col: 2 } })
  revenant.worldPos.x = spotAgent.entryAnchor.x + 1.5
  revenant.worldPos.z = spotAgent.entryAnchor.z
  revenant.state = ENEMY_STATES.CHASE

  for (let i = 0; i < 4; i++) {
    const res = engine.handlePrimaryAction()
    assert.equal(res.action, 'hide_denied')
  }

  assert.equal(callbackCount, 1, 'Only one HUD notice dispatched due to 1.2s throttling')
  console.log('  -> Revenant denial message throttling verified.')
  engine.dispose()
}

console.log('\n======================================================')
console.log('ALL REVENANT HIDING DENIAL ACCEPTANCE TESTS PASSED (100%)')
console.log('======================================================\n')
