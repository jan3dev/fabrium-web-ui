import { access, mkdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { extractMentions, type MatrixEvent } from '@zooid/transport-matrix'
import { fetchRecords, type AgentRecord } from './agent-records.js'
import { VM_NAME_RE, withServer } from './bundle.js'
import { readBody, type ControlPlane } from './control-plane.js'
import { ApiError } from './errors.js'
import { liveVms } from './policy.js'
import { fetchVms, type Vm } from './vms.js'

const MARKER = '.auto-start'
export const AUTO_START_RATE_LIMIT_MS = 10 * 60_000

/** Opt-in is a marker file per VM; absent means off. */
export async function setAutoStart(workstationsDir: string, vmName: string, on: boolean): Promise<void> {
  if (!VM_NAME_RE.test(vmName)) throw new ApiError(400, { error: 'invalid vm name' })
  const path = join(workstationsDir, vmName, MARKER)
  if (on) {
    await mkdir(join(workstationsDir, vmName), { recursive: true, mode: 0o700 })
    await writeFile(path, 'on\n', { mode: 0o600 })
  } else {
    await rm(path, { force: true })
  }
}

export async function readAutoStart(workstationsDir: string, vmName: string): Promise<boolean> {
  try {
    await access(join(workstationsDir, vmName, MARKER))
    return true
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return false
    throw err
  }
}

export interface AutoStarterOptions {
  controlPlane: ControlPlane
  workstationsDir: string
  serverName: string
  asUserId: string
  /** Posts a notice in the room or thread of the triggering event, as the central appservice. */
  sendNotice: (roomId: string, body: string, threadRoot?: string) => Promise<void>
  /** Resolves a room alias (with server name) to a room ID. */
  resolveAlias: (alias: string) => Promise<string | null>
  now?: () => number
  rateLimitMs?: number
}

export interface AutoStarter {
  handleEvent(evt: MatrixEvent): Promise<void>
}

const threadRootOf = (evt: MatrixEvent): string | undefined => {
  const r = evt.content?.['m.relates_to']
  return r?.rel_type === 'm.thread' && r.event_id ? r.event_id : undefined
}

export function createAutoStarter(opts: AutoStarterOptions): AutoStarter {
  const now = opts.now ?? Date.now
  const rateLimitMs = opts.rateLimitMs ?? AUTO_START_RATE_LIMIT_MS
  const lastStart = new Map<string, number>()
  const inFlight = new Set<string>()
  const aliasIds = new Map<string, string | null>()

  async function roomInRecord(record: AgentRecord, roomId: string): Promise<boolean> {
    for (const room of record.rooms) {
      if (room.startsWith('!')) {
        if (room === roomId) return true
        continue
      }
      const alias = withServer(room, opts.serverName)
      let id = aliasIds.get(alias)
      if (id === undefined) {
        id = await opts.resolveAlias(alias)
        aliasIds.set(alias, id)
      }
      if (id === roomId) return true
    }
    return false
  }

  function senderAllowed(record: AgentRecord, sender: string, agentIds: Set<string>): boolean {
    // Personal agents answer only their owner; project agents answer every human in their rooms.
    if (record.project_id == null) return sender === record.owner
    if (agentIds.has(sender) || sender === opts.asUserId) return false
    return true
  }

  async function startFor(agent: AgentRecord, vm: Vm, evt: MatrixEvent, roomId: string): Promise<void> {
    const threadRoot = threadRootOf(evt)
    const at = now()
    lastStart.set(vm.id, at)
    inFlight.add(vm.id)
    try {
      const autoStop = typeof vm.auto_stop_hours === 'number' ? vm.auto_stop_hours : 12
      const upstream = await opts.controlPlane.request('POST', `/v1/vms/${encodeURIComponent(vm.id)}/start`, {
        auto_stop_hours: autoStop,
      })
      if (!upstream.ok) {
        const text = await readBody(upstream)
        let reason = `control plane answered ${upstream.status}`
        try {
          const body = JSON.parse(text) as { error?: unknown }
          if (typeof body.error === 'string') reason = body.error
        } catch {
          // Keep the status-only reason.
        }
        throw new Error(reason)
      }
      await opts.sendNotice(
        roomId,
        `Starting ${vm.name} for ${agent.name}, it will answer in about 2 minutes.`,
        threadRoot,
      )
    } catch (err) {
      const reason = err instanceof ApiError || err instanceof Error ? err.message : 'unknown error'
      console.warn(`[fabrium] auto-start of VM ${vm.name} failed: ${reason}`)
      await opts.sendNotice(roomId, `Could not start ${vm.name}: ${reason}`, threadRoot).catch((noticeErr) =>
        console.warn('[fabrium] auto-start failure notice failed:', noticeErr),
      )
    } finally {
      inFlight.delete(vm.id)
    }
  }

  async function handleEvent(evt: MatrixEvent): Promise<void> {
    if (evt.type !== 'm.room.message' || !evt.room_id || !evt.sender) return
    const mentions = extractMentions(evt)
    if (mentions.length === 0) return

    const records = await fetchRecords(opts.controlPlane)
    const agentIds = new Set(
      records.filter((r) => r.vm !== null).map((r) => `@${r.vm}.${r.name}:${opts.serverName}`),
    )
    const mentioned = [...new Set(mentions)]
      .map((id) => records.find((r) => r.vm !== null && `@${r.vm}.${r.name}:${opts.serverName}` === id))
      .filter((r): r is AgentRecord => r !== undefined && r.vm !== null)
    if (mentioned.length === 0) return

    const result = await fetchVms(opts.controlPlane)
    if ('failure' in result) {
      console.warn('[fabrium] auto-start could not read the VM list')
      return
    }
    const live = liveVms(result.vms)

    for (const agent of mentioned) {
      const vm = live.get(agent.vm!)
      if (!vm || vm.state !== 'stopped') continue
      if (!senderAllowed(agent, evt.sender, agentIds)) continue
      if (!(await roomInRecord(agent, evt.room_id))) continue
      if (!(await readAutoStart(opts.workstationsDir, vm.name))) continue
      if (inFlight.has(vm.id)) continue
      const last = lastStart.get(vm.id)
      if (last !== undefined && now() - last < rateLimitMs) continue
      await startFor(agent, vm, evt, evt.room_id)
    }
  }

  return { handleEvent }
}
