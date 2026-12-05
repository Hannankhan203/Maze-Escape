/**
 * Reliable Unsaved-Progress Detection for THE ABYSS
 *
 * Computes a deterministic fingerprint from actual restorable gameplay state
 * so THE ABYSS can accurately determine whether loading another cloud save
 * would discard meaningful progress in the active gameplay session.
 *
 * Rules:
 * - If the player is on the Start Screen (not actively in a gameplay session),
 *   there is no active session progress at risk -> returns false.
 * - If the player is in Developer Sandbox mode, standard campaign progress is
 *   not active -> returns false.
 * - If the active gameplay session matches the last confirmed cloud save or
 *   loaded cloud save baseline (same state fingerprint and minimal elapsed
 *   delta), there is no unsaved progress -> returns false.
 * - On a brand-new Level 1 session where the player has not moved off the
 *   starting cell, has not collected anything, has taken no damage, has not
 *   drained meaningful battery, and has elapsed < 3 seconds, returns false.
 * - Otherwise returns true so the player is protected by the 3-option
 *   unsaved-progress confirmation (Save Game / Load Without Saving / Cancel).
 */

import { GAME_MODES } from '../sandbox/sandboxSession.js'
import {
  MAX_FLARE_AMMO,
  STARTING_FLARE_AMMO,
  normalizeFlareAmmo,
  normalizeFlareChamberLoaded,
  resolveFlareAmmoCap,
} from '../mechanics/flareGunConfig.js'

const MIN_UNSAVED_ELAPSED_DELTA_MS = 3000

function getSortedRemainingIds(entries) {
  if (!Array.isArray(entries)) return []
  return entries
    .map((entry) => (typeof entry === 'string' ? entry : entry?.id || ''))
    .filter(Boolean)
    .sort()
}

function getSortedObjectEntries(obj) {
  if (!obj || typeof obj !== 'object') return []
  return Object.keys(obj)
    .sort()
    .map((key) => [key, obj[key]])
}

/**
 * Builds a deterministic fingerprint string representing all meaningful
 * restorable gameplay progress for a standard session.
 */
export function createGameplayProgressFingerprint(state, options = {}) {
  if (!state || typeof state !== 'object') {
    return ''
  }

  const resolvedBattery = Number.isFinite(options.liveBattery)
    ? options.liveBattery
    : Number(state.battery) || 0

  const remainingItemIds = Array.isArray(state.remainingItemIds)
    ? [...state.remainingItemIds].sort()
    : getSortedRemainingIds(state.items)

  const remainingKeycardIds = Array.isArray(state.remainingKeycardIds)
    ? [...state.remainingKeycardIds].sort()
    : getSortedRemainingIds(state.keycards)

  const completedLevelKeys =
    state.completedLevelScores && typeof state.completedLevelScores === 'object'
      ? Object.keys(state.completedLevelScores)
          .sort()
          .map((k) => [k, state.completedLevelScores[k]?.score ?? 0])
      : []

  const snapshot = {
    baseSeed: state.baseSeed ?? null,
    seed: state.seed ?? null,
    currentLevel: state.currentLevel ?? 1,
    levelsCompleted: state.levelsCompleted ?? 0,
    highestLevelReached: state.highestLevelReached ?? 1,
    objectivesEnabled: state.objectivesEnabled !== false,
    row: state.playerPos?.row ?? null,
    col: state.playerPos?.col ?? null,
    health: Math.round((Number(state.health) || 0) * 10) / 10,
    maxHealth: Math.round((Number(state.maxHealth) || 100) * 10) / 10,
    battery: Math.round(resolvedBattery),
    flareAmmo: normalizeFlareAmmo(
      state.flareAmmo,
      resolveFlareAmmoCap(state.maxFlareAmmo ?? MAX_FLARE_AMMO),
      STARTING_FLARE_AMMO
    ),
    maxFlareAmmo: resolveFlareAmmoCap(state.maxFlareAmmo ?? MAX_FLARE_AMMO),
    chamberLoaded: normalizeFlareChamberLoaded(
      typeof options.liveChamberLoaded === 'boolean'
        ? options.liveChamberLoaded
        : state.chamberLoaded,
      normalizeFlareAmmo(
        state.flareAmmo,
        resolveFlareAmmoCap(state.maxFlareAmmo ?? MAX_FLARE_AMMO),
        STARTING_FLARE_AMMO
      )
    ),
    damageTaken: state.damageTaken ?? 0,
    hitsTaken: state.hitsTaken ?? 0,
    hasWon: Boolean(state.hasWon),
    isGameOver: Boolean(state.isGameOver),
    itemsCollected: state.itemsCollected ?? 0,
    shardsCollected: state.shardsCollected ?? 0,
    keysCollected: state.keysCollected ?? 0,
    isExitLocked: Boolean(state.isExitLocked),
    remainingItemIds,
    remainingKeycardIds,
    inventory: getSortedObjectEntries(state.inventory),
    wardingCharmsCount: state.activeEffects?.wardingCharmsCount ?? 0,
    shardBonus: state.shardBonus ?? 0,
    collectibleBonus: state.collectibleBonus ?? 0,
    levelBaseCumulativeScore: state.levelBaseCumulativeScore ?? 0,
    cumulativeScore: state.cumulativeScore ?? 0,
    completedLevelKeys,
  }

  return JSON.stringify(snapshot)
}

/**
 * Checks whether a fresh (never-saved) standard gameplay session has
 * accumulated any meaningful gameplay progress.
 */
function hasMeaningfulFreshSessionActivity(
  state,
  elapsedMs,
  liveBattery,
  liveChamberLoaded
) {
  if (!state) return false

  if ((state.currentLevel || 1) > 1) return true
  if ((state.levelsCompleted || 0) > 0) return true
  if ((state.itemsCollected || 0) > 0) return true
  if ((state.shardsCollected || 0) > 0) return true
  if ((state.keysCollected || 0) > 0) return true
  if ((state.damageTaken || 0) > 0 || (state.hitsTaken || 0) > 0) return true
  if ((state.cumulativeScore || 0) > 0 || (state.shardBonus || 0) > 0) return true
  if (state.flareAmmo !== undefined && state.flareAmmo !== STARTING_FLARE_AMMO) return true
  const resolvedChamberLoaded = normalizeFlareChamberLoaded(
    typeof liveChamberLoaded === 'boolean' ? liveChamberLoaded : state.chamberLoaded,
    normalizeFlareAmmo(
      state.flareAmmo,
      resolveFlareAmmoCap(state.maxFlareAmmo ?? MAX_FLARE_AMMO),
      STARTING_FLARE_AMMO
    )
  )
  if (resolvedChamberLoaded !== (STARTING_FLARE_AMMO > 0)) return true
  if (state.hasWon || state.isGameOver) return true

  const startPos = state.maze?.start
  if (
    startPos &&
    state.playerPos &&
    (state.playerPos.row !== startPos.row || state.playerPos.col !== startPos.col)
  ) {
    return true
  }

  const maxHealth = Number(state.maxHealth) || 100
  if (Number.isFinite(state.health) && state.health < maxHealth) {
    return true
  }

  const maxBattery = Number(state.maxBattery) || 100
  const resolvedBattery = Number.isFinite(liveBattery)
    ? liveBattery
    : Number(state.battery)
  if (Number.isFinite(resolvedBattery) && resolvedBattery < maxBattery - 1) {
    return true
  }

  if (Number.isFinite(elapsedMs) && elapsedMs >= MIN_UNSAVED_ELAPSED_DELTA_MS) {
    return true
  }

  return false
}

/**
 * Determines whether the player currently has unsaved gameplay progress that
 * would be lost by loading a different save slot.
 *
 * @param {object} params
 * @param {boolean} params.isPlaying - True when an active gameplay session is mounted
 * @param {object} params.gameState - Current reducer state
 * @param {number} params.elapsedMs - Current run timer elapsed ms
 * @param {number} [params.liveBattery] - Current live 3D engine flashlight battery
 * @param {{ fingerprint: string, playtimeMs: number } | null} params.savedBaseline
 *   Baseline recorded when the current session was loaded or last saved to cloud
 */
export function hasUnsavedSessionProgress({
  isPlaying,
  gameState,
  elapsedMs = 0,
  liveBattery,
  liveChamberLoaded,
  savedBaseline = null,
}) {
  if (!isPlaying || !gameState) {
    return false
  }

  if (gameState.isSandbox || gameState.gameMode === GAME_MODES.SANDBOX) {
    return false
  }

  const currentFingerprint = createGameplayProgressFingerprint(gameState, {
    liveBattery,
    liveChamberLoaded,
  })

  if (savedBaseline && typeof savedBaseline.fingerprint === 'string') {
    if (currentFingerprint !== savedBaseline.fingerprint) {
      return true
    }
    const baselinePlaytime = Number.isFinite(savedBaseline.playtimeMs)
      ? savedBaseline.playtimeMs
      : 0
    const deltaMs = Math.abs((Number(elapsedMs) || 0) - baselinePlaytime)
    return deltaMs >= MIN_UNSAVED_ELAPSED_DELTA_MS
  }

  return hasMeaningfulFreshSessionActivity(
    gameState,
    elapsedMs,
    liveBattery,
    liveChamberLoaded
  )
}
