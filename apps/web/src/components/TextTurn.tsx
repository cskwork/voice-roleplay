import { useEffect, useRef } from 'react'
import { MAX_TYPED_CHARS } from '../session/realtimeSession'
import { Icon } from './Icon'

/** Typed turn for a live conversation. The screen owns the draft, so switching to the mic and back keeps it. */
export function TextTurn({ text, onText, sending, disabledReason, onSend }: { text: string; onText(text: string): void; sending: boolean; disabledReason: string | null; onSend(text: string): boolean }) {
  const input = useRef<HTMLInputElement>(null)

  useEffect(() => input.current?.focus(), [])

  const blocked = disabledReason !== null || sending
  return (
    <form
      className="text-turn"
      onSubmit={(e) => {
        e.preventDefault()
        if (!blocked) onSend(text)
      }}
    >
      <label className="sr-only" htmlFor="text-turn">
        영어로 쓰기
      </label>
      <input
        id="text-turn"
        ref={input}
        type="text"
        lang="en"
        value={text}
        maxLength={MAX_TYPED_CHARS}
        readOnly={sending}
        placeholder="영어로 써 보세요"
        autoComplete="off"
        autoCapitalize="sentences"
        enterKeyHint="send"
        aria-describedby="text-turn-help"
        onChange={(e) => onText(e.target.value)}
      />
      <button type="submit" className="btn btn-soft" disabled={blocked || !text.trim()}>
        <Icon name="send" /> {sending ? '보내는 중' : '보내기'}
      </button>
      <p id="text-turn-help" className="text-turn-help small muted" role={disabledReason ? 'status' : undefined}>
        {disabledReason ?? (text.length > MAX_TYPED_CHARS - 80 ? `${text.length}/${MAX_TYPED_CHARS}자` : '보내기 전에 한 번 소리 내어 읽어 보면 더 좋아요.')}
      </p>
    </form>
  )
}
