/**
 * Data transfer objects for the StructLab HTTP API.
 *
 * These mirror the documented backend contract exactly. `nextCursor` is opaque
 * and must be passed back unchanged.
 */

export interface Student {
  readonly studentId: string
  readonly fullName: string
  readonly group: string
  readonly createdAt: string
}

export interface CreateStudentRequest {
  readonly fullName: string
  readonly group: string
}

export type CreateStudentResponse = Student

export interface ListStudentsResponse {
  readonly items: Student[]
  readonly nextCursor: string | null
}

export interface HealthResponse {
  readonly status: "ok"
  readonly service: "struct-lab-backend"
}

export interface ApiErrorResponse {
  readonly error: string
}
