import { useEffect, useRef, useState } from 'react'
import { deleteFailure } from '../lib/errors'
import { Icon } from './Icon'

/** Delete button that asks once, in place, and says there why it failed. `what` names the thing for screen readers;
 *  a new `actionsDone` (the screen's count of actions that worked) clears an old failure message. */
export function ConfirmDelete({ what, actionsDone, onDelete }: { what: string; actionsDone: number; onDelete(): Promise<void> }) {
  const [step, setStep] = useState<'idle' | 'ask' | 'busy'>('idle')
  const [failed, setFailed] = useState<string | null>(null)
  const opener = useRef<HTMLButtonElement>(null)
  const cancel = useRef<HTMLButtonElement>(null)
  const asked = useRef(false)
  useEffect(() => {
    if (step === 'ask' && !asked.current) cancel.current?.focus()
    if (step === 'idle' && asked.current) opener.current?.focus()
    asked.current = step !== 'idle'
  }, [step])
  useEffect(() => setFailed(null), [actionsDone])

  if (step === 'idle')
    return (
      <>
        <button
          ref={opener}
          type="button"
          className="btn btn-ghost btn-delete"
          onClick={() => {
            setFailed(null)
            setStep('ask')
          }}
          aria-label={`${what} 삭제`}
        >
          <Icon name="trash" size={16} /> 삭제
        </button>
        {failed && (
          <p className="error-text delete-error" role="alert">
            {failed}
          </p>
        )}
      </>
    )
  return (
    <span className="confirm-delete" role="group" aria-label={`${what}을(를) 삭제할까요?`}>
      <button
        type="button"
        className="btn btn-danger"
        disabled={step === 'busy'}
        onClick={() => {
          setStep('busy')
          // On success the parent removes this row; on failure the button comes back with the reason beside it.
          onDelete()
            .catch((e: unknown) => setFailed(deleteFailure(e)))
            .finally(() => setStep('idle'))
        }}
      >
        {step === 'busy' ? '삭제하는 중' : '삭제할게요'}
      </button>
      <button ref={cancel} type="button" className="btn btn-ghost" disabled={step === 'busy'} onClick={() => setStep('idle')}>
        취소
      </button>
    </span>
  )
}
