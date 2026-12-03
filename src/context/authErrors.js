// Authentication validation and error code mapping for THE ABYSS

/**
 * Validates email and password format before sending to Firebase.
 * Ensures zero unnecessary network calls and avoids sensitive leakage.
 */
export function validateCredentials(email, password) {
  if (!email || typeof email !== 'string' || !email.trim()) {
    throw new Error('Please enter your email address.')
  }
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
  if (!emailRegex.test(email.trim())) {
    throw new Error('Please enter a valid email address.')
  }
  if (!password || typeof password !== 'string') {
    throw new Error('Please enter your password.')
  }
  if (password.length < 6) {
    throw new Error('Password must be at least 6 characters.')
  }
}

/**
 * Translates Firebase Auth error codes into player-friendly, secure messages.
 */
export function mapAuthError(error) {
  if (!error) return 'An unknown authentication error occurred.'
  const code = error.code || ''
  switch (code) {
    case 'auth/invalid-email':
      return 'Please enter a valid email address.'
    case 'auth/user-disabled':
      return 'This account has been disabled by an administrator.'
    case 'auth/user-not-found':
    case 'auth/wrong-password':
    case 'auth/invalid-credential':
      return 'Invalid email or password. Please try again.'
    case 'auth/email-already-in-use':
      return 'An account with this email address already exists.'
    case 'auth/credential-already-in-use':
      return 'This email address is already linked to another account. Your guest session was preserved.'
    case 'auth/weak-password':
      return 'The password is too weak. Please use at least 6 characters.'
    case 'auth/operation-not-allowed':
      return 'This sign-in method is currently disabled in the Firebase Console.'
    case 'auth/network-request-failed':
      return 'Network connection failed. Please check your internet connection.'
    case 'auth/too-many-requests':
      return 'Access temporarily blocked due to too many failed attempts. Please try again later.'
    case 'auth/requires-recent-login':
      return 'This action requires recent authentication. Please sign in again.'
    default:
      return error.message || 'An unexpected authentication error occurred.'
  }
}
