import { replayHref, type HistoryEntry } from '../lib/history'
import { ConfirmDelete } from './ConfirmDelete'
import { Icon } from './Icon'

const TYPE_LABEL: Record<string, string> = { reading: '문장 읽기', shadowing: '따라 말하기', free_answer: '자유 답변', roleplay_turn: '턴제 역할극 녹음', drill: '다시 말하기' }

const when = new Intl.DateTimeFormat('ko-KR', { month: 'long', day: 'numeric', weekday: 'short', hour: 'numeric', minute: '2-digit' })

/** One stored conversation or attempt: a line in the list, the whole script when opened. */
export function HistoryRow({ entry, title, partner, actionsDone, onDelete }: { entry: HistoryEntry; title: string | null; partner: string; actionsDone: number; onDelete(): Promise<void> }) {
  const type = entry.kind === 'session' ? (entry.mode === 'turn_based' ? '턴제 역할극 대화' : '상황별 대화') : (TYPE_LABEL[entry.exercise_type ?? ''] ?? '녹음 연습')
  const name = title ?? type
  const mine = entry.lines.filter((l) => l.who === 'me').length
  const facts = [title ? type : null, entry.kind === 'session' ? `내가 한 말 ${mine}번` : null, entry.goals ? `목표 ${entry.goals.done}/${entry.goals.total}` : null, entry.feedback.length ? `제안 ${entry.feedback.length}개` : null]
  return (
    <li>
      <details className="history-item">
        <summary>
          <span className="history-name">
            <strong>{name}</strong>
            <span className="muted small">{facts.filter(Boolean).join(' · ')}</span>
          </span>
          <time className="muted small" dateTime={new Date(entry.created_at * 1000).toISOString()}>
            {when.format(entry.created_at * 1000)}
          </time>
          <Icon name="chevronDown" size={18} />
        </summary>
        <div className="history-body">
          {entry.lines.length === 0 && <p className="muted small">받아쓴 말이 없는 연습이에요.</p>}
          <ol className="script" aria-label="대화 내용">
            {entry.lines.map((l, i) => (
              <li key={i} className={l.who}>
                <span className="script-who">{l.who === 'me' ? '나' : partner}</span>
                <p lang="en">{l.text}</p>
              </li>
            ))}
          </ol>
          {entry.feedback.length > 0 && (
            <section aria-label="개선 제안" className="history-feedback">
              <h3>이렇게 말하면 더 자연스러워요</h3>
              <ul>
                {entry.feedback.map((f) => (
                  <li key={f.feedback_id}>
                    {f.evidence_quote && (
                      <p className="muted" lang="en">
                        {f.evidence_quote}
                      </p>
                    )}
                    {f.suggestion && (
                      <p className="history-suggestion" lang="en">
                        {f.suggestion}
                      </p>
                    )}
                    {f.explanation_ko && <p className="small">{f.explanation_ko}</p>}
                  </li>
                ))}
              </ul>
            </section>
          )}
          <div className="history-actions">
            {entry.kind === 'session' && entry.scenario_id && title && (
              <a className="btn" href={replayHref(entry)}>
                <Icon name="replay" size={18} /> 같은 상황 다시 하기
              </a>
            )}
            <ConfirmDelete what={`${name} 기록`} actionsDone={actionsDone} onDelete={onDelete} />
          </div>
        </div>
      </details>
    </li>
  )
}
