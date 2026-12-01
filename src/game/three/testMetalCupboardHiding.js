// Metal cupboard hiding spot animation, camera, and enemy denial verification suite
import assert from 'node:assert/strict'
import * as THREE from 'three'
import { ALL_HIDING_SPOT_TYPES, HIDING_SPOT_CONFIG, HIDING_SPOT_TYPES } from '../mechanics/hidingConfig.js'
import { CELL_SIZE, gridToWorld } from '../world/worldCoords.js'
import { buildPlayer, disposePlayer } from './buildPlayer.js'
import {
  buildHidingSpotMesh,
  disposeHidingSpotMesh,
  syncHidingSpotQuality,
} from './buildHidingSpots.js'
import { CAMERA_MODES, THIRD_PERSON_CAMERA_MODES } from './CameraRig.js'
import { ENEMY_STATES, ENEMY_TYPES } from './EnemyAgent.js'
import { MazeSceneEngine } from './MazeSceneEngine.js'
import {
  METAL_CUPBOARD_ANIM_MODES,
  METAL_CUPBOARD_CONCEALED_BODY_YAW_OFFSET,
  METAL_CUPBOARD_EXIT_URGENCIES,
  METAL_CUPBOARD_STATES,
  METAL_CUPBOARD_TP_DOOR_CUTAWAY_OPACITY,
} from './MetalCupboardHidingController.js'
import { PlayerAnimator } from './PlayerAnimator.js'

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

function createCorridorMaze() {
  // 5x7 grid with open corridor at rows 1..3, cols 1..5 and north backing wall at row 0
  const grid = [
    [1, 1, 1, 1, 1, 1, 1],
    [1, 0, 0, 0, 0, 0, 1],
    [1, 0, 0, 0, 0, 0, 1],
    [1, 0, 0, 0, 0, 0, 1],
    [1, 1, 1, 1, 1, 1, 1],
  ]
  const maze = {
    rows: grid.length,
    cols: grid[0].length,
    width: grid[0].length,
    height: grid.length,
    grid,
    level: 1,
    start: { row: 2, col: 3 },
    exit: { row: 3, col: 5 },
    collectibles: [],
    enemies: [],
    hazards: [],
    hidingSpots: [],
  }
  const cellWorld = gridToWorld(1, 3, maze)
  const cfg = HIDING_SPOT_CONFIG[HIDING_SPOT_TYPES.METAL_CUPBOARD]
  const distFromWallToCenter = cfg.placement.wallGap + cfg.placement.halfDepthBack
  const centerDistFromCellMid = CELL_SIZE * 0.5 - distFromWallToCenter
  const cx = cellWorld.x
  const cz = cellWorld.z - centerDistFromCellMid

  maze.hidingSpots.push({
    id: 'test-metal-cupboard-1',
    type: HIDING_SPOT_TYPES.METAL_CUPBOARD,
    row: 1,
    col: 3,
    wallSide: 'north',
    wallRow: 0,
    wallCol: 3,
    wallYaw: 0,
    x: cx,
    y: 0,
    z: cz,
    entryAnchor: { x: cx, y: 0, z: cz + cfg.placement.entryLocal.z },
    interiorAnchor: {
      x: cx + cfg.placement.interiorLocal.x,
      y: cfg.placement.interiorLocal.y,
      z: cz + cfg.placement.interiorLocal.z,
    },
  })

  // Also add a non-cupboard hiding spot (wall_alcove) at col 1 to test scope isolation
  const alcoveCell = gridToWorld(1, 1, maze)
  const alcoveCfg = HIDING_SPOT_CONFIG[HIDING_SPOT_TYPES.WALL_ALCOVE]
  const alcoveCz =
    alcoveCell.z - (CELL_SIZE * 0.5 - (alcoveCfg.placement.wallGap + alcoveCfg.placement.halfDepthBack))
  maze.hidingSpots.push({
    id: 'test-wall-alcove-1',
    type: HIDING_SPOT_TYPES.WALL_ALCOVE,
    row: 1,
    col: 1,
    wallSide: 'north',
    wallRow: 0,
    wallCol: 1,
    wallYaw: 0,
    x: alcoveCell.x,
    y: 0,
    z: alcoveCz,
    entryAnchor: { x: alcoveCell.x, y: 0, z: alcoveCz + alcoveCfg.placement.entryLocal.z },
    interiorAnchor: {
      x: alcoveCell.x + alcoveCfg.placement.interiorLocal.x,
      y: alcoveCfg.placement.interiorLocal.y || 0,
      z: alcoveCz + alcoveCfg.placement.interiorLocal.z,
    },
  })

  return maze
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

function stepFrames(engine, totalSec, dt = 1 / 60, onStep = null) {
  const steps = Math.max(1, Math.ceil(totalSec / dt))
  for (let i = 0; i < steps; i += 1) {
    engine.stepFrame(dt)
    if (onStep) onStep(i, (i + 1) * dt)
  }
}

function measurePlayerInCupboardLocalSpace(playerGroup, cupboardRoot) {
  playerGroup.updateMatrixWorld(true)
  cupboardRoot.updateMatrixWorld(true)
  const invCupboard = new THREE.Matrix4().copy(cupboardRoot.matrixWorld).invert()
  const v = new THREE.Vector3()
  let minX = Infinity
  let maxX = -Infinity
  let minY = Infinity
  let maxY = -Infinity
  let minZ = Infinity
  let maxZ = -Infinity
  let vertexCount = 0

  playerGroup.traverse((obj) => {
    if (!obj.isMesh || !obj.visible || !obj.geometry?.attributes?.position) return
    const posAttr = obj.geometry.attributes.position
    const localToCupboard = new THREE.Matrix4()
      .copy(invCupboard)
      .multiply(obj.matrixWorld)
    for (let i = 0; i < posAttr.count; i += 1) {
      v.fromBufferAttribute(posAttr, i).applyMatrix4(localToCupboard)
      if (v.x < minX) minX = v.x
      if (v.x > maxX) maxX = v.x
      if (v.y < minY) minY = v.y
      if (v.y > maxY) maxY = v.y
      if (v.z < minZ) minZ = v.z
      if (v.z > maxZ) maxZ = v.z
      vertexCount += 1
    }
  })

  return { minX, maxX, minY, maxY, minZ, maxZ, vertexCount }
}

function runTests() {
  let passed = 0
  const check = (name, fn) => {
    fn()
    passed += 1
    console.log(`PASS: ${name}`)
  }

  // 1. Real 3D vertex-level physical fit verification inside actual metal_cupboard mesh
  check('1. Concealed crouched player fits physically inside metal_cupboard bounds with zero clipping', () => {
    const cupboard = buildHidingSpotMesh({
      id: 'fit-test',
      type: HIDING_SPOT_TYPES.METAL_CUPBOARD,
      x: 0,
      y: 0,
      z: 0,
      wallYaw: 0,
    })
    const player = buildPlayer()
    const animator = new PlayerAnimator(player)

    const cfg = HIDING_SPOT_CONFIG[HIDING_SPOT_TYPES.METAL_CUPBOARD]
    const interior = cfg.placement.interiorLocal
    player.position.set(interior.x, interior.y, interior.z)
    player.rotation.y = Math.PI + METAL_CUPBOARD_CONCEALED_BODY_YAW_OFFSET

    // Converge animator cleanly into CONCEALED pose
    for (let i = 0; i < 60; i += 1) {
      animator.update(1 / 60, {
        moved: false,
        isSprinting: false,
        actualSpeed: 0,
        metalCupboard: {
          mode: METAL_CUPBOARD_ANIM_MODES.CONCEALED,
          progress: 1,
          urgency: 'fast',
          crouch: 1,
          doorOpen: 0,
          headScan: 0,
          breathPhase: 0,
          concealedYawOffset: METAL_CUPBOARD_CONCEALED_BODY_YAW_OFFSET,
        },
      })
    }

    const bounds = measurePlayerInCupboardLocalSpace(player, cupboard)
    console.log(
      `   [Fit Bounds] X:[${bounds.minX.toFixed(3)}, ${bounds.maxX.toFixed(3)}] (limit ±0.520) | ` +
        `Y:[${bounds.minY.toFixed(3)}, ${bounds.maxY.toFixed(3)}] (plinth 0.080, rail 1.602, shelf 1.700) | ` +
        `Z:[${bounds.minZ.toFixed(3)}, ${bounds.maxZ.toFixed(3)}] (liner -0.220, closed door +0.2475)`
    )

    assert.ok(bounds.vertexCount > 1000, 'Expected full player mesh vertices to be measured')
    assert.ok(bounds.minX >= -0.52, `Player clips left wall: minX=${bounds.minX.toFixed(4)}`)
    assert.ok(bounds.maxX <= 0.52, `Player clips right wall: maxX=${bounds.maxX.toFixed(4)}`)
    assert.ok(bounds.minY >= 0.072, `Player sinks into 0.08m plinth: minY=${bounds.minY.toFixed(4)}`)
    assert.ok(bounds.maxY <= 1.6, `Player clips coat rail (1.602m) / shelf (1.70m): maxY=${bounds.maxY.toFixed(4)}`)
    assert.ok(bounds.minZ >= -0.22, `Player clips rear liner (-0.22m): minZ=${bounds.minZ.toFixed(4)}`)
    assert.ok(bounds.maxZ <= 0.2475, `Player clips closed door (+0.2475m): maxZ=${bounds.maxZ.toFixed(4)}`)

    // Confirm genuine crouched posture (bent knees & lowered pelvis)
    const rig = player.userData.rig
    assert.ok(rig.leftKneePivot.rotation.x < -1.3, 'Left knee must bend deeply in crouch')
    assert.ok(rig.rightKneePivot.rotation.x < -1.2, 'Right knee must bend deeply in crouch')
    assert.ok(rig.pelvisPivot.position.y < 0.72, 'Pelvis must drop significantly when crouched')

    animator.dispose()
    disposePlayer(player)
    disposeHidingSpotMesh(cupboard)
  })

  // 2–6. Full animated entry sequence, door-first timing, smooth position, third-person visibility & camera framing
  check('2-6. Fast animated entry sequence, door-first opening, smooth movement, door close, and third-person visibility', () => {
    const maze = createCorridorMaze()
    const engine = createTestEngine(maze, { cameraMode: CAMERA_MODES.THIRD_PERSON })
    const spot = engine.hidingSpotManager.getHidingSpot('test-metal-cupboard-1')
    const ctrl = engine.getMetalCupboardController()
    assert.ok(spot && ctrl)

    // Place player standing outside in front of the metal cupboard
    engine.setPlayerWorldPosition(spot.entryAnchor.x + 0.15, 0, spot.entryAnchor.z + 0.35)
    const startZ = engine._playerWorldPos.z

    const enterRes = engine.handlePrimaryAction()
    assert.equal(enterRes.handled, true)
    assert.equal(enterRes.action, 'enter_start')

    // Not instantaneously hidden or teleported
    assert.equal(ctrl.getState(), METAL_CUPBOARD_STATES.ENTERING_OPEN_DOOR)
    assert.equal(engine.hidingSpotManager.isPlayerHiding(), false)
    assert.ok(
      Math.abs(engine._playerWorldPos.z - spot.interiorAnchor.z) > 0.5,
      'Player must NOT teleport immediately into cupboard'
    )
    assert.equal(engine.getPlayer().visible, true, 'Player mesh must remain visible in third-person')

    const seenStates = new Set([ctrl.getState()])
    let doorOpenAtStepInStart = 0
    let maxStepFrameJump = 0
    let prevPos = { ...engine._playerWorldPos }
    let playerHiddenDuringAnim = false
    let enteredStepIn = false
    let doorClosedBeforeConcealed = false

    stepFrames(engine, 1.15, 1 / 60, () => {
      const st = ctrl.getState()
      seenStates.add(st)
      if (!engine.getPlayer().visible) {
        playerHiddenDuringAnim = true
      }
      const jump = Math.hypot(
        engine._playerWorldPos.x - prevPos.x,
        engine._playerWorldPos.z - prevPos.z
      )
      if (jump > maxStepFrameJump) maxStepFrameJump = jump
      prevPos = { ...engine._playerWorldPos }

      if (st === METAL_CUPBOARD_STATES.ENTERING_STEP_IN && !enteredStepIn) {
        enteredStepIn = true
        doorOpenAtStepInStart = spot.getDoorOpenProgress()
      }
      if (st === METAL_CUPBOARD_STATES.CONCEALED) {
        doorClosedBeforeConcealed = spot.getDoorOpenProgress() <= 0.02
      }
    })

    assert.equal(playerHiddenDuringAnim, false, 'Player mesh must stay visible throughout third-person entry & concealed state')
    assert.ok(seenStates.has(METAL_CUPBOARD_STATES.ENTERING_OPEN_DOOR))
    assert.ok(seenStates.has(METAL_CUPBOARD_STATES.ENTERING_STEP_IN))
    assert.ok(seenStates.has(METAL_CUPBOARD_STATES.ENTERING_SETTLE_POSE))
    assert.ok(seenStates.has(METAL_CUPBOARD_STATES.ENTERING_CLOSE_DOOR))
    assert.ok(seenStates.has(METAL_CUPBOARD_STATES.CONCEALED))
    assert.ok(
      doorOpenAtStepInStart >= 0.85,
      `Door must open before stepping in (got ${doorOpenAtStepInStart.toFixed(2)})`
    )
    assert.ok(
      maxStepFrameJump < 0.22,
      `Movement into cupboard must be smooth, not teleporting (max jump ${maxStepFrameJump.toFixed(3)}m)`
    )
    assert.equal(doorClosedBeforeConcealed, true, 'Door must close as player enters concealed pose')
    assert.equal(ctrl.getState(), METAL_CUPBOARD_STATES.CONCEALED)
    assert.equal(engine.hidingSpotManager.isPlayerHiding(), true)
    assert.ok(Math.abs(engine._playerWorldPos.y - 0.08) < 0.005, 'Feet must stand on 0.08m plinth')
    assert.ok(engine._playerWorldPos.z < startZ - 0.8, 'Player must now be inside cupboard')

    // Third-person visibility & front-corridor camera framing verification
    assert.equal(engine.getPlayer().visible, true, 'Concealed player must remain visible in third-person')
    assert.ok(
      spot.getDoorCutawayOpacity() <= METAL_CUPBOARD_TP_DOOR_CUTAWAY_OPACITY + 0.05,
      `Door cutaway opacity should reveal interior in third-person (got ${spot.getDoorCutawayOpacity()})`
    )
    const doorMats = spot.mesh.userData.doorCutawayMaterials
    assert.ok(doorMats.every((m) => m.transparent === true && m.opacity < 0.3))

    const camPos = engine.camera.position
    // Outward corridor normal for wallYaw = 0 is (0, 0, +1)
    const camOutwardOffset = camPos.z - spot.worldPos.z
    assert.ok(
      camOutwardOffset > 0.55,
      `Third-person camera must sit in open corridor in front of cupboard (got dz=${camOutwardOffset.toFixed(2)})`
    )
    const camForward = new THREE.Vector3(0, 0, -1).applyQuaternion(engine.camera.quaternion)
    const toPlayer = new THREE.Vector3(
      engine._playerWorldPos.x - camPos.x,
      engine._playerWorldPos.y + 0.88 - camPos.y,
      engine._playerWorldPos.z - camPos.z
    ).normalize()
    assert.ok(
      camForward.dot(toPlayer) > 0.92,
      `Third-person camera must look into cupboard interior (dot=${camForward.dot(toPlayer).toFixed(3)})`
    )

    // Switching to First-Person restores full solid door opacity; switching back restores cutaway
    engine.setCameraMode(CAMERA_MODES.FIRST_PERSON)
    assert.equal(spot.getDoorCutawayOpacity(), 1, 'First-person must restore fully opaque door')
    assert.ok(doorMats.every((m) => m.transparent === false && m.opacity === 1))
    engine.setCameraMode(CAMERA_MODES.THIRD_PERSON)
    assert.ok(spot.getDoorCutawayOpacity() <= METAL_CUPBOARD_TP_DOOR_CUTAWAY_OPACITY + 0.05)
    assert.equal(engine.getPlayer().visible, true)

    // Free Look in third-person stays on corridor side looking inward
    engine.setThirdPersonCameraMode(THIRD_PERSON_CAMERA_MODES.FREE_LOOK)
    engine.applyLookDelta(20, 0)
    stepFrames(engine, 0.25)
    assert.ok(
      engine.camera.position.z > spot.worldPos.z + 0.35,
      `Free-look camera must stay in front corridor (got z=${engine.camera.position.z.toFixed(2)}, spot z=${spot.worldPos.z.toFixed(2)})`
    )
    engine.setThirdPersonCameraMode(THIRD_PERSON_CAMERA_MODES.CHARACTER_FOLLOW)

    engine.dispose()
  })

  // 7. Duplicate click, early exit, movement lock & mouse-look body lock safety
  check('7. Repeated left-click, early right-click, movement blocking, and mouse-look safety', () => {
    const maze = createCorridorMaze()
    const engine = createTestEngine(maze)
    const spot = engine.hidingSpotManager.getHidingSpot('test-metal-cupboard-1')
    const ctrl = engine.getMetalCupboardController()

    engine.setPlayerWorldPosition(spot.entryAnchor.x, 0, spot.entryAnchor.z)
    const startRes = engine.handlePrimaryAction()
    assert.equal(startRes.handled, true)

    // Step partway through entry
    stepFrames(engine, 0.25)
    const midState = ctrl.getState()
    assert.ok(ctrl.isEntering())

    // Repeated left-click must NOT restart or duplicate
    const dupClick = engine.handlePrimaryAction()
    assert.equal(dupClick.handled, false)
    assert.equal(ctrl.getState(), midState)

    // Early right-click during incomplete entry must NOT break state or exit early
    const earlyExit = engine.handleSecondaryAction()
    assert.equal(earlyExit.handled, false)
    assert.equal(earlyExit.reason, 'entry_in_progress')
    assert.ok(ctrl.isEntering())

    // Movement must be blocked during entry
    const moveRes = engine.stepMovement({ forwardAxis: 1, strafeAxis: 0 }, 0.05)
    assert.equal(moveRes.moved, false)

    // Finish entry cleanly
    stepFrames(engine, 0.95)
    assert.equal(ctrl.getState(), METAL_CUPBOARD_STATES.CONCEALED)

    // Left-click while concealed must NOT restart entry or exit
    const clickWhileHidden = engine.handlePrimaryAction()
    assert.equal(clickWhileHidden.handled, false)
    assert.equal(ctrl.getState(), METAL_CUPBOARD_STATES.CONCEALED)

    // Mouse look while concealed must NOT spin player body out of fitted diagonal tuck
    const bodyYawBefore = engine.getPlayer().rotation.y
    engine.applyLookDelta(85, 10)
    assert.ok(
      Math.abs(engine.getPlayer().rotation.y - bodyYawBefore) < 1e-5,
      'Mouse look must not spin character body out of interior cupboard fit'
    )

    engine.dispose()
  })

  // 8 & 9 & 10. Context-sensitive exits: FAST (enemy close) vs CAUTIOUS (enemy far) + full control restoration
  check('8-10. Context-sensitive FAST vs CAUTIOUS exits, mid-exit escalation, and full control restoration', () => {
    // --- Case A: CAUTIOUS exit (no close enemy) ---
    const mazeClear = createCorridorMaze()
    const engineClear = createTestEngine(mazeClear)
    const spotClear = engineClear.hidingSpotManager.getHidingSpot('test-metal-cupboard-1')
    const ctrlClear = engineClear.getMetalCupboardController()

    // Spawn a distant enemy well outside threat range
    const farEnemy = engineClear.enemyManager.spawnEnemy({
      id: 'far-wraith',
      type: ENEMY_TYPES.WRAITH,
      cell: { row: 3, col: 5 },
    })
    farEnemy.worldPos.x = spotClear.entryAnchor.x + 28
    farEnemy.worldPos.z = spotClear.entryAnchor.z + 28
    farEnemy.state = ENEMY_STATES.PATROL

    engineClear.setPlayerWorldPosition(spotClear.entryAnchor.x, 0, spotClear.entryAnchor.z)
    engineClear.handlePrimaryAction()
    stepFrames(engineClear, 1.1)
    assert.equal(ctrlClear.getState(), METAL_CUPBOARD_STATES.CONCEALED)

    const cautiousRes = engineClear.handleSecondaryAction()
    assert.equal(cautiousRes.handled, true)
    assert.equal(cautiousRes.exitUrgency, METAL_CUPBOARD_EXIT_URGENCIES.CAUTIOUS)

    let cautiousElapsed = 0
    let minHeadScan = Infinity
    let maxHeadScan = -Infinity
    while (ctrlClear.isActive() && cautiousElapsed < 3.0) {
      engineClear.stepFrame(1 / 60)
      cautiousElapsed += 1 / 60
      const payload = ctrlClear.getAnimatorPayload()
      if (payload) {
        if (payload.headScan < minHeadScan) minHeadScan = payload.headScan
        if (payload.headScan > maxHeadScan) maxHeadScan = payload.headScan
      }
    }
    assert.equal(ctrlClear.getState(), METAL_CUPBOARD_STATES.IDLE)
    assert.ok(cautiousElapsed >= 1.0, `Cautious exit should be deliberate (>=1.0s), got ${cautiousElapsed.toFixed(2)}s`)
    assert.ok(
      maxHeadScan > 0.25 && minHeadScan < -0.25,
      `Cautious exit must scan both left & right (min=${minHeadScan.toFixed(2)}, max=${maxHeadScan.toFixed(2)})`
    )

    // Verify full restoration of movement, camera, colliders & door opacity after exit
    assert.equal(engineClear.hidingSpotManager.isPlayerHiding(), false)
    assert.equal(engineClear.cameraRig.getHidingState(), null)
    assert.equal(spotClear.getDoorCutawayOpacity(), 1)
    assert.ok(spotClear.getDoorOpenProgress() <= 0.02)
    assert.equal(spotClear.getColliderSpecs()[0].enabled, true, 'Cupboard collider must re-enable after exit')

    const posBeforeMove = { ...engineClear._playerWorldPos }
    const postExitMove = engineClear.stepMovement({ forwardAxis: 1, strafeAxis: 0 }, 0.1)
    assert.equal(postExitMove.moved, true, 'Normal movement must be restored after exit')
    assert.ok(
      Math.hypot(
        engineClear._playerWorldPos.x - posBeforeMove.x,
        engineClear._playerWorldPos.z - posBeforeMove.z
      ) > 0.05
    )

    engineClear.dispose()

    // --- Case B: FAST exit (enemy close) ---
    const mazeThreat = createCorridorMaze()
    const engineThreat = createTestEngine(mazeThreat)
    const spotThreat = engineThreat.hidingSpotManager.getHidingSpot('test-metal-cupboard-1')
    const ctrlThreat = engineThreat.getMetalCupboardController()

    const closeEnemy = engineThreat.enemyManager.spawnEnemy({
      id: 'close-wraith',
      type: ENEMY_TYPES.WRAITH,
      cell: { row: 2, col: 4 },
    })
    closeEnemy.worldPos.x = spotThreat.entryAnchor.x + 3.5
    closeEnemy.worldPos.z = spotThreat.entryAnchor.z + 1.5
    closeEnemy.state = ENEMY_STATES.PATROL

    engineThreat.setPlayerWorldPosition(spotThreat.entryAnchor.x, 0, spotThreat.entryAnchor.z)
    engineThreat.handlePrimaryAction()
    stepFrames(engineThreat, 1.1)
    assert.equal(ctrlThreat.getState(), METAL_CUPBOARD_STATES.CONCEALED)

    const fastRes = engineThreat.handleSecondaryAction()
    assert.equal(fastRes.handled, true)
    assert.equal(fastRes.exitUrgency, METAL_CUPBOARD_EXIT_URGENCIES.FAST)

    let fastElapsed = 0
    while (ctrlThreat.isActive() && fastElapsed < 3.0) {
      engineThreat.stepFrame(1 / 60)
      fastElapsed += 1 / 60
    }
    assert.equal(ctrlThreat.getState(), METAL_CUPBOARD_STATES.IDLE)
    assert.ok(
      fastElapsed < cautiousElapsed * 0.65,
      `Fast exit (${fastElapsed.toFixed(2)}s) must be noticeably faster than cautious exit (${cautiousElapsed.toFixed(2)}s)`
    )

    // --- Case C: Mid-exit dynamic escalation (enemy approaches during cautious exit) ---
    closeEnemy.worldPos.x = spotThreat.entryAnchor.x + 30
    closeEnemy.worldPos.z = spotThreat.entryAnchor.z + 30
    // Clear reenter cooldown
    stepFrames(engineThreat, 0.5)
    engineThreat.setPlayerWorldPosition(spotThreat.entryAnchor.x, 0, spotThreat.entryAnchor.z)
    engineThreat.handlePrimaryAction()
    stepFrames(engineThreat, 1.1)
    assert.equal(ctrlThreat.getState(), METAL_CUPBOARD_STATES.CONCEALED)

    const escStart = engineThreat.handleSecondaryAction()
    assert.equal(escStart.exitUrgency, METAL_CUPBOARD_EXIT_URGENCIES.CAUTIOUS)
    engineThreat.stepFrame(0.05)
    assert.equal(ctrlThreat.getExitUrgency(), METAL_CUPBOARD_EXIT_URGENCIES.CAUTIOUS)

    // Enemy closes in mid-exit -> must escalate immediately to FAST
    closeEnemy.worldPos.x = spotThreat.entryAnchor.x + 2.5
    closeEnemy.worldPos.z = spotThreat.entryAnchor.z + 1.0
    engineThreat.stepFrame(0.05)
    assert.equal(
      ctrlThreat.getExitUrgency(),
      METAL_CUPBOARD_EXIT_URGENCIES.FAST,
      'Cautious exit must escalate dynamically to FAST if enemy closes in mid-exit'
    )

    engineThreat.dispose()
  })

  // 11. Interruptions (timeout ejection, resetCombat, death, setMaze, dispose) never leave stuck states
  check('11. Timeout ejection, resetCombat, death, and setMaze never leave stuck animation or hiding states', () => {
    const maze = createCorridorMaze()
    const engine = createTestEngine(maze)
    const spot = engine.hidingSpotManager.getHidingSpot('test-metal-cupboard-1')
    const ctrl = engine.getMetalCupboardController()

    // 11a. Forced timeout ejection triggers fast animated exit (never stuck)
    engine.setPlayerWorldPosition(spot.entryAnchor.x, 0, spot.entryAnchor.z)
    engine.handlePrimaryAction()
    stepFrames(engine, 1.1)
    assert.equal(ctrl.getState(), METAL_CUPBOARD_STATES.CONCEALED)

    spot.timeHiddenSec = spot.config.maxDurationSec - 0.02
    engine.stepFrame(0.05)
    assert.ok(ctrl.isExiting(), 'Forced timeout must trigger animated exit')
    assert.equal(ctrl.getExitUrgency(), METAL_CUPBOARD_EXIT_URGENCIES.FAST)
    stepFrames(engine, 0.8)
    assert.equal(ctrl.getState(), METAL_CUPBOARD_STATES.IDLE)

    // 11b. resetCombat mid-entry cleans everything up
    stepFrames(engine, 0.5)
    engine.setPlayerWorldPosition(spot.entryAnchor.x, 0, spot.entryAnchor.z)
    engine.handlePrimaryAction()
    stepFrames(engine, 0.25)
    assert.ok(ctrl.isEntering())
    engine.resetCombat()
    assert.equal(ctrl.getState(), METAL_CUPBOARD_STATES.IDLE)
    assert.equal(spot.getDoorCutawayOpacity(), 1)
    assert.equal(spot.getColliderSpecs()[0].enabled, true)

    // 11c. Lethal damage (death) while concealed cleans everything up
    engine.setPlayerWorldPosition(spot.entryAnchor.x, 0, spot.entryAnchor.z)
    engine.handlePrimaryAction()
    stepFrames(engine, 1.1)
    assert.equal(ctrl.getState(), METAL_CUPBOARD_STATES.CONCEALED)
    engine.applyDamage(999, { enemyId: 'wraith-1' })
    assert.equal(engine.isGameOver, true)
    assert.equal(ctrl.getState(), METAL_CUPBOARD_STATES.IDLE)
    assert.equal(spot.getDoorCutawayOpacity(), 1)

    // 11d. setMaze while transitioning cleans everything up
    engine.resetCombat()
    engine.setPlayerWorldPosition(spot.entryAnchor.x, 0, spot.entryAnchor.z)
    engine.handlePrimaryAction()
    stepFrames(engine, 0.2)
    assert.ok(ctrl.isEntering())
    engine.setMaze(createCorridorMaze())
    assert.equal(ctrl.getState(), METAL_CUPBOARD_STATES.IDLE)

    engine.dispose()
  })

  // 12. Strict scope isolation: the other 7 hiding spot types remain completely untouched
  check('12. All other 7 hiding spot types preserve their exact existing configs and behavior', () => {
    const otherTypes = ALL_HIDING_SPOT_TYPES.filter(
      (t) => t !== HIDING_SPOT_TYPES.METAL_CUPBOARD
    )
    assert.equal(otherTypes.length, 7)

    // Verify no other type got tpInteriorFrontView
    for (const type of otherTypes) {
      const cfg = HIDING_SPOT_CONFIG[type]
      assert.equal(
        cfg.cameraPose?.tpInteriorFrontView,
        undefined,
        `${type} must not be modified with metal_cupboard camera framing`
      )
    }
    // Verify original hidePlayerMesh flags on other spots remain intact
    assert.equal(HIDING_SPOT_CONFIG[HIDING_SPOT_TYPES.MACHINERY_HIDING].hidePlayerMesh, true)
    assert.equal(HIDING_SPOT_CONFIG[HIDING_SPOT_TYPES.FLOOR_HATCH].hidePlayerMesh, false)
    assert.equal(HIDING_SPOT_CONFIG[HIDING_SPOT_TYPES.WALL_ALCOVE].hidePlayerMesh, false)

    // Verify interacting with wall_alcove does not activate metal_cupboard controller
    const maze = createCorridorMaze()
    const engine = createTestEngine(maze)
    const alcove = engine.hidingSpotManager.getHidingSpot('test-wall-alcove-1')
    const ctrl = engine.getMetalCupboardController()

    engine.setPlayerWorldPosition(alcove.entryAnchor.x, 0, alcove.entryAnchor.z)
    const res = engine.handlePrimaryAction()
    assert.equal(res.handled, true)
    assert.ok(res.action === 'enter' || res.action === 'enter_start')
    assert.equal(res.spotType, HIDING_SPOT_TYPES.WALL_ALCOVE)
    assert.equal(ctrl.isActive(), false, 'metalCupboardController must NOT activate for non-cupboard spots')
    for (let i = 0; i < 30 && engine.wallAlcoveController?.isEntering?.(); i += 1) {
      engine.stepFrame(0.1)
    }

    const exitRes = engine.handleSecondaryAction()
    assert.equal(exitRes.handled, true)
    assert.ok(exitRes.action === 'exit' || exitRes.action === 'exit_start')

    engine.dispose()
  })

  // 13. Per-instance door cutaway isolation (cabinet walls & other cupboards stay 100% opaque) + real FP louver sightline
  check('13. Per-instance door cutaway never leaks to cabinet walls or other cupboards, and FP louver has a real sightline', () => {
    const cupboardA = buildHidingSpotMesh({ type: HIDING_SPOT_TYPES.METAL_CUPBOARD, wallYaw: 0 })
    const cupboardB = buildHidingSpotMesh({ type: HIDING_SPOT_TYPES.METAL_CUPBOARD, wallYaw: 0 })
    const doorMatsA = cupboardA.userData.doorCutawayMaterials
    const doorMatsB = cupboardB.userData.doorCutawayMaterials
    assert.ok(Array.isArray(doorMatsA) && doorMatsA.length === 3)
    assert.ok(Array.isArray(doorMatsB) && doorMatsB.length === 3)

    // Door materials must NOT be shared with cabinet body or another cupboard's door
    const bodyMeshA = cupboardA.getObjectByName('locker-back')
    const shelfMeshA = cupboardA.getObjectByName('locker-top-shelf')
    assert.ok(bodyMeshA && shelfMeshA)
    assert.notEqual(doorMatsA[0], bodyMeshA.material, 'Door body mat must be per-instance, not pooled with cabinet back')
    assert.notEqual(doorMatsA[1], shelfMeshA.material, 'Door trim mat must be per-instance, not pooled with top shelf')
    assert.notEqual(doorMatsA[0], doorMatsB[0], 'Cupboard A door mat must not be shared with Cupboard B')

    // Apply cutaway opacity to Cupboard A only via visual state updater
    const maze = createCorridorMaze()
    const engine = createTestEngine(maze, { cameraMode: CAMERA_MODES.THIRD_PERSON })
    const spot = engine.hidingSpotManager.getHidingSpot('test-metal-cupboard-1')
    spot.setDoorCutawayOpacity(METAL_CUPBOARD_TP_DOOR_CUTAWAY_OPACITY)
    spot.update(0.016)

    const spotBack = spot.mesh.getObjectByName('locker-back')
    const spotShelf = spot.mesh.getObjectByName('locker-top-shelf')
    const spotDoorLeaf = spot.mesh.getObjectByName('locker-door-leaf')
    assert.equal(spotDoorLeaf.material.transparent, true)
    assert.ok(Math.abs(spotDoorLeaf.material.opacity - METAL_CUPBOARD_TP_DOOR_CUTAWAY_OPACITY) < 0.01)
    assert.equal(spotDoorLeaf.castShadow, false, 'Translucent cutaway door must not cast solid shadow onto concealed player')
    assert.equal(spotDoorLeaf.renderOrder, 2)
    assert.equal(spotBack.material.transparent, false, 'Cabinet back must remain 100% opaque during door cutaway')
    assert.equal(spotBack.material.opacity, 1)
    assert.equal(spotShelf.material.transparent, false, 'Interior shelf must remain 100% opaque during door cutaway')
    assert.equal(doorMatsB[0].transparent, false, 'Other cupboard door materials must remain 100% opaque')

    // Verify real physical open sightline through eye-level louver slit in closed door (world Y = 1.34)
    cupboardA.updateMatrixWorld(true)
    const raycaster = new THREE.Raycaster()
    const eyeCfgY = HIDING_SPOT_CONFIG[HIDING_SPOT_TYPES.METAL_CUPBOARD].cameraPose.eyeHeight
    // Check the horizontal sightline gap between louver slats at y = 1.309 (between slats 0 and 1) and y = 1.377 (between slats 1 and 2)
    const gapOrigins = [
      new THREE.Vector3(0.08, 1.309, 0.006),
      new THREE.Vector3(0.08, 1.377, 0.006),
    ]
    const forwardOut = new THREE.Vector3(0, 0, 1)
    for (const origin of gapOrigins) {
      raycaster.set(origin, forwardOut)
      const hits = raycaster.intersectObjects(cupboardA.userData.doorCutawayMeshes, false)
      assert.equal(
        hits.length,
        0,
        `First-person louver gap at y=${origin.y.toFixed(3)} (eyeHeight=${eyeCfgY}) must be genuinely open to the corridor`
      )
    }
    // Verify solid lower door panel below the louver band (y = 0.85) IS solid
    raycaster.set(new THREE.Vector3(0.08, 0.85, 0.006), forwardOut)
    const lowerHits = raycaster.intersectObjects(cupboardA.userData.doorCutawayMeshes, false)
    assert.ok(lowerHits.length > 0, 'Lower steel door panel must remain solid geometry')

    engine.dispose()
    disposeHidingSpotMesh(cupboardA)
    disposeHidingSpotMesh(cupboardB)
  })

  // 14. Full breathing-cycle 3D vertex containment inside cupboard envelope
  check('14. Concealed player vertices remain inside cupboard envelope across entire breathing cycle', () => {
    const player = buildPlayer()
    const cupboard = buildHidingSpotMesh({ type: HIDING_SPOT_TYPES.METAL_CUPBOARD, wallYaw: 0 })
    const animator = new PlayerAnimator(player)
    const interiorLocal = HIDING_SPOT_CONFIG[HIDING_SPOT_TYPES.METAL_CUPBOARD].placement.interiorLocal
    player.position.set(interiorLocal.x, interiorLocal.y, interiorLocal.z)
    player.rotation.y = Math.PI + METAL_CUPBOARD_CONCEALED_BODY_YAW_OFFSET

    // Settle into concealed pose first
    for (let i = 0; i < 60; i += 1) {
      animator.update(1 / 60, {
        speed: 0,
        metalCupboard: {
          mode: METAL_CUPBOARD_ANIM_MODES.CONCEALED,
          progress: 1,
          crouch: 1,
          doorOpen: 0,
          breathPhase: 0,
          concealedYawOffset: METAL_CUPBOARD_CONCEALED_BODY_YAW_OFFSET,
        },
      })
    }

    for (let k = 0; k < 8; k += 1) {
      const phase = (k / 8) * Math.PI * 2
      animator.update(1 / 60, {
        speed: 0,
        metalCupboard: {
          mode: METAL_CUPBOARD_ANIM_MODES.CONCEALED,
          progress: 1,
          crouch: 1,
          doorOpen: 0,
          breathPhase: phase,
          concealedYawOffset: METAL_CUPBOARD_CONCEALED_BODY_YAW_OFFSET,
        },
      })
      const b = measurePlayerInCupboardLocalSpace(player, cupboard)
      assert.ok(b.minX >= -0.52 && b.maxX <= 0.52, `Breath phase ${phase.toFixed(2)} X out of bounds: [${b.minX.toFixed(3)}, ${b.maxX.toFixed(3)}]`)
      assert.ok(b.minY >= 0.075 && b.maxY <= 1.602, `Breath phase ${phase.toFixed(2)} Y out of bounds: [${b.minY.toFixed(3)}, ${b.maxY.toFixed(3)}]`)
      assert.ok(b.minZ >= -0.22 && b.maxZ <= 0.2475, `Breath phase ${phase.toFixed(2)} Z out of bounds: [${b.minZ.toFixed(3)}, ${b.maxZ.toFixed(3)}]`)
    }

    animator.dispose()
    disposePlayer(player)
    disposeHidingSpotMesh(cupboard)
  })

  // 15. Third-person FREE_LOOK & FP/TP camera mode switching during entry, concealed, and exit
  check('15. Camera mode switching (FP, TP Follow, TP Free Look) stays cleanly in open corridor with accurate cutaway', () => {
    const maze = createCorridorMaze()
    const engine = createTestEngine(maze, { cameraMode: CAMERA_MODES.FIRST_PERSON })
    const spot = engine.hidingSpotManager.getHidingSpot('test-metal-cupboard-1')
    const ctrl = engine.getMetalCupboardController()

    engine.setPlayerWorldPosition(spot.entryAnchor.x, 0, spot.entryAnchor.z)
    engine.handlePrimaryAction()

    // Switch to TP FREE_LOOK mid-entry and verify camera stays in open corridor (z > spot.worldPos.z)
    stepFrames(engine, 0.25)
    engine.setCameraMode(CAMERA_MODES.THIRD_PERSON, { immediate: true })
    engine.setThirdPersonCameraMode(THIRD_PERSON_CAMERA_MODES.FREE_LOOK, { immediate: true })
    stepFrames(engine, 0.9)
    assert.equal(ctrl.getState(), METAL_CUPBOARD_STATES.CONCEALED)

    const camPosFreeLook = engine.camera.position.clone()
    assert.ok(
      camPosFreeLook.z > spot.worldPos.z + 0.45,
      `TP FREE_LOOK concealed camera must sit in open corridor (camZ=${camPosFreeLook.z.toFixed(2)}, spotZ=${spot.worldPos.z.toFixed(2)})`
    )
    assert.equal(engine.getPlayer().visible, true)
    assert.ok(Math.abs(spot.getDoorCutawayOpacity() - METAL_CUPBOARD_TP_DOOR_CUTAWAY_OPACITY) < 0.02)

    // Switch to FIRST_PERSON while concealed -> solid door, hidden player body, eye height 1.34m
    engine.setCameraMode(CAMERA_MODES.FIRST_PERSON, { immediate: true })
    assert.equal(engine.getPlayer().visible, false)
    assert.equal(spot.getDoorCutawayOpacity(), 1)
    assert.ok(
      Math.abs(engine.camera.position.y - HIDING_SPOT_CONFIG[HIDING_SPOT_TYPES.METAL_CUPBOARD].cameraPose.eyeHeight) < 0.05
    )

    // Switch back to TP CHARACTER_FOLLOW -> restores visible player & cutaway opacity cleanly
    engine.setCameraMode(CAMERA_MODES.THIRD_PERSON, { immediate: true })
    engine.setThirdPersonCameraMode(THIRD_PERSON_CAMERA_MODES.CHARACTER_FOLLOW, { immediate: true })
    assert.equal(engine.getPlayer().visible, true)
    assert.ok(Math.abs(spot.getDoorCutawayOpacity() - METAL_CUPBOARD_TP_DOOR_CUTAWAY_OPACITY) < 0.02)
    assert.ok(engine.camera.position.z > spot.worldPos.z + 0.45)

    // Switch back to TP FREE_LOOK from CHARACTER_FOLLOW while concealed -> MUST stay in open corridor
    engine.setThirdPersonCameraMode(THIRD_PERSON_CAMERA_MODES.FREE_LOOK, { immediate: true })
    assert.ok(
      engine.camera.position.z > spot.worldPos.z + 0.45,
      `Switching CHARACTER_FOLLOW -> FREE_LOOK while concealed must stay in open corridor (camZ=${engine.camera.position.z.toFixed(2)})`
    )

    engine.dispose()
  })

  // 16. Approach stepping from distance (no floor sliding) + synchronized hand-to-door timing
  check('16. Triggering cupboard from distance steps urgently without sliding and syncs door open to hand arrival', () => {
    const maze = createCorridorMaze()
    const engine = createTestEngine(maze, { cameraMode: CAMERA_MODES.THIRD_PERSON })
    const spot = engine.hidingSpotManager.getHidingSpot('test-metal-cupboard-1')
    const ctrl = engine.getMetalCupboardController()

    // Stand ~1.35m back from the entry anchor (within triggerRadius=2.35m)
    engine.setPlayerWorldPosition(spot.entryAnchor.x + 0.45, 0, spot.entryAnchor.z + 1.25)
    const res = engine.handlePrimaryAction()
    assert.equal(res.handled, true)
    assert.equal(ctrl.getState(), METAL_CUPBOARD_STATES.ENTERING_OPEN_DOOR)

    let maxApproachMove = 0
    let doorOpenEarly = 0
    stepFrames(engine, 0.08, 1 / 60, () => {
      const p = ctrl.getAnimatorPayload()
      if (p && p.approachMove > maxApproachMove) maxApproachMove = p.approachMove
      doorOpenEarly = spot.getDoorOpenProgress()
    })
    assert.ok(maxApproachMove > 0.25, `Distant click must drive active approach stepping (got ${maxApproachMove.toFixed(2)})`)
    assert.equal(doorOpenEarly, 0, 'Door must wait until character closes distance and reaches handle')

    stepFrames(engine, 1.3)
    assert.equal(ctrl.getState(), METAL_CUPBOARD_STATES.CONCEALED)
    engine.dispose()
  })

  // 17. Non-lethal damage handling (entry, concealed, cautious exit) + zero residual animator/shoulder state after exit
  check('17. Non-lethal damage cleanly interrupts/escalates cupboard states and exit leaves zero residual shoulder/pose offsets', () => {
    const maze = createCorridorMaze()
    const engine = createTestEngine(maze, { cameraMode: CAMERA_MODES.THIRD_PERSON })
    const spot = engine.hidingSpotManager.getHidingSpot('test-metal-cupboard-1')
    const ctrl = engine.getMetalCupboardController()
    const rig = engine.getPlayer().userData.rig
    const restLeftX = rig.leftShoulderPivot.position.x
    const restRightX = rig.rightShoulderPivot.position.x

    // 17a. Non-lethal damage mid-entry cancels cleanly to IDLE and restores movement & shoulder offsets
    engine.setPlayerWorldPosition(spot.entryAnchor.x, 0, spot.entryAnchor.z)
    engine.handlePrimaryAction()
    stepFrames(engine, 0.22)
    assert.ok(ctrl.isEntering())
    engine.applyDamage(15, { enemyId: 'wraith-hit' })
    assert.equal(engine.isGameOver, false)
    assert.equal(ctrl.getState(), METAL_CUPBOARD_STATES.IDLE)
    assert.equal(spot.getDoorCutawayOpacity(), 1)
    assert.ok(Math.abs(rig.leftShoulderPivot.position.x - restLeftX) < 1e-5, 'Left shoulder X restored immediately after cancel')
    assert.ok(Math.abs(rig.rightShoulderPivot.position.x - restRightX) < 1e-5, 'Right shoulder X restored immediately after cancel')

    // 17b. Non-lethal damage while concealed triggers immediate FAST forced exit
    engine.damageImmunityTimer = 0
    stepFrames(engine, 0.5)
    engine.setPlayerWorldPosition(spot.entryAnchor.x, 0, spot.entryAnchor.z)
    engine.handlePrimaryAction()
    stepFrames(engine, 1.15)
    assert.equal(ctrl.getState(), METAL_CUPBOARD_STATES.CONCEALED)
    engine.applyDamage(15, { enemyId: 'wraith-hit' })
    assert.ok(ctrl.isExiting(), 'Non-lethal hit while concealed must burst player out of cupboard')
    assert.equal(ctrl.getExitUrgency(), METAL_CUPBOARD_EXIT_URGENCIES.FAST)
    stepFrames(engine, 0.75)
    assert.equal(ctrl.getState(), METAL_CUPBOARD_STATES.IDLE)

    // Verify zero residual shoulder offsets, crouch, or cupboard blend after normal exit
    assert.ok(Math.abs(rig.leftShoulderPivot.position.x - restLeftX) < 1e-5, 'Left shoulder X restored after exit')
    assert.ok(Math.abs(rig.rightShoulderPivot.position.x - restRightX) < 1e-5, 'Right shoulder X restored after exit')
    assert.equal(rig.leftShoulderPivot.position.z, 0)
    assert.equal(rig.rightShoulderPivot.position.z, 0)
    const animState = engine._playerAnimator.getMetalCupboardState()
    assert.equal(animState.metalCupboardBlend, 0)
    assert.equal(animState.metalCupboardCrouch, 0)
    assert.equal(animState.metalCupboardLeftReach, 0)
    assert.equal(animState.metalCupboardLeftPull, 0)

    // 17c. Non-lethal damage during CAUTIOUS exit escalates immediately to FAST
    engine.damageImmunityTimer = 0
    stepFrames(engine, 0.5)
    engine.setPlayerWorldPosition(spot.entryAnchor.x, 0, spot.entryAnchor.z)
    engine.handlePrimaryAction()
    stepFrames(engine, 1.15)
    const cautiousStart = engine.handleSecondaryAction()
    assert.equal(cautiousStart.exitUrgency, METAL_CUPBOARD_EXIT_URGENCIES.CAUTIOUS)
    stepFrames(engine, 0.08)
    engine.applyDamage(15, { enemyId: 'wraith-hit' })
    assert.equal(ctrl.getExitUrgency(), METAL_CUPBOARD_EXIT_URGENCIES.FAST)
    stepFrames(engine, 0.75)
    assert.equal(ctrl.getState(), METAL_CUPBOARD_STATES.IDLE)

    engine.dispose()
  })

  // 18. Final audit acceptance: level transition & dispose door close (no pop-open), transition Free Look clamp,
  //     large cameraCollisionRadius safety, quality-vs-cutaway shadows, material disposal isolation & zero-alloc update
  check('18. Final audit: level transition/dispose door close, Free Look transition clamp, quality shadows, disposal & zero-alloc update', () => {
    const maze = createCorridorMaze()
    const engine = createTestEngine(maze, { cameraMode: CAMERA_MODES.THIRD_PERSON })
    const spot = engine.hidingSpotManager.getHidingSpot('test-metal-cupboard-1')
    const ctrl = engine.getMetalCupboardController()

    // 18a. Verify zero-allocation update return object reuse
    const r1 = ctrl.update(1 / 60)
    const r2 = ctrl.update(1 / 60)
    assert.strictEqual(r1, r2, 'Controller update() must reuse pre-allocated result object')

    // 18b. Switch to FREE_LOOK and verify mouse look stays clamped on open corridor side during ENTRY & EXIT
    engine.cameraRig.setThirdPersonMode(THIRD_PERSON_CAMERA_MODES.FREE_LOOK, { immediate: true })
    engine.cameraRig.updateConfig({ cameraCollisionRadius: 0.5 })
    engine.setPlayerWorldPosition(spot.entryAnchor.x, 0, spot.entryAnchor.z)
    engine.handlePrimaryAction()
    stepFrames(engine, 0.2)
    assert.ok(ctrl.isEntering())
    // Extreme horizontal mouse look attempt during entry
    engine.applyLookDelta(2400, 0)
    stepFrames(engine, 0.1)
    assert.ok(
      engine.camera.position.z > spot.worldPos.z + 0.35,
      `FREE_LOOK during entry must remain in open corridor (camZ=${engine.camera.position.z.toFixed(3)}, spotZ=${spot.worldPos.z.toFixed(3)})`
    )

    // Complete entry into CONCEALED and verify large cameraCollisionRadius never snaps camera into cupboard
    stepFrames(engine, 1.0)
    assert.equal(ctrl.getState(), METAL_CUPBOARD_STATES.CONCEALED)
    assert.ok(
      engine.camera.position.z > spot.worldPos.z + 0.45,
      `FREE_LOOK with large camRadius=0.50 must not snap into cupboard (camZ=${engine.camera.position.z.toFixed(3)})`
    )

    // Verify CHARACTER_FOLLOW with large camRadius=0.50 also stays in open corridor
    engine.cameraRig.setThirdPersonMode(THIRD_PERSON_CAMERA_MODES.CHARACTER_FOLLOW, { immediate: true })
    stepFrames(engine, 0.25)
    assert.ok(
      engine.camera.position.z > spot.worldPos.z + 0.45,
      `CHARACTER_FOLLOW with large camRadius=0.50 must stay in open corridor (camZ=${engine.camera.position.z.toFixed(3)})`
    )

    // 18c. Graphics quality sync vs cutaway castShadow
    const doorLeaf = spot.mesh.getObjectByName('locker-door-leaf')
    assert.equal(doorLeaf.castShadow, false, 'Translucent cutaway door must not cast shadow')
    syncHidingSpotQuality(spot.mesh, 'high')
    assert.equal(doorLeaf.castShadow, false, 'syncHidingSpotQuality(high) while concealed must keep cutaway castShadow=false')
    syncHidingSpotQuality(spot.mesh, 'performance')
    assert.equal(doorLeaf.castShadow, false, 'Performance quality must disable castShadow')

    // 18d. Level transition cancellation immediately closes door to 0 with ZERO subsequent pop-open
    engine.setLevelTransitionState({ active: true, phase: 'closing_doors' })
    assert.equal(ctrl.getState(), METAL_CUPBOARD_STATES.IDLE)
    assert.equal(spot.getDoorOpenProgress(), 0, 'Door must snap closed immediately on level transition cancel')
    assert.equal(spot.getDoorCutawayOpacity(), 1, 'Door opacity must restore to 1 on level transition cancel')
    assert.equal(spot.getColliderSpecs()[0].enabled, true, 'Cupboard collider must be restored after level transition cancel')
    assert.equal(doorLeaf.castShadow, false, 'Performance quality must remain respected when door restores opaque')
    // Clear level transition and step past re-enter cooldown (0.35s) to prove _doorPulseTimer does NOT pop door open
    engine.setLevelTransitionState({ active: false, phase: 'idle' })
    stepFrames(engine, 0.45)
    assert.equal(spot.getDoorOpenProgress(), 0, 'Door must NOT pop back open after cancel()')
    syncHidingSpotQuality(spot.mesh, 'high')
    assert.equal(doorLeaf.castShadow, true, 'High quality must restore door castShadow when opaque')

    // 18e. Verify FREE_LOOK orbit clamp during EXIT transition & camera switching during exit
    engine.cameraRig.setThirdPersonMode(THIRD_PERSON_CAMERA_MODES.FREE_LOOK, { immediate: true })
    engine.setPlayerWorldPosition(spot.entryAnchor.x, 0, spot.entryAnchor.z)
    engine.handlePrimaryAction()
    stepFrames(engine, 1.2)
    assert.equal(ctrl.getState(), METAL_CUPBOARD_STATES.CONCEALED)
    engine.handleSecondaryAction()
    assert.ok(ctrl.isExiting())
    engine.applyLookDelta(-2400, 0)
    stepFrames(engine, 0.15)
    assert.ok(
      engine.camera.position.z > spot.worldPos.z + 0.35,
      `FREE_LOOK during exit must remain on corridor side (camZ=${engine.camera.position.z.toFixed(3)})`
    )
    // Switch FP <-> TP mid-exit and ensure clean finish
    engine.setCameraMode(CAMERA_MODES.FIRST_PERSON, { immediate: true })
    stepFrames(engine, 0.15)
    engine.setCameraMode(CAMERA_MODES.THIRD_PERSON, { immediate: true })
    stepFrames(engine, 1.2)
    assert.equal(ctrl.getState(), METAL_CUPBOARD_STATES.IDLE)
    assert.equal(spot.getDoorOpenProgress(), 0)
    assert.equal(spot.getDoorCutawayOpacity(), 1)

    // 18f. Controller dispose while actively concealed restores spot cleanly
    engine.setPlayerWorldPosition(spot.entryAnchor.x, 0, spot.entryAnchor.z)
    engine.handlePrimaryAction()
    stepFrames(engine, 1.2)
    assert.equal(ctrl.getState(), METAL_CUPBOARD_STATES.CONCEALED)
    ctrl.dispose()
    assert.equal(ctrl.isDisposed, true)
    assert.equal(ctrl.getState(), METAL_CUPBOARD_STATES.IDLE)
    assert.equal(spot.isOccupied, false)
    assert.equal(spot.getDoorOpenProgress(), 0)
    assert.equal(spot.getDoorCutawayOpacity(), 1)
    assert.equal(spot.getColliderSpecs()[0].enabled, true)

    // 18g. Per-instance door material disposal does not affect another cupboard's shared cabinet materials
    const cupA = buildHidingSpotMesh({ id: 'disp-a', type: HIDING_SPOT_TYPES.METAL_CUPBOARD, x: 0, y: 0, z: 0, wallYaw: 0 })
    const cupB = buildHidingSpotMesh({ id: 'disp-b', type: HIDING_SPOT_TYPES.METAL_CUPBOARD, x: 4, y: 0, z: 0, wallYaw: 0 })
    const disposedMats = []
    for (const m of cupA.userData.doorCutawayMaterials) {
      const origDispose = m.dispose.bind(m)
      m.dispose = () => {
        disposedMats.push(m)
        origDispose()
      }
    }
    let sharedBackDisposed = false
    const sharedBackMat = cupA.getObjectByName('locker-back').material
    const origBackDispose = sharedBackMat.dispose.bind(sharedBackMat)
    sharedBackMat.dispose = () => {
      sharedBackDisposed = true
      origBackDispose()
    }
    disposeHidingSpotMesh(cupA)
    sharedBackMat.dispose = origBackDispose
    assert.equal(disposedMats.length, 3, 'All 3 per-instance door materials must be disposed')
    assert.equal(sharedBackDisposed, false, 'Shared cabinet material must NOT be disposed when one cupboard is disposed')
    assert.equal(cupB.getObjectByName('locker-back').material, sharedBackMat)
    disposeHidingSpotMesh(cupB)

    engine.dispose()
  })

  console.log(`\nALL ${passed} METAL CUPBOARD HIDING TESTS PASSED!`)
}

runTests()
