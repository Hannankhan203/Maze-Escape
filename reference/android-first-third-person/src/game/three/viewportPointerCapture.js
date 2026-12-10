/**
 * Safe Pointer Capture & Viewport Pointer Interaction Controller
 * (MAZE-HAZARD-CEILING-ANIM-002)
 *
 * Manages the full pointer event lifecycle (`pointerdown`, `pointermove`, `pointerup`,
 * `pointercancel`, `lostpointercapture`, `contextmenu`, and `pointerlockchange`)
 * for the 3D maze viewport without throwing `InvalidStateError` or `NotFoundError`
 * when Pointer Lock is active, transitioning, or when synthetic/inactive pointer IDs occur.
 */

import { WEAPON_SLOTS } from '../mechanics/flareGunConfig.js'

const UI_CONTROL_SELECTOR =
  '[data-touch-control="true"], [data-viewport-control="true"], button, input, select, textarea, a'

const MODAL_OVERLAY_SELECTOR =
  '[role="dialog"], [data-auth-overlay="true"], [data-modal="true"]'

const CLICK_DRAG_THRESHOLD_PX = 6
const WHEEL_SWITCH_THRESHOLD = 20
const WHEEL_ACCUM_RESET_MS = 140
const WHEEL_SWITCH_COOLDOWN_MS = 180
const MOUSE_BUTTON_PRIMARY_MASK = 1
const MOUSE_BUTTON_SECONDARY_MASK = 2
const TRACKED_MOUSE_BUTTONS_MASK =
  MOUSE_BUTTON_PRIMARY_MASK | MOUSE_BUTTON_SECONDARY_MASK

function isMousePointerEvent(event) {
  if (!event || typeof event !== 'object') return false
  return !event.pointerType || event.pointerType === 'mouse'
}

function getMouseButtonBit(button) {
  if (button === 0) return MOUSE_BUTTON_PRIMARY_MASK
  if (button === 2) return MOUSE_BUTTON_SECONDARY_MASK
  return 0
}

export function isViewportUiControlTarget(target) {
  return Boolean(target?.closest?.(UI_CONTROL_SELECTOR))
}

function isModalOrOverlayTarget(target) {
  return Boolean(target?.closest?.(MODAL_OVERLAY_SELECTOR))
}

function getMonotonicTimeMs() {
  if (typeof performance !== 'undefined' && typeof performance.now === 'function') {
    return performance.now()
  }
  return Date.now()
}

function normalizeWheelDeltaY(event) {
  const rawY = Number(event?.deltaY)
  if (!Number.isFinite(rawY) || rawY === 0) return 0
  if (event.deltaMode === 1) return rawY * 16
  if (event.deltaMode === 2) return rawY * 100
  return rawY
}

/**
 * Checks whether an element is currently in Pointer Lock (or pending pointer lock)
 * within its ownerDocument. Per the W3C Pointer Events specification, calling
 * `Element.setPointerCapture()` while `document.pointerLockElement` is non-null
 * throws `DOMException: InvalidStateError`.
 */
export function isDocumentPointerLocked(element, doc = null) {
  const resolvedDoc =
    doc ||
    element?.ownerDocument ||
    (typeof document !== 'undefined' ? document : null)
  if (!resolvedDoc) return false
  return Boolean(
    resolvedDoc.pointerLockElement ||
      resolvedDoc.webkitPointerLockElement ||
      resolvedDoc.mozPointerLockElement
  )
}

/**
 * Checks whether `element` itself is the active pointer-lock target.
 */
export function isElementPointerLocked(element, doc = null) {
  if (!element) return false
  const resolvedDoc =
    doc ||
    element?.ownerDocument ||
    (typeof document !== 'undefined' ? document : null)
  if (!resolvedDoc) return false
  const lockedEl =
    resolvedDoc.pointerLockElement ||
    resolvedDoc.webkitPointerLockElement ||
    resolvedDoc.mozPointerLockElement ||
    null
  if (!lockedEl) return false
  if (lockedEl === element) return true
  return typeof element.contains === 'function' ? element.contains(lockedEl) : false
}

/**
 * Validates whether `event` and `element` are eligible for `setPointerCapture(pointerId)`.
 */
export function canSafelyCapturePointer(element, event, doc = null) {
  if (!element || typeof element.setPointerCapture !== 'function') {
    return { eligible: false, reason: 'missing_capture_api' }
  }
  if (element.isConnected === false) {
    return { eligible: false, reason: 'disconnected_element' }
  }
  if (!event || typeof event !== 'object') {
    return { eligible: false, reason: 'invalid_event' }
  }
  const pointerId = event.pointerId
  if (!Number.isInteger(pointerId) || pointerId < 0) {
    return { eligible: false, reason: 'invalid_pointer_id' }
  }
  // Never call setPointerCapture while any element holds Pointer Lock (prevents InvalidStateError)
  if (isDocumentPointerLocked(element, doc)) {
    return { eligible: false, reason: 'pointer_locked' }
  }
  // Ensure the pointer actually has an active button/contact depressed
  if (typeof event.buttons === 'number' && event.buttons === 0) {
    return { eligible: false, reason: 'inactive_buttons' }
  }
  if (
    typeof element.hasPointerCapture === 'function' &&
    element.hasPointerCapture(pointerId)
  ) {
    return { eligible: false, reason: 'already_captured', alreadyCaptured: true }
  }
  return { eligible: true, reason: null, pointerId }
}

/**
 * Safely acquires pointer capture on `element` for `event.pointerId` only when eligible.
 * Specifically guards against and handles `InvalidStateError` (Pointer Lock active/pending)
 * and `NotFoundError` (inactive/synthetic pointerId) without throwing uncaught exceptions.
 */
export function trySafeSetPointerCapture(element, event, options = {}) {
  const doc = options?.doc || null
  const onDiagnostic = options?.onDiagnostic || null
  const check = canSafelyCapturePointer(element, event, doc)

  if (!check.eligible) {
    if (check.alreadyCaptured) {
      return { captured: true, alreadyCaptured: true, reason: 'already_captured' }
    }
    return { captured: false, reason: check.reason }
  }

  try {
    element.setPointerCapture(check.pointerId)
    return { captured: true, pointerId: check.pointerId, reason: null }
  } catch (error) {
    const errorName = error?.name || 'Error'
    if (typeof onDiagnostic === 'function') {
      onDiagnostic({
        operation: 'setPointerCapture',
        pointerId: check.pointerId,
        errorName,
        message: error?.message || String(error),
      })
    }
    if (errorName === 'InvalidStateError' || errorName === 'NotFoundError') {
      return {
        captured: false,
        pointerId: check.pointerId,
        reason: errorName,
        error,
      }
    }
    return {
      captured: false,
      pointerId: check.pointerId,
      reason: errorName,
      error,
    }
  }
}

/**
 * Safely releases pointer capture on `element` for `pointerId` if currently held.
 */
export function trySafeReleasePointerCapture(element, pointerId, options = {}) {
  const onDiagnostic = options?.onDiagnostic || null
  if (!element || typeof element.releasePointerCapture !== 'function') {
    return { released: false, reason: 'missing_release_api' }
  }
  if (element.isConnected === false) {
    return { released: false, reason: 'disconnected_element' }
  }
  if (!Number.isInteger(pointerId) || pointerId < 0) {
    return { released: false, reason: 'invalid_pointer_id' }
  }

  try {
    if (typeof element.hasPointerCapture === 'function') {
      if (!element.hasPointerCapture(pointerId)) {
        return { released: false, reason: 'not_captured' }
      }
    }
    element.releasePointerCapture(pointerId)
    return { released: true, pointerId, reason: null }
  } catch (error) {
    const errorName = error?.name || 'Error'
    if (typeof onDiagnostic === 'function') {
      onDiagnostic({
        operation: 'releasePointerCapture',
        pointerId,
        errorName,
        message: error?.message || String(error),
      })
    }
    return {
      released: false,
      pointerId,
      reason: errorName,
      error,
    }
  }
}

/**
 * Creates a self-contained viewport pointer interaction controller that coordinates:
 * - Directional mouse-wheel weapon selection between EMPTY_HANDS and FLARE_GUN
 * - Independent mouse-button bitmask tracking for simultaneous RMB aiming + LMB firing
 *   under W3C Pointer Events chorded-button behavior
 * - Left-click arbitration: EMPTY_HANDS -> primary world interaction; FLARE_GUN -> fireFlare()
 *   with Pointer-Lock first-click protection (first click acquires lock without firing)
 * - Right-click arbitration: FLARE_GUN (free gameplay) -> hold to aim with guaranteed release;
 *   EMPTY_HANDS or active hiding/hazard -> secondary world interaction + contextmenu suppression
 * - Unlocked drag-look camera rotation with safe pointer capture
 * - Automatic drag & aim cleanup on `pointerup`, `pointercancel`, `lostpointercapture`,
 *   `blur`, `visibilitychange`, and `pointerlockchange`.
 */
export function createViewportPointerController({
  canvasHost,
  doc = null,
  getEngine = () => null,
  getLatestProps = () => ({}),
  resolveLookInputConfig = () => ({ sensitivity: 0.0022, invertY: false }),
  onTouchControlsChange = null,
  onDiagnostic = null,
} = {}) {
  const resolvedDoc =
    doc ||
    canvasHost?.ownerDocument ||
    (typeof document !== 'undefined' ? document : null)
  const resolvedWin =
    resolvedDoc?.defaultView ||
    (typeof window !== 'undefined' ? window : null)

  let draggingPointerId = null
  let draggingPointerType = null
  let hasActiveCapture = false
  let lastX = 0
  let lastY = 0
  let downX = 0
  let downY = 0
  let dragDistance = 0
  let handledPrimaryOnDown = false

  // Independent mouse-button bitmask (bit 1 = LMB, bit 2 = RMB)
  let activeMouseButtons = 0

  // Right-click hold-to-aim tracking
  let isSecondaryAimHeld = false
  let secondaryAimPointerId = null
  let secondaryAimPointerType = null

  // Mouse-wheel anti-inertia tracking
  let wheelAccum = 0
  let lastWheelEventTime = 0
  let lastWheelSwitchTime = 0

  function isGameplayInteractive(props = getLatestProps()) {
    if (!props) return false
    return Boolean(
      props.controlsEnabled &&
        !props.showDiagnosticsModal &&
        !props.hasWon &&
        !props.isGameOver &&
        !props.isArrivalLocked &&
        !props.isLevelTransitioning &&
        !props.isExtractionSequenceActive
    )
  }

  function isFlareGunActive(engine) {
    if (!engine) return false
    const slot =
      typeof engine.getEquippedWeaponSlot === 'function'
        ? engine.getEquippedWeaponSlot()
        : WEAPON_SLOTS.EMPTY_HANDS
    if (slot !== WEAPON_SLOTS.FLARE_GUN) return false
    if (typeof engine.isWeaponGameplayBlocked === 'function' && engine.isWeaponGameplayBlocked()) {
      return false
    }
    return true
  }

  function clearDragState({ releaseCapture = true } = {}) {
    const activeId = draggingPointerId
    const wasCaptured = hasActiveCapture
    draggingPointerId = null
    draggingPointerType = null
    hasActiveCapture = false
    dragDistance = 0
    if (releaseCapture && wasCaptured && activeId !== null) {
      trySafeReleasePointerCapture(canvasHost, activeId, { onDiagnostic })
    }
  }

  function releaseSecondaryAim() {
    if (!isSecondaryAimHeld && secondaryAimPointerId === null) {
      return
    }
    isSecondaryAimHeld = false
    secondaryAimPointerId = null
    secondaryAimPointerType = null
    getEngine()?.setWeaponAiming?.(false)
  }

  function shouldReleaseSecondaryAimOnUp(event) {
    if (!isSecondaryAimHeld) return false
    if (event?.button === 2) return true
    if (typeof event?.buttons === 'number') {
      return (event.buttons & MOUSE_BUTTON_SECONDARY_MASK) === 0
    }
    if (!isMousePointerEvent(event) || secondaryAimPointerType !== 'mouse') {
      return secondaryAimPointerId !== null && event?.pointerId === secondaryAimPointerId
    }
    return false
  }

  function syncMouseButtonsOnUp(event) {
    if (!isMousePointerEvent(event)) return
    if (typeof event?.buttons === 'number') {
      activeMouseButtons = event.buttons & TRACKED_MOUSE_BUTTONS_MASK
      return
    }
    const releasedBit = getMouseButtonBit(event?.button)
    if (releasedBit !== 0) {
      activeMouseButtons &= ~releasedBit
    } else {
      activeMouseButtons = 0
    }
  }

  function dispatchPrimaryAction(ndc = { x: 0, y: 0 }) {
    const engine = getEngine()
    if (!engine || typeof engine.handlePrimaryAction !== 'function') {
      return { handled: false, reason: 'no_engine' }
    }
    engine.unlockAudio?.()
    return engine.handlePrimaryAction({ ndc }) || { handled: false }
  }

  function dispatchFlareFire(engine = getEngine()) {
    if (!engine || typeof engine.fireFlare !== 'function') {
      return { fired: false, reason: 'no_engine' }
    }
    engine.unlockAudio?.()
    return engine.fireFlare() || { fired: false }
  }

  function handleSecondaryPress(event) {
    event?.preventDefault?.()
    const engine = getEngine()
    engine?.unlockAudio?.()
    if (isFlareGunActive(engine)) {
      isSecondaryAimHeld = true
      secondaryAimPointerId = Number.isInteger(event?.pointerId) ? event.pointerId : null
      secondaryAimPointerType = event?.pointerType || 'mouse'
      engine.setWeaponAiming?.(true)
      return
    }
    releaseSecondaryAim()
    engine?.handleSecondaryAction?.()
  }

  function handlePrimaryPress(event) {
    const engine = getEngine()
    const flareGunEquipped = isFlareGunActive(engine)
    const isLocked =
      isElementPointerLocked(canvasHost, resolvedDoc) ||
      isDocumentPointerLocked(canvasHost, resolvedDoc)

    // Left-click with Flare Gun selected: routes exclusively to weapon firing
    // and never triggers world interaction (`handlePrimaryAction`).
    if (flareGunEquipped) {
      if (isLocked) {
        clearDragState({ releaseCapture: true })
        handledPrimaryOnDown = true
        dispatchFlareFire(engine)
        return
      }

      const props = getLatestProps() || {}
      const pointerLockEnabled = props.engineConfig?.pointerLockEnabled !== false
      if (pointerLockEnabled) {
        // Pointer-Lock first-click protection: allow the canvas click handler to acquire
        // Pointer Lock without consuming ammo or firing a flare on the lock-acquisition click.
        clearDragState({ releaseCapture: true })
        handledPrimaryOnDown = true
        return
      }

      // Unlocked mode (pointerLockEnabled === false):
      // If RMB aiming is already active, fire immediately on chorded LMB press rather than
      // waiting for a pointerup event that will not arrive while RMB remains held.
      if (isSecondaryAimHeld) {
        clearDragState({ releaseCapture: true })
        handledPrimaryOnDown = true
        dispatchFlareFire(engine)
        return
      }

      // Unlocked non-aiming mode: allow drag-look and fire on non-drag pointerup.
      handledPrimaryOnDown = false
      const pointerType = event.pointerType || 'mouse'
      const pointerId = Number.isInteger(event.pointerId) ? event.pointerId : 0
      draggingPointerId = pointerId
      draggingPointerType = pointerType
      lastX = Number.isFinite(event.clientX) ? event.clientX : 0
      lastY = Number.isFinite(event.clientY) ? event.clientY : 0
      downX = lastX
      downY = lastY
      dragDistance = 0

      const captureRes = trySafeSetPointerCapture(canvasHost, event, {
        doc: resolvedDoc,
        onDiagnostic,
      })
      hasActiveCapture = Boolean(captureRes.captured)
      return
    }

    const rect = canvasHost?.getBoundingClientRect?.()
    const hasRect = rect && rect.width > 0 && rect.height > 0
    const ndcX =
      hasRect && Number.isFinite(event.clientX)
        ? ((event.clientX - rect.left) / rect.width) * 2 - 1
        : 0
    const ndcY =
      hasRect && Number.isFinite(event.clientY)
        ? -((event.clientY - rect.top) / rect.height) * 2 + 1
        : 0
    const clickNdc = { x: ndcX, y: ndcY }

    // When Pointer Lock is active on the document/viewport, never start drag-look or
    // call setPointerCapture (which throws InvalidStateError under Pointer Lock).
    if (isLocked) {
      clearDragState({ releaseCapture: true })
      handledPrimaryOnDown = true
      dispatchPrimaryAction({ x: 0, y: 0 })
      return
    }

    // When unlocked with Empty Hands, if the center or clicked position targets a valid reachable
    // rubble piece, fallen furniture, or fallen pipes on a mouse left-click, trigger primary action immediately
    const pointerType = event.pointerType || 'mouse'
    if (pointerType === 'mouse') {
      const rubbleCtrl = engine?.getRubbleController?.()
      if (rubbleCtrl && rubbleCtrl.getStateName?.() === 'idle') {
        const centerTarget = rubbleCtrl.updateTargeting?.(clickNdc)
        if (centerTarget?.piece) {
          clearDragState({ releaseCapture: true })
          handledPrimaryOnDown = true
          dispatchPrimaryAction(clickNdc)
          return
        }
      }
      const furnCtrl = engine?.getFurnitureController?.()
      if (furnCtrl && furnCtrl.getStateName?.() === 'idle') {
        const furnTarget = furnCtrl.updateTargeting?.(clickNdc)
        if (furnTarget?.hazard) {
          clearDragState({ releaseCapture: true })
          handledPrimaryOnDown = true
          dispatchPrimaryAction(clickNdc)
          return
        }
      }
      const pipesCtrl = engine?.getPipesController?.()
      if (pipesCtrl && pipesCtrl.getStateName?.() === 'idle') {
        const pipesTarget =
          pipesCtrl.updateTargeting?.(clickNdc) ||
          pipesCtrl.updateTargeting?.({ x: 0, y: 0 })
        if (pipesTarget?.hazard) {
          clearDragState({ releaseCapture: true })
          handledPrimaryOnDown = true
          dispatchPrimaryAction(clickNdc)
          return
        }
      }
      const wiringCtrl = engine?.getElectricalWiringController?.()
      if (wiringCtrl && !wiringCtrl.isActive?.() && wiringCtrl.canQuickStart?.(clickNdc)) {
        clearDragState({ releaseCapture: true })
        handledPrimaryOnDown = true
        dispatchPrimaryAction(clickNdc)
        return
      }
      const floorGrateCtrl = engine?.getFloorGrateController?.()
      if (
        floorGrateCtrl &&
        !floorGrateCtrl.isActive?.() &&
        floorGrateCtrl.canQuickStart?.(clickNdc)
      ) {
        clearDragState({ releaseCapture: true })
        handledPrimaryOnDown = true
        dispatchPrimaryAction(clickNdc)
        return
      }
      const wallCollapseCtrl = engine?.getWallCollapseController?.()
      if (
        wallCollapseCtrl &&
        !wallCollapseCtrl.isActive?.() &&
        wallCollapseCtrl.canQuickStart?.(clickNdc)
      ) {
        clearDragState({ releaseCapture: true })
        handledPrimaryOnDown = true
        dispatchPrimaryAction(clickNdc)
        return
      }
      const waterTankCtrl = engine?.getWaterTankController?.()
      if (
        waterTankCtrl &&
        !waterTankCtrl.isActive?.() &&
        waterTankCtrl.canQuickStart?.(clickNdc)
      ) {
        clearDragState({ releaseCapture: true })
        handledPrimaryOnDown = true
        dispatchPrimaryAction(clickNdc)
        return
      }
      const suspendedMachineryCtrl = engine?.getSuspendedMachineryController?.()
      if (
        suspendedMachineryCtrl &&
        !suspendedMachineryCtrl.isActive?.() &&
        suspendedMachineryCtrl.canQuickStart?.(clickNdc)
      ) {
        clearDragState({ releaseCapture: true })
        handledPrimaryOnDown = true
        dispatchPrimaryAction(clickNdc)
        return
      }
      const ventilationDuctCtrl = engine?.getVentilationDuctController?.()
      if (
        ventilationDuctCtrl &&
        !ventilationDuctCtrl.isActive?.() &&
        ventilationDuctCtrl.canQuickStart?.(clickNdc)
      ) {
        clearDragState({ releaseCapture: true })
        handledPrimaryOnDown = true
        dispatchPrimaryAction(clickNdc)
        return
      }
    }

    handledPrimaryOnDown = false
    const pointerId = Number.isInteger(event.pointerId) ? event.pointerId : 0
    draggingPointerId = pointerId
    draggingPointerType = pointerType
    lastX = Number.isFinite(event.clientX) ? event.clientX : 0
    lastY = Number.isFinite(event.clientY) ? event.clientY : 0
    downX = lastX
    downY = lastY
    dragDistance = 0

    const captureRes = trySafeSetPointerCapture(canvasHost, event, {
      doc: resolvedDoc,
      onDiagnostic,
    })
    hasActiveCapture = Boolean(captureRes.captured)
  }

  function handlePrimaryRelease(event, { fromPointerUp = false } = {}) {
    if (handledPrimaryOnDown) {
      handledPrimaryOnDown = false
      clearDragState({ releaseCapture: true })
      return
    }
    if (draggingPointerId === null) return
    if (
      event?.pointerId !== undefined &&
      event.pointerId !== draggingPointerId
    ) {
      return
    }

    const endX = Number.isFinite(event?.clientX) ? event.clientX : downX
    const endY = Number.isFinite(event?.clientY) ? event.clientY : downY
    const wasMouseClick =
      (fromPointerUp ? event?.type === 'pointerup' : isMousePointerEvent(event)) &&
      draggingPointerType === 'mouse' &&
      dragDistance <= CLICK_DRAG_THRESHOLD_PX &&
      Math.hypot(endX - downX, endY - downY) <= CLICK_DRAG_THRESHOLD_PX

    clearDragState({ releaseCapture: true })

    if (
      wasMouseClick &&
      isGameplayInteractive() &&
      !isViewportUiControlTarget(event?.target) &&
      !isModalOrOverlayTarget(event?.target)
    ) {
      const engine = getEngine()
      if (isFlareGunActive(engine)) {
        const props = getLatestProps() || {}
        const pointerLockEnabled = props.engineConfig?.pointerLockEnabled !== false
        if (!pointerLockEnabled || isElementPointerLocked(canvasHost, resolvedDoc)) {
          dispatchFlareFire(engine)
        }
        return
      }

      const rect = canvasHost?.getBoundingClientRect?.()
      const hasRect = rect && rect.width > 0 && rect.height > 0
      const ndcX =
        hasRect && Number.isFinite(endX)
          ? ((endX - rect.left) / rect.width) * 2 - 1
          : 0
      const ndcY =
        hasRect && Number.isFinite(endY)
          ? -((endY - rect.top) / rect.height) * 2 + 1
          : 0
      dispatchPrimaryAction({ x: ndcX, y: ndcY })
    }
  }

  function handleContextMenu(event) {
    if (!isGameplayInteractive()) return
    if (isViewportUiControlTarget(event?.target)) return
    event?.preventDefault?.()
  }

  function handleWheel(event) {
    if (!event) return
    if (!isGameplayInteractive()) return
    if (isViewportUiControlTarget(event.target) || isModalOrOverlayTarget(event.target)) {
      return
    }

    const engine = getEngine()
    if (!engine || typeof engine.selectWeaponSlot !== 'function') {
      return
    }

    // Prevent viewport or page scrolling during active gameplay wheel input
    event.preventDefault?.()

    const normalizedDelta = normalizeWheelDeltaY(event)
    if (normalizedDelta === 0) return

    const now = getMonotonicTimeMs()
    if (
      now - lastWheelEventTime > WHEEL_ACCUM_RESET_MS ||
      (wheelAccum > 0 && normalizedDelta < 0) ||
      (wheelAccum < 0 && normalizedDelta > 0)
    ) {
      wheelAccum = 0
    }
    lastWheelEventTime = now

    if (now - lastWheelSwitchTime < WHEEL_SWITCH_COOLDOWN_MS) {
      return
    }

    wheelAccum += normalizedDelta
    if (Math.abs(wheelAccum) < WHEEL_SWITCH_THRESHOLD) {
      return
    }

    const targetSlot =
      wheelAccum < 0 ? WEAPON_SLOTS.FLARE_GUN : WEAPON_SLOTS.EMPTY_HANDS
    wheelAccum = 0
    lastWheelSwitchTime = now

    if (targetSlot !== WEAPON_SLOTS.FLARE_GUN) {
      releaseSecondaryAim()
    }
    engine.selectWeaponSlot(targetSlot)
  }

  function handlePointerDown(event) {
    if (!event) return

    if (event.pointerType === 'touch') {
      onTouchControlsChange?.(true)
    } else if (
      event.pointerType === 'mouse' &&
      !event.target?.closest?.('[data-touch-control="true"]')
    ) {
      onTouchControlsChange?.(false)
    }

    if (!isGameplayInteractive()) {
      activeMouseButtons = 0
      releaseSecondaryAim()
      return
    }
    if (isViewportUiControlTarget(event.target) || isModalOrOverlayTarget(event.target)) {
      return
    }

    if (isMousePointerEvent(event)) {
      const pressedBit = getMouseButtonBit(event.button)
      const hasReportedButtons =
        typeof event.buttons === 'number' &&
        (event.buttons > 0 || pressedBit === 0)
      const nextButtons = hasReportedButtons
        ? (event.buttons & TRACKED_MOUSE_BUTTONS_MASK) | pressedBit
        : activeMouseButtons | pressedBit

      // Update bitmask synchronously before dispatching so subsequent pointermove
      // events reporting the same buttons mask cannot double-dispatch this press.
      activeMouseButtons = nextButtons

      if (
        isSecondaryAimHeld &&
        (nextButtons & MOUSE_BUTTON_SECONDARY_MASK) === 0
      ) {
        releaseSecondaryAim()
      }
    }

    // Right-click (button 2):
    // - When Flare Gun is actively selected in free gameplay: hold RMB to aim
    // - When Empty Hands OR hiding/carrying hazard: preserve existing secondary interaction
    if (event.button === 2) {
      handleSecondaryPress(event)
      return
    }

    if (typeof event.button === 'number' && event.button !== 0) {
      return
    }

    handlePrimaryPress(event)
  }

  function handlePointerMove(event) {
    if (!event) return

    // Process chorded mouse button transitions (e.g., pressing/releasing LMB while RMB is held)
    // before unlocked drag-look or Pointer Lock early returns.
    if (isMousePointerEvent(event) && typeof event.buttons === 'number') {
      const prevButtons = activeMouseButtons
      const nextButtons = event.buttons & TRACKED_MOUSE_BUTTONS_MASK
      const interactive = isGameplayInteractive()

      if (
        nextButtons !== prevButtons ||
        (isSecondaryAimHeld && (nextButtons & MOUSE_BUTTON_SECONDARY_MASK) === 0)
      ) {
        const leftPressed =
          (prevButtons & MOUSE_BUTTON_PRIMARY_MASK) === 0 &&
          (nextButtons & MOUSE_BUTTON_PRIMARY_MASK) !== 0 &&
          (prevButtons !== 0 || event.button === 0)
        const leftReleased =
          (prevButtons & MOUSE_BUTTON_PRIMARY_MASK) !== 0 &&
          (nextButtons & MOUSE_BUTTON_PRIMARY_MASK) === 0
        const rightPressed =
          (prevButtons & MOUSE_BUTTON_SECONDARY_MASK) === 0 &&
          (nextButtons & MOUSE_BUTTON_SECONDARY_MASK) !== 0 &&
          (prevButtons !== 0 || event.button === 2)
        const rightReleased =
          ((prevButtons & MOUSE_BUTTON_SECONDARY_MASK) !== 0 || isSecondaryAimHeld) &&
          (nextButtons & MOUSE_BUTTON_SECONDARY_MASK) === 0

        // Commit the updated bitmask synchronously to prevent duplicate handling.
        activeMouseButtons = nextButtons

        if (rightReleased) {
          releaseSecondaryAim()
        }
        if (leftReleased) {
          handlePrimaryRelease(event, { fromPointerUp: false })
        }

        if (!interactive) {
          releaseSecondaryAim()
        } else if (
          !isViewportUiControlTarget(event.target) &&
          !isModalOrOverlayTarget(event.target)
        ) {
          if (rightPressed) {
            handleSecondaryPress(event)
          }
          if (leftPressed) {
            handlePrimaryPress(event)
          }
        }
      } else if (!interactive && isSecondaryAimHeld) {
        releaseSecondaryAim()
      }
    }

    if (draggingPointerId === null) return
    if (
      event.pointerId !== undefined &&
      event.pointerId !== draggingPointerId
    ) {
      return
    }
    if (
      !isGameplayInteractive() ||
      isElementPointerLocked(canvasHost, resolvedDoc) ||
      isDocumentPointerLocked(canvasHost, resolvedDoc)
    ) {
      clearDragState({ releaseCapture: true })
      return
    }

    const clientX = Number.isFinite(event.clientX) ? event.clientX : lastX
    const clientY = Number.isFinite(event.clientY) ? event.clientY : lastY
    const dx = clientX - lastX
    const dy = clientY - lastY
    lastX = clientX
    lastY = clientY
    dragDistance += Math.hypot(dx, dy)

    const props = getLatestProps() || {}
    const cfg = props.engineConfig || {}
    const { sensitivity: mouseSens, invertY } = resolveLookInputConfig(cfg)
    const isTouchDrag =
      draggingPointerType === 'touch' || event.pointerType === 'touch'
    const touchLookSens =
      Number.isFinite(cfg.touchLookSensitivity) && cfg.touchLookSensitivity > 0
        ? cfg.touchLookSensitivity
        : 1.8
    const sensitivity = isTouchDrag ? touchLookSens * 0.0022 : mouseSens
    getEngine()?.applyLookDelta?.(dx, dy, { sensitivity, invertY })
  }

  function handlePointerUp(event) {
    syncMouseButtonsOnUp(event)

    if (shouldReleaseSecondaryAimOnUp(event)) {
      releaseSecondaryAim()
      if (event?.button === 2) {
        return
      }
    }

    handlePrimaryRelease(event, { fromPointerUp: true })
  }

  function handleWindowPointerMove(event) {
    if (!event || !isMousePointerEvent(event) || typeof event.buttons !== 'number') {
      return
    }
    if (
      isSecondaryAimHeld &&
      (event.buttons & MOUSE_BUTTON_SECONDARY_MASK) === 0
    ) {
      activeMouseButtons &= ~MOUSE_BUTTON_SECONDARY_MASK
      releaseSecondaryAim()
    }
  }

  function handleWindowPointerUp(event) {
    syncMouseButtonsOnUp(event)
    if (shouldReleaseSecondaryAimOnUp(event)) {
      releaseSecondaryAim()
    }
  }

  function handlePointerCancel(event) {
    if (isMousePointerEvent(event)) {
      activeMouseButtons = 0
    }
    handledPrimaryOnDown = false
    if (
      isSecondaryAimHeld &&
      (isMousePointerEvent(event) ||
        secondaryAimPointerId === null ||
        event?.pointerId === secondaryAimPointerId)
    ) {
      releaseSecondaryAim()
    }
    if (draggingPointerId === null) return
    if (
      event?.pointerId !== undefined &&
      event.pointerId !== draggingPointerId
    ) {
      return
    }
    clearDragState({ releaseCapture: true })
  }

  function handleWindowPointerCancel() {
    activeMouseButtons = 0
    handledPrimaryOnDown = false
    if (isSecondaryAimHeld) {
      releaseSecondaryAim()
    }
  }

  function handleWindowBlur() {
    activeMouseButtons = 0
    releaseSecondaryAim()
    clearDragState({ releaseCapture: true })
    handledPrimaryOnDown = false
  }

  function handleVisibilityChange() {
    if (resolvedDoc?.hidden || resolvedDoc?.visibilityState !== 'visible') {
      activeMouseButtons = 0
      releaseSecondaryAim()
      clearDragState({ releaseCapture: true })
      handledPrimaryOnDown = false
    }
  }

  function handleLostPointerCapture(event) {
    if (draggingPointerId === null) return
    if (
      event?.pointerId !== undefined &&
      event.pointerId !== draggingPointerId
    ) {
      return
    }
    // Browser has already released pointer capture; reset drag state cleanly so look never sticks
    hasActiveCapture = false
    clearDragState({ releaseCapture: false })
  }

  function handlePointerLockChange() {
    // If pointer lock engages or disengages mid-drag, clear unlocked drag state cleanly
    if (draggingPointerId !== null) {
      clearDragState({ releaseCapture: true })
    }
    // If Pointer Lock exits, guarantee held RMB aim and button state cannot remain stuck
    if (!isElementPointerLocked(canvasHost, resolvedDoc)) {
      activeMouseButtons = 0
      releaseSecondaryAim()
    }
  }

  function attach() {
    if (!canvasHost || typeof canvasHost.addEventListener !== 'function') {
      return
    }
    canvasHost.addEventListener('contextmenu', handleContextMenu)
    canvasHost.addEventListener('wheel', handleWheel, { passive: false })
    canvasHost.addEventListener('pointerdown', handlePointerDown)
    canvasHost.addEventListener('pointermove', handlePointerMove)
    canvasHost.addEventListener('pointerup', handlePointerUp)
    canvasHost.addEventListener('pointercancel', handlePointerCancel)
    canvasHost.addEventListener('lostpointercapture', handleLostPointerCapture)
    resolvedDoc?.addEventListener?.('pointerlockchange', handlePointerLockChange)
    resolvedDoc?.addEventListener?.('visibilitychange', handleVisibilityChange)
    resolvedWin?.addEventListener?.('pointermove', handleWindowPointerMove)
    resolvedWin?.addEventListener?.('pointerup', handleWindowPointerUp)
    resolvedWin?.addEventListener?.('pointercancel', handleWindowPointerCancel)
    resolvedWin?.addEventListener?.('blur', handleWindowBlur)
  }

  function detach() {
    activeMouseButtons = 0
    releaseSecondaryAim()
    clearDragState({ releaseCapture: true })
    handledPrimaryOnDown = false
    wheelAccum = 0
    if (!canvasHost || typeof canvasHost.removeEventListener !== 'function') {
      return
    }
    canvasHost.removeEventListener('contextmenu', handleContextMenu)
    canvasHost.removeEventListener('wheel', handleWheel)
    canvasHost.removeEventListener('pointerdown', handlePointerDown)
    canvasHost.removeEventListener('pointermove', handlePointerMove)
    canvasHost.removeEventListener('pointerup', handlePointerUp)
    canvasHost.removeEventListener('pointercancel', handlePointerCancel)
    canvasHost.removeEventListener('lostpointercapture', handleLostPointerCapture)
    resolvedDoc?.removeEventListener?.('pointerlockchange', handlePointerLockChange)
    resolvedDoc?.removeEventListener?.('visibilitychange', handleVisibilityChange)
    resolvedWin?.removeEventListener?.('pointermove', handleWindowPointerMove)
    resolvedWin?.removeEventListener?.('pointerup', handleWindowPointerUp)
    resolvedWin?.removeEventListener?.('pointercancel', handleWindowPointerCancel)
    resolvedWin?.removeEventListener?.('blur', handleWindowBlur)
  }

  function getState() {
    return {
      draggingPointerId,
      draggingPointerType,
      hasActiveCapture,
      dragDistance,
      lastX,
      lastY,
      activeMouseButtons,
      isSecondaryAimHeld,
      secondaryAimPointerId,
    }
  }

  return {
    attach,
    detach,
    getState,
    clearDragState,
    releaseSecondaryAim,
    handleContextMenu,
    handleWheel,
    handlePointerDown,
    handlePointerMove,
    handlePointerUp,
    handlePointerCancel,
    handleLostPointerCapture,
    handlePointerLockChange,
  }
}
