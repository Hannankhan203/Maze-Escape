import assert from 'node:assert/strict'
import * as THREE from 'three'
import {
  HIDING_SPOT_CONFIG,
  HIDING_SPOT_TYPES,
} from '../mechanics/hidingConfig.js'
import { CELL_SIZE, gridToWorld } from '../world/worldCoords.js'
import { MazeSceneEngine } from './MazeSceneEngine.js'
import {
  HEAVY_CURTAINS_STATES,
} from './HeavyCurtainsHidingController.js'
import { CAMERA_MODES } from './CameraRig.js'
import {
  buildHidingSpotMesh,
  disposeHidingSpotMesh,
} from './buildHidingSpots.js'

console.log('--- Heavy Industrial Curtains Hiding & Natural Walk-In Suite (MAZE-HIDING-HEAVY-CURTAINS-001) ---')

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

function createTestMazeWithCurtains({
  spotId = 'curtains-test-1',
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
        type: HIDING_SPOT_TYPES.HEAVY_INDUSTRIAL_CURTAINS,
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
  console.log('1. Verifying Heavy Industrial Curtains widened & deepened placement specs...')
  const cfg = HIDING_SPOT_CONFIG[HIDING_SPOT_TYPES.HEAVY_INDUSTRIAL_CURTAINS]
  assert.equal(cfg.type, HIDING_SPOT_TYPES.HEAVY_INDUSTRIAL_CURTAINS, 'Curtains type matches')
  assert.equal(cfg.enclosure, 'semi_enclosed', 'Curtains enclosure is semi_enclosed')
  assert.equal(cfg.placement.halfWidth, 0.94, 'Widened halfWidth is 0.94')
  assert.equal(cfg.placement.halfDepthBack, 0.52, 'Deepened halfDepthBack is 0.52')
  assert.equal(cfg.placement.interiorLocal.z, -0.16, 'Deepened interiorLocal.z is -0.16')

  console.log('2. Verifying 3D mesh construction & articulated strip panels...')
  const curtainsRoot = buildHidingSpotMesh(
    {
      id: 'curtains-mesh-1',
      type: HIDING_SPOT_TYPES.HEAVY_INDUSTRIAL_CURTAINS,
      x: 10,
      y: 0,
      z: 15,
      wallYaw: 0,
    },
    { qualityPreset: 'high' }
  )
  assert.ok(curtainsRoot instanceof THREE.Group, 'Curtains mesh is a THREE.Group')
  assert.equal(curtainsRoot.userData.hidingSpotType, HIDING_SPOT_TYPES.HEAVY_INDUSTRIAL_CURTAINS, 'User data type matches')
  assert.ok(Array.isArray(curtainsRoot.userData.curtainStrips), 'Curtain strips array attached')
  assert.equal(curtainsRoot.userData.curtainStrips.length, 6, '6 articulated curtain strips built')

  disposeHidingSpotMesh(curtainsRoot)

  console.log('3. Verifying HeavyCurtainsHidingController entry, natural walking, and concealment...')
  const maze = createTestMazeWithCurtains()
  const engine = createTestEngine(maze, { cameraMode: CAMERA_MODES.THIRD_PERSON })
  engine.setMaze(maze)

  const spot = engine.hidingSpotManager.getHidingSpot('curtains-test-1')
  assert.ok(spot, 'Heavy curtains spot registered in manager')

  const controller = engine.heavyCurtainsController
  assert.ok(controller, 'HeavyCurtainsHidingController present on engine')

  // Position player near curtains entry
  engine._playerWorldPos.x = spot.entryAnchor.x
  engine._playerWorldPos.y = 0
  engine._playerWorldPos.z = spot.entryAnchor.z + 0.6

  const startRes = controller.startEntry(spot, { spottedEntering: false })
  assert.equal(startRes.handled, true, 'startEntry succeeds')
  assert.equal(controller.state, HEAVY_CURTAINS_STATES.ENTERING_APPROACH, 'State is entering_approach')

  // Step through natural walking entry phases
  controller.update(0.38) // approach complete
  assert.equal(controller.state, HEAVY_CURTAINS_STATES.ENTERING_REACH_CURTAIN, 'State advances to entering_reach_curtain')
  assert.equal(engine._motionSample.moved, true, 'Walking motion active during entry translation')
  assert.equal(engine._motionSample.actualSpeed, 1.15, 'Walking speed matches human natural pace (1.15 m/s)')

  controller.update(0.24) // reach complete
  assert.equal(controller.state, HEAVY_CURTAINS_STATES.ENTERING_SWEEP_CURTAIN, 'State advances to entering_sweep_curtain')

  controller.update(0.34) // sweep complete
  assert.equal(controller.state, HEAVY_CURTAINS_STATES.ENTERING_WALK_THROUGH, 'State advances to entering_walk_through')

  controller.update(0.50) // walk through complete
  assert.equal(controller.state, HEAVY_CURTAINS_STATES.ENTERING_TURN_ADJUST, 'State advances to entering_turn_adjust')

  controller.update(0.24) // turn adjust complete
  assert.equal(controller.state, HEAVY_CURTAINS_STATES.ENTERING_SETTLE, 'State advances to entering_settle')

  controller.update(0.20) // settle -> commit concealed
  assert.equal(controller.state, HEAVY_CURTAINS_STATES.CONCEALED, 'State is concealed behind heavy curtains')
  assert.equal(controller.isConcealed(), true, 'isConcealed() returns true')

  const animPayload = controller.getAnimatorPayload()
  assert.ok(animPayload, 'Animator payload returned when active')
  assert.equal(animPayload.crouch, 0.15, 'Concealed crouch posture active')

  console.log('4. Verifying exit and recovery behavior...')
  const exitRes = controller.startExit({ forced: false })
  assert.equal(exitRes.handled, true, 'startExit succeeds')
  assert.equal(controller.state, HEAVY_CURTAINS_STATES.EXITING_PREPARE, 'State is exiting_prepare')

  controller.update(0.22) // prepare
  assert.equal(controller.state, HEAVY_CURTAINS_STATES.EXITING_SWEEP_CURTAIN, 'State advances to exiting_sweep_curtain')

  controller.update(0.30) // sweep complete
  assert.equal(controller.state, HEAVY_CURTAINS_STATES.EXITING_STEP_OUT, 'State advances to exiting_step_out')

  controller.update(0.48) // step out complete
  assert.equal(controller.state, HEAVY_CURTAINS_STATES.EXITING_STAND, 'State advances to exiting_stand')

  controller.update(0.26) // stand complete
  assert.equal(controller.state, HEAVY_CURTAINS_STATES.IDLE, 'State returns to IDLE after exit complete')
  assert.equal(controller.isActive(), false, 'Controller inactive')

  console.log('5. Verifying non-regression of other hiding spots...')
  assert.ok(engine.metalCupboardController, 'Metal cupboard controller intact')
  assert.ok(engine.elevatedPlatformController, 'Elevated platform controller intact')
  assert.ok(engine.pipeCrawlspaceController, 'Pipe crawlspace controller intact')
  assert.ok(engine.machineryController, 'Machinery controller intact')
  assert.ok(engine.wallAlcoveController, 'Wall alcove controller intact')

  engine.dispose()
  console.log('All Heavy Industrial Curtains tests passed successfully!')
}

runTests().catch((err) => {
  console.error('Heavy Curtains Test Suite Failed:', err)
  throw err
})
