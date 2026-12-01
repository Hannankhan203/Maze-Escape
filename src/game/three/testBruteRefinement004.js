import assert from 'node:assert/strict'
import { gridToWorld, worldToGrid, CELL_SIZE } from '../world/worldCoords.js'
import { buildPropCollisionIndex } from '../world/propCollision.js'
import {
  MazeSceneEngine,
  REVENANT_HIDING_DENIAL_MESSAGE,
  WRAITH_HIDING_DENIAL_MESSAGE,
} from './MazeSceneEngine.js'
import {
  ENEMY_STATES,
  ENEMY_TYPES,
  EnemyAgent,
  checkCorridorLineOfSight,
} from './EnemyAgent.js'
import { HIDING_SPOT_TYPES } from '../mechanics/hidingConfig.js'
import { HorrorAudioEngine } from './HorrorAudioEngine.js'

console.log('==================================================================')
console.log('MAZE-BRUTE-REFINEMENT-004 — COMPLETE ACCEPTANCE & REGRESSION SUITE')
console.log('==================================================================\n')

function createMockHost() {
  return {
    clientWidth: 800,
    clientHeight: 600,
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
    shadowMap: { enabled: false },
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
  const grid = [
    [1, 1, 1, 1, 1, 1, 1, 1, 1],
    [1, 0, 0, 0, 0, 0, 0, 0, 1],
    [1, 1, 1, 1, 1, 1, 1, 1, 1],
  ]
  return {
    id: 'ref004-corridor',
    seed: 1001,
    rows: grid.length,
    cols: grid[0].length,
    grid,
    exit: { row: 1, col: 7 },
    hidingSpots: [],
  }
}

function createOpenRoomMaze() {
  const grid = [
    [1, 1, 1, 1, 1, 1, 1],
    [1, 0, 0, 0, 0, 0, 1],
    [1, 0, 0, 0, 0, 0, 1],
    [1, 0, 0, 0, 0, 0, 1],
    [1, 0, 0, 0, 0, 0, 1],
    [1, 0, 0, 0, 0, 0, 1],
    [1, 1, 1, 1, 1, 1, 1],
  ]
  return {
    id: 'ref004-open-room',
    seed: 2002,
    rows: grid.length,
    cols: grid[0].length,
    grid,
    exit: { row: 5, col: 5 },
    hidingSpots: [],
  }
}

function createCornerMaze() {
  const grid = [
    [1, 1, 1, 1, 1, 1, 1],
    [1, 0, 0, 0, 1, 0, 1],
    [1, 0, 1, 0, 1, 0, 1],
    [1, 0, 1, 0, 0, 0, 1],
    [1, 0, 1, 1, 1, 0, 1],
    [1, 0, 0, 0, 0, 0, 1],
    [1, 1, 1, 1, 1, 1, 1],
  ]
  return {
    id: 'ref004-corner',
    seed: 3003,
    rows: grid.length,
    cols: grid[0].length,
    grid,
    exit: { row: 5, col: 5 },
    hidingSpots: [],
  }
}

function createSpotMaze(spotType) {
  const grid = [
    [1, 1, 1, 1, 1, 1, 1],
    [1, 0, 0, 0, 0, 0, 1],
    [1, 0, 0, 0, 0, 0, 1],
    [1, 1, 1, 1, 1, 1, 1],
  ]
  const maze = {
    id: `ref004-spot-${spotType}`,
    seed: 4004,
    rows: grid.length,
    cols: grid[0].length,
    grid,
    exit: { row: 1, col: 5 },
    hidingSpots: [],
  }
  const spotWorld = gridToWorld(1, 2, maze)
  maze.hidingSpots = [
    {
      id: `spot-${spotType}`,
      type: spotType,
      row: 1,
      col: 2,
      x: spotWorld.x,
      z: spotWorld.z,
      wallRow: 0,
      wallCol: 2,
      wallSide: 'north',
      yaw: 0,
    },
  ]
  return maze
}

function acquireTargetForChase(agent, target, maze) {
  const dx = target.x - agent.worldPos.x
  const dz = target.z - agent.worldPos.z
  agent.yaw = Math.atan2(-dx, -dz)
  if (agent.mesh) agent.mesh.rotation.y = agent.yaw
  agent.state = ENEMY_STATES.CHASE
  agent.awareness = 1.0
  agent.loseSightTimer = Math.max(8.0, agent.config.loseSightDuration || 5.5)
  agent.lastKnownPlayerPos = { x: target.x, y: 0, z: target.z }
  agent.lastKnownPlayerCell = worldToGrid(target.x, target.z, maze)
}

let passedCount = 0
function runTest(id, name, fn) {
  fn()
  passedCount += 1
  console.log(`[PASS] ${id} — ${name}`)
}

// ============================================================================
// SUITE 1: COMBAT RECOVERY & STATIONARY FOOTSTEPS (9 TESTS)
// ============================================================================

runTest('04-COM-01', '10+ consecutive full attack cycles without manual timer resets', () => {
  const maze = createOpenRoomMaze()
  const brute = new EnemyAgent('brute-com-01', {
    maze,
    type: ENEMY_TYPES.REVENANT,
    spawnCell: { row: 3, col: 3 },
  })
  const start = gridToWorld(3, 3, maze)
  brute.worldPos.x = start.x
  brute.worldPos.z = start.z
  brute.state = ENEMY_STATES.CHASE
  brute.awareness = 1.0
  brute.loseSightTimer = brute.config.loseSightDelay

  const playerWorldPos = { x: start.x + 1.25, y: 0, z: start.z }
  const playerGridCell = worldToGrid(playerWorldPos.x, playerWorldPos.z, maze)
  const ctx = {
    playerWorldPos,
    playerGridCell,
    playerMotion: { moved: false, isSprinting: false, actualSpeed: 0 },
  }

  let attackStarts = 0
  let attackHits = 0
  let prevState = brute.state

  // 42 seconds at 20 Hz = 840 frames (~3.4s per full attack+cooldown cycle -> >= 11 attacks)
  for (let i = 0; i < 840; i += 1) {
    const res = brute.update(0.05, ctx)
    if (brute.state === ENEMY_STATES.ATTACK && prevState !== ENEMY_STATES.ATTACK) {
      attackStarts += 1
    }
    if (res?.attackHit) {
      attackHits += 1
    }
    prevState = brute.state
  }

  // Finish any in-progress swing at loop boundary cleanly
  let guard = 0
  while (brute.state === ENEMY_STATES.ATTACK && guard < 30) {
    const res = brute.update(0.05, ctx)
    if (res?.attackHit) attackHits += 1
    guard += 1
  }

  assert.ok(attackStarts >= 10, `Expected >= 10 full attack cycles, got ${attackStarts}`)
  assert.equal(attackHits, attackStarts, `Every completed attack in range hits once (hits=${attackHits}, starts=${attackStarts})`)
  assert.notEqual(brute.state, ENEMY_STATES.IDLE, 'Brute never drops to IDLE mid-combat')
  brute.dispose()
})

runTest('04-COM-02', 'Single hit per attack cycle with exact Phantom damage (40)', () => {
  const maze = createOpenRoomMaze()
  const brute = new EnemyAgent('brute-com-02', {
    maze,
    type: ENEMY_TYPES.REVENANT,
    spawnCell: { row: 3, col: 3 },
  })
  const start = gridToWorld(3, 3, maze)
  const pPos = { x: start.x + 1.1, y: 0, z: start.z }
  brute.state = ENEMY_STATES.CHASE
  brute.awareness = 1

  let hitsThisSwing = 0
  let enteredAttack = false
  for (let i = 0; i < 60; i += 1) {
    const res = brute.update(0.05, {
      playerWorldPos: pPos,
      playerGridCell: worldToGrid(pPos.x, pPos.z, maze),
    })
    if (brute.state === ENEMY_STATES.ATTACK) enteredAttack = true
    if (res?.attackHit) {
      hitsThisSwing += 1
      assert.equal(res.attackHit.damage, 40, 'Phantom attack damage preserved at 40')
    }
    if (enteredAttack && brute.state !== ENEMY_STATES.ATTACK) break
  }
  assert.equal(hitsThisSwing, 1, 'Exactly one hit emitted per swing')
  brute.dispose()
})

runTest('04-COM-03', 'Moving/kiting player receives sustained pursuit and repeated attacks', () => {
  const maze = createOpenRoomMaze()
  const brute = new EnemyAgent('brute-com-03', {
    maze,
    type: ENEMY_TYPES.REVENANT,
    spawnCell: { row: 1, col: 1 },
  })
  const start = gridToWorld(1, 1, maze)
  brute.worldPos.x = start.x
  brute.worldPos.z = start.z
  brute.state = ENEMY_STATES.CHASE
  brute.awareness = 1

  const pPos = { x: start.x + 1.2, y: 0, z: start.z }
  let attacks = 0
  let prevState = brute.state

  for (let i = 0; i < 400; i += 1) {
    // Player repositions outward after each attack
    if (prevState === ENEMY_STATES.ATTACK && brute.state !== ENEMY_STATES.ATTACK) {
      pPos.x = Math.min(start.x + 10.5, pPos.x + 2.4)
    }
    prevState = brute.state
    brute.update(0.05, {
      playerWorldPos: pPos,
      playerGridCell: worldToGrid(pPos.x, pPos.z, maze),
      playerMotion: { moved: true, isSprinting: false, actualSpeed: 2.2 },
    })
    if (brute.state === ENEMY_STATES.ATTACK && prevState !== ENEMY_STATES.ATTACK) {
      attacks += 1
    }
  }
  assert.ok(attacks >= 4, `Expected >= 4 attacks against kiting player, got ${attacks}`)
  brute.dispose()
})

runTest('04-COM-04', 'Circling player stays tracked through turning and cooldowns', () => {
  const maze = createOpenRoomMaze()
  const brute = new EnemyAgent('brute-com-04', {
    maze,
    type: ENEMY_TYPES.REVENANT,
    spawnCell: { row: 3, col: 3 },
  })
  const center = gridToWorld(3, 3, maze)
  brute.worldPos.x = center.x
  brute.worldPos.z = center.z
  brute.state = ENEMY_STATES.CHASE
  brute.awareness = 1

  let attackCount = 0
  let prevState = brute.state
  for (let i = 0; i < 300; i += 1) {
    const angle = i * 0.08
    const pPos = {
      x: center.x + Math.cos(angle) * 1.4,
      y: 0,
      z: center.z + Math.sin(angle) * 1.4,
    }
    brute.update(0.05, {
      playerWorldPos: pPos,
      playerGridCell: worldToGrid(pPos.x, pPos.z, maze),
    })
    if (brute.state === ENEMY_STATES.ATTACK && prevState !== ENEMY_STATES.ATTACK) {
      attackCount += 1
    }
    prevState = brute.state
  }
  assert.ok(attackCount >= 3, `Expected >= 3 attacks while player circles, got ${attackCount}`)
  brute.dispose()
})

runTest('04-COM-05', 'Escaped player out of attack range during wind-up receives 0 damage', () => {
  const maze = createOpenRoomMaze()
  const brute = new EnemyAgent('brute-com-05', {
    maze,
    type: ENEMY_TYPES.REVENANT,
    spawnCell: { row: 3, col: 3 },
  })
  const center = gridToWorld(3, 3, maze)
  brute.state = ENEMY_STATES.CHASE
  brute.awareness = 1
  brute.update(0.05, {
    playerWorldPos: { x: center.x + 1.0, y: 0, z: center.z },
    playerGridCell: { row: 3, col: 3 },
  })
  assert.equal(brute.state, ENEMY_STATES.ATTACK, 'Entered windup')

  let hits = 0
  const farPos = { x: center.x + 5.0, y: 0, z: center.z }
  for (let i = 0; i < 25; i += 1) {
    const res = brute.update(0.05, {
      playerWorldPos: farPos,
      playerGridCell: worldToGrid(farPos.x, farPos.z, maze),
    })
    if (res?.attackHit) hits += 1
  }
  assert.equal(hits, 0, 'Escaped player takes 0 damage')
  assert.notEqual(brute.state, ENEMY_STATES.ATTACK, 'Brute exits attack smoothly after miss')
  brute.dispose()
})

runTest('04-COM-06', 'Wall-blocked attack fails to hit and triggers pursuit recovery', () => {
  const grid = [
    [1, 1, 1, 1, 1],
    [1, 0, 1, 0, 1],
    [1, 0, 0, 0, 1],
    [1, 1, 1, 1, 1],
  ]
  const maze = { id: 'wall-blk', rows: 4, cols: 5, grid }
  const brute = new EnemyAgent('brute-com-06', {
    maze,
    type: ENEMY_TYPES.REVENANT,
    spawnCell: { row: 1, col: 1 },
  })
  const w1 = gridToWorld(1, 1, maze)
  const w2 = gridToWorld(1, 3, maze)
  brute.state = ENEMY_STATES.ATTACK
  brute.attackTimer = brute.config.attackHitDelay - 0.05
  brute.attackHasHit = false

  const res = brute.update(0.1, {
    playerWorldPos: { x: w2.x, y: 0, z: w2.z },
    playerGridCell: { row: 1, col: 3 },
  })
  assert.equal(res.attackHit, null, 'Wall blocks Brute melee hit')
  // Finish attack and confirm Brute continues navigating toward corridor below wall
  for (let i = 0; i < 25; i += 1) {
    brute.update(0.05, {
      playerWorldPos: { x: w2.x, y: 0, z: w2.z },
      playerGridCell: { row: 1, col: 3 },
    })
  }
  assert.notEqual(brute.state, ENEMY_STATES.ATTACK)
  assert.ok(brute.worldPos.z > w1.z, 'Brute navigates around separating wall')
  brute.dispose()
})

runTest('04-COM-07', 'Echo Pulse stun interrupts attack and cleanly restores pursuit & attacks', () => {
  const maze = createOpenRoomMaze()
  const brute = new EnemyAgent('brute-com-07', {
    maze,
    type: ENEMY_TYPES.REVENANT,
    spawnCell: { row: 3, col: 3 },
  })
  const start = gridToWorld(3, 3, maze)
  const pPos = { x: start.x + 1.2, y: 0, z: start.z }
  brute.state = ENEMY_STATES.ATTACK
  brute.attackTimer = 0.2
  brute.awareness = 1
  brute.lastKnownPlayerPos = { ...pPos }
  brute.applyStun(0.8)

  assert.equal(brute.isStunned, true)
  assert.notEqual(brute.state, ENEMY_STATES.ATTACK)

  const stunnedPos = { ...brute.worldPos }
  for (let i = 0; i < 10; i += 1) {
    brute.update(0.05, { playerWorldPos: pPos })
  }
  assert.equal(brute.worldPos.x, stunnedPos.x, 'Stunned Brute does not move X')
  assert.equal(brute.worldPos.z, stunnedPos.z, 'Stunned Brute does not move Z')

  let reattacked = false
  for (let i = 0; i < 80; i += 1) {
    brute.update(0.05, { playerWorldPos: pPos, playerGridCell: worldToGrid(pPos.x, pPos.z, maze) })
    if (brute.state === ENEMY_STATES.ATTACK) {
      reattacked = true
      break
    }
  }
  assert.equal(brute.isStunned, false, 'Stun expires cleanly')
  assert.equal(reattacked, true, 'Post-stun Brute resumes attack')
  brute.dispose()
})

runTest('04-COM-08', 'Stationary, stunned, attacking, and cooldown-holding Brute emits NO footsteps; moving Brute DOES', () => {
  const maze = createOpenRoomMaze()
  const brute = new EnemyAgent('brute-com-08', {
    maze,
    type: ENEMY_TYPES.REVENANT,
    spawnCell: { row: 3, col: 3 },
  })
  const start = gridToWorld(3, 3, maze)
  brute.worldPos.x = start.x
  brute.worldPos.z = start.z
  brute.state = ENEMY_STATES.CHASE
  brute.awareness = 1

  const audio = new HorrorAudioEngine({ enabled: true, recordCueHistory: true })
  audio.setMaze(maze)
  audio.clearCueHistory()
  const countStepCues = () =>
    audio.getCueHistory().filter((c) => c.type === 'enemy_footstep').length

  // Cooldown hold right next to player -> stationary -> 0 footsteps
  brute.attackCooldownTimer = 1.5
  const holdPos = { x: start.x + 1.0, y: 0, z: start.z }
  for (let i = 0; i < 20; i += 1) {
    brute.update(0.05, { playerWorldPos: holdPos, playerGridCell: { row: 3, col: 3 } })
    assert.equal(brute.isMovingThisFrame, false, 'Cooldown hold is stationary')
    audio.update(0.05, { playerWorldPos: holdPos, enemies: [brute] })
  }
  assert.equal(countStepCues(), 0, '0 footsteps emitted during cooldown hold')

  // Stunned -> 0 footsteps
  brute.applyStun(1.0)
  for (let i = 0; i < 15; i += 1) {
    brute.update(0.05, { playerWorldPos: { x: start.x + 6, y: 0, z: start.z } })
    audio.update(0.05, { playerWorldPos: holdPos, enemies: [brute] })
  }
  assert.equal(countStepCues(), 0, '0 footsteps emitted while stunned')

  // Genuine chase movement -> footsteps resume
  brute.isStunned = false
  brute.stunTimer = 0
  brute.attackCooldownTimer = 0
  const chaseTarget = { x: start.x + 8.0, y: 0, z: start.z }
  for (let i = 0; i < 25; i += 1) {
    brute.update(0.05, { playerWorldPos: chaseTarget, playerGridCell: worldToGrid(chaseTarget.x, chaseTarget.z, maze) })
    audio.update(0.05, { playerWorldPos: holdPos, enemies: [brute] })
  }
  assert.ok(countStepCues() >= 1, `Moving Brute emits footsteps (got ${countStepCues()})`)

  audio.dispose()
  brute.dispose()
})

runTest('04-COM-09', 'Phantom preserves slow juggernaut identity & Wrath difference', () => {
  const maze = createOpenRoomMaze()
  const brute = new EnemyAgent('brute-com-09', { maze, type: ENEMY_TYPES.REVENANT, spawnCell: { row: 1, col: 1 } })
  const stalker = new EnemyAgent('stalker-com-09', { maze, type: ENEMY_TYPES.WRAITH, spawnCell: { row: 1, col: 2 } })
  assert.equal(brute.config.chaseSpeed, 3.65)
  assert.equal(brute.config.radius, 0.64)
  assert.equal(brute.config.attackDamage, 40)
  assert.ok(stalker.config.chaseSpeed > brute.config.chaseSpeed + 1.0, 'Wrath remains much faster than Phantom')
  brute.dispose()
  stalker.dispose()
})

// ============================================================================
// SUITE 2: FULL-GROUND NAVIGATION (15 SCENARIOS)
// ============================================================================

runTest('04-NAV-01', 'Open room off-center world target reached accurately (not cell-center snapped)', () => {
  const maze = createOpenRoomMaze()
  const brute = new EnemyAgent('brute-nav-01', { maze, type: ENEMY_TYPES.REVENANT, spawnCell: { row: 1, col: 1 } })
  const centerTarget = gridToWorld(3, 3, maze)
  const offCenterTarget = { x: centerTarget.x + 0.95, y: 0, z: centerTarget.z - 0.85 }
  acquireTargetForChase(brute, offCenterTarget, maze)

  for (let i = 0; i < 120; i += 1) {
    brute.update(0.05, {
      playerWorldPos: offCenterTarget,
      playerGridCell: worldToGrid(offCenterTarget.x, offCenterTarget.z, maze),
    })
  }
  const distToOffCenter = Math.hypot(brute.worldPos.x - offCenterTarget.x, brute.worldPos.z - offCenterTarget.z)
  assert.ok(distToOffCenter <= 2.1, `Brute tracks off-center position cleanly (dist=${distToOffCenter.toFixed(2)})`)
  brute.dispose()
})

runTest('04-NAV-02', 'Corridor left-edge floor traversal without forced centerline snap', () => {
  const maze = createCorridorMaze()
  const brute = new EnemyAgent('brute-nav-02', { maze, type: ENEMY_TYPES.REVENANT, spawnCell: { row: 1, col: 1 } })
  const leftLaneTarget = { x: gridToWorld(1, 6, maze).x, y: 0, z: gridToWorld(1, 6, maze).z - 0.85 }
  const startCenter = gridToWorld(1, 1, maze)
  brute.worldPos.x = startCenter.x
  brute.worldPos.z = startCenter.z - 0.8
  acquireTargetForChase(brute, leftLaneTarget, maze)

  let stayedOffCenter = false
  for (let i = 0; i < 100; i += 1) {
    brute.update(0.05, {
      playerWorldPos: leftLaneTarget,
      playerGridCell: { row: 1, col: 6 },
    })
    if (brute.worldPos.z < startCenter.z - 0.4) stayedOffCenter = true
  }
  assert.equal(stayedOffCenter, true, 'Traversed corridor off-center left lane smoothly')
  assert.ok(brute.worldPos.x > startCenter.x + CELL_SIZE * 2, 'Advanced down corridor')
  brute.dispose()
})

runTest('04-NAV-03', 'Corridor right-edge floor traversal without forced centerline snap', () => {
  const maze = createCorridorMaze()
  const brute = new EnemyAgent('brute-nav-03', { maze, type: ENEMY_TYPES.REVENANT, spawnCell: { row: 1, col: 1 } })
  const rightLaneTarget = { x: gridToWorld(1, 6, maze).x, y: 0, z: gridToWorld(1, 6, maze).z + 0.85 }
  const startCenter = gridToWorld(1, 1, maze)
  brute.worldPos.x = startCenter.x
  brute.worldPos.z = startCenter.z + 0.8
  acquireTargetForChase(brute, rightLaneTarget, maze)

  let stayedOffCenter = false
  for (let i = 0; i < 100; i += 1) {
    brute.update(0.05, {
      playerWorldPos: rightLaneTarget,
      playerGridCell: { row: 1, col: 6 },
    })
    if (brute.worldPos.z > startCenter.z + 0.4) stayedOffCenter = true
  }
  assert.equal(stayedOffCenter, true, 'Traversed corridor off-center right lane smoothly')
  brute.dispose()
})

runTest('04-NAV-04', 'Smooth corner approach around inner wall without clipping', () => {
  const maze = createCornerMaze()
  const brute = new EnemyAgent('brute-nav-04', { maze, type: ENEMY_TYPES.REVENANT, spawnCell: { row: 1, col: 1 } })
  const target = gridToWorld(3, 3, maze)
  acquireTargetForChase(brute, target, maze)

  for (let i = 0; i < 140; i += 1) {
    brute.update(0.05, { playerWorldPos: target, playerGridCell: { row: 3, col: 3 } })
    const c = worldToGrid(brute.worldPos.x, brute.worldPos.z, maze)
    assert.equal(maze.grid[c.row][c.col], 0, 'Never enters wall tile around corner')
  }
  const finalDist = Math.hypot(brute.worldPos.x - target.x, brute.worldPos.z - target.z)
  assert.ok(finalDist < 2.2, `Navigated corner cleanly to target (dist=${finalDist.toFixed(2)})`)
  brute.dispose()
})

runTest('04-NAV-05', 'Corner departure to off-center target', () => {
  const maze = createCornerMaze()
  const brute = new EnemyAgent('brute-nav-05', { maze, type: ENEMY_TYPES.REVENANT, spawnCell: { row: 1, col: 3 } })
  const destCenter = gridToWorld(3, 5, maze)
  const dest = { x: destCenter.x + 0.6, y: 0, z: destCenter.z - 0.5 }
  acquireTargetForChase(brute, dest, maze)

  for (let i = 0; i < 140; i += 1) {
    brute.update(0.05, { playerWorldPos: dest, playerGridCell: { row: 3, col: 5 } })
  }
  assert.ok(Math.hypot(brute.worldPos.x - dest.x, brute.worldPos.z - dest.z) < 2.2)
  brute.dispose()
})

runTest('04-NAV-06', 'Multi-turn S-bend traversal completes stably', () => {
  const maze = createCornerMaze()
  const brute = new EnemyAgent('brute-nav-06', { maze, type: ENEMY_TYPES.REVENANT, spawnCell: { row: 1, col: 1 } })
  const dest = gridToWorld(5, 5, maze)
  acquireTargetForChase(brute, dest, maze)
  brute.loseSightTimer = 15

  for (let i = 0; i < 220; i += 1) {
    brute.update(0.05, { playerWorldPos: dest, playerGridCell: { row: 5, col: 5 } })
  }
  assert.ok(Math.hypot(brute.worldPos.x - dest.x, brute.worldPos.z - dest.z) < 2.2)
  brute.dispose()
})

runTest('04-NAV-07', 'Prop/obstacle circumvention using multi-angle clearance steering', () => {
  const maze = createCorridorMaze()
  const midWorld = gridToWorld(1, 3, maze)
  maze.propColliders = buildPropCollisionIndex(
    [
      {
        id: 'center-crate',
        type: 'crate',
        row: 1,
        col: 3,
        x: midWorld.x,
        z: midWorld.z + 0.4,
        halfW: 0.45,
        halfD: 0.45,
      },
    ],
    maze
  )
  const brute = new EnemyAgent('brute-nav-07', { maze, type: ENEMY_TYPES.REVENANT, spawnCell: { row: 1, col: 1 } })
  const goal = gridToWorld(1, 6, maze)
  acquireTargetForChase(brute, goal, maze)

  for (let i = 0; i < 160; i += 1) {
    brute.update(0.05, { playerWorldPos: goal, playerGridCell: { row: 1, col: 6 } })
  }
  assert.ok(brute.worldPos.x > midWorld.x + 1.0, `Passed around prop collider (x=${brute.worldPos.x.toFixed(2)}, mid=${midWorld.x.toFixed(2)})`)
  brute.dispose()
})

runTest('04-NAV-08', 'Walkable corridor enforces 0.64m radius safely', () => {
  const maze = createCorridorMaze()
  const brute = new EnemyAgent('brute-nav-08', { maze, type: ENEMY_TYPES.REVENANT, spawnCell: { row: 1, col: 1 } })
  assert.equal(brute.config.radius, 0.64)
  const wallProbe = gridToWorld(1, 2, maze)
  const safeCheck = checkCorridorLineOfSight(
    gridToWorld(1, 1, maze),
    { x: wallProbe.x, z: wallProbe.z - CELL_SIZE * 0.49 },
    maze,
    0.64
  )
  assert.equal(safeCheck, false, '0.64m corridor LOS rejects grazing against corridor wall')
  brute.dispose()
})

runTest('04-NAV-09', 'Open room diagonal pathing uses direct corridor LOS (no zig-zag)', () => {
  const maze = createOpenRoomMaze()
  const brute = new EnemyAgent('brute-nav-09', { maze, type: ENEMY_TYPES.REVENANT, spawnCell: { row: 1, col: 1 } })
  const start = gridToWorld(1, 1, maze)
  const diagEnd = gridToWorld(5, 5, maze)
  assert.equal(checkCorridorLineOfSight(start, diagEnd, maze, 0.64), true, 'Open room diagonal clears corridor LOS')

  brute.worldPos.x = start.x
  brute.worldPos.z = start.z
  acquireTargetForChase(brute, diagEnd, maze)

  let traveled = 0
  let prevX = brute.worldPos.x
  let prevZ = brute.worldPos.z
  for (let i = 0; i < 160; i += 1) {
    brute.update(0.05, { playerWorldPos: diagEnd, playerGridCell: { row: 5, col: 5 } })
    traveled += Math.hypot(brute.worldPos.x - prevX, brute.worldPos.z - prevZ)
    prevX = brute.worldPos.x
    prevZ = brute.worldPos.z
    if (Math.hypot(brute.worldPos.x - diagEnd.x, brute.worldPos.z - diagEnd.z) <= brute.config.attackRange) break
  }
  const directDist = Math.hypot(diagEnd.x - start.x, diagEnd.z - start.z) - brute.config.attackRange
  assert.ok(traveled <= directDist + 1.5, `Diagonal pursuit takes direct path (traveled=${traveled.toFixed(2)}, direct=${directDist.toFixed(2)})`)
  brute.dispose()
})

runTest('04-NAV-10', 'Same-cell continuous off-center tracking advances cleanly', () => {
  const maze = createOpenRoomMaze()
  const brute = new EnemyAgent('brute-nav-10', { maze, type: ENEMY_TYPES.REVENANT, spawnCell: { row: 3, col: 3 } })
  const c = gridToWorld(3, 3, maze)
  brute.worldPos.x = c.x - 1.1
  brute.worldPos.z = c.z - 1.1
  const sameCellTarget = { x: c.x + 1.1, y: 0, z: c.z + 1.1 }
  acquireTargetForChase(brute, sameCellTarget, maze)
  const startX = brute.worldPos.x
  const startDist = Math.hypot(brute.worldPos.x - sameCellTarget.x, brute.worldPos.z - sameCellTarget.z)
  for (let i = 0; i < 20; i += 1) {
    brute.update(0.05, { playerWorldPos: sameCellTarget, playerGridCell: { row: 3, col: 3 } })
  }
  const endDist = Math.hypot(brute.worldPos.x - sameCellTarget.x, brute.worldPos.z - sameCellTarget.z)
  assert.ok(brute.worldPos.x > startX + 0.5 && endDist < startDist - 0.7 && endDist <= brute.config.attackRange + 0.1, `Moves continuously across same cell toward off-center target (dx=${(brute.worldPos.x - startX).toFixed(2)}, endDist=${endDist.toFixed(2)})`)
  brute.dispose()
})

runTest('04-NAV-11', 'Dynamically moving target triggers updated pursuit vector', () => {
  const maze = createOpenRoomMaze()
  const brute = new EnemyAgent('brute-nav-11', { maze, type: ENEMY_TYPES.REVENANT, spawnCell: { row: 3, col: 1 } })
  const north = gridToWorld(2, 3, maze)
  const south = gridToWorld(4, 3, maze)
  acquireTargetForChase(brute, north, maze)
  for (let i = 0; i < 15; i += 1) {
    brute.update(0.05, { playerWorldPos: north, playerGridCell: { row: 2, col: 3 } })
  }
  const zAfterNorth = brute.worldPos.z
  for (let i = 1; i <= 30; i += 1) {
    const t = i / 30
    const movingPos = { x: north.x, y: 0, z: north.z + (south.z - north.z) * t }
    brute.update(0.05, {
      playerWorldPos: movingPos,
      playerGridCell: worldToGrid(movingPos.x, movingPos.z, maze),
    })
  }
  assert.ok(brute.worldPos.z > zAfterNorth + 1.0, `Pivots smoothly when target shifts south (zBefore=${zAfterNorth.toFixed(2)}, zAfter=${brute.worldPos.z.toFixed(2)})`)
  brute.dispose()
})

runTest('04-NAV-12', 'Invalid/NaN waypoints recover safely without throwing', () => {
  const maze = createCorridorMaze()
  const brute = new EnemyAgent('brute-nav-12', { maze, type: ENEMY_TYPES.REVENANT, spawnCell: { row: 1, col: 1 } })
  brute.currentPathWaypoints = [null, { x: NaN, z: 0 }, undefined]
  brute.currentPathIndex = 0
  const res = brute._moveAlongPath(3.65, 0.05)
  assert.equal(typeof res.arrived, 'boolean')
  assert.equal(brute._needsImmediateRepath, true)
  brute.dispose()
})

runTest('04-NAV-13', 'Unreachable target inside wall degrades cleanly without infinite loop', () => {
  const maze = createCorridorMaze()
  const brute = new EnemyAgent('brute-nav-13', { maze, type: ENEMY_TYPES.REVENANT, spawnCell: { row: 1, col: 1 } })
  brute.state = ENEMY_STATES.CHASE
  const ok = brute._tryNavigateToCell({ row: 0, col: 0 }, { targetWorldPos: gridToWorld(0, 0, maze) })
  assert.equal(typeof ok, 'boolean')
  brute.dispose()
})

runTest('04-NAV-14', 'Post-attack off-center navigation immediately resumes pursuit', () => {
  const maze = createOpenRoomMaze()
  const brute = new EnemyAgent('brute-nav-14', { maze, type: ENEMY_TYPES.REVENANT, spawnCell: { row: 3, col: 3 } })
  const start = gridToWorld(3, 3, maze)
  brute.worldPos.x = start.x
  brute.worldPos.z = start.z
  const movedAway = { x: start.x + 5.0, y: 0, z: start.z + 1.2 }
  acquireTargetForChase(brute, movedAway, maze)
  brute.state = ENEMY_STATES.ATTACK
  brute.attackTimer = 0.05

  const beforeX = brute.worldPos.x
  for (let i = 0; i < 38; i += 1) {
    brute.update(0.05, {
      playerWorldPos: movedAway,
      playerGridCell: worldToGrid(movedAway.x, movedAway.z, maze),
    })
  }
  assert.ok(brute.worldPos.x > beforeX + 1.5, `Moves toward off-center player right after attack finishes (dx=${(brute.worldPos.x - beforeX).toFixed(2)})`)
  brute.dispose()
})

runTest('04-NAV-15', 'Open corridor chase speed preserves 3.65 m/s identity', () => {
  const maze = createCorridorMaze()
  const brute = new EnemyAgent('brute-nav-15', { maze, type: ENEMY_TYPES.REVENANT, spawnCell: { row: 1, col: 1 } })
  const start = gridToWorld(1, 1, maze)
  const target = gridToWorld(1, 7, maze)
  brute.worldPos.x = start.x
  brute.worldPos.z = start.z
  acquireTargetForChase(brute, target, maze)

  for (let i = 0; i < 20; i += 1) {
    brute.update(0.05, { playerWorldPos: target, playerGridCell: { row: 1, col: 7 } })
  }
  const dist = Math.hypot(brute.worldPos.x - start.x, brute.worldPos.z - start.z)
  assert.ok(dist >= 3.45 && dist <= 3.85, `Expected ~3.65m in 1.0s at 3.65 m/s, measured ${dist.toFixed(3)}m`)
  brute.dispose()
})

// ============================================================================
// SUITE 3: EXPLOIT-PROOF HIDING DENIAL & EXIT REACQUISITION (14 SCENARIOS)
// ============================================================================

runTest('04-HID-01', '10+ consecutive hiding attempts remain blocked (no throttle bypass)', () => {
  const maze = createSpotMaze(HIDING_SPOT_TYPES.METAL_CUPBOARD)
  const engine = new MazeSceneEngine(createMockHost(), {
    createRenderer: () => createMockRenderer(),
    enemies: { autoSpawn: false },
  })
  engine.setMaze(maze)
  engine.cancelSpawnSequence?.({ syncYaw: false })
  const spot = engine.hidingSpotManager.getHidingSpot('spot-metal_cupboard')
  engine.setPlayerWorldPosition(spot.entryAnchor.x, 0, spot.entryAnchor.z, { immediate: true })
  const brute = engine.spawnEnemy({ type: ENEMY_TYPES.REVENANT, spawnCell: { row: 2, col: 2 } })
  brute.worldPos.x = spot.entryAnchor.x + 2.0
  brute.worldPos.z = spot.entryAnchor.z
  brute.state = ENEMY_STATES.CHASE

  for (let i = 0; i < 12; i += 1) {
    const res = engine.handlePrimaryAction()
    assert.equal(res.handled, true)
    assert.equal(res.action, 'hide_denied', `Attempt ${i + 1} denied`)
    assert.equal(res.message, REVENANT_HIDING_DENIAL_MESSAGE)
    assert.equal(engine.hidingSpotManager.isPlayerHiding(), false)
  }
  engine.dispose()
})

const ALL_EIGHT_SPOT_TYPES = [
  { id: '04-HID-02', type: HIDING_SPOT_TYPES.METAL_CUPBOARD, getter: 'getMetalCupboardController' },
  { id: '04-HID-03', type: HIDING_SPOT_TYPES.ELEVATED_PLATFORM, getter: 'getElevatedPlatformController' },
  { id: '04-HID-04', type: HIDING_SPOT_TYPES.PIPE_CRAWLSPACE, getter: 'getPipeCrawlspaceController' },
  { id: '04-HID-05', type: HIDING_SPOT_TYPES.MACHINERY_HIDING, getter: 'getMachineryController' },
  { id: '04-HID-06', type: HIDING_SPOT_TYPES.WALL_ALCOVE, getter: 'getWallAlcoveController' },
  { id: '04-HID-07', type: HIDING_SPOT_TYPES.HEAVY_INDUSTRIAL_CURTAINS, getter: 'getHeavyCurtainsController' },
  { id: '04-HID-08', type: HIDING_SPOT_TYPES.FLOOR_HATCH, getter: 'getFloorHatchController' },
  { id: '04-HID-09', type: HIDING_SPOT_TYPES.STORAGE_SHELVES, getter: 'getStorageShelvesController' },
]

for (const info of ALL_EIGHT_SPOT_TYPES) {
  runTest(info.id, `Active Brute blocks primary + repeated + direct controller startEntry for ${info.type}`, () => {
    const maze = createSpotMaze(info.type)
    const engine = new MazeSceneEngine(createMockHost(), {
      createRenderer: () => createMockRenderer(),
      enemies: { autoSpawn: false },
    })
    engine.setMaze(maze)
    engine.cancelSpawnSequence?.({ syncYaw: false })
    const spot = engine.hidingSpotManager.getHidingSpot(`spot-${info.type}`)
    engine.setPlayerWorldPosition(spot.entryAnchor.x, 0, spot.entryAnchor.z, { immediate: true })

    const brute = engine.spawnEnemy({ type: ENEMY_TYPES.REVENANT, spawnCell: { row: 2, col: 2 } })
    brute.worldPos.x = spot.entryAnchor.x + 2.2
    brute.worldPos.z = spot.entryAnchor.z
    brute.state = ENEMY_STATES.CHASE

    const r1 = engine.handlePrimaryAction()
    const r2 = engine.handlePrimaryAction()
    const ctrl = engine[info.getter]()
    assert.ok(ctrl, `Controller exists for ${info.type}`)
    const r3 = ctrl.startEntry(spot)

    assert.equal(r1.action, 'hide_denied')
    assert.equal(r2.action, 'hide_denied')
    assert.equal(r3.action, 'hide_denied')
    assert.equal(r3.message, REVENANT_HIDING_DENIAL_MESSAGE)
    assert.equal(ctrl.isActive(), false)
    assert.equal(engine.isPlayerInActiveHidingController(), false)
    assert.equal(engine.hidingSpotManager.isPlayerHiding(), false)
    engine.dispose()
  })
}

runTest('04-HID-10', 'Alerted Brute in INVESTIGATE/SEARCH with high awareness or post-attack threat denies hiding', () => {
  const maze = createSpotMaze(HIDING_SPOT_TYPES.WALL_ALCOVE)
  const engine = new MazeSceneEngine(createMockHost(), {
    createRenderer: () => createMockRenderer(),
    enemies: { autoSpawn: false },
  })
  engine.setMaze(maze)
  engine.cancelSpawnSequence?.({ syncYaw: false })
  const spot = engine.hidingSpotManager.getHidingSpot('spot-wall_alcove')
  engine.setPlayerWorldPosition(spot.entryAnchor.x, 0, spot.entryAnchor.z, { immediate: true })

  const brute = engine.spawnEnemy({ type: ENEMY_TYPES.REVENANT, spawnCell: { row: 2, col: 2 } })
  brute.worldPos.x = spot.entryAnchor.x + 2.5
  brute.worldPos.z = spot.entryAnchor.z
  brute.state = ENEMY_STATES.INVESTIGATE
  brute.awareness = 0.85

  const res = engine.handlePrimaryAction()
  assert.equal(res.action, 'hide_denied')
  assert.equal(res.message, REVENANT_HIDING_DENIAL_MESSAGE)
  engine.dispose()
})

runTest('04-HID-11', 'Compromised spot re-entry denied when Brute has LOS', () => {
  const maze = createSpotMaze(HIDING_SPOT_TYPES.HEAVY_INDUSTRIAL_CURTAINS)
  const engine = new MazeSceneEngine(createMockHost(), {
    createRenderer: () => createMockRenderer(),
    enemies: { autoSpawn: false },
  })
  engine.setMaze(maze)
  engine.cancelSpawnSequence?.({ syncYaw: false })
  const spot = engine.hidingSpotManager.getHidingSpot('spot-heavy_industrial_curtains')
  engine.setPlayerWorldPosition(spot.entryAnchor.x, 0, spot.entryAnchor.z, { immediate: true })

  // Enter while Brute away, mark compromised & exit, then retry immediately with Brute nearby
  spot.enter({ spottedEntering: false })
  spot.compromised = true
  spot.exit({ forced: true, cooldownSec: 0 })
  assert.ok(spot.compromisedCooldownSec > 0)

  const brute = engine.spawnEnemy({ type: ENEMY_TYPES.REVENANT, spawnCell: { row: 2, col: 2 } })
  brute.worldPos.x = spot.entryAnchor.x + 2.5
  brute.worldPos.z = spot.entryAnchor.z
  brute.state = ENEMY_STATES.PATROL
  brute.awareness = 0.2

  const res = engine.handlePrimaryAction()
  assert.equal(res.action, 'hide_denied')
  assert.equal(res.message, REVENANT_HIDING_DENIAL_MESSAGE)
  engine.dispose()
})

runTest('04-HID-12', 'Exiting all 8 hiding spot types triggers immediate Phantom reacquisition & pursuit/attack', () => {
  for (const info of ALL_EIGHT_SPOT_TYPES) {
    const maze = createSpotMaze(info.type)
    const engine = new MazeSceneEngine(createMockHost(), {
      createRenderer: () => createMockRenderer(),
      enemies: { autoSpawn: false },
    })
    engine.setMaze(maze)
    engine.cancelSpawnSequence?.({ syncYaw: false })
    const spot = engine.hidingSpotManager.getHidingSpot(`spot-${info.type}`)
    engine.setPlayerWorldPosition(spot.entryAnchor.x, 0, spot.entryAnchor.z, { immediate: true })

    // Enter calmly first (no active enemy nearby)
    const ctrl = engine[info.getter]()
    const enterRes = engine.handlePrimaryAction()
    assert.equal(enterRes.handled, true, `Enter succeeds for ${info.type}`)
    for (let i = 0; i < 160; i += 1) {
      engine.stepFrame(0.02)
      if (ctrl.isConcealed()) break
    }
    assert.equal(ctrl.isConcealed(), true, `Reached concealed in ${info.type}`)

    // Place Brute waiting nearby in SEARCH/PATROL near the spot
    const brute = engine.spawnEnemy({ type: ENEMY_TYPES.REVENANT, spawnCell: { row: 1, col: 4 } })
    brute.worldPos.x = spot.entryAnchor.x + 2.8
    brute.worldPos.z = spot.entryAnchor.z
    brute.state = ENEMY_STATES.SEARCH
    brute.searchTimer = 1.5

    // Player exits via secondary action
    const exitRes = engine.handleSecondaryAction()
    assert.equal(exitRes.handled, true, `Exit succeeds for ${info.type}`)
    for (let i = 0; i < 140; i += 1) {
      engine.stepFrame(0.02)
      if (!ctrl.isActive()) break
    }
    assert.equal(ctrl.isActive(), false, `Exited cleanly from ${info.type}`)

    // Brute must NOT remain frozen in SEARCH/IDLE; should acquire CHASE and advance/attack
    let reacquiredChase = false
    for (let i = 0; i < 60; i += 1) {
      engine.stepFrame(0.05)
      if (brute.state === ENEMY_STATES.CHASE || brute.state === ENEMY_STATES.ATTACK) {
        reacquiredChase = true
        break
      }
    }
    assert.equal(reacquiredChase, true, `Phantom immediately reacquired player after exiting ${info.type}`)
    engine.dispose()
  }
})

runTest('04-HID-13', 'Stealth hiding allowed when Brute is calm PATROL, wall-occluded, or stunned', () => {
  // Wall-occluded & stunned checks
  const grid = [
    [1, 1, 1, 1, 1],
    [1, 0, 1, 0, 1],
    [1, 0, 1, 0, 1],
    [1, 1, 1, 1, 1],
  ]
  const maze = {
    id: 'stealth-ok',
    seed: 5005,
    rows: 4,
    cols: 5,
    grid,
    exit: { row: 2, col: 1 },
    hidingSpots: [],
  }
  const sw = gridToWorld(2, 1, maze)
  maze.hidingSpots = [
    {
      id: 'spot-occluded',
      type: HIDING_SPOT_TYPES.WALL_ALCOVE,
      row: 2,
      col: 1,
      x: sw.x,
      z: sw.z,
      wallRow: 2,
      wallCol: 0,
      wallSide: 'west',
      yaw: Math.PI / 2,
    },
  ]
  const engine = new MazeSceneEngine(createMockHost(), {
    createRenderer: () => createMockRenderer(),
    enemies: { autoSpawn: false },
  })
  engine.setMaze(maze)
  engine.cancelSpawnSequence?.({ syncYaw: false })
  const spot = engine.hidingSpotManager.getHidingSpot('spot-occluded')
  engine.setPlayerWorldPosition(spot.entryAnchor.x, 0, spot.entryAnchor.z, { immediate: true })

  // Brute chasing behind separating wall -> hiding succeeds
  const brute = engine.spawnEnemy({ type: ENEMY_TYPES.REVENANT, spawnCell: { row: 2, col: 3 } })
  brute.state = ENEMY_STATES.CHASE
  const occRes = engine.handlePrimaryAction()
  assert.equal(occRes.handled, true)
  assert.notEqual(occRes.action, 'hide_denied', 'Wall-occluded Brute allows stealth hide')
  engine.dispose()

  // Stunned Brute with direct LOS -> hiding succeeds
  const openMaze = createSpotMaze(HIDING_SPOT_TYPES.METAL_CUPBOARD)
  const eng2 = new MazeSceneEngine(createMockHost(), {
    createRenderer: () => createMockRenderer(),
    enemies: { autoSpawn: false },
  })
  eng2.setMaze(openMaze)
  eng2.cancelSpawnSequence?.({ syncYaw: false })
  const s2 = eng2.hidingSpotManager.getHidingSpot('spot-metal_cupboard')
  eng2.setPlayerWorldPosition(s2.entryAnchor.x, 0, s2.entryAnchor.z, { immediate: true })
  const b2 = eng2.spawnEnemy({ type: ENEMY_TYPES.REVENANT, spawnCell: { row: 2, col: 2 } })
  b2.worldPos.x = s2.entryAnchor.x + 1.5
  b2.worldPos.z = s2.entryAnchor.z
  b2.state = ENEMY_STATES.CHASE
  b2.applyStun(2.0)
  const stunRes = eng2.handlePrimaryAction()
  assert.equal(stunRes.handled, true)
  assert.notEqual(stunRes.action, 'hide_denied', 'Stunned Brute allows hiding')
  eng2.dispose()
})

runTest('04-HID-14', 'Wrath (STALKER) and Hunter remain distinct and unaffected', () => {
  const maze = createSpotMaze(HIDING_SPOT_TYPES.METAL_CUPBOARD)
  const engine = new MazeSceneEngine(createMockHost(), {
    createRenderer: () => createMockRenderer(),
    enemies: { autoSpawn: false },
  })
  engine.setMaze(maze)
  engine.cancelSpawnSequence?.({ syncYaw: false })
  const spot = engine.hidingSpotManager.getHidingSpot('spot-metal_cupboard')
  engine.setPlayerWorldPosition(spot.entryAnchor.x, 0, spot.entryAnchor.z, { immediate: true })

  const stalker = engine.spawnEnemy({ type: ENEMY_TYPES.WRAITH, spawnCell: { row: 2, col: 2 } })
  stalker.worldPos.x = spot.entryAnchor.x + 1.5
  stalker.worldPos.z = spot.entryAnchor.z
  stalker.state = ENEMY_STATES.CHASE
  const res = engine.handlePrimaryAction()
  assert.equal(res.action, 'hide_denied')
  assert.equal(res.message, WRAITH_HIDING_DENIAL_MESSAGE, 'Wrath denial message preserved')

  const hunter = engine.spawnEnemy({ type: ENEMY_TYPES.PHANTOM, spawnCell: { row: 2, col: 4 } })
  assert.equal(hunter.getType(), ENEMY_TYPES.PHANTOM)
  engine.dispose()
})

console.log('\n==================================================================')
console.log(`ALL MAZE-BRUTE-REFINEMENT-004 TESTS PASSED (${passedCount}/${passedCount})`)
console.log('==================================================================')
