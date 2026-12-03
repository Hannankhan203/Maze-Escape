/**
 * Dedicated procedural claustrophobic horror ambience controller for THE ABYSS Pause Menu.
 *
 * Synthesizes an intimate, oppressive underground facility soundscape exclusively via the
 * Web Audio API (zero external audio files, zero network requests, zero new dependencies).
 *
 * Reuses the singleton shared AudioContext (`sharedAudioContext.js`) and pink-noise buffer
 * generator (`createNoiseBuffer` from `audioSynthesis.js`) without ever creating a duplicate
 * AudioContext or closing the shared context.
 *
 * Activation / Termination contract:
 *   - `startImmediate()`: starts in the same transition with an imperceptible 10 ms anti-click
 *     ramp (no audible fade-in). Idempotent if already running.
 *   - `stopImmediate()`: synchronously cancels event scheduling and detaches the active graph
 *     and transient events before scheduling a 10 ms anti-click drop and 18 ms node teardown
 *     exclusively on the detached retiring graph — safe across rapid Pause -> Resume -> Pause
 *     toggles with zero clicks, zero overlap, and zero leaked sources or timers.
 *   - `setSettings({ muted, master, ambience })`: live-updates the dedicated settingsGain stage
 *     (the sole node connected to ctx.destination). Muting silences all beds, echo returns, and
 *     active transient events and halts scheduling; unmuting resumes if pause remains active.
 *   - `dispose()`: flushes all pending retiring cleanups, stops every source, disconnects every
 *     node, clears every timer, and never closes the shared AudioContext.
 */

import { createNoiseBuffer } from './audioSynthesis.js'
import {
  getOrCreateSharedAudioContext,
  getSharedAudioContext,
  resumeSharedAudioContext,
  unlockSharedAudioContextSync,
} from './sharedAudioContext.js'

export const BASE_PAUSE_AMBIENCE_GAIN = 0.80

const ANTI_CLICK_START_SEC = 0.010
const ANTI_CLICK_STOP_SEC = 0.010
const RETIRING_TEARDOWN_DELAY_MS = 18
const SETTINGS_SMOOTH_TAU_SEC = 0.045

// Unpredictable irregular event intervals (faster initial onset for short pauses, then sparse)
const INDUSTRIAL_FIRST_DELAY_MIN_MS = 2200
const INDUSTRIAL_FIRST_DELAY_MAX_MS = 4800
const INDUSTRIAL_NEXT_DELAY_MIN_MS = 6500
const INDUSTRIAL_NEXT_DELAY_MAX_MS = 15000

const PSYCH_FIRST_DELAY_MIN_MS = 4500
const PSYCH_FIRST_DELAY_MAX_MS = 9000
const PSYCH_NEXT_DELAY_MIN_MS = 9500
const PSYCH_NEXT_DELAY_MAX_MS = 19000

const MAX_CONCURRENT_EVENTS_TOTAL = 2
const MAX_CONCURRENT_EVENTS_PER_CHANNEL = 1

const PAUSE_INDUSTRIAL_EVENT_TYPES = [
  'metallic_knock',
  'rusty_scrape',
  'structural_groan',
  'pipe_surge',
]

const PAUSE_PSYCH_EVENT_TYPES = [
  'breath_whisper',
  'reversed_swell',
  'dissonant_shimmer',
]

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
  return safeMaster * safeAmbience * BASE_PAUSE_AMBIENCE_GAIN
}

function setParamSmooth(param, value, now, tau = SETTINGS_SMOOTH_TAU_SEC) {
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
      // Fall back to linear ramp if previous value was 0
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

function teardownDetachedResources(graph, transientHandles) {
  if (Array.isArray(transientHandles)) {
    for (let i = 0; i < transientHandles.length; i += 1) {
      const handle = transientHandles[i]
      if (!handle) continue
      if (handle.cleanupTimerId !== null && typeof window !== 'undefined') {
        window.clearTimeout(handle.cleanupTimerId)
        handle.cleanupTimerId = null
      }
      for (let s = 0; s < handle.sources.length; s += 1) {
        try {
          handle.sources[s].stop()
        } catch {
          // Source may already be stopped
        }
      }
      for (let n = 0; n < handle.nodes.length; n += 1) {
        try {
          handle.nodes[n].disconnect()
        } catch {
          // Node may already be disconnected
        }
      }
    }
  }

  if (graph) {
    for (let s = 0; s < graph.sources.length; s += 1) {
      try {
        graph.sources[s].stop()
      } catch {
        // Source may already be stopped
      }
    }
    for (let n = 0; n < graph.nodes.length; n += 1) {
      try {
        graph.nodes[n].disconnect()
      } catch {
        // Node may already be disconnected
      }
    }
  }
}

export class PauseMenuAmbienceController {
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
    this._unlockContextSync =
      typeof options.unlockContextSync === 'function'
        ? options.unlockContextSync
        : unlockSharedAudioContextSync

    this._audioSettings = {
      muted: Boolean(options.audioSettings?.muted),
      master: clamp01(options.audioSettings?.master, 0.85),
      ambience: clamp01(options.audioSettings?.ambience, 0.55),
    }

    this._state = 'idle' // 'idle' | 'starting' | 'running' | 'stopped' | 'disposed'
    this._wantActive = false
    this._ctx = null
    this._graph = null
    this._noiseBuffer = null
    this._industrialEventTimerId = null
    this._psychEventTimerId = null
    this._activeTransientEvents = new Set()
    this._retiringCleanups = new Set()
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

  isActive() {
    return (
      (this._state === 'running' || this._state === 'starting') &&
      this._wantActive
    )
  }

  /**
   * Starts pause-menu horror ambience immediately (10 ms imperceptible anti-click ramp,
   * no audible fade-in). Idempotent if already running.
   */
  startImmediate() {
    if (this._state === 'disposed') return
    if (this._isDocumentHidden()) {
      this._wantActive = true
      this._state = 'stopped'
      return
    }

    this._wantActive = true

    // Strictly idempotent when already running with a live graph
    if (this._state === 'running' && this._graph && this._ctx?.state === 'running') {
      return
    }

    const effectiveGain = computeEffectiveGain(this._audioSettings)
    if (effectiveGain <= 0.0001) {
      this._state = 'idle'
      return
    }

    const ctx = this._getContext() || this._getOrCreateContext()
    if (!ctx) {
      this._state = 'idle'
      return
    }
    this._ctx = ctx

    if (ctx.state === 'running' || typeof ctx.state !== 'string') {
      this._startGraphNow()
      return
    }

    // Attempt immediate synchronous unlock and guarded async resume
    this._state = 'starting'
    this._unlockContextSync()
    if (ctx.state === 'running') {
      this._startGraphNow()
      return
    }

    const token = ++this._operationToken
    void Promise.resolve(this._resumeContext({ createIfMissing: false }))
      .then((isRunning) => {
        if (
          token !== this._operationToken ||
          this._state === 'disposed' ||
          !this._wantActive ||
          this._isDocumentHidden()
        ) {
          return
        }
        if (
          isRunning &&
          this._ctx &&
          this._ctx.state === 'running' &&
          computeEffectiveGain(this._audioSettings) > 0.0001
        ) {
          this._startGraphNow()
        }
      })
      .catch(() => {})
  }

  /**
   * Stops pause-menu horror ambience immediately (no audible fade-out).
   * Synchronously cancels event timers and detaches the active graph + transient events
   * so any rapid Pause -> Resume -> Pause sequence starts a clean new graph without
   * ever being torn down by an earlier session's deferred anti-click cleanup.
   */
  stopImmediate() {
    if (this._state === 'disposed') return

    this._wantActive = false
    this._operationToken += 1
    this._clearEventTimers()

    const retiringGraph = this._graph
    this._graph = null

    const retiringEvents = Array.from(this._activeTransientEvents)
    this._activeTransientEvents.clear()

    // Clear per-event natural expiration timers immediately
    for (let i = 0; i < retiringEvents.length; i += 1) {
      const handle = retiringEvents[i]
      if (handle?.cleanupTimerId !== null && typeof window !== 'undefined') {
        window.clearTimeout(handle.cleanupTimerId)
        handle.cleanupTimerId = null
      }
    }

    this._state = 'stopped'

    if (!retiringGraph && retiringEvents.length === 0) {
      return
    }

    const ctx = this._ctx
    const gateParam = retiringGraph?.gateGain?.gain
    const isAudible =
      ctx &&
      (ctx.state === 'running' || typeof ctx.state !== 'string') &&
      gateParam &&
      Number.isFinite(gateParam.value) &&
      gateParam.value > 0.001

    if (isAudible && typeof window !== 'undefined') {
      const now = ctx.currentTime || 0
      anchorParam(gateParam, now)
      rampParamLinear(gateParam, 0, now + ANTI_CLICK_STOP_SEC)

      const cleanupEntry = {
        timerId: null,
        flush: () => {
          if (cleanupEntry.timerId !== null && typeof window !== 'undefined') {
            window.clearTimeout(cleanupEntry.timerId)
            cleanupEntry.timerId = null
          }
          this._retiringCleanups.delete(cleanupEntry)
          teardownDetachedResources(retiringGraph, retiringEvents)
        },
      }
      this._retiringCleanups.add(cleanupEntry)
      cleanupEntry.timerId = window.setTimeout(
        cleanupEntry.flush,
        RETIRING_TEARDOWN_DELAY_MS
      )
      return
    }

    teardownDetachedResources(retiringGraph, retiringEvents)
  }

  /**
   * Live-updates audio settings (`muted`, `master`, `ambience`).
   * Mute silences all beds, echo returns, and active/scheduled transient events.
   * Unmuting while paused immediately restores pause ambience.
   */
  setSettings({ muted, master, ambience } = {}) {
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
          this._silenceActiveTransientEventsNow()
        } else if (!this._isDocumentHidden()) {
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

    // If unmuted or volume raised while pause menu is active, start immediately
    if (this._wantActive && !this._isDocumentHidden() && effectiveGain > 0.0001) {
      this.startImmediate()
    }
  }

  /**
   * Alias for parity with StartScreenAmbienceController.
   */
  setAudioSettings(settings) {
    this.setSettings(settings)
  }

  /**
   * Permanently disposes this controller instance (timers, active & retiring graphs).
   * NEVER closes the shared AudioContext.
   */
  dispose() {
    if (this._state === 'disposed') return
    this._wantActive = false
    this._operationToken += 1
    this._clearEventTimers()

    // Synchronously flush any pending retiring graph cleanups
    const pendingRetiring = Array.from(this._retiringCleanups)
    for (let i = 0; i < pendingRetiring.length; i += 1) {
      pendingRetiring[i].flush()
    }
    this._retiringCleanups.clear()

    const activeGraph = this._graph
    this._graph = null
    const activeEvents = Array.from(this._activeTransientEvents)
    this._activeTransientEvents.clear()
    teardownDetachedResources(activeGraph, activeEvents)

    this._noiseBuffer = null
    this._ctx = null
    this._state = 'disposed'
  }

  // ---------------------------------------------------------------------------
  // Internal Graph Construction & Mastering Chain
  // ---------------------------------------------------------------------------

  _isDocumentHidden() {
    return (
      typeof document !== 'undefined' &&
      Boolean(document.hidden || document.visibilityState === 'hidden')
    )
  }

  _startGraphNow() {
    if (this._state === 'disposed' || !this._wantActive || this._isDocumentHidden()) return
    if (!this._ctx || (typeof this._ctx.state === 'string' && this._ctx.state !== 'running')) {
      return
    }
    if (computeEffectiveGain(this._audioSettings) <= 0.0001) {
      this._state = 'idle'
      return
    }

    if (!this._graph) {
      const built = this._buildAudioGraph(this._ctx)
      if (!built) return
      this._graph = built
    }

    this._state = 'running'
    this._syncSettingsGain({ immediate: true })

    // Immediate activation with imperceptible 10 ms anti-click ramp (zero audible fade-in)
    const now = this._ctx.currentTime || 0
    const gateParam = this._graph.gateGain?.gain
    if (gateParam) {
      if (typeof gateParam.cancelScheduledValues === 'function') {
        gateParam.cancelScheduledValues(now)
      }
      setParamAt(gateParam, 0, now)
      rampParamLinear(gateParam, 1.0, now + ANTI_CLICK_START_SEC)
    }

    this._scheduleNextIndustrialEvent(true)
    this._scheduleNextPsychEvent(true)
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
      setParamSmooth(param, targetGain, now, SETTINGS_SMOOTH_TAU_SEC)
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
    // Master Tone-Shaping, Laptop-Speaker Clarity & Headroom Protection Chain:
    //   mixBus -> subHighpass (45 Hz) -> presenceEQ (+4.8 dB @ 760 Hz)
    //          -> warmLowpass (3900 Hz) -> compressor -> gateGain -> settingsGain -> destination
    // -------------------------------------------------------------------------
    const mixBus = trackNode(ctx.createGain())
    mixBus.gain.value = 1.0

    const subHighpass = trackNode(ctx.createBiquadFilter())
    subHighpass.type = 'highpass'
    subHighpass.frequency.value = 45
    subHighpass.Q.value = 0.7

    const presenceEq = trackNode(ctx.createBiquadFilter())
    presenceEq.type = 'peaking'
    presenceEq.frequency.value = 760
    presenceEq.Q.value = 0.65
    if (presenceEq.gain) {
      presenceEq.gain.value = 4.8
    }

    const warmLowpass = trackNode(ctx.createBiquadFilter())
    warmLowpass.type = 'lowpass'
    warmLowpass.frequency.value = 3900
    warmLowpass.Q.value = 0.7

    const gateGain = trackNode(ctx.createGain())
    gateGain.gain.value = 0

    const settingsGain = trackNode(ctx.createGain())
    settingsGain.gain.value = computeEffectiveGain(this._audioSettings)

    mixBus.connect(subHighpass)
    subHighpass.connect(presenceEq)
    presenceEq.connect(warmLowpass)

    if (typeof ctx.createDynamicsCompressor === 'function') {
      const compressor = trackNode(ctx.createDynamicsCompressor())
      if (compressor.threshold) compressor.threshold.value = -14
      if (compressor.knee) compressor.knee.value = 12
      if (compressor.ratio) compressor.ratio.value = 5.5
      if (compressor.attack) compressor.attack.value = 0.006
      if (compressor.release) compressor.release.value = 0.20
      warmLowpass.connect(compressor)
      compressor.connect(gateGain)
    } else {
      warmLowpass.connect(gateGain)
    }

    gateGain.connect(settingsGain)
    settingsGain.connect(ctx.destination)

    // -------------------------------------------------------------------------
    // Tight Claustrophobic Vault Reflection Send (Pre-gateGain & Pre-settingsGain)
    // Shorter, darker delays (0.14s / 0.23s) create an oppressive enclosed chamber.
    // -------------------------------------------------------------------------
    const vaultEchoSend = trackNode(ctx.createGain())
    vaultEchoSend.gain.value = 0.40

    if (typeof ctx.createDelay === 'function') {
      const delaySpecs = [
        { time: 0.14, cutoff: 1450, feedback: 0.30, pan: -0.32 },
        { time: 0.23, cutoff: 1150, feedback: 0.26, pan: 0.32 },
      ]
      for (let i = 0; i < delaySpecs.length; i += 1) {
        const spec = delaySpecs[i]
        const delay = trackNode(ctx.createDelay(1.0))
        if (delay.delayTime) delay.delayTime.value = spec.time

        const dampFilter = trackNode(ctx.createBiquadFilter())
        dampFilter.type = 'lowpass'
        dampFilter.frequency.value = spec.cutoff
        dampFilter.Q.value = 0.75

        const feedbackGain = trackNode(ctx.createGain())
        feedbackGain.gain.value = spec.feedback

        const wetGain = trackNode(ctx.createGain())
        wetGain.gain.value = 0.56

        vaultEchoSend.connect(delay)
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
      vaultEchoSend.connect(mixBus)
    }

    // Dedicated event bus routed to both dry mix and tight vault reflections
    const eventBus = trackNode(ctx.createGain())
    eventBus.gain.value = 1.0
    eventBus.connect(mixBus)

    const eventEchoTap = trackNode(ctx.createGain())
    eventEchoTap.gain.value = 0.68
    eventBus.connect(eventEchoTap)
    eventEchoTap.connect(vaultEchoSend)

    // -------------------------------------------------------------------------
    // Layer 1 — Oppressive Industrial Pressure Drone (Close & Dense)
    // Tuned in dark F#/C# subterranean harmonics with midrange presence for small speakers.
    // -------------------------------------------------------------------------
    const droneFilter = trackNode(ctx.createBiquadFilter())
    droneFilter.type = 'lowpass'
    droneFilter.frequency.value = 310
    droneFilter.Q.value = 1.35

    const droneAmpGain = trackNode(ctx.createGain())
    droneAmpGain.gain.value = 0.86

    droneFilter.connect(droneAmpGain)
    droneAmpGain.connect(mixBus)

    const droneSpecs = [
      { type: 'sine', freq: 46.25, gain: 0.25 },       // F#1 deep enclosed floor
      { type: 'triangle', freq: 69.12, gain: 0.21 },   // Detuned C#2 claustrophobic pressure hum
      { type: 'sawtooth', freq: 103.65, gain: 0.095 }, // G#2 dense industrial grit (laptop-audible)
      { type: 'sine', freq: 138.90, gain: 0.105 },     // Detuned C#3 slow beating body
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

    const droneFilterLfo = trackSource(ctx.createOscillator())
    droneFilterLfo.type = 'sine'
    droneFilterLfo.frequency.value = 0.039
    const droneFilterLfoGain = trackNode(ctx.createGain())
    droneFilterLfoGain.gain.value = 78
    droneFilterLfo.connect(droneFilterLfoGain)
    droneFilterLfoGain.connect(droneFilter.frequency)
    droneFilterLfo.start(now)

    const droneAmpLfo = trackSource(ctx.createOscillator())
    droneAmpLfo.type = 'sine'
    droneAmpLfo.frequency.value = 0.027
    const droneAmpLfoGain = trackNode(ctx.createGain())
    droneAmpLfoGain.gain.value = 0.13
    droneAmpLfo.connect(droneAmpLfoGain)
    droneAmpLfoGain.connect(droneAmpGain.gain)
    droneAmpLfo.start(now)

    // -------------------------------------------------------------------------
    // Layer 2 — Close Ventilation Duct Rumble, Hollow Pipe & Cold Metallic Shaft
    // -------------------------------------------------------------------------
    if (!this._noiseBuffer || this._noiseBuffer.sampleRate !== ctx.sampleRate) {
      this._noiseBuffer = createNoiseBuffer(ctx, 4.0)
    }

    if (this._noiseBuffer && typeof ctx.createBufferSource === 'function') {
      const noiseSource = trackSource(ctx.createBufferSource())
      noiseSource.buffer = this._noiseBuffer
      noiseSource.loop = true

      // 2a. Close underground duct rumble
      const ductFilter = trackNode(ctx.createBiquadFilter())
      ductFilter.type = 'bandpass'
      ductFilter.frequency.value = 125
      ductFilter.Q.value = 1.65

      const ductGain = trackNode(ctx.createGain())
      ductGain.gain.value = 0.26

      noiseSource.connect(ductFilter)
      ductFilter.connect(ductGain)
      ductGain.connect(mixBus)

      const ductLfo = trackSource(ctx.createOscillator())
      ductLfo.type = 'sine'
      ductLfo.frequency.value = 0.051
      const ductLfoGain = trackNode(ctx.createGain())
      ductLfoGain.gain.value = 26
      ductLfo.connect(ductLfoGain)
      ductLfoGain.connect(ductFilter.frequency)
      ductLfo.start(now)

      // 2b. Cold metallic shaft ambience
      const shaftFilter = trackNode(ctx.createBiquadFilter())
      shaftFilter.type = 'bandpass'
      shaftFilter.frequency.value = 440
      shaftFilter.Q.value = 3.0

      const shaftGain = trackNode(ctx.createGain())
      shaftGain.gain.value = 0.125

      noiseSource.connect(shaftFilter)
      shaftFilter.connect(shaftGain)
      if (typeof ctx.createStereoPanner === 'function') {
        const shaftPan = trackNode(ctx.createStereoPanner())
        shaftPan.pan.value = -0.24
        shaftGain.connect(shaftPan)
        shaftPan.connect(mixBus)
      } else {
        shaftGain.connect(mixBus)
      }

      const shaftLfo = trackSource(ctx.createOscillator())
      shaftLfo.type = 'sine'
      shaftLfo.frequency.value = 0.025
      const shaftLfoGain = trackNode(ctx.createGain())
      shaftLfoGain.gain.value = 88
      shaftLfo.connect(shaftLfoGain)
      shaftLfoGain.connect(shaftFilter.frequency)
      shaftLfo.start(now)

      // 2c. Hollow pipe resonance (audible on small laptop speakers)
      const pipeFilter = trackNode(ctx.createBiquadFilter())
      pipeFilter.type = 'bandpass'
      pipeFilter.frequency.value = 665
      pipeFilter.Q.value = 12.5

      const pipeGain = trackNode(ctx.createGain())
      pipeGain.gain.value = 0.052

      noiseSource.connect(pipeFilter)
      pipeFilter.connect(pipeGain)
      if (typeof ctx.createStereoPanner === 'function') {
        const pipePan = trackNode(ctx.createStereoPanner())
        pipePan.pan.value = 0.26
        pipeGain.connect(pipePan)
        pipePan.connect(mixBus)
        pipePan.connect(vaultEchoSend)
      } else {
        pipeGain.connect(mixBus)
        pipeGain.connect(vaultEchoSend)
      }

      const pipeLfo = trackSource(ctx.createOscillator())
      pipeLfo.type = 'sine'
      pipeLfo.frequency.value = 0.017
      const pipeLfoGain = trackNode(ctx.createGain())
      pipeLfoGain.gain.value = 72
      pipeLfo.connect(pipeLfoGain)
      pipeLfoGain.connect(pipeFilter.frequency)
      pipeLfo.start(now)

      noiseSource.start(now)
    }

    // -------------------------------------------------------------------------
    // Layer 3 — Tight Claustrophobic Dissonant Tonal Bed
    // Minor-second & tritone cluster breathing uneasily in the midrange.
    // -------------------------------------------------------------------------
    const dissonantSpecs = [
      { freq: 196.0, baseGain: 0.036, lfoFreq: 0.019, lfoDepth: 0.022, pan: -0.26 },  // G3 tense minor-second against F#
      { freq: 207.65, baseGain: 0.028, lfoFreq: 0.014, lfoDepth: 0.018, pan: 0.28 },  // G#3 beating cluster
      { freq: 277.18, baseGain: 0.022, lfoFreq: 0.011, lfoDepth: 0.015, pan: -0.14 }, // C#4 hollow steel overtone
    ]
    for (let i = 0; i < dissonantSpecs.length; i += 1) {
      const spec = dissonantSpecs[i]
      const osc = trackSource(ctx.createOscillator())
      osc.type = 'sine'
      osc.frequency.value = spec.freq

      const toneFilter = trackNode(ctx.createBiquadFilter())
      toneFilter.type = 'bandpass'
      toneFilter.frequency.value = spec.freq
      toneFilter.Q.value = 2.6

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
      vaultEchoSend,
      gateGain,
      settingsGain,
      nodes,
      sources,
    }
  }

  // ---------------------------------------------------------------------------
  // Sparse Unpredictable Environmental Events
  // ---------------------------------------------------------------------------

  _canScheduleEvents() {
    return Boolean(
      typeof window !== 'undefined' &&
        this._state === 'running' &&
        this._wantActive &&
        !this._isDocumentHidden() &&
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
      this._triggerIndustrialEvent()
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
      this._triggerPsychologicalEvent()
      this._scheduleNextPsychEvent(false)
    }, delayMs)
  }

  _createEventHandle(channel) {
    const ctx = this._ctx
    const nodes = []
    const sources = []

    const envGain = ctx.createGain()
    envGain.gain.value = 0
    nodes.push(envGain)

    if (typeof ctx.createStereoPanner === 'function') {
      const panner = ctx.createStereoPanner()
      panner.pan.value = randomBetween(-0.62, 0.62)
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

  _triggerIndustrialEvent(forcedType = null) {
    if (
      !this._canScheduleEvents() ||
      !this._graph?.eventBus ||
      !this._ctx ||
      (typeof this._ctx.state === 'string' && this._ctx.state !== 'running')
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
      forcedType && PAUSE_INDUSTRIAL_EVENT_TYPES.includes(forcedType)
        ? forcedType
        : pickNonRepeating(PAUSE_INDUSTRIAL_EVENT_TYPES, this._lastIndustrialType)
    this._lastIndustrialType = eventType

    const intensity = randomBetween(0.58, 1.0)
    const ctx = this._ctx
    const now = ctx.currentTime || 0
    const handle = this._createEventHandle('industrial')
    let durationSec

    if (eventType === 'metallic_knock') {
      // Distant heavy metallic knocks echoing off enclosed walls (1 to 3 irregular hits)
      const hitCount = Math.random() < 0.45 ? 1 : Math.random() < 0.72 ? 2 : 3
      const baseFreq = randomBetween(230, 390)
      const partialRatios = [1.0, 1.84, 2.91, 4.28]
      let cursor = now
      let maxEnd = now + 1.1

      setParamAt(handle.envGain.gain, 1.0, now)

      for (let h = 0; h < hitCount; h += 1) {
        const hitStart = cursor
        const hitAmp = (h === 0 ? 1.0 : randomBetween(0.46, 0.84)) * intensity
        const ringSec = randomBetween(0.58, 1.2)

        for (let p = 0; p < partialRatios.length; p += 1) {
          const osc = ctx.createOscillator()
          osc.type = p === 0 ? 'triangle' : 'sine'
          osc.frequency.value = baseFreq * partialRatios[p] * randomBetween(0.97, 1.03)

          const partGain = ctx.createGain()
          const peak = (0.145 / (p + 1)) * hitAmp
          setParamAt(partGain.gain, 0.0001, hitStart)
          rampParamLinear(partGain.gain, peak, hitStart + 0.006)
          rampParamExp(partGain.gain, 0.0001, hitStart + ringSec / (1 + p * 0.35))
          setParamAt(partGain.gain, 0, hitStart + ringSec + 0.02)

          osc.connect(partGain)
          partGain.connect(handle.envGain)
          osc.start(hitStart)
          osc.stop(hitStart + ringSec + 0.05)
          handle.nodes.push(osc, partGain)
          handle.sources.push(osc)
        }

        if (this._noiseBuffer && typeof ctx.createBufferSource === 'function') {
          const strikeSrc = ctx.createBufferSource()
          strikeSrc.buffer = this._noiseBuffer
          strikeSrc.loop = false

          const strikeFilter = ctx.createBiquadFilter()
          strikeFilter.type = 'bandpass'
          strikeFilter.frequency.value = randomBetween(880, 1600)
          strikeFilter.Q.value = 2.5

          const strikeGain = ctx.createGain()
          setParamAt(strikeGain.gain, 0.0001, hitStart)
          rampParamLinear(strikeGain.gain, 0.21 * hitAmp, hitStart + 0.005)
          rampParamExp(strikeGain.gain, 0.0001, hitStart + 0.13)
          setParamAt(strikeGain.gain, 0, hitStart + 0.15)

          strikeSrc.connect(strikeFilter)
          strikeFilter.connect(strikeGain)
          strikeGain.connect(handle.envGain)
          strikeSrc.start(hitStart)
          strikeSrc.stop(hitStart + 0.17)
          handle.nodes.push(strikeSrc, strikeFilter, strikeGain)
          handle.sources.push(strikeSrc)
        }

        maxEnd = Math.max(maxEnd, hitStart + ringSec + 0.1)
        cursor += randomBetween(0.24, 0.65)
      }

      durationSec = Math.max(1.3, maxEnd - now)
    } else if (eventType === 'rusty_scrape') {
      // Slow rusty scraping & strained structural creaking
      const attackSec = randomBetween(0.65, 1.25)
      const holdSec = randomBetween(0.8, 1.55)
      const releaseSec = randomBetween(1.4, 2.4)
      durationSec = attackSec + holdSec + releaseSec

      const creakOsc = ctx.createOscillator()
      creakOsc.type = 'sawtooth'
      const startPitch = randomBetween(112, 185)
      setParamAt(creakOsc.frequency, startPitch, now)
      rampParamLinear(creakOsc.frequency, startPitch * randomBetween(0.72, 0.89), now + durationSec)

      const fmLfo = ctx.createOscillator()
      fmLfo.type = 'sine'
      fmLfo.frequency.value = randomBetween(5.5, 11.0)
      const fmDepth = ctx.createGain()
      fmDepth.gain.value = randomBetween(11, 23)
      fmLfo.connect(fmDepth)
      fmDepth.connect(creakOsc.frequency)

      const creakFilter = ctx.createBiquadFilter()
      creakFilter.type = 'bandpass'
      setParamAt(creakFilter.frequency, randomBetween(640, 980), now)
      rampParamLinear(creakFilter.frequency, randomBetween(370, 560), now + durationSec)
      creakFilter.Q.value = 6.8

      const creakGain = ctx.createGain()
      creakGain.gain.value = 0.56

      creakOsc.connect(creakFilter)
      creakFilter.connect(creakGain)
      creakGain.connect(handle.envGain)
      creakOsc.start(now)
      fmLfo.start(now)
      creakOsc.stop(now + durationSec + 0.05)
      fmLfo.stop(now + durationSec + 0.05)
      handle.nodes.push(creakOsc, fmLfo, fmDepth, creakFilter, creakGain)
      handle.sources.push(creakOsc, fmLfo)

      if (this._noiseBuffer && typeof ctx.createBufferSource === 'function') {
        const dragSrc = ctx.createBufferSource()
        dragSrc.buffer = this._noiseBuffer
        dragSrc.loop = true

        const dragFilter = ctx.createBiquadFilter()
        dragFilter.type = 'bandpass'
        setParamAt(dragFilter.frequency, randomBetween(920, 1500), now)
        rampParamLinear(dragFilter.frequency, randomBetween(560, 880), now + durationSec)
        dragFilter.Q.value = 11.5

        const dragGain = ctx.createGain()
        dragGain.gain.value = 0.64

        dragSrc.connect(dragFilter)
        dragFilter.connect(dragGain)
        dragGain.connect(handle.envGain)
        dragSrc.start(now)
        dragSrc.stop(now + durationSec + 0.05)
        handle.nodes.push(dragSrc, dragFilter, dragGain)
        handle.sources.push(dragSrc)
      }

      const peak = 0.21 * intensity
      setParamAt(handle.envGain.gain, 0, now)
      rampParamLinear(handle.envGain.gain, peak, now + attackSec)
      rampParamLinear(handle.envGain.gain, peak * 0.72, now + attackSec + holdSec)
      rampParamLinear(handle.envGain.gain, 0, now + durationSec)
    } else if (eventType === 'pipe_surge') {
      // Hollow underground pipe resonance pressure surge
      const attackSec = randomBetween(0.95, 1.6)
      const releaseSec = randomBetween(2.4, 3.8)
      durationSec = attackSec + releaseSec

      if (this._noiseBuffer && typeof ctx.createBufferSource === 'function') {
        const src = ctx.createBufferSource()
        src.buffer = this._noiseBuffer
        src.loop = true

        const f1 = randomBetween(350, 520)
        const pipe1 = ctx.createBiquadFilter()
        pipe1.type = 'bandpass'
        setParamAt(pipe1.frequency, f1, now)
        rampParamLinear(pipe1.frequency, f1 * 0.84, now + durationSec)
        pipe1.Q.value = 13.5

        const f2 = f1 * randomBetween(1.9, 2.16)
        const pipe2 = ctx.createBiquadFilter()
        pipe2.type = 'bandpass'
        setParamAt(pipe2.frequency, f2, now)
        rampParamLinear(pipe2.frequency, f2 * 0.85, now + durationSec)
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

      const peak = 0.23 * intensity
      setParamAt(handle.envGain.gain, 0, now)
      rampParamLinear(handle.envGain.gain, peak, now + attackSec)
      rampParamLinear(handle.envGain.gain, 0, now + durationSec)
    } else {
      // 'structural_groan': Low-mid enclosed vault bulkhead groan
      const attackSec = randomBetween(2.1, 3.2)
      const releaseSec = randomBetween(3.4, 4.8)
      durationSec = attackSec + releaseSec
      const startFreq = randomBetween(70, 94)
      const endFreq = startFreq * randomBetween(0.85, 0.92)

      const osc1 = ctx.createOscillator()
      osc1.type = 'triangle'
      setParamAt(osc1.frequency, startFreq, now)
      rampParamLinear(osc1.frequency, endFreq, now + durationSec)

      const osc2 = ctx.createOscillator()
      osc2.type = 'sine'
      setParamAt(osc2.frequency, startFreq * 2.01, now)
      rampParamLinear(osc2.frequency, endFreq * 1.99, now + durationSec)
      const osc2Gain = ctx.createGain()
      osc2Gain.gain.value = 0.48

      const filter = ctx.createBiquadFilter()
      filter.type = 'bandpass'
      filter.frequency.value = randomBetween(195, 285)
      filter.Q.value = 2.5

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

  _triggerPsychologicalEvent(forcedType = null) {
    if (
      !this._canScheduleEvents() ||
      !this._graph?.eventBus ||
      !this._ctx ||
      (typeof this._ctx.state === 'string' && this._ctx.state !== 'running')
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
      forcedType && PAUSE_PSYCH_EVENT_TYPES.includes(forcedType)
        ? forcedType
        : pickNonRepeating(PAUSE_PSYCH_EVENT_TYPES, this._lastPsychType)
    this._lastPsychType = eventType

    const intensity = randomBetween(0.6, 1.0)
    const ctx = this._ctx
    const now = ctx.currentTime || 0
    const handle = this._createEventHandle('psych')
    let durationSec

    if (eventType === 'breath_whisper') {
      // Unsettling nonverbal distant breath/whisper formant texture (no intelligible speech)
      const inhaleSec = randomBetween(0.65, 1.15)
      const exhaleSec = randomBetween(1.2, 2.0)
      durationSec = inhaleSec + exhaleSec

      if (this._noiseBuffer && typeof ctx.createBufferSource === 'function') {
        const breathSrc = ctx.createBufferSource()
        breathSrc.buffer = this._noiseBuffer
        breathSrc.loop = true

        const formant1 = ctx.createBiquadFilter()
        formant1.type = 'bandpass'
        setParamAt(formant1.frequency, randomBetween(560, 720), now)
        rampParamLinear(formant1.frequency, randomBetween(400, 510), now + durationSec)
        formant1.Q.value = 6.4

        const formant2 = ctx.createBiquadFilter()
        formant2.type = 'bandpass'
        setParamAt(formant2.frequency, randomBetween(1500, 1980), now)
        rampParamLinear(formant2.frequency, randomBetween(1100, 1450), now + durationSec)
        formant2.Q.value = 7.6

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
    } else if (eventType === 'reversed_swell') {
      // Short concave rising backward-tape atmospheric swell dropping cleanly into vault echo
      const swellSec = randomBetween(2.2, 3.5)
      const cutoffSec = 0.04
      durationSec = swellSec + cutoffSec

      const rootFreq = randomBetween(235, 305)
      const oscA = ctx.createOscillator()
      oscA.type = 'sine'
      oscA.frequency.value = rootFreq

      const oscB = ctx.createOscillator()
      oscB.type = 'triangle'
      oscB.frequency.value = rootFreq * 1.4142

      const swellFilter = ctx.createBiquadFilter()
      swellFilter.type = 'bandpass'
      setParamAt(swellFilter.frequency, 440, now)
      rampParamLinear(swellFilter.frequency, 1500, now + swellSec)
      swellFilter.Q.value = 2.8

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
        setParamAt(airFilter.frequency, 640, now)
        rampParamLinear(airFilter.frequency, 1950, now + swellSec)
        airFilter.Q.value = 3.4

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

      const peak = 0.21 * intensity
      setParamAt(handle.envGain.gain, 0.0001, now)
      rampParamLinear(handle.envGain.gain, peak * 0.14, now + swellSec * 0.5)
      rampParamExp(handle.envGain.gain, peak, now + swellSec)
      rampParamLinear(handle.envGain.gain, 0, now + durationSec)
    } else {
      // 'dissonant_shimmer': Brief dissonant midrange metallic shimmer
      const attackSec = randomBetween(1.4, 2.3)
      const holdSec = randomBetween(0.7, 1.3)
      const releaseSec = randomBetween(2.0, 3.2)
      durationSec = attackSec + holdSec + releaseSec

      const baseNote = Math.random() < 0.5 ? 392.0 : 493.88
      const osc1 = ctx.createOscillator()
      osc1.type = 'sine'
      osc1.frequency.value = baseNote

      const osc2 = ctx.createOscillator()
      osc2.type = 'triangle'
      osc2.frequency.value = baseNote * 1.0595 // Tense minor-second beating

      const filter = ctx.createBiquadFilter()
      filter.type = 'bandpass'
      filter.frequency.value = baseNote * 1.03
      filter.Q.value = 3.4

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
      rampParamLinear(handle.envGain.gain, peak * 0.82, now + attackSec + holdSec)
      rampParamLinear(handle.envGain.gain, 0, now + durationSec)
    }

    this._registerEventHandle(handle, durationSec)
    return eventType
  }

  _silenceActiveTransientEventsNow() {
    if (this._activeTransientEvents.size === 0) return
    const handles = Array.from(this._activeTransientEvents)
    this._activeTransientEvents.clear()

    const ctx = this._ctx
    if (ctx && (ctx.state === 'running' || typeof ctx.state !== 'string') && typeof window !== 'undefined') {
      const now = ctx.currentTime || 0
      for (let i = 0; i < handles.length; i += 1) {
        const handle = handles[i]
        if (handle.cleanupTimerId !== null) {
          window.clearTimeout(handle.cleanupTimerId)
          handle.cleanupTimerId = null
        }
        if (handle.envGain?.gain) {
          anchorParam(handle.envGain.gain, now)
          rampParamLinear(handle.envGain.gain, 0, now + ANTI_CLICK_STOP_SEC)
        }
      }
      const cleanupEntry = {
        timerId: null,
        flush: () => {
          if (cleanupEntry.timerId !== null && typeof window !== 'undefined') {
            window.clearTimeout(cleanupEntry.timerId)
            cleanupEntry.timerId = null
          }
          this._retiringCleanups.delete(cleanupEntry)
          teardownDetachedResources(null, handles)
        },
      }
      this._retiringCleanups.add(cleanupEntry)
      cleanupEntry.timerId = window.setTimeout(cleanupEntry.flush, RETIRING_TEARDOWN_DELAY_MS)
      return
    }

    teardownDetachedResources(null, handles)
  }

  _disposeTransientEventHandle(handle) {
    if (!handle) return
    this._activeTransientEvents.delete(handle)
    teardownDetachedResources(null, [handle])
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
}

export default PauseMenuAmbienceController
