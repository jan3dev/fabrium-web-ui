import { mkdtempSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { activityHeartbeat } from './activity-heartbeat.js'

const MINUTE = 60_000
const LONG_AGO = new Date('2026-01-01T00:00:00Z')

describe('activityHeartbeat', () => {
  let dir: string
  let file: string

  beforeEach(() => {
    vi.useFakeTimers({ now: new Date('2026-06-01T12:00:00Z') })
    dir = mkdtempSync(join(tmpdir(), 'activity-'))
    file = join(dir, 'agent-activity')
    writeFileSync(file, '')
    utimesSync(file, LONG_AGO, LONG_AGO)
  })
  afterEach(() => {
    vi.useRealTimers()
    rmSync(dir, { recursive: true, force: true })
  })

  const touchedAt = () => statSync(file).mtimeMs
  const settled = () => Promise.resolve().then(() => undefined)

  it('marks the start of a turn', () => {
    const turn = new Promise<void>(() => {})
    void activityHeartbeat(file).track(turn)
    expect(touchedAt()).toBe(Date.parse('2026-06-01T12:00:00Z'))
  })

  it('keeps marking while a turn runs, and marks its end', async () => {
    let finish!: () => void
    const turn = activityHeartbeat(file).track(new Promise<string>((done) => (finish = () => done('reply'))))
    vi.advanceTimersByTime(30 * MINUTE)
    expect(touchedAt()).toBe(Date.parse('2026-06-01T12:30:00Z'))

    vi.setSystemTime(new Date('2026-06-01T12:30:20Z'))
    finish()
    await expect(turn).resolves.toBe('reply')
    expect(touchedAt()).toBe(Date.parse('2026-06-01T12:30:20Z'))
  })

  it('stops marking once no turn runs, including after a failed turn', async () => {
    const heartbeat = activityHeartbeat(file)
    await heartbeat.track(Promise.resolve())
    await expect(heartbeat.track(Promise.reject(new Error('agent died')))).rejects.toThrow('agent died')
    const end = touchedAt()
    vi.advanceTimersByTime(30 * MINUTE)
    await settled()
    expect(touchedAt()).toBe(end)
  })

  it('keeps marking while any of several turns runs', async () => {
    const heartbeat = activityHeartbeat(file)
    let finishLong!: () => void
    const long = heartbeat.track(new Promise<void>((done) => (finishLong = done)))
    await heartbeat.track(Promise.resolve())
    vi.advanceTimersByTime(10 * MINUTE)
    expect(touchedAt()).toBe(Date.parse('2026-06-01T12:10:00Z'))
    finishLong()
    await long
  })

  it('does not fail a turn when the file cannot be touched', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const heartbeat = activityHeartbeat(join(dir, 'missing', 'agent-activity'))
    await expect(heartbeat.track(Promise.resolve('reply'))).resolves.toBe('reply')
    await heartbeat.track(Promise.resolve())
    expect(warn).toHaveBeenCalledTimes(1)
    warn.mockRestore()
  })
})
