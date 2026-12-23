import { describe, expect, it } from 'vitest'
import { ApiError, deleteFailure } from '../src/lib/errors'
import { historyEntries, replayHref } from '../src/lib/history'
import { dropFromRun, dueWhen, firstLetterCue, gradeFront, startRun } from '../src/lib/review'
import type { ReviewItem } from '../src/lib/types'

const NOW = new Date(2026, 11, 23, 22, 0).getTime()
const item = (id: string, dueMs = NOW - 1000): ReviewItem => ({ item_id: id, text_en: id, box: 1, due_at: dueMs / 1000 })
const ids = (items: ReviewItem[]) => items.map((i) => i.item_id)

describe('review run', () => {
  it('takes only expressions that are due', () => {
    const run = startRun([item('a'), item('b', NOW + 60_000)], NOW)
    expect(ids(run.queue)).toEqual(['a'])
    expect(run).toMatchObject({ done: 0, total: 1 })
  })

  it('a known expression leaves, one to see again returns after the others', () => {
    let run = startRun([item('a'), item('b')], NOW)
    run = gradeFront(run, 'again')
    expect(ids(run.queue)).toEqual(['b', 'a'])
    expect(run.done).toBe(0)
    run = gradeFront(gradeFront(run, 'good'), 'good')
    expect(run).toEqual({ queue: [], done: 2, total: 2 })
    expect(gradeFront(run, 'good')).toBe(run)
  })

  it('a deleted expression leaves the run and its total', () => {
    const run = startRun([item('a'), item('b')], NOW)
    expect(dropFromRun(run, 'b')).toMatchObject({ total: 1, queue: [{ item_id: 'a' }] })
    expect(dropFromRun(run, 'gone')).toBe(run)
  })
})

describe('first-letter cue', () => {
  it('keeps first letters, word lengths and punctuation', () => {
    expect(firstLetterCue("I'd like a latte, please?")).toBe('I__ l___ a l____, p_____?')
    expect(firstLetterCue('Is that $5.65?')).toBe('I_ t___ $5.6_?')
    expect(firstLetterCue('')).toBe('')
  })
})

describe('due date', () => {
  it('counts calendar days, not 24-hour blocks', () => {
    expect(dueWhen(item('a'), NOW)).toBeNull()
    expect(dueWhen(item('a', NOW + 3_600_000), NOW)).toBe('오늘 안에')
    expect(dueWhen(item('a', NOW + 3 * 3_600_000), NOW)).toBe('내일') // 01:00 tomorrow
    expect(dueWhen(item('a', NOW + 3 * 86_400_000), NOW)).toBe('3일 뒤에')
  })
})

describe('stored history', () => {
  it('keeps both sides of a conversation in order and counts goals', () => {
    const [entry] = historyEntries({
      sessions: [
        {
          session_id: 's1',
          scenario_id: 'cafe_order',
          difficulty: 'easy',
          created_at: 10,
          turns: [
            { role: 'assistant', text: 'Hi there!' },
            { role: 'user', text: 'A latte, please.' },
            { role: 'assistant', text: '' },
          ],
          summary: { items: [{ feedback_id: 'f1', suggestion: 'Could I get a latte?' }], goals: [{ goal_id: 'a', status: 'done' }, { goal_id: 'b', status: 'pending' }] },
        },
      ],
      attempts: [],
    })
    expect(entry).toMatchObject({ kind: 'session', difficulty: 'easy', goals: { done: 1, total: 2 } })
    expect(entry!.lines).toEqual([
      { who: 'ai', text: 'Hi there!' },
      { who: 'me', text: 'A latte, please.' },
    ])
    expect(entry!.feedback).toHaveLength(1)
  })

  it('tells turn-based conversations from live ones and reopens the same kind', () => {
    const [turns, live] = historyEntries({
      sessions: [
        { session_id: 's2', scenario_id: 'cafe_order', mode: 'turn_based', difficulty: 'hard', created_at: 2 },
        { session_id: 's1', scenario_id: 'cafe_order', mode: 'realtime', created_at: 1 },
      ],
    })
    expect(replayHref(turns!)).toBe('#/practice/cafe_order/hard%3A1/roleplay_turn')
    expect(replayHref(live!)).toBe('#/talk/cafe_order/normal%3A1')
  })

  it('sorts newest first, uses the latest transcript revision, survives missing parts', () => {
    const entries = historyEntries({
      sessions: [{ session_id: 's1', created_at: 5, summary: null }],
      attempts: [{ attempt_id: 'a1', exercise_type: 'drill', created_at: 9, revisions: [{ text: 'I go' }, { text: 'I went' }] }],
    })
    expect(entries.map((e) => e.id)).toEqual(['a1', 's1'])
    expect(entries[0]!.lines).toEqual([{ who: 'me', text: 'I went' }])
    expect(entries[1]).toMatchObject({ lines: [], feedback: [], goals: null })
    expect(historyEntries(null)).toEqual([])
  })
})

describe('a delete that failed', () => {
  it('says what to do next instead of the bare server message', () => {
    expect(deleteFailure(new ApiError('INVALID_STATE', '지금 상태에서는 할 수 없는 요청입니다.', 409))).toMatch(/끝내고 잠시 뒤에 다시 삭제해/)
    expect(deleteFailure(new ApiError('NOT_FOUND', 'x', 404))).toMatch(/새로고침/)
    expect(deleteFailure(new TypeError('fetch failed'))).toMatch(/지우지 못했어요\. .*서비스가 실행 중인지/)
  })
})
