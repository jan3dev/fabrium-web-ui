import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { FACTORY_TOKEN, createTestApi, jsonResponse, stalledResponse } from './test-api.js'

const RUNS = {
  runs: [{ repo: 'acme/sandbox', issue: 3, state: 'done', pr: 30, cost_usd: 1.5 }],
  queue: [],
  summary: { total: { finished: 1, merged: 1 }, repos: {} },
}

let api: ReturnType<typeof createTestApi>
beforeEach(() => {
  api = createTestApi()
})
afterEach(() => api.cleanup())

describe('GET /factory/runs', () => {
  it('passes the factory answer to an admin, with the factory token', async () => {
    api.factory.reply = jsonResponse(200, RUNS)
    const res = await api.request('GET', '/factory/runs')
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual(RUNS)
    expect(api.factory.requests).toEqual([
      expect.objectContaining({ path: '/v1/factory/runs', authorization: `Bearer ${FACTORY_TOKEN}` }),
    ])
  })

  it('passes on the filters state, repo, since, and until, and no other parameter', async () => {
    await api.request('GET', '/factory/runs?repo=acme%2Fsandbox&since=100&until=200&state=done&token=x')
    expect(api.factory.requests.map((r) => r.path)).toEqual([
      '/v1/factory/runs?state=done&repo=acme%2Fsandbox&since=100&until=200',
    ])
  })

  it('answers 404 when the factory is not configured', async () => {
    api.cleanup()
    api = createTestApi({ factory: undefined })
    const res = await api.request('GET', '/factory/runs')
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual({ error: 'the factory is not configured' })
  })

  it('answers 502 when the factory cannot be reached', async () => {
    api.factory.reply = () => {
      throw new TypeError('fetch failed')
    }
    const res = await api.request('GET', '/factory/runs')
    expect(res.status).toBe(502)
    expect(await res.json()).toEqual({ error: 'factory unreachable' })
  })

  it('answers 502 when the factory stalls in its body', async () => {
    api.cleanup()
    api = createTestApi({ factoryTimeoutMs: 50 })
    api.factory.reply = stalledResponse()
    const res = await api.request('GET', '/factory/runs')
    expect(res.status).toBe(502)
    expect(await res.json()).toEqual({ error: 'factory unreachable' })
  })

  it.each([
    [401, 'the factory refused FABRIUM_FACTORY_TOKEN_FILE'],
    [404, 'the factory run API is off: set FACTORY_API_TOKEN in the factory'],
  ])('answers 502 when the factory answers %i', async (status, error) => {
    api.factory.reply = jsonResponse(status, { error: 'x' })
    const res = await api.request('GET', '/factory/runs')
    expect(res.status).toBe(502)
    expect(await res.json()).toEqual({ error })
  })

  it('passes on a 400 for a bad filter', async () => {
    api.factory.reply = jsonResponse(400, { error: 'unknown state `bogus`' })
    const res = await api.request('GET', '/factory/runs?state=bogus')
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: 'unknown state `bogus`' })
  })

  it('passes the answer to an owner', async () => {
    api.fake.joinSpace('@olga:example.org', 100)
    const res = await api.request('GET', '/factory/runs', { token: api.fake.openIdToken('@olga:example.org') })
    expect(res.status).toBe(200)
  })

  it.each([
    ['a vm-creator', 70],
    ['an agents-manager', 40],
  ])('answers 403 to %s, without asking the factory', async (_name, level) => {
    api.fake.joinSpace('@vic:example.org', level)
    const res = await api.request('GET', '/factory/runs', { token: api.fake.openIdToken('@vic:example.org') })
    expect(res.status).toBe(403)
    expect(await res.json()).toEqual({ error: 'forbidden' })
    expect(api.factory.requests).toEqual([])
  })
})
