import { useCallback, useEffect, useRef } from 'react'
import { COLLECTIBLE_TYPES } from '../game/mechanics/collectiblesConfig.js'
import {
  DEFAULT_KEY_BINDINGS,
  normalizeBindingKeyToken,
  normalizeKeyBindings,
  resolveInputKeyToken,
} from '../game/three/threeConfig.js'

const SECONDARY_ARROW_TO_MOVEMENT = {
  arrowup: 'forward',
  arrowdown: 'backward',
  arrowleft: 'left',
  arrowright: 'right',
}

function buildTokenActionMap(bindings) {
  const map = new Map()
  if (bindings.moveForward) {
    map.set(bindings.moveForward, { kind: 'movement', direction: 'forward' })
  }
  if (bindings.moveBackward) {
    map.set(bindings.moveBackward, { kind: 'movement', direction: 'backward' })
  }
  if (bindings.moveLeft) {
    map.set(bindings.moveLeft, { kind: 'movement', direction: 'left' })
  }
  if (bindings.moveRight) {
    map.set(bindings.moveRight, { kind: 'movement', direction: 'right' })
  }
  if (bindings.sprint) {
    map.set(bindings.sprint, { kind: 'sprint' })
  }
  if (bindings.flashlight) {
    map.set(bindings.flashlight, { kind: 'flashlight' })
  }
  if (bindings.wayfinder) {
    map.set(bindings.wayfinder, { kind: 'wayfinder' })
  }
  if (bindings.reloadFlare) {
    map.set(bindings.reloadFlare, { kind: 'reloadFlare' })
  }
  if (bindings.phantomVeil) {
    map.set(bindings.phantomVeil, {
      kind: 'ability',
      abilityType: COLLECTIBLE_TYPES.PHANTOM_VEIL,
    })
  }
  if (bindings.timeFragment) {
    map.set(bindings.timeFragment, {
      kind: 'ability',
      abilityType: COLLECTIBLE_TYPES.TIME_FRAGMENT,
    })
  }
  if (bindings.watchersEye) {
    map.set(bindings.watchersEye, {
      kind: 'ability',
      abilityType: COLLECTIBLE_TYPES.WATCHERS_EYE,
    })
  }
  if (bindings.echoPulse) {
    map.set(bindings.echoPulse, {
      kind: 'ability',
      abilityType: COLLECTIBLE_TYPES.ECHO_PULSE,
    })
  }
  if (bindings.cycleCameraDistance) {
    map.set(bindings.cycleCameraDistance, { kind: 'cycleCameraDistance' })
  }
  if (bindings.pause) {
    map.set(bindings.pause, { kind: 'pause' })
  }
  return map
}

function isEditableTarget(target) {
  if (!target || typeof target.tagName !== 'string') return false
  const tag = target.tagName.toLowerCase()
  return (
    tag === 'input' ||
    tag === 'textarea' ||
    tag === 'select' ||
    Boolean(target.isContentEditable)
  )
}

function resolveKeyToken(event) {
  return resolveInputKeyToken(event)
}

function isShiftToken(token) {
  return token === 'shift' || token === 'shiftleft' || token === 'shiftright'
}

export function createEmptyInputState() {
  return {
    forward: false,
    backward: false,
    left: false,
    right: false,
    sprint: false,
    forwardAxis: 0,
    strafeAxis: 0,
    isMoving: false,
    interact: false,
    abilities: {
      [COLLECTIBLE_TYPES.PHANTOM_VEIL]: false,
      [COLLECTIBLE_TYPES.TIME_FRAGMENT]: false,
      [COLLECTIBLE_TYPES.WATCHERS_EYE]: false,
      [COLLECTIBLE_TYPES.ECHO_PULSE]: false,
    },
  }
}

function cloneInputState(state) {
  return {
    ...state,
    abilities: { ...state.abilities },
  }
}

/**
 * Pure, renderer-independent continuous input state controller.
 * Tracks held keys safely across simultaneous bindings (e.g. W + ArrowUp),
 * suppresses OS keydown auto-repeats, and prevents stuck inputs on blur/reset.
 */
export function createContinuousInputController({
  targetState = null,
  keyBindings = DEFAULT_KEY_BINDINGS,
  onActivateAbility,
  onInteract,
  onToggleFlashlight,
  onTriggerWayfinder,
  onReloadFlare,
  onCycleCameraDistance,
  onToggleCameraMode,
} = {}) {
  const state = targetState || createEmptyInputState()
  let activeKeyBindings = normalizeKeyBindings(keyBindings)
  let tokenActionMap = buildTokenActionMap(activeKeyBindings)
  const movementSets = {
    forward: new Set(),
    backward: new Set(),
    left: new Set(),
    right: new Set(),
  }
  const sprintTokens = new Set()
  const abilitySets = {
    [COLLECTIBLE_TYPES.PHANTOM_VEIL]: new Set(),
    [COLLECTIBLE_TYPES.TIME_FRAGMENT]: new Set(),
    [COLLECTIBLE_TYPES.WATCHERS_EYE]: new Set(),
    [COLLECTIBLE_TYPES.ECHO_PULSE]: new Set(),
  }
  const processedAbilityEvents = new WeakSet()
  let abilityActivationSeq = 0

  function syncDerivedState() {
    const kbdForward =
      (movementSets.forward.size > 0 ? 1 : 0) -
      (movementSets.backward.size > 0 ? 1 : 0)
    const kbdStrafe =
      (movementSets.right.size > 0 ? 1 : 0) -
      (movementSets.left.size > 0 ? 1 : 0)

    const combinedMag = Math.hypot(kbdForward, kbdStrafe)

    if (combinedMag > 1) {
      state.forwardAxis = kbdForward / combinedMag
      state.strafeAxis = kbdStrafe / combinedMag
    } else {
      state.forwardAxis = kbdForward
      state.strafeAxis = kbdStrafe
    }

    state.forward = state.forwardAxis > 0.1
    state.backward = state.forwardAxis < -0.1
    state.left = state.strafeAxis < -0.1
    state.right = state.strafeAxis > 0.1
    state.sprint = sprintTokens.size > 0
    state.isMoving =
      Math.abs(state.forwardAxis) > 1e-4 || Math.abs(state.strafeAxis) > 1e-4

    state.interact = false
    state.abilities[COLLECTIBLE_TYPES.PHANTOM_VEIL] =
      abilitySets[COLLECTIBLE_TYPES.PHANTOM_VEIL].size > 0
    state.abilities[COLLECTIBLE_TYPES.TIME_FRAGMENT] =
      abilitySets[COLLECTIBLE_TYPES.TIME_FRAGMENT].size > 0
    state.abilities[COLLECTIBLE_TYPES.WATCHERS_EYE] =
      abilitySets[COLLECTIBLE_TYPES.WATCHERS_EYE].size > 0
    state.abilities[COLLECTIBLE_TYPES.ECHO_PULSE] =
      abilitySets[COLLECTIBLE_TYPES.ECHO_PULSE].size > 0
  }

  function clearKeyboardInputs() {
    let hadActive = false
    for (const dirSet of Object.values(movementSets)) {
      if (dirSet.size > 0) {
        dirSet.clear()
        hadActive = true
      }
    }
    if (sprintTokens.size > 0) {
      sprintTokens.clear()
      hadActive = true
    }
    for (const abSet of Object.values(abilitySets)) {
      if (abSet.size > 0) {
        abSet.clear()
        hadActive = true
      }
    }
    if (hadActive) {
      syncDerivedState()
    }
  }

  function reset() {
    movementSets.forward.clear()
    movementSets.backward.clear()
    movementSets.left.clear()
    movementSets.right.clear()
    sprintTokens.clear()
    abilitySets[COLLECTIBLE_TYPES.PHANTOM_VEIL].clear()
    abilitySets[COLLECTIBLE_TYPES.TIME_FRAGMENT].clear()
    abilitySets[COLLECTIBLE_TYPES.WATCHERS_EYE].clear()
    abilitySets[COLLECTIBLE_TYPES.ECHO_PULSE].clear()
    syncDerivedState()
  }

  function triggerAbility(abilityType, meta) {
    if (
      abilityType === COLLECTIBLE_TYPES.PHANTOM_VEIL ||
      abilityType === COLLECTIBLE_TYPES.TIME_FRAGMENT ||
      abilityType === COLLECTIBLE_TYPES.WATCHERS_EYE ||
      abilityType === COLLECTIBLE_TYPES.ECHO_PULSE
    ) {
      onActivateAbility?.(abilityType, meta)
    }
  }

  function triggerInteract() {
    onInteract?.()
  }

  function toggleFlashlight() {
    onToggleFlashlight?.()
  }

  function triggerReloadFlare() {
    onReloadFlare?.()
  }

  function setKeyBindings(nextBindings) {
    activeKeyBindings = normalizeKeyBindings(nextBindings)
    tokenActionMap = buildTokenActionMap(activeKeyBindings)
    clearKeyboardInputs()
  }

  function resolveBoundAction(canonicalToken) {
    const direct = tokenActionMap.get(canonicalToken)
    if (direct) return direct
    const arrowDir = SECONDARY_ARROW_TO_MOVEMENT[canonicalToken]
    if (arrowDir) {
      return { kind: 'movement', direction: arrowDir }
    }
    return null
  }

  function removeTokenFromAllSets(targetToken) {
    let removed = false
    if (sprintTokens.delete(targetToken)) removed = true
    for (const dirSet of Object.values(movementSets)) {
      if (dirSet.delete(targetToken)) removed = true
    }
    for (const abSet of Object.values(abilitySets)) {
      if (abSet.delete(targetToken)) removed = true
    }
    return removed
  }

  function handleKeyDown(event) {
    if (!event || event.defaultPrevented) return
    if (event.metaKey || event.ctrlKey || event.altKey) return
    if (isEditableTarget(event.target)) return

    const token = resolveKeyToken(event)
    if (!token) return
    const canonicalToken = normalizeBindingKeyToken(token)
    if (!canonicalToken) return

    // Self-heal if Shift was released outside the window
    if (event.shiftKey === false && !isShiftToken(token)) {
      let clearedShift = false
      for (const sTok of ['shift', 'shiftleft', 'shiftright']) {
        if (removeTokenFromAllSets(sTok)) {
          clearedShift = true
        }
      }
      if (clearedShift) {
        syncDerivedState()
      }
    }

    if (canonicalToken === 'c') {
      event.preventDefault?.()
      if (event.repeat) return
      onToggleCameraMode?.()
      return
    }

    const action = resolveBoundAction(canonicalToken)
    if (!action) return

    if (action.kind === 'cycleCameraDistance') {
      event.preventDefault?.()
      if (event.repeat) return
      onCycleCameraDistance?.()
      return
    }

    if (action.kind === 'flashlight') {
      event.preventDefault?.()
      if (event.repeat) return
      onToggleFlashlight?.()
      return
    }

    if (action.kind === 'wayfinder') {
      event.preventDefault?.()
      if (event.repeat) return
      onTriggerWayfinder?.()
      return
    }

    if (action.kind === 'reloadFlare') {
      event.preventDefault?.()
      if (event.repeat) return
      onReloadFlare?.()
      return
    }

    if (action.kind === 'sprint') {
      if (!isShiftToken(token)) {
        event.preventDefault?.()
      }
      if (event.repeat || sprintTokens.has(token)) return
      sprintTokens.add(token)
      syncDerivedState()
      return
    }

    if (action.kind === 'movement') {
      event.preventDefault?.()
      const dirSet = movementSets[action.direction]
      if (!dirSet || event.repeat || dirSet.has(token)) return
      dirSet.add(token)
      syncDerivedState()
      return
    }

    if (action.kind === 'ability') {
      event.preventDefault?.()
      const abSet = abilitySets[action.abilityType]
      if (!abSet || event.repeat || abSet.has(token)) return
      if (typeof event === 'object' && event !== null) {
        if (processedAbilityEvents.has(event)) return
        processedAbilityEvents.add(event)
      }
      abSet.add(token)
      syncDerivedState()
      abilityActivationSeq += 1
      const inputEventId =
        event.inputEventId ??
        event.eventId ??
        `kbd-${action.abilityType}-${abilityActivationSeq}`
      onActivateAbility?.(action.abilityType, { inputEventId })
      return
    }
  }

  function handleKeyUp(event) {
    if (!event) return
    const token = resolveKeyToken(event)
    if (!token) return

    let changed = removeTokenFromAllSets(token)

    if (isShiftToken(token) && (token === 'shift' || event.shiftKey === false)) {
      for (const sTok of ['shift', 'shiftleft', 'shiftright']) {
        if (removeTokenFromAllSets(sTok)) {
          changed = true
        }
      }
    }

    if (changed) {
      syncDerivedState()
    }
  }

  function getInputState() {
    return cloneInputState(state)
  }

  return {
    state,
    handleKeyDown,
    handleKeyUp,
    setKeyBindings,
    triggerAbility,
    triggerInteract,
    toggleFlashlight,
    triggerReloadFlare,
    reset,
    getInputState,
  }
}

/**
 * Attaches continuous keyboard input tracking for 3D animation loops.
 * Returns a mutable `inputRef` (no 60fps React re-renders), `getInputState()`,
 * and `reset()`. Automatically clears held inputs on disable,
 * blur, page hide, and unmount.
 */
export function useContinuousInput({
  enabled = true,
  keyBindings = DEFAULT_KEY_BINDINGS,
  onActivateAbility,
  onInteract,
  onToggleFlashlight,
  onTriggerWayfinder,
  onReloadFlare,
  onCycleCameraDistance,
  onToggleCameraMode,
} = {}) {
  const inputRef = useRef(createEmptyInputState())
  const controllerRef = useRef(null)
  const keyBindingsRef = useRef(normalizeKeyBindings(keyBindings))
  const onActivateRef = useRef(onActivateAbility)
  const onInteractRef = useRef(onInteract)
  const onToggleFlashlightRef = useRef(onToggleFlashlight)
  const onTriggerWayfinderRef = useRef(onTriggerWayfinder)
  const onReloadFlareRef = useRef(onReloadFlare)
  const onCycleCameraDistanceRef = useRef(onCycleCameraDistance)
  const onToggleCameraModeRef = useRef(onToggleCameraMode)

  useEffect(() => {
    const normalized = normalizeKeyBindings(keyBindings)
    keyBindingsRef.current = normalized
    controllerRef.current?.setKeyBindings(normalized)
  }, [keyBindings])

  useEffect(() => {
    onActivateRef.current = onActivateAbility
  }, [onActivateAbility])

  useEffect(() => {
    onInteractRef.current = onInteract
  }, [onInteract])

  useEffect(() => {
    onToggleFlashlightRef.current = onToggleFlashlight
  }, [onToggleFlashlight])

  useEffect(() => {
    onTriggerWayfinderRef.current = onTriggerWayfinder
  }, [onTriggerWayfinder])

  useEffect(() => {
    onReloadFlareRef.current = onReloadFlare
  }, [onReloadFlare])

  useEffect(() => {
    onCycleCameraDistanceRef.current = onCycleCameraDistance
  }, [onCycleCameraDistance])

  useEffect(() => {
    onToggleCameraModeRef.current = onToggleCameraMode
  }, [onToggleCameraMode])

  useEffect(() => {
    const controller = createContinuousInputController({
      targetState: inputRef.current,
      keyBindings: keyBindingsRef.current,
      onActivateAbility: (abilityType, meta) => onActivateRef.current?.(abilityType, meta),
      onInteract: () => onInteractRef.current?.(),
      onToggleFlashlight: () => onToggleFlashlightRef.current?.(),
      onTriggerWayfinder: () => onTriggerWayfinderRef.current?.(),
      onReloadFlare: () => onReloadFlareRef.current?.(),
      onCycleCameraDistance: () => onCycleCameraDistanceRef.current?.(),
      onToggleCameraMode: () => onToggleCameraModeRef.current?.(),
    })
    controllerRef.current = controller

    if (!enabled) {
      controller.reset()
      return undefined
    }

    const handleVisibilityChange = () => {
      if (document.hidden || document.visibilityState === 'hidden') {
        controller.reset()
      }
    }

    window.addEventListener('keydown', controller.handleKeyDown)
    window.addEventListener('keyup', controller.handleKeyUp)
    window.addEventListener('blur', controller.reset)
    document.addEventListener('visibilitychange', handleVisibilityChange)

    return () => {
      window.removeEventListener('keydown', controller.handleKeyDown)
      window.removeEventListener('keyup', controller.handleKeyUp)
      window.removeEventListener('blur', controller.reset)
      document.removeEventListener('visibilitychange', handleVisibilityChange)
      controller.reset()
    }
  }, [enabled])

  const getInputState = useCallback(() => {
    if (controllerRef.current) {
      return controllerRef.current.getInputState()
    }
    return cloneInputState(inputRef.current)
  }, [])

  const triggerAbility = useCallback((abilityType, meta) => {
    controllerRef.current?.triggerAbility(abilityType, meta)
  }, [])

  const triggerInteract = useCallback(() => {
    controllerRef.current?.triggerInteract()
  }, [])

  const toggleFlashlight = useCallback(() => {
    controllerRef.current?.toggleFlashlight?.()
  }, [])

  const triggerReloadFlare = useCallback(() => {
    controllerRef.current?.triggerReloadFlare?.()
  }, [])

  const reset = useCallback(() => {
    controllerRef.current?.reset()
  }, [])

  return {
    inputRef,
    getInputState,
    triggerAbility,
    triggerInteract,
    toggleFlashlight,
    triggerReloadFlare,
    reset,
  }
}
