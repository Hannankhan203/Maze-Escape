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
  let minHandToBarDistInGrip = Infinity
  let minHandYDeltaInGrip = Infinity
  let maxShoulderReachInGrip = 0
  let maxElbowFlexInPullUp = 0
  let maxHipLiftInPullUp = 0
  let prevPullUpY = -1
  let pullUpMonotonic = true
  let transitionAsymmetryObserved = false

  // Step through full entry sequence at 120Hz (dt = 1/120s)
  for (let i = 0; i < 160; i += 1) {
    engine.stepFrame(1 / 120)
    const st = controller.getState()
    observedStates.add(st)
    const rig = engine._playerGroup.userData.rig
    const metrics = measurePlayerHandsAndCrown(engine._playerGroup)

    if (
      st === ELEVATED_PLATFORM_STATES.ENTERING_REACH ||
      st === ELEVATED_PLATFORM_STATES.ENTERING_GRIP
    ) {
      maxShoulderReachInGrip = Math.max(
        maxShoulderReachInGrip,
        rig.leftShoulderPivot.rotation.x,
        rig.rightShoulderPivot.rotation.x
      )
      const leftDist = Math.hypot(
        metrics.leftHand.x - grabWorld.x,
        metrics.leftHand.y - grabWorld.y,
        metrics.leftHand.z - grabWorld.z
      )
      const rightDist = Math.hypot(
        metrics.rightHand.x - grabWorld.x,
        metrics.rightHand.y - grabWorld.y,
        metrics.rightHand.z - grabWorld.z
      )
      minHandToBarDistInGrip = Math.min(minHandToBarDistInGrip, leftDist, rightDist)
      minHandYDeltaInGrip = Math.min(
        minHandYDeltaInGrip,
        Math.abs(metrics.leftHand.y - grabWorld.y),
        Math.abs(metrics.rightHand.y - grabWorld.y)
      )
    }

    if (st === ELEVATED_PLATFORM_STATES.ENTERING_PULL_UP) {
      const py = engine.getPlayerWorldPosition().y
      if (py < prevPullUpY - 1e-4) {
        pullUpMonotonic = false
      }
      prevPullUpY = py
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
    minHandYDeltaInGrip <= 0.14 && minHandToBarDistInGrip <= 0.36,
    `3D hands physically aligned with grab bar (minYDelta=${minHandYDeltaInGrip.toFixed(3)}m, min3DDist=${minHandToBarDistInGrip.toFixed(3)}m)`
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

  // Verify concealed state on platform top
  assert.equal(controller.isConcealed(), true)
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
console.log('Test 3: Physical Hand-Based Climbing Down (Cautious, Urgent & Dynamic Escalation)')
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

  const grabWorld = controller.getGrabEdgeWorldPosition()
  const exitStates = new Set([controller.getState()])
  let minExitHandYDelta = Infinity
  let prevDescentY = ELEVATED_PLATFORM_DECK_Y + 0.1
  let descentMonotonic = true
  let cautiousElapsed = 0

  for (let i = 0; i < 160; i += 1) {
    const dt = 1 / 100
    engine.stepFrame(dt)
    cautiousElapsed += dt
    const st = controller.getState()
    exitStates.add(st)

    if (st === ELEVATED_PLATFORM_STATES.EXITING_GRIP_EDGE) {
      const metrics = measurePlayerHandsAndCrown(engine._playerGroup)
      minExitHandYDelta = Math.min(
        minExitHandYDelta,
        Math.abs(metrics.leftHand.y - grabWorld.y),
        Math.abs(metrics.rightHand.y - grabWorld.y)
      )
    }
    if (st === ELEVATED_PLATFORM_STATES.EXITING_CLIMB_DOWN) {
      const py = engine.getPlayerWorldPosition().y
      if (py > prevDescentY + 1e-4) {
        descentMonotonic = false
      }
      prevDescentY = py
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
    minExitHandYDelta <= 0.16,
    `Hands gripped platform edge at support height during descent (minYDelta=${minExitHandYDelta.toFixed(3)}m)`
  )
  assert.equal(descentMonotonic, true, 'Player body lowered monotonically during climb-down')
  assert.ok(
    Math.abs(engine.getPlayerWorldPosition().y) < 1e-4,
    'Player landed cleanly at floor level y=0'
  )
  assert.equal(engine.getHidingSpotManager().isPlayerHiding(), false)

  // Verify normal player movement is restored after landing
  const postExitMove = engine.stepMovement({ forwardAxis: 0, strafeAxis: 1, sprint: false }, 0.05)
  assert.equal(postExitMove.moved, true, 'Normal player movement restored after landing')

  // 3B. Urgent fast exit when enemy is chasing nearby
  climbUpToConcealed()
  const enemy = engine.enemyManager.spawnEnemy({
    id: 'urgent-exit-enemy',
    type: ENEMY_TYPES.STALKER,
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

  // 3C. Dynamic mid-descent urgency escalation (starts cautious, enemy enters chase mid-exit)
  enemy.state = ENEMY_STATES.PATROL
  enemy.worldPos.x = spotAgent.entryAnchor.x + 25
  climbUpToConcealed()
  engine.handleSecondaryAction()
  assert.equal(controller.getExitUrgency(), ELEVATED_PLATFORM_EXIT_URGENCIES.CAUTIOUS)
  engine.stepFrame(0.05)
  // Enemy suddenly rushes into range
  enemy.state = ENEMY_STATES.CHASE
  enemy.worldPos.x = spotAgent.entryAnchor.x + 1.5
  engine.stepFrame(0.05)
  assert.equal(
    controller.getExitUrgency(),
    ELEVATED_PLATFORM_EXIT_URGENCIES.FAST,
    'Mid-descent enemy arrival dynamically escalates exit urgency from CAUTIOUS to FAST'
  )

  engine.dispose()
}

// ============================================================================
// 4. FIRST-PERSON & THIRD-PERSON CAMERA FRAMING & VISIBILITY
// ============================================================================
console.log('Test 4: First-Person & Third-Person Camera Framing (No Ceiling or Deck Clipping)')
{
  const maze = createTestMazeWithPlatform()
  const engine = createTestEngine(maze, { cameraMode: CAMERA_MODES.FIRST_PERSON })
  const controller = engine.getElevatedPlatformController()
  const spotAgent = engine.getHidingSpotManager().getHidingSpot('platform-test-1')

  // 4A. First-Person climb: camera rises smoothly & first-person interaction arms are visible
  engine.setPlayerWorldPosition(spotAgent.entryAnchor.x, 0, spotAgent.entryAnchor.z)
  engine.handlePrimaryAction()

  let fpArmsVisibleDuringClimb = false
  let maxFpCamY = 0
  let minFpCamY = Infinity
  for (let i = 0; i < 130; i += 1) {
    engine.stepFrame(1 / 100)
    const camY = engine.camera.position.y
    maxFpCamY = Math.max(maxFpCamY, camY)
    minFpCamY = Math.min(minFpCamY, camY)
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
  assert.ok(
    maxFpCamY >= 2.55 && maxFpCamY <= WALL_HEIGHT - 0.12,
    `First-person camera rises onto elevated platform (${maxFpCamY.toFixed(2)}m) without clipping ${WALL_HEIGHT}m ceiling`
  )

  // 4B. Third-Person CHARACTER_FOLLOW and FREE_LOOK on elevated platform
  engine.cameraRig.setMode(CAMERA_MODES.THIRD_PERSON)
  engine.cameraRig.setThirdPersonMode(THIRD_PERSON_CAMERA_MODES.CHARACTER_FOLLOW)
  engine.syncPlayerVisibility()
  engine.stepFrame(1 / 60)
  assert.equal(engine._playerGroup.visible, true, 'Full player body is visible in third-person on platform')
  assert.ok(
    engine.camera.position.y >= 1.9 && engine.camera.position.y <= 2.86,
    `Third-person CHARACTER_FOLLOW camera (${engine.camera.position.y.toFixed(2)}m) stays below ceiling (3.0m) and above deck`
  )

  engine.cameraRig.setThirdPersonMode(THIRD_PERSON_CAMERA_MODES.FREE_LOOK)
  engine.cameraRig.setLookDirection(spotAgent.wallYaw, -0.35)
  engine.stepFrame(1 / 60)
  assert.ok(
    engine.camera.position.y >= 1.5 && engine.camera.position.y <= 2.86,
    `Third-person FREE_LOOK camera (${engine.camera.position.y.toFixed(2)}m) stays within corridor bounds`
  )

  // Climb down in Third-Person and verify smooth camera return
  engine.cameraRig.setThirdPersonMode(THIRD_PERSON_CAMERA_MODES.CHARACTER_FOLLOW)
  engine.handleSecondaryAction()
  for (let i = 0; i < 120; i += 1) {
    engine.stepFrame(1 / 100)
    assert.ok(
      engine.camera.position.y <= 2.86 && engine.camera.position.y >= 0.4,
      `TP camera height (${engine.camera.position.y.toFixed(2)}m) remains bounded throughout descent`
    )
    if (controller.getState() === ELEVATED_PLATFORM_STATES.IDLE) break
  }

  engine.dispose()
}

// ============================================================================
// 5. ENEMY DETECTION, VERTICAL SEPARATION, SOUND/FLASHLIGHT LEAK & EDGE CASES
// ============================================================================
console.log('Test 5: Enemy Vertical Separation, Climbing Exposure, Sound/Flashlight & Edge Cases')
{
  const maze = createTestMazeWithPlatform()
  const engine = createTestEngine(maze)
  const controller = engine.getElevatedPlatformController()
  const spotAgent = engine.getHidingSpotManager().getHidingSpot('platform-test-1')

  const enemy = new EnemyAgent('platform-perception-enemy', {
    type: ENEMY_TYPES.STALKER,
    maze,
    spawnCell: { row: 1, col: 3 },
    patrolRoute: [
      { row: 1, col: 2 },
      { row: 1, col: 4 },
    ],
  })
  enemy.worldPos.x = spotAgent.interiorAnchor.x + 0.45
  enemy.worldPos.z = spotAgent.interiorAnchor.z + 0.55
  enemy.yaw = Math.atan2(
    -(spotAgent.interiorAnchor.x - enemy.worldPos.x),
    -(spotAgent.interiorAnchor.z - enemy.worldPos.z)
  )

  // 5A. Concealed on top of 1.88m platform while enemy stands directly below/beside at ground level
  engine.setPlayerWorldPosition(spotAgent.entryAnchor.x, 0, spotAgent.entryAnchor.z)
  engine.handlePrimaryAction()
  for (let i = 0; i < 130; i += 1) {
    engine.stepFrame(1 / 100)
    if (controller.isConcealed()) break
  }
  assert.equal(controller.isConcealed(), true)

  const perceptionContextConcealed = engine
    .getHidingSpotManager()
    .getEnemyPerceptionContext(false)
  assert.equal(perceptionContextConcealed.verticalElevation, 1.88)

  const enemyCheckWhileConcealedAbove = enemy._checkPerception({
    playerWorldPos: engine.getPlayerWorldPosition(),
    playerGridCell: engine.getPlayerGridCell(),
    playerMotion: { moved: false, isSprinting: false },
    hidingSpot: perceptionContextConcealed,
    maze,
  })
  assert.equal(
    enemyCheckWhileConcealedAbove.isElevatedAboveEnemy,
    true,
    'Enemy recognizes player is elevated 1.88m above ground level'
  )
  assert.equal(
    enemyCheckWhileConcealedAbove.isHidden,
    true,
    'Player concealed on 1.88m platform is hidden from ground-level enemy directly below'
  )
  assert.equal(
    enemyCheckWhileConcealedAbove.canSee,
    false,
    'Ground-level enemy does not see quiet concealed player on overhead platform'
  )

  // 5B. Flashlight leak from overhead platform compromises concealment
  const perceptionContextFlashlight = {
    ...perceptionContextConcealed,
    flashlightExposed: true,
  }
  const enemyCheckFlashlight = enemy._checkPerception({
    playerWorldPos: engine.getPlayerWorldPosition(),
    playerGridCell: engine.getPlayerGridCell(),
    playerMotion: { moved: false, isSprinting: false },
    hidingSpot: perceptionContextFlashlight,
    maze,
  })
  assert.equal(
    enemyCheckFlashlight.canSee,
    true,
    'Enemy spots flashlight beam shining down from elevated platform'
  )

  // 5C. Sound emission from platform is heard by nearby enemy
  const enemyCheckSound = enemy._checkPerception({
    playerWorldPos: engine.getPlayerWorldPosition(),
    playerGridCell: engine.getPlayerGridCell(),
    playerMotion: { moved: false, isSprinting: false },
    soundEvent: {
      position: { x: spotAgent.interiorAnchor.x, y: 0, z: spotAgent.interiorAnchor.z },
      cell: { row: spotAgent.row, col: spotAgent.col },
      range: 5.0,
    },
    hidingSpot: perceptionContextConcealed,
    maze,
  })
  assert.equal(enemyCheckSound.canHear, true, 'Enemy hears sound emitted at platform')

  // 5D. Player actively climbing in front of a watching enemy is detected and compromises hiding
  controller.reset()
  engine.getHidingSpotManager().resetStates()
  engine.setPlayerWorldPosition(spotAgent.entryAnchor.x, 0, spotAgent.entryAnchor.z)

  // Enemy watching down the corridor in PATROL state walking toward the platform
  const liveEnemy = engine.enemyManager.spawnEnemy({
    id: 'watching-patrol-enemy',
    type: ENEMY_TYPES.STALKER,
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
  // While player is in ENTERING_PULL_UP at ground/mid height, enemy can see the exposed player
  engine.stepFrame(0.25)
  const midClimbCheck = liveEnemy._checkPerception({
    playerWorldPos: engine.getPlayerWorldPosition(),
    playerGridCell: engine.getPlayerGridCell(),
    playerMotion: { moved: false, isSprinting: false },
    hidingSpot: engine.getHidingSpotManager().getEnemyPerceptionContext(false),
    maze,
  })
  assert.equal(
    midClimbCheck.canSee,
    true,
    'Enemy directly sees exposed player actively pulling up onto platform'
  )

  // Finish climb while enemy is watching -> spot becomes compromised (spottedEntering = true)
  for (let i = 0; i < 130; i += 1) {
    engine.stepFrame(1 / 100)
    if (controller.isConcealed()) break
  }
  const compromisedCtx = engine.getHidingSpotManager().getEnemyPerceptionContext(false)
  assert.equal(
    compromisedCtx.spottedEntering,
    true,
    'Climbing onto platform in full view of enemy marks spot as spottedEntering'
  )

  // 5E. Non-lethal damage while concealed triggers urgent forced climb-down
  engine.applyDamage(15, 'test_attack')
  assert.equal(
    controller.isExiting(),
    true,
    'Non-lethal damage while on platform triggers urgent forced climb-down'
  )
  assert.equal(controller.getExitUrgency(), ELEVATED_PLATFORM_EXIT_URGENCIES.FAST)
  for (let i = 0; i < 120; i += 1) {
    engine.stepFrame(1 / 100)
    if (controller.getState() === ELEVATED_PLATFORM_STATES.IDLE) break
  }
  assert.equal(controller.getState(), ELEVATED_PLATFORM_STATES.IDLE)

  // 5F. Timeout ejection triggers forced climb-down instead of instant snap
  engine.clearEnemies()
  engine.setPlayerWorldPosition(spotAgent.entryAnchor.x, 0, spotAgent.entryAnchor.z)
  engine.handlePrimaryAction()
  for (let i = 0; i < 130; i += 1) {
    engine.stepFrame(1 / 100)
    if (controller.isConcealed()) break
  }
  assert.equal(controller.isConcealed(), true)
  // Advance past maxDurationSec (24s)
  for (let i = 0; i < 55; i += 1) {
    engine.stepFrame(0.5)
    if (controller.isExiting()) break
  }
  assert.equal(
    controller.isExiting(),
    true,
    'Exceeding maxDurationSec on elevated platform triggers animated forced climb-down'
  )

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

  enemy.dispose()
  engine.dispose()
}

console.log('✓ All Elevated Platform Redesign & Physical Hand-Climbing tests passed!')
