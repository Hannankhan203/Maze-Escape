// Player Authentication Modal for THE ABYSS
// Supports Sign In, Create Account, Guest Mode, Guest Upgrade, and Account Status.

import { useState, useEffect, useCallback } from 'react'
import Modal from '../common/Modal.jsx'
import Button from '../common/Button.jsx'
import { useAuth } from '../../context/useAuth.js'

export default function AuthModal({
  isOpen = false,
  onClose = null,
  initialMode = 'sign_in',
}) {
  const {
    user,
    userId,
    email: userEmail,
    isGuest,
    isEmailUser,
    isAuthenticated,
    isConfigured,
    authError,
    isSubmitting,
    clearError,
    signIn,
    createAccount,
    signInAsGuest,
    convertGuestToAccount,
    signOut,
  } = useAuth()

  const [mode, setMode] = useState(() => {
    if (isAuthenticated) return 'profile'
    return initialMode
  })

  const [emailInput, setEmailInput] = useState('')
  const [passwordInput, setPasswordInput] = useState('')
  const [confirmPasswordInput, setConfirmPasswordInput] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [showConfirmPassword, setShowConfirmPassword] = useState(false)
  const [localError, setLocalError] = useState(null)
  const [actionSuccess, setActionSuccess] = useState(null)

  // Sync mode when modal opens or auth state changes
  useEffect(() => {
    if (isOpen) {
      clearError()
      setLocalError(null)
      setActionSuccess(null)
      setPasswordInput('')
      setConfirmPasswordInput('')
      setShowPassword(false)
      setShowConfirmPassword(false)
      if (isAuthenticated) {
        setMode('profile')
      } else {
        setMode(initialMode === 'profile' ? 'sign_in' : initialMode)
      }
    }
  }, [isOpen, isAuthenticated, initialMode, clearError])

  const handleSwitchMode = (nextMode) => {
    clearError()
    setLocalError(null)
    setActionSuccess(null)
    setPasswordInput('')
    setConfirmPasswordInput('')
    setMode(nextMode)
  }

  const handleInputChange = (setter) => (e) => {
    setLocalError(null)
    clearError()
    setter(e.target.value)
  }

  // Prevent game hotkeys from intercepting keyboard input inside the modal
  const handleInputKeyDown = (e) => {
    e.stopPropagation()
  }

  // Sign In Handler
  const handleSignIn = async (e) => {
    e.preventDefault()
    setLocalError(null)
    if (!emailInput.trim()) {
      setLocalError('Please enter your email address.')
      return
    }
    if (!passwordInput) {
      setLocalError('Please enter your password.')
      return
    }
    try {
      await signIn(emailInput, passwordInput)
      setActionSuccess('Signed in successfully.')
      setTimeout(() => {
        onClose?.()
      }, 500)
    } catch {
      // Error is set in AuthContext and displayed
    }
  }

  // Create Account Handler
  const handleCreateAccount = async (e) => {
    e.preventDefault()
    setLocalError(null)
    if (!emailInput.trim()) {
      setLocalError('Please enter your email address.')
      return
    }
    if (!passwordInput) {
      setLocalError('Please enter a password.')
      return
    }
    if (passwordInput.length < 6) {
      setLocalError('Password must be at least 6 characters.')
      return
    }
    if (passwordInput !== confirmPasswordInput) {
      setLocalError('Passwords do not match.')
      return
    }
    try {
      await createAccount(emailInput, passwordInput)
      setActionSuccess('Account created and logged in.')
      setTimeout(() => {
        onClose?.()
      }, 500)
    } catch {
      // Error handled by AuthContext
    }
  }

  // Guest Mode Handler
  const handleGuestSignIn = async () => {
    setLocalError(null)
    try {
      await signInAsGuest()
      setActionSuccess('Logged in as Guest.')
      setTimeout(() => {
        onClose?.()
      }, 500)
    } catch {
      // Error handled by AuthContext
    }
  }

  // Convert Guest Handler
  const handleConvertGuest = async (e) => {
    e.preventDefault()
    setLocalError(null)
    if (!emailInput.trim()) {
      setLocalError('Please enter your email address.')
      return
    }
    if (!passwordInput) {
      setLocalError('Please enter a password.')
      return
    }
    if (passwordInput.length < 6) {
      setLocalError('Password must be at least 6 characters.')
      return
    }
    if (passwordInput !== confirmPasswordInput) {
      setLocalError('Passwords do not match.')
      return
    }
    try {
      await convertGuestToAccount(emailInput, passwordInput)
      setActionSuccess('Guest session successfully converted to full account!')
      setTimeout(() => {
        setMode('profile')
      }, 700)
    } catch {
      // Error handled by AuthContext
    }
  }

  // Sign Out Handler
  const handleSignOut = async () => {
    try {
      await signOut()
      setActionSuccess('Signed out.')
      setMode('sign_in')
    } catch {
      // Error handled by AuthContext
    }
  }

  const activeError = localError || authError

  // Resolve Title and Subtitle dynamically
  const getModalMeta = () => {
    if (!isConfigured) {
      return {
        title: 'CLOUD CLEARANCE',
        subtitle: 'Firebase Configuration Unavailable',
      }
    }
    switch (mode) {
      case 'profile':
        return {
          title: 'SURVIVOR PROFILE',
          subtitle: 'Active Operational Clearance',
        }
      case 'convert_guest':
        return {
          title: 'UPGRADE ACCOUNT',
          subtitle: 'Attach Permanent Credentials to Guest Session',
        }
      case 'confirm_sign_out':
        return {
          title: 'CONFIRM SIGN OUT',
          subtitle: 'Disconnect Current Session',
        }
      case 'create_account':
        return {
          title: 'REGISTER CLEARANCE',
          subtitle: 'Create a Permanent Survivor Account',
        }
      case 'sign_in':
      default:
        return {
          title: 'SURVIVOR SIGN IN',
          subtitle: 'Authenticate to Access Cloud Saves',
        }
    }
  }

  const { title, subtitle } = getModalMeta()

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={title}
      subtitle={subtitle}
      size="sm"
      className="lv-auth-modal"
    >
      <div className="lv-auth-container" data-testid="auth-modal-content">
        {/* Missing Firebase Configuration Fallback */}
        {!isConfigured ? (
          <div className="lv-auth-form">
            <div className="lv-auth-notice lv-auth-notice--warning" role="alert">
              <span className="lv-auth-notice__title">Offline / Local Mode Active</span>
              <span>
                Firebase credentials are not configured in this build environment. Local saves,
                settings, and gameplay operate normally in offline mode.
              </span>
            </div>
            <Button variant="primary" size="md" fullWidth onClick={onClose} data-testid="auth-close-btn">
              Continue Playing Offline
            </Button>
          </div>
        ) : null}

        {/* Normal Configured Flow */}
        {isConfigured && mode === 'profile' ? (
          <div className="lv-auth-form" data-testid="auth-profile-view">
            <div className="lv-auth-profile-card">
              <div className="lv-auth-profile-row">
                <span className="lv-auth-profile-label">Status</span>
                <span
                  className={[
                    'lv-auth-badge',
                    isGuest ? 'lv-auth-badge--guest' : 'lv-auth-badge--email',
                  ].join(' ')}
                >
                  <span className="lv-auth-badge-dot" aria-hidden="true" />
                  {isGuest ? 'Guest Session' : 'Verified Account'}
                </span>
              </div>

              {isEmailUser ? (
                <div className="lv-auth-profile-row">
                  <span className="lv-auth-profile-label">Email</span>
                  <span className="lv-auth-profile-value">{userEmail}</span>
                </div>
              ) : null}

              <div className="lv-auth-profile-row">
                <span className="lv-auth-profile-label">Survivor UID</span>
                <span
                  className="lv-auth-profile-value"
                  style={{ fontFamily: 'var(--font-mono)', fontSize: '0.75rem', color: '#94a3b8' }}
                >
                  {userId ? `${userId.slice(0, 12)}...` : 'Unknown'}
                </span>
              </div>
            </div>

            {isGuest ? (
              <div className="lv-auth-notice" role="note">
                <span className="lv-auth-notice__title">Temporary Session</span>
                <span>
                  You are currently playing as an anonymous guest. Upgrade to a permanent account to
                  keep your progression safe across devices and browsers.
                </span>
              </div>
            ) : null}

            {actionSuccess ? (
              <div style={{ color: '#34d399', fontSize: '0.8125rem', textAlign: 'center' }}>
                {actionSuccess}
              </div>
            ) : null}

            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem', marginTop: '0.25rem' }}>
              {isGuest ? (
                <Button
                  variant="primary"
                  size="md"
                  fullWidth
                  onClick={() => handleSwitchMode('convert_guest')}
                  data-testid="auth-upgrade-btn"
                >
                  Upgrade to Full Account
                </Button>
              ) : null}

              <Button
                variant="secondary"
                size="md"
                fullWidth
                onClick={() => handleSwitchMode('confirm_sign_out')}
                data-testid="auth-signout-init-btn"
              >
                Sign Out
              </Button>
            </div>
          </div>
        ) : null}

        {isConfigured && mode === 'confirm_sign_out' ? (
          <div className="lv-auth-form" data-testid="auth-confirm-signout-view">
            <div
              className={[
                'lv-auth-notice',
                isGuest ? 'lv-auth-notice--warning' : '',
              ].filter(Boolean).join(' ')}
              role="alert"
            >
              <span className="lv-auth-notice__title">
                {isGuest ? 'Warning: Anonymous Session' : 'Safe Sign Out'}
              </span>
              <span>
                {isGuest
                  ? 'Signing out of a guest account without converting it will forfeit this guest session. To keep your progress, upgrade with an email first.'
                  : 'Signing out will disconnect your active cloud session. Your cloud saves and settings remain safe.'}
              </span>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem', marginTop: '0.5rem' }}>
              <Button
                variant="danger"
                size="md"
                fullWidth
                onClick={handleSignOut}
                disabled={isSubmitting}
                data-testid="auth-signout-confirm-btn"
              >
                {isSubmitting ? 'Signing Out...' : 'Confirm Sign Out'}
              </Button>
              <Button
                variant="secondary"
                size="md"
                fullWidth
                onClick={() => handleSwitchMode('profile')}
                disabled={isSubmitting}
                data-testid="auth-signout-cancel-btn"
              >
                Cancel
              </Button>
            </div>
          </div>
        ) : null}

        {isConfigured && (mode === 'sign_in' || mode === 'create_account') ? (
          <div className="lv-auth-form">
            {/* View Switcher Tabs */}
            <div className="lv-auth-tabs" role="tablist">
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'sign_in'}
                className={['lv-auth-tab', mode === 'sign_in' ? 'lv-auth-tab--active' : ''].join(' ')}
                onClick={() => handleSwitchMode('sign_in')}
                data-testid="auth-tab-signin"
              >
                Sign In
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'create_account'}
                className={['lv-auth-tab', mode === 'create_account' ? 'lv-auth-tab--active' : ''].join(' ')}
                onClick={() => handleSwitchMode('create_account')}
                data-testid="auth-tab-create"
              >
                Create Account
              </button>
            </div>

            {/* Error Notification */}
            {activeError ? (
              <div className="lv-auth-error" role="alert" data-testid="auth-error-banner">
                <svg className="lv-auth-error__icon" width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                  <path d="M8 1a7 7 0 100 14A7 7 0 008 1zM8 4v5M8 11.5h.01" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
                <span>{activeError}</span>
              </div>
            ) : null}

            {actionSuccess ? (
              <div style={{ color: '#34d399', fontSize: '0.8125rem', textAlign: 'center' }}>
                {actionSuccess}
              </div>
            ) : null}

            <form
              onSubmit={mode === 'sign_in' ? handleSignIn : handleCreateAccount}
              className="lv-auth-form"
            >
              <div className="lv-auth-field">
                <label className="lv-auth-label" htmlFor="auth-email-input">
                  Email Address
                </label>
                <input
                  id="auth-email-input"
                  type="email"
                  autoComplete="email"
                  required
                  placeholder="survivor@facility.net"
                  className="lv-auth-input"
                  value={emailInput}
                  onChange={handleInputChange(setEmailInput)}
                  onKeyDown={handleInputKeyDown}
                  disabled={isSubmitting}
                  data-testid="auth-email-input"
                />
              </div>

              <div className="lv-auth-field">
                <label className="lv-auth-label" htmlFor="auth-password-input">
                  Password
                </label>
                <div className="lv-auth-input-wrapper">
                  <input
                    id="auth-password-input"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete={mode === 'sign_in' ? 'current-password' : 'new-password'}
                    required
                    placeholder="Min 6 characters"
                    className="lv-auth-input lv-auth-input--with-toggle"
                    value={passwordInput}
                    onChange={handleInputChange(setPasswordInput)}
                    onKeyDown={handleInputKeyDown}
                    disabled={isSubmitting}
                    data-testid="auth-password-input"
                  />
                  <button
                    type="button"
                    className="lv-auth-input-toggle"
                    onClick={() => setShowPassword((p) => !p)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    tabIndex={-1}
                  >
                    {showPassword ? (
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24" />
                        <line x1="1" y1="1" x2="23" y2="23" />
                      </svg>
                    ) : (
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
                        <circle cx="12" cy="12" r="3" />
                      </svg>
                    )}
                  </button>
                </div>
              </div>

              {mode === 'create_account' ? (
                <div className="lv-auth-field">
                  <label className="lv-auth-label" htmlFor="auth-confirm-password-input">
                    Confirm Password
                  </label>
                  <div className="lv-auth-input-wrapper">
                    <input
                      id="auth-confirm-password-input"
                      type={showConfirmPassword ? 'text' : 'password'}
                      autoComplete="new-password"
                      required
                      placeholder="Repeat password"
                      className="lv-auth-input lv-auth-input--with-toggle"
                      value={confirmPasswordInput}
                      onChange={handleInputChange(setConfirmPasswordInput)}
                      onKeyDown={handleInputKeyDown}
                      disabled={isSubmitting}
                      data-testid="auth-confirm-password-input"
                    />
                    <button
                      type="button"
                      className="lv-auth-input-toggle"
                      onClick={() => setShowConfirmPassword((p) => !p)}
                      aria-label={showConfirmPassword ? 'Hide confirm password' : 'Show confirm password'}
                      tabIndex={-1}
                    >
                      {showConfirmPassword ? (
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                          <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24" />
                          <line x1="1" y1="1" x2="23" y2="23" />
                        </svg>
                      ) : (
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                          <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
                          <circle cx="12" cy="12" r="3" />
                        </svg>
                      )}
                    </button>
                  </div>
                </div>
              ) : null}

              <Button
                variant="primary"
                size="md"
                type="submit"
                fullWidth
                disabled={isSubmitting}
                data-testid="auth-submit-btn"
                style={{ marginTop: '0.25rem' }}
              >
                {isSubmitting
                  ? mode === 'sign_in'
                    ? 'Signing In...'
                    : 'Creating Account...'
                  : mode === 'sign_in'
                    ? 'Sign In'
                    : 'Create Account'}
              </Button>
            </form>

            <div className="lv-auth-divider">OR</div>

            <Button
              variant="secondary"
              size="md"
              fullWidth
              onClick={handleGuestSignIn}
              disabled={isSubmitting}
              data-testid="auth-guest-btn"
            >
              {isSubmitting ? 'Connecting...' : 'Play as Guest'}
            </Button>
          </div>
        ) : null}

        {isConfigured && mode === 'convert_guest' ? (
          <div className="lv-auth-form" data-testid="auth-convert-view">
            <div className="lv-auth-notice" role="note">
              <span className="lv-auth-notice__title">Convert Guest Session</span>
              <span>
                Registering an email and password attaches permanently to your current guest UID.
                Your current run, saves, and stats are preserved without interruption.
              </span>
            </div>

            {activeError ? (
              <div className="lv-auth-error" role="alert" data-testid="auth-error-banner">
                <svg className="lv-auth-error__icon" width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                  <path d="M8 1a7 7 0 100 14A7 7 0 008 1zM8 4v5M8 11.5h.01" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
                <span>{activeError}</span>
              </div>
            ) : null}

            {actionSuccess ? (
              <div style={{ color: '#34d399', fontSize: '0.8125rem', textAlign: 'center' }}>
                {actionSuccess}
              </div>
            ) : null}

            <form onSubmit={handleConvertGuest} className="lv-auth-form">
              <div className="lv-auth-field">
                <label className="lv-auth-label" htmlFor="convert-email-input">
                  Account Email
                </label>
                <input
                  id="convert-email-input"
                  type="email"
                  autoComplete="email"
                  required
                  placeholder="survivor@facility.net"
                  className="lv-auth-input"
                  value={emailInput}
                  onChange={handleInputChange(setEmailInput)}
                  onKeyDown={handleInputKeyDown}
                  disabled={isSubmitting}
                  data-testid="convert-email-input"
                />
              </div>

              <div className="lv-auth-field">
                <label className="lv-auth-label" htmlFor="convert-password-input">
                  Set Password
                </label>
                <div className="lv-auth-input-wrapper">
                  <input
                    id="convert-password-input"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="new-password"
                    required
                    placeholder="Min 6 characters"
                    className="lv-auth-input lv-auth-input--with-toggle"
                    value={passwordInput}
                    onChange={handleInputChange(setPasswordInput)}
                    onKeyDown={handleInputKeyDown}
                    disabled={isSubmitting}
                    data-testid="convert-password-input"
                  />
                  <button
                    type="button"
                    className="lv-auth-input-toggle"
                    onClick={() => setShowPassword((p) => !p)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    tabIndex={-1}
                  >
                    {showPassword ? (
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24" />
                        <line x1="1" y1="1" x2="23" y2="23" />
                      </svg>
                    ) : (
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
                        <circle cx="12" cy="12" r="3" />
                      </svg>
                    )}
                  </button>
                </div>
              </div>

              <div className="lv-auth-field">
                <label className="lv-auth-label" htmlFor="convert-confirm-password-input">
                  Confirm Password
                </label>
                <div className="lv-auth-input-wrapper">
                  <input
                    id="convert-confirm-password-input"
                    type={showConfirmPassword ? 'text' : 'password'}
                    autoComplete="new-password"
                    required
                    placeholder="Repeat password"
                    className="lv-auth-input lv-auth-input--with-toggle"
                    value={confirmPasswordInput}
                    onChange={handleInputChange(setConfirmPasswordInput)}
                    onKeyDown={handleInputKeyDown}
                    disabled={isSubmitting}
                    data-testid="convert-confirm-password-input"
                  />
                  <button
                    type="button"
                    className="lv-auth-input-toggle"
                    onClick={() => setShowConfirmPassword((p) => !p)}
                    aria-label={showConfirmPassword ? 'Hide confirm password' : 'Show confirm password'}
                    tabIndex={-1}
                  >
                    {showConfirmPassword ? (
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24" />
                        <line x1="1" y1="1" x2="23" y2="23" />
                      </svg>
                    ) : (
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
                        <circle cx="12" cy="12" r="3" />
                      </svg>
                    )}
                  </button>
                </div>
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem', marginTop: '0.25rem' }}>
                <Button
                  variant="primary"
                  size="md"
                  type="submit"
                  fullWidth
                  disabled={isSubmitting}
                  data-testid="convert-submit-btn"
                >
                  {isSubmitting ? 'Linking Account...' : 'Complete Upgrade'}
                </Button>
                <Button
                  variant="secondary"
                  size="md"
                  fullWidth
                  onClick={() => handleSwitchMode('profile')}
                  disabled={isSubmitting}
                  data-testid="convert-cancel-btn"
                >
                  Cancel
                </Button>
              </div>
            </form>
          </div>
        ) : null}
      </div>
    </Modal>
  )
}
