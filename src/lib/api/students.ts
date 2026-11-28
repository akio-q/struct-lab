import { apiRequest } from "@/lib/api/client"
import { invalidResponseError, validationError } from "@/lib/api/errors"
import type {
  CreateStudentRequest,
  CreateStudentResponse,
  HealthResponse,
  ListStudentsResponse,
  Student,
} from "@/lib/api/types"

const MIN_STUDENTS_PAGE_SIZE = 1
const MAX_STUDENTS_PAGE_SIZE = 100

export interface ApiCallOptions {
  readonly signal?: AbortSignal
  readonly timeoutMs?: number
}

export interface ListStudentsOptions extends ApiCallOptions {
  /** Backend default is 20; documented range is 1–100. */
  readonly limit?: number
  /** Opaque token from `nextCursor`; forwarded unchanged. */
  readonly cursor?: string
}

/** Shared preflight for the internal authenticated adapter; cursor stays opaque. */
export function validateListStudentsOptions({ limit, cursor }: ListStudentsOptions): void {
  if (
    limit !== undefined &&
    (!Number.isInteger(limit) || limit < MIN_STUDENTS_PAGE_SIZE || limit > MAX_STUDENTS_PAGE_SIZE)
  ) {
    throw validationError(
      `limit must be an integer between ${MIN_STUDENTS_PAGE_SIZE} and ${MAX_STUDENTS_PAGE_SIZE}.`,
    )
  }

  if (cursor !== undefined && typeof cursor !== "string") {
    throw validationError("cursor must be an opaque string.")
  }
}

/** Public availability check. `GET /health` expects `200`. */
export async function getHealth(options: ApiCallOptions = {}): Promise<HealthResponse> {
  const body = await apiRequest<unknown>("/health", {
    method: "GET",
    expectedStatus: 200,
    signal: options.signal,
    timeoutMs: options.timeoutMs,
  })

  if (!isHealthResponse(body)) {
    throw invalidResponseError("The health response did not match the documented contract.")
  }

  return body
}

/**
 * Public student registration. `POST /students` expects `201`.
 *
 * The backend has no idempotency key, so this call is never retried: a failed
 * attempt must be confirmed by the user before sending another one.
 */
export async function createStudent(
  input: CreateStudentRequest,
  options: ApiCallOptions = {},
): Promise<CreateStudentResponse> {
  const body = await apiRequest<unknown>("/students", {
    method: "POST",
    body: { fullName: input.fullName, group: input.group },
    expectedStatus: 201,
    signal: options.signal,
    timeoutMs: options.timeoutMs,
  })

  if (!isStudent(body)) {
    throw invalidResponseError("The registration response did not match the documented contract.")
  }

  return body
}

/**
 * Protected student listing. `GET /admin/students` expects `200` and a Cognito
 * access token. `limit` is validated locally before any request is sent, and
 * `cursor` is forwarded exactly as received.
 */
export async function listStudents(
  accessToken: string,
  options: ListStudentsOptions = {},
): Promise<ListStudentsResponse> {
  if (typeof accessToken !== "string" || accessToken.trim() === "") {
    throw validationError("An access token is required to list students.")
  }

  const { limit, cursor } = options
  validateListStudentsOptions({ limit, cursor })

  const query = new URLSearchParams()

  if (limit !== undefined) {
    query.set("limit", String(limit))
  }

  if (cursor !== undefined) {
    query.set("cursor", cursor)
  }

  const body = await apiRequest<unknown>("/admin/students", {
    method: "GET",
    query,
    accessToken,
    expectedStatus: 200,
    signal: options.signal,
    timeoutMs: options.timeoutMs,
  })

  if (!isListStudentsResponse(body)) {
    throw invalidResponseError("The students response did not match the documented contract.")
  }

  return body
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function isStudent(value: unknown): value is Student {
  return (
    isRecord(value) &&
    typeof value.studentId === "string" &&
    typeof value.fullName === "string" &&
    typeof value.group === "string" &&
    typeof value.createdAt === "string"
  )
}

function isListStudentsResponse(value: unknown): value is ListStudentsResponse {
  return (
    isRecord(value) &&
    Array.isArray(value.items) &&
    value.items.every(isStudent) &&
    (value.nextCursor === null || typeof value.nextCursor === "string")
  )
}

function isHealthResponse(value: unknown): value is HealthResponse {
  return isRecord(value) && value.status === "ok" && value.service === "struct-lab-backend"
}
