/**
 * Dedicated procedural psychological horror ambience controller for THE ABYSS start screen.
 *
 * Synthesizes an original, unsettling subterranean facility soundscape exclusively via the
 * Web Audio API (zero external audio files, zero network requests, zero new dependencies).
 *
 * Continuous Atmospheric Beds:
 *   Layer 1 — Industrial Drone & Transformer Hum (sub-bass weight + midrange harmonics for laptop speakers)
 *   Layer 2 — Underground Ventilation & Hollow Pipe Resonance (reuses createNoiseBuffer pink noise)
 *   Layer 3 — Unsettling Dissonant Tonal Bed (slowly breathing non-melodic clusters)
 *
 * Independently Scheduled Irregular Horror Events (two unsynchronized non-periodic channels):
 *   Channel A — Distant Industrial Horror Events:
 *     - Irregular metallic knocks & heavy distant impacts
 *     - Slow metal scraping & structural creaking
 *     - Distant machinery starting, straining & stopping
 *     - Hollow underground pipe & duct resonance surges
 *     - Low-mid structural groans
 *   Channel B — Psychological Horror Textures:
 *     - Subtle reversed atmospheric swells
 *     - Distant breath-like / whisper-like nonverbal formant textures (no intelligible speech)
 *     - Unsettling dissonant tonal shimmers
 *     - Brief eerie distant harmonic glints that emerge and vanish naturally
 *
 * Mastering & Small-Speaker Translation:
 *   All continuous layers, transient events, and dark corridor echo sends route through:
 *     sub-mud highpass (42 Hz) -> midrange laptop presence shelf (+4.5 dB @ 720 Hz)
 *     -> warm top-end lowpass (4200 Hz) -> master DynamicsCompressor -> fadeGain -> settingsGain -> destination
 *   Separating fadeGain and settingsGain guarantees live volume/mute updates never interrupt
 *   an active Start Game transition fade-out, and ensures mute/fade silence every layer & echo tail.
 */

import { createNoiseBuffer } from './audioSynthesis.js'
import {
  getOrCreateSharedAudioContext,
  getSharedAudioContext,
  resumeSharedAudioContext,
  suspendSharedAudioContext,
  unlockSharedAudioContextSync,
} from './sharedAudioContext.js'

export const BASE_START_AMBIENCE_GAIN = 0.78
export const DEFAULT_FADE_IN_SEC = 1.6
export const DEFAULT_FADE_OUT_SEC = 2.2
export const REDUCED_MOTION_FADE_OUT_SEC = 0.25

const MIN_SETTINGS_RAMP_TAU_SEC = 0.055
const ANTI_CLICK_STOP_SEC = 0.025

// Irregular scheduling ranges for Channel A (Industrial Events) and Channel B (Psychological Textures)
const INDUSTRIAL_FIRST_DELAY_MIN_MS = 3200
const INDUSTRIAL_FIRST_DELAY_MAX_MS = 7200
const INDUSTRIAL_NEXT_DELAY_MIN_MS = 7800
const INDUSTRIAL_NEXT_DELAY_MAX_MS = 16800

const PSYCH_FIRST_DELAY_MIN_MS = 6200
const PSYCH_FIRST_DELAY_MAX_MS = 11800
const PSYCH_NEXT_DELAY_MIN_MS = 10800
const PSYCH_NEXT_DELAY_MAX_MS = 21500

const MAX_CONCURRENT_EVENTS_TOTAL = 2
const MAX_CONCURRENT_EVENTS_PER_CHANNEL = 1

const INDUSTRIAL_EVENT_TYPES = [
  'metallic_knock',
  'metal_scrape',
  'machinery_cycle',
  'pipe_resonance',
  'structural_groan',
]

const PSYCH_EVENT_TYPES = [
  'reversed_swell',
  'breath_whisper',
  'dissonant_shimmer',
  'eerie_glint',
]

const START_LAUNCH_TRIGGER_SELECTOR =
  '[data-testid="start-game-btn"], [data-testid="sandbox-start-test-btn"]'

function clamp01(value, fallback = 0) {
  const numeric = Number(value)
  if (!Number.isFinite(numeric)) return fallback
  return Math.max(0, Math.min(1, numeric))
}

function randomBetween(min, max) {
  return min + Math.random() * (max - min)
}

function pickNonRepeating(list, lastValue) {
  if (!list.length) return null
  if (list.length === 1) return list[0]
  let chosen = list[Math.floor(Math.random() * list.length)]
  if (chosen === lastValue) {
    const idx = list.indexOf(chosen)
    chosen = list[(idx + 1 + Math.floor(Math.random() * (list.length - 1))) % list.length]
  }
  return chosen
}

function computeEffectiveGain({ muted = false, master = 0.85, ambience = 0.55 } = {}) {
  if (muted) return 0
  const safeMaster = clamp01(master, 0.85)
  const safeAmbience = clamp01(ambience, 0.55)
  return safeMaster * safeAmbience * BASE_START_AMBIENCE_GAIN
}

function setParamSmooth(param, value, now, tau = MIN_SETTINGS_RAMP_TAU_SEC) {
  if (!param) return
  if (typeof param.setTargetAtTime === 'function') {
    param.setTargetAtTime(value, now, tau)
  } else if (typeof param.setValueAtTime === 'function') {
    param.setValueAtTime(value, now)
  } else {
    param.value = value
  }
}

function setParamAt(param, value, time) {
  if (!param) return
  if (typeof param.setValueAtTime === 'function') {
    param.setValueAtTime(value, time)
  } else {
    param.value = value
  }
}

function rampParamLinear(param, value, time) {
  if (!param) return
  if (typeof param.linearRampToValueAtTime === 'function') {
    param.linearRampToValueAtTime(value, time)
  } else if (typeof param.setValueAtTime === 'function') {
    param.setValueAtTime(value, time)
  } else {
    param.value = value
  }
}

function rampParamExp(param, value, time) {
  if (!param) return
  const safeVal = Math.max(0.0001, value)
  if (typeof param.exponentialRampToValueAtTime === 'function') {
    try {
      param.exponentialRampToValueAtTime(safeVal, time)
      return
    } catch {
      // Fallback to linear ramp if previous value was 0
    }
  }
  rampParamLinear(param, value, time)
}

function anchorParam(param, now) {
  if (!param) return 0
  const current = Number.isFinite(param.value) ? param.value : 0
  if (typeof param.cancelScheduledValues === 'function') {
    param.cancelScheduledValues(now)
  }
  setParamAt(param, current, now)
  return current
}

function isLaunchTriggerEvent(event) {
  if (!event) return false
  const target = event.target
  if (target && typeof target.closest === 'function') {
    if (target.closest(START_LAUNCH_TRIGGER_SELECTOR)) {
      if (event.type === 'keydown') {
        return event.key === 'Enter' || event.key === ' ' || event.key === 'Spacebar'
      }
      return true
    }
  }
  return false
}

export class StartScreenAmbienceController {
  constructor(options = {}) {
    this._getContext =
      typeof options.getContext === 'function'
        ? options.getContext
        : getSharedAudioContext
    this._getOrCreateContext =
      typeof options.getOrCreateContext === 'function'
        ? options.getOrCreateContext
        : getOrCreateSharedAudioContext
    this._resumeContext =
      typeof options.resumeContext === 'function'
        ? options.resumeContext
        : resumeSharedAudioContext
    this._suspendContext =
      typeof options.suspendContext === 'function'
        ? options.suspendContext
        : suspendSharedAudioContext
    this._unlockContextSync =
      typeof options.unlockContextSync === 'function'
        ? options.unlockContextSync
        : unlockSharedAudioContextSync

    this._audioSettings = {
      muted: Boolean(options.audioSettings?.muted),
      master: clamp01(options.audioSettings?.master, 0.85),
      ambience: clamp01(options.audioSettings?.ambience, 0.55),
    }

    this._state = 'idle' // 'idle' | 'awaiting_unlock' | 'running' | 'fading_out' | 'stopped' | 'disposed'
    this._wantActive = false
    this._isTabHidden =
      typeof document !== 'undefined'
        ? Boolean(document.hidden || document.visibilityState === 'hidden')
        : false

    this._ctx = null
    this._graph = null
    this._noiseBuffer = null
    this._fadeOutTimerId = null
    this._stopCleanupTimerId = null
    this._industrialEventTimerId = null
    this._psychEventTimerId = null
    this._activeTransientEvents = new Set()
    this._unlockListenersAttached = false
    this._visibilityListenerAttached = false
    this._boundUnlockHandler = null
    this._boundVisibilityHandler = null
    this._lastIndustrialType = null
    this._lastPsychType = null
    this._operationToken = 0
  }

  getState() {
    return this._state
  }

  isPlaying() {
    return this._state === 'running' && Boolean(this._graph)
  }

  isActiveOrFading() {
    return (
      (this._state === 'running' || this._state === 'fading_out') &&
      Boolean(this._graph)
    )
  }

  /**
   * Activates start-screen ambience for `gameLaunchState === 'start'`.
   * Safe and idempotent across StrictMode remounts and sub-view navigation.
   */
  activate({ fadeInSec = DEFAULT_FADE_IN_SEC } = {}) {
    if (this._state === 'disposed') return
    this._wantActive = true
    this._attachVisibilityListener()

    // Already running cleanly — idempotent no-op
    if (this._state === 'running' && this._graph && !this._isTabHidden) {
      return
    }

    // Cancel any pending fade-out or stop cleanup if returning rapidly to start screen
    this._clearFadeAndStopTimers()

    if (this._isTabHidden) {
      this._state = 'stopped'
      return
    }

    const effectiveGain = computeEffectiveGain(this._audioSettings)

    // If a graph is already mid-fade-out while context is running, smoothly restore it
    if (this._graph && this._ctx && this._ctx.state === 'running') {
      if (effectiveGain <= 0.0001) {
        this._teardownGraphImmediate()
        this._state = 'idle'
        return
      }
      this._state = 'running'
      this._syncSettingsGain({ immediate: false })
      this._scheduleFadeIn(fadeInSec)
      this._scheduleAllEventChannels(true)
      return
    }

    // Check if an existing shared AudioContext is already unlocked and running
    const existingCtx = this._getContext()
    if (existingCtx && existingCtx.state === 'running') {
      this._ctx = existingCtx
      if (effectiveGain <= 0.0001) {
        this._state = 'idle'
        return
      }
      this._startGraphWithFadeIn(fadeInSec)
      return
    }

    // Lazily acquire context and attempt opportunistic resume (respecting autoplay policy)
    const ctx = this._getOrCreateContext()
    if (!ctx) {
      this._state = 'idle'
      return
    }
    this._ctx = ctx

    if (ctx.state === 'running') {
      if (effectiveGain <= 0.0001) {
        this._state = 'idle'
        return
      }
      this._startGraphWithFadeIn(fadeInSec)
      return
    }

    // Context is suspended (browser autoplay policy): attach gesture listeners and
    // try a safe non-throwing resume in case browser MEI allows autoplay.
    this._state = 'awaiting_unlock'
    this._attachUnlockListeners()

    const token = ++this._operationToken
    void Promise.resolve(this._resumeContext({ createIfMissing: false }))
      .then((isRunning) => {
        if (
          token !== this._operationToken ||
          this._state === 'disposed' ||
          !this._wantActive ||
          this._isTabHidden
        ) {
          return
        }
        if (isRunning && this._ctx && this._ctx.state === 'running') {
          this._removeUnlockListeners()
          if (computeEffectiveGain(this._audioSettings) > 0.0001) {
            this._startGraphWithFadeIn(fadeInSec)
          } else {
            this._state = 'idle'
          }
        }
      })
      .catch(() => {})
  }

  /**
   * Live updates master/ambience/muted settings.
   * Modifies only the dedicated settingsGain stage so an active fade-out is never disturbed.
   * Mute silences every continuous layer, echo tail, and active/future transient event.
   */
  setAudioSettings({ muted, master, ambience } = {}) {
    if (this._state === 'disposed') return

    const nextSettings = {
      muted:
        typeof muted === 'boolean' ? muted : this._audioSettings.muted,
      master:
        master !== undefined
          ? clamp01(master, this._audioSettings.master)
          : this._audioSettings.master,
      ambience:
        ambience !== undefined
          ? clamp01(ambience, this._audioSettings.ambience)
          : this._audioSettings.ambience,
    }
    this._audioSettings = nextSettings

    const effectiveGain = computeEffectiveGain(nextSettings)

    if (this._graph && this._ctx) {
      this._syncSettingsGain({ immediate: false })
      if (this._state === 'running') {
        if (effectiveGain <= 0.0001) {
          this._clearEventTimers()
          this._stopAllTransientEvents({ fadeSec: 0.06 })
        } else if (!this._isTabHidden) {
          if (this._industrialEventTimerId === null) {
            this._scheduleNextIndustrialEvent(true)
          }
          if (this._psychEventTimerId === null) {
            this._scheduleNextPsychEvent(true)
          }
        }
      }
      return
    }

    // If user unmuted or raised volume while already on the start screen with an unlocked context,
    // lazily build and gently fade in the ambience now.
    if (
      this._wantActive &&
      !this._isTabHidden &&
      effectiveGain > 0.0001 &&
      this._state !== 'fading_out'
    ) {
      const ctx = this._getContext() || this._ctx
      if (ctx && ctx.state === 'running') {
        this._ctx = ctx
        this._removeUnlockListeners()
        this._startGraphWithFadeIn(DEFAULT_FADE_IN_SEC)
      } else if (this._state === 'idle') {
        this.activate({ fadeInSec: DEFAULT_FADE_IN_SEC })
      }
    }
  }

  /**
   * Smoothly fades the entire start-screen soundscape (beds, events, and echo tails)
   * to complete silence over `durationSec` (2.2s normal motion / 0.25s reduced motion),
   * then stops and disconnects every node.
   *
   * Safe when called even if the soundtrack never started (e.g., first click was Start Game).
   */
  fadeOut(durationSec = DEFAULT_FADE_OUT_SEC) {
    if (this._state === 'disposed') return

    this._wantActive = false
    this._operationToken += 1
    this._removeUnlockListeners()
    this._clearEventTimers()
    this._stopAllTransientEvents({
      fadeSec: Math.min(0.45, Math.max(0.05, Number(durationSec) || 0.25)),
    })

    if (!this._graph || !this._ctx) {
      this._clearFadeAndStopTimers()
      this._state = 'stopped'
      return
    }

    if (this._ctx.state !== 'running') {
      this._clearFadeAndStopTimers()
      this._teardownGraphImmediate()
      this._state = 'stopped'
      return
    }

    const safeDuration =
      Number.isFinite(Number(durationSec)) && Number(durationSec) > 0
        ? Math.max(0.05, Number(durationSec))
        : DEFAULT_FADE_OUT_SEC

    this._clearFadeAndStopTimers()
    this._state = 'fading_out'

    const now = this._ctx.currentTime || 0
    const fadeParam = this._graph.fadeGain?.gain
    if (fadeParam) {
      const currentVal = anchorParam(fadeParam, now)
      if (currentVal <= 0.0001) {
        setParamAt(fadeParam, 0, now)
      } else if (typeof fadeParam.linearRampToValueAtTime === 'function') {
        if (safeDuration >= 0.8) {
          // Mirror CSS lvBgFadeOut (0% -> 1.0, 75% -> 0.25, 100% -> 0.0) for visual/audio sync
          const midTime = now + safeDuration * 0.75
          fadeParam.linearRampToValueAtTime(currentVal * 0.25, midTime)
          fadeParam.linearRampToValueAtTime(0, now + safeDuration)
        } else {
          fadeParam.linearRampToValueAtTime(0, now + safeDuration)
        }
      } else {
        setParamSmooth(fadeParam, 0, now, Math.max(0.02, safeDuration / 4))
      }
    }

    if (typeof window !== 'undefined') {
      const cleanupDelayMs = Math.ceil(safeDuration * 1000) + 45
      this._fadeOutTimerId = window.setTimeout(() => {
        this._fadeOutTimerId = null
        if (this._state === 'fading_out') {
          this._teardownGraphImmediate()
          this._state = 'stopped'
        }
      }, cleanupDelayMs)
    } else {
      this._teardownGraphImmediate()
      this._state = 'stopped'
    }
  }

  /**
   * Defensive hard silence and teardown guarantee (e.g., at gameplay handoff when
   * `gameLaunchState === 'playing'`). Performs a brief anti-click ramp if audible,
   * then stops and disconnects every node immediately.
   */
  stopImmediate() {
    if (this._state === 'disposed') return

    this._wantActive = false
    this._operationToken += 1
    this._removeUnlockListeners()
    this._clearEventTimers()
    this._clearFadeAndStopTimers()
    this._stopAllTransientEvents({ fadeSec: ANTI_CLICK_STOP_SEC })

    if (!this._graph || !this._ctx) {
      this._state = 'stopped'
      return
    }

    const fadeParam = this._graph.fadeGain?.gain
    const currentGain = fadeParam && Number.isFinite(fadeParam.value) ? fadeParam.value : 0

    if (this._ctx.state === 'running' && currentGain > 0.001 && typeof window !== 'undefined') {
      const now = this._ctx.currentTime || 0
      anchorParam(fadeParam, now)
      if (typeof fadeParam.linearRampToValueAtTime === 'function') {
        fadeParam.linearRampToValueAtTime(0, now + ANTI_CLICK_STOP_SEC)
      } else {
        setParamSmooth(fadeParam, 0, now, 0.008)
      }
      this._state = 'stopped'
      this._stopCleanupTimerId = window.setTimeout(() => {
        this._stopCleanupTimerId = null
        if (!this._wantActive) {
          this._teardownGraphImmediate()
        }
      }, Math.ceil(ANTI_CLICK_STOP_SEC * 1000) + 20)
      return
    }

    this._teardownGraphImmediate()
    this._state = 'stopped'
  }

  /**
   * Permanently disposes this controller instance (timers, listeners, audio nodes).
   * NEVER closes the shared AudioContext.
   */
  dispose() {
    if (this._state === 'disposed') return
    this._wantActive = false
    this._operationToken += 1
    this._removeUnlockListeners()
    this._removeVisibilityListener()
    this._clearEventTimers()
    this._clearFadeAndStopTimers()
    this._stopAllTransientEvents({ fadeSec: 0 })
    this._teardownGraphImmediate()
    this._noiseBuffer = null
    this._ctx = null
    this._state = 'disposed'
  }

  // ---------------------------------------------------------------------------
  // Internal Unlock & Visibility Listeners
  // ---------------------------------------------------------------------------

  _attachUnlockListeners() {
    if (this._unlockListenersAttached || typeof window === 'undefined') return

    this._boundUnlockHandler = (event) => {
      if (this._state === 'disposed' || !this._wantActive || this._isTabHidden) {
        this._removeUnlockListeners()
        return
      }

      // First-click-is-Start-Game edge case:
      // Unlock the shared AudioContext synchronously for gameplay, but do NOT
      // start the start-screen soundtrack just to immediately fade it out.
      if (isLaunchTriggerEvent(event) && !this.isPlaying()) {
        this._unlockContextSync()
        return
      }

      const ctx = this._unlockContextSync()
      if (!ctx) return
      this._ctx = ctx

      if (ctx.state === 'running') {
        this._removeUnlockListeners()
        if (computeEffectiveGain(this._audioSettings) > 0.0001) {
          this._startGraphWithFadeIn(DEFAULT_FADE_IN_SEC)
        } else {
          this._state = 'idle'
        }
        return
      }

      const token = ++this._operationToken
      void Promise.resolve(this._resumeContext({ createIfMissing: false }))
        .then((isRunning) => {
          if (
            token !== this._operationToken ||
            this._state === 'disposed' ||
            !this._wantActive ||
            this._isTabHidden
          ) {
            return
          }
          if (isRunning && this._ctx && this._ctx.state === 'running') {
            this._removeUnlockListeners()
            if (computeEffectiveGain(this._audioSettings) > 0.0001) {
              this._startGraphWithFadeIn(DEFAULT_FADE_IN_SEC)
            } else {
              this._state = 'idle'
            }
          }
        })
        .catch(() => {})
    }

    window.addEventListener('pointerdown', this._boundUnlockHandler, {
      capture: true,
      passive: true,
    })
    window.addEventListener('keydown', this._boundUnlockHandler, {
      capture: true,
      passive: true,
    })
    this._unlockListenersAttached = true
  }

  _removeUnlockListeners() {
    if (!this._unlockListenersAttached || typeof window === 'undefined') return
    if (this._boundUnlockHandler) {
      window.removeEventListener('pointerdown', this._boundUnlockHandler, {
        capture: true,
      })
      window.removeEventListener('keydown', this._boundUnlockHandler, {
        capture: true,
      })
    }
    this._boundUnlockHandler = null
    this._unlockListenersAttached = false
  }

  _attachVisibilityListener() {
    if (this._visibilityListenerAttached || typeof document === 'undefined') return
    if (typeof document.addEventListener !== 'function') return

    this._boundVisibilityHandler = () => {
      if (this._state === 'disposed') return
      const nextHidden = Boolean(
        document.hidden || document.visibilityState === 'hidden'
      )
      if (nextHidden === this._isTabHidden) return
      this._isTabHidden = nextHidden

      if (nextHidden) {
        this._handleTabHidden()
      } else {
        this._handleTabVisible()
      }
    }

    document.addEventListener('visibilitychange', this._boundVisibilityHandler)
    this._visibilityListenerAttached = true
  }

  _removeVisibilityListener() {
    if (!this._visibilityListenerAttached || typeof document === 'undefined') return
    if (this._boundVisibilityHandler && typeof document.removeEventListener === 'function') {
      document.removeEventListener('visibilitychange', this._boundVisibilityHandler)
    }
    this._boundVisibilityHandler = null
    this._visibilityListenerAttached = false
  }

  _handleTabHidden() {
    if (this._state === 'disposed') return

    // Only manage start-screen silence & context suspend when start screen owns audio
    if (!this._wantActive && this._state !== 'fading_out') {
      return
    }

    this._operationToken += 1
    this._clearEventTimers()
    this._stopAllTransientEvents({ fadeSec: ANTI_CLICK_STOP_SEC })

    if (this._state === 'fading_out') {
      this._clearFadeAndStopTimers()
      this._teardownGraphImmediate()
      this._state = 'stopped'
      return
    }

    if (this._graph && this._ctx) {
      if (this._ctx.state === 'running') {
        const now = this._ctx.currentTime || 0
        const fadeParam = this._graph.fadeGain?.gain
        if (fadeParam) {
          anchorParam(fadeParam, now)
          rampParamLinear(fadeParam, 0, now + 0.08)
        }
        this._clearFadeAndStopTimers()
        if (typeof window !== 'undefined') {
          this._stopCleanupTimerId = window.setTimeout(() => {
            this._stopCleanupTimerId = null
            if (this._isTabHidden && this._state !== 'disposed') {
              this._teardownGraphImmediate()
              void Promise.resolve(this._suspendContext()).catch(() => {})
            }
          }, 110)
        } else {
          this._teardownGraphImmediate()
          void Promise.resolve(this._suspendContext()).catch(() => {})
        }
      } else {
        this._teardownGraphImmediate()
      }
    } else if (this._wantActive) {
      void Promise.resolve(this._suspendContext()).catch(() => {})
    }

    this._state = 'stopped'
  }

  _handleTabVisible() {
    if (this._state === 'disposed' || !this._wantActive) return

    this._clearFadeAndStopTimers()
    const effectiveGain = computeEffectiveGain(this._audioSettings)
    if (effectiveGain <= 0.0001) {
      this._state = 'idle'
      return
    }

    const ctx = this._getContext() || this._ctx
    if (!ctx) {
      this.activate({ fadeInSec: DEFAULT_FADE_IN_SEC })
      return
    }
    this._ctx = ctx

    const token = ++this._operationToken
    void Promise.resolve(this._resumeContext({ createIfMissing: false }))
      .then((isRunning) => {
        if (
          token !== this._operationToken ||
          this._state === 'disposed' ||
          !this._wantActive ||
          this._isTabHidden
        ) {
          return
        }
        if (isRunning && this._ctx && this._ctx.state === 'running') {
          this._removeUnlockListeners()
          if (computeEffectiveGain(this._audioSettings) > 0.0001) {
            this._startGraphWithFadeIn(DEFAULT_FADE_IN_SEC)
          }
        } else {
          this._state = 'awaiting_unlock'
          this._attachUnlockListeners()
        }
      })
      .catch(() => {})
  }

  // ---------------------------------------------------------------------------
  // Procedural Graph Synthesis & Mastering Chain
  // ---------------------------------------------------------------------------

  _startGraphWithFadeIn(fadeInSec = DEFAULT_FADE_IN_SEC) {
    if (this._state === 'disposed' || !this._wantActive || this._isTabHidden) return
    if (!this._ctx || this._ctx.state !== 'running') return

    // Guard against duplicate overlapping graphs
    if (!this._graph) {
      const built = this._buildAudioGraph(this._ctx)
      if (!built) return
      this._graph = built
    }

    this._state = 'running'
    this._syncSettingsGain({ immediate: true })
    this._scheduleFadeIn(fadeInSec)
    this._scheduleAllEventChannels(true)
  }

  _scheduleFadeIn(fadeInSec = DEFAULT_FADE_IN_SEC) {
    if (!this._graph?.fadeGain?.gain || !this._ctx) return
    const safeFadeSec =
      Number.isFinite(Number(fadeInSec)) && Number(fadeInSec) > 0
        ? Number(fadeInSec)
        : DEFAULT_FADE_IN_SEC
    const now = this._ctx.currentTime || 0
    const fadeParam = this._graph.fadeGain.gain
    anchorParam(fadeParam, now)
    if (typeof fadeParam.linearRampToValueAtTime === 'function') {
      fadeParam.linearRampToValueAtTime(1.0, now + safeFadeSec)
    } else {
      setParamSmooth(fadeParam, 1.0, now, Math.max(0.15, safeFadeSec / 3))
    }
  }

  _syncSettingsGain({ immediate = false } = {}) {
    if (!this._graph?.settingsGain?.gain || !this._ctx) return
    const targetGain = computeEffectiveGain(this._audioSettings)
    const now = this._ctx.currentTime || 0
    const param = this._graph.settingsGain.gain
    if (immediate) {
      if (typeof param.cancelScheduledValues === 'function') {
        param.cancelScheduledValues(now)
      }
      setParamAt(param, targetGain, now)
    } else {
      setParamSmooth(param, targetGain, now, MIN_SETTINGS_RAMP_TAU_SEC)
    }
  }

  _buildAudioGraph(ctx) {
    if (
      !ctx ||
      typeof ctx.createGain !== 'function' ||
      typeof ctx.createOscillator !== 'function' ||
      typeof ctx.createBiquadFilter !== 'function'
    ) {
      return null
    }

    const now = ctx.currentTime || 0
    const nodes = []
    const sources = []
    const trackNode = (node) => {
      if (node) nodes.push(node)
      return node
    }
    const trackSource = (source) => {
      if (source) {
        sources.push(source)
        nodes.push(source)
      }
      return source
    }

    // -------------------------------------------------------------------------
    // Master Tone-Shaping, Small-Speaker Clarity & Headroom Protection Chain:
    //   mixBus -> subHighpass (42 Hz) -> laptopPresenceEQ (+4.5 dB @ 720 Hz)
    //          -> warmLowpass (4200 Hz) -> compressor -> fadeGain -> settingsGain -> destination
    // -------------------------------------------------------------------------
    const mixBus = trackNode(ctx.createGain())
    mixBus.gain.value = 1.0

    const subHighpass = trackNode(ctx.createBiquadFilter())
    subHighpass.type = 'highpass'
    subHighpass.frequency.value = 42
    subHighpass.Q.value = 0.7

    // Gentle midrange presence boost so metallic scrapes, knocks, pipes, and whispers
    // translate clearly through built-in laptop and mobile speakers without harshness.
    const laptopPresenceEq = trackNode(ctx.createBiquadFilter())
    laptopPresenceEq.type = 'peaking'
    laptopPresenceEq.frequency.value = 720
    laptopPresenceEq.Q.value = 0.65
    if (laptopPresenceEq.gain) {
      laptopPresenceEq.gain.value = 4.5
    }

    // Rolls off brittle high-frequency hiss while preserving eerie metallic & breath detail
    const warmLowpass = trackNode(ctx.createBiquadFilter())
    warmLowpass.type = 'lowpass'
    warmLowpass.frequency.value = 4200
    warmLowpass.Q.value = 0.7

    const fadeGain = trackNode(ctx.createGain())
    fadeGain.gain.value = 0

    const settingsGain = trackNode(ctx.createGain())
    settingsGain.gain.value = computeEffectiveGain(this._audioSettings)

    mixBus.connect(subHighpass)
    subHighpass.connect(laptopPresenceEq)
    laptopPresenceEq.connect(warmLowpass)

    if (typeof ctx.createDynamicsCompressor === 'function') {
      const compressor = trackNode(ctx.createDynamicsCompressor())
      if (compressor.threshold) compressor.threshold.value = -14
      if (compressor.knee) compressor.knee.value = 12
      if (compressor.ratio) compressor.ratio.value = 5.5
      if (compressor.attack) compressor.attack.value = 0.008
      if (compressor.release) compressor.release.value = 0.22
      warmLowpass.connect(compressor)
      compressor.connect(fadeGain)
    } else {
      warmLowpass.connect(fadeGain)
    }

    fadeGain.connect(settingsGain)
    settingsGain.connect(ctx.destination)

    // -------------------------------------------------------------------------
    // Lightweight Dark Subterranean Corridor Echo/Reverb Send (pre-fadeGain!)
    // Gives metallic knocks, scrapes, pipes, and psychological textures cavernous space
    // while guaranteeing fadeOut() and mute silence every echo tail cleanly.
    // -------------------------------------------------------------------------
    const reverbSendBus = trackNode(ctx.createGain())
    reverbSendBus.gain.value = 0.42

    if (typeof ctx.createDelay === 'function') {
      const delaySpecs = [
        { time: 0.26, cutoff: 1750, feedback: 0.34, pan: -0.35 },
        { time: 0.41, cutoff: 1350, feedback: 0.28, pan: 0.35 },
      ]
      for (let i = 0; i < delaySpecs.length; i += 1) {
        const spec = delaySpecs[i]
        const delay = trackNode(ctx.createDelay(1.0))
        if (delay.delayTime) delay.delayTime.value = spec.time

        const dampFilter = trackNode(ctx.createBiquadFilter())
        dampFilter.type = 'lowpass'
        dampFilter.frequency.value = spec.cutoff
        dampFilter.Q.value = 0.7

        const feedbackGain = trackNode(ctx.createGain())
        feedbackGain.gain.value = spec.feedback

        const wetGain = trackNode(ctx.createGain())
        wetGain.gain.value = 0.55

        reverbSendBus.connect(delay)
        delay.connect(dampFilter)
        dampFilter.connect(feedbackGain)
        feedbackGain.connect(delay)
        dampFilter.connect(wetGain)

        if (typeof ctx.createStereoPanner === 'function') {
          const panner = trackNode(ctx.createStereoPanner())
          panner.pan.value = spec.pan
          wetGain.connect(panner)
          panner.connect(mixBus)
        } else {
          wetGain.connect(mixBus)
        }
      }
    } else {
      reverbSendBus.connect(mixBus)
    }

    // Dedicated event bus (fed by Industrial & Psychological events -> dry mix + corridor reverb)
    const eventBus = trackNode(ctx.createGain())
    eventBus.gain.value = 1.0
    eventBus.connect(mixBus)

    const eventReverbTap = trackNode(ctx.createGain())
    eventReverbTap.gain.value = 0.72
    eventBus.connect(eventReverbTap)
    eventReverbTap.connect(reverbSendBus)

    // -------------------------------------------------------------------------
    // Layer 1 — Industrial Sub-Bass Drone & Midrange Transformer Hum
    // Includes 110–147 Hz harmonic weight so laptop speakers hear ominous presence.
    // -------------------------------------------------------------------------
    const droneFilter = trackNode(ctx.createBiquadFilter())
    droneFilter.type = 'lowpass'
    droneFilter.frequency.value = 340
    droneFilter.Q.value = 1.2

    const droneAmpGain = trackNode(ctx.createGain())
    droneAmpGain.gain.value = 0.84

    droneFilter.connect(droneAmpGain)
    droneAmpGain.connect(mixBus)

    const droneSpecs = [
      { type: 'sine', freq: 48.99, gain: 0.25 },      // Deep G1 subterranean floor
      { type: 'triangle', freq: 73.18, gain: 0.20 },  // Detuned D2 hollow industrial iron hum
      { type: 'sawtooth', freq: 109.65, gain: 0.085 }, // Detuned A2 midrange transformer grit (laptop-audible)
      { type: 'sine', freq: 146.52, gain: 0.10 },     // D3 beating harmonic body
    ]
    for (let i = 0; i < droneSpecs.length; i += 1) {
      const spec = droneSpecs[i]
      const osc = trackSource(ctx.createOscillator())
      osc.type = spec.type
      osc.frequency.value = spec.freq

      const oscGain = trackNode(ctx.createGain())
      oscGain.gain.value = spec.gain

      osc.connect(oscGain)
      oscGain.connect(droneFilter)
      osc.start(now)
    }

    // Slow, eerie filter breathing (0.041 Hz -> ~24s cycle)
    const droneFilterLfo = trackSource(ctx.createOscillator())
    droneFilterLfo.type = 'sine'
    droneFilterLfo.frequency.value = 0.041
    const droneFilterLfoGain = trackNode(ctx.createGain())
    droneFilterLfoGain.gain.value = 90
    droneFilterLfo.connect(droneFilterLfoGain)
    droneFilterLfoGain.connect(droneFilter.frequency)
    droneFilterLfo.start(now)

    // Slow, non-rhythmic amplitude drift (0.029 Hz -> ~34s cycle)
    const droneAmpLfo = trackSource(ctx.createOscillator())
    droneAmpLfo.type = 'sine'
    droneAmpLfo.frequency.value = 0.029
    const droneAmpLfoGain = trackNode(ctx.createGain())
    droneAmpLfoGain.gain.value = 0.12
    droneAmpLfo.connect(droneAmpLfoGain)
    droneAmpLfoGain.connect(droneAmpGain.gain)
    droneAmpLfo.start(now)

    // -------------------------------------------------------------------------
    // Layer 2 — Underground Ventilation, Distant Machinery & Hollow Pipe Resonance
    // -------------------------------------------------------------------------
    if (!this._noiseBuffer || this._noiseBuffer.sampleRate !== ctx.sampleRate) {
      this._noiseBuffer = createNoiseBuffer(ctx, 4.0)
    }

    if (this._noiseBuffer && typeof ctx.createBufferSource === 'function') {
      const noiseSource = trackSource(ctx.createBufferSource())
      noiseSource.buffer = this._noiseBuffer
      noiseSource.loop = true

      // 2a. Deep subterranean air-handler / machinery rumble (mid-bass friendly)
      const rumbleFilter = trackNode(ctx.createBiquadFilter())
      rumbleFilter.type = 'bandpass'
      rumbleFilter.frequency.value = 135
      rumbleFilter.Q.value = 1.5

      const rumbleGain = trackNode(ctx.createGain())
      rumbleGain.gain.value = 0.25

      noiseSource.connect(rumbleFilter)
      rumbleFilter.connect(rumbleGain)
      rumbleGain.connect(mixBus)

      const rumbleLfo = trackSource(ctx.createOscillator())
      rumbleLfo.type = 'sine'
      rumbleLfo.frequency.value = 0.047
      const rumbleLfoGain = trackNode(ctx.createGain())
      rumbleLfoGain.gain.value = 30
      rumbleLfo.connect(rumbleLfoGain)
      rumbleLfoGain.connect(rumbleFilter.frequency)
      rumbleLfo.start(now)

      // 2b. Distant hollow ventilation shaft airflow
      const airflowFilter = trackNode(ctx.createBiquadFilter())
      airflowFilter.type = 'bandpass'
      airflowFilter.frequency.value = 470
      airflowFilter.Q.value = 2.6

      const airflowGain = trackNode(ctx.createGain())
      airflowGain.gain.value = 0.12

      noiseSource.connect(airflowFilter)
      airflowFilter.connect(airflowGain)
      if (typeof ctx.createStereoPanner === 'function') {
        const airflowPan = trackNode(ctx.createStereoPanner())
        airflowPan.pan.value = -0.22
        airflowGain.connect(airflowPan)
        airflowPan.connect(mixBus)
      } else {
        airflowGain.connect(mixBus)
      }

      const airflowLfo = trackSource(ctx.createOscillator())
      airflowLfo.type = 'sine'
      airflowLfo.frequency.value = 0.027
      const airflowLfoGain = trackNode(ctx.createGain())
      airflowLfoGain.gain.value = 105
      airflowLfo.connect(airflowLfoGain)
      airflowLfoGain.connect(airflowFilter.frequency)
      airflowLfo.start(now)

      // 2c. Hollow underground pipe & ductwork resonance (clearly audible on small speakers)
      const pipeResFilter = trackNode(ctx.createBiquadFilter())
      pipeResFilter.type = 'bandpass'
      pipeResFilter.frequency.value = 720
      pipeResFilter.Q.value = 11.5

      const pipeResGain = trackNode(ctx.createGain())
      pipeResGain.gain.value = 0.048

      noiseSource.connect(pipeResFilter)
      pipeResFilter.connect(pipeResGain)
      if (typeof ctx.createStereoPanner === 'function') {
        const pipePan = trackNode(ctx.createStereoPanner())
        pipePan.pan.value = 0.26
        pipeResGain.connect(pipePan)
        pipePan.connect(mixBus)
        pipePan.connect(reverbSendBus)
      } else {
        pipeResGain.connect(mixBus)
        pipeResGain.connect(reverbSendBus)
      }

      const pipeResLfo = trackSource(ctx.createOscillator())
      pipeResLfo.type = 'sine'
      pipeResLfo.frequency.value = 0.018
      const pipeResLfoGain = trackNode(ctx.createGain())
      pipeResLfoGain.gain.value = 85
      pipeResLfo.connect(pipeResLfoGain)
      pipeResLfoGain.connect(pipeResFilter.frequency)
      pipeResLfo.start(now)

      noiseSource.start(now)
    }

    // -------------------------------------------------------------------------
    // Layer 3 — Unsettling Dissonant Tonal Bed (Slow Psychological Dread)
    // Tritone & minor-second dark overtones breathing independently in midrange.
    // -------------------------------------------------------------------------
    const dissonantSpecs = [
      { freq: 207.65, baseGain: 0.036, lfoFreq: 0.017, lfoDepth: 0.022, pan: 0.30 },   // G#3 dark tritone against D
      { freq: 293.15, baseGain: 0.024, lfoFreq: 0.013, lfoDepth: 0.016, pan: -0.28 },  // Flat D4 hollow tension
      { freq: 310.70, baseGain: 0.020, lfoFreq: 0.011, lfoDepth: 0.014, pan: 0.16 },   // Eb4 minor-second cluster
    ]
    for (let i = 0; i < dissonantSpecs.length; i += 1) {
      const spec = dissonantSpecs[i]
      const osc = trackSource(ctx.createOscillator())
      osc.type = 'sine'
      osc.frequency.value = spec.freq

      const toneFilter = trackNode(ctx.createBiquadFilter())
      toneFilter.type = 'bandpass'
      toneFilter.frequency.value = spec.freq
      toneFilter.Q.value = 2.4

      const toneGain = trackNode(ctx.createGain())
      toneGain.gain.value = spec.baseGain

      const toneLfo = trackSource(ctx.createOscillator())
      toneLfo.type = 'sine'
      toneLfo.frequency.value = spec.lfoFreq
      const toneLfoGain = trackNode(ctx.createGain())
      toneLfoGain.gain.value = spec.lfoDepth
      toneLfo.connect(toneLfoGain)
      toneLfoGain.connect(toneGain.gain)
      toneLfo.start(now)

      osc.connect(toneFilter)
      toneFilter.connect(toneGain)
      if (typeof ctx.createStereoPanner === 'function') {
        const panner = trackNode(ctx.createStereoPanner())
        panner.pan.value = spec.pan
        toneGain.connect(panner)
        panner.connect(mixBus)
      } else {
        toneGain.connect(mixBus)
      }
      osc.start(now)
    }

    return {
      mixBus,
      eventBus,
      reverbSendBus,
      fadeGain,
      settingsGain,
      nodes,
      sources,
    }
  }

  // ---------------------------------------------------------------------------
  // Irregular Event Scheduling (Channel A: Industrial, Channel B: Psychological)
  // ---------------------------------------------------------------------------

  _scheduleAllEventChannels(isInitial = false) {
    this._scheduleNextIndustrialEvent(isInitial)
    this._scheduleNextPsychEvent(isInitial)
  }

  _canScheduleEvents() {
    return Boolean(
      typeof window !== 'undefined' &&
        this._state === 'running' &&
        this._wantActive &&
        !this._isTabHidden &&
        this._graph &&
        computeEffectiveGain(this._audioSettings) > 0.0001
    )
  }

  _countActiveEventsForChannel(channel) {
    let count = 0
    for (const handle of this._activeTransientEvents) {
      if (handle.channel === channel) count += 1
    }
    return count
  }

  _scheduleNextIndustrialEvent(isInitial = false) {
    if (this._industrialEventTimerId !== null && typeof window !== 'undefined') {
      window.clearTimeout(this._industrialEventTimerId)
    }
    this._industrialEventTimerId = null
    if (!this._canScheduleEvents()) return

    const minMs = isInitial ? INDUSTRIAL_FIRST_DELAY_MIN_MS : INDUSTRIAL_NEXT_DELAY_MIN_MS
    const maxMs = isInitial ? INDUSTRIAL_FIRST_DELAY_MAX_MS : INDUSTRIAL_NEXT_DELAY_MAX_MS
    const delayMs = Math.round(randomBetween(minMs, maxMs))

    this._industrialEventTimerId = window.setTimeout(() => {
      this._industrialEventTimerId = null
      this._triggerIndustrialHorrorEvent()
      this._scheduleNextIndustrialEvent(false)
    }, delayMs)
  }

  _scheduleNextPsychEvent(isInitial = false) {
    if (this._psychEventTimerId !== null && typeof window !== 'undefined') {
      window.clearTimeout(this._psychEventTimerId)
    }
    this._psychEventTimerId = null
    if (!this._canScheduleEvents()) return

    const minMs = isInitial ? PSYCH_FIRST_DELAY_MIN_MS : PSYCH_NEXT_DELAY_MIN_MS
    const maxMs = isInitial ? PSYCH_FIRST_DELAY_MAX_MS : PSYCH_NEXT_DELAY_MAX_MS
    const delayMs = Math.round(randomBetween(minMs, maxMs))

    this._psychEventTimerId = window.setTimeout(() => {
      this._psychEventTimerId = null
      this._triggerPsychologicalHorrorTexture()
      this._scheduleNextPsychEvent(false)
    }, delayMs)
  }

  _createEventHandle(channel, panValue = null) {
    const ctx = this._ctx
    const nodes = []
    const sources = []

    const envGain = ctx.createGain()
    envGain.gain.value = 0
    nodes.push(envGain)

    if (typeof ctx.createStereoPanner === 'function') {
      const panner = ctx.createStereoPanner()
      panner.pan.value =
        panValue !== null ? Math.max(-0.85, Math.min(0.85, panValue)) : randomBetween(-0.65, 0.65)
      envGain.connect(panner)
      panner.connect(this._graph.eventBus)
      nodes.push(panner)
    } else {
      envGain.connect(this._graph.eventBus)
    }

    return {
      channel,
      envGain,
      nodes,
      sources,
      cleanupTimerId: null,
    }
  }

  _registerEventHandle(handle, durationSec) {
    this._activeTransientEvents.add(handle)
    if (typeof window !== 'undefined') {
      handle.cleanupTimerId = window.setTimeout(() => {
        handle.cleanupTimerId = null
        this._disposeTransientEventHandle(handle)
      }, Math.ceil((durationSec + 0.25) * 1000))
    }
  }

  // ---------------------------------------------------------------------------
  // Channel A — Distant Industrial Horror Events (5 Distinct Procedural Recipes)
  // ---------------------------------------------------------------------------

  _triggerIndustrialHorrorEvent(forcedType = null) {
    if (
      !this._canScheduleEvents() ||
      !this._graph?.eventBus ||
      !this._ctx ||
      this._ctx.state !== 'running'
    ) {
      return null
    }
    if (
      this._activeTransientEvents.size >= MAX_CONCURRENT_EVENTS_TOTAL ||
      this._countActiveEventsForChannel('industrial') >= MAX_CONCURRENT_EVENTS_PER_CHANNEL
    ) {
      return null
    }

    const eventType =
      forcedType && INDUSTRIAL_EVENT_TYPES.includes(forcedType)
        ? forcedType
        : pickNonRepeating(INDUSTRIAL_EVENT_TYPES, this._lastIndustrialType)
    this._lastIndustrialType = eventType

    // Natural distance & intensity variation so not every event sounds equally loud
    const intensity = randomBetween(0.58, 1.0)
    const ctx = this._ctx
    const now = ctx.currentTime || 0
    const handle = this._createEventHandle('industrial')
    let durationSec

    if (eventType === 'metallic_knock') {
      // Irregular distant metallic knocks / heavy corridor impacts (1 to 3 strikes)
      const hitCount = Math.random() < 0.45 ? 1 : Math.random() < 0.7 ? 2 : 3
      const baseFreq = randomBetween(240, 420)
      const partialRatios = [1.0, 1.87, 2.94, 4.35]
      let cursor = now
      let maxEnd = now + 1.2

      setParamAt(handle.envGain.gain, 1.0, now)

      for (let h = 0; h < hitCount; h += 1) {
        const hitStart = cursor
        const hitAmp = (h === 0 ? 1.0 : randomBetween(0.48, 0.85)) * intensity
        const ringSec = randomBetween(0.65, 1.35)

        // Metallic modal partials (strong midrange presence for laptop speakers)
        for (let p = 0; p < partialRatios.length; p += 1) {
          const osc = ctx.createOscillator()
          osc.type = p === 0 ? 'triangle' : 'sine'
          osc.frequency.value = baseFreq * partialRatios[p] * randomBetween(0.97, 1.03)

          const partGain = ctx.createGain()
          const peak = (0.14 / (p + 1)) * hitAmp
          setParamAt(partGain.gain, 0.0001, hitStart)
          rampParamLinear(partGain.gain, peak, hitStart + 0.007)
          rampParamExp(partGain.gain, 0.0001, hitStart + ringSec / (1 + p * 0.35))
          setParamAt(partGain.gain, 0, hitStart + ringSec + 0.02)

          osc.connect(partGain)
          partGain.connect(handle.envGain)
          osc.start(hitStart)
          osc.stop(hitStart + ringSec + 0.05)
          handle.nodes.push(osc, partGain)
          handle.sources.push(osc)
        }

        // Crisp metallic strike transient burst
        if (this._noiseBuffer && typeof ctx.createBufferSource === 'function') {
          const strikeSrc = ctx.createBufferSource()
          strikeSrc.buffer = this._noiseBuffer
          strikeSrc.loop = false

          const strikeFilter = ctx.createBiquadFilter()
          strikeFilter.type = 'bandpass'
          strikeFilter.frequency.value = randomBetween(850, 1650)
          strikeFilter.Q.value = 2.4

          const strikeGain = ctx.createGain()
          setParamAt(strikeGain.gain, 0.0001, hitStart)
          rampParamLinear(strikeGain.gain, 0.22 * hitAmp, hitStart + 0.005)
          rampParamExp(strikeGain.gain, 0.0001, hitStart + 0.14)
          setParamAt(strikeGain.gain, 0, hitStart + 0.16)

          strikeSrc.connect(strikeFilter)
          strikeFilter.connect(strikeGain)
          strikeGain.connect(handle.envGain)
          strikeSrc.start(hitStart)
          strikeSrc.stop(hitStart + 0.18)
          handle.nodes.push(strikeSrc, strikeFilter, strikeGain)
          handle.sources.push(strikeSrc)
        }

        maxEnd = Math.max(maxEnd, hitStart + ringSec + 0.1)
        cursor += randomBetween(0.28, 0.72)
      }

      durationSec = Math.max(1.4, maxEnd - now)
    } else if (eventType === 'metal_scrape') {
      // Slow metal scraping & rusty structural creaking
      const attackSec = randomBetween(0.7, 1.35)
      const holdSec = randomBetween(0.9, 1.8)
      const releaseSec = randomBetween(1.6, 2.7)
      durationSec = attackSec + holdSec + releaseSec

      // Stick-slip creak oscillator with slow uneven FM wobble
      const creakOsc = ctx.createOscillator()
      creakOsc.type = 'sawtooth'
      const startPitch = randomBetween(118, 195)
      const endPitch = startPitch * randomBetween(0.72, 0.9)
      setParamAt(creakOsc.frequency, startPitch, now)
      rampParamLinear(creakOsc.frequency, endPitch, now + durationSec)

      const fmLfo = ctx.createOscillator()
      fmLfo.type = 'sine'
      fmLfo.frequency.value = randomBetween(5.2, 10.5)
      const fmDepth = ctx.createGain()
      fmDepth.gain.value = randomBetween(10, 22)
      fmLfo.connect(fmDepth)
      fmDepth.connect(creakOsc.frequency)

      const creakFilter = ctx.createBiquadFilter()
      creakFilter.type = 'bandpass'
      setParamAt(creakFilter.frequency, randomBetween(620, 980), now)
      rampParamLinear(creakFilter.frequency, randomBetween(360, 560), now + durationSec)
      creakFilter.Q.value = 6.5

      const creakGain = ctx.createGain()
      creakGain.gain.value = 0.55

      creakOsc.connect(creakFilter)
      creakFilter.connect(creakGain)
      creakGain.connect(handle.envGain)
      creakOsc.start(now)
      fmLfo.start(now)
      creakOsc.stop(now + durationSec + 0.05)
      fmLfo.stop(now + durationSec + 0.05)
      handle.nodes.push(creakOsc, fmLfo, fmDepth, creakFilter, creakGain)
      handle.sources.push(creakOsc, fmLfo)

      // Gritty resonant metal drag texture
      if (this._noiseBuffer && typeof ctx.createBufferSource === 'function') {
        const dragSrc = ctx.createBufferSource()
        dragSrc.buffer = this._noiseBuffer
        dragSrc.loop = true

        const dragFilter = ctx.createBiquadFilter()
        dragFilter.type = 'bandpass'
        setParamAt(dragFilter.frequency, randomBetween(950, 1550), now)
        rampParamLinear(dragFilter.frequency, randomBetween(580, 920), now + durationSec)
        dragFilter.Q.value = 11.0

        const dragGain = ctx.createGain()
        dragGain.gain.value = 0.65

        dragSrc.connect(dragFilter)
        dragFilter.connect(dragGain)
        dragGain.connect(handle.envGain)
        dragSrc.start(now)
        dragSrc.stop(now + durationSec + 0.05)
        handle.nodes.push(dragSrc, dragFilter, dragGain)
        handle.sources.push(dragSrc)
      }

      const peak = 0.22 * intensity
      setParamAt(handle.envGain.gain, 0, now)
      rampParamLinear(handle.envGain.gain, peak, now + attackSec)
      rampParamLinear(handle.envGain.gain, peak * 0.72, now + attackSec + holdSec)
      rampParamLinear(handle.envGain.gain, 0, now + durationSec)
    } else if (eventType === 'machinery_cycle') {
      // Distant machinery starting up, straining uneasily, then winding down & stopping
      const spinUpSec = randomBetween(1.4, 2.2)
      const strainSec = randomBetween(1.8, 2.8)
      const spinDownSec = randomBetween(2.0, 3.0)
      durationSec = spinUpSec + strainSec + spinDownSec

      const baseHz = randomBetween(62, 86)
      const motorOsc1 = ctx.createOscillator()
      motorOsc1.type = 'sawtooth'
      setParamAt(motorOsc1.frequency, baseHz * 0.65, now)
      rampParamLinear(motorOsc1.frequency, baseHz, now + spinUpSec)
      rampParamLinear(motorOsc1.frequency, baseHz * 0.94, now + spinUpSec + strainSec)
      rampParamLinear(motorOsc1.frequency, baseHz * 0.48, now + durationSec)

      const motorOsc2 = ctx.createOscillator()
      motorOsc2.type = 'triangle'
      setParamAt(motorOsc2.frequency, baseHz * 1.32, now)
      rampParamLinear(motorOsc2.frequency, baseHz * 2.02, now + spinUpSec)
      rampParamLinear(motorOsc2.frequency, baseHz * 1.9, now + spinUpSec + strainSec)
      rampParamLinear(motorOsc2.frequency, baseHz * 0.95, now + durationSec)

      // Strain waver LFO
      const strainLfo = ctx.createOscillator()
      strainLfo.type = 'sine'
      strainLfo.frequency.value = randomBetween(3.5, 6.2)
      const strainDepth = ctx.createGain()
      strainDepth.gain.value = 3.2
      strainLfo.connect(strainDepth)
      strainDepth.connect(motorOsc1.frequency)

      const motorFilter = ctx.createBiquadFilter()
      motorFilter.type = 'bandpass'
      setParamAt(motorFilter.frequency, 260, now)
      rampParamLinear(motorFilter.frequency, 520, now + spinUpSec)
      rampParamLinear(motorFilter.frequency, 210, now + durationSec)
      motorFilter.Q.value = 2.0

      motorOsc1.connect(motorFilter)
      motorOsc2.connect(motorFilter)
      motorFilter.connect(handle.envGain)

      motorOsc1.start(now)
      motorOsc2.start(now)
      strainLfo.start(now)
      motorOsc1.stop(now + durationSec + 0.05)
      motorOsc2.stop(now + durationSec + 0.05)
      strainLfo.stop(now + durationSec + 0.05)
      handle.nodes.push(motorOsc1, motorOsc2, strainLfo, strainDepth, motorFilter)
      handle.sources.push(motorOsc1, motorOsc2, strainLfo)

      // Mechanical belt/gear noise layer
      if (this._noiseBuffer && typeof ctx.createBufferSource === 'function') {
        const mechNoise = ctx.createBufferSource()
        mechNoise.buffer = this._noiseBuffer
        mechNoise.loop = true

        const mechFilter = ctx.createBiquadFilter()
        mechFilter.type = 'bandpass'
        mechFilter.frequency.value = randomBetween(380, 580)
        mechFilter.Q.value = 3.2

        const mechGain = ctx.createGain()
        mechGain.gain.value = 0.42

        mechNoise.connect(mechFilter)
        mechFilter.connect(mechGain)
        mechGain.connect(handle.envGain)
        mechNoise.start(now)
        mechNoise.stop(now + durationSec + 0.05)
        handle.nodes.push(mechNoise, mechFilter, mechGain)
        handle.sources.push(mechNoise)
      }

      const peak = 0.21 * intensity
      setParamAt(handle.envGain.gain, 0, now)
      rampParamLinear(handle.envGain.gain, peak, now + spinUpSec)
      rampParamLinear(handle.envGain.gain, peak * 0.85, now + spinUpSec + strainSec)
      rampParamLinear(handle.envGain.gain, 0, now + durationSec)
    } else if (eventType === 'pipe_resonance') {
      // Hollow underground pipe & duct pressure surge with dual resonant formants
      const attackSec = randomBetween(1.1, 1.8)
      const releaseSec = randomBetween(2.8, 4.4)
      durationSec = attackSec + releaseSec

      if (this._noiseBuffer && typeof ctx.createBufferSource === 'function') {
        const src = ctx.createBufferSource()
        src.buffer = this._noiseBuffer
        src.loop = true

        const f1 = randomBetween(360, 540)
        const pipe1 = ctx.createBiquadFilter()
        pipe1.type = 'bandpass'
        setParamAt(pipe1.frequency, f1, now)
        rampParamLinear(pipe1.frequency, f1 * 0.84, now + durationSec)
        pipe1.Q.value = 13

        const f2 = f1 * randomBetween(1.92, 2.18)
        const pipe2 = ctx.createBiquadFilter()
        pipe2.type = 'bandpass'
        setParamAt(pipe2.frequency, f2, now)
        rampParamLinear(pipe2.frequency, f2 * 0.86, now + durationSec)
        pipe2.Q.value = 16

        const p2Gain = ctx.createGain()
        p2Gain.gain.value = 0.55

        src.connect(pipe1)
        src.connect(pipe2)
        pipe1.connect(handle.envGain)
        pipe2.connect(p2Gain)
        p2Gain.connect(handle.envGain)

        src.start(now)
        src.stop(now + durationSec + 0.05)
        handle.nodes.push(src, pipe1, pipe2, p2Gain)
        handle.sources.push(src)
      }

      const peak = 0.24 * intensity
      setParamAt(handle.envGain.gain, 0, now)
      rampParamLinear(handle.envGain.gain, peak, now + attackSec)
      rampParamLinear(handle.envGain.gain, 0, now + durationSec)
    } else {
      // 'structural_groan': Low-mid subterranean concrete/steel stress groan
      const attackSec = randomBetween(2.4, 3.6)
      const releaseSec = randomBetween(3.8, 5.4)
      durationSec = attackSec + releaseSec
      const startFreq = randomBetween(74, 98)
      const endFreq = startFreq * randomBetween(0.86, 0.93)

      const osc1 = ctx.createOscillator()
      osc1.type = 'triangle'
      setParamAt(osc1.frequency, startFreq, now)
      rampParamLinear(osc1.frequency, endFreq, now + durationSec)

      const osc2 = ctx.createOscillator()
      osc2.type = 'sine'
      setParamAt(osc2.frequency, startFreq * 2.01, now)
      rampParamLinear(osc2.frequency, endFreq * 1.99, now + durationSec)
      const osc2Gain = ctx.createGain()
      osc2Gain.gain.value = 0.45

      const filter = ctx.createBiquadFilter()
      filter.type = 'bandpass'
      filter.frequency.value = randomBetween(195, 290)
      filter.Q.value = 2.4

      osc1.connect(filter)
      osc2.connect(osc2Gain)
      osc2Gain.connect(filter)
      filter.connect(handle.envGain)

      osc1.start(now)
      osc2.start(now)
      osc1.stop(now + durationSec + 0.05)
      osc2.stop(now + durationSec + 0.05)
      handle.nodes.push(osc1, osc2, osc2Gain, filter)
      handle.sources.push(osc1, osc2)

      const peak = 0.22 * intensity
      setParamAt(handle.envGain.gain, 0, now)
      rampParamLinear(handle.envGain.gain, peak, now + attackSec)
      rampParamLinear(handle.envGain.gain, 0, now + durationSec)
    }

    this._registerEventHandle(handle, durationSec)
    return eventType
  }

  // ---------------------------------------------------------------------------
  // Channel B — Psychological Horror Textures (4 Distinct Procedural Recipes)
  // ---------------------------------------------------------------------------

  _triggerPsychologicalHorrorTexture(forcedType = null) {
    if (
      !this._canScheduleEvents() ||
      !this._graph?.eventBus ||
      !this._ctx ||
      this._ctx.state !== 'running'
    ) {
      return null
    }
    if (
      this._activeTransientEvents.size >= MAX_CONCURRENT_EVENTS_TOTAL ||
      this._countActiveEventsForChannel('psych') >= MAX_CONCURRENT_EVENTS_PER_CHANNEL
    ) {
      return null
    }

    const eventType =
      forcedType && PSYCH_EVENT_TYPES.includes(forcedType)
        ? forcedType
        : pickNonRepeating(PSYCH_EVENT_TYPES, this._lastPsychType)
    this._lastPsychType = eventType

    const intensity = randomBetween(0.6, 1.0)
    const ctx = this._ctx
    const now = ctx.currentTime || 0
    const handle = this._createEventHandle('psych')
    let durationSec

    if (eventType === 'reversed_swell') {
      // Subtle backward-tape atmospheric swell building into sudden eerie cut-off (leaving echo void)
      const swellSec = randomBetween(3.0, 4.6)
      const cutoffSec = 0.045
      durationSec = swellSec + cutoffSec

      const rootFreq = randomBetween(245, 315)
      const oscA = ctx.createOscillator()
      oscA.type = 'sine'
      oscA.frequency.value = rootFreq

      const oscB = ctx.createOscillator()
      oscB.type = 'triangle'
      oscB.frequency.value = rootFreq * 1.4142 // Eerie tritone interval

      const swellFilter = ctx.createBiquadFilter()
      swellFilter.type = 'bandpass'
      setParamAt(swellFilter.frequency, 420, now)
      rampParamLinear(swellFilter.frequency, 1550, now + swellSec)
      swellFilter.Q.value = 2.6

      oscA.connect(swellFilter)
      oscB.connect(swellFilter)
      swellFilter.connect(handle.envGain)
      oscA.start(now)
      oscB.start(now)
      oscA.stop(now + durationSec + 0.04)
      oscB.stop(now + durationSec + 0.04)
      handle.nodes.push(oscA, oscB, swellFilter)
      handle.sources.push(oscA, oscB)

      if (this._noiseBuffer && typeof ctx.createBufferSource === 'function') {
        const airSrc = ctx.createBufferSource()
        airSrc.buffer = this._noiseBuffer
        airSrc.loop = true

        const airFilter = ctx.createBiquadFilter()
        airFilter.type = 'bandpass'
        setParamAt(airFilter.frequency, 650, now)
        rampParamLinear(airFilter.frequency, 2100, now + swellSec)
        airFilter.Q.value = 3.2

        const airGain = ctx.createGain()
        airGain.gain.value = 0.55

        airSrc.connect(airFilter)
        airFilter.connect(airGain)
        airGain.connect(handle.envGain)
        airSrc.start(now)
        airSrc.stop(now + durationSec + 0.04)
        handle.nodes.push(airSrc, airFilter, airGain)
        handle.sources.push(airSrc)
      }

      // Concave rising reversed-envelope curve -> crisp click-free drop to 0
      const peak = 0.21 * intensity
      setParamAt(handle.envGain.gain, 0.0001, now)
      rampParamLinear(handle.envGain.gain, peak * 0.14, now + swellSec * 0.5)
      rampParamExp(handle.envGain.gain, peak, now + swellSec)
      rampParamLinear(handle.envGain.gain, 0, now + durationSec)
    } else if (eventType === 'breath_whisper') {
      // Distant breath-like / whisper-like nonverbal formant texture (zero intelligible speech)
      const inhaleSec = randomBetween(0.75, 1.3)
      const exhaleSec = randomBetween(1.3, 2.2)
      durationSec = inhaleSec + exhaleSec

      if (this._noiseBuffer && typeof ctx.createBufferSource === 'function') {
        const breathSrc = ctx.createBufferSource()
        breathSrc.buffer = this._noiseBuffer
        breathSrc.loop = true

        // Dual vocal-tract-like formants drifting subtly like a cold distant exhale
        const formant1 = ctx.createBiquadFilter()
        formant1.type = 'bandpass'
        setParamAt(formant1.frequency, randomBetween(580, 740), now)
        rampParamLinear(formant1.frequency, randomBetween(410, 520), now + durationSec)
        formant1.Q.value = 6.2

        const formant2 = ctx.createBiquadFilter()
        formant2.type = 'bandpass'
        setParamAt(formant2.frequency, randomBetween(1550, 2050), now)
        rampParamLinear(formant2.frequency, randomBetween(1120, 1480), now + durationSec)
        formant2.Q.value = 7.4

        const f2Gain = ctx.createGain()
        f2Gain.gain.value = 0.72

        breathSrc.connect(formant1)
        breathSrc.connect(formant2)
        formant1.connect(handle.envGain)
        formant2.connect(f2Gain)
        f2Gain.connect(handle.envGain)

        breathSrc.start(now)
        breathSrc.stop(now + durationSec + 0.05)
        handle.nodes.push(breathSrc, formant1, formant2, f2Gain)
        handle.sources.push(breathSrc)
      }

      const peak = 0.22 * intensity
      setParamAt(handle.envGain.gain, 0, now)
      rampParamLinear(handle.envGain.gain, peak, now + inhaleSec)
      rampParamLinear(handle.envGain.gain, peak * 0.45, now + inhaleSec + exhaleSec * 0.45)
      rampParamLinear(handle.envGain.gain, 0, now + durationSec)
    } else if (eventType === 'dissonant_shimmer') {
      // Unsettling midrange minor-second beating cluster (ghostly bowed steel)
      const attackSec = randomBetween(2.0, 3.0)
      const holdSec = randomBetween(1.0, 1.8)
      const releaseSec = randomBetween(2.8, 4.0)
      durationSec = attackSec + holdSec + releaseSec

      const baseNote = Math.random() < 0.5 ? 415.3 : 523.25
      const osc1 = ctx.createOscillator()
      osc1.type = 'sine'
      osc1.frequency.value = baseNote

      const osc2 = ctx.createOscillator()
      osc2.type = 'triangle'
      osc2.frequency.value = baseNote * 1.0595 // Minor second dissonance

      const filter = ctx.createBiquadFilter()
      filter.type = 'bandpass'
      filter.frequency.value = baseNote * 1.03
      filter.Q.value = 3.2

      osc1.connect(filter)
      osc2.connect(filter)
      filter.connect(handle.envGain)

      osc1.start(now)
      osc2.start(now)
      osc1.stop(now + durationSec + 0.05)
      osc2.stop(now + durationSec + 0.05)
      handle.nodes.push(osc1, osc2, filter)
      handle.sources.push(osc1, osc2)

      const peak = 0.135 * intensity
      setParamAt(handle.envGain.gain, 0, now)
      rampParamLinear(handle.envGain.gain, peak, now + attackSec)
      rampParamLinear(handle.envGain.gain, peak * 0.85, now + attackSec + holdSec)
      rampParamLinear(handle.envGain.gain, 0, now + durationSec)
    } else {
      // 'eerie_glint': Brief ghostly descending harmonic sigh that emerges and vanishes naturally
      const attackSec = randomBetween(0.7, 1.2)
      const releaseSec = randomBetween(1.5, 2.4)
      durationSec = attackSec + releaseSec

      const startHz = randomBetween(620, 940)
      const endHz = startHz * 0.84 // Descending eerie minor third

      const osc = ctx.createOscillator()
      osc.type = 'sine'
      setParamAt(osc.frequency, startHz, now)
      rampParamLinear(osc.frequency, endHz, now + durationSec)

      const vibrato = ctx.createOscillator()
      vibrato.type = 'sine'
      vibrato.frequency.value = randomBetween(4.2, 5.8)
      const vibratoGain = ctx.createGain()
      vibratoGain.gain.value = 5.5
      vibrato.connect(vibratoGain)
      vibratoGain.connect(osc.frequency)

      const filter = ctx.createBiquadFilter()
      filter.type = 'bandpass'
      filter.frequency.value = (startHz + endHz) * 0.5
      filter.Q.value = 4.5

      osc.connect(filter)
      filter.connect(handle.envGain)

      osc.start(now)
      vibrato.start(now)
      osc.stop(now + durationSec + 0.05)
      vibrato.stop(now + durationSec + 0.05)
      handle.nodes.push(osc, vibrato, vibratoGain, filter)
      handle.sources.push(osc, vibrato)

      const peak = 0.125 * intensity
      setParamAt(handle.envGain.gain, 0, now)
      rampParamLinear(handle.envGain.gain, peak, now + attackSec)
      rampParamLinear(handle.envGain.gain, 0, now + durationSec)
    }

    this._registerEventHandle(handle, durationSec)
    return eventType
  }

  // ---------------------------------------------------------------------------
  // Transient Event & Graph Cleanup Helpers
  // ---------------------------------------------------------------------------

  _stopAllTransientEvents({ fadeSec = 0 } = {}) {
    if (this._activeTransientEvents.size === 0) return
    const handles = Array.from(this._activeTransientEvents)
    for (let i = 0; i < handles.length; i += 1) {
      const handle = handles[i]
      if (handle.cleanupTimerId !== null && typeof window !== 'undefined') {
        window.clearTimeout(handle.cleanupTimerId)
        handle.cleanupTimerId = null
      }

      if (
        fadeSec > 0 &&
        this._ctx &&
        this._ctx.state === 'running' &&
        handle.envGain?.gain &&
        typeof window !== 'undefined'
      ) {
        const now = this._ctx.currentTime || 0
        anchorParam(handle.envGain.gain, now)
        rampParamLinear(handle.envGain.gain, 0, now + fadeSec)
        handle.cleanupTimerId = window.setTimeout(() => {
          handle.cleanupTimerId = null
          this._disposeTransientEventHandle(handle)
        }, Math.ceil(fadeSec * 1000) + 30)
      } else {
        this._disposeTransientEventHandle(handle)
      }
    }
  }

  _disposeTransientEventHandle(handle) {
    if (!handle) return
    this._activeTransientEvents.delete(handle)
    if (handle.cleanupTimerId !== null && typeof window !== 'undefined') {
      window.clearTimeout(handle.cleanupTimerId)
      handle.cleanupTimerId = null
    }
    for (let i = 0; i < handle.sources.length; i += 1) {
      try {
        handle.sources[i].stop()
      } catch {
        // Source may already be stopped
      }
    }
    for (let i = 0; i < handle.nodes.length; i += 1) {
      try {
        handle.nodes[i].disconnect()
      } catch {
        // Node may already be disconnected
      }
    }
  }

  _clearEventTimers() {
    if (typeof window !== 'undefined') {
      if (this._industrialEventTimerId !== null) {
        window.clearTimeout(this._industrialEventTimerId)
      }
      if (this._psychEventTimerId !== null) {
        window.clearTimeout(this._psychEventTimerId)
      }
    }
    this._industrialEventTimerId = null
    this._psychEventTimerId = null
  }

  _clearFadeAndStopTimers() {
    if (typeof window !== 'undefined') {
      if (this._fadeOutTimerId !== null) {
        window.clearTimeout(this._fadeOutTimerId)
      }
      if (this._stopCleanupTimerId !== null) {
        window.clearTimeout(this._stopCleanupTimerId)
      }
    }
    this._fadeOutTimerId = null
    this._stopCleanupTimerId = null
  }

  _teardownGraphImmediate() {
    this._clearEventTimers()
    this._stopAllTransientEvents({ fadeSec: 0 })

    const graph = this._graph
    this._graph = null
    if (!graph) return

    for (let i = 0; i < graph.sources.length; i += 1) {
      try {
        graph.sources[i].stop()
      } catch {
        // Source may already be stopped
      }
    }

    for (let i = 0; i < graph.nodes.length; i += 1) {
      try {
        graph.nodes[i].disconnect()
      } catch {
        // Node may already be disconnected
      }
    }
  }
}

export default StartScreenAmbienceController
