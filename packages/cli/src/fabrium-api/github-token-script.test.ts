import { execFile } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

const SCRIPT = resolve(__dirname, '../../../../deploy/agent-vm/fabrium-github-token')
const VM_TOKEN = 'vm-as-token-0123'

describe('deploy/agent-vm/fabrium-github-token', () => {
  let root: string
  let server: Server
  let calls: string[]
  let reply: { status: number; body: unknown }
  let expiresInSec: number

  beforeEach(async () => {
    root = mkdtempSync(join(tmpdir(), 'gh-token-'))
    calls = []
    expiresInSec = 3600
    reply = { status: 200, body: undefined }
    server = createServer((req, res) => {
      calls.push(`${req.method} ${req.url} ${req.headers.authorization}`)
      const body = reply.body ?? {
        token: `ghs_token-${calls.length}`,
        expires_at: new Date(Date.now() + expiresInSec * 1000).toISOString().replace(/\.\d+Z$/, 'Z'),
        git_user_name: 'fabrium-factory[bot]',
        git_user_email: '4242+fabrium-factory[bot]@users.noreply.github.com',
      }
      res.writeHead(reply.status, { 'content-type': 'application/json' }).end(JSON.stringify(body))
    })
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
    const { port } = server.address() as AddressInfo
    mkdirSync(join(root, 'zooid'))
    mkdirSync(join(root, 'run'))
    writeFileSync(
      join(root, 'zooid/.env'),
      `WORKSTATION=lima\nHOMESERVER_URL=http://127.0.0.1:${port}\nMATRIX_AS_TOKEN=${VM_TOKEN}\n`,
    )
  })
  afterEach(() => {
    server.close()
    rmSync(root, { recursive: true, force: true })
  })

  function run(args: string[] = [], stdin = '') {
    return new Promise<{ code: number; out: string; err: string }>((done) => {
      const child = execFile(
        'bash',
        [SCRIPT, ...args],
        { env: { PATH: process.env.PATH, HOME: root, ZOOID_HOME: join(root, 'zooid'), XDG_RUNTIME_DIR: join(root, 'run') } },
        (error, out, err) => done({ code: error ? Number(error.code ?? 1) : 0, out, err }),
      )
      child.stdin?.end(stdin)
    })
  }

  it('asks the central box with the VM token and prints the token', async () => {
    const res = await run()
    expect(res).toMatchObject({ code: 0, out: 'ghs_token-1\n' })
    expect(calls).toEqual([`POST /_fabrium/v1/vm/github-token Bearer ${VM_TOKEN}`])
    expect(statSync(join(root, 'run/fabrium-github-token.json')).mode & 0o777).toBe(0o600)
  })

  it('reuses the cached token while it has more than 10 minutes left', async () => {
    await run()
    expect((await run()).out).toBe('ghs_token-1\n')
    expect(calls).toHaveLength(1)
  })

  it('asks again when the cached token has 10 minutes or less', async () => {
    expiresInSec = 9 * 60
    await run()
    expect((await run()).out).toBe('ghs_token-2\n')
    expect(calls).toHaveLength(2)
  })

  it('--json prints the git author too', async () => {
    const res = await run(['--json'])
    expect(JSON.parse(res.out)).toMatchObject({ git_user_name: 'fabrium-factory[bot]' })
  })

  it('answers git for https://github.com only', async () => {
    const gh = await run(['git-credential', 'get'], 'protocol=https\nhost=github.com\n\n')
    expect(gh.out).toBe('username=x-access-token\npassword=ghs_token-1\n')
    const other = await run(['git-credential', 'get'], 'protocol=https\nhost=gitlab.com\n\n')
    expect([other.code, other.out]).toEqual([0, ''])
    // store and erase are no-ops.
    expect((await run(['git-credential', 'store'], 'protocol=https\nhost=github.com\n\n')).out).toBe('')
    expect(calls).toHaveLength(1)
  })

  it("fails with the central box's reason, and prints no token", async () => {
    reply = { status: 403, body: { error: 'lima does not use the GitHub App' } }
    const res = await run()
    expect(res.code).not.toBe(0)
    expect(res.out).toBe('')
    expect(res.err).toContain('answered 403: lima does not use the GitHub App')
    expect(res.err).not.toContain(VM_TOKEN)
  })
})
