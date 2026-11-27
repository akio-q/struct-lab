import { Buffer } from "node:buffer"

/** Synthetic-only wire fixtures shared by Vitest and Playwright; no SDK or test-runner imports. */
export const SYNTHETIC_EMAIL = "teacher@example.test"
export const SYNTHETIC_PASSWORD = " Synthetic-Only1! "
export const CANONICAL_USERNAME = "synthetic-canonical-user"

export function syntheticTokens(
  options: { groups?: unknown; drift?: number; omitRefresh?: boolean } = {},
) {
  const iat = Math.floor(Date.now() / 1000) - (options.drift ?? 0)
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url")
  // Deliberately unsigned fixtures, NOT credentials. Application SRP remains exclusively in the SDK.
  const jwt = (payload: object) => `${encode({ alg: "none" })}.${encode(payload)}.synthetic`
  return {
    AccessToken: jwt({
      token_use: "access",
      iat,
      exp: iat + 900,
      "cognito:groups": options.groups ?? ["teachers"],
    }),
    IdToken: jwt({ token_use: "id", iat, exp: iat + 3600 }),
    ...(!options.omitRefresh ? { RefreshToken: "synthetic-refresh-credential" } : {}),
    accessExpiresAt: iat + 900,
  }
}

export function srpChallenge() {
  return {
    ChallengeName: "PASSWORD_VERIFIER",
    Session: "synthetic-srp-session",
    ChallengeParameters: {
      USER_ID_FOR_SRP: CANONICAL_USERNAME,
      SRP_B: "2",
      SALT: "1",
      SECRET_BLOCK: Buffer.from("synthetic-secret-block").toString("base64"),
    },
  }
}

export function passwordChallenge(
  required: readonly string[] = ["name"],
  existing: object = { email: SYNTHETIC_EMAIL },
) {
  return {
    ChallengeName: "NEW_PASSWORD_REQUIRED",
    Session: "synthetic-password-session",
    ChallengeParameters: {
      requiredAttributes: JSON.stringify(required.map((name) => `userAttributes.${name}`)),
      userAttributes: JSON.stringify(existing),
    },
  }
}
