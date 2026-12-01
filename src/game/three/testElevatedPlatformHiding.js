// Elevated platform hiding spot interaction and enemy denial verification suite
import assert from 'node:assert/strict'
import * as THREE from 'three'
import {
  HIDING_SPOT_CONFIG,
  HIDING_SPOT_TYPES,
  localToWorldSpotOffset,
} from '../mechanics/hidingConfig.js'
import { CELL_SIZE, WALL_HEIGHT, gridToWorld } from '../world/worldCoords.js'
import { MazeSceneEngine } from './MazeSceneEngine.js'
import {
  ELEVATED_PLATFORM_ANIM_MODES,
  ELEVATED_PLATFORM_DECK_Y,
  ELEVATED_PLATFORM_EXIT_URGENCIES,
  ELEVATED_PLATFORM_GRAB_EDGE_Y,
  ELEVATED_PLATFORM_STATES,
  ELEVATED_PLATFORM_TIMINGS,
} from './ElevatedPlatformHidingController.js'
import {
  CAMERA_MODES,
  THIRD_PERSON_CAMERA_MODES,
} from './CameraRig.js'
import { ENEMY_STATES, ENEMY_TYPES, EnemyAgent } from './EnemyAgent.js'
import { buildHidingSpotMesh, disposeHidingSpotMesh } from './buildHidingSpots.js'
import { buildPlayer, disposePlayer } from './buildPlayer.js'

console.log('--- Elevated Platform Redesign & Physical Hand-Climbing Acceptance Suite ---')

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

function createTestMazeWithPlatform({
  spotId = 'platform-test-1',
  row = 1,
  col = 3,
  wallRow = 0,
  wallCol = 3,
  wallSide = 'north',
  wallYaw = 0,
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
    id: 'elevated-platform-test-maze',
    seed: 90909,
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
  const cfg = HIDING_SPOT_CONFIG[HIDING_SPOT_TYPES.ELEVATED_PLATFORM]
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
      type: HIDING_SPOT_TYPES.ELEVATED_PLATFORM,
      row,
      col,
      wallRow,
      wallCol,
      wallSide,
      wallYaw,
      x: spotX,
      y: 0,
      z: spotZ,
      colliderCenter: { x: spotX, z: spotZ },
      colliderHalfWidth: p.halfWidth,
      colliderHalfDepth: (p.halfDepthBack + p.halfDepthFront) * 0.5,
      entryAnchor: { x: entryWorld.x, y: 0, z: entryWorld.z },
      interiorAnchor: {
        x: interiorWorld.x,
        y: p.interiorLocal.y || ELEVATED_PLATFORM_DECK_Y,
        z: interiorWorld.z,
      },
    },
    ...extraSpots,
  ]

  return maze
}

function measurePlayerHandsAndCrown(playerGroup) {
  playerGroup.updateMatrixWorld(true)
  const rig = playerGroup.userData?.rig
  const leftPos = new THREE.Vector3()
  const rightPos = new THREE.Vector3()
  const headPos = new THREE.Vector3()
  const leftTarget =
    playerGroup.getObjectByName('maze-player-hand-left') || rig.leftWristPivot
  const rightTarget =
    playerGroup.getObjectByName('maze-player-hand-right') || rig.rightWristPivot
  leftTarget.getWorldPosition(leftPos)
  rightTarget.getWorldPosition(rightPos)
  rig.headPivot.getWorldPosition(headPos)
  return {
    leftHand: leftPos,
    rightHand: rightPos,
    headCenterY: headPos.y,
    crownY: headPos.y + 0.24,
  }
}

// ============================================================================
// 1. GEOMETRY, LADDER REMOVAL, HEIGHT & REACHABILITY VERIFICATION
// ============================================================================
console.log('Test 1: Elevated Platform Geometry, Complete Ladder Removal & Reachability')
{
  const cfg = HIDING_SPOT_CONFIG[HIDING_SPOT_TYPES.ELEVATED_PLATFORM]
  assert.equal(cfg.verticalElevation, 1.88, 'Configured verticalElevation is 1.88m')
  assert.equal(cfg.ledgeGrabHeight, 1.86, 'Configured ledgeGrabHeight is 1.86m')
  assert.equal(cfg.placement.interiorLocal.y, 1.88, 'Interior local Y sits at 1.88m')
  assert.equal(cfg.cameraPose.playerOffsetY, 1.88, 'Camera pose playerOffsetY is 1.88m')
  assert.equal(
    /ladder/i.test(
      `${cfg.description} ${cfg.subtitles.enter} ${cfg.subtitles.exit} ${cfg.subtitles.warning} ${cfg.subtitles.eject}`
    ),
    false,
    'No ladder references remain in elevated_platform config or subtitles'
  )

  const mesh = buildHidingSpotMesh(
    {
      id: 'geom-platform-1',
      type: HIDING_SPOT_TYPES.ELEVATED_PLATFORM,
      x: 0,
      y: 0,
      z: 0,
      wallYaw: 0,
    },
    { qualityPreset: 'high' }
  )
  assert.ok(mesh && mesh.isGroup, 'Elevated platform mesh group built')
  assert.equal(mesh.userData.platformDeckY, 1.88, 'Mesh userData records 1.88m platformDeckY')
  assert.equal(mesh.userData.grabEdgeLocal.y, 1.86, 'Mesh userData records 1.86m grabEdgeLocal.y')
  assert.equal(mesh.userData.ladderGroup, undefined, 'userData.ladderGroup is completely removed')

  // Verify zero ladder/rung/stair objects exist anywhere in the mesh tree
  const allChildNames = []
  mesh.traverse((node) => {
    if (node.name) allChildNames.push(node.name)
  })
  const forbiddenMatches = allChildNames.filter((name) =>
    /ladder|rung|stair|step/i.test(name)
  )
  assert.deepEqual(
    forbiddenMatches,
    [],
    `Elevated platform contains zero ladder/rung/stair parts (found: ${forbiddenMatches.join(', ')})`
  )

  // Verify required industrial cantilever & hand-climb structural parts exist
  for (const requiredPart of [
    'platform-deck',
    'platform-deck-pad',
    'platform-grab-bar',
    'platform-grab-bracket-l',
    'platform-grab-bracket-r',
    'platform-brace-l',
    'platform-brace-r',
    'platform-gusset-l',
    'platform-gusset-r',
    'platform-center-strut',
    'platform-leg-0',
    'platform-leg-1',
    'platform-baffle-left',
    'platform-baffle-right',
    'hiding-indicator',
  ]) {
    assert.ok(
      mesh.getObjectByName(requiredPart),
      `Platform includes required structural component "${requiredPart}"`
    )
  }

  // Verify height relationships vs enemy height (1.88m eye / 2.15m top), facility ceiling (3.0m), and player overhead reach
  const deckMesh = mesh.getObjectByName('platform-deck')
  const padMesh = mesh.getObjectByName('platform-deck-pad')
  const grabBarMesh = mesh.getObjectByName('platform-grab-bar')
  assert.ok(
    deckMesh.position.y >= 1.8 && padMesh.position.y >= 1.85,
    `Platform deck (${deckMesh.position.y}m) and pad (${padMesh.position.y}m) are genuinely elevated (>=1.84m, up from old 1.32m)`
  )
  assert.ok(
    ELEVATED_PLATFORM_DECK_Y < WALL_HEIGHT - 0.95,
    `Platform deck (${ELEVATED_PLATFORM_DECK_Y}m) leaves headroom below ${WALL_HEIGHT}m ceiling`
  )

  // Measure standing player's raised-arm hand height to prove physical reachability
  const tempPlayer = buildPlayer()
  const rig = tempPlayer.userData.rig
  rig.leftShoulderPivot.rotation.x = 2.42
  rig.rightShoulderPivot.rotation.x = 2.42
  rig.leftElbowPivot.rotation.x = 0.25
  rig.rightElbowPivot.rotation.x = 0.25
  const standingReach = measurePlayerHandsAndCrown(tempPlayer)
  assert.ok(
    standingReach.leftHand.y >= grabBarMesh.position.y - 0.05 &&
      standingReach.rightHand.y >= grabBarMesh.position.y - 0.05,
    `Standing player overhead reach (${standingReach.leftHand.y.toFixed(2)}m) physically reaches grab bar (${grabBarMesh.position.y.toFixed(2)}m)`
  )
  disposePlayer(tempPlayer)
  disposeHidingSpotMesh(mesh)
}

// ============================================================================
// 2. CLIMBING ENTRY ANIMATION & KINEMATICS (APPROACH -> REACH -> GRIP -> PULL-UP -> TRANSITION -> SETTLE -> CONCEALED)
// ============================================================================
console.log('Test 2: Physical Hand-Based Climbing Entry Sequence & 3D Hand-to-Ledge Alignment')
{
  const maze = createTestMazeWithPlatform()
  const engine = createTestEngine(maze)
  const controller = engine.getElevatedPlatformController()
  const spotAgent = engine.getHidingSpotManager().getHidingSpot('platform-test-1')
  assert.ok(controller && spotAgent, 'ElevatedPlatformHidingController and spotAgent initialized')

  // Place player slightly offset in front of platform entry anchor
  engine.setPlayerWorldPosition(
    spotAgent.entryAnchor.x + 0.14,
    0,
    spotAgent.entryAnchor.z + 0.12
  )

  const startRes = engine.handlePrimaryAction()
  assert.equal(startRes.handled, true, 'Primary action initiates elevated platform climb')
  assert.equal(startRes.action, 'enter_start')
  assert.equal(startRes.spotType, HIDING_SPOT_TYPES.ELEVATED_PLATFORM)
  assert.equal(controller.getState(), ELEVATED_PLATFORM_STATES.ENTERING_APPROACH)

  // Duplicate left-click during climb must be rejected cleanly
  const dupRes = engine.handlePrimaryAction()
  assert.equal(dupRes.handled, false)
  assert.equal(dupRes.reason, 'already_handling', 'Duplicate interaction blocked during climb')

  // Player movement must be blocked while climbing
  const moveAttempt = engine.stepMovement({ forwardAxis: 1, strafeAxis: 1, sprint: true }, 0.016)
  assert.equal(moveAttempt.moved, false, 'WASD movement blocked during climb')

  const grabWorld = controller.getGrabEdgeWorldPosition()
  assert.ok(grabWorld && Math.abs(grabWorld.y - ELEVATED_PLATFORM_GRAB_EDGE_Y) < 1e-4)

  const observedStates = new Set([controller.getState()])
  let maxHandYDeltaInGrip = 0
  let maxHandSagittalDistInGrip = 0
  let maxHandYDeltaInPullUp = 0
  let maxHandSagittalDistInPullUp = 0
  let maxShoulderReachInGrip = 0
  let maxElbowFlexInPullUp = 0
  let maxHipLiftInPullUp = 0
  let prevPullUpY = -1
  let pullUpMonotonic = true
  let transitionAsymmetryObserved = false
  let deckPenetrationDetected = false
  let maxEntryCrownY = 0

  // Verify collider is suppressed during climb
  assert.equal(
    spotAgent.getColliderSpecs()[0].enabled,
    false,
    'Platform OBB collider is suppressed while player is climbing'
  )

  // Step through full entry sequence at 120Hz (dt = 1/120s)
  for (let i = 0; i < 160; i += 1) {
    engine.stepFrame(1 / 120)
    const st = controller.getState()
    observedStates.add(st)
    const rig = engine._playerGroup.userData.rig
    const metrics = measurePlayerHandsAndCrown(engine._playerGroup)
    maxEntryCrownY = Math.max(maxEntryCrownY, metrics.crownY)

    const pPos = engine.getPlayerWorldPosition()
    // Compute player localZ relative to platform center (wallYaw = 0 => localZ = pPos.z - spotAgent.worldPos.z)
    const localZ = pPos.z - spotAgent.worldPos.z
    // Deck surface spans localZ in [-0.52, +0.505] at y = 1.88m.
    // Whenever player is inside the deck footprint (localZ < 0.50m), boot sole Y (pPos.y) must be >= 1.85m
    if (localZ < 0.5 && pPos.y < 1.85) {
      deckPenetrationDetected = true
    }

    const leftYDelta = Math.abs(metrics.leftHand.y - grabWorld.y)
    const rightYDelta = Math.abs(metrics.rightHand.y - grabWorld.y)
    const leftSagittal = Math.hypot(
      metrics.leftHand.y - grabWorld.y,
      metrics.leftHand.z - grabWorld.z
    )
    const rightSagittal = Math.hypot(
      metrics.rightHand.y - grabWorld.y,
      metrics.rightHand.z - grabWorld.z
    )

    if (
      st === ELEVATED_PLATFORM_STATES.ENTERING_REACH ||
      st === ELEVATED_PLATFORM_STATES.ENTERING_GRIP
    ) {
      maxShoulderReachInGrip = Math.max(
        maxShoulderReachInGrip,
        rig.leftShoulderPivot.rotation.x,
        rig.rightShoulderPivot.rotation.x
      )
    }

    if (st === ELEVATED_PLATFORM_STATES.ENTERING_GRIP && controller._phaseElapsed > 0.06) {
      maxHandYDeltaInGrip = Math.max(maxHandYDeltaInGrip, leftYDelta, rightYDelta)
      maxHandSagittalDistInGrip = Math.max(
        maxHandSagittalDistInGrip,
        leftSagittal,
        rightSagittal
      )
    }

    if (st === ELEVATED_PLATFORM_STATES.ENTERING_PULL_UP) {
      const py = pPos.y
      if (py < prevPullUpY - 1e-4) {
        pullUpMonotonic = false
      }
      prevPullUpY = py
      maxHandYDeltaInPullUp = Math.max(maxHandYDeltaInPullUp, leftYDelta, rightYDelta)
      maxHandSagittalDistInPullUp = Math.max(
        maxHandSagittalDistInPullUp,
        leftSagittal,
        rightSagittal
      )
      maxElbowFlexInPullUp = Math.max(
        maxElbowFlexInPullUp,
        rig.leftElbowPivot.rotation.x,
        rig.rightElbowPivot.rotation.x
      )
      maxHipLiftInPullUp = Math.max(
        maxHipLiftInPullUp,
        rig.leftHipPivot.rotation.x,
        rig.rightHipPivot.rotation.x
      )
    }

    if (st === ELEVATED_PLATFORM_STATES.ENTERING_TRANSITION) {
      const armDiff = Math.abs(
        rig.rightShoulderPivot.rotation.x - rig.leftShoulderPivot.rotation.x
      )
      const legDiff = Math.abs(
        rig.rightHipPivot.rotation.x - rig.leftHipPivot.rotation.x
      )
      if (armDiff > 0.08 || legDiff > 0.08) {
        transitionAsymmetryObserved = true
      }
    }

    if (st === ELEVATED_PLATFORM_STATES.CONCEALED) {
      break
    }
  }

  // Verify every stage of the climbing sequence executed
  for (const expectedState of [
    ELEVATED_PLATFORM_STATES.ENTERING_APPROACH,
    ELEVATED_PLATFORM_STATES.ENTERING_REACH,
    ELEVATED_PLATFORM_STATES.ENTERING_GRIP,
    ELEVATED_PLATFORM_STATES.ENTERING_PULL_UP,
    ELEVATED_PLATFORM_STATES.ENTERING_TRANSITION,
    ELEVATED_PLATFORM_STATES.ENTERING_SETTLE,
    ELEVATED_PLATFORM_STATES.CONCEALED,
  ]) {
    assert.equal(
      observedStates.has(expectedState),
      true,
      `Entry climb progressed through state "${expectedState}"`
    )
  }

  assert.ok(
    maxShoulderReachInGrip >= 2.25,
    `Arms reached overhead to grab platform edge (max shoulderX=${maxShoulderReachInGrip.toFixed(2)} rad)`
  )
  assert.ok(
    maxHandYDeltaInGrip <= 0.05 && maxHandSagittalDistInGrip <= 0.06,
    `3D hands lock accurately onto grab bar during ENTERING_GRIP (maxYDelta=${maxHandYDeltaInGrip.toFixed(3)}m, maxSagittalDist=${maxHandSagittalDistInGrip.toFixed(3)}m)`
  )
  assert.ok(
    maxHandYDeltaInPullUp <= 0.04 && maxHandSagittalDistInPullUp <= 0.05,
    `3D hands stay locked to grab bar throughout ENTERING_PULL_UP with zero vertical slippage (maxYDelta=${maxHandYDeltaInPullUp.toFixed(3)}m, maxSagittalDist=${maxHandSagittalDistInPullUp.toFixed(3)}m)`
  )
  assert.equal(
    deckPenetrationDetected,
    false,
    'Zero platform deck penetration during climb and mantle (boots never under deck when localZ < 0.50m)'
  )
  assert.ok(
    maxEntryCrownY <= WALL_HEIGHT - 0.12,
    `Player crown (${maxEntryCrownY.toFixed(2)}m) clears ${WALL_HEIGHT}m ceiling throughout entire climb`
  )
  assert.equal(pullUpMonotonic, true, 'Player body rose monotonically during pull-up')
  assert.ok(
    maxElbowFlexInPullUp >= 0.85,
    `Upper body flexed elbows to pull weight up (max elbowX=${maxElbowFlexInPullUp.toFixed(2)} rad)`
  )
  assert.ok(
    maxHipLiftInPullUp >= 0.45,
    `Legs tucked and drove upward during pull-up (max hipX=${maxHipLiftInPullUp.toFixed(2)} rad)`
  )
  assert.equal(
    transitionAsymmetryObserved,
    true,
    'Platform mantle transition showed natural asymmetric lead limb movement'
  )

  // Verify concealed state on platform top & ground-level OBB collider restoration
  assert.equal(controller.isConcealed(), true)
  assert.equal(
    spotAgent.getColliderSpecs()[0].enabled,
    true,
    'Ground-level platform OBB collider is restored once player is concealed on the 1.88m deck'
  )
  // Verify hazard collider sync with allowPushOut does not snap concealed elevated player to ground
  engine._syncHazardColliders?.({ allowPushOut: true })
  const concealedPos = engine.getPlayerWorldPosition()
  assert.ok(
    Math.abs(concealedPos.y - ELEVATED_PLATFORM_DECK_Y) < 0.02,
    `Concealed player rests on elevated deck at y=${concealedPos.y.toFixed(2)}m (expected ${ELEVATED_PLATFORM_DECK_Y}m)`
  )
  const concealedMetrics = measurePlayerHandsAndCrown(engine._playerGroup)
  assert.ok(
    concealedMetrics.crownY <= WALL_HEIGHT - 0.15,
    `Concealed crouched player crown (${concealedMetrics.crownY.toFixed(2)}m) fits safely below ${WALL_HEIGHT}m ceiling`
  )
  assert.equal(
    engine._playerAnimator.getElevatedPlatformState().mode,
    ELEVATED_PLATFORM_ANIM_MODES.CONCEALED
  )

  // Left-click while concealed must require secondary (right-click)
  const primaryWhileHidden = engine.handlePrimaryAction()
  assert.equal(primaryWhileHidden.handled, false)
  assert.equal(primaryWhileHidden.reason, 'hiding_requires_secondary')

  engine.dispose()
}

// ============================================================================
// 3. DESCENDING EXIT ANIMATION (CAUTIOUS VS. URGENT + DYNAMIC MID-EXIT ESCALATION)
// ============================================================================
console.log('Test 3: Physical Hand-Based Climbing Down (Cautious, Urgent & Zero-Jump Escalation)')
{
  const maze = createTestMazeWithPlatform()
  const engine = createTestEngine(maze)
  const controller = engine.getElevatedPlatformController()
  const spotAgent = engine.getHidingSpotManager().getHidingSpot('platform-test-1')

  // Helper to enter and reach CONCEALED quickly
  const climbUpToConcealed = () => {
    engine.setPlayerWorldPosition(spotAgent.entryAnchor.x, 0, spotAgent.entryAnchor.z)
    engine.handlePrimaryAction()
    for (let i = 0; i < 140; i += 1) {
      engine.stepFrame(1 / 100)
      if (controller.isConcealed()) break
    }
    assert.equal(controller.isConcealed(), true)
  }

  // 3A. Cautious exit (no enemies nearby)
  climbUpToConcealed()
  const exitRes = engine.handleSecondaryAction()
  assert.equal(exitRes.handled, true, 'Right-click initiates climb down')
  assert.equal(exitRes.action, 'exit_start')
  assert.equal(
    controller.getExitUrgency(),
    ELEVATED_PLATFORM_EXIT_URGENCIES.CAUTIOUS,
    'Selects cautious descent when no enemies are nearby'
  )
  assert.equal(
    spotAgent.getColliderSpecs()[0].enabled,
    false,
    'Platform OBB collider is suppressed during descent'
  )

  const grabWorld = controller.getGrabEdgeWorldPosition()
  const exitStates = new Set([controller.getState()])
  let minExitHandYDelta = Infinity
  let maxClimbDownHandYDelta = 0
  let maxClimbDownHandSagittalDist = 0
  let prevDescentY = ELEVATED_PLATFORM_DECK_Y + 0.1
  let descentMonotonic = true
  let exitDeckPenetration = false
  let cautiousElapsed = 0

  for (let i = 0; i < 160; i += 1) {
    const dt = 1 / 100
    engine.stepFrame(dt)
    cautiousElapsed += dt
    const st = controller.getState()
    exitStates.add(st)

    const pPos = engine.getPlayerWorldPosition()
    const localZ = pPos.z - spotAgent.worldPos.z
    if (localZ < 0.5 && pPos.y < 1.85) {
      exitDeckPenetration = true
    }

    const metrics = measurePlayerHandsAndCrown(engine._playerGroup)
    const leftYDelta = Math.abs(metrics.leftHand.y - grabWorld.y)
    const rightYDelta = Math.abs(metrics.rightHand.y - grabWorld.y)
    const leftSagittal = Math.hypot(
      metrics.leftHand.y - grabWorld.y,
      metrics.leftHand.z - grabWorld.z
    )
    const rightSagittal = Math.hypot(
      metrics.rightHand.y - grabWorld.y,
      metrics.rightHand.z - grabWorld.z
    )

    if (st === ELEVATED_PLATFORM_STATES.EXITING_GRIP_EDGE) {
      minExitHandYDelta = Math.min(minExitHandYDelta, leftYDelta, rightYDelta)
    }
    if (st === ELEVATED_PLATFORM_STATES.EXITING_CLIMB_DOWN) {
      const py = pPos.y
      if (py > prevDescentY + 1e-4) {
        descentMonotonic = false
      }
      prevDescentY = py
      maxClimbDownHandYDelta = Math.max(maxClimbDownHandYDelta, leftYDelta, rightYDelta)
      maxClimbDownHandSagittalDist = Math.max(
        maxClimbDownHandSagittalDist,
        leftSagittal,
        rightSagittal
      )
    }
    if (st === ELEVATED_PLATFORM_STATES.IDLE) break
  }

  for (const expectedExitState of [
    ELEVATED_PLATFORM_STATES.EXITING_PREPARE,
    ELEVATED_PLATFORM_STATES.EXITING_GRIP_EDGE,
    ELEVATED_PLATFORM_STATES.EXITING_CLIMB_DOWN,
    ELEVATED_PLATFORM_STATES.EXITING_LAND,
    ELEVATED_PLATFORM_STATES.IDLE,
  ]) {
    assert.equal(
      exitStates.has(expectedExitState),
      true,
      `Cautious descent progressed through state "${expectedExitState}"`
    )
  }
  assert.ok(
    minExitHandYDelta <= 0.05,
    `Hands gripped platform edge at support height during EXITING_GRIP_EDGE (minYDelta=${minExitHandYDelta.toFixed(3)}m)`
  )
  assert.ok(
    maxClimbDownHandYDelta <= 0.045 && maxClimbDownHandSagittalDist <= 0.055,
    `3D hands remained locked to grab bar throughout EXITING_CLIMB_DOWN (maxYDelta=${maxClimbDownHandYDelta.toFixed(3)}m, maxSagittalDist=${maxClimbDownHandSagittalDist.toFixed(3)}m)`
  )
  assert.equal(
    exitDeckPenetration,
    false,
    'Zero platform deck penetration during descent (legs swing clear of front lip before lowering)'
  )
  assert.equal(descentMonotonic, true, 'Player body lowered monotonically during climb-down')
  assert.ok(
    Math.abs(engine.getPlayerWorldPosition().y) < 1e-4,
    'Player landed cleanly at floor level y=0'
  )
  assert.equal(
    spotAgent.getColliderSpecs()[0].enabled,
    true,
    'Platform OBB collider is restored after landing'
  )
  assert.equal(engine.getHidingSpotManager().isPlayerHiding(), false)

  // Verify normal player movement is restored after landing
  const postExitMove = engine.stepMovement({ forwardAxis: 0, strafeAxis: 1, sprint: false }, 0.05)
  assert.equal(postExitMove.moved, true, 'Normal player movement restored after landing')

  // 3B. Urgent fast exit when enemy is chasing nearby
  climbUpToConcealed()
  const enemy = engine.enemyManager.spawnEnemy({
    id: 'urgent-exit-enemy',
    type: ENEMY_TYPES.WRAITH,
    cell: { row: 1, col: 4 },
  })
  enemy.state = ENEMY_STATES.CHASE
  enemy.worldPos.x = spotAgent.entryAnchor.x + 1.8
  enemy.worldPos.z = spotAgent.entryAnchor.z

  const fastExitRes = engine.handleSecondaryAction()
  assert.equal(fastExitRes.handled, true)
  assert.equal(
    controller.getExitUrgency(),
    ELEVATED_PLATFORM_EXIT_URGENCIES.FAST,
    'Selects urgent FAST descent when enemy is chasing nearby'
  )

  let fastElapsed = 0
  for (let i = 0; i < 120; i += 1) {
    const dt = 1 / 100
    engine.stepFrame(dt)
    fastElapsed += dt
    if (controller.getState() === ELEVATED_PLATFORM_STATES.IDLE) break
  }
  assert.equal(controller.getState(), ELEVATED_PLATFORM_STATES.IDLE)
  assert.ok(
    fastElapsed < cautiousElapsed - 0.18,
    `Urgent fast descent (${fastElapsed.toFixed(2)}s) completes faster than cautious descent (${cautiousElapsed.toFixed(2)}s)`
  )

  // 3C. Dynamic mid-descent urgency escalation during EXITING_CLIMB_DOWN with zero position jump
  enemy.state = ENEMY_STATES.PATROL
  enemy.worldPos.x = spotAgent.entryAnchor.x + 25
  climbUpToConcealed()
  engine.handleSecondaryAction()
  assert.equal(controller.getExitUrgency(), ELEVATED_PLATFORM_EXIT_URGENCIES.CAUTIOUS)
  // Step into the middle of EXITING_CLIMB_DOWN
  for (let i = 0; i < 70; i += 1) {
    engine.stepFrame(1 / 100)
    if (
      controller.getState() === ELEVATED_PLATFORM_STATES.EXITING_CLIMB_DOWN &&
      controller._phaseElapsed >= 0.14
    ) {
      break
    }
  }
  assert.equal(controller.getState(), ELEVATED_PLATFORM_STATES.EXITING_CLIMB_DOWN)
  const posBeforeEscalation = { ...engine.getPlayerWorldPosition() }

  // Enemy suddenly rushes into range -> triggers _escalateExitToFast during EXITING_CLIMB_DOWN
  enemy.state = ENEMY_STATES.CHASE
  enemy.worldPos.x = spotAgent.entryAnchor.x + 1.5
  engine.stepFrame(1 / 1000) // tiny dt (1ms) to measure instantaneous escalation continuity
  const posAfterEscalation = { ...engine.getPlayerWorldPosition() }
  const escalationJumpY = Math.abs(posAfterEscalation.y - posBeforeEscalation.y)
  assert.equal(
    controller.getExitUrgency(),
    ELEVATED_PLATFORM_EXIT_URGENCIES.FAST,
    'Mid-descent enemy arrival dynamically escalates exit urgency from CAUTIOUS to FAST'
  )
  assert.ok(
    escalationJumpY <= 0.015,
    `Escalating from CAUTIOUS to FAST mid-climb-down produces zero vertical position jump (deltaY=${escalationJumpY.toFixed(4)}m)`
  )

  engine.dispose()
}

// ============================================================================
// 4. FIRST-PERSON & THIRD-PERSON CAMERA FRAMING, CONTINUITY & VISIBILITY
// ============================================================================
console.log('Test 4: First-Person & Third-Person Camera Framing & Continuous Height Curves')
{
  const maze = createTestMazeWithPlatform()
  const engine = createTestEngine(maze, { cameraMode: CAMERA_MODES.FIRST_PERSON })
  const controller = engine.getElevatedPlatformController()
  const spotAgent = engine.getHidingSpotManager().getHidingSpot('platform-test-1')

  // 4A. First-Person climb & descent: verify monotonic height rise/fall & zero frame-1 drop
  engine.setPlayerWorldPosition(spotAgent.entryAnchor.x, 0, spotAgent.entryAnchor.z, {
    immediate: true,
  })
  engine.stepFrame(1 / 60)
  let prevFpCamY = engine.camera.position.y
  assert.ok(Math.abs(prevFpCamY - 1.65) < 0.02, 'Standing FP camera starts at 1.65m')

  engine.handlePrimaryAction()

  let fpArmsVisibleDuringClimb = false
  let maxFpCamY = 0
  let minFpCamY = Infinity
  let maxFpStepDeltaY = 0
  let fpClimbMonotonic = true

  for (let i = 0; i < 140; i += 1) {
    engine.stepFrame(1 / 100)
    const camY = engine.camera.position.y
    maxFpCamY = Math.max(maxFpCamY, camY)
    minFpCamY = Math.min(minFpCamY, camY)
    maxFpStepDeltaY = Math.max(maxFpStepDeltaY, Math.abs(camY - prevFpCamY))
    if (camY < prevFpCamY - 1e-4) {
      fpClimbMonotonic = false
    }
    prevFpCamY = camY

    if (controller.isTransitioning() && engine._playerGroup.visible) {
      const leftHandMesh = engine._playerGroup.getObjectByName('maze-player-hand-left')
      const rightHandMesh = engine._playerGroup.getObjectByName('maze-player-hand-right')
      const jacketMesh = engine._playerGroup.getObjectByName('maze-player-jacket')
      if (leftHandMesh?.visible && rightHandMesh?.visible && !jacketMesh?.visible) {
        fpArmsVisibleDuringClimb = true
      }
    }
    if (controller.isConcealed()) break
  }

  assert.equal(
    fpArmsVisibleDuringClimb,
    true,
    'First-person mode renders player arms/hands reaching and pulling up during climb'
  )
  assert.equal(
    fpClimbMonotonic,
    true,
    'First-person camera rises monotonically from 1.65m to 2.64m with zero frame-1 drop'
  )
  assert.ok(
    minFpCamY >= 1.64 && maxFpCamY >= 2.55 && maxFpCamY <= WALL_HEIGHT - 0.12,
    `First-person camera stays within [1.65m, 2.64m] (min=${minFpCamY.toFixed(2)}m, max=${maxFpCamY.toFixed(2)}m)`
  )
  assert.ok(
    maxFpStepDeltaY <= 0.045,
    `First-person camera height transitions smoothly without sudden vertical snaps (maxStepDeltaY=${maxFpStepDeltaY.toFixed(3)}m)`
  )

  // Settle briefly while concealed on the deck so CameraRig exponential smoothing reaches 2.64m
  for (let i = 0; i < 30; i += 1) {
    engine.stepFrame(1 / 60)
  }
  prevFpCamY = engine.camera.position.y
  assert.ok(
    Math.abs(prevFpCamY - 2.64) < 0.01,
    `Concealed FP camera settles cleanly at 2.64m (actual=${prevFpCamY.toFixed(3)}m)`
  )

  // Verify First-Person descent is also smooth and monotonic back to 1.65m
  engine.handleSecondaryAction()
  let fpDescentMonotonic = true
  let maxFpDescentStepDeltaY = 0
  for (let i = 0; i < 180; i += 1) {
    engine.stepFrame(1 / 100)
    const camY = engine.camera.position.y
    maxFpDescentStepDeltaY = Math.max(maxFpDescentStepDeltaY, Math.abs(camY - prevFpCamY))
    if (camY > prevFpCamY + 1e-4) {
      fpDescentMonotonic = false
    }
    prevFpCamY = camY
    if (controller.getState() === ELEVATED_PLATFORM_STATES.IDLE) break
  }
  assert.equal(
    fpDescentMonotonic,
    true,
    'First-person camera lowers monotonically from 2.64m to 1.65m during descent'
  )
  assert.ok(
    Math.abs(prevFpCamY - 1.65) < 0.02,
    `First-person descent ends cleanly at standing 1.65m eye height (end=${prevFpCamY.toFixed(2)}m)`
  )
  assert.ok(
    maxFpDescentStepDeltaY <= 0.045,
    `First-person descent camera has zero landing jump (maxStepDeltaY=${maxFpDescentStepDeltaY.toFixed(3)}m)`
  )

  // 4B. Third-Person CHARACTER_FOLLOW and FREE_LOOK across every climb & descent state
  engine.cameraRig.setMode(CAMERA_MODES.THIRD_PERSON)
  engine.cameraRig.setThirdPersonMode(THIRD_PERSON_CAMERA_MODES.CHARACTER_FOLLOW)
  engine.setPlayerWorldPosition(spotAgent.entryAnchor.x, 0, spotAgent.entryAnchor.z)
  engine.stepFrame(1 / 60)

  engine.handlePrimaryAction()
  for (let i = 0; i < 140; i += 1) {
    engine.stepFrame(1 / 100)
    assert.equal(
      engine._playerGroup.visible,
      true,
      'Full player body remains visible in Third-Person CHARACTER_FOLLOW throughout climb'
    )
    assert.ok(
      engine.camera.position.y >= 1.2 && engine.camera.position.y <= 2.86,
      `TP CHARACTER_FOLLOW camera Y (${engine.camera.position.y.toFixed(2)}m) stays within corridor bounds during climb`
    )
    if (controller.isConcealed()) break
  }
  assert.equal(controller.isConcealed(), true)

  // Switch to FREE_LOOK with custom orbit yaw and verify descent preserves free-look yaw without snapping
  engine.cameraRig.setThirdPersonMode(THIRD_PERSON_CAMERA_MODES.FREE_LOOK)
  const customOrbitYaw = 0.72
  engine.cameraRig.setLookDirection(customOrbitYaw, -0.25)
  engine.stepFrame(1 / 60)
  assert.ok(
    engine.camera.position.y >= 1.5 && engine.camera.position.y <= 2.86,
    `Third-person FREE_LOOK camera (${engine.camera.position.y.toFixed(2)}m) stays within corridor bounds`
  )

  engine.handleSecondaryAction()
  for (let i = 0; i < 150; i += 1) {
    engine.stepFrame(1 / 100)
    assert.ok(
      engine.camera.position.y <= 2.86 && engine.camera.position.y >= 0.4,
      `TP FREE_LOOK camera height (${engine.camera.position.y.toFixed(2)}m) remains bounded throughout descent`
    )
    if (controller.getState() === ELEVATED_PLATFORM_STATES.IDLE) break
  }
  assert.ok(
    Math.abs(engine.cameraRig.getCameraLookDirection().yaw - customOrbitYaw) < 1e-4,
    'Third-person FREE_LOOK orbit yaw is preserved without snapping on descent completion'
  )

  engine.dispose()
}

// ============================================================================
// 5. ALL 12 ENEMY DETECTION SCENARIOS FROM PROMPT SECTION 7
// ============================================================================
console.log('Test 5: All 12 Enemy Detection & Vertical Separation Scenarios')
{
  const maze = createTestMazeWithPlatform()
  const engine = createTestEngine(maze)
  const controller = engine.getElevatedPlatformController()
  const spotAgent = engine.getHidingSpotManager().getHidingSpot('platform-test-1')

  const enemy = new EnemyAgent('platform-perception-enemy', {
    type: ENEMY_TYPES.WRAITH,
    maze,
    spawnCell: { row: 1, col: 3 },
    patrolRoute: [
      { row: 1, col: 2 },
      { row: 1, col: 4 },
    ],
  })

  // Climb onto platform and reach CONCEALED
  engine.setPlayerWorldPosition(spotAgent.entryAnchor.x, 0, spotAgent.entryAnchor.z)
  engine.handlePrimaryAction()
  for (let i = 0; i < 140; i += 1) {
    engine.stepFrame(1 / 100)
    if (controller.isConcealed()) break
  }
  assert.equal(controller.isConcealed(), true)

  const perceptionContextConcealed = engine
    .getHidingSpotManager()
    .getEnemyPerceptionContext(false)
  assert.equal(perceptionContextConcealed.verticalElevation, 1.88)

  // Scenario 1: Enemy directly underneath platform (ground level y = 0)
  enemy.worldPos.x = spotAgent.interiorAnchor.x
  enemy.worldPos.y = 0
  enemy.worldPos.z = spotAgent.interiorAnchor.z + 0.15
  enemy.yaw = 0
  const s1 = enemy._checkPerception({
    playerWorldPos: engine.getPlayerWorldPosition(),
    playerGridCell: engine.getPlayerGridCell(),
    playerMotion: { moved: false, isSprinting: false },
    hidingSpot: perceptionContextConcealed,
    maze,
  })
  assert.equal(s1.isElevatedAboveEnemy, true, 'Scenario 1: Enemy directly underneath recognizes vertical elevation')
  assert.equal(s1.isHidden, true, 'Scenario 1: Concealed player directly overhead is hidden')
  assert.equal(s1.canSee, false, 'Scenario 1: Enemy directly underneath cannot see concealed player')

  // Scenario 2: Enemy walking beside platform (ground level y = 0)
  enemy.worldPos.x = spotAgent.interiorAnchor.x + 1.15
  enemy.worldPos.y = 0
  enemy.worldPos.z = spotAgent.entryAnchor.z
  enemy.yaw = Math.PI * 0.5
  const s2 = enemy._checkPerception({
    playerWorldPos: engine.getPlayerWorldPosition(),
    playerGridCell: engine.getPlayerGridCell(),
    playerMotion: { moved: false, isSprinting: false },
    hidingSpot: perceptionContextConcealed,
    maze,
  })
  assert.equal(s2.isElevatedAboveEnemy, true, 'Scenario 2: Enemy walking beside platform recognizes elevation')
  assert.equal(s2.canSee, false, 'Scenario 2: Enemy walking beside platform does not see concealed player')

  // Scenario 3: Enemy approaching from down the corridor (ground level y = 0)
  enemy.worldPos.x = spotAgent.interiorAnchor.x + 5.5
  enemy.worldPos.y = 0
  enemy.worldPos.z = spotAgent.entryAnchor.z
  enemy.yaw = Math.PI * 0.5
  const s3 = enemy._checkPerception({
    playerWorldPos: engine.getPlayerWorldPosition(),
    playerGridCell: engine.getPlayerGridCell(),
    playerMotion: { moved: false, isSprinting: false },
    hidingSpot: perceptionContextConcealed,
    maze,
  })
  assert.equal(s3.isElevatedAboveEnemy, true, 'Scenario 3: Approaching corridor enemy recognizes elevation')
  assert.equal(s3.canSee, false, 'Scenario 3: Approaching corridor enemy does not see concealed player')

  // Scenario 4: Enemy looking directly toward the platform from ground level
  enemy.worldPos.x = spotAgent.interiorAnchor.x
  enemy.worldPos.y = 0
  enemy.worldPos.z = spotAgent.interiorAnchor.z + 2.2
  enemy.yaw = 0 // Facing -Z directly toward platform
  const s4 = enemy._checkPerception({
    playerWorldPos: engine.getPlayerWorldPosition(),
    playerGridCell: engine.getPlayerGridCell(),
    playerMotion: { moved: false, isSprinting: false },
    hidingSpot: perceptionContextConcealed,
    maze,
  })
  assert.equal(s4.isElevatedAboveEnemy, true, 'Scenario 4: Ground enemy looking toward platform recognizes elevation')
  assert.equal(s4.isHidden, true, 'Scenario 4: Quiet concealed player on platform remains hidden')
  assert.equal(s4.canSee, false, 'Scenario 4: Ground enemy looking toward platform cannot see quiet concealed player')

  // Scenario 5: Enemy with clear line of sight to an EXPOSED player at platform height (not actively hiding)
  const s5 = enemy._checkPerception({
    playerWorldPos: engine.getPlayerWorldPosition(),
    playerGridCell: engine.getPlayerGridCell(),
    playerMotion: { moved: false, isSprinting: false },
    hidingSpot: { active: false },
    maze,
  })
  assert.equal(s5.isElevatedAboveEnemy, false, 'Scenario 5: Unconcealed player gets no elevation immunity')
  assert.equal(s5.isHidden, false, 'Scenario 5: Exposed player is not hidden')
  assert.equal(s5.canSee, true, 'Scenario 5: Enemy with clear LOS detects exposed player')

  // Scenario 8: Player hiding on platform with flashlight enabled
  const s8 = enemy._checkPerception({
    playerWorldPos: engine.getPlayerWorldPosition(),
    playerGridCell: engine.getPlayerGridCell(),
    playerMotion: { moved: false, isSprinting: false },
    hidingSpot: { ...perceptionContextConcealed, flashlightExposed: true },
    maze,
  })
  assert.equal(s8.canSee, true, 'Scenario 8: Flashlight enabled while hidden on platform reveals player')

  // Scenario 9: Player generating noise while hidden on platform
  const s9 = enemy._checkPerception({
    playerWorldPos: engine.getPlayerWorldPosition(),
    playerGridCell: engine.getPlayerGridCell(),
    playerMotion: { moved: false, isSprinting: false },
    soundEvent: {
      position: { x: spotAgent.interiorAnchor.x, y: 1.88, z: spotAgent.interiorAnchor.z },
      cell: { row: spotAgent.row, col: spotAgent.col },
      range: 5.5,
    },
    hidingSpot: perceptionContextConcealed,
    maze,
  })
  assert.equal(s9.canHear, true, 'Scenario 9: Enemy hears noise generated by player on platform')

  // Scenario 10: Player already compromised by previous detection (spottedEntering = true)
  const s10 = enemy._checkPerception({
    playerWorldPos: engine.getPlayerWorldPosition(),
    playerGridCell: engine.getPlayerGridCell(),
    playerMotion: { moved: false, isSprinting: false },
    hidingSpot: { ...perceptionContextConcealed, spottedEntering: true },
    maze,
  })
  assert.equal(s10.spotCompromised, true, 'Scenario 10: Previously spotted entry marks platform compromised')
  assert.equal(s10.isHidden, false, 'Scenario 10: Compromised platform no longer conceals player')
  assert.equal(s10.canSee, true, 'Scenario 10: Enemy sees player on compromised platform')

  // Scenario 11: Enemy investigating sound near platform (hears sound, approaches, but quiet concealed player above remains unseen)
  enemy.state = ENEMY_STATES.INVESTIGATE
  const s11 = enemy._checkPerception({
    playerWorldPos: engine.getPlayerWorldPosition(),
    playerGridCell: engine.getPlayerGridCell(),
    playerMotion: { moved: false, isSprinting: false },
    soundEvent: {
      position: { x: spotAgent.entryAnchor.x, y: 0, z: spotAgent.entryAnchor.z },
      cell: { row: spotAgent.row, col: spotAgent.col },
      range: 6.0,
    },
    hidingSpot: perceptionContextConcealed,
    maze,
  })
  assert.equal(s11.canHear, true, 'Scenario 11: Investigating enemy hears nearby sound')
  assert.equal(s11.canSee, false, 'Scenario 11: Investigating ground-level enemy still cannot see quiet overhead player')

  // Scenario 12: Enemy elevated to a position where player on open platform is within vertical sightline
  enemy.worldPos.y = 1.15 // Vertical separation = 1.88 - 1.15 = 0.73m (< 1.15m threshold)
  const s12 = enemy._checkPerception({
    playerWorldPos: engine.getPlayerWorldPosition(),
    playerGridCell: engine.getPlayerGridCell(),
    playerMotion: { moved: false, isSprinting: false },
    hidingSpot: perceptionContextConcealed,
    maze,
  })
  assert.equal(s12.isElevatedAboveEnemy, false, 'Scenario 12: Elevated enemy defeats vertical separation threshold')
  assert.equal(s12.spotCompromised, true, 'Scenario 12: Open-top platform is compromised when enemy has elevated sightline')
  assert.equal(s12.canSee, true, 'Scenario 12: Elevated enemy with direct LOS sees player on open-top platform')
  enemy.worldPos.y = 0

  // Scenario 7: Player actively exiting (climbing down) while enemy has line of sight
  engine.handleSecondaryAction()
  engine.stepFrame(0.35) // Step into EXITING_GRIP_EDGE / EXITING_CLIMB_DOWN
  assert.equal(controller.isExiting(), true)
  const s7 = enemy._checkPerception({
    playerWorldPos: engine.getPlayerWorldPosition(),
    playerGridCell: engine.getPlayerGridCell(),
    playerMotion: { moved: false, isSprinting: false },
    hidingSpot: engine.getHidingSpotManager().getEnemyPerceptionContext(false),
    maze,
  })
  assert.equal(s7.isHidden, false, 'Scenario 7: Player actively climbing down is not hidden')
  assert.equal(s7.canSee, true, 'Scenario 7: Enemy with LOS detects player climbing down from platform')

  // Finish exit before testing Scenario 6
  for (let i = 0; i < 140; i += 1) {
    engine.stepFrame(1 / 100)
    if (controller.getState() === ELEVATED_PLATFORM_STATES.IDLE) break
  }

  // Scenario 6: Player actively climbing up while enemy has line of sight
  controller.reset()
  engine.getHidingSpotManager().resetStates()
  engine.setPlayerWorldPosition(spotAgent.entryAnchor.x, 0, spotAgent.entryAnchor.z)

  const liveEnemy = engine.enemyManager.spawnEnemy({
    id: 'watching-patrol-enemy',
    type: ENEMY_TYPES.WRAITH,
    cell: { row: 1, col: 4 },
    patrolRoute: [
      { row: 1, col: 4 },
      { row: 1, col: 2 },
    ],
  })
  liveEnemy.state = ENEMY_STATES.PATROL
  liveEnemy.worldPos.x = spotAgent.entryAnchor.x + 5.2
  liveEnemy.worldPos.z = spotAgent.entryAnchor.z
  liveEnemy.yaw = Math.PI / 2 // Facing -X (toward player at entryAnchor.x)

  engine.handlePrimaryAction()
  engine.stepFrame(0.25)
  const s6 = liveEnemy._checkPerception({
    playerWorldPos: engine.getPlayerWorldPosition(),
    playerGridCell: engine.getPlayerGridCell(),
    playerMotion: { moved: false, isSprinting: false },
    hidingSpot: engine.getHidingSpotManager().getEnemyPerceptionContext(false),
    maze,
  })
  assert.equal(s6.canSee, true, 'Scenario 6: Enemy directly sees exposed player actively pulling up onto platform')

  for (let i = 0; i < 130; i += 1) {
    engine.stepFrame(1 / 100)
    if (controller.isConcealed()) break
  }
  const compromisedCtx = engine.getHidingSpotManager().getEnemyPerceptionContext(false)
  assert.equal(
    compromisedCtx.spottedEntering,
    true,
    'Scenario 6: Climbing onto platform in full view of enemy marks spot as spottedEntering'
  )

  enemy.dispose()
  engine.dispose()
}

// ============================================================================
// 6. COMPREHENSIVE RECOVERY TESTS (DAMAGE IN EVERY ENTRY/EXIT PHASE, TIMEOUT, RESET, DISPOSAL)
// ============================================================================
console.log('Test 6: Damage Recovery Across Every Entry & Exit Phase, Timeout & Lifecycle Cleanup')
{
  const maze = createTestMazeWithPlatform()
  const engine = createTestEngine(maze)
  const controller = engine.getElevatedPlatformController()
  const spotAgent = engine.getHidingSpotManager().getHidingSpot('platform-test-1')

  // 6A. Non-lethal damage during EVERY entry phase cancels climb cleanly and grounds player at y = 0
  const entryPhases = [
    ELEVATED_PLATFORM_STATES.ENTERING_APPROACH,
    ELEVATED_PLATFORM_STATES.ENTERING_REACH,
    ELEVATED_PLATFORM_STATES.ENTERING_GRIP,
    ELEVATED_PLATFORM_STATES.ENTERING_PULL_UP,
    ELEVATED_PLATFORM_STATES.ENTERING_TRANSITION,
    ELEVATED_PLATFORM_STATES.ENTERING_SETTLE,
  ]

  for (const targetEntryPhase of entryPhases) {
    controller.reset()
    engine.getHidingSpotManager().resetStates()
    engine.health = 100
    engine.damageImmunityTimer = 0
    engine.setPlayerWorldPosition(spotAgent.entryAnchor.x, 0, spotAgent.entryAnchor.z)
    engine.handlePrimaryAction()

    for (let i = 0; i < 160; i += 1) {
      if (controller.getState() === targetEntryPhase) break
      engine.stepFrame(1 / 120)
    }
    assert.equal(
      controller.getState(),
      targetEntryPhase,
      `Reached entry phase "${targetEntryPhase}" for damage interruption test`
    )

    engine.applyDamage(10, `test_damage_${targetEntryPhase}`)
    assert.equal(
      controller.getState(),
      ELEVATED_PLATFORM_STATES.IDLE,
      `Non-lethal damage during "${targetEntryPhase}" cleanly aborts climb to IDLE`
    )
    assert.ok(
      Math.abs(engine.getPlayerWorldPosition().y) < 1e-4,
      `Player is grounded at y=0 after damage interruption during "${targetEntryPhase}"`
    )
    assert.equal(
      spotAgent.getColliderSpecs()[0].enabled,
      true,
      `Platform collider is restored after damage interruption during "${targetEntryPhase}"`
    )
  }

  // 6B. Non-lethal damage during EVERY cautious exit phase escalates to FAST and completes landing at y = 0
  const exitPhases = [
    ELEVATED_PLATFORM_STATES.EXITING_PREPARE,
    ELEVATED_PLATFORM_STATES.EXITING_GRIP_EDGE,
    ELEVATED_PLATFORM_STATES.EXITING_CLIMB_DOWN,
    ELEVATED_PLATFORM_STATES.EXITING_LAND,
  ]

  for (const targetExitPhase of exitPhases) {
    controller.reset()
    engine.getHidingSpotManager().resetStates()
    engine.health = 100
    engine.damageImmunityTimer = 0
    engine.setPlayerWorldPosition(spotAgent.entryAnchor.x, 0, spotAgent.entryAnchor.z)
    engine.handlePrimaryAction()
    for (let i = 0; i < 150; i += 1) {
      engine.stepFrame(1 / 100)
      if (controller.isConcealed()) break
    }
    assert.equal(controller.isConcealed(), true)

    engine.handleSecondaryAction()
    assert.equal(controller.getExitUrgency(), ELEVATED_PLATFORM_EXIT_URGENCIES.CAUTIOUS)

    for (let i = 0; i < 160; i += 1) {
      if (controller.getState() === targetExitPhase) break
      engine.stepFrame(1 / 120)
    }
    assert.equal(
      controller.getState(),
      targetExitPhase,
      `Reached exit phase "${targetExitPhase}" for damage escalation test`
    )

    engine.applyDamage(10, `test_damage_${targetExitPhase}`)
    assert.equal(
      controller.getExitUrgency(),
      ELEVATED_PLATFORM_EXIT_URGENCIES.FAST,
      `Non-lethal damage during "${targetExitPhase}" escalates exit urgency to FAST`
    )

    for (let i = 0; i < 120; i += 1) {
      engine.stepFrame(1 / 100)
      if (controller.getState() === ELEVATED_PLATFORM_STATES.IDLE) break
    }
    assert.equal(
      controller.getState(),
      ELEVATED_PLATFORM_STATES.IDLE,
      `Escalated exit from "${targetExitPhase}" completes cleanly to IDLE`
    )
    assert.ok(
      Math.abs(engine.getPlayerWorldPosition().y) < 1e-4,
      `Player lands cleanly at y=0 after damage during "${targetExitPhase}"`
    )
  }

  // 6C. Timeout ejection triggers forced climb-down instead of instant snap
  controller.reset()
  engine.getHidingSpotManager().resetStates()
  engine.health = 100
  engine.damageImmunityTimer = 0
  engine.setPlayerWorldPosition(spotAgent.entryAnchor.x, 0, spotAgent.entryAnchor.z)
  engine.handlePrimaryAction()
  for (let i = 0; i < 140; i += 1) {
    engine.stepFrame(1 / 100)
    if (controller.isConcealed()) break
  }
  assert.equal(controller.isConcealed(), true)
  for (let i = 0; i < 55; i += 1) {
    engine.stepFrame(0.5)
    if (controller.isExiting()) break
  }
  assert.equal(
    controller.isExiting(),
    true,
    'Exceeding maxDurationSec on elevated platform triggers animated forced climb-down'
  )

  // 6D. Lethal damage mid-descent grounds and cleans up controller immediately
  engine.damageImmunityTimer = 0
  engine.applyDamage(999, 'lethal_test')
  assert.equal(controller.getState(), ELEVATED_PLATFORM_STATES.IDLE)
  assert.ok(Math.abs(engine.getPlayerWorldPosition().y) < 1e-4)

  // 6E. Level transition interruption while elevated grounds player and restores collider
  controller.reset()
  engine.getHidingSpotManager().resetStates()
  engine.health = 100
  engine.damageImmunityTimer = 0
  engine.isGameOver = false
  engine.setPlayerWorldPosition(spotAgent.entryAnchor.x, 0, spotAgent.entryAnchor.z)
  engine.handlePrimaryAction()
  for (let i = 0; i < 140; i += 1) {
    engine.stepFrame(1 / 100)
    if (controller.isConcealed()) break
  }
  assert.equal(controller.isConcealed(), true)
  const origIsLevelTransitionActive = engine.isLevelTransitionActive
  engine.isLevelTransitionActive = () => true
  controller.update(1 / 60)
  assert.equal(
    controller.getState(),
    ELEVATED_PLATFORM_STATES.IDLE,
    'Active level transition immediately cancels elevated platform state to IDLE'
  )
  assert.ok(
    Math.abs(engine.getPlayerWorldPosition().y) < 1e-4,
    'Level transition interruption grounds player cleanly at y=0'
  )
  assert.equal(
    spotAgent.getColliderSpecs()[0].enabled,
    true,
    'Level transition interruption restores platform collider'
  )
  engine.isLevelTransitionActive = origIsLevelTransitionActive

  // 6F. Explicit reset() mid-pull-up & engine.dispose() mid-concealment clean up safely
  controller.reset()
  engine.getHidingSpotManager().resetStates()
  engine.setPlayerWorldPosition(spotAgent.entryAnchor.x, 0, spotAgent.entryAnchor.z)
  engine.handlePrimaryAction()
  for (let i = 0; i < 100; i += 1) {
    engine.stepFrame(1 / 120)
    if (controller.getState() === ELEVATED_PLATFORM_STATES.ENTERING_PULL_UP) break
  }
  assert.equal(controller.getState(), ELEVATED_PLATFORM_STATES.ENTERING_PULL_UP)
  controller.reset()
  assert.equal(controller.getState(), ELEVATED_PLATFORM_STATES.IDLE)
  assert.ok(Math.abs(engine.getPlayerWorldPosition().y) < 1e-4)
  assert.equal(spotAgent.getColliderSpecs()[0].enabled, true)

  // Verify timing budgets are responsive
  const totalEntrySec =
    ELEVATED_PLATFORM_TIMINGS.enterApproachSec +
    ELEVATED_PLATFORM_TIMINGS.enterReachSec +
    ELEVATED_PLATFORM_TIMINGS.enterGripSec +
    ELEVATED_PLATFORM_TIMINGS.enterPullUpSec +
    ELEVATED_PLATFORM_TIMINGS.enterTransitionSec +
    ELEVATED_PLATFORM_TIMINGS.enterSettleSec
  assert.ok(
    totalEntrySec >= 0.85 && totalEntrySec <= 1.25,
    `Total entry climb budget (${totalEntrySec.toFixed(2)}s) is athletic and responsive`
  )

  // Dispose while actively climbing/concealed verifies safe full cleanup
  engine.setPlayerWorldPosition(spotAgent.entryAnchor.x, 0, spotAgent.entryAnchor.z)
  engine.handlePrimaryAction()
  engine.stepFrame(0.35)
  engine.dispose()
  assert.equal(controller.isDisposed, true, 'Controller is disposed cleanly on engine.dispose()')
  assert.equal(controller.getState(), ELEVATED_PLATFORM_STATES.IDLE)
}

console.log('✓ All Elevated Platform Redesign, Hand-Climbing & Defect Audit tests passed!')

