import { describe, expect, it } from "vitest"
import {
  FULL_NAME_MAX_LENGTH,
  FULL_NAME_REQUIRED_MESSAGE,
  FULL_NAME_TOO_LONG_MESSAGE,
  GROUP_MAX_LENGTH,
  GROUP_REQUIRED_MESSAGE,
  GROUP_TOO_LONG_MESSAGE,
  PAYLOAD_TOO_LARGE_MESSAGE,
  REGISTRATION_PAYLOAD_MAX_BYTES,
  getRegistrationPayloadByteSize,
  serializeStudentRegistration,
  validateStudentRegistration,
} from "@/lib/students/validation"

describe("validateStudentRegistration", () => {
  it("accepts a valid student and trims both fields", () => {
    const result = validateStudentRegistration({
      fullName: "  Ada Lovelace  ",
      group: "  CS-101  ",
    })

    expect(result.isValid).toBe(true)
    expect(result.errors).toEqual({})
    expect(result.values).toEqual({ fullName: "Ada Lovelace", group: "CS-101" })
  })

  it("rejects empty and whitespace-only fields", () => {
    expect(validateStudentRegistration({ fullName: "", group: "" })).toMatchObject({
      isValid: false,
      errors: {
        fullName: FULL_NAME_REQUIRED_MESSAGE,
        group: GROUP_REQUIRED_MESSAGE,
      },
    })

    expect(validateStudentRegistration({ fullName: " \t\n ", group: "   " })).toMatchObject({
      isValid: false,
      errors: {
        fullName: FULL_NAME_REQUIRED_MESSAGE,
        group: GROUP_REQUIRED_MESSAGE,
      },
    })
  })

  it("accepts fields at the exact length boundaries", () => {
    const result = validateStudentRegistration({
      fullName: "a".repeat(FULL_NAME_MAX_LENGTH),
      group: "b".repeat(GROUP_MAX_LENGTH),
    })

    expect(result.isValid).toBe(true)
    expect(result.errors).toEqual({})
  })

  it("rejects fields one code unit over the limit", () => {
    const result = validateStudentRegistration({
      fullName: "a".repeat(FULL_NAME_MAX_LENGTH + 1),
      group: "b".repeat(GROUP_MAX_LENGTH + 1),
    })

    expect(result.isValid).toBe(false)
    expect(result.errors.fullName).toBe(FULL_NAME_TOO_LONG_MESSAGE)
    expect(result.errors.group).toBe(GROUP_TOO_LONG_MESSAGE)
  })

  it("accepts Unicode names and group identifiers", () => {
    const result = validateStudentRegistration({
      fullName: "Іван Петренко",
      group: "ІП-21",
    })

    expect(result.isValid).toBe(true)
    expect(result.values).toEqual({ fullName: "Іван Петренко", group: "ІП-21" })
  })

  it.each(["Cher", "王", "D’Arcy", "<student>"])(
    "does not restrict name format: %s",
    (fullName) => {
      expect(validateStudentRegistration({ fullName, group: "一" }).isValid).toBe(true)
    },
  )

  it("trims Unicode whitespace before checking the boundaries", () => {
    const result = validateStudentRegistration({
      fullName: `\uFEFF${"名".repeat(200)}\u00A0`,
      group: `  ${"😀".repeat(25)}  `,
    })

    expect(result.isValid).toBe(true)
    expect(result.values.fullName.length).toBe(200)
    expect(result.values.group.length).toBe(50)
  })

  it("counts UTF-16 code units rather than code points", () => {
    expect(validateStudentRegistration({ fullName: "😀".repeat(100), group: "G1" }).isValid).toBe(
      true,
    )

    const overLimit = validateStudentRegistration({
      fullName: "😀".repeat(101),
      group: "G1",
    })

    expect(overLimit.isValid).toBe(false)
    expect(overLimit.errors.fullName).toBe(FULL_NAME_TOO_LONG_MESSAGE)
  })

  it("rejects a serialized payload over the UTF-8 byte limit", () => {
    const result = validateStudentRegistration({
      fullName: "a".repeat(REGISTRATION_PAYLOAD_MAX_BYTES + 1),
      group: "G1",
    })

    expect(result.isValid).toBe(false)
    expect(result.errors.requestBody).toBe(PAYLOAD_TOO_LARGE_MESSAGE)
  })

  it("allows exactly 4096 serialized bytes but rejects 4097 bytes", () => {
    // These inputs also exceed the name limit; isolate the body-size rule.
    const values = { fullName: "a".repeat(4068), group: "G1" }

    expect(getRegistrationPayloadByteSize(values)).toBe(4096)
    expect(validateStudentRegistration(values).errors.requestBody).toBeUndefined()
    expect(
      validateStudentRegistration({ ...values, fullName: `${values.fullName}a` }).errors
        .requestBody,
    ).toBe(PAYLOAD_TOO_LARGE_MESSAGE)
  })
})

describe("registration payload measurement", () => {
  it("serializes exactly the fields the API accepts", () => {
    expect(serializeStudentRegistration({ fullName: "Ada", group: "G1" })).toBe(
      '{"fullName":"Ada","group":"G1"}',
    )
  })

  it("measures ASCII payloads in UTF-8 bytes", () => {
    expect(getRegistrationPayloadByteSize({ fullName: "Ada", group: "G1" })).toBe(31)
  })

  it("measures multi-byte Unicode characters by encoded bytes", () => {
    const values = { fullName: "Іван", group: "ІП-21" }

    expect(getRegistrationPayloadByteSize(values)).toBe(41)
    expect(getRegistrationPayloadByteSize(values)).toBeGreaterThan(
      serializeStudentRegistration(values).length,
    )
  })

  it("keeps the maximum valid payload safely below the byte limit", () => {
    const values = {
      fullName: "a".repeat(FULL_NAME_MAX_LENGTH),
      group: "b".repeat(GROUP_MAX_LENGTH),
    }

    expect(getRegistrationPayloadByteSize(values)).toBe(276)
    expect(getRegistrationPayloadByteSize(values)).toBeLessThan(REGISTRATION_PAYLOAD_MAX_BYTES)
  })

  it("counts emoji as two UTF-16 code units and four UTF-8 bytes", () => {
    const values = { fullName: "😀", group: "G1" }

    expect(values.fullName.length).toBe(2)
    expect(getRegistrationPayloadByteSize(values)).toBe(32)
  })

  it("measures JSON escaping, including the worst-case valid field lengths", () => {
    const values = { fullName: "\u0000".repeat(200), group: "\u0000".repeat(50) }

    expect(getRegistrationPayloadByteSize(values)).toBe(1526)
    expect(validateStudentRegistration(values).isValid).toBe(true)
    expect(getRegistrationPayloadByteSize({ fullName: '"\\', group: "G1" })).toBe(32)
  })
})
