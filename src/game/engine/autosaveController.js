/**
 * Automatic Cloud Save Controller for THE ABYSS (Stage 9)
 *
 * Coordinates automatic cloud saves strictly through Stage 7's `writeAutosave`
 * API targeting the player's dedicated `autosave` document.
 *
 * Guarantees:
 * - Never calls `writeManualSave()` or writes to manual slots (`slot_1`..`slot_5`).
 * - Never executes automatic cloud writes while the local Autosave setting is disabled.
 * - Re-verifies the live authenticated Firebase user UID before AND after every write.
 * - Discards stale asynchronous completions after sign-out, account switching, or
 *   session boundary resets so one account's state can never leak into another.
 * - Deduplicates repeated level-transition events via deterministic checkpoint keys.
 * - Enforces an in-flight lock (queuing at most one pending level-transition checkpoint
 *   if a write is already running) and always releases locks on failure.
 * - Enforces a minimum 60-second interval for periodic safety checkpoints, skipping
 *   redundant writes when gameplay state has not meaningfully changed.
 * - Never updates the unsaved-progress baseline before Firestore confirms success,
 *   and preserves the last confirmed autosave metadata if a later attempt fails.
 */

import { auth as firebaseAuth, isFirebaseConfigured } from '../../services/firebase.js'
import {
  AUTOSAVE_SLOT_ID,
  CLOUD_SAVE_ERROR_CODES,
  hasSaveInSlot,
  writeAutosave,
} from '../../services/cloudSaveService.js'
import { GAME_MODES } from '../sandbox/sandboxSession.js'
import { createGameplayProgressFingerprint } from './unsavedProgress.js'

export const MIN_PERIODIC_AUTOSAVE_INTERVAL_MS = 60_000

export const AUTOSAVE_STATUS = Object.freeze({
  IDLE: 'idle',
  SAVING: 'saving',
  SAVED: 'saved',
  FAILED: 'failed',
  DISABLED: 'disabled',
})

export const AUTOSAVE_TRIGGERS = Object.freeze({
  LEVEL_TRANSITION: 'level_transition',
  PERIODIC: 'periodic',
})

const NON_RETRYABLE_AUTOSAVE_ERROR_CODES = new Set([
  CLOUD_SAVE_ERROR_CODES.NOT_CONFIGURED,
  CLOUD_SAVE_ERROR_CODES.UNAUTHENTICATED,
  CLOUD_SAVE_ERROR_CODES.PERMISSION_DENIED,
  CLOUD_SAVE_ERROR_CODES.INVALID_PAYLOAD,
  CLOUD_SAVE_ERROR_CODES.PAYLOAD_TOO_LARGE,
  CLOUD_SAVE_ERROR_CODES.INVALID_SLOT,
  CLOUD_SAVE_ERROR_CODES.SLOT_TYPE_MISMATCH,
])

const RETRYABLE_AUTOSAVE_ERROR_CODES = new Set([
  CLOUD_SAVE_ERROR_CODES.NETWORK_OFFLINE,
  CLOUD_SAVE_ERROR_CODES.QUOTA_EXCEEDED,
  CLOUD_SAVE_ERROR_CODES.DUPLICATE_WRITE,
])

/**
 * Classifies whether a cloud autosave failure is transient and safe to retry
 * automatically (`network_offline`, `quota_exceeded`, `duplicate_write`, or
 * retryable `unexpected`) versus non-retryable (`permission_denied`,
 * `invalid_payload`, `payload_too_large`, `invalid_slot`, `slot_type_mismatch`,
 * `unauthenticated`, `not_configured`, or any error with `retryable === false`).
 */
export function isRetryableAutosaveError(error) {
  if (!error || typeof error !== 'object') {
    return false
  }
  if (error.retryable === false) {
    return false
  }
  const code = typeof error.code === 'string' ? error.code : ''
  if (NON_RETRYABLE_AUTOSAVE_ERROR_CODES.has(code)) {
    return false
  }
  if (error.retryable === true) {
    return true
  }
  if (RETRYABLE_AUTOSAVE_ERROR_CODES.has(code)) {
    return true
  }
  if (code === CLOUD_SAVE_ERROR_CODES.UNEXPECTED) {
    return true
  }
  return false
}

/**
 * Maps Stage 7 cloud save errors into concise, player-safe messages without
 * exposing Firebase internals, stack traces, or credentials.
 */
export function mapAutosaveErrorMessage(error) {
  const code = error?.code || ''
  switch (code) {
    case CLOUD_SAVE_ERROR_CODES.NOT_CONFIGURED:
      return 'Cloud saves are unavailable in Offline Mode.'
    case CLOUD_SAVE_ERROR_CODES.UNAUTHENTICATED:
      return 'Sign in or use Guest Mode to enable cloud autosave.'
    case CLOUD_SAVE_ERROR_CODES.PERMISSION_DENIED:
      return 'Cloud autosave was rejected by server security rules for the current session or save data.'
    case CLOUD_SAVE_ERROR_CODES.QUOTA_EXCEEDED:
      return 'Cloud save quota limit reached. Try again later or use manual save.'
    case CLOUD_SAVE_ERROR_CODES.NETWORK_OFFLINE:
      return 'Unable to reach cloud storage. Check your internet connection.'
    case CLOUD_SAVE_ERROR_CODES.DUPLICATE_WRITE:
      return 'Another autosave is already in progress.'
    case CLOUD_SAVE_ERROR_CODES.PAYLOAD_TOO_LARGE:
    case CLOUD_SAVE_ERROR_CODES.INVALID_PAYLOAD:
    case CLOUD_SAVE_ERROR_CODES.SLOT_TYPE_MISMATCH:
    case CLOUD_SAVE_ERROR_CODES.INVALID_SLOT:
      return 'Current gameplay snapshot could not be validated for autosave.'
    default:
      return 'Could not complete cloud autosave. Your previous save remains intact.'
  }
}

/**
 * Verifies that the current gameplay runtime is at a stable, standard campaign
 * state safe to capture for autosave (never during loading, elevator animation,
 * spawn intro, extraction, victory/game-over, sandbox, or viewport errors).
 */
export function isGameplayStateEligibleForAutosave({
  isPlaying,
  gameLaunchState,
  gameState,
  isArrivalLocked = false,
  isLevelTransitionActive = false,
  isSpawnIntroActive = false,
  isExtractionActive = false,
  viewportError = null,
} = {}) {
  if (!isPlaying || gameLaunchState !== 'playing') {
    return false
  }
  if (
    isArrivalLocked ||
    isLevelTransitionActive ||
    isSpawnIntroActive ||
    isExtractionActive ||
    viewportError
  ) {
    return false
  }
  if (!gameState || typeof gameState !== 'object') {
    return false
  }
  if (gameState.isSandbox || gameState.gameMode === GAME_MODES.SANDBOX) {
    return false
  }
  if (gameState.hasWon || gameState.isGameOver) {
    return false
  }
  if (!Array.isArray(gameState.maze?.grid) || gameState.maze.grid.length === 0) {
    return false
  }
  if (
    !gameState.playerPos ||
    !Number.isInteger(gameState.playerPos.row) ||
    !Number.isInteger(gameState.playerPos.col)
  ) {
    return false
  }
  return true
}

/**
 * Deterministic checkpoint identity for a completed inter-level transition.
 */
export function buildLevelTransitionCheckpointKey({
  transitionId,
  runId,
  level,
  seed,
} = {}) {
  return `level-transition:${Number(transitionId) || 0}:run:${Number(runId) || 0}:lvl:${Number(level) || 1}:seed:${Number(seed) || 0}`
}

function defaultGetLiveAuthContext() {
  const configured = Boolean(isFirebaseConfigured && firebaseAuth)
  const currentUser = configured ? firebaseAuth.currentUser : null
  return {
    isConfigured: configured,
    uid: currentUser?.uid || null,
    isAnonymous: Boolean(currentUser?.isAnonymous),
  }
}

/**
 * Creates an isolated, stateful autosave coordinator with concurrency locking,
 * checkpoint deduplication, periodic throttling, and account-switch collision safety.
 */
export function createAutosaveController({
  writeAutosaveFn = writeAutosave,
  checkExistingAutosaveFn = () => hasSaveInSlot(AUTOSAVE_SLOT_ID),
  getLiveAuthContext = defaultGetLiveAuthContext,
  nowFn = () => Date.now(),
  minPeriodicIntervalMs = MIN_PERIODIC_AUTOSAVE_INTERVAL_MS,
  onStatusChange = null,
  onAutosaveConfirmed = null,
} = {}) {
  const safeMinIntervalMs = Math.max(
    MIN_PERIODIC_AUTOSAVE_INTERVAL_MS,
    Number(minPeriodicIntervalMs) || MIN_PERIODIC_AUTOSAVE_INTERVAL_MS
  )

  let enabled = true
  let activeUid = null
  let sessionEpoch = 0
  let inFlight = false
  let completedCheckpointKeys = new Set()
  let pendingRetryCheckpointKey = null
  let lastNonRetryableFailureFingerprint = null
  let lastConfirmedFingerprint = null
  let lastConfirmedAutosave = null
  let lastPeriodicAnchorMs = nowFn()
  let queuedLevelTransition = null
  let requiresExistingAutosaveCheck = false
  let autosaveCollisionProtected = false

  let statusState = {
    status: AUTOSAVE_STATUS.IDLE,
    label: '',
    detail: '',
    trigger: null,
    level: null,
    updatedAtMs: 0,
    uid: null,
    lastConfirmedAutosave: null,
  }

  function emitStatus(nextPatch) {
    statusState = {
      ...statusState,
      ...nextPatch,
      uid: activeUid,
      lastConfirmedAutosave: lastConfirmedAutosave
        ? { ...lastConfirmedAutosave }
        : null,
      updatedAtMs: nowFn(),
    }
    onStatusChange?.({ ...statusState })
  }

  function hasUnconfirmedCheckpoint() {
    return Boolean(
      pendingRetryCheckpointKey &&
        !completedCheckpointKeys.has(pendingRetryCheckpointKey)
    )
  }

  function getStatus() {
    return {
      ...statusState,
      requiresExistingAutosaveCheck,
      autosaveCollisionProtected,
      hasUnconfirmedCheckpoint: hasUnconfirmedCheckpoint(),
      lastConfirmedAutosave: lastConfirmedAutosave
        ? { ...lastConfirmedAutosave }
        : null,
    }
  }

  function isInFlight() {
    return inFlight
  }

  function setEnabled(nextEnabled, { announceDisabled = false } = {}) {
    const normalized = Boolean(nextEnabled)
    const changed = normalized !== enabled
    enabled = normalized
    if (!enabled) {
      queuedLevelTransition = null
      if ((changed || announceDisabled) && !inFlight) {
        emitStatus({
          status: AUTOSAVE_STATUS.DISABLED,
          label: 'Autosave disabled',
          detail: 'Automatic cloud saves are turned off in Settings.',
          trigger: null,
        })
      }
      return
    }
    if (changed) {
      lastNonRetryableFailureFingerprint = null
      lastPeriodicAnchorMs = nowFn()
      if (statusState.status === AUTOSAVE_STATUS.DISABLED) {
        emitStatus({
          status: AUTOSAVE_STATUS.IDLE,
          label: '',
          detail: '',
          trigger: null,
        })
      }
    }
  }

  function syncAccount(nextUid, { protectExistingAutosave = false } = {}) {
    const normalizedUid = typeof nextUid === 'string' && nextUid.trim() ? nextUid : null
    if (normalizedUid === activeUid) {
      if (protectExistingAutosave && normalizedUid) {
        requiresExistingAutosaveCheck = true
        autosaveCollisionProtected = false
        lastNonRetryableFailureFingerprint = null
      }
      return
    }
    activeUid = normalizedUid
    sessionEpoch += 1
    completedCheckpointKeys = new Set()
    pendingRetryCheckpointKey = null
    lastNonRetryableFailureFingerprint = null
    lastConfirmedFingerprint = null
    lastConfirmedAutosave = null
    queuedLevelTransition = null
    requiresExistingAutosaveCheck = Boolean(protectExistingAutosave && normalizedUid)
    autosaveCollisionProtected = false
    lastPeriodicAnchorMs = nowFn()
    emitStatus({
      status: enabled ? AUTOSAVE_STATUS.IDLE : AUTOSAVE_STATUS.DISABLED,
      label: enabled ? '' : 'Autosave disabled',
      detail: enabled ? '' : 'Automatic cloud saves are turned off in Settings.',
      trigger: null,
      level: null,
    })
  }

  function markSessionBoundary({ resetCheckpointHistory = true } = {}) {
    sessionEpoch += 1
    queuedLevelTransition = null
    pendingRetryCheckpointKey = null
    lastNonRetryableFailureFingerprint = null
    requiresExistingAutosaveCheck = false
    autosaveCollisionProtected = false
    lastPeriodicAnchorMs = nowFn()
    if (resetCheckpointHistory) {
      completedCheckpointKeys = new Set()
      lastConfirmedFingerprint = null
    }
  }

  function markRestoredSaveBaseline({ fingerprint = null } = {}) {
    sessionEpoch += 1
    queuedLevelTransition = null
    pendingRetryCheckpointKey = null
    lastNonRetryableFailureFingerprint = null
    requiresExistingAutosaveCheck = false
    autosaveCollisionProtected = false
    lastConfirmedFingerprint = typeof fingerprint === 'string' ? fingerprint : null
    lastPeriodicAnchorMs = nowFn()
  }

  function markManualSaveBaseline({ fingerprint = null } = {}) {
    if (typeof fingerprint === 'string' && fingerprint) {
      lastConfirmedFingerprint = fingerprint
    }
    pendingRetryCheckpointKey = null
    lastNonRetryableFailureFingerprint = null
    lastPeriodicAnchorMs = nowFn()
  }

  function clearTransientStatus() {
    if (inFlight) return
    if (
      statusState.status === AUTOSAVE_STATUS.SAVED ||
      statusState.status === AUTOSAVE_STATUS.FAILED ||
      statusState.status === AUTOSAVE_STATUS.DISABLED
    ) {
      emitStatus({
        status: AUTOSAVE_STATUS.IDLE,
        label: '',
        detail: '',
        trigger: null,
      })
    }
  }

  async function drainQueuedLevelTransitionIfValid() {
    if (
      queuedLevelTransition &&
      enabled &&
      queuedLevelTransition.epoch === sessionEpoch
    ) {
      const nextQueued = queuedLevelTransition
      queuedLevelTransition = null
      await requestAutosave({
        trigger: nextQueued.trigger,
        checkpointKey: nextQueued.checkpointKey,
        getSnapshot: nextQueued.getSnapshot,
        checkEligibility: nextQueued.checkEligibility,
        hasUnsavedChanges: true,
      })
    }
  }

  async function requestAutosave({
    trigger = AUTOSAVE_TRIGGERS.LEVEL_TRANSITION,
    checkpointKey = null,
    getSnapshot = null,
    snapshot = null,
    isEligible = true,
    checkEligibility = null,
    hasUnsavedChanges = true,
    enabledOverride,
  } = {}) {
    const effectiveEnabled =
      enabledOverride !== undefined ? Boolean(enabledOverride) : enabled

    // 1. Respect disabled autosave setting strictly (zero cloud writes)
    if (!effectiveEnabled) {
      queuedLevelTransition = null
      return { ok: false, skipped: true, reason: 'disabled' }
    }

    // 2. Verify live gameplay stability before capturing or writing
    const liveEligible =
      typeof checkEligibility === 'function' ? Boolean(checkEligibility()) : Boolean(isEligible)
    if (!liveEligible) {
      return { ok: false, skipped: true, reason: 'not_eligible' }
    }

    const resolvedSnapshot =
      snapshot || (typeof getSnapshot === 'function' ? getSnapshot() : null)
    if (!resolvedSnapshot?.gameState || resolvedSnapshot.isSandbox) {
      return { ok: false, skipped: true, reason: 'not_eligible' }
    }

    // 3. Re-check live Firebase configuration & authenticated UID before write.
    // Offline and local-only / unauthenticated sessions skip cloud autosave cleanly
    // without attempting a cloud write or emitting a misleading failure notification.
    const preAuth = getLiveAuthContext()
    if (!preAuth?.isConfigured) {
      return { ok: false, skipped: true, reason: 'unconfigured' }
    }

    if (!preAuth.uid) {
      if (activeUid !== null) {
        syncAccount(null)
      }
      return { ok: false, skipped: true, reason: 'unauthenticated' }
    }

    if (preAuth.uid !== activeUid) {
      syncAccount(preAuth.uid, {
        protectExistingAutosave: activeUid !== null,
      })
    }

    // 4. Deduplicate completed level-transition checkpoints
    if (
      trigger === AUTOSAVE_TRIGGERS.LEVEL_TRANSITION &&
      checkpointKey &&
      completedCheckpointKeys.has(checkpointKey)
    ) {
      return { ok: false, skipped: true, reason: 'duplicate_checkpoint' }
    }

    const currentFingerprint = createGameplayProgressFingerprint(
      resolvedSnapshot.gameState
    )

    // 5. Enforce minimum 60s interval for periodic saves (or 5s backoff when retrying an unconfirmed transition checkpoint)
    const now = nowFn()
    const isRetryingFailedCheckpoint = hasUnconfirmedCheckpoint()
    if (trigger === AUTOSAVE_TRIGGERS.PERIODIC) {
      if (
        !isRetryingFailedCheckpoint &&
        lastNonRetryableFailureFingerprint &&
        currentFingerprint === lastNonRetryableFailureFingerprint
      ) {
        return {
          ok: false,
          skipped: true,
          reason: 'non_retryable_failure_unchanged',
        }
      }
      const requiredIntervalMs = isRetryingFailedCheckpoint
        ? Math.min(safeMinIntervalMs, 5_000)
        : safeMinIntervalMs
      if (now - lastPeriodicAnchorMs < requiredIntervalMs) {
        return { ok: false, skipped: true, reason: 'throttled' }
      }
      if (
        !isRetryingFailedCheckpoint &&
        (!hasUnsavedChanges ||
          (lastConfirmedFingerprint && currentFingerprint === lastConfirmedFingerprint))
      ) {
        return { ok: false, skipped: true, reason: 'unchanged' }
      }
    }

    // 5.5. If a previous check already confirmed the switched-to account has an existing
    // cloud autosave document, never overwrite it automatically with the unmigrated run.
    if (autosaveCollisionProtected) {
      lastPeriodicAnchorMs = now
      if (trigger === AUTOSAVE_TRIGGERS.LEVEL_TRANSITION) {
        emitStatus({
          status: AUTOSAVE_STATUS.FAILED,
          label: 'Existing Autosave protected',
          detail:
            'Your account already has a cloud Autosave. Use Save Game in the Pause Menu to save this run to a manual slot.',
          trigger,
          level: resolvedSnapshot.gameState.currentLevel ?? 1,
        })
      }
      return {
        ok: false,
        skipped: true,
        protectedExistingAutosave: true,
        reason: 'existing_autosave_protected',
      }
    }

    // 6. Prevent overlapping writes via in-flight lock
    if (inFlight) {
      if (trigger === AUTOSAVE_TRIGGERS.LEVEL_TRANSITION) {
        queuedLevelTransition = {
          trigger,
          checkpointKey,
          getSnapshot: typeof getSnapshot === 'function' ? getSnapshot : () => resolvedSnapshot,
          checkEligibility:
            typeof checkEligibility === 'function' ? checkEligibility : () => Boolean(isEligible),
          epoch: sessionEpoch,
        }
        return { ok: false, queued: true, reason: 'in_flight_queued' }
      }
      return { ok: false, skipped: true, reason: 'in_flight' }
    }

    const writeEpoch = sessionEpoch
    const writeUid = preAuth.uid
    const writeLevel = resolvedSnapshot.gameState.currentLevel ?? 1
    const effectiveCheckpointKey =
      checkpointKey || (isRetryingFailedCheckpoint ? pendingRetryCheckpointKey : null)

    if (
      lastNonRetryableFailureFingerprint &&
      (trigger === AUTOSAVE_TRIGGERS.LEVEL_TRANSITION ||
        currentFingerprint !== lastNonRetryableFailureFingerprint)
    ) {
      lastNonRetryableFailureFingerprint = null
    }

    inFlight = true
    lastPeriodicAnchorMs = now

    // 6.5. Verify whether the newly authenticated account already has an `autosave` document
    // before writing an active run that was started prior to a mid-run account switch.
    if (requiresExistingAutosaveCheck) {
      let existingCheck
      try {
        existingCheck = await checkExistingAutosaveFn(AUTOSAVE_SLOT_ID)
      } catch (error) {
        existingCheck = {
          ok: false,
          error: {
            code: CLOUD_SAVE_ERROR_CODES.UNEXPECTED,
            message: error?.message || 'Unable to verify existing cloud autosave.',
          },
        }
      }

      const postCheckAuth = getLiveAuthContext()
      if (
        sessionEpoch !== writeEpoch ||
        !postCheckAuth?.uid ||
        postCheckAuth.uid !== writeUid
      ) {
        inFlight = false
        await drainQueuedLevelTransitionIfValid()
        return {
          ok: false,
          stale: true,
          reason: 'account_or_session_changed',
        }
      }

      if (!existingCheck?.ok) {
        inFlight = false
        if (isRetryableAutosaveError(existingCheck?.error)) {
          if (effectiveCheckpointKey) {
            pendingRetryCheckpointKey = effectiveCheckpointKey
          }
        } else {
          pendingRetryCheckpointKey = null
          lastNonRetryableFailureFingerprint = currentFingerprint
        }
        lastPeriodicAnchorMs = nowFn()
        emitStatus({
          status: AUTOSAVE_STATUS.FAILED,
          label: 'Autosave failed',
          detail: mapAutosaveErrorMessage(existingCheck?.error),
          trigger,
          level: writeLevel,
        })
        await drainQueuedLevelTransitionIfValid()
        return existingCheck
      }

      if (existingCheck.data?.exists) {
        inFlight = false
        requiresExistingAutosaveCheck = false
        autosaveCollisionProtected = true
        pendingRetryCheckpointKey = null
        lastPeriodicAnchorMs = nowFn()
        emitStatus({
          status: AUTOSAVE_STATUS.FAILED,
          label: 'Existing Autosave protected',
          detail:
            'Your account already has a cloud Autosave. Use Save Game in the Pause Menu to save this run to a manual slot.',
          trigger,
          level: writeLevel,
        })
        await drainQueuedLevelTransitionIfValid()
        return {
          ok: false,
          skipped: true,
          protectedExistingAutosave: true,
          reason: 'existing_autosave_protected',
        }
      }

      // No existing autosave document exists on the newly signed-in account:
      // safe to write the active run into this account's empty autosave slot.
      requiresExistingAutosaveCheck = false
    }

    emitStatus({
      status: AUTOSAVE_STATUS.SAVING,
      label: 'Autosaving…',
      detail: `Saving Level ${writeLevel} to cloud Autosave slot`,
      trigger,
      level: writeLevel,
    })

    let result
    try {
      result = await writeAutosaveFn(resolvedSnapshot.gameState, {
        playtimeMs: resolvedSnapshot.playtimeMs,
        score: resolvedSnapshot.score,
        expectedUid: writeUid,
      })
    } catch (error) {
      result = {
        ok: false,
        error: {
          code: CLOUD_SAVE_ERROR_CODES.UNEXPECTED,
          message: error?.message || 'Autosave failed.',
        },
      }
    } finally {
      inFlight = false
    }

    // 7. Re-verify active account & session epoch after async write completes
    const postAuth = getLiveAuthContext()
    const accountOrSessionChanged =
      sessionEpoch !== writeEpoch || !postAuth?.uid || postAuth.uid !== writeUid

    if (accountOrSessionChanged) {
      await drainQueuedLevelTransitionIfValid()
      return {
        ok: false,
        stale: true,
        reason: 'account_or_session_changed',
      }
    }

    if (result?.ok) {
      if (effectiveCheckpointKey) {
        completedCheckpointKeys.add(effectiveCheckpointKey)
      }
      if (
        pendingRetryCheckpointKey &&
        (!effectiveCheckpointKey ||
          pendingRetryCheckpointKey === effectiveCheckpointKey)
      ) {
        completedCheckpointKeys.add(pendingRetryCheckpointKey)
        pendingRetryCheckpointKey = null
      }
      lastNonRetryableFailureFingerprint = null
      lastConfirmedFingerprint = currentFingerprint
      lastConfirmedAutosave = {
        uid: writeUid,
        slotId: AUTOSAVE_SLOT_ID,
        level: writeLevel,
        savedAtMs: nowFn(),
        checkpointKey: effectiveCheckpointKey || null,
      }
      lastPeriodicAnchorMs = nowFn()

      emitStatus({
        status: AUTOSAVE_STATUS.SAVED,
        label: 'Autosaved',
        detail: `Level ${writeLevel} stored in Autosave slot`,
        trigger,
        level: writeLevel,
      })

      onAutosaveConfirmed?.({
        uid: writeUid,
        snapshot: resolvedSnapshot,
        fingerprint: currentFingerprint,
        result,
        checkpointKey: effectiveCheckpointKey,
        trigger,
      })
    } else {
      // Failed autosave must NOT mark checkpoint completed, must NOT update baseline,
      // and must NOT erase lastConfirmedAutosave. Only genuinely retryable transient
      // failures retain pendingRetryCheckpointKey; non-retryable failures clear retry
      // state and suppress unchanged periodic retries until state or account changes.
      if (isRetryableAutosaveError(result?.error)) {
        if (effectiveCheckpointKey) {
          pendingRetryCheckpointKey = effectiveCheckpointKey
        }
      } else {
        pendingRetryCheckpointKey = null
        lastNonRetryableFailureFingerprint = currentFingerprint
      }
      lastPeriodicAnchorMs = nowFn()
      emitStatus({
        status: AUTOSAVE_STATUS.FAILED,
        label: 'Autosave failed',
        detail: mapAutosaveErrorMessage(result?.error),
        trigger,
        level: writeLevel,
      })
    }

    // 8. Drain at most one queued level-transition checkpoint if still valid & enabled
    await drainQueuedLevelTransitionIfValid()

    return result
  }

  return {
    getStatus,
    isInFlight,
    hasUnconfirmedCheckpoint,
    setEnabled,
    syncAccount,
    markSessionBoundary,
    markRestoredSaveBaseline,
    markManualSaveBaseline,
    clearTransientStatus,
    requestAutosave,
  }
}
