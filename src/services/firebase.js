// Firebase Client Initialization Service for THE ABYSS
// Configured strictly for Firebase Authentication and Cloud Firestore (Spark plan)
// Firebase Storage is deliberately excluded from this architecture.

import { initializeApp, getApps, getApp } from 'firebase/app'
import { getAuth } from 'firebase/auth'
import { getFirestore } from 'firebase/firestore'

/**
 * Validates the presence of required environment variables for Firebase.
 * Returns an object containing the resolved configuration and any missing keys.
 */
function resolveFirebaseConfig() {
  const apiKey = import.meta.env?.VITE_FIREBASE_API_KEY
  const authDomain = import.meta.env?.VITE_FIREBASE_AUTH_DOMAIN
  const projectId = import.meta.env?.VITE_FIREBASE_PROJECT_ID
  const appId = import.meta.env?.VITE_FIREBASE_APP_ID
  const messagingSenderId = import.meta.env?.VITE_FIREBASE_MESSAGING_SENDER_ID

  const missing = []
  if (!apiKey || typeof apiKey !== 'string' || !apiKey.trim()) missing.push('VITE_FIREBASE_API_KEY')
  if (!authDomain || typeof authDomain !== 'string' || !authDomain.trim()) missing.push('VITE_FIREBASE_AUTH_DOMAIN')
  if (!projectId || typeof projectId !== 'string' || !projectId.trim()) missing.push('VITE_FIREBASE_PROJECT_ID')
  if (!appId || typeof appId !== 'string' || !appId.trim()) missing.push('VITE_FIREBASE_APP_ID')

  const isConfigured = missing.length === 0

  const config = isConfigured
    ? {
        apiKey: apiKey.trim(),
        authDomain: authDomain.trim(),
        projectId: projectId.trim(),
        appId: appId.trim(),
        ...(messagingSenderId && typeof messagingSenderId === 'string' && messagingSenderId.trim()
          ? { messagingSenderId: messagingSenderId.trim() }
          : {}),
      }
    : null

  return { isConfigured, config, missing }
}

let firebaseApp = null
let firebaseAuth = null
let firestoreDb = null
let status = 'uninitialized'
let configError = null

const { isConfigured, config, missing } = resolveFirebaseConfig()

if (isConfigured && config) {
  try {
    // Prevent duplicate app initialization during development hot-reloads
    firebaseApp = getApps().length > 0 ? getApp() : initializeApp(config)
    firebaseAuth = getAuth(firebaseApp)
    firestoreDb = getFirestore(firebaseApp)
    status = 'ready'
    configError = null
  } catch (err) {
    status = 'error'
    configError = err instanceof Error ? err.message : String(err)
    console.warn('[The Abyss Firebase] Initialization error:', configError)
  }
} else {
  status = 'missing_config'
  configError = `Firebase environment variables missing: ${missing.join(', ')}`
}

/**
 * Flag indicating whether Firebase was successfully initialized with complete configuration.
 */
export const isFirebaseConfigured = status === 'ready'

/**
 * Current initialization status: 'ready' | 'missing_config' | 'error'
 */
export const firebaseStatus = status

/**
 * Detailed error message or missing variable list if not ready, or null if ready.
 */
export const firebaseConfigError = configError

/**
 * The initialized FirebaseApp instance, or null if configuration is absent.
 */
export const app = firebaseApp

/**
 * The initialized FirebaseAuth instance, or null if configuration is absent.
 */
export const auth = firebaseAuth

/**
 * The initialized Firestore instance, or null if configuration is absent.
 */
export const db = firestoreDb

const resolvedProjectId =
  firestoreDb?._databaseId?.projectId ||
  firebaseApp?.options?.projectId ||
  config?.projectId ||
  null

const resolvedDatabaseId = firestoreDb
  ? firestoreDb?._databaseId?.database || '(default)'
  : null

/**
 * Public Firebase project ID configured for this client, or null if unconfigured.
 */
export const firebaseProjectId = resolvedProjectId

/**
 * Target Cloud Firestore database ID (e.g. '(default)'), or null if unconfigured.
 */
export const firestoreDatabaseId = resolvedDatabaseId

/**
 * Returns non-secret Firebase runtime target metadata for safe diagnostics.
 */
export function getFirebaseTargetInfo() {
  return {
    projectId: resolvedProjectId,
    databaseId: resolvedDatabaseId,
  }
}

/**
 * Helper to check initialization status dynamically.
 */
export function getFirebaseStatus() {
  return {
    isConfigured: status === 'ready',
    status,
    error: configError,
    hasAuth: Boolean(firebaseAuth),
    hasFirestore: Boolean(firestoreDb),
    projectId: resolvedProjectId,
    databaseId: resolvedDatabaseId,
  }
}
