/**
 * Automated Verification Suite for MAZE-HAZARD-AIR-DUCT-001 & 002 (standardized enemy identities):
 * Physical Ventilation Duct Clearing Animation & Controller
 *
 * Covers:
 *  1. Multi-stage VENTILATION_DUCT_COLLAPSE sequence: structural warning
 *     (vibration, sagging ceiling hangers, falling screws/rivets, joint dust),
 *     front hanger separation, C0 gravity drop with zero floor clipping,
 *     damped floor bounce, impact dust & sheared louver/bracket debris.
 *  2. Solid rotated aftermath OBB (`aftermath-duct`) and start eligibility parity
 *     (dormant/warning/active/inside-duct/wall-LOS/out-of-range/hiding).
 *  3. Collision-safe approach stance selection respecting walls, props, and
 *     rotated `aftermath-duct`; clean reject if blocked.
 *  4. Grounded `PlayerAnimator` kinematics across all 6 clearing stages (`approach`,
 *     `brace`, `heave_primary`, `reposition`, `heave_sweep`, `release`) with flat-sole
 *     floor contact, 0 boot clipping, and distinct sheet-metal flange push posture.
 *  5. Static-friction breakaway lag, strict stationary reposition pause, floor-drag
 *     dust active only during slides, staggered corner louver debris sweep, and
 *     continuous physical duct trunk slide to wall/open-flank cleared pose.
 *  6. Live moving OBB collider tracking & atomic completion strictly at
 *     `>= completionProgress` (0.86): collider disables cleanly leaving navigable
 *     corridor, prompt hides, fires 1 completion audio cue + stage cues +
 *     `'Fallen duct moved aside'` subtitle + 4.5m enemy perception sound.
 *  7. Camera mode parity: 1P (arms-only + crouch eye offset -> 0), 3P Follow,
 *     3P Free Look (orbit yaw preserved), mid-clear mode switching, and 3D
 *     two-handed contact alignment across both heaves in 3P and 1P.
 *  8. Mouse-only input discipline: pointer-lock ON, unlocked quick-start via
 *     `viewportPointerCapture`, duplicate left-click reject, right-click no-op, and no `KeyF`.
 *  9. Interruptions & lifecycle cleanup: WASD, sprint, non-fatal damage (zero
 *     invulnerability) with pre-commit visual + collider rollback, post-commit
 *     preservation, fatal damage, pause, level transition, `resetCombat`, `setMaze`,
 *     `dispose`, and shared resource pool preservation.
 * 10. All 4 cardinal orientations (`north`/`south`/`east`/`west`), walled vs open-flank
 *     variants, multi-instance clearing & all 9 peer controllers mutual exclusion.
 */

import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import process from 'node:process'
import * as THREE from 'three'
import { CELL_TYPES } from '../generation/mazeConfig.js'
import {
  HAZARD_TYPES,
  VENTILATION_DUCT_CONSTANTS,
} from '../generation/hazardPlacement.js'
import { moveWithSubsteps } from '../world/gridCollision.js'
import {
  getDynamicCollider,
  registerDynamicCollider,
  unregisterDynamicCollider,
} from '../world/propCollision.js'
import { PLAYER_RADIUS, gridToWorld } from '../world/worldCoords.js'
import {
  computeVentilationDuctClearSlideU,
  getHazardPoolStats,
  updateHazardVisualState,
} from './buildHazards.js'
import { CAMERA_MODES, THIRD_PERSON_CAMERA_MODES } from './CameraRig.js'
import { ENEMY_STATES, ENEMY_TYPES } from './EnemyAgent.js'
import { HAZARD_STATES } from './HazardAgent.js'
import { MazeSceneEngine } from './MazeSceneEngine.js'
import { VENTILATION_DUCT_ANIM_MODES } from './PlayerAnimator.js'
import {
  VENTILATION_DUCT_ANIM_CONFIG,
  computeVentilationDuctClearVisualProgress,
} from './FallingVentilationDuctController.js'
import { WATER_TANK_ANIM_CONFIG } from './FallingWaterTankController.js'
import { SUSPENDED_MACHINERY_ANIM_CONFIG } from './FallingSuspendedMachineryController.js'
import { createViewportPointerController } from './viewportPointerCapture.js'

const W = CELL_TYPES.WALL
const P = CELL_TYPES.PATH
const S = CELL_TYPES.PATH
const E = CELL_TYPES.PATH

function createMockCanvasHost() {
  return {
    clientWidth: 960,
    clientHeight: 540,
    appendChild() {},
    removeChild() {},
  }
}

function createCrossCorridorMaze() {
  const grid = [
    [W, W, W, W, W, W, W, W, W],
    [W, S, P, P, P, P, P, P, W],
    [W, W, W, P, P, W, W, P, W],
    [W, P, P, P, P, P, P, P, W],
    [W, W, W, P, P, W, W, P, W],
    [W, P, P, P, P, P, P, E, W],
    [W, W, W, W, W, W, W, W, W],
  ]
  return {
    rows: grid.length,
    cols: grid[0].length,
    grid,
    start: { row: 1, col: 1 },
    exit: { row: 5, col: 7 },
    seed: 9701,
    level: 30,
    difficulty: 'hard',
    environmentalProps: [],
  }
}

function createStraightCorridorMaze() {
  const grid = [
    [W, W, W],
    [W, S, W],
    [W, P, W],
    [W, P, W],
    [W, P, W],
    [W, E, W],
    [W, W, W],
  ]
  return {
    rows: grid.length,
    cols: grid[0].length,
    grid,
    start: { row: 1, col: 1 },
    exit: { row: 5, col: 1 },
    seed: 9702,
    level: 30,
    difficulty: 'normal',
    environmentalProps: [],
  }
}

function createHeadlessEngine(maze, extraConfig = {}) {
  const mockRenderer = {
    domElement: { style: {} },
    outputColorSpace: null,
    toneMapping: null,
    toneMappingExposure: 1,
    setPixelRatio: () => {},
    setSize: () => {},
    render: () => {},
    dispose: () => {},
    getContext: () => null,
  }
  const engine = new MazeSceneEngine(createMockCanvasHost(), {
    createRenderer: () => mockRenderer,
    skipSpawnSequence: true,
    skipExtractionSequence: true,
    initialHealth: 100,
    maxHealth: 100,
    enemies: { autoSpawn: false },
    collectibles: { count: 0 },
    hazards: { count: 0 },
    hidingSpots: { count: 0 },
    props: { enabled: false },
    ...extraConfig,
  })
  engine.setMaze(maze)
  engine.cancelSpawnSequence?.({ syncYaw: false })
  engine.hazardManager.clear()
  engine.hidingSpotManager?.clear?.()
  engine.syncHazardColliders({ allowPushOut: false })
  engine._syncHidingSpotColliders?.()
  return engine
}

function spawnDuct(engine, row, col, dropSide = 'south', overrides = {}) {
  const maze = engine._currentMaze
  const spec = {
    id: overrides.id || `vd-${row}-${col}-${dropSide}`,
    type: HAZARD_TYPES.VENTILATION_DUCT_COLLAPSE,
    row,
    col,
    dropSide,
    ...overrides,
  }
  const agent = engine.hazardManager.addHazard(spec, maze)
  engine.syncHazardColliders({ allowPushOut: false })
  return agent
}

function forceDuctCollapsed(engine, haz) {
  haz.state = HAZARD_STATES.DISABLED
  haz.isPermanentlyCollapsed = true
  haz.isDisabled = true
  haz._syncColliderStates(1)
  if (haz.getMesh()) {
    updateHazardVisualState(haz.getMesh(), HAZARD_STATES.DISABLED, 1)
  }
  engine.syncHazardColliders({ allowPushOut: false })
}

function positionPlayer(engine, x, z, yaw = 0, pitch = -0.28) {
  engine.setPlayerWorldPosition(x, 0, z, { immediate: true })
  if (engine._playerGroup) {
    engine._playerGroup.position.set(x, 0, z)
    engine._playerGroup.rotation.y = yaw
  }
  if (engine.cameraRig) {
    engine.cameraRig.setLookDirection(yaw, pitch)
    engine.cameraRig.setCharacterYaw?.(yaw)
    engine.cameraRig.update(0, { immediate: true })
  }
  if (engine.camera) {
    engine.camera.updateMatrixWorld(true)
  }
  engine._notifyStealthChange(true)
}

function stepFrames(engine, totalSec, dt = 1 / 60) {
  const steps = Math.max(1, Math.round(totalSec / dt))
  for (let i = 0; i < steps; i += 1) {
    engine.stepFrame(dt, { render: false })
  }
}

function stepUntilProgress(engine, targetProgress, dt = 1 / 60, maxSteps = 260) {
  const ctrl = engine.getVentilationDuctController()
  for (let i = 0; i < maxSteps; i += 1) {
    if (!ctrl.isActive() || ctrl.getInteractionSnapshot().progress >= targetProgress) {
      return ctrl.getInteractionSnapshot().progress
    }
    engine.stepFrame(dt, { render: false })
  }
  return ctrl.getInteractionSnapshot().progress
}

function getPlayerMinBootY(engine) {
  const playerGroup = engine._playerGroup
  assert(playerGroup, 'playerGroup must exist')
  playerGroup.updateMatrixWorld(true)
  const leftBoot = playerGroup.getObjectByName('maze-player-boot-left')
  const rightBoot = playerGroup.getObjectByName('maze-player-boot-right')
  const box = new THREE.Box3()
  let minY = Infinity
  if (leftBoot) {
    box.setFromObject(leftBoot)
    minY = Math.min(minY, box.min.y)
  }
  if (rightBoot) {
    box.setFromObject(rightBoot)
    minY = Math.min(minY, box.min.y)
  }
  assert(Number.isFinite(minY), 'Player boot meshes must exist for floor grounding verification')
  return minY
}

function computeSafeStandBesideDuct(haz, engine) {
  const maze = engine._currentMaze
  const origin = haz.cellWorldPos || gridToWorld(haz.row, haz.col, maze)
  const yaw = Number.isFinite(haz.ductYaw) ? haz.ductYaw : 0
  const cos = Math.cos(yaw)
  const sin = Math.sin(yaw)
  const sSign = Number.isFinite(haz.sideSign) && haz.sideSign !== 0 ? Math.sign(haz.sideSign) : 1
  const candidates = [
    { lx: -sSign * 0.25, lz: VENTILATION_DUCT_CONSTANTS.fallenLocalZ },
    { lx: -sSign * 0.48, lz: VENTILATION_DUCT_CONSTANTS.fallenLocalZ },
    { lx: sSign * VENTILATION_DUCT_CONSTANTS.fallenLocalX, lz: VENTILATION_DUCT_CONSTANTS.fallenLocalZ - 1.38 },
    { lx: sSign * VENTILATION_DUCT_CONSTANTS.fallenLocalX, lz: VENTILATION_DUCT_CONSTANTS.fallenLocalZ + 1.38 },
    { lx: -sSign * 0.52, lz: 0.2 },
  ]
  for (const c of candidates) {
    const wx = origin.x + c.lx * cos + c.lz * sin
    const wz = origin.z - c.lx * sin + c.lz * cos
    const res = moveWithSubsteps(wx, wz, 0, 0, maze, {
      radius: PLAYER_RADIUS,
      propColliders: engine._propCollisionIndex,
    })
    if (Math.hypot(res.x - wx, res.z - wz) < 0.08) {
      return { x: wx, z: wz }
    }
  }
  throw new Error('Could not find collision-safe stand beside fallen ventilation duct')
}

const _invMat = new THREE.Matrix4()
const _localHandPt = new THREE.Vector3()
function getRotatedDuctObbSignedDistance(ductBodyGroup, worldPoint) {
  _invMat.copy(ductBodyGroup.matrixWorld).invert()
  _localHandPt.copy(worldPoint).applyMatrix4(_invMat)
  const dx = Math.max(0, Math.abs(_localHandPt.x) - 0.36)
  const dy = Math.max(0, Math.abs(_localHandPt.y) - 0.17)
  const dz = Math.max(0, Math.abs(_localHandPt.z) - 0.90)
  const outside = Math.hypot(dx, dy, dz)
  if (outside > 0) return outside
  return -Math.min(
    0.36 - Math.abs(_localHandPt.x),
    0.17 - Math.abs(_localHandPt.y),
    0.90 - Math.abs(_localHandPt.z)
  )
}

function createFakeEnemy(engine, row = 3, col = 6, yaw = Math.PI, patrolRoute = [{ row, col }]) {
  return engine.spawnEnemy({
    id: 'listener-enemy',
    type: ENEMY_TYPES.WRAITH,
    spawnCell: { row, col },
    yaw,
    patrolRoute,
  })
}

export function runVentilationDuctTests() {
  // ==========================================================================
  // Group 1: Realistic Multi-Stage Collapse Physics, Dust/Screws/Debris & Aftermath
  // ==========================================================================
  console.log('Group 1: Ventilation Duct multi-stage collapse sequence, C0 continuity, zero clipping & aftermath...')
  {
    const maze = createStraightCorridorMaze()
    const engine = createHeadlessEngine(maze)
    const haz = spawnDuct(engine, 3, 1, 'south', { sideSign: 1 })
    const mesh = haz.getMesh()
    const data = mesh.userData
    const cellCenter = gridToWorld(3, 1, maze)

    assert.equal(haz.getState(), HAZARD_STATES.DORMANT)
    assert.equal(data.warnScrewGroup.visible, false)
    assert.equal(data.warnDustGroup.visible, false)
    assert.equal(data.ductDebrisGroup.visible, false)
    assert.equal(data.ductImpactDustGroup.visible, false)

    // Trigger into warning phase
    haz.update(0.05, {
      playerWorldPos: { x: cellCenter.x, y: 0, z: cellCenter.z },
      playerGridCell: { row: 3, col: 1 },
    })
    assert.equal(haz.getState(), HAZARD_STATES.WARNING)

    // Sample warning screws, ceiling dust, hanger bend, and C0 continuity
    let prevSagRx = data.ductPivotGroup.rotation.x
    let maxWarnDeltaRx = 0
    let warnDustObserved = false
    let warnScrewsObserved = false
    let hangerStrained = false
    let prematureImpactDust = false
    for (let i = 0; i < 20; i += 1) {
      haz.update(0.05, { playerWorldPos: { x: 0, y: 0, z: -10 }, playerGridCell: { row: 1, col: 1 } })
      const curSagRx = data.ductPivotGroup.rotation.x
      maxWarnDeltaRx = Math.max(maxWarnDeltaRx, Math.abs(curSagRx - prevSagRx))
      prevSagRx = curSagRx
      if (data.warnDustGroup.visible && data.warnDustMat.opacity > 0.04) warnDustObserved = true
      if (data.ductImpactDustGroup.visible) prematureImpactDust = true
      if (data.warnScrewGroup.visible) warnScrewsObserved = true
      if (Math.abs(data.frontHangerGroup.rotation.x) > 0.01) hangerStrained = true
    }
    assert(maxWarnDeltaRx < 0.08, `Warning sag stayed C0 continuous (max dRx=${maxWarnDeltaRx})`)
    assert(warnDustObserved, 'Structural warning sheds visible ceiling/joint dust')
    assert(!prematureImpactDust, 'Impact dust remains hidden during pre-collapse warning')
    assert(warnScrewsObserved, 'Structural warning drops loose sheet-metal screws/rivets')
    assert(hangerStrained, 'Front trapeze hanger strains before failure')

    // Advance across warning -> active collapse
    for (let i = 0; i < 60 && haz.getState() === HAZARD_STATES.WARNING; i += 1) {
      haz.update(0.05, { playerWorldPos: { x: 0, y: 0, z: -10 }, playerGridCell: { row: 1, col: 1 } })
    }
    assert.equal(haz.getState(), HAZARD_STATES.ACTIVE)

    const ductBox = new THREE.Box3()
    let minDuctY = Infinity
    let maxDropStepY = 0
    let prevActiveY = data.ductBodyGroup.position.y
    let impactDustObserved = false
    let debrisAppeared = false

    while (haz.getState() === HAZARD_STATES.ACTIVE) {
      haz.update(0.025, { playerWorldPos: { x: 0, y: 0, z: -10 }, playerGridCell: { row: 1, col: 1 } })
      mesh.updateMatrixWorld(true)
      ductBox.setFromObject(data.ductBodyGroup)
      minDuctY = Math.min(minDuctY, ductBox.min.y)
      const curY = data.ductBodyGroup.position.y
      maxDropStepY = Math.max(maxDropStepY, Math.abs(curY - prevActiveY))
      prevActiveY = curY
      if (data.ductImpactDustGroup.visible && data.ductImpactDustMat.opacity > 0.1) {
        impactDustObserved = true
      }
      if (data.ductDebrisGroup.visible) debrisAppeared = true
    }

    assert.equal(haz.getState(), HAZARD_STATES.DISABLED)
    assert.equal(haz.isPermanentlyCollapsed, true)
    assert(minDuctY >= -0.005, `Duct trunk never clips below floor during collapse/bounce (minY=${minDuctY.toFixed(4)})`)
    assert(maxDropStepY < 0.45, `Duct fall maintains reasonable step continuity (max dY=${maxDropStepY.toFixed(3)})`)
    assert(impactDustObserved, 'Floor impact produces billowing dust cloud')
    assert(debrisAppeared, 'Floor impact scatters sheared louver/bracket debris around duct')

    engine.dispose()
  }

  // ==========================================================================
  // Group 2: Aftermath OBB Blockage, Prompts & Start Eligibility Parity
  // ==========================================================================
  console.log('Group 2: Rotated aftermath-duct OBB blockage, crosshair prompt & start eligibility parity...')
  {
    const maze = createStraightCorridorMaze()
    const engine = createHeadlessEngine(maze)
    const haz = spawnDuct(engine, 3, 1, 'south', { sideSign: 1 })
    const colId = `${haz.id}:aftermath-duct`
    const origin = gridToWorld(3, 1, maze)

    // Unavailable while dormant
    positionPlayer(engine, origin.x, origin.z - 0.5, 0)
    assert.equal(engine.getNearbyInteractable(), null, 'No Move Fallen Duct prompt while overhead/dormant')
    assert.equal(engine.getVentilationDuctController().canStartClear(haz), false)

    // Unavailable while warning or active
    haz.state = HAZARD_STATES.WARNING
    assert.equal(engine.getVentilationDuctController().canStartClear(haz), false)
    haz.state = HAZARD_STATES.ACTIVE
    haz.timer = 0.25
    assert.equal(engine.getVentilationDuctController().canStartClear(haz), false)

    // Collapse permanently
    forceDuctCollapsed(engine, haz)
    const col = getDynamicCollider(engine._propCollisionIndex, colId)
    assert(col && col.enabled === true && col.traversable === false, 'aftermath-duct collider is solid after collapse')

    // Prompt surfaces when standing safely nearby
    const safeStand = computeSafeStandBesideDuct(haz, engine)
    positionPlayer(engine, safeStand.x, safeStand.z, 0)
    const nearby = engine.getNearbyInteractable()
    assert(nearby && nearby.kind === 'hazard' && nearby.id === haz.id)
    assert.equal(nearby.label, 'Move Fallen Duct')
    assert.equal(nearby.shortLabel, 'Move')
    assert.equal(haz.getInteractableDescriptor(engine.getPlayerWorldPosition())?.action, 'clear_duct')

    // Reject if out of reach (> 2.25m)
    assert.equal(
      engine.getVentilationDuctController().canStartClear(haz, {
        playerWorldPos: { x: safeStand.x, y: 0, z: safeStand.z - 4.0 },
      }),
      false,
      'Rejects clearing when out of interaction reach'
    )

    // Reject if player is standing inside fallen duct OBB
    const insideRes = engine.getVentilationDuctController().canStartClear(haz, {
      playerWorldPos: { ...haz.fallenDuctWorldPos },
    })
    assert.equal(insideRes, false, 'Rejects clearing from inside fallen duct OBB')

    // Reject if LOS blocked by maze wall
    const crossMaze = createCrossCorridorMaze()
    const wallEngine = createHeadlessEngine(crossMaze)
    const wallHaz = spawnDuct(wallEngine, 1, 3, 'east', { sideSign: 1 })
    forceDuctCollapsed(wallEngine, wallHaz)
    const behindWallCell = gridToWorld(3, 1, crossMaze)
    assert.equal(
      wallEngine.getVentilationDuctController().canStartClear(wallHaz, {
        playerWorldPos: { x: behindWallCell.x, y: 0, z: behindWallCell.z },
      }),
      false,
      'Rejects clearing through solid maze walls'
    )
    wallEngine.dispose()

    // Reject if player is hiding
    engine.hidingSpotManager.isPlayerHiding = () => true
    assert.equal(engine.getVentilationDuctController().canStartClear(haz), false, 'Rejects clearing while hiding')
    engine.hidingSpotManager.isPlayerHiding = () => false

    engine.dispose()
  }

  // ==========================================================================
  // Group 3: Collision-Safe Approach Stance & Blocked Approach Rejection
  // ==========================================================================
  console.log('Group 3: Collision-safe approach stance selection & prop/OBB blocked rejection...')
  {
    const maze = createStraightCorridorMaze()
    const engine = createHeadlessEngine(maze)
    const haz = spawnDuct(engine, 3, 1, 'south', { sideSign: 1 })
    forceDuctCollapsed(engine, haz)
    const ctrl = engine.getVentilationDuctController()

    const stand = computeSafeStandBesideDuct(haz, engine)
    positionPlayer(engine, stand.x, stand.z, 0)
    const plan = ctrl._resolveSafeApproachTarget(haz, engine.getPlayerWorldPosition())
    assert(plan && Number.isFinite(plan.x) && Number.isFinite(plan.z), 'Finds safe approach stance beside fallen duct')
    assert.equal(
      ctrl._isPositionSafeFromDuct(haz, plan.x, plan.z, PLAYER_RADIUS),
      true,
      'Approach stance stays outside aftermath-duct OBB'
    )

    // Box in all approach candidates around fallen duct -> clean rejection
    const origin = gridToWorld(3, 1, maze)
    const blockerIds = []
    const blockerOffsets = [
      { dx: -0.65, dz: 0.62 },
      { dx: -1.1, dz: 0.62 },
      { dx: 1.1, dz: 1.85 },
      { dx: 1.1, dz: -0.6 },
      { dx: 0.0, dz: 1.85 },
      { dx: 0.0, dz: -0.6 },
    ]
    for (let i = 0; i < blockerOffsets.length; i += 1) {
      const id = `test-duct-blocker-${i}`
      blockerIds.push(id)
      registerDynamicCollider(engine._propCollisionIndex, {
        id,
        kind: 'box',
        cx: origin.x + blockerOffsets[i].dx,
        cz: origin.z + blockerOffsets[i].dz,
        halfW: 0.72,
        halfD: 0.72,
        enabled: true,
        traversable: false,
        stepHeight: 0,
      })
    }

    const blockedRes = ctrl.tryStartClear(haz)
    assert.equal(blockedRes.handled, false, 'Cleanly rejects start if all safe approach stances are blocked')
    assert.equal(ctrl.isActive(), false)

    for (const id of blockerIds) {
      unregisterDynamicCollider(engine._propCollisionIndex, id)
    }
    engine.dispose()
  }

  // ==========================================================================
  // Group 4: Grounded 6-Stage PlayerAnimator Kinematics, Distinct Curve & Zero Clipping
  // ==========================================================================
  console.log('Group 4: Grounded 6-stage PlayerAnimator kinematics, flat-sole floor contact & distinct curve...')
  {
    // Verify duct controller & curve parameters differ from Water Tank and Suspended Machinery
    assert(
      VENTILATION_DUCT_ANIM_CONFIG.clearDurationSec !== WATER_TANK_ANIM_CONFIG.clearDurationSec &&
        VENTILATION_DUCT_ANIM_CONFIG.clearDurationSec !== SUSPENDED_MACHINERY_ANIM_CONFIG.clearDurationSec,
      'Ventilation duct uses its own distinct timing rather than copying tank/machinery timings'
    )
    assert(
      Math.abs(
        computeVentilationDuctClearVisualProgress(0.32) -
          computeVentilationDuctClearSlideU(computeVentilationDuctClearVisualProgress(0.32))
      ) > 0.02,
      'Duct visual slide incorporates sheet-metal breakaway resistance nonlinearity'
    )

    const maze = createStraightCorridorMaze()
    const engine = createHeadlessEngine(maze, {
      initialCameraMode: CAMERA_MODES.THIRD_PERSON,
    })
    const haz = spawnDuct(engine, 3, 1, 'south', { sideSign: 1 })
    forceDuctCollapsed(engine, haz)

    const stand = computeSafeStandBesideDuct(haz, engine)
    positionPlayer(engine, stand.x, stand.z, 0)

    const startRes = engine.handlePrimaryAction()
    assert.equal(startRes.handled, true)
    assert.equal(startRes.action, 'clear_duct')
    assert.equal(startRes.isClearing, true)

    const ctrl = engine.getVentilationDuctController()
    const phasesSeen = new Set()
    let minBootY = Infinity
    let maxBootY = -Infinity
    let maxCrouchSeen = 0
    let maxGripSeen = 0
    let maxHeaveSeen = 0
    let maxShiftTurnSeen = 0
    let maxSweepSeen = 0
    let minHipDelta = Infinity
    let shoulderYawMax = 0

    while (ctrl.isActive()) {
      engine.stepFrame(1 / 60, { render: false })
      const payload = ctrl.getAnimatorPayload()
      if (payload) phasesSeen.add(payload.phase)

      const ductState = engine._playerAnimator.getVentilationDuctState()
      maxCrouchSeen = Math.max(maxCrouchSeen, ductState.ventilationDuctCrouch)
      maxGripSeen = Math.max(maxGripSeen, ductState.ventilationDuctGrip)
      maxHeaveSeen = Math.max(maxHeaveSeen, ductState.ventilationDuctHeave)
      maxShiftTurnSeen = Math.max(maxShiftTurnSeen, Math.abs(ductState.ventilationDuctShiftTurn))
      maxSweepSeen = Math.max(maxSweepSeen, Math.abs(ductState.ventilationDuctSweepWave))

      const rig = engine._playerGroup?.userData?.rig
      if (rig?.pelvisPivot) {
        const restPelvisY = Number.isFinite(rig.restPose?.pelvisY) ? rig.restPose.pelvisY : 0.92
        minHipDelta = Math.min(minHipDelta, rig.pelvisPivot.position.y - restPelvisY)
      }
      const spine = rig?.spinePivot || rig?.upperBodyPivot
      if (spine) {
        shoulderYawMax = Math.max(shoulderYawMax, Math.abs(spine.rotation.y))
      }

      const bootY = getPlayerMinBootY(engine)
      minBootY = Math.min(minBootY, bootY)
      maxBootY = Math.max(maxBootY, bootY)
    }

    for (const reqPhase of ['approach', 'brace', 'heave_primary', 'reposition', 'heave_sweep', 'release']) {
      assert(phasesSeen.has(reqPhase), `Observed clearing animation phase "${reqPhase}"`)
    }
    assert(minBootY >= -0.015, `Boots remain grounded with zero floor penetration (minBootY=${minBootY.toFixed(4)})`)
    assert(maxBootY <= 0.045, `Boots stay planted without floating (maxBootY=${maxBootY.toFixed(4)})`)
    assert(maxCrouchSeen > 0.85, `Athletic knee bend crouch engaged (crouch=${maxCrouchSeen.toFixed(2)})`)
    assert(minHipDelta < -0.14, `Pelvis/hips drop substantially for low duct flange push (minHipDelta=${minHipDelta.toFixed(3)})`)
    assert(maxGripSeen > 0.9, 'Two-handed sheet-metal flange grip locks in cleanly')
    assert(maxHeaveSeen > 0.85, 'Heavy heave effort engages across legs, hips, torso, and shoulders')
    assert(shoulderYawMax > 0.08, `Spine/shoulders visibly twist into lateral duct shove (yaw=${shoulderYawMax.toFixed(3)})`)
    assert(maxShiftTurnSeen > 0.25, `Meaningful weight-transfer reposition phase observed (shiftTurn=${maxShiftTurnSeen.toFixed(3)})`)
    assert(maxSweepSeen > 0.65, `Secondary wall-flush drive & debris sweep observed (sweep=${maxSweepSeen.toFixed(3)})`)
    assert.equal(engine._playerAnimator.getVentilationDuctState().ventilationDuctMode, VENTILATION_DUCT_ANIM_MODES.NONE)

    engine.dispose()
  }

  // ==========================================================================
  // Group 5: Live Moving OBB Collider Tracking, Atomic 0.86 Commit, Audio, Subtitle & 4.5m Sound
  // ==========================================================================
  console.log('Group 5: Live moving OBB collider before 0.86, atomic commit, audio/subtitle & 4.5m enemy perception...')
  {
    const maze = createCrossCorridorMaze()
    const engine = createHeadlessEngine(maze)
    const haz = spawnDuct(engine, 3, 2, 'east', { sideSign: 1, hasSideWall: true })
    forceDuctCollapsed(engine, haz)
    const colId = `${haz.id}:aftermath-duct`
    const enemy = createFakeEnemy(engine, 3, 3, 0, [{ row: 3, col: 3 }])

    const audioCues = []
    const stageCues = []
    const origOnHazardInteraction = engine.audioEngine?.onHazardInteraction?.bind(engine.audioEngine)
    const origOnDuctStage = engine.audioEngine?.onDuctClearingStage?.bind(engine.audioEngine)
    if (engine.audioEngine) {
      engine.audioEngine.onHazardInteraction = (action, type, anchor) => {
        audioCues.push({ action, type, anchor })
        return origOnHazardInteraction?.(action, type, anchor)
      }
      engine.audioEngine.onDuctClearingStage = (stage, worldPos) => {
        stageCues.push(stage)
        return origOnDuctStage?.(stage, worldPos)
      }
    }
    const subtitles = []
    engine.audioEngine?.setAudioOptions?.({ subtitles: true })
    engine.audioEngine?.subscribeSubtitles?.((entry) => {
      if (entry?.text) subtitles.push(entry.text)
    })

    const stand = computeSafeStandBesideDuct(haz, engine)
    positionPlayer(engine, stand.x, stand.z, 0)

    const colStart = getDynamicCollider(engine._propCollisionIndex, colId)
    const initCx = colStart.cx
    const initCz = colStart.cz

    engine.handlePrimaryAction()

    // Before completionProgress (0.86), collider remains enabled AND dynamically tracks moving duct!
    stepUntilProgress(engine, 0.72)
    assert.equal(haz.isAftermathCleared, false)
    const colMid = getDynamicCollider(engine._propCollisionIndex, colId)
    assert.equal(colMid?.enabled, true, 'aftermath-duct collider remains solid prior to commit threshold')
    const colMoveDist = Math.hypot(colMid.cx - initCx, colMid.cz - initCz)
    assert(
      colMoveDist > 0.15,
      `Live collider dynamically tracks moving duct mid-clear (moved=${colMoveDist.toFixed(3)}m)`
    )
    assert.equal(audioCues.length, 0, 'Completion audio cue must NOT fire prematurely before commit')
    assert(stageCues.includes('brace') && stageCues.includes('scrape_primary'), 'Spatial brace & primary scrape stage cues trigger during push')

    // Step slightly past completionProgress (0.86)
    stepUntilProgress(engine, VENTILATION_DUCT_ANIM_CONFIG.completionProgress + 0.01)
    assert.equal(haz.isAftermathCleared, true, 'Duct marks cleared at >= completionProgress (0.86)')
    assert.equal(
      getDynamicCollider(engine._propCollisionIndex, colId)?.enabled,
      false,
      'Collider disables cleanly on commit leaving zero invisible obstructions'
    )
    assert.equal(engine.getNearbyInteractable(), null, 'Prompt hides immediately on commit')
    assert.equal(audioCues.length, 1)
    assert.equal(audioCues[0].action, 'clear_duct')
    assert(stageCues.includes('scrape_sweep'), 'Secondary scrape stage cue triggers cleanly')
    assert(
      subtitles.includes('Fallen duct moved aside'),
      `Emits "Fallen duct moved aside" subtitle (got: ${JSON.stringify(subtitles)})`
    )
    assert(engine._soundEvent && engine._soundEvent.range === 4.5, 'Emits 4.5m clearing sound')

    // Step one frame for enemy perception response
    engine.stepFrame(1 / 60, { render: false })
    assert(
      enemy.state === ENEMY_STATES.INVESTIGATE || enemy.state === ENEMY_STATES.CHASE,
      `Nearby enemy reacts to 4.5m clearing sound (state=${enemy.state})`
    )

    // Finish release phase & verify final wall-flush pose, floor contact, debris & corridor navigability
    stepFrames(engine, 0.5, 1 / 60)
    const data = haz.getMesh().userData
    assert(Math.abs(data.ductBodyGroup.position.x - data.clearedLocalX) < 1e-4)
    assert(
      Math.abs(
        data.ductPivotGroup.position.z + data.ductBodyGroup.position.z - data.clearedLocalZ
      ) < 1e-4
    )
    haz.getMesh().updateMatrixWorld(true)
    const ductBox = new THREE.Box3().setFromObject(data.ductBodyGroup)
    assert(ductBox.min.y >= -0.005, 'Cleared duct rests cleanly on floor')

    for (let i = 0; i < data.ductDebrisMeshes.length; i += 1) {
      const frag = data.ductDebrisMeshes[i]
      const dc = data.ductDebrisConfigs[i]
      assert(Math.abs(frag.position.x - dc.clearX) < 0.01 && Math.abs(frag.position.z - dc.clearZ) < 0.01)
    }

    // Verify corridor through old crash footprint is now physically navigable
    const oldCenter = haz.fallenDuctWorldPos
    const walkCleared = moveWithSubsteps(
      stand.x,
      stand.z,
      oldCenter.x - stand.x,
      oldCenter.z - stand.z,
      maze,
      { radius: PLAYER_RADIUS, propColliders: engine._propCollisionIndex }
    )
    assert(
      Math.hypot(walkCleared.x - oldCenter.x, walkCleared.z - oldCenter.z) < 0.08,
      'Corridor through prior duct crash footprint has zero invisible lingering collider'
    )

    engine.dispose()
  }

  // ==========================================================================
  // Group 6: Camera Modes (1P, 3P Follow, 3P Free Look) & Mid-Clear Switching
  // ==========================================================================
  console.log('Group 6: Camera modes (1P arms-only/eye crouch, 3P Follow, 3P Free Look) & switching...')
  {
    const maze = createStraightCorridorMaze()
    const engine = createHeadlessEngine(maze, {
      initialCameraMode: CAMERA_MODES.FIRST_PERSON,
    })
    const haz = spawnDuct(engine, 3, 1, 'south', { sideSign: 1 })
    forceDuctCollapsed(engine, haz)
    const safeStand = computeSafeStandBesideDuct(haz, engine)
    positionPlayer(engine, safeStand.x, safeStand.z, 0)

    const rig = engine._playerGroup.userData.rig
    const headMesh = rig.headMesh
    const leftArmMesh = rig.leftArmPivot?.children?.[0] || rig.leftShoulderPivot?.children?.[0]

    engine.handlePrimaryAction()
    stepUntilProgress(engine, 0.35)

    // 1P arms-only visibility + crouched eye offset
    assert.equal(engine._playerGroup.visible, true)
    if (headMesh) assert.equal(headMesh.visible, false, '1P hides head mesh during clearing')
    if (leftArmMesh) assert.equal(leftArmMesh.visible, true, '1P shows player arms during clearing')
    const fpEyeOffset = engine.getVentilationDuctController().getFirstPersonEyeOffsetY()
    assert(fpEyeOffset < -0.22, `1P eye lowers deeply for low duct push (offset=${fpEyeOffset.toFixed(3)})`)

    // Switch mid-clear to 3P Follow, then 3P Free Look with custom orbit yaw
    engine.setCameraMode(CAMERA_MODES.THIRD_PERSON)
    if (headMesh) assert.equal(headMesh.visible, true, '3P restores full character visibility mid-clear')
    engine.setThirdPersonCameraMode(THIRD_PERSON_CAMERA_MODES.FREE_LOOK)
    engine.cameraRig.setLookDirection(1.35, -0.3)
    stepFrames(engine, 0.3, 1 / 60)
    const lookAfter = engine.cameraRig.getCameraLookDirection()
    assert(
      Math.abs(lookAfter.yaw - 1.35) < 0.05,
      `3P Free Look camera orbit yaw preserved during duct clearing (yaw=${lookAfter.yaw.toFixed(3)})`
    )

    // Complete back in 1P and check eye offset returns cleanly to 0
    engine.setCameraMode(CAMERA_MODES.FIRST_PERSON)
    stepFrames(engine, 2.5, 1 / 60)
    assert.equal(engine.getVentilationDuctController().getFirstPersonEyeOffsetY(), 0)

    engine.dispose()
  }

  // ==========================================================================
  // Group 7: Mouse-Only Input (Pointer Lock ON/OFF, Dup Reject, Right-Click No-Op, No KeyF)
  // ==========================================================================
  console.log('Group 7: Mouse-only input discipline, unlocked quick-start, duplicate reject & no KeyF...')
  {
    const maze = createStraightCorridorMaze()
    const engine = createHeadlessEngine(maze)
    const haz = spawnDuct(engine, 3, 1, 'south', { sideSign: 1 })
    forceDuctCollapsed(engine, haz)
    const safeStand = computeSafeStandBesideDuct(haz, engine)
    const ductAnchor = haz.getInteractionAnchor()
    const aimYaw = Math.atan2(-(ductAnchor.x - safeStand.x), -(ductAnchor.z - safeStand.z))
    positionPlayer(engine, safeStand.x, safeStand.z, aimYaw, -0.28)

    // Right-click must NOT start clearing
    assert.equal(engine.handleSecondaryAction().handled, false, 'Right-click is a clean no-op')

    // Unlocked pointer-capture quick-start with >6px drag jitter should trigger clearing on pointerdown
    const canvasHost = createMockCanvasHost()
    canvasHost.getBoundingClientRect = () => ({ left: 0, top: 0, width: 960, height: 540 })
    const ptrCtrl = createViewportPointerController({
      canvasHost,
      getEngine: () => engine,
      getLatestProps: () => ({ controlsEnabled: true }),
    })
    const proj = new THREE.Vector3(ductAnchor.x, 0.24, ductAnchor.z).project(engine.camera)
    const clientX = (proj.x * 0.5 + 0.5) * 960
    const clientY = (-proj.y * 0.5 + 0.5) * 540

    ptrCtrl.handlePointerDown({ button: 0, clientX, clientY, pointerId: 1, pointerType: 'mouse', target: canvasHost })
    ptrCtrl.handlePointerMove({ clientX: clientX + 12, clientY: clientY + 12, pointerId: 1, pointerType: 'mouse' })
    ptrCtrl.handlePointerUp({ button: 0, clientX: clientX + 12, clientY: clientY + 12, pointerId: 1, pointerType: 'mouse' })

    assert.equal(engine.isClearingVentilationDuct(), true, 'Unlocked quick-start starts clearing immediately on duct click')

    // Duplicate left-click rejected while active
    const dupRes = engine.handlePrimaryAction()
    assert.equal(dupRes.handled, false)
    assert.equal(dupRes.reason, 'already_handling')

    // Right-click during active clearing is a clean no-op
    assert.equal(engine.handleSecondaryAction().handled, false)

    // Verify no KeyF interaction handler was added in FallingVentilationDuctController or MazeSceneEngine
    const __filename = fileURLToPath(import.meta.url)
    const __dirname = path.dirname(__filename)
    const ctrlSrc = fs.readFileSync(path.join(__dirname, 'FallingVentilationDuctController.js'), 'utf8')
    const engineSrc = fs.readFileSync(path.join(__dirname, 'MazeSceneEngine.js'), 'utf8')
    assert.equal(/\bKeyF\b/.test(ctrlSrc), false, 'FallingVentilationDuctController does not reference KeyF')
    assert.equal(
      /ventilationDuctController.*KeyF|KeyF.*ventilationDuctController/s.test(engineSrc),
      false,
      'MazeSceneEngine does not bind KeyF to ventilation duct controller'
    )

    ptrCtrl.detach?.()
    engine.dispose()
  }

  // ==========================================================================
  // Group 8: Interruptions (WASD, Sprint, Damage, Fatal, Pause, Reset, SetMaze, Dispose, Pools)
  // ==========================================================================
  console.log('Group 8: Interruptions, pre-commit visual/collider rollback, lifecycle resets & pool preservation...')
  {
    const maze = createStraightCorridorMaze()
    const engine = createHeadlessEngine(maze)
    const haz = spawnDuct(engine, 3, 1, 'south', { sideSign: 1 })
    forceDuctCollapsed(engine, haz)
    const safeStand = computeSafeStandBesideDuct(haz, engine)
    const data = haz.getMesh().userData
    const colId = `${haz.id}:aftermath-duct`
    const origCol = getDynamicCollider(engine._propCollisionIndex, colId)
    const origCx = origCol.cx
    const origCz = origCol.cz

    // 8a. WASD interruption pre-commit reverts both visuals AND moved collider!
    positionPlayer(engine, safeStand.x, safeStand.z, 0)
    engine.handlePrimaryAction()
    stepUntilProgress(engine, 0.55)
    engine.stepMovement({ forwardAxis: 1, strafeAxis: 0, sprint: false }, 1 / 60)
    assert.equal(engine.isClearingVentilationDuct(), false, 'WASD interrupts active duct clearing')
    assert.equal(haz.isAftermathCleared, false)
    const revertedCol = getDynamicCollider(engine._propCollisionIndex, colId)
    assert.equal(revertedCol?.enabled, true)
    assert(
      Math.hypot(revertedCol.cx - origCx, revertedCol.cz - origCz) < 1e-4,
      'Interrupted pre-commit reverts moved aftermath-duct collider back to fallen pose'
    )
    assert(
      Math.abs(data.ductBodyGroup.position.x - data.fallenLocalX) < 1e-4,
      'Interrupted pre-commit duct visuals revert cleanly'
    )

    // 8b. Sprint input interruption
    positionPlayer(engine, safeStand.x, safeStand.z, 0)
    engine.handlePrimaryAction()
    stepUntilProgress(engine, 0.35)
    engine.stepMovement({ forwardAxis: 0, strafeAxis: 0, sprint: true }, 1 / 60)
    assert.equal(engine.isClearingVentilationDuct(), false, 'Sprint interrupts active duct clearing')

    // 8c. Non-fatal damage (zero invulnerability)
    positionPlayer(engine, safeStand.x, safeStand.z, 0)
    engine.handlePrimaryAction()
    stepUntilProgress(engine, 0.5)
    const dmgOk = engine.applyDamage(25, { hazardType: 'test' })
    assert.equal(dmgOk, true, 'Player is NOT invulnerable during duct clearing')
    assert.equal(engine.health, 75)
    assert.equal(engine.isClearingVentilationDuct(), false)
    assert.equal(
      engine._playerAnimator.getVentilationDuctState().ventilationDuctMode,
      VENTILATION_DUCT_ANIM_MODES.NONE
    )

    // 8d. Pause interruption
    positionPlayer(engine, safeStand.x, safeStand.z, 0)
    engine.handlePrimaryAction()
    stepUntilProgress(engine, 0.4)
    engine.setPaused(true)
    assert.equal(engine.isClearingVentilationDuct(), false)
    engine.setPaused(false)

    // 8e. Fatal damage resets cleanly
    positionPlayer(engine, safeStand.x, safeStand.z, 0)
    engine.handlePrimaryAction()
    stepUntilProgress(engine, 0.4)
    engine.applyDamage(200, { hazardType: 'test_fatal' })
    assert.equal(engine.isGameOver, true)
    assert.equal(engine.isClearingVentilationDuct(), false)

    // 8f. resetCombat, setMaze, dispose, and shared pools check
    engine.resetCombat()
    assert.equal(engine.health, 100)
    assert.equal(haz.getState(), HAZARD_STATES.DORMANT)

    const poolsBefore = getHazardPoolStats()
    const vdPool1 = spawnDuct(engine, 2, 1, 'south', { id: 'vd-pool-1', sideSign: 1 })
    const vdPool2 = spawnDuct(engine, 4, 1, 'south', { id: 'vd-pool-2', sideSign: -1 })
    assert.equal(vdPool1.isDisposed, false)
    assert.equal(vdPool2.isDisposed, false)
    engine.hazardManager.clear()
    const poolsAfter = getHazardPoolStats()
    assert.equal(poolsAfter.geometries, poolsBefore.geometries)
    assert.equal(poolsAfter.materials, poolsBefore.materials)

    engine.setMaze(createCrossCorridorMaze())
    assert.equal(haz.isDisposed, true)
    engine.dispose()
  }

  // ==========================================================================
  // Group 9: Cardinal Orientations (N/S/E/W), Walled/Open Variants, Multi-Instance & 9-Controller Exclusion
  // ==========================================================================
  console.log('Group 9: Cardinal orientations (N/S/E/W), variants, multi-instance & 9-controller mutual exclusion...')
  {
    const maze = createCrossCorridorMaze()
    const engine = createHeadlessEngine(maze)

    const orientations = [
      { dropSide: 'north', row: 3, col: 3, sideSign: 1, hasSideWall: true },
      { dropSide: 'south', row: 3, col: 3, sideSign: -1, hasSideWall: false },
      { dropSide: 'east', row: 3, col: 3, sideSign: 1, hasSideWall: true },
      { dropSide: 'west', row: 3, col: 3, sideSign: -1, hasSideWall: false },
    ]
    for (const cfg of orientations) {
      engine.hazardManager.clear()
      engine.syncHazardColliders({ allowPushOut: false })
      const h = spawnDuct(engine, cfg.row, cfg.col, cfg.dropSide, {
        id: `vd-${cfg.dropSide}`,
        sideSign: cfg.sideSign,
        hasSideWall: cfg.hasSideWall,
      })
      forceDuctCollapsed(engine, h)
      const stand = computeSafeStandBesideDuct(h, engine)
      positionPlayer(engine, stand.x, stand.z, 0)
      const res = engine.handlePrimaryAction()
      assert.equal(res.handled, true, `Starts clear for dropSide=${cfg.dropSide}`)
      stepFrames(engine, 3.2, 1 / 60)
      assert.equal(h.isAftermathCleared, true, `Completes clear for dropSide=${cfg.dropSide}`)
      const data = h.getMesh().userData
      assert(Math.abs(data.ductBodyGroup.position.x - data.clearedLocalX) < 1e-4)
      assert(
        Math.abs(
          data.ductPivotGroup.position.z + data.ductBodyGroup.position.z - data.clearedLocalZ
        ) < 1e-4
      )
    }

    // Multi-instance independent clearing in the same maze
    engine.hazardManager.clear()
    engine.syncHazardColliders({ allowPushOut: false })
    const vdA = spawnDuct(engine, 1, 2, 'east', { id: 'vd-multi-a', sideSign: 1, hasSideWall: true })
    const vdB = spawnDuct(engine, 5, 4, 'west', { id: 'vd-multi-b', sideSign: -1, hasSideWall: false })
    forceDuctCollapsed(engine, vdA)
    forceDuctCollapsed(engine, vdB)

    const standA = computeSafeStandBesideDuct(vdA, engine)
    positionPlayer(engine, standA.x, standA.z, 0)
    assert.equal(engine.handlePrimaryAction().handled, true)
    stepFrames(engine, 3.2, 1 / 60)
    assert.equal(vdA.isAftermathCleared, true)
    assert.equal(vdB.isAftermathCleared, false, 'Clearing one duct instance leaves peer intact')

    const standB = computeSafeStandBesideDuct(vdB, engine)
    positionPlayer(engine, standB.x, standB.z, 0)
    assert.equal(engine.handlePrimaryAction().handled, true)
    stepFrames(engine, 3.2, 1 / 60)
    assert.equal(vdB.isAftermathCleared, true, 'Second duct instance clears independently')

    // Bidirectional mutual exclusion across ALL 9 peer controllers
    engine.hazardManager.clear()
    engine.syncHazardColliders({ allowPushOut: false })
    const vdExcl = spawnDuct(engine, 3, 3, 'south', { id: 'vd-excl', sideSign: 1 })
    forceDuctCollapsed(engine, vdExcl)
    const standExcl = computeSafeStandBesideDuct(vdExcl, engine)
    positionPlayer(engine, standExcl.x, standExcl.z, 0)

    assert.equal(engine.handlePrimaryAction().handled, true)
    assert.equal(engine.getVentilationDuctController().isActive(), true)

    assert.equal(engine.rubbleController.tryPickup().handled, false)
    assert.equal(engine.furnitureController.tryStartHandling().handled, false)
    assert.equal(engine.pipesController.tryGripTarget().handled, false)
    assert.equal(engine.steamRepairController.tryStartRepair().handled, false)
    assert.equal(engine.electricalWiringController.tryStartNeutralize().handled, false)
    assert.equal(engine.floorGrateController.tryStartSecure().handled, false)
    assert.equal(engine.wallCollapseController.tryStartClear().handled, false)
    assert.equal(engine.waterTankController.tryStartClear().handled, false)
    assert.equal(engine.suspendedMachineryController.tryStartClear().handled, false)

    // Conversely, when any of the 9 peer controllers is active, ventilationDuctController rejects
    engine.getVentilationDuctController().interruptClear({ immediate: true, reason: 'test' })
    const peerCtrls = [
      engine.rubbleController,
      engine.furnitureController,
      engine.pipesController,
      engine.steamRepairController,
      engine.electricalWiringController,
      engine.floorGrateController,
      engine.wallCollapseController,
      engine.waterTankController,
      engine.suspendedMachineryController,
    ]
    for (const peer of peerCtrls) {
      const origIsActive = peer.isActive
      peer.isActive = () => true
      assert.equal(
        engine.getVentilationDuctController().canStartClear(vdExcl, { playerWorldPos: standExcl }),
        false,
        'ventilationDuctController respects peer controller active lock'
      )
      peer.isActive = origIsActive
    }

    engine.dispose()
  }

  // ==========================================================================
  // Group 10: Zero-Step Approach Fallback Safety & Single Completion Audio Timing
  // ==========================================================================
  console.log('Group 10: Zero-step approach fallback safety & single completion sound emission...')
  {
    const maze = createStraightCorridorMaze()
    const engine = createHeadlessEngine(maze)
    const audioCalls = []
    const origOnHazardInteraction = engine.audioEngine?.onHazardInteraction?.bind(engine.audioEngine)
    if (engine.audioEngine) {
      engine.audioEngine.onHazardInteraction = (action, type, anchor) => {
        audioCalls.push({ action, type, anchor })
        return origOnHazardInteraction?.(action, type, anchor)
      }
    }
    const haz = spawnDuct(engine, 3, 1, 'south', { sideSign: 1 })
    forceDuctCollapsed(engine, haz)
    const stand = computeSafeStandBesideDuct(haz, engine)
    positionPlayer(engine, stand.x, stand.z, 0)

    const plan = engine.getVentilationDuctController()._resolveSafeApproachTarget(haz, { x: stand.x, y: 0, z: stand.z })
    positionPlayer(engine, plan.x, plan.z, 0)
    const startRes = engine.handlePrimaryAction()
    assert.equal(startRes.handled, true)
    assert.equal(audioCalls.length, 0)

    stepFrames(engine, 3.2, 1 / 60)
    assert.equal(haz.isAftermathCleared, true)
    assert.equal(audioCalls.length, 1, 'Exactly one completion audio cue emitted')
    assert.equal(audioCalls[0].action, 'clear_duct')
    assert.equal(audioCalls[0].type, HAZARD_TYPES.VENTILATION_DUCT_COLLAPSE)

    engine.dispose()
  }

  // ==========================================================================
  // Group 11: Resistance Sync, Zero Reposition Drift, Hanger Continuity, 3D Hand Contact (3P/1P) & Post-Commit Safety
  // ==========================================================================
  console.log('Group 11: Static-friction breakaway sync, zero reposition drift, 3D hand contact & post-commit safety...')
  {
    const maze = createStraightCorridorMaze()
    const engine = createHeadlessEngine(maze, {
      initialCameraMode: CAMERA_MODES.THIRD_PERSON,
    })
    const haz = spawnDuct(engine, 3, 1, 'south', { sideSign: 1 })
    forceDuctCollapsed(engine, haz)
    const stand = computeSafeStandBesideDuct(haz, engine)
    const data = haz.getMesh().userData

    // Check overhead rear hanger continuity between disabled(0) and clearing start
    const disabledRearHangerZ = data.rearHangerGroup.position.z
    updateHazardVisualState(haz.getMesh(), HAZARD_STATES.DISABLED, 1)

    positionPlayer(engine, stand.x, stand.z, 0)
    assert.equal(engine.handlePrimaryAction().handled, true)
    const ctrl = engine.getVentilationDuctController()

    const handBoxL = new THREE.Box3()
    const handBoxR = new THREE.Box3()
    const tmpL = new THREE.Vector3()
    const tmpR = new THREE.Vector3()

    let minHeave1Dist = Infinity
    let minHeave2Dist = Infinity
    let minHeaveSignedDist = Infinity
    let maxHeaveDist = -Infinity
    let repoDuctXMin = Infinity
    let repoDuctXMax = -Infinity
    let earlyBreakawayX = null
    let midHeaveX = null
    let dustSuppressedInRepo = false
    let debrisDelayedUntilSweep = true

    while (ctrl.isActive()) {
      engine.stepFrame(1 / 60, { render: false })
      const snap = ctrl.getInteractionSnapshot()
      const payload = ctrl.getAnimatorPayload()
      if (!payload) break
      const p = snap.progress

      assert(
        Math.abs(data.rearHangerGroup.position.z - disabledRearHangerZ) < 1e-4,
        `Overhead rear hanger preserves exact Z continuity (got ${data.rearHangerGroup.position.z} vs ${disabledRearHangerZ})`
      )

      if (p >= 0.27 && p <= 0.30 && earlyBreakawayX === null) {
        earlyBreakawayX = data.ductBodyGroup.position.x
      }
      if (p >= 0.42 && p <= 0.45 && midHeaveX === null) {
        midHeaveX = data.ductBodyGroup.position.x
      }

      if (p > 0.525 && p < 0.635) {
        repoDuctXMin = Math.min(repoDuctXMin, data.ductBodyGroup.position.x)
        repoDuctXMax = Math.max(repoDuctXMax, data.ductBodyGroup.position.x)
        if (data.ductImpactDustGroup.visible === false && data.ductImpactDustMat.opacity === 0) {
          dustSuppressedInRepo = true
        }
      }

      if (p < 0.72) {
        for (let i = 0; i < data.ductDebrisMeshes.length; i += 1) {
          const frag = data.ductDebrisMeshes[i]
          const dc = data.ductDebrisConfigs[i]
          if (Math.hypot(frag.position.x - dc.endX, frag.position.z - dc.endZ) > 0.05) {
            debrisDelayedUntilSweep = false
          }
        }
      }

      if (p >= 0.28 && p <= 0.50) {
        engine._playerGroup.updateMatrixWorld(true)
        haz.getMesh().updateMatrixWorld(true)
        handBoxL.setFromObject(engine._playerGroup.getObjectByName('maze-player-hand-left'))
        handBoxR.setFromObject(engine._playerGroup.getObjectByName('maze-player-hand-right'))
        const dL = getRotatedDuctObbSignedDistance(data.ductBodyGroup, handBoxL.getCenter(tmpL))
        const dR = getRotatedDuctObbSignedDistance(data.ductBodyGroup, handBoxR.getCenter(tmpR))
        minHeave1Dist = Math.min(minHeave1Dist, Math.max(0, dL), Math.max(0, dR))
        minHeaveSignedDist = Math.min(minHeaveSignedDist, dL, dR)
        maxHeaveDist = Math.max(maxHeaveDist, dL, dR)
      } else if (p >= 0.65 && p <= 0.77) {
        engine._playerGroup.updateMatrixWorld(true)
        haz.getMesh().updateMatrixWorld(true)
        handBoxL.setFromObject(engine._playerGroup.getObjectByName('maze-player-hand-left'))
        handBoxR.setFromObject(engine._playerGroup.getObjectByName('maze-player-hand-right'))
        const dL = getRotatedDuctObbSignedDistance(data.ductBodyGroup, handBoxL.getCenter(tmpL))
        const dR = getRotatedDuctObbSignedDistance(data.ductBodyGroup, handBoxR.getCenter(tmpR))
        minHeave2Dist = Math.min(minHeave2Dist, Math.max(0, dL), Math.max(0, dR))
        minHeaveSignedDist = Math.min(minHeaveSignedDist, dL, dR)
        maxHeaveDist = Math.max(maxHeaveDist, dL, dR)
      }
    }

    assert(
      earlyBreakawayX !== null &&
        earlyBreakawayX - VENTILATION_DUCT_CONSTANTS.fallenLocalX < 0.03 &&
        midHeaveX - earlyBreakawayX > 0.08,
      `Heavy static-friction breakaway lags early before surging (early=${earlyBreakawayX?.toFixed(3)}, mid=${midHeaveX?.toFixed(3)})`
    )
    assert(
      Math.abs(repoDuctXMax - repoDuctXMin) < 1e-4,
      `Duct remains strictly stationary during reposition regrip (drift=${(repoDuctXMax - repoDuctXMin).toFixed(5)})`
    )
    assert(dustSuppressedInRepo, 'Floor drag dust pauses while duct is stationary in reposition')
    assert(debrisDelayedUntilSweep, 'Sheared louver debris waits until Stage 5 corner sweep phase (>=0.72) before sweeping')
    assert(
      minHeave1Dist <= 0.10 && minHeave2Dist <= 0.10 && maxHeaveDist <= 0.12 && minHeaveSignedDist >= -0.025,
      `Gloved hands maintain tight, non-clipping flange contact in 3P (h1=${minHeave1Dist.toFixed(3)}m, h2=${minHeave2Dist.toFixed(3)}m, max=${maxHeaveDist.toFixed(3)}m, minSigned=${minHeaveSignedDist.toFixed(3)}m)`
    )

    // Verify First-Person hand proximity + post-commit release interruption safety
    engine.resetCombat()
    forceDuctCollapsed(engine, haz)
    engine.setCameraMode(CAMERA_MODES.FIRST_PERSON)
    positionPlayer(engine, stand.x, stand.z, 0, -0.3)
    assert.equal(engine.handlePrimaryAction().handled, true)

    let min1pHeave1Dist = Infinity
    let min1pHeave2Dist = Infinity
    let min1pSignedDist = Infinity
    let max1pHeaveDist = -Infinity
    while (ctrl.isActive()) {
      engine.stepFrame(1 / 60, { render: false })
      const p = ctrl.getInteractionSnapshot().progress
      if (p >= 0.3 && p <= 0.5) {
        engine._playerGroup.updateMatrixWorld(true)
        haz.getMesh().updateMatrixWorld(true)
        handBoxL.setFromObject(engine._playerGroup.getObjectByName('maze-player-hand-left'))
        handBoxR.setFromObject(engine._playerGroup.getObjectByName('maze-player-hand-right'))
        const dL = getRotatedDuctObbSignedDistance(data.ductBodyGroup, handBoxL.getCenter(tmpL))
        const dR = getRotatedDuctObbSignedDistance(data.ductBodyGroup, handBoxR.getCenter(tmpR))
        min1pHeave1Dist = Math.min(min1pHeave1Dist, Math.max(0, dL), Math.max(0, dR))
        min1pSignedDist = Math.min(min1pSignedDist, dL, dR)
        max1pHeaveDist = Math.max(max1pHeaveDist, dL, dR)
      } else if (p >= 0.66 && p <= 0.77) {
        engine._playerGroup.updateMatrixWorld(true)
        haz.getMesh().updateMatrixWorld(true)
        handBoxL.setFromObject(engine._playerGroup.getObjectByName('maze-player-hand-left'))
        handBoxR.setFromObject(engine._playerGroup.getObjectByName('maze-player-hand-right'))
        const dL = getRotatedDuctObbSignedDistance(data.ductBodyGroup, handBoxL.getCenter(tmpL))
        const dR = getRotatedDuctObbSignedDistance(data.ductBodyGroup, handBoxR.getCenter(tmpR))
        min1pHeave2Dist = Math.min(min1pHeave2Dist, Math.max(0, dL), Math.max(0, dR))
        min1pSignedDist = Math.min(min1pSignedDist, dL, dR)
        max1pHeaveDist = Math.max(max1pHeaveDist, dL, dR)
      }
      if (p >= 0.90) {
        // Interrupt during Stage 6 release (post-commit): must preserve cleared state & disabled collider
        engine.stepMovement({ forwardAxis: 1, strafeAxis: 0, sprint: false }, 1 / 60)
        break
      }
    }
    assert(
      min1pHeave1Dist <= 0.10 && min1pHeave2Dist <= 0.10 && max1pHeaveDist <= 0.12 && min1pSignedDist >= -0.025,
      `1P crouched arms maintain tight non-clipping duct contact (h1=${min1pHeave1Dist.toFixed(3)}m, h2=${min1pHeave2Dist.toFixed(3)}m, max=${max1pHeaveDist.toFixed(3)}m, minSigned=${min1pSignedDist.toFixed(3)}m)`
    )
    assert.equal(ctrl.isActive(), false)
    assert.equal(haz.isAftermathCleared, true, 'Post-commit interruption preserves cleared state')
    assert.equal(
      getDynamicCollider(engine._propCollisionIndex, `${haz.id}:aftermath-duct`)?.enabled,
      false,
      'Post-commit interruption keeps aftermath collider disabled'
    )

    engine.dispose()
  }

  // ==========================================================================
  // Group 12: Mid-Clear Live OBB Passage Blocking, 4-Orientation World Bounds & Level Transition Interrupt
  // ==========================================================================
  console.log('Group 12: Mid-clear OBB passage blocking, 4-orientation floor bounds & level transition cleanup...')
  {
    const maze = createCrossCorridorMaze()
    const engine = createHeadlessEngine(maze)
    const origin = gridToWorld(3, 3, maze)

    // All 4 cardinal orientations never clip floor across full collapse + clear
    const worldBox = new THREE.Box3()
    for (const dir of ['north', 'south', 'east', 'west']) {
      engine.hazardManager.clear()
      engine.syncHazardColliders({ allowPushOut: false })
      const h = spawnDuct(engine, 3, 3, dir, { id: `vd-bounds-${dir}`, sideSign: 1 })
      const data = h.getMesh().userData
      for (let i = 0; i <= 20; i += 1) {
        updateHazardVisualState(h.getMesh(), HAZARD_STATES.ACTIVE, i / 20)
        h.getMesh().updateMatrixWorld(true)
        worldBox.setFromObject(data.ductBodyGroup)
        assert(worldBox.min.y >= -0.005, `${dir} active(${i / 20}) never clips floor (minY=${worldBox.min.y.toFixed(4)})`)
      }
      forceDuctCollapsed(engine, h)
      for (let i = 0; i <= 20; i += 1) {
        h.setDuctClearProgress(i / 20)
        h.getMesh().updateMatrixWorld(true)
        worldBox.setFromObject(data.ductBodyGroup)
        assert(worldBox.min.y >= -0.005, `${dir} clear(${i / 20}) never clips floor (minY=${worldBox.min.y.toFixed(4)})`)
      }
    }

    // Verify mid-clear OBB blocks probe traversal at shifted center & reverts cleanly on level transition
    engine.hazardManager.clear()
    engine.syncHazardColliders({ allowPushOut: false })
    const liveH = spawnDuct(engine, 3, 3, 'south', { id: 'vd-obb-live', sideSign: 1 })
    forceDuctCollapsed(engine, liveH)
    const stand = computeSafeStandBesideDuct(liveH, engine)
    positionPlayer(engine, stand.x, stand.z, 0)
    assert.equal(engine.handlePrimaryAction().handled, true)
    stepUntilProgress(engine, 0.45)

    const midPose = liveH.getVentilationDuctPoseAtProgress(liveH.ductClearProgress)
    const col = getDynamicCollider(engine._propCollisionIndex, `${liveH.id}:aftermath-duct`)
    assert.equal(col?.enabled, true)
    assert(Math.hypot(col.cx - midPose.cx, col.cz - midPose.cz) < 1e-4, 'Live collider matches mid-clear pose')
    const probeMove = moveWithSubsteps(
      midPose.cx - 1.2,
      midPose.cz,
      1.2,
      0,
      maze,
      { radius: PLAYER_RADIUS, propColliders: engine._propCollisionIndex }
    )
    assert(
      Math.hypot(probeMove.x - midPose.cx, probeMove.z - midPose.cz) > 0.65,
      `Mid-clear shifted OBB physically blocks traversal through new position (dist=${Math.hypot(probeMove.x - midPose.cx, probeMove.z - midPose.cz).toFixed(2)}m)`
    )

    // Elevator level transition mid-clearing cancels cleanly and reverts pre-commit pose
    assert.equal(engine.isClearingVentilationDuct(), true)
    engine.setLevelTransitionState({ active: true, phase: 'closing_doors', fromLevel: 1, toLevel: 2 })
    assert.equal(engine.isClearingVentilationDuct(), false, 'Level transition interrupts active duct clearing')
    assert.equal(liveH.isAftermathCleared, false)
    assert.equal(liveH.ductClearProgress, 0, 'Pre-commit level transition reverts duct progress')
    assert.equal(
      Math.hypot(
        getDynamicCollider(engine._propCollisionIndex, `${liveH.id}:aftermath-duct`).cx - (origin.x + VENTILATION_DUCT_CONSTANTS.fallenLocalX),
        getDynamicCollider(engine._propCollisionIndex, `${liveH.id}:aftermath-duct`).cz - (origin.z + VENTILATION_DUCT_CONSTANTS.fallenLocalZ)
      ) < 1e-4,
      true,
      'Pre-commit level transition reverts OBB collider'
    )

    engine.dispose()
  }

  // ==========================================================================
  // Group 13: AIR-DUCT-002 Refinements (Wall Margin, Sweep Path Blocking, 1P Continuity & Audio Sync/Cleanup)
  // ==========================================================================
  console.log('Group 13: AIR-DUCT-002 refinements (wall margin, sweep path block, 1P eye/yaw continuity, audio cleanup)...')
  {
    const maze = createStraightCorridorMaze()
    const engine = createHeadlessEngine(maze)
    const haz = spawnDuct(engine, 3, 1, 'south', { sideSign: 1, hasSideWall: true })
    forceDuctCollapsed(engine, haz)
    const ctrl = engine.getVentilationDuctController()

    // 13a. Cleared OBB stays strictly inside the 2.00m side wall face with >= 1.60m passage
    const clearedPose = haz.getVentilationDuctPoseAtProgress(1)
    const outerSideExtent =
      Math.abs(clearedPose.lx) +
      Math.abs(Math.cos(clearedPose.ry)) * clearedPose.halfW +
      Math.abs(Math.sin(clearedPose.ry)) * clearedPose.halfD
    assert(
      outerSideExtent < 2.0,
      `Walled cleared duct outer OBB stays inside 2.00m corridor wall face (outer=${outerSideExtent.toFixed(4)}m)`
    )

    // 13b. Sweep path blocked by solid prop at cleared destination cleanly rejects start
    const stand = computeSafeStandBesideDuct(haz, engine)
    positionPlayer(engine, stand.x, stand.z, 0)
    registerDynamicCollider(engine._propCollisionIndex, {
      id: 'sweep-blocker-prop',
      kind: 'box',
      cx: clearedPose.cx,
      cz: clearedPose.cz,
      halfW: 0.45,
      halfD: 0.45,
      enabled: true,
      traversable: false,
      stepHeight: 0,
    })
    assert.equal(ctrl.canStartClear(haz), false, 'Rejects clearing when cleared slide destination is blocked by solid prop')
    const blockedStart = ctrl.tryStartClear(haz)
    assert.equal(blockedStart.handled, false)
    assert.equal(blockedStart.reason, 'path_blocked')
    unregisterDynamicCollider(engine._propCollisionIndex, 'sweep-blocker-prop')

    // 13c. 1P eye offset continuity across completionProgress (0.86) + smooth yaw damping (no snap jump)
    engine.setCameraMode(CAMERA_MODES.FIRST_PERSON)
    positionPlayer(engine, stand.x, stand.z, 0.4, -0.3)
    assert.equal(ctrl.tryStartClear(haz).handled, true)
    let prevEye = ctrl.getFirstPersonEyeOffsetY()
    let maxEyeStep = 0
    let prevYaw = engine._playerGroup.rotation.y
    let maxYawStep = 0
    let braceStageP = null
    let scrapePrimaryP = null
    let scrapeSweepP = null
    let stopCueCount = 0

    const origStage = engine.audioEngine?.onDuctClearingStage?.bind(engine.audioEngine)
    const origStop = engine.audioEngine?.stopDuctClearingCues?.bind(engine.audioEngine)
    if (engine.audioEngine) {
      engine.audioEngine.onDuctClearingStage = (stage, worldPos) => {
        const pNow = ctrl.getInteractionSnapshot().progress
        if (stage === 'brace') braceStageP = pNow
        if (stage === 'scrape_primary') scrapePrimaryP = pNow
        if (stage === 'scrape_sweep') scrapeSweepP = pNow
        return origStage?.(stage, worldPos)
      }
      engine.audioEngine.stopDuctClearingCues = (opts) => {
        stopCueCount += 1
        return origStop?.(opts)
      }
    }

    while (ctrl.isActive()) {
      engine.stepFrame(1 / 60, { render: false })
      const curEye = ctrl.getFirstPersonEyeOffsetY()
      maxEyeStep = Math.max(maxEyeStep, Math.abs(curEye - prevEye))
      prevEye = curEye
      const curYaw = engine._playerGroup.rotation.y
      maxYawStep = Math.max(maxYawStep, Math.abs(Math.atan2(Math.sin(curYaw - prevYaw), Math.cos(curYaw - prevYaw))))
      prevYaw = curYaw
    }
    assert(maxEyeStep < 0.03, `1P eye offset stays smooth across stage transitions (maxStep=${maxEyeStep.toFixed(4)}m)`)
    assert(maxYawStep < 0.40, `1P facing yaw damps smoothly without sudden snap (maxStep=${maxYawStep.toFixed(4)}rad)`)
    assert(braceStageP !== null && braceStageP >= 0.21, `Brace audio syncs with seated contact (p=${braceStageP})`)
    assert(scrapePrimaryP !== null && scrapePrimaryP >= 0.305, `Primary scrape syncs after breakaway lag (p=${scrapePrimaryP})`)
    assert(scrapeSweepP !== null && scrapeSweepP >= 0.675, `Secondary scrape syncs after breakaway lag (p=${scrapeSweepP})`)

    // 13d. Pre-commit interruption cancels active duct clearing audio handles
    engine.resetCombat()
    forceDuctCollapsed(engine, haz)
    positionPlayer(engine, stand.x, stand.z, 0)
    assert.equal(ctrl.tryStartClear(haz).handled, true)
    stepUntilProgress(engine, 0.36)
    stopCueCount = 0
    engine.setPaused(true)
    assert(stopCueCount >= 1, 'Pre-commit pause/interruption actively stops ongoing duct clearing audio cues')

    engine.dispose()
  }

  console.log('\nAll MAZE-HAZARD-AIR-DUCT-001 & 002 test groups (13/13) PASSED!')
}

if (import.meta.url === `file://${process.argv[1]}`) {
  try {
    runVentilationDuctTests()
  } catch (err) {
    console.error('Ventilation duct test suite failed:', err)
    process.exit(1)
  }
}
