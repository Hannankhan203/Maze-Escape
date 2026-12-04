import { CELL_TYPES } from '../generation/mazeConfig.js'
import { isWithinBounds } from './gridBounds.js'

export const POWERUP_TYPES = {
  WALL_PASS: 'wall_pass',
  ECHO_REVEAL: 'echo_reveal',
  COIN_MAGNET: 'coin_magnet',
}

export const POWERUP_CONFIG = {
  [POWERUP_TYPES.WALL_PASS]: {
    type: POWERUP_TYPES.WALL_PASS,
    label: 'Wall Pass',
    shortLabel: 'Phase',
    shortcut: 'Space',
    description: 'Cross one interior wall on your next blocked move.',
    durationMs: 0,
  },
  [POWERUP_TYPES.ECHO_REVEAL]: {
    type: POWERUP_TYPES.ECHO_REVEAL,
    label: 'Echo Reveal',
    shortLabel: 'Echo',
    shortcut: 'E',
    description: 'Reveals the BFS shortest route to the exit gate.',
    durationMs: 4500,
  },
  [POWERUP_TYPES.COIN_MAGNET]: {
    type: POWERUP_TYPES.COIN_MAGNET,
    label: 'Coin Magnet',
    shortLabel: 'Magnet',
    shortcut: 'Q',
    description: 'Pulls nearby unobstructed coins within 2 tiles.',
    durationMs: 6000,
    radius: 2,
  },
}

export function createInitialInventory() {
  return {
    [POWERUP_TYPES.WALL_PASS]: 0,
    [POWERUP_TYPES.ECHO_REVEAL]: 0,
    [POWERUP_TYPES.COIN_MAGNET]: 0,
  }
}

export function createInitialActiveEffects() {
  return {
    wallPassArmed: false,
    echoRevealRemainingMs: 0,
    magnetRemainingMs: 0,
  }
}

/**
 * Checks whether a single-use Wall Pass can cross an interior wall tile
 * at (wallRow, wallCol) along `delta` and land on a walkable tile beyond it.
 * Outer boundary walls and multi-wall blocks are always rejected.
 */
export function resolveWallPassStep(grid, wallRow, wallCol, delta) {
  if (!Array.isArray(grid) || grid.length < 3 || !delta) {
    return { allowed: false, reason: 'invalid', landing: null }
  }

  const rows = grid.length
  const cols = grid[0]?.length || 0

  // Never allow crossing the outer maze perimeter
  const isOuterBoundary =
    wallRow <= 0 ||
    wallRow >= rows - 1 ||
    wallCol <= 0 ||
    wallCol >= cols - 1

  if (isOuterBoundary) {
    return { allowed: false, reason: 'boundary', landing: null }
  }

  const beyondRow = wallRow + delta.row
  const beyondCol = wallCol + delta.col

  if (!isWithinBounds(grid, beyondRow, beyondCol)) {
    return { allowed: false, reason: 'boundary', landing: null }
  }

  if (grid[beyondRow][beyondCol] !== CELL_TYPES.PATH) {
    return { allowed: false, reason: 'wall', landing: null }
  }

  return {
    allowed: true,
    reason: null,
    wallTile: { row: wallRow, col: wallCol },
    landing: { row: beyondRow, col: beyondCol },
  }
}
