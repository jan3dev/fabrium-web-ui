import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MatrixEvent } from '@zooid/transport-matrix'
import { AUTO_START_RATE_LIMIT_MS, createAutoStarter, readAutoStart, setAutoStart } from './auto-start.js'
import type { AgentRecord } from './agent-records.js'
import type { ControlPlane } from './control-plane.js'

const SERVER = 'fabrium.net'
const AS = `@zooid:${SERVER}`
const OWNER = `@ann:${SERVER}`
const OTHER = `@bob:${SERVER}`
const VM = { id: 'i-0a', name: 'bariloche', state: 'stopped', instance_type: 't3a.medium', sev_snp: false, public_ip: null, launched_at: '2026-01-01T00:00:00Z', setup: 'delivered', auto_stop_hours: 6 }
const ALIAS = '#team'
const ROOM_ID = '!team:fabrium.net'
const AGENT = `@bariloche.dol-finney:${SERVER}`

const record = (extra: Partial<AgentRecord> = {}): AgentRecord => ({
  id: 'a1', name: 'dol-finney', owner: OWNER, description: '', model: 'glm-5-3', tag: null, project: null, project_id: null, vm: 'bariloche', rooms: [ALIAS], ...extra,
})

const message = (content: Record<string, unknown> = { msgtype: 'm.text', body: `@bariloche.dol-finney:${SERVER} hello` }): MatrixEvent => ({
  type: 'm.room.message', room_id: ROOM_ID, sender: OWNER, event_id: '$e1', origin_server_ts: 1, content,
})

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'auto-start-'))
})
afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
  vi.restoreAllMocks()
})

function setup(o: { records?: AgentRecord[]; vms?: unknown[]; startStatus?: number; now?: () => number } = {}) {
  const requests: { method: string; path: string; body: unknown }[] = []
  const notices: { roomId: string; body: string; threadRoot?: string }[] = []
  const cp: ControlPlane = {
    async request(method, path, body) {
      requests.push({ method, path, body })
      if (method === 'GET' && path === '/v1/agents') return Response.json(o.records ?? [record()])
      if (method === 'GET' && path === '/v1/vms') return Response.json(o.vms ?? [VM])
      if (method === 'POST' && path.startsWith('/v1/vms/')) {
        return o.startStatus && o.startStatus >= 400
          ? Response.json({ error: 'no capacity' }, { status: o.startStatus })
          : Response.json({ ...VM, state: 'pending' }, { status: 202 })
      }
      return Response.json({ error: 'not found' }, { status: 404 })
    },
  }
  const starter = createAutoStarter({
    controlPlane: cp,
    workstationsDir: dir,
    serverName: SERVER,
    asUserId: AS,
    sendNotice: async (roomId, body, threadRoot) => { notices.push({ roomId, body, threadRoot }) },
    resolveAlias: async (alias) => (alias === `${ALIAS}:${SERVER}` ? ROOM_ID : null),
    now: o.now,
  })
  return { starter, requests, notices }
}

describe('auto-start marker', () => {
  it('defaults to off, turns on and off', async () => {
    expect(await readAutoStart(dir, 'bariloche')).toBe(false)
    await setAutoStart(dir, 'bariloche', true)
    expect(await readAutoStart(dir, 'bariloche')).toBe(true)
    await setAutoStart(dir, 'bariloche', false)
    expect(await readAutoStart(dir, 'bariloche')).toBe(false)
  })
})

describe('auto-start on mention', () => {
  it('ignores everything when opt-in is off', async () => {
    const { starter, requests } = setup()
    await starter.handleEvent(message())
    expect(requests.some((r) => r.method === 'POST')).toBe(false)
  })

  it('starts a stopped opted-in VM once and posts a notice in the thread', async () => {
    await setAutoStart(dir, 'bariloche', true)
    const { starter, requests, notices } = setup()
    await starter.handleEvent(message({ msgtype: 'm.text', body: `@${AGENT.slice(1)} hi`, 'm.relates_to': { rel_type: 'm.thread', event_id: '$root' } }))
    expect(requests.filter((r) => r.method === 'POST')).toEqual([
      { method: 'POST', path: '/v1/vms/i-0a/start', body: { auto_stop_hours: 6 } },
    ])
    expect(notices).toEqual([{ roomId: ROOM_ID, body: 'Starting bariloche for dol-finney, it will answer in about 2 minutes.', threadRoot: '$root' }])
  })

  it('does not start a VM that is not stopped', async () => {
    await setAutoStart(dir, 'bariloche', true)
    const { starter, requests } = setup({ vms: [{ ...VM, state: 'running' }] })
    await starter.handleEvent(message())
    expect(requests.some((r) => r.method === 'POST')).toBe(false)
  })

  it('enforces sender and room filters', async () => {
    await setAutoStart(dir, 'bariloche', true)
    const { starter, requests } = setup()
    await starter.handleEvent({ ...message(), sender: OTHER })
    await starter.handleEvent({ ...message(), room_id: '!elsewhere:fabrium.net' })
    expect(requests.some((r) => r.method === 'POST')).toBe(false)
  })

  it('lets any non-agent sender trigger a project agent', async () => {
    await setAutoStart(dir, 'bariloche', true)
    const { starter, requests } = setup({ records: [record({ project_id: 'p1' })] })
    await starter.handleEvent({ ...message(), sender: OTHER })
    expect(requests.filter((r) => r.method === 'POST')).toHaveLength(1)
    await starter.handleEvent({ ...message(), sender: AGENT })
    expect(requests.filter((r) => r.method === 'POST')).toHaveLength(1)
  })

  it('waits the rate limit and ignores concurrent mentions', async () => {
    await setAutoStart(dir, 'bariloche', true)
    let t = 1_000
    const { starter, requests } = setup({ now: () => t })
    await Promise.all([starter.handleEvent(message()), starter.handleEvent(message())])
    expect(requests.filter((r) => r.method === 'POST')).toHaveLength(1)
    t += AUTO_START_RATE_LIMIT_MS - 1
    await starter.handleEvent(message())
    expect(requests.filter((r) => r.method === 'POST')).toHaveLength(1)
    t += 1
    await starter.handleEvent(message())
    expect(requests.filter((r) => r.method === 'POST')).toHaveLength(2)
  })

  it('reports a failed start in the room and in the log', async () => {
    await setAutoStart(dir, 'bariloche', true)
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { starter, notices } = setup({ startStatus: 503 })
    await starter.handleEvent(message())
    expect(notices).toEqual([{ roomId: ROOM_ID, body: 'Could not start bariloche: no capacity', threadRoot: undefined }])
    expect(warn).toHaveBeenCalledWith('[fabrium] auto-start of VM bariloche failed: no capacity')
  })
})
