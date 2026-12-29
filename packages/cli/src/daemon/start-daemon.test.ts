import { mkdtempSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { startDaemon } from './start-daemon.js'

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'zooid-startd-'))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

describe('startDaemon — http transport (smoke without Matrix)', () => {
  it('starts an http transport when zooid.yaml only declares one', async () => {
    const yamlPath = join(dir, 'zooid.yaml')
    writeFileSync(
      yamlPath,
      [
        'runtime: local',
        'transports:',
        '  http-local:',
        '    type: http',
        '    port: 0',
        'agents:',
        '  noop:',
        '    workdir: .',
        '    acp: { preset: claude }',
        '    http: { transport: http-local }',
      ].join('\n'),
    )
    process.env.ZOOID_TOKEN = 'test-token'

    const handle = await startDaemon({
      configPath: yamlPath,
      installSignalHandlers: false,
    })

    expect(handle.port).toBeGreaterThan(0)
    expect(handle.agentNames).toEqual(['noop'])

    const r = await fetch(`http://localhost:${handle.port}/`, {
      headers: { authorization: 'Bearer test-token' },
    })
    expect(r.status).toBeGreaterThan(0)

    await handle.stop()
    await handle.stop()
  })

  it('touches FABRIUM_ACTIVITY_FILE when an agent turn runs', async () => {
    const shim = fileURLToPath(new URL('../../tests/__fixtures__/echo-agent.ts', import.meta.url))
    const yamlPath = join(dir, 'zooid.yaml')
    writeFileSync(
      yamlPath,
      [
        'runtime: local',
        'transports:',
        '  http-local:',
        '    type: http',
        '    port: 0',
        'agents:',
        '  echo:',
        '    workdir: .',
        `    acp: { command: ${JSON.stringify(process.execPath)}, args: ['--import', 'tsx', ${JSON.stringify(shim)}] }`,
        '    approval_timeout_ms: 100',
        '    http: { transport: http-local }',
      ].join('\n'),
    )
    const activity = join(dir, 'agent-activity')
    writeFileSync(activity, '')
    const longAgo = new Date('2026-01-01T00:00:00Z')
    utimesSync(activity, longAgo, longAgo)
    process.env.ZOOID_TOKEN = 'test-token'
    process.env.FABRIUM_ACTIVITY_FILE = activity

    const handle = await startDaemon({ configPath: yamlPath, installSignalHandlers: false })
    try {
      const before = Date.now()
      const r = await fetch(`http://localhost:${handle.port}/agents/echo/sessions`, {
        method: 'POST',
        headers: { authorization: 'Bearer test-token', 'content-type': 'application/json' },
        body: JSON.stringify({ prompt: 'hello' }),
      })
      expect(await r.text()).toContain('"type":"turn.end"')
      expect(statSync(activity).mtimeMs).toBeGreaterThanOrEqual(before - 1000)
    } finally {
      delete process.env.FABRIUM_ACTIVITY_FILE
      await handle.stop()
    }
  }, 20_000)

  it('rejects when no transport is declared', async () => {
    const yamlPath = join(dir, 'zooid.yaml')
    writeFileSync(
      yamlPath,
      [
        'runtime: local',
        'agents:',
        '  a:',
        '    workdir: .',
        '    acp: { preset: claude }',
        '    http: { transport: x }',
      ].join('\n'),
    )
    await expect(
      startDaemon({ configPath: yamlPath, installSignalHandlers: false }),
    ).rejects.toThrow()
  })
})
