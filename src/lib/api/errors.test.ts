import { describe, expect, it } from "vitest"
import {
  ApiError,
  abortedError,
  httpError,
  invalidResponseError,
  isApiError,
  isRetryableFailure,
  networkError,
  timeoutError,
  validationError,
} from "@/lib/api/errors"

const STATUS_CASES: ReadonlyArray<[number, string]> = [
  [400, "The request was rejected."],
  [401, "Your session is invalid or has expired."],
  [403, "You do not have access to this resource."],
  [413, "The request body is too large."],
  [415, "The request format is not supported."],
  [429, "Too many requests. Try again later."],
]

describe("httpError", () => {
  it.each(STATUS_CASES)("maps %i to fixed copy", (status, message) => {
    const error = httpError(status)

    expect(error.kind).toBe("http")
    expect(error.status).toBe(status)
    expect(error.message).toBe(message)
  })

  it("maps every 5xx to transient copy", () => {
    expect(httpError(500).message).toBe("The service is temporarily unavailable.")
    expect(httpError(503).message).toBe("The service is temporarily unavailable.")
  })

  it("falls back for unknown statuses without exposing a body", () => {
    expect(httpError(418).message).toBe("The request failed with status 418.")
  })
})

describe("server messages", () => {
  it("keeps documented backend messages", () => {
    const error = httpError(400, "fullName must be a non-empty string")

    expect(error.serverMessage).toBe("fullName must be a non-empty string")
  })

  it("drops unknown messages, including gateway bodies", () => {
    expect(httpError(500, "<html>upstream failure</html>").serverMessage).toBeNull()
    expect(httpError(401, "Token abc123 was rejected").serverMessage).toBeNull()
    expect(httpError(403, JSON.stringify({ message: "Forbidden" })).serverMessage).toBeNull()
  })

  it("never stores long or unsafe payloads", () => {
    const error = httpError(401, "secret-token ".repeat(500))

    expect(error.serverMessage).toBeNull()
    expect(error.message).not.toContain("secret-token")
  })
})

describe("transport failures", () => {
  it("creates timeout, aborted and network errors without a status", () => {
    expect(timeoutError().kind).toBe("timeout")
    expect(abortedError().kind).toBe("aborted")
    expect(networkError().kind).toBe("network")

    for (const error of [timeoutError(), abortedError(), networkError()]) {
      expect(error).toBeInstanceOf(ApiError)
      expect(error.status).toBeNull()
      expect(error.serverMessage).toBeNull()
    }
  })

  it("does not retain unsanitized causes", () => {
    expect("cause" in networkError()).toBe(false)
    expect("cause" in timeoutError()).toBe(false)
  })

  it("creates invalid response and validation errors", () => {
    expect(invalidResponseError().kind).toBe("invalid-response")
    expect(validationError("limit must be an integer between 1 and 100.").kind).toBe("validation")
  })

  it("recognizes only ApiError instances", () => {
    expect(isApiError(networkError())).toBe(true)
    expect(isApiError(new Error("boom"))).toBe(false)
    expect(isApiError(null)).toBe(false)
  })
})

describe("retry policy", () => {
  it("A-05 accepts only normalized retry metadata for transient HTTP errors", () => {
    for (const value of [0, Number.MAX_SAFE_INTEGER, "beyond-range"] as const)
      expect(httpError(503, null, value)).toHaveProperty("retryAfterMs", value)
    for (const value of [undefined, -1, 1.5, Infinity, NaN, Number.MAX_SAFE_INTEGER + 1])
      expect(httpError(503, null, value)).not.toHaveProperty("retryAfterMs")
    expect(httpError(401, null, 4000)).not.toHaveProperty("retryAfterMs")
    expect(networkError()).not.toHaveProperty("retryAfterMs")
  })

  it("never marks POST failures as safe to retry", () => {
    for (const error of [networkError(), timeoutError(), httpError(429), httpError(500)]) {
      expect(isRetryableFailure(error, "POST")).toBe(false)
    }
  })

  it("allows a future GET policy only for transient failures", () => {
    expect(isRetryableFailure(networkError(), "GET")).toBe(true)
    expect(isRetryableFailure(timeoutError(), "GET")).toBe(true)
    expect(isRetryableFailure(httpError(429), "GET")).toBe(true)
    expect(isRetryableFailure(httpError(503), "GET")).toBe(true)

    expect(isRetryableFailure(httpError(400), "GET")).toBe(false)
    expect(isRetryableFailure(httpError(401), "GET")).toBe(false)
    expect(isRetryableFailure(httpError(403), "GET")).toBe(false)
    expect(isRetryableFailure(invalidResponseError(), "GET")).toBe(false)
    expect(isRetryableFailure(validationError("bad"), "GET")).toBe(false)
  })

  it("ignores unknown error values", () => {
    expect(isRetryableFailure(new Error("boom"), "GET")).toBe(false)
    expect(isRetryableFailure("boom", "GET")).toBe(false)
  })
})
