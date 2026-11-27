import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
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
  const validConfig = {
    NEXT_PUBLIC_COGNITO_REGION: "eu-north-1",
    NEXT_PUBLIC_COGNITO_USER_POOL_ID: "eu-north-1_TEST123",
    NEXT_PUBLIC_COGNITO_CLIENT_ID: "syntheticClient123",
  } as const

  it.each(ENV_KEYS.filter((key) => key !== "NEXT_PUBLIC_API_BASE_URL"))("requires %s", (key) => {
    setEnv(validConfig)
    delete process.env[key]

    expect(isCognitoConfigured()).toBe(false)
    expect(() => getCognitoConfig()).toThrow(ConfigurationError)
    expect(() => getCognitoConfig()).toThrow(`${key} is not configured.`)
  })

  it.each(
    ENV_KEYS.filter((key) => key !== "NEXT_PUBLIC_API_BASE_URL").flatMap((key) =>
      ["", " \t\n "].map((value) => ({ key, value })),
    ),
  )("rejects blank $key: '$value'", ({ key, value }) => {
    setEnv({ ...validConfig, [key]: value })

    expect(isCognitoConfigured()).toBe(false)
    expect(() => getCognitoConfig()).toThrow(`${key} is not configured.`)
  })

  it("returns trimmed values when complete", () => {
    setEnv({
      NEXT_PUBLIC_COGNITO_REGION: " eu-north-1 ",
      NEXT_PUBLIC_COGNITO_USER_POOL_ID: "\teu-north-1_TEST123\n",
      NEXT_PUBLIC_COGNITO_CLIENT_ID: " syntheticClient123 ",
    })

    expect(getCognitoConfig()).toEqual({
      region: "eu-north-1",
      userPoolId: "eu-north-1_TEST123",
      clientId: "syntheticClient123",
    })
    expect(isCognitoConfigured()).toBe(true)
  })

  it.each(["us-east-1", "us-gov-west-1", "cn-north-1", "eusc-de-east-1"])(
    "accepts regional and partition segments in %s without a region allowlist",
    (region) => {
      setEnv({
        ...validConfig,
        NEXT_PUBLIC_COGNITO_REGION: region,
        NEXT_PUBLIC_COGNITO_USER_POOL_ID: `${region}_TEST123`,
      })

      expect(getCognitoConfig().region).toBe(region)
      expect(isCognitoConfigured()).toBe(true)
    },
  )

  it.each([
    "EU-NORTH-1",
    "eu-north",
    "eu--north-1",
    "eu_north_1",
    "eu north-1",
    "eu-north-1.amazonaws.com",
    "https://eu-north-1",
  ])("rejects malformed region %s", (region) => {
    setEnv({ ...validConfig, NEXT_PUBLIC_COGNITO_REGION: region })

    expect(isCognitoConfigured()).toBe(false)
    expect(() => getCognitoConfig()).toThrow(ConfigurationError)
    expect(() => getCognitoConfig()).toThrow(
      "NEXT_PUBLIC_COGNITO_REGION must be an AWS region code.",
    )
  })

  it.each([
    "eu-north-1",
    "eu-north-1_",
    "_TEST123",
    "eu-north-1_TEST-123",
    "eu-north-1_TEST/123",
    "eu-north-1_TE ST",
    "eu-north-1_TÉST",
    `eu-north-1_${"a".repeat(45)}`,
  ])("rejects malformed or oversized pool ID %s", (userPoolId) => {
    setEnv({ ...validConfig, NEXT_PUBLIC_COGNITO_USER_POOL_ID: userPoolId })

    expect(isCognitoConfigured()).toBe(false)
    expect(() => getCognitoConfig()).toThrow(ConfigurationError)
    expect(() => getCognitoConfig()).toThrow("NEXT_PUBLIC_COGNITO_USER_POOL_ID")
  })

  it("accepts the documented maximum pool ID length", () => {
    const userPoolId = `eu-north-1_${"a".repeat(44)}`
    setEnv({ ...validConfig, NEXT_PUBLIC_COGNITO_USER_POOL_ID: userPoolId })

    expect(userPoolId).toHaveLength(55)
    expect(getCognitoConfig().userPoolId).toBe(userPoolId)
    expect(isCognitoConfigured()).toBe(true)
  })

  it.each(["us-east-1_TEST123", "eu-north-1_extra_TEST123"])(
    "rejects a pool prefix inconsistent with the region: %s",
    (userPoolId) => {
      setEnv({ ...validConfig, NEXT_PUBLIC_COGNITO_USER_POOL_ID: userPoolId })

      expect(isCognitoConfigured()).toBe(false)
      expect(() => getCognitoConfig()).toThrow(
        "NEXT_PUBLIC_COGNITO_USER_POOL_ID must match NEXT_PUBLIC_COGNITO_REGION.",
      )
    },
  )

  it.each(["a", "Synthetic_123+", "a".repeat(128)])(
    "accepts the documented client ID character and length constraints: %s",
    (clientId) => {
      setEnv({ ...validConfig, NEXT_PUBLIC_COGNITO_CLIENT_ID: clientId })

      expect(getCognitoConfig().clientId).toBe(clientId)
      expect(isCognitoConfigured()).toBe(true)
    },
  )

  it.each([
    "client-id",
    "client/id",
    "client.id",
    "client id",
    "client\nid",
    "clïent",
    "a".repeat(129),
  ])("rejects malformed or oversized client ID %s", (clientId) => {
    setEnv({ ...validConfig, NEXT_PUBLIC_COGNITO_CLIENT_ID: clientId })

    expect(isCognitoConfigured()).toBe(false)
    expect(() => getCognitoConfig()).toThrow(ConfigurationError)
    expect(() => getCognitoConfig()).toThrow("NEXT_PUBLIC_COGNITO_CLIENT_ID")
  })

  it("is independent from missing or invalid API configuration", () => {
    setEnv(validConfig)

    expect(isCognitoConfigured()).toBe(true)
    expect(isApiConfigured()).toBe(false)

    setEnv({ NEXT_PUBLIC_API_BASE_URL: "not-an-origin" })

    expect(isCognitoConfigured()).toBe(true)
    expect(isApiConfigured()).toBe(false)
  })

  it("does not make public API configuration depend on malformed Cognito values", () => {
    setEnv({
      NEXT_PUBLIC_API_BASE_URL: "https://api.example.com",
      NEXT_PUBLIC_COGNITO_REGION: "invalid",
      NEXT_PUBLIC_COGNITO_USER_POOL_ID: "invalid",
      NEXT_PUBLIC_COGNITO_CLIENT_ID: "invalid/id",
    })

    expect(getApiConfig()).toEqual({ baseUrl: "https://api.example.com" })
    expect(isApiConfigured()).toBe(true)
    expect(isCognitoConfigured()).toBe(false)
  })

  it("validates lazily after import and does not cache configuration", async () => {
    vi.resetModules()
    const config = await import("@/lib/config")

    expect(config.isCognitoConfigured()).toBe(false)
    expect(() => config.getCognitoConfig()).toThrow("NEXT_PUBLIC_COGNITO_REGION is not configured.")

    setEnv(validConfig)

    expect(config.getCognitoConfig().clientId).toBe("syntheticClient123")
    expect(config.isCognitoConfigured()).toBe(true)

    delete process.env.NEXT_PUBLIC_COGNITO_CLIENT_ID

    expect(config.isCognitoConfigured()).toBe(false)
    expect(() => config.getCognitoConfig()).toThrow(
      "NEXT_PUBLIC_COGNITO_CLIENT_ID is not configured.",
    )
  })

  it("does not include invalid input values in configuration errors", () => {
    setEnv({ ...validConfig, NEXT_PUBLIC_COGNITO_CLIENT_ID: "synthetic/invalid" })

    try {
      getCognitoConfig()
      expect.unreachable("Invalid configuration must throw")
    } catch (error) {
      expect(error).toBeInstanceOf(ConfigurationError)
      expect((error as Error).message).not.toContain("synthetic/invalid")
    }
  })

  it("does not initialize the SDK when checking configuration", () => {
    setEnv(validConfig)

    // The global network guard also rejects any unexpected request.
    expect(isCognitoConfigured()).toBe(true)
    expect(getCognitoConfig().userPoolId).toBe("eu-north-1_TEST123")
  })
})
