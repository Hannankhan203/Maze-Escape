import { CELL_TYPES } from '../generation/mazeConfig.js'
import { generateMaze } from '../generation/mazeGenerator.js'
import { validateHazardPlacement } from '../generation/hazardPlacement.js'
import { validateHidingSpotManualPlacement } from '../generation/hidingSpotPlacement.js'
import { validateEnvironmentalPropManualPlacement } from '../generation/environmentalPropPlacement.js'
import {
  buildStartSafetyExclusionZones,
  isSpawnCellNavigableForArchetype,
} from '../generation/enemyPlacement.js'
import { KEYCARD_COLLECTIBLE_TYPE } from '../mechanics/collectiblesConfig.js'
import {
  DEFAULT_INITIAL_LEVEL,
  getLevelConfig,
  normalizeBaseSeed,
} from '../mechanics/levelProgression.js'
import {
  SANDBOX_CATEGORIES,
  SANDBOX_CATEGORY_IDS,
  isItemQuantityEligible,
} from './sandboxConfig.js'
import { buildSandboxRuntimePayload } from './sandboxSession.js'

export const DEFAULT_SANDBOX_PREVIEW_SEED = 123456

const STAGE_ORDER_LOOKUP = new Map([
  [SANDBOX_CATEGORY_IDS.HAZARDS, 0],
  [SANDBOX_CATEGORY_IDS.COLLECTIBLES, 2],
  [SANDBOX_CATEGORY_IDS.HIDING_SPOTS, 3],
  [SANDBOX_CATEGORY_IDS.ENEMIES, 4],
  [SANDBOX_CATEGORY_IDS.ENVIRONMENTAL_OBJECTS, 5],
])

function getStageOrder(categoryId, itemId) {
  if (categoryId === SANDBOX_CATEGORY_IDS.COLLECTIBLES && itemId === KEYCARD_COLLECTIBLE_TYPE) {
    return 1
  }
  return STAGE_ORDER_LOOKUP.get(categoryId) ?? 99
}

export function resolveEffectiveSandboxSeed(sandboxConfig, fallbackSeed = DEFAULT_SANDBOX_PREVIEW_SEED) {
  if (Number.isInteger(sandboxConfig?.seed) && sandboxConfig.seed > 0) {
    return sandboxConfig.seed
  }
  if (Number.isInteger(fallbackSeed) && fallbackSeed > 0) {
    return fallbackSeed
  }
  return DEFAULT_SANDBOX_PREVIEW_SEED
}

/**
 * Generates an authoritative Level-1 Sandbox preview maze matching
 * `createStartSandboxAction` in `gameReducer.js` (seed derivation, dimensions,
 * braiding, objectives flag, and entity placement validation report).
 */
export function generateSandboxPreviewMaze(sandboxConfig, fallbackSeed = DEFAULT_SANDBOX_PREVIEW_SEED) {
  const effectiveSeed = resolveEffectiveSandboxSeed(sandboxConfig, fallbackSeed)
  const normalizedBase = normalizeBaseSeed(effectiveSeed)
  const levelConfig = getLevelConfig(DEFAULT_INITIAL_LEVEL, normalizedBase)
  const payload = buildSandboxRuntimePayload(sandboxConfig)
  return generateMaze({
    seed: levelConfig.seed,
    baseSeed: levelConfig.baseSeed,
    level: DEFAULT_INITIAL_LEVEL,
    objectivesEnabled: payload.objectivesEnabled,
    sandboxConfig: payload.config,
  })
}

export function getEnemySafetyZonesForMaze(maze) {
  return buildStartSafetyExclusionZones(maze)
}

export function getActiveManualPlacementCount(config) {
  let count = 0
  for (const cat of SANDBOX_CATEGORIES) {
    const itemsMap = config?.categories?.[cat.id]?.items || {}
    for (const [itemId, entry] of Object.entries(itemsMap)) {
      if (
        entry?.enabled &&
        entry?.quantity !== 0 &&
        isItemQuantityEligible(cat.id, itemId) &&
        Array.isArray(entry.manualPlacements)
      ) {
        for (const p of entry.manualPlacements) {
          if (p && Number.isInteger(p.row) && Number.isInteger(p.col)) {
            count += 1
          }
        }
      }
    }
  }
  return count
}

export function formatManualTopologyReason(reason, context = {}) {
  const { itemId = 'Entity', row, col, occupiedBy = null } = context
  const coordLabel = Number.isInteger(row) && Number.isInteger(col) ? `(${row}, ${col})` : 'coordinate'

  switch (reason) {
    case 'invalid_maze_grid':
    case 'invalid_maze_structure':
      return 'Maze topology is not ready yet.'
    case 'ineligible_item':
      return `${itemId} is a fixed system or architectural layer and does not support manual coordinate placement.`
    case 'invalid_manual_coordinates':
    case 'invalid_coordinates':
      return `Invalid coordinates for ${itemId}.`
    case 'out_of_bounds':
      return `Cell ${coordLabel} is outside the maze boundary.`
    case 'wall_cell':
    case 'non_walkable_cell':
      return `Cell ${coordLabel} is a solid wall — ${itemId} cannot be placed here.`
    case 'start_cell':
    case 'overlaps_start':
      return `Cell ${coordLabel} is the Start Elevator — ${itemId} cannot spawn here.`
    case 'exit_cell':
    case 'overlaps_exit':
      return `Cell ${coordLabel} is the Exit Gate — ${itemId} cannot spawn here.`
    case 'start_or_exit_cell':
      return `Cell ${coordLabel} is a Start or Exit cell — ${itemId} cannot spawn here.`
    case 'start_or_exit_buffer':
      return `Cell ${coordLabel} is adjacent to Start or Exit — hiding spots require >= 2 tiles clearance.`
    case 'no_adjacent_wall':
    case 'wall_collapse_requires_adjacent_wall':
    case 'furniture_requires_adjacent_wall':
    case 'steam_pipe_burst_wall_mount_requires_adjacent_wall':
    case 'exposed_electrical_wiring_wall_mount_requires_adjacent_wall':
    case 'water_tank_wall_brace_requires_wall':
    case 'ventilation_duct_bulkhead_requires_wall':
      return `${itemId} at ${coordLabel} requires at least one adjacent solid wall.`
    case 'falling_pipes_wall_mount_requires_ew_walls':
    case 'falling_pipes_wall_mount_requires_ns_walls':
    case 'falling_pipes_wall_mount_requires_flanking_walls':
    case 'machinery_wall_gantry_requires_flanking_walls':
      return `${itemId} at ${coordLabel} requires flanking walls on opposite sides of the corridor.`
    case 'water_tank_requires_open_corridor_direction':
    case 'machinery_requires_open_swing_direction':
    case 'ventilation_duct_requires_open_drop_direction':
      return `${itemId} at ${coordLabel} requires an adjacent open corridor cell.`
    case 'mount_resolution_failed':
    case 'no_valid_wall_clearance':
      return `${itemId} at ${coordLabel} lacks sufficient wall span or corridor clearance (>= 1.9m walkable passage).`
    case 'floor_grate_out_of_cell_bounds':
    case 'ceiling_patch_out_of_cell_bounds':
      return `${itemId} at ${coordLabel} exceeds cell boundary limits.`
    case 'start_safety_clearance':
      return `Cannot place ${itemId} at ${coordLabel}: inside player start safety buffer (< 3 tiles) or elevator doorway line-of-sight.`
    case 'insufficient_navigation_clearance':
      return `Cannot place ${itemId} at ${coordLabel}: insufficient navigation clearance to reach player corridor.`
    case 'entity_collision':
    case 'cell_occupied':
    case 'overlaps_hiding_spot':
      return occupiedBy
        ? `Cell ${coordLabel} is already occupied by ${occupiedBy}.`
        : `Cell ${coordLabel} collides with another placed entity.`
    case 'duplicate_manual_coordinate':
      return `Duplicate manual coordinate at ${coordLabel} for ${itemId}.`
    case 'same_cell_overlap':
    case 'floor_cutout_overlap':
    case 'hazard_collider_overlaps_hiding_body':
    case 'hazard_collider_overlaps_hiding_collider':
    case 'hiding_entrance_obstructed_by_hazard_collider':
    case 'adjacent_passage_pinched':
    case 'hazard_danger_zone_overlaps_hiding_body':
    case 'hazard_danger_zone_overlaps_hiding_entrance':
    case 'hazard_danger_radius_overlaps_hiding_body':
    case 'hazard_danger_radius_overlaps_hiding_entrance':
    case 'water_surge_reaches_hiding_entrance':
    case 'hiding_entrance_triggers_adjacent_hazard':
    case 'hazard_interaction_obstructed_by_hiding_spot':
    case 'hazard_interaction_conflicts_with_hiding_entrance':
    case 'hazard_coexistence_conflict':
      return `${itemId} at ${coordLabel} conflicts with a nearby manually placed hazard's clearance or danger zone.`
    default:
      return `${itemId} at ${coordLabel} violates maze topology (${reason}).`
  }
}

/**
 * Validates a single manual placement candidate `(categoryId, itemId, row, col)`
 * against the authoritative maze topology and occupied manual cells.
 */
export function validateManualPlacementAgainstTopology(
  maze,
  categoryId,
  itemId,
  row,
  col,
  options = {}
) {
  if (!isItemQuantityEligible(categoryId, itemId)) {
    return {
      valid: false,
      reason: 'ineligible_item',
      message: formatManualTopologyReason('ineligible_item', { itemId, row, col }),
    }
  }

  const grid = maze?.grid
  if (!Array.isArray(grid) || grid.length === 0 || !Array.isArray(grid[0]) || !maze?.start || !maze?.exit) {
    return {
      valid: false,
      reason: 'invalid_maze_structure',
      message: formatManualTopologyReason('invalid_maze_structure', { itemId, row, col }),
    }
  }

  if (!Number.isInteger(row) || !Number.isInteger(col)) {
    return {
      valid: false,
      reason: 'invalid_manual_coordinates',
      message: formatManualTopologyReason('invalid_manual_coordinates', { itemId, row, col }),
    }
  }

  const rows = grid.length
  const cols = grid[0].length
  if (row < 0 || row >= rows || col < 0 || col >= cols) {
    return {
      valid: false,
      reason: 'out_of_bounds',
      message: formatManualTopologyReason('out_of_bounds', { itemId, row, col }),
    }
  }

  if (maze.start.row === row && maze.start.col === col) {
    return {
      valid: false,
      reason: 'start_cell',
      message: formatManualTopologyReason('start_cell', { itemId, row, col }),
    }
  }
  if (maze.exit.row === row && maze.exit.col === col) {
    return {
      valid: false,
      reason: 'exit_cell',
      message: formatManualTopologyReason('exit_cell', { itemId, row, col }),
    }
  }

  if (grid[row]?.[col] !== CELL_TYPES.PATH) {
    return {
      valid: false,
      reason: 'wall_cell',
      message: formatManualTopologyReason('wall_cell', { itemId, row, col }),
    }
  }

  // Check manual cell occupancy collision against other placed manual items
  if (options?.occupiedMap) {
    const existing = options.occupiedMap.get(`${row},${col}`) || []
    const conflict = existing.find((entry) =>
      options?.ignoreSameItem
        ? entry.categoryId !== categoryId || entry.itemId !== itemId
        : true
    )
    if (conflict) {
      return {
        valid: false,
        reason: 'entity_collision',
        occupiedBy: conflict.itemId,
        message: formatManualTopologyReason('entity_collision', {
          itemId,
          row,
          col,
          occupiedBy: conflict.itemId,
        }),
      }
    }
  }

  if (categoryId === SANDBOX_CATEGORY_IDS.HAZARDS) {
    const res = validateHazardPlacement(
      maze,
      { type: itemId, row, col },
      { skipOccupancyCheck: true, skipCoexistenceCheck: true }
    )
    if (!res.valid) {
      return {
        valid: false,
        reason: res.reason,
        message: formatManualTopologyReason(res.reason, { itemId, row, col }),
      }
    }
    return { valid: true, reason: null, message: null }
  }

  if (categoryId === SANDBOX_CATEGORY_IDS.HIDING_SPOTS) {
    const manualHazards = Array.isArray(options?.hazards)
      ? options.hazards
      : Array.isArray(maze.hazards)
        ? maze.hazards.filter((h) => Boolean(h?.isManual))
        : []
    const res = validateHidingSpotManualPlacement(maze, itemId, row, col, {
      hazards: manualHazards,
    })
    if (!res.valid) {
      return {
        valid: false,
        reason: res.reason,
        message: formatManualTopologyReason(res.reason, { itemId, row, col }),
      }
    }
    return { valid: true, reason: null, message: null }
  }

  if (categoryId === SANDBOX_CATEGORY_IDS.ENEMIES) {
    const safetyZones = options?.enemySafetyZones || getEnemySafetyZonesForMaze(maze)
    if (safetyZones.allSafetyExclusions.has(`${row},${col}`)) {
      return {
        valid: false,
        reason: 'start_safety_clearance',
        message: formatManualTopologyReason('start_safety_clearance', { itemId, row, col }),
      }
    }
    if (!isSpawnCellNavigableForArchetype(maze, { row, col }, itemId)) {
      return {
        valid: false,
        reason: 'insufficient_navigation_clearance',
        message: formatManualTopologyReason('insufficient_navigation_clearance', { itemId, row, col }),
      }
    }
    return { valid: true, reason: null, message: null }
  }

  if (categoryId === SANDBOX_CATEGORY_IDS.ENVIRONMENTAL_OBJECTS) {
    const res = validateEnvironmentalPropManualPlacement(maze, itemId, row, col)
    if (!res.valid) {
      return {
        valid: false,
        reason: res.reason,
        message: formatManualTopologyReason(res.reason, { itemId, row, col }),
      }
    }
    return { valid: true, reason: null, message: null }
  }

  // Collectibles (including keycards): PATH + in bounds + not start/exit + non-colliding
  return { valid: true, reason: null, message: null }
}

/**
 * Validates all active manual placements in `config` against `maze` topology
 * in authoritative runtime stage order.
 */
export function validateAllManualPlacementsAgainstTopology(maze, config) {
  const invalidPlacements = []
  const invalidKeys = new Set()
  const invalidCellKeys = new Set()
  const errors = []

  if (!maze?.grid || !config?.categories) {
    return {
      valid: true,
      invalidPlacements,
      invalidKeys,
      invalidCellKeys,
      errors,
    }
  }

  const enemySafetyZones = getEnemySafetyZonesForMaze(maze)
  const requests = []

  for (const cat of SANDBOX_CATEGORIES) {
    const catItems = config.categories?.[cat.id]?.items || {}
    for (const [itemId, entry] of Object.entries(catItems)) {
      if (
        !entry?.enabled ||
        entry?.quantity === 0 ||
        !isItemQuantityEligible(cat.id, itemId) ||
        !Array.isArray(entry.manualPlacements)
      ) {
        continue
      }
      for (const p of entry.manualPlacements) {
        if (!p || !Number.isInteger(p.row) || !Number.isInteger(p.col)) continue
        requests.push({
          categoryId: cat.id,
          itemId,
          row: p.row,
          col: p.col,
          id: p.id || null,
          stageOrder: getStageOrder(cat.id, itemId),
        })
      }
    }
  }

  // Validate in authoritative runtime stage order so earlier stages claim cells consistently
  requests.sort((a, b) => a.stageOrder - b.stageOrder)

  const claimedCells = new Map() // "row,col" -> { categoryId, itemId }
  const seenItemCoords = new Set() // "catId:itemId:row,col"

  for (let i = 0; i < requests.length; i += 1) {
    const req = requests[i]
    const itemCoordKey = `${req.categoryId}:${req.itemId}:${req.row},${req.col}`
    const cellKey = `${req.row},${req.col}`

    if (seenItemCoords.has(itemCoordKey)) {
      const msg = formatManualTopologyReason('duplicate_manual_coordinate', req)
      invalidPlacements.push({ ...req, reason: 'duplicate_manual_coordinate', message: msg })
      invalidKeys.add(itemCoordKey)
      invalidCellKeys.add(cellKey)
      errors.push(msg)
      continue
    }
    seenItemCoords.add(itemCoordKey)

    const existingOwner = claimedCells.get(cellKey) || null
    if (existingOwner) {
      const msg = formatManualTopologyReason('entity_collision', {
        ...req,
        occupiedBy: existingOwner.itemId,
      })
      invalidPlacements.push({ ...req, reason: 'entity_collision', message: msg })
      invalidKeys.add(itemCoordKey)
      invalidCellKeys.add(cellKey)
      errors.push(msg)
      continue
    }

    const res = validateManualPlacementAgainstTopology(
      maze,
      req.categoryId,
      req.itemId,
      req.row,
      req.col,
      { enemySafetyZones }
    )
    if (!res.valid) {
      invalidPlacements.push({ ...req, reason: res.reason, message: res.message })
      invalidKeys.add(itemCoordKey)
      invalidCellKeys.add(cellKey)
      errors.push(res.message)
      continue
    }

    claimedCells.set(cellKey, { categoryId: req.categoryId, itemId: req.itemId })
  }

  return {
    valid: invalidPlacements.length === 0,
    invalidPlacements,
    invalidKeys,
    invalidCellKeys,
    errors: Array.from(new Set(errors)),
  }
}
