import { Hono } from 'hono'
import { bearerToken } from './auth.js'
import { findVmByToken } from './bundle.js'
import { ApiError, apiErrorHandler } from './errors.js'
import type { VmGithubToken } from './github-app.js'

export interface VmGithubTokenDeps {
  workstationsDir: string
  /** Undefined when the daemon has no GitHub App. */
  githubApp?: { vmToken(): Promise<VmGithubToken> }
}

/**
 * `POST /vm/github-token` for agent VMs, not browsers: the VM token of the bundle (`MATRIX_AS_TOKEN`) as the
 * bearer. A VM made with "GitHub App" gets an installation token; every other caller gets nothing.
 */
export function vmGithubTokenRoutes(deps: VmGithubTokenDeps): Hono {
  const app = new Hono()
  app.onError(apiErrorHandler)
  app.post('/github-token', async (c) => {
    const token = bearerToken(c.req.header('authorization'))
    if (!token) throw new ApiError(401, { error: 'missing VM token' })
    const vm = await findVmByToken(deps.workstationsDir, token)
    if (!vm) throw new ApiError(401, { error: 'invalid VM token' })
    if (!vm.githubApp) throw new ApiError(403, { error: `${vm.vm} does not use the GitHub App` })
    if (!deps.githubApp) throw new ApiError(503, { error: 'this instance has no GitHub App' })
    const body = await deps.githubApp.vmToken()
    c.header('cache-control', 'no-store')
    return c.json(body)
  })
  return app
}
