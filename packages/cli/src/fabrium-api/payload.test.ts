import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { buildPayload, FULL_COMMIT_RE, shellQuote, type PayloadInput } from './payload.js'

const commit = '0123456789abcdef0123456789abcdef01234567'
const input: PayloadInput = {
  env: 'WORKSTATION=lima\n',
  havenApiKey: 'hk',
  github: { kind: 'token', token: 'gh' },
  commit,
}

// The script of contracts section 4, one array entry per line. With a creator, a greeting step ends it.
const expectedScript = (ref: string, greet = false) =>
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
    `as_ubuntu bash -lc 'git -C ~/fabrium-web-ui fetch --quiet origin ${ref}'`,
    `as_ubuntu bash -lc 'git -C ~/fabrium-web-ui checkout --quiet --detach ${ref}'`,
    `as_ubuntu bash -lc 'bash ~/fabrium-web-ui/deploy/agent-vm/provision.sh --ref ${ref}'`,
    "as_ubuntu bash -lc 'set -a; . /run/fabrium-agent-secrets.env; set +a; bash ~/fabrium-web-ui/deploy/agent-vm/configure-agent.sh'",
    ...(greet
      ? [
          "as_ubuntu bash -lc 'set -a; . /run/fabrium-agent-secrets.env; set +a; bash ~/fabrium-web-ui/deploy/agent-vm/greet-creator.sh' ||",
          "  echo 'greet-creator.sh failed: the agent works without its first message'",
        ]
      : []),
    '',
  ].join('\n')

describe('buildPayload', () => {
  it('has the two files of section 4 and no zooid.yaml', () => {
    const { files } = buildPayload(input)
    expect(files.map((f) => f.path)).toEqual(['/home/ubuntu/zooid/.env', '/run/fabrium-agent-secrets.env'])
    expect(files.every((f) => f.owner === 'ubuntu' && f.mode === '600')).toBe(true)
    expect(files[0]!.content).toBe(input.env)
  })

  it('the secrets file has HAVEN_API_KEY, and GH_TOKEN, FABRIUM_CREATOR and FABRIUM_AGENT only when given', () => {
    const all = buildPayload({ ...input, creator: '@ann:example.org', agent: 'reviewer' })
    expect(all.files[1]!.content).toBe(
      "HAVEN_API_KEY='hk'\nGH_TOKEN='gh'\nFABRIUM_CREATOR='@ann:example.org'\nFABRIUM_AGENT='reviewer'\n",
    )
    expect(buildPayload({ ...input, github: undefined }).files[1]!.content).toBe("HAVEN_API_KEY='hk'\n")
  })

  it('a VM with the GitHub App gets FABRIUM_GITHUB_APP and no GH_TOKEN', () => {
    expect(buildPayload({ ...input, github: { kind: 'app' } }).files[1]!.content).toBe(
      "HAVEN_API_KEY='hk'\nFABRIUM_GITHUB_APP='1'\n",
    )
  })

  it('has no HAVEN_MODEL', () => {
    const payload = buildPayload({ ...input, creator: '@ann:example.org', agent: 'reviewer' })
    expect(JSON.stringify(payload)).not.toContain('HAVEN_MODEL')
  })

  it('builds the script of contracts section 4 with the commit', () => {
    expect(buildPayload(input).script).toBe(expectedScript(commit))
  })

  it('the script checks out the commit before provision.sh', () => {
    const lines = buildPayload(input).script.split('\n')
    const at = (text: string) => lines.findIndex((line) => line.includes(text))
    const fetch = at(`git -C ~/fabrium-web-ui fetch --quiet origin ${commit}`)
    const checkout = at(`checkout --quiet --detach ${commit}`)
    const provision = at('provision.sh')
    expect(fetch).toBeGreaterThan(-1)
    expect(fetch).toBeLessThan(checkout)
    expect(checkout).toBeLessThan(provision)
    // As ubuntu, in a login shell: `~` is the home of ubuntu, not of root.
    for (const i of [fetch, checkout]) expect(lines[i]).toMatch(/^as_ubuntu bash -lc 'git -C ~\//)
  })

  it('adds the creator to the secrets and a greeting step that cannot fail the setup', () => {
    const payload = buildPayload({ ...input, creator: '@ann:example.org' })
    expect(payload.files[1]!.content).toBe("HAVEN_API_KEY='hk'\nGH_TOKEN='gh'\nFABRIUM_CREATOR='@ann:example.org'\n")
    expect(payload.script).toBe(expectedScript(commit, true))
  })

  it('without a creator, the script has no greeting', () => {
    expect(buildPayload({ ...input, agent: 'reviewer' }).script).not.toContain('greet-creator.sh')
  })

  // It goes into a file that the VM sources in a shell.
  it.each(['', 'Reviewer', '1abc', "x'; id", 'a'.repeat(33)])('refuses the agent name %j', (agent) => {
    expect(() => buildPayload({ ...input, agent })).toThrow(/agent/)
  })

  it.each(['', 'ann', '@ann', '@Ann:example.org', "@ann:example.org'; id", '@ann:example.org\n'])(
    'rejects the creator %j',
    (creator) => {
      expect(() => buildPayload({ ...input, creator })).toThrow(/creator/)
    },
  )

  it.each(['', 'abc123', 'main', `${'a'.repeat(40)};id`, 'A'.repeat(40)])(
    'rejects the commit %j',
    (bad) => {
      expect(() => buildPayload({ ...input, commit: bad })).toThrow(/commit/)
    },
  )
})

describe('shellQuote', () => {
  it("quotes a single quote as '\\''", () => {
    expect(shellQuote("a'b")).toBe("'a'\\''b'")
  })

  const sourced = (value: string, name: 'HAVEN_API_KEY' | 'GH_TOKEN') => {
    const dir = mkdtempSync(join(tmpdir(), 'fabrium-payload-'))
    try {
      const file = join(dir, 'secrets.env')
      writeFileSync(
        file,
        buildPayload({ ...input, havenApiKey: value, github: { kind: 'token', token: value } }).files[1]!.content,
      )
      return execFileSync('bash', ['-c', `set -a; . "$0"; set +a; printf %s "$${name}"`, file], {
        encoding: 'utf8',
      })
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }

  // Values that the API accepts (create.test.ts): no backslash, no line break, no leading quote.
  it.each([`it's $HOME "x" \`id\` end`, "ab'cd", 'ab cd', 'ghp_0123456789'])(
    'survives sourcing in bash: %j',
    (value) => {
      expect(sourced(value, 'HAVEN_API_KEY')).toBe(value)
      expect(sourced(value, 'GH_TOKEN')).toBe(value)
    },
  )

  // Should validation ever miss one, the file must still be safe to source: no secret runs as code.
  it.each([`it's $HOME "x" \`id\` \\ end`, 'line one\nline two', "'", ''])(
    'is still safe to source when validation is bypassed: %j',
    (value) => {
      expect(sourced(value, 'HAVEN_API_KEY')).toBe(value)
      expect(sourced(value, 'GH_TOKEN')).toBe(value)
    },
  )
})

describe('FULL_COMMIT_RE', () => {
  it('matches 40 lowercase hex characters only', () => {
    expect(FULL_COMMIT_RE.test(commit)).toBe(true)
    expect(FULL_COMMIT_RE.test(commit.slice(0, 12))).toBe(false)
  })
})
