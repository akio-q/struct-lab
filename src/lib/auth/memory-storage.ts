import type { ICognitoStorage } from "amazon-cognito-identity-js"

/**
 * Per-attempt SDK storage. Pass the same instance explicitly to the pool and user.
 * Disposal permanently discards values and ignores late SDK writes without throwing.
 * This limits reachability; it does not guarantee physical memory zeroization.
 * The type-only SDK import causes no SDK initialization or browser side effects.
 */
export class DisposableMemoryStorage implements ICognitoStorage {
  #values: Map<string, string> | null = new Map()

  setItem(key: string, value: string): void {
    this.#values?.set(key, value)
  }

  getItem(key: string): string | null {
    return this.#values?.get(key) ?? null
  }

  removeItem(key: string): void {
    this.#values?.delete(key)
  }

  clear(): void {
    this.#values?.clear()
  }

  dispose(): void {
    this.#values?.clear()
    this.#values = null
  }
}
