import assert from 'node:assert/strict'
import * as THREE from 'three'
import {
  ALL_HIDING_SPOT_TYPES,
  HIDING_SPOT_CONFIG,
  HIDING_SPOT_TYPES,
  localToWorldSpotOffset,
} from '../mechanics/hidingConfig.js'
import { CELL_SIZE, gridToWorld } from '../world/worldCoords.js'
import { MazeSceneEngine } from './MazeSceneEngine.js'
import {
  PIPE_CRAWLSPACE_EXIT_URGENCIES,
  PIPE_CRAWLSPACE_STATES,
  PIPE_CRAWLSPACE_TP_CURTAIN_CUTAWAY_OPACITY,
} from './PipeCrawlspaceHidingController.js'
import {
  CAMERA_MODES,
  THIRD_PERSON_CAMERA_MODES,
} from './CameraRig.js'
import { ENEMY_STATES, ENEMY_TYPES, EnemyAgent } from './EnemyAgent.js'
import {
  buildHidingSpotMesh,
  disposeHidingSpotMesh,
  updateHidingSpotVisualState,
} from './buildHidingSpots.js'
import { buildPlayer, disposePlayer } from './buildPlayer.js'

console.log('--- Pipe Crawlspace Redesign, Crouching Animation & Concealment Acceptance Suite ---')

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

function createTestMazeWithCrawlspace({
  spotId = 'crawlspace-test-1',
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
    id: 'pipe-crawlspace-test-maze',
    seed: 71717,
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
  const cfg = HIDING_SPOT_CONFIG[HIDING_SPOT_TYPES.PIPE_CRAWLSPACE]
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
      type: HIDING_SPOT_TYPES.PIPE_CRAWLSPACE,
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
        y: p.interiorLocal.y || 0,
        z: interiorWorld.z,
      },
    },
    ...extraSpots,
  ]

  return maze
}

function worldToSpotLocal(worldPos, spot) {
  const dx = worldPos.x - spot.worldPos.x
  const dz = worldPos.z - spot.worldPos.z
  const cosY = Math.cos(spot.wallYaw)
  const sinY = Math.sin(spot.wallYaw)
  return {
    x: dx * cosY - dz * sinY,
    y: worldPos.y || 0,
    z: dx * sinY + dz * cosY,
  }
}

function measurePlayerLocalBoxInSpot(playerGroup, spot) {
  playerGroup.updateMatrixWorld(true)
  const worldBox = new THREE.Box3().setFromObject(playerGroup)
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

// ============================================================================
// 1. Structural Curtain & Crawlspace Bay Geometry Validation
// ============================================================================
{
  const mesh = buildHidingSpotMesh(
    { id: 'crawl-geom-check', type: HIDING_SPOT_TYPES.PIPE_CRAWLSPACE },
    { quality: 'high' }
  )
  mesh.updateMatrixWorld(true)

  assert.ok(mesh.getObjectByName('crawl-curtain-rail'), 'Curtain track rail present')
  assert.ok(mesh.getObjectByName('crawl-curtain-bracket-l'), 'Left mounting bracket present')
  assert.ok(mesh.getObjectByName('crawl-curtain-bracket-r'), 'Right mounting bracket present')
  assert.ok(mesh.getObjectByName('crawl-flap-pivot'), 'Curtain pivot preserved')
  assert.equal(mesh.userData.crawlCurtainStrips?.length, 6, '6 articulated overlapping curtain strips built')
  assert.equal(mesh.userData.curtainCutawayMaterials?.length, 2, 'Per-instance cutaway materials tracked')

  const curtainBox = new THREE.Box3().setFromObject(mesh.userData.doorPivot)
  assert.ok(
    curtainBox.min.x <= -0.66 && curtainBox.max.x >= 0.66,
    `Curtain covers full entrance width (x: ${curtainBox.min.x.toFixed(3)}..${curtainBox.max.x.toFixed(3)})`
  )
  assert.ok(
    curtainBox.min.y >= 0.015 && curtainBox.min.y <= 0.055,
    `Curtain reaches close to floor without clipping (minY=${curtainBox.min.y.toFixed(4)})`
  )
  assert.ok(
    curtainBox.max.y >= 1.32,
    `Curtain meets track header at top (maxY=${curtainBox.max.y.toFixed(4)})`
  )

  // Verify visual sweep animation parts strips cleanly while closed rests near 0
  updateHidingSpotVisualState(mesh, {
    openProgress: 0.95,
    curtainSweepRight: 0.95,
    curtainSweepLeft: 0.65,
    curtainForwardPush: 0.7,
    curtainPendulum: -0.05,
  })
  const centerRightStrip = mesh.userData.crawlCurtainStrips[3]
  const centerLeftStrip = mesh.userData.crawlCurtainStrips[2]
  assert.ok(centerRightStrip.rotation.z > 0.4, 'Right-center strip sweeps outward on interaction')
  assert.ok(centerLeftStrip.rotation.z < -0.2, 'Left-center strip parts outward on interaction')

  disposeHidingSpotMesh(mesh)
  console.log('✓ 1. Redesigned full-height articulated industrial curtain geometry & sweep kinematics verified')
}

// ============================================================================
// 2. Full Animated Entry Sequence, Under-Pipe Clearance & Interior Vertex Fit
// ============================================================================
{
  const maze = createTestMazeWithCrawlspace()
  const engine = createTestEngine(maze, { cameraMode: CAMERA_MODES.THIRD_PERSON })
  const spot = engine.hidingSpotManager.getHidingSpots()[0]
  const controller = engine.getPipeCrawlspaceController()
  assert.ok(controller, 'MazeSceneEngine exposes pipeCrawlspaceController')

  // Measure standing player height before entry
  const standingHeight = new THREE.Box3().setFromObject(engine._playerGroup).max.y
  assert.ok(standingHeight > 1.65, `Standing player is ~1.77m (measured ${standingHeight.toFixed(3)}m)`)

  // Position player outside curtain near entry anchor facing crawlspace
  engine.setPlayerWorldPosition(spot.entryAnchor.x, 0, spot.entryAnchor.z, { immediate: true })
  const enterRes = engine.handlePrimaryAction()
  assert.equal(enterRes.handled, true, 'Left-click initiates pipe crawlspace entry')
  assert.equal(enterRes.action, 'enter_start')
  assert.equal(controller.isEntering(), true)
  assert.equal(engine.hidingSpotManager.isPlayerHiding(), false, 'No instant teleport into concealed state')

  const seenStates = new Set([controller.getState()])
  let sawCurtainSweep = false
  let maxCurtainSweepRight = 0
  let maxCrawlDrive = 0
  let crouchStartedBeforeThreshold = false
  let minYDuringEntry = Infinity
  let maxCrownUnderPipes = 0
  let maxSingleStepDist = 0
  let crouchMinHandZ = Infinity
  const prevPos = { ...engine._playerWorldPos }
  const handRightObj = engine._playerGroup.getObjectByName('maze-player-hand-right')
  assert.ok(handRightObj, 'Right hand mesh present for hand-curtain sync measurement')
  const handWorldVec = new THREE.Vector3()
  const animPayloadRef = controller.getAnimatorPayload()
  const updateResultRef = controller.update(0)

  for (let i = 0; i < 120 && controller.isEntering(); i += 1) {
    engine.stepFrame(1 / 60, { render: false })
    assert.equal(controller.getAnimatorPayload(), animPayloadRef, 'Controller reuses _animPayload without per-frame allocation')
    assert.equal(controller.update(0), updateResultRef, 'Controller reuses update result object without allocation')
    const st = controller.getState()
    seenStates.add(st)

    const stepDx = engine._playerWorldPos.x - prevPos.x
    const stepDz = engine._playerWorldPos.z - prevPos.z
    maxSingleStepDist = Math.max(maxSingleStepDist, Math.hypot(stepDx, stepDz))
    prevPos.x = engine._playerWorldPos.x
    prevPos.z = engine._playerWorldPos.z

    const localPos = worldToSpotLocal(engine._playerWorldPos, spot)
    const { worldBox, minSpot, maxSpot } = measurePlayerLocalBoxInSpot(engine._playerGroup, spot)
    minYDuringEntry = Math.min(minYDuringEntry, worldBox.min.y)

    handRightObj.getWorldPosition(handWorldVec)
    const handLocal = worldToSpotLocal(handWorldVec, spot)
    if (st === PIPE_CRAWLSPACE_STATES.ENTERING_CROUCH) {
      crouchMinHandZ = Math.min(crouchMinHandZ, handLocal.z)
    }

    const curtainMetrics = controller.getCurtainMetrics()
    maxCurtainSweepRight = Math.max(maxCurtainSweepRight, curtainMetrics.sweepRight)
    if (st === PIPE_CRAWLSPACE_STATES.ENTERING_SWEEP_CURTAIN && curtainMetrics.sweepRight > 0.3) {
      sawCurtainSweep = true
    }

    const animState = engine._playerAnimator.getPipeCrawlspaceState()
    maxCrawlDrive = Math.max(maxCrawlDrive, animState.pipeCrawlspaceCrawlDrive)

    if (st === PIPE_CRAWLSPACE_STATES.ENTERING_CROUCH && localPos.z > 0.45 && worldBox.max.y < 1.15) {
      crouchStartedBeforeThreshold = true
    }

    // Whenever torso is inside or crossing under pipes/hood (local.z <= 0.42), crown must strictly clear 1.1014m flange!
    if (localPos.z <= 0.42) {
      maxCrownUnderPipes = Math.max(maxCrownUnderPipes, maxSpot.y)
      assert.ok(
        maxSpot.y < 1.09,
        `Crown (${maxSpot.y.toFixed(3)}m) clears lowest 1.1014m pipe flange during ${st} at z=${localPos.z.toFixed(3)}`
      )
      assert.ok(
        minSpot.x > -0.67 && maxSpot.x < 0.67,
        `Player width stays within frame stanchions during ${st} (${minSpot.x.toFixed(3)}..${maxSpot.x.toFixed(3)})`
      )
    }
  }

  assert.equal(controller.getState(), PIPE_CRAWLSPACE_STATES.CONCEALED, 'Completes entry into CONCEALED state')
  assert.equal(engine.hidingSpotManager.isPlayerHiding(), true, 'HidingSpotManager registers occupied only after crawl settles')
  assert.ok(seenStates.has(PIPE_CRAWLSPACE_STATES.ENTERING_CROUCH), 'Entered CROUCH phase')
  assert.ok(seenStates.has(PIPE_CRAWLSPACE_STATES.ENTERING_REACH), 'Entered REACH phase')
  assert.ok(seenStates.has(PIPE_CRAWLSPACE_STATES.ENTERING_SWEEP_CURTAIN), 'Entered SWEEP_CURTAIN phase')
  assert.ok(seenStates.has(PIPE_CRAWLSPACE_STATES.ENTERING_CRAWL), 'Entered CRAWL phase')
  assert.ok(seenStates.has(PIPE_CRAWLSPACE_STATES.ENTERING_SETTLE), 'Entered SETTLE phase')
  assert.ok(crouchStartedBeforeThreshold, 'Player crouches low BEFORE crossing pipes/curtain')
  assert.ok(crouchMinHandZ > 0.42, `Hand stays outside closed curtain (+0.375m) throughout crouch (minHandZ=${crouchMinHandZ.toFixed(3)})`)
  assert.ok(maxSingleStepDist < 0.12, `No instant teleport steps during entry (maxFrameStep=${maxSingleStepDist.toFixed(4)}m)`)
  assert.ok(sawCurtainSweep && maxCurtainSweepRight > 0.72, `Hand sweeps curtain open cleanly (maxSweep=${maxCurtainSweepRight.toFixed(3)})`)
  assert.ok(maxCrawlDrive > 0.6, `Under-pipe crawl animation drive active (${maxCrawlDrive.toFixed(3)})`)
  assert.ok(minYDuringEntry >= -0.02, `Player boots never sink into floor during entry (minY=${minYDuringEntry.toFixed(3)})`)

  // Step 45 more frames while concealed to confirm damped spring curtain closure & strict interior containment
  for (let i = 0; i < 45; i += 1) {
    engine.stepFrame(1 / 60, { render: false })
  }

  const concealedCurtain = controller.getCurtainMetrics()
  assert.ok(
    Math.abs(concealedCurtain.sweepRight) < 0.02 && Math.abs(concealedCurtain.sweepLeft) < 0.02,
    'Curtain returns to original vertical closed position behind player'
  )

  const { worldBox: concealedBox, minSpot, maxSpot } = measurePlayerLocalBoxInSpot(engine._playerGroup, spot)
  assert.ok(
    concealedBox.max.y < 1.07,
    `Concealed crouched crown (${concealedBox.max.y.toFixed(3)}m) strictly clears 1.1014m flange`
  )
  assert.ok(
    concealedBox.min.y >= -0.01,
    `Concealed boots sit cleanly on mat/floor (minY=${concealedBox.min.y.toFixed(3)})`
  )
  assert.ok(
    minSpot.z > -0.45 && maxSpot.z < 0.365,
    `Concealed player bounds stay strictly behind closed curtain (z=+0.375) and clear of back wall (z=-0.46): [${minSpot.z.toFixed(3)}, ${maxSpot.z.toFixed(3)}]`
  )
  assert.ok(
    minSpot.x > -0.65 && maxSpot.x < 0.65,
    `Concealed shoulders/knees clear left/right stanchions: [${minSpot.x.toFixed(3)}, ${maxSpot.x.toFixed(3)}]`
  )

  // Verify movement blocked while concealed & Left-click doesn't exit
  const moveAttempt = engine.stepMovement({ forwardAxis: 1, strafeAxis: 0 }, 1 / 60)
  assert.equal(moveAttempt.moved, false, 'Normal movement blocked while inside crawlspace')
  const leftInside = engine.handlePrimaryAction()
  assert.equal(leftInside.handled, false)
  assert.equal(leftInside.reason, 'hiding_requires_secondary')

  console.log(
    `✓ 2. Entry sequence & 3D containment verified (standing=${standingHeight.toFixed(2)}m -> concealed crown=${concealedBox.max.y.toFixed(2)}m, Z=[${minSpot.z.toFixed(2)}, ${maxSpot.z.toFixed(2)}])`
  )
  engine.dispose()
}

// ============================================================================
// 3. Concealment / Enemy Leg-Visibility & Compromise Rules
// ============================================================================
{
  const maze = createTestMazeWithCrawlspace()
  const engine = createTestEngine(maze)
  const spot = engine.hidingSpotManager.getHidingSpots()[0]
  const controller = engine.getPipeCrawlspaceController()

  engine.setPlayerWorldPosition(spot.entryAnchor.x, 0, spot.entryAnchor.z, { immediate: true })
  engine.handlePrimaryAction()
  for (let i = 0; i < 110; i += 1) engine.stepFrame(1 / 60, { render: false })
  assert.equal(controller.getState(), PIPE_CRAWLSPACE_STATES.CONCEALED)

  const hidingPerception = engine.hidingSpotManager.getEnemyPerceptionContext(false)
  assert.equal(hidingPerception.active, true)
  assert.equal(hidingPerception.spotType, HIDING_SPOT_TYPES.PIPE_CRAWLSPACE)

  // Front enemy standing in corridor looking straight toward crawlspace entrance
  const frontEnemy = new EnemyAgent('crawl-front-enemy', {
    type: ENEMY_TYPES.PATROL,
    maze,
    position: { x: spot.entryAnchor.x, y: 0, z: spot.entryAnchor.z + 1.8 },
    yaw: 0, // facing north (-Z) toward curtain
  })
  const frontSee = frontEnemy._checkPerception({
    playerWorldPos: engine._playerWorldPos,
    hidingSpot: hidingPerception,
    flashlightActive: false,
  })
  assert.equal(frontSee.canSee, false, 'Enemy directly in front CANNOT see player legs/body through closed full-drop curtain')

  // Diagonal enemy checking lower body angle
  const diagPos = { x: spot.entryAnchor.x + 1.4, y: 0, z: spot.entryAnchor.z + 1.4 }
  const diagEnemy = new EnemyAgent('crawl-diag-enemy', {
    type: ENEMY_TYPES.PATROL,
    maze,
    position: diagPos,
    yaw: Math.atan2(
      diagPos.x - engine._playerWorldPos.x,
      diagPos.z - engine._playerWorldPos.z
    ),
  })
  const diagSee = diagEnemy._checkPerception({
    playerWorldPos: engine._playerWorldPos,
    hidingSpot: hidingPerception,
    flashlightActive: false,
  })
  assert.equal(diagSee.canSee, false, 'Diagonal enemy CANNOT see player lower body behind wide closed curtain')

  // Active flashlight still compromises safety
  const litPerception = engine.hidingSpotManager.getEnemyPerceptionContext(true)
  const litSee = frontEnemy._checkPerception({
    playerWorldPos: engine._playerWorldPos,
    hidingSpot: litPerception,
    flashlightActive: true,
  })
  assert.equal(litSee.canSee, true, 'Flashlight beam left ON inside crawlspace betrays player position')

  // Verify excessive dwell timeout ejects smoothly via PipeCrawlspaceHidingController
  spot.timeHiddenSec = spot.config.maxDurationSec + 0.05
  engine.stepFrame(1 / 60, { render: false })
  assert.equal(controller.isExiting(), true, 'Dwell timeout triggers animated fast exit instead of instant pop')
  assert.equal(controller.exitUrgency, PIPE_CRAWLSPACE_EXIT_URGENCIES.FAST)
  for (let i = 0; i < 80; i += 1) engine.stepFrame(1 / 60, { render: false })
  assert.equal(controller.isActive(), false, 'Timeout forced exit completes cleanly back to IDLE')

  frontEnemy.dispose()
  diagEnemy.dispose()
  engine.dispose()
  console.log('✓ 3. Full-drop curtain blocks front/diagonal enemy sightlines while preserving flashlight & timeout compromise')
}

// ============================================================================
// 4. Cautious Exit, Fast Exit & Mid-Exit Dynamic Escalation
// ============================================================================
{
  // 4A. Cautious Exit (no threats)
  const maze = createTestMazeWithCrawlspace()
  const engine = createTestEngine(maze)
  const spot = engine.hidingSpotManager.getHidingSpots()[0]
  const controller = engine.getPipeCrawlspaceController()

  engine.setPlayerWorldPosition(spot.entryAnchor.x, 0, spot.entryAnchor.z, { immediate: true })
  engine.handlePrimaryAction()
  for (let i = 0; i < 110; i += 1) engine.stepFrame(1 / 60, { render: false })

  const assessmentClear = controller.evaluateExitUrgency(spot)
  assert.equal(assessmentClear.urgency, PIPE_CRAWLSPACE_EXIT_URGENCIES.CAUTIOUS)

  const cautiousExitRes = engine.handleSecondaryAction()
  assert.equal(cautiousExitRes.handled, true)
  assert.equal(cautiousExitRes.exitUrgency, PIPE_CRAWLSPACE_EXIT_URGENCIES.CAUTIOUS)

  let cautiousFrames = 0
  let sawExitCurtainSweep = false
  let stayedLowUnderHoodDuringExit = true
  while (controller.isActive() && cautiousFrames < 150) {
    engine.stepFrame(1 / 60, { render: false })
    cautiousFrames += 1
    if (controller.getCurtainMetrics().sweepRight > 0.4) {
      sawExitCurtainSweep = true
    }
    const localPos = worldToSpotLocal(engine._playerWorldPos, spot)
    if (localPos.z <= 0.42) {
      const { maxSpot } = measurePlayerLocalBoxInSpot(engine._playerGroup, spot)
      if (maxSpot.y >= 1.1) {
        stayedLowUnderHoodDuringExit = false
      }
    }
  }
  assert.equal(controller.getState(), PIPE_CRAWLSPACE_STATES.IDLE)
  assert.ok(sawExitCurtainSweep, 'Player hand sweeps curtain aside during exit')
  assert.ok(stayedLowUnderHoodDuringExit, 'Player remains crouched below 1.10m pipes until clear of hood')

  const stoodUpHeight = new THREE.Box3().setFromObject(engine._playerGroup).max.y
  assert.ok(stoodUpHeight > 1.65, `Player smoothly stands upright back in corridor (height=${stoodUpHeight.toFixed(3)}m)`)

  // 4B. Urgent / Fast Exit with nearby chasing enemy
  engine.handlePrimaryAction()
  for (let i = 0; i < 110; i += 1) engine.stepFrame(1 / 60, { render: false })

  const threatPos = gridToWorld(2, 3, maze)
  const threatEnemy = engine.enemyManager.spawnEnemy({
    id: 'crawl-threat-enemy',
    type: ENEMY_TYPES.PATROL,
    spawnCell: { row: 2, col: 3 },
    position: threatPos,
  })
  assert.ok(threatEnemy)
  threatEnemy.state = ENEMY_STATES.CHASE

  const fastAssessment = controller.evaluateExitUrgency(spot)
  assert.equal(fastAssessment.urgency, PIPE_CRAWLSPACE_EXIT_URGENCIES.FAST)

  const fastExitRes = engine.handleSecondaryAction()
  assert.equal(fastExitRes.exitUrgency, PIPE_CRAWLSPACE_EXIT_URGENCIES.FAST)
  let fastFrames = 0
  while (controller.isActive() && fastFrames < 150) {
    engine.stepFrame(1 / 60, { render: false })
    fastFrames += 1
  }
  assert.equal(controller.getState(), PIPE_CRAWLSPACE_STATES.IDLE)
  assert.ok(
    fastFrames < cautiousFrames,
    `Fast exit (${fastFrames} frames) is noticeably quicker than cautious exit (${cautiousFrames} frames)`
  )

  // 4C. Mid-Exit Escalation when enemy closes in mid cautious exit
  engine.enemyManager.clear()
  engine.setPlayerWorldPosition(spot.entryAnchor.x, 0, spot.entryAnchor.z, { immediate: true })
  engine.handlePrimaryAction()
  for (let i = 0; i < 110; i += 1) engine.stepFrame(1 / 60, { render: false })

  const escExit = engine.handleSecondaryAction()
  assert.equal(escExit.exitUrgency, PIPE_CRAWLSPACE_EXIT_URGENCIES.CAUTIOUS)
  engine.stepFrame(1 / 60, { render: false })
  const escEnemy = engine.enemyManager.spawnEnemy({
    id: 'crawl-escalate-enemy',
    type: ENEMY_TYPES.PATROL,
    spawnCell: { row: 2, col: 3 },
    position: gridToWorld(2, 3, maze),
  })
  escEnemy.state = ENEMY_STATES.ALERT
  engine.stepFrame(1 / 60, { render: false })
  assert.equal(
    controller.exitUrgency,
    PIPE_CRAWLSPACE_EXIT_URGENCIES.FAST,
    'Mid-exit urgency escalates to FAST when threat approaches'
  )

  for (let i = 0; i < 100; i += 1) engine.stepFrame(1 / 60, { render: false })
  engine.dispose()
  console.log(`✓ 4. Cautious (${cautiousFrames}f) vs Fast (${fastFrames}f) exit & mid-exit escalation verified`)
}

// ============================================================================
// 5. Camera Integration (FP, TP Follow, TP Free Look) & Cutaway Opacity
// ============================================================================
{
  const maze = createTestMazeWithCrawlspace()
  const engine = createTestEngine(maze, { cameraMode: CAMERA_MODES.FIRST_PERSON })
  const spot = engine.hidingSpotManager.getHidingSpots()[0]
  const controller = engine.getPipeCrawlspaceController()

  engine.setPlayerWorldPosition(spot.entryAnchor.x, 0, spot.entryAnchor.z, { immediate: true })
  engine.handlePrimaryAction()

  // Mid-transition in FP: arms must be visible!
  for (let i = 0; i < 24; i += 1) engine.stepFrame(1 / 60, { render: false })
  assert.equal(engine._playerGroup.visible, true, 'FP arms remain visible during curtain sweep / crawl entry')
  assert.equal(spot.getCurtainCutawayOpacity(), 1, 'Curtain stays 100% opaque during FP entry')

  for (let i = 0; i < 90; i += 1) engine.stepFrame(1 / 60, { render: false })
  assert.equal(controller.getState(), PIPE_CRAWLSPACE_STATES.CONCEALED)
  assert.equal(engine._playerGroup.visible, false, 'Player torso mesh hidden when concealed in FP')
  assert.equal(spot.getCurtainCutawayOpacity(), 1, 'Curtain stays 100% opaque inside crawlspace in FP')
  assert.ok(
    engine.cameraRig.camera.position.y < 1.0,
    `FP camera lowers cleanly beneath 1.1014m pipes (camY=${engine.cameraRig.camera.position.y.toFixed(3)})`
  )

  // Toggle to Third Person Follow while concealed -> cutaway activates immediately!
  engine.setCameraMode(CAMERA_MODES.THIRD_PERSON)
  engine.setThirdPersonCameraMode(THIRD_PERSON_CAMERA_MODES.FOLLOW)
  engine.stepFrame(1 / 60, { render: false })
  assert.equal(engine._playerGroup.visible, true, 'Player model visible in TP concealed view')
  assert.ok(
    Math.abs(spot.getCurtainCutawayOpacity() - PIPE_CRAWLSPACE_TP_CURTAIN_CUTAWAY_OPACITY) < 0.05,
    `Curtain fades to TP cutaway opacity (${spot.getCurtainCutawayOpacity().toFixed(2)})`
  )
  assert.ok(
    engine.cameraRig.camera.position.y < 1.25,
    `TP follow camera lowers to clear corridor frame & read crouched interior (${engine.cameraRig.camera.position.y.toFixed(3)})`
  )

  // Switch to TP Free Look and verify 3D obstacle clearance across full yaw/pitch orbit bounds
  engine.setThirdPersonCameraMode(THIRD_PERSON_CAMERA_MODES.FREE_LOOK)
  for (let i = 0; i < 40; i += 1) engine.stepFrame(1 / 60, { render: false })
  assert.equal(engine._playerGroup.visible, true)

  for (const [label, yawOff, pitchVal] of [
    ['center', 0, -0.14],
    ['left_extreme', -2.0, -0.14],
    ['right_extreme', 2.0, -0.14],
    ['pitch_down', 0, 1.0],
    ['pitch_up', 0, -1.0],
  ]) {
    engine.cameraRig._orbitYaw = spot.wallYaw + yawOff
    engine.cameraRig._orbitPitch = pitchVal
    for (let i = 0; i < 40; i += 1) engine.stepFrame(1 / 60, { render: false })
    const camLocal = worldToSpotLocal(engine.cameraRig.camera.position, spot)
    assert.ok(
      camLocal.y >= 0.4,
      `TP Free Look (${label}) keeps camera clear of floor (y=${camLocal.y.toFixed(3)})`
    )
    assert.ok(
      camLocal.z >= 0.4,
      `TP Free Look (${label}) stays out in corridor clear of curtain/pipes/backing wall (z=${camLocal.z.toFixed(3)})`
    )
  }

  // Exit -> cutaway restores to full 1.0 opacity & curtain stays closed with zero post-exit re-pulse
  engine.handleSecondaryAction()
  for (let i = 0; i < 100; i += 1) engine.stepFrame(1 / 60, { render: false })
  assert.equal(controller.isActive(), false)
  assert.equal(spot.getCurtainCutawayOpacity(), 1, 'Curtain opacity restores cleanly to 1.0 on exit')
  for (let i = 0; i < 30; i += 1) engine.stepFrame(1 / 60, { render: false })
  assert.equal(spot._doorPulseTimer, 0, 'HidingSpotAgent door pulse timer remains cleared after fast pipe crawlspace exit')
  assert.equal(spot._openProgress, 0, 'Curtain stays completely closed after exit without lingering re-opening pulse')
  engine.dispose()

  // Verify placement & entry/exit across south, east, west orientations
  for (const wallSide of ['south', 'east', 'west']) {
    const row = wallSide === 'south' ? 3 : 2
    const col = wallSide === 'east' ? 5 : wallSide === 'west' ? 1 : 3
    const wallRow = wallSide === 'south' ? 4 : row
    const wallCol = wallSide === 'east' ? 6 : wallSide === 'west' ? 0 : col
    const orientMaze = createTestMazeWithCrawlspace({
      spotId: `crawl-${wallSide}`,
      row,
      col,
      wallRow,
      wallCol,
      wallSide,
    })
    const orientEngine = createTestEngine(orientMaze)
    const orientSpot = orientEngine.hidingSpotManager.getHidingSpots()[0]
    orientEngine.setPlayerWorldPosition(orientSpot.entryAnchor.x, 0, orientSpot.entryAnchor.z, { immediate: true })
    orientEngine.handlePrimaryAction()
    for (let i = 0; i < 120; i += 1) orientEngine.stepFrame(1 / 60, { render: false })
    assert.equal(orientEngine.getPipeCrawlspaceController().getState(), PIPE_CRAWLSPACE_STATES.CONCEALED, `${wallSide} orientation settles cleanly`)
    const { minSpot, maxSpot } = measurePlayerLocalBoxInSpot(orientEngine._playerGroup, orientSpot)
    assert.ok(maxSpot.y < 1.07 && maxSpot.z < 0.365 && minSpot.z > -0.45, `${wallSide} fits under pipes & behind curtain`)
    orientEngine.handleSecondaryAction()
    for (let i = 0; i < 110; i += 1) orientEngine.stepFrame(1 / 60, { render: false })
    assert.equal(orientEngine.getPipeCrawlspaceController().isActive(), false, `${wallSide} exits cleanly`)
    orientEngine.dispose()
  }

  console.log('✓ 5. FP / TP Follow / TP Free Look cameras, cutaway opacity & 4 wall orientations verified')
}

// ============================================================================
// 6. Interruption Recovery (Damage, Lethal, Transition, Clear, Dispose) & Non-Regression
// ============================================================================
{
  const maze = createTestMazeWithCrawlspace()
  const engine = createTestEngine(maze)
  const spot = engine.hidingSpotManager.getHidingSpots()[0]
  const controller = engine.getPipeCrawlspaceController()

  // Non-lethal damage mid-entry -> cancels safely back to entry
  engine.setPlayerWorldPosition(spot.entryAnchor.x, 0, spot.entryAnchor.z, { immediate: true })
  engine.handlePrimaryAction()
  for (let i = 0; i < 15; i += 1) engine.stepFrame(1 / 60, { render: false })
  engine.applyDamage(15, { enemyId: 'test' })
  assert.equal(controller.isActive(), false, 'Damage mid-entry cancels safely to IDLE')
  assert.equal(engine.hidingSpotManager.isPlayerHiding(), false)

  // Non-lethal damage while concealed -> forced fast exit
  engine.damageImmunityTimer = 0
  engine.handlePrimaryAction()
  for (let i = 0; i < 110; i += 1) engine.stepFrame(1 / 60, { render: false })
  assert.equal(controller.getState(), PIPE_CRAWLSPACE_STATES.CONCEALED)
  engine.applyDamage(15, { enemyId: 'test' })
  assert.equal(controller.isExiting(), true, 'Damage while concealed triggers forced fast exit')
  assert.equal(controller.exitUrgency, PIPE_CRAWLSPACE_EXIT_URGENCIES.FAST)
  for (let i = 0; i < 90; i += 1) engine.stepFrame(1 / 60, { render: false })
  assert.equal(controller.isActive(), false)

  // Level transition interruption
  engine.setPlayerWorldPosition(spot.entryAnchor.x, 0, spot.entryAnchor.z, { immediate: true })
  engine.handlePrimaryAction()
  for (let i = 0; i < 110; i += 1) engine.stepFrame(1 / 60, { render: false })
  engine.setLevelTransitionState({ active: true, phase: 'closing_doors' })
  assert.equal(controller.isActive(), false, 'Level transition cleanly cancels crawlspace hiding')
  engine.setLevelTransitionState({ active: false, phase: 'idle' })

  // Non-regression: elevated_platform & metal_cupboard remain functional on same engine
  engine.hidingSpotManager.clear()
  for (const otherType of [
    HIDING_SPOT_TYPES.ELEVATED_PLATFORM,
    HIDING_SPOT_TYPES.METAL_CUPBOARD,
    HIDING_SPOT_TYPES.STORAGE_SHELVES,
  ]) {
    assert.ok(ALL_HIDING_SPOT_TYPES.includes(otherType))
    engine.hidingSpotManager.clear()
    engine.hidingSpotManager.addHidingSpot({
      id: `regress-${otherType}`,
      type: otherType,
      row: 1,
      col: 3,
      wallSide: 'north',
    })
    engine.syncHidingSpotColliders?.()
    const s = engine.hidingSpotManager.getHidingSpots()[0]
    engine.setPlayerWorldPosition(s.entryAnchor.x, 0, s.entryAnchor.z, { immediate: true })
    const r = engine.handlePrimaryAction()
    assert.equal(r.handled, true, `Other spot ${otherType} still enters`)
    for (let i = 0; i < 100; i += 1) engine.stepFrame(1 / 60, { render: false })
    assert.equal(engine.hidingSpotManager.isPlayerHiding(), true, `${otherType} conceals properly`)
    const ex = engine.handleSecondaryAction()
    assert.equal(ex.handled, true, `${otherType} still exits`)
    for (let i = 0; i < 100; i += 1) engine.stepFrame(1 / 60, { render: false })
    assert.equal(engine.hidingSpotManager.isPlayerHiding(), false, `${otherType} finishes exit`)
  }

  // Disposal leak/error check
  const playerClone = buildPlayer()
  disposePlayer(playerClone)
  engine.dispose()
  assert.equal(controller.isDisposed, true)
  console.log('✓ 6. Damage/transition recovery, other spot non-regression & clean disposal verified')
}

// ============================================================================
// 7. Exhaustive All-Phase Interruption Matrix, Frame-Rate Spring Stability & Sound/Spotting
// ============================================================================
{
  const allEntryPhases = [
    PIPE_CRAWLSPACE_STATES.ENTERING_APPROACH,
    PIPE_CRAWLSPACE_STATES.ENTERING_CROUCH,
    PIPE_CRAWLSPACE_STATES.ENTERING_REACH,
    PIPE_CRAWLSPACE_STATES.ENTERING_SWEEP_CURTAIN,
    PIPE_CRAWLSPACE_STATES.ENTERING_CRAWL,
    PIPE_CRAWLSPACE_STATES.ENTERING_SETTLE,
  ]
  const allExitPhases = [
    PIPE_CRAWLSPACE_STATES.EXITING_PREPARE,
    PIPE_CRAWLSPACE_STATES.EXITING_SWEEP_CURTAIN,
    PIPE_CRAWLSPACE_STATES.EXITING_CRAWL_OUT,
    PIPE_CRAWLSPACE_STATES.EXITING_RELEASE_CURTAIN,
    PIPE_CRAWLSPACE_STATES.EXITING_STAND,
  ]

  const maze = createTestMazeWithCrawlspace()
  const engine = createTestEngine(maze, { cameraMode: CAMERA_MODES.THIRD_PERSON })
  const spot = engine.hidingSpotManager.getHidingSpots()[0]
  const controller = engine.getPipeCrawlspaceController()

  // 7A. Interrupt every entry phase with non-lethal damage -> clean cancel & immediate re-entry works
  for (const targetPhase of allEntryPhases) {
    engine.health = 100
    engine.damageImmunityTimer = 0
    engine.setPlayerWorldPosition(spot.entryAnchor.x, 0, spot.entryAnchor.z, { immediate: true })
    assert.equal(engine.handlePrimaryAction().handled, true, `Starts entry before interrupting ${targetPhase}`)
    for (let i = 0; i < 150 && controller.getState() !== targetPhase; i += 1) {
      engine.stepFrame(1 / 60, { render: false })
    }
    assert.equal(controller.getState(), targetPhase, `Reached ${targetPhase} for interruption test`)
    engine.applyDamage(10, { enemyId: 'interrupt-test' })
    assert.equal(controller.isActive(), false, `Non-lethal damage cleanly cancels ${targetPhase}`)
    assert.equal(spot._colliderSuppressed, false, `Colliders restored after cancelling ${targetPhase}`)
    assert.equal(spot.getCurtainCutawayOpacity(), 1, `Curtain cutaway restored after ${targetPhase}`)
    assert.equal(engine.cameraRig.getHidingState()?.active ?? false, false, `Camera hiding cleared after ${targetPhase}`)
    assert.equal(engine.stepMovement({ forwardAxis: 1, strafeAxis: 0 }, 1 / 60).moved, true, `Movement unlocked after ${targetPhase}`)
  }

  // 7B. Interrupt every exit phase (damage cancels mid-exit cleanly, lethal/resetCombat/setMaze)
  for (const targetPhase of allExitPhases) {
    engine.health = 100
    engine.damageImmunityTimer = 0
    engine.setPlayerWorldPosition(spot.entryAnchor.x, 0, spot.entryAnchor.z, { immediate: true })
    engine.handlePrimaryAction()
    for (let i = 0; i < 120; i += 1) engine.stepFrame(1 / 60, { render: false })
    assert.equal(controller.getState(), PIPE_CRAWLSPACE_STATES.CONCEALED)
    engine.handleSecondaryAction()
    for (let i = 0; i < 150 && controller.getState() !== targetPhase; i += 1) {
      engine.stepFrame(1 / 60, { render: false })
    }
    assert.equal(controller.getState(), targetPhase, `Reached ${targetPhase} for exit interruption test`)
    engine.applyDamage(10, { enemyId: 'exit-interrupt' })
    assert.equal(
      controller.exitUrgency,
      PIPE_CRAWLSPACE_EXIT_URGENCIES.FAST,
      `Damage during ${targetPhase} escalates exit urgency to FAST`
    )
    for (let i = 0; i < 65 && controller.isActive(); i += 1) {
      engine.stepFrame(1 / 60, { render: false })
    }
    assert.equal(controller.isActive(), false, `Escalated exit from ${targetPhase} completes cleanly without lock`)
    assert.equal(spot._colliderSuppressed, false)
    assert.equal(spot.getCurtainCutawayOpacity(), 1)
    assert.equal(engine.cameraRig.getHidingState()?.active ?? false, false)
    assert.equal(engine.stepMovement({ forwardAxis: 1, strafeAxis: 0 }, 1 / 60).moved, true)
  }

  // Test setMaze & clearMaze replacement mid-exit
  engine.damageImmunityTimer = 0
  engine.setPlayerWorldPosition(spot.entryAnchor.x, 0, spot.entryAnchor.z, { immediate: true })
  engine.handlePrimaryAction()
  for (let i = 0; i < 120; i += 1) engine.stepFrame(1 / 60, { render: false })
  engine.handleSecondaryAction()
  for (let i = 0; i < 6; i += 1) engine.stepFrame(1 / 60, { render: false })
  assert.equal(controller.isExiting(), true)
  engine.setMaze(createTestMazeWithCrawlspace({ spotId: 'crawlspace-replaced' }))
  assert.equal(controller.isActive(), false, 'setMaze mid-exit resets controller to IDLE')
  assert.equal(engine.hidingSpotManager.getHidingSpots()[0].id, 'crawlspace-replaced')

  // 7C. Lethal damage & resetCombat while concealed + frame-rate curtain spring stability (30/60/120fps)
  const freshSpot = engine.hidingSpotManager.getHidingSpots()[0]
  engine.damageImmunityTimer = 0
  engine.health = 100
  engine.setPlayerWorldPosition(freshSpot.entryAnchor.x, 0, freshSpot.entryAnchor.z, { immediate: true })
  engine.handlePrimaryAction()
  for (let i = 0; i < 120; i += 1) engine.stepFrame(1 / 60, { render: false })
  engine.applyDamage(200, { enemyId: 'lethal-test' })
  assert.equal(controller.isActive(), false, 'Lethal damage immediately clears pipe crawlspace controller')
  assert.equal(freshSpot.getCurtainCutawayOpacity(), 1)

  engine.resetCombat()
  engine.setPlayerWorldPosition(freshSpot.entryAnchor.x, 0, freshSpot.entryAnchor.z, { immediate: true })
  // Test choppy / high-step frame rates (30fps & 120fps & mixed)
  engine.handlePrimaryAction()
  const dtSchedule = [1 / 30, 1 / 120, 1 / 30, 1 / 60, 1 / 120]
  for (let i = 0; i < 90; i += 1) {
    engine.stepFrame(dtSchedule[i % dtSchedule.length], { render: false })
    const m = controller.getCurtainMetrics()
    assert.ok(
      Number.isFinite(m.sweepRight) && Number.isFinite(m.pendulum) && Math.abs(m.sweepRight) < 1.5,
      'Curtain spring remains finite and bounded across variable frame rates'
    )
  }
  assert.equal(controller.getState(), PIPE_CRAWLSPACE_STATES.CONCEALED)
  assert.ok(
    Math.abs(controller.getCurtainMetrics().sweepRight) < 0.03,
    'Curtain settles smoothly to 0 even under variable 30/60/120fps stepping'
  )

  // 7D. Sound emissions + active chase before entry marks spot compromised
  const emittedSounds = []
  const origEmitSound = engine.emitSound.bind(engine)
  engine.emitSound = (pos, range, intensity) => {
    emittedSounds.push({ pos: { ...pos }, range, intensity })
    return origEmitSound(pos, range, intensity)
  }
  engine.handleSecondaryAction()
  for (let i = 0; i < 120; i += 1) engine.stepFrame(1 / 60, { render: false })
  assert.ok(emittedSounds.length >= 1, 'Cautious exit emits discrete scaled sound event')

  const chaser = engine.enemyManager.spawnEnemy({
    id: 'crawl-chaser',
    type: ENEMY_TYPES.PATROL,
    spawnCell: { row: 2, col: 3 },
    position: gridToWorld(2, 3, engine._currentMaze),
  })
  chaser.state = ENEMY_STATES.CHASE
  chaser.lastKnownPlayerPos = { ...engine._playerWorldPos }
  engine.setPlayerWorldPosition(freshSpot.entryAnchor.x, 0, freshSpot.entryAnchor.z, { immediate: true })
  engine.handlePrimaryAction()
  for (let i = 0; i < 120; i += 1) engine.stepFrame(1 / 60, { render: false })
  assert.equal(controller.getState(), PIPE_CRAWLSPACE_STATES.CONCEALED)
  assert.equal(freshSpot.compromised, true, 'Spotted/chased before crawlspace entry marks spot compromised for active AI pursuit')
  assert.ok(emittedSounds.length >= 2, 'Entry completion emits sound event')

  // Verify TP Follow smooth vertical interpolation (no sudden height drop jump on first frame)
  engine.handleSecondaryAction()
  let prevCamY = engine.cameraRig.camera.position.y
  let maxCamYFrameDelta = 0
  for (let i = 0; i < 100 && controller.isActive(); i += 1) {
    engine.stepFrame(1 / 60, { render: false })
    const curY = engine.cameraRig.camera.position.y
    maxCamYFrameDelta = Math.max(maxCamYFrameDelta, Math.abs(curY - prevCamY))
    prevCamY = curY
  }
  assert.ok(maxCamYFrameDelta < 0.25, `TP Follow camera vertical elevation changes smoothly across exit (maxDeltaY=${maxCamYFrameDelta.toFixed(3)})`)

  engine.dispose()
  console.log('✓ 7. All-phase interruption matrix, variable-dt spring stability, sound/compromise & smooth camera Y verified')
}

console.log('ALL PIPE CRAWLSPACE HIDING TESTS PASSED')
