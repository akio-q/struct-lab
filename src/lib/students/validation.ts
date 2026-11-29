import type { CreateStudentRequest } from "@/lib/api/types"

/**
 * Validation for the public student registration form.
 *
 * The rules mirror the backend contract exactly: values are trimmed, lengths
 * are measured in UTF-16 code units, and the serialized JSON payload must fit
 * in 4096 UTF-8 bytes. The backend remains the source of truth; these checks
 * only keep obviously invalid requests from leaving the browser.
 */

export const FULL_NAME_MAX_LENGTH = 200
export const GROUP_MAX_LENGTH = 50
export const REGISTRATION_PAYLOAD_MAX_BYTES = 4096

export const FULL_NAME_REQUIRED_MESSAGE = "Enter your full name."
export const FULL_NAME_TOO_LONG_MESSAGE = "Full name must be 200 characters or fewer."
export const GROUP_REQUIRED_MESSAGE = "Enter your group."
export const GROUP_TOO_LONG_MESSAGE = "Group must be 50 characters or fewer."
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
  }

  if (values.group.length === 0) {
    errors.group = GROUP_REQUIRED_MESSAGE
  } else if (values.group.length > GROUP_MAX_LENGTH) {
    errors.group = GROUP_TOO_LONG_MESSAGE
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
