"use client"

import { useMemo, useSyncExternalStore } from "react"
import {
  authActions,
  getAuthServerSnapshot,
  getAuthSnapshot,
  subscribeAuth,
} from "@/lib/auth/auth-store"

/** Only sanitized state and UI actions. Credential capabilities are deliberately absent. */
export function useAuth() {
  const snapshot = useSyncExternalStore(subscribeAuth, getAuthSnapshot, getAuthServerSnapshot)
  return useMemo(() => ({ snapshot, actions: authActions }), [snapshot])
}
