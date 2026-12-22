import { AGENT_NAME_RE } from './bundle.js'

export interface BootstrapFile {
  path: string
  mode: string
  owner: string
  content: string
}

export interface BootstrapPayload {
  files: BootstrapFile[]
  script: string
}

/** How a VM reaches GitHub: a pasted token, or short-lived tokens of the daemon's GitHub App. */
export type GithubAccess = { kind: 'token'; token: string } | { kind: 'app' }

/** The payload of contracts section 4. The VM reads its agents from the control plane. */
export interface PayloadInput {
  /** The bundle `.env`, as written on the central box. */
  env: string
  havenApiKey: string
  /** Absent: the VM has no GitHub access. */
  github?: GithubAccess
  /** Full commit of the running zooid image; the VM checks it out. */
  commit: string
  /** The user who asked for the VM. The new agent greets them in a direct message once it works. */
  creator?: string
  /** The agent that the VM is created for: the test turn and the greeting run as it. */
  agent?: string
}

export const FULL_COMMIT_RE = /^[0-9a-f]{40}$/
// The creator goes into the secrets file and, on the VM, into a JSON body: only a plain user ID may pass.
const USER_ID_RE = /^@[a-z0-9._=/+-]+:[A-Za-z0-9.-]+(:[0-9]+)?$/

/** True for a user ID in the strict grammar, the only kind that may reach the VM. */
export const isStrictUserId = (userId: string): boolean => USER_ID_RE.test(userId)

// The secret values that configure-agent.sh refuses for secrets.env (its `for key in $VARS` loop).
const VM_REFUSES = /[\n\r\\]|^["']/

/** Why the VM script would refuse this secret, in the words of the script, or undefined. `name` is the field or variable. */
export function secretProblem(value: string, name: string): string | undefined {
  return VM_REFUSES.test(value)
    ? `${name} has a line break, a backslash or a leading quote: secrets.env cannot hold it as KEY=value`
    : undefined
}

const ZOOID_DIR = '/home/ubuntu/zooid'
const SECRETS_PATH = '/run/fabrium-agent-secrets.env'

/** `'value'` for a shell `source`: each `'` in the value becomes `'\''`. */
export function shellQuote(value: string): string {
  return `'${value.replaceAll("'", "'\\''")}'`
}

// One array entry per line: a template literal would expand `${uid}` and drop the `\` continuation.
const setupScript = (commit: string, greet: boolean): string =>
  [
    '#!/bin/bash',
    'set -euo pipefail',
    'uid="$(id -u ubuntu)"',
    'for _ in $(seq 60); do',
    '  systemctl is-active --quiet "user@${uid}.service" && break',
    '  sleep 2',
    'done',
    'as_ubuntu() {',
    '  sudo -u ubuntu -H env XDG_RUNTIME_DIR="/run/user/${uid}" \\',
    '    DBUS_SESSION_BUS_ADDRESS="unix:path=/run/user/${uid}/bus" "$@"',
    '}',
    "trap 'rm -f /run/fabrium-agent-secrets.env' EXIT",
    // The commit first: the VM then runs the provision.sh of that commit, not the one of the image.
    `as_ubuntu bash -lc 'git -C ~/fabrium-web-ui fetch --quiet origin ${commit}'`,
    `as_ubuntu bash -lc 'git -C ~/fabrium-web-ui checkout --quiet --detach ${commit}'`,
    `as_ubuntu bash -lc 'bash ~/fabrium-web-ui/deploy/agent-vm/provision.sh --ref ${commit}'`,
    "as_ubuntu bash -lc 'set -a; . /run/fabrium-agent-secrets.env; set +a; bash ~/fabrium-web-ui/deploy/agent-vm/configure-agent.sh'",
    // The greeting is a courtesy: its failure must not fail the setup.
    ...(greet
      ? [
          "as_ubuntu bash -lc 'set -a; . /run/fabrium-agent-secrets.env; set +a; bash ~/fabrium-web-ui/deploy/agent-vm/greet-creator.sh' ||",
          "  echo 'greet-creator.sh failed: the agent works without its first message'",
        ]
      : []),
    '',
  ].join('\n')

export function buildPayload(input: PayloadInput): BootstrapPayload {
  // The commit goes into a shell command: only a full hash may pass.
  if (!FULL_COMMIT_RE.test(input.commit)) {
    throw new Error('commit must be a full 40-character commit hash')
  }
  if (input.creator !== undefined && !isStrictUserId(input.creator)) {
    throw new Error('creator must be a Matrix user ID')
  }
  // The agent name goes into a file that the VM sources.
  if (input.agent !== undefined && !AGENT_NAME_RE.test(input.agent)) {
    throw new Error('agent must be an agent name')
  }
  const secrets: [string, string][] = [['HAVEN_API_KEY', input.havenApiKey]]
  if (input.github?.kind === 'token') secrets.push(['GH_TOKEN', input.github.token])
  if (input.github?.kind === 'app') secrets.push(['FABRIUM_GITHUB_APP', '1'])
  if (input.creator !== undefined) secrets.push(['FABRIUM_CREATOR', input.creator])
  if (input.agent !== undefined) secrets.push(['FABRIUM_AGENT', input.agent])

  const file = (path: string, content: string): BootstrapFile => ({
    path,
    mode: '600',
    owner: 'ubuntu',
    content,
  })
  return {
    files: [
      file(`${ZOOID_DIR}/.env`, input.env),
      file(SECRETS_PATH, secrets.map(([key, value]) => `${key}=${shellQuote(value)}\n`).join('')),
    ],
    script: setupScript(input.commit, input.creator !== undefined),
  }
}
