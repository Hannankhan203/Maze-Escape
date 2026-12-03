import { createContext, useContext } from 'react'

export const AuthContext = createContext(null)

/**
 * Hook to consume the authentication state and operations anywhere within the component tree.
 */
export function useAuth() {
  const context = useContext(AuthContext)
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider')
  }
  return context
}
