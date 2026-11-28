/**
 * MAZE-HAZARD-WALL-001 — Side Wall Collapse Expanded Footprint & Physical Aftermath Verification
 *
 * Verifies expanded collapsed debris width & forward projection across the corridor tile,
 * left/right wall symmetry, all 4 cardinal orientations (N/S/E/W), 1-tile & 2-tile corridors,
 * visual-to-multi-OBB collider alignment, zero exploit gaps, opposite-lane traversability,
 * preserved warning/damage/timing, clearing behavior, determinism, and coexistence.
 */

import assert from 'node:assert/strict'
import * as THREE from 'three'
import { CELL_TYPES } from '../generation/mazeConfig.js'
import {
  HAZARD_TYPES,
  placeHazardsWithReport,
} from '../generation/hazardPlacement.js'
import { generateMaze } from '../generation/mazeGenerator.js'
import { CELL_SIZE, PLAYER_RADIUS, gridToWorld } from '../world/worldCoords.js'
import { moveWithSubsteps, resolveGridCollision } from '../world/gridCollision.js'
import {
  buildPropCollisionIndex,
  getDynamicCollider,
  validateHazardColliderPlacement,
} from '../world/propCollision.js'
import { HAZARD_CONFIG, HAZARD_STATES, HazardAgent } from './HazardAgent.js'
import { HazardManager } from './HazardManager.js'
import { buildMazeMeshes, disposeMazeGroup } from './buildMazeMeshes.js'
import { MazeSceneEngine } from './MazeSceneEngine.js'
import { updateHazardVisualState } from './buildHazards.js'

const W = CELL_TYPES.WALL
const P = CELL_TYPES.PATH

function createHeadlessEngine(config = {}) {
  const mockCanvasHost = {
    appendChild: () => {},
    removeChild: () => {},
    clientWidth: 640,
    clientHeight: 480,
  }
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
  return new MazeSceneEngine(mockCanvasHost, {
    createRenderer: () => mockRenderer,
    skipSpawnSequence: true,
    ...config,
  })
}

function makeMaze(id, grid, start, exit) {
  return {
    id,
    seed: 91001,
    level: 26,
    rows: grid.length,
    cols: grid[0].length,
    grid,
    start,
    exit,
  }
}

function isPointInsideObb(px, pz, col, tolerance = 0.04) {
  const dx = px - col.cx
  const dz = pz - col.cz
  const cos = Math.cos(col.yaw || 0)
  const sin = Math.sin(col.yaw || 0)
  const lx = dx * cos - dz * sin
  const lz = dx * sin + dz * cos
  return Math.abs(lx) <= col.halfW + tolerance && Math.abs(lz) <= col.halfD + tolerance
}

function isPointInsideAnyCollider(px, pz, colliders, tolerance = 0.04) {
  for (let i = 0; i < colliders.length; i += 1) {
    if (isPointInsideObb(px, pz, colliders[i], tolerance)) return true
  }
  return false
}

function measureLocalFootprintFromMeshes(hazard) {
  const mesh = hazard.getMesh()
  const ud = mesh.userData
  ud.wallMountGroup.updateMatrixWorld(true)
  const invMat = new THREE.Matrix4().copy(ud.wallMountGroup.matrixWorld).invert()
  const box = new THREE.Box3()
  let minX = Infinity
  let maxX = -Infinity
  let minY = Infinity
  let maxY = -Infinity
  let minZ = Infinity
  let maxZ = -Infinity
  const pieceBoxes = []
  const allMeshes = [...ud.slabMeshes, ...ud.wallRubbleMeshes]
  for (let i = 0; i < allMeshes.length; i += 1) {
    box.setFromObject(allMeshes[i]).applyMatrix4(invMat)
    minX = Math.min(minX, box.min.x)
    maxX = Math.max(maxX, box.max.x)
    minY = Math.min(minY, box.min.y)
    maxY = Math.max(maxY, box.max.y)
    minZ = Math.min(minZ, box.min.z)
    maxZ = Math.max(maxZ, box.max.z)
    pieceBoxes.push(box.clone())
  }
  return {
    wallZ: ud.wallZ,
    pieceCount: allMeshes.length,
    minX,
    maxX,
    minY,
    maxY,
    minZ,
    maxZ,
    width: maxX - minX,
    forwardProjection: maxZ - ud.wallZ,
    pieceBoxes,
  }
}

console.log('--- RUNNING MAZE-HAZARD-WALL-001 EXPANDED WALL COLLAPSE TESTS ---')

// ============================================================================
// Test 1: Left-Side ('west') & Right-Side ('east') Symmetry, Expanded Width,
//         Forward Projection, OBB Coverage, Zero Exploit Gaps & Passable Lane
// ============================================================================
console.log('Test 1: Left/Right Symmetry, Expanded Width/Projection, Visual-Collider Fit & Traversal')
{
  const nsGrid = [
    [W, W, W, W, W],
    [W, W, P, W, W],
    [W, W, P, W, W],
    [W, W, P, W, W],
    [W, W, P, W, W],
    [W, W, P, W, W],
    [W, W, W, W, W],
  ]
  const nsMaze = makeMaze('ns-wall-001', nsGrid, { row: 5, col: 2 }, { row: 1, col: 2 })
  const cell32 = gridToWorld(3, 2, nsMaze)
  const metricsBySide = {}

  for (const [sideLabel, wallSide, wallCol, safeLaneOffsetX] of [
    ['left-side', 'west', 1, +1.12],
    ['right-side', 'east', 3, -1.12],
  ]) {
    const eng = createHeadlessEngine({ enemies: { autoSpawn: false } })
    eng.setMaze(nsMaze)
    eng.cancelSpawnSequence()
    eng.hazardManager.clear()
    eng.hidingSpotManager?.clear?.()
    for (const c of eng._propCollisionIndex?.colliders || []) {
      if (c && !c.isDynamic) c.enabled = false
    }

    const haz = eng.hazardManager.addHazard({
      id: `wall001-${wallSide}`,
      type: HAZARD_TYPES.WALL_COLLAPSE,
      row: 3,
      col: 2,
      wallSide,
      wallRow: 3,
      wallCol,
    })
    assert.ok(haz, `Spawns ${sideLabel} wall_collapse hazard`)
    eng.stepFrame(0.016, { render: false })

    // Verify dormant state matches intact veneer & colliders disabled
    assert.equal(haz.getState(), HAZARD_STATES.DORMANT)
    const dormantCols = haz.getColliderSpecs().map((s) => getDynamicCollider(eng._propCollisionIndex, s.id))
    assert.equal(dormantCols.length, 3, `${sideLabel} registers 3 aftermath OBB sub-colliders`)
    assert.ok(dormantCols.every((c) => c && c.enabled === false), `${sideLabel} aftermath colliders disabled while dormant`)

    // Trigger collapse and complete full cycle from safe lane
    const danger = haz.getDangerArea()
    eng.setPlayerWorldPosition(danger.center.x, 0, danger.center.z, { immediate: true })
    eng.stepFrame(0.05, { render: false })
    assert.equal(haz.getState(), HAZARD_STATES.WARNING, `${sideLabel} enters WARNING`)

    eng.setPlayerWorldPosition(cell32.x + safeLaneOffsetX, 0, cell32.z + CELL_SIZE, { immediate: true })
    eng.stepFrame(haz.config.warningDuration + 0.08, { render: false })
    assert.equal(haz.getState(), HAZARD_STATES.ACTIVE, `${sideLabel} enters ACTIVE`)
    eng.stepFrame(haz.config.activeDuration + 0.1, { render: false })
    assert.equal(haz.getState(), HAZARD_STATES.DISABLED)
    assert.equal(haz.isPermanentlyCollapsed, true)
    assert.equal(eng.health, 100, `${sideLabel} opposite lane takes 0 damage`)

    // All 3 OBBs active and accepted by HazardManager
    const activeCols = haz.getColliderSpecs().map((s) => getDynamicCollider(eng._propCollisionIndex, s.id))
    assert.ok(activeCols.every((c) => c && c.enabled === true), `${sideLabel} all 3 aftermath OBBs active`)

    // Measure local visual debris metrics
    const m = measureLocalFootprintFromMeshes(haz)
    metricsBySide[wallSide] = m
    assert.ok(m.pieceCount >= 24, `${sideLabel} spawns rich debris field (${m.pieceCount} pieces)`)
    assert.ok(m.width >= 3.05, `${sideLabel} spans substantially across wall bay (width=${m.width.toFixed(2)}m)`)
    assert.ok(m.forwardProjection >= 2.1, `${sideLabel} projects well forward into corridor (depth=${m.forwardProjection.toFixed(2)}m)`)
    assert.ok(m.minY >= -0.005, `${sideLabel} zero pieces clip floor (minY=${m.minY.toFixed(4)})`)
    assert.ok(m.minZ >= m.wallZ - 0.005, `${sideLabel} zero pieces clip wall (minZ=${m.minZ.toFixed(4)})`)

    // Check every visual piece's world footprint corners are contained inside the 3-OBB cluster
    const ud = haz.getMesh().userData
    const worldBox = new THREE.Box3()
    for (const meshObj of [...ud.slabMeshes, ...ud.wallRubbleMeshes]) {
      worldBox.setFromObject(meshObj)
      const cx = (worldBox.min.x + worldBox.max.x) * 0.5
      const cz = (worldBox.min.z + worldBox.max.z) * 0.5
      assert.ok(
        isPointInsideAnyCollider(cx, cz, activeCols, 0.06),
        `${sideLabel} visual piece center (${cx.toFixed(2)}, ${cz.toFixed(2)}) covered by OBB cluster`
      )
      for (const [kx, kz] of [
        [worldBox.min.x, worldBox.min.z],
        [worldBox.max.x, worldBox.min.z],
        [worldBox.min.x, worldBox.max.z],
        [worldBox.max.x, worldBox.max.z],
      ]) {
        assert.ok(
          isPointInsideAnyCollider(kx, kz, activeCols, 0.08),
          `${sideLabel} visual piece corner (${kx.toFixed(2)}, ${kz.toFixed(2)}) aligns with OBB cluster`
        )
      }
    }

    // Zero exploit gaps: probe walking through multiple Z-bands & X-bands across collapsed zone
    const dirSign = wallSide === 'west' ? -1 : 1
    for (const depthFromWall of [0.55, 1.15, 1.75]) {
      const targetX = cell32.x + dirSign * (CELL_SIZE * 0.5 - depthFromWall)
      const walkAcross = moveWithSubsteps(
        targetX,
        cell32.z + CELL_SIZE,
        0,
        -CELL_SIZE * 2,
        nsMaze,
        { radius: PLAYER_RADIUS, propColliders: eng._propCollisionIndex }
      )
      assert.ok(
        walkAcross.hitProp === true && walkAcross.z > cell32.z + 0.5,
        `${sideLabel} blocks traversal at wall+${depthFromWall.toFixed(2)}m (z=${walkAcross.z.toFixed(2)})`
      )
    }

    // Also test squeezing laterally from safe opposite lane into collapsed zone
    const pushIntoDebris = moveWithSubsteps(
      cell32.x + safeLaneOffsetX,
      cell32.z,
      -safeLaneOffsetX * 1.4,
      0,
      nsMaze,
      { radius: PLAYER_RADIUS, propColliders: eng._propCollisionIndex }
    )
    assert.equal(pushIntoDebris.hitProp, true, `${sideLabel} lateral push into forward debris collides solidly`)

    // Unaffected far corridor lane passes freely from south cell to north cell
    const oppPass = moveWithSubsteps(
      cell32.x + safeLaneOffsetX,
      cell32.z + CELL_SIZE,
      0,
      -CELL_SIZE * 2,
      nsMaze,
      { radius: PLAYER_RADIUS, propColliders: eng._propCollisionIndex }
    )
    assert.ok(
      oppPass.hitProp === false && Math.abs(oppPass.z - (cell32.z - CELL_SIZE)) < 0.05,
      `${sideLabel} opposite lane remains freely passable`
    )

    // Verify Clear Fallen Masonry works from multiple angles around expanded pile
    eng.setPlayerWorldPosition(cell32.x + safeLaneOffsetX, 0, cell32.z + 0.7, { immediate: true })
    eng.stepFrame(0.02, { render: false })
    const prompt = eng.getNearbyInteractable()
    assert.ok(
      prompt && prompt.type === HAZARD_TYPES.WALL_COLLAPSE && prompt.label === 'Clear Fallen Masonry',
      `${sideLabel} exposes Clear Fallen Masonry prompt beside expanded pile`
    )
    const clearRes = eng.handlePrimaryAction()
    assert.equal(clearRes?.handled, true)
    assert.equal(clearRes?.isClearing, true)
    for (let s = 0; s < 60; s += 1) {
      eng.stepFrame(0.05, { render: false })
    }
    assert.ok(activeCols.every((c) => c.enabled === false), `${sideLabel} clearing disables all 3 OBBs`)

    const nowClear = moveWithSubsteps(
      cell32.x + dirSign * 0.4,
      cell32.z + CELL_SIZE,
      0,
      -CELL_SIZE * 2,
      nsMaze,
      { radius: PLAYER_RADIUS, propColliders: eng._propCollisionIndex }
    )
    assert.equal(nowClear.hitProp, false, `${sideLabel} prior debris zone passable after clearing`)

    eng.dispose()
  }

  // Exact left/right symmetry check
  assert.ok(
    Math.abs(metricsBySide.west.width - metricsBySide.east.width) < 1e-4 &&
      Math.abs(metricsBySide.west.forwardProjection - metricsBySide.east.forwardProjection) < 1e-4,
    'Left-side (west) and right-side (east) collapses have identical expanded footprint dimensions'
  )
}

// ============================================================================
// Test 2: All 4 Cardinal Orientations (North, South, West, East)
// ============================================================================
console.log('Test 2: All 4 Cardinal Orientations (N/S/E/W) World-Space Projection & Containment')
{
  const crossGrid = Array.from({ length: 7 }, () => Array(7).fill(W))
  for (let i = 1; i <= 5; i += 1) {
    crossGrid[i][3] = P
    crossGrid[3][i] = P
  }
  const crossMaze = makeMaze('cross-wall-001', crossGrid, { row: 5, col: 3 }, { row: 1, col: 3 })

  for (const [wallSide, row, col, wallRow, wallCol, expDx, expDz] of [
    ['north', 1, 3, 0, 3, 0, 1],
    ['south', 5, 3, 6, 3, 0, -1],
    ['west', 3, 1, 3, 0, 1, 0],
    ['east', 3, 5, 3, 6, -1, 0],
  ]) {
    const index = buildPropCollisionIndex(crossMaze, [], { allowEmpty: true })
    const mgr = new HazardManager(null)
    mgr.setMaze(crossMaze, { hazards: [] })
    const haz = mgr.addHazard({
      id: `cardinal-${wallSide}`,
      type: HAZARD_TYPES.WALL_COLLAPSE,
      row,
      col,
      wallSide,
      wallRow,
      wallCol,
    })
    haz.state = HAZARD_STATES.DISABLED
    haz.isPermanentlyCollapsed = true
    haz.isDisabled = true
    haz._syncColliderStates(1)
    const syncRes = mgr.syncCollidersToIndex(index, crossMaze)
    assert.equal(syncRes.rejectedIds, null, `${wallSide} all 3 aftermath OBBs accepted`)

    const cellWorld = gridToWorld(row, col, crossMaze)
    const cols = haz.getColliderSpecs().map((s) => getDynamicCollider(index, s.id))
    assert.equal(cols.length, 3)

    // Verify debris projects > 2.1m in exact inward cardinal direction (expDx, expDz)
    const mesh = haz.getMesh()
    updateHazardVisualState(mesh, 'disabled', 1.0)
    mesh.updateMatrixWorld(true)
    const box = new THREE.Box3()
    let maxForwardReach = -Infinity
    for (const part of [...mesh.userData.slabMeshes, ...mesh.userData.wallRubbleMeshes]) {
      box.setFromObject(part)
      const cx = (box.min.x + box.max.x) * 0.5
      const cz = (box.min.z + box.max.z) * 0.5
      assert.ok(isPointInsideAnyCollider(cx, cz, cols, 0.06), `${wallSide} world piece aligned with rotated OBBs`)
      if (expDx > 0) maxForwardReach = Math.max(maxForwardReach, box.max.x - (cellWorld.x - CELL_SIZE * 0.5))
      if (expDx < 0) maxForwardReach = Math.max(maxForwardReach, (cellWorld.x + CELL_SIZE * 0.5) - box.min.x)
      if (expDz > 0) maxForwardReach = Math.max(maxForwardReach, box.max.z - (cellWorld.z - CELL_SIZE * 0.5))
      if (expDz < 0) maxForwardReach = Math.max(maxForwardReach, (cellWorld.z + CELL_SIZE * 0.5) - box.min.z)
    }
    assert.ok(
      maxForwardReach >= 2.1,
      `${wallSide} world-space forward projection >= 2.10m (got ${maxForwardReach.toFixed(2)}m)`
    )

    // Verify center & forward corridor point inside tile blocks player, while far opposite lane passes
    const midBlocked = resolveGridCollision(
      cellWorld.x - expDx * 0.2,
      cellWorld.z - expDz * 0.2,
      crossMaze,
      { radius: PLAYER_RADIUS, propColliders: index }
    )
    assert.equal(midBlocked.hitProp, true, `${wallSide} center-corridor debris blocks player`)

    const farSafe = resolveGridCollision(
      cellWorld.x + expDx * 1.12,
      cellWorld.z + expDz * 1.12,
      crossMaze,
      { radius: PLAYER_RADIUS, propColliders: index }
    )
    assert.equal(farSafe.hitProp, false, `${wallSide} far lane remains navigable`)

    mgr.dispose()
  }
}

// ============================================================================
// Test 3: 2-Tile-Wide Corridor & Multi-Topology Validation
// ============================================================================
console.log('Test 3: 2-Tile-Wide Corridor & Multi-Topology Clearance Validation')
{
  const twoWideGrid = [
    [W, W, W, W, W, W],
    [W, P, P, P, P, W],
    [W, P, P, P, P, W],
    [W, W, W, W, W, W],
  ]
  const twoWideMaze = makeMaze('two-wide-001', twoWideGrid, { row: 1, col: 1 }, { row: 2, col: 4 })
  for (const [label, wallSide, row, col] of [
    ['2-wide north wall', 'north', 1, 2],
    ['2-wide south wall', 'south', 2, 2],
  ]) {
    const index = buildPropCollisionIndex(twoWideMaze, [], { allowEmpty: true })
    const mgr = new HazardManager(null)
    mgr.setMaze(twoWideMaze, { hazards: [] })
    const haz = mgr.addHazard({
      id: `tw-${wallSide}`,
      type: HAZARD_TYPES.WALL_COLLAPSE,
      row,
      col,
      wallSide,
    })
    haz.state = HAZARD_STATES.DISABLED
    haz.isPermanentlyCollapsed = true
    haz.isDisabled = true
    haz._syncColliderStates(1)
    const syncRes = mgr.syncCollidersToIndex(index, twoWideMaze)
    assert.equal(syncRes.rejectedIds, null, `${label}: all 3 OBBs accepted without rejection`)

    // Player walks through adjacent lane/tile across the 8m wide corridor cleanly
    const adjCell = gridToWorld(row === 1 ? 2 : 1, col, twoWideMaze)
    const walkOtherTile = moveWithSubsteps(
      adjCell.x - 2.0,
      adjCell.z,
      4.0,
      0,
      twoWideMaze,
      { radius: PLAYER_RADIUS, propColliders: index }
    )
    assert.equal(walkOtherTile.hitProp, false, `${label}: neighboring corridor tile completely open`)
    mgr.dispose()
  }

  // Multi-topology 1-tile check (straight, L-corner, T-junction, dead-end)
  const topoGrid = [
    [W, W, W, W, W, W, W],
    [W, P, P, P, P, P, W],
    [W, P, W, P, W, P, W],
    [W, P, P, P, W, P, W],
    [W, W, W, P, W, W, W],
    [W, W, W, W, W, W, W],
  ]
  const topoMaze = makeMaze('topo-wall-001', topoGrid, { row: 4, col: 3 }, { row: 1, col: 1 })
  for (const [label, r, c] of [
    ['EW straight', 1, 2],
    ['NS straight', 2, 1],
    ['L-corner', 1, 1],
    ['T-junction', 3, 3],
    ['Dead-end side wall', 3, 5],
  ]) {
    const agent = new HazardAgent(
      { id: `topo-${r}-${c}`, type: HAZARD_TYPES.WALL_COLLAPSE, row: r, col: c },
      topoMaze
    )
    const specs = agent.getColliderSpecs()
    assert.equal(specs.length, 3, `${label}: emits 3 aftermath OBBs`)
    for (const s of specs) {
      const check = validateHazardColliderPlacement(topoMaze, s, { radius: PLAYER_RADIUS })
      assert.equal(check.valid, true, `${label} OBB ${s.id} valid (reason=${check.reason}, clearance=${check.clearance?.toFixed(2)})`)
    }
    agent.dispose()
  }
}

// ============================================================================
// Test 4: Preserved Gameplay Timing/Damage, Determinism & Coexistence
// ============================================================================
console.log('Test 4: Preserved Timing/Damage, Determinism & Procedural Maze Coexistence')
{
  const cfg = HAZARD_CONFIG[HAZARD_TYPES.WALL_COLLAPSE]
  assert.equal(cfg.warningDuration, 1.4, 'Preserves warningDuration = 1.4s')
  assert.equal(cfg.activeDuration, 0.95, 'Preserves activeDuration = 0.95s')
  assert.equal(cfg.damage, 35, 'Preserves damage = 35')

  // Determinism across repeated runs & coexistence on procedural mazes
  for (const seed of [314159, 771234]) {
    const mazeA = generateMaze({ difficulty: 'hard', seed, level: 26 })
    const mazeB = generateMaze({ difficulty: 'hard', seed, level: 26 })
    const resA = placeHazardsWithReport(mazeA)
    const resB = placeHazardsWithReport(mazeB)
    assert.deepEqual(resA.hazards, resB.hazards, `Seed ${seed}: deterministic hazard specs`)

    const wcSpecs = resA.hazards.filter((h) => h.type === HAZARD_TYPES.WALL_COLLAPSE)
    assert.ok(wcSpecs.length >= 1, `Seed ${seed}: spawns at least one wall_collapse hazard`)

    const mgr = new HazardManager(null)
    const index = buildPropCollisionIndex(mazeA, [], { allowEmpty: true })
    mgr.setMaze(mazeA, { hazards: resA.hazards })
    for (const hz of mgr.getHazards()) {
      if (hz.type === HAZARD_TYPES.WALL_COLLAPSE) {
        hz.state = HAZARD_STATES.DISABLED
        hz.isPermanentlyCollapsed = true
        hz.isDisabled = true
        hz._syncColliderStates(1)
      }
    }
    const syncRes = mgr.syncCollidersToIndex(index, mazeA)
    assert.equal(syncRes.rejectedIds, null, `Seed ${seed}: zero rejected hazard colliders in procedural maze`)

    const built = buildMazeMeshes(mazeA, { hazards: resA.hazards })
    assert.ok(built.userData?.wallCollapseDecoysGroup, `Seed ${seed}: decoys remain intact`)
    disposeMazeGroup(built)
    mgr.dispose()
  }
}

console.log('✓ MAZE-HAZARD-WALL-001 expanded side wall collapse footprint & aftermath collision verified')
