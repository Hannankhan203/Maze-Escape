const MOBILE_TOUCH_UA_PATTERN =
  /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini|Tablet|Mobile|Silk|Kindle|PlayBook/i

const TOUCH_MEDIA_QUERIES = [
  '(any-pointer: coarse)',
  '(pointer: coarse)',
  '(hover: none) and (pointer: coarse)',
]

// Latched permanently for the current browser page session once touch hardware is observed.
let sessionTouchLocked = false

function resolveEnv(env = {}) {
  const win =
    env.win !== undefined
      ? env.win
      : typeof window !== 'undefined'
        ? window
        : null
  const nav =
    env.nav !== undefined
      ? env.nav
      : win?.navigator !== undefined
        ? win.navigator
        : typeof navigator !== 'undefined'
          ? navigator
          : null
  const doc =
    env.doc !== undefined
      ? env.doc
      : win?.document !== undefined
        ? win.document
        : typeof document !== 'undefined'
          ? document
          : null

  return { win, nav, doc }
}

function isGlobalBrowserEnv(win) {
  return typeof window !== 'undefined' && win === window
}

function safeMatchMedia(win, query) {
  if (!win || typeof win.matchMedia !== 'function') {
    return null
  }
  try {
    return win.matchMedia(query)
  } catch {
    return null
  }
}

/**
 * Synchronously inspects hardware, browser pointer media queries, legacy touch APIs,
 * and mobile/tablet user-agent hints to determine if the device has touch-screen capability.
 *
 * Intentionally does NOT allow `(hover: hover) and (pointer: fine)` to override positive
 * touch hardware signals (critical for touchscreen laptops and Windows 2-in-1s).
 */
export function inspectDeviceSupport(env = {}) {
  const { win, nav, doc } = resolveEnv(env)
  const useGlobalLock = isGlobalBrowserEnv(win)

  const reasons = []

  if (useGlobalLock && sessionTouchLocked) {
    reasons.push('sessionTouchLocked')
  }

  const rawMaxTouchPoints = Number(nav?.maxTouchPoints)
  const maxTouchPoints = Number.isFinite(rawMaxTouchPoints)
    ? rawMaxTouchPoints
    : 0
  const rawMsMaxTouchPoints = Number(nav?.msMaxTouchPoints)
  const msMaxTouchPoints = Number.isFinite(rawMsMaxTouchPoints)
    ? rawMsMaxTouchPoints
    : 0

  if (maxTouchPoints > 0) {
    reasons.push('maxTouchPoints')
  }
  if (msMaxTouchPoints > 0) {
    reasons.push('msMaxTouchPoints')
  }

  const hasOnTouchStart = Boolean(
    win && 'ontouchstart' in win && win.ontouchstart !== undefined
  )
  const hasDocumentTouch = Boolean(
    win &&
      doc &&
      typeof win.DocumentTouch === 'function' &&
      doc instanceof win.DocumentTouch
  )
  if (hasOnTouchStart || hasDocumentTouch) {
    reasons.push('touchEventSupport')
  }

  for (const query of TOUCH_MEDIA_QUERIES) {
    const mql = safeMatchMedia(win, query)
    if (mql?.matches) {
      reasons.push(`media:${query}`)
    }
  }

  const ua = typeof nav?.userAgent === 'string' ? nav.userAgent : ''
  const uaDataMobile = nav?.userAgentData?.mobile === true
  const matchesMobileUa = MOBILE_TOUCH_UA_PATTERN.test(ua)
  const matchesIpadDesktopUa = /Macintosh/i.test(ua) && maxTouchPoints > 0

  if (uaDataMobile || matchesMobileUa || matchesIpadDesktopUa) {
    reasons.push('mobileUserAgent')
  }

  const isTouchHardware = reasons.length > 0

  return {
    isTouchHardware,
    isDesktopSupported: !isTouchHardware,
    reasons,
  }
}

/**
 * Returns true if the current environment exhibits touch-screen hardware or touch capability.
 */
export function isTouchCapableDevice(env = {}) {
  return inspectDeviceSupport(env).isTouchHardware
}

/**
 * Returns true if the active browser page session has been permanently locked out
 * due to runtime touch-hardware evidence.
 */
export function isTouchSessionLocked() {
  return sessionTouchLocked
}

/**
 * Registers runtime listeners for genuine `touchstart`, `pointerdown` (`pointerType === 'touch'`),
 * and touch pointer media-query changes. Once triggered, permanently locks the session
 * (when bound to the live window) and invokes `onTouchDetected` at most once.
 *
 * Returns an idempotent cleanup function.
 */
export function monitorTouchHardware(onTouchDetected, env = {}) {
  const { win, nav, doc } = resolveEnv(env)
  if (!win || typeof win.addEventListener !== 'function') {
    return () => {}
  }

  const useGlobalLock = isGlobalBrowserEnv(win)
  let locked = useGlobalLock ? sessionTouchLocked : false
  let disposed = false

  const cleanupCallbacks = []
  let cleanedUp = false

  const cleanup = () => {
    if (cleanedUp) return
    cleanedUp = true
    disposed = true
    while (cleanupCallbacks.length > 0) {
      const fn = cleanupCallbacks.pop()
      try {
        fn()
      } catch {
        // Ignore cleanup errors during teardown
      }
    }
  }

  const triggerLockout = (reason, detail = {}) => {
    if (disposed || locked) return
    locked = true
    if (useGlobalLock) {
      sessionTouchLocked = true
    }
    cleanup()
    if (typeof onTouchDetected === 'function') {
      onTouchDetected({ reason, ...detail })
    }
  }

  // If already touch-capable at registration time, lock immediately without waiting for input.
  const initialCheck = inspectDeviceSupport({ win, nav, doc })
  if (initialCheck.isTouchHardware) {
    triggerLockout(initialCheck.reasons[0] || 'initialTouchHardware', {
      reasons: initialCheck.reasons,
    })
    return cleanup
  }

  const handleTouchStart = (event) => {
    if (!event || event.type !== 'touchstart') return
    triggerLockout('touchstart')
  }

  const handlePointerDown = (event) => {
    if (!event || event.type !== 'pointerdown') return
    // Strictly block only touch pointers; preserve mouse and non-touch pen input.
    if (event.pointerType === 'touch') {
      triggerLockout('pointerdown:touch')
    }
  }

  const touchStartOptions = { capture: true, passive: true }
  const pointerDownOptions = { capture: true, passive: true }

  win.addEventListener('touchstart', handleTouchStart, touchStartOptions)
  cleanupCallbacks.push(() => {
    win.removeEventListener('touchstart', handleTouchStart, touchStartOptions)
  })

  win.addEventListener('pointerdown', handlePointerDown, pointerDownOptions)
  cleanupCallbacks.push(() => {
    win.removeEventListener('pointerdown', handlePointerDown, pointerDownOptions)
  })

  for (const query of TOUCH_MEDIA_QUERIES) {
    const mql = safeMatchMedia(win, query)
    if (!mql) continue

    const handleMediaChange = (event) => {
      const matches = event ? Boolean(event.matches) : Boolean(mql.matches)
      if (!matches) return
      const snapshot = inspectDeviceSupport({ win, nav, doc })
      if (snapshot.isTouchHardware) {
        triggerLockout(`mediaChange:${query}`, { reasons: snapshot.reasons })
      }
    }

    if (typeof mql.addEventListener === 'function') {
      mql.addEventListener('change', handleMediaChange)
      cleanupCallbacks.push(() => {
        mql.removeEventListener('change', handleMediaChange)
      })
    } else if (typeof mql.addListener === 'function') {
      mql.addListener(handleMediaChange)
      cleanupCallbacks.push(() => {
        mql.removeListener(handleMediaChange)
      })
    }
  }

  return cleanup
}
