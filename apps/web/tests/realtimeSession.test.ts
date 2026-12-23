import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { RealtimeSession } from '../src/session/realtimeSession'

/** The gateway's side of the socket: the test sends the events, the session under test is the real one. */
class FakeSocket {
  static OPEN = 1
  static last: FakeSocket
  readyState = 1
  bufferedAmount = 0
  sent: { type: string; [k: string]: unknown }[] = []
  onopen?: () => void
  onmessage?: (m: { data: string }) => void
  onclose?: (e: { code: number }) => void
  constructor() {
    FakeSocket.last = this
    queueMicrotask(() => this.onopen?.())
  }
  send(raw: string) {
    this.sent.push(JSON.parse(raw))
  }
  close() {}
  emit(type: string, fields: Record<string, unknown> = {}) {
    this.onmessage?.({ data: JSON.stringify({ type, ...fields }) })
  }
}

vi.mock('../src/audio/engine', () => ({
  Player: { create: async () => ({ rate: 48000, onEvent: null, flush() {}, close() {} }) },
  MicCapture: { open: async () => ({ level: 0, setMuted() {}, close() {} }) },
}))

describe('a spoken turn that never gets a transcript', () => {
  let session: RealtimeSession
  let gateway: FakeSocket
  const said = () => session.snapshot.captions.map((c) => (c.kind === 'user' ? c.text : 'AI'))

  beforeEach(async () => {
    vi.stubGlobal('WebSocket', FakeSocket)
    vi.stubGlobal('location', { protocol: 'http:', host: 'localhost' })
    session = new RealtimeSession('s1', { autoBargeIn: true })
    await session.start(undefined, null)
    gateway = FakeSocket.last
    gateway.emit('speech.started', { turn_id: 't1' })
    gateway.emit('asr.partial', { turn_id: 't1', text: 'Can I' })
    expect(said()).toEqual(['Can I'])
  })
  afterEach(() => vi.unstubAllGlobals())

  it('leaves the screen when the learner switches to typing in the middle of a sentence', async () => {
    await session.setInputMode('text')
    expect(gateway.sent.at(-1)).toMatchObject({ type: 'mic.state', muted: true })
    gateway.emit('speech.ended', { turn_id: 't1', discarded: true })
    gateway.emit('asr.partial', { turn_id: 't1', text: 'Can I get' }) // was already on its way
    expect(said()).toEqual([])
    gateway.emit('asr.final', { turn_id: 'typed', text: 'A tea please', typed: true })
    expect(said()).toEqual(['A tea please'])
  })

  it('stays on screen when it ends normally, until its transcript replaces it', () => {
    gateway.emit('speech.ended', { turn_id: 't1', reason: 'silence' })
    expect(said()).toEqual(['Can I'])
    gateway.emit('asr.final', { turn_id: 't1', text: 'Can I get a tea?' })
    expect(said()).toEqual(['Can I get a tea?'])
  })

  it('leaves the screen when recognition fails or the connection closes', () => {
    gateway.emit('error', { code: 'ASR_FAILED', turn_id: 't1' })
    expect(said()).toEqual([])
    gateway.emit('speech.started', { turn_id: 't2' })
    gateway.emit('asr.partial', { turn_id: 't2', text: 'One' })
    gateway.onclose?.({ code: 1006 })
    expect(said()).toEqual([])
  })
})
