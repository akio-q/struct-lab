import { describe, expect, it } from "vitest"
import { refreshFailure, signInFailure } from "@/lib/auth/errors"

describe("sanitized authentication failures", () => {
  it("does not distinguish nonexistent users from rejected credentials", () => {
    expect(signInFailure({ code: "UserNotFoundException", message: "sensitive" })).toEqual(
      signInFailure({ code: "NotAuthorizedException", message: "different sensitive detail" }),
    )
  })

  it.each([
    "NetworkError",
    "TooManyRequestsException",
    "LimitExceededException",
    "InternalErrorException",
    "ServiceUnavailableException",
  ])("classifies %s without retaining SDK details", (code) => {
    const result = signInFailure({
      code,
      message: "synthetic-private-detail",
      cause: { password: "synthetic" },
    })
    expect(result.error.code).toBe("authentication-unavailable")
    expect(JSON.stringify(result).includes("synthetic")).toBe(false)
    expect("cause" in result.error).toBe(false)
  })

  it("does not initiate reset-required flows", () => {
    expect(signInFailure({ name: "PasswordResetRequiredException" }).error.code).toBe(
      "unsupported-challenge",
    )
  })

  it("identifies only explicit refresh NotAuthorizedException as credential rejection", () => {
    expect(refreshFailure({ code: "NotAuthorizedException" }).error.code).toBe("refresh-rejected")
  })

  it.each([
    undefined,
    null,
    new Error("Synthetic private detail"),
    { code: "ResourceNotFoundException" },
    { code: "UserNotFoundException" },
    { code: "NetworkError" },
    { name: "TooManyRequestsException" },
  ])("does not infer refresh rejection from ambiguous failure %#", (error) => {
    const result = refreshFailure(error)
    expect(result.error.code).toBe("refresh-unavailable")
    expect(result.error.recovery).toBe("retry-refresh")
  })

  it("contains throwing error accessors without exposing them", () => {
    const error = {
      get code() {
        throw new Error("Synthetic sensitive accessor")
      },
    }
    expect(signInFailure(error).error.code).toBe("authentication-failed")
    expect(refreshFailure(error).error.code).toBe("refresh-unavailable")
  })
})
