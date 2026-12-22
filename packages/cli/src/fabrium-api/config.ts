import { readFileSync } from 'node:fs'
import { loadGithubAppConfig, type GithubAppConfig } from './github-app.js'
import { secretProblem } from './payload.js'

export interface FabriumApiConfig {
  /** Base URL of the control plane, without a trailing slash. */
  controlPlaneUrl: string
  /** The tenant API key. It never leaves the daemon. */
  controlPlaneKey: string
  /** FABRIUM_HAVEN_MODEL: the model that the agent dialog selects first, when it is on the Haven list. */
  havenModel?: string
  /** Rooms of a new agent: `#alias`, `#alias:server`, or `!id:server`. */
  vmRooms: string[]
  /** Full commit of the running image (`ZOOID_COMMIT`). */
  zooidCommit?: string
  /** Public URL of the homeserver, for the bundle of a VM. */
  homeserverUrl: string
  /** The instance directory: it holds `workstations/` and the tuwunel registrations. */
  zooidHome: string
  /** The GitHub App that VMs may push with, when it is configured. */
  githubApp?: GithubAppConfig
  /** The software factory's run API. Unset: `GET /factory/runs` answers 404. */
  factory?: FactoryConfig
}

export interface FactoryConfig {
  /** Base URL of the software factory, without a trailing slash. */
  url: string
  /** Its `FACTORY_API_TOKEN`. It never leaves the daemon. */
  token: string
}

// The rules of deploy/add-workstation.sh for --room.
const ROOM_RE = /^[#!][^\s'",\\]+$/
const KEY_RE = /^[\x21-\x7e]+$/
// The URL goes into the bundle `.env` as it is: no whitespace, quote, `$`, or backtick.
const SAFE_URL_RE = /^https?:\/\/[^\s'"\\$`]+$/

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]'])

/** The create request sends the Haven and GitHub secrets: plain http is for a control plane on this host only. */
function controlPlaneUrl(value: string, name: string): void {
  let url: URL | undefined
  try {
    url = new URL(value)
  } catch {
    // reported below
  }
  if (url?.protocol !== 'https:' && !(url?.protocol === 'http:' && LOOPBACK_HOSTS.has(url.hostname))) {
    throw new Error(`${name} must be an https URL (http only for localhost): the payload holds secrets`)
  }
}

/**
 * The VM management settings from the environment, or undefined when the
 * control plane URL or its key file is not set (the API is then not mounted).
 * A setting that is wrong stops the daemon at start. Messages never hold the key.
 */
export function loadFabriumApiConfig(
  env: NodeJS.ProcessEnv = process.env,
  readFile: (path: string) => string = (path) => readFileSync(path, 'utf8'),
): FabriumApiConfig | undefined {
  const url = env.FABRIUM_CONTROL_PLANE_URL
  const keyFile = env.FABRIUM_CONTROL_PLANE_KEY_FILE
  if (!url || !keyFile) return undefined

  controlPlaneUrl(url, 'FABRIUM_CONTROL_PLANE_URL')
  const zooidHome = env.ZOOID_HOME
  if (!zooidHome) throw new Error('VM management needs ZOOID_HOME, the instance directory')
  const homeserverUrl = env.HOMESERVER_URL
  if (!homeserverUrl || !SAFE_URL_RE.test(homeserverUrl)) {
    throw new Error('VM management needs HOMESERVER_URL, the public URL of the homeserver')
  }
  const rooms = (env.FABRIUM_VM_ROOMS ?? '')
    .split(',')
    .map((room) => room.trim())
    .filter(Boolean)
  for (const room of rooms) {
    if (!ROOM_RE.test(room)) {
      throw new Error(
        `FABRIUM_VM_ROOMS: "${room}" is not a room. Use #alias or !id, without spaces, quotes, commas, or backslashes`,
      )
    }
  }

  const key = readSecret(readFile, 'FABRIUM_CONTROL_PLANE_KEY_FILE', keyFile, 'key')

  // Only the default of GET /models now; the old start check stays, so a refused value stays refused.
  const havenModel = env.FABRIUM_HAVEN_MODEL?.trim() || undefined
  const modelProblem = havenModel && secretProblem(havenModel, 'FABRIUM_HAVEN_MODEL')
  if (modelProblem) throw new Error(modelProblem)
  const githubApp = loadGithubAppConfig(env, readFile)

  return {
    controlPlaneUrl: url.replace(/\/+$/, ''),
    controlPlaneKey: key,
    havenModel,
    vmRooms: rooms.length > 0 ? rooms : ['#general'],
    zooidCommit: env.ZOOID_COMMIT?.trim() || undefined,
    homeserverUrl,
    zooidHome,
    ...(githubApp ? { githubApp } : {}),
    factory: loadFactoryConfig(env, readFile),
  }
}

/** The factory's URL and token: both or neither. In a file, not in the environment, which the agents inherit. */
function loadFactoryConfig(env: NodeJS.ProcessEnv, readFile: (path: string) => string): FactoryConfig | undefined {
  const url = env.FABRIUM_FACTORY_URL
  const tokenFile = env.FABRIUM_FACTORY_TOKEN_FILE
  if (!url && !tokenFile) return undefined
  if (!url) throw new Error('FABRIUM_FACTORY_TOKEN_FILE is set: FABRIUM_FACTORY_URL is needed too')
  if (!tokenFile) throw new Error('FABRIUM_FACTORY_URL is set: FABRIUM_FACTORY_TOKEN_FILE is needed too')
  // Plain http is fine: the factory is on the compose network of this host.
  if (!/^https?:\/\/[^\s]+$/.test(url) || !URL.canParse(url)) {
    throw new Error('FABRIUM_FACTORY_URL must be an http or https URL')
  }
  return {
    url: url.replace(/\/+$/, ''),
    token: readSecret(readFile, 'FABRIUM_FACTORY_TOKEN_FILE', tokenFile, 'token'),
  }
}

/** The single-line secret in `path`. Messages name the variable and the path, never the secret. */
function readSecret(readFile: (path: string) => string, name: string, path: string, what: string): string {
  let secret: string
  try {
    secret = readFile(path).trim()
  } catch (err) {
    throw new Error(`${name}: cannot read ${path}: ${(err as Error).message}`)
  }
  if (!secret) throw new Error(`${name}: ${path} is empty`)
  // A header takes printable ASCII only, and Node's error for a bad value quotes it: the secret.
  if (!KEY_RE.test(secret)) {
    throw new Error(
      `${name}: ${path} must hold the ${what} only: printable ASCII, with no space and no line break`,
    )
  }
  return secret
}
