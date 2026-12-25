import { afterEach, describe, expect, it, vi } from 'vitest'
import { api, normalizeEnded } from '../src/lib/api'
import { attemptNotes, picked, recentSession, settingsSaved, UNSAVED_TTL_MS } from '../src/lib/tabStore'
import { startOnArrival, takeStart } from '../src/lib/talkStart'

function memory(): Storage & { dump: () => string } {
  const m = new Map<string, string>()
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
    dump: () => JSON.stringify([...m]),
  } as unknown as Storage & { dump: () => string }
}
const ended = { sessionId: 's_1', scenarioId: 'cafe_order', opts: 'normal:0', endedAt: 1_000_000 }

afterEach(() => vi.unstubAllGlobals())

describe('the summary after a reload', () => {
  it('is found again for 15 minutes, then not', () => {
    const store = memory()
    recentSession.set(ended, store)
    expect(recentSession.get(ended.endedAt + UNSAVED_TTL_MS, store)).toEqual(ended)
    expect(recentSession.get(ended.endedAt + UNSAVED_TTL_MS + 1, store)).toBeNull()
  })

  it('ignores damaged or blocked storage', () => {
    const store = memory()
    store.setItem('vr.recentSession', '{"sessionId":')
    expect(recentSession.get(0, store)).toBeNull()
    const blocked = { getItem: () => { throw new Error('blocked') }, setItem: () => { throw new Error('blocked') }, removeItem: () => {} }
    expect(() => recentSession.set(ended, blocked)).not.toThrow()
    expect(recentSession.get(0, blocked)).toBeNull()
  })

  it('rebuilds what the learner said from the gateway answer', () => {
    const { summary, said } = normalizeEnded({
      session_id: 's_1',
      state: 'ended',
      summary: { items: [], goals: [], status: 'ok', turns: [{ role: 'ai', text: 'Hi' }, { role: 'user', text: ' A latte, please. ' }, { role: 'user', text: '' }, { role: 'user', text: 'Hot.', typed: true }] },
    })
    expect(summary.status).toBe('ok')
    expect(said).toEqual([{ text: 'A latte, please.', typed: false }, { text: 'Hot.', typed: true }])
  })
})

describe('recorded attempts', () => {
  it('keeps the choices of the last ten attempts and none of the words', () => {
    const store = memory()
    for (let i = 0; i < 12; i++) attemptNotes.set(`a_${i}`, { scenarioId: 'cafe_order', exerciseType: 'reading', opts: 'easy:0', transcript: 'my words' } as never, store)
    expect(attemptNotes.get('a_1', store)).toBeNull()
    expect(attemptNotes.get('a_11', store)).toMatchObject({ scenarioId: 'cafe_order', exerciseType: 'reading', opts: 'easy:0' })
    expect(store.dump()).not.toContain('my words')
  })
})

describe('the picked situation', () => {
  it('keeps situation and difficulty together', () => {
    const store = memory()
    picked.set({ scene: 'directions' }, store)
    picked.set({ difficulty: 'hard' }, store)
    expect(picked.get(store)).toMatchObject({ scene: 'directions', difficulty: 'hard' })
  })

  it('gives way to Settings saved later, in either direction and in every tab', () => {
    for (const optIn of [true, false]) {
      const [tab, otherTab, browser] = [memory(), memory(), memory()]
      picked.set({ scene: 'directions', difficulty: 'hard', optIn }, tab, browser, 100)
      picked.set({ optIn }, otherTab, browser, 100)
      settingsSaved.mark({ voice_id: 'a' }, 150, browser)
      expect(picked.get(tab, browser)).toEqual({ scene: 'directions', difficulty: 'hard', optIn })
      settingsSaved.mark({ history_opt_in: !optIn }, 200, browser)
      expect(picked.get(tab, browser)).toEqual({ scene: 'directions' })
      expect(picked.get(otherTab, browser).optIn).toBeUndefined()
      // Picking only a situation afterwards does not bring the old choice back; a new choice counts again.
      picked.set({ scene: 'cafe_order' }, tab, browser, 300)
      expect(picked.get(tab, browser)).toMatchObject({ scene: 'cafe_order', difficulty: undefined, optIn: undefined })
      picked.set({ optIn }, tab, browser, 400)
      expect(picked.get(tab, browser).optIn).toBe(optIn)
    }
  })

  it('is overruled by every successful save of the settings, not by a failed one', async () => {
    vi.stubGlobal('sessionStorage', memory())
    vi.stubGlobal('localStorage', memory())
    let ok = false
    vi.stubGlobal('fetch', async (url: string) =>
      String(url).includes('bootstrap') ? Response.json({ csrf_token: 't' }) : ok ? Response.json({ history_opt_in: false }) : Response.json({ error: { code: 'INTERNAL' } }, { status: 500 }),
    )
    picked.set({ optIn: true })
    await expect(api.saveSettings({ history_opt_in: false })).rejects.toThrow()
    expect(picked.get().optIn).toBe(true)
    ok = true
    await api.saveSettings({ history_opt_in: false })
    expect(picked.get().optIn).toBeUndefined()
  })

  it('starts the talk once, for that situation only', () => {
    startOnArrival('cafe_order', 'voice')
    expect(takeStart('cafe_order')).toBe('voice')
    expect(takeStart('cafe_order')).toBeNull()
    startOnArrival('cafe_order', 'voice')
    expect(takeStart('directions')).toBeNull()
    expect(takeStart('cafe_order')).toBeNull()
  })
})
