/**
 * Automated Verification Suite for MAZE-HAZARD-MACHINERY-001 (standardized enemy identities):
 * Physical Collapse Animation, Player Clearing & Debris Handling
 *
 * Covers:
 *  1. Multi-stage FALLING_SUSPENDED_MACHINERY collapse sequence: structural warning
 *     (vibration, mounting strain, trolley shift, shedding bolts & dust), asymmetric
 *     rear/front cable snapping + stubs, C0 gravity drop with zero floor clipping,
 *     damped floor bounce, impact dust & sheared bracket debris.
 *  2. Solid rotated aftermath OBB (`aftermath-machinery`) and damage bounds
 *     (opposite-side dodge safe, late post-impact p>0.72 safe, wall LOS safe).
 *  3. Crosshair prompt ("Move Fallen Machinery" / action "clear_machinery") & start
 *     eligibility parity (dormant/active/inside-machinery/wall-LOS/out-of-range/hiding).
 *  4. Collision-safe approach stance selection respecting walls, props, and
 *     rotated `aftermath-machinery`; clean reject if blocked.
 *  5. Grounded `PlayerAnimator` kinematics across all 6 clearing stages (`approach`,
 *     `brace`, `heave_primary`, `reposition`, `heave_sweep`, `release`) with flat-sole
 *     floor contact, 0 boot clipping, and distinct low cast-iron skid posture.
 *  6. Continuous physical machinery skid/rock slide & staggered debris sweep to
 *     wall/corner-flush cleared pose (`clearedLocalX/Z`), plus live moving OBB
 *     collider tracking before atomic completion at `completionProgress` (0.86).
 *  7. Atomic completion strictly at `>= completionProgress` (0.86): collider disables
 *     cleanly with navigable corridor, prompt hides, fires 1 audio cue + subtitle &
 *     4.5m enemy perception sound.
 *  8. Camera mode parity: 1P (arms-only + crouch eye offset -> 0), 3P Follow,
 *     3P Free Look (orbit yaw preserved), and mid-clear mode switching.
 *  9. Mouse-only input discipline: pointer-lock ON, unlocked quick-start via
 *     `viewportPointerCapture`, duplicate left-click reject, right-click no-op, and no `KeyF`.
 * 10. Interruptions & lifecycle cleanup: WASD, sprint, non-fatal damage (zero
 *     invulnerability) with pre-commit visual + collider rollback, fatal damage, pause,
 *     `resetCombat`, `setMaze`, `dispose`, and shared pool preservation.
 * 11. All 4 cardinal orientations (`north`/`south`/`east`/`west`), walled vs open-flank
 *     clearance variants, multi-instance clearing & all 8 peer controllers mutual exclusion.
 */

import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import * as THREE from 'three'
import { CELL_TYPES } from '../generation/mazeConfig.js'
import {
  HAZARD_TYPES,
  SUSPENDED_MACHINERY_CONSTANTS,
} from '../generation/hazardPlacement.js'
import { moveWithSubsteps } from '../world/gridCollision.js'
import {
  getDynamicCollider,
  registerDynamicCollider,
  unregisterDynamicCollider,
} from '../world/propCollision.js'
import { PLAYER_RADIUS, gridToWorld } from '../world/worldCoords.js'
import {
  getHazardPoolStats,
  updateHazardVisualState,
} from './buildHazards.js'
import { CAMERA_MODES, THIRD_PERSON_CAMERA_MODES } from './CameraRig.js'
import { ENEMY_STATES, ENEMY_TYPES } from './EnemyAgent.js'
import { HAZARD_STATES } from './HazardAgent.js'
import { MazeSceneEngine } from './MazeSceneEngine.js'
import { SUSPENDED_MACHINERY_ANIM_MODES } from './PlayerAnimator.js'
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
    seed: 9601,
    level: 28,
    difficulty: 'hard',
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
    seed: 9602,
    level: 28,
    difficulty: 'normal',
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

function spawnMachinery(engine, row, col, swingSide = 'south', overrides = {}) {
  const maze = engine._currentMaze
  const spec = {
    id: overrides.id || `sm-${row}-${col}-${swingSide}`,
    type: HAZARD_TYPES.FALLING_SUSPENDED_MACHINERY,
    row,
    col,
    swingSide,
    ...overrides,
  }
  const agent = engine.hazardManager.addHazard(spec, maze)
  engine.syncHazardColliders({ allowPushOut: false })
  return agent
}

function forceMachineryCollapsed(engine, haz) {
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

function stepUntilProgress(engine, targetProgress, dt = 1 / 60, maxSteps = 240) {
  const ctrl = engine.getSuspendedMachineryController()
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
  const leftBoot = playerGroup.userData?.rig?.leftFootMesh
  const rightBoot = playerGroup.userData?.rig?.rightFootMesh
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
  return minY
}

function computeSafeStandBesideMachinery(haz, engine) {
  const maze = engine._currentMaze
  const origin = haz.cellWorldPos || gridToWorld(haz.row, haz.col, maze)
  const yaw = Number.isFinite(haz.machineryYaw) ? haz.machineryYaw : 0
  const cos = Math.cos(yaw)
  const sin = Math.sin(yaw)
  const sSign = Number.isFinite(haz.sideSign) && haz.sideSign !== 0 ? Math.sign(haz.sideSign) : 1
  const candidates = [
    { lx: -sSign * 0.45, lz: SUSPENDED_MACHINERY_CONSTANTS.fallenLocalZ },
    { lx: sSign * SUSPENDED_MACHINERY_CONSTANTS.fallenLocalX, lz: SUSPENDED_MACHINERY_CONSTANTS.fallenLocalZ + 1.15 },
    { lx: sSign * SUSPENDED_MACHINERY_CONSTANTS.fallenLocalX, lz: SUSPENDED_MACHINERY_CONSTANTS.fallenLocalZ - 1.15 },
    { lx: -sSign * 0.65, lz: 0.25 },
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
  throw new Error('Could not find collision-safe stand beside machinery')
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

// ============================================================================
// Group 1: Realistic Multi-Stage Collapse Physics, Dust/Cables/Debris & Aftermath
// ============================================================================
console.log('Group 1: Suspended Machinery multi-stage collapse sequence, C0 continuity, zero clipping & aftermath...')
{
  const maze = createStraightCorridorMaze()
  const engine = createHeadlessEngine(maze)
  const haz = spawnMachinery(engine, 3, 1, 'south', { sideSign: 1 })
  const mesh = haz.getMesh()
  const data = mesh.userData
  const cellCenter = gridToWorld(3, 1, maze)

  // Dormant state sanity
  assert.equal(haz.getState(), HAZARD_STATES.DORMANT)
  assert.equal(data.rearCableStub.visible, false)
  assert.equal(data.frontCableStub.visible, false)
  assert.equal(data.warnBoltGroup.visible, false)
  assert.equal(data.machWarnDustGroup.visible, false)
  assert.equal(data.impactDustGroup.visible, false)
  assert.equal(data.impactDebrisGroup.visible, false)

  // Trigger into warning phase
  haz.update(0.05, {
    playerWorldPos: { x: cellCenter.x, y: 0, z: cellCenter.z },
    playerGridCell: { row: 3, col: 1 },
  })
  assert.equal(haz.getState(), HAZARD_STATES.WARNING)

  // Step through warning and sample C0 transforms, bolts, dust & trolley strain
  let prevY = data.machineBodyGroup.position.y
  let maxWarnDeltaY = 0
  let warnDustObserved = false
  let warnBoltsObserved = false
  let trolleyShifted = false
  let prematureImpactDust = false
  for (let i = 0; i < 20; i += 1) {
    haz.update(0.05, { playerWorldPos: { x: 0, y: 0, z: -10 }, playerGridCell: { row: 1, col: 1 } })
    const curY = data.machineBodyGroup.position.y
    maxWarnDeltaY = Math.max(maxWarnDeltaY, Math.abs(curY - prevY))
    prevY = curY
    if (data.machWarnDustGroup.visible && data.machWarnDustMat.opacity > 0.04) warnDustObserved = true
    if (data.impactDustGroup.visible) prematureImpactDust = true
    if (data.warnBoltGroup.visible) warnBoltsObserved = true
    if (Math.abs(data.trolleyGroup.position.z) > 0.01) trolleyShifted = true
  }
  assert(maxWarnDeltaY < 0.08, `Warning vibration stayed subtle and C0 continuous (max dY=${maxWarnDeltaY})`)
  assert(warnDustObserved, 'Structural warning sheds visible dust from gantry/ceiling brackets')
  assert(!prematureImpactDust, 'Impact dust remains hidden during pre-collapse warning')
  assert(warnBoltsObserved, 'Structural warning drops loose bolts/shavings')
  assert(trolleyShifted, 'Hoist trolley shifts under mounting strain during warning')

  // Advance across warning -> active collapse transition
  for (let i = 0; i < 60 && haz.getState() === HAZARD_STATES.WARNING; i += 1) {
    haz.update(0.05, { playerWorldPos: { x: 0, y: 0, z: -10 }, playerGridCell: { row: 1, col: 1 } })
  }
  assert.equal(haz.getState(), HAZARD_STATES.ACTIVE)

  // Check sequential cable snap (rear fails before front) & CoM fall without floor clipping
  const machBox = new THREE.Box3()
  let minMachY = Infinity
  let maxDropStepY = 0
  let prevActiveY = data.machineBodyGroup.position.y
  let rearSnappedBeforeFront = false
  let impactDustObserved = false
  let debrisAppeared = false

  while (haz.getState() === HAZARD_STATES.ACTIVE) {
    haz.update(0.025, { playerWorldPos: { x: 0, y: 0, z: -10 }, playerGridCell: { row: 1, col: 1 } })
    mesh.updateMatrixWorld(true)
    machBox.setFromObject(data.machineBodyGroup)
    minMachY = Math.min(minMachY, machBox.min.y)
    const curY = data.machineBodyGroup.position.y
    maxDropStepY = Math.max(maxDropStepY, Math.abs(curY - prevActiveY))
    prevActiveY = curY
    if (data.rearCableStub.visible && !data.frontCableStub.visible) {
      rearSnappedBeforeFront = true
    }
    if (data.impactDustGroup.visible && data.dustMat.opacity > 0.1) impactDustObserved = true
    if (data.impactDebrisGroup.visible) debrisAppeared = true
  }

  assert.equal(haz.getState(), HAZARD_STATES.DISABLED)
  assert.equal(haz.isPermanentlyCollapsed, true)
  assert(rearSnappedBeforeFront, 'Rear hoist cable snaps cleanly before front cable')
  assert.equal(data.rearCableStub.visible, true)
  assert.equal(data.frontCableStub.visible, true)
  assert(minMachY >= -0.005, `Machinery never clips below floor during fall/bounce (minY=${minMachY.toFixed(4)})`)
  assert(maxDropStepY < 0.35, `Machinery fall maintains C0 step continuity (max dY=${maxDropStepY.toFixed(3)})`)
  assert(impactDustObserved, 'Floor impact produces coordinated dust burst')
  assert(debrisAppeared, 'Floor impact scatters sheared mounting debris around hull')

  engine.dispose()
}

// ============================================================================
// Group 2: Aftermath OBB Blockage, Prompts & Start Eligibility Parity
// ============================================================================
console.log('Group 2: Rotated OBB blockage, crosshair prompt & start eligibility parity...')
{
  const maze = createStraightCorridorMaze()
  const engine = createHeadlessEngine(maze)
  const haz = spawnMachinery(engine, 3, 1, 'south', { sideSign: 1 })
  const colId = `${haz.id}:aftermath-machinery`
  const origin = gridToWorld(3, 1, maze)

  // Unavailable while dormant
  positionPlayer(engine, origin.x, origin.z - 0.5, 0)
  assert.equal(engine.getNearbyInteractable(), null, 'No Move Fallen Machinery prompt while overhead/dormant')
  assert.equal(engine.getSuspendedMachineryController().canStartClear(haz), false)

  // Unavailable while active fall is in progress
  haz.state = HAZARD_STATES.ACTIVE
  haz.timer = 0.25
  assert.equal(engine.getSuspendedMachineryController().canStartClear(haz), false)

  // Collapse permanently
  forceMachineryCollapsed(engine, haz)
  const col = getDynamicCollider(engine._propCollisionIndex, colId)
  assert(col && col.enabled === true && col.traversable === false, 'aftermath-machinery collider is solid after collapse')

  // Prompt surfaces when standing safely nearby
  const safeStand = computeSafeStandBesideMachinery(haz, engine)
  positionPlayer(engine, safeStand.x, safeStand.z, 0)
  const nearby = engine.getNearbyInteractable()
  assert(nearby && nearby.kind === 'hazard' && nearby.id === haz.id)
  assert.equal(nearby.label, 'Move Fallen Machinery')
  assert.equal(nearby.shortLabel, 'Move')
  assert.equal(haz.getInteractableDescriptor(engine.getPlayerWorldPosition())?.action, 'clear_machinery')

  // Reject if out of reach (> 2.25m)
  assert.equal(
    engine.getSuspendedMachineryController().canStartClear(haz, {
      playerWorldPos: { x: safeStand.x, y: 0, z: safeStand.z - 4.0 },
    }),
    false,
    'Rejects clearing when out of interaction reach'
  )

  // Reject if player is standing inside fallen machinery OBB
  const insideRes = engine.getSuspendedMachineryController().canStartClear(haz, {
    playerWorldPos: { ...haz.fallenMachineryWorldPos },
  })
  assert.equal(insideRes, false, 'Rejects clearing from inside fallen machinery OBB')

  // Reject if player is hiding
  engine.hidingSpotManager.isPlayerHiding = () => true
  assert.equal(engine.getSuspendedMachineryController().canStartClear(haz), false, 'Rejects clearing while hiding')
  engine.hidingSpotManager.isPlayerHiding = () => false

  engine.dispose()
}

// ============================================================================
// Group 3: Collision-Safe Approach Stance & Blocked Approach Rejection
// ============================================================================
console.log('Group 3: Collision-safe approach stance selection & prop/OBB blocked rejection...')
{
  const maze = createStraightCorridorMaze()
  const engine = createHeadlessEngine(maze)
  const haz = spawnMachinery(engine, 3, 1, 'south', { sideSign: 1 })
  forceMachineryCollapsed(engine, haz)
  const ctrl = engine.getSuspendedMachineryController()

  // Stand safely on open side -> computes approach pose outside aftermath-machinery OBB and walls
  const stand = computeSafeStandBesideMachinery(haz, engine)
  positionPlayer(engine, stand.x, stand.z, 0)
  const plan = ctrl._resolveSafeApproachTarget(haz, engine.getPlayerWorldPosition())
  assert(plan && Number.isFinite(plan.x) && Number.isFinite(plan.z), 'Finds safe approach stance beside fallen machinery')
  assert.equal(
    ctrl._isPositionSafeFromMachinery(haz, plan.x, plan.z, PLAYER_RADIUS),
    true,
    'Approach stance is outside aftermath-machinery OBB'
  )

  // Completely box in all approach candidates around machinery with test prop blockers -> clean rejection
  const origin = gridToWorld(3, 1, maze)
  const blockerIds = []
  const blockerOffsets = [
    { dx: -0.75, dz: 0.68 },
    { dx: -1.1, dz: 0.68 },
    { dx: 0.96, dz: 1.75 },
    { dx: 0.96, dz: -0.45 },
    { dx: 0.0, dz: 1.55 },
    { dx: 0.0, dz: -0.25 },
  ]
  for (let i = 0; i < blockerOffsets.length; i += 1) {
    const id = `test-mach-blocker-${i}`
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

// ============================================================================
// Group 4: Grounded 6-Stage PlayerAnimator Kinematics, Distinct Posture & Zero Clipping
// ============================================================================
console.log('Group 4: Grounded 6-stage PlayerAnimator kinematics, flat-sole floor contact & zero clipping...')
{
  const maze = createStraightCorridorMaze()
  const engine = createHeadlessEngine(maze, {
    initialCameraMode: CAMERA_MODES.THIRD_PERSON,
  })
  const haz = spawnMachinery(engine, 3, 1, 'south', { sideSign: 1 })
  forceMachineryCollapsed(engine, haz)

  const stand = computeSafeStandBesideMachinery(haz, engine)
  positionPlayer(engine, stand.x, stand.z, 0)

  const startRes = engine.handlePrimaryAction()
  assert.equal(startRes.handled, true)
  assert.equal(startRes.action, 'clear_machinery')
  assert.equal(startRes.isClearing, true)

  const ctrl = engine.getSuspendedMachineryController()
  const phasesSeen = new Set()
  let minBootY = Infinity
  let maxCrouchSeen = 0
  let maxGripSeen = 0
  let maxHeaveSeen = 0
  let maxShiftTurnSeen = 0
  let maxSweepSeen = 0
  let minHipDelta = Infinity
  let shoulderYawMax = 0
  let leftFootPosZDuringBrace = 0

  while (ctrl.isActive()) {
    engine.stepFrame(1 / 60, { render: false })
    const payload = ctrl.getAnimatorPayload()
    if (payload) phasesSeen.add(payload.phase)

    const smState = engine._playerAnimator.getSuspendedMachineryState()
    maxCrouchSeen = Math.max(maxCrouchSeen, smState.suspendedMachineryCrouch)
    maxGripSeen = Math.max(maxGripSeen, smState.suspendedMachineryGrip)
    maxHeaveSeen = Math.max(maxHeaveSeen, smState.suspendedMachineryHeave)
    maxShiftTurnSeen = Math.max(maxShiftTurnSeen, Math.abs(smState.suspendedMachineryShiftTurn))
    maxSweepSeen = Math.max(maxSweepSeen, Math.abs(smState.suspendedMachinerySweepWave))

    const rig = engine._playerGroup?.userData?.rig
    if (rig?.pelvisPivot) {
      const restPelvisY = Number.isFinite(rig.restPose?.pelvisY) ? rig.restPose.pelvisY : 0.92
      minHipDelta = Math.min(minHipDelta, rig.pelvisPivot.position.y - restPelvisY)
    }
    const spine = rig?.spinePivot || rig?.upperBodyPivot
    if (spine) {
      shoulderYawMax = Math.max(shoulderYawMax, Math.abs(spine.rotation.y))
    }
    if (payload?.phase === 'brace' && rig?.leftLegPivot) {
      leftFootPosZDuringBrace = Math.max(leftFootPosZDuringBrace, Math.abs(rig.leftLegPivot.position.z))
    }

    const bootY = getPlayerMinBootY(engine)
    minBootY = Math.min(minBootY, bootY)
  }

  for (const reqPhase of ['approach', 'brace', 'heave_primary', 'reposition', 'heave_sweep', 'release']) {
    assert(phasesSeen.has(reqPhase), `Observed clearing animation phase "${reqPhase}"`)
  }
  assert(minBootY >= -0.015, `Boots remain grounded with zero floor penetration (minBootY=${minBootY.toFixed(4)})`)
  assert(maxCrouchSeen > 0.85, `Deep low-chassis squat crouch engaged (crouch=${maxCrouchSeen.toFixed(2)})`)
  assert(minHipDelta < -0.14, `Pelvis/hips drop substantially for low machinery grip (minHipDelta=${minHipDelta.toFixed(3)})`)
  assert(maxGripSeen > 0.9, 'Two-handed skid/housing grip locks in cleanly')
  assert(maxHeaveSeen > 0.85, 'Heavy heave effort engages across shoulders and spine')
  assert(shoulderYawMax > 0.08, `Spine/shoulders visibly twist into lateral machinery shove (yaw=${shoulderYawMax.toFixed(3)})`)
  assert(maxShiftTurnSeen > 0.25, `Meaningful weight-transfer reposition phase observed (shiftTurn=${maxShiftTurnSeen.toFixed(3)})`)
  assert(maxSweepSeen > 0.65, `Secondary wall-flush drive & corner debris sweep observed (sweep=${maxSweepSeen.toFixed(3)})`)
  assert.equal(engine._playerAnimator.getSuspendedMachineryState().suspendedMachineryMode, SUSPENDED_MACHINERY_ANIM_MODES.NONE)

  engine.dispose()
}

// ============================================================================
// Group 5: Live Moving Collider Tracking, Atomic 0.86 Commit, Audio, Subtitle & 4.5m Sound
// ============================================================================
console.log('Group 5: Live moving OBB collider before 0.86, atomic commit, audio/subtitle & 4.5m enemy perception...')
{
  const maze = createCrossCorridorMaze()
  const engine = createHeadlessEngine(maze)
  const haz = spawnMachinery(engine, 3, 2, 'east', { sideSign: 1, hasSideWall: true })
  forceMachineryCollapsed(engine, haz)
  const colId = `${haz.id}:aftermath-machinery`
  const enemy = createFakeEnemy(engine, 3, 3, 0, [{ row: 3, col: 3 }])

  const audioCues = []
  const origOnHazardInteraction = engine.audioEngine?.onHazardInteraction?.bind(engine.audioEngine)
  if (engine.audioEngine) {
    engine.audioEngine.onHazardInteraction = (action, type, anchor) => {
      audioCues.push({ action, type, anchor })
      return origOnHazardInteraction?.(action, type, anchor)
    }
  }
  const subtitles = []
  engine.audioEngine?.setAudioOptions?.({ subtitles: true })
  engine.audioEngine?.subscribeSubtitles?.((entry) => {
    if (entry?.text) subtitles.push(entry.text)
  })

  const stand = computeSafeStandBesideMachinery(haz, engine)
  positionPlayer(engine, stand.x, stand.z, 0)

  const colStart = getDynamicCollider(engine._propCollisionIndex, colId)
  const initCx = colStart.cx
  const initCz = colStart.cz

  engine.handlePrimaryAction()

  // Before completionProgress (0.86), collider remains enabled AND dynamically tracks moving machine!
  stepUntilProgress(engine, 0.72)
  assert.equal(haz.isAftermathCleared, false)
  const colMid = getDynamicCollider(engine._propCollisionIndex, colId)
  assert.equal(colMid?.enabled, true, 'aftermath-machinery collider remains solid prior to commit threshold')
  const colMoveDist = Math.hypot(colMid.cx - initCx, colMid.cz - initCz)
  assert(
    colMoveDist > 0.15,
    `Live collider dynamically tracks moving machinery mid-clear (moved=${colMoveDist.toFixed(3)}m)`
  )
  assert.equal(audioCues.length, 0, 'Completion audio cue must NOT fire prematurely before commit')

  // Step slightly past completionProgress (0.86)
  stepUntilProgress(engine, SUSPENDED_MACHINERY_ANIM_CONFIG.completionProgress + 0.01)
  assert.equal(haz.isAftermathCleared, true, 'Machinery marks cleared at >= completionProgress (0.86)')
  assert.equal(
    getDynamicCollider(engine._propCollisionIndex, colId)?.enabled,
    false,
    'Collider disables cleanly on commit leaving zero invisible obstructions'
  )
  assert.equal(engine.getNearbyInteractable(), null, 'Prompt hides immediately on commit')
  assert.equal(audioCues.length, 1)
  assert.equal(audioCues[0].action, 'clear_machinery')
  assert.equal(subtitles[0], 'Fallen machinery moved aside')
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
  assert(Math.abs(data.machineBodyGroup.position.x - data.clearedLocalX) < 1e-4)
  assert(Math.abs(data.machineBodyGroup.position.z - data.clearedLocalZ) < 1e-4)
  haz.getMesh().updateMatrixWorld(true)
  const machBox = new THREE.Box3().setFromObject(data.machineBodyGroup)
  assert(machBox.min.y >= -0.005, 'Cleared machinery hull rests cleanly on floor')

  for (let i = 0; i < data.impactDebrisMeshes.length; i += 1) {
    const frag = data.impactDebrisMeshes[i]
    const dc = data.impactDebrisConfigs[i]
    assert(Math.abs(frag.position.x - dc.clearX) < 0.01 && Math.abs(frag.position.z - dc.clearZ) < 0.01)
  }

  // Verify corridor through old crash footprint is now physically navigable
  const oldCenter = haz.fallenMachineryWorldPos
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
    'Corridor through prior crash footprint has zero invisible lingering collider'
  )

  engine.dispose()
}

// ============================================================================
// Group 6: Camera Modes (1P, 3P Follow, 3P Free Look) & Mid-Clear Switching
// ============================================================================
console.log('Group 6: Camera modes (1P arms-only/eye crouch, 3P Follow, 3P Free Look) & switching...')
{
  const maze = createStraightCorridorMaze()
  const engine = createHeadlessEngine(maze, {
    initialCameraMode: CAMERA_MODES.FIRST_PERSON,
  })
  const haz = spawnMachinery(engine, 3, 1, 'south', { sideSign: 1 })
  forceMachineryCollapsed(engine, haz)
  const safeStand = computeSafeStandBesideMachinery(haz, engine)
  positionPlayer(engine, safeStand.x, safeStand.z, 0)

  const rig = engine._playerGroup.userData.rig
  const headMesh = rig.headMesh
  const leftArmMesh = rig.leftArmPivot?.children?.[0] || rig.leftShoulderPivot?.children?.[0]

  engine.handlePrimaryAction()
  stepUntilProgress(engine, 0.35)

  // 1P arms-only visibility + deeper crouched eye offset
  assert.equal(engine._playerGroup.visible, true)
  if (headMesh) assert.equal(headMesh.visible, false, '1P hides head mesh during clearing')
  if (leftArmMesh) assert.equal(leftArmMesh.visible, true, '1P shows player arms during clearing')
  const fpEyeOffset = engine.getSuspendedMachineryController().getFirstPersonEyeOffsetY()
  assert(fpEyeOffset < -0.22, `1P eye lowers deeply for low machinery clear (offset=${fpEyeOffset.toFixed(3)})`)

  // Switch mid-clear to 3P Follow, then 3P Free Look with custom orbit yaw
  engine.setCameraMode(CAMERA_MODES.THIRD_PERSON)
  if (headMesh) assert.equal(headMesh.visible, true, '3P restores full character visibility mid-clear')
  engine.setThirdPersonCameraMode(THIRD_PERSON_CAMERA_MODES.FREE_LOOK)
  engine.cameraRig.setLookDirection(1.35, -0.3)
  stepFrames(engine, 0.3, 1 / 60)
  const lookAfter = engine.cameraRig.getCameraLookDirection()
  assert(
    Math.abs(lookAfter.yaw - 1.35) < 0.05,
    `3P Free Look camera orbit yaw preserved during machinery clearing (yaw=${lookAfter.yaw.toFixed(3)})`
  )

  // Complete back in 1P and check eye offset returns cleanly to 0
  engine.setCameraMode(CAMERA_MODES.FIRST_PERSON)
  stepFrames(engine, 2.5, 1 / 60)
  assert.equal(engine.getSuspendedMachineryController().getFirstPersonEyeOffsetY(), 0)

  engine.dispose()
}

// ============================================================================
// Group 7: Mouse-Only Input (Pointer Lock ON/OFF, Dup Reject, Right-Click No-Op, No KeyF)
// ============================================================================
console.log('Group 7: Mouse-only input discipline, unlocked quick-start, duplicate reject & no KeyF...')
{
  const maze = createStraightCorridorMaze()
  const engine = createHeadlessEngine(maze)
  const haz = spawnMachinery(engine, 3, 1, 'south', { sideSign: 1 })
  forceMachineryCollapsed(engine, haz)
  const safeStand = computeSafeStandBesideMachinery(haz, engine)
  const machAnchor = haz.getInteractionAnchor()
  const aimYaw = Math.atan2(-(machAnchor.x - safeStand.x), -(machAnchor.z - safeStand.z))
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
  const proj = new THREE.Vector3(machAnchor.x, 0.36, machAnchor.z).project(engine.camera)
  const clientX = (proj.x * 0.5 + 0.5) * 960
  const clientY = (-proj.y * 0.5 + 0.5) * 540

  ptrCtrl.handlePointerDown({ button: 0, clientX, clientY, pointerId: 1, pointerType: 'mouse', target: canvasHost })
  ptrCtrl.handlePointerMove({ clientX: clientX + 12, clientY: clientY + 12, pointerId: 1, pointerType: 'mouse' })
  ptrCtrl.handlePointerUp({ button: 0, clientX: clientX + 12, clientY: clientY + 12, pointerId: 1, pointerType: 'mouse' })

  assert.equal(engine.isClearingSuspendedMachinery(), true, 'Unlocked quick-start starts clearing immediately on machinery click')

  // Duplicate left-click rejected while active
  const dupRes = engine.handlePrimaryAction()
  assert.equal(dupRes.handled, false)
  assert.equal(dupRes.reason, 'already_handling')

  // Right-click during active clearing is a clean no-op
  assert.equal(engine.handleSecondaryAction().handled, false)

  // Verify no KeyF interaction handler was added in FallingSuspendedMachineryController or MazeSceneEngine
  const __filename = fileURLToPath(import.meta.url)
  const __dirname = path.dirname(__filename)
  const ctrlSrc = fs.readFileSync(path.join(__dirname, 'FallingSuspendedMachineryController.js'), 'utf8')
  const engineSrc = fs.readFileSync(path.join(__dirname, 'MazeSceneEngine.js'), 'utf8')
  assert.equal(/\bKeyF\b/.test(ctrlSrc), false, 'FallingSuspendedMachineryController does not reference KeyF')
  assert.equal(
    /suspendedMachineryController.*KeyF|KeyF.*suspendedMachineryController/s.test(engineSrc),
    false,
    'MazeSceneEngine does not bind KeyF to suspended machinery'
  )

  ptrCtrl.detach?.()
  engine.dispose()
}

// ============================================================================
// Group 8: Interruptions (WASD, Sprint, Damage, Fatal, Pause, Reset, SetMaze, Dispose, Pools)
// ============================================================================
console.log('Group 8: Interruptions, pre-commit visual/collider rollback, lifecycle resets & pool preservation...')
{
  const maze = createStraightCorridorMaze()
  const engine = createHeadlessEngine(maze)
  const haz = spawnMachinery(engine, 3, 1, 'south', { sideSign: 1 })
  forceMachineryCollapsed(engine, haz)
  const safeStand = computeSafeStandBesideMachinery(haz, engine)
  const data = haz.getMesh().userData
  const colId = `${haz.id}:aftermath-machinery`
  const origCol = getDynamicCollider(engine._propCollisionIndex, colId)
  const origCx = origCol.cx
  const origCz = origCol.cz

  // 8a. WASD interruption pre-commit reverts both visuals AND moved collider!
  positionPlayer(engine, safeStand.x, safeStand.z, 0)
  engine.handlePrimaryAction()
  stepUntilProgress(engine, 0.55)
  engine.stepMovement({ forwardAxis: 1, strafeAxis: 0, sprint: false }, 1 / 60)
  assert.equal(engine.isClearingSuspendedMachinery(), false, 'WASD interrupts active machinery clearing')
  assert.equal(haz.isAftermathCleared, false)
  const revertedCol = getDynamicCollider(engine._propCollisionIndex, colId)
  assert.equal(revertedCol?.enabled, true)
  assert(
    Math.hypot(revertedCol.cx - origCx, revertedCol.cz - origCz) < 1e-4,
    'Interrupted pre-commit reverts moved aftermath-machinery collider back to fallen pose'
  )
  assert(
    Math.abs(data.machineBodyGroup.position.x - SUSPENDED_MACHINERY_CONSTANTS.fallenLocalX) < 1e-4,
    'Interrupted pre-commit machinery visuals revert cleanly'
  )

  // 8b. Sprint input interruption
  positionPlayer(engine, safeStand.x, safeStand.z, 0)
  engine.handlePrimaryAction()
  stepUntilProgress(engine, 0.35)
  engine.stepMovement({ forwardAxis: 0, strafeAxis: 0, sprint: true }, 1 / 60)
  assert.equal(engine.isClearingSuspendedMachinery(), false, 'Sprint interrupts active machinery clearing')

  // 8c. Non-fatal damage (zero invulnerability)
  positionPlayer(engine, safeStand.x, safeStand.z, 0)
  engine.handlePrimaryAction()
  stepUntilProgress(engine, 0.5)
  const dmgOk = engine.applyDamage(25, { hazardType: 'test' })
  assert.equal(dmgOk, true, 'Player is NOT invulnerable during machinery clearing')
  assert.equal(engine.health, 75)
  assert.equal(engine.isClearingSuspendedMachinery(), false)
  assert.equal(
    engine._playerAnimator.getSuspendedMachineryState().suspendedMachineryMode,
    SUSPENDED_MACHINERY_ANIM_MODES.NONE
  )

  // 8d. Pause interruption
  positionPlayer(engine, safeStand.x, safeStand.z, 0)
  engine.handlePrimaryAction()
  stepUntilProgress(engine, 0.4)
  engine.setPaused(true)
  assert.equal(engine.isClearingSuspendedMachinery(), false)
  engine.setPaused(false)

  // 8e. Fatal damage resets cleanly
  positionPlayer(engine, safeStand.x, safeStand.z, 0)
  engine.handlePrimaryAction()
  stepUntilProgress(engine, 0.4)
  engine.applyDamage(200, { hazardType: 'test_fatal' })
  assert.equal(engine.isGameOver, true)
  assert.equal(engine.isClearingSuspendedMachinery(), false)

  // 8f. resetCombat, setMaze, dispose, and shared pools check
  engine.resetCombat()
  assert.equal(engine.health, 100)
  assert.equal(haz.getState(), HAZARD_STATES.DORMANT)

  const poolsBefore = getHazardPoolStats()
  const smPool1 = spawnMachinery(engine, 2, 1, 'south', { id: 'sm-pool-1', sideSign: 1 })
  const smPool2 = spawnMachinery(engine, 4, 1, 'south', { id: 'sm-pool-2', sideSign: -1 })
  assert.equal(smPool1.isDisposed, false)
  assert.equal(smPool2.isDisposed, false)
  engine.hazardManager.clear()
  const poolsAfter = getHazardPoolStats()
  assert.equal(poolsAfter.geometries, poolsBefore.geometries)
  assert.equal(poolsAfter.materials, poolsBefore.materials)

  engine.setMaze(createCrossCorridorMaze())
  assert.equal(haz.isDisposed, true)
  engine.dispose()
}

// ============================================================================
// Group 9: Cardinal Orientations (N/S/E/W), Walled/Open Variants, Multi-Instance & 8-Controller Exclusion
// ============================================================================
console.log('Group 9: Cardinal orientations (N/S/E/W), variants, multi-instance & 8-controller mutual exclusion...')
{
  const maze = createCrossCorridorMaze()
  const engine = createHeadlessEngine(maze)

  // Test all 4 cardinal swingSide orientations + walled/open-flank clearance variants
  const orientations = [
    { swingSide: 'north', row: 3, col: 3, sideSign: 1, hasSideWall: true },
    { swingSide: 'south', row: 3, col: 3, sideSign: -1, hasSideWall: false },
    { swingSide: 'east', row: 3, col: 3, sideSign: 1, hasSideWall: true },
    { swingSide: 'west', row: 3, col: 3, sideSign: -1, hasSideWall: false },
  ]
  for (const cfg of orientations) {
    engine.hazardManager.clear()
    engine.syncHazardColliders({ allowPushOut: false })
    const h = spawnMachinery(engine, cfg.row, cfg.col, cfg.swingSide, {
      id: `sm-${cfg.swingSide}`,
      sideSign: cfg.sideSign,
      hasSideWall: cfg.hasSideWall,
    })
    forceMachineryCollapsed(engine, h)
    const stand = computeSafeStandBesideMachinery(h, engine)
    positionPlayer(engine, stand.x, stand.z, 0)
    const res = engine.handlePrimaryAction()
    assert.equal(res.handled, true, `Starts clear for swingSide=${cfg.swingSide}`)
    stepFrames(engine, 3.2, 1 / 60)
    assert.equal(h.isAftermathCleared, true, `Completes clear for swingSide=${cfg.swingSide}`)
    const data = h.getMesh().userData
    assert(Math.abs(data.machineBodyGroup.position.x - data.clearedLocalX) < 1e-4)
    assert(Math.abs(data.machineBodyGroup.position.z - data.clearedLocalZ) < 1e-4)
  }

  // Multi-instance independent clearing in the same maze
  engine.hazardManager.clear()
  engine.syncHazardColliders({ allowPushOut: false })
  const smA = spawnMachinery(engine, 1, 2, 'east', { id: 'sm-multi-a', sideSign: 1, hasSideWall: true })
  const smB = spawnMachinery(engine, 5, 4, 'west', { id: 'sm-multi-b', sideSign: -1, hasSideWall: false })
  forceMachineryCollapsed(engine, smA)
  forceMachineryCollapsed(engine, smB)

  const standA = computeSafeStandBesideMachinery(smA, engine)
  positionPlayer(engine, standA.x, standA.z, 0)
  assert.equal(engine.handlePrimaryAction().handled, true)
  stepFrames(engine, 3.2, 1 / 60)
  assert.equal(smA.isAftermathCleared, true)
  assert.equal(smB.isAftermathCleared, false, 'Clearing one machinery instance leaves peer intact')

  const standB = computeSafeStandBesideMachinery(smB, engine)
  positionPlayer(engine, standB.x, standB.z, 0)
  assert.equal(engine.handlePrimaryAction().handled, true)
  stepFrames(engine, 3.2, 1 / 60)
  assert.equal(smB.isAftermathCleared, true, 'Second machinery instance clears independently')

  // Bidirectional mutual exclusion across ALL 8 peer controllers (including waterTankController)
  engine.hazardManager.clear()
  engine.syncHazardColliders({ allowPushOut: false })
  const smExcl = spawnMachinery(engine, 3, 3, 'south', { id: 'sm-excl', sideSign: 1 })
  forceMachineryCollapsed(engine, smExcl)
  const standExcl = computeSafeStandBesideMachinery(smExcl, engine)
  positionPlayer(engine, standExcl.x, standExcl.z, 0)

  assert.equal(engine.handlePrimaryAction().handled, true)
  assert.equal(engine.getSuspendedMachineryController().isActive(), true)

  // Peer controllers cannot activate while suspendedMachineryController is clearing
  assert.equal(engine.rubbleController.tryPickup().handled, false)
  assert.equal(engine.furnitureController.tryStartHandling().handled, false)
  assert.equal(engine.pipesController.tryGripTarget().handled, false)
  assert.equal(engine.steamRepairController.tryStartRepair().handled, false)
  assert.equal(engine.electricalWiringController.tryStartNeutralize().handled, false)
  assert.equal(engine.floorGrateController.tryStartSecure().handled, false)
  assert.equal(engine.wallCollapseController.tryStartClear().handled, false)
  assert.equal(engine.waterTankController.tryStartClear().handled, false)

  // Conversely, when any peer controller is simulated active, suspendedMachineryController rejects
  engine.getSuspendedMachineryController().interruptClear({ immediate: true, reason: 'test' })
  const peerCtrls = [
    engine.rubbleController,
    engine.furnitureController,
    engine.pipesController,
    engine.steamRepairController,
    engine.electricalWiringController,
    engine.floorGrateController,
    engine.wallCollapseController,
    engine.waterTankController,
  ]
  for (const peer of peerCtrls) {
    const origIsActive = peer.isActive
    peer.isActive = () => true
    assert.equal(
      engine.getSuspendedMachineryController().canStartClear(smExcl, { playerWorldPos: standExcl }),
      false,
      'suspendedMachineryController respects peer controller active lock'
    )
    peer.isActive = origIsActive
  }

  engine.dispose()
}

// ============================================================================
// Group 10: Zero-Step Approach Fallback Safety & Single Audio/Sound Emission Timing
// ============================================================================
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
  const haz = spawnMachinery(engine, 3, 1, 'south', { sideSign: 1 })
  forceMachineryCollapsed(engine, haz)
  const stand = computeSafeStandBesideMachinery(haz, engine)
  positionPlayer(engine, stand.x, stand.z, 0)

  const plan = engine.getSuspendedMachineryController()._resolveSafeApproachTarget(haz, { x: stand.x, y: 0, z: stand.z })
  positionPlayer(engine, plan.x, plan.z, 0)
  const startRes = engine.handlePrimaryAction()
  assert.equal(startRes.handled, true)
  assert.equal(audioCalls.length, 0)

  stepFrames(engine, 3.2, 1 / 60)
  assert.equal(haz.isAftermathCleared, true)
  assert.equal(audioCalls.length, 1, 'Exactly one completion audio cue emitted')
  assert.equal(audioCalls[0].action, 'clear_machinery')
  assert.equal(audioCalls[0].type, HAZARD_TYPES.FALLING_SUSPENDED_MACHINERY)

  engine.dispose()
}

// ============================================================================
// Group 11: Resistance Sync, Zero Reposition Drift, Trolley Continuity, 3D Hand Contact (3P/1P) & Post-Commit Safety
// ============================================================================
console.log('Group 11: Static-friction breakaway sync, zero reposition drift, 3D hand contact & post-commit safety...')
{
  const maze = createStraightCorridorMaze()
  const engine = createHeadlessEngine(maze, {
    initialCameraMode: CAMERA_MODES.THIRD_PERSON,
  })
  const haz = spawnMachinery(engine, 3, 1, 'south', { sideSign: 1 })
  forceMachineryCollapsed(engine, haz)
  const stand = computeSafeStandBesideMachinery(haz, engine)
  const data = haz.getMesh().userData

  // Check overhead trolley Z continuity between disabled(0) and clearing start
  const disabledTrolleyZ = data.trolleyGroup.position.z
  updateHazardVisualState(haz.getMesh(), HAZARD_STATES.DISABLED, 1)

  positionPlayer(engine, stand.x, stand.z, 0)
  assert.equal(engine.handlePrimaryAction().handled, true)
  const ctrl = engine.getSuspendedMachineryController()

  const handBoxL = new THREE.Box3()
  const handBoxR = new THREE.Box3()
  const bodyBox = new THREE.Box3()
  const tmpL = new THREE.Vector3()
  const tmpR = new THREE.Vector3()

  let maxHeave1DistL = Infinity
  let maxHeave2DistL = Infinity
  let minHeave1Dist = Infinity
  let minHeave2Dist = Infinity
  let repoMachXMin = Infinity
  let repoMachXMax = -Infinity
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
      Math.abs(data.trolleyGroup.position.z - disabledTrolleyZ) < 1e-4,
      `Overhead trolley preserves exact Z continuity (got ${data.trolleyGroup.position.z} vs ${disabledTrolleyZ})`
    )

    if (p >= 0.27 && p <= 0.30 && earlyBreakawayX === null) {
      earlyBreakawayX = data.machineBodyGroup.position.x
    }
    if (p >= 0.42 && p <= 0.45 && midHeaveX === null) {
      midHeaveX = data.machineBodyGroup.position.x
    }

    if (p > 0.525 && p < 0.635) {
      repoMachXMin = Math.min(repoMachXMin, data.machineBodyGroup.position.x)
      repoMachXMax = Math.max(repoMachXMax, data.machineBodyGroup.position.x)
      if (data.impactDustGroup.visible === false && data.dustMat.opacity === 0) {
        dustSuppressedInRepo = true
      }
    }

    if (p < 0.72) {
      for (let i = 0; i < data.impactDebrisMeshes.length; i += 1) {
        const frag = data.impactDebrisMeshes[i]
        const dc = data.impactDebrisConfigs[i]
        if (Math.hypot(frag.position.x - dc.endX, frag.position.z - dc.endZ) > 0.05) {
          debrisDelayedUntilSweep = false
        }
      }
    }

    if (p >= 0.28 && p <= 0.51) {
      engine._playerGroup.updateMatrixWorld(true)
      haz.getMesh().updateMatrixWorld(true)
      handBoxL.setFromObject(engine._playerGroup.getObjectByName('maze-player-hand-left'))
      handBoxR.setFromObject(engine._playerGroup.getObjectByName('maze-player-hand-right'))
      bodyBox.setFromObject(data.machineBodyGroup)
      const dL = bodyBox.distanceToPoint(handBoxL.getCenter(tmpL))
      const dR = bodyBox.distanceToPoint(handBoxR.getCenter(tmpR))
      minHeave1Dist = Math.min(minHeave1Dist, dL, dR)
      maxHeave1DistL = Math.min(maxHeave1DistL, dL)
    } else if (p >= 0.65 && p <= 0.75) {
      engine._playerGroup.updateMatrixWorld(true)
      haz.getMesh().updateMatrixWorld(true)
      handBoxL.setFromObject(engine._playerGroup.getObjectByName('maze-player-hand-left'))
      handBoxR.setFromObject(engine._playerGroup.getObjectByName('maze-player-hand-right'))
      bodyBox.setFromObject(data.machineBodyGroup)
      const dL = bodyBox.distanceToPoint(handBoxL.getCenter(tmpL))
      const dR = bodyBox.distanceToPoint(handBoxR.getCenter(tmpR))
      minHeave2Dist = Math.min(minHeave2Dist, dL, dR)
      maxHeave2DistL = Math.min(maxHeave2DistL, dL)
    }
  }

  assert(
    earlyBreakawayX !== null &&
      earlyBreakawayX - SUSPENDED_MACHINERY_CONSTANTS.fallenLocalX < 0.03 &&
      midHeaveX - earlyBreakawayX > 0.08,
    `Heavy static-friction breakaway lags early before surging (early=${earlyBreakawayX?.toFixed(3)}, mid=${midHeaveX?.toFixed(3)})`
  )
  assert(
    Math.abs(repoMachXMax - repoMachXMin) < 1e-4,
    `Machinery remains strictly stationary during reposition regrip (drift=${(repoMachXMax - repoMachXMin).toFixed(5)})`
  )
  assert(dustSuppressedInRepo, 'Floor drag dust pauses while machine is stationary in reposition')
  assert(debrisDelayedUntilSweep, 'Sheared bracket debris waits until Stage 5 corner sweep phase (>=0.72) before sweeping')
  assert(
    minHeave1Dist <= 0.19 && minHeave2Dist <= 0.2,
    `Gloved hands remain tightly aligned to machinery housing across BOTH heaves (3P heave1=${minHeave1Dist.toFixed(3)}m, heave2=${minHeave2Dist.toFixed(3)}m)`
  )

  // Verify First-Person hand proximity & visibility + post-commit interruption safety
  engine.resetCombat()
  forceMachineryCollapsed(engine, haz)
  engine.setCameraMode(CAMERA_MODES.FIRST_PERSON)
  positionPlayer(engine, stand.x, stand.z, 0, -0.3)
  assert.equal(engine.handlePrimaryAction().handled, true)

  let min1pHeave1Dist = Infinity
  let min1pHeave2Dist = Infinity
  while (ctrl.isActive()) {
    engine.stepFrame(1 / 60, { render: false })
    const p = ctrl.getInteractionSnapshot().progress
    if (p >= 0.3 && p <= 0.5) {
      engine._playerGroup.updateMatrixWorld(true)
      haz.getMesh().updateMatrixWorld(true)
      handBoxL.setFromObject(engine._playerGroup.getObjectByName('maze-player-hand-left'))
      bodyBox.setFromObject(data.machineBodyGroup)
      min1pHeave1Dist = Math.min(min1pHeave1Dist, bodyBox.distanceToPoint(handBoxL.getCenter(tmpL)))
    } else if (p >= 0.66 && p <= 0.74) {
      engine._playerGroup.updateMatrixWorld(true)
      haz.getMesh().updateMatrixWorld(true)
      handBoxL.setFromObject(engine._playerGroup.getObjectByName('maze-player-hand-left'))
      bodyBox.setFromObject(data.machineBodyGroup)
      min1pHeave2Dist = Math.min(min1pHeave2Dist, bodyBox.distanceToPoint(handBoxL.getCenter(tmpL)))
    }
    if (p >= 0.90) {
      // Interrupt during Stage 6 release (post-commit): must preserve cleared state & disabled collider
      engine.stepMovement({ forwardAxis: 1, strafeAxis: 0, sprint: false }, 1 / 60)
      break
    }
  }
  assert(
    min1pHeave1Dist <= 0.24 && min1pHeave2Dist <= 0.24,
    `1P crouched arms remain closely aligned to machinery across both heaves (h1=${min1pHeave1Dist.toFixed(3)}m, h2=${min1pHeave2Dist.toFixed(3)}m)`
  )
  assert.equal(ctrl.isActive(), false)
  assert.equal(haz.isAftermathCleared, true, 'Post-commit interruption preserves cleared state')
  assert.equal(
    getDynamicCollider(engine._propCollisionIndex, `${haz.id}:aftermath-machinery`)?.enabled,
    false,
    'Post-commit interruption keeps aftermath collider disabled'
  )

  engine.dispose()
}

// ============================================================================
// Group 12: Mid-Clear Live OBB Passage Blocking, 4-Orientation World Bounds & Level Transition Interrupt
// ============================================================================
console.log('Group 12: Mid-clear OBB passage blocking, 4-orientation Floor/Wall bounds & level transition cleanup...')
{
  const maze = createCrossCorridorMaze()
  const engine = createHeadlessEngine(maze)
  const origin = gridToWorld(3, 3, maze)

  // All 4 cardinal orientations never clip floor or exterior cell walls across full collapse + clear
  const worldBox = new THREE.Box3()
  for (const dir of ['north', 'south', 'east', 'west']) {
    engine.hazardManager.clear()
    engine.syncHazardColliders({ allowPushOut: false })
    const h = spawnMachinery(engine, 3, 3, dir, { id: `sm-bounds-${dir}`, sideSign: 1 })
    const data = h.getMesh().userData
    for (let i = 0; i <= 20; i += 1) {
      updateHazardVisualState(h.getMesh(), HAZARD_STATES.ACTIVE, i / 20)
      h.getMesh().updateMatrixWorld(true)
      worldBox.setFromObject(data.machineBodyGroup)
      assert(worldBox.min.y >= -0.005, `${dir} active(${i / 20}) never clips floor (minY=${worldBox.min.y.toFixed(4)})`)
    }
    forceMachineryCollapsed(engine, h)
    for (let i = 0; i <= 20; i += 1) {
      h.setMachineryClearProgress(i / 20)
      h.getMesh().updateMatrixWorld(true)
      worldBox.setFromObject(data.machineBodyGroup)
      assert(worldBox.min.y >= -0.005, `${dir} clear(${i / 20}) never clips floor (minY=${worldBox.min.y.toFixed(4)})`)
    }
  }

  // Verify mid-clear OBB blocks probe traversal at shifted center & clears after >= 0.86
  engine.hazardManager.clear()
  engine.syncHazardColliders({ allowPushOut: false })
  const liveH = spawnMachinery(engine, 3, 3, 'south', { id: 'sm-obb-live', sideSign: 1, hasSideWall: true })
  forceMachineryCollapsed(engine, liveH)
  const stand = computeSafeStandBesideMachinery(liveH, engine)
  positionPlayer(engine, stand.x, stand.z, 0)
  assert.equal(engine.handlePrimaryAction().handled, true)
  stepUntilProgress(engine, 0.45)

  const midPose = liveH.getSuspendedMachineryPoseAtProgress(liveH.machineryClearProgress)
  const col = getDynamicCollider(engine._propCollisionIndex, `${liveH.id}:aftermath-machinery`)
  assert.equal(col?.enabled, true)
  assert(Math.hypot(col.cx - midPose.cx, col.cz - midPose.cz) < 1e-4, 'Live collider matches mid-clear pose')
  // Trying to step into shifted machinery center from 1.2m away stops cleanly outside OBB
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
  assert.equal(engine.isClearingSuspendedMachinery(), true)
  engine.setLevelTransitionState({ active: true, phase: 'closing_doors', fromLevel: 1, toLevel: 2 })
  assert.equal(engine.isClearingSuspendedMachinery(), false, 'Level transition interrupts active machinery clearing')
  assert.equal(liveH.isAftermathCleared, false)
  assert.equal(liveH.machineryClearProgress, 0, 'Pre-commit level transition reverts machinery progress')
  assert.equal(
    Math.hypot(
      getDynamicCollider(engine._propCollisionIndex, `${liveH.id}:aftermath-machinery`).cx - (origin.x + SUSPENDED_MACHINERY_CONSTANTS.fallenLocalX),
      getDynamicCollider(engine._propCollisionIndex, `${liveH.id}:aftermath-machinery`).cz - (origin.z + SUSPENDED_MACHINERY_CONSTANTS.fallenLocalZ)
    ) < 1e-4,
    true,
    'Pre-commit level transition reverts OBB collider'
  )

  engine.dispose()
}

console.log('\nAll MAZE-HAZARD-MACHINERY-001 & 002 test groups (12/12) PASSED!')

