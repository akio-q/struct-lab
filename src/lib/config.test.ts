import { afterEach, beforeEach, describe, expect, it } from "vitest"
import {
  ConfigurationError,
  getApiConfig,
  getCognitoConfig,
  isApiConfigured,
  isCognitoConfigured,
  normalizeApiBaseUrl,
} from "@/lib/config"

const ENV_KEYS = [
  "NEXT_PUBLIC_API_BASE_URL",
  "NEXT_PUBLIC_COGNITO_REGION",
  "NEXT_PUBLIC_COGNITO_USER_POOL_ID",
  "NEXT_PUBLIC_COGNITO_CLIENT_ID",
] as const

type EnvKey = (typeof ENV_KEYS)[number]

const originalEnv = new Map<EnvKey, string | undefined>()

function setEnv(values: Partial<Record<EnvKey, string>>) {
  for (const [key, value] of Object.entries(values)) {
    process.env[key] = value
  }
}

beforeEach(() => {
  for (const key of ENV_KEYS) {
    originalEnv.set(key, process.env[key])
    delete process.env[key]
  }
})

afterEach(() => {
  for (const key of ENV_KEYS) {
    const value = originalEnv.get(key)

    if (value === undefined) {
      delete process.env[key]
    } else {
      process.env[key] = value
    }
  }

  originalEnv.clear()
})

describe("normalizeApiBaseUrl", () => {
  it("removes trailing slashes", () => {
    expect(normalizeApiBaseUrl("https://api.example.com/")).toBe("https://api.example.com")
    expect(normalizeApiBaseUrl("https://api.example.com///")).toBe("https://api.example.com")
  })

  it("trims surrounding whitespace", () => {
    expect(normalizeApiBaseUrl("  https://api.example.com/  ")).toBe("https://api.example.com")
  })

  it("keeps an explicit port", () => {
    expect(normalizeApiBaseUrl("http://localhost:3000/")).toBe("http://localhost:3000")
  })

  it("allows http only for local hosts", () => {
    expect(normalizeApiBaseUrl("http://localhost:3000")).toBe("http://localhost:3000")
    expect(normalizeApiBaseUrl("http://127.0.0.1:3000")).toBe("http://127.0.0.1:3000")
    expect(() => normalizeApiBaseUrl("http://api.example.com")).toThrow(ConfigurationError)
  })

  it.each([
    ["https://user:secret@api.example.com", "credentials"],
    ["https://api.example.com?key=value", "query parameters"],
    ["https://api.example.com#section", "fragment"],
    ["https://api.example.com/v1", "path"],
    ["ftp://api.example.com", "http or https"],
    ["api.example.com", "absolute URL"],
  ])("rejects %s", (value, expectedMessage) => {
    expect(() => normalizeApiBaseUrl(value)).toThrow(expectedMessage)
  })

  it("rejects blank values", () => {
    expect(() => normalizeApiBaseUrl("   ")).toThrow(ConfigurationError)
  })
})

describe("public API configuration", () => {
  it("returns the normalized base URL from the environment", () => {
    setEnv({ NEXT_PUBLIC_API_BASE_URL: "https://api.example.com/" })

    expect(getApiConfig()).toEqual({ baseUrl: "https://api.example.com" })
  })

  it("does not fall back to any built-in endpoint", () => {
    expect(isApiConfigured()).toBe(false)
    expect(() => getApiConfig()).toThrow(ConfigurationError)
    expect(() => getApiConfig()).toThrow("NEXT_PUBLIC_API_BASE_URL is not configured.")
  })

  it("treats invalid base URLs as not configured", () => {
    setEnv({ NEXT_PUBLIC_API_BASE_URL: "http://api.example.com" })

    expect(isApiConfigured()).toBe(false)
  })

  it("does not require Cognito values for public API calls", () => {
    setEnv({ NEXT_PUBLIC_API_BASE_URL: "https://api.example.com" })

    expect(getApiConfig()).toEqual({ baseUrl: "https://api.example.com" })
    expect(isCognitoConfigured()).toBe(false)
  })
})

describe("Cognito configuration", () => {
  it("requires all three values", () => {
    setEnv({ NEXT_PUBLIC_COGNITO_REGION: "eu-north-1" })

    expect(isCognitoConfigured()).toBe(false)
    expect(() => getCognitoConfig()).toThrow("NEXT_PUBLIC_COGNITO_USER_POOL_ID is not configured.")
  })

  it("returns trimmed values when complete", () => {
    setEnv({
      NEXT_PUBLIC_COGNITO_REGION: " eu-north-1 ",
      NEXT_PUBLIC_COGNITO_USER_POOL_ID: "eu-north-1_test",
      NEXT_PUBLIC_COGNITO_CLIENT_ID: "client-id",
    })

    expect(getCognitoConfig()).toEqual({
      region: "eu-north-1",
      userPoolId: "eu-north-1_test",
      clientId: "client-id",
    })
    expect(isCognitoConfigured()).toBe(true)
  })

  it("is independent from API configuration", () => {
    setEnv({
      NEXT_PUBLIC_COGNITO_REGION: "eu-north-1",
      NEXT_PUBLIC_COGNITO_USER_POOL_ID: "eu-north-1_test",
      NEXT_PUBLIC_COGNITO_CLIENT_ID: "client-id",
    })

    expect(isCognitoConfigured()).toBe(true)
    expect(isApiConfigured()).toBe(false)
  })
})
