import { useCallback, useEffect, useRef, useState } from 'react'
import Button from '../common/Button'
import Modal from '../common/Modal.jsx'
import SettingsView from '../settings/SettingsView.jsx'
import DeveloperSandboxView from '../sandbox/DeveloperSandboxView.jsx'
import AboutContent from './AboutContent.jsx'
import HowToPlayContent from './HowToPlayContent.jsx'
import bgImage from '../../assets/images/start_screen_background_1795627907701.jpg'
import { authenticateDeveloperCode, isProductionEnvironment } from '../../game/sandbox/sandboxAccess.js'
import AccountStatusBar from '../auth/AccountStatusBar.jsx'
import AuthModal from '../auth/AuthModal.jsx'
import SaveLoadView from '../save/SaveLoadView.jsx'
import { useAuth } from '../../context/useAuth.js'
import { unlockSharedAudioContextSync } from '../../game/three/sharedAudioContext.js'

const START_PAGE_META = {
  'load-game': {
    pageTestId: 'start-load-game-view',
    title: 'LOAD GAME',
    subtitle: 'Cloud Save Slots & Session Restoration',
    headerBackTestId: 'load-game-header-back-btn',
  },
  settings: {
    pageTestId: 'start-settings-view',
    title: 'SETTINGS',
    subtitle: 'Vault Configuration & Sensory Calibration',
    headerBackTestId: 'settings-header-back-btn',
  },
  'how-to-play': {
    pageTestId: 'start-how-to-play-view',
    title: 'HOW TO PLAY',
    subtitle: 'Surviving the Abandoned Underground Facility',
    headerBackTestId: 'how-to-play-header-back-btn',
  },
  about: {
    pageTestId: 'start-about-view',
    title: 'ABOUT / CREDITS',
    subtitle: 'The Abyss — Abandoned Underground Facility',
    headerBackTestId: 'about-header-back-btn',
  },
  'dev-sandbox': {
    pageTestId: 'start-dev-sandbox-view',
    title: 'DEVELOPER SANDBOX',
    subtitle: 'Isolated Test Level Configuration & System Controls',
    headerBackTestId: 'dev-sandbox-header-back-btn',
  },
}

export default function StartScreen({
  onStartGame,
  onRestoreCloudSave = null,
  audioSettings = null,
  onAudioSettingChange = null,
  controlSettings = null,
  onControlSettingChange = null,
  graphicsSettings = null,
  onGraphicsSettingChange = null,
  gameplaySettings = null,
  onGameplaySettingChange = null,
  onRestoreDefaults = null,
  initialShowSettings = false,
  initialView = 'menu',
  developerAccess = false,
  onDeveloperUnlocked = null,
  sandboxConfig = null,
  onSandboxConfigChange = null,
  onResetSandboxConfig = null,
  onStartSandboxTest = null,
  onSandboxViewChange = null,
  initialShowManualEditor = false,
  initialFocusCoord = null,
  onConsumeManualFocus = null,
}) {
  const { isAuthenticated, loading: authLoading } = useAuth()

  const [activeView, setActiveView] = useState(() => {
    if (initialShowSettings) return 'settings'
    if (initialView === 'dev-sandbox' && !developerAccess) return 'menu'
    return initialView
  })

  const [isAuthModalOpen, setIsAuthModalOpen] = useState(false)
  const [authModalInitialMode, setAuthModalInitialMode] = useState('sign_in')
  const [isPendingStartLaunch, setIsPendingStartLaunch] = useState(false)
  const [isSaveLoadBusy, setIsSaveLoadBusy] = useState(false)

  const isMountedRef = useRef(true)
  const pendingStartLaunchRef = useRef(false)
  const launchDispatchedRef = useRef(false)

  useEffect(() => {
    isMountedRef.current = true
    return () => {
      isMountedRef.current = false
    }
  }, [])

  // Idempotent game-launch executor with duplicate-launch protection
  const executeGameLaunch = useCallback(() => {
    if (!isMountedRef.current || launchDispatchedRef.current) {
      return
    }
    launchDispatchedRef.current = true
    pendingStartLaunchRef.current = false
    setIsPendingStartLaunch(false)
    setIsAuthModalOpen(false)
    onStartGame?.()
  }, [onStartGame])

  // Open AuthModal for non-launch operations (e.g., from Load Game or signed-in Account pill)
  const handleOpenAuthModal = useCallback((mode = 'sign_in') => {
    pendingStartLaunchRef.current = false
    setIsPendingStartLaunch(false)
    setAuthModalInitialMode(mode)
    setIsAuthModalOpen(true)
  }, [])

  // Cancel / dismiss AuthModal without launching the game
  const handleCloseAuthModal = useCallback(() => {
    pendingStartLaunchRef.current = false
    setIsPendingStartLaunch(false)
    setIsAuthModalOpen(false)
  }, [])

  // Continue pending game launch automatically after successful Start-Game authentication
  const handleLaunchGateAuthSuccess = useCallback(() => {
    if (
      !isMountedRef.current ||
      !pendingStartLaunchRef.current ||
      launchDispatchedRef.current
    ) {
      return
    }
    executeGameLaunch()
  }, [executeGameLaunch])

  // START GAME click handler gated on authentication state
  const handleStartGameClick = useCallback(() => {
    unlockSharedAudioContextSync()
    if (launchDispatchedRef.current) {
      return
    }

    // 1. Authenticated player (Email account or active Firebase Anonymous Guest):
    //    Launch directly into the game without showing an authentication popup.
    if (!authLoading && isAuthenticated) {
      executeGameLaunch()
      return
    }

    // 2. Firebase authentication still restoring persisted session:
    //    Preserve pending launch intent until authLoading becomes false.
    if (authLoading) {
      pendingStartLaunchRef.current = true
      setAuthModalInitialMode('sign_in')
      setIsPendingStartLaunch(true)
      return
    }

    // 3. Unauthenticated player:
    //    Record pending launch intent and open the authentication-choice popup.
    pendingStartLaunchRef.current = true
    setIsPendingStartLaunch(true)
    setAuthModalInitialMode('sign_in')
    setIsAuthModalOpen(true)
  }, [authLoading, isAuthenticated, executeGameLaunch])

  // If Start Game was clicked while Firebase auth was still restoring a persisted session,
  // automatically launch once authLoading resolves to an authenticated user.
  useEffect(() => {
    if (
      authLoading ||
      !isAuthenticated ||
      !pendingStartLaunchRef.current ||
      launchDispatchedRef.current
    ) {
      return undefined
    }

    const timerId = setTimeout(() => {
      if (
        !isMountedRef.current ||
        !pendingStartLaunchRef.current ||
        launchDispatchedRef.current
      ) {
        return
      }
      executeGameLaunch()
    }, 0)

    return () => {
      clearTimeout(timerId)
    }
  }, [authLoading, isAuthenticated, executeGameLaunch])

  const effectiveAuthModalOpen = Boolean(
    isAuthModalOpen || (isPendingStartLaunch && !authLoading && !isAuthenticated)
  )

  // Secret activation gesture state (7 clicks on title)
  const [titleClickCount, setTitleClickCount] = useState(0)
  const [titleClickTimer, setTitleClickTimer] = useState(null)
  const [isDevAccessModalOpen, setIsDevAccessModalOpen] = useState(false)
  const [devCodeInput, setDevCodeInput] = useState('')
  const [showDevCode, setShowDevCode] = useState(false)
  const [devAccessError, setDevAccessError] = useState('')
  const [devAccessSuccess, setDevAccessSuccess] = useState('')

  const navigateView = useCallback(
    (nextView) => {
      if (nextView === 'dev-sandbox' && !developerAccess) {
        return
      }
      pendingStartLaunchRef.current = false
      setIsPendingStartLaunch(false)
      setActiveView(nextView)
      onSandboxViewChange?.(nextView === 'dev-sandbox')
    },
    [developerAccess, onSandboxViewChange]
  )

  const effectiveView =
    activeView === 'dev-sandbox' && !developerAccess ? 'menu' : activeView

  useEffect(() => {
    if (
      effectiveView === 'menu' ||
      effectiveAuthModalOpen ||
      isSaveLoadBusy ||
      typeof window === 'undefined'
    ) {
      return undefined
    }

    const handleKeyDown = (event) => {
      if (
        !event ||
        event.defaultPrevented ||
        event.repeat ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey ||
        event.key !== 'Escape'
      ) {
        return
      }
      navigateView('menu')
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => {
      window.removeEventListener('keydown', handleKeyDown)
    }
  }, [effectiveView, effectiveAuthModalOpen, isSaveLoadBusy, navigateView])

  const handleTitleClick = () => {
    if (developerAccess || isProductionEnvironment()) return
    const nextCount = titleClickCount + 1
    setTitleClickCount(nextCount)

    if (titleClickTimer) {
      clearTimeout(titleClickTimer)
    }

    if (nextCount >= 7) {
      setTitleClickCount(0)
      setIsDevAccessModalOpen(true)
      setDevCodeInput('')
      setDevAccessError('')
      setDevAccessSuccess('')
      return
    }

    const timer = setTimeout(() => {
      setTitleClickCount(0)
    }, 3500)
    setTitleClickTimer(timer)
  }

  const handleAuthenticateDevCode = (e) => {
    e?.preventDefault()
    if (isProductionEnvironment()) {
      setDevAccessError('Developer Sandbox is disabled in production builds.')
      return
    }
    if (!devCodeInput.trim()) {
      setDevAccessError('Please enter the developer access code.')
      return
    }
    const success = authenticateDeveloperCode(devCodeInput)
    if (success) {
      setDevAccessSuccess('Authorization granted. Developer Sandbox unlocked!')
      setDevAccessError('')
      onDeveloperUnlocked?.()
      setTimeout(() => {
        setIsDevAccessModalOpen(false)
        navigateView('dev-sandbox')
      }, 700)
    } else {
      setDevAccessError('Invalid access code. Authorization denied.')
      setDevAccessSuccess('')
    }
  }

  const pageMeta = START_PAGE_META[effectiveView] || null
  const isSubView = Boolean(pageMeta)
  const regionLabel = pageMeta ? pageMeta.title : 'Main Menu'

  return (
    <div
      className={[
        'lv-start-screen',
        isSubView ? 'lv-start-screen--page' : '',
      ]
        .filter(Boolean)
        .join(' ')}
      role="region"
      aria-label={regionLabel}
      style={{
        backgroundImage: `linear-gradient(rgba(5, 7, 11, 0.76), rgba(5, 7, 11, 0.90)), url(${bgImage})`,
        backgroundSize: 'cover',
        backgroundPosition: 'center',
        backgroundRepeat: 'no-repeat',
      }}
    >
      <div className="lv-start-backdrop" aria-hidden="true" />

      {!isSubView ? (
        <AccountStatusBar
          placement="start"
          onOpenAuthModal={handleOpenAuthModal}
        />
      ) : null}

      {pageMeta ? (
        <div className="lv-start-page" data-testid={pageMeta.pageTestId}>
          <div className="lv-start-page__inner">
            <header className="lv-start-page__header">
              <div className="lv-start-page__heading">
                <h1 className="lv-start-page__title">{pageMeta.title}</h1>
                <p className="lv-start-page__subtitle">{pageMeta.subtitle}</p>
              </div>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => navigateView('menu')}
                data-testid={pageMeta.headerBackTestId}
              >
                Back
              </Button>
            </header>

            <div className="lv-start-page__body">
              {effectiveView === 'load-game' ? (
                <SaveLoadView
                  mode="load"
                  context="start"
                  onOpenAuthModal={handleOpenAuthModal}
                  onRestoreCloudSave={onRestoreCloudSave}
                  onBusyChange={setIsSaveLoadBusy}
                />
              ) : effectiveView === 'settings' ? (
                <SettingsView
                  audioSettings={audioSettings}
                  onAudioSettingChange={onAudioSettingChange}
                  controlSettings={controlSettings}
                  onControlSettingChange={onControlSettingChange}
                  graphicsSettings={graphicsSettings}
                  onGraphicsSettingChange={onGraphicsSettingChange}
                  gameplaySettings={gameplaySettings}
                  onGameplaySettingChange={onGameplaySettingChange}
                  onRestoreDefaults={onRestoreDefaults}
                  onBack={() => navigateView('menu')}
                  showHeader={false}
                  showFooterBack={false}
                  isEmbedded={true}
                />
              ) : effectiveView === 'dev-sandbox' && developerAccess ? (
                <DeveloperSandboxView
                  sandboxConfig={sandboxConfig}
                  onChangeConfig={onSandboxConfigChange}
                  onResetConfig={onResetSandboxConfig}
                  onStartTestLevel={onStartSandboxTest}
                  onBack={() => navigateView('menu')}
                  initialShowManualEditor={initialShowManualEditor}
                  initialFocusCoord={initialFocusCoord}
                  onConsumeInitialFocus={onConsumeManualFocus}
                />
              ) : (
                <div
                  className="lv-start-page__content"
                  data-testid={
                    effectiveView === 'how-to-play'
                      ? 'how-to-play-scroll-container'
                      : 'about-scroll-container'
                  }
                >
                  {effectiveView === 'how-to-play' ? (
                    <HowToPlayContent />
                  ) : (
                    <AboutContent />
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      ) : (
        <div className="lv-start-container">
          <div className="lv-start-header">
            <h1
              className="lv-start-title"
              onClick={handleTitleClick}
              style={{ cursor: 'pointer' }}
              data-testid="start-title-secret"
            >
              THE ABYSS
            </h1>
            <p className="lv-start-subtitle">You were never meant to leave.</p>
          </div>

          <div className="lv-start-actions" role="group" aria-label="Main menu options">
            <Button
              variant="primary"
              size="lg"
              fullWidth
              onClick={handleStartGameClick}
              disabled={Boolean(authLoading && isPendingStartLaunch)}
              data-testid="start-game-btn"
            >
              {authLoading && isPendingStartLaunch ? 'Checking Session...' : 'Start Game'}
            </Button>
            <Button
              variant="secondary"
              size="lg"
              fullWidth
              onClick={() => navigateView('load-game')}
              data-testid="start-load-game-btn"
            >
              Load Game
            </Button>
            <Button
              variant="secondary"
              size="lg"
              fullWidth
              onClick={() => navigateView('settings')}
              data-testid="start-settings-btn"
            >
              Settings
            </Button>
            <Button
              variant="secondary"
              size="lg"
              fullWidth
              onClick={() => navigateView('how-to-play')}
              data-testid="start-how-to-play-btn"
            >
              How to Play
            </Button>
            <Button
              variant="secondary"
              size="lg"
              fullWidth
              onClick={() => navigateView('about')}
              data-testid="start-about-btn"
            >
              About / Credits
            </Button>
            {developerAccess ? (
              <Button
                variant="secondary"
                size="lg"
                fullWidth
                onClick={() => navigateView('dev-sandbox')}
                data-testid="start-dev-sandbox-btn"
              >
                Developer Sandbox
              </Button>
            ) : null}
          </div>
        </div>
      )}

      {/* Secret Developer Access Modal */}
      <Modal
        isOpen={isDevAccessModalOpen}
        onClose={() => setIsDevAccessModalOpen(false)}
        title="DEVELOPER ACCESS"
        subtitle="Facility Override Authorization"
        size="sm"
      >
        <form onSubmit={handleAuthenticateDevCode} className="lv-dev-auth-form" style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
          <p style={{ fontSize: '0.875rem', color: '#94a3b8', lineHeight: '1.5', margin: 0 }}>
            Enter the facility security authorization code to unlock the Developer Testing Sandbox.
          </p>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.375rem' }}>
            <label htmlFor="dev-auth-code-input" style={{ fontSize: '0.75rem', fontWeight: '600', textTransform: 'uppercase', letterSpacing: '0.05em', color: '#cbd5e1' }}>
              Security Access Code
            </label>
            <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
              <input
                id="dev-auth-code-input"
                type={showDevCode ? 'text' : 'password'}
                value={devCodeInput}
                onChange={(e) => setDevCodeInput(e.target.value)}
                placeholder="Enter access code"
                autoFocus
                data-testid="dev-auth-code-input"
                style={{
                  width: '100vw',
                  maxWidth: '100%',
                  background: '#090d16',
                  border: '1px solid #1e293b',
                  borderRadius: '6px',
                  color: '#f8fafc',
                  padding: '0.625rem 2.75rem 0.625rem 0.75rem',
                  fontSize: '0.9375rem',
                  outline: 'none',
                }}
              />
              <button
                type="button"
                onClick={() => setShowDevCode(!showDevCode)}
                aria-label={showDevCode ? 'Hide password' : 'Show password'}
                style={{
                  position: 'absolute',
                  right: '0.5rem',
                  background: 'transparent',
                  border: 'none',
                  color: '#94a3b8',
                  cursor: 'pointer',
                  padding: '0.25rem',
                  display: 'flex',
                  alignItems: 'center',
                }}
              >
                {showDevCode ? (
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24" />
                    <line x1="1" y1="1" x2="23" y2="23" />
                  </svg>
                ) : (
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
                    <circle cx="12" cy="12" r="3" />
                  </svg>
                )}
              </button>
            </div>
          </div>

          {devAccessError ? (
            <div
              data-testid="dev-auth-error"
              style={{
                background: 'rgba(239, 68, 68, 0.12)',
                border: '1px solid rgba(239, 68, 68, 0.3)',
                borderRadius: '6px',
                color: '#fca5a5',
                padding: '0.5rem 0.75rem',
                fontSize: '0.8125rem',
              }}
            >
              {devAccessError}
            </div>
          ) : null}

          {devAccessSuccess ? (
            <div
              data-testid="dev-auth-success"
              style={{
                background: 'rgba(34, 197, 94, 0.12)',
                border: '1px solid rgba(34, 197, 94, 0.3)',
                borderRadius: '6px',
                color: '#86efac',
                padding: '0.5rem 0.75rem',
                fontSize: '0.8125rem',
              }}
            >
              {devAccessSuccess}
            </div>
          ) : null}

          <div style={{ display: 'flex', gap: '0.75rem', justifyContent: 'flex-end', marginTop: '0.5rem' }}>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => setIsDevAccessModalOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              variant="primary"
              size="sm"
              data-testid="dev-auth-submit-btn"
            >
              Authorize
            </Button>
          </div>
        </form>
      </Modal>

      <AuthModal
        isOpen={effectiveAuthModalOpen}
        onClose={handleCloseAuthModal}
        initialMode={authModalInitialMode}
        isLaunchGate={isPendingStartLaunch}
        onAuthSuccess={isPendingStartLaunch ? handleLaunchGateAuthSuccess : null}
      />
    </div>
  )
}
