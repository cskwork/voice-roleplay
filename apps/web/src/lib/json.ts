/** Defensive readers for response wrappers the contract leaves open. */
export type Obj = Record<string, unknown>

export const obj = (v: unknown): Obj => (v && typeof v === 'object' ? (v as Obj) : {})

export function listOf<T>(body: unknown, key: string): T[] {
  if (Array.isArray(body)) return body as T[]
  const v = obj(body)[key]
  return Array.isArray(v) ? (v as T[]) : []
}
