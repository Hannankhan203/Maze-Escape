import { createRng, shuffleWithRng } from '../../utils/rng.js'
import {
  COLLECTIBLE_CONFIG,
  COLLECTIBLE_TYPES,
  KEYCARD_COLLECTIBLE_TYPE,
} from '../mechanics/collectiblesConfig.js'
import {
  allocateCollectibleQuantitiesForLevel,
  normalizeLevel,
  selectCollectibleCategoriesForLevel,
} from '../mechanics/levelProgression.js'
import { CELL_TYPES } from './mazeConfig.js'
import { exploreReachableCells } from './pathfinder.js'
import { placeHazards } from './hazardPlacement.js'
import { placeKeycards } from './keycardPlacement.js'
import { sortCandidatesByPreference } from './placementPreferences.js'
import {
  areCellsDirectlyOpen,
  getHazardFootprint,
  getHidingSpotFootprint,
  isCorridorSealingHazardType,
} from './placementCoexistence.js'
import {
  FLARE_AMMO_PICKUP_REWARD,
  resolveFlareAmmoSpawnPlan,
} from '../mechanics/flareGunConfig.js'
import { PLAYER_RADIUS, gridToWorld } from '../world/worldCoords.js'

export const STANDARD_COLLECTIBLE_SPAWN_COUNTS = {
  [COLLECTIBLE_TYPES.HEALTH_CAPSULE]: 2,
  [COLLECTIBLE_TYPES.ENERGY_CELL]: 2,
  [COLLECTIBLE_TYPES.ECHO_REVEAL]: 1,
  [COLLECTIBLE_TYPES.SPECTRAL_COMPASS]: 1,
  [COLLECTIBLE_TYPES.PHANTOM_VEIL]: 2,
  [COLLECTIBLE_TYPES.WARDING_CHARM]: 1,
  [COLLECTIBLE_TYPES.TIME_FRAGMENT]: 1,
  [COLLECTIBLE_TYPES.WATCHERS_EYE]: 1,
  [COLLECTIBLE_TYPES.ECHO_PULSE]: 1,
  [COLLECTIBLE_TYPES.SPIRIT_LANTERN]: 1,
  [COLLECTIBLE_TYPES.SOUL_SHARDS]: 10,
}

const CANONICAL_ITEM_ORDER = Object.freeze([
  COLLECTIBLE_TYPES.ECHO_REVEAL,
  COLLECTIBLE_TYPES.HEALTH_CAPSULE,
  COLLECTIBLE_TYPES.ENERGY_CELL,
  COLLECTIBLE_TYPES.SPECTRAL_COMPASS,
  COLLECTIBLE_TYPES.PHANTOM_VEIL,
  COLLECTIBLE_TYPES.WARDING_CHARM,
  COLLECTIBLE_TYPES.TIME_FRAGMENT,
  COLLECTIBLE_TYPES.WATCHERS_EYE,
  COLLECTIBLE_TYPES.ECHO_PULSE,
  COLLECTIBLE_TYPES.SPIRIT_LANTERN,
  COLLECTIBLE_TYPES.SOUL_SHARDS,
])

function parseKey(key) {
  const [rowStr, colStr] = key.split(',')
  return { row: Number(rowStr), col: Number(colStr) }
}

/**
 * Builds wave-ordered item slots strictly from the requested per-category counts.
 * Wave 0 allocates 1 instance of every requested non-shard item category (and 1 shard)
 * before Waves 1+ allocate extra duplicates/shards, ensuring fair coverage under tight
 * constraints while NEVER substituting unselected categories.
 */
function buildWaveOrderedItemTypes(itemQuantities, categoryOrder = CANONICAL_ITEM_ORDER) {
  const types = []
  if (!itemQuantities || typeof itemQuantities !== 'object') {
    return types
  }

  const normalizedCounts = {}
  const orderedCategories = []
  const seen = new Set()

  for (let i = 0; i < categoryOrder.length; i += 1) {
    const type = categoryOrder[i]
    if (!type || type === KEYCARD_COLLECTIBLE_TYPE || seen.has(type)) continue
    seen.add(type)
    const count = Math.max(0, Math.floor(itemQuantities[type] || 0))
    if (count > 0) {
      normalizedCounts[type] = count
      orderedCategories.push(type)
    }
  }

  for (const type of Object.keys(itemQuantities)) {
    if (!type || type === KEYCARD_COLLECTIBLE_TYPE || seen.has(type)) continue
    seen.add(type)
    const count = Math.max(0, Math.floor(itemQuantities[type] || 0))
    if (count > 0) {
      normalizedCounts[type] = count
      orderedCategories.push(type)
    }
  }

  // Prioritize non-shard active categories ahead of Soul Shards inside Wave 0
  // so every utility/survival category is represented first when candidates are scarce.
  const shardIdx = orderedCategories.indexOf(COLLECTIBLE_TYPES.SOUL_SHARDS)
  if (shardIdx !== -1) {
    orderedCategories.splice(shardIdx, 1)
    orderedCategories.push(COLLECTIBLE_TYPES.SOUL_SHARDS)
  }

  let maxCount = 0
  for (let i = 0; i < orderedCategories.length; i += 1) {
    const count = normalizedCounts[orderedCategories[i]] || 0
    if (count > maxCount) maxCount = count
  }

  for (let wave = 0; wave < maxCount; wave += 1) {
    for (let i = 0; i < orderedCategories.length; i += 1) {
      const type = orderedCategories[i]
      if (wave < (normalizedCounts[type] || 0)) {
        types.push(type)
      }
    }
  }

  return types
}

function buildShortfallReport({
  requestedByCategory,
  placedByCategory,
  selectedCategories,
  unselectedOptionalCategories,
  candidateCellCount,
  failureReason = 'insufficient_candidate_cells',
  failureReasonByCategory = {},
  preferencesByCategory = {},
}) {
  const missingByCategory = {}
  const missingSelectedCategories = []
  const failures = []
  let requestedTotal = 0
  let placedTotal = 0
  let missingTotal = 0

  for (const category of Object.keys(requestedByCategory)) {
    const requested = requestedByCategory[category] || 0
    const placed = placedByCategory[category] || 0
    const missing = Math.max(0, requested - placed)
    requestedTotal += requested
    placedTotal += placed
    missingByCategory[category] = missing
    if (missing > 0) {
      missingTotal += missing
      missingSelectedCategories.push(category)
      failures.push({
        category,
        requested,
        placed,
        missing,
        reason: failureReasonByCategory[category] || failureReason,
      })
    }
  }

  const unselectedSet = new Set(unselectedOptionalCategories || [])
  let unselectedSpawnCount = 0
  for (const category of Object.keys(placedByCategory)) {
    if (unselectedSet.has(category) && placedByCategory[category] > 0) {
      unselectedSpawnCount += placedByCategory[category]
    }
  }

  return {
    fullySatisfied: missingTotal === 0 && unselectedSpawnCount === 0,
    selectedCategories: [...selectedCategories],
    unselectedOptionalCategories: [...(unselectedOptionalCategories || [])],
    requestedTotal,
    placedTotal,
    missingTotal,
    requestedByCategory,
    allocatedByCategory: { ...requestedByCategory },
    placedByCategory,
    missingByCategory,
    missingSelectedCategories,
    unselectedSpawnCount,
    candidateCellCount,
    preferencesByCategory,
    failures,
  }
}

/**
 * Places deterministic, non-overlapping survival collectibles and Echo Reveal items
 * on reachable walkable maze tiles while strictly avoiding the start, exit,
 * hazards, and keycards, and returns a structured placement report.
 *
 * Uses separated category selection & level-aware quantity allocation unless an
 * explicit `options.spawnCounts` override is passed. Never silently substitutes
 * unselected optional categories when placement capacity runs short.
 */
export function placeCollectiblesWithReport(maze, options = {}) {
  const safeOptions = options && typeof options === 'object' ? options : {}

  if (!maze?.grid || !maze?.start || !maze?.exit) {
    return {
      items: [],
      coins: [],
      powerUps: [],
      selection: null,
      allocation: null,
      report: buildShortfallReport({
        requestedByCategory: {},
        placedByCategory: {},
        selectedCategories: [],
        unselectedOptionalCategories: [],
        candidateCellCount: 0,
        failureReason: 'invalid_maze_structure',
      }),
    }
  }

  const reachInfo = exploreReachableCells(maze.grid, maze.start)
  const level = normalizeLevel(
    safeOptions.level ?? maze.level ?? maze.currentLevel ?? 1
  )
  const collectibleConfig =
    safeOptions.collectibleConfig ??
    maze.collectibleProgressionConfig ??
    undefined

  let selection = null
  let allocation = null
  let requestedByCategory = {}
  let targetTypes

  if (safeOptions.spawnCounts && typeof safeOptions.spawnCounts === 'object') {
    const selectedItemCategories = CANONICAL_ITEM_ORDER.filter(
      (type) => (safeOptions.spawnCounts[type] || 0) > 0
    )
    for (const type of Object.keys(safeOptions.spawnCounts)) {
      if (
        type !== KEYCARD_COLLECTIBLE_TYPE &&
        !selectedItemCategories.includes(type) &&
        (safeOptions.spawnCounts[type] || 0) > 0
      ) {
        selectedItemCategories.push(type)
      }
    }
    for (const type of selectedItemCategories) {
      requestedByCategory[type] = Math.max(
        0,
        Math.floor(safeOptions.spawnCounts[type] || 0)
      )
    }
    targetTypes = buildWaveOrderedItemTypes(
      requestedByCategory,
      selectedItemCategories
    )
  } else {
    selection =
      safeOptions.collectibleSelection ??
      safeOptions.selection ??
      maze.collectibleSelection ??
      selectCollectibleCategoriesForLevel({
        level,
        baseSeed: maze.baseSeed,
        seed: maze.seed,
        collectibleConfig,
      })

    allocation =
      safeOptions.collectibleAllocation ??
      safeOptions.allocation ??
      maze.collectibleAllocation ??
      allocateCollectibleQuantitiesForLevel({
        level,
        baseSeed: maze.baseSeed,
        seed: maze.seed,
        rows: maze.grid.length,
        cols: maze.grid[0]?.length,
        walkableCount: reachInfo.reachableCount,
        selection,
        collectibleConfig,
      })

    requestedByCategory = { ...(allocation.itemQuantities || {}) }
    targetTypes = buildWaveOrderedItemTypes(
      requestedByCategory,
      selection.selectedItemCategories || CANONICAL_ITEM_ORDER
    )
  }

  const selectedItemCategories = selection
    ? selection.selectedItemCategories
    : Object.keys(requestedByCategory)
  const unselectedOptionalCategories = selection
    ? selection.unselectedOptionalCategories
    : []

  if (!reachInfo.valid || reachInfo.distances.size <= 2) {
    return {
      items: [],
      coins: [],
      powerUps: [],
      selection,
      allocation,
      report: buildShortfallReport({
        requestedByCategory,
        placedByCategory: {},
        selectedCategories: selectedItemCategories,
        unselectedOptionalCategories,
        candidateCellCount: 0,
        failureReason: 'insufficient_reachable_cells',
      }),
    }
  }

  const rngSeed =
    safeOptions.seed !== undefined && safeOptions.seed !== null
      ? `${maze.seed}-collectibles-v2-${safeOptions.seed}`
      : `${maze.seed}-collectibles-v2`
  const rng = createRng(rngSeed)

  const hazardList = Array.isArray(safeOptions.hazards)
    ? safeOptions.hazards
    : Array.isArray(maze?.hazards)
      ? maze.hazards
      : typeof placeHazards === 'function'
        ? placeHazards(maze)
        : []

  const keycardList = Array.isArray(safeOptions.keycards)
    ? safeOptions.keycards
    : Array.isArray(maze?.keycards)
      ? maze.keycards
      : typeof placeKeycards === 'function'
        ? placeKeycards({
            ...maze,
            hazards: hazardList,
            ...(allocation ? { collectibleAllocation: allocation } : {}),
          })
        : []

  const excludedKeys = new Set([
    `${maze.start.row},${maze.start.col}`,
    `${maze.exit.row},${maze.exit.col}`,
  ])

  for (let i = 0; i < hazardList.length; i += 1) {
    const h = hazardList[i]
    if (Number.isInteger(h?.row) && Number.isInteger(h?.col)) {
      excludedKeys.add(`${h.row},${h.col}`)
    }
  }

  for (let i = 0; i < keycardList.length; i += 1) {
    const kc = keycardList[i]
    if (Number.isInteger(kc?.row) && Number.isInteger(kc?.col)) {
      excludedKeys.add(`${kc.row},${kc.col}`)
    }
  }

  const candidates = []
  reachInfo.distances.forEach((dist, key) => {
    if (excludedKeys.has(key)) return
    const { row, col } = parseKey(key)
    if (maze.grid[row]?.[col] !== CELL_TYPES.PATH) return
    if (dist < 2) return
    candidates.push({ key, row, col, dist })
  })

  const explicitPlacements = Array.isArray(safeOptions?.placements) ? safeOptions.placements : []

  if (candidates.length === 0 && explicitPlacements.length === 0) {
    return {
      items: [],
      coins: [],
      powerUps: [],
      selection,
      allocation,
      report: buildShortfallReport({
        requestedByCategory,
        placedByCategory: {},
        selectedCategories: selectedItemCategories,
        unselectedOptionalCategories,
        candidateCellCount: 0,
        failureReason: 'no_valid_candidate_cells',
      }),
    }
  }

  if (targetTypes.length === 0 && explicitPlacements.length === 0) {
    return {
      items: [],
      coins: [],
      powerUps: [],
      selection,
      allocation,
      report: buildShortfallReport({
        requestedByCategory,
        placedByCategory: {},
        selectedCategories: selectedItemCategories,
        unselectedOptionalCategories,
        candidateCellCount: candidates.length,
        preferencesByCategory: {},
      }),
    }
  }

  candidates.sort((a, b) => b.dist - a.dist || a.row - b.row || a.col - b.col)
  const shuffledCandidates = shuffleWithRng(candidates, rng)
  const usedKeys = new Set()
  const placedItems = []
  const placedByCategory = {}
  const placementPreferences = safeOptions.placementPreferences || {}
  const allowFallback = Boolean(safeOptions.allowFallback)
  const prefStats = {}
  const failureReasonByCategory = {}
  const manualFailures = []

  let shardCounter = 0
  let consumableCounter = 0
  const rows = maze.grid.length
  const cols = maze.grid[0]?.length || 0
  const startKey = `${maze.start.row},${maze.start.col}`
  const exitKey = `${maze.exit.row},${maze.exit.col}`

  // Handle explicit manual placements first
  for (let i = 0; i < explicitPlacements.length; i += 1) {
    const req = explicitPlacements[i]
    if (!req || !req.type || !Number.isInteger(req.row) || !Number.isInteger(req.col)) {
      manualFailures.push({
        category: req?.type || null,
        type: req?.type || null,
        row: req?.row,
        col: req?.col,
        manualId: req?.id || null,
        isManual: true,
        placementOrigin: 'manual',
        reason: 'invalid_manual_coordinates',
      })
      continue
    }
    if (requestedByCategory[req.type] === 0) {
      manualFailures.push({
        category: req.type,
        type: req.type,
        row: req.row,
        col: req.col,
        manualId: req.id || null,
        isManual: true,
        placementOrigin: 'manual',
        reason: 'quantity_zero_conflict',
      })
      if (!failureReasonByCategory[req.type]) {
        failureReasonByCategory[req.type] = 'quantity_zero_conflict'
      }
      continue
    }
    const key = `${req.row},${req.col}`
    if (req.row < 0 || req.row >= rows || req.col < 0 || req.col >= cols) {
      manualFailures.push({
        category: req.type,
        type: req.type,
        row: req.row,
        col: req.col,
        manualId: req.id || null,
        isManual: true,
        placementOrigin: 'manual',
        reason: 'out_of_bounds',
      })
      if (!failureReasonByCategory[req.type]) failureReasonByCategory[req.type] = 'out_of_bounds'
      continue
    }
    if (key === startKey || key === exitKey) {
      manualFailures.push({
        category: req.type,
        type: req.type,
        row: req.row,
        col: req.col,
        manualId: req.id || null,
        isManual: true,
        placementOrigin: 'manual',
        reason: 'start_or_exit_cell',
      })
      if (!failureReasonByCategory[req.type]) failureReasonByCategory[req.type] = 'start_or_exit_cell'
      continue
    }
    if (maze.grid[req.row]?.[req.col] !== CELL_TYPES.PATH) {
      manualFailures.push({
        category: req.type,
        type: req.type,
        row: req.row,
        col: req.col,
        manualId: req.id || null,
        isManual: true,
        placementOrigin: 'manual',
        reason: 'wall_cell',
      })
      if (!failureReasonByCategory[req.type]) failureReasonByCategory[req.type] = 'wall_cell'
      continue
    }
    if (usedKeys.has(key)) {
      manualFailures.push({
        category: req.type,
        type: req.type,
        row: req.row,
        col: req.col,
        manualId: req.id || null,
        isManual: true,
        placementOrigin: 'manual',
        reason: 'duplicate_manual_coordinate',
      })
      if (!failureReasonByCategory[req.type]) failureReasonByCategory[req.type] = 'duplicate_manual_coordinate'
      continue
    }
    if (excludedKeys.has(key)) {
      manualFailures.push({
        category: req.type,
        type: req.type,
        row: req.row,
        col: req.col,
        manualId: req.id || null,
        isManual: true,
        placementOrigin: 'manual',
        reason: 'entity_collision',
      })
      if (!failureReasonByCategory[req.type]) failureReasonByCategory[req.type] = 'entity_collision'
      continue
    }

    usedKeys.add(key)
    placedByCategory[req.type] = (placedByCategory[req.type] || 0) + 1
    if (requestedByCategory[req.type] === undefined) {
      requestedByCategory[req.type] = 1
    }
    const prefForReq =
      req.placementPreference || placementPreferences[req.type] || safeOptions.placementPreference || 'manual'
    if (!prefStats[req.type]) {
      prefStats[req.type] = {
        preference: prefForReq,
        requested: requestedByCategory[req.type] || 0,
        achievedCount: 0,
        fallbackCount: 0,
        failedCount: 0,
      }
    }
    prefStats[req.type].achievedCount += 1
    const config = COLLECTIBLE_CONFIG[req.type] || {}
    if (req.type === COLLECTIBLE_TYPES.SOUL_SHARDS) {
      shardCounter += 1
      placedItems.push({
        id: req.id || `shard-${shardCounter}`,
        type: req.type,
        row: req.row,
        col: req.col,
        value: config.value || 1,
        label: config.label || req.type,
        isManual: true,
        placementOrigin: 'manual',
        manualId: req.id || null,
        placementPreference: prefForReq,
      })
    } else {
      consumableCounter += 1
      placedItems.push({
        id: req.id || `item-${consumableCounter}`,
        type: req.type,
        row: req.row,
        col: req.col,
        label: config.label || req.type,
        isManual: true,
        placementOrigin: 'manual',
        manualId: req.id || null,
        placementPreference: prefForReq,
      })
    }
    const removeIdx = targetTypes.indexOf(req.type)
    if (removeIdx !== -1) {
      targetTypes.splice(removeIdx, 1)
    }
  }

  if (safeOptions?.reservedManualCells) {
    const reserved =
      safeOptions.reservedManualCells instanceof Set
        ? Array.from(safeOptions.reservedManualCells)
        : Array.isArray(safeOptions.reservedManualCells)
          ? safeOptions.reservedManualCells
          : []
    for (let i = 0; i < reserved.length; i += 1) {
      const cell = reserved[i]
      if (typeof cell === 'string') usedKeys.add(cell)
      else if (cell && Number.isInteger(cell.row) && Number.isInteger(cell.col)) {
        usedKeys.add(`${cell.row},${cell.col}`)
      }
    }
  }

  for (let i = 0; i < targetTypes.length; i += 1) {
    const type = targetTypes[i]
    const pref = placementPreferences[type] || safeOptions.placementPreference || 'auto'
    if (!prefStats[type]) {
      prefStats[type] = {
        preference: pref,
        requested: requestedByCategory[type] || 0,
        achievedCount: 0,
        fallbackCount: 0,
        failedCount: 0,
      }
    }

    let chosen
    let usedFallback = false

    if (pref === 'auto') {
      chosen =
        shuffledCandidates.find((c) => !usedKeys.has(c.key)) ||
        candidates.find((c) => !usedKeys.has(c.key))
    } else {
      const remaining = candidates.filter((c) => !usedKeys.has(c.key))
      const prefRes = sortCandidatesByPreference(remaining, pref, {
        grid: maze.grid,
        rows: maze.rows ?? maze.grid.length,
        cols: maze.cols ?? maze.grid[0]?.length,
        start: maze.start,
        exit: maze.exit,
        maxDistance: reachInfo.maxDistance,
        placedInstances: placedItems.filter((it) => it.type === type),
        allEntities: [...hazardList, ...keycardList, ...placedItems],
        allowFallback,
      })
      chosen = prefRes.sortedCandidates[0] || null
      usedFallback = Boolean(prefRes.fallbackUsed || prefRes.preferredCount === 0)
      if (!chosen && !failureReasonByCategory[type]) {
        failureReasonByCategory[type] =
          prefRes.reason ||
          (remaining.length === 0 ? 'insufficient_candidate_cells' : `strict_preference_${pref}_unavailable`)
      }
    }

    if (!chosen) {
      prefStats[type].failedCount += 1
      if (!failureReasonByCategory[type]) {
        failureReasonByCategory[type] = 'insufficient_candidate_cells'
      }
      continue
    }

    usedKeys.add(chosen.key)
    placedByCategory[type] = (placedByCategory[type] || 0) + 1
    if (usedFallback) {
      prefStats[type].fallbackCount += 1
    } else {
      prefStats[type].achievedCount += 1
    }

    const isShard = type === COLLECTIBLE_TYPES.SOUL_SHARDS
    const config = COLLECTIBLE_CONFIG[type] || {}

    if (isShard) {
      shardCounter += 1
      placedItems.push({
        id: `shard-${shardCounter}`,
        type,
        row: chosen.row,
        col: chosen.col,
        value: config.value || 1,
        label: config.label || type,
        isManual: false,
        placementOrigin: 'automatic',
        manualId: null,
        placementPreference: pref,
      })
    } else {
      consumableCounter += 1
      placedItems.push({
        id: `item-${consumableCounter}`,
        type,
        row: chosen.row,
        col: chosen.col,
        label: config.label || type,
        isManual: false,
        placementOrigin: 'automatic',
        manualId: null,
        placementPreference: pref,
      })
    }
  }

  const preferencesByCategory = {}
  for (const [cat, stat] of Object.entries(prefStats)) {
    const req = stat.requested || 0
    const plc = placedByCategory[cat] || 0
    preferencesByCategory[cat] = {
      ...stat,
      fallbackUsed: stat.fallbackCount > 0,
      achieved:
        req === 0
          ? true
          : stat.preference === 'auto'
            ? plc > 0
            : stat.failedCount === 0 && stat.fallbackCount === 0 && plc === req,
    }
  }

  const report = buildShortfallReport({
    requestedByCategory,
    placedByCategory,
    selectedCategories: selectedItemCategories,
    unselectedOptionalCategories,
    candidateCellCount: candidates.length,
    failureReason: 'insufficient_candidate_cells',
    failureReasonByCategory,
    preferencesByCategory,
  })
  if (manualFailures.length > 0) {
    report.failures = [...manualFailures, ...(report.failures || [])]
    report.fullySatisfied = false
  }

  return {
    items: placedItems,
    coins: [],
    powerUps: [],
    selection,
    allocation,
    report,
  }
}

/**
 * Places deterministic, non-overlapping survival collectibles and Echo Reveal items
 * on reachable walkable maze tiles while strictly avoiding the start, exit,
 * hazards, and keycards.
 */
export function placeCollectibles(maze, options = {}) {
  const { items, coins, powerUps } = placeCollectiblesWithReport(maze, options)
  return {
    items,
    coins,
    powerUps,
  }
}

function pointToAabbDistance2D(px, pz, box) {
  const dx = Math.max(box.minX - px, 0, px - box.maxX)
  const dz = Math.max(box.minZ - pz, 0, pz - box.maxZ)
  return Math.hypot(dx, dz)
}

function evaluateFlareAmmoHazardSafety(candidate, cellWorld, hazardEntries, grid) {
  const { row, col } = candidate
  const px = cellWorld.x
  const pz = cellWorld.z
  const colliderClearance = PLAYER_RADIUS + 0.35
  const dangerPad = 0.45
  const triggerPad = 0.35
  const interactionPad = 1.25

  let minHazardDist = Infinity

  for (let i = 0; i < hazardEntries.length; i += 1) {
    const entry = hazardEntries[i]
    const h = entry.hazard
    const foot = entry.footprint
    if (!h) continue

    const manhattan = Math.abs(row - h.row) + Math.abs(col - h.col)
    if (manhattan < minHazardDist) minHazardDist = manhattan

    if (manhattan === 0) {
      return { safe: false, reason: 'hazard_cell', minHazardDist: 0 }
    }

    if (
      h.recoveryCell &&
      h.recoveryCell.row === row &&
      h.recoveryCell.col === col
    ) {
      return { safe: false, reason: 'hazard_recovery_cell', minHazardDist }
    }

    // Never place flare ammo directly adjacent in an open corridor to a corridor-sealing hazard
    if (
      manhattan === 1 &&
      isCorridorSealingHazardType(h.type) &&
      areCellsDirectlyOpen(grid, row, col, h.row, h.col)
    ) {
      return { safe: false, reason: 'corridor_sealing_hazard_adjacent', minHazardDist }
    }

    // Beyond 2 grid cells (> 8m), hazard world footprints cannot reach this cell
    if (manhattan > 2 || !foot) continue

    const directlyOpen = areCellsDirectlyOpen(grid, row, col, h.row, h.col)

    for (let j = 0; j < foot.colliders.length; j += 1) {
      const dist = pointToAabbDistance2D(px, pz, foot.colliders[j])
      if (dist < colliderClearance) {
        return { safe: false, reason: 'hazard_collider_overlap', minHazardDist }
      }
    }

    if (foot.floorCutoutBox) {
      const cutDist = pointToAabbDistance2D(px, pz, foot.floorCutoutBox)
      if (cutDist < dangerPad) {
        return { safe: false, reason: 'hazard_floor_cutout', minHazardDist }
      }
    }

    for (let j = 0; j < foot.dangerBoxes.length; j += 1) {
      const dist = pointToAabbDistance2D(px, pz, foot.dangerBoxes[j])
      if (dist < dangerPad && (directlyOpen || manhattan <= 1)) {
        return { safe: false, reason: 'hazard_danger_zone', minHazardDist }
      }
    }

    for (let j = 0; j < foot.dangerCircles.length; j += 1) {
      const dc = foot.dangerCircles[j]
      const dist = Math.hypot(px - dc.x, pz - dc.z)
      if (dist < dc.radius + dangerPad && (directlyOpen || manhattan <= 1)) {
        return { safe: false, reason: 'hazard_danger_radius', minHazardDist }
      }
    }

    if (foot.waterSurge && directlyOpen) {
      const { originX, originZ, flowDirX, flowDirZ, surgeLength, surgeHalfWidth } = foot.waterSurge
      const dx = px - originX
      const dz = pz - originZ
      const along = dx * flowDirX + dz * flowDirZ
      const perp = Math.abs(dx * -flowDirZ + dz * flowDirX)
      if (
        along >= -0.4 &&
        along <= surgeLength + 0.55 &&
        perp <= surgeHalfWidth + 0.45
      ) {
        return { safe: false, reason: 'hazard_water_surge', minHazardDist }
      }
    }

    if (directlyOpen) {
      const triggerDist = Math.hypot(
        px - foot.triggerCenter.x,
        pz - foot.triggerCenter.z
      )
      if (triggerDist < foot.triggerRadius + triggerPad) {
        return { safe: false, reason: 'hazard_trigger_zone', minHazardDist }
      }

      const interDist = Math.hypot(
        px - foot.interactionAnchor.x,
        pz - foot.interactionAnchor.z
      )
      if (interDist < interactionPad) {
        return { safe: false, reason: 'hazard_interaction_zone', minHazardDist }
      }
    }
  }

  return { safe: true, reason: null, minHazardDist }
}

function evaluateFlareAmmoHidingSafety(candidate, cellWorld, hidingEntries, grid) {
  const { row, col } = candidate
  const px = cellWorld.x
  const pz = cellWorld.z

  for (let i = 0; i < hidingEntries.length; i += 1) {
    const entry = hidingEntries[i]
    const spot = entry.spot
    const foot = entry.footprint
    if (!spot) continue

    const manhattan = Math.abs(row - spot.row) + Math.abs(col - spot.col)
    if (manhattan === 0) {
      return { safe: false, reason: 'hiding_spot_cell' }
    }
    if (manhattan > 2 || !foot) continue
    if (!areCellsDirectlyOpen(grid, row, col, spot.row, spot.col)) continue

    if (pointToAabbDistance2D(px, pz, foot.bodyBox) < 0.42) {
      return { safe: false, reason: 'hiding_spot_body_overlap' }
    }
    if (foot.colliderBox && pointToAabbDistance2D(px, pz, foot.colliderBox) < 0.42) {
      return { safe: false, reason: 'hiding_spot_collider_overlap' }
    }
    if (Math.hypot(px - foot.entryAnchor.x, pz - foot.entryAnchor.z) < 0.95) {
      return { safe: false, reason: 'hiding_spot_entrance_overlap' }
    }
  }

  return { safe: true, reason: null }
}

function countOpenCardinals(grid, row, col) {
  let count = 0
  if (grid[row - 1]?.[col] === CELL_TYPES.PATH) count += 1
  if (grid[row + 1]?.[col] === CELL_TYPES.PATH) count += 1
  if (grid[row]?.[col - 1] === CELL_TYPES.PATH) count += 1
  if (grid[row]?.[col + 1] === CELL_TYPES.PATH) count += 1
  return count
}

/**
 * Places scarce Flare Gun ammunition pickups (`flare_ammo`) using an isolated,
 * deterministic PRNG stream and full hazard/hiding/enemy/collectible coexistence
 * validation. Never mutates or consumes randomness from maze, hazard, keycard,
 * existing collectible, hiding-spot, or enemy generators.
 */
export function placeFlareAmmoPickupsWithReport(maze, options = {}) {
  const safeOptions = options && typeof options === 'object' ? options : {}
  const level = normalizeLevel(safeOptions.level ?? maze?.level ?? 1)
  const seed = maze?.seed ?? safeOptions.seed ?? 'default'
  const baseSeed = safeOptions.baseSeed ?? maze?.baseSeed ?? ''
  const spawnPlan = resolveFlareAmmoSpawnPlan({
    level,
    seed,
    baseSeed,
    flareAmmoConfig: safeOptions.flareAmmoConfig ?? null,
  })

  const emptyReport = {
    type: COLLECTIBLE_TYPES.FLARE_AMMO,
    level,
    tierId: spawnPlan.tierId,
    enabled: spawnPlan.enabled,
    deterministic: true,
    spawnPlan,
    requestedCount: spawnPlan.targetCount,
    placedCount: 0,
    skippedCount: 0,
    candidateCellCount: 0,
    safeCandidateCount: 0,
    rejectedByReason: {},
    skipReasons: [],
    fullySatisfied: spawnPlan.targetCount === 0,
  }

  if (
    !maze ||
    !Array.isArray(maze.grid) ||
    !maze.start ||
    !maze.exit ||
    spawnPlan.targetCount <= 0
  ) {
    return {
      items: [],
      report: emptyReport,
    }
  }

  const grid = maze.grid
  const reachInfo = exploreReachableCells(grid, maze.start)
  const hazards = Array.isArray(safeOptions.hazards) ? safeOptions.hazards : []
  const keycards = Array.isArray(safeOptions.keycards) ? safeOptions.keycards : []
  const existingCollectibles = Array.isArray(safeOptions.existingCollectibles)
    ? safeOptions.existingCollectibles
    : []
  const hidingSpots = Array.isArray(safeOptions.hidingSpots) ? safeOptions.hidingSpots : []
  const enemies = Array.isArray(safeOptions.enemies) ? safeOptions.enemies : []

  const occupiedKeys = new Set([
    `${maze.start.row},${maze.start.col}`,
    `${maze.exit.row},${maze.exit.col}`,
  ])
  for (let i = 0; i < keycards.length; i += 1) {
    const kc = keycards[i]
    if (kc && Number.isInteger(kc.row) && Number.isInteger(kc.col)) {
      occupiedKeys.add(`${kc.row},${kc.col}`)
    }
  }
  for (let i = 0; i < existingCollectibles.length; i += 1) {
    const item = existingCollectibles[i]
    if (item && Number.isInteger(item.row) && Number.isInteger(item.col)) {
      occupiedKeys.add(`${item.row},${item.col}`)
    }
  }
  for (let i = 0; i < hidingSpots.length; i += 1) {
    const spot = hidingSpots[i]
    if (spot && Number.isInteger(spot.row) && Number.isInteger(spot.col)) {
      occupiedKeys.add(`${spot.row},${spot.col}`)
    }
  }

  const enemyCells = []
  for (let i = 0; i < enemies.length; i += 1) {
    const enemy = enemies[i]
    const cell = enemy?.spawnCell || enemy
    if (cell && Number.isInteger(cell.row) && Number.isInteger(cell.col)) {
      occupiedKeys.add(`${cell.row},${cell.col}`)
      enemyCells.push({ row: cell.row, col: cell.col })
    }
  }

  if (safeOptions.reservedManualCells) {
    const reserved =
      safeOptions.reservedManualCells instanceof Set
        ? Array.from(safeOptions.reservedManualCells)
        : Array.isArray(safeOptions.reservedManualCells)
          ? safeOptions.reservedManualCells
          : []
    for (let i = 0; i < reserved.length; i += 1) {
      const cell = reserved[i]
      if (typeof cell === 'string') occupiedKeys.add(cell)
      else if (cell && Number.isInteger(cell.row) && Number.isInteger(cell.col)) {
        occupiedKeys.add(`${cell.row},${cell.col}`)
      }
    }
  }

  const hazardEntries = hazards
    .filter((h) => h && Number.isInteger(h.row) && Number.isInteger(h.col))
    .map((hazard) => ({
      hazard,
      footprint: getHazardFootprint(hazard, maze),
    }))

  const hidingEntries = hidingSpots
    .filter((s) => s && Number.isInteger(s.row) && Number.isInteger(s.col))
    .map((spot) => ({
      spot,
      footprint: getHidingSpotFootprint(spot, maze),
    }))

  const rejectedByReason = {}
  const recordReject = (reason) => {
    rejectedByReason[reason] = (rejectedByReason[reason] || 0) + 1
  }

  const placementRng = createRng(
    `flare-ammo-placement-v1:level:${level}:base:${String(baseSeed ?? '')}:seed:${String(seed)}`
  )

  const sandboxMode = Boolean(safeOptions.sandboxMode)
  const manualRequests =
    sandboxMode && Array.isArray(safeOptions.manualPlacements)
      ? safeOptions.manualPlacements
      : []
  const placementPreference =
    sandboxMode && typeof safeOptions.placementPreference === 'string' && safeOptions.placementPreference
      ? safeOptions.placementPreference
      : 'auto'
  const allowFallback = Boolean(safeOptions.allowFallback)

  const placedItems = []
  const skipReasons = []
  const failures = []
  const usedFlareKeys = new Set()
  const config = COLLECTIBLE_CONFIG[COLLECTIBLE_TYPES.FLARE_AMMO] || {}
  const ammoAmount = spawnPlan.pickupReward || FLARE_AMMO_PICKUP_REWARD
  let manualPlacedCount = 0

  // Handle explicit Sandbox manual placements first (exact coordinates)
  if (sandboxMode && manualRequests.length > 0) {
    const rows = grid.length
    const cols = grid[0]?.length || 0
    for (let m = 0; m < manualRequests.length; m += 1) {
      const req = manualRequests[m]
      if (!req || !Number.isInteger(req.row) || !Number.isInteger(req.col)) {
        failures.push({
          type: COLLECTIBLE_TYPES.FLARE_AMMO,
          category: COLLECTIBLE_TYPES.FLARE_AMMO,
          row: req?.row ?? null,
          col: req?.col ?? null,
          manualId: req?.id || null,
          placementOrigin: 'manual',
          reason: 'invalid_manual_coordinates',
        })
        continue
      }
      if (placedItems.length >= spawnPlan.targetCount) {
        break
      }
      const { row, col } = req
      const cellKey = `${row},${col}`
      if (row < 0 || row >= rows || col < 0 || col >= cols) {
        failures.push({
          type: COLLECTIBLE_TYPES.FLARE_AMMO,
          category: COLLECTIBLE_TYPES.FLARE_AMMO,
          row,
          col,
          manualId: req.id || null,
          placementOrigin: 'manual',
          reason: 'out_of_bounds',
        })
        continue
      }
      if (grid[row]?.[col] !== CELL_TYPES.PATH) {
        failures.push({
          type: COLLECTIBLE_TYPES.FLARE_AMMO,
          category: COLLECTIBLE_TYPES.FLARE_AMMO,
          row,
          col,
          manualId: req.id || null,
          placementOrigin: 'manual',
          reason: 'wall_cell',
        })
        continue
      }
      if (
        (row === maze.start.row && col === maze.start.col) ||
        (row === maze.exit.row && col === maze.exit.col)
      ) {
        failures.push({
          type: COLLECTIBLE_TYPES.FLARE_AMMO,
          category: COLLECTIBLE_TYPES.FLARE_AMMO,
          row,
          col,
          manualId: req.id || null,
          placementOrigin: 'manual',
          reason: 'start_or_exit_cell',
        })
        continue
      }
      if (usedFlareKeys.has(cellKey)) {
        failures.push({
          type: COLLECTIBLE_TYPES.FLARE_AMMO,
          category: COLLECTIBLE_TYPES.FLARE_AMMO,
          row,
          col,
          manualId: req.id || null,
          placementOrigin: 'manual',
          reason: 'duplicate_manual_coordinate',
        })
        continue
      }
      if (occupiedKeys.has(cellKey)) {
        failures.push({
          type: COLLECTIBLE_TYPES.FLARE_AMMO,
          category: COLLECTIBLE_TYPES.FLARE_AMMO,
          row,
          col,
          manualId: req.id || null,
          placementOrigin: 'manual',
          reason: 'occupied_cell',
        })
        continue
      }

      usedFlareKeys.add(cellKey)
      occupiedKeys.add(cellKey)
      manualPlacedCount += 1
      placedItems.push({
        id: `flare-ammo-${placedItems.length + 1}`,
        type: COLLECTIBLE_TYPES.FLARE_AMMO,
        row,
        col,
        ammoAmount,
        label: config.label || 'Flare Ammo',
        isManual: true,
        placementOrigin: 'manual',
        manualId: req.id || null,
        placementPreference: req.placementPreference || placementPreference || 'manual',
      })
    }
  }

  const safeCandidates = []
  const relaxedSandboxCandidates = []
  const maxReachDist = Math.max(1, reachInfo.maxDistance || 1)
  const reachEntries = reachInfo?.distances instanceof Map ? Array.from(reachInfo.distances.entries()) : []

  for (let i = 0; i < reachEntries.length; i += 1) {
    const [key, distance] = reachEntries[i]
    const parts = key.split(',')
    const row = Number(parts[0])
    const col = Number(parts[1])
    if (!Number.isInteger(row) || !Number.isInteger(col)) continue
    if (grid[row]?.[col] !== CELL_TYPES.PATH) continue
    const cell = { row, col, distance }

    if (occupiedKeys.has(key)) {
      recordReject('occupied_cell')
      continue
    }

    const startManhattan =
      Math.abs(cell.row - maze.start.row) + Math.abs(cell.col - maze.start.col)
    const exitManhattan =
      Math.abs(cell.row - maze.exit.row) + Math.abs(cell.col - maze.exit.col)
    if (cell.distance < 2 || startManhattan <= 1) {
      recordReject('too_close_to_start')
      if (sandboxMode && startManhattan >= 1 && exitManhattan >= 1) {
        relaxedSandboxCandidates.push({
          row: cell.row,
          col: cell.col,
          key,
          distance: cell.distance,
          minHazardDist: 1,
          minEnemyDist: 1,
          openNeighbors: countOpenCardinals(grid, cell.row, cell.col),
          score: 0.1 + placementRng() * 0.25,
        })
      }
      continue
    }
    if (exitManhattan <= 1) {
      recordReject('too_close_to_exit')
      continue
    }

    const cellWorld = gridToWorld(cell.row, cell.col, maze)
    if (!cellWorld) {
      recordReject('invalid_world_coords')
      continue
    }

    const hazardSafety = evaluateFlareAmmoHazardSafety(
      cell,
      cellWorld,
      hazardEntries,
      grid
    )
    if (!hazardSafety.safe) {
      recordReject(hazardSafety.reason)
      if (sandboxMode) {
        relaxedSandboxCandidates.push({
          row: cell.row,
          col: cell.col,
          key,
          distance: cell.distance,
          minHazardDist: hazardSafety.minHazardDist,
          minEnemyDist: 1,
          openNeighbors: countOpenCardinals(grid, cell.row, cell.col),
          score: 0.15 + placementRng() * 0.25,
        })
      }
      continue
    }

    const hidingSafety = evaluateFlareAmmoHidingSafety(
      cell,
      cellWorld,
      hidingEntries,
      grid
    )
    if (!hidingSafety.safe) {
      recordReject(hidingSafety.reason)
      if (sandboxMode) {
        relaxedSandboxCandidates.push({
          row: cell.row,
          col: cell.col,
          key,
          distance: cell.distance,
          minHazardDist: hazardSafety.minHazardDist,
          minEnemyDist: 1,
          openNeighbors: countOpenCardinals(grid, cell.row, cell.col),
          score: 0.15 + placementRng() * 0.25,
        })
      }
      continue
    }

    let minEnemyDist = Infinity
    let adjacentOpenEnemy = false
    for (let e = 0; e < enemyCells.length; e += 1) {
      const ec = enemyCells[e]
      const dist = Math.abs(cell.row - ec.row) + Math.abs(cell.col - ec.col)
      if (dist < minEnemyDist) minEnemyDist = dist
      if (dist <= 1 && areCellsDirectlyOpen(grid, cell.row, cell.col, ec.row, ec.col)) {
        adjacentOpenEnemy = true
      }
    }
    if (adjacentOpenEnemy) {
      recordReject('adjacent_to_enemy_spawn')
      if (sandboxMode) {
        relaxedSandboxCandidates.push({
          row: cell.row,
          col: cell.col,
          key,
          distance: cell.distance,
          minHazardDist: hazardSafety.minHazardDist,
          minEnemyDist,
          openNeighbors: countOpenCardinals(grid, cell.row, cell.col),
          score: 0.2 + placementRng() * 0.25,
        })
      }
      continue
    }

    const openNeighbors = countOpenCardinals(grid, cell.row, cell.col)
    const normalizedDepth = cell.distance / maxReachDist
    // Prefer mid-to-deep exploration corridors and side alcoves with generous hazard & enemy clearance
    const depthScore =
      1 - Math.abs(normalizedDepth - 0.62) * 0.9
    const topologyScore =
      openNeighbors === 1 ? 0.55 : openNeighbors === 2 ? 0.35 : 0.1
    const hazardClearanceScore = Math.min(4, hazardSafety.minHazardDist) * 0.25
    const enemyClearanceScore = Math.min(4, minEnemyDist) * 0.22
    const jitter = placementRng() * 0.65

    safeCandidates.push({
      row: cell.row,
      col: cell.col,
      key,
      distance: cell.distance,
      minHazardDist: hazardSafety.minHazardDist,
      minEnemyDist,
      openNeighbors,
      score:
        depthScore +
        topologyScore +
        hazardClearanceScore +
        enemyClearanceScore +
        jitter,
    })
  }

  safeCandidates.sort((a, b) => b.score - a.score)
  if (sandboxMode && relaxedSandboxCandidates.length > 0) {
    relaxedSandboxCandidates.sort((a, b) => b.score - a.score)
  }

  const preferredSeparation = Math.max(4, Math.min(7, Math.floor(maxReachDist * 0.32)))
  const autoTargetCount = Math.max(0, spawnPlan.targetCount - manualPlacedCount)
  let prefAchievedCount = 0
  let prefFallbackCount = 0
  let prefFailedCount = 0

  for (let i = 0; i < autoTargetCount; i += 1) {
    let chosen = null
    let usedFallback = false

    if (sandboxMode && placementPreference !== 'auto') {
      const remainingSafe = safeCandidates.filter((c) => !usedFlareKeys.has(c.key))
      const pool =
        remainingSafe.length > 0
          ? remainingSafe
          : allowFallback
            ? relaxedSandboxCandidates.filter((c) => !usedFlareKeys.has(c.key))
            : []
      const prefRes = sortCandidatesByPreference(pool, placementPreference, {
        grid,
        rows: maze.rows ?? grid.length,
        cols: maze.cols ?? grid[0]?.length ?? 0,
        start: maze.start,
        exit: maze.exit,
        maxDistance: reachInfo.maxDistance,
        placedInstances: placedItems,
        allEntities: [...hazards, ...keycards, ...existingCollectibles, ...placedItems],
        allowFallback,
      })
      chosen = prefRes.sortedCandidates[0] || null
      usedFallback = Boolean(prefRes.fallbackUsed || prefRes.preferredCount === 0)
      if (!chosen) {
        const failReason =
          prefRes.reason ||
          (pool.length === 0
            ? 'no_safe_candidate_cell'
            : `strict_preference_${placementPreference}_unavailable`)
        skipReasons.push(failReason)
        failures.push({
          type: COLLECTIBLE_TYPES.FLARE_AMMO,
          category: COLLECTIBLE_TYPES.FLARE_AMMO,
          reason: failReason,
        })
        prefFailedCount += 1
        continue
      }
    } else {
      const separationSteps =
        placedItems.length === 0
          ? [0]
          : sandboxMode
            ? [preferredSeparation, 3, 2, 1]
            : [preferredSeparation, 3, 2]

      for (let s = 0; s < separationSteps.length && !chosen; s += 1) {
        const minSep = separationSteps[s]
        for (let c = 0; c < safeCandidates.length; c += 1) {
          const cand = safeCandidates[c]
          if (usedFlareKeys.has(cand.key)) continue
          let separated = true
          for (let p = 0; p < placedItems.length; p += 1) {
            const prev = placedItems[p]
            const dist = Math.abs(cand.row - prev.row) + Math.abs(cand.col - prev.col)
            if (dist < minSep) {
              separated = false
              break
            }
          }
          if (separated) {
            chosen = cand
            break
          }
        }
      }

      // In Sandbox mode, if a developer requests a high explicit quantity on a crowded map,
      // fall back to unoccupied reachable floor cells only after safe candidates are exhausted.
      if (!chosen && sandboxMode && relaxedSandboxCandidates.length > 0) {
        chosen = relaxedSandboxCandidates.find((c) => !usedFlareKeys.has(c.key)) || null
      }

      if (!chosen) {
        skipReasons.push('no_safe_candidate_cell')
        if (sandboxMode) {
          failures.push({
            type: COLLECTIBLE_TYPES.FLARE_AMMO,
            category: COLLECTIBLE_TYPES.FLARE_AMMO,
            reason: 'no_safe_candidate_cell',
          })
        }
        prefFailedCount += 1
        continue
      }
    }

    usedFlareKeys.add(chosen.key)
    if (usedFallback) prefFallbackCount += 1
    else prefAchievedCount += 1

    placedItems.push({
      id: `flare-ammo-${placedItems.length + 1}`,
      type: COLLECTIBLE_TYPES.FLARE_AMMO,
      row: chosen.row,
      col: chosen.col,
      ammoAmount,
      label: config.label || 'Flare Ammo',
      ...(sandboxMode
        ? {
            isManual: false,
            placementOrigin: 'automatic',
            manualId: null,
            placementPreference,
          }
        : {
            placementOrigin: 'flare_ammo_scarce_schedule',
          }),
    })
  }

  const skippedCount = Math.max(0, spawnPlan.targetCount - placedItems.length)
  const preferenceMeta = sandboxMode
    ? {
        preference: placementPreference,
        requested: autoTargetCount,
        achievedCount: prefAchievedCount,
        fallbackCount: prefFallbackCount,
        failedCount: prefFailedCount,
        achieved: prefFailedCount === 0 && prefFallbackCount === 0,
        fallbackUsed: prefFallbackCount > 0,
      }
    : null

  return {
    items: placedItems,
    report: {
      type: COLLECTIBLE_TYPES.FLARE_AMMO,
      level,
      tierId: spawnPlan.tierId,
      enabled: spawnPlan.enabled,
      deterministic: true,
      spawnPlan,
      requestedCount: spawnPlan.targetCount,
      placedCount: placedItems.length,
      manualPlacedCount,
      skippedCount,
      candidateCellCount: reachEntries.length,
      safeCandidateCount: safeCandidates.length,
      rejectedByReason,
      skipReasons,
      ...(sandboxMode ? { failures, preferenceMeta } : {}),
      fullySatisfied: skippedCount === 0,
    },
  }
}
