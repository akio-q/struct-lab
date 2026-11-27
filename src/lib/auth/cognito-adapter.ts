import type {
  CognitoUser,
  CognitoUserPool,
  CognitoUserSession,
  IAuthenticationCallback,
} from "amazon-cognito-identity-js"
import { getCognitoConfig } from "@/lib/config"
import { authFailure, refreshFailure, signInFailure } from "@/lib/auth/errors"
import { DisposableMemoryStorage } from "@/lib/auth/memory-storage"
import type {
  AuthOutcome,
  CognitoAttempt,
  PrivateAuthSession,
  RequiredAttributeDescriptor,
  RequiredAttributeInput,
  RequiredAttributeName,
  SessionMetadata,
} from "@/lib/auth/types"

type Sdk = typeof import("amazon-cognito-identity-js")
type Operation = { readonly finish: (outcome: AuthOutcome) => void }
type Phase = "new" | "challenge" | "authenticated" | "retired"

const ATTRIBUTES: Readonly<Record<RequiredAttributeName, RequiredAttributeDescriptor>> = {
  email: { name: "email", label: "Email", inputType: "email" },
  name: { name: "name", label: "Full name", inputType: "text" },
  given_name: { name: "given_name", label: "Given name", inputType: "text" },
  family_name: { name: "family_name", label: "Family name", inputType: "text" },
  phone_number: { name: "phone_number", label: "Phone number", inputType: "tel" },
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function supportedAttribute(name: string): name is RequiredAttributeName {
  return Object.hasOwn(ATTRIBUTES, name)
}

/** SDK has already stripped `userAttributes.`; do not normalize/prefix these names again. */
function missingAttributes(
  existing: unknown,
  required: unknown,
): readonly RequiredAttributeDescriptor[] | null {
  if (!record(existing) || !Array.isArray(required)) return null
  const seen = new Set<string>()
  const missing: RequiredAttributeDescriptor[] = []
  for (const name of required) {
    if (typeof name !== "string" || seen.has(name) || !supportedAttribute(name)) return null
    seen.add(name)
    const value = Object.hasOwn(existing, name) ? existing[name] : undefined
    if (value !== undefined && typeof value !== "string") return null
    if (typeof value === "string" && value !== "") continue
    missing.push(Object.freeze({ ...ATTRIBUTES[name] }))
  }
  return Object.freeze(missing)
}

/** SDK's public runtime method is missing only from 6.3.22's declarations. No patching/cast to any. */
function hasClockDrift(
  session: CognitoUserSession,
): session is CognitoUserSession & { getClockDrift(): unknown } {
  return "getClockDrift" in session && typeof session.getClockDrift === "function"
}

class SessionHandle implements PrivateAuthSession {
  #accessToken: string | null
  #metadata: SessionMetadata | null

  constructor(accessToken: string, metadata: SessionMetadata) {
    this.#accessToken = accessToken
    this.#metadata = Object.freeze(metadata)
  }

  get metadata(): SessionMetadata | null {
    return this.#metadata
  }

  readAccessToken(): string | null {
    return typeof window === "undefined" ? null : this.#accessToken
  }

  toJSON(): string {
    return "[PrivateAuthSession]"
  }

  retire(): void {
    this.#accessToken = null
    this.#metadata = null
  }
}

function sessionHandle(session: CognitoUserSession): SessionHandle | null {
  if (!hasClockDrift(session)) return null
  const access = session.getAccessToken()
  const id = session.getIdToken()
  const refresh = session.getRefreshToken()
  const token = access.getJwtToken()
  const accessExpiresAt = access.getExpiration()
  const clockDrift = session.getClockDrift()
  const accessIssuedAt = access.getIssuedAt()
  const idIssuedAt = id.getIssuedAt()

  if (
    typeof token !== "string" ||
    token.trim() === "" ||
    typeof id.getJwtToken() !== "string" ||
    id.getJwtToken().trim() === "" ||
    typeof refresh.getToken() !== "string" ||
    refresh.getToken().trim() === "" ||
    !Number.isSafeInteger(accessExpiresAt) ||
    accessExpiresAt <= 0 ||
    !Number.isSafeInteger(accessIssuedAt) ||
    !Number.isSafeInteger(idIssuedAt) ||
    accessIssuedAt <= 0 ||
    idIssuedAt <= 0 ||
    access.payload?.token_use !== "access" ||
    id.payload?.token_use !== "id" ||
    typeof clockDrift !== "number" ||
    !Number.isSafeInteger(clockDrift) ||
    accessExpiresAt <= accessIssuedAt ||
    accessExpiresAt <= Math.floor(Date.now() / 1000) - clockDrift
  )
    return null

  // SDK decoding is not signature verification. Claims are an untrusted UX hint only.
  const groups: unknown = access.payload?.["cognito:groups"]
  const teacherHint =
    Array.isArray(groups) &&
    groups.every((group) => typeof group === "string") &&
    groups.includes("teachers")
  return new SessionHandle(token, { accessExpiresAt, clockDrift, teacherHint })
}

/**
 * One isolated attempt. Importing this module (or constructing an unused attempt) neither
 * imports the SDK nor validates configuration. No React/root provider or server secrets.
 *
 * ADR-009: disabled device tracking is a deployment requirement, not a transport guarantee.
 * We never call device APIs. The SDK may do so internally before our callbacks; disposal
 * cannot cancel those requests or undo remote effects. No production transport interception.
 */
class Attempt implements CognitoAttempt {
  #storage = new DisposableMemoryStorage()
  #phase: Phase = "new"
  #operation: Operation | null = null
  #sdk: Sdk | null = null
  #pool: CognitoUserPool | null = null
  #user: CognitoUser | null = null
  #sdkSession: CognitoUserSession | null = null
  #session: SessionHandle | null = null
  #required: readonly RequiredAttributeDescriptor[] | null = null

  signIn(email: string, password: string): Promise<AuthOutcome> {
    return this.#run("new", (operation) => {
      void this.#signIn(operation, email, password)
    })
  }

  async #signIn(operation: Operation, email: string, password: string): Promise<void> {
    try {
      if (
        typeof email !== "string" ||
        email.trim() === "" ||
        typeof password !== "string" ||
        password === ""
      ) {
        this.#retire(authFailure("authentication-failed"))
        return
      }
      let config
      try {
        config = getCognitoConfig()
      } catch {
        this.#retire(authFailure("configuration-unavailable"))
        return
      }
      const sdk = await import("amazon-cognito-identity-js")
      if (!this.#current(operation)) return
      this.#sdk = sdk
      this.#pool = new sdk.CognitoUserPool({
        UserPoolId: config.userPoolId,
        ClientId: config.clientId,
        Storage: this.#storage,
        AdvancedSecurityDataCollectionFlag: false,
      })
      this.#user = new sdk.CognitoUser({
        Username: email.trim(),
        Pool: this.#pool,
        Storage: this.#storage,
      })
      this.#user.setAuthenticationFlowType("USER_SRP_AUTH")
      // Do not retain AuthenticationDetails or either password in adapter fields.
      this.#user.authenticateUser(
        new sdk.AuthenticationDetails({ Username: email.trim(), Password: password }),
        this.#callbacks(operation, false),
      )
    } catch (error) {
      if (this.#current(operation)) this.#retire(signInFailure(error))
    }
  }

  completeNewPassword(
    password: string,
    attributes: readonly RequiredAttributeInput[],
  ): Promise<AuthOutcome> {
    return this.#run("challenge", (operation) => {
      const required = this.#required
      const values: Record<string, string> = Object.create(null)
      if (
        typeof password !== "string" ||
        password === "" ||
        required === null ||
        !Array.isArray(attributes)
      ) {
        this.#settle(operation, authFailure("invalid-challenge", "retry-challenge"))
        return
      }
      for (const attribute of attributes) {
        if (
          !record(attribute) ||
          typeof attribute.name !== "string" ||
          !required.some((item) => item.name === attribute.name) ||
          Object.hasOwn(values, attribute.name) ||
          typeof attribute.value !== "string" ||
          attribute.value.trim() === ""
        ) {
          this.#settle(operation, authFailure("invalid-challenge", "retry-challenge"))
          return
        }
        values[attribute.name] = attribute.value
      }
      if (required.some((item) => !Object.hasOwn(values, item.name))) {
        this.#settle(operation, authFailure("invalid-challenge", "retry-challenge"))
        return
      }
      // SDK prefixes names itself. No already-valued or extra attributes reach it.
      this.#user!.completeNewPasswordChallenge(password, values, this.#callbacks(operation, true))
    })
  }

  refresh(): Promise<AuthOutcome> {
    return this.#run("authenticated", (operation) => {
      this.#user!.refreshSession(
        this.#sdkSession!.getRefreshToken(),
        (error: unknown, session: unknown) => {
          if (!this.#current(operation)) return
          try {
            if (error) {
              const failure = refreshFailure(error)
              if (failure.error.code === "refresh-rejected") this.#retire(failure)
              else this.#settle(operation, failure)
            } else {
              this.#acceptSession(operation, session)
            }
          } catch {
            this.#retire(authFailure("invalid-session"))
          }
        },
      )
    })
  }

  dispose(): void {
    this.#retire(authFailure("disposed", "none"))
  }

  #run(
    phase: Exclude<Phase, "retired">,
    start: (operation: Operation) => void,
  ): Promise<AuthOutcome> {
    if (this.#phase === "retired") return Promise.resolve(authFailure("disposed", "none"))
    if (typeof window === "undefined" || typeof window.document === "undefined")
      return Promise.resolve(authFailure("browser-required", "none"))
    if (this.#operation) return Promise.resolve(authFailure("operation-in-progress", "wait"))
    if (this.#phase !== phase) return Promise.resolve(authFailure("invalid-operation"))
    return new Promise((resolve) => {
      const operation: Operation = { finish: resolve }
      this.#operation = operation
      try {
        start(operation)
      } catch {
        // A synchronous SDK exception cannot establish that a challenge/session is reusable.
        this.#retire(
          authFailure(
            phase === "challenge"
              ? "invalid-challenge"
              : phase === "authenticated"
                ? "refresh-unavailable"
                : "authentication-failed",
          ),
        )
      }
    })
  }

  #callbacks(operation: Operation, completing: boolean): IAuthenticationCallback {
    const unsupported = () => {
      if (this.#current(operation)) this.#retire(authFailure("unsupported-challenge"))
    }
    return {
      onSuccess: (session, deviceConfirmation) => {
        if (!this.#current(operation)) return
        try {
          if (deviceConfirmation) unsupported()
          else this.#acceptSession(operation, session)
        } catch {
          this.#retire(authFailure("invalid-session"))
        }
      },
      onFailure: (error: unknown) => {
        if (!this.#current(operation)) return
        // Local validation failures (no wire request) may retry the challenge. All SDK
        // completion failures retire it, including password-policy, expiry and ambiguity:
        // safe challenge reuse is not established by this SDK's error alone.
        this.#retire(completing ? authFailure("invalid-challenge") : signInFailure(error))
      },
      newPasswordRequired: (existing: unknown, required: unknown) => {
        if (!this.#current(operation)) return
        try {
          const descriptors = completing ? null : missingAttributes(existing, required)
          if (descriptors === null) {
            unsupported()
            return
          }
          this.#required = descriptors
          this.#phase = "challenge"
          this.#settle(operation, {
            kind: "new-password-required",
            requiredAttributes: descriptors,
          })
        } catch {
          unsupported()
        }
      },
      mfaRequired: unsupported,
      totpRequired: unsupported,
      customChallenge: unsupported,
      mfaSetup: unsupported,
      selectMFAType: unsupported,
    }
  }

  #acceptSession(operation: Operation, value: unknown): void {
    if (!this.#sdk || !(value instanceof this.#sdk.CognitoUserSession)) {
      this.#retire(authFailure("invalid-session"))
      return
    }
    const handle = sessionHandle(value)
    if (!handle || !this.#user?.getUsername()) {
      this.#retire(authFailure("invalid-session"))
      return
    }
    // Keep the original SDK user: SRP can replace the email with USER_ID_FOR_SRP.
    this.#session?.retire()
    this.#session = handle
    this.#sdkSession = value
    this.#required = null
    this.#phase = "authenticated"
    this.#settle(operation, { kind: "authenticated", session: handle })
  }

  #current(operation: Operation): boolean {
    return this.#phase !== "retired" && this.#operation === operation
  }

  #settle(operation: Operation, outcome: AuthOutcome): void {
    if (!this.#current(operation)) return
    this.#operation = null
    operation.finish(outcome)
  }

  #retire(outcome: AuthOutcome): void {
    const operation = this.#operation
    this.#phase = "retired"
    this.#operation = null
    this.#storage.dispose()
    this.#session?.retire()
    this.#session = null
    this.#sdkSession = null
    this.#required = null
    this.#user = null
    this.#pool = null
    this.#sdk = null
    operation?.finish(outcome)
  }
}

export function createCognitoAttempt(): CognitoAttempt {
  return new Attempt()
}
