import type { ReviewItem } from './types'

/** Boxes of the gateway's spaced review (vr_gateway/review.py). */
export const REVIEW_BOXES = 5

const DAY_MS = 86_400_000

export type Grade = 'again' | 'good'

export interface ReviewRun {
  queue: ReviewItem[]
  /** Expressions finished in this run. */
  done: number
  total: number
}

export function startRun(items: ReviewItem[], now: number): ReviewRun {
  const queue = items.filter((i) => isDue(i, now))
  return { queue, done: 0, total: queue.length }
}

/** A known expression leaves the run; one to see again goes to the back, so it returns after the others. */
export function gradeFront(run: ReviewRun, grade: Grade): ReviewRun {
  const [front, ...rest] = run.queue
  if (!front) return run
  return grade === 'good' ? { ...run, queue: rest, done: run.done + 1 } : { ...run, queue: [...rest, front] }
}

/** The expression was deleted from the saved list while the run was open. */
export function dropFromRun(run: ReviewRun, itemId: string): ReviewRun {
  if (!run.queue.some((i) => i.item_id === itemId)) return run
  return { ...run, queue: run.queue.filter((i) => i.item_id !== itemId), total: run.total - 1 }
}

export function isDue(item: Pick<ReviewItem, 'due_at'>, now: number): boolean {
  return item.due_at * 1000 <= now
}

/** "Could I get a latte?" -> "C____ I g__ a l____?": enough to recall the sentence, not enough to read it. */
export function firstLetterCue(text: string): string {
  return text.replace(/[\p{L}\p{N}][\p{L}\p{N}'’]*/gu, (word) => word[0] + '_'.repeat(word.length - 1))
}

function dayStart(ms: number): number {
  const d = new Date(ms)
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
}

/** When an expression comes back, in calendar days; null = it is due already. */
export function dueWhen(item: Pick<ReviewItem, 'due_at'>, now: number): string | null {
  if (isDue(item, now)) return null
  const days = Math.round((dayStart(item.due_at * 1000) - dayStart(now)) / DAY_MS)
  return days <= 0 ? '오늘 안에' : days === 1 ? '내일' : `${days}일 뒤에`
}
