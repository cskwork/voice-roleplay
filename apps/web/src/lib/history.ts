import { listOf, obj, type Obj } from './json'
import type { Feedback, GoalState } from './types'

export interface HistoryLine {
  who: 'me' | 'ai'
  text: string
}

/** One stored conversation or recorded attempt, read from `GET /api/history`. */
export interface HistoryEntry {
  kind: 'session' | 'attempt'
  id: string
  scenario_id?: string
  exercise_type?: string
  /** `turn_based` = 턴제 역할극; a live conversation otherwise. */
  mode?: string
  difficulty?: string
  created_at: number // epoch seconds
  lines: HistoryLine[]
  feedback: Pick<Feedback, 'feedback_id' | 'evidence_quote' | 'suggestion' | 'explanation_ko'>[]
  goals: { done: number; total: number } | null
}

/** Where a stored conversation can be practised again, in the kind of practice it was. */
export function replayHref(entry: Pick<HistoryEntry, 'scenario_id' | 'difficulty' | 'mode'>): string {
  const parts = [encodeURIComponent(entry.scenario_id ?? ''), encodeURIComponent(`${entry.difficulty ?? 'normal'}:1`)]
  return entry.mode === 'turn_based' ? `#/practice/${parts.join('/')}/roleplay_turn` : `#/talk/${parts.join('/')}`
}

const text = (v: unknown): string => (typeof v === 'string' ? v.trim() : '')

function session(s: Obj): HistoryEntry {
  const summary = obj(s.summary)
  const goals = listOf<GoalState>(summary, 'goals')
  return {
    kind: 'session',
    id: String(s.session_id),
    scenario_id: s.scenario_id as string | undefined,
    mode: s.mode as string | undefined,
    difficulty: s.difficulty as string | undefined,
    created_at: Number(s.created_at),
    // An AI reply that was cut off before anything was heard has no text: nothing to show.
    lines: listOf<Obj>(s, 'turns').flatMap((t) => (text(t.text) ? [{ who: t.role === 'user' ? 'me' : 'ai', text: text(t.text) } as const] : [])),
    feedback: listOf(summary, 'items'),
    goals: goals.length ? { done: goals.filter((g) => g.status === 'done').length, total: goals.length } : null,
  }
}

function attempt(a: Obj): HistoryEntry {
  const latest = text(listOf<Obj>(a, 'revisions').at(-1)?.text)
  return {
    kind: 'attempt',
    id: String(a.attempt_id),
    scenario_id: a.scenario_id as string | undefined,
    exercise_type: a.exercise_type as string | undefined,
    created_at: Number(a.created_at),
    lines: latest ? [{ who: 'me', text: latest }] : [],
    feedback: listOf(a, 'feedback'),
    goals: null,
  }
}

/** Newest first, conversations and recorded attempts together. */
export function historyEntries(raw: unknown): HistoryEntry[] {
  return [...listOf<Obj>(raw, 'sessions').map(session), ...listOf<Obj>(raw, 'attempts').map(attempt)].sort((x, y) => y.created_at - x.created_at)
}
