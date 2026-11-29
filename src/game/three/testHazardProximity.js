import { MazeSceneEngine } from './MazeSceneEngine.js'
import { CELL_TYPES } from '../generation/mazeConfig.js'
import { HAZARD_TYPES } from '../generation/hazardTypes.js'
import { HAZARD_STATES } from './HazardAgent.js'
import { PLAYER_RADIUS, gridToWorld } from '../world/worldCoords.js'
import {
  HAZARD_PROXIMITY_CONFIG,
  evaluateDangerShapeDistance,
  localToWorldXZ,
} from './hazardProximity.js'

const MIN_LEAD = HAZARD_PROXIMITY_CONFIG.minCapsuleLead // 0.65m
const MAX_LEAD = HAZARD_PROXIMITY_CONFIG.maxCapsuleLead // 0.85m
const DT_60HZ = 1 / 60

function createMockHost(width = 960, height = 540) {
  return {
    clientWidth: width,
    clientHeight: height,
    children: [],
    appendChild(child) {
      this.children.push(child)
      child.parentNode = this
    },
    removeChild(child) {
      const idx = this.children.indexOf(child)
      if (idx >= 0) this.children.splice(idx, 1)
      child.parentNode = null
    },
    addEventListener() {},
    removeEventListener() {},
  }
}

function createHeadlessEngine(config = {}) {
  const host = createMockHost()
  return new MazeSceneEngine(host, {
    isSoftwareGl: true,
    skipSpawnSequence: true,
    enemies: { autoSpawn: false },
    createRenderer: () => ({
      domElement: { style: {}, parentNode: null },
      shadowMap: { enabled: false, type: null, needsUpdate: false },
      info: { render: { calls: 0, triangles: 0 }, memory: { geometries: 0, textures: 0 } },
      outputColorSpace: null,
      toneMapping: null,
      toneMappingExposure: 1.0,
      setPixelRatio() {},
      setSize() {},
      render() {},
      dispose() {},
    }),
    ...config,
  })
}

let assertionsPassed = 0
let assertionsFailed = 0
const failureMessages = []

function assert(condition, message) {
  if (condition) {
    assertionsPassed += 1
    return true
  }
  assertionsFailed += 1
  failureMessages.push(message)
  console.error(`  [FAIL] ${message}`)
  return false
}

const W = CELL_TYPES.WALL
const P = CELL_TYPES.PATH

/**
 * 9x9 open room maze (interior 7x7 walkable, hazard placed at center (4,4)).
 * Optionally places a solid wall strip along row 3 (north of (4,4)) so wall-mounted
 * hazards anchor flush to the north wall while row 2 remains walkable for behind-wall LOS tests.
 */
function buildRoomMaze({ northWall = false, id = 'prox-room' } = {}) {
  const grid = Array.from({ length: 9 }, (_, r) =>
    Array.from({ length: 9 }, (_, c) => {
      if (r === 0 || r === 8 || c === 0 || c === 8) return W
      if (northWall && r === 3 && c >= 2 && c <= 6) return W
      return P
    })
  )
  return {
    id,
    seed: 404001,
    difficulty: 'normal',
    rows: 9,
    cols: 9,
    grid,
    start: { row: 7, col: 1 },
    exit: { row: 7, col: 7 },
    keycards: [],
    collectibles: { items: [] },
  }
}

/**
 * Straight EW corridor (row 1, cols 1..7) with a solid wall separating a parallel
 * corridor on row 3 (cols 1..7) for behind-wall occlusion tests.
 * Hazard sits at (1, 4).
 */
function buildCorridorMaze({ id = 'prox-corridor' } = {}) {
  const grid = [
    [W, W, W, W, W, W, W, W, W],
    [W, P, P, P, P, P, P, P, W],
    [W, W, W, W, W, W, W, W, W],
    [W, P, P, P, P, P, P, P, W],
    [W, W, W, W, W, W, W, W, W],
  ]
  return {
    id,
    seed: 404002,
    difficulty: 'normal',
    rows: 5,
    cols: 9,
    grid,
    start: { row: 1, col: 1 },
    exit: { row: 1, col: 7 },
    keycards: [],
    collectibles: { items: [] },
  }
}

/**
 * T-junction maze: EW corridor on row 1 (cols 1..7) plus south branch on col 4 (rows 2..4),
 * and a blocked north corridor on row 1 vs solid north wall on row 0.
 * Used to test T-wall approaches (steam pipe burst, rotten furniture) and safe-lane checks.
 */
function buildTJunctionMaze({ id = 'prox-t-junction' } = {}) {
  const grid = [
    [W, W, W, W, W, W, W, W, W],
    [W, P, P, P, P, P, P, P, W],
    [W, W, W, W, P, W, W, W, W],
    [W, W, W, W, P, W, W, W, W],
    [W, W, W, W, P, W, W, W, W],
    [W, W, W, W, W, W, W, W, W],
  ]
  return {
    id,
    seed: 404003,
    difficulty: 'normal',
    rows: 6,
    cols: 9,
    grid,
    start: { row: 1, col: 1 },
    exit: { row: 1, col: 7 },
    keycards: [],
    collectibles: { items: [] },
  }
}

function setupHazardEngine(maze, type, row, col, spec = {}) {
  const engine = createHeadlessEngine({
    initialHealth: 100,
    maxHealth: 100,
    enemies: { autoSpawn: false },
  })
  engine.setMaze(maze)
  engine.cancelSpawnSequence()
  engine.hazardManager.clear()
  // Disable unrelated environmental prop colliders so proximity geometry is isolated
  if (engine._propCollisionIndex?.colliders) {
    for (let i = 0; i < engine._propCollisionIndex.colliders.length; i += 1) {
      if (engine._propCollisionIndex.colliders[i]) {
        engine._propCollisionIndex.colliders[i].enabled = false
      }
    }
  }
  const haz = engine.hazardManager.addHazard({
    id: `prox-${type}`,
    type,
    row,
    col,
    ...spec,
  })
  engine.syncHazardColliders({ allowPushOut: false })
  return { engine, haz }
}

/**
 * Finds the farthest ray parameter t along `(target + dir * t)` where the player's
 * capsule is strictly outside the danger shape by `clearance`, then sweeps inward
 * toward `target` at `stepSize` per frame using actual engine stepping.
 */
function runApproachSweep(engine, haz, {
  targetX,
  targetZ,
  fromDirX,
  fromDirZ,
  stepSize = 0.04,
  dt = DT_60HZ,
  startClearance = 2.6,
  maxSteps = 220,
}) {
  const len = Math.hypot(fromDirX, fromDirZ)
  const ux = fromDirX / len
  const uz = fromDirZ / len
  const shape = haz.getProximityDangerShape()

  // Find starting t where capsuleDistance >= startClearance
  let startT = 0
  for (let probe = 0; probe <= 12.0; probe += 0.1) {
    const px = targetX + ux * probe
    const pz = targetZ + uz * probe
    const capDist = evaluateDangerShapeDistance(px, pz, shape).signedDist - PLAYER_RADIUS
    if (capDist >= startClearance) {
      startT = probe
      break
    }
  }

  haz.resetState()
  // Place player at start position and establish initial position before moving
  const initX = targetX + ux * startT
  const initZ = targetZ + uz * startT
  engine.setPlayerWorldPosition(initX, 0, initZ, { immediate: true })
  engine.stepFrame(dt, { render: false })
  if (haz.getState() !== HAZARD_STATES.DORMANT) {
    const capDist = evaluateDangerShapeDistance(initX, initZ, shape).signedDist - PLAYER_RADIUS
    return {
      triggered: true,
      prematureAtStart: true,
      capsuleLead: capDist,
      centerDist: capDist + PLAYER_RADIUS,
      pos: { x: initX, z: initZ },
      prevCapsuleLead: capDist,
    }
  }

  let prevCapDist = evaluateDangerShapeDistance(initX, initZ, shape).signedDist - PLAYER_RADIUS

  for (let step = 1; step <= maxSteps; step += 1) {
    const t = startT - step * stepSize
    const px = targetX + ux * t
    const pz = targetZ + uz * t
    engine.setPlayerWorldPosition(px, 0, pz, { immediate: true })
    engine.stepFrame(dt, { render: false })

    const distInfo = evaluateDangerShapeDistance(px, pz, shape)
    const capDist = distInfo.signedDist - PLAYER_RADIUS

    if (haz.getState() === HAZARD_STATES.WARNING || haz.getState() === HAZARD_STATES.ACTIVE) {
      return {
        triggered: true,
        prematureAtStart: false,
        capsuleLead: capDist,
        centerDist: distInfo.signedDist,
        pos: { x: px, z: pz },
        prevCapsuleLead: prevCapDist,
        classification: haz._lastProximityEvaluation?.classification || null,
      }
    }

    prevCapDist = capDist
    if (capDist < -0.5) break
  }

  return {
    triggered: false,
    prematureAtStart: false,
    capsuleLead: null,
    centerDist: null,
    pos: null,
    prevCapsuleLead: prevCapDist,
  }
}

/**
 * Verifies real engine WASD movement (`stepMovement` + `stepFrame`) at walk or sprint speed.
 */
function runEngineMovementApproach(engine, haz, {
  targetX,
  targetZ,
  fromDirX,
  fromDirZ,
  sprint = false,
  startClearance = 2.6,
}) {
  const len = Math.hypot(fromDirX, fromDirZ)
  const ux = fromDirX / len
  const uz = fromDirZ / len
  const shape = haz.getProximityDangerShape()

  let startT = 0
  for (let probe = 0; probe <= 12.0; probe += 0.1) {
    const px = targetX + ux * probe
    const pz = targetZ + uz * probe
    const capDist = evaluateDangerShapeDistance(px, pz, shape).signedDist - PLAYER_RADIUS
    if (capDist >= startClearance) {
      startT = probe
      break
    }
  }

  haz.resetState()
  const initX = targetX + ux * startT
  const initZ = targetZ + uz * startT
  // Yaw convention in MazeSceneEngine: forward vector is (-sin(yaw), -cos(yaw))
  const moveDirX = -ux
  const moveDirZ = -uz
  const yaw = Math.atan2(-moveDirX, -moveDirZ)

  engine.setPlayerWorldPosition(initX, 0, initZ, { immediate: true, yaw })
  engine.stepFrame(DT_60HZ, { render: false })

  for (let step = 0; step < 180; step += 1) {
    engine.stepMovement({ forwardAxis: 1, strafeAxis: 0, sprint }, DT_60HZ, {
      updateAnimation: false,
    })
    engine.stepFrame(DT_60HZ, { render: false })

    const pos = engine.getPlayerWorldPosition()
    const distInfo = evaluateDangerShapeDistance(pos.x, pos.z, shape)
    const capDist = distInfo.signedDist - PLAYER_RADIUS

    if (haz.getState() === HAZARD_STATES.WARNING || haz.getState() === HAZARD_STATES.ACTIVE) {
      return {
        triggered: true,
        capsuleLead: capDist,
        centerDist: distInfo.signedDist,
        pos: { x: pos.x, z: pos.z },
      }
    }
    if (capDist < -0.5) break
  }

  return { triggered: false, capsuleLead: null, centerDist: null, pos: null }
}

/**
 * Sweeps parallel to an exterior boundary edge (maintaining constant clearance ~0.35m)
 * and asserts the hazard stays strictly DORMANT.
 */
function testParallelMovement(engine, haz, {
  startX,
  startZ,
  dirX,
  dirZ,
  steps = 45,
  stepSize = 0.08,
  label = 'parallel',
}) {
  const len = Math.hypot(dirX, dirZ)
  const ux = dirX / len
  const uz = dirZ / len
  const shape = haz.getProximityDangerShape()

  haz.resetState()
  engine.setPlayerWorldPosition(startX, 0, startZ, { immediate: true })
  engine.stepFrame(DT_60HZ, { render: false })
  let minCapDist = evaluateDangerShapeDistance(startX, startZ, shape).signedDist - PLAYER_RADIUS

  for (let i = 1; i <= steps; i += 1) {
    const px = startX + ux * (i * stepSize)
    const pz = startZ + uz * (i * stepSize)
    const capDist = evaluateDangerShapeDistance(px, pz, shape).signedDist - PLAYER_RADIUS
    if (capDist < minCapDist) minCapDist = capDist
    engine.setPlayerWorldPosition(px, 0, pz, { immediate: true })
    engine.stepFrame(DT_60HZ, { render: false })
    if (haz.getState() !== HAZARD_STATES.DORMANT) {
      return { passed: false, state: haz.getState(), minCapDist, step: i, label }
    }
  }
  return { passed: true, state: haz.getState(), minCapDist, label }
}

/**
 * Starts inside the (0, 0.81m] capsule distance band (outside danger, at ~0.35m clearance)
 * and moves outward away from the danger boundary; asserts hazard stays DORMANT.
 */
function testMovingAway(engine, haz, { targetX, targetZ, outDirX, outDirZ }) {
  const len = Math.hypot(outDirX, outDirZ)
  const ux = outDirX / len
  const uz = outDirZ / len
  const shape = haz.getProximityDangerShape()

  // Find point where capsuleDistance is ~0.35m (well inside 0.81m trigger lead, outside danger)
  let startT = 0
  for (let probe = 0; probe <= 10.0; probe += 0.02) {
    const px = targetX + ux * probe
    const pz = targetZ + uz * probe
    const capDist = evaluateDangerShapeDistance(px, pz, shape).signedDist - PLAYER_RADIUS
    if (capDist >= 0.35) {
      startT = probe
      break
    }
  }

  haz.resetState()
  const sx = targetX + ux * startT
  const sz = targetZ + uz * startT
  // First frame establishes stationary position outside danger -> must stay DORMANT
  engine.setPlayerWorldPosition(sx, 0, sz, { immediate: true })
  engine.stepFrame(DT_60HZ, { render: false })
  if (haz.getState() !== HAZARD_STATES.DORMANT) {
    return { passed: false, reason: `triggered while stationary at start (${haz.getState()})` }
  }

  // Move continuously away from danger boundary
  for (let i = 1; i <= 25; i += 1) {
    const px = sx + ux * (i * 0.09)
    const pz = sz + uz * (i * 0.09)
    engine.setPlayerWorldPosition(px, 0, pz, { immediate: true })
    engine.stepFrame(DT_60HZ, { render: false })
    if (haz.getState() !== HAZARD_STATES.DORMANT) {
      return { passed: false, reason: `triggered while moving away on step ${i}` }
    }
  }
  return { passed: true }
}

/**
 * Tests boundary jitter:
 *  (a) oscillating just outside the activation lead (0.86m <-> 0.96m) never triggers;
 *  (b) triggering WARNING then immediately backing away & jittering across the trigger
 *      boundary does NOT reset the warning timer and reaches ACTIVE cleanly.
 */
function testBoundaryJitter(engine, haz, { targetX, targetZ, fromDirX, fromDirZ }) {
  const len = Math.hypot(fromDirX, fromDirZ)
  const ux = fromDirX / len
  const uz = fromDirZ / len
  const shape = haz.getProximityDangerShape()

  const findTForCapDist = (goal) => {
    for (let probe = 0; probe <= 10.0; probe += 0.01) {
      const px = targetX + ux * probe
      const pz = targetZ + uz * probe
      const capDist = evaluateDangerShapeDistance(px, pz, shape).signedDist - PLAYER_RADIUS
      if (capDist >= goal) return probe
    }
    return 4.0
  }

  // Part (a): Jitter outside activation threshold (0.86m <-> 0.98m)
  const tOutNear = findTForCapDist(0.86)
  const tOutFar = findTForCapDist(0.98)
  haz.resetState()
  for (let i = 0; i < 16; i += 1) {
    const t = i % 2 === 0 ? tOutFar : tOutNear
    engine.setPlayerWorldPosition(targetX + ux * t, 0, targetZ + uz * t, { immediate: true })
    engine.stepFrame(DT_60HZ, { render: false })
    if (haz.getState() !== HAZARD_STATES.DORMANT) {
      return { passed: false, reason: `false trigger during exterior jitter on cycle ${i}` }
    }
  }

  // Part (b): Trigger WARNING, then back away and oscillate across threshold
  const sweep = runApproachSweep(engine, haz, {
    targetX,
    targetZ,
    fromDirX: ux,
    fromDirZ: uz,
    stepSize: 0.05,
  })
  if (!sweep.triggered || haz.getState() !== HAZARD_STATES.WARNING) {
    return { passed: false, reason: 'failed to enter WARNING before post-trigger jitter test' }
  }

  const warningDur = haz.config.warningDuration
  let prevTimer = haz.timer
  let monotonic = true
  let reachedActive = false
  const totalSteps = Math.ceil((warningDur + 0.15) / DT_60HZ)
  for (let i = 0; i < totalSteps; i += 1) {
    // Oscillate back out beyond trigger range while WARNING runs
    const t = i % 2 === 0 ? tOutFar + 1.2 : tOutNear + 0.5
    engine.setPlayerWorldPosition(targetX + ux * t, 0, targetZ + uz * t, { immediate: true })
    engine.stepFrame(DT_60HZ, { render: false })
    if (haz.getState() === HAZARD_STATES.WARNING) {
      if (haz.timer + 1e-6 < prevTimer) {
        monotonic = false
        break
      }
      prevTimer = haz.timer
    } else if (haz.getState() === HAZARD_STATES.ACTIVE) {
      reachedActive = true
      break
    }
  }

  if (!monotonic) {
    return { passed: false, reason: 'warning timer reset during post-activation boundary jitter' }
  }
  if (!reachedActive) {
    return { passed: false, reason: 'warning did not complete to ACTIVE after player backed away' }
  }
  return { passed: true }
}

/**
 * Tests starting already inside the danger footprint -> triggers on frame 1.
 */
function testAlreadyInsideDanger(engine, haz, insideX, insideZ) {
  haz.resetState()
  const shape = haz.getProximityDangerShape()
  const capDist = evaluateDangerShapeDistance(insideX, insideZ, shape).signedDist - PLAYER_RADIUS
  engine.setPlayerWorldPosition(insideX, 0, insideZ, { immediate: true })
  engine.stepFrame(DT_60HZ, { render: false })
  return {
    passed: capDist <= 0 && haz.getState() !== HAZARD_STATES.DORMANT,
    capDist,
    state: haz.getState(),
  }
}

console.log('============================================================================')
console.log('MAZE-HAZARD-PROXIMITY-004 — Capsule-Aware 10-Hazard Proximity Verification')
console.log(`PLAYER_RADIUS = ${PLAYER_RADIUS.toFixed(2)}m | Target capsule-edge lead = ${MIN_LEAD.toFixed(2)}m–${MAX_LEAD.toFixed(2)}m`)
console.log('============================================================================')

const acceptanceRows = []

function recordHazardAudit({
  hazardName,
  dangerGeometry,
  leads,
  cardinalsTested,
  diagonalsTested,
  walkLead,
  sprintLead,
  parallelOk,
  awayOk,
  losOk,
  jitterOk,
  insideOk,
  extraOk = true,
}) {
  const validLeads = leads.filter((v) => Number.isFinite(v))
  const minLead = validLeads.length ? Math.min(...validLeads) : NaN
  const maxLead = validLeads.length ? Math.max(...validLeads) : NaN
  const leadsInBand =
    validLeads.length > 0 &&
    minLead >= MIN_LEAD - 1e-4 &&
    maxLead <= MAX_LEAD + 1e-4 &&
    Number.isFinite(walkLead) &&
    walkLead >= MIN_LEAD - 1e-4 &&
    walkLead <= MAX_LEAD + 1e-4 &&
    Number.isFinite(sprintLead) &&
    sprintLead >= MIN_LEAD - 1e-4 &&
    sprintLead <= MAX_LEAD + 1e-4

  const allPassed =
    leadsInBand && parallelOk && awayOk && losOk && jitterOk && insideOk && extraOk

  assert(
    leadsInBand,
    `${hazardName}: all measured capsule leads must fall in [${MIN_LEAD}, ${MAX_LEAD}]m ` +
      `(got min=${minLead.toFixed(3)}m, max=${maxLead.toFixed(3)}m, walk=${walkLead?.toFixed?.(3)}m, sprint=${sprintLead?.toFixed?.(3)}m)`
  )
  assert(parallelOk, `${hazardName}: parallel movement outside danger stays DORMANT`)
  assert(awayOk, `${hazardName}: moving away from danger stays DORMANT`)
  assert(losOk, `${hazardName}: blocking wall / safe-lane occlusion stays DORMANT`)
  assert(jitterOk, `${hazardName}: boundary jitter does not false-trigger or reset warning timer`)
  assert(insideOk, `${hazardName}: starting inside danger footprint triggers immediately`)

  acceptanceRows.push({
    hazard: hazardName,
    dangerGeometry,
    cardinals: cardinalsTested,
    diagonals: diagonalsTested,
    minLead: `${minLead.toFixed(3)}m`,
    maxLead: `${maxLead.toFixed(3)}m`,
    walkLead: `${walkLead.toFixed(3)}m`,
    sprintLead: `${sprintLead.toFixed(3)}m`,
    status: allPassed ? 'PASS' : 'FAIL',
  })

  console.log(
    `  [${allPassed ? 'PASS' : 'FAIL'}] ${hazardName} | leads: ${minLead.toFixed(3)}m–${maxLead.toFixed(3)}m | ` +
      `walk: ${walkLead.toFixed(3)}m | sprint: ${sprintLead.toFixed(3)}m | ` +
      `parallel=${parallelOk} away=${awayOk} los=${losOk} jitter=${jitterOk} inside=${insideOk}`
  )
}

// ============================================================================
// 1. CEILING COLLAPSE (Open 4-way + Clamped EW Corridor + Behind-Wall LOS)
// ============================================================================
console.log('\n--- 1. Ceiling Collapse ---')
{
  const roomMaze = buildRoomMaze({ northWall: false, id: 'ceil-room' })
  const { engine, haz } = setupHazardEngine(roomMaze, HAZARD_TYPES.CEILING_COLLAPSE, 4, 4, {
    corridorAxis: 'ns',
  })
  const center = haz.dangerWorldPos
  const leads = []
  const dirs = [
    ['N', 0, -1],
    ['S', 0, 1],
    ['E', 1, 0],
    ['W', -1, 0],
    ['NE', 1, -1],
    ['NW', -1, -1],
    ['SE', 1, 1],
    ['SW', -1, 1],
  ]
  for (const [label, dx, dz] of dirs) {
    const res = runApproachSweep(engine, haz, {
      targetX: center.x,
      targetZ: center.z,
      fromDirX: dx,
      fromDirZ: dz,
    })
    assert(res.triggered && !res.prematureAtStart, `ceiling_collapse (${label}): triggers cleanly`)
    leads.push(res.capsuleLead)
  }

  // Real engine WASD walk & sprint from south
  const walkRes = runEngineMovementApproach(engine, haz, {
    targetX: center.x,
    targetZ: center.z,
    fromDirX: 0,
    fromDirZ: 1,
    sprint: false,
  })
  const sprintRes = runEngineMovementApproach(engine, haz, {
    targetX: center.x,
    targetZ: center.z,
    fromDirX: 0,
    fromDirZ: 1,
    sprint: true,
  })

  // Parallel along exterior transverse flank (0.35m capsule clearance outside dangerHalfW = 2.0)
  const parStart = localToWorldXZ(
    (haz.dangerHalfW || 2.0) + PLAYER_RADIUS + 0.35,
    -2.2,
    center.x,
    center.z,
    haz.collapseYaw
  )
  const parEnd = localToWorldXZ(
    (haz.dangerHalfW || 2.0) + PLAYER_RADIUS + 0.35,
    2.2,
    center.x,
    center.z,
    haz.collapseYaw
  )
  const parRes = testParallelMovement(engine, haz, {
    startX: parStart.x,
    startZ: parStart.z,
    dirX: parEnd.x - parStart.x,
    dirZ: parEnd.z - parStart.z,
  })
  const awayRes = testMovingAway(engine, haz, {
    targetX: center.x,
    targetZ: center.z,
    outDirX: 0,
    outDirZ: 1,
  })
  const jitterRes = testBoundaryJitter(engine, haz, {
    targetX: center.x,
    targetZ: center.z,
    fromDirX: 0,
    fromDirZ: 1,
  })
  const insideRes = testAlreadyInsideDanger(engine, haz, center.x, center.z)
  engine.dispose()

  // Corridor clamping + behind-wall LOS test
  const corrMaze = buildCorridorMaze({ id: 'ceil-corr' })
  const corrSetup = setupHazardEngine(corrMaze, HAZARD_TYPES.CEILING_COLLAPSE, 1, 4, {
    corridorAxis: 'ew',
  })
  const corrCenter = corrSetup.haz.dangerWorldPos
  const corrE = runApproachSweep(corrSetup.engine, corrSetup.haz, {
    targetX: corrCenter.x,
    targetZ: corrCenter.z,
    fromDirX: 1,
    fromDirZ: 0,
  })
  const corrW = runApproachSweep(corrSetup.engine, corrSetup.haz, {
    targetX: corrCenter.x,
    targetZ: corrCenter.z,
    fromDirX: -1,
    fromDirZ: 0,
  })
  assert(corrE.triggered && corrW.triggered, 'ceiling_collapse corridor E/W approaches trigger')
  leads.push(corrE.capsuleLead, corrW.capsuleLead)

  // Behind solid wall row 2 -> player walks in row 3 toward north wall at row 2
  corrSetup.haz.resetState()
  const behindCell = gridToWorld(3, 4, corrMaze)
  corrSetup.engine.setPlayerWorldPosition(behindCell.x, 0, behindCell.z + 0.5, { immediate: true })
  corrSetup.engine.stepFrame(DT_60HZ, { render: false })
  corrSetup.engine.setPlayerWorldPosition(behindCell.x, 0, behindCell.z - 0.5, { immediate: true })
  corrSetup.engine.stepFrame(DT_60HZ, { render: false })
  const losOk = corrSetup.haz.getState() === HAZARD_STATES.DORMANT
  corrSetup.engine.dispose()

  recordHazardAudit({
    hazardName: 'ceiling_collapse',
    dangerGeometry: 'Oriented corridor OBB (2.0m x clamped/open Z)',
    cardinalsTested: 'N, S, E, W + Corr E/W',
    diagonalsTested: 'NE, NW, SE, SW',
    leads,
    walkLead: walkRes.capsuleLead,
    sprintLead: sprintRes.capsuleLead,
    parallelOk: parRes.passed,
    awayOk: awayRes.passed,
    losOk,
    jitterOk: jitterRes.passed,
    insideOk: insideRes.passed,
  })
}

// ============================================================================
// 2. ROTTEN FURNITURE COLLAPSE (Wall-Side + Opposite Safe Lane + Corridor)
// ============================================================================
console.log('\n--- 2. Rotten Furniture Collapse ---')
{
  const roomMaze = buildRoomMaze({ northWall: true, id: 'furn-room' })
  const { engine, haz } = setupHazardEngine(
    roomMaze,
    HAZARD_TYPES.ROTTEN_FURNITURE_COLLAPSE,
    4,
    4,
    { wallSide: 'north' }
  )
  const base = haz.cellWorldPos
  const leads = []
  // North wall at row 3 blocks N; S, E, W, SE, SW are open
  for (const [label, dx, dz] of [
    ['S', 0, 1],
    ['E', 1, 0],
    ['W', -1, 0],
    ['SE', 1, 1],
    ['SW', -1, 1],
  ]) {
    const res = runApproachSweep(engine, haz, {
      targetX: base.x,
      targetZ: base.z,
      fromDirX: dx,
      fromDirZ: dz,
    })
    assert(res.triggered && !res.prematureAtStart, `rotten_furniture (${label}): triggers cleanly`)
    leads.push(res.capsuleLead)
  }

  const walkRes = runEngineMovementApproach(engine, haz, {
    targetX: base.x,
    targetZ: base.z,
    fromDirX: 1,
    fromDirZ: 0,
    sprint: false,
  })
  const sprintRes = runEngineMovementApproach(engine, haz, {
    targetX: base.x,
    targetZ: base.z,
    fromDirX: -1,
    fromDirZ: 0,
    sprint: true,
  })

  // Opposite safe lane outside south danger edge (localZ = +2.0 + 0.75 + 0.35 = +3.10) walking parallel EW
  const safeLaneStart = localToWorldXZ(-2.5, (haz.dangerHalfD || 2.0) + PLAYER_RADIUS + 0.35, base.x, base.z, haz.wallYaw)
  const safeLaneEnd = localToWorldXZ(2.5, (haz.dangerHalfD || 2.0) + PLAYER_RADIUS + 0.35, base.x, base.z, haz.wallYaw)
  const parRes = testParallelMovement(engine, haz, {
    startX: safeLaneStart.x,
    startZ: safeLaneStart.z,
    dirX: safeLaneEnd.x - safeLaneStart.x,
    dirZ: safeLaneEnd.z - safeLaneStart.z,
  })

  const awayRes = testMovingAway(engine, haz, {
    targetX: base.x,
    targetZ: base.z,
    outDirX: 1,
    outDirZ: 0,
  })
  const jitterRes = testBoundaryJitter(engine, haz, {
    targetX: base.x,
    targetZ: base.z,
    fromDirX: 1,
    fromDirZ: 0,
  })
  const insideRes = testAlreadyInsideDanger(engine, haz, base.x, base.z)

  // Behind north wall at row 2 col 4 walking south toward wall at row 3
  haz.resetState()
  const behindNorth = gridToWorld(2, 4, roomMaze)
  engine.setPlayerWorldPosition(behindNorth.x, 0, behindNorth.z - 0.4, { immediate: true })
  engine.stepFrame(DT_60HZ, { render: false })
  engine.setPlayerWorldPosition(behindNorth.x, 0, behindNorth.z + 0.4, { immediate: true })
  engine.stepFrame(DT_60HZ, { render: false })
  const losOk = haz.getState() === HAZARD_STATES.DORMANT
  engine.dispose()

  // Corridor clamping verification (straight EW corridor)
  const corrMaze = buildCorridorMaze({ id: 'furn-corr' })
  const corrSetup = setupHazardEngine(corrMaze, HAZARD_TYPES.ROTTEN_FURNITURE_COLLAPSE, 1, 4, {
    wallSide: 'north',
  })
  const corrBase = corrSetup.haz.cellWorldPos
  const corrE = runApproachSweep(corrSetup.engine, corrSetup.haz, {
    targetX: corrBase.x,
    targetZ: corrBase.z,
    fromDirX: 1,
    fromDirZ: 0,
  })
  const corrW = runApproachSweep(corrSetup.engine, corrSetup.haz, {
    targetX: corrBase.x,
    targetZ: corrBase.z,
    fromDirX: -1,
    fromDirZ: 0,
  })
  assert(corrE.triggered && corrW.triggered, 'rotten_furniture corridor E/W trigger')
  leads.push(corrE.capsuleLead, corrW.capsuleLead)
  corrSetup.engine.dispose()

  recordHazardAudit({
    hazardName: 'rotten_furniture_collapse',
    dangerGeometry: 'Wall-anchored OBB (clamped/open X x 2.0m Z)',
    cardinalsTested: 'S, E, W (N wall-blocked) + Corr E/W',
    diagonalsTested: 'SE, SW',
    leads,
    walkLead: walkRes.capsuleLead,
    sprintLead: sprintRes.capsuleLead,
    parallelOk: parRes.passed,
    awayOk: awayRes.passed,
    losOk,
    jitterOk: jitterRes.passed,
    insideOk: insideRes.passed,
  })
}

// ============================================================================
// 3. FALLING PIPES / FIXTURES (Oriented OBB + Wall-Hugging Approaches)
// ============================================================================
console.log('\n--- 3. Falling Pipes / Fixtures ---')
{
  const roomMaze = buildRoomMaze({ northWall: false, id: 'pipes-room' })
  const { engine, haz } = setupHazardEngine(
    roomMaze,
    HAZARD_TYPES.FALLING_PIPES_FIXTURES,
    4,
    4,
    {}
  )
  const center = haz.dangerWorldPos
  const leads = []
  for (const [label, dx, dz] of [
    ['N', 0, -1],
    ['S', 0, 1],
    ['E', 1, 0],
    ['W', -1, 0],
    ['NE', 1, -1],
    ['NW', -1, -1],
    ['SE', 1, 1],
    ['SW', -1, 1],
  ]) {
    const res = runApproachSweep(engine, haz, {
      targetX: center.x,
      targetZ: center.z,
      fromDirX: dx,
      fromDirZ: dz,
    })
    assert(res.triggered && !res.prematureAtStart, `falling_pipes (${label}): triggers cleanly`)
    leads.push(res.capsuleLead)
  }

  const walkRes = runEngineMovementApproach(engine, haz, {
    targetX: center.x,
    targetZ: center.z,
    fromDirX: 0,
    fromDirZ: 1,
    sprint: false,
  })
  const sprintRes = runEngineMovementApproach(engine, haz, {
    targetX: center.x,
    targetZ: center.z,
    fromDirX: 0,
    fromDirZ: 1,
    sprint: true,
  })

  // Parallel outside +localZ edge (0.35m clearance)
  const parStart = localToWorldXZ(-2.5, (haz.dangerHalfD || 0.68) + PLAYER_RADIUS + 0.35, center.x, center.z, haz.pipeYaw)
  const parEnd = localToWorldXZ(2.5, (haz.dangerHalfD || 0.68) + PLAYER_RADIUS + 0.35, center.x, center.z, haz.pipeYaw)
  const parRes = testParallelMovement(engine, haz, {
    startX: parStart.x,
    startZ: parStart.z,
    dirX: parEnd.x - parStart.x,
    dirZ: parEnd.z - parStart.z,
  })
  const awayRes = testMovingAway(engine, haz, {
    targetX: center.x,
    targetZ: center.z,
    outDirX: 0,
    outDirZ: 1,
  })
  const jitterRes = testBoundaryJitter(engine, haz, {
    targetX: center.x,
    targetZ: center.z,
    fromDirX: 0,
    fromDirZ: 1,
  })
  const insideRes = testAlreadyInsideDanger(engine, haz, center.x, center.z)
  engine.dispose()

  // Wall-hugging corridor approaches (near outer wall corners: zOffset = +/-1.18m inside 4m corridor)
  const corrMaze = buildCorridorMaze({ id: 'pipes-corr' })
  const corrSetup = setupHazardEngine(corrMaze, HAZARD_TYPES.FALLING_PIPES_FIXTURES, 1, 4, {
    wallSide: 'north',
  })
  const corrCenter = corrSetup.haz.dangerWorldPos
  for (const laneOffset of [-1.18, 0, 1.18]) {
    const hugE = runApproachSweep(corrSetup.engine, corrSetup.haz, {
      targetX: corrCenter.x,
      targetZ: corrCenter.z + laneOffset,
      fromDirX: 1,
      fromDirZ: 0,
    })
    const hugW = runApproachSweep(corrSetup.engine, corrSetup.haz, {
      targetX: corrCenter.x,
      targetZ: corrCenter.z + laneOffset,
      fromDirX: -1,
      fromDirZ: 0,
    })
    assert(
      hugE.triggered && hugW.triggered,
      `falling_pipes wall-hugging lane=${laneOffset}: E/W trigger cleanly`
    )
    leads.push(hugE.capsuleLead, hugW.capsuleLead)
  }

  // Behind solid wall occlusion
  corrSetup.haz.resetState()
  const behindCell = gridToWorld(3, 4, corrMaze)
  corrSetup.engine.setPlayerWorldPosition(behindCell.x, 0, behindCell.z + 0.4, { immediate: true })
  corrSetup.engine.stepFrame(DT_60HZ, { render: false })
  corrSetup.engine.setPlayerWorldPosition(behindCell.x, 0, behindCell.z - 0.4, { immediate: true })
  corrSetup.engine.stepFrame(DT_60HZ, { render: false })
  const losOk = corrSetup.haz.getState() === HAZARD_STATES.DORMANT
  corrSetup.engine.dispose()

  recordHazardAudit({
    hazardName: 'falling_pipes_fixtures',
    dangerGeometry: 'Oriented OBB (1.92m x 0.68m half-extents)',
    cardinalsTested: 'N, S, E, W + Wall-Hugging E/W',
    diagonalsTested: 'NE, NW, SE, SW',
    leads,
    walkLead: walkRes.capsuleLead,
    sprintLead: sprintRes.capsuleLead,
    parallelOk: parRes.passed,
    awayOk: awayRes.passed,
    losOk,
    jitterOk: jitterRes.passed,
    insideOk: insideRes.passed,
  })
}

// ============================================================================
// 4. STEAM PIPE BURST (Full-Width Plume + Outer Lanes + T-Wall Approach)
// ============================================================================
console.log('\n--- 4. Steam Pipe Burst ---')
{
  const tMaze = buildTJunctionMaze({ id: 'steam-t' })
  const { engine, haz } = setupHazardEngine(tMaze, HAZARD_TYPES.STEAM_PIPE_BURST, 1, 4, {
    wallSide: 'north',
  })
  const base = haz.cellWorldPos
  const leads = []
  // Corridor outer lanes (-1.18, 0, +1.18) from E & W + T-wall approach from South (+Z)
  for (const laneOffset of [-1.18, 0, 1.18]) {
    const eRes = runApproachSweep(engine, haz, {
      targetX: base.x,
      targetZ: base.z + laneOffset,
      fromDirX: 1,
      fromDirZ: 0,
    })
    const wRes = runApproachSweep(engine, haz, {
      targetX: base.x,
      targetZ: base.z + laneOffset,
      fromDirX: -1,
      fromDirZ: 0,
    })
    assert(eRes.triggered && wRes.triggered, `steam_pipe_burst lane=${laneOffset}: E/W trigger`)
    leads.push(eRes.capsuleLead, wRes.capsuleLead)
  }
  const tSouthRes = runApproachSweep(engine, haz, {
    targetX: base.x,
    targetZ: base.z,
    fromDirX: 0,
    fromDirZ: 1,
  })
  assert(tSouthRes.triggered, 'steam_pipe_burst T-wall south approach triggers cleanly')
  leads.push(tSouthRes.capsuleLead)
  engine.dispose()

  // Open-room diagonals, walk/sprint, parallel, away, jitter, inside, behind-wall LOS
  const roomMaze = buildRoomMaze({ northWall: true, id: 'steam-room' })
  const rm = setupHazardEngine(roomMaze, HAZARD_TYPES.STEAM_PIPE_BURST, 4, 4, {
    wallSide: 'north',
  })
  const rBase = rm.haz.cellWorldPos
  for (const [label, dx, dz] of [
    ['SE', 1, 1],
    ['SW', -1, 1],
  ]) {
    const dRes = runApproachSweep(rm.engine, rm.haz, {
      targetX: rBase.x,
      targetZ: rBase.z,
      fromDirX: dx,
      fromDirZ: dz,
    })
    assert(dRes.triggered, `steam_pipe_burst (${label}): triggers cleanly`)
    leads.push(dRes.capsuleLead)
  }

  const walkRes = runEngineMovementApproach(rm.engine, rm.haz, {
    targetX: rBase.x,
    targetZ: rBase.z,
    fromDirX: 1,
    fromDirZ: 0,
    sprint: false,
  })
  const sprintRes = runEngineMovementApproach(rm.engine, rm.haz, {
    targetX: rBase.x,
    targetZ: rBase.z,
    fromDirX: 0,
    fromDirZ: 1,
    sprint: true,
  })

  // Parallel outside south edge (+2.0 + 0.75 + 0.35)
  const parStart = localToWorldXZ(-2.5, 2.0 + PLAYER_RADIUS + 0.35, rBase.x, rBase.z, rm.haz.steamYaw)
  const parEnd = localToWorldXZ(2.5, 2.0 + PLAYER_RADIUS + 0.35, rBase.x, rBase.z, rm.haz.steamYaw)
  const parRes = testParallelMovement(rm.engine, rm.haz, {
    startX: parStart.x,
    startZ: parStart.z,
    dirX: parEnd.x - parStart.x,
    dirZ: parEnd.z - parStart.z,
  })
  const awayRes = testMovingAway(rm.engine, rm.haz, {
    targetX: rBase.x,
    targetZ: rBase.z,
    outDirX: 1,
    outDirZ: 0,
  })
  const jitterRes = testBoundaryJitter(rm.engine, rm.haz, {
    targetX: rBase.x,
    targetZ: rBase.z,
    fromDirX: 1,
    fromDirZ: 0,
  })
  const insideRes = testAlreadyInsideDanger(rm.engine, rm.haz, rBase.x, rBase.z)

  // Behind north wall occlusion
  rm.haz.resetState()
  const behindNorth = gridToWorld(2, 4, roomMaze)
  rm.engine.setPlayerWorldPosition(behindNorth.x, 0, behindNorth.z - 0.4, { immediate: true })
  rm.engine.stepFrame(DT_60HZ, { render: false })
  rm.engine.setPlayerWorldPosition(behindNorth.x, 0, behindNorth.z + 0.4, { immediate: true })
  rm.engine.stepFrame(DT_60HZ, { render: false })
  const losOk = rm.haz.getState() === HAZARD_STATES.DORMANT
  rm.engine.dispose()

  recordHazardAudit({
    hazardName: 'steam_pipe_burst',
    dangerGeometry: 'Directional steam plume OBB ([-1.36,+1.60] x [-2.0,+2.0])',
    cardinalsTested: 'S (T-wall), E, W + Outer Lanes',
    diagonalsTested: 'SE, SW',
    leads,
    walkLead: walkRes.capsuleLead,
    sprintLead: sprintRes.capsuleLead,
    parallelOk: parRes.passed,
    awayOk: awayRes.passed,
    losOk,
    jitterOk: jitterRes.passed,
    insideOk: insideRes.passed,
  })
}

// ============================================================================
// 5. EXPOSED ELECTRICAL WIRING (Wall-Mounted + Ceiling-Mounted + Non-Pre-Disarmable)
// ============================================================================
console.log('\n--- 5. Exposed Electrical Wiring (Wall & Ceiling) ---')
{
  // 5a: Wall-mounted
  const wallRoom = buildRoomMaze({ northWall: true, id: 'elec-wall-room' })
  const wallSetup = setupHazardEngine(wallRoom, HAZARD_TYPES.EXPOSED_ELECTRICAL_WIRING, 4, 4, {
    mountType: 'wall',
    wallSide: 'north',
  })
  const wBase = wallSetup.haz.cellWorldPos
  const wDangerCenter = localToWorldXZ(0, -1.0, wBase.x, wBase.z, wallSetup.haz.wallYaw)
  const leads = []
  for (const [label, dx, dz] of [
    ['Wall-S', 0, 1],
    ['Wall-E', 1, 0],
    ['Wall-W', -1, 0],
    ['Wall-SE', 1, 1],
    ['Wall-SW', -1, 1],
  ]) {
    const res = runApproachSweep(wallSetup.engine, wallSetup.haz, {
      targetX: wDangerCenter.x,
      targetZ: wDangerCenter.z,
      fromDirX: dx,
      fromDirZ: dz,
    })
    assert(res.triggered && !res.prematureAtStart, `exposed_electrical_wiring (${label}): triggers`)
    leads.push(res.capsuleLead)
  }

  // Opposite safe lane (localZ = +1.20 -> capsule edge is at +0.45, clear of danger edge +0.02!)
  const safeStart = localToWorldXZ(-2.8, 1.20, wBase.x, wBase.z, wallSetup.haz.wallYaw)
  const safeEnd = localToWorldXZ(2.8, 1.20, wBase.x, wBase.z, wallSetup.haz.wallYaw)
  const wallParRes = testParallelMovement(wallSetup.engine, wallSetup.haz, {
    startX: safeStart.x,
    startZ: safeStart.z,
    dirX: safeEnd.x - safeStart.x,
    dirZ: safeEnd.z - safeStart.z,
    label: 'electrical-wall-safe-lane',
  })

  // Verify wiring is NOT safely pre-disarmable while dormant:
  // approaching breaker must activate WARNING before breaker can be disarmed dormant
  const breakerPos = wallSetup.haz.breakerWorldPos
  let notPreDisarmable = true
  if (breakerPos) {
    wallSetup.haz.resetState()
    const descWhileDormant = wallSetup.haz.getInteractableDescriptor(breakerPos)
    // Even standing right at the breaker while dormant must not offer a safe disarm
    notPreDisarmable = !descWhileDormant
  }
  assert(
    notPreDisarmable,
    'exposed_electrical_wiring: must NOT be safely pre-disarmable while dormant'
  )

  // Behind north wall LOS occlusion
  wallSetup.haz.resetState()
  const behindNorth = gridToWorld(2, 4, wallRoom)
  wallSetup.engine.setPlayerWorldPosition(behindNorth.x, 0, behindNorth.z - 0.4, { immediate: true })
  wallSetup.engine.stepFrame(DT_60HZ, { render: false })
  wallSetup.engine.setPlayerWorldPosition(behindNorth.x, 0, behindNorth.z + 0.4, { immediate: true })
  wallSetup.engine.stepFrame(DT_60HZ, { render: false })
  const losOk = wallSetup.haz.getState() === HAZARD_STATES.DORMANT
  wallSetup.engine.dispose()

  // 5b: Ceiling-mounted (full 4-way tile footprint)
  const ceilRoom = buildRoomMaze({ northWall: false, id: 'elec-ceil-room' })
  const ceilSetup = setupHazardEngine(ceilRoom, HAZARD_TYPES.EXPOSED_ELECTRICAL_WIRING, 4, 4, {
    mountType: 'ceiling',
  })
  const cBase = ceilSetup.haz.cellWorldPos
  for (const [label, dx, dz] of [
    ['Ceil-N', 0, -1],
    ['Ceil-S', 0, 1],
    ['Ceil-E', 1, 0],
    ['Ceil-W', -1, 0],
    ['Ceil-NE', 1, -1],
    ['Ceil-NW', -1, -1],
    ['Ceil-SE', 1, 1],
    ['Ceil-SW', -1, 1],
  ]) {
    const res = runApproachSweep(ceilSetup.engine, ceilSetup.haz, {
      targetX: cBase.x,
      targetZ: cBase.z,
      fromDirX: dx,
      fromDirZ: dz,
    })
    assert(res.triggered && !res.prematureAtStart, `exposed_electrical_wiring (${label}): triggers`)
    leads.push(res.capsuleLead)
  }

  const walkRes = runEngineMovementApproach(ceilSetup.engine, ceilSetup.haz, {
    targetX: cBase.x,
    targetZ: cBase.z,
    fromDirX: 0,
    fromDirZ: 1,
    sprint: false,
  })
  const sprintRes = runEngineMovementApproach(ceilSetup.engine, ceilSetup.haz, {
    targetX: cBase.x,
    targetZ: cBase.z,
    fromDirX: 1,
    fromDirZ: 0,
    sprint: true,
  })
  const ceilParRes = testParallelMovement(ceilSetup.engine, ceilSetup.haz, {
    startX: cBase.x - 2.5,
    startZ: cBase.z + 2.02 + PLAYER_RADIUS + 0.35,
    dirX: 1,
    dirZ: 0,
  })
  const awayRes = testMovingAway(ceilSetup.engine, ceilSetup.haz, {
    targetX: cBase.x,
    targetZ: cBase.z,
    outDirX: 0,
    outDirZ: 1,
  })
  const jitterRes = testBoundaryJitter(ceilSetup.engine, ceilSetup.haz, {
    targetX: cBase.x,
    targetZ: cBase.z,
    fromDirX: 0,
    fromDirZ: 1,
  })
  const insideRes = testAlreadyInsideDanger(ceilSetup.engine, ceilSetup.haz, cBase.x, cBase.z)
  ceilSetup.engine.dispose()

  recordHazardAudit({
    hazardName: 'exposed_electrical_wiring',
    dangerGeometry: 'Rounded tile OBB (wall 4x2m / ceiling 4x4m, r=0.02m)',
    cardinalsTested: 'Wall S,E,W + Ceil N,S,E,W',
    diagonalsTested: 'Wall SE,SW + Ceil NE,NW,SE,SW',
    leads,
    walkLead: walkRes.capsuleLead,
    sprintLead: sprintRes.capsuleLead,
    parallelOk: wallParRes.passed && ceilParRes.passed,
    awayOk: awayRes.passed,
    losOk,
    jitterOk: jitterRes.passed,
    insideOk: insideRes.passed,
    extraOk: notPreDisarmable,
  })
}

// ============================================================================
// 6. COLLAPSING FLOOR GRATE (Pit OBB + Regression Check vs Legacy 0.72m Pad)
// ============================================================================
console.log('\n--- 6. Collapsing Floor Grate (incl. 0.72m overlap regression) ---')
{
  const roomMaze = buildRoomMaze({ northWall: false, id: 'grate-room' })
  const { engine, haz } = setupHazardEngine(roomMaze, HAZARD_TYPES.COLLAPSING_FLOOR_GRATE, 4, 4, {})
  const center = haz.dangerWorldPos
  const leads = []
  for (const [label, dx, dz] of [
    ['N', 0, -1],
    ['S', 0, 1],
    ['E', 1, 0],
    ['W', -1, 0],
    ['NE', 1, -1],
    ['NW', -1, -1],
    ['SE', 1, 1],
    ['SW', -1, 1],
  ]) {
    const res = runApproachSweep(engine, haz, {
      targetX: center.x,
      targetZ: center.z,
      fromDirX: dx,
      fromDirZ: dz,
    })
    assert(res.triggered && !res.prematureAtStart, `collapsing_floor_grate (${label}): triggers`)
    // Explicit regression assertion: previously 0.72m pad produced ~-0.07m capsule overlap!
    assert(
      res.capsuleLead >= MIN_LEAD,
      `collapsing_floor_grate (${label}) 0.72m regression: capsuleLead=${res.capsuleLead?.toFixed(3)}m must be >= ${MIN_LEAD}m (no capsule overlap)`
    )
    leads.push(res.capsuleLead)
  }

  const walkRes = runEngineMovementApproach(engine, haz, {
    targetX: center.x,
    targetZ: center.z,
    fromDirX: 0,
    fromDirZ: 1,
    sprint: false,
  })
  const sprintRes = runEngineMovementApproach(engine, haz, {
    targetX: center.x,
    targetZ: center.z,
    fromDirX: 1,
    fromDirZ: 0,
    sprint: true,
  })

  // Safe-side navigation along corridor outer lane outside pit OBB + PLAYER_RADIUS
  const pitHalfD = (haz.pitInnerHalfD || 0.64) + 0.04
  const parStart = localToWorldXZ(-2.5, -(pitHalfD + PLAYER_RADIUS + 0.35), center.x, center.z, haz.grateYaw)
  const parEnd = localToWorldXZ(2.5, -(pitHalfD + PLAYER_RADIUS + 0.35), center.x, center.z, haz.grateYaw)
  const parRes = testParallelMovement(engine, haz, {
    startX: parStart.x,
    startZ: parStart.z,
    dirX: parEnd.x - parStart.x,
    dirZ: parEnd.z - parStart.z,
  })
  const awayRes = testMovingAway(engine, haz, {
    targetX: center.x,
    targetZ: center.z,
    outDirX: 0,
    outDirZ: 1,
  })
  const jitterRes = testBoundaryJitter(engine, haz, {
    targetX: center.x,
    targetZ: center.z,
    fromDirX: 0,
    fromDirZ: 1,
  })
  const insideRes = testAlreadyInsideDanger(engine, haz, center.x, center.z)
  engine.dispose()

  // Corridor safe-side + behind-wall LOS test
  const corrMaze = buildCorridorMaze({ id: 'grate-corr' })
  const corrSetup = setupHazardEngine(corrMaze, HAZARD_TYPES.COLLAPSING_FLOOR_GRATE, 1, 4, {})
  corrSetup.haz.resetState()
  const behindCell = gridToWorld(3, 4, corrMaze)
  corrSetup.engine.setPlayerWorldPosition(behindCell.x, 0, behindCell.z + 0.4, { immediate: true })
  corrSetup.engine.stepFrame(DT_60HZ, { render: false })
  corrSetup.engine.setPlayerWorldPosition(behindCell.x, 0, behindCell.z - 0.4, { immediate: true })
  corrSetup.engine.stepFrame(DT_60HZ, { render: false })
  const losOk = corrSetup.haz.getState() === HAZARD_STATES.DORMANT
  corrSetup.engine.dispose()

  recordHazardAudit({
    hazardName: 'collapsing_floor_grate',
    dangerGeometry: 'Pit OBB (0.62m x 0.68m half-extents)',
    cardinalsTested: 'N, S, E, W',
    diagonalsTested: 'NE, NW, SE, SW',
    leads,
    walkLead: walkRes.capsuleLead,
    sprintLead: sprintRes.capsuleLead,
    parallelOk: parRes.passed,
    awayOk: awayRes.passed,
    losOk,
    jitterOk: jitterRes.passed,
    insideOk: insideRes.passed,
  })
}

// ============================================================================
// 7. WALL COLLAPSE (Wall OBB + Opposite Safe Lane + Regression vs 0.72m Pad)
// ============================================================================
console.log('\n--- 7. Wall Collapse (incl. 0.72m overlap regression) ---')
{
  const roomMaze = buildRoomMaze({ northWall: true, id: 'wall-room' })
  const { engine, haz } = setupHazardEngine(roomMaze, HAZARD_TYPES.WALL_COLLAPSE, 4, 4, {
    wallSide: 'north',
  })
  const base = haz.cellWorldPos
  const dangerMid = localToWorldXZ(0, -0.9, base.x, base.z, haz.wallYaw)
  const leads = []
  for (const [label, dx, dz] of [
    ['S', 0, 1],
    ['E', 1, 0],
    ['W', -1, 0],
    ['SE', 1, 1],
    ['SW', -1, 1],
  ]) {
    const res = runApproachSweep(engine, haz, {
      targetX: dangerMid.x,
      targetZ: dangerMid.z,
      fromDirX: dx,
      fromDirZ: dz,
    })
    assert(res.triggered && !res.prematureAtStart, `wall_collapse (${label}): triggers cleanly`)
    // Explicit regression assertion: previously 0.72m pad produced ~-0.07m capsule overlap!
    assert(
      res.capsuleLead >= MIN_LEAD,
      `wall_collapse (${label}) 0.72m regression: capsuleLead=${res.capsuleLead?.toFixed(3)}m must be >= ${MIN_LEAD}m (no capsule overlap)`
    )
    leads.push(res.capsuleLead)
  }

  const walkRes = runEngineMovementApproach(engine, haz, {
    targetX: dangerMid.x,
    targetZ: dangerMid.z,
    fromDirX: 0,
    fromDirZ: 1,
    sprint: false,
  })
  const sprintRes = runEngineMovementApproach(engine, haz, {
    targetX: dangerMid.x,
    targetZ: dangerMid.z,
    fromDirX: 1,
    fromDirZ: 0,
    sprint: true,
  })

  // Opposite safe lane in corridor (localZ = +1.25 -> capsule edge at +0.50, outside maxZ=+0.28!)
  const safeStart = localToWorldXZ(-2.8, 1.25, base.x, base.z, haz.wallYaw)
  const safeEnd = localToWorldXZ(2.8, 1.25, base.x, base.z, haz.wallYaw)
  const parRes = testParallelMovement(engine, haz, {
    startX: safeStart.x,
    startZ: safeStart.z,
    dirX: safeEnd.x - safeStart.x,
    dirZ: safeEnd.z - safeStart.z,
    label: 'wall-collapse-safe-lane',
  })
  const awayRes = testMovingAway(engine, haz, {
    targetX: dangerMid.x,
    targetZ: dangerMid.z,
    outDirX: 0,
    outDirZ: 1,
  })
  const jitterRes = testBoundaryJitter(engine, haz, {
    targetX: dangerMid.x,
    targetZ: dangerMid.z,
    fromDirX: 0,
    fromDirZ: 1,
  })
  const insideRes = testAlreadyInsideDanger(engine, haz, dangerMid.x, dangerMid.z)

  // Behind north wall occlusion
  haz.resetState()
  const behindNorth = gridToWorld(2, 4, roomMaze)
  engine.setPlayerWorldPosition(behindNorth.x, 0, behindNorth.z - 0.4, { immediate: true })
  engine.stepFrame(DT_60HZ, { render: false })
  engine.setPlayerWorldPosition(behindNorth.x, 0, behindNorth.z + 0.4, { immediate: true })
  engine.stepFrame(DT_60HZ, { render: false })
  const losOk = haz.getState() === HAZARD_STATES.DORMANT
  engine.dispose()

  recordHazardAudit({
    hazardName: 'wall_collapse',
    dangerGeometry: 'Wall-side OBB (1.70m x [-2.08,+0.28]m)',
    cardinalsTested: 'S, E, W (N wall-blocked)',
    diagonalsTested: 'SE, SW',
    leads,
    walkLead: walkRes.capsuleLead,
    sprintLead: sprintRes.capsuleLead,
    parallelOk: parRes.passed,
    awayOk: awayRes.passed,
    losOk,
    jitterOk: jitterRes.passed,
    insideOk: insideRes.passed,
  })
}

// ============================================================================
// 8. FALLING WATER TANK (Tank Impact Circle ∪ Active Water Surge Envelope)
// ============================================================================
console.log('\n--- 8. Falling Water Tank (incl. Active Water Surge) ---')
{
  const roomMaze = buildRoomMaze({ northWall: false, id: 'tank-room' })
  const { engine, haz } = setupHazardEngine(roomMaze, HAZARD_TYPES.FALLING_WATER_TANK, 4, 4, {
    flowSide: 'east',
  })
  const center = haz.dangerWorldPos
  const fx = haz.flowDir?.x ?? 1
  const fz = haz.flowDir?.z ?? 0
  const surgeTip = {
    x: center.x + fx * (haz.surgeLength || 2.55),
    z: center.z + fz * (haz.surgeLength || 2.55),
  }
  const leads = []
  // All 4 cardinals + 4 diagonals (including direct approach into active surge tip from East!)
  for (const [label, dx, dz] of [
    ['N', 0, -1],
    ['S', 0, 1],
    ['E (surge-front)', 1, 0],
    ['W (tank-rear)', -1, 0],
    ['NE', 1, -1],
    ['NW', -1, -1],
    ['SE', 1, 1],
    ['SW', -1, 1],
  ]) {
    const res = runApproachSweep(engine, haz, {
      targetX: center.x,
      targetZ: center.z,
      fromDirX: dx,
      fromDirZ: dz,
    })
    assert(res.triggered && !res.prematureAtStart, `falling_water_tank (${label}): triggers`)
    leads.push(res.capsuleLead)
  }

  // Dedicated surge-front regression check: player approaching the distal water surge tip
  // must activate ~0.65m–0.85m before their capsule reaches surgeLength (not after entering surge!)
  const surgeApproach = runApproachSweep(engine, haz, {
    targetX: surgeTip.x,
    targetZ: surgeTip.z,
    fromDirX: fx,
    fromDirZ: fz,
  })
  assert(
    surgeApproach.triggered &&
      surgeApproach.capsuleLead >= MIN_LEAD &&
      surgeApproach.capsuleLead <= MAX_LEAD,
    `falling_water_tank surge-front lead=${surgeApproach.capsuleLead?.toFixed(3)}m in [${MIN_LEAD}, ${MAX_LEAD}]m`
  )
  leads.push(surgeApproach.capsuleLead)

  const walkRes = runEngineMovementApproach(engine, haz, {
    targetX: center.x,
    targetZ: center.z,
    fromDirX: 1,
    fromDirZ: 0,
    sprint: false,
  })
  const sprintRes = runEngineMovementApproach(engine, haz, {
    targetX: center.x,
    targetZ: center.z,
    fromDirX: 1,
    fromDirZ: 0,
    sprint: true,
  })

  // Parallel outside north flank of tank + surge (0.35m clearance outside max(dangerRadius, surgeHalfWidth))
  const flankDist = Math.max(haz.dangerRadius || 1.15, haz.surgeHalfWidth || 1.05) + PLAYER_RADIUS + 0.35
  const parRes = testParallelMovement(engine, haz, {
    startX: center.x - 1.5,
    startZ: center.z - flankDist,
    dirX: 1,
    dirZ: 0,
  })
  const awayRes = testMovingAway(engine, haz, {
    targetX: center.x,
    targetZ: center.z,
    outDirX: 1,
    outDirZ: 0,
  })
  const jitterRes = testBoundaryJitter(engine, haz, {
    targetX: center.x,
    targetZ: center.z,
    fromDirX: 1,
    fromDirZ: 0,
  })
  const insideRes = testAlreadyInsideDanger(engine, haz, surgeTip.x - fx * 0.4, surgeTip.z - fz * 0.4)
  engine.dispose()

  // Behind-wall occlusion in corridor maze
  const corrMaze = buildCorridorMaze({ id: 'tank-corr' })
  const corrSetup = setupHazardEngine(corrMaze, HAZARD_TYPES.FALLING_WATER_TANK, 1, 4, {
    flowSide: 'east',
  })
  corrSetup.haz.resetState()
  const behindCell = gridToWorld(3, 4, corrMaze)
  corrSetup.engine.setPlayerWorldPosition(behindCell.x, 0, behindCell.z + 0.4, { immediate: true })
  corrSetup.engine.stepFrame(DT_60HZ, { render: false })
  corrSetup.engine.setPlayerWorldPosition(behindCell.x, 0, behindCell.z - 0.4, { immediate: true })
  corrSetup.engine.stepFrame(DT_60HZ, { render: false })
  const losOk = corrSetup.haz.getState() === HAZARD_STATES.DORMANT
  corrSetup.engine.dispose()

  recordHazardAudit({
    hazardName: 'falling_water_tank',
    dangerGeometry: 'Circle (r=1.15m) ∪ Surge OBB (1.05m x [-0.62,2.55]m)',
    cardinalsTested: 'N, S, E (surge), W',
    diagonalsTested: 'NE, NW, SE, SW',
    leads,
    walkLead: walkRes.capsuleLead,
    sprintLead: sprintRes.capsuleLead,
    parallelOk: parRes.passed,
    awayOk: awayRes.passed,
    losOk,
    jitterOk: jitterRes.passed,
    insideOk: insideRes.passed,
  })
}

// ============================================================================
// 9. FALLING SUSPENDED MACHINERY (Clipped-Circle Swing/Settle Envelope)
// ============================================================================
console.log('\n--- 9. Falling Suspended Machinery (no 1.7m+ early triggers) ---')
{
  const roomMaze = buildRoomMaze({ northWall: false, id: 'mach-room' })
  const { engine, haz } = setupHazardEngine(
    roomMaze,
    HAZARD_TYPES.FALLING_SUSPENDED_MACHINERY,
    4,
    4,
    { swingSide: 'east' }
  )
  const center = haz.dangerWorldPos
  const leads = []
  for (const [label, dx, dz] of [
    ['N', 0, -1],
    ['S', 0, 1],
    ['E', 1, 0],
    ['W', -1, 0],
    ['NE', 1, -1],
    ['NW', -1, -1],
    ['SE', 1, 1],
    ['SW', -1, 1],
  ]) {
    const res = runApproachSweep(engine, haz, {
      targetX: center.x,
      targetZ: center.z,
      fromDirX: dx,
      fromDirZ: dz,
    })
    assert(res.triggered && !res.prematureAtStart, `falling_suspended_machinery (${label}): triggers`)
    // Regression check: eliminate excessive 1.7m+ early triggers
    assert(
      res.capsuleLead <= MAX_LEAD,
      `falling_suspended_machinery (${label}): lead=${res.capsuleLead?.toFixed(3)}m must not exceed ${MAX_LEAD}m (no 1.7m+ early trigger)`
    )
    leads.push(res.capsuleLead)
  }

  const walkRes = runEngineMovementApproach(engine, haz, {
    targetX: center.x,
    targetZ: center.z,
    fromDirX: 0,
    fromDirZ: 1,
    sprint: false,
  })
  const sprintRes = runEngineMovementApproach(engine, haz, {
    targetX: center.x,
    targetZ: center.z,
    fromDirX: 1,
    fromDirZ: 0,
    sprint: true,
  })

  // Parallel along safe exterior edge (0.35m clearance from origin/envelope south flank)
  const parStart = localToWorldXZ(-2.5, 1.62 + PLAYER_RADIUS + 0.35, haz.originWorldPos.x, haz.originWorldPos.z, haz.machineryYaw)
  const parEnd = localToWorldXZ(2.5, 1.62 + PLAYER_RADIUS + 0.35, haz.originWorldPos.x, haz.originWorldPos.z, haz.machineryYaw)
  const parRes = testParallelMovement(engine, haz, {
    startX: parStart.x,
    startZ: parStart.z,
    dirX: parEnd.x - parStart.x,
    dirZ: parEnd.z - parStart.z,
  })
  const awayRes = testMovingAway(engine, haz, {
    targetX: center.x,
    targetZ: center.z,
    outDirX: 0,
    outDirZ: 1,
  })
  const jitterRes = testBoundaryJitter(engine, haz, {
    targetX: center.x,
    targetZ: center.z,
    fromDirX: 0,
    fromDirZ: 1,
  })
  const insideRes = testAlreadyInsideDanger(engine, haz, center.x, center.z)
  engine.dispose()

  // Behind-wall occlusion in corridor maze
  const corrMaze = buildCorridorMaze({ id: 'mach-corr' })
  const corrSetup = setupHazardEngine(corrMaze, HAZARD_TYPES.FALLING_SUSPENDED_MACHINERY, 1, 4, {
    swingSide: 'east',
  })
  corrSetup.haz.resetState()
  const behindCell = gridToWorld(3, 4, corrMaze)
  corrSetup.engine.setPlayerWorldPosition(behindCell.x, 0, behindCell.z + 0.4, { immediate: true })
  corrSetup.engine.stepFrame(DT_60HZ, { render: false })
  corrSetup.engine.setPlayerWorldPosition(behindCell.x, 0, behindCell.z - 0.4, { immediate: true })
  corrSetup.engine.stepFrame(DT_60HZ, { render: false })
  const losOk = corrSetup.haz.getState() === HAZARD_STATES.DORMANT
  corrSetup.engine.dispose()

  recordHazardAudit({
    hazardName: 'falling_suspended_machinery',
    dangerGeometry: '4-part clipped-circle swing & settle envelope',
    cardinalsTested: 'N, S, E, W',
    diagonalsTested: 'NE, NW, SE, SW',
    leads,
    walkLead: walkRes.capsuleLead,
    sprintLead: sprintRes.capsuleLead,
    parallelOk: parRes.passed,
    awayOk: awayRes.passed,
    losOk,
    jitterOk: jitterRes.passed,
    insideOk: insideRes.passed,
  })
}

// ============================================================================
// 10. VENTILATION DUCT COLLAPSE (Drop OBB ∪ Early Detachment ∪ Fallen Circle)
// ============================================================================
console.log('\n--- 10. Ventilation Duct Collapse ---')
{
  const roomMaze = buildRoomMaze({ northWall: false, id: 'duct-room' })
  const { engine, haz } = setupHazardEngine(
    roomMaze,
    HAZARD_TYPES.VENTILATION_DUCT_COLLAPSE,
    4,
    4,
    { dropSide: 'east' }
  )
  const center = haz.dangerWorldPos
  const leads = []
  for (const [label, dx, dz] of [
    ['N', 0, -1],
    ['S', 0, 1],
    ['E', 1, 0],
    ['W', -1, 0],
    ['NE', 1, -1],
    ['NW', -1, -1],
    ['SE', 1, 1],
    ['SW', -1, 1],
  ]) {
    const res = runApproachSweep(engine, haz, {
      targetX: center.x,
      targetZ: center.z,
      fromDirX: dx,
      fromDirZ: dz,
    })
    assert(res.triggered && !res.prematureAtStart, `ventilation_duct_collapse (${label}): triggers`)
    leads.push(res.capsuleLead)
  }

  const walkRes = runEngineMovementApproach(engine, haz, {
    targetX: center.x,
    targetZ: center.z,
    fromDirX: 1,
    fromDirZ: 0,
    sprint: false,
  })
  const sprintRes = runEngineMovementApproach(engine, haz, {
    targetX: center.x,
    targetZ: center.z,
    fromDirX: 0,
    fromDirZ: 1,
    sprint: true,
  })

  // Parallel outside +localZ drop boundary (maxZ=1.68 + 0.75 + 0.35)
  const parStart = localToWorldXZ(-2.2, 1.68 + PLAYER_RADIUS + 0.35, haz.originWorldPos.x, haz.originWorldPos.z, haz.ductYaw)
  const parEnd = localToWorldXZ(2.2, 1.68 + PLAYER_RADIUS + 0.35, haz.originWorldPos.x, haz.originWorldPos.z, haz.ductYaw)
  const parRes = testParallelMovement(engine, haz, {
    startX: parStart.x,
    startZ: parStart.z,
    dirX: parEnd.x - parStart.x,
    dirZ: parEnd.z - parStart.z,
  })
  const awayRes = testMovingAway(engine, haz, {
    targetX: center.x,
    targetZ: center.z,
    outDirX: 1,
    outDirZ: 0,
  })
  const jitterRes = testBoundaryJitter(engine, haz, {
    targetX: center.x,
    targetZ: center.z,
    fromDirX: 1,
    fromDirZ: 0,
  })
  const insideRes = testAlreadyInsideDanger(engine, haz, center.x, center.z)
  engine.dispose()

  // Behind-wall occlusion in corridor maze
  const corrMaze = buildCorridorMaze({ id: 'duct-corr' })
  const corrSetup = setupHazardEngine(corrMaze, HAZARD_TYPES.VENTILATION_DUCT_COLLAPSE, 1, 4, {
    dropSide: 'east',
  })
  corrSetup.haz.resetState()
  const behindCell = gridToWorld(3, 4, corrMaze)
  corrSetup.engine.setPlayerWorldPosition(behindCell.x, 0, behindCell.z + 0.4, { immediate: true })
  corrSetup.engine.stepFrame(DT_60HZ, { render: false })
  corrSetup.engine.setPlayerWorldPosition(behindCell.x, 0, behindCell.z - 0.4, { immediate: true })
  corrSetup.engine.stepFrame(DT_60HZ, { render: false })
  const losOk = corrSetup.haz.getState() === HAZARD_STATES.DORMANT
  corrSetup.engine.dispose()

  recordHazardAudit({
    hazardName: 'ventilation_duct_collapse',
    dangerGeometry: 'Drop OBB ∪ Early OBB ∪ Fallen Duct Clipped Circle',
    cardinalsTested: 'N, S, E, W',
    diagonalsTested: 'NE, NW, SE, SW',
    leads,
    walkLead: walkRes.capsuleLead,
    sprintLead: sprintRes.capsuleLead,
    parallelOk: parRes.passed,
    awayOk: awayRes.passed,
    losOk,
    jitterOk: jitterRes.passed,
    insideOk: insideRes.passed,
  })
}

// ============================================================================
// SUMMARY & STRICT EXIT CODE
// ============================================================================
console.log('\n============================================================================')
console.log('TEN-HAZARD CAPSULE-AWARE PROXIMITY ACCEPTANCE TABLE:')
console.log('============================================================================')
console.table(acceptanceRows)
console.log(`Assertions: ${assertionsPassed} passed, ${assertionsFailed} failed`)

if (assertionsFailed > 0) {
  console.error('\nFAILURES:')
  for (const msg of failureMessages) {
    console.error(`  - ${msg}`)
  }
  throw new Error(`testHazardProximity failed with ${assertionsFailed} assertion failure(s)`)
}

console.log('✓ ALL 10 HAZARDS VERIFIED: 0.65m–0.85m capsule-edge lead across all required geometries & motion classes')
