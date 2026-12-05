import { CELL_TYPES } from './mazeConfig.js'
import { CELL_SIZE } from '../world/worldCoords.js'
import {
  NAV_CLEARANCE_MARGIN,
  getNavigationClearanceRadius,
  isPointClearInMaze,
  isSegmentClearInMaze,
} from '../world/gridCollision.js'

const MAX_BFS_GENERATION = 0xfffffff0
const SUBCELL_DIVISIONS = 15
const SUBCELL_SQRT2 = Math.SQRT2
const SUBCELL_DIRS = [
  [-1, 0, 1],
  [1, 0, 1],
  [0, -1, 1],
  [0, 1, 1],
  [-1, -1, SUBCELL_SQRT2],
  [-1, 1, SUBCELL_SQRT2],
  [1, -1, SUBCELL_SQRT2],
  [1, 1, SUBCELL_SQRT2],
]

let bfsCapacity = 0
let bfsVisitedStamp = new Uint32Array(0)
let bfsParentIdx = new Int32Array(0)
let bfsQueueIdx = new Int32Array(0)
let bfsDistanceIdx = new Int32Array(0)
let bfsGeneration = 0

let subCapacity = 0
let subOpenStamp = new Uint32Array(0)
let subClosedStamp = new Uint32Array(0)
let subClearStamp = new Uint32Array(0)
let subClearState = new Uint8Array(0)
let subGScore = new Float32Array(0)
let subParentIdx = new Int32Array(0)
let subHeapNodes = new Int32Array(0)
let subHeapF = new Float32Array(0)
let subHeapH = new Float32Array(0)
let subGeneration = 0

let corridorCellCapacity = 0
let corridorCellStamp = new Uint32Array(0)
let corridorCellGen = 0

let validatedGridCache = new WeakMap()

/**
 * Resets reusable pathfinder scratch buffers and validation cache.
 */
export function resetPathfinderState() {
  bfsCapacity = 0
  bfsVisitedStamp = new Uint32Array(0)
  bfsParentIdx = new Int32Array(0)
  bfsQueueIdx = new Int32Array(0)
  bfsDistanceIdx = new Int32Array(0)
  bfsGeneration = 0

  subCapacity = 0
  subOpenStamp = new Uint32Array(0)
  subClosedStamp = new Uint32Array(0)
  subClearStamp = new Uint32Array(0)
  subClearState = new Uint8Array(0)
  subGScore = new Float32Array(0)
  subParentIdx = new Int32Array(0)
  subHeapNodes = new Int32Array(0)
  subHeapF = new Float32Array(0)
  subHeapH = new Float32Array(0)
  subGeneration = 0

  corridorCellCapacity = 0
  corridorCellStamp = new Uint32Array(0)
  corridorCellGen = 0

  validatedGridCache = new WeakMap()
}

function nextBfsStamp(requiredCells) {
  if (requiredCells > bfsCapacity) {
    bfsCapacity = requiredCells
    bfsVisitedStamp = new Uint32Array(bfsCapacity)
    bfsParentIdx = new Int32Array(bfsCapacity)
    bfsQueueIdx = new Int32Array(bfsCapacity)
    bfsDistanceIdx = new Int32Array(bfsCapacity)
    bfsGeneration = 1
    return bfsGeneration
  }

  if (bfsGeneration >= MAX_BFS_GENERATION) {
    bfsVisitedStamp.fill(0)
    bfsGeneration = 1
    return bfsGeneration
  }

  bfsGeneration += 1
  return bfsGeneration
}

function isValidCoord(coord, rows, cols) {
  return (
    Boolean(coord) &&
    Number.isInteger(coord.row) &&
    Number.isInteger(coord.col) &&
    coord.row >= 0 &&
    coord.row < rows &&
    coord.col >= 0 &&
    coord.col < cols
  )
}

function isValidGrid(grid) {
  if (!Array.isArray(grid) || grid.length < 3) {
    return { valid: false, reason: 'Grid must be a non-empty 2D array.' }
  }

  const rowCount = grid.length
  const colCount = Array.isArray(grid[0]) ? grid[0].length : 0
  if (colCount < 3) {
    return { valid: false, reason: 'Grid rows must contain at least 3 cells.' }
  }

  const cached = validatedGridCache.get(grid)
  if (cached && cached.rows === rowCount && cached.cols === colCount) {
    let shapeIntact = true
    for (let r = 1; r < rowCount; r += 1) {
      const row = grid[r]
      if (!Array.isArray(row) || row.length !== colCount) {
        shapeIntact = false
        break
      }
    }
    if (shapeIntact) {
      return cached
    }
  }

  for (let r = 0; r < rowCount; r += 1) {
    const row = grid[r]
    if (!Array.isArray(row) || row.length !== colCount) {
      return { valid: false, reason: 'Grid must be rectangular.' }
    }
    for (let c = 0; c < colCount; c += 1) {
      const cell = row[c]
      if (cell !== CELL_TYPES.PATH && cell !== CELL_TYPES.WALL) {
        return {
          valid: false,
          reason: `Invalid cell value at (${r}, ${c}).`,
        }
      }
    }
  }

  const result = { valid: true, rows: rowCount, cols: colCount }
  validatedGridCache.set(grid, result)
  return result
}

function toKey(row, col) {
  return `${row},${col}`
}

/**
 * Finds the shortest walkable path between start and exit using BFS.
 * Handles malformed grids or coordinates safely without throwing.
 */
export function findShortestPath(grid, start, exit) {
  const gridCheck = isValidGrid(grid)
  if (!gridCheck.valid) {
    return {
      found: false,
      path: [],
      distance: -1,
      visitedCount: 0,
      error: gridCheck.reason,
    }
  }

  const { rows, cols } = gridCheck

  if (!isValidCoord(start, rows, cols) || !isValidCoord(exit, rows, cols)) {
    return {
      found: false,
      path: [],
      distance: -1,
      visitedCount: 0,
      error: 'Start or exit coordinate is out of bounds.',
    }
  }

  if (grid[start.row][start.col] !== CELL_TYPES.PATH) {
    return {
      found: false,
      path: [],
      distance: -1,
      visitedCount: 0,
      error: 'Start coordinate is blocked by a wall.',
    }
  }

  if (grid[exit.row][exit.col] !== CELL_TYPES.PATH) {
    return {
      found: false,
      path: [],
      distance: -1,
      visitedCount: 0,
      error: 'Exit coordinate is blocked by a wall.',
    }
  }

  const startIdx = start.row * cols + start.col
  const exitIdx = exit.row * cols + exit.col

  if (startIdx === exitIdx) {
    return {
      found: true,
      path: [{ row: start.row, col: start.col }],
      distance: 0,
      visitedCount: 1,
      error: null,
    }
  }

  const stamp = nextBfsStamp(rows * cols)
  bfsVisitedStamp[startIdx] = stamp
  bfsParentIdx[startIdx] = -1
  bfsQueueIdx[0] = startIdx

  let head = 0
  let tail = 1
  let visitedCount = 1

  while (head < tail) {
    const currentIdx = bfsQueueIdx[head]
    head += 1

    if (currentIdx === exitIdx) {
      let pathLen = 0
      let trace = exitIdx
      while (trace !== -1) {
        pathLen += 1
        trace = bfsParentIdx[trace]
      }

      const path = new Array(pathLen)
      trace = exitIdx
      for (let p = pathLen - 1; p >= 0; p -= 1) {
        const r = (trace / cols) | 0
        const c = trace - r * cols
        path[p] = { row: r, col: c }
        trace = bfsParentIdx[trace]
      }

      return {
        found: true,
        path,
        distance: pathLen - 1,
        visitedCount,
        error: null,
      }
    }

    const curRow = (currentIdx / cols) | 0
    const curCol = currentIdx - curRow * cols

    // Preserve exact DIRECTIONS traversal order: up (-1,0), down (+1,0), left (0,-1), right (0,+1)
    if (curRow > 0 && grid[curRow - 1][curCol] === CELL_TYPES.PATH) {
      const nextIdx = currentIdx - cols
      if (bfsVisitedStamp[nextIdx] !== stamp) {
        bfsVisitedStamp[nextIdx] = stamp
        bfsParentIdx[nextIdx] = currentIdx
        bfsQueueIdx[tail] = nextIdx
        tail += 1
        visitedCount += 1
      }
    }

    if (curRow + 1 < rows && grid[curRow + 1][curCol] === CELL_TYPES.PATH) {
      const nextIdx = currentIdx + cols
      if (bfsVisitedStamp[nextIdx] !== stamp) {
        bfsVisitedStamp[nextIdx] = stamp
        bfsParentIdx[nextIdx] = currentIdx
        bfsQueueIdx[tail] = nextIdx
        tail += 1
        visitedCount += 1
      }
    }

    if (curCol > 0 && grid[curRow][curCol - 1] === CELL_TYPES.PATH) {
      const nextIdx = currentIdx - 1
      if (bfsVisitedStamp[nextIdx] !== stamp) {
        bfsVisitedStamp[nextIdx] = stamp
        bfsParentIdx[nextIdx] = currentIdx
        bfsQueueIdx[tail] = nextIdx
        tail += 1
        visitedCount += 1
      }
    }

    if (curCol + 1 < cols && grid[curRow][curCol + 1] === CELL_TYPES.PATH) {
      const nextIdx = currentIdx + 1
      if (bfsVisitedStamp[nextIdx] !== stamp) {
        bfsVisitedStamp[nextIdx] = stamp
        bfsParentIdx[nextIdx] = currentIdx
        bfsQueueIdx[tail] = nextIdx
        tail += 1
        visitedCount += 1
      }
    }
  }

  return {
    found: false,
    path: [],
    distance: -1,
    visitedCount,
    error: 'No valid path exists from start to exit.',
  }
}

/**
 * Explores all walkable cells reachable from start via BFS.
 * Useful for verifying connectivity and locating farthest candidate cells.
 */
export function exploreReachableCells(grid, start) {
  const gridCheck = isValidGrid(grid)
  if (!gridCheck.valid) {
    return {
      valid: false,
      reachableCount: 0,
      totalPathCells: 0,
      distances: new Map(),
      farthestCell: null,
      maxDistance: -1,
      error: gridCheck.reason,
    }
  }

  const { rows, cols } = gridCheck
  if (
    !isValidCoord(start, rows, cols) ||
    grid[start.row][start.col] !== CELL_TYPES.PATH
  ) {
    return {
      valid: false,
      reachableCount: 0,
      totalPathCells: 0,
      distances: new Map(),
      farthestCell: null,
      maxDistance: -1,
      error: 'Start coordinate is invalid or not walkable.',
    }
  }

  let totalPathCells = 0
  for (let r = 0; r < rows; r += 1) {
    const row = grid[r]
    for (let c = 0; c < cols; c += 1) {
      if (row[c] === CELL_TYPES.PATH) {
        totalPathCells += 1
      }
    }
  }

  const stamp = nextBfsStamp(rows * cols)
  const startIdx = start.row * cols + start.col
  bfsVisitedStamp[startIdx] = stamp
  bfsDistanceIdx[startIdx] = 0
  bfsQueueIdx[0] = startIdx

  let head = 0
  let tail = 1
  const distances = new Map([[toKey(start.row, start.col), 0]])

  let farthestRow = start.row
  let farthestCol = start.col
  let maxDistance = 0

  while (head < tail) {
    const currentIdx = bfsQueueIdx[head]
    head += 1
    const currentDist = bfsDistanceIdx[currentIdx]
    const curRow = (currentIdx / cols) | 0
    const curCol = currentIdx - curRow * cols

    if (currentDist > maxDistance) {
      maxDistance = currentDist
      farthestRow = curRow
      farthestCol = curCol
    }

    const nextDist = currentDist + 1

    if (curRow > 0 && grid[curRow - 1][curCol] === CELL_TYPES.PATH) {
      const nextIdx = currentIdx - cols
      if (bfsVisitedStamp[nextIdx] !== stamp) {
        bfsVisitedStamp[nextIdx] = stamp
        bfsDistanceIdx[nextIdx] = nextDist
        bfsQueueIdx[tail] = nextIdx
        tail += 1
        distances.set(toKey(curRow - 1, curCol), nextDist)
      }
    }

    if (curRow + 1 < rows && grid[curRow + 1][curCol] === CELL_TYPES.PATH) {
      const nextIdx = currentIdx + cols
      if (bfsVisitedStamp[nextIdx] !== stamp) {
        bfsVisitedStamp[nextIdx] = stamp
        bfsDistanceIdx[nextIdx] = nextDist
        bfsQueueIdx[tail] = nextIdx
        tail += 1
        distances.set(toKey(curRow + 1, curCol), nextDist)
      }
    }

    if (curCol > 0 && grid[curRow][curCol - 1] === CELL_TYPES.PATH) {
      const nextIdx = currentIdx - 1
      if (bfsVisitedStamp[nextIdx] !== stamp) {
        bfsVisitedStamp[nextIdx] = stamp
        bfsDistanceIdx[nextIdx] = nextDist
        bfsQueueIdx[tail] = nextIdx
        tail += 1
        distances.set(toKey(curRow, curCol - 1), nextDist)
      }
    }

    if (curCol + 1 < cols && grid[curRow][curCol + 1] === CELL_TYPES.PATH) {
      const nextIdx = currentIdx + 1
      if (bfsVisitedStamp[nextIdx] !== stamp) {
        bfsVisitedStamp[nextIdx] = stamp
        bfsDistanceIdx[nextIdx] = nextDist
        bfsQueueIdx[tail] = nextIdx
        tail += 1
        distances.set(toKey(curRow, curCol + 1), nextDist)
      }
    }
  }

  return {
    valid: true,
    reachableCount: distances.size,
    totalPathCells,
    distances,
    farthestCell: { row: farthestRow, col: farthestCol },
    maxDistance,
    error: null,
  }
}

/**
 * Validates a generated or provided maze object for structural integrity,
 * start-to-exit reachability, and absence of isolated walkable pockets.
 */
export function validateMaze(maze) {
  if (!maze || typeof maze !== 'object') {
    return {
      valid: false,
      issues: ['Maze payload is missing or malformed.'],
      shortestPath: [],
      distance: -1,
      reachableCount: 0,
      totalPathCells: 0,
    }
  }

  const { grid, start, exit } = maze
  const issues = []

  const gridCheck = isValidGrid(grid)
  if (!gridCheck.valid) {
    return {
      valid: false,
      issues: [gridCheck.reason],
      shortestPath: [],
      distance: -1,
      reachableCount: 0,
      totalPathCells: 0,
    }
  }

  if (
    start &&
    exit &&
    start.row === exit.row &&
    start.col === exit.col
  ) {
    issues.push('Start and exit positions must be distinct.')
  }

  const pathResult = findShortestPath(grid, start, exit)
  if (!pathResult.found) {
    issues.push(pathResult.error || 'Exit is unreachable from start.')
  }

  const reachResult = exploreReachableCells(grid, start)
  if (!reachResult.valid) {
    issues.push(reachResult.error || 'Unable to explore maze connectivity.')
  } else if (reachResult.reachableCount !== reachResult.totalPathCells) {
    issues.push(
      `Detected ${reachResult.totalPathCells - reachResult.reachableCount} isolated walkable cells.`
    )
  }

  return {
    valid: issues.length === 0,
    issues,
    shortestPath: pathResult.path,
    distance: pathResult.distance,
    reachableCount: reachResult.reachableCount,
    totalPathCells: reachResult.totalPathCells,
  }
}

function nextSubStamp(requiredNodes) {
  if (requiredNodes > subCapacity) {
    subCapacity = requiredNodes
    subOpenStamp = new Uint32Array(subCapacity)
    subClosedStamp = new Uint32Array(subCapacity)
    subClearStamp = new Uint32Array(subCapacity)
    subClearState = new Uint8Array(subCapacity)
    subGScore = new Float32Array(subCapacity)
    subParentIdx = new Int32Array(subCapacity)
    subHeapNodes = new Int32Array(subCapacity)
    subHeapF = new Float32Array(subCapacity)
    subHeapH = new Float32Array(subCapacity)
    subGeneration = 1
    return subGeneration
  }

  if (subGeneration >= MAX_BFS_GENERATION) {
    subOpenStamp.fill(0)
    subClosedStamp.fill(0)
    subClearStamp.fill(0)
    subGeneration = 1
    return subGeneration
  }

  subGeneration += 1
  return subGeneration
}

function nextCorridorStamp(requiredCells) {
  if (requiredCells > corridorCellCapacity) {
    corridorCellCapacity = requiredCells
    corridorCellStamp = new Uint32Array(corridorCellCapacity)
    corridorCellGen = 1
    return corridorCellGen
  }
  if (corridorCellGen >= MAX_BFS_GENERATION) {
    corridorCellStamp.fill(0)
    corridorCellGen = 1
    return corridorCellGen
  }
  corridorCellGen += 1
  return corridorCellGen
}

function subHeapLess(aIdx, bIdx) {
  const fA = subHeapF[aIdx]
  const fB = subHeapF[bIdx]
  if (fA !== fB) return fA < fB
  const hA = subHeapH[aIdx]
  const hB = subHeapH[bIdx]
  if (hA !== hB) return hA < hB
  return subHeapNodes[aIdx] < subHeapNodes[bIdx]
}

function subHeapPush(size, nodeIdx, f, h) {
  let i = size
  subHeapNodes[i] = nodeIdx
  subHeapF[i] = f
  subHeapH[i] = h
  while (i > 0) {
    const parent = (i - 1) >> 1
    if (!subHeapLess(i, parent)) break
    const tmpN = subHeapNodes[parent]
    const tmpF = subHeapF[parent]
    const tmpH = subHeapH[parent]
    subHeapNodes[parent] = subHeapNodes[i]
    subHeapF[parent] = subHeapF[i]
    subHeapH[parent] = subHeapH[i]
    subHeapNodes[i] = tmpN
    subHeapF[i] = tmpF
    subHeapH[i] = tmpH
    i = parent
  }
  return size + 1
}

function subHeapPop(size) {
  const last = size - 1
  if (last <= 0) return 0
  subHeapNodes[0] = subHeapNodes[last]
  subHeapF[0] = subHeapF[last]
  subHeapH[0] = subHeapH[last]
  let i = 0
  while (true) {
    const left = (i << 1) + 1
    const right = left + 1
    let smallest = i
    if (left < last && subHeapLess(left, smallest)) {
      smallest = left
    }
    if (right < last && subHeapLess(right, smallest)) {
      smallest = right
    }
    if (smallest === i) break
    const tmpN = subHeapNodes[i]
    const tmpF = subHeapF[i]
    const tmpH = subHeapH[i]
    subHeapNodes[i] = subHeapNodes[smallest]
    subHeapF[i] = subHeapF[smallest]
    subHeapH[i] = subHeapH[smallest]
    subHeapNodes[smallest] = tmpN
    subHeapF[smallest] = tmpF
    subHeapH[smallest] = tmpH
    i = smallest
  }
  return last
}

function computeStraightCorridorLateral(x, z, grid, rows, cols, originX, originZ) {
  const col = Math.floor((x - originX) / CELL_SIZE)
  const row = Math.floor((z - originZ) / CELL_SIZE)
  if (row <= 0 || row >= rows - 1 || col <= 0 || col >= cols - 1) {
    return null
  }
  if (grid[row][col] !== CELL_TYPES.PATH) return null
  const nOpen = grid[row - 1][col] === CELL_TYPES.PATH
  const sOpen = grid[row + 1][col] === CELL_TYPES.PATH
  const wOpen = grid[row][col - 1] === CELL_TYPES.PATH
  const eOpen = grid[row][col + 1] === CELL_TYPES.PATH
  if (wOpen && eOpen && !nOpen && !sOpen) {
    const centerZ = originZ + (row + 0.5) * CELL_SIZE
    return z - centerZ
  }
  if (nOpen && sOpen && !wOpen && !eOpen) {
    const centerX = originX + (col + 0.5) * CELL_SIZE
    return x - centerX
  }
  return null
}

/**
 * Deterministic, collision- and prop-aware sub-cell A* route planner.
 *
 * Uses a 15x15 sub-cell navigation grid per 4m maze tile (sub-step = 4/15 ~= 0.2667m),
 * keeping maximum quantization offset <= 0.1333m so Revenant (0.66m clearance radius)
 * can reliably traverse every valid >= 1.60m passage including pilaster/prop offsets.
 * Every visited node, diagonal transition, and smoothed segment is validated
 * against the exact authoritative clearanceRadius used by physical movement.
 */
export function findCollisionAwarePath(maze, startWorldPos, targetWorldPos, options = {}) {
  const grid = maze?.grid
  const gridCheck = isValidGrid(grid)
  if (
    !gridCheck.valid ||
    !startWorldPos ||
    !targetWorldPos ||
    !Number.isFinite(startWorldPos.x) ||
    !Number.isFinite(startWorldPos.z) ||
    !Number.isFinite(targetWorldPos.x) ||
    !Number.isFinite(targetWorldPos.z)
  ) {
    return {
      found: false,
      waypoints: [],
      expandedCount: 0,
      usedFullSearch: false,
    }
  }

  const { rows, cols } = gridCheck
  const clearanceRadius = Number.isFinite(options?.clearanceRadius)
    ? Math.max(0.05, options.clearanceRadius)
    : getNavigationClearanceRadius(0.64)
  const physicalRadius = Number.isFinite(options?.physicalRadius)
    ? Math.max(0.05, Math.min(clearanceRadius, options.physicalRadius))
    : Math.max(0.05, clearanceRadius - NAV_CLEARANCE_MARGIN)
  const comfortRadius = clearanceRadius + 0.14
  const preferredLaneBias = Number.isFinite(options?.preferredLaneBias)
    ? options.preferredLaneBias
    : 0
  const hasLanePreference = Math.abs(preferredLaneBias) > 0.12
  const preserveOffCenterLane = Boolean(options?.preserveOffCenterLane)
  const maxExpansionsScoped = Number.isInteger(options?.maxExpansionsScoped)
    ? Math.max(500, options.maxExpansionsScoped)
    : 15000
  const maxExpansionsFull = Number.isInteger(options?.maxExpansionsFull)
    ? Math.max(1000, options.maxExpansionsFull)
    : 35000
  const includeEnemyOnly = options?.includeEnemyOnly !== false
  const clearanceOpts = { includeEnemyOnly }

  const totalWidth = cols * CELL_SIZE
  const totalDepth = rows * CELL_SIZE
  const originX = -totalWidth / 2
  const originZ = -totalDepth / 2
  const subStep = CELL_SIZE / SUBCELL_DIVISIONS
  const subRows = rows * SUBCELL_DIVISIONS
  const subCols = cols * SUBCELL_DIVISIONS
  const totalSubNodes = subRows * subCols

  const nodeWorldX = (sc) => originX + (sc + 0.5) * subStep
  const nodeWorldZ = (sr) => originZ + (sr + 0.5) * subStep
  const clampSr = (sr) => Math.max(0, Math.min(subRows - 1, sr))
  const clampSc = (sc) => Math.max(0, Math.min(subCols - 1, sc))

  const startSrRaw = clampSr(Math.floor((startWorldPos.z - originZ) / subStep))
  const startScRaw = clampSc(Math.floor((startWorldPos.x - originX) / subStep))
  const goalSrRaw = clampSr(Math.floor((targetWorldPos.z - originZ) / subStep))
  const goalScRaw = clampSc(Math.floor((targetWorldPos.x - originX) / subStep))

  const runSubAStar = (corridorCells, maxExpansions) => {
    const stamp = nextSubStamp(totalSubNodes)
    let useCorridorMask = false
    let maskStamp = 0

    if (Array.isArray(corridorCells) && corridorCells.length > 0) {
      useCorridorMask = true
      maskStamp = nextCorridorStamp(rows * cols)
      for (let i = 0; i < corridorCells.length; i += 1) {
        const cell = corridorCells[i]
        if (!cell) continue
        const rMin = Math.max(0, cell.row - 1)
        const rMax = Math.min(rows - 1, cell.row + 1)
        const cMin = Math.max(0, cell.col - 1)
        const cMax = Math.min(cols - 1, cell.col + 1)
        for (let r = rMin; r <= rMax; r += 1) {
          const base = r * cols
          for (let c = cMin; c <= cMax; c += 1) {
            if (grid[r][c] === CELL_TYPES.PATH) {
              corridorCellStamp[base + c] = maskStamp
            }
          }
        }
      }
      // Always include start and goal cells in the mask
      const sCellR = Math.floor(startSrRaw / SUBCELL_DIVISIONS)
      const sCellC = Math.floor(startScRaw / SUBCELL_DIVISIONS)
      const gCellR = Math.floor(goalSrRaw / SUBCELL_DIVISIONS)
      const gCellC = Math.floor(goalScRaw / SUBCELL_DIVISIONS)
      if (sCellR >= 0 && sCellR < rows && sCellC >= 0 && sCellC < cols) {
        corridorCellStamp[sCellR * cols + sCellC] = maskStamp
      }
      if (gCellR >= 0 && gCellR < rows && gCellC >= 0 && gCellC < cols) {
        corridorCellStamp[gCellR * cols + gCellC] = maskStamp
      }
    }

    const evaluateSubNode = (sr, sc, idx) => {
      if (subClearStamp[idx] === stamp) {
        return subClearState[idx]
      }
      subClearStamp[idx] = stamp

      const cellR = (sr / SUBCELL_DIVISIONS) | 0
      const cellC = (sc / SUBCELL_DIVISIONS) | 0
      if (grid[cellR][cellC] !== CELL_TYPES.PATH) {
        subClearState[idx] = 2
        return 2
      }
      if (useCorridorMask && corridorCellStamp[cellR * cols + cellC] !== maskStamp) {
        subClearState[idx] = 2
        return 2
      }

      const wx = nodeWorldX(sc)
      const wz = nodeWorldZ(sr)
      if (!isPointClearInMaze(wx, wz, maze, clearanceRadius, clearanceOpts)) {
        subClearState[idx] = 2
        return 2
      }
      const comfortable = isPointClearInMaze(wx, wz, maze, comfortRadius, clearanceOpts)
      const state = comfortable ? 3 : 1
      subClearState[idx] = state
      return state
    }

    const snapAnchorNode = (rawSr, rawSc, worldPt, isStart) => {
      let bestIdx = -1
      let bestScore = Infinity
      const maxRing = 9
      const graceOpts = isStart
        ? { startGraceRadius: physicalRadius, startGraceDist: 0.22, includeEnemyOnly }
        : clearanceOpts

      for (let ring = 0; ring <= maxRing; ring += 1) {
        const rMin = Math.max(0, rawSr - ring)
        const rMax = Math.min(subRows - 1, rawSr + ring)
        const cMin = Math.max(0, rawSc - ring)
        const cMax = Math.min(subCols - 1, rawSc + ring)
        for (let sr = rMin; sr <= rMax; sr += 1) {
          for (let sc = cMin; sc <= cMax; sc += 1) {
            if (ring > 0 && sr !== rMin && sr !== rMax && sc !== cMin && sc !== cMax) {
              continue
            }
            const idx = sr * subCols + sc
            const st = evaluateSubNode(sr, sc, idx)
            if (st === 2) continue
            const wx = nodeWorldX(sc)
            const wz = nodeWorldZ(sr)
            const dist = Math.hypot(wx - worldPt.x, wz - worldPt.z)
            const directClear = isStart
              ? isSegmentClearInMaze(worldPt, { x: wx, z: wz }, maze, clearanceRadius, graceOpts)
              : isSegmentClearInMaze({ x: wx, z: wz }, worldPt, maze, clearanceRadius, clearanceOpts)
            const score = dist + (directClear ? 0 : 1.5)
            if (score < bestScore) {
              bestScore = score
              bestIdx = idx
            }
          }
        }
        if (bestIdx !== -1 && bestScore < 1.2) {
          break
        }
      }
      return bestIdx
    }

    const startIdx = snapAnchorNode(startSrRaw, startScRaw, startWorldPos, true)
    const goalIdx = snapAnchorNode(goalSrRaw, goalScRaw, targetWorldPos, false)
    if (startIdx === -1 || goalIdx === -1) {
      return { found: false, nodes: [], expandedCount: 0 }
    }

    if (startIdx === goalIdx) {
      const sr = (goalIdx / subCols) | 0
      const sc = goalIdx - sr * subCols
      return {
        found: true,
        nodes: [{ x: nodeWorldX(sc), z: nodeWorldZ(sr) }],
        expandedCount: 1,
      }
    }

    const goalSr = (goalIdx / subCols) | 0
    const goalSc = goalIdx - goalSr * subCols

    const octileHeuristic = (sr, sc) => {
      const dr = Math.abs(sr - goalSr)
      const dc = Math.abs(sc - goalSc)
      const minD = dr < dc ? dr : dc
      const maxD = dr > dc ? dr : dc
      return (maxD - minD + minD * SUBCELL_SQRT2) * subStep
    }

    subOpenStamp[startIdx] = stamp
    subGScore[startIdx] = 0
    subParentIdx[startIdx] = -1
    const startH = octileHeuristic((startIdx / subCols) | 0, startIdx % subCols)
    let heapSize = subHeapPush(0, startIdx, startH, startH)
    let expandedCount = 0

    while (heapSize > 0 && expandedCount < maxExpansions) {
      const curIdx = subHeapNodes[0]
      heapSize = subHeapPop(heapSize)

      if (subClosedStamp[curIdx] === stamp) continue
      subClosedStamp[curIdx] = stamp
      expandedCount += 1

      if (curIdx === goalIdx) {
        let len = 0
        let trace = goalIdx
        while (trace !== -1) {
          len += 1
          trace = subParentIdx[trace]
        }
        const nodes = new Array(len)
        trace = goalIdx
        for (let p = len - 1; p >= 0; p -= 1) {
          const r = (trace / subCols) | 0
          const c = trace - r * subCols
          nodes[p] = { x: nodeWorldX(c), z: nodeWorldZ(r) }
          trace = subParentIdx[trace]
        }
        return { found: true, nodes, expandedCount }
      }

      const curSr = (curIdx / subCols) | 0
      const curSc = curIdx - curSr * subCols
      const curWx = nodeWorldX(curSc)
      const curWz = nodeWorldZ(curSr)
      const curG = subGScore[curIdx]

      for (let d = 0; d < SUBCELL_DIRS.length; d += 1) {
        const dir = SUBCELL_DIRS[d]
        const nSr = curSr + dir[0]
        const nSc = curSc + dir[1]
        if (nSr < 0 || nSr >= subRows || nSc < 0 || nSc >= subCols) continue

        const nIdx = nSr * subCols + nSc
        if (subClosedStamp[nIdx] === stamp) continue

        const nState = evaluateSubNode(nSr, nSc, nIdx)
        if (nState === 2) continue

        const nWx = nodeWorldX(nSc)
        const nWz = nodeWorldZ(nSr)

        // Prevent corner clipping on diagonal transitions by verifying swept clearance
        if (dir[0] !== 0 && dir[1] !== 0) {
          const adj1Idx = curSr * subCols + nSc
          const adj2Idx = nSr * subCols + curSc
          const adj1Clear = evaluateSubNode(curSr, nSc, adj1Idx) !== 2
          const adj2Clear = evaluateSubNode(nSr, curSc, adj2Idx) !== 2
          if (!adj1Clear || !adj2Clear) {
            if (
              !isSegmentClearInMaze(
                { x: curWx, z: curWz },
                { x: nWx, z: nWz },
                maze,
                clearanceRadius,
                clearanceOpts
              )
            ) {
              continue
            }
          }
        } else {
          // Verify orthogonal midpoint to guarantee no thin OBB knife-edge protrusion
          const midX = (curWx + nWx) * 0.5
          const midZ = (curWz + nWz) * 0.5
          if (!isPointClearInMaze(midX, midZ, maze, clearanceRadius, clearanceOpts)) {
            continue
          }
        }

        const stepLen = dir[2] * subStep
        let edgeCost = stepLen

        // Soft clearance breathing-room preference (still threads narrow passages >= clearanceRadius)
        if (nState === 1) {
          edgeCost += stepLen * 0.1
        }

        // Soft lateral lane preference along straight 2-wall corridors
        if (hasLanePreference) {
          const lat = computeStraightCorridorLateral(
            nWx,
            nWz,
            grid,
            rows,
            cols,
            originX,
            originZ
          )
          if (lat !== null) {
            const laneDiff = Math.abs(lat - preferredLaneBias)
            edgeCost += stepLen * 0.12 * Math.min(1.5, laneDiff)
            if (Math.abs(lat) < 0.22) {
              edgeCost += stepLen * 0.04
            }
          }
        }

        const tentativeG = curG + edgeCost
        if (subOpenStamp[nIdx] !== stamp || tentativeG < subGScore[nIdx]) {
          subOpenStamp[nIdx] = stamp
          subGScore[nIdx] = tentativeG
          subParentIdx[nIdx] = curIdx
          const h = octileHeuristic(nSr, nSc)
          heapSize = subHeapPush(heapSize, nIdx, tentativeG + h, h)
        }
      }
    }

    return { found: false, nodes: [], expandedCount }
  }

  let usedFullSearch = false
  let searchResult = null
  if (Array.isArray(options?.corridorCells) && options.corridorCells.length > 0) {
    searchResult = runSubAStar(options.corridorCells, maxExpansionsScoped)
  }
  if (!searchResult || !searchResult.found) {
    usedFullSearch = true
    searchResult = runSubAStar(null, maxExpansionsFull)
  }

  if (!searchResult.found || searchResult.nodes.length === 0) {
    return {
      found: false,
      waypoints: [],
      expandedCount: searchResult.expandedCount,
      usedFullSearch,
    }
  }

  // Append exact targetWorldPos if it is itself clearance-safe and reachable from goal node
  const rawNodes = searchResult.nodes.slice()
  const lastNode = rawNodes[rawNodes.length - 1]
  if (
    Math.hypot(lastNode.x - targetWorldPos.x, lastNode.z - targetWorldPos.z) > 0.08 &&
    isPointClearInMaze(targetWorldPos.x, targetWorldPos.z, maze, clearanceRadius, clearanceOpts) &&
    isSegmentClearInMaze(lastNode, targetWorldPos, maze, clearanceRadius, clearanceOpts)
  ) {
    rawNodes.push({ x: targetWorldPos.x, z: targetWorldPos.z })
  }

  // Clearance-verified greedy string-pulling (never cuts corners or flattens patrol lanes to dead center)
  const smoothed = []
  let curPos = { x: startWorldPos.x, z: startWorldPos.z }
  let curIdx = -1
  const startGraceOpts = { startGraceRadius: physicalRadius, startGraceDist: 0.22, includeEnemyOnly }

  const pullsIntoDeadCenter = (fromIdx, toIdx, fromPt, toPt) => {
    if (!preserveOffCenterLane || !hasLanePreference || toIdx - fromIdx < 3) {
      return false
    }
    const midX = (fromPt.x + toPt.x) * 0.5
    const midZ = (fromPt.z + toPt.z) * 0.5
    const midLat = computeStraightCorridorLateral(
      midX,
      midZ,
      grid,
      rows,
      cols,
      originX,
      originZ
    )
    if (midLat === null || Math.abs(midLat) >= 0.28) {
      return false
    }
    // Reject shortcut only if the skipped nodes were genuinely holding an off-center lane
    const sampleIdx = (fromIdx + toIdx) >> 1
    if (sampleIdx >= 0 && sampleIdx < rawNodes.length) {
      const sampleNode = rawNodes[sampleIdx]
      const sampleLat = computeStraightCorridorLateral(
        sampleNode.x,
        sampleNode.z,
        grid,
        rows,
        cols,
        originX,
        originZ
      )
      if (sampleLat !== null && Math.abs(sampleLat) >= 0.35) {
        return true
      }
    }
    return false
  }

  const maxPasses = rawNodes.length + 2
  for (let pass = 0; pass < maxPasses && curIdx < rawNodes.length - 1; pass += 1) {
    let bestNext = curIdx + 1
    const segOpts = curIdx === -1 ? startGraceOpts : clearanceOpts
    for (let j = rawNodes.length - 1; j > curIdx + 1; j -= 1) {
      const cand = rawNodes[j]
      if (pullsIntoDeadCenter(curIdx, j, curPos, cand)) {
        continue
      }
      if (isSegmentClearInMaze(curPos, cand, maze, clearanceRadius, segOpts)) {
        bestNext = j
        break
      }
    }
    const chosen = rawNodes[bestNext]
    if (
      smoothed.length === 0 ||
      Math.hypot(
        chosen.x - smoothed[smoothed.length - 1].x,
        chosen.z - smoothed[smoothed.length - 1].z
      ) > 0.08
    ) {
      smoothed.push({
        x: chosen.x,
        z: chosen.z,
        ...(preserveOffCenterLane ? { preserveLane: true } : {}),
      })
    }
    curPos = chosen
    curIdx = bestNext
  }

  return {
    found: smoothed.length > 0,
    waypoints: smoothed,
    expandedCount: searchResult.expandedCount,
    usedFullSearch,
  };
}

const GRAPH_DIRS = [
  [-1, 0],
  [1, 0],
  [0, -1],
  [0, 1],
]

/**
 * Analyzes walkable corridor topology (degree, corridor/junction segments,
 * articulation points, bridge edges, and subtree sizes disconnected if any
 * single cell becomes blocked) using iterative Tarjan's DFS so arbitrary
 * maze sizes (up to 51x51+) execute without recursion-stack limits.
 */
export function analyzeWalkableGraph(grid, start = null, exit = null) {
  const empty = {
    valid: false,
    rows: 0,
    cols: 0,
    reachableKeys: new Set(),
    degreeByKey: new Map(),
    topologyByKey: new Map(),
    articulationPoints: new Set(),
    bridgeEdges: new Set(),
    corridorSegmentByKey: new Map(),
    disconnectedSubtreeSizeByKey: new Map(),
    cutsExitFromStart: new Set(),
    startKey: start ? `${start.row},${start.col}` : null,
    exitKey: exit ? `${exit.row},${exit.col}` : null,
    hasCycles: false,
  }

  const gridCheck = isValidGrid(grid)
  if (!gridCheck.valid) return empty

  const { rows, cols } = gridCheck
  const rootCoord =
    isValidCoord(start, rows, cols) && grid[start.row][start.col] === CELL_TYPES.PATH
      ? start
      : null

  let rootIdx = -1
  if (rootCoord) {
    rootIdx = rootCoord.row * cols + rootCoord.col
  } else {
    for (let r = 0; r < rows && rootIdx === -1; r += 1) {
      for (let c = 0; c < cols; c += 1) {
        if (grid[r][c] === CELL_TYPES.PATH) {
          rootIdx = r * cols + c
          break
        }
      }
    }
  }
  if (rootIdx === -1) return empty

  const exitIdx =
    isValidCoord(exit, rows, cols) && grid[exit.row][exit.col] === CELL_TYPES.PATH
      ? exit.row * cols + exit.col
      : -1

  const totalCells = rows * cols
  const reachableKeys = new Set()
  const degreeByKey = new Map()
  const topologyByKey = new Map()
  const articulationPoints = new Set()
  const bridgeEdges = new Set()
  const disconnectedSubtreeSizeByKey = new Map()
  const cutsExitFromStart = new Set()

  const disc = new Int32Array(totalCells)
  const low = new Int32Array(totalCells)
  const parent = new Int32Array(totalCells)
  const dirCursor = new Int8Array(totalCells)
  const childCount = new Int32Array(totalCells)
  const subtreeSize = new Int32Array(totalCells)
  const containsExit = new Uint8Array(totalCells)
  const stack = new Int32Array(totalCells)

  parent.fill(-1)
  let timer = 0
  let stackTop = 0
  let edgeCount = 0

  const edgeKey = (idxA, idxB) => {
    const r1 = (idxA / cols) | 0
    const c1 = idxA - r1 * cols
    const r2 = (idxB / cols) | 0
    const c2 = idxB - r2 * cols
    const k1 = `${r1},${c1}`
    const k2 = `${r2},${c2}`
    return k1 < k2 ? `${k1}|${k2}` : `${k2}|${k1}`
  }

  timer += 1
  disc[rootIdx] = timer
  low[rootIdx] = timer
  subtreeSize[rootIdx] = 1
  containsExit[rootIdx] = rootIdx === exitIdx ? 1 : 0
  stack[stackTop++] = rootIdx

  while (stackTop > 0) {
    const u = stack[stackTop - 1]
    const ur = (u / cols) | 0
    const uc = u - ur * cols
    const dIdx = dirCursor[u]

    if (dIdx < 4) {
      dirCursor[u] = dIdx + 1
      const nr = ur + GRAPH_DIRS[dIdx][0]
      const nc = uc + GRAPH_DIRS[dIdx][1]
      if (nr < 0 || nr >= rows || nc < 0 || nc >= cols) continue
      if (grid[nr][nc] !== CELL_TYPES.PATH) continue

      const v = nr * cols + nc
      if (disc[v] === 0) {
        edgeCount += 1
        parent[v] = u
        childCount[u] += 1
        timer += 1
        disc[v] = timer
        low[v] = timer
        subtreeSize[v] = 1
        containsExit[v] = v === exitIdx ? 1 : 0
        stack[stackTop++] = v
      } else if (v !== parent[u] && disc[v] < disc[u]) {
        edgeCount += 1
        if (disc[v] < low[u]) {
          low[u] = disc[v]
        }
      }
      continue
    }

    stackTop -= 1
    const rKey = `${ur},${uc}`
    reachableKeys.add(rKey)

    const p = parent[u]
    if (p !== -1) {
      subtreeSize[p] += subtreeSize[u]
      if (containsExit[u]) containsExit[p] = 1
      if (low[u] < low[p]) {
        low[p] = low[u]
      }
      if (low[u] > disc[p]) {
        bridgeEdges.add(edgeKey(p, u))
      }
      if (parent[p] !== -1 && low[u] >= disc[p]) {
        const pr = (p / cols) | 0
        const pc = p - pr * cols
        const pKey = `${pr},${pc}`
        articulationPoints.add(pKey)
        const prevDisconn = disconnectedSubtreeSizeByKey.get(pKey) || 0
        disconnectedSubtreeSizeByKey.set(pKey, prevDisconn + subtreeSize[u])
        if (containsExit[u]) {
          cutsExitFromStart.add(pKey)
        }
      }
    } else if (childCount[u] > 1) {
      articulationPoints.add(rKey)
      disconnectedSubtreeSizeByKey.set(rKey, Math.max(0, subtreeSize[u] - 1))
      if (exitIdx !== -1 && exitIdx !== u) {
        cutsExitFromStart.add(rKey)
      }
    }
  }

  for (const key of reachableKeys) {
    const [rStr, cStr] = key.split(',')
    const r = Number(rStr)
    const c = Number(cStr)
    const n = r > 0 && grid[r - 1][c] === CELL_TYPES.PATH
    const s = r < rows - 1 && grid[r + 1][c] === CELL_TYPES.PATH
    const w = c > 0 && grid[r][c - 1] === CELL_TYPES.PATH
    const e = c < cols - 1 && grid[r][c + 1] === CELL_TYPES.PATH
    const deg = (n ? 1 : 0) + (s ? 1 : 0) + (w ? 1 : 0) + (e ? 1 : 0)
    degreeByKey.set(key, deg)
    let topo = 'isolated'
    if (deg === 1) topo = 'dead_end'
    else if (deg === 2) topo = (n && s) || (w && e) ? 'corridor' : 'turn'
    else if (deg === 3) topo = 'junction'
    else if (deg === 4) topo = 'cross'
    topologyByKey.set(key, topo)
  }

  // Group contiguous degree <= 2 corridor runs between degree >= 3 junctions
  // so callers can detect multiple corridor-sealing hazards on the same unbranched run.
  const corridorSegmentByKey = new Map()
  const corridorSegmentSizeById = new Map()
  let nextSegId = 1
  for (const key of reachableKeys) {
    if (corridorSegmentByKey.has(key)) continue
    const deg = degreeByKey.get(key) || 0
    if (deg >= 3) {
      corridorSegmentByKey.set(key, 0)
      continue
    }
    const segId = nextSegId
    nextSegId += 1
    const segQueue = [key]
    corridorSegmentByKey.set(key, segId)
    for (let qi = 0; qi < segQueue.length; qi += 1) {
      const cur = segQueue[qi]
      const [crStr, ccStr] = cur.split(',')
      const cr = Number(crStr)
      const cc = Number(ccStr)
      for (let d = 0; d < 4; d += 1) {
        const nr = cr + GRAPH_DIRS[d][0]
        const nc = cc + GRAPH_DIRS[d][1]
        if (nr < 0 || nr >= rows || nc < 0 || nc >= cols) continue
        if (grid[nr][nc] !== CELL_TYPES.PATH) continue
        const nKey = `${nr},${nc}`
        if (corridorSegmentByKey.has(nKey)) continue
        if ((degreeByKey.get(nKey) || 0) >= 3) continue
        corridorSegmentByKey.set(nKey, segId)
        segQueue.push(nKey)
      }
    }
    corridorSegmentSizeById.set(segId, segQueue.length)
  }

  return {
    valid: true,
    rows,
    cols,
    reachableKeys,
    degreeByKey,
    topologyByKey,
    articulationPoints,
    bridgeEdges,
    corridorSegmentByKey,
    corridorSegmentSizeById,
    corridorSegmentCount: nextSegId - 1,
    disconnectedSubtreeSizeByKey,
    cutsExitFromStart,
    startKey: rootCoord ? `${rootCoord.row},${rootCoord.col}` : null,
    exitKey: exit ? `${exit.row},${exit.col}` : null,
    hasCycles: edgeCount > Math.max(0, reachableKeys.size - 1),
  }
}

/**
 * Computes walkable shortest-path BFS distances from `(originRow, originCol)` up
 * to `maxDepth`, reusing internal typed buffers for zero-allocation queries.
 */
export function computeBoundedBfsDistances(grid, originRow, originCol, maxDepth = 6) {
  const distances = new Map()
  const gridCheck = isValidGrid(grid)
  if (!gridCheck.valid) return distances
  const { rows, cols } = gridCheck
  if (!isValidCoord({ row: originRow, col: originCol }, rows, cols)) return distances
  if (grid[originRow][originCol] !== CELL_TYPES.PATH) return distances

  const startIdx = originRow * cols + originCol
  const stamp = nextBfsStamp(rows * cols)
  bfsVisitedStamp[startIdx] = stamp
  bfsDistanceIdx[startIdx] = 0
  bfsQueueIdx[0] = startIdx
  distances.set(`${originRow},${originCol}`, 0)

  let head = 0
  let tail = 1
  const limit = Number.isFinite(maxDepth) && maxDepth >= 0 ? Math.floor(maxDepth) : Infinity

  while (head < tail) {
    const u = bfsQueueIdx[head]
    head += 1
    const dist = bfsDistanceIdx[u]
    if (dist >= limit) continue

    const ur = (u / cols) | 0
    const uc = u - ur * cols
    for (let d = 0; d < 4; d += 1) {
      const nr = ur + GRAPH_DIRS[d][0]
      const nc = uc + GRAPH_DIRS[d][1]
      if (nr < 0 || nr >= rows || nc < 0 || nc >= cols) continue
      if (grid[nr][nc] !== CELL_TYPES.PATH) continue
      const nIdx = nr * cols + nc
      if (bfsVisitedStamp[nIdx] === stamp) continue
      bfsVisitedStamp[nIdx] = stamp
      bfsDistanceIdx[nIdx] = dist + 1
      bfsQueueIdx[tail] = nIdx
      tail += 1
      distances.set(`${nr},${nc}`, dist + 1)
    }
  }

  return distances
}

/**
 * Evaluates which walkable cells stay reachable from `start` when `blockedKeys`
 * (such as corridor-sealing hazards) are treated as impassable, and summarizes
 * any cut-off pockets and whether `exit` becomes unreachable.
 */
export function getPocketBehindBlockedCells(grid, start, blockedKeys = null, exit = null) {
  const empty = {
    valid: false,
    totalReachable: 0,
    unblockedReachableKeys: new Set(),
    disconnectedKeys: new Set(),
    pocketSizeByKey: new Map(),
    exitReachable: false,
  }
  const gridCheck = isValidGrid(grid)
  if (!gridCheck.valid) return empty
  const { rows, cols } = gridCheck
  if (!isValidCoord(start, rows, cols) || grid[start.row][start.col] !== CELL_TYPES.PATH) {
    return empty
  }

  const baseReach = exploreReachableCells(grid, start)
  if (!baseReach.valid) return empty

  const blockedSet =
    blockedKeys instanceof Set
      ? blockedKeys
      : Array.isArray(blockedKeys)
        ? new Set(blockedKeys)
        : new Set()

  const startKey = `${start.row},${start.col}`
  const exitKey = isValidCoord(exit, rows, cols) ? `${exit.row},${exit.col}` : null
  const unblockedReachableKeys = new Set()
  const stamp = nextBfsStamp(rows * cols)
  const startIdx = start.row * cols + start.col

  if (!blockedSet.has(startKey)) {
    bfsVisitedStamp[startIdx] = stamp
    bfsQueueIdx[0] = startIdx
    unblockedReachableKeys.add(startKey)
    let head = 0
    let tail = 1
    while (head < tail) {
      const u = bfsQueueIdx[head]
      head += 1
      const ur = (u / cols) | 0
      const uc = u - ur * cols
      for (let d = 0; d < 4; d += 1) {
        const nr = ur + GRAPH_DIRS[d][0]
        const nc = uc + GRAPH_DIRS[d][1]
        if (nr < 0 || nr >= rows || nc < 0 || nc >= cols) continue
        if (grid[nr][nc] !== CELL_TYPES.PATH) continue
        const nKey = `${nr},${nc}`
        if (blockedSet.has(nKey)) continue
        const nIdx = nr * cols + nc
        if (bfsVisitedStamp[nIdx] === stamp) continue
        bfsVisitedStamp[nIdx] = stamp
        bfsQueueIdx[tail] = nIdx
        tail += 1
        unblockedReachableKeys.add(nKey)
      }
    }
  }

  const disconnectedKeys = new Set()
  const pocketSizeByKey = new Map()
  const pocketVisited = new Set()

  for (const key of baseReach.distances.keys()) {
    if (unblockedReachableKeys.has(key) || blockedSet.has(key)) continue
    disconnectedKeys.add(key)
    if (pocketVisited.has(key)) continue

    const comp = []
    const q = [key]
    pocketVisited.add(key)
    for (let qi = 0; qi < q.length; qi += 1) {
      const cur = q[qi]
      comp.push(cur)
      const [crStr, ccStr] = cur.split(',')
      const cr = Number(crStr)
      const cc = Number(ccStr)
      for (let d = 0; d < 4; d += 1) {
        const nr = cr + GRAPH_DIRS[d][0]
        const nc = cc + GRAPH_DIRS[d][1]
        if (nr < 0 || nr >= rows || nc < 0 || nc >= cols) continue
        if (grid[nr][nc] !== CELL_TYPES.PATH) continue
        const nKey = `${nr},${nc}`
        if (blockedSet.has(nKey) || unblockedReachableKeys.has(nKey) || pocketVisited.has(nKey)) {
          continue
        }
        pocketVisited.add(nKey)
        q.push(nKey)
      }
    }
    for (let i = 0; i < comp.length; i += 1) {
      pocketSizeByKey.set(comp[i], comp.length)
    }
  }

  return {
    valid: true,
    totalReachable: baseReach.distances.size,
    unblockedReachableKeys,
    disconnectedKeys,
    pocketSizeByKey,
    exitReachable: exitKey ? unblockedReachableKeys.has(exitKey) : true,
  }
}

/**
 * Checks whether all pairwise connected open neighbors of `(row, col)` remain
 * mutually reachable WITHOUT passing through `blockedKeys`, verifying that an
 * alternate loop bypass exists around the cell.
 */
export function doNeighborsKeepAlternateRoute(grid, row, col, blockedKeys) {
  const gridCheck = isValidGrid(grid)
  if (!gridCheck.valid) return false
  const { rows, cols } = gridCheck

  const neighbors = []
  for (let d = 0; d < 4; d += 1) {
    const nr = row + GRAPH_DIRS[d][0]
    const nc = col + GRAPH_DIRS[d][1]
    if (nr < 0 || nr >= rows || nc < 0 || nc >= cols) continue
    if (grid[nr][nc] !== CELL_TYPES.PATH) continue
    const nKey = `${nr},${nc}`
    if (!blockedKeys?.has?.(nKey)) {
      neighbors.push({ row: nr, col: nc, key: nKey })
    }
  }

  if (neighbors.length <= 1) return false

  const startIdx = neighbors[0].row * cols + neighbors[0].col
  const targetKeys = new Set(neighbors.slice(1).map((n) => n.key))
  const stamp = nextBfsStamp(rows * cols)
  bfsVisitedStamp[startIdx] = stamp
  bfsQueueIdx[0] = startIdx

  let foundTargets = 0
  let head = 0
  let tail = 1
  const selfKey = `${row},${col}`

  while (head < tail) {
    const u = bfsQueueIdx[head]
    head += 1
    const ur = (u / cols) | 0
    const uc = u - ur * cols
    for (let d = 0; d < 4; d += 1) {
      const nr = ur + GRAPH_DIRS[d][0]
      const nc = uc + GRAPH_DIRS[d][1]
      if (nr < 0 || nr >= rows || nc < 0 || nc >= cols) continue
      if (grid[nr][nc] !== CELL_TYPES.PATH) continue
      const nKey = `${nr},${nc}`
      if (nKey === selfKey || blockedKeys?.has?.(nKey)) continue
      const nIdx = nr * cols + nc
      if (bfsVisitedStamp[nIdx] === stamp) continue
      bfsVisitedStamp[nIdx] = stamp
      bfsQueueIdx[tail] = nIdx
      tail += 1
      if (targetKeys.has(nKey)) {
        foundTargets += 1
        if (foundTargets === targetKeys.size) {
          return true
        }
      }
    }
  }

  return foundTargets === targetKeys.size
}

