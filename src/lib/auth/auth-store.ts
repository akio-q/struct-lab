import { createAuthRuntime } from "@/lib/auth/auth-runtime"
import { authFailure } from "@/lib/auth/errors"
import { UNAUTHENTICATED_SNAPSHOT } from "@/lib/auth/runtime-types"
import type { AuthActions, AuthRuntime, AuthSnapshot } from "@/lib/auth/runtime-types"

let owner: { document: Document; runtime: AuthRuntime } | null = null

/** INTERNAL P5-06 boundary. Never call during server rendering or return the runtime to UI. */
export function getBrowserAuthRuntime(): AuthRuntime | null {
  if (typeof window === "undefined" || typeof window.document === "undefined") return null
  if (owner?.document !== window.document) {
    owner?.runtime.destroy()
    owner = { document: window.document, runtime: createAuthRuntime() }
  }
  return owner.runtime
}

/** Pure reads: importing public routes or rendering a snapshot does not create a runtime. */
export function getAuthSnapshot(): AuthSnapshot {
  if (typeof window === "undefined" || owner?.document !== window.document)
    return UNAUTHENTICATED_SNAPSHOT
  return owner.runtime.getSnapshot()
}

export function getAuthServerSnapshot(): AuthSnapshot {
  return UNAUTHENTICATED_SNAPSHOT
}

export function subscribeAuth(listener: () => void): () => void {
  return getBrowserAuthRuntime()?.subscribe(listener) ?? (() => {})
}

const browserFailure = () => Promise.resolve(authFailure("browser-required", "none"))

/** UI actions cannot acquire or return credentials. Stable across renders/route unmounts. */
export const authActions: AuthActions = Object.freeze<AuthActions>({
  signIn: (email, password, options) =>
    getBrowserAuthRuntime()?.actions.signIn(email, password, options) ?? browserFailure(),
  completeNewPassword: (password, attributes) =>
    getBrowserAuthRuntime()?.actions.completeNewPassword(password, attributes) ?? browserFailure(),
  cancelChallenge: () => {
    getBrowserAuthRuntime()?.actions.cancelChallenge()
  },
  retryRefresh: () => getBrowserAuthRuntime()?.actions.retryRefresh() ?? browserFailure(),
  logout: () => {
    getBrowserAuthRuntime()?.actions.logout()
  },
})
