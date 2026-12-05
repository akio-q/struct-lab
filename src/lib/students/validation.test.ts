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

  it.each([
    ["ASCII", "Sample Student"],
    ["Ukrainian with apostrophe and hyphen", "Імʼя-Зразок"],
    ["Latin with diacritics", "Élodie Núñez"],
    ["Cyrillic", "Ирина Тестова"],
    ["Arabic", "اسم تجريبي"],
    ["CJK", "山田 試験"],
    ["Devanagari with spacing marks", "नमूना"],
    ["internal non-breaking space", "Sample\u00A0Student"],
    ["decomposed combining sequence", "Jose\u0301"],
    ["ZWNJ", "نمونه\u200Cای"],
    ["ZWJ and emoji variation selector", "👩\u200D⚕\uFE0F"],
    ["combining grapheme joiner", "a\u034F\u0301"],
    ["Khmer default-ignorable marks", "ក\u17B4ខ\u17B5"],
    ["Mongolian variation selectors", "ᠠ\u180Bᠠ\u180Cᠠ\u180Dᠠ\u180F"],
    ["variation selector boundaries", "字\uFE00字\uFE0F字\u{E0100}字\u{E01EF}"],
    ["supplementary-plane letter", "\u{10400}"],
    ["emoji", "😀"],
    ["visible punctuation only", "?!-'"],
    ["unassigned code point with visible content", "A\u0378"],
    ["JavaScript trim boundaries", "\t\n\uFEFFA\u00A0\u2028\u2029\r"],
  ])("accepts %s in both fields and preserves the trimmed values", (_label, value) => {
    const trimmed = value.trim()

    expect(validateStudentRegistration({ fullName: value, group: value })).toEqual({
      isValid: true,
      errors: {},
      values: { fullName: trimmed, group: trimmed },
    })
  })

  describe.each([
    {
      field: "fullName",
      maxLength: FULL_NAME_MAX_LENGTH,
      required: FULL_NAME_REQUIRED_MESSAGE,
      tooLong: FULL_NAME_TOO_LONG_MESSAGE,
      unsupported: "Full name contains characters that are not supported.",
      noVisible: "Enter a full name that includes visible characters.",
    },
    {
      field: "group",
      maxLength: GROUP_MAX_LENGTH,
      required: GROUP_REQUIRED_MESSAGE,
      tooLong: GROUP_TOO_LONG_MESSAGE,
      unsupported: "Group contains characters that are not supported.",
      noVisible: "Enter a group that includes visible characters.",
    },
  ])(
    "$field Unicode validation",
    ({ field, maxLength, required, tooLong, unsupported, noVisible }) => {
      function expectFieldError(value: string, error: string) {
        const result = validateStudentRegistration({
          fullName: "Sample Student",
          group: "G1",
          [field]: value,
        })

        expect(result.isValid).toBe(false)
        expect(result.errors).toEqual({ [field]: error })
      }

      it.each([
        ["empty", ""],
        ["whitespace only after trim", " \t\n\r\u00A0\uFEFF\u2028\u2029"],
      ])("requires a value for %s", (_label, value) => {
        expectFieldError(value, required)
      })

      it.each([
        ["Zero Width Space (before the visible-content check)", "\u200B"],
        ["Word Joiner", "A\u2060B"],
        ["internal BOM", "A\uFEFFB"],
        ["NUL", "A\u0000B"],
        ["internal control", "A\u007FB"],
        ["internal TAB", "A\tB"],
        ["internal LF", "A\nB"],
        ["internal CR", "A\rB"],
        ["bidi embedding", "A\u202AB"],
        ["bidi override", "A\u202EB"],
        ["bidi isolation", "A\u2067B"],
        ["bidi direction marks", "A\u061C\u200E\u200FB"],
        ["line separator", "A\u2028B"],
        ["paragraph separator", "A\u2029B"],
        ["Hangul choseong filler", "A\u115FB"],
        ["Hangul jungseong filler", "A\u1160B"],
        ["Hangul filler", "A\u3164B"],
        ["halfwidth Hangul filler", "A\uFFA0B"],
        ["Braille blank", "\u2800"],
        ["lone high surrogate", "A\uD800B"],
        ["lone low surrogate", "A\uDFFFB"],
        ["noncharacter range start", "A\uFDD0B"],
        ["noncharacter range end", "A\uFDEFB"],
        ["BMP plane-end noncharacter", "A\uFFFFB"],
        ["supplementary plane-end noncharacter", "A\u{1FFFE}B"],
        ["last Unicode noncharacter", "A\u{10FFFF}B"],
        ["soft hyphen", "A\u00ADB"],
        ["shorthand format control", "A\u{1BCA0}B"],
        ["default-ignorable tag", "A\u{E0061}B"],
        ["format character outside default-ignorables", "A\u0600B"],
      ])("rejects unsupported characters: %s", (_label, value) => {
        expectFieldError(value, unsupported)
      })

      it.each([
        ["ZWNJ only", "\u200C"],
        ["ZWJ only", "\u200D"],
        ["nonspacing marks only (Mn)", "\u0301\u0308"],
        ["enclosing mark only (Me)", "\u20DD"],
        ["spacing combining mark only (Mc)", "\u093E"],
        ["variation selectors only", "\uFE0F\u{E0100}"],
        ["allowed default-ignorables and spaces", "\u034F \u17B4\u180B"],
        ["unassigned code point only", "\u0378"],
      ])("requires visible content for %s", (_label, value) => {
        expectFieldError(value, noVisible)
      })

      it("checks length before character errors", () => {
        expectFieldError("\u200B".repeat(maxLength + 1), tooLong)
      })
    },
  )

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

  it("measures JSON escaping for NUL at the field length limits but rejects it", () => {
    const values = { fullName: "\u0000".repeat(200), group: "\u0000".repeat(50) }

    expect(getRegistrationPayloadByteSize(values)).toBe(1526)
    expect(validateStudentRegistration(values)).toMatchObject({
      isValid: false,
      errors: {
        fullName: "Full name contains characters that are not supported.",
        group: "Group contains characters that are not supported.",
      },
    })
  })

  it("escapes valid quotes and backslashes and measures the serialized bytes", () => {
    const values = { fullName: '"\\', group: "G1" }

    expect(getRegistrationPayloadByteSize(values)).toBe(32)
    expect(JSON.parse(serializeStudentRegistration(values))).toEqual(values)
    expect(validateStudentRegistration(values)).toEqual({ isValid: true, errors: {}, values })
  })
})
