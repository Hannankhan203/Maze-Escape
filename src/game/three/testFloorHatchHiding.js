import assert from 'node:assert/strict'
import * as THREE from 'three'
import {
  HIDING_SPOT_CONFIG,
  HIDING_SPOT_TYPES,
} from '../mechanics/hidingConfig.js'
import { CELL_SIZE, gridToWorld } from '../world/worldCoords.js'
import { MazeSceneEngine } from './MazeSceneEngine.js'
import {
  FLOOR_HATCH_ANIM_MODES,
  FLOOR_HATCH_EXIT_URGENCIES,
  FLOOR_HATCH_STATES,
  FLOOR_HATCH_TP_CUTAWAY_OPACITY,
} from './FloorHatchHidingController.js'
import {
  CAMERA_MODES,
  THIRD_PERSON_CAMERA_MODES,
} from './CameraRig.js'
import { ENEMY_STATES } from './EnemyAgent.js'
import {
  buildHidingSpotMesh,
  disposeHidingSpotMesh,
  updateHidingSpotVisualState,
} from './buildHidingSpots.js'

console.log('--- Floor Hatch Hiding Final Acceptance & Geometry Suite (MAZE-HIDING-FLOOR-HATCH-002) ---')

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
  extraSpots = [],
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
      ...extraSpots,
    ],
  }
  return maze
}

function measureLocalPart(root, namePattern) {
  root.updateMatrixWorld(true)
  const box = new THREE.Box3()
  let found = 0
  root.traverse((c) => {
    if (
      c.isMesh &&
      (typeof namePattern === 'string'
        ? c.name === namePattern
        : namePattern.test(c.name))
    ) {
      box.expandByObject(c)
      found += 1
    }
  })
  return found > 0 ? box : null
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
assert.equal(hatchConfig.cameraPose.playerOffsetY, -1.24)
assert.equal(hatchConfig.cameraPose.eyeHeight, 1.14)
assert.equal(hatchConfig.cameraPose.tpFollowDistance, 1.28)
assert.equal(hatchConfig.cameraPose.tpFollowHeight, 1.98)
assert.equal(hatchConfig.placement.interiorLocal.y, -1.24)
assert.equal(hatchConfig.placement.interiorLocal.z, -0.08)
assert.equal(hatchConfig.placement.entryLocal.z, 1.05)
assert.equal(hatchConfig.placement.wallGap, 0.22)
assert.equal(hatchConfig.placement.pitHalfW, 0.56)
assert.equal(hatchConfig.placement.pitHalfD, 0.56)
console.log('  -> Configuration & geometry specifications verified.')

// -----------------------------------------------------------------------------
// Test 2: Procedural Mesh, Lid Sweep Clearance, Front Ladder & Cutaway Isolation
// -----------------------------------------------------------------------------
console.log('Test 2: Verifying procedural mesh, lid hinge sweep, front ladder & cutaway isolation...')
const root = buildHidingSpotMesh({
  id: 'hatch-mesh-1',
  type: HIDING_SPOT_TYPES.FLOOR_HATCH,
})
const siblingRoot = buildHidingSpotMesh({
  id: 'hatch-mesh-2',
  type: HIDING_SPOT_TYPES.FLOOR_HATCH,
})
assert.ok(root && siblingRoot, 'Root & sibling hatch mesh groups must be created')
const ud = root.userData
assert.ok(ud.hatchLidPivot, 'userData.hatchLidPivot must exist')
assert.equal(ud.hatchLidPivot.position.y, 0.12, 'Lid pivot Y must sit at coaming rim (0.12m)')
assert.equal(ud.hatchLidPivot.position.z, -0.55, 'Lid pivot Z must sit at rear hinge (-0.55m)')
assert.ok(ud.ladderGroup, 'userData.ladderGroup must exist')
assert.ok(
  ud.ladderGroup.position.z > 0.4,
  `Ladder must mount on front pit wall (+Z) matching turn direction (got z=${ud.ladderGroup.position.z})`
)

assert.ok(Array.isArray(ud.doorCutawayMaterials), 'userData.doorCutawayMaterials must be an array')
assert.equal(
  ud.doorCutawayMaterials.length,
  3,
  'Should isolate dedicated lid plate, hazard stripe, and wheel latch materials'
)
assert.ok(Array.isArray(ud.doorCutawayMeshes), 'userData.doorCutawayMeshes must be an array')
assert.equal(ud.doorCutawayMeshes.length, 3, 'Should include lid plate, warning bar, and wheel latch')

// Measure backing-wall & floor geometry clearances using Box3
const pitFloorBox = measureLocalPart(root, 'pit-floor')
assert.ok(pitFloorBox, 'pit-floor box must exist')
assert.ok(Math.abs(pitFloorBox.max.y - (-1.24)) < 1e-4, `pit-floor top must be -1.24m (got ${pitFloorBox.max.y})`)

updateHidingSpotVisualState(root, { openProgress: 0, doorCutawayOpacity: 1 })
const closedLidBox = measureLocalPart(root, 'hatch-lid-plate')
assert.ok(Math.abs(ud.hatchLidPivot.rotation.x) < 1e-5, 'Closed hatch lid rotation must be 0')
assert.ok(closedLidBox.min.y > 0.11, `Closed lid underside must sit at ~+0.12m (got ${closedLidBox.min.y})`)
for (const mat of ud.doorCutawayMaterials) {
  assert.equal(mat.transparent, false, 'Closed 100% opaque lid must not be transparent')
  assert.equal(mat.opacity, 1)
  assert.equal(mat.depthWrite, true)
}

// Check full open sweep against backing wall (-0.86m with wallGap=0.22)
updateHidingSpotVisualState(root, { openProgress: 1, doorCutawayOpacity: 1 })
const maxAngle = Math.PI * 0.54
assert.ok(
  Math.abs(ud.hatchLidPivot.rotation.x - (-maxAngle)) < 1e-4,
  `Open hatch lid should rotate to -${maxAngle.toFixed(3)} rad (got ${ud.hatchLidPivot.rotation.x})`
)
const openLidAssembly = measureLocalPart(root, /^hatch-(lid-plate|warning-bar|wheel-latch)$/)
assert.ok(
  openLidAssembly.min.z > -0.84,
  `Fully open hatch lid must clear backing wall at z=-0.86m (got minZ=${openLidAssembly.min.z.toFixed(4)})`
)

// Check third-person translucent cutaway state (opacity = 0.28) & isolation
updateHidingSpotVisualState(root, {
  openProgress: 0,
  doorCutawayOpacity: FLOOR_HATCH_TP_CUTAWAY_OPACITY,
})
for (const mat of ud.doorCutawayMaterials) {
  assert.equal(mat.transparent, true, 'Translucent cutaway lid must be transparent')
  assert.ok(
    Math.abs(mat.opacity - FLOOR_HATCH_TP_CUTAWAY_OPACITY) < 1e-4,
    `Cutaway opacity should be ${FLOOR_HATCH_TP_CUTAWAY_OPACITY}`
  )
  assert.equal(mat.depthWrite, false, 'Translucent cutaway must disable depthWrite')
}
for (const mesh of ud.doorCutawayMeshes) {
  assert.equal(mesh.renderOrder, 2, `Cutaway mesh ${mesh.name} should use renderOrder=2`)
}

// Pit walls, collar, and ladder rungs on SAME spot must stay opaque (depthWrite=true, opacity=1)
root.traverse((c) => {
  if (c.isMesh && !ud.doorCutawayMeshes.includes(c) && c !== ud.indicatorMesh) {
    assert.equal(c.material.transparent, false, `Non-lid mesh ${c.name} must remain opaque`)
    assert.equal(c.material.opacity, 1, `Non-lid mesh ${c.name} must keep opacity=1`)
    assert.equal(c.material.depthWrite, true, `Non-lid mesh ${c.name} must keep depthWrite=true`)
  }
})
// Sibling Floor Hatch must NOT be affected by first spot's cutaway materials
siblingRoot.traverse((c) => {
  if (c.isMesh) {
    assert.equal(c.material.transparent, false, `Sibling spot mesh ${c.name} must stay opaque`)
    assert.equal(c.material.opacity, 1, `Sibling spot mesh ${c.name} must keep opacity=1`)
  }
})

disposeHidingSpotMesh(root)
disposeHidingSpotMesh(siblingRoot)
console.log('  -> Procedural mesh, lid sweep clearance, front ladder, and cutaway isolation verified.')

// -----------------------------------------------------------------------------
// Test 3: Continuous Animated Entry, Kinematics, Box3 Containment & Hand/Lid Sync
// -----------------------------------------------------------------------------
console.log('Test 3: Verifying continuous animated entry, Box3 containment, and hand/lid sync...')
const maze3 = createTestMazeWithHatch()
const engine3 = createTestEngine(maze3)
const spot3 = engine3.hidingSpotManager.getHidingSpot('hatch-test-1')
assert.ok(spot3, 'Hatch spot agent must exist in hiding spot manager')

engine3.setPlayerWorldPosition(spot3.entryAnchor.x, 0, spot3.entryAnchor.z, { immediate: true })
const controller3 = engine3.getFloorHatchController()
assert.ok(controller3, 'engine.getFloorHatchController() must return instance')

const entryResult = engine3.handlePrimaryAction()
assert.ok(entryResult.handled, 'Hiding entry must be handled')
assert.equal(controller3.isActive(), true, 'Controller must be active')
assert.equal(controller3.getState(), FLOOR_HATCH_STATES.ENTERING_APPROACH)

const yProgression = []
const subPhasesSeen = new Set()
let prevPos = { ...engine3.getPlayerWorldPosition() }
let maxEntryFrameDisp = 0
let lidReachedFullOpen = false
let lidClosedAtCommit = false
let reachWristAligned = false

for (let i = 0; i < 220; i += 1) {
  engine3.stepFrame(0.016)
  const st = controller3.getState()
  subPhasesSeen.add(st)

  // Verify player visibility remains TRUE across every entry & descent frame in TP mode
  assert.equal(
    engine3._playerGroup.visible,
    true,
    `Player mesh must stay visible in TP during ${st}`
  )

  const cur = engine3.getPlayerWorldPosition()
  const frameDisp = Math.hypot(cur.x - prevPos.x, cur.y - prevPos.y, cur.z - prevPos.z)
  maxEntryFrameDisp = Math.max(maxEntryFrameDisp, frameDisp)
  prevPos = { x: cur.x, y: cur.y, z: cur.z }

  yProgression.push({ state: st, y: cur.y })

  if (
    st === FLOOR_HATCH_STATES.ENTERING_CROUCH_REACH ||
    st === FLOOR_HATCH_STATES.ENTERING_OPEN_HATCH
  ) {
    engine3._playerGroup.updateMatrixWorld(true)
    const latchWorld = new THREE.Vector3(
      spot3.worldPos.x,
      0.19,
      spot3.worldPos.z + 0.17
    )
    const rw = new THREE.Vector3()
    const lw = new THREE.Vector3()
    engine3._playerGroup.userData.rig.rightWristPivot.getWorldPosition(rw)
    engine3._playerGroup.userData.rig.leftWristPivot.getWorldPosition(lw)
    if (Math.min(rw.distanceTo(latchWorld), lw.distanceTo(latchWorld)) < 0.42) {
      reachWristAligned = true
    }
  }

  if (st === FLOOR_HATCH_STATES.ENTERING_CLIMB_DOWN) {
    assert.ok(
      Math.abs(spot3.mesh.userData.hatchLidPivot.rotation.x - (-maxAngle)) < 1e-3,
      'Hatch lid must stay locked fully open during ladder climb down'
    )
    lidReachedFullOpen = true
  }

  if (st === FLOOR_HATCH_STATES.CONCEALED) {
    lidClosedAtCommit = Math.abs(spot3.mesh.userData.hatchLidPivot.rotation.x) < 1e-4
    break
  }
}

assert.ok(subPhasesSeen.has(FLOOR_HATCH_STATES.ENTERING_APPROACH))
assert.ok(subPhasesSeen.has(FLOOR_HATCH_STATES.ENTERING_CROUCH_REACH))
assert.ok(subPhasesSeen.has(FLOOR_HATCH_STATES.ENTERING_OPEN_HATCH))
assert.ok(subPhasesSeen.has(FLOOR_HATCH_STATES.ENTERING_TURN_STEP_DOWN))
assert.ok(subPhasesSeen.has(FLOOR_HATCH_STATES.ENTERING_CLIMB_DOWN))
assert.ok(subPhasesSeen.has(FLOOR_HATCH_STATES.ENTERING_SETTLE))
assert.ok(subPhasesSeen.has(FLOOR_HATCH_STATES.ENTERING_CLOSE_HATCH))
assert.equal(controller3.getState(), FLOOR_HATCH_STATES.CONCEALED)
assert.ok(reachWristAligned, 'Hands must reach forward toward the hatch wheel latch during crouch/open')
assert.ok(lidReachedFullOpen, 'Lid must hold fully open during descent')
assert.ok(lidClosedAtCommit, 'Lid must pull fully shut on entering CONCEALED')
assert.ok(
  maxEntryFrameDisp < 0.12,
  `No teleportation allowed during entry (max 60fps disp=${maxEntryFrameDisp.toFixed(4)}m)`
)

// Settle damped animator in CONCEALED and measure real Box3 pit containment
for (let i = 0; i < 45; i += 1) {
  engine3.stepFrame(0.016)
}
engine3._playerGroup.updateMatrixWorld(true)
spot3.mesh.updateMatrixWorld(true)

const finalPos = engine3.getPlayerWorldPosition()
assert.ok(
  Math.abs(finalPos.y - (-1.24)) < 1e-2,
  `Player final Y must settle at -1.24m on pit floor (got ${finalPos.y})`
)

const intermediateY = yProgression.filter((p) => p.y < -0.1 && p.y > -1.1)
assert.ok(
  intermediateY.length >= 10,
  `Descent must be continuous over multiple frames (got ${intermediateY.length} samples)`
)

const playerWorldBox = new THREE.Box3().setFromObject(engine3._playerGroup)
const headWorldBox = new THREE.Box3().setFromObject(engine3._playerGroup.userData.rig.headPivot)
const closedLidWorldBox = measureLocalPart(spot3.mesh, 'hatch-lid-plate')
const pitFloorWorldBox = measureLocalPart(spot3.mesh, 'pit-floor')
const ladderWorldBox = measureLocalPart(spot3.mesh, /^hatch-(rail|rung)-/)

assert.ok(
  Math.abs(playerWorldBox.min.y - pitFloorWorldBox.max.y) < 0.02,
  `Boots must rest flush on pit floor (playerMinY=${playerWorldBox.min.y.toFixed(4)}, pitFloorTop=${pitFloorWorldBox.max.y.toFixed(4)})`
)
assert.ok(
  headWorldBox.max.y < closedLidWorldBox.min.y - 0.1,
  `Concealed head must clear closed lid underside (headMaxY=${headWorldBox.max.y.toFixed(4)}, lidMinY=${closedLidWorldBox.min.y.toFixed(4)})`
)
assert.ok(
  playerWorldBox.min.z > spot3.worldPos.z - 0.53 &&
    playerWorldBox.max.z < ladderWorldBox.min.z,
  `Concealed body & backpack must stay between back pit wall and front ladder (z=[${playerWorldBox.min.z.toFixed(3)}, ${playerWorldBox.max.z.toFixed(3)}], wall=${(spot3.worldPos.z - 0.53).toFixed(3)}, ladder=${ladderWorldBox.min.z.toFixed(3)})`
)
assert.ok(
  playerWorldBox.min.x > spot3.worldPos.x - 0.53 &&
    playerWorldBox.max.x < spot3.worldPos.x + 0.53,
  'Concealed body must stay cleanly inside side pit walls'
)
console.log('  -> Continuous entry, Box3 pit containment, and zero clipping verified.')

// -----------------------------------------------------------------------------
// Test 4: Third-Person Visibility (Follow & Free Look) & First-Person Opacity
// -----------------------------------------------------------------------------
console.log('Test 4: Verifying third-person visibility in Follow & Free Look + 1P lid opacity...')
engine3.syncPlayerVisibility()
assert.equal(engine3._playerGroup.visible, true)
assert.ok(
  Math.abs(controller3.getDoorCutawayOpacity() - FLOOR_HATCH_TP_CUTAWAY_OPACITY) < 0.02
)

engine3.cameraRig.setPlayerPosition(finalPos.x, finalPos.y, finalPos.z)
engine3.cameraRig.update(0.016)
assert.ok(
  engine3.cameraRig._targetLookAt.y < 0.25,
  `Follow lookAt must aim down into pit (got ${engine3.cameraRig._targetLookAt.y})`
)
assert.ok(
  engine3.camera.position.y > 0.25,
  `TP Follow camera stays above floor slab looking down through cutaway (got y=${engine3.camera.position.y.toFixed(3)})`
)

// Free Look mode in pit
engine3.setThirdPersonCameraMode(THIRD_PERSON_CAMERA_MODES.FREE_LOOK, { immediate: true })
engine3.cameraRig.setLookDirection(spot3.wallYaw, 0.35)
engine3.cameraRig.snap()
engine3.stepFrame(0.016)
assert.equal(engine3._playerGroup.visible, true, 'Player MUST remain visible in TP Free Look')
const flDistFromCenter = Math.hypot(
  engine3.camera.position.x - spot3.worldPos.x,
  engine3.camera.position.z - spot3.worldPos.z
)
assert.ok(
  engine3.camera.position.y >= 0.12 || flDistFromCenter <= 0.48,
  `TP Free Look below floor must stay inside pit opening so pit walls never occlude player (y=${engine3.camera.position.y.toFixed(3)}, r=${flDistFromCenter.toFixed(3)})`
)

// Switch to FIRST_PERSON mode and verify cutaway becomes solid 1.0
engine3.setCameraMode(CAMERA_MODES.FIRST_PERSON, { immediate: true })
engine3.stepFrame(0.016)
assert.equal(controller3.getDoorCutawayOpacity(), 1.0, 'First-person lid cutaway must be 1.0')
assert.equal(engine3._playerGroup.visible, false, 'Player mesh hidden in first-person')

// Switch back to THIRD_PERSON Follow
engine3.setThirdPersonCameraMode(THIRD_PERSON_CAMERA_MODES.CHARACTER_FOLLOW, { immediate: true })
engine3.setCameraMode(CAMERA_MODES.THIRD_PERSON, { immediate: true })
engine3.stepFrame(0.016)
assert.equal(engine3._playerGroup.visible, true)
assert.ok(controller3.getDoorCutawayOpacity() <= FLOOR_HATCH_TP_CUTAWAY_OPACITY + 0.01)
console.log('  -> Third-person visibility across Follow, Free Look, and 1P opacity verified.')

// -----------------------------------------------------------------------------
// Test 5: Enemy Concealment, Cautious Exit, Mid-Exit Escalation & Fast Exit
// -----------------------------------------------------------------------------
console.log('Test 5: Verifying enemy LOS occlusion, cautious exit, mid-exit escalation & fast exit...')
const cellCenter = gridToWorld(1, 5, { grid: maze3.grid })
const farEnemy = engine3.enemyManager.spawnEnemy({
  id: 'enemy-far',
  row: 1,
  col: 5,
  worldPos: { x: cellCenter.x, y: 0, z: cellCenter.z },
  facingYaw: Math.PI / 2,
})
const obs = farEnemy._checkPerception({
  playerWorldPos: finalPos,
  isHidden: false,
  hidingSpot: engine3.hidingSpotManager.getEnemyPerceptionContext(false),
  playerMotion: { moved: false, isSprinting: false },
})
assert.equal(obs.canSee, false, 'Closed floor hatch must block enemy LOS')
assert.equal(obs.isHidingSpotConcealed, true, 'Player inside closed hatch must register concealed')

// Cautious exit (far enemy outside threat radius)
const exitRes = engine3.handleSecondaryAction()
assert.ok(exitRes.handled)
assert.equal(controller3.getExitUrgency(), FLOOR_HATCH_EXIT_URGENCIES.CAUTIOUS)
assert.equal(controller3.getState(), FLOOR_HATCH_STATES.EXITING_PREPARE)

const exitPhasesSeen = new Set()
let maxExitFrameDisp = 0
prevPos = { ...engine3.getPlayerWorldPosition() }
for (let i = 0; i < 240; i += 1) {
  engine3.stepFrame(0.016)
  const st = controller3.getState()
  exitPhasesSeen.add(st)
  if (controller3.isActive()) {
    assert.equal(engine3._playerGroup.visible, true, `Player must stay visible in TP during ${st}`)
  }
  const cur = engine3.getPlayerWorldPosition()
  maxExitFrameDisp = Math.max(
    maxExitFrameDisp,
    Math.hypot(cur.x - prevPos.x, cur.y - prevPos.y, cur.z - prevPos.z)
  )
  prevPos = { x: cur.x, y: cur.y, z: cur.z }
  if (!controller3.isActive()) break
}

assert.ok(exitPhasesSeen.has(FLOOR_HATCH_STATES.EXITING_PREPARE))
assert.ok(exitPhasesSeen.has(FLOOR_HATCH_STATES.EXITING_OPEN_HATCH))
assert.ok(exitPhasesSeen.has(FLOOR_HATCH_STATES.EXITING_CLIMB_UP))
assert.ok(exitPhasesSeen.has(FLOOR_HATCH_STATES.EXITING_CLOSE_STAND))
assert.equal(controller3.isActive(), false)
assert.equal(controller3.getDoorCutawayOpacity(), 1.0, 'Cutaway must restore to 1.0 after exit')
assert.ok(maxExitFrameDisp < 0.12, `No teleportation during exit (max=${maxExitFrameDisp.toFixed(4)}m)`)
assert.equal(engine3.getPlayerWorldPosition().y, 0)
assert.equal(spot3.isOccupied, false)
assert.equal(spot3._colliderSuppressed, false)

// Re-enter and verify close enemy proximity triggers FAST exit (does NOT trap player) + mid-exit escalation
spot3.reenterCooldownSec = 0
engine3.setPlayerWorldPosition(spot3.entryAnchor.x, 0, spot3.entryAnchor.z, { immediate: true })
controller3.startEntry(spot3, { spottedEntering: false })
for (let i = 0; i < 220; i += 1) {
  engine3.stepFrame(0.016)
  if (controller3.isConcealed()) break
}
assert.equal(controller3.isConcealed(), true)

// Enemy approaches close in chase state
farEnemy.state = ENEMY_STATES.CHASE
farEnemy.worldPos.x = spot3.entryAnchor.x + 2.5
farEnemy.worldPos.z = spot3.entryAnchor.z

const fastExitRes = controller3.startExit({ forced: false })
assert.ok(fastExitRes.handled)
assert.equal(fastExitRes.urgency, FLOOR_HATCH_EXIT_URGENCIES.FAST)
assert.equal(controller3.getExitUrgency(), FLOOR_HATCH_EXIT_URGENCIES.FAST)

for (let i = 0; i < 160; i += 1) {
  engine3.stepFrame(0.016)
  if (!controller3.isActive()) break
}
assert.equal(controller3.isActive(), false, 'Player must never be trapped when enemy is nearby')
assert.equal(engine3.getPlayerWorldPosition().y, 0)
console.log('  -> Enemy concealment, cautious exit, proximity fast exit & non-trapping verified.')

// -----------------------------------------------------------------------------
// Test 6: Variable Frame Rate Stability, Damage Interruption, Reset & Level Transition
// -----------------------------------------------------------------------------
console.log('Test 6: Verifying variable-dt stability, damage recovery, reset, and level transition...')
spot3.reenterCooldownSec = 0
engine3.setPlayerWorldPosition(spot3.entryAnchor.x, 0, spot3.entryAnchor.z, { immediate: true })
controller3.startEntry(spot3, { spottedEntering: false })
const erraticDts = [0.008, 0.05, 0.1, 0.016, 0.08]
for (let i = 0; i < 120; i += 1) {
  engine3.stepFrame(erraticDts[i % erraticDts.length])
  if (controller3.isConcealed()) break
}
assert.equal(controller3.isConcealed(), true, 'Variable frame steps must smoothly reach CONCEALED')
assert.ok(Math.abs(engine3.getPlayerWorldPosition().y - (-1.24)) < 1e-2)

// Escalate cautious exit -> fast mid-exit when enemy enters threat range
farEnemy.state = ENEMY_STATES.PATROL
farEnemy.worldPos.x = cellCenter.x + 6
engine3.stepFrame(0.016)
const escExit = controller3.startExit({ forced: false })
assert.equal(escExit.urgency, FLOOR_HATCH_EXIT_URGENCIES.CAUTIOUS)
farEnemy.state = ENEMY_STATES.CHASE
farEnemy.worldPos.x = spot3.entryAnchor.x + 1.8
farEnemy.worldPos.z = spot3.entryAnchor.z
engine3.stepFrame(0.016)
assert.equal(controller3.getExitUrgency(), FLOOR_HATCH_EXIT_URGENCIES.FAST, 'Approaching enemy must escalate active cautious exit to FAST')
for (let i = 0; i < 160; i += 1) {
  engine3.stepFrame(0.016)
  if (!controller3.isActive()) break
}
assert.equal(controller3.isActive(), false)

// Mid-entry non-lethal damage -> smooth FAST climb out
spot3.reenterCooldownSec = 0
engine3.setPlayerWorldPosition(spot3.entryAnchor.x, 0, spot3.entryAnchor.z, { immediate: true })
controller3.startEntry(spot3, { spottedEntering: false })
for (let i = 0; i < 110; i += 1) {
  engine3.stepFrame(0.016)
  if (controller3.getState() === FLOOR_HATCH_STATES.ENTERING_CLIMB_DOWN) break
}
assert.equal(controller3.getState(), FLOOR_HATCH_STATES.ENTERING_CLIMB_DOWN)
engine3.applyDamage(15)
assert.ok(controller3.isExiting())
assert.equal(controller3.getExitUrgency(), FLOOR_HATCH_EXIT_URGENCIES.FAST)
for (let i = 0; i < 160; i += 1) {
  engine3.stepFrame(0.016)
  if (!controller3.isActive()) break
}
assert.equal(controller3.isActive(), false)
assert.equal(engine3.getPlayerWorldPosition().y, 0)

// Lethal damage restores inactive clean state
spot3.reenterCooldownSec = 0
controller3.startEntry(spot3, { spottedEntering: false })
assert.equal(controller3.isActive(), true)
controller3.handleDamage({ lethal: true })
assert.equal(controller3.isActive(), false)
assert.equal(spot3.isOccupied, false)
assert.equal(spot3._colliderSuppressed, false)

// Movement blocking, restart/resetCombat & level transition / clearMaze cleanup
spot3.reenterCooldownSec = 0
controller3.startEntry(spot3, { spottedEntering: false })
assert.equal(controller3.isBlockingMovement(), true)
const moveRes = engine3.stepMovement({ forwardAxis: 1, strafeAxis: 0, sprint: false }, 0.016)
assert.equal(moveRes.moved, false)
engine3.resetCombat()
assert.equal(controller3.isActive(), false)
assert.equal(controller3.isBlockingMovement(), false)
assert.equal(spot3.isOccupied, false)
assert.equal(spot3._colliderSuppressed, false)
assert.equal(engine3._playerAnimator?.getFloorHatchState?.().mode, FLOOR_HATCH_ANIM_MODES.NONE)

spot3.reenterCooldownSec = 0
engine3.setPlayerWorldPosition(spot3.entryAnchor.x, 0, spot3.entryAnchor.z, { immediate: true })
controller3.startEntry(spot3, { spottedEntering: false })
assert.equal(controller3.isActive(), true)
engine3.clearMaze()
assert.equal(controller3.isActive(), false)
assert.equal(controller3.isBlockingMovement(), false)
assert.equal(spot3.isOccupied, false)
assert.equal(spot3._colliderSuppressed, false)
assert.equal(engine3._playerAnimator?.getFloorHatchState?.().mode, FLOOR_HATCH_ANIM_MODES.NONE)

engine3.dispose()
assert.equal(engine3.isDisposed, true)
console.log('  -> Variable-dt stability, damage recovery, reset, and level transition verified.')

console.log('--- ALL FLOOR HATCH HIDING ACCEPTANCE TESTS PASSED SUCCESSFULLY! ---')
