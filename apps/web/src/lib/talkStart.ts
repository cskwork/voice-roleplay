import type { InputMode } from '../session/realtimeSession'

/**
 * [대화하기] on the situation screen already is the decision to talk: the conversation screen starts right away.
 * Used once and never part of the address, so a reload or a shared link does not open the microphone by itself.
 */
let next: { scene: string; mode: InputMode } | null = null

export function startOnArrival(scene: string, mode: InputMode): void {
  next = { scene, mode }
}

export function takeStart(scene: string): InputMode | null {
  const mode = next?.scene === scene ? next.mode : null
  next = null
  return mode
}
