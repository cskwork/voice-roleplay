import { useState } from 'react'
import { Icon } from '../components/Icon'
import { RecentSummary } from '../components/RecentSummary'
import { Choice, Notice } from '../components/ui'
import { lessonSteps } from '../lib/lesson'
import { picked, type Picked } from '../lib/tabStore'
import { startOnArrival } from '../lib/talkStart'
import type { Difficulty, Scenario } from '../lib/types'
import { navigate, useApp } from '../state'

export const DIFFICULTY_LABEL: Record<Difficulty, string> = { easy: '쉬움', normal: '보통', hard: '도전' }
export const DIFFICULTY_NOTE: Record<Difficulty, string> = { easy: '짧은 문장, 생각할 시간 길게', normal: '자연스러운 속도', hard: '긴 대화, 빠른 턴' }

const ORDER = ['cafe_order', 'friend_intro', 'snack_choice', 'weekend_plan', 'lost_and_found', 'directions', 'hotel_checkin', 'job_interview']
/** The situation the website and README show comes first. */
export function sceneOrder(scenarios: Scenario[]): Scenario[] {
  const rank = (s: Scenario) => (ORDER.indexOf(s.scenario_id) + ORDER.length + 1) % (ORDER.length + 1)
  return scenarios.toSorted((a, b) => rank(a) - rank(b))
}

/** Situations: pick one, then talk with the AI or say its three expressions, from the same place. */
export function Home() {
  const { health, healthError, scenarios, scenariosError, scenariosLoading, settings } = useApp()
  const [choice, setChoice] = useState<Picked>(() => picked.get())
  const choose = (patch: Picked) => {
    picked.set(patch)
    setChoice((c) => ({ ...c, ...patch }))
  }
  const difficulty = choice.difficulty ?? settings.difficulty
  const optIn = !health?.shared && (choice.optIn ?? settings.history_opt_in)
  const sorted = sceneOrder(scenarios)
  const sc = sorted.find((s) => s.scenario_id === choice.scene) ?? sorted[0]
  const steps = sc ? lessonSteps(sc) : null
  const why = (mode: 'realtime' | 'recorded') => {
    const m = health?.modes[mode]
    return healthError?.messageKo ?? (!health ? '모델 상태를 확인하는 중이에요.' : m?.available ? null : m?.reason_ko ?? '이 연습을 지금 사용할 수 없어요.')
  }
  const noTalk = why('realtime')
  const noRecord = why('recorded')
  const opts = `${difficulty}:${optIn ? 1 : 0}`
  const talk = (mode: 'voice' | 'text') => {
    picked.set({ scene: sc!.scenario_id })
    startOnArrival(sc!.scenario_id, mode)
    navigate('talk', sc!.scenario_id, opts)
  }

  return (
    <main className="page learning-home" aria-labelledby="home-title">
      <header className="page-head">
        <h1 id="home-title">어떤 상황에서 말해 볼까요?</h1>
        <p className="lead">상황을 고르고 AI와 영어로 대화해요. 대화를 마치면 더 자연스러운 표현을 알려 줘요.</p>
      </header>
      <RecentSummary />
      {healthError && <Notice tone="danger" icon="alert">{healthError.messageKo} <a href="#/setup">장비 점검</a></Notice>}
      {scenariosError && <Notice tone="danger" icon="alert">{scenariosError.messageKo}</Notice>}
      {!sc && !scenariosError && <Notice>{scenariosLoading ? '연습할 상황을 불러오는 중이에요…' : '아직 등록된 상황이 없어요. 서버의 상황 목록을 확인해 주세요.'}</Notice>}
      {sc && (
        <div className="home-scenes">
          <ul className="scene-list" aria-label="상황 고르기">
            {sorted.map((s) => (
              <li key={s.scenario_id}>
                <button type="button" aria-pressed={sc === s} onClick={() => choose({ scene: s.scenario_id })}>
                  <strong>{s.title_ko}</strong>
                  <span className="scene-goal">{s.goals[0]?.ko}</span>
                </button>
              </li>
            ))}
          </ul>

          <section className="home-feature" aria-labelledby="featured-title">
            <header>
              <h2 id="featured-title">{sc.title_ko}</h2>
              <p className="muted small" lang="en">{sc.title_en}</p>
              <p className="home-setting">{sc.setting_ko}</p>
            </header>
            <div className="home-start">
              <button type="button" className="btn btn-primary btn-lg" disabled={!!noTalk} aria-describedby="home-start-note" onClick={() => talk('voice')}>
                <Icon name="mic" /> 대화하기
              </button>
              <button type="button" className="btn btn-lg" disabled={!!noRecord || !steps} onClick={() => navigate('lesson', sc.scenario_id, `${difficulty}:0`)}>
                <Icon name="replay" /> 표현 3개 따라 말하기
              </button>
              <p id="home-start-note" className="muted small">
                {noTalk ? <>{noTalk} <a href="#/setup">장비 점검</a></> : '‘대화하기’를 누르면 마이크가 켜지고 AI가 먼저 말을 걸어요.'}
              </p>
            </div>
            <div className="home-dialogue" aria-label="이번 상황의 대화 예시">
              <p className="who-line">{sc.ai_role_ko}의 첫마디</p>
              <p className="home-opening" lang="en">{sc.opening_line.en}<span className="small block" lang="ko">{sc.opening_line.ko}</span></p>
              <p className="who-line is-mine">이렇게 답해 볼까요?</p>
              <p className="home-expression" lang="en">{(steps?.[0]?.expression ?? sc.model_expressions?.[0])?.en}</p>
            </div>
            <div className="home-more">
              <button type="button" className="link" disabled={!!noTalk} onClick={() => talk('text')}>마이크 없이 글로 대화하기</button>
              <button type="button" className="link" disabled={!!noRecord} onClick={() => navigate('practice', sc.scenario_id, opts)}>문장 읽기·자유 답변 녹음하기</button>
            </div>
            <details className="home-preferences">
              <summary>
                <span>난이도 {DIFFICULTY_LABEL[difficulty]}{!health?.shared && ` · 기록 저장 ${optIn ? '함' : '안 함'}`}</span>
                <span className="home-preferences-label">바꾸기 <Icon name="chevronDown" size={16} /></span>
              </summary>
              <div className="home-choices">
                <Choice<Difficulty> label="대화 난이도" name="difficulty" value={difficulty} onChange={(d) => choose({ difficulty: d })} options={(['easy', 'normal', 'hard'] as const).map((d) => ({ value: d, label: DIFFICULTY_LABEL[d], note: DIFFICULTY_NOTE[d] }))} />
                {!health?.shared && (
                  <label className="toggle">
                    <input type="checkbox" checked={optIn} onChange={(e) => choose({ optIn: e.target.checked })} />
                    <span className="toggle-track" aria-hidden="true" />
                    <span>대화와 표현 제안 저장<span className="muted small block">글만 이 컴퓨터에 저장해서 복습 화면에 모아요. 음성은 저장하지 않아요.</span></span>
                  </label>
                )}
              </div>
            </details>
          </section>
        </div>
      )}
    </main>
  )
}
