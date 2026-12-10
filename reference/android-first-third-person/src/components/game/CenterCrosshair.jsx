import {
  CROSSHAIR_TARGET_STATES,
  resolveCrosshairFeedbackState,
} from './centerCrosshairState.js'

export default function CenterCrosshair({
  visible = true,
  stealthState = null,
  weaponState = null,
  reloadKeyLabel = 'R',
  cameraMode = 'first-person',
  thirdPersonCameraMode = 'follow',
  pointerLocked = false,
}) {
  if (!visible) return null

  const feedback = resolveCrosshairFeedbackState(
    stealthState || {},
    weaponState,
    reloadKeyLabel
  )
  const targetState =
    feedback.targetState || CROSSHAIR_TARGET_STATES.NORMAL

  return (
    <div
      className="maze-center-crosshair-layer"
      data-center-crosshair-layer="true"
      data-crosshair-state={targetState}
      data-crosshair-camera-mode={cameraMode}
      data-crosshair-tp-mode={thirdPersonCameraMode || 'follow'}
      data-crosshair-pointer-locked={String(Boolean(pointerLocked))}
      data-weapon-slot={weaponState?.equippedSlot || 'empty_hands'}
      data-weapon-state={weaponState?.state || 'empty_hands'}
      data-targeted-piece-id={feedback.targetedPieceId || ''}
      data-carried-piece-id={feedback.carriedPieceId || ''}
    >
      {/* Exact screen-space center dot (50% / 50%) — never moves with mouse cursor */}
      <div
        className={[
          'maze-center-crosshair-dot',
          `maze-center-crosshair-dot--${targetState}`,
        ].join(' ')}
        data-center-crosshair-dot="true"
        data-crosshair-dot-state={targetState}
        aria-hidden="true"
      />

      {/* Concise contextual action indicator below center dot */}
      {feedback.hintText ? (
        <div
          className={[
            'maze-center-crosshair-hint',
            `maze-center-crosshair-hint--${targetState}`,
          ].join(' ')}
          role="status"
          aria-live="polite"
          data-rubble-indicator="true"
          data-rubble-state={feedback.rubbleState}
          data-rubble-piece-id={
            feedback.carriedPieceId || feedback.targetedPieceId || ''
          }
        >
          {feedback.hintKey ? (
            <span
              className={[
                'maze-center-crosshair-hint__key',
                `maze-center-crosshair-hint__key--${targetState}`,
              ].join(' ')}
            >
              {feedback.hintKey}
            </span>
          ) : null}
          <span
            className={[
              'maze-center-crosshair-hint__text',
              `maze-center-crosshair-hint__text--${targetState}`,
            ].join(' ')}
          >
            {feedback.hintText}
          </span>
        </div>
      ) : null}
    </div>
  )
}

