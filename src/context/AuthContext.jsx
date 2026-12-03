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

function toAuthSnapshot(firebaseUser) {
  if (!firebaseUser) {
    return {
      user: null,
      userId: null,
      email: null,
      isAnonymous: false,
    }
  }
  return {
    user: firebaseUser,
    userId: firebaseUser.uid || null,
    email: firebaseUser.email || null,
    isAnonymous: Boolean(firebaseUser.isAnonymous),
  }
}

export function AuthProvider({ children }) {
  const [authSession, setAuthSession] = useState(() => toAuthSnapshot(null))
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
        setAuthSession(toAuthSnapshot(currentUser))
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
  // Permits signing into an existing account from an unauthenticated state OR from an
  // active anonymous guest session (switching UIDs while preserving in-memory gameplay).
  const signIn = useCallback(
    async (email, password) => {
      return withSubmissionLock(async () => {
        if (!auth) {
          throw new Error('Firebase Authentication is not configured.')
        }
        if (auth.currentUser && !auth.currentUser.isAnonymous) {
          throw new Error(
            'You are already signed in. Sign out first to switch accounts.'
          )
        }
        validateCredentials(email, password)
        const userCredential = await signInWithEmailAndPassword(auth, email.trim(), password)
        setAuthSession(toAuthSnapshot(userCredential.user))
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
        if (auth.currentUser) {
          throw new Error(
            auth.currentUser.isAnonymous
              ? 'You are currently in a guest session. Use Upgrade Account to convert your guest session instead.'
              : 'You are already signed in. Sign out before creating another account.'
          )
        }
        validateCredentials(email, password)
        const userCredential = await createUserWithEmailAndPassword(auth, email.trim(), password)
        setAuthSession(toAuthSnapshot(userCredential.user))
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
      if (auth.currentUser) {
        setAuthSession(toAuthSnapshot(auth.currentUser))
        return auth.currentUser
      }
      const userCredential = await signInAnonymously(auth)
      setAuthSession(toAuthSnapshot(userCredential.user))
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

        // linkWithCredential links email/password to the existing guest user, preserving their UID.
        // If the email already belongs to another account, Firebase rejects the link without
        // destroying or replacing the current anonymous guest session.
        try {
          const userCredential = await linkWithCredential(currentUser, credential)
          setAuthSession(toAuthSnapshot(userCredential.user))
          return userCredential.user
        } catch (err) {
          if (
            err?.code === 'auth/email-already-in-use' ||
            err?.code === 'auth/credential-already-in-use'
          ) {
            throw new Error(
              'This email address already belongs to another account. Your active guest session has been preserved.',
              { cause: err }
            )
          }
          throw err
        }
      })
    },
    [withSubmissionLock]
  )

  // 5. Sign Out
  const signOut = useCallback(async () => {
    return withSubmissionLock(async () => {
      if (!auth) {
        setAuthSession(toAuthSnapshot(null))
        return
      }
      await firebaseSignOut(auth)
      setAuthSession(toAuthSnapshot(null))
    })
  }, [withSubmissionLock])

  const value = useMemo(
    () => ({
      user: authSession.user,
      userId: authSession.userId,
      email: authSession.email,
      isGuest: authSession.isAnonymous,
      isEmailUser: Boolean(authSession.user && !authSession.isAnonymous),
      isAuthenticated: Boolean(authSession.user),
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
      authSession,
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
