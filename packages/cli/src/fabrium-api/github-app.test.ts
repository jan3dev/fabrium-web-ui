import { createVerify, generateKeyPairSync } from 'node:crypto'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentRecord } from './agent-records.js'
import { ensureVmBundle, GITHUB_APP_MARKER, setGithubApp } from './bundle.js'
import { createGithubApp, loadGithubAppConfig, VM_PERMISSIONS, type GithubAppConfig } from './github-app.js'
import { createTestApi, fakeAgentStore, jsonResponse } from './test-api.js'

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
const PEM = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()
const APP: GithubAppConfig = { appId: '12345', privateKey }
const NOW = Date.parse('2026-12-19T12:00:00Z')
const INSTALLATION_TOKEN = 'ghs_installation-token-1'

interface GithubCall {
  method: string
  path: string
  authorization: string | null
  body: unknown
}

/** A scripted api.github.com: one installation, the App `fabrium-factory`, and a token per mint. */
function fakeGithub(over: { installations?: unknown[]; tokenStatus?: number } = {}) {
  const calls: GithubCall[] = []
  let minted = 0
  const fetch = (async (input: string | URL, init?: RequestInit) => {
    const url = new URL(String(input))
    const method = init?.method ?? 'GET'
    const headers = new Headers(init?.headers)
    calls.push({
      method,
      path: url.pathname + url.search,
      authorization: headers.get('authorization'),
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
    })
    if (url.pathname === '/app/installations') return jsonResponse(200, over.installations ?? [{ id: 77 }])
    if (url.pathname === '/app') return jsonResponse(200, { slug: 'fabrium-factory' })
    if (decodeURIComponent(url.pathname) === '/users/fabrium-factory[bot]') return jsonResponse(200, { id: 4242 })
    if (method === 'POST' && /^\/app\/installations\/\d+\/access_tokens$/.test(url.pathname)) {
      if (over.tokenStatus) {
        return jsonResponse(over.tokenStatus, { message: 'The permissions requested are not granted to this installation.' })
      }
      minted += 1
      return jsonResponse(201, {
        token: minted === 1 ? INSTALLATION_TOKEN : `ghs_installation-token-${minted}`,
        expires_at: new Date(NOW + 60 * 60_000).toISOString(),
      })
    }
    return jsonResponse(404, { message: 'Not Found' })
  }) as typeof fetch
  return { calls, fetch, minted: () => minted }
}

describe('loadGithubAppConfig', () => {
  const env = { FABRIUM_GITHUB_APP_ID: '12345', FABRIUM_GITHUB_APP_KEY_FILE: '/srv/zooid/github-app.pem' }

  it('is undefined, and reads no file, when neither variable is set', () => {
    const read = vi.fn(() => PEM)
    expect(loadGithubAppConfig({}, read)).toBeUndefined()
    expect(read).not.toHaveBeenCalled()
  })

  it('reads the App ID, the key and the optional installation ID', () => {
    const config = loadGithubAppConfig({ ...env, FABRIUM_GITHUB_APP_INSTALLATION_ID: ' 77 ' }, () => PEM)
    expect(config?.appId).toBe('12345')
    expect(config?.installationId).toBe('77')
    expect(config?.privateKey.asymmetricKeyType).toBe('rsa')
  })

  it.each([
    ['only the key file', { FABRIUM_GITHUB_APP_KEY_FILE: env.FABRIUM_GITHUB_APP_KEY_FILE }, /FABRIUM_GITHUB_APP_ID is not/],
    ['only the App ID', { FABRIUM_GITHUB_APP_ID: '12345' }, /FABRIUM_GITHUB_APP_KEY_FILE is not/],
    ['an App ID that is not a number', { ...env, FABRIUM_GITHUB_APP_ID: 'fabrium' }, /numeric App ID/],
    ['a bad installation ID', { ...env, FABRIUM_GITHUB_APP_INSTALLATION_ID: 'x' }, /INSTALLATION_ID must be a number/],
  ])('stops the daemon for %s', (_name, vars, message) => {
    expect(() => loadGithubAppConfig(vars, () => PEM)).toThrow(message)
  })

  it('stops the daemon for a key file it cannot read or parse, without printing the file', () => {
    expect(() =>
      loadGithubAppConfig(env, () => {
        throw new Error('ENOENT')
      }),
    ).toThrow(/cannot read \/srv\/zooid\/github-app\.pem/)
    const garbage = 'not-a-key-SECRET'
    let message = ''
    try {
      loadGithubAppConfig(env, () => garbage)
    } catch (err) {
      message = (err as Error).message
    }
    expect(message).toMatch(/is not a PEM private key/)
    expect(message).not.toContain('SECRET')
  })
})

describe('createGithubApp', () => {
  it('signs a JWT for the App, finds its one installation, and asks for the VM permissions only', async () => {
    const gh = fakeGithub()
    const app = createGithubApp({ ...APP, fetch: gh.fetch, now: () => NOW })
    expect(await app.vmToken()).toEqual({
      token: INSTALLATION_TOKEN,
      expires_at: new Date(NOW + 60 * 60_000).toISOString(),
      git_user_name: 'fabrium-factory[bot]',
      git_user_email: '4242+fabrium-factory[bot]@users.noreply.github.com',
    })
    const mint = gh.calls.find((c) => c.method === 'POST')!
    expect(mint.path).toBe('/app/installations/77/access_tokens')
    expect(mint.body).toEqual({ permissions: VM_PERMISSIONS })
    expect(VM_PERMISSIONS).not.toHaveProperty('workflows')

    const jwt = mint.authorization!.replace(/^Bearer /, '')
    const [header, claims, signature] = jwt.split('.')
    expect(createVerify('RSA-SHA256').update(`${header}.${claims}`).verify(publicKey, Buffer.from(signature!, 'base64url'))).toBe(true)
    const payload = JSON.parse(Buffer.from(claims!, 'base64url').toString())
    expect(payload).toEqual({ iss: '12345', iat: NOW / 1000 - 60, exp: NOW / 1000 - 60 + 540 })
  })

  it('reuses a token while it has more than 15 minutes left, then mints a new one', async () => {
    const gh = fakeGithub()
    let now = NOW
    const app = createGithubApp({ ...APP, fetch: gh.fetch, now: () => now })
    await Promise.all([app.vmToken(), app.vmToken()])
    now += 44 * 60_000
    expect((await app.vmToken()).token).toBe(INSTALLATION_TOKEN)
    expect(gh.minted()).toBe(1)
    now += 2 * 60_000
    expect((await app.vmToken()).token).toBe('ghs_installation-token-2')
    // The installation and the bot user are looked up once.
    expect(gh.calls.filter((c) => c.path.startsWith('/app/installations?'))).toHaveLength(1)
    expect(gh.calls.filter((c) => c.path === '/app')).toHaveLength(1)
  })

  it('uses FABRIUM_GITHUB_APP_INSTALLATION_ID without listing the installations', async () => {
    const gh = fakeGithub({ installations: [{ id: 1 }, { id: 2 }] })
    await createGithubApp({ ...APP, installationId: '9', fetch: gh.fetch, now: () => NOW }).vmToken()
    expect(gh.calls.some((c) => c.path.startsWith('/app/installations?'))).toBe(false)
    expect(gh.calls.find((c) => c.method === 'POST')?.path).toBe('/app/installations/9/access_tokens')
  })

  it('needs the installation ID when the App has more than one installation', async () => {
    const gh = fakeGithub({ installations: [{ id: 1 }, { id: 2 }] })
    await expect(createGithubApp({ ...APP, fetch: gh.fetch, now: () => NOW }).vmToken()).rejects.toMatchObject({
      status: 503,
      body: { error: expect.stringMatching(/more than one installation: set FABRIUM_GITHUB_APP_INSTALLATION_ID/) },
    })
  })

  it("passes on GitHub's reason when it refuses a token", async () => {
    const gh = fakeGithub({ tokenStatus: 422 })
    await expect(createGithubApp({ ...APP, fetch: gh.fetch, now: () => NOW }).vmToken()).rejects.toMatchObject({
      status: 502,
      body: { error: expect.stringMatching(/GitHub answered 422 .*not granted to this installation/) },
    })
  })
})

describe('POST /_fabrium/v1/vm/github-token', () => {
  let api: ReturnType<typeof createTestApi>
  let gh: ReturnType<typeof fakeGithub>
  afterEach(() => api?.cleanup())

  async function bundle(name: string) {
    const b = await ensureVmBundle(join(api.workstationsDir, name), {
      workstation: name,
      serverName: 'example.org',
      homeserverUrl: 'https://chat.example.org',
      space: 'dev',
    })
    return b.asToken
  }
  const ask = (token?: string) =>
    api.app.request('/_fabrium/v1/vm/github-token', {
      method: 'POST',
      headers: token ? { authorization: `Bearer ${token}` } : {},
    })

  function setup(githubApp: GithubAppConfig | null = APP) {
    gh = fakeGithub()
    api = createTestApi({ githubApp: githubApp ?? undefined, githubFetch: gh.fetch, now: () => NOW })
  }

  it('gives a VM made with the GitHub App a token, with no role check and no control plane call', async () => {
    setup()
    const token = await bundle('lima')
    await setGithubApp(join(api.workstationsDir, 'lima'), true)
    const res = await ask(token)
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('no-store')
    expect(await res.json()).toMatchObject({ token: INSTALLATION_TOKEN, git_user_name: 'fabrium-factory[bot]' })
    expect(api.controlPlane.requests).toEqual([])
  })

  it('refuses a VM without the marker, an unknown token, and no token', async () => {
    setup()
    const token = await bundle('lima')
    expect([(await ask(token)).status, await (await ask(token)).json()]).toEqual([
      403,
      { error: 'lima does not use the GitHub App' },
    ])
    expect((await ask('not-a-vm-token')).status).toBe(401)
    expect((await ask()).status).toBe(401)
    // A browser token is not a VM token either.
    expect((await ask(api.adminToken)).status).toBe(401)
    expect(gh.calls).toEqual([])
  })

  it('tells VMs apart: each token finds its own bundle', async () => {
    setup()
    const lima = await bundle('lima')
    const oslo = await bundle('oslo')
    await setGithubApp(join(api.workstationsDir, 'oslo'), true)
    expect((await ask(lima)).status).toBe(403)
    expect((await ask(oslo)).status).toBe(200)
  })

  it('answers 503 when the instance has no GitHub App', async () => {
    setup(null)
    const token = await bundle('lima')
    await setGithubApp(join(api.workstationsDir, 'lima'), true)
    expect((await ask(token)).status).toBe(503)
  })
})

describe('creating and replacing a VM with the GitHub App', () => {
  const VM = {
    id: 'i-0123456789abcdef0',
    name: 'lima',
    state: 'running',
    instance_type: 't3a.medium',
    sev_snp: false,
    public_ip: null,
    launched_at: '2026-10-26T19:00:00Z',
    setup: 'done',
    creator: '@ann:example.org',
  }
  let api: ReturnType<typeof createTestApi>
  let store: { records: AgentRecord[] }
  let vms: Record<string, unknown>[]
  beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    vi.spyOn(console, 'warn').mockImplementation(() => {})
  })
  afterEach(() => {
    api?.cleanup()
    vi.restoreAllMocks()
  })

  function setup(githubApp: GithubAppConfig | null = APP) {
    api = createTestApi({ githubApp: githubApp ?? undefined, githubFetch: fakeGithub().fetch, whoamiTimeoutMs: 100, pollIntervalMs: 5 })
    store = fakeAgentStore(api.controlPlane)
    vms = []
    api.controlPlane.on('GET', '/v1/vms', () => jsonResponse(200, vms))
    api.controlPlane.on('GET', '/v1/projects', () => jsonResponse(200, []))
    api.controlPlane.on('POST', '/v1/vms', jsonResponse(201, { ...VM, state: 'pending', setup: 'pending' }))
    api.controlPlane.on('POST', `/v1/vms/${VM.id}/recreate`, jsonResponse(201, VM))
    store.records.push({
      id: 'p1',
      name: 'draft',
      owner: '@ann:example.org',
      description: '',
      model: 'glm-5-3',
      tag: null,
      project: null,
      project_id: null,
      vm: null,
      rooms: [],
    })
  }
  const secretsOf = (path: string) => {
    const sent = api.controlPlane.requests.find((r) => r.method === 'POST' && r.path === path)?.body as
      | { bootstrap: { files: { path: string; content: string }[] } }
      | undefined
    return sent?.bootstrap.files.find((f) => f.path === '/run/fabrium-agent-secrets.env')?.content
  }
  const marker = () => existsSync(join(api.workstationsDir, 'lima', GITHUB_APP_MARKER))
  const create = (extra: Record<string, unknown>) =>
    api.request('POST', '/vms', { json: { agent: 'p1', name: 'lima', haven_api_key: 'hk', ...extra } })

  it('/access says whether the instance has the App', async () => {
    setup()
    expect(await (await api.request('GET', '/access')).json()).toMatchObject({ github_app: true })
    api.cleanup()
    setup(null)
    expect(await (await api.request('GET', '/access')).json()).toMatchObject({ github_app: false })
  })

  it('a create with github_app marks the bundle and tells the VM, with no GH_TOKEN', async () => {
    setup()
    expect((await create({ github_app: true })).status).toBe(201)
    expect(marker()).toBe(true)
    expect(secretsOf('/v1/vms')).toContain("FABRIUM_GITHUB_APP='1'")
    expect(secretsOf('/v1/vms')).not.toContain('GH_TOKEN')
  })

  it('refuses github_app without an App, and github_app with a token, before anything happens', async () => {
    setup(null)
    const none = await create({ github_app: true })
    expect([none.status, await none.json()]).toEqual([
      400,
      { error: 'github_app: this instance has no GitHub App (FABRIUM_GITHUB_APP_ID)' },
    ])
    api.cleanup()
    setup()
    const both = await create({ github_app: true, github_token: 'ghp_x' })
    expect([both.status, await both.json()]).toEqual([400, { error: 'give github_token or github_app, not both' }])
    expect((await create({ github_app: 'yes' })).status).toBe(400)
    expect(api.controlPlane.requests.filter((r) => r.method === 'POST')).toEqual([])
  })

  it('a replace switches the VM between the App and a token', async () => {
    setup()
    vms = [VM]
    Object.assign(store.records[0]!, { vm: 'lima', rooms: ['#general:example.org'] })
    await ensureVmBundle(join(api.workstationsDir, 'lima'), {
      workstation: 'lima',
      serverName: 'example.org',
      homeserverUrl: 'https://chat.example.org',
      space: 'dev',
    })
    const path = `/v1/vms/${VM.id}/recreate`
    const recreate = (json: unknown) => api.request('POST', `/vms/${VM.id}/recreate`, { json })

    expect((await recreate({ haven_api_key: 'hk', github_app: true })).status).toBe(201)
    expect(marker()).toBe(true)
    expect(secretsOf(path)).toBe("HAVEN_API_KEY='hk'\nFABRIUM_GITHUB_APP='1'\n")

    api.controlPlane.requests.length = 0
    expect((await recreate({ haven_api_key: 'hk', github_token: 'ghp_x' })).status).toBe(201)
    expect(marker()).toBe(false)
    expect(secretsOf(path)).toBe("HAVEN_API_KEY='hk'\nGH_TOKEN='ghp_x'\n")
  })

  it('a refused replace keeps the marker of the old VM', async () => {
    setup()
    vms = [VM]
    Object.assign(store.records[0]!, { vm: 'lima', rooms: ['#general:example.org'] })
    await ensureVmBundle(join(api.workstationsDir, 'lima'), {
      workstation: 'lima',
      serverName: 'example.org',
      homeserverUrl: 'https://chat.example.org',
      space: 'dev',
    })
    api.controlPlane.on('POST', `/v1/vms/${VM.id}/recreate`, jsonResponse(409, { error: 'busy' }))
    const recreate = (json: unknown) => api.request('POST', `/vms/${VM.id}/recreate`, { json })

    expect((await recreate({ haven_api_key: 'hk', github_app: true })).status).toBe(409)
    expect(marker()).toBe(false)

    await setGithubApp(join(api.workstationsDir, 'lima'), true)
    expect((await recreate({ haven_api_key: 'hk', github_token: 'ghp_x' })).status).toBe(409)
    expect(marker()).toBe(true)
  })
})
