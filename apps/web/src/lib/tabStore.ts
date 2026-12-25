import { obj } from './json'

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

/** How long the gateway keeps an unsaved summary or result (PRD §16). */
export const UNSAVED_TTL_MS = 15 * 60 * 1000

/**
 * What this browser tab remembers across a reload: ids and choices only, never what was said. The words stay in the
 * gateway's memory and are asked for again. Gone when the tab closes.
 */
function read(store: Store | undefined, key: string): Record<string, unknown> {
  try {
    return obj(JSON.parse(store?.getItem(key) ?? '{}'))
  } catch {
    return {}
  }
}
function write(store: Store | undefined, key: string, value: unknown): void {
  try {
    store?.setItem(key, JSON.stringify(value))
  } catch {
    // Storage blocked or full: a reload forgets, everything else works.
  }
}
function tab(): Store | undefined {
  try {
    return globalThis.sessionStorage
  } catch {
    return undefined
  }
}

// --- the conversation that ended last ----------------------------------------
export interface RecentSession {
  sessionId: string
  scenarioId: string
  /** `difficulty:optIn` route options. */
  opts: string
  endedAt: number
}
const SESSION = 'vr.recentSession'

export const recentSession = {
  /** The last conversation whose summary the gateway still has, or null. */
  get(now = Date.now(), store = tab()): RecentSession | null {
    const { sessionId, scenarioId, opts, endedAt } = read(store, SESSION)
    if (typeof sessionId !== 'string' || typeof scenarioId !== 'string' || typeof opts !== 'string' || typeof endedAt !== 'number') return null
    return now - endedAt <= UNSAVED_TTL_MS ? { sessionId, scenarioId, opts, endedAt } : null
  },
  set(s: RecentSession, store = tab()): void {
    write(store, SESSION, s)
  },
  clear(store = tab()): void {
    try {
      store?.removeItem(SESSION)
    } catch {
      // nothing to forget
    }
  },
}

// --- what a recorded attempt was, so its result can be asked for again ---------
export type AttemptNote = { scenarioId: string; exerciseType: string; opts: string; itemId?: string; previousAttemptId?: string }
const ATTEMPTS = 'vr.attempts'

export const attemptNotes = {
  get(id: string, store = tab()): AttemptNote | null {
    const n = obj(read(store, ATTEMPTS)[id])
    return typeof n.scenarioId === 'string' && typeof n.exerciseType === 'string' && typeof n.opts === 'string' ? (n as AttemptNote) : null
  },
  set(id: string, { scenarioId, exerciseType, opts, itemId, previousAttemptId }: AttemptNote, store = tab()): void {
    const older = Object.entries(read(store, ATTEMPTS)).filter(([k]) => k !== id).slice(-9)
    write(store, ATTEMPTS, Object.fromEntries([...older, [id, { scenarioId, exerciseType, opts, itemId, previousAttemptId }]]))
  },
}

// --- when Settings last decided the difficulty or history saving --------------
const SETTINGS_SAVED = 'vr.settingsSavedAt'
function browser(): Store | undefined {
  try {
    return globalThis.localStorage
  } catch {
    return undefined
  }
}

/** A choice made before the learner saved Settings no longer counts, in any tab: Settings win from then on. */
export const settingsSaved = {
  mark(patch: object, now = Date.now(), store = browser()): void {
    if ('difficulty' in patch || 'history_opt_in' in patch) write(store, SETTINGS_SAVED, { at: now })
  },
  since(at: number, store = browser()): boolean {
    const saved = read(store, SETTINGS_SAVED).at
    return typeof saved === 'number' && saved >= at
  },
}

// --- the situation picked on 상황별 대화 -----------------------------------------
export interface Picked {
  scene?: string
  difficulty?: 'easy' | 'normal' | 'hard'
  optIn?: boolean
}
const PICKED = 'vr.picked'

export const picked = {
  get(store = tab(), settings = browser()): Picked {
    const p = read(store, PICKED)
    const scene = typeof p.scene === 'string' ? p.scene : undefined
    if (settingsSaved.since(typeof p.at === 'number' ? p.at : 0, settings)) return { scene }
    return {
      scene,
      difficulty: (['easy', 'normal', 'hard'] as const).find((d) => d === p.difficulty),
      optIn: typeof p.optIn === 'boolean' ? p.optIn : undefined,
    }
  },
  set(patch: Picked, store = tab(), settings = browser(), now = Date.now()): void {
    write(store, PICKED, { ...picked.get(store, settings), ...patch, at: now })
  },
}
