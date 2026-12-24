import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CONTROL_PLANE_KEY, createTestApi, fakeAgentStore, jsonResponse, stalledResponse } from './test-api.js'

const VM_ID = 'i-0123456789abcdef0'
const vm = (name: string, extra: Record<string, unknown> = {}) => ({
  id: VM_ID,
  name,
  state: 'running',
  instance_type: 't3a.medium',
  sev_snp: false,
  public_ip: '203.0.113.10',
  launched_at: '2026-10-26T19:00:00Z',
  setup: 'delivered',
  ...extra,
})

/** The three fields of the VM view, for an admin and a personal VM. */
const viewed = (v: Record<string, unknown>) => ({ ...v, project_id: null, project: null, can: { set_project: true } })

let api: ReturnType<typeof createTestApi>
beforeEach(() => {
  api = createTestApi()
})
afterEach(() => {
  api.cleanup()
  vi.restoreAllMocks()
})

describe('access', () => {
  it('returns the user and the role', async () => {
    const res = await api.request('GET', '/access')
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ user_id: '@ann:example.org', role: 'admin' })
  })

  it('answers 401 and 403 without calling the control plane', async () => {
    api.controlPlane.on('GET', '/v1/vms', jsonResponse(200, []))
    expect((await api.request('GET', '/vms', { token: null })).status).toBe(401)
    const forbidden = await api.request('GET', '/vms', { token: api.memberToken })
    expect(forbidden.status).toBe(403)
    expect(await forbidden.json()).toEqual({ error: 'forbidden' })
    expect(api.controlPlane.requests).toEqual([])
  })

  it('an agents-manager gets its role from /access', async () => {
    api.fake.joinSpace('@ana:example.org', 40)
    const res = await api.request('GET', '/access', { token: api.fake.openIdToken('@ana:example.org') })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ user_id: '@ana:example.org', role: 'agents-manager' })
  })

  it('an agents-manager gets 403 on every VM route', async () => {
    api.fake.joinSpace('@ana:example.org', 69)
    const token = api.fake.openIdToken('@ana:example.org')
    // Bodies that the routes would accept: the refusal comes before any check of the request.
    const create = { name: 'mike', agent: { mode: 'new', name: 'foxtrot' }, haven_api_key: 'hk-1' }
    for (const [method, path, json] of [
      ['GET', '/vms'],
      ['POST', '/vms', create],
      ['GET', '/instance-types'],
      ['DELETE', '/vms/i-0a'],
      ['POST', '/vms/i-0a/start'],
      ['POST', '/vms/i-0a/stop'],
      ['POST', '/vms/i-0a/reboot'],
      ['PUT', '/vms/i-0a/auto-stop', { auto_stop_hours: 3 }],
      ['PUT', '/vms/i-0a/auto-start', { auto_start_on_mention: true }],
      ['POST', '/vms/i-0a/recreate', { haven_api_key: 'hk-1' }],
      ['PUT', '/vms/i-0a/owner', { owner: '@ann:example.org' }],
    ] as [string, string, unknown?][]) {
      const res = await api.request(method, path, { token, json })
      expect(res.status, `${method} ${path}`).toBe(403)
      expect(await res.json()).toEqual({ error: 'forbidden' })
    }
    expect(api.controlPlane.requests).toEqual([])
  })

  it('exists only under /_fabrium/v1', async () => {
    expect((await api.app.request('/vms')).status).toBe(404)
    expect((await api.app.request('/_fabrium/v1/vms')).status).toBe(401)
  })
})

describe('GET /vms', () => {
  it('GET /vms lists the agents of each VM', async () => {
    const store = fakeAgentStore(api.controlPlane)
    const record = (id: string, name: string, onVm: string | null) =>
      store.records.push({ id, name, owner: '@ann:example.org', description: '', model: 'glm-5-3', tag: null, project: null, vm: onVm, rooms: [] })
    record('a2', 'tester', 'lima')
    record('a1', 'reviewer', 'lima')
    record('p1', 'draft', null)
    // A replace: the old VM is shutting down, the new one is live. Only the live one lists the agents.
    const old = vm('lima', { id: 'i-0000000000000old0', state: 'shutting-down' })
    api.controlPlane.on('GET', '/v1/vms', jsonResponse(200, [vm('lima'), old, vm('kilo')]))
    const res = await api.request('GET', '/vms')
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual([
      {
        ...viewed(vm('lima')),
        auto_start_on_mention: false,
        agents: [
          { id: 'a1', name: 'reviewer', agent_id: '@lima.reviewer:example.org' },
          { id: 'a2', name: 'tester', agent_id: '@lima.tester:example.org' },
        ],
      },
      { ...viewed(old), auto_start_on_mention: false, agents: [] },
      { ...viewed(vm('kilo')), auto_start_on_mention: false, agents: [] },
    ])
  })

  it('sends the tenant key to the control plane and never returns or logs it', async () => {
    const logs = [
      vi.spyOn(console, 'log').mockImplementation(() => {}),
      vi.spyOn(console, 'warn').mockImplementation(() => {}),
      vi.spyOn(console, 'error').mockImplementation(() => {}),
    ]
    fakeAgentStore(api.controlPlane)
    api.controlPlane.on('GET', '/v1/vms', jsonResponse(200, [vm('lima')]))
    const res = await api.request('GET', '/vms')
    expect(api.controlPlane.requests[0]?.authorization).toBe(`Bearer ${CONTROL_PLANE_KEY}`)
    expect(await res.text()).not.toContain(CONTROL_PLANE_KEY)
    expect(JSON.stringify(logs.map((l) => l.mock.calls))).not.toContain(CONTROL_PLANE_KEY)
  })

  it('answers 502 when the control plane sends something that is not a list of VMs', async () => {
    for (const reply of [
      new Response('<html>', { status: 200 }),
      jsonResponse(200, [{ id: VM_ID, name: 'lima' }]),
      jsonResponse(200, [{ name: 'lima', state: 'running' }]),
    ]) {
      api.controlPlane.on('GET', '/v1/vms', reply)
      const res = await api.request('GET', '/vms')
      expect(res.status).toBe(502)
      expect(await res.json()).toEqual({ error: 'control plane sent an invalid response' })
    }
  })
})

describe('control plane errors', () => {
  it.each([
    [404, { error: 'not found' }],
    [409, { error: 'vm is stopped' }],
    [502, { error: 'ec2 failed' }],
  ])('passes %i and its body through', async (status, body) => {
    api.controlPlane.on('GET', '/v1/vms', jsonResponse(status, body))
    api.controlPlane.on('POST', `/v1/vms/${VM_ID}/stop`, jsonResponse(status, body))
    for (const res of [
      await api.request('GET', '/vms'),
      await api.request('POST', `/vms/${VM_ID}/stop`),
    ]) {
      expect(res.status).toBe(status)
      expect(await res.json()).toEqual(body)
    }
  })

  it('relays a body that is not JSON untouched', async () => {
    api.controlPlane.on(
      'GET',
      '/v1/vms',
      new Response('<html>Bad gateway</html>', { status: 502, headers: { 'content-type': 'text/html' } }),
    )
    api.controlPlane.on(
      'DELETE',
      `/v1/vms/${VM_ID}`,
      new Response('Payload Too Large', { status: 413, headers: { 'content-type': 'text/plain' } }),
    )
    const html = await api.request('GET', '/vms')
    expect([html.status, html.headers.get('content-type'), await html.text()]).toEqual([
      502,
      'text/html',
      '<html>Bad gateway</html>',
    ])
    const plain = await api.request('DELETE', `/vms/${VM_ID}`)
    expect([plain.status, plain.headers.get('content-type'), await plain.text()]).toEqual([
      413,
      'text/plain',
      'Payload Too Large',
    ])
  })

  it('answers 502 when the control plane is unreachable', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    api.controlPlane.on('GET', '/v1/vms', () => {
      throw new TypeError('fetch failed')
    })
    const res = await api.request('GET', '/vms')
    expect(res.status).toBe(502)
    expect(await res.json()).toEqual({ error: 'control plane unreachable' })
  })

  it('answers 502 when the control plane does not answer in time', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const slow = createTestApi({ controlPlaneTimeoutMs: 20 })
    try {
      slow.controlPlane.on(
        'GET',
        '/v1/vms',
        (req) =>
          new Promise<Response>((_, reject) =>
            req.signal?.addEventListener('abort', () => reject(req.signal?.reason)),
          ),
      )
      const res = await slow.request('GET', '/vms')
      expect(res.status).toBe(502)
      expect(await res.json()).toEqual({ error: 'control plane unreachable' })
    } finally {
      slow.cleanup()
    }
  })
})

describe('a control plane that stalls after its headers', () => {
  it.each([
    ['GET', '/vms', '/v1/vms'],
    ['GET', '/instance-types', '/v1/instance-types'],
    ['GET', '/agents', '/v1/vms'],
    ['POST', `/vms/${VM_ID}/stop`, `/v1/vms/${VM_ID}/stop`],
    ['DELETE', `/vms/${VM_ID}`, `/v1/vms/${VM_ID}`],
  ])('answers 502 control plane unreachable for %s %s, not 500', async (method, path, upstream) => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const slow = createTestApi({ controlPlaneTimeoutMs: 30 })
    try {
      slow.controlPlane.on(method, upstream, stalledResponse())
      const res = await slow.request(method, path)
      expect(res.status).toBe(502)
      expect(await res.json()).toEqual({ error: 'control plane unreachable' })
    } finally {
      slow.cleanup()
    }
  })
})

describe('PUT /vms/:id/auto-start', () => {
  it('turns auto-start on and off and GET /vms shows it', async () => {
    fakeAgentStore(api.controlPlane)
    api.controlPlane.on('GET', '/v1/vms', jsonResponse(200, [vm('lima')]))
    const on = await api.request('PUT', `/vms/${VM_ID}/auto-start`, { json: { auto_start_on_mention: true } })
    expect(on.status).toBe(200)
    expect(await on.json()).toEqual({ ...viewed(vm('lima')), auto_start_on_mention: true })
    const list = await api.request('GET', '/vms')
    expect(await list.json()).toEqual([{ ...viewed(vm('lima')), auto_start_on_mention: true, agents: [] }])
    const off = await api.request('PUT', `/vms/${VM_ID}/auto-start`, { json: { auto_start_on_mention: false } })
    expect(await off.json()).toEqual({ ...viewed(vm('lima')), auto_start_on_mention: false })
    expect((await (await api.request('GET', '/vms')).json())[0].auto_start_on_mention).toBe(false)
  })

  it('answers 400 without a boolean and 404 for an unknown VM', async () => {
    api.controlPlane.on('GET', '/v1/vms', jsonResponse(200, [vm('lima')]))
    expect((await api.request('PUT', `/vms/${VM_ID}/auto-start`, { json: {} })).status).toBe(400)
    expect((await api.request('PUT', '/vms/i-other/auto-start', { json: { auto_start_on_mention: true } })).status).toBe(404)
  })
})

describe('proxy routes', () => {
  it('GET /instance-types returns the list of the control plane', async () => {
    const types = [{ name: 't3a.medium', vcpus: 2, memory_mib: 4096, sev_snp: false, default: true }]
    api.controlPlane.on('GET', '/v1/instance-types', jsonResponse(200, types))
    const res = await api.request('GET', '/instance-types')
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual(types)
  })

  it.each(['start', 'stop', 'reboot'])('POST /vms/:id/%s proxies and returns 202', async (action) => {
    api.controlPlane.on('POST', `/v1/vms/${VM_ID}/${action}`, jsonResponse(202, vm('lima')))
    const res = await api.request('POST', `/vms/${VM_ID}/${action}`)
    expect(res.status).toBe(202)
    expect(await res.json()).toEqual(viewed(vm('lima')))
    expect(api.controlPlane.requests.at(-1)).toMatchObject({
      method: 'POST',
      path: `/v1/vms/${VM_ID}/${action}`,
    })
  })

  it('POST /vms/:id/start forwards auto_stop_hours as the body', async () => {
    api.controlPlane.on('POST', `/v1/vms/${VM_ID}/start`, jsonResponse(202, vm('lima')))
    const res = await api.request('POST', `/vms/${VM_ID}/start`, { json: { auto_stop_hours: 6 } })
    expect(res.status).toBe(202)
    expect(api.controlPlane.requests.at(-1)?.body).toEqual({ auto_stop_hours: 6 })
  })

  it('POST /vms/:id/start without a body forwards no body', async () => {
    api.controlPlane.on('POST', `/v1/vms/${VM_ID}/start`, jsonResponse(202, vm('lima')))
    await api.request('POST', `/vms/${VM_ID}/start`)
    expect(api.controlPlane.requests.at(-1)?.body).toBeUndefined()
  })

  it.each([0, 169, 1.5, '12'])('POST /vms/:id/start answers 400 for auto_stop_hours %j', async (hours) => {
    const before = api.controlPlane.requests.length
    const res = await api.request('POST', `/vms/${VM_ID}/start`, { json: { auto_stop_hours: hours } })
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: expect.any(String) })
    expect(api.controlPlane.requests.length).toBe(before)
  })

  it('DELETE /vms/:id proxies and returns an empty 202', async () => {
    api.controlPlane.on('DELETE', `/v1/vms/${VM_ID}`, new Response(null, { status: 202 }))
    const res = await api.request('DELETE', `/vms/${VM_ID}`)
    expect(res.status).toBe(202)
    expect(await res.text()).toBe('')
  })

  it('encodes the VM id in the upstream path', async () => {
    await api.request('POST', '/vms/a%2F..%2Fb/start')
    expect(api.controlPlane.requests.at(-1)?.path).toBe('/v1/vms/a%2F..%2Fb/start')
  })
})
