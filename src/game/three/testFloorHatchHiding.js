import assert from 'node:assert/strict'
import {
  HIDING_SPOT_CONFIG,
  HIDING_SPOT_TYPES,
} from '../mechanics/hidingConfig.js'
import { CELL_SIZE, gridToWorld } from '../world/worldCoords.js'
import { MazeSceneEngine } from './MazeSceneEngine.js'
import {
  FLOOR_HATCH_EXIT_URGENCIES,
  FLOOR_HATCH_STATES,
  FLOOR_HATCH_TP_CUTAWAY_OPACITY,
} from './FloorHatchHidingController.js'
import { CAMERA_MODES } from './CameraRig.js'
import {
  buildHidingSpotMesh,
  disposeHidingSpotMesh,
  updateHidingSpotVisualState,
} from './buildHidingSpots.js'

console.log('--- Floor Hatch Hiding Implementation & Acceptance Suite (MAZE-HIDING-FLOOR-HATCH-001) ---')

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

function createTestMazeWithHatch({
  spotId = 'hatch-test-1',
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
        type: HIDING_SPOT_TYPES.FLOOR_HATCH,
        row,
        col,
        wallSide,
        wallYaw,
        worldPos: spotPos,
      },
    ],
  }
  return maze
}

// -----------------------------------------------------------------------------
// Test 1: Configuration & Geometry Specifications
// -----------------------------------------------------------------------------
console.log('Test 1: Verifying Floor Hatch configuration & geometry specs...')
const hatchConfig = HIDING_SPOT_CONFIG[HIDING_SPOT_TYPES.FLOOR_HATCH]
assert.ok(hatchConfig, 'FLOOR_HATCH config must exist')
assert.equal(hatchConfig.type, HIDING_SPOT_TYPES.FLOOR_HATCH)
assert.equal(hatchConfig.enclosure, 'enclosed')
assert.equal(
  hatchConfig.hidePlayerMesh,
  false,
  'hidePlayerMesh MUST be false to ensure third-person player visibility'
)
assert.equal(hatchConfig.concealment, 1.0)
assert.equal(hatchConfig.cameraPose.playerOffsetY, -1.02)
assert.equal(hatchConfig.placement.interiorLocal.y, -1.02)
assert.equal(hatchConfig.placement.entryLocal.z, 1.05)
assert.equal(hatchConfig.placement.wallGap, 0.22)
assert.equal(hatchConfig.placement.pitHalfW, 0.56)
assert.equal(hatchConfig.placement.pitHalfD, 0.56)
console.log('  -> Configuration & geometry specifications verified.')

// -----------------------------------------------------------------------------
// Test 2: Procedural Mesh, Hinge Pivot, Ladder & Translucent Cutaway Isolation
// -----------------------------------------------------------------------------
console.log('Test 2: Verifying procedural mesh, lid hinge pivot, ladder, and cutaway isolation...')
const root = buildHidingSpotMesh({
  id: 'hatch-mesh-1',
  type: HIDING_SPOT_TYPES.FLOOR_HATCH,
})
assert.ok(root, 'Root mesh group must be created')
const ud = root.userData
assert.ok(ud.hatchLidPivot, 'userData.hatchLidPivot must exist')
assert.equal(ud.hatchLidPivot.position.y, 0.12, 'Lid pivot Y must be raised above floor collar')
assert.equal(ud.hatchLidPivot.position.z, -0.55, 'Lid pivot Z must be at rear hinge (z = -0.55m)')
assert.ok(ud.ladderGroup, 'userData.ladderGroup must exist')

assert.ok(Array.isArray(ud.doorCutawayMaterials), 'userData.doorCutawayMaterials must be an array')
assert.equal(ud.doorCutawayMaterials.length, 2, 'Should isolate lid and hazard stripe materials')
assert.ok(Array.isArray(ud.doorCutawayMeshes), 'userData.doorCutawayMeshes must be an array')
assert.equal(ud.doorCutawayMeshes.length, 3, 'Should include lid plate, warning bar, and wheel latch')

// Check closed state
updateHidingSpotVisualState(root, { openProgress: 0, doorCutawayOpacity: 1 })
assert.ok(Math.abs(ud.hatchLidPivot.rotation.x) < 1e-5, 'Closed hatch lid rotation must be 0')
for (const mat of ud.doorCutawayMaterials) {
  assert.equal(mat.transparent, false, 'Closed 100% opaque lid must not be transparent')
  assert.equal(mat.opacity, 1)
  assert.equal(mat.depthWrite, true)
}

// Check open state
updateHidingSpotVisualState(root, { openProgress: 1, doorCutawayOpacity: 1 })
const maxAngle = Math.PI * 0.58
assert.ok(
  Math.abs(ud.hatchLidPivot.rotation.x - (-maxAngle)) < 1e-4,
  `Open hatch lid should rotate to approx -${maxAngle.toFixed(3)} rad (got ${ud.hatchLidPivot.rotation.x})`
)

// Check third-person translucent cutaway state (opacity = 0.28)
updateHidingSpotVisualState(root, {
  openProgress: 0,
  doorCutawayOpacity: FLOOR_HATCH_TP_CUTAWAY_OPACITY,
})
assert.ok(Math.abs(ud.hatchLidPivot.rotation.x) < 1e-5)
for (const mat of ud.doorCutawayMaterials) {
  assert.equal(mat.transparent, true, 'Translucent cutaway lid must be transparent')
  assert.ok(
    Math.abs(mat.opacity - FLOOR_HATCH_TP_CUTAWAY_OPACITY) < 1e-4,
    `Cutaway opacity should be ${FLOOR_HATCH_TP_CUTAWAY_OPACITY}`
  )
  assert.equal(mat.depthWrite, false, 'Translucent cutaway must disable depthWrite to reveal interior')
}

// Ensure pit concrete walls and ladder are NOT made translucent
for (const mat of ud.materials) {
  if (!ud.doorCutawayMaterials.includes(mat) && mat !== ud.indicatorMat) {
    assert.equal(mat.depthWrite, true, 'Pit walls and ladder materials must keep depthWrite = true')
  }
}

disposeHidingSpotMesh(root)
console.log('  -> Procedural mesh, lid hinge pivot, ladder, and cutaway isolation verified.')

// -----------------------------------------------------------------------------
// Test 3: Continuous Animated Entry & Depth Descent
// -----------------------------------------------------------------------------
console.log('Test 3: Verifying continuous animated entry, ladder climb-down, and smooth lid closure...')
const maze3 = createTestMazeWithHatch()
const engine3 = createTestEngine(maze3)
const spot3 = engine3.hidingSpotManager.getHidingSpot('hatch-test-1')
assert.ok(spot3, 'Hatch spot agent must exist in hiding spot manager')

// Position player in interaction range of hatch entry anchor
engine3.setPlayerWorldPosition(spot3.entryAnchor.x, 0, spot3.entryAnchor.z, { immediate: true })

const controller3 = engine3.getFloorHatchController()
assert.ok(controller3, 'engine.getFloorHatchController() must return instance')

const entryResult = engine3.handlePrimaryAction()
assert.ok(entryResult.handled, 'Hiding entry must be handled')
assert.equal(controller3.isActive(), true, 'Controller must be active')
assert.equal(controller3.getState(), FLOOR_HATCH_STATES.ENTERING_APPROACH)

// Track player vertical Y coordinates through each sub-phase
const yProgression = []
const subPhasesSeen = new Set()

// Step through full entry sequence in small deltas
for (let i = 0; i < 180; i += 1) {
  engine3.stepFrame(0.016)
  const st = controller3.getState()
  subPhasesSeen.add(st)
  const py = engine3.getPlayerWorldPosition().y
  yProgression.push({ state: st, y: py })

  if (st === FLOOR_HATCH_STATES.CONCEALED) break
}

assert.ok(subPhasesSeen.has(FLOOR_HATCH_STATES.ENTERING_APPROACH), 'Must pass ENTERING_APPROACH')
assert.ok(subPhasesSeen.has(FLOOR_HATCH_STATES.ENTERING_CROUCH_REACH), 'Must pass ENTERING_CROUCH_REACH')
assert.ok(subPhasesSeen.has(FLOOR_HATCH_STATES.ENTERING_OPEN_HATCH), 'Must pass ENTERING_OPEN_HATCH')
assert.ok(subPhasesSeen.has(FLOOR_HATCH_STATES.ENTERING_TURN_STEP_DOWN), 'Must pass ENTERING_TURN_STEP_DOWN')
assert.ok(subPhasesSeen.has(FLOOR_HATCH_STATES.ENTERING_CLIMB_DOWN), 'Must pass ENTERING_CLIMB_DOWN')
assert.ok(subPhasesSeen.has(FLOOR_HATCH_STATES.ENTERING_SETTLE), 'Must pass ENTERING_SETTLE')
assert.ok(subPhasesSeen.has(FLOOR_HATCH_STATES.ENTERING_CLOSE_HATCH), 'Must pass ENTERING_CLOSE_HATCH')
assert.equal(controller3.getState(), FLOOR_HATCH_STATES.CONCEALED, 'Must reach CONCEALED state')

// Verify final interior descent position
const finalPos = engine3.getPlayerWorldPosition()
assert.ok(
  Math.abs(finalPos.y - (-1.02)) < 1e-2,
  `Player final Y must settle at -1.02m inside maintenance pit (got ${finalPos.y})`
)

// Verify vertical progression had intermediate steps between 0 and -1.02 (continuous descent)
const intermediateY = yProgression.filter((p) => p.y < -0.1 && p.y > -0.95)
assert.ok(
  intermediateY.length >= 5,
  `Descent must be continuous over multiple frames (got ${intermediateY.length} intermediate samples)`
)

// Ensure each step downward was monotonic or non-abrupt (no jumping up)
for (let i = 1; i < yProgression.length; i += 1) {
  const diff = yProgression[i].y - yProgression[i - 1].y
  assert.ok(diff <= 0.05, `Player must not jump upwards during entry descent (diff: ${diff})`)
}

console.log('  -> Continuous animated entry, ladder climb-down, and smooth lid closure verified.')

// -----------------------------------------------------------------------------
// Test 4: Third-Person Player Visibility & Camera Look-Down Angle
// -----------------------------------------------------------------------------
console.log('Test 4: Verifying third-person player visibility & camera look-down angle...')
// engine3 is currently in THIRD_PERSON mode and CONCEALED
engine3.syncPlayerVisibility()

assert.equal(
  engine3._playerGroup.visible,
  true,
  'CRITICAL: Player group MUST be visible in third-person view while concealed in floor hatch'
)

// Check door cutaway opacity in third-person mode
assert.ok(
  Math.abs(controller3.getDoorCutawayOpacity() - FLOOR_HATCH_TP_CUTAWAY_OPACITY) < 0.02,
  `Cutaway opacity in third-person should be approx ${FLOOR_HATCH_TP_CUTAWAY_OPACITY}`
)

// Verify camera look-at Y reaches below floor surface
engine3.cameraRig.setPlayerPosition(finalPos.x, finalPos.y, finalPos.z)
engine3.cameraRig.update(0.016)
const lookAt = engine3.cameraRig._targetLookAt
assert.ok(
  lookAt.y < 0.25,
  `Camera targetLookAt.y must look down into the pit towards concealed player (got ${lookAt.y})`
)

// Switch to FIRST_PERSON mode and verify cutaway becomes solid 1.0
engine3.cameraRig.setMode(CAMERA_MODES.FIRST_PERSON)
engine3.syncPlayerVisibility()
assert.equal(controller3.getDoorCutawayOpacity(), 1.0, 'In first-person, door cutaway opacity must be 1.0')

// Switch back to THIRD_PERSON
engine3.cameraRig.setMode(CAMERA_MODES.THIRD_PERSON)
engine3.syncPlayerVisibility()
assert.ok(
  controller3.getDoorCutawayOpacity() <= FLOOR_HATCH_TP_CUTAWAY_OPACITY + 0.01,
  'Switching back to third-person must restore translucent cutaway'
)

console.log('  -> Third-person player visibility & camera look-down angle verified.')

// -----------------------------------------------------------------------------
// Test 5: Cautious Exit vs Fast Exit Sequences
// -----------------------------------------------------------------------------
console.log('Test 5: Verifying cautious exit and fast exit under enemy pressure...')
// Cautious exit (no enemies nearby)
const exitRes = engine3.handleSecondaryAction()
assert.ok(exitRes.handled, 'Exit action must be handled')
assert.equal(controller3.getExitUrgency(), FLOOR_HATCH_EXIT_URGENCIES.CAUTIOUS)
assert.equal(controller3.getState(), FLOOR_HATCH_STATES.EXITING_PREPARE)

// Step through exit
const exitPhasesSeen = new Set()
for (let i = 0; i < 200; i += 1) {
  engine3.stepFrame(0.016)
  exitPhasesSeen.add(controller3.getState())
  if (!controller3.isActive()) break
}

assert.ok(exitPhasesSeen.has(FLOOR_HATCH_STATES.EXITING_PREPARE))
assert.ok(exitPhasesSeen.has(FLOOR_HATCH_STATES.EXITING_OPEN_HATCH))
assert.ok(exitPhasesSeen.has(FLOOR_HATCH_STATES.EXITING_CLIMB_UP))
assert.ok(exitPhasesSeen.has(FLOOR_HATCH_STATES.EXITING_CLOSE_STAND))
assert.equal(controller3.isActive(), false, 'Controller must return to IDLE after exit completes')

const exitPos = engine3.getPlayerWorldPosition()
assert.equal(exitPos.y, 0, 'Player Y must return to ground level 0 after exit')
assert.equal(spot3.isOccupied, false, 'Spot must be marked unoccupied')
assert.equal(spot3._colliderSuppressed, false, 'Spot collider suppression must be released')

// Test Fast Exit under enemy chase
controller3.startEntry(spot3, { spottedEntering: false })
// Fast-forward to concealed
for (let i = 0; i < 180; i += 1) {
  engine3.stepFrame(0.016)
  if (controller3.isConcealed()) break
}
assert.equal(controller3.isConcealed(), true)

// Force exit (e.g. enemy discovery or forced egress)
const fastExitRes = controller3.startExit({ forced: true })
assert.equal(fastExitRes.urgency, FLOOR_HATCH_EXIT_URGENCIES.FAST)
assert.equal(controller3.getExitUrgency(), FLOOR_HATCH_EXIT_URGENCIES.FAST)

// Step fast exit to completion
for (let i = 0; i < 120; i += 1) {
  engine3.stepFrame(0.016)
  if (!controller3.isActive()) break
}
assert.equal(controller3.isActive(), false)
assert.equal(engine3.getPlayerWorldPosition().y, 0)
console.log('  -> Cautious exit and fast exit verified.')

// -----------------------------------------------------------------------------
// Test 6: Damage Interruption & Graceful Recovery
// -----------------------------------------------------------------------------
console.log('Test 6: Verifying damage interruption & graceful recovery...')
controller3.startEntry(spot3, { spottedEntering: false })
// Advance to climbing down
for (let i = 0; i < 60; i += 1) {
  engine3.stepFrame(0.016)
  if (controller3.getState() === FLOOR_HATCH_STATES.ENTERING_CLIMB_DOWN) break
}
assert.equal(controller3.getState(), FLOOR_HATCH_STATES.ENTERING_CLIMB_DOWN)

// Receive non-lethal damage during entry
engine3.applyDamage(15)
// Damage triggers urgent exit
assert.ok(controller3.isExiting(), 'Damage during entry must initiate exit')
assert.equal(controller3.getExitUrgency(), FLOOR_HATCH_EXIT_URGENCIES.FAST)

// Run to completion
for (let i = 0; i < 120; i += 1) {
  engine3.stepFrame(0.016)
  if (!controller3.isActive()) break
}
assert.equal(controller3.isActive(), false)
assert.equal(engine3.getPlayerWorldPosition().y, 0)

// Test lethal damage (cancel immediate)
controller3.startEntry(spot3, { spottedEntering: false })
assert.equal(controller3.isActive(), true)
controller3.handleDamage({ lethal: true })
assert.equal(controller3.isActive(), false, 'Lethal damage must immediately deactivate controller')
assert.equal(spot3.isOccupied, false)
console.log('  -> Damage interruption & graceful recovery verified.')

// -----------------------------------------------------------------------------
// Test 7: Movement Blocking & Input Protection
// -----------------------------------------------------------------------------
console.log('Test 7: Verifying movement blocking & input protection...')
controller3.startEntry(spot3, { spottedEntering: false })
assert.equal(controller3.isBlockingMovement(), true, 'Controller must block standard movement while active')

// Attempt movement update while active
const moveRes = engine3.stepMovement(
  { forwardAxis: 1, strafeAxis: 0, sprint: false },
  0.016
)
assert.equal(moveRes.moved, false, 'Movement input must be blocked while climbing/hiding in hatch')

controller3.cancel({ restorePosition: true })
assert.equal(controller3.isBlockingMovement(), false)
console.log('  -> Movement blocking & input protection verified.')

// -----------------------------------------------------------------------------
// Test 8: Level Transition & Engine Disposal
// -----------------------------------------------------------------------------
console.log('Test 8: Verifying level transition cancel & engine disposal cleanup...')
controller3.startEntry(spot3, { spottedEntering: false })
assert.equal(controller3.isActive(), true)

// Trigger transition cancel
controller3.cancel({ immediate: true, reason: 'level_transition' })
assert.equal(controller3.isActive(), false)
assert.equal(spot3.isOccupied, false)
assert.equal(spot3._colliderSuppressed, false)

engine3.dispose()
assert.equal(engine3.isDisposed, true)
console.log('  -> Level transition & engine disposal cleanup verified.')

console.log('--- ALL FLOOR HATCH HIDING ACCEPTANCE TESTS PASSED SUCCESSFULLY! ---')
