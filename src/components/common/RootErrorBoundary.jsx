import { Component, createRef } from 'react'

const ERROR_CODES = Object.freeze({
  MODULE_LOAD_FAILURE: 'MODULE_LOAD_FAILURE',
  RENDER_INTERRUPT: 'RENDER_INTERRUPT',
})

function isDevelopmentEnv() {
  try {
    return Boolean(import.meta.env?.DEV) && !import.meta.env?.PROD
  } catch {
    return false
  }
}

function isChunkOrModuleLoadError(error) {
  if (!error) return false
  const name = typeof error.name === 'string' ? error.name : ''
  const message = typeof error.message === 'string' ? error.message : String(error)
  const combined = `${name} ${message}`.toLowerCase()

  return (
    combined.includes('chunkloaderror') ||
    combined.includes('failed to fetch dynamically imported module') ||
    combined.includes('importing a module script failed') ||
    combined.includes('error loading dynamically imported module') ||
    combined.includes('unable to preload css')
  )
}

/**
 * Classification helper that maps arbitrary runtime errors to safe,
 * player-facing recovery metadata without exposing stack traces, file paths,
 * URLs, API keys, tokens, or Firebase configuration details.
 */
function classifyRootRenderError(error) {
  const isModuleError = isChunkOrModuleLoadError(error)

  if (isModuleError) {
    return {
      code: ERROR_CODES.MODULE_LOAD_FAILURE,
      statusLabel: 'INTERFACE MODULE INTERRUPTED',
      lead: 'A required facility interface module could not be loaded.',
      detail:
        'This usually happens after a brief network interruption or an application update. Your saved progress, cloud saves, account session, and settings remain intact.',
    }
  }

  return {
    code: ERROR_CODES.RENDER_INTERRUPT,
    statusLabel: 'SYSTEM INTERRUPTION DETECTED',
    lead: 'An unexpected rendering error interrupted the active interface.',
    detail:
      'The facility terminal isolated the fault to prevent data corruption. Your saved progress, cloud saves, account session, and preferences have not been deleted.',
  }
}

function safelyExitPointerLock() {
  if (typeof document === 'undefined') return
  try {
    if (document.pointerLockElement && typeof document.exitPointerLock === 'function') {
      document.exitPointerLock()
    }
  } catch {
    // Ignore pointer lock exit errors
  }
}

function clearSandboxQueryParamSafely() {
  if (typeof window === 'undefined' || !window.location || !window.history?.replaceState) {
    return
  }
  try {
    const currentUrl = new URL(window.location.href)
    if (currentUrl.searchParams.has('sandbox')) {
      currentUrl.searchParams.delete('sandbox')
      const nextHref = `${currentUrl.pathname}${currentUrl.search}${currentUrl.hash}`
      window.history.replaceState(window.history.state, '', nextHref)
    }
  } catch {
    // Ignore URL parsing errors
  }
}

/**
 * Root-level React Error Boundary for THE ABYSS.
 *
 * Guarantees:
 * - Catches uncaught rendering and lifecycle exceptions across the desktop application tree.
 * - Releases active 3D pointer lock immediately so the player can interact with recovery controls.
 * - Never clears local saves, cloud saves, user settings, or authentication sessions.
 * - Logs detailed diagnostics only in development; never exposes stack traces or secrets in production.
 * - Protects its own fallback render with a secondary try/catch so fallback errors cannot loop.
 */
export default class RootErrorBoundary extends Component {
  constructor(props) {
    super(props)
    this.state = {
      error: props.initialError || null,
      retryCount: 0,
      instanceKey: 0,
    }
    this.primaryActionRef = createRef()
    this.handleRetry = this.handleRetry.bind(this)
    this.handleReturnToEntry = this.handleReturnToEntry.bind(this)
    this.handleReloadApplication = this.handleReloadApplication.bind(this)
  }

  static getDerivedStateFromError(error) {
    return {
      error: error || new Error('Unexpected application rendering failure.'),
    }
  }

  componentDidMount() {
    if (this.state.error) {
      safelyExitPointerLock()
      this.focusPrimaryAction()
      this.logErrorInDev(this.state.error, null)
    }
  }

  componentDidCatch(error, errorInfo) {
    safelyExitPointerLock()
    this.logErrorInDev(error, errorInfo)
    if (typeof this.props.onError === 'function') {
      try {
        this.props.onError(error, errorInfo)
      } catch {
        // Prevent callback errors from propagating
      }
    }
  }

  componentDidUpdate(prevProps, prevState) {
    if (this.props.resetKey !== prevProps.resetKey && this.state.error) {
      this.setState({ error: null })
      return
    }
    if (this.props.initialError !== prevProps.initialError && this.props.initialError) {
      safelyExitPointerLock()
      this.setState({ error: this.props.initialError })
      return
    }
    if (!prevState.error && this.state.error) {
      this.focusPrimaryAction()
    }
  }

  focusPrimaryAction() {
    try {
      const btn = this.primaryActionRef.current
      if (btn && typeof btn.focus === 'function') {
        btn.focus()
      }
    } catch {
      // Ignore focus errors
    }
  }

  logErrorInDev(error, errorInfo) {
    if (!isDevelopmentEnv()) {
      return
    }
    const classification = classifyRootRenderError(error)
    console.error('[THE ABYSS RootErrorBoundary] Rendering exception caught:', {
      code: classification.code,
      name: error?.name || 'Error',
      message: error?.message || String(error),
      componentStack: errorInfo?.componentStack || null,
    })
  }

  handleRetry() {
    safelyExitPointerLock()
    if (typeof this.props.onRetry === 'function') {
      try {
        this.props.onRetry()
      } catch (retryErr) {
        this.logErrorInDev(retryErr, null)
      }
    }
    this.setState((prev) => ({
      error: null,
      retryCount: prev.retryCount + 1,
      instanceKey: prev.instanceKey + 1,
    }))
  }

  handleReturnToEntry() {
    safelyExitPointerLock()
    clearSandboxQueryParamSafely()

    if (typeof this.props.onReturnToEntry === 'function') {
      try {
        this.props.onReturnToEntry()
        this.setState((prev) => ({
          error: null,
          retryCount: prev.retryCount + 1,
          instanceKey: prev.instanceKey + 1,
        }))
        return
      } catch (entryErr) {
        this.logErrorInDev(entryErr, null)
      }
    }

    if (typeof window !== 'undefined' && window.location) {
      window.location.assign('/')
    }
  }

  handleReloadApplication() {
    safelyExitPointerLock()
    if (typeof window !== 'undefined' && window.location) {
      window.location.reload()
    }
  }

  renderRecoveryFallback() {
    const activeError = this.state.error || this.props.initialError
    const summary = classifyRootRenderError(activeError)
    const isBootstrapFailure = Boolean(this.props.isBootstrapFallback)

    return (
      <main
        className="lv-root-error"
        aria-labelledby="abyss-error-boundary-title"
        data-testid="root-error-boundary-screen"
      >
        <div className="lv-root-error__vignette" aria-hidden="true" />
        <div className="lv-root-error__glow" aria-hidden="true" />
        <div className="lv-root-error__scanlines" aria-hidden="true" />

        <section
          className="lv-root-error__terminal"
          role="alert"
          aria-live="assertive"
          aria-describedby="abyss-error-boundary-status abyss-error-boundary-lead abyss-error-boundary-detail"
        >
          <header className="lv-root-error__header">
            <div className="lv-root-error__emblem" aria-hidden="true">
              <svg viewBox="0 0 32 32" fill="none">
                <rect width="32" height="32" rx="6" fill="#090D14" />
                <rect
                  x="2"
                  y="2"
                  width="28"
                  height="28"
                  rx="5"
                  stroke="#2C3B52"
                  strokeWidth="2"
                />
                <path
                  d="M8 8h16v7h-7v9H8V8Z"
                  stroke="#F1F5F9"
                  strokeWidth="2"
                  strokeLinejoin="round"
                />
                <circle cx="22" cy="22" r="3" fill="#F43F5E" />
              </svg>
            </div>
            <h1 id="abyss-error-boundary-title" className="lv-root-error__brand">
              THE ABYSS
            </h1>
          </header>

          <div className="lv-root-error__divider" aria-hidden="true" />

          <div className="lv-root-error__status-block">
            <span className="lv-root-error__badge" data-testid="root-error-boundary-code">
              {`FAULT CODE // ${summary.code}`}
            </span>
            <h2 id="abyss-error-boundary-status" className="lv-root-error__status">
              {summary.statusLabel}
            </h2>
          </div>

          <div className="lv-root-error__copy">
            <p id="abyss-error-boundary-lead" className="lv-root-error__lead">
              {summary.lead}
            </p>
            <p id="abyss-error-boundary-detail" className="lv-root-error__body">
              {summary.detail}
            </p>
          </div>

          <div className="lv-root-error__actions">
            <button
              ref={this.primaryActionRef}
              type="button"
              className="lv-btn lv-btn--primary lv-btn--lg lv-btn--full"
              onClick={this.handleRetry}
              data-testid="root-error-retry-btn"
            >
              {isBootstrapFailure ? 'Retry Initialization' : 'Try Again'}
            </button>

            <button
              type="button"
              className="lv-btn lv-btn--secondary lv-btn--md lv-btn--full"
              onClick={this.handleReturnToEntry}
              data-testid="root-error-entry-btn"
            >
              Return to Start Screen
            </button>

            <button
              type="button"
              className="lv-btn lv-btn--ghost lv-btn--sm lv-btn--full"
              onClick={this.handleReloadApplication}
              data-testid="root-error-reload-btn"
            >
              Reload Application
            </button>
          </div>

          <footer className="lv-root-error__footer">
            <span>SAVES, SETTINGS &amp; ACCOUNT SESSION PRESERVED</span>
          </footer>
        </section>
      </main>
    )
  }

  render() {
    const hasError = Boolean(this.state.error || this.props.initialError)
    if (hasError) {
      try {
        return this.renderRecoveryFallback()
      } catch {
        // Ultra-safe last-resort fallback to prevent recursive render loops
        return (
          <main
            role="alert"
            style={{
              minHeight: '100vh',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              backgroundColor: '#090d14',
              color: '#f1f5f9',
              padding: '1.5rem',
              fontFamily: 'system-ui, sans-serif',
            }}
          >
            <div style={{ maxWidth: '32rem', textAlign: 'center' }}>
              <h1 style={{ letterSpacing: '0.14em', marginBottom: '0.75rem' }}>
                THE ABYSS
              </h1>
              <p style={{ color: '#cbd5e1', marginBottom: '1.5rem', lineHeight: 1.6 }}>
                An unexpected error interrupted the application. Your saved progress and
                settings remain intact.
              </p>
              <div style={{ display: 'flex', gap: '0.75rem', justifyContent: 'center' }}>
                <button
                  type="button"
                  onClick={this.handleReturnToEntry}
                  style={{
                    padding: '0.65rem 1.25rem',
                    backgroundColor: '#f59e0b',
                    color: '#090d14',
                    border: 'none',
                    borderRadius: '6px',
                    fontWeight: 600,
                    cursor: 'pointer',
                  }}
                >
                  Return to Start Screen
                </button>
                <button
                  type="button"
                  onClick={this.handleReloadApplication}
                  style={{
                    padding: '0.65rem 1.25rem',
                    backgroundColor: '#1e293b',
                    color: '#f1f5f9',
                    border: '1px solid #334155',
                    borderRadius: '6px',
                    fontWeight: 600,
                    cursor: 'pointer',
                  }}
                >
                  Reload Application
                </button>
              </div>
            </div>
          </main>
        )
      }
    }

    return this.props.children
  }
}
