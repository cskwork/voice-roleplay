import { useEffect, useRef, useState } from 'react'
import { toApiError } from '../lib/errors'
import { firstLetterCue, REVIEW_BOXES, type Grade, type ReviewRun } from '../lib/review'
import type { ReviewItem } from '../lib/types'
import { useApp, useVoiceId } from '../state'
import { Drill } from './Drill'
import { Icon } from './Icon'
import { ModelAudio } from './ModelAudio'

/** Recall first: say the sentence from its first letters, then check it, then decide when to see it again. */
export function ReviewDeck({ run, onGrade }: { run: ReviewRun; onGrade(item: ReviewItem, grade: Grade): Promise<void> }) {
  const [turn, setTurn] = useState(0)
  const item = run.queue[0]
  if (!item) return null
  return (
    <section className="review-deck" aria-labelledby="deck-h">
      <header className="review-deck-head">
        <h2 id="deck-h">지금 복습할 표현</h2>
        <p className="muted small">
          {run.total}개 중 {run.done}개 완료
        </p>
      </header>
      <div className="review-progress" role="progressbar" aria-label="복습 진행" aria-valuemin={0} aria-valuemax={run.total} aria-valuenow={run.done}>
        <span style={{ transform: `scaleX(${run.total ? run.done / run.total : 0})` }} />
      </div>
      {/* A new key per card: the same expression can come back as the only one left. */}
      <RecallCard
        key={`${item.item_id}:${turn}`}
        item={item}
        focusOnMount={turn > 0}
        onGrade={async (grade) => {
          await onGrade(item, grade)
          setTurn((n) => n + 1)
        }}
      />
    </section>
  )
}

function RecallCard({ item, focusOnMount, onGrade }: { item: ReviewItem; focusOnMount: boolean; onGrade(grade: Grade): Promise<void> }) {
  const { health } = useApp()
  const voiceId = useVoiceId()
  const [revealed, setRevealed] = useState(false)
  const [recording, setRecording] = useState(false)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState<string | null>(null)
  const graded = useRef(false)
  const cue = useRef<HTMLParagraphElement>(null)
  const answer = useRef<HTMLParagraphElement>(null)

  useEffect(() => {
    if (focusOnMount) cue.current?.focus()
  }, [focusOnMount])
  useEffect(() => {
    if (revealed) answer.current?.focus()
  }, [revealed])

  const grade = async (g: Grade) => {
    if (graded.current) return // a double click must not move the expression two boxes
    graded.current = true
    setBusy(true)
    setFailed(null)
    try {
      await onGrade(g)
    } catch (e) {
      graded.current = false
      setBusy(false) // the card stays for another try
      setFailed(toApiError(e).messageKo)
    }
  }

  const masked = firstLetterCue(item.text_en)
  return (
    <div className="recall">
      {revealed ? (
        <p ref={answer} tabIndex={-1} className="recall-line" lang="en">
          {item.text_en}
        </p>
      ) : (
        <p ref={cue} tabIndex={-1} className="recall-line is-masked">
          <span aria-hidden="true" lang="en">
            {masked}
          </span>
          <span className="sr-only">
            {masked.split(' ').length}단어 문장이에요. 첫 글자는 <span lang="en">{(masked.match(/[\p{L}\p{N}]/gu) ?? []).join(', ')}</span>
          </span>
        </p>
      )}
      {item.text_ko && <p className="recall-note">{item.text_ko}</p>}

      {!revealed ? (
        <div className="recall-actions">
          <button type="button" className="btn btn-primary btn-lg" onClick={() => setRevealed(true)}>
            말해 봤어요, 문장 보기
          </button>
          <p className="muted small">첫 글자를 보고 문장을 떠올려 소리 내어 말해 보세요.</p>
        </div>
      ) : (
        <>
          <ModelAudio voiceId={voiceId} source={{ text: item.text_en }} ttsReady={health?.components.tts?.ready ?? false} />
          {recording ? (
            <Drill target={item.text_en} voiceId={voiceId} historyOptIn hideTarget />
          ) : (
            <button type="button" className="btn btn-ghost" onClick={() => setRecording(true)}>
              <Icon name="mic" size={18} /> 녹음해서 맞춰 보기
            </button>
          )}
          <div className="recall-actions" role="group" aria-label="얼마나 떠올랐나요?">
            <button type="button" className="btn btn-lg" disabled={busy} onClick={() => void grade('again')}>
              <Icon name="replay" size={18} /> 다시 볼래요
            </button>
            <button type="button" className="btn btn-primary btn-lg" disabled={busy} onClick={() => void grade('good')}>
              <Icon name="check" size={18} /> 잘 말했어요
            </button>
            <p className="muted small">{item.box < REVIEW_BOXES ? '잘 말한 표현은 다음에 더 긴 간격을 두고 다시 나와요.' : '가장 긴 간격에 있는 표현이에요. 14일 뒤에 다시 나와요.'}</p>
            {failed && (
              <p className="error-text" role="alert">
                복습 결과를 저장하지 못했어요. {failed}
              </p>
            )}
          </div>
        </>
      )}
    </div>
  )
}
