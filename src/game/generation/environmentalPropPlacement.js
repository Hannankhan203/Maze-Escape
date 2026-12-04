import { createRng, shuffleWithRng } from '../../utils/rng.js'
import { CELL_SIZE, PLAYER_RADIUS } from '../world/worldCoords.js'
import { placeHazards } from './hazardPlacement.js'
import { CELL_TYPES } from './mazeConfig.js'
import { exploreReachableCells } from './pathfinder.js'
import { sortCandidatesByPreference } from './placementPreferences.js'

export const PROP_TYPES = {
  DESK_BROKEN: 'desk_broken',
  CHAIR_BROKEN: 'chair_broken',
  CHAIR_OVERTURNED: 'chair_overturned',
  FILING_CABINET: 'filing_cabinet',
  FILING_CABINET_OVERTURNED: 'filing_cabinet_overturned',
  STORAGE_LOCKER: 'storage_locker',
  STORAGE_SHELF: 'storage_shelf',
  INDUSTRIAL_BARREL: 'industrial_barrel',
  WOODEN_CRATE: 'wooden_crate',
  TOOLBOX: 'toolbox',
  ELECTRICAL_PANEL: 'electrical_panel',
  DEBRIS_PILE: 'debris_pile',
}

const PROP_COUNTS_BY_DENSITY = {
  light: 24,
  medium: 55,
  heavy: 95,
}

const CELL_HALF = CELL_SIZE * 0.5 // 2.0m
// Pilaster plinths in buildMazeCeiling.js sit on even-even wall nodes:
// cornerOffPlinth = 2.0 - 0.25 + 0.04*1.5 = 1.81, halfSize = 0.27 -> outer reach = 2.08 (0.08m into adjacent cell)
// and lateral reach along an even-even wall segment from +/-2.00 down to +/-1.54.
const PILASTER_PLINTH_OUTER_REACH = 0.08
const PILASTER_SEGMENT_INSET = 0.46
const PILASTER_SAFETY_PAD = 0.04
const SIDE_WALL_SAFETY_PAD = 0.06
const OPEN_CORNER_SAFETY_PAD = 0.1
const MIN_CORRIDOR_PASSAGE_WIDTH = PLAYER_RADIUS * 2 + 0.4 // 1.90m minimum clear passage

/**
 * Physical footprint bounds (in unscaled local space with -Z facing the anchor wall,
 * +Z facing into the corridor, and +/-X running laterally along the wall).
 */
export const PROP_PLACEMENT_SPECS = {
  [PROP_TYPES.DESK_BROKEN]: {
    halfWidth: 0.63,
    halfDepthBack: 0.36,
    halfDepthFront: 0.36,
    wallGap: 0.03,
    maxYawJitter: 0.08,
    scaleMin: 0.92,
    scaleMax: 1.06,
    wallMounted: false,
    companions: [
      PROP_TYPES.CHAIR_BROKEN,
      PROP_TYPES.CHAIR_OVERTURNED,
      PROP_TYPES.FILING_CABINET,
      PROP_TYPES.DEBRIS_PILE,
    ],
  },
  [PROP_TYPES.CHAIR_BROKEN]: {
    halfWidth: 0.36,
    halfDepthBack: 0.22,
    halfDepthFront: 0.29,
    wallGap: 0.05,
    maxYawJitter: 0.22,
    scaleMin: 0.94,
    scaleMax: 1.08,
    wallMounted: false,
    companions: [
      PROP_TYPES.DESK_BROKEN,
      PROP_TYPES.DEBRIS_PILE,
      PROP_TYPES.FILING_CABINET,
    ],
  },
  [PROP_TYPES.CHAIR_OVERTURNED]: {
    halfWidth: 0.43,
    halfDepthBack: 0.32,
    halfDepthFront: 0.32,
    wallGap: 0.06,
    maxYawJitter: 0.24,
    scaleMin: 0.94,
    scaleMax: 1.08,
    wallMounted: false,
    companions: [
      PROP_TYPES.DESK_BROKEN,
      PROP_TYPES.DEBRIS_PILE,
      PROP_TYPES.TOOLBOX,
    ],
  },
  [PROP_TYPES.FILING_CABINET]: {
    halfWidth: 0.28,
    halfDepthBack: 0.3,
    halfDepthFront: 0.45,
    wallGap: 0.025,
    maxYawJitter: 0.06,
    scaleMin: 0.94,
    scaleMax: 1.08,
    wallMounted: false,
    companions: [
      PROP_TYPES.DESK_BROKEN,
      PROP_TYPES.CHAIR_BROKEN,
      PROP_TYPES.DEBRIS_PILE,
      PROP_TYPES.FILING_CABINET,
    ],
  },
  [PROP_TYPES.FILING_CABINET_OVERTURNED]: {
    halfWidth: 0.71,
    halfDepthBack: 0.48,
    halfDepthFront: 0.48,
    wallGap: 0.04,
    maxYawJitter: 0.12,
    scaleMin: 0.92,
    scaleMax: 1.04,
    wallMounted: false,
    companions: [
      PROP_TYPES.FILING_CABINET,
      PROP_TYPES.DEBRIS_PILE,
      PROP_TYPES.CHAIR_OVERTURNED,
    ],
  },
  [PROP_TYPES.STORAGE_LOCKER]: {
    halfWidth: 0.59,
    halfDepthBack: 0.28,
    halfDepthFront: 0.48,
    wallGap: 0.025,
    maxYawJitter: 0.05,
    scaleMin: 0.95,
    scaleMax: 1.06,
    wallMounted: false,
    companions: [
      PROP_TYPES.WOODEN_CRATE,
      PROP_TYPES.INDUSTRIAL_BARREL,
      PROP_TYPES.TOOLBOX,
      PROP_TYPES.DEBRIS_PILE,
    ],
  },
  [PROP_TYPES.STORAGE_SHELF]: {
    halfWidth: 0.48,
    halfDepthBack: 0.24,
    halfDepthFront: 0.24,
    wallGap: 0.025,
    maxYawJitter: 0.06,
    scaleMin: 0.94,
    scaleMax: 1.06,
    wallMounted: false,
    companions: [
      PROP_TYPES.WOODEN_CRATE,
      PROP_TYPES.INDUSTRIAL_BARREL,
      PROP_TYPES.TOOLBOX,
      PROP_TYPES.DEBRIS_PILE,
    ],
  },
  [PROP_TYPES.INDUSTRIAL_BARREL]: {
    halfWidth: 0.35,
    halfDepthBack: 0.35,
    halfDepthFront: 0.35,
    wallGap: 0.04,
    maxYawJitter: 0.4,
    scaleMin: 0.94,
    scaleMax: 1.08,
    wallMounted: false,
    companions: [
      PROP_TYPES.WOODEN_CRATE,
      PROP_TYPES.STORAGE_SHELF,
      PROP_TYPES.TOOLBOX,
    ],
  },
  [PROP_TYPES.WOODEN_CRATE]: {
    halfWidth: 0.29,
    halfDepthBack: 0.29,
    halfDepthFront: 0.29,
    wallGap: 0.035,
    maxYawJitter: 0.2,
    scaleMin: 0.92,
    scaleMax: 1.08,
    wallMounted: false,
    companions: [
      PROP_TYPES.INDUSTRIAL_BARREL,
      PROP_TYPES.STORAGE_SHELF,
      PROP_TYPES.TOOLBOX,
      PROP_TYPES.DEBRIS_PILE,
    ],
  },
  [PROP_TYPES.TOOLBOX]: {
    halfWidth: 0.23,
    halfDepthBack: 0.14,
    halfDepthFront: 0.14,
    wallGap: 0.04,
    maxYawJitter: 0.26,
    scaleMin: 0.94,
    scaleMax: 1.1,
    wallMounted: false,
    companions: [
      PROP_TYPES.WOODEN_CRATE,
      PROP_TYPES.STORAGE_SHELF,
      PROP_TYPES.ELECTRICAL_PANEL,
    ],
  },
  [PROP_TYPES.ELECTRICAL_PANEL]: {
    halfWidth: 0.29,
    halfDepthBack: 0.1,
    halfDepthFront: 0.1,
    wallGap: 0.002,
    maxYawJitter: 0,
    scaleMin: 0.95,
    scaleMax: 1.05,
    wallMounted: true,
    companions: [
      PROP_TYPES.TOOLBOX,
      PROP_TYPES.INDUSTRIAL_BARREL,
      PROP_TYPES.DEBRIS_PILE,
    ],
  },
  [PROP_TYPES.DEBRIS_PILE]: {
    halfWidth: 0.44,
    halfDepthBack: 0.35,
    halfDepthFront: 0.3,
    wallGap: 0.05,
    maxYawJitter: 0.35,
    scaleMin: 0.92,
    scaleMax: 1.08,
    wallMounted: false,
    companions: [
      PROP_TYPES.DESK_BROKEN,
      PROP_TYPES.CHAIR_BROKEN,
      PROP_TYPES.FILING_CABINET_OVERTURNED,
    ],
  },
}

/**
 * Authoritative 2D X/Z collision shapes in unscaled prop local space matching
 * `buildEnvironmentalProps.js` silhouettes. Non-solid debris and wall-mounted
 * electrical boxes intentionally omit blocking shapes so corridor navigation stays natural.
 */
export const PROP_COLLIDER_SPECS = {
  [PROP_TYPES.DESK_BROKEN]: [
    { kind: 'obb', x: 0, z: 0, halfW: 0.59, halfD: 0.33, yaw: 0 },
  ],
  [PROP_TYPES.CHAIR_BROKEN]: [
    { kind: 'obb', x: 0, z: 0.025, halfW: 0.21, halfD: 0.23, yaw: 0 },
  ],
  [PROP_TYPES.CHAIR_OVERTURNED]: [
    { kind: 'obb', x: 0, z: 0, halfW: 0.39, halfD: 0.2, yaw: 0.24 },
  ],
  [PROP_TYPES.FILING_CABINET]: [
    { kind: 'obb', x: 0, z: 0.07, halfW: 0.265, halfD: 0.36, yaw: 0 },
  ],
  [PROP_TYPES.FILING_CABINET_OVERTURNED]: [
    { kind: 'obb', x: 0, z: -0.035, halfW: 0.61, halfD: 0.29, yaw: 0.22 },
  ],
  [PROP_TYPES.STORAGE_LOCKER]: [
    { kind: 'obb', x: 0, z: -0.05, halfW: 0.405, halfD: 0.225, yaw: 0, height: 1.8, blocksVision: true, partRole: 'carcass' },
    { kind: 'obb', x: 0.2588, z: 0.3103, halfW: 0.186, halfD: 0.022, yaw: 0.82, height: 1.66, blocksVision: false, partRole: 'open_door' },
  ],
  [PROP_TYPES.STORAGE_SHELF]: [
    { kind: 'obb', x: 0, z: 0, halfW: 0.46, halfD: 0.22, yaw: 0, height: 1.44, blocksVision: false, partRole: 'frame' },
  ],
  [PROP_TYPES.INDUSTRIAL_BARREL]: [
    { kind: 'obb', x: 0, z: 0, halfW: 0.324, halfD: 0.324, yaw: 0, height: 0.896, blocksVision: false, partRole: 'shell' },
  ],
  [PROP_TYPES.WOODEN_CRATE]: [
    { kind: 'obb', x: 0, z: 0, halfW: 0.282, halfD: 0.282, yaw: 0, height: 0.562, blocksVision: false, partRole: 'carcass' },
  ],
  [PROP_TYPES.TOOLBOX]: [
    { kind: 'obb', x: 0, z: 0, halfW: 0.225, halfD: 0.135, yaw: 0, height: 0.275, blocksVision: false, partRole: 'body' },
  ],
  [PROP_TYPES.ELECTRICAL_PANEL]: [],
  [PROP_TYPES.DEBRIS_PILE]: [],
}

// Weighted prop selection prioritizing office furniture, desks, chairs, filing cabinets, and lockers over boxes
const PROP_WEIGHTED_POOL = [
  { type: PROP_TYPES.DESK_BROKEN, weight: 18 },
  { type: PROP_TYPES.CHAIR_BROKEN, weight: 14 },
  { type: PROP_TYPES.CHAIR_OVERTURNED, weight: 14 },
  { type: PROP_TYPES.FILING_CABINET, weight: 17 },
  { type: PROP_TYPES.FILING_CABINET_OVERTURNED, weight: 3 },
  { type: PROP_TYPES.STORAGE_LOCKER, weight: 10 },
  { type: PROP_TYPES.STORAGE_SHELF, weight: 8 },
  { type: PROP_TYPES.INDUSTRIAL_BARREL, weight: 6 },
  { type: PROP_TYPES.WOODEN_CRATE, weight: 4 },
  { type: PROP_TYPES.TOOLBOX, weight: 3 },
  { type: PROP_TYPES.ELECTRICAL_PANEL, weight: 6 },
  { type: PROP_TYPES.DEBRIS_PILE, weight: 4 },
]

function pickWeightedProp(rng, preferredTypes = null) {
  if (Array.isArray(preferredTypes) && preferredTypes.length > 0 && rng() < 0.65) {
    return preferredTypes[Math.floor(rng() * preferredTypes.length)]
  }
  const totalWeight = PROP_WEIGHTED_POOL.reduce((sum, item) => sum + item.weight, 0)
  let roll = rng() * totalWeight
  for (let i = 0; i < PROP_WEIGHTED_POOL.length; i += 1) {
    roll -= PROP_WEIGHTED_POOL[i].weight
    if (roll <= 0) {
      return PROP_WEIGHTED_POOL[i].type
    }
  }
  return PROP_TYPES.DESK_BROKEN
}

// Cardinal wall directions with outward normal (nx, nz) from cell center toward wall
// and lateral tangent (tx, tz) running along that wall face.
// Yaw rotates local -Z toward (nx, nz), so local +Z faces cleanly into the corridor.
const CARDINAL_DIRS = [
  { name: 'north', dRow: -1, dCol: 0, nx: 0, nz: -1, tx: 1, tz: 0, yaw: 0 },
  { name: 'south', dRow: 1, dCol: 0, nx: 0, nz: 1, tx: 1, tz: 0, yaw: Math.PI },
  { name: 'west', dRow: 0, dCol: -1, nx: -1, nz: 0, tx: 0, tz: 1, yaw: Math.PI / 2 },
  { name: 'east', dRow: 0, dCol: 1, nx: 1, nz: 0, tx: 0, tz: 1, yaw: -Math.PI / 2 },
]

const ORTHOGONAL_NEIGHBORS = [
  { dRow: -1, dCol: 0 },
  { dRow: 1, dCol: 0 },
  { dRow: 0, dCol: -1 },
  { dRow: 0, dCol: 1 },
]

function parseKey(key) {
  const [rowStr, colStr] = key.split(',')
  return { row: Number(rowStr), col: Number(colStr) }
}

function isWallAt(grid, r, c) {
  const rows = grid.length
  const cols = grid[0].length
  return r < 0 || r >= rows || c < 0 || c >= cols || grid[r][c] === CELL_TYPES.WALL
}

function isEvenWallNode(grid, r, c) {
  const rows = grid.length
  const cols = grid[0].length
  return (
    r >= 0 &&
    r < rows &&
    c >= 0 &&
    c < cols &&
    r % 2 === 0 &&
    c % 2 === 0 &&
    grid[r][c] === CELL_TYPES.WALL
  )
}

function getValidWallNeighbors(grid, row, col) {
  const wallNeighbors = []
  for (let i = 0; i < CARDINAL_DIRS.length; i += 1) {
    const dir = CARDINAL_DIRS[i]
    if (isWallAt(grid, row + dir.dRow, col + dir.dCol)) {
      wallNeighbors.push(dir)
    }
  }
  return wallNeighbors
}

/**
 * Computes valid lateral [minT, maxT] placement bounds along `wallDir` within cell `(row, col)`
 * accounting for side walls, open corner transitions, and protruding wall-engaged pilasters
 * generated by `buildMazeCeiling.js`.
 */
function computeWallLateralBounds(grid, row, col, wallDir) {
  const wr = row + wallDir.dRow
  const wc = col + wallDir.dCol

  let minT = -CELL_HALF
  let maxT = CELL_HALF

  // Case 1: The wall segment itself is an even-even pillar node -> corner pilasters occupy
  // [-2.08, -1.54] and [+1.54, +2.08] at both ends along the wall face.
  const wallIsEvenNode = isEvenWallNode(grid, wr, wc)

  for (const sign of [-1, 1]) {
    const sideR = row + sign * wallDir.tz
    const sideC = col + sign * wallDir.tx
    const diagR = wr + sign * wallDir.tz
    const diagC = wc + sign * wallDir.tx

    let inset = OPEN_CORNER_SAFETY_PAD
    if (wallIsEvenNode) {
      inset = Math.max(inset, PILASTER_SEGMENT_INSET + PILASTER_SAFETY_PAD)
    } else if (isWallAt(grid, sideR, sideC)) {
      inset = Math.max(inset, SIDE_WALL_SAFETY_PAD)
      if (isEvenWallNode(grid, diagR, diagC)) {
        inset = Math.max(inset, PILASTER_PLINTH_OUTER_REACH + PILASTER_SAFETY_PAD)
      }
    } else if (isEvenWallNode(grid, diagR, diagC)) {
      inset = Math.max(inset, PILASTER_PLINTH_OUTER_REACH + PILASTER_SAFETY_PAD)
    }

    if (sign < 0) {
      minT = Math.max(minT, -CELL_HALF + inset)
    } else {
      maxT = Math.min(maxT, CELL_HALF - inset)
    }
  }

  return { minT, maxT }
}

const DESK_BROKEN_STRUCTURAL_VARIANTS = Object.freeze([
  { id: 'intact_4leg', weight: 14, defaultCorner: 'none' },
  { id: 'front_left_broken', weight: 20, defaultCorner: 'FL' },
  { id: 'front_right_broken', weight: 20, defaultCorner: 'FR' },
  { id: 'rear_corner_damaged', weight: 18, defaultCorner: 'BL' },
  { id: 'two_leg_collapsed', weight: 15, defaultCorner: 'right_side' },
  { id: 'warped_split_top', weight: 13, defaultCorner: 'BR' },
])

const DESK_DRAWER_STATES = Object.freeze([
  { id: 'closed', weight: 22, extraFront: 0 },
  { id: 'slightly_open', weight: 24, extraFront: 0.04 },
  { id: 'half_open', weight: 18, extraFront: 0.09 },
  { id: 'crooked', weight: 14, extraFront: 0.075 },
  { id: 'detached_face', weight: 12, extraFront: 0.07 },
  { id: 'exposed_rails', weight: 10, extraFront: 0 },
])

const DESK_DAMAGE_STYLES = Object.freeze([
  { id: 'aged_clean', weight: 18 },
  { id: 'pre_cracked', weight: 28 },
  { id: 'weakened', weight: 22 },
  { id: 'termite_rot', weight: 18 },
  { id: 'water_stained', weight: 14 },
])

const DESK_LAYOUT_MODES = Object.freeze([
  { id: 'wall_backed', weight: 46 },
  { id: 'angled_wall', weight: 24 },
  { id: 'facing_wall', weight: 16 },
  { id: 'breadthwise', weight: 14 },
])

function pickWeightedEntry(rng, entries) {
  let total = 0
  for (let i = 0; i < entries.length; i += 1) {
    total += entries[i].weight
  }
  let roll = rng() * total
  for (let i = 0; i < entries.length; i += 1) {
    roll -= entries[i].weight
    if (roll <= 0) {
      return entries[i]
    }
  }
  return entries[0]
}

function resolveDeskBrokenMetadata(rng) {
  const structural = pickWeightedEntry(rng, DESK_BROKEN_STRUCTURAL_VARIANTS)
  let damagedCorner = structural.defaultCorner
  if (structural.id === 'rear_corner_damaged') {
    damagedCorner = rng() < 0.5 ? 'BL' : 'BR'
  } else if (structural.id === 'two_leg_collapsed') {
    damagedCorner = rng() < 0.45 ? 'left_side' : 'right_side'
  } else if (structural.id === 'warped_split_top') {
    const cornerRoll = rng()
    damagedCorner = cornerRoll < 0.34 ? 'BR' : cornerRoll < 0.68 ? 'FL' : 'FR'
  }

  const drawerPicked = pickWeightedEntry(rng, DESK_DRAWER_STATES)
  let damageStyle = pickWeightedEntry(rng, DESK_DAMAGE_STYLES).id
  if (structural.id === 'warped_split_top' && damageStyle === 'aged_clean') {
    damageStyle = 'pre_cracked'
  }

  const paperLayout = Math.floor(rng() * 6) % 6
  const woodTint = Math.round((0.88 + rng() * 0.16) * 1000) / 1000
  const preferredLayout = pickWeightedEntry(rng, DESK_LAYOUT_MODES).id
  const layoutTurnSign = rng() < 0.5 ? -1 : 1
  const jitterNorm = (rng() - 0.5) * 2
  const lateralRoll = rng()

  return {
    structuralVariant: structural.id,
    damagedCorner,
    drawerState: drawerPicked.id,
    drawerExtraFront: drawerPicked.extraFront,
    damageStyle,
    paperLayout,
    woodTint,
    preferredLayout,
    layoutTurnSign,
    jitterNorm,
    lateralRoll,
  }
}

function resolveDeskYawDelta(deskMeta, layoutMode) {
  // Orient the damaged corner toward the corridor wall when the wall supports/braces it.
  const corner = deskMeta.damagedCorner
  let sign = deskMeta.layoutTurnSign

  if (layoutMode === 'wall_backed') {
    return deskMeta.jitterNorm * 0.1
  }
  if (layoutMode === 'angled_wall') {
    if (corner === 'FL' || corner === 'BL' || corner === 'left_side') {
      sign = -1
    } else if (corner === 'FR' || corner === 'BR' || corner === 'right_side') {
      sign = 1
    }
    const mag = 0.24 + Math.abs(deskMeta.jitterNorm) * 0.22
    return sign * mag
  }
  if (layoutMode === 'facing_wall') {
    return Math.PI + deskMeta.jitterNorm * 0.15
  }
  // breadthwise: +PI/2 puts desk local +X (right side) against wall; -PI/2 puts local -X (left side) against wall
  if (corner === 'FR' || corner === 'BR' || corner === 'right_side') {
    sign = 1
  } else if (corner === 'FL' || corner === 'BL' || corner === 'left_side') {
    sign = -1
  }
  return sign * (Math.PI * 0.5) + deskMeta.jitterNorm * 0.07
}

function buildDeskColliderShapes(deskMeta, drawerState) {
  const halfW = deskMeta.structuralVariant === 'two_leg_collapsed' ? 0.58 : 0.59
  const protrudingDrawer =
    drawerState === 'half_open' ||
    drawerState === 'crooked' ||
    drawerState === 'detached_face'
  if (protrudingDrawer) {
    return [{ kind: 'obb', x: 0, z: 0.03, halfW, halfD: 0.36, yaw: 0 }]
  }
  return [{ kind: 'obb', x: 0, z: 0, halfW, halfD: 0.33, yaw: 0 }]
}

const CHAIR_BROKEN_STRUCTURAL_VARIANTS = Object.freeze([
  { id: 'intact_aged', weight: 16, defaultCorner: 'none' },
  { id: 'bent_front_right', weight: 18, defaultCorner: 'FR' },
  { id: 'bent_front_left', weight: 16, defaultCorner: 'FL' },
  { id: 'snapped_rear_leg', weight: 16, defaultCorner: 'BR' },
  { id: 'snapped_front_leg', weight: 14, defaultCorner: 'FR' },
  { id: 'detached_backrest', weight: 12, defaultCorner: 'BR' },
  { id: 'collapsed_partial', weight: 8, defaultCorner: 'front_pair' },
])

const CHAIR_OVERTURNED_POSES = Object.freeze([
  { id: 'side_left', weight: 14 },
  { id: 'side_right', weight: 14 },
  { id: 'backward', weight: 12 },
  { id: 'forward_tipped', weight: 10 },
  { id: 'diagonal_left', weight: 6 },
  { id: 'diagonal_right', weight: 6 },
  { id: 'upside_down', weight: 10 },
  { id: 'wall_supported', weight: 8 },
  { id: 'corner_supported', weight: 6 },
  { id: 'collapsed_splayed', weight: 8 },
  { id: 'prop_supported', weight: 3 },
  { id: 'under_desk', weight: 3 },
])

const CHAIR_OVERTURNED_DAMAGE_PRESETS = Object.freeze([
  { id: 'intact_fallen', weight: 18 },
  { id: 'snapped_leg_floor', weight: 22 },
  { id: 'multi_broken_legs', weight: 12 },
  { id: 'cracked_slat', weight: 14 },
  { id: 'bent_frame', weight: 12 },
  { id: 'missing_slat_split_seat', weight: 10 },
  { id: 'detached_backrest_collapsed', weight: 12 },
])

const CHAIR_OVERTURNED_COLLAPSE_LEVELS = Object.freeze([
  { id: 'folded_low', weight: 36 },
  { id: 'splayed_flat', weight: 36 },
  { id: 'crushed_detached_back', weight: 28 },
])

const CHAIR_SEAT_STYLES = Object.freeze([
  { id: 'worn_aged', weight: 36 },
  { id: 'split_plank', weight: 24 },
  { id: 'corner_chipped', weight: 22 },
  { id: 'water_warped', weight: 18 },
])

const CHAIR_BACKREST_STYLES = Object.freeze([
  { id: 'two_slat_intact', weight: 24 },
  { id: 'two_slat_cracked', weight: 32 },
  { id: 'missing_upper_slat', weight: 24 },
  { id: 'split_lower_slat', weight: 20 },
])

const CHAIR_STRETCHER_STYLES = Object.freeze([
  { id: 'intact', weight: 40 },
  { id: 'bent_sagging', weight: 34 },
  { id: 'snapped_dangling', weight: 26 },
])

const CHAIR_BROKEN_LAYOUT_MODES = Object.freeze([
  { id: 'wall_backed', weight: 26 },
  { id: 'angled_outward', weight: 20 },
  { id: 'angled_wall', weight: 16 },
  { id: 'facing_wall', weight: 14 },
  { id: 'parallel_wall', weight: 10 },
  { id: 'sideways', weight: 8 },
  { id: 'leaning_wall', weight: 6 },
])

const CHAIR_OVERTURNED_LAYOUT_MODES = Object.freeze([
  { id: 'angled_corridor', weight: 38 },
  { id: 'wall_parallel', weight: 26 },
  { id: 'sideways_out', weight: 20 },
  { id: 'wall_facing', weight: 16 },
])

const CHAIR_OVERTURNED_STANDALONE_FALLBACKS = Object.freeze([
  'diagonal_left',
  'diagonal_right',
  'side_right',
  'side_left',
  'backward',
  'forward_tipped',
])

const PROP_SUPPORTED_HOST_TYPES = new Set([
  PROP_TYPES.DESK_BROKEN,
  PROP_TYPES.WOODEN_CRATE,
  PROP_TYPES.INDUSTRIAL_BARREL,
  PROP_TYPES.FILING_CABINET,
  PROP_TYPES.STORAGE_SHELF,
  PROP_TYPES.STORAGE_LOCKER,
])

function resolveChairBrokenMetadata(rng) {
  const structural = pickWeightedEntry(rng, CHAIR_BROKEN_STRUCTURAL_VARIANTS)
  let damagedCorner = structural.defaultCorner
  if (structural.id === 'snapped_rear_leg') {
    damagedCorner = rng() < 0.5 ? 'BL' : 'BR'
  } else if (structural.id === 'snapped_front_leg') {
    damagedCorner = rng() < 0.5 ? 'FL' : 'FR'
  } else if (structural.id === 'collapsed_partial') {
    const roll = rng()
    damagedCorner = roll < 0.44 ? 'front_pair' : roll < 0.72 ? 'left_side' : 'right_side'
  } else if (structural.id === 'detached_backrest') {
    damagedCorner = rng() < 0.5 ? 'BL' : 'BR'
  }

  let seatStyle = pickWeightedEntry(rng, CHAIR_SEAT_STYLES).id
  let backrestStyle = pickWeightedEntry(rng, CHAIR_BACKREST_STYLES).id
  let stretcherStyle = pickWeightedEntry(rng, CHAIR_STRETCHER_STYLES).id

  if (structural.id === 'intact_aged') {
    if (seatStyle === 'split_plank' && rng() < 0.6) seatStyle = 'worn_aged'
    if (backrestStyle === 'missing_upper_slat' && rng() < 0.65) backrestStyle = 'two_slat_intact'
    if (stretcherStyle === 'snapped_dangling' && rng() < 0.7) stretcherStyle = 'intact'
  } else if (structural.id === 'detached_backrest') {
    backrestStyle = 'leaning_detached'
  } else if (structural.id === 'collapsed_partial') {
    if (stretcherStyle === 'intact') stretcherStyle = 'snapped_dangling'
    if (seatStyle === 'worn_aged' && rng() < 0.5) seatStyle = 'split_plank'
  }

  const woodTint = Math.round((0.88 + rng() * 0.16) * 1000) / 1000
  const preferredLayout = pickWeightedEntry(rng, CHAIR_BROKEN_LAYOUT_MODES).id
  const layoutTurnSign = rng() < 0.5 ? -1 : 1
  const jitterNorm = (rng() - 0.5) * 2
  const lateralRoll = rng()
  const tipRoll = rng()
  const wobbleFreqRoll = rng()

  let stabilityProfile = 'stable'
  let wobbleEligible = false
  let wobbleAxis = 'diagonal'
  let wobbleAmp = 0

  if (
    structural.id === 'bent_front_right' ||
    structural.id === 'bent_front_left' ||
    structural.id === 'snapped_rear_leg' ||
    structural.id === 'snapped_front_leg'
  ) {
    stabilityProfile = 'unstable'
    wobbleEligible = true
    wobbleAxis =
      structural.id === 'snapped_rear_leg'
        ? 'z'
        : structural.id === 'bent_front_right' || structural.id === 'bent_front_left'
          ? 'diagonal'
          : 'x'
    wobbleAmp = Math.round((0.022 + wobbleFreqRoll * 0.018) * 10000) / 10000
  } else if (structural.id === 'detached_backrest') {
    stabilityProfile = 'slightly_unstable'
    wobbleEligible = true
    wobbleAxis = 'backrest'
    wobbleAmp = Math.round((0.018 + wobbleFreqRoll * 0.014) * 10000) / 10000
  } else if (structural.id === 'collapsed_partial') {
    stabilityProfile = 'stable_collapsed'
  }

  const detachedParts = []
  if (
    structural.id === 'snapped_rear_leg' ||
    structural.id === 'snapped_front_leg' ||
    structural.id === 'collapsed_partial'
  ) {
    detachedParts.push('chair-broken-leg')
  }
  if (structural.id === 'detached_backrest') {
    detachedParts.push('chair-backrest')
  }
  if (
    backrestStyle === 'missing_upper_slat' &&
    structural.id !== 'intact_aged'
  ) {
    detachedParts.push('chair-broken-slat')
  }

  return {
    isOverturned: false,
    variant: structural.id,
    damagedCorner,
    seatStyle,
    backrestStyle,
    stretcherStyle,
    woodTint,
    preferredLayout,
    layoutTurnSign,
    jitterNorm,
    lateralRoll,
    tipRoll,
    stabilityProfile,
    wobbleConfig: {
      eligible: wobbleEligible,
      axis: wobbleAxis,
      amplitudeRad: wobbleAmp,
      frequencyHz: Math.round((1.6 + wobbleFreqRoll * 1.4) * 100) / 100,
    },
    detachedParts,
  }
}

function resolveChairOverturnedMetadata(rng) {
  const pose = pickWeightedEntry(rng, CHAIR_OVERTURNED_POSES).id
  let damagePreset = pickWeightedEntry(rng, CHAIR_OVERTURNED_DAMAGE_PRESETS).id
  const collapseLevel =
    pose === 'collapsed_splayed'
      ? pickWeightedEntry(rng, CHAIR_OVERTURNED_COLLAPSE_LEVELS).id
      : null

  if (pose === 'collapsed_splayed' && damagePreset === 'intact_fallen') {
    damagePreset = collapseLevel === 'crushed_detached_back' ? 'detached_backrest_collapsed' : 'multi_broken_legs'
  } else if (pose === 'under_desk' && damagePreset === 'detached_backrest_collapsed') {
    damagePreset = rng() < 0.5 ? 'snapped_leg_floor' : 'cracked_slat'
  }

  const cornerChoices =
    pose === 'side_left' || pose === 'diagonal_left'
      ? ['FR', 'BR']
      : pose === 'side_right' || pose === 'diagonal_right'
        ? ['FL', 'BL']
        : pose === 'backward' || pose === 'wall_supported'
          ? ['FL', 'FR']
          : ['BL', 'BR']
  const damagedCorner = cornerChoices[Math.floor(rng() * cornerChoices.length) % cornerChoices.length]
  const multiBrokenPair =
    damagedCorner === 'FL' || damagedCorner === 'FR'
      ? (rng() < 0.5 ? 'front_pair' : 'diag_fl_br')
      : (rng() < 0.5 ? 'rear_pair' : 'diag_fr_bl')

  let seatStyle = pickWeightedEntry(rng, CHAIR_SEAT_STYLES).id
  let backrestStyle = pickWeightedEntry(rng, CHAIR_BACKREST_STYLES).id
  let stretcherStyle = pickWeightedEntry(rng, CHAIR_STRETCHER_STYLES).id

  if (damagePreset === 'missing_slat_split_seat') {
    seatStyle = 'split_plank'
    backrestStyle = 'missing_upper_slat'
  } else if (damagePreset === 'cracked_slat') {
    backrestStyle = 'two_slat_cracked'
  } else if (damagePreset === 'bent_frame') {
    stretcherStyle = 'bent_sagging'
  } else if (damagePreset === 'intact_fallen') {
    seatStyle = rng() < 0.7 ? 'worn_aged' : 'corner_chipped'
    backrestStyle = rng() < 0.68 ? 'two_slat_intact' : 'two_slat_cracked'
    stretcherStyle = 'intact'
  } else if (damagePreset === 'multi_broken_legs') {
    stretcherStyle = rng() < 0.65 ? 'snapped_dangling' : 'bent_sagging'
  } else if (damagePreset === 'detached_backrest_collapsed') {
    backrestStyle = 'leaning_detached'
    stretcherStyle = rng() < 0.6 ? 'snapped_dangling' : 'bent_sagging'
    if (seatStyle === 'worn_aged' && rng() < 0.6) seatStyle = 'split_plank'
  }

  // Deterministic sub-variant for upright/inverted/propped pose angles (0..2 quantized for geometry cache efficiency)
  const poseSubVariant = Math.floor(rng() * 3) % 3
  // Small quantized resting-angle variation (0..4 -> -0.04, -0.02, 0, +0.02, +0.04)
  const restJitterIdx = Math.floor(rng() * 5) % 5
  const woodTint = Math.round((0.88 + rng() * 0.16) * 1000) / 1000
  const preferredLayout = pickWeightedEntry(rng, CHAIR_OVERTURNED_LAYOUT_MODES).id
  const layoutTurnSign = rng() < 0.5 ? -1 : 1
  const jitterNorm = (rng() - 0.5) * 2
  const lateralRoll = rng()
  const animRoll = rng()
  const paperRoll = rng()
  const detachedSideSign = rng() < 0.5 ? -1 : 1

  const detachedParts = []
  if (damagePreset === 'snapped_leg_floor' || damagePreset === 'multi_broken_legs') {
    detachedParts.push('chair-broken-leg')
  }
  if (
    damagePreset === 'missing_slat_split_seat' ||
    (backrestStyle === 'missing_upper_slat' && damagePreset !== 'intact_fallen')
  ) {
    detachedParts.push('chair-broken-slat')
  }
  if (
    damagePreset === 'detached_backrest_collapsed' ||
    (pose === 'collapsed_splayed' && collapseLevel === 'crushed_detached_back')
  ) {
    detachedParts.push('chair-detached-backrest')
  }
  const hasScatteredPaper =
    damagePreset !== 'intact_fallen' &&
    pose !== 'under_desk' &&
    paperRoll < 0.24
  if (hasScatteredPaper) {
    detachedParts.push('chair-scattered-paper')
  }

  // Future animation metadata split: 85% static, 10% subtle wobble/rock, 5% one-time floor slip/settle
  let stabilityProfile = 'fallen_resting'
  let wobbleConfig = {
    eligible: false,
    axis: 'none',
    amplitudeRad: 0,
    frequencyHz: 0,
  }
  let slipEligible = false

  if (animRoll < 0.1) {
    stabilityProfile = 'fallen_rocking'
    wobbleConfig = {
      eligible: true,
      axis: pose === 'upside_down' || pose === 'backward' || pose === 'forward_tipped' ? 'pitch' : 'roll',
      amplitudeRad: Math.round((0.011 + (animRoll / 0.1) * 0.008) * 10000) / 10000,
      frequencyHz: Math.round((1.15 + (animRoll / 0.1) * 0.65) * 100) / 100,
    }
  } else if (animRoll < 0.15 && pose !== 'under_desk') {
    stabilityProfile = 'fallen_unstable_settle'
    slipEligible = true
  }

  return {
    isOverturned: true,
    variant: pose,
    fallenPose: pose,
    poseSubVariant,
    collapseLevel,
    restJitterIdx,
    damagePreset,
    damagedCorner,
    multiBrokenPair,
    detachedSideSign,
    seatStyle,
    backrestStyle,
    stretcherStyle,
    woodTint,
    preferredLayout,
    layoutTurnSign,
    jitterNorm,
    lateralRoll,
    hasScatteredPaper,
    stabilityProfile,
    wobbleConfig,
    slipEligible,
    detachedParts,
  }
}

function buildChairLayoutSequence(chairMeta, fallenPose = null) {
  if (chairMeta.isOverturned) {
    const pose = fallenPose || chairMeta.fallenPose
    if (pose === 'wall_supported' || pose === 'corner_supported' || pose === 'prop_supported') {
      return [pose]
    }
    if (pose === 'under_desk') {
      return ['under_desk']
    }
    return chairMeta.preferredLayout === 'angled_corridor'
      ? ['angled_corridor', 'wall_parallel']
      : [chairMeta.preferredLayout, 'angled_corridor', 'wall_parallel']
  }

  const pref = chairMeta.preferredLayout
  const canLean =
    chairMeta.variant !== 'collapsed_partial' &&
    chairMeta.variant !== 'snapped_rear_leg'
  if (pref === 'leaning_wall') {
    return canLean
      ? ['leaning_wall', 'wall_backed']
      : ['angled_wall', 'wall_backed']
  }
  if (pref === 'wall_backed') {
    return ['wall_backed']
  }
  return [pref, 'wall_backed']
}

function resolveChairYawDelta(chairMeta, layoutMode, fallenPose = null) {
  const sign = chairMeta.layoutTurnSign
  const j = chairMeta.jitterNorm

  if (chairMeta.isOverturned) {
    const pose = fallenPose || chairMeta.fallenPose
    if (pose === 'wall_supported' || layoutMode === 'wall_supported') {
      return j * 0.06
    }
    if (pose === 'diagonal_left' || pose === 'diagonal_right') {
      const baseDiag = pose === 'diagonal_left' ? 0.36 : -0.36
      if (layoutMode === 'wall_parallel') {
        return baseDiag + j * 0.14
      }
      if (layoutMode === 'sideways_out') {
        return sign * (Math.PI * 0.5) + baseDiag * 0.6 + j * 0.12
      }
      if (layoutMode === 'wall_facing') {
        return Math.PI + baseDiag * 0.5 + j * 0.16
      }
      return sign * (0.34 + Math.abs(j) * 0.32)
    }
    if (layoutMode === 'wall_parallel') {
      return j * 0.14
    }
    if (layoutMode === 'sideways_out') {
      return sign * (Math.PI * 0.5) + j * 0.14
    }
    if (layoutMode === 'wall_facing') {
      return Math.PI + j * 0.22
    }
    // angled_corridor
    return sign * (0.28 + Math.abs(j) * 0.36)
  }

  if (layoutMode === 'leaning_wall') {
    return j * 0.08
  }
  if (layoutMode === 'wall_backed') {
    return j * 0.14
  }
  if (layoutMode === 'facing_wall') {
    return Math.PI + j * 0.16
  }
  if (layoutMode === 'parallel_wall') {
    return sign * (Math.PI * 0.5) + j * 0.12
  }
  if (layoutMode === 'sideways') {
    return sign * (Math.PI * 0.5 + 0.22) + j * 0.1
  }
  if (layoutMode === 'angled_wall') {
    return sign * (Math.PI * 0.72 + Math.abs(j) * 0.24)
  }
  // angled_outward
  return sign * (0.34 + Math.abs(j) * 0.36)
}

function getChairOverturnedPoseSpec(chairMeta, fallenPose = null) {
  const pose = fallenPose || chairMeta.fallenPose || 'side_right'
  const detachedBack = Array.isArray(chairMeta.detachedParts) &&
    chairMeta.detachedParts.includes('chair-detached-backrest')

  if (pose === 'backward' || pose === 'forward_tipped') {
    return {
      halfW: 0.21,
      halfD: 0.4,
      footW: 0.23,
      footBack: 0.42,
      footFront: 0.42,
      shapeYaw: 0,
      height: 0.46,
    }
  }
  if (pose === 'upside_down') {
    if (detachedBack) {
      return {
        halfW: 0.22,
        halfD: 0.24,
        footW: 0.25,
        footBack: 0.26,
        footFront: 0.26,
        shapeYaw: 0,
        height: 0.48,
      }
    }
    return {
      halfW: 0.225,
      halfD: 0.33,
      footW: 0.25,
      footBack: 0.35,
      footFront: 0.35,
      shapeYaw: 0,
      height: 0.64,
    }
  }
  if (pose === 'diagonal_left' || pose === 'diagonal_right') {
    const yaw = pose === 'diagonal_left' ? 0.24 : -0.24
    return {
      halfW: 0.36,
      halfD: 0.28,
      footW: 0.41,
      footBack: 0.34,
      footFront: 0.34,
      shapeYaw: yaw,
      height: 0.56,
    }
  }
  if (pose === 'wall_supported' || pose === 'prop_supported') {
    const isSideLean = chairMeta.poseSubVariant === 1
    return isSideLean
      ? {
          halfW: 0.31,
          halfD: 0.24,
          footW: 0.34,
          footBack: 0.26,
          footFront: 0.26,
          shapeYaw: 0,
          height: 0.68,
        }
      : {
          halfW: 0.225,
          halfD: 0.35,
          footW: 0.25,
          footBack: 0.37,
          footFront: 0.37,
          shapeYaw: 0,
          height: 0.68,
        }
  }
  if (pose === 'corner_supported') {
    return {
      halfW: 0.32,
      halfD: 0.28,
      footW: 0.36,
      footBack: 0.32,
      footFront: 0.32,
      shapeYaw: 0,
      height: 0.64,
    }
  }
  if (pose === 'collapsed_splayed') {
    return {
      halfW: 0.31,
      halfD: 0.3,
      footW: 0.35,
      footBack: 0.34,
      footFront: 0.34,
      shapeYaw: 0,
      height: 0.44,
    }
  }
  if (pose === 'under_desk') {
    return {
      halfW: 0.22,
      halfD: 0.35,
      footW: 0.24,
      footBack: 0.37,
      footFront: 0.37,
      shapeYaw: 0,
      height: 0.44,
    }
  }
  // canonical 'side_left' | 'side_right'
  return {
    halfW: 0.4,
    halfD: 0.21,
    footW: 0.42,
    footBack: 0.23,
    footFront: 0.23,
    shapeYaw: 0,
    height: 0.45,
  }
}

function getChairFootprintHalfExtents(chairMeta, layoutMode, fallenPose = null) {
  if (chairMeta.isOverturned) {
    const spec = getChairOverturnedPoseSpec(chairMeta, fallenPose)
    const hasDetachedBack =
      Array.isArray(chairMeta.detachedParts) &&
      chairMeta.detachedParts.includes('chair-detached-backrest')
    const extraBackPad = hasDetachedBack ? 0.24 : 0
    return {
      hw: spec.footW + extraBackPad,
      hb: spec.footBack,
      hf: spec.footFront + extraBackPad * 0.35,
    }
  }
  if (layoutMode === 'leaning_wall') {
    return { hw: 0.23, hb: 0.28, hf: 0.24 }
  }
  if (chairMeta.variant === 'collapsed_partial') {
    return { hw: 0.24, hb: 0.24, hf: 0.29 }
  }
  return { hw: 0.23, hb: 0.22, hf: 0.25 }
}

function buildChairColliderShapes(chairMeta, layoutMode, fallenPose = null) {
  if (chairMeta.isOverturned) {
    const pose = fallenPose || chairMeta.fallenPose
    const spec = getChairOverturnedPoseSpec(chairMeta, pose)
    const shapes = [
      {
        kind: 'obb',
        x: 0,
        z: 0,
        halfW: spec.halfW,
        halfD: spec.halfD,
        yaw: spec.shapeYaw,
        height: spec.height,
        blocksVision: false,
      },
    ]
    const hasDetachedBack =
      Array.isArray(chairMeta.detachedParts) &&
      chairMeta.detachedParts.includes('chair-detached-backrest')
    if (hasDetachedBack) {
      const sideSign = chairMeta.detachedSideSign >= 0 ? 1 : -1
      const backCenterX = sideSign * (spec.halfW + 0.19)
      shapes.push({
        kind: 'obb',
        x: Math.round(backCenterX * 1000) / 1000,
        z: 0.08,
        halfW: 0.145,
        halfD: 0.205,
        yaw: sideSign * 0.18,
        height: 0.26,
        blocksVision: false,
      })
    }
    return shapes
  }
  if (layoutMode === 'leaning_wall') {
    return [{ kind: 'obb', x: 0, z: -0.02, halfW: 0.215, halfD: 0.24, yaw: 0 }]
  }
  if (chairMeta.variant === 'collapsed_partial') {
    return [{ kind: 'obb', x: 0, z: 0.035, halfW: 0.225, halfD: 0.26, yaw: 0 }]
  }
  return [{ kind: 'obb', x: 0, z: 0.02, halfW: 0.215, halfD: 0.23, yaw: 0 }]
}

function resolveChairTipOverData(
  chairMeta,
  layoutMode,
  yawDelta,
  scale,
  lateralT,
  minT,
  maxT,
  normalDist,
  hasOppositeWall,
  oppPilasterReach
) {
  if (chairMeta.isOverturned) {
    return {
      eligible: false,
      initialPose: chairMeta.fallenPose,
      targetPose: null,
      tipAxis: null,
      detachedComponents: [...chairMeta.detachedParts],
      finalShapes: null,
    }
  }

  const noTip = {
    eligible: false,
    initialPose: chairMeta.variant,
    targetPose: null,
    tipAxis: null,
    detachedComponents: [...chairMeta.detachedParts],
    finalShapes: null,
  }

  // Only a small deterministic subset of unstable upright chairs can tip once later
  const unstableVariant =
    chairMeta.variant === 'bent_front_right' ||
    chairMeta.variant === 'bent_front_left' ||
    chairMeta.variant === 'snapped_rear_leg' ||
    chairMeta.variant === 'snapped_front_leg'

  if (!unstableVariant || layoutMode === 'leaning_wall' || chairMeta.tipRoll > 0.35) {
    return noTip
  }

  let tipAxis = 'right'
  let targetPose = 'side_right'
  if (chairMeta.variant === 'bent_front_left') {
    tipAxis = 'left'
    targetPose = 'side_left'
  } else if (chairMeta.variant === 'snapped_rear_leg') {
    tipAxis = 'backward'
    targetPose = 'backward'
  } else if (chairMeta.variant === 'snapped_front_leg') {
    if (layoutMode === 'facing_wall') {
      tipAxis = chairMeta.damagedCorner === 'FL' ? 'left' : 'right'
      targetPose = chairMeta.damagedCorner === 'FL' ? 'side_left' : 'side_right'
    } else {
      tipAxis = 'forward'
      targetPose = 'forward_tipped'
    }
  }

  // Compute local tip center offset and fallen half-extents in chair-local space
  const centerShiftX = tipAxis === 'right' ? 0.2 : tipAxis === 'left' ? -0.2 : 0
  const centerShiftZ = tipAxis === 'forward' ? 0.22 : tipAxis === 'backward' ? -0.2 : 0
  const fallenHW = tipAxis === 'left' || tipAxis === 'right' ? 0.4 : 0.21
  const fallenHD = tipAxis === 'left' || tipAxis === 'right' ? 0.21 : 0.4

  const cosD = Math.cos(yawDelta)
  const sinD = Math.sin(yawDelta)
  let minTLocal = Infinity
  let maxTLocal = -Infinity
  let minZCorr = Infinity
  let maxZCorr = -Infinity
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const lx = centerShiftX + sx * fallenHW
      const lz = centerShiftZ + sz * fallenHD
      const tRot = lx * cosD + lz * sinD
      const zRot = -lx * sinD + lz * cosD
      if (tRot < minTLocal) minTLocal = tRot
      if (tRot > maxTLocal) maxTLocal = tRot
      if (zRot < minZCorr) minZCorr = zRot
      if (zRot > maxZCorr) maxZCorr = zRot
    }
  }

  const tipTMin = lateralT + minTLocal * scale
  const tipTMax = lateralT + maxTLocal * scale
  const tipBackEdgeInCell = normalDist - minZCorr * scale
  const tipFrontEdgeInCell = normalDist - maxZCorr * scale

  // Verify the intended fallen pose stays inside walls/pilasters and maintains >= 1.90m passage
  if (tipTMin < minT || tipTMax > maxT || tipBackEdgeInCell > CELL_HALF - 0.02) {
    return noTip
  }
  if (hasOppositeWall) {
    const clearPassage = tipFrontEdgeInCell - (-CELL_HALF + oppPilasterReach)
    if (clearPassage < MIN_CORRIDOR_PASSAGE_WIDTH) {
      return noTip
    }
  }

  return {
    eligible: true,
    initialPose: chairMeta.variant,
    targetPose,
    tipAxis,
    detachedComponents: [...chairMeta.detachedParts],
    finalShapes: [
      {
        kind: 'obb',
        x: centerShiftX,
        z: centerShiftZ,
        halfW: fallenHW,
        halfD: fallenHD,
        yaw: 0,
      },
    ],
  }
}

function clampPlacement(value, min, max) {
  return value < min ? min : value > max ? max : value
}

function getWorldTransformForDescriptorShapes(shapes, worldX, worldZ, yaw, scale) {
  if (!Array.isArray(shapes) || shapes.length === 0) return []
  const s = Number.isFinite(scale) && scale > 0 ? scale : 1
  const cosY = Math.cos(yaw)
  const sinY = Math.sin(yaw)
  const out = []
  for (let i = 0; i < shapes.length; i += 1) {
    const sh = shapes[i]
    const lx = Number(sh.x) || 0
    const lz = Number(sh.z) || 0
    const cx = worldX + (lx * cosY + lz * sinY) * s
    const cz = worldZ + (-lx * sinY + lz * cosY) * s
    if (sh.kind === 'circle') {
      const r = Math.max(0.02, (Number(sh.radius) || 0.2) * s)
      out.push({
        kind: 'circle',
        cx,
        cz,
        radius: r,
        minX: cx - r,
        maxX: cx + r,
        minZ: cz - r,
        maxZ: cz + r,
      })
    } else {
      const totalYaw = yaw + (Number(sh.yaw) || 0)
      const ux = Math.cos(totalYaw)
      const uz = -Math.sin(totalYaw)
      const vx = Math.sin(totalYaw)
      const vz = Math.cos(totalYaw)
      const halfW = Math.max(0.02, (Number(sh.halfW) || 0.2) * s)
      const halfD = Math.max(0.02, (Number(sh.halfD) || 0.2) * s)
      const envX = Math.abs(ux) * halfW + Math.abs(vx) * halfD
      const envZ = Math.abs(uz) * halfW + Math.abs(vz) * halfD
      out.push({
        kind: 'obb',
        cx,
        cz,
        ux,
        uz,
        vx,
        vz,
        halfW,
        halfD,
        minX: cx - envX,
        maxX: cx + envX,
        minZ: cz - envZ,
        maxZ: cz + envZ,
      })
    }
  }
  return out
}

function getWorldShapesForPlacedEntry(entry) {
  if (!entry) return []
  if (Array.isArray(entry.worldShapes)) {
    return entry.worldShapes
  }
  const desc = entry.descriptor
  if (!desc) return []
  const rawShapes =
    Array.isArray(desc.validationShapes) && desc.validationShapes.length > 0
      ? desc.validationShapes
      : Array.isArray(desc.shapes) && desc.shapes.length > 0
        ? desc.shapes
        : PROP_COLLIDER_SPECS[desc.type]
  if (Array.isArray(rawShapes) && rawShapes.length > 0) {
    entry.worldShapes = getWorldTransformForDescriptorShapes(
      rawShapes,
      entry.worldX,
      entry.worldZ,
      desc.rotationYaw || 0,
      desc.scale || 1
    )
    return entry.worldShapes
  }
  // Fallback box from placement spec (e.g., debris_pile)
  const spec = PROP_PLACEMENT_SPECS[desc.type]
  if (!spec || spec.wallMounted) {
    entry.worldShapes = []
    return entry.worldShapes
  }
  const fallback = [
    {
      kind: 'obb',
      x: 0,
      z: (spec.halfDepthFront - spec.halfDepthBack) * 0.5,
      halfW: spec.halfWidth * 0.9,
      halfD: (spec.halfDepthFront + spec.halfDepthBack) * 0.45,
      yaw: 0,
    },
  ]
  entry.worldShapes = getWorldTransformForDescriptorShapes(
    fallback,
    entry.worldX,
    entry.worldZ,
    desc.rotationYaw || 0,
    desc.scale || 1
  )
  return entry.worldShapes
}

function shapeOverlapsAABB2D(shape, minX, maxX, minZ, maxZ, margin = 0) {
  if (shape.kind === 'circle') {
    const r = shape.radius + margin
    const nx = clampPlacement(shape.cx, minX, maxX)
    const nz = clampPlacement(shape.cz, minZ, maxZ)
    const dx = shape.cx - nx
    const dz = shape.cz - nz
    return dx * dx + dz * dz < r * r - 1e-5
  }
  const hw = shape.halfW + margin
  const hd = shape.halfD + margin
  const boxCx = (minX + maxX) * 0.5
  const boxCz = (minZ + maxZ) * 0.5
  const boxHw = (maxX - minX) * 0.5
  const boxHd = (maxZ - minZ) * 0.5
  const tx = boxCx - shape.cx
  const tz = boxCz - shape.cz
  const envX = Math.abs(shape.ux) * hw + Math.abs(shape.vx) * hd
  if (Math.abs(tx) >= envX + boxHw - 1e-4) return false
  const envZ = Math.abs(shape.uz) * hw + Math.abs(shape.vz) * hd
  if (Math.abs(tz) >= envZ + boxHd - 1e-4) return false
  const projU = Math.abs(tx * shape.ux + tz * shape.uz)
  const boxProjU = boxHw * Math.abs(shape.ux) + boxHd * Math.abs(shape.uz)
  if (projU >= hw + boxProjU - 1e-4) return false
  const projV = Math.abs(tx * shape.vx + tz * shape.vz)
  const boxProjV = boxHw * Math.abs(shape.vx) + boxHd * Math.abs(shape.vz)
  if (projV >= hd + boxProjV - 1e-4) return false
  return true
}

function shapeOverlapsShape2D(a, b, margin = 0) {
  if (
    a.maxX + margin < b.minX ||
    a.minX - margin > b.maxX ||
    a.maxZ + margin < b.minZ ||
    a.minZ - margin > b.maxZ
  ) {
    return false
  }
  if (a.kind === 'circle' && b.kind === 'circle') {
    const dx = a.cx - b.cx
    const dz = a.cz - b.cz
    const r = a.radius + b.radius + margin
    return dx * dx + dz * dz < r * r - 1e-5
  }
  if (a.kind === 'circle' && b.kind === 'obb') {
    const dx = a.cx - b.cx
    const dz = a.cz - b.cz
    const lx = dx * b.ux + dz * b.uz
    const lz = dx * b.vx + dz * b.vz
    const nx = clampPlacement(lx, -b.halfW, b.halfW)
    const nz = clampPlacement(lz, -b.halfD, b.halfD)
    const ex = lx - nx
    const ez = lz - nz
    const r = a.radius + margin
    return ex * ex + ez * ez < r * r - 1e-5
  }
  if (a.kind === 'obb' && b.kind === 'circle') {
    return shapeOverlapsShape2D(b, a, margin)
  }
  const tx = b.cx - a.cx
  const tz = b.cz - a.cz
  const hwA = a.halfW + margin
  const hdA = a.halfD + margin
  for (let k = 0; k < 4; k += 1) {
    const ax = k === 0 ? a.ux : k === 1 ? a.vx : k === 2 ? b.ux : b.vx
    const az = k === 0 ? a.uz : k === 1 ? a.vz : k === 2 ? b.uz : b.vz
    const dist = Math.abs(tx * ax + tz * az)
    const projA =
      hwA * Math.abs(a.ux * ax + a.uz * az) +
      hdA * Math.abs(a.vx * ax + a.vz * az)
    const projB =
      b.halfW * Math.abs(b.ux * ax + b.uz * az) +
      b.halfD * Math.abs(b.vx * ax + b.vz * az)
    if (dist >= projA + projB - 1e-4) {
      return false
    }
  }
  return true
}

function checkChairCellWallAndPilasterClearance(grid, row, col, worldShapes, wallPad = 0.01) {
  if (!Array.isArray(worldShapes) || worldShapes.length === 0) return false
  if (grid[row]?.[col] !== CELL_TYPES.PATH) return false

  const cellCx = col * CELL_SIZE
  const cellCz = row * CELL_SIZE
  let aggMinX = Infinity
  let aggMaxX = -Infinity
  let aggMinZ = Infinity
  let aggMaxZ = -Infinity

  for (let i = 0; i < worldShapes.length; i += 1) {
    const sh = worldShapes[i]
    if (sh.minX < aggMinX) aggMinX = sh.minX
    if (sh.maxX > aggMaxX) aggMaxX = sh.maxX
    if (sh.minZ < aggMinZ) aggMinZ = sh.minZ
    if (sh.maxZ > aggMaxZ) aggMaxZ = sh.maxZ

    // Keep primary anchor and footprint cleanly within cell corridor boundary and clear of walls & pilasters
    for (let dr = -1; dr <= 1; dr += 1) {
      for (let dc = -1; dc <= 1; dc += 1) {
        if (dr === 0 && dc === 0) continue
        const nr = row + dr
        const nc = col + dc
        if (!isWallAt(grid, nr, nc)) continue
        const wMinX = nc * CELL_SIZE - CELL_HALF
        const wMaxX = nc * CELL_SIZE + CELL_HALF
        const wMinZ = nr * CELL_SIZE - CELL_HALF
        const wMaxZ = nr * CELL_SIZE + CELL_HALF
        if (shapeOverlapsAABB2D(sh, wMinX, wMaxX, wMinZ, wMaxZ, wallPad)) {
          return false
        }
        if (isEvenWallNode(grid, nr, nc)) {
          // Corner pilaster plinths sit at (+/-1.81, +/-1.81) with halfSize = 0.27 around even-even wall centers
          const nodeCx = nc * CELL_SIZE
          const nodeCz = nr * CELL_SIZE
          for (const sx of [-1, 1]) {
            for (const sz of [-1, 1]) {
              const px = nodeCx + sx * 1.81
              const pz = nodeCz + sz * 1.81
              const pHalf = 0.27 + wallPad + 0.015
              if (shapeOverlapsAABB2D(sh, px - pHalf, px + pHalf, pz - pHalf, pz + pHalf, 0)) {
                return false
              }
            }
          }
        }
      }
    }
  }

  // Keep prop anchor center strictly inside walkable cell
  const primary = worldShapes[0]
  if (
    Math.abs(primary.cx - cellCx) > CELL_HALF - 0.02 ||
    Math.abs(primary.cz - cellCz) > CELL_HALF - 0.02
  ) {
    return false
  }

  // Enforce >= 1.90m navigable corridor passage across cell (row, col)
  const cellMinX = cellCx - CELL_HALF
  const cellMaxX = cellCx + CELL_HALF
  const cellMinZ = cellCz - CELL_HALF
  const cellMaxZ = cellCz + CELL_HALF

  const wallN = isWallAt(grid, row - 1, col)
  const wallS = isWallAt(grid, row + 1, col)
  const wallW = isWallAt(grid, row, col - 1)
  const wallE = isWallAt(grid, row, col + 1)
  const openN = !wallN
  const openS = !wallS
  const openW = !wallW
  const openE = !wallE
  const openCount = (openN ? 1 : 0) + (openS ? 1 : 0) + (openW ? 1 : 0) + (openE ? 1 : 0)

  const pilN = wallN && isEvenWallNode(grid, row - 1, col) ? PILASTER_PLINTH_OUTER_REACH : 0
  const pilS = wallS && isEvenWallNode(grid, row + 1, col) ? PILASTER_PLINTH_OUTER_REACH : 0
  const pilW = wallW && isEvenWallNode(grid, row, col - 1) ? PILASTER_PLINTH_OUTER_REACH : 0
  const pilE = wallE && isEvenWallNode(grid, row, col + 1) ? PILASTER_PLINTH_OUTER_REACH : 0

  const gapWest = Math.max(0, aggMinX - (cellMinX + pilW))
  const gapEast = Math.max(0, cellMaxX - pilE - aggMaxX)
  const gapNorth = Math.max(0, aggMinZ - (cellMinZ + pilN))
  const gapSouth = Math.max(0, cellMaxZ - pilS - aggMaxZ)
  const clearX = Math.max(gapWest, gapEast)
  const clearZ = Math.max(gapNorth, gapSouth)

  let effectiveClearance = Math.max(clearX, clearZ)
  if (openCount === 1) {
    const openExitGap = openN ? gapNorth : openS ? gapSouth : openW ? gapWest : gapEast
    const sideClear = openN || openS ? clearX : clearZ
    effectiveClearance = Math.max(openExitGap, sideClear)
  } else if ((openN || openS) && !openE && !openW) {
    effectiveClearance = clearX
  } else if ((openE || openW) && !openN && !openS) {
    effectiveClearance = clearZ
  } else if (openCount === 2) {
    const openZGap = openN ? gapNorth : gapSouth
    const openXGap = openW ? gapWest : gapEast
    effectiveClearance = Math.max(openZGap, openXGap, Math.min(clearX, clearZ))
  } else if (openCount === 3) {
    const oppGap = wallN ? gapSouth : wallS ? gapNorth : wallW ? gapEast : gapWest
    effectiveClearance = Math.max(oppGap, Math.min(clearX, clearZ))
  } else if (openCount === 4) {
    effectiveClearance = Math.min(clearX, clearZ)
  }

  return effectiveClearance + 1e-4 >= MIN_CORRIDOR_PASSAGE_WIDTH
}

function overlapsPlacedProps2D(candidateShapes, row, col, placedProps, ignorePropId = null, margin = 0.03) {
  for (let pIdx = 0; pIdx < placedProps.length; pIdx += 1) {
    const other = placedProps[pIdx]
    const otherId = other.descriptor?.id || null
    if (ignorePropId && otherId === ignorePropId) continue
    if (Math.abs(other.descriptor.row - row) > 2 || Math.abs(other.descriptor.col - col) > 2) {
      continue
    }
    const otherShapes = getWorldShapesForPlacedEntry(other)
    for (let i = 0; i < candidateShapes.length; i += 1) {
      for (let j = 0; j < otherShapes.length; j += 1) {
        if (shapeOverlapsShape2D(candidateShapes[i], otherShapes[j], margin)) {
          return true
        }
      }
    }
  }
  return false
}

function buildOverturnedChairDescriptorFromMeta({
  id,
  row,
  col,
  wallSide,
  offsetX,
  offsetZ,
  worldYaw,
  scale,
  chairMeta,
  activePose,
  layoutMode,
  supportType,
  hostPropId,
  shapes,
  grid,
  placedProps,
}) {
  const spec = getChairOverturnedPoseSpec(chairMeta, activePose)
  const initialTransform = {
    offsetX: Math.round(offsetX * 10000) / 10000,
    offsetZ: Math.round(offsetZ * 10000) / 10000,
    rotationYaw: Math.round(worldYaw * 10000) / 10000,
  }
  const safeBounds = {
    maxDistance: 0.14,
    maxRotDelta: 0.14,
    minPassageClearance: MIN_CORRIDOR_PASSAGE_WIDTH,
  }
  let slipConfig = {
    eligible: false,
    direction: [0, 0],
    distance: 0,
    rotDelta: 0,
    initialTransform,
    finalTransform: initialTransform,
    finalShapes: null,
    safeBounds,
  }

  if (
    chairMeta.slipEligible &&
    activePose !== 'under_desk' &&
    activePose !== 'wall_supported' &&
    activePose !== 'corner_supported' &&
    activePose !== 'prop_supported'
  ) {
    const worldX = col * CELL_SIZE + offsetX
    const worldZ = row * CELL_SIZE + offsetZ
    const dist = 0.1 + Math.abs(chairMeta.jitterNorm) * 0.04
    const dirLocalX = chairMeta.detachedSideSign * 0.35
    const dirLocalZ = 0.94
    const cosY = Math.cos(worldYaw)
    const sinY = Math.sin(worldYaw)
    const dxWorld = (dirLocalX * cosY + dirLocalZ * sinY) * dist
    const dzWorld = (-dirLocalX * sinY + dirLocalZ * cosY) * dist
    const rotDelta = chairMeta.layoutTurnSign * (0.08 + Math.abs(chairMeta.jitterNorm) * 0.06)
    const postShapes = getWorldTransformForDescriptorShapes(
      shapes,
      worldX + dxWorld,
      worldZ + dzWorld,
      worldYaw + rotDelta,
      scale
    )
    if (
      checkChairCellWallAndPilasterClearance(grid, row, col, postShapes, 0.015) &&
      !overlapsPlacedProps2D(postShapes, row, col, placedProps, null, 0.025)
    ) {
      const invScale = scale > 0 ? 1 / scale : 1
      const localDx = dirLocalX * dist * invScale
      const localDz = dirLocalZ * dist * invScale
      const cosR = Math.cos(rotDelta)
      const sinR = Math.sin(rotDelta)
      const finalShapes = shapes.map((sh) => {
        const sx = Number(sh.x) || 0
        const sz = Number(sh.z) || 0
        const rx = sx * cosR + sz * sinR
        const rz = -sx * sinR + sz * cosR
        return {
          ...sh,
          x: Math.round((localDx + rx) * 10000) / 10000,
          z: Math.round((localDz + rz) * 10000) / 10000,
          yaw: Math.round(((Number(sh.yaw) || 0) + rotDelta) * 10000) / 10000,
        }
      })
      slipConfig = {
        eligible: true,
        direction: [
          Math.round(dirLocalX * 1000) / 1000,
          Math.round(dirLocalZ * 1000) / 1000,
        ],
        distance: Math.round(dist * 1000) / 1000,
        rotDelta: Math.round(rotDelta * 1000) / 1000,
        initialTransform,
        finalTransform: {
          offsetX: Math.round((offsetX + dxWorld) * 10000) / 10000,
          offsetZ: Math.round((offsetZ + dzWorld) * 10000) / 10000,
          rotationYaw: Math.round((worldYaw + rotDelta) * 10000) / 10000,
        },
        finalShapes,
        safeBounds,
      }
    }
  }

  return {
    id,
    type: PROP_TYPES.CHAIR_OVERTURNED,
    row,
    col,
    wallSide,
    wallMounted: false,
    offsetX: Math.round(offsetX * 10000) / 10000,
    offsetZ: Math.round(offsetZ * 10000) / 10000,
    rotationYaw: Math.round(worldYaw * 10000) / 10000,
    scale: Math.round(scale * 10000) / 10000,
    variant: activePose,
    fallenPose: activePose,
    poseSubVariant: chairMeta.poseSubVariant,
    collapseLevel:
      activePose === 'collapsed_splayed' ? chairMeta.collapseLevel || 'folded_low' : null,
    restJitterIdx: chairMeta.restJitterIdx,
    damagePreset: chairMeta.damagePreset,
    damagedCorner: chairMeta.damagedCorner,
    multiBrokenPair: chairMeta.multiBrokenPair,
    detachedSideSign: chairMeta.detachedSideSign,
    seatStyle: chairMeta.seatStyle,
    backrestStyle: chairMeta.backrestStyle,
    stretcherStyle: chairMeta.stretcherStyle,
    layoutMode,
    supportType,
    hostPropId: hostPropId || null,
    height: spec.height,
    woodTint: chairMeta.woodTint,
    hasScatteredPaper: Boolean(chairMeta.hasScatteredPaper && activePose !== 'under_desk'),
    stabilityProfile:
      slipConfig.eligible || chairMeta.stabilityProfile !== 'fallen_unstable_settle'
        ? chairMeta.stabilityProfile
        : 'fallen_resting',
    wobbleConfig: chairMeta.wobbleConfig,
    slipConfig,
    detachedParts:
      activePose === 'under_desk'
        ? chairMeta.detachedParts.filter((p) => p !== 'chair-scattered-paper')
        : [...chairMeta.detachedParts],
    tipOver: resolveChairTipOverData(chairMeta, layoutMode),
    shapes,
  }
}

function tryBuildCornerSupportedChairPlacement(
  grid,
  row,
  col,
  wallNeighbors,
  chairMeta,
  rng,
  placedProps,
  id
) {
  if (!Array.isArray(wallNeighbors) || wallNeighbors.length < 2) return null
  const pairs = []
  for (let i = 0; i < wallNeighbors.length; i += 1) {
    for (let j = i + 1; j < wallNeighbors.length; j += 1) {
      const a = wallNeighbors[i]
      const b = wallNeighbors[j]
      if (a.nx * b.nx + a.nz * b.nz === 0) {
        pairs.push([a, b])
      }
    }
  }
  if (pairs.length === 0) return null

  const spec = PROP_PLACEMENT_SPECS[PROP_TYPES.CHAIR_OVERTURNED]
  const scale = spec.scaleMin + rng() * (spec.scaleMax - spec.scaleMin)
  const poseSpec = getChairOverturnedPoseSpec(chairMeta, 'corner_supported')
  const shapes = buildChairColliderShapes(chairMeta, 'corner_supported', 'corner_supported')
  const shuffledPairs = shuffleWithRng(pairs, rng)
  const cellCx = col * CELL_SIZE
  const cellCz = row * CELL_SIZE

  for (let p = 0; p < shuffledPairs.length; p += 1) {
    const [wallA, wallB] = shuffledPairs[p]
    const cnx = wallA.nx + wallB.nx
    const cnz = wallA.nz + wallB.nz
    const invDiag = Math.SQRT1_2
    const inX = -cnx * invDiag
    const inZ = -cnz * invDiag
    const worldYaw = Math.atan2(-cnx, -cnz) + chairMeta.jitterNorm * 0.08
    const cornerX = cellCx + cnx * CELL_HALF
    const cornerZ = cellCz + cnz * CELL_HALF
    const baseDist = (poseSpec.halfD + 0.18) * scale

    for (let step = 0; step < 7; step += 1) {
      const dist = baseDist + step * 0.055
      const worldX = cornerX + inX * dist
      const worldZ = cornerZ + inZ * dist
      const worldShapes = getWorldTransformForDescriptorShapes(
        shapes,
        worldX,
        worldZ,
        worldYaw,
        scale
      )
      if (!checkChairCellWallAndPilasterClearance(grid, row, col, worldShapes, 0.015)) {
        continue
      }
      if (overlapsPlacedProps2D(worldShapes, row, col, placedProps, null, 0.03)) {
        continue
      }
      const offsetX = worldX - cellCx
      const offsetZ = worldZ - cellCz
      const descriptor = buildOverturnedChairDescriptorFromMeta({
        id,
        row,
        col,
        wallSide: `${wallA.name}_${wallB.name}`,
        offsetX,
        offsetZ,
        worldYaw,
        scale,
        chairMeta,
        activePose: 'corner_supported',
        layoutMode: 'corner_supported',
        supportType: 'corner',
        hostPropId: null,
        shapes,
        grid,
        placedProps,
      })
      const absCos = Math.abs(Math.cos(worldYaw))
      const absSin = Math.abs(Math.sin(worldYaw))
      return {
        descriptor,
        worldX,
        worldZ,
        boundHalfX: (poseSpec.footW * absCos + poseSpec.footFront * absSin) * scale + 0.08,
        boundHalfZ: (poseSpec.footFront * absCos + poseSpec.footW * absSin) * scale + 0.08,
        worldShapes,
      }
    }
  }
  return null
}

// ============================================================================
// Procedural Toolbox System (canonical PROP_TYPES.TOOLBOX)
// ============================================================================

const TOOLBOX_DAMAGE_PRESETS = Object.freeze([
  { id: 'intact_industrial', weight: 14 },
  { id: 'worn_scratched', weight: 16 },
  { id: 'dented_panels', weight: 15 },
  { id: 'deep_impact_dent', weight: 12 },
  { id: 'crushed_corner', weight: 11 },
  { id: 'warped_bent_lid', weight: 11 },
  { id: 'broken_latch_bent_handle', weight: 11 },
  { id: 'severely_damaged', weight: 10 },
])

const TOOLBOX_HANDLE_STATES = Object.freeze([
  { id: 'intact', weight: 52 },
  { id: 'bent', weight: 30 },
  { id: 'missing', weight: 18 },
])

const TOOLBOX_LATCH_STATES = Object.freeze([
  { id: 'intact', weight: 42 },
  { id: 'broken_unlatched', weight: 38 },
  { id: 'missing', weight: 20 },
])

const TOOLBOX_LAYOUT_MODES = Object.freeze([
  { id: 'wall_backed', family: 'upright', weight: 20 },
  { id: 'angled_wall', family: 'upright', weight: 14 },
  { id: 'rotated_end_out', family: 'upright', weight: 11 },
  { id: 'corner_supported', family: 'upright', weight: 12 },
  { id: 'tilted_wall', family: 'leaning', weight: 10 },
  { id: 'corner_tilted', family: 'leaning', weight: 9 },
  { id: 'lying_horizontal_side', family: 'overturned', weight: 9 },
  { id: 'overturned_spilled', family: 'overturned', weight: 9 },
  { id: 'upside_down', family: 'overturned', weight: 6 },
])

const TOOLBOX_LID_STATES = Object.freeze([
  { id: 'sealed_closed', weight: 18 },
  { id: 'slightly_ajar', weight: 18 },
  { id: 'partially_open', weight: 19 },
  { id: 'fully_open', weight: 17 },
  { id: 'crooked_damaged_lid', weight: 14 },
  { id: 'detached_lid_nearby', weight: 14 },
])

const TOOLBOX_CONTENT_STATES = Object.freeze([
  { id: 'empty_dark', weight: 22 },
  { id: 'organized_tools', weight: 28 },
  { id: 'partially_emptied', weight: 26 },
  { id: 'overflowing_tools', weight: 24 },
])

const TOOLBOX_FINISH_PRESETS = Object.freeze([
  { id: 'faded_industrial_red', weight: 24 },
  { id: 'weathered_hazard_ochre', weight: 20 },
  { id: 'chipped_slate_blue', weight: 20 },
  { id: 'oxidized_olive', weight: 18 },
  { id: 'dark_shop_gunmetal', weight: 18 },
])

const TOOLBOX_OVERTURNED_FALLBACKS = Object.freeze([
  'lying_horizontal_side',
  'overturned_spilled',
  'upside_down',
])

const TOOLBOX_DETACHED_LID_CANDIDATES = Object.freeze([
  { sideSign: 1, mode: 'floor_flat', dx: 0.36, dz: 0.14, yaw: 0.28 },
  { sideSign: -1, mode: 'floor_flat', dx: -0.36, dz: 0.14, yaw: -0.32 },
  { sideSign: 1, mode: 'floor_flat', dx: 0.1, dz: 0.34, yaw: 0.16 },
  { sideSign: -1, mode: 'floor_flat', dx: -0.1, dz: 0.34, yaw: -0.22 },
  { sideSign: 1, mode: 'tilted_against_body', dx: 0.29, dz: 0.08, yaw: 0.12 },
  { sideSign: -1, mode: 'tilted_against_body', dx: -0.29, dz: 0.08, yaw: -0.12 },
])

const TOOLBOX_SPILL_CANDIDATES = Object.freeze([
  { dx: 0.02, dz: 0.28, yaw: 0.14 },
  { dx: 0.26, dz: 0.22, yaw: 0.42 },
  { dx: -0.26, dz: 0.22, yaw: -0.46 },
  { dx: 0.34, dz: 0.04, yaw: 1.05 },
  { dx: -0.34, dz: 0.04, yaw: -1.05 },
])

function resolveToolboxMetadata(rng) {
  const layoutEntry = pickWeightedEntry(rng, TOOLBOX_LAYOUT_MODES)
  let damagePreset = pickWeightedEntry(rng, TOOLBOX_DAMAGE_PRESETS).id
  let handleState = pickWeightedEntry(rng, TOOLBOX_HANDLE_STATES).id
  let latchState = pickWeightedEntry(rng, TOOLBOX_LATCH_STATES).id
  let lidState = pickWeightedEntry(rng, TOOLBOX_LID_STATES).id
  let contentState = pickWeightedEntry(rng, TOOLBOX_CONTENT_STATES).id
  const finishPreset = pickWeightedEntry(rng, TOOLBOX_FINISH_PRESETS).id

  const poseFamily = layoutEntry.family
  const preferredLayout = layoutEntry.id
  const isOverturned = poseFamily === 'overturned'
  const turnSign = rng() < 0.5 ? -1 : 1
  const toolboxTint = Math.round((0.9 + rng() * 0.16) * 1000) / 1000
  const jitterNorm = (rng() - 0.5) * 2
  const angleRoll = rng()
  const lidRoll = rng()
  const spillRoll = rng()
  const hasDividerTray = rng() < 0.62

  // Coherent hardware & structural couplings
  if (damagePreset === 'broken_latch_bent_handle') {
    handleState = angleRoll < 0.72 ? 'bent' : 'missing'
    latchState = lidRoll < 0.68 ? 'broken_unlatched' : 'missing'
  } else if (damagePreset === 'severely_damaged') {
    if (handleState === 'intact' && angleRoll < 0.75) {
      handleState = angleRoll < 0.4 ? 'bent' : 'missing'
    }
    if (latchState === 'intact') {
      latchState = lidRoll < 0.55 ? 'broken_unlatched' : 'missing'
    }
  } else if (damagePreset === 'intact_industrial') {
    if (handleState === 'missing') handleState = 'intact'
    if (latchState === 'missing') latchState = 'intact'
  }

  if (damagePreset === 'warped_bent_lid' && lidState === 'sealed_closed') {
    lidState = lidRoll < 0.55 ? 'crooked_damaged_lid' : 'slightly_ajar'
  }
  if (damagePreset === 'severely_damaged' && lidState === 'sealed_closed') {
    lidState =
      lidRoll < 0.4
        ? 'crooked_damaged_lid'
        : lidRoll < 0.72
          ? 'detached_lid_nearby'
          : 'partially_open'
  }

  if (lidState === 'sealed_closed' && latchState === 'broken_unlatched' && damagePreset === 'intact_industrial') {
    latchState = 'intact'
  } else if (
    (lidState === 'partially_open' || lidState === 'fully_open' || lidState === 'detached_lid_nearby') &&
    latchState === 'intact' &&
    damagePreset !== 'intact_industrial' &&
    damagePreset !== 'worn_scratched'
  ) {
    latchState = lidRoll < 0.65 ? 'broken_unlatched' : 'missing'
  }

  // Coherent overturned_spilled & content rules
  if (preferredLayout === 'overturned_spilled') {
    if (lidState === 'sealed_closed') {
      lidState =
        lidRoll < 0.35
          ? 'partially_open'
          : lidRoll < 0.65
            ? 'fully_open'
            : lidRoll < 0.85
              ? 'crooked_damaged_lid'
              : 'detached_lid_nearby'
    }
    if (contentState === 'empty_dark' && spillRoll < 0.78) {
      contentState = spillRoll < 0.4 ? 'partially_emptied' : 'overflowing_tools'
    }
  }

  return {
    poseFamily,
    isOverturned,
    preferredLayout,
    fallenPose: isOverturned ? preferredLayout : null,
    damagePreset,
    handleState,
    latchState,
    lidState,
    contentState,
    finishPreset,
    toolboxTint,
    hasDividerTray,
    turnSign,
    jitterNorm,
    angleRoll,
    lidRoll,
    spillRoll,
  }
}

function sanitizeToolboxLidForPose(tbMeta, poseFamily, activePose, hasDetachedLid) {
  let lidState = tbMeta.lidState
  if (lidState === 'detached_lid_nearby' && !hasDetachedLid) {
    lidState =
      tbMeta.damagePreset === 'warped_bent_lid' || tbMeta.damagePreset === 'severely_damaged'
        ? 'crooked_damaged_lid'
        : 'fully_open'
  }
  if (activePose === 'upside_down') {
    if (lidState === 'partially_open' || lidState === 'fully_open') {
      lidState = hasDetachedLid
        ? 'detached_lid_nearby'
        : tbMeta.lidRoll < 0.45
          ? 'sealed_closed'
          : tbMeta.lidRoll < 0.78
            ? 'slightly_ajar'
            : 'crooked_damaged_lid'
    }
  } else if (activePose === 'overturned_spilled') {
    if (lidState === 'sealed_closed') {
      lidState = tbMeta.lidRoll < 0.45 ? 'partially_open' : 'fully_open'
    }
  } else if (poseFamily === 'leaning') {
    // Leaning rear wall contact makes 105-deg backward lid physically blocked by wall
    if (lidState === 'fully_open') {
      lidState = tbMeta.lidRoll < 0.55 ? 'partially_open' : 'slightly_ajar'
    }
  }
  return lidState
}

function getToolboxLidRotationEuler(lidState, turnSign = 1) {
  const s = turnSign >= 0 ? 1 : -1
  switch (lidState) {
    case 'slightly_ajar':
      return { rx: -0.244, ry: 0, rz: 0 } // ~14 deg around rear hinge
    case 'partially_open':
      return { rx: -0.908, ry: 0, rz: 0 } // ~52 deg around rear hinge
    case 'fully_open':
      return { rx: -1.833, ry: 0, rz: 0 } // ~105 deg around rear hinge
    case 'crooked_damaged_lid':
      return { rx: -0.49, ry: s * 0.08, rz: s * 0.11 }
    case 'sealed_closed':
    default:
      return { rx: 0, ry: 0, rz: 0 }
  }
}

function rotatePointXYZ(x, y, z, rx, ry, rz) {
  // Apply Euler XYZ (Rz * Ry * Rx) matching THREE.Euler(..., 'XYZ')
  const cx = Math.cos(rx)
  const sx = Math.sin(rx)
  const y1 = y * cx - z * sx
  const z1 = y * sx + z * cx
  const x1 = x

  const cy = Math.cos(ry)
  const sy = Math.sin(ry)
  const x2 = x1 * cy + z1 * sy
  const z2 = -x1 * sy + z1 * cy
  const y2 = y1

  const cz = Math.cos(rz)
  const sz = Math.sin(rz)
  return [x2 * cz - y2 * sz, x2 * sz + y2 * cz, z2]
}

function rotatePointYXZ(x, y, z, rx, rz) {
  // Matches THREE.Euler(rx, 0, rz, 'YXZ') => Rx(rx) * Rz(rz)
  const cz = Math.cos(rz)
  const sz = Math.sin(rz)
  const x1 = x * cz - y * sz
  const y1 = x * sz + y * cz
  const z1 = z

  const cx = Math.cos(rx)
  const sx = Math.sin(rx)
  return [x1, y1 * cx - z1 * sx, y1 * sx + z1 * cx]
}

function getToolboxPoseSpec(tbMeta, poseFamily, activePose, lidState) {
  const turnSign = tbMeta.turnSign >= 0 ? 1 : -1
  const isWarped =
    lidState === 'crooked_damaged_lid' ||
    tbMeta.damagePreset === 'warped_bent_lid' ||
    tbMeta.damagePreset === 'crushed_corner' ||
    tbMeta.damagePreset === 'severely_damaged'
  const dmgPad = tbMeta.damagePreset === 'severely_damaged' ? 0.008 : isWarped ? 0.005 : 0

  // Exact base sheet-metal tray + rolled lip + hinge + front latches hull
  let minX = -0.223 - dmgPad
  let maxX = 0.223 + dmgPad
  let minY = 0
  let maxY = tbMeta.latchState === 'intact' ? 0.162 : 0.152
  let minZ = -0.131 - dmgPad
  let maxZ = (tbMeta.latchState === 'broken_unlatched' ? 0.137 : 0.134) + dmgPad

  // Project attached lid + mounted carry handle around rear hinge (0, 0.144, -0.120)
  if (lidState !== 'detached_lid_nearby') {
    const lidRot = getToolboxLidRotationEuler(lidState, turnSign)
    const lidMaxY =
      tbMeta.handleState === 'missing' ? 0.239 : tbMeta.handleState === 'bent' ? 0.276 : 0.273
    const lxVals = [-0.224 - dmgPad, 0.224 + dmgPad]
    const lyVals = [0.142, lidMaxY + dmgPad]
    const lzVals = [-0.126 - dmgPad, 0.126 + dmgPad]
    const hingeY = 0.144
    const hingeZ = -0.12

    for (let ix = 0; ix < 2; ix += 1) {
      for (let iy = 0; iy < 2; iy += 1) {
        for (let iz = 0; iz < 2; iz += 1) {
          const [rxp, ryp, rzp] = rotatePointXYZ(
            lxVals[ix],
            lyVals[iy] - hingeY,
            lzVals[iz] - hingeZ,
            lidRot.rx,
            lidRot.ry,
            lidRot.rz
          )
          const px = rxp
          const py = ryp + hingeY
          const pz = rzp + hingeZ
          if (px < minX) minX = px
          if (px > maxX) maxX = px
          if (py < minY) minY = py
          if (py > maxY) maxY = py
          if (pz < minZ) minZ = pz
          if (pz > maxZ) maxZ = pz
        }
      }
    }
  }

  let rx = 0
  let rz = 0
  let centerXZ = false

  if (poseFamily === 'leaning') {
    centerXZ = true
    if (activePose === 'corner_tilted') {
      rx = -0.22
      rz = turnSign * 0.18
    } else {
      rx = -0.26
      rz = 0
    }
  } else if (poseFamily === 'overturned') {
    centerXZ = true
    if (activePose === 'upside_down') {
      rx = Math.PI
      rz = 0
    } else if (activePose === 'overturned_spilled') {
      rx = Math.PI * 0.5 + 0.14
      rz = turnSign * 0.1
    } else {
      // lying_horizontal_side
      rx = Math.PI * 0.5
      rz = 0
    }
  }

  if (!centerXZ) {
    const cx = (minX + maxX) * 0.5
    const cz = (minZ + maxZ) * 0.5
    const halfW = (maxX - minX) * 0.5 + 0.004
    const halfD = (maxZ - minZ) * 0.5 + 0.004
    const height = maxY - Math.min(0, minY) + 0.004
    return {
      offsetX: Math.round(cx * 10000) / 10000,
      offsetZ: Math.round(cz * 10000) / 10000,
      halfW: Math.round(halfW * 10000) / 10000,
      halfD: Math.round(halfD * 10000) / 10000,
      height: Math.round(height * 10000) / 10000,
      yaw: 0,
    }
  }

  let rMinX = Infinity
  let rMaxX = -Infinity
  let rMinY = Infinity
  let rMaxY = -Infinity
  let rMinZ = Infinity
  let rMaxZ = -Infinity
  const xs = [minX, maxX]
  const ys = [minY, maxY]
  const zs = [minZ, maxZ]
  for (let ix = 0; ix < 2; ix += 1) {
    for (let iy = 0; iy < 2; iy += 1) {
      for (let iz = 0; iz < 2; iz += 1) {
        const [px, py, pz] = rotatePointYXZ(xs[ix], ys[iy], zs[iz], rx, rz)
        if (px < rMinX) rMinX = px
        if (px > rMaxX) rMaxX = px
        if (py < rMinY) rMinY = py
        if (py > rMaxY) rMaxY = py
        if (pz < rMinZ) rMinZ = pz
        if (pz > rMaxZ) rMaxZ = pz
      }
    }
  }

  return {
    offsetX: 0,
    offsetZ: 0,
    halfW: Math.round(((rMaxX - rMinX) * 0.5 + 0.004) * 10000) / 10000,
    halfD: Math.round(((rMaxZ - rMinZ) * 0.5 + 0.004) * 10000) / 10000,
    height: Math.round((rMaxY - rMinY + 0.004) * 10000) / 10000,
    yaw: 0,
  }
}

function buildToolboxColliderShapes(tbMeta, poseFamily, activePose, allowDetachedLid = false) {
  const effectiveLid = sanitizeToolboxLidForPose(tbMeta, poseFamily, activePose, allowDetachedLid)
  const poseSpec = getToolboxPoseSpec(tbMeta, poseFamily, activePose, effectiveLid)

  // Authoritative gameplay collider: primary toolbox body OBB ONLY, strictly non-vision-blocking.
  const bodyShape = {
    kind: 'obb',
    x: poseSpec.offsetX || 0,
    z: poseSpec.offsetZ || 0,
    halfW: poseSpec.halfW,
    halfD: poseSpec.halfD,
    yaw: poseSpec.yaw || 0,
    height: poseSpec.height,
    blocksVision: false,
    partRole: 'body',
  }
  const shapes = [bodyShape]
  const validationShapes = [bodyShape]

  let detachedLidPlacement = null
  if (allowDetachedLid && effectiveLid === 'detached_lid_nearby') {
    const startIdx = Math.floor(tbMeta.lidRoll * TOOLBOX_DETACHED_LID_CANDIDATES.length)
    const cand = TOOLBOX_DETACHED_LID_CANDIDATES[startIdx % TOOLBOX_DETACHED_LID_CANDIDATES.length]
    const lx = Math.round(cand.dx * 1000) / 1000
    const lz = Math.round(cand.dz * 1000) / 1000
    const lidYaw = Math.round(cand.yaw * 1000) / 1000
    detachedLidPlacement = {
      lx,
      lz,
      yaw: lidYaw,
      mode: cand.mode,
      sideSign: cand.sideSign,
    }
    // Validation-only footprint for detached lid (never pushed into gameplay `shapes`)
    validationShapes.push({
      kind: 'obb',
      x: lx,
      z: lz,
      halfW: cand.mode === 'tilted_against_body' ? 0.14 : 0.23,
      halfD: cand.mode === 'tilted_against_body' ? 0.16 : 0.14,
      yaw: lidYaw,
      height: 0.18,
      blocksVision: false,
      partRole: 'detached_lid_validation',
    })
  }

  return { shapes, validationShapes, detachedLidPlacement, effectiveLid, poseSpec }
}

function resolveToolboxDecorativeSpill(
  grid,
  row,
  col,
  worldX,
  worldZ,
  worldYaw,
  scale,
  tbMeta,
  activePose,
  effectiveLid,
  detachedLidPlacement,
  placedProps
) {
  const wantsSpill =
    tbMeta.contentState !== 'empty_dark' &&
    effectiveLid !== 'sealed_closed' &&
    (activePose === 'overturned_spilled' ||
      tbMeta.contentState === 'partially_emptied' ||
      tbMeta.contentState === 'overflowing_tools')

  if (!wantsSpill) {
    return { spillPlacement: null }
  }

  const occupied = []
  if (detachedLidPlacement) {
    occupied.push({
      kind: 'obb',
      x: detachedLidPlacement.lx,
      z: detachedLidPlacement.lz,
      halfW: 0.23,
      halfD: 0.14,
      yaw: detachedLidPlacement.yaw || 0,
    })
  }

  const startIdx = Math.floor(tbMeta.spillRoll * TOOLBOX_SPILL_CANDIDATES.length)
  const spillHalfW =
    activePose === 'overturned_spilled' || tbMeta.contentState === 'overflowing_tools' ? 0.19 : 0.14
  const spillHalfD =
    activePose === 'overturned_spilled' || tbMeta.contentState === 'overflowing_tools' ? 0.14 : 0.11

  for (let i = 0; i < TOOLBOX_SPILL_CANDIDATES.length; i += 1) {
    const cand = TOOLBOX_SPILL_CANDIDATES[(startIdx + i) % TOOLBOX_SPILL_CANDIDATES.length]
    const localObb = {
      kind: 'obb',
      x: cand.dx,
      z: cand.dz,
      halfW: spillHalfW,
      halfD: spillHalfD,
      yaw: cand.yaw,
    }
    const worldObb = getWorldTransformForDescriptorShapes([localObb], worldX, worldZ, worldYaw, scale)
    if (!checkChairCellWallAndPilasterClearance(grid, row, col, worldObb, 0.02)) continue
    if (
      !checkCellCorridorClearanceForWorldShapes(
        grid,
        row,
        col,
        worldObb,
        MIN_CORRIDOR_PASSAGE_WIDTH
      )
    ) {
      continue
    }
    if (overlapsPlacedProps2D(worldObb, row, col, placedProps, null, 0.02)) continue
    let hitsLocal = false
    for (let k = 0; k < occupied.length; k += 1) {
      const occ = occupied[k]
      if (Math.hypot(occ.x - cand.dx, occ.z - cand.dz) < 0.24) {
        hitsLocal = true
        break
      }
    }
    if (hitsLocal) continue

    return {
      spillPlacement: {
        lx: Math.round(cand.dx * 1000) / 1000,
        lz: Math.round(cand.dz * 1000) / 1000,
        yaw: Math.round(cand.yaw * 1000) / 1000,
      },
    }
  }

  return { spillPlacement: null }
}

function buildToolboxDescriptorObject({
  id,
  row,
  col,
  wallSide,
  offsetX,
  offsetZ,
  worldYaw,
  scale,
  tbMeta,
  poseFamily,
  activePose,
  effectiveLid,
  detachedLidPlacement,
  spillPlacement,
  supportType,
  shapes,
}) {
  const isOverturned = poseFamily === 'overturned'
  const detachedParts = []
  if (detachedLidPlacement) {
    detachedParts.push({ kind: 'detached_lid', ...detachedLidPlacement })
  }

  return {
    id,
    type: PROP_TYPES.TOOLBOX,
    row,
    col,
    wallSide,
    wallMounted: false,
    offsetX: Math.round(offsetX * 10000) / 10000,
    offsetZ: Math.round(offsetZ * 10000) / 10000,
    rotationYaw: Math.round(worldYaw * 10000) / 10000,
    scale: Math.round(scale * 10000) / 10000,
    poseFamily,
    isOverturned,
    layoutMode: activePose,
    fallenPose: isOverturned ? activePose : null,
    damagePreset: tbMeta.damagePreset,
    handleState: tbMeta.handleState,
    latchState: tbMeta.latchState,
    lidState: effectiveLid,
    contentState: tbMeta.contentState,
    finishPreset: tbMeta.finishPreset,
    hasDividerTray: tbMeta.hasDividerTray,
    toolboxTint: tbMeta.toolboxTint,
    turnSign: tbMeta.turnSign,
    supportType,
    ...(detachedParts.length > 0 ? { detachedParts } : null),
    ...(detachedLidPlacement ? { detachedLidPlacement } : null),
    ...(spillPlacement ? { spillPlacement } : null),
    shapes,
  }
}

function tryBuildCornerToolboxPlacement(
  grid,
  row,
  col,
  wallNeighbors,
  tbMeta,
  poseFamily,
  activePose,
  rng,
  placedProps,
  id
) {
  const cornerPairs = findPerpendicularWallPairs(wallNeighbors)
  if (cornerPairs.length === 0) return null

  const spec = PROP_PLACEMENT_SPECS[PROP_TYPES.TOOLBOX]
  const scale = spec.scaleMin + rng() * (spec.scaleMax - spec.scaleMin)
  const cellCx = col * CELL_SIZE
  const cellCz = row * CELL_SIZE
  const orderedPairs = shuffleWithRng(cornerPairs, rng)
  const detachAttempts = tbMeta.lidState === 'detached_lid_nearby' ? [true, false] : [false]

  for (let cp = 0; cp < orderedPairs.length; cp += 1) {
    const [wallA, wallB] = orderedPairs[cp]
    const cnx = wallA.nx + wallB.nx
    const cnz = wallA.nz + wallB.nz
    const invDiag = Math.SQRT1_2
    const inX = -cnx * invDiag
    const inZ = -cnz * invDiag
    const cornerX = cellCx + cnx * CELL_HALF
    const cornerZ = cellCz + cnz * CELL_HALF
    const worldYaw = Math.atan2(-cnx, -cnz) + tbMeta.jitterNorm * 0.1

    const distSteps =
      activePose === 'corner_tilted' ? [0.34, 0.42, 0.52, 0.62] : [0.32, 0.4, 0.5, 0.6]

    for (let da = 0; da < detachAttempts.length; da += 1) {
      const { shapes, validationShapes, detachedLidPlacement, effectiveLid } =
        buildToolboxColliderShapes(tbMeta, poseFamily, activePose, detachAttempts[da])

      for (let dIdx = 0; dIdx < distSteps.length; dIdx += 1) {
        const dist = distSteps[dIdx] * scale
        const worldX = cornerX + inX * dist
        const worldZ = cornerZ + inZ * dist
        const validationWorldShapes = getWorldTransformForDescriptorShapes(
          validationShapes,
          worldX,
          worldZ,
          worldYaw,
          scale
        )
        const worldShapes = [validationWorldShapes[0]]
        if (!checkChairCellWallAndPilasterClearance(grid, row, col, validationWorldShapes, 0.015)) {
          continue
        }
        if (
          !checkCellCorridorClearanceForWorldShapes(
            grid,
            row,
            col,
            worldShapes,
            MIN_CORRIDOR_PASSAGE_WIDTH
          )
        ) {
          continue
        }
        if (overlapsPlacedProps2D(validationWorldShapes, row, col, placedProps, null, 0.025)) {
          continue
        }

        const { spillPlacement } = resolveToolboxDecorativeSpill(
          grid,
          row,
          col,
          worldX,
          worldZ,
          worldYaw,
          scale,
          tbMeta,
          activePose,
          effectiveLid,
          detachedLidPlacement,
          placedProps
        )
        const primary = worldShapes[0]
        const descriptor = buildToolboxDescriptorObject({
          id,
          row,
          col,
          wallSide: wallA.name,
          offsetX: worldX - cellCx,
          offsetZ: worldZ - cellCz,
          worldYaw,
          scale,
          tbMeta,
          poseFamily,
          activePose,
          effectiveLid,
          detachedLidPlacement,
          spillPlacement,
          supportType: activePose === 'corner_tilted' ? 'corner_lean' : 'corner',
          shapes,
        })
        return {
          descriptor,
          worldX,
          worldZ,
          boundHalfX: (primary.maxX - primary.minX) * 0.5 + 0.05,
          boundHalfZ: (primary.maxZ - primary.minZ) * 0.5 + 0.05,
          worldShapes,
        }
      }
    }
  }

  return null
}

function tryBuildToolboxPlacement(grid, row, col, wallNeighbors, rng, placedProps, id) {
  const tbMeta = resolveToolboxMetadata(rng)
  const spec = PROP_PLACEMENT_SPECS[PROP_TYPES.TOOLBOX]
  const orderedWalls = shuffleWithRng(wallNeighbors, rng)
  const cellCx = col * CELL_SIZE
  const cellCz = row * CELL_SIZE

  const attemptOrder = []
  if (tbMeta.poseFamily === 'overturned') {
    attemptOrder.push({ family: 'overturned', pose: tbMeta.preferredLayout })
    for (let i = 0; i < TOOLBOX_OVERTURNED_FALLBACKS.length; i += 1) {
      const fb = TOOLBOX_OVERTURNED_FALLBACKS[i]
      if (fb !== tbMeta.preferredLayout) {
        attemptOrder.push({ family: 'overturned', pose: fb })
      }
    }
    attemptOrder.push({ family: 'upright', pose: 'wall_backed' })
  } else if (tbMeta.poseFamily === 'leaning') {
    attemptOrder.push({ family: 'leaning', pose: tbMeta.preferredLayout })
    if (tbMeta.preferredLayout !== 'tilted_wall') {
      attemptOrder.push({ family: 'leaning', pose: 'tilted_wall' })
    }
    attemptOrder.push({ family: 'upright', pose: 'wall_backed' })
  } else {
    attemptOrder.push({ family: 'upright', pose: tbMeta.preferredLayout })
    if (tbMeta.preferredLayout !== 'wall_backed') {
      attemptOrder.push({ family: 'upright', pose: 'wall_backed' })
    }
  }

  const detachOrder = tbMeta.lidState === 'detached_lid_nearby' ? [true, false] : [false]

  for (let aIdx = 0; aIdx < attemptOrder.length; aIdx += 1) {
    const { family: poseFamily, pose: activePose } = attemptOrder[aIdx]

    if (activePose === 'corner_supported' || activePose === 'corner_tilted') {
      const cornerRes = tryBuildCornerToolboxPlacement(
        grid,
        row,
        col,
        wallNeighbors,
        tbMeta,
        poseFamily,
        activePose,
        rng,
        placedProps,
        id
      )
      if (cornerRes) return cornerRes
      continue
    }

    const scale = spec.scaleMin + rng() * (spec.scaleMax - spec.scaleMin)

    for (let wIdx = 0; wIdx < orderedWalls.length; wIdx += 1) {
      const wall = orderedWalls[wIdx]
      const { minT, maxT } = computeWallLateralBounds(grid, row, col, wall)
      const spanT = maxT - minT
      if (spanT <= 0.16) continue

      let yawDelta = 0
      if (activePose === 'wall_backed') {
        yawDelta = tbMeta.jitterNorm * 0.08
      } else if (activePose === 'angled_wall') {
        yawDelta = tbMeta.turnSign * (0.28 + tbMeta.angleRoll * 0.34)
      } else if (activePose === 'rotated_end_out') {
        yawDelta = tbMeta.turnSign * (Math.PI * 0.5) + tbMeta.jitterNorm * 0.08
      } else if (activePose === 'tilted_wall') {
        yawDelta = tbMeta.jitterNorm * 0.06
      } else if (activePose === 'lying_horizontal_side' || activePose === 'overturned_spilled') {
        yawDelta = tbMeta.jitterNorm * 0.22
      } else if (activePose === 'upside_down') {
        yawDelta = tbMeta.turnSign * (0.14 + tbMeta.angleRoll * 0.48)
      }
      const worldYaw = wall.yaw + yawDelta

      const absCosY = Math.abs(Math.cos(yawDelta))
      const absSinY = Math.abs(Math.sin(yawDelta))

      for (let da = 0; da < detachOrder.length; da += 1) {
        const { shapes, validationShapes, detachedLidPlacement, effectiveLid, poseSpec } =
          buildToolboxColliderShapes(tbMeta, poseFamily, activePose, detachOrder[da])

        const projHalfW = (poseSpec.halfW * absCosY + poseSpec.halfD * absSinY) * scale
        // Account for non-zero local OBB center offsetZ when open lid extends behind hinge
        const backExtentLocal =
          Math.abs(poseSpec.offsetX || 0) * absSinY +
          Math.abs(poseSpec.offsetZ || 0) * absCosY +
          poseSpec.halfD * absCosY +
          poseSpec.halfW * absSinY
        const projBackD = backExtentLocal * scale
        const minAllowedT = minT + projHalfW
        const maxAllowedT = maxT - projHalfW
        if (minAllowedT > maxAllowedT) continue

        const centerT = (minAllowedT + maxAllowedT) * 0.5
        const slackT = maxAllowedT - minAllowedT
        const slideSteps =
          slackT > 0.04
            ? [
                centerT + (rng() - 0.5) * Math.min(slackT, 1.05),
                centerT,
                minAllowedT + slackT * 0.2,
                minAllowedT + slackT * 0.8,
              ]
            : [centerT]

        const baseGap = activePose === 'tilted_wall' ? 0.018 : 0.032
        const extraOffsets = activePose === 'tilted_wall' ? [0, 0.025] : [0, 0.06, 0.14]

        for (let so = 0; so < slideSteps.length; so += 1) {
          const lateralT = slideSteps[so]
          for (let eo = 0; eo < extraOffsets.length; eo += 1) {
            const normalDist = CELL_HALF - baseGap - extraOffsets[eo] * scale - projBackD
            const offsetX = wall.nx * normalDist + wall.tx * lateralT
            const offsetZ = wall.nz * normalDist + wall.tz * lateralT
            const worldX = cellCx + offsetX
            const worldZ = cellCz + offsetZ

            const validationWorldShapes = getWorldTransformForDescriptorShapes(
              validationShapes,
              worldX,
              worldZ,
              worldYaw,
              scale
            )
            const worldShapes = [validationWorldShapes[0]]

            if (!checkChairCellWallAndPilasterClearance(grid, row, col, validationWorldShapes, 0.015)) {
              continue
            }
            if (
              !checkCellCorridorClearanceForWorldShapes(
                grid,
                row,
                col,
                worldShapes,
                MIN_CORRIDOR_PASSAGE_WIDTH
              )
            ) {
              continue
            }
            if (overlapsPlacedProps2D(validationWorldShapes, row, col, placedProps, null, 0.025)) {
              continue
            }

            const { spillPlacement } = resolveToolboxDecorativeSpill(
              grid,
              row,
              col,
              worldX,
              worldZ,
              worldYaw,
              scale,
              tbMeta,
              activePose,
              effectiveLid,
              detachedLidPlacement,
              placedProps
            )
            const primary = worldShapes[0]
            const supportType =
              activePose === 'tilted_wall'
                ? 'wall_lean'
                : poseFamily === 'overturned'
                  ? 'floor'
                  : 'wall_floor'
            const descriptor = buildToolboxDescriptorObject({
              id,
              row,
              col,
              wallSide: wall.name,
              offsetX,
              offsetZ,
              worldYaw,
              scale,
              tbMeta,
              poseFamily,
              activePose,
              effectiveLid,
              detachedLidPlacement,
              spillPlacement,
              supportType,
              shapes,
            })
            return {
              descriptor,
              worldX,
              worldZ,
              boundHalfX: (primary.maxX - primary.minX) * 0.5 + 0.05,
              boundHalfZ: (primary.maxZ - primary.minZ) * 0.5 + 0.05,
              worldShapes,
            }
          }
        }
      }
    }
  }

  return null
}

// ============================================================================
// Procedural Wall Electrical Panel (`electrical_panel`) Variation & Placement
// ============================================================================

const ELECTRICAL_PANEL_MOUNTING_STATES = [
  { id: 'flush_mounted', weight: 22 },
  { id: 'skewed_loose_mount', weight: 20 },
  { id: 'top_pulled_away_tilted', weight: 18 },
  { id: 'side_detached_hanging', weight: 16 },
  { id: 'slumped_lower_conduit_hang', weight: 13 },
  { id: 'fallen_below_wall_cavity', weight: 11 },
]

const ELECTRICAL_PANEL_DOOR_STATES = [
  { id: 'latched_closed', weight: 20 },
  { id: 'ajar_unlatched', weight: 20 },
  { id: 'half_open', weight: 18 },
  { id: 'wide_open', weight: 15 },
  { id: 'crooked_hinge_door', weight: 15 },
  { id: 'detached_door_below', weight: 12 },
]

const ELECTRICAL_PANEL_DAMAGE_PRESETS = [
  { id: 'intact_aged', weight: 18 },
  { id: 'rusted_weathered', weight: 20 },
  { id: 'dented_housing', weight: 18 },
  { id: 'pried_breached', weight: 16 },
  { id: 'torn_brackets_hanging', weight: 15 },
  { id: 'severely_detached_wrecked', weight: 13 },
]

const ELECTRICAL_PANEL_INTERIOR_STATES = [
  { id: 'intact_breakers', weight: 28 },
  { id: 'tripped_missing_breakers', weight: 28 },
  { id: 'gutted_busbars', weight: 22 },
  { id: 'pulled_service_loops', weight: 22 },
]

const ELECTRICAL_PANEL_WIRING_STATES = [
  { id: 'intact_bottom_drops', weight: 26 },
  { id: 'stretched_cavity_tethers', weight: 26 },
  { id: 'tangled_hanging_looms', weight: 25 },
  { id: 'severed_dangling_whips', weight: 23 },
]

const ELECTRICAL_PANEL_FINISH_PRESETS = [
  { id: 'slate_utility_blue', weight: 28 },
  { id: 'industrial_grey_steel', weight: 28 },
  { id: 'oxidized_cabinet_olive', weight: 23 },
  { id: 'rusted_primer_brown', weight: 21 },
]

const ELECTRICAL_PANEL_MOUNTING_FALLBACK_ORDER = [
  'flush_mounted',
  'skewed_loose_mount',
  'top_pulled_away_tilted',
  'side_detached_hanging',
  'slumped_lower_conduit_hang',
  'fallen_below_wall_cavity',
]

function resolveElectricalPanelWallCavityState(mountingState, damagePreset, rng) {
  if (mountingState === 'flush_mounted') {
    return 'none_concealed'
  }
  if (mountingState === 'skewed_loose_mount') {
    return 'cracked_plaster_scar'
  }
  if (
    mountingState === 'fallen_below_wall_cavity' ||
    mountingState === 'slumped_lower_conduit_hang' ||
    damagePreset === 'severely_detached_wrecked'
  ) {
    return rng() < 0.65 ? 'deep_torn_conduit_cavity' : 'recessed_masonry_cavity'
  }
  return rng() < 0.45 ? 'deep_torn_conduit_cavity' : 'recessed_masonry_cavity'
}

function sanitizeElectricalPanelStateForPose(
  mountingState,
  doorState,
  damagePreset,
  interiorState,
  wiringState,
  rng
) {
  let resolvedDamage = damagePreset
  let resolvedDoor = doorState
  let resolvedInterior = interiorState
  let resolvedWiring = wiringState

  if (mountingState === 'flush_mounted') {
    if (
      resolvedDamage === 'torn_brackets_hanging' ||
      resolvedDamage === 'severely_detached_wrecked'
    ) {
      resolvedDamage = rng() < 0.5 ? 'intact_aged' : 'rusted_weathered'
    }
    if (resolvedWiring === 'stretched_cavity_tethers') {
      resolvedWiring = 'intact_bottom_drops'
    }
  } else if (mountingState === 'skewed_loose_mount') {
    if (resolvedDamage === 'severely_detached_wrecked') {
      resolvedDamage = 'dented_housing'
    }
  } else if (
    mountingState === 'side_detached_hanging' ||
    mountingState === 'slumped_lower_conduit_hang'
  ) {
    if (resolvedDamage === 'intact_aged') {
      resolvedDamage = 'torn_brackets_hanging'
    }
    if (resolvedWiring === 'intact_bottom_drops') {
      resolvedWiring =
        mountingState === 'slumped_lower_conduit_hang'
          ? 'stretched_cavity_tethers'
          : 'tangled_hanging_looms'
    }
  } else if (mountingState === 'fallen_below_wall_cavity') {
    if (
      resolvedDamage === 'intact_aged' ||
      resolvedDamage === 'rusted_weathered'
    ) {
      resolvedDamage = 'severely_detached_wrecked'
    }
    if (resolvedWiring === 'intact_bottom_drops') {
      resolvedWiring =
        rng() < 0.55 ? 'stretched_cavity_tethers' : 'severed_dangling_whips'
    }
    if (resolvedDoor === 'latched_closed' && rng() < 0.5) {
      resolvedDoor = 'ajar_unlatched'
    }
  }

  if (
    (resolvedDoor === 'half_open' ||
      resolvedDoor === 'wide_open' ||
      resolvedDoor === 'detached_door_below') &&
    resolvedDamage === 'pried_breached' &&
    resolvedInterior === 'intact_breakers'
  ) {
    resolvedInterior = 'tripped_missing_breakers'
  }

  const wallCavityState = resolveElectricalPanelWallCavityState(
    mountingState,
    resolvedDamage,
    rng
  )

  return {
    mountingState,
    wallCavityState,
    doorState: resolvedDoor,
    damagePreset: resolvedDamage,
    interiorState: resolvedInterior,
    wiringState: resolvedWiring,
  }
}

function getElectricalPanelDoorArticulation(doorState, damagePreset) {
  let doorPresent = true
  let doorDetached = false
  let doorAngle = 0
  let doorCrooked = false
  let doorBent =
    damagePreset === 'dented_housing' ||
    damagePreset === 'pried_breached' ||
    damagePreset === 'severely_detached_wrecked'

  if (doorState === 'latched_closed') {
    doorAngle = 0
  } else if (doorState === 'ajar_unlatched') {
    doorAngle = 0.314 // ~18 deg
  } else if (doorState === 'half_open') {
    doorAngle = 1.012 // ~58 deg
  } else if (doorState === 'wide_open') {
    doorAngle = 1.833 // ~105 deg
  } else if (doorState === 'crooked_hinge_door') {
    doorAngle = 0.663 // ~38 deg
    doorCrooked = true
    doorBent = true
  } else if (doorState === 'detached_door_below') {
    doorPresent = false
    doorDetached = true
    doorAngle = 0
    doorBent = true
  }

  return {
    doorPresent,
    doorDetached,
    doorAngle,
    doorCrooked,
    doorBent,
  }
}

function resolveElectricalPanelMetadata(rng) {
  const rawMountingState = pickWeightedEntry(
    rng,
    ELECTRICAL_PANEL_MOUNTING_STATES
  ).id
  const rawDoorState = pickWeightedEntry(rng, ELECTRICAL_PANEL_DOOR_STATES).id
  const rawDamagePreset = pickWeightedEntry(
    rng,
    ELECTRICAL_PANEL_DAMAGE_PRESETS
  ).id
  const rawInteriorState = pickWeightedEntry(
    rng,
    ELECTRICAL_PANEL_INTERIOR_STATES
  ).id
  const rawWiringState = pickWeightedEntry(
    rng,
    ELECTRICAL_PANEL_WIRING_STATES
  ).id
  const finishPreset = pickWeightedEntry(rng, ELECTRICAL_PANEL_FINISH_PRESETS).id
  const panelTint = Number((0.9 + rng() * 0.16).toFixed(3))
  const turnSign = rng() < 0.5 ? -1 : 1
  const detachedDoorSeed = rng()

  return {
    rawMountingState,
    rawDoorState,
    rawDamagePreset,
    rawInteriorState,
    rawWiringState,
    finishPreset,
    panelTint,
    turnSign,
    detachedDoorSeed,
  }
}

export function getElectricalPanelFootprintSpec(
  mountingState = 'flush_mounted',
  doorState = 'latched_closed',
  turnSign = 1,
  allowDetachedDoor = true
) {
  const effectiveDoorState =
    !allowDetachedDoor && doorState === 'detached_door_below'
      ? 'crooked_hinge_door'
      : doorState

  let minX = -0.31
  let maxX = 0.31
  const minZ = -0.1
  let maxZ = 0.12
  const maxY = 1.68

  if (mountingState === 'skewed_loose_mount') {
    minX = -0.35
    maxX = 0.35
    maxZ = 0.16
  } else if (mountingState === 'top_pulled_away_tilted') {
    minX = -0.34
    maxX = 0.34
    maxZ = 0.27
  } else if (mountingState === 'side_detached_hanging') {
    minX = -0.4
    maxX = 0.4
    maxZ = 0.25
  } else if (mountingState === 'slumped_lower_conduit_hang') {
    minX = -0.38
    maxX = 0.38
    maxZ = 0.33
  } else if (mountingState === 'fallen_below_wall_cavity') {
    minX = -0.42
    maxX = 0.42
    maxZ = 0.39
  }

  if (effectiveDoorState === 'ajar_unlatched') {
    maxZ += 0.15
    minX = Math.min(minX, -0.34)
  } else if (effectiveDoorState === 'crooked_hinge_door') {
    maxZ += 0.26
    minX = Math.min(minX, -0.36)
  } else if (effectiveDoorState === 'half_open') {
    maxZ += 0.36
    minX = Math.min(minX, -0.38)
  } else if (effectiveDoorState === 'wide_open') {
    maxZ += 0.41
    minX = Math.min(minX, -0.43)
  } else if (effectiveDoorState === 'detached_door_below') {
    maxZ = Math.max(maxZ + 0.18, 0.44)
    minX = Math.min(minX, -0.43)
    maxX = Math.max(maxX, 0.43)
  }

  if (turnSign < 0) {
    minX = Math.min(minX, -0.42)
  } else {
    maxX = Math.max(maxX, 0.42)
  }

  return {
    minX,
    maxX,
    minZ,
    maxZ,
    maxY,
    effectiveDoorState,
  }
}

function buildElectricalPanelDetachedDoorPlacement(
  mountingState,
  turnSign,
  detachedDoorSeed
) {
  const sideSign = detachedDoorSeed < 0.5 ? -turnSign : turnSign
  const baseZ =
    mountingState === 'fallen_below_wall_cavity'
      ? 0.33
      : mountingState === 'slumped_lower_conduit_hang'
        ? 0.21
        : 0.15
  const offsetX = Number((sideSign * (0.06 + (detachedDoorSeed % 0.11))).toFixed(3))
  const offsetZ = Number((baseZ + ((detachedDoorSeed * 0.37) % 0.06)).toFixed(3))
  const yaw = Number(((detachedDoorSeed - 0.5) * 0.75).toFixed(3))
  const leanWall = mountingState !== 'fallen_below_wall_cavity' && detachedDoorSeed > 0.68

  return {
    offsetX,
    offsetZ,
    yaw,
    leanWall,
  }
}

function buildElectricalPanelValidationShapes(footprintSpec) {
  const centerX = (footprintSpec.minX + footprintSpec.maxX) * 0.5
  const centerZ = (footprintSpec.minZ + footprintSpec.maxZ) * 0.5
  const halfW = (footprintSpec.maxX - footprintSpec.minX) * 0.5
  const halfD = (footprintSpec.maxZ - footprintSpec.minZ) * 0.5

  return [
    {
      kind: 'obb',
      x: centerX,
      z: centerZ,
      halfW,
      halfD,
      yaw: 0,
      height: footprintSpec.maxY,
      blocksVision: false,
    },
  ]
}

function buildElectricalPanelDescriptorObject({
  id,
  row,
  col,
  wallSide,
  offsetX,
  offsetZ,
  rotationYaw,
  scale,
  mountingState,
  wallCavityState,
  doorState,
  damagePreset,
  interiorState,
  wiringState,
  finishPreset,
  panelTint,
  turnSign,
  detachedDoorPlacement,
  validationShapes,
  worldShapes,
}) {
  const doorArticulation = getElectricalPanelDoorArticulation(
    doorState,
    damagePreset
  )
  const poseFamily =
    mountingState === 'fallen_below_wall_cavity'
      ? 'floor_fallen'
      : mountingState === 'flush_mounted' || mountingState === 'skewed_loose_mount'
        ? 'wall_mounted'
        : 'wall_detached'
  const supportType =
    mountingState === 'fallen_below_wall_cavity' ? 'wall_and_floor' : 'wall'
  const isOverturned = mountingState === 'fallen_below_wall_cavity'

  return {
    id,
    type: PROP_TYPES.ELECTRICAL_PANEL,
    row,
    col,
    wallSide,
    offsetX,
    offsetZ,
    rotationYaw,
    scale,
    wallMounted: true,
    blocksVision: false,
    variant: mountingState,
    poseFamily,
    layoutMode: mountingState,
    supportType,
    isOverturned,
    mountingState,
    wallCavityState,
    doorState,
    doorAngle: doorArticulation.doorAngle,
    doorPresent: doorArticulation.doorPresent,
    doorCrooked: doorArticulation.doorCrooked,
    doorBent: doorArticulation.doorBent,
    doorDetached: doorArticulation.doorDetached,
    damagePreset,
    interiorState,
    wiringState,
    finishPreset,
    panelTint,
    turnSign,
    detachedDoorPlacement: doorArticulation.doorDetached
      ? detachedDoorPlacement
      : null,
    shapes: [],
    validationShapes: Array.isArray(validationShapes) ? validationShapes : [],
    worldShapes: Array.isArray(worldShapes) ? worldShapes : [],
  }
}

function tryBuildElectricalPanelPlacement(
  grid,
  row,
  col,
  wallNeighbors,
  rng,
  placedProps,
  id
) {
  if (!wallNeighbors || wallNeighbors.length === 0) {
    return null
  }

  const spec = PROP_PLACEMENT_SPECS[PROP_TYPES.ELECTRICAL_PANEL]
  const scale =
    spec.scaleMin + rng() * (spec.scaleMax - spec.scaleMin)
  const meta = resolveElectricalPanelMetadata(rng)
  const orderedWalls = shuffleWithRng(wallNeighbors, rng)

  const mountingSequence = [
    meta.rawMountingState,
    ...ELECTRICAL_PANEL_MOUNTING_FALLBACK_ORDER.filter(
      (m) => m !== meta.rawMountingState
    ),
  ]

  const cellCx = col * CELL_SIZE
  const cellCz = row * CELL_SIZE
  const wallGap = 0.004
  const anchorBackDist = 0.1 * scale

  for (let mIdx = 0; mIdx < mountingSequence.length; mIdx += 1) {
    const candidateMounting = mountingSequence[mIdx]
    const sanitized = sanitizeElectricalPanelStateForPose(
      candidateMounting,
      meta.rawDoorState,
      meta.rawDamagePreset,
      meta.rawInteriorState,
      meta.rawWiringState,
      rng
    )

    const detachedOptions =
      sanitized.doorState === 'detached_door_below' ? [true, false] : [true]

    for (let dIdx = 0; dIdx < detachedOptions.length; dIdx += 1) {
      const allowDetachedDoor = detachedOptions[dIdx]
      const footprintSpec = getElectricalPanelFootprintSpec(
        sanitized.mountingState,
        sanitized.doorState,
        meta.turnSign,
        allowDetachedDoor
      )
      const effectiveDoorState = footprintSpec.effectiveDoorState
      const validationLocalShapes =
        buildElectricalPanelValidationShapes(footprintSpec)
      const detachedDoorPlacement =
        effectiveDoorState === 'detached_door_below'
          ? buildElectricalPanelDetachedDoorPlacement(
              sanitized.mountingState,
              meta.turnSign,
              meta.detachedDoorSeed
            )
          : null

      const effHalfWidth =
        Math.max(Math.abs(footprintSpec.minX), Math.abs(footprintSpec.maxX)) *
        scale

      for (let wIdx = 0; wIdx < orderedWalls.length; wIdx += 1) {
        const wall = orderedWalls[wIdx]
        const { minT, maxT } = computeWallLateralBounds(grid, row, col, wall)
        const minAllowedT = minT + effHalfWidth
        const maxAllowedT = maxT - effHalfWidth
        if (minAllowedT > maxAllowedT) continue

        const centerT = (minAllowedT + maxAllowedT) * 0.5
        const slackT = maxAllowedT - minAllowedT
        const slideOffsets =
          slackT > 0.04
            ? [
                centerT + (rng() - 0.5) * Math.min(slackT, 1.15),
                centerT,
                minAllowedT + slackT * 0.2,
                minAllowedT + slackT * 0.8,
                minAllowedT + slackT * 0.35,
                minAllowedT + slackT * 0.65,
              ]
            : [centerT]

        const rotationYaw = wall.yaw
        const normalDist = CELL_HALF - wallGap - anchorBackDist

        for (let sIdx = 0; sIdx < slideOffsets.length; sIdx += 1) {
          const slide = slideOffsets[sIdx]
          const offsetX = wall.nx * normalDist + wall.tx * slide
          const offsetZ = wall.nz * normalDist + wall.tz * slide
          const worldX = cellCx + offsetX
          const worldZ = cellCz + offsetZ

          const validationWorldShapes = getWorldTransformForDescriptorShapes(
            validationLocalShapes,
            worldX,
            worldZ,
            rotationYaw,
            scale
          )

          if (
            !checkChairCellWallAndPilasterClearance(
              grid,
              row,
              col,
              validationWorldShapes,
              0.001
            )
          ) {
            continue
          }

          if (
            !checkCellCorridorClearanceForWorldShapes(
              grid,
              row,
              col,
              validationWorldShapes,
              MIN_CORRIDOR_PASSAGE_WIDTH
            )
          ) {
            continue
          }

          if (
            overlapsPlacedProps2D(
              validationWorldShapes,
              row,
              col,
              placedProps,
              null,
              0.025
            )
          ) {
            continue
          }

          const descriptor = buildElectricalPanelDescriptorObject({
            id,
            row,
            col,
            wallSide: wall.name,
            offsetX,
            offsetZ,
            rotationYaw,
            scale,
            mountingState: sanitized.mountingState,
            wallCavityState: sanitized.wallCavityState,
            doorState: effectiveDoorState,
            damagePreset: sanitized.damagePreset,
            interiorState: sanitized.interiorState,
            wiringState: sanitized.wiringState,
            finishPreset: meta.finishPreset,
            panelTint: meta.panelTint,
            turnSign: meta.turnSign,
            detachedDoorPlacement,
            validationShapes: validationLocalShapes,
            worldShapes: validationWorldShapes,
          })

          const primary = validationWorldShapes[0]
          return {
            descriptor,
            worldX,
            worldZ,
            boundHalfX:
              Math.max(
                Math.abs(primary.minX - worldX),
                Math.abs(primary.maxX - worldX)
              ) + 0.04,
            boundHalfZ:
              Math.max(
                Math.abs(primary.minZ - worldZ),
                Math.abs(primary.maxZ - worldZ)
              ) + 0.04,
            worldShapes: validationWorldShapes,
          }
        }
      }
    }
  }

  return null
}

function isDeskBrokenEligibleForUnderDeskChair(desc) {
  if (!desc || desc.type !== PROP_TYPES.DESK_BROKEN) return false
  if (desc.layoutMode !== 'wall_backed' && desc.layoutMode !== 'angled_wall') {
    return false
  }
  return (
    desc.variant === 'intact_4leg' ||
    desc.variant === 'front_left_broken' ||
    (desc.variant === 'rear_corner_damaged' && desc.damagedCorner === 'BL')
  )
}

function tryBuildUnderDeskChairPlacement(
  grid,
  targetRow,
  targetCol,
  chairMeta,
  rng,
  placedProps,
  options = null
) {
  const usedHostIds = options?.usedHostIds || null
  const allowPairedReanchor = options?.allowPairedReanchor !== false
  const requireSameOrAdjacentCell = Boolean(options?.requireSameOrAdjacentCell)

  const candidates = []
  for (let i = 0; i < placedProps.length; i += 1) {
    const host = placedProps[i]
    const d = host.descriptor
    if (!isDeskBrokenEligibleForUnderDeskChair(d)) continue
    if (usedHostIds && usedHostIds.has(d.id)) continue
    if (!allowPairedReanchor && (d.row !== targetRow || d.col !== targetCol)) continue
    if (
      requireSameOrAdjacentCell &&
      Math.abs(d.row - targetRow) + Math.abs(d.col - targetCol) > 1
    ) {
      continue
    }
    candidates.push(host)
  }
  if (candidates.length === 0) return null

  const ordered = shuffleWithRng(candidates, rng)
  const poseSpec = getChairOverturnedPoseSpec(chairMeta, 'under_desk')
  const shapes = buildChairColliderShapes(chairMeta, 'under_desk', 'under_desk')

  for (let i = 0; i < ordered.length; i += 1) {
    const host = ordered[i]
    const hd = host.descriptor
    const deskYaw = hd.rotationYaw || 0
    const deskScale = Number.isFinite(hd.scale) && hd.scale > 0 ? hd.scale : 1
    const chairScale = Math.min(deskScale * 0.98, 0.94 + chairMeta.lateralRoll * 0.08)
    const cosD = Math.cos(deskYaw)
    const sinD = Math.sin(deskYaw)

    // Right knee-well bay is x in [-0.14, +0.47], height <= 0.65m, rear modesty at z = -0.245
    const lx = (0.165 + chairMeta.jitterNorm * 0.025) * deskScale
    const lz = (0.35 + chairMeta.lateralRoll * 0.05) * deskScale
    const worldX = host.worldX + (lx * cosD + lz * sinD)
    const worldZ = host.worldZ + (-lx * sinD + lz * cosD)
    const worldYaw =
      deskYaw + chairMeta.layoutTurnSign * (0.06 + Math.abs(chairMeta.jitterNorm) * 0.14)

    const worldShapes = getWorldTransformForDescriptorShapes(
      shapes,
      worldX,
      worldZ,
      worldYaw,
      chairScale
    )
    if (!checkChairCellWallAndPilasterClearance(grid, hd.row, hd.col, worldShapes, 0.014)) {
      continue
    }
    if (overlapsPlacedProps2D(worldShapes, hd.row, hd.col, placedProps, hd.id, 0.025)) {
      continue
    }

    const cellCx = hd.col * CELL_SIZE
    const cellCz = hd.row * CELL_SIZE
    const descriptor = buildOverturnedChairDescriptorFromMeta({
      id: `prop-${PROP_TYPES.CHAIR_OVERTURNED}-${hd.row}-${hd.col}-${placedProps.length}`,
      row: hd.row,
      col: hd.col,
      wallSide: hd.wallSide,
      offsetX: worldX - cellCx,
      offsetZ: worldZ - cellCz,
      worldYaw,
      scale: chairScale,
      chairMeta,
      activePose: 'under_desk',
      layoutMode: 'under_desk',
      supportType: 'under_desk',
      hostPropId: hd.id,
      shapes,
      grid,
      placedProps,
    })
    const absCos = Math.abs(Math.cos(worldYaw))
    const absSin = Math.abs(Math.sin(worldYaw))
    return {
      descriptor,
      worldX,
      worldZ,
      boundHalfX: (poseSpec.footW * absCos + poseSpec.footFront * absSin) * chairScale + 0.06,
      boundHalfZ: (poseSpec.footFront * absCos + poseSpec.footW * absSin) * chairScale + 0.06,
      worldShapes,
    }
  }

  return null
}

function tryBuildPropSupportedChairPlacement(
  grid,
  targetRow,
  targetCol,
  chairMeta,
  rng,
  placedProps,
  options = null
) {
  const usedHostIds = options?.usedHostIds || null
  const allowPairedReanchor = options?.allowPairedReanchor !== false
  const requireSameOrAdjacentCell = Boolean(options?.requireSameOrAdjacentCell)

  const candidates = []
  for (let i = 0; i < placedProps.length; i += 1) {
    const host = placedProps[i]
    const d = host.descriptor
    if (!PROP_SUPPORTED_HOST_TYPES.has(d.type)) continue
    if (d.isOverturned) continue
    if (
      d.type === PROP_TYPES.STORAGE_LOCKER &&
      (d.layoutMode === 'leaning_left' ||
        d.layoutMode === 'leaning_right' ||
        d.layoutMode === 'corner_supported_lean')
    ) {
      continue
    }
    if (d.type === PROP_TYPES.STORAGE_SHELF && !isStorageShelfEligibleAsHost(d)) {
      continue
    }
    if (d.type === PROP_TYPES.INDUSTRIAL_BARREL && !isIndustrialBarrelEligibleAsHost(d)) {
      continue
    }
    if (d.type === PROP_TYPES.WOODEN_CRATE && !isWoodenCrateEligibleAsHost(d)) {
      continue
    }
    if (usedHostIds && usedHostIds.has(d.id)) continue
    if (!allowPairedReanchor && (d.row !== targetRow || d.col !== targetCol)) continue
    if (
      requireSameOrAdjacentCell &&
      Math.abs(d.row - targetRow) + Math.abs(d.col - targetCol) > 1
    ) {
      continue
    }
    candidates.push(host)
  }
  if (candidates.length === 0) return null

  const orderedHosts = shuffleWithRng(candidates, rng)
  const spec = PROP_PLACEMENT_SPECS[PROP_TYPES.CHAIR_OVERTURNED]
  const scale = spec.scaleMin + rng() * (spec.scaleMax - spec.scaleMin)
  const poseSpec = getChairOverturnedPoseSpec(chairMeta, 'prop_supported')
  const shapes = buildChairColliderShapes(chairMeta, 'prop_supported', 'prop_supported')

  // Host contact sides in host-local space: +Z (front), +X (right), -X (left)
  const sideOptions = shuffleWithRng(
    [
      { nx: 0, nz: 1, yawOff: 0 },
      { nx: 1, nz: 0, yawOff: -Math.PI * 0.5 },
      { nx: -1, nz: 0, yawOff: Math.PI * 0.5 },
    ],
    rng
  )

  for (let h = 0; h < orderedHosts.length; h += 1) {
    const host = orderedHosts[h]
    const hd = host.descriptor
    const hostYaw = hd.rotationYaw || 0
    const hostScale = Number.isFinite(hd.scale) && hd.scale > 0 ? hd.scale : 1
    const hostSpec = PROP_PLACEMENT_SPECS[hd.type]
    if (!hostSpec) continue
    const cosH = Math.cos(hostYaw)
    const sinH = Math.sin(hostYaw)

    for (let s = 0; s < sideOptions.length; s += 1) {
      const side = sideOptions[s]
      const hostEdgeDist =
        side.nz > 0
          ? (hostSpec.halfDepthFront || 0.3) * hostScale
          : hostSpec.halfWidth * hostScale
      const chairDist = poseSpec.halfD * scale + 0.008
      const totalDist = hostEdgeDist + chairDist
      const lx = side.nx * totalDist
      const lz = side.nz * totalDist
      const worldX = host.worldX + (lx * cosH + lz * sinH)
      const worldZ = host.worldZ + (-lx * sinH + lz * cosH)
      const worldYaw = hostYaw + side.yawOff + chairMeta.jitterNorm * 0.06

      const worldShapes = getWorldTransformForDescriptorShapes(
        shapes,
        worldX,
        worldZ,
        worldYaw,
        scale
      )
      if (!checkChairCellWallAndPilasterClearance(grid, hd.row, hd.col, worldShapes, 0.015)) {
        continue
      }
      // Check no intersection with ALL OTHER props, plus allow flush lean against host without clipping deep into host core
      if (overlapsPlacedProps2D(worldShapes, hd.row, hd.col, placedProps, hd.id, 0.025)) {
        continue
      }
      const hostShapes = getWorldShapesForPlacedEntry(host)
      let clipsDeepIntoHost = false
      for (let cs = 0; cs < worldShapes.length; cs += 1) {
        for (let hs = 0; hs < hostShapes.length; hs += 1) {
          if (shapeOverlapsShape2D(worldShapes[cs], hostShapes[hs], -0.025)) {
            clipsDeepIntoHost = true
            break
          }
        }
        if (clipsDeepIntoHost) break
      }
      if (clipsDeepIntoHost) continue

      const cellCx = hd.col * CELL_SIZE
      const cellCz = hd.row * CELL_SIZE
      const descriptor = buildOverturnedChairDescriptorFromMeta({
        id: `prop-${PROP_TYPES.CHAIR_OVERTURNED}-${hd.row}-${hd.col}-${placedProps.length}`,
        row: hd.row,
        col: hd.col,
        wallSide: hd.wallSide,
        offsetX: worldX - cellCx,
        offsetZ: worldZ - cellCz,
        worldYaw,
        scale,
        chairMeta,
        activePose: 'prop_supported',
        layoutMode: 'prop_supported',
        supportType: 'prop',
        hostPropId: hd.id,
        shapes,
        grid,
        placedProps,
      })
      const absCos = Math.abs(Math.cos(worldYaw))
      const absSin = Math.abs(Math.sin(worldYaw))
      return {
        descriptor,
        worldX,
        worldZ,
        boundHalfX: (poseSpec.footW * absCos + poseSpec.footFront * absSin) * scale + 0.08,
        boundHalfZ: (poseSpec.footFront * absCos + poseSpec.footW * absSin) * scale + 0.08,
        worldShapes,
      }
    }
  }
  return null
}

// ---------------------------------------------------------------------------
// Procedural Filing Cabinet Metadata, Pose Specs, Corner Support & Colliders
// ---------------------------------------------------------------------------

const FILING_CABINET_UPRIGHT_LAYOUTS = [
  { id: 'wall_backed', weight: 32 },
  { id: 'angled_wall', weight: 16 },
  { id: 'corner_angled', weight: 12 },
  { id: 'facing_wall', weight: 10 },
  { id: 'corner_supported_lean', weight: 9 },
  { id: 'parallel_corridor', weight: 8 },
  { id: 'across_corridor', weight: 6 },
  { id: 'leaning_left', weight: 4 },
  { id: 'leaning_right', weight: 3 },
]

const FILING_CABINET_OVERTURNED_POSES = [
  { id: 'left_side_fall', weight: 13 },
  { id: 'right_side_fall', weight: 13 },
  { id: 'forward_fall', weight: 12 },
  { id: 'backward_fall', weight: 12 },
  { id: 'diagonal_fall', weight: 9 },
  { id: 'horizontal_along_corridor', weight: 9 },
  { id: 'corner_supported_fall', weight: 6 },
  { id: 'wall_supported_fall', weight: 6 },
  { id: 'prop_supported_fall', weight: 6 },
  { id: 'horizontal_across_corridor', weight: 5 },
  { id: 'partially_overturned_wall', weight: 5 },
  { id: 'upper_corner_tilted', weight: 4 },
]

const FILING_CABINET_OVERTURNED_FALLBACKS = [
  'left_side_fall',
  'right_side_fall',
  'horizontal_along_corridor',
  'backward_fall',
  'forward_fall',
  'wall_supported_fall',
]

const CABINET_DRAWER_STATES_UPRIGHT = [
  { id: 'all_closed', weight: 16 },
  { id: 'top_slightly_open', weight: 15 },
  { id: 'middle_partially_open', weight: 14 },
  { id: 'bottom_crooked_sagging', weight: 11 },
  { id: 'two_drawers_staggered', weight: 12 },
  { id: 'one_hanging_out', weight: 8 },
  { id: 'detached_drawer', weight: 5 },
  { id: 'bent_dented_fronts', weight: 7 },
  { id: 'missing_damaged_handles', weight: 6 },
  { id: 'exposed_damaged_rails', weight: 6 },
]

const CABINET_DRAWER_STATES_OVERTURNED = [
  { id: 'top_slightly_open', weight: 9 },
  { id: 'middle_partially_open', weight: 10 },
  { id: 'bottom_crooked_sagging', weight: 9 },
  { id: 'two_drawers_staggered', weight: 11 },
  { id: 'one_hanging_out', weight: 10 },
  { id: 'detached_drawer', weight: 10 },
  { id: 'cascade_spilled_drawers', weight: 9 },
  { id: 'jammed_cascade', weight: 8 },
  { id: 'exposed_damaged_rails', weight: 8 },
  { id: 'bent_dented_fronts', weight: 6 },
  { id: 'missing_damaged_handles', weight: 5 },
  { id: 'all_closed', weight: 5 },
]

const CABINET_INTERIOR_CONTENT_PRESETS = [
  { id: 'organized_aged_files', weight: 22 },
  { id: 'partially_emptied', weight: 20 },
  { id: 'overflowing_folders', weight: 22 },
  { id: 'scattered_records', weight: 20 },
  { id: 'damaged_rails_displaced', weight: 16 },
]

const CABINET_SPILL_STYLES = [
  { id: 'fan_open_drawer', variant: 0, weight: 20 },
  { id: 'fallen_folders_binders', variant: 1, weight: 18 },
  { id: 'detached_drawer_bundle', variant: 2, weight: 16 },
  { id: 'scattered_overlapping_sheets', variant: 3, weight: 16 },
  { id: 'emptied_archive_spread', variant: 4, weight: 15 },
  { id: 'restrained_mixed_cluster', variant: 5, weight: 15 },
]

const CABINET_DETACHED_DRAWER_POSES = [
  { id: 'upright_open', weight: 32 },
  { id: 'tilted_spilled', weight: 26 },
  { id: 'side_resting', weight: 24 },
  { id: 'inverted_wedge', weight: 18 },
]

const CABINET_DAMAGE_PRESETS_UPRIGHT = [
  { id: 'aged_scratched', weight: 18 },
  { id: 'dented_panels', weight: 14 },
  { id: 'rust_scratches', weight: 15 },
  { id: 'bent_corners', weight: 11 },
  { id: 'crushed_edges', weight: 10 },
  { id: 'warped_frame', weight: 9 },
  { id: 'damaged_missing_base', weight: 9 },
  { id: 'broken_rails_misaligned', weight: 9 },
  { id: 'heavy_impact_detached', weight: 5 },
]

const CABINET_DAMAGE_PRESETS_OVERTURNED = [
  { id: 'dented_panels', weight: 16 },
  { id: 'crushed_edges', weight: 15 },
  { id: 'heavy_impact_detached', weight: 14 },
  { id: 'broken_rails_misaligned', weight: 13 },
  { id: 'bent_corners', weight: 12 },
  { id: 'warped_frame', weight: 10 },
  { id: 'damaged_missing_base', weight: 8 },
  { id: 'rust_scratches', weight: 7 },
  { id: 'aged_scratched', weight: 5 },
]

function getCabinetDrawerExtraFront(drawerState) {
  switch (drawerState) {
    case 'top_slightly_open':
      return 0.09
    case 'middle_partially_open':
      return 0.17
    case 'bottom_crooked_sagging':
      return 0.13
    case 'two_drawers_staggered':
      return 0.19
    case 'one_hanging_out':
      return 0.24
    case 'cascade_spilled_drawers':
      return 0.23
    case 'jammed_cascade':
      return 0.19
    case 'exposed_damaged_rails':
      return 0.16
    case 'upward_open_drawers':
      return 0.18
    case 'detached_drawer':
      return 0.055
    case 'bent_dented_fronts':
      return 0.02
    case 'missing_damaged_handles':
      return 0.02
    case 'all_closed':
    default:
      return 0
  }
}

function getDetachedDrawerAttitudeSpec(attitude = 'upright_open') {
  switch (attitude) {
    case 'tilted_spilled':
      return {
        attitude: 'tilted_spilled',
        halfW: 0.238,
        halfD: 0.222,
        height: 0.31,
        extraGap: 0.045,
      }
    case 'side_resting':
      return {
        attitude: 'side_resting',
        halfW: 0.124,
        halfD: 0.202,
        height: 0.448,
        extraGap: 0.04,
      }
    case 'inverted_wedge':
      return {
        attitude: 'inverted_wedge',
        halfW: 0.232,
        halfD: 0.208,
        height: 0.315,
        extraGap: 0.032,
      }
    case 'upright_open':
    default:
      return {
        attitude: 'upright_open',
        halfW: 0.225,
        halfD: 0.202,
        height: 0.235,
        extraGap: 0.045,
      }
  }
}

function resolveCabinetRestingProfile(fallenPose) {
  switch (fallenPose) {
    case 'wall_supported_fall':
    case 'partially_overturned_wall':
    case 'upper_corner_tilted':
      return 'wall_braced'
    case 'corner_supported_fall':
      return 'corner_wedged'
    case 'prop_supported_fall':
      return 'prop_braced'
    case 'forward_fall':
    case 'backward_fall':
    case 'horizontal_along_corridor':
    case 'horizontal_across_corridor':
      return 'flat_settled'
    case 'left_side_fall':
    case 'right_side_fall':
    case 'diagonal_fall':
    default:
      return 'side_settled'
  }
}

function sanitizeCabinetDrawerStateForMode(drawerState, mode, isOverturned, roll = 0.5) {
  if (!isOverturned && mode === 'facing_wall') {
    if (
      drawerState === 'middle_partially_open' ||
      drawerState === 'bottom_crooked_sagging' ||
      drawerState === 'two_drawers_staggered' ||
      drawerState === 'one_hanging_out' ||
      drawerState === 'detached_drawer' ||
      drawerState === 'exposed_damaged_rails'
    ) {
      if (roll < 0.4) return 'all_closed'
      if (roll < 0.72) return 'bent_dented_fronts'
      return 'missing_damaged_handles'
    }
    return drawerState === 'top_slightly_open' ? 'all_closed' : drawerState
  }

  if (isOverturned && mode === 'forward_fall') {
    // Drawers face downward (-Y) onto floor; prevent underground protrusion
    if (
      drawerState !== 'all_closed' &&
      drawerState !== 'bent_dented_fronts' &&
      drawerState !== 'missing_damaged_handles'
    ) {
      if (roll < 0.42) return 'bent_dented_fronts'
      if (roll < 0.74) return 'all_closed'
      return 'missing_damaged_handles'
    }
    return drawerState
  }

  if (isOverturned && mode === 'backward_fall') {
    // Cabinet rests on back so drawers face upward (+Y)
    if (
      drawerState === 'all_closed' ||
      drawerState === 'bent_dented_fronts' ||
      drawerState === 'missing_damaged_handles'
    ) {
      return roll < 0.65 ? 'upward_open_drawers' : drawerState
    }
    if (drawerState === 'top_slightly_open' || drawerState === 'middle_partially_open') {
      return roll < 0.55 ? 'upward_open_drawers' : drawerState
    }
    return drawerState
  }

  if (isOverturned && mode === 'upper_corner_tilted' && drawerState === 'detached_drawer') {
    return 'exposed_damaged_rails'
  }

  return drawerState
}

function resolveFilingCabinetMetadata(rng, isOverturned = false) {
  const layoutMode = isOverturned
    ? null
    : pickWeightedEntry(rng, FILING_CABINET_UPRIGHT_LAYOUTS).id
  const fallenPose = isOverturned
    ? pickWeightedEntry(rng, FILING_CABINET_OVERTURNED_POSES).id
    : null
  let drawerState = pickWeightedEntry(
    rng,
    isOverturned ? CABINET_DRAWER_STATES_OVERTURNED : CABINET_DRAWER_STATES_UPRIGHT
  ).id
  let damagePreset = pickWeightedEntry(
    rng,
    isOverturned ? CABINET_DAMAGE_PRESETS_OVERTURNED : CABINET_DAMAGE_PRESETS_UPRIGHT
  ).id

  const storyRoll = rng()
  const turnSign = rng() < 0.5 ? -1 : 1
  const detachedSideSign = rng() < 0.5 ? -1 : 1
  const jitterNorm = (rng() - 0.5) * 2
  const lateralRoll = rng()
  const paperRoll = rng()
  const poseSubVariant = Math.floor(rng() * 3) % 3
  const drawerStoryVariant = Math.floor(rng() * 3) % 3
  const drawerSlotVariant = isOverturned ? Math.floor(rng() * 4) % 4 : 0
  let interiorContentPreset = isOverturned
    ? pickWeightedEntry(rng, CABINET_INTERIOR_CONTENT_PRESETS).id
    : 'organized_aged_files'
  const spillPick = isOverturned
    ? pickWeightedEntry(rng, CABINET_SPILL_STYLES)
    : null
  let spillStyle = spillPick ? spillPick.id : 'fan_open_drawer'
  let spilledPaperVariant = isOverturned
    ? spillPick.variant
    : Math.floor(rng() * 3) % 3
  const detachedDrawerPose = isOverturned
    ? pickWeightedEntry(rng, CABINET_DETACHED_DRAWER_POSES).id
    : 'upright_open'
  const cabinetTint = Math.round((0.86 + rng() * 0.2) * 1000) / 1000

  // Coherent storytelling pairing between pose/lean, damage history, and drawer state
  if (!isOverturned) {
    if (
      (layoutMode === 'leaning_left' || layoutMode === 'leaning_right') &&
      damagePreset === 'aged_scratched'
    ) {
      damagePreset = storyRoll < 0.55 ? 'damaged_missing_base' : 'warped_frame'
    }
    if (damagePreset === 'broken_rails_misaligned' && drawerState === 'all_closed') {
      drawerState = storyRoll < 0.5 ? 'exposed_damaged_rails' : 'bottom_crooked_sagging'
    }
    if (damagePreset === 'heavy_impact_detached' && drawerState === 'all_closed') {
      drawerState = storyRoll < 0.55 ? 'detached_drawer' : 'one_hanging_out'
    }
  } else {
    if (fallenPose === 'backward_fall' && storyRoll < 0.44) {
      drawerState = 'upward_open_drawers'
    } else if (
      (fallenPose === 'wall_supported_fall' ||
        fallenPose === 'corner_supported_fall' ||
        fallenPose === 'prop_supported_fall' ||
        fallenPose === 'upper_corner_tilted' ||
        fallenPose === 'partially_overturned_wall') &&
      damagePreset === 'aged_scratched'
    ) {
      damagePreset = storyRoll < 0.5 ? 'crushed_edges' : 'bent_corners'
    }
    if (damagePreset === 'broken_rails_misaligned' && drawerState === 'all_closed') {
      drawerState = storyRoll < 0.5 ? 'exposed_damaged_rails' : 'jammed_cascade'
    }
    if (
      damagePreset === 'heavy_impact_detached' &&
      fallenPose !== 'forward_fall' &&
      fallenPose !== 'upper_corner_tilted' &&
      storyRoll < 0.42
    ) {
      drawerState = 'detached_drawer'
    }
    if (
      (damagePreset === 'broken_rails_misaligned' ||
        drawerState === 'exposed_damaged_rails' ||
        drawerState === 'jammed_cascade') &&
      interiorContentPreset === 'organized_aged_files' &&
      storyRoll < 0.65
    ) {
      interiorContentPreset = 'damaged_rails_displaced'
    } else if (
      drawerState === 'cascade_spilled_drawers' &&
      interiorContentPreset === 'organized_aged_files'
    ) {
      interiorContentPreset = storyRoll < 0.55 ? 'overflowing_folders' : 'scattered_records'
    }
  }

  drawerState = sanitizeCabinetDrawerStateForMode(
    drawerState,
    isOverturned ? fallenPose : layoutMode,
    isOverturned,
    storyRoll
  )

  if (isOverturned) {
    if (drawerState === 'detached_drawer' && storyRoll < 0.45) {
      spillStyle = 'detached_drawer_bundle'
      spilledPaperVariant = 2
    } else if (fallenPose === 'forward_fall' && spillStyle === 'detached_drawer_bundle') {
      spillStyle = 'restrained_mixed_cluster'
      spilledPaperVariant = 5
    }
  }

  const hasSpilledPapers = isOverturned
    ? fallenPose === 'forward_fall'
      ? paperRoll < 0.44
      : drawerState === 'cascade_spilled_drawers' || drawerState === 'detached_drawer'
        ? paperRoll < 0.84
        : paperRoll < 0.74
    : drawerState === 'one_hanging_out' ||
        drawerState === 'detached_drawer' ||
        drawerState === 'two_drawers_staggered'
      ? paperRoll < 0.42
      : paperRoll < 0.14

  return {
    isOverturned,
    preferredLayout: layoutMode,
    fallenPose,
    drawerState,
    damagePreset,
    turnSign,
    detachedSideSign,
    jitterNorm,
    lateralRoll,
    storyRoll,
    poseSubVariant,
    drawerStoryVariant,
    drawerSlotVariant,
    interiorContentPreset,
    spillStyle,
    spilledPaperVariant,
    detachedDrawerPose,
    cabinetTint,
    hasSpilledPapers,
  }
}

function getOverturnedCabinetPoseSpec(cabinetMeta, fallenPose, activeDrawerState) {
  const pose = fallenPose || cabinetMeta.fallenPose || 'left_side_fall'
  const extraZ = getCabinetDrawerExtraFront(activeDrawerState)
  const diagSign = cabinetMeta.turnSign >= 0 ? 1 : -1

  if (pose === 'forward_fall') {
    return {
      halfW: 0.275,
      halfD: 0.675,
      centerX: 0,
      centerZ: 0,
      shapeYaw: 0,
      height: 0.56,
      footW: 0.285,
      footBack: 0.685,
      footFront: 0.685,
      drawerFacing: 'down',
    }
  }
  if (pose === 'backward_fall') {
    return {
      halfW: 0.275,
      halfD: 0.675,
      centerX: 0,
      centerZ: 0,
      shapeYaw: 0,
      height: Math.round((0.56 + extraZ * 0.85) * 1000) / 1000,
      footW: 0.285,
      footBack: 0.685,
      footFront: 0.685,
      drawerFacing: 'up',
    }
  }
  if (pose === 'left_side_fall' || pose === 'right_side_fall' || pose === 'horizontal_along_corridor') {
    const halfD = Math.round((0.285 + extraZ * 0.5) * 1000) / 1000
    const centerZ = Math.round(extraZ * 0.45 * 1000) / 1000
    return {
      halfW: 0.675,
      halfD,
      centerX: 0,
      centerZ,
      shapeYaw: 0,
      height: 0.54,
      footW: 0.685,
      footBack: 0.295,
      footFront: 0.295 + extraZ,
      drawerFacing: 'corridor',
    }
  }
  if (pose === 'diagonal_fall') {
    const halfD = Math.round((0.295 + extraZ * 0.5) * 1000) / 1000
    const skew = diagSign * (0.4 + Math.abs(cabinetMeta.jitterNorm) * 0.1)
    const absC = Math.abs(Math.cos(skew))
    const absS = Math.abs(Math.sin(skew))
    const footW = 0.685 * absC + (0.295 + extraZ) * absS
    const footB = 0.685 * absS + 0.295 * absC
    const footF = 0.685 * absS + (0.295 + extraZ) * absC
    return {
      halfW: 0.675,
      halfD,
      centerX: 0,
      centerZ: Math.round(extraZ * 0.4 * 1000) / 1000,
      shapeYaw: Math.round(skew * 10000) / 10000,
      height: 0.55,
      footW,
      footBack: footB,
      footFront: footF,
      drawerFacing: 'diagonal',
    }
  }
  if (pose === 'horizontal_across_corridor') {
    const halfD = Math.round((0.285 + extraZ * 0.5) * 1000) / 1000
    return {
      halfW: 0.675,
      halfD,
      centerX: 0,
      centerZ: Math.round(extraZ * 0.45 * 1000) / 1000,
      shapeYaw: 0,
      height: 0.54,
      footW: 0.685,
      footBack: 0.295,
      footFront: 0.295 + extraZ,
      drawerFacing: 'across_side',
    }
  }
  if (pose === 'wall_supported_fall') {
    const halfD = Math.round((0.57 + extraZ * 0.35) * 1000) / 1000
    return {
      halfW: 0.28,
      halfD,
      centerX: 0,
      centerZ: Math.round(extraZ * 0.3 * 1000) / 1000,
      shapeYaw: 0,
      height: 1.14,
      footW: 0.29,
      footBack: 0.58,
      footFront: 0.58 + extraZ * 0.65,
      drawerFacing: 'up_corridor',
    }
  }
  if (pose === 'prop_supported_fall') {
    const halfD = Math.round((0.56 + extraZ * 0.34) * 1000) / 1000
    return {
      halfW: 0.31,
      halfD,
      centerX: 0,
      centerZ: Math.round(extraZ * 0.28 * 1000) / 1000,
      shapeYaw: 0,
      height: 1.12,
      footW: 0.32,
      footBack: 0.57,
      footFront: 0.57 + extraZ * 0.62,
      drawerFacing: 'up_corridor',
    }
  }
  if (pose === 'corner_supported_fall') {
    const halfD = Math.round((0.59 + extraZ * 0.32) * 1000) / 1000
    return {
      halfW: 0.44,
      halfD,
      centerX: 0,
      centerZ: Math.round(extraZ * 0.25 * 1000) / 1000,
      shapeYaw: 0,
      height: 1.04,
      footW: 0.45,
      footBack: 0.6,
      footFront: 0.6 + extraZ * 0.55,
      drawerFacing: 'up_corridor',
    }
  }
  if (pose === 'partially_overturned_wall') {
    const halfD = Math.round((0.3 + extraZ * 0.45) * 1000) / 1000
    return {
      halfW: 0.62,
      halfD,
      centerX: 0,
      centerZ: Math.round(extraZ * 0.4 * 1000) / 1000,
      shapeYaw: 0,
      height: 0.98,
      footW: 0.63,
      footBack: 0.31,
      footFront: 0.31 + extraZ * 0.9,
      drawerFacing: 'corridor',
    }
  }
  // 'upper_corner_tilted'
  return {
    halfW: 0.49,
    halfD: Math.round((0.51 + extraZ * 0.3) * 1000) / 1000,
    centerX: 0,
    centerZ: Math.round(extraZ * 0.25 * 1000) / 1000,
    shapeYaw: 0,
    height: 1.18,
    footW: 0.5,
    footBack: 0.52,
    footFront: 0.52 + extraZ * 0.55,
    drawerFacing: 'up_diagonal',
  }
}

function getUprightCabinetFootprint(layoutMode, activeDrawerState) {
  const extraZ = getCabinetDrawerExtraFront(activeDrawerState)
  const isLeaning =
    layoutMode === 'leaning_left' ||
    layoutMode === 'leaning_right' ||
    layoutMode === 'corner_supported_lean'
  const leanPadX = isLeaning ? 0.085 : 0
  const hasDetached = activeDrawerState === 'detached_drawer'
  return {
    hw: 0.275 + leanPadX + (hasDetached ? 0.22 : 0),
    hb: 0.3 + (isLeaning ? 0.035 : 0),
    hf: 0.265 + extraZ + (hasDetached ? 0.14 : 0),
  }
}

function resolveOverturnedDetachedDrawerPlacement(
  cabinetMeta,
  pose,
  spec,
  attitude = 'upright_open'
) {
  const sideSign = cabinetMeta.detachedSideSign >= 0 ? 1 : -1
  const attSpec = getDetachedDrawerAttitudeSpec(attitude)
  const yawRef = spec.shapeYaw || 0

  if (pose === 'backward_fall') {
    const detYaw = Math.round(sideSign * (attitude === 'side_resting' ? 0.14 : 0.24) * 1000) / 1000
    const cosR = Math.abs(Math.cos(detYaw))
    const sinR = Math.abs(Math.sin(detYaw))
    const radialW = attSpec.halfW * cosR + attSpec.halfD * sinR
    const lx = sideSign * (spec.halfW + radialW + attSpec.extraGap)
    const lz = attitude === 'inverted_wedge' ? 0.04 : 0.12
    return {
      attitude: attSpec.attitude,
      x: Math.round(lx * 1000) / 1000,
      z: Math.round(lz * 1000) / 1000,
      halfW: attSpec.halfW,
      halfD: attSpec.halfD,
      yaw: detYaw,
      height: attSpec.height,
    }
  }

  const relYaw =
    attitude === 'side_resting'
      ? sideSign * 0.12
      : attitude === 'inverted_wedge'
        ? sideSign * 0.16
        : sideSign * 0.2
  const detYaw = Math.round((yawRef + relYaw) * 1000) / 1000
  const cosRel = Math.abs(Math.cos(relYaw))
  const sinRel = Math.abs(Math.sin(relYaw))
  const radialD = attSpec.halfD * cosRel + attSpec.halfW * sinRel
  const detDist = spec.halfD + radialD + attSpec.extraGap
  const latShift =
    attitude === 'inverted_wedge'
      ? sideSign * 0.05
      : attitude === 'side_resting'
        ? sideSign * 0.11
        : sideSign * 0.08
  const lx = spec.centerX + Math.sin(yawRef) * detDist + latShift * Math.cos(yawRef)
  const lz = spec.centerZ + Math.cos(yawRef) * detDist - latShift * Math.sin(yawRef)

  return {
    attitude: attSpec.attitude,
    x: Math.round(lx * 1000) / 1000,
    z: Math.round(lz * 1000) / 1000,
    halfW: attSpec.halfW,
    halfD: attSpec.halfD,
    yaw: detYaw,
    height: attSpec.height,
  }
}

function buildFilingCabinetColliderShapes(
  cabinetMeta,
  mode,
  activeDrawerState,
  leanSide = 'none',
  detachedDrawerPoseOverride = null
) {
  const isOverturned = cabinetMeta.isOverturned
  const extraZ = getCabinetDrawerExtraFront(activeDrawerState)
  const sideSign = cabinetMeta.detachedSideSign >= 0 ? 1 : -1

  if (!isOverturned) {
    const isLeaning =
      leanSide === 'left' ||
      leanSide === 'right' ||
      mode === 'leaning_left' ||
      mode === 'leaning_right' ||
      mode === 'corner_supported_lean'
    const leanPadX = isLeaning ? 0.06 : 0
    const backEdge = -0.295 - (isLeaning ? 0.025 : 0)
    const frontEdge = 0.265 + extraZ
    const centerZ = (backEdge + frontEdge) * 0.5
    const halfD = (frontEdge - backEdge) * 0.5
    const shapes = [
      {
        kind: 'obb',
        x: 0,
        z: Math.round(centerZ * 1000) / 1000,
        halfW: Math.round((0.27 + leanPadX) * 1000) / 1000,
        halfD: Math.round(halfD * 1000) / 1000,
        yaw: 0,
        height: 1.34,
        blocksVision: true,
      },
    ]
    if (activeDrawerState === 'detached_drawer') {
      shapes.push({
        kind: 'obb',
        x: Math.round(sideSign * 0.53 * 1000) / 1000,
        z: 0.18,
        halfW: 0.225,
        halfD: 0.205,
        yaw: Math.round(sideSign * 0.22 * 1000) / 1000,
        height: 0.24,
        blocksVision: false,
      })
    }
    return shapes
  }

  const pose = mode || cabinetMeta.fallenPose
  const spec = getOverturnedCabinetPoseSpec(cabinetMeta, pose, activeDrawerState)
  const shapes = [
    {
      kind: 'obb',
      x: spec.centerX,
      z: spec.centerZ,
      halfW: spec.halfW,
      halfD: spec.halfD,
      yaw: spec.shapeYaw,
      height: spec.height,
      blocksVision: false,
    },
  ]

  if (activeDrawerState === 'detached_drawer' && pose !== 'forward_fall') {
    const activeAttitude = detachedDrawerPoseOverride || cabinetMeta.detachedDrawerPose || 'upright_open'
    const det = resolveOverturnedDetachedDrawerPlacement(cabinetMeta, pose, spec, activeAttitude)
    shapes.push({
      kind: 'obb',
      x: det.x,
      z: det.z,
      halfW: det.halfW,
      halfD: det.halfD,
      yaw: det.yaw,
      height: det.height,
      blocksVision: false,
    })
  }

  return shapes
}

function buildCabinetLayoutSequence(cabinetMeta, activePose = null) {
  if (!cabinetMeta.isOverturned) {
    const pref = cabinetMeta.preferredLayout
    if (pref === 'wall_backed') return ['wall_backed']
    if (pref === 'across_corridor') return ['across_corridor', 'parallel_corridor', 'angled_wall', 'wall_backed']
    if (pref === 'corner_angled' || pref === 'corner_supported_lean') {
      return ['angled_wall', 'wall_backed']
    }
    return [pref, 'angled_wall', 'wall_backed']
  }

  const pose = activePose || cabinetMeta.fallenPose
  if (pose === 'horizontal_across_corridor') {
    return ['across_corridor']
  }
  if (pose === 'wall_supported_fall' || pose === 'upper_corner_tilted') {
    return ['wall_supported']
  }
  if (pose === 'partially_overturned_wall') {
    return ['partially_overturned_wall']
  }
  if (pose === 'horizontal_along_corridor') {
    return ['along_corridor']
  }
  return ['standard']
}

function resolveCabinetYawDelta(cabinetMeta, layoutMode, activePose = null) {
  const sign = cabinetMeta.turnSign
  const j = cabinetMeta.jitterNorm

  if (!cabinetMeta.isOverturned) {
    if (layoutMode === 'wall_backed') {
      return j * 0.055
    }
    if (layoutMode === 'angled_wall') {
      return sign * (0.24 + Math.abs(j) * 0.24)
    }
    if (layoutMode === 'facing_wall') {
      return Math.PI + j * 0.14
    }
    if (layoutMode === 'parallel_corridor') {
      return sign * (Math.PI * 0.5) + j * 0.075
    }
    if (layoutMode === 'across_corridor') {
      return sign * (Math.PI * 0.5) + j * 0.12
    }
    if (layoutMode === 'leaning_left' || layoutMode === 'leaning_right') {
      return j * 0.05
    }
    return j * 0.06
  }

  const pose = activePose || cabinetMeta.fallenPose
  if (pose === 'horizontal_across_corridor') {
    return sign * (Math.PI * 0.5) + j * 0.08
  }
  if (pose === 'partially_overturned_wall') {
    // Rotate +/-90 deg so tilted top leans directly into the anchor corridor wall
    return sign * (Math.PI * 0.5) + j * 0.04
  }
  if (pose === 'horizontal_along_corridor') {
    return j * 0.06
  }
  if (pose === 'wall_supported_fall' || pose === 'upper_corner_tilted') {
    return j * 0.06
  }
  if (pose === 'forward_fall' || pose === 'backward_fall') {
    return sign * (Math.PI * 0.5) + j * 0.14
  }
  return j * 0.14
}

function findPerpendicularWallPairs(wallNeighbors) {
  const pairs = []
  if (!Array.isArray(wallNeighbors) || wallNeighbors.length < 2) return pairs
  for (let i = 0; i < wallNeighbors.length; i += 1) {
    for (let j = i + 1; j < wallNeighbors.length; j += 1) {
      const a = wallNeighbors[i]
      const b = wallNeighbors[j]
      if (a.nx * b.nx + a.nz * b.nz === 0) {
        pairs.push([a, b])
      }
    }
  }
  return pairs
}

function getPerpendicularWallLeanSide(backingWall, sideWall) {
  // Local +X under Three.js Ry(yaw) is (cos(yaw), -sin(yaw)); dot with sideWall outward normal
  const rightX = Math.cos(backingWall.yaw)
  const rightZ = -Math.sin(backingWall.yaw)
  const dot = sideWall.nx * rightX + sideWall.nz * rightZ
  return dot >= 0 ? 'right' : 'left'
}

function buildCabinetDescriptorObject({
  id,
  propType,
  row,
  col,
  wallSide,
  offsetX,
  offsetZ,
  worldYaw,
  scale,
  cabinetMeta,
  activeMode,
  activeDrawerState,
  activeDetachedDrawerPose,
  supportType,
  leanSide,
  hostPropId = null,
  shapes,
}) {
  const isOverturned = propType === PROP_TYPES.FILING_CABINET_OVERTURNED
  const poseSpec = isOverturned
    ? getOverturnedCabinetPoseSpec(cabinetMeta, activeMode, activeDrawerState)
    : null
  const descriptor = {
    id,
    type: propType,
    row,
    col,
    wallSide,
    wallMounted: false,
    offsetX: Math.round(offsetX * 10000) / 10000,
    offsetZ: Math.round(offsetZ * 10000) / 10000,
    rotationYaw: Math.round(worldYaw * 10000) / 10000,
    scale: Math.round(scale * 10000) / 10000,
    variant: activeMode,
    drawerState: activeDrawerState,
    damagePreset: cabinetMeta.damagePreset,
    poseSubVariant: cabinetMeta.poseSubVariant,
    drawerStoryVariant: cabinetMeta.drawerStoryVariant,
    spilledPaperVariant: cabinetMeta.spilledPaperVariant,
    turnSign: cabinetMeta.turnSign,
    detachedSideSign: cabinetMeta.detachedSideSign,
    supportType,
    leanSide: leanSide || 'none',
    cabinetTint: cabinetMeta.cabinetTint,
    hasSpilledPapers: Boolean(
      cabinetMeta.hasSpilledPapers &&
        (isOverturned || activeMode !== 'facing_wall')
    ),
    height: isOverturned ? poseSpec.height : 1.34,
    shapes,
  }
  if (isOverturned) {
    descriptor.fallenPose = activeMode
    descriptor.drawerFacing = poseSpec.drawerFacing
    descriptor.skewYaw = poseSpec.shapeYaw || 0
    descriptor.drawerSlotVariant = cabinetMeta.drawerSlotVariant
    descriptor.interiorContentPreset = cabinetMeta.interiorContentPreset
    descriptor.spillStyle = cabinetMeta.spillStyle
    descriptor.restingProfile = resolveCabinetRestingProfile(activeMode)
    if (hostPropId) {
      descriptor.hostPropId = hostPropId
    }
    if (activeDrawerState === 'detached_drawer' && activeMode !== 'forward_fall') {
      const detAtt = activeDetachedDrawerPose || cabinetMeta.detachedDrawerPose || 'upright_open'
      descriptor.detachedDrawerPose = detAtt
      const detShape = shapes[1]
      if (detShape) {
        descriptor.detachedDrawerPlacement = {
          attitude: detAtt,
          x: detShape.x,
          z: detShape.z,
          yaw: detShape.yaw,
          halfW: detShape.halfW,
          halfD: detShape.halfD,
          height: detShape.height,
        }
      }
    }
  } else {
    descriptor.layoutMode = activeMode
  }
  return descriptor
}

function buildDetachedDrawerAttemptPairs(cabinetMeta, activeDrawerState, isOverturned) {
  if (!isOverturned || activeDrawerState !== 'detached_drawer') {
    return activeDrawerState === 'detached_drawer'
      ? [
          { drawerState: 'detached_drawer', detachedPose: 'upright_open' },
          { drawerState: 'exposed_damaged_rails', detachedPose: null },
        ]
      : [{ drawerState: activeDrawerState, detachedPose: null }]
  }
  const preferred = cabinetMeta.detachedDrawerPose || 'upright_open'
  const attempts = [{ drawerState: 'detached_drawer', detachedPose: preferred }]
  if (preferred !== 'upright_open') {
    attempts.push({ drawerState: 'detached_drawer', detachedPose: 'upright_open' })
  }
  attempts.push({ drawerState: 'exposed_damaged_rails', detachedPose: null })
  return attempts
}

function isHostEligibleForSupportedCabinet(desc) {
  if (!desc || !PROP_SUPPORTED_HOST_TYPES.has(desc.type)) return false
  if (desc.isOverturned) return false
  if (desc.type === PROP_TYPES.DESK_BROKEN) {
    return desc.variant !== 'two_leg_collapsed' && desc.layoutMode !== 'breadthwise'
  }
  if (desc.type === PROP_TYPES.FILING_CABINET) {
    return (
      desc.layoutMode !== 'leaning_left' &&
      desc.layoutMode !== 'leaning_right' &&
      desc.layoutMode !== 'corner_supported_lean' &&
      desc.layoutMode !== 'across_corridor'
    )
  }
  if (desc.type === PROP_TYPES.STORAGE_LOCKER) {
    return (
      !desc.isOverturned &&
      desc.poseFamily !== 'overturned' &&
      desc.layoutMode !== 'leaning_left' &&
      desc.layoutMode !== 'leaning_right' &&
      desc.layoutMode !== 'corner_supported_lean'
    )
  }
  if (desc.type === PROP_TYPES.STORAGE_SHELF) {
    return isStorageShelfEligibleAsHost(desc)
  }
  if (desc.type === PROP_TYPES.INDUSTRIAL_BARREL) {
    return isIndustrialBarrelEligibleAsHost(desc)
  }
  if (desc.type === PROP_TYPES.WOODEN_CRATE) {
    return isWoodenCrateEligibleAsHost(desc)
  }
  return true
}

function checkCellCorridorClearanceForWorldShapes(
  grid,
  row,
  col,
  worldShapes,
  minPassage = MIN_CORRIDOR_PASSAGE_WIDTH
) {
  if (!Array.isArray(worldShapes) || worldShapes.length === 0) return true
  const cellCx = col * CELL_SIZE
  const cellCz = row * CELL_SIZE
  let minX = Infinity
  let maxX = -Infinity
  let minZ = Infinity
  let maxZ = -Infinity
  for (let i = 0; i < worldShapes.length; i += 1) {
    const s = worldShapes[i]
    if (s.minX < minX) minX = s.minX
    if (s.maxX > maxX) maxX = s.maxX
    if (s.minZ < minZ) minZ = s.minZ
    if (s.maxZ > maxZ) maxZ = s.maxZ
  }

  const wallW = isWallAt(grid, row, col - 1)
  const wallE = isWallAt(grid, row, col + 1)
  if (wallW && wallE) {
    const westFace = cellCx - CELL_HALF + (isEvenWallNode(grid, row, col - 1) ? PILASTER_PLINTH_OUTER_REACH : 0)
    const eastFace = cellCx + CELL_HALF - (isEvenWallNode(grid, row, col + 1) ? PILASTER_PLINTH_OUTER_REACH : 0)
    const clearW = minX - westFace
    const clearE = eastFace - maxX
    if (Math.max(clearW, clearE) < minPassage) return false
  }

  const wallN = isWallAt(grid, row - 1, col)
  const wallS = isWallAt(grid, row + 1, col)
  if (wallN && wallS) {
    const northFace = cellCz - CELL_HALF + (isEvenWallNode(grid, row - 1, col) ? PILASTER_PLINTH_OUTER_REACH : 0)
    const southFace = cellCz + CELL_HALF - (isEvenWallNode(grid, row + 1, col) ? PILASTER_PLINTH_OUTER_REACH : 0)
    const clearN = minZ - northFace
    const clearS = southFace - maxZ
    if (Math.max(clearN, clearS) < minPassage) return false
  }

  return true
}

function tryBuildPropSupportedCabinetPlacement(
  grid,
  targetRow,
  targetCol,
  cabinetMeta,
  rng,
  placedProps,
  options = null
) {
  const usedHostIds = options?.usedHostIds || null
  const allowPairedReanchor = options?.allowPairedReanchor !== false
  const requireSameOrAdjacentCell = Boolean(options?.requireSameOrAdjacentCell)

  const candidates = []
  for (let i = 0; i < placedProps.length; i += 1) {
    const host = placedProps[i]
    const d = host.descriptor
    if (!isHostEligibleForSupportedCabinet(d)) continue
    if (usedHostIds && usedHostIds.has(d.id)) continue
    if (!allowPairedReanchor && (d.row !== targetRow || d.col !== targetCol)) continue
    if (
      requireSameOrAdjacentCell &&
      Math.abs(d.row - targetRow) + Math.abs(d.col - targetCol) > 1
    ) {
      continue
    }
    candidates.push(host)
  }
  if (candidates.length === 0) return null

  const orderedHosts = shuffleWithRng(candidates, rng)
  const spec = PROP_PLACEMENT_SPECS[PROP_TYPES.FILING_CABINET_OVERTURNED]
  const scale = spec.scaleMin + rng() * (spec.scaleMax - spec.scaleMin)
  const baseDrawerState = sanitizeCabinetDrawerStateForMode(
    cabinetMeta.drawerState,
    'prop_supported_fall',
    true,
    cabinetMeta.storyRoll
  )
  const attemptPairs = buildDetachedDrawerAttemptPairs(cabinetMeta, baseDrawerState, true)

  const sideOptions = shuffleWithRng(
    [
      { nx: 0, nz: 1, yawOff: 0 },
      { nx: 1, nz: 0, yawOff: -Math.PI * 0.5 },
      { nx: -1, nz: 0, yawOff: Math.PI * 0.5 },
    ],
    rng
  )

  for (let h = 0; h < orderedHosts.length; h += 1) {
    const host = orderedHosts[h]
    const hd = host.descriptor
    const hostYaw = hd.rotationYaw || 0
    const hostScale = Number.isFinite(hd.scale) && hd.scale > 0 ? hd.scale : 1
    const hostSpec = PROP_PLACEMENT_SPECS[hd.type]
    if (!hostSpec) continue
    const cosH = Math.cos(hostYaw)
    const sinH = Math.sin(hostYaw)
    const hostShapes = getWorldShapesForPlacedEntry(host)

    for (let s = 0; s < sideOptions.length; s += 1) {
      const side = sideOptions[s]
      const hostEdgeDist =
        side.nz > 0
          ? (hostSpec.halfDepthFront || 0.32) * hostScale
          : hostSpec.halfWidth * hostScale

      for (let aIdx = 0; aIdx < attemptPairs.length; aIdx += 1) {
        const { drawerState: tryDrawer, detachedPose } = attemptPairs[aIdx]
        const poseSpec = getOverturnedCabinetPoseSpec(cabinetMeta, 'prop_supported_fall', tryDrawer)
        const shapes = buildFilingCabinetColliderShapes(
          cabinetMeta,
          'prop_supported_fall',
          tryDrawer,
          'none',
          detachedPose
        )
        const cabBackExtent = (poseSpec.halfD - poseSpec.centerZ) * scale + 0.025
        const totalDist = hostEdgeDist + cabBackExtent
        const lx = side.nx * totalDist
        const lz = side.nz * totalDist
        const worldX = host.worldX + (lx * cosH + lz * sinH)
        const worldZ = host.worldZ + (-lx * sinH + lz * cosH)
        const worldYaw = hostYaw + side.yawOff + cabinetMeta.jitterNorm * 0.05

        const worldShapes = getWorldTransformForDescriptorShapes(
          shapes,
          worldX,
          worldZ,
          worldYaw,
          scale
        )
        if (!checkChairCellWallAndPilasterClearance(grid, hd.row, hd.col, worldShapes, 0.015)) {
          continue
        }
        // Preserve >= 1.90m navigable corridor width across the host cell (including host + cabinet combined)
        if (
          !checkCellCorridorClearanceForWorldShapes(
            grid,
            hd.row,
            hd.col,
            [...hostShapes, ...worldShapes],
            MIN_CORRIDOR_PASSAGE_WIDTH
          )
        ) {
          continue
        }
        if (overlapsPlacedProps2D(worldShapes, hd.row, hd.col, placedProps, hd.id, 0.035)) {
          continue
        }
        // Strictly prevent cabinet or detached drawer from penetrating its upright host prop
        let penetratesHost = false
        for (let cs = 0; cs < worldShapes.length; cs += 1) {
          for (let hs = 0; hs < hostShapes.length; hs += 1) {
            if (shapeOverlapsShape2D(worldShapes[cs], hostShapes[hs], 0.004)) {
              penetratesHost = true
              break
            }
          }
          if (penetratesHost) break
        }
        if (penetratesHost) continue

        const cellCx = hd.col * CELL_SIZE
        const cellCz = hd.row * CELL_SIZE
        const primary = worldShapes[0]
        const descriptor = buildCabinetDescriptorObject({
          id: `prop-${PROP_TYPES.FILING_CABINET_OVERTURNED}-${hd.row}-${hd.col}-${placedProps.length}`,
          propType: PROP_TYPES.FILING_CABINET_OVERTURNED,
          row: hd.row,
          col: hd.col,
          wallSide: hd.wallSide,
          offsetX: worldX - cellCx,
          offsetZ: worldZ - cellCz,
          worldYaw,
          scale,
          cabinetMeta,
          activeMode: 'prop_supported_fall',
          activeDrawerState: tryDrawer,
          activeDetachedDrawerPose: detachedPose,
          supportType: 'prop',
          leanSide: 'none',
          hostPropId: hd.id,
          shapes,
        })
        return {
          descriptor,
          worldX,
          worldZ,
          boundHalfX: (primary.maxX - primary.minX) * 0.5 + 0.08,
          boundHalfZ: (primary.maxZ - primary.minZ) * 0.5 + 0.08,
          worldShapes,
        }
      }
    }
  }
  return null
}

function tryBuildCornerCabinetPlacement(
  grid,
  row,
  col,
  propType,
  wallNeighbors,
  cabinetMeta,
  rng,
  placedProps,
  id
) {
  const pairs = findPerpendicularWallPairs(wallNeighbors)
  if (pairs.length === 0) return null

  const isOverturned = propType === PROP_TYPES.FILING_CABINET_OVERTURNED
  const mode = isOverturned ? cabinetMeta.fallenPose : cabinetMeta.preferredLayout
  const spec = PROP_PLACEMENT_SPECS[propType]
  const scale = spec.scaleMin + rng() * (spec.scaleMax - spec.scaleMin)
  const shuffledPairs = shuffleWithRng(pairs, rng)
  const cellCx = col * CELL_SIZE
  const cellCz = row * CELL_SIZE

  const baseModeDrawerState = sanitizeCabinetDrawerStateForMode(
    cabinetMeta.drawerState,
    mode,
    isOverturned,
    cabinetMeta.storyRoll
  )
  const drawerAttemptPairs = buildDetachedDrawerAttemptPairs(
    cabinetMeta,
    baseModeDrawerState,
    isOverturned
  )

  for (let p = 0; p < shuffledPairs.length; p += 1) {
    const [wallA, wallB] = shuffledPairs[p]

    // Orientation 1: Diagonal 45 deg into corner (`corner_angled` upright or `corner_supported_fall` overturned)
    if (mode === 'corner_angled' || mode === 'corner_supported_fall') {
      const cnx = wallA.nx + wallB.nx
      const cnz = wallA.nz + wallB.nz
      const invDiag = Math.SQRT1_2
      const inX = -cnx * invDiag
      const inZ = -cnz * invDiag
      const worldYaw = Math.atan2(-cnx, -cnz) + cabinetMeta.jitterNorm * 0.075
      const cornerX = cellCx + cnx * CELL_HALF
      const cornerZ = cellCz + cnz * CELL_HALF
      const distSteps = isOverturned
        ? [0.96, 1.08, 1.2, 1.32, 1.44]
        : [0.56, 0.64, 0.74, 0.84]

      for (let dIdx = 0; dIdx < drawerAttemptPairs.length; dIdx += 1) {
        const { drawerState: activeDrawerState, detachedPose } = drawerAttemptPairs[dIdx]
        const shapes = buildFilingCabinetColliderShapes(
          cabinetMeta,
          mode,
          activeDrawerState,
          'none',
          detachedPose
        )
        for (let sIdx = 0; sIdx < distSteps.length; sIdx += 1) {
          const dist = distSteps[sIdx] * scale
          const worldX = cornerX + inX * dist
          const worldZ = cornerZ + inZ * dist
          const worldShapes = getWorldTransformForDescriptorShapes(
            shapes,
            worldX,
            worldZ,
            worldYaw,
            scale
          )
          if (!checkChairCellWallAndPilasterClearance(grid, row, col, worldShapes, 0.014)) {
            continue
          }
          if (
            isOverturned &&
            !checkCellCorridorClearanceForWorldShapes(
              grid,
              row,
              col,
              worldShapes,
              MIN_CORRIDOR_PASSAGE_WIDTH
            )
          ) {
            continue
          }
          if (overlapsPlacedProps2D(worldShapes, row, col, placedProps, null, 0.035)) {
            continue
          }
          const primary = worldShapes[0]
          const descriptor = buildCabinetDescriptorObject({
            id,
            propType,
            row,
            col,
            wallSide: wallA.name,
            offsetX: worldX - cellCx,
            offsetZ: worldZ - cellCz,
            worldYaw,
            scale,
            cabinetMeta,
            activeMode: mode,
            activeDrawerState,
            activeDetachedDrawerPose: detachedPose,
            supportType: 'corner',
            leanSide: 'none',
            shapes,
          })
          return {
            descriptor,
            worldX,
            worldZ,
            boundHalfX: (primary.maxX - primary.minX) * 0.5 + 0.08,
            boundHalfZ: (primary.maxZ - primary.minZ) * 0.5 + 0.08,
            worldShapes,
          }
        }
      }
      continue
    }

    // Orientation 2: Back against wallA, side/upper corner leaning directly against perpendicular wallB
    // (`corner_supported_lean` upright, `leaning_left`/`leaning_right` corner-braced, `partially_overturned_wall`, or `upper_corner_tilted`)
    const wallOrders = [
      [wallA, wallB],
      [wallB, wallA],
    ]
    for (let o = 0; o < wallOrders.length; o += 1) {
      const [backWall, sideWall] = wallOrders[o]
      const leanSide = getPerpendicularWallLeanSide(backWall, sideWall)
      if (mode === 'leaning_left' && leanSide !== 'left') continue
      if (mode === 'leaning_right' && leanSide !== 'right') continue

      const yawJitter = cabinetMeta.jitterNorm * 0.025
      const worldYaw = backWall.yaw + yawJitter
      const absSinJ = Math.abs(Math.sin(yawJitter))
      for (let dIdx = 0; dIdx < drawerAttemptPairs.length; dIdx += 1) {
        const { drawerState: activeDrawerState, detachedPose } = drawerAttemptPairs[dIdx]
        const shapes = buildFilingCabinetColliderShapes(
          cabinetMeta,
          mode,
          activeDrawerState,
          leanSide,
          detachedPose
        )
        const mainShape = shapes[0]
        const backExtent = mainShape.halfD - mainShape.z + mainShape.halfW * absSinJ
        const sideExtent = mainShape.halfW + mainShape.halfD * absSinJ
        // Account for 0.08m corner pilaster plinths on even-even wall nodes while keeping wall/corner contact tight
        const clearancePairs =
          mode === 'partially_overturned_wall'
            ? [
                [0.125, 0.032],
                [0.032, 0.125],
                [0.125, 0.125],
                [0.18, 0.04],
                [0.04, 0.18],
              ]
            : [
                [0.032, 0.125],
                [0.125, 0.032],
                [0.125, 0.125],
                [0.04, 0.18],
                [0.18, 0.04],
              ]

        for (let sIdx = 0; sIdx < clearancePairs.length; sIdx += 1) {
          const [backPad, sidePad] = clearancePairs[sIdx]
          const backDist = backExtent * scale + backPad
          const sideDist = sideExtent * scale + sidePad
          const worldX =
            cellCx +
            backWall.nx * (CELL_HALF - backDist) +
            sideWall.nx * (CELL_HALF - sideDist)
          const worldZ =
            cellCz +
            backWall.nz * (CELL_HALF - backDist) +
            sideWall.nz * (CELL_HALF - sideDist)

          const worldShapes = getWorldTransformForDescriptorShapes(
            shapes,
            worldX,
            worldZ,
            worldYaw,
            scale
          )
          if (!checkChairCellWallAndPilasterClearance(grid, row, col, worldShapes, 0.012)) {
            continue
          }
          if (overlapsPlacedProps2D(worldShapes, row, col, placedProps, null, 0.035)) {
            continue
          }
          const primary = worldShapes[0]
          const descriptor = buildCabinetDescriptorObject({
            id,
            propType,
            row,
            col,
            wallSide: backWall.name,
            offsetX: worldX - cellCx,
            offsetZ: worldZ - cellCz,
            worldYaw,
            scale,
            cabinetMeta,
            activeMode: mode,
            activeDrawerState,
            activeDetachedDrawerPose: detachedPose,
            supportType: 'wall_corner',
            leanSide,
            shapes,
          })
          return {
            descriptor,
            worldX,
            worldZ,
            boundHalfX: (primary.maxX - primary.minX) * 0.5 + 0.08,
            boundHalfZ: (primary.maxZ - primary.minZ) * 0.5 + 0.08,
            worldShapes,
          }
        }
      }
    }
  }

  return null
}

// ---------------------------------------------------------------------------
// Storage Locker Procedural Placement, Poses, Doors, Contents & Collision
// ---------------------------------------------------------------------------

const LOCKER_UPRIGHT_LAYOUTS = [
  { id: 'wall_backed', weight: 32 },
  { id: 'angled_wall', weight: 16 },
  { id: 'corner_angled', weight: 14 },
  { id: 'corner_supported_lean', weight: 12 },
  { id: 'corridor_parallel', weight: 14 },
  { id: 'leaning_left', weight: 6 },
  { id: 'leaning_right', weight: 6 },
]

const LOCKER_OVERTURNED_POSES = [
  { id: 'back_fall', weight: 14 },
  { id: 'front_fall', weight: 11 },
  { id: 'left_side_fall', weight: 15 },
  { id: 'right_side_fall', weight: 15 },
  { id: 'diagonal_fall', weight: 10 },
  { id: 'wall_supported_fall', weight: 10 },
  { id: 'corner_supported_fall', weight: 8 },
  { id: 'partially_overturned_wall', weight: 8 },
  { id: 'corridor_parallel_fallen', weight: 9 },
]

const LOCKER_OVERTURNED_FALLBACKS = [
  'corridor_parallel_fallen',
  'left_side_fall',
  'right_side_fall',
  'back_fall',
  'front_fall',
]

const LOCKER_DOOR_STATES = [
  { id: 'both_closed', weight: 12 },
  { id: 'left_open_right_closed', weight: 13 },
  { id: 'right_open_left_closed', weight: 13 },
  { id: 'both_partially_open', weight: 11 },
  { id: 'both_wide_open', weight: 9 },
  { id: 'one_hanging_crooked', weight: 10 },
  { id: 'one_detached', weight: 10 },
  { id: 'both_detached_missing', weight: 7 },
  { id: 'bent_twisted_doors', weight: 8 },
  { id: 'damaged_hardware', weight: 7 },
]

const LOCKER_DAMAGE_PRESETS = [
  { id: 'aged_scratched', weight: 18 },
  { id: 'dented_panels', weight: 17 },
  { id: 'bent_warped_frame', weight: 13 },
  { id: 'rusted_bottom_corroded', weight: 15 },
  { id: 'crushed_corner_impact', weight: 12 },
  { id: 'sprung_doors_broken_hinge', weight: 13 },
  { id: 'heavily_battered_open', weight: 12 },
]

const LOCKER_SHELF_LAYOUTS = [
  { id: 'intact_dual_bay', weight: 22 },
  { id: 'left_bay_only', weight: 14 },
  { id: 'right_bay_only', weight: 14 },
  { id: 'uneven_warped', weight: 14 },
  { id: 'collapsed_angled', weight: 12 },
  { id: 'partially_missing', weight: 12 },
  { id: 'damaged_brackets', weight: 12 },
]

const LOCKER_CONTENT_PRESETS = [
  { id: 'storage_boxes', weight: 22 },
  { id: 'maintenance_tools', weight: 20 },
  { id: 'spare_parts', weight: 19 },
  { id: 'work_gear_fabric', weight: 19 },
  { id: 'archive_records', weight: 20 },
]

const LOCKER_CONTENT_DENSITIES = [
  { id: 'empty', weight: 12 },
  { id: 'sparse', weight: 24 },
  { id: 'moderate', weight: 28 },
  { id: 'cluttered', weight: 20 },
  { id: 'spilled', weight: 16 },
]

const LOCKER_SPILL_ARRANGEMENTS = [
  { id: 'fallen_boxes_containers', weight: 18 },
  { id: 'tools_parts_spill', weight: 17 },
  { id: 'papers_folders_scatter', weight: 17 },
  { id: 'overturned_side_cluster', weight: 16 },
  { id: 'hardware_shelf_debris', weight: 16 },
  { id: 'mixed_abandoned_spill', weight: 16 },
]

function quantizeAngleRad(rad, step = 0.05) {
  return Math.round(rad / step) * step
}

function resolveStorageLockerMetadata(rng) {
  const isOverturned = rng() < 0.28
  const poseFamily = isOverturned ? 'overturned' : 'upright'
  const preferredLayout = isOverturned
    ? 'fallen'
    : pickWeightedEntry(rng, LOCKER_UPRIGHT_LAYOUTS).id
  const fallenPose = isOverturned
    ? pickWeightedEntry(rng, LOCKER_OVERTURNED_POSES).id
    : null

  let doorState = pickWeightedEntry(rng, LOCKER_DOOR_STATES).id
  const damagePreset = pickWeightedEntry(rng, LOCKER_DAMAGE_PRESETS).id
  let shelfLayout = pickWeightedEntry(rng, LOCKER_SHELF_LAYOUTS).id
  const contentPreset = pickWeightedEntry(rng, LOCKER_CONTENT_PRESETS).id
  let contentDensity = pickWeightedEntry(rng, LOCKER_CONTENT_DENSITIES).id

  // Coherent storytelling nudges without eliminating variation
  if (damagePreset === 'sprung_doors_broken_hinge' && doorState === 'both_closed' && rng() < 0.65) {
    doorState = rng() < 0.55 ? 'one_hanging_crooked' : 'bent_twisted_doors'
  }
  if (damagePreset === 'heavily_battered_open' && doorState === 'both_closed' && rng() < 0.7) {
    doorState = rng() < 0.5 ? 'one_detached' : 'both_wide_open'
  }
  if (
    (damagePreset === 'crushed_corner_impact' || damagePreset === 'bent_warped_frame') &&
    shelfLayout === 'intact_dual_bay' &&
    rng() < 0.4
  ) {
    shelfLayout = rng() < 0.5 ? 'uneven_warped' : 'collapsed_angled'
  }
  if (isOverturned && contentDensity === 'moderate' && rng() < 0.35) {
    contentDensity = 'spilled'
  }

  let spillArrangement = pickWeightedEntry(rng, LOCKER_SPILL_ARRANGEMENTS).id
  if (isOverturned && rng() < 0.32) {
    spillArrangement = 'overturned_side_cluster'
  } else if (contentPreset === 'archive_records' && rng() < 0.42) {
    spillArrangement = 'papers_folders_scatter'
  } else if (
    (contentPreset === 'maintenance_tools' || contentPreset === 'spare_parts') &&
    rng() < 0.42
  ) {
    spillArrangement = 'tools_parts_spill'
  } else if (contentPreset === 'storage_boxes' && rng() < 0.42) {
    spillArrangement = 'fallen_boxes_containers'
  } else if (
    (shelfLayout === 'collapsed_angled' || shelfLayout === 'damaged_brackets') &&
    rng() < 0.38
  ) {
    spillArrangement = 'hardware_shelf_debris'
  }

  const spillRoll = rng()
  let spillDensity = 'none'
  if (isOverturned) {
    spillDensity =
      spillRoll < 0.16 ? 'none' : spillRoll < 0.48 ? 'light' : spillRoll < 0.8 ? 'moderate' : 'heavy'
  } else if (contentDensity === 'spilled' || doorState === 'one_detached' || doorState === 'both_detached_missing') {
    spillDensity =
      spillRoll < 0.22 ? 'none' : spillRoll < 0.56 ? 'light' : spillRoll < 0.84 ? 'moderate' : 'heavy'
  } else if (doorState !== 'both_closed') {
    spillDensity = spillRoll < 0.5 ? 'none' : spillRoll < 0.82 ? 'light' : 'moderate'
  }

  const leftOpenBase = quantizeAngleRad(0.72 + rng() * 0.58)
  const rightOpenBase = quantizeAngleRad(0.72 + rng() * 0.58)
  const partialLeft = quantizeAngleRad(0.32 + rng() * 0.28)
  const partialRight = quantizeAngleRad(0.32 + rng() * 0.28)
  const wideLeft = quantizeAngleRad(1.22 + rng() * 0.36)
  const wideRight = quantizeAngleRad(1.22 + rng() * 0.36)
  const activeSide = rng() < 0.5 ? 'left' : 'right'
  const collapsedBay = rng() < 0.5 ? 'left' : 'right'
  const detachedDoorModeRoll = rng()
  const detachedDoorMode =
    detachedDoorModeRoll < 0.46
      ? 'floor_flat'
      : detachedDoorModeRoll < 0.78
        ? 'floor_angled'
        : 'leaning_carcass'
  const hwRoll = rng()
  const damagedHardwareType =
    hwRoll < 0.36 ? 'missing_handle' : hwRoll < 0.7 ? 'broken_hinge' : 'bent_latch'

  const turnSign = rng() < 0.5 ? -1 : 1
  const jitterNorm = rng() * 2 - 1
  const skewYaw = quantizeAngleRad(turnSign * (0.4 + rng() * 0.24), 0.04)
  const diagonalBasePose = rng() < 0.55 ? 'back_fall' : turnSign < 0 ? 'left_side_fall' : 'right_side_fall'

  return {
    poseFamily,
    isOverturned,
    preferredLayout,
    fallenPose,
    doorState,
    damagePreset,
    shelfLayout,
    collapsedBay,
    contentPreset,
    contentDensity,
    leftBayFill: Math.floor(rng() * 4),
    rightBayFill: Math.floor(rng() * 4),
    contentSeedVariant: Math.floor(rng() * 4),
    spillArrangement,
    spillDensity,
    leftOpenBase,
    rightOpenBase,
    partialLeft,
    partialRight,
    wideLeft,
    wideRight,
    activeSide,
    detachedDoorMode,
    damagedHardwareType,
    turnSign,
    jitterNorm,
    skewYaw,
    diagonalBasePose,
    paintTint: Math.round((0.86 + rng() * 0.26) * 1000) / 1000,
    storyRoll: rng(),
  }
}

function resolveLockerDoorConfigForPose(
  lockerMeta,
  poseFamily,
  activePose,
  doorStateOverride = null,
  detachedModeOverride = null
) {
  let doorState = doorStateOverride || lockerMeta.doorState
  const isOverturned = poseFamily === 'overturned'
  const activeSide = lockerMeta.activeSide

  // Sanitize overturned door configurations so doors never penetrate the floor or float
  if (isOverturned) {
    if (activePose === 'front_fall') {
      // Doors face the floor: only closed, detached nearby, missing, or flat damaged hardware are physically coherent
      if (
        doorState !== 'both_closed' &&
        doorState !== 'one_detached' &&
        doorState !== 'both_detached_missing' &&
        doorState !== 'damaged_hardware'
      ) {
        doorState =
          lockerMeta.storyRoll < 0.34
            ? 'both_closed'
            : lockerMeta.storyRoll < 0.64
              ? 'one_detached'
              : lockerMeta.storyRoll < 0.84
                ? 'both_detached_missing'
                : 'damaged_hardware'
      }
    } else if (activePose === 'left_side_fall') {
      // Left door rests on floor; keep left door closed/detached while right (upper) door can swing/sag open
      if (doorState === 'left_open_right_closed') {
        doorState = 'right_open_left_closed'
      }
    } else if (activePose === 'right_side_fall') {
      // Right door rests on floor; keep right door closed/detached while left (upper) door can swing/sag open
      if (doorState === 'right_open_left_closed') {
        doorState = 'left_open_right_closed'
      }
    }
  }

  let leftPresent = true
  let rightPresent = true
  let leftAngle = 0 // >= 0 open outward (applied as -leftAngle around Y in Three.js)
  let rightAngle = 0 // >= 0 open outward (applied as +rightAngle around Y in Three.js)
  let leftCrooked = false
  let rightCrooked = false
  let leftBent = false
  let rightBent = false
  let hasDetachedDoor = false
  let detachedSide = activeSide
  let detachedMode = detachedModeOverride || lockerMeta.detachedDoorMode

  if (isOverturned && detachedMode === 'leaning_carcass') {
    detachedMode = lockerMeta.storyRoll < 0.55 ? 'floor_flat' : 'floor_angled'
  }

  switch (doorState) {
    case 'both_closed':
      leftAngle = 0
      rightAngle = 0
      break
    case 'left_open_right_closed':
      leftAngle = lockerMeta.leftOpenBase
      rightAngle = 0
      break
    case 'right_open_left_closed':
      leftAngle = 0
      rightAngle = lockerMeta.rightOpenBase
      break
    case 'both_partially_open':
      leftAngle = lockerMeta.partialLeft
      rightAngle = lockerMeta.partialRight
      break
    case 'both_wide_open':
      leftAngle = lockerMeta.wideLeft
      rightAngle = lockerMeta.wideRight
      break
    case 'one_hanging_crooked':
      if (activeSide === 'left') {
        leftCrooked = true
        leftAngle = quantizeAngleRad(0.3 + lockerMeta.storyRoll * 0.42)
        rightAngle = lockerMeta.storyRoll < 0.45 ? 0 : 0.12
      } else {
        rightCrooked = true
        rightAngle = quantizeAngleRad(0.3 + lockerMeta.storyRoll * 0.42)
        leftAngle = lockerMeta.storyRoll < 0.45 ? 0 : 0.12
      }
      break
    case 'one_detached':
      hasDetachedDoor = true
      if (activeSide === 'left') {
        leftPresent = false
        rightAngle = lockerMeta.storyRoll < 0.5 ? 0.04 : quantizeAngleRad(0.28 + lockerMeta.storyRoll * 0.35)
      } else {
        rightPresent = false
        leftAngle = lockerMeta.storyRoll < 0.5 ? 0.04 : quantizeAngleRad(0.28 + lockerMeta.storyRoll * 0.35)
      }
      break
    case 'both_detached_missing':
      leftPresent = false
      rightPresent = false
      hasDetachedDoor = detachedModeOverride !== 'none' && lockerMeta.storyRoll < 0.48
      break
    case 'bent_twisted_doors':
      leftBent = true
      rightBent = lockerMeta.storyRoll > 0.35
      leftAngle = quantizeAngleRad(0.22 + lockerMeta.storyRoll * 0.4)
      rightAngle = rightBent ? quantizeAngleRad(0.18 + (1 - lockerMeta.storyRoll) * 0.36) : 0.04
      break
    case 'damaged_hardware':
      leftAngle = activeSide === 'left' ? 0.16 : 0.03
      rightAngle = activeSide === 'right' ? 0.16 : 0.03
      break
    default:
      break
  }

  // Clamp door angles cleanly for overturned poses so doors remain physically supported and above y = 0
  if (isOverturned) {
    if (activePose === 'front_fall') {
      leftAngle = 0
      rightAngle = 0
      leftCrooked = false
      rightCrooked = false
    } else if (activePose === 'left_side_fall') {
      if (leftPresent) {
        leftAngle = Math.min(leftAngle, 0.08)
        leftCrooked = false
      }
      if (rightPresent) {
        rightAngle = Math.min(rightAngle, 0.68)
      }
    } else if (activePose === 'right_side_fall') {
      if (rightPresent) {
        rightAngle = Math.min(rightAngle, 0.08)
        rightCrooked = false
      }
      if (leftPresent) {
        leftAngle = Math.min(leftAngle, 0.68)
      }
    } else if (activePose === 'back_fall' || activePose === 'corridor_parallel_fallen') {
      // Doors open upward into +Y air without penetrating floor; cap <= 1.15 rad so tips stay inside footprint
      leftAngle = Math.min(leftAngle, 1.1)
      rightAngle = Math.min(rightAngle, 1.1)
    } else if (activePose === 'diagonal_fall') {
      if (lockerMeta.diagonalBasePose === 'left_side_fall') {
        leftAngle = Math.min(leftAngle, 0.08)
        rightAngle = Math.min(rightAngle, 0.62)
      } else if (lockerMeta.diagonalBasePose === 'right_side_fall') {
        rightAngle = Math.min(rightAngle, 0.08)
        leftAngle = Math.min(leftAngle, 0.62)
      } else {
        leftAngle = Math.min(leftAngle, 0.95)
        rightAngle = Math.min(rightAngle, 0.95)
      }
    } else {
      // wall_supported_fall, corner_supported_fall, partially_overturned_wall
      leftAngle = Math.min(leftAngle, 0.56)
      rightAngle = Math.min(rightAngle, 0.56)
    }
  } else if (
    activePose === 'leaning_left' ||
    activePose === 'leaning_right' ||
    activePose === 'corner_supported_lean'
  ) {
    leftAngle = Math.min(leftAngle, 0.92)
    rightAngle = Math.min(rightAngle, 0.92)
  }

  return {
    doorState,
    leftPresent,
    rightPresent,
    leftAngle: quantizeAngleRad(leftAngle, 0.04),
    rightAngle: quantizeAngleRad(rightAngle, 0.04),
    leftCrooked,
    rightCrooked,
    leftBent,
    rightBent,
    hasDetachedDoor: hasDetachedDoor && detachedMode !== 'none',
    detachedSide,
    detachedMode: hasDetachedDoor && detachedMode !== 'none' ? detachedMode : null,
  }
}

function getOverturnedLockerCarcassSpec(lockerMeta, pose, doorCfg) {
  const sideDoorExtra =
    pose === 'left_side_fall'
      ? doorCfg.rightPresent
        ? Math.sin(doorCfg.rightAngle) * 0.39 +
          (doorCfg.rightCrooked ? 0.055 : doorCfg.rightBent ? 0.025 : 0.015)
        : 0
      : pose === 'right_side_fall'
        ? doorCfg.leftPresent
          ? Math.sin(doorCfg.leftAngle) * 0.39 +
            (doorCfg.leftCrooked ? 0.055 : doorCfg.leftBent ? 0.025 : 0.015)
          : 0
        : 0

  switch (pose) {
    case 'back_fall':
      return {
        centerX: 0,
        centerZ: 0,
        halfW: 0.41,
        halfD: 0.905,
        shapeYaw: 0,
        height: 0.46 + Math.max(Math.sin(doorCfg.leftAngle), Math.sin(doorCfg.rightAngle)) * 0.35,
      }
    case 'front_fall':
      return {
        centerX: 0,
        centerZ: 0,
        halfW: 0.41,
        halfD: 0.905,
        shapeYaw: 0,
        height: 0.46,
      }
    case 'left_side_fall':
    case 'right_side_fall': {
      const backEdge = -0.23
      const frontEdge = 0.23 + sideDoorExtra
      return {
        centerX: 0,
        centerZ: Math.round(((backEdge + frontEdge) * 0.5) * 1000) / 1000,
        halfW: 0.905,
        halfD: Math.round(((frontEdge - backEdge) * 0.5) * 1000) / 1000,
        shapeYaw: 0,
        height: 0.81,
      }
    }
    case 'corridor_parallel_fallen':
      return {
        centerX: 0,
        centerZ: 0,
        halfW: 0.905,
        halfD: 0.41,
        shapeYaw: 0,
        height: 0.46 + Math.max(Math.sin(doorCfg.leftAngle), Math.sin(doorCfg.rightAngle)) * 0.34,
      }
    case 'diagonal_fall': {
      const isSide =
        lockerMeta.diagonalBasePose === 'left_side_fall' ||
        lockerMeta.diagonalBasePose === 'right_side_fall'
      return {
        centerX: 0,
        centerZ: 0,
        halfW: isSide ? 0.905 : 0.41,
        halfD: isSide ? 0.25 : 0.905,
        shapeYaw: lockerMeta.skewYaw,
        height: isSide ? 0.81 : 0.48,
      }
    }
    case 'wall_supported_fall':
      return {
        centerX: 0,
        centerZ: 0,
        halfW: 0.41,
        halfD: 0.93,
        shapeYaw: 0,
        height: 0.96,
      }
    case 'corner_supported_fall':
      return {
        centerX: 0,
        centerZ: 0,
        halfW: 0.41,
        halfD: 0.93,
        shapeYaw: 0,
        height: 0.94,
      }
    case 'partially_overturned_wall':
      return {
        centerX: 0,
        centerZ: 0,
        halfW: 0.568,
        halfD: 0.93,
        shapeYaw: 0,
        height: 1.06,
      }
    default:
      return {
        centerX: 0,
        centerZ: 0,
        halfW: 0.905,
        halfD: 0.41,
        shapeYaw: 0,
        height: 0.46,
      }
  }
}

function resolveLockerDetachedDoorPlacement(lockerMeta, poseFamily, activePose, carcassSpec, doorCfg) {
  if (!doorCfg.hasDetachedDoor || !doorCfg.detachedMode) return null
  const sideSign = doorCfg.detachedSide === 'left' ? -1 : 1
  const mode = doorCfg.detachedMode

  if (poseFamily === 'upright' && mode === 'leaning_carcass') {
    // Leaning neatly against locker side wall at x = sideSign * (0.405 + 0.098)
    return {
      mode: 'leaning_carcass',
      side: doorCfg.detachedSide,
      x: Math.round(sideSign * 0.505 * 1000) / 1000,
      z: -0.04,
      halfW: 0.098,
      halfD: 0.195,
      yaw: 0,
      height: 1.65,
    }
  }

  // Floor flat or slightly angled detached door resting at y = 0, oriented parallel to carcass edge
  // Door panel dimensions on floor: length 1.66m (halfW = 0.835), width 0.372m (halfD = 0.192)
  const isAngled = mode === 'floor_angled'
  const height = isAngled ? 0.13 : 0.04
  if (poseFamily === 'upright') {
    // Place flat/angled in front of the open locker face parallel to locker X axis
    const yaw = isAngled ? sideSign * 0.16 : sideSign * 0.06
    return {
      mode,
      side: doorCfg.detachedSide,
      x: Math.round(sideSign * 0.14 * 1000) / 1000,
      z: 0.44,
      halfW: 0.835,
      halfD: 0.192,
      yaw: Math.round(yaw * 1000) / 1000,
      height,
    }
  }

  // Overturned carcass: place parallel to long side or front edge without overlapping carcass
  const yawBias = isAngled ? sideSign * 0.14 : sideSign * 0.05
  if (
    activePose === 'left_side_fall' ||
    activePose === 'right_side_fall' ||
    activePose === 'corridor_parallel_fallen'
  ) {
    // Carcass length is along X (halfW ~ 0.905), depth along Z (halfD ~ 0.23..0.41)
    const zOffset = carcassSpec.centerZ + carcassSpec.halfD + 0.26
    return {
      mode,
      side: doorCfg.detachedSide,
      x: Math.round(sideSign * 0.08 * 1000) / 1000,
      z: Math.round(zOffset * 1000) / 1000,
      halfW: 0.835,
      halfD: 0.192,
      yaw: Math.round(yawBias * 1000) / 1000,
      height,
    }
  }

  // back_fall, front_fall, wall_supported_fall, corner_supported_fall, diagonal_fall, partially_overturned_wall
  const xOffset = sideSign * (carcassSpec.halfW + 0.26)
  return {
    mode,
    side: doorCfg.detachedSide,
    x: Math.round(xOffset * 1000) / 1000,
    z: 0.04,
    halfW: 0.835,
    halfD: 0.192,
    yaw: Math.round(((carcassSpec.shapeYaw || 0) + Math.PI * 0.5 + yawBias) * 1000) / 1000,
    height,
  }
}

function buildStorageLockerColliderShapes(
  lockerMeta,
  poseFamily,
  activePose,
  doorCfg,
  leanSide = 'none'
) {
  const isOverturned = poseFamily === 'overturned'
  const shapes = []
  let detachedDoorPlacement = null

  if (!isOverturned) {
    const isLeaning =
      leanSide === 'left' ||
      leanSide === 'right' ||
      activePose === 'leaning_left' ||
      activePose === 'leaning_right' ||
      activePose === 'corner_supported_lean'
    const carcassSpec = {
      centerX: 0,
      centerZ: -0.05,
      halfW: isLeaning ? 0.475 : 0.405,
      halfD: isLeaning ? 0.235 : 0.225,
      shapeYaw: 0,
      height: isLeaning ? 1.78 : 1.8,
    }
    shapes.push({
      kind: 'obb',
      x: carcassSpec.centerX,
      z: carcassSpec.centerZ,
      halfW: carcassSpec.halfW,
      halfD: carcassSpec.halfD,
      yaw: 0,
      height: carcassSpec.height,
      blocksVision: true,
      partRole: 'carcass',
    })

    // Include exact open-door swing footprints as thin non-vision-blocking OBBs
    if (doorCfg.leftPresent && doorCfg.leftAngle > 0.15) {
      const ry = -doorCfg.leftAngle
      const extraFwd = (doorCfg.leftCrooked ? 0.022 : 0) + (doorCfg.leftBent ? 0.008 : 0)
      const cx = -0.386 + Math.cos(ry) * 0.188 + Math.sin(ry) * extraFwd
      const cz = 0.172 - Math.sin(ry) * 0.188 + Math.cos(ry) * extraFwd
      shapes.push({
        kind: 'obb',
        x: Math.round(cx * 1000) / 1000,
        z: Math.round(cz * 1000) / 1000,
        halfW: 0.194 + (doorCfg.leftCrooked ? 0.032 : 0) + (isLeaning ? 0.035 : 0),
        halfD: 0.03 + (doorCfg.leftCrooked ? 0.026 : 0) + (doorCfg.leftBent ? 0.012 : 0),
        yaw: Math.round(ry * 1000) / 1000,
        height: 1.66,
        blocksVision: false,
        partRole: 'open_door',
      })
    }
    if (doorCfg.rightPresent && doorCfg.rightAngle > 0.15) {
      const ry = doorCfg.rightAngle
      const extraFwd = (doorCfg.rightCrooked ? 0.022 : 0) + (doorCfg.rightBent ? 0.008 : 0)
      const cx = 0.386 - Math.cos(ry) * 0.188 + Math.sin(ry) * extraFwd
      const cz = 0.172 + Math.sin(ry) * 0.188 + Math.cos(ry) * extraFwd
      shapes.push({
        kind: 'obb',
        x: Math.round(cx * 1000) / 1000,
        z: Math.round(cz * 1000) / 1000,
        halfW: 0.194 + (doorCfg.rightCrooked ? 0.032 : 0) + (isLeaning ? 0.035 : 0),
        halfD: 0.03 + (doorCfg.rightCrooked ? 0.026 : 0) + (doorCfg.rightBent ? 0.012 : 0),
        yaw: Math.round(ry * 1000) / 1000,
        height: 1.66,
        blocksVision: false,
        partRole: 'open_door',
      })
    }

    if (doorCfg.hasDetachedDoor) {
      detachedDoorPlacement = resolveLockerDetachedDoorPlacement(
        lockerMeta,
        poseFamily,
        activePose,
        carcassSpec,
        doorCfg
      )
      if (detachedDoorPlacement) {
        shapes.push({
          kind: 'obb',
          x: detachedDoorPlacement.x,
          z: detachedDoorPlacement.z,
          halfW: detachedDoorPlacement.halfW,
          halfD: detachedDoorPlacement.halfD,
          yaw: detachedDoorPlacement.yaw,
          height: detachedDoorPlacement.height,
          blocksVision: false,
          partRole: 'detached_door',
        })
      }
    }

    return { shapes, detachedDoorPlacement, carcassSpec }
  }

  const carcassSpec = getOverturnedLockerCarcassSpec(lockerMeta, activePose, doorCfg)
  shapes.push({
    kind: 'obb',
    x: carcassSpec.centerX,
    z: carcassSpec.centerZ,
    halfW: carcassSpec.halfW,
    halfD: carcassSpec.halfD,
    yaw: carcassSpec.shapeYaw,
    height: Math.min(1.22, Math.round(carcassSpec.height * 1000) / 1000),
    blocksVision: false,
    partRole: 'carcass',
  })

  if (doorCfg.hasDetachedDoor) {
    detachedDoorPlacement = resolveLockerDetachedDoorPlacement(
      lockerMeta,
      poseFamily,
      activePose,
      carcassSpec,
      doorCfg
    )
    if (detachedDoorPlacement) {
      shapes.push({
        kind: 'obb',
        x: detachedDoorPlacement.x,
        z: detachedDoorPlacement.z,
        halfW: detachedDoorPlacement.halfW,
        halfD: detachedDoorPlacement.halfD,
        yaw: detachedDoorPlacement.yaw,
        height: detachedDoorPlacement.height,
        blocksVision: false,
        partRole: 'detached_door',
      })
    }
  }

  return { shapes, detachedDoorPlacement, carcassSpec }
}

function buildLockerDoorAttemptList(lockerMeta, poseFamily, activePose) {
  const base = resolveLockerDoorConfigForPose(lockerMeta, poseFamily, activePose)
  const list = [base]

  if (base.hasDetachedDoor) {
    if (poseFamily === 'upright' && base.detachedMode !== 'leaning_carcass') {
      list.push(
        resolveLockerDoorConfigForPose(lockerMeta, poseFamily, activePose, base.doorState, 'leaning_carcass')
      )
    }
    if (base.doorState === 'one_detached') {
      list.push(
        resolveLockerDoorConfigForPose(lockerMeta, poseFamily, activePose, 'both_detached_missing', 'none')
      )
    } else {
      list.push(
        resolveLockerDoorConfigForPose(lockerMeta, poseFamily, activePose, base.doorState, 'none')
      )
    }
  } else if (base.doorState === 'both_wide_open') {
    list.push(
      resolveLockerDoorConfigForPose(lockerMeta, poseFamily, activePose, 'both_partially_open')
    )
  }

  if (base.doorState !== 'both_closed') {
    list.push(
      resolveLockerDoorConfigForPose(lockerMeta, poseFamily, activePose, 'both_closed')
    )
  }
  return list
}

function resolveLockerSpillPlacement(
  grid,
  row,
  col,
  worldX,
  worldZ,
  worldYaw,
  scale,
  lockerMeta,
  poseFamily,
  activePose,
  carcassSpec,
  ownShapes,
  placedProps,
  doorCfg
) {
  if (lockerMeta.spillDensity === 'none') return null
  if (poseFamily === 'upright' && doorCfg.doorState === 'both_closed') return null

  const spillHalf =
    lockerMeta.spillDensity === 'heavy'
      ? 0.24
      : lockerMeta.spillDensity === 'moderate'
        ? 0.2
        : 0.16

  const sideSign = lockerMeta.turnSign
  const candidates = []
  if (poseFamily === 'upright') {
    const frontBaseZ = carcassSpec.centerZ + carcassSpec.halfD + spillHalf + 0.12
    candidates.push(
      { x: sideSign * 0.18, z: frontBaseZ, yaw: sideSign * 0.24 },
      { x: -sideSign * 0.18, z: frontBaseZ, yaw: -sideSign * 0.2 },
      { x: sideSign * (carcassSpec.halfW + spillHalf + 0.08), z: 0.12, yaw: sideSign * 0.45 },
      { x: -sideSign * (carcassSpec.halfW + spillHalf + 0.08), z: 0.12, yaw: -sideSign * 0.45 }
    )
  } else {
    const zFront = carcassSpec.centerZ + carcassSpec.halfD + spillHalf + 0.09
    const xSide = carcassSpec.halfW + spillHalf + 0.09
    candidates.push(
      { x: sideSign * 0.22, z: zFront, yaw: sideSign * 0.28 },
      { x: -sideSign * 0.22, z: zFront, yaw: -sideSign * 0.24 },
      { x: sideSign * xSide, z: 0.12, yaw: sideSign * 0.35 },
      { x: -sideSign * xSide, z: 0.12, yaw: -sideSign * 0.35 }
    )
  }

  const ownWorldShapes = getWorldTransformForDescriptorShapes(
    ownShapes,
    worldX,
    worldZ,
    worldYaw,
    scale
  )

  for (let i = 0; i < candidates.length; i += 1) {
    const cand = candidates[i]
    const spillLocalShape = [
      {
        kind: 'obb',
        x: cand.x,
        z: cand.z,
        halfW: spillHalf,
        halfD: spillHalf,
        yaw: cand.yaw,
      },
    ]
    const spillWorld = getWorldTransformForDescriptorShapes(
      spillLocalShape,
      worldX,
      worldZ,
      worldYaw,
      scale
    )
    // Must not overlap walls or pilasters
    if (!checkChairCellWallAndPilasterClearance(grid, row, col, spillWorld, 0.04)) {
      continue
    }
    // Must not overlap own carcass, open doors, or detached door
    let overlapsSelf = false
    for (let s = 0; s < ownWorldShapes.length; s += 1) {
      if (shapeOverlapsShape2D(spillWorld[0], ownWorldShapes[s], 0.03)) {
        overlapsSelf = true
        break
      }
    }
    if (overlapsSelf) continue
    // Must not overlap neighboring props
    if (overlapsPlacedProps2D(spillWorld, row, col, placedProps, null, 0.04)) {
      continue
    }
    return {
      x: Math.round(cand.x * 1000) / 1000,
      z: Math.round(cand.z * 1000) / 1000,
      yaw: Math.round(cand.yaw * 1000) / 1000,
      radius: spillHalf,
    }
  }
  return null
}

function buildStorageLockerDescriptorObject({
  id,
  row,
  col,
  wallSide,
  offsetX,
  offsetZ,
  worldYaw,
  scale,
  lockerMeta,
  poseFamily,
  activePose,
  doorCfg,
  detachedDoorPlacement,
  spillPlacement,
  supportType,
  leanSide,
  shapes,
}) {
  const isOverturned = poseFamily === 'overturned'
  const carcassShape = shapes[0]
  return {
    id,
    type: PROP_TYPES.STORAGE_LOCKER,
    row,
    col,
    wallSide,
    wallMounted: false,
    offsetX: Math.round(offsetX * 10000) / 10000,
    offsetZ: Math.round(offsetZ * 10000) / 10000,
    rotationYaw: Math.round(worldYaw * 10000) / 10000,
    scale: Math.round(scale * 10000) / 10000,
    poseFamily,
    isOverturned,
    layoutMode: isOverturned ? 'fallen' : activePose,
    fallenPose: isOverturned ? activePose : null,
    variant: activePose,
    doorState: doorCfg.doorState,
    leftDoorPresent: doorCfg.leftPresent,
    rightDoorPresent: doorCfg.rightPresent,
    leftDoorAngle: doorCfg.leftAngle,
    rightDoorAngle: doorCfg.rightAngle,
    leftDoorCrooked: doorCfg.leftCrooked,
    rightDoorCrooked: doorCfg.rightCrooked,
    leftDoorBent: doorCfg.leftBent,
    rightDoorBent: doorCfg.rightBent,
    damagedHardwareType: lockerMeta.damagedHardwareType,
    detachedDoorPlacement: detachedDoorPlacement || null,
    damagePreset: lockerMeta.damagePreset,
    shelfLayout: lockerMeta.shelfLayout,
    collapsedBay: lockerMeta.collapsedBay,
    contentPreset: lockerMeta.contentPreset,
    contentDensity: lockerMeta.contentDensity,
    leftBayFill: lockerMeta.leftBayFill,
    rightBayFill: lockerMeta.rightBayFill,
    contentSeedVariant: lockerMeta.contentSeedVariant,
    spillArrangement: spillPlacement ? lockerMeta.spillArrangement : null,
    spillDensity: spillPlacement ? lockerMeta.spillDensity : 'none',
    spillPlacement: spillPlacement || null,
    supportType,
    leanSide,
    turnSign: lockerMeta.turnSign,
    skewYaw: activePose === 'diagonal_fall' ? lockerMeta.skewYaw : 0,
    diagonalBasePose: activePose === 'diagonal_fall' ? lockerMeta.diagonalBasePose : null,
    paintTint: lockerMeta.paintTint,
    height: carcassShape ? carcassShape.height : isOverturned ? 0.8 : 1.8,
    blocksVision: carcassShape ? Boolean(carcassShape.blocksVision) : !isOverturned,
    shapes,
  }
}

function tryBuildCornerLockerPlacement(
  grid,
  row,
  col,
  wallNeighbors,
  lockerMeta,
  poseFamily,
  activePose,
  rng,
  placedProps,
  id
) {
  const pairs = findPerpendicularWallPairs(wallNeighbors)
  if (pairs.length === 0) return null

  const isOverturned = poseFamily === 'overturned'
  const spec = PROP_PLACEMENT_SPECS[PROP_TYPES.STORAGE_LOCKER]
  const scale = spec.scaleMin + rng() * (spec.scaleMax - spec.scaleMin)
  const shuffledPairs = shuffleWithRng(pairs, rng)
  const cellCx = col * CELL_SIZE
  const cellCz = row * CELL_SIZE
  const doorAttempts = buildLockerDoorAttemptList(lockerMeta, poseFamily, activePose)

  for (let p = 0; p < shuffledPairs.length; p += 1) {
    const [wallA, wallB] = shuffledPairs[p]

    // Orientation 1: 45-degree diagonal corner (`corner_angled` upright or `corner_supported_fall` overturned)
    if (activePose === 'corner_angled' || activePose === 'corner_supported_fall') {
      const cnx = wallA.nx + wallB.nx
      const cnz = wallA.nz + wallB.nz
      const invDiag = Math.SQRT1_2
      const inX = -cnx * invDiag
      const inZ = -cnz * invDiag
      const worldYaw = Math.atan2(-cnx, -cnz) + lockerMeta.jitterNorm * 0.06
      const cornerX = cellCx + cnx * CELL_HALF
      const cornerZ = cellCz + cnz * CELL_HALF
      const distSteps = isOverturned
        ? [1.12, 1.24, 1.36, 1.48]
        : [0.68, 0.78, 0.88, 0.98]

      for (let dIdx = 0; dIdx < doorAttempts.length; dIdx += 1) {
        const doorCfg = doorAttempts[dIdx]
        const { shapes, detachedDoorPlacement, carcassSpec } = buildStorageLockerColliderShapes(
          lockerMeta,
          poseFamily,
          activePose,
          doorCfg,
          'none'
        )
        for (let sIdx = 0; sIdx < distSteps.length; sIdx += 1) {
          const dist = distSteps[sIdx] * scale
          const worldX = cornerX + inX * dist
          const worldZ = cornerZ + inZ * dist
          const worldShapes = getWorldTransformForDescriptorShapes(
            shapes,
            worldX,
            worldZ,
            worldYaw,
            scale
          )
          if (!checkChairCellWallAndPilasterClearance(grid, row, col, worldShapes, 0.015)) {
            continue
          }
          if (
            !checkCellCorridorClearanceForWorldShapes(
              grid,
              row,
              col,
              worldShapes,
              MIN_CORRIDOR_PASSAGE_WIDTH
            )
          ) {
            continue
          }
          if (overlapsPlacedProps2D(worldShapes, row, col, placedProps, null, 0.035)) {
            continue
          }
          const spillPlacement = resolveLockerSpillPlacement(
            grid,
            row,
            col,
            worldX,
            worldZ,
            worldYaw,
            scale,
            lockerMeta,
            poseFamily,
            activePose,
            carcassSpec,
            shapes,
            placedProps,
            doorCfg
          )
          const primary = worldShapes[0]
          const descriptor = buildStorageLockerDescriptorObject({
            id,
            row,
            col,
            wallSide: wallA.name,
            offsetX: worldX - cellCx,
            offsetZ: worldZ - cellCz,
            worldYaw,
            scale,
            lockerMeta,
            poseFamily,
            activePose,
            doorCfg,
            detachedDoorPlacement,
            spillPlacement,
            supportType: 'corner',
            leanSide: 'none',
            shapes,
          })
          return {
            descriptor,
            worldX,
            worldZ,
            boundHalfX: (primary.maxX - primary.minX) * 0.5 + 0.08,
            boundHalfZ: (primary.maxZ - primary.minZ) * 0.5 + 0.08,
            worldShapes,
          }
        }
      }
      continue
    }

    // Orientation 2: Back against wallA, side leaning onto perpendicular wallB
    // (`corner_supported_lean`, `leaning_left`, `leaning_right`, `partially_overturned_wall`)
    const wallOrders = [
      [wallA, wallB],
      [wallB, wallA],
    ]
    for (let o = 0; o < wallOrders.length; o += 1) {
      const [backWall, sideWall] = wallOrders[o]
      const leanSide = getPerpendicularWallLeanSide(backWall, sideWall)
      if (activePose === 'leaning_left' && leanSide !== 'left') continue
      if (activePose === 'leaning_right' && leanSide !== 'right') continue

      const worldYaw = backWall.yaw + lockerMeta.jitterNorm * 0.035
      for (let dIdx = 0; dIdx < doorAttempts.length; dIdx += 1) {
        const doorCfg = doorAttempts[dIdx]
        const { shapes, detachedDoorPlacement, carcassSpec } = buildStorageLockerColliderShapes(
          lockerMeta,
          poseFamily,
          activePose,
          doorCfg,
          leanSide
        )
        const backInsetBase = isOverturned
          ? carcassSpec.halfD + 0.04
          : carcassSpec.halfD - carcassSpec.centerZ + 0.035
        const sideInsetBase = carcassSpec.halfW + 0.04
        const sideOffsets = [0, 0.09, 0.19, 0.3]

        for (let so = 0; so < sideOffsets.length; so += 1) {
          const backDist = (backInsetBase + (so > 1 ? 0.08 : 0)) * scale
          const sideDist = (sideInsetBase + sideOffsets[so]) * scale
          const worldX =
            cellCx +
            backWall.nx * (CELL_HALF - backDist) +
            sideWall.nx * (CELL_HALF - sideDist)
          const worldZ =
            cellCz +
            backWall.nz * (CELL_HALF - backDist) +
            sideWall.nz * (CELL_HALF - sideDist)
          const worldShapes = getWorldTransformForDescriptorShapes(
            shapes,
            worldX,
            worldZ,
            worldYaw,
            scale
          )
          if (!checkChairCellWallAndPilasterClearance(grid, row, col, worldShapes, 0.015)) {
            continue
          }
          if (
            !checkCellCorridorClearanceForWorldShapes(
              grid,
              row,
              col,
              worldShapes,
              MIN_CORRIDOR_PASSAGE_WIDTH
            )
          ) {
            continue
          }
          if (overlapsPlacedProps2D(worldShapes, row, col, placedProps, null, 0.035)) {
            continue
          }
          const spillPlacement = resolveLockerSpillPlacement(
            grid,
            row,
            col,
            worldX,
            worldZ,
            worldYaw,
            scale,
            lockerMeta,
            poseFamily,
            activePose,
            carcassSpec,
            shapes,
            placedProps,
            doorCfg
          )
          const primary = worldShapes[0]
          const descriptor = buildStorageLockerDescriptorObject({
            id,
            row,
            col,
            wallSide: backWall.name,
            offsetX: worldX - cellCx,
            offsetZ: worldZ - cellCz,
            worldYaw,
            scale,
            lockerMeta,
            poseFamily,
            activePose,
            doorCfg,
            detachedDoorPlacement,
            spillPlacement,
            supportType: 'wall_corner',
            leanSide,
            shapes,
          })
          return {
            descriptor,
            worldX,
            worldZ,
            boundHalfX: (primary.maxX - primary.minX) * 0.5 + 0.08,
            boundHalfZ: (primary.maxZ - primary.minZ) * 0.5 + 0.08,
            worldShapes,
          }
        }
      }
    }
  }

  return null
}

function tryBuildStorageLockerPlacement(
  grid,
  row,
  col,
  wallNeighbors,
  rng,
  placedProps,
  id
) {
  const lockerMeta = resolveStorageLockerMetadata(rng)
  const spec = PROP_PLACEMENT_SPECS[PROP_TYPES.STORAGE_LOCKER]
  const orderedWalls = shuffleWithRng(wallNeighbors, rng)
  const cellCx = col * CELL_SIZE
  const cellCz = row * CELL_SIZE

  // Attempt corner-supported poses first when preferred and a corner exists
  const initialPose = lockerMeta.isOverturned
    ? lockerMeta.fallenPose
    : lockerMeta.preferredLayout
  const wantsCorner =
    initialPose === 'corner_angled' ||
    initialPose === 'corner_supported_lean' ||
    initialPose === 'leaning_left' ||
    initialPose === 'leaning_right' ||
    initialPose === 'corner_supported_fall' ||
    initialPose === 'partially_overturned_wall'

  if (wantsCorner) {
    const cornerPlaced = tryBuildCornerLockerPlacement(
      grid,
      row,
      col,
      wallNeighbors,
      lockerMeta,
      lockerMeta.poseFamily,
      initialPose,
      rng,
      placedProps,
      id
    )
    if (cornerPlaced) return cornerPlaced
  }

  // Build ordered pose fallback sequence preserving poseFamily first, then safe upright fallback for Sandbox caps
  const posePlan = []
  if (lockerMeta.isOverturned) {
    if (initialPose !== 'corner_supported_fall') {
      posePlan.push({ poseFamily: 'overturned', activePose: initialPose })
    }
    for (let i = 0; i < LOCKER_OVERTURNED_FALLBACKS.length; i += 1) {
      const fb = LOCKER_OVERTURNED_FALLBACKS[i]
      if (fb !== initialPose) {
        posePlan.push({ poseFamily: 'overturned', activePose: fb })
      }
    }
    posePlan.push({ poseFamily: 'upright', activePose: 'wall_backed' })
  } else {
    if (
      initialPose === 'wall_backed' ||
      initialPose === 'angled_wall' ||
      initialPose === 'corridor_parallel'
    ) {
      posePlan.push({ poseFamily: 'upright', activePose: initialPose })
    }
    if (initialPose !== 'wall_backed') {
      posePlan.push({ poseFamily: 'upright', activePose: 'wall_backed' })
    }
    if (initialPose !== 'corridor_parallel') {
      posePlan.push({ poseFamily: 'upright', activePose: 'corridor_parallel' })
    }
  }

  for (let pIdx = 0; pIdx < posePlan.length; pIdx += 1) {
    const { poseFamily, activePose } = posePlan[pIdx]
    const isOverturned = poseFamily === 'overturned'
    const doorAttempts = buildLockerDoorAttemptList(lockerMeta, poseFamily, activePose)

    for (let wIdx = 0; wIdx < orderedWalls.length; wIdx += 1) {
      const wallDir = orderedWalls[wIdx]
      const scale = spec.scaleMin + rng() * (spec.scaleMax - spec.scaleMin)

      // Determine candidate yaw deltas for this pose relative to anchor wall
      const yawDeltas = []
      if (!isOverturned) {
        if (activePose === 'angled_wall') {
          yawDeltas.push(lockerMeta.turnSign * (0.24 + Math.abs(lockerMeta.jitterNorm) * 0.2))
        } else if (activePose === 'corridor_parallel') {
          yawDeltas.push(lockerMeta.turnSign * (Math.PI * 0.5) + lockerMeta.jitterNorm * 0.05)
        } else {
          yawDeltas.push(lockerMeta.jitterNorm * 0.05)
        }
      } else if (activePose === 'back_fall' || activePose === 'front_fall') {
        // Try both perpendicular (when wide junction allows >=1.90m) and parallel-to-wall
        if (lockerMeta.storyRoll < 0.45) {
          yawDeltas.push(lockerMeta.jitterNorm * 0.08, lockerMeta.turnSign * (Math.PI * 0.5) + lockerMeta.jitterNorm * 0.08)
        } else {
          yawDeltas.push(lockerMeta.turnSign * (Math.PI * 0.5) + lockerMeta.jitterNorm * 0.08, lockerMeta.jitterNorm * 0.08)
        }
      } else if (
        activePose === 'left_side_fall' ||
        activePose === 'right_side_fall' ||
        activePose === 'corridor_parallel_fallen'
      ) {
        yawDeltas.push(lockerMeta.jitterNorm * 0.06)
      } else if (activePose === 'wall_supported_fall' || activePose === 'partially_overturned_wall') {
        yawDeltas.push(lockerMeta.jitterNorm * 0.05)
      } else {
        // diagonal_fall
        yawDeltas.push(lockerMeta.jitterNorm * 0.08)
      }

      for (let yIdx = 0; yIdx < yawDeltas.length; yIdx += 1) {
        const yawDelta = yawDeltas[yIdx]
        const worldYaw = wallDir.yaw + yawDelta

        for (let dIdx = 0; dIdx < doorAttempts.length; dIdx += 1) {
          const doorCfg = doorAttempts[dIdx]
          const leanSide =
            activePose === 'partially_overturned_wall'
              ? lockerMeta.turnSign < 0
                ? 'left'
                : 'right'
              : 'none'
          const { shapes, detachedDoorPlacement, carcassSpec } = buildStorageLockerColliderShapes(
            lockerMeta,
            poseFamily,
            activePose,
            doorCfg,
            leanSide
          )

          // Compute rotated local shape footprint along anchor wall normal/tangent
          const localRelShapes = getWorldTransformForDescriptorShapes(
            shapes,
            0,
            0,
            yawDelta,
            scale
          )
          let minRelX = Infinity
          let maxRelX = -Infinity
          let minRelZ = Infinity
          for (let s = 0; s < localRelShapes.length; s += 1) {
            const rs = localRelShapes[s]
            if (rs.minX < minRelX) minRelX = rs.minX
            if (rs.maxX > maxRelX) maxRelX = rs.maxX
            if (rs.minZ < minRelZ) minRelZ = rs.minZ
          }
          const backReach = Math.max(0.22 * scale, -minRelZ)
          const leftReach = Math.max(0.22 * scale, -minRelX)
          const rightReach = Math.max(0.22 * scale, maxRelX)

          const lateralOffsets = [
            0,
            lockerMeta.turnSign * 0.35,
            -lockerMeta.turnSign * 0.35,
            lockerMeta.turnSign * 0.7,
            -lockerMeta.turnSign * 0.7,
          ]
          const normalPaddingSteps = [0.03, 0.14, 0.28]

          for (let np = 0; np < normalPaddingSteps.length; np += 1) {
            const normalDist = CELL_HALF - (backReach + normalPaddingSteps[np])
            for (let lt = 0; lt < lateralOffsets.length; lt += 1) {
              const lateralT = lateralOffsets[lt]
              if (lateralT - leftReach < -CELL_HALF + 0.04 || lateralT + rightReach > CELL_HALF - 0.04) {
                continue
              }
              const offsetX = wallDir.nx * normalDist + wallDir.tx * lateralT
              const offsetZ = wallDir.nz * normalDist + wallDir.tz * lateralT
              const worldX = cellCx + offsetX
              const worldZ = cellCz + offsetZ

              const worldShapes = getWorldTransformForDescriptorShapes(
                shapes,
                worldX,
                worldZ,
                worldYaw,
                scale
              )
              if (!checkChairCellWallAndPilasterClearance(grid, row, col, worldShapes, 0.015)) {
                continue
              }
              if (
                !checkCellCorridorClearanceForWorldShapes(
                  grid,
                  row,
                  col,
                  worldShapes,
                  MIN_CORRIDOR_PASSAGE_WIDTH
                )
              ) {
                continue
              }
              if (overlapsPlacedProps2D(worldShapes, row, col, placedProps, null, 0.035)) {
                continue
              }

              const spillPlacement = resolveLockerSpillPlacement(
                grid,
                row,
                col,
                worldX,
                worldZ,
                worldYaw,
                scale,
                lockerMeta,
                poseFamily,
                activePose,
                carcassSpec,
                shapes,
                placedProps,
                doorCfg
              )
              const primary = worldShapes[0]
              const supportType = isOverturned
                ? activePose === 'wall_supported_fall' || activePose === 'partially_overturned_wall'
                  ? 'wall'
                  : 'floor'
                : 'wall'

              const descriptor = buildStorageLockerDescriptorObject({
                id,
                row,
                col,
                wallSide: wallDir.name,
                offsetX,
                offsetZ,
                worldYaw,
                scale,
                lockerMeta,
                poseFamily,
                activePose,
                doorCfg,
                detachedDoorPlacement,
                spillPlacement,
                supportType,
                leanSide,
                shapes,
              })
              return {
                descriptor,
                worldX,
                worldZ,
                boundHalfX: (primary.maxX - primary.minX) * 0.5 + 0.08,
                boundHalfZ: (primary.maxZ - primary.minZ) * 0.5 + 0.08,
                worldShapes,
              }
            }
          }
        }
      }
    }
  }

  return null
}

// ---------------------------------------------------------------------------
// Procedural Storage Shelf Metadata, Platform States, Spills, Grounding & OBBs
// ---------------------------------------------------------------------------

const SHELF_UPRIGHT_LAYOUTS = Object.freeze([
  { id: 'wall_backed', weight: 32 },
  { id: 'angled_wall', weight: 16 },
  { id: 'corner_supported', weight: 14 },
  { id: 'parallel_corridor', weight: 12 },
  { id: 'facing_wall', weight: 10 },
  { id: 'leaning_left', weight: 8 },
  { id: 'leaning_right', weight: 8 },
])

const SHELF_OVERTURNED_POSES = Object.freeze([
  { id: 'corridor_parallel_fallen', weight: 18 },
  { id: 'sideways_fall_left', weight: 15 },
  { id: 'sideways_fall_right', weight: 15 },
  { id: 'backward_fall', weight: 12 },
  { id: 'forward_fall', weight: 10 },
  { id: 'diagonal_fall', weight: 10 },
  { id: 'wall_supported_fall', weight: 11 },
  { id: 'corner_supported_fall', weight: 9 },
])

const SHELF_OVERTURNED_FALLBACKS = Object.freeze([
  'corridor_parallel_fallen',
  'sideways_fall_left',
  'sideways_fall_right',
  'wall_supported_fall',
  'diagonal_fall',
  'backward_fall',
  'forward_fall',
])

const SHELF_STRUCTURAL_PRESETS = Object.freeze([
  { id: 'intact_industrial', weight: 18 },
  { id: 'warped_platforms', weight: 14 },
  { id: 'missing_tier', weight: 12 },
  { id: 'collapsed_section', weight: 12 },
  { id: 'broken_beams', weight: 11 },
  { id: 'bent_uprights', weight: 11 },
  { id: 'detached_platform', weight: 9 },
  { id: 'partially_collapsed', weight: 7 },
  { id: 'twisted_frame', weight: 6 },
])

const SHELF_CONTENT_DENSITIES = Object.freeze([
  { id: 'mostly_empty', weight: 14 },
  { id: 'organized', weight: 20 },
  { id: 'partially_emptied', weight: 20 },
  { id: 'cluttered', weight: 20 },
  { id: 'overloaded', weight: 14 },
  { id: 'overflowing', weight: 12 },
])

const SHELF_CONTENT_THEMES = Object.freeze([
  { id: 'boxes_containers', weight: 24 },
  { id: 'tools_maintenance', weight: 20 },
  { id: 'mechanical_parts', weight: 18 },
  { id: 'documents_archive', weight: 18 },
  { id: 'mixed_abandoned', weight: 20 },
])

const SHELF_SPILL_ARRANGEMENTS = Object.freeze([
  { id: 'none', weight: 32 },
  { id: 'upper_drop_scatter', weight: 16 },
  { id: 'floor_boxes_equipment', weight: 16 },
  { id: 'scattered_tools_docs', weight: 14 },
  { id: 'collapsed_pile_beside', weight: 12 },
  { id: 'dense_overflow_spill', weight: 10 },
])

const SHELF_WEAR_PRESETS = Object.freeze([
  { id: 'aged_galvanized', weight: 28 },
  { id: 'rust_pitted', weight: 28 },
  { id: 'grime_stained', weight: 24 },
  { id: 'bent_oxidized', weight: 20 },
])

const SHELF_THEME_CARGO_KITS = Object.freeze({
  boxes_containers: ['crates_stacked', 'steel_tins', 'plastic_bins'],
  tools_maintenance: ['toolbox_wrenches', 'oil_cans_rags', 'cable_spools'],
  mechanical_parts: ['gear_housing', 'pipe_fittings', 'valve_spares'],
  documents_archive: ['archive_binders', 'file_folders_stack', 'ledger_boxes'],
  mixed_abandoned: [
    'crates_stacked',
    'toolbox_wrenches',
    'gear_housing',
    'archive_binders',
    'oil_cans_rags',
    'protective_gear',
  ],
})

function isStorageShelfEligibleAsHost(desc) {
  if (!desc || desc.type !== PROP_TYPES.STORAGE_SHELF) return false
  if (desc.isOverturned || desc.poseFamily === 'overturned') return false
  if (desc.layoutMode === 'leaning_left' || desc.layoutMode === 'leaning_right') return false
  if (
    desc.structuralPreset === 'partially_collapsed' ||
    desc.structuralPreset === 'twisted_frame' ||
    desc.structuralPreset === 'collapsed_section'
  ) {
    return false
  }
  return true
}

function resolveShelfTierStates(rng, structuralPreset) {
  const states = ['intact', 'intact', 'intact', 'intact']
  let detachedTierIdx = -1

  switch (structuralPreset) {
    case 'intact_industrial':
      if (rng() < 0.25) {
        states[1 + Math.floor(rng() * 2)] = 'warped'
      }
      break
    case 'warped_platforms': {
      const warpCount = rng() < 0.55 ? 2 : 3
      const order = shuffleWithRng([0, 1, 2, 3], rng)
      for (let i = 0; i < warpCount; i += 1) {
        states[order[i]] = 'warped'
      }
      break
    }
    case 'missing_tier': {
      const missOrder = shuffleWithRng([1, 2, 3], rng)
      const missCount = rng() < 0.65 ? 1 : 2
      for (let i = 0; i < missCount; i += 1) {
        states[missOrder[i]] = 'missing'
      }
      if (rng() < 0.45) {
        states[missOrder[missCount] ?? 0] = 'warped'
      }
      break
    }
    case 'collapsed_section': {
      const collIdx = 1 + Math.floor(rng() * 3) // tiers 1, 2, or 3
      states[collIdx] = 'tilted_collapsed'
      if (rng() < 0.45) {
        const second = collIdx === 3 ? 2 : collIdx + 1
        states[second] = rng() < 0.55 ? 'tilted_collapsed' : 'missing'
      }
      const warpIdx = collIdx === 1 ? 0 : 1
      if (states[warpIdx] === 'intact') states[warpIdx] = 'warped'
      break
    }
    case 'broken_beams':
      states[1] = rng() < 0.65 ? 'warped' : 'intact'
      states[2] = rng() < 0.45 ? 'tilted_collapsed' : 'warped'
      if (rng() < 0.3) states[3] = 'missing'
      break
    case 'bent_uprights':
      states[1] = 'warped'
      states[2] = rng() < 0.5 ? 'warped' : 'tilted_collapsed'
      states[3] = rng() < 0.55 ? 'warped' : 'intact'
      break
    case 'detached_platform': {
      detachedTierIdx = 1 + Math.floor(rng() * 3)
      states[detachedTierIdx] = 'detached'
      const otherUpper = [1, 2, 3].filter((t) => t !== detachedTierIdx)
      states[otherUpper[0]] = rng() < 0.6 ? 'warped' : 'intact'
      if (rng() < 0.35) {
        states[otherUpper[1]] = 'tilted_collapsed'
      }
      break
    }
    case 'partially_collapsed': {
      const topColl = rng() < 0.5 ? 2 : 3
      states[topColl] = 'tilted_collapsed'
      states[topColl === 3 ? 2 : 1] = 'tilted_collapsed'
      states[0] = 'warped'
      if (rng() < 0.35) {
        const freeIdx = [1, 2, 3].find((t) => states[t] === 'intact')
        if (freeIdx !== undefined) {
          states[freeIdx] = rng() < 0.5 ? 'missing' : 'detached'
          if (states[freeIdx] === 'detached') detachedTierIdx = freeIdx
        }
      }
      break
    }
    case 'twisted_frame':
      states[0] = 'warped'
      states[1] = 'warped'
      states[2] = 'tilted_collapsed'
      states[3] = rng() < 0.5 ? 'warped' : 'missing'
      break
    default:
      break
  }

  return { tierStates: states, detachedTierIdx }
}

function resolveShelfTierContentConfigs(rng, tierStates, contentDensity, contentTheme, isOverturned) {
  const fillProbByDensity = {
    mostly_empty: 0.24,
    organized: 0.62,
    partially_emptied: 0.46,
    cluttered: 0.78,
    overloaded: 0.9,
    overflowing: 0.96,
  }
  const baseProb = fillProbByDensity[contentDensity] ?? 0.6
  const kits = SHELF_THEME_CARGO_KITS[contentTheme] || SHELF_THEME_CARGO_KITS.mixed_abandoned
  const configs = []
  let attachedCount = 0

  for (let tierIdx = 0; tierIdx < 4; tierIdx += 1) {
    const tState = tierStates[tierIdx]
    const tierSupported = tState === 'intact' || tState === 'warped' || tState === 'tilted_collapsed'
    const tierSlots = []

    for (let bayIdx = 0; bayIdx < 2; bayIdx += 1) {
      let occupied = false
      if (tierSupported) {
        let slotProb = baseProb
        if (tState === 'tilted_collapsed') slotProb *= 0.45
        if (tierIdx === 3 && contentDensity === 'organized') slotProb *= 0.75
        if (isOverturned) {
          // Overturned shelves retain only a believable small wedged subset inside the rack
          slotProb = contentDensity === 'mostly_empty' ? 0.08 : Math.min(0.28, baseProb * 0.32)
        }
        occupied = rng() < slotProb
      }
      const kitId = kits[Math.floor(rng() * kits.length)]
      const yawJitter =
        contentDensity === 'organized'
          ? Math.round((rng() - 0.5) * 0.14 * 1000) / 1000
          : Math.round((rng() - 0.5) * 0.44 * 1000) / 1000
      const dxJitter = Math.round((rng() - 0.5) * 0.055 * 1000) / 1000
      const dzJitter = Math.round((rng() - 0.5) * 0.04 * 1000) / 1000
      const isOverflow =
        occupied &&
        !isOverturned &&
        tState !== 'tilted_collapsed' &&
        (contentDensity === 'overloaded' || contentDensity === 'overflowing') &&
        rng() < (contentDensity === 'overflowing' ? 0.55 : 0.25)

      if (occupied) attachedCount += 1
      tierSlots.push({
        bay: bayIdx === 0 ? 'left' : 'right',
        occupied,
        kitId,
        yawJitter,
        dxJitter,
        dzJitter,
        isOverflow,
      })
    }
    configs.push(tierSlots)
  }

  // Guarantee at least 1 wedged item on non-empty shelves (unless mostly_empty)
  if (attachedCount === 0 && contentDensity !== 'mostly_empty') {
    const validTier = tierStates.findIndex((s) => s === 'intact' || s === 'warped')
    if (validTier !== -1) {
      configs[validTier][rng() < 0.5 ? 0 : 1].occupied = true
    }
  }
  // Cap attached items on overturned shelves to at most 2 wedged items
  if (isOverturned) {
    let kept = 0
    for (let t = 0; t < 4; t += 1) {
      for (let b = 0; b < 2; b += 1) {
        if (configs[t][b].occupied) {
          kept += 1
          if (kept > 2) {
            configs[t][b].occupied = false
          }
        }
      }
    }
  }

  return configs
}

function resolveStorageShelfMetadata(rng) {
  const isOverturned = rng() < 0.28
  const poseFamily = isOverturned ? 'overturned' : 'upright'
  const preferredLayout = pickWeightedEntry(rng, SHELF_UPRIGHT_LAYOUTS).id
  const fallenPose = pickWeightedEntry(rng, SHELF_OVERTURNED_POSES).id

  let structuralPreset = pickWeightedEntry(rng, SHELF_STRUCTURAL_PRESETS).id
  if (isOverturned && structuralPreset === 'intact_industrial' && rng() < 0.42) {
    const dmgRoll = rng()
    structuralPreset =
      dmgRoll < 0.34
        ? 'warped_platforms'
        : dmgRoll < 0.67
          ? 'bent_uprights'
          : 'broken_beams'
  }

  const { tierStates, detachedTierIdx } = resolveShelfTierStates(rng, structuralPreset)
  const contentDensity = pickWeightedEntry(rng, SHELF_CONTENT_DENSITIES).id
  const contentTheme = pickWeightedEntry(rng, SHELF_CONTENT_THEMES).id

  let spillArrangement = pickWeightedEntry(rng, SHELF_SPILL_ARRANGEMENTS).id
  if (!isOverturned) {
    if (
      (contentDensity === 'mostly_empty' || contentDensity === 'organized') &&
      structuralPreset === 'intact_industrial' &&
      rng() < 0.8
    ) {
      spillArrangement = 'none'
    } else if (contentDensity === 'overflowing' && spillArrangement === 'none' && rng() < 0.72) {
      spillArrangement = rng() < 0.55 ? 'dense_overflow_spill' : 'upper_drop_scatter'
    } else if (
      (structuralPreset === 'collapsed_section' || structuralPreset === 'partially_collapsed') &&
      spillArrangement === 'none' &&
      rng() < 0.65
    ) {
      spillArrangement = 'collapsed_pile_beside'
    }
  } else {
    if (contentDensity === 'mostly_empty' && rng() < 0.55) {
      spillArrangement = 'none'
    } else if (spillArrangement === 'none' && contentDensity !== 'mostly_empty' && rng() < 0.78) {
      const ovtSpills = [
        'collapsed_pile_beside',
        'floor_boxes_equipment',
        'scattered_tools_docs',
        'dense_overflow_spill',
        'upper_drop_scatter',
      ]
      spillArrangement = ovtSpills[Math.floor(rng() * ovtSpills.length)]
    }
  }

  const wearPreset =
    structuralPreset === 'bent_uprights' || structuralPreset === 'twisted_frame'
      ? rng() < 0.55
        ? 'bent_oxidized'
        : pickWeightedEntry(rng, SHELF_WEAR_PRESETS).id
      : pickWeightedEntry(rng, SHELF_WEAR_PRESETS).id

  const tierContentConfigs = resolveShelfTierContentConfigs(
    rng,
    tierStates,
    contentDensity,
    contentTheme,
    isOverturned
  )

  const turnSign = rng() < 0.5 ? -1 : 1
  const jitterNorm = (rng() - 0.5) * 2
  const storyRoll = rng()
  const detachedModeRoll = rng()
  const detachedSideSign = rng() < 0.5 ? -1 : 1
  const diagonalBasePose = rng() < 0.5 ? 'backward_fall' : 'sideways'
  // Quantized skewYaw for tight pose cache reuse (0.36, 0.48, 0.58 rad)
  const skewBuckets = [0.36, 0.48, 0.58]
  const skewYaw = turnSign * skewBuckets[Math.floor(rng() * skewBuckets.length)]
  const shelfTint = Math.round((0.88 + rng() * 0.18) * 1000) / 1000
  const collapseDirSign = rng() < 0.5 ? -1 : 1

  return {
    poseFamily,
    isOverturned,
    preferredLayout,
    fallenPose,
    structuralPreset,
    tierStates,
    detachedTierIdx,
    contentDensity,
    contentTheme,
    tierContentConfigs,
    spillArrangement,
    wearPreset,
    shelfTint,
    turnSign,
    jitterNorm,
    storyRoll,
    detachedModeRoll,
    detachedSideSign,
    diagonalBasePose,
    skewYaw,
    collapseDirSign,
  }
}

function getStorageShelfFrameSpec(shelfMeta, poseFamily, activePose) {
  const deformedPad =
    shelfMeta.structuralPreset === 'bent_uprights' ||
    shelfMeta.structuralPreset === 'partially_collapsed' ||
    shelfMeta.structuralPreset === 'twisted_frame'
      ? 0.022
      : 0

  if (poseFamily !== 'overturned') {
    if (activePose === 'leaning_left' || activePose === 'leaning_right') {
      return {
        halfW: 0.525 + deformedPad,
        halfD: 0.228 + deformedPad * 0.5,
        height: 1.47,
        yaw: 0,
      }
    }
    return {
      halfW: 0.462 + deformedPad,
      halfD: 0.222 + deformedPad * 0.6,
      height: 1.44,
      yaw: 0,
    }
  }

  switch (activePose) {
    case 'sideways_fall_left':
    case 'sideways_fall_right':
      return {
        halfW: 0.728 + deformedPad * 0.5,
        halfD: 0.225 + deformedPad * 0.6,
        height: 0.92,
        yaw: 0,
      }
    case 'corridor_parallel_fallen':
      return {
        halfW: 0.728 + deformedPad * 0.5,
        halfD: 0.464 + deformedPad,
        height: 0.445,
        yaw: 0,
      }
    case 'backward_fall':
    case 'forward_fall':
      return {
        halfW: 0.464 + deformedPad,
        halfD: 0.728 + deformedPad * 0.5,
        height: 0.445,
        yaw: 0,
      }
    case 'diagonal_fall':
      if (shelfMeta.diagonalBasePose === 'sideways') {
        return {
          halfW: 0.728 + deformedPad * 0.5,
          halfD: 0.225 + deformedPad * 0.6,
          height: 0.92,
          yaw: shelfMeta.skewYaw,
        }
      }
      return {
        halfW: 0.464 + deformedPad,
        halfD: 0.728 + deformedPad * 0.5,
        height: 0.445,
        yaw: shelfMeta.skewYaw,
      }
    case 'wall_supported_fall':
      return {
        halfW: 0.464 + deformedPad,
        halfD: 0.758 + deformedPad * 0.5,
        height: 0.88,
        yaw: 0,
      }
    case 'corner_supported_fall':
      return {
        halfW: 0.464 + deformedPad,
        halfD: 0.758 + deformedPad * 0.5,
        height: 0.86,
        yaw: 0,
      }
    default:
      return {
        halfW: 0.728,
        halfD: 0.464,
        height: 0.445,
        yaw: 0,
      }
  }
}

function buildStorageShelfColliderShapes(shelfMeta, poseFamily, activePose, includeDetached = true) {
  const frameSpec = getStorageShelfFrameSpec(shelfMeta, poseFamily, activePose)
  const shapes = [
    {
      kind: 'obb',
      x: 0,
      z: 0,
      halfW: Math.round(frameSpec.halfW * 10000) / 10000,
      halfD: Math.round(frameSpec.halfD * 10000) / 10000,
      yaw: Math.round((frameSpec.yaw || 0) * 10000) / 10000,
      height: Math.round(frameSpec.height * 1000) / 1000,
      blocksVision: false,
      partRole: 'frame',
    },
  ]

  let detachedPlatformPlacement = null
  if (includeDetached && shelfMeta.detachedTierIdx >= 0) {
    const sideSign = shelfMeta.detachedSideSign >= 0 ? 1 : -1
    const isUpright = poseFamily !== 'overturned'
    let mode = 'floor_flat'
    if (
      isUpright &&
      activePose !== 'leaning_left' &&
      activePose !== 'leaning_right' &&
      shelfMeta.detachedModeRoll < 0.36
    ) {
      mode = 'leaning_frame'
    } else if (shelfMeta.detachedModeRoll < 0.72) {
      mode = 'floor_angled'
    }

    if (mode === 'leaning_frame') {
      const lx = sideSign * (frameSpec.halfW + 0.088)
      const lz = 0.0
      detachedPlatformPlacement = {
        mode,
        sideSign,
        lx: Math.round(lx * 10000) / 10000,
        lz: Math.round(lz * 10000) / 10000,
        yaw: 0,
      }
      shapes.push({
        kind: 'obb',
        x: detachedPlatformPlacement.lx,
        z: detachedPlatformPlacement.lz,
        halfW: 0.072,
        halfD: 0.208,
        yaw: 0,
        height: 0.88,
        blocksVision: false,
        partRole: 'detached_platform',
      })
    } else {
      // Place flat/angled detached platform cleanly beside the rack (lateral for overturned forward/back falls)
      const placeLateral =
        !isUpright &&
        (activePose === 'backward_fall' ||
          activePose === 'forward_fall' ||
          activePose === 'wall_supported_fall' ||
          activePose === 'corner_supported_fall')
      const lx = placeLateral ? sideSign * (frameSpec.halfW + 0.28) : sideSign * 0.14
      const lz = placeLateral ? 0.12 : frameSpec.halfD + 0.28
      const dyaw = placeLateral
        ? sideSign * (Math.PI * 0.5 + shelfMeta.jitterNorm * 0.14)
        : shelfMeta.jitterNorm * 0.24
      detachedPlatformPlacement = {
        mode,
        sideSign,
        lx: Math.round(lx * 10000) / 10000,
        lz: Math.round(lz * 10000) / 10000,
        yaw: Math.round(dyaw * 10000) / 10000,
      }
      shapes.push({
        kind: 'obb',
        x: detachedPlatformPlacement.lx,
        z: detachedPlatformPlacement.lz,
        halfW: 0.445,
        halfD: 0.205,
        yaw: detachedPlatformPlacement.yaw,
        height: mode === 'floor_angled' ? 0.095 : 0.036,
        blocksVision: false,
        partRole: 'detached_platform',
      })
    }
  }

  return { shapes, detachedPlatformPlacement, frameSpec }
}

function resolveShelfSpillPlacement(
  grid,
  row,
  col,
  worldX,
  worldZ,
  worldYaw,
  scale,
  shelfMeta,
  poseFamily,
  activePose,
  frameSpec,
  shapes,
  placedProps
) {
  const arrangement = shelfMeta.spillArrangement
  if (!arrangement || arrangement === 'none') {
    return { arrangement: 'none', clusters: [] }
  }

  const isOverturned = poseFamily === 'overturned'
  const sideSign = shelfMeta.turnSign >= 0 ? 1 : -1
  const spillRadius =
    arrangement === 'dense_overflow_spill' || arrangement === 'collapsed_pile_beside'
      ? 0.24
      : 0.19

  // Candidate local anchors keep spills strictly beside the rack and outside the traversable corridor
  const preferLateral =
    isOverturned &&
    (activePose === 'backward_fall' ||
      activePose === 'forward_fall' ||
      activePose === 'wall_supported_fall' ||
      activePose === 'corner_supported_fall')

  const candidateAnchors = preferLateral
    ? [
        { lx: sideSign * (frameSpec.halfW + 0.28), lz: 0.18, yaw: 0.25 },
        { lx: -sideSign * (frameSpec.halfW + 0.28), lz: -0.06, yaw: -0.45 },
        { lx: sideSign * (frameSpec.halfW + 0.3), lz: -0.32, yaw: 0.85 },
      ]
    : [
        { lx: sideSign * (frameSpec.halfW + 0.26), lz: 0.08, yaw: 0.2 },
        { lx: -sideSign * (frameSpec.halfW + 0.26), lz: 0.06, yaw: -0.35 },
        { lx: sideSign * 0.18, lz: frameSpec.halfD + 0.26, yaw: 0.55 },
        { lx: -sideSign * 0.22, lz: frameSpec.halfD + 0.25, yaw: -0.6 },
      ]

  const wantCount =
    arrangement === 'dense_overflow_spill' || arrangement === 'collapsed_pile_beside' ? 2 : 1

  const kitPaletteByArrangement = {
    upper_drop_scatter: ['spill_boxes_crates', 'spill_tools_oil', 'spill_docs_folders'],
    floor_boxes_equipment: ['spill_boxes_crates', 'spill_heavy_containers', 'spill_protective_gear'],
    scattered_tools_docs: ['spill_tools_oil', 'spill_docs_folders', 'spill_mechanical_parts'],
    collapsed_pile_beside: ['spill_bracket_debris', 'spill_boxes_crates', 'spill_mechanical_parts'],
    dense_overflow_spill: ['spill_mixed_abandoned', 'spill_boxes_crates', 'spill_tools_oil', 'spill_docs_folders'],
  }
  const palette = kitPaletteByArrangement[arrangement] || ['spill_mixed_abandoned']

  const parentWorldShapes = getWorldTransformForDescriptorShapes(
    shapes,
    worldX,
    worldZ,
    worldYaw,
    scale
  )
  const clusters = []

  for (let i = 0; i < candidateAnchors.length && clusters.length < wantCount; i += 1) {
    const anchor = candidateAnchors[i]
    const probeLocal = [
      {
        kind: 'circle',
        x: anchor.lx,
        z: anchor.lz,
        radius: spillRadius,
      },
    ]
    const probeWorld = getWorldTransformForDescriptorShapes(
      probeLocal,
      worldX,
      worldZ,
      worldYaw,
      scale
    )

    // Ensure spill stays clear of walls, pilasters, corridor passage, parent shelf/detached platform, and other props
    if (!checkChairCellWallAndPilasterClearance(grid, row, col, probeWorld, 0.02)) {
      continue
    }
    if (
      !checkCellCorridorClearanceForWorldShapes(
        grid,
        row,
        col,
        [...parentWorldShapes, ...probeWorld],
        MIN_CORRIDOR_PASSAGE_WIDTH
      )
    ) {
      continue
    }
    if (overlapsPlacedProps2D(probeWorld, row, col, placedProps, null, 0.04)) {
      continue
    }
    let hitsParent = false
    for (let ps = 0; ps < parentWorldShapes.length; ps += 1) {
      if (shapeOverlapsShape2D(probeWorld[0], parentWorldShapes[ps], 0.01)) {
        hitsParent = true
        break
      }
    }
    if (hitsParent) continue
    let hitsSibling = false
    for (let c = 0; c < clusters.length; c += 1) {
      const prev = clusters[c]
      if (Math.hypot(anchor.lx - prev.lx, anchor.lz - prev.lz) < spillRadius * 2.1) {
        hitsSibling = true
        break
      }
    }
    if (hitsSibling) continue

    const kitIdx =
      (Math.floor(shelfMeta.storyRoll * palette.length) + clusters.length) % palette.length
    clusters.push({
      kitId: palette[kitIdx],
      lx: Math.round(anchor.lx * 10000) / 10000,
      lz: Math.round(anchor.lz * 10000) / 10000,
      yaw: Math.round((anchor.yaw + shelfMeta.jitterNorm * 0.35) * 10000) / 10000,
    })
  }

  return {
    arrangement: clusters.length > 0 ? arrangement : 'none',
    clusters,
  }
}

function buildStorageShelfDescriptorObject({
  id,
  row,
  col,
  wallSide,
  offsetX,
  offsetZ,
  worldYaw,
  scale,
  shelfMeta,
  poseFamily,
  activePose,
  detachedPlatformPlacement,
  spillPlacement,
  supportType,
  shapes,
}) {
  const isOverturned = poseFamily === 'overturned'
  const effectiveTierStates = shelfMeta.tierStates.map((st, idx) =>
    idx === shelfMeta.detachedTierIdx && !detachedPlatformPlacement ? 'missing' : st
  )
  return {
    id,
    type: PROP_TYPES.STORAGE_SHELF,
    row,
    col,
    wallSide,
    wallMounted: false,
    offsetX: Math.round(offsetX * 10000) / 10000,
    offsetZ: Math.round(offsetZ * 10000) / 10000,
    rotationYaw: Math.round(worldYaw * 10000) / 10000,
    scale: Math.round(scale * 10000) / 10000,
    poseFamily,
    isOverturned,
    layoutMode: isOverturned ? activePose : activePose,
    ...(isOverturned ? { fallenPose: activePose } : null),
    structuralPreset: shelfMeta.structuralPreset,
    tierStates: effectiveTierStates,
    detachedTierIdx: detachedPlatformPlacement ? shelfMeta.detachedTierIdx : -1,
    detachedPlatformPlacement,
    contentDensity: shelfMeta.contentDensity,
    contentTheme: shelfMeta.contentTheme,
    tierContentConfigs: shelfMeta.tierContentConfigs,
    spillArrangement: spillPlacement?.arrangement || 'none',
    spillPlacement,
    wearPreset: shelfMeta.wearPreset,
    shelfTint: shelfMeta.shelfTint,
    turnSign: shelfMeta.turnSign,
    collapseDirSign: shelfMeta.collapseDirSign,
    diagonalBasePose: shelfMeta.diagonalBasePose,
    skewYaw: shelfMeta.skewYaw,
    supportType,
    height: shapes[0]?.height ?? (isOverturned ? 0.45 : 1.44),
    blocksVision: false,
    shapes,
  }
}

function tryBuildCornerStorageShelfPlacement(
  grid,
  row,
  col,
  wallNeighbors,
  shelfMeta,
  poseFamily,
  activePose,
  rng,
  placedProps,
  id
) {
  const cornerPairs = findPerpendicularWallPairs(wallNeighbors)
  if (cornerPairs.length === 0) return null

  const spec = PROP_PLACEMENT_SPECS[PROP_TYPES.STORAGE_SHELF]
  const scale = spec.scaleMin + rng() * (spec.scaleMax - spec.scaleMin)
  const cellCx = col * CELL_SIZE
  const cellCz = row * CELL_SIZE
  const orderedPairs = shuffleWithRng(cornerPairs, rng)

  const detachAttempts = shelfMeta.detachedTierIdx >= 0 ? [true, false] : [false]

  for (let cp = 0; cp < orderedPairs.length; cp += 1) {
    const [wallA, wallB] = orderedPairs[cp]
    const combos = [
      { backWall: wallA, sideWall: wallB },
      { backWall: wallB, sideWall: wallA },
    ]

    for (let ci = 0; ci < combos.length; ci += 1) {
      const { backWall, sideWall } = combos[ci]
      const bisectorX = -(backWall.nx + sideWall.nx)
      const bisectorZ = -(backWall.nz + sideWall.nz)
      const bisectorYaw = Math.atan2(bisectorX, bisectorZ)

      let worldYaw = backWall.yaw
      if (activePose === 'corner_supported' || activePose === 'corner_supported_fall') {
        worldYaw = bisectorYaw + shelfMeta.jitterNorm * 0.08
      } else if (activePose === 'leaning_left' || activePose === 'leaning_right') {
        worldYaw = backWall.yaw + shelfMeta.jitterNorm * 0.05
      }

      for (let da = 0; da < detachAttempts.length; da += 1) {
        const { shapes, detachedPlatformPlacement, frameSpec } = buildStorageShelfColliderShapes(
          shelfMeta,
          poseFamily,
          activePose,
          detachAttempts[da]
        )

        const backSteps =
          activePose === 'corner_supported_fall'
            ? [0.78, 0.88, 0.98]
            : activePose === 'corner_supported'
              ? [0.42, 0.52, 0.62]
              : [0.3, 0.38, 0.48]
        const sideSteps =
          activePose === 'corner_supported_fall'
            ? [0.76, 0.88, 1.0]
            : [0.54, 0.66, 0.78]

        for (let bi = 0; bi < backSteps.length; bi += 1) {
          for (let si = 0; si < sideSteps.length; si += 1) {
            const worldX =
              cellCx +
              backWall.nx * (CELL_HALF - backSteps[bi] * scale) +
              sideWall.nx * (CELL_HALF - sideSteps[si] * scale)
            const worldZ =
              cellCz +
              backWall.nz * (CELL_HALF - backSteps[bi] * scale) +
              sideWall.nz * (CELL_HALF - sideSteps[si] * scale)

            const worldShapes = getWorldTransformForDescriptorShapes(
              shapes,
              worldX,
              worldZ,
              worldYaw,
              scale
            )
            if (!checkChairCellWallAndPilasterClearance(grid, row, col, worldShapes, 0.015)) {
              continue
            }
            if (
              !checkCellCorridorClearanceForWorldShapes(
                grid,
                row,
                col,
                worldShapes,
                MIN_CORRIDOR_PASSAGE_WIDTH
              )
            ) {
              continue
            }
            if (overlapsPlacedProps2D(worldShapes, row, col, placedProps, null, 0.035)) {
              continue
            }

            const spillPlacement = resolveShelfSpillPlacement(
              grid,
              row,
              col,
              worldX,
              worldZ,
              worldYaw,
              scale,
              shelfMeta,
              poseFamily,
              activePose,
              frameSpec,
              shapes,
              placedProps
            )
            const primary = worldShapes[0]
            const descriptor = buildStorageShelfDescriptorObject({
              id,
              row,
              col,
              wallSide: backWall.name,
              offsetX: worldX - cellCx,
              offsetZ: worldZ - cellCz,
              worldYaw,
              scale,
              shelfMeta,
              poseFamily,
              activePose,
              detachedPlatformPlacement,
              spillPlacement,
              supportType: 'wall_corner',
              shapes,
            })
            return {
              descriptor,
              worldX,
              worldZ,
              boundHalfX: (primary.maxX - primary.minX) * 0.5 + 0.08,
              boundHalfZ: (primary.maxZ - primary.minZ) * 0.5 + 0.08,
              worldShapes,
            }
          }
        }
      }
    }
  }

  return null
}

function tryBuildStorageShelfPlacement(
  grid,
  row,
  col,
  wallNeighbors,
  rng,
  placedProps,
  id
) {
  const shelfMeta = resolveStorageShelfMetadata(rng)
  const spec = PROP_PLACEMENT_SPECS[PROP_TYPES.STORAGE_SHELF]
  const orderedWalls = shuffleWithRng(wallNeighbors, rng)
  const cellCx = col * CELL_SIZE
  const cellCz = row * CELL_SIZE

  const initialPose = shelfMeta.isOverturned ? shelfMeta.fallenPose : shelfMeta.preferredLayout
  const wantsCorner =
    initialPose === 'corner_supported' ||
    initialPose === 'corner_supported_fall' ||
    initialPose === 'leaning_left' ||
    initialPose === 'leaning_right'

  if (wantsCorner) {
    const cornerPlaced = tryBuildCornerStorageShelfPlacement(
      grid,
      row,
      col,
      wallNeighbors,
      shelfMeta,
      shelfMeta.poseFamily,
      initialPose,
      rng,
      placedProps,
      id
    )
    if (cornerPlaced) return cornerPlaced
  }

  // Ordered fallback plan preserving requested poseFamily first, ending with clean upright wall_backed for Sandbox caps
  const posePlan = []
  if (shelfMeta.isOverturned) {
    if (initialPose !== 'corner_supported_fall') {
      posePlan.push({ poseFamily: 'overturned', activePose: initialPose })
    }
    for (let i = 0; i < SHELF_OVERTURNED_FALLBACKS.length; i += 1) {
      const fb = SHELF_OVERTURNED_FALLBACKS[i]
      if (fb !== initialPose) {
        posePlan.push({ poseFamily: 'overturned', activePose: fb })
      }
    }
    posePlan.push({ poseFamily: 'upright', activePose: 'wall_backed' })
  } else {
    if (initialPose !== 'corner_supported') {
      posePlan.push({ poseFamily: 'upright', activePose: initialPose })
    }
    if (initialPose !== 'wall_backed') {
      posePlan.push({ poseFamily: 'upright', activePose: 'wall_backed' })
    }
    if (initialPose !== 'parallel_corridor') {
      posePlan.push({ poseFamily: 'upright', activePose: 'parallel_corridor' })
    }
  }

  const detachAttempts = shelfMeta.detachedTierIdx >= 0 ? [true, false] : [false]

  for (let pIdx = 0; pIdx < posePlan.length; pIdx += 1) {
    const { poseFamily, activePose } = posePlan[pIdx]
    const isOverturned = poseFamily === 'overturned'

    for (let wIdx = 0; wIdx < orderedWalls.length; wIdx += 1) {
      const wallDir = orderedWalls[wIdx]
      const scale = spec.scaleMin + rng() * (spec.scaleMax - spec.scaleMin)

      const yawDeltas = []
      if (!isOverturned) {
        if (activePose === 'angled_wall') {
          yawDeltas.push(shelfMeta.turnSign * (0.24 + Math.abs(shelfMeta.jitterNorm) * 0.22))
        } else if (activePose === 'parallel_corridor') {
          yawDeltas.push(shelfMeta.turnSign * (Math.PI * 0.5) + shelfMeta.jitterNorm * 0.05)
        } else if (activePose === 'facing_wall') {
          yawDeltas.push(Math.PI + shelfMeta.jitterNorm * 0.09)
        } else if (activePose === 'leaning_left' || activePose === 'leaning_right') {
          yawDeltas.push(shelfMeta.jitterNorm * 0.04)
        } else {
          yawDeltas.push(shelfMeta.jitterNorm * 0.06)
        }
      } else if (activePose === 'backward_fall' || activePose === 'forward_fall') {
        // Keep forward/backward falls tightly wall-anchored (perpendicular when clearance allows, else parallel)
        yawDeltas.push(shelfMeta.jitterNorm * 0.06)
      } else if (
        activePose === 'sideways_fall_left' ||
        activePose === 'sideways_fall_right' ||
        activePose === 'corridor_parallel_fallen' ||
        activePose === 'wall_supported_fall'
      ) {
        yawDeltas.push(shelfMeta.jitterNorm * 0.05)
      } else {
        // diagonal_fall
        yawDeltas.push(shelfMeta.jitterNorm * 0.06)
      }

      for (let yIdx = 0; yIdx < yawDeltas.length; yIdx += 1) {
        const yawDelta = yawDeltas[yIdx]
        const worldYaw = wallDir.yaw + yawDelta

        for (let da = 0; da < detachAttempts.length; da += 1) {
          const { shapes, detachedPlatformPlacement, frameSpec } = buildStorageShelfColliderShapes(
            shelfMeta,
            poseFamily,
            activePose,
            detachAttempts[da]
          )

          const localRelShapes = getWorldTransformForDescriptorShapes(
            shapes,
            0,
            0,
            yawDelta,
            scale
          )
          let minRelX = Infinity
          let maxRelX = -Infinity
          let minRelZ = Infinity
          for (let s = 0; s < localRelShapes.length; s += 1) {
            const rs = localRelShapes[s]
            if (rs.minX < minRelX) minRelX = rs.minX
            if (rs.maxX > maxRelX) maxRelX = rs.maxX
            if (rs.minZ < minRelZ) minRelZ = rs.minZ
          }
          const backReach = Math.max(0.22 * scale, -minRelZ)
          const leftReach = Math.max(0.22 * scale, -minRelX)
          const rightReach = Math.max(0.22 * scale, maxRelX)

          const lateralOffsets = [
            0,
            shelfMeta.turnSign * 0.36,
            -shelfMeta.turnSign * 0.36,
            shelfMeta.turnSign * 0.72,
            -shelfMeta.turnSign * 0.72,
          ]
          const normalPaddingSteps =
            activePose === 'wall_supported_fall' ||
            activePose === 'backward_fall' ||
            activePose === 'forward_fall'
              ? [0.025, 0.06]
              : [0.028, 0.12, 0.24]

          for (let np = 0; np < normalPaddingSteps.length; np += 1) {
            const normalDist = CELL_HALF - (backReach + normalPaddingSteps[np])
            for (let lt = 0; lt < lateralOffsets.length; lt += 1) {
              const lateralT = lateralOffsets[lt]
              if (
                lateralT - leftReach < -CELL_HALF + 0.04 ||
                lateralT + rightReach > CELL_HALF - 0.04
              ) {
                continue
              }
              const offsetX = wallDir.nx * normalDist + wallDir.tx * lateralT
              const offsetZ = wallDir.nz * normalDist + wallDir.tz * lateralT
              const worldX = cellCx + offsetX
              const worldZ = cellCz + offsetZ

              const worldShapes = getWorldTransformForDescriptorShapes(
                shapes,
                worldX,
                worldZ,
                worldYaw,
                scale
              )
              if (!checkChairCellWallAndPilasterClearance(grid, row, col, worldShapes, 0.015)) {
                continue
              }
              if (
                !checkCellCorridorClearanceForWorldShapes(
                  grid,
                  row,
                  col,
                  worldShapes,
                  MIN_CORRIDOR_PASSAGE_WIDTH
                )
              ) {
                continue
              }
              if (overlapsPlacedProps2D(worldShapes, row, col, placedProps, null, 0.035)) {
                continue
              }

              const spillPlacement = resolveShelfSpillPlacement(
                grid,
                row,
                col,
                worldX,
                worldZ,
                worldYaw,
                scale,
                shelfMeta,
                poseFamily,
                activePose,
                frameSpec,
                shapes,
                placedProps
              )
              const primary = worldShapes[0]
              const supportType = isOverturned
                ? activePose === 'wall_supported_fall'
                  ? 'wall'
                  : 'floor'
                : activePose === 'leaning_left' || activePose === 'leaning_right'
                  ? 'wall_lean'
                  : 'wall'

              const descriptor = buildStorageShelfDescriptorObject({
                id,
                row,
                col,
                wallSide: wallDir.name,
                offsetX,
                offsetZ,
                worldYaw,
                scale,
                shelfMeta,
                poseFamily,
                activePose,
                detachedPlatformPlacement,
                spillPlacement,
                supportType,
                shapes,
              })
              return {
                descriptor,
                worldX,
                worldZ,
                boundHalfX: (primary.maxX - primary.minX) * 0.5 + 0.08,
                boundHalfZ: (primary.maxZ - primary.minZ) * 0.5 + 0.08,
                worldShapes,
              }
            }
          }
        }
      }
    }
  }

  return null
}

// ---------------------------------------------------------------------------
// Procedural Industrial Barrel Metadata, Damage Bounds, Lids, Decorative Leakage & Placement
// ---------------------------------------------------------------------------

const BARREL_VERTICAL_LAYOUTS = Object.freeze([
  { id: 'upright_wall', weight: 34 },
  { id: 'upside_down', weight: 16 },
  { id: 'corner_supported', weight: 16 },
  { id: 'leaning_wall', weight: 19 },
  { id: 'angled_corner_lean', weight: 15 },
])

const BARREL_OVERTURNED_POSES = Object.freeze([
  { id: 'horizontal_parallel_wall', weight: 23 },
  { id: 'horizontal_angled', weight: 18 },
  { id: 'horizontal_diagonal', weight: 15 },
  { id: 'corner_wedged_fallen', weight: 14 },
  { id: 'partially_overturned_wall', weight: 16 },
  { id: 'distorted_resting', weight: 14 },
])

const BARREL_OVERTURNED_FALLBACKS = Object.freeze([
  'horizontal_parallel_wall',
  'horizontal_angled',
  'distorted_resting',
  'partially_overturned_wall',
  'horizontal_diagonal',
])

const BARREL_DAMAGE_PRESETS = Object.freeze([
  { id: 'minor_dents_worn', weight: 20 },
  { id: 'deep_impact_dent', weight: 15 },
  { id: 'crushed_side_panel', weight: 14 },
  { id: 'severely_crushed', weight: 11 },
  { id: 'bent_rim_warped', weight: 12 },
  { id: 'corroded_base', weight: 10 },
  { id: 'burnt_blackened', weight: 9 },
  { id: 'soot_scorched', weight: 9 },
])

const BARREL_LID_STATES = Object.freeze([
  { id: 'sealed_intact', weight: 24 },
  { id: 'sealed_dented', weight: 18 },
  { id: 'partially_open_pried', weight: 18 },
  { id: 'missing_open_top', weight: 16 },
  { id: 'detached_lid_nearby', weight: 14 },
  { id: 'loose_crooked_lid', weight: 10 },
])

const BARREL_FINISH_PRESETS = Object.freeze([
  { id: 'faded_ochre_hazard', weight: 20 },
  { id: 'industrial_slate', weight: 20 },
  { id: 'oxidized_olive', weight: 18 },
  { id: 'rust_iron_raw', weight: 16 },
  { id: 'charred_soot_black', weight: 11 },
  { id: 'striped_warning_band', weight: 15 },
])

const BARREL_OPEN_CONTENT_STATES = Object.freeze([
  { id: 'empty_dark_interior', weight: 38 },
  { id: 'dark_sludge_residue', weight: 34 },
  { id: 'industrial_scrap_parts', weight: 28 },
])

const BARREL_ACTIVE_LEAKAGE_PRESETS = Object.freeze([
  { id: 'seep', weight: 30 },
  { id: 'ooze', weight: 28 },
  { id: 'pool', weight: 24 },
  { id: 'spread', weight: 18 },
])

function isIndustrialBarrelEligibleAsHost(desc) {
  if (!desc || desc.type !== PROP_TYPES.INDUSTRIAL_BARREL) return false
  if (desc.isOverturned || desc.poseFamily === 'overturned') return false
  if (
    desc.layoutMode === 'upside_down' ||
    desc.layoutMode === 'leaning_wall' ||
    desc.layoutMode === 'angled_corner_lean'
  ) {
    return false
  }
  if (desc.supportType === 'partial' || desc.supportType === 'leaning') {
    return false
  }
  if (
    desc.damagePreset === 'severely_crushed' ||
    desc.damagePreset === 'crushed_side_panel'
  ) {
    return false
  }
  return true
}

function getBarrelBaseDimensionsForDamage(damagePreset = 'minor_dents_worn') {
  switch (damagePreset) {
    case 'deep_impact_dent':
      return { halfX: 0.32, halfZ: 0.32, height: 0.896 }
    case 'crushed_side_panel':
      return { halfX: 0.312, halfZ: 0.339, height: 0.896 }
    case 'severely_crushed':
      return { halfX: 0.289, halfZ: 0.358, height: 0.876 }
    case 'bent_rim_warped':
      return { halfX: 0.333, halfZ: 0.324, height: 0.902 }
    case 'corroded_base':
      return { halfX: 0.322, halfZ: 0.322, height: 0.896 }
    case 'burnt_blackened':
      return { halfX: 0.326, halfZ: 0.323, height: 0.896 }
    case 'soot_scorched':
      return { halfX: 0.325, halfZ: 0.322, height: 0.896 }
    case 'minor_dents_worn':
    default:
      return { halfX: 0.32, halfZ: 0.32, height: 0.896 }
  }
}

function resolveIndustrialBarrelMetadata(rng) {
  const isOverturned = rng() < 0.38
  const poseFamily = isOverturned ? 'overturned' : 'vertical'
  const preferredLayout = pickWeightedEntry(rng, BARREL_VERTICAL_LAYOUTS).id
  let fallenPose = pickWeightedEntry(rng, BARREL_OVERTURNED_POSES).id
  let damagePreset = pickWeightedEntry(rng, BARREL_DAMAGE_PRESETS).id

  if (isOverturned && fallenPose === 'distorted_resting' && damagePreset === 'minor_dents_worn') {
    const roll = rng()
    damagePreset =
      roll < 0.35
        ? 'crushed_side_panel'
        : roll < 0.7
          ? 'severely_crushed'
          : 'bent_rim_warped'
  }
  if (
    isOverturned &&
    (damagePreset === 'severely_crushed' || damagePreset === 'crushed_side_panel') &&
    rng() < 0.22
  ) {
    fallenPose = 'distorted_resting'
  }

  let lidState = pickWeightedEntry(rng, BARREL_LID_STATES).id
  if (
    (damagePreset === 'severely_crushed' ||
      damagePreset === 'bent_rim_warped' ||
      damagePreset === 'crushed_side_panel') &&
    lidState === 'sealed_intact' &&
    rng() < 0.72
  ) {
    const r = rng()
    lidState = r < 0.48 ? 'sealed_dented' : r < 0.78 ? 'partially_open_pried' : 'detached_lid_nearby'
  }

  let finishPreset = pickWeightedEntry(rng, BARREL_FINISH_PRESETS).id
  if (damagePreset === 'burnt_blackened' && rng() < 0.55) {
    finishPreset = 'charred_soot_black'
  } else if (damagePreset === 'corroded_base' && rng() < 0.35) {
    finishPreset = 'rust_iron_raw'
  }

  const contentRoll = pickWeightedEntry(rng, BARREL_OPEN_CONTENT_STATES).id
  const leakRoll = rng()
  const leakPresetCandidate = pickWeightedEntry(rng, BARREL_ACTIVE_LEAKAGE_PRESETS).id

  const turnSign = rng() < 0.5 ? -1 : 1
  const jitterNorm = (rng() - 0.5) * 2
  const detachedModeRoll = rng()
  const detachedSideSign = rng() < 0.5 ? -1 : 1
  const diagBuckets = [0.56, 0.74]
  const skewYawDiag = turnSign * diagBuckets[Math.floor(rng() * diagBuckets.length)]
  const skewYawSmall = turnSign * 0.34
  const skewYawDistorted = turnSign * 0.24
  const barrelTint = Math.round((0.88 + rng() * 0.2) * 1000) / 1000
  const pryAngle = Math.round((0.42 + rng() * 0.48) * 1000) / 1000

  return {
    poseFamily,
    isOverturned,
    preferredLayout,
    fallenPose,
    damagePreset,
    lidState,
    finishPreset,
    contentRoll,
    leakRoll,
    leakPresetCandidate,
    turnSign,
    jitterNorm,
    detachedModeRoll,
    detachedSideSign,
    skewYawDiag,
    skewYawSmall,
    skewYawDistorted,
    barrelTint,
    pryAngle,
  }
}

function resolveEffectiveBarrelLidAndContent(barrelMeta, poseFamily, activePose, hasDetachedSpace) {
  let lidState = barrelMeta.lidState
  const isOverturned = poseFamily === 'overturned'
  // Loose crooked lid only stays plausible on upright or mildly leaning vertical drums
  if ((isOverturned || activePose === 'upside_down') && lidState === 'loose_crooked_lid') {
    lidState = hasDetachedSpace ? 'detached_lid_nearby' : 'partially_open_pried'
  }
  if (lidState === 'detached_lid_nearby' && !hasDetachedSpace) {
    lidState = 'missing_open_top'
  }
  const isSealed = lidState === 'sealed_intact' || lidState === 'sealed_dented'
  const contentState = isSealed ? 'sealed' : barrelMeta.contentRoll
  return { lidState, contentState, isSealed }
}

function getBarrelShellSpec(barrelMeta, poseFamily, activePose) {
  const base = getBarrelBaseDimensionsForDamage(barrelMeta.damagePreset)

  if (poseFamily !== 'overturned') {
    if (activePose === 'leaning_wall') {
      return {
        halfW: base.halfX + 0.004,
        halfD: base.halfZ * 0.972 + base.height * 0.105 + 0.006,
        height: base.height * 0.972 + base.halfZ * 0.48,
        yaw: 0,
      }
    }
    if (activePose === 'angled_corner_lean') {
      return {
        halfW: base.halfX + base.height * 0.036 + 0.006,
        halfD: base.halfZ * 0.968 + base.height * 0.115 + 0.006,
        height: base.height * 0.968 + base.halfZ * 0.52,
        yaw: 0,
      }
    }
    // upright_wall, upside_down, corner_supported
    return {
      halfW: base.halfX + 0.004,
      halfD: base.halfZ + 0.004,
      height: base.height + 0.004,
      yaw: 0,
    }
  }

  switch (activePose) {
    case 'horizontal_parallel_wall':
    case 'corner_wedged_fallen':
      return {
        halfW: base.height * 0.5 + 0.006,
        halfD: base.halfZ + 0.004,
        height: base.halfX * 2 + 0.006,
        yaw: 0,
      }
    case 'horizontal_angled':
      return {
        halfW: base.height * 0.5 + 0.006,
        halfD: base.halfZ + 0.004,
        height: base.halfX * 2 + 0.006,
        yaw: barrelMeta.skewYawSmall,
      }
    case 'horizontal_diagonal':
      return {
        halfW: base.height * 0.5 + 0.006,
        halfD: base.halfZ + 0.004,
        height: base.halfX * 2 + 0.006,
        yaw: barrelMeta.skewYawDiag,
      }
    case 'partially_overturned_wall':
      return {
        halfW: base.halfX + 0.004,
        halfD: base.height * 0.412 + base.halfZ * 0.578 + 0.006,
        height: base.height * 0.578 + base.halfZ * 1.56,
        yaw: 0,
      }
    case 'distorted_resting':
      return {
        halfW: base.height * 0.5 + base.halfX * 0.12 + 0.008,
        halfD: base.halfZ + base.halfX * 0.06 + 0.008,
        height: base.halfX * 2 + 0.095,
        yaw: barrelMeta.skewYawDistorted,
      }
    default:
      return {
        halfW: base.height * 0.5 + 0.006,
        halfD: base.halfZ + 0.004,
        height: base.halfX * 2 + 0.006,
        yaw: 0,
      }
  }
}

function buildIndustrialBarrelColliderShapes(barrelMeta, poseFamily, activePose, includeDetached = true) {
  const shellSpec = getBarrelShellSpec(barrelMeta, poseFamily, activePose)
  const shapes = [
    {
      kind: 'obb',
      x: 0,
      z: 0,
      halfW: Math.round(shellSpec.halfW * 10000) / 10000,
      halfD: Math.round(shellSpec.halfD * 10000) / 10000,
      yaw: Math.round((shellSpec.yaw || 0) * 10000) / 10000,
      height: Math.round(shellSpec.height * 1000) / 1000,
      blocksVision: false,
      partRole: 'shell',
    },
  ]

  // Keep detached lids outside gameplay collision; validate them against walls, pilasters, and neighboring props only.
  const validationShapes = [shapes[0]]
  let detachedLidPlacement = null
  const wantsDetached =
    includeDetached &&
    (barrelMeta.lidState === 'detached_lid_nearby' ||
      ((poseFamily === 'overturned' || activePose === 'upside_down') &&
        barrelMeta.lidState === 'loose_crooked_lid'))

  if (wantsDetached) {
    const isOverturned = poseFamily === 'overturned'
    const sideSign = barrelMeta.detachedSideSign >= 0 ? 1 : -1
    const canLean =
      !isOverturned &&
      activePose !== 'leaning_wall' &&
      activePose !== 'angled_corner_lean' &&
      barrelMeta.detachedModeRoll < 0.34

    if (canLean) {
      const lx = sideSign * (shellSpec.halfW + 0.092)
      const lz = 0.04
      detachedLidPlacement = {
        mode: 'leaning_shell',
        sideSign,
        lx: Math.round(lx * 10000) / 10000,
        lz: Math.round(lz * 10000) / 10000,
        yaw: 0,
      }
      validationShapes.push({
        kind: 'obb',
        x: detachedLidPlacement.lx,
        z: detachedLidPlacement.lz,
        halfW: 0.078,
        halfD: 0.312,
        yaw: 0,
        height: 0.61,
        blocksVision: false,
        partRole: 'detached_lid_probe',
      })
    } else {
      // Grounded flat lid placed near the barrel's mouth or front flank
      let lx
      let lz
      if (
        isOverturned &&
        (activePose === 'horizontal_parallel_wall' ||
          activePose === 'horizontal_angled' ||
          activePose === 'horizontal_diagonal' ||
          activePose === 'corner_wedged_fallen' ||
          activePose === 'distorted_resting')
      ) {
        const mouthDirX = barrelMeta.turnSign >= 0 ? -1 : 1
        const yaw = shellSpec.yaw || 0
        const cosY = Math.cos(yaw)
        const sinY = Math.sin(yaw)
        const dist = shellSpec.halfW + 0.34
        lx = mouthDirX * cosY * dist
        lz = -mouthDirX * sinY * dist + 0.06
      } else if (activePose === 'partially_overturned_wall') {
        lx = sideSign * (shellSpec.halfW + 0.34)
        lz = 0.12
      } else {
        lx = sideSign * 0.24
        lz = shellSpec.halfD + 0.34
      }
      detachedLidPlacement = {
        mode: 'floor_flat',
        sideSign,
        lx: Math.round(lx * 10000) / 10000,
        lz: Math.round(lz * 10000) / 10000,
        yaw: Math.round(barrelMeta.jitterNorm * 0.85 * 10000) / 10000,
      }
      validationShapes.push({
        kind: 'circle',
        x: detachedLidPlacement.lx,
        z: detachedLidPlacement.lz,
        radius: 0.31,
        height: 0.036,
        blocksVision: false,
        partRole: 'detached_lid_probe',
      })
    }
  }

  return { shapes, validationShapes, detachedLidPlacement, shellSpec }
}

function resolveBarrelLeakPlacement(
  grid,
  row,
  col,
  worldX,
  worldZ,
  worldYaw,
  scale,
  barrelMeta,
  poseFamily,
  activePose,
  lidState,
  shellSpec
) {
  const isOverturned = poseFamily === 'overturned'
  const isOpen =
    lidState === 'missing_open_top' ||
    lidState === 'detached_lid_nearby' ||
    lidState === 'partially_open_pried' ||
    lidState === 'loose_crooked_lid'
  const hasBreachedShell =
    barrelMeta.damagePreset === 'corroded_base' ||
    barrelMeta.damagePreset === 'severely_crushed' ||
    barrelMeta.damagePreset === 'crushed_side_panel' ||
    barrelMeta.damagePreset === 'deep_impact_dent' ||
    barrelMeta.damagePreset === 'bent_rim_warped'

  // Never emit liquid from an intact sealed drum with no plausible leak point
  if (!isOpen && !hasBreachedShell) {
    return { preset: 'none', lx: 0, lz: 0, yaw: 0 }
  }

  // Natural probability of leakage depends on orientation, lid state, and damage
  let leakProb = 0.35
  if (isOverturned && isOpen) leakProb = 0.78
  else if (activePose === 'upside_down' && isOpen) leakProb = 0.76
  else if (barrelMeta.damagePreset === 'corroded_base') leakProb = 0.72
  else if (isOverturned && hasBreachedShell) leakProb = 0.58
  else if (hasBreachedShell) leakProb = 0.48
  else if (isOpen && (activePose === 'leaning_wall' || activePose === 'angled_corner_lean')) leakProb = 0.52

  if (barrelMeta.leakRoll > leakProb) {
    return { preset: 'none', lx: 0, lz: 0, yaw: 0 }
  }

  let preset = barrelMeta.leakPresetCandidate
  // Upright base leaks stay restrained (seep/ooze/pool) unless severely crushed/open-overturned
  if (!isOverturned && activePose !== 'upside_down' && preset === 'spread') {
    preset = barrelMeta.damagePreset === 'corroded_base' ? 'pool' : 'ooze'
  }

  const radiusByPreset = {
    seep: 0.2,
    ooze: 0.26,
    pool: 0.34,
    spread: 0.42,
  }
  const leakRadius = radiusByPreset[preset] || 0.24
  const sideSign = barrelMeta.turnSign >= 0 ? 1 : -1

  // Build physically plausible floor anchor candidates relative to opening / corroded seam
  const candidates = []
  if (
    isOverturned &&
    (activePose === 'horizontal_parallel_wall' ||
      activePose === 'horizontal_angled' ||
      activePose === 'horizontal_diagonal' ||
      activePose === 'corner_wedged_fallen' ||
      activePose === 'distorted_resting')
  ) {
    const mouthDirX = barrelMeta.turnSign >= 0 ? -1 : 1
    const yaw = shellSpec.yaw || 0
    const cosY = Math.cos(yaw)
    const sinY = Math.sin(yaw)
    const mouthDist = shellSpec.halfW + 0.08
    const mx = mouthDirX * cosY * mouthDist
    const mz = -mouthDirX * sinY * mouthDist
    const mouthYaw = Math.atan2(mx, mz)
    if (isOpen) {
      candidates.push({ lx: mx, lz: mz, yaw: mouthYaw })
      candidates.push({ lx: mx * 0.72, lz: mz * 0.72 + 0.14, yaw: mouthYaw + 0.35 })
    }
    candidates.push({ lx: 0, lz: shellSpec.halfD * 0.65, yaw: barrelMeta.jitterNorm * 0.5 })
  } else if (activePose === 'partially_overturned_wall') {
    candidates.push({ lx: sideSign * (shellSpec.halfW * 0.7), lz: 0.05, yaw: sideSign * 0.8 })
    candidates.push({ lx: 0, lz: shellSpec.halfD * 0.55, yaw: 0.2 })
  } else if (activePose === 'upside_down') {
    candidates.push({ lx: sideSign * 0.08, lz: 0.14, yaw: barrelMeta.jitterNorm * 0.8 })
    candidates.push({ lx: 0, lz: 0.1, yaw: 0 })
  } else {
    // Vertical / leaning seam or base seep emerging on the open room side (+Z)
    candidates.push({ lx: sideSign * 0.1, lz: shellSpec.halfD * 0.72, yaw: barrelMeta.jitterNorm * 0.6 })
    candidates.push({ lx: -sideSign * 0.12, lz: shellSpec.halfD * 0.68, yaw: -barrelMeta.jitterNorm * 0.6 })
    candidates.push({ lx: sideSign * (shellSpec.halfW * 0.78), lz: 0.08, yaw: sideSign * 1.1 })
  }

  for (let i = 0; i < candidates.length; i += 1) {
    const cand = candidates[i]
    const probeLocal = [{ kind: 'circle', x: cand.lx, z: cand.lz, radius: leakRadius }]
    const probeWorld = getWorldTransformForDescriptorShapes(
      probeLocal,
      worldX,
      worldZ,
      worldYaw,
      scale
    )
    if (!checkChairCellWallAndPilasterClearance(grid, row, col, probeWorld, 0.02)) {
      continue
    }
    return {
      preset,
      lx: Math.round(cand.lx * 10000) / 10000,
      lz: Math.round(cand.lz * 10000) / 10000,
      yaw: Math.round(cand.yaw * 10000) / 10000,
    }
  }

  // Try downsizing to a tight 'seep' if a wide 'spread'/'pool' clipped a wall
  if (preset !== 'seep' && candidates.length > 0) {
    const c0 = candidates[0]
    const probeWorld = getWorldTransformForDescriptorShapes(
      [{ kind: 'circle', x: c0.lx * 0.65, z: c0.lz * 0.65, radius: 0.18 }],
      worldX,
      worldZ,
      worldYaw,
      scale
    )
    if (checkChairCellWallAndPilasterClearance(grid, row, col, probeWorld, 0.02)) {
      return {
        preset: 'seep',
        lx: Math.round(c0.lx * 0.65 * 10000) / 10000,
        lz: Math.round(c0.lz * 0.65 * 10000) / 10000,
        yaw: Math.round(c0.yaw * 10000) / 10000,
      }
    }
  }

  return { preset: 'none', lx: 0, lz: 0, yaw: 0 }
}

function buildIndustrialBarrelDescriptorObject({
  id,
  row,
  col,
  wallSide,
  offsetX,
  offsetZ,
  worldYaw,
  scale,
  barrelMeta,
  poseFamily,
  activePose,
  lidState,
  contentState,
  detachedLidPlacement,
  leakPlacement,
  supportType,
  shapes,
}) {
  const isOverturned = poseFamily === 'overturned'
  return {
    id,
    type: PROP_TYPES.INDUSTRIAL_BARREL,
    row,
    col,
    wallSide,
    wallMounted: false,
    offsetX: Math.round(offsetX * 10000) / 10000,
    offsetZ: Math.round(offsetZ * 10000) / 10000,
    rotationYaw: Math.round(worldYaw * 10000) / 10000,
    scale: Math.round(scale * 10000) / 10000,
    poseFamily,
    isOverturned,
    layoutMode: activePose,
    ...(isOverturned ? { fallenPose: activePose } : null),
    damagePreset: barrelMeta.damagePreset,
    lidState,
    finishPreset: barrelMeta.finishPreset,
    contentState,
    leakagePreset: leakPlacement?.preset || 'none',
    leakPlacement,
    detachedLidPlacement,
    barrelTint: barrelMeta.barrelTint,
    turnSign: barrelMeta.turnSign,
    skewYawSmall: barrelMeta.skewYawSmall,
    skewYawDiag: barrelMeta.skewYawDiag,
    skewYawDistorted: barrelMeta.skewYawDistorted,
    pryAngle: barrelMeta.pryAngle,
    supportType,
    height: shapes[0]?.height ?? (isOverturned ? 0.67 : 0.9),
    blocksVision: false,
    shapes,
  }
}

function tryBuildCornerIndustrialBarrelPlacement(
  grid,
  row,
  col,
  wallNeighbors,
  barrelMeta,
  poseFamily,
  activePose,
  rng,
  placedProps,
  id
) {
  const cornerPairs = findPerpendicularWallPairs(wallNeighbors)
  if (cornerPairs.length === 0) return null

  const spec = PROP_PLACEMENT_SPECS[PROP_TYPES.INDUSTRIAL_BARREL]
  const scale = spec.scaleMin + rng() * (spec.scaleMax - spec.scaleMin)
  const cellCx = col * CELL_SIZE
  const cellCz = row * CELL_SIZE
  const orderedPairs = shuffleWithRng(cornerPairs, rng)
  const detachAttempts =
    barrelMeta.lidState === 'detached_lid_nearby' ||
    ((poseFamily === 'overturned' || activePose === 'upside_down') &&
      barrelMeta.lidState === 'loose_crooked_lid')
      ? [true, false]
      : [false]

  for (let cp = 0; cp < orderedPairs.length; cp += 1) {
    const [wallA, wallB] = orderedPairs[cp]
    const cnx = wallA.nx + wallB.nx
    const cnz = wallA.nz + wallB.nz
    const invDiag = Math.SQRT1_2
    const inX = -cnx * invDiag
    const inZ = -cnz * invDiag
    const cornerX = cellCx + cnx * CELL_HALF
    const cornerZ = cellCz + cnz * CELL_HALF
    const worldYaw = Math.atan2(-cnx, -cnz) + barrelMeta.jitterNorm * 0.08

    const distSteps =
      activePose === 'corner_wedged_fallen'
        ? [0.68, 0.78, 0.88, 0.98]
        : activePose === 'angled_corner_lean'
          ? [0.58, 0.66, 0.76, 0.86]
          : [0.52, 0.62, 0.72, 0.82]

    for (let da = 0; da < detachAttempts.length; da += 1) {
      const { shapes, validationShapes, detachedLidPlacement, shellSpec } =
        buildIndustrialBarrelColliderShapes(barrelMeta, poseFamily, activePose, detachAttempts[da])
      for (let dIdx = 0; dIdx < distSteps.length; dIdx += 1) {
        const dist = distSteps[dIdx] * scale
        const worldX = cornerX + inX * dist
        const worldZ = cornerZ + inZ * dist
        const validationWorldShapes = getWorldTransformForDescriptorShapes(
          validationShapes,
          worldX,
          worldZ,
          worldYaw,
          scale
        )
        const worldShapes = [validationWorldShapes[0]]
        if (!checkChairCellWallAndPilasterClearance(grid, row, col, validationWorldShapes, 0.015)) {
          continue
        }
        if (
          !checkCellCorridorClearanceForWorldShapes(
            grid,
            row,
            col,
            worldShapes,
            MIN_CORRIDOR_PASSAGE_WIDTH
          )
        ) {
          continue
        }
        if (overlapsPlacedProps2D(validationWorldShapes, row, col, placedProps, null, 0.035)) {
          continue
        }

        const { lidState, contentState } = resolveEffectiveBarrelLidAndContent(
          barrelMeta,
          poseFamily,
          activePose,
          Boolean(detachedLidPlacement)
        )
        const leakPlacement = resolveBarrelLeakPlacement(
          grid,
          row,
          col,
          worldX,
          worldZ,
          worldYaw,
          scale,
          barrelMeta,
          poseFamily,
          activePose,
          lidState,
          shellSpec
        )
        const primary = worldShapes[0]
        const supportType =
          activePose === 'angled_corner_lean'
            ? 'leaning'
            : activePose === 'corner_wedged_fallen'
              ? 'wall_corner'
              : 'corner'

        const descriptor = buildIndustrialBarrelDescriptorObject({
          id,
          row,
          col,
          wallSide: wallA.name,
          offsetX: worldX - cellCx,
          offsetZ: worldZ - cellCz,
          worldYaw,
          scale,
          barrelMeta,
          poseFamily,
          activePose,
          lidState,
          contentState,
          detachedLidPlacement,
          leakPlacement,
          supportType,
          shapes,
        })
        return {
          descriptor,
          worldX,
          worldZ,
          boundHalfX: (primary.maxX - primary.minX) * 0.5 + 0.06,
          boundHalfZ: (primary.maxZ - primary.minZ) * 0.5 + 0.06,
          worldShapes,
        }
      }
    }
  }

  return null
}

function tryBuildIndustrialBarrelPlacement(
  grid,
  row,
  col,
  wallNeighbors,
  rng,
  placedProps,
  id
) {
  const barrelMeta = resolveIndustrialBarrelMetadata(rng)
  const spec = PROP_PLACEMENT_SPECS[PROP_TYPES.INDUSTRIAL_BARREL]
  const orderedWalls = shuffleWithRng(wallNeighbors, rng)
  const cellCx = col * CELL_SIZE
  const cellCz = row * CELL_SIZE

  const attemptOrder = []
  if (barrelMeta.isOverturned) {
    attemptOrder.push({ family: 'overturned', pose: barrelMeta.fallenPose })
    for (let i = 0; i < BARREL_OVERTURNED_FALLBACKS.length; i += 1) {
      const fb = BARREL_OVERTURNED_FALLBACKS[i]
      if (fb !== barrelMeta.fallenPose) {
        attemptOrder.push({ family: 'overturned', pose: fb })
      }
    }
    attemptOrder.push({ family: 'vertical', pose: 'upright_wall' })
  } else {
    attemptOrder.push({ family: 'vertical', pose: barrelMeta.preferredLayout })
    if (barrelMeta.preferredLayout !== 'upright_wall') {
      attemptOrder.push({ family: 'vertical', pose: 'upright_wall' })
    }
  }

  const detachOrder =
    barrelMeta.lidState === 'detached_lid_nearby' ||
    barrelMeta.lidState === 'loose_crooked_lid'
      ? [true, false]
      : [false]

  for (let aIdx = 0; aIdx < attemptOrder.length; aIdx += 1) {
    const { family: poseFamily, pose: activePose } = attemptOrder[aIdx]

    // Corner-specific layouts try dedicated corner placement first
    if (
      activePose === 'corner_supported' ||
      activePose === 'angled_corner_lean' ||
      activePose === 'corner_wedged_fallen'
    ) {
      const cornerRes = tryBuildCornerIndustrialBarrelPlacement(
        grid,
        row,
        col,
        wallNeighbors,
        barrelMeta,
        poseFamily,
        activePose,
        rng,
        placedProps,
        id
      )
      if (cornerRes) return cornerRes
      // Corner-only poses require a real corner; fall through to next pose in attemptOrder
      continue
    }

    const scale = spec.scaleMin + rng() * (spec.scaleMax - spec.scaleMin)
    const isOverturned = poseFamily === 'overturned'

    for (let wIdx = 0; wIdx < orderedWalls.length; wIdx += 1) {
      const wall = orderedWalls[wIdx]
      const tangX = -wall.nz
      const tangZ = wall.nx

      let worldYaw
      if (!isOverturned && (activePose === 'upright_wall' || activePose === 'upside_down')) {
        // Spin upright/upside-down barrels freely so dents/finishes face varied camera angles
        worldYaw = wall.yaw + barrelMeta.jitterNorm * Math.PI
      } else if (activePose === 'leaning_wall' || activePose === 'partially_overturned_wall') {
        worldYaw = wall.yaw + barrelMeta.jitterNorm * 0.06
      } else {
        worldYaw = wall.yaw + barrelMeta.jitterNorm * 0.08
      }

      const maxSlide = Math.max(0.24, CELL_HALF - PILASTER_SEGMENT_INSET - 0.36 * scale)
      const slideSteps = [
        (rng() - 0.5) * 2 * maxSlide * 0.6,
        0,
        maxSlide * 0.5,
        -maxSlide * 0.5,
        maxSlide * 0.85,
        -maxSlide * 0.85,
      ]

      for (let da = 0; da < detachOrder.length; da += 1) {
        const { shapes, validationShapes, detachedLidPlacement, shellSpec } =
          buildIndustrialBarrelColliderShapes(barrelMeta, poseFamily, activePose, detachOrder[da])

        const baseGap =
          activePose === 'leaning_wall' || activePose === 'partially_overturned_wall'
            ? 0.02
            : 0.035
        const extraWallOffsets =
          activePose === 'leaning_wall' || activePose === 'partially_overturned_wall'
            ? [0, 0.03]
            : [0, 0.06, 0.14]

        for (let so = 0; so < slideSteps.length; so += 1) {
          const slide = slideSteps[so]
          for (let eo = 0; eo < extraWallOffsets.length; eo += 1) {
            // Project OBB rotated by local shellSpec.yaw onto wall normal to hug wall without intersecting
            const absCos = Math.abs(Math.cos(shellSpec.yaw || 0))
            const absSin = Math.abs(Math.sin(shellSpec.yaw || 0))
            const projDepth = shellSpec.halfD * absCos + shellSpec.halfW * absSin
            const wallInset = (projDepth + baseGap + extraWallOffsets[eo]) * scale
            const distFromCenter = CELL_HALF - wallInset

            const worldX = cellCx + wall.nx * distFromCenter + tangX * slide
            const worldZ = cellCz + wall.nz * distFromCenter + tangZ * slide
            const validationWorldShapes = getWorldTransformForDescriptorShapes(
              validationShapes,
              worldX,
              worldZ,
              worldYaw,
              scale
            )
            const worldShapes = [validationWorldShapes[0]]

            if (
              !checkChairCellWallAndPilasterClearance(
                grid,
                row,
                col,
                validationWorldShapes,
                0.015
              )
            ) {
              continue
            }
            if (
              !checkCellCorridorClearanceForWorldShapes(
                grid,
                row,
                col,
                worldShapes,
                MIN_CORRIDOR_PASSAGE_WIDTH
              )
            ) {
              continue
            }
            if (overlapsPlacedProps2D(validationWorldShapes, row, col, placedProps, null, 0.035)) {
              continue
            }

            const { lidState, contentState } = resolveEffectiveBarrelLidAndContent(
              barrelMeta,
              poseFamily,
              activePose,
              Boolean(detachedLidPlacement)
            )
            const leakPlacement = resolveBarrelLeakPlacement(
              grid,
              row,
              col,
              worldX,
              worldZ,
              worldYaw,
              scale,
              barrelMeta,
              poseFamily,
              activePose,
              lidState,
              shellSpec
            )
            const primary = worldShapes[0]
            const supportType =
              activePose === 'leaning_wall'
                ? 'leaning'
                : activePose === 'partially_overturned_wall'
                  ? 'partial'
                  : 'wall'

            const descriptor = buildIndustrialBarrelDescriptorObject({
              id,
              row,
              col,
              wallSide: wall.name,
              offsetX: worldX - cellCx,
              offsetZ: worldZ - cellCz,
              worldYaw,
              scale,
              barrelMeta,
              poseFamily,
              activePose,
              lidState,
              contentState,
              detachedLidPlacement,
              leakPlacement,
              supportType,
              shapes,
            })
            return {
              descriptor,
              worldX,
              worldZ,
              boundHalfX: (primary.maxX - primary.minX) * 0.5 + 0.06,
              boundHalfZ: (primary.maxZ - primary.minZ) * 0.5 + 0.06,
              worldShapes,
            }
          }
        }
      }
    }
  }

  return null
}

// ===========================================================================
// PROCEDURAL WOODEN CRATE SYSTEM (canonical `wooden_crate` identity)
// ===========================================================================

const WOODEN_CRATE_DAMAGE_PRESETS = Object.freeze([
  { id: 'intact_industrial', weight: 16 },
  { id: 'worn_weathered', weight: 15 },
  { id: 'cracked_panels', weight: 14 },
  { id: 'broken_missing_planks', weight: 14 },
  { id: 'split_separated_boards', weight: 12 },
  { id: 'crushed_corner_frame', weight: 11 },
  { id: 'partially_collapsed', weight: 10 },
  { id: 'severely_broken', weight: 8 },
])

const WOODEN_CRATE_LID_STATES = Object.freeze([
  { id: 'sealed_closed', weight: 20 },
  { id: 'slightly_open_ajar', weight: 18 },
  { id: 'partially_open_shifted', weight: 18 },
  { id: 'fully_open_missing', weight: 16 },
  { id: 'broken_split_lid', weight: 14 },
  { id: 'detached_lid_nearby', weight: 14 },
])

const WOODEN_CRATE_LAYOUT_MODES = Object.freeze([
  // Upright (4)
  { id: 'wall_backed', family: 'upright', weight: 20 },
  { id: 'angled_wall', family: 'upright', weight: 14 },
  { id: 'rotated_sideways', family: 'upright', weight: 12 },
  { id: 'corner_supported', family: 'upright', weight: 12 },
  // Leaning (3)
  { id: 'tilted_wall', family: 'leaning', weight: 10 },
  { id: 'corner_wedged_tilt', family: 'leaning', weight: 8 },
  { id: 'prop_supported_lean', family: 'leaning', weight: 7 },
  // Overturned (3)
  { id: 'lying_on_side', family: 'overturned', weight: 7 },
  { id: 'upside_down', family: 'overturned', weight: 5 },
  { id: 'overturned_collapsed', family: 'overturned', weight: 5 },
])

const WOODEN_CRATE_CONTENT_DENSITIES = Object.freeze([
  { id: 'empty', weight: 18 },
  { id: 'partially_filled', weight: 32 },
  { id: 'heavily_filled', weight: 32 },
  { id: 'overflowing', weight: 18 },
])

const WOODEN_CRATE_CONTENT_THEMES = Object.freeze([
  { id: 'tools_parts', weight: 22 },
  { id: 'metal_components', weight: 20 },
  { id: 'cables_maintenance', weight: 20 },
  { id: 'archive_materials', weight: 18 },
  { id: 'mixed_abandoned', weight: 20 },
])

const WOODEN_CRATE_SPILL_ARRANGEMENTS = Object.freeze([
  { id: 'none', weight: 26 },
  { id: 'upper_drop_scatter', weight: 16 },
  { id: 'floor_boxes_equipment', weight: 16 },
  { id: 'scattered_tools_docs', weight: 15 },
  { id: 'collapsed_pile_beside', weight: 14 },
  { id: 'dense_overflow_spill', weight: 13 },
])

const WOODEN_CRATE_FINISH_PRESETS = Object.freeze([
  { id: 'damp_stained_timber', weight: 28 },
  { id: 'dry_splintered_pine', weight: 26 },
  { id: 'dark_oil_soaked_wood', weight: 24 },
  { id: 'aged_bleached_slats', weight: 22 },
])

const WOODEN_CRATE_OVERTURNED_FALLBACKS = Object.freeze([
  'lying_on_side',
  'upside_down',
  'overturned_collapsed',
])

const WOODEN_CRATE_DETACHED_LID_CANDIDATES = Object.freeze([
  { sideSign: 1, mode: 'floor_flat', dx: 0.44, dz: 0.24, yaw: 0.34 },
  { sideSign: -1, mode: 'floor_flat', dx: -0.44, dz: 0.24, yaw: -0.38 },
  { sideSign: 1, mode: 'floor_flat', dx: 0.14, dz: 0.52, yaw: 0.18 },
  { sideSign: -1, mode: 'floor_flat', dx: -0.14, dz: 0.52, yaw: -0.22 },
  { sideSign: 1, mode: 'leaning_crate', dx: 0.34, dz: 0.12, yaw: 0.12 },
  { sideSign: -1, mode: 'leaning_crate', dx: -0.34, dz: 0.12, yaw: -0.12 },
])

const WOODEN_CRATE_DETACHED_PLANK_CANDIDATES = Object.freeze([
  { slot: 0, dx: 0.32, dz: 0.38, yaw: 0.46 },
  { slot: 1, dx: -0.32, dz: 0.38, yaw: -0.52 },
  { slot: 2, dx: 0.42, dz: 0.06, yaw: 1.24 },
  { slot: 3, dx: -0.42, dz: 0.06, yaw: -1.18 },
  { slot: 4, dx: 0.06, dz: 0.44, yaw: 0.16 },
])

const WOODEN_CRATE_SPILL_CANDIDATES = Object.freeze([
  { dx: 0.04, dz: 0.46, yaw: 0.18 },
  { dx: 0.38, dz: 0.3, yaw: 0.52 },
  { dx: -0.38, dz: 0.3, yaw: -0.48 },
  { dx: 0.46, dz: 0.04, yaw: 1.15 },
  { dx: -0.46, dz: 0.04, yaw: -1.15 },
])

function isWoodenCrateEligibleAsHost(desc) {
  if (!desc || desc.type !== PROP_TYPES.WOODEN_CRATE) return false
  if (desc.isOverturned || desc.poseFamily !== 'upright') return false
  if (
    desc.layoutMode === 'tilted_wall' ||
    desc.layoutMode === 'corner_wedged_tilt' ||
    desc.layoutMode === 'prop_supported_lean'
  ) {
    return false
  }
  if (desc.lidState !== 'sealed_closed') return false
  if (Array.isArray(desc.detachedParts) && desc.detachedParts.length > 0) return false
  return (
    desc.damagePreset === 'intact_industrial' ||
    desc.damagePreset === 'worn_weathered' ||
    desc.damagePreset === 'cracked_panels'
  )
}

function resolveCratePanelStates(damagePreset, rng) {
  const faces = ['front', 'right', 'left', 'back']
  const states = { front: 'intact', right: 'intact', left: 'intact', back: 'intact' }
  const primarySide = rng() < 0.5 ? 'front' : rng() < 0.5 ? 'right' : 'left'
  const secondarySide = primarySide === 'front' ? (rng() < 0.5 ? 'right' : 'left') : 'front'

  switch (damagePreset) {
    case 'worn_weathered':
      states[primarySide] = 'scuffed'
      break
    case 'cracked_panels':
      states[primarySide] = 'cracked'
      states[secondarySide] = rng() < 0.6 ? 'cracked' : 'scuffed'
      break
    case 'broken_missing_planks':
      states[primarySide] = 'missing_plank'
      states[secondarySide] = rng() < 0.55 ? 'cracked' : 'intact'
      break
    case 'split_separated_boards':
      states[primarySide] = 'split_bowed'
      states[secondarySide] = 'split_bowed'
      break
    case 'crushed_corner_frame':
      states.front = 'buckled'
      states[rng() < 0.5 ? 'right' : 'left'] = 'buckled'
      break
    case 'partially_collapsed':
      states[primarySide] = 'collapsed'
      states[secondarySide] = 'missing_plank'
      break
    case 'severely_broken':
      states.front = 'collapsed'
      states[rng() < 0.5 ? 'right' : 'left'] = 'collapsed'
      states.back = 'broken_upper'
      break
    case 'intact_industrial':
    default:
      for (let i = 0; i < faces.length; i += 1) {
        states[faces[i]] = 'intact'
      }
      break
  }
  return states
}

function resolveWoodenCrateMetadata(rng) {
  const layoutEntry = pickWeightedEntry(rng, WOODEN_CRATE_LAYOUT_MODES)
  let damagePreset = pickWeightedEntry(rng, WOODEN_CRATE_DAMAGE_PRESETS).id
  let lidState = pickWeightedEntry(rng, WOODEN_CRATE_LID_STATES).id
  let contentDensity = pickWeightedEntry(rng, WOODEN_CRATE_CONTENT_DENSITIES).id
  const contentTheme = pickWeightedEntry(rng, WOODEN_CRATE_CONTENT_THEMES).id
  let spillArrangement = pickWeightedEntry(rng, WOODEN_CRATE_SPILL_ARRANGEMENTS).id
  const finishPreset = pickWeightedEntry(rng, WOODEN_CRATE_FINISH_PRESETS).id

  const poseFamily = layoutEntry.family
  const preferredLayout = layoutEntry.id
  const isOverturned = poseFamily === 'overturned'
  const turnSign = rng() < 0.5 ? -1 : 1
  const damagedCorner = turnSign >= 0 ? 'FR' : 'FL'
  const crateTint = Math.round((0.88 + rng() * 0.18) * 1000) / 1000
  const jitterNorm = (rng() - 0.5) * 2
  const angleRoll = rng()
  const lidRoll = rng()
  const spillRoll = rng()
  const detachRoll = rng()

  // Coherent structural & lid pairings
  if (preferredLayout === 'overturned_collapsed') {
    if (damagePreset !== 'partially_collapsed' && damagePreset !== 'severely_broken') {
      damagePreset = rng() < 0.55 ? 'partially_collapsed' : 'severely_broken'
    }
  }
  if (damagePreset === 'partially_collapsed' || damagePreset === 'severely_broken') {
    if (
      lidState === 'sealed_closed' ||
      lidState === 'slightly_open_ajar' ||
      lidState === 'partially_open_shifted'
    ) {
      lidState =
        lidRoll < 0.36
          ? 'broken_split_lid'
          : lidRoll < 0.7
            ? 'detached_lid_nearby'
            : 'fully_open_missing'
    }
  } else if (damagePreset === 'crushed_corner_frame' && lidState === 'sealed_closed') {
    lidState =
      lidRoll < 0.35
        ? 'slightly_open_ajar'
        : lidRoll < 0.68
          ? 'broken_split_lid'
          : 'partially_open_shifted'
  }

  // Coherent content density & spill arrangement
  if (lidState === 'sealed_closed' && (damagePreset === 'intact_industrial' || damagePreset === 'worn_weathered')) {
    if (contentDensity === 'overflowing') {
      contentDensity = 'heavily_filled'
    }
    spillArrangement = 'none'
  } else if (contentDensity === 'empty') {
    if (
      damagePreset === 'partially_collapsed' ||
      damagePreset === 'severely_broken' ||
      damagePreset === 'broken_missing_planks'
    ) {
      spillArrangement = spillRoll < 0.45 ? 'collapsed_pile_beside' : 'none'
    } else {
      spillArrangement = 'none'
    }
  } else if (contentDensity === 'overflowing' && spillArrangement === 'none') {
    spillArrangement =
      spillRoll < 0.45
        ? 'dense_overflow_spill'
        : spillRoll < 0.75
          ? 'upper_drop_scatter'
          : 'floor_boxes_equipment'
  } else if (isOverturned && spillArrangement === 'none' && lidState !== 'sealed_closed') {
    spillArrangement =
      damagePreset === 'partially_collapsed' || damagePreset === 'severely_broken'
        ? 'collapsed_pile_beside'
        : spillRoll < 0.5
          ? 'scattered_tools_docs'
          : 'floor_boxes_equipment'
  }

  const wantsDetachedPlanks =
    damagePreset === 'broken_missing_planks' ||
    damagePreset === 'split_separated_boards' ||
    damagePreset === 'partially_collapsed' ||
    damagePreset === 'severely_broken'
  const detachedPlankCount = wantsDetachedPlanks
    ? damagePreset === 'severely_broken' || damagePreset === 'partially_collapsed'
      ? detachRoll < 0.6
        ? 2
        : 1
      : detachRoll < 0.65
        ? 1
        : 0
    : 0
  const hasSplinterCluster =
    damagePreset === 'cracked_panels' ||
    damagePreset === 'broken_missing_planks' ||
    damagePreset === 'split_separated_boards' ||
    damagePreset === 'partially_collapsed' ||
    damagePreset === 'severely_broken'

  const panelStates = resolveCratePanelStates(damagePreset, rng)

  return {
    poseFamily,
    isOverturned,
    preferredLayout,
    fallenPose: isOverturned ? preferredLayout : null,
    damagePreset,
    lidState,
    contentDensity,
    contentTheme,
    spillArrangement,
    finishPreset,
    crateTint,
    turnSign,
    damagedCorner,
    jitterNorm,
    angleRoll,
    lidRoll,
    spillRoll,
    detachedPlankCount,
    hasSplinterCluster,
    panelStates,
  }
}

function sanitizeWoodenCrateLidForPose(crateMeta, poseFamily, activePose, hasDetachedLid) {
  let lidState = crateMeta.lidState
  if (
    crateMeta.damagePreset === 'partially_collapsed' ||
    crateMeta.damagePreset === 'severely_broken'
  ) {
    if (
      lidState === 'sealed_closed' ||
      lidState === 'slightly_open_ajar' ||
      lidState === 'partially_open_shifted'
    ) {
      lidState = hasDetachedLid ? 'detached_lid_nearby' : 'broken_split_lid'
    }
  }
  if (lidState === 'detached_lid_nearby' && !hasDetachedLid) {
    lidState =
      crateMeta.damagePreset === 'partially_collapsed' ||
      crateMeta.damagePreset === 'severely_broken'
        ? 'broken_split_lid'
        : 'fully_open_missing'
  }
  if (activePose === 'upside_down') {
    if (lidState === 'slightly_open_ajar' || lidState === 'partially_open_shifted') {
      lidState = hasDetachedLid ? 'detached_lid_nearby' : 'fully_open_missing'
    }
  } else if (poseFamily === 'leaning') {
    if (lidState === 'partially_open_shifted' && crateMeta.lidRoll < 0.45) {
      lidState = 'slightly_open_ajar'
    }
  }
  return lidState
}

function getWoodenCrateBaseDimensionsForDamage(damagePreset = 'intact_industrial') {
  switch (damagePreset) {
    case 'worn_weathered':
      return { minX: -0.279, maxX: 0.279, minZ: -0.279, maxZ: 0.279, height: 0.552 }
    case 'cracked_panels':
      return { minX: -0.279, maxX: 0.279, minZ: -0.279, maxZ: 0.279, height: 0.552 }
    case 'broken_missing_planks':
      return { minX: -0.279, maxX: 0.279, minZ: -0.279, maxZ: 0.281, height: 0.552 }
    case 'split_separated_boards':
      return { minX: -0.279, maxX: 0.29, minZ: -0.279, maxZ: 0.29, height: 0.552 }
    case 'crushed_corner_frame':
      return { minX: -0.279, maxX: 0.282, minZ: -0.279, maxZ: 0.28, height: 0.552 }
    case 'partially_collapsed':
      return { minX: -0.285, maxX: 0.297, minZ: -0.279, maxZ: 0.305, height: 0.552 }
    case 'severely_broken':
      return { minX: -0.279, maxX: 0.303, minZ: -0.279, maxZ: 0.308, height: 0.392 }
    case 'intact_industrial':
    default:
      return { minX: -0.279, maxX: 0.279, minZ: -0.279, maxZ: 0.279, height: 0.552 }
  }
}

function getWoodenCratePoseSpec(crateMeta, poseFamily, activePose, lidState) {
  const base = getWoodenCrateBaseDimensionsForDamage(crateMeta.damagePreset)
  const turnSign = crateMeta.turnSign >= 0 ? 1 : -1

  // Exact unrotated hull extents including any attached lid
  let minX = base.minX
  let maxX = base.maxX
  let minZ = base.minZ
  let maxZ = base.maxZ
  let maxY = base.height

  if (lidState === 'sealed_closed') {
    maxY = Math.max(maxY, 0.565)
  } else if (lidState === 'slightly_open_ajar') {
    maxY = Math.max(maxY, 0.635)
  } else if (lidState === 'partially_open_shifted') {
    if (turnSign >= 0) {
      maxX = Math.max(maxX, 0.383)
    } else {
      minX = Math.min(minX, -0.383)
    }
    minZ = Math.min(minZ, -0.323)
    maxZ = Math.max(maxZ, 0.283)
    maxY = Math.max(maxY, 0.586)
  } else if (lidState === 'broken_split_lid') {
    if (crateMeta.damagePreset === 'severely_broken') {
      maxY = Math.max(maxY, 0.44)
    } else if (crateMeta.damagePreset === 'partially_collapsed') {
      maxY = Math.max(maxY, 0.582)
      maxZ = Math.max(maxZ, 0.305)
    } else {
      maxY = Math.max(maxY, 0.591)
    }
  }

  // Match resolveCratePoseRotationSpec (YXZ Euler with ry=0 -> M = Rx(rx) * Rz(rz))
  let rx = 0
  let rz = 0
  let centerXZ = false

  if (poseFamily === 'leaning') {
    centerXZ = true
    if (activePose === 'corner_wedged_tilt') {
      rx = -0.2
      rz = turnSign * 0.16
    } else if (activePose === 'prop_supported_lean') {
      rx = -0.22
      rz = 0
    } else {
      rx = -0.24
      rz = 0
    }
  } else if (poseFamily === 'overturned') {
    centerXZ = true
    if (activePose === 'upside_down') {
      rx = Math.PI
      rz = 0
    } else if (activePose === 'overturned_collapsed') {
      rx = 0.09
      rz = turnSign * 1.44
    } else {
      rx = 0
      rz = turnSign * Math.PI * 0.5
    }
  }

  if (!centerXZ) {
    return {
      halfW: Math.round((Math.max(Math.abs(minX), Math.abs(maxX)) + 0.003) * 10000) / 10000,
      halfD: Math.round((Math.max(Math.abs(minZ), Math.abs(maxZ)) + 0.003) * 10000) / 10000,
      height: Math.round((maxY + 0.003) * 10000) / 10000,
      yaw: 0,
    }
  }

  const hx = (maxX - minX) * 0.5
  const hy = maxY * 0.5
  const hz = (maxZ - minZ) * 0.5
  const cx = Math.cos(rx)
  const sx = Math.sin(rx)
  const cz = Math.cos(rz)
  const sz = Math.sin(rz)

  const halfW = hx * Math.abs(cz) + hy * Math.abs(sz) + 0.003
  const height = 2 * (hx * Math.abs(cx * sz) + hy * Math.abs(cx * cz) + hz * Math.abs(sx)) + 0.003
  const halfD = hx * Math.abs(sx * sz) + hy * Math.abs(sx * cz) + hz * Math.abs(cx) + 0.003

  return {
    halfW: Math.round(halfW * 10000) / 10000,
    halfD: Math.round(halfD * 10000) / 10000,
    height: Math.round(height * 10000) / 10000,
    yaw: 0,
  }
}

function getWoodenCrateSpillEnvelopeHalfSize(spillArrangement) {
  switch (spillArrangement) {
    case 'dense_overflow_spill':
      return { halfW: 0.24, halfD: 0.18 }
    case 'collapsed_pile_beside':
      return { halfW: 0.24, halfD: 0.17 }
    case 'floor_boxes_equipment':
      return { halfW: 0.21, halfD: 0.16 }
    case 'scattered_tools_docs':
      return { halfW: 0.2, halfD: 0.15 }
    case 'upper_drop_scatter':
      return { halfW: 0.18, halfD: 0.14 }
    case 'none':
    default:
      return null
  }
}

function buildWoodenCrateColliderShapes(
  crateMeta,
  poseFamily,
  activePose,
  allowDetachedLid = false
) {
  const effectiveLid = sanitizeWoodenCrateLidForPose(
    crateMeta,
    poseFamily,
    activePose,
    allowDetachedLid
  )
  const poseSpec = getWoodenCratePoseSpec(crateMeta, poseFamily, activePose, effectiveLid)

  // Authoritative gameplay collider: primary crate carcass OBB ONLY, strictly non-vision-blocking.
  const carcassShape = {
    kind: 'obb',
    x: 0,
    z: 0,
    halfW: poseSpec.halfW,
    halfD: poseSpec.halfD,
    yaw: poseSpec.yaw || 0,
    height: poseSpec.height,
    blocksVision: false,
    partRole: 'carcass',
  }
  const shapes = [carcassShape]
  const validationShapes = [carcassShape]

  let detachedLidPlacement = null
  if (allowDetachedLid && effectiveLid === 'detached_lid_nearby') {
    const startIdx = Math.floor(crateMeta.lidRoll * WOODEN_CRATE_DETACHED_LID_CANDIDATES.length)
    const cand =
      WOODEN_CRATE_DETACHED_LID_CANDIDATES[startIdx % WOODEN_CRATE_DETACHED_LID_CANDIDATES.length]
    const lx = Math.round(cand.dx * (poseSpec.halfW / 0.282) * 1000) / 1000
    const lz = Math.round(cand.dz * (poseSpec.halfD / 0.282) * 1000) / 1000
    const lyaw = Math.round((cand.yaw + crateMeta.jitterNorm * 0.12) * 1000) / 1000
    detachedLidPlacement = {
      mode: cand.mode,
      sideSign: cand.sideSign,
      lx,
      lz,
      yaw: lyaw,
    }
    // Included in validationShapes ONLY so detached lids never clip walls/pilasters/props,
    // while strictly excluded from gameplay `shapes`.
    validationShapes.push({
      kind: 'obb',
      x: lx,
      z: lz,
      halfW: cand.mode === 'leaning_crate' ? 0.08 : 0.27,
      halfD: 0.27,
      yaw: lyaw,
      height: cand.mode === 'leaning_crate' ? 0.48 : 0.06,
      blocksVision: false,
      partRole: 'detached_lid_validation',
    })
  }

  return {
    shapes,
    validationShapes,
    detachedLidPlacement,
    effectiveLid,
    poseSpec,
  }
}

function resolveWoodenCrateDecorativePlacements(
  grid,
  row,
  col,
  worldX,
  worldZ,
  worldYaw,
  scale,
  crateMeta,
  poseFamily,
  activePose,
  effectiveLid,
  detachedLidPlacement,
  placedProps,
  ignoreHostId = null
) {
  const cosY = Math.cos(worldYaw)
  const sinY = Math.sin(worldYaw)
  const toWorldShape = (localShape) =>
    getWorldTransformForDescriptorShapes([localShape], worldX, worldZ, worldYaw, scale)[0]

  const isLocalDecorBoxClear = (localShape) => {
    const ws = toWorldShape(localShape)
    if (!checkChairCellWallAndPilasterClearance(grid, row, col, [ws], 0.018)) {
      return false
    }
    if (overlapsPlacedProps2D([ws], row, col, placedProps, ignoreHostId, 0.025)) {
      return false
    }
    if (detachedLidPlacement) {
      const dlx = localShape.x - detachedLidPlacement.lx
      const dlz = localShape.z - detachedLidPlacement.lz
      if (Math.hypot(dlx, dlz) < 0.28) return false
    }
    return true
  }

  // 1. Independently grounded floor spill cluster (validated, zero gameplay collision)
  let spillArrangement = crateMeta.spillArrangement
  if (
    effectiveLid === 'sealed_closed' &&
    (crateMeta.damagePreset === 'intact_industrial' ||
      crateMeta.damagePreset === 'worn_weathered')
  ) {
    spillArrangement = 'none'
  }
  let spillPlacement = null
  const spillEnv = getWoodenCrateSpillEnvelopeHalfSize(spillArrangement)
  if (spillEnv) {
    const startIdx = Math.floor(crateMeta.spillRoll * WOODEN_CRATE_SPILL_CANDIDATES.length)
    for (let i = 0; i < WOODEN_CRATE_SPILL_CANDIDATES.length; i += 1) {
      const cand =
        WOODEN_CRATE_SPILL_CANDIDATES[(startIdx + i) % WOODEN_CRATE_SPILL_CANDIDATES.length]
      const lx = Math.round(cand.dx * 1000) / 1000
      const lz = Math.round(cand.dz * 1000) / 1000
      const lyaw = Math.round((cand.yaw + crateMeta.jitterNorm * 0.14) * 1000) / 1000
      const testShape = {
        kind: 'obb',
        x: lx,
        z: lz,
        halfW: spillEnv.halfW,
        halfD: spillEnv.halfD,
        yaw: lyaw,
      }
      if (isLocalDecorBoxClear(testShape)) {
        spillPlacement = {
          arrangement: spillArrangement,
          lx,
          lz,
          yaw: lyaw,
        }
        break
      }
    }
    if (!spillPlacement) {
      spillArrangement = 'none'
    }
  }

  // 2. Independently grounded detached planks (0..2)
  const detachedPlankPlacements = []
  if (crateMeta.detachedPlankCount > 0) {
    const startIdx = Math.floor(crateMeta.angleRoll * WOODEN_CRATE_DETACHED_PLANK_CANDIDATES.length)
    for (
      let i = 0;
      i < WOODEN_CRATE_DETACHED_PLANK_CANDIDATES.length &&
      detachedPlankPlacements.length < crateMeta.detachedPlankCount;
      i += 1
    ) {
      const cand =
        WOODEN_CRATE_DETACHED_PLANK_CANDIDATES[
          (startIdx + i) % WOODEN_CRATE_DETACHED_PLANK_CANDIDATES.length
        ]
      const lx = Math.round(cand.dx * 1000) / 1000
      const lz = Math.round(cand.dz * 1000) / 1000
      const lyaw = Math.round((cand.yaw + crateMeta.jitterNorm * 0.18) * 1000) / 1000
      if (spillPlacement && Math.hypot(lx - spillPlacement.lx, lz - spillPlacement.lz) < 0.24) {
        continue
      }
      const testShape = {
        kind: 'obb',
        x: lx,
        z: lz,
        halfW: 0.24,
        halfD: 0.06,
        yaw: lyaw,
      }
      if (isLocalDecorBoxClear(testShape)) {
        detachedPlankPlacements.push({
          variant: detachedPlankPlacements.length % 2,
          lx,
          lz,
          yaw: lyaw,
        })
      }
    }
  }

  // 3. Optional compact splinter cluster beside damaged faces
  let splinterPlacement = null
  if (crateMeta.hasSplinterCluster) {
    const splinterCands = [
      { lx: 0.24 * crateMeta.turnSign, lz: 0.34, yaw: 0.42 * crateMeta.turnSign },
      { lx: -0.24 * crateMeta.turnSign, lz: 0.34, yaw: -0.36 * crateMeta.turnSign },
      { lx: 0.34 * crateMeta.turnSign, lz: 0.14, yaw: 1.1 * crateMeta.turnSign },
    ]
    for (let i = 0; i < splinterCands.length; i += 1) {
      const sc = splinterCands[i]
      const testShape = { kind: 'obb', x: sc.lx, z: sc.lz, halfW: 0.14, halfD: 0.11, yaw: sc.yaw }
      if (isLocalDecorBoxClear(testShape)) {
        splinterPlacement = {
          lx: Math.round(sc.lx * 1000) / 1000,
          lz: Math.round(sc.lz * 1000) / 1000,
          yaw: Math.round(sc.yaw * 1000) / 1000,
        }
        break
      }
    }
  }

  // Reference cosY/sinY cleanly to keep transform contract explicit
  void cosY
  void sinY

  const detachedParts = []
  if (detachedLidPlacement) detachedParts.push('crate-detached-lid')
  for (let i = 0; i < detachedPlankPlacements.length; i += 1) {
    detachedParts.push(`crate-detached-plank-${i}`)
  }
  if (splinterPlacement) detachedParts.push('crate-splinter-cluster')

  return {
    spillArrangement,
    spillPlacement,
    detachedPlankPlacements,
    splinterPlacement,
    detachedParts,
  }
}

function buildWoodenCrateDescriptorObject({
  id,
  row,
  col,
  wallSide,
  offsetX,
  offsetZ,
  worldYaw,
  scale,
  crateMeta,
  poseFamily,
  activePose,
  effectiveLid,
  detachedLidPlacement,
  decor,
  supportType,
  hostPropId = null,
  shapes,
}) {
  const isOverturned = poseFamily === 'overturned'
  const effectiveContentDensity =
    effectiveLid === 'sealed_closed' &&
    (crateMeta.damagePreset === 'intact_industrial' ||
      crateMeta.damagePreset === 'worn_weathered') &&
    crateMeta.contentDensity === 'overflowing'
      ? 'heavily_filled'
      : crateMeta.contentDensity

  return {
    id,
    type: PROP_TYPES.WOODEN_CRATE,
    row,
    col,
    wallSide,
    wallMounted: false,
    offsetX: Math.round(offsetX * 10000) / 10000,
    offsetZ: Math.round(offsetZ * 10000) / 10000,
    rotationYaw: Math.round(worldYaw * 10000) / 10000,
    scale: Math.round(scale * 10000) / 10000,
    poseFamily,
    isOverturned,
    layoutMode: activePose,
    fallenPose: isOverturned ? activePose : null,
    damagePreset: crateMeta.damagePreset,
    damagedCorner: crateMeta.damagedCorner,
    lidState: effectiveLid,
    contentDensity: effectiveContentDensity,
    contentTheme: crateMeta.contentTheme,
    spillArrangement: decor.spillArrangement,
    finishPreset: crateMeta.finishPreset,
    crateTint: crateMeta.crateTint,
    turnSign: crateMeta.turnSign,
    supportType,
    ...(hostPropId ? { hostPropId } : null),
    tierOrPanelStates: { ...crateMeta.panelStates },
    detachedParts: decor.detachedParts,
    ...(detachedLidPlacement ? { detachedLidPlacement } : null),
    ...(decor.detachedPlankPlacements.length > 0
      ? { detachedPlankPlacements: decor.detachedPlankPlacements }
      : null),
    ...(decor.splinterPlacement ? { splinterPlacement: decor.splinterPlacement } : null),
    ...(decor.spillPlacement ? { spillPlacement: decor.spillPlacement } : null),
    shapes,
  }
}

function tryBuildPropSupportedWoodenCratePlacement(
  grid,
  row,
  col,
  crateMeta,
  rng,
  placedProps,
  id,
  options = null
) {
  const usedHostIds = options?.usedHostIds || null
  const allowPairedReanchor = options?.allowPairedReanchor !== false
  const requireSameOrAdjacentCell = Boolean(options?.requireSameOrAdjacentCell)

  const candidates = []
  for (let i = 0; i < placedProps.length; i += 1) {
    const host = placedProps[i]
    const d = host.descriptor
    if (!isHostEligibleForSupportedCabinet(d)) continue
    if (usedHostIds && usedHostIds.has(d.id)) continue
    if (!allowPairedReanchor && (d.row !== row || d.col !== col)) continue
    if (
      requireSameOrAdjacentCell &&
      Math.abs(d.row - row) + Math.abs(d.col - col) > 1
    ) {
      continue
    }
    candidates.push(host)
  }
  if (candidates.length === 0) return null

  const orderedHosts = shuffleWithRng(candidates, rng)
  const spec = PROP_PLACEMENT_SPECS[PROP_TYPES.WOODEN_CRATE]
  const scale = spec.scaleMin + rng() * (spec.scaleMax - spec.scaleMin)
  const sideOptions = shuffleWithRng(
    [
      { nx: 0, nz: 1, yawOff: 0 },
      { nx: 1, nz: 0, yawOff: -Math.PI * 0.5 },
      { nx: -1, nz: 0, yawOff: Math.PI * 0.5 },
    ],
    rng
  )

  const detachAttempts = crateMeta.lidState === 'detached_lid_nearby' ? [true, false] : [false]

  for (let h = 0; h < orderedHosts.length; h += 1) {
    const host = orderedHosts[h]
    const hd = host.descriptor
    const hostYaw = hd.rotationYaw || 0
    const hostScale = Number.isFinite(hd.scale) && hd.scale > 0 ? hd.scale : 1
    const hostSpec = PROP_PLACEMENT_SPECS[hd.type]
    if (!hostSpec) continue
    const cosH = Math.cos(hostYaw)
    const sinH = Math.sin(hostYaw)
    const cellCx = hd.col * CELL_SIZE
    const cellCz = hd.row * CELL_SIZE

    for (let da = 0; da < detachAttempts.length; da += 1) {
      const { shapes, validationShapes, detachedLidPlacement, effectiveLid, poseSpec } =
        buildWoodenCrateColliderShapes(
          crateMeta,
          'leaning',
          'prop_supported_lean',
          detachAttempts[da]
        )

      for (let s = 0; s < sideOptions.length; s += 1) {
        const side = sideOptions[s]
        const hostEdgeDist =
          side.nz > 0
            ? (hostSpec.halfDepthFront || 0.3) * hostScale
            : hostSpec.halfWidth * hostScale
        const crateDist = poseSpec.halfD * scale + 0.012
        const totalDist = hostEdgeDist + crateDist
        const lx = side.nx * totalDist
        const lz = side.nz * totalDist
        const worldX = host.worldX + (lx * cosH + lz * sinH)
        const worldZ = host.worldZ + (-lx * sinH + lz * cosH)
        const worldYaw = hostYaw + side.yawOff + crateMeta.jitterNorm * 0.05

        const validationWorldShapes = getWorldTransformForDescriptorShapes(
          validationShapes,
          worldX,
          worldZ,
          worldYaw,
          scale
        )
        const worldShapes = [validationWorldShapes[0]]
        if (!checkChairCellWallAndPilasterClearance(grid, hd.row, hd.col, validationWorldShapes, 0.015)) {
          continue
        }
        if (
          !checkCellCorridorClearanceForWorldShapes(
            grid,
            hd.row,
            hd.col,
            worldShapes,
            MIN_CORRIDOR_PASSAGE_WIDTH
          )
        ) {
          continue
        }
        if (overlapsPlacedProps2D(validationWorldShapes, hd.row, hd.col, placedProps, hd.id, 0.025)) {
          continue
        }

        // Allow flush lean contact against host without deep interpenetration
        const hostShapes = getWorldShapesForPlacedEntry(host)
        let clipsDeep = false
        for (let cs = 0; cs < validationWorldShapes.length; cs += 1) {
          for (let hs = 0; hs < hostShapes.length; hs += 1) {
            if (shapeOverlapsShape2D(validationWorldShapes[cs], hostShapes[hs], -0.02)) {
              clipsDeep = true
              break
            }
          }
          if (clipsDeep) break
        }
        if (clipsDeep) continue

        const decor = resolveWoodenCrateDecorativePlacements(
          grid,
          hd.row,
          hd.col,
          worldX,
          worldZ,
          worldYaw,
          scale,
          crateMeta,
          'leaning',
          'prop_supported_lean',
          effectiveLid,
          detachedLidPlacement,
          placedProps,
          hd.id
        )
        const primary = worldShapes[0]
        const descriptor = buildWoodenCrateDescriptorObject({
          id,
          row: hd.row,
          col: hd.col,
          wallSide: hd.wallSide || 'north',
          offsetX: worldX - cellCx,
          offsetZ: worldZ - cellCz,
          worldYaw,
          scale,
          crateMeta,
          poseFamily: 'leaning',
          activePose: 'prop_supported_lean',
          effectiveLid,
          detachedLidPlacement,
          decor,
          supportType: 'prop_lean',
          hostPropId: hd.id,
          shapes,
        })
        return {
          descriptor,
          worldX,
          worldZ,
          boundHalfX: (primary.maxX - primary.minX) * 0.5 + 0.06,
          boundHalfZ: (primary.maxZ - primary.minZ) * 0.5 + 0.06,
          worldShapes,
        }
      }
    }
  }

  return null
}

function tryBuildCornerWoodenCratePlacement(
  grid,
  row,
  col,
  wallNeighbors,
  crateMeta,
  poseFamily,
  activePose,
  rng,
  placedProps,
  id
) {
  const cornerPairs = findPerpendicularWallPairs(wallNeighbors)
  if (cornerPairs.length === 0) return null

  const spec = PROP_PLACEMENT_SPECS[PROP_TYPES.WOODEN_CRATE]
  const scale = spec.scaleMin + rng() * (spec.scaleMax - spec.scaleMin)
  const cellCx = col * CELL_SIZE
  const cellCz = row * CELL_SIZE
  const orderedPairs = shuffleWithRng(cornerPairs, rng)
  const detachAttempts = crateMeta.lidState === 'detached_lid_nearby' ? [true, false] : [false]

  for (let cp = 0; cp < orderedPairs.length; cp += 1) {
    const [wallA, wallB] = orderedPairs[cp]
    const cnx = wallA.nx + wallB.nx
    const cnz = wallA.nz + wallB.nz
    const invDiag = Math.SQRT1_2
    const inX = -cnx * invDiag
    const inZ = -cnz * invDiag
    const cornerX = cellCx + cnx * CELL_HALF
    const cornerZ = cellCz + cnz * CELL_HALF
    const worldYaw = Math.atan2(-cnx, -cnz) + crateMeta.jitterNorm * 0.08

    const distSteps =
      activePose === 'corner_wedged_tilt'
        ? [0.54, 0.62, 0.72, 0.82]
        : [0.46, 0.54, 0.64, 0.74]

    for (let da = 0; da < detachAttempts.length; da += 1) {
      const { shapes, validationShapes, detachedLidPlacement, effectiveLid } =
        buildWoodenCrateColliderShapes(crateMeta, poseFamily, activePose, detachAttempts[da])

      for (let dIdx = 0; dIdx < distSteps.length; dIdx += 1) {
        const dist = distSteps[dIdx] * scale
        const worldX = cornerX + inX * dist
        const worldZ = cornerZ + inZ * dist
        const validationWorldShapes = getWorldTransformForDescriptorShapes(
          validationShapes,
          worldX,
          worldZ,
          worldYaw,
          scale
        )
        const worldShapes = [validationWorldShapes[0]]
        if (!checkChairCellWallAndPilasterClearance(grid, row, col, validationWorldShapes, 0.015)) {
          continue
        }
        if (
          !checkCellCorridorClearanceForWorldShapes(
            grid,
            row,
            col,
            worldShapes,
            MIN_CORRIDOR_PASSAGE_WIDTH
          )
        ) {
          continue
        }
        if (overlapsPlacedProps2D(validationWorldShapes, row, col, placedProps, null, 0.03)) {
          continue
        }

        const decor = resolveWoodenCrateDecorativePlacements(
          grid,
          row,
          col,
          worldX,
          worldZ,
          worldYaw,
          scale,
          crateMeta,
          poseFamily,
          activePose,
          effectiveLid,
          detachedLidPlacement,
          placedProps
        )
        const primary = worldShapes[0]
        const supportType = activePose === 'corner_wedged_tilt' ? 'corner_lean' : 'corner'
        const descriptor = buildWoodenCrateDescriptorObject({
          id,
          row,
          col,
          wallSide: wallA.name,
          offsetX: worldX - cellCx,
          offsetZ: worldZ - cellCz,
          worldYaw,
          scale,
          crateMeta,
          poseFamily,
          activePose,
          effectiveLid,
          detachedLidPlacement,
          decor,
          supportType,
          shapes,
        })
        return {
          descriptor,
          worldX,
          worldZ,
          boundHalfX: (primary.maxX - primary.minX) * 0.5 + 0.06,
          boundHalfZ: (primary.maxZ - primary.minZ) * 0.5 + 0.06,
          worldShapes,
        }
      }
    }
  }

  return null
}

function tryBuildWoodenCratePlacement(
  grid,
  row,
  col,
  wallNeighbors,
  rng,
  placedProps,
  id,
  options = null
) {
  const crateMeta = resolveWoodenCrateMetadata(rng)
  const spec = PROP_PLACEMENT_SPECS[PROP_TYPES.WOODEN_CRATE]
  const orderedWalls = shuffleWithRng(wallNeighbors, rng)
  const cellCx = col * CELL_SIZE
  const cellCz = row * CELL_SIZE

  const attemptOrder = []
  if (crateMeta.poseFamily === 'overturned') {
    attemptOrder.push({ family: 'overturned', pose: crateMeta.preferredLayout })
    for (let i = 0; i < WOODEN_CRATE_OVERTURNED_FALLBACKS.length; i += 1) {
      const fb = WOODEN_CRATE_OVERTURNED_FALLBACKS[i]
      if (fb !== crateMeta.preferredLayout) {
        attemptOrder.push({ family: 'overturned', pose: fb })
      }
    }
    attemptOrder.push({ family: 'upright', pose: 'wall_backed' })
  } else if (crateMeta.poseFamily === 'leaning') {
    attemptOrder.push({ family: 'leaning', pose: crateMeta.preferredLayout })
    if (crateMeta.preferredLayout !== 'tilted_wall') {
      attemptOrder.push({ family: 'leaning', pose: 'tilted_wall' })
    }
    attemptOrder.push({ family: 'upright', pose: 'wall_backed' })
  } else {
    attemptOrder.push({ family: 'upright', pose: crateMeta.preferredLayout })
    if (crateMeta.preferredLayout !== 'wall_backed') {
      attemptOrder.push({ family: 'upright', pose: 'wall_backed' })
    }
  }

  const detachOrder = crateMeta.lidState === 'detached_lid_nearby' ? [true, false] : [false]

  for (let aIdx = 0; aIdx < attemptOrder.length; aIdx += 1) {
    const { family: poseFamily, pose: activePose } = attemptOrder[aIdx]

    if (activePose === 'prop_supported_lean') {
      const propRes = tryBuildPropSupportedWoodenCratePlacement(
        grid,
        row,
        col,
        crateMeta,
        rng,
        placedProps,
        id,
        options
      )
      if (propRes) return propRes
      continue
    }

    if (activePose === 'corner_supported' || activePose === 'corner_wedged_tilt') {
      const cornerRes = tryBuildCornerWoodenCratePlacement(
        grid,
        row,
        col,
        wallNeighbors,
        crateMeta,
        poseFamily,
        activePose,
        rng,
        placedProps,
        id
      )
      if (cornerRes) return cornerRes
      continue
    }

    const scale = spec.scaleMin + rng() * (spec.scaleMax - spec.scaleMin)

    for (let wIdx = 0; wIdx < orderedWalls.length; wIdx += 1) {
      const wall = orderedWalls[wIdx]
      const { minT, maxT } = computeWallLateralBounds(grid, row, col, wall)
      const spanT = maxT - minT
      if (spanT <= 0.2) continue

      let yawDelta = 0
      if (activePose === 'wall_backed') {
        yawDelta = crateMeta.jitterNorm * 0.06
      } else if (activePose === 'angled_wall') {
        yawDelta = crateMeta.turnSign * (0.28 + crateMeta.angleRoll * 0.28)
      } else if (activePose === 'rotated_sideways') {
        yawDelta = crateMeta.turnSign * (Math.PI * 0.5) + crateMeta.jitterNorm * 0.08
      } else if (activePose === 'tilted_wall') {
        yawDelta = crateMeta.jitterNorm * 0.05
      } else if (activePose === 'lying_on_side' || activePose === 'overturned_collapsed') {
        yawDelta = crateMeta.jitterNorm * 0.16
      } else if (activePose === 'upside_down') {
        yawDelta = crateMeta.turnSign * (0.12 + crateMeta.angleRoll * 0.42)
      }
      const worldYaw = wall.yaw + yawDelta

      const absCosY = Math.abs(Math.cos(yawDelta))
      const absSinY = Math.abs(Math.sin(yawDelta))

      for (let da = 0; da < detachOrder.length; da += 1) {
        const { shapes, validationShapes, detachedLidPlacement, effectiveLid, poseSpec } =
          buildWoodenCrateColliderShapes(crateMeta, poseFamily, activePose, detachOrder[da])

        const projHalfW = (poseSpec.halfW * absCosY + poseSpec.halfD * absSinY) * scale
        const projHalfD = (poseSpec.halfD * absCosY + poseSpec.halfW * absSinY) * scale
        const minAllowedT = minT + projHalfW
        const maxAllowedT = maxT - projHalfW
        if (minAllowedT > maxAllowedT) continue

        const centerT = (minAllowedT + maxAllowedT) * 0.5
        const slackT = maxAllowedT - minAllowedT
        const slideSteps =
          slackT > 0.04
            ? [
                centerT + (rng() - 0.5) * Math.min(slackT, 0.9),
                centerT,
                minAllowedT + slackT * 0.2,
                minAllowedT + slackT * 0.8,
              ]
            : [centerT]

        const baseGap = activePose === 'tilted_wall' ? 0.018 : 0.032
        const extraOffsets = activePose === 'tilted_wall' ? [0, 0.025] : [0, 0.05, 0.12]

        for (let so = 0; so < slideSteps.length; so += 1) {
          const lateralT = slideSteps[so]
          for (let eo = 0; eo < extraOffsets.length; eo += 1) {
            const normalDist = CELL_HALF - baseGap - extraOffsets[eo] * scale - projHalfD
            const offsetX = wall.nx * normalDist + wall.tx * lateralT
            const offsetZ = wall.nz * normalDist + wall.tz * lateralT
            const worldX = cellCx + offsetX
            const worldZ = cellCz + offsetZ

            const validationWorldShapes = getWorldTransformForDescriptorShapes(
              validationShapes,
              worldX,
              worldZ,
              worldYaw,
              scale
            )
            const worldShapes = [validationWorldShapes[0]]

            if (!checkChairCellWallAndPilasterClearance(grid, row, col, validationWorldShapes, 0.015)) {
              continue
            }
            if (
              !checkCellCorridorClearanceForWorldShapes(
                grid,
                row,
                col,
                worldShapes,
                MIN_CORRIDOR_PASSAGE_WIDTH
              )
            ) {
              continue
            }
            if (overlapsPlacedProps2D(validationWorldShapes, row, col, placedProps, null, 0.03)) {
              continue
            }

            const decor = resolveWoodenCrateDecorativePlacements(
              grid,
              row,
              col,
              worldX,
              worldZ,
              worldYaw,
              scale,
              crateMeta,
              poseFamily,
              activePose,
              effectiveLid,
              detachedLidPlacement,
              placedProps
            )
            const primary = worldShapes[0]
            const supportType =
              activePose === 'tilted_wall'
                ? 'wall_lean'
                : poseFamily === 'overturned'
                  ? 'floor'
                  : 'wall'

            const descriptor = buildWoodenCrateDescriptorObject({
              id,
              row,
              col,
              wallSide: wall.name,
              offsetX,
              offsetZ,
              worldYaw,
              scale,
              crateMeta,
              poseFamily,
              activePose,
              effectiveLid,
              detachedLidPlacement,
              decor,
              supportType,
              shapes,
            })
            return {
              descriptor,
              worldX,
              worldZ,
              boundHalfX: (primary.maxX - primary.minX) * 0.5 + 0.06,
              boundHalfZ: (primary.maxZ - primary.minZ) * 0.5 + 0.06,
              worldShapes,
            }
          }
        }
      }
    }
  }

  return null
}

// ---------------------------------------------------------------------------
// Debris Pile Procedural Variation, Multi-OBB Footprints & Dedicated Placement
// ---------------------------------------------------------------------------

export const DEBRIS_PILE_SPREAD_PATTERNS = Object.freeze([
  { id: 'elongated_wall_strip', weight: 18 },
  { id: 'extended_wall_skirt_1p5', weight: 20 },
  { id: 'corner_fan_collapse', weight: 14 },
  { id: 'diagonal_rubble_streak', weight: 13 },
  { id: 'transverse_spill_tongue', weight: 12 },
  { id: 'twin_lobe_scatter', weight: 13 },
  { id: 'compact_wall_pocket', weight: 10 },
])

export const DEBRIS_PILE_FOOTPRINT_SCALES = Object.freeze([
  { id: 'large_1p5_tile', weight: 62 },
  { id: 'medium_1_tile', weight: 25 },
  { id: 'confined_sub_tile', weight: 13 },
])

export const DEBRIS_PILE_DENSITY_PRESETS = Object.freeze([
  { id: 'sparse_scatter', weight: 18 },
  { id: 'moderate_rubble', weight: 32 },
  { id: 'dense_collapse', weight: 30 },
  { id: 'heavy_masonry_fall', weight: 20 },
])

export const DEBRIS_PILE_COMPOSITION_THEMES = Object.freeze([
  { id: 'broken_concrete_plaster', weight: 24 },
  { id: 'spalled_wall_slabs_mortar', weight: 22 },
  { id: 'rebar_reinforced_masonry', weight: 18 },
  { id: 'crumbled_ceiling_plaster', weight: 18 },
  { id: 'mixed_structural_scree', weight: 18 },
])

export const DEBRIS_PILE_FINISH_PRESETS = Object.freeze([
  { id: 'dark_damp_concrete', weight: 30 },
  { id: 'soot_charred_masonry', weight: 24 },
  { id: 'aged_grey_mortar', weight: 24 },
  { id: 'oxidized_dust_plaster', weight: 22 },
])

function resolveDebrisPileMetadata(rng) {
  const spreadPattern = pickWeightedEntry(rng, DEBRIS_PILE_SPREAD_PATTERNS).id
  let preferredScale = pickWeightedEntry(rng, DEBRIS_PILE_FOOTPRINT_SCALES).id
  if (spreadPattern === 'extended_wall_skirt_1p5') {
    preferredScale = 'large_1p5_tile'
  }
  const densityPreset = pickWeightedEntry(rng, DEBRIS_PILE_DENSITY_PRESETS).id
  const compositionTheme = pickWeightedEntry(rng, DEBRIS_PILE_COMPOSITION_THEMES).id
  const finishPreset = pickWeightedEntry(rng, DEBRIS_PILE_FINISH_PRESETS).id
  const debrisTint = Math.round((0.88 + rng() * 0.16) * 1000) / 1000
  const turnSign = rng() < 0.5 ? -1 : 1
  const clusterVariant = Math.floor(rng() * 4)
  const jitterNorm = (rng() - 0.5) * 2
  const lateralRoll = rng()

  return {
    spreadPattern,
    preferredScale,
    densityPreset,
    compositionTheme,
    finishPreset,
    debrisTint,
    turnSign,
    clusterVariant,
    jitterNorm,
    lateralRoll,
  }
}

/**
 * Returns authoritative unscaled local-space dimensions and multi-OBB lobe specifications
 * for a procedural `debris_pile` layout.
 * Local -Z faces toward the supporting wall (`backRef = 0.28m`); local +Z faces into the corridor.
 * Outer lateral wings step their rear edge to `z >= -0.165m` so they pass cleanly in front of
 * any 0.08m corner pilaster plinths along continuous multi-cell wall segments.
 */
export function getDebrisPileFootprintSpec(
  spreadPattern = 'elongated_wall_strip',
  footprintScale = 'medium_1_tile',
  turnSign = 1
) {
  const sign = turnSign < 0 ? -1 : 1
  const scaleKey =
    footprintScale === 'large_1p5_tile' ||
    footprintScale === 'medium_1_tile' ||
    footprintScale === 'confined_sub_tile'
      ? footprintScale
      : 'medium_1_tile'

  const backRef = 0.28
  let majorSpan
  let maxDepthFront
  let obbSpecs

  if (spreadPattern === 'extended_wall_skirt_1p5') {
    majorSpan =
      scaleKey === 'large_1p5_tile'
        ? 4.96
        : scaleKey === 'medium_1_tile'
          ? 3.56
          : 2.24
    const halfSpan = majorSpan * 0.5
    const coreFront = scaleKey === 'large_1p5_tile' ? 0.56 : scaleKey === 'medium_1_tile' ? 0.5 : 0.42
    const longFront = scaleKey === 'large_1p5_tile' ? 0.48 : scaleKey === 'medium_1_tile' ? 0.44 : 0.36
    const shortFront = scaleKey === 'large_1p5_tile' ? 0.4 : scaleKey === 'medium_1_tile' ? 0.36 : 0.32
    maxDepthFront = coreFront
    const coreHW = Math.min(0.68, halfSpan * 0.34)
    obbSpecs = [
      {
        x: -sign * 0.12,
        z: (-0.265 + coreFront) * 0.5,
        halfW: coreHW,
        halfD: (coreFront + 0.265) * 0.5,
        yaw: 0,
        role: 'core',
      },
      {
        x: sign * (halfSpan * 0.52),
        z: (-0.16 + longFront) * 0.5,
        halfW: halfSpan * 0.47,
        halfD: (longFront + 0.16) * 0.5,
        yaw: sign * 0.04,
        role: 'long_skirt',
      },
      {
        x: -sign * (halfSpan * 0.56),
        z: (-0.16 + shortFront) * 0.5,
        halfW: halfSpan * 0.43,
        halfD: (shortFront + 0.16) * 0.5,
        yaw: -sign * 0.035,
        role: 'short_skirt',
      },
    ]
  } else if (spreadPattern === 'corner_fan_collapse') {
    majorSpan =
      scaleKey === 'large_1p5_tile'
        ? 4.44
        : scaleKey === 'medium_1_tile'
          ? 3.24
          : 1.98
    const halfSpan = majorSpan * 0.5
    const fanFront = scaleKey === 'large_1p5_tile' ? 0.84 : scaleKey === 'medium_1_tile' ? 0.74 : 0.58
    const rootFront = scaleKey === 'large_1p5_tile' ? 0.46 : scaleKey === 'medium_1_tile' ? 0.42 : 0.36
    const tailFront = scaleKey === 'large_1p5_tile' ? 0.38 : scaleKey === 'medium_1_tile' ? 0.34 : 0.3
    maxDepthFront = fanFront
    const coreHW = Math.min(0.68, halfSpan * 0.38)
    obbSpecs = [
      {
        x: 0,
        z: (-0.265 + rootFront) * 0.5,
        halfW: coreHW,
        halfD: (rootFront + 0.265) * 0.5,
        yaw: 0,
        role: 'core',
      },
      {
        x: sign * (halfSpan * 0.49),
        z: (-0.14 + fanFront) * 0.5,
        halfW: halfSpan * 0.48,
        halfD: (fanFront + 0.14) * 0.5,
        yaw: sign * 0.15,
        role: 'corner_fan',
      },
      {
        x: -sign * (halfSpan * 0.54),
        z: (-0.16 + tailFront) * 0.5,
        halfW: halfSpan * 0.45,
        halfD: (tailFront + 0.16) * 0.5,
        yaw: -sign * 0.04,
        role: 'wall_tail',
      },
    ]
  } else if (spreadPattern === 'diagonal_rubble_streak') {
    majorSpan =
      scaleKey === 'large_1p5_tile'
        ? 4.52
        : scaleKey === 'medium_1_tile'
          ? 3.3
          : 2.04
    const halfSpan = majorSpan * 0.5
    const streakFront = scaleKey === 'large_1p5_tile' ? 0.82 : scaleKey === 'medium_1_tile' ? 0.72 : 0.56
    const midFront = scaleKey === 'large_1p5_tile' ? 0.58 : scaleKey === 'medium_1_tile' ? 0.5 : 0.42
    const rootFront = scaleKey === 'large_1p5_tile' ? 0.38 : scaleKey === 'medium_1_tile' ? 0.34 : 0.3
    maxDepthFront = streakFront
    const coreHW = Math.min(0.68, halfSpan * 0.38)
    obbSpecs = [
      {
        x: -sign * (halfSpan * 0.22),
        z: (-0.265 + rootFront) * 0.5,
        halfW: coreHW,
        halfD: (rootFront + 0.265) * 0.5,
        yaw: 0,
        role: 'wall_root',
      },
      {
        x: -sign * (halfSpan * 0.54),
        z: (-0.16 + rootFront) * 0.5,
        halfW: halfSpan * 0.45,
        halfD: (rootFront + 0.16) * 0.5,
        yaw: -sign * 0.05,
        role: 'rear_tail',
      },
      {
        x: sign * (halfSpan * 0.12),
        z: (-0.12 + midFront) * 0.5,
        halfW: halfSpan * 0.44,
        halfD: (midFront + 0.12) * 0.5,
        yaw: sign * 0.17,
        role: 'mid_streak',
      },
      {
        x: sign * (halfSpan * 0.53),
        z: (0.04 + streakFront) * 0.5,
        halfW: halfSpan * 0.45,
        halfD: (streakFront - 0.04) * 0.5,
        yaw: sign * 0.19,
        role: 'streak_toe',
      },
    ]
  } else if (spreadPattern === 'transverse_spill_tongue') {
    majorSpan =
      scaleKey === 'large_1p5_tile'
        ? 4.4
        : scaleKey === 'medium_1_tile'
          ? 3.2
          : 1.92
    const halfSpan = majorSpan * 0.5
    const tongueFront = scaleKey === 'large_1p5_tile' ? 0.92 : scaleKey === 'medium_1_tile' ? 0.8 : 0.64
    const baseFront = scaleKey === 'large_1p5_tile' ? 0.44 : scaleKey === 'medium_1_tile' ? 0.38 : 0.34
    const wingFront = scaleKey === 'large_1p5_tile' ? 0.36 : scaleKey === 'medium_1_tile' ? 0.32 : 0.28
    maxDepthFront = tongueFront
    const coreHW = Math.min(0.68, halfSpan * 0.38)
    const tongueHW = Math.min(0.62, halfSpan * 0.34)
    obbSpecs = [
      {
        x: 0,
        z: (-0.265 + baseFront) * 0.5,
        halfW: coreHW,
        halfD: (baseFront + 0.265) * 0.5,
        yaw: 0,
        role: 'core',
      },
      {
        x: -halfSpan * 0.54,
        z: (-0.16 + wingFront) * 0.5,
        halfW: halfSpan * 0.45,
        halfD: (wingFront + 0.16) * 0.5,
        yaw: -0.04,
        role: 'left_wing',
      },
      {
        x: halfSpan * 0.54,
        z: (-0.16 + wingFront) * 0.5,
        halfW: halfSpan * 0.45,
        halfD: (wingFront + 0.16) * 0.5,
        yaw: 0.04,
        role: 'right_wing',
      },
      {
        x: sign * 0.14,
        z: (0.14 + tongueFront) * 0.5,
        halfW: tongueHW,
        halfD: (tongueFront - 0.14) * 0.5,
        yaw: sign * 0.07,
        role: 'spill_tongue',
      },
    ]
  } else if (spreadPattern === 'twin_lobe_scatter') {
    majorSpan =
      scaleKey === 'large_1p5_tile'
        ? 4.74
        : scaleKey === 'medium_1_tile'
          ? 3.44
          : 2.16
    const halfSpan = majorSpan * 0.5
    const lobeFrontA = scaleKey === 'large_1p5_tile' ? 0.58 : scaleKey === 'medium_1_tile' ? 0.5 : 0.42
    const lobeFrontB = scaleKey === 'large_1p5_tile' ? 0.5 : scaleKey === 'medium_1_tile' ? 0.44 : 0.38
    const saddleFront = scaleKey === 'large_1p5_tile' ? 0.32 : scaleKey === 'medium_1_tile' ? 0.28 : 0.24
    maxDepthFront = Math.max(lobeFrontA, lobeFrontB)
    const coreHW = Math.min(0.64, halfSpan * 0.34)
    obbSpecs = [
      {
        x: 0,
        z: (-0.265 + saddleFront) * 0.5,
        halfW: coreHW,
        halfD: (saddleFront + 0.265) * 0.5,
        yaw: 0,
        role: 'saddle',
      },
      {
        x: -sign * (halfSpan * 0.54),
        z: (-0.16 + lobeFrontA) * 0.5,
        halfW: halfSpan * 0.45,
        halfD: (lobeFrontA + 0.16) * 0.5,
        yaw: -sign * 0.05,
        role: 'primary_lobe',
      },
      {
        x: sign * (halfSpan * 0.54),
        z: (-0.16 + lobeFrontB) * 0.5,
        halfW: halfSpan * 0.45,
        halfD: (lobeFrontB + 0.16) * 0.5,
        yaw: sign * 0.05,
        role: 'secondary_lobe',
      },
    ]
  } else if (spreadPattern === 'compact_wall_pocket') {
    majorSpan =
      scaleKey === 'large_1p5_tile'
        ? 4.32
        : scaleKey === 'medium_1_tile'
          ? 3.12
          : 1.84
    const halfSpan = majorSpan * 0.5
    const coreFront = scaleKey === 'large_1p5_tile' ? 0.54 : scaleKey === 'medium_1_tile' ? 0.48 : 0.4
    const wingFront = scaleKey === 'large_1p5_tile' ? 0.4 : scaleKey === 'medium_1_tile' ? 0.36 : 0.3
    maxDepthFront = coreFront
    const coreHW = Math.min(0.68, halfSpan * 0.42)
    obbSpecs = [
      {
        x: 0,
        z: (-0.265 + coreFront) * 0.5,
        halfW: coreHW,
        halfD: (coreFront + 0.265) * 0.5,
        yaw: 0,
        role: 'core',
      },
      {
        x: -halfSpan * 0.53,
        z: (-0.16 + wingFront) * 0.5,
        halfW: halfSpan * 0.46,
        halfD: (wingFront + 0.16) * 0.5,
        yaw: -0.04,
        role: 'left_pocket',
      },
      {
        x: halfSpan * 0.53,
        z: (-0.16 + wingFront) * 0.5,
        halfW: halfSpan * 0.46,
        halfD: (wingFront + 0.16) * 0.5,
        yaw: 0.04,
        role: 'right_pocket',
      },
    ]
  } else {
    // elongated_wall_strip (default)
    majorSpan =
      scaleKey === 'large_1p5_tile'
        ? 4.6
        : scaleKey === 'medium_1_tile'
          ? 3.36
          : 2.08
    const halfSpan = majorSpan * 0.5
    const coreFront = scaleKey === 'large_1p5_tile' ? 0.52 : scaleKey === 'medium_1_tile' ? 0.46 : 0.38
    const wingFront = scaleKey === 'large_1p5_tile' ? 0.42 : scaleKey === 'medium_1_tile' ? 0.38 : 0.32
    maxDepthFront = coreFront
    const coreHW = Math.min(0.68, halfSpan * 0.4)
    obbSpecs = [
      {
        x: 0,
        z: (-0.265 + coreFront) * 0.5,
        halfW: coreHW,
        halfD: (coreFront + 0.265) * 0.5,
        yaw: 0,
        role: 'core',
      },
      {
        x: -halfSpan * 0.54,
        z: (-0.16 + wingFront) * 0.5,
        halfW: halfSpan * 0.45,
        halfD: (wingFront + 0.16) * 0.5,
        yaw: -0.035,
        role: 'left_strip',
      },
      {
        x: halfSpan * 0.54,
        z: (-0.16 + wingFront) * 0.5,
        halfW: halfSpan * 0.45,
        halfD: (wingFront + 0.16) * 0.5,
        yaw: 0.035,
        role: 'right_strip',
      },
    ]
  }

  let minX = Infinity
  let maxX = -Infinity
  let minZ = Infinity
  let maxZ = -Infinity
  for (let i = 0; i < obbSpecs.length; i += 1) {
    const obb = obbSpecs[i]
    const c = Math.abs(Math.cos(obb.yaw || 0))
    const s = Math.abs(Math.sin(obb.yaw || 0))
    const ex = obb.halfW * c + obb.halfD * s
    const ez = obb.halfD * c + obb.halfW * s
    if (obb.x - ex < minX) minX = obb.x - ex
    if (obb.x + ex > maxX) maxX = obb.x + ex
    if (obb.z - ez < minZ) minZ = obb.z - ez
    if (obb.z + ez > maxZ) maxZ = obb.z + ez
  }

  return {
    spreadPattern,
    footprintScale: scaleKey,
    turnSign: sign,
    majorSpan,
    backRef,
    maxDepthFront,
    minX,
    maxX,
    minZ,
    maxZ,
    obbSpecs,
  }
}

/**
 * Builds separate placement-validation shapes and empty gameplay collision shapes (`shapes: []`)
 * for `debris_pile`.
 */
export function buildDebrisPileValidationShapes(
  spreadPattern = 'elongated_wall_strip',
  footprintScale = 'medium_1_tile',
  turnSign = 1
) {
  const footSpec = getDebrisPileFootprintSpec(spreadPattern, footprintScale, turnSign)
  const validationShapes = footSpec.obbSpecs.map((obb) => ({
    kind: 'obb',
    x: Math.round(obb.x * 10000) / 10000,
    z: Math.round(obb.z * 10000) / 10000,
    halfW: Math.round(obb.halfW * 10000) / 10000,
    halfD: Math.round(obb.halfD * 10000) / 10000,
    yaw: Math.round((obb.yaw || 0) * 10000) / 10000,
    height: 0.24,
    blocksVision: false,
    partRole: obb.role || 'rubble_lobe',
  }))

  return {
    shapes: [],
    validationShapes,
    footSpec,
  }
}

function checkDebrisPileWallPilasterAndCorridorClearance(
  grid,
  anchorRow,
  anchorCol,
  wallDir,
  validationWorldShapes,
  wallPad = 0.014
) {
  if (!Array.isArray(validationWorldShapes) || validationWorldShapes.length === 0) {
    return false
  }
  if (grid[anchorRow]?.[anchorCol] !== CELL_TYPES.PATH) {
    return false
  }

  const cellCx = anchorCol * CELL_SIZE
  const cellCz = anchorRow * CELL_SIZE

  // Primary anchor OBB center must stay inside the anchor cell
  const primary = validationWorldShapes[0]
  if (
    Math.abs(primary.cx - cellCx) > CELL_HALF - 0.04 ||
    Math.abs(primary.cz - cellCz) > CELL_HALF - 0.04
  ) {
    return false
  }

  // 1. Check all wall cells and even-even wall corner pilaster plinths in a 5x5 neighborhood
  for (let i = 0; i < validationWorldShapes.length; i += 1) {
    const sh = validationWorldShapes[i]
    for (let dr = -2; dr <= 2; dr += 1) {
      for (let dc = -2; dc <= 2; dc += 1) {
        const nr = anchorRow + dr
        const nc = anchorCol + dc
        if (!isWallAt(grid, nr, nc)) continue
        const wMinX = nc * CELL_SIZE - CELL_HALF
        const wMaxX = nc * CELL_SIZE + CELL_HALF
        const wMinZ = nr * CELL_SIZE - CELL_HALF
        const wMaxZ = nr * CELL_SIZE + CELL_HALF
        if (shapeOverlapsAABB2D(sh, wMinX, wMaxX, wMinZ, wMaxZ, wallPad)) {
          return false
        }
        if (isEvenWallNode(grid, nr, nc)) {
          const nodeCx = nc * CELL_SIZE
          const nodeCz = nr * CELL_SIZE
          for (const sx of [-1, 1]) {
            for (const sz of [-1, 1]) {
              const px = nodeCx + sx * 1.81
              const pz = nodeCz + sz * 1.81
              const pHalf = 0.27 + wallPad + 0.012
              if (shapeOverlapsAABB2D(sh, px - pHalf, px + pHalf, pz - pHalf, pz + pHalf, 0)) {
                return false
              }
            }
          }
        }
      }
    }
  }

  // 2. Verify every OBB sample point lies inside a walkable cell with continuous supporting wall
  const touchedCells = new Map()
  for (let i = 0; i < validationWorldShapes.length; i += 1) {
    const sh = validationWorldShapes[i]
    const samplePts = [
      [sh.cx, sh.cz],
      [sh.cx + sh.ux * sh.halfW + sh.vx * sh.halfD, sh.cz + sh.uz * sh.halfW + sh.vz * sh.halfD],
      [sh.cx + sh.ux * sh.halfW - sh.vx * sh.halfD, sh.cz + sh.uz * sh.halfW - sh.vz * sh.halfD],
      [sh.cx - sh.ux * sh.halfW + sh.vx * sh.halfD, sh.cz - sh.uz * sh.halfW + sh.vz * sh.halfD],
      [sh.cx - sh.ux * sh.halfW - sh.vx * sh.halfD, sh.cz - sh.uz * sh.halfW - sh.vz * sh.halfD],
    ]
    for (let p = 0; p < samplePts.length; p += 1) {
      const [px, pz] = samplePts[p]
      const cc = Math.floor((px + CELL_HALF) / CELL_SIZE)
      const cr = Math.floor((pz + CELL_HALF) / CELL_SIZE)
      if (isWallAt(grid, cr, cc)) {
        return false
      }
      const dRow = cr - anchorRow
      const dCol = cc - anchorCol
      // Never cross into a cell along the wall-normal axis
      if (dCol * wallDir.nx !== 0 || dRow * wallDir.nz !== 0) {
        return false
      }
      if (dRow !== 0 || dCol !== 0) {
        if (Math.abs(dRow) + Math.abs(dCol) > 1) {
          return false
        }
        // Supporting wall must be continuous behind any adjacent cell entered by the rubble
        if (!isWallAt(grid, cr + wallDir.dRow, cc + wallDir.dCol)) {
          return false
        }
      }
      const cKey = `${cr},${cc}`
      if (!touchedCells.has(cKey)) {
        touchedCells.set(cKey, { row: cr, col: cc })
      }
    }
  }

  // 3. Enforce >= 1.90m navigable corridor passage width across every touched cell
  for (const cell of touchedCells.values()) {
    const cr = cell.row
    const cc = cell.col
    const cCx = cc * CELL_SIZE
    const cCz = cr * CELL_SIZE
    const cMinX = cCx - CELL_HALF
    const cMaxX = cCx + CELL_HALF
    const cMinZ = cCz - CELL_HALF
    const cMaxZ = cCz + CELL_HALF

    let aggMinX = Infinity
    let aggMaxX = -Infinity
    let aggMinZ = Infinity
    let aggMaxZ = -Infinity
    for (let i = 0; i < validationWorldShapes.length; i += 1) {
      const sh = validationWorldShapes[i]
      if (sh.maxX < cMinX || sh.minX > cMaxX || sh.maxZ < cMinZ || sh.minZ > cMaxZ) {
        continue
      }
      const clampedMinX = Math.max(cMinX, sh.minX)
      const clampedMaxX = Math.min(cMaxX, sh.maxX)
      const clampedMinZ = Math.max(cMinZ, sh.minZ)
      const clampedMaxZ = Math.min(cMaxZ, sh.maxZ)
      if (clampedMinX < aggMinX) aggMinX = clampedMinX
      if (clampedMaxX > aggMaxX) aggMaxX = clampedMaxX
      if (clampedMinZ < aggMinZ) aggMinZ = clampedMinZ
      if (clampedMaxZ > aggMaxZ) aggMaxZ = clampedMaxZ
    }
    if (!Number.isFinite(aggMinX)) continue

    const wallN = isWallAt(grid, cr - 1, cc)
    const wallS = isWallAt(grid, cr + 1, cc)
    const wallW = isWallAt(grid, cr, cc - 1)
    const wallE = isWallAt(grid, cr, cc + 1)
    const pilN = wallN && isEvenWallNode(grid, cr - 1, cc) ? PILASTER_PLINTH_OUTER_REACH : 0
    const pilS = wallS && isEvenWallNode(grid, cr + 1, cc) ? PILASTER_PLINTH_OUTER_REACH : 0
    const pilW = wallW && isEvenWallNode(grid, cr, cc - 1) ? PILASTER_PLINTH_OUTER_REACH : 0
    const pilE = wallE && isEvenWallNode(grid, cr, cc + 1) ? PILASTER_PLINTH_OUTER_REACH : 0

    let clearNormal = CELL_SIZE
    if (wallDir.name === 'north') {
      clearNormal = cMaxZ - pilS - aggMaxZ
    } else if (wallDir.name === 'south') {
      clearNormal = aggMinZ - (cMinZ + pilN)
    } else if (wallDir.name === 'west') {
      clearNormal = cMaxX - pilE - aggMaxX
    } else if (wallDir.name === 'east') {
      clearNormal = aggMinX - (cMinX + pilW)
    }

    if (clearNormal + 1e-4 < MIN_CORRIDOR_PASSAGE_WIDTH) {
      return false
    }
  }

  return true
}

export function buildDebrisPileDescriptorObject({
  id,
  row,
  col,
  wallSide,
  offsetX,
  offsetZ,
  worldYaw,
  scale,
  debrisMeta,
  spreadPattern,
  footprintScale,
  turnSign,
  supportType,
  validationShapes,
  worldShapes,
}) {
  return {
    id,
    type: PROP_TYPES.DEBRIS_PILE,
    row,
    col,
    wallSide,
    wallMounted: false,
    offsetX: Math.round(offsetX * 10000) / 10000,
    offsetZ: Math.round(offsetZ * 10000) / 10000,
    rotationYaw: Math.round(worldYaw * 10000) / 10000,
    scale: Math.round(scale * 10000) / 10000,
    variant: spreadPattern,
    spreadPattern,
    footprintScale,
    densityPreset: debrisMeta.densityPreset,
    compositionTheme: debrisMeta.compositionTheme,
    finishPreset: debrisMeta.finishPreset,
    debrisTint: debrisMeta.debrisTint,
    turnSign,
    clusterVariant: debrisMeta.clusterVariant,
    layoutMode: spreadPattern,
    supportType: supportType || 'wall_skirt',
    blocksVision: false,
    shapes: [],
    validationShapes: Array.isArray(validationShapes) ? validationShapes : [],
    worldShapes: Array.isArray(worldShapes) ? worldShapes : [],
  }
}

export function tryBuildDebrisPilePlacement(
  grid,
  row,
  col,
  wallNeighbors,
  rng,
  placedProps,
  id
) {
  if (!Array.isArray(wallNeighbors) || wallNeighbors.length === 0) {
    return null
  }

  const debrisMeta = resolveDebrisPileMetadata(rng)
  const orderedWalls = shuffleWithRng([...wallNeighbors], rng)
  const cellCx = col * CELL_SIZE
  const cellCz = row * CELL_SIZE
  const scale = 0.98 + rng() * 0.05

  // Scale fallback chain: large_1p5_tile -> medium_1_tile -> confined_sub_tile
  const scaleSequence =
    debrisMeta.preferredScale === 'large_1p5_tile'
      ? ['large_1p5_tile', 'medium_1_tile', 'confined_sub_tile']
      : debrisMeta.preferredScale === 'medium_1_tile'
        ? ['medium_1_tile', 'confined_sub_tile']
        : ['confined_sub_tile']

  const patternSequence = [
    debrisMeta.spreadPattern,
    ...(debrisMeta.spreadPattern !== 'elongated_wall_strip' ? ['elongated_wall_strip'] : []),
    ...(debrisMeta.spreadPattern !== 'compact_wall_pocket' ? ['compact_wall_pocket'] : []),
  ]

  for (let pIdx = 0; pIdx < patternSequence.length; pIdx += 1) {
    const activePattern = patternSequence[pIdx]
    const activeScales =
      pIdx === 0 ? scaleSequence : ['medium_1_tile', 'confined_sub_tile']

    for (let sIdx = 0; sIdx < activeScales.length; sIdx += 1) {
      const activeScale = activeScales[sIdx]

      for (let wIdx = 0; wIdx < orderedWalls.length; wIdx += 1) {
        const wall = orderedWalls[wIdx]
        const leftRow = row - wall.tz
        const leftCol = col - wall.tx
        const rightRow = row + wall.tz
        const rightCol = col + wall.tx

        const leftWalkable = !isWallAt(grid, leftRow, leftCol)
        const rightWalkable = !isWallAt(grid, rightRow, rightCol)
        const leftWallContinuous =
          leftWalkable && isWallAt(grid, leftRow + wall.dRow, leftCol + wall.dCol)
        const rightWallContinuous =
          rightWalkable && isWallAt(grid, rightRow + wall.dRow, rightCol + wall.dCol)

        // large_1p5_tile requires continuous wall support into at least one adjacent cell
        if (
          activeScale === 'large_1p5_tile' &&
          !leftWallContinuous &&
          !rightWallContinuous
        ) {
          continue
        }

        const signCandidates =
          leftWallContinuous && !rightWallContinuous
            ? [-1, 1]
            : rightWallContinuous && !leftWallContinuous
              ? [1, -1]
              : [debrisMeta.turnSign, -debrisMeta.turnSign]

        for (let sg = 0; sg < signCandidates.length; sg += 1) {
          const activeTurnSign = signCandidates[sg]
          const { validationShapes, footSpec } = buildDebrisPileValidationShapes(
            activePattern,
            activeScale,
            activeTurnSign
          )

          const boundNegT = leftWallContinuous ? -3.85 : -1.91
          const boundPosT = rightWallContinuous ? 3.85 : 1.91
          const minAllowedT = Math.max(-1.45, boundNegT - footSpec.minX * scale)
          const maxAllowedT = Math.min(1.45, boundPosT - footSpec.maxX * scale)
          if (minAllowedT > maxAllowedT) {
            continue
          }

          const midT = (minAllowedT + maxAllowedT) * 0.5
          const slackT = maxAllowedT - minAllowedT
          const jitterT = clampPlacement(
            midT + (debrisMeta.lateralRoll - 0.5) * Math.min(slackT, 0.8),
            minAllowedT,
            maxAllowedT
          )
          const candidateTs = [jitterT, midT]
          if (minAllowedT <= 0 && maxAllowedT >= 0) {
            candidateTs.push(0)
          }
          if (slackT > 0.12) {
            candidateTs.push(
              minAllowedT + slackT * 0.22,
              minAllowedT + slackT * 0.78,
              minAllowedT + 0.02,
              maxAllowedT - 0.02
            )
          }

          const yawJitter =
            activePattern === 'corner_fan_collapse' ||
            activePattern === 'extended_wall_skirt_1p5'
              ? debrisMeta.jitterNorm * 0.02
              : debrisMeta.jitterNorm * 0.035
          const worldYaw = wall.yaw + yawJitter

          for (let tIdx = 0; tIdx < candidateTs.length; tIdx += 1) {
            const lateralT = candidateTs[tIdx]
            const gapSteps =
              Math.abs(lateralT) <= 0.62 ? [0.036, 0.108] : [0.108, 0.128]

            for (let gIdx = 0; gIdx < gapSteps.length; gIdx += 1) {
              const wallGap = gapSteps[gIdx]
              const normalDist = CELL_HALF - wallGap - footSpec.backRef * scale
              const offsetX = wall.nx * normalDist + wall.tx * lateralT
              const offsetZ = wall.nz * normalDist + wall.tz * lateralT
              const worldX = cellCx + offsetX
              const worldZ = cellCz + offsetZ

              const validationWorldShapes = getWorldTransformForDescriptorShapes(
                validationShapes,
                worldX,
                worldZ,
                worldYaw,
                scale
              )

              if (
                !checkDebrisPileWallPilasterAndCorridorClearance(
                  grid,
                  row,
                  col,
                  wall,
                  validationWorldShapes,
                  0.014
                )
              ) {
                continue
              }

              if (
                overlapsPlacedProps2D(
                  validationWorldShapes,
                  row,
                  col,
                  placedProps,
                  null,
                  0.03
                )
              ) {
                continue
              }

              let aggMinX = Infinity
              let aggMaxX = -Infinity
              let aggMinZ = Infinity
              let aggMaxZ = -Infinity
              for (let ws = 0; ws < validationWorldShapes.length; ws += 1) {
                const sh = validationWorldShapes[ws]
                if (sh.minX < aggMinX) aggMinX = sh.minX
                if (sh.maxX > aggMaxX) aggMaxX = sh.maxX
                if (sh.minZ < aggMinZ) aggMinZ = sh.minZ
                if (sh.maxZ > aggMaxZ) aggMaxZ = sh.maxZ
              }

              const supportType =
                activeScale === 'large_1p5_tile'
                  ? 'continuous_wall_skirt'
                  : activePattern === 'corner_fan_collapse'
                    ? 'corner_wall_skirt'
                    : 'wall_skirt'

              const descriptor = buildDebrisPileDescriptorObject({
                id,
                row,
                col,
                wallSide: wall.name,
                offsetX,
                offsetZ,
                worldYaw,
                scale,
                debrisMeta,
                spreadPattern: activePattern,
                footprintScale: activeScale,
                turnSign: activeTurnSign,
                supportType,
                validationShapes,
                worldShapes: validationWorldShapes,
              })

              return {
                descriptor,
                worldX,
                worldZ,
                boundHalfX:
                  Math.max(Math.abs(aggMaxX - worldX), Math.abs(worldX - aggMinX)) + 0.04,
                boundHalfZ:
                  Math.max(Math.abs(aggMaxZ - worldZ), Math.abs(worldZ - aggMinZ)) + 0.04,
                worldShapes: validationWorldShapes,
              }
            }
          }
        }
      }
    }
  }

  return null
}

/**
 * Evaluates a candidate prop placement inside `(row, col)` against wall geometry,
 * pilaster zones, navigable corridor width, and nearby placed props.
 */
function tryBuildPropPlacement(
  grid,
  row,
  col,
  propType,
  wallNeighbors,
  rng,
  placedProps,
  id,
  options = null
) {
  const spec = PROP_PLACEMENT_SPECS[propType] || PROP_PLACEMENT_SPECS[PROP_TYPES.DEBRIS_PILE]
  const orderedWalls = shuffleWithRng(wallNeighbors, rng)
  const isBrokenDesk = propType === PROP_TYPES.DESK_BROKEN
  const isBrokenChair = propType === PROP_TYPES.CHAIR_BROKEN
  const isOverturnedChair = propType === PROP_TYPES.CHAIR_OVERTURNED
  const isAnyChair = isBrokenChair || isOverturnedChair
  const isUprightCabinet = propType === PROP_TYPES.FILING_CABINET
  const isOverturnedCabinet = propType === PROP_TYPES.FILING_CABINET_OVERTURNED
  const isAnyCabinet = isUprightCabinet || isOverturnedCabinet

  const deskMeta = isBrokenDesk ? resolveDeskBrokenMetadata(rng) : null
  const chairMeta = isBrokenChair
    ? resolveChairBrokenMetadata(rng)
    : isOverturnedChair
      ? resolveChairOverturnedMetadata(rng)
      : null
  const cabinetMeta = isAnyCabinet
    ? resolveFilingCabinetMetadata(rng, isOverturnedCabinet)
    : null

  if (isOverturnedChair) {
    if (chairMeta.fallenPose === 'under_desk') {
      const pairedDesk = tryBuildUnderDeskChairPlacement(
        grid,
        row,
        col,
        chairMeta,
        rng,
        placedProps,
        options
      )
      if (pairedDesk) return pairedDesk
    } else if (chairMeta.fallenPose === 'prop_supported') {
      const pairedProp = tryBuildPropSupportedChairPlacement(
        grid,
        row,
        col,
        chairMeta,
        rng,
        placedProps,
        options
      )
      if (pairedProp) return pairedProp
    } else if (chairMeta.fallenPose === 'corner_supported') {
      const cornerPlaced = tryBuildCornerSupportedChairPlacement(
        grid,
        row,
        col,
        wallNeighbors,
        chairMeta,
        rng,
        placedProps,
        id
      )
      if (cornerPlaced) return cornerPlaced
    }
  }

  if (isAnyCabinet) {
    if (isOverturnedCabinet && cabinetMeta.fallenPose === 'prop_supported_fall') {
      const supportedCabinet = tryBuildPropSupportedCabinetPlacement(
        grid,
        row,
        col,
        cabinetMeta,
        rng,
        placedProps,
        options
      )
      if (supportedCabinet) return supportedCabinet
    }

    const wantsCorner = isOverturnedCabinet
      ? cabinetMeta.fallenPose === 'corner_supported_fall' ||
        cabinetMeta.fallenPose === 'partially_overturned_wall' ||
        cabinetMeta.fallenPose === 'upper_corner_tilted'
      : cabinetMeta.preferredLayout === 'corner_angled' ||
        cabinetMeta.preferredLayout === 'corner_supported_lean' ||
        cabinetMeta.preferredLayout === 'leaning_left' ||
        cabinetMeta.preferredLayout === 'leaning_right'
    if (wantsCorner) {
      const cornerCabinet = tryBuildCornerCabinetPlacement(
        grid,
        row,
        col,
        propType,
        wallNeighbors,
        cabinetMeta,
        rng,
        placedProps,
        id
      )
      if (cornerCabinet) return cornerCabinet
    }
  }

  if (propType === PROP_TYPES.STORAGE_LOCKER) {
    return tryBuildStorageLockerPlacement(
      grid,
      row,
      col,
      wallNeighbors,
      rng,
      placedProps,
      id
    )
  }

  if (propType === PROP_TYPES.STORAGE_SHELF) {
    return tryBuildStorageShelfPlacement(
      grid,
      row,
      col,
      wallNeighbors,
      rng,
      placedProps,
      id
    )
  }

  if (propType === PROP_TYPES.INDUSTRIAL_BARREL) {
    return tryBuildIndustrialBarrelPlacement(
      grid,
      row,
      col,
      wallNeighbors,
      rng,
      placedProps,
      id
    )
  }

  if (propType === PROP_TYPES.WOODEN_CRATE) {
    return tryBuildWoodenCratePlacement(
      grid,
      row,
      col,
      wallNeighbors,
      rng,
      placedProps,
      id,
      options
    )
  }

  if (propType === PROP_TYPES.TOOLBOX) {
    return tryBuildToolboxPlacement(
      grid,
      row,
      col,
      wallNeighbors,
      rng,
      placedProps,
      id
    )
  }

  if (propType === PROP_TYPES.ELECTRICAL_PANEL) {
    return tryBuildElectricalPanelPlacement(
      grid,
      row,
      col,
      wallNeighbors,
      rng,
      placedProps,
      id
    )
  }

  if (propType === PROP_TYPES.DEBRIS_PILE) {
    return tryBuildDebrisPilePlacement(
      grid,
      row,
      col,
      wallNeighbors,
      rng,
      placedProps,
      id
    )
  }

  const poseSequence = isOverturnedChair
    ? [
        ...(chairMeta.fallenPose !== 'under_desk' &&
        chairMeta.fallenPose !== 'prop_supported' &&
        chairMeta.fallenPose !== 'corner_supported'
          ? [chairMeta.fallenPose]
          : []),
        ...CHAIR_OVERTURNED_STANDALONE_FALLBACKS.filter(
          (p) => p !== chairMeta.fallenPose
        ),
      ]
    : isOverturnedCabinet
      ? [
          ...(cabinetMeta.fallenPose !== 'corner_supported_fall' &&
          cabinetMeta.fallenPose !== 'prop_supported_fall'
            ? [cabinetMeta.fallenPose]
            : []),
          ...FILING_CABINET_OVERTURNED_FALLBACKS.filter(
            (p) => p !== cabinetMeta.fallenPose
          ),
        ]
      : [null]

  for (let poseIdx = 0; poseIdx < poseSequence.length; poseIdx += 1) {
    const activePose = poseSequence[poseIdx]
    const layoutSequence = isBrokenDesk
      ? deskMeta.preferredLayout === 'breadthwise'
        ? ['breadthwise', 'angled_wall', 'wall_backed']
        : deskMeta.preferredLayout === 'wall_backed'
          ? ['wall_backed']
          : [deskMeta.preferredLayout, 'wall_backed']
      : isAnyChair
        ? buildChairLayoutSequence(chairMeta, activePose)
        : isAnyCabinet
          ? buildCabinetLayoutSequence(cabinetMeta, activePose)
          : [null]

    for (let wIdx = 0; wIdx < orderedWalls.length; wIdx += 1) {
      const wallDir = orderedWalls[wIdx]
      const { minT, maxT } = computeWallLateralBounds(grid, row, col, wallDir)
      const spanT = maxT - minT
      if (spanT <= 0.2) continue

      const scale = spec.scaleMin + rng() * (spec.scaleMax - spec.scaleMin)

      for (let lIdx = 0; lIdx < layoutSequence.length; lIdx += 1) {
        const layoutMode = layoutSequence[lIdx]
        let activeDrawerState = deskMeta
          ? deskMeta.drawerState
          : cabinetMeta
            ? sanitizeCabinetDrawerStateForMode(
                cabinetMeta.drawerState,
                isOverturnedCabinet ? activePose : layoutMode,
                isOverturnedCabinet,
                cabinetMeta.storyRoll
              )
            : null
        let drawerExtraFront = deskMeta ? deskMeta.drawerExtraFront : 0
        if (
          isBrokenDesk &&
          layoutMode === 'facing_wall' &&
          (activeDrawerState === 'half_open' ||
            activeDrawerState === 'crooked' ||
            activeDrawerState === 'detached_face')
        ) {
          activeDrawerState =
            deskMeta.lateralRoll < 0.45
              ? 'closed'
              : deskMeta.lateralRoll < 0.8
                ? 'slightly_open'
                : 'exposed_rails'
          drawerExtraFront = activeDrawerState === 'slightly_open' ? 0.04 : 0
        }

        const yawDelta = isBrokenDesk
          ? resolveDeskYawDelta(deskMeta, layoutMode)
          : isAnyChair
            ? resolveChairYawDelta(chairMeta, layoutMode, activePose)
            : isAnyCabinet
              ? resolveCabinetYawDelta(cabinetMeta, layoutMode, activePose)
              : spec.maxYawJitter > 0
                ? (rng() - 0.5) * 2 * spec.maxYawJitter
                : 0

        let effHalfWidth
        let effHalfBack
        let effHalfFront
        let maxDepth
        let effectiveWallGap = spec.wallGap

        if (isBrokenDesk) {
          const hw = spec.halfWidth
          const hb = spec.halfDepthBack
          const hf = spec.halfDepthFront + drawerExtraFront
          const cosD = Math.cos(yawDelta)
          const sinD = Math.sin(yawDelta)
          let minTLocal = Infinity
          let maxTLocal = -Infinity
          let minZCorr = Infinity
          let maxZCorr = -Infinity
          const cornerX = [-hw, hw]
          const cornerZ = [-hb, hf]
          for (let ix = 0; ix < 2; ix += 1) {
            for (let iz = 0; iz < 2; iz += 1) {
              const lx = cornerX[ix]
              const lz = cornerZ[iz]
              const tRot = lx * cosD + lz * sinD
              const zRot = -lx * sinD + lz * cosD
              if (tRot < minTLocal) minTLocal = tRot
              if (tRot > maxTLocal) maxTLocal = tRot
              if (zRot < minZCorr) minZCorr = zRot
              if (zRot > maxZCorr) maxZCorr = zRot
            }
          }
          effHalfWidth = (maxTLocal - minTLocal) * 0.5 * scale
          effHalfBack = -minZCorr * scale
          effHalfFront = maxZCorr * scale
          maxDepth = Math.max(hb, hf)
          if (
            deskMeta.structuralVariant === 'two_leg_collapsed' ||
            layoutMode === 'angled_wall' ||
            layoutMode === 'facing_wall'
          ) {
            effectiveWallGap = 0.022
          }
        } else if (isAnyChair) {
          const { hw, hb, hf } = getChairFootprintHalfExtents(chairMeta, layoutMode, activePose)
          const cosD = Math.cos(yawDelta)
          const sinD = Math.sin(yawDelta)
          let minTLocal = Infinity
          let maxTLocal = -Infinity
          let minZCorr = Infinity
          let maxZCorr = -Infinity
          const cornerX = [-hw, hw]
          const cornerZ = [-hb, hf]
          for (let ix = 0; ix < 2; ix += 1) {
            for (let iz = 0; iz < 2; iz += 1) {
              const lx = cornerX[ix]
              const lz = cornerZ[iz]
              const tRot = lx * cosD + lz * sinD
              const zRot = -lx * sinD + lz * cosD
              if (tRot < minTLocal) minTLocal = tRot
              if (tRot > maxTLocal) maxTLocal = tRot
              if (zRot < minZCorr) minZCorr = zRot
              if (zRot > maxZCorr) maxZCorr = zRot
            }
          }
          effHalfWidth = (maxTLocal - minTLocal) * 0.5 * scale
          effHalfBack = -minZCorr * scale
          effHalfFront = maxZCorr * scale
          maxDepth = Math.max(hb, hf)
          effectiveWallGap =
            activePose === 'wall_supported'
              ? 0.014
              : layoutMode === 'leaning_wall'
                ? 0.014
                : layoutMode === 'angled_outward' || layoutMode === 'angled_corridor'
                  ? 0.045
                  : spec.wallGap
        } else if (isAnyCabinet) {
          const cabFoot = isOverturnedCabinet
            ? (() => {
                const ps = getOverturnedCabinetPoseSpec(cabinetMeta, activePose, activeDrawerState)
                const hasDet = activeDrawerState === 'detached_drawer' && activePose !== 'forward_fall'
                return {
                  hw: ps.footW + (hasDet && activePose === 'backward_fall' ? 0.24 : 0),
                  hb: ps.footBack,
                  hf: ps.footFront + (hasDet && activePose !== 'backward_fall' ? 0.24 : 0),
                }
              })()
            : getUprightCabinetFootprint(layoutMode, activeDrawerState)
          const cosD = Math.cos(yawDelta)
          const sinD = Math.sin(yawDelta)
          let minTLocal = Infinity
          let maxTLocal = -Infinity
          let minZCorr = Infinity
          let maxZCorr = -Infinity
          const cornerX = [-cabFoot.hw, cabFoot.hw]
          const cornerZ = [-cabFoot.hb, cabFoot.hf]
          for (let ix = 0; ix < 2; ix += 1) {
            for (let iz = 0; iz < 2; iz += 1) {
              const lx = cornerX[ix]
              const lz = cornerZ[iz]
              const tRot = lx * cosD + lz * sinD
              const zRot = -lx * sinD + lz * cosD
              if (tRot < minTLocal) minTLocal = tRot
              if (tRot > maxTLocal) maxTLocal = tRot
              if (zRot < minZCorr) minZCorr = zRot
              if (zRot > maxZCorr) maxZCorr = zRot
            }
          }
          effHalfWidth = (maxTLocal - minTLocal) * 0.5 * scale
          effHalfBack = -minZCorr * scale
          effHalfFront = maxZCorr * scale
          maxDepth = Math.max(cabFoot.hb, cabFoot.hf)
          effectiveWallGap =
            activePose === 'wall_supported_fall' || activePose === 'upper_corner_tilted'
              ? 0.016
              : layoutMode === 'across_corridor'
                ? 0.28 + Math.abs(cabinetMeta.jitterNorm) * 0.14
                : layoutMode === 'leaning_left' || layoutMode === 'leaning_right'
                  ? 0.018
                  : layoutMode === 'angled_wall' || layoutMode === 'facing_wall'
                    ? 0.024
                    : spec.wallGap
        } else {
          const absYaw = Math.abs(yawDelta)
          const cosY = Math.abs(Math.cos(absYaw))
          const sinY = Math.abs(Math.sin(absYaw))
          maxDepth = Math.max(spec.halfDepthBack, spec.halfDepthFront)
          effHalfWidth = (spec.halfWidth * cosY + maxDepth * sinY) * scale
          effHalfBack = (spec.halfDepthBack * cosY + spec.halfWidth * sinY) * scale
          effHalfFront = (spec.halfDepthFront * cosY + spec.halfWidth * sinY) * scale
        }

        const minAllowedT = minT + effHalfWidth
        const maxAllowedT = maxT - effHalfWidth
        if (minAllowedT > maxAllowedT) {
          continue
        }

        // Anchor wall-normal distance from cell center so back/damaged edge stays cleanly inside/against +/-2.0 wall face
        const normalDist = CELL_HALF - effectiveWallGap - effHalfBack

        // Ensure navigable passage remains generous across this cell (including opposite pilaster margin)
        const frontEdgeInCell = normalDist - effHalfFront // relative to cell center toward +normal
        const hasOppositeWall = isWallAt(grid, row - wallDir.dRow, col - wallDir.dCol)
        const oppPilasterReach =
          hasOppositeWall && isEvenWallNode(grid, row - wallDir.dRow, col - wallDir.dCol)
            ? PILASTER_PLINTH_OUTER_REACH
            : 0
        if (hasOppositeWall) {
          const clearPassage = frontEdgeInCell - (-CELL_HALF + oppPilasterReach)
          if (clearPassage < MIN_CORRIDOR_PASSAGE_WIDTH) {
            continue
          }
        } else if (layoutMode === 'breadthwise' || layoutMode === 'across_corridor') {
          // Also ensure breadthwise desks and across-corridor cabinets preserve >= 1.90m inside their own cell span
          const cellClearSpan = frontEdgeInCell - (-CELL_HALF)
          if (cellClearSpan < MIN_CORRIDOR_PASSAGE_WIDTH) {
            continue
          }
        }

        // Pick lateral offset inside safe wall segment (avoid overly centered symmetrical stiffness)
        const slackT = maxAllowedT - minAllowedT
        const maxJitterShift = Math.min(slackT * 0.5, 0.55)
        const centerT = (minAllowedT + maxAllowedT) * 0.5
        const latFactor = isBrokenDesk
          ? deskMeta.lateralRoll
          : isAnyChair
            ? chairMeta.lateralRoll
            : isAnyCabinet
              ? cabinetMeta.lateralRoll
              : rng()
        const lateralT =
          slackT > 0.02 ? centerT + (latFactor - 0.5) * 2 * maxJitterShift : centerT

        const offsetX = wallDir.nx * normalDist + wallDir.tx * lateralT
        const offsetZ = wallDir.nz * normalDist + wallDir.tz * lateralT
        const worldX = col * CELL_SIZE + offsetX
        const worldZ = row * CELL_SIZE + offsetZ

        // Compute world-space axis-aligned 2D bounding box for fast exact overlap checking against nearby props
        const worldYaw = wallDir.yaw + yawDelta
        const absWorldCos = Math.abs(Math.cos(worldYaw))
        const absWorldSin = Math.abs(Math.sin(worldYaw))
        const boundHalfW = isAnyChair
          ? getChairFootprintHalfExtents(chairMeta, layoutMode, activePose).hw
          : spec.halfWidth
        const boundHalfX = (boundHalfW * absWorldCos + maxDepth * absWorldSin) * scale + 0.08
        const boundHalfZ = (maxDepth * absWorldCos + boundHalfW * absWorldSin) * scale + 0.08

        if (isAnyCabinet) {
          const activeMode = isOverturnedCabinet ? activePose : layoutMode
          const leanSide =
            !isOverturnedCabinet && layoutMode === 'leaning_left'
              ? 'left'
              : !isOverturnedCabinet && layoutMode === 'leaning_right'
                ? 'right'
                : isOverturnedCabinet && activePose === 'partially_overturned_wall'
                  ? cabinetMeta.turnSign >= 0
                    ? 'right'
                    : 'left'
                  : 'none'
          const drawerAttempts = buildDetachedDrawerAttemptPairs(
            cabinetMeta,
            activeDrawerState,
            isOverturnedCabinet
          )

          let matchedCab = null
          for (let da = 0; da < drawerAttempts.length; da += 1) {
            const { drawerState: tryDrawer, detachedPose } = drawerAttempts[da]
            const cabShapes = buildFilingCabinetColliderShapes(
              cabinetMeta,
              activeMode,
              tryDrawer,
              leanSide,
              detachedPose
            )
            const candidateWorldShapes = getWorldTransformForDescriptorShapes(
              cabShapes,
              worldX,
              worldZ,
              worldYaw,
              scale
            )
            if (
              !checkChairCellWallAndPilasterClearance(grid, row, col, candidateWorldShapes, 0.014)
            ) {
              continue
            }
            if (
              !checkCellCorridorClearanceForWorldShapes(
                grid,
                row,
                col,
                candidateWorldShapes,
                MIN_CORRIDOR_PASSAGE_WIDTH
              )
            ) {
              continue
            }
            if (overlapsPlacedProps2D(candidateWorldShapes, row, col, placedProps, null, 0.035)) {
              continue
            }
            const primary = candidateWorldShapes[0]
            const supportType = isOverturnedCabinet
              ? activePose === 'wall_supported_fall' ||
                activePose === 'upper_corner_tilted' ||
                activePose === 'partially_overturned_wall'
                ? 'wall'
                : 'floor'
              : layoutMode === 'leaning_left' || layoutMode === 'leaning_right'
                ? 'wall_base_sag'
                : layoutMode === 'across_corridor'
                  ? 'floor_corridor'
                  : 'wall'

            const descriptor = buildCabinetDescriptorObject({
              id,
              propType,
              row,
              col,
              wallSide: wallDir.name,
              offsetX,
              offsetZ,
              worldYaw,
              scale,
              cabinetMeta,
              activeMode,
              activeDrawerState: tryDrawer,
              activeDetachedDrawerPose: detachedPose,
              supportType,
              leanSide,
              shapes: cabShapes,
            })
            matchedCab = {
              descriptor,
              worldX,
              worldZ,
              boundHalfX: (primary.maxX - primary.minX) * 0.5 + 0.08,
              boundHalfZ: (primary.maxZ - primary.minZ) * 0.5 + 0.08,
              worldShapes: candidateWorldShapes,
            }
            break
          }
          if (!matchedCab) continue
          return matchedCab
        }

        if (isOverturnedChair) {
          const chairShapes = buildChairColliderShapes(chairMeta, layoutMode, activePose)
          const candidateWorldShapes = getWorldTransformForDescriptorShapes(
            chairShapes,
            worldX,
            worldZ,
            worldYaw,
            scale
          )
          if (!checkChairCellWallAndPilasterClearance(grid, row, col, candidateWorldShapes, 0.012)) {
            continue
          }
          if (overlapsPlacedProps2D(candidateWorldShapes, row, col, placedProps, null, 0.03)) {
            continue
          }

          const descriptor = buildOverturnedChairDescriptorFromMeta({
            id,
            row,
            col,
            wallSide: wallDir.name,
            offsetX,
            offsetZ,
            worldYaw,
            scale,
            chairMeta,
            activePose,
            layoutMode,
            supportType: activePose === 'wall_supported' ? 'wall' : 'floor',
            hostPropId: null,
            shapes: chairShapes,
            grid,
            placedProps,
          })

          return {
            descriptor,
            worldX,
            worldZ,
            boundHalfX,
            boundHalfZ,
            worldShapes: candidateWorldShapes,
          }
        }

        let overlapsNearby = false
        for (let pIdx = 0; pIdx < placedProps.length; pIdx += 1) {
          const other = placedProps[pIdx]
          if (Math.abs(other.descriptor.row - row) > 2 || Math.abs(other.descriptor.col - col) > 2) {
            continue
          }
          if (
            Array.isArray(other.descriptor?.validationShapes) &&
            other.descriptor.validationShapes.length > 0
          ) {
            const otherShapes = getWorldShapesForPlacedEntry(other)
            for (let os = 0; os < otherShapes.length; os += 1) {
              if (
                shapeOverlapsAABB2D(
                  otherShapes[os],
                  worldX - boundHalfX,
                  worldX + boundHalfX,
                  worldZ - boundHalfZ,
                  worldZ + boundHalfZ,
                  0.025
                )
              ) {
                overlapsNearby = true
                break
              }
            }
            if (overlapsNearby) break
          } else if (
            Math.abs(worldX - other.worldX) < boundHalfX + other.boundHalfX &&
            Math.abs(worldZ - other.worldZ) < boundHalfZ + other.boundHalfZ
          ) {
            overlapsNearby = true
            break
          }
        }
        if (overlapsNearby) continue

        const descriptor = {
          id,
          type: propType,
          row,
          col,
          wallSide: wallDir.name,
          wallMounted: spec.wallMounted,
          offsetX: Math.round(offsetX * 10000) / 10000,
          offsetZ: Math.round(offsetZ * 10000) / 10000,
          rotationYaw: Math.round(worldYaw * 10000) / 10000,
          scale: Math.round(scale * 10000) / 10000,
        }

        if (isBrokenDesk) {
          descriptor.variant = deskMeta.structuralVariant
          descriptor.damagedCorner = deskMeta.damagedCorner
          descriptor.layoutMode = layoutMode
          descriptor.drawerState = activeDrawerState
          descriptor.damageStyle = deskMeta.damageStyle
          descriptor.paperLayout = deskMeta.paperLayout
          descriptor.woodTint = deskMeta.woodTint
          descriptor.shapes = buildDeskColliderShapes(deskMeta, activeDrawerState)
        } else if (isBrokenChair) {
          descriptor.variant = chairMeta.variant
          descriptor.damagedCorner = chairMeta.damagedCorner
          descriptor.seatStyle = chairMeta.seatStyle
          descriptor.backrestStyle = chairMeta.backrestStyle
          descriptor.stretcherStyle = chairMeta.stretcherStyle
          descriptor.layoutMode = layoutMode
          descriptor.woodTint = chairMeta.woodTint
          descriptor.stabilityProfile = chairMeta.stabilityProfile
          descriptor.wobbleConfig = chairMeta.wobbleConfig
          descriptor.detachedParts = [...chairMeta.detachedParts]
          descriptor.tipOver = resolveChairTipOverData(
            chairMeta,
            layoutMode,
            yawDelta,
            scale,
            lateralT,
            minT,
            maxT,
            normalDist,
            hasOppositeWall,
            oppPilasterReach
          )
          descriptor.shapes = buildChairColliderShapes(chairMeta, layoutMode)
        }

        return {
          descriptor,
          worldX,
          worldZ,
          boundHalfX,
          boundHalfZ,
        }
      }
    }
  }

  return null
}

function addExcludedCellList(excludedKeys, list) {
  if (!Array.isArray(list)) return
  for (let i = 0; i < list.length; i += 1) {
    const item = list[i]
    if (Number.isInteger(item?.row) && Number.isInteger(item?.col)) {
      excludedKeys.add(`${item.row},${item.col}`)
    }
  }
}

function countLocalClusterNeighbors(usedKeys, row, col) {
  let count = 0
  for (let dr = -1; dr <= 1; dr += 1) {
    for (let dc = -1; dc <= 1; dc += 1) {
      if (dr === 0 && dc === 0) continue
      if (usedKeys.has(`${row + dr},${col + dc}`)) {
        count += 1
      }
    }
  }
  return count
}

/**
 * Places procedural environmental props deterministically across reachable walled path cells,
 * excluding gameplay entities (collectibles, keycards, hazards, start/exit),
 * keeping props attached to valid walls/pilaster-clear segments, and preserving corridor space.
 */
export function placeEnvironmentalProps(maze, options = {}) {
  if (!maze?.grid || !maze?.start || !maze?.exit) {
    return []
  }

  const density = options?.density || 'medium'
  const targetCount =
    Number.isInteger(options?.count) && options.count >= 0
      ? options.count
      : PROP_COUNTS_BY_DENSITY[density] || PROP_COUNTS_BY_DENSITY.medium

  if (targetCount === 0) {
    return []
  }

  const rng = createRng(`${maze.seed ?? 0}-props-${density}`)
  const reachInfo = exploreReachableCells(maze.grid, maze.start)
  if (!reachInfo.valid || reachInfo.distances.size <= 2) {
    return []
  }

  // Deterministically resolve hazards when not passed explicitly
  // so buildMazeMeshes() and standalone callers obey identical exclusions.
  const hazardList = Array.isArray(options?.hazards)
    ? options.hazards
    : Array.isArray(maze.hazards)
      ? maze.hazards
      : placeHazards(maze)

  const collectibleSource = options?.collectibles || maze.collectibles
  const keycardList = Array.isArray(options?.keycards)
    ? options.keycards
    : maze.keycards

  const excludedKeys = new Set([
    `${maze.start.row},${maze.start.col}`,
    `${maze.exit.row},${maze.exit.col}`,
  ])

  addExcludedCellList(excludedKeys, hazardList)
  addExcludedCellList(excludedKeys, collectibleSource?.items)
  addExcludedCellList(excludedKeys, collectibleSource?.coins)
  addExcludedCellList(excludedKeys, collectibleSource?.powerUps)
  addExcludedCellList(excludedKeys, keycardList)
  addExcludedCellList(excludedKeys, options?.hidingSpots || maze.hidingSpots)
  addExcludedCellList(excludedKeys, options?.excludedCells)

  // Softly deprioritize immediate start/exit threshold neighbors so entrances and exit gates feel unobstructed
  const softAvoidKeys = new Set()
  for (let i = 0; i < ORTHOGONAL_NEIGHBORS.length; i += 1) {
    const dir = ORTHOGONAL_NEIGHBORS[i]
    const er = maze.exit.row + dir.dRow
    const ec = maze.exit.col + dir.dCol
    if (maze.grid[er]?.[ec] === CELL_TYPES.PATH) {
      softAvoidKeys.add(`${er},${ec}`)
    }
  }

  const candidateMap = new Map()
  const primaryPool = []
  const fallbackPool = []

  reachInfo.distances.forEach((dist, key) => {
    if (excludedKeys.has(key)) return
    const { row, col } = parseKey(key)
    if (maze.grid[row]?.[col] !== CELL_TYPES.PATH) return

    const wallNeighbors = getValidWallNeighbors(maze.grid, row, col)
    // Strictly skip open wall-less intersections so props never float in middle of foreground space
    if (wallNeighbors.length === 0) return

    const entry = { key, row, col, dist, wallNeighbors }
    candidateMap.set(key, entry)

    if (softAvoidKeys.has(key) || dist <= 1) {
      fallbackPool.push(entry)
    } else {
      primaryPool.push(entry)
    }
  })

  if (candidateMap.size === 0) {
    return []
  }

  primaryPool.sort((a, b) => a.dist - b.dist || a.row - b.row || a.col - b.col)
  fallbackPool.sort((a, b) => a.dist - b.dist || a.row - b.row || a.col - b.col)

  const orderedCandidates = [
    ...shuffleWithRng(primaryPool, rng),
    ...shuffleWithRng(fallbackPool, rng),
  ]

  const placedProps = []
  const usedKeys = new Set()
  const usedHostIds = new Set()
  const maxSafetyPass = orderedCandidates.length * 2

  // Two-pass spacing: pass 0 avoids overcrowding (>2 neighbors in 3x3 pocket),
  // pass 1 relaxes local neighbor cap only if needed to preserve density target.
  for (let pass = 0; pass < 2 && placedProps.length < targetCount; pass += 1) {
    let cursor = 0
    while (placedProps.length < targetCount && cursor < orderedCandidates.length && cursor < maxSafetyPass) {
      const candidate = orderedCandidates[cursor]
      cursor += 1
      if (usedKeys.has(candidate.key)) continue

      if (pass === 0 && countLocalClusterNeighbors(usedKeys, candidate.row, candidate.col) >= 2) {
        continue
      }

      const propType = pickWeightedProp(rng)
      const built = tryBuildPropPlacement(
        maze.grid,
        candidate.row,
        candidate.col,
        propType,
        candidate.wallNeighbors,
        rng,
        placedProps,
        `prop-${propType}-${candidate.row}-${candidate.col}-${placedProps.length}`,
        { usedHostIds, allowPairedReanchor: true }
      )

      if (!built) continue

      if (built.descriptor.hostPropId) {
        usedHostIds.add(built.descriptor.hostPropId)
      } else {
        usedKeys.add(candidate.key)
      }
      placedProps.push(built)

      // Occasional contextual companion prop in an adjacent valid walled cell
      if (
        pass === 0 &&
        placedProps.length < targetCount &&
        !built.descriptor.hostPropId &&
        countLocalClusterNeighbors(usedKeys, candidate.row, candidate.col) === 0 &&
        rng() < 0.35
      ) {
        const shuffledNeighbors = shuffleWithRng([...ORTHOGONAL_NEIGHBORS], rng)
        const preferredCompanions = PROP_PLACEMENT_SPECS[propType]?.companions || null

        for (let nIdx = 0; nIdx < shuffledNeighbors.length; nIdx += 1) {
          const nDir = shuffledNeighbors[nIdx]
          const nr = candidate.row + nDir.dRow
          const nc = candidate.col + nDir.dCol
          const nKey = `${nr},${nc}`
          const nCandidate = candidateMap.get(nKey)

          if (!nCandidate || usedKeys.has(nKey) || softAvoidKeys.has(nKey)) {
            continue
          }
          if (countLocalClusterNeighbors(usedKeys, nr, nc) >= 2) {
            continue
          }

          const secondaryType = pickWeightedProp(rng, preferredCompanions)
          const companion = tryBuildPropPlacement(
            maze.grid,
            nr,
            nc,
            secondaryType,
            nCandidate.wallNeighbors,
            rng,
            placedProps,
            `prop-cluster-${secondaryType}-${nr}-${nc}-${placedProps.length}`,
            { usedHostIds, allowPairedReanchor: true }
          )

          if (companion) {
            if (companion.descriptor.hostPropId) {
              usedHostIds.add(companion.descriptor.hostPropId)
            } else {
              usedKeys.add(nKey)
            }
            placedProps.push(companion)
            break
          }
        }
      }
    }
  }

  return placedProps.map((item) => item.descriptor)
}

/**
 * Sandbox-aware environmental prop placement with exact per-type quantities,
 * placement preferences, strict vs fallback control, and structured report.
 */
export function placeEnvironmentalPropsWithReport(maze, options = {}) {
  const safeOptions = options && typeof options === 'object' ? options : {}
  const explicitPlacements = Array.isArray(safeOptions?.placements) ? safeOptions.placements : []
  const hasSandboxControl = Boolean(
    safeOptions.perTypeQuantities ||
      Array.isArray(safeOptions.enabledTypes) ||
      safeOptions.placementPreferences ||
      explicitPlacements.length > 0
  )

  if (!hasSandboxControl) {
    const props = placeEnvironmentalProps(maze, safeOptions).map((d) => ({
      ...d,
      isManual: false,
      placementOrigin: 'automatic',
      manualId: null,
      placementPreference: 'auto',
    }))
    const placedByType = {}
    for (let i = 0; i < props.length; i += 1) {
      const t = props[i].type
      placedByType[t] = (placedByType[t] || 0) + 1
    }
    return {
      props,
      report: {
        requestedTotal: props.length,
        placedTotal: props.length,
        missingTotal: 0,
        requestedByType: { ...placedByType },
        placedByType,
        missingByType: {},
        preferencesByType: {},
        failures: [],
        fullySatisfied: true,
      },
    }
  }

  const allPropSet = new Set(Object.values(PROP_TYPES))
  const enabledTypes = Array.isArray(safeOptions.enabledTypes)
    ? Array.from(new Set(safeOptions.enabledTypes.filter((t) => allPropSet.has(t))))
    : Object.values(PROP_TYPES)

  if (!maze?.grid || !maze?.start || !maze?.exit || (enabledTypes.length === 0 && explicitPlacements.length === 0)) {
    return {
      props: [],
      report: {
        requestedTotal: 0,
        placedTotal: 0,
        missingTotal: 0,
        requestedByType: {},
        placedByType: {},
        missingByType: {},
        preferencesByType: {},
        failures: [],
        fullySatisfied: true,
      },
    }
  }

  const reachInfo = exploreReachableCells(maze.grid, maze.start)
  const walkableCount = reachInfo?.distances?.size || 0
  const density = safeOptions.density || 'medium'
  const autoBudget = Math.min(
    PROP_COUNTS_BY_DENSITY[density] || PROP_COUNTS_BY_DENSITY.medium,
    Math.max(enabledTypes.length, Math.floor(walkableCount * 0.35))
  )

  const perTypeQuantities = safeOptions.perTypeQuantities || {}
  const requestedByType = {}
  const autoTypes = []
  let explicitSum = 0

  for (let i = 0; i < enabledTypes.length; i += 1) {
    const t = enabledTypes[i]
    const rawQ = perTypeQuantities[t]
    if (rawQ !== null && rawQ !== undefined && Number.isFinite(Number(rawQ))) {
      const q = Math.max(0, Math.floor(Number(rawQ)))
      requestedByType[t] = q
      explicitSum += q
    } else {
      autoTypes.push(t)
    }
  }

  if (autoTypes.length > 0) {
    const remainingBudget = Math.max(autoTypes.length, autoBudget - explicitSum)
    const perAuto = Math.max(1, Math.min(6, Math.floor(remainingBudget / autoTypes.length)))
    for (let i = 0; i < autoTypes.length; i += 1) {
      requestedByType[autoTypes[i]] = perAuto
    }
  }

  const globalMax = Number.isFinite(safeOptions.globalMax)
    ? Math.max(0, Math.floor(safeOptions.globalMax))
    : 120

  const targetSlots = []
  const maxPerType = Math.max(0, ...Object.values(requestedByType))
  for (let wave = 0; wave < maxPerType && targetSlots.length < globalMax; wave += 1) {
    for (let i = 0; i < enabledTypes.length && targetSlots.length < globalMax; i += 1) {
      const t = enabledTypes[i]
      if (wave < (requestedByType[t] || 0)) {
        targetSlots.push(t)
      }
    }
  }

  if (
    (targetSlots.length === 0 && explicitPlacements.length === 0) ||
    !reachInfo.valid ||
    reachInfo.distances.size <= 2
  ) {
    const placedByType = Object.fromEntries(enabledTypes.map((t) => [t, 0]))
    const missingByType = {}
    let missingTotal = 0
    for (const t of enabledTypes) {
      missingByType[t] = requestedByType[t] || 0
      missingTotal += missingByType[t]
    }
    return {
      props: [],
      report: {
        requestedTotal: targetSlots.length,
        placedTotal: 0,
        missingTotal,
        requestedByType,
        placedByType,
        missingByType,
        preferencesByType: {},
        failures:
          !reachInfo.valid || reachInfo.distances.size <= 2
            ? [{ stage: 'reachability', reason: 'insufficient_reachable_cells' }]
            : [],
        fullySatisfied: missingTotal === 0 && (!reachInfo.valid || reachInfo.distances.size <= 2 ? false : true),
      },
    }
  }

  const rng = createRng(`${maze.seed ?? 0}-props-sandbox`)
  const hazardList = Array.isArray(safeOptions.hazards)
    ? safeOptions.hazards
    : Array.isArray(maze.hazards)
      ? maze.hazards
      : []
  const collectibleSource = safeOptions.collectibles || maze.collectibles
  const keycardList = Array.isArray(safeOptions.keycards)
    ? safeOptions.keycards
    : maze.keycards
  const hidingList = Array.isArray(safeOptions.hidingSpots)
    ? safeOptions.hidingSpots
    : maze.hidingSpots

  const excludedKeys = new Set([
    `${maze.start.row},${maze.start.col}`,
    `${maze.exit.row},${maze.exit.col}`,
  ])
  addExcludedCellList(excludedKeys, hazardList)
  addExcludedCellList(excludedKeys, collectibleSource?.items)
  addExcludedCellList(excludedKeys, collectibleSource?.coins)
  addExcludedCellList(excludedKeys, collectibleSource?.powerUps)
  addExcludedCellList(excludedKeys, keycardList)
  addExcludedCellList(excludedKeys, hidingList)
  addExcludedCellList(excludedKeys, safeOptions.excludedCells)

  const candidates = []
  reachInfo.distances.forEach((dist, key) => {
    if (excludedKeys.has(key)) return
    const { row, col } = parseKey(key)
    if (maze.grid[row]?.[col] !== CELL_TYPES.PATH) return
    if (dist < 1) return
    const wallNeighbors = getValidWallNeighbors(maze.grid, row, col)
    if (wallNeighbors.length === 0) return
    candidates.push({ key, row, col, dist, wallNeighbors })
  })

  candidates.sort((a, b) => a.dist - b.dist || a.row - b.row || a.col - b.col)
  const shuffledCandidates = shuffleWithRng(candidates, rng)

  const placedProps = []
  const usedKeys = new Set()
  const usedHostIds = new Set()
  const placedByType = Object.fromEntries(enabledTypes.map((t) => [t, 0]))
  const prefStats = {}
  const placementPreferences = safeOptions.placementPreferences || {}
  const allowFallback = Boolean(safeOptions.allowFallback)
  const failures = []

  for (const t of enabledTypes) {
    prefStats[t] = {
      preference: placementPreferences[t] || safeOptions.placementPreference || 'auto',
      requested: requestedByType[t] || 0,
      achievedCount: 0,
      fallbackCount: 0,
      failedCount: 0,
    }
  }

  const staticEntities = [
    ...hazardList,
    ...(keycardList || []),
    ...(collectibleSource?.items || []),
    ...(hidingList || []),
  ]

  const rows = maze.grid.length
  const cols = maze.grid[0]?.length || 0
  const startKey = `${maze.start.row},${maze.start.col}`
  const exitKey = `${maze.exit.row},${maze.exit.col}`

  // Handle explicit manual placements first with structured validation & origin tracking
  for (let i = 0; i < explicitPlacements.length; i += 1) {
    const req = explicitPlacements[i]
    if (!req || !req.type || !Number.isInteger(req.row) || !Number.isInteger(req.col)) {
      failures.push({
        type: req?.type || null,
        row: req?.row,
        col: req?.col,
        manualId: req?.id || null,
        isManual: true,
        placementOrigin: 'manual',
        stage: 'manual_validation',
        reason: 'invalid_manual_coordinates',
      })
      continue
    }
    if (perTypeQuantities[req.type] === 0) {
      failures.push({
        type: req.type,
        row: req.row,
        col: req.col,
        manualId: req.id || null,
        isManual: true,
        placementOrigin: 'manual',
        stage: 'manual_validation',
        reason: 'quantity_zero_conflict',
      })
      continue
    }
    const key = `${req.row},${req.col}`
    if (req.row < 0 || req.row >= rows || req.col < 0 || req.col >= cols) {
      failures.push({
        type: req.type,
        row: req.row,
        col: req.col,
        manualId: req.id || null,
        isManual: true,
        placementOrigin: 'manual',
        stage: 'manual_validation',
        reason: 'out_of_bounds',
      })
      continue
    }
    if (key === startKey || key === exitKey) {
      failures.push({
        type: req.type,
        row: req.row,
        col: req.col,
        manualId: req.id || null,
        isManual: true,
        placementOrigin: 'manual',
        stage: 'manual_validation',
        reason: 'start_or_exit_cell',
      })
      continue
    }
    if (maze.grid[req.row]?.[req.col] !== CELL_TYPES.PATH) {
      failures.push({
        type: req.type,
        row: req.row,
        col: req.col,
        manualId: req.id || null,
        isManual: true,
        placementOrigin: 'manual',
        stage: 'manual_validation',
        reason: 'wall_cell',
      })
      continue
    }
    if (usedKeys.has(key)) {
      failures.push({
        type: req.type,
        row: req.row,
        col: req.col,
        manualId: req.id || null,
        isManual: true,
        placementOrigin: 'manual',
        stage: 'manual_validation',
        reason: 'duplicate_manual_coordinate',
      })
      continue
    }
    if (excludedKeys.has(key)) {
      failures.push({
        type: req.type,
        row: req.row,
        col: req.col,
        manualId: req.id || null,
        isManual: true,
        placementOrigin: 'manual',
        stage: 'manual_validation',
        reason: 'entity_collision',
      })
      continue
    }
    const wallNeighbors = getValidWallNeighbors(maze.grid, req.row, req.col)
    if (wallNeighbors.length === 0) {
      failures.push({
        type: req.type,
        row: req.row,
        col: req.col,
        manualId: req.id || null,
        isManual: true,
        placementOrigin: 'manual',
        stage: 'manual_validation',
        reason: 'no_adjacent_wall',
      })
      continue
    }
    const built = tryBuildPropPlacement(
      maze.grid,
      req.row,
      req.col,
      req.type,
      wallNeighbors,
      rng,
      placedProps,
      `prop-${req.type}-${req.row}-${req.col}-${placedProps.length}`,
      { usedHostIds, allowPairedReanchor: false }
    )
    if (!built) {
      failures.push({
        type: req.type,
        row: req.row,
        col: req.col,
        manualId: req.id || null,
        isManual: true,
        placementOrigin: 'manual',
        stage: 'manual_validation',
        reason: 'no_valid_wall_clearance',
      })
      continue
    }
    if (built.descriptor.hostPropId) {
      usedHostIds.add(built.descriptor.hostPropId)
    }

    built.descriptor.isManual = true
    built.descriptor.placementOrigin = 'manual'
    built.descriptor.manualId = req.id || null
    built.descriptor.placementPreference =
      req.placementPreference || placementPreferences[req.type] || 'manual'

    placedProps.push(built)
    usedKeys.add(key)
    placedByType[req.type] = (placedByType[req.type] || 0) + 1
    if (!enabledTypes.includes(req.type)) {
      enabledTypes.push(req.type)
    }
    const remIdx = targetSlots.indexOf(req.type)
    if (remIdx !== -1) {
      targetSlots.splice(remIdx, 1)
    } else {
      requestedByType[req.type] = (requestedByType[req.type] || 0) + 1
    }
    if (!prefStats[req.type]) {
      prefStats[req.type] = {
        preference: built.descriptor.placementPreference,
        requested: requestedByType[req.type] || 0,
        achievedCount: 0,
        fallbackCount: 0,
        failedCount: 0,
      }
    } else {
      prefStats[req.type].requested = requestedByType[req.type] || 0
    }
    prefStats[req.type].achievedCount += 1
  }

  for (let sIdx = 0; sIdx < targetSlots.length; sIdx += 1) {
    const propType = targetSlots[sIdx]
    const pref = prefStats[propType].preference
    const available = shuffledCandidates.filter((c) => !usedKeys.has(c.key))

    let orderedPool = available
    let preferredCount = available.length
    let fallbackUsedFromSort = false
    let prefFailureReason = null

    if (pref !== 'auto') {
      const prefRes = sortCandidatesByPreference(available, pref, {
        grid: maze.grid,
        rows: maze.rows ?? maze.grid.length,
        cols: maze.cols ?? maze.grid[0]?.length,
        start: maze.start,
        exit: maze.exit,
        maxDistance: reachInfo.maxDistance,
        placedInstances: placedProps
          .filter((p) => p.descriptor.type === propType)
          .map((p) => p.descriptor),
        allEntities: [
          ...staticEntities,
          ...placedProps.map((p) => p.descriptor),
        ],
        allowFallback,
      })
      orderedPool = prefRes.sortedCandidates
      preferredCount = prefRes.preferredCount
      fallbackUsedFromSort = prefRes.fallbackUsed
      prefFailureReason = prefRes.reason || null
    }

    if (orderedPool.length === 0) {
      prefStats[propType].failedCount += 1
      failures.push({
        type: propType,
        isManual: false,
        placementOrigin: 'automatic',
        stage: 'preference_placement',
        reason: prefFailureReason || 'insufficient_valid_walled_cells',
      })
      continue
    }

    let builtEntry = null
    let builtIndex = 0
    for (let cIdx = 0; cIdx < orderedPool.length; cIdx += 1) {
      const candidate = orderedPool[cIdx]
      const built = tryBuildPropPlacement(
        maze.grid,
        candidate.row,
        candidate.col,
        propType,
        candidate.wallNeighbors,
        rng,
        placedProps,
        `prop-${propType}-${candidate.row}-${candidate.col}-${placedProps.length}`,
        {
          usedHostIds,
          allowPairedReanchor: true,
          requireSameOrAdjacentCell: pref !== 'auto',
        }
      )
      if (built) {
        builtEntry = { built, key: candidate.key }
        builtIndex = cIdx
        break
      }
    }

    if (!builtEntry) {
      prefStats[propType].failedCount += 1
      failures.push({
        type: propType,
        isManual: false,
        placementOrigin: 'automatic',
        stage: 'wall_clearance',
        reason: 'no_valid_wall_clearance',
      })
      continue
    }

    builtEntry.built.descriptor.isManual = false
    builtEntry.built.descriptor.placementOrigin = 'automatic'
    builtEntry.built.descriptor.manualId = null
    builtEntry.built.descriptor.placementPreference = pref

    if (builtEntry.built.descriptor.hostPropId) {
      usedHostIds.add(builtEntry.built.descriptor.hostPropId)
    } else {
      usedKeys.add(builtEntry.key)
    }
    placedProps.push(builtEntry.built)
    placedByType[propType] = (placedByType[propType] || 0) + 1
    if (pref !== 'auto' && (fallbackUsedFromSort || builtIndex >= preferredCount)) {
      prefStats[propType].fallbackCount += 1
    } else {
      prefStats[propType].achievedCount += 1
    }
  }

  const missingByType = {}
  let placedTotal = 0
  let missingTotal = 0
  let requestedTotal = 0
  const preferencesByType = {}

  for (const t of enabledTypes) {
    const req = requestedByType[t] || 0
    const plc = placedByType[t] || 0
    const mis = Math.max(0, req - plc)
    requestedTotal += req
    placedTotal += plc
    missingByType[t] = mis
    missingTotal += mis

    const stat = prefStats[t]
    preferencesByType[t] = {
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

  return {
    props: placedProps.map((item) => item.descriptor),
    report: {
      requestedTotal,
      placedTotal,
      missingTotal,
      requestedByType,
      placedByType,
      missingByType,
      preferencesByType,
      failures,
      fullySatisfied: missingTotal === 0 && failures.length === 0,
    },
  }
}

const VALID_PROP_TYPE_SET = new Set(Object.values(PROP_TYPES))

/**
 * Validates whether a manual environmental prop placement at `(row, col)` satisfies
 * maze topology constraints (walkable corridor, non-start/exit, adjacent wall, and
 * wall/pilaster/corridor clearance >= 1.90m).
 */
export function validateEnvironmentalPropManualPlacement(maze, propType, row, col, options = {}) {
  const grid = maze?.grid
  if (!Array.isArray(grid) || grid.length === 0 || !Array.isArray(grid[0]) || !maze?.start || !maze?.exit) {
    return { valid: false, reason: 'invalid_maze_structure' }
  }
  if (!propType || !VALID_PROP_TYPE_SET.has(propType)) {
    return { valid: false, reason: 'unsupported_prop_type' }
  }
  if (!Number.isInteger(row) || !Number.isInteger(col)) {
    return { valid: false, reason: 'invalid_manual_coordinates' }
  }
  const rows = grid.length
  const cols = grid[0].length
  if (row < 0 || row >= rows || col < 0 || col >= cols) {
    return { valid: false, reason: 'out_of_bounds' }
  }
  if ((maze.start.row === row && maze.start.col === col) || (maze.exit.row === row && maze.exit.col === col)) {
    return { valid: false, reason: 'start_or_exit_cell' }
  }
  if (grid[row]?.[col] !== CELL_TYPES.PATH) {
    return { valid: false, reason: 'wall_cell' }
  }
  const wallNeighbors = getValidWallNeighbors(grid, row, col)
  if (wallNeighbors.length === 0) {
    return { valid: false, reason: 'no_adjacent_wall' }
  }
  const rng = createRng(`${maze.seed ?? 0}-validate-prop-${propType}-${row}-${col}`)
  const built = tryBuildPropPlacement(
    grid,
    row,
    col,
    propType,
    wallNeighbors,
    rng,
    Array.isArray(options?.placedProps) ? options.placedProps : [],
    `validate-prop-${propType}-${row}-${col}`,
    { usedHostIds: new Set(), allowPairedReanchor: false }
  )
  if (!built) {
    return { valid: false, reason: 'no_valid_wall_clearance' }
  }
  return { valid: true, reason: null }
}

