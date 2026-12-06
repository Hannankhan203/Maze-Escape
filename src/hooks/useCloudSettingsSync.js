import { useCallback, useEffect, useRef, useState } from 'react'
import {
  computeSettingsDigest,
  extractCanonicalSettings,
  getDefaultAllSettings,
  loadSettingsSyncMeta,
  sanitizeAllSettings,
  saveAllSettings,
  saveSettingsSyncMeta,
} from '../utils/persistence.js'
import {
  loadCloudSettings,
  saveCloudSettings,
} from '../services/cloudSettingsService.js'

export const CLOUD_SETTINGS_SYNC_STATES = Object.freeze({
  LOCAL_ONLY: 'LOCAL_ONLY',
  HYDRATING_CLOUD: 'HYDRATING_CLOUD',
  HYDRATE_ERROR_LOCAL_FALLBACK: 'HYDRATE_ERROR_LOCAL_FALLBACK',
  SYNCED: 'SYNCED',
  DIRTY_PENDING: 'DIRTY_PENDING',
  SAVING: 'SAVING',
  OFFLINE_PENDING: 'OFFLINE_PENDING',
})

export const CLOUD_SETTINGS_DEBOUNCE_MS = 700
export const MAX_OFFLINE_SYNC_RETRIES = 3

function createEmptyPreHydrationEdits() {
  return {
    resetRequested: false,
    patches: new Map(),
  }
}

function hasPreHydrationEdits(pendingEdits) {
  return Boolean(
    pendingEdits &&
      (pendingEdits.resetRequested ||
        (pendingEdits.patches && pendingEdits.patches.size > 0))
  )
}

function applyPreHydrationEdits(baseSettings, pendingEdits) {
  if (!hasPreHydrationEdits(pendingEdits)) {
    return sanitizeAllSettings(baseSettings)
  }

  const working = pendingEdits.resetRequested
    ? getDefaultAllSettings()
    : sanitizeAllSettings(baseSettings)

  if (pendingEdits.patches && pendingEdits.patches.size > 0) {
    pendingEdits.patches.forEach(({ category, key, value }) => {
      if (!category || !key || !working[category]) return
      working[category] = {
        ...working[category],
        [key]: value,
      }
    })
  }

  return sanitizeAllSettings(working)
}

/**
 * Synchronizes canonical user settings between App state, localStorage, and
 * Firestore `players/{uid}/settings/preferences` without blocking startup or
 * mutating unrelated gameplay/cloud-save systems.
 */
export function useCloudSettingsSync({ settings, setSettings, auth }) {
  const [syncState, setSyncState] = useState(
    CLOUD_SETTINGS_SYNC_STATES.LOCAL_ONLY
  )

  const syncStateRef = useRef(syncState)
  const latestSettingsRef = useRef(settings)
  const setSettingsRef = useRef(setSettings)

  const authEpochRef = useRef(0)
  const hasSettledAuthRef = useRef(false)
  const activeUidRef = useRef(null)
  const hydratedUidRef = useRef(null)
  const hydrationInFlightRef = useRef(false)
  const needsRehydrationRef = useRef(false)

  const docExistsRef = useRef(false)
  const cloudCreatedAtRef = useRef(null)
  const needsCreatedAtHealRef = useRef(false)
  const lastSyncedDigestRef = useRef(null)

  const debounceTimerRef = useRef(null)
  const writeInFlightUidRef = useRef(null)
  const queuedWriteAfterInFlightRef = useRef(false)
  const retryCountRef = useRef(0)

  const preHydrationEditsRef = useRef(createEmptyPreHydrationEdits())

  const updateSyncState = useCallback((nextState) => {
    syncStateRef.current = nextState
    setSyncState(nextState)
  }, [])

  useEffect(() => {
    latestSettingsRef.current = settings
  }, [settings])

  useEffect(() => {
    setSettingsRef.current = setSettings
  }, [setSettings])

  const clearDebounceTimer = useCallback(() => {
    if (debounceTimerRef.current !== null && typeof window !== 'undefined') {
      window.clearTimeout(debounceTimerRef.current)
      debounceTimerRef.current = null
    }
  }, [])

  const flushCloudSave = useCallback(
    async (targetUid = null, options = {}) => {
      const uid = targetUid || activeUidRef.current
      if (!uid) return false
      if (activeUidRef.current !== uid) return false
      if (hydrationInFlightRef.current || hydratedUidRef.current !== uid) {
        return false
      }

      if (writeInFlightUidRef.current === uid) {
        queuedWriteAfterInFlightRef.current = true
        return false
      }
      if (writeInFlightUidRef.current !== null) {
        return false
      }

      const opEpoch = authEpochRef.current
      writeInFlightUidRef.current = uid

      try {
        let forceWrite = Boolean(options.force)
        let clearGuestMigration = Boolean(options.clearGuestMigration)

        while (true) {
          if (
            opEpoch !== authEpochRef.current ||
            activeUidRef.current !== uid
          ) {
            queuedWriteAfterInFlightRef.current = false
            return false
          }

          const canonicalToSave = sanitizeAllSettings(latestSettingsRef.current)
          const nextDigest = computeSettingsDigest(canonicalToSave)

          if (
            !forceWrite &&
            docExistsRef.current &&
            lastSyncedDigestRef.current === nextDigest
          ) {
            const currentMeta = loadSettingsSyncMeta()
            if (currentMeta.pendingSyncUid === uid) {
              saveSettingsSyncMeta({
                ...currentMeta,
                pendingSyncUid: null,
                lastSyncedUid: uid,
                lastSyncedDigest: nextDigest,
                updatedAtMs: Date.now(),
              })
            }
            queuedWriteAfterInFlightRef.current = false
            updateSyncState(CLOUD_SETTINGS_SYNC_STATES.SYNCED)
            return true
          }

          queuedWriteAfterInFlightRef.current = false
          updateSyncState(CLOUD_SETTINGS_SYNC_STATES.SAVING)

          const result = await saveCloudSettings(uid, canonicalToSave, {
            existingCreatedAt: cloudCreatedAtRef.current,
            docExists: docExistsRef.current,
            healCreatedAt: needsCreatedAtHealRef.current,
          })

          // Discard stale response if user switched accounts or signed out mid-flight
          if (
            opEpoch !== authEpochRef.current ||
            activeUidRef.current !== uid
          ) {
            queuedWriteAfterInFlightRef.current = false
            return false
          }

          if (result.ok) {
            docExistsRef.current = true
            needsCreatedAtHealRef.current = false
            lastSyncedDigestRef.current = result.data.digest
            retryCountRef.current = 0

            const currentMeta = loadSettingsSyncMeta()
            saveSettingsSyncMeta({
              ...currentMeta,
              lastSyncedUid: uid,
              pendingSyncUid: null,
              lastSyncedDigest: result.data.digest,
              ...(clearGuestMigration
                ? { dirtyGuestEdits: false, guestSnapshot: null }
                : {}),
              updatedAtMs: Date.now(),
            })

            if (queuedWriteAfterInFlightRef.current) {
              queuedWriteAfterInFlightRef.current = false
              forceWrite = false
              clearGuestMigration = false
              continue
            }

            updateSyncState(CLOUD_SETTINGS_SYNC_STATES.SYNCED)
            return true
          }

          queuedWriteAfterInFlightRef.current = false
          const currentMeta = loadSettingsSyncMeta()
          saveSettingsSyncMeta({
            ...currentMeta,
            pendingSyncUid: uid,
            updatedAtMs: Date.now(),
          })

          if (result.error?.retryable) {
            updateSyncState(CLOUD_SETTINGS_SYNC_STATES.OFFLINE_PENDING)
          } else {
            updateSyncState(
              CLOUD_SETTINGS_SYNC_STATES.HYDRATE_ERROR_LOCAL_FALLBACK
            )
          }
          return false
        }
      } finally {
        if (writeInFlightUidRef.current === uid) {
          writeInFlightUidRef.current = null
        }
      }
    },
    [updateSyncState]
  )

  const scheduleDebouncedCloudSave = useCallback(
    (uid, candidateSettings) => {
      if (!uid || activeUidRef.current !== uid) return

      clearDebounceTimer()
      const digest = computeSettingsDigest(candidateSettings)

      if (
        docExistsRef.current &&
        lastSyncedDigestRef.current === digest &&
        !queuedWriteAfterInFlightRef.current
      ) {
        updateSyncState(CLOUD_SETTINGS_SYNC_STATES.SYNCED)
        return
      }

      const currentMeta = loadSettingsSyncMeta()
      saveSettingsSyncMeta({
        ...currentMeta,
        pendingSyncUid: uid,
        updatedAtMs: Date.now(),
      })

      updateSyncState(CLOUD_SETTINGS_SYNC_STATES.DIRTY_PENDING)

      if (typeof window === 'undefined') {
        void flushCloudSave(uid)
        return
      }

      debounceTimerRef.current = window.setTimeout(() => {
        debounceTimerRef.current = null
        void flushCloudSave(uid)
      }, CLOUD_SETTINGS_DEBOUNCE_MS)
    },
    [clearDebounceTimer, flushCloudSave, updateSyncState]
  )

  const hydrateUserFromCloud = useCallback(
    async (uid, opEpoch, { wasAnotherUidSwitch = false } = {}) => {
      hydrationInFlightRef.current = true
      needsRehydrationRef.current = false
      updateSyncState(CLOUD_SETTINGS_SYNC_STATES.HYDRATING_CLOUD)

      const result = await loadCloudSettings(uid)

      if (opEpoch !== authEpochRef.current || activeUidRef.current !== uid) {
        return
      }

      hydrationInFlightRef.current = false

      if (!result.ok) {
        needsRehydrationRef.current = Boolean(result.error?.retryable)
        const meta = loadSettingsSyncMeta()

        // Never expose another user's cached localStorage settings as fallback
        if (meta.lastSyncedUid !== uid && wasAnotherUidSwitch) {
          const safeFallback = getDefaultAllSettings()
          saveAllSettings(safeFallback)
          latestSettingsRef.current = safeFallback
          setSettingsRef.current?.(safeFallback)
        }

        updateSyncState(
          CLOUD_SETTINGS_SYNC_STATES.HYDRATE_ERROR_LOCAL_FALLBACK
        )
        return
      }

      retryCountRef.current = 0
      const meta = loadSettingsSyncMeta()
      const pendingEdits = preHydrationEditsRef.current
      preHydrationEditsRef.current = createEmptyPreHydrationEdits()

      if (result.data.exists) {
        docExistsRef.current = true
        hydratedUidRef.current = uid
        cloudCreatedAtRef.current = result.data.createdAt
        needsCreatedAtHealRef.current = !result.data.createdAt
        lastSyncedDigestRef.current = result.data.digest

        const resolvedSettings = applyPreHydrationEdits(
          result.data.settings,
          pendingEdits
        )
        const resolvedDigest = computeSettingsDigest(resolvedSettings)

        saveAllSettings(resolvedSettings)
        latestSettingsRef.current = resolvedSettings
        setSettingsRef.current?.(resolvedSettings)

        const hasNewerLocalOverlay = resolvedDigest !== result.data.digest

        saveSettingsSyncMeta({
          ...meta,
          lastSyncedUid: uid,
          dirtyGuestEdits: false,
          guestSnapshot: null,
          pendingSyncUid: hasNewerLocalOverlay ? uid : null,
          lastSyncedDigest: result.data.digest,
          updatedAtMs: Date.now(),
        })

        if (hasNewerLocalOverlay) {
          scheduleDebouncedCloudSave(uid, resolvedSettings)
        } else {
          updateSyncState(CLOUD_SETTINGS_SYNC_STATES.SYNCED)
        }
        return
      }

      // No cloud settings document exists yet for this UID
      docExistsRef.current = false
      hydratedUidRef.current = uid
      cloudCreatedAtRef.current = null
      needsCreatedAtHealRef.current = false
      lastSyncedDigestRef.current = null

      const hasExplicitPreHydrationEdits = hasPreHydrationEdits(pendingEdits)
      const hasGenuineGuestEdits = Boolean(
        meta.dirtyGuestEdits &&
          meta.guestSnapshot &&
          !meta.lastSyncedUid &&
          !wasAnotherUidSwitch
      )
      const hasOfflinePendingForSameUid = Boolean(
        meta.pendingSyncUid === uid && meta.lastSyncedUid === uid
      )

      if (
        hasExplicitPreHydrationEdits ||
        hasGenuineGuestEdits ||
        hasOfflinePendingForSameUid
      ) {
        const seedBase = hasGenuineGuestEdits
          ? meta.guestSnapshot
          : hasOfflinePendingForSameUid
            ? latestSettingsRef.current
            : getDefaultAllSettings()

        const migratedSettings = applyPreHydrationEdits(seedBase, pendingEdits)
        saveAllSettings(migratedSettings)
        latestSettingsRef.current = migratedSettings
        setSettingsRef.current?.(migratedSettings)

        await flushCloudSave(uid, {
          force: true,
          clearGuestMigration: true,
        })
        return
      }

      // Fresh account with no genuine unauthenticated guest edits:
      // retain safe defaults and defer cloud document creation until the first user edit.
      const cleanSettings =
        wasAnotherUidSwitch ||
        (meta.lastSyncedUid && meta.lastSyncedUid !== uid)
          ? getDefaultAllSettings()
          : sanitizeAllSettings(latestSettingsRef.current)

      saveAllSettings(cleanSettings)
      latestSettingsRef.current = cleanSettings
      setSettingsRef.current?.(cleanSettings)

      saveSettingsSyncMeta({
        ...meta,
        lastSyncedUid: uid,
        dirtyGuestEdits: false,
        guestSnapshot: null,
        pendingSyncUid: null,
        lastSyncedDigest: null,
        updatedAtMs: Date.now(),
      })

      updateSyncState(CLOUD_SETTINGS_SYNC_STATES.SYNCED)
    },
    [flushCloudSave, scheduleDebouncedCloudSave, updateSyncState]
  )

  // React to Firebase Authentication state transitions
  useEffect(() => {
    if (auth?.loading) {
      return
    }

    const currentUid =
      auth?.isConfigured && auth?.userId ? String(auth.userId).trim() : null
    const previousUid = activeUidRef.current
    const isInitialSettlement = !hasSettledAuthRef.current

    // Same UID (including anonymous guest upgrade via linkWithCredential):
    // preserve active hydration/sync state and flush if offline pending.
    if (!isInitialSettlement && currentUid === previousUid) {
      if (
        currentUid &&
        syncStateRef.current === CLOUD_SETTINGS_SYNC_STATES.OFFLINE_PENDING &&
        typeof navigator !== 'undefined' &&
        navigator.onLine !== false
      ) {
        void flushCloudSave(currentUid)
      }
      return
    }

    hasSettledAuthRef.current = true
    authEpochRef.current += 1
    const opEpoch = authEpochRef.current

    clearDebounceTimer()
    queuedWriteAfterInFlightRef.current = false
    retryCountRef.current = 0
    activeUidRef.current = currentUid

    // Signed out or Firebase unconfigured
    if (!currentUid) {
      hydrationInFlightRef.current = false
      hydratedUidRef.current = null
      needsRehydrationRef.current = false
      docExistsRef.current = false
      cloudCreatedAtRef.current = null
      lastSyncedDigestRef.current = null

      const meta = loadSettingsSyncMeta()
      const preAuthEdits = preHydrationEditsRef.current
      preHydrationEditsRef.current = createEmptyPreHydrationEdits()

      if (previousUid !== null || meta.lastSyncedUid !== null) {
        // Explicit sign-out or session expiration: isolate prior account preferences
        // so they cannot masquerade as guest edits or leak into a subsequent account.
        const restoredGuest =
          meta.dirtyGuestEdits && meta.guestSnapshot
            ? sanitizeAllSettings(meta.guestSnapshot)
            : getDefaultAllSettings()

        const nextLocal = hasPreHydrationEdits(preAuthEdits)
          ? applyPreHydrationEdits(restoredGuest, preAuthEdits)
          : restoredGuest

        saveAllSettings(nextLocal)
        latestSettingsRef.current = nextLocal
        setSettingsRef.current?.(nextLocal)

        saveSettingsSyncMeta({
          ...meta,
          lastSyncedUid: null,
          lastSyncedDigest: null,
          ...(hasPreHydrationEdits(preAuthEdits)
            ? {
                dirtyGuestEdits: true,
                guestSnapshot: extractCanonicalSettings(nextLocal),
              }
            : {}),
          updatedAtMs: Date.now(),
        })
      } else if (hasPreHydrationEdits(preAuthEdits)) {
        const nextGuest = applyPreHydrationEdits(
          latestSettingsRef.current,
          preAuthEdits
        )
        saveAllSettings(nextGuest)
        latestSettingsRef.current = nextGuest
        setSettingsRef.current?.(nextGuest)

        saveSettingsSyncMeta({
          ...meta,
          dirtyGuestEdits: true,
          lastSyncedUid: null,
          pendingSyncUid: null,
          lastSyncedDigest: null,
          guestSnapshot: extractCanonicalSettings(nextGuest),
          updatedAtMs: Date.now(),
        })
      }

      Promise.resolve().then(() => {
        if (opEpoch === authEpochRef.current && activeUidRef.current === null) {
          updateSyncState(CLOUD_SETTINGS_SYNC_STATES.LOCAL_ONLY)
        }
      })
      return
    }

    // Authenticated UID active (new sign-in, initial load, or UID switch)
    const wasAnotherUidSwitch = Boolean(
      previousUid !== null && previousUid !== currentUid
    )
    hydratedUidRef.current = null
    docExistsRef.current = false
    cloudCreatedAtRef.current = null
    lastSyncedDigestRef.current = null

    if (wasAnotherUidSwitch) {
      // Discard any pre-hydration edits associated with the previous UID
      preHydrationEditsRef.current = createEmptyPreHydrationEdits()
    }

    void hydrateUserFromCloud(currentUid, opEpoch, { wasAnotherUidSwitch })
  }, [
    auth?.isConfigured,
    auth?.loading,
    auth?.userId,
    clearDebounceTimer,
    flushCloudSave,
    hydrateUserFromCloud,
    updateSyncState,
  ])

  /**
   * Notifies the sync controller of an explicit user settings edit or reset.
   * Must ONLY be called from user-driven setting handlers (never on initial load
   * or cloud hydration commits).
   */
  const recordUserSettingsChange = useCallback(
    (nextCanonicalSettings, changeInfo = null) => {
      const canonical = sanitizeAllSettings(nextCanonicalSettings)
      latestSettingsRef.current = canonical

      // Record patch if auth is still loading or cloud hydration is in flight
      if (!hasSettledAuthRef.current || hydrationInFlightRef.current) {
        const pending = preHydrationEditsRef.current
        if (changeInfo?.type === 'reset') {
          pending.resetRequested = true
          pending.patches.clear()
        } else if (changeInfo?.category && changeInfo?.key) {
          pending.patches.set(`${changeInfo.category}.${changeInfo.key}`, {
            category: changeInfo.category,
            key: changeInfo.key,
            value: canonical[changeInfo.category]?.[changeInfo.key],
          })
        }

        if (activeUidRef.current) {
          updateSyncState(CLOUD_SETTINGS_SYNC_STATES.DIRTY_PENDING)
        }
        return
      }

      const activeUid = activeUidRef.current
      if (!activeUid) {
        // Genuine unauthenticated / local-only guest edit
        const meta = loadSettingsSyncMeta()
        saveSettingsSyncMeta({
          ...meta,
          dirtyGuestEdits: true,
          lastSyncedUid: null,
          pendingSyncUid: null,
          lastSyncedDigest: null,
          guestSnapshot: extractCanonicalSettings(canonical),
          updatedAtMs: Date.now(),
        })
        updateSyncState(CLOUD_SETTINGS_SYNC_STATES.LOCAL_ONLY)
        return
      }

      retryCountRef.current = 0
      if (hydratedUidRef.current !== activeUid) {
        // Hydration previously failed (e.g. offline): track pending sync and
        // still mark edits so reconnect can re-hydrate/merge safely.
        const pending = preHydrationEditsRef.current
        if (changeInfo?.type === 'reset') {
          pending.resetRequested = true
          pending.patches.clear()
        } else if (changeInfo?.category && changeInfo?.key) {
          pending.patches.set(`${changeInfo.category}.${changeInfo.key}`, {
            category: changeInfo.category,
            key: changeInfo.key,
            value: canonical[changeInfo.category]?.[changeInfo.key],
          })
        }
        const meta = loadSettingsSyncMeta()
        saveSettingsSyncMeta({
          ...meta,
          pendingSyncUid: activeUid,
          updatedAtMs: Date.now(),
        })
        updateSyncState(CLOUD_SETTINGS_SYNC_STATES.OFFLINE_PENDING)
        return
      }

      scheduleDebouncedCloudSave(activeUid, canonical)
    },
    [scheduleDebouncedCloudSave, updateSyncState]
  )

  const retryCloudSync = useCallback(() => {
    const uid = activeUidRef.current
    if (!uid) return
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return
    if (retryCountRef.current >= MAX_OFFLINE_SYNC_RETRIES) return

    if (needsRehydrationRef.current && !hydrationInFlightRef.current) {
      retryCountRef.current += 1
      void hydrateUserFromCloud(uid, authEpochRef.current)
      return
    }

    if (
      syncStateRef.current === CLOUD_SETTINGS_SYNC_STATES.OFFLINE_PENDING ||
      syncStateRef.current === CLOUD_SETTINGS_SYNC_STATES.DIRTY_PENDING
    ) {
      retryCountRef.current += 1
      clearDebounceTimer()
      void flushCloudSave(uid)
    }
  }, [clearDebounceTimer, flushCloudSave, hydrateUserFromCloud])

  // Browser connectivity & page lifecycle handling (bounded retry + flush on hide/unload)
  useEffect(() => {
    if (typeof window === 'undefined') return undefined

    const handleOnline = () => {
      retryCountRef.current = 0
      const uid = activeUidRef.current
      if (!uid) return

      if (needsRehydrationRef.current && !hydrationInFlightRef.current) {
        void hydrateUserFromCloud(uid, authEpochRef.current)
        return
      }

      const meta = loadSettingsSyncMeta()
      if (
        syncStateRef.current === CLOUD_SETTINGS_SYNC_STATES.OFFLINE_PENDING ||
        syncStateRef.current === CLOUD_SETTINGS_SYNC_STATES.DIRTY_PENDING ||
        meta.pendingSyncUid === uid
      ) {
        clearDebounceTimer()
        void flushCloudSave(uid)
      }
    }

    const handlePageHide = () => {
      const uid = activeUidRef.current
      if (!uid) return
      if (debounceTimerRef.current !== null) {
        clearDebounceTimer()
        void flushCloudSave(uid)
      }
    }

    const handleVisibilityChange = () => {
      if (typeof document === 'undefined') return
      const uid = activeUidRef.current
      if (!uid) return

      if (document.visibilityState === 'hidden') {
        if (debounceTimerRef.current !== null) {
          clearDebounceTimer()
          void flushCloudSave(uid)
        }
        return
      }

      if (document.visibilityState === 'visible') {
        retryCloudSync()
      }
    }

    window.addEventListener('online', handleOnline)
    window.addEventListener('pagehide', handlePageHide)
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibilityChange)
    }

    return () => {
      window.removeEventListener('online', handleOnline)
      window.removeEventListener('pagehide', handlePageHide)
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibilityChange)
      }
    }
  }, [clearDebounceTimer, flushCloudSave, hydrateUserFromCloud, retryCloudSync])

  // Cleanup timer on unmount
  useEffect(() => {
    return () => {
      clearDebounceTimer()
    }
  }, [clearDebounceTimer])

  return {
    syncState,
    recordUserSettingsChange,
    retryCloudSync,
  }
}
