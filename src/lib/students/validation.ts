import type { CreateStudentRequest } from "@/lib/api/types"

/**
 * Validation for the public student registration form.
 *
 * The rules mirror backend validation: trim, UTF-16 length, Unicode character
 * checks, and a 4096-byte UTF-8 JSON payload limit. The backend is authoritative
 * because Unicode property data can differ by runtime.
 */

export const FULL_NAME_MAX_LENGTH = 200
export const GROUP_MAX_LENGTH = 50
export const REGISTRATION_PAYLOAD_MAX_BYTES = 4096

export const FULL_NAME_REQUIRED_MESSAGE = "Enter your full name."
export const FULL_NAME_TOO_LONG_MESSAGE = "Full name must be 200 characters or fewer."
export const FULL_NAME_UNSUPPORTED_CHARACTERS_MESSAGE =
  "Full name contains characters that are not supported."
export const FULL_NAME_VISIBLE_CHARACTERS_MESSAGE =
  "Enter a full name that includes visible characters."
export const GROUP_REQUIRED_MESSAGE = "Enter your group."
export const GROUP_TOO_LONG_MESSAGE = "Group must be 50 characters or fewer."
export const GROUP_UNSUPPORTED_CHARACTERS_MESSAGE =
  "Group contains characters that are not supported."
export const GROUP_VISIBLE_CHARACTERS_MESSAGE = "Enter a group that includes visible characters."
export const PAYLOAD_TOO_LARGE_MESSAGE =
  "These details are too large to submit. Shorten your name or group."

export type StudentRegistrationInput = CreateStudentRequest
export type StudentRegistrationValues = CreateStudentRequest

export interface StudentRegistrationErrors {
  readonly fullName?: string
  readonly group?: string
  readonly requestBody?: string
}

export interface StudentRegistrationValidation {
  readonly values: StudentRegistrationValues
  readonly errors: StudentRegistrationErrors
  readonly isValid: boolean
}

const encoder = new TextEncoder()

// Keep these character checks equivalent to the backend registration validator.
const UNSUPPORTED_CHARACTER =
  /[\p{Cc}\p{Cs}\p{Bidi_Control}\p{Zl}\p{Zp}\p{Noncharacter_Code_Point}\u2800]/u
const UNSUPPORTED_FORMAT_CHARACTER = /(?![\u200C\u200D])\p{Cf}/u
const DEFAULT_IGNORABLE = /\p{Default_Ignorable_Code_Point}/u
const ALLOWED_DEFAULT_IGNORABLE =
  /[\u034F\u17B4-\u17B5\u180B-\u180D\u180F\u200C-\u200D\uFE00-\uFE0F\u{E0100}-\u{E01EF}]/u
const MEANINGFUL_CHARACTER =
  /[^\p{White_Space}\p{Default_Ignorable_Code_Point}\p{Cc}\p{Cs}\p{Cf}\p{Cn}\p{M}\p{Zl}\p{Zp}]/u

function hasUnsupportedCharacters(value: string): boolean {
  if (UNSUPPORTED_CHARACTER.test(value) || UNSUPPORTED_FORMAT_CHARACTER.test(value)) {
    return true
  }

  for (const character of value) {
    if (DEFAULT_IGNORABLE.test(character) && !ALLOWED_DEFAULT_IGNORABLE.test(character)) {
      return true
    }
  }
  return false
}

/** Serializes the request exactly as the API client will send it. */
export function serializeStudentRegistration(values: StudentRegistrationValues): string {
  return JSON.stringify({ fullName: values.fullName, group: values.group })
}

/** UTF-8 byte size of the serialized request payload. */
export function getRegistrationPayloadByteSize(values: StudentRegistrationValues): number {
  return encoder.encode(serializeStudentRegistration(values)).length
}

/**
 * Trims the input, validates each field, and checks the serialized body size.
 *
 * Over-limit fields always fail, even if the payload byte check would also
 * fail. The form shows field errors first and uses `requestBody` for the
 * defensive payload-size guard.
 */
export function validateStudentRegistration(
  input: StudentRegistrationInput,
): StudentRegistrationValidation {
  const values: StudentRegistrationValues = {
    fullName: input.fullName.trim(),
    group: input.group.trim(),
  }

  const errors: {
    fullName?: string
    group?: string
    requestBody?: string
  } = {}

  if (values.fullName.length === 0) {
    errors.fullName = FULL_NAME_REQUIRED_MESSAGE
  } else if (values.fullName.length > FULL_NAME_MAX_LENGTH) {
    errors.fullName = FULL_NAME_TOO_LONG_MESSAGE
  } else if (hasUnsupportedCharacters(values.fullName)) {
    errors.fullName = FULL_NAME_UNSUPPORTED_CHARACTERS_MESSAGE
  } else if (!MEANINGFUL_CHARACTER.test(values.fullName)) {
    errors.fullName = FULL_NAME_VISIBLE_CHARACTERS_MESSAGE
  }

  if (values.group.length === 0) {
    errors.group = GROUP_REQUIRED_MESSAGE
  } else if (values.group.length > GROUP_MAX_LENGTH) {
    errors.group = GROUP_TOO_LONG_MESSAGE
  } else if (hasUnsupportedCharacters(values.group)) {
    errors.group = GROUP_UNSUPPORTED_CHARACTERS_MESSAGE
  } else if (!MEANINGFUL_CHARACTER.test(values.group)) {
    errors.group = GROUP_VISIBLE_CHARACTERS_MESSAGE
  }

  if (getRegistrationPayloadByteSize(values) > REGISTRATION_PAYLOAD_MAX_BYTES) {
    errors.requestBody = PAYLOAD_TOO_LARGE_MESSAGE
  }

  return {
    values,
    errors,
    isValid: Object.keys(errors).length === 0,
  }
}
