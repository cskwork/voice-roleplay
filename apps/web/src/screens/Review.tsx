import { useCallback, useEffect, useRef, useState } from 'react'
import { ConfirmDelete } from '../components/ConfirmDelete'
import { HistoryRow } from '../components/HistoryRow'
import { Icon } from '../components/Icon'
import { RecentSummary } from '../components/RecentSummary'
import { ReviewDeck } from '../components/ReviewDeck'
import { Notice } from '../components/ui'
import { api } from '../lib/api'
import { toApiError } from '../lib/errors'
import type { HistoryEntry } from '../lib/history'
import { dropFromRun, dueWhen, firstLetterCue, gradeFront, REVIEW_BOXES, startRun, type Grade, type ReviewRun } from '../lib/review'
import type { ReviewItem } from '../lib/types'
import { useApp } from '../state'

const SAVED_PREVIEW = 6

export function Review() {
  const [run, setRun] = useState<ReviewRun | null>(null)
  const [saved, setSaved] = useState<ReviewItem[]>([])
  const [history, setHistory] = useState<HistoryEntry[]>([])
  const [error, setError] = useState<string | null>(null)
  const [actionsDone, setActionsDone] = useState(0)

  const load = useCallback(async () => {
    setError(null)
    try {
      const [items, entries] = await Promise.all([api.reviewItems(), api.history()])
      setSaved(items)
      setHistory(entries)
      setRun(startRun(items, Date.now()))
    } catch (e) {
      setError(toApiError(e).messageKo)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  // The card that held the focus is gone after the last grade: move it to what replaced the deck.
  const justGraded = useRef(false)
  useEffect(() => {
    if (justGraded.current && run?.queue.length === 0) document.getElementById('rest-h')?.focus()
    justGraded.current = false
  }, [run])

  // These reject when the request fails: the control that started the action says why, right where the learner is.
  const grade = async (item: ReviewItem, result: Grade) => {
    const next = await api.gradeReview(item.item_id, result)
    justGraded.current = true
    setActionsDone((n) => n + 1)
    setRun((r) => r && gradeFront(r, result))
    setSaved((items) => items.map((i) => (i.item_id === item.item_id ? { ...i, ...next } : i)).sort((a, b) => a.due_at - b.due_at))
  }

  const removeExpression = async (item: ReviewItem) => {
    await api.deleteReview(item.item_id)
    setActionsDone((n) => n + 1)
    setSaved((items) => items.filter((i) => i.item_id !== item.item_id))
    setRun((r) => r && dropFromRun(r, item.item_id))
    document.getElementById('saved-h')?.focus()
  }

  const removeEntry = async (entry: HistoryEntry) => {
    await api.deleteHistoryEntry(entry)
    setActionsDone((n) => n + 1)
    setHistory((entries) => entries.filter((e) => e.id !== entry.id))
    document.getElementById('h-h')?.focus()
  }

  return (
    <main className="page review-page" aria-labelledby="rv-title">
      <header className="page-head">
        <h1 id="rv-title">복습</h1>
        <p className="lead">저장한 표현을 떠올려 말하고, 지난 대화를 다시 읽어 봐요.</p>
      </header>

      <RecentSummary unsavedOnly />
      {error && (
        <Notice tone="danger" icon="alert">
          {error}{' '}
          <button type="button" className="link" onClick={() => void load()}>
            다시 불러오기
          </button>
        </Notice>
      )}
      {!run && !error && <Notice>저장한 표현과 기록을 불러오는 중이에요…</Notice>}
      {run && saved.length === 0 && history.length === 0 && <EmptyReview finished={run.done} />}
      {run && (saved.length > 0 || history.length > 0) && (
        <>
          <div className="review-top">
            {run.queue.length > 0 ? <ReviewDeck run={run} onGrade={grade} /> : <NothingDue done={run.done} next={saved[0]} />}
            {saved.length > 0 && <SavedList items={saved} toRecall={new Set(run.queue.map((i) => i.item_id))} actionsDone={actionsDone} onRemove={removeExpression} />}
          </div>
          {history.length > 0 && <HistoryList entries={history} actionsDone={actionsDone} onRemove={removeEntry} />}
        </>
      )}
    </main>
  )
}

function NothingDue({ done, next }: { done: number; next: ReviewItem | undefined }) {
  return (
    <section className="review-deck review-rest" aria-labelledby="rest-h" role="status">
      <span className="review-rest-mark" aria-hidden="true">
        <Icon name="check" size={26} />
      </span>
      <h2 id="rest-h" tabIndex={-1}>{done > 0 ? `표현 ${done}개를 다시 말했어요` : '지금 복습할 표현은 없어요'}</h2>
      <p className="muted">
        {next ? `다음 표현은 ${dueWhen(next, Date.now()) ?? '지금'} 다시 나와요.` : '대화를 마치고 받은 개선 제안이 여기에 모여요.'}
      </p>
      <a className="btn btn-primary" href="#/more">
        새로 연습하기
      </a>
    </section>
  )
}

/** Expressions still waiting in the run show only their first letters: the list must not give the answers away. */
function SavedList({ items, toRecall, actionsDone, onRemove }: { items: ReviewItem[]; toRecall: Set<string>; actionsDone: number; onRemove(item: ReviewItem): Promise<void> }) {
  const [all, setAll] = useState(false)
  const now = Date.now()
  const shown = all ? items : items.slice(0, SAVED_PREVIEW)
  return (
    <section className="saved" aria-labelledby="saved-h">
      <h2 id="saved-h" tabIndex={-1}>저장한 표현 {items.length}개</h2>
      <ul>
        {shown.map((item) => (
          <li key={item.item_id}>
            {toRecall.has(item.item_id) ? (
              <>
                <p className="is-masked">
                  <span aria-hidden="true">{firstLetterCue(item.text_en)}</span>
                  <span className="sr-only">아직 떠올려 보지 않은 표현</span>
                </p>
                {item.text_ko && <p className="saved-note">{item.text_ko}</p>}
              </>
            ) : (
              <p lang="en">{item.text_en}</p>
            )}
            <div className="saved-meta">
              <span className="box-steps" role="img" aria-label={`${REVIEW_BOXES}단계 중 ${item.box}단계`}>
                {Array.from({ length: REVIEW_BOXES }, (_, i) => (
                  <i key={i} className={i < item.box ? 'on' : ''} />
                ))}
              </span>
              <span className="muted small">{dueWhen(item, now)?.concat(' 복습') ?? '지금 복습할 차례'}</span>
              <ConfirmDelete what={toRecall.has(item.item_id) ? '아직 떠올려 보지 않은 표현' : item.text_en} actionsDone={actionsDone} onDelete={() => onRemove(item)} />
            </div>
          </li>
        ))}
      </ul>
      {items.length > SAVED_PREVIEW && (
        <button type="button" className="btn btn-ghost" aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? '접기' : `${items.length - SAVED_PREVIEW}개 더 보기`}
        </button>
      )}
    </section>
  )
}

function HistoryList({ entries, actionsDone, onRemove }: { entries: HistoryEntry[]; actionsDone: number; onRemove(e: HistoryEntry): Promise<void> }) {
  const { scenario } = useApp()
  const [exporting, setExporting] = useState(false)
  const [failed, setFailed] = useState<string | null>(null)
  useEffect(() => setFailed(null), [actionsDone])
  const download = async (format: 'markdown' | 'json') => {
    setExporting(true)
    setFailed(null)
    try {
      const url = URL.createObjectURL(await api.exportHistory(format))
      const a = document.createElement('a')
      a.href = url
      a.download = `speaking-history-${new Date().toLocaleDateString('sv-SE')}.${format === 'json' ? 'json' : 'md'}`
      a.click()
      setTimeout(() => URL.revokeObjectURL(url), 10_000)
    } catch (e) {
      setFailed(toApiError(e).messageKo)
    } finally {
      setExporting(false)
    }
  }
  return (
    <section aria-labelledby="h-h" className="review-history">
      <div className="card-head">
        <h2 id="h-h" tabIndex={-1}>지난 연습 {entries.length}개</h2>
        <div className="row" role="group" aria-label="기록 내려받기">
          <button type="button" className="btn btn-ghost" disabled={exporting} onClick={() => void download('markdown')}>
            <Icon name="download" size={16} /> 문서로 받기 (.md)
          </button>
          <button type="button" className="btn btn-ghost" disabled={exporting} onClick={() => void download('json')}>
            <Icon name="download" size={16} /> 데이터로 받기 (.json)
          </button>
        </div>
      </div>
      {failed && (
        <Notice tone="danger" icon="alert">
          기록을 내려받지 못했어요. {failed}
        </Notice>
      )}
      <ul className="history">
        {entries.map((e) => {
          const sc = scenario(e.scenario_id)
          return <HistoryRow key={`${e.kind}:${e.id}`} entry={e} title={sc?.title_ko ?? null} partner={sc?.ai_role_ko ?? 'AI'} actionsDone={actionsDone} onDelete={() => onRemove(e)} />
        })}
      </ul>
      <p className="muted small">음성은 저장하지 않아 다시 들을 수 없어요. 기록을 지워도 저장한 표현은 남아요.</p>
    </section>
  )
}

function EmptyReview({ finished }: { finished: number }) {
  const { settings, health, saveSettings } = useApp()
  const [error, setError] = useState<string | null>(null)
  if (health?.shared)
    return (
      <section className="card empty-state" aria-labelledby="empty-h">
        <h2 id="empty-h">이 서버에서는 복습을 쓸 수 없어요</h2>
        <p className="muted">여럿이 함께 쓰는 서버라 연습 기록과 표현을 저장하지 않아요. 대화 요약은 연습이 끝난 뒤 15분 동안 볼 수 있어요.</p>
        <a className="btn btn-primary" href="#/more">
          연습하러 가기
        </a>
      </section>
    )
  return (
    <section className="card empty-state" aria-labelledby="empty-h">
      <h2 id="empty-h">{finished > 0 ? '저장한 표현을 모두 지웠어요' : '아직 복습할 표현이 없어요'}</h2>
      <p className="muted">
        {settings.history_opt_in
          ? '기록 저장이 켜져 있어요. 지금부터 하는 상황별 대화나 녹음 연습을 마치면 개선 제안과 대화 내용이 여기에 모여요.'
          : '기록 저장을 켜고 상황별 대화나 녹음 연습을 하면, 개선 제안과 대화 내용이 여기에 모여요. 이미 마친 대화는 들어가지 않아요. 글만 이 컴퓨터에 저장하고 음성은 저장하지 않아요. 햄찌와의 통화는 저장하지 않아요.'}
      </p>
      <div className="row">
        <a className={settings.history_opt_in ? 'btn btn-primary' : 'btn'} href="#/more">
          연습하러 가기
        </a>
        {!settings.history_opt_in && (
          <button type="button" className="btn btn-primary" onClick={() => void saveSettings({ history_opt_in: true }).catch((e: unknown) => setError(toApiError(e).messageKo))}>
            기록 저장 켜기
          </button>
        )}
      </div>
      {error && <Notice tone="danger" icon="alert">{error}</Notice>}
    </section>
  )
}
