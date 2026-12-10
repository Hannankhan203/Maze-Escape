import { Suspense, lazy, useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react'
import Button from './components/common/Button.jsx'
import LazyChunkBoundary from './components/common/LazyChunkBoundary.jsx'
import Modal from './components/common/Modal.jsx'
import RootErrorBoundary from './components/common/RootErrorBoundary.jsx'
import ElevatorTransitionOverlay from './components/game/ElevatorTransitionOverlay.jsx'
import StartScreen from './components/game/StartScreen.jsx'
import StartTransitionOverlay from './components/game/StartTransitionOverlay.jsx'
import VictoryModal from './components/game/VictoryModal.jsx'

const MazeViewport3D = lazy(() => import('./components/game/MazeViewport3D.jsx'))
const PauseScreen = lazy(() => import('./components/game/PauseScreen.jsx'))
import { resolveVictoryModalViewModel } from './components/game/victoryModalState.js'
import GameShell from './components/layout/GameShell.jsx'
import TouchUnsupportedScreen from './components/gate/TouchUnsupportedScreen.jsx'
import AutosaveStatusIndicator from './components/save/AutosaveStatusIndicator.jsx'
import { AuthProvider } from './context/AuthContext.jsx'
import { useAuth } from './context/useAuth.js'
import {
  ELEVATOR_TRANSITION_PHASES,
  advanceElevatorTransitionToOpening,
  advanceElevatorTransitionToTraveling,
  beginElevatorTransitionState,
  cancelElevatorTransitionState,
  createIdleElevatorTransitionState,
  easeElevatorDoorProgress,
  finishElevatorTransitionState,
  markElevatorTransitionMazeCommitted,
  markElevatorTransitionSceneReady,
  resolveElevatorTransitionTimings,
  updateElevatorDoorProgress,
  updateElevatorTravelProgress,
} from './game/engine/elevatorLevelTransition.js'
import {
  ARRIVAL_ENTRY_PATHS,
  ARRIVAL_SEQUENCE_PHASES,
  beginArrivalSequenceState,
  cancelArrivalSequenceState,
  createIdleArrivalState,
  finishArrivalSequenceState,
  resolveArrivalConfig,
  resolveInterLevelArrivalPhase,
  resolveSpawnSequenceArrivalPhase,
  updateArrivalPhaseState,
} from './game/engine/levelArrivalSequence.js'
import {
  createAdvanceLevelAction,
  createInitialGameState,
  createNewGameAction,
  createReplayLevelAction,
  createRestoreCloudSaveAction,
  createStartSandboxAction,
  gameReducer,
  generateFreshBaseSeed,
} from './game/engine/gameReducer.js'
import {
  FLARE_FEEDBACK_TYPES,
  STARTING_FLARE_AMMO,
  normalizeFlareChamberLoaded,
} from './game/mechanics/flareGunConfig.js'
import { reconstructGameStateFromCloudSave } from './game/engine/cloudSaveRestoration.js'
import {
  AUTOSAVE_STATUS,
  AUTOSAVE_TRIGGERS,
  buildLevelTransitionCheckpointKey,
  createAutosaveController,
  isGameplayStateEligibleForAutosave,
} from './game/engine/autosaveController.js'
import {
  createGameplayProgressFingerprint,
  hasUnsavedSessionProgress,
} from './game/engine/unsavedProgress.js'
import {
  isDeveloperAccessEnabled,
  isProductionEnvironment,
  isSandboxViewRequested,
  syncSandboxUrlParam,
} from './game/sandbox/sandboxAccess.js'
import {
  buildGameOverSummary,
  calculateRunScore,
  resolveAuthoritativeHudScore,
  resolveVictorySummary,
} from './game/mechanics/scoring.js'
import {
  CAMERA_MODES,
  normalizeKeyBindings,
  resolveInputKeyToken,
} from './game/three/threeConfig.js'
import {
  DEFAULT_FADE_IN_SEC,
  DEFAULT_FADE_OUT_SEC,
  REDUCED_MOTION_FADE_OUT_SEC,
  StartScreenAmbienceController,
} from './game/three/StartScreenAmbienceController.js'
import { PauseMenuAmbienceController } from './game/three/PauseMenuAmbienceController.js'
import {
  getOrCreateSharedAudioContext,
  resumeSharedAudioContext,
  suspendSharedAudioContext,
  unlockSharedAudioContextSync,
} from './game/three/sharedAudioContext.js'
import { COLLECTIBLE_TYPES } from './game/mechanics/collectiblesConfig.js'
import { useRunTimer } from './hooks/useRunTimer.js'
import { useCloudSettingsSync } from './hooks/useCloudSettingsSync.js'
import { triggerHapticForGameEvent } from './utils/haptics.js'
import {
  loadAllSettings,
  resetAllSettings,
  sanitizeAllSettings,
  saveAllSettings,
} from './utils/persistence.js'
import {
  isTouchCapableDevice,
  monitorTouchHardware,
} from './utils/deviceSupport.js'

const ABILITY_TICK_INTERVAL_MS = 200
const MAX_ABILITY_TICK_DELTA_MS = 250

function clampAbilityTickDeltaMs(rawDeltaMs, maxDeltaMs = MAX_ABILITY_TICK_DELTA_MS) {
  const safeRaw = Number.isFinite(rawDeltaMs) && rawDeltaMs > 0 ? rawDeltaMs : 0
  const safeMax = Number.isFinite(maxDeltaMs) && maxDeltaMs > 0 ? maxDeltaMs : MAX_ABILITY_TICK_DELTA_MS
  return Math.min(safeMax, safeRaw)
}

function resolveEffectiveReducedMotion(settingReducedMotion) {
  if (settingReducedMotion) return true
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    try {
      return Boolean(window.matchMedia('(prefers-reduced-motion: reduce)').matches)
    } catch {
      return false
    }
  }
  return false
}

const BASE_MOUSE_SENSITIVITY = 0.0022

export default function App(props) {
  const [isTouchBlocked, setIsTouchBlocked] = useState(() =>
    isTouchCapableDevice()
  )
  const [recoverySessionKey, setRecoverySessionKey] = useState(0)
  const [forceEntryScreen, setForceEntryScreen] = useState(false)

  useEffect(() => {
    if (isTouchBlocked) {
      return undefined
    }
    return monitorTouchHardware(() => {
      setIsTouchBlocked(true)
    })
  }, [isTouchBlocked])

  const handleReturnToEntryFromError = useCallback(() => {
    void suspendSharedAudioContext()
    setForceEntryScreen(true)
    setRecoverySessionKey((prev) => prev + 1)
  }, [])

  const handleRetryFromError = useCallback(() => {
    setForceEntryScreen(false)
  }, [])

  if (isTouchBlocked) {
    return <TouchUnsupportedScreen />
  }

  const effectiveProps = forceEntryScreen
    ? { ...props, initialPlaying: false }
    : props

  return (
    <RootErrorBoundary
      onRetry={handleRetryFromError}
      onReturnToEntry={handleReturnToEntryFromError}
    >
      <AuthProvider>
        <DesktopMazeApp key={recoverySessionKey} {...effectiveProps} />
      </AuthProvider>
    </RootErrorBoundary>
  )
}

function DesktopMazeApp({
  viewportEngineConfig = null,
  onViewportReady = null,
  onGameEvent = null,
  initialPlaying = false,
  initialGameState = null,
  levelTransitionConfig = null,
  onLevelTransitionChange = null,
  arrivalConfig = null,
  onArrivalStateChange = null,
  advanceLevelActionBuilder = createAdvanceLevelAction,
}) {
  const [gameLaunchState, setGameLaunchState] = useState(
    initialPlaying ? 'playing' : 'start'
  )
  const [isMazeReady, setIsMazeReady] = useState(false)
  const isPlaying = gameLaunchState === 'transitioning' || gameLaunchState === 'playing'

  const [state, dispatch] = useReducer(gameReducer, undefined, () =>
    initialGameState || createInitialGameState()
  )
  const auth = useAuth()
  const [settings, setSettings] = useState(() => loadAllSettings())
  const latestSettingsRef = useRef(settings)
  const { recordUserSettingsChange, retryCloudSync } = useCloudSettingsSync({
    settings,
    setSettings,
    auth,
  })
  const autosaveEnabled = settings.gameplay.autosaveEnabled !== false
  const [autosaveStatus, setAutosaveStatus] = useState({
    status: AUTOSAVE_STATUS.IDLE,
    label: '',
    detail: '',
    trigger: null,
    level: null,
    updatedAtMs: 0,
    uid: null,
    lastConfirmedAutosave: null,
  })
  const [developerAccess, setDeveloperAccess] = useState(() => isDeveloperAccessEnabled())
  const [initialStartView, setInitialStartView] = useState(() =>
    isSandboxViewRequested() ? 'dev-sandbox' : 'menu'
  )
  const [sandboxConfig, setSandboxConfig] = useState(null)
  const sandboxConfigModuleRef = useRef(null)
  const loadSandboxConfigModule = useCallback(async () => {
    if (sandboxConfigModuleRef.current) {
      return sandboxConfigModuleRef.current
    }
    const mod = await import('./game/sandbox/sandboxConfig.js')
    sandboxConfigModuleRef.current = mod
    return mod
  }, [])

  useEffect(() => {
    if (!developerAccess) {
      return undefined
    }
    let cancelled = false
    void loadSandboxConfigModule().then((mod) => {
      if (cancelled) return
      setSandboxConfig((prev) => prev || mod.loadSandboxConfig())
    })
    return () => {
      cancelled = true
    }
  }, [developerAccess, loadSandboxConfigModule])
  const [manualEditorRequest, setManualEditorRequest] = useState({
    open: false,
    focusCoord: null,
    seed: null,
  })

  const [isPauseOpen, setIsPauseOpen] = useState(false)
  const [isSettingsOpen, setIsSettingsOpen] = useState(false)
  const [isDiagnosticsOpen, setIsDiagnosticsOpen] = useState(false)
  const [devBrightnessOverride, setDevBrightnessOverride] = useState(false)
  const [viewportError, setViewportError] = useState(null)

  const canUseDevBrightness = Boolean(
    developerAccess && state.isSandbox && !isProductionEnvironment()
  )
  const activeDevBrightness = Boolean(canUseDevBrightness && devBrightnessOverride)
  const handleToggleDevBrightness = useCallback(() => {
    setDevBrightnessOverride((prev) => (canUseDevBrightness ? !prev : false))
  }, [canUseDevBrightness])
  const [victorySummary, setVictorySummary] = useState(null)
  const [pendingVictoryActionRunId, setPendingVictoryActionRunId] = useState(null)
  const [isSpawnIntroActive, setIsSpawnIntroActive] = useState(false)
  const [spawnIntroStage, setSpawnIntroStage] = useState('IDLE')
  const [isExtractionActive, setIsExtractionActive] = useState(false)
  const [levelTransition, setLevelTransition] = useState(createIdleElevatorTransitionState)
  const [arrivalEntryPath, setArrivalEntryPath] = useState(
    initialPlaying ? ARRIVAL_ENTRY_PATHS.FRESH_GAME : null
  )
  const [restoredRunInitialElapsedMs, setRestoredRunInitialElapsedMs] = useState(0)
  const [isRestoredSession, setIsRestoredSession] = useState(false)

  const latestStateRef = useRef(state)
  const latestAudioSettingsRef = useRef(settings.audio)
  const startAmbienceRef = useRef(null)
  const pauseAmbienceRef = useRef(null)
  const savedBaselineRef = useRef(null)
  const prevAuthUserIdRef = useRef(auth.userId || null)
  const gameLaunchStateRef = useRef(gameLaunchState)
  const autosaveControllerRef = useRef(null)
  const autosaveHideTimerRef = useRef(null)
  const prevAutosaveEnabledRef = useRef(autosaveEnabled)
  const pendingLevelAutosaveRef = useRef(null)
  const liveAutosaveGateRef = useRef({
    isPlaying,
    gameLaunchState,
    isArrivalLocked: false,
    isLevelTransitionActive: false,
    isSpawnIntroActive: false,
    isExtractionActive: false,
    viewportError: null,
    isAnyModalOpen: false,
    autosaveEnabled,
  })
  const completedActionRunIdRef = useRef(null)
  const levelTransitionRef = useRef(levelTransition)
  const arrivalStateRef = useRef(createIdleArrivalState())
  const arrivalEntryPathRef = useRef(
    initialPlaying ? ARRIVAL_ENTRY_PATHS.FRESH_GAME : null
  )
  const arrivalSequenceCounterRef = useRef(0)
  const arrivalSafetyTimeoutRef = useRef(null)
  const arrivalLockedRef = useRef(false)
  const viewportEngineRef = useRef(null)
  const transitionSourceStateRef = useRef(null)
  const committedTransitionIdRef = useRef(0)
  const transitionSequenceCounterRef = useRef(0)
  const minTravelElapsedRef = useRef({ transitionId: 0, elapsed: false })
  const transitionHandlesRef = useRef({
    rafId: null,
    timeoutId: null,
    safetyTimeoutId: null,
  })
  const viewportErrorRef = useRef(viewportError)
  const onLevelTransitionChangeRef = useRef(onLevelTransitionChange)
  const onArrivalStateChangeRef = useRef(onArrivalStateChange)
  const advanceLevelActionBuilderRef = useRef(advanceLevelActionBuilder)

  useEffect(() => {
    latestStateRef.current = state
  }, [state])

  useEffect(() => {
    latestSettingsRef.current = settings
  }, [settings])

  useEffect(() => {
    if (isPauseOpen) {
      retryCloudSync()
    }
  }, [isPauseOpen, retryCloudSync])

  useEffect(() => {
    gameLaunchStateRef.current = gameLaunchState
  }, [gameLaunchState])

  useEffect(() => {
    viewportErrorRef.current = viewportError
  }, [viewportError])

  useEffect(() => {
    onLevelTransitionChangeRef.current = onLevelTransitionChange
  }, [onLevelTransitionChange])

  useEffect(() => {
    onArrivalStateChangeRef.current = onArrivalStateChange
  }, [onArrivalStateChange])

  useEffect(() => {
    advanceLevelActionBuilderRef.current =
      typeof advanceLevelActionBuilder === 'function'
        ? advanceLevelActionBuilder
        : createAdvanceLevelAction
  }, [advanceLevelActionBuilder])

  const clearArrivalSafetyTimeout = useCallback(() => {
    if (arrivalSafetyTimeoutRef.current !== null && typeof window !== 'undefined') {
      window.clearTimeout?.(arrivalSafetyTimeoutRef.current)
      arrivalSafetyTimeoutRef.current = null
    }
  }, [])

  const updateArrivalState = useCallback((updater) => {
    const prev = arrivalStateRef.current
    const next = typeof updater === 'function' ? updater(prev) : updater
    if (next === prev) {
      return prev
    }
    arrivalStateRef.current = next
    onArrivalStateChangeRef.current?.(next)
    return next
  }, [])

  const clearTransitionTimers = useCallback(() => {
    const handles = transitionHandlesRef.current
    if (handles.rafId !== null && typeof window !== 'undefined') {
      window.cancelAnimationFrame?.(handles.rafId)
      handles.rafId = null
    }
    if (handles.timeoutId !== null && typeof window !== 'undefined') {
      window.clearTimeout?.(handles.timeoutId)
      handles.timeoutId = null
    }
    if (handles.safetyTimeoutId !== null && typeof window !== 'undefined') {
      window.clearTimeout?.(handles.safetyTimeoutId)
      handles.safetyTimeoutId = null
    }
  }, [])

  const updateLevelTransition = useCallback((updater) => {
    const prev = levelTransitionRef.current
    const next = typeof updater === 'function' ? updater(prev) : updater
    if (next === prev) {
      return prev
    }
    levelTransitionRef.current = next
    setLevelTransition(next)
    onLevelTransitionChangeRef.current?.(next)
    return next
  }, [])

  const cancelActiveLevelTransition = useCallback(
    ({ error = null } = {}) => {
      clearTransitionTimers()
      transitionSourceStateRef.current = null
      minTravelElapsedRef.current = { transitionId: 0, elapsed: false }
      if (levelTransitionRef.current.active || error) {
        updateLevelTransition((prev) => cancelElevatorTransitionState(prev, error))
      }
    },
    [clearTransitionTimers, updateLevelTransition]
  )

  const clearAutosaveHideTimer = useCallback(() => {
    if (autosaveHideTimerRef.current !== null && typeof window !== 'undefined') {
      window.clearTimeout?.(autosaveHideTimerRef.current)
      autosaveHideTimerRef.current = null
    }
  }, [])

  const getAutosaveController = useCallback(() => {
    if (!autosaveControllerRef.current) {
      autosaveControllerRef.current = createAutosaveController({
        onStatusChange: (nextStatus) => {
          setAutosaveStatus(nextStatus)
          clearAutosaveHideTimer()
          if (typeof window === 'undefined') return
          const hideDelayMs =
            nextStatus.status === AUTOSAVE_STATUS.SAVED
              ? 3600
              : nextStatus.status === AUTOSAVE_STATUS.FAILED
                ? 5600
                : nextStatus.status === AUTOSAVE_STATUS.DISABLED
                  ? 3200
                  : 0
          if (hideDelayMs > 0) {
            autosaveHideTimerRef.current = window.setTimeout(() => {
              autosaveHideTimerRef.current = null
              autosaveControllerRef.current?.clearTransientStatus()
            }, hideDelayMs)
          }
        },
        onAutosaveConfirmed: ({ snapshot, fingerprint }) => {
          if (!snapshot?.gameState) return
          savedBaselineRef.current = {
            fingerprint:
              fingerprint || createGameplayProgressFingerprint(snapshot.gameState),
            playtimeMs: snapshot.playtimeMs ?? 0,
          }
        },
      })
    }
    return autosaveControllerRef.current
  }, [clearAutosaveHideTimer])

  useEffect(
    () => () => {
      clearTransitionTimers()
      clearArrivalSafetyTimeout()
      clearAutosaveHideTimer()
    },
    [clearTransitionTimers, clearArrivalSafetyTimeout, clearAutosaveHideTimer]
  )

  const lastNotifiedEventIdRef = useRef(null)
  useEffect(() => {
    const evt = state.lastEvent
    if (!evt || evt.id === lastNotifiedEventIdRef.current) {
      return
    }
    lastNotifiedEventIdRef.current = evt.id
    triggerHapticForGameEvent(evt, {
      enabled: settings.controls.touchHaptics,
    })
    onGameEvent?.(evt)
  }, [state.lastEvent, settings.controls.touchHaptics, onGameEvent])

  const effectiveArrivalConfig = useMemo(
    () =>
      resolveArrivalConfig(
        arrivalConfig,
        Boolean(settings.gameplay.reducedMotion)
      ),
    [arrivalConfig, settings.gameplay.reducedMotion]
  )

  const isLevelTransitionActive = Boolean(isPlaying && levelTransition.active)
  const isArrivalLocked = Boolean(
    isPlaying &&
      (gameLaunchState === 'transitioning' ||
        isSpawnIntroActive ||
        isLevelTransitionActive)
  )
  const resolvedArrivalEntryPath = isLevelTransitionActive
    ? ARRIVAL_ENTRY_PATHS.NEXT_LEVEL
    : arrivalEntryPath || ARRIVAL_ENTRY_PATHS.FRESH_GAME
  const resolvedArrivalPhase = !isArrivalLocked
    ? ARRIVAL_SEQUENCE_PHASES.IDLE
    : gameLaunchState === 'transitioning'
      ? ARRIVAL_SEQUENCE_PHASES.PREPARING
      : isLevelTransitionActive
        ? resolveInterLevelArrivalPhase(levelTransition, effectiveArrivalConfig)
        : resolveSpawnSequenceArrivalPhase(spawnIntroStage)
  const resolvedArrivalDoorProgress = isLevelTransitionActive
    ? levelTransition.doorProgress
    : gameLaunchState === 'transitioning'
      ? 1
      : 0

  useEffect(() => {
    arrivalLockedRef.current = isArrivalLocked
  }, [isArrivalLocked])

  // Synchronize unified arrival state across Fresh Game, Next Level, and Replay
  useEffect(() => {
    if (!isArrivalLocked) {
      if (arrivalStateRef.current.active) {
        updateArrivalState((prev) => finishArrivalSequenceState(prev))
      }
      return
    }

    const entryPath = resolvedArrivalEntryPath
    const targetLevel = isLevelTransitionActive
      ? levelTransition.toLevel
      : state.currentLevel
    const targetRunId = state.runId
    const handoffProgress =
      resolvedArrivalPhase === ARRIVAL_SEQUENCE_PHASES.CAMERA_HANDOFF ? 0.85 : 0

    updateArrivalState((prev) => {
      if (!prev.active) {
        const nextArrivalId = arrivalSequenceCounterRef.current + 1
        arrivalSequenceCounterRef.current = nextArrivalId
        return beginArrivalSequenceState(prev, {
          entryPath,
          phase: resolvedArrivalPhase,
          level: targetLevel,
          runId: targetRunId,
          arrivalId: nextArrivalId,
        })
      }
      return updateArrivalPhaseState(prev, resolvedArrivalPhase, {
        doorProgress:
          resolvedArrivalPhase === ARRIVAL_SEQUENCE_PHASES.PREPARING
            ? 1
            : resolvedArrivalPhase === ARRIVAL_SEQUENCE_PHASES.CAMERA_HANDOFF
              ? 0.25
              : 0.75,
        cameraHandoffProgress: handoffProgress,
      })
    })
  }, [
    isArrivalLocked,
    isLevelTransitionActive,
    levelTransition.toLevel,
    resolvedArrivalEntryPath,
    resolvedArrivalPhase,
    state.currentLevel,
    state.runId,
    updateArrivalState,
  ])

  // Bounded safety watchdog for 3D spawn arrival so a stalled sequence never permanently locks gameplay
  useEffect(() => {
    clearArrivalSafetyTimeout()
    if (
      !isPlaying ||
      gameLaunchState !== 'playing' ||
      !isSpawnIntroActive ||
      isLevelTransitionActive ||
      typeof window === 'undefined'
    ) {
      return undefined
    }

    arrivalSafetyTimeoutRef.current = window.setTimeout(() => {
      arrivalSafetyTimeoutRef.current = null
      viewportEngineRef.current?.cancelSpawnSequence?.({ forceNotify: false })
      setIsSpawnIntroActive(false)
      setSpawnIntroStage('IDLE')
      updateArrivalState((prev) =>
        cancelArrivalSequenceState(prev, { timedOut: true })
      )
    }, effectiveArrivalConfig.maxArrivalTimeoutMs)

    return clearArrivalSafetyTimeout
  }, [
    isPlaying,
    gameLaunchState,
    isSpawnIntroActive,
    isLevelTransitionActive,
    effectiveArrivalConfig.maxArrivalTimeoutMs,
    clearArrivalSafetyTimeout,
    updateArrivalState,
  ])

  const isPauseMenuActive =
    gameLaunchState === 'playing' &&
    isPauseOpen &&
    !state.hasWon &&
    !state.isGameOver &&
    !isArrivalLocked
  const isMenuModalOpen =
    isPlaying &&
    (isPauseOpen || isSettingsOpen) &&
    !state.hasWon &&
    !state.isGameOver &&
    !isArrivalLocked
  const isAnyModalOpen =
    isMenuModalOpen ||
    (isPlaying && state.isSandbox && isDiagnosticsOpen) ||
    isArrivalLocked ||
    (isPlaying && (state.hasWon || state.isGameOver))
  const controlsEnabled = gameLaunchState === 'playing' && !isAnyModalOpen && !viewportError
  const audioPaused = gameLaunchState !== 'playing' || isMenuModalOpen
  const hasInjectedAudioContext = Boolean(
    viewportEngineConfig?.audio?.audioContext ||
      typeof viewportEngineConfig?.audio?.createAudioContext === 'function'
  )

  // Own both start-screen and pause-menu ambience controllers strictly inside DesktopMazeApp
  // (never mounted on TouchUnsupportedScreen, survive screen/sub-view remounts, StrictMode-safe)
  useEffect(() => {
    const startController = new StartScreenAmbienceController({
      audioSettings: {
        muted: Boolean(latestAudioSettingsRef.current?.muted),
        master: latestAudioSettingsRef.current?.master,
        ambience: latestAudioSettingsRef.current?.ambience,
      },
    })
    const pauseController = new PauseMenuAmbienceController({
      audioSettings: {
        muted: Boolean(latestAudioSettingsRef.current?.muted),
        master: latestAudioSettingsRef.current?.master,
        ambience: latestAudioSettingsRef.current?.ambience,
      },
    })
    startAmbienceRef.current = startController
    pauseAmbienceRef.current = pauseController

    return () => {
      if (startAmbienceRef.current === startController) {
        startAmbienceRef.current = null
      }
      if (pauseAmbienceRef.current === pauseController) {
        pauseAmbienceRef.current = null
      }
      startController.dispose()
      pauseController.dispose()
    }
  }, [])

  // Keep start-screen and pause-menu ambience volume and mute state synchronized live with Settings
  useEffect(() => {
    latestAudioSettingsRef.current = settings.audio
    const nextAudioSettings = {
      muted: Boolean(settings.audio.muted),
      master: settings.audio.master,
      ambience: settings.audio.ambience,
    }
    startAmbienceRef.current?.setAudioSettings(nextAudioSettings)
    pauseAmbienceRef.current?.setSettings(nextAudioSettings)
  }, [settings.audio])

  // Drive start-screen ambience exclusively from gameLaunchState:
  // 'start' -> activate/unlock with gentle fade-in
  // 'transitioning' -> fade out in sync with .lv-start-transition__bg (2.2s normal / 0.25s reduced motion)
  // 'playing' -> defensive hard silence & node teardown
  useEffect(() => {
    const controller = startAmbienceRef.current
    if (!controller) return

    if (gameLaunchState === 'start') {
      controller.activate({ fadeInSec: DEFAULT_FADE_IN_SEC })
      return
    }

    if (gameLaunchState === 'transitioning') {
      const effectiveReduced = resolveEffectiveReducedMotion(
        Boolean(settings.gameplay.reducedMotion)
      )
      const targetFadeSec = effectiveReduced
        ? REDUCED_MOTION_FADE_OUT_SEC
        : DEFAULT_FADE_OUT_SEC
      const overlayMinSec =
        Number.isFinite(Number(effectiveArrivalConfig?.startOverlayMinMs)) &&
        Number(effectiveArrivalConfig.startOverlayMinMs) > 0
          ? Number(effectiveArrivalConfig.startOverlayMinMs) / 1000
          : null
      const fadeSec =
        overlayMinSec !== null
          ? Math.max(0.05, Math.min(targetFadeSec, Math.max(0.08, overlayMinSec - 0.05)))
          : targetFadeSec
      controller.fadeOut(fadeSec)
      return
    }

    controller.stopImmediate()
  }, [
    gameLaunchState,
    settings.gameplay.reducedMotion,
    effectiveArrivalConfig?.startOverlayMinMs,
  ])

  // Defensive pause-menu ambience lifecycle synchronized strictly to authoritative isPauseMenuActive
  useEffect(() => {
    const controller = pauseAmbienceRef.current
    if (!controller) return

    if (isPauseMenuActive) {
      controller.startImmediate()
    } else {
      controller.stopImmediate()
    }
  }, [isPauseMenuActive])

  // Coordinate shared AudioContext suspend/resume during active gameplay, Pause Menu, and tab visibility:
  // - Hidden tab: stop pause ambience immediately and suspend shared AudioContext
  // - Visible Pause Menu: keep shared AudioContext running so pause ambience plays while HorrorAudioEngine stays muted
  // - Non-pause audioPaused: suspend shared AudioContext only when neither ambience controller is active
  // - Active unpaused gameplay: keep shared AudioContext running
  useEffect(() => {
    if (hasInjectedAudioContext || gameLaunchState !== 'playing') {
      return undefined
    }

    const syncSharedContextState = () => {
      const isTabHidden =
        typeof document !== 'undefined' &&
        Boolean(document.hidden || document.visibilityState === 'hidden')
      if (isTabHidden) {
        pauseAmbienceRef.current?.stopImmediate()
        if (!startAmbienceRef.current?.isActiveOrFading()) {
          void suspendSharedAudioContext()
        }
        return
      }

      if (isPauseMenuActive) {
        void resumeSharedAudioContext({ createIfMissing: false })
        pauseAmbienceRef.current?.startImmediate()
        return
      }

      if (audioPaused) {
        if (
          !startAmbienceRef.current?.isActiveOrFading() &&
          !pauseAmbienceRef.current?.isActive()
        ) {
          void suspendSharedAudioContext()
        }
      } else {
        void resumeSharedAudioContext({ createIfMissing: false })
      }
    }

    syncSharedContextState()

    if (typeof document === 'undefined' || typeof document.addEventListener !== 'function') {
      return undefined
    }

    document.addEventListener('visibilitychange', syncSharedContextState)
    return () => {
      document.removeEventListener('visibilitychange', syncSharedContextState)
    }
  }, [hasInjectedAudioContext, gameLaunchState, audioPaused, isPauseMenuActive])

  const handleViewportReady = useCallback((ctx) => {
    viewportEngineRef.current = ctx?.engine || null
    setIsMazeReady(true)
    const userCleanup = onViewportReady?.(ctx)
    return () => {
      if (viewportEngineRef.current === ctx?.engine) {
        viewportEngineRef.current = null
      }
      if (typeof userCleanup === 'function') {
        userCleanup()
      }
    }
  }, [onViewportReady])

  const handleVictoryTime = useCallback((completionTimeMs, targetRunId) => {
    const current = latestStateRef.current
    const completedLevel =
      current.completedLevel ?? current.currentLevel ?? current.maze?.level ?? 1
    const levelBaseCumulativeScore = Number.isFinite(
      current.levelBaseCumulativeScore
    )
      ? Math.max(0, Math.round(current.levelBaseCumulativeScore))
      : 0
    const scored = calculateRunScore({
      maze: current.maze,
      level: completedLevel,
      completionTimeMs,
      shardsCollected: current.shardsCollected,
      totalShards: current.totalShards,
      nonShardCollectiblesCollected: current.nonShardCollectiblesCollected,
      totalNonShardCollectibles: current.totalNonShardCollectibles,
      collectibleBonus: current.collectibleBonus,
      health: current.health,
      maxHealth: current.maxHealth,
      damageTaken: current.damageTaken,
      hitsTaken: current.hitsTaken,
      keysCollected: current.keysCollected,
      totalKeys: current.totalKeys,
      objectivesEnabled: current.objectivesEnabled,
    })
    const cumulativeScore = levelBaseCumulativeScore + scored.score

    setVictorySummary({
      ...scored,
      levelBaseCumulativeScore,
      cumulativeScore,
      runId: targetRunId,
    })
    dispatch({
      type: 'FINALIZE_LEVEL_SCORE',
      runId: targetRunId,
      completionTimeMs,
    })
  }, [])

  const { getFormattedTime, getElapsedMs } = useRunTimer({
    resetKey: state.runId,
    initialElapsedMs: restoredRunInitialElapsedMs,
    isPaused:
      !isPlaying ||
      isMenuModalOpen ||
      (isPlaying && state.isSandbox && isDiagnosticsOpen) ||
      isArrivalLocked ||
      isExtractionActive,
    hasWon: isPlaying && state.hasWon,
    isGameOver: isPlaying && state.isGameOver,
    onVictoryTime: handleVictoryTime,
  })

  // Count down active timed power-up abilities while gameplay is active
  const hasTimedAbilities =
    (state.activeEffects?.echoRevealRemainingMs || 0) > 0 ||
    (state.activeEffects?.phantomVeilRemainingMs || 0) > 0 ||
    (state.activeEffects?.spectralCompassRemainingMs || 0) > 0 ||
    (state.activeEffects?.timeFragmentRemainingMs || 0) > 0 ||
    (state.activeEffects?.watchersEyeRemainingMs || 0) > 0 ||
    (state.activeEffects?.spiritLanternRemainingMs || 0) > 0 ||
    (state.activeEffects?.magnetRemainingMs || 0) > 0

  useEffect(() => {
    if (
      !isPlaying ||
      !hasTimedAbilities ||
      isAnyModalOpen ||
      isSpawnIntroActive ||
      isExtractionActive
    ) {
      return undefined
    }
    let lastTick = performance.now()
    const isTabHidden = () =>
      typeof document !== 'undefined' &&
      Boolean(document.hidden || document.visibilityState === 'hidden')

    const handleVisibilityChange = () => {
      lastTick = performance.now()
    }
    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      document.addEventListener('visibilitychange', handleVisibilityChange)
    }

    const intervalId = window.setInterval(() => {
      const now = performance.now()
      if (isTabHidden()) {
        lastTick = now
        return
      }
      const deltaMs = clampAbilityTickDeltaMs(now - lastTick)
      lastTick = now
      if (deltaMs > 0) {
        dispatch({ type: 'TICK_ABILITIES', deltaMs })
      }
    }, ABILITY_TICK_INTERVAL_MS)
    return () => {
      window.clearInterval(intervalId)
      if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
        document.removeEventListener('visibilitychange', handleVisibilityChange)
      }
    }
  }, [isPlaying, hasTimedAbilities, isAnyModalOpen, isSpawnIntroActive, isExtractionActive])

  // Global Pause shortcut (customizable, defaults to P)
  const pauseKeyToken = normalizeKeyBindings(settings.controls.keyBindings).pause
  useEffect(() => {
    if (typeof window === 'undefined') return undefined

    const handleKeyDown = (event) => {
      if (
        !isPlaying ||
        !event ||
        event.defaultPrevented ||
        event.repeat ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey
      ) {
        return
      }
      const tag = event.target?.tagName?.toLowerCase?.()
      if (
        tag === 'input' ||
        tag === 'textarea' ||
        tag === 'select' ||
        event.target?.isContentEditable ||
        event.target?.closest?.(
          '[role="dialog"], [data-auth-overlay="true"], [data-save-load-overlay="true"]'
        ) ||
        (typeof document !== 'undefined' &&
          Boolean(
            document.querySelector(
              '[data-auth-overlay="true"], [data-save-load-overlay="true"]'
            )
          ))
      ) {
        return
      }

      const token = resolveInputKeyToken(event)
      if (token && token === pauseKeyToken) {
        event.preventDefault?.()
        if (state.hasWon || state.isGameOver || isArrivalLocked) return
        if (isPauseOpen) {
          pauseAmbienceRef.current?.stopImmediate()
        }
        setIsSettingsOpen(false)
        setIsPauseOpen((prev) => !prev)
      }
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => {
      window.removeEventListener('keydown', handleKeyDown)
    }
  }, [isPlaying, isPauseOpen, pauseKeyToken, state.hasWon, state.isGameOver, isArrivalLocked])

  const effectiveTransitionTimings = useMemo(
    () =>
      resolveElevatorTransitionTimings(
        levelTransitionConfig,
        Boolean(settings.gameplay.reducedMotion)
      ),
    [levelTransitionConfig, settings.gameplay.reducedMotion]
  )

  const handleLevelSceneReady = useCallback(
    ({ maze: readyMaze, runId: readyRunId } = {}) => {
      const cur = levelTransitionRef.current
      if (!cur.active || cur.phase !== ELEVATOR_TRANSITION_PHASES.TRAVELING) {
        return
      }
      const matchesTargetLevel =
        readyMaze && Number(readyMaze.level) === Number(cur.toLevel)
      const matchesNewRun =
        cur.sourceRunId == null ||
        (typeof readyRunId === 'number' && readyRunId > cur.sourceRunId)
      if (!matchesTargetLevel && !matchesNewRun) {
        return
      }

      const updated = updateLevelTransition((prev) => {
        if (!prev.active || prev.transitionId !== cur.transitionId) return prev
        return markElevatorTransitionSceneReady(prev)
      })

      if (
        updated.active &&
        updated.phase === ELEVATOR_TRANSITION_PHASES.TRAVELING &&
        updated.mazeCommitted &&
        updated.sceneReady &&
        minTravelElapsedRef.current.transitionId === updated.transitionId &&
        minTravelElapsedRef.current.elapsed
      ) {
        clearTransitionTimers()
        updateLevelTransition((prev) => {
          if (!prev.active || prev.transitionId !== updated.transitionId) return prev
          return advanceElevatorTransitionToOpening(prev)
        })
      }
    },
    [clearTransitionTimers, updateLevelTransition]
  )

  const levelTransitionActive = levelTransition.active
  const levelTransitionPhase = levelTransition.phase
  const levelTransitionId = levelTransition.transitionId

  // Drive the inter-level elevator transition phases:
  // closing_doors (doors close completely) -> traveling (generate/mount next maze once) -> opening_doors -> idle
  useEffect(() => {
    if (!levelTransitionActive || typeof window === 'undefined') {
      return undefined
    }

    const phase = levelTransitionPhase
    const transitionId = levelTransitionId
    const timings = effectiveTransitionTimings

    if (phase === ELEVATOR_TRANSITION_PHASES.CLOSING_DOORS) {
      const startMs = performance.now()
      const durationMs = timings.doorsCloseDurationMs
      let completed = false

      const finishClosing = () => {
        if (completed) return
        completed = true
        clearTransitionTimers()
        updateLevelTransition((prev) => {
          if (!prev.active || prev.transitionId !== transitionId) return prev
          return advanceElevatorTransitionToTraveling(prev)
        })
      }

      const tick = () => {
        if (completed) return
        const cur = levelTransitionRef.current
        if (
          !cur.active ||
          cur.transitionId !== transitionId ||
          cur.phase !== ELEVATOR_TRANSITION_PHASES.CLOSING_DOORS
        ) {
          return
        }
        const elapsed = Math.max(0, performance.now() - startMs)
        const rawT = Math.min(1, elapsed / durationMs)
        const eased = easeElevatorDoorProgress(rawT)
        updateLevelTransition((prev) => updateElevatorDoorProgress(prev, eased))
        if (rawT >= 1) {
          finishClosing()
          return
        }
        transitionHandlesRef.current.rafId = window.requestAnimationFrame(tick)
      }

      transitionHandlesRef.current.rafId = window.requestAnimationFrame(tick)
      transitionHandlesRef.current.timeoutId = window.setTimeout(
        finishClosing,
        durationMs + 40
      )

      return () => {
        completed = true
        clearTransitionTimers()
      }
    }

    if (phase === ELEVATOR_TRANSITION_PHASES.TRAVELING) {
      const startMs = performance.now()
      const minDurationMs = timings.travelMinDurationMs
      const maxTimeoutMs = timings.maxTravelTimeoutMs
      let completed = false

      // Generate and commit the next level strictly ONCE after doors are fully sealed
      if (committedTransitionIdRef.current !== transitionId) {
        committedTransitionIdRef.current = transitionId
        const sourceState = transitionSourceStateRef.current || latestStateRef.current
        try {
          const action = advanceLevelActionBuilderRef.current(sourceState, {
            requireVictory: true,
            guardRunId: true,
          })
          if (!action || typeof action !== 'object') {
            throw new Error('Failed to create next-level action')
          }
          dispatch(action)
          updateLevelTransition((prev) => {
            if (!prev.active || prev.transitionId !== transitionId) return prev
            const committed = markElevatorTransitionMazeCommitted(prev)
            return viewportErrorRef.current
              ? markElevatorTransitionSceneReady(committed)
              : committed
          })
        } catch (err) {
          completedActionRunIdRef.current = null
          setPendingVictoryActionRunId(null)
          cancelActiveLevelTransition({ error: err })
          return undefined
        }
      }

      const markMinElapsed = () => {
        if (completed) return
        minTravelElapsedRef.current = { transitionId, elapsed: true }
        updateLevelTransition((prev) => updateElevatorTravelProgress(prev, 1))
        const cur = levelTransitionRef.current
        if (
          cur.active &&
          cur.transitionId === transitionId &&
          cur.phase === ELEVATOR_TRANSITION_PHASES.TRAVELING &&
          cur.mazeCommitted &&
          cur.sceneReady
        ) {
          completed = true
          clearTransitionTimers()
          updateLevelTransition((prev) => {
            if (!prev.active || prev.transitionId !== transitionId) return prev
            return advanceElevatorTransitionToOpening(prev)
          })
        }
      }

      const tick = () => {
        if (completed) return
        const cur = levelTransitionRef.current
        if (
          !cur.active ||
          cur.transitionId !== transitionId ||
          cur.phase !== ELEVATOR_TRANSITION_PHASES.TRAVELING
        ) {
          return
        }
        const elapsed = Math.max(0, performance.now() - startMs)
        const rawT = Math.min(1, elapsed / minDurationMs)
        updateLevelTransition((prev) => updateElevatorTravelProgress(prev, rawT))
        if (rawT >= 1) {
          markMinElapsed()
          return
        }
        transitionHandlesRef.current.rafId = window.requestAnimationFrame(tick)
      }

      transitionHandlesRef.current.rafId = window.requestAnimationFrame(tick)
      transitionHandlesRef.current.timeoutId = window.setTimeout(
        markMinElapsed,
        minDurationMs + 30
      )
      transitionHandlesRef.current.safetyTimeoutId = window.setTimeout(() => {
        if (completed) return
        completed = true
        clearTransitionTimers()
        const cur = levelTransitionRef.current
        if (!cur.active || cur.transitionId !== transitionId) return
        if (cur.mazeCommitted) {
          updateLevelTransition((prev) =>
            advanceElevatorTransitionToOpening(prev, { force: true })
          )
        } else {
          completedActionRunIdRef.current = null
          setPendingVictoryActionRunId(null)
          cancelActiveLevelTransition({
            error: new Error('Elevator transition timed out before maze load'),
          })
        }
      }, maxTimeoutMs)

      return () => {
        completed = true
        clearTransitionTimers()
      }
    }

    if (phase === ELEVATOR_TRANSITION_PHASES.OPENING_DOORS) {
      const startMs = performance.now()
      const durationMs = timings.doorsOpenDurationMs
      let completed = false

      const finishOpening = () => {
        if (completed) return
        completed = true
        clearTransitionTimers()
        const finishedTransition = levelTransitionRef.current
        if (
          finishedTransition?.active &&
          finishedTransition.transitionId === transitionId &&
          !finishedTransition.error &&
          finishedTransition.mazeCommitted
        ) {
          pendingLevelAutosaveRef.current = {
            transitionId,
            toLevel: finishedTransition.toLevel,
          }
        }
        transitionSourceStateRef.current = null
        minTravelElapsedRef.current = { transitionId: 0, elapsed: false }
        setPendingVictoryActionRunId(null)
        updateLevelTransition((prev) => {
          if (!prev.active || prev.transitionId !== transitionId) return prev
          return finishElevatorTransitionState(prev)
        })
      }

      const tick = () => {
        if (completed) return
        const cur = levelTransitionRef.current
        if (
          !cur.active ||
          cur.transitionId !== transitionId ||
          cur.phase !== ELEVATOR_TRANSITION_PHASES.OPENING_DOORS
        ) {
          return
        }
        const elapsed = Math.max(0, performance.now() - startMs)
        const rawT = Math.min(1, elapsed / durationMs)
        const nextDoorProgress = 1 - easeElevatorDoorProgress(rawT)
        updateLevelTransition((prev) => updateElevatorDoorProgress(prev, nextDoorProgress))
        if (rawT >= 1) {
          finishOpening()
          return
        }
        transitionHandlesRef.current.rafId = window.requestAnimationFrame(tick)
      }

      transitionHandlesRef.current.rafId = window.requestAnimationFrame(tick)
      transitionHandlesRef.current.timeoutId = window.setTimeout(
        finishOpening,
        durationMs + 40
      )

      return () => {
        completed = true
        clearTransitionTimers()
      }
    }

    return undefined
  }, [
    levelTransitionActive,
    levelTransitionPhase,
    levelTransitionId,
    effectiveTransitionTimings,
    clearTransitionTimers,
    updateLevelTransition,
    cancelActiveLevelTransition,
  ])

  const handleRestartRun = useCallback(() => {
    cancelActiveLevelTransition()
    clearArrivalSafetyTimeout()
    pendingLevelAutosaveRef.current = null
    savedBaselineRef.current = null
    setRestoredRunInitialElapsedMs(0)
    setIsRestoredSession(false)
    getAutosaveController().markSessionBoundary()
    arrivalEntryPathRef.current = ARRIVAL_ENTRY_PATHS.REPLAY_LEVEL
    setArrivalEntryPath(ARRIVAL_ENTRY_PATHS.REPLAY_LEVEL)
    setVictorySummary(null)
    setPendingVictoryActionRunId(null)
    pauseAmbienceRef.current?.stopImmediate()
    setIsPauseOpen(false)
    setIsSettingsOpen(false)
    setIsDiagnosticsOpen(false)
    setIsExtractionActive(false)
    dispatch(createReplayLevelAction(latestStateRef.current))
  }, [cancelActiveLevelTransition, clearArrivalSafetyTimeout, getAutosaveController])

  const handleNextLevel = useCallback(() => {
    const current = latestStateRef.current
    if (!current?.hasWon || current?.isSandbox) return
    if (levelTransitionRef.current.active || arrivalLockedRef.current) return
    if (completedActionRunIdRef.current === current.runId) return
    completedActionRunIdRef.current = current.runId
    pendingLevelAutosaveRef.current = null
    savedBaselineRef.current = null
    setRestoredRunInitialElapsedMs(0)
    setIsRestoredSession(false)
    arrivalEntryPathRef.current = ARRIVAL_ENTRY_PATHS.NEXT_LEVEL
    setArrivalEntryPath(ARRIVAL_ENTRY_PATHS.NEXT_LEVEL)
    transitionSourceStateRef.current = current
    minTravelElapsedRef.current = { transitionId: 0, elapsed: false }
    setPendingVictoryActionRunId(current.runId)
    setVictorySummary(null)
    setIsPauseOpen(false)
    setIsSettingsOpen(false)
    setIsExtractionActive(false)
    setIsSpawnIntroActive(false)
    setSpawnIntroStage('IDLE')

    const nextTransitionId = transitionSequenceCounterRef.current + 1
    transitionSequenceCounterRef.current = nextTransitionId
    updateLevelTransition((prev) =>
      beginElevatorTransitionState(prev, {
        fromLevel: current.currentLevel,
        toLevel: current.currentLevel + 1,
        sourceRunId: current.runId,
        transitionId: nextTransitionId,
      })
    )
  }, [updateLevelTransition])

  const handleReplayCompletedLevel = useCallback(() => {
    const current = latestStateRef.current
    if (!current?.hasWon) return
    if (levelTransitionRef.current.active || arrivalLockedRef.current) return
    if (completedActionRunIdRef.current === current.runId) return
    completedActionRunIdRef.current = current.runId
    cancelActiveLevelTransition()
    clearArrivalSafetyTimeout()
    pendingLevelAutosaveRef.current = null
    savedBaselineRef.current = null
    setRestoredRunInitialElapsedMs(0)
    setIsRestoredSession(false)
    getAutosaveController().markSessionBoundary()
    arrivalEntryPathRef.current = ARRIVAL_ENTRY_PATHS.REPLAY_LEVEL
    setArrivalEntryPath(ARRIVAL_ENTRY_PATHS.REPLAY_LEVEL)
    setPendingVictoryActionRunId(current.runId)
    setVictorySummary(null)
    setIsPauseOpen(false)
    setIsSettingsOpen(false)
    setIsDiagnosticsOpen(false)
    setIsExtractionActive(false)
    setIsSpawnIntroActive(false)
    setSpawnIntroStage('IDLE')
    dispatch(createReplayLevelAction(current, { guardRunId: true }))
  }, [cancelActiveLevelTransition, clearArrivalSafetyTimeout, getAutosaveController])

  const resetGameplaySessionToStart = useCallback(
    (
      current,
      { startView = 'menu', syncSandboxUrl = false, sandboxUrlOpen = false } = {}
    ) => {
      if (current?.runId !== undefined) {
        completedActionRunIdRef.current = current.runId
      }
      cancelActiveLevelTransition()
      clearArrivalSafetyTimeout()
      viewportEngineRef.current?.cancelSpawnSequence?.({ forceNotify: false })
      arrivalEntryPathRef.current = null
      setArrivalEntryPath(null)
      if (arrivalStateRef.current.active) {
        updateArrivalState((prev) => cancelArrivalSequenceState(prev))
      }
      setPendingVictoryActionRunId(null)
      setVictorySummary(null)
      pauseAmbienceRef.current?.stopImmediate()
      setIsPauseOpen(false)
      setIsSettingsOpen(false)
      setIsDiagnosticsOpen(false)
      setDevBrightnessOverride(false)
      setIsExtractionActive(false)
      setIsSpawnIntroActive(false)
      setSpawnIntroStage('IDLE')
      setViewportError(null)
      setIsMazeReady(false)
      setInitialStartView(startView)
      if (syncSandboxUrl) {
        syncSandboxUrlParam(sandboxUrlOpen)
      }
      pendingLevelAutosaveRef.current = null
      savedBaselineRef.current = null
      setRestoredRunInitialElapsedMs(0)
      setIsRestoredSession(false)
      getAutosaveController().markSessionBoundary()
      gameLaunchStateRef.current = 'start'
      setGameLaunchState('start')
      dispatch(createNewGameAction(current))
    },
    [
      cancelActiveLevelTransition,
      clearArrivalSafetyTimeout,
      updateArrivalState,
      getAutosaveController,
    ]
  )

  const handleReturnToMainMenu = useCallback(() => {
    const current = latestStateRef.current
    const isTransitionRunning =
      levelTransitionRef.current.active || arrivalLockedRef.current
    if (
      !isTransitionRunning &&
      current?.hasWon &&
      completedActionRunIdRef.current === current.runId
    ) {
      return
    }
    resetGameplaySessionToStart(current, {
      startView: 'menu',
      syncSandboxUrl: true,
      sandboxUrlOpen: false,
    })
  }, [resetGameplaySessionToStart])

  const handleSandboxConfigChange = useCallback(
    (nextConfig) => {
      const mod = sandboxConfigModuleRef.current
      if (mod) {
        const saved = mod.saveSandboxConfig(nextConfig)
        setSandboxConfig(saved.config)
        return
      }
      setSandboxConfig(nextConfig)
      void loadSandboxConfigModule().then((loadedMod) => {
        loadedMod.saveSandboxConfig(nextConfig)
      })
    },
    [loadSandboxConfigModule]
  )

  const handleResetSandboxConfig = useCallback(() => {
    const mod = sandboxConfigModuleRef.current
    if (mod) {
      const reset = mod.resetPersistedSandboxConfig()
      setSandboxConfig(reset.config)
      return
    }
    void loadSandboxConfigModule().then((loadedMod) => {
      const reset = loadedMod.resetPersistedSandboxConfig()
      setSandboxConfig(reset.config)
    })
  }, [loadSandboxConfigModule])

  const handleSandboxViewChange = useCallback((isOpen) => {
    setInitialStartView(isOpen ? 'dev-sandbox' : 'menu')
    syncSandboxUrlParam(isOpen)
  }, [])

  const handleStartSandboxTest = useCallback(
    (overrideConfig = null) => {
      if (!developerAccess) return
      if (!hasInjectedAudioContext) {
        unlockSharedAudioContextSync()
      }
      const current = latestStateRef.current
      cancelActiveLevelTransition()
      clearArrivalSafetyTimeout()
      arrivalEntryPathRef.current = ARRIVAL_ENTRY_PATHS.FRESH_GAME
      setArrivalEntryPath(ARRIVAL_ENTRY_PATHS.FRESH_GAME)
      setIsSettingsOpen(false)
      setIsPauseOpen(false)
      setIsDiagnosticsOpen(false)
      setDevBrightnessOverride(false)
      setVictorySummary(null)
      setPendingVictoryActionRunId(null)
      setIsExtractionActive(false)
      setIsSpawnIntroActive(false)
      setSpawnIntroStage('IDLE')
      setViewportError(null)
      pendingLevelAutosaveRef.current = null
      savedBaselineRef.current = null
      setRestoredRunInitialElapsedMs(0)
      setIsRestoredSession(false)
      getAutosaveController().markSessionBoundary()

      const rawTargetConfig = overrideConfig || sandboxConfig
      const mod = sandboxConfigModuleRef.current
      const savedConfig = mod
        ? mod.saveSandboxConfig(rawTargetConfig).config
        : rawTargetConfig
      if (!mod) {
        void loadSandboxConfigModule().then((loadedMod) => {
          loadedMod.saveSandboxConfig(rawTargetConfig)
        })
      }
      setSandboxConfig(savedConfig)
      setManualEditorRequest({ open: false, focusCoord: null, seed: null })
      setInitialStartView('dev-sandbox')
      syncSandboxUrlParam(true)

      dispatch(
        createStartSandboxAction(savedConfig, {
          previousBaseSeed: current?.baseSeed ?? current?.seed,
        })
      )
      gameLaunchStateRef.current = 'transitioning'
      setGameLaunchState('transitioning')
      setIsMazeReady(false)
    },
    [
      developerAccess,
      hasInjectedAudioContext,
      sandboxConfig,
      loadSandboxConfigModule,
      cancelActiveLevelTransition,
      clearArrivalSafetyTimeout,
      getAutosaveController,
    ]
  )

  const handleRestartSandboxSameSeed = useCallback(() => {
    const current = latestStateRef.current
    if (!developerAccess || !current?.isSandbox) return
    cancelActiveLevelTransition()
    clearArrivalSafetyTimeout()
    arrivalEntryPathRef.current = ARRIVAL_ENTRY_PATHS.REPLAY_LEVEL
    setArrivalEntryPath(ARRIVAL_ENTRY_PATHS.REPLAY_LEVEL)
    setVictorySummary(null)
    setPendingVictoryActionRunId(null)
    pauseAmbienceRef.current?.stopImmediate()
    setIsPauseOpen(false)
    setIsSettingsOpen(false)
    setIsDiagnosticsOpen(false)
    setIsExtractionActive(false)
    setIsSpawnIntroActive(false)
    setSpawnIntroStage('IDLE')
    setViewportError(null)
    pendingLevelAutosaveRef.current = null
    savedBaselineRef.current = null
    setRestoredRunInitialElapsedMs(0)
    setIsRestoredSession(false)
    getAutosaveController().markSessionBoundary()
    dispatch(createReplayLevelAction(current))
  }, [
    developerAccess,
    cancelActiveLevelTransition,
    clearArrivalSafetyTimeout,
    getAutosaveController,
  ])

  const handleRestartSandboxNewSeed = useCallback(() => {
    const current = latestStateRef.current
    if (!developerAccess || !current?.isSandbox) return
    cancelActiveLevelTransition()
    clearArrivalSafetyTimeout()
    arrivalEntryPathRef.current = ARRIVAL_ENTRY_PATHS.FRESH_GAME
    setArrivalEntryPath(ARRIVAL_ENTRY_PATHS.FRESH_GAME)
    setVictorySummary(null)
    setPendingVictoryActionRunId(null)
    pauseAmbienceRef.current?.stopImmediate()
    setIsPauseOpen(false)
    setIsSettingsOpen(false)
    setIsDiagnosticsOpen(false)
    setDevBrightnessOverride(false)
    setIsExtractionActive(false)
    setIsSpawnIntroActive(false)
    setSpawnIntroStage('IDLE')
    setViewportError(null)
    pendingLevelAutosaveRef.current = null
    savedBaselineRef.current = null
    setRestoredRunInitialElapsedMs(0)
    setIsRestoredSession(false)
    getAutosaveController().markSessionBoundary()

    const freshSeed = generateFreshBaseSeed(current?.baseSeed ?? current?.seed)
    let nextConfig = current?.sandboxConfig || sandboxConfig
    if (nextConfig?.seed !== null && nextConfig?.seed !== undefined) {
      const mod = sandboxConfigModuleRef.current
      if (mod) {
        const seeded = mod.setSandboxSeed(nextConfig, freshSeed)
        nextConfig = mod.saveSandboxConfig(seeded.config).config
        setSandboxConfig(nextConfig)
      } else {
        nextConfig = { ...nextConfig, seed: freshSeed }
        setSandboxConfig(nextConfig)
        void loadSandboxConfigModule().then((loadedMod) => {
          const seeded = loadedMod.setSandboxSeed(nextConfig, freshSeed)
          loadedMod.saveSandboxConfig(seeded.config)
        })
      }
    }

    dispatch(
      createStartSandboxAction(nextConfig, {
        baseSeed: freshSeed,
        previousBaseSeed: current?.baseSeed ?? current?.seed,
      })
    )
    gameLaunchStateRef.current = 'transitioning'
    setGameLaunchState('transitioning')
    setIsMazeReady(Boolean(viewportEngineRef.current))
  }, [
    developerAccess,
    sandboxConfig,
    loadSandboxConfigModule,
    cancelActiveLevelTransition,
    clearArrivalSafetyTimeout,
    getAutosaveController,
  ])

  const handleReturnToSandboxConfig = useCallback(() => {
    const current = latestStateRef.current
    resetGameplaySessionToStart(current, {
      startView: developerAccess ? 'dev-sandbox' : 'menu',
      syncSandboxUrl: developerAccess,
      sandboxUrlOpen: true,
    })
  }, [developerAccess, resetGameplaySessionToStart])

  const handleOpenManualEditorFromSandbox = useCallback(
    (focusCoord = null) => {
      if (!developerAccess) return
      const current = latestStateRef.current
      const activeBaseSeed =
        current?.baseSeed ??
        current?.maze?.baseSeed ??
        current?.seed ??
        current?.sandboxConfig?.seed ??
        null
      setManualEditorRequest({
        open: true,
        focusCoord: focusCoord || null,
        seed: Number.isInteger(activeBaseSeed) && activeBaseSeed > 0 ? activeBaseSeed : null,
      })
      handleReturnToSandboxConfig()
    },
    [developerAccess, handleReturnToSandboxConfig]
  )

  const handleConsumeManualFocus = useCallback(() => {
    setManualEditorRequest((prev) =>
      prev.open || prev.focusCoord || prev.seed
        ? { open: false, focusCoord: null, seed: null }
        : prev
    )
  }, [])

  const handleStartGame = useCallback(() => {
    if (gameLaunchStateRef.current !== 'start') {
      return
    }
    gameLaunchStateRef.current = 'transitioning'
    if (!hasInjectedAudioContext) {
      unlockSharedAudioContextSync()
    }
    const current = latestStateRef.current
    cancelActiveLevelTransition()
    clearArrivalSafetyTimeout()
    pendingLevelAutosaveRef.current = null
    savedBaselineRef.current = null
    setRestoredRunInitialElapsedMs(0)
    setIsRestoredSession(false)
    getAutosaveController().markSessionBoundary()
    arrivalEntryPathRef.current = ARRIVAL_ENTRY_PATHS.FRESH_GAME
    setArrivalEntryPath(ARRIVAL_ENTRY_PATHS.FRESH_GAME)
    setIsSettingsOpen(false)
    setIsPauseOpen(false)
    setIsDiagnosticsOpen(false)
    setDevBrightnessOverride(false)
    setVictorySummary(null)
    setPendingVictoryActionRunId(null)
    setIsExtractionActive(false)
    setIsSpawnIntroActive(false)
    setSpawnIntroStage('IDLE')
    setViewportError(null)
    setInitialStartView('menu')
    syncSandboxUrlParam(false)
    const needsFreshRun =
      !current ||
      current.isSandbox ||
      current.currentLevel !== 1 ||
      current.hasWon ||
      current.isGameOver ||
      (current.levelsCompleted || 0) > 0 ||
      (current.cumulativeScore || 0) > 0 ||
      (current.itemsCollected || 0) > 0 ||
      (current.keysCollected || 0) > 0 ||
      current.flareAmmo !== STARTING_FLARE_AMMO ||
      current.chamberLoaded === false
    if (needsFreshRun) {
      dispatch(createNewGameAction(current))
    }
    setGameLaunchState('transitioning')
    setIsMazeReady(false)
  }, [
    hasInjectedAudioContext,
    cancelActiveLevelTransition,
    clearArrivalSafetyTimeout,
    getAutosaveController,
  ])

  const getSaveSnapshot = useCallback(() => {
    const current = latestStateRef.current
    if (!current) return null
    const maxBattery = Math.max(1, Number(current.maxBattery) || 100)
    const engineBattery = viewportEngineRef.current?.battery
    const resolvedBattery = Number.isFinite(engineBattery)
      ? Math.max(0, Math.min(maxBattery, engineBattery))
      : Number.isFinite(current.battery)
        ? Math.max(0, Math.min(maxBattery, current.battery))
        : maxBattery
    const engineWeaponState = viewportEngineRef.current?.getWeaponState?.()
    const resolvedChamberLoaded = normalizeFlareChamberLoaded(
      typeof engineWeaponState?.chamberLoaded === 'boolean'
        ? engineWeaponState.chamberLoaded
        : current.chamberLoaded,
      current.flareAmmo
    )
    const playtimeMs =
      typeof getElapsedMs === 'function' ? Math.max(0, Math.round(getElapsedMs())) : 0
    const score = resolveAuthoritativeHudScore({ state: current })
    const incapacitatedEnemies =
      viewportEngineRef.current?.getIncapacitatedEnemySnapshots?.() || []
    return {
      gameState: {
        ...current,
        battery: resolvedBattery,
        chamberLoaded: resolvedChamberLoaded,
        incapacitatedEnemies,
      },
      playtimeMs,
      score,
      isSandbox: Boolean(current.isSandbox),
    }
  }, [getElapsedMs])

  const hasUnsavedProgress = useCallback(() => {
    const current = latestStateRef.current
    const elapsedMs =
      typeof getElapsedMs === 'function' ? Math.max(0, Math.round(getElapsedMs())) : 0
    const liveBattery = viewportEngineRef.current?.battery
    const liveChamberLoaded = viewportEngineRef.current?.getWeaponState?.()?.chamberLoaded
    return hasUnsavedSessionProgress({
      isPlaying,
      gameState: current,
      elapsedMs,
      liveBattery,
      liveChamberLoaded,
      savedBaseline: savedBaselineRef.current,
    })
  }, [isPlaying, getElapsedMs])

  const handleManualSaveConfirmed = useCallback(
    ({ snapshot }) => {
      if (!snapshot?.gameState) return
      const fingerprint = createGameplayProgressFingerprint(snapshot.gameState)
      savedBaselineRef.current = {
        fingerprint,
        playtimeMs: snapshot.playtimeMs ?? 0,
      }
      getAutosaveController().markManualSaveBaseline({ fingerprint })
    },
    [getAutosaveController]
  )

  const handleRestoreCloudSave = useCallback(
    (saveDocument) => {
      const current = latestStateRef.current
      const reconstructed = reconstructGameStateFromCloudSave(saveDocument, {
        previousRunId: current?.runId || 0,
      })

      // Never disrupt or partially mutate the active session if reconstruction fails
      if (!reconstructed.ok) {
        return reconstructed
      }

      const { gameState: restoredState, playtimeMs } = reconstructed.data

      cancelActiveLevelTransition()
      clearArrivalSafetyTimeout()
      pendingLevelAutosaveRef.current = null
      viewportEngineRef.current?.cancelSpawnSequence?.({ forceNotify: false })
      completedActionRunIdRef.current = null
      arrivalEntryPathRef.current = ARRIVAL_ENTRY_PATHS.FRESH_GAME
      setArrivalEntryPath(ARRIVAL_ENTRY_PATHS.FRESH_GAME)
      if (arrivalStateRef.current.active) {
        updateArrivalState((prev) => cancelArrivalSequenceState(prev))
      }

      const restoredFingerprint = createGameplayProgressFingerprint(restoredState)
      savedBaselineRef.current = {
        fingerprint: restoredFingerprint,
        playtimeMs,
      }
      getAutosaveController().markRestoredSaveBaseline({
        fingerprint: restoredFingerprint,
      })
      setRestoredRunInitialElapsedMs(playtimeMs)
      setIsRestoredSession(true)
      setPendingVictoryActionRunId(null)
      setVictorySummary(null)
      pauseAmbienceRef.current?.stopImmediate()
      setIsPauseOpen(false)
      setIsSettingsOpen(false)
      setIsDiagnosticsOpen(false)
      setDevBrightnessOverride(false)
      setIsExtractionActive(false)
      setIsSpawnIntroActive(false)
      setSpawnIntroStage('IDLE')
      setViewportError(null)
      setInitialStartView('menu')
      syncSandboxUrlParam(false)

      dispatch(createRestoreCloudSaveAction(restoredState))
      viewportEngineRef.current?.forceHolsterWeapon?.('cloud_restore')
      viewportEngineRef.current?.setFlareAmmo?.(
        restoredState.flareAmmo,
        restoredState.maxFlareAmmo,
        {
          chamberLoaded: restoredState.chamberLoaded,
          cancelReload: true,
        }
      )

      if (!isPlaying) {
        if (!hasInjectedAudioContext) {
          unlockSharedAudioContextSync()
        }
        gameLaunchStateRef.current = 'transitioning'
        setGameLaunchState('transitioning')
        setIsMazeReady(false)
      }

      return { ok: true }
    },
    [
      isPlaying,
      hasInjectedAudioContext,
      cancelActiveLevelTransition,
      clearArrivalSafetyTimeout,
      updateArrivalState,
      getAutosaveController,
    ]
  )

  // Keep live autosave gate ref synchronized for safe eligibility checks
  useEffect(() => {
    liveAutosaveGateRef.current = {
      isPlaying,
      gameLaunchState,
      isArrivalLocked,
      isLevelTransitionActive,
      isSpawnIntroActive,
      isExtractionActive,
      viewportError,
      isAnyModalOpen,
      autosaveEnabled,
    }
  }, [
    isPlaying,
    gameLaunchState,
    isArrivalLocked,
    isLevelTransitionActive,
    isSpawnIntroActive,
    isExtractionActive,
    viewportError,
    isAnyModalOpen,
    autosaveEnabled,
  ])

  const checkLiveAutosaveEligibility = useCallback(() => {
    const gate = liveAutosaveGateRef.current
    if (gate.isAnyModalOpen) {
      return false
    }
    return isGameplayStateEligibleForAutosave({
      isPlaying: gate.isPlaying,
      gameLaunchState: gate.gameLaunchState,
      gameState: latestStateRef.current,
      isArrivalLocked: gate.isArrivalLocked,
      isLevelTransitionActive: gate.isLevelTransitionActive,
      isSpawnIntroActive: gate.isSpawnIntroActive,
      isExtractionActive: gate.isExtractionActive,
      viewportError: gate.viewportError,
    })
  }, [])

  // Sync account switches / sign-out to clear account-specific autosave state & cancel stale writes.
  // Clear savedBaselineRef when the authenticated UID genuinely changes (e.g. guest signing into
  // an existing email account or signing out), while preserving savedBaselineRef when the UID stays
  // identical (e.g. guest-to-account upgrade via linkWithCredential).
  // When switching to a different account mid-run while gameplay is active, enable existing-autosave
  // collision protection so the newly signed-in account's existing cloud Autosave is never silently
  // overwritten by the active run.
  useEffect(() => {
    const previousUid = prevAuthUserIdRef.current
    const currentUid = auth.userId || null
    const didUidChange = previousUid !== currentUid
    if (didUidChange) {
      savedBaselineRef.current = null
      prevAuthUserIdRef.current = currentUid
    }
    getAutosaveController().syncAccount(currentUid, {
      protectExistingAutosave: Boolean(
        didUidChange && gameLaunchStateRef.current !== 'start' && currentUid
      ),
    })
  }, [auth.userId, getAutosaveController])

  // Sync local Autosave setting toggle without triggering writes when disabled
  useEffect(() => {
    const wasEnabled = prevAutosaveEnabledRef.current
    prevAutosaveEnabledRef.current = autosaveEnabled
    getAutosaveController().setEnabled(autosaveEnabled, {
      announceDisabled: wasEnabled && !autosaveEnabled && isPlaying,
    })
  }, [autosaveEnabled, isPlaying, getAutosaveController])

  // Primary Checkpoint Trigger: fire autosave strictly ONCE after a level transition completes
  // and the newly generated level is initialized, mounted, and stable.
  useEffect(() => {
    const pending = pendingLevelAutosaveRef.current
    if (!pending) {
      return undefined
    }

    const isStableForTarget =
      !isAnyModalOpen &&
      isGameplayStateEligibleForAutosave({
        isPlaying,
        gameLaunchState,
        gameState: state,
        isArrivalLocked,
        isLevelTransitionActive,
        isSpawnIntroActive,
        isExtractionActive,
        viewportError,
      }) &&
      Number(state.currentLevel) === Number(pending.toLevel) &&
      Number(state.maze?.level) === Number(pending.toLevel)

    if (!isStableForTarget) {
      return undefined
    }

    // Never attempt cloud autosaves when autosave is disabled or Firebase is not configured.
    if (!autosaveEnabled || !auth.isConfigured) {
      pendingLevelAutosaveRef.current = null
      return undefined
    }

    // If Firebase Auth is still resolving initial session state, wait without consuming the checkpoint.
    if (auth.loading) {
      return undefined
    }

    // Unauthenticated / local-only guest sessions must not attempt cloud writes or trigger failure banners.
    // Retain the pending ref for the current level in case the player signs in while still on this level.
    if (!auth.userId) {
      return undefined
    }

    // Consume pending transition immediately once an authenticated cloud write is dispatched
    pendingLevelAutosaveRef.current = null

    const checkpointKey = buildLevelTransitionCheckpointKey({
      transitionId: pending.transitionId,
      runId: state.runId,
      level: state.currentLevel,
      seed: state.seed,
    })

    void getAutosaveController().requestAutosave({
      trigger: AUTOSAVE_TRIGGERS.LEVEL_TRANSITION,
      checkpointKey,
      getSnapshot: getSaveSnapshot,
      checkEligibility: checkLiveAutosaveEligibility,
      hasUnsavedChanges: true,
      enabledOverride: autosaveEnabled,
    })

    return undefined
  }, [
    isPlaying,
    gameLaunchState,
    isAnyModalOpen,
    isArrivalLocked,
    isLevelTransitionActive,
    isSpawnIntroActive,
    isExtractionActive,
    viewportError,
    state,
    autosaveEnabled,
    auth.isConfigured,
    auth.loading,
    auth.userId,
    getAutosaveController,
    getSaveSnapshot,
    checkLiveAutosaveEligibility,
  ])

  // Secondary Safety Checkpoint: periodic autosave no more frequently than once every 60s
  // while actively playing a standard level with unsaved progress or an unconfirmed transition
  // checkpoint awaiting retry (zero Firestore polling).
  useEffect(() => {
    if (
      typeof window === 'undefined' ||
      !isPlaying ||
      gameLaunchState !== 'playing' ||
      !autosaveEnabled ||
      state.isSandbox ||
      state.hasWon ||
      state.isGameOver ||
      isAnyModalOpen ||
      isArrivalLocked ||
      isExtractionActive ||
      viewportError ||
      !auth.isConfigured ||
      auth.loading ||
      !auth.userId
    ) {
      return undefined
    }

    const attemptPeriodicOrRetryAutosave = () => {
      if (
        typeof document !== 'undefined' &&
        (document.hidden || document.visibilityState === 'hidden')
      ) {
        return
      }
      if (!checkLiveAutosaveEligibility()) {
        return
      }
      const controller = getAutosaveController()
      const hasPendingCheckpointRetry =
        typeof controller.hasUnconfirmedCheckpoint === 'function' &&
        controller.hasUnconfirmedCheckpoint()
      if (!hasUnsavedProgress() && !hasPendingCheckpointRetry) {
        return
      }
      void controller.requestAutosave({
        trigger: AUTOSAVE_TRIGGERS.PERIODIC,
        getSnapshot: getSaveSnapshot,
        checkEligibility: checkLiveAutosaveEligibility,
        hasUnsavedChanges: true,
        enabledOverride: liveAutosaveGateRef.current.autosaveEnabled,
      })
    }

    const intervalId = window.setInterval(attemptPeriodicOrRetryAutosave, 15_000)

    const handleWindowOnline = () => {
      const controller = getAutosaveController()
      if (
        typeof controller.hasUnconfirmedCheckpoint === 'function' &&
        controller.hasUnconfirmedCheckpoint()
      ) {
        attemptPeriodicOrRetryAutosave()
      }
    }

    window.addEventListener('online', handleWindowOnline)

    return () => {
      window.clearInterval(intervalId)
      window.removeEventListener('online', handleWindowOnline)
    }
  }, [
    isPlaying,
    gameLaunchState,
    autosaveEnabled,
    state.isSandbox,
    state.hasWon,
    state.isGameOver,
    isAnyModalOpen,
    isArrivalLocked,
    isExtractionActive,
    viewportError,
    auth.isConfigured,
    auth.loading,
    auth.userId,
    checkLiveAutosaveEligibility,
    hasUnsavedProgress,
    getAutosaveController,
    getSaveSnapshot,
  ])

  const handleStartTransitionComplete = useCallback(() => {
    startAmbienceRef.current?.stopImmediate()
    if (typeof requestAnimationFrame !== 'function') {
      viewportEngineRef.current?.cancelSpawnSequence?.({ forceNotify: false })
      setIsSpawnIntroActive(false)
      setSpawnIntroStage('IDLE')
    }
    setGameLaunchState((prev) => (prev === 'transitioning' ? 'playing' : prev))
  }, [])

  const handleAudioSettingChange = useCallback(
    (category, value) => {
      let canonicalKey = category
      let canonicalValue = value
      if (category === 'masterVolume') {
        canonicalKey = 'master'
        canonicalValue = value / 100
      } else if (category === 'ambienceVolume') {
        canonicalKey = 'ambience'
        canonicalValue = value / 100
      } else if (category === 'effectsVolume') {
        canonicalKey = 'effects'
        canonicalValue = value / 100
      } else if (category === 'musicVolume') {
        canonicalKey = 'music'
        canonicalValue = value / 100
      }

      const prev = latestSettingsRef.current
      const canonical = sanitizeAllSettings({
        ...prev,
        audio: {
          ...prev.audio,
          [canonicalKey]: canonicalValue,
        },
      })
      latestSettingsRef.current = canonical
      saveAllSettings(canonical)
      setSettings(canonical)
      recordUserSettingsChange(canonical, {
        category: 'audio',
        key: canonicalKey,
      })
    },
    [recordUserSettingsChange]
  )

  const handleControlSettingChange = useCallback(
    (key, value) => {
      let canonicalKey = key
      let canonicalValue = value
      if (key === 'mouseSensitivity') {
        canonicalValue =
          typeof value === 'number' && value > 1
            ? (value / 100) * BASE_MOUSE_SENSITIVITY
            : value
      } else if (key === 'touchLookSensitivity') {
        canonicalValue = typeof value === 'number' && value > 10 ? value / 100 : value
      } else if (key === 'touchControlsMode') {
        canonicalKey = 'touchControls'
      }

      const prev = latestSettingsRef.current
      const canonical = sanitizeAllSettings({
        ...prev,
        controls: {
          ...prev.controls,
          [canonicalKey]: canonicalValue,
        },
      })
      latestSettingsRef.current = canonical
      saveAllSettings(canonical)
      setSettings(canonical)
      recordUserSettingsChange(canonical, {
        category: 'controls',
        key: canonicalKey,
      })
    },
    [recordUserSettingsChange]
  )

  const handleGraphicsSettingChange = useCallback(
    (key, value) => {
      const prev = latestSettingsRef.current
      const canonical = sanitizeAllSettings({
        ...prev,
        graphics: {
          ...prev.graphics,
          [key]: value,
        },
      })
      latestSettingsRef.current = canonical
      saveAllSettings(canonical)
      setSettings(canonical)
      recordUserSettingsChange(canonical, {
        category: 'graphics',
        key,
      })
    },
    [recordUserSettingsChange]
  )

  const handleGameplaySettingChange = useCallback(
    (key, value) => {
      let canonicalKey = key
      if (key === 'visualScares') {
        canonicalKey = 'visualScaresEnabled'
      } else if (key === 'intensity') {
        canonicalKey = 'scareIntensity'
      }

      const prev = latestSettingsRef.current
      const canonical = sanitizeAllSettings({
        ...prev,
        gameplay: {
          ...prev.gameplay,
          [canonicalKey]: value,
        },
      })
      latestSettingsRef.current = canonical
      saveAllSettings(canonical)
      setSettings(canonical)
      recordUserSettingsChange(canonical, {
        category: 'gameplay',
        key: canonicalKey,
      })
    },
    [recordUserSettingsChange]
  )

  const handleRestoreDefaults = useCallback(() => {
    const fresh = resetAllSettings()
    latestSettingsRef.current = fresh.settings
    setSettings(fresh.settings)
    recordUserSettingsChange(fresh.settings, { type: 'reset' })
  }, [recordUserSettingsChange])

  const handlePlayerCellChange = useCallback((cell, meta) => {
    if (levelTransitionRef.current.active || arrivalLockedRef.current) return
    dispatch({
      type: 'SYNC_PLAYER_CELL',
      position: cell,
      battery: meta?.battery,
      maxBattery: meta?.maxBattery,
      skipCollectibles: Boolean(meta?.skipCollectibles),
    })
  }, [])

  const handleCollectItem = useCallback((item, meta) => {
    if (levelTransitionRef.current.active || arrivalLockedRef.current) return
    if (!item) return
    if (item.type === 'resonance_keycard' || item.collectibleKind === 'keycard') {
      dispatch({
        type: 'COLLECT_KEYCARD',
        keycardId: item.id,
        position: { row: item.row, col: item.col },
      })
      return
    }
    dispatch({
      type: 'COLLECT_ITEM',
      itemId: item.id,
      position: { row: item.row, col: item.col },
      battery: meta?.battery,
      maxBattery: meta?.maxBattery,
    })
  }, [])

  const handleCollectKeycard = useCallback((keycard) => {
    if (levelTransitionRef.current.active || arrivalLockedRef.current) return
    if (!keycard) return
    dispatch({
      type: 'COLLECT_KEYCARD',
      keycardId: keycard.id,
      position: { row: keycard.row, col: keycard.col },
    })
  }, [])

  const handleActivateAbility = useCallback((abilityType) => {
    if (levelTransitionRef.current.active || arrivalLockedRef.current) return
    if (abilityType === COLLECTIBLE_TYPES.PHANTOM_VEIL) {
      dispatch({ type: 'ACTIVATE_PHANTOM_VEIL' })
    } else if (abilityType === COLLECTIBLE_TYPES.TIME_FRAGMENT) {
      dispatch({ type: 'ACTIVATE_TIME_FRAGMENT' })
    } else if (abilityType === COLLECTIBLE_TYPES.WATCHERS_EYE) {
      dispatch({ type: 'ACTIVATE_WATCHERS_EYE' })
    } else if (abilityType === COLLECTIBLE_TYPES.ECHO_PULSE) {
      dispatch({ type: 'ACTIVATE_ECHO_PULSE' })
    }
  }, [])

  const handleFireFlareSync = useCallback((payload) => {
    if (levelTransitionRef.current.active || arrivalLockedRef.current) return
    if (payload?.type === FLARE_FEEDBACK_TYPES.FIRED) {
      dispatch({
        type: 'FIRE_FLARE',
        shotId: payload.shotId ?? null,
      })
      return
    }
    if (
      payload?.type === FLARE_FEEDBACK_TYPES.RELOAD_COMMITTED ||
      payload?.type === FLARE_FEEDBACK_TYPES.RELOAD_COMPLETED
    ) {
      dispatch({
        type: 'SYNC_FLARE_AMMO',
        flareAmmo: payload.flareAmmo,
        maxFlareAmmo: payload.maxFlareAmmo,
        chamberLoaded: Boolean(payload.chamberLoaded),
      })
    }
  }, [])

  const handlePlayerDamage = useCallback((damagePayload) => {
    if (levelTransitionRef.current.active || arrivalLockedRef.current) return
    const damage = Number(damagePayload?.damage) || 10
    dispatch({ type: 'DAMAGE_PLAYER', damage, enemyId: damagePayload?.enemyId || null })
  }, [])

  const handleEngineGameOver = useCallback(() => {
    if (levelTransitionRef.current.active || arrivalLockedRef.current) return
    dispatch({ type: 'DAMAGE_PLAYER', damage: 999 })
  }, [])

  const handleToggleCameraMode = useCallback(() => {
    const prev = latestSettingsRef.current
    const nextMode =
      prev.gameplay.cameraMode === CAMERA_MODES.FIRST_PERSON
        ? CAMERA_MODES.THIRD_PERSON
        : CAMERA_MODES.FIRST_PERSON
    const canonical = sanitizeAllSettings({
      ...prev,
      gameplay: {
        ...prev.gameplay,
        cameraMode: nextMode,
      },
    })
    latestSettingsRef.current = canonical
    saveAllSettings(canonical)
    setSettings(canonical)
    recordUserSettingsChange(canonical, {
      category: 'gameplay',
      key: 'cameraMode',
    })
  }, [recordUserSettingsChange])

  const handleSpawnSequenceChange = useCallback((active, detail) => {
    const nextActive = Boolean(active)
    setIsSpawnIntroActive(nextActive)
    setSpawnIntroStage(nextActive ? detail?.stage || 'ELEVATOR_DESCEND' : 'IDLE')
    if (nextActive) {
      setIsPauseOpen(false)
      setIsSettingsOpen(false)
    }
  }, [])

  const handleExtractionSequenceChange = useCallback((active) => {
    setIsExtractionActive(Boolean(active))
  }, [])

  const handleExtractionComplete = useCallback(() => {
    if (levelTransitionRef.current.active || arrivalLockedRef.current) return
    setIsPauseOpen(false)
    setIsSettingsOpen(false)
    setIsExtractionActive(false)
    const elapsedMs = typeof getElapsedMs === 'function' ? getElapsedMs() : 0
    dispatch({ type: 'COMPLETE_EXIT_EXTRACTION', completionTimeMs: elapsedMs })
  }, [getElapsedMs])

  const horrorConfig = useMemo(
    () => ({
      intensity: settings.gameplay.scareIntensity,
      visualScaresEnabled: settings.gameplay.visualScaresEnabled,
      reducedMotion: settings.gameplay.reducedMotion,
    }),
    [
      settings.gameplay.scareIntensity,
      settings.gameplay.visualScaresEnabled,
      settings.gameplay.reducedMotion,
    ]
  )

  const audioVolumesConfig = useMemo(
    () => ({
      master: settings.audio.master,
      ambience: settings.audio.ambience,
      effects: settings.audio.effects,
      music: settings.audio.music,
      muted: settings.audio.muted,
    }),
    [
      settings.audio.master,
      settings.audio.ambience,
      settings.audio.effects,
      settings.audio.music,
      settings.audio.muted,
    ]
  )

  const audioConfig = useMemo(
    () => ({
      ...(hasInjectedAudioContext
        ? {}
        : {
            createAudioContext: getOrCreateSharedAudioContext,
            ownsContext: false,
          }),
      ...(viewportEngineConfig?.audio || {}),
      volumes: audioVolumesConfig,
      spatialAudio: settings.audio.spatialAudio,
      footstepEchoes: settings.audio.footstepEchoes,
      subtitles: settings.audio.subtitles,
    }),
    [
      hasInjectedAudioContext,
      viewportEngineConfig?.audio,
      audioVolumesConfig,
      settings.audio.spatialAudio,
      settings.audio.footstepEchoes,
      settings.audio.subtitles,
    ]
  )

  const cameraConfig = useMemo(
    () => ({
      ...(viewportEngineConfig?.camera || {}),
      mode: settings.gameplay.cameraMode,
      thirdPersonMode: settings.gameplay.thirdPersonCameraMode,
      fov: settings.gameplay.fieldOfView,
      cameraShake: settings.gameplay.cameraShake,
      sensitivity: settings.controls.mouseSensitivity,
      invertY: settings.controls.invertY,
    }),
    [
      viewportEngineConfig?.camera,
      settings.gameplay.cameraMode,
      settings.gameplay.thirdPersonCameraMode,
      settings.gameplay.fieldOfView,
      settings.gameplay.cameraShake,
      settings.controls.mouseSensitivity,
      settings.controls.invertY,
    ]
  )

  const horrorDirectorConfig = useMemo(
    () => ({
      ...(viewportEngineConfig?.horrorDirector || {}),
      intensity: horrorConfig.intensity,
      visualScaresEnabled: horrorConfig.visualScaresEnabled,
      reducedMotion: horrorConfig.reducedMotion,
    }),
    [viewportEngineConfig?.horrorDirector, horrorConfig]
  )

  const activeSandboxPayload = useMemo(
    () =>
      state.isSandbox
        ? (state.sandboxPayload ||
            (state.sandboxConfig
              ? { isSandbox: true, mode: 'sandbox', config: state.sandboxConfig }
              : null))
        : null,
    [state.isSandbox, state.sandboxPayload, state.sandboxConfig]
  )

  const engineConfig = useMemo(
    () => ({
      ...(viewportEngineConfig || {}),
      skipSpawnSequence:
        viewportEngineConfig?.skipSpawnSequence ??
        (isRestoredSession ||
          (Boolean(initialPlaying) && typeof requestAnimationFrame !== 'function')),
      fov: settings.gameplay.fieldOfView,
      cameraShake: settings.gameplay.cameraShake,
      mouseSensitivity: settings.controls.mouseSensitivity,
      touchLookSensitivity: settings.controls.touchLookSensitivity,
      invertY: settings.controls.invertY,
      touchControls: settings.controls.touchControls,
      touchHaptics: settings.controls.touchHaptics,
      keyBindings: settings.controls.keyBindings,
      wayfinderGuide: settings.gameplay.wayfinderGuide,
      graphics: settings.graphics,
      camera: cameraConfig,
      audio: audioConfig,
      horrorDirector: horrorDirectorConfig,
      sandbox: viewportEngineConfig?.sandbox ?? activeSandboxPayload,
    }),
    [
      initialPlaying,
      isRestoredSession,
      viewportEngineConfig,
      settings.gameplay.fieldOfView,
      settings.gameplay.cameraShake,
      settings.gameplay.wayfinderGuide,
      settings.controls.mouseSensitivity,
      settings.controls.touchLookSensitivity,
      settings.controls.invertY,
      settings.controls.touchControls,
      settings.controls.touchHaptics,
      settings.controls.keyBindings,
      settings.graphics,
      cameraConfig,
      audioConfig,
      horrorDirectorConfig,
      activeSandboxPayload,
    ]
  )

  const modalAudioSettings = useMemo(
    () => ({
      masterVolume: Math.round(settings.audio.master * 100),
      ambienceVolume: Math.round(settings.audio.ambience * 100),
      effectsVolume: Math.round(settings.audio.effects * 100),
      musicVolume: Math.round(settings.audio.music * 100),
      muted: settings.audio.muted,
      spatialAudio: settings.audio.spatialAudio,
      footstepEchoes: settings.audio.footstepEchoes,
      subtitles: settings.audio.subtitles,
    }),
    [settings.audio]
  )

  const modalControlSettings = useMemo(
    () => ({
      mouseSensitivity: Math.round(
        (settings.controls.mouseSensitivity / BASE_MOUSE_SENSITIVITY) * 100
      ),
      touchLookSensitivity: Math.round(settings.controls.touchLookSensitivity * 100),
      invertY: settings.controls.invertY,
      touchControlsMode: settings.controls.touchControls,
      touchHaptics: settings.controls.touchHaptics,
      keyBindings: settings.controls.keyBindings,
    }),
    [settings.controls]
  )

  const modalGameplaySettings = useMemo(
    () => ({
      thirdPersonCameraMode: settings.gameplay.thirdPersonCameraMode,
      fieldOfView: settings.gameplay.fieldOfView,
      cameraShake: settings.gameplay.cameraShake,
      scareIntensity: settings.gameplay.scareIntensity,
      visualScares: settings.gameplay.visualScaresEnabled,
      reducedMotion: settings.gameplay.reducedMotion,
      wayfinderGuide: settings.gameplay.wayfinderGuide,
      autosaveEnabled: settings.gameplay.autosaveEnabled !== false,
    }),
    [settings.gameplay]
  )

  const activeVictorySummary = resolveVictorySummary(
    victorySummary,
    state.runId,
    state.hasWon,
    state.lastLevelScoreSummary
  )
  const hudScore = resolveAuthoritativeHudScore({
    state,
    victorySummary: activeVictorySummary,
  })
  const victoryModalViewModel = resolveVictoryModalViewModel({
    isPlaying,
    state,
    victorySummary: activeVictorySummary,
    formattedTime: getFormattedTime(),
    isLevelTransitioning: isLevelTransitionActive || isArrivalLocked,
  })
  const isVictoryActionPending =
    pendingVictoryActionRunId === state.runId ||
    isLevelTransitionActive ||
    isArrivalLocked

  const levelTransitionMeta = useMemo(
    () => ({
      fromLevel: levelTransition.fromLevel,
      toLevel: levelTransition.toLevel,
      travelDurationSec: effectiveTransitionTimings.travelMinDurationMs / 1000,
      travelDurationMs: effectiveTransitionTimings.travelMinDurationMs,
      cancelled: Boolean(levelTransition.error),
    }),
    [
      levelTransition.fromLevel,
      levelTransition.toLevel,
      levelTransition.error,
      effectiveTransitionTimings.travelMinDurationMs,
    ]
  )
  const activeGameOverSummary = useMemo(() => {
    if (!state.isGameOver || state.hasWon) {
      return null
    }
    return buildGameOverSummary({
      runId: state.runId,
      currentLevel: state.currentLevel,
      shardsCollected: state.shardsCollected,
      totalShards: state.totalShards,
      shardBonus: state.shardBonus,
      nonShardCollectiblesCollected: state.nonShardCollectiblesCollected,
      collectibleBonus: state.collectibleBonus,
      keysCollected: state.keysCollected,
      totalKeys: state.totalKeys,
      objectivesEnabled: state.objectivesEnabled,
      cumulativeScore: state.cumulativeScore,
      levelBaseCumulativeScore: state.levelBaseCumulativeScore,
    })
  }, [
    state.isGameOver,
    state.hasWon,
    state.runId,
    state.currentLevel,
    state.shardsCollected,
    state.totalShards,
    state.shardBonus,
    state.nonShardCollectiblesCollected,
    state.collectibleBonus,
    state.keysCollected,
    state.totalKeys,
    state.objectivesEnabled,
    state.cumulativeScore,
    state.levelBaseCumulativeScore,
  ])

  return (
    <GameShell
      layout="viewport"
      highContrast={Boolean(settings.graphics.highContrast)}
      reducedMotion={Boolean(horrorConfig.reducedMotion)}
    >
      <main className="gameplay-stage">
        {isPlaying ? (
          <div className="maze-arena">
            {viewportError ? (
              <div className="maze-fallback-notice" role="alert">
                <span>
                  Unable to initialize 3D WebGL viewport:{' '}
                  {viewportError?.message || 'Graphics context unavailable.'}
                </span>
                <div className="maze-fallback-notice__actions">
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={() => setViewportError(null)}
                  >
                    Retry
                  </Button>
                </div>
              </div>
            ) : (
              <LazyChunkBoundary
                resetKey={state.runId}
                onError={() => {
                  gameLaunchStateRef.current = 'playing'
                  setGameLaunchState('playing')
                }}
                fallbackRender={({ error, retry }) => (
                  <div className="maze-fallback-notice" role="alert">
                    <span>
                      Unable to load 3D viewport module:{' '}
                      {error?.message || 'Chunk request failed.'}
                    </span>
                    <div className="maze-fallback-notice__actions">
                      <Button variant="primary" size="sm" onClick={retry}>
                        Retry
                      </Button>
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={handleReturnToMainMenu}
                      >
                        Main Menu
                      </Button>
                    </div>
                  </div>
                )}
              >
                <Suspense fallback={<div className="maze-viewport-3d" aria-busy="true" />}>
                  <MazeViewport3D
                    maze={state.maze}
                    currentLevel={state.currentLevel}
                    score={hudScore}
                    cumulativeScore={state.cumulativeScore}
                    runId={state.runId}
                    playerCell={state.playerPos}
                    items={state.items}
                    keycards={state.keycards}
                    keysCollected={state.keysCollected}
                    totalKeys={state.totalKeys}
                    isExitLocked={state.isExitLocked}
                    objectivesEnabled={state.objectivesEnabled}
                    echoPath={state.echoPath}
                    inventory={state.inventory}
                    activeEffects={state.activeEffects}
                    lastEvent={state.lastEvent}
                    hasWon={state.hasWon}
                    controlsEnabled={controlsEnabled}
                    health={state.health}
                    maxHealth={state.maxHealth}
                    battery={state.battery}
                    flareAmmo={state.flareAmmo}
                    maxFlareAmmo={state.maxFlareAmmo}
                    flareChamberLoaded={state.chamberLoaded}
                    restoredIncapacitatedEnemies={state.restoredIncapacitatedEnemies}
                    isGameOver={state.isGameOver}
                    audioPaused={audioPaused}
                    cameraMode={settings.gameplay.cameraMode}
                    thirdPersonCameraMode={settings.gameplay.thirdPersonCameraMode}
                    engineConfig={engineConfig}
                    onPlayerCellChange={handlePlayerCellChange}
                    onCollectItem={handleCollectItem}
                    onCollectKeycard={handleCollectKeycard}
                    onActivateAbility={handleActivateAbility}
                    onFlareStateChange={handleFireFlareSync}
                    onPlayerDamage={handlePlayerDamage}
                    onGameOver={handleEngineGameOver}
                    onToggleCameraMode={handleToggleCameraMode}
                    onSpawnSequenceChange={handleSpawnSequenceChange}
                    onExtractionSequenceChange={handleExtractionSequenceChange}
                    onExtractionComplete={handleExtractionComplete}
                    onViewportReady={handleViewportReady}
                    onViewportError={setViewportError}
                    isTransitioning={gameLaunchState === 'transitioning'}
                    isLevelTransitioning={isLevelTransitionActive}
                    levelTransitionPhase={levelTransition.phase}
                    levelTransitionMeta={levelTransitionMeta}
                    onLevelSceneReady={handleLevelSceneReady}
                    isArrivalActive={isArrivalLocked}
                    arrivalPhase={resolvedArrivalPhase}
                    arrivalEntryPath={resolvedArrivalEntryPath}
                    arrivalDoorProgress={resolvedArrivalDoorProgress}
                    reducedMotion={Boolean(horrorConfig.reducedMotion)}
                    sandboxConfig={state.isSandbox ? (state.sandboxConfig || sandboxConfig) : null}
                    canUseDevBrightness={canUseDevBrightness}
                    devBrightnessOverride={activeDevBrightness}
                    onToggleDevBrightness={
                      canUseDevBrightness ? handleToggleDevBrightness : null
                    }
                    onDiagnosticsOpenChange={
                      state.isSandbox ? setIsDiagnosticsOpen : null
                    }
                    onRestartSameSeed={
                      developerAccess && state.isSandbox ? handleRestartSandboxSameSeed : null
                    }
                    onRestartNewSeed={
                      developerAccess && state.isSandbox ? handleRestartSandboxNewSeed : null
                    }
                    onOpenManualEditor={
                      developerAccess && state.isSandbox ? handleOpenManualEditorFromSandbox : null
                    }
                    onReturnToSandbox={
                      developerAccess && state.isSandbox ? handleReturnToSandboxConfig : null
                    }
                    topRightSlot={
                      !state.isSandbox ? (
                        <AutosaveStatusIndicator statusState={autosaveStatus} />
                      ) : null
                    }
                  />
                </Suspense>
              </LazyChunkBoundary>
            )}
            {viewportError && !state.isSandbox ? (
              <AutosaveStatusIndicator statusState={autosaveStatus} />
            ) : null}
          </div>
        ) : (
          <StartScreen
            key={initialStartView}
            onStartGame={handleStartGame}
            onRestoreCloudSave={handleRestoreCloudSave}
            audioSettings={modalAudioSettings}
            onAudioSettingChange={handleAudioSettingChange}
            controlSettings={modalControlSettings}
            onControlSettingChange={handleControlSettingChange}
            graphicsSettings={settings.graphics}
            onGraphicsSettingChange={handleGraphicsSettingChange}
            gameplaySettings={modalGameplaySettings}
            onGameplaySettingChange={handleGameplaySettingChange}
            onRestoreDefaults={handleRestoreDefaults}
            initialView={initialStartView}
            developerAccess={developerAccess}
            onDeveloperUnlocked={() => setDeveloperAccess(true)}
            sandboxConfig={sandboxConfig}
            onSandboxConfigChange={handleSandboxConfigChange}
            onResetSandboxConfig={handleResetSandboxConfig}
            onStartSandboxTest={handleStartSandboxTest}
            onSandboxViewChange={handleSandboxViewChange}
            initialShowManualEditor={manualEditorRequest.open}
            initialFocusCoord={manualEditorRequest.focusCoord}
            initialManualPreviewSeed={manualEditorRequest.seed}
            onConsumeManualFocus={handleConsumeManualFocus}
          />
        )}
      </main>

      <StartTransitionOverlay
        isOpen={gameLaunchState === 'transitioning'}
        isMazeReady={isMazeReady}
        reducedMotion={Boolean(horrorConfig.reducedMotion)}
        minDurationMs={effectiveArrivalConfig.startOverlayMinMs}
        onComplete={handleStartTransitionComplete}
      />

      <ElevatorTransitionOverlay
        transitionState={isPlaying ? levelTransition : null}
        reducedMotion={Boolean(horrorConfig.reducedMotion)}
      />

      {isPlaying ? (
        <LazyChunkBoundary
          resetKey={isPauseOpen ? 'open' : 'closed'}
          fallbackRender={({ retry }) =>
            isPauseOpen ? (
              <div
                className="lv-start-screen lv-start-screen--pause"
                role="dialog"
                aria-label="Pause menu fallback"
              >
                <div className="lv-start-container">
                  <div className="lv-start-header">
                    <h1 className="lv-start-title">GAME PAUSED</h1>
                    <p className="lv-start-subtitle">
                      Unable to load pause menu module.
                    </p>
                  </div>
                  <div className="lv-start-actions">
                    <Button variant="primary" size="lg" fullWidth onClick={retry}>
                      Retry Pause Menu
                    </Button>
                    <Button
                      variant="secondary"
                      size="lg"
                      fullWidth
                      onClick={handleReturnToMainMenu}
                    >
                      Main Menu
                    </Button>
                    <Button
                      variant="secondary"
                      size="lg"
                      fullWidth
                      onClick={() => {
                        pauseAmbienceRef.current?.stopImmediate()
                        setIsPauseOpen(false)
                      }}
                    >
                      Resume
                    </Button>
                  </div>
                </div>
              </div>
            ) : null
          }
        >
          <Suspense fallback={null}>
            <PauseScreen
              key={isPauseOpen ? 'open' : 'closed'}
              isOpen={
                isPlaying &&
                isPauseOpen &&
                !state.hasWon &&
                !state.isGameOver &&
                !isArrivalLocked
              }
              maze={state.maze}
              shardsCollected={state.shardsCollected}
              totalShards={state.totalShards}
              shardBonus={state.shardBonus}
              keysCollected={state.keysCollected}
              totalKeys={state.totalKeys}
              isExitLocked={state.isExitLocked}
              objectivesEnabled={state.objectivesEnabled}
              inventory={state.inventory}
              activeEffects={state.activeEffects}
              keyBindings={settings.controls.keyBindings}
              onResume={() => {
                pauseAmbienceRef.current?.stopImmediate()
                setIsPauseOpen(false)
              }}
              onRestart={handleRestartRun}
              isSandbox={Boolean(state.isSandbox)}
              onRestartNewSeed={
                developerAccess && state.isSandbox ? handleRestartSandboxNewSeed : null
              }
              onReturnToSandbox={
                developerAccess && state.isSandbox ? handleReturnToSandboxConfig : null
              }
              onMainMenu={handleReturnToMainMenu}
              getSaveSnapshot={getSaveSnapshot}
              hasUnsavedProgress={hasUnsavedProgress}
              onManualSaveConfirmed={handleManualSaveConfirmed}
              onRestoreCloudSave={handleRestoreCloudSave}
              audioSettings={modalAudioSettings}
              onAudioSettingChange={handleAudioSettingChange}
              controlSettings={modalControlSettings}
              onControlSettingChange={handleControlSettingChange}
              graphicsSettings={settings.graphics}
              onGraphicsSettingChange={handleGraphicsSettingChange}
              gameplaySettings={modalGameplaySettings}
              onGameplaySettingChange={handleGameplaySettingChange}
              onRestoreDefaults={handleRestoreDefaults}
            />
          </Suspense>
        </LazyChunkBoundary>
      ) : null}

      <VictoryModal
        isOpen={victoryModalViewModel.isOpen}
        completedLevel={victoryModalViewModel.completedLevel}
        nextLevel={victoryModalViewModel.nextLevel}
        maze={state.maze}
        victorySummary={victoryModalViewModel.victorySummary}
        cumulativeScore={victoryModalViewModel.cumulativeScore}
        formattedTime={victoryModalViewModel.formattedTime}
        shardsCollected={victoryModalViewModel.shardsCollected}
        totalShards={victoryModalViewModel.totalShards}
        isActionPending={isVictoryActionPending}
        onNextLevel={handleNextLevel}
        onReplayLevel={handleReplayCompletedLevel}
        onMainMenu={handleReturnToMainMenu}
        isSandbox={Boolean(state.isSandbox)}
        onReturnToSandbox={
          developerAccess && state.isSandbox ? handleReturnToSandboxConfig : null
        }
      />

      <Modal
        isOpen={isPlaying && state.isGameOver && !state.hasWon && !isArrivalLocked}
        onClose={handleRestartRun}
        title="Claimed by the Dark"
        subtitle="Trapped in the abandoned underground facility, you fell to the darkness, hazards, and hostile threats."
        size="md"
        showCloseButton={false}
        closeOnBackdrop={false}
        closeOnEscape={false}
        footer={
          <div className="lv-sandbox-gameover-actions">
            <Button variant="primary" onClick={handleRestartRun}>
              {state.isSandbox ? 'Restart (Same Seed)' : 'Try Again'}
            </Button>
            {developerAccess && state.isSandbox ? (
              <Button
                variant="secondary"
                onClick={handleRestartSandboxNewSeed}
                data-testid="gameover-restart-new-seed-btn"
              >
                New Seed
              </Button>
            ) : null}
            {developerAccess && state.isSandbox ? (
              <Button
                variant="secondary"
                onClick={handleReturnToSandboxConfig}
                data-testid="gameover-return-sandbox-btn"
              >
                Return to Sandbox
              </Button>
            ) : null}
            <Button
              variant="ghost"
              onClick={handleReturnToMainMenu}
              data-testid="gameover-main-menu-btn"
            >
              Main Menu
            </Button>
          </div>
        }
      >
        <div className="maze-victory-stats">
          <div className="maze-victory-stat" data-testid="gameover-level-reached-card">
            <span className="maze-victory-stat__label">Level Reached</span>
            <span
              className="maze-victory-stat__value"
              data-testid="gameover-level-reached"
            >
              {`Level ${
                activeGameOverSummary
                  ? activeGameOverSummary.currentLevel
                  : Math.max(1, Math.floor(Number(state.currentLevel) || 1))
              }`}
            </span>
          </div>
          <div className="maze-victory-stat" data-testid="gameover-cumulative-score-card">
            <span className="maze-victory-stat__label">Cumulative Score</span>
            <span
              className="maze-victory-stat__value maze-victory-stat__value--accent"
              data-testid="gameover-cumulative-score"
            >
              {(activeGameOverSummary
                ? activeGameOverSummary.cumulativeScore
                : hudScore
              ).toLocaleString()}
            </span>
          </div>
          <div className="maze-victory-stat" data-testid="gameover-keycards-card">
            <span className="maze-victory-stat__label">Keycards Collected</span>
            <span
              className="maze-victory-stat__value"
              data-testid="gameover-keycards"
            >
              {activeGameOverSummary
                ? `${activeGameOverSummary.keysCollected} / ${activeGameOverSummary.totalKeys}`
                : `${state.keysCollected} / ${state.totalKeys}`}
            </span>
          </div>
          <div className="maze-victory-stat" data-testid="gameover-soul-shards-card">
            <span className="maze-victory-stat__label">Soul Shards</span>
            <span
              className="maze-victory-stat__value"
              data-testid="gameover-soul-shards"
            >
              {activeGameOverSummary
                ? `${activeGameOverSummary.shardsCollected} / ${activeGameOverSummary.totalShards}`
                : `${state.shardsCollected} / ${state.totalShards}`}
            </span>
          </div>
        </div>
      </Modal>
    </GameShell>
  )
}
