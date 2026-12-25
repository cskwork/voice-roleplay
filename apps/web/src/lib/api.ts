import { withPrefix } from './base'
import { ApiError, messageFor } from './errors'
import { historyEntries, type HistoryEntry } from './history'
import { listOf, obj } from './json'
import { settingsSaved } from './tabStore'
import type {
  AttemptResult,
  CallInfo,
  CallPlan,
  Difficulty,
  ExerciseType,
  Feedback,
  GoalState,
  Health,
  Job,
  PronunciationGuide,
  PronunciationStatusTop,
  ReviewItem,
  Scenario,
  SessionSummary,
  Settings,
} from './types'

let csrfToken: string | null = null
let bootstrapping: Promise<string> | null = null

async function readError(res: Response): Promise<ApiError> {
  try {
    const body = (await res.json()) as { error?: { code?: string; message_ko?: string } }
    const code = body.error?.code ?? `HTTP_${res.status}`
    return new ApiError(code, messageFor(code, body.error?.message_ko), res.status)
  } catch {
    // No JSON envelope: a proxy/gateway that is down (502/503/504) or an unexpected server error.
    const code = res.status >= 502 && res.status <= 504 ? 'NETWORK' : `HTTP_${res.status}`
    return new ApiError(code, messageFor(code), res.status)
  }
}

async function send(input: string, init: RequestInit = {}): Promise<Response> {
  try {
    return await fetch(withPrefix(input), { credentials: 'same-origin', ...init })
  } catch {
    throw new ApiError('NETWORK', messageFor('NETWORK'))
  }
}

/** Fetches the CSRF token. `GET /` normally set the vr_sid cookie already; the dev server needs a nudge. */
export function bootstrap(force = false): Promise<string> {
  if (csrfToken && !force) return Promise.resolve(csrfToken)
  bootstrapping ??= (async () => {
    let res = await send('/api/bootstrap')
    if (res.status === 401 && import.meta.env.DEV) {
      await send('/__vr_init')
      res = await send('/api/bootstrap')
    }
    if (!res.ok) throw await readError(res)
    const body = (await res.json()) as { csrf_token: string }
    csrfToken = body.csrf_token
    return csrfToken
  })().finally(() => {
    bootstrapping = null
  })
  return bootstrapping
}

async function request(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<Response> {
  const build = async (): Promise<RequestInit> => {
    const h: Record<string, string> = { ...headers }
    if (method !== 'GET') h['X-VR-CSRF'] = await bootstrap()
    let payload: BodyInit | undefined
    if (body instanceof ArrayBuffer || body instanceof Blob) {
      payload = body
    } else if (body !== undefined) {
      h['Content-Type'] = 'application/json'
      payload = JSON.stringify(body)
    }
    return { method, headers: h, body: payload }
  }
  let res = await send(path, await build())
  if (res.status === 403 && method !== 'GET') {
    const err = await readError(res.clone())
    if (err.code === 'CSRF_INVALID') {
      // Gateway restarted and rotated the token: refresh once.
      await bootstrap(true)
      res = await send(path, await build())
    }
  }
  if (!res.ok) throw await readError(res)
  return res
}

async function json<T>(method: string, path: string, body?: unknown, headers?: Record<string, string>): Promise<T> {
  const res = await request(method, path, body, headers)
  if (res.status === 204) return undefined as T
  return (await res.json()) as T
}

export const api = {
  health: async () => normalizeHealth(await json<unknown>('GET', '/api/health')),
  scenarios: async () => listOf<Scenario>(await json<unknown>('GET', '/api/scenarios'), 'scenarios'),
  /** Character video calls (PROTOCOL §13); empty when the gateway offers none. */
  calls: async () => listOf<CallInfo>(await json<unknown>('GET', '/api/scenarios'), 'calls'),
  settings: () => json<Settings>('GET', '/api/settings'),
  saveSettings: async (s: Partial<Settings>) => {
    const saved = await json<Settings>('PUT', '/api/settings', s)
    settingsSaved.mark(s)
    return saved
  },

  createSession: (body: { mode: 'realtime' | 'turn_based'; scenario_id: string; difficulty: Difficulty; history_opt_in: boolean; feedback_policy: 'session_end' }) =>
    json<{ session_id: string }>('POST', '/api/sessions', body),
  createCall: (callId: string, difficulty: Difficulty) =>
    json<{ session_id: string; scenario: { title_ko: string; title_en: string; call: CallPlan } }>('POST', '/api/sessions', {
      mode: 'realtime',
      call: true,
      scenario_id: callId,
      difficulty,
      history_opt_in: false,
    }),
  /** Korean meaning of one word of a line said in a call; null = none found. */
  wordGloss: async (sessionId: string, word: string, turnId: string) =>
    (await json<{ ko: string | null }>('POST', `/api/sessions/${encodeURIComponent(sessionId)}/word-gloss`, { word, turn_id: turnId })).ko,
  endSession: async (id: string): Promise<SessionSummary> =>
    normalizeSummary(await json<unknown>('POST', `/api/sessions/${encodeURIComponent(id)}/end`, {})),
  /** A conversation that already ended: its summary and what the learner said, for as long as the gateway keeps them. */
  endedSession: async (id: string) => normalizeEnded(await json<unknown>('POST', `/api/sessions/${encodeURIComponent(id)}/end`, {})),
  /**
   * The same end request while the page is unloading: `keepalive` lets it outlive the page, and unlike
   * `sendBeacon` it can carry the CSRF header the gateway requires (the cookie and Origin go with it).
   * Without a token yet there is nothing to authenticate with; the gateway then ends the session itself
   * when something new starts.
   */
  endSessionOnUnload: (id: string): void => {
    if (!csrfToken) return
    fetch(withPrefix(`/api/sessions/${encodeURIComponent(id)}/end`), {
      method: 'POST',
      keepalive: true,
      credentials: 'same-origin',
      headers: { 'X-VR-CSRF': csrfToken, 'Content-Type': 'application/json' },
      body: '{}',
    }).catch(() => {})
  },

  createAttempt: (body: {
    exercise_type: ExerciseType
    /** Required except for drill (a saved review expression may have no scenario). */
    scenario_id?: string
    history_opt_in: boolean
    text_id?: string
    exercise_id?: string
    session_id?: string
    /** drill only: the English sentence to say again (≤ 400 chars); handled like reading, never sent to ASR. */
    target_text?: string
  }) => json<{ attempt_id: string; attempt_index?: number }>('POST', '/api/attempts', body),
  uploadAudio: (id: string, wav: ArrayBuffer) =>
    json<unknown>('PUT', `/api/attempts/${encodeURIComponent(id)}/audio`, new Blob([wav], { type: 'audio/wav' })),
  submitAttempt: (id: string, idempotencyKey: string) =>
    json<Job>('POST', `/api/attempts/${encodeURIComponent(id)}/submit`, {}, { 'Idempotency-Key': idempotencyKey }),
  job: (id: string) => json<Job>('GET', `/api/jobs/${encodeURIComponent(id)}`),
  cancelJob: (id: string) => json<Job>('DELETE', `/api/jobs/${encodeURIComponent(id)}`),
  result: (id: string) => json<AttemptResult>('GET', `/api/attempts/${encodeURIComponent(id)}/result`),
  editTranscript: (id: string, text: string) => json<Job>('PATCH', `/api/attempts/${encodeURIComponent(id)}/transcript`, { text }),

  history: async () => historyEntries(await json<unknown>('GET', '/api/history')),
  deleteHistoryEntry: (e: Pick<HistoryEntry, 'kind' | 'id'>) => json<unknown>('DELETE', `/api/history/${e.kind}s/${encodeURIComponent(e.id)}`),
  exportHistory: async (format: 'markdown' | 'json') => (await request('POST', '/api/history/export', { format })).blob(),
  deleteHistory: () => json<unknown>('DELETE', '/api/history'),
  /** Every saved expression, the next one due first. */
  reviewItems: async () => listOf<ReviewItem>(await json<unknown>('GET', '/api/review/items'), 'items'),
  deleteReview: (id: string) => json<unknown>('DELETE', `/api/review/${encodeURIComponent(id)}`),
  gradeReview: (id: string, result: 'again' | 'good') => json<Pick<ReviewItem, 'box' | 'due_at'>>('POST', `/api/review/${encodeURIComponent(id)}/grade`, { result }),
  /** Saves an expression for spaced review; the gateway accepts it only with history opt-in. */
  addReview: (body: { text_en: string; text_ko?: string; source_type: 'attempt'; source_id: string }) => json<unknown>('POST', '/api/review', body),
  pronunciationGuide: () => json<PronunciationGuide>('GET', '/api/pronunciation/guide'),

  cachedTts: async (voiceId: string, textId: string, slow = false) =>
    (await request('GET', `/api/tts/cached?voice_id=${encodeURIComponent(voiceId)}&text_id=${encodeURIComponent(textId)}${slow ? '&slow=true' : ''}`)).arrayBuffer(),
  tts: async (voiceId: string, text: string, speed = 1.0) => (await request('POST', '/api/tts', { voice_id: voiceId, text, speed })).arrayBuffer(),
  /** Same-origin model audio URL returned inside an attempt result. */
  audioUrl: async (url: string) => {
    if (!url.startsWith('/api/')) throw new ApiError('NOT_FOUND', messageFor('NOT_FOUND'))
    return (await request('GET', url)).arrayBuffer()
  },
}

export function normalizeHealth(raw: unknown): Health {
  const b = obj(raw)
  const workers = obj(b.workers)
  const components: Health['components'] = {}
  for (const k of ['asr', 'tts', 'llm', 'vad', 'pron'] as const) {
    const c = obj(workers[k] ?? b[k] ?? obj(b.components)[k])
    if (Object.keys(c).length) components[k] = { ...c, ready: c.ready === true } as Health['components'][typeof k]
  }
  const gw = obj(b.gateway)
  components.gateway = { ready: Object.keys(gw).length ? gw.ready !== false : true }
  const modes = obj(b.modes)
  const mode = (k: string) => {
    const m = obj(modes[k])
    return { ...m, available: m.available === true, reason_ko: (m.reason_ko as string | null | undefined) ?? undefined }
  }
  return {
    ready: (['asr', 'tts', 'llm', 'vad'] as const).every((k) => components[k]?.ready),
    api: b.mode === 'api',
    shared: b.shared === true,
    components,
    modes: { realtime: mode('realtime'), recorded: mode('recorded') },
    benchmark: (b.benchmark as Health['benchmark']) ?? null,
    pronunciation: (['timing_only', 'experimental_banded'] as const).find((s) => s === b.pronunciation_assessment) ?? ('assessment_unavailable' as PronunciationStatusTop),
    engines: normalizeEngines(b.engines),
  }
}

/** Only the known values; anything else means "not reported" (the notice then says the older providers). */
export function normalizeEngines(raw: unknown): Health['engines'] {
  const e = obj(raw)
  const llm = (['claude-cli', 'codex-cli', 'anthropic', 'openrouter'] as const).find((v) => v === e.llm)
  const asr = (['openai', 'local'] as const).find((v) => v === e.asr)
  const tts = (['openrouter', 'deepgram', 'kokoro'] as const).find((v) => v === e.tts)
  return llm && asr && tts ? { llm, asr, tts } : null
}

export function normalizeSummary(raw: unknown): SessionSummary {
  const body = obj(raw)
  const s = body.summary ? obj(body.summary) : body
  const items = Array.isArray(s.items) ? s.items : Array.isArray(s.improvements) ? s.improvements : []
  return {
    improvements: (items as Feedback[]).slice(0, 3),
    goals: Array.isArray(s.goals) ? (s.goals as GoalState[]) : [],
    status: typeof s.status === 'string' ? s.status : 'ok',
    reason: typeof s.reason === 'string' ? s.reason : null,
  }
}

export function normalizeEnded(raw: unknown): { summary: SessionSummary; said: { text: string; typed: boolean }[] } {
  const turns = listOf<Record<string, unknown>>(obj(raw).summary, 'turns')
  return {
    summary: normalizeSummary(raw),
    said: turns.flatMap((t) => (t.role === 'user' && typeof t.text === 'string' && t.text.trim() ? [{ text: t.text.trim(), typed: t.typed === true }] : [])),
  }
}

export function newId(): string {
  return crypto.randomUUID()
}
