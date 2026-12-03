// Authentication Provider for THE ABYSS
// Integrates Firebase Authentication (Email/Password & Anonymous Guest) with React lifecycle.
// Provides clean state, error mapping, duplicate submission guards, and guest-to-account linking.

import { useEffect, useRef, useState, useCallback, useMemo } from 'react'
import {
  onAuthStateChanged,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  signInAnonymously,
  linkWithCredential,
  EmailAuthProvider,
  signOut as firebaseSignOut,
} from 'firebase/auth'
import { auth, isFirebaseConfigured, firebaseStatus } from '../services/firebase.js'
import { AuthContext } from './useAuth.js'
import { validateCredentials, mapAuthError } from './authErrors.js'

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null)
  const [loading, setLoading] = useState(() => Boolean(auth))
  const [authError, setAuthError] = useState(null)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const isSubmittingRef = useRef(false)

  // Clear any existing auth error
  const clearError = useCallback(() => {
    setAuthError(null)
  }, [])

  // Subscribe to Firebase Authentication state changes
  useEffect(() => {
    if (!auth) {
      return undefined
    }

    let mounted = true
    const unsubscribe = onAuthStateChanged(
      auth,
      (currentUser) => {
        if (!mounted) return
        setUser(currentUser)
        setLoading(false)
      },
      (error) => {
        if (!mounted) return
        setAuthError(mapAuthError(error))
        setLoading(false)
      }
    )

    return () => {
      mounted = false
      unsubscribe()
    }
  }, [])

  // Concurrency guard wrapper to prevent duplicate simultaneous auth submissions
  const withSubmissionLock = useCallback(async (actionFn) => {
    if (isSubmittingRef.current) {
      throw new Error('An authentication request is already in progress.')
    }
    isSubmittingRef.current = true
    setIsSubmitting(true)
    setAuthError(null)
    try {
      return await actionFn()
    } catch (err) {
      const mapped = err instanceof Error && !err.code ? err.message : mapAuthError(err)
      setAuthError(mapped)
      throw new Error(mapped, { cause: err })
    } finally {
      isSubmittingRef.current = false
      setIsSubmitting(false)
    }
  }, [])

  // 1. Sign In (Existing Email/Password Account)
  const signIn = useCallback(
    async (email, password) => {
      return withSubmissionLock(async () => {
        if (!auth) {
          throw new Error('Firebase Authentication is not configured.')
        }
        validateCredentials(email, password)
        const userCredential = await signInWithEmailAndPassword(auth, email.trim(), password)
        return userCredential.user
      })
    },
    [withSubmissionLock]
  )

  // 2. Create Account (New Email/Password Account)
  const createAccount = useCallback(
    async (email, password) => {
      return withSubmissionLock(async () => {
        if (!auth) {
          throw new Error('Firebase Authentication is not configured.')
        }
        validateCredentials(email, password)
        const userCredential = await createUserWithEmailAndPassword(auth, email.trim(), password)
        return userCredential.user
      })
    },
    [withSubmissionLock]
  )

  // 3. Play as Guest (Firebase Anonymous Authentication)
  const signInAsGuest = useCallback(async () => {
    return withSubmissionLock(async () => {
      if (!auth) {
        throw new Error('Firebase Authentication is not configured.')
      }
      const userCredential = await signInAnonymously(auth)
      return userCredential.user
    })
  }, [withSubmissionLock])

  // 4. Convert Guest to Account (Link Email/Password credentials to existing Anonymous UID)
  const convertGuestToAccount = useCallback(
    async (email, password) => {
      return withSubmissionLock(async () => {
        if (!auth) {
          throw new Error('Firebase Authentication is not configured.')
        }
        const currentUser = auth.currentUser
        if (!currentUser || !currentUser.isAnonymous) {
          throw new Error('No active guest session found to convert.')
        }
        validateCredentials(email, password)
        const credential = EmailAuthProvider.credential(email.trim(), password)

        // linkWithCredential links email/password to the existing guest user, preserving their UID
        // If the email is already in use by another account, Firebase throws auth/credential-already-in-use
        // without destroying the current anonymous user session.
        const userCredential = await linkWithCredential(currentUser, credential)
        return userCredential.user
      })
    },
    [withSubmissionLock]
  )

  // 5. Sign Out
  const signOut = useCallback(async () => {
    return withSubmissionLock(async () => {
      if (!auth) {
        setUser(null)
        return
      }
      await firebaseSignOut(auth)
      setUser(null)
    })
  }, [withSubmissionLock])

  const value = useMemo(
    () => ({
      user,
      userId: user?.uid || null,
      email: user?.email || null,
      isGuest: Boolean(user?.isAnonymous),
      isEmailUser: Boolean(user && !user.isAnonymous),
      isAuthenticated: Boolean(user),
      loading,
      isConfigured: isFirebaseConfigured,
      status: firebaseStatus,
      authError,
      isSubmitting,
      clearError,
      signIn,
      createAccount,
      signInAsGuest,
      convertGuestToAccount,
      signOut,
    }),
    [
      user,
      loading,
      authError,
      isSubmitting,
      clearError,
      signIn,
      createAccount,
      signInAsGuest,
      convertGuestToAccount,
      signOut,
    ]
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}
