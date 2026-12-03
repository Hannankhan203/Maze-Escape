import { AUTOSAVE_STATUS } from '../../game/engine/autosaveController.js'

/**
 * Unobtrusive, non-blocking gameplay HUD indicator for cloud autosave status.
 * Renders only when an autosave status is actively being communicated
 * (Autosaving…, Autosaved, Autosave failed, or Autosave disabled).
 */
export default function AutosaveStatusIndicator({ statusState }) {
  if (!statusState || statusState.status === AUTOSAVE_STATUS.IDLE || !statusState.label) {
    return null
  }

  const toneClass =
    statusState.status === AUTOSAVE_STATUS.SAVING
      ? 'lv-autosave-hud--saving'
      : statusState.status === AUTOSAVE_STATUS.SAVED
        ? 'lv-autosave-hud--saved'
        : statusState.status === AUTOSAVE_STATUS.FAILED
          ? 'lv-autosave-hud--failed'
          : 'lv-autosave-hud--disabled'

  return (
    <div
      className={`lv-autosave-hud ${toneClass}`}
      role="status"
      aria-live="polite"
      aria-atomic="true"
      data-testid="autosave-status-indicator"
      data-autosave-status={statusState.status}
    >
      <span className="lv-autosave-hud__dot" aria-hidden="true" />
      <div className="lv-autosave-hud__copy">
        <span className="lv-autosave-hud__label">{statusState.label}</span>
        {statusState.detail ? (
          <span className="lv-autosave-hud__detail">{statusState.detail}</span>
        ) : null}
      </div>
    </div>
  )
}
