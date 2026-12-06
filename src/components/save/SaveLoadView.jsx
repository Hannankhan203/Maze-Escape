import { useCallback, useEffect, useRef, useState } from 'react'
import Button from '../common/Button.jsx'
import { useAuth } from '../../context/useAuth.js'
import { formatElapsedTime } from '../../game/mechanics/runTimer.js'
import {
  AUTOSAVE_SLOT_ID,
  MANUAL_SLOT_IDS,
  MAX_SLOT_NAME_LENGTH,
  deleteManualSave,
  getDefaultSlotName,
  isManualSlotId,
  listPlayerSaves,
  readSaveSlot,
  writeManualSave,
} from '../../services/cloudSaveService.js'

const EMPTY_SLOTS_STATE = Object.freeze({
  autosave: null,
  manualSaves: [],
  bySlotId: {},
  incompatibleBySlotId: {},
  incompatibleSaves: [],
  loadedForUid: null,
  skippedInvalidCount: 0,
})

function formatSavedTimestamp(isoString) {
  if (!isoString || typeof isoString !== 'string') {
    return 'Unknown timestamp'
  }
  const date = new Date(isoString)
  if (!Number.isFinite(date.getTime())) {
    return isoString
  }
  try {
    return new Intl.DateTimeFormat(undefined, {
      year: 'numeric',
      month: 'short',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    }).format(date)
  } catch {
    return date.toLocaleString()
  }
}

function formatScore(value) {
  const safe = Number.isFinite(Number(value))
    ? Math.max(0, Math.round(Number(value)))
    : 0
  return safe.toLocaleString()
}

function getSlotHealthPercent(saveRecord) {
  if (Number.isFinite(saveRecord?.metadata?.health)) {
    return Math.max(0, Math.min(100, Math.round(saveRecord.metadata.health)))
  }
  const gs = saveRecord?.gameState
  if (
    gs &&
    Number.isFinite(gs.health) &&
    Number.isFinite(gs.maxHealth) &&
    gs.maxHealth > 0
  ) {
    return Math.max(0, Math.min(100, Math.round((gs.health / gs.maxHealth) * 100)))
  }
  return 0
}

function getSlotBatteryPercent(saveRecord) {
  if (Number.isFinite(saveRecord?.metadata?.battery)) {
    return Math.max(0, Math.min(100, Math.round(saveRecord.metadata.battery)))
  }
  const gs = saveRecord?.gameState
  if (
    gs &&
    Number.isFinite(gs.battery) &&
    Number.isFinite(gs.maxBattery) &&
    gs.maxBattery > 0
  ) {
    return Math.max(
      0,
      Math.min(100, Math.round((gs.battery / gs.maxBattery) * 100))
    )
  }
  return null
}

function getSlotKeycardsText(saveRecord) {
  const collected =
    saveRecord?.metadata?.keysCollected ?? saveRecord?.gameState?.keysCollected
  const total =
    saveRecord?.metadata?.totalKeys ?? saveRecord?.gameState?.totalKeys
  if (!Number.isFinite(collected) || !Number.isFinite(total)) return null
  return `${collected}/${total}`
}

function getSlotShardsText(saveRecord) {
  const collected =
    saveRecord?.metadata?.shardsCollected ?? saveRecord?.gameState?.shardsCollected
  const total =
    saveRecord?.metadata?.totalShards ?? saveRecord?.gameState?.totalShards
  if (!Number.isFinite(collected) || !Number.isFinite(total)) return null
  return `${collected}/${total}`
}

/**
 * Outer account-isolated boundary: keying SaveLoadSessionPanel by `userId`
 * guarantees React immediately unmounts stale account state and cancels any
 * in-flight responses whenever a user signs out, signs in, or switches accounts.
 */
export default function SaveLoadView(props) {
  const auth = useAuth()
  const sessionKey = `${auth.isConfigured ? 'cfg' : 'off'}:${auth.userId || 'signed-out'}`

  return <SaveLoadSessionPanel key={sessionKey} auth={auth} {...props} />
}

function SaveLoadSessionPanel({
  auth,
  mode = 'load',
  context = 'start',
  onModeChange = null,
  onOpenAuthModal = null,
  getSaveSnapshot = null,
  hasUnsavedProgress = null,
  onManualSaveConfirmed = null,
  onRestoreCloudSave = null,
  isSandbox = false,
  onBusyChange = null,
}) {
  const {
    userId,
    email,
    isGuest,
    isAuthenticated,
    isConfigured,
    loading: authLoading,
    isSubmitting: authSubmitting,
    signInAsGuest,
  } = auth

  const [slotsState, setSlotsState] = useState(EMPTY_SLOTS_STATE)
  const [isLoadingSlots, setIsLoadingSlots] = useState(() =>
    Boolean(isConfigured && userId)
  )
  const [isSubmittingSlotAction, setIsSubmittingSlotAction] = useState(false)
  const [activeOperationLabel, setActiveOperationLabel] = useState('')
  const [selectedSlotId, setSelectedSlotId] = useState(null)
  const [customSlotName, setCustomSlotName] = useState('')
  const [overwriteTarget, setOverwriteTarget] = useState(null)
  const [unsavedConfirmTarget, setUnsavedConfirmTarget] = useState(null)
  const [deleteTarget, setDeleteTarget] = useState(null)
  const [pendingLoadAfterSave, setPendingLoadAfterSave] = useState(null)
  const [feedback, setFeedback] = useState(null)
  const [loadError, setLoadError] = useState(null)

  const mountedRef = useRef(true)
  const fetchSeqRef = useRef(0)
  const actionLockRef = useRef(false)
  const deleteConfirmRef = useRef(null)

  const isSaveMode = mode === 'save'
  const isBusy = isLoadingSlots || isSubmittingSlotAction || authSubmitting

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      actionLockRef.current = false
    }
  }, [])

  useEffect(() => {
    onBusyChange?.(
      Boolean(isBusy || overwriteTarget || unsavedConfirmTarget || deleteTarget)
    )
  }, [isBusy, overwriteTarget, unsavedConfirmTarget, deleteTarget, onBusyChange])

  useEffect(() => {
    if (!deleteTarget) return
    deleteConfirmRef.current?.scrollIntoView?.({
      behavior: 'smooth',
      block: 'nearest',
    })
  }, [deleteTarget])

  useEffect(
    () => () => {
      onBusyChange?.(false)
    },
    [onBusyChange]
  )

  const refreshSlotsFromCloud = useCallback(async () => {
    if (!isConfigured || !userId) return
    const seq = fetchSeqRef.current + 1
    fetchSeqRef.current = seq

    setIsLoadingSlots(true)
    setLoadError(null)

    const result = await listPlayerSaves()

    if (!mountedRef.current || fetchSeqRef.current !== seq) {
      return
    }

    setIsLoadingSlots(false)

    if (!result.ok) {
      setLoadError(result.error)
      return
    }

    setSlotsState({
      autosave: result.data.autosave || null,
      manualSaves: result.data.manualSaves || [],
      bySlotId: result.data.bySlotId || {},
      incompatibleBySlotId: result.data.incompatibleBySlotId || {},
      incompatibleSaves: result.data.incompatibleSaves || [],
      loadedForUid: userId,
      skippedInvalidCount: result.data.skippedInvalidCount || 0,
    })
  }, [isConfigured, userId])

  // Initial fetch on mount for this authenticated UID (no synchronous setState)
  useEffect(() => {
    if (!isConfigured || !userId) {
      return undefined
    }
    const seq = fetchSeqRef.current + 1
    fetchSeqRef.current = seq
    let cancelled = false

    listPlayerSaves().then((result) => {
      if (cancelled || !mountedRef.current || fetchSeqRef.current !== seq) {
        return
      }
      setIsLoadingSlots(false)
      if (!result.ok) {
        setLoadError(result.error)
        return
      }
      setSlotsState({
        autosave: result.data.autosave || null,
        manualSaves: result.data.manualSaves || [],
        bySlotId: result.data.bySlotId || {},
        incompatibleBySlotId: result.data.incompatibleBySlotId || {},
        incompatibleSaves: result.data.incompatibleSaves || [],
        loadedForUid: userId,
        skippedInvalidCount: result.data.skippedInvalidCount || 0,
      })
    })

    return () => {
      cancelled = true
    }
  }, [isConfigured, userId])

  // Escape cancels open inline confirmation panels before bubbling up to Back
  useEffect(() => {
    if (
      (!overwriteTarget && !unsavedConfirmTarget && !deleteTarget) ||
      typeof window === 'undefined'
    ) {
      return undefined
    }

    const handleKeyDown = (event) => {
      if (event.key !== 'Escape' || isSubmittingSlotAction) return
      event.preventDefault()
      event.stopPropagation()
      setOverwriteTarget(null)
      setUnsavedConfirmTarget(null)
      setDeleteTarget(null)
    }

    window.addEventListener('keydown', handleKeyDown, true)
    return () => {
      window.removeEventListener('keydown', handleKeyDown, true)
    }
  }, [overwriteTarget, unsavedConfirmTarget, deleteTarget, isSubmittingSlotAction])

  const currentSnapshot =
    isSaveMode && typeof getSaveSnapshot === 'function' ? getSaveSnapshot() : null

  const canSaveCurrentSession = Boolean(
    isSaveMode &&
      !isSandbox &&
      currentSnapshot &&
      currentSnapshot.gameState &&
      !currentSnapshot.isSandbox
  )

  const handleSelectSlot = useCallback(
    (slotId) => {
      if (isBusy) return
      const existing = slotsState.bySlotId[slotId] || null
      const incompatible = slotsState.incompatibleBySlotId?.[slotId] || null
      if (!isSaveMode && !existing) {
        return
      }
      setSelectedSlotId(slotId)
      setOverwriteTarget(null)
      setUnsavedConfirmTarget(null)
      setDeleteTarget(null)
      setFeedback(null)
      if (isSaveMode) {
        setCustomSlotName(
          existing?.slotName ||
            incompatible?.slotName ||
            getDefaultSlotName(slotId)
        )
      }
    },
    [isBusy, isSaveMode, slotsState.bySlotId, slotsState.incompatibleBySlotId]
  )

  const executeManualSave = useCallback(
    async (slotId, slotNameOverride = null) => {
      if (actionLockRef.current || isLoadingSlots) return
      if (!isConfigured || !userId) {
        setFeedback({
          type: 'error',
          title: 'Cloud Save Unavailable',
          message:
            'Sign in (or enter Guest Mode) with Firebase configured to save to the cloud.',
        })
        return
      }

      const snapshot =
        typeof getSaveSnapshot === 'function' ? getSaveSnapshot() : null
      if (!snapshot || !snapshot.gameState || snapshot.isSandbox || isSandbox) {
        setFeedback({
          type: 'error',
          title: 'Cannot Save Current Session',
          message:
            'Only active standard campaign sessions can be saved to cloud save slots.',
        })
        return
      }

      const existingSlot =
        slotsState.bySlotId[slotId] ||
        slotsState.incompatibleBySlotId?.[slotId] ||
        null
      const resolvedName =
        typeof slotNameOverride === 'string' && slotNameOverride.trim()
          ? slotNameOverride.trim()
          : existingSlot?.slotName || getDefaultSlotName(slotId)

      actionLockRef.current = true
      setIsSubmittingSlotAction(true)
      setActiveOperationLabel(`Saving to ${getDefaultSlotName(slotId)}...`)
      setOverwriteTarget(null)
      setFeedback(null)

      try {
        const result = await writeManualSave(slotId, snapshot.gameState, {
          slotName: resolvedName,
          playtimeMs: snapshot.playtimeMs,
          score: snapshot.score,
        })

        // Abort safely if component unmounted (e.g. account switched mid-write)
        if (!mountedRef.current) {
          return
        }

        if (!result.ok) {
          setFeedback({
            type: 'error',
            title: 'Save Failed',
            message:
              result.error?.message ||
              'Failed to save your progress to cloud storage. Your local session is unchanged.',
            retryable: Boolean(result.error?.retryable),
            retryAction: () => {
              void executeManualSave(slotId, resolvedName)
            },
          })
          return
        }

        // Update unsaved-progress baseline ONLY after Firestore confirms success
        onManualSaveConfirmed?.({
          slotId,
          saveResult: result.data,
          snapshot,
        })

        setFeedback({
          type: 'success',
          title: 'Cloud Save Confirmed',
          message: `Saved Level ${result.data.metadata.level} to "${result.data.slotName}".`,
          canContinuePendingLoad: Boolean(pendingLoadAfterSave),
        })

        await refreshSlotsFromCloud()
      } finally {
        if (mountedRef.current) {
          actionLockRef.current = false
          setIsSubmittingSlotAction(false)
          setActiveOperationLabel('')
        }
      }
    },
    [
      isLoadingSlots,
      isConfigured,
      userId,
      getSaveSnapshot,
      isSandbox,
      slotsState.bySlotId,
      slotsState.incompatibleBySlotId,
      onManualSaveConfirmed,
      pendingLoadAfterSave,
      refreshSlotsFromCloud,
    ]
  )

  const handleRequestManualSave = useCallback(
    (slotId) => {
      if (isBusy || !canSaveCurrentSession) return
      const existing = slotsState.bySlotId[slotId] || null
      const incompatible = slotsState.incompatibleBySlotId?.[slotId] || null
      const occupiedRecord = existing || incompatible
      const candidateName =
        selectedSlotId === slotId && customSlotName.trim()
          ? customSlotName.trim()
          : occupiedRecord?.slotName || getDefaultSlotName(slotId)

      setSelectedSlotId(slotId)
      setCustomSlotName(candidateName)
      setDeleteTarget(null)
      setFeedback(null)

      if (occupiedRecord) {
        setOverwriteTarget({
          slotId,
          existingSave: existing
            ? existing
            : {
                slotId,
                slotName: incompatible.slotName || getDefaultSlotName(slotId),
                updatedAt: incompatible.updatedAt,
                isIncompatible: true,
                reason: incompatible.reason,
                metadata: {
                  level: incompatible.level ?? '—',
                  playtimeMs: 0,
                  score: 0,
                },
              },
          nextSlotName: candidateName,
        })
        return
      }

      void executeManualSave(slotId, candidateName)
    },
    [
      isBusy,
      canSaveCurrentSession,
      slotsState.bySlotId,
      slotsState.incompatibleBySlotId,
      selectedSlotId,
      customSlotName,
      executeManualSave,
    ]
  )

  const executeLoadSlot = useCallback(
    async (slotId) => {
      if (actionLockRef.current || isLoadingSlots) return
      if (!isConfigured || !userId) {
        setFeedback({
          type: 'error',
          title: 'Cloud Load Unavailable',
          message:
            'Sign in (or enter Guest Mode) with Firebase configured to load cloud saves.',
        })
        return
      }

      actionLockRef.current = true
      setIsSubmittingSlotAction(true)
      setActiveOperationLabel(`Loading ${getDefaultSlotName(slotId)}...`)
      setUnsavedConfirmTarget(null)
      setFeedback(null)

      try {
        const readResult = await readSaveSlot(slotId)

        // Discard stale load if account changed or panel unmounted mid-read
        if (!mountedRef.current) {
          return
        }

        if (!readResult.ok) {
          setFeedback({
            type: 'error',
            title: 'Load Failed',
            message:
              readResult.error?.message ||
              'Unable to read the selected cloud save slot. Your current session was not changed.',
            retryable: Boolean(readResult.error?.retryable),
            retryAction: () => {
              void executeLoadSlot(slotId)
            },
          })
          return
        }

        if (typeof onRestoreCloudSave !== 'function') {
          setFeedback({
            type: 'error',
            title: 'Restore Unavailable',
            message: 'Save restoration handler is not available in this view.',
          })
          return
        }

        const restoreResult = onRestoreCloudSave(readResult.data)
        if (!restoreResult || !restoreResult.ok) {
          setFeedback({
            type: 'error',
            title: 'Save Restoration Failed',
            message:
              restoreResult?.error?.message ||
              'The saved game could not be reconstructed safely. Your current session has been preserved.',
          })
          return
        }

        setPendingLoadAfterSave(null)
      } finally {
        if (mountedRef.current) {
          actionLockRef.current = false
          setIsSubmittingSlotAction(false)
          setActiveOperationLabel('')
        }
      }
    },
    [isLoadingSlots, isConfigured, userId, onRestoreCloudSave]
  )

  const handleRequestLoadSlot = useCallback(
    (slotId) => {
      if (isBusy) return
      const existing = slotsState.bySlotId[slotId] || null
      if (!existing) return

      setSelectedSlotId(slotId)
      setDeleteTarget(null)
      setFeedback(null)

      const hasUnsaved =
        context === 'pause' && typeof hasUnsavedProgress === 'function'
          ? Boolean(hasUnsavedProgress())
          : false

      if (hasUnsaved) {
        setUnsavedConfirmTarget({
          slotId,
          saveRecord: existing,
        })
        return
      }

      void executeLoadSlot(slotId)
    },
    [isBusy, slotsState.bySlotId, context, hasUnsavedProgress, executeLoadSlot]
  )

  const executeDeleteManualSave = useCallback(
    async (slotId, displayNameOverride = null) => {
      if (actionLockRef.current || isLoadingSlots) return

      if (!isManualSlotId(slotId)) {
        setFeedback({
          type: 'error',
          title: 'Cannot Delete Slot',
          message:
            'Only manual save slots (Save Slot 1 – Save Slot 5) can be deleted. The dedicated Autosave slot is protected.',
        })
        return
      }

      if (!isConfigured || !userId) {
        setFeedback({
          type: 'error',
          title: 'Cloud Delete Unavailable',
          message:
            'Sign in (or enter Guest Mode) with Firebase configured to delete cloud saves.',
        })
        return
      }

      const existingSlot =
        slotsState.bySlotId[slotId] ||
        slotsState.incompatibleBySlotId?.[slotId] ||
        null
      const resolvedName =
        typeof displayNameOverride === 'string' && displayNameOverride.trim()
          ? displayNameOverride.trim()
          : existingSlot?.slotName || getDefaultSlotName(slotId)

      actionLockRef.current = true
      setIsSubmittingSlotAction(true)
      setActiveOperationLabel(`Deleting ${getDefaultSlotName(slotId)}...`)
      setFeedback(null)

      try {
        const result = await deleteManualSave(slotId)

        // Discard stale delete completion if component unmounted (e.g. account switched)
        if (!mountedRef.current) {
          return
        }

        if (!result.ok) {
          setDeleteTarget(null)
          setFeedback({
            type: 'error',
            title: 'Delete Failed',
            message:
              result.error?.message ||
              'Failed to delete the selected cloud save slot. Your saved data was not removed.',
            retryable: Boolean(result.error?.retryable),
            retryAction: () => {
              void executeDeleteManualSave(slotId, resolvedName)
            },
          })
          return
        }

        // Remove the deleted slot from local UI state ONLY after Firestore confirms success
        setSlotsState((prev) => {
          const hadIncompatible = Boolean(prev.incompatibleBySlotId?.[slotId])
          const nextBySlotId = { ...prev.bySlotId }
          delete nextBySlotId[slotId]
          const nextIncompatibleBySlotId = { ...prev.incompatibleBySlotId }
          delete nextIncompatibleBySlotId[slotId]
          const nextManualSaves = (prev.manualSaves || []).filter(
            (entry) => entry?.slotId !== slotId
          )
          const nextIncompatibleSaves = (prev.incompatibleSaves || []).filter(
            (entry) => entry?.slotId !== slotId
          )
          const nextSkippedInvalidCount = hadIncompatible
            ? Math.max(0, (prev.skippedInvalidCount || 0) - 1)
            : prev.skippedInvalidCount || 0

          return {
            ...prev,
            bySlotId: nextBySlotId,
            manualSaves: nextManualSaves,
            incompatibleBySlotId: nextIncompatibleBySlotId,
            incompatibleSaves: nextIncompatibleSaves,
            skippedInvalidCount: nextSkippedInvalidCount,
          }
        })

        setDeleteTarget(null)
        setOverwriteTarget((prev) => (prev?.slotId === slotId ? null : prev))
        setUnsavedConfirmTarget((prev) => (prev?.slotId === slotId ? null : prev))
        if (selectedSlotId === slotId) {
          setSelectedSlotId(null)
          setCustomSlotName('')
        }
        setPendingLoadAfterSave((prev) => (prev?.slotId === slotId ? null : prev))

        const defaultLabel = getDefaultSlotName(slotId)
        const deletedLabel =
          resolvedName && resolvedName !== defaultLabel
            ? `"${resolvedName}" (${defaultLabel})`
            : defaultLabel

        setFeedback({
          type: 'success',
          title: 'Save Slot Deleted',
          message: `Permanently deleted ${deletedLabel} from cloud storage.`,
        })

        await refreshSlotsFromCloud()
      } finally {
        if (mountedRef.current) {
          actionLockRef.current = false
          setIsSubmittingSlotAction(false)
          setActiveOperationLabel('')
        }
      }
    },
    [
      isLoadingSlots,
      isConfigured,
      userId,
      slotsState.bySlotId,
      slotsState.incompatibleBySlotId,
      selectedSlotId,
      refreshSlotsFromCloud,
    ]
  )

  const handleRequestDeleteSlot = useCallback(
    (slotId) => {
      if (isBusy || !isManualSlotId(slotId)) return
      const existing = slotsState.bySlotId[slotId] || null
      const incompatible = !existing
        ? slotsState.incompatibleBySlotId?.[slotId] || null
        : null
      if (!existing && !incompatible) return

      setOverwriteTarget(null)
      setUnsavedConfirmTarget(null)
      setFeedback(null)

      const slotNumber = slotId.slice('slot_'.length)
      setDeleteTarget({
        slotId,
        slotNumber,
        existingSave: existing
          ? existing
          : {
              slotId,
              slotName: incompatible.slotName || getDefaultSlotName(slotId),
              updatedAt: incompatible.updatedAt,
              isIncompatible: true,
              reason: incompatible.reason,
              metadata: {
                level: incompatible.level ?? null,
                playtimeMs: null,
                score: null,
              },
            },
      })
    },
    [isBusy, slotsState.bySlotId, slotsState.incompatibleBySlotId]
  )

  const handleUnsavedSaveFirst = useCallback(() => {
    if (!unsavedConfirmTarget || isBusy) return
    setPendingLoadAfterSave({
      slotId: unsavedConfirmTarget.slotId,
      slotName:
        unsavedConfirmTarget.saveRecord?.slotName ||
        getDefaultSlotName(unsavedConfirmTarget.slotId),
      level: unsavedConfirmTarget.saveRecord?.metadata?.level ?? null,
    })
    setUnsavedConfirmTarget(null)
    setSelectedSlotId(null)
    setCustomSlotName('')
    setFeedback(null)
    onModeChange?.('save')
  }, [unsavedConfirmTarget, isBusy, onModeChange])

  const handleUnsavedLoadWithoutSaving = useCallback(() => {
    if (!unsavedConfirmTarget || isBusy) return
    const targetSlotId = unsavedConfirmTarget.slotId
    setUnsavedConfirmTarget(null)
    void executeLoadSlot(targetSlotId)
  }, [unsavedConfirmTarget, isBusy, executeLoadSlot])

  const handleContinuePendingLoad = useCallback(() => {
    if (!pendingLoadAfterSave || isBusy) return
    const targetSlotId = pendingLoadAfterSave.slotId
    setPendingLoadAfterSave(null)
    void executeLoadSlot(targetSlotId)
  }, [pendingLoadAfterSave, isBusy, executeLoadSlot])

  const handleGuestSignIn = useCallback(async () => {
    setFeedback(null)
    try {
      await signInAsGuest()
    } catch (err) {
      if (!mountedRef.current) return
      setFeedback({
        type: 'error',
        title: 'Guest Sign-In Failed',
        message:
          err instanceof Error
            ? err.message
            : 'Unable to start a Guest Mode session right now.',
      })
    }
  }, [signInAsGuest])

  const renderSlotCard = (slotId, { isAutosave = false } = {}) => {
    const record = slotsState.bySlotId[slotId] || null
    const incompatibleRecord = !record
      ? slotsState.incompatibleBySlotId?.[slotId] || null
      : null
    const isReadableOccupied = Boolean(record)
    const isIncompatibleOccupied = Boolean(incompatibleRecord)
    const isOccupied = isReadableOccupied || isIncompatibleOccupied
    const canDeleteSlot = !isAutosave && isManualSlotId(slotId) && isOccupied
    const isSelected = selectedSlotId === slotId
    const isLoadEmptyDisabled = !isSaveMode && !isReadableOccupied
    const isSaveBlocked = isSaveMode && (!canSaveCurrentSession || isAutosave)
    const isCardDisabled = isBusy || isLoadEmptyDisabled || isSaveBlocked
    const isCardVisuallyDisabled = isBusy || (isCardDisabled && !canDeleteSlot)

    const displayName =
      record?.slotName ||
      incompatibleRecord?.slotName ||
      getDefaultSlotName(slotId)
    const slotTypeLabel = isAutosave
      ? 'Dedicated Autosave Slot'
      : `Manual Slot ${slotId.slice('slot_'.length)}`

    const healthPct = isReadableOccupied ? getSlotHealthPercent(record) : null
    const batteryPct = isReadableOccupied ? getSlotBatteryPercent(record) : null
    const keycardsText = isReadableOccupied ? getSlotKeycardsText(record) : null
    const shardsText = isReadableOccupied ? getSlotShardsText(record) : null

    const statusBadgeClass = isIncompatibleOccupied
      ? 'lv-save-slot__status--incompatible'
      : isReadableOccupied
        ? isAutosave
          ? 'lv-save-slot__status--autosave'
          : 'lv-save-slot__status--occupied'
        : 'lv-save-slot__status--empty'

    const statusBadgeLabel = isIncompatibleOccupied
      ? 'Incompatible'
      : isReadableOccupied
        ? isAutosave
          ? 'Autosave'
          : 'Occupied'
        : 'Empty'

    return (
      <div
        key={slotId}
        className={[
          'lv-save-slot',
          isAutosave ? 'lv-save-slot--autosave' : '',
          isOccupied ? 'lv-save-slot--occupied' : 'lv-save-slot--empty',
          isIncompatibleOccupied ? 'lv-save-slot--incompatible' : '',
          isSelected ? 'lv-save-slot--selected' : '',
          !isCardDisabled
            ? 'lv-save-slot--selectable'
            : isCardVisuallyDisabled
              ? 'lv-save-slot--disabled'
              : '',
        ]
          .filter(Boolean)
          .join(' ')}
        onClick={() => {
          if (!isCardDisabled) {
            handleSelectSlot(slotId)
          }
        }}
        role="group"
        aria-label={`${slotTypeLabel}: ${displayName}`}
        data-testid={`save-slot-${slotId}`}
        data-slot-occupied={isOccupied ? 'true' : 'false'}
        data-slot-incompatible={isIncompatibleOccupied ? 'true' : 'false'}
      >
        <div className="lv-save-slot__head">
          <div className="lv-save-slot__identity">
            <span className="lv-save-slot__type">{slotTypeLabel}</span>
            <span className="lv-save-slot__name">{displayName}</span>
          </div>
          <span className={['lv-save-slot__status', statusBadgeClass].join(' ')}>
            {statusBadgeLabel}
          </span>
        </div>

        {isReadableOccupied ? (
          <div className="lv-save-slot__metrics">
            <div className="lv-save-slot__metric">
              <span className="lv-save-slot__metric-label">Level</span>
              <span className="lv-save-slot__metric-value">
                Level {record.metadata?.level ?? record.gameState?.currentLevel ?? 1}
              </span>
            </div>
            <div className="lv-save-slot__metric">
              <span className="lv-save-slot__metric-label">Playtime</span>
              <span className="lv-save-slot__metric-value">
                {formatElapsedTime(record.metadata?.playtimeMs ?? 0)}
              </span>
            </div>
            <div className="lv-save-slot__metric">
              <span className="lv-save-slot__metric-label">Score</span>
              <span className="lv-save-slot__metric-value">
                {formatScore(record.metadata?.score ?? 0)}
              </span>
            </div>
            <div className="lv-save-slot__metric">
              <span className="lv-save-slot__metric-label">Health</span>
              <span className="lv-save-slot__metric-value">{healthPct}%</span>
            </div>
            {batteryPct !== null ? (
              <div className="lv-save-slot__metric">
                <span className="lv-save-slot__metric-label">Battery</span>
                <span className="lv-save-slot__metric-value">{batteryPct}%</span>
              </div>
            ) : null}
            {keycardsText !== null ? (
              <div className="lv-save-slot__metric">
                <span className="lv-save-slot__metric-label">Keycards</span>
                <span className="lv-save-slot__metric-value">{keycardsText}</span>
              </div>
            ) : shardsText !== null ? (
              <div className="lv-save-slot__metric">
                <span className="lv-save-slot__metric-label">Shards</span>
                <span className="lv-save-slot__metric-value">{shardsText}</span>
              </div>
            ) : null}
          </div>
        ) : isIncompatibleOccupied ? (
          <div className="lv-save-slot__incompatible-box">
            <p className="lv-save-slot__incompatible-copy">
              {incompatibleRecord.reason}
            </p>
            <span className="lv-save-slot__incompatible-hint">
              {isAutosave
                ? 'Occupied autosave cannot be loaded directly. It will be repaired automatically on your next gameplay autosave checkpoint.'
                : isSaveMode
                  ? 'Existing slot data is preserved until you explicitly confirm an overwrite.'
                  : 'Occupied slot cannot be loaded directly. You can replace it in Save Game.'}
            </span>
          </div>
        ) : (
          <p className="lv-save-slot__empty-copy">
            {isAutosave
              ? 'No autosave data stored for this account.'
              : isSaveMode
                ? 'Empty manual slot — ready to store your current run.'
                : 'Empty manual slot — cannot be loaded.'}
          </p>
        )}

        <div className="lv-save-slot__footer">
          <span className="lv-save-slot__timestamp">
            {isReadableOccupied
              ? `Saved ${formatSavedTimestamp(record.updatedAt)}`
              : isIncompatibleOccupied
                ? incompatibleRecord.updatedAt
                  ? `Stored ${formatSavedTimestamp(incompatibleRecord.updatedAt)}`
                  : 'Occupied (legacy / incompatible data)'
                : 'No save recorded'}
          </span>

          <div className="lv-save-slot__actions">
            {isSaveMode && !isAutosave ? (
              <Button
                variant={isOccupied ? 'secondary' : 'primary'}
                size="sm"
                disabled={isCardDisabled}
                onClick={(e) => {
                  e.stopPropagation()
                  handleRequestManualSave(slotId)
                }}
                data-testid={`save-slot-action-${slotId}`}
              >
                {isIncompatibleOccupied
                  ? 'Replace Slot'
                  : isReadableOccupied
                    ? 'Overwrite'
                    : 'Save Here'}
              </Button>
            ) : !isSaveMode ? (
              <Button
                variant="primary"
                size="sm"
                disabled={isCardDisabled}
                onClick={(e) => {
                  e.stopPropagation()
                  handleRequestLoadSlot(slotId)
                }}
                data-testid={`load-slot-action-${slotId}`}
              >
                {isIncompatibleOccupied
                  ? 'Incompatible'
                  : isReadableOccupied
                    ? 'Load Save'
                    : 'Empty'}
              </Button>
            ) : null}

            {canDeleteSlot ? (
              <Button
                variant="danger"
                size="sm"
                disabled={isBusy}
                onClick={(e) => {
                  e.stopPropagation()
                  handleRequestDeleteSlot(slotId)
                }}
                aria-label={`Delete ${slotTypeLabel}: ${displayName}`}
                data-testid={`delete-slot-action-${slotId}`}
              >
                Delete
              </Button>
            ) : null}
          </div>
        </div>
      </div>
    )
  }

  return (
    <div
      className="lv-saveload"
      data-testid={isSaveMode ? 'cloud-save-view' : 'cloud-load-view'}
    >
      {/* Account Status & Manual Refresh Toolbar */}
      <div className="lv-saveload__toolbar">
        <div className="lv-saveload__account-meta">
          <span className="lv-saveload__account-label">Cloud Account</span>
          {!isConfigured ? (
            <span className="lv-auth-badge lv-auth-badge--guest">Offline Mode</span>
          ) : authLoading ? (
            <span className="lv-saveload__account-value">Checking session...</span>
          ) : isAuthenticated ? (
            <>
              <span
                className={`lv-auth-badge ${
                  isGuest ? 'lv-auth-badge--guest' : 'lv-auth-badge--email'
                }`}
              >
                {isGuest ? 'Guest Mode' : 'Survivor Account'}
              </span>
              <span
                className="lv-saveload__account-value"
                title={email || userId || ''}
              >
                {isGuest ? `Guest (${userId?.slice(0, 8)}...)` : email}
              </span>
            </>
          ) : (
            <span className="lv-saveload__account-value">Not Signed In</span>
          )}
        </div>

        <div className="lv-saveload__toolbar-actions">
          {isConfigured && isAuthenticated ? (
            <Button
              variant="secondary"
              size="sm"
              disabled={isBusy}
              onClick={() => {
                setDeleteTarget(null)
                setFeedback(null)
                void refreshSlotsFromCloud()
              }}
              data-testid="saveload-refresh-btn"
            >
              {isLoadingSlots ? 'Refreshing...' : 'Refresh Slots'}
            </Button>
          ) : null}
          {isConfigured &&
          isAuthenticated &&
          isGuest &&
          typeof onOpenAuthModal === 'function' ? (
            <Button
              variant="secondary"
              size="sm"
              disabled={isBusy}
              onClick={() => onOpenAuthModal('convert_guest')}
              data-testid="saveload-upgrade-guest-btn"
            >
              Upgrade Guest Account
            </Button>
          ) : null}
          {isConfigured &&
          isAuthenticated &&
          typeof onOpenAuthModal === 'function' ? (
            <Button
              variant="ghost"
              size="sm"
              disabled={isBusy}
              onClick={() => onOpenAuthModal('account')}
              data-testid="saveload-account-btn"
            >
              Account
            </Button>
          ) : null}
        </div>
      </div>

      {/* Pending Load After Save Reminder Banner */}
      {isSaveMode && pendingLoadAfterSave ? (
        <div className="lv-saveload__banner lv-saveload__banner--info" role="status">
          <div className="lv-saveload__banner-body">
            <span className="lv-saveload__banner-title">
              Pending Load: {pendingLoadAfterSave.slotName}
            </span>
            <span>
              Save your current session to a manual slot below, then continue loading{' '}
              <strong>{pendingLoadAfterSave.slotName}</strong>.
            </span>
          </div>
          <div className="lv-saveload__banner-actions">
            <Button
              variant="secondary"
              size="sm"
              disabled={isBusy}
              onClick={() => {
                setPendingLoadAfterSave(null)
                setOverwriteTarget(null)
                setDeleteTarget(null)
                setSelectedSlotId(null)
                onModeChange?.('load')
              }}
            >
              Return to Load Game
            </Button>
          </div>
        </div>
      ) : null}

      {/* Active Session Preview Strip (Save Mode) */}
      {isSaveMode && canSaveCurrentSession && currentSnapshot ? (
        <div
          className="lv-saveload__session-strip"
          data-testid="saveload-current-session"
        >
          <span className="lv-saveload__session-title">
            Current Session Snapshot
          </span>
          <div className="lv-saveload__session-stats">
            <span className="lv-saveload__session-stat">
              <span className="lv-saveload__session-stat-label">Level</span>
              <strong>{currentSnapshot.gameState.currentLevel}</strong>
            </span>
            <span className="lv-saveload__session-stat">
              <span className="lv-saveload__session-stat-label">Time</span>
              <strong>{formatElapsedTime(currentSnapshot.playtimeMs)}</strong>
            </span>
            <span className="lv-saveload__session-stat">
              <span className="lv-saveload__session-stat-label">Score</span>
              <strong>{formatScore(currentSnapshot.score)}</strong>
            </span>
            <span className="lv-saveload__session-stat">
              <span className="lv-saveload__session-stat-label">Health</span>
              <strong>
                {Math.round(
                  (currentSnapshot.gameState.health /
                    Math.max(1, currentSnapshot.gameState.maxHealth)) *
                    100
                )}
                %
              </strong>
            </span>
            <span className="lv-saveload__session-stat">
              <span className="lv-saveload__session-stat-label">Battery</span>
              <strong>
                {Math.round(
                  (currentSnapshot.gameState.battery /
                    Math.max(1, currentSnapshot.gameState.maxBattery)) *
                    100
                )}
                %
              </strong>
            </span>
          </div>
        </div>
      ) : null}

      {/* Sandbox Mode Save Restriction Notice */}
      {isSaveMode && isSandbox ? (
        <div
          className="lv-saveload__banner lv-saveload__banner--warning"
          role="status"
          data-testid="saveload-sandbox-notice"
        >
          <div className="lv-saveload__banner-body">
            <span className="lv-saveload__banner-title">
              Developer Sandbox Active
            </span>
            <span>
              Sandbox test sessions cannot be saved to standard campaign cloud save
              slots. Start a standard game to save progress, or switch to Load Game to
              load a saved campaign run.
            </span>
          </div>
        </div>
      ) : null}

      {/* Operation In-Progress Indicator */}
      {isSubmittingSlotAction && activeOperationLabel ? (
        <div
          className="lv-saveload__banner lv-saveload__banner--info"
          role="status"
          aria-live="polite"
          data-testid="saveload-in-progress"
        >
          <div className="lv-saveload__banner-body">
            <span className="lv-saveload__banner-title">
              Cloud Operation In Progress
            </span>
            <span>{activeOperationLabel}</span>
          </div>
        </div>
      ) : null}

      {/* Action Feedback Banner (Success / Error) */}
      {feedback ? (
        <div
          className={`lv-saveload__banner lv-saveload__banner--${feedback.type}`}
          role={feedback.type === 'error' ? 'alert' : 'status'}
          data-testid={`saveload-feedback-${feedback.type}`}
        >
          <div className="lv-saveload__banner-body">
            <span className="lv-saveload__banner-title">{feedback.title}</span>
            <span>{feedback.message}</span>
          </div>
          <div className="lv-saveload__banner-actions">
            {feedback.canContinuePendingLoad && pendingLoadAfterSave ? (
              <Button
                variant="primary"
                size="sm"
                disabled={isBusy}
                onClick={handleContinuePendingLoad}
                data-testid="saveload-continue-pending-load-btn"
              >
                Continue Loading {pendingLoadAfterSave.slotName}
              </Button>
            ) : null}
            {feedback.retryable && typeof feedback.retryAction === 'function' ? (
              <Button
                variant="secondary"
                size="sm"
                disabled={isBusy}
                onClick={feedback.retryAction}
                data-testid="saveload-retry-action-btn"
              >
                Retry
              </Button>
            ) : null}
          </div>
        </div>
      ) : null}

      {/* Slot List Fetch Error Banner */}
      {loadError ? (
        <div
          className="lv-saveload__banner lv-saveload__banner--error"
          role="alert"
          data-testid="saveload-fetch-error"
        >
          <div className="lv-saveload__banner-body">
            <span className="lv-saveload__banner-title">
              Unable to Load Cloud Slots
            </span>
            <span>{loadError.message}</span>
          </div>
          <div className="lv-saveload__banner-actions">
            <Button
              variant="secondary"
              size="sm"
              disabled={isBusy}
              onClick={() => void refreshSlotsFromCloud()}
              data-testid="saveload-retry-fetch-btn"
            >
              Retry
            </Button>
          </div>
        </div>
      ) : null}

      {/* Occupied-but-Incompatible Slot Notice */}
      {isConfigured &&
      isAuthenticated &&
      !isLoadingSlots &&
      (slotsState.incompatibleSaves?.length > 0 ||
        slotsState.skippedInvalidCount > 0) ? (
        <div
          className="lv-saveload__banner lv-saveload__banner--warning"
          role="status"
          data-testid="saveload-incompatible-notice"
        >
          <div className="lv-saveload__banner-body">
            <span className="lv-saveload__banner-title">
              Incompatible Cloud Save Data Detected (
              {slotsState.incompatibleSaves?.length ||
                slotsState.skippedInvalidCount}{' '}
              {(slotsState.incompatibleSaves?.length ||
                slotsState.skippedInvalidCount) === 1
                ? 'slot'
                : 'slots'}
              )
            </span>
            <span>
              One or more occupied cloud slots contain legacy or malformed data
              that could not be normalized for loading. Existing data has not been
              modified—you can replace an incompatible manual slot by confirming
              an overwrite in Save Game.
            </span>
          </div>
        </div>
      ) : null}

      {/* Gate 1: Firebase Not Configured / Offline Mode */}
      {!isConfigured ? (
        <div className="lv-saveload__gate" data-testid="saveload-offline-gate">
          <h2 className="lv-saveload__gate-title">
            Cloud Saves Unavailable (Offline Mode)
          </h2>
          <p className="lv-saveload__gate-copy">
            Firebase Authentication and Cloud Firestore are not configured in this
            environment, so cloud save slots cannot be accessed right now. Your active
            local gameplay session and settings remain completely intact.
          </p>
        </div>
      ) : authLoading ? (
        <div className="lv-saveload__loading-panel" role="status">
          Restoring survivor authentication session...
        </div>
      ) : !isAuthenticated ? (
        /* Gate 2: Not Authenticated */
        <div className="lv-saveload__gate" data-testid="saveload-auth-gate">
          <h2 className="lv-saveload__gate-title">
            Sign In Required for Cloud Saves
          </h2>
          <p className="lv-saveload__gate-copy">
            Cloud saves are securely isolated to your authenticated Firebase account.
            Sign in, create an account, or use Guest Mode to{' '}
            {isSaveMode ? 'save' : 'load'} your progress across sessions — no email
            address is required for Guest Mode.
          </p>
          <div className="lv-saveload__gate-actions">
            {typeof onOpenAuthModal === 'function' ? (
              <>
                <Button
                  variant="primary"
                  size="md"
                  disabled={isBusy}
                  onClick={() => onOpenAuthModal('sign_in')}
                  data-testid="saveload-signin-btn"
                >
                  Sign In
                </Button>
                <Button
                  variant="secondary"
                  size="md"
                  disabled={isBusy}
                  onClick={() => onOpenAuthModal('create_account')}
                  data-testid="saveload-create-account-btn"
                >
                  Create Account
                </Button>
              </>
            ) : null}
            <Button
              variant="secondary"
              size="md"
              disabled={isBusy}
              onClick={handleGuestSignIn}
              data-testid="saveload-guest-btn"
            >
              {authSubmitting ? 'Starting Guest Session...' : 'Play as Guest'}
            </Button>
          </div>
        </div>
      ) : (
        <>
          {/* Inline Confirmation: Overwrite Occupied Manual Slot */}
          {isSaveMode && overwriteTarget ? (
            <div
              className="lv-saveload__confirm"
              role="alertdialog"
              aria-labelledby="overwrite-confirm-title"
              data-save-load-overlay="true"
              data-testid="saveload-overwrite-confirm"
            >
              <div className="lv-saveload__confirm-header">
                <h2
                  id="overwrite-confirm-title"
                  className="lv-saveload__confirm-title"
                >
                  Overwrite {getDefaultSlotName(overwriteTarget.slotId)}?
                </h2>
                <p className="lv-saveload__confirm-copy">
                  {overwriteTarget.existingSave.isIncompatible
                    ? 'This manual slot contains existing incompatible save data. Confirming will permanently replace that stored document with your current session.'
                    : 'This manual slot already contains a saved run. Overwriting it will permanently replace the existing cloud save below.'}
                </p>
              </div>
              <div className="lv-saveload__confirm-summary">
                <div className="lv-saveload__confirm-field">
                  <span className="lv-saveload__confirm-field-label">
                    Existing Name
                  </span>
                  <span className="lv-saveload__confirm-field-value">
                    {overwriteTarget.existingSave.slotName}
                  </span>
                </div>
                <div className="lv-saveload__confirm-field">
                  <span className="lv-saveload__confirm-field-label">
                    Saved Level
                  </span>
                  <span className="lv-saveload__confirm-field-value">
                    {overwriteTarget.existingSave.isIncompatible &&
                    !Number.isInteger(overwriteTarget.existingSave.metadata?.level)
                      ? 'Incompatible'
                      : `Level ${overwriteTarget.existingSave.metadata?.level ?? 1}`}
                  </span>
                </div>
                <div className="lv-saveload__confirm-field">
                  <span className="lv-saveload__confirm-field-label">
                    Playtime
                  </span>
                  <span className="lv-saveload__confirm-field-value">
                    {overwriteTarget.existingSave.isIncompatible
                      ? 'Unavailable'
                      : formatElapsedTime(
                          overwriteTarget.existingSave.metadata?.playtimeMs ?? 0
                        )}
                  </span>
                </div>
                <div className="lv-saveload__confirm-field">
                  <span className="lv-saveload__confirm-field-label">Score</span>
                  <span className="lv-saveload__confirm-field-value">
                    {overwriteTarget.existingSave.isIncompatible
                      ? 'Unavailable'
                      : formatScore(overwriteTarget.existingSave.metadata?.score ?? 0)}
                  </span>
                </div>
                <div className="lv-saveload__confirm-field">
                  <span className="lv-saveload__confirm-field-label">
                    Saved On
                  </span>
                  <span className="lv-saveload__confirm-field-value">
                    {formatSavedTimestamp(overwriteTarget.existingSave.updatedAt)}
                  </span>
                </div>
              </div>
              <div className="lv-saveload__confirm-actions">
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={isSubmittingSlotAction}
                  onClick={() => setOverwriteTarget(null)}
                  data-testid="saveload-overwrite-cancel-btn"
                >
                  Cancel
                </Button>
                <Button
                  variant="primary"
                  size="sm"
                  disabled={isSubmittingSlotAction}
                  onClick={() => {
                    void executeManualSave(
                      overwriteTarget.slotId,
                      overwriteTarget.nextSlotName
                    )
                  }}
                  data-testid="saveload-overwrite-confirm-btn"
                >
                  Confirm Overwrite
                </Button>
              </div>
            </div>
          ) : null}

          {/* Inline Confirmation: Unsaved Progress Protection (Exact 3 Actions) */}
          {!isSaveMode && unsavedConfirmTarget ? (
            <div
              className="lv-saveload__confirm lv-saveload__confirm--danger"
              role="alertdialog"
              aria-labelledby="unsaved-confirm-title"
              data-save-load-overlay="true"
              data-testid="saveload-unsaved-confirm"
            >
              <div className="lv-saveload__confirm-header">
                <h2
                  id="unsaved-confirm-title"
                  className="lv-saveload__confirm-title"
                >
                  Unsaved Progress Will Be Lost
                </h2>
                <p className="lv-saveload__confirm-copy">
                  Your active gameplay session has unsaved progress. Loading{' '}
                  <strong>
                    {unsavedConfirmTarget.saveRecord?.slotName ||
                      getDefaultSlotName(unsavedConfirmTarget.slotId)}
                  </strong>{' '}
                  (Level {unsavedConfirmTarget.saveRecord?.metadata?.level ?? 1}) will
                  replace your current run. Choose how you want to proceed:
                </p>
              </div>
              <div className="lv-saveload__confirm-actions">
                <Button
                  variant="primary"
                  size="sm"
                  disabled={isSubmittingSlotAction}
                  onClick={handleUnsavedSaveFirst}
                  data-testid="unsaved-confirm-save-btn"
                >
                  Save Game
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={isSubmittingSlotAction}
                  onClick={handleUnsavedLoadWithoutSaving}
                  data-testid="unsaved-confirm-load-without-saving-btn"
                >
                  Load Without Saving
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={isSubmittingSlotAction}
                  onClick={() => setUnsavedConfirmTarget(null)}
                  data-testid="unsaved-confirm-cancel-btn"
                >
                  Cancel
                </Button>
              </div>
            </div>
          ) : null}

          {/* Inline Confirmation: Permanent Manual Save Slot Deletion */}
          {deleteTarget ? (
            <div
              ref={deleteConfirmRef}
              className="lv-saveload__confirm lv-saveload__confirm--danger"
              role="alertdialog"
              aria-labelledby="delete-confirm-title"
              data-save-load-overlay="true"
              data-testid="saveload-delete-confirm"
            >
              <div className="lv-saveload__confirm-header">
                <h2
                  id="delete-confirm-title"
                  className="lv-saveload__confirm-title"
                >
                  Delete {getDefaultSlotName(deleteTarget.slotId)}?
                </h2>
                <p className="lv-saveload__confirm-copy">
                  {deleteTarget.existingSave.isIncompatible
                    ? 'This manual slot contains incompatible save data. Deleting it will permanently remove the stored cloud document and free the slot. This action cannot be undone.'
                    : 'This action is permanent and cannot be undone. Deleting this manual save will permanently remove the cloud save below without affecting your active session or Autosave.'}
                </p>
              </div>
              <div className="lv-saveload__confirm-summary">
                <div className="lv-saveload__confirm-field">
                  <span className="lv-saveload__confirm-field-label">Slot</span>
                  <span className="lv-saveload__confirm-field-value">
                    Manual Slot {deleteTarget.slotNumber}
                  </span>
                </div>
                <div className="lv-saveload__confirm-field">
                  <span className="lv-saveload__confirm-field-label">
                    Save Name
                  </span>
                  <span className="lv-saveload__confirm-field-value">
                    {deleteTarget.existingSave.slotName}
                  </span>
                </div>
                <div className="lv-saveload__confirm-field">
                  <span className="lv-saveload__confirm-field-label">
                    Saved Level
                  </span>
                  <span className="lv-saveload__confirm-field-value">
                    {deleteTarget.existingSave.isIncompatible &&
                    !Number.isInteger(deleteTarget.existingSave.metadata?.level)
                      ? 'Incompatible'
                      : `Level ${deleteTarget.existingSave.metadata?.level ?? 1}`}
                  </span>
                </div>
                <div className="lv-saveload__confirm-field">
                  <span className="lv-saveload__confirm-field-label">
                    Playtime
                  </span>
                  <span className="lv-saveload__confirm-field-value">
                    {deleteTarget.existingSave.isIncompatible
                      ? 'Unavailable'
                      : formatElapsedTime(
                          deleteTarget.existingSave.metadata?.playtimeMs ?? 0
                        )}
                  </span>
                </div>
                <div className="lv-saveload__confirm-field">
                  <span className="lv-saveload__confirm-field-label">Score</span>
                  <span className="lv-saveload__confirm-field-value">
                    {deleteTarget.existingSave.isIncompatible
                      ? 'Unavailable'
                      : formatScore(deleteTarget.existingSave.metadata?.score ?? 0)}
                  </span>
                </div>
                <div className="lv-saveload__confirm-field">
                  <span className="lv-saveload__confirm-field-label">
                    Saved On
                  </span>
                  <span className="lv-saveload__confirm-field-value">
                    {deleteTarget.existingSave.updatedAt
                      ? formatSavedTimestamp(deleteTarget.existingSave.updatedAt)
                      : deleteTarget.existingSave.isIncompatible
                        ? 'Unavailable'
                        : 'Unknown timestamp'}
                  </span>
                </div>
              </div>
              <div className="lv-saveload__confirm-actions">
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={isSubmittingSlotAction}
                  onClick={() => setDeleteTarget(null)}
                  data-testid="saveload-delete-cancel-btn"
                >
                  Cancel
                </Button>
                <Button
                  variant="danger"
                  size="sm"
                  disabled={isSubmittingSlotAction}
                  onClick={() => {
                    void executeDeleteManualSave(
                      deleteTarget.slotId,
                      deleteTarget.existingSave.slotName
                    )
                  }}
                  data-testid="saveload-delete-confirm-btn"
                >
                  {isSubmittingSlotAction ? 'Deleting...' : 'Confirm Delete'}
                </Button>
              </div>
            </div>
          ) : null}

          {/* Loading State */}
          {isLoadingSlots && slotsState.loadedForUid !== userId ? (
            <div
              className="lv-saveload__loading-panel"
              role="status"
              data-testid="saveload-loading-slots"
            >
              Fetching cloud save slots from vault storage...
            </div>
          ) : (
            <>
              {/* Save Mode: Optional Slot Name Input when a manual slot is selected */}
              {isSaveMode && canSaveCurrentSession && selectedSlotId ? (
                <div className="lv-saveload__label-bar">
                  <div className="lv-saveload__label-field">
                    <label
                      htmlFor="cloud-save-slot-name"
                      className="lv-auth-label"
                    >
                      Slot Label for {getDefaultSlotName(selectedSlotId)} (Optional,
                      max {MAX_SLOT_NAME_LENGTH} chars)
                    </label>
                    <input
                      id="cloud-save-slot-name"
                      type="text"
                      className="lv-auth-input"
                      maxLength={MAX_SLOT_NAME_LENGTH}
                      value={customSlotName}
                      onChange={(e) => setCustomSlotName(e.target.value)}
                      placeholder={getDefaultSlotName(selectedSlotId)}
                      disabled={isBusy}
                      data-testid="saveload-slot-name-input"
                    />
                  </div>
                  <div className="lv-saveload__label-actions">
                    <Button
                      variant="primary"
                      size="md"
                      disabled={isBusy}
                      onClick={() => handleRequestManualSave(selectedSlotId)}
                      data-testid="saveload-confirm-selected-btn"
                    >
                      {slotsState.bySlotId[selectedSlotId] ||
                      slotsState.incompatibleBySlotId?.[selectedSlotId]
                        ? `Overwrite ${getDefaultSlotName(selectedSlotId)}`
                        : `Save to ${getDefaultSlotName(selectedSlotId)}`}
                    </Button>
                  </div>
                </div>
              ) : null}

              {/* Load Mode: Dedicated Autosave Section (Strictly Separate from Manual Slots) */}
              {!isSaveMode ? (
                <section
                  className="lv-saveload__section"
                  aria-label="Autosave slot"
                  data-testid="saveload-autosave-section"
                >
                  <div className="lv-saveload__section-header">
                    <h2 className="lv-saveload__section-title">Autosave Slot</h2>
                    <span className="lv-saveload__section-note">
                      Managed separately from manual slots
                    </span>
                  </div>
                  <div className="lv-saveload__slot-grid lv-saveload__slot-grid--single">
                    {renderSlotCard(AUTOSAVE_SLOT_ID, { isAutosave: true })}
                  </div>
                </section>
              ) : (
                <div className="lv-saveload__banner lv-saveload__banner--info">
                  <div className="lv-saveload__banner-body">
                    <span className="lv-saveload__banner-title">
                      Manual Slots Only (Slots 1 – 5)
                    </span>
                    <span>
                      The dedicated Autosave slot is isolated and cannot be
                      overwritten through manual saving.
                    </span>
                  </div>
                </div>
              )}

              {/* Manual Slots 1–5 */}
              <section
                className="lv-saveload__section"
                aria-label="Manual save slots"
                data-testid="saveload-manual-section"
              >
                <div className="lv-saveload__section-header">
                  <h2 className="lv-saveload__section-title">
                    Manual Save Slots (1 – 5)
                  </h2>
                  <span className="lv-saveload__section-note">
                    {isSaveMode
                      ? 'Select an empty slot to save, or an occupied slot to overwrite'
                      : 'Select an occupied slot to restore your saved run'}
                  </span>
                </div>
                <div className="lv-saveload__slot-grid">
                  {MANUAL_SLOT_IDS.map((slotId) =>
                    renderSlotCard(slotId, { isAutosave: false })
                  )}
                </div>
              </section>
            </>
          )}
        </>
      )}
    </div>
  )
}
