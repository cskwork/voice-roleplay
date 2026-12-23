/**
 * Conversation captions. A turn's partial caption is replaced (never appended) by later
 * partials and by the final transcript. AI captions are kept per segment so that only
 * segments actually heard are shown as spoken.
 */
export type SegmentStatus = 'queued' | 'playing' | 'played' | 'interrupted' | 'dropped'

export interface UserCaption {
  kind: 'user'
  turn_id: string
  text: string
  final: boolean
  revision?: number
  /** Typed instead of spoken: no recognition involved. */
  typed?: boolean
}

export interface AiSegment {
  segment_id: string
  text: string
  status: SegmentStatus
}

export interface AiCaption {
  kind: 'ai'
  response_id: string
  segments: AiSegment[]
  state: 'streaming' | 'done' | 'cancelled'
}

export type Caption = UserCaption | AiCaption

export type CaptionAction =
  | { type: 'speech.started'; turn_id: string }
  | { type: 'asr.partial'; turn_id: string; text: string }
  | { type: 'asr.final'; turn_id: string; text: string; revision?: number; typed?: boolean }
  /** The turn was thrown away (discarded, or its recognition failed): it never gets a final transcript. */
  | { type: 'turn.dropped'; turn_id: string }
  /** Nothing more will be recognised: the echo check, or the connection is gone. */
  | { type: 'echo.suspected' | 'closed' }
  | { type: 'response.text'; response_id: string; segment_id: string; text: string }
  | { type: 'segment.status'; response_id: string; segment_id: string; status: SegmentStatus }
  | { type: 'response.done'; response_id: string }
  /** `read`: the learner answered in writing, so the lines on screen count as taken in, not as cut off. */
  | { type: 'response.cancelled'; response_id: string; read?: boolean }
  | { type: 'reset' }

function updateUser(items: Caption[], turnId: string, fn: (c: UserCaption | undefined) => UserCaption | null): Caption[] {
  const i = items.findIndex((c) => c.kind === 'user' && c.turn_id === turnId)
  const next = fn(i >= 0 ? (items[i] as UserCaption) : undefined)
  if (i < 0) return next ? [...items, next] : items
  const copy = items.slice()
  if (next) copy[i] = next
  else copy.splice(i, 1)
  return copy
}

function updateAi(items: Caption[], responseId: string, fn: (c: AiCaption) => AiCaption, create: boolean): Caption[] {
  const i = items.findIndex((c) => c.kind === 'ai' && c.response_id === responseId)
  if (i < 0) {
    if (!create) return items
    return [...items, fn({ kind: 'ai', response_id: responseId, segments: [], state: 'streaming' })]
  }
  const copy = items.slice()
  copy[i] = fn(items[i] as AiCaption)
  return copy
}

export function captionsReducer(items: Caption[], a: CaptionAction): Caption[] {
  switch (a.type) {
    case 'reset':
      return []
    case 'speech.started':
      return updateUser(items, a.turn_id, (c) => c ?? { kind: 'user', turn_id: a.turn_id, text: '', final: false })
    case 'asr.partial':
      // A late partial must not overwrite the final transcript, nor bring back a turn that was dropped:
      // only `speech.started` opens a bubble.
      return updateUser(items, a.turn_id, (c) => (!c ? null : c.final ? c : { ...c, text: a.text }))
    case 'asr.final':
      // Empty final = silence/noise that was discarded; drop the placeholder.
      return updateUser(items, a.turn_id, () =>
        a.text.trim() ? { kind: 'user', turn_id: a.turn_id, text: a.text, final: true, revision: a.revision, ...(a.typed ? { typed: true } : {}) } : null,
      )
    case 'turn.dropped':
      return items.filter((c) => c.kind !== 'user' || c.final || c.turn_id !== a.turn_id)
    case 'closed':
    case 'echo.suspected':
      return items.filter((c) => c.kind !== 'user' || c.final)
    case 'response.text':
      return updateAi(
        items,
        a.response_id,
        (c) => {
          if (c.state === 'cancelled') return c
          const j = c.segments.findIndex((s) => s.segment_id === a.segment_id)
          const segments = c.segments.slice()
          if (j >= 0) segments[j] = { ...segments[j]!, text: a.text }
          else segments.push({ segment_id: a.segment_id, text: a.text, status: 'queued' })
          return { ...c, segments }
        },
        true,
      )
    case 'segment.status':
      return updateAi(
        items,
        a.response_id,
        // A segment that was already played (or read) cannot be cut off afterwards.
        (c) => ({ ...c, segments: c.segments.map((s) => (s.segment_id === a.segment_id && !(s.status === 'played' && a.status === 'interrupted') ? { ...s, status: a.status } : s)) }),
        false,
      )
    case 'response.done':
      return updateAi(items, a.response_id, (c) => (c.state === 'streaming' ? { ...c, state: 'done' } : c), false)
    case 'response.cancelled':
      if (a.read)
        return updateAi(items, a.response_id, (c) => (c.state === 'cancelled' ? c : { ...c, state: 'done', segments: c.segments.map((s) => (s.status === 'playing' || s.status === 'queued' ? { ...s, status: 'played' } : s)) }), false)
      return updateAi(
        items,
        a.response_id,
        (c) => ({
          ...c,
          state: 'cancelled',
          segments: c.segments.map((s) =>
            s.status === 'playing' ? { ...s, status: 'interrupted' } : s.status === 'queued' ? { ...s, status: 'dropped' } : s,
          ),
        }),
        false,
      )
  }
}

/** Text of the most recent AI response that the learner actually heard (for 다시 듣기). */
export function lastHeardAiText(items: Caption[]): string {
  for (let i = items.length - 1; i >= 0; i--) {
    const c = items[i]!
    if (c.kind !== 'ai') continue
    const heard = c.segments.filter((s) => s.status === 'played' || s.status === 'playing' || s.status === 'interrupted')
    if (heard.length) return heard.map((s) => s.text).join(' ')
  }
  return ''
}
