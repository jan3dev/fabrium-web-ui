import { createPrivateKey, createSign, type KeyObject } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { ApiError } from './errors.js'

/**
 * The GitHub App that agent VMs push and open pull requests with (deploy/README.md, "GitHub App for VMs").
 * The private key stays in the daemon: a VM gets installation tokens only, which GitHub ends after one hour.
 */
export interface GithubAppConfig {
  appId: string
  privateKey: KeyObject
  /** FABRIUM_GITHUB_APP_INSTALLATION_ID; without it, the App must have exactly one installation. */
  installationId?: string
}

/**
 * What a VM token may do. Only permissions the App has can be asked for: GitHub answers 422 for any other,
 * so the App needs at least these. No `workflows`: a push that changes `.github/workflows/` is refused.
 */
export const VM_PERMISSIONS = {
  contents: 'write',
  pull_requests: 'write',
  issues: 'write',
  checks: 'read',
  metadata: 'read',
} as const

const DIGITS_RE = /^[0-9]{1,20}$/

/**
 * The App settings from the environment, or undefined when FABRIUM_GITHUB_APP_ID and
 * FABRIUM_GITHUB_APP_KEY_FILE are both unset. A wrong setting stops the daemon at start;
 * messages never hold the key.
 */
export function loadGithubAppConfig(
  env: NodeJS.ProcessEnv = process.env,
  readFile: (path: string) => string = (path) => readFileSync(path, 'utf8'),
): GithubAppConfig | undefined {
  const appId = env.FABRIUM_GITHUB_APP_ID?.trim()
  const keyFile = env.FABRIUM_GITHUB_APP_KEY_FILE?.trim()
  if (!appId && !keyFile) return undefined
  if (!appId) throw new Error('FABRIUM_GITHUB_APP_KEY_FILE is set, but FABRIUM_GITHUB_APP_ID is not')
  if (!keyFile) throw new Error('FABRIUM_GITHUB_APP_ID is set, but FABRIUM_GITHUB_APP_KEY_FILE is not')
  if (!DIGITS_RE.test(appId)) throw new Error('FABRIUM_GITHUB_APP_ID must be the numeric App ID')
  const installationId = env.FABRIUM_GITHUB_APP_INSTALLATION_ID?.trim() || undefined
  if (installationId !== undefined && !DIGITS_RE.test(installationId)) {
    throw new Error('FABRIUM_GITHUB_APP_INSTALLATION_ID must be a number')
  }
  let pem: string
  try {
    pem = readFile(keyFile)
  } catch (err) {
    throw new Error(`FABRIUM_GITHUB_APP_KEY_FILE: cannot read ${keyFile}: ${(err as Error).message}`)
  }
  let privateKey: KeyObject
  try {
    privateKey = createPrivateKey(pem)
  } catch {
    throw new Error(`FABRIUM_GITHUB_APP_KEY_FILE: ${keyFile} is not a PEM private key`)
  }
  if (privateKey.asymmetricKeyType !== 'rsa') {
    throw new Error(`FABRIUM_GITHUB_APP_KEY_FILE: ${keyFile} is not an RSA key, as GitHub generates`)
  }
  return { appId, privateKey, ...(installationId ? { installationId } : {}) }
}

export interface VmGithubToken {
  token: string
  /** ISO 8601, from GitHub. */
  expires_at: string
  /** The git author of the App's bot user. */
  git_user_name: string
  git_user_email: string
}

/** Hands out the installation tokens that VMs push with. */
export interface VmTokenSource {
  vmToken(): Promise<VmGithubToken>
}

export interface GithubAppDeps extends GithubAppConfig {
  fetch: typeof fetch
  apiUrl?: string
  now?: () => number
  timeoutMs?: number
}

const base64url = (data: string | Buffer) => Buffer.from(data).toString('base64url')

// Handed out while it has this much life left; GitHub gives one hour.
const MIN_LIFE_MS = 15 * 60_000

/** Installation tokens of the App, cached until they near their end. One token serves every VM. */
export function createGithubApp(deps: GithubAppDeps): VmTokenSource {
  const apiUrl = (deps.apiUrl ?? 'https://api.github.com').replace(/\/+$/, '')
  const now = deps.now ?? Date.now
  let installationId = deps.installationId
  let identity: Pick<VmGithubToken, 'git_user_name' | 'git_user_email'> | undefined
  let cached: VmGithubToken | undefined
  let inFlight: Promise<VmGithubToken> | undefined

  /** A JWT under GitHub's ten-minute limit, issued a minute early against clock skew. */
  function appJwt(): string {
    const iat = Math.floor(now() / 1000) - 60
    const header = base64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))
    const claims = base64url(JSON.stringify({ iat, exp: iat + 9 * 60, iss: deps.appId }))
    const signature = createSign('RSA-SHA256').update(`${header}.${claims}`).sign(deps.privateKey)
    return `${header}.${claims}.${base64url(signature)}`
  }

  async function github(method: string, path: string, body?: unknown): Promise<unknown> {
    let res: Response
    try {
      res = await deps.fetch(`${apiUrl}${path}`, {
        method,
        headers: {
          accept: 'application/vnd.github+json',
          authorization: `Bearer ${appJwt()}`,
          'x-github-api-version': '2022-11-28',
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(deps.timeoutMs ?? 15_000),
      })
    } catch (err) {
      throw new ApiError(502, { error: `GitHub did not answer ${method} ${path}: ${(err as Error).message}` })
    }
    const text = await res.text()
    if (!res.ok) {
      // GitHub's message names the problem (a missing permission, a removed installation) and holds no secret.
      let message = ''
      try {
        message = String((JSON.parse(text) as { message?: unknown }).message ?? '')
      } catch {
        // not JSON
      }
      throw new ApiError(502, { error: `GitHub answered ${res.status} to ${method} ${path}${message ? `: ${message}` : ''}` })
    }
    try {
      return JSON.parse(text)
    } catch {
      throw new ApiError(502, { error: `GitHub sent a body that is not JSON for ${method} ${path}` })
    }
  }

  async function resolveInstallation(): Promise<string> {
    if (installationId) return installationId
    const list = await github('GET', '/app/installations?per_page=2')
    const ids = Array.isArray(list) ? list.map((i) => (i as { id?: unknown }).id) : []
    if (ids.length !== 1 || typeof ids[0] !== 'number') {
      throw new ApiError(503, {
        error: `the GitHub App has ${ids.length === 0 ? 'no installation' : 'more than one installation'}: set FABRIUM_GITHUB_APP_INSTALLATION_ID`,
      })
    }
    installationId = String(ids[0])
    return installationId
  }

  /** The App's bot user, `<slug>[bot]`, and its noreply address: the git author on the VMs. */
  async function resolveIdentity(): Promise<NonNullable<typeof identity>> {
    if (identity) return identity
    const app = (await github('GET', '/app')) as { slug?: unknown }
    if (typeof app.slug !== 'string' || app.slug === '') {
      throw new ApiError(502, { error: 'GitHub sent no slug for the App' })
    }
    const login = `${app.slug}[bot]`
    const user = (await github('GET', `/users/${encodeURIComponent(login)}`)) as { id?: unknown }
    if (typeof user.id !== 'number') throw new ApiError(502, { error: `GitHub sent no id for ${login}` })
    identity = { git_user_name: login, git_user_email: `${user.id}+${login}@users.noreply.github.com` }
    return identity
  }

  async function mint(): Promise<VmGithubToken> {
    const id = await resolveInstallation()
    const who = await resolveIdentity()
    const body = (await github('POST', `/app/installations/${id}/access_tokens`, { permissions: VM_PERMISSIONS })) as {
      token?: unknown
      expires_at?: unknown
    }
    if (typeof body.token !== 'string' || body.token === '' || typeof body.expires_at !== 'string') {
      throw new ApiError(502, { error: 'GitHub sent no installation token' })
    }
    return { token: body.token, expires_at: body.expires_at, ...who }
  }

  return {
    async vmToken() {
      if (cached && Date.parse(cached.expires_at) - now() > MIN_LIFE_MS) return cached
      // VMs that ask together share one request to GitHub.
      inFlight ??= mint().finally(() => {
        inFlight = undefined
      })
      cached = await inFlight
      return cached
    },
  }
}
