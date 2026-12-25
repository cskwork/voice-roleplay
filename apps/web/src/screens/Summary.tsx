import { useCallback, useEffect, useState } from 'react'
import { Drill } from '../components/Drill'
import { Icon } from '../components/Icon'
import { Badge, FeedbackCard, Notice, PronunciationNote } from '../components/ui'
import { api } from '../lib/api'
import { toApiError } from '../lib/errors'
import { recentSession, settingsSaved, UNSAVED_TTL_MS } from '../lib/tabStore'
import { useApp, useVoiceId } from '../state'

export function Summary() {
  const app = useApp()
  const { setLastSession } = app
  const [recent] = useState(() => recentSession.get())
  const kept = app.lastSession
  // The page was reloaded, or a newer conversation was left without opening its summary: ask the gateway for it.
  const last = kept && (!recent || recent.sessionId === kept.sessionId) ? kept : null
  const sc = app.scenario((last ?? recent)?.scenarioId)
  const voiceId = useVoiceId(sc)
  const [drillId, setDrillId] = useState<string | null>(null)
  const [now, setNow] = useState(Date.now())
  const [gone, setGone] = useState(!last && !recent)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)

  const load = useCallback(async () => {
    if (!recent) return
    setLoading(true)
    setLoadError(null)
    try {
      const { summary, said } = await api.endedSession(recent.sessionId)
      setLastSession({ ...recent, said, summary, error: null, historyOptIn: recent.opts.endsWith(':1') })
    } catch (e) {
      const error = toApiError(e)
      if (error.code === 'NOT_FOUND') setGone(true)
      else setLoadError(error.messageKo)
    } finally {
      setLoading(false)
    }
  }, [recent, setLastSession])
  const missing = !last && !!recent
  useEffect(() => {
    if (missing) void load()
  }, [missing, load])

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30000)
    return () => clearInterval(t)
  }, [])

  // Unsaved summaries disappear after 15 minutes (PRD §16).
  const expired = !!last && !last.historyOptIn && now - last.endedAt > UNSAVED_TTL_MS
  useEffect(() => {
    if (expired) setLastSession(null)
  }, [expired, setLastSession])
  const over = gone || expired
  useEffect(() => {
    if (over) recentSession.clear()
  }, [over])

  if (over || !last || !sc) {
    const waiting = !over && !loadError && (missing || loading || app.scenariosLoading)
    return (
      <main className="page narrow summary-page" aria-labelledby="sum-title">
        <section className="card empty-state">
          <h1 id="sum-title">{waiting ? '대화 요약을 불러오고 있어요' : loadError ? '요약을 불러오지 못했어요' : '볼 수 있는 요약이 없어요'}</h1>
          <p className="muted" role="status">{waiting ? '잠깐만 기다려 주세요.' : loadError ?? '저장하지 않은 요약은 대화가 끝나고 15분 동안만 볼 수 있어요. 기록 저장을 켠 대화는 복습 화면에 남아 있어요.'}</p>
          {!waiting && (
            <div className="row">
              {loadError && <button type="button" className="btn btn-primary" onClick={() => void load()}><Icon name="replay" /> 다시 불러오기</button>}
              <a className={loadError ? 'btn' : 'btn btn-primary'} href="#/more">상황 골라 대화하기</a>
              {!loadError && <a className="btn" href="#/review">복습 보기</a>}
            </div>
          )}
        </section>
      </main>
    )
  }

  // What is practised from here goes on as this talk did, unless Settings were saved after it ended.
  const follow = settingsSaved.since(last.endedAt)
  const saveNext = follow ? app.settings.history_opt_in : last.historyOptIn
  const nextOpts = follow ? `${app.settings.difficulty}:${saveNext ? 1 : 0}` : last.opts
  const goals = last.summary?.goals ?? []
  const items = (last.summary?.improvements ?? []).slice(0, 3)
  const until = new Date(last.endedAt + UNSAVED_TTL_MS).toLocaleTimeString('ko-KR', { hour: 'numeric', minute: '2-digit' })

  return (
    <main className="page narrow summary-page" aria-labelledby="sum-title">
      <header className="page-head">
        <h1 id="sum-title">{items.length > 0 ? '수고했어요! 다음엔 이렇게 말해 보세요' : '수고했어요!'}</h1>
        <p className="page-meta">
          <Badge tone="brand">대화 요약</Badge> <Badge>{sc.title_ko}</Badge>
        </p>
        <p className="muted small">{last.historyOptIn ? '이 요약은 복습 화면에 저장했어요.' : `저장하지 않은 요약이라 ${until}까지만 볼 수 있어요. 새로 고쳐도 그때까지는 남아 있어요.`}</p>
      </header>

      {last.error && (
        <Notice tone="danger" icon="alert">
          {last.error} <button type="button" className="link" disabled={loading} onClick={() => void load()}>다시 불러오기</button>
        </Notice>
      )}

      <section className="summary-tips" aria-label="표현 제안">
        {items.length === 0 && !last.error && (
          <Notice tone={last.summary?.status === 'ok' ? 'info' : 'warn'}>
            {last.summary?.status === 'held'
              ? '이번 대화에서 인식된 내 말이 없어 표현 제안을 만들지 않았어요.'
              : last.summary?.status === 'unavailable'
                ? '대화 모델을 쓸 수 없어 이번에는 표현 제안을 만들지 못했어요. 대화 기록은 그대로예요.'
                : '이번 대화에서 따로 고칠 점을 찾지 못했어요.'}
          </Notice>
        )}
        {items.map((f) => (
          <FeedbackCard
            key={f.feedback_id}
            f={f}
            action={
              f.suggestion ? (
                drillId === f.feedback_id ? (
                  <Drill target={f.suggestion} before={f.evidence_quote} scenarioId={sc.scenario_id} voiceId={voiceId} historyOptIn={saveNext} />
                ) : (
                  <button type="button" className="btn btn-soft" onClick={() => setDrillId(f.feedback_id)}>
                    <Icon name="mic" /> 다시 말하기
                  </button>
                )
              ) : null
            }
          />
        ))}
      </section>

      <div className="summary-record">
        {last.said.length > 0 && (
          <section className="card" aria-labelledby="said-h">
            <h2 id="said-h">내가 한 말</h2>
            <ol className="said">
              {last.said.map((line, i) => (
                <li key={i} lang="en">
                  {line.text}
                </li>
              ))}
            </ol>
            <p className="muted small">{last.said.every((line) => line.typed) ? '내가 글로 쓴 문장이에요.' : last.said.some((line) => line.typed) ? '음성 인식이 받아쓴 문장과 내가 글로 쓴 문장이에요.' : '음성 인식이 받아쓴 문장이에요.'}</p>
          </section>
        )}

        <section className="card" aria-labelledby="g-h">
          <h2 id="g-h">대화 목표</h2>
          <ol className="goals">
            {sc.goals.map((g) => {
              const done = goals.some((x) => x.goal_id === g.goal_id && x.status === 'done')
              return (
                <li key={g.goal_id} className={done ? 'done' : ''}>
                  <span className="goal-mark">
                    <Icon name={done ? 'check' : 'circle'} size={18} />
                  </span>
                  <span>
                    {g.ko} <Badge tone={done ? 'ok' : 'neutral'}>{done ? '달성' : '아직 확인 안 됨'}</Badge>
                  </span>
                </li>
              )
            })}
          </ol>
        </section>
      </div>
      <PronunciationNote />

      <div className="page-actions">
        <a className="btn btn-primary" href={`#/talk/${encodeURIComponent(sc.scenario_id)}/${encodeURIComponent(nextOpts)}`}>
          같은 상황 다시 하기
        </a>
        <a className="btn" href={`#/practice/${encodeURIComponent(sc.scenario_id)}/${encodeURIComponent(nextOpts)}`}>
          녹음형으로 연습하기
        </a>
        <a className="btn btn-ghost" href="#/more">
          다른 상황 고르기
        </a>
      </div>
    </main>
  )
}
