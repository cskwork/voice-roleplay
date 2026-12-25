import { recentSession } from '../lib/tabStore'
import { useApp } from '../state'
import { Icon } from './Icon'

/** Way back to the summary of the conversation that just ended, for as long as the gateway keeps it. */
export function RecentSummary({ unsavedOnly = false }: { unsavedOnly?: boolean }) {
  const { scenario } = useApp()
  const recent = recentSession.get()
  const sc = scenario(recent?.scenarioId)
  const saved = recent?.opts.endsWith(':1')
  if (!recent || !sc || (unsavedOnly && saved)) return null
  const until = new Date(recent.endedAt + 15 * 60 * 1000).toLocaleTimeString('ko-KR', { hour: 'numeric', minute: '2-digit' })
  return (
    <a className="recent-summary" href="#/summary">
      <Icon name="replay" size={20} />
      <span>
        <strong>방금 한 ‘{sc.title_ko}’ 요약 보기</strong>
        <span className="muted small block">{saved ? '복습 화면에도 저장했어요.' : `저장하지 않은 대화예요. ${until}까지 볼 수 있어요.`}</span>
      </span>
      <Icon name="arrowRight" size={18} />
    </a>
  )
}
