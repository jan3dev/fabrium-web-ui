import { createHash, timingSafeEqual } from 'node:crypto'
import { join } from 'node:path'
import { Hono } from 'hono'
import { bearerToken } from './auth.js'
import { envVar, hasGithubApp, listBundleNames, readBundleEnv } from './bundle.js'
import { ApiError, apiErrorHandler } from './errors.js'
import type { VmTokenSource } from './github-app.js'

export interface VmGithubTokenDeps {
  workstationsDir: string
  /** Undefined when the daemon has no GitHub App. */
  tokens?: VmTokenSource
}

const sha256 = (value: string) => createHash('sha256').update(value).digest()

/**
 * The VM name whose bundle holds this VM token, and whether it uses the GitHub App; null for any other token.
 * Every bundle is compared, in constant time, so the answer time does not tell how much of a token matched.
 */
export async function findVmByToken(
  root: string,
  token: string,
): Promise<{ vm: string; usesGithubApp: boolean } | null> {
  const wanted = sha256(token)
  let found: string | null = null
  for (const name of await listBundleNames(root)) {
    const env = await readBundleEnv(join(root, name))
    const asToken = env === null ? undefined : envVar(env, 'MATRIX_AS_TOKEN')
    if (asToken !== undefined && timingSafeEqual(sha256(asToken), wanted)) found = name
  }
  if (found === null) return null
  return { vm: found, usesGithubApp: await hasGithubApp(join(root, found)) }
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
    if (!vm.usesGithubApp) throw new ApiError(403, { error: `${vm.vm} does not use the GitHub App` })
    if (!deps.tokens) throw new ApiError(503, { error: 'this instance has no GitHub App' })
    const body = await deps.tokens.vmToken()
    c.header('cache-control', 'no-store')
    return c.json(body)
  })
  return app
}
