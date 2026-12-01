/**
 * MAZE-REVENANT-NAVIGATION-001 — Phase 1 Verification Suite
 * Collision-Correct Pathfinding, Prop-Aware Routing & Natural Lane Movement
 *
 * Exercises the REAL production runtime:
 * - gridCollision.js (getNavigationClearanceRadius, isPointClearInMaze, isSegmentClearInMaze, resolveGridCollision)
 * - propCollision.js (buildPropCollisionIndex, registerDynamicCollider)
 * - pathfinder.js (findCollisionAwarePath, findShortestPath)
 * - EnemyAgent.js (Revenant navigation, lane selection, prop routing, frame-rate independent avoidance)
 * - MazeSceneEngine.js + generateMaze (deterministic seed-based levels with real props)
 */

import assert from 'node:assert/strict'
import { generateMaze } from '../generation/mazeGenerator.js'
import { ENEMY_TYPES } from '../generation/enemyPlacement.js'
import {
  findCollisionAwarePath,
  findShortestPath,
} from '../generation/pathfinder.js'
import { gridToWorld } from '../world/worldCoords.js'
import {
  NAV_CLEARANCE_MARGIN,
  getNavigationClearanceRadius,
  isPointClearInMaze,
  isSegmentClearInMaze,
  resolveGridCollision,
} from '../world/gridCollision.js'
import {
  buildPropCollisionIndex,
  registerDynamicCollider,
} from '../world/propCollision.js'
import {
  ENEMY_STATES,
  EnemyAgent,
  checkCorridorLineOfSight,
} from './EnemyAgent.js'
import { MazeSceneEngine } from './MazeSceneEngine.js'

let passed = 0
let failed = 0
const results = []

function recordResult(condition, name, detail = '') {
  if (condition) {
    passed += 1
    results.push({ status: 'PASS', name, detail })
    console.log(`  [PASS] ${name}${detail ? ` (${detail})` : ''}`)
  } else {
    failed += 1
    results.push({ status: 'FAIL', name, detail })
    console.error(`  [FAIL] ${name}${detail ? ` (${detail})` : ''}`)
  }
}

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

function createRealEngine(maze, options = {}) {
  const engine = new MazeSceneEngine(createMockHost(), {
    createRenderer: () => createMockRenderer(),
    audio: { enabled: false },
    spawnSequence: { enabled: false },
    skipSpawnSequence: true,
    ...options,
  })
  engine.setMaze(maze)
  engine.cancelSpawnSequence?.({ syncYaw: false })
  return engine
}

/**
 * Helper: Build a deterministic open corridor maze of rows x cols cells
 * with solid perimeter walls (1) and walkable interior cells (0).
 */
function createCorridorMaze(cols = 8, rows = 3, id = 'nav001-corridor') {
  const grid = []
  for (let r = 0; r < rows; r += 1) {
    const row = []
    for (let c = 0; c < cols; c += 1) {
      const isBorder = r === 0 || r === rows - 1 || c === 0 || c === cols - 1
      row.push(isBorder ? 1 : 0)
    }
    grid.push(row)
  }

  const maze = {
    id,
    seed: 1337,
    level: 11,
    rows,
    cols,
    grid,
    start: { row: Math.floor(rows / 2), col: 1 },
    exit: { row: Math.floor(rows / 2), col: cols - 2 },
    hidingSpots: [],
    environmentalProps: [],
  }
  maze.propColliders = buildPropCollisionIndex(maze, [], { allowEmpty: true })
  return maze
}

/**
 * Helper: Build a single-lane east-west corridor (rows = 3: top wall row 0, walkable row 1, bottom wall row 2).
 */
function createSingleLaneCorridorMaze(cols = 10, id = 'nav001-single-lane') {
  return createCorridorMaze(cols, 3, id)
}

/**
 * Helper: Register an OBB or circle prop collider onto maze.propColliders.
 */
function addPropCollider(maze, spec) {
  if (!maze.propColliders) {
    maze.propColliders = buildPropCollisionIndex(maze, [], { allowEmpty: true })
  }
  const ok = registerDynamicCollider(maze.propColliders, {
    id: spec.id,
    ownerId: spec.id,
    propType: spec.propType || 'crate',
    kind: spec.kind || 'obb',
    cx: spec.cx,
    cz: spec.cz,
    halfW: spec.halfW ?? 0.5,
    halfD: spec.halfD ?? 0.5,
    radius: spec.radius ?? 0.5,
    yaw: spec.yaw ?? 0,
    enabled: true,
    traversable: false,
  })
  assert.ok(ok, `Failed to register prop collider ${spec.id}`)
}

/**
 * Helper: Measure perpendicular lateral offset from a corridor centerline defined by start->end axis.
 * Unlike 2D Euclidean distance from cell centers, a point moving straight down the centerline
 * has 0.000m perpendicular offset at every point along the corridor.
 */
function computePerpendicularOffset(pointX, pointZ, axisStartX, axisStartZ, axisEndX, axisEndZ) {
  const dx = axisEndX - axisStartX
  const dz = axisEndZ - axisStartZ
  const len = Math.hypot(dx, dz)
  if (len < 1e-6) return { signed: 0, abs: 0 }
  const ux = dx / len
  const uz = dz / len
  const px = pointX - axisStartX
  const pz = pointZ - axisStartZ
  // Normal (-uz, ux)
  const signedDist = px * -uz + pz * ux
  return {
    signed: signedDist,
    abs: Math.abs(signedDist),
  }
}

async function runTests() {
  console.log('================================================================================')
  console.log('MAZE-PHANTOM-NAVIGATION-001 — Phase 1 Verification Suite')
  console.log('================================================================================\n')

  // ============================================================================
  // SECTION 1: COLLISION CLEARANCE PARITY (PLANNER VS PHYSICAL COLLIDER)
  // ============================================================================
  console.log('--- Section 1: Planner vs Physical Collider Clearance Parity ---')
  {
    const maze = createSingleLaneCorridorMaze(8, 'clr-01')
    const phantom = new EnemyAgent('phantom-clr-01', {
      maze,
      type: ENEMY_TYPES.REVENANT,
      spawnCell: { row: 1, col: 1 },
    })

    const physicalRadius = phantom.config.radius
    const navClearance = phantom._getNavigationClearanceRadius()
    const expectedClearance = getNavigationClearanceRadius(physicalRadius, NAV_CLEARANCE_MARGIN)

    recordResult(
      Math.abs(physicalRadius - 0.64) < 1e-6 &&
        Math.abs(navClearance - 0.66) < 1e-6 &&
        Math.abs(navClearance - expectedClearance) < 1e-6,
      '01-CLR-01: Single authoritative clearance radius matches physical radius (0.64m) + 0.02m safety margin (0.66m)',
      `physical=${physicalRadius.toFixed(3)}m, navClearance=${navClearance.toFixed(3)}m`
    )

    // Sweep radial half-gap widths from 0.50m to 0.85m
    const gapTestRadii = [0.5, 0.55, 0.6, 0.63, 0.65, 0.67, 0.7, 0.85]
    let parityMismatches = 0
    const sweepDetails = []

    for (const halfGap of gapTestRadii) {
      const gapMaze = createCorridorMaze(8, 5, `gap-maze-${halfGap}`)
      const centerW = gridToWorld(2, 4, gapMaze)
      const startW = gridToWorld(2, 2, gapMaze)
      const endW = gridToWorld(2, 6, gapMaze)

      const propHalfD = 1.0
      const topPropZ = centerW.z - halfGap - propHalfD
      const botPropZ = centerW.z + halfGap + propHalfD

      addPropCollider(gapMaze, {
        id: `gap-top-${halfGap}`,
        propType: 'machinery',
        kind: 'obb',
        cx: centerW.x,
        cz: topPropZ,
        halfW: 0.6,
        halfD: propHalfD,
      })
      addPropCollider(gapMaze, {
        id: `gap-bot-${halfGap}`,
        propType: 'machinery',
        kind: 'obb',
        cx: centerW.x,
        cz: botPropZ,
        halfW: 0.6,
        halfD: propHalfD,
      })

      const plannerApproved = checkCorridorLineOfSight(startW, endW, gapMaze, navClearance)
      const segmentClear = isSegmentClearInMaze(startW, endW, gapMaze, navClearance)

      // Simulate physical traversal straight through centerW.z from startW.x to endW.x with physicalRadius = 0.64m
      let physicallyBlocked = false
      const steps = 80
      for (let i = 0; i <= steps; i += 1) {
        const t = i / steps
        const x = startW.x + (endW.x - startW.x) * t
        const res = resolveGridCollision(x, centerW.z, gapMaze, {
          radius: physicalRadius,
          propColliders: gapMaze.propColliders,
        })
        if (res.collided && Math.hypot(res.x - x, res.z - centerW.z) > 1e-4) {
          physicallyBlocked = true
          break
        }
      }

      const expectedApproval = halfGap >= navClearance // >= 0.66m
      if (plannerApproved !== expectedApproval || segmentClear !== expectedApproval) {
        parityMismatches += 1
      }
      // Critical invariant: planner MUST NEVER approve a gap where physical collider (0.64m) is blocked
      if (plannerApproved && physicallyBlocked) {
        parityMismatches += 1
      }
      sweepDetails.push(`${halfGap.toFixed(2)}m:plan=${plannerApproved},physOk=${!physicallyBlocked}`)
    }

    recordResult(
      parityMismatches === 0,
      '01-CLR-02: Planner rejects all gaps < 0.66m radial clearance and approves >= 0.66m with zero physical collision traps',
      sweepDetails.join(' | ')
    )

    // Verify path smoothing & lookahead never cut across a blocking prop corner
    const cornerPropMaze = createSingleLaneCorridorMaze(8, 'clr-03')
    const startW = gridToWorld(1, 1, cornerPropMaze)
    const midW = gridToWorld(1, 4, cornerPropMaze)
    const endW = gridToWorld(1, 6, cornerPropMaze)

    addPropCollider(cornerPropMaze, {
      id: 'center-crate-clr03',
      propType: 'crate',
      kind: 'obb',
      cx: midW.x,
      cz: midW.z,
      halfW: 0.45,
      halfD: 0.45,
    })

    const detourRes = findCollisionAwarePath(cornerPropMaze, startW, endW, {
      clearanceRadius: navClearance,
    })
    const detourRoute = detourRes?.waypoints || []

    let allSegmentsClear = Boolean(detourRes?.found && detourRoute.length >= 2)
    let prevPt = { x: startW.x, z: startW.z }
    if (allSegmentsClear) {
      for (const wp of detourRoute) {
        if (!isSegmentClearInMaze(prevPt, wp, cornerPropMaze, navClearance)) {
          allSegmentsClear = false
          break
        }
        prevPt = wp
      }
    }

    recordResult(
      allSegmentsClear,
      '01-CLR-03: All string-pulled segments in collision-aware path strictly respect 0.66m clearance around props',
      `waypoints=${detourRoute.length}`
    )

    phantom.dispose()
  }

  // ============================================================================
  // SECTION 2: MULTI-PROP & STAGGERED OBSTACLE NAVIGATION
  // ============================================================================
  console.log('\n--- Section 2: Multi-Prop & Staggered Obstacle Navigation ---')
  {
    const dt = 1 / 60

    // 2.1 Single prop directly blocking corridor centerline
    const singlePropMaze = createSingleLaneCorridorMaze(9, 'prop-01')
    const s1 = gridToWorld(1, 1, singlePropMaze)
    const m1 = gridToWorld(1, 4, singlePropMaze)
    const e1 = gridToWorld(1, 7, singlePropMaze)

    addPropCollider(singlePropMaze, {
      id: 'prop-center-1',
      propType: 'crate',
      kind: 'obb',
      cx: m1.x,
      cz: m1.z,
      halfW: 0.48,
      halfD: 0.48,
    })

    const phantom1 = new EnemyAgent('phantom-prop-1', {
      maze: singlePropMaze,
      type: ENEMY_TYPES.REVENANT,
      spawnCell: { row: 1, col: 1 },
    })
    phantom1.setPosition(s1.x, 0, s1.z, 0)
    phantom1.state = ENEMY_STATES.CHASE
    phantom1._navigateToCell({ row: 1, col: 7 }, null, { x: e1.x, z: e1.z })

    for (let i = 0; i < 420; i += 1) {
      phantom1._moveAlongPath(phantom1.config.chaseSpeed, dt)
      if (Math.hypot(phantom1.worldPos.x - e1.x, phantom1.worldPos.z - e1.z) < 0.65) break
    }
    const dist1 = Math.hypot(phantom1.worldPos.x - e1.x, phantom1.worldPos.z - e1.z)

    recordResult(
      dist1 < 0.85,
      '02-PROP-01: Phantom cleanly routes around a single centerline crate and reaches target',
      `finalDist=${dist1.toFixed(2)}m`
    )
    phantom1.dispose()

    // 2.2 Two staggered props (North lane blocked at col 3, South lane blocked at col 5)
    const twoStaggeredMaze = createSingleLaneCorridorMaze(9, 'prop-02')
    const s2 = gridToWorld(1, 1, twoStaggeredMaze)
    const p2a = gridToWorld(1, 3, twoStaggeredMaze)
    const p2b = gridToWorld(1, 5, twoStaggeredMaze)
    const e2 = gridToWorld(1, 7, twoStaggeredMaze)

    addPropCollider(twoStaggeredMaze, {
      id: 'stag2-north',
      propType: 'machinery',
      kind: 'obb',
      cx: p2a.x,
      cz: p2a.z - 0.85,
      halfW: 0.55,
      halfD: 0.55,
    })
    addPropCollider(twoStaggeredMaze, {
      id: 'stag2-south',
      propType: 'storage_shelf',
      kind: 'obb',
      cx: p2b.x,
      cz: p2b.z + 0.85,
      halfW: 0.6,
      halfD: 0.5,
    })

    const phantom2 = new EnemyAgent('phantom-prop-2', {
      maze: twoStaggeredMaze,
      type: ENEMY_TYPES.REVENANT,
      spawnCell: { row: 1, col: 1 },
    })
    phantom2.setPosition(s2.x, 0, s2.z, 0)
    phantom2.state = ENEMY_STATES.CHASE
    phantom2._navigateToCell({ row: 1, col: 7 }, null, { x: e2.x, z: e2.z })

    for (let i = 0; i < 480; i += 1) {
      phantom2._moveAlongPath(phantom2.config.chaseSpeed, dt)
      if (Math.hypot(phantom2.worldPos.x - e2.x, phantom2.worldPos.z - e2.z) < 0.65) break
    }
    const dist2 = Math.hypot(phantom2.worldPos.x - e2.x, phantom2.worldPos.z - e2.z)

    recordResult(
      dist2 < 0.85,
      '02-PROP-02: Phantom navigates S-curve around 2 staggered props without stalling',
      `finalDist=${dist2.toFixed(2)}m`
    )
    phantom2.dispose()

    // 2.3 Three staggered props across corridor (North at col 3, South at col 4.5, North at col 6)
    const threeStaggeredMaze = createSingleLaneCorridorMaze(10, 'prop-03')
    const s3 = gridToWorld(1, 1, threeStaggeredMaze)
    const p3a = gridToWorld(1, 3, threeStaggeredMaze)
    const p3b = gridToWorld(1, 4, threeStaggeredMaze)
    const p3c = gridToWorld(1, 6, threeStaggeredMaze)
    const e3 = gridToWorld(1, 8, threeStaggeredMaze)

    addPropCollider(threeStaggeredMaze, {
      id: 'stag3-1',
      propType: 'crate',
      kind: 'obb',
      cx: p3a.x - 0.3,
      cz: p3a.z - 0.85,
      halfW: 0.5,
      halfD: 0.5,
      yaw: 0.15,
    })
    addPropCollider(threeStaggeredMaze, {
      id: 'stag3-2',
      propType: 'metal_cabinet',
      kind: 'obb',
      cx: p3b.x + 1.4,
      cz: p3b.z + 0.85,
      halfW: 0.5,
      halfD: 0.5,
      yaw: -0.1,
    })
    addPropCollider(threeStaggeredMaze, {
      id: 'stag3-3',
      propType: 'barrel_cluster',
      kind: 'circle',
      cx: p3c.x + 0.5,
      cz: p3c.z - 0.8,
      radius: 0.52,
    })

    const phantom3 = new EnemyAgent('phantom-prop-3', {
      maze: threeStaggeredMaze,
      type: ENEMY_TYPES.REVENANT,
      spawnCell: { row: 1, col: 1 },
    })
    phantom3.setPosition(s3.x, 0, s3.z, 0)
    phantom3.state = ENEMY_STATES.CHASE
    phantom3._navigateToCell({ row: 1, col: 8 }, null, { x: e3.x, z: e3.z })

    let stuckFrames3 = 0
    for (let i = 0; i < 560; i += 1) {
      const prevX = phantom3.worldPos.x
      const prevZ = phantom3.worldPos.z
      phantom3._moveAlongPath(phantom3.config.chaseSpeed, dt)
      if (Math.hypot(phantom3.worldPos.x - prevX, phantom3.worldPos.z - prevZ) < 0.002) {
        stuckFrames3 += 1
      }
      if (Math.hypot(phantom3.worldPos.x - e3.x, phantom3.worldPos.z - e3.z) < 0.65) break
    }
    const dist3 = Math.hypot(phantom3.worldPos.x - e3.x, phantom3.worldPos.z - e3.z)

    recordResult(
      dist3 < 0.85 && stuckFrames3 < 15,
      '02-PROP-03: Phantom traverses 3 staggered mixed props (crate, cabinet, barrel cluster) with zero stall',
      `finalDist=${dist3.toFixed(2)}m, stuckFrames=${stuckFrames3}`
    )
    phantom3.dispose()

    // 2.4 Narrow route around obstacle cluster (leave ~1.50m side passage on south side -> 0.75m radial clearance > 0.66m)
    const narrowClusterMaze = createSingleLaneCorridorMaze(9, 'prop-04')
    const s4 = gridToWorld(1, 1, narrowClusterMaze)
    const m4 = gridToWorld(1, 4, narrowClusterMaze)
    const e4 = gridToWorld(1, 7, narrowClusterMaze)

    addPropCollider(narrowClusterMaze, {
      id: 'cluster-a',
      propType: 'machinery',
      kind: 'obb',
      cx: m4.x - 0.6,
      cz: m4.z - 0.75,
      halfW: 0.65,
      halfD: 1.15,
    })
    addPropCollider(narrowClusterMaze, {
      id: 'cluster-b',
      propType: 'crate',
      kind: 'obb',
      cx: m4.x + 0.8,
      cz: m4.z - 0.7,
      halfW: 0.55,
      halfD: 1.1,
    })

    const phantom4 = new EnemyAgent('phantom-prop-4', {
      maze: narrowClusterMaze,
      type: ENEMY_TYPES.REVENANT,
      spawnCell: { row: 1, col: 1 },
    })
    phantom4.setPosition(s4.x, 0, s4.z, 0)
    phantom4.state = ENEMY_STATES.CHASE
    phantom4._navigateToCell({ row: 1, col: 7 }, null, { x: e4.x, z: e4.z })

    for (let i = 0; i < 460; i += 1) {
      phantom4._moveAlongPath(phantom4.config.chaseSpeed, dt)
      if (Math.hypot(phantom4.worldPos.x - e4.x, phantom4.worldPos.z - e4.z) < 0.65) break
    }
    const dist4 = Math.hypot(phantom4.worldPos.x - e4.x, phantom4.worldPos.z - e4.z)

    recordResult(
      dist4 < 0.85,
      '02-PROP-04: Phantom threads narrow valid side passage around multi-prop machinery/crate cluster',
      `finalDist=${dist4.toFixed(2)}m`
    )
    phantom4.dispose()

    // 2.5 Determinism check: repeated calls produce identical waypoint coordinates
    const resA = findCollisionAwarePath(threeStaggeredMaze, s3, e3, { clearanceRadius: 0.66 })
    const resB = findCollisionAwarePath(threeStaggeredMaze, s3, e3, { clearanceRadius: 0.66 })
    const routeA = resA?.waypoints || []
    const routeB = resB?.waypoints || []
    const identicalRoutes =
      resA?.found &&
      resB?.found &&
      routeA.length > 0 &&
      routeA.length === routeB.length &&
      routeA.every(
        (wp, idx) =>
          Math.abs(wp.x - routeB[idx].x) < 1e-9 && Math.abs(wp.z - routeB[idx].z) < 1e-9
      )

    recordResult(
      Boolean(identicalRoutes),
      '02-PROP-05: Collision-aware pathfinding is 100% deterministic across repeated invocations',
      `waypoints=${routeA.length}`
    )
  }

  // ============================================================================
  // SECTION 3: LATERAL LANE MOVEMENT & PERPENDICULAR OFFSET METRIC VALIDATION
  // ============================================================================
  console.log('\n--- Section 3: Lateral Lane Movement & Perpendicular Offset Metric ---')
  {
    const dt = 1 / 60

    // 3.1 Prove the perpendicular-offset metric rejects a dead-center walker
    const fakeCenterlineSamples = []
    for (let x = -12.0; x <= 12.0; x += 0.25) {
      const perp = computePerpendicularOffset(x, 2.0, -12.0, 2.0, 12.0, 2.0)
      fakeCenterlineSamples.push(perp.abs)
    }
    const fakeOffCenterCount = fakeCenterlineSamples.filter((d) => d > 0.2).length

    recordResult(
      fakeOffCenterCount === 0,
      '03-LANE-01: Perpendicular corridor-axis metric scores 0.0% off-center for a dead-center trajectory',
      `samples=${fakeCenterlineSamples.length}, falsePositives=${fakeOffCenterCount}`
    )

    // 3.2 Straight corridor patrol uses lateral lane space instead of walking dead-center
    const openCorridorMaze = createSingleLaneCorridorMaze(10, 'lane-02')
    const startW = gridToWorld(1, 1, openCorridorMaze)
    const endW = gridToWorld(1, 8, openCorridorMaze)

    const phantomPatrol = new EnemyAgent('phantom-lane-02', {
      maze: openCorridorMaze,
      type: ENEMY_TYPES.REVENANT,
      spawnCell: { row: 1, col: 1 },
    })
    phantomPatrol.setPosition(startW.x, 0, startW.z, 0)
    phantomPatrol.state = ENEMY_STATES.PATROL
    phantomPatrol._navigateToCell({ row: 1, col: 8 })

    const perpOffsets = []
    const signedOffsets = []
    let wallOrPropPenetrations = 0

    for (let i = 0; i < 950; i += 1) {
      phantomPatrol._moveAlongPath(phantomPatrol.config.patrolSpeed, dt)
      // Sample after first 1.5m merge transition until 1.5m before destination
      if (
        phantomPatrol.worldPos.x >= startW.x + 1.5 &&
        phantomPatrol.worldPos.x <= endW.x - 1.5
      ) {
        const perp = computePerpendicularOffset(
          phantomPatrol.worldPos.x,
          phantomPatrol.worldPos.z,
          startW.x,
          startW.z,
          endW.x,
          endW.z
        )
        perpOffsets.push(perp.abs)
        signedOffsets.push(perp.signed)
      }
      if (
        !isPointClearInMaze(
          phantomPatrol.worldPos.x,
          phantomPatrol.worldPos.z,
          openCorridorMaze,
          phantomPatrol.config.radius - 0.01
        )
      ) {
        wallOrPropPenetrations += 1
      }
      if (
        Math.hypot(phantomPatrol.worldPos.x - endW.x, phantomPatrol.worldPos.z - endW.z) < 0.65
      ) {
        break
      }
    }

    const meanPerpOffset =
      perpOffsets.reduce((a, b) => a + b, 0) / Math.max(1, perpOffsets.length)
    const deadCenterFrames = perpOffsets.filter((d) => d < 0.08).length
    const deadCenterPct = (deadCenterFrames / Math.max(1, perpOffsets.length)) * 100

    let signReversals = 0
    let lastSign = 0
    for (const s of signedOffsets) {
      if (Math.abs(s) > 0.12) {
        const sign = Math.sign(s)
        if (lastSign !== 0 && sign !== lastSign) signReversals += 1
        lastSign = sign
      }
    }

    recordResult(
      perpOffsets.length >= 60 &&
        meanPerpOffset >= 0.35 &&
        deadCenterPct < 10.0 &&
        signReversals === 0 &&
        wallOrPropPenetrations === 0,
      '03-LANE-02: Phantom patrols along a consistent off-center lateral lane without centerline lock or zigzagging',
      `meanPerp=${meanPerpOffset.toFixed(3)}m, deadCenterPct=${deadCenterPct.toFixed(1)}%, reversals=${signReversals}`
    )
    phantomPatrol.dispose()

    // 3.3 Preferred lane blocked by wall-side props -> Phantom selects opposite open lane
    const preferredSign = Math.sign(
      signedOffsets.reduce((a, b) => a + b, 0) || 1
    )

    const sideBlockedMaze = createSingleLaneCorridorMaze(10, 'lane-03')
    const sbStart = gridToWorld(1, 1, sideBlockedMaze)
    const sbEnd = gridToWorld(1, 8, sideBlockedMaze)

    for (const col of [3, 4, 5, 6]) {
      const cw = gridToWorld(1, col, sideBlockedMaze)
      addPropCollider(sideBlockedMaze, {
        id: `blocked-lane-prop-${col}`,
        propType: 'storage_shelf',
        kind: 'obb',
        cx: cw.x,
        cz: cw.z + preferredSign * 1.1,
        halfW: 0.7,
        halfD: 0.55,
      })
    }

    const phantomOpposite = new EnemyAgent('phantom-lane-02', {
      maze: sideBlockedMaze,
      type: ENEMY_TYPES.REVENANT,
      spawnCell: { row: 1, col: 1 },
    })
    phantomOpposite.setPosition(sbStart.x, 0, sbStart.z, 0)
    phantomOpposite.state = ENEMY_STATES.PATROL
    phantomOpposite._navigateToCell({ row: 1, col: 8 })

    const oppositeSignedSamples = []
    for (let i = 0; i < 950; i += 1) {
      phantomOpposite._moveAlongPath(phantomOpposite.config.patrolSpeed, dt)
      if (
        phantomOpposite.worldPos.x >= gridToWorld(1, 3, sideBlockedMaze).x &&
        phantomOpposite.worldPos.x <= gridToWorld(1, 6, sideBlockedMaze).x
      ) {
        const perp = computePerpendicularOffset(
          phantomOpposite.worldPos.x,
          phantomOpposite.worldPos.z,
          sbStart.x,
          sbStart.z,
          sbEnd.x,
          sbEnd.z
        )
        oppositeSignedSamples.push(perp.signed)
      }
      if (
        Math.hypot(phantomOpposite.worldPos.x - sbEnd.x, phantomOpposite.worldPos.z - sbEnd.z) <
        0.65
      ) {
        break
      }
    }

    const meanOppositeSigned =
      oppositeSignedSamples.reduce((a, b) => a + b, 0) /
      Math.max(1, oppositeSignedSamples.length)
    const finalDistOpposite = Math.hypot(
      phantomOpposite.worldPos.x - sbEnd.x,
      phantomOpposite.worldPos.z - sbEnd.z
    )

    recordResult(
      oppositeSignedSamples.length >= 40 &&
        Math.sign(meanOppositeSigned) === -preferredSign &&
        Math.abs(meanOppositeSigned) >= 0.25 &&
        finalDistOpposite < 0.85,
      '03-LANE-03: When preferred lateral lane is blocked by props, Phantom switches to and holds the opposite open lane',
      `preferredSign=${preferredSign}, meanOppositeSigned=${meanOppositeSigned.toFixed(3)}m, finalDist=${finalDistOpposite.toFixed(2)}m`
    )
    phantomOpposite.dispose()

    // 3.4 Both outer lateral lanes blocked by wall props, center channel open -> Phantom threads center channel
    const bothSidesBlockedMaze = createSingleLaneCorridorMaze(10, 'lane-04')
    const bsStart = gridToWorld(1, 1, bothSidesBlockedMaze)
    const bsMid = gridToWorld(1, 4, bothSidesBlockedMaze)
    const bsEnd = gridToWorld(1, 8, bothSidesBlockedMaze)

    addPropCollider(bothSidesBlockedMaze, {
      id: 'north-wall-cabinet',
      propType: 'metal_cabinet',
      kind: 'obb',
      cx: bsMid.x,
      cz: bsMid.z - 1.35,
      halfW: 0.9,
      halfD: 0.45,
    })
    addPropCollider(bothSidesBlockedMaze, {
      id: 'south-wall-cabinet',
      propType: 'metal_cabinet',
      kind: 'obb',
      cx: bsMid.x,
      cz: bsMid.z + 1.35,
      halfW: 0.9,
      halfD: 0.45,
    })

    const phantomCenterChannel = new EnemyAgent('phantom-lane-02', {
      maze: bothSidesBlockedMaze,
      type: ENEMY_TYPES.REVENANT,
      spawnCell: { row: 1, col: 1 },
    })
    phantomCenterChannel.setPosition(bsStart.x, 0, bsStart.z, 0)
    phantomCenterChannel.state = ENEMY_STATES.PATROL
    phantomCenterChannel._navigateToCell({ row: 1, col: 8 })

    const pinchAbsOffsets = []
    for (let i = 0; i < 950; i += 1) {
      phantomCenterChannel._moveAlongPath(phantomCenterChannel.config.patrolSpeed, dt)
      if (Math.abs(phantomCenterChannel.worldPos.x - bsMid.x) <= 0.8) {
        const perp = computePerpendicularOffset(
          phantomCenterChannel.worldPos.x,
          phantomCenterChannel.worldPos.z,
          bsStart.x,
          bsStart.z,
          bsEnd.x,
          bsEnd.z
        )
        pinchAbsOffsets.push(perp.abs)
      }
      if (
        Math.hypot(
          phantomCenterChannel.worldPos.x - bsEnd.x,
          phantomCenterChannel.worldPos.z - bsEnd.z
        ) < 0.65
      ) {
        break
      }
    }

    const meanPinchAbs =
      pinchAbsOffsets.reduce((a, b) => a + b, 0) / Math.max(1, pinchAbsOffsets.length)
    const finalDistCenter = Math.hypot(
      phantomCenterChannel.worldPos.x - bsEnd.x,
      phantomCenterChannel.worldPos.z - bsEnd.z
    )

    recordResult(
      pinchAbsOffsets.length >= 10 && meanPinchAbs < 0.22 && finalDistCenter < 0.85,
      '03-LANE-04: When both lateral lanes are blocked, Phantom cleanly falls back to the open center channel',
      `meanPinchAbs=${meanPinchAbs.toFixed(3)}m, finalDist=${finalDistCenter.toFixed(2)}m`
    )
    phantomCenterChannel.dispose()
  }

  // ============================================================================
  // SECTION 4: FRAME-RATE & TIME-FRAGMENT SLOW-MOTION INDEPENDENCE
  // ============================================================================
  console.log('\n--- Section 4: Frame-Rate & Slow-Motion Independence ---')
  {
    const testConfigs = [
      { label: '30 FPS (1.0x)', fps: 30, timeScale: 1.0 },
      { label: '60 FPS (1.0x)', fps: 60, timeScale: 1.0 },
      { label: '120 FPS (1.0x)', fps: 120, timeScale: 1.0 },
      { label: '144 FPS (1.0x)', fps: 144, timeScale: 1.0 },
      { label: '240 FPS (1.0x)', fps: 240, timeScale: 1.0 },
      { label: '60 FPS Time Fragment (0.4x)', fps: 60, timeScale: 0.4 },
      { label: '240 FPS Time Fragment (0.4x)', fps: 240, timeScale: 0.4 },
    ]

    const finalSummaries = []
    let allCleared = true

    for (const cfg of testConfigs) {
      const fpsMaze = createSingleLaneCorridorMaze(8, `fps-${cfg.fps}-${cfg.timeScale}`)
      const startW = gridToWorld(1, 1, fpsMaze)
      const pA = gridToWorld(1, 3, fpsMaze)
      const pB = gridToWorld(1, 5, fpsMaze)
      const endW = gridToWorld(1, 6, fpsMaze)

      addPropCollider(fpsMaze, {
        id: 'dyn-crate-1',
        propType: 'crate',
        kind: 'obb',
        cx: pA.x,
        cz: pA.z - 0.1,
        halfW: 0.46,
        halfD: 0.46,
      })
      addPropCollider(fpsMaze, {
        id: 'dyn-crate-2',
        propType: 'crate',
        kind: 'obb',
        cx: pB.x,
        cz: pB.z + 0.25,
        halfW: 0.46,
        halfD: 0.46,
      })

      const agent = new EnemyAgent(`phantom-${cfg.fps}`, {
        maze: fpsMaze,
        type: ENEMY_TYPES.REVENANT,
        spawnCell: { row: 1, col: 1 },
      })
      agent.setPosition(startW.x, 0, startW.z, 0)
      agent.state = ENEMY_STATES.CHASE
      agent._navigateToCell({ row: 1, col: 6 }, null, { x: endW.x, z: endW.z })

      // Simulate 6.5 seconds of effective traversal time
      const effectiveDuration = 6.5
      const stepDt = (1 / cfg.fps) * cfg.timeScale
      const totalSteps = Math.ceil(effectiveDuration / stepDt)

      for (let step = 0; step < totalSteps; step += 1) {
        agent._moveAlongPath(agent.config.chaseSpeed, stepDt)
        if (agent._needsImmediateRepath) {
          agent._needsImmediateRepath = false
          agent._navigateToCell({ row: 1, col: 6 }, null, { x: endW.x, z: endW.z })
        }
        if (Math.hypot(agent.worldPos.x - endW.x, agent.worldPos.z - endW.z) < 0.55) break
      }

      const finalDist = Math.hypot(agent.worldPos.x - endW.x, agent.worldPos.z - endW.z)
      if (finalDist > 0.85) allCleared = false
      finalSummaries.push(`${cfg.label}:dist=${finalDist.toFixed(2)}m`)
      agent.dispose()
    }

    recordResult(
      allCleared,
      '04-FPS-01: Phantom achieves consistent obstacle clearance across 30/60/120/144/240 FPS and 0.4x Time Fragment slow motion',
      finalSummaries.join(' | ')
    )

    // Test pure local steering (_moveAlongPath with a direct obstructed waypoint) at 240 FPS + 0.4x slow-mo
    // where per-frame stepDist is (3.65 * (1/240) * 0.4) = 0.00608m (< old 0.01m cutoff!)
    const microStepMaze = createSingleLaneCorridorMaze(7, 'fps-micro')
    const msStart = gridToWorld(1, 1, microStepMaze)
    const msProp = gridToWorld(1, 3, microStepMaze)
    const msEnd = gridToWorld(1, 5, microStepMaze)

    addPropCollider(microStepMaze, {
      id: 'unexpected-prop',
      propType: 'barrel_cluster',
      kind: 'circle',
      cx: msProp.x,
      cz: msProp.z - 0.15,
      radius: 0.48,
    })

    const microAgent = new EnemyAgent('phantom-micro', {
      maze: microStepMaze,
      type: ENEMY_TYPES.REVENANT,
      spawnCell: { row: 1, col: 1 },
    })
    microAgent.setPosition(msStart.x, 0, msStart.z, 0)
    microAgent.state = ENEMY_STATES.CHASE
    microAgent.currentPathWaypoints = [{ x: msEnd.x, z: msEnd.z }]
    microAgent.currentPathIndex = 0

    const microDt = (1 / 240) * 0.4 // stepDist = 0.00608m < 0.01m!
    let immediateRepathSpamCount = 0
    for (let step = 0; step < 3400; step += 1) {
      microAgent._moveAlongPath(microAgent.config.chaseSpeed, microDt)
      if (microAgent._needsImmediateRepath) {
        immediateRepathSpamCount += 1
        microAgent._needsImmediateRepath = false
      }
      if (Math.hypot(microAgent.worldPos.x - msEnd.x, microAgent.worldPos.z - msEnd.z) < 0.65) {
        break
      }
    }

    const microDist = Math.hypot(microAgent.worldPos.x - msEnd.x, microAgent.worldPos.z - msEnd.z)
    recordResult(
      microDist < 0.85 && immediateRepathSpamCount === 0,
      '04-FPS-02: Local steering clears obstacle at 240 FPS + 0.4x slow-motion (stepDist=0.006m) without premature repath erasure',
      `finalDist=${microDist.toFixed(2)}m, repathCount=${immediateRepathSpamCount}`
    )
    microAgent.dispose()
  }

  // ============================================================================
  // SECTION 5: GENERATED MAZES, LEVEL PROGRESSION & ARCHETYPE REGRESSION GUARD
  // ============================================================================
  console.log('\n--- Section 5: Generated Mazes & Archetype Identity Regression Protection ---')
  {
    const seedConfigs = [
      { level: 11, seed: 42 },
      { level: 11, seed: 101 },
      { level: 13, seed: 303 },
      { level: 15, seed: 505 },
    ]

    let allSeedsNavigated = true
    const seedSummaries = []

    for (const sc of seedConfigs) {
      const maze = generateMaze({ seed: sc.seed, level: sc.level })
      const engine = createRealEngine(maze)
      maze.propColliders = engine._propCollisionIndex

      const startCell = maze.start
      const exitCell = maze.exit
      const gridPathRes = findShortestPath(maze.grid, startCell, exitCell)
      const gridPath = gridPathRes?.path || []
      if (!gridPathRes?.found || gridPath.length < 3) {
        allSeedsNavigated = false
        seedSummaries.push(`L${sc.level}_S${sc.seed}:noGridPath`)
        engine.dispose()
        continue
      }

      const targetGridNode = gridPath[Math.min(5, gridPath.length - 1)]
      const startW = gridToWorld(startCell.row, startCell.col, maze)
      const targetW = gridToWorld(targetGridNode.row, targetGridNode.col, maze)

      const phantom = new EnemyAgent(`phantom-seed-${sc.seed}`, {
        maze,
        type: ENEMY_TYPES.REVENANT,
        spawnCell: startCell,
      })
      phantom.setPosition(startW.x, 0, startW.z, 0)
      phantom.state = ENEMY_STATES.PATROL
      phantom._navigateToCell(targetGridNode)

      const initialDist = Math.hypot(
        phantom.worldPos.x - targetW.x,
        phantom.worldPos.z - targetW.z
      )

      const dt = 1 / 60
      for (let step = 0; step < 900; step += 1) {
        phantom._moveAlongPath(phantom.config.patrolSpeed, dt)
        if (phantom._needsImmediateRepath) {
          phantom._needsImmediateRepath = false
          phantom._navigateToCell(targetGridNode)
        }
        if (phantom.currentPathIndex >= phantom.currentPathWaypoints.length) break
      }

      const finalDist = Math.hypot(
        phantom.worldPos.x - targetW.x,
        phantom.worldPos.z - targetW.z
      )
      const progressed = finalDist < 1.35 || finalDist < initialDist * 0.25
      if (!progressed) allSeedsNavigated = false

      const propCount = Array.isArray(engine._placedEnvironmentalProps)
        ? engine._placedEnvironmentalProps.length
        : Array.isArray(maze.environmentalProps)
          ? maze.environmentalProps.length
          : 0
      seedSummaries.push(`L${sc.level}_S${sc.seed}(props=${propCount}):dist=${finalDist.toFixed(2)}m`)

      phantom.dispose()
      engine.dispose()
    }

    recordResult(
      allSeedsNavigated,
      '05-GEN-01: Phantom reliably navigates across real procedural mazes with generated environmental props across multiple seeds/levels',
      seedSummaries.join(' | ')
    )

    // Verify Revenant identity, Wraith, and Phantom base configs remain intact
    const testMaze = { ...createCorridorMaze(6, 3, 'identity-guard'), level: 1 }
    const revenantId = new EnemyAgent('id-revenant', {
      maze: testMaze,
      level: 1,
      type: ENEMY_TYPES.REVENANT,
      spawnCell: { row: 1, col: 1 },
    })
    const wraithId = new EnemyAgent('id-wraith', {
      maze: testMaze,
      level: 1,
      type: ENEMY_TYPES.WRAITH,
      spawnCell: { row: 1, col: 2 },
    })
    const phantomId = new EnemyAgent('id-phantom', {
      maze: testMaze,
      level: 1,
      type: ENEMY_TYPES.PHANTOM,
      spawnCell: { row: 1, col: 3 },
    })

    const revenantOk =
      revenantId.config.type === ENEMY_TYPES.REVENANT &&
      revenantId.config.radius === 0.64 &&
      revenantId.config.patrolSpeed === 1.85 &&
      revenantId.config.investigateSpeed === 2.55 &&
      revenantId.config.chaseSpeed === 3.65 &&
      revenantId.config.attackDamage === 40 &&
      revenantId.config.attackRange === 2.05

    const wraithOk =
      wraithId.config.type === ENEMY_TYPES.WRAITH &&
      wraithId.config.radius === 0.55 &&
      wraithId.config.chaseSpeed === 5.15

    const phantomOk =
      phantomId.config.type === ENEMY_TYPES.PHANTOM &&
      phantomId.config.radius === 0.5 &&
      phantomId.config.chaseSpeed === 4.75

    recordResult(
      revenantOk && wraithOk && phantomOk,
      '05-GEN-02: Revenant identity (0.64m radius, 1.85/2.55/3.65 speeds, 40 dmg, 2.05m attackRange) and Wraith/Phantom configs preserved',
      `Revenant=${revenantOk}, Wraith=${wraithOk}, Phantom=${phantomOk}`
    )

    revenantId.dispose()
    wraithId.dispose()
    phantomId.dispose()
  }

  console.log('\n================================================================================')
  console.log(
    `MAZE-REVENANT-NAVIGATION-001 SUMMARY: ${passed} passed, ${failed} failed (Total: ${passed + failed})`
  )
  console.log('================================================================================')

  assert.equal(failed, 0, `Expected 0 failed tests in testRevenantNavigation001, got ${failed}`)
}

runTests()
