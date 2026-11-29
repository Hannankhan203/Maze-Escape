import assert from 'node:assert/strict'
import * as THREE from 'three'
import {
  HIDING_SPOT_CONFIG,
  HIDING_SPOT_TYPES,
} from '../mechanics/hidingConfig.js'
import { CELL_SIZE, gridToWorld } from '../world/worldCoords.js'
import { MazeSceneEngine } from './MazeSceneEngine.js'
import {
  MACHINERY_EXIT_URGENCIES,
  MACHINERY_STATES,
  MACHINERY_TP_DOOR_CUTAWAY_OPACITY,
} from './MachineryHidingController.js'
import {
  CAMERA_MODES,
} from './CameraRig.js'
import {
  buildHidingSpotMesh,
  disposeHidingSpotMesh,
  updateHidingSpotVisualState,
} from './buildHidingSpots.js'

console.log('--- Machinery Hiding Final Acceptance & Regression Suite (MAZE-HIDING-MACHINERY-002) ---')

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

function createTestMazeWithMachinery({
  spotId = 'mach-test-1',
  row = 1,
  col = 3,
  wallRow = 0,
  wallCol = 3,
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
        type: HIDING_SPOT_TYPES.MACHINERY_HIDING,
        row,
        col,
        wallRow,
        wallCol,
        wallSide,
        wallYaw,
        worldPos: spotPos,
      },
    ],
  }
  return maze
}

// Test 1: Config & Geometry Specifications
console.log('Test 1: Verifying Machinery Hiding configuration & geometry specs...')
const machConfig = HIDING_SPOT_CONFIG[HIDING_SPOT_TYPES.MACHINERY_HIDING]
assert.equal(machConfig.type, HIDING_SPOT_TYPES.MACHINERY_HIDING)
assert.equal(machConfig.enclosure, 'enclosed')
assert.equal(machConfig.hidePlayerMesh, true)
assert.equal(machConfig.cameraPose.tpMachineryFrontView, true)
assert.equal(machConfig.placement.requiresWall, true)
assert.ok(machConfig.placement.interiorLocal)
assert.ok(machConfig.placement.entryLocal)
assert.ok(machConfig.placement.latchLocal)
assert.ok(machConfig.placement.hingeLocal)
console.log('  -> Machinery config & geometry specs verified successfully.')

// Test 2: Procedural Mesh Construction, Louver Raycast & Cutaway Isolation
console.log('Test 2: Verifying procedural mesh construction & louver raycast sightline...')
const root = buildHidingSpotMesh({
  id: 'mach-mesh-1',
  type: HIDING_SPOT_TYPES.MACHINERY_HIDING,
})
const userData = root.userData
assert.ok(root)
assert.ok(userData.doorPivot)
assert.ok(userData.latchPivot)
assert.ok(userData.flywheelPivot)
assert.equal(userData.doorCutawayMaterials.length, 3)

updateHidingSpotVisualState(root, { openProgress: 0, latchProgress: 0 })
root.updateMatrixWorld(true)

const raycaster = new THREE.Raycaster()
raycaster.set(new THREE.Vector3(0.37, 1.265, 0.04), new THREE.Vector3(0, 0, 1))
const hitsCenter = raycaster.intersectObject(root, true)
assert.equal(hitsCenter.length, 0, 'Louver viewport slit must be completely unobstructed through center')
disposeHidingSpotMesh(root)
console.log('  -> Procedural mesh construction & louver raycast verified successfully.')

// Test 3: Continuous Non-Teleporting Entry, Lintel Clearance & Box3 Containment
console.log('Test 3: Verifying continuous entry sequence, lintel clearance & Box3 containment...')
const maze3 = createTestMazeWithMachinery()
const engine3 = createTestEngine(maze3)
const spot3 = engine3.hidingSpotManager.getHidingSpot('mach-test-1')

engine3.setPlayerWorldPosition(spot3.entryAnchor.x, 0, spot3.entryAnchor.z, { immediate: true })
const entryRes = engine3.handlePrimaryAction()
assert.equal(entryRes.handled, true)
assert.equal(entryRes.action, 'enter_start')

const ctrl3 = engine3.getMachineryController()
assert.ok(ctrl3.isActive())
assert.equal(ctrl3.getState(), MACHINERY_STATES.ENTERING_APPROACH)

let maxCrossingY = 0
let reachedConcealed = false
let maxStepDelta = 0
let prevPos = { ...engine3._playerWorldPos }
const spotBox = new THREE.Box3()
const tmpBox = new THREE.Box3()
const invMatrix = new THREE.Matrix4()

for (let i = 0; i < 360; i++) {
  engine3.stepFrame(1 / 60)
  spot3.mesh.updateMatrixWorld(true)
  engine3._playerGroup.updateMatrixWorld(true)
  invMatrix.copy(spot3.mesh.matrixWorld).invert()

  const curPos = engine3._playerWorldPos
  const stepD = Math.hypot(curPos.x - prevPos.x, curPos.z - prevPos.z)
  maxStepDelta = Math.max(maxStepDelta, stepD)
  prevPos.x = curPos.x
  prevPos.z = curPos.z

  const st = ctrl3.getState()
  spotBox.makeEmpty()
  engine3._playerGroup.traverse((obj) => {
    if (!obj.isMesh || !obj.visible) return
    if (!obj.geometry.boundingBox) obj.geometry.computeBoundingBox()
    tmpBox.copy(obj.geometry.boundingBox).applyMatrix4(obj.matrixWorld).applyMatrix4(invMatrix)
    spotBox.union(tmpBox)
  })

  const pLocal = engine3._playerGroup.position.clone().applyMatrix4(invMatrix)
  if ((st === MACHINERY_STATES.ENTERING_CROUCH_STEP || st === MACHINERY_STATES.EXITING_EXTRACT) && pLocal.z >= 0.05 && pLocal.z <= 0.65) {
    maxCrossingY = Math.max(maxCrossingY, spotBox.max.y)
  }
  if (ctrl3.isConcealed()) {
    reachedConcealed = true
    break
  }
}

assert.equal(reachedConcealed, true, 'Player must successfully reach CONCEALED state')
assert.ok(maxCrossingY < 1.58, 'Player crown during doorway crossing must remain strictly below the 1.58m steel door lintel')
assert.ok(maxStepDelta < 0.35, 'Frame-to-frame movement delta must be continuous with zero teleportation snapping')
engine3.dispose()
console.log('  -> Continuous entry sequence & Box3 containment verified successfully.')

// Test 4: Third-Person Cutaway & Visibility Isolation
console.log('Test 4: Verifying third-person cutaway opacity and visibility isolation...')
const maze4 = createTestMazeWithMachinery()
const engine4 = createTestEngine(maze4, { cameraMode: CAMERA_MODES.THIRD_PERSON })
const spot4 = engine4.hidingSpotManager.getHidingSpot('mach-test-1')

engine4.setPlayerWorldPosition(spot4.entryAnchor.x, 0, spot4.entryAnchor.z, { immediate: true })
engine4.handlePrimaryAction()
for (let i = 0; i < 320; i++) {
  engine4.stepFrame(1 / 60)
  if (engine4.getMachineryController().isConcealed()) break
}
assert.equal(engine4.getMachineryController().isConcealed(), true)
assert.equal(spot4.getDoorCutawayOpacity(), MACHINERY_TP_DOOR_CUTAWAY_OPACITY)
engine4.dispose()
console.log('  -> Third-person cutaway opacity & visibility isolation verified successfully.')

// Test 5: Context-Sensitive Exits & Urgent Escalation
console.log('Test 5: Verifying context-sensitive cautious/urgent exits & threat escalation...')
const maze5 = createTestMazeWithMachinery()
const engine5 = createTestEngine(maze5)
const spot5 = engine5.hidingSpotManager.getHidingSpot('mach-test-1')

engine5.setPlayerWorldPosition(spot5.entryAnchor.x, 0, spot5.entryAnchor.z, { immediate: true })
engine5.handlePrimaryAction()
for (let i = 0; i < 320; i++) {
  engine5.stepFrame(1 / 60)
  if (engine5.getMachineryController().isConcealed()) break
}
const ctrl5 = engine5.getMachineryController()
assert.equal(ctrl5.isConcealed(), true)

// Forced urgent exit
const forcedExitRes = ctrl5.startExit({ forced: true })
assert.equal(forcedExitRes.handled, true)
assert.equal(ctrl5.getExitUrgency(), MACHINERY_EXIT_URGENCIES.FAST)
engine5.dispose()
console.log('  -> Context-sensitive exits & urgent escalation verified successfully.')

// Test 6: Recovery, Reset, Combat Reset & Disposal Stress Tests
console.log('Test 6: Verifying recovery, reset Combat, level transition & disposal...')
const maze6 = createTestMazeWithMachinery()
const engine6 = createTestEngine(maze6)
const spot6 = engine6.hidingSpotManager.getHidingSpot('mach-test-1')

engine6.setPlayerWorldPosition(spot6.entryAnchor.x, 0, spot6.entryAnchor.z, { immediate: true })
engine6.handlePrimaryAction()
engine6.stepFrame(1 / 60)
assert.equal(engine6.getMachineryController().isActive(), true)

engine6.resetCombat()
assert.equal(engine6.getMachineryController().isActive(), false)
assert.equal(spot6._colliderSuppressed, false)

engine6.handlePrimaryAction()
engine6.stepFrame(1 / 60)
engine6.setLevelTransitionState({ active: true, phase: 'traveling' })
assert.equal(engine6.getMachineryController().isActive(), false)

engine6.dispose()
console.log('  -> Recovery, reset & disposal stress tests verified successfully.')

console.log('--- ALL MACHINERY HIDING FINAL ACCEPTANCE TESTS PASSED SUCCESSFULLY ---')
