import { gameReducer } from '../engine/gameReducer.js'
import {
  COLLECTIBLE_TYPES,
  createInitialActiveEffects,
  createInitialInventory,
} from '../mechanics/collectiblesConfig.js'
import { CELL_SIZE, PLAYER_RADIUS, gridToWorld } from '../world/worldCoords.js'
import { DEFAULT_PLAYER_MODEL_CONFIG } from './buildPlayer.js'
import { CAMERA_MODES, THIRD_PERSON_CAMERA_MODES } from './CameraRig.js'
import {
  COLLECTIBLE_COLLIDER_SPECS,
  PLAYER_CAPSULE_HEIGHT,
  getCollectibleColliderSpec,
  getCollectibleWorldCollider,
  testPlayerCollectibleOverlap,
  testSweptPlayerCollectibleOverlap,
} from './collectiblePickup.js'
import { MazeSceneEngine } from './MazeSceneEngine.js'

function assert(condition, message) {
  if (!condition) {
    throw new Error(`Assertion failed: ${message}`)
  }
}

function createHeadlessEngine(config = {}) {
  const mockCanvasHost = {
    appendChild: () => {},
    removeChild: () => {},
    clientWidth: 800,
    clientHeight: 600,
  }
  const mockRenderer = {
    domElement: { style: {} },
    outputColorSpace: null,
    toneMapping: null,
    toneMappingExposure: 1,
    setPixelRatio: () => {},
    setSize: () => {},
    render: () => {},
    dispose: () => {},
    getContext: () => null,
  }
  return new MazeSceneEngine(mockCanvasHost, {
    enemies: { autoSpawn: false },
    createRenderer: () => mockRenderer,
    ...config,
  })
}

function createSingleCorridorMaze({ items = [], keycards = [] } = {}) {
  // 5-cell wide straight East-West corridor at row 1 (cols 1..5), walls surrounding
  return {
    id: 'physical-pickup-corridor',
    rows: 3,
    cols: 7,
    start: { row: 1, col: 1 },
    exit: { row: 1, col: 5 },
    seed: 101,
    difficulty: 'easy',
    grid: [
      [1, 1, 1, 1, 1, 1, 1],
      [1, 0, 0, 0, 0, 0, 1],
      [1, 1, 1, 1, 1, 1, 1],
    ],
    collectibles: {
      items,
      coins: [],
      powerUps: [],
    },
    keycards,
  }
}

function createOpenArenaMaze({ items = [], keycards = [] } = {}) {
  // 5x5 open room (rows 1..5, cols 1..5) so N/S/E/W and diagonal approaches have full clearance
  return {
    id: 'physical-pickup-arena',
    rows: 7,
    cols: 7,
    start: { row: 3, col: 1 },
    exit: { row: 3, col: 5 },
    seed: 202,
    difficulty: 'easy',
    grid: [
      [1, 1, 1, 1, 1, 1, 1],
      [1, 0, 0, 0, 0, 0, 1],
      [1, 0, 0, 0, 0, 0, 1],
      [1, 0, 0, 0, 0, 0, 1],
      [1, 0, 0, 0, 0, 0, 1],
      [1, 0, 0, 0, 0, 0, 1],
      [1, 1, 1, 1, 1, 1, 1],
    ],
    collectibles: {
      items,
      coins: [],
      powerUps: [],
    },
    keycards,
  }
}

function createReducerHarness(maze, overrides = {}) {
  const items = Array.isArray(maze.collectibles?.items)
    ? [...maze.collectibles.items]
    : []
  const keycards = Array.isArray(maze.keycards) ? [...maze.keycards] : []
  const objectivesEnabled = keycards.length > 0

  let state = {
    difficulty: maze.difficulty || 'easy',
    seed: maze.seed || 1,
    maze,
    playerPos: { ...maze.start },
    hasWon: false,
    isGameOver: false,
    health: overrides.health ?? 100,
    maxHealth: overrides.maxHealth ?? 100,
    battery: overrides.battery ?? 100,
    maxBattery: overrides.maxBattery ?? 100,
    lastDirection: 'right',
    blockedBump: null,
    items,
    totalItems: items.length,
    itemsCollected: 0,
    shardsCollected: 0,
    totalShards: items.filter((i) => i.type === COLLECTIBLE_TYPES.SOUL_SHARDS).length,
    shardBonus: 0,
    objectivesEnabled,
    keycards,
    totalKeys: keycards.length,
    keysCollected: 0,
    isExitLocked: objectivesEnabled,
    inventory: createInitialInventory(),
    activeEffects: createInitialActiveEffects(),
    echoPath: [],
    effects: [],
    eventCounter: 0,
    lastEvent: null,
    ...overrides,
  }

  const log = {
    cellChanges: [],
    itemCallbacks: [],
    keycardCallbacks: [],
    events: [],
  }

  let engine = null

  const syncEngineFromState = () => {
    if (!engine) return
    engine.setHealth(state.health)
    engine.setBattery(state.battery)
    engine.setActiveEffects(state.activeEffects)
    engine.syncCollectibles({
      items: state.items,
      keycards: state.keycards,
      echoPath: state.echoPath,
      spawnBursts: false,
    })
  }

  const dispatch = (action) => {
    const prevEventId = state.lastEvent?.id ?? null
    state = gameReducer(state, action)
    if (state.lastEvent && state.lastEvent.id !== prevEventId) {
      log.events.push(state.lastEvent)
    }
    syncEngineFromState()
    return state
  }

  // Wire callbacks identically to MazeViewport3D.jsx -> App.jsx
  engine = createHeadlessEngine({
    onCollectItem: (entry, meta = {}) => {
      log.itemCallbacks.push({ entry, meta })
      if (entry?.type === 'resonance_keycard') {
        dispatch({
          type: 'COLLECT_KEYCARD',
          keycardId: entry.id,
          position: { row: entry.row, col: entry.col },
        })
        return
      }
      dispatch({
        type: 'COLLECT_ITEM',
        itemId: entry.id,
        position: { row: entry.row, col: entry.col },
        battery: meta.battery,
        maxBattery: meta.maxBattery,
      })
    },
    onCollectKeycard: (entry) => {
      log.keycardCallbacks.push(entry)
      dispatch({
        type: 'COLLECT_KEYCARD',
        keycardId: entry.id,
        position: { row: entry.row, col: entry.col },
      })
    },
  })

  engine.setMovementOptions({
    onPlayerCellChange: (cell, meta = {}) => {
      log.cellChanges.push({ cell, meta })
      dispatch({
        type: 'SYNC_PLAYER_CELL',
        position: cell,
        direction: meta.direction,
        battery: meta.battery,
        maxBattery: meta.maxBattery,
        skipCollectibles: Boolean(meta.skipCollectibles),
      })
    },
  })

  engine.setMaze(maze)
  syncEngineFromState()

  return {
    engine,
    log,
    getState: () => state,
    dispatch,
    syncEngineFromState,
    dispose: () => engine.dispose(),
  }
}

console.log('--- RUNNING MAZE-COLLECTIBLES-PICKUP-001 PHYSICAL CONTACT TESTS ---')

// ============================================================================
// 1. Player collision geometry & movement physics integrity
// ============================================================================
console.log('Test 1: Player Capsule Geometry & Unmodified Movement Physics')
{
  assert(PLAYER_RADIUS === 0.75, `PLAYER_RADIUS must remain 0.75m (got ${PLAYER_RADIUS})`)
  assert(
    PLAYER_CAPSULE_HEIGHT === DEFAULT_PLAYER_MODEL_CONFIG.height &&
      PLAYER_CAPSULE_HEIGHT === 1.8,
    `PLAYER_CAPSULE_HEIGHT must match player model 1.80m (got ${PLAYER_CAPSULE_HEIGHT})`
  )

  const engine = createHeadlessEngine()
  const maze = createSingleCorridorMaze()
  engine.setMaze(maze)
  assert(
    engine.movementConfig.walkSpeed === 5.5,
    `walkSpeed must remain unmodified 5.5 m/s (got ${engine.movementConfig.walkSpeed})`
  )
  assert(
    engine.movementConfig.sprintSpeed === 9.0,
    `sprintSpeed must remain unmodified 9.0 m/s (got ${engine.movementConfig.sprintSpeed})`
  )
  assert(
    engine.movementConfig.radius === PLAYER_RADIUS,
    `engine movement radius must equal PLAYER_RADIUS 0.75m (got ${engine.movementConfig.radius})`
  )
  const cap = engine.getPlayerCollisionCapsule()
  assert(
    cap !== null && cap.radius === 0.75 && cap.height === 1.8,
    'Engine returns valid 3D player capsule'
  )

  // Verify every single one of the 12 collectible types has a compact physical collider spec
  const all12Types = [
    COLLECTIBLE_TYPES.HEALTH_CAPSULE,
    COLLECTIBLE_TYPES.SOUL_SHARDS,
    COLLECTIBLE_TYPES.SPECTRAL_COMPASS,
    COLLECTIBLE_TYPES.PHANTOM_VEIL,
    COLLECTIBLE_TYPES.ENERGY_CELL,
    COLLECTIBLE_TYPES.WARDING_CHARM,
    COLLECTIBLE_TYPES.TIME_FRAGMENT,
    COLLECTIBLE_TYPES.WATCHERS_EYE,
    COLLECTIBLE_TYPES.ECHO_PULSE,
    COLLECTIBLE_TYPES.SPIRIT_LANTERN,
    COLLECTIBLE_TYPES.ECHO_REVEAL,
    'resonance_keycard',
  ]
  for (const type of all12Types) {
    assert(type in COLLECTIBLE_COLLIDER_SPECS, `Explicit collider spec defined for ${type}`)
    const spec = getCollectibleColliderSpec(type)
    assert(
      spec.radius >= 0.22 && spec.radius <= 0.35,
      `Compact horizontal radius for ${type} (${spec.radius}m) must closely match visible mesh`
    )
    assert(
      spec.halfHeight >= 0.25 && spec.halfHeight <= 0.40,
      `Compact vertical halfHeight for ${type} (${spec.halfHeight}m) must closely match visible mesh`
    )
    // Corridor half-width = 2.0m; max center offset of player = 1.25m; clearance = 1.25 - (0.75 + spec.radius)
    const wallPassClearance = (CELL_SIZE * 0.5 - PLAYER_RADIUS) - (PLAYER_RADIUS + spec.radius)
    assert(
      wallPassClearance > 0.15,
      `Corridor pass-by clearance for ${type} must exceed 0.15m (got ${wallPassClearance.toFixed(3)}m)`
    )
  }
  engine.dispose()
}
console.log('✓ Player capsule geometry, movement physics, and all 12 collider specs verified')

// ============================================================================
// 2. Standing near a collectible in the SAME tile does NOT collect it
// ============================================================================
console.log('Test 2: Standing Nearby in Same Tile Without Contact Does NOT Collect')
{
  const item = {
    id: 'item-soul_shards-1-3',
    type: COLLECTIBLE_TYPES.SOUL_SHARDS,
    row: 1,
    col: 3,
  }
  const maze = createSingleCorridorMaze({ items: [item] })
  const harness = createReducerHarness(maze)
  const itemWorld = gridToWorld(1, 3, maze)
  const spec = getCollectibleColliderSpec(item.type)
  const contactThreshold = PLAYER_RADIUS + spec.radius // 0.75 + 0.24 = 0.99m

  // Enter the collectible's tile at the western edge (dx = -1.75m inside tile (1, 3))
  harness.engine.setPlayerWorldPosition(itemWorld.x - 1.75, 0, itemWorld.z)
  harness.engine.stepFrame(0.016)
  assert(
    harness.getState().items.length === 1 && harness.getState().shardsCollected === 0,
    'Entering the item tile at 1.75m distance must NOT collect item'
  )

  // Stand just outside physical contact boundary (contactThreshold + 0.04m = 1.03m)
  harness.engine.setPlayerWorldPosition(itemWorld.x - (contactThreshold + 0.04), 0, itemWorld.z)
  for (let i = 0; i < 15; i += 1) {
    harness.engine.stepFrame(0.016)
  }
  assert(
    harness.getState().items.length === 1 && harness.getState().shardsCollected === 0,
    `Standing at ${(contactThreshold + 0.04).toFixed(2)}m (just outside ${contactThreshold.toFixed(2)}m contact threshold) must NOT collect`
  )
  assert(
    harness.log.itemCallbacks.length === 0,
    'Zero pickup callbacks fired while standing nearby without overlap'
  )

  harness.dispose()
}
console.log('✓ Standing nearby inside the same tile without contact does NOT collect')

// ============================================================================
// 3. Walking parallel beside a collectible in a single corridor does NOT collect it
// ============================================================================
console.log('Test 3: Walking Parallel Beside a Collectible in a Single 4m Corridor Does NOT Collect')
{
  const item = {
    id: 'item-soul_shards-1-3',
    type: COLLECTIBLE_TYPES.SOUL_SHARDS,
    row: 1,
    col: 3,
  }
  const maze = createSingleCorridorMaze({ items: [item] })
  const harness = createReducerHarness(maze)
  const startWorld = gridToWorld(1, 2, maze)
  const endWorld = gridToWorld(1, 4, maze)

  // Hug the north corridor wall (z offset = -1.24m from corridor center, leaving ~0.25m gap to item)
  harness.engine.setPlayerWorldPosition(startWorld.x, 0, startWorld.z - 1.24)
  harness.engine.setLookDirection(-Math.PI / 2, 0) // Face +X (East)
  harness.engine.setInputSource({ forwardAxis: 1 })

  let enteredItemTile = false
  for (let i = 0; i < 120; i += 1) {
    harness.engine.stepFrame(0.016)
    const cell = harness.engine.getPlayerGridCell()
    if (cell.row === 1 && cell.col === 3) {
      enteredItemTile = true
    }
    if (harness.engine.getPlayerWorldPosition().x >= endWorld.x) {
      break
    }
  }
  harness.engine.setInputSource(null)

  assert(enteredItemTile === true, 'Player genuinely walked through tile (1, 3) beside the collectible')
  assert(
    harness.log.cellChanges.some(
      (c) => c.cell.row === 1 && c.cell.col === 3 && c.meta?.skipCollectibles === true
    ),
    'Tile entry fired onPlayerCellChange with skipCollectibles: true'
  )
  assert(
    harness.getState().items.length === 1 && harness.getState().shardsCollected === 0,
    'Walking parallel beside a collectible without touching it must NEVER collect it'
  )
  harness.dispose()
}
console.log('✓ Walking parallel beside a collectible in a single corridor does NOT collect')

// ============================================================================
// 4. Walking directly through a collectible & approaching from all 4 cardinal directions
// ============================================================================
console.log('Test 4: Walking Directly Through & All 4 Cardinal Directions (N, S, E, W)')
{
  const directions = [
    { name: 'West -> East (+X)', startOffset: { x: -3.2, z: 0 }, yaw: -Math.PI / 2 },
    { name: 'East -> West (-X)', startOffset: { x: 3.2, z: 0 }, yaw: Math.PI / 2 },
    { name: 'North -> South (+Z)', startOffset: { x: 0, z: -3.2 }, yaw: Math.PI },
    { name: 'South -> North (-Z)', startOffset: { x: 0, z: 3.2 }, yaw: 0 },
  ]

  for (const dir of directions) {
    const item = {
      id: `item-soul_shards-dir-${dir.name}`,
      type: COLLECTIBLE_TYPES.SOUL_SHARDS,
      row: 3,
      col: 3,
    }
    const maze = createOpenArenaMaze({ items: [item] })
    const harness = createReducerHarness(maze)
    const itemWorld = gridToWorld(3, 3, maze)
    const spec = getCollectibleColliderSpec(item.type)
    const contactThreshold = PLAYER_RADIUS + spec.radius

    harness.engine.setPlayerWorldPosition(
      itemWorld.x + dir.startOffset.x,
      0,
      itemWorld.z + dir.startOffset.z
    )
    harness.engine.setLookDirection(dir.yaw, 0)
    harness.engine.setInputSource({ forwardAxis: 1 })

    let collectedAtDist = null
    for (let i = 0; i < 80; i += 1) {
      harness.engine.stepFrame(0.016)
      if (harness.getState().shardsCollected === 1) {
        const p = harness.engine.getPlayerWorldPosition()
        collectedAtDist = Math.hypot(p.x - itemWorld.x, p.z - itemWorld.z)
        break
      }
    }
    harness.engine.setInputSource(null)

    assert(collectedAtDist !== null, `Walking directly through collectible from ${dir.name} must collect`)
    assert(
      collectedAtDist <= contactThreshold + 0.05,
      `${dir.name} collected at distance ${collectedAtDist.toFixed(3)}m, must be <= contactThreshold (${contactThreshold.toFixed(3)}m)`
    )
    assert(
      collectedAtDist >= contactThreshold - 0.25,
      `${dir.name} collected promptly upon first physical overlap (${collectedAtDist.toFixed(3)}m vs ${contactThreshold.toFixed(3)}m)`
    )
    harness.dispose()
  }
}
console.log('✓ Direct walk-through and all 4 cardinal directions (N/S/E/W) collect accurately at physical contact')

// ============================================================================
// 5. Diagonal approach (hit + diagonal near-miss rejection)
// ============================================================================
console.log('Test 5: Diagonal Approach (Contact Collection + Near-Miss Rejection)')
{
  const item = {
    id: 'item-phantom_veil-3-3',
    type: COLLECTIBLE_TYPES.PHANTOM_VEIL,
    row: 3,
    col: 3,
  }
  const maze = createOpenArenaMaze({ items: [item] })
  const harness = createReducerHarness(maze)
  const itemWorld = gridToWorld(3, 3, maze)
  const spec = getCollectibleColliderSpec(item.type)
  const contactThreshold = PLAYER_RADIUS + spec.radius // 0.75 + 0.26 = 1.01m

  // Diagonal near-miss: distance = contactThreshold + 0.08m along (1, 1)/sqrt(2)
  const missDist = contactThreshold + 0.08
  const missCoord = missDist / Math.SQRT2
  harness.engine.setPlayerWorldPosition(
    itemWorld.x - missCoord,
    0,
    itemWorld.z - missCoord
  )
  harness.engine.stepFrame(0.016)
  assert(
    harness.getState().items.length === 1,
    `Diagonal near-miss at ${missDist.toFixed(3)}m must NOT collect`
  )

  // Walk diagonally directly through the collectible from (-2.4, -2.4) toward (+2.4, +2.4)
  harness.engine.setPlayerWorldPosition(itemWorld.x - 2.4, 0, itemWorld.z - 2.4)
  harness.engine.setLookDirection((-3 * Math.PI) / 4, 0) // forward = (+0.707, +0.707)
  harness.engine.setInputSource({ forwardAxis: 1 })

  let collected = false
  let distAtCollect = Infinity
  for (let i = 0; i < 80; i += 1) {
    harness.engine.stepFrame(0.016)
    if (harness.getState().items.length === 0) {
      collected = true
      const p = harness.engine.getPlayerWorldPosition()
      distAtCollect = Math.hypot(p.x - itemWorld.x, p.z - itemWorld.z)
      break
    }
  }
  harness.engine.setInputSource(null)
  assert(collected === true, 'Diagonal walk directly through collectible must collect')
  assert(
    distAtCollect <= contactThreshold + 0.05,
    `Diagonal pickup occurred at physical contact (${distAtCollect.toFixed(3)}m <= ${contactThreshold.toFixed(3)}m)`
  )
  harness.dispose()
}
console.log('✓ Diagonal approach collects on physical overlap and rejects diagonal near-misses')

// ============================================================================
// 6. Sprinting through a collectible
// ============================================================================
console.log('Test 6: Sprinting Through a Collectible')
{
  const item = {
    id: 'item-time_fragment-1-3',
    type: COLLECTIBLE_TYPES.TIME_FRAGMENT,
    row: 1,
    col: 3,
  }
  const maze = createSingleCorridorMaze({ items: [item] })
  const harness = createReducerHarness(maze)
  const startWorld = gridToWorld(1, 1, maze)

  harness.engine.setPlayerWorldPosition(startWorld.x, 0, startWorld.z)
  harness.engine.setLookDirection(-Math.PI / 2, 0) // Face +X
  harness.engine.setInputSource({ forwardAxis: 1, sprint: true })

  let collected = false
  for (let i = 0; i < 100; i += 1) {
    harness.engine.stepFrame(0.016)
    if (harness.getState().inventory[COLLECTIBLE_TYPES.TIME_FRAGMENT] === 1) {
      collected = true
      break
    }
  }
  harness.engine.setInputSource(null)
  assert(collected === true, 'Sprinting straight through a collectible must collect it reliably')
  assert(harness.getState().items.length === 0, 'Sprinted collectible removed from world')
  harness.dispose()
}
console.log('✓ Sprinting through a collectible verified')

// ============================================================================
// 7. Fast-movement anti-tunnelling (Swept CCD) & Teleport Safety
// ============================================================================
console.log('Test 7: Fast-Movement Anti-Tunnelling (Swept CCD) & Teleport Safety')
{
  const item = {
    id: 'item-soul_shards-sweep',
    type: COLLECTIBLE_TYPES.SOUL_SHARDS,
    row: 1,
    col: 3,
  }
  const maze = createSingleCorridorMaze({ items: [item] })
  const itemWorld = gridToWorld(1, 3, maze)
  const spec = getCollectibleColliderSpec(item.type)
  const collider = getCollectibleWorldCollider({
    type: item.type,
    worldPos: { x: itemWorld.x, y: 0.92, z: itemWorld.z },
  })

  // 7a. Analytical swept CCD: single-frame jump from x - 2.5m to x + 2.5m completely crosses item
  const sweepHit = testSweptPlayerCollectibleOverlap(
    { x: itemWorld.x - 2.5, y: 0, z: itemWorld.z },
    { x: itemWorld.x + 2.5, y: 0, z: itemWorld.z },
    collider
  )
  assert(
    sweepHit.overlapping === true,
    'Swept CCD detects high-speed single-frame pass through collectible'
  )
  assert(
    Math.abs(sweepHit.toi - 0.5) < 1e-3,
    `Swept CCD computes exact midpoint TOI (got ${sweepHit.toi})`
  )

  // 7b. Fast parallel sweep outside contactThreshold must NOT collect
  const sweepMiss = testSweptPlayerCollectibleOverlap(
    { x: itemWorld.x - 2.5, y: 0, z: itemWorld.z + PLAYER_RADIUS + spec.radius + 0.05 },
    { x: itemWorld.x + 2.5, y: 0, z: itemWorld.z + PLAYER_RADIUS + spec.radius + 0.05 },
    collider
  )
  assert(
    sweepMiss.overlapping === false,
    'High-speed parallel pass outside contact threshold must NOT collect'
  )

  // 7c. End-to-end engine frame anti-tunnelling (simulated large single-frame step past item)
  const harness = createReducerHarness(maze)
  harness.engine.setPlayerWorldPosition(itemWorld.x - 2.4, 0, itemWorld.z)
  harness.engine.stepFrame(0.016)
  assert(harness.getState().shardsCollected === 0, 'Not collected before crossing item')

  // Simulate extreme single-frame displacement crossing completely past item without teleport reset
  harness.engine._playerWorldPos.x = itemWorld.x + 2.4
  harness.engine.stepFrame(0.016)
  assert(
    harness.getState().shardsCollected === 1,
    'Swept engine pickup catches fast single-frame pass without tunnelling'
  )
  harness.dispose()

  // 7d. Explicit teleport via setPlayerWorldPosition across an item must NOT sweep-collect intervening items
  const harnessTeleport = createReducerHarness(maze)
  harnessTeleport.engine.setPlayerWorldPosition(itemWorld.x - 2.4, 0, itemWorld.z)
  harnessTeleport.engine.stepFrame(0.016)
  harnessTeleport.engine.setPlayerWorldPosition(itemWorld.x + 2.4, 0, itemWorld.z)
  harnessTeleport.engine.stepFrame(0.016)
  assert(
    harnessTeleport.getState().shardsCollected === 0,
    'Teleporting across a collectible must reset sweep history and NOT falsely collect it'
  )
  harnessTeleport.dispose()
}
console.log('✓ Fast-movement anti-tunnelling (Swept CCD) and teleport safety verified')

// ============================================================================
// 8. Vertical separation rejection & uneven floor elevation reliability
// ============================================================================
console.log('Test 8: Vertical Separation Rejection & Uneven Floor Tolerance')
{
  const item = {
    id: 'item-soul_shards-elev',
    type: COLLECTIBLE_TYPES.SOUL_SHARDS,
    row: 1,
    col: 3,
  }
  const maze = createSingleCorridorMaze({ items: [item] })
  const harness = createReducerHarness(maze)
  const itemWorld = gridToWorld(1, 3, maze)
  const cm = harness.engine.getCollectibleManager()
  const entry = cm.items.get(item.id)

  // 8a. Collectible on upper floor / elevated platform (baseY = 2.50m, minY = 2.16m > player maxY 1.80m)
  entry.mesh.userData.baseY = 2.5
  entry.mesh.position.y = 2.5
  entry.worldPos.y = 2.5
  harness.engine.setPlayerWorldPosition(itemWorld.x, 0, itemWorld.z)
  for (let i = 0; i < 10; i += 1) {
    harness.engine.stepFrame(0.016)
  }
  assert(
    harness.getState().shardsCollected === 0,
    'Elevated collectible above player head (y=2.5m) must NOT be collected even at dx=0, dz=0'
  )

  // 8b. Collectible on lower floor below player (baseY = -1.20m, maxY = -0.86m < player minY 0.0m)
  entry.mesh.userData.baseY = -1.2
  entry.mesh.position.y = -1.2
  entry.worldPos.y = -1.2
  for (let i = 0; i < 10; i += 1) {
    harness.engine.stepFrame(0.016)
  }
  assert(
    harness.getState().shardsCollected === 0,
    'Below-floor collectible (y=-1.2m) must NOT be collected even at dx=0, dz=0'
  )

  // 8c. Slightly uneven floor elevation (player feet at y = 0.28m, item at normal floating height 0.92m) -> overlaps & collects
  entry.mesh.userData.baseY = 0.92
  entry.mesh.position.y = 0.92
  entry.worldPos.y = 0.92
  harness.engine.setPlayerWorldPosition(itemWorld.x, 0.28, itemWorld.z)
  harness.engine.stepFrame(0.016)
  assert(
    harness.getState().shardsCollected === 1,
    'Player on slightly elevated/uneven floor (y=0.28m) overlapping collectible collects reliably'
  )
  harness.dispose()

  // Direct geometric check for vertical gap calculation
  const highRes = testPlayerCollectibleOverlap(
    { x: 0, y: 0, z: 0 },
    {
      type: COLLECTIBLE_TYPES.SOUL_SHARDS,
      worldPos: { x: 0, y: 2.6, z: 0 },
    }
  )
  assert(
    highRes.overlapping === false && highRes.verticalGap > 0.4,
    `Direct 3D overlap check reports positive verticalGap (${highRes.verticalGap.toFixed(3)}m) for elevated item`
  )
}
console.log('✓ Vertical separation rejection and uneven floor elevation verified')

// ============================================================================
// 9. First-person and third-person camera modes behave identically
// ============================================================================
console.log('Test 9: First-Person & Third-Person Camera Modes Parity')
{
  const configs = [
    { label: 'first-person', mode: CAMERA_MODES.FIRST_PERSON, tpMode: null },
    {
      label: 'third-person-follow',
      mode: CAMERA_MODES.THIRD_PERSON,
      tpMode: THIRD_PERSON_CAMERA_MODES.CHARACTER_FOLLOW,
    },
    {
      label: 'third-person-free',
      mode: CAMERA_MODES.THIRD_PERSON,
      tpMode: THIRD_PERSON_CAMERA_MODES.FREE_LOOK,
    },
  ]
  const collectedDistances = []

  for (const cfg of configs) {
    const item = {
      id: `item-warding_charm-${cfg.label}`,
      type: COLLECTIBLE_TYPES.WARDING_CHARM,
      row: 1,
      col: 3,
    }
    const maze = createSingleCorridorMaze({ items: [item] })
    const harness = createReducerHarness(maze)
    harness.engine.setCameraMode(cfg.mode, { immediate: true })
    if (cfg.tpMode) {
      harness.engine.setThirdPersonCameraMode(cfg.tpMode, { immediate: true })
    }
    const itemWorld = gridToWorld(1, 3, maze)
    const spec = getCollectibleColliderSpec(item.type)
    const contactThreshold = PLAYER_RADIUS + spec.radius

    // Near-miss at contactThreshold + 0.06m must not collect in any camera mode
    harness.engine.setPlayerWorldPosition(itemWorld.x - (contactThreshold + 0.06), 0, itemWorld.z)
    harness.engine.stepFrame(0.016)
    assert(
      harness.getState().items.length === 1,
      `Mode ${cfg.label}: standing outside contact threshold must NOT collect`
    )

    // Walk into contact
    harness.engine.setPlayerWorldPosition(itemWorld.x - 2.4, 0, itemWorld.z)
    harness.engine.setLookDirection(-Math.PI / 2, 0)
    harness.engine.setInputSource({ forwardAxis: 1 })

    let dist = null
    for (let i = 0; i < 80; i += 1) {
      harness.engine.stepFrame(0.016)
      if (harness.getState().activeEffects.wardingCharmsCount === 1) {
        const p = harness.engine.getPlayerWorldPosition()
        dist = Math.hypot(p.x - itemWorld.x, p.z - itemWorld.z)
        break
      }
    }
    harness.engine.setInputSource(null)
    assert(dist !== null, `Mode ${cfg.label}: walking through collectible must collect`)
    collectedDistances.push(dist)
    harness.dispose()
  }

  assert(
    Math.abs(collectedDistances[0] - collectedDistances[1]) < 0.05 &&
      Math.abs(collectedDistances[0] - collectedDistances[2]) < 0.05,
    `All camera modes collect at identical physical contact distance (${collectedDistances.map((d) => d.toFixed(3)).join(', ')})`
  )
}
console.log('✓ First-person and third-person camera modes exhibit identical physical contact pickup')

// ============================================================================
// 10. Continuous movement across multiple collectibles & neighbor isolation
// ============================================================================
console.log('Test 10: Continuous Movement Across Multiple Collectibles & Neighbor Isolation')
{
  const items = [
    { id: 'item-soul_shards-3-2', type: COLLECTIBLE_TYPES.SOUL_SHARDS, row: 3, col: 2 },
    { id: 'item-soul_shards-3-3', type: COLLECTIBLE_TYPES.SOUL_SHARDS, row: 3, col: 3 },
    { id: 'item-soul_shards-3-4', type: COLLECTIBLE_TYPES.SOUL_SHARDS, row: 3, col: 4 },
    // Untouched neighbor one row north (4m away)
    { id: 'item-echo_pulse-2-3', type: COLLECTIBLE_TYPES.ECHO_PULSE, row: 2, col: 3 },
  ]
  const maze = createOpenArenaMaze({ items })
  const harness = createReducerHarness(maze)
  const startWorld = gridToWorld(3, 1, maze)
  const endWorld = gridToWorld(3, 5, maze)

  harness.engine.setPlayerWorldPosition(startWorld.x, 0, startWorld.z)
  harness.engine.setLookDirection(-Math.PI / 2, 0) // Face +X
  harness.engine.setInputSource({ forwardAxis: 1, sprint: true })

  for (let i = 0; i < 160; i += 1) {
    harness.engine.stepFrame(0.016)
    if (harness.engine.getPlayerWorldPosition().x >= endWorld.x - 0.5) {
      break
    }
  }
  harness.engine.setInputSource(null)

  assert(
    harness.getState().shardsCollected === 3,
    `Continuous sprint across 3 collinear shards must collect all 3 (got ${harness.getState().shardsCollected})`
  )
  assert(
    harness.getState().items.length === 1 &&
      harness.getState().items[0].id === 'item-echo_pulse-2-3',
    'Untouched neighboring collectible in adjacent lane remains completely uncollected'
  )
  harness.dispose()
}
console.log('✓ Continuous multi-collectible movement and neighbor isolation verified')

// ============================================================================
// 11. Duplicate pickup prevention & full-HP / full-battery rejection lifecycle
// ============================================================================
console.log('Test 11: No Duplicate Collection & Health/Battery Full Rejection Lifecycle')
{
  const items = [
    { id: 'item-health_capsule-1-2', type: COLLECTIBLE_TYPES.HEALTH_CAPSULE, row: 1, col: 2 },
    { id: 'item-energy_cell-1-3', type: COLLECTIBLE_TYPES.ENERGY_CELL, row: 1, col: 3 },
    { id: 'item-soul_shards-1-4', type: COLLECTIBLE_TYPES.SOUL_SHARDS, row: 1, col: 4 },
  ]
  const maze = createSingleCorridorMaze({ items })
  const harness = createReducerHarness(maze, { health: 100, battery: 100 })
  const healthWorld = gridToWorld(1, 2, maze)
  const energyWorld = gridToWorld(1, 3, maze)
  const shardWorld = gridToWorld(1, 4, maze)

  // 11a. Overlap Health Capsule at 100 HP -> rejects ONCE, stays in world, no spam on continued overlap
  harness.engine.setPlayerWorldPosition(healthWorld.x, 0, healthWorld.z)
  for (let i = 0; i < 8; i += 1) {
    harness.engine.stepFrame(0.016)
  }
  assert(
    harness.getState().items.some((i) => i.id === 'item-health_capsule-1-2'),
    'Health Capsule remains in maze when player is at full HP'
  )
  const healthRejects = harness.log.events.filter(
    (e) => e.type === 'item_pickup_rejected' && e.reason === 'health_full'
  )
  assert(
    healthRejects.length === 1,
    `Health rejection fires once per contact entry without spamming (got ${healthRejects.length})`
  )

  // Take damage while leaving & re-entering -> collects cleanly and restores HP
  harness.engine.setPlayerWorldPosition(healthWorld.x - 1.5, 0, healthWorld.z)
  harness.engine.stepFrame(0.016)
  harness.dispatch({ type: 'DAMAGE_PLAYER', damage: 40 })
  harness.engine.setPlayerWorldPosition(healthWorld.x, 0, healthWorld.z)
  harness.engine.stepFrame(0.016)
  assert(
    harness.getState().health === 85,
    `Damaged player collects Health Capsule (+25 HP -> 85, got ${harness.getState().health})`
  )
  assert(
    !harness.getState().items.some((i) => i.id === 'item-health_capsule-1-2'),
    'Collected Health Capsule removed'
  )

  // 11b. Overlap Energy Cell at 100% battery -> rejects ONCE, stays in world; drain -> collects cleanly
  harness.engine.setPlayerWorldPosition(energyWorld.x, 0, energyWorld.z)
  for (let i = 0; i < 8; i += 1) {
    harness.engine.stepFrame(0.016)
  }
  assert(
    harness.getState().items.some((i) => i.id === 'item-energy_cell-1-3'),
    'Energy Cell remains in maze when battery is full'
  )
  const batteryRejects = harness.log.events.filter(
    (e) => e.type === 'item_pickup_rejected' && e.reason === 'battery_full'
  )
  assert(
    batteryRejects.length === 1,
    `Battery rejection fires once per contact entry without spamming (got ${batteryRejects.length})`
  )

  harness.engine.setPlayerWorldPosition(energyWorld.x - 1.5, 0, energyWorld.z)
  harness.engine.stepFrame(0.016)
  harness.dispatch({
    type: 'SYNC_PLAYER_CELL',
    position: { row: 1, col: 2 },
    battery: 50,
    maxBattery: 100,
    skipCollectibles: true,
  })
  harness.engine.setPlayerWorldPosition(energyWorld.x, 0, energyWorld.z)
  harness.engine.stepFrame(0.016)
  assert(
    harness.getState().battery === 80,
    `Drained player collects Energy Cell (+30% -> 80, got ${harness.getState().battery})`
  )
  assert(
    !harness.getState().items.some((i) => i.id === 'item-energy_cell-1-3'),
    'Collected Energy Cell removed'
  )

  // 11c. Duplicate pickup prevention on Soul Shard
  const callbacksBeforeShard = harness.log.itemCallbacks.length
  harness.engine.setPlayerWorldPosition(shardWorld.x, 0, shardWorld.z)
  for (let i = 0; i < 12; i += 1) {
    harness.engine.stepFrame(0.016)
  }
  // Walk away and return to the exact spot
  harness.engine.setPlayerWorldPosition(shardWorld.x - 1.8, 0, shardWorld.z)
  harness.engine.stepFrame(0.016)
  harness.engine.setPlayerWorldPosition(shardWorld.x, 0, shardWorld.z)
  for (let i = 0; i < 6; i += 1) {
    harness.engine.stepFrame(0.016)
  }
  assert(
    harness.getState().shardsCollected === 1,
    'Collected Soul Shard cannot be collected twice'
  )
  assert(
    harness.log.itemCallbacks.length === callbacksBeforeShard + 1,
    'Exactly one pickup callback fired for Soul Shard across repeated passes'
  )
  harness.dispose()
}
console.log('✓ Duplicate prevention and Health/Battery rejection lifecycle verified')

// ============================================================================
// 12. Exhaustive Verification of ALL 12 Collectible Types
// ============================================================================
console.log('Test 12: Individual End-to-End Physical Contact Verification for ALL 12 Collectible Types')
{
  const twelveCases = [
    {
      type: COLLECTIBLE_TYPES.HEALTH_CAPSULE,
      kind: 'item',
      initialOverrides: { health: 60 },
      assertCollected: (s) => s.health === 85 && s.items.length === 0,
      label: 'Health Capsule',
    },
    {
      type: COLLECTIBLE_TYPES.SOUL_SHARDS,
      kind: 'item',
      assertCollected: (s) => s.shardsCollected === 1 && s.shardBonus > 0 && s.items.length === 0,
      label: 'Soul Shards',
    },
    {
      type: COLLECTIBLE_TYPES.SPECTRAL_COMPASS,
      kind: 'item',
      assertCollected: (s) =>
        s.activeEffects.spectralCompassRemainingMs > 0 && s.items.length === 0,
      label: 'Spectral Compass',
    },
    {
      type: COLLECTIBLE_TYPES.PHANTOM_VEIL,
      kind: 'item',
      assertCollected: (s) =>
        s.inventory[COLLECTIBLE_TYPES.PHANTOM_VEIL] === 1 && s.items.length === 0,
      label: 'Phantom Veil',
    },
    {
      type: COLLECTIBLE_TYPES.ENERGY_CELL,
      kind: 'item',
      initialOverrides: { battery: 50 },
      assertCollected: (s) =>
        s.battery >= 80 &&
        s.battery <= 100 &&
        s.lastEvent?.type === 'item_collected' &&
        s.lastEvent?.batteryRestored === 30 &&
        s.items.length === 0,
      label: 'Energy Cell',
    },
    {
      type: COLLECTIBLE_TYPES.WARDING_CHARM,
      kind: 'item',
      assertCollected: (s) =>
        s.activeEffects.wardingCharmsCount === 1 && s.items.length === 0,
      label: 'Warding Charm',
    },
    {
      type: COLLECTIBLE_TYPES.TIME_FRAGMENT,
      kind: 'item',
      assertCollected: (s) =>
        s.inventory[COLLECTIBLE_TYPES.TIME_FRAGMENT] === 1 && s.items.length === 0,
      label: 'Time Fragment',
    },
    {
      type: COLLECTIBLE_TYPES.WATCHERS_EYE,
      kind: 'item',
      assertCollected: (s) =>
        s.inventory[COLLECTIBLE_TYPES.WATCHERS_EYE] === 1 && s.items.length === 0,
      label: "Watcher's Eye",
    },
    {
      type: COLLECTIBLE_TYPES.ECHO_PULSE,
      kind: 'item',
      assertCollected: (s) =>
        s.inventory[COLLECTIBLE_TYPES.ECHO_PULSE] === 1 && s.items.length === 0,
      label: 'Echo Pulse',
    },
    {
      type: COLLECTIBLE_TYPES.SPIRIT_LANTERN,
      kind: 'item',
      assertCollected: (s) =>
        s.activeEffects.spiritLanternRemainingMs > 0 && s.items.length === 0,
      label: 'Spirit Lantern',
    },
    {
      type: 'resonance_keycard',
      kind: 'keycard',
      assertCollected: (s) =>
        s.keysCollected === 1 && s.isExitLocked === false && s.keycards.length === 0,
      label: 'Keys / Keycards (Resonance Keycard)',
    },
    {
      type: COLLECTIBLE_TYPES.ECHO_REVEAL,
      kind: 'item',
      assertCollected: (s) =>
        s.inventory[COLLECTIBLE_TYPES.ECHO_REVEAL] === 1 &&
        s.activeEffects.echoRevealRemainingMs > 0 &&
        s.echoPath.length >= 2 &&
        s.items.length === 0,
      label: 'Echo Reveal',
    },
  ]

  assert(twelveCases.length === 12, 'Verification covers all 12 collectible types')

  for (const tc of twelveCases) {
    const isKeycard = tc.kind === 'keycard'
    const maze = createSingleCorridorMaze(
      isKeycard
        ? {
            keycards: [{ id: 'keycard-1-3', type: 'resonance_keycard', row: 1, col: 3 }],
          }
        : {
            items: [{ id: `item-${tc.type}-1-3`, type: tc.type, row: 1, col: 3 }],
          }
    )
    const harness = createReducerHarness(maze, tc.initialOverrides || {})
    const targetWorld = gridToWorld(1, 3, maze)
    const spec = getCollectibleColliderSpec(tc.type)
    const contactThreshold = PLAYER_RADIUS + spec.radius

    // (a) Standing just outside physical contact inside the SAME tile -> MUST NOT collect
    harness.engine.setPlayerWorldPosition(
      targetWorld.x - (contactThreshold + 0.05),
      0,
      targetWorld.z
    )
    harness.engine.stepFrame(0.016)
    assert(
      (isKeycard ? harness.getState().keycards.length : harness.getState().items.length) === 1,
      `${tc.label}: standing nearby (${(contactThreshold + 0.05).toFixed(2)}m) in same tile must NOT collect`
    )

    // (b) Vertical separation (elevated above head) at dx=0, dz=0 -> MUST NOT collect
    const cm = harness.engine.getCollectibleManager()
    const entry = isKeycard
      ? cm.keycards.get('keycard-1-3')
      : cm.items.get(`item-${tc.type}-1-3`)
    const originalBaseY = entry.mesh.userData.baseY
    entry.mesh.userData.baseY = 2.6
    entry.mesh.position.y = 2.6
    entry.worldPos.y = 2.6
    harness.engine.setPlayerWorldPosition(targetWorld.x, 0, targetWorld.z)
    harness.engine.stepFrame(0.016)
    assert(
      (isKeycard ? harness.getState().keycards.length : harness.getState().items.length) === 1,
      `${tc.label}: elevated collectible (y=2.6m) must NOT be collected at dx=0, dz=0`
    )

    // Restore normal height, move back, and physically walk into contact -> MUST collect
    entry.mesh.userData.baseY = originalBaseY
    entry.mesh.position.y = originalBaseY
    entry.worldPos.y = originalBaseY
    harness.engine.setPlayerWorldPosition(targetWorld.x - 1.8, 0, targetWorld.z)
    harness.engine.stepFrame(0.016)
    harness.engine.setLookDirection(-Math.PI / 2, 0)
    harness.engine.setInputSource({ forwardAxis: 1 })

    let collected = false
    for (let i = 0; i < 60; i += 1) {
      harness.engine.stepFrame(0.016)
      if (tc.assertCollected(harness.getState())) {
        collected = true
        break
      }
    }
    harness.engine.setInputSource(null)
    assert(collected === true, `${tc.label}: walking physically through object must collect reliably`)

    // Extra Echo Reveal check: activating after physical pickup builds live exit path
    if (tc.type === COLLECTIBLE_TYPES.ECHO_REVEAL) {
      harness.dispatch({
        type: 'ACTIVATE_ABILITY',
        abilityType: COLLECTIBLE_TYPES.ECHO_REVEAL,
      })
      assert(
        harness.getState().echoPath.length >= 2,
        'Echo Reveal activation after physical pickup computes live exit path'
      )
    }

    harness.dispose()
  }

  // 12b. Spectral Compass magnetized Soul Shard still requires genuine 3D physical overlap (and rejects vertical separation)
  const compassMaze = createSingleCorridorMaze({
    items: [
      { id: 'item-spectral_compass-1-2', type: COLLECTIBLE_TYPES.SPECTRAL_COMPASS, row: 1, col: 2 },
      { id: 'item-soul_shards-1-3', type: COLLECTIBLE_TYPES.SOUL_SHARDS, row: 1, col: 3 },
      { id: 'item-soul_shards-1-4', type: COLLECTIBLE_TYPES.SOUL_SHARDS, row: 1, col: 4 },
    ],
  })
  const compassHarness = createReducerHarness(compassMaze)
  const compassWorld = gridToWorld(1, 2, compassMaze)
  const cm = compassHarness.engine.getCollectibleManager()

  // Put the far shard at elevated y = 2.65m (different floor)
  const highShard = cm.items.get('item-soul_shards-1-4')
  highShard.mesh.userData.baseY = 2.65
  highShard.mesh.position.y = 2.65
  highShard.worldPos.y = 2.65

  // Physically pick up Spectral Compass
  compassHarness.engine.setPlayerWorldPosition(compassWorld.x, 0, compassWorld.z)
  compassHarness.engine.stepFrame(0.016)
  assert(
    compassHarness.getState().activeEffects.spectralCompassRemainingMs > 0,
    'Spectral Compass activated upon physical contact'
  )

  // Step frames while standing at (1, 2): same-floor shard (1, 3) is pulled into physical capsule contact and collected,
  // while elevated shard (1, 4) is NEVER collected despite Spectral Compass because of vertical separation!
  for (let i = 0; i < 60; i += 1) {
    compassHarness.engine.stepFrame(0.032)
  }
  assert(
    !compassHarness.getState().items.some((i) => i.id === 'item-soul_shards-1-3'),
    'Spectral Compass pulls same-floor Soul Shard into genuine 3D physical contact and collects it'
  )
  assert(
    compassHarness.getState().items.some((i) => i.id === 'item-soul_shards-1-4'),
    'Spectral Compass MUST NOT collect an elevated Soul Shard on another floor'
  )
  compassHarness.dispose()
}
console.log('✓ All 12 collectible types verified individually with physical 3D overlap & vertical separation')

console.log('--- ALL MAZE-COLLECTIBLES-PICKUP-001 PHYSICAL CONTACT TESTS PASSED! ---')
