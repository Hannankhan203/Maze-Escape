/**
 * Automated Verification Suite for MAZE-HAZARD-WALL-002:
 * Physical Fallen Masonry Clearing Animation
 *
 * Covers:
 *  1. Existing WALL_COLLAPSE warning, collapse, 35 damage, 3-OBB expanded footprint & opposite lane preserved.
 *  2. Crosshair prompt ("Clear Fallen Masonry" / action "clear_rubble") & start parity (dormant/inside/wall LOS/out-of-range).
 *  3. Collision-safe approach respects walls, props, and all 3 aftermath OBBs; rejects cleanly if all edges blocked.
 *  4. Grounded PlayerAnimator kinematics across all 6 stages (pelvis crouch, ankle/boot floor contact, arms, spine twist, gaze).
 *  5. Actual `slabMeshes[0..3]` & `wallRubbleMeshes[0..21]` lift continuously & clear to wall margin (<= wallZ + 0.30m, non-overlapping).
 *  6. Atomic completion strictly at >= completionProgress (0.86): all 3 OBBs stay enabled before 0.86 & disable together at >= 0.86 with 1 audio cue & 4.5m sound emit.
 *  7. Camera modes: 1P (arms-only + crouch eye offset -> 0), 3P Follow, 3P Free Look (orbit yaw preserved), and mid-clear mode switching.
 *  8. Input discipline: pointer-lock ON/OFF quick-start (>6px jitter via viewportPointerCapture), duplicate left-click reject, right-click no-op, no KeyF.
 *  9. Stage-by-stage interruption & cleanup: WASD, sprint, non-fatal damage (zero invulnerability), fatal death, pause, resetCombat, setMaze, dispose, shared pools.
 * 10. All 4 cardinal walls (N/S/E/W), sequential multi-wall clearing & cross-controller mutual exclusion.
 */

import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import * as THREE from 'three'
import { CELL_TYPES } from '../generation/mazeConfig.js'
import {
  HAZARD_TYPES,
  WALL_COLLAPSE_CONSTANTS,
} from '../generation/hazardPlacement.js'
import { moveWithSubsteps } from '../world/gridCollision.js'
import {
  registerDynamicCollider,
  unregisterDynamicCollider,
} from '../world/propCollision.js'
import { PLAYER_RADIUS, gridToWorld } from '../world/worldCoords.js'
import { updateHazardVisualState } from './buildHazards.js'
import { CAMERA_MODES, THIRD_PERSON_CAMERA_MODES } from './CameraRig.js'
import { HAZARD_STATES } from './HazardAgent.js'
import { MazeSceneEngine } from './MazeSceneEngine.js'
import { WALL_COLLAPSE_ANIM_MODES } from './PlayerAnimator.js'
import {
  WALL_COLLAPSE_ANIM_CONFIG,
  WALL_COLLAPSE_STATES,
} from './WallCollapseController.js'
import { createViewportPointerController } from './viewportPointerCapture.js'

const W = CELL_TYPES.WALL
const P = CELL_TYPES.PATH
const S = CELL_TYPES.START
const E = CELL_TYPES.EXIT

function createMockCanvasHost() {
  return {
    clientWidth: 960,
    clientHeight: 540,
    appendChild() {},
    removeChild() {},
  }
}

function createCrossCorridorMaze() {
  // North-South & East-West corridors + 2-wide central bay at rows 2..3, cols 2..3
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
    seed: 9402,
    level: 26,
    difficulty: 'hard',
  }
}

function createStraightCorridorMaze() {
  // Simple 1-tile wide North-South corridor: walls on west (col 0) and east (col 2)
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
    seed: 9403,
    level: 26,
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
  engine.syncHazardColliders({ allowPushOut: false })
  return engine
}

function spawnWallCollapse(engine, row, col, wallSide, overrides = {}) {
  const maze = engine._currentMaze
  const spec = {
    id: overrides.id || `wc-${row}-${col}-${wallSide}`,
    type: HAZARD_TYPES.WALL_COLLAPSE,
    row,
    col,
    wallSide,
    ...overrides,
  }
  const agent = engine.hazardManager.addHazard(spec, maze)
  engine.syncHazardColliders({ allowPushOut: false })
  return agent
}

function forceWallCollapsed(engine, haz) {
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
  const count = Math.max(1, Math.round(totalSec / dt))
  for (let i = 0; i < count; i += 1) {
    engine.stepFrame(dt, { render: false })
  }
}

function spyAudioInteraction(engine) {
  const calls = []
  const orig = engine.audioEngine?.onHazardInteraction?.bind(engine.audioEngine)
  if (engine.audioEngine) {
    engine.audioEngine.onHazardInteraction = (action, type, anchor) => {
      calls.push({ action, type, anchor: anchor ? { ...anchor } : null })
      if (orig) return orig(action, type, anchor)
      return undefined
    }
  }
  return calls
}

function getSafeOppositeLanePos(haz, localZ = 1.12, localX = 0) {
  const origin = haz.cellWorldPos || haz.worldPos
  const yaw = Number.isFinite(haz.wallYaw) ? haz.wallYaw : 0
  const cos = Math.cos(yaw)
  const sin = Math.sin(yaw)
  return {
    x: origin.x + localX * cos + localZ * sin,
    z: origin.z - localX * sin + localZ * cos,
  }
}

function runAllTests() {
  let passed = 0
  function test(name, fn) {
    fn()
    passed += 1
    console.log(`  [PASS] ${name}`)
  }

  console.log('Running MAZE-HAZARD-WALL-002 Physical Fallen Masonry Clearing Animation tests...')

  // 1. Existing WALL_COLLAPSE warning, collapse, 35 damage, 3-OBB expanded footprint & instant fallback preserved
  test('1. Existing WALL_COLLAPSE warning, 35 damage, 3-OBB footprint & ctx.instant fallback unchanged', () => {
    const maze = createStraightCorridorMaze()
    const engine = createHeadlessEngine(maze)
    const haz = spawnWallCollapse(engine, 3, 1, 'west', { id: 'wc-preserve' })

    assert.equal(haz.state, HAZARD_STATES.DORMANT)
    assert.equal(haz.config.warningDuration, 1.4)
    assert.equal(haz.config.activeDuration, 0.95)
    assert.equal(haz.config.damage, 35)
    assert.equal(haz.getColliderSpecs().length, WALL_COLLAPSE_CONSTANTS.aftermathClusters.length)

    // Dormant hazard must NOT expose clearing prompt
    const safeStanding = getSafeOppositeLanePos(haz, 1.12)
    positionPlayer(engine, safeStanding.x, safeStanding.z, 0, -0.2)
    assert.equal(engine.getNearbyInteractable(), null)

    // Trigger collapse inside hazard-side zone -> deals 35 damage and enables 3 aftermath OBBs
    const startHp = engine.health
    positionPlayer(engine, haz.dangerWorldPos.x, haz.dangerWorldPos.z, 0, 0)
    stepFrames(engine, 1.4 + 0.95 + 0.15, 0.05)
    assert.equal(startHp - engine.health, 35, 'WALL_COLLAPSE still deals 35 damage')
    assert.equal(haz.state, HAZARD_STATES.DISABLED)
    assert.equal(haz.isPermanentlyCollapsed, true)
    assert.equal(haz.isAftermathCleared, false)

    const cols = haz.getColliderSpecs().map((s) =>
      engine._propCollisionIndex.colliders.find((c) => c.id === s.id)
    )
    assert.equal(cols.length, 3)
    assert.ok(cols.every((c) => c && c.enabled === true), 'All 3 aftermath OBBs active after collapse')

    // Opposite lane remains navigable while hazard-side lane is blocked
    const cell31 = gridToWorld(3, 1, maze)
    const oppPass = moveWithSubsteps(
      cell31.x + 1.12,
      cell31.z + 4.0,
      0,
      -8.0,
      maze,
      { radius: PLAYER_RADIUS, propColliders: engine._propCollisionIndex }
    )
    assert.equal(oppPass.hitProp, false, 'Opposite lane stays freely navigable before clear')

    // Headless synchronous fallback works cleanly with ctx.instant = true
    const instRes = haz.interact({
      playerWorldPos: safeStanding,
      playerGridCell: { row: 3, col: 1 },
      instant: true,
    })
    assert.equal(instRes.handled, true)
    assert.equal(instRes.clearAftermath, true)
    assert.equal(haz.isAftermathCleared, true)

    engine.dispose()
  })

  // 2. Prompt parity & start eligibility validation (dormant, inside OBB, out of range, wall LOS, blocking prop)
  test('2. Crosshair prompt parity & start eligibility checks (inside OBB, range, wall LOS, blocked stance)', () => {
    const maze = createCrossCorridorMaze()
    const engine = createHeadlessEngine(maze)
    const haz = spawnWallCollapse(engine, 1, 3, 'north', { id: 'wc-eligibility' })
    forceWallCollapsed(engine, haz)

    // Inside rubble OBB overlap rejected
    const inside = getSafeOppositeLanePos(haz, 0.1)
    positionPlayer(engine, inside.x, inside.z, 0, -0.2)
    assert.equal(engine.getNearbyInteractable(), null, 'No prompt when overlapping aftermath OBBs')
    assert.equal(engine.handlePrimaryAction().handled, false)

    // Out of range (> 2.25m) rejected
    const farPos = getSafeOppositeLanePos(haz, 1.12, 2.8)
    positionPlayer(engine, farPos.x, farPos.z, 0, -0.2)
    assert.equal(engine.getNearbyInteractable(), null, 'Out-of-range suppresses prompt')
    assert.equal(engine.handlePrimaryAction().handled, false)

    // Blocked across solid maze wall (e.g. cell (3,1) or behind row-0 / through wall)
    const acrossWall = gridToWorld(3, 1, maze)
    positionPlayer(engine, acrossWall.x, acrossWall.z, 0, 0)
    assert.equal(engine.getNearbyInteractable(), null)
    assert.equal(engine.handlePrimaryAction().handled, false)

    // Blocked by intermediate prop LOS between player and pile
    const safeLane = getSafeOppositeLanePos(haz, 1.12)
    registerDynamicCollider(engine._propCollisionIndex, {
      id: 'blocking-los-crate',
      ownerId: 'crate-1',
      enabled: true,
      traversable: false,
      cx: safeLane.x,
      cz: safeLane.z - 0.55,
      halfW: 0.5,
      halfD: 0.2,
    })
    positionPlayer(engine, safeLane.x, safeLane.z, 0, -0.2)
    assert.equal(engine.getNearbyInteractable(), null, 'Prop LOS occlusion suppresses prompt')
    assert.equal(engine.handlePrimaryAction().handled, false)

    // Clear LOS on opposite lane -> prompt exposed and click succeeds
    unregisterDynamicCollider(engine._propCollisionIndex, 'blocking-los-crate')
    positionPlayer(engine, safeLane.x, safeLane.z, 0, -0.2)
    const prompt = engine.getNearbyInteractable()
    assert.ok(prompt && prompt.type === HAZARD_TYPES.WALL_COLLAPSE)
    assert.equal(prompt.label, 'Clear Fallen Masonry')
    assert.equal(prompt.shortLabel, 'Clear')
    assert.equal(engine.wallCollapseController.canStartClear(), true)

    // Clean rejection when all safe working candidates are blocked by enclosing props
    const ctrl = engine.wallCollapseController
    const haz2 = spawnWallCollapse(engine, 5, 3, 'south', { id: 'wc-blocked-stance' })
    forceWallCollapsed(engine, haz2)
    const origin2 = haz2.cellWorldPos
    // Place blocking static collider strictly between player and all valid working stances around cell (5,3)
    registerDynamicCollider(engine._propCollisionIndex, {
      id: 'wall-blocker-box',
      ownerId: 'blocker-prop',
      enabled: true,
      traversable: false,
      cx: origin2.x,
      cz: origin2.z - 0.85,
      halfW: 3.2,
      halfD: 0.45,
    })
    const blockedStand = { x: origin2.x, z: origin2.z - 1.65 }
    positionPlayer(engine, blockedStand.x, blockedStand.z, Math.PI, -0.2)
    assert.equal(ctrl.canStartClear(haz2), false, 'Rejects cleanly if all safe working positions are blocked')
    assert.equal(ctrl.tryStartClear(haz2).handled, false)

    engine.dispose()
  })

  // 3, 4, 5, 6. Collision-safe approach, grounded kinematics, actual slab/rubble motion & atomic 0.86 commit
  test('3/4/5/6. Grounded kinematics, continuous slab & rubble clearing, collision-safe stance & atomic commit at 0.86', () => {
    const maze = createStraightCorridorMaze()
    const engine = createHeadlessEngine(maze)
    engine.cameraRig.setMode(CAMERA_MODES.THIRD_PERSON)
    const audioCalls = spyAudioInteraction(engine)

    const haz = spawnWallCollapse(engine, 3, 1, 'west', { id: 'wc-main-clear' })
    forceWallCollapsed(engine, haz)
    const cols = haz.getColliderSpecs().map((s) =>
      engine._propCollisionIndex.colliders.find((c) => c.id === s.id)
    )
    const meshData = haz.getMesh().userData
    const wallMount = meshData.wallMountGroup
    wallMount.updateMatrixWorld(true)
    const invMount = new THREE.Matrix4().copy(wallMount.matrixWorld).invert()

    // Record initial fallen slab positions before clearing
    const initialSlabMaxZ = meshData.slabMeshes.map((slab) => {
      const b = new THREE.Box3().setFromObject(slab).applyMatrix4(invMount)
      return b.max.z
    })
    const initialRubbleMaxZ = meshData.wallRubbleMeshes.map((chunk) => {
      const b = new THREE.Box3().setFromObject(chunk).applyMatrix4(invMount)
      return b.max.z
    })
    assert.ok(
      initialSlabMaxZ.some((z) => z > meshData.wallZ + 1.0) &&
        initialRubbleMaxZ.some((z) => z > meshData.wallZ + 1.0),
      'Collapsed slabs and rubble chunks initially project far out into corridor'
    )

    // Stand slightly south-downstream on safe opposite lane so controller must smoothly step into stance
    const startStand = getSafeOppositeLanePos(haz, 1.12, 0.72)
    positionPlayer(engine, startStand.x, startStand.z, 0, -0.25)

    const clickRes = engine.handlePrimaryAction()
    assert.equal(clickRes.handled, true)
    assert.equal(clickRes.action, 'clear_rubble')
    assert.equal(clickRes.isClearing, true)
    assert.equal(clickRes.clearAftermath, false)
    assert.equal(clickRes.emitSoundRange, 0)
    assert.equal(engine.isClearingWallCollapse(), true)
    assert.equal(engine.wallCollapseController.getStateName(), WALL_COLLAPSE_STATES.CLEARING)
    assert.equal(audioCalls.length, 0, 'Audio must NOT fire when animation starts')
    assert.equal(engine._soundEvent, null, 'Enemy sound must NOT emit at start')

    let seenBrace = false
    let seenCycle1 = false
    let seenCycle2 = false
    let seenSweep = false
    let seenRelease = false
    let seenSlabMidLift = false
    let verifiedPreCommitColliders = false
    let verifiedCommitBoundary = false
    let maxMidPelvisDrop = Infinity
    let maxPelvisStandY = -Infinity

    const rig = engine._playerGroup.userData.rig
    const vTmp = new THREE.Vector3()
    const totalSteps = Math.ceil((WALL_COLLAPSE_ANIM_CONFIG.clearDurationSec + 0.15) * 60)

    for (let s = 0; s < totalSteps; s += 1) {
      engine.stepFrame(1 / 60, { render: false })
      const ctrl = engine.wallCollapseController
      const wcPayload = ctrl.getAnimatorPayload()
      const p = wcPayload ? wcPayload.progress : ctrl.getInteractionSnapshot().progress
      const wcState = engine._playerAnimator.getWallCollapseState()

      if (ctrl.isActive()) {
        // Every active frame stays strictly outside ALL 3 aftermath OBBs
        assert.equal(
          ctrl._isPositionSafeFromWallCollapse(
            haz,
            engine._playerWorldPos.x,
            engine._playerWorldPos.z,
            PLAYER_RADIUS
          ),
          true,
          `Player stays outside all 3 aftermath OBBs at progress=${p.toFixed(3)}`
        )

        engine._playerGroup.updateMatrixWorld(true)
        const pelvisY = rig.pelvisPivot.getWorldPosition(vTmp).y
        const lAnkleY = rig.leftAnklePivot.getWorldPosition(vTmp).y
        const rAnkleY = rig.rightAnklePivot.getWorldPosition(vTmp).y
        assert.ok(
          lAnkleY >= 0.05 && lAnkleY <= 0.22,
          `Left boot stays floor-grounded at p=${p.toFixed(2)} (ankleY=${lAnkleY.toFixed(3)})`
        )
        assert.ok(
          rAnkleY >= 0.05 && rAnkleY <= 0.22,
          `Right boot stays floor-grounded at p=${p.toFixed(2)} (ankleY=${rAnkleY.toFixed(3)})`
        )
        maxMidPelvisDrop = Math.min(maxMidPelvisDrop, pelvisY)
        maxPelvisStandY = Math.max(maxPelvisStandY, pelvisY)

        assert.equal(wcState.wallCollapseMode, WALL_COLLAPSE_ANIM_MODES.CLEAR)
        const phase = wcPayload?.phase
        if (phase === 'brace_lower') seenBrace = true
        if (phase === 'lift_stow_primary') {
          seenCycle1 = true
          wallMount.updateMatrixWorld(true)
          const slab1Box = new THREE.Box3()
            .setFromObject(meshData.slabMeshes[1])
            .applyMatrix4(invMount)
          if (slab1Box.min.y > 0.08 && slab1Box.max.z < initialSlabMaxZ[1] - 0.15) {
            seenSlabMidLift = true
          }
        }
        if (phase === 'lift_stow_secondary') seenCycle2 = true
        if (phase === 'sweep_rubble') seenSweep = true
        if (phase === 'release' || phase === 'withdraw') seenRelease = true

        // Strictly before completionProgress (0.86): all 3 OBBs remain enabled & 0 audio
        if (p < WALL_COLLAPSE_ANIM_CONFIG.completionProgress - 0.01) {
          assert.ok(
            cols.every((c) => c.enabled === true),
            `All 3 aftermath OBBs remain active before 0.86 (p=${p.toFixed(3)})`
          )
          assert.equal(haz.isAftermathCleared, false)
          assert.equal(audioCalls.length, 0)
          verifiedPreCommitColliders = true
        } else if (!verifiedCommitBoundary && p >= WALL_COLLAPSE_ANIM_CONFIG.completionProgress) {
          // Exactly at/after 0.86: all 3 OBBs disable atomically with 1 audio cue + 4.5m sound
          assert.ok(
            cols.every((c) => c.enabled === false),
            `All 3 OBBs disable atomically at >= 0.86 (p=${p.toFixed(3)})`
          )
          assert.equal(haz.isAftermathCleared, true)
          assert.equal(audioCalls.length, 1)
          assert.equal(audioCalls[0].action, 'clear_rubble')
          assert.ok(engine._soundEvent && Math.abs(engine._soundEvent.range - 4.5) < 1e-4)
          verifiedCommitBoundary = true
        }
      } else {
        break
      }
    }

    assert.equal(seenBrace, true, 'Observed brace_lower stage')
    assert.equal(seenCycle1, true, 'Observed lift_stow_primary stage')
    assert.equal(seenCycle2, true, 'Observed lift_stow_secondary stage')
    assert.equal(seenSweep, true, 'Observed sweep_rubble stage')
    assert.equal(seenRelease, true, 'Observed release/withdraw stage')
    assert.equal(seenSlabMidLift, true, 'Slabs physically lifted and carried during Cycle 1')
    assert.equal(verifiedPreCommitColliders, true)
    assert.equal(verifiedCommitBoundary, true)
    assert.ok(maxMidPelvisDrop < 0.78, `Player crouched significantly (minPelvisY=${maxMidPelvisDrop.toFixed(3)})`)
    assert.ok(maxPelvisStandY > 0.88, `Player stood upright again (maxPelvisY=${maxPelvisStandY.toFixed(3)})`)
    assert.equal(engine.isClearingWallCollapse(), false)
    assert.equal(engine.wallCollapseController.getStateName(), WALL_COLLAPSE_STATES.CLEARED)
    assert.equal(engine._playerAnimator.getWallCollapseState().wallCollapseMode, WALL_COLLAPSE_ANIM_MODES.NONE)
    assert.equal(engine.getNearbyInteractable(), null)
    assert.equal(audioCalls.length, 1, 'Exactly one audio cue emitted over whole animation')

    // All 4 slabs + all 22 rubble chunks cleanly stacked inside wall margin (<= wallZ + 0.30m) & non-overlapping slabs
    wallMount.updateMatrixWorld(true)
    const invFinal = new THREE.Matrix4().copy(wallMount.matrixWorld).invert()
    const slabBoxes = meshData.slabMeshes.map((slab) =>
      new THREE.Box3().setFromObject(slab).applyMatrix4(invFinal)
    )
    for (let i = 0; i < slabBoxes.length; i += 1) {
      assert.ok(
        slabBoxes[i].max.z <= meshData.wallZ + 0.3 && slabBoxes[i].min.y >= -0.005,
        `Cleared slab ${i} stacks flush inside <= 0.30m wall margin`
      )
      for (let j = i + 1; j < slabBoxes.length; j += 1) {
        assert.equal(slabBoxes[i].intersectsBox(slabBoxes[j]), false, `Slabs ${i} and ${j} do not overlap`)
      }
    }
    for (let i = 0; i < meshData.wallRubbleMeshes.length; i += 1) {
      const rb = new THREE.Box3().setFromObject(meshData.wallRubbleMeshes[i]).applyMatrix4(invFinal)
      assert.ok(
        rb.max.z <= meshData.wallZ + 0.3 && rb.min.y >= -0.005,
        `Cleared rubble ${i} stays flush inside <= 0.30m wall margin`
      )
    }

    // Prior collapsed lane is now freely passable
    const cell31 = gridToWorld(3, 1, maze)
    const clearedWalk = moveWithSubsteps(
      cell31.x - 0.55,
      cell31.z + 4.0,
      0,
      -8.0,
      maze,
      { radius: PLAYER_RADIUS, propColliders: engine._propCollisionIndex }
    )
    assert.equal(clearedWalk.hitProp, false, 'Cleared lane is completely passable after animation')

    engine.dispose()
  })

  // 7. Camera modes (1P arms-only & eye drop -> 0, 3P Follow, 3P Free Look orbit preservation, mid-clear switching)
  test('7. First-Person, 3P Follow, 3P Free Look & seamless mid-animation camera switching', () => {
    const maze = createCrossCorridorMaze()
    const engine = createHeadlessEngine(maze)
    const haz = spawnWallCollapse(engine, 1, 3, 'north', { id: 'wc-cameras' })
    forceWallCollapsed(engine, haz)

    const stand = getSafeOppositeLanePos(haz, 1.12)
    engine.setCameraMode(CAMERA_MODES.FIRST_PERSON, { immediate: true })
    positionPlayer(engine, stand.x, stand.z, 0.35, -0.3)
    const standingEyeY = engine.camera.position.y

    assert.equal(engine.handlePrimaryAction().handled, true)
    const rig = engine._playerGroup.userData.rig
    const countVisibleMeshes = (node) => {
      let count = 0
      node?.traverse?.((obj) => {
        if (obj?.isMesh && obj.visible) count += 1
      })
      return count
    }
    assert.equal(engine._playerGroup.visible, true, '1P player group visible for interaction arms')
    assert.ok(countVisibleMeshes(rig.leftShoulderPivot) > 0, '1P left arm meshes visible during clear')
    assert.ok(countVisibleMeshes(rig.rightShoulderPivot) > 0, '1P right arm meshes visible during clear')
    assert.equal(countVisibleMeshes(rig.headPivot), 0, '1P head meshes hidden')
    assert.equal(countVisibleMeshes(rig.leftHipPivot), 0, '1P leg meshes hidden')

    // Advance into brace crouch (~0.23 -> ~-0.37m) then lift (~0.34 -> ~-0.19m)
    stepFrames(engine, WALL_COLLAPSE_ANIM_CONFIG.clearDurationSec * 0.23, 1 / 60)
    const crouchEyeOff = engine.wallCollapseController.getFirstPersonEyeOffsetY()
    assert.ok(crouchEyeOff < -0.28, `1P eye offset lowers during deep brace crouch (got ${crouchEyeOff.toFixed(3)})`)
    assert.ok(engine.camera.position.y < standingEyeY - 0.25)

    stepFrames(engine, WALL_COLLAPSE_ANIM_CONFIG.clearDurationSec * 0.11, 1 / 60)
    const eyeOff = engine.wallCollapseController.getFirstPersonEyeOffsetY()
    assert.ok(eyeOff < -0.15, `1P eye offset stays below standing during lift (got ${eyeOff.toFixed(3)})`)

    // Switch to 3P Character Follow mid-clear
    const pBefore = engine.wallCollapseController.getInteractionSnapshot().progress
    engine.setThirdPersonCameraMode(THIRD_PERSON_CAMERA_MODES.CHARACTER_FOLLOW)
    engine.setCameraMode(CAMERA_MODES.THIRD_PERSON, { immediate: true })
    stepFrames(engine, 0.1, 1 / 60)
    assert.equal(engine.isClearingWallCollapse(), true)
    assert.ok(engine.wallCollapseController.getInteractionSnapshot().progress > pBefore)
    assert.ok(countVisibleMeshes(rig.headPivot) > 0, '3P head meshes visible after switch')
    assert.ok(countVisibleMeshes(rig.leftHipPivot) > 0, '3P leg meshes visible after switch')

    // Switch to 3P Free Look & test orbit independence
    engine.setThirdPersonCameraMode(THIRD_PERSON_CAMERA_MODES.FREE_LOOK)
    engine.cameraRig.applyLookDelta(210, 0)
    const orbitYaw = engine.cameraRig.getLookDirection().yaw
    const bodyYawBefore = engine._playerGroup.rotation.y
    stepFrames(engine, 0.12, 1 / 60)
    assert.ok(
      Math.abs(engine.cameraRig.getLookDirection().yaw - orbitYaw) < 0.04,
      'Free Look orbit yaw not snapped while character works'
    )
    assert.ok(
      Math.abs(engine._playerGroup.rotation.y - bodyYawBefore) < 0.12,
      'Free Look orbit delta does not spin character body away from masonry'
    )

    // Switch back to 1P mid-crouch & finish to standing eye level
    engine.setCameraMode(CAMERA_MODES.FIRST_PERSON, { immediate: true })
    assert.ok(engine.camera.position.y < standingEyeY - 0.12)
    stepFrames(engine, WALL_COLLAPSE_ANIM_CONFIG.clearDurationSec * 0.7, 1 / 60)
    assert.equal(engine.isClearingWallCollapse(), false)
    assert.equal(haz.isAftermathCleared, true)
    assert.equal(engine.wallCollapseController.getFirstPersonEyeOffsetY(), 0)
    assert.ok(Math.abs(engine.camera.position.y - standingEyeY) < 0.04)

    engine.dispose()
  })

  // 8. Input discipline: pointer-lock ON & unlocked quick-start (>6px jitter), duplicates ignored, right-click no-op, no KeyF
  test('8. Pointer-lock & unlocked quick-start, duplicate rejection, right-click no-op & zero KeyF', () => {
    const maze = createCrossCorridorMaze()
    const engine = createHeadlessEngine(maze)
    engine.setCameraMode(CAMERA_MODES.FIRST_PERSON, { immediate: true })
    const haz = spawnWallCollapse(engine, 1, 3, 'north', { id: 'wc-input' })
    forceWallCollapsed(engine, haz)

    const stand = getSafeOppositeLanePos(haz, 1.12)
    positionPlayer(engine, stand.x, stand.z, 0, -0.3)

    // Right-click neither starts nor cancels
    assert.equal(engine.handleSecondaryAction().handled, false, 'Right-click does not start clearing')

    // Unlocked pointerdown with >6px jitter targeting masonry quick-starts clearing
    const fakeHost = {
      ...createMockCanvasHost(),
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 960, height: 540 }),
    }
    const ptrCtrl = createViewportPointerController({
      canvasHost: fakeHost,
      getEngine: () => engine,
      getLatestProps: () => ({ controlsEnabled: true }),
    })
    ptrCtrl.handlePointerDown({ button: 0, pointerId: 1, pointerType: 'mouse', clientX: 480, clientY: 270, target: fakeHost })
    ptrCtrl.handlePointerMove({ pointerId: 1, pointerType: 'mouse', clientX: 492, clientY: 274 })
    ptrCtrl.handlePointerUp({ button: 0, pointerId: 1, pointerType: 'mouse', clientX: 492, clientY: 274 })

    assert.equal(engine.isClearingWallCollapse(), true, 'Unlocked quick-start initiates clearing despite >6px jitter')
    // Duplicate left-clicks rejected cleanly
    const dupRes = engine.handlePrimaryAction()
    assert.equal(dupRes.handled, false)
    assert.equal(dupRes.reason, 'already_handling')
    // Right-click during active clearing does NOT cancel
    assert.equal(engine.handleSecondaryAction().handled, false)
    assert.equal(engine.isClearingWallCollapse(), true)

    stepFrames(engine, WALL_COLLAPSE_ANIM_CONFIG.clearDurationSec + 0.1, 1 / 60)
    assert.equal(haz.isAftermathCleared, true)

    // Also verify Drag-look works when clicking away from masonry on an uncleared pile
    const haz2 = spawnWallCollapse(engine, 5, 3, 'south', { id: 'wc-drag' })
    forceWallCollapsed(engine, haz2)
    const stand2 = getSafeOppositeLanePos(haz2, 1.12)
    positionPlayer(engine, stand2.x, stand2.z, 0, -0.25) // Facing north (away from south wall!)
    const yawBefore = engine.cameraRig.getLookDirection().yaw
    ptrCtrl.handlePointerDown({ button: 0, pointerId: 2, pointerType: 'mouse', clientX: 480, clientY: 270, target: fakeHost })
    ptrCtrl.handlePointerMove({ pointerId: 2, pointerType: 'mouse', clientX: 560, clientY: 270 })
    ptrCtrl.handlePointerUp({ button: 0, pointerId: 2, pointerType: 'mouse', clientX: 560, clientY: 270 })
    assert.equal(engine.isClearingWallCollapse(), false, 'Looking away drag-look does not false-trigger')
    assert.ok(Math.abs(engine.cameraRig.getLookDirection().yaw - yawBefore) > 0.05)

    // Verify no KeyF reintroduced in MazeViewport3D.jsx
    const viewportPath = path.resolve(
      path.dirname(fileURLToPath(import.meta.url)),
      '../../components/game/MazeViewport3D.jsx'
    )
    const viewportSrc = fs.readFileSync(viewportPath, 'utf8')
    assert.equal(/code\s*===\s*['"]KeyF['"]/.test(viewportSrc), false, 'KeyF must stay absent')

    ptrCtrl.detach?.()
    engine.dispose()
  })

  // 9. Stage-by-stage interruption & cleanup (WASD, sprint, non-fatal damage / no invuln, death, pause, resetCombat, setMaze, pools)
  test('9. Pre-commit/post-commit interruptions, damage (zero invuln), death, pause, reset & pools', () => {
    const preCommitPoints = [0.09, 0.21, 0.42, 0.65, 0.82]
    for (const targetP of preCommitPoints) {
      const maze = createStraightCorridorMaze()
      const engine = createHeadlessEngine(maze)
      engine.cameraRig.setMode(CAMERA_MODES.FIRST_PERSON)
      const audioCalls = spyAudioInteraction(engine)
      const haz = spawnWallCollapse(engine, 3, 1, 'west', { id: `wc-int-${targetP}` })
      forceWallCollapsed(engine, haz)
      const cols = haz.getColliderSpecs().map((s) =>
        engine._propCollisionIndex.colliders.find((c) => c.id === s.id)
      )

      const stand = getSafeOppositeLanePos(haz, 1.12)
      positionPlayer(engine, stand.x, stand.z, Math.PI * 0.5, -0.25)
      assert.equal(engine.handlePrimaryAction().handled, true)

      stepFrames(engine, WALL_COLLAPSE_ANIM_CONFIG.clearDurationSec * targetP, 1 / 60)
      assert.equal(haz.isAftermathCleared, false)

      // Interrupt via WASD or Sprint movement
      if (targetP < 0.3) {
        engine.stepMovement({ forwardAxis: 1, strafeAxis: 0 }, 0.04)
      } else {
        engine.stepMovement({ forwardAxis: 0, strafeAxis: 0, sprint: true }, 0.04)
      }
      stepFrames(engine, 0.04, 1 / 60)

      assert.equal(engine.isClearingWallCollapse(), false, `Interrupted cleanly at p=${targetP}`)
      assert.equal(haz.isAftermathCleared, false)
      assert.ok(cols.every((c) => c.enabled === true), 'All 3 OBBs stay enabled on pre-commit interrupt')
      assert.equal(audioCalls.length, 0)
      assert.equal(engine.wallCollapseController.getFirstPersonEyeOffsetY(), 0)

      // Retry succeeds cleanly to completion
      positionPlayer(engine, stand.x, stand.z, Math.PI * 0.5, -0.25)
      assert.equal(engine.handlePrimaryAction().handled, true)
      stepFrames(engine, WALL_COLLAPSE_ANIM_CONFIG.clearDurationSec + 0.12, 1 / 60)
      assert.equal(haz.isAftermathCleared, true)
      assert.ok(cols.every((c) => c.enabled === false))
      assert.equal(audioCalls.length, 1)
      engine.dispose()
    }

    // Post-commit interrupt (p ≈ 0.90) keeps cleared masonry & OBBs disabled without duplicate audio
    {
      const engine = createHeadlessEngine(createStraightCorridorMaze())
      const audioCalls = spyAudioInteraction(engine)
      const haz = spawnWallCollapse(engine, 3, 1, 'west', { id: 'wc-post-commit' })
      forceWallCollapsed(engine, haz)
      const stand = getSafeOppositeLanePos(haz, 1.12)
      positionPlayer(engine, stand.x, stand.z, Math.PI * 0.5, -0.25)
      assert.equal(engine.handlePrimaryAction().handled, true)

      stepFrames(engine, WALL_COLLAPSE_ANIM_CONFIG.clearDurationSec * 0.9, 1 / 60)
      assert.equal(haz.isAftermathCleared, true)
      assert.equal(audioCalls.length, 1)

      engine.stepMovement({ forwardAxis: 1, strafeAxis: 0 }, 0.04)
      stepFrames(engine, 0.05, 1 / 60)
      assert.equal(engine.isClearingWallCollapse(), false)
      assert.equal(haz.isAftermathCleared, true)
      assert.equal(audioCalls.length, 1, 'No duplicate audio emitted after post-commit interrupt')
      engine.dispose()
    }

    // Non-fatal damage applies full damage (no invulnerability) & interrupts; pause, fatal damage, resetCombat, setMaze
    {
      const engine = createHeadlessEngine(createStraightCorridorMaze())
      const haz = spawnWallCollapse(engine, 3, 1, 'west', { id: 'wc-dmg-pause' })
      forceWallCollapsed(engine, haz)
      const stand = getSafeOppositeLanePos(haz, 1.12)
      positionPlayer(engine, stand.x, stand.z, Math.PI * 0.5, -0.25)
      assert.equal(engine.handlePrimaryAction().handled, true)
      stepFrames(engine, 0.5, 1 / 60)

      const hpBefore = engine.health
      engine.applyDamage(20, { source: 'test_enemy' })
      assert.equal(engine.health, hpBefore - 20, 'Zero invulnerability during wall masonry clearing')
      assert.equal(engine.isClearingWallCollapse(), false, 'Damage interrupts active clearing')
      assert.equal(haz.isAftermathCleared, false)

      // Pause interruption
      positionPlayer(engine, stand.x, stand.z, Math.PI * 0.5, -0.25)
      assert.equal(engine.handlePrimaryAction().handled, true)
      stepFrames(engine, 0.3, 1 / 60)
      engine.setPaused(true)
      assert.equal(engine.isClearingWallCollapse(), false, 'Pause cancels active clearing')
      engine.setPaused(false)

      // Fatal damage cleanup (clear i-frames from earlier non-fatal hit first)
      engine.damageImmunityTimer = 0
      positionPlayer(engine, stand.x, stand.z, Math.PI * 0.5, -0.25)
      assert.equal(engine.handlePrimaryAction().handled, true)
      engine.applyDamage(500, { source: 'fatal' })
      assert.equal(engine.isGameOver, true)
      assert.equal(engine.isClearingWallCollapse(), false)

      // resetCombat + setMaze cleanup
      engine.resetCombat()
      assert.equal(haz.state, HAZARD_STATES.DORMANT)
      assert.equal(engine.wallCollapseController.getStateName(), WALL_COLLAPSE_STATES.IDLE)
      engine.setMaze(createCrossCorridorMaze())
      assert.equal(haz.isDisposed, true)
      engine.dispose()
    }
  })

  // 10. Cardinal orientations (N/S/E/W), sequential multi-wall clearing & cross-controller mutual exclusion
  test('10. Cardinal orientations (N/S/E/W), sequential clearing & cross-controller mutual exclusion', () => {
    const maze = createCrossCorridorMaze()
    const engine = createHeadlessEngine(maze)

    const wNorth = spawnWallCollapse(engine, 1, 3, 'north', { id: 'wc-n' })
    const wSouth = spawnWallCollapse(engine, 5, 3, 'south', { id: 'wc-s' })
    const wWest = spawnWallCollapse(engine, 3, 1, 'west', { id: 'wc-w' })
    const wEast = spawnWallCollapse(engine, 3, 7, 'east', { id: 'wc-e' })

    for (const h of [wNorth, wSouth, wWest, wEast]) {
      forceWallCollapsed(engine, h)
    }

    // Start N wall clearing & verify peer controllers reject while WallCollapseController is active
    const pN = getSafeOppositeLanePos(wNorth, 1.12)
    positionPlayer(engine, pN.x, pN.z, 0, -0.25)
    assert.equal(engine.handlePrimaryAction().handled, true)
    const srBlocked = engine.steamRepairController.tryStartRepair()
    assert.equal(srBlocked.handled, false)
    assert.equal(srBlocked.reason, 'busy_other_controller')
    const ewBlocked = engine.electricalWiringController.tryStartNeutralize()
    assert.equal(ewBlocked.handled, false)
    assert.equal(ewBlocked.reason, 'busy_other_controller')
    const fgBlocked = engine.floorGrateController.tryStartSecure()
    assert.equal(fgBlocked.handled, false)
    assert.equal(fgBlocked.reason, 'busy_other_controller')
    const furnBlocked = engine.furnitureController.tryStartHandling()
    assert.equal(furnBlocked.handled, false)
    assert.equal(furnBlocked.reason, 'other_interaction_active')
    const pipesBlocked = engine.pipesController.tryGripTarget()
    assert.equal(pipesBlocked.handled, false)
    assert.equal(pipesBlocked.reason, 'other_interaction_active')
    const rubBlocked = engine.rubbleController.tryPickup()
    assert.equal(rubBlocked.handled, false)
    assert.equal(rubBlocked.reason, 'blocked')

    stepFrames(engine, WALL_COLLAPSE_ANIM_CONFIG.clearDurationSec + 0.1, 0.025)
    assert.equal(wNorth.isAftermathCleared, true)

    // Sequentially clear South, West, and East wall collapses cleanly
    for (const h of [wSouth, wWest, wEast]) {
      const stand = getSafeOppositeLanePos(h, 1.12)
      positionPlayer(engine, stand.x, stand.z, 0, -0.25)
      const res = engine.handlePrimaryAction()
      assert.equal(res.handled, true, `Sequential clear starts for ${h.id}`)
      assert.equal(res.hazard.id, h.id)
      stepFrames(engine, WALL_COLLAPSE_ANIM_CONFIG.clearDurationSec + 0.1, 0.025)
      assert.equal(h.isAftermathCleared, true, `Sequential clear completes for ${h.id}`)
      assert.ok(
        h._colliderEntries.every((c) => c.enabled === false),
        `All 3 OBBs cleared for ${h.id}`
      )
    }

    engine.dispose()
  })

  console.log(`\nAll ${passed} MAZE-HAZARD-WALL-002 Physical Fallen Masonry Clearing Animation test groups passed!`)
}

runAllTests()
