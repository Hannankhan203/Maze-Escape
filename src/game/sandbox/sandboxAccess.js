export const DEVTOOLS_QUERY_PARAM = 'devtools'
export const SANDBOX_QUERY_PARAM = 'sandbox'
export const DEV_UNLOCKED_STORAGE_KEY = 'maze_escape_dev_unlocked_v1'
export const DEFAULT_DEV_ACCESS_CODE = 'dev escape'
const MAX_DEV_ACCESS_CODE_LENGTH = 128

/**
 * SECURITY BOUNDARY NOTE:
 * The Developer Sandbox (`DeveloperSandboxView` + local `generateMaze` runtime)
 * is a strictly client-side local gameplay and testing mode with zero protected
 * server-side capabilities or privileged API access.
 *
 * - Because Vite embeds `VITE_*` variables into the client bundle at build time,
 *   `VITE_DEV_ACCESS_CODE` and `sessionStorage[DEV_UNLOCKED_STORAGE_KEY]` act as
 *   an intentional local UI visibility gate (activated via the hidden 7-click
 *   `MAZE ESCAPE` title gesture), NOT a cryptographic or server-side authentication
 *   boundary. Do not store sensitive secrets in `VITE_DEV_ACCESS_CODE`.
 * - Authoritative data integrity and user isolation are enforced independently by
 *   Firebase Authentication, Cloud Firestore Security Rules (`firestore.rules`
 *   requiring `gameState.gameMode == 'standard'`), and save/reducer guards that
 *   reject Sandbox sessions (`isSandbox === true`) from autosave, manual save,
 *   and campaign progression.
 */

function constantTimeStringEquals(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false
  const lenA = a.length
  const lenB = b.length
  const maxLen = Math.max(lenA, lenB)
  let diff = lenA ^ lenB
  for (let i = 0; i < maxLen; i += 1) {
    const codeA = i < lenA ? a.charCodeAt(i) : 0
    const codeB = i < lenB ? b.charCodeAt(i) : 0
    diff |= codeA ^ codeB
  }
  return diff === 0
}

function readSearchString(searchOrLocation) {
  if (typeof searchOrLocation === 'string') {
    return searchOrLocation
  }
  if (
    searchOrLocation &&
    typeof searchOrLocation === 'object' &&
    typeof searchOrLocation.search === 'string'
  ) {
    return searchOrLocation.search
  }
  if (
    typeof window !== 'undefined' &&
    window.location &&
    typeof window.location.search === 'string'
  ) {
    return window.location.search
  }
  return ''
}

function parseQueryParams(searchOrLocation) {
  const raw = readSearchString(searchOrLocation)
  if (!raw) return new URLSearchParams()
  const normalized = raw.startsWith('?') ? raw.slice(1) : raw
  return new URLSearchParams(normalized)
}

function isTruthyFlag(value) {
  if (typeof value !== 'string') return false
  const normalized = value.trim().toLowerCase()
  return normalized === '1' || normalized === 'true'
}

/**
 * Returns true if the application is running in a production build environment.
 */
export function isProductionEnvironment() {
  try {
    if (typeof import.meta !== 'undefined' && import.meta.env) {
      if (import.meta.env.PROD || import.meta.env.MODE === 'production') {
        return true
      }
    }
  } catch {
    // Fail closed to production if environment check fails
    return true
  }
  return false
}

/**
 * Returns true when developer access is enabled.
 * URL query-parameter activation (?devtools=1) is strictly restricted to non-production
 * environments; hosted production requires explicit access-code authorization via
 * authenticateDeveloperCode(), persisted in sessionStorage for the active tab.
 */
export function isDeveloperAccessEnabled(searchOrLocation) {
  try {
    if (!isProductionEnvironment()) {
      const params = parseQueryParams(searchOrLocation)
      if (isTruthyFlag(params.get(DEVTOOLS_QUERY_PARAM))) {
        if (typeof sessionStorage !== 'undefined') {
          sessionStorage.setItem(DEV_UNLOCKED_STORAGE_KEY, 'true')
        }
        return true
      }
    }
    if (
      typeof sessionStorage !== 'undefined' &&
      sessionStorage.getItem(DEV_UNLOCKED_STORAGE_KEY) === 'true'
    ) {
      return true
    }
    return false
  } catch (err) {
    console.debug('Failed to evaluate developer access status', err)
    return false
  }
}

/**
 * Returns true if developer access was explicitly unlocked in sessionStorage.
 */
export function isDeveloperUnlockedSession() {
  try {
    return (
      typeof sessionStorage !== 'undefined' &&
      sessionStorage.getItem(DEV_UNLOCKED_STORAGE_KEY) === 'true'
    )
  } catch (err) {
    console.debug('Failed to check sessionStorage unlock state', err)
    return false
  }
}

/**
 * Authenticates input developer code against the configured or default access code.
 * Persists session unlock state only on exact match.
 */
export function authenticateDeveloperCode(inputCode) {
  if (typeof inputCode !== 'string') return false
  const normalized = inputCode.trim()
  if (!normalized || normalized.length > MAX_DEV_ACCESS_CODE_LENGTH) return false

  const configuredCode =
    typeof import.meta !== 'undefined' &&
    import.meta.env &&
    typeof import.meta.env.VITE_DEV_ACCESS_CODE === 'string'
      ? import.meta.env.VITE_DEV_ACCESS_CODE.trim()
      : ''

  const expectedCode =
    configuredCode && configuredCode.length <= MAX_DEV_ACCESS_CODE_LENGTH
      ? configuredCode
      : DEFAULT_DEV_ACCESS_CODE

  if (constantTimeStringEquals(normalized, expectedCode)) {
    try {
      if (typeof sessionStorage !== 'undefined') {
        sessionStorage.setItem(DEV_UNLOCKED_STORAGE_KEY, 'true')
      }
    } catch (err) {
      console.debug('Failed to store dev unlock state', err)
    }
    return true
  }
  return false
}

/**
 * Revokes developer access session storage unlock.
 */
export function lockDeveloperAccess() {
  try {
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.removeItem(DEV_UNLOCKED_STORAGE_KEY)
    }
  } catch (err) {
    console.debug('Failed to remove dev unlock state', err)
  }
}

/**
 * Returns true when both developer access (?devtools=1) and direct sandbox
 * route (?sandbox=1) are active. Returns false in production.
 */
export function isSandboxViewRequested(searchOrLocation) {
  if (isProductionEnvironment()) {
    return false
  }
  if (!isDeveloperAccessEnabled(searchOrLocation)) {
    return false
  }
  try {
    const params = parseQueryParams(searchOrLocation)
    return isTruthyFlag(params.get(SANDBOX_QUERY_PARAM))
  } catch {
    return false
  }
}

/**
 * Synchronizes the ?sandbox=1 URL query parameter without reloading the page
 * when developer access is active. Disabled in production.
 */
export function syncSandboxUrlParam(isSandboxOpen, targetWindow = null) {
  if (isProductionEnvironment()) {
    return null
  }

  const win = targetWindow ?? (typeof window !== 'undefined' ? window : null)
  if (!win || !win.location || !win.history?.replaceState) {
    return null
  }
  if (!isDeveloperAccessEnabled(win.location)) {
    return null
  }

  try {
    const currentUrl = new URL(win.location.href)
    if (isSandboxOpen) {
      currentUrl.searchParams.set(SANDBOX_QUERY_PARAM, '1')
    } else {
      currentUrl.searchParams.delete(SANDBOX_QUERY_PARAM)
    }
    const nextHref = `${currentUrl.pathname}${currentUrl.search}${currentUrl.hash}`
    win.history.replaceState(win.history.state, '', nextHref)
    return nextHref
  } catch (err) {
    console.debug('Failed to sync sandbox URL parameter', err)
    return null
  }
}
