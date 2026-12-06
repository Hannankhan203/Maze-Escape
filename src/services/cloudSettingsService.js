/**
 * Per-User Cloud Settings Service for THE ABYSS
 *
 * Persists and restores canonical user settings in Cloud Firestore under:
 *   players/{authenticatedUid}/settings/preferences
 *
 * Compatible with Firebase Spark free plan (Authentication + Cloud Firestore
 * only; point getDoc / setDoc / updateDoc operations, zero realtime listeners,
 * zero extra reads inside security rules).
 */

import {
  doc,
  getDoc,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore'
import {
  auth,
  db,
  firebaseConfigError,
  firebaseProjectId,
  firebaseStatus,
  firestoreDatabaseId,
  isFirebaseConfigured,
} from './firebase.js'
import {
  CAMERA_MODES,
  HORROR_INTENSITY_LEVELS,
  KEY_BINDING_ACTION_ORDER,
  RESERVED_FIXED_KEY_TOKENS,
  THIRD_PERSON_CAMERA_MODES,
  normalizeKeyBindings,
} from '../game/three/threeConfig.js'
import {
  SETTINGS_SCHEMA_VERSION,
  TOUCH_CONTROL_MODES,
  computeSettingsDigest,
  extractCanonicalSettings,
  sanitizeAllSettings,
} from '../utils/persistence.js'

// ============================================================================
// Constants & Contracts
// ============================================================================

export const CLOUD_SETTINGS_SCHEMA_VERSION = SETTINGS_SCHEMA_VERSION // 2
export const SETTINGS_COLLECTION = 'settings'
export const SETTINGS_DOC_ID = 'preferences'

/**
 * Maximum UTF-8 serialized size allowed for a single settings document (16 KiB).
 * A typical canonical settings document is ~800 bytes.
 */
export const MAX_SETTINGS_DOCUMENT_BYTES = 16384

const ALLOWED_ROOT_KEYS = Object.freeze([
  'schemaVersion',
  'audio',
  'controls',
  'graphics',
  'gameplay',
  'createdAt',
  'updatedAt',
])

const ALLOWED_AUDIO_KEYS = Object.freeze([
  'master',
  'ambience',
  'effects',
  'music',
  'muted',
  'spatialAudio',
  'footstepEchoes',
  'subtitles',
])

const ALLOWED_CONTROLS_KEYS = Object.freeze([
  'mouseSensitivity',
  'touchLookSensitivity',
  'invertY',
  'touchControls',
  'touchHaptics',
  'keyBindings',
])

const ALLOWED_GRAPHICS_KEYS = Object.freeze([
  'qualityPreset',
  'antialias',
  'volumetricFog',
  'particlesEnabled',
  'highContrast',
])

const ALLOWED_GAMEPLAY_KEYS = Object.freeze([
  'cameraMode',
  'thirdPersonCameraMode',
  'fieldOfView',
  'cameraShake',
  'scareIntensity',
  'visualScaresEnabled',
  'reducedMotion',
  'wayfinderGuide',
  'autosaveEnabled',
])

const VALID_QUALITY_PRESETS = Object.freeze(['performance', 'balanced', 'high'])
const VALID_CAMERA_MODES = Object.freeze(Object.values(CAMERA_MODES))
const VALID_THIRD_PERSON_MODES = Object.freeze(
  Object.values(THIRD_PERSON_CAMERA_MODES)
)
const VALID_SCARE_INTENSITIES = Object.freeze(
  Object.values(HORROR_INTENSITY_LEVELS)
)

export const CLOUD_SETTINGS_ERROR_CODES = Object.freeze({
  NOT_CONFIGURED: 'not_configured',
  UNAUTHENTICATED: 'unauthenticated',
  UID_MISMATCH: 'uid_mismatch',
  INVALID_PAYLOAD: 'invalid_payload',
  PAYLOAD_TOO_LARGE: 'payload_too_large',
  MISSING_SETTINGS: 'missing_settings',
  CORRUPTED_SETTINGS: 'corrupted_settings',
  UNSUPPORTED_SCHEMA: 'unsupported_schema',
  PERMISSION_DENIED: 'permission_denied',
  NETWORK_OFFLINE: 'network_offline',
  QUOTA_EXCEEDED: 'quota_exceeded',
  UNEXPECTED: 'unexpected',
})

// Tracks active writes per UID to prevent overlapping concurrent writes.
const inFlightSettingsWrites = new Set()

// ============================================================================
// Structured Result & Error Helpers
// ============================================================================

function createSuccess(data) {
  return { ok: true, data }
}

export const CLOUD_SETTINGS_OPERATION_STAGES = Object.freeze({
  SETTINGS_READ: 'settings_read',
  SETTINGS_UPDATE: 'settings_update',
  SETTINGS_WRITE: 'settings_write',
  SETTINGS_WRITE_FALLBACK: 'settings_write_fallback',
})

function createFailure(code, message, options = {}) {
  const error = {
    code,
    message,
    retryable: Boolean(options.retryable),
  }
  if (options.firestoreCode) {
    error.firestoreCode = options.firestoreCode
  }
  if (options.firestoreMessage) {
    error.firestoreMessage = options.firestoreMessage
  }
  if (options.operationStage) {
    error.operationStage = options.operationStage
  }
  if (options.cause !== undefined) {
    error.cause = options.cause
  }
  if (options.details) {
    error.details = options.details
  }
  return { ok: false, error }
}

function isOfflineNavigator() {
  return typeof navigator !== 'undefined' && navigator.onLine === false
}

const SETTINGS_DIAGNOSTIC_DEDUPE_WINDOW_MS = 30000
const MAX_SETTINGS_DIAGNOSTIC_ENTRIES = 32
const recentSettingsDiagnostics = new Map()

function sanitizeSettingsErrorMessage(rawMessage, requestedUid = null) {
  if (typeof rawMessage !== 'string') {
    return 'Unknown Firestore error'
  }
  let sanitized = rawMessage.replace(/\s+/g, ' ').trim()
  if (!sanitized) {
    return 'Unknown Firestore error'
  }
  if (typeof requestedUid === 'string' && requestedUid.trim().length >= 6) {
    sanitized = sanitized.split(requestedUid.trim()).join('[uid]')
  }
  const activeUid =
    typeof auth?.currentUser?.uid === 'string' ? auth.currentUser.uid.trim() : ''
  if (activeUid.length >= 6) {
    sanitized = sanitized.split(activeUid).join('[uid]')
  }
  sanitized = sanitized
    .replace(/players\/[^/\s,)]+/gi, 'players/[uid]')
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[redacted-email]')
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [redacted]')
    .replace(/eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g, '[redacted-token]')
  if (sanitized.length > 240) {
    return `${sanitized.slice(0, 237)}...`
  }
  return sanitized
}

function logSafeCloudSettingsDiagnostic({
  operationStage,
  firestoreCode,
  firestoreMessage,
  authMode,
  isAuthenticated,
  uidMatchesRequest,
  projectId,
  databaseId,
}) {
  if (typeof console === 'undefined' || typeof console.warn !== 'function') {
    return
  }

  const safeStage =
    typeof operationStage === 'string' && operationStage ? operationStage : 'unknown'
  const safeCode =
    typeof firestoreCode === 'string' && firestoreCode ? firestoreCode : 'unknown'
  const safeAuthMode =
    authMode === 'anonymous' || authMode === 'authenticated' || authMode === 'none'
      ? authMode
      : 'none'

  const now = Date.now()
  const dedupeKey = `${safeStage}|${safeCode}|${safeAuthMode}|${String(uidMatchesRequest)}`
  const lastLoggedAt = recentSettingsDiagnostics.get(dedupeKey)
  if (
    typeof lastLoggedAt === 'number' &&
    now - lastLoggedAt < SETTINGS_DIAGNOSTIC_DEDUPE_WINDOW_MS
  ) {
    return
  }
  if (recentSettingsDiagnostics.size >= MAX_SETTINGS_DIAGNOSTIC_ENTRIES) {
    recentSettingsDiagnostics.clear()
  }
  recentSettingsDiagnostics.set(dedupeKey, now)

  console.warn('[The Abyss CloudSettings] Firestore operation failed:', {
    operationStage: safeStage,
    documentId: SETTINGS_DOC_ID,
    firestoreCode: safeCode,
    firestoreMessage,
    authMode: safeAuthMode,
    isAuthenticated: Boolean(isAuthenticated),
    uidMatchesRequest:
      typeof uidMatchesRequest === 'boolean' ? uidMatchesRequest : null,
    projectId: projectId || 'unconfigured',
    databaseId: databaseId || 'unconfigured',
  })
}

export function mapFirestoreSettingsError(
  error,
  operation = 'cloud settings operation',
  context = {}
) {
  const rawCode =
    typeof error?.code === 'string' ? error.code.toLowerCase().trim() : ''
  const normalizedCode = rawCode.startsWith('firestore/')
    ? rawCode.slice('firestore/'.length)
    : rawCode

  const currentUser = auth?.currentUser || null
  const activeUid =
    typeof currentUser?.uid === 'string' ? currentUser.uid.trim() : ''
  const isAuthenticated = Boolean(isFirebaseConfigured && activeUid.length > 0)
  const authMode = isAuthenticated
    ? currentUser.isAnonymous
      ? 'anonymous'
      : 'authenticated'
    : 'none'
  const requestedUid =
    typeof context?.requestedUid === 'string' && context.requestedUid.trim()
      ? context.requestedUid.trim()
      : null
  const uidMatchesRequest = requestedUid
    ? Boolean(activeUid && activeUid === requestedUid)
    : isAuthenticated
  const operationStage =
    typeof context?.operationStage === 'string' && context.operationStage
      ? context.operationStage
      : 'unknown'
  const firestoreMessage = sanitizeSettingsErrorMessage(
    error?.message,
    requestedUid
  )
  const projectId =
    db?._databaseId?.projectId || firebaseProjectId || 'unconfigured'
  const databaseId = db
    ? db?._databaseId?.database || firestoreDatabaseId || '(default)'
    : firestoreDatabaseId || 'unconfigured'

  const diagnosticDetails = {
    operationStage,
    documentId: SETTINGS_DOC_ID,
    authMode,
    isAuthenticated,
    uidMatchesRequest,
    projectId,
    databaseId,
    firestoreCode: normalizedCode || undefined,
    firestoreMessage,
  }

  const recordAndFail = (code, message, retryable) => {
    logSafeCloudSettingsDiagnostic({
      operationStage,
      firestoreCode: normalizedCode || code,
      firestoreMessage,
      authMode,
      isAuthenticated,
      uidMatchesRequest,
      projectId,
      databaseId,
    })
    return createFailure(code, message, {
      retryable,
      firestoreCode: normalizedCode || undefined,
      firestoreMessage,
      operationStage,
      cause: error,
      details: diagnosticDetails,
    })
  }

  if (normalizedCode === 'permission-denied') {
    return recordAndFail(
      CLOUD_SETTINGS_ERROR_CODES.PERMISSION_DENIED,
      'You do not have permission to access these cloud settings. Verify you are signed in to the owning account.',
      false
    )
  }

  if (normalizedCode === 'unauthenticated') {
    return recordAndFail(
      CLOUD_SETTINGS_ERROR_CODES.UNAUTHENTICATED,
      'Your sign-in session is no longer active. Sign in again to sync cloud settings.',
      false
    )
  }

  if (normalizedCode === 'unavailable' || normalizedCode === 'deadline-exceeded') {
    return recordAndFail(
      CLOUD_SETTINGS_ERROR_CODES.NETWORK_OFFLINE,
      'Unable to reach cloud settings right now. Local settings remain saved.',
      true
    )
  }

  if (normalizedCode === 'resource-exhausted') {
    return recordAndFail(
      CLOUD_SETTINGS_ERROR_CODES.QUOTA_EXCEEDED,
      'Cloud storage quota has been reached temporarily. Local settings remain saved.',
      true
    )
  }

  if (normalizedCode === 'not-found') {
    return recordAndFail(
      CLOUD_SETTINGS_ERROR_CODES.MISSING_SETTINGS,
      'No cloud settings document exists for this account yet.',
      false
    )
  }

  if (normalizedCode === 'invalid-argument') {
    return recordAndFail(
      CLOUD_SETTINGS_ERROR_CODES.INVALID_PAYLOAD,
      'Settings data failed cloud validation.',
      false
    )
  }

  if (normalizedCode === 'aborted' || normalizedCode === 'cancelled') {
    return recordAndFail(
      CLOUD_SETTINGS_ERROR_CODES.UNEXPECTED,
      `The ${operation} was interrupted before completion.`,
      true
    )
  }

  if (isOfflineNavigator()) {
    return recordAndFail(
      CLOUD_SETTINGS_ERROR_CODES.NETWORK_OFFLINE,
      'You appear to be offline. Settings are saved locally and will sync later.',
      true
    )
  }

  return recordAndFail(
    CLOUD_SETTINGS_ERROR_CODES.UNEXPECTED,
    `Cloud settings sync failed during ${operation}. Local settings remain preserved.`,
    true
  )
}

// ============================================================================
// Authentication & Firestore Path Authority
// ============================================================================

function isValidUid(uid) {
  return typeof uid === 'string' && uid.trim().length > 0 && uid.trim().length <= 128
}

/**
 * Verifies Firebase initialization, authenticated session, and strict UID match.
 * Never allows a caller-provided UID to access or mutate another user's document.
 */
function requireAuthenticatedSettingsContext(expectedUid) {
  if (!isFirebaseConfigured || !auth || !db) {
    return createFailure(
      CLOUD_SETTINGS_ERROR_CODES.NOT_CONFIGURED,
      'Cloud settings are unavailable because Firebase is not configured.',
      {
        retryable: false,
        details: {
          firebaseStatus,
          reason: firebaseConfigError || 'missing_config',
        },
      }
    )
  }

  if (!isValidUid(expectedUid)) {
    return createFailure(
      CLOUD_SETTINGS_ERROR_CODES.UNAUTHENTICATED,
      'A valid authenticated user ID is required for cloud settings.',
      { retryable: false }
    )
  }

  const currentUser = auth.currentUser
  const activeUid =
    typeof currentUser?.uid === 'string' ? currentUser.uid.trim() : ''

  if (!activeUid) {
    return createFailure(
      CLOUD_SETTINGS_ERROR_CODES.UNAUTHENTICATED,
      'You must be signed in (including Guest Mode) to access cloud settings.',
      { retryable: false }
    )
  }

  if (activeUid !== expectedUid.trim()) {
    return createFailure(
      CLOUD_SETTINGS_ERROR_CODES.UID_MISMATCH,
      'Authenticated account changed before cloud settings operation could run.',
      { retryable: false }
    )
  }

  return createSuccess({
    uid: activeUid,
    isAnonymous: Boolean(currentUser.isAnonymous),
  })
}

export function getPlayerSettingsDocRef(uid) {
  return doc(db, 'players', uid, SETTINGS_COLLECTION, SETTINGS_DOC_ID)
}

// ============================================================================
// Runtime & Schema Helpers
// ============================================================================

function isPlainObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return false
  }
  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

function isFirestoreTimestampLike(value) {
  return Boolean(
    value &&
      typeof value === 'object' &&
      typeof value.toDate === 'function' &&
      typeof value.toMillis === 'function'
  )
}

function isServerTimestampSentinel(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return false
  }
  if (value._methodName === 'serverTimestamp') {
    return true
  }
  const ctorName = value.constructor?.name
  return typeof ctorName === 'string' && ctorName.includes('FieldValue')
}

function isValidPreservedCreatedAt(value) {
  if (!value) return false
  if (isFirestoreTimestampLike(value)) return true
  if (value instanceof Date && Number.isFinite(value.getTime())) return true
  if (isServerTimestampSentinel(value)) return true
  return false
}

function normalizeTimestampToIso(value) {
  if (typeof value === 'string' && value.trim()) {
    return value.trim()
  }
  if (isFirestoreTimestampLike(value)) {
    try {
      return value.toDate().toISOString()
    } catch {
      return null
    }
  }
  if (value instanceof Date && Number.isFinite(value.getTime())) {
    return value.toISOString()
  }
  return null
}

function hasExactKeys(obj, expectedKeys) {
  if (!isPlainObject(obj)) return false
  const keys = Object.keys(obj)
  if (keys.length !== expectedKeys.length) return false
  for (let i = 0; i < expectedKeys.length; i += 1) {
    if (!(expectedKeys[i] in obj)) {
      return false
    }
  }
  return true
}

function measureUtf8Bytes(value) {
  const serialized = JSON.stringify(value)
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(serialized).length
  }
  return serialized.length
}

function validateCanonicalSettingsShape(canonical) {
  if (!isPlainObject(canonical)) {
    return 'Canonical settings must be a plain object.'
  }

  if (!hasExactKeys(canonical, ['audio', 'controls', 'graphics', 'gameplay'])) {
    return 'Canonical settings must contain exact categories: audio, controls, graphics, gameplay.'
  }

  const { audio, controls, graphics, gameplay } = canonical

  if (!hasExactKeys(audio, ALLOWED_AUDIO_KEYS)) {
    return 'Audio settings contain missing or unexpected keys.'
  }
  for (const volKey of ['master', 'ambience', 'effects', 'music']) {
    const val = audio[volKey]
    if (typeof val !== 'number' || !Number.isFinite(val) || val < 0 || val > 1) {
      return `Invalid audio.${volKey} value.`
    }
  }
  for (const boolKey of ['muted', 'spatialAudio', 'footstepEchoes', 'subtitles']) {
    if (typeof audio[boolKey] !== 'boolean') {
      return `Invalid audio.${boolKey} boolean value.`
    }
  }

  if (!hasExactKeys(controls, ALLOWED_CONTROLS_KEYS)) {
    return 'Control settings contain missing or unexpected keys.'
  }
  if (
    typeof controls.mouseSensitivity !== 'number' ||
    !Number.isFinite(controls.mouseSensitivity) ||
    controls.mouseSensitivity < 0.0005 ||
    controls.mouseSensitivity > 0.01
  ) {
    return 'Invalid controls.mouseSensitivity value.'
  }
  if (
    typeof controls.touchLookSensitivity !== 'number' ||
    !Number.isFinite(controls.touchLookSensitivity) ||
    controls.touchLookSensitivity < 0.5 ||
    controls.touchLookSensitivity > 5.0
  ) {
    return 'Invalid controls.touchLookSensitivity value.'
  }
  if (
    typeof controls.invertY !== 'boolean' ||
    typeof controls.touchHaptics !== 'boolean'
  ) {
    return 'Invalid control boolean flag.'
  }
  if (!TOUCH_CONTROL_MODES.includes(controls.touchControls)) {
    return 'Invalid controls.touchControls value.'
  }
  if (!hasExactKeys(controls.keyBindings, KEY_BINDING_ACTION_ORDER)) {
    return 'controls.keyBindings must contain exact 13 action keys.'
  }
  const seenTokens = new Set()
  for (let i = 0; i < KEY_BINDING_ACTION_ORDER.length; i += 1) {
    const actionId = KEY_BINDING_ACTION_ORDER[i]
    const token = controls.keyBindings[actionId]
    if (
      typeof token !== 'string' ||
      token.length < 1 ||
      token.length > 16 ||
      token.trim() !== token ||
      token !== token.toLowerCase() ||
      RESERVED_FIXED_KEY_TOKENS.has(token) ||
      seenTokens.has(token)
    ) {
      return `Invalid or duplicate key binding token for ${actionId}.`
    }
    seenTokens.add(token)
  }

  if (!hasExactKeys(graphics, ALLOWED_GRAPHICS_KEYS)) {
    return 'Graphics settings contain missing or unexpected keys.'
  }
  if (!VALID_QUALITY_PRESETS.includes(graphics.qualityPreset)) {
    return 'Invalid graphics.qualityPreset value.'
  }
  for (const boolKey of [
    'antialias',
    'volumetricFog',
    'particlesEnabled',
    'highContrast',
  ]) {
    if (typeof graphics[boolKey] !== 'boolean') {
      return `Invalid graphics.${boolKey} boolean value.`
    }
  }

  if (!hasExactKeys(gameplay, ALLOWED_GAMEPLAY_KEYS)) {
    return 'Gameplay settings contain missing or unexpected keys.'
  }
  if (!VALID_CAMERA_MODES.includes(gameplay.cameraMode)) {
    return 'Invalid gameplay.cameraMode value.'
  }
  if (!VALID_THIRD_PERSON_MODES.includes(gameplay.thirdPersonCameraMode)) {
    return 'Invalid gameplay.thirdPersonCameraMode value.'
  }
  if (
    typeof gameplay.fieldOfView !== 'number' ||
    !Number.isInteger(gameplay.fieldOfView) ||
    gameplay.fieldOfView < 55 ||
    gameplay.fieldOfView > 85 ||
    gameplay.fieldOfView % 5 !== 0
  ) {
    return 'Invalid gameplay.fieldOfView value.'
  }
  if (!VALID_SCARE_INTENSITIES.includes(gameplay.scareIntensity)) {
    return 'Invalid gameplay.scareIntensity value.'
  }
  for (const boolKey of [
    'cameraShake',
    'visualScaresEnabled',
    'reducedMotion',
    'wayfinderGuide',
    'autosaveEnabled',
  ]) {
    if (typeof gameplay[boolKey] !== 'boolean') {
      return `Invalid gameplay.${boolKey} boolean value.`
    }
  }

  return null
}

// ============================================================================
// Public Document Construction & Parsing
// ============================================================================

/**
 * Builds a canonical, Firestore-ready settings document from raw/React settings.
 * Strips all UI alias keys and unexpected fields, normalizes ranges/keybinds,
 * verifies the 16 KiB limit, and manages server timestamps.
 */
export function buildCloudSettingsDocument(settings, options = {}) {
  const sanitizedFull = sanitizeAllSettings(settings)
  // Re-normalize keyBindings defensively to ensure uniqueness and valid tokens
  sanitizedFull.controls.keyBindings = normalizeKeyBindings(
    sanitizedFull.controls.keyBindings
  )

  const canonical = extractCanonicalSettings(sanitizedFull)
  const validationError = validateCanonicalSettingsShape(canonical)
  if (validationError) {
    return createFailure(
      CLOUD_SETTINGS_ERROR_CODES.INVALID_PAYLOAD,
      validationError
    )
  }

  const hasPreservedCreatedAt = isValidPreservedCreatedAt(
    options.existingCreatedAt
  )
  const resolvedCreatedAt = hasPreservedCreatedAt
    ? options.existingCreatedAt
    : serverTimestamp()
  const resolvedUpdatedAt = serverTimestamp()

  const documentData = {
    schemaVersion: CLOUD_SETTINGS_SCHEMA_VERSION,
    audio: canonical.audio,
    controls: canonical.controls,
    graphics: canonical.graphics,
    gameplay: canonical.gameplay,
    createdAt: resolvedCreatedAt,
    updatedAt: resolvedUpdatedAt,
  }

  if (!hasExactKeys(documentData, ALLOWED_ROOT_KEYS)) {
    return createFailure(
      CLOUD_SETTINGS_ERROR_CODES.INVALID_PAYLOAD,
      'Cloud settings document root keys do not match schema contract.'
    )
  }

  const measurableDoc = {
    schemaVersion: CLOUD_SETTINGS_SCHEMA_VERSION,
    audio: canonical.audio,
    controls: canonical.controls,
    graphics: canonical.graphics,
    gameplay: canonical.gameplay,
    createdAt: '1970-01-01T00:00:00.000Z',
    updatedAt: '1970-01-01T00:00:00.000Z',
  }
  const sizeBytes = measureUtf8Bytes(measurableDoc)
  if (sizeBytes > MAX_SETTINGS_DOCUMENT_BYTES) {
    return createFailure(
      CLOUD_SETTINGS_ERROR_CODES.PAYLOAD_TOO_LARGE,
      `Cloud settings document (${sizeBytes} bytes) exceeds ${MAX_SETTINGS_DOCUMENT_BYTES} byte limit.`
    )
  }

  return createSuccess({
    document: documentData,
    canonicalSettings: sanitizedFull,
    digest: computeSettingsDigest(sanitizedFull),
    sizeBytes,
    usedExistingCreatedAt: hasPreservedCreatedAt,
  })
}

/**
 * Parses and validates a Firestore settings document snapshot safely.
 * Supports schemaVersion 2, rejects unsupported future versions, preserves
 * explicit boolean values (including reducedMotion: false), and normalizes
 * malformed fields safely without crashing gameplay.
 */
export function parseCloudSettingsDocument(docData) {
  if (!isPlainObject(docData)) {
    return createFailure(
      CLOUD_SETTINGS_ERROR_CODES.CORRUPTED_SETTINGS,
      'Cloud settings document is missing or malformed.'
    )
  }

  if ('schemaVersion' in docData) {
    const rawVersion = docData.schemaVersion
    if (typeof rawVersion !== 'number' || !Number.isInteger(rawVersion)) {
      return createFailure(
        CLOUD_SETTINGS_ERROR_CODES.CORRUPTED_SETTINGS,
        'Cloud settings schemaVersion is invalid.'
      )
    }
    if (rawVersion > CLOUD_SETTINGS_SCHEMA_VERSION) {
      return createFailure(
        CLOUD_SETTINGS_ERROR_CODES.UNSUPPORTED_SCHEMA,
        `Cloud settings use unsupported future schema v${rawVersion}.`
      )
    }
  }

  // Ensure an explicit cloud reducedMotion boolean (true or false) is never overridden
  // by the current device's OS prefers-reduced-motion media query.
  const hasExplicitCloudReducedMotion =
    isPlainObject(docData.gameplay) &&
    typeof docData.gameplay.reducedMotion === 'boolean'

  const fallbackOverrides = hasExplicitCloudReducedMotion
    ? { gameplay: { reducedMotion: docData.gameplay.reducedMotion } }
    : { gameplay: { reducedMotion: false } }

  const sanitized = sanitizeAllSettings(docData, fallbackOverrides)
  if (hasExplicitCloudReducedMotion) {
    sanitized.gameplay.reducedMotion = docData.gameplay.reducedMotion
  }

  const canonical = extractCanonicalSettings(sanitized)
  const validationError = validateCanonicalSettingsShape(canonical)
  if (validationError) {
    return createFailure(
      CLOUD_SETTINGS_ERROR_CODES.CORRUPTED_SETTINGS,
      validationError
    )
  }

  const rawCreatedAt = isValidPreservedCreatedAt(docData.createdAt)
    ? docData.createdAt
    : null

  return createSuccess({
    schemaVersion: CLOUD_SETTINGS_SCHEMA_VERSION,
    settings: sanitized,
    digest: computeSettingsDigest(sanitized),
    createdAt: rawCreatedAt,
    createdAtIso: normalizeTimestampToIso(docData.createdAt),
    updatedAtIso: normalizeTimestampToIso(docData.updatedAt),
  })
}

// ============================================================================
// Firestore Read / Write APIs
// ============================================================================

/**
 * Loads the authenticated user's cloud settings document from:
 *   players/{uid}/settings/preferences
 *
 * Returns `{ ok: true, data: { exists: false, ... } }` cleanly if missing.
 */
export async function loadCloudSettings(uid) {
  const authCheck = requireAuthenticatedSettingsContext(uid)
  if (!authCheck.ok) return authCheck

  const authorizedUid = authCheck.data.uid

  try {
    const docSnap = await getDoc(getPlayerSettingsDocRef(authorizedUid))
    if (!docSnap.exists()) {
      return createSuccess({
        exists: false,
        uid: authorizedUid,
        settings: null,
        digest: null,
        createdAt: null,
        createdAtIso: null,
        updatedAtIso: null,
      })
    }

    const parsed = parseCloudSettingsDocument(docSnap.data())
    if (!parsed.ok) {
      return parsed
    }

    return createSuccess({
      exists: true,
      uid: authorizedUid,
      ...parsed.data,
    })
  } catch (error) {
    return mapFirestoreSettingsError(error, 'loading cloud settings', {
      operationStage: CLOUD_SETTINGS_OPERATION_STAGES.SETTINGS_READ,
      requestedUid: authorizedUid,
    })
  }
}

/**
 * Persists canonical settings to `players/{uid}/settings/preferences`.
 *
 * Preserves `createdAt` across updates:
 * - If `options.existingCreatedAt` is provided, writes full doc preserving it.
 * - Else if `options.docExists === true`, uses `updateDoc` updating all canonical
 *   fields + `updatedAt: serverTimestamp()` so Firestore preserves `createdAt`.
 * - Otherwise creates the document via `setDoc` with server timestamps for both
 *   `createdAt` and `updatedAt`.
 */
export async function saveCloudSettings(uid, settings, options = {}) {
  const authCheck = requireAuthenticatedSettingsContext(uid)
  if (!authCheck.ok) return authCheck

  const authorizedUid = authCheck.data.uid
  if (inFlightSettingsWrites.has(authorizedUid)) {
    return createFailure(
      CLOUD_SETTINGS_ERROR_CODES.UNEXPECTED,
      'A cloud settings save is already in progress for this account.',
      { retryable: true }
    )
  }

  const built = buildCloudSettingsDocument(settings, {
    existingCreatedAt: options.existingCreatedAt,
  })
  if (!built.ok) {
    return built
  }

  // Re-verify active user right before Firestore write
  if (auth?.currentUser?.uid !== authorizedUid) {
    return createFailure(
      CLOUD_SETTINGS_ERROR_CODES.UID_MISMATCH,
      'Active user changed before saving cloud settings.'
    )
  }

  inFlightSettingsWrites.add(authorizedUid)
  const docRef = getPlayerSettingsDocRef(authorizedUid)

  try {
    const { document, canonicalSettings, digest, sizeBytes, usedExistingCreatedAt } =
      built.data

    if (!usedExistingCreatedAt && options.docExists === true) {
      let needsCreateFallback = false
      try {
        await updateDoc(docRef, {
          schemaVersion: document.schemaVersion,
          audio: document.audio,
          controls: document.controls,
          graphics: document.graphics,
          gameplay: document.gameplay,
          updatedAt: serverTimestamp(),
        })
      } catch (updateErr) {
        const rawCode =
          typeof updateErr?.code === 'string' ? updateErr.code.toLowerCase() : ''
        if (rawCode === 'not-found' || rawCode === 'firestore/not-found') {
          needsCreateFallback = true
        } else {
          return mapFirestoreSettingsError(updateErr, 'updating cloud settings', {
            operationStage: CLOUD_SETTINGS_OPERATION_STAGES.SETTINGS_UPDATE,
            requestedUid: authorizedUid,
          })
        }
      }

      if (needsCreateFallback) {
        try {
          await setDoc(docRef, document)
        } catch (fallbackErr) {
          return mapFirestoreSettingsError(
            fallbackErr,
            'creating cloud settings after missing doc',
            {
              operationStage:
                CLOUD_SETTINGS_OPERATION_STAGES.SETTINGS_WRITE_FALLBACK,
              requestedUid: authorizedUid,
            }
          )
        }
      }
    } else {
      try {
        await setDoc(docRef, document)
      } catch (writeErr) {
        return mapFirestoreSettingsError(writeErr, 'writing cloud settings', {
          operationStage: CLOUD_SETTINGS_OPERATION_STAGES.SETTINGS_WRITE,
          requestedUid: authorizedUid,
        })
      }
    }

    return createSuccess({
      uid: authorizedUid,
      settings: canonicalSettings,
      digest,
      sizeBytes,
      docExists: true,
    })
  } finally {
    inFlightSettingsWrites.delete(authorizedUid)
  }
}
