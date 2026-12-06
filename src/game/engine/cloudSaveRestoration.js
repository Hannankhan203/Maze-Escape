/**
 * Deterministic Cloud Save Restoration for THE ABYSS
 *
 * Reconstructs a complete, validated gameReducer state snapshot from a Stage 7
 * cloud save document using the real procedural maze generator (`generateMaze`)
 * and shortest-path finder (`findShortestPath`).
 *
 * Design guarantees:
 * - Pure and atomic: builds and validates the entire reconstructed state BEFORE
 *   any reducer dispatch or gameplay transition occurs.
 * - Never leaves the player in a partially restored or corrupted session if
 *   validation or maze generation fails.
 * - Regenerates maze geometry, hazards, hiding spots, and enemy spawn anchors
 *   deterministically from { baseSeed, seed, currentLevel }.
 * - Restores remaining collectibles and keycards from saved remaining-ID lists.
 * - Resets excluded transient runtime state (visual effects, blocked bumps,
 *   lastEvent, 3D scene references, audio nodes) cleanly.
 */

import { CELL_TYPES } from '../generation/mazeConfig.js'
import { generateMaze } from '../generation/mazeGenerator.js'
import { findShortestPath } from '../generation/pathfinder.js'
import {
  COLLECTIBLE_TYPES,
  createInitialActiveEffects,
  createInitialInventory,
} from '../mechanics/collectiblesConfig.js'
import {
  MAX_FLARE_AMMO,
  STARTING_FLARE_AMMO,
  normalizeFlareAmmo,
  normalizeFlareChamberLoaded,
  normalizeFlareEnemyType,
  resolveEnemyIncapacitationDuration,
  resolveFlareAmmoCap,
} from '../mechanics/flareGunConfig.js'
import { normalizeBaseSeed, normalizeLevel } from '../mechanics/levelProgression.js'
import { clampSafeScore } from '../mechanics/scoring.js'
import { GAME_MODES } from '../sandbox/sandboxSession.js'
import { normalizeSeed } from '../../utils/rng.js'
import {
  CLOUD_SAVE_SCHEMA_VERSION,
  validateCloudSaveDocument,
} from '../../services/cloudSaveService.js'

const VALID_DIRECTIONS = Object.freeze(['up', 'down', 'left', 'right'])

function createRestorationFailure(code, message) {
  return {
    ok: false,
    error: {
      code,
      message,
    },
  }
}

function isWalkableCell(grid, row, col) {
  if (!Array.isArray(grid) || row < 0 || row >= grid.length) {
    return false
  }
  const rowArr = grid[row]
  if (!Array.isArray(rowArr) || col < 0 || col >= rowArr.length) {
    return false
  }
  return rowArr[col] === CELL_TYPES.PATH
}

function countSoulShards(items) {
  if (!Array.isArray(items)) return 0
  let count = 0
  for (let i = 0; i < items.length; i += 1) {
    if (items[i]?.type === COLLECTIBLE_TYPES.SOUL_SHARDS) {
      count += 1
    }
  }
  return count
}

function restoreInventoryFromSaved(rawInventory) {
  const restored = createInitialInventory()
  if (!rawInventory || typeof rawInventory !== 'object') {
    return restored
  }
  for (const key of Object.keys(restored)) {
    const val = rawInventory[key]
    if (typeof val === 'number' && Number.isFinite(val) && val >= 0) {
      restored[key] = Math.min(9999, Math.round(val))
    }
  }
  return restored
}

function restoreActiveEffectsFromSaved(rawEffects) {
  const restored = createInitialActiveEffects()
  if (!rawEffects || typeof rawEffects !== 'object') {
    return restored
  }
  for (const key of Object.keys(restored)) {
    const val = rawEffects[key]
    if (typeof val === 'number' && Number.isFinite(val) && val >= 0) {
      restored[key] = Math.min(3600000, Math.round(val))
    }
  }
  return restored
}

function restoreCompletedLevelScores(rawScores) {
  if (!rawScores || typeof rawScores !== 'object' || Array.isArray(rawScores)) {
    return {}
  }
  const restored = {}
  for (const [key, entry] of Object.entries(rawScores)) {
    const levelNum = Number(key)
    if (!Number.isInteger(levelNum) || levelNum < 1) continue
    if (!entry || typeof entry !== 'object') continue
    const score = clampSafeScore(entry.score)
    const stars = Math.max(0, Math.min(3, Math.round(Number(entry.stars) || 0)))
    const completionTimeMs = Math.max(
      0,
      Math.round(Number(entry.completionTimeMs) || 0)
    )
    const cumulativeScore = clampSafeScore(entry.cumulativeScore ?? score)
    restored[levelNum] = {
      level: levelNum,
      score,
      stars,
      completionTimeMs,
      cumulativeScore,
    }
  }
  return restored
}

function restoreIncapacitatedEnemiesForMaze(rawEntries, maze, currentLevel, isDisabled) {
  if (isDisabled || !Array.isArray(rawEntries) || rawEntries.length === 0) {
    return []
  }
  const mazeEnemies = Array.isArray(maze?.enemies) ? maze.enemies : []
  if (mazeEnemies.length === 0) {
    return []
  }
  const enemiesById = new Map()
  for (let i = 0; i < mazeEnemies.length; i += 1) {
    const enemy = mazeEnemies[i]
    const id = typeof enemy?.id === 'string' ? enemy.id.trim() : ''
    const canonicalType = normalizeFlareEnemyType(enemy?.type)
    if (id && canonicalType) {
      enemiesById.set(id, canonicalType)
    }
  }

  const restored = []
  const seenIds = new Set()
  for (let i = 0; i < rawEntries.length; i += 1) {
    const entry = rawEntries[i]
    if (!entry || typeof entry !== 'object') continue
    const id = typeof entry.id === 'string' ? entry.id.trim() : ''
    if (!id || seenIds.has(id)) continue
    const expectedType = enemiesById.get(id)
    if (!expectedType) continue

    const savedType = normalizeFlareEnemyType(entry.type)
    if (!savedType || savedType !== expectedType) continue

    const rawRemaining = Number(entry.remainingSec)
    if (!Number.isFinite(rawRemaining) || rawRemaining <= 0) continue

    const maxForLevel = resolveEnemyIncapacitationDuration(expectedType, currentLevel)
    const rawDuration = Number(entry.durationSec)
    const safeDuration =
      Number.isFinite(rawDuration) && rawDuration > 0
        ? Math.round(Math.min(maxForLevel, Math.max(rawRemaining, rawDuration)) * 10) / 10
        : maxForLevel
    const safeRemaining = Math.round(Math.min(safeDuration, rawRemaining) * 10) / 10
    if (!(safeRemaining > 0)) continue

    seenIds.add(id)
    restored.push({
      id,
      type: expectedType,
      remainingSec: safeRemaining,
      durationSec: safeDuration,
    })
  }

  restored.sort((a, b) => a.id.localeCompare(b.id))
  return restored
}

/**
 * Validates a cloud save document and reconstructs the complete gameReducer
 * state along with restored timer playtime.
 *
 * @param {object} saveDocument - Document returned by readSaveSlot(slotId)
 * @param {object} [options]
 * @param {number} [options.previousRunId] - Previous runId to ensure strict increment
 * @returns {{
 *   ok: boolean,
 *   data?: {
 *     gameState: object,
 *     playtimeMs: number,
 *     slotId: string,
 *     slotType: string,
 *     slotName: string,
 *     metadata: object,
 *   },
 *   error?: { code: string, message: string }
 * }}
 */
export function reconstructGameStateFromCloudSave(saveDocument, options = {}) {
  if (!saveDocument || typeof saveDocument !== 'object' || Array.isArray(saveDocument)) {
    return createRestorationFailure(
      'invalid_save_document',
      'The selected cloud save is missing or malformed.'
    )
  }

  if (
    !Number.isInteger(saveDocument.schemaVersion) ||
    saveDocument.schemaVersion < 1 ||
    saveDocument.schemaVersion > CLOUD_SAVE_SCHEMA_VERSION
  ) {
    return createRestorationFailure(
      'unsupported_schema',
      `This save uses schema version ${String(saveDocument.schemaVersion)}, which is not supported by this version of THE ABYSS.`
    )
  }

  const docValidation = validateCloudSaveDocument(
    saveDocument,
    saveDocument.slotId,
    saveDocument.slotType
  )
  if (!docValidation.ok) {
    return createRestorationFailure(
      'invalid_save_document',
      docValidation.error?.message || 'The cloud save failed integrity validation.'
    )
  }

  const saved = saveDocument.gameState
  if (
    Boolean(saved.isSandbox) ||
    Boolean(saved.sandboxConfig) ||
    Boolean(saved.sandboxPayload) ||
    (saved.gameMode !== undefined && saved.gameMode !== GAME_MODES.STANDARD)
  ) {
    return createRestorationFailure(
      'unsupported_mode',
      'Sandbox saves cannot be restored into standard campaign gameplay.'
    )
  }

  const currentLevel = normalizeLevel(saved.currentLevel)
  const baseSeed = normalizeBaseSeed(saved.baseSeed)
  const seed = normalizeSeed(saved.seed)
  const objectivesEnabled = saved.objectivesEnabled !== false

  // 1. Deterministically regenerate the maze from the saved world/level seeds
  let maze
  try {
    maze = generateMaze({
      level: currentLevel,
      baseSeed,
      seed,
    })
  } catch {
    return createRestorationFailure(
      'maze_generation_failed',
      'Failed to reconstruct the facility layout from the saved seed.'
    )
  }

  if (
    !maze ||
    !Array.isArray(maze.grid) ||
    maze.grid.length === 0 ||
    !Array.isArray(maze.grid[0]) ||
    maze.validation?.valid === false
  ) {
    return createRestorationFailure(
      'maze_generation_failed',
      'The reconstructed maze layout failed structural validation.'
    )
  }

  // 2. Validate saved player grid coordinates against the regenerated maze
  const savedPos = saved.playerPos
  if (
    !savedPos ||
    !Number.isInteger(savedPos.row) ||
    !Number.isInteger(savedPos.col) ||
    !isWalkableCell(maze.grid, savedPos.row, savedPos.col)
  ) {
    return createRestorationFailure(
      'invalid_player_position',
      'The saved player position is outside walkable corridors in the reconstructed maze.'
    )
  }
  const playerPos = {
    row: savedPos.row,
    col: savedPos.col,
  }

  // 3. Reconstruct remaining collectibles from deterministic maze items + saved IDs
  const allMazeItems = Array.isArray(maze.collectibles?.items)
    ? maze.collectibles.items
    : []
  const mazeItemIds = new Set(allMazeItems.map((item) => item?.id).filter(Boolean))

  let restoredItems
  if (Array.isArray(saved.remainingItemIds)) {
    for (let i = 0; i < saved.remainingItemIds.length; i += 1) {
      if (!mazeItemIds.has(saved.remainingItemIds[i])) {
        return createRestorationFailure(
          'collectible_mismatch',
          'Saved collectible data does not match the reconstructed maze seed.'
        )
      }
    }
    const remainingItemIdSet = new Set(saved.remainingItemIds)
    restoredItems = allMazeItems
      .filter((item) => remainingItemIdSet.has(item.id))
      .map((item) => ({ ...item }))
  } else {
    restoredItems = allMazeItems.map((item) => ({ ...item }))
  }

  // 4. Reconstruct remaining keycards from deterministic maze keycards + saved IDs
  const allMazeKeycards =
    objectivesEnabled && Array.isArray(maze.keycards) ? maze.keycards : []
  const mazeKeycardIds = new Set(
    allMazeKeycards.map((kc) => kc?.id).filter(Boolean)
  )

  let restoredKeycards
  if (!objectivesEnabled) {
    restoredKeycards = []
  } else if (Array.isArray(saved.remainingKeycardIds)) {
    for (let i = 0; i < saved.remainingKeycardIds.length; i += 1) {
      if (!mazeKeycardIds.has(saved.remainingKeycardIds[i])) {
        return createRestorationFailure(
          'keycard_mismatch',
          'Saved keycard data does not match the reconstructed maze seed.'
        )
      }
    }
    const remainingKeycardIdSet = new Set(saved.remainingKeycardIds)
    restoredKeycards = allMazeKeycards
      .filter((kc) => remainingKeycardIdSet.has(kc.id))
      .map((kc) => ({ ...kc }))
  } else {
    restoredKeycards = allMazeKeycards.map((kc) => ({ ...kc }))
  }

  // 5. Derive consistent item/shard/keycard progression counters
  const totalItems = allMazeItems.length
  const itemsCollected = Math.max(0, totalItems - restoredItems.length)
  const totalShards = countSoulShards(allMazeItems)
  const remainingShards = countSoulShards(restoredItems)
  const shardsCollected = Math.max(0, totalShards - remainingShards)
  const totalNonShardCollectibles = Math.max(0, totalItems - totalShards)
  const nonShardCollectiblesCollected = Math.max(
    0,
    itemsCollected - shardsCollected
  )

  const totalKeys = objectivesEnabled ? allMazeKeycards.length : 0
  const keysCollected = objectivesEnabled
    ? Math.max(0, totalKeys - restoredKeycards.length)
    : 0
  const isExitLocked = objectivesEnabled && restoredKeycards.length > 0

  // 6. Restore vitals, inventory, active effects, scoring, and echo path
  const maxHealth = Math.max(1, Number(saved.maxHealth) || 100)
  const health = Math.max(0, Math.min(maxHealth, Number(saved.health)))
  const maxBattery = Math.max(1, Number(saved.maxBattery) || 100)
  const battery = Math.max(0, Math.min(maxBattery, Number(saved.battery)))

  const maxFlareAmmo =
    saved.maxFlareAmmo === undefined
      ? MAX_FLARE_AMMO
      : Math.min(MAX_FLARE_AMMO, resolveFlareAmmoCap(saved.maxFlareAmmo))
  const flareAmmo =
    saved.flareAmmo === undefined
      ? Math.min(maxFlareAmmo, STARTING_FLARE_AMMO)
      : normalizeFlareAmmo(saved.flareAmmo, maxFlareAmmo, STARTING_FLARE_AMMO)
  const chamberLoaded = normalizeFlareChamberLoaded(
    typeof saved.chamberLoaded === 'boolean' ? saved.chamberLoaded : undefined,
    flareAmmo
  )

  const hasWon = Boolean(saved.hasWon)
  const isGameOver = Boolean(saved.isGameOver) || health <= 0
  const restoredIncapacitatedEnemies = restoreIncapacitatedEnemiesForMaze(
    saved.incapacitatedEnemies,
    maze,
    currentLevel,
    hasWon || isGameOver
  )

  const inventory = restoreInventoryFromSaved(saved.inventory)
  const activeEffects = isGameOver
    ? createInitialActiveEffects()
    : restoreActiveEffectsFromSaved(saved.activeEffects)

  let echoPath = []
  if (!hasWon && !isGameOver && (activeEffects.echoRevealRemainingMs || 0) > 0 && maze.exit) {
    const pathResult = findShortestPath(maze.grid, playerPos, maze.exit)
    if (pathResult?.found && Array.isArray(pathResult.path)) {
      echoPath = pathResult.path
    }
  }

  const levelsCompleted = Math.max(
    0,
    Math.round(Number(saved.levelsCompleted) || 0)
  )
  const highestLevelReached = Math.max(
    currentLevel,
    Math.round(Number(saved.highestLevelReached) || currentLevel)
  )
  const damageTaken = Math.max(0, Math.round(Number(saved.damageTaken) || 0))
  const hitsTaken = Math.max(0, Math.round(Number(saved.hitsTaken) || 0))
  const shardBonus = clampSafeScore(saved.shardBonus)
  const collectibleBonus = clampSafeScore(saved.collectibleBonus)
  const levelBaseCumulativeScore = clampSafeScore(saved.levelBaseCumulativeScore)
  const cumulativeScore = clampSafeScore(
    saved.cumulativeScore ?? levelBaseCumulativeScore
  )
  const completedLevelScores = restoreCompletedLevelScores(
    saved.completedLevelScores
  )
  const lastDirection = VALID_DIRECTIONS.includes(saved.lastDirection)
    ? saved.lastDirection
    : 'down'

  const playtimeMs = Math.max(
    0,
    Math.round(
      Number(saved.playtimeMs ?? saveDocument.metadata?.playtimeMs ?? 0) || 0
    )
  )

  const prevRunId = Number.isInteger(options.previousRunId)
    ? options.previousRunId
    : 0
  const nextRunId = Math.max(1, prevRunId + 1)

  const reconstructedState = {
    gameMode: GAME_MODES.STANDARD,
    isSandbox: false,
    sandboxConfig: null,
    currentLevel,
    completedLevel: hasWon ? currentLevel : null,
    completedRunId: null,
    levelsCompleted,
    highestLevelReached,
    baseSeed,
    seed,
    maze,
    playerPos,
    hasWon,
    isGameOver,
    health,
    maxHealth,
    damageTaken,
    hitsTaken,
    battery,
    maxBattery,
    flareAmmo,
    maxFlareAmmo,
    chamberLoaded,
    restoredIncapacitatedEnemies,
    lastDirection,
    blockedBump: null,
    items: restoredItems,
    totalItems,
    itemsCollected,
    shardsCollected,
    totalShards,
    shardBonus,
    nonShardCollectiblesCollected,
    totalNonShardCollectibles,
    collectibleBonus,
    levelBaseCumulativeScore,
    cumulativeScore,
    completedLevelScores,
    lastLevelScoreSummary: null,
    objectivesEnabled,
    keycards: restoredKeycards,
    totalKeys,
    keysCollected,
    isExitLocked,
    inventory,
    activeEffects,
    echoPath,
    effects: [],
    runId: nextRunId,
    eventCounter: 0,
    recentActivationEventIds: [],
    lastEvent: null,
  }

  return {
    ok: true,
    data: {
      gameState: reconstructedState,
      playtimeMs,
      slotId: saveDocument.slotId,
      slotType: saveDocument.slotType,
      slotName: saveDocument.slotName,
      metadata: saveDocument.metadata,
    },
  }
}
