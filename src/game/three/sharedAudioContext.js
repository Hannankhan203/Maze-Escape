/**
 * Lightweight shared Web Audio API AudioContext lifecycle helper.
 *
 * Ensures THE ABYSS creates at most one browser AudioContext and reuses it
 * across the start-screen ambience controller and gameplay HorrorAudioEngine.
 * Safe in headless/Node environments (no browser global access at import time).
 */

let sharedContext = null
let boundStateChangeHandler = null

function resolveAudioContextConstructor() {
  if (typeof window === 'undefined') return null
  return window.AudioContext || window.webkitAudioContext || null
}

function detachStateListener(ctx) {
  if (!ctx || !boundStateChangeHandler) return
  if (typeof ctx.removeEventListener === 'function') {
    try {
      ctx.removeEventListener('statechange', boundStateChangeHandler)
    } catch {
      // Ignore cleanup errors in non-standard AudioContext implementations
    }
  }
  boundStateChangeHandler = null
}

function attachStateListener(ctx) {
  if (!ctx || typeof ctx.addEventListener !== 'function') return
  boundStateChangeHandler = () => {
    if (sharedContext === ctx && ctx.state === 'closed') {
      detachStateListener(ctx)
      sharedContext = null
    }
  }
  try {
    ctx.addEventListener('statechange', boundStateChangeHandler)
  } catch {
    boundStateChangeHandler = null
  }
}

/**
 * Returns true if the current runtime exposes Web Audio AudioContext.
 */
export function isWebAudioSupported() {
  return Boolean(resolveAudioContextConstructor())
}

/**
 * Returns the currently active shared AudioContext if one exists and is not closed.
 * Does NOT lazily create a new context.
 */
export function getSharedAudioContext() {
  if (!sharedContext) return null
  if (sharedContext.state === 'closed') {
    detachStateListener(sharedContext)
    sharedContext = null
    return null
  }
  return sharedContext
}

/**
 * Returns the singleton shared AudioContext, creating it lazily on demand.
 * Returns null cleanly when Web Audio API is unavailable.
 */
export function getOrCreateSharedAudioContext() {
  const existing = getSharedAudioContext()
  if (existing) return existing

  const AudioCtx = resolveAudioContextConstructor()
  if (!AudioCtx) return null

  try {
    const ctx = new AudioCtx()
    if (!ctx) return null
    sharedContext = ctx
    attachStateListener(ctx)
    return ctx
  } catch {
    return null
  }
}

/**
 * Returns the current state string of the shared AudioContext, or 'unavailable'.
 */
export function getSharedAudioContextState() {
  const ctx = getSharedAudioContext()
  if (!ctx) return 'unavailable'
  return typeof ctx.state === 'string' ? ctx.state : 'running'
}

/**
 * Synchronously acquires (creating lazily if needed) and initiates resume on
 * the shared AudioContext inside a user-gesture call stack.
 * Never throws and never leaves an unhandled promise rejection.
 */
export function unlockSharedAudioContextSync() {
  const ctx = getOrCreateSharedAudioContext()
  if (!ctx) return null

  if (ctx.state === 'suspended' && typeof ctx.resume === 'function') {
    try {
      const result = ctx.resume()
      if (result && typeof result.catch === 'function') {
        result.catch(() => {})
      }
    } catch {
      // Ignore browser autoplay / restricted state errors
    }
  }

  return ctx
}

/**
 * Safely resumes the shared AudioContext, optionally creating it first.
 * Always resolves to a boolean indicating whether the context is running.
 */
export async function resumeSharedAudioContext({ createIfMissing = false } = {}) {
  const ctx = createIfMissing
    ? getOrCreateSharedAudioContext()
    : getSharedAudioContext()
  if (!ctx) return false

  if (ctx.state === 'running' || typeof ctx.state !== 'string') {
    return true
  }

  if (ctx.state === 'closed') {
    detachStateListener(ctx)
    if (sharedContext === ctx) {
      sharedContext = null
    }
    return false
  }

  if (typeof ctx.resume !== 'function') {
    return false
  }

  try {
    await ctx.resume()
  } catch {
    return false
  }

  return ctx.state === 'running'
}

/**
 * Safely suspends the shared AudioContext if it is currently running.
 * Only call when no audio subsystem (start-screen ambience or gameplay) needs it.
 * Always resolves to a boolean indicating whether suspension succeeded or was unnecessary.
 */
export async function suspendSharedAudioContext() {
  const ctx = getSharedAudioContext()
  if (!ctx) return true
  if (ctx.state !== 'running') return true
  if (typeof ctx.suspend !== 'function') return false

  try {
    await ctx.suspend()
  } catch {
    return false
  }

  return ctx.state === 'suspended'
}
