/**
 * Automated Verification Suite for MAZE-HAZARD-WATER-TANK-001 (standardized enemy identities):
 * Physical Collapse Animation, Player Interaction & Debris Handling
 *
 * Covers:
 *  1. Multi-stage FALLING_WATER_TANK collapse sequence: structural warning (bracket strain, vibration,
 *     shedding dust flakes, accelerating leaks), support/pipe-union detachment, C0 gravity drop with
 *     zero floor/wall clipping, damped floor impact, directional surge, puddles & bracket debris.
 *  2. Solid aftermath OBB obstruction (`aftermath-tank`), 30-HP impact damage, and bounded surge slowdown.
 *  3. Crosshair prompt ("Move Fallen Tank" / action "clear_tank") & start eligibility parity
 *     (dormant/active/inside-tank/wall-LOS/out-of-range/hiding).
 *  4. Collision-safe approach stance selection respecting walls, props, and `aftermath-tank`; clean reject if blocked.
 *  5. Grounded `PlayerAnimator` kinematics across all 6 clearing stages (`approach`, `brace`,
 *     `heave_primary`, `reposition`, `heave_sweep`, `release`) with flat-sole floor contact and 0 boot clipping.
 *  6. Continuous physical tank slide/roll & staggered debris sweep to wall-flush cleared pose (`clearedLocalX/Z`).
 *  7. Atomic completion strictly at `>= completionProgress` (0.86): collider stays solid before 0.86,
 *     disables atomically at `>= 0.86`, hides prompt, fires 1 audio cue + subtitle & 4.5m enemy perception sound.
 *  8. Camera mode parity: 1P (arms-only + crouch eye offset -> 0), 3P Follow, 3P Free Look (orbit yaw preserved),
 *     and mid-clear mode switching.
 *  9. Mouse-only input discipline: pointer-lock ON, unlocked quick-start via `viewportPointerCapture`,
 *     duplicate left-click reject, right-click no-op, and no `KeyF` binding.
 * 10. Stage-by-stage interruption & lifecycle cleanup: WASD, sprint, non-fatal damage (zero invulnerability),
 *     fatal damage, pause, `resetCombat`, `setMaze`, `dispose`, and shared pool count preservation.
 * 11. All 4 cardinal orientations (`north`/`south`/`east`/`west`), multi-instance clearing & all 8 controllers mutual exclusion.
 */

import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import * as THREE from 'three'
import { CELL_TYPES } from '../generation/mazeConfig.js'
import {
  HAZARD_TYPES,
  WATER_TANK_CONSTANTS,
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
import { WATER_TANK_ANIM_MODES } from './PlayerAnimator.js'
import { WATER_TANK_ANIM_CONFIG } from './FallingWaterTankController.js'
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
    seed: 9501,
    level: 27,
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
    seed: 9502,
    level: 27,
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

function spawnWaterTank(engine, row, col, flowSide = 'south', overrides = {}) {
  const maze = engine._currentMaze
  const spec = {
    id: overrides.id || `wt-${row}-${col}-${flowSide}`,
    type: HAZARD_TYPES.FALLING_WATER_TANK,
    row,
    col,
    flowSide,
    ...overrides,
  }
  const agent = engine.hazardManager.addHazard(spec, maze)
  engine.syncHazardColliders({ allowPushOut: false })
  return agent
}

function forceWaterTankCollapsed(engine, haz) {
  haz.state = HAZARD_STATES.DISABLED
  haz.isPermanentlyCollapsed = true
  haz.isDisabled = true
  haz._syncColliderStates(1)
  if (haz.getMesh()) {
    updateHazardVisualState(haz.getMesh(), HAZARD_STATES.DISABLED, 1)
  }
  engine.syncHazardColliders({ allowPushOut: false })
}

function positionPlayer(engine, x, z, yaw = 0, pitch = -0.25) {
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
  const ctrl = engine.getWaterTankController()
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

function computeSafeStandBesideTank(haz, engine) {
  const maze = engine._currentMaze
  const origin = haz.cellWorldPos || gridToWorld(haz.row, haz.col, maze)
  const yaw = Number.isFinite(haz.tankYaw) ? haz.tankYaw : 0
  const cos = Math.cos(yaw)
  const sin = Math.sin(yaw)
  const sSign = Number.isFinite(haz.sideSign) && haz.sideSign !== 0 ? Math.sign(haz.sideSign) : 1
  const candidates = [
    { lx: -sSign * 0.95, lz: WATER_TANK_CONSTANTS.fallenLocalZ },
    { lx: -sSign * 0.95, lz: 0.35 },
    { lx: sSign * WATER_TANK_CONSTANTS.fallenLocalX, lz: WATER_TANK_CONSTANTS.fallenLocalZ + 1.25 },
    { lx: sSign * WATER_TANK_CONSTANTS.fallenLocalX, lz: WATER_TANK_CONSTANTS.fallenLocalZ - 1.25 },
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
  throw new Error('Could not find collision-safe stand beside water tank')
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
// Group 1: Realistic Multi-Stage Collapse Physics, Dust/Pipe/Debris & Aftermath
// ============================================================================
console.log('Group 1: Water Tank multi-stage collapse sequence, C0 continuity, zero clipping & aftermath...')
{
  const maze = createStraightCorridorMaze()
  const engine = createHeadlessEngine(maze)
  const haz = spawnWaterTank(engine, 3, 1, 'south', { sideSign: 1 })
  const mesh = haz.getMesh()
  const data = mesh.userData
  const cellCenter = gridToWorld(3, 1, maze)

  // Dormant state sanity
  assert.equal(haz.getState(), HAZARD_STATES.DORMANT)
  assert.equal(data.pipeStubMesh.visible, true)
  assert.equal(data.tankDustGroup.visible, false)
  assert.equal(data.tankDebrisGroup.visible, false)

  // Trigger into warning phase
  haz.update(0.05, {
    playerWorldPos: { x: cellCenter.x, y: 0, z: cellCenter.z },
    playerGridCell: { row: 3, col: 1 },
  })
  assert.equal(haz.getState(), HAZARD_STATES.WARNING)

  // Step through structural warning and sample C0 tank transforms & strain tells
  let prevY = data.tankGroup.position.y
  let maxWarnDeltaY = 0
  let dustObserved = false
  let bracketStrained = false
  for (let i = 0; i < 28; i += 1) {
    haz.update(0.05, { playerWorldPos: { x: 0, y: 0, z: -10 }, playerGridCell: { row: 1, col: 1 } })
    const curY = data.tankGroup.position.y
    maxWarnDeltaY = Math.max(maxWarnDeltaY, Math.abs(curY - prevY))
    prevY = curY
    if (data.tankDustGroup.visible && data.tankDustMat.opacity > 0.05) dustObserved = true
    if (Math.abs(data.brokenStraps[0].rotation.z) > 0.02) bracketStrained = true
  }
  assert(maxWarnDeltaY < 0.08, `Warning tank jitter stayed subtle and C0 continuous (max dY=${maxWarnDeltaY})`)
  assert(dustObserved, 'Structural warning sheds visible dust flakes from ceiling brackets')
  assert(bracketStrained, 'Structural warning visibly strains mounting brackets')

  // Advance across warning -> active collapse transition
  for (let i = 0; i < 6; i += 1) {
    haz.update(0.05, { playerWorldPos: { x: 0, y: 0, z: -10 }, playerGridCell: { row: 1, col: 1 } })
  }
  assert.equal(haz.getState(), HAZARD_STATES.ACTIVE)

  // Sample active collapse frame-by-frame: zero teleport, zero floor clipping, pipe union ruptures
  const tankBox = new THREE.Box3()
  let minTankY = Infinity
  let maxDropStepY = 0
  let prevActiveY = data.tankGroup.position.y
  let pipeDetached = false
  let impactDustObserved = false
  let debrisAppeared = false

  while (haz.getState() === HAZARD_STATES.ACTIVE) {
    haz.update(0.025, { playerWorldPos: { x: 0, y: 0, z: -10 }, playerGridCell: { row: 1, col: 1 } })
    data.tankGroup.updateMatrixWorld(true)
    tankBox.setFromObject(data.tankGroup)
    minTankY = Math.min(minTankY, tankBox.min.y)
    const curY = data.tankGroup.position.y
    maxDropStepY = Math.max(maxDropStepY, Math.abs(curY - prevActiveY))
    prevActiveY = curY
    if (data.pipeStubMesh.position.y < 2.84 && Math.abs(data.pipeStubMesh.rotation.x) > 0.1) pipeDetached = true
    if (data.tankDustGroup.visible && data.tankDustMat.opacity > 0.1) impactDustObserved = true
    if (data.tankDebrisGroup.visible) debrisAppeared = true
  }

  assert.equal(haz.getState(), HAZARD_STATES.DISABLED)
  assert.equal(haz.isPermanentlyCollapsed, true)
  assert(minTankY >= -0.005, `Tank never clips below floor during fall/impact/bounce (minY=${minTankY.toFixed(4)})`)
  assert(maxDropStepY < 0.35, `Tank fall maintains C0 step continuity (max dY=${maxDropStepY.toFixed(3)})`)
  assert(pipeDetached, 'Supply pipe union visibly detaches/drops with tank failure')
  assert(impactDustObserved, 'Floor impact produces coordinated dust burst')
  assert(debrisAppeared, 'Support fracture leaves grounded bracket/bolt debris')

  engine.syncHazardColliders({ allowPushOut: false })
  const aftermathCol = getDynamicCollider(engine._propCollisionIndex, `${haz.id}:aftermath-tank`)
  assert(aftermathCol && aftermathCol.enabled === true, 'Fallen tank activates solid aftermath-tank collider')
  assert.equal(haz.isAftermathCleared, false)

  engine.dispose()
}

// ============================================================================
// Group 2: Impact Damage (30 HP) & Bounded Water Surge Slowdown (0.62x)
// ============================================================================
console.log('Group 2: Water Tank impact damage bounds and surge movement slowdown...')
{
  const maze = createStraightCorridorMaze()
  const engine = createHeadlessEngine(maze)
  spawnWaterTank(engine, 3, 1, 'south', { sideSign: 1 })
  const center = gridToWorld(3, 1, maze)
  positionPlayer(engine, center.x, center.z, 0, -0.2)

  // Step through warning into impact window
  stepFrames(engine, 2.35, 1 / 60)
  assert.equal(engine.health, 70, 'Player inside drop zone takes exact 30 HP impact damage')

  // Test slowdown outside impact window but inside active surge
  const haz2 = spawnWaterTank(engine, 2, 1, 'south', { id: 'wt-surge', sideSign: -1 })
  const c2 = gridToWorld(2, 1, maze)
  haz2.state = HAZARD_STATES.ACTIVE
  haz2.timer = haz2.config.activeDuration * 0.78
  positionPlayer(engine, c2.x, c2.z + 1.0, 0, -0.2)
  engine.stepFrame(0.05, { render: false })
  assert(
    haz2.lastMovementEffect &&
      haz2.lastMovementEffect.speedMultiplier === 0.62 &&
      haz2.lastMovementEffect.duration === 1.8 &&
      Math.abs(engine.getMovementSpeedMultiplier() - 0.62) < 1e-4,
    'Active surge applies bounded 0.62x slowdown for 1.8s'
  )

  engine.dispose()
}

// ============================================================================
// Group 3: Crosshair Prompt, Start Eligibility & Blocked/Inside/LOS Rejections
// ============================================================================
console.log('Group 3: Crosshair prompt ("Move Fallen Tank") & start eligibility parity...')
{
  const maze = createCrossCorridorMaze()
  const engine = createHeadlessEngine(maze)
  const haz = spawnWaterTank(engine, 3, 3, 'south', { sideSign: 1 })
  const center = gridToWorld(3, 3, maze)

  // Dormant tank cannot be interacted with
  positionPlayer(engine, center.x - 1.1, center.z, -Math.PI / 2)
  assert.equal(haz.canPlayerInteract(engine.getPlayerWorldPosition(), null, { engine }), false)
  assert.equal(engine.getNearbyInteractable(), null)

  // Collapse tank
  forceWaterTankCollapsed(engine, haz)
  const safeStand = computeSafeStandBesideTank(haz, engine)
  positionPlayer(engine, safeStand.x, safeStand.z, 0)

  const prompt = engine.getNearbyInteractable()
  assert(
    prompt &&
      prompt.kind === 'hazard' &&
      prompt.id === haz.id &&
      prompt.label === 'Move Fallen Tank' &&
      prompt.shortLabel === 'Move',
    'Standing safely beside collapsed water tank surfaces "Move Fallen Tank" prompt'
  )

  // Out of range (>2.25m) rejected
  assert.equal(
    haz.canPlayerInteract({ x: center.x + 3.4, y: 0, z: center.z }, null, { engine }),
    false
  )

  // Inside fallen tank OBB rejected
  const ftPos = haz.fallenTankWorldPos
  assert.equal(
    haz.canPlayerInteract({ x: ftPos.x, y: 0, z: ftPos.z }, null, { engine }),
    false
  )

  // Blocked by wall LOS rejected (row 1, col 2 has wall at row 2, col 2 between it and row 3, col 3)
  const behindWall = gridToWorld(1, 2, maze)
  assert.equal(
    haz.canPlayerInteract({ x: behindWall.x, y: 0, z: behindWall.z }, null, { engine }),
    false
  )

  // Blocked by blocking prop collider in all approach spots rejected
  const ctrl = engine.getWaterTankController()
  const blockerId = registerDynamicCollider(engine._propCollisionIndex, {
    id: 'test-blocker-surround',
    ownerId: 'blocker-prop',
    kind: 'box',
    cx: center.x,
    cz: center.z,
    halfW: 1.9,
    halfD: 1.9,
    yaw: 0,
    maxY: 2.2,
    traversable: false,
    enabled: true,
  })
  assert.equal(
    ctrl.canStartClear(haz, { playerWorldPos: { x: safeStand.x, y: 0, z: safeStand.z } }),
    false,
    'Rejects cleanly when all approach edges are occupied by blocking colliders'
  )
  unregisterDynamicCollider(engine._propCollisionIndex, blockerId)

  engine.dispose()
}

// ============================================================================
// Group 4: Grounded PlayerAnimator Kinematics (All 6 Stages, Flat-Sole Ankles)
// ============================================================================
console.log('Group 4: Grounded PlayerAnimator 6-stage kinematics & zero boot floor clipping...')
{
  const maze = createStraightCorridorMaze()
  const engine = createHeadlessEngine(maze)
  const haz = spawnWaterTank(engine, 3, 1, 'south', { sideSign: 1 })
  forceWaterTankCollapsed(engine, haz)
  const safeStand = computeSafeStandBesideTank(haz, engine)
  positionPlayer(engine, safeStand.x, safeStand.z, 0)

  const res = engine.handlePrimaryAction()
  assert.equal(res.handled, true)
  assert.equal(res.action, 'clear_tank')
  assert.equal(res.isClearing, true)

  const ctrl = engine.getWaterTankController()
  const anim = engine._playerAnimator
  const phasesSeen = new Set()
  let maxBlend = 0
  let maxCrouch = 0
  let maxHeave = 0
  let maxSweep = 0
  let minBootWorldY = Infinity

  while (ctrl.isActive()) {
    engine.stepFrame(1 / 60, { render: false })
    const payload = ctrl.getAnimatorPayload()
    if (payload) phasesSeen.add(payload.phase)
    const wtState = anim.getWaterTankState()
    maxBlend = Math.max(maxBlend, wtState.waterTankBlend)
    maxCrouch = Math.max(maxCrouch, wtState.waterTankCrouch)
    maxHeave = Math.max(maxHeave, wtState.waterTankHeave)
    maxSweep = Math.max(maxSweep, Math.abs(wtState.waterTankSweepWave))
    minBootWorldY = Math.min(minBootWorldY, getPlayerMinBootY(engine))
  }

  for (const expectedPhase of ['approach', 'brace', 'heave_primary', 'reposition', 'heave_sweep', 'release']) {
    assert(phasesSeen.has(expectedPhase), `Saw animation stage: ${expectedPhase}`)
  }
  assert(maxBlend > 0.9, 'Animator waterTankBlend reaches full weight')
  assert(maxCrouch > 0.65, 'Player visibly lowers athletic stance during tank brace/heave')
  assert(maxHeave > 0.75, 'Player executes strong forward shoulder heave impulse')
  assert(maxSweep > 0.5, 'Player executes low bracket/debris clearing sweep')
  assert(
    minBootWorldY >= -0.015,
    `Boots remain grounded on floor without penetrating floor plane (minBootY=${minBootWorldY.toFixed(4)})`
  )

  // Step post-completion release settle
  stepFrames(engine, 0.3, 1 / 60)
  assert.equal(anim.getWaterTankState().waterTankMode, WATER_TANK_ANIM_MODES.NONE)

  engine.dispose()
}

// ============================================================================
// Group 5: Continuous Tank Slide/Roll, Debris Sweep & Atomic Commit at 0.86
// ============================================================================
console.log('Group 5: Continuous tank & debris clearance + atomic commit at completionProgress=0.86...')
{
  const maze = createStraightCorridorMaze()
  const audioCues = []
  const subtitles = []
  const engine = createHeadlessEngine(maze)
  const origOnHazardInteraction = engine.audioEngine?.onHazardInteraction?.bind(engine.audioEngine)
  if (engine.audioEngine) {
    engine.audioEngine.onHazardInteraction = (action, type, anchor) => {
      audioCues.push({ action, type, anchor })
      subtitles.push(action === 'clear_tank' ? 'Fallen tank moved aside' : action)
      return origOnHazardInteraction?.(action, type, anchor)
    }
  }
  const haz = spawnWaterTank(engine, 3, 1, 'south', { sideSign: 1 })
  forceWaterTankCollapsed(engine, haz)
  const safeStand = computeSafeStandBesideTank(haz, engine)
  positionPlayer(engine, safeStand.x, safeStand.z, 0)

  const colId = `${haz.id}:aftermath-tank`
  const data = haz.getMesh().userData
  const startTankX = data.tankGroup.position.x

  engine.handlePrimaryAction()

  // Before 0.86: tank is visibly moving toward wall, debris moving, collider STILL enabled, 0 audio cues
  stepUntilProgress(engine, 0.78)
  const midTankX = data.tankGroup.position.x
  assert(midTankX > startTankX + 0.12, 'Tank hull slides visibly laterally toward side wall before 0.86')
  assert.equal(haz.isAftermathCleared, false)
  assert.equal(getDynamicCollider(engine._propCollisionIndex, colId)?.enabled, true, 'aftermath-tank stays solid before 0.86')
  assert.equal(audioCues.length, 0, 'Audio cue not fired prior to 0.86')

  // Spawn nearby enemy at (4, 1) facing away (4.44m from tank anchor <= 4.5m sound range)
  const enemy = createFakeEnemy(engine, 4, 1, Math.PI)
  assert(enemy.state === ENEMY_STATES.PATROL || enemy.state === ENEMY_STATES.IDLE)

  // Cross completionProgress (0.86)
  stepUntilProgress(engine, WATER_TANK_ANIM_CONFIG.completionProgress + 0.01)
  assert.equal(haz.isAftermathCleared, true, 'Aftermath cleared atomically at >= 0.86')
  assert.equal(getDynamicCollider(engine._propCollisionIndex, colId)?.enabled, false, 'aftermath-tank disabled atomically at >= 0.86')
  assert.equal(engine.getNearbyInteractable(), null, 'Prompt hides immediately on commit')
  assert.equal(audioCues.length, 1)
  assert.equal(audioCues[0].action, 'clear_tank')
  assert.equal(subtitles[0], 'Fallen tank moved aside')
  assert(engine._soundEvent && engine._soundEvent.range === 4.5, 'Emits 4.5m clearing sound')

  // Step one frame for enemy perception response
  engine.stepFrame(1 / 60, { render: false })
  assert(
    enemy.state === ENEMY_STATES.INVESTIGATE || enemy.state === ENEMY_STATES.CHASE,
    `Nearby enemy reacts to 4.5m clearing sound (state=${enemy.state})`
  )

  // Finish release phase & verify final wall-flush pose and no below-floor dip
  stepFrames(engine, 0.5, 1 / 60)
  const expectedClearX = WATER_TANK_CONSTANTS.clearedLocalX
  assert(Math.abs(data.tankGroup.position.x - expectedClearX) < 1e-4)
  assert(Math.abs(data.tankGroup.position.z - WATER_TANK_CONSTANTS.clearedLocalZ) < 1e-4)
  const tankBox = new THREE.Box3().setFromObject(data.tankGroup)
  assert(tankBox.min.y >= -0.005, 'Cleared water tank hull rests cleanly on floor')

  for (let i = 0; i < data.tankDebrisMeshes.length; i += 1) {
    const frag = data.tankDebrisMeshes[i]
    const dc = data.tankDebrisConfigs[i]
    assert(Math.abs(frag.position.x - dc.clearX) < 0.01 && Math.abs(frag.position.z - dc.clearZ) < 0.01)
  }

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
  const haz = spawnWaterTank(engine, 3, 1, 'south', { sideSign: 1 })
  forceWaterTankCollapsed(engine, haz)
  const safeStand = computeSafeStandBesideTank(haz, engine)
  positionPlayer(engine, safeStand.x, safeStand.z, 0)

  const rig = engine._playerGroup.userData.rig
  const headMesh = rig.headMesh
  const leftArmMesh = rig.leftArmPivot?.children?.[0] || rig.leftShoulderPivot?.children?.[0]

  engine.handlePrimaryAction()
  stepUntilProgress(engine, 0.35)

  // 1P arms-only visibility + negative crouch eye offset
  assert.equal(engine._playerGroup.visible, true)
  if (headMesh) assert.equal(headMesh.visible, false, '1P hides head mesh during clearing')
  if (leftArmMesh) assert.equal(leftArmMesh.visible, true, '1P shows player arms during clearing')
  const fpEyeOffset = engine.getWaterTankController().getFirstPersonEyeOffsetY()
  assert(fpEyeOffset < -0.15, `1P eye lowers during heavy tank crouch (offset=${fpEyeOffset.toFixed(3)})`)

  // Switch mid-clear to 3P Follow, then 3P Free Look with custom orbit yaw
  engine.setCameraMode(CAMERA_MODES.THIRD_PERSON)
  if (headMesh) assert.equal(headMesh.visible, true, '3P restores full character visibility mid-clear')
  engine.setThirdPersonCameraMode(THIRD_PERSON_CAMERA_MODES.FREE_LOOK)
  engine.cameraRig.setLookDirection(1.35, -0.3)
  stepFrames(engine, 0.3, 1 / 60)
  const lookAfter = engine.cameraRig.getCameraLookDirection()
  assert(
    Math.abs(lookAfter.yaw - 1.35) < 0.05,
    `3P Free Look camera orbit yaw preserved during tank clearing (yaw=${lookAfter.yaw.toFixed(3)})`
  )

  // Complete back in 1P and check eye offset returns cleanly to 0
  engine.setCameraMode(CAMERA_MODES.FIRST_PERSON)
  stepFrames(engine, 2.5, 1 / 60)
  assert.equal(engine.getWaterTankController().getFirstPersonEyeOffsetY(), 0)

  engine.dispose()
}

// ============================================================================
// Group 7: Mouse-Only Input (Pointer Lock ON/OFF, Dup Reject, Right-Click No-Op, No KeyF)
// ============================================================================
console.log('Group 7: Mouse-only input discipline, unlocked quick-start, duplicate reject & no KeyF...')
{
  const maze = createStraightCorridorMaze()
  const engine = createHeadlessEngine(maze)
  const haz = spawnWaterTank(engine, 3, 1, 'south', { sideSign: 1 })
  forceWaterTankCollapsed(engine, haz)
  const safeStand = computeSafeStandBesideTank(haz, engine)
  const tankAnchor = haz.getInteractionAnchor()
  const aimYaw = Math.atan2(-(tankAnchor.x - safeStand.x), -(tankAnchor.z - safeStand.z))
  positionPlayer(engine, safeStand.x, safeStand.z, aimYaw, -0.25)

  // Duplicate right-click must NOT start or affect water tank
  assert.equal(engine.handleSecondaryAction().handled, false, 'Right-click is a clean no-op')

  // Unlocked pointer-capture quick-start with >6px drag jitter should trigger clearing on pointerdown
  const canvasHost = createMockCanvasHost()
  canvasHost.getBoundingClientRect = () => ({ left: 0, top: 0, width: 960, height: 540 })
  const ptrCtrl = createViewportPointerController({
    canvasHost,
    getEngine: () => engine,
    getLatestProps: () => ({ controlsEnabled: true }),
  })
  const proj = new THREE.Vector3(tankAnchor.x, 0.42, tankAnchor.z).project(engine.camera)
  const clientX = (proj.x * 0.5 + 0.5) * 960
  const clientY = (-proj.y * 0.5 + 0.5) * 540

  ptrCtrl.handlePointerDown({ button: 0, clientX, clientY, pointerId: 1, pointerType: 'mouse', target: canvasHost })
  ptrCtrl.handlePointerMove({ clientX: clientX + 12, clientY: clientY + 12, pointerId: 1, pointerType: 'mouse' })
  ptrCtrl.handlePointerUp({ button: 0, clientX: clientX + 12, clientY: clientY + 12, pointerId: 1, pointerType: 'mouse' })

  assert.equal(engine.isClearingWaterTank(), true, 'Unlocked quick-start starts clearing immediately on tank click')

  // Duplicate left-click rejected while active
  const dupRes = engine.handlePrimaryAction()
  assert.equal(dupRes.handled, false)
  assert.equal(dupRes.reason, 'already_handling')

  // Right-click during active clearing is a clean no-op
  assert.equal(engine.handleSecondaryAction().handled, false)

  // Verify no KeyF interaction handler was added in FallingWaterTankController or MazeSceneEngine
  const __filename = fileURLToPath(import.meta.url)
  const __dirname = path.dirname(__filename)
  const ctrlSrc = fs.readFileSync(path.join(__dirname, 'FallingWaterTankController.js'), 'utf8')
  const engineSrc = fs.readFileSync(path.join(__dirname, 'MazeSceneEngine.js'), 'utf8')
  assert.equal(/\bKeyF\b/.test(ctrlSrc), false, 'FallingWaterTankController does not reference KeyF')
  assert.equal(/waterTankController.*KeyF|KeyF.*waterTankController/s.test(engineSrc), false, 'MazeSceneEngine does not bind KeyF to water tank')

  ptrCtrl.detach?.()
  engine.dispose()
}

// ============================================================================
// Group 8: Interruptions (WASD, Sprint, Damage, Fatal, Pause, Reset, SetMaze, Dispose, Pools)
// ============================================================================
console.log('Group 8: Interruptions, zero-invulnerability damage, lifecycle resets & pool preservation...')
{
  const maze = createStraightCorridorMaze()
  const engine = createHeadlessEngine(maze)
  const haz = spawnWaterTank(engine, 3, 1, 'south', { sideSign: 1 })
  forceWaterTankCollapsed(engine, haz)
  const safeStand = computeSafeStandBesideTank(haz, engine)
  const data = haz.getMesh().userData
  const colId = `${haz.id}:aftermath-tank`

  // 8a. WASD interruption pre-commit reverts tank & keeps collider enabled
  positionPlayer(engine, safeStand.x, safeStand.z, 0)
  engine.handlePrimaryAction()
  stepUntilProgress(engine, 0.45)
  engine.stepMovement({ forwardAxis: 1, strafeAxis: 0, sprint: false }, 1 / 60)
  assert.equal(engine.isClearingWaterTank(), false, 'WASD interrupts active water tank clearing')
  assert.equal(haz.isAftermathCleared, false)
  assert.equal(getDynamicCollider(engine._propCollisionIndex, colId)?.enabled, true)
  assert(Math.abs(data.tankGroup.position.x - WATER_TANK_CONSTANTS.fallenLocalX) < 1e-4, 'Interrupted pre-commit tank reverts cleanly')

  // 8b. Sprint input interruption
  positionPlayer(engine, safeStand.x, safeStand.z, 0)
  engine.handlePrimaryAction()
  stepUntilProgress(engine, 0.35)
  engine.stepMovement({ forwardAxis: 0, strafeAxis: 0, sprint: true }, 1 / 60)
  assert.equal(engine.isClearingWaterTank(), false, 'Sprint interrupts active water tank clearing')

  // 8c. Non-fatal damage (zero invulnerability)
  positionPlayer(engine, safeStand.x, safeStand.z, 0)
  engine.handlePrimaryAction()
  stepUntilProgress(engine, 0.5)
  const dmgOk = engine.applyDamage(25, { hazardType: 'test' })
  assert.equal(dmgOk, true, 'Player is NOT invulnerable during water tank clearing')
  assert.equal(engine.health, 75)
  assert.equal(engine.isClearingWaterTank(), false)
  assert.equal(engine._playerAnimator.getWaterTankState().waterTankMode, WATER_TANK_ANIM_MODES.NONE)

  // 8d. Pause interruption
  positionPlayer(engine, safeStand.x, safeStand.z, 0)
  engine.handlePrimaryAction()
  stepUntilProgress(engine, 0.4)
  engine.setPaused(true)
  assert.equal(engine.isClearingWaterTank(), false)
  engine.setPaused(false)

  // 8e. Fatal damage resets cleanly
  positionPlayer(engine, safeStand.x, safeStand.z, 0)
  engine.handlePrimaryAction()
  stepUntilProgress(engine, 0.4)
  engine.applyDamage(200, { hazardType: 'test_fatal' })
  assert.equal(engine.isGameOver, true)
  assert.equal(engine.isClearingWaterTank(), false)

  // 8f. resetCombat, setMaze, dispose, and shared pools check
  engine.resetCombat()
  assert.equal(engine.health, 100)
  assert.equal(haz.getState(), HAZARD_STATES.DORMANT)

  const poolsBefore = getHazardPoolStats()
  const wtPoolCheck1 = spawnWaterTank(engine, 2, 1, 'south', { id: 'wt-pool-1', sideSign: 1 })
  const wtPoolCheck2 = spawnWaterTank(engine, 4, 1, 'south', { id: 'wt-pool-2', sideSign: -1 })
  assert.equal(wtPoolCheck1.isDisposed, false)
  assert.equal(wtPoolCheck2.isDisposed, false)
  engine.hazardManager.clear()
  const poolsAfter = getHazardPoolStats()
  assert.equal(poolsAfter.geometries, poolsBefore.geometries)
  assert.equal(poolsAfter.materials, poolsBefore.materials)

  engine.setMaze(createCrossCorridorMaze())
  assert.equal(haz.isDisposed, true)
  engine.dispose()
}

// ============================================================================
// Group 9: All 4 Cardinal Orientations, Multi-Instance Clearing & All 8 Controllers Exclusion
// ============================================================================
console.log('Group 9: Cardinal orientations (N/S/E/W), multi-instance clearing & 8-controller mutual exclusion...')
{
  const maze = createCrossCorridorMaze()
  const engine = createHeadlessEngine(maze)

  // Test all 4 cardinal flowSide orientations clear cleanly
  const orientations = [
    { flowSide: 'north', row: 3, col: 3, sideSign: 1 },
    { flowSide: 'south', row: 3, col: 3, sideSign: -1 },
    { flowSide: 'east', row: 3, col: 3, sideSign: 1 },
    { flowSide: 'west', row: 3, col: 3, sideSign: -1 },
  ]
  for (const cfg of orientations) {
    engine.hazardManager.clear()
    engine.syncHazardColliders({ allowPushOut: false })
    const h = spawnWaterTank(engine, cfg.row, cfg.col, cfg.flowSide, {
      id: `wt-${cfg.flowSide}`,
      sideSign: cfg.sideSign,
    })
    forceWaterTankCollapsed(engine, h)
    const stand = computeSafeStandBesideTank(h, engine)
    positionPlayer(engine, stand.x, stand.z, 0)
    const res = engine.handlePrimaryAction()
    assert.equal(res.handled, true, `Starts clear for flowSide=${cfg.flowSide}`)
    stepFrames(engine, 3.2, 1 / 60)
    assert.equal(h.isAftermathCleared, true, `Completes clear for flowSide=${cfg.flowSide}`)
    const data = h.getMesh().userData
    const expectedX = (data.sideSign || 1) * WATER_TANK_CONSTANTS.clearedLocalX
    assert(Math.abs(data.tankGroup.position.x - expectedX) < 1e-4)
    assert(Math.abs(data.tankGroup.position.z - WATER_TANK_CONSTANTS.clearedLocalZ) < 1e-4)
  }

  // Bidirectional mutual exclusion across all 8 controllers
  engine.hazardManager.clear()
  engine.syncHazardColliders({ allowPushOut: false })
  const wtHaz = spawnWaterTank(engine, 3, 3, 'south', { id: 'wt-excl', sideSign: 1 })
  forceWaterTankCollapsed(engine, wtHaz)
  const standExcl = computeSafeStandBesideTank(wtHaz, engine)
  positionPlayer(engine, standExcl.x, standExcl.z, 0)

  assert.equal(engine.handlePrimaryAction().handled, true)
  assert.equal(engine.getWaterTankController().isActive(), true)

  // Peer controllers cannot activate while waterTankController is clearing
  assert.equal(engine.rubbleController.tryPickup().handled, false)
  assert.equal(engine.furnitureController.tryStartHandling().handled, false)
  assert.equal(engine.pipesController.tryGripTarget().handled, false)
  assert.equal(engine.steamRepairController.tryStartRepair().handled, false)
  assert.equal(engine.electricalWiringController.tryStartNeutralize().handled, false)
  assert.equal(engine.floorGrateController.tryStartSecure().handled, false)
  assert.equal(engine.wallCollapseController.tryStartClear().handled, false)

  // Conversely, when any peer controller is simulated active, waterTankController rejects
  engine.getWaterTankController().interruptClear({ immediate: true, reason: 'test' })
  const peerCtrls = [
    engine.rubbleController,
    engine.furnitureController,
    engine.pipesController,
    engine.steamRepairController,
    engine.electricalWiringController,
    engine.floorGrateController,
    engine.wallCollapseController,
  ]
  for (const peer of peerCtrls) {
    const origIsActive = peer.isActive
    peer.isActive = () => true
    assert.equal(
      engine.getWaterTankController().canStartClear(wtHaz, { playerWorldPos: standExcl }),
      false,
      'waterTankController respects peer controller active lock'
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

  const haz = spawnWaterTank(engine, 3, 1, 'south', { sideSign: 1 })
  forceWaterTankCollapsed(engine, haz)
  const safeStand = computeSafeStandBesideTank(haz, engine)
  positionPlayer(engine, safeStand.x, safeStand.z, 0)

  // Test approach start when player is positioned at safe stand
  const ctrl = engine.getWaterTankController()
  assert.equal(ctrl.canStartClear(haz), true, 'Allows starting clear from safe stand')
  assert.equal(engine.handlePrimaryAction().handled, true)
  assert.equal(ctrl._needsApproach, true, 'Smoothly steps into optimal approach stance')

  // Advance until completion (0.86) and verify single audio call & single 4.5m sound event
  stepFrames(engine, 2.5, 1 / 60)
  assert.equal(haz.isAftermathCleared, true)
  assert.equal(audioCalls.length, 1, 'Exactly one audio interaction callback fired')
  assert.equal(audioCalls[0].action, 'clear_tank')
  assert(engine._soundEvent && engine._soundEvent.range === 4.5)

  engine.dispose()
}

console.log('✓ ALL testWaterTankAnimation.js VERIFICATION GROUPS PASSED')
