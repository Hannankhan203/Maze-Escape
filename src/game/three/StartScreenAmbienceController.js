/**
 * Dedicated procedural industrial horror ambience controller for THE ABYSS start screen.
 *
 * Synthesizes an original, dark, slowly evolving subterranean soundscape exclusively
 * via the Web Audio API with zero external audio assets or network requests:
 *   Layer 1 — Industrial Sub-Bass Drone (detuned low oscillators + slow LP & AM drift)
 *   Layer 2 — Underground Ventilation (reused createNoiseBuffer pink noise -> duct rumble & hollow airflow)
 *   Layer 3 — Metallic Resonance (subtle dark partials + narrow-band duct resonance, no piercing highs)
 *   Layer 4 — Sparse Atmospheric Events (infrequent distant structural groans & pressure shifts)
 *
 * Uses separated fadeGain and settingsGain stages so live Settings slider or mute updates
 * can never overwrite or interrupt an in-progress Start Game transition fade-out.
 */

import { createNoiseBuffer } from './audioSynthesis.js'
import {
  getOrCreateSharedAudioContext,
  getSharedAudioContext,
  resumeSharedAudioContext,
  suspendSharedAudioContext,
  unlockSharedAudioContextSync,
} from './sharedAudioContext.js'

export const BASE_START_AMBIENCE_GAIN = 0.34
export const DEFAULT_FADE_IN_SEC = 1.6
export const DEFAULT_FADE_OUT_SEC = 2.2
export const REDUCED_MOTION_FADE_OUT_SEC = 0.25

const MIN_SETTINGS_RAMP_TAU_SEC = 0.055
const ANTI_CLICK_STOP_SEC = 0.025
const FIRST_EVENT_DELAY_MIN_MS = 8500
const FIRST_EVENT_DELAY_MAX_MS = 14500
const NEXT_EVENT_DELAY_MIN_MS = 14000
const NEXT_EVENT_DELAY_MAX_MS = 25000

const START_LAUNCH_TRIGGER_SELECTOR =
  '[data-testid="start-game-btn"], [data-testid="sandbox-start-test-btn"]'

function clamp01(value, fallback = 0) {
  const numeric = Number(value)
  if (!Number.isFinite(numeric)) return fallback
  return Math.max(0, Math.min(1, numeric))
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

function anchorParam(param, now) {
  if (!param) return 0
  const current = Number.isFinite(param.value) ? param.value : 0
  if (typeof param.cancelScheduledValues === 'function') {
    param.cancelScheduledValues(now)
  }
  if (typeof param.setValueAtTime === 'function') {
    param.setValueAtTime(current, now)
  } else {
    param.value = current
  }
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
    this._sparseEventTimerId = null
    this._activeTransientEvents = new Set()
    this._unlockListenersAttached = false
    this._visibilityListenerAttached = false
    this._boundUnlockHandler = null
    this._boundVisibilityHandler = null
    this._eventVariantIndex = 0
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
      this._scheduleNextSparseEvent(true)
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
          this._clearSparseEventTimer()
        } else if (!this._sparseEventTimerId && !this._isTabHidden) {
          this._scheduleNextSparseEvent(true)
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
   * Smoothly fades the start-screen soundtrack to complete silence over `durationSec`
   * (e.g., 2.2s normal motion or 0.25s reduced motion), then stops and disconnects all nodes.
   *
   * Safe when called even if the soundtrack never started (e.g., first click was Start Game).
   */
  fadeOut(durationSec = DEFAULT_FADE_OUT_SEC) {
    if (this._state === 'disposed') return

    this._wantActive = false
    this._operationToken += 1
    this._removeUnlockListeners()
    this._clearSparseEventTimer()
    this._stopAllTransientEvents({ fadeSec: Math.min(0.4, Math.max(0.05, Number(durationSec) || 0.25)) })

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
        if (typeof fadeParam.setValueAtTime === 'function') {
          fadeParam.setValueAtTime(0, now)
        } else {
          fadeParam.value = 0
        }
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
    this._clearSparseEventTimer()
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
    this._clearSparseEventTimer()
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
    this._clearSparseEventTimer()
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
          if (typeof fadeParam.linearRampToValueAtTime === 'function') {
            fadeParam.linearRampToValueAtTime(0, now + 0.08)
          } else {
            setParamSmooth(fadeParam, 0, now, 0.025)
          }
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
  // Procedural Graph Synthesis (4 Atmospheric Layers)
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
    this._scheduleNextSparseEvent(true)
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
      if (typeof param.setValueAtTime === 'function') {
        param.setValueAtTime(targetGain, now)
      } else {
        param.value = targetGain
      }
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

    // Master output stages: mixBus -> fadeGain -> settingsGain -> destination
    const mixBus = trackNode(ctx.createBiquadFilter())
    mixBus.type = 'lowpass'
    mixBus.frequency.value = 1450
    mixBus.Q.value = 0.7

    const fadeGain = trackNode(ctx.createGain())
    fadeGain.gain.value = 0

    const settingsGain = trackNode(ctx.createGain())
    settingsGain.gain.value = computeEffectiveGain(this._audioSettings)

    mixBus.connect(fadeGain)
    fadeGain.connect(settingsGain)
    settingsGain.connect(ctx.destination)

    // -------------------------------------------------------------------------
    // Layer 1 — Industrial Sub-Bass Drone
    // -------------------------------------------------------------------------
    const droneFilter = trackNode(ctx.createBiquadFilter())
    droneFilter.type = 'lowpass'
    droneFilter.frequency.value = 165
    droneFilter.Q.value = 1.15

    const droneAmpGain = trackNode(ctx.createGain())
    droneAmpGain.gain.value = 0.85

    droneFilter.connect(droneAmpGain)
    droneAmpGain.connect(mixBus)

    const droneSpecs = [
      { type: 'sine', freq: 36.71, gain: 0.36 },     // D1 deep subterranean floor
      { type: 'triangle', freq: 54.78, gain: 0.14 }, // Detuned ~A1 hollow industrial hum
      { type: 'sine', freq: 73.68, gain: 0.11 },     // Detuned D2 slow structural beating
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

    // Slow, barely perceptible filter drift (0.043 Hz -> ~23s cycle)
    const droneFilterLfo = trackSource(ctx.createOscillator())
    droneFilterLfo.type = 'sine'
    droneFilterLfo.frequency.value = 0.043
    const droneFilterLfoGain = trackNode(ctx.createGain())
    droneFilterLfoGain.gain.value = 26
    droneFilterLfo.connect(droneFilterLfoGain)
    droneFilterLfoGain.connect(droneFilter.frequency)
    droneFilterLfo.start(now)

    // Slow, non-rhythmic amplitude breathing (0.031 Hz -> ~32s cycle)
    const droneAmpLfo = trackSource(ctx.createOscillator())
    droneAmpLfo.type = 'sine'
    droneAmpLfo.frequency.value = 0.031
    const droneAmpLfoGain = trackNode(ctx.createGain())
    droneAmpLfoGain.gain.value = 0.11
    droneAmpLfo.connect(droneAmpLfoGain)
    droneAmpLfoGain.connect(droneAmpGain.gain)
    droneAmpLfo.start(now)

    // -------------------------------------------------------------------------
    // Layer 2 — Underground Ventilation & Distant Machinery
    // -------------------------------------------------------------------------
    if (!this._noiseBuffer || this._noiseBuffer.sampleRate !== ctx.sampleRate) {
      this._noiseBuffer = createNoiseBuffer(ctx, 4.0)
    }

    if (this._noiseBuffer && typeof ctx.createBufferSource === 'function') {
      const noiseSource = trackSource(ctx.createBufferSource())
      noiseSource.buffer = this._noiseBuffer
      noiseSource.loop = true

      // 2a. Deep subterranean machinery / air-handler rumble
      const rumbleFilter = trackNode(ctx.createBiquadFilter())
      rumbleFilter.type = 'bandpass'
      rumbleFilter.frequency.value = 88
      rumbleFilter.Q.value = 1.65

      const rumbleGain = trackNode(ctx.createGain())
      rumbleGain.gain.value = 0.30

      noiseSource.connect(rumbleFilter)
      rumbleFilter.connect(rumbleGain)
      rumbleGain.connect(mixBus)

      const rumbleLfo = trackSource(ctx.createOscillator())
      rumbleLfo.type = 'sine'
      rumbleLfo.frequency.value = 0.053
      const rumbleLfoGain = trackNode(ctx.createGain())
      rumbleLfoGain.gain.value = 18
      rumbleLfo.connect(rumbleLfoGain)
      rumbleLfoGain.connect(rumbleFilter.frequency)
      rumbleLfo.start(now)

      // 2b. Distant hollow ventilation shaft draft
      const airflowFilter = trackNode(ctx.createBiquadFilter())
      airflowFilter.type = 'bandpass'
      airflowFilter.frequency.value = 350
      airflowFilter.Q.value = 2.8

      const airflowGain = trackNode(ctx.createGain())
      airflowGain.gain.value = 0.095

      noiseSource.connect(airflowFilter)
      airflowFilter.connect(airflowGain)
      if (typeof ctx.createStereoPanner === 'function') {
        const airflowPan = trackNode(ctx.createStereoPanner())
        airflowPan.pan.value = -0.18
        airflowGain.connect(airflowPan)
        airflowPan.connect(mixBus)
      } else {
        airflowGain.connect(mixBus)
      }

      const airflowLfo = trackSource(ctx.createOscillator())
      airflowLfo.type = 'sine'
      airflowLfo.frequency.value = 0.029
      const airflowLfoGain = trackNode(ctx.createGain())
      airflowLfoGain.gain.value = 70
      airflowLfo.connect(airflowLfoGain)
      airflowLfoGain.connect(airflowFilter.frequency)
      airflowLfo.start(now)

      // 3a. Narrow-band metallic ductwork resonance (warm midrange, never piercing)
      const ductResFilter = trackNode(ctx.createBiquadFilter())
      ductResFilter.type = 'bandpass'
      ductResFilter.frequency.value = 510
      ductResFilter.Q.value = 14
      const ductResGain = trackNode(ctx.createGain())
      ductResGain.gain.value = 0.018

      noiseSource.connect(ductResFilter)
      ductResFilter.connect(ductResGain)
      if (typeof ctx.createStereoPanner === 'function') {
        const ductPan = trackNode(ctx.createStereoPanner())
        ductPan.pan.value = 0.22
        ductResGain.connect(ductPan)
        ductPan.connect(mixBus)
      } else {
        ductResGain.connect(mixBus)
      }

      const ductResLfo = trackSource(ctx.createOscillator())
      ductResLfo.type = 'sine'
      ductResLfo.frequency.value = 0.023
      const ductResLfoGain = trackNode(ctx.createGain())
      ductResLfoGain.gain.value = 58
      ductResLfo.connect(ductResLfoGain)
      ductResLfoGain.connect(ductResFilter.frequency)
      ductResLfo.start(now)

      noiseSource.start(now)
    }

    // -------------------------------------------------------------------------
    // Layer 3 — Subtle Dark Metallic Overtones (Slow Evolving Tension)
    // -------------------------------------------------------------------------
    const overtoneSpecs = [
      { freq: 155.56, baseGain: 0.022, lfoFreq: 0.019, lfoDepth: 0.015, pan: 0.24 },  // Eb3 dark tension
      { freq: 219.4, baseGain: 0.013, lfoFreq: 0.013, lfoDepth: 0.009, pan: -0.26 },  // Detuned A3 bulkhead overtone
    ]
    for (let i = 0; i < overtoneSpecs.length; i += 1) {
      const spec = overtoneSpecs[i]
      const osc = trackSource(ctx.createOscillator())
      osc.type = 'sine'
      osc.frequency.value = spec.freq

      const toneFilter = trackNode(ctx.createBiquadFilter())
      toneFilter.type = 'bandpass'
      toneFilter.frequency.value = spec.freq
      toneFilter.Q.value = 2.2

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
      fadeGain,
      settingsGain,
      nodes,
      sources,
    }
  }

  // ---------------------------------------------------------------------------
  // Layer 4 — Sparse Distant Atmospheric Events
  // ---------------------------------------------------------------------------

  _scheduleNextSparseEvent(isInitial = false) {
    this._clearSparseEventTimer()
    if (
      typeof window === 'undefined' ||
      this._state !== 'running' ||
      !this._wantActive ||
      this._isTabHidden ||
      !this._graph ||
      computeEffectiveGain(this._audioSettings) <= 0.0001
    ) {
      return
    }

    const minMs = isInitial ? FIRST_EVENT_DELAY_MIN_MS : NEXT_EVENT_DELAY_MIN_MS
    const maxMs = isInitial ? FIRST_EVENT_DELAY_MAX_MS : NEXT_EVENT_DELAY_MAX_MS
    const delayMs = Math.round(minMs + Math.random() * (maxMs - minMs))

    this._sparseEventTimerId = window.setTimeout(() => {
      this._sparseEventTimerId = null
      this._triggerSparseAtmosphericEvent()
      this._scheduleNextSparseEvent(false)
    }, delayMs)
  }

  _triggerSparseAtmosphericEvent() {
    if (
      this._state !== 'running' ||
      !this._wantActive ||
      this._isTabHidden ||
      !this._graph?.mixBus ||
      !this._ctx ||
      this._ctx.state !== 'running' ||
      computeEffectiveGain(this._audioSettings) <= 0.0001
    ) {
      return
    }

    // Never stack more than 1 sparse event at a time
    if (this._activeTransientEvents.size >= 1) return

    const ctx = this._ctx
    const now = ctx.currentTime || 0
    const variant = this._eventVariantIndex % 2
    this._eventVariantIndex += 1

    const nodes = []
    const sources = []
    const envGain = ctx.createGain()
    envGain.gain.value = 0
    nodes.push(envGain)

    let outputNode = envGain
    if (typeof ctx.createStereoPanner === 'function') {
      const panner = ctx.createStereoPanner()
      panner.pan.value = (Math.random() * 0.8 - 0.4)
      envGain.connect(panner)
      panner.connect(this._graph.mixBus)
      nodes.push(panner)
      outputNode = panner
    } else {
      envGain.connect(this._graph.mixBus)
    }

    let durationSec

    if (variant === 0) {
      // Distant subterranean structural metallic groan (very quiet, long envelope)
      const attackSec = 3.2 + Math.random() * 1.2
      const releaseSec = 4.6 + Math.random() * 1.8
      durationSec = attackSec + releaseSec
      const startFreq = 64 + Math.random() * 18
      const endFreq = startFreq - (4 + Math.random() * 4.5)

      const osc = ctx.createOscillator()
      osc.type = 'triangle'
      osc.frequency.setValueAtTime(startFreq, now)
      osc.frequency.linearRampToValueAtTime(endFreq, now + durationSec)

      const filter = ctx.createBiquadFilter()
      filter.type = 'bandpass'
      filter.frequency.setValueAtTime(145 + Math.random() * 45, now)
      filter.Q.value = 3.6

      osc.connect(filter)
      filter.connect(envGain)
      nodes.push(osc, filter)
      sources.push(osc)

      envGain.gain.setValueAtTime(0, now)
      envGain.gain.linearRampToValueAtTime(0.042, now + attackSec)
      envGain.gain.linearRampToValueAtTime(0, now + durationSec)

      osc.start(now)
      osc.stop(now + durationSec + 0.05)
    } else if (this._noiseBuffer && typeof ctx.createBufferSource === 'function') {
      // Sub-vault pressure shift / distant ventilation surge
      const attackSec = 2.6 + Math.random() * 1.0
      const releaseSec = 4.2 + Math.random() * 1.6
      durationSec = attackSec + releaseSec

      const src = ctx.createBufferSource()
      src.buffer = this._noiseBuffer
      src.loop = true

      const filter = ctx.createBiquadFilter()
      filter.type = 'bandpass'
      filter.frequency.setValueAtTime(290 + Math.random() * 60, now)
      filter.frequency.linearRampToValueAtTime(135 + Math.random() * 30, now + durationSec)
      filter.Q.value = 4.4

      src.connect(filter)
      filter.connect(envGain)
      nodes.push(src, filter)
      sources.push(src)

      envGain.gain.setValueAtTime(0, now)
      envGain.gain.linearRampToValueAtTime(0.048, now + attackSec)
      envGain.gain.linearRampToValueAtTime(0, now + durationSec)

      src.start(now)
      src.stop(now + durationSec + 0.05)
    } else {
      try {
        outputNode.disconnect()
      } catch {
        // Ignore
      }
      return
    }

    const handle = {
      envGain,
      nodes,
      sources,
      cleanupTimerId: null,
    }
    this._activeTransientEvents.add(handle)

    if (typeof window !== 'undefined') {
      handle.cleanupTimerId = window.setTimeout(() => {
        handle.cleanupTimerId = null
        this._disposeTransientEventHandle(handle)
      }, Math.ceil((durationSec + 0.15) * 1000))
    }
  }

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
        if (typeof handle.envGain.gain.linearRampToValueAtTime === 'function') {
          handle.envGain.gain.linearRampToValueAtTime(0, now + fadeSec)
        }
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

  // ---------------------------------------------------------------------------
  // Timers & Teardown Helpers
  // ---------------------------------------------------------------------------

  _clearSparseEventTimer() {
    if (this._sparseEventTimerId !== null && typeof window !== 'undefined') {
      window.clearTimeout(this._sparseEventTimerId)
    }
    this._sparseEventTimerId = null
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
    this._clearSparseEventTimer()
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
