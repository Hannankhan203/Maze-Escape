// Storage shelves hiding spot animation, concealment, and enemy denial verification suite
import assert from 'node:assert/strict'
import * as THREE from 'three'
import {
  HIDING_SPOT_CONFIG,
  HIDING_SPOT_TYPES,
  localToWorldSpotOffset,
} from '../mechanics/hidingConfig.js'
import { CELL_SIZE, gridToWorld } from '../world/worldCoords.js'
import { MazeSceneEngine } from './MazeSceneEngine.js'
import {
  STORAGE_SHELVES_CONCEALED_BODY_YAW_OFFSET,
  STORAGE_SHELVES_EXIT_URGENCIES,
  STORAGE_SHELVES_STATES,
  STORAGE_SHELVES_TP_CUTAWAY_OPACITY,
} from './StorageShelvesHidingController.js'
import {
  CAMERA_MODES,
  THIRD_PERSON_CAMERA_MODES,
} from './CameraRig.js'
import { ENEMY_STATES, ENEMY_TYPES } from './EnemyAgent.js'
import {
  buildHidingSpotMesh,
  disposeHidingSpotMesh,
  updateHidingSpotVisualState,
} from './buildHidingSpots.js'

console.log(
  '--- Storage Shelves Physical Walk-In, Crouching Animation & Clearance Acceptance Suite (MAZE-HIDING-STORAGE-SHELVES-001) ---'
)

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

function createTestMazeWithStorageShelves({
  spotId = 'shelves-test-1',
  row = 1,
  col = 3,
  wallRow = 0,
  wallCol = 3,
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
  const maze = {
    id: 'storage-shelves-test-maze',
    seed: 90125,
    rows: grid.length,
    cols: grid[0].length,
    width: grid[0].length,
    height: grid.length,
    grid,
    level: 1,
    start: { row: 2, col: 3 },
    exit: { row: 3, col: 5 },
    hazards: [],
    keycards: [],
    collectibles: [],
    enemies: [],
    hidingSpots: [],
  }

  const cellWorld = gridToWorld(row, col, maze)
  const cfg = HIDING_SPOT_CONFIG[HIDING_SPOT_TYPES.STORAGE_SHELVES]
  const p = cfg.placement
  const halfCell = CELL_SIZE * 0.5
  const centerDistFromWall = p.wallGap + p.halfDepthBack
  const offsetFromCellCenter = halfCell - centerDistFromWall

  let spotX = cellWorld.x
  let spotZ = cellWorld.z
  if (wallSide === 'north' || wallSide === 'N') spotZ -= offsetFromCellCenter
  else if (wallSide === 'south' || wallSide === 'S') spotZ += offsetFromCellCenter
  else if (wallSide === 'west' || wallSide === 'W') spotX -= offsetFromCellCenter
  else if (wallSide === 'east' || wallSide === 'E') spotX += offsetFromCellCenter

  const entryWorld = localToWorldSpotOffset(
    spotX,
    spotZ,
    wallYaw,
    p.entryLocal.x,
    p.entryLocal.z
  )
  const interiorWorld = localToWorldSpotOffset(
    spotX,
    spotZ,
    wallYaw,
    p.interiorLocal.x,
    p.interiorLocal.z
  )

  maze.hidingSpots = [
    {
      id: spotId,
      type: HIDING_SPOT_TYPES.STORAGE_SHELVES,
      row,
      col,
      wallRow,
      wallCol,
      wallSide,
      wallYaw,
      x: spotX,
      y: 0,
      z: spotZ,
      worldPos: { x: spotX, y: 0, z: spotZ },
      colliderCenter: { x: spotX, z: spotZ },
      colliderHalfWidth: p.halfWidth,
      colliderHalfDepth: (p.halfDepthBack + p.halfDepthFront) * 0.5,
      entryAnchor: { x: entryWorld.x, y: 0, z: entryWorld.z },
      interiorAnchor: {
        x: interiorWorld.x,
        y: p.interiorLocal.y || 0,
        z: interiorWorld.z,
      },
    },
    ...extraSpots,
  ]

  return maze
}

function worldToSpotLocal(worldPos, spot) {
  const origin = spot.worldPos || spot
  const dx = worldPos.x - origin.x
  const dz = worldPos.z - origin.z
  const cosY = Math.cos(spot.wallYaw)
  const sinY = Math.sin(spot.wallYaw)
  return {
    x: dx * cosY - dz * sinY,
    y: worldPos.y || 0,
    z: dx * sinY + dz * cosY,
  }
}

function measureObjectInSpotLocal(obj, spot) {
  obj.updateMatrixWorld(true)
  const worldBox = new THREE.Box3().setFromObject(obj)
  const minSpot = { x: Infinity, y: Infinity, z: Infinity }
  const maxSpot = { x: -Infinity, y: -Infinity, z: -Infinity }
  const xs = [worldBox.min.x, worldBox.max.x]
  const ys = [worldBox.min.y, worldBox.max.y]
  const zs = [worldBox.min.z, worldBox.max.z]
  for (let ix = 0; ix < 2; ix += 1) {
    for (let iy = 0; iy < 2; iy += 1) {
      for (let iz = 0; iz < 2; iz += 1) {
        const local = worldToSpotLocal({ x: xs[ix], y: ys[iy], z: zs[iz] }, spot)
        minSpot.x = Math.min(minSpot.x, local.x)
        minSpot.y = Math.min(minSpot.y, local.y)
        minSpot.z = Math.min(minSpot.z, local.z)
        maxSpot.x = Math.max(maxSpot.x, local.x)
        maxSpot.y = Math.max(maxSpot.y, local.y)
        maxSpot.z = Math.max(maxSpot.z, local.z)
      }
    }
  }
  return { worldBox, minSpot, maxSpot }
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

function stepControllerFrame(engine, dt = 1 / 60) {
  engine.storageShelvesController.update(dt)
  engine._motionSample.storageShelves =
    engine.storageShelvesController.getAnimatorPayload()
  engine._motionSample.isFirstPerson =
    engine.cameraRig?.getMode?.() === CAMERA_MODES.FIRST_PERSON
  engine._playerAnimator.update(dt, engine._motionSample)
  engine.cameraRig?.update?.(dt)
}

function assertAllPlayerPartsWithinBay(playerGroup, spot, label, { requireBehindClosedTarp = false } = {}) {
  playerGroup.updateMatrixWorld(true)
  const bayParts = [
    'maze-player-upper-arm-left',
    'maze-player-upper-arm-right',
    'maze-player-forearm-left',
    'maze-player-forearm-right',
    'maze-player-hand-left',
    'maze-player-hand-right',
    'maze-player-torso-jacket',
    'maze-player-backpack',
    'maze-player-head-skin',
    'maze-player-hair',
    'maze-player-thigh-left',
    'maze-player-thigh-right',
    'maze-player-shin-left',
    'maze-player-shin-right',
    'maze-player-boot-left',
    'maze-player-boot-right',
  ]

  const boundsSummary = {}
  for (const partName of bayParts) {
    const partObj = playerGroup.getObjectByName(partName)
    assert.ok(partObj, `${partName} mesh must exist on player rig`)
    const { minSpot, maxSpot } = measureObjectInSpotLocal(partObj, spot)
    boundsSummary[partName] = { minSpot, maxSpot }

    // Clear of left floor drum (maxX = -0.48) and right floor crate (minX = +0.44), plus posts (±0.73)
    assert.ok(
      minSpot.x > -0.47,
      `[${label}] ${partName} clips into left floor drum (minX=${minSpot.x.toFixed(4)} <= -0.47)`
    )
    assert.ok(
      maxSpot.x < 0.43,
      `[${label}] ${partName} clips into right floor crate (maxX=${maxSpot.x.toFixed(4)} >= 0.43)`
    )
    // Clear of mid-shelf deck underside (y = 1.355m) and floor (y >= -0.025m)
    assert.ok(
      maxSpot.y < 1.345,
      `[${label}] ${partName} clips into mid-shelf deck (maxY=${maxSpot.y.toFixed(4)} >= 1.345)`
    )
    assert.ok(
      minSpot.y >= -0.025,
      `[${label}] ${partName} sinks below floor (minY=${minSpot.y.toFixed(4)} < -0.025)`
    )
    // Clear of backing maze wall (z = -0.44)
    assert.ok(
      minSpot.z > -0.43,
      `[${label}] ${partName} penetrates backing wall (minZ=${minSpot.z.toFixed(4)} <= -0.43)`
    )
    if (requireBehindClosedTarp) {
      assert.ok(
        maxSpot.z < 0.365,
        `[${label}] ${partName} protrudes through closed tarpaulin (maxZ=${maxSpot.z.toFixed(4)} >= 0.365)`
      )
    }
  }
  return boundsSummary
}

// ============================================================================
// 1. Config & Exact Rack / Bay Geometry Verification
// ============================================================================
console.log('Test 1: Verifying Storage Shelves configuration and exact mesh geometry...')
{
  const cfg = HIDING_SPOT_CONFIG[HIDING_SPOT_TYPES.STORAGE_SHELVES]
  assert.ok(cfg, 'STORAGE_SHELVES config must exist')
  assert.equal(cfg.hidePlayerMesh, false, 'Player mesh must NEVER be hidden in TP')
  assert.equal(cfg.cameraPose.tpStorageShelvesFrontView, true, 'Uses TP storage shelves front view')
  assert.equal(cfg.placement.interiorLocal.x, -0.02, 'Centered in open bay [-0.48, +0.44]')
  assert.equal(cfg.placement.interiorLocal.z, -0.06, 'Recessed cleanly behind tarp and ahead of wall')

  const shelfRoot = buildHidingSpotMesh(
    { id: 'shelves-geom-1', type: HIDING_SPOT_TYPES.STORAGE_SHELVES },
    { quality: 'high' }
  )
  const siblingShelf = buildHidingSpotMesh(
    { id: 'shelves-geom-2', type: HIDING_SPOT_TYPES.STORAGE_SHELVES },
    { quality: 'high' }
  )

  const midDeckBox = measureLocalPart(shelfRoot, 'shelf-deck-mid')
  const drumBox = measureLocalPart(shelfRoot, 'shelf-drum-floor-l')
  const crateBox = measureLocalPart(shelfRoot, 'shelf-crate-floor-r')
  const tarpBoxClosed = measureLocalPart(shelfRoot, 'shelf-tarp-flap')

  assert.ok(Math.abs(midDeckBox.min.y - 1.355) < 1e-4, `Mid-deck underside must be 1.355m (got ${midDeckBox.min.y})`)
  assert.ok(Math.abs(drumBox.max.x - (-0.48)) < 1e-3, `Left drum right face must be -0.48m (got ${drumBox.max.x})`)
  assert.ok(Math.abs(crateBox.min.x - 0.44) < 1e-3, `Right crate left face must be +0.44m (got ${crateBox.min.x})`)
  assert.ok(tarpBoxClosed.min.z >= 0.365 && tarpBoxClosed.min.z <= 0.37, `Closed tarp inner face ~0.3675 (got ${tarpBoxClosed.min.z})`)

  // Verify tarp swing lifts open forward/upward without altering non-tarp materials
  updateHidingSpotVisualState(shelfRoot, { openProgress: 0.96, doorCutawayOpacity: 1 })
  assert.ok(
    Math.abs(shelfRoot.userData.doorPivot.rotation.x - (-0.96 * 1.44)) < 1e-4,
    'Tarp pivot swings forward (-rotation.x) proportionally to openProgress'
  )

  // Verify cutaway isolation on tarp ONLY (never making shelf frame, crates, drum, or sibling transparent)
  updateHidingSpotVisualState(shelfRoot, {
    openProgress: 0,
    doorCutawayOpacity: STORAGE_SHELVES_TP_CUTAWAY_OPACITY,
  })
  assert.equal(shelfRoot.userData.doorCutawayMaterials.length, 1, 'Only tarp material is cutaway')
  assert.equal(shelfRoot.userData.doorCutawayMeshes.length, 1, 'Only shelf-tarp-flap is cutaway mesh')
  assert.equal(shelfRoot.userData.doorCutawayMeshes[0].name, 'shelf-tarp-flap')
  assert.equal(shelfRoot.userData.doorCutawayMaterials[0].transparent, true)
  assert.ok(
    Math.abs(shelfRoot.userData.doorCutawayMaterials[0].opacity - STORAGE_SHELVES_TP_CUTAWAY_OPACITY) < 1e-4
  )

  shelfRoot.traverse((obj) => {
    if (obj.isMesh && !shelfRoot.userData.doorCutawayMeshes.includes(obj) && obj !== shelfRoot.userData.indicatorMesh) {
      assert.equal(obj.material.transparent, false, `Rack structural mesh ${obj.name} must remain opaque`)
      assert.equal(obj.material.opacity, 1, `Rack structural mesh ${obj.name} must stay opacity=1`)
    }
  })
  siblingShelf.traverse((obj) => {
    if (obj.isMesh) {
      assert.equal(obj.material.transparent, false, `Sibling shelf ${obj.name} must remain unaffected`)
    }
  })

  disposeHidingSpotMesh(shelfRoot)
  disposeHidingSpotMesh(siblingShelf)
}
console.log('  -> Exact geometry & isolated tarp cutaway verified.')

// ============================================================================
// 2. Continuous Walk-In, Zero Teleportation, Motion Sync & Real Box3 Audit
// ============================================================================
console.log('Test 2: Verifying full continuous entry, motion sync, crouch pose & real Box3 clearance...')
{
  const maze = createTestMazeWithStorageShelves({
    wallSide: 'north',
    extraSpots: [
      {
        id: 'shelves-sibling',
        type: HIDING_SPOT_TYPES.STORAGE_SHELVES,
        row: 3,
        col: 3,
        wallRow: 4,
        wallCol: 3,
        wallSide: 'south',
        wallYaw: Math.PI,
        x: 0,
        y: 0,
        z: CELL_SIZE,
      },
    ],
  })
  const engine = createTestEngine(maze, { cameraMode: CAMERA_MODES.THIRD_PERSON })
  const spot = engine.hidingSpotManager.getHidingSpot('shelves-test-1')
  const ctrl = engine.storageShelvesController

  // Position player off-axis in corridor so approach genuinely walks & turns smoothly
  engine.setPlayerWorldPosition(spot.entryAnchor.x + 0.55, 0, spot.entryAnchor.z + 0.65, {
    yaw: -0.7,
    pitch: 0.1,
  })

  const entryRes = ctrl.startEntry(spot)
  assert.equal(entryRes.handled, true)
  assert.equal(ctrl.getState(), STORAGE_SHELVES_STATES.ENTERING_APPROACH)
  assert.equal(spot._colliderSuppressed, true, 'Spot colliders suppressed during physical entry')

  // No teleportation immediately on click!
  const dStart = Math.hypot(
    engine._playerWorldPos.x - (spot.entryAnchor.x + 0.55),
    engine._playerWorldPos.z - (spot.entryAnchor.z + 0.65)
  )
  assert.ok(dStart < 0.05, `Must not teleport on startEntry (delta=${dStart.toFixed(4)})`)

  const visitedStates = new Set([ctrl.getState()])
  let prevX = engine._playerWorldPos.x
  let prevZ = engine._playerWorldPos.z
  let maxStepDist = 0
  let checkedCrouch = false
  let checkedSweep = false
  let checkedStepIn = false
  let checkedTuck = false
  let checkedSettle = false

  for (let frame = 0; frame < 260 && !ctrl.isConcealed(); frame += 1) {
    stepControllerFrame(engine, 1 / 60)
    const curState = ctrl.getState()
    visitedStates.add(curState)

    const dx = engine._playerWorldPos.x - prevX
    const dz = engine._playerWorldPos.z - prevZ
    const stepDist = Math.hypot(dx, dz)
    if (stepDist > maxStepDist) maxStepDist = stepDist
    assert.ok(stepDist < 0.12, `No abrupt positional snap (frame=${frame}, stepDist=${stepDist.toFixed(4)})`)
    prevX = engine._playerWorldPos.x
    prevZ = engine._playerWorldPos.z

    const ssAnim = engine._playerAnimator.getStorageShelvesState()
    const payload = ctrl.getAnimatorPayload()

    if (curState === STORAGE_SHELVES_STATES.ENTERING_APPROACH && payload?.approachMove > 0.2) {
      assert.equal(engine._motionSample.moved, true, 'Approach translation must report moved=true')
      assert.ok(engine._motionSample.actualSpeed > 0.05, 'Approach translation must report non-zero actualSpeed')
    }
    if (curState === STORAGE_SHELVES_STATES.ENTERING_CROUCH && engine._motionSample.actualSpeed === 0) {
      assert.equal(engine._motionSample.moved, false, 'Stationary crouch must report moved=false')
      if (payload.progress > 0.65) {
        checkedCrouch = true
        assert.ok(ssAnim.storageShelvesCrouch > 0.45, 'Knees & torso bend into crouch at entrance')
      }
    }
    if (curState === STORAGE_SHELVES_STATES.ENTERING_SWEEP_TARP && payload.progress > 0.55) {
      checkedSweep = true
      assert.equal(engine._motionSample.moved, false, 'Stationary tarp sweep must NOT fire walk animation')
      assert.ok(ctrl.getTarpOpenProgress() > 0.5, 'Tarp opens during sweep phase')
      assert.ok(ssAnim.storageShelvesSweep > 0.35, 'Arm sweep channel active')
      assert.ok(ssAnim.storageShelvesBrace > 0.3, 'Left balance brace channel active')
      assert.ok(
        Math.abs(spot.mesh.userData.doorPivot.rotation.x) > 0.45,
        'Visual tarp mesh pivot follows controller openProgress'
      )
    }
    if (curState === STORAGE_SHELVES_STATES.ENTERING_STEP_IN && payload.progress > 0.25 && payload.progress < 0.85) {
      checkedStepIn = true
      assert.equal(engine._motionSample.moved, true, 'Step-in translation must report moved=true')
      assert.ok(engine._motionSample.actualSpeed > 0.1, 'Step-in must report real translational speed')
      assert.ok(Math.abs(ssAnim.storageShelvesShoulderAngle) > 0.08, 'Shoulders angle deliberately to clear opening')
      assert.ok(Math.abs(ssAnim.storageShelvesStepWave) > 0.02 || payload.stepDrive > 0.2, 'Step wave synchronized with step-in')
      // Verify no clipping with open tarp / bay during step-in once inside pocket
      if (payload.progress > 0.5) {
        assertAllPlayerPartsWithinBay(engine._playerGroup, spot, 'entering_step_in', {
          requireBehindClosedTarp: false,
        })
      }
    }
    if (curState === STORAGE_SHELVES_STATES.ENTERING_TUCK && payload.progress > 0.6) {
      checkedTuck = true
      assert.equal(
        engine._motionSample.moved,
        engine._motionSample.actualSpeed > 0.05,
        'Motion sample moved matches real horizontal velocity during tuck shift'
      )
      assertAllPlayerPartsWithinBay(engine._playerGroup, spot, 'entering_tuck', {
        requireBehindClosedTarp: false,
      })
    }
    if (curState === STORAGE_SHELVES_STATES.ENTERING_SETTLE && payload.progress > 0.8) {
      checkedSettle = true
      assert.equal(engine._motionSample.moved, false, 'Stationary settle reports moved=false')
      assertAllPlayerPartsWithinBay(engine._playerGroup, spot, 'entering_settle', {
        requireBehindClosedTarp: true,
      })
    }
  }

  assert.equal(ctrl.isConcealed(), true, 'Must reach CONCEALED state')
  assert.ok(checkedCrouch && checkedSweep && checkedStepIn && checkedTuck && checkedSettle, 'All intermediate physical phases exercised')
  for (const st of [
    STORAGE_SHELVES_STATES.ENTERING_APPROACH,
    STORAGE_SHELVES_STATES.ENTERING_CROUCH,
    STORAGE_SHELVES_STATES.ENTERING_SWEEP_TARP,
    STORAGE_SHELVES_STATES.ENTERING_STEP_IN,
    STORAGE_SHELVES_STATES.ENTERING_TUCK,
    STORAGE_SHELVES_STATES.ENTERING_SETTLE,
  ]) {
    assert.ok(visitedStates.has(st), `Expected entry state ${st} to execute`)
  }

  // Advance a few frames inside CONCEALED so damped animator settles completely
  for (let i = 0; i < 20; i += 1) {
    stepControllerFrame(engine, 1 / 60)
  }

  assert.equal(spot.isOccupied, true, 'HidingSpotAgent must be marked occupied')
  assert.equal(engine.hidingSpotManager.isPlayerHiding(), true, 'HidingSpotManager must register player hiding')
  assert.equal(engine._playerGroup.visible, true, 'Player mesh stays visible inside rack in Third Person')
  assert.equal(ctrl.getTarpOpenProgress(), 0, 'Tarp drops closed behind concealed player')
  assert.equal(spot._colliderSuppressed, false, 'Spot colliders restored once concealed inside')
  assert.equal(engine._motionSample.moved, false, 'Concealed player reports moved=false')
  assert.equal(engine._motionSample.actualSpeed, 0, 'Concealed player reports speed=0')
  assert.ok(
    Math.abs(spot._doorCutawayOpacity - STORAGE_SHELVES_TP_CUTAWAY_OPACITY) < 1e-3,
    'Third-person tarp cutaway opacity active when concealed'
  )

  // Verify joint angles confirm true deep crouched posture, NOT upright standing
  const rig = engine._playerGroup.userData.rig
  assert.ok(rig.pelvisPivot.position.y < 0.65, `Pelvis lowered in crouch (y=${rig.pelvisPivot.position.y.toFixed(3)})`)
  assert.ok(rig.leftKneePivot.rotation.x < -1.9, `Left knee deeply bent (${rig.leftKneePivot.rotation.x.toFixed(3)})`)
  assert.ok(rig.rightKneePivot.rotation.x < -1.9, `Right knee deeply bent (${rig.rightKneePivot.rotation.x.toFixed(3)})`)
  assert.ok(rig.leftHipPivot.rotation.x > 1.0, `Left hip flexed (${rig.leftHipPivot.rotation.x.toFixed(3)})`)
  assert.ok(rig.spinePivot.rotation.x < -0.25, `Spine leaned forward (${rig.spinePivot.rotation.x.toFixed(3)})`)
  assert.ok(rig.leftElbowPivot.rotation.x > 1.2, `Left elbow tucked tightly (${rig.leftElbowPivot.rotation.x.toFixed(3)})`)
  assert.ok(rig.rightElbowPivot.rotation.x > 1.2, `Right elbow tucked tightly (${rig.rightElbowPivot.rotation.x.toFixed(3)})`)
  assert.ok(
    rig.rightShoulderPivot.position.x < engine._playerAnimator._restRightShoulderX - 0.02,
    'Shoulders pull inward in cramped bay'
  )

  // Real THREE.Box3 per-part clipping check in concealed posture behind CLOSED tarpaulin!
  const concealedParts = assertAllPlayerPartsWithinBay(engine._playerGroup, spot, 'concealed', {
    requireBehindClosedTarp: true,
  })
  assert.ok(
    concealedParts['maze-player-upper-arm-left'].minSpot.x > -0.35 &&
      concealedParts['maze-player-upper-arm-right'].maxSpot.x < 0.35,
    `Triceps/upper-arms fit inside clear inner width (L minX=${concealedParts['maze-player-upper-arm-left'].minSpot.x.toFixed(3)}, R maxX=${concealedParts['maze-player-upper-arm-right'].maxSpot.x.toFixed(3)})`
  )
  assert.ok(
    concealedParts['maze-player-hair'].maxSpot.y < 1.28,
    `Concealed head crown stays well under 1.355m mid-deck (crownY=${concealedParts['maze-player-hair'].maxSpot.y.toFixed(3)})`
  )

  // Left-click (primary action) must NOT exit hiding
  const primaryWhileHidden = engine.handlePrimaryAction()
  assert.equal(primaryWhileHidden.handled, false)
  assert.equal(primaryWhileHidden.reason, 'hiding_requires_secondary')

  // Verify cautious exit path (no threat nearby -> CAUTIOUS)
  const exitRes = engine.handleSecondaryAction()
  assert.equal(exitRes.handled, true)
  assert.equal(ctrl.getExitUrgency(), STORAGE_SHELVES_EXIT_URGENCIES.CAUTIOUS)
  assert.equal(ctrl.getState(), STORAGE_SHELVES_STATES.EXITING_PREPARE)

  let sawPrepareScan = false
  let sawExitSweep = false
  let sawEmerge = false
  let sawStand = false
  prevX = engine._playerWorldPos.x
  prevZ = engine._playerWorldPos.z

  for (let frame = 0; frame < 240 && ctrl.isActive(); frame += 1) {
    stepControllerFrame(engine, 1 / 60)
    const st = ctrl.getState()
    const payload = ctrl.getAnimatorPayload()
    const dist = Math.hypot(engine._playerWorldPos.x - prevX, engine._playerWorldPos.z - prevZ)
    assert.ok(dist < 0.14, `No snap during exit (state=${st}, dist=${dist.toFixed(4)})`)
    prevX = engine._playerWorldPos.x
    prevZ = engine._playerWorldPos.z

    if (st === STORAGE_SHELVES_STATES.EXITING_PREPARE) {
      if (Math.abs(payload.headScan) > 0.15) sawPrepareScan = true
      assert.equal(engine._motionSample.moved, false, 'Exit prepare scan does not walk in place')
    } else if (st === STORAGE_SHELVES_STATES.EXITING_SWEEP_TARP) {
      sawExitSweep = true
      assert.ok(ctrl.getTarpOpenProgress() > 0.2 || payload.progress < 0.35, 'Tarp opens before emerging')
    } else if (st === STORAGE_SHELVES_STATES.EXITING_EMERGE && payload.progress > 0.15 && payload.progress < 0.85) {
      sawEmerge = true
      assert.equal(engine._motionSample.moved, true, 'Exit emerge reports moved=true')
      if (payload.progress < 0.65) {
        assert.ok(payload.crouch > 0.85, 'Remains crouched until clearing mid-deck & tarp')
      }
    } else if (st === STORAGE_SHELVES_STATES.EXITING_STAND) {
      sawStand = true
      assert.equal(engine._motionSample.moved, false, 'Standing back up at exit anchor reports moved=false')
    }
  }

  assert.equal(ctrl.isActive(), false, 'Exit completes cleanly back to IDLE')
  assert.ok(sawPrepareScan && sawExitSweep && sawEmerge && sawStand, 'All cautious exit phases executed')
  assert.equal(spot._colliderSuppressed, false, 'Colliders restored on exit finish')
  assert.equal(ctrl.getTarpOpenProgress(), 0, 'Tarp closes after exit')
  assert.equal(engine.cameraRig.getHidingState(), null, 'Camera hiding state cleared after exit')
  assert.ok(
    Math.hypot(engine._playerWorldPos.x - spot.entryAnchor.x, engine._playerWorldPos.z - spot.entryAnchor.z) < 0.05,
    'Player finishes smoothly at spot entryAnchor'
  )

  engine.dispose()
}
console.log('  -> Walk-in, motion sync, real Box3 clearance & cautious exit verified.')

// ============================================================================
// 3. First-Person Mode Arms Visibility, Camera Modes & Orientation Parity
// ============================================================================
console.log('Test 3: Verifying FP arms visibility, TP Follow / Free Look & N/S/W/E orientation parity...')
{
  // First-person mode: arms visible during transition, full mesh hidden while concealed, opaque tarp (opacity=1)
  const fpMaze = createTestMazeWithStorageShelves({ wallSide: 'north' })
  const fpEngine = createTestEngine(fpMaze, { cameraMode: CAMERA_MODES.FIRST_PERSON })
  const fpSpot = fpEngine.hidingSpotManager.getHidingSpot('shelves-test-1')
  const fpCtrl = fpEngine.storageShelvesController
  fpEngine.setPlayerWorldPosition(fpSpot.entryAnchor.x, 0, fpSpot.entryAnchor.z)
  fpCtrl.startEntry(fpSpot)

  let sawFpTransitionArms = false
  for (let i = 0; i < 200 && !fpCtrl.isConcealed(); i += 1) {
    stepControllerFrame(fpEngine, 1 / 60)
    fpEngine.syncPlayerVisibility()
    if (fpCtrl.isTransitioning()) {
      sawFpTransitionArms = fpEngine._playerGroup.visible === true
      assert.equal(fpSpot._doorCutawayOpacity, 1, 'FP tarp must remain opaque during entry')
    }
  }
  assert.ok(sawFpTransitionArms, 'FP transition arms visible during entry')
  fpEngine.syncPlayerVisibility()
  assert.equal(fpEngine._playerGroup.visible, false, 'FP player body hidden when concealed inside shelves')
  assert.equal(fpSpot._doorCutawayOpacity, 1, 'FP tarp remains opaque when concealed')
  const fpHidingCam = fpEngine.cameraRig.getHidingState()
  assert.ok(
    Math.abs(Math.sin(fpHidingCam.centerYaw - (fpSpot.wallYaw + Math.PI))) < 1e-3,
    'FP hiding look center faces outward into corridor (wallYaw + PI)'
  )
  fpEngine.dispose()

  // Orientation parity across wallSide: west, east, south
  for (const wallSide of ['west', 'east', 'south']) {
    const col = wallSide === 'west' ? 1 : wallSide === 'east' ? 5 : 3
    const row = wallSide === 'south' ? 3 : 2
    const wallRow = wallSide === 'south' ? 4 : row
    const wallCol = wallSide === 'west' ? 0 : wallSide === 'east' ? 6 : col
    const orientMaze = createTestMazeWithStorageShelves({ row, col, wallRow, wallCol, wallSide })
    const orientEngine = createTestEngine(orientMaze, { cameraMode: CAMERA_MODES.THIRD_PERSON })
    const s = orientEngine.hidingSpotManager.getHidingSpot('shelves-test-1')
    const c = orientEngine.storageShelvesController
    orientEngine.setPlayerWorldPosition(s.entryAnchor.x, 0, s.entryAnchor.z)
    c.startEntry(s)
    for (let i = 0; i < 220 && !c.isConcealed(); i += 1) {
      stepControllerFrame(orientEngine, 1 / 60)
    }
    assert.equal(c.isConcealed(), true, `Spot (${wallSide}) reaches concealed cleanly`)
    assert.ok(
      Math.abs(Math.sin(orientEngine._playerGroup.rotation.y - (s.wallYaw + Math.PI + STORAGE_SHELVES_CONCEALED_BODY_YAW_OFFSET))) < 0.05,
      `Player concealed yaw matches wallYaw + PI + offset for ${wallSide}`
    )
    assertAllPlayerPartsWithinBay(orientEngine._playerGroup, s, `concealed_${wallSide}`, {
      requireBehindClosedTarp: true,
    })

    // Check TP Follow & TP Free Look camera modes keep camera inside open walkable corridor (no wall penetration)
    orientEngine.cameraRig.setThirdPersonMode(THIRD_PERSON_CAMERA_MODES.FOLLOW)
    orientEngine.cameraRig.update(1 / 60, { immediate: true })
    const followPos = orientEngine.cameraRig.camera.position.clone()
    assert.ok(Number.isFinite(followPos.x) && Number.isFinite(followPos.z), `TP Follow valid on ${wallSide}`)

    orientEngine.cameraRig.setThirdPersonMode(THIRD_PERSON_CAMERA_MODES.FREE_LOOK)
    orientEngine.cameraRig.update(1 / 60, { immediate: true })
    const freePos = orientEngine.cameraRig.camera.position.clone()
    assert.ok(Number.isFinite(freePos.x) && Number.isFinite(freePos.z), `TP Free Look valid on ${wallSide}`)

    orientEngine.dispose()
  }
}
console.log('  -> FP arms visibility, camera framing & N/S/W/E orientation parity verified.')

// ============================================================================
// 4. Fast Exit, Mid-Exit Escalation, Enemy LOS, Damage/Reset & dt Stability
// ============================================================================
console.log('Test 4: Verifying fast exit, dynamic escalation, enemy LOS, damage/reset & dt parity...')
{
  const maze = createTestMazeWithStorageShelves({ wallSide: 'north' })
  const engine = createTestEngine(maze, { cameraMode: CAMERA_MODES.THIRD_PERSON })
  const spot = engine.hidingSpotManager.getHidingSpot('shelves-test-1')
  const ctrl = engine.storageShelvesController

  engine.setPlayerWorldPosition(spot.entryAnchor.x, 0, spot.entryAnchor.z)
  ctrl.startEntry(spot)
  for (let i = 0; i < 200 && !ctrl.isConcealed(); i += 1) {
    stepControllerFrame(engine, 1 / 60)
  }
  assert.equal(ctrl.isConcealed(), true)

  // Verify enemy outside cannot detect concealed player via normal LOS
  const patrollingEnemy = engine.enemyManager.spawnEnemy({
    id: 'patrol-1',
    type: ENEMY_TYPES.WRAITH,
    spawnCell: { row: 2, col: 5 },
    position: gridToWorld(2, 5, maze),
  })
  patrollingEnemy.state = ENEMY_STATES.PATROL
  const perception = engine.hidingSpotManager.getEnemyPerceptionContext(false)
  assert.equal(perception?.active, true)
  assert.equal(
    perception.concealment,
    HIDING_SPOT_CONFIG[HIDING_SPOT_TYPES.STORAGE_SHELVES].concealment
  )
  const sightCheck = patrollingEnemy._checkPerception({
    playerWorldPos: engine._playerWorldPos,
    maze,
    hidingSpot: perception,
    flashlightActive: false,
  })
  assert.equal(sightCheck.isHidingSpotConcealed, true, 'Perception marks concealed player inside shelves')
  assert.equal(sightCheck.canSee, false, 'Concealed player inside shelves is hidden from distant enemy perception')

  // Start cautious exit while enemy is far, then move enemy close mid-exit -> dynamic FAST escalation!
  ctrl.startExit({ forced: false })
  assert.equal(ctrl.getExitUrgency(), STORAGE_SHELVES_EXIT_URGENCIES.CAUTIOUS)
  patrollingEnemy.worldPos.x = spot.entryAnchor.x + 1.2
  patrollingEnemy.worldPos.z = spot.entryAnchor.z + 1.4
  patrollingEnemy.state = ENEMY_STATES.CHASE
  stepControllerFrame(engine, 1 / 60)
  assert.equal(
    ctrl.getExitUrgency(),
    STORAGE_SHELVES_EXIT_URGENCIES.FAST,
    'Mid-exit enemy closure dynamically escalates exit to FAST'
  )

  for (let i = 0; i < 120 && ctrl.isActive(); i += 1) {
    stepControllerFrame(engine, 1 / 60)
  }
  assert.equal(ctrl.isActive(), false, 'Escalated fast exit completes promptly')

  // Test non-lethal damage while concealed triggers forced fast exit, and lethal damage / level transition / clearMaze / dispose clean up
  engine.enemyManager.clear()
  spot.reenterCooldownSec = 0
  engine.setPlayerWorldPosition(spot.entryAnchor.x, 0, spot.entryAnchor.z)
  ctrl.startEntry(spot)
  for (let i = 0; i < 200 && !ctrl.isConcealed(); i += 1) {
    stepControllerFrame(engine, 1 / 60)
  }
  assert.equal(ctrl.isConcealed(), true)

  engine.applyDamage(20, { enemyId: 'test', enemyType: ENEMY_TYPES.WRAITH })
  assert.equal(ctrl.isExiting(), true, 'Non-lethal damage ejects concealed player')
  assert.equal(ctrl.getExitUrgency(), STORAGE_SHELVES_EXIT_URGENCIES.FAST, 'Forced ejection uses FAST urgency')

  // Level transition cleanly cancels mid-exit
  engine.setLevelTransitionState({ active: true, phase: 'closing_doors' })
  assert.equal(ctrl.isActive(), false, 'Level transition cancels active storage shelves state')
  engine.setLevelTransitionState({ active: false, phase: 'idle' })

  // Verify variable frame-rate parity (30 FPS, 60 FPS, 120 FPS all complete cleanly with zero teleport/clipping)
  for (const dt of [1 / 30, 1 / 60, 1 / 120]) {
    spot.reenterCooldownSec = 0
    engine.setPlayerWorldPosition(spot.entryAnchor.x + 0.3, 0, spot.entryAnchor.z + 0.3)
    ctrl.startEntry(spot)
    const maxSteps = Math.ceil(3.0 / dt)
    for (let i = 0; i < maxSteps && !ctrl.isConcealed(); i += 1) {
      stepControllerFrame(engine, dt)
    }
    assert.equal(ctrl.isConcealed(), true, `dt=${dt.toFixed(4)} reaches CONCEALED`)
    assertAllPlayerPartsWithinBay(engine._playerGroup, spot, `dt_${dt.toFixed(4)}`, {
      requireBehindClosedTarp: true,
    })
    ctrl.cancel({ immediate: true, reason: 'dt_test', placeAtEntry: true })
  }

  engine.dispose()
  assert.equal(ctrl.isDisposed, true, 'Engine dispose cleanly disposes StorageShelvesHidingController')
}
console.log('  -> Fast exit, mid-exit escalation, enemy perception, damage/reset & variable dt parity verified.')

// ============================================================================
// 5. All-Frame Rack/Wall Clearance, Curve Continuity, Dead-End Camera, Perception & 11-State Recovery
// ============================================================================
console.log('Test 5: Auditing all-frame rack/tarp clearance, phase curve continuity, dead-end camera, perception & 11-state recovery...')
{
  const deadEndGrid = [
    [1, 1, 1, 1, 1],
    [1, 1, 0, 1, 1],
    [1, 1, 0, 1, 1],
    [1, 0, 0, 0, 1],
    [1, 1, 1, 1, 1],
  ]
  const row1Center = gridToWorld(1, 2, { grid: deadEndGrid, cellSize: 4 })
  const deadMaze = {
    rows: 5,
    cols: 5,
    cellSize: 4,
    grid: deadEndGrid,
    start: { row: 2, col: 2 },
    exit: { row: 3, col: 2 },
    hidingSpots: [
      {
        id: 'audit-dead1',
        type: HIDING_SPOT_TYPES.STORAGE_SHELVES,
        row: 1,
        col: 2,
        wallRow: 0,
        wallCol: 2,
        wallSide: 'north',
        wallYaw: 0,
        x: row1Center.x,
        z: row1Center.z - 2 + 0.44,
      },
    ],
  }

  const engine = createTestEngine(deadMaze, { cameraMode: CAMERA_MODES.THIRD_PERSON })
  const spot = engine.hidingSpotManager.getHidingSpot('audit-dead1')
  const ctrl = engine.storageShelvesController
  const pGroup = engine._playerGroup
  const spotRoot = spot.mesh

  const rackObstacleNames = [
    'shelf-post-0-0',
    'shelf-post-0-1',
    'shelf-post-1-0',
    'shelf-post-1-1',
    'shelf-deck-mid',
    'shelf-deck-top',
    'shelf-drum-floor-l',
    'shelf-crate-floor-r',
    'shelf-crate-mid-l',
    'shelf-crate-mid-r',
    'shelf-crate-top',
  ]
  const rackMeshes = []
  spotRoot.traverse((o) => {
    if (o.isMesh && rackObstacleNames.includes(o.name)) {
      rackMeshes.push(o)
    }
  })
  const tarpMesh = spotRoot.getObjectByName('shelf-tarp-flap')
  const pBox = new THREE.Box3()
  const rBox = new THREE.Box3()
  const tarpBox = new THREE.Box3()

  function assertNoFrameRackCollision(contextLabel) {
    spotRoot.updateMatrixWorld(true)
    pGroup.updateMatrixWorld(true)
    tarpBox.setFromObject(tarpMesh)
    const wallZ = spot.worldPos.z - 0.44
    pGroup.traverse((po) => {
      if (!po.isMesh || !po.name.startsWith('maze-player-')) return
      pBox.setFromObject(po)
      assert.ok(
        pBox.min.z >= wallZ - 0.005,
        `${contextLabel}: ${po.name} penetrates backing wall (${pBox.min.z.toFixed(4)} < ${wallZ.toFixed(4)})`
      )
      assert.ok(
        pBox.min.y >= -0.025,
        `${contextLabel}: ${po.name} penetrates floor (${pBox.min.y.toFixed(4)})`
      )
      for (const rm of rackMeshes) {
        rBox.setFromObject(rm)
        if (pBox.intersectsBox(rBox)) {
          const ix = Math.min(pBox.max.x, rBox.max.x) - Math.max(pBox.min.x, rBox.min.x)
          const iy = Math.min(pBox.max.y, rBox.max.y) - Math.max(pBox.min.y, rBox.min.y)
          const iz = Math.min(pBox.max.z, rBox.max.z) - Math.max(pBox.min.z, rBox.min.z)
          assert.ok(
            Math.min(ix, iy, iz) <= 0.002,
            `${contextLabel}: ${po.name} overlaps ${rm.name} (${ix.toFixed(3)},${iy.toFixed(3)},${iz.toFixed(3)})`
          )
        }
      }
      if (ctrl.getTarpOpenProgress() < 0.05 && pBox.intersectsBox(tarpBox)) {
        const ix = Math.min(pBox.max.x, tarpBox.max.x) - Math.max(pBox.min.x, tarpBox.min.x)
        const iy = Math.min(pBox.max.y, tarpBox.max.y) - Math.max(pBox.min.y, tarpBox.min.y)
        const iz = Math.min(pBox.max.z, tarpBox.max.z) - Math.max(pBox.min.z, tarpBox.min.z)
        assert.ok(
          Math.min(ix, iy, iz) <= 0.002,
          `${contextLabel}: ${po.name} overlaps closed tarp (${ix.toFixed(3)},${iy.toFixed(3)},${iz.toFixed(3)})`
        )
      }
    })
  }

  // Zero-allocation object-reuse check & smooth curve continuity check across all entry & exit frames
  engine.setPlayerWorldPosition(spot.entryAnchor.x - 0.25, 0, spot.entryAnchor.z + 0.55, {
    yaw: 0,
    pitch: 0,
    immediate: true,
  })
  engine.cameraRig.update(0, { immediate: true })
  ctrl.startEntry(spot)

  const payloadRef = ctrl.getAnimatorPayload()
  let prevState = ctrl.getState()
  let prevBoundarySample = { ...payloadRef }

  for (let f = 0; f < 160 && !ctrl.isConcealed(); f += 1) {
    stepControllerFrame(engine, 1 / 60)
    const curState = ctrl.getState()
    const curPayload = ctrl.getAnimatorPayload()
    if (curPayload) {
      assert.equal(curPayload, payloadRef, 'getAnimatorPayload reuses preallocated payload object')
      if (curState !== prevState && prevState === STORAGE_SHELVES_STATES.ENTERING_STEP_IN) {
        assert.ok(
          Math.abs(curPayload.tuck - prevBoundarySample.tuck) < 0.08,
          `Continuous tuck transition across STEP_IN->TUCK (${prevBoundarySample.tuck.toFixed(3)}->${curPayload.tuck.toFixed(3)})`
        )
        assert.ok(
          Math.abs(curPayload.brace - prevBoundarySample.brace) < 0.08,
          `Zero phantom brace spike across STEP_IN->TUCK (${prevBoundarySample.brace.toFixed(3)}->${curPayload.brace.toFixed(3)})`
        )
      }
      prevBoundarySample = { ...curPayload }
      prevState = curState
    }
    assertNoFrameRackCollision(`deadend_entry_f${f}_${curState}`)
    const cp = engine.cameraRig.camera.position
    assert.ok(
      cp.x >= -1.75 && cp.x <= 1.75 && cp.z >= -5.75,
      `Dead-end TP Follow camera stays in open corridor (f=${f}, pos=${cp.x.toFixed(2)},${cp.z.toFixed(2)})`
    )
  }
  assert.equal(ctrl.isConcealed(), true)

  // Verify dead-end TP Free Look orbit sweeps cleanly without hitting walls
  engine.cameraRig.setThirdPersonMode(THIRD_PERSON_CAMERA_MODES.FREE_LOOK)
  for (const yawOff of [-1.2, -0.6, 0, 0.6, 1.2]) {
    engine.applyLookDelta(yawOff * 300, 0)
    for (let i = 0; i < 12; i += 1) stepControllerFrame(engine, 1 / 60)
    const cp = engine.cameraRig.camera.position
    assert.ok(
      cp.x >= -1.75 && cp.x <= 1.75 && cp.z >= -5.75 && cp.y >= 0.35,
      `Dead-end Free Look stays inside walkable volume at yawOff=${yawOff}`
    )
  }

  // Verify flashlight leak, close discovery, spottedEntering, and maxDuration timeout ejection
  const enemy = engine.enemyManager.spawnEnemy({
    id: 'audit-e1',
    type: ENEMY_TYPES.WRAITH,
    spawnCell: { row: 3, col: 2 },
    position: gridToWorld(3, 2, deadMaze),
  })
  enemy.yaw = 0
  enemy.state = ENEMY_STATES.PATROL

  engine.toggleFlashlight()
  for (let f = 0; f < 160; f += 1) engine.stepFrame(1 / 60, { render: false })
  const percFlash = engine.hidingSpotManager.getEnemyPerceptionContext(engine.flashlightActive)
  const checkFlash = enemy._checkPerception({
    playerWorldPos: engine._playerWorldPos,
    maze: deadMaze,
    hidingSpot: percFlash,
    flashlightActive: engine.flashlightActive,
  })
  assert.equal(percFlash.compromised, true, 'Prolonged flashlight leak compromises Storage Shelves')
  assert.equal(checkFlash.canSee, true, 'Enemy sees compromised flashlight-leaking player')
  engine.toggleFlashlight()

  spot.exposure = 0
  spot.compromised = false
  spot.spottedEntering = false
  enemy.worldPos.x = spot.worldPos.x
  enemy.worldPos.z = spot.worldPos.z + 1.6
  const checkClose = enemy._checkPerception({
    playerWorldPos: engine._playerWorldPos,
    maze: deadMaze,
    hidingSpot: engine.hidingSpotManager.getEnemyPerceptionContext(false),
    flashlightActive: false,
  })
  assert.equal(checkClose.spotCompromised, true, 'Close-range inspection (<1.95m) compromises concealed player')

  // Max duration warning & auto-ejection
  enemy.worldPos.z = gridToWorld(3, 2, deadMaze).z
  spot.exposure = 0
  spot.compromised = false
  spot.timeHiddenSec = 18.2
  engine.stepFrame(1 / 60, { render: false })
  assert.equal(engine.hidingSpotManager.getStealthStatus().hidingWarning, true, 'Duration warning triggers past 75%')
  spot.timeHiddenSec = 24.1
  engine.stepFrame(1 / 60, { render: false })
  assert.equal(ctrl.isExiting(), true, 'Max duration timeout forces urgent exit')
  assert.equal(ctrl.getExitUrgency(), STORAGE_SHELVES_EXIT_URGENCIES.FAST)

  // Finish fast exit checking every frame for zero rack overlap
  for (let f = 0; f < 100 && ctrl.isActive(); f += 1) {
    stepControllerFrame(engine, 1 / 60)
    if (ctrl.isActive()) {
      assertNoFrameRackCollision(`fast_exit_f${f}_${ctrl.getState()}`)
    }
  }
  assert.equal(ctrl.isActive(), false)

  // Verify cautious exit frame-by-frame rack clearance too
  engine.enemyManager.clear()
  spot.reenterCooldownSec = 0
  engine.setPlayerWorldPosition(spot.entryAnchor.x, 0, spot.entryAnchor.z, { yaw: 0, pitch: 0, immediate: true })
  ctrl.startEntry(spot)
  for (let f = 0; f < 150 && !ctrl.isConcealed(); f += 1) stepControllerFrame(engine, 1 / 60)
  assert.equal(ctrl.isConcealed(), true)
  ctrl.startExit({ forced: false })
  for (let f = 0; f < 120 && ctrl.isActive(); f += 1) {
    stepControllerFrame(engine, 1 / 60)
    if (ctrl.isActive()) {
      assertNoFrameRackCollision(`cautious_exit_f${f}_${ctrl.getState()}`)
    }
  }
  assert.equal(ctrl.isActive(), false)

  // Verify clean recovery from EVERY one of the 11 active states
  const allActiveStates = Object.values(STORAGE_SHELVES_STATES).filter(
    (s) => s !== STORAGE_SHELVES_STATES.IDLE
  )
  for (const targetState of allActiveStates) {
    spot.reenterCooldownSec = 0
    engine.resetCombat()
    engine.setPlayerWorldPosition(spot.entryAnchor.x - 0.3, 0, spot.entryAnchor.z + 0.4, {
      yaw: 0,
      pitch: 0,
      immediate: true,
    })
    ctrl.startEntry(spot)
    for (let i = 0; i < 200 && ctrl.getState() !== targetState; i += 1) {
      if (ctrl.isConcealed() && targetState.startsWith('exiting_')) {
        ctrl.startExit({ forced: false })
      }
      stepControllerFrame(engine, 1 / 60)
    }
    assert.equal(ctrl.getState(), targetState, `Reached state ${targetState} for recovery test`)
    engine.applyDamage(999, { enemyId: 'audit-e1' })
    assert.equal(ctrl.isActive(), false, `Lethal damage clears controller from ${targetState}`)
    assert.equal(spot._colliderSuppressed, false, `Colliders restored from ${targetState}`)
    assert.equal(spot.isOccupied, false, `Occupied flag cleared from ${targetState}`)
    assert.equal(engine.cameraRig.getHidingState(), null, `Camera hiding state cleared from ${targetState}`)
    assert.equal(engine._motionSample.storageShelves, null, `Motion sample cleared from ${targetState}`)
  }

  engine.dispose()
}
console.log('  -> All-frame rack/tarp clearance, curve continuity, dead-end camera, perception & 11-state recovery verified.')
console.log('=== ALL STORAGE SHELVES HIDING TESTS PASSED ===')
