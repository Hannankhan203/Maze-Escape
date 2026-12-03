// Reusable Account Status & Authentication Entry Bar for THE ABYSS
// Integrated into Start Screen and Pause Screen navigation without cluttering gameplay HUD.

import { useState } from 'react'
import { useAuth } from '../../context/useAuth.js'

export default function AccountStatusBar({
  placement = 'start',
  onOpenAuthModal = null,
}) {
  const {
    email,
    isGuest,
    isAuthenticated,
    isConfigured,
    loading,
    isSubmitting,
    authError,
    clearError,
    signInAsGuest,
  } = useAuth()

  const [guestActionError, setGuestActionError] = useState(null)

  const handleOpen = (mode) => {
    setGuestActionError(null)
    clearError()
    onOpenAuthModal?.(mode)
  }

  const handleDirectGuestSignIn = async () => {
    if (loading || isSubmitting || isAuthenticated) return
    setGuestActionError(null)
    clearError()

    if (!isConfigured) {
      onOpenAuthModal?.('sign_in')
      return
    }

    try {
      await signInAsGuest()
    } catch (err) {
      setGuestActionError(
        err instanceof Error ? err.message : 'Unable to start guest session.'
      )
    }
  }

  const visibleError = guestActionError || (!isAuthenticated ? authError : null)

  return (
    <div
      className={`lv-account-bar-wrap lv-account-bar-wrap--${placement}`}
      data-testid={`${placement}-account-bar`}
    >
      <div
        className="lv-account-bar"
        role="region"
        aria-label="Account status and authentication"
      >
        {loading ? (
          <div className="lv-account-bar__status" data-testid="account-bar-loading">
            <span
              className="lv-auth-badge-dot lv-auth-badge-dot--pending"
              aria-hidden="true"
            />
            <span className="lv-account-bar__label">Checking session...</span>
          </div>
        ) : !isConfigured ? (
          <>
            <div className="lv-account-bar__status" data-testid="account-bar-offline">
              <span
                className="lv-auth-badge-dot lv-auth-badge-dot--offline"
                aria-hidden="true"
              />
              <span className="lv-account-bar__label">Offline Mode</span>
            </div>
            <div className="lv-account-bar__actions">
              <button
                type="button"
                className="lv-account-bar__btn"
                onClick={() => handleOpen('sign_in')}
                data-testid="account-bar-offline-info-btn"
              >
                Account Status
              </button>
            </div>
          </>
        ) : isAuthenticated ? (
          <>
            <button
              type="button"
              className="lv-account-bar__identity"
              onClick={() => handleOpen('profile')}
              data-testid="account-bar-profile-btn"
              title={isGuest ? 'Active Guest Session' : email || 'Authenticated Account'}
              aria-label={
                isGuest
                  ? 'Guest session active. Open account details.'
                  : `Signed in as ${email || 'authenticated account'}. Open account details.`
              }
            >
              <span
                className={[
                  'lv-auth-badge-dot',
                  isGuest ? 'lv-auth-badge-dot--guest' : 'lv-auth-badge-dot--email',
                ].join(' ')}
                aria-hidden="true"
              />
              <span className="lv-account-bar__role">
                {isGuest ? 'Guest' : 'Account'}
              </span>
              <span className="lv-account-bar__identity-text">
                {isGuest ? 'Guest Session' : email || 'Signed In'}
              </span>
            </button>

            <div className="lv-account-bar__actions">
              {isGuest ? (
                <button
                  type="button"
                  className="lv-account-bar__btn lv-account-bar__btn--accent"
                  onClick={() => handleOpen('convert_guest')}
                  disabled={isSubmitting}
                  data-testid="account-bar-upgrade-btn"
                >
                  Upgrade Account
                </button>
              ) : null}
              <button
                type="button"
                className="lv-account-bar__btn lv-account-bar__btn--danger"
                onClick={() => handleOpen('confirm_sign_out')}
                disabled={isSubmitting}
                data-testid="account-bar-signout-btn"
              >
                Sign Out
              </button>
            </div>
          </>
        ) : (
          <>
            <div className="lv-account-bar__status" data-testid="account-bar-signed-out">
              <span
                className="lv-auth-badge-dot lv-auth-badge-dot--idle"
                aria-hidden="true"
              />
              <span className="lv-account-bar__label">Not Signed In</span>
            </div>
            <div className="lv-account-bar__actions">
              <button
                type="button"
                className="lv-account-bar__btn lv-account-bar__btn--accent"
                onClick={() => handleOpen('sign_in')}
                disabled={isSubmitting}
                data-testid="auth-entry-signin-btn"
              >
                Sign In
              </button>
              <button
                type="button"
                className="lv-account-bar__btn"
                onClick={() => handleOpen('create_account')}
                disabled={isSubmitting}
                data-testid="auth-entry-create-btn"
              >
                Create Account
              </button>
              <button
                type="button"
                className="lv-account-bar__btn"
                onClick={handleDirectGuestSignIn}
                disabled={isSubmitting}
                data-testid="auth-entry-guest-btn"
              >
                {isSubmitting ? 'Connecting...' : 'Play as Guest'}
              </button>
            </div>
          </>
        )}
      </div>

      {visibleError && !isAuthenticated ? (
        <div
          className="lv-account-bar__error"
          role="alert"
          data-testid="account-bar-error"
        >
          <span>{visibleError}</span>
          <button
            type="button"
            className="lv-account-bar__error-dismiss"
            onClick={() => {
              setGuestActionError(null)
              clearError()
            }}
            aria-label="Dismiss authentication error"
          >
            ×
          </button>
        </div>
      ) : null}
    </div>
  )
}
