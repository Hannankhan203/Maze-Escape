// Player Authentication Modal for THE ABYSS
// Supports Start-Game Authentication Gate (Sign In, Create Account, Continue as Guest),
// Guest-to-Account Upgrade (linkWithCredential), Existing-Account Sign-In from Guest,
// Account Status, and Confirmed Sign Out using AuthContext.

import { useState, useEffect, useRef } from 'react'
import Modal from '../common/Modal.jsx'
import Button from '../common/Button.jsx'
import { useAuth } from '../../context/useAuth.js'
import { unlockSharedAudioContextSync } from '../../game/three/sharedAudioContext.js'

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

function resolveInitialViewMode({ isAuthenticated, isGuest, initialMode }) {
  if (isAuthenticated) {
    if (initialMode === 'confirm_sign_out') {
      return 'confirm_sign_out'
    }
    if (isGuest && (initialMode === 'convert_guest' || initialMode === 'create_account')) {
      return 'convert_guest'
    }
    if (isGuest && initialMode === 'sign_in') {
      return 'sign_in'
    }
    return 'profile'
  }

  if (initialMode === 'create_account') {
    return 'create_account'
  }
  return 'sign_in'
}

export default function AuthModal({
  isOpen = false,
  onClose = null,
  initialMode = 'sign_in',
  isLaunchGate = false,
  onAuthSuccess = null,
}) {
  const {
    userId,
    email: userEmail,
    isGuest,
    isEmailUser,
    isAuthenticated,
    isConfigured,
    loading,
    authError,
    isSubmitting,
    clearError,
    signIn,
    createAccount,
    signInAsGuest,
    convertGuestToAccount,
    signOut,
  } = useAuth()

  const [mode, setMode] = useState(() =>
    resolveInitialViewMode({ isAuthenticated, isGuest, initialMode })
  )
  const [openedFromProfile, setOpenedFromProfile] = useState(false)

  // Entered email is preserved when switching between Sign In and Create Account or retrying.
  // Passwords remain strictly temporary input state and are cleared on close/switch/success.
  const [emailInput, setEmailInput] = useState('')
  const [passwordInput, setPasswordInput] = useState('')
  const [confirmPasswordInput, setConfirmPasswordInput] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [showConfirmPassword, setShowConfirmPassword] = useState(false)
  const [localError, setLocalError] = useState(null)
  const [actionSuccess, setActionSuccess] = useState(null)

  const closeTimerRef = useRef(null)
  const isMountedRef = useRef(true)
  const authSuccessFiredRef = useRef(false)
  const sessionTokenRef = useRef(0)

  const clearPendingCloseTimer = () => {
    if (closeTimerRef.current !== null) {
      clearTimeout(closeTimerRef.current)
      closeTimerRef.current = null
    }
  }

  const clearTemporarySecrets = () => {
    setPasswordInput('')
    setConfirmPasswordInput('')
    setShowPassword(false)
    setShowConfirmPassword(false)
  }

  useEffect(() => {
    isMountedRef.current = true
    return () => {
      isMountedRef.current = false
      clearPendingCloseTimer()
    }
  }, [])

  // Cleanup any scheduled close timeout and invalidate stale async callbacks when modal closes
  useEffect(() => {
    if (!isOpen) {
      sessionTokenRef.current += 1
      authSuccessFiredRef.current = false
      clearPendingCloseTimer()
    } else {
      sessionTokenRef.current += 1
      authSuccessFiredRef.current = false
    }
    return () => {
      clearPendingCloseTimer()
    }
  }, [isOpen])

  // Sync modal state when opened, when initial loading finishes, or when target mode changes.
  // Do not reset mode mid-submission when AuthContext updates isAuthenticated/isGuest.
  const syncKey = isOpen ? `open-${loading}-${initialMode}-${isLaunchGate}` : null
  const [prevSyncKey, setPrevSyncKey] = useState(syncKey)

  if (syncKey !== prevSyncKey) {
    setPrevSyncKey(syncKey)
    if (isOpen) {
      setLocalError(null)
      setActionSuccess(null)
      clearTemporarySecrets()
      setOpenedFromProfile(false)
      setMode(resolveInitialViewMode({ isAuthenticated, isGuest, initialMode }))
    } else {
      clearTemporarySecrets()
      setLocalError(null)
      setActionSuccess(null)
    }
  }

  // Clear stale context errors when modal opens or switches target context
  useEffect(() => {
    if (isOpen) {
      clearError()
    }
  }, [isOpen, initialMode, isLaunchGate, clearError])

  const handleClose = () => {
    sessionTokenRef.current += 1
    authSuccessFiredRef.current = false
    clearPendingCloseTimer()
    clearTemporarySecrets()
    setLocalError(null)
    setActionSuccess(null)
    clearError()
    onClose?.()
  }

  // Race-safe launch continuation trigger:
  // Guarantees onAuthSuccess is invoked at most once for the current open modal session,
  // never after cancellation/unmount, and never conflicts with a delayed close timer.
  const triggerLaunchAuthSuccess = (capturedToken, payload) => {
    if (
      !isMountedRef.current ||
      !isOpen ||
      authSuccessFiredRef.current ||
      capturedToken !== sessionTokenRef.current ||
      typeof onAuthSuccess !== 'function'
    ) {
      return false
    }
    authSuccessFiredRef.current = true
    sessionTokenRef.current += 1
    clearPendingCloseTimer()
    clearTemporarySecrets()
    setLocalError(null)
    setActionSuccess(null)
    clearError()
    onAuthSuccess(payload)
    return true
  }

  const handleSwitchMode = (nextMode, { fromProfile = false } = {}) => {
    clearPendingCloseTimer()
    clearError()
    setLocalError(null)
    setActionSuccess(null)
    clearTemporarySecrets()
    setOpenedFromProfile(fromProfile)
    setMode(nextMode)
  }

  const handleInputChange = (setter) => (e) => {
    setLocalError(null)
    clearError()
    setter(e.target.value)
  }

  // Prevent unrelated gameplay hotkeys (P, W/A/S/D, F1, etc.) from activating while
  // authentication overlay is open, while still allowing Escape and Tab for Modal controls.
  const handleOverlayKeyDown = (e) => {
    if (!e) return
    if (e.key === 'Escape' || e.key === 'Tab') {
      return
    }
    e.stopPropagation()
    e.nativeEvent?.stopPropagation?.()
  }

  // Prevent accidental hotkey propagation on non-Enter keys inside inputs
  const handleInputKeyDown = (e) => {
    if (!e) return
    if (e.key === 'Escape' || e.key === 'Tab') {
      return
    }
    e.stopPropagation()
    e.nativeEvent?.stopPropagation?.()
  }

  const scheduleClose = (delayMs = 450) => {
    clearPendingCloseTimer()
    const capturedToken = sessionTokenRef.current
    closeTimerRef.current = setTimeout(() => {
      closeTimerRef.current = null
      if (!isMountedRef.current || capturedToken !== sessionTokenRef.current) {
        return
      }
      handleClose()
    }, delayMs)
  }

  // 1. Sign In Handler (supports both unauthenticated Sign In and Guest -> Existing Account Sign In)
  const handleSignIn = async (e) => {
    e.preventDefault()
    if (isSubmitting || loading) return
    unlockSharedAudioContextSync()
    const capturedToken = sessionTokenRef.current
    setLocalError(null)
    setActionSuccess(null)

    const trimmedEmail = emailInput.trim()
    if (!trimmedEmail) {
      setLocalError('Please enter your email address.')
      return
    }
    if (!EMAIL_PATTERN.test(trimmedEmail)) {
      setLocalError('Please enter a valid email address.')
      return
    }
    if (!passwordInput) {
      setLocalError('Please enter your password.')
      return
    }
    if (passwordInput.length < 6) {
      setLocalError('Password must be at least 6 characters.')
      return
    }

    try {
      const signedInUser = await signIn(trimmedEmail, passwordInput)
      if (!isMountedRef.current || capturedToken !== sessionTokenRef.current) {
        return
      }
      clearTemporarySecrets()
      if (isLaunchGate && typeof onAuthSuccess === 'function') {
        triggerLaunchAuthSuccess(capturedToken, {
          method: 'sign_in',
          user: signedInUser,
          isLocalGuest: false,
        })
        return
      }
      setActionSuccess('Signed in successfully.')
      scheduleClose(450)
    } catch {
      // Error is mapped and stored in AuthContext; popup remains open with email preserved
    }
  }

  // 2. Create Account Handler
  const handleCreateAccount = async (e) => {
    e.preventDefault()
    if (isSubmitting || loading) return
    unlockSharedAudioContextSync()
    const capturedToken = sessionTokenRef.current
    setLocalError(null)
    setActionSuccess(null)

    const trimmedEmail = emailInput.trim()
    if (!trimmedEmail) {
      setLocalError('Please enter your email address.')
      return
    }
    if (!EMAIL_PATTERN.test(trimmedEmail)) {
      setLocalError('Please enter a valid email address.')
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
      const createdUser = await createAccount(trimmedEmail, passwordInput)
      if (!isMountedRef.current || capturedToken !== sessionTokenRef.current) {
        return
      }
      clearTemporarySecrets()
      if (isLaunchGate && typeof onAuthSuccess === 'function') {
        triggerLaunchAuthSuccess(capturedToken, {
          method: 'create_account',
          user: createdUser,
          isLocalGuest: false,
        })
        return
      }
      setActionSuccess('Account created and signed in.')
      scheduleClose(450)
    } catch {
      // Error handled by AuthContext; popup remains open with email preserved
    }
  }

  // 3. Continue as Guest Handler (Firebase Anonymous Auth with Local-Only Guest Fallback on Launch Gate)
  const handleGuestSignIn = async () => {
    if (isSubmitting || loading) return
    unlockSharedAudioContextSync()
    const capturedToken = sessionTokenRef.current
    setLocalError(null)
    setActionSuccess(null)

    if (isAuthenticated) {
      if (isLaunchGate && typeof onAuthSuccess === 'function') {
        triggerLaunchAuthSuccess(capturedToken, {
          method: isGuest ? 'firebase_guest' : 'authenticated',
          isLocalGuest: false,
        })
      } else {
        handleClose()
      }
      return
    }

    // When Firebase is unconfigured, allow local-only guest session continuation from the launch gate
    if (!isConfigured) {
      if (isLaunchGate && typeof onAuthSuccess === 'function') {
        clearTemporarySecrets()
        triggerLaunchAuthSuccess(capturedToken, {
          method: 'local_guest',
          user: null,
          isLocalGuest: true,
        })
      }
      return
    }

    try {
      const guestUser = await signInAsGuest()
      if (!isMountedRef.current || capturedToken !== sessionTokenRef.current) {
        return
      }
      clearTemporarySecrets()
      if (isLaunchGate && typeof onAuthSuccess === 'function') {
        triggerLaunchAuthSuccess(capturedToken, {
          method: 'firebase_guest',
          user: guestUser,
          isLocalGuest: false,
        })
        return
      }
      setActionSuccess('Guest session started.')
      scheduleClose(450)
    } catch {
      // When anonymous authentication cannot be completed due to a network/service failure
      // during Start Game launch-gate continuation, allow a local-only guest session so
      // the player can enter gameplay without falsely claiming cloud saves are active.
      if (
        isMountedRef.current &&
        capturedToken === sessionTokenRef.current &&
        isLaunchGate &&
        typeof onAuthSuccess === 'function'
      ) {
        clearError()
        setLocalError(null)
        clearTemporarySecrets()
        triggerLaunchAuthSuccess(capturedToken, {
          method: 'local_guest',
          user: null,
          isLocalGuest: true,
        })
      }
    }
  }

  // 4. Convert Guest Handler (linkWithCredential preserving anonymous Firebase UID & saves)
  const handleConvertGuest = async (e) => {
    e.preventDefault()
    if (isSubmitting || loading) return
    unlockSharedAudioContextSync()
    const capturedToken = sessionTokenRef.current
    setLocalError(null)
    setActionSuccess(null)

    const trimmedEmail = emailInput.trim()
    if (!trimmedEmail) {
      setLocalError('Please enter your email address.')
      return
    }
    if (!EMAIL_PATTERN.test(trimmedEmail)) {
      setLocalError('Please enter a valid email address.')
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
      await convertGuestToAccount(trimmedEmail, passwordInput)
      if (!isMountedRef.current || capturedToken !== sessionTokenRef.current) {
        return
      }
      clearTemporarySecrets()
      setActionSuccess(
        'Guest account upgraded successfully. Your session identity and cloud saves were preserved.'
      )
      scheduleClose(550)
    } catch {
      // Error handled by AuthContext; active guest session remains preserved
    }
  }

  // 5. Confirmed Sign Out Handler
  const handleSignOut = async () => {
    if (isSubmitting || loading) return
    const capturedToken = sessionTokenRef.current
    setLocalError(null)
    try {
      await signOut()
      if (!isMountedRef.current || capturedToken !== sessionTokenRef.current) {
        return
      }
      setEmailInput('')
      clearTemporarySecrets()
      handleClose()
    } catch {
      // Error handled by AuthContext
    }
  }

  const activeError = localError || authError
  const isGuestSigningIntoExistingAccount = Boolean(
    isAuthenticated && isGuest && mode === 'sign_in'
  )

  const getModalMeta = () => {
    if (loading) {
      return {
        title: isLaunchGate ? 'ENTERING THE ABYSS' : 'ACCOUNT STATUS',
        subtitle: 'Checking Authentication Session',
      }
    }
    if (isLaunchGate) {
      return {
        title: 'ENTER THE ABYSS',
        subtitle:
          mode === 'create_account'
            ? 'Create an Account or Continue as Guest to Launch'
            : 'Sign In, Create an Account, or Continue as Guest',
      }
    }
    if (!isConfigured) {
      return {
        title: 'LOCAL GUEST SESSION',
        subtitle: 'Cloud Authentication Unavailable (Offline Mode)',
      }
    }
    if (isGuestSigningIntoExistingAccount) {
      return {
        title: 'SIGN IN TO EXISTING ACCOUNT',
        subtitle: 'Switch From Current Guest Session to Registered Account',
      }
    }
    switch (mode) {
      case 'profile':
        return {
          title: 'SURVIVOR ACCOUNT',
          subtitle: isGuest ? 'Active Guest Session' : 'Authenticated Survivor Account',
        }
      case 'convert_guest':
        return {
          title: 'UPGRADE GUEST ACCOUNT',
          subtitle: 'Attach Email & Password to Current Guest Session',
        }
      case 'confirm_sign_out':
        return {
          title: 'CONFIRM SIGN OUT',
          subtitle: 'Disconnect Current Browser Session',
        }
      case 'create_account':
        return {
          title: 'CREATE ACCOUNT',
          subtitle: 'Register an Email & Password Account',
        }
      case 'sign_in':
      default:
        return {
          title: 'SURVIVOR SIGN IN',
          subtitle: 'Sign In With Your Existing Account',
        }
    }
  }

  const { title, subtitle } = getModalMeta()

  const handleCancelSubflow = () => {
    if (openedFromProfile && isAuthenticated) {
      handleSwitchMode('profile', { fromProfile: false })
      return
    }
    handleClose()
  }

  const showSignInOrCreateForm = Boolean(
    !loading &&
      isConfigured &&
      (mode === 'sign_in' || mode === 'create_account') &&
      (!isAuthenticated || isGuestSigningIntoExistingAccount || Boolean(actionSuccess))
  )

  return (
    <Modal
      isOpen={isOpen}
      onClose={handleClose}
      title={title}
      subtitle={subtitle}
      size="sm"
      className="lv-auth-modal"
      closeOnEscape={!isSubmitting}
      closeOnBackdrop={!isSubmitting}
    >
      <div
        className="lv-auth-container"
        data-testid="auth-modal-content"
        data-auth-overlay="true"
        onKeyDown={handleOverlayKeyDown}
      >
        {/* Loading / Session Restoration State */}
        {loading ? (
          <div className="lv-auth-form" data-testid="auth-loading-view">
            <div className="lv-auth-notice" role="status" aria-live="polite">
              <span className="lv-auth-notice__title">Restoring Session</span>
              <span>Checking for an active survivor session. Please wait a moment.</span>
            </div>
            <Button
              variant="secondary"
              size="md"
              fullWidth
              type="button"
              onClick={handleClose}
              data-testid="auth-loading-close-btn"
            >
              Cancel
            </Button>
          </div>
        ) : null}

        {/* Missing Firebase Configuration Fallback */}
        {!loading && !isConfigured ? (
          <div className="lv-auth-form" data-testid="auth-offline-view">
            <div className="lv-auth-notice lv-auth-notice--warning" role="alert">
              <span className="lv-auth-notice__title">
                {isLaunchGate
                  ? 'Cloud Authentication Unavailable — Local Guest Play Available'
                  : 'Local Guest Session (Offline Mode)'}
              </span>
              <span>
                Firebase authentication is unavailable in this environment. Cloud autosaves and
                cloud save slots are disabled, but you can play normally in a local guest session.
              </span>
            </div>

            {isLaunchGate ? (
              <div className="lv-auth-actions">
                <Button
                  variant="primary"
                  size="md"
                  fullWidth
                  type="button"
                  onClick={handleGuestSignIn}
                  data-testid="auth-guest-btn"
                >
                  Continue as Guest (Local Session)
                </Button>
                <Button
                  variant="secondary"
                  size="md"
                  fullWidth
                  type="button"
                  onClick={handleClose}
                  data-testid="auth-cancel-btn"
                >
                  Cancel
                </Button>
              </div>
            ) : (
              <Button
                variant="primary"
                size="md"
                fullWidth
                type="button"
                onClick={handleClose}
                data-testid="auth-close-btn"
              >
                Back to Menu
              </Button>
            )}
          </div>
        ) : null}

        {/* Account Status / Profile View */}
        {!loading && isConfigured && isAuthenticated && mode === 'profile' ? (
          <div className="lv-auth-form" data-testid="auth-profile-view">
            <div className="lv-auth-profile-card">
              <div className="lv-auth-profile-row">
                <span className="lv-auth-profile-label">Status</span>
                <span
                  className={[
                    'lv-auth-badge',
                    isGuest ? 'lv-auth-badge--guest' : 'lv-auth-badge--email',
                  ].join(' ')}
                  data-testid="auth-profile-status-badge"
                >
                  <span className="lv-auth-badge-dot" aria-hidden="true" />
                  {isGuest ? 'Guest Session' : 'Email Account'}
                </span>
              </div>

              {isEmailUser ? (
                <div className="lv-auth-profile-row">
                  <span className="lv-auth-profile-label">Email</span>
                  <span
                    className="lv-auth-profile-value"
                    data-testid="auth-profile-email"
                  >
                    {userEmail}
                  </span>
                </div>
              ) : null}

              <div className="lv-auth-profile-row">
                <span className="lv-auth-profile-label">Account ID</span>
                <span className="lv-auth-profile-value lv-auth-profile-value--mono">
                  {userId ? `${userId.slice(0, 12)}...` : 'Unavailable'}
                </span>
              </div>
            </div>

            {isGuest ? (
              <div className="lv-auth-notice" role="note">
                <span className="lv-auth-notice__title">Guest Session Active</span>
                <span>
                  You are signed in as an anonymous guest. Upgrade this guest account with an email
                  and password to keep your current guest UID and cloud saves permanently, or sign
                  in to a different existing account.
                </span>
              </div>
            ) : null}

            {actionSuccess ? (
              <div className="lv-auth-success" role="status" aria-live="polite">
                {actionSuccess}
              </div>
            ) : null}

            <div className="lv-auth-actions">
              {isGuest ? (
                <>
                  <Button
                    variant="primary"
                    size="md"
                    fullWidth
                    type="button"
                    onClick={() => handleSwitchMode('convert_guest', { fromProfile: true })}
                    disabled={isSubmitting}
                    data-testid="auth-upgrade-btn"
                  >
                    Upgrade Guest Account
                  </Button>
                  <Button
                    variant="secondary"
                    size="md"
                    fullWidth
                    type="button"
                    onClick={() => handleSwitchMode('sign_in', { fromProfile: true })}
                    disabled={isSubmitting}
                    data-testid="auth-guest-switch-signin-btn"
                  >
                    Sign In to Existing Account
                  </Button>
                </>
              ) : null}

              <Button
                variant="danger"
                size="md"
                fullWidth
                type="button"
                onClick={() => handleSwitchMode('confirm_sign_out', { fromProfile: true })}
                disabled={isSubmitting}
                data-testid="auth-signout-init-btn"
              >
                Sign Out
              </Button>

              <Button
                variant="secondary"
                size="md"
                fullWidth
                type="button"
                onClick={handleClose}
                disabled={isSubmitting}
                data-testid="auth-profile-back-btn"
              >
                Back
              </Button>
            </div>
          </div>
        ) : null}

        {/* Confirmed Sign-Out View */}
        {!loading && isConfigured && isAuthenticated && mode === 'confirm_sign_out' ? (
          <div className="lv-auth-form" data-testid="auth-confirm-signout-view">
            <div
              className={[
                'lv-auth-notice',
                isGuest ? 'lv-auth-notice--warning' : '',
              ]
                .filter(Boolean)
                .join(' ')}
              role="alert"
            >
              <span className="lv-auth-notice__title">
                {isGuest ? 'Sign Out of Guest Session?' : 'Sign Out of Account?'}
              </span>
              <span>
                {isGuest
                  ? 'Signing out disconnects this anonymous guest session on this browser. Your Firebase account record is not deleted, and your current gameplay state will not be cleared, but you will not be able to sign back into this guest session unless you upgrade it with an email and password first.'
                  : 'Signing out disconnects your account from this browser. Your Firebase account is not deleted, and your current gameplay state will not be cleared or overwritten.'}
              </span>
            </div>

            {activeError ? (
              <div className="lv-auth-error" role="alert" data-testid="auth-error-banner">
                <svg
                  className="lv-auth-error__icon"
                  width="16"
                  height="16"
                  viewBox="0 0 16 16"
                  fill="none"
                  aria-hidden="true"
                >
                  <path
                    d="M8 1a7 7 0 100 14A7 7 0 008 1zM8 4v5M8 11.5h.01"
                    stroke="currentColor"
                    strokeWidth="1.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
                <span>{activeError}</span>
              </div>
            ) : null}

            <div className="lv-auth-actions">
              <Button
                variant="danger"
                size="md"
                fullWidth
                type="button"
                onClick={handleSignOut}
                disabled={isSubmitting}
                data-testid="auth-signout-confirm-btn"
              >
                {isSubmitting ? 'Signing Out...' : 'Confirm Sign Out'}
              </Button>
              {isGuest ? (
                <Button
                  variant="primary"
                  size="md"
                  fullWidth
                  type="button"
                  onClick={() =>
                    handleSwitchMode('convert_guest', { fromProfile: openedFromProfile })
                  }
                  disabled={isSubmitting}
                  data-testid="auth-signout-upgrade-btn"
                >
                  Upgrade Guest Account Instead
                </Button>
              ) : null}
              <Button
                variant="secondary"
                size="md"
                fullWidth
                type="button"
                onClick={handleCancelSubflow}
                disabled={isSubmitting}
                data-testid="auth-signout-cancel-btn"
              >
                Cancel
              </Button>
            </div>
          </div>
        ) : null}

        {/* Unauthenticated Sign In & Create Account Forms + Guest->Existing Account Sign In */}
        {showSignInOrCreateForm ? (
          <div className="lv-auth-form">
            {isLaunchGate ? (
              <div
                className="lv-auth-launch-callout"
                role="note"
                data-testid="auth-launch-gate-banner"
              >
                <span className="lv-auth-launch-callout__title">
                  Authentication Choice
                </span>
                <span className="lv-auth-launch-callout__text">
                  You are not signed in. Sign in or create an account to enable persistent cloud
                  saves, or continue as a guest to enter THE ABYSS immediately.
                </span>
              </div>
            ) : null}

            {isGuestSigningIntoExistingAccount ? (
              <div
                className="lv-auth-notice lv-auth-notice--warning"
                role="note"
                data-testid="auth-guest-switch-notice"
              >
                <span className="lv-auth-notice__title">
                  Switching to an Existing Account
                </span>
                <span>
                  Signing into an existing account changes your active cloud UID. Your current
                  in-memory gameplay run will remain intact as unsaved progress under your account,
                  while any cloud saves created during this guest session remain associated with the
                  original guest session.
                </span>
              </div>
            ) : (
              <div className="lv-auth-tabs" role="tablist" aria-label="Authentication mode">
                <button
                  type="button"
                  role="tab"
                  aria-selected={mode === 'sign_in'}
                  className={[
                    'lv-auth-tab',
                    mode === 'sign_in' ? 'lv-auth-tab--active' : '',
                  ]
                    .filter(Boolean)
                    .join(' ')}
                  onClick={() => handleSwitchMode('sign_in')}
                  disabled={isSubmitting}
                  data-testid="auth-tab-signin"
                >
                  Sign In
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={mode === 'create_account'}
                  className={[
                    'lv-auth-tab',
                    mode === 'create_account' ? 'lv-auth-tab--active' : '',
                  ]
                    .filter(Boolean)
                    .join(' ')}
                  onClick={() => handleSwitchMode('create_account')}
                  disabled={isSubmitting}
                  data-testid="auth-tab-create"
                >
                  Create Account
                </button>
              </div>
            )}

            {activeError ? (
              <div className="lv-auth-error" role="alert" data-testid="auth-error-banner">
                <svg
                  className="lv-auth-error__icon"
                  width="16"
                  height="16"
                  viewBox="0 0 16 16"
                  fill="none"
                  aria-hidden="true"
                >
                  <path
                    d="M8 1a7 7 0 100 14A7 7 0 008 1zM8 4v5M8 11.5h.01"
                    stroke="currentColor"
                    strokeWidth="1.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
                <span>{activeError}</span>
              </div>
            ) : null}

            {actionSuccess ? (
              <div className="lv-auth-success" role="status" aria-live="polite">
                {actionSuccess}
              </div>
            ) : null}

            <form
              onSubmit={mode === 'sign_in' ? handleSignIn : handleCreateAccount}
              className="lv-auth-form"
              noValidate
              data-testid={mode === 'sign_in' ? 'auth-signin-form' : 'auth-create-form'}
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
                    autoComplete={
                      mode === 'sign_in' ? 'current-password' : 'new-password'
                    }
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
                    aria-pressed={showPassword}
                    disabled={isSubmitting}
                    data-testid="auth-password-toggle"
                  >
                    {showPassword ? (
                      <svg
                        width="16"
                        height="16"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        aria-hidden="true"
                      >
                        <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24" />
                        <line x1="1" y1="1" x2="23" y2="23" />
                      </svg>
                    ) : (
                      <svg
                        width="16"
                        height="16"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        aria-hidden="true"
                      >
                        <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
                        <circle cx="12" cy="12" r="3" />
                      </svg>
                    )}
                  </button>
                </div>
              </div>

              {mode === 'create_account' ? (
                <div className="lv-auth-field">
                  <label
                    className="lv-auth-label"
                    htmlFor="auth-confirm-password-input"
                  >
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
                      aria-label={
                        showConfirmPassword
                          ? 'Hide confirm password'
                          : 'Show confirm password'
                      }
                      aria-pressed={showConfirmPassword}
                      disabled={isSubmitting}
                      data-testid="auth-confirm-password-toggle"
                    >
                      {showConfirmPassword ? (
                        <svg
                          width="16"
                          height="16"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="2"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          aria-hidden="true"
                        >
                          <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24" />
                          <line x1="1" y1="1" x2="23" y2="23" />
                        </svg>
                      ) : (
                        <svg
                          width="16"
                          height="16"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="2"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          aria-hidden="true"
                        >
                          <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
                          <circle cx="12" cy="12" r="3" />
                        </svg>
                      )}
                    </button>
                  </div>
                </div>
              ) : null}

              <div className="lv-auth-actions">
                <Button
                  variant="primary"
                  size="md"
                  type="submit"
                  fullWidth
                  disabled={isSubmitting}
                  data-testid="auth-submit-btn"
                >
                  {isSubmitting
                    ? mode === 'sign_in'
                      ? 'Signing In...'
                      : 'Creating Account...'
                    : mode === 'sign_in'
                      ? isLaunchGate
                        ? 'Sign In & Enter'
                        : 'Sign In'
                      : isLaunchGate
                        ? 'Create Account & Enter'
                        : 'Create Account'}
                </Button>

                {isGuestSigningIntoExistingAccount ? (
                  <Button
                    variant="secondary"
                    size="sm"
                    type="button"
                    fullWidth
                    onClick={() =>
                      handleSwitchMode('convert_guest', { fromProfile: openedFromProfile })
                    }
                    disabled={isSubmitting}
                    data-testid="auth-switch-to-upgrade-btn"
                  >
                    Upgrade Current Guest Account Instead
                  </Button>
                ) : null}
              </div>
            </form>

            {!isGuestSigningIntoExistingAccount ? (
              <>
                <div className="lv-auth-divider">OR</div>

                <Button
                  variant="secondary"
                  size="md"
                  type="button"
                  fullWidth
                  onClick={handleGuestSignIn}
                  disabled={isSubmitting}
                  className="lv-auth-guest-choice-btn"
                  data-testid="auth-guest-btn"
                >
                  {isSubmitting ? 'Connecting...' : 'Continue as Guest'}
                </Button>
              </>
            ) : null}

            <div className="lv-auth-actions">
              <Button
                variant="ghost"
                size="sm"
                type="button"
                fullWidth
                onClick={isGuestSigningIntoExistingAccount ? handleCancelSubflow : handleClose}
                disabled={isSubmitting}
                data-testid="auth-cancel-btn"
              >
                {isLaunchGate ? 'Cancel' : 'Cancel / Back'}
              </Button>
            </div>
          </div>
        ) : null}

        {/* Guest-to-Account Conversion Form */}
        {!loading &&
        isConfigured &&
        isAuthenticated &&
        (isGuest || Boolean(actionSuccess)) &&
        mode === 'convert_guest' ? (
          <div className="lv-auth-form" data-testid="auth-convert-view">
            <div className="lv-auth-notice" role="note">
              <span className="lv-auth-notice__title">Preserve Guest Identity & Cloud Saves</span>
              <span>
                Upgrading links an email and password directly to your existing guest account,
                preserving your guest UID, cloud save slots, and current gameplay session without
                creating a duplicate account.
              </span>
            </div>

            {activeError ? (
              <div className="lv-auth-error" role="alert" data-testid="auth-error-banner">
                <svg
                  className="lv-auth-error__icon"
                  width="16"
                  height="16"
                  viewBox="0 0 16 16"
                  fill="none"
                  aria-hidden="true"
                >
                  <path
                    d="M8 1a7 7 0 100 14A7 7 0 008 1zM8 4v5M8 11.5h.01"
                    stroke="currentColor"
                    strokeWidth="1.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
                <span>{activeError}</span>
              </div>
            ) : null}

            {actionSuccess ? (
              <div className="lv-auth-success" role="status" aria-live="polite">
                {actionSuccess}
              </div>
            ) : null}

            <form
              onSubmit={handleConvertGuest}
              className="lv-auth-form"
              noValidate
              data-testid="auth-convert-form"
            >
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
                    aria-pressed={showPassword}
                    disabled={isSubmitting}
                    data-testid="convert-password-toggle"
                  >
                    {showPassword ? (
                      <svg
                        width="16"
                        height="16"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        aria-hidden="true"
                      >
                        <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24" />
                        <line x1="1" y1="1" x2="23" y2="23" />
                      </svg>
                    ) : (
                      <svg
                        width="16"
                        height="16"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        aria-hidden="true"
                      >
                        <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
                        <circle cx="12" cy="12" r="3" />
                      </svg>
                    )}
                  </button>
                </div>
              </div>

              <div className="lv-auth-field">
                <label
                  className="lv-auth-label"
                  htmlFor="convert-confirm-password-input"
                >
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
                    aria-label={
                      showConfirmPassword
                        ? 'Hide confirm password'
                        : 'Show confirm password'
                    }
                    aria-pressed={showConfirmPassword}
                    disabled={isSubmitting}
                    data-testid="convert-confirm-password-toggle"
                  >
                    {showConfirmPassword ? (
                      <svg
                        width="16"
                        height="16"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        aria-hidden="true"
                      >
                        <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24" />
                        <line x1="1" y1="1" x2="23" y2="23" />
                      </svg>
                    ) : (
                      <svg
                        width="16"
                        height="16"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        aria-hidden="true"
                      >
                        <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
                        <circle cx="12" cy="12" r="3" />
                      </svg>
                    )}
                  </button>
                </div>
              </div>

              <div className="lv-auth-actions">
                <Button
                  variant="primary"
                  size="md"
                  type="submit"
                  fullWidth
                  disabled={isSubmitting}
                  data-testid="convert-submit-btn"
                >
                  {isSubmitting ? 'Upgrading Account...' : 'Upgrade Account'}
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  type="button"
                  fullWidth
                  onClick={() =>
                    handleSwitchMode('sign_in', { fromProfile: openedFromProfile })
                  }
                  disabled={isSubmitting}
                  data-testid="convert-switch-signin-btn"
                >
                  Sign In to Existing Account Instead
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  type="button"
                  fullWidth
                  onClick={handleCancelSubflow}
                  disabled={isSubmitting}
                  data-testid="convert-cancel-btn"
                >
                  Cancel / Back
                </Button>
              </div>
            </form>
          </div>
        ) : null}
      </div>
    </Modal>
  )
}
