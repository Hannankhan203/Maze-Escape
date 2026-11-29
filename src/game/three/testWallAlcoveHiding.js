import assert from 'node:assert/strict'
import * as THREE from 'three'
import {
  HIDING_SPOT_CONFIG,
  HIDING_SPOT_TYPES,
} from '../mechanics/hidingConfig.js'
import { CELL_SIZE, gridToWorld } from '../world/worldCoords.js'
import { MazeSceneEngine } from './MazeSceneEngine.js'
import {
  WALL_ALCOVE_STATES,
} from './WallAlcoveHidingController.js'
import { CAMERA_MODES } from './CameraRig.js'
import {
  buildHidingSpotMesh,
  disposeHidingSpotMesh,
} from './buildHidingSpots.js'

console.log('--- Wall Alcove Hiding Implementation & Regression Suite (MAZE-HIDING-WALL-ALCOVE-001) ---')

function createMockHost(width = 800, height = 600) {
  return {
    clientWidth: width,
    clientHeight: height,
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
    shadowMap: { enabled: false, type: null },
    toneMapping: null,
    toneMappingExposure: 1,
    outputColorSpace: null,
    setPixelRatio() {},
    setSize() {},
    render() {},
    dispose() {},
  }
}

function createTestEngine(maze, { cameraMode = CAMERA_MODES.THIRD_PERSON } = {}) {
  const engine = new MazeSceneEngine(createMockHost(), {
    createRenderer: () => createMockRenderer(),
    cameraMode,
    enemies: { autoSpawn: false },
    spawnSequence: { enabled: false },
    audio: { enabled: false },
  })
  engine.setMaze(maze)
  engine.cancelSpawnSequence?.({ syncYaw: false })
  return engine
}

function wallSideToYaw(wallSide) {
  if (wallSide === 'south' || wallSide === 'S') return Math.PI
  if (wallSide === 'west' || wallSide === 'W') return Math.PI / 2
  if (wallSide === 'east' || wallSide === 'E') return -Math.PI / 2
  return 0
}

function createTestMazeWithAlcove({
  spotId = 'alcove-test-1',
  row = 1,
  col = 3,
  wallSide = 'north',
  wallYaw = wallSideToYaw(wallSide),
} = {}) {
  const grid = [
    [1, 1, 1, 1, 1, 1, 1],
    [1, 0, 0, 0, 0, 0, 1],
    [1, 0, 0, 0, 0, 0, 1],
    [1, 0, 0, 0, 0, 0, 1],
    [1, 1, 1, 1, 1, 1, 1],
  ]
  const cell = gridToWorld(row, col, { grid })
  const spotPos = {
    x: cell.x,
    y: 0,
    z: cell.z - CELL_SIZE * 0.5,
  }

  const maze = {
    grid,
    start: { row: 2, col: 1 },
    exit: { row: 2, col: 5 },
    hidingSpots: [
      {
        id: spotId,
        type: HIDING_SPOT_TYPES.WALL_ALCOVE,
        x: spotPos.x,
        y: spotPos.y,
        z: spotPos.z,
        wallYaw,
      },
    ],
  }
  return maze
}

async function runTests() {
  console.log('1. Verifying Wall Alcove configuration and deepened geometry specs...')
  const cfg = HIDING_SPOT_CONFIG[HIDING_SPOT_TYPES.WALL_ALCOVE]
  assert.equal(cfg.type, HIDING_SPOT_TYPES.WALL_ALCOVE, 'Alcove type matches')
  assert.equal(cfg.enclosure, 'recessed', 'Alcove enclosure is recessed')
  assert.equal(cfg.placement.halfDepthBack, 0.38, 'Alcove deepened halfDepthBack is 0.38')
  assert.equal(cfg.placement.interiorLocal.z, -0.12, 'Alcove deepened interiorLocal.z is -0.12')
  assert.equal(cfg.placement.colliderSpec.localZ, -0.12, 'Collider Z matches deepened interior')

  console.log('2. Verifying 3D mesh construction & pooling...')
  const alcoveRoot = buildHidingSpotMesh(
    {
      id: 'alcove-mesh-1',
      type: HIDING_SPOT_TYPES.WALL_ALCOVE,
      x: 10,
      y: 0,
      z: 15,
      wallYaw: 0,
    },
    { qualityPreset: 'high' }
  )
  assert.ok(alcoveRoot instanceof THREE.Group, 'Alcove mesh is a THREE.Group')
  assert.equal(alcoveRoot.userData.hidingSpotType, HIDING_SPOT_TYPES.WALL_ALCOVE, 'User data type matches')
  assert.ok(Array.isArray(alcoveRoot.userData.materials), 'Materials array attached')

  // Check that deepened back padding and side pillars exist in mesh children
  let foundBackPadding = false
  let foundLeftPillar = false
  alcoveRoot.traverse((node) => {
    if (node.name === 'alcove-back-padding') foundBackPadding = true
    if (node.name === 'alcove-left-pillar') foundLeftPillar = true
  })
  assert.equal(foundBackPadding, true, 'Alcove back padding mesh exists')
  assert.equal(foundLeftPillar, true, 'Alcove left pillar mesh exists')

  disposeHidingSpotMesh(alcoveRoot)

  console.log('3. Verifying WallAlcoveHidingController entry, stages, and concealment...')
  const maze = createTestMazeWithAlcove()
  const engine = createTestEngine(maze, { cameraMode: CAMERA_MODES.THIRD_PERSON })
  engine.setMaze(maze)

  const spot = engine.hidingSpotManager.getHidingSpot('alcove-test-1')
  assert.ok(spot, 'Wall alcove spot registered in manager')

  const controller = engine.wallAlcoveController
  assert.ok(controller, 'WallAlcoveHidingController present on engine')

  // Position player near alcove entry
  engine._playerWorldPos.x = spot.entryAnchor.x
  engine._playerWorldPos.y = 0
  engine._playerWorldPos.z = spot.entryAnchor.z + 0.5

  const startRes = controller.startEntry(spot, { spottedEntering: false })
  assert.equal(startRes.handled, true, 'startEntry succeeds')
  assert.equal(controller.state, WALL_ALCOVE_STATES.ENTERING_APPROACH, 'State is entering_approach')

  // Step through natural walking entry phases
  controller.update(0.45) // approach complete
  assert.equal(controller.state, WALL_ALCOVE_STATES.ENTERING_ENTER, 'State advances to entering_enter')
  assert.equal(engine._motionSample.moved, true, 'Walking motion active during entry translation')
  assert.equal(engine._motionSample.actualSpeed, 1.15, 'Walking speed matches human natural pace (1.15 m/s)')

  controller.update(0.55) // enter complete
  assert.equal(controller.state, WALL_ALCOVE_STATES.ENTERING_TURN_ADJUST, 'State advances to entering_turn_adjust')

  controller.update(0.25) // turn adjust complete
  assert.equal(controller.state, WALL_ALCOVE_STATES.ENTERING_SETTLE, 'State advances to entering_settle')

  controller.update(0.20) // settle -> commit concealed
  assert.equal(controller.state, WALL_ALCOVE_STATES.CONCEALED, 'State is concealed inside wall alcove')
  assert.equal(controller.isConcealed(), true, 'isConcealed() returns true')

  const animPayload = controller.getAnimatorPayload()
  assert.ok(animPayload, 'Animator payload returned when active')
  assert.equal(animPayload.crouch, 0.25, 'Concealed crouch posture active')

  console.log('4. Verifying exit and recovery behavior...')
  const exitRes = controller.startExit({ forced: false })
  assert.equal(exitRes.handled, true, 'startExit succeeds')
  assert.equal(controller.state, WALL_ALCOVE_STATES.EXITING_PREPARE, 'State is exiting_prepare')

  controller.update(0.25) // prepare
  assert.equal(controller.state, WALL_ALCOVE_STATES.EXITING_STEP_OUT, 'State advances to exiting_step_out')

  controller.update(0.55) // step out complete
  assert.equal(controller.state, WALL_ALCOVE_STATES.EXITING_STAND, 'State advances to exiting_stand')

  controller.update(0.30) // stand complete
  assert.equal(controller.state, WALL_ALCOVE_STATES.IDLE, 'State returns to IDLE after exit complete')
  assert.equal(controller.isActive(), false, 'Controller inactive')

  console.log('5. Verifying non-regression of other hiding spots...')
  assert.ok(engine.metalCupboardController, 'Metal cupboard controller intact')
  assert.ok(engine.elevatedPlatformController, 'Elevated platform controller intact')
  assert.ok(engine.pipeCrawlspaceController, 'Pipe crawlspace controller intact')
  assert.ok(engine.machineryController, 'Machinery controller intact')

  engine.dispose()
  console.log('All Wall Alcove Hiding tests passed successfully!')
}

runTests().catch((err) => {
  console.error('Wall Alcove Test Suite Failed:', err)
  throw err
})
