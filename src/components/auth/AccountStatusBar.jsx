// Reusable Account Status & Authentication Entry Bar for THE ABYSS
// On Start Screen (placement="start"): renders nothing when unauthenticated so the Start Screen
// maintains a clean main navigation menu; renders a subtle account-status indicator when signed in.
// On Pause Menu (placement="pause"): reflects Email Account, Firebase Anonymous Guest, or Local
// Guest Session states with direct Account, Upgrade Account, Sign In, Create Account, and Sign Out actions.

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
  } = useAuth()

  const handleOpen = (mode) => {
    clearError()
    onOpenAuthModal?.(mode)
  }

  // Start Screen must never permanently display unauthenticated Sign In / Create Account / Play as Guest
  // buttons. Only display a subtle session status indicator on the Start Screen when already authenticated.
  if (placement === 'start' && (loading || !isConfigured || !isAuthenticated)) {
    return null
  }

  const visibleError = !isAuthenticated ? authError : null

  return (
    <div
      className={`lv-account-bar-wrap lv-account-bar-wrap--${placement}`}
      data-testid={`${placement}-account-bar`}
    >
      <div
        className={`lv-account-bar lv-account-bar--${placement}`}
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
              <span className="lv-account-bar__label">
                Local Guest Session (Offline)
              </span>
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
                <>
                  <button
                    type="button"
                    className="lv-account-bar__btn lv-account-bar__btn--accent"
                    onClick={() => handleOpen('convert_guest')}
                    disabled={isSubmitting}
                    data-testid="account-bar-upgrade-btn"
                  >
                    Upgrade Account
                  </button>
                  <button
                    type="button"
                    className="lv-account-bar__btn"
                    onClick={() => handleOpen('sign_in')}
                    disabled={isSubmitting}
                    data-testid="account-bar-guest-signin-btn"
                  >
                    Sign In to Existing Account
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  className="lv-account-bar__btn"
                  onClick={() => handleOpen('profile')}
                  disabled={isSubmitting}
                  data-testid="account-bar-account-btn"
                >
                  Account
                </button>
              )}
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
              <span className="lv-account-bar__label">Local Guest Session</span>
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
