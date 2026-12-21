import type { Hono } from 'hono'
import { isAdmin, type Caller } from './auth.js'
import type { FactoryConfig } from './config.js'
import { describeFailure } from './control-plane.js'
import { ApiError } from './errors.js'

const FILTERS = ['state', 'repo', 'since', 'until'] as const

export interface FactoryDeps {
  factory?: FactoryConfig
  fetch: typeof fetch
  timeoutMs?: number
}

/** `GET /factory/runs`: the software factory's runs and metrics, for the operators (admin and owner) only. */
export function factoryRoutes(app: Hono<{ Variables: { caller: Caller } }>, deps: FactoryDeps): void {
  app.get('/factory/runs', async (c) => {
    if (!isAdmin(c.get('caller').role)) throw new ApiError(403, { error: 'forbidden' })
    const factory = deps.factory
    if (!factory) throw new ApiError(404, { error: 'the factory is not configured' })
    const query = new URLSearchParams()
    for (const name of FILTERS) {
      const value = c.req.query(name)
      if (value !== undefined) query.set(name, value)
    }
    const search = query.size > 0 ? `?${query}` : ''
    let status: number
    let contentType: string | null
    let text: string
    // The timeout covers the body too: a factory that sends its headers and then stalls fails the same way.
    try {
      const upstream = await deps.fetch(`${factory.url}/v1/factory/runs${search}`, {
        headers: { Authorization: `Bearer ${factory.token}` },
        signal: AbortSignal.timeout(deps.timeoutMs ?? 10_000),
      })
      status = upstream.status
      contentType = upstream.headers.get('content-type')
      text = await upstream.text()
    } catch (err) {
      console.warn(`[fabrium] factory unreachable: ${describeFailure(err)}`)
      throw new ApiError(502, { error: 'factory unreachable' })
    }
    // Passed on, either would read as the caller's own 401 or as "no access" in the browser.
    if (status === 401) throw new ApiError(502, { error: 'the factory refused FABRIUM_FACTORY_TOKEN_FILE' })
    if (status === 404) {
      throw new ApiError(502, { error: 'the factory run API is off: set FACTORY_API_TOKEN in the factory' })
    }
    return new Response(text, { status, headers: { 'content-type': contentType ?? 'application/json' } })
  })
}
